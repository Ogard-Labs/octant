/**
 * The Zen wall: where cards sit when a space arranges itself.
 *
 * A focus zone is read, not decorated. Free placement made every pin land on a
 * stored coordinate, so cards stacked on each other, removing one left a hole,
 * and a window resize left the arrangement behind. The wall derives geometry
 * from the card count and the area it has, so those three cannot happen. A
 * space that wants a hand-made arrangement switches to `arrange` and keeps its
 * stored geometry; nothing here is persisted.
 */
import {
  MIN_ZEN_ELEMENT_HEIGHT,
  MIN_ZEN_ELEMENT_WIDTH,
  type ZenGeometry,
} from "@octant/contracts/zen";

export interface ZenWallArea {
  readonly width: number;
  readonly height: number;
}

/**
 * What a card is, as far as its height goes. A conversation is read, and
 * answered in; a `view` (a terminal, an artifact) is read; an `aside` (notes, a
 * timer, a list, a link) says what it has in little room.
 */
export type ZenWallRole = "aside" | "view" | "conversation";

/** The height a card must have for what waits in it, and the one that shows all of it. */
export interface ZenWallNeed {
  /** The card's place in the order the wall was given. */
  readonly card: number;
  readonly least: number;
  readonly whole: number;
}

export interface ZenWallOptions {
  /**
   * Space between two tiles, and between a tile and the area's edge. It goes
   * down to 8px where the narrowest cards still take more rows than fit.
   */
  readonly gap?: number;
  /**
   * Room the wall leaves at the top and bottom for the surface's own floating
   * chrome. A wall fills the area it is given, so without this the spaces pill
   * and the Navigator bar sit on top of the first and last rows.
   */
  readonly insetTop?: number;
  readonly insetBottom?: number;
  /**
   * Room the wall leaves at its left edge for a panel docked there, so the
   * panel stands beside the cards instead of over the first column.
   */
  readonly insetLeft?: number;
  /** The same at its right edge. */
  readonly insetRight?: number;
  /**
   * The narrowest a card may be before the wall spends a column instead. A
   * thread card is a reading, and a reading needs a measure; three columns on
   * a laptop would leave each one too narrow to read a reply in. More cards
   * than the area has rows for go narrower, so none stands past its foot.
   */
  readonly minTileWidth?: number;
  /** What each card is, in order. Without it every row is as high as the next. */
  readonly roles?: ReadonlyArray<ZenWallRole>;
  /** What must have its height, the one to be served first at the front. */
  readonly needs?: ReadonlyArray<ZenWallNeed>;
}

const DEFAULT_GAP = 16;
const LEAST_GAP = 8;
const DEFAULT_MIN_TILE_WIDTH = 420;

/** Room for an ordinary request under a conversation's title bar. */
const CONVERSATION_HEIGHT = 360;
/** A timer whole: its title bar, its clock and its keys. */
const ASIDE_HEIGHT = 154;

/** Who gives height to a card that needs it, the first to give first, and what each keeps. */
const GIVERS: ReadonlyArray<{ readonly role: ZenWallRole; readonly keeps: number }> = [
  { role: "aside", keeps: MIN_ZEN_ELEMENT_HEIGHT },
  // A terminal's title bar and its last lines.
  { role: "view", keeps: 154 },
  // A conversation's title bar, its composer and a line or two between them.
  { role: "conversation", keeps: 178 },
];

/**
 * Columns the wall would use given room for all of them. Past nine cards the
 * count stops driving the shape: a space holds at most twenty, and a fifth
 * column is narrower than a card can be read at on any window we ship for.
 */
function preferredColumns(count: number): number {
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  return 4;
}

/**
 * How high each row is, from rows of one height. The rows that hold no more than
 * asides give theirs up, down to a whole timer, until every row with a
 * conversation has room for an ordinary request: one that comes then moves
 * nothing. A need its row still falls short of is met by the other rows, the
 * asides' first, or not at all: half a request is worth no other card's room. A
 * row that has met one gives nothing to the next.
 */
