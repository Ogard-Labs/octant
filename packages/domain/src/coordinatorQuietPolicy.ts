import type {
  FolderTurnState,
  MessageSender,
  ReplyDetailLevel,
  ThreadTaskProgress,
  ThreadToolStep,
} from "@octant/contracts";
import { parseTurnDecision } from "./turnDecisionPolicy";

/**
 * Quiet coordinator presentation rules.
 *
 * Uses the existing Reply detail levels so ordinary threads keep their
 * unchanged presentation while coordinators (both named coordinators and
 * permanent Project conversations) fold routine worker wakes, acknowledgements,
 * repeated progress and successful worker exchanges behind a compact expandable
 * activity summary under quiet levels (`answers` and `failures`).
 */

/** Reply detail levels that fold routine coordinator exchanges in place. */
export function isQuietCoordinatorReplyDetail(level: ReplyDetailLevel): boolean {
  return level === "answers" || level === "failures";
}

/**
 * Whether a message sender carries positive host evidence of a routine
 * background worker exchange (an explicit routine worker state-change wake or
 * worker message) rather than the person, a scheduled self-wake, a mailbox or
 * unclassified wake, or a failure/escalation.
 */
export function isRoutineCoordinatorSender(sender: MessageSender | undefined): boolean {
  if (sender === undefined || sender.confirmedByPerson === true) return false;
  if (sender.kind === "worker") {
    return sender.threadId !== undefined;
  }
  if (sender.kind === "wake") {
    if (sender.worker === undefined) return false;
    const change = sender.worker.change;
    return change === "finished" || change === "settled" || change === "changed-model";
  }
  return false;
}

function baseToolName(toolName: string): string {
  const trimmed = toolName.trim().toLowerCase();
  const segments = trimmed.split(/(?:__|[:/.])/u);
  return segments.at(-1) ?? trimmed;
}

const PLAN_CHANGE_TOOL_NAMES = new Set([
  "octant_propose_plan",
  "propose_plan",
  "enterplanmode",
  "exitplanmode",
  "update_plan",
]);

const CREDENTIAL_TOOL_NAMES = new Set([
  "octant_request_secret",
  "octant_credential",
  "request_secret",
  "request_credential",
]);

const IMAGE_RESULT_TOOL_NAMES = new Set([
  "octant_create_image",
  "create_image",
  "generate_image",
  "image_generation",
]);

/** Whether a tool call name represents a plan or level-change step. */
export function isPlanChangeToolName(toolName: string): boolean {
  return PLAN_CHANGE_TOOL_NAMES.has(baseToolName(toolName));
}

/** Whether a tool call name represents a credential or secret step. */
export function isCredentialToolName(toolName: string): boolean {
  return CREDENTIAL_TOOL_NAMES.has(baseToolName(toolName));
}

/** Whether a tool call name represents an image-generation result step. */
export function isImageResultToolName(toolName: string): boolean {
  return IMAGE_RESULT_TOOL_NAMES.has(baseToolName(toolName));
}

/**
 * Whether any sent-message delivery receipt on a tool step was refused.
 * Multi-recipient sends can succeed overall while refusing one or more
 * recipients; any refusal is a material outcome that must stay visible and alert.
 */
export function hasRefusedSentMessages(
  sentMessages: ReadonlyArray<{ readonly state: string }> | undefined,
): boolean {
  return sentMessages?.some((receipt) => receipt.state === "refused") === true;
}

/**
 * Whether any image job scoped to a thread falls within a turn's span
 * (`[startedAt, nextTurnStartedAt)`), matching transcript image placement.
 */
export function hasImageJobInTurnSpan(
  jobs: ReadonlyArray<{ readonly createdAt: string }> | undefined,
  span: {
    readonly startedAt: string | undefined;
    readonly nextTurnStartedAt?: string | undefined;
  },
): boolean {
  if (jobs === undefined || jobs.length === 0 || span.startedAt === undefined) return false;
  const startMs = Date.parse(span.startedAt);
  if (Number.isNaN(startMs)) return false;
  const nextMs =
    span.nextTurnStartedAt === undefined ? undefined : Date.parse(span.nextTurnStartedAt);
  for (const job of jobs) {
    const jobMs = Date.parse(job.createdAt);
    if (Number.isNaN(jobMs) || jobMs < startMs) continue;
    if (nextMs !== undefined && !Number.isNaN(nextMs) && jobMs >= nextMs) continue;
    return true;
  }
  return false;
}

