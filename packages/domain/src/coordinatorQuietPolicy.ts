import type { MessageSender, ReplyDetailLevel } from "@octant/contracts";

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
 * Whether a message sender represents a routine background worker exchange
 * (a non-error worker wake or worker update) rather than the person or a
 * decision/failure escalation.
 */
export function isRoutineCoordinatorSender(sender: MessageSender | undefined): boolean {
  if (sender === undefined || sender.confirmedByPerson === true) return false;
  if (sender.kind === "worker") return true;
  if (sender.kind === "wake") {
    const change = sender.worker?.change;
    if (change === "failed" || change === "needs-person" || change === "asked") {
      return false;
    }
    return true;
  }
  return false;
}

export interface CoordinatorTurnVisibilityInput {
  readonly level: ReplyDetailLevel;
  readonly sender: MessageSender | undefined;
  readonly hasFailure?: boolean | undefined;
  readonly hasPendingRequest?: boolean | undefined;
  readonly hasSafetyDecision?: boolean | undefined;
  readonly hasCredential?: boolean | undefined;
  readonly hasPlanChange?: boolean | undefined;
  readonly hasDeliverable?: boolean | undefined;
  readonly hasImageResult?: boolean | undefined;
}

export type CoordinatorTurnVisibility = "visible" | "routine-activity";

/**
 * Classifies one turn or message in a coordinator transcript under the active
 * Reply detail level. User messages, replies intended for the person, failures,
 * safety decisions, credentials, material plan changes, deliverables and
 * questions always stay visible.
 */
export function classifyCoordinatorTurnVisibility(
  input: CoordinatorTurnVisibilityInput,
): CoordinatorTurnVisibility {
  if (!isQuietCoordinatorReplyDetail(input.level)) return "visible";
  if (!isRoutineCoordinatorSender(input.sender)) return "visible";
  if (
    input.hasFailure === true ||
    input.hasPendingRequest === true ||
    input.hasSafetyDecision === true ||
    input.hasCredential === true ||
    input.hasPlanChange === true ||
    input.hasDeliverable === true ||
    input.hasImageResult === true
  ) {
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
    let unpaired = 0;
    let runningCount = 0;
    for (const item of pending) {
      if (options.isRunning?.(item) === true) runningCount += 1;
      const exchangeId = options.exchangeIdOf?.(item);
      if (exchangeId !== undefined) exchangeIds.add(exchangeId);
      else unpaired += 1;
    }
    const exchangeCount = Math.max(1, exchangeIds.size + unpaired);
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

export interface CoordinatorTurnCompletionInput {
  readonly isCoordinator: boolean;
  readonly sender: MessageSender | undefined;
  readonly failed?: boolean | undefined;
  readonly hasPendingRequest?: boolean | undefined;
  readonly hasSafetyDecision?: boolean | undefined;
  readonly hasCredential?: boolean | undefined;
}

/**
 * Whether a completed coordinator turn is a routine background exchange alone
 * and must not create an unread conversation, badge, push notification or sound.
 * Failures, decisions, credentials, escalations and user-initiated turns still
 * alert through the existing policy.
 */
export function isSilentCoordinatorTurnCompletion(input: CoordinatorTurnCompletionInput): boolean {
  if (!input.isCoordinator) return false;
  if (!isRoutineCoordinatorSender(input.sender)) return false;
  if (
    input.failed === true ||
    input.hasPendingRequest === true ||
    input.hasSafetyDecision === true ||
    input.hasCredential === true
  ) {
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
