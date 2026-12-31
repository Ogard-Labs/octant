import { PROJECT_MARK_SCENES } from "@octant/domain/project-mark-policy";
import { contrastRatio } from "@octant/theme/color";
import { describe, expect, it } from "vitest";
import { landscapePaints, landscapePieces } from "./landscape";

describe("a Project's landscape", () => {
  it.each(PROJECT_MARK_SCENES)("keeps %s inside its mark, with land under a sun", (scene) => {
    const pieces = landscapePieces(scene);
    for (const { left, top, width, height } of pieces) {
      expect(Math.min(left, top)).toBeGreaterThanOrEqual(0);
      expect(Math.max(left + width, top + height)).toBeLessThanOrEqual(16);
    }
    expect(new Set(pieces.map((piece) => piece.paint))).toEqual(new Set(["sun", "land", "light"]));
  });

  it("draws every scene its own way", () => {
    const drawings = PROJECT_MARK_SCENES.map((scene) => JSON.stringify(landscapePieces(scene)));
    expect(new Set(drawings).size).toBe(PROJECT_MARK_SCENES.length);
  });

  it("keeps the sun apart from its sky at every hue", () => {
    for (let hue = 0; hue < 360; hue += 15) {
      const { sky, sun } = landscapePaints({ hue, scene: "noon" });
      expect(contrastRatio(sun, sky), String(hue)).toBeGreaterThan(3);
    }
  });
});
