import {
  planZenWall,
  type ZenVisibleRegion,
  type ZenWallOptions,
  type ZenWallRole,
} from "@octant/domain";
import {
  DEFAULT_ZEN_VIEWPORT,
  MAX_ZEN_ELEMENT_HEIGHT,
  MAX_ZEN_ELEMENT_WIDTH,
  MIN_ZEN_ELEMENT_HEIGHT,
  MIN_ZEN_ELEMENT_WIDTH,
  type ZenElementId,
  type ZenElementPayload,
  type ZenGeometry,
  type ZenViewport,
} from "@octant/contracts/zen";

export interface ZenViewportBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export const DEFAULT_ZEN_VIEWPORT_BOUNDS: ZenViewportBounds = {
  minX: 0,
  minY: 0,
  maxX: 10000,
  maxY: 10000,
};

/** A folded card is its title bar alone. */
export const ZEN_TITLE_BAR_HEIGHT = 42;

/** What a squeezed desk leaves between its last card and the window's edge. */
const DESK_EDGE_PX = 16;

const KEYBOARD_NUDGE = 16;
const KEYBOARD_NUDGE_LARGE = 40;

export function translateGeometry(geometry: ZenGeometry, dx: number, dy: number): ZenGeometry {
  return {
    x: geometry.x + dx,
    y: geometry.y + dy,
    width: geometry.width,
    height: geometry.height,
  };
}

export function clampGeometryToBounds(
  geometry: ZenGeometry,
  bounds: ZenViewportBounds = DEFAULT_ZEN_VIEWPORT_BOUNDS,
): ZenGeometry {
  const width = clamp(geometry.width, MIN_ZEN_ELEMENT_WIDTH, MAX_ZEN_ELEMENT_WIDTH);
  const height = clamp(geometry.height, MIN_ZEN_ELEMENT_HEIGHT, MAX_ZEN_ELEMENT_HEIGHT);
  const maxX = Math.max(bounds.minX, bounds.maxX - width);
  const maxY = Math.max(bounds.minY, bounds.maxY - height);
  return {
    x: clamp(geometry.x, bounds.minX, maxX),
    y: clamp(geometry.y, bounds.minY, maxY),
    width,
    height,
  };
}

export function nudgeGeometry(
  geometry: ZenGeometry,
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
  largeStep: boolean,
): ZenGeometry {
  const step = largeStep ? KEYBOARD_NUDGE_LARGE : KEYBOARD_NUDGE;
  switch (key) {
    case "ArrowLeft":
      return translateGeometry(geometry, -step, 0);
    case "ArrowRight":
      return translateGeometry(geometry, step, 0);
    case "ArrowUp":
      return translateGeometry(geometry, 0, -step);
    case "ArrowDown":
      return translateGeometry(geometry, 0, step);
  }
}

export type ZenResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface ZenSize {
  readonly width: number;
  readonly height: number;
}

/** The least a card is stored at, and so the least any card is drawn at. */
const LEAST_CARD: ZenSize = { width: MIN_ZEN_ELEMENT_WIDTH, height: MIN_ZEN_ELEMENT_HEIGHT };

export function resizeGeometry(
  geometry: ZenGeometry,
  edge: ZenResizeEdge,
  dx: number,
  dy: number,
  least: ZenSize = LEAST_CARD,
): ZenGeometry {
  let { x, y, width, height } = geometry;

  if (edge.includes("e")) {
    width = clamp(width + dx, least.width, MAX_ZEN_ELEMENT_WIDTH);
  }
  if (edge.includes("s")) {
    height = clamp(height + dy, least.height, MAX_ZEN_ELEMENT_HEIGHT);
  }
  if (edge.includes("w")) {
    const nextWidth = clamp(width - dx, least.width, MAX_ZEN_ELEMENT_WIDTH);
    x += width - nextWidth;
    width = nextWidth;
  }
  if (edge.includes("n")) {
    const nextHeight = clamp(height - dy, least.height, MAX_ZEN_ELEMENT_HEIGHT);
    y += height - nextHeight;
    height = nextHeight;
  }

  return { x, y, width, height };
}

