import { describe, expect, it } from "vitest";
import type { ZenElementPayload, ZenGeometry, ZenViewport } from "@octant/contracts/zen";
import { MIN_ZEN_ELEMENT_HEIGHT, MIN_ZEN_ELEMENT_WIDTH } from "@octant/contracts/zen";
import type { AggregateVersion } from "@octant/contracts/events";
import {
  bringElementToFront,
  carryCard,
  clampGeometryToBounds,
  computeVisibleRegion,
  computeZoomToFit,
  DEFAULT_ZEN_VIEWPORT_BOUNDS,
  DEFAULT_ZEN_VISIBLE_REGION,
  fitDesk,
  holdPlace,
  inReadingOrder,
  nudgeGeometry,
  placeArrivals,
  reconcileOptimisticSpace,
  resizeGeometry,
  sizeCard,
  tileCards,
  tileCardsBesideBrowser,
  translateGeometry,
  ZEN_TITLE_BAR_HEIGHT,
  type ZenHeldDesk,
  type ZenRequestRoom,
  type ZenRequestRooms,
} from "./zenGeometry";

const baseGeo = (overrides: Partial<ZenGeometry> = {}): ZenGeometry => ({
  x: 100,
  y: 80,
  width: 320,
  height: 200,
  ...overrides,
});

function notesElement(
  id: string,
  zIndex: number,
  geometry: ZenGeometry = baseGeo(),
): ZenElementPayload {
  return {
    elementId: id as ZenElementPayload["elementId"],
    kind: "notes",
    widgetVersion: 0 as AggregateVersion,
    content: "hello",
    geometry,
    zIndex,
    minimized: false,
    locked: false,
  };
}

function threadElement(id: string, zIndex: number, geometry: ZenGeometry): ZenElementPayload {
  return {
    elementId: id as ZenElementPayload["elementId"],
    kind: "thread",
    sourceContext: {
      hostId: "local-host",
      mode: "chat",
      projectId: null,
      threadKind: "chat",
      threadId: "00000000-0000-4000-8000-000000000931",
    } as never,
    geometry,
    zIndex,
    minimized: false,
    locked: false,
  };
}

describe("zenGeometry", () => {
  it("translates geometry without changing size", () => {
    expect(translateGeometry(baseGeo(), 40, -20)).toEqual({
      x: 140,
      y: 60,
      width: 320,
      height: 200,
    });
  });

  it("clamps translated geometry into non-negative bounds", () => {
    expect(clampGeometryToBounds(baseGeo({ x: -50, y: -10 }), DEFAULT_ZEN_VIEWPORT_BOUNDS)).toEqual(
      {
        x: 0,
        y: 0,
        width: 320,
        height: 200,
      },
    );
  });

  it("nudges geometry for keyboard move steps", () => {
    expect(nudgeGeometry(baseGeo(), "ArrowRight", false)).toEqual(baseGeo({ x: 116 }));
    expect(nudgeGeometry(baseGeo(), "ArrowUp", true)).toEqual(baseGeo({ y: 40 }));
  });

  it("resizes from edges while respecting minimum size", () => {
    expect(resizeGeometry(baseGeo({ width: 220, height: 120 }), "se", 10, 15)).toEqual(
      baseGeo({ width: 230, height: 135 }),
    );
    expect(resizeGeometry(baseGeo({ width: 220, height: 120 }), "nw", 50, 50)).toEqual({
      x: 120,
      y: 100,
      width: 200,
      height: 100,
    });
  });

  it("brings a focused element to the front without colliding z-index", () => {
    const elements = [notesElement("a", 1), notesElement("b", 2), notesElement("c", 3)];
    const next = bringElementToFront(elements, "a" as ZenElementPayload["elementId"]);
    expect(next.map((el) => ({ id: el.elementId, z: el.zIndex }))).toEqual([
      { id: "a", z: 4 },
      { id: "b", z: 2 },
      { id: "c", z: 3 },
    ]);
  });

  it("leaves a card that is already in front as it is, so pressing it changes nothing", () => {
    const elements = [notesElement("a", 1), notesElement("b", 2)];
    expect(bringElementToFront(elements, "b" as ZenElementPayload["elementId"])).toEqual(elements);
    const level = [notesElement("a", 2), notesElement("b", 2)];
    expect(bringElementToFront(level, "b" as ZenElementPayload["elementId"])[1]?.zIndex).toBe(3);
  });

  it("reads cards on one spot in one order, whichever is in front", () => {
    const [first, second] = [notesElement("a", 1), notesElement("b", 2)];
    const order = (elements: ReadonlyArray<ZenElementPayload>) =>
      inReadingOrder(elements).map(({ elementId }) => String(elementId));
    expect(order([first, second])).toEqual(["a", "b"]);
    expect(order([second, first])).toEqual(["a", "b"]);
  });

  it("computes zoom-to-fit for visible elements", () => {
    const elements = [
      notesElement("a", 1, baseGeo({ x: 0, y: 0, width: 400, height: 200 })),
      notesElement("b", 2, baseGeo({ x: 400, y: 200, width: 400, height: 200 })),
    ];
    const viewport = computeZoomToFit(elements, { width: 800, height: 600 }, 40);
    expect(viewport.scale).toBeLessThanOrEqual(1);
    expect(viewport.scale).toBeGreaterThan(0.1);
    expect(Number.isFinite(viewport.panX)).toBe(true);
    expect(Number.isFinite(viewport.panY)).toBe(true);
  });

  it("returns the default viewport when zoom-to-fit has no elements", () => {
    const viewport: ZenViewport = computeZoomToFit([], { width: 800, height: 600 }, 40);
    expect(viewport).toEqual({ panX: 0, panY: 0, scale: 1 });
  });

  it("reconciles optimistic local space against a newer server snapshot", () => {
    const local = {
      version: 2,
      elements: [notesElement("a", 1, baseGeo({ x: 10 }))],
    };
    const server = {
      version: 3,
      elements: [notesElement("a", 1, baseGeo({ x: 90 }))],
    };
    expect(reconcileOptimisticSpace(local, server).elements[0]?.geometry.x).toBe(90);
    expect(reconcileOptimisticSpace(local, server).version).toBe(3);
  });

  it("keeps optimistic local space when versions still match", () => {
    const local = {
      version: 2,
      elements: [notesElement("a", 1, baseGeo({ x: 10 }))],
    };
    const server = {
      version: 2,
      elements: [notesElement("a", 1, baseGeo({ x: 90 }))],
    };
    expect(reconcileOptimisticSpace(local, server).elements[0]?.geometry.x).toBe(10);
  });
});

