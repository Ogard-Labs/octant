import { useMemo } from "react";
import { markHolds } from "../ui/holds";
import {
  releasePaneActionsHost,
  setPaneActionsHost,
  type PaneActionsSlot,
} from "./paneActionsHost";

/**
 * The place the Project actions are drawn into: the active thread pane's
 * header, and the Project's own page when it is the active surface. The place
 * is handed to the window as the header mounts, and released only while it is
 * still that header's own, so two panes trading focus in one commit leave the
 * new header's place in force.
 */
export function PaneActionsPlaces() {
  const refs = useMemo(() => {
    const place = (slot: PaneActionsSlot) => {
      let mounted: HTMLElement | null = null;
      let unmark: (() => void) | undefined;
      return (element: HTMLElement | null) => {
        if (element !== null) {
          mounted = element;
          unmark = markHolds(element);
          setPaneActionsHost(slot, element);
        } else if (mounted !== null) {
          unmark?.();
          releasePaneActionsHost(slot, mounted);
          mounted = null;
        }
      };
    };
    return { projectActions: place("project-actions") };
  }, []);
  return (
    <span className="workspace-pane__actions">
      <span ref={refs.projectActions} />
    </span>
  );
}
