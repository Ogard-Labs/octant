import {
  AUTOMATION_FOLLOW_UP_MISSED_WINDOW_MS,
  AUTOMATION_THREAD_FINISH_DEFAULT_EXPIRY_MS,
  MAX_AUTOMATION_FINISH_WAITS_PER_HOST,
  MAX_AUTOMATION_FINISH_WAITS_PER_THREAD,
  MAX_AUTOMATION_THREAD_FINISH_EXPIRY_MS,
  type AutomationFinishWaitRecord,
  type AutomationFinishWaitSpec,
  type AutomationMode,
  type AutomationThreadFinishCondition,
} from "@octant/contracts/automation";
import type { UtcTimestamp } from "@octant/contracts/events";

/**
 * Host-verified state of the waited-on thread X, assembled solely from the
 * host's own records (live turns, open approvals/questions, pending decisions,
 * queued messages, board/person done evidence, and completed turns).
 */
export type ThreadFinishTargetFacts =
  | {
      readonly kind: "unavailable";
      readonly reason:
        | "missing"
        | "archived"
        | "deleted"
        | "moved"
        | "grant-removed"
        | "member-removed";
    }
  | {
      readonly kind: "offline";
    }
  | {
      readonly kind: "present";
      readonly threadId: string;
      readonly mode: AutomationMode;
      readonly projectId: string;
      /** True while a provider turn is running or starting. */
      readonly working: boolean;
      /** True while any approval or question is open on the thread. */
      readonly hasOpenRequest: boolean;
      /** True while any turn decision review is pending on the thread. */
      readonly hasPendingDecision: boolean;
      /** True while any queued user message waits to run on the thread. */
      readonly hasQueuedMessage: boolean;
      /**
       * True only when the board says `done` from unambiguous evidence or a
       * person completed/settled the thread. Ambiguous evidence stays false.
       */
      readonly done: boolean;
      readonly doneAt?: UtcTimestamp | undefined;
      /**
       * Newest turn whose outcome is strictly `completed`. Failed, stopped,
       * cancelled, and interrupted turns never appear here.
       */
      readonly latestCompletedTurn?: {
        readonly turnId: string;
        readonly completedAt: UtcTimestamp;
      };
    };

export type ThreadFinishWaitEvaluation =
  | { readonly kind: "waiting" }
  | {
      readonly kind: "fire";
      readonly attestedTurnId: string;
      readonly finishedAt: UtcTimestamp;
    }
  | {
      readonly kind: "missed";
      readonly attestedTurnId: string;
      readonly finishedAt: UtcTimestamp;
      readonly message: string;
    }
  | {
      readonly kind: "expired";
      readonly message: string;
    }
  | {
      readonly kind: "unavailable";
      readonly reason: Extract<ThreadFinishTargetFacts, { readonly kind: "unavailable" }>["reason"];
      readonly message: string;
    };

export type ThreadFinishWaitArmDecision =
  | { readonly kind: "allowed" }
  | {
      readonly kind: "refused";
      readonly reason:
        | "self-wait"
        | "child-run-wait"
        | "thread-wait-limit"
        | "host-wait-limit"
        | "invalid-expiry"
        | "target-unavailable"
        | "cross-host-unsupported";
      readonly message: string;
    };

/** Initial poll interval for a cross-host finish wait (matches coordinator done-when). */
export const THREAD_FINISH_REMOTE_POLL_INITIAL_MS = 30_000;

/** Maximum poll interval for a cross-host finish wait under exponential backoff. */
export const THREAD_FINISH_REMOTE_POLL_MAX_MS = 15 * 60_000;

export interface RemoteFinishWaitPollState {
  readonly attempts: number;
  readonly nextPollAtMs: number;
  readonly lastObservedKey: string;
}

/**
 * Advances the cross-host poll schedule after one `/api/computers/threads/state`
 * check. Starts at 30 seconds and doubles on each unchanged observation up to
 * 15 minutes; resets to 30 seconds whenever the remote thread's observed state
 * changes (for example coming back online or moving between `working` and
 * `waiting`).
 */
