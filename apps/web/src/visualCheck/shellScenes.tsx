import type { CodeCheckoutId } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  knownOpenInApplications,
  type SidebarCollapsedPresentation,
} from "@octant/contracts/shell";
import type { ThemeSettings } from "@octant/contracts/theme";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { resolveSidebarRowLayouts } from "@octant/domain";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { HostConnectionNotice } from "../host/HostConnectionNotice";
import { QuitHint } from "../shell/windowNotice";
import { WindowChromeContainer } from "../app/WindowChromeContainer";
import {
  WindowControlsContainer,
  type WindowControlsContainerProps,
} from "../app/WindowControlsContainer";
import { CodeDiffPane } from "../checkout/CodeDiffPane";
import { CodeTerminalPane } from "../checkout/CodeTerminalPane";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import EnvironmentModule from "../dockModules/EnvironmentModule";
import { CheckoutEnvironment } from "../environment/CheckoutEnvironment";
import { InboxView } from "../inbox/InboxView";
import { ActiveWorkDigest } from "../activeWork/ActiveWorkDigest";
import { NavigatorSidePanel } from "../navigator/NavigatorSidePanel";
import { ACTIVE_WORK_COMPUTERS } from "./finishedThreadScenes";
import { ProjectActionButtons } from "../projects/ProjectActionButtons";
import {
  ProjectSidebarSection,
  type ThreadGroupsSidebarBinding,
} from "../projects/ProjectSidebarSection";
import { ThreadSnoozeProvider } from "../projects/ThreadSnooze";
import { ProjectViewsSwitch } from "../projects/ProjectViewsSwitch";
import {
  ServerCodeProjectsContext,
  type ServerCheckoutProjects,
} from "../projects/serverProjectEntries";
import { createFocusedDockTool, FocusedDockToolContext } from "../shell/dockBarControls";
import { BrowserWorkspace } from "../browser/BrowserWorkspace";
import { environmentApart, splitEnvironmentCard } from "../shell/dockEnvironmentCard";
import { isDockToolLaunchable } from "../shell/dockToolAvailability";
import { buildDockToolButtons } from "../shell/dockToolButtonsModel";
import { PaneDockToolsContext, type PaneDockTools } from "../shell/PaneDockTools";
import { RightUtilityDock } from "../shell/RightUtilityDock";
import {
  resolveDockPresentationWidth,
  resolveRightUtilityDockSurface,
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "../shell/rightUtilityDockModel";
import { shownUtilityTabIds } from "../shell/rightUtilityDockSelection";
import { ShellFrame } from "../shell/ShellFrame";
import { ShellSidebar } from "../shell/ShellSidebar";
import type { SidebarThreadSearchModel } from "../shell/SidebarThreadSearch";
import { buildSidebarSearchResults, type ThreadSearchThread } from "../shell/threadSearchViewModel";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { threadRowState } from "../projects/threadRowState";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
} from "../shell/sidebarRowProperties";
import { SETTLED_GROUP_ID, SNOOZED_GROUP_ID, writeSidebarFolds } from "../shell/sidebarFolds";
import { SplitWorkspace } from "../shell/SplitWorkspace";
import { dockTerminalSlot, TerminalSlot } from "../shell/terminalSlot";
import type { DockLiveThread } from "../shell/useDockToolStates";
import { useWorkspaceSurfaceDrag } from "../shell/useWorkspaceTabDrag";
import { describeUtilityTabs } from "../shell/utilityTabs";
import {
  writeShowsArchivedThreads,
  writeThreadArrangement,
  type SidebarThreadArrangement,
} from "../shell/activityViewModel";
import type { ArchivedThreadsSource } from "../projects/ArchivedThreadsGroup";
import {
  ALL_CODE_PROJECTS_VIEW_ID,
  createCodeProjectView,
  readProjectViewState,
  writeProjectViewState,
} from "../checkout/codeProjectViewModel";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import { ThreadActivityPictureInPicture } from "../threadActivity/ThreadActivityPictureInPicture";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import {
  CODE_PROJECT,
  codeProjectClient,
  planUsageClient,
  RAIL_ACCOUNTS,
  STOREFRONT,
  threadRoutinesClient,
  threadUsageClient,
  VISUAL_NOW,
} from "./fixtures";
import {
  SHELL_DOCKS,
  SHELL_HOST_BRIDGE,
  SHELL_INBOX_ITEMS,
  SHELL_INBOX_SOURCES,
  SHELL_LONG_INBOX_ITEMS,
  SHELL_NAVIGATOR,
  SHELL_NAVIGATOR_CONVERSATION,
  SHELL_NAVIGATOR_UNSET,
  SHELL_PROJECT_ACTIONS,
  SHELL_PROJECTS,
  SHELL_SEARCH_HITS,
  SHELL_SEARCH_QUERY,
  SHELL_THREAD,
  SHELL_THREAD_ID,
  SHELL_ARCHIVED_THREADS,
  SHELL_FULL_LIST_GROUPS,
  SHELL_FULL_LIST_THREADS,
  SHELL_THREAD_GROUPS,
  SHELL_RESTING_THREADS,
  SHELL_THREADS,
  SHELL_WINDOW_CONTROLS,
  SHELL_WORKSPACE,
} from "./shellFixtures";
import { BUSY_THREAD, BusyThreadSources } from "./busyThreadFixtures";
import { OPEN_IN_MENU } from "./sceneList";
import { desktopBehindGlass } from "./groundScenes";
import {
  BROWSER_CARD_PAGES,
  BROWSER_TAB,
  browserClient,
  browserPageCardsClient,
  NARROW_TERMINAL_OUTPUT,
  REVIEW_PROJECTION,
  reviewClient,
  SURFACE_IDS,
  TERMINAL_RESULT,
  terminalClient,
} from "./surfaceFixtures";
import { GuidedTour } from "../tour/GuidedTour";
import { closeGuidedTour, openGuidedTour } from "../tour/guidedTourState";
import { boardForThread, PROJECT_PAGE_LAYOUT } from "./projectPageFixtures";
import { ProjectPageScene } from "./projectPageScene";
import { drawn } from "./surfaceScenes";

/**
 * The whole window, drawn once in each state its frame takes: the icon rail
 * and the thread list, the window controls, a thread's pane with its header,
 * and the dock. Every part is the app's own component, put together the way
 * `App.tsx` and its containers do, and what decides a state (which rail
 * stands, whether Environment fits beside a tool, how wide the dock is) is
 * asked of the same functions the app asks, so a scene follows the shell as it
 * changes. What stands in for the host is in `shellFixtures.ts`.
 */

