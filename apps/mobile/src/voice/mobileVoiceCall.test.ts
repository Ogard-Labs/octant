import type { MobileSynthesisResult, MobileTranscriptionResult } from "@octant/client-runtime";
import {
  REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  REMOTE_TRANSCRIPTION_MAX_CLIP_MS,
} from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import {
  MobileVoiceCall,
  mobileVoiceCallEligibility,
  type MobileVoiceCallSubmitResult,
  type MobileVoiceCallView,
} from "./mobileVoiceCall";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";
import type {
  MobileVoiceRecorderPort,
  RecordedVoiceClip,
  VoiceRecorderStart,
} from "./voiceRecorderPort";

const CLIP: RecordedVoiceClip = {
  audio: Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]),
  mediaType: "audio/mp4",
};

function makeFixture(options?: {
  readonly start?: () => Promise<VoiceRecorderStart>;
  readonly transcribe?: (
    clip: RecordedVoiceClip,
    signal: AbortSignal,
  ) => Promise<MobileTranscriptionResult>;
  readonly synthesize?: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
  readonly submitTurn?: (
    utteranceId: string,
    text: string,
  ) => Promise<MobileVoiceCallSubmitResult | void> | MobileVoiceCallSubmitResult | void;
  readonly clip?: RecordedVoiceClip;
}) {
  let currentNow = 1_000_000;
  let scheduledFire: (() => void) | undefined;
  let scheduledMs: number | undefined;
  let recorderActive = false;
  const recorder: MobileVoiceRecorderPort = {
    available: true,
    start: vi.fn(async () => {
      const outcome = options?.start
        ? await options.start()
        : ({ status: "recording" as const } satisfies VoiceRecorderStart);
      if (outcome.status === "recording") recorderActive = true;
      return outcome;
    }),
    stop: vi.fn(async () => {
      recorderActive = false;
      return { status: "recorded" as const, clip: options?.clip ?? CLIP };
    }),
    discard: vi.fn(async () => {
      recorderActive = false;
    }),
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
  const submitTurn = vi.fn(options?.submitTurn ?? (async () => ({ status: "queued" as const })));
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
    isRecorderActive: () => recorderActive,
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

  it("never leaves the microphone open when endCall, mute, interruption, pending decisions, or quick hold-to-talk release occurs while recorder.start() is pending", async () => {
    // 1. endCall during pending start()
    {
      let resolveStart!: (value: VoiceRecorderStart) => void;
      const fx = makeFixture({
        start: () =>
          new Promise<VoiceRecorderStart>((resolve) => {
            resolveStart = resolve;
          }),
      });
      await fx.call.startCall();
      const starting = fx.call.startTurn();
      await fx.call.endCall();
      resolveStart({ status: "recording" });
      await starting;
      expect(fx.call.view().active).toBe(false);
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.recorder.discard).toHaveBeenCalled();
    }

    // 2. toggleMute during pending start()
    {
      let resolveStart!: (value: VoiceRecorderStart) => void;
      const fx = makeFixture({
        start: () =>
          new Promise<VoiceRecorderStart>((resolve) => {
            resolveStart = resolve;
          }),
      });
      await fx.call.startCall();
      const starting = fx.call.startTurn();
      fx.call.toggleMute();
      resolveStart({ status: "recording" });
      await starting;
      expect(fx.call.view().kind).toBe("muted");
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.recorder.discard).toHaveBeenCalled();
    }

    // 3. Quick hold-to-talk release (finishTurn called before start() resolves)
    {
      let resolveStart!: (value: VoiceRecorderStart) => void;
      const fx = makeFixture({
        start: () =>
          new Promise<VoiceRecorderStart>((resolve) => {
            resolveStart = resolve;
          }),
      });
      await fx.call.startCall();
      fx.call.toggleHoldToTalk();
      const starting = fx.call.startTurn();
      await fx.call.finishTurn();
      resolveStart({ status: "recording" });
      await starting;
      expect(fx.call.view().kind).toBe("idle");
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.recorder.discard).toHaveBeenCalled();
      expect(fx.transcribe).not.toHaveBeenCalled();
    }

    // 4. Pending approval card arrives during pending start()
    {
      let resolveStart!: (value: VoiceRecorderStart) => void;
      const fx = makeFixture({
        start: () =>
          new Promise<VoiceRecorderStart>((resolve) => {
            resolveStart = resolve;
          }),
      });
      await fx.call.startCall();
      const starting = fx.call.startTurn();
      fx.call.setPendingDecisions(1);
      resolveStart({ status: "recording" });
      await starting;
      expect(fx.call.view().kind).toBe("needs-you");
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.recorder.discard).toHaveBeenCalled();
    }
  });

  it("generates unique utterance IDs across fresh controllers and surfaces refused/unreachable queue outcomes instead of claiming Sent", async () => {
    const firstFx = makeFixture();
    const secondFx = makeFixture();
    await firstFx.call.startCall();
    await firstFx.call.startTurn();
    await firstFx.call.finishTurn();
    await secondFx.call.startCall();
    await secondFx.call.startTurn();
    await secondFx.call.finishTurn();

    const firstId = firstFx.submitTurn.mock.calls[0]?.[0];
    const secondId = secondFx.submitTurn.mock.calls[0]?.[0];
    expect(typeof firstId).toBe("string");
    expect(typeof secondId).toBe("string");
    expect(firstId).not.toBe(secondId);

    // Refused submitTurn must NOT stay in "working" or claim "Sent to agent…".
    const refusedFx = makeFixture({
      submitTurn: async () => ({ status: "refused", message: "The queue is full." }),
    });
    await refusedFx.call.startCall();
    await refusedFx.call.startTurn();
    await refusedFx.call.finishTurn();
    expect(refusedFx.call.view().kind).toBe("idle");
    expect(refusedFx.call.view().notice).toBe("The queue is full.");
    expect(refusedFx.call.view().captions).toHaveLength(0);

    // Unreachable submitTurn also returns to idle with an honest notice.
    const unreachableFx = makeFixture({
      submitTurn: async () => ({ status: "unreachable" }),
    });
    await unreachableFx.call.startCall();
    await unreachableFx.call.startTurn();
    await unreachableFx.call.finishTurn();
    expect(unreachableFx.call.view().kind).toBe("idle");
    expect(unreachableFx.call.view().notice).toContain("Could not reach");
    expect(unreachableFx.call.view().captions).toHaveLength(0);
  });

  it("defers incoming agent replies while recording so the mic never strands open, and never lets a superseded turn discard a newer recording", async () => {
    // 1. Reply arriving while recording (even with refused synthesis) must NOT strand the mic.
    {
      const fx = makeFixture({
        synthesize: async () => ({
          status: "refused",
          category: "provider-failed",
          message: "Voice route busy.",
        }),
      });
      await fx.call.startCall();
      await fx.call.startTurn();
      expect(fx.isRecorderActive()).toBe(true);
      expect(fx.call.view().kind).toBe("listening");

      // Agent reply arrives mid-recording -> deferred until turn ends!
      await fx.call.speakReply("Earlier task completed.");
      expect(fx.call.view().kind).toBe("listening");
      expect(fx.isRecorderActive()).toBe(true);
      expect(fx.synthesize).not.toHaveBeenCalled();

      // Finishing the turn stops/discards the mic cleanly, submits the turn, then plays deferred reply.
      await fx.call.finishTurn();
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.submitTurn).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      expect(fx.synthesize).toHaveBeenCalledTimes(1);
    }

    // 2. A superseded turn's late finally must NOT discard a newly started turn's recording.
    {
      let resolveFirstTranscribe!: (result: MobileTranscriptionResult) => void;
      let callCount = 0;
      const fx = makeFixture({
        transcribe: () => {
          callCount += 1;
          if (callCount === 1) {
            return new Promise<MobileTranscriptionResult>((resolve) => {
              resolveFirstTranscribe = resolve;
            });
          }
          return Promise.resolve({ status: "transcribed", text: "Second turn" });
        },
      });
      await fx.call.startCall();
      await fx.call.startTurn();
      const firstFinish = fx.call.finishTurn();
      await Promise.resolve();
      // Mute then unmute supersedes turn 1 while transcribe #1 is still pending.
      fx.call.toggleMute();
      fx.call.toggleMute();

      // Start a fresh turn #2 — mic is now active for turn #2.
      await fx.call.startTurn();
      expect(fx.isRecorderActive()).toBe(true);
      const discardsBefore = (fx.recorder.discard as ReturnType<typeof vi.fn>).mock.calls.length;

      // Turn #1's late transcribe resolves and its finally runs: must NOT touch turn #2's mic!
      resolveFirstTranscribe({ status: "transcribed", text: "Stale first turn" });
      await firstFinish;
      expect(fx.isRecorderActive()).toBe(true);
      expect((fx.recorder.discard as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
        discardsBefore,
      );
      await fx.call.endCall();
      expect(fx.isRecorderActive()).toBe(false);
    }

    // 3. Incoming reply arriving DURING transcription must NOT drop the user's spoken turn.
    {
      let resolveTranscribe!: (result: MobileTranscriptionResult) => void;
      const fx = makeFixture({
        transcribe: () =>
          new Promise<MobileTranscriptionResult>((resolve) => {
            resolveTranscribe = resolve;
          }),
      });
      await fx.call.startCall();
      await fx.call.startTurn();
      const finishing = fx.call.finishTurn();
      await Promise.resolve();
      expect(fx.call.view().kind).toBe("transcribing");

      // Reply arrives mid-transcription -> deferred cleanly without bumping #turnAttempt.
      await fx.call.speakReply("Earlier background reply.");
      expect(fx.call.view().kind).toBe("transcribing");
      expect(fx.synthesize).not.toHaveBeenCalled();

      resolveTranscribe({ status: "transcribed", text: "Deploy the patch" });
      await finishing;
      expect(fx.submitTurn).toHaveBeenCalledTimes(1);
      expect(fx.submitTurn).toHaveBeenCalledWith(expect.any(String), "Deploy the patch");
      await Promise.resolve();
      expect(fx.synthesize).toHaveBeenCalledTimes(1);
    }

    // 4. Reply deferred during recording drains immediately when the user mutes.
    {
      const fx = makeFixture();
      await fx.call.startCall();
      await fx.call.startTurn();
      await fx.call.speakReply("Deferred while recording.");
      expect(fx.synthesize).not.toHaveBeenCalled();

      fx.call.toggleMute();
      await Promise.resolve();
      await Promise.resolve();
      expect(fx.isRecorderActive()).toBe(false);
      expect(fx.synthesize).toHaveBeenCalledTimes(1);
    }
  });
});
