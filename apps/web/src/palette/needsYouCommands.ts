import type {
  ThreadPendingRequest,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { toolKind } from "@octant/domain/tool-kinds";
import type { WindowNotice } from "../shell/windowNotice";
import type { WorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import type { workflowQuestionCommands } from "./workflowQuestionCommands";
import { commandThreadDetail, type CommandThread } from "./buildOctantCommands";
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
  readonly projectNames: ReadonlyMap<string, string>;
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
  readonly workflowQuestions?: NeedsYouWorkflowQuestions | undefined;
  /**
   * Opens a workflow run and answers a question through the run's own route.
   * A refused answer reaches `onNotice`, and `refresh` reads
   * the list again once one settles.
   */
  readonly workflowRuns?: Pick<WorkflowRunsAccess, "openRun" | "answerQuestion"> | undefined;
  readonly onNotice?: ((notice: WindowNotice) => void) | undefined;
  readonly refresh?: (() => void) | undefined;
}

/**
 * Workflow questions arrive with the code that words their commands, loaded
 * only once a question waits, so no row arrives before its commands can.
 */
export interface NeedsYouWorkflowQuestions {
  readonly questions: ReadonlyArray<WorkflowQuestionPendingRequest>;
  readonly commands: typeof workflowQuestionCommands;
}

/** The longest ask a row says whole. A longer one is shortened, and only its thread allows it. */
const MAX_TEXT_CHARACTERS = 64;

/** What the host writes before a call it names: the tool, and whether the call leaves the sandbox. */
const NAMED_CALL = /^(File change|\S+)(?: outside the sandbox)? · \S/;

/**
 * What the host writes where it left part of a call out: a hidden path, address
 * or secret, a cut, files it did not list, or one name for several files.
 */
const LEFT_OUT = /\[(?:redacted[^\]]*|truncated)\]| and \d+ more$| \(\d+ places\)/;

/**
 * Whether a row may allow this approval: its one line says the whole call. A
 * sentence or an agent's own title does not, since the Code card may then read
 * the call from the turn. Nor does a connector's tool, whose text leaves out
 * what it is called with, a file in Work, which is named without its folder, or
 * a line the host left part of the call out of.
 */
function approvedInRow(request: ThreadPendingRequest): boolean {
  if (request.kind !== "approval" || approvedOnlyInThread(request)) return false;
  const { text } = request;
  const tool = NAMED_CALL.exec(text)?.[1];
  if (tool === undefined) return false;
  const kind = toolKind(tool);
  if (kind === "other" || kind === "mcp") return false;
  if (request.mode === THREAD_ROUTE.folder && (kind === "read" || kind === "edit")) return false;
  return !LEFT_OUT.test(text) && shorten(text) === text;
}

/**
 * One row per waiting thread, oldest wait first, plus a Deny command for each
 * approval, an Approve command where the row says the whole ask, and one
 * command per option of a decision, so typing an option's words finds it. An
 * approval without Approve is allowed in its thread, which its row opens. A question's choices are not listed:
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
    const project = commandThreadDetail(thread, sources.projectNames);
    commands.push({
      id: `needs-you:thread:${key}`,
      title: first.threadTitle,
      group: "Needs you",
      asks: requests.some(asksPermission) ? "approval" : "user-input",
      detail: [
        project,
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
        // An approval with no Approve command is found by that word on its thread's row.
        ...(requests.some((request) => request.kind === "approval" && !approvedInRow(request))
          ? ["approve"]
          : []),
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
          detail: `${project} · ${childRequestHeadline(request)} · ${shorten(request.text)}`,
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
        const detail = `${project} · ${shorten(request.text)}`;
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
      const detail = `${project} · ${shorten(request.text)}`;
      const decisions: ReadonlyArray<"approved" | "denied"> = approvedInRow(request)
        ? ["approved", "denied"]
        : ["denied"];
      for (const decision of decisions) {
        const verb = decision === "approved" ? "Approve" : "Deny";
        commands.push({
          id: `needs-you:${decision}:${request.mode}:${approvalKey(request)}`,
          title: `${verb}: ${request.threadTitle}`,
          group: "Needs you",
          detail,
          ...(decision === "approved" ? { wholeDetail: true as const } : {}),
          keywords: [verb, "approval", request.threadTitle],
          action: { kind: "run", run: () => sources.onAnswerApproval(request, decision) },
        });
      }
    }
  }
  const workflow = sources.workflowQuestions;
  if (workflow !== undefined) {
    for (const question of workflow.questions)
      commands.push(...workflow.commands(question, sources));
  }
  return commands;
}

function asksPermission(request: ThreadPendingRequest): boolean {
  return (
    request.kind === "approval" ||
    request.kind === "lead-approval" ||
    request.kind === "child-approval"
  );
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

export function waited(elapsedMs: number): string {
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
