import { THREAD_READ_KEYS } from "../threads/threadPreferenceMigration";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadReadSync } from "../threads/threadReadSync";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CheckoutThreadBootstrap,
  CodeCheckoutIdentity,
  CheckoutThreadCommand,
  CheckoutThreadCommandResult,
  CheckoutThreadEventFrame,
  CheckoutThreadFailure,
  CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import {
  type ApprovalAnswerOffers,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  type CheckoutConversationStep,
  type CheckoutConversationTurn,
  type CheckoutTurnReviewPreview,
  type CheckoutConversationTurnHandoff,
  type CheckoutConversationTurnUsage,
  type CheckoutConversationUsageTotals,
  type CodeForkMergeBack,
  type CodeEvidenceContentId,
  type CodeOperationEvent,
  type CodeOperationId,
  type CodeOperationResult,
  type CheckoutAttachmentReference,
  type CodeApprovalId,
  type CodeCheckpoint,
  type CheckoutTurnChangedFiles,
  type ProviderContextBreakdown,
  type ProviderExecutionPolicy,
  type Questionnaire,
  type StrictKeptProtections,
  type TurnLoopNotice,
  type TurnStallNotice,
  type UtcTimestamp,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import { foldCheckoutTurnUsage } from "@octant/domain";
import { stoppedByPerson } from "@octant/domain/turn-outcome-words";
import { appendReasoning, applyActivityEvent } from "./transcriptActivity";
import { EMPTY_TURN_ACTIVITY, type TurnActivity } from "../transcript/turnActivity";
import { toolKind, type ToolKind } from "@octant/domain/tool-kinds";
import { samePollingData } from "../polling/samePollingData";
import { createReadCursorStore, type ReadCursorStore } from "../threads/readCursorStore";

export type CodeProviderRequest =
  | {
      readonly kind: "approval";
      readonly approvalId: CodeApprovalId;
      readonly summary: string;
      /**
       * The agent asks to change the thread's level: the level it would move
       * to, and the plan it asks the person to approve, once read.
       */
      readonly levelChange?: {
        readonly to: ProviderExecutionPolicy;
        readonly plan?: string;
        readonly planContentId?: CodeEvidenceContentId;
      };
      /** The ask may also be answered with "Remember for this Project". */
      readonly canRememberForProject?: true;
      /** What else the ask can be answered with: a decline reason, a session answer. */
      readonly answers?: ApprovalAnswerOffers;
      /** The call this ask gates, when the runtime named one; its row holds the call's line. */
      readonly toolCallId?: string;
    }
  | {
      readonly kind: "input";
      readonly requestId: string;
      readonly prompt: string;
      readonly options: ReadonlyArray<string>;
      /**
       * The whole set, when the agent asked several things at once; one card
       * answers it with one JSON response.
       */
      readonly questionnaire?: Questionnaire;
      /** The provider asks for a secret: answered masked, never put as evidence. */
      readonly secret?: true;
    };

export interface CheckoutConversationMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  /**
   * The prompt's evidence could not be read, so `text` is a stand-in sentence,
   * not what the person sent: nothing may send it again as a prompt.
   */
  readonly promptUnavailable?: true;
  /** The reply had more parts than the host kept, so `text` ends where they were cut. */
  readonly assistantTruncated?: true;
  readonly operationId?: CodeOperationId;
  readonly sourceThreadId?: ThreadId;
  readonly checkoutId?: CheckoutConversationTurn["checkoutId"];
  readonly reviewFindingReferences?: CheckoutConversationTurn["reviewFindingReferences"];
  /** The threads this message mentioned, as the turn's start event recorded them. */
  readonly threadMentionIds?: CheckoutConversationTurn["threadMentionIds"];
  readonly trackerMentions?: CheckoutConversationTurn["trackerMentions"];
  readonly providerInstanceId?: ProviderInstanceId;
  readonly modelId?: ProviderModelId;
  readonly status?: "waiting" | "completed" | "interrupted" | "failed" | "incomplete";
  /** On a reply: the person ended its turn with Stop, whatever it had said by then. */
  readonly stoppedByPerson?: true;
  /** On a reply that said something before its turn failed: why the turn ended. */
  readonly failureReason?: string;
  readonly startedAt?: string;
  /**
   * When this message happened, as the journal recorded its turn: the turn's
   * start for the prompt, its last update for the reply. Absent on a message
   * still being composed locally, which has not been journaled yet.
   */
  readonly at?: string;
  /** Images this message carried, as the turn's start event recorded them. */
  readonly attachments?: ReadonlyArray<CheckoutAttachmentReference>;
  /** The images a Sees images model described for this message, and which model. */
  readonly describedImages?: CheckoutConversationTurn["describedImages"];
  /**
   * The checkout as it stood before this turn ran. Present on a user message
   * whose turn the host managed to checkpoint, and what the transcript's
   * restore control acts on.
   */
  readonly checkpoint?: CodeCheckpoint;
  /**
   * The posture this turn ran under, as the host recorded it. Absent on a
   * message whose turn was journaled before the host started recording it.
   */
  readonly executionPolicy?: ProviderExecutionPolicy;
  /**
   * Set only on a turn the host journaled as a report delivery, so the
   * transcript attributes the message to the report rather than the person.
   */
  readonly delivery?: CheckoutConversationTurn["delivery"];
  /** On a prompt: who sent it, when the host's record says it was not the person. */
  readonly sender?: CheckoutConversationTurn["sender"];
  /**
   * What changed in the checkout while this turn ran. Present on an assistant
   * message whose turn the host observed; absent means "not observed", which
   * is not the same as "nothing changed".
   */
  readonly changedFiles?: CheckoutTurnChangedFiles;
  readonly reviewPreview?: CheckoutTurnReviewPreview;
  /**
   * The text handoff this reply's turn started its new provider session
   * with, as the host journaled it. Present only on the reply of a turn that
   * moved the thread to another provider.
   */
  readonly handoff?: CheckoutConversationTurnHandoff;
  /** What Strict kept for the launch this reply's turn ran on, as the host journaled it. */
  readonly strictKept?: StrictKeptProtections;
  /** Repeated identical tool call notice or Strict stop recorded on this turn. */
  readonly loopNotice?: TurnLoopNotice;
  /** Silent-turn notice recorded outside Strict when the stalled-turn limit elapsed. */
  readonly stallNotice?: TurnStallNotice;
  /**
   * Forks of this thread whose conversation this reply's turn carried because
   * a person merged it back, as the host journaled them.
   */
  readonly forkMergeBacks?: ReadonlyArray<CodeForkMergeBack>;
  /** On a reply: finished subagents' results the host steered into its turn while it ran. */
  readonly steeredResults?: CheckoutConversationTurn["steeredResults"];
  readonly steeredQuestions?: CheckoutConversationTurn["steeredQuestions"];
  /** On a reply: the person's messages the runtime took into its turn while it ran. */
  readonly steeredMessages?: CheckoutConversationTurn["steeredMessages"];
}