describe("tileCardsBesideBrowser", () => {
  const cards = ["1", "2", "3", "4"].map((id) => notesElement(id, 1));
  const insets = { insetTop: 56, insetBottom: 88 };
  const none: ZenRequestRooms = new Map();

  it("keeps every card clear of the browser, on whichever side it stands", () => {
    const desk = { width: 1600, height: 900 };
    for (const tile of tileCardsBesideBrowser(cards, desk, insets, none, {
      left: 1104,
      right: 1584,
    }))
      expect(tile.x + tile.width).toBeLessThan(1104);
    for (const tile of tileCardsBesideBrowser(cards, desk, insets, none, { left: 16, right: 496 }))
      expect(tile.x).toBeGreaterThan(496);
  });

  it("takes the whole desk where the room beside the browser cannot hold the cards", () => {
    const desk = { width: 760, height: 600 };
    expect(tileCardsBesideBrowser(cards, desk, insets, none, { left: 264, right: 744 })).toEqual(
      tileCards(cards, desk, insets, none),
    );
  });
});

describe("fitDesk", () => {
  const insets = { insetTop: 56, insetBottom: 88 };
  /** Two conversations and a third over two small cards and a list, 1552 wide and 804 tall. */
  const desk = [
    threadElement("thread", 1, { x: 48, y: 72, width: 492, height: 480 }),
    threadElement("other", 2, { x: 556, y: 72, width: 492, height: 480 }),
    threadElement("third", 3, { x: 1064, y: 72, width: 488, height: 300 }),
    notesElement("timer", 4, { x: 1064, y: 388, width: 236, height: 164 }),
    notesElement("note", 5, { x: 1316, y: 388, width: 236, height: 164 }),
    notesElement("list", 6, { x: 48, y: 568, width: 492, height: 236 }),
  ];
  /** The desk is squeezed in the first, and too small for its small cards in the second. */
  const SMALLER = { width: 1400, height: 780 };
  const TOO_SMALL = { width: 1280, height: 800 };

  const standing = ({ geometry, minimized }: ZenElementPayload) => ({
    ...geometry,
    height: minimized ? ZEN_TITLE_BAR_HEIGHT : geometry.height,
  });
  /** Which cards stand over which, by more than this many pixels both ways. */
  const covering = (elements: ReadonlyArray<ZenElementPayload>, by = 0) =>
    elements.flatMap((left, index) =>
      elements
        .slice(index + 1)
        .filter((right) => {
          const [a, b] = [standing(left), standing(right)];
          return (
            Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > by &&
            Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > by
          );
        })
        .map((right) => `${String(left.elementId)} over ${String(right.elementId)}`),
    );
  const card = (elements: ReadonlyArray<ZenElementPayload>, id: string) => {
    const found = elements.find(({ elementId }) => String(elementId) === id);
    if (found === undefined) throw new Error(`No ${id} on the desk.`);
    return found;
  };
  const place = (elements: ReadonlyArray<ZenElementPayload>, id: string) =>
    card(elements, id).geometry;
  const stored = (id: string, geometry: ZenGeometry) =>
    desk.map((element) => (String(element.elementId) === id ? { ...element, geometry } : element));

  it("shows an arrangement that fits exactly as it was left", () => {
    expect(fitDesk(desk, { width: 1600, height: 1000 }, insets).elements).toBe(desk);
    expect(fitDesk(desk, { width: 0, height: 0 }, insets).elements).toBe(desk);
  });

  it.each([
    [1500, 940],
    [1400, 780],
    [1280, 800],
    [1024, 768],
    [900, 600],
    [760, 800],
  ])("brings every card inside a %d by %d window, none over another", (width, height) => {
    const shown = fitDesk(desk, { width, height }, insets).elements;
    for (const { geometry, kind } of shown) {
      expect(geometry.x).toBeGreaterThanOrEqual(0);
      expect(geometry.y).toBeGreaterThanOrEqual(0);
      expect(geometry.x + geometry.width).toBeLessThanOrEqual(width);
      expect(geometry.y + geometry.height).toBeLessThanOrEqual(height);
      // No card is drawn under the least one may be stored at.
      expect(geometry.width).toBeGreaterThanOrEqual(
        kind === "thread" ? 310 : MIN_ZEN_ELEMENT_WIDTH,
      );
      expect(geometry.height).toBeGreaterThanOrEqual(MIN_ZEN_ELEMENT_HEIGHT);
    }
    expect(covering(shown)).toEqual([]);
  });

  it("keeps the arrangement's shape while the cards can still be read, and tiles them after that", () => {
    const squeezed = fitDesk(desk, { width: 1400, height: 900 }, insets);
    expect(squeezed.tiled).toBe(false);
    const [thread, other, third] = squeezed.elements.map(({ geometry }) => geometry);
    expect(thread?.width).toBe(other?.width);
    expect(thread?.y).toBe(third?.y);
    // The window is tall enough, so no card gives up height.
    expect(thread?.height).toBe(480);

    // The timer would be 192 wide here, less than a card can be stored at.
    expect(fitDesk(desk, TOO_SMALL, insets).tiled).toBe(true);
  });

  it.each([
    [760, 800, 18],
    // The app's smallest window holds all the cards a space can.
    [900, 600, 20],
    [1024, 768, 20],
    [1280, 800, 20],
    [1440, 900, 20],
  ])("draws the tiles Tidy makes in a %d by %d window, up to %d cards", (width, height, most) => {
    for (let count = 2; count <= most; count += 1) {
      const large = Array.from({ length: count }, (_, index) =>
        threadElement(`thread-${String(index).padStart(2, "0")}`, index + 1, {
          x: 40 + (index % 2) * 4000,
          y: 80 + Math.floor(index / 2) * 520,
          width: 700,
          height: 500,
        }),
      );
      const shown = fitDesk(large, { width, height }, insets);
      expect(shown.tiled).toBe(true);
      expect(tileCards(inReadingOrder(shown.elements), { width, height }, insets)).toEqual(
        inReadingOrder(shown.elements).map(({ geometry }) => geometry),
      );
    }
  });

  it("leaves a folded card at the foot of the desk, where only its title bar stands", () => {
    const folded = [
      { ...notesElement("folded", 1, baseGeo({ y: 850, height: 400 })), minimized: true },
    ];
    expect(fitDesk(folded, { width: 1200, height: 900 }, insets).elements).toBe(folded);
  });

  it("tiles the cards where a folded one, whose bar is never squeezed, would cover the next", () => {
    const under = (gap: number) => [
      { ...notesElement("folded", 1, { x: 40, y: 80, width: 600, height: 400 }), minimized: true },
      notesElement("under", 2, {
        x: 40,
        y: 80 + ZEN_TITLE_BAR_HEIGHT + gap,
        width: 600,
        height: 900 - gap,
      }),
    ];
    const window = { width: 800, height: 900 };
    expect(fitDesk(under(16), window, insets).tiled).toBe(false);
    expect(covering(fitDesk(under(16), window, insets).elements)).toEqual([]);
    expect(fitDesk(under(4), window, insets).tiled).toBe(true);
    expect(covering(fitDesk(under(4), window, insets).elements)).toEqual([]);
  });

  it("moves a card in the arrangement by the share it is drawn at, and no other", () => {
    const view = fitDesk(desk, SMALLER, insets);
    const moved = stored("note", carryCard(view, card(desk, "note"), -120, 60));
    const shown = fitDesk(
      moved,
      SMALLER,
      insets,
      holdPlace(view, card(desk, "note").elementId, place(moved, "note")),
    );

    // It is the card at the arrangement's right edge, and the ones left are
    // drawn where they were.
    const others = (elements: ReadonlyArray<ZenElementPayload>) =>
      elements.filter(({ elementId }) => String(elementId) !== "note");
    expect(others(shown.elements)).toEqual(others(view.elements));
    // It is drawn where the pointer let go of it, to the nearest pixel.
    const [from, to] = [place(view.elements, "note"), place(shown.elements, "note")];
    expect(Math.abs(to.x - (from.x - 120))).toBeLessThanOrEqual(1);
    expect(Math.abs(to.y - (from.y + 60))).toBeLessThanOrEqual(1);
    expect([to.width, to.height]).toEqual([from.width, from.height]);
    // In the large window it has gone as much further as that window is larger.
    const wide = fitDesk(moved, { width: 1600, height: 1000 }, insets).elements;
    expect(place(wide, "note").x).toBe(1316 - Math.round(120 / view.shareX));
    expect(place(wide, "note").y).toBe(388 + Math.round(60 / view.shareY));
    expect(others(wide)).toEqual(others(desk));
  });

  it("holds the share while another window moves the outermost card, and lets go with the size or a card", () => {
    const { held } = fitDesk(desk, SMALLER, insets);
    const moved = stored("note", { x: 700, y: 580, width: 236, height: 164 });
    const thread = (elements: ReadonlyArray<ZenElementPayload>, view: typeof SMALLER) =>
      place(fitDesk(elements, view, insets, held).elements, "thread").width;
    const before = place(fitDesk(desk, SMALLER, insets).elements, "thread").width;
    expect(thread(moved, SMALLER)).toBe(before);
    expect(thread(moved, { ...SMALLER, width: 1401 })).toBeGreaterThan(before);
    const fewer = [threadElement("thread", 1, place(desk, "thread")), ...moved.slice(3)];
    expect(thread(fewer, SMALLER)).toBeGreaterThan(before);
  });

  it("shows a desk whole again after another window took a card far out and back", () => {
    const window = { width: 1600, height: 1000 };
    const { held } = fitDesk(desk, window, insets);
    const away = fitDesk(stored("note", { ...place(desk, "note"), x: 1500 }), window, insets, held);
    expect(away.shareX).toBeLessThan(1);
    expect(fitDesk(desk, window, insets, away.held).elements).toBe(desk);
  });

  it("keeps a place on a tiled desk until the window's size or the space's cards change", () => {
    const view = fitDesk(desk, TOO_SMALL, insets);
    const to = carryCard(view, card(view.elements, "note"), 40, -24);
    const held = holdPlace(view, card(desk, "note").elementId, to);
    const shown = (elements: ReadonlyArray<ZenElementPayload>, window: typeof SMALLER) =>
      fitDesk(elements, window, insets, held).elements;

    const others = (elements: ReadonlyArray<ZenElementPayload>) =>
      elements.filter(({ elementId }) => String(elementId) !== "note");
    expect(place(shown(desk, TOO_SMALL), "note")).toEqual(to);
    expect(others(shown(desk, TOO_SMALL))).toEqual(others(view.elements));
    // A card that comes to the front trades no place with another.
    expect(place(shown([...desk].reverse(), TOO_SMALL), "note")).toEqual(to);

    const wider = { ...TOO_SMALL, width: 1281 };
    expect(shown(desk, wider)).toEqual(fitDesk(desk, wider, insets).elements);
    expect(shown(desk.slice(1), TOO_SMALL)).toEqual(
      fitDesk(desk.slice(1), TOO_SMALL, insets).elements,
    );
  });

  it("stores no place past the arrangement's edges or this window's, whichever is further", () => {
    const view = fitDesk(desk, { width: 1400, height: 900 }, insets);
    const far = carryCard(view, card(desk, "timer"), 4000, 4000);
    // The arrangement is 1552 wide. It is shorter than this window, which has
    // room down to its own edge.
    expect(far.x + far.width).toBe(1552);
    expect(far.y + far.height).toBe(900);
    expect(carryCard(view, card(desk, "timer"), -4000, -4000)).toMatchObject({ x: 0, y: 0 });
  });

  it("sizes no card under what the desk draws it at", () => {
    const view = fitDesk(desk, SMALLER, insets);
    for (const [id, width, height] of [
      ["thread", 310, 240],
      ["timer", MIN_ZEN_ELEMENT_WIDTH, MIN_ZEN_ELEMENT_HEIGHT],
    ] as const) {
      const least = sizeCard(view, card(desk, id), "nw", 4000, 4000);
      const sized = stored(id, least);
      // Where it is drawn afresh the desk still has the arrangement's shape.
      const shown = fitDesk(sized, SMALLER, insets);
      expect(shown.tiled).toBe(false);
      const drawn = place(shown.elements, id);
      expect(drawn.width).toBeGreaterThanOrEqual(width);
      expect(drawn.width).toBeLessThan(width + 2);
      expect(drawn.height).toBeGreaterThanOrEqual(height);
      expect(drawn.height).toBeLessThan(height + 2);
      // The corner that was not pulled stays where it was.
      const before = place(desk, id);
      expect(least.x + least.width).toBe(before.x + before.width);
      expect(least.y + least.height).toBe(before.y + before.height);
    }
  });

  it("sizes a folded card in width alone, inside the desk, and keeps the height it opens at", () => {
    const folded = {
      ...threadElement("folded", 1, { x: 100, y: 840, width: 500, height: 480 }),
      minimized: true,
    };
    const view = fitDesk([folded], { width: 1440, height: 900 }, insets);
    expect(sizeCard(view, folded, "e", 16, 0)).toEqual({ ...folded.geometry, width: 516 });
    expect(sizeCard(view, folded, "e", 4000, 0)).toEqual({ ...folded.geometry, width: 1340 });
    expect(sizeCard(view, folded, "s", 0, -40)).toEqual(folded.geometry);
    // Open, it ends at the desk's edge.
    const open = { ...folded, minimized: false, geometry: { ...folded.geometry, y: 400 } };
    expect(sizeCard(view, open, "se", 4000, 4000)).toMatchObject({ width: 1340, height: 500 });
  });

  it("draws and stores no card over one it does not cover in both, wherever it is moved or sized to", () => {
    const steps = [-900, -137, -40, 5, 61, 333, 900];
    for (const window of [SMALLER, { width: 1390, height: 1000 }, { width: 1600, height: 760 }]) {
      const view = fitDesk(desk, window, insets);
      expect(view.tiled).toBe(false);
      for (const element of desk) {
        for (const [dx, dy] of steps.flatMap((x) => steps.map((y) => [x, y] as const))) {
          for (const next of [
            carryCard(view, element, dx, dy),
            sizeCard(view, element, "se", dx, dy),
            sizeCard(view, element, "nw", dx, dy),
          ]) {
            const elements = stored(String(element.elementId), next);
            const held = holdPlace(view, element.elementId, next);
            const shown = fitDesk(elements, window, insets, held).elements;
            expect(covering(elements)).toEqual(expect.arrayContaining(covering(shown)));
            // Whole pixels here can hide up to three where the desk is larger.
            expect(covering(shown)).toEqual(expect.arrayContaining(covering(elements, 3)));
          }
        }
      }
    }
  });
});