const noop = (): void => undefined;

interface ShellWindow {
  readonly id: string;
  /** The Icon rail setting: Always, When hidden, or Never. */
  readonly iconRail: SidebarCollapsedPresentation;
  readonly sidebarHidden: boolean;
  /**
   * The Mac desktop app, whose window buttons stand over the page. Otherwise
   * the browser client, which has no window buttons, no name of its own in the
   * window, and no applications on the Mac to open a checkout in.
   */
  readonly desktop: boolean;
  /** What is open beside the thread. */
  readonly dock: keyof typeof SHELL_DOCKS;
  /** The open Project has an action of its own ("Dev") in the thread's header. */
  readonly projectAction: boolean;
  /** The Inbox is open over the workspace instead of the thread. */
  readonly reader?: boolean;
  /** That Inbox holds more than the window does, so it can be scrolled (`scrollTo` in the scene list). */
  readonly longInbox?: boolean;
  /** Settings is open in the thread's place, beside the sidebar. */
  readonly settings?: boolean;
  /** Navigator is open in its own panel beside the stage. */
  /** Navigator on the stage: its conversation, or its start before a model is chosen. */
  readonly navigator?: "conversation" | "start";
  /** The Mac window has its Glass on, at the level it has by default. */
  readonly glass?: boolean;
  /** The sidebar's search holds text, and its results stand in for the list. */
  readonly search?: boolean;
  /** The side panel is hidden from the thread's header, its tabs kept. */
  readonly panelHidden?: boolean;
  /** The thread's side panel toggle asked for the panel beside Environment's card alone. */
  readonly panelAsked?: boolean;
  /**
   * Environment is pinned to the thread: a column flush against the pane, on
   * the pane's line, instead of a card standing clear of it.
   */
  readonly environmentPinned?: boolean;
  /** The thread's checkout is on a server, so Environment names that and offers Git there. */
  readonly serverThread?: boolean;
  /** The thread has worked for weeks: Environment with everything it can hold. */
  readonly busyThread?: boolean;
  /** The pane shows the open Project's own page instead of the thread. */
  readonly projectPage?: boolean;
  /**
   * The thread's Browser holds three live pages the side panel is not showing,
   * so each has its picture-in-picture card.
   */
  readonly browserCards?: boolean;
  /**
   * The other Project lives on a server, so its row names that computer on
   * its third line; with `headings` the Status list is grouped under its
   * headings, as the Sidebar setting does. `full` is a day's work: groups, a
   * pin, an ask, six running threads and long shelves.
   */
  readonly sidebarRows?: "flat" | "headings" | "full";
  /** The list stands as Projects, under two saved Project views, or as the person's Groups. */
  readonly arrangement?: "projects" | "folders";
  /** The archived threads are shown too, last at the sidebar's foot. */
  readonly archivedThreads?: true;
  /** Snoozed and Settled hold a few threads each and stand open at the sidebar's foot. */
  readonly restingThreads?: true;
  /**
   * What the window says over itself: a lost connection and downloaded update, or
   * the centred ⌘Q hint. Both are the app's own components, drawn as `App.tsx`
   * draws them, with nothing left to fire a timer.
   */
  readonly notices?: "stack" | "quit";
  /** The thread holds a few words, so nothing in it fills the column. */
  readonly briefThread?: boolean;
  /** The guided tour stands over the window, at this one of its cards. */
  readonly tour?: 1 | 2 | 3;
}

/*
 * What each window opens beside its thread. With the sidebar open, Environment
 * and a tool together leave the tool 280px at 1280 wide and 404px at 1600
 * (measured 2026-12-03). So the one window that opens all three is drawn at
 * 1600 wide (`full` in the scene list), as the design draws it, for a Project
 * with no action; each of the others opens what its width has room for (the
 * tool where the sidebar is hidden, Environment alone otherwise) and keeps the
 * action. Every window's thread header ends with its own controls:
 * Environment, the side panel's toggle and the bottom panel's.
 */
