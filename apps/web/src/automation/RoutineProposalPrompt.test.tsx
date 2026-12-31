import type { AutomationClient } from "@octant/client-runtime";
import type {
  RoutineAgentRequest,
  RoutineChangeRequest,
  RoutineProposal,
  RoutineProposalDecisionResult,
} from "@octant/contracts/automation";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadActivityRevisionsProvider } from "../polling/ThreadActivityRevisions";
import { noticePill } from "../composer/composerNotices.test-support";
import { ThreadPane } from "../shell/threadNotices.test-support";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { RoutineProposalPrompt } from "./RoutineProposalPrompt";

const thisThread = "bb000000-0000-4000-8000-000000000001";
const otherThread = "bb000000-0000-4000-8000-000000000002";
const proposalId = "bb000000-0000-4000-8000-000000000010";

function proposal(overrides: Partial<RoutineProposal> = {}): RoutineProposal {
  return {
    proposalId,
    threadId: thisThread,
    mode: "work",
    projectId: "bb000000-0000-4000-8000-000000000020",
    displayName: "Friday digest",
    taskPrompt: "Summarize this week's changes.",
    trigger: { kind: "weekly-local", weekdays: [5], localTime: "16:00", timeZone: "UTC" },
    missedRunPolicy: "skip",
    firstRunAt: "2026-11-06T16:00:00.000Z",
    requestedAt: "2026-10-31T10:00:00.000Z",
    ...overrides,
  } as RoutineProposal;
}

function changeRequest(overrides: Partial<RoutineChangeRequest> = {}): RoutineChangeRequest {
  return {
    kind: "routine-change-request",
    proposalId,
    threadId: thisThread,
    mode: "work",
    projectId: "bb000000-0000-4000-8000-000000000020",
    automationId: "bb000000-0000-4000-8000-000000000030",
    change: "pause",
    displayName: "Friday digest",
    expectedVersion: 3,
    reason: "The reports folder moved.",
    requestedAt: "2026-10-31T10:00:00.000Z",
    ...overrides,
  } as RoutineChangeRequest;
}

function client(proposals: ReadonlyArray<RoutineAgentRequest>) {
  const fake = {
    listProposals: vi.fn(async () => proposals),
    decideProposal: vi.fn(async (): Promise<RoutineProposalDecisionResult> => ({
      kind: "routine-proposal-declined",
    })),
  };
  return fake as unknown as AutomationClient & typeof fake;
}

function renderPrompt(fake: AutomationClient) {
  return render(
    <RoutineProposalPrompt
      className="thread-column"
      client={fake}
      threadId={thisThread}
      turnActive={false}
    />,
  );
}

