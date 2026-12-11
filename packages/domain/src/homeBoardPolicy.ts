import {
  MAX_HOME_CUSTOM_WIDGETS,
  type HomeCustomCanvasBlockWidget,
  type HomeCustomWidget,
  type HomeWidgetId,
  type HomeWidgetSize,
} from "@octant/contracts/home-widgets";
import {
  MAX_HOME_CARDS,
  type HomeBoardPlacements,
  type HomeCardCustomization,
  type HomeWidgetPlacement,
} from "@octant/contracts/shell";

/** What about the window drawing Home decides which of Octant's defaults its board starts with. */
export interface HomeBoardWindow {
  /**
   * Whether this window can continue a handover: the desktop app's own
   * window, whose host bridge reaches the hub administration that Continue
   * handover goes through. A browser window, on this computer or paired,
   * has no such route, so its default board leaves Handovers out.
   */
  readonly continuesHandovers: boolean;
}

const HANDOVERS: HomeWidgetPlacement = { id: "handovers", size: "small" };

/**
 * Octant's default board in reading order. It packs with no holes at four
 * columns (Wide, Small, Small; Wide, Wide; Small, Small, Wide) and at two.
 * Handovers follows This week in the desktop app because Home is the only
 * place a handover can be continued.
 */
const DESKTOP_DEFAULT_BOARD: HomeBoardPlacements = [
  { id: "needs-you", size: "wide" },
  { id: "working-now", size: "small" },
  { id: "usage", size: "small" },
  { id: "pull-requests", size: "wide" },
  { id: "today", size: "wide" },
  { id: "recent-work", size: "small" },
  { id: "new-issues", size: "small" },
  { id: "activity", size: "wide" },
  HANDOVERS,
];

const BROWSER_DEFAULT_BOARD: HomeBoardPlacements = DESKTOP_DEFAULT_BOARD.filter(
  (placement) => placement.id !== HANDOVERS.id,
);

function defaultHomeBoard(window: HomeBoardWindow): HomeBoardPlacements {
  return window.continuesHandovers ? DESKTOP_DEFAULT_BOARD : BROWSER_DEFAULT_BOARD;
}

/** The default widgets a person switched off on the start screen before the board. */
function switchedOffBeforeTheBoard(customization: HomeCardCustomization): ReadonlySet<string> {
  return new Set(
    customization.visibility
      .filter((preference) => !preference.visible)
      .map((preference) => preference.id),
  );
}

/**
 * The tiles a window draws, in reading order and at their sizes.
 *
 * A stored board comes back as stored, including a widget this window does
 * not know or cannot fill (a retired widget, a plugin switched off, Handovers
 * in a browser window): each keeps its box and its place, and its tile says
 * why it is empty, so nothing moves when the cause clears.
 *
 * With no board stored, the default board leaves out a default widget the
 * person switched off on the start screen before the board existed; the
 * activity cards' ids name no widget. A board of `null` is what Reset writes,
 * so it is Octant's whole default board and no earlier choice survives it.
 */
export function homeBoardOf(
  customization: HomeCardCustomization,
  window: HomeBoardWindow,
): HomeBoardPlacements {
  const { board } = customization;
  if (board === null) return defaultHomeBoard(window);
  if (board !== undefined) return board;
  const switchedOff = switchedOffBeforeTheBoard(customization);
  if (switchedOff.size === 0) return defaultHomeBoard(window);
  return defaultHomeBoard(window).filter((placement) => !switchedOff.has(placement.id));
}

/**
 * Whether Reset would leave the board as it is. A board the person arranged
 * is theirs even when it matches the defaults: Reset would let later Octant
 * widgets reach it.
 */
export function isDefaultHomeBoard(customization: HomeCardCustomization): boolean {
  const { board } = customization;
  if (board === null) return true;
  if (board !== undefined) return false;
  const switchedOff = switchedOffBeforeTheBoard(customization);
  return DESKTOP_DEFAULT_BOARD.every((placement) => !switchedOff.has(placement.id));
}