const WINDOWS: ReadonlyArray<ShellWindow> = [
  {
    id: "shell-open",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "both",
    projectAction: false,
  },
  {
    id: "shell-tour-start",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "none",
    panelHidden: true,
    projectAction: false,
    tour: 1,
  },
  {
    id: "shell-tour-threads",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "none",
    panelHidden: true,
    projectAction: false,
    tour: 2,
  },
  {
    id: "shell-tour-tools",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "none",
    panelHidden: true,
    projectAction: false,
    tour: 3,
  },
  {
    id: "shell-collapsed",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "tool",
    projectAction: true,
  },
  {
    id: "shell-collapsed-plain",
    iconRail: "always",
    sidebarHidden: true,
    desktop: false,
    dock: "environment",
    projectAction: true,
  },
  {
    id: "shell-hidden-no-rail",
    iconRail: "hidden",
    sidebarHidden: true,
    desktop: true,
    dock: "tool",
    projectAction: true,
  },
  {
    id: "shell-open-no-rail",
    iconRail: "hidden",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: true,
  },
  {
    id: "shell-reader",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "both",
    projectAction: true,
    reader: true,
  },
  {
    // Settings beside the threads: its page list on the page's ground, the page
    // after it, no thread's row selected and the account face marked.
    id: "shell-settings",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "both",
    projectAction: true,
    settings: true,
  },
  {
    // Navigator opened as a primary workspace thread, with Home leading the rail
    // and Navigator anchored in the lower rail above the usage rings.
    id: "shell-navigator",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    navigator: "conversation",
  },
  {
    // Navigator's start: the work that needs the person, is working and has
    // finished as the page's parts, and the model chooser at the foot, where
    // its composer stands afterwards.
    id: "shell-navigator-start",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    navigator: "start",
  },
  {
    // The sidebar's search with results: the open thread with two lines and
    // one more, a working thread, a Canvas in the other Project, and an
    // archived thread under its heading. The scene list rests the pointer on
    // the second row, so the row the keyboard is on stands apart from the open
    // one.
    id: "shell-search",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: true,
    search: true,
  },
  {
    // A page scrolled under its header, which stands over the scroller and
    // paints nothing: the rows are cut where it ends. Under Glass with the
    // sidebar hidden, where a fill to hide them was a dark bar under the
    // window's controls.
    id: "shell-reader-scrolled",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "both",
    projectAction: true,
    reader: true,
    longInbox: true,
    glass: true,
  },
  {
    // The side panel with several tools open: every tool a tab in one bar,
    // the one in front shown, and the + at the bar's end.
    id: "shell-panel-tabs",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "tabs",
    projectAction: false,
  },
  {
    // The + menu open over the panel: the tools in their groups, each of the
    // tools reached for most with its letter.
    id: "shell-panel-menu",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "tabs",
    projectAction: false,
  },
  {
    // The panel split in two, one tab on each side. At 1600 wide each side
    // keeps its floor beside the thread.
    id: "shell-panel-split",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "split",
    projectAction: false,
  },
  {
    // The side panel hidden from the thread's header: the thread has the
    // window, the toggle reads "Show side panel", and the tabs wait unseen.
    id: "shell-panel-hidden",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "tabs",
    projectAction: false,
    panelHidden: true,
  },
  {
    // The same hidden panel over a Browser of three pages: the thread's own
    // card with the other two behind it, at the thread's foot in the margin
    // beside it.
    id: "shell-browser-cards",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "tabs",
    projectAction: false,
    panelHidden: true,
    browserCards: true,
  },
  {
    // Environment pinned as the thread's column takes those cards at its
    // foot, flat on its surface.
    id: "shell-browser-cards-docked",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    browserCards: true,
    environmentPinned: true,
  },
  {
    // The Project's own page in the pane a thread takes: its header names the
    // Project where a thread's does, with the switch between the Project's
    // views in the title's place, and the page starts under it.
    id: "shell-project-page",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    projectPage: true,
  },
  {
    // The default three-line rows in the one list: a pinned thread under its
    // heading, then, 16px further down and with no heading, the row that
    // waits on the person first and the rest by activity, a row with its pull
    // requests, a row on another computer, and the working row in the foot.
    id: "shell-sidebar-rows",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    sidebarRows: "flat",
  },
  {
    // The same list with Settings › Sidebar › Headings in the thread list on,
    // and the card that follows an update at its foot.
    id: "shell-sidebar-headings",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    sidebarRows: "headings",
  },
  {
    // The list the sidebar opens on, with all it can hold: groups on their
    // tree lines, a pinned thread and an ask under them, and Working, Snoozed
    // and Settled at the foot.
    id: "shell-sidebar-full",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    sidebarRows: "full",
  },
  {
    // Projects with two saved Project views beside All Projects.
    id: "shell-project-tree",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    arrangement: "projects",
  },
  {
    // Groups: a pinned thread, two groups, one of them just made by dropping
    // a thread on another and waiting for its name, and the threads in none.
    id: "shell-sidebar-groups",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    arrangement: "folders",
  },
  {
    // The list with archived threads shown at its foot, and its menu open.
    id: "shell-sidebar-archived",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    sidebarRows: "headings",
    archivedThreads: true,
  },
  {
    // Snoozed, Settled and Archived open at the list's foot, one line a thread.
    id: "shell-sidebar-resting",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    sidebarRows: "flat",
    archivedThreads: true,
    restingThreads: true,
  },
  {
    // The thread beside a Browser in the side panel: Environment floats over
    // the thread, which keeps its width, and ends above what stands at the
    // thread's foot. The panel's leading line runs the window's whole height.
    id: "shell-environment-browser",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "browser",
    projectAction: false,
  },
  {
    // The same with a thread of a few words. Code lines as wide as the column
    // held the thread open where the card had taken half of the pane's grid.
    id: "shell-environment-browser-brief",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "browser",
    projectAction: false,
    briefThread: true,
  },
  {
    // With no tool beside it and the sidebar away, the margin beside the
    // conversation holds the card: the conversation stays centred in its pane.
    id: "shell-environment-margin",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    briefThread: true,
  },
  {
    // A thread on a server: this computer reads nothing of its checkout.
    id: "shell-environment-server",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    briefThread: true,
    serverThread: true,
  },
  {
    // Environment's card beside the thread, unpinned, with those cards at the
    // foot of its column: its width, its corner and its trailing edge.
    id: "shell-environment-browser-cards",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    browserCards: true,
  },
  {
    // Only Environment's card is open and the thread's toggle asked for the
    // side panel: the panel stands beside the card with its bar and its +,
    // over the overview, and the toggle reads "Hide side panel".
    id: "shell-panel-asked",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    panelAsked: true,
  },
  {
    // The side panel with no tool open: the common tools and the ones with
    // something going on as tiles, the thread's pull request, and the rest
    // behind More tools.
    id: "shell-panel-empty",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "none",
    projectAction: false,
    panelAsked: true,
  },
  {
    id: "shell-panel-empty-more",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "none",
    projectAction: false,
    panelAsked: true,
  },
  {
    // The same window as `shell-open-no-rail` with Environment pinned: the
    // column runs the pane's height against the thread, its leading line and
    // the line under its header both the pane's, where the unpinned card
    // stands clear of the pane's top, trailing edge and foot.
    id: "shell-environment-pinned",
    iconRail: "hidden",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: true,
    environmentPinned: true,
  },
  {
    // Environment with everything it can hold: two pull requests on their way
    // in and 42 that are not, issues, changes, five servers, and agents at
    // work, waiting and done. Taller than the window, so the list scrolls
    // under the card's own head.
    id: "shell-environment-full",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    briefThread: true,
    busyThread: true,
  },
  {
    // The same pinned, as the column beside the thread.
    id: "shell-environment-full-pinned",
    iconRail: "always",
    sidebarHidden: true,
    desktop: true,
    dock: "environment",
    projectAction: false,
    briefThread: true,
    busyThread: true,
    environmentPinned: true,
  },
  {
    // An outage takes precedence over an update, with Environment open.
    id: "shell-notices-stack",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    notices: "stack",
  },
  {
    // The ⌘Q hint at the window's centre, over the same window.
    id: "shell-notices-quit",
    iconRail: "always",
    sidebarHidden: false,
    desktop: true,
    dock: "environment",
    projectAction: false,
    notices: "quit",
  },
];

// One client each for the life of the page: a new one on every render would
// read its fixture again.
const CLIENTS = {
  automations: threadRoutinesClient(),
  browser: browserClient(),
  browserCards: browserPageCardsClient(SHELL_THREAD_ID),
  planUsage: planUsageClient(),
  project: codeProjectClient(),
  review: reviewClient(),
  terminal: terminalClient(NARROW_TERMINAL_OUTPUT),
  usage: threadUsageClient(),
};

const STORED_SETTINGS = {
  ...defaultShellSettings(),
  userProfile: { ...defaultShellSettings().userProfile, displayName: "Ada Lovelace" },
  sidebarPinnedProjects: [CODE_PROJECT.id],
  sidebarDestinations: {
    order: [],
    visibility: [
      { id: "todos", visibility: "shown" },
      { id: "board", visibility: "shown" },
    ] as const,
  },
};

