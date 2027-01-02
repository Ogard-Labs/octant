import type { ZenBackground, ZenBackgroundAssetId } from "@octant/contracts/zen";
import { describe, expect, it } from "vitest";
import { afterBackgroundChange } from "./zenBackgroundChange";

const LOFOTEN = {
  kind: "builtin",
  presetId: "lofoten-night",
  overlay: 20,
  fill: "cover",
} as const satisfies ZenBackground;
const PINES = {
  kind: "scene",
  scene: "pines",
  dots: "medium",
  still: false,
} as const satisfies ZenBackground;
const COLOR = { kind: "solid", color: "#1a1a2e" } as const satisfies ZenBackground;

const picture = (end: string) =>
  ({
    kind: "image",
    assetId: `00000000-0000-4000-8000-0000000000${end}` as ZenBackgroundAssetId,
    overlay: 40,
    fill: "cover",
  }) as const satisfies ZenBackground;
const ADDED = picture("01");

describe("a change to a background that is saved after a picture was added", () => {
  const choices: ReadonlyArray<readonly [string, ZenBackground, ZenBackground]> = [
    ["a scenery", LOFOTEN, PINES],
    ["another picture", LOFOTEN, { ...LOFOTEN, presetId: "nordic-fjord-aurora" }],
    ["the app's background", LOFOTEN, { kind: "theme" }],
    ["another color", COLOR, { ...COLOR, color: "#334455" }],
  ];
  it.each(choices)("puts %s there that was chosen", (_, from, to) => {
    expect(afterBackgroundChange(ADDED, { from, to })).toEqual(to);
  });

  it.each([
    ["one of Octant's pictures", LOFOTEN],
    ["the picture before it", picture("02")],
  ] as const)("keeps the added one, with the dials that were turned on %s", (_, from) => {
    const to: ZenBackground = { ...from, overlay: 65, fill: "contain" };
    expect(afterBackgroundChange(ADDED, { from, to })).toEqual({
      ...ADDED,
      overlay: 65,
      fill: "contain",
    });
  });

  it("keeps the added one as it came when a scenery's dots were changed", () => {
    const to: ZenBackground = { ...PINES, dots: "coarse" };
    expect(afterBackgroundChange(ADDED, { from: PINES, to })).toEqual(ADDED);
  });
});

it("turns a dial on the background it was turned on while nothing else has come in", () => {
  const darker: ZenBackground = { ...LOFOTEN, overlay: 65 };
  expect(afterBackgroundChange(LOFOTEN, { from: LOFOTEN, to: darker })).toEqual(darker);
  const darkest: ZenBackground = { ...LOFOTEN, overlay: 80 };
  expect(afterBackgroundChange(LOFOTEN, { from: darker, to: darkest })).toEqual(darkest);
});
