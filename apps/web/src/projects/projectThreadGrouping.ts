import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectSummary } from "@octant/contracts/projects";
import type { ThreadNavigationItem } from "../shell/navigationModel";

/** Only active Code and Work Projects have a permanent Project conversation. */
export function isEligibleProjectConversationProject(
  project: Pick<ProjectSummary, "type" | "lifecycle">,
): boolean {
  return (
    project.lifecycle !== "archived" &&
    (project.type === THREAD_ROUTE.checkout || project.type === THREAD_ROUTE.folder)
  );
}

/** Deterministic non-host identifier for a read-only Projects-view conversation shortcut. */
export function projectConversationShortcutId(projectId: string): string {
  return `project-conversation:${projectId}`;
}

export interface CoordinatorScopeInfo {
  /** Distinct authorized Project IDs in recorded scope (home Project first). */
  readonly projectIds: ReadonlyArray<string>;
  /** Authorized Project names matching `projectIds`. */
  readonly projectNames: ReadonlyArray<string>;
  /** Approved extra folder names in scope, when present. */
  readonly folderNames: ReadonlyArray<string>;
  /** True only when recorded scope spans more than one distinct authorized Project. */
  readonly spansProjects: boolean;
  /** Compact scope label for multi-Project coordinators; undefined for single-Project ones. */
  readonly compactLabel: string | undefined;
}

/**
 * Resolves a named coordinator's recorded scope against the viewer's authorized
 * Projects. Permanent Project conversations always stay dedicated to their own
 * Project, and extra folders inside a single Project never move a coordinator
 * into Across Projects. Unauthorized or revoked Project IDs are omitted so
 * their names are never exposed.
 */
export function resolveCoordinatorScope(
  thread: Pick<
    ThreadNavigationItem,
    | "coordinator"
    | "projectConversation"
    | "projectId"
    | "coordinatorScopeProjectIds"
    | "coordinatorScopeFolders"
  >,
  authorizedProjectNames: ReadonlyMap<string, string>,
): CoordinatorScopeInfo {
  const folderNames = (thread.coordinatorScopeFolders ?? []).filter(
    (name) => name.trim().length > 0,
  );
  if (thread.coordinator !== true || thread.projectConversation === true) {
    return {
      projectIds: [],
      projectNames: [],
      folderNames: [],
      spansProjects: false,
      compactLabel: undefined,
    };
  }
  const rawIds: string[] = [];
  const seen = new Set<string>();
  const addId = (id: string | undefined) => {
    if (id === undefined || id === "" || seen.has(id)) return;
    seen.add(id);
    rawIds.push(id);
  };
  addId(thread.projectId);
  for (const id of thread.coordinatorScopeProjectIds ?? []) addId(id);
  const authorizedIds = rawIds.filter((id) => authorizedProjectNames.has(id));
  const projectNames = authorizedIds
    .map((id) => authorizedProjectNames.get(id))
    .filter((name): name is string => name !== undefined && name.trim().length > 0);
  const spansProjects = authorizedIds.length > 1;
  if (!spansProjects) {
    return {
      projectIds: authorizedIds,
      projectNames,
      folderNames,
      spansProjects: false,
      compactLabel: undefined,
    };
  }
  const head = projectNames.slice(0, 2).join(", ");
  const extraProjects = projectNames.length - 2;
  const projectPart =
    projectNames.length === 0
      ? `${String(authorizedIds.length)} Projects`
      : extraProjects > 0
        ? `${head} +${String(extraProjects)} more`
        : head;
  const folderPart =
    folderNames.length === 0
      ? undefined
      : `+${String(folderNames.length)} ${folderNames.length === 1 ? "folder" : "folders"}`;
  return {
    projectIds: authorizedIds,
    projectNames,
    folderNames,
    spansProjects: true,
    compactLabel: folderPart === undefined ? projectPart : `${projectPart} · ${folderPart}`,
  };
}

/** A mixed list can contain the same thread id in more than one kind. */
export function sidebarThreadKey(mode: string | undefined, threadId: string): string {
  return mode === undefined ? threadId : `${mode}:${threadId}`;
}

/**
 * Unambiguous mode-qualified identity for a worker's owning coordinator.
 * Defaults to the worker's own `mode` when `coordinatorMode` is unset so raw
 * thread IDs never collide across combined Code + Work lists.
 */