describe("placeArrivals", () => {
  const insets = { insetTop: 56, insetBottom: 88 };
  const WINDOW = { width: 1440, height: 900 };
  const id = (index: number) => `card-${String(index).padStart(2, "0")}`;
  /** A note where the host puts it when so many cards are on the desk. */
  const added = (onDesk: number): ZenElementPayload =>
    notesElement(id(onDesk), onDesk + 1, {
      x: 64 + (onDesk % 2) * 452,
      y: 96 + Math.floor(onDesk / 2) * 292,
      width: 420,
      height: 260,
    });
  /** A conversation where the host puts it then. */
  const pinned = (onDesk: number): ZenElementPayload =>
    threadElement(id(onDesk), onDesk + 1, {
      x: 64 + onDesk * 32,
      y: 96 + onDesk * 32,
      width: 520,
      height: 480,
    });
  const desk = [added(0), added(1)];
  const { held } = fitDesk(desk, WINDOW, insets);
  const placed = (...arrivals: ReadonlyArray<ZenElementPayload>) =>
    placeArrivals([...desk, ...arrivals], WINDOW, insets, held);

  it("leaves a card alone that stands whole where the host put it, and a folded one at the foot", () => {
    expect(placed(added(2))).toEqual([]);
    const folded = { ...added(2), minimized: true, geometry: baseGeo({ y: 850, height: 400 }) };
    expect(placed(folded)).toEqual([]);
  });

  it("gives one past the edge the nearest place inside, at the size it has", () => {
    const [card, ...others] = placed(added(6));
    expect(others).toEqual([]);
    expect(card).toEqual({ ...added(6), geometry: { x: 64, y: 552, width: 420, height: 260 } });
  });

  it("stands one above the Navigator bar where it is low enough, else at the window's foot", () => {
    const tall = (height: number) =>
      placed(notesElement(id(7), 8, { x: 64, y: 96, width: 420, height }))[0]?.geometry;
    expect(tall(812)).toMatchObject({ y: 0, height: 812 });
    expect(tall(813)).toMatchObject({ y: 87, height: 813 });
    // The bar takes less room while it is folded.
    const folded = placeArrivals([...desk, added(6)], WINDOW, { insetBottom: 64 }, held);
    expect(folded[0]?.geometry).toMatchObject({ x: 64, y: 576 });
  });

  it.each([
    ["note", added],
    ["conversation", pinned],
  ])(
    "puts no %s's corner on another's in a small window with all a space can hold",
    (_, arrive) => {
      const small = { width: 900, height: 600 };
      let cards: ReadonlyArray<ZenElementPayload> = [];
      for (let onDesk = 0; onDesk < 20; onDesk += 1) {
        const view = fitDesk(cards, small, insets);
        expect(view.elements).toBe(cards);
        const next = arrive(onDesk);
        cards = [...cards, placeArrivals([...cards, next], small, insets, view.held)[0] ?? next];
      }
      expect(new Set(cards.map(({ geometry }) => `${geometry.x},${geometry.y}`)).size).toBe(20);
      const { width, height } = arrive(0).geometry;
      for (const { geometry } of cards) {
        expect(geometry).toMatchObject({ width, height });
        expect(geometry.x + geometry.width).toBeLessThanOrEqual(900);
        expect(geometry.y + geometry.height).toBeLessThanOrEqual(600);
      }
    },
  );

  it("leaves a corner to press of every conversation in a small window", () => {
    const small = { width: 900, height: 600 };
    let cards: ReadonlyArray<ZenElementPayload> = [];
    for (let onDesk = 0; onDesk < 20; onDesk += 1) {
      const { held: known } = fitDesk(cards, small, insets);
      const next = pinned(onDesk);
      cards = [...cards, placeArrivals([...cards, next], small, insets, known)[0] ?? next];
    }
    cards.forEach(({ geometry: { x, y, width, height } }, index) => {
      const corners = [x, x + width].flatMap((left) => [y, y + height].map((top) => [left, top]));
      const open = corners.filter(([left = 0, top = 0]) =>
        cards
          .slice(index + 1)
          .every(
            ({ geometry: later }) =>
              left < later.x ||
              left > later.x + later.width ||
              top < later.y ||
              top > later.y + later.height,
          ),
      );
      expect(open, `conversation ${index + 1}`).not.toEqual([]);
    });
  });

  it("moves no card that is locked, and none too large to stand whole here", () => {
    const locked = { ...added(6), locked: true };
    const large = notesElement(id(7), 8, { x: 64, y: 96, width: 420, height: 1000 });
    expect(placed(locked, large, added(8)).map(({ elementId }) => elementId)).toEqual([id(8)]);
  });

  it("moves nothing on a desk it has not seen, nor on one a known card stands past the edge of", () => {
    const next = added(6);
    expect(placeArrivals([...desk, next], WINDOW, insets, undefined)).toEqual([]);
    expect(placeArrivals([...desk, next], { width: 0, height: 0 }, insets, held)).toEqual([]);
    const large = [...desk, added(7)];
    expect(
      placeArrivals([...large, next], WINDOW, insets, fitDesk(large, WINDOW, insets).held),
    ).toEqual([]);
  });

  it("knows a card that came past a smaller window's edge as new in a larger one", () => {
    const small = { width: 1100, height: 700 };
    const arranged = [...desk, notesElement(id(2), 3, baseGeo({ y: 600, height: 260 }))];
    const next = added(6);
    const large = fitDesk(arranged, WINDOW, insets).held;
    const squeezed = fitDesk(arranged, small, insets, large).held;
    expect(placeArrivals([...arranged, next], small, insets, squeezed)).toEqual([]);
    const withNext = fitDesk([...arranged, next], small, insets, squeezed).held;
    const [card, ...others] = placeArrivals([...arranged, next], WINDOW, insets, withNext);
    expect(others).toEqual([]);
    expect(card?.elementId).toBe(next.elementId);
    // Its place is stored, and from then on it is one of the arrangement's.
    const placedDesk = [...arranged, card ?? next];
    const back = fitDesk(placedDesk, WINDOW, insets, withNext);
    expect(back.elements).toBe(placedDesk);
    expect(back.held?.seen.has(id(6))).toBe(true);
  });
});

