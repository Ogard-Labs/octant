import { MIN_ZEN_ELEMENT_HEIGHT, MIN_ZEN_ELEMENT_WIDTH } from "@octant/contracts/zen";
import { describe, expect, it } from "vitest";
import { planZenWall, type ZenWallNeed, type ZenWallOptions, type ZenWallRole } from "./zenWall";

const AREA = { width: 1440, height: 820 } as const;
const LAPTOP = { width: 1180, height: 660 } as const;

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe("the Zen wall", () => {
  it("gives one card the whole area", () => {
    const [only] = planZenWall(1, AREA);

    expect(only).toBeDefined();
    expect(only?.width).toBeGreaterThan(AREA.width * 0.9);
    expect(only?.height).toBeGreaterThan(AREA.height * 0.9);
  });

  it("never overlaps two cards, at any count a space can hold", () => {
    for (let count = 2; count <= 20; count += 1) {
      const tiles = planZenWall(count, AREA);
      expect(tiles).toHaveLength(count);
      for (let i = 0; i < tiles.length; i += 1) {
        for (let j = i + 1; j < tiles.length; j += 1) {
          const a = tiles[i];
          const b = tiles[j];
          if (a === undefined || b === undefined) throw new Error("missing tile");
          expect(overlaps(a, b), `tiles ${i} and ${j} overlap at count ${count}`).toBe(false);
        }
      }
    }
  });

  it("splits two cards side by side and quarters four", () => {
    const two = planZenWall(2, AREA);
    expect(two[0]?.y).toBe(two[1]?.y);
    expect(two[0]?.x).toBeLessThan(two[1]?.x ?? 0);

    const four = planZenWall(4, AREA);
    expect(new Set(four.map((tile) => tile.x)).size).toBe(2);
    expect(new Set(four.map((tile) => tile.y)).size).toBe(2);
  });

  it("fills the last row rather than leaving a card beside dead space", () => {
    const tiles = planZenWall(5, AREA);
    const rows = new Map<number, Array<(typeof tiles)[number]>>();
    for (const tile of tiles) rows.set(tile.y, [...(rows.get(tile.y) ?? []), tile]);
    expect(rows.size).toBe(2);

    for (const row of rows.values()) {
      const right = Math.max(...row.map((tile) => tile.x + tile.width));
      const left = Math.min(...row.map((tile) => tile.x));
      // Every row spans the same span, so a short row's cards are wider
      // instead of one card sitting alone against an empty half.
      expect(right - left).toBeGreaterThan(AREA.width * 0.9);
    }
  });

  it("drops to fewer columns rather than shrinking a card past reading width", () => {
    const wide = planZenWall(6, AREA);
    const narrow = planZenWall(6, LAPTOP);

    expect(new Set(wide.map((tile) => tile.x)).size).toBe(3);
    expect(new Set(narrow.map((tile) => tile.x)).size).toBe(2);
    for (const tile of narrow) expect(tile.width).toBeGreaterThanOrEqual(MIN_ZEN_ELEMENT_WIDTH);
  });

  it("takes narrower columns rather than running past the foot of a laptop's desk", () => {
    const chrome = { insetTop: 56, insetBottom: 88 };
    for (const area of [
      { width: 1280, height: 800 },
      { width: 1024, height: 768 },
    ]) {
      for (let count = 1; count <= 20; count += 1) {
        for (const tile of planZenWall(count, area, chrome)) {
          expect(tile.y + tile.height, `${count} cards`).toBeLessThanOrEqual(area.height - 88);
          expect(tile.x + tile.width, `${count} cards`).toBeLessThanOrEqual(area.width);
        }
      }
      // Six cards have the room, so they keep their measure.
      for (const tile of planZenWall(6, area, chrome))
        expect(tile.width).toBeGreaterThanOrEqual(420);
    }
  });

  it.each([
    { width: 900, height: 600, fourRows: 504, fiveRows: 596 },
    { width: 900, height: 640, fourRows: 536, fiveRows: 596 },
    { width: 1024, height: 640, fourRows: 536, fiveRows: 596 },
  ])(
    "stands 13 to 20 cards inside a $width by $height window, none over another",
    ({ width, height, fourRows, fiveRows }) => {
      const chrome = { insetTop: 56, insetBottom: 88, minTileWidth: 310 };
      // Four rows end above the Navigator bar. Five do not fit there at a card's least height.
      expect(fourRows).toBeLessThanOrEqual(height - chrome.insetBottom);
      expect(fiveRows).toBeLessThanOrEqual(height);
      for (let count = 13; count <= 20; count += 1) {
        const tiles = planZenWall(count, { width, height }, chrome);
        expect(Math.max(...tiles.map((tile) => tile.y + tile.height)), `${count} cards`).toBe(
          count <= 16 ? fourRows : fiveRows,
        );
        for (const [index, tile] of tiles.entries()) {
          expect(tile.x + tile.width, `${count} cards`).toBeLessThanOrEqual(width);
          for (const other of tiles.slice(index + 1)) expect(overlaps(tile, other)).toBe(false);
        }
      }
    },
  );

  it("brings the cards closer only where the narrowest columns still leave too many rows", () => {
    const between = (count: number, area: { readonly width: number; readonly height: number }) => {
      const [first, next] = planZenWall(count, area, { insetTop: 56, insetBottom: 88 });
      return (next?.x ?? 0) - (first?.x ?? 0) - (first?.width ?? 0);
    };
    expect(between(12, { width: 900, height: 600 })).toBe(16);
    expect(between(13, { width: 900, height: 600 })).toBe(8);
    expect(between(16, { width: 900, height: 640 })).toBe(16);
    expect(between(17, { width: 900, height: 640 })).toBe(8);
    expect(between(20, { width: 1024, height: 768 })).toBe(16);
  });

  it("keeps every tile inside the contract's size range", () => {
    for (const area of [AREA, LAPTOP, { width: 420, height: 300 }]) {
      for (let count = 1; count <= 12; count += 1) {
        for (const tile of planZenWall(count, area)) {
          expect(tile.width).toBeGreaterThanOrEqual(MIN_ZEN_ELEMENT_WIDTH);
          expect(tile.height).toBeGreaterThanOrEqual(MIN_ZEN_ELEMENT_HEIGHT);
          expect(tile.x).toBeGreaterThanOrEqual(0);
          expect(tile.y).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("reflows the survivors when a card is removed", () => {
    const three = planZenWall(3, AREA);
    const two = planZenWall(2, AREA);

    // Removing the third card is not "the first two keep their tiles and a
    // hole opens"; the wall is recomputed from the count, so the survivors
    // take the row the third one had.
    expect(three).toHaveLength(3);
    expect(new Set(three.map((tile) => tile.y)).size).toBe(2);
    expect(two).toHaveLength(2);
    expect(new Set(two.map((tile) => tile.y)).size).toBe(1);
    expect(two[0]?.height).toBeGreaterThan(three[0]?.height ?? 0);
  });

  it("leaves the surface's floating chrome its own room", () => {
    const plain = planZenWall(2, AREA);
    const inset = planZenWall(2, AREA, { insetTop: 56, insetBottom: 88 });

    // Without this the first row sits under the spaces pill and the last row
    // under the Navigator bar.
    expect(inset[0]?.y).toBeGreaterThan(plain[0]?.y ?? 0);
    expect(inset[0]?.height).toBeLessThan(plain[0]?.height ?? 0);
    for (const tile of inset) expect(tile.y + tile.height).toBeLessThanOrEqual(AREA.height - 88);
  });

  it("stands every card clear of a panel docked at the right edge", () => {
    for (const tile of planZenWall(4, AREA, { insetRight: 416 })) {
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x + tile.width).toBeLessThanOrEqual(AREA.width - 416);
    }
  });

  it("stands every card clear of a panel docked at the left edge", () => {
    const docked = planZenWall(4, AREA, { insetLeft: 416 });

    for (const tile of docked) {
      expect(tile.x).toBeGreaterThanOrEqual(416);
      expect(tile.x + tile.width).toBeLessThanOrEqual(AREA.width);
    }
  });

  describe("whose rows hold different things", () => {
    /** Zen's desk in two small windows, with the room its chrome takes. */
    const SHORT = { width: 1024, height: 700 } as const;
    const NARROW = { width: 760, height: 800 } as const;
    const chrome = { insetTop: 56, insetBottom: 88, minTileWidth: 310 };
    /** Two conversations over a terminal and a timer over notes and a list, two in a row. */
    const roles: ReadonlyArray<ZenWallRole> = [
      "conversation",
      "conversation",
      "view",
      "aside",
      "aside",
      "aside",
    ];
    const rowsOf = (
      options: Pick<ZenWallOptions, "roles" | "needs">,
      area: { readonly width: number; readonly height: number } = NARROW,
    ) => {
      const tiles = planZenWall(6, area, { ...chrome, ...options });
      return [...new Map(tiles.map(({ y, height }) => [y, height])).values()];
    };
    const need = (card: number, least: number, whole: number): ZenWallNeed => ({
      card,
      least,
      whole,
    });

    it("gives the conversations what the notes and the timers can spare", () => {
      expect(rowsOf({})).toEqual([197, 197, 197]);
      expect(rowsOf({ roles })).toEqual([241, 197, 154]);
      // One row of conversations over one of light cards, and two over one.
      const three: ReadonlyArray<ZenWallRole> = [
        "conversation",
        "conversation",
        "conversation",
        "aside",
        "aside",
        "aside",
      ];
      expect(rowsOf({ roles: three }, SHORT)).toEqual([354, 154]);
      expect(rowsOf({ roles: three })).toEqual([219, 219, 154]);
      // Where every conversation has its room the rows are as high as each other.
      expect(new Set(rowsOf({ roles: three }, { width: 1440, height: 1000 })).size).toBe(1);
    });

    it("meets a need from the light rows, then from what is read, and shows all it can", () => {
      expect(rowsOf({ roles, needs: [need(0, 272, 288)] })).toEqual([288, 197, 107]);
      expect(rowsOf({ roles, needs: [need(1, 290, 306)] })).toEqual([306, 186, 100]);
      expect(rowsOf({ roles, needs: [need(0, 332, 480)] })).toEqual([338, 154, 100]);
      // One its row already holds takes nothing, though more would show all of it.
      expect(rowsOf({ roles, needs: [need(0, 240, 480)] })).toEqual([241, 197, 154]);
    });

    it("takes from another conversation only what the answers need", () => {
      const two: ReadonlyArray<ZenWallRole> = [
        "conversation",
        "aside",
        "conversation",
        "aside",
        "aside",
        "aside",
      ];
      expect(rowsOf({ roles: two, needs: [need(2, 290, 306)] })).toEqual([202, 290, 100]);
      // The first one served keeps its row, and the next has what is left.
      const both = [need(2, 250, 266), need(0, 220, 226)];
      expect(rowsOf({ roles: two, needs: both })).toEqual([226, 266, 100]);
      expect(rowsOf({ roles: two, needs: [need(2, 250, 266), need(0, 250, 266)] })).toEqual([
        219, 266, 107,
      ]);
    });

    it("gives nothing to a need no row can hold, because half a request cannot be answered", () => {
      expect(rowsOf({ roles, needs: [need(0, 420, 440)] })).toEqual(rowsOf({ roles }));
      // One out of reach leaves the room to the next.
      expect(rowsOf({ roles, needs: [need(0, 420, 440), need(1, 272, 288)] })).toEqual([
        288, 197, 107,
      ]);
    });

    it("moves height between the rows and adds none, whatever they hold and need", () => {
      const kinds: ReadonlyArray<ZenWallRole> = ["conversation", "aside", "view", "aside"];
      const foot = (tiles: ReturnType<typeof planZenWall>) =>
        Math.max(...tiles.map(({ y, height }) => y + height));
      for (const area of [SHORT, NARROW, { width: 900, height: 600 }, LAPTOP, AREA]) {
        for (let count = 1; count <= 20; count += 1) {
          const roles = Array.from({ length: count }, (_, card) => kinds[card % 4] ?? "aside");
          for (const least of [120, 260, 380, 900]) {
            const needs = [need(count - 1, least, least + 120), need(0, least, least + 40)];
            const tiles = planZenWall(count, area, { ...chrome, roles, needs });
            // Every row is rounded to whole pixels by itself.
            expect(foot(tiles)).toBeLessThanOrEqual(foot(planZenWall(count, area, chrome)) + 1);
            for (const [index, tile] of tiles.entries()) {
              expect(tile.height).toBeGreaterThanOrEqual(MIN_ZEN_ELEMENT_HEIGHT);
              for (const other of tiles.slice(index + 1)) expect(overlaps(tile, other)).toBe(false);
            }
          }
        }
      }
    });
  });

  it("returns nothing for an empty space or an area with no room", () => {
    expect(planZenWall(0, AREA)).toHaveLength(0);
    expect(planZenWall(3, { width: 0, height: 0 })).toHaveLength(3);
  });
});