describe("RoutineProposalPrompt", () => {
  it("shows the routine's name, schedule, and prompt for this thread", async () => {
    renderPrompt(client([proposal()]));

    const card = await screen.findByRole("group", { name: "Automation proposal" });
    expect(within(card).getByText("Proposal")).toBeVisible();
    expect(card).toHaveTextContent("Friday digest");
    expect(card).toHaveTextContent("(UTC)");
    expect(within(card).getByRole("group", { name: "The prompt it would send" })).toHaveTextContent(
      "Summarize this week's changes.",
    );
    // Dismissing is the way out, first; creating proceeds, last. The way out
    // keeps the name that says what it dismisses.
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => [
          button.getAttribute("aria-label") ?? button.textContent,
          button.getAttribute("data-variant"),
        ]),
    ).toEqual([
      ["Dismiss Friday digest", "secondary"],
      ["Create automation", "ask"],
    ]);
  });

  it("creates the routine in one click on the card", async () => {
    const fake = client([proposal()]);
    renderPrompt(fake);

    await userEvent.click(await screen.findByRole("button", { name: "Create automation" }));

    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "confirm" });
    await waitFor(() => expect(screen.queryByRole("group")).not.toBeInTheDocument());
  });

  it("declines and creates nothing when the person dismisses the card", async () => {
    const fake = client([proposal()]);
    renderPrompt(fake);

    await userEvent.click(await screen.findByRole("button", { name: "Dismiss Friday digest" }));

    expect(fake.decideProposal).toHaveBeenCalledTimes(1);
    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "decline" });
    await waitFor(() => expect(screen.queryByRole("group")).not.toBeInTheDocument());
  });

  it("says a follow-up goes back into this thread, and schedules it only when confirmed", async () => {
    const fake = client([
      proposal({
        displayName: "Check for the reply",
        trigger: { kind: "once", scheduledAt: "2026-11-01T08:00:00.000Z" },
        missedRunPolicy: "run-once",
        targetPolicy: "same-thread",
        firstRunAt: "2026-11-01T08:00:00.000Z",
      } as never),
    ]);
    renderPrompt(fake);

    const card = await screen.findByRole("group", { name: "Follow-up proposal" });
    expect(card).toHaveTextContent("Follow-up here");
    expect(card).toHaveTextContent("Check for the reply");
    expect(card).toHaveTextContent("new turn in this thread");
    expect(fake.decideProposal).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Schedule follow-up" }));
    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "confirm" });
  });

  it("shows that each run is a turn in this thread", async () => {
    renderPrompt(client([proposal({ targetPolicy: "same-thread" } as never)]));

    const card = await screen.findByRole("group", { name: "Automation proposal" });
    expect(card).toHaveTextContent("Runs in this thread");
    expect(card).toHaveTextContent("Each run is a new turn in this thread with this prompt");
    expect(within(card).getByRole("button", { name: "Create automation" })).toBeVisible();
  });

  it("names the level the proposing turn ran at on each kind of card", async () => {
    const once = {
      trigger: { kind: "once", scheduledAt: "2026-11-01T08:00:00.000Z" },
      targetPolicy: "same-thread",
      firstRunAt: "2026-11-01T08:00:00.000Z",
    };
    const { unmount } = renderPrompt(
      client([proposal({ ...once, runLevel: "full-access" } as never)]),
    );
    expect(await screen.findByRole("group", { name: "Follow-up proposal" })).toHaveTextContent(
      "new turn in this thread, at Full access, and is skipped",
    );
    unmount();

    const second = renderPrompt(client([proposal({ runLevel: "auto" } as never)]));
    expect(await screen.findByRole("group", { name: "Automation proposal" })).toHaveTextContent(
      "new thread in this Project with this prompt, at Auto.",
    );
    expect(screen.getByRole("group", { name: "Automation proposal" })).not.toHaveTextContent(
      "asks before it changes anything",
    );
    second.unmount();

    renderPrompt(client([proposal()]));
    expect(await screen.findByRole("group", { name: "Automation proposal" })).toHaveTextContent(
      "with this prompt, asking first.",
    );
  });

  it("leaves the level out of a Chat proposal, which has none", async () => {
    renderPrompt(
      client([
        proposal({
          mode: "chat",
          trigger: { kind: "once", scheduledAt: "2026-11-01T08:00:00.000Z" },
          targetPolicy: "same-thread",
          firstRunAt: "2026-11-01T08:00:00.000Z",
        } as never),
      ]),
    );

    const card = await screen.findByRole("group", { name: "Follow-up proposal" });
    expect(card).toHaveTextContent("new turn in this thread, and is skipped");
    expect(card).not.toHaveTextContent("level");
  });

  it("asks before pausing a routine, with the agent's reason, and pauses it only on the click", async () => {
    const fake = client([changeRequest()]);
    renderPrompt(fake);

    const card = await screen.findByRole("group", { name: "Pause automation request" });
    expect(card).toHaveTextContent("Friday digest");
    expect(card).toHaveTextContent("until you resume it");
    expect(card).toHaveTextContent("The reports folder moved.");
    expect(fake.decideProposal).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Pause automation" }));
    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "confirm" });
  });

  it("calls archiving a follow-up cancelling it, and keeps it when dismissed", async () => {
    const fake = client([changeRequest({ change: "archive", targetPolicy: "same-thread" })]);
    renderPrompt(fake);

    expect(
      await screen.findByRole("group", { name: "Cancel follow-up request" }),
    ).toHaveTextContent("will not be sent");
    await userEvent.click(screen.getByRole("button", { name: "Keep Friday digest" }));
    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "decline" });
  });

  it("keeps the card answerable when the host could not record the answer, and a retry submits", async () => {
    const fake = client([proposal()]);
    fake.decideProposal
      .mockResolvedValueOnce({
        kind: "routine-proposal-answer-unrecorded",
        message: "The answer could not be saved; nothing was changed. Try again.",
      })
      .mockResolvedValueOnce({ kind: "routine-proposal-gone" });
    renderPrompt(fake);

    await userEvent.click(await screen.findByRole("button", { name: "Create automation" }));
    expect(await screen.findByRole("group", { name: "Automation proposal" })).toBeInTheDocument();
    expect(
      screen.getByText("The answer could not be saved; nothing was changed. Try again."),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Create automation" }));
    expect(fake.decideProposal).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Automation proposal" })).not.toBeInTheDocument(),
    );
  });

  it("says why an answer the host refused failed, on the still-answerable card", async () => {
    const fake = client([proposal()]);
    fake.decideProposal
      .mockResolvedValueOnce({
        kind: "automation-command-failed",
        reason: "blocked",
        message: "The routine could not be created.",
      })
      .mockResolvedValueOnce({ kind: "routine-proposal-gone" });
    renderPrompt(fake);

    await userEvent.click(await screen.findByRole("button", { name: "Create automation" }));
    expect(await screen.findByRole("group", { name: "Automation proposal" })).toBeInTheDocument();
    expect(screen.getByText("The routine could not be created.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Create automation" }));
    expect(fake.decideProposal).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Automation proposal" })).not.toBeInTheDocument(),
    );
  });

  it("says why in the thread's pill once the proposal it could not act on is gone", async () => {
    const fake = client([proposal()]);
    fake.decideProposal.mockResolvedValueOnce({
      kind: "automation-command-failed",
      reason: "blocked",
      message: "The routine could not be created.",
    });
    const at = (toolApprovals: number) => (
      <ThreadActivityRevisionsProvider
        value={{ browserCaptures: 0, toolApprovals, threadFollowUps: 0, threadMessageQueue: 0 }}
      >
        <ThreadPane threadId={thisThread}>
          <RoutineProposalPrompt client={fake} threadId={thisThread} turnActive={false} />
        </ThreadPane>
      </ThreadActivityRevisionsProvider>
    );
    const { rerender } = render(at(1));
    await userEvent.click(await screen.findByRole("button", { name: "Create automation" }));
    // While the card stands the reason is on it, and only there.
    expect(await screen.findByText("The routine could not be created.")).toBeVisible();
    expect(document.querySelector(".thread-pill")).toBeNull();

    const next = proposal({ displayName: "Monday plan" });
    fake.listProposals.mockResolvedValue([
      { ...next, proposalId: "bb000000-0000-4000-8000-000000000011" } as RoutineProposal,
    ]);
    rerender(at(2));

    // The next card never carries another one's failure.
    const card = await screen.findByRole("button", { name: "Dismiss Monday plan" });
    await waitFor(() =>
      expect(noticePill()).toHaveTextContent(
        "Couldn't act on your answer. The routine could not be created.",
      ),
    );
    expect(card.closest("[role=group]")).not.toHaveTextContent("could not be created");
    await userEvent.click(within(noticePill()).getByRole("button", { name: "Dismiss" }));
    expect(document.querySelector(".thread-pill")).toBeNull();
  });

  it("shows nothing for another thread's proposal", async () => {
    const fake = client([proposal({ threadId: otherThread } as never)]);
    const { container } = renderPrompt(fake);

    await waitFor(() => expect(fake.listProposals).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["turn-finished", "finishes its turn"],
    ["done", "is settled"],
  ])("describes the %s condition and waits only when confirmed", async (condition, phrase) => {
    const finishWaitProposal = {
      kind: "routine-finish-wait-proposal",
      proposalId,
      threadId: thisThread,
      mode: "work",
      projectId: "bb000000-0000-4000-8000-000000000020",
      displayName: "Continue after build",
      action: "same-thread",
      taskPrompt: "Review the generated output.",
      targetThreadId: otherThread,
      targetMode: "code",
      targetProjectId: "bb000000-0000-4000-8000-000000000021",
      condition,
      expiresAt: "2026-11-07T10:00:00.000Z",
      requestedAt: "2026-10-31T10:00:00.000Z",
    } as unknown as RoutineAgentRequest;
    const fake = client([finishWaitProposal]);
    renderPrompt(fake);

    const card = await screen.findByRole("group", {
      name: "Follow-up proposal for another thread",
    });
    expect(card).toHaveTextContent("Continue after build");
    expect(card).toHaveTextContent(`thread bb000000 ${phrase}`);
    expect(card).toHaveTextContent("Review the generated output.");
    expect(fake.decideProposal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Wait for thread" }));
    expect(fake.decideProposal).toHaveBeenCalledWith({ proposalId, decision: "confirm" });
  });

  it.each([
    { where: "on this computer", away: false, said: "“Build the importer” (thread bb000000)" },
    {
      where: "on another computer",
      away: true,
      said: "“Build it there” (thread bb000000) on another computer",
    },
  ])("names a watched thread this window lists $where, with its id", async ({ away, said }) => {
    const wait = {
      kind: "routine-finish-wait-proposal",
      proposalId,
      threadId: thisThread,
      mode: "work",
      projectId: "bb000000-0000-4000-8000-000000000020",
      displayName: "Continue after build",
      action: "same-thread",
      taskPrompt: "Review the generated output.",
      targetThreadId: otherThread,
      targetMode: "code",
      targetProjectId: "bb000000-0000-4000-8000-000000000021",
      ...(away ? { targetMemberId: "host-workstation-01" } : {}),
      condition: "turn-finished",
      expiresAt: "2026-11-07T10:00:00.000Z",
      requestedAt: "2026-10-31T10:00:00.000Z",
    } as unknown as RoutineAgentRequest;
    render(
      <ThreadReferencesContext.Provider
        value={
          {
            chat: [],
            work: [],
            code: [{ threadId: otherThread, title: "Build the importer" }],
            withProviderMark: (thread: unknown) => thread,
            projects: [],
            onOpen: vi.fn(),
            elsewhere: [
              {
                title: "Build it there",
                hostDisplayName: "Workstation",
                ref: { hostId: "host-workstation-01" },
                payload: { threadId: otherThread, mode: "code" },
              },
            ],
          } as never
        }
      >
        <RoutineProposalPrompt client={client([wait])} threadId={thisThread} turnActive />
      </ThreadReferencesContext.Provider>,
    );
    const card = await screen.findByRole("group", {
      name: "Follow-up proposal for another thread",
    });
    expect(card).toHaveTextContent(`Once, when ${said} finishes its turn.`);
  });
});
