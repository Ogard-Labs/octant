import type { CanvasFlowTransition } from "@octant/contracts/canvas";
import { designFrameTransitionOf, readDesignFrameLinks } from "./canvasDesignLayerPolicy";
import { canvasFlowTransitionName } from "./canvasFlowLayout";

/**
 * How a page that moves by `:target` alone draws a transition's motion.
 *
 * Such a page (a design's frames in one page, or an exported flow site) knows
 * the element its address names and nothing else, so the address carries the
 * motion. A link with motion names its frame or screen's own anchor and the
 * motion joined by `~` (`canvasEntranceAnchor`), which no frame, screen or
 * flow scope id holds. The page wraps that frame or screen's content in one
 * element per motion that reaches it, each with that id
 * (`canvasEntranceWrap`): following the link shows the frame, as a link to a
 * section inside it does, and the wrapper named moves in. So every link moves
 * the way it was set, and a link without motion names the frame itself and
 * cuts. The rules are written from checked ids and the two motions Octant
 * draws, never from markup, and under Reduce motion, the system's or
 * Octant's own, every entrance is a cut.
 */

const ENTRANCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,300}$/;

/** The class of the element that moves a frame or screen's content in. */
const ENTRANCE_CLASS = "octant-entrance";

/**
 * What holds the frames or screens, which a push clips across, so a screen
 * entering from beside it never widens what scrolls. A flow site clips its own
 * section alone, since an export holds other blocks a reader may scroll across.
 */
const ENTRANCE_CLIP = {
  ".octant-frame": "body",
  ".oct-flow-screen": ".oct-flow-site",
} as const;

/** The motions that reach each frame or screen, each once, in the order first met. */
export type CanvasEntrances = ReadonlyMap<string, ReadonlyArray<CanvasFlowTransition>>;

function addEntrance(
  entrances: Map<string, CanvasFlowTransition[]>,
  to: string,
  transition: CanvasFlowTransition,
): void {
  const motions = entrances.get(to) ?? [];
  if (!motions.includes(transition)) motions.push(transition);
  entrances.set(to, motions);
}

/** The address a link with motion reaches a frame or screen at. */
export function canvasEntranceAnchor(anchorId: string, transition: CanvasFlowTransition): string {
  return `${anchorId}~${transition}`;
}

/** The screens of a flow a transition with motion reaches, with each motion that reaches it. */
export function canvasFlowScreenEntrances(
  edges: ReadonlyArray<{
    readonly toScreenId: string;
    readonly transition?: CanvasFlowTransition | undefined;
  }>,
): CanvasEntrances {
  const entrances = new Map<string, CanvasFlowTransition[]>();
  for (const edge of edges) {
    if (edge.transition !== undefined)
      addEntrance(entrances, String(edge.toScreenId), edge.transition);
  }
  return entrances;
}

/**
 * The frames of a design a link with motion reaches, with each motion that
 * reaches it, in frame order. A link to a section enters nothing: the frame
 * that holds it is shown by `:has(:target)`, which is not an entrance.
 */
export function designFrameEntrances(
  frames: ReadonlyArray<{ readonly frameId: string; readonly html: string }>,
): CanvasEntrances {
  const known = new Set(frames.map((frame) => String(frame.frameId)));
  const entrances = new Map<string, CanvasFlowTransition[]>();
  for (const frame of frames) {
    if (!frame.html.includes("data-octant-transition")) continue;
    for (const link of readDesignFrameLinks(frame.html)) {
      if (link.transition === undefined || !known.has(link.frameId)) continue;
      addEntrance(entrances, link.frameId, link.transition);
    }
  }
  return entrances;
}

/** The words a frame's caption names its entrances with: "Push in", or "Fade or push in". */
export function canvasEntranceCaption(
  transitions: ReadonlyArray<CanvasFlowTransition>,
): string | undefined {
  const [first, ...rest] = transitions.map(canvasFlowTransitionName);
  if (first === undefined) return undefined;
  return [first, ...rest.map((name) => name.toLowerCase())].join(" or ") + " in";
}

