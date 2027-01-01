import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { WorkRequestClient } from "@octant/client-runtime/work-request-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import {
  decodeCodeOperationId,
  decodeProviderSessionId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type ThreadRoute,
} from "@octant/contracts";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ThreadPendingRequest, WaitingAsk } from "@octant/contracts/pending-requests";
import { decodeProjectMemoryProposalId } from "@octant/contracts/projects";
import { toolKind } from "@octant/domain/tool-kinds";
import { providerAnswerOutcome } from "../checkout/checkoutThreadControllerState";

/** Rows the Needs you card lists before it says "+N more". */
export const NEEDS_YOU_ROW_LIMIT = 5;

/**
 * What a person chose on a row. The row names the choice; the mode's own
 * command shape stays in {@link answerPendingRequest}, so a row never learns
 * which provider is waiting.
 */
export type PendingRequestResponse =
  | { readonly kind: "approve" }
  | { readonly kind: "deny" }
  | { readonly kind: "choice"; readonly label: string; readonly note?: string }
  | { readonly kind: "custom"; readonly text: string };

/** A note or custom answer rides in the next turn's prompt as a short message. */
export const MAX_DECISION_NOTE_LENGTH = 2_000;

/** Free text cannot be matched to an option on replay. The host must support
 * rechecking the decision and recording its exact resolution. */
export function canSendCustomDecision(
  request: ThreadPendingRequest,
  client: PendingRequestClient | undefined,
): boolean {
  return (
    request.kind === "decision" &&
    request.deferralKey !== undefined &&
    client?.listDecisions !== undefined &&
    client.resolveDecision !== undefined
  );
}

function decisionPrompt(
  request: Extract<ThreadPendingRequest, { kind: "decision" }>,
  response: PendingRequestResponse,
): string | undefined {
  if (response.kind === "custom") {
    const text = response.text.trim();
    return text.length > 0 && text.length <= MAX_DECISION_NOTE_LENGTH ? text : undefined;
  }
  if (response.kind !== "choice" || !request.options.some(({ label }) => label === response.label))
    return undefined;
  const note = (response.note ?? "").trim().slice(0, MAX_DECISION_NOTE_LENGTH).trim();
  return note.length === 0 ? response.label : `${response.label}\n\n${note}`;
}

/**
 * `refused` covers every way the host did not take the answer: stale, ended,
 * unreachable. Its message is the one quiet line the row shows.
 */
export type PendingRequestAnswerResult =
  | { readonly status: "answered"; readonly resolutionPending?: true }
  | { readonly status: "refused"; readonly message: string };

/** The line a row shows when the host gave no reason of its own. */
export const NOT_DELIVERED: PendingRequestAnswerResult = {
  status: "refused",
  message: "The answer was not delivered. The request may have changed.",
};

/** The line a decision row shows when its turn was not started and the host gave no reason. */
export const NOT_SENT: PendingRequestAnswerResult = {
  status: "refused",
  message: "The reply was not sent. The thread may have moved on.",
};

/**
 * The clients each thread view already answers and sends through; the card
 * adds no route. A decision's answer is the thread's next turn, so Work's turn
 * client is here beside its request client.
 */
export interface PendingRequestAnswerClients {
  readonly pendingRequestClient?: PendingRequestClient | undefined;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly workRequestClient: WorkRequestClient;
  readonly folderTurnClient: Pick<FolderTurnClient, "startFirstTurn">;
}

/**
 * A subagent waiting on the person. The row finds the request; the answer is
 * given in the parent thread's Agents tab, so there is nothing to answer here.
 */
export type ChildPendingRequest = Extract<
  ThreadPendingRequest,
  { readonly kind: "child-approval" | "child-question" }
>;

export function isChildPendingRequest(
  request: ThreadPendingRequest,
): request is ChildPendingRequest {
  return request.kind === "child-approval" || request.kind === "child-question";
}

/**
 * The agent's own harness approval, waiting on the person. The row finds the
 * request; the approval card in the thread is where it is answered, so there
 * is nothing to answer here.
 */
