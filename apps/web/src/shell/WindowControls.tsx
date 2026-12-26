import { PanelLeft, PanelLeftOpen, Search, TriangleAlert } from "../ui/icons";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { NewThreadButton } from "./NewThreadButton";
import { IconButton } from "./IconButton";
import type { WindowHistory } from "./windowHistory";
import { WindowHistoryButtons } from "./WindowHistoryButtons";

export interface WindowControlsProps {
  readonly sidebarHidden: boolean;
  /** Threads wait on the person and nothing else in view says so: the sidebar and the rail are away. */
  readonly needsYou?: boolean;
  /**
   * The side panel is shown. With the sidebar hidden, Back and Forward give
   * way to it in a window 840px wide or narrower (shell.css).
   */
  readonly sidePanelOpen?: boolean;
  /** Hides the sidebar while it is open and shows it while it is hidden. */
  readonly onToggleSidebar: () => void;
  readonly history: WindowHistory;
  /** Opens thread search; drawn here only while the list that offers it is hidden. */
  readonly onOpenSearch: () => void;
  readonly newThreadLabel: string;
  /** Starts a thread; drawn here only while the list that offers it is hidden. */
  readonly onNewThread: () => void;
  readonly onNewCoordinator?: (() => void) | undefined;
  /** Present only while Zen needs recovery. */
  readonly onRecoverZen?: () => void;
}

/**
 * The window's own controls, at its top-left corner after the Mac window
 * buttons: one cluster at one place, whatever the sidebar and the icon rail
 * are doing. Hide sidebar, Back and Forward stand in both sidebar states;
 * Search and New thread join after Forward only while the sidebar list that
 * holds them is hidden. Mode switching lives in the expanded sidebar header
 * and command palette rather than floating in a collapsed top bar.
 */
export function WindowControls(props: WindowControlsProps) {
  const searchShortcut = useActionShortcut("thread-search");
  return (
    <div
      aria-label="Window controls"
      className="window-controls"
      data-coordinator={props.onNewCoordinator === undefined ? undefined : "true"}
      data-history-gives-way={
        props.sidebarHidden && props.sidePanelOpen === true ? "true" : undefined
      }
      role="group"
    >
      <IconButton
        className="window-chrome__button"
        icon={props.sidebarHidden ? PanelLeftOpen : PanelLeft}
        data-needs-you={props.needsYou === true ? "true" : undefined}
        label={props.sidebarHidden ? "Show sidebar" : "Hide sidebar"}
        onClick={props.onToggleSidebar}
        {...(props.needsYou === true ? { title: "Show sidebar. Threads need you" } : {})}
      />
      <WindowHistoryButtons
        className="window-chrome__button window-controls__history"
        history={props.history}
      />
      {props.sidebarHidden ? (
        <>
          <OctantTooltip label="Search threads" shortcut={searchShortcut}>
            <IconButton
              className="window-chrome__button"
              icon={Search}
              label="Search"
              onClick={props.onOpenSearch}
              title=""
            />
          </OctantTooltip>
          <NewThreadButton
            className="window-chrome__button"
            label={props.newThreadLabel}
            onNewThread={props.onNewThread}
            onNewCoordinator={props.onNewCoordinator}
          />
        </>
      ) : null}
      {props.onRecoverZen === undefined ? null : (
        <div className="window-controls__zen" role="status">
          <span className="sr-only">Zen needs recovery.</span>
          <IconButton
            className="window-chrome__button"
            icon={TriangleAlert}
            label="Recover Zen"
            onClick={props.onRecoverZen}
            // The glyph alone says only that something is wrong.
            title="Zen needs recovery. Recover Zen"
          />
        </div>
      )}
    </div>
  );
}
