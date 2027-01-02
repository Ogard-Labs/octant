import type { ThreadId } from "@octant/contracts/thread-id";
import type { ThreadFollowUp, ThreadWorkItem } from "@octant/contracts/folderless-threads";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";

export type ThreadWorkPolicyRejectionCode =
  | "stale-version"
  | "invalid-reason"
  | "follow-up-already-closed"
  | "invalid-acknowledgement";

export class ThreadWorkPolicyRejected extends Error {
  override readonly name = "ThreadWorkPolicyRejected";

  constructor(
    readonly code: ThreadWorkPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: ThreadWorkPolicyRejectionCode, message: string): never {
  throw new ThreadWorkPolicyRejected(code, message);
}

/** The to-dos saved on a text thread, which are only read. */
export interface ThreadWorkList {
  readonly threadId: ThreadId;
  readonly version: AggregateVersion;
  readonly items: ReadonlyArray<ThreadWorkItem>;
}

export interface FollowUpTrigger {
  readonly sequence: number;
  readonly reason: string;
  readonly origin: "manual" | "automatic";
  readonly triggeredAt: UtcTimestamp;
}

function normalizeReason(reason: string): string {
  const normalized = reason.trim();
  if (normalized.length === 0) {
    reject("invalid-reason", "Follow-up reason cannot be empty");
  }
  return normalized;
}

export function evaluateFollowUpTrigger(
  threadId: ThreadId,
  current: ThreadFollowUp | undefined,
  trigger: FollowUpTrigger,
): ThreadFollowUp {
  const reason = normalizeReason(trigger.reason);

  if (current === undefined) {
    return {
      threadId,
      state: "open",
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
      acknowledgedThroughSequence: 0,
      createdAt: trigger.triggeredAt,
    } as ThreadFollowUp;
  }

  if (current.state === "completed" && trigger.sequence > current.acknowledgedThroughSequence) {
    return {
      ...current,
      state: "open",
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
      completedAt: undefined,
    } as ThreadFollowUp;
  }

  if (current.state === "open" && trigger.sequence > current.triggerSequence) {
    return {
      ...current,
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
    };
  }

  return current;
}

export interface CompleteFollowUpInput {
  readonly expectedVersion: AggregateVersion;
  readonly acknowledgedThroughSequence: number;
  readonly completedAt: UtcTimestamp;
}

export function completeFollowUp(
  currentVersion: AggregateVersion,
  followUp: ThreadFollowUp,
  input: CompleteFollowUpInput,
): ThreadFollowUp {
  if (currentVersion !== input.expectedVersion) {
    reject("stale-version", `Expected version ${input.expectedVersion}, got ${currentVersion}`);
  }

  if (followUp.state !== "open") {
    reject("follow-up-already-closed", "Follow-up is already completed");
  }

  if (
    input.acknowledgedThroughSequence !== followUp.triggerSequence ||
    input.acknowledgedThroughSequence <= followUp.acknowledgedThroughSequence
  ) {
    reject(
      "invalid-acknowledgement",
      "Acknowledged sequence must match the current trigger and exceed the previous acknowledgement",
    );
  }

  return {
    ...followUp,
    state: "completed",
    acknowledgedThroughSequence: input.acknowledgedThroughSequence,
    completedAt: input.completedAt,
  } as ThreadFollowUp;
}
