import { memo } from "react";
import { WindowControls } from "../shell/WindowControls";
import type { WindowHistory } from "../shell/windowHistory";
import type { ShellActions } from "./shellActions";

export interface WindowControlsContainerProps {
  readonly actions: Pick<
    ShellActions,
    "openThreadSearch" | "recoverZen" | "startNewCoordinator" | "startNewThread"
  >;
  readonly presentedSidebarCollapsed: boolean;
  /** The inbox counts something while neither the sidebar nor the rail can show it. */
  readonly needsYou: boolean;
  /** The side panel is shown (the sheet in a narrow window). */
  readonly sidePanelOpen: boolean;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly zenRecoveryNeeded: boolean;
  /** Stable between moves; see useWindowHistory. */
  readonly windowHistory: WindowHistory;
}

/**
 * The window's own controls at its top-left corner. Every input is a primitive
 * or a stable action, so a shell render that changed none of them leaves it
 * alone.
 */
export const WindowControlsContainer = memo(function WindowControlsContainer(
  props: WindowControlsContainerProps,
) {
  const { actions, presentedSidebarCollapsed, setSidebarCollapsed } = props;
  return (
    <WindowControls
      history={props.windowHistory}
      newThreadLabel="New thread"
      onNewCoordinator={actions.startNewCoordinator}
      onNewThread={actions.startNewThread}
      onOpenSearch={actions.openThreadSearch}
      {...(props.zenRecoveryNeeded ? { onRecoverZen: () => void actions.recoverZen() } : {})}
      onToggleSidebar={() => setSidebarCollapsed(!presentedSidebarCollapsed)}
      needsYou={props.needsYou}
      sidebarHidden={presentedSidebarCollapsed}
      sidePanelOpen={props.sidePanelOpen}
    />
  );
});
