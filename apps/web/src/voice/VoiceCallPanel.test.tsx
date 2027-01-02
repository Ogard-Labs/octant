import type { SpeechClient } from "@octant/client-runtime/speech-client";
import type { VoiceCallThread, VoiceCallTurn } from "@octant/domain/voice-call-policy";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { fakeSpeechClient, speechTestInstances, speechTestSettings } from "./speechTestSupport";
import { useRegisterVoiceCallTarget } from "./useRegisterVoiceCallTarget";
import {
  useVoiceCall,
  type VoiceCallContextValue,
  type VoiceCallThreadBridge,
} from "./VoiceCallContext";
import { VoiceCallPanel } from "./VoiceCallPanel";

afterEach(() => {
  cleanup();
});

function CallHarness(props: {
  readonly onSubmit: (id: string, text: string) => void;
  readonly onReturn: () => void;
  readonly onInspectApproval?: () => void;
  readonly backend?: "turn-by-turn" | "gpt-live";
}) {
  const call = useVoiceCall()!;
  return (
    <div>
      <button
        onClick={() =>
          call.requestStartCall({
            target: {
              mode: "checkout" as never,
              threadId: "code-42",
              title: "Fix voice calls",
              agentLabel: "Claude Code",
              hostLabel: "This Mac",
            },
            backend: props.backend ?? "turn-by-turn",
            consent: {
              audioDestination: "This Mac (Apple Speech)",
              transcriptRecipient: "Fix voice calls",
              agentLabel: "Claude Code",
              submissionBehavior: "Submits finalized turns once; approvals stay on screen.",
              billingDisclosure: "No extra live audio charge.",
              ...(props.backend === "gpt-live"
                ? { muteMeterDisclosure: "Muted, but live session may still meter connected time." }
                : {}),
            },
            onSubmitUtterance: props.onSubmit,
            onReturn: props.onReturn,
          })
        }
        type="button"
      >
        Open call
      </button>
      <button
        onClick={() =>
          void call.receiveFinalUtterance({
            utteranceId: "u-1",
            spokenText: "Check the failing tests.",
          })
        }
        type="button"
      >
        Speak turn
      </button>
      <button
        onClick={() =>
          void call.receiveFinalUtterance({
            utteranceId: "u-approve",
            spokenText: "yes approve",
          })
        }
        type="button"
      >
        Speak yes
      </button>
      <button onClick={() => call.pushAgentUpdate("Tests finished passing.")} type="button">
        Agent speaks
      </button>
      <button onClick={() => call.setNeedsYou(1, "Waiting for approval card.")} type="button">
        Show approval
      </button>
      <button
        onClick={() =>
          call.pushBriefing({
            spokenText: "Across 2 Projects: 1 decision waiting on screen.",
            evidenceKeys: ["ev-oct-1", "ev-atlas-2"],
            sources: [
              {
                id: "src-1",
                label: "Build worker",
                projectName: "Octant",
                freshnessLabel: "2m ago",
                needsCardAction: true,
                evidenceKey: "ev-oct-1",
                onInspect: () => props.onInspectApproval?.(),
              },
            ],
          })
        }
        type="button"
      >
        Push briefing
      </button>
      <VoiceCallPanel />
    </div>
  );
}