export function nextRemoteFinishWaitPoll(input: {
  readonly nowMs: number;
  readonly observedKey: string;
  readonly previous?: RemoteFinishWaitPollState | undefined;
  readonly initialDelayMs?: number | undefined;
  readonly maxDelayMs?: number | undefined;
}): RemoteFinishWaitPollState {
  const initialDelayMs = input.initialDelayMs ?? THREAD_FINISH_REMOTE_POLL_INITIAL_MS;
  const maxDelayMs = input.maxDelayMs ?? THREAD_FINISH_REMOTE_POLL_MAX_MS;
  const unchanged =
    input.previous !== undefined && input.previous.lastObservedKey === input.observedKey;
  const attempts = unchanged ? input.previous.attempts + 1 : 1;
  const delay = Math.min(initialDelayMs * 2 ** (attempts - 1), maxDelayMs);
  return {
    attempts,
    nextPollAtMs: input.nowMs + delay,
    lastObservedKey: input.observedKey,
  };
}

/**
 * Pure arming bounds and structural checks for a wait-on-thread trigger.
 * Enforces:
 * - No self-wait (thread cannot wait on itself).
 * - No child-run wait (thread cannot wait on its own delegated child run).
 * - At most 8 active waits per thread and 32 per host.
 * - Expiry strictly after armedAt and bounded to 30 days (default 7 days).
 */
export function decideThreadFinishWaitArming(input: {
  readonly originThreadId?: string | undefined;
  readonly targetThreadId: string;
  readonly targetMemberId?: string | undefined;
  readonly isTargetChildOfOrigin: boolean;
  readonly targetAvailable: boolean;
  readonly activeWaitsForOriginThread: number;
  readonly activeWaitsForHost: number;
  readonly armedAt: UtcTimestamp;
  readonly expiresAt: UtcTimestamp;
}): ThreadFinishWaitArmDecision {
  if (!input.targetAvailable) {
    return {
      kind: "refused",
      reason: "target-unavailable",
      message:
        input.targetMemberId === undefined
          ? "The waited-on thread is unavailable on this host."
          : "The waited-on thread cannot be checked on that computer.",
    };
  }
  if (
    input.targetMemberId === undefined &&
    input.originThreadId !== undefined &&
    input.originThreadId === input.targetThreadId
  ) {
    return {
      kind: "refused",
      reason: "self-wait",
      message: "A thread cannot wait on itself.",
    };
  }
  if (input.isTargetChildOfOrigin) {
    return {
      kind: "refused",
      reason: "child-run-wait",
      message: "A thread cannot wait on one of its own child runs.",
    };
  }
  if (input.activeWaitsForOriginThread >= MAX_AUTOMATION_FINISH_WAITS_PER_THREAD) {
    return {
      kind: "refused",
      reason: "thread-wait-limit",
      message: `A thread can have at most ${String(MAX_AUTOMATION_FINISH_WAITS_PER_THREAD)} waits for other threads at once.`,
    };
  }
  if (input.activeWaitsForHost >= MAX_AUTOMATION_FINISH_WAITS_PER_HOST) {
    return {
      kind: "refused",
      reason: "host-wait-limit",
      message: `This computer can have at most ${String(MAX_AUTOMATION_FINISH_WAITS_PER_HOST)} waits for other threads at once.`,
    };
  }
  const armedMs = Date.parse(input.armedAt);
  const expiresMs = Date.parse(input.expiresAt);
  if (
    !Number.isFinite(armedMs) ||
    !Number.isFinite(expiresMs) ||
    expiresMs <= armedMs ||
    expiresMs - armedMs > MAX_AUTOMATION_THREAD_FINISH_EXPIRY_MS
  ) {
    return {
      kind: "refused",
      reason: "invalid-expiry",
      message: "The wait expiry must be after now and within 30 days.",
    };
  }
  return { kind: "allowed" };
}

/** Default 7-day expiry from `armedAt`. */
export function defaultThreadFinishWaitExpiry(armedAt: UtcTimestamp): UtcTimestamp {
  return new Date(
    Date.parse(armedAt) + AUTOMATION_THREAD_FINISH_DEFAULT_EXPIRY_MS,
  ).toISOString() as UtcTimestamp;
}

/**
 * Whether X already satisfies `condition` right now, used when presenting the
 * arm sheet so it can offer "Run now" immediately.
 */
