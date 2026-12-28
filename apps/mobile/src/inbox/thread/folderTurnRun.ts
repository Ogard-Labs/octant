import { applyFolderTurnStreamFrame } from "@octant/client-runtime/folder-turn-stream-frames";
import type { FolderTurnState, FolderTurnStreamFrame } from "@octant/contracts";
import { refreshNewestTurns } from "@octant/domain";

/** The folder turns the phone shows: one contiguous run, oldest first, and whether earlier ones exist. */
export interface FolderTurnRun {
  readonly turns: ReadonlyArray<FolderTurnState>;
  readonly hasEarlier: boolean;
}

/**
 * Whether a re-read turn shows what the held one already shows. A running
 * turn's tool-step status, tasks and reasoning time change on the host without
 * a new `updatedAt`, so everything the row draws is compared by value; the
 * values are decoded JSON, so their serialized form is a faithful comparison.
 */
function sameTurn(held: FolderTurnState, read: FolderTurnState): boolean {
  return (
    String(held.turnId) === String(read.turnId) &&
    held.status === read.status &&
    held.updatedAt === read.updatedAt &&
    held.response === read.response &&
    held.reasoningMs === read.reasoningMs &&
    held.toolStepsTruncated === read.toolStepsTruncated &&
    JSON.stringify(held.toolSteps) === JSON.stringify(read.toolSteps) &&
    JSON.stringify(held.tasks) === JSON.stringify(read.tasks) &&
    JSON.stringify(held.failure) === JSON.stringify(read.failure) &&
    JSON.stringify(held.steeredMessages) === JSON.stringify(read.steeredMessages)
  );
}

/**
 * The run after a read of the newest window. Earlier pages the phone holds
 * stay when the window's first turn is one of them; otherwise the two runs
 * cannot be shown to touch and the window replaces them. Turns that read the
 * same keep the objects the screen holds, so their rows are not rebuilt, and
 * `held` itself comes back when nothing changed, so the read sets no state.
 */
