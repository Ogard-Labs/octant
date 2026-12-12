import type { OctantMode } from "@octant/contracts/modes";
import { memo } from "react";
import { WindowControls } from "../shell/WindowControls";
import type { WindowHistory } from "../shell/windowHistory";
import type { ShellActions } from "./shellActions";

export interface WindowControlsContainerProps {
  readonly actions: Pick<
    ShellActions,
    "openThreadSearch" | "recoverZen" | "startNewCoordinator" | "startNewThread"
  >;
  readonly activeMode: OctantMode;
  readonly presentedSidebarCollapsed: boolean;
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
  const { actions, activeMode, presentedSidebarCollapsed, setSidebarCollapsed } = props;
  return (
    <WindowControls
      history={props.windowHistory}
      newThreadLabel={activeMode === "chat" ? "New chat" : "New thread"}
      onNewCoordinator={activeMode === "code" ? actions.startNewCoordinator : undefined}
      onNewThread={actions.startNewThread}
      onOpenSearch={actions.openThreadSearch}
      {...(props.zenRecoveryNeeded ? { onRecoverZen: () => void actions.recoverZen() } : {})}
      onToggleSidebar={() => setSidebarCollapsed(!presentedSidebarCollapsed)}
      sidebarHidden={presentedSidebarCollapsed}
      sidePanelOpen={props.sidePanelOpen}
    />
  );
});
