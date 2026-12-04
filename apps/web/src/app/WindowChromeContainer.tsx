import { memo } from "react";
import type { ResolvedSidebarMaterial } from "../shell/hostBridge";
import { WindowChrome } from "../shell/WindowChrome";
import type { ShellActions } from "./shellActions";

export interface WindowChromeContainerProps {
  readonly actions: Pick<ShellActions, "toggleDock">;
  readonly activeSurface: string;
  readonly dockAvailable: boolean;
  readonly dockPresentedOpen: boolean;
  readonly isNarrow: boolean;
  readonly material: ResolvedSidebarMaterial;
}

/**
 * The controls at the sheet's top-right corner: the open surface's actions and
 * the narrow window's dock disclosure. A thread's tool buttons are drawn into
 * it by the thread's own pane, and the window's own controls are
 * `WindowControlsContainer`. Every input is a primitive or a stable action, so
 * a shell render that changed none of them leaves it alone.
 */
export const WindowChromeContainer = memo(function WindowChromeContainer(
  props: WindowChromeContainerProps,
) {
  return (
    <WindowChrome
      activeSurface={props.activeSurface}
      dockAvailable={props.dockAvailable}
      dockExpanded={props.dockPresentedOpen}
      dockLabel="Right sidebar"
      isNarrow={props.isNarrow}
      material={props.material}
      onToggleDock={props.actions.toggleDock}
    />
  );
});