describe("a desk where a conversation waits for an answer", () => {
  const insets = { insetTop: 56, insetBottom: 88 };
  const LAPTOP = { width: 1024, height: 700 };
  const NARROW = { width: 760, height: 800 };
  const terminal = (id: string, zIndex: number, geometry: ZenGeometry): ZenElementPayload => ({
    elementId: id as ZenElementPayload["elementId"],
    kind: "terminal",
    sourceContext: {} as never,
    checkoutId: "00000000-0000-4000-8000-000000000932" as never,
    terminalId: "00000000-0000-4000-8000-000000000933" as never,
    geometry,
    zIndex,
    minimized: false,
    locked: false,
  });
  /** Two conversations and a terminal over a timer, notes and a list, 1552 wide and 804 tall. */
  const desk = [
    threadElement("thread", 1, { x: 48, y: 72, width: 492, height: 480 }),
    threadElement("other", 2, { x: 556, y: 72, width: 492, height: 480 }),
    terminal("terminal", 3, { x: 1064, y: 72, width: 488, height: 300 }),
    notesElement("timer", 4, { x: 1064, y: 388, width: 236, height: 164 }),
    notesElement("note", 5, { x: 1316, y: 388, width: 236, height: 164 }),
    notesElement("list", 6, { x: 48, y: 568, width: 492, height: 236 }),
  ];
  /** The same with a third conversation in the terminal's place, so there are two rows of them. */
  const rows = [
    ...desk.slice(0, 2),
    threadElement("third", 3, desk[2]!.geometry),
    ...desk.slice(3),
  ];
  const waits = (rooms: Readonly<Record<string, ZenRequestRoom>>): ZenRequestRooms =>
    new Map(Object.entries(rooms));
  const heightOf = (elements: ReadonlyArray<ZenElementPayload>, id: string) =>
    elements.find(({ elementId }) => String(elementId) === id)?.geometry.height ?? 0;
  const heights = (elements: ReadonlyArray<ZenElementPayload>) =>
    elements.map(({ geometry }) => geometry.height);
  /** What a request has under its card's title bar. */
  const roomIn = (elements: ReadonlyArray<ZenElementPayload>, id: string) =>
    heightOf(elements, id) - ZEN_TITLE_BAR_HEIGHT;

  // What each request takes as Chrome draws it: in a card 318 wide in the first
  // window and 356 wide in the second.
  const COMMAND = { least: 230, whole: 246 };
  const EDIT = { least: 290, whole: 306 };
  const QUESTION = { least: 246, whole: 372 };

  it.each([
    ["a command", LAPTOP, COMMAND, [354, 354, 354, 154, 154, 154]],
    ["an edit", LAPTOP, EDIT, [354, 354, 354, 154, 154, 154]],
    ["a question", LAPTOP, { least: 272, whole: 438 }, [354, 354, 354, 154, 154, 154]],
    ["a command", NARROW, COMMAND, [288, 288, 197, 197, 107, 107]],
    ["an edit", NARROW, EDIT, [338, 338, 154, 154, 100, 100]],
    ["a question", NARROW, QUESTION, [338, 338, 154, 154, 100, 100]],
  ])("holds %s with its answers in a %o window", (_asked, window, room, expected) => {
    const { elements, tiled } = fitDesk(desk, window, insets, undefined, waits({ thread: room }));
    expect(tiled).toBe(true);
    expect(heights(elements)).toEqual(expected);
    expect(roomIn(elements, "thread")).toBeGreaterThanOrEqual(room.least);
    for (const { geometry } of elements)
      expect(geometry.y + geometry.height).toBeLessThanOrEqual(window.height - insets.insetBottom);
  });

  it.each([
    ["1024 by 700", LAPTOP, { least: 398, whole: 414 }],
    ["760 by 800", NARROW, { least: 373, whole: 389 }],
  ])("moves nothing for a secret no tile can hold in a %s window", (_window, window, room) => {
    const { elements } = fitDesk(desk, window, insets, undefined, waits({ thread: room }));
    expect(elements).toEqual(fitDesk(desk, window, insets).elements);
    // Its card says so in one line, which opens the thread (zenRequest.tsx).
    expect(roomIn(elements, "thread")).toBeLessThan(room.least);
  });

  it("has room for a command before one comes, so it moves nothing", () => {
    for (const window of [LAPTOP, { width: 1280, height: 800 }]) {
      const before = fitDesk(desk, window, insets);
      expect(roomIn(before.elements, "thread")).toBeGreaterThanOrEqual(COMMAND.least);
      const asked = fitDesk(desk, window, insets, before.held, waits({ other: COMMAND }));
      expect(asked.elements).toEqual(before.elements);
    }
  });

  it("keeps its heights once the request is answered, until another needs them", () => {
    const calm = fitDesk(desk, NARROW, insets);
    const asked = fitDesk(desk, NARROW, insets, calm.held, waits({ thread: EDIT }));
    expect(heights(asked.elements)).not.toEqual(heights(calm.elements));
    const answered = fitDesk(desk, NARROW, insets, asked.held, waits({}));
    expect(answered.elements).toEqual(asked.elements);
    // Nothing is held anew for the same requests, or the desk would never rest.
    expect(answered.held).toBe(asked.held);
    expect(fitDesk(desk, NARROW, insets, asked.held, waits({ thread: EDIT })).held).toBe(
      asked.held,
    );
    // Another size of the window forgets what was answered in this one.
    const wider = { ...NARROW, width: 761 };
    expect(fitDesk(desk, wider, insets, answered.held).elements).toEqual(
      fitDesk(desk, wider, insets).elements,
    );
  });

  it("takes no height from a request that waits for one that came later", () => {
    const first = fitDesk(rows, NARROW, insets, undefined, waits({ third: COMMAND }));
    expect(roomIn(first.elements, "third")).toBeGreaterThanOrEqual(COMMAND.least);
    const both = waits({ third: COMMAND, thread: EDIT });
    const second = fitDesk(rows, NARROW, insets, first.held, both);
    expect(heightOf(second.elements, "third")).toBe(heightOf(first.elements, "third"));
    // Once the first is answered its height may go to the one that waits.
    const third = fitDesk(rows, NARROW, insets, second.held, waits({ thread: COMMAND }));
    expect(roomIn(third.elements, "thread")).toBeGreaterThanOrEqual(COMMAND.least);
  });

  it("moves no card when one of two requests is answered, unless the other can be then", () => {
    const both = waits({ thread: QUESTION, other: COMMAND });
    const asked = fitDesk(desk, NARROW, insets, undefined, both);
    expect(roomIn(asked.elements, "other")).toBeGreaterThanOrEqual(COMMAND.least);
    const answered = fitDesk(desk, NARROW, insets, asked.held, waits({ other: COMMAND }));
    expect(answered.elements).toEqual(asked.elements);
    expect(answered.held).toBe(asked.held);

    // In another row the second had to wait for the height the first one took.
    const twoRows = waits({ third: COMMAND, thread: QUESTION });
    const low = fitDesk(rows, NARROW, insets, undefined, twoRows);
    expect(roomIn(low.elements, "thread")).toBeLessThan(QUESTION.least);
    const next = fitDesk(rows, NARROW, insets, low.held, waits({ thread: QUESTION }));
    expect(roomIn(next.elements, "thread")).toBeGreaterThanOrEqual(QUESTION.least);
  });

  it("moves no card on a tiled desk where a person has placed one", () => {
    const view = fitDesk(desk, NARROW, insets);
    const note = view.elements[4]!;
    const held = holdPlace(view, note.elementId, carryCard(view, note, 12, -8));
    const placed = fitDesk(desk, NARROW, insets, held);
    const asked = fitDesk(desk, NARROW, insets, held, waits({ thread: EDIT }));
    expect(asked.elements).toEqual(placed.elements);
  });

  it("leaves a desk that is drawn whole as the person arranged it", () => {
    const low = desk.map((element) => ({
      ...element,
      geometry: { ...element.geometry, height: Math.min(element.geometry.height, 240) },
    }));
    const window = { width: 1600, height: 1000 };
    expect(fitDesk(low, window, insets, undefined, waits({ thread: EDIT })).elements).toBe(low);
  });

  it("tiles a squeezed desk where its tiles show a request its card would cut, and stays tiled", () => {
    const window = { width: 1400, height: 780 };
    const calm = fitDesk(desk, window, insets);
    expect(calm.tiled).toBe(false);
    // The squeezed card has room for an edit, and keeps its place for it.
    expect(fitDesk(desk, window, insets, calm.held, waits({ thread: EDIT })).elements).toEqual(
      calm.elements,
    );
    const signIn = { least: 373, whole: 389 };
    expect(roomIn(calm.elements, "thread")).toBeLessThan(signIn.least);
    const asked = fitDesk(desk, window, insets, calm.held, waits({ thread: signIn }));
    expect(asked.tiled).toBe(true);
    expect(roomIn(asked.elements, "thread")).toBeGreaterThanOrEqual(signIn.least);
    expect(fitDesk(desk, window, insets, asked.held).elements).toEqual(asked.elements);
    // One no tile could hold either is no reason to leave the arrangement.
    const tall = waits({ thread: { least: 700, whole: 716 } });
    expect(fitDesk(desk, window, insets, calm.held, tall).elements).toEqual(calm.elements);
  });

  it("rests on those tiles when a card was moved past the window's edge from outside", () => {
    const window = { width: 1440, height: 900 };
    const cards = (note: ZenGeometry) => [
      threadElement("thread", 1, { x: 40, y: 72, width: 600, height: 420 }),
      threadElement("other", 2, { x: 660, y: 72, width: 600, height: 420 }),
      notesElement("note", 3, note),
    ];
    const whole = cards({ x: 40, y: 520, width: 420, height: 260 });
    const { held } = fitDesk(whole, window, insets);
    const moved = cards({ x: 40, y: 1000, width: 420, height: 260 });
    const waiting = waits({ thread: { least: 300, whole: 316 } });
    const asked = fitDesk(moved, window, insets, held, waiting);
    expect(asked.tiled).toBe(true);
    // The window draws again for what it holds now. Something new to hold then
    // would have it draw once more, and so on without end.
    const again = fitDesk(moved, window, insets, asked.held, waiting);
    expect(again.held).toBe(asked.held);
    expect(again.elements).toEqual(asked.elements);
  });

  it("tidies the desk with the height a request needs", () => {
    const tiles = tileCards(desk, NARROW, insets, waits({ thread: EDIT }));
    expect(tiles.map(({ height }) => height)).toEqual([338, 338, 154, 154, 100, 100]);
    // A request in a card that has left the desk asks for nothing.
    expect(tileCards(desk, NARROW, insets, waits({ gone: EDIT }))).toEqual(
      tileCards(desk, NARROW, insets),
    );
  });
});