export function coordinatorOwnerKey(
  thread: Pick<ThreadNavigationItem, "mode" | "coordinatorMode" | "coordinatorThreadId">,
): string | undefined {
  if (thread.coordinatorThreadId === undefined) return undefined;
  return sidebarThreadKey(thread.coordinatorMode ?? thread.mode, thread.coordinatorThreadId);
}

export function projectThreadRowKey(thread: ThreadNavigationItem): string {
  return sidebarThreadKey(thread.mode, thread.navigationId ?? thread.threadId);
}

/**
 * Thread grouping shared by the Project sidebar and the Project Overview.
 *
 * Both surfaces answer the same question — which threads belong to this Project,
 * and which belong to no Project the mode knows about — so both ask it here. A
 * second implementation would let the two disagree about a thread whose
 * `projectId` names a Project the mode cannot see.
 */
export interface ProjectThreadGrouping {
  readonly byProjectId: ReadonlyMap<string, ReadonlyArray<ThreadNavigationItem>>;
  /** Threads with no Project, or whose Project this mode does not list. */
  readonly unfiled: ReadonlyArray<ThreadNavigationItem>;
}

export function groupThreadsByProject(
  threads: ReadonlyArray<ThreadNavigationItem>,
  projects: ReadonlyArray<{ readonly id: string }>,
  options?: { readonly foldWorkersUnderOwner?: boolean },
): ProjectThreadGrouping {
  const known = new Set(projects.map((project) => String(project.id)));
  const ownProjectIdFor = (thread: ThreadNavigationItem): string | undefined => {
    if (thread.projectId !== undefined && known.has(thread.projectId)) return thread.projectId;
    if (thread.coordinator === true && thread.projectConversation !== true) {
      return thread.coordinatorScopeProjectIds?.find((id) => known.has(id));
    }
    return undefined;
  };
  const ownerProjectById = new Map<string, string>();
  if (options?.foldWorkersUnderOwner === true) {
    for (const thread of threads) {
      if (
        thread.projectConversationShortcut !== true &&
        (thread.coordinator === true || thread.projectConversation === true)
      ) {
        const ownerProjectId = ownProjectIdFor(thread);
        if (ownerProjectId !== undefined) {
          ownerProjectById.set(sidebarThreadKey(thread.mode, thread.threadId), ownerProjectId);
        }
      }
    }
  }
  const byProjectId = new Map<string, ThreadNavigationItem[]>();
  const unfiled: ThreadNavigationItem[] = [];
  for (const thread of threads) {
    const ownerKey = coordinatorOwnerKey(thread);
    const ownerProjectId = ownerKey === undefined ? undefined : ownerProjectById.get(ownerKey);
    const projectId = ownerProjectId ?? ownProjectIdFor(thread);
    if (projectId === undefined || !known.has(projectId)) {
      unfiled.push(thread);
      continue;
    }
    const existing = byProjectId.get(projectId);
    if (existing === undefined) {
      byProjectId.set(projectId, [thread]);
    } else {
      existing.push(thread);
    }
  }
  return { byProjectId, unfiled };
}

/** The threads the sidebar nests under one Project, by the same rule. */
export function threadsInProject(
  threads: ReadonlyArray<ThreadNavigationItem>,
  projectId: string,
): ReadonlyArray<ThreadNavigationItem> {
  const id = String(projectId);
  return groupThreadsByProject(threads, [{ id }]).byProjectId.get(id) ?? [];
}

/**
 * One checkout a Project's threads run in, as the tree draws it.
 *
 * `primary` is the folder the Project is bound to. The host reports it as an
 * `existing-worktree` because it is a Git working tree it did not create, and
 * only a worktree the host made for a thread (`managed-worktree`) is another
 * place to work. A thread with no checkout chip has no branch to name, so its
 * group carries none.
 */
export interface CheckoutThreadGroup {
  readonly key: string;
  readonly kind: "primary" | "worktree";
  readonly branch?: string;
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
}

/**
 * Splits one Project's threads by the checkout they run in, or answers
 * `undefined` when there is nothing to split.
 *
 * A Project whose threads all share a checkout is the common case, and a
 * heading that only restates it on every Project is noise. The level exists
 * only where it separates something. Groups keep the order their first thread
 * arrived in, primary checkouts first, so the tree order the caller chose still
 * decides which thread leads.
 */
