import type { ResolvedSidebarMaterial } from "./hostBridge";

export interface WindowChromeProps {
  readonly activeSurface: string;
  readonly material: ResolvedSidebarMaterial;
}

/**
 * The sheet's top-right corner. It holds no controls: a thread's own header
 * ends with Environment and the side and bottom panels' toggles, and the tools
 * open from the side panel's +. A tray of tool buttons stood here, with More
 * window actions beside it in a narrow window, until the side panel's tabs
 * replaced it (maintainer decision, 2026-12-05). The box stays as the row's
 * ground at phone width, where it paints a row of its own, and lets every
 * press through to the header under it.
 */
export function WindowChrome(props: WindowChromeProps) {
  return (
    <div
      aria-hidden="true"
      className={`window-chrome window-chrome--material-${props.material}`}
      data-surface={props.activeSurface}
    >
      <span className="window-chrome__drag-space" />
    </div>
  );
}
