import { ChevronLeft, ChevronRight } from "../ui/icons";
import { IconButton } from "./IconButton";
import type { WindowHistory } from "./windowHistory";

/**
 * Back and forward through the pages and tabs this window opened. They stand
 * beside the sidebar control at the window's corner, where a Mac window keeps
 * its navigation, and stay in place (disabled) at either end so nothing shifts
 * as history grows.
 */
export function WindowHistoryButtons(props: {
  readonly history: WindowHistory;
  readonly className?: string;
}) {
  return (
    <>
      <IconButton
        className={props.className}
        disabled={!props.history.canGoBack}
        icon={ChevronLeft}
        iconSize={20}
        label="Back"
        onClick={props.history.goBack}
      />
      <IconButton
        className={props.className}
        disabled={!props.history.canGoForward}
        icon={ChevronRight}
        iconSize={20}
        label="Forward"
        onClick={props.history.goForward}
      />
    </>
  );
}
