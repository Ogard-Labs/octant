import { PanelLeftClose, PanelLeftOpen, Search, SquarePen, TriangleAlert } from "../ui/icons";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { IconButton } from "./IconButton";
import { useMeasuredClusterWidth } from "./useMeasuredClusterWidth";
import type { WindowHistory } from "./windowHistory";
import { WindowHistoryButtons } from "./WindowHistoryButtons";

export interface WindowControlsProps {
  readonly sidebarHidden: boolean;
  /** Hides the sidebar while it is open and shows it while it is hidden. */
  readonly onToggleSidebar: () => void;
  readonly history: WindowHistory;
  /** Opens thread search; drawn here only while the list that offers it is hidden. */
  readonly onOpenSearch: () => void;
  readonly newThreadLabel: string;
  /** Starts a thread; drawn here only while the list that offers it is hidden. */
  readonly onNewThread: () => void;
  /** Present only while Zen needs recovery. */
  readonly onRecoverZen?: () => void;
}

/**
 * The window's own controls, at its top-left corner after the Mac window
 * buttons: one cluster at one place, whatever the sidebar and the icon rail
 * are doing. Hide sidebar, Back and Forward were drawn by the sidebar while it
 * was open and by a bar of their own while it was hidden, each with a start of
 * its own and the app's name among them there: Back stood at x 110 over an open
 * sidebar and at x 220 beside a hidden one (measured 2026-12-03).
 *
 * Search and New thread stand in the list's own head, so they join the cluster
 * only while the list is hidden, after Forward, and nothing before them moves.
 *
 * Where the cluster starts is the stylesheet's business: after the window
 * buttons while the page carries their mark, at the window's inset without it.
 */
export function WindowControls(props: WindowControlsProps) {
  const newThreadShortcut = useActionShortcut("new-thread");
  const searchShortcut = useActionShortcut("thread-search");
  const cluster = useMeasuredClusterWidth("--octant-window-chrome-leading-width");
  return (
    <div aria-label="Window controls" className="window-controls" ref={cluster} role="group">
      <IconButton
        className="window-chrome__button"
        icon={props.sidebarHidden ? PanelLeftOpen : PanelLeftClose}
        iconSize={20}
        label={props.sidebarHidden ? "Show sidebar" : "Hide sidebar"}
        onClick={props.onToggleSidebar}
      />
      <WindowHistoryButtons className="window-chrome__button" history={props.history} />
      {props.sidebarHidden ? (
        <>
          <OctantTooltip label="Search threads" shortcut={searchShortcut}>
            <IconButton
              className="window-chrome__button"
              icon={Search}
              iconSize={20}
              label="Search"
              onClick={props.onOpenSearch}
              title=""
            />
          </OctantTooltip>
          <OctantTooltip label={props.newThreadLabel} shortcut={newThreadShortcut}>
            <IconButton
              className="window-chrome__button"
              icon={SquarePen}
              iconSize={20}
              label={props.newThreadLabel}
              onClick={props.onNewThread}
              // The tooltip names the button; a native title would say it twice.
              title=""
            />
          </OctantTooltip>
        </>
      ) : null}
      {props.onRecoverZen === undefined ? null : (
        <div className="window-controls__zen" role="status">
          <span className="sr-only">Zen needs recovery.</span>
          <IconButton
            className="window-chrome__button"
            icon={TriangleAlert}
            iconSize={20}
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