/**
 * Bring back Octant's default board. It writes `null` rather than leaving the
 * board out, since a settings replacement without a board keeps the stored
 * one, and it keeps the activity choices, which are not the board's.
 */
export function resetHomeBoard(customization: HomeCardCustomization): HomeCardCustomization {
  return { ...customization, board: null };
}

export type HomeWidgetAddition =
  | { readonly status: "added"; readonly board: HomeBoardPlacements }
  | { readonly status: "refused"; readonly reason: "already-placed" | "full" };

/**
 * Place a widget at the end of the board at the size it starts at. A board
 * holds each widget once and at most {@link MAX_HOME_CARDS} tiles, as the
 * settings contract does.
 */
export function addHomeWidget(
  board: HomeBoardPlacements,
  widget: { readonly id: HomeWidgetId; readonly defaultSize: HomeWidgetSize },
): HomeWidgetAddition {
  if (board.some((placement) => placement.id === widget.id)) {
    return { status: "refused", reason: "already-placed" };
  }
  if (board.length >= MAX_HOME_CARDS) return { status: "refused", reason: "full" };
  return { status: "added", board: [...board, { id: widget.id, size: widget.defaultSize }] };
}

/** Take a widget off the board; the tiles after it close up in reading order. */
export function removeHomeWidget(
  board: HomeBoardPlacements,
  id: HomeWidgetId,
): HomeBoardPlacements {
  const next = board.filter((placement) => placement.id !== id);
  return next.length === board.length ? board : next;
}

/** Give a placed widget another size, in its place. */
export function resizeHomeWidget(
  board: HomeBoardPlacements,
  id: HomeWidgetId,
  size: HomeWidgetSize,
): HomeBoardPlacements {
  const index = board.findIndex((placement) => placement.id === id);
  if (index === -1 || board[index]?.size === size) return board;
  return board.map((placement, at) => (at === index ? { id: placement.id, size } : placement));
}

/**
 * Put a placed widget at a place in reading order, counted after it leaves
 * its own. A place before the first or after the last is the first or last.
 */
export function moveHomeWidget(
  board: HomeBoardPlacements,
  id: HomeWidgetId,
  toIndex: number,
): HomeBoardPlacements {
  const from = board.findIndex((placement) => placement.id === id);
  const moved = board[from];
  if (moved === undefined) return board;
  const to = Math.min(Math.max(toIndex, 0), board.length - 1);
  if (to === from) return board;
  const next = board.filter((placement) => placement.id !== id);
  next.splice(to, 0, moved);
  return next;
}

/** One board row, in CSS pixels: a Small or Wide tile's height. */
export const HOME_BOARD_ROW_PX = 192;
/** The gap between tiles, in both directions. */
export const HOME_BOARD_GAP_PX = 16;
/** A tile's head: its glyph, name, count and See all. */
export const HOME_TILE_HEAD_PX = 40;
/** One row of a list, two lines tall, so an answer button (28px) fits beside its title. */
export const HOME_TILE_SLOT_PX = 48;

/**
 * Each size's span of the board's columns and rows, and how many list rows or
 * figures' slots its body holds. A tile's box follows from its size and the
 * board's width alone, never from what it holds.
 */
export const HOME_TILE_GEOMETRY: {
  readonly [Size in HomeWidgetSize]: {
    readonly columns: 1 | 2;
    readonly rows: 1 | 2;
    readonly slots: number;
  };
} = {
  small: { columns: 1, rows: 1, slots: 3 },
  wide: { columns: 2, rows: 1, slots: 3 },
  // Two rows and the gap between them; seven slots leave 16px blank at the foot.
  large: { columns: 2, rows: 2, slots: 7 },
};

/** A tile's fixed height, in CSS pixels, at any board width. */
export function homeTileHeightPx(size: HomeWidgetSize): number {
  const { rows } = HOME_TILE_GEOMETRY[size];
  return rows * HOME_BOARD_ROW_PX + (rows - 1) * HOME_BOARD_GAP_PX;
}