/** A resized card ends at the desk's edges, with its other edges where they were. */
function resizeWithinDesk(geometry: ZenGeometry, desk: ZenSize): ZenGeometry {
  const x = Math.max(0, geometry.x);
  const y = Math.max(0, geometry.y);
  return {
    x,
    y,
    width: Math.max(
      MIN_ZEN_ELEMENT_WIDTH,
      Math.min(geometry.x + geometry.width, Math.max(desk.width, x)) - x,
    ),
    height: Math.max(
      MIN_ZEN_ELEMENT_HEIGHT,
      Math.min(geometry.y + geometry.height, Math.max(desk.height, y)) - y,
    ),
  };
}

function drawnHeight(element: ZenElementPayload): number {
  return element.minimized ? ZEN_TITLE_BAR_HEIGHT : element.geometry.height;
}

/** The least a conversation, a terminal or an artifact is squeezed to. One kept smaller is a small card. */
const LEAST_READ: ZenSize = { width: 310, height: 240 };
const READ_KINDS: ReadonlySet<ZenElementPayload["kind"]> = new Set([
  "thread",
  "terminal",
  "project-terminal",
  "canvas",
]);

/** The least a squeezed desk draws a card at, and the least a person can size it to there. */
function leastSqueezed({ geometry, kind }: ZenElementPayload): ZenSize {
  return READ_KINDS.has(kind) &&
    geometry.width >= LEAST_READ.width &&
    geometry.height >= LEAST_READ.height
    ? LEAST_READ
    : LEAST_CARD;
}

/**
 * The height a request takes under its card's title bar: with its question and
 * its answers in view and its long part scrolling, and with nothing of it cut.
 *
 * It may follow from the card's width, never from its height or from whether the
 * request is drawn: the desk gives the card its height by this, and would be
 * drawn without end.
 */
export interface ZenRequestRoom {
  readonly least: number;
  readonly whole: number;
}

/** What the conversations that wait for the person take, by card, the one that has waited longest first. */
export type ZenRequestRooms = ReadonlyMap<string, ZenRequestRoom>;

const NO_REQUESTS: ZenRequestRooms = new Map();

/** What a window holds of a desk, while the window keeps its size and the space its cards. */
export interface ZenHeldDesk {
  /** The size and the cards the desk was drawn for. */
  readonly key: string;
  /** The cards the window knows: those it drew first, and each since that stood whole in it. Any other is new. */
  readonly seen: ReadonlySet<string>;
  /** How far the arrangement reached, so moving its outermost card in moves no other. */
  readonly reach: ZenSize;
  readonly tiled: boolean;
  /** Where a person put the cards they moved or sized on a tiled desk. */
  readonly places: ReadonlyMap<string, ZenGeometry>;
  /** The room a tiled desk was asked for by its requests, kept once one is answered. */
  readonly rooms: ZenRequestRooms;
}

/** The desks one window holds, by space. */
export type ZenHeldDesks = ReadonlyMap<string, ZenHeldDesk>;

/** A space's cards as one window draws them, and what a move made there means. */
export interface ZenDeskView {
  readonly elements: ReadonlyArray<ZenElementPayload>;
  /** The share of the arrangement's width and height the cards are drawn at. */
  readonly shareX: number;
  readonly shareY: number;
  /** True where a card's place is this window's own, and none in the arrangement. */
  readonly tiled: boolean;
  /** How far a card may stand in the arrangement: to its outermost edges, or to the window's. */
  readonly reach: ZenSize;
  /** How far a card may be moved here: `reach`, or the window's edges on a tiled desk. */
  readonly room: ZenSize;
  readonly held: ZenHeldDesk | undefined;
}