const DESTINATIONS = {
  "new-thread": noop,
  inbox: noop,
  todos: noop,
  agents: noop,
  automations: noop,
  "artifact-library": noop,
  projects: noop,
  plugins: noop,
  "thread-board": noop,
  "pull-requests": noop,
};

const CHROME_ACTIONS: WindowControlsContainerProps["actions"] = {
  openThreadSearch: noop,
  recoverZen: async () => undefined,
  startNewThread: noop,
};
const SEARCH_NOW = Date.parse(VISUAL_NOW);
const SEARCH_THREADS: ReadonlyArray<ThreadSearchThread> = SHELL_THREADS.map((thread) => ({
  mode: THREAD_ROUTE.checkout,
  threadId: thread.threadId,
  title: thread.title,
  projectId: thread.projectId,
  lifecycle: "active",
  updatedAt: thread.updatedAt,
}));
const SEARCH_PROJECTS = SHELL_PROJECTS.map((project) => ({
  id: String(project.id),
  name: project.name,
}));

/** The sidebar's search as `SidebarContainer` fills it, holding `query`. */
function shellSearch(query: string): SidebarThreadSearchModel {
  return {
    query,
    onQueryChange: noop,
    results: buildSidebarSearchResults({
      query,
      threads: SEARCH_THREADS,
      projects: SEARCH_PROJECTS,
      contentHits: query === "" ? [] : SHELL_SEARCH_HITS,
      unfiledLabel: "No Project",
    }),
    contentStatus: query === "" ? "idle" : "ready",
    openThreadKey: `${THREAD_ROUTE.checkout}:${SHELL_THREAD_ID}`,
    onOpen: noop,
    onShowAll: noop,
    now: SEARCH_NOW,
    stateOf: (row) => {
      const thread: ThreadNavigationItem | undefined = SHELL_THREADS.find(
        (each) => each.threadId === row.threadId,
      );
      if (thread === undefined) return undefined;
      return threadRowState({
        activity: thread.activity ?? "idle",
        unread: thread.unread === true,
        woke: false,
        startedAt: thread.turnStartedAt,
        awaitingKind: thread.awaitingKind,
        updatedAt: thread.updatedAt,
        now: SEARCH_NOW,
      }).state;
    },
  };
}

const PROJECT_NAMES = new Map(SHELL_PROJECTS.map((each) => [String(each.id), each.name] as const));

/** Whether the dock could show a tool for the open thread with a checkout. */
const resolveTool = (surface: unknown) =>
  resolveRightUtilityDockSurface({
    activeMode: THREAD_ROUTE.checkout,
    activeThreadId: SHELL_THREAD_ID,
    connectionState: "connected",
    presentationAvailability: "available",
    savedSurface: surface,
  });

/** Tools for a thread with a checkout and no plan, delivery or document of its own. */
const THREAD_TOOLS = RIGHT_UTILITY_DOCK_SURFACES.filter(
  (surface) =>
    resolveTool(surface.id).kind === "surface" &&
    isDockToolLaunchable(surface.id, {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasWrittenDocument: false,
      hasAppleSimulator: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: true,
    }),
).map((surface) => ({ id: surface.id, label: surface.label }));

/** The thread list as `SidebarContainer` fills it for Code. */
/** The storefront Project as one bound to a folder on a server. */
const SHELL_SERVER_PROJECTS: ServerCheckoutProjects = {
  catalog: "ready",
  projects: [
    {
      projectId: STOREFRONT.id,
      name: "Storefront",
      location: "studio-linux:~/storefront",
      serverName: "studio-linux",
    },
  ],
  folderProjects: [],
  refresh: noop,
};

const THREAD_CHECKOUT = "10000000-0000-4000-8000-0000000000c1" as CodeCheckoutId;

/** The open thread's own Project as it is listed when its folder is on a server. */
const THREAD_SERVER_PROJECT: ServerCheckoutProjects = {
  ...SHELL_SERVER_PROJECTS,
  projects: [
    {
      projectId: CODE_PROJECT.id,
      name: CODE_PROJECT.name,
      location: "studio-linux:/home/build/octant",
      serverName: "studio-linux",
      folder: "/home/build/octant",
      codeBinding: {
        bindingRevisionId: "30000000-0000-4000-8000-0000000000c1" as never,
        checkoutId: THREAD_CHECKOUT,
        repositoryId: "local/octant" as never,
      },
    },
  ],
};

/** The list with one thread pinned, so the list shows where its pins stand. */
const PINNED_SHELL_THREADS = SHELL_THREADS.map((thread) =>
  thread.threadId === "sidebar-idle-1" ? { ...thread, pinned: true } : thread,
);

/** The arrangement and views the list reads as it mounts, kept on the device. */
function useStoredList(arrangement: SidebarThreadArrangement, archived: boolean, resting: boolean) {
  useState(() => {
    writeThreadArrangement(arrangement, undefined, globalThis, THREAD_ROUTE.checkout);
    writeShowsArchivedThreads(archived);
    // Both start folded, so the ones that stand the other way are open.
    writeSidebarFolds(
      THREAD_ROUTE.checkout,
      arrangement,
      new Set(resting ? [SNOOZED_GROUP_ID, SETTLED_GROUP_ID] : []),
    );
    const views = [
      { id: "client-work", name: "Client work", icon: "briefcase", color: "orange" },
      { id: "launch", name: "Launch", icon: "rocket", color: "teal" },
    ] as const;
    const none: ReturnType<typeof readProjectViewState> = {
      ...readProjectViewState(THREAD_ROUTE.checkout),
      views: [],
      activeViewId: ALL_CODE_PROJECTS_VIEW_ID,
    };
    writeProjectViewState(
      THREAD_ROUTE.checkout,
      arrangement === "projects"
        ? {
            ...views.reduce<typeof none>(
              (state, view) =>
                createCodeProjectView(state, { ...view, projectIds: [String(STOREFRONT.id)] }),
              none,
            ),
            activeViewId: ALL_CODE_PROJECTS_VIEW_ID,
          }
        : none,
    );
    return arrangement;
  });
}

/** What the window's own rows offer, so a pointed-at row draws its actions. */
const ROW_ACTIONS = {
  onArchiveThread: noop,
  onCompleteThread: noop,
  onPinThread: noop,
  onReopenThread: noop,
  onSnoozeThread: noop,
  onWakeThread: noop,
} as const;

