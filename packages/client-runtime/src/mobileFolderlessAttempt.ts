import type { FolderlessAttempt, FolderlessThreadView } from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";

const ACTIVE_OUTCOMES = new Set(["queued", "streaming", "waiting"]);
const RETRYABLE_OUTCOMES = new Set(["failed", "interrupted"]);

/** Latest in-flight attempt on the thread (newest turn/attempt wins), ignoring released usage-limit parks. */
export function latestActiveFolderlessAttempt(
  view: FolderlessThreadView,
): FolderlessAttempt | undefined {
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
 * Latest parked folderless attempt holding the thread on a provider usage limit,
 * absent once a provider change released that stop.
 */
export function latestUsageLimitedFolderlessAttempt(
  view: FolderlessThreadView,
): FolderlessAttempt | undefined {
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

/**
 * The attempt `thread.text.retryTurn` can run again is the conversation's last one, when
 * it failed or was interrupted. An earlier failure that a later attempt or turn
 * got past is history, and running it again would run an old question.
 */
export function latestRetryableFolderlessAttempt(
  view: FolderlessThreadView,
): FolderlessAttempt | undefined {
  const attempt = activeFolderlessTurns(view.turns).at(-1)?.attempts.at(-1);
  return attempt !== undefined && RETRYABLE_OUTCOMES.has(attempt.outcome) ? attempt : undefined;
}
