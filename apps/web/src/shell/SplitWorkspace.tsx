import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  ASK_PRESENTATION,
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type AskPresentationState,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { paneTerminalSlot, TerminalSlot } from "./terminalSlot";
import { ProjectMark } from "../projects/ProjectMark";
import { BackToInbox } from "../inbox/inboxNavigation";
import type { ReactNode } from "react";
import { useContext, useMemo } from "react";
import { isThreadPullRequestTab, type WorkspaceContentTabs } from "./workspaceContentTabs";
import { WorkspaceContentViewContext } from "./WorkspaceContentView";
import { useSelectedTabStrip } from "./PanelTabs";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";
import type {
  LayoutNodeId,
  PaneId,
  WorkspaceLayoutNode,
  WorkspacePane,
  WorkspaceTab,
} from "@octant/contracts/shell";
import {
  decodeThreadId,
  type ThreadId,
  type ThreadBoardPullRequestIdentity,
  type ThreadBoardPullRequestSummary,
} from "@octant/contracts";
import {
  Bot,
  ClipboardCheck,
  ColumnsTwo,
  Eye,
  Folder,
  FileText,
  FlaskConical,
  GitBranch,
  GitPullRequest,
  GripVertical,
  House,
  Image,
  Maximize2,
  MessageCircle,
  MessagesSquare,
  Minimize2,
  PanelsTopLeft,
  Rows2,
  Settings,
  Smartphone,
  SquarePen,
  Terminal,
  X,
  AppWindow,
} from "../ui/icons";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenuIconSlot } from "../ui/base/OctantMenuIconSlot";
import { OctantSlider } from "../ui/base/OctantSlider";
import { ResizeDragShield } from "./ShellResizeHandle";
import {
  OctantContextMenuContent,
  OctantContextMenuGroup,
  OctantContextMenuItem,
  OctantContextMenuLabel,
  OctantContextMenuRoot,
  OctantContextMenuSeparator,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import { WorkspaceDragStatus, WorkspaceDropOverlay } from "./WorkspaceDropOverlay";
import { ComposerThreadDropAnnouncer } from "../folderless/composerThreadDrop";
import type { WorkspaceSurfaceDragHandle } from "./useWorkspaceTabDrag";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { workspaceSurfaceTitle } from "./workspaceTabLifecycle";
import { runningProgramMarkLabel, useRunningPrograms } from "../checkout/terminalRunningPrograms";
import { PullRequestChip } from "../checkout/PullRequestChip";
import { usePullRequestActions } from "../checkout/PullRequestActionsMenu";
import {
  PullRequestCheckStatusIcon,
  PullRequestChecksPopover,
  describePullRequestChecks,
} from "../checkout/PullRequestChecksPopover";
import { ComposerRestContext, type ComposerRest } from "../composer/composerRest";
import { PaneActionsPlaces } from "./PaneActionsPlaces";
import { PaneState } from "./PaneState";
import { usePaneNameFold } from "./usePaneNameFold";
import type { ThreadProviderIdentity } from "./navigationModel";
import type { EndedThreadState } from "./paneThreadStates";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { EnvironmentMark, type EnvironmentMarkProps } from "./EnvironmentMark";
import { holdHandleMarksWhole } from "./headerMarkWhole";
import { allDockToolButtons } from "./dockToolButtonsModel";
import {
  DraftHeaderToolsContext,
  ProjectPageHeaderContext,
  ThreadHeaderActionsContext,
} from "./draftHeaderTools";
import { holdThreadEnvironmentCardHost } from "./environmentCardHost";
import { PaneDockToolGroup, PaneDockToolsContext } from "./PaneDockTools";
import { DockModuleBoundary } from "./DockModuleBoundary";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { StatusMark } from "../ui/StatusMark";

const splitContainerStyle = { height: "100%", minHeight: 0, minWidth: 0, width: "100%" };

export interface SplitWorkspaceProps {
  /**
   * The shared surface-drag pipeline. Owned above the workspace so sidebar
   * rows and pane grips feed the same drag; its `rootRef` attaches here, where
   * the droppable panes actually live.
   */
  readonly drag: WorkspaceSurfaceDragHandle;
  /**
   * The pane this window is about — dock subject, composer target, and the
   * one visible accessible active state. Distinct from {@link focusedPaneId},
   * which is temporary zoom of one pane.
   */
  readonly activePaneId?: PaneId;
  readonly focusedPaneId?: PaneId;
  readonly layout: WorkspaceLayoutNode;
  readonly mode: ThreadRoute;
  /** A pointer landing anywhere in a pane makes it the window's active pane. */
  readonly onActivatePane: (paneId: PaneId) => void;
  readonly onClearFocus: () => void;
  readonly onClosePane: (paneId: PaneId) => void;
  readonly contentTabs?: WorkspaceContentTabs;
  readonly onActivateContentTab?: (paneId: PaneId, tabId: WorkspaceTab["id"]) => void;
  readonly onCloseContentTab?: (paneId: PaneId, tabId: WorkspaceTab["id"]) => void;
  /** A double click on a thread's tab stops it being the single-click preview. */
  readonly onKeepContentTab?: (threadId: string) => void;
  /** Lays two to four tabs out in the pane, in tab order. */
  readonly onArrangeSideBySide?: (paneId: PaneId, surfaces: ReadonlyArray<WorkspaceTab>) => void;
  readonly onCommitResize: (splitNodeId: LayoutNodeId, ratio: number) => void;
  readonly onFocus: (paneId: PaneId) => void;
  readonly onPreviewResize: (splitNodeId: LayoutNodeId, ratio: number) => void;
  /** A keyboard path to the edge-drop gesture: split this pane, welcome in the new pane. */
  readonly onSplitPane: (
    paneId: PaneId,
    orientation: "horizontal" | "vertical",
    placement: "before" | "after",
  ) => void;
  readonly renderSurface: (surface: WorkspaceTab, paneId: PaneId) => React.ReactNode;
  /**
   * Menu items the surface's own thread offers, placed in the pane's header
   * menu above Close pane, such as a checkout thread's coordinator items. Answers
   * nothing for a surface with no thread items.
   */
  readonly threadMenuItems?: (surface: WorkspaceTab, active: boolean) => React.ReactNode;
  /**
   * Controls a surface's own thread puts in the pane's header, beside its
   * title: a coordinator's Workers button, or a worker's way back to its
   * coordinator. Answers nothing for a surface with no such controls.
   */
  readonly threadHeader?: (surface: WorkspaceTab) => React.ReactNode;
  /**
   * The switch between a checkout Project's Conversation and Overview, for a
   * surface that is one of the two. It stands where a thread's title does, so
   * the header keeps one shape from a thread to its Project and back; with
   * content tabs open it follows them. Answers nothing for any other surface.
   */
  readonly projectViews?: (surface: WorkspaceTab) => React.ReactNode;
  /** Provider identity for thread-owned surfaces, used by the pane's content tabs. */
  readonly providerByThreadId?: ReadonlyMap<string, ThreadProviderIdentity>;
  /**
   * Each thread's current title, from the rows the sidebar draws. A pane's own
   * surface keeps the title the thread had when it opened, so a rename reads
   * from here instead.
   */
  readonly liveThreadTitles?: ReadonlyMap<string, string>;
  /** The thread each Canvas came from, so a Canvas kept from another thread names it. */
  readonly canvasRevisionsById?: ReadonlyMap<string, { readonly originThreadId: string }>;
  /** The same preference controls provider marks in navigation and pane tabs. */
  readonly showProviderIcons?: boolean;
  /** The Project a thread pane names in its context chip when it has no facts of its own. */
  readonly contextLabel?: string;
  /** The Project the pane's mode is in; names the mark when a thread has no facts of its own. */
  readonly contextProjectId?: string;
  /**
   * Project names by id, for a pane that holds another Project than the
   * layout's lead. Such a pane never borrows the lead's name.
   */
  readonly projectNamesById?: ReadonlyMap<string, string>;
  /** Host names by host id, so a thread on another host names where it runs. */
  readonly environmentNames?: ReadonlyMap<string, string>;
  /**
   * What a thread's pane says about where its work is: the pull request it
   * carries and its Project. Read the way a person names a change,
   * so two panes on one Project tell apart by more than their titles.
   */
  readonly paneFactsByThreadId?: ReadonlyMap<string, PaneFacts>;
  /**
   * The threads the host projects as executing right now. A pane whose thread
   * is in the set says so beside its title; absent means nothing is claimed.
   */
  readonly runningThreadIds?: ReadonlySet<string>;
  /**
   * Threads parked on the person, by what each asks: a question or a
   * permission. They are not running, so the pane says which of the two it is.
   */
  readonly waitingThreadAsks?: ReadonlyMap<string, AskPresentationState>;
  /**
   * Threads whose turn ended while the person was elsewhere, by how it ended,
   * as their sidebar rows say it. A pane the person is not in says it too.
   */
  readonly endedThreadStates?: ReadonlyMap<string, EndedThreadState>;
  /**
   * Selects a pull request named on a pane tab for the dock's Review pane.
   * Without it the chip is a mark with nowhere to go.
   */
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  /** Start screens alone in the window keep the sheet's top row clear. */
  readonly showSinglePaneHeader?: boolean;
  readonly totalWorkspacePaneCount: number;
}

export interface PaneFacts {
  /** The pull request the thread carries, with the identity that opens it. */
  readonly pullRequest?: ThreadBoardPullRequestSummary;
  /** The Project the thread works in, as its own chip. */
  readonly projectName?: string;
  /** The Project's id, so the breadcrumb can draw its mark. */
  readonly projectId?: string;
}

interface WorkspaceNodeProps extends SplitWorkspaceProps {
  readonly node: WorkspaceLayoutNode;
  readonly isTopLeft?: boolean;
}

export function SplitWorkspace(props: SplitWorkspaceProps) {
  return (
    <div className="workspace-root" ref={props.drag.rootRef} style={splitContainerStyle}>
      <WorkspaceNode {...props} isTopLeft node={props.layout} />
      {props.drag.active === null ? null : <WorkspaceDragStatus drag={props.drag.active} />}
      <ComposerThreadDropAnnouncer />
    </div>
  );
}

function WorkspaceNode(props: WorkspaceNodeProps) {
  if (props.node.kind === "pane") {
    return <WorkspacePaneView {...props} pane={props.node} />;
  }
  const split = props.node;
  const firstTrack = `minmax(0, ${split.ratio}fr)`;
  const secondTrack = `minmax(0, ${Number((1 - split.ratio).toFixed(6))}fr)`;
  const splitStyle =
    split.orientation === "horizontal"
      ? {
          ...splitContainerStyle,
          display: "grid",
          gridTemplateColumns: `${firstTrack} auto ${secondTrack}`,
        }
      : {
          ...splitContainerStyle,
          display: "grid",
          gridTemplateRows: `${firstTrack} auto ${secondTrack}`,
        };
  return (
    <div
      aria-label={`${split.orientation} workspace split`}
      className="workspace-split"
      data-orientation={split.orientation}
      role="group"
      style={splitStyle}
    >
      <WorkspaceNode {...props} isTopLeft={props.isTopLeft === true} node={split.first} />
      <WorkspaceSplitResize
        nodeId={split.nodeId}
        onCommit={props.onCommitResize}
        onPreview={props.onPreviewResize}
        orientation={split.orientation}
        ratio={split.ratio}
      />
      <WorkspaceNode {...props} isTopLeft={false} node={split.second} />
    </div>
  );
}

function WorkspaceSplitResize(props: {
  readonly nodeId: LayoutNodeId;
  readonly onCommit: (splitNodeId: LayoutNodeId, ratio: number) => void;
  readonly onPreview: (splitNodeId: LayoutNodeId, ratio: number) => void;
  readonly orientation: "horizontal" | "vertical";
  readonly ratio: number;
}) {
  const latestProps = useRef(props);
  latestProps.current = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const activePointer = useRef<
    | {
        readonly element: HTMLLabelElement;
        readonly pointerId: number;
        readonly rect: DOMRect;
        readonly startPoint: number;
        readonly startRatio: number;
        lastRatio: number;
        moved: boolean;
      }
    | undefined
  >(undefined);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    function handleWindowKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      if (activePointer.current === undefined) return;
      event.preventDefault();
      setResizing(false);
      cancelSplitResize(activePointer, latestProps.current);
    }
    function handleWindowBlur(): void {
      setResizing(false);
      cancelSplitResize(activePointer, latestProps.current);
    }
    window.addEventListener("keydown", handleWindowKeyDown);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      cancelSplitResize(activePointer, latestProps.current);
      window.removeEventListener("keydown", handleWindowKeyDown);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, []);

  function pointerRatio(event: ReactPointerEvent<HTMLLabelElement>): number | undefined {
    const pointer = activePointer.current;
    if (pointer === undefined || pointer.pointerId !== event.pointerId) return undefined;
    const point = props.orientation === "horizontal" ? event.clientX : event.clientY;
    if (point === pointer.startPoint && !pointer.moved) return undefined;
    const start = props.orientation === "horizontal" ? pointer.rect.left : pointer.rect.top;
    const size = props.orientation === "horizontal" ? pointer.rect.width : pointer.rect.height;
    const ratio = clampSplitRatio((point - start) / size);
    pointer.moved = true;
    if (ratio !== pointer.lastRatio) {
      pointer.lastRatio = ratio;
      props.onPreview(props.nodeId, ratio);
    }
    return ratio;
  }

  function cancel(): void {
    setResizing(false);
    cancelSplitResize(activePointer, props);
  }

  function finish(event: ReactPointerEvent<HTMLLabelElement>): void {
    const pointer = activePointer.current;
    if (pointer === undefined || pointer.pointerId !== event.pointerId) return;
    pointerRatio(event);
    activePointer.current = undefined;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (pointer.moved && pointer.lastRatio !== pointer.startRatio) {
      props.onCommit(props.nodeId, pointer.lastRatio);
    }
  }

  return (
    <label
      className="workspace-split__resize window-no-drag"
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const rect = event.currentTarget.parentElement?.getBoundingClientRect();
        if (rect === undefined || rect.width <= 0 || rect.height <= 0) return;
        event.preventDefault();
        inputRef.current?.focus();
        activePointer.current = {
          element: event.currentTarget,
          pointerId: event.pointerId,
          rect,
          startPoint: props.orientation === "horizontal" ? event.clientX : event.clientY,
          startRatio: props.ratio,
          lastRatio: props.ratio,
          moved: false,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setResizing(true);
      }}
      onPointerMove={pointerRatio}
      onPointerUp={finish}
    >
      <span className="sr-only">Resize split</span>
      <OctantSlider
        aria-label="Resize split"
        bare
        className="workspace-split__resize-input"
        max={0.8}
        min={0.2}
        onChange={(event) => props.onPreview(props.nodeId, Number(event.currentTarget.value))}
        onKeyUp={(event) => props.onCommit(props.nodeId, Number(event.currentTarget.value))}
        ref={inputRef}
        step={0.05}
        value={props.ratio}
      />
      {resizing ? (
        <ResizeDragShield axis={props.orientation === "horizontal" ? "column" : "row"} />
      ) : null}
    </label>
  );
}

