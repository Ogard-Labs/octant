import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
  const dockedInPane =
    pinned && host !== null && host.classList.contains("workspace-pane__environment");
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

  const pinLabel = dockedInPane ? "Unpin Environment" : "Pin Environment to thread";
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
                aria-pressed={dockedInPane}
                className="dock-tile__control text-muted-foreground"
                icon={dockedInPane ? PinOff : Pin}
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
