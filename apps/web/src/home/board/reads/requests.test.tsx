import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import {
  decodeWaitingAsk,
  type PendingRequest,
  type ThreadPendingRequest,
  type PendingRequestList,
  type WaitingAsk,
} from "@octant/contracts/pending-requests";
import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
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
import { boardSources, findWidget, listedThread, renderWidget } from "../HomeBoard.test-fixtures";
import { HomeBoard } from "../HomeBoard";
import { useWaitingRequestsReading } from "./requests";
import type { HomeSharedReads, WaitingRequestsReadSource } from "./sources";

const NOW = Date.parse("2026-10-06T10:00:00.000Z");

function at(minutesAgo: number): string {
  return new Date(NOW - minutesAgo * 60_000).toISOString();
}

const codeApproval = {
  mode: "code",
  kind: "approval",
  projectId: "project-code",
  threadId: "code-thread",
  threadTitle: "Fix the flaky build",
  text: "Run: bun run test",
  approves: "tool-call",
  requestedAt: at(4),
  answer: { threadId: "code-thread", checkoutId: "checkout-1", approvalId: "approval-1" },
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
  threadId: "work-thread",
  threadTitle: "Quarterly notes",
  text: "Delete: old-draft.md",
  approves: "tool-call",
  requestedAt: at(2),
  answer: { requestId: "work-request-1", expectedVersion: 7 },
} as unknown as ThreadPendingRequest;