/** The cards as they come, in a window that need not squeeze them. */
export function wholeDesk(
  elements: ReadonlyArray<ZenElementPayload>,
  desk: ZenSize,
  held?: ZenHeldDesk,
): ZenDeskView {
  // Before the surface is measured a card may stand anywhere one can be stored.
  const { maxX: width, maxY: height } = DEFAULT_ZEN_VIEWPORT_BOUNDS;
  const room = desk.width > 0 && desk.height > 0 ? desk : { width, height };
  return { elements, shareX: 1, shareY: 1, tiled: false, reach: room, room, held };
}

/**
 * The cards as a desk this size shows them. An arrangement that fits is shown
 * as it was left. One made in a larger window is squeezed toward the desk's
 * top left corner, places and sizes by one share, so nothing stands past the
 * edge or under the Navigator bar's row, and no card covers another it did not
 * cover before. Where that would leave a card too small to read, the cards are
 * tiled as Tidy tiles them.
 *
 * Nothing here is stored: the arrangement returns when the window is large
 * again. A card moved on a squeezed desk moves in the arrangement by the same
 * share, and alone: the shares are computed from how far the arrangement
 * reached when it was first drawn here, so the other cards stay where they
 * are. A place on a tiled desk says nothing about the arrangement, so `held`
 * keeps it for this window, until the window's size or the space's cards
 * change.
 *
 * A tile too low for the request its conversation waits with (`waiting`) is made
 * higher where the other rows can spare it, and a squeezed desk is tiled where
 * its tiles show more of the requests. Both stay when the request is answered,
 * so nothing moves under the pointer that answered it, unless that gives another
 * request room for its answers. Once a person has placed a card on a tiled desk
 * no request moves one.
 *
 * A window keeps what it now holds and draws again for it, so every drawing is
 * final: drawn again with the `held` it returns, the desk returns that very
 * object and the same cards. A drawing that held something new each time would
 * be followed by another without end.
 */
export function fitDesk(
  elements: ReadonlyArray<ZenElementPayload>,
  desk: ZenSize,
  wall: { readonly insetTop: number; readonly insetBottom: number },
  held?: ZenHeldDesk,
  waiting: ZenRequestRooms = NO_REQUESTS,
): ZenDeskView {
  if (desk.width <= 0 || desk.height <= 0) return wholeDesk(elements, desk, held);
  const cards = elements.map(({ elementId }) => String(elementId)).sort();
  const key = [desk.width, desk.height, ...cards].join(" ");
  const kept = held?.key === key ? held : undefined;

  const from = kept?.reach ?? desk;
  const reach = {
    width: Math.max(from.width, ...elements.map(({ geometry }) => geometry.x + geometry.width)),
    height: Math.max(
      from.height,
      ...elements.map((element) => element.geometry.y + drawnHeight(element)),
    ),
  };
  const foot = Math.max(DESK_EDGE_PX, wall.insetBottom);
  const sharesOf = ({ width, height }: ZenSize) => ({
    shareX: width === desk.width ? 1 : (desk.width - DESK_EDGE_PX) / width,
    shareY: height === desk.height ? 1 : (desk.height - foot) / height,
  });
  const shares = sharesOf(reach);
  const before = sharesOf(from);
  const sameShares = before.shareX === shares.shareX && before.shareY === shares.shareY;
  const squeeze = (element: ZenElementPayload) => ({
    ...element,
    geometry: drawnPlace(shares, element.geometry),
  });
  const tiled =
    kept !== undefined && (sameShares || kept.places.size > 0)
      ? kept.tiled
      : !readableWhenSqueezed(elements, squeeze);
  const drawn = kept ?? {
    key,
    // A new card past the edge of a small window stays new, so that a larger
    // one gives it a place (`placeArrivals`).
    seen: new Set([
      ...(held?.seen ?? []),
      ...elements
        .filter((element) => held === undefined || standsWhole(element, desk))
        .map(({ elementId }) => String(elementId)),
    ]),
    reach,
    tiled,
    places: new Map(),
    rooms: NO_REQUESTS,
  };

  const ordered = inReadingOrder(elements);
  const tile = (on: ZenHeldDesk): ZenDeskView => {
    const tiles = tileCards(ordered, desk, wall, on.rooms);
    return {
      tiled: true,
      shareX: 1,
      shareY: 1,
      reach,
      room: desk,
      held: on,
      elements: elements.map((element) => {
        const geometry =
          on.places.get(String(element.elementId)) ??
          tiles[ordered.indexOf(element)] ??
          element.geometry;
        return { ...element, geometry: standWithin({ ...element, geometry }, desk) };
      }),
    };
  };
  if (tiled) {
    const still = tile(drawn);
    if (drawn.places.size > 0) return still;
    const shared = tile(holdRequests(drawn, waiting));
    const asksAnew = [...waiting].some(([card, room]) => !sameRoom(drawn.rooms.get(card), room));
    const showsMore = requestsShown(shared, waiting) > requestsShown(still, waiting);
    return asksAnew || showsMore ? shared : still;
  }

  const view = { tiled, ...shares, reach, room: reach, held: drawn };
  if (shares.shareX === 1 && shares.shareY === 1) return { ...view, elements };
  const squeezed = { ...view, elements: elements.map(squeeze) };
  const shown = requestsShown(squeezed, waiting);
  if (shown === waiting.size) return squeezed;
  const onTiles = tile({ ...drawn, reach, tiled: true, rooms: waiting });
  return requestsShown(onTiles, waiting) > shown ? onTiles : squeezed;
}

