import type { FolderlessAttempt, ProviderUsageLimit, FolderTurnState } from "@octant/contracts";
import type { MobileCheckoutConversationTurn } from "@octant/client-runtime";
import {
  endedForLevelChange,
  folderlessAttemptFailureSentence,
  stoppedByPerson,
  withoutPersonStop,
} from "@octant/domain/turn-outcome-words";
import { MOBILE_COPY } from "../../copy";
import { messageTime } from "../../ui/turnTime";
import { tShared } from "../../language/translate";

/**
 * How a turn that did not finish ended. "stopped" is the person's own Stop,
 * never a failure, and "waiting" a turn cut off mid-way that the computer holds
 * for the person.
 */
export interface TurnOutcome {
  readonly kind: "failed" | "interrupted" | "stopped" | "waiting";
  readonly reason?: string;
}

/** A computer can answer with the reason as the reply, which the reader has read by then. */
function ended(kind: TurnOutcome["kind"], reason: string | undefined, reply: string): TurnOutcome {
  const words = reason?.trim() ?? "";
  return words === "" || words === reply.trim() ? { kind } : { kind, reason: words };
}

/**
 * A waiting turn says why only when something cut it off: one that waits for an
 * answer has its card, and one held at a usage limit has `usageLimitLine`.
 */
export function folderTurnOutcome(turn: FolderTurnState): TurnOutcome | undefined {
  const { failure } = turn;
  const reply = turn.response ?? "";
  if (turn.status === "cancelled") return { kind: "stopped" };
  if (turn.status === "waiting")
    return failure === undefined || failure.usageLimit !== undefined
      ? undefined
      : ended("waiting", failure.message, reply);
  if (turn.status !== "failed") return undefined;
  return ended(
    failure?.category === "interrupted" ? "interrupted" : "failed",
    failure?.message,
    reply,
  );
}

export function checkoutTurnOutcome(turn: MobileCheckoutConversationTurn): TurnOutcome | undefined {
  if (turn.status !== "failed" && turn.status !== "interrupted") return undefined;
  const text = turn.failure?.message ?? "";
  if (endedForLevelChange({ status: turn.status, text })) return undefined;
  return stoppedByPerson({ status: turn.status, stopRequested: turn.stopRequested, text })
    ? ended("stopped", withoutPersonStop(text), turn.reply)
    : ended(turn.status, text, turn.reply);
}

export function folderlessAttemptOutcome(attempt: FolderlessAttempt): TurnOutcome | undefined {
  if (attempt.outcome === "cancelled") return { kind: "stopped" };
  if (attempt.outcome !== "failed" && attempt.outcome !== "interrupted") return undefined;
  // A usage limit has a line of its own (`usageLimitLine`), with its reset.
  return attempt.failure === undefined || attempt.usageLimit !== undefined
    ? { kind: attempt.outcome }
    : { kind: attempt.outcome, reason: tShared(folderlessAttemptFailureSentence(attempt.failure)) };
}

/**
 * The line a usage-limit stop leaves in the transcript, in the desktop's words.
 * The reset is a clock time, since the line is read long after the stop; no
 * clock clears a billing stop.
 */
export function usageLimitLine(
  limit: ProviderUsageLimit,
  provider: string | undefined,
  now: Date,
): string {
  const stop = MOBILE_COPY.usageLimitStop[limit.kind](provider ?? MOBILE_COPY.usageLimitProvider);
  if (limit.kind === "billing") return stop;
  const resets = limit.resetsAt === undefined ? "" : messageTime(limit.resetsAt, now);
  return `${stop} ${resets === "" ? MOBILE_COPY.usageLimitResetUnknown : MOBILE_COPY.usageLimitResetsAt(resets)}`;
}
