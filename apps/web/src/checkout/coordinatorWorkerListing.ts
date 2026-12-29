import type {
  CoordinatorWorkerListing,
  CoordinatorWorkerListingByProject,
} from "@octant/contracts";
import { threadRowStatusInput, type ThreadNavigationItem } from "../shell/navigationModel";

/** Both off: a coordinator's workers live inside the coordinator's own thread. */
export const WORKERS_UNLISTED: CoordinatorWorkerListing = { sidebar: false, board: false };

/**
 * Where a Project's coordinators' workers are listed outside the coordinator
 * (docs/design/workspace.md#coordinators). The Project's own choice wins over
 * Settings; neither set means both off. This only decides listing: a worker's
 * authority, and who sees its requests, never depend on it.
 */
export function workerListingFor(
  settings:
    | {
        readonly coordinatorWorkerListing?: CoordinatorWorkerListing | undefined;
        readonly coordinatorWorkerListingByProject?: CoordinatorWorkerListingByProject | undefined;
      }
    | undefined,
  projectId: string | undefined,
): CoordinatorWorkerListing {
  const own =
    projectId === undefined
      ? undefined
      : (
          settings?.coordinatorWorkerListingByProject as
            | Readonly<Record<string, CoordinatorWorkerListing | undefined>>
            | undefined
        )?.[projectId];
  return own ?? settings?.coordinatorWorkerListing ?? WORKERS_UNLISTED;
}

/**
 * The rows the sidebar lists for Code or Work. With Show workers off for a
 * worker's destination Project, routine workers are left out of the list under
 * their coordinator and among the other threads alike. A coordinator row carries
 * both its hidden worker counts (for Projects folding) and total active worker
 * counts (for Activity summaries), and hidden workers that currently need a
 * decision are returned separately in `hiddenAttentionWorkers` so Activity
 * Needs you and hidden-owner routes stay actionable without opting into routine
 * worker rows. Needs you, Inbox and search read the full list, never this one.
 */
export function sidebarThreadsWithWorkers(
  threads: ReadonlyArray<ThreadNavigationItem>,
  settings: Parameters<typeof workerListingFor>[0],
  projectConversationIds: ReadonlyArray<string> = [],
): {
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
  readonly hiddenProjectWorkers: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["hiddenWorkers"]>
  >;
  readonly hiddenAttentionWorkers: ReadonlyArray<ThreadNavigationItem>;
  readonly coordinatorWorkerCounts: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["hiddenWorkers"]>
  >;
} {
  // Only a real coordinator the sidebar lists can hold its workers: a settled
  // coordinator sits on the Settled shelf, and a read-only shortcut never
  // takes ownership of a worker.
  const coordinatorIds = new Set(
    threads
      .filter(
        (thread) =>
          thread.projectConversationShortcut !== true &&
          (thread.coordinator === true || thread.projectConversation === true) &&
          thread.shelf !== "completed",
      )
      .map((thread) => thread.threadId),
  );
  const conversations = new Set(projectConversationIds);
  const projectConversationProjectById = new Map<string, string>();
  for (const thread of threads) {
    if (thread.projectConversation === true && thread.projectConversationShortcut !== true) {
      conversations.add(thread.threadId);
      if (thread.projectId !== undefined) {
        projectConversationProjectById.set(thread.threadId, thread.projectId);
      }
    }
  }
  for (const id of conversations) coordinatorIds.add(id);
  const hiddenProjectWorkers = new Map<string, { working: number; attention: number }>();
  const coordinatorWorkerCounts = new Map<string, { working: number; attention: number }>();
  const hiddenAttentionWorkers: ThreadNavigationItem[] = [];
  if (coordinatorIds.size === 0) {
    return { threads, hiddenProjectWorkers, hiddenAttentionWorkers, coordinatorWorkerCounts };
  }
  const hidden = new Map<string, { working: number; attention: number }>();
  const listed: ThreadNavigationItem[] = [];
  for (const thread of threads) {
    const coordinatorId = thread.coordinatorThreadId;
    const isCoordinatorRow = thread.coordinator === true || thread.projectConversation === true;
    const isManagedWorker =
      !isCoordinatorRow &&
      coordinatorId !== undefined &&
      coordinatorIds.has(coordinatorId) &&
      thread.shelf !== "completed";
    if (isManagedWorker) {
      const facts = threadRowStatusInput(thread);
      if (facts.working || facts.attention) {
        const totals = coordinatorWorkerCounts.get(coordinatorId) ?? { working: 0, attention: 0 };
        if (facts.working) totals.working += 1;
        if (facts.attention) totals.attention += 1;
        coordinatorWorkerCounts.set(coordinatorId, totals);
      }
    }
    if (
      isCoordinatorRow ||
      coordinatorId === undefined ||
      !coordinatorIds.has(coordinatorId) ||
      workerListingFor(settings, thread.projectId).sidebar
    ) {
      listed.push(thread);
      continue;
    }
    const projectConversation = conversations.has(coordinatorId);
    const facts = threadRowStatusInput(thread);
    if (thread.shelf === "completed") continue;
    if (facts.attention && thread.shelf === undefined) {
      hiddenAttentionWorkers.push(thread);
    }
    const ownerProjectId = projectConversationProjectById.get(coordinatorId) ?? thread.projectId;
    if (projectConversation && ownerProjectId !== undefined) {
      const projectCounts = hiddenProjectWorkers.get(ownerProjectId) ?? {
        working: 0,
        attention: 0,
      };
      if (facts.working) projectCounts.working += 1;
      if (facts.attention) projectCounts.attention += 1;
      hiddenProjectWorkers.set(ownerProjectId, projectCounts);
    }
    const counts = hidden.get(coordinatorId) ?? { working: 0, attention: 0 };
    if (facts.working) counts.working += 1;
    if (facts.attention) counts.attention += 1;
    hidden.set(coordinatorId, counts);
  }
  const needsAnnotation = hidden.size > 0 || coordinatorWorkerCounts.size > 0;
  return {
    threads:
      listed.length === threads.length && !needsAnnotation
        ? threads
        : listed.map((thread) => {
            const counts = hidden.get(thread.threadId);
            const totalCounts = coordinatorWorkerCounts.get(thread.threadId);
            if (counts === undefined && totalCounts === undefined) return thread;
            return {
              ...thread,
              ...(counts === undefined ? {} : { hiddenWorkers: counts }),
              ...(totalCounts === undefined ? {} : { workerCounts: totalCounts }),
            };
          }),
    hiddenProjectWorkers,
    hiddenAttentionWorkers,
    coordinatorWorkerCounts,
  };
}