describe("a desk its window draws again for what it holds", () => {
  const insets = { insetTop: 56, insetBottom: 88 };
  const WINDOWS = [
    { width: 900, height: 600 },
    { width: 1100, height: 700 },
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ];
  /** A request takes fewer lines in a wider card, and scrolls after eight of them. */
  const roomAt = (width: number, letters: number): ZenRequestRoom => {
    const lines = Math.ceil((letters * 8) / (width - 40));
    return { least: 120 + 22 * Math.min(lines, 8), whole: 136 + 22 * lines };
  };

  it("comes to rest whatever arrives, is moved, asks, or is refused its place", () => {
    // The same walk each run, so one that fails can be walked again.
    let state = 4;
    const under = (limit: number): number => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((state / 0x80000000) * limit);
    };
    const one = <Value>(of: ReadonlyArray<Value>): Value => of[under(of.length)]!;

    for (let walk = 0; walk < 60; walk += 1) {
      let window = one(WINDOWS);
      let cards: ReadonlyArray<ZenElementPayload> = [];
      let made = 0;
      let held: ZenHeldDesk | undefined;
      let view = fitDesk(cards, window, insets);
      // The cards the host was asked to move, and what each thread that waits asks about.
      let asked = new Set<string>();
      const letters = new Map<string, number>();
      let rooms: ZenRequestRooms = new Map();

      const move = (moved: ZenElementPayload) => {
        cards = cards.map((card) => (card.elementId === moved.elementId ? moved : card));
      };
      const changes: Readonly<Record<string, () => void>> = {
        "cards arrive": () => {
          for (let more = 1 + under(3); more > 0; more -= 1) {
            const at = cards.length;
            made += 1;
            // Below the last ones, as the host puts them, which knows no window.
            const note = { x: 64 + (at % 2) * 452, y: 96 + Math.floor(at / 2) * 292 };
            const thread = { x: 64 + at * 32, y: 96 + at * 32, width: 520, height: 480 };
            cards = [
              ...cards,
              under(3) === 0
                ? notesElement(`note-${made}`, made, { ...note, width: 420, height: 260 })
                : threadElement(`thread-${made}`, made, thread),
            ];
          }
        },
        "a card leaves": () => {
          const gone = one(cards);
          if (cards.length > 1) cards = cards.filter((card) => card !== gone);
        },
        "a card is moved, sized or folded from outside": () => {
          const geometry = {
            x: under(window.width * 0.7),
            y: under(window.height * 0.8),
            width: 200 + under(400),
            height: 100 + under(350),
          };
          move({ ...one(cards), geometry, minimized: under(4) === 0 });
        },
        "the person carries a card": () => {
          const squeezed = view.shareX < 1 || view.shareY < 1;
          const card = one(squeezed ? cards : view.elements);
          const geometry = carryCard(view, card, under(1200) - 600, under(800) - 400);
          held = holdPlace(view, card.elementId, geometry);
          if (!view.tiled) move({ ...card, geometry });
        },
        "the window changes": () => {
          window = one(WINDOWS);
        },
        "the desk is opened anew": () => {
          asked = new Set();
          rooms = new Map();
        },
        "a thread asks": () => {
          const threads = cards.filter(({ kind }) => kind === "thread");
          if (threads.length > 0) letters.set(String(one(threads).elementId), 40 + under(900));
        },
        "a request is answered": () => {
          const [first] = letters.keys();
          if (first !== undefined) letters.delete(first);
        },
      };

      for (let step = 0; step < 14; step += 1) {
        const change = step === 0 ? "cards arrive" : one(Object.keys(changes));
        changes[change]?.();
        const at = `walk ${walk}, step ${step}: ${change}`;
        let drawings = 0;
        let rests = false;
        while (!rests) {
          drawings += 1;
          expect(drawings, at).toBeLessThan(6);
          const drawn = { cards, held, rooms };
          const arrivals = placeArrivals(cards, window, insets, held).filter(
            ({ elementId }) => !asked.has(String(elementId)),
          );
          const shown = cards.map(
            (card) => arrivals.find(({ elementId }) => elementId === card.elementId) ?? card,
          );
          view = fitDesk(shown, window, insets, held, rooms);
          const again = fitDesk(shown, window, insets, view.held, rooms);
          expect(again.held, at).toBe(view.held);
          expect(again.elements, at).toEqual(view.elements);

          // The host moves the card, or refuses to and leaves it where it came.
          for (const card of arrivals) {
            asked.add(String(card.elementId));
            if (under(2) === 0) move(card);
          }
          // Each request is measured in the card it is drawn in.
          const measured = new Map([...rooms].filter(([card]) => letters.has(card)));
          for (const { elementId, geometry, minimized } of view.elements) {
            const card = String(elementId);
            const asks = letters.get(card);
            if (asks === undefined || minimized) measured.delete(card);
            else measured.set(card, roomAt(geometry.width, asks));
          }
          if (JSON.stringify([...measured]) !== JSON.stringify([...rooms])) rooms = measured;
          held = view.held;
          rests = cards === drawn.cards && held === drawn.held && rooms === drawn.rooms;
        }
      }
    }
  });
});

describe("computeVisibleRegion", () => {
  it("reports the part of the space a panned, zoomed reader can see", () => {
    const region = computeVisibleRegion(
      { panX: -200, panY: -100, scale: 2 },
      { width: 1200, height: 800 },
    );

    expect(region).toEqual({ x: 100, y: 50, width: 600, height: 400 });
  });

  it("falls back to the whole space when the surface has not been measured yet", () => {
    const region = computeVisibleRegion({ panX: 0, panY: 0, scale: 1 }, { width: 0, height: 0 });

    expect(region).toEqual(DEFAULT_ZEN_VISIBLE_REGION);
  });
});
