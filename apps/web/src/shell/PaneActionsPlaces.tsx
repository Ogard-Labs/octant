import { useMemo } from "react";
import {
  releasePaneActionsHost,
  setPaneActionsHost,
  type PaneActionsSlot,
} from "./paneActionsHost";

/**
 * The places Open in and the Project actions are drawn into: the active
 * thread pane's header, and the Project's own page when it is the active
 * surface. Each place is handed to the window as the
 * header mounts, and released only while it is still that header's own, so two
 * panes trading focus in one commit leave the new header's places in force.
 */
export function PaneActionsPlaces() {
  const refs = useMemo(() => {
    const place = (slot: PaneActionsSlot) => {
      let mounted: HTMLElement | null = null;
      return (element: HTMLElement | null) => {
        if (element !== null) {
          mounted = element;
          setPaneActionsHost(slot, element);
        } else if (mounted !== null) {
          releasePaneActionsHost(slot, mounted);
          mounted = null;
        }
      };
    };
    return { openIn: place("open-in"), projectActions: place("project-actions") };
  }, []);
  return (
    <span className="workspace-pane__actions">
      <span ref={refs.openIn} />
      <span ref={refs.projectActions} />
    </span>
  );
}
