import { planZenWall, type ZenVisibleRegion } from "@octant/domain";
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

export function resizeGeometry(
  geometry: ZenGeometry,
  edge: ZenResizeEdge,
  dx: number,
  dy: number,
): ZenGeometry {
  let { x, y, width, height } = geometry;

  if (edge.includes("e")) {
    width = clamp(width + dx, MIN_ZEN_ELEMENT_WIDTH, MAX_ZEN_ELEMENT_WIDTH);
  }
  if (edge.includes("s")) {
    height = clamp(height + dy, MIN_ZEN_ELEMENT_HEIGHT, MAX_ZEN_ELEMENT_HEIGHT);
  }
  if (edge.includes("w")) {
    const nextWidth = clamp(width - dx, MIN_ZEN_ELEMENT_WIDTH, MAX_ZEN_ELEMENT_WIDTH);
    x += width - nextWidth;
    width = nextWidth;
  }
  if (edge.includes("n")) {
    const nextHeight = clamp(height - dy, MIN_ZEN_ELEMENT_HEIGHT, MAX_ZEN_ELEMENT_HEIGHT);
    y += height - nextHeight;
    height = nextHeight;
  }

  return { x, y, width, height };
}

/** A resized card ends at the desk's edges, with its other edges where they were. */
export function resizeWithinDesk(
  geometry: ZenGeometry,
  desk: { readonly width: number; readonly height: number },
): ZenGeometry {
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

/** The least a squeezed card is drawn at: a conversation's or a terminal's, then a small card's. */
const SQUEEZED_CONVERSATION = { width: 310, height: 240 };
const SQUEEZED_CARD = { width: 150, height: 130 };

function readableWhenSqueezed(before: ZenGeometry, shareX: number, shareY: number): boolean {
  const least =
    before.width >= SQUEEZED_CONVERSATION.width && before.height >= SQUEEZED_CONVERSATION.height
      ? SQUEEZED_CONVERSATION
      : SQUEEZED_CARD;
  return (
    (shareX === 1 || before.width * shareX >= least.width) &&
    (shareY === 1 || before.height * shareY >= least.height)
  );
}

/**
 * The cards as a desk this size shows them. An arrangement that fits is shown
 * as it was left. One made in a larger window is squeezed toward the desk's
 * top left corner, places and sizes by one share, so nothing stands past the
 * edge or under the Navigator bar's row, and no card covers another it did not
 * cover before. Where that would leave a card too small to read, the cards are
 * tiled as Tidy tiles them.
 * Nothing here is stored: the arrangement returns when the window is large
 * again. A card that needs no change is returned as it came.
 */
export function fitDesk(
  elements: ReadonlyArray<ZenElementPayload>,
  desk: { readonly width: number; readonly height: number },
  wall: { readonly insetTop: number; readonly insetBottom: number },
): ReadonlyArray<ZenElementPayload> {
  if (desk.width <= 0 || desk.height <= 0 || elements.length === 0) return elements;
  const right = Math.max(...elements.map(({ geometry }) => geometry.x + geometry.width));
  const bottom = Math.max(...elements.map((element) => element.geometry.y + drawnHeight(element)));
  const inside = elements.every(({ geometry }) => geometry.x >= 0 && geometry.y >= 0);
  if (inside && right <= desk.width && bottom <= desk.height) return elements;

  const shareX = right <= desk.width ? 1 : (desk.width - DESK_EDGE_PX) / right;
  const shareY =
    bottom <= desk.height ? 1 : (desk.height - Math.max(DESK_EDGE_PX, wall.insetBottom)) / bottom;
  const squeezed = elements.every(({ geometry }) => readableWhenSqueezed(geometry, shareX, shareY));
  const tiles = new Map<string, ZenGeometry>();
  if (!squeezed) {
    const ordered = inReadingOrder(elements);
    const planned = planZenWall(ordered.length, desk, {
      ...wall,
      minTileWidth: SQUEEZED_CONVERSATION.width,
    });
    ordered.forEach((element, index) => {
      const tile = planned[index];
      if (tile !== undefined) tiles.set(String(element.elementId), tile);
    });
  }
  return elements.map((element) => {
    const { x, y, width, height } = element.geometry;
    const next = tiles.get(String(element.elementId)) ?? {
      x: x * shareX,
      y: y * shareY,
      width: width * shareX,
      height: height * shareY,
    };
    const sizeX = Math.min(next.width, desk.width);
    const sizeY = element.minimized ? next.height : Math.min(next.height, desk.height);
    const drawn = element.minimized ? ZEN_TITLE_BAR_HEIGHT : sizeY;
    return {
      ...element,
      geometry: {
        x: Math.round(clamp(next.x, 0, Math.max(0, desk.width - sizeX))),
        y: Math.round(clamp(next.y, 0, Math.max(0, desk.height - drawn))),
        width: Math.round(sizeX),
        height: Math.round(sizeY),
      },
    };
  });
}

/** Top to bottom, then left to right: the order the wall fills its tiles in. */
export function inReadingOrder(
  elements: ReadonlyArray<ZenElementPayload>,
): ReadonlyArray<ZenElementPayload> {
  return [...elements].sort(
    (left, right) => left.geometry.y - right.geometry.y || left.geometry.x - right.geometry.x,
  );
}

export function bringElementToFront(
  elements: ReadonlyArray<ZenElementPayload>,
  elementId: ZenElementId,
): ZenElementPayload[] {
  const target = elements.find((el) => el.elementId === elementId);
  if (target === undefined) return [...elements];
  const maxZ = elements.reduce((max, el) => Math.max(max, el.zIndex), 0);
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
