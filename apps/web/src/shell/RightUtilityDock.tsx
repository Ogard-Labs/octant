import { MIN_CONTEXT_SIDEBAR_WIDTH } from "@octant/contracts/shell";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { PaneDockToolsContext } from "./PaneDockTools";
import { OctantDialog } from "../ui/base/OctantDialog";
import { RightUtilityDockSurface, type DockPanelControls } from "./RightUtilityDockSurface";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { PageIconState } from "./PageFavicon";
import { ShellResizeHandle } from "./ShellResizeHandle";
import {
  dockColumnIsFixed,
  dockWidthCeiling,
  flexibleDockMinimum,
  TILED_DOCK_MIN_WIDTH,
  type RightUtilityDockResolution,
  type RightUtilityDockSurfaceDescriptor,
  type RightUtilityDockSurfaceId,
  type RightUtilityDockTabDescriptor,
} from "./rightUtilityDockModel";

export interface RightUtilityDockProps {
  readonly activeTabId?: string;
  readonly agents?: ReactNode;
  readonly browser?: ReactNode;
  readonly review?: ReactNode;
  readonly delivery?: ReactNode;
  readonly document?: ReactNode;
  readonly files?: ReactNode;
  readonly iosSimulator?: ReactNode;
  readonly androidEmulator?: ReactNode;
  readonly desktop?: ReactNode;
  readonly debug?: ReactNode;
  readonly vitals?: ReactNode;
  readonly artifacts?: ReactNode;
  readonly tasks?: ReactNode;
  readonly isNarrow: boolean;
  /** What the thread panes of a split keep between them, which the side panel leaves alone. */
  readonly primaryMinimum?: number | undefined;
  readonly onClose: () => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onCommitWidth: (width: number) => void;
  /** A drag was abandoned: drop the preview rather than keep the width it started from. */
  readonly onCancelWidthPreview?: () => void;
  /** A Browser page's icon, and whether it is the dimmed icon a sleeping tab kept. */
  readonly pageIcon?: (tabId: string) => PageIconState | undefined;
  /** What a Browser page shows: its title, else its host; absent before a page loads. */
  readonly pageTitle?: (tabId: string) => string | undefined;
  readonly onPreviewWidth: (width: number) => void;
  readonly onSelectSurface: (tabId: string) => void;
  readonly open: boolean;
  readonly overview?: ReactNode;
  readonly plan?: ReactNode;
  readonly resolution: RightUtilityDockResolution;
  readonly renderTab?: (tab: RightUtilityDockTabDescriptor) => ReactNode;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  readonly navigator?: ReactNode;
  readonly sideChat?: ReactNode;
  readonly tabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor>;
  readonly terminal?: ReactNode;
  readonly tests?: ReactNode;
  readonly panel: DockPanelControls;
  readonly width: number;
}

