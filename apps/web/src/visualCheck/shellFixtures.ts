import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import {
  decodeFolderlessArchivedThreads,
  decodeFolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { decodeUtcTimestamp } from "@octant/contracts";
import type { GithubCatalogueReadResponse, NavigatorAssistantSnapshot } from "@octant/contracts";
import { decodeProjectActions, type ProjectSummary } from "@octant/contracts/projects";
import {
  decodePaneId,
  decodeWindowId,
  decodeWorkspaceLayoutNode,
  type WindowWorkspace,
} from "@octant/contracts/shell";
import { decodeThreadFolderState } from "@octant/contracts/thread-folders";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { joinThreadFolders } from "@octant/domain/thread-folder-catalog";
import { createFolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import { buildInboxAttentionItems } from "../inbox/inboxModel";
import type { AssignedLinearIssuesList } from "../inbox/loadAssignedLinearIssues";
import type { NavigatorConversationClients } from "../navigator/NavigatorPanel";
import type { NavigatorAssistantController } from "../navigator/useNavigatorAssistant";
import type { ThreadGroupsController } from "../projects/threadGroupStore";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadSearchContentHit } from "../shell/threadSearchViewModel";
import type { ThreadUtilityDockState } from "../shell/rightUtilityDockSelection";
import type { WindowControlsProps } from "../shell/WindowControls";
import {
  CODE_PROJECT,
  CODE_TAB,
  modelPickerGroups,
  SIDEBAR_THREADS,
  STOREFRONT,
  VISUAL_NOW,
} from "./fixtures";

/**
 * Fixed data for the scenes that draw the whole window: two checkout Projects, a
 * few threads with one of them open, and the desktop host's word about itself.
 */

const PANE_ID = decodePaneId("00000000-0000-4000-8000-000000000612");

const noop = (): void => undefined;

/**
 * The window's own controls over an open sidebar, in a window that has been
 * somewhere: Back leads to it, and nothing lies ahead.
 */
export const SHELL_WINDOW_CONTROLS: WindowControlsProps = {
  history: { canGoBack: true, canGoForward: false, goBack: noop, goForward: noop },
  newThreadLabel: "New thread",
  onNewThread: noop,
  onOpenSearch: noop,
  onToggleSidebar: noop,
  sidebarHidden: false,
};

/** The open thread, named as its sidebar row, its pane and the Environment name it. */
export const SHELL_THREAD = { ...CODE_TAB, title: "Fix composer focus after send" };
export const SHELL_THREAD_ID = String(CODE_TAB.threadId);

/** Code mode with the thread alone in the primary pane, inside its Project. */
export const SHELL_WORKSPACE: WindowWorkspace = (() => {
  const workspace = defaultWindowWorkspace(decodeWindowId("00000000-0000-4000-8000-000000000301"));
  return {
    ...workspace,
    activeMode: THREAD_ROUTE.checkout,
    layouts: {
      ...workspace.layouts,
      code: decodeWorkspaceLayoutNode({
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000611",
        paneId: String(PANE_ID),
        surface: SHELL_THREAD,
      }),
    },
    activePaneIds: { ...workspace.activePaneIds, code: PANE_ID },
    contextByMode: {
      ...workspace.contextByMode,
      code: { ...workspace.contextByMode.code, projectId: CODE_PROJECT.id },
    },
  };
})();

export const SHELL_PROJECTS: ReadonlyArray<ProjectSummary> = [CODE_PROJECT, STOREFRONT];

/** Short enough for the list to show whole: the open thread, then a few others. */
export const SHELL_THREADS = [
  {
    projectId: String(CODE_PROJECT.id),
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    activity: "attention" as const,
    // The pane beside the list shows this thread's permission card.
    awaitingKind: "approval" as const,
    updatedAt: "2026-08-18T08:58:00.000Z",
  },
  ...SIDEBAR_THREADS.filter((thread) =>
    [
      "sidebar-working",
      "sidebar-counted",
      "sidebar-idle-0",
      "sidebar-idle-1",
      "sidebar-settled-1",
    ].includes(thread.threadId),
  ),
  {
    projectId: String(STOREFRONT.id),
    threadId: "shell-storefront",
    title: "Round prices on the order page",
    unread: true,
    updatedAt: "2026-08-17T15:00:00.000Z",
  },
];

/** `count` pull requests in one state, the newest one first. */
function pullRequests(number: number, state: "open" | "merged", count = 1) {
  return {
    items: Array.from({ length: count }, (_, index) => ({
      identity: {
        projectId: CODE_PROJECT.id,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: number - index,
      },
      title: `Pull request ${String(number - index)}`,
      state,
      checks: "passing" as const,
      review: "approved" as const,
      mergeability: "mergeable" as const,
      freshness: "fresh" as const,
      readyToMerge: false,
    })),
    hiddenCount: 0,
  };
}

const SNOOZED = {
  shelf: "snoozed",
  snooze: { until: "2026-08-19T08:00:00.000Z", at: "2026-08-18T08:00:00.000Z" },
  updatedAt: "2026-08-18T08:00:00.000Z",
  provider: { displayName: "Claude", driverKind: "claude" },
} as const;

const SETTLED = {
  shelf: "completed",
  provider: { displayName: "Codex", driverKind: "codex" },
} as const;

/**
 * Threads the person put away: snoozed for hours, for days, until checks finish
 * and with no end, then settled. Among them are a title too long for its row,
 * two that start alike, linked work of each kind, a result nobody has read and
 * a thread in no Project.
 */
export const SHELL_RESTING_THREADS: ReadonlyArray<ThreadNavigationItem> = [
  {
    ...SNOOZED,
    projectId: String(CODE_PROJECT.id),
    threadId: "shell-snoozed-hours",
    title: "Compare the two upload libraries",
    wakeLabel: "23h",
    touchedIssues: {
      items: ["OCT-701", "OCT-702", "OCT-703"].map((identifier) => ({
        forge: "linear",
        identifier,
        observedAt: VISUAL_NOW,
      })),
      hiddenCount: 0,
    },
  },
  {
    ...SNOOZED,
    projectId: String(STOREFRONT.id),
    threadId: "shell-snoozed-days",
    title: "Ask the supplier for the new price list and the delivery dates",
    wakeLabel: "7d",
  },
  {
    ...SNOOZED,
    projectId: String(CODE_PROJECT.id),
    threadId: "shell-snoozed-checks",
    title: "Update the toolchain",
    wakeLabel: "Checks",
    pullRequests: pullRequests(1188, "open"),
  },
  {
    ...SNOOZED,
    threadId: "shell-snoozed-no-end",
    title: "Think about a second warehouse",
    wakeLabel: "∞",
  },
  {
    ...SETTLED,
    projectId: String(CODE_PROJECT.id),
    threadId: "shell-settled-merged",
    title: "Add a shortcut for the board",
    updatedAt: "2026-08-18T08:41:00.000Z",
    pullRequests: pullRequests(1201, "merged"),
  },
  {
    ...SETTLED,
    projectId: String(STOREFRONT.id),
    threadId: "shell-settled-document",
    title: "Cart prototype (document size)",
    updatedAt: "2026-08-18T05:00:00.000Z",
    pullRequests: pullRequests(96, "merged", 3),
  },
  {
    ...SETTLED,
    projectId: String(STOREFRONT.id),
    threadId: "shell-settled-phone",
    title: "Cart prototype (phone size)",
    updatedAt: "2026-08-17T20:00:00.000Z",
    unread: true,
  },
  {
    ...SETTLED,
    projectId: String(CODE_PROJECT.id),
    threadId: "shell-settled-retries",
    title: "Check the retry limits",
    updatedAt: "2026-08-15T07:00:00.000Z",
  },
];

const GROUPS = joinThreadFolders([
  {
    hostId: "local",
    lists: [
      decodeThreadFolderState({
        mode: THREAD_ROUTE.checkout,
        version: 5,
        folders: [
          {
            id: "00000000-0000-4000-8000-000000000621",
            mode: THREAD_ROUTE.checkout,
            name: "Release 2.4",
            icon: { kind: "icon", name: "rocket" },
            colour: "purple",
            pinned: false,
            order: 0,
            createdAt: "2026-08-16T09:00:00.000Z",
            updatedAt: "2026-08-16T09:00:00.000Z",
          },
          {
            id: "00000000-0000-4000-8000-000000000622",
            mode: THREAD_ROUTE.checkout,
            name: "New group",
            icon: { kind: "icon", name: "folder" },
            colour: "blue",
            pinned: false,
            order: 1,
            createdAt: "2026-08-18T08:59:00.000Z",
            updatedAt: "2026-08-18T08:59:00.000Z",
          },
        ],
        memberships: [
          [SHELL_THREAD_ID, "621"],
          ["shell-storefront", "621"],
          ["sidebar-counted", "622"],
        ].map(([threadId, folder]) => ({
          threadId,
          folderId: `00000000-0000-4000-8000-000000000${String(folder)}`,
          assignedBy: "manual",
          assignedAt: "2026-08-18T08:59:00.000Z",
        })),
      }),
    ],
  },
]);

const done = async (): Promise<void> => undefined;

/** Two groups, the second one just made by dropping a thread on another and not named yet. */
export const SHELL_THREAD_GROUPS: ThreadGroupsController = {
  groups: GROUPS.folders.map((folder) => ({ ...folder, id: folder.key })),
  groupOf: (thread) => {
    const held = GROUPS.folderOf({ hostId: "local", ...thread });
    return SHELL_THREAD_GROUPS.groups.find(({ id }) => id === held?.key);
  },
  proposals: [],
  ...(GROUPS.folders[1] === undefined ? {} : { unnamedGroupId: GROUPS.folders[1].key }),
  updateGroup: done,
  deleteGroup: done,
  pinGroup: done,
  moveGroup: done,
  reorderGroups: done,
  fileThreads: done,
  unfileThreads: done,
  groupThreads: done,
  doneNaming: noop,
  saveRule: done,
  previewRule: async () => undefined,
  suggestRelated: async () => [],
  approveProposal: done,
  dismissProposal: done,
  undoLastProposal: done,
  dismissNotice: noop,
};

/** One thread as the host's archive pages carry it. */
interface ListedThread {
  readonly id: string;
  readonly title: string;
  readonly project?: ProjectSummary;
  readonly minutesAgo: number;
  readonly provider: "claude" | "codex";
  readonly facts?: Partial<ThreadNavigationItem>;
}

const listed = ({
  facts,
  id,
  minutesAgo,
  project,
  provider,
  title,
}: ListedThread): ThreadNavigationItem => ({
  ...(project === undefined ? {} : { projectId: String(project.id) }),
  mode: THREAD_ROUTE.checkout,
  threadId: id,
  title,
  updatedAt: new Date(Date.parse(VISUAL_NOW) - minutesAgo * 60_000).toISOString(),
  provider:
    provider === "claude"
      ? { displayName: "Claude", driverKind: "claude" }
      : { displayName: "Codex", driverKind: "codex" },
  ...facts,
});

/** A turn that has run for some minutes. */
const working = (minutes: number): Partial<ThreadNavigationItem> => ({
  activity: "working",
  turnStartedAt: new Date(Date.parse(VISUAL_NOW) - minutes * 60_000).toISOString(),
});

const issue = (identifier: string): Partial<ThreadNavigationItem> => ({
  linkedIssues: [
    {
      issue: { forge: "linear", identifier, issueId: identifier },
      source: "created-from",
      linkedAt: decodeUtcTimestamp(VISUAL_NOW),
    },
  ],
});

/**
 * A day's work in the list the sidebar opens on: two groups whose threads are
 * pinned, running, waiting on the person and at rest, a pinned thread and an
 * ask outside them, six running threads and long shelves.
 */
export const SHELL_FULL_LIST_THREADS: ReadonlyArray<ThreadNavigationItem> = [
  listed({
    id: "full-map",
    title: "Redraw the delivery map",
    project: STOREFRONT,
    minutesAgo: 2,
    provider: "claude",
    facts: { pinned: true, ...working(12), pullRequests: pullRequests(301, "open") },
  }),
  listed({
    id: "full-database",
    title: "Order database",
    project: CODE_PROJECT,
    minutesAgo: 240,
    provider: "codex",
    facts: { pinned: true, pullRequests: pullRequests(290, "open", 6) },
  }),
  listed({
    id: "full-mail",
    title: "Mail service",
    minutesAgo: 4,
    provider: "codex",
    facts: { pinned: true, ...working(6), pullRequests: pullRequests(280, "merged", 7) },
  }),
  listed({
    id: "full-hosting",
    title: "Move the hosting to a new plan",
    minutesAgo: 8,
    provider: "codex",
    facts: {
      pinned: true,
      activity: "attention",
      awaitingKind: "user-input",
      pullRequests: pullRequests(270, "merged", 3),
    },
  }),
  listed({
    id: "full-orchestrator",
    title: "Release coordinator",
    project: STOREFRONT,
    minutesAgo: 30,
    provider: "claude",
    facts: { pinned: true, pullRequests: pullRequests(260, "open", 7) },
  }),
  listed({
    id: "full-ask",
    title: "Compare two label printers",
    minutesAgo: 5,
    provider: "codex",
    facts: {
      activity: "attention",
      awaitingKind: "user-input",
      pullRequests: pullRequests(250, "open", 5),
    },
  }),
  listed({
    id: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    project: CODE_PROJECT,
    minutesAgo: 1,
    provider: "claude",
    facts: { ...working(1117), pullRequests: pullRequests(240, "open", 8), ...issue("OCT-1260") },
  }),
  listed({
    id: "full-assessment",
    title: "Go through every page of the shop",
    project: STOREFRONT,
    minutesAgo: 2,
    provider: "claude",
    facts: { ...working(3), pullRequests: pullRequests(230, "merged", 5) },
  }),
  listed({
    id: "full-privacy",
    title: "Write the privacy notice",
    minutesAgo: 3,
    provider: "codex",
    facts: { ...working(16), pullRequests: pullRequests(220, "merged", 4) },
  }),
  listed({
    id: "full-speed",
    title: "Speed, layout and sound",
    project: CODE_PROJECT,
    minutesAgo: 4,
    provider: "claude",
    facts: { ...working(43), pullRequests: pullRequests(210, "merged", 5) },
  }),
  listed({
    id: "full-planner",
    title: "Planner and price table",
    project: STOREFRONT,
    minutesAgo: 6,
    provider: "claude",
    facts: { ...working(87), pullRequests: pullRequests(200, "merged", 4) },
  }),
  listed({
    id: "full-storage",
    title: "Cloud storage",
    project: CODE_PROJECT,
    minutesAgo: 34,
    provider: "codex",
    facts: { ...working(94), pullRequests: pullRequests(190, "open", 3), ...issue("OCT-1306") },
  }),
  ...Array.from({ length: 24 }, (_, index) => ({
    ...SNOOZED,
    ...listed({
      id: `full-snoozed-${String(index)}`,
      title: `Put away for later, part ${String(index + 1)}`,
      project: CODE_PROJECT,
      minutesAgo: 600 + index,
      provider: "claude",
    }),
    wakeLabel: "23h",
  })),
  ...Array.from({ length: 256 }, (_, index) => ({
    ...listed({
      id: `full-settled-${String(index)}`,
      title: `Finished work, part ${String(index + 1)}`,
      project: STOREFRONT,
      minutesAgo: 1500 + index,
      provider: "codex",
    }),
    shelf: "completed" as const,
  })),
];

const FULL_LIST_GROUPS = joinThreadFolders([
  {
    hostId: "local",
    lists: [
      decodeThreadFolderState({
        mode: THREAD_ROUTE.checkout,
        version: 3,
        folders: ["Shop", "Infra"].map((name, order) => ({
          id: `00000000-0000-4000-8000-00000000063${String(order)}`,
          mode: THREAD_ROUTE.checkout,
          name,
          icon: { kind: "icon", name: "folder" },
          colour: "neutral",
          pinned: false,
          order,
          createdAt: "2026-08-16T09:00:00.000Z",
          updatedAt: "2026-08-16T09:00:00.000Z",
        })),
        memberships: ["full-map", "full-database", "full-mail", "full-hosting"].map(
          (threadId, index) => ({
            threadId,
            folderId: `00000000-0000-4000-8000-00000000063${String(Math.floor(index / 2))}`,
            assignedBy: "manual",
            assignedAt: "2026-08-18T08:59:00.000Z",
          }),
        ),
      }),
    ],
  },
]);

/** The two groups of the full list, with the plain look a new group has. */
export const SHELL_FULL_LIST_GROUPS: ThreadGroupsController = (() => {
  const groups = FULL_LIST_GROUPS.folders.map((folder) => ({ ...folder, id: folder.key }));
  const { unnamedGroupId: _unnamed, ...commands } = SHELL_THREAD_GROUPS;
  return {
    ...commands,
    groups,
    groupOf: (thread) => {
      const held = FULL_LIST_GROUPS.folderOf({ hostId: "local", ...thread });
      return groups.find(({ id }) => id === held?.key);
    },
  };
})();

export function archivedThread(n: number, title: string, updatedAt: string, projectId?: string) {
  return {
    id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`,
    title,
    lifecycle: "archived",
    providerInstanceId: "00000000-0000-4000-8000-0000000003a1",
    modelId: "claude-sonnet-4",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be brief.",
    version: 1,
    createdAt: updatedAt,
    updatedAt,
    ...(projectId === undefined ? {} : { projectId }),
  };
}

/** What the sidebar's Archived fold holds in the scene that shows it. */
export const SHELL_ARCHIVED_THREADS = decodeFolderlessArchivedThreads({
  threads: [
    archivedThread(
      51,
      "Compare the three search libraries",
      "2026-08-17T15:10:00.000Z",
      String(CODE_PROJECT.id),
    ),
    archivedThread(
      52,
      "Fix the checkout total on refunds",
      "2026-08-12T08:00:00.000Z",
      String(STOREFRONT.id),
    ),
    archivedThread(53, "Plan a weekend in Bergen", "2026-08-02T08:00:00.000Z"),
  ],
});

/** What a person types into the sidebar's search in the search scene. */
export const SHELL_SEARCH_QUERY = "focus";

/** A line the host answered, with the query's run marked in it. */
function searchLine(snippet: string): Pick<ThreadSearchContentHit, "snippet" | "matchRanges"> {
  const start = snippet.toLowerCase().indexOf(SHELL_SEARCH_QUERY);
  return {
    snippet,
    matchRanges: start < 0 ? [] : [{ start, end: start + SHELL_SEARCH_QUERY.length }],
  };
}

/**
 * The host's answer for "focus": the open thread matched in three turns (two
 * lines and one more), a listed thread in a reply, a Canvas in the other
 * Project, and an archived thread by its title.
 */
export const SHELL_SEARCH_HITS: ReadonlyArray<ThreadSearchContentHit> = [
  {
    mode: THREAD_ROUTE.checkout,
    threadId: "shell-archived-focus",
    title: "Focus rings in Settings",
    projectId: String(CODE_PROJECT.id),
    lifecycle: "archived",
    field: "title",
    ...searchLine("Focus rings in Settings"),
    updatedAt: "2026-08-02T10:00:00.000Z",
  },
  {
    mode: THREAD_ROUTE.checkout,
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    projectId: String(CODE_PROJECT.id),
    lifecycle: "active",
    turnId: "shell-search-turn-1",
    field: "reply",
    ...searchLine("The composer loses focus when the list mounts again after send."),
    updatedAt: "2026-08-18T08:58:00.000Z",
  },
  {
    mode: THREAD_ROUTE.checkout,
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    projectId: String(CODE_PROJECT.id),
    lifecycle: "active",
    turnId: "shell-search-turn-2",
    field: "prompt",
    ...searchLine("Keep focus in the composer after a reply lands"),
    updatedAt: "2026-08-18T08:58:00.000Z",
  },
  {
    mode: THREAD_ROUTE.checkout,
    threadId: "sidebar-working",
    title: "Fix the export of wide tables",
    projectId: String(CODE_PROJECT.id),
    lifecycle: "active",
    turnId: "shell-search-turn-3",
    field: "reply",
    ...searchLine("The header row keeps focus while the table scrolls sideways."),
    updatedAt: "2026-08-18T08:55:00.000Z",
  },
  {
    mode: THREAD_ROUTE.checkout,
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    projectId: String(CODE_PROJECT.id),
    lifecycle: "active",
    turnId: "shell-search-turn-4",
    field: "tool",
    ...searchLine("src/composer/restoreFocus.ts"),
    updatedAt: "2026-08-18T08:58:00.000Z",
  },
  {
    mode: THREAD_ROUTE.checkout,
    threadId: "shell-storefront",
    title: "Round prices on the order page",
    projectId: String(STOREFRONT.id),
    lifecycle: "active",
    field: "canvas",
    canvasId: "shell-search-canvas",
    canvasTitle: "Checkout",
    ...searchLine("Tab order and focus rings on the checkout form"),
    updatedAt: "2026-08-17T15:00:00.000Z",
  },
];

/** One saved action, drawn as a button of its own before the menu that says where it runs. */
export const SHELL_PROJECT_ACTIONS = decodeProjectActions([
  {
    id: "00000000-0000-4000-8000-000000000a11",
    name: "Dev",
    command: "bun run dev",
    directory: ".",
  },
]);

const ENVIRONMENT_TAB = { id: "environment", surface: "environment" } as const;
const TERMINAL_TAB = { id: "terminal", surface: "terminal" } as const;
const REVIEW_TAB = { id: "review", surface: "review" } as const;
const FILES_TAB = { id: "files", surface: "files" } as const;
// Browser is a repeatable tool, so its tab is named by an id of its own.
const BROWSER_TAB = { id: "00000000-0000-4000-8000-000000000b01", surface: "browser" } as const;

/**
 * What stands beside the thread: Environment, the thread's shell, the two
 * together, Environment with a Browser, several tools as tabs, or two of them
 * side by side.
 */
export const SHELL_DOCKS = {
  both: { tabs: [ENVIRONMENT_TAB, TERMINAL_TAB], active: TERMINAL_TAB.id },
  tool: { tabs: [TERMINAL_TAB], active: TERMINAL_TAB.id },
  browser: {
    tabs: [
      ENVIRONMENT_TAB,
      BROWSER_TAB,
      { ...BROWSER_TAB, id: "00000000-0000-4000-8000-000000000b02" },
      REVIEW_TAB,
      { id: "pull-requests", surface: "pull-requests" },
    ],
    active: BROWSER_TAB.id,
  },
  environment: { tabs: [ENVIRONMENT_TAB], active: ENVIRONMENT_TAB.id },
  none: { tabs: [] },
  tabs: { tabs: [TERMINAL_TAB, REVIEW_TAB, FILES_TAB], active: TERMINAL_TAB.id },
  split: {
    tabs: [REVIEW_TAB, TERMINAL_TAB, FILES_TAB],
    active: TERMINAL_TAB.id,
    split: { start: REVIEW_TAB.id, end: TERMINAL_TAB.id, share: 0.5 },
  },
} satisfies Record<string, ThreadUtilityDockState>;

/**
 * What the Nightly desktop app says about itself, and the applications it
 * found on the Mac. Nightly, because only Nightly draws its name in the window,
 * and the name is part of what the window's leading controls measure.
 */
export const SHELL_HOST_BRIDGE = {
  applicationIdentity: { flavor: "nightly", productName: "Octant Nightly" },
  windowChrome: "hidden-inset",
  listOpenInApplications: async () => [
    { id: "vscode", label: "VS Code", available: true },
    { id: "finder", label: "Finder", available: true },
    { id: "terminal", label: "Terminal", available: true },
  ],
  openCodeCheckoutInApplication: async () => undefined,
} as unknown as OctantHostBridge;

/** One row for each reason a thread waits on the person. */
export const SHELL_INBOX_ITEMS = buildInboxAttentionItems(
  [
    {
      threadId: SHELL_THREAD_ID,
      reason: "approval-required",
      title: SHELL_THREAD.title,
      source: THREAD_ROUTE.checkout,
      projectId: String(CODE_PROJECT.id),
    },
    {
      threadId: "sidebar-counted",
      reason: "question-asked",
      title: "Move the phone app to the new SDK",
      source: THREAD_ROUTE.checkout,
      projectId: String(CODE_PROJECT.id),
    },
    {
      threadId: "shell-storefront",
      reason: "follow-up-due",
      title: "Round prices on the order page",
      source: THREAD_ROUTE.checkout,
      projectId: String(STOREFRONT.id),
    },
  ],
  new Map(SHELL_PROJECTS.map((project) => [String(project.id), project.name])),
);

/**
 * An Inbox with more in it than the window holds, so its rows can be scrolled
 * up under its header.
 */
export const SHELL_LONG_INBOX_ITEMS = buildInboxAttentionItems(
  [
    "Show the branch a thread is on",
    "Keep the draft when a window reloads",
    "Read the changelog from the release",
    "Name the computer a check ran on",
    "Cut the time the first build takes",
    "Say why a push was refused",
    "Sort the plan by what is blocked",
    "Open a file at the line it names",
    "Drop the second copy of the parser",
    "Count a retry as one attempt",
    "Let a long list keep its place",
    "Round prices on the order page",
    "Send the receipt in one message",
    "Test the order page in Norwegian",
    "Take the old address form away",
    "Ask before an order is cancelled",
  ].map((title, index) => {
    const project = index < 11 ? CODE_PROJECT : STOREFRONT;
    return {
      threadId: `shell-inbox-${String(index)}`,
      reason: index % 3 === 0 ? "approval-required" : "question-asked",
      title,
      source: THREAD_ROUTE.checkout,
      projectId: String(project.id),
    } as const;
  }),
  new Map(SHELL_PROJECTS.map((project) => [String(project.id), project.name])),
);

/**
 * Assigned work gives the Inbox source tabs an unseen marker on first open.
 */
const SHELL_ASSIGNED_GITHUB: GithubCatalogueReadResponse = {
  kind: "assigned-work",
  page: {
    items: [
      {
        category: "pull-request",
        owner: "octant",
        name: "octant",
        number: 418,
        title: "Keep a long list in place when rows arrive",
        author: "ada",
        updatedAt: "2026-08-18T08:10:00.000Z",
        url: "https://github.com/octant/octant/pull/418",
      },
      {
        category: "issue",
        owner: "octant",
        name: "octant",
        number: 402,
        title: "Name the computer a check ran on",
        author: "grace",
        updatedAt: "2026-08-17T15:30:00.000Z",
        url: "https://github.com/octant/octant/issues/402",
      },
      {
        category: "issue",
        owner: "octant",
        name: "storefront",
        number: 77,
        title: "Round prices the same way on every page",
        author: "linus",
        updatedAt: "2026-08-16T11:00:00.000Z",
        url: "https://github.com/octant/storefront/issues/77",
      },
    ],
    freshness: { status: "fresh" },
  },
};

const SHELL_ASSIGNED_LINEAR: AssignedLinearIssuesList = {
  rows: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      identifier: "ENG-112",
      title: "Send the receipt in one message",
      state: { name: "In Progress", type: "started" },
      assignee: "Ada",
      url: "https://linear.app/octant/issue/ENG-112",
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      identifier: "ENG-98",
      title: "Take the old address form away",
      state: { name: "Todo", type: "unstarted" },
      assignee: "Ada",
      url: "https://linear.app/octant/issue/ENG-98",
    },
  ],
  hasNextPage: false,
  truncated: false,
};

/** One loader each for the life of the page, so the Inbox reads its sources once. */
export const SHELL_INBOX_SOURCES = {
  loadAssignedGithubWork: async () => SHELL_ASSIGNED_GITHUB,
  loadAssignedLinearIssues: async () => SHELL_ASSIGNED_LINEAR,
};

const NAVIGATOR_MODEL = {
  providerInstanceId: "30000000-0000-4000-8000-000000000001",
  modelId: "claude-opus-4",
};

const NAVIGATOR_IDS = {
  thread: "00000000-0000-4000-8000-000000000621",
  turn: "00000000-0000-4000-8000-000000000622",
  attempt: "00000000-0000-4000-8000-000000000623",
  question: "00000000-0000-4000-8000-000000000624",
  reply: "00000000-0000-4000-8000-000000000625",
};

const NAVIGATOR_VIEW = decodeFolderlessThreadView({
  thread: {
    id: NAVIGATOR_IDS.thread,
    title: "Navigator",
    lifecycle: "active",
    ...NAVIGATOR_MODEL,
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be brief.",
    version: 1,
    createdAt: VISUAL_NOW,
    updatedAt: VISUAL_NOW,
  },
  turns: [
    {
      id: NAVIGATOR_IDS.turn,
      threadId: NAVIGATOR_IDS.thread,
      sequence: 1,
      userMessageRef: {
        contentId: NAVIGATOR_IDS.question,
        digest: "a".repeat(64),
        byteLength: 29,
      },
      attachmentIds: [],
      attempts: [
        {
          id: NAVIGATOR_IDS.attempt,
          turnId: NAVIGATOR_IDS.turn,
          threadId: NAVIGATOR_IDS.thread,
          ...NAVIGATOR_MODEL,
          providerSessionId: "20000000-0000-4000-8000-000000000621",
          contextManifestId: "30000000-0000-4000-8000-000000000621",
          outcome: "completed",
          responseRefs: [
            { contentId: NAVIGATOR_IDS.reply, digest: "b".repeat(64), byteLength: 133 },
          ],
          citationIds: [],
          createdAt: VISUAL_NOW,
          updatedAt: VISUAL_NOW,
        },
      ],
      createdAt: VISUAL_NOW,
    },
  ],
  contents: [
    {
      contentId: NAVIGATOR_IDS.question,
      role: "user",
      body: "What is waiting on me today?",
      digest: "a".repeat(64),
      byteLength: 29,
    },
    {
      contentId: NAVIGATOR_IDS.reply,
      role: "assistant",
      body: "**Fix composer focus after send** needs an approval. **Round prices on the order page** has finished, and you have not opened it yet.",
      digest: "b".repeat(64),
      byteLength: 133,
    },
  ],
  lastSequence: 1,
  attachments: [],
  citations: [],
  workItems: [],
  workListVersion: 0,
  followUpVersion: 0,
});

/** A Navigator with a model chosen, whose conversation the host has opened. */
export const SHELL_NAVIGATOR: NavigatorAssistantController = {
  state: {
    kind: "ready",
    snapshot: {
      status: "ready",
      settingsTarget: { section: "navigator", setting: "default-model" },
      threadId: NAVIGATOR_VIEW.thread.id,
      transcript: [],
      defaultProvider: NAVIGATOR_MODEL,
      imageInput: "supported",
      visionReviewer: null,
    } as unknown as NavigatorAssistantSnapshot,
  },
  busy: false,
  open: async () => undefined,
  refresh: async () => undefined,
};

/** Navigator before a model is chosen, which is where a new window finds it. */
export const SHELL_NAVIGATOR_UNSET: NavigatorAssistantController = {
  ...SHELL_NAVIGATOR,
  state: {
    kind: "unconfigured",
    settingsTarget: { section: "navigator", setting: "default-model" },
  } as NavigatorAssistantController["state"],
};

/** What the window lends Navigator: a Chat host that holds its one conversation. */
export const SHELL_NAVIGATOR_CONVERSATION: NavigatorConversationClients = {
  folderlessThreadClient: {
    bootstrap: async () => ({
      settings: {
        defaultProviderInstanceId: NAVIGATOR_MODEL.providerInstanceId,
        defaultModelId: NAVIGATOR_MODEL.modelId,
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be brief.",
        version: 1,
        updatedAt: VISUAL_NOW,
      },
      threads: [],
    }),
    thread: async () => NAVIGATOR_VIEW,
    // Nothing more happens, and the stream stays open as a host's does.
    subscribe: async function* (_thread: unknown, _after: unknown, signal?: AbortSignal) {
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
    },
    search: async () => [],
  } as unknown as FolderlessThreadClient,
  readCursorStore: createFolderlessThreadReadCursorStore(),
  modelGroups: modelPickerGroups(),
};