function cancelSplitResize(
  activePointer: React.RefObject<
    | {
        readonly element: HTMLLabelElement;
        readonly pointerId: number;
        readonly startRatio: number;
        readonly moved: boolean;
        readonly lastRatio: number;
      }
    | undefined
  >,
  props: {
    readonly nodeId: LayoutNodeId;
    readonly onPreview: (splitNodeId: LayoutNodeId, ratio: number) => void;
  },
): void {
  const pointer = activePointer.current;
  if (pointer === undefined) return;
  activePointer.current = undefined;
  if (pointer.element.hasPointerCapture?.(pointer.pointerId)) {
    pointer.element.releasePointerCapture(pointer.pointerId);
  }
  if (pointer.moved && pointer.lastRatio !== pointer.startRatio) {
    props.onPreview(props.nodeId, pointer.startRatio);
  }
}

function clampSplitRatio(value: number): number {
  return Number(Math.min(0.8, Math.max(0.2, value)).toFixed(6));
}

/**
 * The surface kinds that are themselves a thread's pane, as opposed to a
 * utility opened alongside one. A Browser tab optionally carries a
 * `threadId` naming the thread it was opened for (`packages/contracts/src/
 * shell.ts`'s `BrowserWorkspaceTab`), so checking for that property alone
 * would mark a Browser utility as if it were the thread pane itself.
 */
