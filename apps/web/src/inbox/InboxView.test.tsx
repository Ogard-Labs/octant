import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderUsageLimitsSnapshot,
} from "@octant/contracts";
import type { LinearIssueRow } from "@octant/contracts/linear-issues";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { EnvironmentPlanRows } from "../environment/EnvironmentPlanRows";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { RailAccount } from "../shell/SidebarProfile";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decision, decisionsFixture, suggestion } from "../decisions/decisions.test-fixtures";
import {
  codeApproval,
  codeDecision,
  codeQuestion,
  pendingIds,
  workChildApproval,
  workDecision,
  workLeadApproval,
  workLeadQuestion,
} from "../palette/pendingRequests.test-fixtures";
import type { AssignedLinearIssuesList } from "./loadAssignedLinearIssues";
import { decodeThreadPendingRequest } from "@octant/contracts/pending-requests";
import { WorkflowRunsContext } from "../automation/workflows/workflowRunsAccess";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import { ProjectIconContext } from "../projects/ProjectIcon";
import { iconSourceFor } from "../projects/projectIcon.test-support";
import { InboxView, type InboxDecisionSource } from "./InboxView";
import { boardSource, codeBoardCard } from "../threadBoard/boardCards.test-fixtures";
import { InboxNavigationContext, type InboxNavigation } from "./inboxNavigation";

const stylesheet = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");

const linearRow: LinearIssueRow = {
  id: "11111111-1111-4111-8111-111111111111",
  identifier: "ENG-12",
  title: "Browse issues in the workspace",
  state: { name: "In Progress", type: "started" },
  assignee: "Ada",
  url: "https://linear.app/ogard-labs/issue/ENG-12",
};

const linearPage: AssignedLinearIssuesList = {
  rows: [linearRow],
  hasNextPage: false,
  truncated: false,
};

function decisionSource(
  answerClients: ReturnType<typeof decisionClients>,
  ...reads: ReadonlyArray<ReadonlyArray<ReturnType<typeof codeDecision>>>
): InboxDecisionSource {
  let index = 0;
  return {
    pendingRequestClient: {
      list: vi.fn(async () => {
        const requests = reads[Math.min(index, reads.length - 1)] ?? [];
        index += 1;
        return { requests, truncated: false };
      }),
    },
    answerClients: answerClients as unknown as InboxDecisionSource["answerClients"],
    feedRevision: 0,
    settings: undefined,
    workspace: undefined,
    modes: ["work", "code"],
    now: Date.parse("2026-10-06T08:10:00.000Z"),
    projectNames: new Map([[pendingIds.project, "octant"]]),
    onOpenThread: vi.fn(),
  };
}

function decisionClients() {
  return {
    folderlessThreadClient: { execute: vi.fn(async () => ({})) },
    checkoutThreadClient: {
      executeOperation: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
      putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
    },
    workRequestClient: { execute: vi.fn(async () => ({})) },
    folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
  };
}

describe("InboxView decisions", () => {
  it("previews a numbered choice and sends it only after Reply", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    render(
      <InboxView
        attentionItems={[]}
        decisions={decisionSource(clients, [codeDecision()], [])}
        onOpenThread={vi.fn()}
      />,
    );

    const row = await screen.findByRole("group", { name: "Fix the parser asks you to decide" });
    expect(within(row).getByText("octant")).toBeInTheDocument();
    const first = within(row).getByRole("button", { name: /Open it/ });
    const second = within(row).getByRole("button", { name: /Wait for review/ });
    expect(first).toHaveAttribute("aria-keyshortcuts", "1");
    first.focus();
    const reply = within(row).getByRole("button", { name: "Reply" });
    // The open question is the page's one card, and Reply comes straight after its choices.
    expect(row.closest("li")).toHaveAttribute("data-open");
    expect(second.nextElementSibling).toBe(reply);
    await user.keyboard("{ArrowDown}");
    expect(second).toHaveFocus();
    expect(reply).toBeDisabled();
    await user.keyboard("1");
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(clients.checkoutThreadClient.putEvidence).not.toHaveBeenCalled();
    await user.click(reply);
    await waitFor(() =>
      expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start-provider-turn",
          threadId: pendingIds.checkoutThread,
        }),
      ),
    );
    expect(clients.checkoutThreadClient.putEvidence).toHaveBeenCalledWith(
      pendingIds.checkoutThread,
      "Open it",
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Fix the parser asks you to decide" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows one set of choices at a time and keeps a selection with its own request", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    render(
      <InboxView
        attentionItems={[]}
        decisions={decisionSource(clients, [codeDecision(), workDecision()])}
        onOpenThread={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Wait for review/ }));
    expect(screen.queryByRole("button", { name: /Revenue/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Which chart/ }));
    expect(screen.getByRole("button", { name: /Revenue/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Wait for review/ })).toBeNull();
    expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    expect(clients.folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("keeps a decision note across source tabs and sends only the visible choice and note", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    render(
      <InboxView
        attentionItems={[]}
        decisions={decisionSource(clients, [codeDecision()], [])}
        loadAssignedLinearIssues={async () => linearPage}
        onOpenThread={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Open it/ }));
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await user.keyboard("Use branch 2");
    await user.click(screen.getByRole("tab", { name: /Linear/ }));
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Needs you/ }));
    expect(screen.getByRole("textbox")).toHaveValue("Use branch 2");
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(clients.checkoutThreadClient.putEvidence).toHaveBeenCalledExactlyOnceWith(
      pendingIds.checkoutThread,
      "Open it\n\nUse branch 2",
    );
  });

  it("keeps the row with one quiet line when the host refuses the turn", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    clients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "provider-turn-state",
      state: "failed",
      failure: { category: "invalid", message: "A turn is already running." },
    } as never);
    render(
      <InboxView
        attentionItems={[]}
        decisions={decisionSource(clients, [codeDecision()])}
        onOpenThread={vi.fn()}
      />,
    );

    const row = await screen.findByRole("group", { name: "Fix the parser asks you to decide" });
    await user.click(within(row).getByRole("button", { name: /Wait for review/ }));
    expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    await user.click(within(row).getByRole("button", { name: "Reply" }));
    expect(await within(row).findByRole("status")).toHaveTextContent("A turn is already running.");
    expect(
      screen.queryByText("Threads that need an answer or an approval show here."),
    ).not.toBeInTheDocument();
  });
});