export function groupThreadsByCheckout(
  threads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<CheckoutThreadGroup> | undefined {
  const byKey = new Map<
    string,
    { readonly group: CheckoutThreadGroup; readonly members: ThreadNavigationItem[] }
  >();
  for (const thread of threads) {
    const chip = thread.checkoutChip;
    const key = chip === undefined ? "none" : `${chip.checkoutKind}\0${chip.label}`;
    const existing = byKey.get(key);
    if (existing !== undefined) {
      existing.members.push(thread);
      continue;
    }
    const members = [thread];
    byKey.set(key, {
      members,
      group: {
        key,
        kind: chip?.checkoutKind === "managed-worktree" ? "worktree" : "primary",
        ...(chip === undefined ? {} : { branch: chip.label }),
        threads: members,
      },
    });
  }
  if (byKey.size < 2) return undefined;
  const groups = [...byKey.values()].map((entry) => entry.group);
  return [
    ...groups.filter((group) => group.kind === "primary"),
    ...groups.filter((group) => group.kind === "worktree"),
  ];
}

/**
 * Orders threads by the recency the host already reports, newest first, and
 * falls back to the title so equal or missing timestamps stay stable. This is
 * the ordering the sidebar activity view uses; nothing here derives a timestamp
 * the host did not send.
 */
export function orderThreadsByRecency(
  threads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<ThreadNavigationItem> {
  return [...threads].sort((left, right) => {
    const leftUpdatedAt = left.updatedAt ?? "";
    const rightUpdatedAt = right.updatedAt ?? "";
    if (leftUpdatedAt !== rightUpdatedAt) return rightUpdatedAt.localeCompare(leftUpdatedAt);
    return left.title.localeCompare(right.title, undefined, { sensitivity: "base" });
  });
}

/**
 * A list with each follow-up-created thread moved directly under the thread
 * that suggested it, depth first. A thread whose parent is not in the list
 * stays where it was. `topLevel` is the list without the nested threads, so a
 * caller can group by checkout first and then re-attach each thread's
 * children, keeping a worktree child under its primary-checkout parent.
 */
export function nestFollowUpThreads(
  threads: ReadonlyArray<ThreadNavigationItem>,
  parentOf: ReadonlyMap<string, string>,
): {
  readonly topLevel: ReadonlyArray<ThreadNavigationItem>;
  readonly expand: (
    list: ReadonlyArray<ThreadNavigationItem>,
  ) => ReadonlyArray<ThreadNavigationItem>;
} {
  const present = new Set(threads.map((thread) => sidebarThreadKey(thread.mode, thread.threadId)));
  const childrenOf = new Map<string, ThreadNavigationItem[]>();
  const nested = new Set<string>();
  for (const thread of threads) {
    const parent = parentOf.get(thread.threadId);
    if (parent === undefined || parent === thread.threadId) continue;
    const parentKey = sidebarThreadKey(thread.mode, parent);
    if (!present.has(parentKey)) continue;
    nested.add(projectThreadRowKey(thread));
    const siblings = childrenOf.get(parentKey);
    if (siblings === undefined) childrenOf.set(parentKey, [thread]);
    else siblings.push(thread);
  }
  // Each row is emitted once, so a cycle of links cannot repeat it. Rows are
  // keyed as the list keys them so different hosts or kinds keep their own rows.
  const expand = (list: ReadonlyArray<ThreadNavigationItem>) => {
    const out: ThreadNavigationItem[] = [];
    const emitted = new Set<string>();
    const visit = (thread: ThreadNavigationItem) => {
      const key = projectThreadRowKey(thread);
      if (emitted.has(key)) return;
      emitted.add(key);
      out.push(thread);
      for (const child of childrenOf.get(sidebarThreadKey(thread.mode, thread.threadId)) ?? []) {
        visit(child);
      }
    };
    for (const thread of list) visit(thread);
    return out;
  };
  // A cycle of links has no root; its threads stay in place rather than vanish.
  const topLevel = threads.filter((thread) => !nested.has(projectThreadRowKey(thread)));
  const reachable = new Set(expand(topLevel).map(projectThreadRowKey));
  const orphaned = threads.filter((thread) => !reachable.has(projectThreadRowKey(thread)));
  return { topLevel: [...topLevel, ...orphaned], expand };
}

/** One coordinator and the open workers the tree folds under it. */
export interface CoordinatorThreadGroup {
  readonly coordinator: ThreadNavigationItem;
  readonly workers: ReadonlyArray<ThreadNavigationItem>;
}

/**
 * Splits multi-Project named coordinators (and any listed workers folded under
 * them) out of the per-Project thread list so each multi-Project coordinator
 * appears once in Across Projects above the Projects tree without duplicating
 * itself or its workers inside individual Projects below.
 */
export function splitAcrossProjectsCoordinators(
  threads: ReadonlyArray<ThreadNavigationItem>,
  authorizedProjectNames: ReadonlyMap<string, string>,
): {
  readonly acrossProjects: ReadonlyArray<CoordinatorThreadGroup>;
  readonly projectThreads: ReadonlyArray<ThreadNavigationItem>;
} {
  const acrossCoordinators = threads.filter(
    (thread) => resolveCoordinatorScope(thread, authorizedProjectNames).spansProjects,
  );
  if (acrossCoordinators.length === 0) {
    return { acrossProjects: [], projectThreads: threads };
  }
  const acrossKeys = new Set(
    acrossCoordinators.map((thread) => sidebarThreadKey(thread.mode, thread.threadId)),
  );
  const workersOf = new Map<string, ThreadNavigationItem[]>();
  const projectThreads: ThreadNavigationItem[] = [];
  for (const thread of threads) {
    const threadKey = sidebarThreadKey(thread.mode, thread.threadId);
    if (acrossKeys.has(threadKey) && thread.coordinator === true) continue;
    const ownerKey = coordinatorOwnerKey(thread);
    if (
      ownerKey !== undefined &&
      acrossKeys.has(ownerKey) &&
      thread.coordinator !== true &&
      thread.projectConversation !== true
    ) {
      const existing = workersOf.get(ownerKey);
      if (existing === undefined) workersOf.set(ownerKey, [thread]);
      else existing.push(thread);
      continue;
    }
    projectThreads.push(thread);
  }
  return {
    acrossProjects: acrossCoordinators.map((coordinator) => ({
      coordinator,
      workers: workersOf.get(sidebarThreadKey(coordinator.mode, coordinator.threadId)) ?? [],
    })),
    projectThreads,
  };
}

/**
 * Splits one Project's listed threads into its permanent Project conversation
 * (first when present), followed by its named single-Project coordinators,
 * each with its listed workers folded beneath it, and the rest.
 *
 * A read-only Project conversation shortcut (`projectConversationShortcut`)
 * never takes ownership of a worker. A worker whose owner is not listed here
 * stays an ordinary row so no eligible worker disappears when its owner is
 * hidden, archived, or settled.
 */
export function groupCoordinatorThreads(threads: ReadonlyArray<ThreadNavigationItem>): {
  readonly coordinators: ReadonlyArray<CoordinatorThreadGroup>;
  readonly others: ReadonlyArray<ThreadNavigationItem>;
} {
  const projectConversations = threads.filter((thread) => thread.projectConversation === true);
  const namedCoordinators = threads.filter(
    (thread) => thread.coordinator === true && thread.projectConversation !== true,
  );
  const coordinatorRows = [...projectConversations, ...namedCoordinators];
  if (coordinatorRows.length === 0) return { coordinators: [], others: threads };
  const ownerKeys = new Set(
    coordinatorRows
      .filter((thread) => thread.projectConversationShortcut !== true)
      .map((thread) => sidebarThreadKey(thread.mode, thread.threadId)),
  );
  const workersOf = new Map<string, ThreadNavigationItem[]>();
  const others: ThreadNavigationItem[] = [];
  for (const thread of threads) {
    if (thread.coordinator === true || thread.projectConversation === true) continue;
    const ownerKey = coordinatorOwnerKey(thread);
    if (ownerKey === undefined || !ownerKeys.has(ownerKey)) {
      others.push(thread);
      continue;
    }
    const workers = workersOf.get(ownerKey);
    if (workers === undefined) workersOf.set(ownerKey, [thread]);
    else workers.push(thread);
  }
  return {
    coordinators: coordinatorRows.map((coordinator) => ({
      coordinator,
      workers:
        coordinator.projectConversationShortcut === true
          ? []
          : (workersOf.get(sidebarThreadKey(coordinator.mode, coordinator.threadId)) ?? []),
    })),
    others,
  };
}