const ANCHOR_TAG = /<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const TRANSITION_IN_TAG = /\sdata-octant-transition\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const FRAGMENT_HREF_IN_TAG = /(\shref\s*=\s*)(?:"#([^"]*)"|'#([^']*)')/i;

/**
 * A design frame's markup with each link that has motion pointed at the
 * address that moves its frame in, where the page wraps that frame for that
 * motion (`entrances`). Any other link, and one whose frame has no such
 * wrapper, is left as written, so it reaches its frame with a cut.
 */
export function designFrameEntranceLinks(html: string, entrances: CanvasEntrances): string {
  if (entrances.size === 0 || !html.includes("data-octant-transition")) return html;
  return html.replace(ANCHOR_TAG, (tag) => {
    const motion = TRANSITION_IN_TAG.exec(tag);
    const transition = designFrameTransitionOf(motion?.[1] ?? motion?.[2] ?? motion?.[3]);
    if (transition === undefined) return tag;
    return tag.replace(
      FRAGMENT_HREF_IN_TAG,
      (whole, lead: string, double: string | undefined, single: string | undefined) => {
        const frameId = double ?? single;
        if (frameId === undefined || entrances.get(frameId)?.includes(transition) !== true) {
          return whole;
        }
        const quote = double === undefined ? "'" : '"';
        return `${lead}${quote}#${canvasEntranceAnchor(frameId, transition)}${quote}`;
      },
    );
  });
}

/**
 * A frame or screen's content wrapped once for each motion that reaches it,
 * the first motion outermost, so the address of each names an element that
 * holds the whole content and moves it in. Content no motion reaches is
 * returned as it is.
 */
export function canvasEntranceWrap(
  anchorId: string,
  transitions: ReadonlyArray<CanvasFlowTransition> | undefined,
  inner: string,
): string {
  let wrapped = inner;
  for (const transition of [...(transitions ?? [])].reverse()) {
    const id = canvasEntranceAnchor(anchorId, transition);
    if (!ENTRANCE_ID.test(id)) continue;
    wrapped = `<div class="${ENTRANCE_CLASS}" id="${id}">${wrapped}</div>`;
  }
  return wrapped;
}

/**
 * The rules that animate each entrance: `selector` is the class of the page's
 * frames or screens, and each key of `entrances` the `id` of a frame or screen
 * whose content `canvasEntranceWrap` wrapped. Empty when nothing enters with
 * motion, so a page without transitions keeps its bytes.
 */
export function canvasEntranceStyles(
  selector: ".octant-frame" | ".oct-flow-screen",
  entrances: CanvasEntrances,
): string {
  const checked = [...entrances].flatMap(([anchorId, transitions]) =>
    transitions.flatMap((transition) => {
      const id = canvasEntranceAnchor(anchorId, transition);
      return ENTRANCE_ID.test(id) ? [[id, transition] as const] : [];
    }),
  );
  if (checked.length === 0) return "";
  const rules = checked.map(
    ([id, transition]) =>
      `:root:not([data-octant-reduced-motion="true"]) .${ENTRANCE_CLASS}[id="${id}"]:target{animation:oct-enter-${transition} var(--oct-motion-panel, 300ms) var(--oct-ease-motion, cubic-bezier(0.22, 1, 0.36, 1)) both}`,
  );
  const pushes = checked.some(([, transition]) => transition === "push");
  return [
    ...(pushes ? [`${ENTRANCE_CLIP[selector]}{overflow-x:clip}`] : []),
    `@media (prefers-reduced-motion: no-preference){${rules.join("")}}`,
    "@keyframes oct-enter-fade{from{opacity:0}}",
    "@keyframes oct-enter-push{from{opacity:0;transform:translateX(12%)}}",
  ].join("\n");
}
