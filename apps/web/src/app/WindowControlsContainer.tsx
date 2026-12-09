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
    "handleSelectVisibleMode" | "openThreadSearch" | "recoverZen" | "startNewThreadDraft"
  >;
  readonly activeMode: OctantMode;
  /** Which server modes Settings leaves on; Code always is. */
  readonly chatEnabled: boolean;
  readonly workEnabled: boolean;
  readonly modeSwitcherPresentation: ModeSwitcherPresentation;
  /**
   * The rail heads with the mode switch (it stands in both sidebar states and
   * the style is Buttons), so this row leaves it out.
   */
  readonly modeSwitchInRail?: boolean;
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
      {...(props.modeSwitchInRail === true
        ? {}
        : {
            modes: {
              active: activeMode,
              enabled: enabledModes({
                chatEnabled: props.chatEnabled,
                workEnabled: props.workEnabled,
              }),
              onSelect: actions.handleSelectVisibleMode,
              presentation: props.modeSwitcherPresentation,
            },
          })}
      newThreadLabel={activeMode === "chat" ? "New chat" : "New thread"}
      onNewThread={() => actions.startNewThreadDraft(activeMode)}
      onOpenSearch={actions.openThreadSearch}
      {...(props.zenRecoveryNeeded ? { onRecoverZen: () => void actions.recoverZen() } : {})}
      onToggleSidebar={() => setSidebarCollapsed(!presentedSidebarCollapsed)}
      sidebarHidden={presentedSidebarCollapsed}
      sidePanelOpen={props.sidePanelOpen}
    />
  );
});
