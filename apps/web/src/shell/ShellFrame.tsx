import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import {
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT,
  NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH,
} from "@octant/contracts/shell";
import type { SidebarVibrancyMode, ThemeSettings, ThemeTypography } from "@octant/contracts/theme";
import type { ResolvedSidebarMaterial } from "./hostBridge";
import type { TranscriptTextSize, TranscriptWidth } from "@octant/contracts/shell";
import { signalNativeSurfaceLayoutChange } from "../browser/useNativeBrowserSurface";
import { useDocumentOverlayFlag } from "../ui/base/documentOverlayAttributes";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { ShellResizeHandle } from "./ShellResizeHandle";
import { ThemeTypographyProvider } from "../theme/TypographyProvider";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { SceneryContext, type Scenery } from "../theme/Scenery";
import { SomethingWaitsContext } from "../theme/somethingWaits";

export interface ShellFrameProps {
  readonly children?: ReactNode;
  /** Called once the bootstrapped workspace frame has committed. */
  readonly onReady?: (() => void) | undefined;
  /** The open surface's actions, at the sheet's top-right corner. */
  readonly chrome: ReactNode;
  /**
   * The window's own controls, at its top-left corner in both sidebar states.
   * The shell holds them rather than the sidebar or the sheet, so neither
   * moves them.
   */
  readonly windowControls?: ReactNode;
  readonly contextSidebarWidth: number;
  readonly material: ResolvedSidebarMaterial;
  readonly onCommitSidebarWidth: (width: number) => void;
  readonly onPreviewSidebarWidth: (width: number) => void;
  /**
   * Lets a drag of the sidebar's edge hide it and pull it back out. While it
   * is hidden the edge stays grabbable wherever the sidebar can be resized.
   */
  readonly onSidebarCollapsedChange?: (collapsed: boolean) => void;
  /** What the panes of a split keep between them beside the dock; absent for one pane. */
  readonly splitPrimaryMinimum?: number | undefined;
  readonly sidebar: ReactNode;
  readonly sidebarCollapsed?: boolean;
  /**
   * Settings stands beside the sidebar. Its list of pages only changes owner
   * when the sidebar is hidden or shown, so nothing slides: a copy of the
   * sidebar passed over the list that stood still.
   */
  readonly settingsBeside?: boolean;
  /** True while the narrow-viewport sidebar overlay drawer covers the workspace. */
  readonly sidebarDrawerOpen?: boolean;
  /** A collapsed sidebar stays as its icon rail rather than leaving nothing. */
  readonly sidebarRail?: boolean;
  /** The icon rail stands beside the open sidebar, in its own column. */
  readonly sidebarRailBeside?: boolean;
  readonly projectsSidebarOpen?: boolean;
  /**
   * Navigator's own panel, in a column at the window's right edge beside the
   * workspace. It stays mounted while closed, so `navigatorPanelOpen` is what
   * gives it the column.
   */
  readonly navigatorPanel?: ReactNode;
  readonly navigatorPanelOpen?: boolean;
  readonly sidebarResizable: boolean;
  readonly sidebarVibrancyMode?: SidebarVibrancyMode;
  readonly workspaceMaterial?: "opaque" | "system";
  readonly sidebarWidth: number;
  readonly standaloneSurface?: ReactNode;
  /**
   * The application ground drawn under the whole shell when its scope is
   * everywhere. The workspace and its panes go transparent over it; the
   * sidebar does too only when `coversSidebar` says so.
   */
  readonly backdrop?: {
    readonly layer: ReactNode;
    readonly coversSidebar?: boolean;
  };
  /**
   * The theme's ground for the start screens: one layer in the frame, shown
   * only while a start screen is open, running under the sidebar too.
   */
  readonly welcomeGround?: ReactNode;
  /**
   * What covers the threads: a page read from edge to edge, or a conversation
   * read down its middle. The ground lies behind it accordingly (ground.css).
   */
  readonly stage?: "page" | "conversation";
  /** The landscape the stage and its pages stand on, in place of such a ground. */
  readonly scenery?: Scenery;
  /** Something waits for the person: a lamp in the picture is lit. */
  readonly somethingWaits?: boolean;
  readonly typography?: ThemeTypography;
  readonly theme?: ThemeSettings;
  readonly availableFonts?: ReadonlyArray<string>;
  readonly wideContextOpen: boolean;
  /** Columns of tool tiles the dock shows; two stand side by side only where the window has the room. */
  readonly dockTileColumns?: number;
  /** The side panel covers the thread column and bottom panel; the sidebar stays. */
  readonly sidePanelMaximized?: boolean;
  /**
   * The dock's width with two columns of tools side by side. The grid takes it
   * only where the thread's minimum leaves it, and `contextSidebarWidth` (one
   * column, stacked) otherwise.
   */
  readonly contextSidebarTwoColumnWidth?: number;
  readonly bottomPanelOpen?: boolean;
  readonly bottomPanelHeight?: number;
  readonly workspace: ReactNode;
  readonly transcriptTextSize?: TranscriptTextSize;
  readonly transcriptWidth?: TranscriptWidth;
  readonly showThreadProviderIcons?: boolean;
}