const THREAD_SURFACE_KINDS: ReadonlySet<WorkspaceTab["kind"]> = new Set([
  "thread",
  "code-file",
  "code-terminal",
  "code-test",
  "code-git",
  "code-pr",
  "code-local-review",
  "apple-workbench",
]);

/**
 * Where the pane's thread runs. Only a thread has an environment; a surface
 * that is not one (Settings, a start screen, the board, or a thread utility
 * such as Browser) claims none.
 */
function paneEnvironment(
  surface: WorkspaceTab,
  environmentNames: ReadonlyMap<string, string> | undefined,
): EnvironmentMarkProps | undefined {
  if (!THREAD_SURFACE_KINDS.has(surface.kind)) return undefined;
  if (!("threadId" in surface) || surface.threadId === undefined) return undefined;
  if (!("hostId" in surface) || surface.hostId === undefined) return { kind: "local" };
  if (String(surface.hostId) === String(LOCAL_HOST_ID)) return { kind: "local" };
  const label = environmentNames?.get(String(surface.hostId));
  return label === undefined ? { kind: "remote" } : { kind: "remote", label };
}

/**
 * What a pane or a tab says about its own thread, from the shared state table
 * as its sidebar row does: Working, or Needs you whatever it asks for.
 */
function threadState(
  entry: WorkspaceTab,
  props: {
    readonly runningThreadIds?: ReadonlySet<string>;
    readonly waitingThreadAsks?: ReadonlyMap<string, AskPresentationState>;
  },
): StatusPresentation | undefined {
  if (!("threadId" in entry) || entry.threadId === null || entry.threadId === undefined) {
    return undefined;
  }
  const thread = String(entry.threadId);
  if (props.runningThreadIds?.has(thread) === true) return THREAD_STATUS_PRESENTATION.working;
  const ask = props.waitingThreadAsks?.get(thread);
  return ask === undefined ? undefined : NEEDS_YOU_PRESENTATION;
}

/** A tab's state after its name, for a screen reader: with it, what a thread asks for. */
function spokenState(state: StatusPresentation, ask: AskPresentationState | undefined): string {
  const asks =
    ask === undefined || state !== NEEDS_YOU_PRESENTATION
      ? ""
      : `: ${ASK_PRESENTATION[ask].label.toLowerCase()}`;
  return `, ${state.label.toLowerCase()}${asks}`;
}

/** How the thread's last turn ended, while nobody has looked at it since. */
function endedState(
  entry: WorkspaceTab,
  props: { readonly endedThreadStates?: ReadonlyMap<string, EndedThreadState> },
): StatusPresentation | undefined {
  if (!("threadId" in entry) || entry.threadId === null || entry.threadId === undefined) {
    return undefined;
  }
  const ended = props.endedThreadStates?.get(String(entry.threadId));
  return ended === undefined ? undefined : THREAD_STATUS_PRESENTATION[ended];
}

const threadTab = { name: "thread", icon: MessageCircle };
const contentTabKinds = {
  welcome: { name: "home", icon: House },
  "draft-thread": { name: "draft", icon: SquarePen },
  settings: { name: "settings", icon: Settings },
  project: { name: "project", icon: Folder },
  thread: threadTab,
  "code-file": { name: "file", icon: FileText },
  "code-terminal": { name: "terminal", icon: Terminal },
  "code-test": { name: "tests", icon: FlaskConical },
  "code-git": { name: "Git", icon: GitBranch },
  "code-pr": { name: "pull request", icon: GitPullRequest },
  "code-local-review": { name: "review", icon: ClipboardCheck },
  "apple-workbench": { name: "device", icon: Smartphone },
  browser: { name: "browser", icon: AppWindow },
  files: { name: "files", icon: Folder },
  "side-chat": { name: "side chat", icon: MessagesSquare },
  preview: { name: "preview", icon: Eye },
  canvas: { name: "Artifact", icon: PanelsTopLeft },
  "agent-run": { name: "agent", icon: Bot },
};

