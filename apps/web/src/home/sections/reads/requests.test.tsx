import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import {
  decodeWaitingAsk,
  type PendingRequest,
  type ThreadPendingRequest,
  type PendingRequestList,
  type WaitingAsk,
} from "@octant/contracts/pending-requests";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  codeChildQuestion,
  codeDecision,
  workChildApproval,
  workDecision,
  workLeadQuestion,
} from "../../../palette/pendingRequests.test-fixtures";
import {
  WorkflowRunsContext,
  type WorkflowRunsAccess,
} from "../../../automation/workflows/workflowRunsAccess";
import { workflowQuestionFixture } from "../../../automation/workflows/workflowTestFixtures";
import { HomePage } from "../../HomePage";
import { homeSources, findSection, renderSection } from "../HomeSectionsView.test-fixtures";
import { HomeSectionsView } from "../HomeSectionsView";
import { useWaitingRequestsReading } from "./requests";
import type { SharedPendingRequestRead } from "../../../pendingRequests/usePendingRequests";
import type { HomeSharedReads, WaitingRequestsReadSource } from "./sources";

const NOW = Date.parse("2026-10-06T10:00:00.000Z");

function at(minutesAgo: number): string {
  return new Date(NOW - minutesAgo * 60_000).toISOString();
}

const codeApproval = {
  mode: "code",
  kind: "approval",
  projectId: "project-code",
  threadId: "delivery-1",
  threadTitle: "Fix the flaky build",
  text: "Run: bun run test",
  approves: "tool-call",
  requestedAt: at(4),
  answer: { threadId: "delivery-1", checkoutId: "checkout-1", approvalId: "approval-1" },
} as unknown as ThreadPendingRequest;

const codeQuestion = {
  mode: "code",
  kind: "question",
  projectId: "project-code",
  threadId: "code-question-thread",
  threadTitle: "Pick a database",
  text: "Which database should the service use?",
  options: [{ label: "SQLite" }, { label: "Postgres" }],
  requestedAt: at(9),
  answer: {
    threadId: "code-question-thread",
    checkoutId: "checkout-2",
    requestId: "input-1",
  },
} as unknown as ThreadPendingRequest;

const workApproval = {
  mode: "work",
  kind: "approval",
  projectId: "project-work",
  threadId: "draft-1",
  threadTitle: "Quarterly notes",
  text: "Delete: old-draft.md",
  approves: "tool-call",
  requestedAt: at(2),
  answer: { requestId: "work-request-1", expectedVersion: 7 },
} as unknown as ThreadPendingRequest;

const folderlessQuestion = {
  mode: "chat",
  kind: "question",
  threadId: "notes-1",
  threadTitle: "Trip ideas",
  text: "Which month are you travelling?",
  options: [],
  requestedAt: at(1),
  answer: {
    threadId: "notes-1",
    expectedVersion: 3,
    turnId: "turn-1",
    attemptId: "attempt-1",
    requestId: "question-1",
  },
} as unknown as ThreadPendingRequest;

function reader(...reads: ReadonlyArray<ReadonlyArray<PendingRequest>>): PendingRequestClient {
  let index = 0;
  return {
    list: vi.fn(async () => {
      const requests = reads[Math.min(index, reads.length - 1)] ?? [];
      index += 1;
      return { requests, truncated: false };
    }),
  };
}

function clients() {
  return {
    folderlessThreadClient: { execute: vi.fn(async () => ({})) },
    checkoutThreadClient: {
      executeOperation: vi.fn(async () => ({ kind: "operation-accepted" })),
      putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
    },
    workRequestClient: { execute: vi.fn(async () => ({})) },
    folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
  };
}

function source(
  overrides: Partial<WaitingRequestsReadSource> & { readonly answerClients?: unknown } = {},
): WaitingRequestsReadSource {
  return {
    pendingRequestClient: reader([]),
    answerClients: clients() as unknown as WaitingRequestsReadSource["answerClients"],
    feedRevision: 0,
    settings: {},
    workspace: {},
    modes: ["chat", "work", "code"],
    projectNames: new Map([
      ["project-code", "octant"],
      ["project-work", "Finance"],
    ]),
    threadProviders: new Map(),
    now: NOW,
    onOpenThread: vi.fn(),
    onOpenInbox: vi.fn(),
    ...overrides,
  } as WaitingRequestsReadSource;
}

function renderNeedsYou(needsYou: WaitingRequestsReadSource) {
  return renderSection("needs-you", homeSources({ needsYou }));
}

/** The whole of Home, for what its title and its ground say of the queue. */
function renderPageWith(needsYou: WaitingRequestsReadSource) {
  const page = (next: WaitingRequestsReadSource) => (
    <HomePage
      counts={{ needYou: 0, working: 0, finished: 0 }}
      customization={{ order: [], visibility: [] }}
      onCustomizationChange={vi.fn()}
      onNewThread={vi.fn()}
      sources={homeSources({ needsYou: next })}
    />
  );
  const rendered = render(page(needsYou));
  return { rerenderPage: (next: WaitingRequestsReadSource) => rendered.rerender(page(next)) };
}

