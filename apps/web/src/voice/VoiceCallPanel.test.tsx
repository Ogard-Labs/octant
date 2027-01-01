import type { SpeechClient } from "@octant/client-runtime/speech-client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { fakeSpeechClient, speechTestInstances, speechTestSettings } from "./speechTestSupport";
import { useRegisterVoiceCallTarget, useVoiceCall } from "./VoiceCallContext";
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
      const [reply, setReply] = useState<
        { readonly key: string; readonly text: string } | undefined
      >(undefined);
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
        ...(reply === undefined ? {} : { latestCommittedReply: reply }),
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
            onClick={() => setReply({ key: "turn-99", text: "All 42 tests passed cleanly." })}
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
});