export type LeadApprovalPendingRequest = Extract<
  ThreadPendingRequest,
  { readonly kind: "lead-approval" }
>;

export function isLeadApprovalPendingRequest(
  request: ThreadPendingRequest,
): request is LeadApprovalPendingRequest {
  return request.kind === "lead-approval";
}

/**
 * A folder thread's agent waiting on its own question. The row finds the
 * question; the question card in the thread is where it is answered, so there
 * is nothing to answer here.
 */
export type LeadQuestionPendingRequest = Extract<
  ThreadPendingRequest,
  { readonly kind: "lead-question" }
>;

export function isLeadQuestionPendingRequest(
  request: ThreadPendingRequest,
): request is LeadQuestionPendingRequest {
  return request.kind === "lead-question";
}

/**
 * A provider question asking for a secret, in a checkout, folder or text thread.
 * Its answer is typed only into the thread's masked field, which sends it in
 * the command and never records it, so a list never answers it.
 */
export type SecretQuestionPendingRequest = Extract<
  ThreadPendingRequest,
  { readonly mode: ThreadRoute; readonly kind: "question" }
> & { readonly secret: true };

export function isSecretQuestionPendingRequest(
  request: ThreadPendingRequest,
): request is SecretQuestionPendingRequest {
  return request.kind === "question" && "secret" in request && request.secret === true;
}

/**
 * A row that finds a request and leaves the answer to the thread: a waiting
 * subagent, the agent's own approval or Work question, or a secret question.
 */
export function isFindOnlyPendingRequest(
  request: ThreadPendingRequest,
): request is
  | ChildPendingRequest
  | LeadApprovalPendingRequest
  | LeadQuestionPendingRequest
  | SecretQuestionPendingRequest {
  return (
    isChildPendingRequest(request) ||
    isLeadApprovalPendingRequest(request) ||
    isLeadQuestionPendingRequest(request) ||
    isSecretQuestionPendingRequest(request)
  );
}

/**
 * An approval a list may not answer: one that asks to enter or leave Plan, or
 * one whose host does not say it gates a single tool call. Allowing a level
 * change moves the level the thread's later turns run at and, leaving Plan,
 * accepts a plan only the thread's own card shows, so a list opens the thread
 * for it instead of offering Approve and Deny.
 */
export function approvedOnlyInThread(request: ThreadPendingRequest): boolean {
  return request.kind === "approval" && request.approves !== "tool-call";
}

/** What the host writes before a call it names: the tool, and whether the call leaves the sandbox. */
const NAMED_CALL = /^(File change|\S+)(?: outside the sandbox)? · \S/;

/**
 * What the host writes where it left part of a call out: a hidden path, address
 * or secret, a cut, files it did not list, or one name for several files.
 */
const LEFT_OUT = /\[(?:redacted[^\]]*|truncated)\]| and \d+ more$| \(\d+ places\)|…$/;

/**
 * Whether a list may allow this approval: its one line, of at most `characters`,
 * says the whole call. A sentence or an agent's own title does not, since the
 * Code card may then read the call from the turn. Nor does a connector's tool,
 * whose text leaves out what it is called with, a file or folder in Work, which
 * is named without where it is, a call of more than one line, or a line the host left
 * part of the call out of. The list must show that line uncut.
 */
export function approvedInRow(request: ThreadPendingRequest, characters: number): boolean {
  if (request.kind !== "approval" || approvedOnlyInThread(request)) return false;
  const { text } = request;
  const tool = NAMED_CALL.exec(text)?.[1];
  if (tool === undefined) return false;
  const kind = toolKind(tool);
  if (kind === "other" || kind === "mcp") return false;
  const namesPath = kind === "read" || kind === "edit" || kind === "search";
  if (request.mode === THREAD_ROUTE.folder && namesPath) return false;
  return (
    !LEFT_OUT.test(text) && text.length <= characters && text.replace(/\s+/g, " ").trim() === text
  );
}

