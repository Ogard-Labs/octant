import type { WorkTurnState } from "@octant/contracts";
import { refreshNewestTurns } from "@octant/domain";

/** The Work turns the phone shows: one contiguous run, oldest first, and whether earlier ones exist. */
export interface WorkTurnRun {
  readonly turns: ReadonlyArray<WorkTurnState>;
  readonly hasEarlier: boolean;
}

/** Whether a re-read turn shows what the held one already shows. */
function sameTurn(held: WorkTurnState, read: WorkTurnState): boolean {
  return (
    String(held.turnId) === String(read.turnId) &&
    held.status === read.status &&
    held.updatedAt === read.updatedAt &&
    held.response === read.response &&
    (held.toolSteps?.length ?? 0) === (read.toolSteps?.length ?? 0) &&
    (held.steeredMessages?.length ?? 0) === (read.steeredMessages?.length ?? 0)
  );
}

/**
 * The run after a read of the newest window. Earlier pages the phone holds
 * stay when the window's first turn is one of them; otherwise the two runs
 * cannot be shown to touch and the window replaces them. Turns that read the
 * same keep the objects the screen holds, so their rows are not rebuilt, and
 * `held` itself comes back when nothing changed, so the read sets no state.
 */
export function joinNewestWorkTurns(held: WorkTurnRun | undefined, read: WorkTurnRun): WorkTurnRun {
  if (held === undefined) return read;
  const joined = refreshNewestTurns(held.turns, read.turns, (turn) => String(turn.turnId));
  const earlierHeld = joined.kind === "spliced" && joined.turns.length > read.turns.length;
  const byTurn = new Map(held.turns.map((turn) => [String(turn.turnId), turn]));
  const turns = joined.turns.map((turn) => {
    const previous = byTurn.get(String(turn.turnId));
    return previous !== undefined && sameTurn(previous, turn) ? previous : turn;
  });
  const hasEarlier = earlierHeld ? held.hasEarlier : read.hasEarlier;
  const unchanged =
    hasEarlier === held.hasEarlier &&
    turns.length === held.turns.length &&
    turns.every((turn, index) => turn === held.turns[index]);
  return unchanged ? held : { turns, hasEarlier };
}

/** Put an earlier page above the turns held, skipping any already held. */
export function prependWorkTurns(held: WorkTurnRun, page: WorkTurnRun): WorkTurnRun {
  const have = new Set(held.turns.map((turn) => String(turn.turnId)));
  return {
    turns: [...page.turns.filter((turn) => !have.has(String(turn.turnId))), ...held.turns],
    hasEarlier: page.hasEarlier,
  };
}