describe("InboxView workflow questions", () => {
  it("opens a workflow question like a thread's question and sends the chosen answer with Reply", async () => {
    const user = userEvent.setup();
    const question = workflowQuestionFixture();
    const openRun = vi.fn();
    const answerQuestion = vi.fn(async () => ({ status: "answered" as const }));
    const source: InboxDecisionSource = {
      ...decisionSource(decisionClients(), [codeDecision()]),
      pendingRequestClient: {
        list: vi.fn(async () => ({ requests: [codeDecision(), question], truncated: false })),
      },
      projectNames: new Map([
        [pendingIds.project, "octant"],
        [String(question.projectId), "mail"],
      ]),
      now: Date.parse("2026-12-14T12:00:00.000Z"),
    };
    render(
      <WorkflowRunsContext.Provider value={{ readTurnOwner: vi.fn(), answerQuestion, openRun }}>
        <InboxView
          attentionItems={[]}
          decisionAccess={{ decisions: source, onOpenSource: vi.fn() }}
          onOpenThread={vi.fn()}
        />
      </WorkflowRunsContext.Provider>,
    );

    // One set of choices is open at a time: the decision leads, the question folds.
    await screen.findByRole("group", { name: "Fix the parser asks you to decide" });
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("2");
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    expect(screen.getByRole("button", { name: /^All/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /Decide/ })).toHaveTextContent("2");
    await user.click(screen.getByRole("button", { name: /triage.*Send the reply\?/ }));

    const row = screen.getByRole("group", { name: "triage asks: Send the reply?" });
    expect(screen.queryByRole("group", { name: "Fix the parser asks you to decide" })).toBeNull();
    // A choice that asks for a reason is reached through the run.
    expect(within(row).queryByRole("button", { name: /Hold/ })).toBeNull();
    const reply = within(row).getByRole("button", { name: "Reply" });
    expect(reply).toBeDisabled();
    await user.keyboard("1");
    expect(within(row).getByRole("button", { name: /Send/ })).toHaveFocus();
    expect(answerQuestion).not.toHaveBeenCalled();
    await user.click(reply);
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith(
      question,
      expect.objectContaining({ choice: "send" }),
    );
    await user.click(within(row).getByRole("button", { name: "Open run" }));
    expect(openRun).toHaveBeenCalledExactlyOnceWith({
      runId: String(question.runId),
      projectId: String(question.projectId),
    });
  });
});

describe("InboxView Project icon", () => {
  function inbox(source: ReturnType<typeof iconSourceFor>["source"]) {
    return render(
      <ProjectIconContext.Provider value={source}>
        <InboxView
          attentionItems={[]}
          decisions={decisionSource(decisionClients(), [codeDecision()])}
          onOpenThread={vi.fn()}
        />
      </ProjectIconContext.Provider>,
    );
  }

  it("draws the Project's image on the decision when the host has an icon", async () => {
    const { container } = inbox(iconSourceFor([pendingIds.project]).source);
    await waitFor(() =>
      expect(container.querySelector(".pending-request__head img.project-icon")).not.toBeNull(),
    );
  });

  it("shows the Project's own mark when the host has no icon", async () => {
    const { fetcher, source } = iconSourceFor([]);
    const { container } = inbox(source);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(container.querySelector(".pending-request__head img.project-icon")).toBeNull();
    expect(
      container.querySelector(".pending-request__head .project-mark[data-scene]"),
    ).not.toBeNull();
  });
});