async function findCard() {
  return await findSection("Needs you");
}

/**
 * Moves the pointer off the section's list. A row answered here keeps its slot
 * while the pointer is over the list, and pressing an answer leaves it there.
 */
async function leave(section: HTMLElement) {
  const user = userEvent.setup();
  await user.hover(within(section).getByRole("list"));
  await user.unhover(within(section).getByRole("list"));
}

describe("Needs you on Home", () => {
  it("says a refused read failed, with Try again, and never that nothing waits", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    renderPageWith(
      source({
        shared: {
          read: {
            status: "ready",
            read: 0,
            requests: [],
            asks: [],
            workflowQuestions: [],
            lostOfferModes: new Set(),
            unavailable: true,
          },
          refresh,
        },
      }),
    );
    expect(await screen.findByText("Octant could not read what waits for you.")).toBeVisible();
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
    expect(document.querySelector("[data-quiet]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says nothing needs the person only once the list of what waits has said so", async () => {
    const waiting = (read: SharedPendingRequestRead["read"]) =>
      source({ shared: { read, refresh: vi.fn() } });
    const ready = {
      status: "ready",
      read: 1,
      requests: [],
      asks: [],
      workflowQuestions: [],
      lostOfferModes: new Set<WaitingAsk["mode"]>(),
    } as const;
    const { rerenderPage } = renderPageWith(waiting({ status: "loading" }));
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
    rerenderPage(waiting(ready));
    expect(screen.getByText(/Nothing needs you right now\./)).toBeVisible();
    // The count of threads knows nothing of a request no listed thread waits on.
    rerenderPage(waiting({ ...ready, requests: [codeApproval] }));
    expect(screen.getByText(/One request needs you\./)).toBeVisible();
    expect(await findCard()).toBeVisible();
  });

  it("a workflow question takes a row and counts in the heading", async () => {
    const user = userEvent.setup();
    const openRun = vi.fn();
    const access: WorkflowRunsAccess = {
      readTurnOwner: vi.fn(),
      answerQuestion: vi.fn(async () => ({ status: "answered" as const })),
      openRun,
    };
    const question = workflowQuestionFixture({
      choices: [
        { value: "send", label: "Send" },
        { value: "hold", label: "Hold" },
      ],
    });
    const needsYou = source({
      pendingRequestClient: reader([codeQuestion, question]),
      now: Date.parse("2026-12-14T12:00:00.000Z"),
    });
    // renderSection builds its own tree, so the access reaches it through a wrapper.
    const rendered = renderHook(() =>
      useWaitingRequestsReading(homeSources({ needsYou }), {
        generation: 0,
        pullRequests: undefined,
        automations: undefined,
        issues: undefined,
        turns: undefined,
        repositories: undefined,
        branchesToPush: undefined,
      }),
    );
    await waitFor(() => expect(rendered.result.current.status).toBe("ready"));
    const reading = rendered.result.current;
    const rows = reading.status === "ready" ? reading.rows : [];
    expect(rows.map((row) => row.title)).toEqual([
      "Pick a database",
      "triage asks: Send the reply?",
    ]);
    const custom = rows[1]?.custom?.(false);
    render(<WorkflowRunsContext.Provider value={access}>{custom}</WorkflowRunsContext.Provider>);
    const slot = screen.getByRole("group", { name: "triage asks: Send the reply?" });
    expect(
      within(slot)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["triage asks: Send the reply?", "Send", "Hold"]);
    await user.click(within(slot).getByRole("button", { name: "Send" }));
    expect(access.answerQuestion).toHaveBeenCalledOnce();
  });

  it("says once that GitHub is not set up when GitHub's issue read fails too", async () => {
    const onSettings = vi.fn();
    render(
      <HomeSectionsView
        counts={{ needYou: 0, working: 1, finished: 0 }}
        generation={0}
        onRefresh={vi.fn()}
        sections={[
          { id: "pull-requests", column: "main" },
          { id: "new-issues", column: "main" },
          { id: "open-issues", column: "main" },
        ]}
        sources={homeSources({
          pullRequests: {
            ...homeSources().pullRequests,
            availability: {
              status: "unavailable",
              sentence: "GitHub is not connected.",
              action: { label: "Connect", onSelect: onSettings },
            },
          },
          issues: {
            // GitHub's read fails the way it does while GitHub is not set up.
            githubClient: {
              readCatalogue: vi.fn().mockRejectedValue(new Error("not connected")),
            } as never,
            onPickIssue: vi.fn(),
          },
        })}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(onSettings).toHaveBeenCalledOnce();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getAllByText("GitHub is not connected.")).toHaveLength(1);
    expect(screen.queryByText(/could not read/)).toBeNull();
  });

  it("says what a decision asks and answers it in its thread", async () => {
    const decision = codeDecision();
    const onOpenThread = vi.fn();
    renderSection(
      "needs-you",
      homeSources({
        needsYou: source({
          pendingRequestClient: reader([decision]),
          onOpenThread,
          projectNames: new Map([[String(decision.projectId), "Octant"]]),
        }),
        now: NOW,
      }),
    );
    const card = await findCard();
    const row = await within(card).findByRole("group", {
      name: `${decision.threadTitle} asks you to decide`,
    });
    expect(within(row).getByText(`Octant · ${decision.text}`)).toBeVisible();
    await userEvent.click(within(row).getByRole("button", { name: decision.threadTitle }));
    expect(onOpenThread).toHaveBeenLastCalledWith(decision);
    await userEvent.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledTimes(2);
  });

  it("finds an offer in its thread, then removes the row with a note after a restart", async () => {
    const ask = decodeWaitingAsk({
      kind: "service-offer",
      mode: "chat",
      askId: "00000000-0000-4000-8000-000000000911",
      threadId: "00000000-0000-4000-8000-000000000912",
      threadTitle: "Trip images",
      requestedAt: at(1),
      text: "Generate an image?",
    });
    const onOpenAsk = vi.fn();
    const list = vi
      .fn<PendingRequestClient["list"]>()
      .mockResolvedValueOnce({
        requests: [],
        truncated: false,
        asks: [ask],
        offerHostRun: "before",
      })
      .mockResolvedValue({ requests: [], truncated: false, offerHostRun: "after" });
    const beforeRecovery = { list };
    const afterRecovery = { list };
    const options = source({ onOpenAsk });
    const needsYou = (
      feedRevision: number,
      modes: WaitingRequestsReadSource["modes"] = ["chat"],
    ): WaitingRequestsReadSource => ({
      ...options,
      feedRevision,
      modes,
      pendingRequestClient: feedRevision === 0 ? beforeRecovery : afterRecovery,
    });
    const view = renderNeedsYou(needsYou(0));
    const row = await screen.findByRole("group", { name: "Trip images is waiting for you" });
    expect(within(row).queryByRole("button", { name: "Generate" })).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenAsk).toHaveBeenCalledWith(ask);
    view.rerenderSection(homeSources({ needsYou: needsYou(1) }));
    expect(await screen.findByText("A waiting offer ended when Octant restarted.")).toBeVisible();
    expect(screen.queryByText("Generate an image?")).toBeNull();
    view.rerenderSection(homeSources({ needsYou: needsYou(1, ["code"]) }));
    expect(screen.queryByText("A waiting offer ended when Octant restarted.")).toBeNull();
  });

  it("holds every request in the row model, the tone a phone reads it in", async () => {
    const shared: HomeSharedReads = {
      generation: 0,
      pullRequests: undefined,
      automations: undefined,
      issues: undefined,
      turns: undefined,
      repositories: undefined,
      branchesToPush: undefined,
    };
    const sources = homeSources({
      needsYou: source({ pendingRequestClient: reader([codeQuestion, codeApproval]) }),
    });
    const { result } = renderHook(() => useWaitingRequestsReading(sources, shared));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const reading = result.current;
    const tones = reading.status === "ready" ? reading.rows.map((row) => row.tone) : [];
    expect(tones).toEqual(["held", "held"]);
  });

  it("lists each waiting approval and question with its thread, Project and what it asks, oldest first", async () => {
    renderNeedsYou(
      source({
        pendingRequestClient: reader([codeQuestion, codeApproval, folderlessQuestion]),
        threadProviders: new Map([
          ["thread:code:delivery-1", { displayName: "Codex", driverKind: "codex" }],
        ]),
      }),
    );
    const card = await findCard();
    const approval = await within(card).findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    expect(within(approval).getByText("octant · Run: bun run test")).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Deny" })).toBeInTheDocument();
    // What it asks opens the row; the Project is named on its line.
    const lead = (row: HTMLElement) => row.querySelector(".home-section__row-glyph svg")?.outerHTML;
    expect(lead(approval)).toBeDefined();
    expect(approval.querySelector(".project-mark")).toBeNull();

    const question = within(card).getByRole("group", {
      name: "Pick a database is waiting for you",
    });
    expect(
      within(question).getByText("octant · Which database should the service use?"),
    ).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "SQLite" })).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "Postgres" })).toBeInTheDocument();

    // A question with no choices offers Answer… alone, which opens its thread.
    const typed = within(card).getByRole("group", { name: "Trip ideas is waiting for you" });
    expect(
      within(typed)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Trip ideas", "Answer…"]);
    // Whatever is asked waits for the same person, so the mark is one; the
    // buttons say what is wanted. A text thread has no Project to name.
    expect(typed.querySelector(".project-mark")).toBeNull();
    expect(lead(typed)).toBe(lead(approval));
    expect(within(card).getByText("3")).toBeInTheDocument();
    // Oldest waiting first.
    expect(
      within(card)
        .getAllByRole("group")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual([
      "Pick a database is waiting for you",
      "Fix the flaky build is waiting for you",
      "Trip ideas is waiting for you",
    ]);
  });

  it("lists a waiting subagent under its parent thread and opens its request without answering it", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const onOpenThread = vi.fn();
    const request = workChildApproval();
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        onOpenThread,
        pendingRequestClient: reader([request, codeChildQuestion(), codeApproval]),
      }),
    );
    const card = await findCard();
    const row = await within(card).findByRole("group", {
      name: "Quarterly report has an agent waiting for you",
    });
    // The group's name says an agent asks; the line says what it asks.
    expect(within(row).getByText(request.text)).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(
      within(card).getByRole("group", { name: "Fix the parser has an agent waiting for you" }),
    ).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(answerClients.workRequestClient.execute).not.toHaveBeenCalled();
    expect(answerClients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
  });

  it("lists a Work agent's own question and opens its thread without answering it", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const onOpenThread = vi.fn();
    const request = workLeadQuestion();
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        onOpenThread,
        pendingRequestClient: reader([request]),
      }),
    );
    const card = await findCard();
    const row = await within(card).findByRole("group", {
      name: "Quarterly report is waiting for your answer",
    });
    expect(within(row).getByText("Which quarter should the summary cover?")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(answerClients.workRequestClient.execute).not.toHaveBeenCalled();
  });

  it("marks a worker with its coordinator and answers Code and Work approvals through their own commands with the listed handle", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        coordinatorTitles: new Map([["delivery-1", "Release coordinator"]]),
        pendingRequestClient: reader([codeApproval, workApproval]),
      }),
    );
    const card = await findCard();
    const worker = await within(card).findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    expect(
      within(worker).getByText("octant · Run: bun run test · Worker of Release coordinator"),
    ).toBeVisible();
    expect(
      within(
        within(card).getByRole("group", { name: "Quarterly notes is waiting for you" }),
      ).queryByText(/Worker of /),
    ).toBeNull();
    await user.click(within(worker).getByRole("button", { name: "Allow once" }));
    expect(answerClients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-approval",
      operationId: expect.any(String),
      threadId: "delivery-1",
      checkoutId: "checkout-1",
      approvalId: "approval-1",
      decision: "approved",
    });

    await user.click(
      within(
        within(card).getByRole("group", { name: "Quarterly notes is waiting for you" }),
      ).getByRole("button", { name: "Deny" }),
    );
    expect(answerClients.workRequestClient.execute).toHaveBeenCalledExactlyOnceWith({
      kind: "resolve-work-request",
      requestId: "work-request-1",
      expectedVersion: 7,
      resolution: { kind: "approval", approved: false },
    });
  });

  it("opens the thread for an approval to enter or leave Plan, and for one its host does not say is one tool call, and answers none of them", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const onOpenThread = vi.fn();
    const enterPlan = {
      ...codeApproval,
      approves: "level-change",
    } as unknown as ThreadPendingRequest;
    const leavePlan = {
      ...workApproval,
      approves: "level-change",
    } as unknown as ThreadPendingRequest;
    const unnamed = {
      ...codeApproval,
      threadId: "older-host-thread",
      threadTitle: "Tidy the changelog",
      approves: undefined,
      answer: { threadId: "older-host-thread", checkoutId: "checkout-3", approvalId: "approval-3" },
    } as unknown as ThreadPendingRequest;
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        onOpenThread,
        pendingRequestClient: reader([enterPlan, leavePlan, unnamed]),
      }),
    );
    const card = await findCard();
    for (const [title, request] of [
      ["Fix the flaky build", enterPlan],
      ["Quarterly notes", leavePlan],
      ["Tidy the changelog", unnamed],
    ] as const) {
      const row = await within(card).findByRole("group", { name: `${title} is waiting for you` });
      expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
      expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
      await user.click(within(row).getByRole("button", { name: "Answer…" }));
      expect(onOpenThread).toHaveBeenLastCalledWith(request);
    }
    expect(answerClients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    expect(answerClients.workRequestClient.execute).not.toHaveBeenCalled();
  });

  it("answers a Code question with a numbered choice and keeps the response as evidence first", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        pendingRequestClient: reader([codeQuestion]),
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Postgres" }));
    expect(answerClients.checkoutThreadClient.putEvidence).toHaveBeenCalledExactlyOnceWith(
      "code-question-thread",
      "Postgres",
    );
    expect(answerClients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-input",
      operationId: expect.any(String),
      threadId: "code-question-thread",
      checkoutId: "checkout-2",
      requestId: "input-1",
      response: { evidenceId: "evidence-1" },
    });
  });

  it("opens the thread for a Code or Work decision and chooses nothing for the person", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const onOpenThread = vi.fn();
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        onOpenThread,
        pendingRequestClient: reader([codeDecision(), workDecision()]),
      }),
    );
    const card = await findCard();
    for (const decision of [codeDecision(), workDecision()]) {
      const row = await within(card).findByRole("group", {
        name: `${decision.threadTitle} asks you to decide`,
      });
      expect(
        within(row)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual([decision.threadTitle, "Answer…"]);
      await user.click(within(row).getByRole("button", { name: "Answer…" }));
      expect(onOpenThread).toHaveBeenLastCalledWith(decision);
    }
    expect(answerClients.checkoutThreadClient.putEvidence).not.toHaveBeenCalled();
    expect(answerClients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    expect(answerClients.folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("opens the thread from its title and from Answer…", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    renderNeedsYou(
      source({ onOpenThread, pendingRequestClient: reader([folderlessQuestion, workApproval]) }),
    );
    const card = await findCard();
    await user.click(await within(card).findByRole("button", { name: "Trip ideas" }));
    await user.click(within(card).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledTimes(2);
    expect(onOpenThread).toHaveBeenNthCalledWith(1, folderlessQuestion);
    expect(onOpenThread).toHaveBeenNthCalledWith(2, folderlessQuestion);
  });

  it("drops an answered row on the next read", async () => {
    const user = userEvent.setup();
    const client = reader([codeApproval, workApproval], [workApproval]);
    renderNeedsYou(source({ pendingRequestClient: client }));
    const card = await findCard();
    await user.click(
      within(
        await within(card).findByRole("group", { name: "Fix the flaky build is waiting for you" }),
      ).getByRole("button", { name: "Allow once" }),
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    await leave(card);
    await waitFor(() =>
      expect(
        within(card).queryByRole("group", { name: "Fix the flaky build is waiting for you" }),
      ).toBeNull(),
    );
    expect(
      within(card).getByRole("group", { name: "Quarterly notes is waiting for you" }),
    ).toBeVisible();
  });

  it("says once that a refused answer was not delivered, keeps the row while it is listed, and re-reads", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.workRequestClient.execute.mockRejectedValueOnce(new Error("stale"));
    const client = reader([workApproval]);
    renderNeedsYou(source({ answerClients: answerClients as never, pendingRequestClient: client }));
    const row = await screen.findByRole("group", { name: "Quarterly notes is waiting for you" });
    await user.click(within(row).getByRole("button", { name: "Allow once" }));
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The request may have changed.",
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).getByRole("button", { name: "Allow once" })).toBeEnabled();
  });

  it("says why a Code approval the turn refuses was not delivered and offers it again", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    // The runtime refuses an answer it cannot hand the provider (Plan posture,
    // changed permission persistence, a lost connection) as a failed turn
    // state, not as operation-failed.
    answerClients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "provider-turn-state",
      operationId: "operation-1",
      state: "failed",
    } as never);
    const client = reader([codeApproval]);
    renderNeedsYou(source({ answerClients: answerClients as never, pendingRequestClient: client }));
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Allow once" }));
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The turn changed since it asked.",
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).getByRole("button", { name: "Allow once" })).toBeEnabled();
  });

  it("says a Code question's turn ended when the answer finds it interrupted", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "provider-turn-state",
      operationId: "operation-1",
      state: "interrupted",
      failure: {
        category: "failed",
        message: "The turn that asked has ended. Send a new message to continue.",
      },
    } as never);
    renderNeedsYou(
      source({
        answerClients: answerClients as never,
        pendingRequestClient: reader([codeQuestion]),
      }),
    );
    const row = await screen.findByRole("group", { name: "Pick a database is waiting for you" });
    await user.click(within(row).getByRole("button", { name: /SQLite/ }));
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The turn that asked has ended. Send a new message to continue.",
    );
  });

  it("keeps a refused row's line for one more read when the host no longer lists the request", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "operation-failed",
    } as never);
    const client = reader([codeApproval], []);
    const view = renderNeedsYou(
      source({ answerClients: answerClients as never, pendingRequestClient: client }),
    );
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Allow once" }));
    // The row is gone from the host's list, yet its refusal line is still readable.
    expect(await within(row).findByRole("status")).toBeVisible();
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(row).toBeVisible();
    view.unmount();
  });

  it("lets a refused row the host no longer lists go at the next minute on a quiet host", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "operation-failed",
    } as never);
    const client = reader([codeApproval], []);
    const first = source({ answerClients: answerClients as never, pendingRequestClient: client });
    const view = renderNeedsYou(first);
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Allow once" }));
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(await within(row).findByRole("status")).toBeVisible();
    await leave(await findCard());
    view.rerenderSection(homeSources({ needsYou: { ...first, now: NOW + 60_000 } }));
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Fix the flaky build is waiting for you" }),
      ).toBeNull(),
    );
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("lists five requests, counts every one, and opens the Inbox from See all", async () => {
    const user = userEvent.setup();
    const onOpenInbox = vi.fn();
    const many = [1, 2, 3, 4, 5, 6, 7].map(
      (index) =>
        ({
          ...workApproval,
          threadId: `work-${String(index)}`,
          threadTitle: `Task ${String(index)}`,
          requestedAt: at(20 - index),
          answer: { requestId: `request-${String(index)}`, expectedVersion: 1 },
        }) as unknown as ThreadPendingRequest,
    );
    renderSection(
      "needs-you",
      homeSources({ needsYou: source({ onOpenInbox, pendingRequestClient: reader(many) }) }),
    );
    const card = await findCard();
    await within(card).findByText("Task 1");
    expect(
      within(card)
        .getAllByRole("group")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual([
      "Task 1 is waiting for you",
      "Task 2 is waiting for you",
      "Task 3 is waiting for you",
      "Task 4 is waiting for you",
      "Task 5 is waiting for you",
    ]);
    expect(within(card).getByText("5 of 7")).toBeInTheDocument();
    expect(within(card).queryByText("Task 6")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "See all of Needs you" }));
    expect(onOpenInbox).toHaveBeenCalledTimes(1);
  });

  it("speaks only for its own modes", async () => {
    renderNeedsYou(
      source({
        modes: ["code"],
        pendingRequestClient: reader([codeApproval, workApproval, folderlessQuestion]),
      }),
    );
    const card = await findCard();
    await within(card).findByText("Fix the flaky build");
    expect(within(card).queryByText("Quarterly notes")).toBeNull();
    expect(within(card).queryByText("Trip ideas")).toBeNull();
  });

  it("re-reads when the change feed moves, and not otherwise", async () => {
    const client = reader([codeApproval], []);
    const first = source({ pendingRequestClient: client });
    const view = renderNeedsYou(first);
    await screen.findByText("Fix the flaky build");
    expect(client.list).toHaveBeenCalledTimes(1);
    view.rerenderSection(homeSources({ needsYou: { ...first, now: NOW + 60_000 } }));
    expect(client.list).toHaveBeenCalledTimes(1);
    view.rerenderSection(homeSources({ needsYou: { ...first, feedRevision: 1 } }));
    await waitFor(() => expect(screen.queryByText("Fix the flaky build")).toBeNull());
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("folds change-feed signals that arrive during a read into one more read", async () => {
    const resolvers: Array<() => void> = [];
    const client: PendingRequestClient = {
      list: vi.fn(
        () =>
          new Promise<PendingRequestList>((resolve) => {
            resolvers.push(() => resolve({ requests: [codeApproval], truncated: false }));
          }),
      ),
    };
    const first = source({ pendingRequestClient: client });
    const view = renderNeedsYou(first);
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(1));
    // A streaming reply moves the navigation topic on every delta.
    for (const feedRevision of [1, 2, 3, 4]) {
      view.rerenderSection(homeSources({ needsYou: { ...first, feedRevision } }));
    }
    expect(client.list).toHaveBeenCalledTimes(1);
    resolvers[0]?.();
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    resolvers[1]?.();
    await screen.findByText("Fix the flaky build");
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("says in Customize that nothing is waiting", async () => {
    renderSection(
      "needs-you",
      homeSources({ needsYou: source({ pendingRequestClient: reader([]) }) }),
      { arranged: true },
    );
    const card = await findCard();
    expect(await within(card).findByText("Nothing is waiting for you.")).toBeVisible();
  });

  it("says in Customize that this window cannot see what waits, and reads nothing", async () => {
    renderSection("needs-you", homeSources({ needsYou: undefined }), { arranged: true });
    const card = await findCard();
    expect(within(card).getByText("This window cannot see what waits for you.")).toBeVisible();
  });

  it("lists a waiting tool approval and a sign-in card, answers the first in place and opens the thread for the second", async () => {
    const toolAsk = {
      kind: "tool-approval",
      askId: "ask-tool",
      mode: "work",
      projectId: "project-work",
      threadId: "draft-1",
      threadTitle: "Quarterly notes",
      requestedAt: at(6),
      text: "Run search_issues from Linear?",
      detail: '{"query":"renewals"}',
      inPlace: true,
    } as unknown as WaitingAsk;
    const signIn = {
      kind: "browser-sign-in",
      askId: "ask-sign-in",
      mode: "chat",
      threadId: "notes-1",
      threadTitle: "Trip ideas",
      requestedAt: at(3),
      text: "Sign in at https://example.com",
    } as unknown as WaitingAsk;
    let read = 0;
    const client: PendingRequestClient = {
      list: vi.fn(async () => ({
        requests: [],
        truncated: false,
        asks: read++ === 0 ? [toolAsk, signIn] : [signIn],
      })),
    };
    const decideToolApproval = vi.fn(async () => true);
    const onOpenAsk = vi.fn();
    renderNeedsYou(
      source({
        pendingRequestClient: client,
        askClients: { extensionClient: { decideToolApproval } },
        onOpenAsk,
      }),
    );
    const card = await findCard();
    const tool = await within(card).findByRole("group", {
      name: "Quarterly notes needs your approval",
    });
    expect(within(tool).getByText("Finance · Run search_issues from Linear?")).toBeInTheDocument();

    const signInRow = within(card).getByRole("group", { name: "Trip ideas is waiting for you" });
    expect(within(signInRow).queryByRole("button", { name: "Allow once" })).toBeNull();
    await userEvent.click(within(signInRow).getByRole("button", { name: "Answer…" }));
    expect(onOpenAsk).toHaveBeenCalledWith(signIn);

    within(tool).getByRole("button", { name: "Allow once" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(decideToolApproval).not.toHaveBeenCalled();
    await userEvent.keyboard(" ");
    expect(decideToolApproval).toHaveBeenCalledWith({
      approvalId: "ask-tool",
      decision: "approved",
    });
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    await leave(card);
    await waitFor(() =>
      expect(
        within(card).queryByRole("group", { name: "Quarterly notes needs your approval" }),
      ).toBeNull(),
    );
  });

  it("says so on the row when an ask's answer is refused, and offers no answer without its client", async () => {
    const ask = {
      kind: "tool-approval",
      askId: "0a000000-0000-4000-8000-000000000001",
      mode: "code",
      projectId: "project-code",
      threadId: "delivery-1",
      threadTitle: "Fix the flaky build",
      requestedAt: at(2),
      text: "Run search_issues from Linear?",
      inPlace: true,
    } as unknown as WaitingAsk;
    const client: PendingRequestClient = {
      list: vi.fn(async () => ({ requests: [], truncated: false, asks: [ask] })),
    };
    const decideToolApproval = vi.fn(async () => false);
    const { unmount } = renderNeedsYou(
      source({
        pendingRequestClient: client,
        askClients: { extensionClient: { decideToolApproval } },
      }),
    );
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build needs your approval",
    });
    await userEvent.click(within(row).getByRole("button", { name: "Deny" }));
    expect(decideToolApproval).toHaveBeenCalledWith({
      approvalId: "0a000000-0000-4000-8000-000000000001",
      decision: "denied",
    });
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The request may have changed.",
    );
    unmount();

    renderNeedsYou(source({ pendingRequestClient: client }));
    const plain = await screen.findByRole("group", {
      name: "Fix the flaky build needs your approval",
    });
    expect(within(plain).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(plain).getByRole("button", { name: "Answer…" })).toBeInTheDocument();
  });

  it("never answers a Browser ask from the row, even one a host marks answerable, and keeps who is asking", async () => {
    const ask = {
      kind: "browser-approval",
      askId: "0a000000-0000-4000-8000-000000000002",
      mode: "code",
      projectId: "project-code",
      threadId: "delivery-1",
      threadTitle: "Fix the flaky build",
      requestedAt: at(2),
      text: "A program in a terminal, not this thread's agent, asks to open https://example.com in the Browser",
      inPlace: true,
    } as unknown as WaitingAsk;
    const client: PendingRequestClient = {
      list: vi.fn(async () => ({ requests: [], truncated: false, asks: [ask] })),
    };
    renderNeedsYou(
      source({
        pendingRequestClient: client,
        askClients: { extensionClient: { decideToolApproval: vi.fn() } },
      }),
    );
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build needs your approval",
    });
    expect(
      within(row).getByText(/A program in a terminal, not this thread's agent/),
    ).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Answer…" })).toBeInTheDocument();
  });
});