export function isThreadFinishConditionMetNow(
  target: ThreadFinishTargetFacts,
  condition: AutomationThreadFinishCondition,
): boolean {
  if (target.kind !== "present") return false;
  if (condition === "done") return target.done;
  return (
    !target.working &&
    !target.hasOpenRequest &&
    !target.hasPendingDecision &&
    !target.hasQueuedMessage &&
    target.latestCompletedTurn !== undefined
  );
}

/** Only this run's idle, still-open thread can settle on the strength of its report. */
export function quietRoutineTargetIsClear(
  target: ThreadFinishTargetFacts,
  turnId: string,
  pendingWakeups: number | undefined,
): boolean {
  return (
    // Settling breaks a waiting wake-up's binding, including a merge watch.
    pendingWakeups === 0 &&
    target.kind === "present" &&
    !target.done &&
    target.latestCompletedTurn?.turnId === turnId &&
    isThreadFinishConditionMetNow(target, "turn-finished")
  );
}

/**
 * Evaluate one armed finish wait against host-verified target facts.
 *
 * Rules:
 * - Only an `armed` wait evaluates; all other states stay untouched (`waiting`).
 * - Unavailable target (deleted, archived, moved, missing, grant/member removed)
 *   transitions to `unavailable` ("cannot be checked") and never starts work.
 * - Offline remote host stays armed (`waiting`) unless the wait expired.
 * - `turn-finished`: requires not working, no open request, no pending decision,
 *   no queued message, and a completed turn distinct from `baselineTurnId` whose
 *   completion time is at or after `armedAt`. Failed/stopped/interrupted turns
 *   are excluded from `latestCompletedTurn`.
 * - `done`: requires unambiguous `done === true`.
 * - Expiry: a wait past `expiresAt` with no timely finish transitions to `expired`.
 * - Lateness: a finish noticed past the lateness limit (default 24h) transitions
 *   to `missed` and holds for the person (Run now / Cancel).
 */
export function evaluateThreadFinishWait(input: {
  readonly wait: Pick<
    AutomationFinishWaitRecord,
    | "condition"
    | "armedAt"
    | "expiresAt"
    | "baselineTurnId"
    | "baselineTurnAt"
    | "baselineDone"
    | "targetThreadId"
    | "targetMode"
    | "targetProjectId"
    | "targetMemberId"
  > & {
    readonly waitId?: AutomationFinishWaitRecord["waitId"];
    readonly state?: AutomationFinishWaitRecord["state"];
  };
  readonly target: ThreadFinishTargetFacts;
  readonly now: UtcTimestamp;
  /** Settings' `followUpLatenessLimitHours`; absent defaults to 24 hours. */
  readonly latenessLimitHours?: number | undefined;
}): ThreadFinishWaitEvaluation {
  const { wait, target, now } = input;
  if (wait.state !== undefined && wait.state !== "armed") {
    return { kind: "waiting" };
  }
  if (target.kind === "unavailable") {
    return {
      kind: "unavailable",
      reason: target.reason,
      message: "The waited-on thread cannot be checked.",
    };
  }
  const nowMs = Date.parse(now);
  const expiresMs = Date.parse(wait.expiresAt);
  if (target.kind === "offline") {
    if (nowMs >= expiresMs) {
      return {
        kind: "expired",
        message: "The wait expired before the target thread finished.",
      };
    }
    return { kind: "waiting" };
  }
  if (
    target.threadId !== String(wait.targetThreadId) ||
    target.mode !== wait.targetMode ||
    target.projectId !== String(wait.targetProjectId)
  ) {
    return {
      kind: "unavailable",
      reason: "moved",
      message: "The waited-on thread moved to another Project and cannot be checked.",
    };
  }

  const matched = matchFinishCondition(wait, target, now);
  if (matched === undefined) {
    if (nowMs >= expiresMs) {
      return {
        kind: "expired",
        message: "The wait expired before the target thread finished.",
      };
    }
    return { kind: "waiting" };
  }

  const finishedMs = Date.parse(matched.finishedAt);
  if (finishedMs > expiresMs) {
    return {
      kind: "expired",
      message: "The wait expired before the target thread finished.",
    };
  }

  const latenessLimitMs =
    input.latenessLimitHours === undefined
      ? AUTOMATION_FOLLOW_UP_MISSED_WINDOW_MS
      : input.latenessLimitHours * 3_600_000;
  if (nowMs - finishedMs > latenessLimitMs) {
    const label =
      input.latenessLimitHours === undefined
        ? "a day"
        : `${String(input.latenessLimitHours)} hours`;
    return {
      kind: "missed",
      attestedTurnId: matched.attestedTurnId,
      finishedAt: matched.finishedAt,
      message: `The waited-on thread finished more than ${label} ago, so the follow-up was held as missed.`,
    };
  }

  return {
    kind: "fire",
    attestedTurnId: matched.attestedTurnId,
    finishedAt: matched.finishedAt,
  };
}