/** How many of the requests that wait stand in a card high enough for their answers. */
function requestsShown({ elements }: ZenDeskView, waiting: ZenRequestRooms): number {
  return elements.filter((card) => {
    const room = waiting.get(String(card.elementId));
    return room !== undefined && drawnHeight(card) >= ZEN_TITLE_BAR_HEIGHT + room.least;
  }).length;
}

/**
 * A tiled desk with the rooms its tiles are held at: those of the requests that
 * wait now, as they came, so a later one never takes the height of an earlier
 * one's tile, and behind them those already answered.
 */
function holdRequests(desk: ZenHeldDesk, waiting: ZenRequestRooms): ZenHeldDesk {
  const stood = [...desk.rooms];
  const rooms = new Map([...waiting, ...stood.filter(([card]) => !waiting.has(card))]);
  const same = [...rooms].every(([card, room], index) => {
    const [stoodCard, stoodRoom] = stood[index] ?? [];
    return stoodCard === card && sameRoom(stoodRoom, room);
  });
  return same && rooms.size === stood.length ? desk : { ...desk, rooms };
}

function sameRoom(left: ZenRequestRoom | undefined, right: ZenRequestRoom): boolean {
  return left?.least === right.least && left.whole === right.whole;
}

/**
 * Cards tiled into the room a desk has, in the order they are given. The
 * conversations are the ones a person must be able to read and answer in, so
 * the light cards give their rows' height to them.
 *
 * Every tile is made here, the desk's own and Tidy's, so the two agree on how
 * narrow a column may be before there is one fewer.
 */
export function tileCards(
  cards: ReadonlyArray<ZenElementPayload>,
  desk: ZenSize,
  wall: Omit<ZenWallOptions, "minTileWidth" | "roles" | "needs">,
  rooms: ZenRequestRooms = NO_REQUESTS,
): ReadonlyArray<ZenGeometry> {
  return planZenWall(cards.length, desk, {
    ...wall,
    minTileWidth: LEAST_READ.width,
    roles: cards.map(({ kind }): ZenWallRole => {
      if (kind === "thread") return "conversation";
      return READ_KINDS.has(kind) ? "view" : "aside";
    }),
    needs: [...rooms].flatMap(([id, { least, whole }]) => {
      const card = cards.findIndex(({ elementId }) => String(elementId) === id);
      if (card < 0) return [];
      return [{ card, least: ZEN_TITLE_BAR_HEIGHT + least, whole: ZEN_TITLE_BAR_HEIGHT + whole }];
    }),
  });
}