export function RightUtilityDock(props: RightUtilityDockProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  // Maximized, the panel covers the thread column and keeps no handle: there
  // is nothing beside it to resize against.
  const maximized = useContext(PaneDockToolsContext)?.sidePanelMaximized === true;
  const dock = useRef<HTMLElement>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState<number>();
  // What is drawn, not what is stored: the stylesheet clamps the stored width
  // to the room the thread leaves, and the separator announced the stored one.
  const [drawnWidth, setDrawnWidth] = useState<number>();
  // With Environment open it is a card over the thread and takes no part of the
  // panel: the handle sizes the tools, which are all the panel holds.
  const surfaces = props.tabs.map((tab) => ("surface" in tab ? tab.surface : tab).id);
  // Only the card is open: the panel has no column, no handle and no width,
  // and draws nothing of its own, until its toggle asks for it. The stylesheet
  // hides a dock marked card-only, so a shown panel must never carry the mark.
  const cardOnly =
    !props.isNarrow &&
    surfaces.includes("environment") &&
    (props.panel.held === true ||
      (props.panel.asked !== true && surfaces.every((surface) => surface === "environment")));
  // Fixed tools never resize, so their column draws no handle.
  const columnFixed = dockColumnIsFixed(surfaces);
  const tileColumns = props.isNarrow || props.panel.split === undefined ? 1 : 2;
  const ceiling = dockWidthCeiling(workspaceWidth, {
    tileColumns,
    viewportWidth: typeof window === "undefined" ? undefined : window.innerWidth,
    primaryMinimum: props.primaryMinimum,
  });

  useLayoutEffect(() => {
    const workspace = dock.current?.parentElement;
    if (workspace === null || workspace === undefined) return;
    const measure = () => {
      const style = getComputedStyle(workspace);
      const width =
        workspace.clientWidth -
        (Number.parseFloat(style.paddingInlineStart) || 0) -
        (Number.parseFloat(style.paddingInlineEnd) || 0);
      setWorkspaceWidth(width > 0 ? width : undefined);
      const drawn = dock.current?.getBoundingClientRect().width ?? 0;
      setDrawnWidth(drawn > 0 ? Math.round(drawn) : undefined);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(workspace);
    if (dock.current !== null) observer.observe(dock.current);
    return () => observer.disconnect();
  }, [props.isNarrow, props.open]);

  // The two sides of a split stand side by side only where the thread's
  // minimum leaves each its floor; elsewhere no tab is offered a place beside.
  const splitFits =
    dockWidthCeiling(workspaceWidth, {
      tileColumns: 2,
      viewportWidth: typeof window === "undefined" ? undefined : window.innerWidth,
      primaryMinimum: props.primaryMinimum,
    }) >= TILED_DOCK_MIN_WIDTH;

  if (!props.open && !props.isNarrow) return null;

  const resizeHandle = (
    <ShellResizeHandle
      accessibleName="Resize utility dock"
      className="right-utility-dock__resize window-no-drag"
      edge="leading"
      maximum={ceiling}
      // Two sides of a split stop at their own floor, where the panel's width
      // stops following the handle; one tool keeps the tool minimum.
      minimum={
        columnFixed
          ? MIN_CONTEXT_SIDEBAR_WIDTH
          : tileColumns >= 2 && ceiling >= TILED_DOCK_MIN_WIDTH
            ? TILED_DOCK_MIN_WIDTH
            : flexibleDockMinimum(ceiling)
      }
      {...(props.onCancelWidthPreview === undefined
        ? {}
        : { onCancel: props.onCancelWidthPreview })}
      onCommit={props.onCommitWidth}
      onPreview={props.onPreviewWidth}
      value={Math.min(drawnWidth ?? props.width, ceiling)}
    />
  );

  // Only the narrow sheet is a modal that nothing else can dismiss. Docked, the
  // thread's header hides it, so the bar carries no second close of its own.
  const dismiss = props.isNarrow ? { closeButtonRef: closeButton, onClose: props.onClose } : {};
  const surface = (
    <RightUtilityDockSurface
      {...(props.activeTabId === undefined ? {} : { activeTabId: props.activeTabId })}
      {...(props.agents === undefined ? {} : { agents: props.agents })}
      {...(props.browser === undefined ? {} : { browser: props.browser })}
      {...(props.review === undefined ? {} : { review: props.review })}
      {...(props.delivery === undefined ? {} : { delivery: props.delivery })}
      {...(props.document === undefined ? {} : { document: props.document })}
      {...(props.files === undefined ? {} : { files: props.files })}
      {...(props.iosSimulator === undefined ? {} : { iosSimulator: props.iosSimulator })}
      {...(props.androidEmulator === undefined ? {} : { androidEmulator: props.androidEmulator })}
      {...(props.desktop === undefined ? {} : { desktop: props.desktop })}
      {...(props.debug === undefined ? {} : { debug: props.debug })}
      {...(props.vitals === undefined ? {} : { vitals: props.vitals })}
      {...(props.artifacts === undefined ? {} : { artifacts: props.artifacts })}
      {...(props.tasks === undefined ? {} : { tasks: props.tasks })}
      onCloseTab={props.onCloseTab}
      {...(props.pageIcon === undefined ? {} : { pageIcon: props.pageIcon })}
      {...(props.pageTitle === undefined ? {} : { pageTitle: props.pageTitle })}
      onSelectSurface={props.onSelectSurface}
      {...(props.overview === undefined ? {} : { overview: props.overview })}
      {...(props.plan === undefined ? {} : { plan: props.plan })}
      resolution={props.resolution}
      {...(props.renderTab === undefined ? {} : { renderTab: props.renderTab })}
      {...(props.navigator === undefined ? {} : { navigator: props.navigator })}
      {...(props.sideChat === undefined ? {} : { sideChat: props.sideChat })}
      tabs={props.tabs}
      {...(props.terminal === undefined ? {} : { terminal: props.terminal })}
      {...(props.tests === undefined ? {} : { tests: props.tests })}
      // The window decides whether the panel is the narrow sheet.
      panel={
        props.panel.narrow === props.isNarrow
          ? props.panel
          : { ...props.panel, narrow: props.isNarrow }
      }
      splitFits={splitFits}
      {...dismiss}
    />
  );

  if (props.isNarrow) {
    return (
      <OctantDialogPresence>
        {props.open ? (
          <OctantDialog
            initialFocus={closeButton}
            label={
              props.resolution.kind === "closed" ? "Side panel" : props.resolution.surface.label
            }
            onClose={props.onClose}
            open
            popupId="right-utility-dock"
            {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
          >
            {surface}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    );
  }

  return (
    <aside
      aria-label="Side panel"
      className="right-utility-dock"
      data-dock-card-only={cardOnly ? "true" : undefined}
      data-maximized={maximized ? "true" : undefined}
      id="right-utility-dock"
      ref={dock}
    >
      {cardOnly || columnFixed || maximized ? null : resizeHandle}
      {surface}
    </aside>
  );
}