export interface ShellThemeRootProps {
  readonly availableFonts?: ReadonlyArray<string>;
  readonly children: ReactNode;
  readonly theme?: ThemeSettings;
  readonly typography?: ThemeTypography;
}

export function ShellThemeRoot(props: ShellThemeRootProps) {
  return (
    <ThemeSettingsProvider {...(props.theme === undefined ? {} : { settings: props.theme })}>
      <ThemeTypographyProvider
        {...(props.availableFonts === undefined ? {} : { availableFonts: props.availableFonts })}
        {...(props.typography === undefined ? {} : { typography: props.typography })}
      >
        {props.children}
      </ThemeTypographyProvider>
    </ThemeSettingsProvider>
  );
}

/** How long a slide may run before the shell stops waiting for its transition to end. */
const SIDEBAR_SLIDE_LIMIT_MS = 400;

/**
 * A slide is only for a wide window that has not asked for less motion. A
 * drawer at phone width and a reduced-motion window change at once.
 */
function sidebarMaySlide(): boolean {
  if (typeof globalThis.matchMedia !== "function") return false;
  if (document.documentElement.getAttribute("data-octant-reduced-motion") === "true") return false;
  return (
    globalThis.matchMedia("(min-width: 681px)").matches &&
    !globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Says the sidebar is sliding open or shut, from the moment `collapsed` flips
 * until its width has settled. Only the open or shut flip sets it: a drag of
 * the sidebar's edge or a window resize changes widths without it, so they stay
 * glued to the pointer.
 */
function useSidebarSliding(
  collapsed: boolean,
  still: boolean,
): {
  readonly sliding: boolean;
  readonly settle: () => void;
} {
  const [sliding, setSliding] = useState(false);
  const [seenCollapsed, setSeenCollapsed] = useState(collapsed);
  if (seenCollapsed !== collapsed) {
    setSeenCollapsed(collapsed);
    if (!still && sidebarMaySlide()) setSliding(true);
  }
  useEffect(() => {
    if (!sliding) return undefined;
    const timer = setTimeout(() => setSliding(false), SIDEBAR_SLIDE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [sliding, seenCollapsed]);
  return { sliding, settle: () => setSliding(false) };
}

/**
 * Keeps a still copy of the open sidebar through a closing slide. The live one
 * unmounts the moment the shell is collapsed, which would leave the stage
 * sliding over an empty strip; the copy travels out with the column's edge.
 */
function useClosingSidebarCopy(
  shell: RefObject<HTMLDivElement | null>,
  collapsed: boolean,
  sliding: boolean,
): void {
  const lastOpen = useRef<{
    readonly node: HTMLElement;
    readonly left: number;
    readonly width: number;
  } | null>(null);
  // Observe the open sidebar only when open and still, avoiding forced layout
  // measurements on every unrelated commit while still capturing dragged widths.
  useLayoutEffect(() => {
    if (collapsed || sliding) return undefined;
    const node = shell.current?.querySelector<HTMLElement>(
      ":scope > .sidebar[data-octant-sidebar]",
    );
    if (node === null || node === undefined) {
      lastOpen.current = null;
      return undefined;
    }
    const measure = () => {
      lastOpen.current = {
        node,
        left: Number.parseFloat(getComputedStyle(node).marginLeft) || 0,
        width: node.getBoundingClientRect().width,
      };
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    let frameId: number | undefined;
    const scheduleMeasure = () => {
      if (typeof requestAnimationFrame !== "function") {
        measure();
        return;
      }
      if (frameId !== undefined) return;
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        measure();
      });
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(node);
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      observer.disconnect();
    };
  }, [shell, collapsed, sliding]);
  useLayoutEffect(() => {
    const frame = shell.current;
    const open = lastOpen.current;
    if (frame === null || !collapsed || !sliding || open === null) return undefined;
    const copy = open.node.cloneNode(true) as HTMLElement;
    lastOpen.current = null;
    copy.removeAttribute("data-octant-sidebar");
    copy.setAttribute("data-octant-sidebar-ghost", "");
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("inert", "");
    copy.style.setProperty("--ghost-left", `${open.left}px`);
    copy.style.setProperty("--ghost-width", `${open.width}px`);
    frame.appendChild(copy);
    return () => copy.remove();
  }, [shell, collapsed, sliding]);
}

/**
 * Publishes the workspace's width to the stylesheet as
 * `--octant-workspace-width`. The thread box's minimum is worked out from it
 * (`--octant-thread-box-min`), and a pane's header, whose own width changes
 * with whatever opens beside it, cannot measure the workspace in CSS. Written
 * straight to the element: a window resize must not render the shell.
 */
function useWorkspaceWidthVariable(layer: RefObject<HTMLDivElement | null>, present: boolean) {
  useLayoutEffect(() => {
    const node = layer.current;
    if (!present || node === null) return undefined;
    let lastWidth = -1;
    let frameId: number | undefined;
    const publish = () => {
      const width = node.clientWidth;
      if (width <= 0 || width === lastWidth) return;
      lastWidth = width;
      node.style.setProperty("--octant-workspace-width", `${width}px`);
      signalNativeSurfaceLayoutChange();
    };
    const schedulePublish = () => {
      if (typeof requestAnimationFrame !== "function") {
        publish();
        return;
      }
      if (frameId !== undefined) return;
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        publish();
      });
    };
    publish();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(schedulePublish);
    observer.observe(node);
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      observer.disconnect();
    };
  }, [layer, present]);
}