export interface CoordinatorTurnMaterialOutcome {
  readonly failed?: boolean | undefined;
  readonly hasFailure?: boolean | undefined;
  readonly hasRefusedMessage?: boolean | undefined;
  readonly hasPendingRequest?: boolean | undefined;
  readonly hasSafetyDecision?: boolean | undefined;
  readonly hasCredential?: boolean | undefined;
  readonly hasPlanChange?: boolean | undefined;
  readonly hasDeliverable?: boolean | undefined;
  readonly hasImageResult?: boolean | undefined;
  readonly hasDecision?: boolean | undefined;
  readonly hasEscalation?: boolean | undefined;
  readonly hasPersonReply?: boolean | undefined;
}

export function hasMaterialCoordinatorOutcome(input: CoordinatorTurnMaterialOutcome): boolean {
  return (
    input.failed === true ||
    input.hasFailure === true ||
    input.hasRefusedMessage === true ||
    input.hasPendingRequest === true ||
    input.hasSafetyDecision === true ||
    input.hasCredential === true ||
    input.hasPlanChange === true ||
    input.hasDeliverable === true ||
    input.hasImageResult === true ||
    input.hasDecision === true ||
    input.hasEscalation === true ||
    input.hasPersonReply === true
  );
}

/**
 * Extracts material-outcome flags from a Work (folder) turn's durable state so
 * server unread tracking, notifications, and Work transcript quiet folding
 * apply the exact same criteria.
 */
export function extractFolderTurnMaterialOutcome(
  turn: Pick<FolderTurnState, "status"> & {
    readonly acceptedAt?: string | undefined;
    readonly failure?: FolderTurnState["failure"] | undefined;
    readonly response?: string | undefined;
    readonly transcript?:
      | ReadonlyArray<{ readonly role: string; readonly text: string }>
      | undefined;
    readonly toolSteps?: ReadonlyArray<ThreadToolStep> | undefined;
    readonly tasks?: ReadonlyArray<ThreadTaskProgress> | undefined;
  },
  options?: {
    readonly imageJobs?: ReadonlyArray<{ readonly createdAt: string }> | undefined;
    readonly nextTurnAcceptedAt?: string | undefined;
  },
): CoordinatorTurnMaterialOutcome {
  let hasFailure = turn.status === "failed" || turn.failure !== undefined;
  let hasRefusedMessage = false;
  let hasPendingRequest = turn.status === "waiting";
  let hasSafetyDecision = false;
  let hasCredential = false;
  let hasPlanChange = false;
  let hasDeliverable = false;
  let hasImageResult = false;
  if (turn.toolSteps !== undefined) {
    for (const step of turn.toolSteps) {
      if (step.state === "failed") hasFailure = true;
      if (hasRefusedSentMessages(step.sentMessages)) {
        hasFailure = true;
        hasRefusedMessage = true;
      }
      if (step.shield !== undefined) hasSafetyDecision = true;
      if (
        step.published !== undefined ||
        step.routine !== undefined ||
        step.canvasPreview !== undefined ||
        step.connectorApp !== undefined
      ) {
        hasDeliverable = true;
      }
      if (isPlanChangeToolName(step.toolName)) hasPlanChange = true;
      if (isCredentialToolName(step.toolName)) hasCredential = true;
      if (isImageResultToolName(step.toolName)) hasImageResult = true;
    }
  }
  if (
    !hasImageResult &&
    hasImageJobInTurnSpan(options?.imageJobs, {
      startedAt: turn.acceptedAt,
      nextTurnStartedAt: options?.nextTurnAcceptedAt,
    })
  ) {
    hasImageResult = true;
  }
  if (turn.tasks !== undefined) {
    for (const task of turn.tasks) {
      if (task.state === "failed") hasFailure = true;
      if (task.state === "waiting") hasPendingRequest = true;
    }
  }
  const replyText =
    turn.response ??
    turn.transcript?.findLast((entry) => entry.role === "assistant" && entry.text.trim().length > 0)
      ?.text;
  const hasDecision =
    replyText !== undefined && replyText.trim().length > 0
      ? parseTurnDecision(replyText) !== undefined
      : false;
  return {
    ...(hasFailure ? { hasFailure: true } : {}),
    ...(hasRefusedMessage ? { hasRefusedMessage: true } : {}),
    ...(hasPendingRequest ? { hasPendingRequest: true } : {}),
    ...(hasSafetyDecision ? { hasSafetyDecision: true } : {}),
    ...(hasCredential ? { hasCredential: true } : {}),
    ...(hasPlanChange ? { hasPlanChange: true } : {}),
    ...(hasDeliverable ? { hasDeliverable: true } : {}),
    ...(hasImageResult ? { hasImageResult: true } : {}),
    ...(hasDecision ? { hasDecision: true } : {}),
  };
}