function PaneTabMark({
  entry,
  provider,
}: {
  readonly entry: WorkspaceTab;
  readonly provider: ThreadProviderIdentity | undefined;
}) {
  if (provider === undefined) {
    const Icon = contentTabKinds[entry.kind].icon;
    return <Icon aria-hidden="true" className="content-tab__glyph" size={16} />;
  }
  return (
    <span aria-hidden="true" className="workspace-pane__provider" title={provider.displayName}>
      <ProviderGlyph
        displayName={provider.displayName}
        driverKind={provider.driverKind}
        size={16}
      />
    </span>
  );
}

/** Whether any pane of a layout holds another Project than the layout's lead. */
function layoutHoldsAnotherProject(layout: WorkspaceLayoutNode): boolean {
  return layout.kind === "split"
    ? layoutHoldsAnotherProject(layout.first) || layoutHoldsAnotherProject(layout.second)
    : layout.context !== undefined && layout.surface.kind !== "welcome";
}

function WorkspacePaneView(props: WorkspaceNodeProps & { readonly pane: WorkspacePane }) {
  const runningPrograms = useRunningPrograms();
  const titleOf = (entry: WorkspaceTab) =>
    workspaceSurfaceTitle(entry, props.liveThreadTitles, runningPrograms);
  const pane = props.pane;
  const surface = pane.surface;
  const [localViews, setLocalViews] = useState<
    ReadonlyArray<{ readonly key: string; readonly title: string; readonly content: ReactNode }>
  >([]);
  const [activeLocalView, setActiveLocalView] = useState<string>();
  const contentView = useMemo(
    () => ({
      open: (key: string, title: string, render: (close: () => void) => ReactNode) => {
        const close = () => {
          setLocalViews((views) => views.filter((view) => view.key !== key));
          setActiveLocalView((activeKey) => (activeKey === key ? undefined : activeKey));
        };
        setLocalViews((views) =>
          views.some((view) => view.key === key)
            ? views
            : [...views, { key, title, content: render(close) }],
        );
        setActiveLocalView(key);
      },
    }),
    [],
  );
  useEffect(() => {
    setActiveLocalView(undefined);
    setLocalViews([]);
    setMenuTabId(undefined);
  }, [surface.id]);
  const rememberedNavigation = props.contentTabs?.get(pane.paneId);
  const navigation =
    rememberedNavigation?.some((entry) => String(entry.id) === String(surface.id)) === true
      ? rememberedNavigation
      : [surface];
  const showTabs =
    navigation.length > 1 ||
    localViews.length > 0 ||
    ["code-file", "preview", "canvas"].includes(surface.kind) ||
    isThreadPullRequestTab(surface);
  const selectedTab = activeLocalView ?? surface.id;
  const tabStrip = useSelectedTabStrip(showTabs ? selectedTab : undefined);
  // A Canvas often inherits the thread's title. Keep the full title visible
  // and add the kind to the tooltip and accessible names only on collision.
  const sharedTitles = new Set<string>();
  if (showTabs) {
    const seen = new Set<string>();
    for (const title of [...navigation.map(titleOf), ...localViews.map((view) => view.title)]) {
      if (seen.has(title)) sharedTitles.add(title);
      seen.add(title);
    }
  }
  const tabLabel = (title: string, kind: string) =>
    sharedTitles.has(title) ? `${title}, ${kind}` : title;
  const paneThreadIds = new Set(
    navigation.flatMap((entry) =>
      entry.kind !== "canvas" && "threadId" in entry && entry.threadId !== undefined
        ? [String(entry.threadId)]
        : [],
    ),
  );
  // A Canvas kept from another thread says which in its tooltip.
  const tabTooltip = (entry: WorkspaceTab, label: string) => {
    if (entry.kind !== "canvas") return label;
    const origin = props.canvasRevisionsById?.get(String(entry.canvasId))?.originThreadId;
    const from =
      origin === undefined || paneThreadIds.has(origin)
        ? undefined
        : props.liveThreadTitles?.get(origin);
    return from === undefined ? label : `${label} · from the thread ${from}`;
  };
  const active = String(props.activePaneId) === String(pane.paneId);
  const focused = String(props.focusedPaneId) === String(pane.paneId);
  const canSplit = canSplitPane(props.layout, pane.paneId, props.totalWorkspacePaneCount);
  const dragKey = `pane:${String(pane.paneId)}`;
  const [menuOpen, setMenuOpen] = useState(false);
  // Tabs picked with Cmd/Ctrl- or Shift-click to show side by side. Renderer
  // state only; a plain click clears it (workspace.md, Moving tabs).
  const [selectedTabIds, setSelectedTabIds] = useState<ReadonlySet<string>>(new Set());
  const [menuTabId, setMenuTabId] = useState<string>();
  const selectedTabs = navigation.filter((entry) => selectedTabIds.has(String(entry.id)));
  const menuTab = navigation.find((entry) => String(entry.id) === menuTabId);
  const sideBySide =
    selectedTabs.length >= 2
      ? selectedTabs
      : menuTab !== undefined && String(menuTab.id) !== String(surface.id)
        ? [surface, menuTab]
        : undefined;
  const pickTab = (event: React.MouseEvent, entry: WorkspaceTab): boolean => {
    const index = navigation.findIndex((item) => String(item.id) === String(entry.id));
    if (event.metaKey || event.ctrlKey) {
      setSelectedTabIds((current) => {
        // The open tab is part of a selection started from it.
        const next = new Set(current.size === 0 ? [String(surface.id)] : current);
        if (next.has(String(entry.id))) next.delete(String(entry.id));
        else next.add(String(entry.id));
        return next;
      });
      return true;
    }
    if (event.shiftKey) {
      const from = navigation.findIndex((item) => String(item.id) === String(surface.id));
      const [low, high] = from < index ? [from, index] : [index, from];
      setSelectedTabIds(
        new Set(navigation.slice(Math.max(0, low), high + 1).map((item) => String(item.id))),
      );
      return true;
    }
    if (selectedTabIds.size > 0) setSelectedTabIds(new Set());
    return false;
  };
  // A pane's only tab moves its pane, as the title row does. Any other tab
  // opens where it lands and leaves this pane's row. That includes the open
  // one when the pane holds more: the pane shows another of its tabs, and
  // the tab can then split its own pane. Carried with its pane, the
  // open tab had no drop target anywhere in the pane it was in, and dropped on
  // another pane it took the whole pane, tabs and all.
  const tabDragOrigin = (entry: WorkspaceTab) => {
    const fromTab = { fromTab: { paneId: pane.paneId, tabId: entry.id } };
    if (String(entry.id) !== String(surface.id)) return fromTab;
    return navigation.length < 2
      ? { paneId: pane.paneId }
      : { ...fromTab, openTab: { paneId: pane.paneId } };
  };
  const tabDragSource = (entry: WorkspaceTab) => {
    const selected = selectedTabs.length >= 2 && selectedTabIds.has(String(entry.id));
    return {
      dragKey: `tab:${String(pane.paneId)}:${String(entry.id)}`,
      surface: entry,
      title: titleOf(entry),
      ...tabDragOrigin(entry),
      ...(selected ? { surfaces: selectedTabs } : {}),
    };
  };
  const environment = paneEnvironment(surface, props.environmentNames);
  const facts =
    "threadId" in surface && surface.threadId !== undefined
      ? props.paneFactsByThreadId?.get(String(surface.threadId))
      : undefined;
  const pullRequest = facts?.pullRequest;
  const selectPullRequest = props.onSelectPullRequest;
  // In a window showing several Projects every pane names its own, so the
  // person never types or approves into the wrong one; a pane of another
  // Project than the lead never borrows the lead's name.
  const mixedProjects = layoutHoldsAnotherProject(props.layout);
  const paneProjectName =
    pane.context === undefined
      ? props.contextLabel
      : pane.context.projectId === null
        ? undefined
        : props.projectNamesById?.get(String(pane.context.projectId));
  // A Project's own page names that Project, read from the window's Projects
  // so a rename reaches the header: the surface keeps the name it opened with.
  const pageProjectId = surface.kind === "project" ? String(surface.projectId) : undefined;
  const projectName =
    pageProjectId !== undefined
      ? (props.projectNamesById?.get(pageProjectId) ?? surface.title)
      : "threadId" in surface && surface.threadId !== undefined
        ? (facts?.projectName ?? paneProjectName)
        : mixedProjects && surface.kind !== "welcome"
          ? paneProjectName
          : undefined;
  const paneProjectId =
    pane.context === undefined
      ? props.contextProjectId
      : pane.context.projectId === null
        ? undefined
        : String(pane.context.projectId);
  const projectId =
    projectName === undefined
      ? undefined
      : pageProjectId !== undefined
        ? pageProjectId
        : "threadId" in surface &&
            surface.threadId !== undefined &&
            facts?.projectName !== undefined
          ? facts.projectId
          : paneProjectId;
  const inSplit = props.layout.kind !== "pane";
  const state =
    environment === undefined
      ? undefined
      : (threadState(surface, props) ?? (active ? undefined : endedState(surface, props)));
  const showHeader = inSplit || props.showSinglePaneHeader !== false;
  // The controls that act on a thread (its menu, Environment and the panels'
  // toggles) stand at the right end of the header of the pane in use, and in no
  // other: there one press on the pane brings them.
  const paneTools = useContext(PaneDockToolsContext);
  const showTools =
    active && paneTools !== undefined && allDockToolButtons(paneTools.model).length > 0;
  // A thread the person is not in shows one line of its message box.
  const provider =
    props.showProviderIcons !== false && "threadId" in surface && surface.threadId !== undefined
      ? props.providerByThreadId?.get(String(surface.threadId))
      : undefined;
  const rest = useMemo<ComposerRest | undefined>(
    () => (inSplit && !active ? { provider } : undefined),
    [inSplit, active, provider],
  );
  // A draft has no panels, and its one tool is Environment (maintainer
  // decision, 2026-12-05). Its button ends the focused draft's header where a
  // thread's does; the draft draws it into this place. Code's and Work's start
  // screen draws the same draft from a welcome surface: offered no place, its
  // Environment stood at the draft's corner until a Project was picked.
  const showDraftTools =
    active &&
    (surface.kind === "draft-thread" ||
      (surface.kind === "welcome" && surface.mode !== THREAD_ROUTE.text));
  const [draftTools, setDraftTools] = useState<HTMLElement | null>(null);
  // A thread's menu stands in its header, before the panel toggles. A pane the
  // person is not in has a header and no place in it, so the thread draws none.
  const hasThreadHeader = surface.kind === "thread" && (showHeader || showTabs);
  const [threadActions, setThreadActions] = useState<HTMLElement | null>(null);
  // A Project's page draws its tabs and actions into the header that names it.
  const [projectTabs, setProjectTabs] = useState<HTMLElement | null>(null);
  const [projectActions, setProjectActions] = useState<HTMLElement | null>(null);
  const headsProjectPage = surface.kind === "project" && showHeader && !showTabs;
  const projectPageHeader = useMemo(
    () => (headsProjectPage ? { tabs: projectTabs, actions: projectActions } : undefined),
    [headsProjectPage, projectActions, projectTabs],
  );
  const title = titleOf(surface);
  // A Project's own views (its page, its conversation) are named by the
  // Project alone: the name stands where it does in a thread's header, and the
  // switch between the views takes the title's place. A row of their own under
  // the header, in another size and inset, moved the whole top of the pane each
  // time a person went from a thread to its Project and back (December 2026).
  const projectViews = props.projectViews?.(surface) ?? null;
  // Without a Project to name, the title stays and the switch follows it.
  const namedByProject =
    projectName !== undefined &&
    (pageProjectId !== undefined || projectViews !== null || title.trim() === projectName.trim());
  // The Project's name heads its conversation and its page, which have no
  // heading of their own.
  const headsProject = namedByProject && (projectViews !== null || pageProjectId !== undefined);
  const lead = useRef<HTMLDivElement>(null);
  const nameFolded = usePaneNameFold(
    lead,
    `${String(active)}|${String(showTabs)}|${String(projectName !== undefined)}`,
  );
  const startedBy = useAgentThreadName(
    "threadId" in surface && surface.threadId !== undefined ? String(surface.threadId) : undefined,
  );
  const activateUnlessClosing = (target: EventTarget | null) => {
    // Activating can open another dock and resize the pane between pointer
    // down and click, moving its close button away from the pointer.
    if (target instanceof Element && target.closest(".workspace-pane__close") !== null) return;
    props.onActivatePane(pane.paneId);
  };
  // The title's text stands on the edge of the thread's column, so what could
  // precede it (the environment mark, the request chip) follows it instead:
  // the 20px gutter left of the column cannot hold a 20px mark. With tabs open
  // there is no title, and they lead the bar as before.
  const gripMark =
    environment !== undefined ? (
      <EnvironmentMark {...environment} />
    ) : showTabs ? (
      // Tabs carry the titles, so a surface with no environment would leave
      // this handle empty and the pane with nothing to drag it by.
      <GripVertical aria-hidden="true" size={16} />
    ) : null;
  let checkoutPaneThreadId: ThreadId | undefined;
  if (
    "mode" in surface &&
    surface.mode === THREAD_ROUTE.checkout &&
    "threadId" in surface &&
    surface.threadId !== undefined
  ) {
    try {
      checkoutPaneThreadId = decodeThreadId(String(surface.threadId));
    } catch {
      checkoutPaneThreadId = undefined;
    }
  }
  const pullRequestActions = usePullRequestActions();
  const pullRequestChip =
    pullRequest === undefined ? null : (
      <PullRequestChip
        className="workspace-pane__pull-request"
        linkedToThread={checkoutPaneThreadId !== undefined}
        number={pullRequest.identity.number}
        pullRequest={pullRequest.identity}
        state={pullRequest.state}
        stopContextMenuPropagation
        {...(checkoutPaneThreadId === undefined ? {} : { threadId: checkoutPaneThreadId })}
        {...(pullRequest.checks === undefined ? {} : { checks: pullRequest.checks })}
        {...(selectPullRequest === undefined
          ? {}
          : { onOpen: () => selectPullRequest(pullRequest.identity) })}
      />
    );
  const pullRequestChecks =
    pullRequest !== undefined &&
    (pullRequest.state === "open" || pullRequest.state === "draft") &&
    pullRequest.checkRuns !== undefined &&
    pullRequest.checkRuns.length > 0
      ? pullRequest.checkRuns
      : undefined;
  const pullRequestChecksInfo =
    pullRequestChecks === undefined || pullRequest === undefined
      ? undefined
      : describePullRequestChecks(pullRequestChecks, {
          checkCounts: pullRequest.checkCounts,
          truncated: pullRequest.checkRunsTruncated,
        });
  const pullRequestAddress =
    pullRequest === undefined ? undefined : pullRequestActions?.addressOf(pullRequest.identity);
  const pullRequestChecksChip =
    pullRequest === undefined ||
    pullRequestChecks === undefined ||
    pullRequestChecksInfo === undefined ? null : (
      // Stop pointerdown from reaching the pane header's drag grip so pressing
      // the checks pill opens the popover instead of starting a surface drag.
      <span
        className="workspace-pane__pull-request-checks window-no-drag"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <PullRequestChecksPopover
          align="start"
          allChecksUrl={
            pullRequestAddress === undefined ? undefined : `${pullRequestAddress}/checks`
          }
          checkCounts={pullRequest.checkCounts}
          checks={pullRequestChecks}
          side="bottom"
          stale={pullRequest.freshness !== "fresh"}
          truncated={pullRequest.checkRunsTruncated}
          trigger={
            <>
              <PullRequestCheckStatusIcon size={12} state={pullRequestChecksInfo.triggerState} />
              <span>{pullRequestChecksInfo.pillLabel}</span>
            </>
          }
          triggerClassName="pr-checks-trigger"
          triggerDataAttributes={{ "data-tone": pullRequestChecksInfo.tone }}
          triggerLabel={`Checks for pull request #${String(pullRequest.identity.number)}: ${pullRequestChecksInfo.summary}`}
        />
      </span>
    );
  return (
    <WorkspaceContentViewContext.Provider value={contentView}>
      <section
        aria-current={active ? "true" : undefined}
        aria-label={
          mixedProjects && projectName !== undefined
            ? `Workspace pane: ${projectName}, ${title}`
            : `Workspace pane: ${title}`
        }
        className="workspace-pane"
        data-active={active ? "true" : "false"}
        data-focused={focused ? "true" : "false"}
        data-header={showHeader ? "true" : "false"}
        data-top-left-pane={props.isTopLeft === true ? "true" : undefined}
        data-surface-kind={surface.kind}
        data-pane-thread-id={surface.kind === "thread" ? String(surface.threadId) : undefined}
        data-pane-title={title}
        data-workspace-can-split={canSplit ? "true" : "false"}
        data-workspace-pane-id={pane.paneId}
        tabIndex={-1}
        onBeforeInputCapture={() => props.onActivatePane(pane.paneId)}
        onKeyDownCapture={(event) => activateUnlessClosing(event.target)}
        onPointerDownCapture={(event) => activateUnlessClosing(event.target)}
      >
        {showHeader || showTabs || showTools || showDraftTools ? (
          <OctantContextMenuRoot onOpenChange={setMenuOpen}>
            <OctantContextMenuTrigger
              aria-expanded={menuOpen}
              className="workspace-pane__header"
              data-header-kind={showTabs ? "tabs" : showHeader ? "title" : "tools"}
              data-mixed-projects={mixedProjects ? "true" : undefined}
              data-named-by-project={namedByProject ? "true" : undefined}
              data-name-folded={nameFolded ? "true" : undefined}
              render={<div />}
            >
              {/* The lead ends where the thread box ends at its narrowest, so
                  the tool buttons at its end stay put whatever opens beside
                  the thread (styles.css, .workspace-pane__lead). */}
              <div className="workspace-pane__lead" ref={lead}>
                {active ? <BackToInbox /> : null}
                {showHeader || showTabs ? (
                  <span
                    className="workspace-pane__grip window-no-drag"
                    ref={holdHandleMarksWhole}
                    onPointerCancel={props.drag.onPointerCancel}
                    onPointerDown={(event) =>
                      props.drag.onPointerDown(event, {
                        dragKey,
                        paneId: pane.paneId,
                        surface,
                        title,
                      })
                    }
                    onPointerMove={props.drag.onPointerMove}
                    onPointerUp={props.drag.onPointerUp}
                    // With tabs open the bar holds only tabs; the Project the pane
                    // runs in moves to this tooltip (the composer strip names it too).
                    title={
                      showTabs && projectName !== undefined
                        ? `${projectName} · Drag to move or split`
                        : "Drag to move or split"
                    }
                  >
                    {showTabs ? (
                      <>
                        {gripMark}
                        {pullRequestChip}
                        {pullRequestChecksChip}
                      </>
                    ) : null}
                    {/* The Project the pane runs in, then what it shows. With
                    tabs open the bar is tabs alone: a Project name ahead of them
                    read as a tab of its own, so it moves to the handle's
                    tooltip. The branch is in the thread's Environment. */}
                    {(showTabs && !mixedProjects) || projectName === undefined ? null : (
                      <span className="workspace-pane__context" title={projectName}>
                        <ProjectMark
                          name={projectName}
                          {...(projectId === undefined ? {} : { projectId })}
                        />
                        <span
                          className="workspace-pane__context-name"
                          {...(headsProject ? { role: "heading", "aria-level": 2 } : {})}
                        >
                          {projectName}
                        </span>
                      </span>
                    )}
                    {showTabs ? null : (
                      <>
                        {namedByProject ? null : (
                          <>
                            <OctantTooltip
                              label={
                                projectName === undefined ? title : [projectName, title].join(" / ")
                              }
                              side="bottom"
                            >
                              <span
                                className="oct-nav-name workspace-pane__title"
                                data-short={title.length <= 24 || undefined}
                              >
                                {title}
                              </span>
                            </OctantTooltip>
                          </>
                        )}
                        {projectViews}
                        {startedBy === undefined ? null : (
                          <span
                            className="workspace-pane__started-by"
                            title={`Started by ${startedBy}`}
                          >
                            {`Started by ${startedBy}`}
                          </span>
                        )}
                        {gripMark}
                        {pullRequestChip}
                        {pullRequestChecksChip}
                      </>
                    )}
                  </span>
                ) : null}
                {showTabs ? (
                  <OctantTabs
                    className="workspace-content-tabs"
                    ref={tabStrip}
                    value={selectedTab}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      if (localViews.some((view) => view.key === value)) {
                        setActiveLocalView(value);
                        return;
                      }
                      const entry = navigation.find((tab) => tab.id === value);
                      if (entry === undefined) return;
                      setActiveLocalView(undefined);
                      if (entry.id !== surface.id)
                        props.onActivateContentTab?.(pane.paneId, entry.id);
                    }}
                  >
                    <OctantTabsList
                      aria-label="Open content"
                      className="workspace-content-tabs__list"
                    >
                      {navigation.map((entry) => {
                        const title = titleOf(entry);
                        const label = tabLabel(title, contentTabKinds[entry.kind].name);
                        // Every tab reads its own name, a Canvas's included; beside a
                        // thread of the same name its mark and accessible name tell
                        // them apart. One Canvas tab read "Canvas" while the next read
                        // its name, so the strip named Canvases two ways.
                        const shown = title;
                        // A thread's own tab says what the thread does, as its
                        // row does; a file or an artifact keeps its own mark.
                        const ownThread =
                          entry.kind === "thread" ? String(entry.threadId) : undefined;
                        const tabState =
                          ownThread === undefined
                            ? undefined
                            : (threadState(entry, props) ??
                              (active && entry.id === surface.id
                                ? undefined
                                : endedState(entry, props)));
                        const provider =
                          props.showProviderIcons !== false && ownThread !== undefined
                            ? props.providerByThreadId?.get(ownThread)
                            : undefined;
                        return (
                          <div
                            className="workspace-content-tabs__entry content-tab window-no-drag"
                            data-selected={
                              selectedTabIds.has(String(entry.id)) ? "true" : undefined
                            }
                            key={entry.id}
                            onContextMenu={() => setMenuTabId(String(entry.id))}
                            role="presentation"
                          >
                            <OctantTabsTab
                              className="content-tab__select rounded-lg border-0 bg-transparent text-inherit hover:bg-transparent active:bg-transparent focus-visible:bg-transparent aria-expanded:bg-transparent data-active:bg-transparent data-active:text-inherit"
                              onClickCapture={(event) => {
                                const source = tabDragSource(entry);
                                // A completed drag ends in a click; it must not
                                // also open the tab or change the selection.
                                if (
                                  props.drag.consumeSuppressedClick(source.dragKey) ||
                                  pickTab(event, entry)
                                ) {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }
                              }}
                              onDoubleClick={() => {
                                if (
                                  "threadId" in entry &&
                                  entry.threadId !== null &&
                                  entry.threadId !== undefined
                                ) {
                                  props.onKeepContentTab?.(String(entry.threadId));
                                }
                              }}
                              onPointerCancel={props.drag.onPointerCancel}
                              onPointerDown={(event) => {
                                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                                props.drag.onPointerDown(event, tabDragSource(entry));
                              }}
                              onPointerMove={props.drag.onPointerMove}
                              onPointerUp={props.drag.onPointerUp}
                              value={entry.id}
                              title={tabTooltip(entry, label)}
                            >
                              {tabState === undefined ? (
                                <PaneTabMark entry={entry} provider={provider} />
                              ) : (
                                <StatusMark state={tabState} />
                              )}
                              <span aria-hidden={label !== shown}>{shown}</span>
                              {label !== shown ? <span className="sr-only">{label}</span> : null}
                              {entry.kind === "code-terminal" &&
                              runningPrograms.has(String(entry.id)) ? (
                                <span
                                  aria-label={runningProgramMarkLabel(title)}
                                  className="content-tab__busy"
                                  role="img"
                                />
                              ) : null}
                              {tabState === undefined ? null : (
                                <span className="sr-only">
                                  {spokenState(
                                    tabState,
                                    props.waitingThreadAsks?.get(ownThread ?? ""),
                                  )}
                                </span>
                              )}
                              {selectedTabIds.has(String(entry.id)) ? (
                                <span className="sr-only">, selected</span>
                              ) : null}
                            </OctantTabsTab>
                            <OctantIconButton
                              className="content-tab__close text-muted-foreground"
                              label={`Close ${label}`}
                              onClick={() => props.onCloseContentTab?.(pane.paneId, entry.id)}
                            >
                              <X aria-hidden="true" size={12} />
                            </OctantIconButton>
                          </div>
                        );
                      })}
                      {localViews.map((view) => (
                        <div
                          className="workspace-content-tabs__entry content-tab window-no-drag"
                          key={view.key}
                          role="presentation"
                        >
                          <OctantTabsTab
                            className="content-tab__select border-0 bg-transparent text-inherit hover:bg-transparent active:bg-transparent focus-visible:bg-transparent aria-expanded:bg-transparent data-active:bg-transparent data-active:text-inherit"
                            value={view.key}
                            title={tabLabel(view.title, "image")}
                            aria-label={tabLabel(view.title, "image")}
                          >
                            <Image aria-hidden="true" className="content-tab__glyph" size={16} />
                            <span>{view.title}</span>
                          </OctantTabsTab>
                          <OctantIconButton
                            className="content-tab__close text-muted-foreground"
                            label={`Close ${tabLabel(view.title, "image")}`}
                            onClick={() => {
                              setLocalViews((views) =>
                                views.filter((item) => item.key !== view.key),
                              );
                              setActiveLocalView((key) => (key === view.key ? undefined : key));
                            }}
                          >
                            <X aria-hidden="true" size={12} />
                          </OctantIconButton>
                        </div>
                      ))}
                    </OctantTabsList>
                  </OctantTabs>
                ) : null}
                {showTabs ? projectViews : null}
                {props.threadHeader?.(surface)}
                {active && (showHeader || showTabs) && surface.kind === "thread" ? (
                  <PaneActionsPlaces />
                ) : null}
                {headsProjectPage ? (
                  <span className="workspace-pane__project-tabs" ref={setProjectTabs} />
                ) : null}
                <span aria-hidden="true" className="workspace-pane__window-drag-space" />
                {/* With tabs open, each tab carries its own thread's state. */}
                <PaneState active={active} alone={!inSplit} state={showTabs ? undefined : state} />
                {hasThreadHeader && active ? (
                  <span
                    className="workspace-pane__thread-actions window-no-drag"
                    ref={setThreadActions}
                  />
                ) : null}
                {headsProjectPage ? (
                  <span
                    className="workspace-pane__project-actions window-no-drag"
                    ref={setProjectActions}
                  />
                ) : null}
                {showTools && !showDraftTools ? <PaneDockToolGroup /> : null}
                {showDraftTools ? (
                  <span
                    className="workspace-pane__header-tools window-no-drag"
                    ref={setDraftTools}
                  />
                ) : null}
              </div>
              {/* Alone in the window there is nothing to close into; the × is a
                split's control, for giving one pane's room back to the other. In
                a pane the person is not in it takes the state's place, under the
                pointer or with the keyboard's focus. */}
              {!inSplit ? null : (
                <OctantIconButton
                  className="workspace-pane__close"
                  label={`Close ${title}`}
                  onClick={() => props.onClosePane(pane.paneId)}
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </OctantIconButton>
              )}
            </OctantContextMenuTrigger>
            <PaneMenu
              canSplit={canSplit}
              focused={focused}
              {...(sideBySide === undefined || props.onArrangeSideBySide === undefined
                ? {}
                : {
                    onShowSideBySide: () => {
                      props.onArrangeSideBySide?.(pane.paneId, sideBySide);
                      setSelectedTabIds(new Set());
                    },
                  })}
              onClearFocus={props.onClearFocus}
              onClose={() => props.onClosePane(pane.paneId)}
              onFocus={() => props.onFocus(pane.paneId)}
              onSplit={(orientation) => props.onSplitPane(pane.paneId, orientation, "after")}
              threadItems={props.threadMenuItems?.(surface, active)}
              title={title}
            />
          </OctantContextMenuRoot>
        ) : null}
        <div className="workspace-pane__panel" hidden={activeLocalView !== undefined}>
          <TerminalSlot
            slot={
              // A terminal a local view covers has nowhere to show a caret.
              surface.kind === "code-terminal" && activeLocalView === undefined
                ? paneTerminalSlot(pane.paneId, String(surface.id))
                : undefined
            }
          >
            <DockModuleBoundary resetKey={`${String(pane.paneId)}:${String(surface.id)}`}>
              <DraftHeaderToolsContext.Provider value={showDraftTools ? draftTools : null}>
                <ThreadHeaderActionsContext.Provider
                  value={!hasThreadHeader ? undefined : active ? threadActions : null}
                >
                  <ComposerRestContext.Provider value={rest}>
                    <ProjectPageHeaderContext.Provider value={projectPageHeader}>
                      {props.renderSurface(surface, pane.paneId)}
                    </ProjectPageHeaderContext.Provider>
                  </ComposerRestContext.Provider>
                </ThreadHeaderActionsContext.Provider>
              </DraftHeaderToolsContext.Provider>
            </DockModuleBoundary>
          </TerminalSlot>
        </div>
        {localViews.map((view) => (
          <div
            className="workspace-pane__panel workspace-content-view"
            role="region"
            aria-label={view.title}
            hidden={activeLocalView !== view.key}
            key={view.key}
          >
            {view.content}
          </div>
        ))}
        {props.drag.active === null ? null : (
          <WorkspaceDropOverlay
            destination={props.drag.active.destination}
            targetPaneId={String(pane.paneId)}
          />
        )}
        {showDraftTools || (active && paneTools !== undefined && surface.kind === "thread") ? (
          <div
            className="workspace-pane__environment"
            data-waiting={state?.tone === "held" ? "true" : undefined}
            ref={holdThreadEnvironmentCardHost}
          />
        ) : null}
      </section>
    </WorkspaceContentViewContext.Provider>
  );
}

