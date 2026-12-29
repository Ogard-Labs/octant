import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  CoordinatorQuietActivityGroup,
  CoordinatorTranscriptContext,
  UnansweredTurnNotice,
} from "./CoordinatorQuietActivityGroup";
import { ReplyDetailContext } from "./replyDetail";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { TurnActivityRows } from "./TurnActivityRows";
import type { TurnActivity } from "./turnActivity";

const routineSentActivity: TurnActivity = {
  reasoning: "",
  rows: [
    {
      kind: "tool",
      id: "call-1",
      toolName: "octant_threads",
      state: "completed",
      sentMessages: [
        {
          threadId: "11111111-1111-4111-8111-111111111111",
          state: "delivered",
          firstWords: "Check build status",
        },
        {
          threadId: "22222222-2222-4222-8222-222222222222",
          state: "refused",
          reason: "Worker is archived",
          firstWords: "Follow up on archived worker",
        },
      ],
    },
  ],
};

describe("CoordinatorQuietActivityGroup", () => {
  it("folds routine worker updates behind an expandable summary and reveals them in place", async () => {
    const user = userEvent.setup();
    render(
      <CoordinatorQuietActivityGroup label="2 routine worker updates · 1 running" runningCount={1}>
        <p>Worker 1 finished</p>
        <p>Worker 2 acknowledged</p>
      </CoordinatorQuietActivityGroup>,
    );

    const toggle = screen.getByRole("button", { name: "2 routine worker updates · 1 running" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Worker 1 finished")).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Worker 1 finished")).toBeVisible();
    expect(screen.getByText("Worker 2 acknowledged")).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Worker 1 finished")).toBeNull();
  });

  it("expands automatically while transcript Find is open", () => {
    render(
      <RevealHiddenStepsContext.Provider value={true}>
        <CoordinatorQuietActivityGroup label="1 routine worker update" runningCount={0}>
          <p>Retained journaled entry</p>
        </CoordinatorQuietActivityGroup>
      </RevealHiddenStepsContext.Provider>,
    );

    expect(screen.getByText("Retained journaled entry")).toBeVisible();
  });

  it("expands automatically when a turn reveal targets an item inside the group and stays open after reveal completes", () => {
    const { rerender } = render(
      <CoordinatorQuietActivityGroup label="1 routine worker update" runningCount={0}>
        <p>Targeted routine reply</p>
      </CoordinatorQuietActivityGroup>,
    );
    expect(screen.queryByText("Targeted routine reply")).toBeNull();

    rerender(
      <CoordinatorQuietActivityGroup label="1 routine worker update" revealed runningCount={0}>
        <p>Targeted routine reply</p>
      </CoordinatorQuietActivityGroup>,
    );
    expect(screen.getByText("Targeted routine reply")).toBeVisible();

    // Once TranscriptWindow clears revealKey after scrolling, the group stays expanded.
    rerender(
      <CoordinatorQuietActivityGroup
        label="1 routine worker update"
        revealed={false}
        runningCount={0}
      >
        <p>Targeted routine reply</p>
      </CoordinatorQuietActivityGroup>,
    );
    expect(screen.getByText("Targeted routine reply")).toBeVisible();
  });

  it("folds successful routine sent-message receipts in quiet coordinator turns while keeping refused receipts visible", async () => {
    const user = userEvent.setup();
    render(
      <ReplyDetailContext.Provider value="answers">
        <CoordinatorTranscriptContext.Provider value={true}>
          <TurnActivityRows activity={routineSentActivity} running={false} settled />
        </CoordinatorTranscriptContext.Provider>
      </ReplyDetailContext.Provider>,
    );

    // Refused receipt stays visible immediately; successful routine receipt folds behind hidden steps.
    expect(screen.getByText(/Worker is archived/)).toBeVisible();
    expect(screen.queryByText(/Check build status/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /steps hidden/i }));
    expect(screen.getByText(/Check build status/)).toBeVisible();
  });

  it("keeps sent-message receipts visible on ordinary threads at Answers only", () => {
    render(
      <ReplyDetailContext.Provider value="answers">
        <CoordinatorTranscriptContext.Provider value={false}>
          <TurnActivityRows activity={routineSentActivity} running={false} settled />
        </CoordinatorTranscriptContext.Provider>
      </ReplyDetailContext.Provider>,
    );

    expect(screen.getByText(/Check build status/)).toBeVisible();
    expect(screen.getByText(/Worker is archived/)).toBeVisible();
  });

  it("renders a clear status fallback when a user turn ends without a visible reply", () => {
    render(
      <UnansweredTurnNotice
        notice={{
          headline: "Turn finished with no visible reply",
          detail: "Expand activity to inspect the steps or send a follow-up message to continue.",
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Turn finished with no visible reply");
  });
});