/**
 * Whether a reply that ran in a session of its own follows `messageId`, the
 * message that was newest when the host said the conversation was rewound
 * after its latest session. Until one does, the rewind still stands: a turn
 * that stopped before its session started left the old session holding the
 * removed turns, and a mark dropped at the first message sent promised a
 * copied session the host then did not make. A completed reply ran in a
 * session, and a handoff is journaled only once its new session is ready.
 */
export function sessionStartedAfter(
  conversation: ReadonlyArray<
    Pick<CheckoutConversationMessage, "id" | "role" | "status" | "handoff">
  >,
  messageId: string,
): boolean {
  const marked =
    messageId === "" ? -1 : conversation.findIndex((message) => message.id === messageId);
  // Only a read replaces the conversation, and that read sets the mark again.
  if (messageId !== "" && marked === -1) return false;
  return conversation
    .slice(marked + 1)
    .some(
      (message) =>
        message.role === "assistant" &&
        (message.status === "completed" || message.handoff !== undefined),
    );
}

/** The part of a journaled handoff the transcript shows; the text itself stays on the host. */
function handoffSummary(
  event: Extract<CodeOperationEvent, { readonly kind: "context-handoff-attached" }>,
): CheckoutConversationTurnHandoff {
  switch (event.reason) {
    case "provider-switch":
    case "rewind":
      return {
        reason: event.reason,
        previousProviderInstanceId: event.previousProviderInstanceId,
        previousModelId: event.previousModelId,
        messages: event.messages,
        omissions: event.omissions,
        externalContentIngested: event.externalContentIngested,
        ...(event.inputReceipt === undefined ? {} : { inputReceipt: event.inputReceipt }),
        ...(event.inherited === undefined ? {} : { inherited: event.inherited }),
        ...(event.accountMoveTextCause === undefined
          ? {}
          : { accountMoveTextCause: event.accountMoveTextCause }),
      };
    case "fork":
      return {
        reason: event.reason,
        forkedFrom: event.forkedFrom,
        messages: event.messages,
        omissions: event.omissions,
        externalContentIngested: event.externalContentIngested,
        ...(event.inputReceipt === undefined ? {} : { inputReceipt: event.inputReceipt }),
      };
    case "fork-native-session":
      return { reason: event.reason, forkedFrom: event.forkedFrom };
    case "rewind-native-session":
      return {
        reason: event.reason,
        previousSessionId: event.previousSessionId,
        throughOperationId: event.throughOperationId,
      };
    case "account-move-native-session":
      return {
        reason: event.reason,
        previousProviderInstanceId: event.previousProviderInstanceId,
        previousModelId: event.previousModelId,
        previousSessionId: event.previousSessionId,
      };
  }
}

/** The part of a journaled merge delivery the transcript shows. */
function forkMergeBackSummary(
  event: Extract<CodeOperationEvent, { readonly kind: "fork-context-delivered" }>,
): CodeForkMergeBack {
  const { kind: _kind, mergeOperationId: _merge, ...mergeBack } = event;
  return mergeBack;
}

function providerRequestFromEvent(event: CodeOperationEvent): CodeProviderRequest | undefined {
  if (event.kind === "approval-requested") {
    return {
      kind: "approval",
      approvalId: event.approvalId,
      summary: event.summary,
      ...(event.levelChange === undefined
        ? {}
        : {
            levelChange: {
              to: event.levelChange.to,
              ...(event.levelChange.plan === undefined
                ? {}
                : { planContentId: event.levelChange.plan.contentId }),
            },
          }),
      ...(event.canRememberForProject === true ? { canRememberForProject: true } : {}),
      ...(event.answers === undefined ? {} : { answers: event.answers }),
      ...(event.toolCallId === undefined ? {} : { toolCallId: String(event.toolCallId) }),
    };
  }
  // Octant's own harness questionnaire follows the session read, so answers
  // from another window withdraw the card here too; a provider's questions,
  // a whole set included, keep this event path.
  if (
    event.kind === "input-requested" &&
    !(event.harness === true && event.questionnaire !== undefined)
  ) {
    return {
      kind: "input",
      requestId: event.requestId,
      prompt: event.prompt,
      options: event.options,
      ...(event.questionnaire === undefined ? {} : { questionnaire: event.questionnaire }),
      ...(event.secret === true ? { secret: true } : {}),
    };
  }
  return undefined;
}

