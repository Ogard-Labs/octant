import { hashUnit } from "@octant/theme/noise";
import { describe, expect, it } from "vitest";
import { createScene, SCENE_SEED, type SceneKind, type SceneSample } from "./appBackdropScenes";

const KINDS: ReadonlyArray<SceneKind> = ["burst", "drift"];

/** Every cell of a scene at time `t`, as one flat list of numbers. */
function render(kind: SceneKind, seed: number, t: number, columns = 90, rows = 56): number[] {
  const scene = createScene(kind, columns, rows, seed);
  scene.frame(t);
  const sample: SceneSample = { ink: 0, glow: 0 };
  const values: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      scene.read(column, row, sample);
      values.push(sample.ink, sample.glow);
    }
  }
  return values;
}

describe("the built-in pixel scenes", () => {
  it("draws the same picture for the same seed and a different one for another seed", () => {
    for (const kind of KINDS) {
      expect(render(kind, SCENE_SEED, 3.5)).toEqual(render(kind, SCENE_SEED, 3.5));
      expect(render(kind, SCENE_SEED, 3.5)).not.toEqual(render(kind, SCENE_SEED + 1, 3.5));
    }
  });

  it("carries a scene on under the sidebar without moving the picture on the stage", () => {
    const stage = 90;
    const lead = 30;
    const rows = 56;
    const sample: SceneSample = { ink: 0, glow: 0 };
    for (const kind of KINDS) {
      const alone = createScene(kind, stage, rows, SCENE_SEED);
      const spanning = createScene(kind, stage + lead, rows, SCENE_SEED, lead);
      alone.frame(2.5);
      spanning.frame(2.5);
      let under = 0;
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < stage; column += 1) {
          alone.read(column, row, sample);
          const expected = [sample.ink, sample.glow];
          spanning.read(column + lead, row, sample);
          expect([sample.ink, sample.glow]).toEqual(expected);
        }
        for (let column = 0; column < lead; column += 1) {
          spanning.read(column, row, sample);
          under += sample.ink;
        }
      }
      if (kind !== "burst") expect(under).toBeGreaterThan(0);
    }
  });

  it("keeps ink and glow between none and full", () => {
    for (const kind of KINDS) {
      for (const t of [0, 4.2, 61]) {
        for (const value of render(kind, SCENE_SEED, t)) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("moves slowly: a few seconds on, most cells are unchanged", () => {
    for (const kind of KINDS) {
      const before = render(kind, SCENE_SEED, 10);
      const after = render(kind, SCENE_SEED, 11);
      expect(after).not.toEqual(before);
      const same = before.filter((value, index) => Math.abs(value - (after[index] ?? 0)) < 0.2);
      expect(same.length / before.length).toBeGreaterThan(0.8);
    }
  });

  it("keeps a burst's glow to one corner", () => {
    const columns = 120;
    const rows = 70;
    const scene = createScene("burst", columns, rows, SCENE_SEED);
    scene.frame(0);
    const sample: SceneSample = { ink: 0, glow: 0 };
    let corner = 0;
    let far = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        scene.read(column, row, sample);
        const onLeft = column < columns / 2;
        if (row < rows / 2 && !onLeft) corner += sample.glow;
        if (row >= rows / 2 && onLeft) far += sample.glow;
      }
    }
    expect(corner).toBeGreaterThan(far * 5);
  });

  it("hashes to the unit interval", () => {
    for (let index = -50; index < 50; index += 1) {
      const value = hashUnit(SCENE_SEED, index);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
