import { useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  setNativeSurfaceEnvironmentCard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { EnvironmentCard, Pin, PinOff, X } from "../ui/icons";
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
 * and the pinned column's 1px line. A split's narrow pane can be much
 * smaller than the window, so the card must measure the pane itself.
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
 * The title and both actions stay mounted while the active thread's details
 * arrive or change. Keeping them outside the scroll area preserves keyboard
 * focus and leaves Close within reach on short panes.
 */
export function FloatingEnvironment(props: FloatingEnvironmentProps) {
  const host = useEnvironmentCardHost();
  const [card, setCard] = useState<HTMLElement | null>(null);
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
      <header className="floating-environment__controls">
        <h2 className="floating-environment__title">
          <EnvironmentCard aria-hidden="true" size={16} />
          Environment
        </h2>
        {controls}
      </header>
      <div className="floating-environment__body">{props.children}</div>
    </section>
  );
  return host === null ? element : createPortal(element, host);
}