/**
 * A question or decision in a Project this window has not opened. The host
 * refuses its answer until the window opens the thread, so a list shows it
 * whole, can snooze it, and opens the thread for the answer.
 */
export type ListedPendingRequest = ThreadPendingRequest & { readonly answerInThread?: true };

export function answeredOnlyInThread(request: ListedPendingRequest): boolean {
  return request.answerInThread === true;
}

const ROLE_WORD: Readonly<Record<ChildPendingRequest["child"]["role"], string>> = {
  research: "Research",
  implementation: "Implementation",
  review: "Review",
  custom: "Custom",
};

/**
 * What a waiting subagent said, in the product's word for it: "Research
 * subagent needs your approval" or "Review subagent asked a question".
 */
export function childRequestHeadline(request: ChildPendingRequest): string {
  const subject = `${ROLE_WORD[request.child.role]} agent`;
  return request.kind === "child-approval"
    ? `${subject} needs your approval`
    : `${subject} asked a question`;
}

/** One request's identity across reads: the same waiting question keeps its key. */
export function pendingRequestKey(request: ThreadPendingRequest): string {
  return `${request.mode}:${String(request.threadId)}:${answerHandle(request)}`;
}

/**
 * A decision is named by the turn that asked it, a subagent's request by its
 * run and when it asked, the agent's own approval or question by when it
 * asked, and every other request by its own id.
 */
function answerHandle(request: ThreadPendingRequest): string {
  if (isChildPendingRequest(request)) {
    return `${request.kind}:${String(request.child.runId)}:${request.requestedAt}:${request.text}`;
  }
  if (isLeadApprovalPendingRequest(request) || isLeadQuestionPendingRequest(request)) {
    return `${request.kind}:${request.requestedAt}:${request.text}`;
  }
  if (request.kind === "decision") {
    return request.mode === THREAD_ROUTE.checkout
      ? `decision:${String(request.answer.operationId)}`
      : `decision:${String(request.answer.turnId)}`;
  }
  const { answer } = request;
  return String("approvalId" in answer ? answer.approvalId : answer.requestId);
}

/** One ask's identity across reads. */
export function waitingAskKey(ask: WaitingAsk): string {
  return `ask:${ask.kind}:${ask.askId}`;
}

export function waitingAsksForModes(
  asks: ReadonlyArray<WaitingAsk>,
  modes: ReadonlyArray<ThreadRoute>,
): ReadonlyArray<WaitingAsk> {
  return asks.filter((ask) => modes.includes(ask.mode));
}

/** The two plain answers a list offers for an ask whose row carries all of it. */
export type WaitingAskAnswer = "approve" | "decline";

/**
 * The clients each ask's own card already answers through; a list adds no
 * route. Each is optional: a surface without one offers no answer for that
 * kind and opens the thread instead.
 */
export interface WaitingAskAnswerClients {
  readonly extensionClient?: Pick<ExtensionClient, "decideToolApproval"> | undefined;
  readonly projectClient?: Pick<ProjectClient, "decideMemoryProposal"> | undefined;
}

/** Whether this surface can deliver a plain answer for the ask from where it is listed. */
export function canAnswerWaitingAsk(
  clients: WaitingAskAnswerClients | undefined,
  ask: WaitingAsk,
): boolean {
  if (ask.inPlace !== true || clients === undefined) return false;
  switch (ask.kind) {
    case "tool-approval":
      return clients.extensionClient !== undefined;
    case "memory-proposal":
      return clients.projectClient !== undefined;
    default:
      return false;
  }
}

/**
 * Sends a plain answer through the ask's own decide route, once and never
 * remembered: "always allow" stays on the card in the thread. The host checks
 * who may answer; a refusal comes back as the row's one quiet line.
 */
