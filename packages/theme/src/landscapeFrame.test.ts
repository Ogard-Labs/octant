import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { printLandscape } from "./landscape";
import { dotOf, endsAtItsSides, filling, landOf } from "./landscapeFrame";

describe("the dots a landscape is points of light in", () => {
  it("stand on whole pixels of the screen, with a hairline of page between them", () => {
    expect(dotOf(4, 1)).toEqual({ size: 4, gap: 1 });
    expect(dotOf(4, 2)).toEqual({ size: 4, gap: 1 });
    for (const ratio of [1, 1.25, 1.5, 2, 3]) {
      const { gap, size } = dotOf(3, ratio);
      expect(size * ratio).toBeCloseTo(Math.round(size * ratio));
      expect(gap * ratio).toBeCloseTo(Math.round(gap * ratio));
      expect(gap).toBeGreaterThan(0);
    }
    // The finest stand close.
    expect(dotOf(2, 1).gap).toBe(0);
  });
});

describe("a picture that fills its frame", () => {
  it("has its land and its light at the foot, and sky over them to the top", () => {
    expect(filling(800, 0.55)).toEqual({ pose: "whole", height: 800, composed: 440, sky: 360 });
    const { composed, height, sky } = filling(601, 0.42);
    expect(composed + (sky ?? 0)).toBe(height);
  });

  it("has as much land as is wanted, and less only where Signal would be cut off", () => {
    for (const kind of ["ridges", "aurora", "undersea"] as const)
      expect(landOf(kind, 0.8)).toBe(0.8);
    expect(landOf("signal", 0.8)).toBeLessThan(0.8);
    expect(landOf("signal", 0.45)).toBe(0.45);
  });

  it.each(AppBackgroundLandscape.literals)(
    "is composed for its sides where %s has something there, and only there",
    (kind) => {
      const upTo = (aside: number) =>
        printLandscape({
          ...filling(240, 0.6),
          kind,
          dark: true,
          grey: false,
          page: "#131417",
          width: 480,
          cell: 6,
          levels: 8,
          aside,
        }).rgba.join();
      expect(upTo(240) !== upTo(200)).toBe(endsAtItsSides(kind));
    },
  );
});
