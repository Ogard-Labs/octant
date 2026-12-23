import type { ChatAttempt, WorkTurnState } from "@octant/contracts";
import type { MobileCodeConversationTurn } from "@octant/client-runtime";
import {
  chatAttemptFailureSentence,
  stoppedByPerson,
  withoutPersonStop,
} from "@octant/domain/turn-outcome-words";

/** How a turn that did not finish ended. "stopped" is the person's own Stop, never a failure. */
export interface TurnOutcome {
  readonly kind: "failed" | "interrupted" | "stopped";
  readonly reason?: string;
}

/** A computer can answer with the reason as the reply, which the reader has read by then. */
function ended(kind: TurnOutcome["kind"], reason: string | undefined, reply: string): TurnOutcome {
  const words = reason?.trim() ?? "";
  return words === "" || words === reply.trim() ? { kind } : { kind, reason: words };
}

/** A turn held at a usage limit is waiting, not over: the working pill names its reset. */
export function workTurnOutcome(turn: WorkTurnState): TurnOutcome | undefined {
  if (turn.status === "cancelled") return { kind: "stopped" };
  if (turn.status !== "failed") return undefined;
  return ended(
    turn.failure?.category === "interrupted" ? "interrupted" : "failed",
    turn.failure?.message,
    turn.response ?? "",
  );
}

export function codeTurnOutcome(turn: MobileCodeConversationTurn): TurnOutcome | undefined {
  if (turn.status !== "failed" && turn.status !== "interrupted") return undefined;
  const text = turn.failure?.message ?? "";
  return stoppedByPerson({ status: turn.status, text })
    ? ended("stopped", withoutPersonStop(text), turn.reply)
    : ended(turn.status, text, turn.reply);
}

export function chatAttemptOutcome(attempt: ChatAttempt): TurnOutcome | undefined {
  if (attempt.outcome === "cancelled") return { kind: "stopped" };
  if (attempt.outcome !== "failed" && attempt.outcome !== "interrupted") return undefined;
  // The working pill already says a usage limit in full.
  return attempt.failure === undefined || attempt.usageLimit !== undefined
    ? { kind: attempt.outcome }
    : { kind: attempt.outcome, reason: chatAttemptFailureSentence(attempt.failure) };
}
