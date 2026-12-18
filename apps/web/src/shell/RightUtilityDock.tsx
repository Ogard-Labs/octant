import { MIN_CONTEXT_SIDEBAR_WIDTH } from "@octant/contracts/shell";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useTypographyProjection } from "../theme/TypographyProvider";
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
  environmentWidths,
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

const SHEET_ID = "right-utility-dock";

/**
 * Whether another dialog or Settings stands in front where the narrow sheet
 * would appear. The sheet then waits beneath it, mounted, and shows once that
 * closes: a window narrowed to 900 with Find in repository, a Settings form or
 * Settings itself open raised the panel over them, out of the order the person
 * opened them in. Asked only as the sheet appears, so a dialog a tool opens
 * from inside the sheet never hides the sheet under it.
 */
function useHeldBehindWhatIsInFront(presented: boolean): boolean {
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (!presented || !somethingInFront()) {
      setHeld(false);
      return;
    }
    setHeld(true);
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      if (somethingInFront()) return;
      observer.disconnect();
      setHeld(false);
    });
    observer.observe(document.body, {
      attributeFilter: ["class", "hidden", "inert"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [presented]);
  return held;
}

function somethingInFront(): boolean {
  const shown = (element: Element) =>
    !element.hasAttribute("inert") && element.getBoundingClientRect().width > 0;
  // The shared dialog, sheet and page popups: every modal the app draws.
  const popups = document.querySelectorAll(
    ".octant-dialog__popup, .octant-sheet__popup, .octant-page",
  );
  for (const popup of Array.from(popups)) {
    if (popup.id !== SHEET_ID && shown(popup)) return true;
  }
  const settings = document.querySelector(".settings-view");
  return settings !== null && shown(settings);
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
  const surfaces = props.tabs.map((tab) => ("surface" in tab ? tab.surface : tab).id);
  const inspecting = surfaces.includes("environment");
  // Inspection borrows the pane, not the sheet. Close the modal but keep
  // its tools under the same React parent, including the open file tabs.
  // A dock already inspecting when it narrows keeps its original parent too.
  const [hadSheet, setHadSheet] = useState(false);
  const sheet = props.isNarrow && (!inspecting || hadSheet);
  if (hadSheet !== (sheet && props.open)) setHadSheet(sheet && props.open);
  const heldBehind = useHeldBehindWhatIsInFront(sheet && props.open);
  // Stay mounted through a resize into a narrow inspection view. A native
  // Browser cannot draw over it, and its page and the split are still there
  // when the column returns.
  const cardOnly =
    inspecting &&
    (props.isNarrow ||
      props.panel.held === true ||
      (props.panel.asked !== true && surfaces.every((surface) => surface === "environment")));
  const columnFixed = dockColumnIsFixed(surfaces);
  const tileColumns = sheet || props.panel.split === undefined ? 1 : 2;
  const { minimum } = environmentWidths(useTypographyProjection("ui").fontSize);
  // A wide workspace can show all three columns by lending some of the
  // Browser's default width to the thread. Never borrow from another pane.
  const reserve =
    inspecting &&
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

  if (!props.open && !sheet) return null;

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

  if (sheet) {
    return (
      <OctantDialogPresence>
        {props.open ? (
          <OctantDialog
            initialFocus={closeButton}
            keepMounted
            label={
              props.resolution.kind === "closed" ? "Side panel" : props.resolution.surface.label
            }
            onClose={props.onClose}
            open={!inspecting && !heldBehind}
            popupId={SHEET_ID}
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
