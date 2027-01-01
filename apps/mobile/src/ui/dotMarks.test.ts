import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { STATE_DOTS, dotPlaces } from "./dotMarks";
import { dotMeterColumns } from "./DotMeter";

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

describe("the marks of dots", () => {
  it("wears the desktop's own drawing for every state", () => {
    const drawings = readFileSync(
      join(process.cwd(), "../web/src/ui/icons/ownDrawings.ts"),
      "utf8",
    );
    const desktop = Object.fromEntries(
      [
        ...drawings.matchAll(
          /export const state(\w+)16: IconDrawing = \{ box: 16, dots: "(\d{9})"/g,
        ),
      ].map(([, name = "", dots]) => [
        `state${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
        dots,
      ]),
    );
    expect(STATE_DOTS).toEqual(desktop);
    expect(new Set(Object.values(STATE_DOTS)).size).toBe(Object.keys(STATE_DOTS).length);
  });

  it.each([12, 14, 16, 24, 32])("keeps all nine dots inside a mark of %i", (size) => {
    const { dot, places } = dotPlaces(size);
    expect(places).toHaveLength(9);
    for (const { left, top } of places) {
      expect(Math.min(left, top)).toBeGreaterThanOrEqual(0);
      expect(Math.max(left, top) + dot).toBeLessThanOrEqual(size);
    }
  });
});

describe("a meter of dots", () => {
  const lit = (share: number) =>
    dotMeterColumns(20, [{ share, color: "ink" }], "rest").filter((ink) => ink === "ink").length;

  it("shows the smallest share, and never a whole that is not one", () => {
    expect(lit(0)).toBe(0);
    expect(lit(0.001)).toBe(1);
    expect(lit(0.5)).toBe(10);
    expect(lit(0.99)).toBe(19);
    expect(lit(1)).toBe(20);
  });

  it("gives every part a column, in their order", () => {
    const inks = dotMeterColumns(
      8,
      [
        { share: 0.02, color: "failed" },
        { share: 0.98, color: "passed" },
      ],
      "rest",
    );
    expect(inks).toEqual(["failed", ...Array.from({ length: 7 }, () => "passed")]);
  });
});
