import type { OctantMode } from "@octant/contracts/modes";
import type { ModeSwitcherPresentation } from "@octant/contracts/shell";
import { PanelLeftClose, PanelLeftOpen, Search, SquarePen, TriangleAlert } from "../ui/icons";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { IconButton } from "./IconButton";
import { ModeSwitcher } from "./ModeSwitcher";
import { useMeasuredClusterWidth } from "./useMeasuredClusterWidth";
import type { WindowHistory } from "./windowHistory";
import { WindowHistoryButtons } from "./WindowHistoryButtons";
import { visibleModes, type VisibleMode } from "./workKind";

export interface WindowControlsProps {
  readonly sidebarHidden: boolean;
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
  /** Present only while Zen needs recovery. */
  readonly onRecoverZen?: () => void;
  /**
   * The mode switch, after Forward, drawn here only while the list whose head
   * holds it is hidden. With one choice to offer there is nothing to switch
   * and nothing is drawn. Orchestrator is the last choice where it is given
   * (shell/orchestratorView.ts).
   */
  readonly modes?: {
    readonly active: OctantMode;
    readonly enabled: ReadonlyArray<OctantMode>;
    readonly presentation: ModeSwitcherPresentation;
    readonly onSelect: (mode: VisibleMode) => void;
    readonly orchestrator?: { readonly active: boolean; readonly onSelect: () => void };
  };
}

/**
 * The window's own controls, at its top-left corner after the Mac window
 * buttons: one cluster at one place, whatever the sidebar and the icon rail
 * are doing. Hide sidebar, Back and Forward were drawn by the sidebar while it
 * was open and by a bar of their own while it was hidden, each with a start of
 * its own and the app's name among them there: Back stood at x 110 over an open
 * sidebar and at x 220 beside a hidden one (measured 2026-12-03).
 *
 * The mode switch, Search and New thread stand in the list's own head, so they
 * join the cluster only while the list is hidden, in that order after
 * Forward, and nothing before them moves. The switch was in this row in both
 * sidebar states from 2026-12-07, and for a day headed the rail as a tray
 * stood on end; the maintainer asked for it back in the sidebar's head, where
 * it stood before the rail (2026-12-10).
 *
 * Where the cluster starts is the stylesheet's business: after the window
 * buttons while the page carries their mark, at the window's inset without it.
 * So is what gives way in a narrow window: with the sidebar hidden and the side
 * panel open, Back and Forward leave first (maintainer decision, 2026-12-09).
 */
export function WindowControls(props: WindowControlsProps) {
  const newThreadShortcut = useActionShortcut("new-thread");
  const searchShortcut = useActionShortcut("thread-search");
  const cluster = useMeasuredClusterWidth("--octant-window-chrome-leading-width");
  return (
    <div
      aria-label="Window controls"
      className="window-controls"
      data-history-gives-way={
        props.sidebarHidden && props.sidePanelOpen === true ? "true" : undefined
      }
      ref={cluster}
      role="group"
    >
      <IconButton
        className="window-chrome__button"
        icon={props.sidebarHidden ? PanelLeftOpen : PanelLeftClose}
        label={props.sidebarHidden ? "Show sidebar" : "Hide sidebar"}
        onClick={props.onToggleSidebar}
      />
      <WindowHistoryButtons
        className="window-chrome__button window-controls__history"
        history={props.history}
      />
      {!props.sidebarHidden ||
      props.modes === undefined ||
      visibleModes(props.modes.enabled).length +
        (props.modes.orchestrator !== undefined && props.modes.enabled.includes("code") ? 1 : 0) <
        2 ? null : (
        <ModeSwitcher
          activeMode={props.modes.active}
          modes={props.modes.enabled}
          onSelectMode={(mode) => {
            if (mode !== "chat") props.modes?.onSelect(mode);
          }}
          {...(props.modes.orchestrator === undefined
            ? {}
            : { orchestrator: props.modes.orchestrator })}
          presentation={props.modes.presentation}
        />
      )}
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
          <OctantTooltip label={props.newThreadLabel} shortcut={newThreadShortcut}>
            <IconButton
              className="window-chrome__button"
              icon={SquarePen}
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
