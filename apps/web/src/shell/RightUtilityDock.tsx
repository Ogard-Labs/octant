import { MIN_CONTEXT_SIDEBAR_WIDTH } from "@octant/contracts/shell";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import "../styles/side-panel-sheet.css";
import { useComposerClearance } from "./useComposerClearance";
import { useTypographyProjection } from "../theme/TypographyProvider";
import { useEnvironmentPinned } from "./environmentPinned";
import { PaneDockToolsContext } from "./PaneDockTools";
import { RightUtilityDockSurface, type DockPanelControls } from "./RightUtilityDockSurface";
import type { PageIconState } from "./PageFavicon";
import { useBehindSettings } from "./SettingsStage";
import { ShellResizeHandle } from "./ShellResizeHandle";
import {
  dockColumnIsFixed,
  dockWidthCeiling,
  flexibleDockMinimum,
  environmentWidths,
  TILED_DOCK_MIN_WIDTH,
  type RightUtilityDockResolution,
  type RightUtilityDockSurfaceDescriptor,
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
  readonly decisions?: ReactNode;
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
  /** Whether an agent is using a Browser page now. */
  readonly pageUsedByAgent?: (tabId: string) => boolean;
  readonly onPreviewWidth: (width: number) => void;
  readonly onSelectSurface: (tabId: string) => void;
  readonly open: boolean;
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

/**
 * The narrow sheet takes the keyboard when it opens, on its Close, and gives
 * it back to what opened it when it closes holding the keyboard. A window
 * that narrows with the panel already open moves nothing.
 */
function useSheetFocus(
  sheet: boolean,
  open: boolean,
  dock: RefObject<HTMLElement | null>,
  closeButton: RefObject<HTMLButtonElement | null>,
  restoreFocus: RefObject<HTMLElement | null> | undefined,
): void {
  const opener = useRef<HTMLElement | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  useLayoutEffect(() => {
    if (!open || !sheetRef.current) return;
    const before = document.activeElement;
    opener.current = before instanceof HTMLElement && before !== document.body ? before : null;
    closeButton.current?.focus({ preventScroll: true });
    const panel = dock.current;
    return () => {
      const held = panel?.contains(document.activeElement) === true || !panel?.isConnected;
      if (!held) return;
      const giveBack = () => {
        const current = document.activeElement;
        if (current !== null && current !== document.body && current.isConnected) return;
        (
          restoreFocus?.current ??
          (opener.current?.isConnected === true ? opener.current : null) ??
          document.querySelector<HTMLElement>('[data-dock-opener="true"]')
        )?.focus({ preventScroll: true });
      };
      setTimeout(giveBack, 0);
    };
  }, [open, dock, closeButton, restoreFocus]);
}

export function RightUtilityDock(props: RightUtilityDockProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const covered = useBehindSettings();
  // Maximized, the panel covers the thread column and keeps no handle: there
  // is nothing beside it to resize against.
  const maximized = useContext(PaneDockToolsContext)?.sidePanelMaximized === true;
  const dock = useRef<HTMLElement>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState<number>();
  // What is drawn, not what is stored: the stylesheet clamps the stored width
  // to the room the thread leaves, and the separator announced the stored one.
  const [drawnWidth, setDrawnWidth] = useState<number>();
  const surfaces = props.tabs.map((tab) => ("surface" in tab ? tab.surface : tab).id);
  const inspecting = surfaces.includes("environment");
  // Inspection borrows the pane, not the sheet. Close the modal but keep
  // its tools under the same React parent, including the open file tabs.
  // A dock already inspecting when it narrows keeps its original parent too.
  const [hadSheet, setHadSheet] = useState(false);
  const sheet = props.isNarrow && (!inspecting || hadSheet);
  if (hadSheet !== (sheet && props.open)) setHadSheet(sheet && props.open);
  const clearance = useComposerClearance(dock, sheet && props.open && !inspecting);
  useSheetFocus(sheet, props.open, dock, closeButton, props.restoreFocus);
  // Back from Environment, the keyboard returns to the sheet it left.
  const wasInspecting = useRef(inspecting);
  useLayoutEffect(() => {
    const back = wasInspecting.current && !inspecting;
    wasInspecting.current = inspecting;
    if (!back || !sheet || !props.open) return;
    const take = () => {
      const current = document.activeElement;
      if (current === null || current === document.body) closeButton.current?.focus();
    };
    const timers = [0, 60].map((delay) => setTimeout(take, delay));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [inspecting, sheet, props.open]);
  // Stay mounted through a resize into a narrow inspection view. A native
  // Browser cannot draw over it, and its page and the split are still there
  // when the column returns.
  const cardOnly =
    inspecting &&
    (props.isNarrow ||
      props.panel.held === true ||
      (props.panel.asked !== true && surfaces.every((surface) => surface === "environment")));
  const columnFixed = dockColumnIsFixed(surfaces);
  const tileColumns = sheet || (props.panel.split ?? props.panel.pagePair) === undefined ? 1 : 2;
  const { minimum } = environmentWidths(useTypographyProjection("ui").fontSize);
  // Pinned, Environment is a column of the thread's own beside the panel, and
  // a wide workspace shows all three by lending it some of the Browser's
  // default width. Never borrow from another pane. Unpinned it is one line
  // under the thread's header and needs no room.
  const pinned = useEnvironmentPinned();
  const reserve =
    inspecting &&
    pinned &&
    !cardOnly &&
    props.primaryMinimum === undefined &&
    surfaces.some((surface) => surface !== "environment") &&
    workspaceWidth !== undefined &&
    workspaceWidth >= minimum + (tileColumns === 2 ? TILED_DOCK_MIN_WIDTH : 400);
  const primaryMinimum = reserve ? minimum : props.primaryMinimum;
  const ceiling = dockWidthCeiling(workspaceWidth, {
    tileColumns,
    viewportWidth: typeof window === "undefined" ? undefined : window.innerWidth,
    primaryMinimum,
  });

  useLayoutEffect(() => {
    const workspace = dock.current?.parentElement;
    if (!workspace || !reserve || !props.open) return;
    workspace.style.setProperty("--octant-inspection-min", `${minimum}px`);
    return () => {
      workspace.style.removeProperty("--octant-inspection-min");
    };
  }, [reserve, minimum, props.open]);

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
  }, [sheet, props.open]);

  // The two sides of a split stand side by side only where the thread's
  // minimum leaves each its floor; elsewhere no tab is offered a place beside.
  const splitFits =
    dockWidthCeiling(workspaceWidth, {
      tileColumns: 2,
      viewportWidth: typeof window === "undefined" ? undefined : window.innerWidth,
      primaryMinimum,
    }) >= TILED_DOCK_MIN_WIDTH;

  if (!props.open) return null;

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

  // Only the narrow sheet carries a Close of its own. Docked, the thread's
  // header hides it, so the bar carries no second close.
  const dismiss = sheet ? { closeButtonRef: closeButton, onClose: props.onClose } : {};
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
      {...(props.decisions === undefined ? {} : { decisions: props.decisions })}
      {...(props.tasks === undefined ? {} : { tasks: props.tasks })}
      onCloseTab={props.onCloseTab}
      {...(props.pageIcon === undefined ? {} : { pageIcon: props.pageIcon })}
      {...(props.pageTitle === undefined ? {} : { pageTitle: props.pageTitle })}
      {...(props.pageUsedByAgent === undefined ? {} : { pageUsedByAgent: props.pageUsedByAgent })}
      onSelectSurface={props.onSelectSurface}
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

  // Escape closes the sheet from anywhere inside it, unless something in it
  // answered the key first (a drawer, a field, a running program). A menu or
  // dialog a tool opened stands outside the sheet and closes on its own.
  const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.preventDefault();
    props.onClose();
  };

  if (sheet) {
    // A narrow window docks the panel to the stage's right edge, over the
    // thread, under its top row and above its composer: no backdrop, and
    // nothing outside it stops answering. Inspection borrows the pane, so the
    // sheet stays mounted and hidden meanwhile, keeping its tools as they were.
    return (
      <aside
        aria-label="Side panel"
        className="right-utility-dock"
        data-sheet="true"
        hidden={inspecting || covered || undefined}
        id="right-utility-dock"
        onKeyDown={closeOnEscape}
        ref={dock}
        style={{ "--octant-side-sheet-clearance": `${clearance}px` } as CSSProperties}
      >
        {surface}
      </aside>
    );
  }

  return (
    <aside
      aria-label="Side panel"
      className="right-utility-dock"
      data-dock-card-only={cardOnly ? "true" : undefined}
      data-maximized={maximized ? "true" : undefined}
      hidden={covered || undefined}
      id="right-utility-dock"
      ref={dock}
    >
      {cardOnly || columnFixed || maximized ? null : resizeHandle}
      {surface}
    </aside>
  );
}