export function joinNewestFolderTurns(
  held: FolderTurnRun | undefined,
  read: FolderTurnRun,
): FolderTurnRun {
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

/** Whether the computer works on the turn now, so live frames may come for it. */
export function folderTurnUnderWay(turn: FolderTurnState): boolean {
  return turn.status === "accepted" || turn.status === "running";
}

/**
 * Whether a read of fewer turns than a window can join the ones held: it
 * starts at one of them and says how each that was under way stands, or it is
 * the whole thread.
 */
export function reachesHeldTurns(held: FolderTurnRun, read: FolderTurnRun): boolean {
  if (!read.hasEarlier) return true;
  const first = read.turns[0];
  if (first === undefined) return false;
  const heldTurns = new Set(held.turns.map((turn) => String(turn.turnId)));
  const readTurns = new Set(read.turns.map((turn) => String(turn.turnId)));
  return (
    heldTurns.has(String(first.turnId)) &&
    held.turns.every((turn) => !folderTurnUnderWay(turn) || readTurns.has(String(turn.turnId)))
  );
}

/** Whether a turn that was under way has ended, so the computer may start the next in its queue. */
export function endedFolderTurn(before: FolderTurnRun | undefined, after: FolderTurnRun): boolean {
  if (before === undefined) return false;
  const now = new Map(after.turns.map((turn) => [String(turn.turnId), turn]));
  return before.turns.some((turn) => {
    const next = folderTurnUnderWay(turn) ? now.get(String(turn.turnId)) : undefined;
    return next !== undefined && !folderTurnUnderWay(next) && next.status !== "waiting";
  });
}

/**
 * The held turns with what no live frame carries, from a read whose words the
 * frames have already overtaken: the subagents a running turn waits on, and
 * what Strict kept from it. A reply written without a pause overtakes every
 * read, so those would otherwise not show until the turn settles.
 */
export function takeUnstreamed(held: FolderTurnRun, read: FolderTurnRun): FolderTurnRun {
  const readTurns = new Map(read.turns.map((turn) => [String(turn.turnId), turn]));
  let changed = false;
  const turns = held.turns.map((turn) => {
    const newer = readTurns.get(String(turn.turnId));
    if (newer === undefined || !folderTurnUnderWay(turn)) return turn;
    const childObservations = newer.childObservations ?? turn.childObservations;
    const strictKept = newer.strictKept ?? turn.strictKept;
    if (
      JSON.stringify(childObservations) === JSON.stringify(turn.childObservations) &&
      JSON.stringify(strictKept) === JSON.stringify(turn.strictKept)
    ) {
      return turn;
    }
    changed = true;
    return {
      ...turn,
      ...(childObservations === undefined ? {} : { childObservations }),
      ...(strictKept === undefined ? {} : { strictKept }),
    };
  });
  return changed ? { ...held, turns } : held;
}

/** Put an earlier page above the turns held, skipping any already held. */
export function prependFolderTurns(held: FolderTurnRun, page: FolderTurnRun): FolderTurnRun {
  const have = new Set(held.turns.map((turn) => String(turn.turnId)));
  return {
    turns: [...page.turns.filter((turn) => !have.has(String(turn.turnId))), ...held.turns],
    hasEarlier: page.hasEarlier,
  };
}

/** The run with a turn the person just sent at its end, unless a read or a frame brought it first. */
export function appendSentFolderTurn(
  held: FolderTurnRun | undefined,
  sent: FolderTurnState,
): FolderTurnRun {
  const turns = held?.turns ?? [];
  const has = turns.some((turn) => String(turn.turnId) === String(sent.turnId));
  return { turns: has ? turns : [...turns, sent], hasEarlier: held?.hasEarlier ?? false };
}

/**
 * Where the held turns stand in the computer's live feed: the last frame they
 * hold, `unknown` until a read says so, or `none` when the computer has no
 * feed and its turns are read again instead. The feed counts from one again
 * each time the computer starts, so a broken stream leaves the place unknown.
 */
export type WorkFeedPlace = number | "unknown" | "none";

/**
 * Whether a read of the newest window replaces the held turns. One that
 * started after the last frame grew them holds that frame, whatever its place:
 * a lower one means the computer started again. One that started before it may
 * lack words already on the screen, so it must stand at least as far as they do.
 */
export function adoptsWorkRead(input: {
  readonly startedAfterFrames: boolean;
  readonly held: WorkFeedPlace;
  /** The place the read's turns are current to; undefined without a live feed. */
  readonly read: number | undefined;
}): boolean {
  if (input.startedAfterFrames) return true;
  return typeof input.held === "number" && input.read !== undefined && input.read >= input.held;
}

/** What a run of live frames made of the held turns. */
export interface GrownFolderTurnRun {
  /** The held run itself when no turn changed. */
  readonly run: FolderTurnRun;
  /** The last frame the run holds. */
  readonly place: number;
  readonly settled: boolean;
  /**
   * The frames no longer follow the turns held: by the computer's word, because
   * one is about a turn the phone lacks, or because some between are missing.
   * The turns are read again.
   */
  readonly lost: boolean;
}

/** Whether a frame changes a turn the run does not hold, so its change would be lost. */
function changesUnheldTurn(
  turns: ReadonlyArray<FolderTurnState>,
  frame: FolderTurnStreamFrame,
): boolean {
  switch (frame.kind) {
    // A settled turn comes whole, and the others change nothing in the run.
    case "turn-settled":
    case "compaction-settled":
    case "provider-retry":
    case "provider-retry-cleared":
    case "snapshot-required":
      return false;
    default:
      return !turns.some((turn) => String(turn.requestId) === String(frame.requestId));
  }
}

/** Put live frames, oldest first, onto the held turns; those the turns already hold are skipped. */
export function growFolderTurnRun(
  held: FolderTurnRun,
  place: number,
  frames: ReadonlyArray<FolderTurnStreamFrame>,
): GrownFolderTurnRun {
  let turns = held.turns;
  let at = place;
  let settled = false;
  let lost = false;
  for (const frame of frames) {
    if (frame.kind === "snapshot-required") lost = true;
    else if (frame.sequence <= at) continue;
    // The computer counts a thread's frames one by one and sends each of them.
    else lost = frame.sequence > at + 1 || changesUnheldTurn(turns, frame);
    if (lost) break;
    turns = applyFolderTurnStreamFrame(turns, frame);
    at = frame.sequence;
    if (frame.kind === "turn-settled") settled = true;
  }
  return { run: turns === held.turns ? held : { ...held, turns }, place: at, settled, lost };
}