describe("InboxView triage", () => {
  it("returns to the expanded question and scroll position using the latest requests", async () => {
    const user = userEvent.setup();
    const other = workDecision();
    const visit = vi.fn<InboxNavigation["visit"]>();
    const navigation = {
      visit,
      position: undefined,
      back: undefined,
      pairedHostId: undefined,
      leave: vi.fn(),
    };
    const inbox = (requests: readonly (typeof decision)[], key: string) => (
      <InboxNavigationContext.Provider
        value={{ ...navigation, position: visit.mock.lastCall?.[0].position }}
      >
        <InboxView
          key={key}
          attentionItems={[]}
          decisionAccess={decisionsFixture({ requests, suggestions: [] })}
          onOpenThread={vi.fn()}
        />
      </InboxNavigationContext.Provider>
    );
    const { container, rerender } = render(inbox([decision, other], "initial"));
    await user.click(screen.getByRole("button", { name: /Which chart/, expanded: false }));
    const body = () => container.querySelector<HTMLDivElement>(".surface__body");
    const before = body();
    if (!before) throw new Error("Missing Inbox scroll area");
    before.scrollTop = 210;
    await user.click(screen.getByRole("button", { name: "View original" }));
    expect(visit).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "work",
        threadId: other.threadId,
        position: expect.objectContaining({ scrollTop: 210 }),
      }),
    );
    rerender(inbox([decision, other], "back"));
    expect(screen.getByRole("button", { name: /Revenue/ })).toBeVisible();
    expect(body()?.scrollTop).toBe(210);
    rerender(inbox([decision], "answered"));
    expect(screen.queryByText(other.text)).toBeNull();
    expect(screen.getByRole("button", { name: /Wait for review/ })).toBeVisible();
  });

  it("opens a thread separately from expanding its question even when two questions match", async () => {
    const user = userEvent.setup();
    const other = decodeThreadPendingRequest({ ...workDecision(), text: decision.text });
    const access = decisionsFixture({ requests: [decision, other] });
    const onOpenThread = vi.fn();
    render(
      <InboxView
        attentionItems={[]}
        decisionAccess={{ ...access, decisions: { ...access.decisions, onOpenThread } }}
        onOpenThread={vi.fn()}
      />,
    );
    const project = within(screen.getByRole("region", { name: "Octant" }));
    expect(project.getAllByText("Octant")).toHaveLength(1);
    expect(project.getByRole("button", { name: decision.threadTitle })).toBeVisible();
    const folded = project.getByRole("button", { name: /Quarterly report/, expanded: false });
    const foldedTitle = project.getByRole("button", { name: other.threadTitle });
    expect(folded).not.toContainElement(foldedTitle);
    expect(folded).toHaveTextContent(decision.text);
    foldedTitle.focus();
    await user.keyboard("{Enter}");
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(other);
    expect(folded).toHaveAttribute("aria-expanded", "false");
    await user.click(folded);
    expect(onOpenThread).toHaveBeenCalledOnce();
    const title = project.getByRole("button", { name: other.threadTitle });
    expect(title).toHaveFocus();
    expect(project.getByRole("button", { name: /Fix the parser/, expanded: false })).toBeVisible();
    await user.click(title);
    expect(onOpenThread).toHaveBeenCalledTimes(2);
    expect(onOpenThread).toHaveBeenLastCalledWith(other);
    const suggested = within(screen.getByRole("region", { name: "Suggested" }));
    await user.click(suggested.getByRole("button", { name: suggestion.threadTitle }));
    expect(onOpenThread).toHaveBeenLastCalledWith(suggestion);
    expect(suggested.getByText("Octant")).toBeVisible();
  });

  it("gathers earlier and current choices alongside threads that need attention", async () => {
    const earlier = decodeThreadPendingRequest({
      ...decision,
      historical: true,
      deferralKey: "d".repeat(64),
      requestedAt: "2026-10-06T08:00:00.000Z",
      text: "Should I open an issue?",
      answer: {
        threadId: pendingIds.checkoutThread,
        checkoutId: pendingIds.checkout,
        operationId: pendingIds.attempt,
      },
    });
    const user = userEvent.setup();
    const onOpenSource = vi.fn();
    const props = {
      attentionItems: [
        {
          signal: {
            threadId: pendingIds.folderThread,
            source: "work",
            reason: "question-asked",
            title: "Update report",
          },
        },
      ],
      onOpenThread: vi.fn(),
    } as const;
    const access = { ...decisionsFixture({ requests: [decision, earlier] }), onOpenSource };
    render(<InboxView {...props} decisionAccess={access} />);
    expect(screen.getByText("Update report")).toBeVisible();
    expect(screen.getByText(suggestion.text)).toBeVisible();
    expect(screen.getByRole("region", { name: "Suggested" })).toHaveTextContent("From replies");
    await user.click(screen.getByRole("button", { name: /Should I open the pull request now/ }));
    expect(screen.getByRole("button", { name: /Earlier turn/ })).toHaveTextContent(earlier.text);
    await user.click(screen.getByRole("button", { name: /Earlier turn/ }));
    const card = within(screen.getByRole("group", { name: "Fix the parser asks you to decide" }));
    await user.click(card.getByRole("button", { name: "Summary" }));
    expect(card.getByRole("button", { name: "Summary", expanded: true })).toBeVisible();
    await user.click(card.getByRole("button", { name: "View original" }));
    expect(onOpenSource).toHaveBeenCalledWith(earlier);
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    const decide = screen.getByRole("button", { name: /Decide/ });
    expect(decide).toHaveTextContent("3");
    await user.click(decide);
    expect(screen.queryByText("Update report")).not.toBeInTheDocument();
    expect(screen.getByText(suggestion.text)).toBeVisible();
  });

  it("counts a suggestion under its own heading, never beside Needs you", () => {
    const { rerender } = render(
      <InboxView
        attentionItems={[]}
        decisionAccess={decisionsFixture({
          requests: [codeApproval()],
          suggestions: [suggestion],
        })}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("Needs you 1");

    rerender(
      <InboxView
        attentionItems={[]}
        decisionAccess={decisionsFixture({ requests: [], suggestions: [suggestion] })}
        onOpenThread={vi.fn()}
      />,
    );
    // Only the suggestion is left: no heading stands over nothing.
    expect(screen.queryByRole("tab", { name: /Needs you/ })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Suggested" })).toHaveTextContent(suggestion.text);
  });

  it("shows an approval once, with deferred and offline items outside the active count", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const later = decodeThreadPendingRequest({
      ...workDecision(),
      deferralKey: "b".repeat(64),
      deferredUntil: "2026-10-06T12:00:00.000Z",
    });
    const paired = {
      asks: [
        { hostId: "lab", computer: "Lab", request: decision, readOnly: false },
        { hostId: "home", computer: "Home", request: decision, readOnly: true },
      ],
      onOpen,
    };
    render(
      <InboxView
        attentionItems={[
          {
            signal: {
              threadId: pendingIds.checkoutThread,
              reason: "approval-required",
              title: "Duplicate approval",
              source: "code",
            },
          },
        ]}
        decisionAccess={{
          ...decisionsFixture({ requests: [codeApproval(), later], suggestions: [] }),
          paired,
        }}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible();
    expect(screen.queryByText("Duplicate approval")).not.toBeInTheDocument();
    const deferred = screen.getByRole("region", { name: "Later" });
    expect(deferred).toHaveTextContent(later.text);
    expect(within(deferred).getByRole("button", { name: later.threadTitle })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Other computers" })).toBeVisible();
    const remote = within(screen.getByRole("region", { name: "Other computers" }));
    expect(remote.getByText("Not connected")).toBeVisible();
    expect(remote.getAllByText(decision.threadTitle)).toHaveLength(2);
    await user.click(remote.getByRole("button", { name: decision.threadTitle }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("lab", decision.threadId);
    await user.click(remote.getByRole("button", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    await user.click(screen.getByRole("button", { name: /Decide/ }));
    expect(screen.queryByText("Not connected")).not.toBeInTheDocument();
    expect(screen.queryByText(later.text)).not.toBeInTheDocument();
    expect(screen.getByText(decision.text)).toBeVisible();
  });

  it("offers retry for a paired failure and only opens a wait confirmed by live navigation", async () => {
    const user = userEvent.setup();
    const host = { hostId: "lab", computer: "Lab" };
    const access = decisionsFixture({ requests: [], suggestions: [] });
    const paired = { asks: [], failures: [host], retry: vi.fn(), onOpen: vi.fn() };
    const props = { attentionItems: [], onOpenThread: vi.fn() };
    const { rerender } = render(<InboxView {...props} decisionAccess={{ ...access, paired }} />);
    expect(screen.getByText("Couldn't load requests from Lab")).toBeVisible();
    expect(screen.queryByText(/Nothing needs/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(paired.retry).toHaveBeenCalledExactlyOnceWith("lab");

    const asks = [{ ...host, request: decision, readOnly: true, unavailable: true }];
    rerender(<InboxView {...props} decisionAccess={{ ...access, paired: { ...paired, asks } }} />);
    expect(screen.getByText("Requests unavailable")).toBeVisible();
    expect(screen.queryByText(decision.text)).toBeNull();
    expect(screen.queryByRole("button", { name: decision.threadTitle })).toBeNull();
    // A count of zero is not drawn.
    expect(screen.getByRole("tab", { name: "Needs you" })).toBeVisible();

    const waiting = [{ ...host, title: "Current title", threadId: decision.threadId }];
    // Only the other computer asks: its row stands right under Needs you, whose
    // count is its own, with no second heading to leave the first one empty.
    rerender(
      <InboxView
        {...props}
        decisionAccess={{ ...access, paired: { asks: [], waiting, onOpen: paired.onOpen } }}
      />,
    );
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("1");
    expect(
      within(screen.getByRole("region", { name: "Other computers" })).getByText("Current title"),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Other computers" })).toBeNull();
    rerender(
      <InboxView {...props} decisionAccess={{ ...access, paired: { ...paired, asks, waiting } }} />,
    );
    expect(screen.queryByText(decision.threadTitle)).toBeNull();
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("1");
    await user.click(screen.getByRole("button", { name: /^Current title/ }));
    expect(paired.onOpen).toHaveBeenCalledExactlyOnceWith("lab", decision.threadId);
  });

  it("distinguishes incomplete decision reads from an empty Inbox", () => {
    const props = { attentionItems: [], onOpenThread: vi.fn() };
    const { rerender } = render(
      <InboxView {...props} decisionAccess={decisionsFixture({ unavailable: true })} />,
    );
    expect(screen.getByText("Could not load decisions")).toBeVisible();
    expect(screen.queryByText(decision.text)).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing needs you")).not.toBeInTheDocument();
    rerender(<InboxView {...props} decisionAccess={decisionsFixture({ truncated: true })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("More decisions are waiting");
    expect(screen.getByText(decision.text)).toBeVisible();
  });

  it("shows only decisions once Decide is chosen, with the counts on the chips", async () => {
    const user = userEvent.setup();
    const source = decisionSource(decisionClients(), [codeDecision(), workChildApproval()]);
    render(<InboxView attentionItems={[]} decisions={source} onOpenThread={vi.fn()} />);

    await screen.findByRole("group", { name: "Quarterly report has an agent waiting for you" });
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    expect(screen.getByRole("button", { name: /Decide/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /Stuck/ })).toHaveTextContent("1");
    await user.click(screen.getByRole("button", { name: /Decide/ }));
    expect(screen.getByRole("group", { name: "Fix the parser asks you to decide" })).toBeVisible();
    expect(
      screen.queryByRole("group", { name: "Quarterly report has an agent waiting for you" }),
    ).not.toBeInTheDocument();
    // A window that cannot read the finished threads offers no filter for them.
    expect(screen.queryByRole("button", { name: /Finished/ })).toBeNull();
  });

  it("has no Needs you heading over the finished threads alone", async () => {
    const user = userEvent.setup();
    render(
      <InboxView
        attentionItems={[]}
        decisionAccess={decisionsFixture({ requests: [codeApproval()] })}
        finished={boardSource([codeBoardCard("01", "Tidy the parser")], [])}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: /Needs you/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    await user.click(screen.getByRole("button", { name: /Finished/ }));
    expect(screen.queryByRole("tab", { name: /Needs you/ })).not.toBeInTheDocument();
  });

  it("heads each Project group with its count and its urgent count", async () => {
    const source = decisionSource(decisionClients(), [
      decodeThreadPendingRequest({ ...codeDecision(), urgent: true }),
      workChildApproval(),
    ]);
    render(<InboxView attentionItems={[]} decisions={source} onOpenThread={vi.fn()} />);

    const group = await screen.findByRole("region", { name: "octant" });
    // With one group its count is the tab's own, so only the urgent part stands in the heading.
    expect(within(group).getByRole("heading")).toHaveTextContent(/octant1 urgent$/);
    expect(screen.getByRole("tab", { name: "Needs you 2" })).toBeVisible();
    expect(screen.queryByText(/waiting on you/)).toBeNull();
  });
});

describe("InboxView waiting subagents", () => {
  it("lists a waiting subagent beside a decision and opens its request without answering it", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    const source = decisionSource(clients, [codeDecision(), workChildApproval()]);
    render(<InboxView attentionItems={[]} decisions={source} onOpenThread={vi.fn()} />);

    const row = await screen.findByRole("group", {
      name: "Quarterly report has an agent waiting for you",
    });
    expect(within(row).getByText("Research agent needs your approval")).toBeInTheDocument();
    expect(within(row).getByText("octant")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Fix the parser asks you to decide" })).toBeVisible();
    expect(
      screen.queryByText("Threads that need an answer or an approval show here."),
    ).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Allow once|Deny/ })).toBeNull();

    await user.click(within(row).getByRole("button", { name: "Review request" }));
    expect(source.onOpenThread).toHaveBeenCalledExactlyOnceWith(workChildApproval());
    expect(clients.workRequestClient.execute).not.toHaveBeenCalled();
  });
});

describe("InboxView waiting agent approvals", () => {
  it("lists the agent's own approval and opens its thread without answering it", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    const source = decisionSource(clients, [workLeadApproval()]);
    render(<InboxView attentionItems={[]} decisions={source} onOpenThread={vi.fn()} />);

    const row = await screen.findByRole("group", { name: "Quarterly report needs your approval" });
    expect(within(row).getByText("edit: summary.md")).toBeInTheDocument();
    expect(
      screen.queryByText("Threads that need an answer or an approval show here."),
    ).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Allow once|Deny/ })).toBeNull();

    await user.click(within(row).getByRole("button", { name: "Review request" }));
    expect(source.onOpenThread).toHaveBeenCalledExactlyOnceWith(workLeadApproval());
    expect(clients.workRequestClient.execute).not.toHaveBeenCalled();
  });

  it("lists the approval once, not again as the thread's attention", async () => {
    render(
      <InboxView
        attentionItems={[
          {
            signal: {
              threadId: pendingIds.folderThread,
              reason: "approval-required",
              title: "Quarterly report",
              source: "work",
              detail: "Waiting for your approval.",
            },
          },
        ]}
        decisions={decisionSource(decisionClients(), [workLeadApproval()])}
        onOpenThread={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("group", { name: "Quarterly report needs your approval" }),
    ).toBeVisible();
    expect(screen.queryByText("Waiting for your approval.")).not.toBeInTheDocument();
  });

  it("lists a Work agent's own question once, not again as the thread's attention", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    const source = decisionSource(clients, [workLeadQuestion()]);
    render(
      <InboxView
        attentionItems={[
          {
            signal: {
              threadId: pendingIds.folderThread,
              reason: "question-asked",
              title: "Quarterly report",
              source: "work",
              detail: "Waiting for your answer.",
            },
          },
        ]}
        decisions={source}
        onOpenThread={vi.fn()}
      />,
    );

    const row = await screen.findByRole("group", {
      name: "Quarterly report is waiting for your answer",
    });
    expect(within(row).getByText("Which quarter should the summary cover?")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for your answer.")).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Review request" }));
    expect(source.onOpenThread).toHaveBeenCalledExactlyOnceWith(workLeadQuestion());
    expect(clients.workRequestClient.execute).not.toHaveBeenCalled();
  });

  it("keeps the thread's attention row when this window cannot read the list", () => {
    render(
      <InboxView
        attentionItems={[
          {
            signal: {
              threadId: pendingIds.folderThread,
              reason: "approval-required",
              title: "Quarterly report",
              source: "work",
              detail: "Waiting for your approval.",
            },
          },
        ]}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.getByText("Waiting for your approval.")).toBeVisible();
  });
});

describe("InboxView", () => {
  it("offers a button that starts a thread when nothing is waiting", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    render(<InboxView attentionItems={[]} onStartThread={onStartThread} onOpenThread={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Threads that need an answer or an approval show here.",
    );
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(onStartThread).toHaveBeenCalledOnce();
  });

  it("makes the assigned rows the focus stops, moved between with the arrow keys", async () => {
    const item = (number: number, title: string) => ({
      category: "issue" as const,
      owner: "octant",
      name: "octant",
      number,
      title,
      author: "octocat",
      updatedAt: "2026-08-28T10:00:00.000Z",
      url: `https://github.com/octant/octant/issues/${String(number)}`,
    });
    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={vi.fn(async () => ({
          kind: "assigned-work" as const,
          page: {
            items: [item(7, "Fix inbox"), item(8, "Trim the list")],
            freshness: { status: "fresh" as const },
          },
        }))}
        onOpenThread={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /GitHub/ }));
    const first = await screen.findByRole("link", { name: /Fix inbox/ });
    // The panel is no stop of its own: a ring round the whole list said nothing.
    expect(first.closest("[role=tabpanel]")).toHaveAttribute("tabindex", "-1");
    first.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: /Trim the list/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();
  });

  it("announces unseen GitHub and Linear rows to assistive technology", async () => {
    document.head.insertAdjacentHTML("beforeend", `<style>${stylesheet}</style>`);

    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={vi.fn(async () => ({
          kind: "assigned-work" as const,
          page: {
            items: [
              {
                category: "issue" as const,
                owner: "octant",
                name: "octant",
                number: 7,
                title: "Fix inbox",
                author: "octocat",
                updatedAt: "2026-08-28T10:00:00.000Z",
                url: "https://github.com/octant/octant/issues/7",
              },
            ],
            freshness: { status: "fresh" as const },
          },
        }))}
        loadAssignedLinearIssues={vi.fn(async () => linearPage)}
        onOpenThread={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    expect(screen.queryByRole("link")).toBeNull();
    const github = await screen.findByRole("tab", { name: /GitHub.*1 unseen.*1 assigned issue/ });
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveAttribute("aria-selected", "true");
    await user.click(github);
    expect(await screen.findByRole("link", { name: /Fix inbox/ })).toBeVisible();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /Linear/ })).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("1 unseen assigned issue");
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("link", { name: /Fix inbox/ })).toBeNull();
    expect(
      await screen.findByRole("link", { name: /Browse issues in the workspace/ }),
    ).toBeVisible();
    // The identifier is in the one meta ink; the row's glyph carries its state.
    expect(screen.getByText("ENG-12")).not.toHaveAttribute("data-forge-state");

    expect(screen.getByRole("link")).toHaveAccessibleName(/Unseen/);
    for (const label of screen.getAllByText("Unseen")) {
      expect(label).toHaveClass("sr-only");
    }
  });

  it("gives the GitHub tab the same Filter as Needs you, narrowing to what is unseen", async () => {
    const item = (number: number, title: string) => ({
      category: "issue" as const,
      owner: "octant",
      name: "octant",
      number,
      title,
      author: "octocat",
      updatedAt: "2026-08-28T10:00:00.000Z",
      url: `https://github.com/octant/octant/issues/${String(number)}`,
    });
    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={vi.fn(async () => ({
          kind: "assigned-work" as const,
          page: {
            items: [item(31, "Read already"), item(32, "Not read yet")],
            freshness: { status: "fresh" as const },
          },
        }))}
        onOpenThread={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /GitHub/ }));
    const read = await screen.findByRole("link", { name: /Read already/ });
    read.addEventListener("click", (event) => event.preventDefault());
    await user.click(read);
    // The unseen mark comes before the title it marks.
    const unread = screen.getByRole("link", { name: /Not read yet/ });
    const dot = unread.querySelector(".inbox-view__unseen");
    const title = unread.querySelector(".work-list__title");
    expect(dot?.nextElementSibling).toBe(title);

    const toggle = screen.getByRole("button", { name: "Inbox filters" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    // Filter says the bar it opened is open, and names it.
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const bar = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(bar).toContainElement(screen.getByRole("group", { name: "Filter GitHub work" }));
    await user.click(screen.getByRole("button", { name: /^Unseen/ }));
    expect(screen.queryByRole("link", { name: /Read already/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Not read yet/ })).toBeVisible();
  });

  it("draws an assigned pull request and issue with the list's open glyph and a state name", async () => {
    document.head.insertAdjacentHTML("beforeend", `<style>${stylesheet}</style>`);
    const base = {
      owner: "octant",
      name: "octant",
      author: "octocat",
      updatedAt: "2026-08-28T10:00:00.000Z",
    };

    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={vi.fn(async () => ({
          kind: "assigned-work" as const,
          page: {
            items: [
              {
                ...base,
                category: "review-request" as const,
                number: 9,
                title: "Colour the list",
                url: "https://github.com/octant/octant/pull/9",
              },
              {
                ...base,
                category: "issue" as const,
                number: 7,
                title: "Fix inbox",
                url: "https://github.com/octant/octant/issues/7",
              },
              {
                ...base,
                category: "pull-request" as const,
                draft: true,
                number: 11,
                title: "Sketch the list",
                url: "https://github.com/octant/octant/pull/11",
              },
            ],
            freshness: { status: "fresh" as const },
          },
        }))}
        onOpenThread={vi.fn()}
      />,
    );

    await userEvent.click(
      await screen.findByRole("tab", {
        name: /GitHub.*3 unseen.*1 review request.*1 assigned issue.*1 pull request update/,
      }),
    );
    const draft = await screen.findByRole("link", { name: /Draft pull request.*Sketch the list/ });
    expect(within(draft).getByRole("img")).toHaveAttribute("data-state", "draft");
    const pull = await screen.findByRole("link", { name: /Open pull request.*Colour the list/ });
    const issue = screen.getByRole("link", { name: /Open issue.*Fix inbox/ });
    for (const link of [pull, issue]) {
      expect(within(link).getByRole("img")).toHaveAttribute("data-state", "open");
      expect(link.querySelector(".work-list__state")).not.toBeNull();
    }
    // The row is the Issues row: repository on the meta line, number last.
    expect(pull).toHaveTextContent(/octant\/octant · .*#9$/);
    expect(within(pull).getByText("#9")).toHaveAttribute("data-forge-state", "open");
    expect(within(draft).getByText("#11")).toHaveAttribute("data-forge-state", "draft");
    expect(within(issue).getByRole("img")).toHaveAttribute("data-forge-state", "open");
  });

  it("draws a Linear issue's state as the Linear page does: its word in a quiet chip, its colour on the glyph", async () => {
    render(
      <InboxView
        attentionItems={[]}
        loadAssignedLinearIssues={vi.fn(async () => ({
          ...linearPage,
          rows: [
            linearRow,
            {
              ...linearRow,
              id: "22222222-2222-4222-8222-222222222222",
              identifier: "ENG-13",
              title: "Drop the old importer",
              state: { name: "Canceled", type: "canceled" },
            },
          ],
        }))}
        onOpenThread={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: /Linear/ }));
    const started = await screen.findByRole("link", { name: /Browse issues in the workspace/ });
    // Grey words on the meta line read as a second way to say a state the
    // Linear page says with a chip.
    expect(within(started).getByText("In Progress")).toHaveAttribute("data-slot", "status-chip");
    expect(within(started).getByText("In Progress")).toHaveAttribute("data-tone", "neutral");
    // A cancelled issue is the Linear page's grey, not a closed pull request's red.
    const canceled = screen.getByRole("link", { name: /Drop the old importer/ });
    expect(canceled.querySelector(".work-list__state")).toHaveAttribute(
      "data-forge-state",
      "not-planned",
    );
  });

  it("says when assigned Linear issues were truncated and offers to open Linear", async () => {
    document.head.insertAdjacentHTML("beforeend", `<style>${stylesheet}</style>`);
    const onOpenLinearIssues = vi.fn();

    render(
      <InboxView
        attentionItems={[]}
        loadAssignedLinearIssues={vi.fn(async () => ({
          rows: [linearRow],
          hasNextPage: true,
          truncated: true,
          endCursor: "page-2",
        }))}
        onOpenLinearIssues={onOpenLinearIssues}
        onOpenThread={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: /Linear/ }));
    expect(await screen.findByText(/Showing the first 1 assigned issues\./)).toBeVisible();
    await screen.getByRole("button", { name: "Open Linear" }).click();
    expect(onOpenLinearIssues).toHaveBeenCalledOnce();
  });
});