/** Whether the host looked at the first checkout after it looked at the second. */
function observedLater(first: CodeCheckoutIdentity, second: CodeCheckoutIdentity): boolean {
  return Date.parse(first.observedAt) > Date.parse(second.observedAt);
}

/**
 * The open thread as a read of the list has it, unless the view has a later
 * version. The view is read again as its thread changes and the list is not, so
 * a list asked for before a change can answer after the view shows it.
 */
export function listedOpenThread(
  current: CheckoutThreadView,
  threads: CheckoutThreadBootstrap["threads"],
): CheckoutThreadView["thread"] | undefined {
  return threads.find(
    (candidate) =>
      String(candidate.id) === String(current.thread.id) &&
      Number(candidate.version) >= Number(current.thread.version),
  );
}

/**
 * The open view and a read of the list, where either can be the newer one: the
 * later version of the thread stands. A restart leaves a checkout Waiting until
 * the host sees it again, so the later observation of the checkout does too.
 */
export function refreshActiveThreadView(
  current: CheckoutThreadView | undefined,
  next: CheckoutThreadBootstrap,
): CheckoutThreadView | undefined {
  if (current === undefined) return current;
  const listed = next.checkouts.find(
    (candidate) => String(candidate.id) === String(current.checkout.id),
  );
  const checkout =
    listed === undefined || observedLater(current.checkout, listed) ? undefined : listed;
  const refreshedThread = listedOpenThread(current, next.threads);
  if (checkout === undefined && refreshedThread === undefined) return current;
  if (
    (checkout === undefined || samePollingData(checkout, current.checkout)) &&
    (refreshedThread === undefined || samePollingData(refreshedThread, current.thread))
  ) {
    return current;
  }
  return {
    ...current,
    ...(checkout === undefined ? {} : { checkout }),
    ...(refreshedThread === undefined ? {} : { thread: refreshedThread }),
  };
}

/**
 * Read positions use the host's sequence. A provider turn is journaled on a
 * separate aggregate and can advance without changing the thread version.
 */
export type CheckoutThreadReadCursorStore = ReadCursorStore<
  ThreadId | `project-reports:${ThreadId}`
>;

export function createCheckoutThreadReadCursorStore(
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined,
  readSync?: ThreadReadSync,
): CheckoutThreadReadCursorStore {
  return createReadCursorStore<ThreadId | `project-reports:${ThreadId}`>({
    ...THREAD_READ_KEYS.checkout,
    ...(storage === undefined ? {} : { storage }),
    ...(readSync === undefined ? {} : { sync: readSync.forMode(THREAD_ROUTE.checkout) }),
  });
}

/**
 * What a checkout thread has consumed, and the provider usage windows it last
 * heard about. Every figure comes from the provider: a provider that reports
 * no cost leaves `costUsd` absent rather than showing a derived number.
 */
export interface CodeCacheCoverage {
  /** Coverage is over turns with usage reports, not all conversation turns. */
  readonly reportedTurns: number;
  readonly read: { readonly measuredTurns: number; readonly measuredTokens: number };
  readonly write: { readonly measuredTurns: number; readonly measuredTokens: number };
}

/** What one turn reported, as its own total. */
export type CheckoutTurnUsage = CheckoutConversationTurnUsage;

/**
 * Add up what each turn reported, onto what the turns before them reported.
 *
 * The thread's figure is the sum over turns, never the sum over reports: a
 * provider may report a turn's usage repeatedly as it runs, and each report is
 * that turn's total so far, not an amount to add to the one before it. Keeping
 * a figure per turn is what makes the live number agree with the one the
 * journal projects when the thread is reopened. `earlier` is the host's fold
 * of every turn older than the loaded ones, so a thread opened on its newest
 * turns still totals all of them; the fold is the host's own function.
 */
export function totalTurnUsage(
  byOperation: ReadonlyMap<string, CheckoutTurnUsage>,
  earlier?: CheckoutConversationUsageTotals,
): {
  readonly cacheCoverage?: CodeCacheCoverage;
  readonly inputTokens?: number;
  readonly cacheReadInputTokens?: number;
  readonly cacheWriteInputTokens?: number;
  readonly outputTokens?: number;
  readonly costUsd?: number;
  readonly contextWindow?: number;
  readonly contextTokens?: number;
  readonly autoCompactThreshold?: number;
  readonly contextBreakdown?: ProviderContextBreakdown;
} {
  const totals = foldCheckoutTurnUsage(earlier, byOperation.values());
  if (totals === undefined) return {};
  // A cache figure is shown only when every reporting turn measured it; the
  // coverage says how many did.
  const everyTurn = (measured: CheckoutConversationUsageTotals["cacheRead"]) =>
    measured.measuredTurns > 0 && measured.measuredTurns === totals.reportedTurns;
  return {
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    ...(totals.costUsd === undefined ? {} : { costUsd: totals.costUsd }),
    ...(everyTurn(totals.cacheRead)
      ? { cacheReadInputTokens: totals.cacheRead.measuredTokens }
      : {}),
    ...(everyTurn(totals.cacheWrite)
      ? { cacheWriteInputTokens: totals.cacheWrite.measuredTokens }
      : {}),
    cacheCoverage: {
      reportedTurns: totals.reportedTurns,
      read: { ...totals.cacheRead },
      write: { ...totals.cacheWrite },
    },
    ...(totals.contextWindow === undefined ? {} : { contextWindow: totals.contextWindow }),
    ...(totals.contextTokens === undefined ? {} : { contextTokens: totals.contextTokens }),
    ...(totals.autoCompactThreshold === undefined
      ? {}
      : { autoCompactThreshold: totals.autoCompactThreshold }),
    ...(totals.contextBreakdown === undefined ? {} : { contextBreakdown: totals.contextBreakdown }),
  };
}