export interface CoordinatorTurnVisibilityInput extends CoordinatorTurnMaterialOutcome {
  readonly level: ReplyDetailLevel;
  readonly sender: MessageSender | undefined;
}

export type CoordinatorTurnVisibility = "visible" | "routine-activity";

/**
 * Classifies one turn or message in a coordinator transcript under the active
 * Reply detail level. User messages, scheduled/mailbox/unclassified wakes,
 * replies intended for the person, failures, safety decisions, credentials,
 * material plan changes, deliverables, decisions, escalations and questions
 * always stay visible.
 */
export function classifyCoordinatorTurnVisibility(
  input: CoordinatorTurnVisibilityInput,
): CoordinatorTurnVisibility {
  if (!isQuietCoordinatorReplyDetail(input.level)) return "visible";
  if (!isRoutineCoordinatorSender(input.sender)) return "visible";
  if (hasMaterialCoordinatorOutcome(input)) {
    return "visible";
  }
  return "routine-activity";
}

export type CoordinatorTranscriptEntry<T> =
  | { readonly kind: "item"; readonly item: T }
  | {
      readonly kind: "routine-group";
      readonly key: string;
      readonly items: ReadonlyArray<T>;
      readonly exchangeCount: number;
      readonly runningCount: number;
      readonly label: string;
    };

export interface GroupCoordinatorTranscriptOptions<T> {
  readonly enabled: boolean;
  /** True while Find/search is active, forcing every retained entry open. */
  readonly revealAll?: boolean | undefined;
  readonly keyOf: (item: T) => string;
  readonly classify: (item: T) => CoordinatorTurnVisibility;
  readonly isRunning?: ((item: T) => boolean) | undefined;
  /** Optional turn/operation grouping id so a wake + its reply count as one exchange. */
  readonly exchangeIdOf?: ((item: T) => string | undefined) | undefined;
}

function formatRoutineGroupLabel(exchangeCount: number, runningCount: number): string {
  const base =
    exchangeCount === 1
      ? "1 routine worker update"
      : `${String(exchangeCount)} routine worker updates`;
  if (runningCount <= 0) return base;
  return `${base} · ${String(runningCount)} running`;
}

/**
 * Groups consecutive routine coordinator activity entries behind compact
 * expandable summaries while preserving exact ordering, retained entries, and
 * edit/rewind boundaries.
 */
export function groupCoordinatorTranscriptItems<T>(
  items: ReadonlyArray<T>,
  options: GroupCoordinatorTranscriptOptions<T>,
): ReadonlyArray<CoordinatorTranscriptEntry<T>> {
  if (!options.enabled || options.revealAll === true || items.length === 0) {
    return items.map((item) => ({ kind: "item", item }));
  }
  const result: CoordinatorTranscriptEntry<T>[] = [];
  let pending: T[] = [];

  const flush = () => {
    if (pending.length === 0) return;
    const first = pending[0];
    if (first === undefined) return;
    const exchangeIds = new Set<string>();
    const runningExchangeIds = new Set<string>();
    let unpaired = 0;
    let unpairedRunning = 0;
    for (const item of pending) {
      const running = options.isRunning?.(item) === true;
      const exchangeId = options.exchangeIdOf?.(item);
      if (exchangeId !== undefined) {
        exchangeIds.add(exchangeId);
        if (running) runningExchangeIds.add(exchangeId);
      } else {
        unpaired += 1;
        if (running) unpairedRunning += 1;
      }
    }
    const exchangeCount = Math.max(1, exchangeIds.size + unpaired);
    const runningCount = runningExchangeIds.size + unpairedRunning;
    result.push({
      kind: "routine-group",
      key: `routine:${options.keyOf(first)}`,
      items: pending,
      exchangeCount,
      runningCount,
      label: formatRoutineGroupLabel(exchangeCount, runningCount),
    });
    pending = [];
  };

  for (const item of items) {
    if (options.classify(item) === "routine-activity") {
      pending.push(item);
    } else {
      flush();
      result.push({ kind: "item", item });
    }
  }
  flush();
  return result;
}

