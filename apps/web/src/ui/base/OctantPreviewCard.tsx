import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  PreviewCard,
  PreviewCardPopup,
  PreviewCardPortal,
  PreviewCardPositioner,
  PreviewCardTrigger,
} from "../shadcn/preview-card";

export interface OctantPreviewCardProps {
  /** The element that opens the card on hover or keyboard focus. */
  readonly children: ReactElement;
  readonly content: ReactNode;
  /** Accessible name of the card; it has no visible heading of its own. */
  readonly label: string;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "right" | "bottom" | "left";
  /** Milliseconds of hover before the card opens; 350 when absent. */
  readonly delay?: number;
  /**
   * Stands the card beside the sidebar instead of beside its trigger: at the
   * trigger's height, 8px clear of the sidebar's right edge. A card anchored on
   * the row itself covered the sidebar's neighbouring rows or the transcript's head.
   */
  readonly besideSidebar?: boolean;
  /**
   * Called when the pointer or keyboard focus reaches the trigger, before the
   * delay has run: the moment to start loading content that loads on demand.
   */
  readonly onApproach?: () => void;
  /** While true the card stays closed and does not open. */
  readonly held?: boolean;
  /**
   * The trigger's own menu is open. The card closes and stays closed meanwhile,
   * and the focus the closing menu hands back to the trigger does not open it:
   * nobody asked to see the card by closing a menu.
   */
  readonly menuOpen?: boolean;
}

/**
 * Closes the card that opened last. Focus can rest on one trigger while the
 * pointer rests on another, and each asks for its own card: the later one
 * opens and the earlier one closes, so two never cover each other. One shared
 * Base UI handle would also hold them to one, but it opens the next trigger's
 * card with no delay while one shows, so a pointer crossing a neighbouring row
 * on its way to a card would swap the card it was going to.
 */
let closeLastCard: (() => void) | undefined;

/**
 * Whether focus arrived from a menu: from inside one that is still closing, or
 * from nowhere, which is where the browser leaves it once the menu is gone.
 */
function handedBackByMenu(from: EventTarget | null): boolean {
  return from === null || (from instanceof Element && from.closest('[role="menu"]') !== null);
}

function beside(trigger: Element | null) {
  const sidebar = trigger?.closest("[data-octant-sidebar]") ?? null;
  if (trigger === null || sidebar === null) return trigger;
  return {
    getBoundingClientRect: () => {
      const edge = sidebar.getBoundingClientRect().right;
      const row = trigger.getBoundingClientRect();
      return new DOMRect(edge, row.top, 0, row.height);
    },
  };
}

/**
 * A delayed, non-modal card that can be hovered into and clicked.
 *
 * This is the interactive sibling of `OctantTooltip`'s card surface. A tooltip
 * describes its trigger and closes the moment the pointer leaves it, so a
 * control placed inside one can never be reached; a preview card stays open
 * while the pointer crosses to it and carries no tooltip role, which is what
 * lets it hold actions. Content that only describes belongs in a tooltip.
 *
 * One card is open in a window at a time.
 */
export function OctantPreviewCard(props: OctantPreviewCardProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLAnchorElement>(null);
  const menuOpen = props.menuOpen === true;
  const held = props.held === true || menuOpen;
  // Closed for good rather than hidden, or it would come back with the menu's end.
  if (menuOpen && open) setOpen(false);
  const menuClosed = useRef(false);
  useEffect(() => {
    if (menuOpen) menuClosed.current = true;
  }, [menuOpen]);
  // The list a trigger stands in can leave the window while its card is open, as
  // the threads do when a search starts. A trigger with no box has no place to
  // anchor on, and its card went to the window's top corner.
  useEffect(() => {
    const element = trigger.current;
    if (!open || element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (element.getClientRects().length === 0) setOpen(false);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  return (
    <PreviewCard
      open={open && !held}
      onOpenChange={(next) => {
        const opens = next && !held;
        if (opens) {
          closeLastCard?.();
          closeLastCard = () => setOpen(false);
        }
        setOpen(opens);
      }}
    >
      <PreviewCardTrigger
        closeDelay={150}
        delay={props.delay ?? 350}
        onFocus={(event) => {
          const returned = menuClosed.current && handedBackByMenu(event.relatedTarget);
          menuClosed.current = false;
          if (returned) event.preventBaseUIHandler();
          else props.onApproach?.();
        }}
        onPointerEnter={props.onApproach}
        ref={trigger}
        render={props.children}
      />
      <PreviewCardPortal>
        <PreviewCardPositioner
          align={props.align ?? "center"}
          {...(props.besideSidebar === true ? { anchor: () => beside(trigger.current) } : {})}
          className="octant-preview-card__positioner"
          side={props.side ?? "bottom"}
          sideOffset={8}
        >
          <PreviewCardPopup aria-label={props.label} className="octant-preview-card" role="group">
            {props.content}
          </PreviewCardPopup>
        </PreviewCardPositioner>
      </PreviewCardPortal>
    </PreviewCard>
  );
}
