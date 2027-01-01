import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { useVoiceCall } from "./VoiceCallContext";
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
});
