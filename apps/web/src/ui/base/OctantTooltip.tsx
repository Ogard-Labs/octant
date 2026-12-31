import { useEffect, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  Tooltip,
  TooltipPopup,
  TooltipPortal,
  TooltipPositioner,
  TooltipTrigger,
} from "../shadcn/tooltip";
import { OctantKbd } from "./OctantKbd";

export interface OctantTooltipProps {
  readonly children: ReactElement;
  readonly label: ReactNode;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "right" | "bottom" | "left";
  /**
   * The element whose outer side a tip on the left or right belongs to, such
   * as a picker with a rail along its edge. A tip without room there goes above
   * the whole element, or below it, and may be as wide as it is; by itself it
   * would flip back across the names beside the rail. With no room there
   * either it moves in over the element, so that its words stay whole.
   */
  readonly outsideOf?: RefObject<HTMLElement | null>;
  /**
   * `"inverted"` is the compact label chip. `"card"` puts structured content
   * on the ordinary raised surface instead: content that paints its own
   * `--oct-fg` text disappears against the inverted ground.
   */
  readonly surface?: "inverted" | "card";
  /**
   * A one-word chip for the rail: it opens beside the control, centred on it,
   * and stays small so it covers as little of the sidebar as it must.
   */
  readonly compact?: boolean;
  /**
   * The key that does what the control does, as a quiet key cap after the
   * label. It is a hint for a sighted reader: the control's own name stays the
   * accessible name.
   */
  readonly shortcut?: string | undefined;
  /** Suppress opening the tooltip (for example while its trigger's popover is open). */
  readonly disabled?: boolean;
  /** Asked as it would open: false when the control already shows all the label says. */
  readonly when?: (() => boolean) | undefined;
}

/**
 * How focus last arrived: by a pointer press, by a key that moves focus, or by
 * a key that acts (Escape, Enter, Space), which is how a sheet or a menu hands
 * focus back to its trigger. Only the key that moves focus earns a tooltip.
 */
let lastInput: "pointer" | "navigation" | "action" = "action";

/**
 * Marks a tooltip whose words wrap to more than one line, so it is drawn as a
 * tooltip card with the large corner; a one-line label keeps the small one.
 * A paragraph in the one-line chip's 8px corner read as a squared-off box.
 */
function markWrapped(popup: HTMLElement | null): (() => void) | undefined {
  if (popup === null) return undefined;
  const measure = () => {
    const style = getComputedStyle(popup);
    const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.25;
    const inner =
      popup.clientHeight -
      Number.parseFloat(style.paddingTop || "0") -
      Number.parseFloat(style.paddingBottom || "0");
    popup.dataset.wrapped = line > 0 && inner > line * 1.5 ? "true" : "false";
  };
  measure();
  if (typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(popup);
  return () => observer.disconnect();
}

/** The widest short label (octant.css), its gap to the trigger and the window's margin. */
const ROOM_BESIDE = 280 + 8 + 6;

/** Asked of the element, not of each label, so all the tips of one rail stand in one place. */
function hasRoomBeside(
  element: HTMLElement | null | undefined,
  side: OctantTooltipProps["side"],
): boolean {
  if (element === null || element === undefined) return true;
  const box = element.getBoundingClientRect();
  if (side === "left") return box.left >= ROOM_BESIDE;
  if (side === "right") return window.innerWidth - box.right >= ROOM_BESIDE;
  return true;
}

const NAVIGATION_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
let watchers = 0;
const onPointerDown = () => {
  lastInput = "pointer";
};
const onKeyDown = (event: KeyboardEvent) => {
  lastInput = NAVIGATION_KEYS.has(event.key) ? "navigation" : "action";
};

function useWatchInputModality(): void {
  useEffect(() => {
    if (watchers === 0) {
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("keydown", onKeyDown, true);
    }
    watchers += 1;
    return () => {
      watchers -= 1;
      if (watchers === 0) {
        window.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("keydown", onKeyDown, true);
      }
    };
  }, []);
}

/**
 * Opaque, collision-aware tooltip for compact shell controls. It opens on
 * hover (after the shared delay) and on keyboard focus-visible, never on focus
 * a click or a sheet's return of focus caused, and it closes on pointer leave,
 * on a press and on Escape. Left to the library, focus handed back to a rail
 * button after what it opened closed drew a tooltip that pointer leave could
 * not close, and it covered the account row.
 */
export function OctantTooltip(props: OctantTooltipProps) {
  useWatchInputModality();
  const [open, setOpen] = useState(false);
  const [beside, setBeside] = useState(true);
  const [inTheWay, setInTheWay] = useState(false);
  // What the tip stands above or below, where it has no room beside it.
  const frame = beside ? undefined : props.outsideOf;
  const visible = open && props.disabled !== true;
  // Escape closes it from wherever focus is; a press and pointer leave are
  // the library's own closes (closeOnClick and the hover hook).
  useEffect(() => {
    if (!visible) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [visible]);
  return (
    <Tooltip
      disableHoverablePopup={inTheWay}
      onOpenChange={(next, details) => {
        if (next && (props.disabled === true || props.when?.() === false)) return;
        if (next && details.reason === "trigger-focus" && lastInput !== "navigation") return;
        if (next) setBeside(hasRoomBeside(props.outsideOf?.current, props.side));
        setOpen(next);
      }}
      open={visible}
    >
      {/* Half a second: a pointer crossing a row of icon buttons on its way
          somewhere else names none of them. At 150ms every button it passed
          flashed its label, which is how a web page behaves and not a
          desktop app. */}
      <TooltipTrigger closeOnClick delay={500} render={props.children} />
      <TooltipPortal>
        <TooltipPositioner
          align={props.align ?? "center"}
          className="octant-tooltip__positioner"
          side={props.side ?? "bottom"}
          sideOffset={props.compact === true ? 6 : 8}
          {...(frame === undefined
            ? {}
            : {
                align: "start",
                anchor: frame,
                // With an alignment that flips, the library first tries above
                // and below; `sticky` then moves a tip that fits in neither
                // into the window.
                collisionAvoidance: { side: "flip", align: "flip", fallbackAxisSide: "none" },
                side: "top",
                sticky: true,
              })}
        >
          <TooltipPopup
            className={[
              "octant-tooltip",
              props.surface === "card" ? "octant-tooltip--card" : "",
              props.compact === true ? "octant-tooltip--compact" : "",
              frame === undefined ? "" : "octant-tooltip--wide",
            ]
              .filter((name) => name !== "")
              .join(" ")}
            onPointerMove={(event) => {
              // Moved in over the element, it lets the pointer through to what
              // it covers: the rail's first button could not be reached.
              const box = frame?.current?.getBoundingClientRect();
              if (box !== undefined && event.clientY > box.top && event.clientY < box.bottom) {
                setInTheWay(true);
              }
            }}
            ref={markWrapped}
            role="tooltip"
          >
            {props.label}
            {props.shortcut === undefined ? null : (
              <OctantKbd className="octant-tooltip__key" decorative>
                {props.shortcut}
              </OctantKbd>
            )}
          </TooltipPopup>
        </TooltipPositioner>
      </TooltipPortal>
    </Tooltip>
  );
}