/** The same threads as a group holds them, by their kind. */
const GROUPED_SHELL_THREADS = PINNED_SHELL_THREADS.map((thread) => ({
  ...thread,
  mode: THREAD_ROUTE.checkout,
}));

const SHELL_GROUPS: ThreadGroupsSidebarBinding = {
  controller: SHELL_THREAD_GROUPS,
  agentProposalsEnabled: true,
  onAskAgentToOrganize: noop,
  onTurnOn: noop,
  onNewGroup: noop,
};

const FULL_LIST_GROUPS: ThreadGroupsSidebarBinding = {
  ...SHELL_GROUPS,
  controller: SHELL_FULL_LIST_GROUPS,
};

const ARCHIVED_THREADS: ArchivedThreadsSource = {
  folderlessThreadClient: { archivedThreads: async () => SHELL_ARCHIVED_THREADS },
  onOpenThread: noop,
  onRestoreThread: noop,
};

function ThreadList(props: {
  readonly archived?: boolean;
  readonly resting?: boolean;
  readonly reader: boolean;
  readonly headings?: boolean;
  readonly pinned?: boolean;
  readonly full?: boolean;
  readonly arrangement?: SidebarThreadArrangement | undefined;
}) {
  const { arrangement = "status" } = props;
  // Groups hold threads of every kind, so there a thread is known by both.
  const openThread =
    arrangement === "folders" || props.full === true
      ? `${THREAD_ROUTE.checkout}:${SHELL_THREAD_ID}`
      : SHELL_THREAD_ID;
  useStoredList(arrangement, props.archived === true, props.resting === true);
  return (
    <ThreadSnoozeProvider>
      <SidebarRowLayoutContext.Provider value={resolveSidebarRowLayouts(STORED_SETTINGS).projects}>
        <SidebarRowPropertiesContext.Provider value={STORED_SETTINGS.sidebarRowProperties.projects}>
          <ProjectSidebarSection
            activeProjectId={CODE_PROJECT.id}
            // A reader page takes the selection from the thread's row.
            {...(props.reader ? {} : { activeThreadId: openThread })}
            activityMode={THREAD_ROUTE.checkout}
            archivedProjects={[]}
            availabilityByProject={new Map()}
            now={new Date(VISUAL_NOW)}
            onAddProject={noop}
            onArchive={noop}
            onMove={noop}
            onNewThreadInProject={noop}
            onProjectOpen={noop}
            onReorder={noop}
            onRestore={noop}
            onSelectThread={noop}
            openThreadIds={[openThread]}
            archivedThreads={ARCHIVED_THREADS}
            onOpenArchive={noop}
            {...(props.full === true
              ? { ownGroups: FULL_LIST_GROUPS }
              : arrangement === "folders"
                ? { ownGroups: SHELL_GROUPS }
                : {})}
            projects={SHELL_PROJECTS}
            projectViewsEnabled
            projectViewsMode={THREAD_ROUTE.checkout}
            projectViewSwitcherPresentation={STORED_SETTINGS.projectViewSwitcherPresentation}
            rowProperties={STORED_SETTINGS.sidebarRowProperties}
            showThreadProviderIcons={STORED_SETTINGS.showThreadProviderIcons}
            statusHeadings={props.headings === true}
            threadActions={ROW_ACTIONS}
            threads={
              props.full === true
                ? SHELL_FULL_LIST_THREADS
                : props.resting === true
                  ? [
                      ...PINNED_SHELL_THREADS.filter((thread) => !("shelf" in thread)),
                      ...SHELL_RESTING_THREADS,
                    ]
                  : arrangement === "folders"
                    ? GROUPED_SHELL_THREADS
                    : props.pinned === true
                      ? PINNED_SHELL_THREADS
                      : SHELL_THREADS
            }
            unfiledLabel="No Project"
          />
        </SidebarRowPropertiesContext.Provider>
      </SidebarRowLayoutContext.Provider>
    </ThreadSnoozeProvider>
  );
}

/**
 * The thread's shell, which a browser draws as the desktop app does. The
 * Browser is not drawn here: its page is a native view the desktop lays over
 * the window, so its tile would be an empty frame.
 */
function TerminalTool() {
  return (
    <TerminalSlot slot={dockTerminalSlot("terminal")}>
      <CodeTerminalPane
        client={CLIENTS.terminal}
        createOperationId={() => SURFACE_IDS.operation}
        executionPolicy="full-access"
        onAddSelectionToThread={noop}
        onOpenAnotherTerminal={noop}
        result={TERMINAL_RESULT}
        scope={{ checkoutId: SURFACE_IDS.checkout, threadId: SURFACE_IDS.thread }}
      />
    </TerminalSlot>
  );
}

/** What is going on in the thread, for the side panel with no tool open. */
const LIVE_THREAD: DockLiveThread = {
  threadId: SHELL_THREAD_ID,
  row: {
    projectId: String(CODE_PROJECT.id),
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    updatedAt: "2026-08-18T08:58:00.000Z",
    runningTerminalCount: 1,
    runningSubagentCount: 2,
    pullRequests: {
      items: [
        {
          identity: {
            projectId: CODE_PROJECT.id,
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 214,
          },
          title: "Keep focus in the composer after a send",
          state: "open",
          checks: "passing",
          review: "none",
          mergeability: "mergeable",
          freshness: "fresh",
          readyToMerge: false,
        },
      ],
      hiddenCount: 0,
    },
  },
  loadBoard: async () => boardForThread(SHELL_THREAD_ID),
  changeRevision: 1,
  onOpenPullRequest: noop,
};

const LIVE_TASKS: ThreadTaskProgress = {
  running: true,
  tasks: [
    { id: "1", state: "completed", summary: "Find what remounts the editor" },
    { id: "2", state: "running", summary: "Key the editor by the thread" },
    { id: "3", state: "pending", summary: "Test focus after a send" },
  ],
};

/**
 * Environment's pin is one choice for the window, kept on the device: written
 * before the card reads it, so each picture shows the state it names.
 */
function useEnvironmentPin(pinned: boolean) {
  useState(() => {
    try {
      globalThis.localStorage.setItem("octant:environment-pinned", pinned ? "true" : "false");
    } catch {
      // A page with storage blocked draws the card unpinned.
    }
    return pinned;
  });
}

/** The account the scene's thread runs on, whose plan Environment shows. */
const PLAN_ACCOUNT = RAIL_ACCOUNTS[0]?.id;