/**
 * The rows the coordinator filter lists, out of those the sidebar lists: each
 * coordinator, and each worker a coordinator started. Whether a worker is
 * among the sidebar's rows at all is Show workers' business, decided before
 * this, so a hidden worker still counts on its coordinator's row.
 */
export function coordinatorThreads(
  threads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<ThreadNavigationItem> {
  return threads.filter(
    (thread) =>
      thread.coordinator === true ||
      thread.projectConversation === true ||
      thread.coordinatorThreadId !== undefined,
  );
}

/**
 * Applies the independent sidebar visibility toggles (Project conversations
 * and Named coordinators) alongside Only coordinators. Worker listing has
 * already been decided by {@link sidebarThreadsWithWorkers} using each
 * worker's destination Project and overrides:
 * - Hiding either parent never opts the person into unlisted worker rows.
 * - With worker listing on and a parent hidden, each eligible worker remains
 *   listed once with its owner context (`coordinatorTitle`).
 */
export function filterSidebarCoordinatorThreads(
  threads: ReadonlyArray<ThreadNavigationItem>,
  options: {
    readonly onlyCoordinators: boolean;
    readonly showProjectConversations: boolean;
    readonly showNamedCoordinators: boolean;
  },
): ReadonlyArray<ThreadNavigationItem> {
  const { onlyCoordinators, showProjectConversations, showNamedCoordinators } = options;
  if (!onlyCoordinators && showProjectConversations && showNamedCoordinators) {
    return threads;
  }
  return threads.filter((thread) => {
    const isProjectConversation = thread.projectConversation === true;
    const isNamedCoordinator = thread.coordinator === true && !isProjectConversation;
    const isWorker =
      thread.coordinatorThreadId !== undefined && !isProjectConversation && !isNamedCoordinator;
    if (isProjectConversation && !showProjectConversations) return false;
    if (isNamedCoordinator && !showNamedCoordinators) return false;
    if (onlyCoordinators && !isProjectConversation && !isNamedCoordinator && !isWorker) {
      return false;
    }
    return true;
  });
}
