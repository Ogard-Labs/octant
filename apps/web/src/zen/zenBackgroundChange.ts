import type { ZenAppearance, ZenBackground } from "@octant/contracts/zen";

type Picture = Extract<ZenBackground, { readonly kind: "image" | "builtin" }>;

/** What one press changes of a space's look. The darkness and the opacity go with every one. */
export type ZenAppearancePatch = Partial<ZenAppearance> &
  Pick<ZenAppearance, "dimming" | "elementOpacity">;

const isPicture = (background: ZenBackground): background is Picture =>
  background.kind === "image" || background.kind === "builtin";

/**
 * Whether two are one background, however its dials are turned. A color and the
 * app's own background have none, so a change to either is always a choice.
 */
export function isSameBackground(one: ZenBackground, other: ZenBackground): boolean {
  switch (one.kind) {
    case "image":
      return other.kind === "image" && other.assetId === one.assetId;
    case "builtin":
      return other.kind === "builtin" && other.presetId === one.presetId;
    case "scene":
      return other.kind === "scene" && other.scene === one.scene;
    case "solid":
    case "gradient":
    case "theme":
      return false;
  }
}

/**
 * How a space looks once a change that was made on `from` is saved, when it looks
 * like `now` by then. A background that was chosen is put there. Turning a dial does
 * not choose the one it was turned on, so a picture that has come in since stays, as
 * dark as was asked for and filling the desk the same way.
 */
export function changedAppearance(
  now: ZenAppearance,
  { from, patch }: { readonly from: ZenAppearance; readonly patch: ZenAppearancePatch },
): ZenAppearance {
  return { ...now, ...patch, background: changedBackground(now.background, from, patch) };
}

function changedBackground(
  now: ZenBackground,
  from: ZenAppearance,
  patch: ZenAppearancePatch,
): ZenBackground {
  const to = patch.background;
  const stillThere = isSameBackground(from.background, now);
  if (to !== undefined && (stillThere || !isSameBackground(from.background, to))) return to;
  if (stillThere || !isPicture(now)) return now;
  if (to !== undefined && isPicture(to)) return { ...now, overlay: to.overlay, fill: to.fill };
  // A picture has a darkness of its own, and what it came in over has only the desk's.
  return patch.dimming === from.dimming ? now : { ...now, overlay: patch.dimming };
}