export async function answerWaitingAsk(
  clients: WaitingAskAnswerClients,
  ask: WaitingAsk,
  answer: WaitingAskAnswer,
): Promise<PendingRequestAnswerResult> {
  if (!canAnswerWaitingAsk(clients, ask)) return NOT_DELIVERED;
  const decision = answer === "approve" ? "approved" : "denied";
  try {
    switch (ask.kind) {
      case "tool-approval": {
        const accepted = await clients.extensionClient?.decideToolApproval({
          approvalId: ask.askId,
          decision,
        });
        return accepted === true ? { status: "answered" } : NOT_DELIVERED;
      }
      case "memory-proposal": {
        const result = await clients.projectClient?.decideMemoryProposal({
          proposalId: decodeProjectMemoryProposalId(ask.askId),
          decision: answer === "approve" ? "confirm" : "decline",
        });
        if (
          result?.kind === "project-memory-proposal-confirmed" ||
          result?.kind === "project-memory-proposal-declined"
        ) {
          return { status: "answered" };
        }
        return result?.kind === "project-memory-proposal-not-applied"
          ? { status: "refused", message: result.message }
          : NOT_DELIVERED;
      }
      default:
        return NOT_DELIVERED;
    }
  } catch {
    return NOT_DELIVERED;
  }
}

/** A start screen speaks for some modes: Work's lists Chat and Work, Code's lists Code. */
export function pendingRequestsForModes(
  requests: ReadonlyArray<ThreadPendingRequest>,
  modes: ReadonlyArray<ThreadRoute>,
): ReadonlyArray<ThreadPendingRequest> {
  return requests.filter((request) => modes.includes(request.mode));
}

/**
 * The options a row can offer as numbered buttons; an approval has none. A
 * decision offers its recommended option first, so it takes the first number
 * and the first place in focus order, then the rest in the agent's order.
 */
export function pendingRequestChoices(request: ThreadPendingRequest): ReadonlyArray<{
  readonly label: string;
  readonly description?: string | undefined;
  readonly detail?: string | undefined;
  readonly recommended?: boolean;
}> {
  if (answeredOnlyInThread(request)) return [];
  if (request.kind === "question") {
    if (
      isSecretQuestionPendingRequest(request) ||
      ("questionnaire" in request && request.questionnaire !== undefined)
    )
      return [];
    return request.options;
  }
  if (request.kind === "decision") {
    return [
      ...request.options.filter((option) => option.recommended),
      ...request.options.filter((option) => !option.recommended),
    ];
  }
  return [];
}

/**
 * Answer through the mode's existing command with the handle the host listed.
 * A decision's answer is sent as the thread's ordinary next turn through the
 * mode's own send command, exactly as the composer would send those words; it
 * asks the host to do nothing else. A refusal is a value, never a throw: the
 * card shows one quiet line and re-reads.
 */