/**
 * The same tiles beside the desk's browser window, which no card can be drawn
 * over: the page in it is the system's own view and lies above them all. Where
 * the room beside it is too small to hold every card, they take the whole desk.
 */
export function tileCardsBesideBrowser(
  cards: ReadonlyArray<ZenElementPayload>,
  desk: ZenSize,
  wall: Omit<ZenWallOptions, "minTileWidth" | "roles" | "needs">,
  rooms: ZenRequestRooms,
  browser: { readonly left: number; readonly right: number } | undefined,
): ReadonlyArray<ZenGeometry> {
  if (browser !== undefined) {
    const before = browser.left;
    const after = desk.width - browser.right;
    const beside = tileCards(
      cards,
      desk,
      before >= after
        ? { ...wall, insetRight: desk.width - browser.left }
        : { ...wall, insetLeft: browser.right },
      rooms,
    );
    const foot = desk.height - (wall.insetBottom ?? 0);
    if (
      Math.max(before, after) >= LEAST_READ.width + 2 * DESK_EDGE_PX &&
      beside.every((tile) => tile.y + tile.height <= foot)
    )
      return beside;
  }
  return tileCards(cards, desk, wall, rooms);
}

/**
 * True where every squeezed card can still be read, and no folded card, whose
 * title bar is never squeezed, covers one it stood clear of.
 */
function readableWhenSqueezed(
  elements: ReadonlyArray<ZenElementPayload>,
  squeeze: (element: ZenElementPayload) => ZenElementPayload,
): boolean {
  return elements.every((element) => {
    const card = squeeze(element);
    const least = leastSqueezed(element);
    return (
      card.geometry.width >= least.width &&
      card.geometry.height >= least.height &&
      (!card.minimized ||
        elements.every((other) => !covers(card, squeeze(other)) || covers(element, other)))
    );
  });
}

function covers(left: ZenElementPayload, right: ZenElementPayload): boolean {
  return (
    left.geometry.x < right.geometry.x + right.geometry.width &&
    right.geometry.x < left.geometry.x + left.geometry.width &&
    left.geometry.y < right.geometry.y + drawnHeight(right) &&
    right.geometry.y < left.geometry.y + drawnHeight(left)
  );
}

/**
 * Where a place in the arrangement is drawn on a desk. Sizes are cut to whole
 * pixels and never rounded up, so cards that touch are not drawn over each other.
 */
export function drawnPlace(
  { shareX, shareY }: Pick<ZenDeskView, "shareX" | "shareY">,
  { x, y, width, height }: ZenGeometry,
): ZenGeometry {
  const at = (edge: number, share: number) => (share === 1 ? edge : Math.round(edge * share));
  const cut = (side: number, share: number) =>
    share === 1 ? side : Math.floor(side * share + 1e-6);
  return {
    x: at(x, shareX),
    y: at(y, shareY),
    width: cut(width, shareX),
    height: cut(height, shareY),
  };
}

/**
 * The place a card has once it is carried this far across the window. `card`
 * stands at its own place, which on a squeezed desk is the arrangement's.
 */
export function carryCard(
  view: ZenDeskView,
  card: ZenElementPayload,
  dx: number,
  dy: number,
): ZenGeometry {
  const geometry = translateGeometry(
    card.geometry,
    Math.round(dx / view.shareX),
    Math.round(dy / view.shareY),
  );
  return standWithin({ ...card, geometry }, view.room);
}

/** The place a card has once an edge or corner is pulled this far, read as `carryCard` reads it. */
export function sizeCard(
  view: ZenDeskView,
  card: ZenElementPayload,
  edge: ZenResizeEdge,
  dx: number,
  dy: number,
): ZenGeometry {
  const squeezed = leastSqueezed(card);
  const least = (side: "width" | "height", share: number) =>
    share === 1
      ? LEAST_CARD[side]
      : Math.min(card.geometry[side], Math.ceil(squeezed[side] / share));
  const sized = resizeGeometry(
    card.geometry,
    edge,
    Math.round(dx / view.shareX),
    Math.round(dy / view.shareY),
    { width: least("width", view.shareX), height: least("height", view.shareY) },
  );
  const within = resizeWithinDesk(sized, view.room);
  // Of a folded card only the title bar stands here. Its height waits for it to open.
  const { y, height } = card.minimized ? card.geometry : within;
  return clampGeometryToBounds({ ...within, y, height });
}