/** Find an already-saved pinned Canvas block widget by Canvas and block id. */
export function findPinnedCanvasBlockWidget(
  customization: HomeCardCustomization | undefined,
  canvasId: string,
  blockId: string,
): HomeCustomCanvasBlockWidget | undefined {
  return customization?.customWidgets?.find(
    (widget): widget is HomeCustomCanvasBlockWidget =>
      widget.kind === "canvas-block" &&
      String(widget.canvasId) === String(canvasId) &&
      String(widget.blockId) === String(blockId),
  );
}

export type SaveCustomHomeWidgetResult =
  | {
      readonly status: "saved";
      readonly widget: HomeCustomWidget;
      readonly placed: boolean;
      readonly updated: boolean;
      readonly customization: HomeCardCustomization;
    }
  | { readonly status: "refused"; readonly reason: "limit-reached" };

/**
 * Save a personal widget into `homeCards.customWidgets` (deduplicating canvas
 * block widgets by `canvasId + blockId`) and place it at the end of the Home
 * board when under {@link MAX_HOME_CARDS} tiles. When the board is full, the
 * widget is still saved in Yours without modifying the board.
 */
export function saveCustomHomeWidget(
  customization: HomeCardCustomization,
  window: HomeBoardWindow,
  widget: HomeCustomWidget,
): SaveCustomHomeWidgetResult {
  const existing = customization.customWidgets ?? [];
  const existingIndex = existing.findIndex((candidate) => {
    if (candidate.id === widget.id) return true;
    return (
      widget.kind === "canvas-block" &&
      candidate.kind === "canvas-block" &&
      String(candidate.canvasId) === String(widget.canvasId) &&
      String(candidate.blockId) === String(widget.blockId)
    );
  });
  if (existingIndex === -1 && existing.length >= MAX_HOME_CUSTOM_WIDGETS) {
    return { status: "refused", reason: "limit-reached" };
  }
  const previous = existingIndex === -1 ? undefined : existing[existingIndex];
  const saved: HomeCustomWidget = previous === undefined ? widget : { ...widget, id: previous.id };
  const nextCustomWidgets =
    existingIndex === -1
      ? [...existing, saved]
      : existing.map((candidate, index) => (index === existingIndex ? saved : candidate));

  const currentBoard = homeBoardOf(customization, window);
  const alreadyOnBoard = currentBoard.some((placement) => placement.id === saved.id);
  if (alreadyOnBoard) {
    return {
      status: "saved",
      widget: saved,
      placed: true,
      updated: previous !== undefined,
      customization: {
        ...customization,
        customWidgets: nextCustomWidgets,
      },
    };
  }
  const addition = addHomeWidget(currentBoard, {
    id: saved.id,
    defaultSize: saved.defaultSize,
  });
  if (addition.status === "added") {
    return {
      status: "saved",
      widget: saved,
      placed: true,
      updated: previous !== undefined,
      customization: {
        ...customization,
        board: addition.board,
        customWidgets: nextCustomWidgets,
      },
    };
  }
  return {
    status: "saved",
    widget: saved,
    placed: false,
    updated: previous !== undefined,
    customization: {
      ...customization,
      customWidgets: nextCustomWidgets,
    },
  };
}

/**
 * Remove a personal widget from Yours and take it off the Home board if placed.
 */
export function deleteCustomHomeWidget(
  customization: HomeCardCustomization,
  id: HomeWidgetId,
): HomeCardCustomization {
  const existing = customization.customWidgets ?? [];
  const nextCustomWidgets = existing.filter((widget) => widget.id !== id);
  const nextBoard =
    customization.board === undefined || customization.board === null
      ? customization.board
      : removeHomeWidget(customization.board, id);
  return {
    ...customization,
    ...(nextBoard === undefined ? {} : { board: nextBoard }),
    customWidgets: nextCustomWidgets,
  };
}