const chatQuestion = {
  mode: "chat",
  kind: "question",
  threadId: "chat-thread",
  threadTitle: "Trip ideas",
  text: "Which month are you travelling?",
  options: [],
  requestedAt: at(1),
  answer: {
    threadId: "chat-thread",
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
    chatClient: { execute: vi.fn(async () => ({})) },
    codeClient: {
      executeOperation: vi.fn(async () => ({ kind: "operation-accepted" })),
      putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
    },
    workRequestClient: { execute: vi.fn(async () => ({})) },
    workTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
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
  return renderWidget("needs-you", "large", boardSources({ needsYou }));
}

async function findCard() {
  return await findWidget("Needs you");
}

/**
 * Moves the pointer off the tile's list. A row answered here keeps its slot
 * while the pointer is over the list, and pressing an answer leaves it there.
 */
async function leave(tile: HTMLElement) {
  const user = userEvent.setup();
  await user.hover(within(tile).getByRole("list"));
  await user.unhover(within(tile).getByRole("list"));
}

describe("Needs you on Home", () => {
  it("never reports an empty queue when the shared read failed", async () => {
    renderNeedsYou(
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
          refresh: vi.fn(),
        },
      }),
    );
    expect(await screen.findByText("This window cannot see what waits for you.")).toBeVisible();
    expect(screen.queryByText("Nothing is waiting for you.")).toBeNull();
  });

  it("a workflow question takes a slot and counts in the head", async () => {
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
    // renderWidget builds its own tree, so the access reaches it through a wrapper.
    const rendered = renderHook(() =>
      useWaitingRequestsReading(boardSources({ needsYou }), {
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

  it.each(["empty", "failed"])(
    "offers a connected destination once when recent work is %s and the other lists are empty",
    async (state) => {
      const onOpenAll = vi.fn();
      render(
        <HomeBoard
          counts={{ needYou: 0, working: 0 }}
          generation={0}
          overview
          placements={[
            { id: "needs-you", size: "wide" },
            { id: "working-now", size: "small" },
            { id: "recent-work", size: "small" },
            { id: "pull-requests", size: "wide" },
            { id: "new-issues", size: "small" },
          ]}
          pullRequestsPart
          sources={boardSources({
            needsYou: source(),
            recentWork: {
              ...boardSources().recentWork,
              ...(state === "failed" ? { continueCards: { kind: "idle" as const } } : {}),
            },
            issues: {
              loadOpenLinearIssues: async () => ({ rows: [] }),
              onOpenAll,
              onPickIssue: vi.fn(),
            },
          })}
        />,
      );
      await userEvent.click(await screen.findByRole("button", { name: "Browse issues" }));
      if (state === "failed") {
        expect(screen.getByText("Octant could not read your recent threads.")).toBeVisible();
        expect(screen.queryByText("No recent work")).toBeNull();
      } else {
        expect(screen.getByText("No recent work")).toBeVisible();
      }
      expect(onOpenAll).toHaveBeenCalledOnce();
      expect(screen.queryByText("Nothing to continue yet.")).toBeNull();
      expect(screen.queryByText("No new issues.")).toBeNull();
    },
  );

  it("offers a draft beside grouped source notices and keeps every tile in Customize", async () => {
    const user = userEvent.setup();
    const onNewThread = vi.fn();
    const onSettings = vi.fn();
    const onCustomizationChange = vi.fn();
    render(
      <HomePage
        counts={{ needYou: 0, working: 0 }}
        customization={{ order: [], visibility: [] }}
        onClose={vi.fn()}
        onCustomizationChange={onCustomizationChange}
        onNewThread={onNewThread}
        pullRequestsPart
        sources={boardSources({
          needsYou: source(),
          pullRequests: {
            ...boardSources().pullRequests,
            availability: {
              status: "unavailable",
              sentence: "GitHub sign-in needs secure storage.",
              action: { label: "GitHub settings", onSelect: onSettings },
            },
          },
          issues: {
            loadOpenLinearIssues: vi.fn().mockRejectedValue(new Error("offline")),
            onPickIssue: vi.fn(),
          },
        })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start a thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
    expect(screen.queryByText("Nothing to continue yet.")).toBeNull();
    const notices = within(screen.getByRole("region", { name: "Pull requests and issues" }));
    expect(notices.getByText("GitHub sign-in needs secure storage.")).toBeVisible();
    // The GitHub line and its one action say it; a failed issues read beside
    // it would be a second line about the same setup.
    expect(notices.queryByText("Octant could not read new issues.")).toBeNull();
    await user.click(notices.getByRole("button", { name: "GitHub settings" }));
    expect(onSettings).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Customize Home" }));
    expect(screen.getByText("Nothing is waiting for you.")).toBeVisible();
    expect(screen.getByText("Nothing to continue yet.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "New issues" })).toBeVisible();
    expect(onCustomizationChange).not.toHaveBeenCalled();
  });

  it("says once that GitHub is not set up when GitHub's issue read fails too", async () => {
    render(
      <HomePage
        counts={{ needYou: 0, working: 0 }}
        customization={{ order: [], visibility: [] }}
        onClose={vi.fn()}
        onCustomizationChange={vi.fn()}
        onNewThread={vi.fn()}
        pullRequestsPart
        sources={boardSources({
          needsYou: source(),
          pullRequests: {
            ...boardSources().pullRequests,
            availability: {
              status: "unavailable",
              sentence: "GitHub is not connected.",
              action: { label: "GitHub settings", onSelect: vi.fn() },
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
    const notices = within(await screen.findByRole("region", { name: "Pull requests and issues" }));
    expect(notices.getByText("GitHub is not connected.")).toBeVisible();
    expect(notices.getByRole("button", { name: "GitHub settings" })).toBeVisible();
    await waitFor(() =>
      expect(notices.queryByText("Octant could not read new issues.")).toBeNull(),
    );
  });

  it("leads the overview with the decision question, with access to the thread and the answers in Inbox", async () => {
    const decision = codeDecision();
    const onOpenInbox = vi.fn();
    const onOpenThread = vi.fn();
    const needsYou = source({
      pendingRequestClient: reader([decision]),
      onOpenThread,
      onOpenInbox,
      projectNames: new Map([[String(decision.projectId), "Octant"]]),
    });
    render(
      <HomeBoard
        counts={{ needYou: 0, working: 0 }}
        generation={0}
        overview
        placements={[
          { id: "needs-you", size: "wide" },
          { id: "recent-work", size: "small" },
        ]}
        pullRequestsPart={false}
        sources={boardSources({
          needsYou,
          now: NOW,
          recentWork: {
            ...boardSources().recentWork,
            threads: [
              listedThread(1, { threadId: String(decision.threadId), title: decision.threadTitle }),
              listedThread(2),
            ],
          },
        })}
      />,
    );
    const card = await findCard();
    const question = await within(card).findByRole("button", { name: decision.text });
    expect(card).toHaveTextContent("Octant · 1h");
    expect(screen.queryByText(/threads need you/)).toBeNull();
    const recent = within(await findWidget("Recent work"));
    expect(recent.queryByText(decision.threadTitle)).toBeNull();
    expect(recent.getByText("Task 2")).toBeVisible();
    await userEvent.click(question);
    expect(onOpenThread).toHaveBeenCalledWith(decision);
    await userEvent.click(within(card).getByRole("button", { name: "Answer" }));
    expect(onOpenInbox).toHaveBeenCalledOnce();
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
    view.rerenderWidget(boardSources({ needsYou: needsYou(1) }));
    expect(await screen.findByText("A waiting offer ended when Octant restarted.")).toBeVisible();
    expect(screen.queryByText("Generate an image?")).toBeNull();
    view.rerenderWidget(boardSources({ needsYou: needsYou(1, ["code"]) }));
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
    const sources = boardSources({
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
        pendingRequestClient: reader([codeQuestion, codeApproval, chatQuestion]),
        threadProviders: new Map([
          ["thread:code:code-thread", { displayName: "Codex", driverKind: "codex" }],
        ]),
      }),
    );
    const card = await findCard();
    const approval = await within(card).findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    expect(within(approval).getByText("octant · Run: bun run test")).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Deny" })).toBeInTheDocument();
    expect(approval.querySelector(".provider-glyph")).not.toBeNull();

    const question = within(card).getByRole("group", {
      name: "Pick a database is waiting for you",
    });
    expect(
      within(question).getByText("octant · Which database should the service use?"),
    ).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "SQLite" })).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "Postgres" })).toBeInTheDocument();
    // No provider is known for this thread, so the row draws its mode's glyph.
    expect(question.querySelector(".provider-glyph")).toBeNull();
    expect(question.querySelector(".pending-request__mark")).not.toBeNull();

    // A question with no choices offers Answer… alone, which opens its thread.
    const typed = within(card).getByRole("group", { name: "Trip ideas is waiting for you" });
    expect(
      within(typed)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Trip ideas", "Answer…"]);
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
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(
      within(card).getByRole("group", { name: "Fix the parser has an agent waiting for you" }),
    ).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(answerClients.workRequestClient.execute).not.toHaveBeenCalled();
    expect(answerClients.codeClient.executeOperation).not.toHaveBeenCalled();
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
        coordinatorTitles: new Map([["code-thread", "Release coordinator"]]),
        pendingRequestClient: reader([codeApproval, workApproval]),
      }),
    );
    const card = await findCard();
    const worker = await within(card).findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    expect(
      within(worker).getByRole("img", { name: "Worker of Release coordinator" }),
    ).toBeVisible();
    expect(
      within(
        within(card).getByRole("group", { name: "Quarterly notes is waiting for you" }),
      ).queryByRole("img", { name: /^Worker of / }),
    ).toBeNull();
    await user.click(within(worker).getByRole("button", { name: "Approve" }));
    expect(answerClients.codeClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-approval",
      operationId: expect.any(String),
      threadId: "code-thread",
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
      expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
      expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
      await user.click(within(row).getByRole("button", { name: "Answer…" }));
      expect(onOpenThread).toHaveBeenLastCalledWith(request);
    }
    expect(answerClients.codeClient.executeOperation).not.toHaveBeenCalled();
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
    expect(answerClients.codeClient.putEvidence).toHaveBeenCalledExactlyOnceWith(
      "code-question-thread",
      "Postgres",
    );
    expect(answerClients.codeClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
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
    expect(answerClients.codeClient.putEvidence).not.toHaveBeenCalled();
    expect(answerClients.codeClient.executeOperation).not.toHaveBeenCalled();
    expect(answerClients.workTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("opens the thread from its title and from Answer…", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    renderNeedsYou(
      source({ onOpenThread, pendingRequestClient: reader([chatQuestion, workApproval]) }),
    );
    const card = await findCard();
    await user.click(await within(card).findByRole("button", { name: "Trip ideas" }));
    await user.click(within(card).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledTimes(2);
    expect(onOpenThread).toHaveBeenNthCalledWith(1, chatQuestion);
    expect(onOpenThread).toHaveBeenNthCalledWith(2, chatQuestion);
  });

  it("drops an answered row on the next read", async () => {
    const user = userEvent.setup();
    const client = reader([codeApproval, workApproval], [workApproval]);
    renderNeedsYou(source({ pendingRequestClient: client }));
    const card = await findCard();
    await user.click(
      within(
        await within(card).findByRole("group", { name: "Fix the flaky build is waiting for you" }),
      ).getByRole("button", { name: "Approve" }),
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
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The request may have changed.",
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says why a Code approval the turn refuses was not delivered and offers it again", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    // The runtime refuses an answer it cannot hand the provider (Plan posture,
    // changed permission persistence, a lost connection) as a failed turn
    // state, not as operation-failed.
    answerClients.codeClient.executeOperation.mockResolvedValueOnce({
      kind: "provider-turn-state",
      operationId: "operation-1",
      state: "failed",
    } as never);
    const client = reader([codeApproval]);
    renderNeedsYou(source({ answerClients: answerClients as never, pendingRequestClient: client }));
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The turn changed since it asked.",
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says a Code question's turn ended when the answer finds it interrupted", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.codeClient.executeOperation.mockResolvedValueOnce({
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
    answerClients.codeClient.executeOperation.mockResolvedValueOnce({
      kind: "operation-failed",
    } as never);
    const client = reader([codeApproval], []);
    const view = renderNeedsYou(
      source({ answerClients: answerClients as never, pendingRequestClient: client }),
    );
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    // The row is gone from the host's list, yet its refusal line is still readable.
    expect(await within(row).findByRole("status")).toBeVisible();
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(row).toBeVisible();
    view.unmount();
  });

  it("lets a refused row the host no longer lists go at the next minute on a quiet host", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.codeClient.executeOperation.mockResolvedValueOnce({
      kind: "operation-failed",
    } as never);
    const client = reader([codeApproval], []);
    const first = source({ answerClients: answerClients as never, pendingRequestClient: client });
    const view = renderNeedsYou(first);
    const row = await screen.findByRole("group", {
      name: "Fix the flaky build is waiting for you",
    });
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    expect(await within(row).findByRole("status")).toBeVisible();
    await leave(await findCard());
    view.rerenderWidget(boardSources({ needsYou: { ...first, now: NOW + 60_000 } }));
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Fix the flaky build is waiting for you" }),
      ).toBeNull(),
    );
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("fills its slots, counts every request, and opens the Inbox from See all", async () => {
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
    renderWidget(
      "needs-you",
      "wide",
      boardSources({ needsYou: source({ onOpenInbox, pendingRequestClient: reader(many) }) }),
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
    ]);
    expect(within(card).getByText("3 of 7")).toBeInTheDocument();
    expect(within(card).queryByText("Task 4")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "See all of Needs you" }));
    expect(onOpenInbox).toHaveBeenCalledTimes(1);
  });

  it("speaks only for its own modes", async () => {
    renderNeedsYou(
      source({
        modes: ["code"],
        pendingRequestClient: reader([codeApproval, workApproval, chatQuestion]),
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
    view.rerenderWidget(boardSources({ needsYou: { ...first, now: NOW + 60_000 } }));
    expect(client.list).toHaveBeenCalledTimes(1);
    view.rerenderWidget(boardSources({ needsYou: { ...first, feedRevision: 1 } }));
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
      view.rerenderWidget(boardSources({ needsYou: { ...first, feedRevision } }));
    }
    expect(client.list).toHaveBeenCalledTimes(1);
    resolvers[0]?.();
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    resolvers[1]?.();
    await screen.findByText("Fix the flaky build");
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("keeps its box while nothing is waiting and says so in one sentence", async () => {
    renderNeedsYou(source({ pendingRequestClient: reader([]) }));
    const card = await findCard();
    expect(await within(card).findByText("Nothing is waiting for you.")).toBeVisible();
  });

  it("says in its box that this window cannot see what waits, and reads nothing", async () => {
    renderWidget("needs-you", "large", boardSources({ needsYou: undefined }));
    const card = await findCard();
    expect(within(card).getByText("This window cannot see what waits for you.")).toBeVisible();
  });

  it("lists a waiting tool approval and a sign-in card, answers the first in place and opens the thread for the second", async () => {
    const toolAsk = {
      kind: "tool-approval",
      askId: "ask-tool",
      mode: "work",
      projectId: "project-work",
      threadId: "work-thread",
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
      threadId: "chat-thread",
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
    expect(within(signInRow).queryByRole("button", { name: "Approve" })).toBeNull();
    await userEvent.click(within(signInRow).getByRole("button", { name: "Answer…" }));
    expect(onOpenAsk).toHaveBeenCalledWith(signIn);

    within(tool).getByRole("button", { name: "Approve" }).focus();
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
      threadId: "code-thread",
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
    expect(within(plain).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(plain).getByRole("button", { name: "Answer…" })).toBeInTheDocument();
  });

  it("never answers a Browser ask from the row, even one a host marks answerable, and keeps who is asking", async () => {
    const ask = {
      kind: "browser-approval",
      askId: "0a000000-0000-4000-8000-000000000002",
      mode: "code",
      projectId: "project-code",
      threadId: "code-thread",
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
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Answer…" })).toBeInTheDocument();
  });
});

describe("Needs you on Home with other computers", () => {
  it("never claims an empty list when a paired computer has not answered", async () => {
    const user = userEvent.setup();
    const onOpenInbox = vi.fn();
    renderNeedsYou(source({ pairedRequestsUnavailable: true, onOpenInbox }));
    expect(await screen.findByText("Could not load requests from every computer.")).toBeVisible();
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
    expect(within(card).queryByRole("button", { name: "Approve" })).toBeNull();
    await user.click(row);
    expect(onOpenOtherComputerAsk).toHaveBeenCalledWith("studio-host", "code-thread");
    await user.click(
      within(card).getByRole("button", { name: "Open Fix the flaky build on Studio" }),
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
            threadId: "code-thread",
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
    expect(onOpenOtherComputerAsk).toHaveBeenCalledExactlyOnceWith("studio-host", "code-thread");
    await user.click(screen.getByRole("button", { name: "Open Inbox" }));
    expect(onOpenInbox).toHaveBeenCalledOnce();
  });
});
