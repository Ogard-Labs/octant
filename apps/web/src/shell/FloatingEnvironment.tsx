import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  setNativeSurfaceEnvironmentCard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { X } from "../ui/icons";
import { useEnvironmentCardHost } from "./environmentCardHost";
import { IconButton } from "./IconButton";
import { ENVIRONMENT_CARD_WIDTH } from "./rightUtilityDockModel";

export interface FloatingEnvironmentProps {
  /** What the card holds: Environment's panel, then the cards of minimised tools. */
  readonly children: ReactNode;
  /** Closes Environment: its Close button, and Escape while focus is inside the card. */
  readonly onClose: () => void;
  /** Minimised tools stand after Environment's own content. */
  readonly shelf?: boolean;
}

/**
 * Environment as one card over the focused thread's top-right corner: a head that names
 * it once and closes it, and a body that scrolls under the head. It takes no
 * room from the thread or from the tool columns, stays open until it is
 * closed, and is dismissed by nothing outside it: a press in the thread leaves
 * it where it is. Escape closes it only from inside, and only when nothing
 * inside (a menu) used the key first, so no listener stands on the document.
 */
export function FloatingEnvironment(props: FloatingEnvironmentProps) {
  const host = useEnvironmentCardHost();
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  // A native Browser page cannot be covered by DOM, so it gives way to the
  // card; it must hear when the card comes, goes or changes size.
  useEffect(() => {
    const element = cardRef.current;
    if (element === null) return;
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
  }, [host]);
  const card = (
    <section
      aria-labelledby={titleId}
      className="floating-environment"
      ref={cardRef}
      data-shelf={props.shelf === true ? "true" : undefined}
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
        <IconButton
          className="dock-tile__control text-muted-foreground"
          icon={X}
          label="Close Environment"
          onClick={props.onClose}
        />
      </header>
      <div className="floating-environment__body">{props.children}</div>
    </section>
  );
  return host === null ? card : createPortal(card, host);
}
