import type { ChatAttempt, ChatThreadView } from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";

const ACTIVE_OUTCOMES = new Set(["queued", "streaming", "waiting"]);
const RETRYABLE_OUTCOMES = new Set(["failed", "interrupted"]);

/** Latest in-flight attempt on the thread (newest turn/attempt wins), ignoring released usage-limit parks. */
export function latestActiveChatAttempt(view: ChatThreadView): ChatAttempt | undefined {
  for (let turnIndex = view.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
    const turn = view.turns[turnIndex];
    if (turn === undefined) continue;
    const attempts = turn.attempts;
    for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex -= 1) {
      const attempt = attempts[attemptIndex];
      if (attempt === undefined) continue;
      if (
        attempt.outcome === "waiting" &&
        attempt.usageLimit !== undefined &&
        parkedStopReleased(view.thread, String(attempt.id))
      ) {
        continue;
      }
      if (ACTIVE_OUTCOMES.has(attempt.outcome)) return attempt;
    }
  }
  return undefined;
}

/**
 * Latest parked Chat attempt holding the thread on a provider usage limit,
 * absent once a provider change released that stop.
 */
export function latestUsageLimitedChatAttempt(view: ChatThreadView): ChatAttempt | undefined {
  const latestTurn = view.turns.at(-1);
  if (latestTurn === undefined) return undefined;
  const attempt = latestTurn.attempts.at(-1);
  if (
    attempt === undefined ||
    attempt.outcome !== "waiting" ||
    attempt.usageLimit === undefined ||
    parkedStopReleased(view.thread, String(attempt.id))
  ) {
    return undefined;
  }
  return attempt;
}

/** Latest failed/interrupted attempt eligible for retry-chat-turn. */
export function latestRetryableChatAttempt(view: ChatThreadView): ChatAttempt | undefined {
  for (let turnIndex = view.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
    const turn = view.turns[turnIndex];
    if (turn === undefined) continue;
    const attempts = turn.attempts;
    for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex -= 1) {
      const attempt = attempts[attemptIndex];
      if (attempt === undefined) continue;
      if (RETRYABLE_OUTCOMES.has(attempt.outcome)) return attempt;
    }
  }
  return undefined;
}

export function chatAttemptStatusLabel(outcome: ChatAttempt["outcome"]): string {
  switch (outcome) {
    case "queued":
      return "Queued";
    case "streaming":
      return "Streaming";
    case "waiting":
      return "Waiting";
    case "interrupted":
      return "Interrupted";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "completed":
      return "Completed";
  }
}