/**
 * Resolves an original item key (such as a search hit or message link target)
 * to its row key in `entries`. When the target is folded inside a
 * `routine-group`, returns that group's `routine:<first-key>` key so virtualized
 * scrolling and Find seeding find the containing row; otherwise returns
 * `targetKey` unchanged.
 */
export function resolveCoordinatorTranscriptRevealKey<T>(
  entries: ReadonlyArray<CoordinatorTranscriptEntry<T>>,
  keyOf: (item: T) => string,
  targetKey: string | undefined,
): string | undefined {
  if (targetKey === undefined) return undefined;
  for (const entry of entries) {
    if (entry.kind === "item") {
      if (keyOf(entry.item) === targetKey) return targetKey;
      continue;
    }
    if (entry.key === targetKey) return entry.key;
    if (entry.items.some((item) => keyOf(item) === targetKey)) return entry.key;
  }
  return targetKey;
}

export interface CoordinatorTurnCompletionInput extends CoordinatorTurnMaterialOutcome {
  readonly isCoordinator: boolean;
  readonly sender: MessageSender | undefined;
}

/**
 * Whether a coordinator turn is a routine background exchange alone and must
 * not create an unread conversation, badge, push notification or sound.
 * Unclassified/scheduled/mailbox wakes, failures, decisions, credentials,
 * deliverables, plan changes, escalations and user-initiated turns still alert
 * through the existing policy.
 */
export function isSilentCoordinatorTurnCompletion(input: CoordinatorTurnCompletionInput): boolean {
  if (!input.isCoordinator) return false;
  if (!isRoutineCoordinatorSender(input.sender)) return false;
  if (hasMaterialCoordinatorOutcome(input)) {
    return false;
  }
  return true;
}

export interface UnansweredUserTurnInput {
  readonly isCoordinator: boolean;
  /** Undefined when the person initiated the turn. */
  readonly sender: MessageSender | undefined;
  readonly status: "waiting" | "completed" | "interrupted" | "failed" | "incomplete" | undefined;
  readonly stoppedByPerson?: boolean | undefined;
  readonly answerText: string;
  readonly hasPendingWork?: boolean | undefined;
  readonly hasDeliverables?: boolean | undefined;
}

export interface UnansweredUserTurnNotice {
  readonly headline: string;
  readonly detail: string;
}

/**
 * Non-silent fallback when a user-initiated coordinator turn ends with no
 * visible answer and no pending work. Never hides a final answer and never
 * triggers an automatic restart.
 */
export function unansweredUserTurnNotice(
  input: UnansweredUserTurnInput,
): UnansweredUserTurnNotice | undefined {
  if (!input.isCoordinator) return undefined;
  if (input.sender !== undefined) return undefined;
  if (input.status === undefined || input.status === "incomplete" || input.status === "waiting") {
    return undefined;
  }
  if (input.answerText.trim().length > 0) return undefined;
  if (input.hasPendingWork === true || input.hasDeliverables === true) return undefined;
  if (input.stoppedByPerson === true || input.status === "interrupted") {
    return {
      headline: "Turn stopped before a reply",
      detail: "Send a follow-up message when you want to continue.",
    };
  }
  if (input.status === "failed") {
    return {
      headline: "Turn ended with an error",
      detail: "Check the error details or send a follow-up message to try again.",
    };
  }
  return {
    headline: "Turn finished with no visible reply",
    detail: "Expand activity to inspect the steps or send a follow-up message to continue.",
  };
}
