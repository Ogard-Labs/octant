import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  setNativeSurfaceEnvironmentCard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Pin, PinOff, X } from "../ui/icons";
import { useEnvironmentCardHost } from "./environmentCardHost";
import { IconButton } from "./IconButton";
import { ENVIRONMENT_CARD_WIDTH } from "./rightUtilityDockModel";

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
 * The narrowest pane that takes the pinned column, the width the stylesheet
 * asks of the window. The pin is one choice for every pane, and a split's
 * 480px pane was left about 170px of thread beside the 308px column.
 */
const PINNED_COLUMN_MIN_PANE_WIDTH = 681;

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
 * Environment as a quiet floating card over the focused thread's top-right
 * corner, or pinned as a slim inspector column along the trailing inside edge
 * of the thread pane (maintainer decision, 2026-12-07). Escape closes it only
 * from inside, and only when nothing inside (a menu) used the key first.
 */
export function FloatingEnvironment(props: FloatingEnvironmentProps) {
  const host = useEnvironmentCardHost();
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const [pinned, setPinned] = useState<boolean>(readEnvironmentPinned);
  // Only a thread pane host (`.workspace-pane__environment`) can dock the
  // pinned column; a fallback stage host keeps the floating presentation.
  const pinnedHere =
    pinned && host !== null && host.classList.contains("workspace-pane__environment");
  // The pin is kept while the pane is too narrow for the column: the card
  // floats there and docks again when the pane widens.
  const paneFits = usePaneFitsPinnedColumn(host);
  const dockedInPane = pinnedHere && paneFits;
  // A native Browser page cannot be covered by DOM, so it gives way while
  // Environment floats; when pinned inside the thread pane it takes grid space
  // instead of overlapping the Browser, and still signals layout changes.
  useEffect(() => {
    const element = cardRef.current;
    if (element === null) return;
    if (dockedInPane) {
      setNativeSurfaceEnvironmentCard(undefined);
      signalNativeSurfaceLayoutChange();
      return () => {
        signalNativeSurfaceLayoutChange();
      };
    }
    setNativeSurfaceEnvironmentCard(element);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => signalNativeSurfaceLayoutChange());
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      setNativeSurfaceEnvironmentCard(undefined);
    };
  }, [host, dockedInPane]);

  const pinLabel = pinnedHere ? "Unpin Environment" : "Pin Environment to thread";
  const card = (
    <section
      aria-labelledby={titleId}
      className="floating-environment"
      data-pinned={dockedInPane ? "true" : undefined}
      ref={cardRef}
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
      <header className="floating-environment__head">
        <h2 className="floating-environment__title" id={titleId}>
          Environment
        </h2>
        <div className="floating-environment__actions">
          {host === null || !host.classList.contains("workspace-pane__environment") ? null : (
            <OctantTooltip label={pinLabel}>
              <IconButton
                aria-pressed={pinnedHere}
                className="dock-tile__control text-muted-foreground"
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
          )}
          <IconButton
            className="dock-tile__control text-muted-foreground"
            icon={X}
            label="Close Environment"
            onClick={props.onClose}
          />
        </div>
      </header>
      <div className="floating-environment__body">{props.children}</div>
    </section>
  );
  return host === null ? card : createPortal(card, host);
}
