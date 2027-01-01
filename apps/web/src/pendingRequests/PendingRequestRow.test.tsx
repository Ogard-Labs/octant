import { decodeThreadPendingRequest, decodeUtcTimestamp } from "@octant/contracts";
import { decodeWaitingAsk, type ThreadPendingRequest } from "@octant/contracts/pending-requests";
import type { ApprovalPendingRequest } from "../palette/needsYouCommands";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  codeApproval,
  folderlessQuestion,
  codeChildQuestion,
  codeQuestion,
  codeDecision,
  workApproval,
  workDecision,
  workChildApproval,
  workLeadApproval,
  workLeadQuestion,
} from "../palette/pendingRequests.test-fixtures";
import {
  WorkflowRunsContext,
  type WorkflowRunsAccess,
} from "../automation/workflows/workflowRunsAccess";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import { PendingRequestRow } from "./PendingRequestRow";
import { WaitingAskRow } from "./WaitingAskRow";
import { WorkflowQuestionRow } from "./WorkflowQuestionRow";
import {
  answerPendingRequest,
  MAX_DECISION_NOTE_LENGTH,
  type PendingRequestAnswerClients,
} from "./pendingRequests";

const NOW = Date.parse("2026-10-06T08:10:00.000Z");

describe("a decision row", () => {
  it("shows the ask clamped to two lines, the recommended option first and marked, and Reply…", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={codeDecision()}
      />,
    );
    const row = screen.getByRole("group", { name: "Fix the parser asks you to decide" });
    const ask = within(row).getByText("The fix is ready. Should I open the pull request now?");
    expect(ask).toHaveClass("pending-request__text");
    expect(within(row).getByTitle("Waiting 6m")).toBeInTheDocument();
    const actions = within(row)
      .getAllByRole("button")
      .slice(1)
      .map((button) => button.textContent);
    expect(actions).toEqual(["1Open itRecommended", "2Wait for review", "Add note", "Reply…"]);
  });

  it("puts the recommended option first in focus order and sends an option by its number", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = codeDecision();
    render(
      <PendingRequestRow
        embedded
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={vi.fn()}
        request={request}
      />,
    );
    await user.tab();
    expect(document.activeElement).toHaveTextContent("Open it");
    await user.keyboard("2");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, {
      kind: "choice",
      label: "Wait for review",
    });
  });

  it("opens the thread from Reply… and sends nothing", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = codeDecision();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Reply…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

function richDecision(extra: object = {}) {
  const base = codeDecision();
  return decodeThreadPendingRequest({
    ...base,
    why: "Tests are green and the freeze starts Monday.",
    options: [
      { label: "Wait for review", recommended: false },
      { label: "Open it", recommended: true, detail: "Rollback is ready in five minutes" },
    ],
    ...extra,
  });
}

const REVIEWER = "00000000-0000-4000-8000-0000000000b1";
const ASKER = "00000000-0000-4000-8000-0000000000b2";
const askedBy = { providerInstanceId: ASKER, modelId: "claude-sonnet" };
const review = (backs: string) => ({
  status: "reviewed",
  providerInstanceId: REVIEWER,
  modelId: "gpt-5",
  providerName: "Reviewer account",
  driverKind: "codex",
  backs,
  reason: "Review is not finished.",
  reviewedAt: "2026-10-06T08:06:00.000Z",
});

describe("a decision's second opinion", () => {
  it("names the asking model under the recommended option and the reviewer under the option it backs", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision({ askedBy, review: review("Wait for review") })}
      />,
    );
    expect(screen.getByRole("button", { name: /Open it/ })).toHaveTextContent(
      "claude-sonnet · asking thread",
    );
    expect(screen.getByRole("button", { name: /Wait for review/ })).toHaveTextContent(
      "gpt-5 · Second opinion: Review is not finished.",
    );
    expect(screen.getByText("Second opinion differs")).toBeInTheDocument();
  });

  it("puts both lines under one option and shows no tag when the reviewer backs the recommendation", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision({ askedBy, review: review("Open it") })}
      />,
    );
    const lines = screen.getAllByText(/ · (asking thread|Second opinion: )/);
    expect(lines).toHaveLength(2);
    const recommended = screen.getByRole("button", { name: /Open it/ });
    expect(lines.every((line) => recommended.contains(line))).toBe(true);
    expect(screen.queryByText("Second opinion differs")).not.toBeInTheDocument();
  });

  it("says a second opinion is on its way, and why none came, in one muted line each", () => {
    const view = render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision({ review: { status: "pending" } })}
      />,
    );
    expect(screen.getByText("Getting a second opinion…")).toBeInTheDocument();
    const reasons = {
      failed: "The reviewer's answer could not be read",
      withheld: "The reviewer read outside content, so its answer was not used",
      "not-allowed": "This Project doesn't allow the chosen provider",
    } as const;
    for (const [status, reason] of Object.entries(reasons)) {
      view.rerender(
        <PendingRequestRow
          now={NOW}
          onAnswer={vi.fn()}
          onOpenThread={vi.fn()}
          request={richDecision({ review: { status } })}
        />,
      );
      expect(screen.getByText("No second opinion")).toHaveAttribute("title", reason);
    }
  });

  it("shows nothing about a second opinion when there is none", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision()}
      />,
    );
    expect(screen.queryByText(/second opinion/i)).not.toBeInTheDocument();
  });
});

