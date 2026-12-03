import {
  decodeProjectActions,
  decodeProjectId,
  type ProjectSummary,
} from "@octant/contracts/projects";
import {
  decodePaneId,
  decodeWindowId,
  decodeWorkspaceLayoutNode,
  type WindowWorkspace,
} from "@octant/contracts/shell";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { buildInboxAttentionItems } from "../inbox/inboxModel";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { ThreadUtilityDockState } from "../shell/rightUtilityDockSelection";
import type { WindowControlsProps } from "../shell/WindowControls";
import { CODE_PROJECT, CODE_TAB, SIDEBAR_THREADS } from "./fixtures";

/**
 * Fixed data for the scenes that draw the whole window: two Code Projects, a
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
    activeMode: "code",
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

const STOREFRONT = {
  ...CODE_PROJECT,
  id: decodeProjectId("00000000-0000-4000-8000-000000000902"),
  name: "Storefront",
  pinned: false,
  rank: "1/2",
  binding: { canonicalRoot: "/Users/example/Dev/Repos/storefront" },
} as ProjectSummary;

export const SHELL_PROJECTS: ReadonlyArray<ProjectSummary> = [CODE_PROJECT, STOREFRONT];

/** Short enough for the list to show whole: the open thread, then a few others. */
export const SHELL_THREADS = [
  {
    projectId: String(CODE_PROJECT.id),
    threadId: SHELL_THREAD_ID,
    title: SHELL_THREAD.title,
    activity: "attention" as const,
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

/** What stands beside the thread: Environment, the thread's shell, or the two together. */
export const SHELL_DOCKS = {
  both: { tabs: [ENVIRONMENT_TAB, TERMINAL_TAB], active: TERMINAL_TAB.id },
  tool: { tabs: [TERMINAL_TAB], active: TERMINAL_TAB.id },
  environment: { tabs: [ENVIRONMENT_TAB], active: ENVIRONMENT_TAB.id },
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
      source: "code",
      projectId: String(CODE_PROJECT.id),
    },
    {
      threadId: "sidebar-counted",
      reason: "question-asked",
      title: "Move the phone app to the new SDK",
      source: "code",
      projectId: String(CODE_PROJECT.id),
    },
    {
      threadId: "shell-storefront",
      reason: "follow-up-due",
      title: "Round prices on the order page",
      source: "code",
      projectId: String(STOREFRONT.id),
    },
  ],
  new Map(SHELL_PROJECTS.map((project) => [String(project.id), project.name])),
  "code",
);
