import { useRef, useState, type ReactElement, type ReactNode } from "react";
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
  /**
   * While true the card stays closed and does not open: the trigger's own
   * menu is open, or has just handed focus back to it.
   */
  readonly held?: boolean;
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
 */
export function OctantPreviewCard(props: OctantPreviewCardProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLAnchorElement>(null);
  const held = props.held === true;
  return (
    <PreviewCard open={open && !held} onOpenChange={(next) => setOpen(next && !held)}>
      <PreviewCardTrigger
        closeDelay={150}
        delay={props.delay ?? 350}
        onFocus={props.onApproach}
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