export function conversationFallback(
  status: "waiting" | "completed" | "interrupted" | "failed" | "incomplete",
): string {
  switch (status) {
    case "waiting":
      return "The provider turn is waiting for input or recovery.";
    case "interrupted":
      return "The provider turn was interrupted.";
    case "failed":
      return "The provider turn failed.";
    // No words yet: the turn's own line says that it works or what it waits for.
    case "incomplete":
      return "";
    case "completed":
      return "The provider turn finished without a visible reply.";
  }
}

/** Whether a refused bootstrap describes a host that may simply not be up yet. */
export function worthAskingAgain(error: unknown): boolean {
  const category = checkoutThreadFailure(error).category;
  return category === "disconnected" || category === "unavailable";
}

export function checkoutThreadFailure(
  error: unknown,
): Pick<CheckoutThreadFailure, "category" | "message" | "threadIds"> {
  if (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    typeof error.category === "string" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return {
      category: error.category as CheckoutThreadFailure["category"],
      message: error.message,
      ...("threadIds" in error && Array.isArray(error.threadIds)
        ? { threadIds: error.threadIds as CheckoutThreadFailure["threadIds"] }
        : {}),
    };
  }
  return { category: "disconnected", message: "The thread service is unavailable." };
}

/** Whether the host took an answer to a provider's approval or question. */
export type ProviderAnswerOutcome =
  | { readonly status: "answered" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Reads the result of `answer-provider-approval` or `answer-provider-input`.
 * The runtime refuses some answers as a turn state rather than as
 * `operation-failed`: `failed` when the turn cannot take the answer (Plan
 * posture, permission persistence changed since it asked, no provider
 * connection), and `interrupted` with the host's reason when the turn that
 * asked has ended (its session died with a restart, or it was already
 * stopped). Neither leaves a turn waiting on this answer, so a surface that
 * called it answered would hold a busy row for a request the provider will
 * never act on. A turn still running or waiting refuses with its reason too
 * (a harness question already settled, an invalid set, a secret mismatch);
 * an answer the turn took carries no failure. A bare `interrupted` is the
 * third denial in one turn: the provider received that Deny and the host
 * stopped the turn, so it is answered.
 */
export function providerAnswerOutcome(result: CodeOperationResult): ProviderAnswerOutcome {
  if (result.kind === "operation-failed") {
    return { status: "refused", message: result.failure.message };
  }
  if (result.kind !== "provider-turn-state") return { status: "answered" };
  if (result.failure !== undefined) return { status: "refused", message: result.failure.message };
  return result.state === "failed"
    ? {
        status: "refused",
        message: "The answer was not delivered. The turn changed since it asked.",
      }
    : { status: "answered" };
}

export function replaceById<T extends { readonly id: unknown }>(
  items: ReadonlyArray<T>,
  value: T,
): T[] {
  const index = items.findIndex((candidate) => candidate.id === value.id);
  if (index === -1) return [...items, value];
  return items.map((candidate, candidateIndex) => (candidateIndex === index ? value : candidate));
}

export function applyEvent(
  current: CheckoutThreadBootstrap | undefined,
  frame: CheckoutThreadEventFrame,
) {
  return current === undefined ? current : applyResult(current, frame.event);
}

export function applyResult(
  current: CheckoutThreadBootstrap | undefined,
  result: CheckoutThreadCommandResult,
  command?: CheckoutThreadCommand,
): CheckoutThreadBootstrap | undefined {
  if (current === undefined) return current;
  switch (result.kind) {
    case "checkout-prepared":
      return { ...current, checkouts: replaceById(current.checkouts, result.checkout) };
    case "settings-updated":
      return { ...current, settings: result.settings };
    case "project-conversation-opened":
      return {
        ...current,
        threads: replaceById(current.threads, result.thread),
        projectConversationIds: [
          ...new Set([...(current.projectConversationIds ?? []), result.thread.id]),
        ],
      };
    case "thread-created":
    case "thread-updated": {
      const { thread } = result;
      const previous = current.threads.find((item) => item.id === thread.id);
      if (previous && previous.version > thread.version) return current;
      const generation = thread.snooze?.checkWaitGeneration;
      // The command can return before the next navigation snapshot. Join
      // only the wait that still belongs to this exact snooze.
      if (
        !current.runtime?.length ||
        (generation === undefined && !previous?.snooze?.checkWaitGeneration)
      )
        return { ...current, threads: replaceById(current.threads, thread) };
      const runtime = current.runtime.map((entry) => {
        if (entry.threadId !== thread.id) return entry;
        if (
          generation !== undefined &&
          command?.kind === THREAD_COMMAND.checkout.snoozeUntilChecks &&
          command.threadId === thread.id
        ) {
          return {
            ...entry,
            checkWait: { generation, target: command.target, outcome: "waiting" as const },
          };
        }
        if (entry.checkWait === undefined || entry.checkWait.generation === generation)
          return entry;
        const { checkWait: _old, ...rest } = entry;
        return rest;
      });
      return { ...current, runtime, threads: replaceById(current.threads, thread) };
    }
    case "threads-directed":
      return result.threads.reduce<CheckoutThreadBootstrap>((next, thread) => {
        const previous = next.threads.find((item) => item.id === thread.id);
        return previous !== undefined && previous.version > thread.version
          ? next
          : { ...next, threads: replaceById(next.threads, thread) };
      }, current);
    case "thread-lifecycle-changed":
      return {
        ...current,
        threads: current.threads.map((thread) =>
          thread.id === result.threadId
            ? { ...thread, lifecycle: result.lifecycle, version: result.version }
            : thread,
        ),
      };
    case "worktree-source-previewed":
    case "worktree-remote-facts-retrieved":
    case "worktree-refs-listed":
    case "fork-context-merge":
      return current;
    case "thread-moved-to-worktree":
      return result.outcome.status === "refused"
        ? current
        : {
            ...current,
            threads: replaceById(current.threads, result.outcome.thread),
            checkouts: replaceById(current.checkouts, result.outcome.checkout),
          };
    case "thread-checkout-rebind":
      return result.outcome.status === "refused"
        ? current
        : {
            ...current,
            threads: replaceById(current.threads, result.outcome.thread),
            checkouts: replaceById(current.checkouts, result.outcome.checkout),
          };
    case "managed-thread-created":
      return {
        ...current,
        threads: replaceById(current.threads, result.thread),
        checkouts: replaceById(current.checkouts, result.checkout),
      };
    default:
      // A result this reducer does not name says nothing about bootstrap
      // state, so it leaves it alone. Falling out of the switch returned
      // `undefined` instead, which erased everything Code had loaded — while
      // `status` stayed "ready", so the renderer reported a healthy Code
      // surface that then refused every thread. A host one version ahead can
      // answer with a kind this renderer has never heard of, so the safe
      // answer has to be the runtime one, not an exhaustiveness assertion.
      return current;
  }
}

/**
 * The open view of a thread whose controller reads the window's list rather
 * than its own. A row's or the palette's Archive and Restore answer the
 * window's controller, never this one, so the list it shares is where this
 * view learns of them, and of a checkout the host found again after a restart.
 * Only what is newer is laid on: this view's own command answers, such as a
 * model change, run ahead of the list until its next read.
 */
export function withNewerListedThread(
  current: CheckoutThreadView | undefined,
  next: CheckoutThreadBootstrap,
): CheckoutThreadView | undefined {
  if (current === undefined) return current;
  const thread = next.threads.find(
    (candidate) =>
      String(candidate.id) === String(current.thread.id) &&
      Number(candidate.version) > Number(current.thread.version),
  );
  const checkout = next.checkouts.find(
    (candidate) =>
      String(candidate.id) === String(current.checkout.id) &&
      observedLater(candidate, current.checkout),
  );
  if (thread === undefined && checkout === undefined) return current;
  return {
    ...current,
    ...(thread === undefined ? {} : { thread }),
    ...(checkout === undefined ? {} : { checkout }),
  };
}

/**
 * The open thread view after a command result that rewrote its thread record.
 * A model or reasoning change no longer re-opens the thread, so the record the
 * host returned is laid onto the view in place.
 */
export function withUpdatedThread(
  current: CheckoutThreadView | undefined,
  result: CheckoutThreadCommandResult,
): CheckoutThreadView | undefined {
  if (current === undefined) return current;
  // Archive and Restore answer with the lifecycle alone; the open thread
  // follows it, so its view says it is archived and Restore sends its version.
  if (result.kind === "thread-lifecycle-changed") {
    if (String(result.threadId) !== String(current.thread.id)) return current;
    return {
      ...current,
      thread: { ...current.thread, lifecycle: result.lifecycle, version: result.version },
    };
  }
  if (result.kind === "threads-directed") {
    const thread = result.threads.find((item) => String(item.id) === String(current.thread.id));
    return thread === undefined ? current : { ...current, thread };
  }
  if (result.kind !== "thread-updated") return current;
  if (String(result.thread.id) !== String(current.thread.id)) return current;
  return { ...current, thread: result.thread };
}

/**
 * Whether a command's result must re-open the active thread. A model,
 * reasoning, or document-delivery change only rewrites the thread record, which the command result
 * already carries; re-opening it cleared and re-read the whole conversation,
 * so every reasoning click flashed the transcript behind the picker.
 */
export function commandReloadsThread(command: CheckoutThreadCommand, threadId: ThreadId): boolean {
  return (
    "threadId" in command &&
    command.threadId === threadId &&
    command.kind !== THREAD_COMMAND.checkout.previewCoordinatorChange &&
    command.kind !== THREAD_COMMAND.checkout.previewDirection &&
    command.kind !== THREAD_COMMAND.checkout.directThreads &&
    command.kind !== THREAD_COMMAND.checkout.handBack &&
    command.kind !== THREAD_COMMAND.checkout.changeProvider &&
    command.kind !== THREAD_COMMAND.checkout.changeDocumentDelivery
  );
}

/**
 * Where a streamed frame falls against the sequence the last thread read
 * left. A burst can leave the read ahead of the next buffered frame — the
 * read that answered frame N already returns sequence N+1 — so a frame at or
 * behind the cursor still lands on bootstrap but owes no read of its own.
 * Ahead of cursor + 1, or another thread's frame, is a real gap and the
 * stream must rebase on a snapshot.
 */
export function framePosition(
  frame: CheckoutThreadEventFrame,
  threadId: ThreadId,
  cursor: number,
): "gap" | "covered" | "next" {
  if (frame.threadId !== threadId || Number(frame.sequence) > cursor + 1) return "gap";
  return Number(frame.sequence) === cursor + 1 ? "next" : "covered";
}

export function isActive(
  request: number,
  generation: { readonly current: number },
  mounted: { readonly current: boolean },
): boolean {
  return mounted.current && request === generation.current;
}

async function readOperationText(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  operationId: CodeOperationId,
  contentId: CodeEvidenceContentId,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const bytes = await client.operationContent(threadId, operationId, contentId, signal);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

async function projectConversationTurns(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  turns: ReadonlyArray<CheckoutConversationTurn>,
  evidence: ReadonlyMap<string, string> | undefined,
  signal: AbortSignal,
): Promise<{
  readonly messages: ReadonlyArray<CheckoutConversationMessage>;
  readonly activity: ReadonlyMap<string, TurnActivity>;
}> {
  const messages: CheckoutConversationMessage[] = [];
  const activity = new Map<string, TurnActivity>();
  for (const turn of turns) {
    if (signal.aborted) throw new DOMException("The request was aborted.", "AbortError");
    const prompt = await readConversationText(
      client,
      threadId,
      turn.operationId,
      turn.prompt.contentId,
      evidence,
      signal,
    );
    messages.push({
      id: `${turn.operationId}:user`,
      role: "user",
      text: prompt ?? "Conversation prompt evidence is unavailable.",
      ...(prompt === undefined ? { promptUnavailable: true as const } : {}),
      operationId: turn.operationId,
      ...(turn.checkoutId === undefined ? {} : { checkoutId: turn.checkoutId }),
      ...(turn.reviewFindingReferences === undefined
        ? {}
        : { reviewFindingReferences: turn.reviewFindingReferences }),
      ...(turn.threadMentionIds === undefined ? {} : { threadMentionIds: turn.threadMentionIds }),
      ...(turn.trackerMentions === undefined ? {} : { trackerMentions: turn.trackerMentions }),
      providerInstanceId: turn.providerInstanceId,
      modelId: turn.modelId,
      status: turn.status,
      at: String(turn.startedAt),
      ...(turn.attachments === undefined || turn.attachments.length === 0
        ? {}
        : { attachments: turn.attachments }),
      ...(turn.describedImages === undefined ? {} : { describedImages: turn.describedImages }),
      ...(turn.checkpoint === undefined ? {} : { checkpoint: turn.checkpoint }),
      ...(turn.executionPolicy === undefined ? {} : { executionPolicy: turn.executionPolicy }),
      ...(turn.delivery === undefined ? {} : { delivery: turn.delivery }),
      ...(turn.sender === undefined ? {} : { sender: turn.sender }),
    });
    const parts: string[] = [];
    const stopped = stoppedByPerson({ ...turn, text: turn.failure?.message ?? "" });
    for (const reference of turn.assistant) {
      const part = await readConversationText(
        client,
        threadId,
        turn.operationId,
        reference.contentId,
        evidence,
        signal,
      );
      if (part !== undefined) parts.push(part);
    }
    messages.push({
      id: `${turn.operationId}:assistant`,
      role: "assistant",
      text: parts.join("") || turn.failure?.message || conversationFallback(turn.status),
      operationId: turn.operationId,
      ...(turn.checkoutId === undefined ? {} : { checkoutId: turn.checkoutId }),
      ...(turn.reviewFindingReferences === undefined
        ? {}
        : { reviewFindingReferences: turn.reviewFindingReferences }),
      providerInstanceId: turn.providerInstanceId,
      modelId: turn.modelId,
      status: turn.status,
      ...(stopped ? { stoppedByPerson: true as const } : {}),
      // Without this the half reply stood alone and nothing said why it ended.
      ...(parts.join("") === "" ||
      turn.failure === undefined ||
      stopped ||
      (turn.status !== "failed" && turn.status !== "interrupted")
        ? {}
        : { failureReason: turn.failure.message }),
      ...(turn.assistantTruncated === true ? { assistantTruncated: true as const } : {}),
      startedAt: String(turn.startedAt),
      at: String(turn.updatedAt),
      ...(turn.changedFiles === undefined ? {} : { changedFiles: turn.changedFiles }),
      ...(turn.reviewPreview === undefined ? {} : { reviewPreview: turn.reviewPreview }),
      ...(turn.handoff === undefined ? {} : { handoff: turn.handoff }),
      ...(turn.strictKept === undefined ? {} : { strictKept: turn.strictKept }),
      ...(turn.loopNotice === undefined ? {} : { loopNotice: turn.loopNotice }),
      ...(turn.stallNotice === undefined ? {} : { stallNotice: turn.stallNotice }),
      ...(turn.forkMergeBacks === undefined ? {} : { forkMergeBacks: turn.forkMergeBacks }),
      ...(turn.steeredResults === undefined ? {} : { steeredResults: turn.steeredResults }),
      ...(turn.steeredQuestions === undefined ? {} : { steeredQuestions: turn.steeredQuestions }),
      ...(turn.steeredMessages === undefined ? {} : { steeredMessages: turn.steeredMessages }),
    });
    const steps = turn.steps ?? [];
    if (steps.length === 0 && turn.stepsTruncated !== true && turn.reasoningMs === undefined)
      continue;
    const replayed = await replayConversationSteps(
      client,
      threadId,
      turn.operationId,
      steps,
      EMPTY_TURN_ACTIVITY,
      evidence,
      signal,
    );
    activity.set(String(turn.operationId), {
      ...replayed,
      ...(turn.stepsTruncated === true ? { truncated: true } : {}),
      ...(turn.reasoningMs === undefined ? {} : { reasoningMs: turn.reasoningMs }),
    });
  }
  return { messages, activity };
}

/**
 * Replays recorded steps into a turn's activity the way the live events
 * would have built it, reading a reasoning stretch's text from evidence.
 */
async function replayConversationSteps(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  operationId: CodeOperationId,
  steps: ReadonlyArray<CheckoutConversationStep>,
  from: TurnActivity,
  evidence: ReadonlyMap<string, string> | undefined,
  signal?: AbortSignal,
): Promise<TurnActivity> {
  let replayed = from;
  for (const step of steps) {
    if (step.kind === "tool") {
      // A recorded tool step carries exactly the fields of the event that made it.
      const { replyBytes, ...event } = step;
      replayed = applyActivityEvent(replayed, { ...event, kind: "tool-activity" }, replyBytes);
      continue;
    }
    if (step.kind === "review") {
      replayed = applyActivityEvent(
        replayed,
        { kind: "approval-reviewed", summary: step.summary, decision: step.decision },
        step.replyBytes,
      );
      continue;
    }
    const text = await readConversationText(
      client,
      threadId,
      operationId,
      step.content.contentId,
      evidence,
      signal,
    );
    if (text !== undefined) replayed = appendReasoning(replayed, text);
  }
  return replayed;
}

/**
 * Every step the host kept for a turn whose conversation page carried only
 * the first, read a page at a time. Rejects when the host has no such read or
 * a page fails, so the turn keeps the steps it was opened with.
 */
export async function readAllCheckoutTurnSteps(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  operationId: CodeOperationId,
  base: TurnActivity,
  signal?: AbortSignal,
): Promise<TurnActivity> {
  if (client.turnSteps === undefined) throw new Error("This computer cannot list a turn's steps.");
  const kept: CheckoutConversationStep[] = [];
  let truncated = false;
  for (let after = 0; ;) {
    const page = await client.turnSteps(threadId, operationId, { after, limit: 256 }, signal);
    kept.push(...page.steps);
    truncated = page.truncated;
    if (page.nextCursor === undefined) break;
    after = page.nextCursor;
  }
  // One batched read for the reasoning text, as the conversation page does, not a
  // round trip per stretch: a long turn has hundreds, and a relay adds latency to each.
  const evidence = await readEvidenceBatches(
    client,
    threadId,
    kept.flatMap((step) =>
      step.kind === "reasoning" ? [{ operationId, contentId: step.content.contentId }] : [],
    ),
    signal,
  );
  const replayed = await replayConversationSteps(
    client,
    threadId,
    operationId,
    kept,
    EMPTY_TURN_ACTIVITY,
    evidence,
    signal,
  );
  return {
    ...replayed,
    ...(truncated ? { truncated: true } : {}),
    ...(base.reasoningMs === undefined ? {} : { reasoningMs: base.reasoningMs }),
  };
}

/** The person's messages each running turn took in, by its operation. */
export type CodeSteeredMessages = ReadonlyMap<
  string,
  NonNullable<CheckoutConversationTurn["steeredMessages"]>
>;

/**
 * What `turns` hold beyond what is already held. A turn's steered messages
 * only grow, so the longer list is the newer read and nothing is taken away.
 */
export function holdSteeredMessages(
  held: CodeSteeredMessages,
  turns: ReadonlyArray<CheckoutConversationTurn>,
): CodeSteeredMessages {
  const newer = turns.flatMap(({ operationId, steeredMessages = [] }) =>
    steeredMessages.length > (held.get(String(operationId))?.length ?? 0)
      ? [[String(operationId), steeredMessages] as const]
      : [],
  );
  return newer.length === 0 ? held : new Map([...held, ...newer]);
}

/**
 * A read of the conversation with the rows of the turn this window's own send
 * streams kept as shown. That stream writes its reply row by the id it gave
 * it, so the host's copy of the turn in its place would stop the reply growing
 * and take back the text streamed so far.
 */
export function keepStreamedTurn(
  read: ReadonlyArray<CheckoutConversationMessage>,
  shown: ReadonlyArray<CheckoutConversationMessage>,
  operationId: string | undefined,
): ReadonlyArray<CheckoutConversationMessage> {
  if (operationId === undefined) return read;
  const ofTurn = (message: CheckoutConversationMessage) =>
    message.operationId !== undefined && String(message.operationId) === operationId;
  const live = shown.filter(ofTurn);
  if (live.length === 0) return read;
  const at = read.findIndex(ofTurn);
  const rest = read.filter((message) => !ofTurn(message));
  return at < 0 ? [...rest, ...live] : [...rest.slice(0, at), ...live, ...rest.slice(at)];
}

/** The transcript with the held messages on their replies; nothing else of it changes. */
export function withSteeredMessages(
  conversation: ReadonlyArray<CheckoutConversationMessage>,
  held: CodeSteeredMessages,
): ReadonlyArray<CheckoutConversationMessage> {
  if (held.size === 0) return conversation;
  return conversation.map((message) => {
    const steeredMessages =
      message.role === "assistant" ? held.get(String(message.operationId)) : undefined;
    return steeredMessages !== undefined &&
      steeredMessages.length > (message.steeredMessages?.length ?? 0)
      ? { ...message, steeredMessages }
      : message;
  });
}

async function readConversationEvidence(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  turns: ReadonlyArray<CheckoutConversationTurn>,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, string> | undefined> {
  const unique = new Map<
    string,
    { readonly operationId: CodeOperationId; readonly contentId: CodeEvidenceContentId }
  >();
  for (const turn of turns) {
    const references = [
      turn.prompt,
      ...turn.assistant,
      ...(turn.steps ?? []).flatMap((step) => (step.kind === "reasoning" ? [step.content] : [])),
    ];
    for (const reference of references) {
      const key = `${String(turn.operationId)}:${String(reference.contentId)}`;
      unique.set(key, { operationId: turn.operationId, contentId: reference.contentId });
    }
  }
  return readEvidenceBatches(client, threadId, [...unique.values()], signal);
}

/** The text of each referenced evidence item in bounded batches; nothing when the host has no batch read. */
async function readEvidenceBatches(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  items: ReadonlyArray<{
    readonly operationId: CodeOperationId;
    readonly contentId: CodeEvidenceContentId;
  }>,
  signal: AbortSignal | undefined,
): Promise<ReadonlyMap<string, string> | undefined> {
  const read = client.operationContents;
  if (read === undefined) return undefined;
  let responses: ReadonlyArray<
    Awaited<ReturnType<NonNullable<CheckoutThreadClient["operationContents"]>>>
  >;
  try {
    responses = await Promise.all(
      Array.from({ length: Math.ceil(items.length / MAX_CODE_EVIDENCE_BATCH_ITEMS) }, (_, index) =>
        read(
          {
            threadId,
            items: items.slice(
              index * MAX_CODE_EVIDENCE_BATCH_ITEMS,
              (index + 1) * MAX_CODE_EVIDENCE_BATCH_ITEMS,
            ),
          },
          signal,
        ),
      ),
    );
  } catch (error) {
    if (signal?.aborted === true) throw error;
    // A renderer may reconnect to a host from before the batch endpoint was
    // introduced. Preserve transcript recovery through the existing bounded
    // per-reference reads instead of treating that host as corrupt.
    return undefined;
  }
  const text = new Map<string, string>();
  for (const response of responses) {
    if (String(response.threadId) !== String(threadId)) continue;
    for (const item of response.items) {
      text.set(`${String(item.operationId)}:${String(item.contentId)}`, item.text);
    }
  }
  return text;
}

async function readConversationText(
  client: CheckoutThreadClient,
  threadId: ThreadId,
  operationId: CodeOperationId,
  contentId: CodeEvidenceContentId,
  evidence: ReadonlyMap<string, string> | undefined,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (evidence !== undefined) {
    const text = evidence.get(`${String(operationId)}:${String(contentId)}`);
    if (text !== undefined) return text;
  }
  return readOperationText(client, threadId, operationId, contentId, signal);
}

/**
 * The line of the call an approval gates, read from what that call's start
 * named it to do (a command's line, a file's checkout-relative path), so the
 * card shows what would run without a read of its own. Never the row's
 * summary: that is progress or result text, and a Codex call's reads "Tool is
 * running.". Nothing when the approval names no call, no turn on screen holds
 * it, or its start named nothing: the card then asks without a well rather
 * than guess.
 */
function approvalCallPreview(
  activity: ReadonlyMap<string, TurnActivity>,
  toolCallId: string | undefined,
): string | undefined {
  return approvalCallRow(activity, toolCallId)?.argument;
}

/** What kind of call an approval gates, from the tool its row names; nothing when no row is on screen. */
function approvalCallKind(
  activity: ReadonlyMap<string, TurnActivity>,
  toolCallId: string | undefined,
): ToolKind | undefined {
  const row = approvalCallRow(activity, toolCallId);
  return row === undefined ? undefined : toolKind(row.toolName);
}

function approvalCallRow(
  activity: ReadonlyMap<string, TurnActivity>,
  toolCallId: string | undefined,
) {
  if (toolCallId === undefined) return undefined;
  for (const turn of activity.values()) {
    const row = turn.rows.find(
      (candidate) => candidate.kind === "tool" && candidate.id === toolCallId,
    );
    if (row?.kind === "tool") return row;
  }
  return undefined;
}

export {
  approvalCallKind,
  approvalCallPreview,
  providerRequestFromEvent,
  readOperationText,
  readConversationEvidence,
  readConversationText,
  projectConversationTurns,
};

/** Only shared reply metadata; stream ownership and terminal states stay with their callers. */
export function codeReplyMetadataUpdate(
  event: CodeOperationEvent,
  occurredAt?: UtcTimestamp,
): ((message: CheckoutConversationMessage) => CheckoutConversationMessage) | undefined {
  switch (event.kind) {
    case "turn-loop-noticed":
    case "turn-loop-stopped":
      return (message) => ({
        ...message,
        loopNotice: {
          kind: event.kind,
          toolName: event.toolName,
          count: event.count,
          occurredAt: occurredAt ?? (new Date().toISOString() as UtcTimestamp),
        },
      });
    case "turn-stall-noticed":
      return (message) => ({
        ...message,
        stallNotice: {
          kind: "turn-stall-noticed",
          idleMs: event.idleMs,
          occurredAt: occurredAt ?? (new Date().toISOString() as UtcTimestamp),
        },
      });
    case "conversation-turn-review-preview":
      return (message) => {
        const capture = event.preview.capture ?? message.reviewPreview?.capture;
        return {
          ...message,
          reviewPreview: {
            ...event.preview,
            ...(capture === undefined ? {} : { capture }),
          },
        };
      };
    case "conversation-turn-changed-files":
      return (message) => ({ ...message, changedFiles: event.changedFiles });
    case "context-handoff-attached":
      return (message) => ({ ...message, handoff: handoffSummary(event) });
    case "fork-context-delivered":
      return (message) => {
        const mergeBack = forkMergeBackSummary(event);
        const existing = message.forkMergeBacks ?? [];
        const known = existing.some(
          (candidate) =>
            String(candidate.forkThreadId) === String(mergeBack.forkThreadId) &&
            String(candidate.throughOperationId) === String(mergeBack.throughOperationId),
        );
        return known ? message : { ...message, forkMergeBacks: [...existing, mergeBack] };
      };
    default:
      return undefined;
  }
}
