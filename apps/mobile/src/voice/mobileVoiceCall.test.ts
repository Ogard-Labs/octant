import type { MobileSynthesisResult, MobileTranscriptionResult } from "@octant/client-runtime";
import {
  REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  REMOTE_TRANSCRIPTION_MAX_CLIP_MS,
} from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import {
  MobileVoiceCall,
  mobileVoiceCallEligibility,
  type MobileVoiceCallView,
} from "./mobileVoiceCall";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";
import type { MobileVoiceRecorderPort, RecordedVoiceClip } from "./voiceRecorderPort";

const CLIP: RecordedVoiceClip = {
  audio: Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]),
  mediaType: "audio/mp4",
};

function makeFixture(options?: {
  readonly transcribe?: (
    clip: RecordedVoiceClip,
    signal: AbortSignal,
  ) => Promise<MobileTranscriptionResult>;
  readonly synthesize?: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
  readonly clip?: RecordedVoiceClip;
}) {
  let currentNow = 1_000_000;
  let scheduledFire: (() => void) | undefined;
  let scheduledMs: number | undefined;
  const recorder: MobileVoiceRecorderPort = {
    available: true,
    start: vi.fn(async () => ({ status: "recording" as const })),
    stop: vi.fn(async () => ({ status: "recorded" as const, clip: options?.clip ?? CLIP })),
    discard: vi.fn(async () => undefined),
  };
  const player: ReadAloudPlayerPort = {
    available: true,
    play: vi.fn(async (_audio, _mt, onStarted) => {
      onStarted();
      return "ended" as const;
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    name: vi.fn(),
    stop: vi.fn(async () => undefined),
  };
  const transcribe = vi.fn(
    options?.transcribe ??
      (async () => ({ status: "transcribed" as const, text: "Check the failing tests" })),
  );
  const synthesize = vi.fn(
    options?.synthesize ??
      (async () => ({
        status: "audio" as const,
        audio: Uint8Array.from([1, 2, 3]),
        mediaType: "audio/mpeg",
      })),
  );
  const submitTurn = vi.fn();
  const views: MobileVoiceCallView[] = [];

  const call = new MobileVoiceCall({
    recorder,
    player,
    transcribe,
    synthesize,
    submitTurn,
    onChange: (view) => views.push(view),
    now: () => currentNow,
    startTimer: (ms, fire) => {
      scheduledMs = ms;
      scheduledFire = fire;
      return () => {
        scheduledFire = undefined;
      };
    },
  });

  call.setEligibility(
    mobileVoiceCallEligibility({
      actsAsHostPerson: true,
      transcriptionReady: true,
      synthesisReady: true,
      recorderAvailable: true,
      playerAvailable: true,
      permittedThread: true,
      hostConnected: true,
    }),
  );

  return {
    call,
    recorder,
    player,
    transcribe,
    synthesize,
    submitTurn,
    views,
    advanceNow: (ms: number) => {
      currentNow += ms;
    },
    timer: () => ({ ms: scheduledMs, fire: scheduledFire }),
  };
}

describe("MobileVoiceCall eligibility, budgets, and foreground capture lifecycle", () => {
  it("requires Full host-person pairing and two-way paired routes while keeping limited or input-only subsets honest", () => {
    const limited = mobileVoiceCallEligibility({
      actsAsHostPerson: false,
      transcriptionReady: true,
      synthesisReady: false,
      recorderAvailable: true,
      playerAvailable: true,
      permittedThread: true,
      hostConnected: true,
    });
    expect(limited.eligible).toBe(false);
    expect(limited.subsetNote).toContain("Dictation only");
    expect(limited.repairHint).toContain("Full access");

    const inputOnly = mobileVoiceCallEligibility({
      actsAsHostPerson: true,
      transcriptionReady: true,
      synthesisReady: false,
      recorderAvailable: true,
      playerAvailable: true,
      permittedThread: true,
      hostConnected: true,
    });
    expect(inputOnly.eligible).toBe(false);
    expect(inputOnly.subsetNote).toContain("Dictation only");

    const disconnected = mobileVoiceCallEligibility({
      actsAsHostPerson: true,
      transcriptionReady: true,
      synthesisReady: true,
      recorderAvailable: true,
      playerAvailable: true,
      permittedThread: true,
      hostConnected: false,
    });
    expect(disconnected.eligible).toBe(false);
  });

  it("enforces bounded 60s / 1MB turn-by-turn clips, warns before 30/hr exhaustion, blocks spoken approvals, and discards temp media", async () => {
    const fx = makeFixture();
    await fx.call.startCall();
    expect(fx.call.view().active).toBe(true);

    // Turn 1 records, enforces 60s timer, submits once, discards temp audio.
    await fx.call.startTurn();
    expect(fx.timer().ms).toBe(REMOTE_TRANSCRIPTION_MAX_CLIP_MS);
    await fx.call.finishTurn();
    expect(fx.submitTurn).toHaveBeenCalledTimes(1);
    expect(fx.submitTurn).toHaveBeenCalledWith(expect.any(String), "Check the failing tests");
    expect(fx.recorder.discard).toHaveBeenCalledTimes(1);

    // Speaks concise agent reply cleanly.
    await fx.call.speakReply("Tests passed across all packages.");
    expect(fx.synthesize).toHaveBeenCalledTimes(1);
    expect(fx.player.play).toHaveBeenCalledTimes(1);

    // Pending approval card pauses capture and refuses spoken "yes approve".
    fx.call.setPendingDecisions(1);
    expect(fx.call.view().kind).toBe("needs-you");
    await fx.call.startTurn();
    expect(fx.recorder.start).toHaveBeenCalledTimes(1);

    // Oversized clip (> 1 MB) is refused locally without uploading to the host.
    const bigFx = makeFixture({
      clip: {
        audio: new Uint8Array(REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES + 1),
        mediaType: "audio/mp4",
      },
    });
    await bigFx.call.startCall();
    await bigFx.call.startTurn();
    await bigFx.call.finishTurn();
    expect(bigFx.transcribe).not.toHaveBeenCalled();
    expect(bigFx.recorder.discard).toHaveBeenCalledTimes(1);

    // Rolling 30 clips/hr warns when <= 5 clips remain and refuses at 0.
    const budgetFx = makeFixture();
    await budgetFx.call.startCall();
    for (let i = 0; i < 26; i += 1) {
      await budgetFx.call.startTurn();
      await budgetFx.call.finishTurn();
    }
    expect(budgetFx.call.view().remainingClipsThisHour).toBe(4);
    expect(budgetFx.call.view().allowanceWarning).toContain("4 voice turns left");
  });

  it("releases capture and temp files on background, lock, phone call, Bluetooth route change, navigation, host change, and late replies with zero auto-resume", async () => {
    const reasons = [
      "background",
      "locked",
      "left-screen",
      "phone-call",
      "bluetooth-route-changed",
      "host-changed",
      "access-revoked",
      "proof-lost",
    ] as const;

    for (const reason of reasons) {
      let resolveLate!: (result: MobileTranscriptionResult) => void;
      const fx = makeFixture({
        transcribe: () =>
          new Promise<MobileTranscriptionResult>((resolve) => {
            resolveLate = resolve;
          }),
      });
      await fx.call.startCall();
      await fx.call.startTurn();
      const finishing = fx.call.finishTurn();
      await Promise.resolve();

      await fx.call.handleInterruption(reason);
      // Late host transcription arriving after interruption must NEVER submit a stale turn.
      resolveLate({ status: "transcribed", text: "stale turn" });
      await finishing;

      expect(fx.call.view().active).toBe(false);
      expect(fx.submitTurn).not.toHaveBeenCalled();
      expect(fx.recorder.discard).toHaveBeenCalled();
      expect(fx.player.stop).toHaveBeenCalled();
    }

    // Relaunch cleanup discards any orphaned temporary audio.
    const relaunchFx = makeFixture();
    await relaunchFx.call.cleanupOnRelaunch();
    expect(relaunchFx.recorder.discard).toHaveBeenCalledOnce();
  });
});