describe("Needs you on Home with threads its list does not hold", () => {
  const unlistedWaiting = [
    {
      source: "code",
      threadId: "elsewhere",
      title: "Retry failed webhooks",
      projectId: "project-work",
      reason: "approval-required",
      detail: "Waiting for your approval.",
    },
    { source: "work", threadId: "asking", title: "Plan the trip", reason: "question-asked" },
    {
      source: "work",
      threadId: "due",
      title: "Call the printer",
      reason: "follow-up-due",
      detail: "Due 2026-10-06 — Ask for a proof",
    },
    {
      source: "code",
      threadId: "suggested",
      title: "Name the package",
      reason: "question-asked",
      asks: "Use the short name?",
    },
  ] as const;

  it("lists each as a row that opens it beside the request it can answer", async () => {
    const user = userEvent.setup();
    const onOpenAsk = vi.fn();
    renderNeedsYou(
      source({ pendingRequestClient: reader([codeApproval]), unlistedWaiting, onOpenAsk }),
    );
    const card = await findCard();
    expect(await within(card).findByRole("button", { name: "Allow once" })).toBeVisible();
    expect(within(card).getByText("5")).toBeInTheDocument();
    expect(within(card).getByText("Finance · Permission")).toBeInTheDocument();
    expect(within(card).getByText("Input")).toBeInTheDocument();
    // The sidebar's own marks for the two: a shield and a question.
    const mark = (title: string) =>
      within(card).getByText(title).closest("li")?.querySelector("[data-glyph]");
    expect(mark("Retry failed webhooks")).toHaveAttribute("data-glyph", "shield");
    expect(mark("Plan the trip")).toHaveAttribute("data-glyph", "question");
    expect(within(card).getByText("Due 2026-10-06 — Ask for a proof")).toBeInTheDocument();
    expect(within(card).getByText("Use the short name?")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Answer Retry failed webhooks" }));
    expect(onOpenAsk).toHaveBeenLastCalledWith({ mode: "code", threadId: "elsewhere" });
    await user.click(within(card).getByText("Plan the trip"));
    expect(onOpenAsk).toHaveBeenLastCalledWith({ mode: "work", threadId: "asking" });
  });

  it("keeps them when the window's own list could not be read", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    renderNeedsYou(
      source({
        shared: {
          read: {
            status: "ready",
            requests: [],
            workflowQuestions: [],
            asks: [],
            lostOfferModes: new Set(),
            read: 0,
            unavailable: true,
          },
          refresh,
        },
        unlistedWaiting,
        onOpenAsk: vi.fn(),
      }),
    );
    const card = await findCard();
    expect(within(card).getByText("Retry failed webhooks")).toBeInTheDocument();
    expect(screen.getByText("Octant could not read what waits for you.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("does not list a thread again for the moment after it was answered here", async () => {
    const user = userEvent.setup();
    const answeredThread = {
      source: "code",
      threadId: String(codeApproval.threadId),
      title: codeApproval.threadTitle,
      reason: "approval-required",
    } as const;
    const shown = source({
      pendingRequestClient: reader([codeApproval], []),
      onOpenAsk: vi.fn(),
    });
    const { rerenderSection } = renderNeedsYou(shown);
    await user.click(await screen.findByRole("button", { name: "Allow once" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull());
    // The thread's own row still says it waits until its list is read again.
    rerenderSection(
      homeSources({
        needsYou: { ...shown, unlistedWaiting: [answeredThread, unlistedWaiting[0]] },
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Answer Retry failed webhooks" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Fix the flaky build" })).toBeNull();
  });
});

describe("Needs you on Home with other computers", () => {
  it("never claims an empty list when a paired computer has not answered", async () => {
    const user = userEvent.setup();
    const onOpenInbox = vi.fn();
    renderNeedsYou(source({ pairedRequestsUnavailable: true, onOpenInbox }));
    expect(
      await screen.findByText("Octant could not check every computer for what waits for you."),
    ).toBeVisible();
    expect(screen.queryByText(/Nothing needs you|Nothing is waiting for you/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Inbox" }));
    expect(onOpenInbox).toHaveBeenCalledOnce();
  });

  it("lists what another computer holds with its name and opens that thread there", async () => {
    const user = userEvent.setup();
    const onOpenOtherComputerAsk = vi.fn();
    renderNeedsYou(
      source({
        pendingRequestClient: reader([]),
        otherComputerAsks: [
          { hostId: "studio-host", computer: "Studio", request: codeApproval, readOnly: false },
        ],
        onOpenOtherComputerAsk,
      }),
    );
    const card = await findCard();
    const row = (await within(card).findByText("Fix the flaky build")).closest("button");
    if (row === null) throw new Error("The row does not open its thread.");
    expect(row).toHaveTextContent("Studio");
    // Answered on its own computer: the row carries no answer buttons here.
    expect(within(card).queryByRole("button", { name: "Allow once" })).toBeNull();
    await user.click(row);
    expect(onOpenOtherComputerAsk).toHaveBeenCalledWith("studio-host", "delivery-1");
    await user.click(
      within(card).getByRole("button", { name: "Answer Fix the flaky build on Studio" }),
    );
    expect(onOpenOtherComputerAsk).toHaveBeenCalledTimes(2);
  });

  it("counts only live waits alongside local requests and opens the current thread once", async () => {
    const user = userEvent.setup();
    const onOpenOtherComputerAsk = vi.fn();
    const onOpenInbox = vi.fn();
    const cached = {
      hostId: "studio-host",
      computer: "Studio",
      request: codeApproval,
      readOnly: true,
      unavailable: true,
    };
    renderNeedsYou(
      source({
        pendingRequestClient: reader([workApproval]),
        otherComputerAsks: [cached, { ...cached, request: codeQuestion }],
        pairedRequestsUnavailable: true,
        pairedWaiting: [
          {
            hostId: cached.hostId,
            computer: cached.computer,
            threadId: "delivery-1",
            title: "Current title",
          },
        ],
        onOpenOtherComputerAsk,
        onOpenInbox,
      }),
    );
    const card = await findCard();
    expect(await within(card).findByText("Studio · Requests unavailable")).toBeInTheDocument();
    expect(within(card).queryByText("Fix the flaky build")).toBeNull();
    expect(within(card).queryByText("Pick a database")).toBeNull();
    expect(within(card).getByText("2")).toBeInTheDocument();
    await user.click(within(card).getByText("Current title"));
    expect(onOpenOtherComputerAsk).toHaveBeenCalledExactlyOnceWith("studio-host", "delivery-1");
    await user.click(screen.getByRole("button", { name: "Open Inbox" }));
    expect(onOpenInbox).toHaveBeenCalledOnce();
  });
});