function waitingThread(id: string) {
  return {
    signal: {
      threadId: id,
      reason: "approval-required" as const,
      title: `Thread ${id}`,
      source: "work" as const,
    },
  };
}

describe("InboxView page", () => {
  it("says the date beside the title, and leaves the count to Needs you, when a thread needs the person", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 10, 11, 12, 0, 0));
    try {
      render(<InboxView attentionItems={[waitingThread("a")]} onOpenThread={vi.fn()} />);
      const line = screen.getByText(/Wednesday/);
      expect(line).toHaveTextContent(/November/);
      expect(line).not.toHaveTextContent(/waiting/);
      expect(screen.getByRole("tab", { name: "Needs you 1" })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says it once, in the card, when nothing waits on the person", () => {
    render(<InboxView attentionItems={[]} onOpenThread={vi.fn()} />);
    // No heading stands over nothing.
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getAllByText("Nothing needs you")).toHaveLength(1);
    expect(screen.getByText("Threads that need an answer or an approval show here.")).toBeVisible();
    expect(document.querySelector(".surface-header__detail")).toBeNull();
  });

  it("changes its date after midnight in a window with no decision source", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 10, 11, 23, 59, 30));
    try {
      render(<InboxView attentionItems={[waitingThread("a")]} onOpenThread={vi.fn()} />);
      expect(screen.getByText(/Wednesday/)).toBeVisible();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByText(/Thursday/)).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes from the page's head, whose Refresh says when it last read", async () => {
    const load = vi.fn(async () => ({
      kind: "assigned-work" as const,
      page: { items: [], freshness: { status: "fresh" as const } },
    }));
    const { container } = render(
      <InboxView attentionItems={[]} loadAssignedGithubWork={load} onOpenThread={vi.fn()} />,
    );
    const refresh = screen.getByRole("button", { name: "Refresh Inbox" });
    expect(refresh.closest(".surface__head")).not.toBeNull();
    expect(container.querySelectorAll('button[aria-label^="Refresh"]')).toHaveLength(1);
    await waitFor(() =>
      expect(refresh).toHaveAttribute("title", "Refresh Inbox · Updated just now"),
    );
    await userEvent.click(refresh);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("has no Refresh when it holds nothing but the window's own threads", () => {
    render(<InboxView attentionItems={[waitingThread("a")]} onOpenThread={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Refresh Inbox" })).toBeNull();
  });

  it("says in one sentence what each GitHub state is", async () => {
    const view = (load: () => Promise<never>) => (
      <InboxView attentionItems={[]} loadAssignedGithubWork={load} onOpenThread={vi.fn()} />
    );
    const { unmount } = render(view(() => new Promise(() => undefined)));
    await userEvent.click(screen.getByRole("tab", { name: /GitHub/ }));
    expect(
      within(screen.getByRole("region", { name: "GitHub" })).getByRole("status"),
    ).toHaveTextContent("Loading assigned work…");
    unmount();
    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={async () => ({
          kind: "assigned-work" as const,
          page: { items: [], freshness: { status: "fresh" as const } },
        })}
        onOpenThread={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("tab", { name: /GitHub/ }));
    expect(await screen.findByText("Nothing is assigned to you.")).toBeVisible();
  });

  it("keeps plan usage off the Inbox even when an account reports a window", async () => {
    const accountId = "10000000-0000-4000-8000-000000000001";
    const observedAt = "2026-10-20T12:00:00.000Z";
    const snapshot = (windows: ReadonlyArray<unknown>) =>
      decodeProviderUsageLimitsSnapshot({
        version: 1,
        refreshedAt: observedAt,
        entries: [
          {
            providerInstanceId: accountId,
            status: "available",
            source: "provider-runtime",
            observedAt,
            limits: {
              providerInstanceId: accountId,
              scope: "account",
              requests: { status: "unavailable" },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota: "available",
              source: "observed-evidence",
              confidence: "high",
              updatedAt: observedAt,
              rateLimitWindows: windows,
            },
          },
        ],
      });
    const account = decodeProviderInstance({
      id: accountId,
      displayName: "Claude Max",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: observedAt,
      updatedAt: observedAt,
    });
    const page = (windows: ReadonlyArray<unknown>) => (
      <PlanUsageProvider
        client={
          {
            list: vi.fn(() => Promise.resolve(snapshot(windows))),
          } as unknown as ProviderUsageLimitsClient
        }
        instances={[account]}
      >
        <InboxView attentionItems={[]} onOpenThread={vi.fn()} />
      </PlanUsageProvider>
    );
    render(page([{ window: "five_hour", status: "allowed", utilization: 0.4, observedAt }]));
    await waitFor(() => expect(screen.getByRole("region", { name: "Needs you" })).toBeVisible());
    expect(screen.queryByRole("region", { name: "Plan usage" })).toBeNull();
    expect(screen.queryByText("Claude Max")).toBeNull();
  });

  it("reads the plan limits once for the rail and a thread's Environment together", async () => {
    const accountId = "10000000-0000-4000-8000-000000000001";
    const observedAt = "2026-10-20T12:00:00.000Z";
    const snapshot = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: observedAt,
      entries: [
        {
          providerInstanceId: accountId,
          status: "available",
          source: "provider-runtime",
          observedAt,
          limits: {
            providerInstanceId: accountId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "observed-evidence",
            confidence: "high",
            updatedAt: observedAt,
            rateLimitWindows: [
              { window: "five_hour", status: "allowed", utilization: 0.4, observedAt },
            ],
          },
        },
      ],
    });
    const account = decodeProviderInstance({
      id: accountId,
      displayName: "Claude Max",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: observedAt,
      updatedAt: observedAt,
    });
    const list = vi.fn(() => Promise.resolve(snapshot));
    const onOpenSettings = vi.fn();
    render(
      <PlanUsageProvider
        client={{ list } as unknown as ProviderUsageLimitsClient}
        instances={[account]}
      >
        <RailAccount
          onOpenNavigator={vi.fn()}
          onOpenSettings={onOpenSettings}
          profile={{ ...defaultShellSettings().userProfile, displayName: "Ada" }}
        />
        <EnvironmentPlanRows providerInstanceId={decodeProviderInstanceId(accountId)} />
      </PlanUsageProvider>,
    );
    expect(await screen.findByText("60%")).toBeVisible();
    // The rail's face carries the ring, and its menu opens Usage.
    await waitFor(() => expect(document.querySelector(".rail-usage-ring")).not.toBeNull());
    const user = userEvent.setup();
    screen.getByRole("button", { name: "Account menu, Ada" }).focus();
    await user.keyboard("{Enter}");
    const row = await screen.findByRole("menuitem", { name: "Usage" });
    expect(row).toHaveAccessibleDescription(/60% left/);
    await user.click(row);
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "usage" });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("reads title, Needs you, GitHub in that order", async () => {
    render(
      <InboxView
        attentionItems={[]}
        loadAssignedGithubWork={async () => ({
          kind: "assigned-work" as const,
          page: { items: [], freshness: { status: "fresh" as const } },
        })}
        onOpenThread={vi.fn()}
      />,
    );
    const title = screen.getByRole("heading", { level: 1, name: "Inbox" });
    const needs = screen.getByRole("tab", { name: /Needs you/ });
    const github = screen.getByRole("tab", { name: /GitHub/ });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(title, needs)).toBe(true);
    expect(follows(needs, github)).toBe(true);
    await userEvent.click(github);
    await screen.findByText("Nothing is assigned to you.");
  });
});

it("keeps a deferred question discoverable once and wakes it without answering", async () => {
  const user = userEvent.setup();
  const clients = decisionClients();
  const question = {
    ...codeQuestion(),
    deferralKey: "a".repeat(64),
    deferredUntil: codeQuestion().requestedAt,
  };
  const source = {
    ...decisionSource(clients, [question]),
    now: Date.parse(question.requestedAt) - 1000,
  };
  const defer = vi.fn(async () => true);
  render(
    <InboxView
      attentionItems={[
        {
          signal: {
            threadId: String(question.threadId),
            reason: "question-asked",
            title: question.threadTitle,
            source: "code",
            detail: "Duplicate attention",
          },
        },
      ]}
      decisions={{
        ...source,
        pendingRequestClient: {
          list: async () => ({ requests: [question], truncated: false }),
          defer,
        },
      }}
      onOpenThread={vi.fn()}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Bring back now" }));
  expect(defer).toHaveBeenCalledExactlyOnceWith({ key: question.deferralKey, until: null });
  expect(screen.queryByText("Duplicate attention")).not.toBeInTheDocument();
  expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
});