/**
 * The pane's own actions, on right-click over its header.
 *
 * They used to sit behind a "…" button parked in every pane's header. The
 * header is scarce — a top one is also the window's drag handle — and the button was
 * present on every pane at all times for actions taken rarely. Right-click is
 * where this window already puts a row's own actions, and it keeps focus,
 * split, and close reachable without a keyboard user losing them.
 */
function PaneMenu(props: {
  readonly canSplit: boolean;
  readonly focused: boolean;
  readonly onClearFocus: () => void;
  readonly onClose: () => void;
  readonly onFocus: () => void;
  readonly onSplit: (orientation: "horizontal" | "vertical") => void;
  /** Present when two to four tabs can be laid out side by side. */
  readonly onShowSideBySide?: () => void;
  /** The surface's own thread items; absent or empty adds nothing. */
  readonly threadItems?: React.ReactNode;
  readonly title: string;
}) {
  const focusLabel = props.focused ? "Show all panes" : "Focus this pane";
  return (
    <OctantContextMenuContent>
      <OctantContextMenuGroup>
        <OctantContextMenuLabel>{props.title}</OctantContextMenuLabel>
      </OctantContextMenuGroup>
      <OctantContextMenuItem
        label={focusLabel}
        onClick={() => (props.focused ? props.onClearFocus() : props.onFocus())}
      >
        <OctantMenuIconSlot>
          {props.focused ? (
            <Minimize2 aria-hidden="true" size={16} />
          ) : (
            <Maximize2 aria-hidden="true" size={16} />
          )}
        </OctantMenuIconSlot>
        {focusLabel}
      </OctantContextMenuItem>
      {/* A focused pane is presented alone, so a split made now would land
              where nobody can see it. The same rule the edge-drop follows. */}
      {props.canSplit && !props.focused ? (
        <>
          <OctantContextMenuItem label="Split right" onClick={() => props.onSplit("horizontal")}>
            <OctantMenuIconSlot>
              <ColumnsTwo aria-hidden="true" size={16} />
            </OctantMenuIconSlot>
            Split right
          </OctantContextMenuItem>
          <OctantContextMenuItem label="Split down" onClick={() => props.onSplit("vertical")}>
            <OctantMenuIconSlot>
              <Rows2 aria-hidden="true" size={16} />
            </OctantMenuIconSlot>
            Split down
          </OctantContextMenuItem>
          {props.onShowSideBySide === undefined ? null : (
            <OctantContextMenuItem label="Show side by side" onClick={props.onShowSideBySide}>
              <OctantMenuIconSlot>
                <ColumnsTwo aria-hidden="true" size={16} />
              </OctantMenuIconSlot>
              Show side by side
            </OctantContextMenuItem>
          )}
        </>
      ) : null}
      {props.threadItems === undefined || props.threadItems === null ? null : (
        <>
          <OctantContextMenuSeparator />
          {props.threadItems}
        </>
      )}
      <OctantContextMenuSeparator />
      <OctantContextMenuItem label="Close pane" onClick={props.onClose}>
        <OctantMenuIconSlot>
          <X aria-hidden="true" size={16} />
        </OctantMenuIconSlot>
        Close pane
      </OctantContextMenuItem>
    </OctantContextMenuContent>
  );
}

function canSplitPane(
  layout: WorkspaceLayoutNode,
  paneId: PaneId,
  totalWorkspacePaneCount: number,
  depth = 1,
): boolean {
  if (totalWorkspacePaneCount >= 8) return false;
  if (layout.kind === "pane") return String(layout.paneId) === String(paneId) && depth < 6;
  return (
    canSplitPane(layout.first, paneId, totalWorkspacePaneCount, depth + 1) ||
    canSplitPane(layout.second, paneId, totalWorkspacePaneCount, depth + 1)
  );
}
