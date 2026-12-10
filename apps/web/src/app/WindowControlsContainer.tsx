import type { OctantMode } from "@octant/contracts/modes";
import type { ModeSwitcherPresentation } from "@octant/contracts/shell";
import { enabledModes } from "@octant/domain/mode-policy";
import { memo } from "react";
import { WindowControls } from "../shell/WindowControls";
import type { WindowHistory } from "../shell/windowHistory";
import type { ShellActions } from "./shellActions";

export interface WindowControlsContainerProps {
  readonly actions: Pick<
    ShellActions,
    | "handleSelectVisibleMode"
    | "openThreadSearch"
    | "recoverZen"
    | "selectOrchestrator"
    | "startNewThreadDraft"
  >;
  readonly activeMode: OctantMode;
  /** The window is on Orchestrator: Code narrowed to its coordinators. */
  readonly orchestratorView: boolean;
  /** Which server modes Settings leaves on; Code always is. */
  readonly chatEnabled: boolean;
  readonly workEnabled: boolean;
  readonly modeSwitcherPresentation: ModeSwitcherPresentation;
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
      modes={{
        active: activeMode,
        enabled: enabledModes({
          chatEnabled: props.chatEnabled,
          workEnabled: props.workEnabled,
        }),
        onSelect: actions.handleSelectVisibleMode,
        orchestrator: { active: props.orchestratorView, onSelect: actions.selectOrchestrator },
        presentation: props.modeSwitcherPresentation,
      }}
      newThreadLabel={
        activeMode === "chat"
          ? "New chat"
          : activeMode === "code" && props.orchestratorView
            ? "New coordinator"
            : "New thread"
      }
      onNewThread={() => actions.startNewThreadDraft(activeMode)}
      onOpenSearch={actions.openThreadSearch}
      {...(props.zenRecoveryNeeded ? { onRecoverZen: () => void actions.recoverZen() } : {})}
      onToggleSidebar={() => setSidebarCollapsed(!presentedSidebarCollapsed)}
      sidebarHidden={presentedSidebarCollapsed}
      sidePanelOpen={props.sidePanelOpen}
    />
  );
});
