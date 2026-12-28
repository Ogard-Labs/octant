import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import {
  appendFolderlessPage,
  folderlessTurnKey,
  joinFolderlessViews,
  prependFolderlessPage,
  refreshFolderlessTail,
} from "@octant/client-runtime/folderless-thread-window-join";

/** How many turns the client asks for per page; the host answers at most 50. */
export const FOLDERLESS_WINDOW_PAGE_TURNS = 30;

export type FolderlessWindowPageState = "idle" | "loading" | "failed";

/**
 * A run of turns the reader jumped to that does not reach the newest turn. It
 * is shown in place of the newest turns until it is joined to them or left;
 * the newest turns keep receiving live updates meanwhile.
 */
export interface FolderlessDetachedRange {
  readonly view: FolderlessThreadView;
  readonly hasEarlier: boolean;
  readonly hasLater: boolean;
  readonly earlier: FolderlessWindowPageState;
  readonly later: FolderlessWindowPageState;
  /**
   * How many superseded turns the thread had when every turn in this run was
   * last known active: when the read that made the run answered, or a later
   * page anchored on its last turn did (an edit supersedes everything after
   * the turn it revises, so an active last turn means the whole run is).
   * A newest read that counts differently may have superseded part of the
   * run, so the run is let go.
   */
  readonly verifiedAtSupersededCount: number;
}

/**
 * What the open thread holds beyond its newest turns. `windowed` is false
 * when the host answered the whole thread because it has no window read; the
 * view is then complete and nothing is offered.
 */
export interface FolderlessTranscriptWindowState {
  readonly threadKey: string;
  /** A recent snapshot is on screen before the opening read has answered. */
  readonly awaitingRefresh?: true;
  readonly windowed: boolean;
  readonly hasEarlier: boolean;
  /** Stays set once earlier messages were offered, so the row keeps its place. */
  readonly offerEarlier: boolean;
  readonly supersededTurnCount: number;
  readonly earlier: FolderlessWindowPageState;
  readonly detached?: FolderlessDetachedRange;
  /**
   * Names the run on screen. It changes when the transcript shows a different
   * run (a jump, Jump to latest, a run let go), so the list starts over, and
   * stays when a jumped-to run joins the newest turns, because the reader is
   * still reading the same rows.
   */
  readonly shownRun: number;
}

export {
  appendFolderlessPage,
  folderlessTurnKey,
  joinFolderlessViews,
  prependFolderlessPage,
  refreshFolderlessTail,
};

/** The window state for a whole-thread read from a host without the window route. */
export function wholeThreadWindowState(
  view: FolderlessThreadView,
): FolderlessTranscriptWindowState {
  return {
    threadKey: String(view.thread.id),
    windowed: false,
    hasEarlier: false,
    offerEarlier: false,
    supersededTurnCount: view.turns.length - activeFolderlessTurns(view.turns).length,
    earlier: "idle",
    shownRun: 0,
  };
}

/**
 * Join a detached range onto the newest turns once the two share a turn. Both
 * are contiguous runs, so a shared turn proves the union is one run too.
 * Answers undefined while they do not touch.
 */
export function joinDetachedRange(
  tail: FolderlessThreadView,
  tailHasEarlier: boolean,
  detached: FolderlessDetachedRange,
): { readonly view: FolderlessThreadView; readonly hasEarlier: boolean } | undefined {
  const held = new Set(tail.turns.map(folderlessTurnKey));
  if (!detached.view.turns.some((turn) => held.has(folderlessTurnKey(turn)))) return undefined;
  const opening = detached.view.turns[0];
  const startsEarlier = opening !== undefined && !held.has(folderlessTurnKey(opening));
  return {
    view: prependFolderlessPage(tail, detached.view),
    hasEarlier: startsEarlier ? detached.hasEarlier : tailHasEarlier,
  };
}

/** Whether a turn is part of a run the client holds. */
export function holdsTurn(view: FolderlessThreadView | undefined, turnId: string): boolean {
  return view?.turns.some((turn) => String(turn.id) === turnId) === true;
}

/**
 * What a shown run can place: the items made by the time its last turn last
 * changed. A detached run stops before turns that are not loaded, and
 * placement puts an item on the last turn opened at or before it was made, so
 * an item a later, unloaded turn made would land on the run's last turn. The
 * rest wait for their own turns to be shown.
 */
export function madeInShownRun<T>(
  items: ReadonlyArray<T>,
  createdAt: (item: T) => string | undefined,
  run: FolderlessThreadView,
  runEndsBeforeNewest: boolean,
  origin?: (item: T) => string | null | undefined,
): ReadonlyArray<T> {
  if (!runEndsBeforeNewest) return items;
  const last = run.turns.at(-1);
  if (last === undefined) return [];
  const settledAt = Math.max(
    Date.parse(String(last.createdAt)),
    ...last.attempts.map((attempt) => Date.parse(String(attempt.updatedAt))),
  );
  return items.filter((item) => {
    const turnId = origin?.(item);
    if (turnId !== undefined) return turnId !== null && holdsTurn(run, turnId);
    const at = createdAt(item);
    return at !== undefined && Date.parse(at) <= settledAt;
  });
}

/** The Canvas cards a shown run can place; see {@link madeInShownRun}. */
export function canvasCardsForShownRun<
  T extends {
    readonly canvasCreatedAt?: string | undefined;
    readonly visualTurnId?: string | null | undefined;
  },
>(
  cards: ReadonlyArray<T>,
  run: FolderlessThreadView,
  runEndsBeforeNewest: boolean,
): ReadonlyArray<T> {
  return madeInShownRun(
    cards,
    (card) => (card.canvasCreatedAt === undefined ? undefined : String(card.canvasCreatedAt)),
    run,
    runEndsBeforeNewest,
    (card) => card.visualTurnId,
  );
}
