import type { CanvasFlowTransition } from "@octant/contracts/canvas";
import { readDesignFrameLinks } from "./canvasDesignLayerPolicy";

/**
 * How a page that moves by `:target` alone draws a transition's motion.
 *
 * Such a page (a design's frames in one page, or an exported flow site) knows
 * the frame or screen it reached and not the link that took it there, so each
 * one enters the way the first transition into it moves, in the order the
 * design or flow lists them. One that no transition with motion reaches is a
 * cut. The rules are written from checked ids and the two motions Octant
 * draws, never from markup, and under Reduce motion, the system's or
 * Octant's own, every entrance is a cut.
 */

const ENTRANCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,300}$/;

/**
 * What holds the frames or screens, which a push clips across, so a screen
 * entering from beside it never widens what scrolls. A flow site clips its own
 * section alone, since an export holds other blocks a reader may scroll across.
 */
const ENTRANCE_CLIP = {
  ".octant-frame": "body",
  ".oct-flow-screen": ".oct-flow-site",
} as const;

/** The screens of a flow a transition with motion reaches, each with the first such motion. */
export function canvasFlowScreenEntrances(
  edges: ReadonlyArray<{
    readonly toScreenId: string;
    readonly transition?: CanvasFlowTransition | undefined;
  }>,
): ReadonlyMap<string, CanvasFlowTransition> {
  const entrances = new Map<string, CanvasFlowTransition>();
  for (const edge of edges) {
    const to = String(edge.toScreenId);
    if (edge.transition !== undefined && !entrances.has(to)) entrances.set(to, edge.transition);
  }
  return entrances;
}

/**
 * The frames of a design a link with motion reaches, each with the first such
 * motion in frame order. A link to a section enters nothing: the frame that
 * holds it is shown by `:has(:target)`, which is not an entrance.
 */
export function designFrameEntrances(
  frames: ReadonlyArray<{ readonly frameId: string; readonly html: string }>,
): ReadonlyMap<string, CanvasFlowTransition> {
  const known = new Set(frames.map((frame) => String(frame.frameId)));
  const entrances = new Map<string, CanvasFlowTransition>();
  for (const frame of frames) {
    if (!frame.html.includes("data-octant-transition")) continue;
    for (const link of readDesignFrameLinks(frame.html)) {
      if (link.transition === undefined || !known.has(link.frameId)) continue;
      if (!entrances.has(link.frameId)) entrances.set(link.frameId, link.transition);
    }
  }
  return entrances;
}

/**
 * The rules that animate each entrance: `selector` is the class of the page's
 * frames or screens, and each key of `entrances` the `id` an anchor reaches.
 * Empty when nothing enters with motion, so a page without transitions keeps
 * its bytes.
 */
export function canvasEntranceStyles(
  selector: ".octant-frame" | ".oct-flow-screen",
  entrances: ReadonlyMap<string, CanvasFlowTransition>,
): string {
  const checked = [...entrances].filter(([id]) => ENTRANCE_ID.test(id));
  if (checked.length === 0) return "";
  const rules = checked.map(
    ([id, transition]) =>
      `:root:not([data-octant-reduced-motion="true"]) ${selector}[id="${id}"]:target{animation:oct-enter-${transition} var(--oct-motion-panel, 300ms) var(--oct-ease-motion, cubic-bezier(0.22, 1, 0.36, 1)) both}`,
  );
  const pushes = checked.some(([, transition]) => transition === "push");
  return [
    ...(pushes ? [`${ENTRANCE_CLIP[selector]}{overflow-x:clip}`] : []),
    `@media (prefers-reduced-motion: no-preference){${rules.join("")}}`,
    "@keyframes oct-enter-fade{from{opacity:0}}",
    "@keyframes oct-enter-push{from{opacity:0;transform:translateX(12%)}}",
  ].join("\n");
}