function rowHeights(
  height: number,
  rows: ReadonlyArray<ZenWallRole>,
  needs: ReadonlyArray<Omit<ZenWallNeed, "card"> & { readonly row: number }>,
): ReadonlyArray<number> {
  const heights = rows.map(() => height);
  const over = (row: number, keeps: number) => Math.max(0, (heights[row] ?? 0) - keeps);
  const spare = (from: ReadonlyArray<number>, keeps: number) =>
    from.reduce((sum, row) => sum + over(row, keeps), 0);
  /** Takes what is asked for, or all there is, from each row by what it has to spare. */
  const take = (from: ReadonlyArray<number>, keeps: number, asked: number): number => {
    const all = spare(from, keeps);
    const taken = Math.min(all, Math.max(0, asked));
    if (taken === 0) return 0;
    for (const row of from) heights[row] = (heights[row] ?? 0) - (taken * over(row, keeps)) / all;
    return taken;
  };
  const rowsOf = (role: ZenWallRole) => rows.flatMap((held, row) => (held === role ? [row] : []));

  const conversations = rowsOf("conversation");
  const short = Math.max(0, CONVERSATION_HEIGHT - height) * conversations.length;
  const given = take(rowsOf("aside"), ASIDE_HEIGHT, short);
  for (const row of conversations) heights[row] = height + given / conversations.length;

  const met = new Set<number>();
  for (const { row, least, whole } of needs) {
    let has = heights[row] ?? 0;
    const givers = GIVERS.map(({ role, keeps }) => ({
      from: rowsOf(role).filter((giver) => giver !== row && !met.has(giver)),
      keeps,
      // Another conversation gives what the answers need, and no more.
      upTo: role === "conversation" ? least : whole,
    }));
    const most = has + givers.reduce((sum, { from, keeps }) => sum + spare(from, keeps), 0);
    if (most < least) continue;
    if (has < least) {
      for (const { from, keeps, upTo } of givers) has += take(from, keeps, upTo - has);
      heights[row] = has;
    }
    met.add(row);
  }
  return heights;
}

/**
 * Lay `count` cards over `area`, in order. Rows are one height, but for what
 * their cards are and need (`rowHeights`); a short last row spreads its cards
 * across the full width rather than leaving one card beside dead space.
 */
export function planZenWall(
  count: number,
  area: ZenWallArea,
  options: ZenWallOptions = {},
): ReadonlyArray<ZenGeometry> {
  if (count <= 0) return [];
  const gap = options.gap ?? DEFAULT_GAP;
  const minTileWidth = options.minTileWidth ?? DEFAULT_MIN_TILE_WIDTH;
  const insetTop = options.insetTop ?? 0;
  const insetBottom = options.insetBottom ?? 0;
  const insetLeft = options.insetLeft ?? 0;

  const innerWidth = Math.max(0, area.width - gap * 2 - insetLeft - (options.insetRight ?? 0));
  const innerHeight = Math.max(0, area.height - gap * 2 - insetTop - insetBottom);

  const columnsAt = (width: number) => Math.floor((innerWidth + gap) / (width + gap));
  const rowsThatFit = Math.floor((innerHeight + gap) / (MIN_ZEN_ELEMENT_HEIGHT + gap));
  const columns = Math.max(
    1,
    Math.min(preferredColumns(count), columnsAt(minTileWidth)),
    // The columns it takes for the rows to fit, down to the least width of a card.
    Math.min(Math.ceil(count / Math.max(1, rowsThatFit)), columnsAt(MIN_ZEN_ELEMENT_WIDTH)),
  );
  const rows = Math.ceil(count / columns);
  if (rows > rowsThatFit && gap > LEAST_GAP) {
    return planZenWall(count, area, { ...options, gap: LEAST_GAP });
  }
  const rowHeight = Math.max(
    MIN_ZEN_ELEMENT_HEIGHT,
    (innerHeight - gap * (rows - 1)) / Math.max(1, rows),
  );

  const rowOf = (card: number) => Math.floor(card / columns);
  // A row is what its heaviest card is: a timer beside a conversation is as high.
  const roleOf = (row: number): ZenWallRole => {
    const held = options.roles?.slice(row * columns, (row + 1) * columns) ?? [];
    if (held.includes("conversation")) return "conversation";
    return held.length === 0 || held.includes("view") ? "view" : "aside";
  };
  const heights = rowHeights(
    rowHeight,
    Array.from({ length: rows }, (_, row) => roleOf(row)),
    (options.needs ?? []).map(({ card, ...need }) => ({ ...need, row: rowOf(card) })),
  );
  const tops = heights.map((_, row) =>
    heights.slice(0, row).reduce((top, height) => top + height + gap, gap + insetTop),
  );

  const tiles: ZenGeometry[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = rowOf(index);
    const column = index % columns;
    // The last row carries whatever is left, and shares the width between
    // exactly those cards.
    const inThisRow = Math.min(columns, count - row * columns);
    const tileWidth = Math.max(
      MIN_ZEN_ELEMENT_WIDTH,
      (innerWidth - gap * (inThisRow - 1)) / inThisRow,
    );
    tiles.push({
      x: Math.round(gap + insetLeft + column * (tileWidth + gap)),
      y: Math.round(tops[row] ?? 0),
      width: Math.round(tileWidth),
      height: Math.round(heights[row] ?? rowHeight),
    });
  }
  return tiles;
}