/** The guided tour, stepped to one of its cards as the person steps it. */
function TourAt(props: { readonly card: 1 | 2 | 3 }) {
  useEffect(() => {
    openGuidedTour();
    let left = props.card - 1;
    const step = setInterval(() => {
      const next = document.querySelector<HTMLButtonElement>(
        ".guided-tour__card[style*='left'] .guided-tour__bar button:last-child",
      );
      if (next === null) return;
      if (left === 0) {
        clearInterval(step);
        return;
      }
      left -= 1;
      next.click();
    }, 50);
    return () => {
      clearInterval(step);
      closeGuidedTour();
    };
  }, [props.card]);
  return <GuidedTour blocked={false} firstRunStatus={undefined} />;
}

function ShellWindowScene(props: {
  readonly window: ShellWindow;
  readonly theme: ThemeSettings;
  readonly thread: ReactNode;
  readonly settingsPage: ReactNode;
}) {
  const { desktop, iconRail, sidebarHidden } = props.window;
  useEnvironmentPin(props.window.environmentPinned === true);
  const emptyPanel = props.window.dock === "none";
  usePublishThreadTaskList(SHELL_THREAD_ID, emptyPanel ? LIVE_TASKS : undefined);
  const reader = props.window.reader === true;
  const settingsOpen = props.window.settings === true;
  const projectPage = props.window.projectPage === true;
  const inboxItems = props.window.longInbox === true ? SHELL_LONG_INBOX_ITEMS : SHELL_INBOX_ITEMS;
  const navigator = props.window.navigator !== undefined;
  const material = props.window.glass === true ? "translucent" : "opaque";
  const settings = { ...STORED_SETTINGS, sidebarCollapsedPresentation: iconRail };
  const sidebarRail = sidebarHidden && iconRail !== "hidden";
  const sidebarRailBeside = !sidebarHidden && iconRail === "always";
  const bridge = desktop ? { hostBridge: SHELL_HOST_BRIDGE } : {};

  // Environment is a card over the stage, so it never gives way to a tool.
  const dock = environmentApart(SHELL_DOCKS[props.window.dock]);
  const split = splitEnvironmentCard(dock);
  const environmentOpen = split.environmentTabId !== undefined;
  const toolsShown = split.toolTabIds.length > 0;
  const tabs = describeUtilityTabs(dock.tabs);
  // A reader page or Navigator's workspace view replaces the active thread, so
  // it hides that thread's dock tools.
  const dockOnScreen =
    !reader && !settingsOpen && !navigator && !projectPage && props.window.panelHidden !== true;
  // The panel takes its column when a tool is open or its toggle asked for it
  // beside the card alone, as `dockColumnOpen` decides in the app. On tools
  // alone, the asked panel was drawn as a strip that held only its +.
  const panelShown = dockOnScreen && (toolsShown || props.window.panelAsked === true);
  const dockWidth = resolveDockPresentationWidth({
    storedWidth: settings.contextSidebarWidth,
    widthChosen: false,
    tabSurfaces: dock.tabs.map((tab) => tab.surface),
  });
  const paneTools: PaneDockTools = {
    model: buildDockToolButtons({
      surfaces: THREAD_TOOLS,
      tabs: dock.tabs,
      shownTabIds: [
        ...new Set([
          ...shownUtilityTabIds(dock),
          ...dock.tabs.filter((tab) => tab.surface === "environment").map((tab) => tab.id),
        ]),
      ],
      activeTabId: dock.active,
      dockOpen: true,
      dockPresentedOpen: dockOnScreen,
      bottomHeld: [],
      bottomPresentedOpen: false,
      environmentSection: true,
    }),
    sidePanelShown: panelShown,
    bottomPanelShown: false,
    onMenuAction: noop,
    onPress: noop,
    onTogglePanel: noop,
  };
  const focusedDockTool = useMemo(() => createFocusedDockTool(), []);
  const drag = useWorkspaceSurfaceDrag({ onDrop: noop });
  const onServer = props.window.serverThread === true;
  const checkoutEnvironment = (
    <CheckoutEnvironment
      {...bridge}
      active
      automationClient={CLIENTS.automations}
      environmentOpen={dockOnScreen && environmentOpen}
      onCreatePullRequest={noop}
      onExecute={async () => undefined}
      onOpenRoutine={noop}
      onOpenUsageDashboard={noop}
      openInApplications={knownOpenInApplications(settings.openInApplications)}
      {...(onServer
        ? {
            checkoutKind: "remote-root" as const,
            serverThread: { projectId: CODE_PROJECT.id, checkoutId: THREAD_CHECKOUT },
          }
        : { project: CODE_PROJECT })}
      projectClient={CLIENTS.project}
      onOpenChanges={noop}
      onOpenGit={noop}
      tab={SHELL_THREAD}
      threadMove={{ hostName: "Studio", isThisComputer: true }}
      usageDashboardClient={CLIENTS.usage}
      {...(props.window.busyThread === true ? BUSY_THREAD : {})}
      {...(PLAN_ACCOUNT === undefined ? {} : { workerProviderInstanceId: PLAN_ACCOUNT })}
    >
      {props.thread}
    </CheckoutEnvironment>
  );
  const environment = onServer ? (
    <ServerCodeProjectsContext.Provider value={THREAD_SERVER_PROJECT}>
      {checkoutEnvironment}
    </ServerCodeProjectsContext.Provider>
  ) : props.window.busyThread === true ? (
    <BusyThreadSources>{checkoutEnvironment}</BusyThreadSources>
  ) : (
    checkoutEnvironment
  );

  // Review draws its own changes, so a split shows two different tools side
  // by side; drawn as the Terminal, the split read as one shell shown twice.
  const tool = (surface: RightUtilityDockSurfaceId): ReactNode =>
    surface === "environment" ? (
      <EnvironmentModule />
    ) : surface === "browser" ? (
      <BrowserWorkspace client={CLIENTS.browser} tab={BROWSER_TAB} />
    ) : surface === "review" ? (
      <CodeDiffPane
        client={CLIENTS.review}
        diff={REVIEW_PROJECTION}
        executionPolicy="full-access"
        onOpenFile={noop}
      />
    ) : (
      <TerminalTool />
    );

  return (
    <PlanUsageProvider client={CLIENTS.planUsage} instances={RAIL_ACCOUNTS}>
      <PaneDockToolsContext.Provider value={paneTools}>
        <ShellFrame
          chrome={<WindowChromeContainer activeSurface={SHELL_THREAD.title} material={material} />}
          windowControls={
            <WindowControlsContainer
              actions={CHROME_ACTIONS}
              needsYou={sidebarHidden && !sidebarRail}
              presentedSidebarCollapsed={sidebarHidden}
              setSidebarCollapsed={noop}
              sidePanelOpen={panelShown}
              windowHistory={SHELL_WINDOW_CONTROLS.history}
              zenRecoveryNeeded={false}
            />
          }
          contextSidebarWidth={dockWidth}
          material={material}
          onCommitSidebarWidth={noop}
          onPreviewSidebarWidth={noop}
          onSidebarCollapsedChange={noop}
          sidebar={
            <ShellSidebar
              accountCurrent={settingsOpen}
              {...(reader ? { activeDestination: "inbox" as const } : {})}
              {...(projectPage ? { activeDestination: "projects" as const } : {})}
              navigation={{ actions: DESTINATIONS }}
              home={{ onOpen: noop, active: false }}
              inboxCount={inboxItems.length}
              navigatorAvailable
              navigatorRail={{
                open: navigator,
                activity: { asks: 0, replying: false, failed: false, unread: false },
                onToggle: noop,
              }}
              onAddFolder={noop}
              onOpenArchive={noop}
              onOpenNavigator={noop}
              onOpenSettings={noop}
              projectSection={
                props.window.sidebarRows === undefined ? (
                  <ThreadList
                    arrangement={props.window.arrangement}
                    reader={reader || settingsOpen || projectPage}
                  />
                ) : (
                  <ServerCodeProjectsContext.Provider value={SHELL_SERVER_PROJECTS}>
                    <ThreadList
                      archived={props.window.archivedThreads === true}
                      resting={props.window.restingThreads === true}
                      full={props.window.sidebarRows === "full"}
                      headings={props.window.sidebarRows === "headings"}
                      pinned={props.window.sidebarRows === "flat"}
                      reader={false}
                    />
                  </ServerCodeProjectsContext.Provider>
                )
              }
              {...(sidebarRail || sidebarRailBeside
                ? {
                    railPins: {
                      projects: [
                        {
                          id: String(CODE_PROJECT.id),
                          name: CODE_PROJECT.name,
                          active: true,
                          onOpen: noop,
                        },
                      ],
                      onUnpin: noop,
                    },
                  }
                : {})}
              {...(sidebarRail
                ? {
                    rail: {
                      projects: SHELL_PROJECTS.map((project) => ({
                        id: String(project.id),
                        name: project.name,
                        active: project.id === CODE_PROJECT.id,
                        onOpen: noop,
                      })),
                    },
                  }
                : {})}
              railBeside={sidebarRailBeside}
              settings={settings}
              settingsBeside={settingsOpen}
              {...(props.window.sidebarRows === "headings"
                ? {
                    whatsNew: {
                      content: { headline: "A calmer Octant", changes: 5 },
                      onDismiss: noop,
                      onOpenNotes: noop,
                    },
                  }
                : {})}
              threadSearch={shellSearch(props.window.search === true ? SHELL_SEARCH_QUERY : "")}
              todosCount={2}
            />
          }
          sidebarCollapsed={sidebarHidden}
          sidebarRail={sidebarRail}
          sidebarRailBeside={sidebarRailBeside}
          sidebarResizable
          sidebarVibrancyMode={props.theme.sidebarBackground.vibrancyMode}
          sidebarWidth={settings.sidebarWidth}
          // The frame opens a theme root of its own. Without these it fell back
          // to the default theme, and a light window held a dark terminal.
          theme={props.theme}
          typography={props.theme.typography}
          wideContextOpen={panelShown}
          workspace={
            <>
              {props.window.notices === "stack" ? (
                <HostConnectionNotice lost onRetry={noop} onViewUpdate={noop} recoveries={0} />
              ) : null}
              {settingsOpen ? <div className="settings-layer">{props.settingsPage}</div> : null}
              <div className="primary-workspace-layer" hidden={settingsOpen}>
                {navigator ? (
                  <NavigatorSidePanel
                    controller={
                      props.window.navigator === "start" ? SHELL_NAVIGATOR_UNSET : SHELL_NAVIGATOR
                    }
                    conversation={SHELL_NAVIGATOR_CONVERSATION}
                    onChooseModel={noop}
                    onClose={noop}
                    onOpenSettings={noop}
                    open
                    presentation="workspace"
                  >
                    {props.window.navigator === "start" ? (
                      <ActiveWorkDigest
                        canOpen={() => true}
                        hosts={ACTIVE_WORK_COMPUTERS}
                        onOpen={noop}
                        onShowAll={noop}
                        whole
                      />
                    ) : null}
                  </NavigatorSidePanel>
                ) : null}
                {reader ? (
                  <div className="inbox-layer">
                    <InboxView
                      {...SHELL_INBOX_SOURCES}
                      attentionItems={inboxItems}
                      onOpenThread={noop}
                      onStartThread={noop}
                    />
                  </div>
                ) : null}
                {/* The thread stays mounted behind a reader page or Navigator, as the app keeps it. */}
                <main className="workspace" hidden={reader || navigator}>
                  <SplitWorkspace
                    activePaneId={SHELL_WORKSPACE.activePaneIds.code}
                    contextLabel={CODE_PROJECT.name}
                    contextProjectId={String(CODE_PROJECT.id)}
                    drag={drag}
                    layout={projectPage ? PROJECT_PAGE_LAYOUT : SHELL_WORKSPACE.layouts.code}
                    mode={THREAD_ROUTE.checkout}
                    onActivatePane={noop}
                    onClearFocus={noop}
                    onClosePane={noop}
                    onCommitResize={noop}
                    onFocus={noop}
                    onPreviewResize={noop}
                    onSplitPane={noop}
                    paneFactsByThreadId={
                      new Map([
                        [
                          SHELL_THREAD_ID,
                          { projectName: CODE_PROJECT.name, projectId: String(CODE_PROJECT.id) },
                        ],
                      ])
                    }
                    projectNamesById={PROJECT_NAMES}
                    {...(projectPage
                      ? {
                          projectViews: () => (
                            <ProjectViewsSwitch current="overview" onSelect={noop} />
                          ),
                        }
                      : {})}
                    renderSurface={() =>
                      projectPage ? (
                        <ProjectPageScene />
                      ) : props.window.browserCards === true ? (
                        // The thread's frame as the workspace mounts it around
                        // a thread, here over a Browser with pages out of sight.
                        <ThreadActivityPictureInPicture
                          browserClient={CLIENTS.browserCards}
                          browserPages={BROWSER_CARD_PAGES}
                          onShowBrowser={noop}
                          onShowBrowserPage={noop}
                          threadId={SHELL_THREAD_ID as never}
                        >
                          {environment}
                        </ThreadActivityPictureInPicture>
                      ) : (
                        environment
                      )
                    }
                    showSinglePaneHeader
                    totalWorkspacePaneCount={3}
                    waitingThreadAsks={new Map([[SHELL_THREAD_ID, "approval"]])}
                  />
                </main>
              </div>
              <FocusedDockToolContext.Provider value={focusedDockTool}>
                <RightUtilityDock
                  {...(dock.active === undefined ? {} : { activeTabId: dock.active })}
                  isNarrow={false}
                  onClose={noop}
                  onCloseTab={noop}
                  onCommitWidth={noop}
                  onPreviewWidth={noop}
                  onSelectSurface={noop}
                  open={dockOnScreen}
                  renderTab={(tab) => tool(tab.surface.id)}
                  resolution={resolveTool(dock.tabs.find((tab) => tab.id === dock.active)?.surface)}
                  tabs={tabs}
                  panel={{
                    ...(dock.split === undefined ? {} : { split: dock.split }),
                    ...(props.window.panelAsked === true ? { asked: true } : {}),
                    ...(emptyPanel ? { thread: LIVE_THREAD } : {}),
                    narrow: false,
                    onMoveTab: noop,
                    onShowBeside: noop,
                    onShowAlone: noop,
                    onPagesSideBySide: noop,
                    onResizeSplit: noop,
                    resolveSurface: resolveTool,
                    add: {
                      tools: [...paneTools.model.buttons, ...paneTools.model.more],
                      onChoose: noop,
                    },
                  }}
                  width={dockWidth}
                />
              </FocusedDockToolContext.Provider>
            </>
          }
        />
        {props.window.projectAction ? (
          <ProjectActionButtons
            actions={SHELL_PROJECT_ACTIONS}
            defaultFolderLabel="Active checkout"
            mainFolder="/Users/example/Dev/Repos/octant"
            onRun={noop}
            onSetup={noop}
          />
        ) : null}
      </PaneDockToolsContext.Provider>
      {props.window.notices === "quit" ? <QuitHint /> : null}
      {props.window.tour === undefined ? null : <TourAt card={props.window.tour} />}
    </PlanUsageProvider>
  );
}