/** What the window holds once a card on its desk has been given a new place. */
export function holdPlace(
  { held, reach, tiled }: ZenDeskView,
  elementId: ZenElementId,
  place: ZenGeometry,
): ZenHeldDesk | undefined {
  if (held === undefined) return undefined;
  const places = tiled ? new Map(held.places).set(String(elementId), place) : held.places;
  return { ...held, reach, tiled, places };
}

/** A card's place with the whole of it inside the room, or its title bar when it is folded. */
export function standWithin(card: ZenElementPayload, room: ZenSize): ZenGeometry {
  return clampGeometryToBounds(card.geometry, {
    minX: 0,
    minY: 0,
    maxX: room.width,
    maxY: room.height + card.geometry.height - drawnHeight(card),
  });
}

/** True where the whole of a card, or its title bar when it is folded, is inside the room. */
export function standsWhole(card: ZenElementPayload, room: ZenSize): boolean {
  const { x, y, width } = card.geometry;
  return x + width <= room.width && y + drawnHeight(card) <= room.height;
}

/** How far a card steps from one with its corner on the same spot, as the host steps a new one. */
const STEP_ASIDE = 32;

/**
 * The new cards on a desk that would stand past the window's edge, each at the
 * nearest place that is whole inside it, and above the Navigator bar, which
 * hides what stands under it, where the card is low enough. The host puts a
 * space's next card below the last ones and knows no window, and the whole desk
 * would be squeezed or tiled for that one. A card may stand over others, and
 * steps aside from one with its corner on that very spot, which it would hide:
 * right and up to the top right corner, then back along the top edge. No two
 * cards then have one corner, but one can still be out of sight behind the
 * others until the desk is tidied.
 *
 * There are none where a card the window knows stands past the edge: that desk
 * was arranged in a larger window, and is fitted to this one. A new card keeps
 * the place it came with there, until the window has room for the others.
 */
export function placeArrivals(
  elements: ReadonlyArray<ZenElementPayload>,
  desk: ZenSize,
  wall: { readonly insetBottom: number },
  held: ZenHeldDesk | undefined,
): ReadonlyArray<ZenElementPayload> {
  if (held === undefined || desk.width <= 0 || desk.height <= 0) return [];
  const past = elements.filter((card) => !standsWhole(card, desk));
  if (past.some(({ elementId }) => held.seen.has(String(elementId)))) return [];

  const above = { width: desk.width, height: desk.height - wall.insetBottom };
  const corners = elements.filter((card) => !past.includes(card)).map(({ geometry }) => geometry);
  return past.flatMap((card) => {
    const room = drawnHeight(card) <= above.height ? above : desk;
    const at = (x: number, y: number) =>
      standWithin({ ...card, geometry: { ...card.geometry, x, y } }, room);
    let geometry = at(card.geometry.x, card.geometry.y);
    let across = STEP_ASIDE;
    const taken = () => corners.some(({ x, y }) => x === geometry.x && y === geometry.y);
    for (let step = 0; step < elements.length && taken(); step += 1) {
      const aside = at(geometry.x + across, geometry.y - STEP_ASIDE);
      if (aside.x === geometry.x && aside.y === geometry.y) across = -STEP_ASIDE;
      geometry = at(geometry.x + across, geometry.y - STEP_ASIDE);
    }
    const placed = { ...card, geometry };
    // One larger than the window has no such place, and a locked one keeps its own.
    if (card.locked || !standsWhole(placed, desk)) return [];
    corners.push(geometry);
    return [placed];
  });
}

