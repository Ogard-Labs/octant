import type { ZenBackground } from "@octant/contracts/zen";

type Picture = Extract<ZenBackground, { readonly kind: "image" | "builtin" }>;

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
 * What a space stands on after a change that was made on `from`, when it stands on
 * `now` by the time the change is saved. A background that was chosen is put there.
 * Turning a dial does not choose the one it was turned on, so a picture that has come
 * in since stays, as dark as was asked for and filling the desk the same way.
 */
export function afterBackgroundChange(
  now: ZenBackground,
  { from, to }: { readonly from: ZenBackground; readonly to: ZenBackground },
): ZenBackground {
  if (!isSameBackground(from, to) || isSameBackground(from, now)) return to;
  return isPicture(now) && isPicture(to) ? { ...now, overlay: to.overlay, fill: to.fill } : now;
}
