import type { CodeBoardCard, CodeBoardView, CodePlannerView } from "@octant/contracts";
import type { ProjectAvailability, ProjectSummary } from "@octant/contracts/projects";
import { decodeWorkspaceLayoutNode, decodeWorkspaceTab } from "@octant/contracts/shell";
import type { CodeController } from "../code/useCodeController";
import { CODE_PROJECT, VISUAL_NOW } from "./fixtures";

/**
 * Fixed answers for the Projects page and a Code Project's own page: the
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
    mode: "code",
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
    activityAt: "2026-08-18T08:40:00.000Z",
    insertions: 42,
    deletions: 7,
    unread: false,
  },
  {
    id: "10000000-0000-4000-8000-0000000000c3",
    title: "Move the phone app to the new router",
    branch: "main",
    status: "ready",
    statusReason: "idle",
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
      ? { awaitingInput: true, awaitingKind: "user-input" }
      : {}),
  })),
} as unknown as CodeController;

export const PROJECT_PAGE_AVAILABILITY = {
  projectId: CODE_PROJECT.id,
  status: "available",
} as unknown as ProjectAvailability;

/** The Projects page's rows: a Code Project open in the window, and two more. */
export const DIRECTORY_PROJECTS: ReadonlyArray<ProjectSummary> = [
  CODE_PROJECT,
  {
    ...CODE_PROJECT,
    id: "20000000-0000-4000-8000-0000000000d2",
    name: "Storefront",
    pinned: false,
    binding: { canonicalRoot: "/Users/example/Dev/Repos/storefront" },
  } as unknown as ProjectSummary,
  {
    ...CODE_PROJECT,
    id: "20000000-0000-4000-8000-0000000000d3",
    type: "work",
    name: "Release notes",
    pinned: false,
    binding: { canonicalRoot: "/Users/example/Documents/Release notes" },
  } as unknown as ProjectSummary,
];