/** Top to bottom, then left to right: the order the wall fills its tiles in. */
export function inReadingOrder(
  elements: ReadonlyArray<ZenElementPayload>,
): ReadonlyArray<ZenElementPayload> {
  return [...elements].sort(
    (left, right) =>
      left.geometry.y - right.geometry.y ||
      left.geometry.x - right.geometry.x ||
      // Cards on one spot keep one order, whichever of them is in front.
      String(left.elementId).localeCompare(String(right.elementId)),
  );
}

/** Raises a card over the others. One already in front of them all is left as it is. */
export function bringElementToFront(
  elements: ReadonlyArray<ZenElementPayload>,
  elementId: ZenElementId,
): ZenElementPayload[] {
  const target = elements.find((el) => el.elementId === elementId);
  if (target === undefined) return [...elements];
  const maxZ = elements.reduce((max, el) => (el === target ? max : Math.max(max, el.zIndex)), 0);
  if (target.zIndex > maxZ) return [...elements];
  const nextZ = Math.min(maxZ + 1, 1000);
  return elements.map((el) => (el.elementId === elementId ? { ...el, zIndex: nextZ } : el));
}

export function computeZoomToFit(
  elements: ReadonlyArray<ZenElementPayload>,
  viewportSize: { readonly width: number; readonly height: number },
  padding: number,
): ZenViewport {
  if (elements.length === 0) {
    return { ...DEFAULT_ZEN_VIEWPORT };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const element of elements) {
    if (element.minimized) continue;
    const { x, y, width, height } = element.geometry;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { ...DEFAULT_ZEN_VIEWPORT };
  }

  const contentWidth = Math.max(1, maxX - minX);
  const contentHeight = Math.max(1, maxY - minY);
  const availableWidth = Math.max(1, viewportSize.width - padding * 2);
  const availableHeight = Math.max(1, viewportSize.height - padding * 2);
  const scale = clamp(
    Math.min(availableWidth / contentWidth, availableHeight / contentHeight),
    0.1,
    5,
  );
  const panX = padding + (availableWidth - contentWidth * scale) / 2 - minX * scale;
  const panY = padding + (availableHeight - contentHeight * scale) / 2 - minY * scale;
  return {
    panX: clamp(panX, -10000, 10000),
    panY: clamp(panY, -10000, 10000),
    scale,
  };
}

/**
 * The whole placeable space, used before the surface has been measured.
 *
 * A zero-sized surface means the first render has not laid out yet, not that
 * the reader can see nothing — freezing every card on that frame would tear
 * down streams a moment after opening them.
 */
export const DEFAULT_ZEN_VISIBLE_REGION: ZenVisibleRegion = {
  x: DEFAULT_ZEN_VIEWPORT_BOUNDS.minX,
  y: DEFAULT_ZEN_VIEWPORT_BOUNDS.minY,
  width: DEFAULT_ZEN_VIEWPORT_BOUNDS.maxX - DEFAULT_ZEN_VIEWPORT_BOUNDS.minX,
  height: DEFAULT_ZEN_VIEWPORT_BOUNDS.maxY - DEFAULT_ZEN_VIEWPORT_BOUNDS.minY,
};

/** Invert the canvas pan and zoom to say which part of the space is on screen. */
export function computeVisibleRegion(
  viewport: ZenViewport,
  surfaceSize: { readonly width: number; readonly height: number },
): ZenVisibleRegion {
  if (surfaceSize.width <= 0 || surfaceSize.height <= 0 || viewport.scale <= 0) {
    return DEFAULT_ZEN_VISIBLE_REGION;
  }
  return {
    x: -viewport.panX / viewport.scale,
    y: -viewport.panY / viewport.scale,
    width: surfaceSize.width / viewport.scale,
    height: surfaceSize.height / viewport.scale,
  };
}

export interface OptimisticSpaceSlice {
  readonly version: number;
  readonly elements: ReadonlyArray<ZenElementPayload>;
}

export function reconcileOptimisticSpace<T extends OptimisticSpaceSlice>(local: T, server: T): T {
  if (server.version > local.version) {
    return server;
  }
  return local;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
