import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  setNativeSurfaceEnvironmentCard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { ENVIRONMENT_CARD_CONTROLS_SELECTOR } from "../environment/EnvironmentGroup";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Pin, PinOff, X } from "../ui/icons";
import { useEnvironmentCardHost } from "./environmentCardHost";
import { IconButton } from "./IconButton";
import { PaneDockToolsContext } from "./PaneDockTools";
import { ENVIRONMENT_CARD_WIDTH, NARROW_PRIMARY_MIN } from "./rightUtilityDockModel";

const ENVIRONMENT_PINNED_STORAGE_KEY = "octant:environment-pinned";

function readEnvironmentPinned(): boolean {
  try {
    return globalThis.localStorage?.getItem(ENVIRONMENT_PINNED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeEnvironmentPinned(pinned: boolean): void {
  try {
    globalThis.localStorage?.setItem(ENVIRONMENT_PINNED_STORAGE_KEY, pinned ? "true" : "false");
  } catch {
    // Storage may be unavailable in restricted sandboxes.
  }
}

/**
 * The narrowest pane that takes the pinned column: the one where the thread's
 * text keeps its 360px floor beside the card, with the column's 40px gutter
 * and the pinned column's 1px line (709px). Under it the card floats, as it
 * does in any pane too narrow for the column. The pin is one choice for every
 * pane: a split's 480px pane was left about 170px of thread beside the 308px
 * column, and at 681px, the width the stylesheet asks of the window, the text
 * was still squeezed to 332px.
 */
const PINNED_COLUMN_MIN_PANE_WIDTH = NARROW_PRIMARY_MIN + 40 + ENVIRONMENT_CARD_WIDTH + 1;

/** Whether the pane that hosts the card is wide enough for the pinned column. */
function usePaneFitsPinnedColumn(host: HTMLElement | null): boolean {
  const [fits, setFits] = useState(true);
  // Measured before the first paint, so a pinned card in a narrow pane is
  // never drawn docked for a frame.
  useLayoutEffect(() => {
    const pane = host?.closest(".workspace-pane") ?? null;
    if (pane === null || typeof ResizeObserver === "undefined") {
      setFits(true);
      return;
    }
    const measure = () => {
      const width = pane.getBoundingClientRect().width;
      // A pane with no box (hidden, or not laid out yet) says nothing about fit.
      setFits(width === 0 || width >= PINNED_COLUMN_MIN_PANE_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [host]);
  return fits;
}

export interface FloatingEnvironmentProps {
  /** What the card holds: Environment's panel. */
  readonly children: ReactNode;
  /** Closes Environment: its Close button, and Escape while focus is inside the card. */
  readonly onClose: () => void;
}

/**
 * Where the card's Pin and Close stand: the end of its first section's caption
 * row, which Environment's panel draws (and may portal in after this card
 * mounts, or replace when it re-renders). Followed by observing the card, so
 * the controls move with the row; null while no row offers the place.
 */
function useCaptionControlsSlot(card: HTMLElement | null): Element | null {
  const [slot, setSlot] = useState<Element | null>(null);
  useLayoutEffect(() => {
    if (card === null) return;
    const sync = () => {
      const next = card.querySelector(ENVIRONMENT_CARD_CONTROLS_SELECTOR);
      setSlot((current) => (current === next ? current : next));
    };
    sync();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(sync);
    observer.observe(card, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [card]);
  return slot;
}

/**
 * Pin and Close are rendered once, into one element that is moved between the
 * caption row and the card's own row. Rendering them into whichever place was
 * current tore both buttons down when the caption row arrived after the card,
 * so focus on Close fell to the page and Escape no longer reached the card.
 * Moving an element drops focus from inside it, so the button that had it
 * takes it back.
 *
 * Which button that was is remembered as focus enters the group, not read at
 * the move: when the caption row goes (its section is gone or replaced), the
 * group leaves the page with it before the move runs, and focus has already
 * fallen to the page. It is forgotten when focus moves on to anything else.
 */
function useMovedControls(place: Element | null): HTMLElement {
  const [mover] = useState(() => {
    const element = document.createElement("span");
    element.className = "floating-environment__controls-group";
    return element;
  });
  const lastFocused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const entered = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) lastFocused.current = event.target;
    };
    // Focus that leaves for another element is the person's move, and so is a
    // press on the page, which takes focus to nothing while the button still
    // stands. Only focus lost because the row was removed under it (the button
    // is off the page by then) is kept for the move to restore: kept after a
    // press elsewhere, a later move put focus back on Pin and the next Space
    // toggled it.
    const left = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node) {
        if (!mover.contains(next)) lastFocused.current = null;
        return;
      }
      if (event.target instanceof Node && event.target.isConnected) lastFocused.current = null;
    };
    mover.addEventListener("focusin", entered);
    mover.addEventListener("focusout", left);
    return () => {
      mover.removeEventListener("focusin", entered);
      mover.removeEventListener("focusout", left);
    };
  }, [mover]);
  useLayoutEffect(() => {
    if (place === null || mover.parentElement === place) return;
    place.append(mover);
    const focused = lastFocused.current;
    const active = document.activeElement;
    // Only focus the move took: focus that stands anywhere else stays there.
    const lost = active === null || active === document.body || mover.contains(active);
    if (focused !== null && mover.contains(focused) && lost && active !== focused)
      focused.focus({ preventScroll: true });
  }, [mover, place]);
  return mover;
}

/**
 * Environment as a quiet floating card over the focused thread's top-right
 * corner, or pinned as a slim inspector column along the trailing inside edge
 * of the thread pane (maintainer decision, 2026-12-07). It has no title row:
 * its Pin and Close end the first section's caption row (maintainer decision,
 * 2026-12-07), and the card is named for assistive technology. Escape closes
 * it only from inside, and only when nothing inside (a menu) used the key
 * first.
 */
export function FloatingEnvironment(props: FloatingEnvironmentProps) {
  const host = useEnvironmentCardHost();
  const [card, setCard] = useState<HTMLElement | null>(null);
  const slot = useCaptionControlsSlot(card);
  const [ownRow, setOwnRow] = useState<HTMLDivElement | null>(null);
  const controlsGroup = useMovedControls(slot ?? ownRow);
  const [pinned, setPinned] = useState<boolean>(readEnvironmentPinned);
  // Only a thread pane host (`.workspace-pane__environment`) can dock the
  // pinned column; a fallback stage host keeps the floating presentation.
  const canPin = host !== null && host.classList.contains("workspace-pane__environment");
  const pinnedHere = pinned && canPin;
  // The pin is kept while the pane is too narrow for the column: the card
  // floats there and docks again when the pane widens.
  const paneFits = usePaneFitsPinnedColumn(host);
  const dockedInPane = pinnedHere && paneFits;
  // A native Browser page cannot be covered by DOM, so it gives way while
  // Environment floats; when pinned inside the thread pane it takes grid space
  // instead of overlapping the Browser, and still signals layout changes.
  // A maximized side panel hides the card; its rectangle must not clip a page
  // that is still on screen.
  const maximized = useContext(PaneDockToolsContext)?.sidePanelMaximized === true;
  useEffect(() => {
    if (card === null) return;
    if (dockedInPane || maximized) {
      setNativeSurfaceEnvironmentCard(undefined);
      signalNativeSurfaceLayoutChange();
      return () => {
        signalNativeSurfaceLayoutChange();
      };
    }
    setNativeSurfaceEnvironmentCard(card);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => signalNativeSurfaceLayoutChange());
    observer?.observe(card);
    return () => {
      observer?.disconnect();
      setNativeSurfaceEnvironmentCard(undefined);
    };
  }, [card, host, dockedInPane, maximized]);

  const pinLabel = pinnedHere ? "Unpin Environment" : "Pin Environment to thread";
  const controls = (
    <>
      {canPin ? (
        <OctantTooltip label={pinLabel}>
          <IconButton
            aria-pressed={pinnedHere}
            className="floating-environment__control text-muted-foreground"
            icon={pinnedHere ? PinOff : Pin}
            label={pinLabel}
            onClick={() => {
              setPinned((current) => {
                const next = !current;
                writeEnvironmentPinned(next);
                return next;
              });
            }}
            title=""
          />
        </OctantTooltip>
      ) : null}
      <IconButton
        className="floating-environment__control text-muted-foreground"
        icon={X}
        label="Close Environment"
        onClick={props.onClose}
      />
    </>
  );
  const element = (
    <section
      aria-label="Environment"
      className="floating-environment"
      data-pinned={dockedInPane ? "true" : undefined}
      ref={setCard}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // A menu or a dialog opened from the card is portalled out of it but
        // still bubbles through React: its Escape is its own to handle.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        props.onClose();
      }}
      style={{ width: ENVIRONMENT_CARD_WIDTH }}
    >
      <div className="floating-environment__body">
        {/* With no caption row to hold them (content that draws none), the
            controls keep a row of their own at the card's top end. The row
            stays mounted, empty and undrawn, while a caption row holds them. */}
        <div className="floating-environment__controls" ref={setOwnRow} />
        {props.children}
      </div>
      {createPortal(controls, controlsGroup)}
    </section>
  );
  return host === null ? element : createPortal(element, host);
}