export interface ShellRenderer {
  readonly id: string;
  readonly render: (theme: ThemeSettings) => ReactNode;
  readonly theme?: (plain: ThemeSettings) => ThemeSettings;
  readonly desktop?: "opaque" | "glass";
  readonly settled: () => Promise<void>;
}

/** The plain theme with the Glass a Mac window has by default. */
function glassTheme(plain: ThemeSettings): ThemeSettings {
  return {
    ...plain,
    reducedTransparency: false,
    sidebarBackground: { ...plain.sidebarBackground, vibrancyMode: "subtle" },
  };
}

/** The whole-window scenes, each with the thread it is given in its pane. */
export function shellRenderers(
  thread: (window: { readonly briefThread?: boolean }) => ReactNode,
  settingsPage: () => ReactNode,
): ReadonlyArray<ShellRenderer> {
  return WINDOWS.map((window) => ({
    id: window.id,
    render: (theme) => {
      const shell = (
        <ShellWindowScene
          settingsPage={window.settings === true ? settingsPage() : null}
          theme={theme}
          thread={thread(window)}
          window={window}
        />
      );
      if (window.dock !== "browser") return shell;
      return (
        <ComposerContextMeterProvider
          status="ready"
          fallback={{
            limits: [],
            contextWindow: 200_000,
            contextTokens: 48_000,
            contextBreakdown: {
              parts: [
                { kind: "system-tools", tokens: 8_000, accuracy: "provider-reported" },
                { kind: "memory-files", tokens: 12_000, accuracy: "provider-reported" },
                { kind: "messages", tokens: 28_000, accuracy: "provider-reported" },
              ],
            },
          }}
        >
          <ComposerContextMeterGate enabled>{shell}</ComposerContextMeterGate>
        </ComposerContextMeterProvider>
      );
    },
    ...(window.glass === true ? { theme: glassTheme } : {}),
    ...(window.desktop
      ? { desktop: window.glass === true ? ("glass" as const) : ("opaque" as const) }
      : {}),
    // What loads after the first frames, each part on its own: the Mac's
    // applications, the checkout's branch in Environment, and the shell's replay.
    settled: async () => {
      if (window.glass === true) await desktopBehindGlass();
      // The page reads its threads after it mounts, and the Code overview
      // draws its Planner and workers row once the page offers the place.
      if (window.projectPage === true) {
        await drawn(".code-project-overview__threads .code-project-thread__age:not(:empty)")();
        await drawn(".project-overview__mode-rows .project-overview-inspector__label")();
        return;
      }
      if (window.navigator === "start")
        await drawn(".active-work-digest--whole .page-section:nth-of-type(3) .page-row")();
      if (window.navigator === "conversation")
        await drawn(".navigator-panel__conversation [role='textbox']")();
      // The search results come in a chunk of their own, which can arrive
      // after the rest of the window: the scene then found no row to hover
      // and never settled, in light on one run and dark on the next (2026-12-05).
      if (window.search === true)
        await drawn(".sidebar-search-results__list > .sidebar-search-result:nth-child(2)")();
      // Each page is read on its own, and the cards load with the first: the
      // picture waits for the stack of all three.
      if (window.browserCards === true)
        await drawn(
          `${window.panelHidden === true ? ".thread-activity-pip-stack" : ".floating-environment__pictures"} .thread-activity-pip[data-deck="3"] img`,
        )();
      if (
        window.reader === true ||
        window.settings === true ||
        window.navigator !== undefined ||
        window.panelHidden === true
      )
        return;
      const { tabs } = SHELL_DOCKS[window.dock];
      if (tabs.some((tab) => tab.surface === "environment")) {
        await drawn(".floating-environment .thread-environment-dock")();
        // The applications are this computer's, so a folder on a server has none.
        if (window.desktop && window.serverThread !== true)
          await drawn(`.floating-environment ${OPEN_IN_MENU}`)();
      }
      if (tabs.some((tab) => tab.surface === "terminal"))
        await drawn(".dock-tile .xterm-rows > div, .dock-tile .xterm-screen canvas")();
      if (window.dock === "none")
        await drawn(".side-panel-empty__tile:nth-child(8) .side-panel-empty__state")();
      if (window.dock === "split") await drawn(".dock-tile .unified-diff")();
      if (window.dock === "browser")
        await drawn(".browser-workspace__start .browser-workspace__empty")();
    },
  }));
}
