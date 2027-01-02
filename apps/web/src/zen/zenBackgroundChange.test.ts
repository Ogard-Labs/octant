import {
  DEFAULT_ZEN_APPEARANCE,
  type ZenAppearance,
  type ZenBackground,
  type ZenBackgroundAssetId,
} from "@octant/contracts/zen";
import { describe, expect, it } from "vitest";
import { changedAppearance } from "./zenBackgroundChange";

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

/** A space on a background, with the darkness and the opacity every press sends along. */
const on = (background: ZenBackground, dimming = 0): ZenAppearance => ({
  ...DEFAULT_ZEN_APPEARANCE,
  dimming,
  elementOpacity: 1,
  background,
});

describe("a change that is saved after a picture was added", () => {
  const choices: ReadonlyArray<readonly [string, ZenBackground, ZenBackground]> = [
    ["a scenery", LOFOTEN, PINES],
    ["another picture", LOFOTEN, { ...LOFOTEN, presetId: "nordic-fjord-aurora" }],
    ["the app's background", LOFOTEN, { kind: "theme" }],
    ["another color", COLOR, { ...COLOR, color: "#334455" }],
  ];
  it.each(choices)("puts %s there that was chosen", (_, from, to) => {
    const patch = { dimming: 0, elementOpacity: 1, background: to };
    expect(changedAppearance(on(ADDED), { from: on(from), patch })).toEqual(on(to));
  });

  it.each([
    ["one of Octant's pictures", LOFOTEN],
    ["the picture before it", picture("02")],
  ] as const)("keeps the added one, with the dials that were turned on %s", (_, from) => {
    const background: ZenBackground = { ...from, overlay: 65, fill: "contain" };
    const patch = { dimming: 65, elementOpacity: 1, background };
    expect(changedAppearance(on(ADDED), { from: on(from), patch })).toEqual(
      on({ ...ADDED, overlay: 65, fill: "contain" }, 65),
    );
  });

  it.each([
    ["a scenery", PINES],
    ["a color", COLOR],
    ["the app's background", { kind: "theme" }],
  ] as const)("makes the added one as light as %s was made meanwhile", (_, from) => {
    const patch = { dimming: 10, elementOpacity: 1 };
    expect(changedAppearance(on(ADDED, 30), { from: on(from, 30), patch })).toEqual(
      on({ ...ADDED, overlay: 10 }, 10),
    );
  });

  it.each([
    ["a scenery's dots were", { background: { ...PINES, dots: "coarse" } }],
    ["the opacity of the windows was", { elementOpacity: 0.5 }],
  ] as const)("keeps the added one as it came when %s changed", (_, change) => {
    const patch = { dimming: 30, elementOpacity: 1, ...change };
    const changed = changedAppearance(on(ADDED, 30), { from: on(PINES, 30), patch });
    expect(changed).toEqual({ ...on(ADDED, 30), elementOpacity: patch.elementOpacity });
  });
});

it("turns a dial on the background it was turned on while nothing else has come in", () => {
  const darker = on({ ...LOFOTEN, overlay: 65 }, 65);
  const darkest = on({ ...LOFOTEN, overlay: 80 }, 80);
  expect(changedAppearance(on(LOFOTEN), { from: on(LOFOTEN), patch: darker })).toEqual(darker);
  expect(changedAppearance(on(LOFOTEN), { from: darker, patch: darkest })).toEqual(darkest);
  const dimmed = { dimming: 45, elementOpacity: 1 };
  expect(changedAppearance(on(PINES), { from: on(PINES), patch: dimmed })).toEqual(on(PINES, 45));
});