describe("a decision card", () => {
  it("shows the why, each option's detail and an Urgent tag", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision({ urgent: true })}
      />,
    );
    expect(screen.getByText("Tests are green and the freeze starts Monday.")).toBeInTheDocument();
    expect(screen.getByText("Rollback is ready in five minutes")).toBeInTheDocument();
    expect(screen.getByText("Urgent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open it/ })).toHaveTextContent("Recommended");
  });

  it("sends the note with the picked option and keeps number keys for text while typing", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = richDecision();
    render(
      <PendingRequestRow now={NOW} onAnswer={onAnswer} onOpenThread={vi.fn()} request={request} />,
    );
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await user.type(screen.getByRole("textbox", { name: "Note sent with your choice" }), "2 days");
    expect(onAnswer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Open it/ }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, {
      kind: "choice",
      label: "Open it",
      note: "2 days",
    });
  });

  it("closes the note on Escape, sends no hidden note, and offers no note inside an embedding card", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = richDecision();
    const view = render(
      <PendingRequestRow now={NOW} onAnswer={onAnswer} onOpenThread={vi.fn()} request={request} />,
    );
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await user.type(screen.getByRole("textbox", { name: "Note sent with your choice" }), "staging");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Open it/ }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, { kind: "choice", label: "Open it" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    view.rerender(
      <PendingRequestRow
        embedded
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={richDecision()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Add note" })).not.toBeInTheDocument();
  });

  it("offers the same defer controls for a decision as for a question, and brings a deferred one back", async () => {
    const user = userEvent.setup();
    const request = { ...richDecision(), deferralKey: "b".repeat(64) };
    const onDefer = vi.fn(async () => true);
    const props = { onAnswer: vi.fn(), onDefer, onOpenThread: vi.fn() };
    const view = render(<PendingRequestRow {...props} now={NOW} request={request} />);
    expect(screen.getByRole("combobox", { name: "Defer decision until" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Defer decision" })).toBeDisabled();
    view.rerender(
      <PendingRequestRow
        {...props}
        now={NOW}
        request={{ ...request, deferredUntil: decodeUtcTimestamp("2026-10-06T12:00:00.000Z") }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("The decision remains unanswered.");
    await user.click(screen.getByRole("button", { name: "Bring back now" }));
    expect(onDefer).toHaveBeenCalledExactlyOnceWith(expect.anything(), null);
    expect(props.onAnswer).not.toHaveBeenCalled();
  });
});

describe("answering a decision", () => {
  function answerClients() {
    return {
      folderlessThreadClient: { execute: vi.fn() },
      checkoutThreadClient: {
        executeOperation: vi.fn(async () => ({
          kind: "provider-turn-state",
          state: "running",
        })),
        putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
      },
      workRequestClient: { execute: vi.fn() },
      folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
    };
  }

  it("sends the label alone, or the label and the trimmed note as the next turn", async () => {
    const clients = answerClients();
    const request = richDecision();
    const send = (response: Parameters<typeof answerPendingRequest>[2]) =>
      answerPendingRequest(clients as never, request, response);
    await send({ kind: "choice", label: "Open it" });
    await send({ kind: "choice", label: "Open it", note: "  " });
    await send({ kind: "choice", label: "Open it", note: " after the smoke tests " });
    const evidence = clients.checkoutThreadClient.putEvidence.mock.calls as ReadonlyArray<
      ReadonlyArray<unknown>
    >;
    expect(evidence.map((call) => call[1])).toEqual([
      "Open it",
      "Open it",
      "Open it\n\nafter the smoke tests",
    ]);
    expect(await send({ kind: "choice", label: "Not an option", note: "x" })).toMatchObject({
      status: "refused",
    });
  });

  function customReply(request: ThreadPendingRequest) {
    const clients = answerClients();
    const listDecisions = vi.fn(async () => ({ requests: [request], truncated: false }));
    const resolveDecision = vi.fn(async () => true);
    const attention = { list: vi.fn(), listDecisions, resolveDecision };
    const send = (
      text: string,
      pendingRequestClient: PendingRequestAnswerClients["pendingRequestClient"] = attention,
    ) =>
      answerPendingRequest(
        { ...clients, pendingRequestClient } as unknown as PendingRequestAnswerClients,
        request,
        { kind: "custom", text },
      );
    return { ...clients, send, listDecisions, resolveDecision };
  }

  it("sends a custom Code reply as written and closes just that decision", async () => {
    const request = richDecision({ deferralKey: "a".repeat(64) });
    const { send, listDecisions, checkoutThreadClient, resolveDecision } = customReply(request);
    const text = "Ask Alex first.\n\nKeep the change local.";
    expect(await send(`  ${text}  `)).toEqual({ status: "answered" });
    expect(listDecisions).toHaveBeenCalledExactlyOnceWith(request.threadId);
    expect(checkoutThreadClient.putEvidence).toHaveBeenCalledExactlyOnceWith(
      request.threadId,
      text,
    );
    expect(resolveDecision).toHaveBeenCalledExactlyOnceWith({
      key: request.deferralKey,
      threadId: request.threadId,
      outcome: "answered",
    });
  });

  it("quotes the earlier Work decision and preserves the thread's authority", async () => {
    const request = decodeThreadPendingRequest({
      ...workDecision(),
      historical: true,
      deferralKey: "b".repeat(64),
    });
    if (request.kind !== "decision" || request.mode !== "work") throw new Error("Expected Work");
    const { send, folderTurnClient, resolveDecision } = customReply(request);
    expect(await send("Show both charts.")).toEqual({ status: "answered" });
    expect(folderTurnClient.startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: request.threadId,
        authority: request.answer.authority,
        prompt: `Regarding “${request.text}”\n\nShow both charts.`,
      }),
    );
    expect(resolveDecision).toHaveBeenCalledExactlyOnceWith({
      key: request.deferralKey,
      threadId: request.threadId,
      outcome: "answered",
    });
  });

  it("scopes a pasted historical reply to the current decision on replay", async () => {
    const request = richDecision({ deferralKey: "a".repeat(64) });
    const { send, checkoutThreadClient } = customReply(request);
    const text = "Regarding “Another question?”\n\nYes";
    await send(text);
    expect(checkoutThreadClient.putEvidence).toHaveBeenCalledExactlyOnceWith(
      request.threadId,
      `Regarding “${request.text}”\n\n${text}`,
    );
  });

  it("refuses invalid text, missing capabilities and stale custom answers before sending", async () => {
    const request = richDecision({ deferralKey: "a".repeat(64) });
    const { send, listDecisions, resolveDecision, checkoutThreadClient } = customReply(request);
    expect((await send("  \n ")).status).toBe("refused");
    expect((await send("x".repeat(MAX_DECISION_NOTE_LENGTH + 1))).status).toBe("refused");
    expect((await send("Later", { list: vi.fn(), listDecisions })).status).toBe("refused");
    expect((await send("Later", { list: vi.fn(), resolveDecision })).status).toBe("refused");
    expect(listDecisions).not.toHaveBeenCalled();
    listDecisions.mockResolvedValueOnce({ requests: [], truncated: false });
    expect((await send("Later")).status).toBe("refused");
    expect(checkoutThreadClient.putEvidence).not.toHaveBeenCalled();
    expect(checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    expect(resolveDecision).not.toHaveBeenCalled();
  });

  it("never treats a custom reply as a live answer, approval or unkeyed choice", async () => {
    for (const request of [codeQuestion(), folderlessQuestion(), workApproval(), codeDecision()]) {
      const clients = customReply(request);
      expect((await clients.send("Yes")).status).toBe("refused");
      expect(clients.folderlessThreadClient.execute).not.toHaveBeenCalled();
      expect(clients.workRequestClient.execute).not.toHaveBeenCalled();
      expect(clients.checkoutThreadClient.putEvidence).not.toHaveBeenCalled();
      expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
      expect(clients.resolveDecision).not.toHaveBeenCalled();
    }
  });

  it("keeps a refused turn open and reports a lost acknowledgment without inviting a resend", async () => {
    const { send, checkoutThreadClient, resolveDecision } = customReply(
      richDecision({ deferralKey: "a".repeat(64) }),
    );
    checkoutThreadClient.executeOperation.mockRejectedValueOnce(new Error("refused"));
    expect((await send("Later")).status).toBe("refused");
    expect(resolveDecision).not.toHaveBeenCalled();
    resolveDecision.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("offline"));
    const pending = { status: "answered", resolutionPending: true };
    expect(await send("Later")).toEqual(pending);
    expect(await send("Later")).toEqual(pending);
    expect(checkoutThreadClient.executeOperation).toHaveBeenCalledTimes(3);
    expect(resolveDecision).toHaveBeenCalledTimes(2);
  });
});

describe("a waiting subagent row", () => {
  it("names the parent thread and the subagent and offers only Review request", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = workChildApproval();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    const row = screen.getByRole("group", {
      name: "Quarterly report has an agent waiting for you",
    });
    expect(within(row).getByText("Research agent needs your approval")).toBeInTheDocument();
    expect(within(row).getByText(/Collect last quarter's figures\./)).toBeInTheDocument();
    expect(within(row).getByText("shell: bun run collect")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(
      within(row)
        .getAllByRole("button")
        .slice(1)
        .map((button) => button.textContent),
    ).toEqual(["Review request"]);
    await user.click(screen.getByRole("button", { name: "Review request" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("says a subagent asked a question and answers nothing from a number key", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={vi.fn()}
        request={codeChildQuestion()}
      />,
    );
    expect(screen.getByText("Review agent asked a question")).toBeInTheDocument();
    await user.tab();
    await user.keyboard("1");
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

describe("a row for several questions asked at once", () => {
  it("counts the questions with their headers and offers only Open, never a quick reply", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = decodeThreadPendingRequest({
      ...codeQuestion(),
      text: "Before I start",
      options: [],
      questionnaire: {
        allowComment: false,
        questions: [
          {
            id: "q0",
            header: "Layout",
            prompt: "Which layout?",
            selection: "single",
            options: [{ id: "o0", label: "Grid" }],
          },
          {
            id: "q1",
            header: "Checks",
            prompt: "Which checks?",
            selection: "multiple",
            options: [{ id: "o0", label: "Lint" }],
          },
        ],
      },
    });
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    const row = screen.getByRole("group", { name: "Fix the parser is waiting for you" });
    expect(within(row).getByText("Which layout?")).toBeInTheDocument();
    expect(within(row).getByText("2 questions · Layout, Checks")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Reply…" })).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    await user.keyboard("1");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  const twoQuestions = {
    questions: [
      {
        id: "q0",
        header: "Quarter",
        prompt: "Which quarter?",
        selection: "single",
        options: [{ id: "o0", label: "Q3" }],
      },
      {
        id: "q1",
        header: "Format",
        prompt: "Which format?",
        selection: "single",
        options: [{ id: "o0", label: "PDF" }],
      },
    ],
  };

  it.each([
    ["a Work agent's", () => workLeadQuestion(), "Quarterly report is waiting for your answer"],
    ["an agent's", () => codeChildQuestion(), "Fix the parser has an agent waiting for you"],
  ] as const)("counts %s question set too, and offers Open", async (_who, row, name) => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const request = decodeThreadPendingRequest({ ...row(), questionnaire: twoQuestions });
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    const group = screen.getByRole("group", { name });
    expect(within(group).getByText("2 questions · Quarter, Format")).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: "Review request" })).toBeNull();
    await user.click(within(group).getByRole("button", { name: "Answer…" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
  });
});

describe("an agent approval row", () => {
  it("says the agent needs approval and offers only Review request, never Approve or Deny", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = workLeadApproval();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    const row = screen.getByRole("group", { name: "Quarterly report needs your approval" });
    expect(within(row).getByText("edit: summary.md")).toBeInTheDocument();
    expect(within(row).getByTitle("Waiting 3m")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(
      within(row)
        .getAllByRole("button")
        .slice(1)
        .map((button) => button.textContent),
    ).toEqual(["Review request"]);
    await user.click(screen.getByRole("button", { name: "Review request" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("says a Work agent's own question is waiting and offers only Review request, never a choice", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = workLeadQuestion();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={onOpenThread}
        request={request}
      />,
    );
    const row = screen.getByRole("group", { name: "Quarterly report is waiting for your answer" });
    expect(within(row).getByText("Which quarter should the summary cover?")).toBeInTheDocument();
    expect(
      within(row)
        .getAllByRole("button")
        .slice(1)
        .map((button) => button.textContent),
    ).toEqual(["Review request"]);
    await user.tab();
    await user.keyboard("1");
    await user.click(screen.getByRole("button", { name: "Review request" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it.each([
    ["Code", codeQuestion],
    ["Chat", folderlessQuestion],
    [
      "Work",
      () =>
        decodeThreadPendingRequest({
          mode: "work",
          kind: "question",
          projectId: "22222222-2222-4222-8222-222222222222",
          threadId: "33333333-3333-4333-8333-333333333333",
          threadTitle: "Quarterly report",
          text: "Database credential?",
          options: [{ label: "main" }],
          requestedAt: "2026-10-06T08:00:00.000Z",
          answer: { requestId: "11111111-1111-4111-8111-111111111111", expectedVersion: 3 },
        }),
    ],
  ] as const)(
    "sends a %s secret question to its thread and never answers it from the list",
    async (_mode, question) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      const onOpenThread = vi.fn();
      const request = decodeThreadPendingRequest({ ...question(), secret: true });
      render(
        <PendingRequestRow
          now={NOW}
          onAnswer={onAnswer}
          onOpenThread={onOpenThread}
          request={request}
        />,
      );
      expect(screen.getByRole("button", { name: "Review request" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "main" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Review request" }));
      expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
      const putEvidence = vi.fn();
      const executeOperation = vi.fn();
      const execute = vi.fn();
      await expect(
        answerPendingRequest(
          {
            checkoutThreadClient: { putEvidence, executeOperation },
            workRequestClient: { execute },
            folderlessThreadClient: { execute },
          } as never,
          request,
          { kind: "choice", label: "main" },
        ),
      ).resolves.not.toMatchObject({ status: "answered" });
      expect(putEvidence).not.toHaveBeenCalled();
      expect(executeOperation).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("says an approval a restart left behind did not run", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        request={workLeadApproval(true)}
      />,
    );
    expect(
      screen.getByText("Octant restarted while this was waiting, so it did not run."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review request" })).toBeInTheDocument();
  });

  it("answers nothing from a number key", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={vi.fn()}
        request={workLeadApproval()}
      />,
    );
    await user.tab();
    await user.keyboard("1");
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

it("brings a deferred question back without answering it and restores choices when its time passes", async () => {
  const user = userEvent.setup();
  const request = decodeThreadPendingRequest({
    mode: "chat",
    kind: "question",
    threadId: "00000000-0000-4000-8000-000000000001",
    threadTitle: "Plan",
    text: "Which approach?",
    options: [{ label: "First" }],
    requestedAt: "2026-10-06T08:00:00.000Z",
    deferralKey: "a".repeat(64),
    deferredUntil: "2026-10-06T09:00:00.000Z",
    answer: {
      threadId: "00000000-0000-4000-8000-000000000001",
      turnId: "00000000-0000-4000-8000-000000000002",
      attemptId: "00000000-0000-4000-8000-000000000003",
      requestId: "q-one",
      expectedVersion: 1,
    },
  });
  const answer = vi.fn();
  const defer = vi.fn(async () => true);
  const view = render(
    <PendingRequestRow
      request={request}
      now={NOW}
      onAnswer={answer}
      onDefer={defer}
      onOpenThread={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: /First/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Bring back now" }));
  expect(defer).toHaveBeenCalledExactlyOnceWith(request, null);
  expect(answer).not.toHaveBeenCalled();
  view.rerender(
    <PendingRequestRow
      request={request}
      now={Date.parse("2026-10-06T10:00:00Z")}
      onAnswer={answer}
      onDefer={defer}
      onOpenThread={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: /First/ })).toBeInTheDocument();
});

it("keeps the chosen reminder across clock ticks and clears it after deferral", async () => {
  const user = userEvent.setup();
  const request = { ...codeQuestion(), deferralKey: "a".repeat(64) };
  const onDefer = vi.fn(async () => true);
  const onAnswer = vi.fn();
  const props = { request, onDefer, onAnswer, onOpenThread: vi.fn() };
  const view = render(<PendingRequestRow {...props} now={NOW} />);
  await user.click(screen.getByRole("combobox", { name: "Defer question until" }));
  // The select's list opens a frame after the click, so wait for the option.
  await user.click(await screen.findByRole("option", { name: "In 1 hour" }));
  const later = NOW + 60_000;
  view.rerender(<PendingRequestRow {...props} now={later} />);
  expect(screen.getByRole("combobox")).toHaveTextContent("In 1 hour");
  const clock = vi.spyOn(Date, "now").mockReturnValue(later + 10_000);
  try {
    await user.click(screen.getByRole("button", { name: "Defer question" }));
    expect(onDefer).toHaveBeenCalledExactlyOnceWith(
      request,
      new Date(later + 10_000 + 3_600_000).toISOString(),
    );
    view.rerender(<PendingRequestRow {...props} now={later + 3_600_000 + 20_000} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Remind me…");
    expect(screen.getByRole("button", { name: "Defer question" })).toBeDisabled();
    expect(onAnswer).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

describe("the second press of a double click", () => {
  // The row that was answered has left, and the next one stands in its place.
  const toolApproval = decodeWaitingAsk({
    kind: "tool-approval",
    askId: "00000000-0000-4000-8000-0000000000a1",
    mode: "code",
    threadId: "40000000-0000-4000-8000-0000000000a1",
    threadTitle: "Fix the flaky build",
    text: "Run search_issues from Linear?",
    requestedAt: "2026-10-06T08:00:00.000Z",
    inPlace: true,
  });
  const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
  const shared = { now: NOW, onAnswer, onOpenThread: vi.fn() };
  const answerQuestion = vi.fn(async () => ({ status: "answered" as const }));

  it.each([
    ["an approval in a list", <PendingRequestRow {...shared} request={workApproval()} />],
    [
      "an approval in a Home slot",
      <PendingRequestRow {...shared} presentation="slot" request={workApproval()} />,
    ],
    ["a question's choice", <PendingRequestRow {...shared} request={codeQuestion()} />],
    ["a tool's approval in a list", <WaitingAskRow {...shared} ask={toolApproval} />],
    [
      "a tool's approval in a Home slot",
      <WaitingAskRow {...shared} ask={toolApproval} presentation="slot" />,
    ],
    [
      "an approval in the Inbox",
      <PendingRequestRow {...shared} presentation="inbox" request={workApproval()} />,
    ],
    [
      "a tool's approval in the Inbox",
      <WaitingAskRow {...shared} ask={toolApproval} presentation="inbox" />,
    ],
    [
      "a workflow's choice",
      <WorkflowRunsContext.Provider
        value={{ readTurnOwner: vi.fn(), answerQuestion, openRun: vi.fn() }}
      >
        <WorkflowQuestionRow
          presentation="slot"
          now={NOW}
          question={workflowQuestionFixture({ choices: [{ value: "Run" }] })}
        />
      </WorkflowRunsContext.Provider>,
    ],
  ])("answers nothing: %s", (_, row) => {
    render(row);
    const answers = screen
      .getAllByRole("button")
      .filter((button) => /^(?:Deny|Allow once|Run|\d?main)$/.test(button.textContent));
    expect(answers).not.toHaveLength(0);
    for (const answer of answers) fireEvent.click(answer, { detail: 2 });
    expect(onAnswer).not.toHaveBeenCalled();
    expect(answerQuestion).not.toHaveBeenCalled();
  });
});

describe("a waiting request as a row of the Inbox", () => {
  const shared = { now: NOW, presentation: "inbox" as const, onOpenThread: vi.fn() };

  it("is never allowed with Enter, and is with Space", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    render(<PendingRequestRow {...shared} onAnswer={onAnswer} request={workApproval()} />);
    screen.getByRole("button", { name: "Allow once" }).focus();
    await user.keyboard("{Enter}");
    expect(onAnswer).not.toHaveBeenCalled();
    await user.keyboard(" ");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(expect.anything(), { kind: "approve" });
  });

  it("draws a call exactly as it would run, and an agent's own words as prose", () => {
    const call = "Bash · echo `rm -rf ~`\n# tidy up\nrm -rf  build";
    const line = () => document.querySelector(".waiting-line__ask");
    const { rerender } = render(
      <PendingRequestRow
        {...shared}
        onAnswer={vi.fn()}
        request={{ ...workApproval(), text: call }}
      />,
    );
    expect(line()?.textContent).toBe(call);
    // Where the host sends what a denial may say, the call has a well of its own and stands there alone.
    rerender(
      <PendingRequestRow
        {...shared}
        onAnswer={vi.fn()}
        request={{
          ...workApproval(),
          text: call,
          answers: { reason: true } as NonNullable<ApprovalPendingRequest["answers"]>,
        }}
      />,
    );
    expect(line()?.textContent).toBe("Run this command?");
    expect(screen.getByLabelText("The call it asks about")).toHaveTextContent("echo `rm -rf ~`");
    rerender(
      <PendingRequestRow
        {...shared}
        onAnswer={vi.fn()}
        onShowChoices={vi.fn()}
        request={{ ...codeQuestion(), text: "Keep `main` as the base?" }}
      />,
    );
    expect(line()?.querySelector("code")).toHaveTextContent("main");
  });

  it("says a tool's whole input where it is allowed, in its line or under it", () => {
    const ask = (detail: string) =>
      decodeWaitingAsk({
        kind: "tool-approval",
        askId: "70000000-0000-4000-8000-000000000001",
        mode: "code",
        threadId: "40000000-0000-4000-8000-0000000000a1",
        threadTitle: "Fix the flaky build",
        text: "Run search_issues from Linear?",
        detail,
        requestedAt: "2026-10-06T08:00:00.000Z",
        inPlace: true,
      });
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const long = JSON.stringify({ query: "flaky ".repeat(40) }, null, 2);
    const { rerender } = render(
      <WaitingAskRow {...shared} ask={ask('{"query":"flaky"}')} onAnswer={onAnswer} />,
    );
    expect(screen.getByText('{"query":"flaky"}').closest(".waiting-line__ask")).not.toBeNull();
    rerender(<WaitingAskRow {...shared} ask={ask(long)} onAnswer={onAnswer} />);
    expect(document.querySelector(".pending-request__ask-detail")?.textContent).toBe(long);
    expect(screen.getByRole("button", { name: "Allow once" })).toBeEnabled();
  });
});

describe("a waiting request in a Home slot", () => {
  /** The buttons at the row's end, by their words, with how each is drawn. */
  function answers(row: HTMLElement) {
    const end = row.querySelector(".pending-request__slot-answers");
    if (!(end instanceof HTMLElement)) throw new Error("The row has no answer slot.");
    return within(end)
      .queryAllByRole("button")
      .map((button) => ({
        words: button.textContent,
        variant: button.getAttribute("data-variant"),
        size: button.getAttribute("data-size"),
      }));
  }

  it("only activates a focused in-place permission with Space or a click", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = workApproval();
    render(
      <PendingRequestRow now={NOW} onAnswer={onAnswer} onOpenThread={vi.fn()} request={request} />,
    );
    screen.getByRole("button", { name: "Allow once" }).focus();
    await user.keyboard("{Enter}");
    expect(onAnswer).not.toHaveBeenCalled();
    await user.keyboard(" ");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, { kind: "approve" });
  });

  it("answers an approval from the row's end through the request's own answer path", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = workApproval();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onDefer={vi.fn()}
        onOpenThread={vi.fn()}
        presentation="slot"
        projectName="Octant"
        request={request}
      />,
    );
    const row = screen.getByRole("group", { name: "Quarterly report is waiting for you" });
    // What is approved is on the row, beside the Project: an answer is never given blind.
    expect(within(row).getByText("Octant · Run `bun install`.")).toBeInTheDocument();
    // The way out is quiet, the answer that proceeds is the accent, both full-size.
    expect(answers(row)).toEqual([
      { words: "Deny", variant: "secondary", size: "default" },
      { words: "Allow once", variant: "ask", size: "default" },
    ]);
    // Defer, a note and the review lines stay in the Inbox.
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).queryByRole("button", { name: /Defer|Add note|Reply/ })).toBeNull();

    const allow = within(row).getByRole("button", { name: "Allow once" });
    allow.focus();
    await user.keyboard("{Enter}");
    expect(onAnswer).not.toHaveBeenCalled();
    await user.click(allow);

    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, { kind: "approve" });
    expect(within(row).getByRole("status")).toHaveTextContent("Allowed here");
    expect(within(row).getByRole("button", { name: "Allow once" })).toBeDisabled();
  });

  it("answers a question of two short choices from the row's end, in the row's own order", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({ status: "answered" as const }));
    const request = codeQuestion();
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={vi.fn()}
        presentation="slot"
        request={request}
      />,
    );
    const row = screen.getByRole("group", { name: "Fix the parser is waiting for you" });
    expect(answers(row)).toEqual([
      { words: "main", variant: "secondary", size: "default" },
      { words: "release", variant: "secondary", size: "default" },
    ]);

    await user.click(within(row).getByRole("button", { name: "release" }));

    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request, { kind: "choice", label: "release" });
  });

  it("says the command under a question on the row that allows it, on its own line", () => {
    const text = "Run this in the thread's terminal?\nrm -rf dist";
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        presentation="slot"
        request={{ ...codeApproval(), text }}
      />,
    );
    const row = screen.getByRole("group");
    expect(within(row).getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    expect(row.querySelector(".pending-request__slot-line")?.textContent).toBe(text);
    const styles = readFileSync(
      join(import.meta.dirname, "..", "home", "sections", "home-sections.css"),
      "utf8",
    );
    expect(styles).toMatch(
      /\.pending-request\[data-kind="approval"\] \.pending-request__slot-line \{\s*white-space: pre-wrap;/,
    );
  });

  it("offers Answer… instead of an answer when the row had to cut what is asked", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onOpenThread = vi.fn();
    const request = workApproval();
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(60);
    const room = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
    try {
      render(
        <PendingRequestRow
          now={NOW}
          onAnswer={onAnswer}
          onOpenThread={onOpenThread}
          presentation="slot"
          request={request}
        />,
      );
      const row = screen.getByRole("group");
      expect(answers(row)).toEqual([{ words: "Answer…", variant: "secondary", size: "default" }]);
      await user.click(within(row).getByRole("button", { name: "Answer…" }));
      expect(onOpenThread).toHaveBeenCalledOnce();
      expect(onAnswer).not.toHaveBeenCalled();
    } finally {
      height.mockRestore();
      room.mockRestore();
    }
  });

  const threeChoices = () =>
    decodeThreadPendingRequest({
      ...codeQuestion(),
      options: [{ label: "main" }, { label: "release" }, { label: "next" }],
    });
  const longChoice = () =>
    decodeThreadPendingRequest({
      ...codeQuestion(),
      options: [{ label: "Base it on the release branch" }, { label: "main" }],
    });
  const questionnaire = () =>
    decodeThreadPendingRequest({
      ...codeQuestion(),
      options: [],
      questionnaire: {
        allowComment: false,
        questions: [
          {
            id: "q0",
            prompt: "Which layout?",
            selection: "single",
            options: [{ id: "o0", label: "Grid" }],
          },
        ],
      },
    });
  const levelChange = () =>
    decodeThreadPendingRequest({ ...workApproval(), approves: "level-change" });
  it.each([
    ["a decision", codeDecision],
    ["a question of three choices", threeChoices],
    ["a choice too long for its button", longChoice],
    ["a set of questions", questionnaire],
    ["a subagent's request", workChildApproval],
    ["the agent's own approval", workLeadApproval],
    ["an approval only its thread may give", levelChange],
  ] as const)(
    "offers Answer… that opens the thread when a request's choices do not fit its slot: %s",
    async (_case, make) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      const onOpenThread = vi.fn();
      const request = make();
      render(
        <PendingRequestRow
          now={NOW}
          onAnswer={onAnswer}
          onOpenThread={onOpenThread}
          presentation="slot"
          request={request}
        />,
      );
      const row = screen.getByRole("group");
      expect(answers(row)).toEqual([{ words: "Answer…", variant: "secondary", size: "default" }]);

      await user.click(within(row).getByRole("button", { name: "Answer…" }));
      await user.keyboard("1");

      expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request);
      expect(onAnswer).not.toHaveBeenCalled();
    },
  );

  it("says a refusal in the row's meta line and keeps the row's height", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn(async () => ({
      status: "refused" as const,
      message: "This approval was already answered.",
    }));
    const { container } = render(
      <PendingRequestRow
        now={NOW}
        onAnswer={onAnswer}
        onOpenThread={vi.fn()}
        presentation="slot"
        projectName="Octant"
        request={workApproval()}
      />,
    );
    const row = screen.getByRole("group");
    const lines = () => [...row.querySelectorAll(".pending-request__slot-text > *")];
    expect(lines()).toHaveLength(2);

    await user.click(within(row).getByRole("button", { name: "Deny" }));

    // The refusal takes the line under the title; no line is added under it.
    expect(within(row).getByRole("status")).toHaveTextContent(
      "This approval was already answered.",
    );
    expect(within(row).queryByText("Octant · Run `bun install`.")).toBeNull();
    expect(lines()).toHaveLength(2);
    expect(container.querySelector(".pending-request__notice")).toBeNull();
    expect(within(row).getByRole("button", { name: "Deny" })).toBeEnabled();
  });

  it("says how a settled request left in its line and offers no answer", () => {
    render(
      <PendingRequestRow
        now={NOW}
        onAnswer={vi.fn()}
        onOpenThread={vi.fn()}
        presentation="slot"
        request={workApproval()}
        settled
      />,
    );
    const row = screen.getByRole("group");
    expect(within(row).getByRole("status")).toHaveTextContent("No longer waiting");
    expect(answers(row)).toEqual([]);
  });
});

describe("a workflow question row", () => {
  const question = workflowQuestionFixture();
  const NOW_WORKFLOW = Date.parse("2026-12-14T12:00:00.000Z");

  it("shows a command confirmation in full in the Inbox and opens the run from a compact slot", async () => {
    const user = userEvent.setup();
    const confirm = workflowQuestionFixture({
      requestId: "scripted-workflow-command:2:1",
      title: "Run command tests in /work?",
      detail: "cd /work\nbun run test",
      choices: [{ value: "Run" }, { value: "Skip" }],
    });
    const answerQuestion = vi.fn<WorkflowRunsAccess["answerQuestion"]>(async () => ({
      status: "answered",
    }));
    const openRun = vi.fn();
    const row = (presentation: "slot" | "inbox") => (
      <WorkflowRunsContext.Provider value={{ readTurnOwner: vi.fn(), answerQuestion, openRun }}>
        <WorkflowQuestionRow now={NOW_WORKFLOW} presentation={presentation} question={confirm} />
      </WorkflowRunsContext.Provider>
    );
    const { rerender } = render(row("slot"));
    expect(screen.getByRole("group", { name: /Octant command confirmation/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Answer…" }));
    expect(openRun).toHaveBeenCalledOnce();
    expect(answerQuestion).not.toHaveBeenCalled();
    rerender(row("inbox"));
    expect(screen.getByText(/Octant command confirmation/)).toBeInTheDocument();
    expect(screen.getByText(/bun run test/).textContent).toEqual(confirm.detail);
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(answerQuestion).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith(
      confirm,
      expect.objectContaining({ choice: "Skip", commandConfirmation: true }),
    );
  });

  function renderRow(access: Partial<WorkflowRunsAccess>, extra: { presentation?: "slot" } = {}) {
    const full: WorkflowRunsAccess = {
      readTurnOwner: vi.fn(async () => ({ status: "not-owned" as const })),
      answerQuestion: vi.fn(async () => ({ status: "answered" as const })),
      openRun: vi.fn(),
      ...access,
    };
    render(
      <WorkflowRunsContext.Provider value={full}>
        <WorkflowQuestionRow
          presentation="inbox"
          now={NOW_WORKFLOW}
          projectName="octant"
          question={question}
          {...extra}
        />
      </WorkflowRunsContext.Provider>,
    );
    return full;
  }

  it("opens the run from a workflow question", async () => {
    const user = userEvent.setup();
    const full = renderRow({});
    const row = screen.getByRole("group", { name: "triage asks: Send the reply?" });
    expect(within(row).getByText("octant")).toBeInTheDocument();
    expect(within(row).getByTitle("Waiting 30m")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Open run" }));
    expect(full.openRun).toHaveBeenCalledExactlyOnceWith({
      runId: String(question.runId),
      projectId: String(question.projectId),
    });
  });

  it("answers a workflow question with one of its choices and reuses the command id on a retry", async () => {
    const user = userEvent.setup();
    const answerQuestion = vi
      .fn<WorkflowRunsAccess["answerQuestion"]>()
      .mockResolvedValueOnce({ status: "not-delivered" })
      .mockResolvedValueOnce({ status: "answered" });
    const onAnswered = vi.fn();
    render(
      <WorkflowRunsContext.Provider
        value={{ readTurnOwner: vi.fn(), answerQuestion, openRun: vi.fn() }}
      >
        <WorkflowQuestionRow
          presentation="inbox"
          now={NOW_WORKFLOW}
          onAnswered={onAnswered}
          question={question}
        />
      </WorkflowRunsContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: /Send/ }));
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/could not send/i);
    expect(onAnswered).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledOnce());
    const [first, second] = answerQuestion.mock.calls;
    expect(first?.[1].choice).toBe("send");
    expect(second?.[1].commandId).toBe(first?.[1].commandId);
  });

  it("offers only the choice whose reply was lost until it is resent", async () => {
    const user = userEvent.setup();
    const answerQuestion = vi
      .fn<WorkflowRunsAccess["answerQuestion"]>()
      .mockResolvedValueOnce({ status: "not-delivered" })
      .mockResolvedValueOnce({ status: "answered" });
    const twoChoices = workflowQuestionFixture({
      choices: [
        { value: "open", label: "Open" },
        { value: "hold", label: "Hold" },
      ],
    });
    render(
      <WorkflowRunsContext.Provider
        value={{ readTurnOwner: vi.fn(), answerQuestion, openRun: vi.fn() }}
      >
        <WorkflowQuestionRow presentation="inbox" now={NOW_WORKFLOW} question={twoChoices} />
      </WorkflowRunsContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Open" }));
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/could not send/i);
    expect(screen.queryByRole("button", { name: /Hold/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(2));
    expect(answerQuestion.mock.calls[1]?.[1].choice).toBe("open");
  });

  it("says why the host refused an answer", async () => {
    const user = userEvent.setup();
    renderRow({
      answerQuestion: async () => ({
        status: "refused",
        reason: "request-closed",
        message: "That question is closed.",
      }),
    });
    await user.click(screen.getByRole("button", { name: /Send/ }));
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(await screen.findByRole("status")).toHaveTextContent("That question is closed.");
  });

  it("a choice that needs a reason is answered from the run, not the row", () => {
    renderRow({});
    expect(screen.queryByRole("button", { name: /Hold/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open run" })).toBeInTheDocument();
  });

  it("offers no answers without a workflow access and keeps the line", () => {
    render(<WorkflowQuestionRow presentation="inbox" now={NOW_WORKFLOW} question={question} />);
    expect(screen.queryByRole("button", { name: /Send/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open run" })).not.toBeInTheDocument();
  });

  it("shows at most two choices in a slot, else Answer…, which opens the run", async () => {
    const user = userEvent.setup();
    const many = workflowQuestionFixture({
      choices: [{ value: "a" }, { value: "b" }, { value: "c" }],
    });
    const openRun = vi.fn();
    render(
      <WorkflowRunsContext.Provider
        value={{ readTurnOwner: vi.fn(), answerQuestion: vi.fn(), openRun }}
      >
        <WorkflowQuestionRow now={NOW_WORKFLOW} presentation="slot" question={many} />
      </WorkflowRunsContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "a" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Answer…" }));
    expect(openRun).toHaveBeenCalledExactlyOnceWith({
      runId: String(many.runId),
      projectId: String(many.projectId),
    });
  });
});
