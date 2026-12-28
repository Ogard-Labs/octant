import { describe, expect, it } from "vitest";
import { pinchFingers, pinchPath, type PinchFingers } from "./pinchPath";

const screen = { width: 1200, height: 2600 };

/** How far apart the two fingers are, in the screen's own pixels. */
function gaps(fingers: PinchFingers) {
  const between = (end: "from" | "to") =>
    Math.hypot(
      (fingers.first[end].x - fingers.second[end].x) * screen.width,
      (fingers.first[end].y - fingers.second[end].y) * screen.height,
    );
  return { before: between("from"), after: between("to") };
}

describe("pinch paths", () => {
  it("changes the distance between the fingers by exactly the zoom asked for", () => {
    for (const scale of [0.25, 0.5, 1.5, 2, 4]) {
      const fingers = pinchFingers({ x: 600, y: 1300 }, scale, screen);
      if (fingers === undefined) throw new Error("There is room in the middle of the screen.");
      const { before, after } = gaps(fingers);
      expect(after / before).toBeCloseTo(scale);
    }
  });

  it("keeps both fingers on the screen, off its edges and centred on the point", () => {
    const center = { x: 200, y: 700 };
    const fingers = pinchFingers(center, 2, screen);
    if (fingers === undefined) throw new Error("There is room at this point.");
    for (const end of ["from", "to"] as const) {
      const [one, other] = [fingers.first[end], fingers.second[end]];
      expect(((one.x + other.x) / 2) * screen.width).toBeCloseTo(center.x);
      expect(((one.y + other.y) / 2) * screen.height).toBeCloseTo(center.y);
      for (const finger of [one, other]) {
        expect(finger.x).toBeGreaterThan(0.02);
        expect(finger.x).toBeLessThan(0.98);
        expect(finger.y).toBeGreaterThan(0.02);
        expect(finger.y).toBeLessThan(0.98);
      }
    }
  });

  it("lays the fingers along the side with room for them", () => {
    const nearTheTop = pinchFingers({ x: 600, y: 60 }, 2, screen);
    expect(nearTheTop?.first.to.y).toBe(nearTheTop?.second.to.y);
    const nearTheSide = pinchFingers({ x: 60, y: 1300 }, 2, screen);
    expect(nearTheSide?.first.to.x).toBe(nearTheSide?.second.to.x);
  });

  it("answers nothing where two fingers cannot make the change", () => {
    expect(pinchFingers({ x: 10, y: 10 }, 2, screen)).toBeUndefined();
    // Room for two fingers, but not for them to come ten times closer.
    expect(pinchFingers({ x: 60, y: 60 }, 0.1, screen)).toBeUndefined();
    expect(pinchFingers({ x: 600, y: 1300 }, 0, screen)).toBeUndefined();
    expect(pinchFingers({ x: 600, y: 1300 }, Number.NaN, screen)).toBeUndefined();
  });

  it("moves both fingers at once, from where they start to exactly where they end", () => {
    const fingers = pinchFingers({ x: 600, y: 1300 }, 2, screen);
    if (fingers === undefined) throw new Error("There is room in the middle of the screen.");
    const path = pinchPath(fingers, 320);
    expect(path[0]).toEqual({
      first: fingers.first.from,
      second: fingers.second.from,
      atMs: 0,
    });
    expect(path.at(-1)).toEqual({ first: fingers.first.to, second: fingers.second.to, atMs: 320 });
    expect(path).toHaveLength(21);
  });
});