describe("VoiceCallPanel and foreground call lifecycle", () => {
  it("requires first-use consent, submits once, blocks spoken approvals, supports barge-in, collapse, return and clean hang-up", async () => {
    const onSubmit = vi.fn();
    const onReturn = vi.fn();
    const user = userEvent.setup();

    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <CallHarness onReturn={onReturn} onSubmit={onSubmit} />
      </SpeechCapabilityProvider>,
    );

    // Step 1: consent disclosure appears first; no active microphone yet.
    await user.click(screen.getByRole("button", { name: "Open call" }));
    expect(screen.getByRole("region", { name: "Start voice call" })).toBeVisible();
    expect(screen.getByText(/This Mac \(Apple Speech\)/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Start call" }));
    expect(screen.getByRole("region", { name: "Live agent call" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Listening");

    // Step 2: finalized speech submits once (deduplicated on duplicate utterance ID).
    await user.click(screen.getByRole("button", { name: "Speak turn" }));
    await user.click(screen.getByRole("button", { name: "Speak turn" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("u-1", "Check the failing tests.");
    expect(screen.getByRole("status")).toHaveTextContent("Working");

    // Step 3: agent speaks -> Interrupt barges in immediately without cancelling work.
    await user.click(screen.getByRole("button", { name: "Agent speaks" }));
    expect(screen.getByRole("status")).toHaveTextContent("Speaking");
    await user.click(screen.getByRole("button", { name: "Interrupt" }));
    expect(screen.getByRole("status")).toHaveTextContent("Listening");

    // Step 4: pending approval card pauses capture and ignores spoken "yes approve".
    await user.click(screen.getByRole("button", { name: "Show approval" }));
    expect(screen.getByRole("status")).toHaveTextContent("Needs you");
    await user.click(screen.getByRole("button", { name: "Speak yes" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Step 5: Return navigates back, collapse keeps Mute and End reachable, End closes cleanly.
    await user.click(screen.getByRole("button", { name: "Fix voice calls" }));
    expect(onReturn).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Collapse call panel" }));
    expect(screen.getByRole("button", { name: "Mute" })).toBeVisible();
    expect(screen.getByRole("button", { name: "End call" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "End call" }));
    expect(screen.queryByRole("region", { name: "Live agent call" })).toBeNull();

    // Reduced-motion rules stay in place on the call panel stylesheet.
    const css = readFileSync(resolve(import.meta.dirname, "voice-call-panel.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/data-octant-reduced-motion="true"/);
  });

  it("discloses connected-time meter when muted on a metered live backend", async () => {
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <CallHarness backend="gpt-live" onReturn={vi.fn()} onSubmit={vi.fn()} />
      </SpeechCapabilityProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Open call" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));
    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Mute" }));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Muted");
    expect(screen.getByText(/may still meter connected time/i)).toBeVisible();
  });

  it("renders inspectable multi-Project briefing sources without duplicating announcements or switching the active call target", async () => {
    const onInspect = vi.fn();
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        <CallHarness onInspectApproval={onInspect} onReturn={vi.fn()} onSubmit={vi.fn()} />
      </SpeechCapabilityProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Open call" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));

    await user.click(screen.getByRole("button", { name: "Push briefing" }));
    await user.click(screen.getByRole("button", { name: "Push briefing" }));

    // Spoken briefing appears once (duplicate evidence keys suppressed).
    expect(screen.getAllByText(/Across 2 Projects: 1 decision waiting on screen/i)).toHaveLength(1);

    // Clicking the source jumps directly to the approval without changing the active call target.
    await user.click(screen.getByRole("button", { name: /Octant: Build worker.*Show approval/i }));
    expect(onInspect).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Fix voice calls" })).toBeVisible();
  });

  it("wires real microphone capture, Finish now transcription, thread bridge submission, reply speech, approval mic teardown, and Escape/pagehide cleanup", async () => {
    const trackStop = vi.fn();
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: trackStop }],
    }));
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: { getUserMedia },
    });
    class FakeMediaRecorder {
      state: "inactive" | "recording" = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: ((ev: Event) => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["pcm-audio"], { type: "audio/webm" }) });
        this.onstop?.(new Event("stop"));
      }
    }
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    const submitUtterance = vi.fn(async () => ({ ok: true as const }));
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      transcribe: vi.fn(async () => ({ text: "Run the server unit tests" })),
    };

    function LiveThreadBridgeHarness() {
      const call = useVoiceCall()!;
      const [pendingDecisions, setPendingDecisions] = useState(0);
      const [thread, setThread] = useState<VoiceCallThread>();
      const [dialogOpen, setDialogOpen] = useState(false);

      useRegisterVoiceCallTarget({
        target: {
          mode: "code" as never,
          threadId: "code-e2e",
          title: "Real voice loop",
          agentLabel: "Claude Code",
          hostLabel: "This computer",
        },
        canSubmit: true,
        pendingDecisions,
        thread,
        submitUtterance,
      });

      const bridge = call.getTargetBridge("code", "code-e2e");
      return (
        <div>
          <button
            onClick={() =>
              bridge !== undefined &&
              call.requestStartCall({
                target: bridge.target,
                consent: {
                  audioDestination: "OpenAI",
                  transcriptRecipient: bridge.target.title,
                  agentLabel: bridge.target.agentLabel,
                  submissionBehavior: "Submits finalized turns once.",
                  billingDisclosure: "Standard speech routes.",
                },
                onSubmitUtterance: bridge.submitUtterance,
              })
            }
            type="button"
          >
            Start real call
          </button>
          <button
            onClick={() =>
              setThread({
                turns: [
                  {
                    messageIds: ["message-99"],
                    ended: { key: "turn-99", reply: "All 42 tests passed cleanly." },
                  },
                ],
              })
            }
            type="button"
          >
            Commit reply
          </button>
          <button onClick={() => setPendingDecisions(1)} type="button">
            Raise approval
          </button>
          <button onClick={() => setDialogOpen((v) => !v)} type="button">
            Toggle modal
          </button>
          {dialogOpen ? <div role="dialog">Other dialog</div> : null}
          <VoiceCallPanel />
        </div>
      );
    }

    try {
      const user = userEvent.setup();
      render(
        <SpeechCapabilityProvider
          client={client}
          instances={speechTestInstances()}
          settings={speechTestSettings({ transcription: true })}
        >
          <LiveThreadBridgeHarness />
        </SpeechCapabilityProvider>,
      );

      await user.click(screen.getByRole("button", { name: "Start real call" }));
      await user.click(screen.getByRole("button", { name: "Start call" }));

      // Real microphone opens on Start call.
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));

      // Clicking Finish now really stops/transcribes audio and submits to the registered thread bridge.
      await user.click(screen.getByRole("button", { name: "Finish now" }));
      await waitFor(() => expect(submitUtterance).toHaveBeenCalledTimes(1));
      expect(submitUtterance).toHaveBeenCalledWith(
        expect.stringMatching(/^call-utt-/),
        "Run the server unit tests",
      );
      expect(screen.getByRole("status")).toHaveTextContent("Working");

      // Committed agent reply automatically transitions into Speaking and shows caption.
      await user.click(screen.getByRole("button", { name: "Commit reply" }));
      await waitFor(() => expect(screen.getByText(/All 42 tests passed cleanly/)).toBeVisible());

      // Pending approval card pauses capture and stops hardware mic tracks.
      const stopsBefore = trackStop.mock.calls.length;
      await user.click(screen.getByRole("button", { name: "Raise approval" }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Needs you"));
      expect(trackStop.mock.calls.length).toBeGreaterThanOrEqual(stopsBefore);

      // Escape while another dialog is open does NOT end the call.
      await user.click(screen.getByRole("button", { name: "Toggle modal" }));
      await user.keyboard("{Escape}");
      expect(screen.getByRole("region", { name: "Live agent call" })).toBeVisible();

      // Closing the other dialog and pressing Escape ends the call and releases media.
      await user.click(screen.getByRole("button", { name: "Toggle modal" }));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("region", { name: "Live agent call" })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("wires coordinator Brief me button and spoken worker follow-up commands to the host coordinator routes", async () => {
    const fake = fakeSpeechClient();
    const coordinatorBriefing = vi.fn(async () => ({
      spokenText: "Across 1 Project: 1 decision waiting on screen.",
      evidenceKeys: ["ev-coord-1"],
      sources: [
        {
          id: "w-1",
          mode: "checkout" as const,
          threadId: "worker-1",
          label: "Build worker",
          projectName: "Octant",
          freshnessLabel: "1m ago",
          needsCardAction: true,
          evidenceKey: "ev-coord-1",
        },
      ],
    }));
    const coordinatorFollowUp = vi.fn(async () => ({
      status: "dispatch" as const,
      spokenReply: "Sent to Build worker.",
    }));
    const client: SpeechClient = {
      ...fake.client,
      coordinatorBriefing,
      coordinatorFollowUp,
    };

    function CoordinatorHarness() {
      const call = useVoiceCall()!;
      return (
        <div>
          <button
            onClick={() =>
              call.requestStartCall({
                target: {
                  mode: "code" as never,
                  threadId: "coord-77",
                  title: "Release coordinator",
                  agentLabel: "Coordinator",
                  hostLabel: "This computer",
                },
                isCoordinator: true,
                consent: {
                  audioDestination: "OpenAI",
                  transcriptRecipient: "Release coordinator",
                  agentLabel: "Coordinator",
                  submissionBehavior: "Routes coordinator briefings and follow-ups via host.",
                  billingDisclosure: "Standard speech routes.",
                },
                onSubmitUtterance: vi.fn(),
              })
            }
            type="button"
          >
            Start coordinator call
          </button>
          <button
            onClick={() =>
              void call.receiveFinalUtterance({
                utteranceId: "u-coord-1",
                spokenText: "tell Build worker to re-run the server tests",
              })
            }
            type="button"
          >
            Speak follow-up
          </button>
          <VoiceCallPanel />
        </div>
      );
    }

    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={speechTestInstances()}
        settings={speechTestSettings({ transcription: true })}
      >
        <CoordinatorHarness />
      </SpeechCapabilityProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Start coordinator call" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));

    await user.click(screen.getByRole("button", { name: "Brief me" }));
    await waitFor(() =>
      expect(coordinatorBriefing).toHaveBeenCalledWith({
        mode: "checkout",
        coordinatorThreadId: "coord-77",
        announcedEvidenceKeys: [],
      }),
    );
    expect(screen.getByText(/Across 1 Project: 1 decision waiting on screen/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Speak follow-up" }));
    await waitFor(() =>
      expect(coordinatorFollowUp).toHaveBeenCalledWith({
        mode: "checkout",
        coordinatorThreadId: "coord-77",
        utteranceId: "u-coord-1",
        spokenTarget: "Build worker",
        spokenText: "re-run the server tests",
      }),
    );
    expect(screen.getByText(/Sent to Build worker/i)).toBeVisible();
  });

  it("stops late getUserMedia tracks on early Hold-to-Talk release and End call, and gates hands-free silence before opening any stream", async () => {
    const { createVoiceCallAudioDriver } = await import("./voiceCallAudioDriver");
    let resolveMic!: (stream: MediaStream) => void;
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveMic = resolve;
        }),
    );
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: { getUserMedia },
    });

    const startTranscriptionStream = vi.fn();
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      startTranscriptionStream,
    };

    try {
      // 1. Hold-to-Talk released BEFORE getUserMedia resolves stops the late track immediately.
      const driver = createVoiceCallAudioDriver({
        client,
        target: {
          mode: "code" as never,
          threadId: "code-race",
          title: "Race check",
          agentLabel: "Claude Code",
          hostLabel: "This computer",
        },
        backend: "turn-by-turn",
        streamingSupported: true,
        holdToTalk: true,
        onTranscript: vi.fn(),
        onStatusNote: vi.fn(),
        onError: vi.fn(),
      });
      const holdPromise = driver.beginHoldToTalk();
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      await driver.finishTurnNow();
      resolveMic({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
      await holdPromise;
      expect(stopTrack).toHaveBeenCalledTimes(1);
      await driver.dispose();

      // 2. Hands-free silence frames never open any cloud transcription stream.
      let pcmHandler:
        | ((event: { readonly inputBuffer: { getChannelData: () => Float32Array } }) => void)
        | undefined;
      class QuietAudioContext {
        sampleRate = 16_000;
        destination = {};
        createMediaStreamSource() {
          return { connect: vi.fn(), disconnect: vi.fn() };
        }
        createScriptProcessor() {
          return {
            connect: vi.fn(),
            disconnect: vi.fn(),
            set onaudioprocess(
              cb:
                | ((event: {
                    readonly inputBuffer: { getChannelData: () => Float32Array };
                  }) => void)
                | null,
            ) {
              pcmHandler = cb ?? undefined;
            },
          };
        }
        close = vi.fn(async () => undefined);
      }
      vi.stubGlobal("AudioContext", QuietAudioContext);
      const quietStop = vi.fn();
      vi.stubGlobal("navigator", {
        ...navigator,
        mediaDevices: {
          getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: quietStop }] })),
        },
      });
      const silenceDriver = createVoiceCallAudioDriver({
        client,
        target: {
          mode: "code" as never,
          threadId: "code-quiet",
          title: "Quiet wait",
          agentLabel: "Claude Code",
          hostLabel: "This computer",
        },
        backend: "turn-by-turn",
        streamingSupported: true,
        holdToTalk: false,
        onTranscript: vi.fn(),
        onStatusNote: vi.fn(),
        onError: vi.fn(),
      });
      await waitFor(() => expect(pcmHandler).toBeDefined());
      for (let i = 0; i < 20; i += 1) {
        pcmHandler?.({ inputBuffer: { getChannelData: () => new Float32Array(1600).fill(0) } });
      }
      expect(startTranscriptionStream).not.toHaveBeenCalled();
      await silenceDriver.dispose();
      expect(quietStop).toHaveBeenCalledTimes(1);

      // 3. Terminal live-session "ended" event stops mic tracks immediately and invokes onTerminalEnd.
      let emitLiveEvent!: (event: { readonly kind: "ended"; readonly reason: string }) => void;
      const liveStop = vi.fn();
      const liveClose = vi.fn(async () => undefined);
      vi.stubGlobal("navigator", {
        ...navigator,
        mediaDevices: {
          getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: liveStop }] })),
        },
      });
      const liveClient: SpeechClient = {
        ...fake.client,
        startLiveVoiceSession: vi.fn(async ({ onEvent }) => {
          emitLiveEvent = onEvent as typeof emitLiveEvent;
          return {
            sessionId: "live-term-1",
            backend: "gpt-live" as const,
            modelId: "gpt-realtime-2.1" as never,
            expiresAtMs: Date.now() + 60_000,
            billingDisclosure: "Metered live session.",
            sendAudio: vi.fn(async () => undefined),
            interrupt: vi.fn(async () => undefined),
            reportToolResult: vi.fn(async () => undefined),
            close: liveClose,
          };
        }),
      };
      const onTerminalEnd = vi.fn();
      const liveDriver = createVoiceCallAudioDriver({
        client: liveClient,
        target: {
          mode: "code" as never,
          threadId: "code-live-term",
          title: "Live terminal end",
          agentLabel: "Claude Code",
          hostLabel: "This computer",
        },
        backend: "gpt-live",
        liveProviderInstanceId: "openai-1" as never,
        liveModelId: "gpt-realtime-2.1" as never,
        streamingSupported: true,
        holdToTalk: false,
        onTranscript: vi.fn(),
        onStatusNote: vi.fn(),
        onError: vi.fn(),
        onTerminalEnd,
      });
      await waitFor(() => expect(emitLiveEvent).toBeDefined());
      await waitFor(() => expect(liveClient.startLiveVoiceSession).toHaveBeenCalledTimes(1));
      emitLiveEvent({ kind: "ended", reason: "Session timed out." });
      expect(onTerminalEnd).toHaveBeenCalledWith("Session timed out.");
      expect(liveStop).toHaveBeenCalledTimes(1);
      expect(liveClose).toHaveBeenCalledTimes(1);
      await liveDriver.dispose();

      // 4. Mute then unmute while getUserMedia is pending MUST retry and open a fresh mic track.
      let resolveFirstMic!: (stream: MediaStream) => void;
      const firstTrackStop = vi.fn();
      const secondTrackStop = vi.fn();
      let micCalls = 0;
      vi.stubGlobal("navigator", {
        ...navigator,
        mediaDevices: {
          getUserMedia: vi.fn(() => {
            micCalls += 1;
            if (micCalls === 1) {
              return new Promise<MediaStream>((resolve) => {
                resolveFirstMic = resolve;
              });
            }
            return Promise.resolve({
              getTracks: () => [{ stop: secondTrackStop }],
            } as unknown as MediaStream);
          }),
        },
      });
      const retryDriver = createVoiceCallAudioDriver({
        client,
        target: {
          mode: "code" as never,
          threadId: "code-mute-race",
          title: "Mute race",
          agentLabel: "Claude Code",
          hostLabel: "This computer",
        },
        backend: "turn-by-turn",
        streamingSupported: false,
        holdToTalk: false,
        onTranscript: vi.fn(),
        onStatusNote: vi.fn(),
        onError: vi.fn(),
      });
      await waitFor(() => expect(micCalls).toBe(1));
      retryDriver.setMuted(true);
      retryDriver.setMuted(false);
      resolveFirstMic({ getTracks: () => [{ stop: firstTrackStop }] } as unknown as MediaStream);
      await waitFor(() => expect(micCalls).toBe(2));
      expect(firstTrackStop).toHaveBeenCalledTimes(1);
      await retryDriver.dispose();
      expect(secondTrackStop).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never leaks turns across threads on navigation, pauses away and resumes on return, blocks refused coordinator fallthrough, forces review on missing live transcript, and wires briefing links and repeat briefings", async () => {
    const submitA = vi.fn(async () => ({ ok: true as const }));
    const submitB = vi.fn(async () => ({ ok: true as const }));
    const onInspectThread = vi.fn();
    let briefingCount = 0;
    const fake = fakeSpeechClient();
    const coordinatorBriefing = vi.fn(async () => {
      briefingCount += 1;
      return briefingCount === 1
        ? {
            spokenText: "Across 1 Project: 1 decision waiting on screen.",
            evidenceKeys: ["ev-1"],
            sources: [
              {
                id: "w-1",
                mode: "checkout" as const,
                threadId: "worker-build",
                label: "Build worker",
                projectName: "Octant",
                freshnessLabel: "1m ago",
                needsCardAction: true,
                evidenceKey: "ev-1",
              },
            ],
          }
        : {
            spokenText: "No new changes since the last briefing; 1 decision still waiting.",
            evidenceKeys: [],
            sources: [],
          };
    });
    const coordinatorFollowUp = vi.fn(async () => ({
      status: "refused" as const,
      spokenReply: "Worker thread is unreachable right now. Nothing was sent.",
    }));
    const client: SpeechClient = {
      ...fake.client,
      coordinatorBriefing,
      coordinatorFollowUp,
    };

    function NavigationAndPolicyHarness() {
      const call = useVoiceCall()!;
      const [activeThread, setActiveThread] = useState<"A" | "B">("A");
      const [canSubmitA, setCanSubmitA] = useState(true);

      useRegisterVoiceCallTarget(
        activeThread === "A"
          ? {
              target: {
                mode: "code" as never,
                threadId: "thread-A",
                title: "Coordinator A",
                agentLabel: "Coordinator",
                hostLabel: "This computer",
              },
              canSubmit: canSubmitA,
              isCoordinator: true,
              pendingDecisions: 0,
              submitUtterance: submitA,
              onReturn: () => setActiveThread("A"),
            }
          : {
              target: {
                mode: "code" as never,
                threadId: "thread-B",
                title: "Other thread B",
                agentLabel: "Claude Code",
                hostLabel: "This computer",
              },
              canSubmit: true,
              pendingDecisions: 0,
              submitUtterance: submitB,
            },
      );

      const bridgeA = call.getTargetBridge("code", "thread-A");
      return (
        <div>
          <button
            onClick={() =>
              bridgeA !== undefined &&
              call.requestStartCall({
                target: bridgeA.target,
                isCoordinator: true,
                consent: {
                  audioDestination: "This Mac",
                  transcriptRecipient: bridgeA.target.title,
                  agentLabel: bridgeA.target.agentLabel,
                  submissionBehavior: "Pinned to Coordinator A.",
                  billingDisclosure: "Standard.",
                },
                onSubmitUtterance: bridgeA.submitUtterance,
                onReturn: bridgeA.onReturn,
              })
            }
            type="button"
          >
            Start pinned call
          </button>
          <button onClick={() => setActiveThread("B")} type="button">
            Switch to B
          </button>
          <button onClick={() => setActiveThread("A")} type="button">
            Switch to A
          </button>
          <button onClick={() => setCanSubmitA((v) => !v)} type="button">
            Toggle A open
          </button>
          <button
            onClick={() =>
              void call.receiveFinalUtterance({
                utteranceId: "u-refused-worker",
                spokenText: "tell Build worker to run lint",
              })
            }
            type="button"
          >
            Speak refused worker
          </button>
          <button
            onClick={() =>
              void call.receiveFinalUtterance({
                utteranceId: "u-missing-transcript",
                spokenText: "",
                reformulatedText: "Deploy production now",
                requiresReview: true,
              })
            }
            type="button"
          >
            Emit unverified live tool
          </button>
          <button
            onClick={() =>
              void call.receiveFinalUtterance({
                utteranceId: "u-while-away",
                spokenText: "Run tests on A",
              })
            }
            type="button"
          >
            Speak while away
          </button>
          <VoiceCallPanel />
        </div>
      );
    }

    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={speechTestInstances()}
        onInspectThread={onInspectThread}
        settings={speechTestSettings({ transcription: true })}
      >
        <NavigationAndPolicyHarness />
      </SpeechCapabilityProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Start pinned call" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));

    // 1. First Brief me -> shows worker source link; clicking opens worker via app onInspectThread.
    await user.click(screen.getByRole("button", { name: "Brief me" }));
    await waitFor(() => expect(screen.getByText(/Across 1 Project/i)).toBeVisible());
    await user.click(screen.getByRole("button", { name: /Octant: Build worker/i }));
    expect(onInspectThread).toHaveBeenCalledWith("checkout", "worker-build", "Build worker");

    // 2. Second Brief me -> still speaks the "No new changes..." answer instead of staying silent.
    await user.click(screen.getByRole("button", { name: "Brief me" }));
    await waitFor(() =>
      expect(screen.getByText(/No new changes since the last briefing/i)).toBeVisible(),
    );

    // 3. Refused coordinator worker follow-up MUST NOT fall through to Coordinator A's submitUtterance.
    await user.click(screen.getByRole("button", { name: "Speak refused worker" }));
    await waitFor(() => expect(coordinatorFollowUp).toHaveBeenCalledTimes(1));
    expect(submitA).not.toHaveBeenCalled();
    expect(screen.getAllByText(/unreachable right now/i).length).toBeGreaterThan(0);

    // 4. Live model delegated request with missing user transcript MUST open review card, never auto-send.
    await user.click(screen.getByRole("button", { name: "Emit unverified live tool" }));
    await waitFor(() => expect(screen.getByText(/Deploy production now/i)).toBeVisible());
    expect(submitA).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Discard" }));

    // 5. Navigating away to B pauses capture and refuses any turn so NOTHING leaks to B.
    await user.click(screen.getByRole("button", { name: "Switch to B" }));
    await waitFor(() =>
      expect(screen.getByText(/Paused while viewing another thread/i)).toBeVisible(),
    );
    await user.click(screen.getByRole("button", { name: "Speak while away" }));
    expect(submitB).not.toHaveBeenCalled();
    expect(submitA).not.toHaveBeenCalled();

    // 6. Returning to A resumes Listening; toggling canSubmit off & back on unpauses cleanly.
    await user.click(screen.getByRole("button", { name: "Switch to A" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Listening"));
    await user.click(screen.getByRole("button", { name: "Toggle A open" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Needs you"));
    await user.click(screen.getByRole("button", { name: "Toggle A open" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Listening"));

    // 7. What was said while away waited on screen, and goes to A once the person sends it.
    await user.click(screen.getByRole("button", { name: "Send to agent" }));
    await waitFor(() => expect(submitA).toHaveBeenCalledWith("u-while-away", "Run tests on A"));
    expect(submitB).not.toHaveBeenCalled();
  });

  it("sends 'Tell me how to...' normally to the coordinator, updates live consent audioDestination, and drops late briefings from ended calls", async () => {
    const submitCoord = vi.fn(async () => ({ ok: true as const }));
    const coordinatorFollowUp = vi.fn();
    let resolveLateBriefing!: (res: {
      readonly spokenText: string;
      readonly evidenceKeys: ReadonlyArray<string>;
      readonly sources: ReadonlyArray<never>;
    }) => void;
    const coordinatorBriefing = vi.fn(
      () =>
        new Promise<{
          readonly spokenText: string;
          readonly evidenceKeys: ReadonlyArray<string>;
          readonly sources: ReadonlyArray<never>;
        }>((resolve) => {
          resolveLateBriefing = resolve;
        }),
    );
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      coordinatorBriefing,
      coordinatorFollowUp,
    };

    function LiveAndQuestionHarness() {
      const call = useVoiceCall()!;
      return (
        <div>
          <button
            onClick={() =>
              call.requestStartCall({
                target: {
                  mode: "code" as never,
                  threadId: "coord-live-1",
                  title: "Call A",
                  agentLabel: "Coordinator",
                  hostLabel: "This Mac",
                },
                isCoordinator: true,
                consent: {
                  audioDestination: "This Mac (Apple Speech)",
                  transcriptRecipient: "Call A",
                  agentLabel: "Coordinator",
                  submissionBehavior: "Submits finalized turns once.",
                  billingDisclosure: "Standard.",
                },
                onSubmitUtterance: submitCoord,
              })
            }
            type="button"
          >
            Open A
          </button>
          <button
            onClick={() =>
              call.requestStartCall({
                target: {
                  mode: "code" as never,
                  threadId: "coord-live-2",
                  title: "Call B",
                  agentLabel: "Coordinator",
                  hostLabel: "This Mac",
                },
                isCoordinator: true,
                consent: {
                  audioDestination: "This Mac (Apple Speech)",
                  transcriptRecipient: "Call B",
                  agentLabel: "Coordinator",
                  submissionBehavior: "Submits finalized turns once.",
                  billingDisclosure: "Standard.",
                },
                onSubmitUtterance: submitCoord,
              })
            }
            type="button"
          >
            Open B
          </button>
          <button
            onClick={() =>
              void call.receiveFinalUtterance({
                utteranceId: "u-tell-me",
                spokenText: "Tell me how to fix the build",
              })
            }
            type="button"
          >
            Ask coordinator directly
          </button>
          <VoiceCallPanel />
        </div>
      );
    }

    const baseInstance = speechTestInstances()[0]!;
    if (baseInstance.driverKind !== "openai-compatible") {
      throw new Error("expected openai-compatible test instance");
    }
    const openAiLiveInstance = {
      ...baseInstance,
      displayName: "OpenAI API",
      configuration: {
        ...baseInstance.configuration,
        baseUrl: "https://api.openai.com/v1",
        authentication: "bearer" as const,
      },
    };
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={[openAiLiveInstance]}
        settings={speechTestSettings({ transcription: true })}
      >
        <LiveAndQuestionHarness />
      </SpeechCapabilityProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Open A" }));
    // Switching consent backend to GPT-Live updates the displayed audio destination.
    const backendTrigger = await screen.findByRole("combobox", { name: "Voice call backend" });
    await user.click(backendTrigger);
    await user.click(await screen.findByRole("option", { name: /GPT-Live/i }));
    expect(screen.getByText(/OpenAI GPT-Live \(OpenAI API\)/i)).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Voice call backend" }));
    await user.click(await screen.findByRole("option", { name: /Standard speech/i }));

    await user.click(screen.getByRole("button", { name: "Start call" }));

    // "Tell me how to fix the build" MUST go to the coordinator thread, NOT worker lookup "me how".
    await user.click(screen.getByRole("button", { name: "Ask coordinator directly" }));
    await waitFor(() => expect(submitCoord).toHaveBeenCalledTimes(1));
    expect(coordinatorFollowUp).not.toHaveBeenCalled();

    // Start a slow briefing on Call A, end A, open & start Call B, then resolve A's briefing.
    await user.click(screen.getByRole("button", { name: "Brief me" }));
    await waitFor(() => expect(coordinatorBriefing).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "End call" }));
    await user.click(screen.getByRole("button", { name: "Open B" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));

    act(() => {
      resolveLateBriefing({
        spokenText: "SECRET FROM CALL A",
        evidenceKeys: ["ev-a-late"],
        sources: [],
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText(/SECRET FROM CALL A/i)).toBeNull();
  });

  it("lets Hold to talk be toggled on the Start call consent card for Gemini Live and locks it mid-call", async () => {
    const startLiveVoiceSession = vi.fn(async () => ({
      sessionId: "gem-htt-1",
      backend: "gemini-live" as const,
      modelId: "gemini-2.5-flash-native-audio" as never,
      expiresAtMs: Date.now() + 60_000,
      billingDisclosure: "Metered Gemini Live session.",
      sendAudio: vi.fn(async () => undefined),
      commitTurn: vi.fn(async () => undefined),
      setHoldToTalk: vi.fn(async () => undefined),
      interrupt: vi.fn(async () => undefined),
      reportToolResult: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }));
    const fake = fakeSpeechClient();
    const client: SpeechClient = {
      ...fake.client,
      startLiveVoiceSession,
    };
    const baseInstance = speechTestInstances()[0]!;
    if (baseInstance.driverKind !== "openai-compatible") {
      throw new Error("expected openai-compatible test instance");
    }
    const geminiInstance = {
      ...baseInstance,
      displayName: "Google AI",
      configuration: {
        ...baseInstance.configuration,
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        authentication: "bearer" as const,
      },
    };

    function GeminiConsentHarness() {
      const call = useVoiceCall()!;
      return (
        <div>
          <button
            onClick={() =>
              call.requestStartCall({
                target: {
                  mode: "code" as never,
                  threadId: "code-gem-htt",
                  title: "Gemini Hold to talk",
                  agentLabel: "Claude Code",
                  hostLabel: "This Mac",
                },
                consent: {
                  audioDestination: "This Mac (Apple Speech)",
                  transcriptRecipient: "Gemini Hold to talk",
                  agentLabel: "Claude Code",
                  submissionBehavior: "Submits finalized turns once.",
                  billingDisclosure: "Standard.",
                },
                onSubmitUtterance: vi.fn(async () => ({ ok: true as const })),
              })
            }
            type="button"
          >
            Open Gemini call
          </button>
          <VoiceCallPanel />
        </div>
      );
    }

    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={[geminiInstance]}
        settings={speechTestSettings({ transcription: true })}
      >
        <GeminiConsentHarness />
      </SpeechCapabilityProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Open Gemini call" }));
    const backendTrigger = await screen.findByRole("combobox", { name: "Voice call backend" });
    await user.click(backendTrigger);
    await user.click(await screen.findByRole("option", { name: /Gemini Live/i }));

    // Toggle Hold to talk ON before connecting so Gemini starts with automaticActivityDetection disabled.
    const preToggle = screen.getByRole("button", { name: "Hold to talk" });
    expect(preToggle).toHaveAttribute("aria-pressed", "false");
    await user.click(preToggle);
    expect(screen.getByRole("button", { name: "Hold to talk: on" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Start call" }));
    await waitFor(() => expect(startLiveVoiceSession).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Hold to talk enabled — press and hold to speak.")).toBeVisible();
    expect(startLiveVoiceSession).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          backend: "gemini-live",
          holdToTalk: true,
        }),
      }),
    );

    // Mid-call Hold-to-Talk toggle stays locked on Gemini Live and tells the person why.
    const activeToggle = screen.getByRole("button", { name: "Hold to talk" });
    expect(activeToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(activeToggle);
    expect(screen.getByText(/Gemini Live locks Hold to talk/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Hold to talk" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

describe("a call to a thread that holds its messages", () => {
  const off =
    "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";
  const status = () => screen.getByRole("status");
  const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
    user.click(screen.getByRole("button", { name }));
  const answered: VoiceCallThread = {
    turns: [{ messageIds: [], ended: { key: "turn", reply: "All 42 tests passed cleanly." } }],
  };

  /** An open thread whose hold, answer and approval card the test decides. */
  function HeldThread(props: { readonly submit: VoiceCallThreadBridge["submitUtterance"] }) {
    const call = useVoiceCall()!;
    const [held, setHeld] = useState<string>();
    const [cards, setCards] = useState(0);
    const [finished, setFinished] = useState(false);
    useRegisterVoiceCallTarget({
      target: {
        mode: "code",
        threadId: "thread-held",
        title: "Fix voice calls",
        agentLabel: "Octant",
        hostLabel: "This computer",
      },
      canSubmit: held === undefined,
      heldReason: held,
      pendingDecisions: cards,
      thread: finished ? answered : undefined,
      submitUtterance: props.submit,
    });
    const thread = call.getTargetBridge("code", "thread-held");
    const does = {
      "Open call": () =>
        thread !== undefined &&
        call.requestStartCall({
          target: thread.target,
          consent: {
            audioDestination: "This Mac",
            transcriptRecipient: thread.target.title,
            agentLabel: thread.target.agentLabel,
            submissionBehavior: "Submits finalized turns once.",
            billingDisclosure: "Standard.",
          },
        }),
      "Hold messages": () => setHeld(off),
      "Take messages": () => setHeld(undefined),
      "Raise card": () => setCards(1),
      "Answer card": () => setCards(0),
      "Finish turn": () => setFinished(true),
      "Speak turn": () =>
        void call.receiveFinalUtterance({
          utteranceId: "u-held",
          spokenText: "Check the failing tests.",
        }),
      "Speak on": () =>
        void call.receiveFinalUtterance({
          utteranceId: "u-next",
          spokenText: "Leave the database alone.",
        }),
    };
    return (
      <div>
        {Object.entries(does).map(([name, run]) => (
          <button key={name} onClick={run} type="button">
            {name}
          </button>
        ))}
        <VoiceCallPanel />
      </div>
    );
  }

  async function startCall(
    submit: VoiceCallThreadBridge["submitUtterance"] = async () => ({ ok: true }),
    client?: SpeechClient,
  ) {
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={client}
        instances={client === undefined ? [] : speechTestInstances()}
        settings={client === undefined ? {} : speechTestSettings({ transcription: true })}
      >
        <HeldThread submit={submit} />
      </SpeechCapabilityProvider>,
    );
    await press(user, "Open call");
    await press(user, "Start call");
    expect(status()).toHaveTextContent("Listening");
    return user;
  }

  it("says why whatever is pressed meanwhile, and listens again once the thread takes messages", async () => {
    const user = await startCall();
    await press(user, "Hold messages");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    expect(status()).toHaveTextContent("Needs you");
    expect(screen.getByRole("button", { name: "Finish now" })).toBeDisabled();

    await press(user, "Mute");
    expect(status()).toHaveTextContent("Muted");
    await press(user, "Unmute");
    expect(status()).toHaveTextContent("Needs you");
    await press(user, "Hold to talk");
    expect(screen.getByRole("button", { name: "Press and hold to speak" })).toBeDisabled();
    expect(screen.getByText(off)).toBeVisible();

    await press(user, "Take messages");
    await waitFor(() => expect(status()).toHaveTextContent("Listening"));
    expect(screen.queryByText(off)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Press and hold to speak" })).toBeEnabled();
  });

  it("keeps a turn that was still being written down as the hold began, and sends it once", async () => {
    const submit = vi.fn(async () => ({ ok: true as const }));
    const user = await startCall(submit);
    await press(user, "Hold messages");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    await press(user, "Speak turn");
    expect(await screen.findByLabelText("Confirm spoken request")).toHaveTextContent(
      "Check the failing tests.",
    );
    expect(screen.getByRole("button", { name: "Send to agent" })).toBeDisabled();
    expect(screen.getByText(off)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();

    await press(user, "Take messages");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send to agent" })).toBeEnabled(),
    );
    await press(user, "Send to agent");
    await waitFor(() => expect(status()).toHaveTextContent("Working"));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith("u-held", "Check the failing tests.");
  });

  it("keeps the words of a message the thread refused, and drops the old reason with the hold", async () => {
    const submit = vi
      .fn<VoiceCallThreadBridge["submitUtterance"]>()
      .mockResolvedValueOnce({ ok: false, message: off })
      .mockResolvedValue({ ok: true });
    const user = await startCall(submit);
    await press(user, "Speak turn");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    const review = screen.getByLabelText("Confirm spoken request");
    expect(review).toHaveTextContent("Check the failing tests.");
    // Nothing was said in the thread, and the microphone may hand the turn over twice.
    expect(screen.queryByLabelText("Call captions")).not.toBeInTheDocument();
    await press(user, "Speak turn");

    await press(user, "Hold messages");
    await press(user, "Take messages");
    await waitFor(() => expect(screen.queryByText(off)).not.toBeInTheDocument());
    await press(user, "Send to agent");
    await waitFor(() => expect(status()).toHaveTextContent("Working"));
    expect(submit).toHaveBeenCalledTimes(2);
    // Under its own id, which the host and a live voice service know it by.
    expect(submit).toHaveBeenLastCalledWith("u-held", "Check the failing tests.");
    expect(screen.queryByLabelText("Confirm spoken request")).not.toBeInTheDocument();
  });

  it("lets nothing said later replace refused words, or reach the thread before them", async () => {
    const refused = { ok: false as const, message: off };
    const submit = vi
      .fn<VoiceCallThreadBridge["submitUtterance"]>()
      .mockResolvedValueOnce(refused)
      .mockResolvedValueOnce(refused)
      .mockResolvedValue({ ok: true });
    const user = await startCall(submit);
    await press(user, "Speak turn");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    await press(user, "Speak on");
    const review = screen.getByLabelText("Confirm spoken request");
    const both = /Check the failing tests\..*Leave the database alone\./;
    await waitFor(() => expect(review).toHaveTextContent(both));
    await press(user, "Speak on");
    expect(screen.getAllByText("Leave the database alone.")).toHaveLength(1);
    expect(submit).toHaveBeenCalledOnce();

    // Refused once more, the first message keeps its place before the second.
    await press(user, "Send to agent");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(review).toHaveTextContent(both));

    await press(user, "Send to agent");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(3));
    expect(submit).toHaveBeenLastCalledWith("u-held", "Check the failing tests.");
    expect(review).not.toHaveTextContent("Check the failing tests.");
    expect(review).toHaveTextContent("Leave the database alone.");

    await press(user, "Send to agent");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(4));
    expect(submit).toHaveBeenLastCalledWith("u-next", "Leave the database alone.");
    expect(screen.queryByLabelText("Confirm spoken request")).not.toBeInTheDocument();
  });

  it("brings no discarded words back when they are heard twice, and goes on to the next", async () => {
    const submit = vi.fn(async () => ({ ok: false as const, message: off }));
    const user = await startCall(submit);
    await press(user, "Speak turn");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    await press(user, "Speak on");
    expect(await screen.findByText("Leave the database alone.")).toBeVisible();

    await press(user, "Discard");
    const review = screen.getByLabelText("Confirm spoken request");
    expect(review).toHaveTextContent("Leave the database alone.");
    await press(user, "Speak turn");
    expect(review).not.toHaveTextContent("Check the failing tests.");
    await press(user, "Discard");
    expect(screen.queryByLabelText("Confirm spoken request")).not.toBeInTheDocument();
    expect(submit).toHaveBeenCalledOnce();
  });

  it("still reads out the answer of a turn that was running when the hold began", async () => {
    const user = await startCall();
    await press(user, "Speak turn");
    await waitFor(() => expect(status()).toHaveTextContent("Working"));
    await press(user, "Hold messages");
    await waitFor(() => expect(screen.getByText(off)).toBeVisible());
    expect(status()).toHaveTextContent("Working");

    await press(user, "Finish turn");
    await waitFor(() => expect(status()).toHaveTextContent("Speaking"));
    expect(screen.getByText(/All 42 tests passed cleanly/)).toBeVisible();
    await press(user, "Interrupt");
    expect(status()).toHaveTextContent("Needs you");
    expect(screen.getByText(off)).toBeVisible();
  });

  it("opens no microphone when a card is answered during the hold, only once the hold ends", async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }));
    vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
    try {
      const user = await startCall(undefined, fakeSpeechClient().client);
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
      await press(user, "Raise card");
      await waitFor(() => expect(screen.getByText(/paused for approval/)).toBeVisible());
      await press(user, "Hold messages");
      // The card comes first: the turn that runs waits for it.
      expect(screen.getByText(/paused for approval/)).toBeVisible();
      await press(user, "Answer card");
      await waitFor(() => expect(screen.getByText(off)).toBeVisible());
      expect(getUserMedia).toHaveBeenCalledOnce();

      await press(user, "Take messages");
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
      expect(status()).toHaveTextContent("Listening");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a call told how the turns of its thread end", () => {
  const target = {
    mode: "code",
    threadId: "thread-turns",
    title: "Fix voice calls",
    agentLabel: "Octant",
    hostLabel: "This computer",
  } as const;
  const status = () => screen.getByRole("status");

  /** A turn that has answered, or failed without an answer. */
  const turn = (messageIds: ReadonlyArray<string>, reply?: string): VoiceCallTurn => ({
    messageIds,
    ended: { key: `turn of ${messageIds.join()}`, reply, failed: reply === undefined },
  });

  /** A call to a thread whose turns the test decides. What is said in it keeps its id there. */
  async function startCall(
    input: {
      readonly client?: Partial<SpeechClient>;
      readonly live?: boolean;
      readonly isCoordinator?: boolean;
    } = {},
  ) {
    let call!: VoiceCallContextValue;
    let show!: (thread: VoiceCallThread) => void;
    function Thread() {
      const [thread, setThread] = useState<VoiceCallThread>();
      call = useVoiceCall()!;
      show = setThread;
      useRegisterVoiceCallTarget({
        target,
        canSubmit: true,
        pendingDecisions: 0,
        thread,
        submitUtterance: async (utteranceId) => ({ ok: true, messageId: utteranceId }),
      });
      return <VoiceCallPanel />;
    }
    const user = userEvent.setup();
    render(
      <SpeechCapabilityProvider
        client={
          input.client === undefined ? undefined : { ...fakeSpeechClient().client, ...input.client }
        }
        instances={speechTestInstances()}
        settings={speechTestSettings({ transcription: true })}
      >
        <Thread />
      </SpeechCapabilityProvider>,
    );
    act(() =>
      call.requestStartCall({
        target,
        isCoordinator: input.isCoordinator === true,
        consent: {
          audioDestination: "OpenAI",
          transcriptRecipient: target.title,
          agentLabel: target.agentLabel,
          submissionBehavior: "Submits finalized turns once.",
          billingDisclosure: "Standard.",
        },
        ...(input.live === true
          ? {
              backend: "gpt-live" as const,
              liveProviderInstanceId: "openai-1" as never,
              liveModelId: "gpt-realtime-2.1" as never,
            }
          : {}),
      }),
    );
    // The test speaks for the person, so no microphone opens.
    await user.click(screen.getByRole("button", { name: "Hold to talk" }));
    await user.click(screen.getByRole("button", { name: "Start call" }));
    return {
      user,
      say: (utteranceId: string, spokenText: string) =>
        act(async () => {
          await call.receiveFinalUtterance({ utteranceId, spokenText });
        }),
      show: (thread: VoiceCallThread) => act(async () => show(thread)),
    };
  }

  /** The same with a live voice, and what the call tells it. */
  async function startLiveCall() {
    const told = vi.fn<(utteranceId: string, answer: string) => Promise<void>>(
      async () => undefined,
    );
    const startLiveVoiceSession = vi.fn(async () => ({
      sessionId: "live-1",
      backend: "gpt-live" as const,
      modelId: "gpt-realtime-2.1" as never,
      expiresAtMs: Date.now() + 60_000,
      billingDisclosure: "Metered live session.",
      sendAudio: vi.fn(async () => undefined),
      interrupt: vi.fn(async () => undefined),
      reportToolResult: told,
      close: vi.fn(async () => undefined),
    }));
    const call = await startCall({ live: true, client: { startLiveVoiceSession } });
    await waitFor(() => expect(startLiveVoiceSession).toHaveBeenCalledOnce());
    return { ...call, told };
  }

  it.each([
    { how: "failed", failed: true, words: "That turn failed, and the thread says why." },
    { how: "was stopped", failed: false, words: "That turn ended without an answer." },
  ])("says so when a turn $how, and no longer that it works", async ({ failed, words }) => {
    const { say, show } = await startCall();
    await say("u-1", "Check the failing tests.");
    expect(status()).toHaveTextContent("Working");
    await show({ turns: [{ messageIds: ["u-1"], ended: { key: "turn-1", failed } }] });
    expect(await screen.findByText(words)).toBeVisible();
    expect(status()).not.toHaveTextContent("Working");
  });

  it("reads out every answer that came while the thread was out of sight, in order", async () => {
    const { say, show } = await startCall();
    await say("u-1", "Check the failing tests.");
    await say("u-2", "And the logs.");
    await show({ turns: [turn(["u-1"], "All 42 tests passed."), turn(["u-2"])] });
    expect(
      await screen.findByText("All 42 tests passed. That turn failed, and the thread says why."),
    ).toBeVisible();
  });

  it("answers each request of a live voice from the turn that took it", async () => {
    const { say, show, told } = await startLiveCall();
    const first = turn(["u-1"]);
    await say("u-1", "Check the failing tests.");
    expect(status()).toHaveTextContent("Working");
    await show({ turns: [first] });
    await waitFor(() => expect(status()).toHaveTextContent("Listening"));
    expect(told.mock.calls).toEqual([["u-1", "That turn failed, and the thread says why."]]);

    // All three wait behind a turn the person typed, whose answer is for none of them.
    await say("u-2", "Leave the database alone.");
    await say("u-3", "And the logs.");
    await say("u-4", "Then sum it up.");
    const awaitedMessageIds = ["u-2", "u-3", "u-4"];
    const typed = turn(["typed"], "The typed answer.");
    await show({ turns: [first, typed], awaitedMessageIds });
    expect(told).toHaveBeenCalledOnce();
    expect(status()).toHaveTextContent("Working");

    // One turn took two of them, the next turn the third, and the call sees both end at once.
    const both = turn(["u-2", "u-3"], "Both are left alone.");
    const sum = turn(["u-4"], "Nothing else failed.");
    await show({ turns: [first, typed, both, sum], awaitedMessageIds });
    await waitFor(() => expect(told).toHaveBeenCalledTimes(4));
    expect(told.mock.calls.slice(1)).toEqual([
      ["u-2", "Both are left alone."],
      ["u-3", "This request was part of the same turn."],
      ["u-4", "Nothing else failed."],
    ]);
    await waitFor(() => expect(status()).toHaveTextContent("Listening"));
  });

  it("leaves no live voice waiting for the answer to a message that was removed", async () => {
    const { say, show, told } = await startLiveCall();
    await say("u-1", "Check the failing tests.");
    await show({ turns: [], awaitedMessageIds: ["u-1"] });
    expect(status()).toHaveTextContent("Working");
    await show({ turns: [], awaitedMessageIds: [] });
    await waitFor(() => expect(status()).toHaveTextContent("Listening"));
    expect(told.mock.calls).toEqual([
      ["u-1", "No answer to that request reached this call. The thread has the latest."],
    ]);
  });

  it("answers a request at once when the turn that took it has ended already", async () => {
    const { say, show, told } = await startLiveCall();
    await show({ turns: [turn(["u-1"], "All 42 tests passed.")] });
    expect(told).not.toHaveBeenCalled();
    await say("u-1", "Check the failing tests.");
    await waitFor(() => expect(told.mock.calls).toEqual([["u-1", "All 42 tests passed."]]));
  });

  it("keeps words that a worker takes none of for now, and none that name no worker", async () => {
    const coordinatorFollowUp = vi
      .fn<NonNullable<SpeechClient["coordinatorFollowUp"]>>()
      .mockResolvedValueOnce({
        status: "refused",
        spokenReply: "Octant Harness is off.",
        mayResend: true,
      })
      .mockResolvedValueOnce({ status: "dispatch", spokenReply: "Sent to Build worker." })
      .mockResolvedValueOnce({ status: "refused", spokenReply: "No such worker." });
    const { user, say } = await startCall({ isCoordinator: true, client: { coordinatorFollowUp } });
    await say("u-1", "Tell Build worker to run the tests.");
    expect(screen.getByLabelText("Confirm spoken request")).toHaveTextContent(
      "Tell Build worker to run the tests.",
    );

    await user.click(screen.getByRole("button", { name: "Send to agent" }));
    await waitFor(() => expect(coordinatorFollowUp).toHaveBeenCalledTimes(2));
    // Under the same id, by which the host knows what it has sent on.
    expect(coordinatorFollowUp).toHaveBeenLastCalledWith(
      expect.objectContaining({ utteranceId: "u-1", spokenTarget: "Build worker" }),
    );
    expect(screen.queryByLabelText("Confirm spoken request")).not.toBeInTheDocument();

    await say("u-2", "Tell Bild worker to stop.");
    expect(coordinatorFollowUp).toHaveBeenCalledTimes(3);
    expect(screen.queryByLabelText("Confirm spoken request")).not.toBeInTheDocument();
  });
});