function isCompletedTurnAfterBaseline(
  latest: { readonly turnId: string; readonly completedAt: UtcTimestamp },
  wait: Pick<
    AutomationFinishWaitSpec,
    "armedAt" | "baselineTurnId" | "baselineTurnAt" | "targetMemberId"
  >,
): boolean {
  if (wait.baselineTurnId !== undefined && latest.turnId === String(wait.baselineTurnId)) {
    return false;
  }
  const completedMs = Date.parse(latest.completedAt);
  if (!Number.isFinite(completedMs)) return false;
  if (wait.targetMemberId !== undefined) {
    // Cross-host waits compare in the target computer's own clock domain when a
    // baseline turn timestamp was captured at arming; when arming confirmed no
    // completed turn existed yet (`baselineTurnId === undefined`), any valid
    // completed turn that subsequently appears is strictly newer than the empty
    // baseline regardless of clock skew between the two computers.
    if (wait.baselineTurnAt !== undefined) {
      return completedMs >= Date.parse(wait.baselineTurnAt);
    }
    return wait.baselineTurnId === undefined;
  }
  return completedMs >= Date.parse(wait.armedAt);
}

function matchFinishCondition(
  wait: Pick<
    AutomationFinishWaitSpec,
    | "condition"
    | "armedAt"
    | "baselineTurnId"
    | "baselineTurnAt"
    | "baselineDone"
    | "targetMemberId"
  > & { readonly waitId?: AutomationFinishWaitSpec["waitId"] },
  target: Extract<ThreadFinishTargetFacts, { readonly kind: "present" }>,
  now: UtcTimestamp,
): { readonly attestedTurnId: string; readonly finishedAt: UtcTimestamp } | undefined {
  if (wait.condition === "done") {
    if (!target.done) return undefined;
    if (wait.targetMemberId !== undefined) {
      const latest = target.latestCompletedTurn;
      const hasNewTurn = latest !== undefined && isCompletedTurnAfterBaseline(latest, wait);
      if (wait.baselineDone === true && !hasNewTurn) return undefined;
      const attestedTurnId = hasNewTurn
        ? latest.turnId
        : wait.waitId === undefined
          ? "done"
          : `done:${String(wait.waitId)}`;
      // Prefer the remote host's authoritative done transition timestamp so a
      // thread marked done days after its last turn does not falsely trigger
      // the 24-hour lateness limit. Fall back cleanly for older hosts omitting `doneAt`.
      const finishedAt = target.doneAt ?? (hasNewTurn ? latest.completedAt : now);
      return { attestedTurnId, finishedAt };
    }
    const finishedAt = target.doneAt ?? target.latestCompletedTurn?.completedAt;
    if (finishedAt === undefined) return undefined;
    if (Date.parse(finishedAt) < Date.parse(wait.armedAt)) return undefined;
    if (
      target.doneAt === undefined &&
      wait.baselineTurnId !== undefined &&
      target.latestCompletedTurn?.turnId === String(wait.baselineTurnId)
    ) {
      return undefined;
    }
    const attestedTurnId = target.latestCompletedTurn?.turnId ?? `done:${finishedAt}`;
    return { attestedTurnId, finishedAt };
  }
  if (
    target.working ||
    target.hasOpenRequest ||
    target.hasPendingDecision ||
    target.hasQueuedMessage
  ) {
    return undefined;
  }
  const latest = target.latestCompletedTurn;
  if (latest === undefined) return undefined;
  if (!isCompletedTurnAfterBaseline(latest, wait)) {
    return undefined;
  }
  return { attestedTurnId: latest.turnId, finishedAt: latest.completedAt };
}
