import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  RETURN_MARGIN,
  headerIsSqueezed,
  headerRoomWatchers,
  headerSpareRoom,
} from "./paneHeaderRoom";

/** The gap between the Project's mark and its name (`--oct-space-2`). */
const MARK_GAP = 8;

/** The gap beside the breadcrumb slash inside `.workspace-pane__grip` (`--oct-space-2`). */
const CRUMB_GAP = 8;

/** What the state chip's widest word, "Permission", takes beside its glyph. */
const STATE_WORD = 80;

/**
 * Whether the Project's name has dropped to its mark, and with it the state
 * chip's word to its glyph. It is the last step of a narrow header before the
 * title truncates: the free run gives way, the More menu drops its word, the
 * Project actions fold, and only once no action stands inline does the name go.
 * It comes back first on the way out, before any action. Measured on the lead
 * so a Project with no saved action folds too.
 *
 * `shape` changes when the header gains or loses a part the fold watches.
 */
export function usePaneNameFold(lead: RefObject<HTMLElement | null>, shape: string): boolean {
  const [folded, setFolded] = useState(false);
  const foldedNow = useRef(false);
  foldedNow.current = folded;
  const nameWidth = useRef(0);
  useLayoutEffect(() => {
    const element = lead.current;
    if (element === null) return;
    const measure = () => {
      const name = element.querySelector(".workspace-pane__context-name");
      if (name === null) {
        if (foldedNow.current) setFolded(false);
        return;
      }
      if (!foldedNow.current) {
        // Folding hides both the Project's name (plus its gap from the mark)
        // and the breadcrumb slash (plus its flex gap in `.workspace-pane__grip`).
        // Omitting the slash or using a truncated box width underestimated the
        // room needed to unfold at 760px (13px scale), causing a 60 Hz fold loop.
        const rectWidth = name.getBoundingClientRect().width;
        const measuredName =
          name instanceof HTMLElement && name.clientWidth > 0 && name.scrollWidth > name.clientWidth
            ? Math.max(rectWidth, name.scrollWidth)
            : rectWidth;
        const crumb = element.querySelector(".workspace-pane__crumb");
        const crumbRectWidth = crumb === null ? 0 : crumb.getBoundingClientRect().width;
        const crumbWidth = crumbRectWidth > 0 ? crumbRectWidth + CRUMB_GAP : 0;
        nameWidth.current = measuredName + MARK_GAP + crumbWidth;
        // An action still inline folds first: its own measurement runs on the
        // same signal, and the name waits for the room that frees.
        if (headerIsSqueezed(element) && element.querySelector("[data-action-id]") === null)
          setFolded(true);
        return;
      }
      // The chip may have come while the name was folded, so its word was never
      // measured: the widest one stands for it.
      const wordWidth = element.querySelector(".workspace-pane__status") === null ? 0 : STATE_WORD;
      if (
        !headerIsSqueezed(element) &&
        headerSpareRoom(element) >= nameWidth.current + wordWidth + RETURN_MARGIN
      )
        setFolded(false);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const watched of headerRoomWatchers(element)) observer.observe(watched);
    return () => observer.disconnect();
  }, [lead, shape]);
  return folded;
}
