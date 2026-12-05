import { memo } from "react";
import type { ResolvedSidebarMaterial } from "../shell/hostBridge";
import { WindowChrome } from "../shell/WindowChrome";

export interface WindowChromeContainerProps {
  readonly activeSurface: string;
  readonly material: ResolvedSidebarMaterial;
}

/**
 * The sheet's top-right corner. Every input is a primitive, so a shell render
 * that changed none of them leaves it alone.
 */
export const WindowChromeContainer = memo(function WindowChromeContainer(
  props: WindowChromeContainerProps,
) {
  return <WindowChrome activeSurface={props.activeSurface} material={props.material} />;
});
