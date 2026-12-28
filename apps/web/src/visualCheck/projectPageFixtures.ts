import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CodeBoardCard, CodeBoardView, CodePlannerView } from "@octant/contracts";
import type { ProjectAvailability, ProjectSummary } from "@octant/contracts/projects";
import { decodeWorkspaceLayoutNode, decodeWorkspaceTab } from "@octant/contracts/shell";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { CODE_PROJECT, RELEASE_NOTES, STOREFRONT, VISUAL_NOW } from "./fixtures";

/**
 * Fixed answers for the Projects page and a checkout Project's own page: the
 * Projects the list names, and the threads, board facts and planner the page
 * reads. Nothing is behind them.
 */

const noop = (): void => undefined;
const accepted = async (): Promise<boolean> => true;

/** The Project's page, in the pane a thread takes in the other windows. */
export const PROJECT_PAGE_LAYOUT = decodeWorkspaceLayoutNode({
  kind: "pane",
  nodeId: "00000000-0000-4000-8000-000000000611",
  paneId: "00000000-0000-4000-8000-000000000612",
  surface: decodeWorkspaceTab({
    kind: "project",
    id: "30000000-0000-4000-8000-00000000000c",
    projectId: String(CODE_PROJECT.id),
    mode: THREAD_ROUTE.checkout,
    title: CODE_PROJECT.name,
  }),
});

const THREADS = [
  {
    id: "10000000-0000-4000-8000-0000000000c1",
    title: "Fix composer focus after send",
    branch: "feature/issue-204",
    status: "waiting",
    statusReason: "awaiting-input",
    activityAt: "2026-08-18T08:58:00.000Z",
    insertions: 154,
    deletions: 18,
    unread: true,
  },
  {
    id: "10000000-0000-4000-8000-0000000000c2",
    title: "Fix the export of wide tables",
    branch: "fix/wide-table-export",
    status: "in-progress",
    statusReason: "executing",
    // The start of its turn, as the sidebar beside the page says it.
    activityAt: "2026-08-18T08:51:00.000Z",
    insertions: 42,
    deletions: 7,
    unread: false,
  },
  {
    id: "10000000-0000-4000-8000-0000000000c3",
    // Not a title the sidebar holds: cut short there, "Move the phone app to
    // the new SDK" read as this thread, told another way.
    title: "Name the computer a check ran on",
    branch: "main",
    status: "ready",
    statusReason: "idle-unmet-delivery",
    activityAt: "2026-08-17T09:00:00.000Z",
    insertions: 0,
    deletions: 0,
    unread: false,
  },
] as const;

const CARDS = THREADS.map(
  (thread) =>
    ({
      threadId: thread.id,
      projectId: CODE_PROJECT.id,
      checkoutId: "40000000-0000-4000-8000-0000000000c1",
      checkoutKind: "managed-worktree",
      title: thread.title,
      status: thread.status,
      statusReason: thread.statusReason,
      outcomeKind: "opened-pr",
      deliverySatisfaction: "pending",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      executing: thread.status === "in-progress",
      worktree: {
        kind: "available",
        checkoutId: "40000000-0000-4000-8000-0000000000c1",
        path: "/Users/example/Dev/Repos/octant",
        head: { kind: "branch", name: thread.branch, oid: "a".repeat(40) },
      },
      changedFiles:
        thread.insertions === 0
          ? { kind: "unavailable" }
          : {
              kind: "observed",
              freshness: "fresh",
              changedPathCount: 4,
              stagedCount: 0,
              committedAhead: 2,
              workingTreeClean: false,
              insertions: thread.insertions,
              deletions: thread.deletions,
            },
      linkedPullRequest: { kind: "none", freshness: "fresh" },
      pullRequestSummaries: { items: [], hiddenCount: 0 },
      checks: { freshness: "fresh", state: "unknown" },
      reviewState: { freshness: "fresh", state: "unknown" },
      childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
      recovery: { kind: "ok" },
      githubFreshness: "fresh",
      followUp: false,
      lastMeaningfulActivityAt: thread.activityAt,
    }) as unknown as CodeBoardCard,
);

const BOARD = {
  version: 1,
  query: { version: 1 },
  cards: CARDS,
  generatedAt: VISUAL_NOW,
} as unknown as CodeBoardView;

/** The same board with its first thread's facts under another thread's id. */
export function boardForThread(threadId: string): CodeBoardView {
  return {
    ...BOARD,
    cards: CARDS.slice(0, 1).map((card) => ({ ...card, threadId: threadId as never })),
  };
}

const PLANNER = {
  designation: { kind: "none", projectId: CODE_PROJECT.id, updatedAt: VISUAL_NOW },
  designationVersion: 0,
  proposals: [],
} as unknown as CodePlannerView;

// One controller for the life of the page: a new client on every render would
// read the board and the planner again.
export const PROJECT_PAGE_CONTROLLER = {
  status: "ready",
  errorCategory: undefined,
  errorMessage: undefined,
  activeView: undefined,
  retry: noop,
  execute: noop,
  renameThread: accepted,
  pinThread: accepted,
  updateSettings: accepted,
  client: { queryBoard: async () => BOARD, readPlanner: async () => PLANNER },
  bootstrap: {
    checkouts: [],
    projectConversationIds: [],
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
    },
    threads: THREADS.map((thread) => ({
      id: thread.id,
      projectId: CODE_PROJECT.id,
      title: thread.title,
      lifecycle: "active",
    })),
  },
  navigation: THREADS.map((thread) => ({
    executionPolicy: "approval-gated",
    lifecycle: "active",
    projectId: CODE_PROJECT.id,
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    threadId: thread.id,
    title: thread.title,
    ...(thread.unread ? { unread: true } : {}),
    ...(thread.statusReason === "awaiting-input"
      ? { awaitingInput: true, awaitingKind: "approval" }
      : {}),
  })),
} as unknown as CheckoutThreadController;

export const PROJECT_PAGE_AVAILABILITY = {
  projectId: CODE_PROJECT.id,
  status: "available",
} as unknown as ProjectAvailability;

/** The Projects page's rows: a checkout Project open in the window, and two more. */
export const DIRECTORY_PROJECTS: ReadonlyArray<ProjectSummary> = [
  CODE_PROJECT,
  STOREFRONT,
  RELEASE_NOTES,
];