/** The sidebar column as the stylesheet resolved it: a dock can squeeze it below its setting. */
function renderedSidebarWidth(frame: HTMLElement | null): number | undefined {
  if (frame === null) return undefined;
  const width = Number.parseFloat(
    getComputedStyle(frame).getPropertyValue("--octant-rendered-sidebar-width"),
  );
  return Number.isFinite(width) && width > 0 ? width : undefined;
}

export function ShellFrame(props: ShellFrameProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const reported = useRef(false);
  useEffect(() => {
    const notify = props.onReady;
    if (reported.current || notify === undefined) return;
    // Let this commit settle, including any descendant error boundary. A
    // minimized window can have a usable layout without animation frames.
    const timer = window.setTimeout(() => {
      const frame = shellRef.current;
      if (!frame?.isConnected) return;
      if (frame.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false)
        return;
      reported.current = true;
      notify();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [props.onReady]);
  const workspaceLayerRef = useRef<HTMLDivElement | null>(null);
  useDocumentOverlayFlag(
    "octantAppBackdrop",
    props.standaloneSurface === undefined &&
      (props.backdrop !== undefined || props.welcomeGround !== undefined),
  );
  useWorkspaceWidthVariable(workspaceLayerRef, props.standaloneSurface === undefined);
  const { sliding, settle } = useSidebarSliding(
    props.sidebarCollapsed === true,
    props.settingsBeside === true,
  );
  useClosingSidebarCopy(shellRef, props.sidebarCollapsed === true, sliding);
  // Toggling Navigator, the sidebar, or the dock can translate a native Browser
  // viewport horizontally without resizing it; signal native surfaces to re-read
  // their screen rectangle so WebContentsView never stays painted over another panel.
  useLayoutEffect(() => {
    signalNativeSurfaceLayoutChange();
  }, [
    props.bottomPanelOpen,
    props.navigatorPanelOpen,
    props.projectsSidebarOpen,
    props.sidebarCollapsed,
    props.sidebarRailBeside,
    props.wideContextOpen,
    props.sidePanelMaximized,
  ]);
  const shellMaterialClass =
    props.material !== "translucent"
      ? "shell--material-opaque"
      : props.workspaceMaterial === "opaque"
        ? "shell--sidebar-translucent"
        : "shell--material-translucent";
  return (
    <ShellThemeRoot
      {...(props.theme === undefined ? {} : { theme: props.theme })}
      {...(props.typography === undefined ? {} : { typography: props.typography })}
      {...(props.availableFonts === undefined ? {} : { availableFonts: props.availableFonts })}
    >
      <div
        ref={shellRef}
        data-octant-sidebar-sliding={sliding ? "true" : undefined}
        onTransitionEnd={(event) => {
          if (
            event.target === event.currentTarget &&
            event.propertyName === "--octant-rendered-sidebar-width"
          ) {
            settle();
            signalNativeSurfaceLayoutChange();
          }
        }}
        className={
          props.standaloneSurface !== undefined
            ? `shell shell-frame--standalone ${shellMaterialClass}`
            : `shell shell-frame ${shellMaterialClass}${props.wideContextOpen ? " shell--wide-context-open" : ""}${
                props.sidebarCollapsed ? " shell--sidebar-collapsed" : ""
              }${
                props.sidebarCollapsed && props.sidebarRail === true ? " shell--sidebar-rail" : ""
              }${props.sidebarRailBeside === true ? " shell--rail-beside" : ""}${props.projectsSidebarOpen ? " shell--projects-sidebar-open" : ""}${
                props.navigatorPanelOpen === true ? " shell--navigator-open" : ""
              }${props.backdrop === undefined ? "" : " shell--app-backdrop"}${
                props.backdrop?.coversSidebar === true ? " shell--app-backdrop-sidebar" : ""
              }`
        }
        data-dock-tile-columns={
          props.standaloneSurface === undefined && props.dockTileColumns === 2 ? "2" : undefined
        }
        data-sidebar-drawer-open={
          props.standaloneSurface === undefined && props.sidebarDrawerOpen === true
            ? "true"
            : undefined
        }
        data-octant-sidebar-vibrancy={props.sidebarVibrancyMode ?? "off"}
        data-thread-provider-icons={props.showThreadProviderIcons === false ? "false" : "true"}
        data-transcript-text-size={props.transcriptTextSize ?? "medium"}
        data-transcript-width={props.transcriptWidth ?? "narrow"}
        style={
          {
            ...(props.standaloneSurface === undefined
              ? {
                  ...(props.bottomPanelHeight === undefined
                    ? {}
                    : { "--octant-bottom-panel-height": `${props.bottomPanelHeight}px` }),
                  "--octant-context-sidebar-width": `${Math.round(props.contextSidebarWidth)}px`,
                  ...(props.splitPrimaryMinimum === undefined
                    ? {}
                    : { "--octant-split-primary-min": `${props.splitPrimaryMinimum}px` }),
                  ...(props.contextSidebarTwoColumnWidth === undefined
                    ? {}
                    : {
                        "--octant-context-two-column-width": `${Math.round(props.contextSidebarTwoColumnWidth)}px`,
                      }),
                  "--octant-native-hidden-inset-titlebar-height": `${NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT}px`,
                  "--octant-native-traffic-light-leading-width": `${NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH}px`,
                }
              : {}),
            // A dragged width can be saved with a fraction; a pane on one lands
            // its hairline and every row's text between device pixels.
            "--octant-sidebar-width": `${Math.round(props.sidebarWidth)}px`,
          } as CSSProperties
        }
      >
        {props.standaloneSurface !== undefined ? (
          <>{props.standaloneSurface}</>
        ) : (
          <>
            {/* First in the shell, so every control after it can subtract itself. */}
            <div
              aria-hidden="true"
              className="shell-frame__window-row-drag window-drag-region"
              data-window-row-drag
            />
            <SomethingWaitsContext value={props.somethingWaits === true}>
              {props.backdrop?.layer}
            </SomethingWaitsContext>
            {props.welcomeGround}
            {/* Placed by the window, not by the grid, so this order is the focus
                order: the window's controls, the rail, the list, the stage. */}
            {props.windowControls}
            {props.sidebarCollapsed && props.sidebarRail !== true ? null : props.sidebar}
            {/*
              One element through a drag that hides or shows the sidebar: a
              remounted handle would lose the pointer it captured.
            */}
            {props.sidebarResizable &&
            (!props.sidebarCollapsed || props.onSidebarCollapsedChange !== undefined) ? (
              <ShellResizeHandle
                accessibleName="Resize navigation sidebar"
                className="shell-frame__sidebar-resize window-no-drag"
                {...(props.onSidebarCollapsedChange === undefined
                  ? {}
                  : {
                      collapse: {
                        collapsed: props.sidebarCollapsed === true,
                        onCollapsedChange: props.onSidebarCollapsedChange,
                        drawnValue: () => renderedSidebarWidth(shellRef.current),
                      },
                    })}
                edge="trailing"
                maximum={MAX_SIDEBAR_WIDTH}
                minimum={MIN_SIDEBAR_WIDTH}
                onCommit={props.onCommitSidebarWidth}
                onPreview={props.onPreviewSidebarWidth}
                value={props.sidebarWidth}
              />
            ) : null}
            {/*
              The chrome is placed by the grid and stacked by z-index, so where
              it sits in the document only decides tab order: after the sidebar,
              because it stands at the sheet's far corner.
            */}
            {props.chrome}
            <div
              className={`workspace-layer${
                props.wideContextOpen ? " workspace-layer--wide-context-open" : ""
              }${props.bottomPanelOpen ? " workspace-layer--bottom-panel-open" : ""}`}
              data-dock-tile-columns={props.dockTileColumns === 2 ? "2" : undefined}
              data-octant-stage={props.stage}
              data-side-panel-maximized={props.sidePanelMaximized === true ? "true" : undefined}
              inert={props.sidebarDrawerOpen === true || undefined}
              ref={workspaceLayerRef}
            >
              <SomethingWaitsContext value={props.somethingWaits === true}>
                <SceneryContext value={props.scenery}>{props.workspace}</SceneryContext>
              </SomethingWaitsContext>
            </div>
            {/*
              Where the Environment card floats when no thread pane in focus
              holds it (a thread's pane has its own place): over the stage's
              top-right corner, under its top row, out of the grid so the
              thread keeps the sheet's whole width.
            */}
            <div className="shell-frame__environment" ref={setEnvironmentCardHost} />
            {props.navigatorPanel}
          </>
        )}
        {props.children}
      </div>
    </ShellThemeRoot>
  );
}