export async function answerPendingRequest(
  clients: PendingRequestAnswerClients,
  request: ThreadPendingRequest,
  response: PendingRequestResponse,
): Promise<PendingRequestAnswerResult> {
  try {
    if (
      isFindOnlyPendingRequest(request) ||
      approvedOnlyInThread(request) ||
      answeredOnlyInThread(request)
    )
      return NOT_DELIVERED;
    if (request.kind === "decision") {
      const words = decisionPrompt(request, response);
      if (words === undefined) return NOT_DELIVERED;
      const attention = clients.pendingRequestClient;
      const key = request.deferralKey;
      if (response.kind === "custom" && !canSendCustomDecision(request, attention)) return NOT_SENT;
      if (request.historical && (key === undefined || attention?.listDecisions === undefined))
        return NOT_SENT;
      if (key !== undefined && attention?.listDecisions !== undefined) {
        // A current card can become historical in another window. Never send
        // its bare answer as a reply to a newer choice.
        const live = await attention.listDecisions(request.threadId);
        if (
          !live.requests.some(
            (row) =>
              row.kind === "decision" &&
              row.threadId === request.threadId &&
              row.deferralKey === key &&
              row.historical === request.historical &&
              (row.deferredUntil === undefined || row.deferredUntil === request.deferredUntil),
          )
        )
          return NOT_SENT;
      }
      // Replay treats a leading “Regarding” paragraph as a reference to an
      // earlier card. Scope pasted references to the card being answered.
      const contextual =
        request.historical || (response.kind === "custom" && words.startsWith("Regarding “"));
      const prompt = contextual ? "Regarding “" + request.text + "”\n\n" + words : words;
      const sent = async (): Promise<PendingRequestAnswerResult> => {
        let resolved = false;
        if (key !== undefined && attention?.resolveDecision !== undefined) {
          try {
            resolved = await attention.resolveDecision({
              threadId: request.threadId,
              key,
              outcome: "answered",
            });
          } catch {
            // The turn has already started. Never invite a duplicate send.
          }
        }
        return response.kind === "custom" && !resolved
          ? { status: "answered", resolutionPending: true }
          : { status: "answered" };
      };
      if (request.mode === THREAD_ROUTE.checkout) {
        const started = await clients.checkoutThreadClient.executeOperation({
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
          threadId: request.answer.threadId,
          checkoutId: request.answer.checkoutId,
          sessionId: decodeProviderSessionId(globalThis.crypto.randomUUID()),
          prompt: await clients.checkoutThreadClient.putEvidence(request.answer.threadId, prompt),
        });
        if (started.kind === "provider-turn-state" && started.state === "running") {
          return sent();
        }
        const refusal =
          started.kind === "operation-failed"
            ? started.failure.message
            : started.kind === "provider-turn-state"
              ? started.failure?.message
              : undefined;
        return refusal === undefined ? NOT_SENT : { status: "refused", message: refusal };
      }
      const started = await clients.folderTurnClient.startFirstTurn({
        kind: THREAD_COMMAND.folder.startTurn,
        requestId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
        threadId: request.answer.threadId,
        turnId: decodeFolderTurnId(globalThis.crypto.randomUUID()),
        prompt,
        authority: request.answer.authority,
      });
      return started.kind === "accepted" ? sent() : NOT_SENT;
    }
    if (request.kind === "approval") {
      if (response.kind !== "approve" && response.kind !== "deny") return NOT_DELIVERED;
      const approved = response.kind === "approve";
      if (request.mode === THREAD_ROUTE.folder) {
        await clients.workRequestClient.execute({
          kind: "resolve-work-request",
          requestId: request.answer.requestId,
          expectedVersion: request.answer.expectedVersion,
          resolution: { kind: "approval", approved },
        });
        return { status: "answered" };
      }
      if (request.mode === THREAD_ROUTE.checkout) {
        const result = await clients.checkoutThreadClient.executeOperation({
          kind: "answer-provider-approval",
          operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
          threadId: request.answer.threadId,
          checkoutId: request.answer.checkoutId,
          approvalId: request.answer.approvalId,
          decision: approved ? "approved" : "denied",
        });
        return providerAnswerOutcome(result);
      }
      return NOT_DELIVERED;
    }
    if (response.kind !== "choice") return NOT_DELIVERED;
    if (request.mode === THREAD_ROUTE.folder) {
      await clients.workRequestClient.execute({
        kind: "resolve-work-request",
        requestId: request.answer.requestId,
        expectedVersion: request.answer.expectedVersion,
        resolution: { kind: "user-input", answer: response.label },
      });
      return { status: "answered" };
    }
    if (request.mode === THREAD_ROUTE.checkout) {
      const result = await clients.checkoutThreadClient.executeOperation({
        kind: "answer-provider-input",
        operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
        threadId: request.answer.threadId,
        checkoutId: request.answer.checkoutId,
        requestId: request.answer.requestId,
        response: await clients.checkoutThreadClient.putEvidence(
          request.answer.threadId,
          response.label,
        ),
      });
      return providerAnswerOutcome(result);
    }
    await clients.folderlessThreadClient.execute({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: request.answer.threadId,
      expectedVersion: request.answer.expectedVersion,
      turnId: request.answer.turnId,
      attemptId: request.answer.attemptId,
      requestId: request.answer.requestId,
      answer: response.label,
    });
    return { status: "answered" };
  } catch {
    return request.kind === "decision" ? NOT_SENT : NOT_DELIVERED;
  }
}
