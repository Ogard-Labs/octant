import type { OctantMode } from "@octant/contracts/modes";
import type {
  ThreadPendingRequest,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import type { WorkflowRunTarget } from "../automation/workflows/workflowRunsAccess";
import {
  workflowQuestionChoices,
  workflowQuestionHeadline,
} from "../pendingRequests/workflowQuestionChoices";
import type { CommandThread } from "./buildOctantCommands";
import {
  approvedOnlyInThread,
  childRequestHeadline,
  isChildPendingRequest,
  type ChildPendingRequest,
} from "../pendingRequests/pendingRequests";
import type { OctantCommand } from "./commandModel";

export type ApprovalPendingRequest = Extract<ThreadPendingRequest, { readonly kind: "approval" }>;
export type ApprovalDecision = "approved" | "denied";
export type DecisionPendingRequest = Extract<ThreadPendingRequest, { readonly kind: "decision" }>;

/**
 * What the palette needs to turn the host's pending-request read into rows.
 * Both callbacks are the ones the visible controls already use: opening a
 * thread, and answering through the mode's own answer command.
 */
export interface NeedsYouSources {
  readonly requests: ReadonlyArray<ThreadPendingRequest>;
  /** Wall clock for the wait shown beside each thread. */
  readonly nowMs: number;
  readonly onOpenThread: (thread: CommandThread) => void;
  readonly onAnswerApproval: (request: ApprovalPendingRequest, decision: ApprovalDecision) => void;
  /** Sends the option's words as the thread's next turn, as the card's button does. */
  readonly onAnswerDecision: (request: DecisionPendingRequest, option: string) => void;
  /**
   * Opens the parent thread's Agents tool on the waiting subagent. A subagent's
   * request is answered there and nowhere else, so it has no answer command.
   */
  readonly onOpenSubagentRequest: (request: ChildPendingRequest) => void;
  /**
   * The scripted workflow questions waiting on the person. A host or window
   * that cannot answer them passes none, and the group shows only threads.
   */
  readonly workflowQuestions?: ReadonlyArray<WorkflowQuestionPendingRequest> | undefined;
  /** Opens the run the question belongs to. */
  readonly onOpenWorkflowRun?: ((target: WorkflowRunTarget) => void) | undefined;
  /** Answers one choice that needs no reason, through the run's own route. */
  readonly onAnswerWorkflowQuestion?:
    | ((question: WorkflowQuestionPendingRequest, choice: string) => void)
    | undefined;
}

const MODE_LABEL: Record<OctantMode, string> = { chat: "Chat", work: "Work", code: "Code" };

/** A palette row is one line; the full request stays in the thread. */
const MAX_TEXT_CHARACTERS = 64;

/**
 * One row per waiting thread, oldest wait first, plus an Approve and a Deny
 * command for each approval and one command per option of a decision, so
 * typing an option's words finds it. A question's choices are not listed:
 * answering one needs the whole question on screen, so its row opens the
 * thread instead. A decision's options are short words the agent offered for
 * its next turn, and its row says the ask. A waiting subagent gets one Review
 * request command, which opens its request; it has no Approve or Deny here.
 * The agent's own approval, a Work agent's own question, and an approval to
 * enter or leave Plan are answered in its thread, so each is only the
 * thread's row, which opens the thread.
 * Nothing is listed when nothing waits, so the group never shows empty.
 */
export function buildNeedsYouCommands(sources: NeedsYouSources): ReadonlyArray<OctantCommand> {
  const threads = new Map<string, Array<ThreadPendingRequest>>();
  for (const request of sources.requests) {
    const key = `${request.mode}:${String(request.threadId)}`;
    const existing = threads.get(key);
    if (existing === undefined) threads.set(key, [request]);
    else existing.push(request);
  }

  const commands: Array<OctantCommand> = [];
  for (const [key, requests] of threads) {
    const first = requests[0];
    if (first === undefined) continue;
    const thread: CommandThread = {
      threadId: String(first.threadId),
      title: first.threadTitle,
      mode: first.mode,
      ...(first.projectId === undefined ? {} : { projectId: String(first.projectId) }),
    };
    commands.push({
      id: `needs-you:thread:${key}`,
      title: first.threadTitle,
      group: "Needs you",
      detail: [
        MODE_LABEL[first.mode],
        waitingOn(requests),
        waited(sources.nowMs - Date.parse(first.requestedAt)),
      ].join(" · "),
      keywords: [
        "waiting",
        "needs you",
        "question",
        "approval",
        "decision",
        first.threadTitle,
        ...requests.flatMap((request) => (request.kind === "decision" ? [request.text] : [])),
      ],
      action: {
        kind: "run",
        run: () => {
          // A thread that waits only on a subagent opens on that subagent.
          if (isChildPendingRequest(first) && requests.every(isChildPendingRequest)) {
            sources.onOpenSubagentRequest(first);
            return;
          }
          sources.onOpenThread(thread);
        },
      },
    });
    for (const request of requests) {
      if (isChildPendingRequest(request)) {
        commands.push({
          id: `needs-you:child:${key}:${String(request.child.runId)}:${request.kind}:${request.requestedAt}`,
          title: `Review request: ${request.threadTitle}`,
          group: "Needs you",
          detail: `${MODE_LABEL[request.mode]} · ${childRequestHeadline(request)} · ${shorten(request.text)}`,
          keywords: [
            "review request",
            "subagent",
            request.kind === "child-approval" ? "approval" : "question",
            request.threadTitle,
            request.child.task,
          ],
          action: { kind: "run", run: () => sources.onOpenSubagentRequest(request) },
        });
        continue;
      }
      if (request.kind === "decision") {
        const detail = `${MODE_LABEL[request.mode]} · ${shorten(request.text)}`;
        request.options.forEach((option, index) => {
          commands.push({
            id: `needs-you:decision:${key}:${String(index)}`,
            title: `${option.label}: ${request.threadTitle}`,
            group: "Needs you",
            detail: [
              ...(option.recommended ? ["Recommended"] : []),
              ...(option.detail === undefined ? [] : [option.detail]),
              detail,
            ].join(" · "),
            keywords: [option.label, "decision", "reply", request.threadTitle],
            action: { kind: "run", run: () => sources.onAnswerDecision(request, option.label) },
          });
        });
        continue;
      }
      // An approval to enter or leave Plan is only the thread's row, like the
      // agent's own approval: its card shows the plan and the level it sets.
      if (request.kind !== "approval" || approvedOnlyInThread(request)) continue;
      const detail = `${MODE_LABEL[request.mode]} · ${shorten(request.text)}`;
      for (const decision of ["approved", "denied"] as const) {
        const verb = decision === "approved" ? "Approve" : "Deny";
        commands.push({
          id: `needs-you:${decision}:${request.mode}:${approvalKey(request)}`,
          title: `${verb}: ${request.threadTitle}`,
          group: "Needs you",
          detail,
          keywords: [verb, "approval", request.threadTitle],
          action: { kind: "run", run: () => sources.onAnswerApproval(request, decision) },
        });
      }
    }
  }
  for (const question of sources.workflowQuestions ?? []) {
    commands.push(...workflowQuestionCommands(question, sources));
  }
  return commands;
}

/**
 * One row that opens the run, and one command per choice that needs no
 * reason. A choice that asks why is reached through the run.
 */
function workflowQuestionCommands(
  question: WorkflowQuestionPendingRequest,
  sources: NeedsYouSources,
): ReadonlyArray<OctantCommand> {
  const headline = workflowQuestionHeadline(question);
  const key = `${String(question.runId)}:${question.requestId}:${String(question.attempt)}`;
  const detail = [
    MODE_LABEL[question.mode],
    waited(sources.nowMs - Date.parse(question.requestedAt)),
  ].join(" · ");
  const target = { runId: String(question.runId), projectId: String(question.projectId) };
  const commands: Array<OctantCommand> = [
    {
      id: `needs-you:workflow:${key}`,
      title: headline,
      group: "Needs you",
      detail,
      keywords: ["waiting", "needs you", "workflow", "question", question.workflow, question.title],
      action: { kind: "run", run: () => sources.onOpenWorkflowRun?.(target) },
    },
  ];
  if (sources.onAnswerWorkflowQuestion === undefined) return commands;
  const answer = sources.onAnswerWorkflowQuestion;
  for (const choice of workflowQuestionChoices(question)) {
    if (choice.requireReason) continue;
    commands.push({
      id: `needs-you:workflow-choice:${key}:${choice.value}`,
      title: `${choice.label}: ${headline}`,
      group: "Needs you",
      detail,
      keywords: [choice.label, "workflow", "answer", question.workflow, question.title],
      action: { kind: "run", run: () => answer(question, choice.value) },
    });
  }
  return commands;
}

function waitingOn(requests: ReadonlyArray<ThreadPendingRequest>): string {
  const direct = requests.filter((request) => !isChildPendingRequest(request));
  const subagent = direct.length < requests.length;
  if (direct.length === 0) return "waiting on an agent";
  const approval = direct.some(
    (request) => request.kind === "approval" || request.kind === "lead-approval",
  );
  const question = direct.some(
    (request) => request.kind === "question" || request.kind === "lead-question",
  );
  const text =
    approval && question
      ? "waiting on approval and your answer"
      : approval
        ? "waiting on approval"
        : question
          ? "waiting on your answer"
          : "waiting on your decision";
  return subagent ? `${text} and an agent` : text;
}

function waited(elapsedMs: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMs) / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${String(hours)}h` : `${String(Math.floor(hours / 24))}d`;
}

function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= MAX_TEXT_CHARACTERS ? line : `${line.slice(0, MAX_TEXT_CHARACTERS - 1)}…`;
}

function approvalKey(request: ApprovalPendingRequest): string {
  return "approvalId" in request.answer
    ? String(request.answer.approvalId)
    : String(request.answer.requestId);
}
