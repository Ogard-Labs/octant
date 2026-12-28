import {
  DEFAULT_PROJECT_VIEW_FILTERS,
  type ProjectViewFilters,
} from "@octant/contracts/project-view";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  MAX_THREAD_FOLDERS_PER_MODE,
  type ThreadFolder,
  type ThreadFolderAssignmentSource,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderId,
  type ThreadFolderMembership,
  type ThreadFolderMoveDirection,
  type ThreadFolderProposal,
  type ThreadFolderProposalGroup,
  type ThreadFolderRelatedSuggestion,
  type ThreadFolderRule,
  type ThreadFolderRulePreviewResponse,
  type ThreadFolderState,
  type ThreadFolderUndoSnapshot,
  type ThreadFolderUndoToken,
} from "@octant/contracts/thread-folders";
import { filterProjectViewThreads, type ProjectViewThreadLike } from "./projectViewPolicy";

export interface ThreadFolderCandidateThread extends ProjectViewThreadLike {
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly environmentId?: string;
  readonly branch?: string;
  readonly pinned?: boolean;
}

export type ThreadFolderPolicyResult<T> =
  | ({ readonly ok: true } & T)
  | {
      readonly ok: false;
      readonly reason:
        | "folder-not-found"
        | "folder-limit-reached"
        | "empty-folder-name"
        | "mode-mismatch";
    };

const STOPWORDS = new Set([
  "with",
  "from",
  "that",
  "this",
  "into",
  "about",
  "after",
  "before",
  "when",
  "where",
  "while",
  "their",
  "there",
  "these",
  "those",
  "thread",
  "threads",
  "update",
  "check",
  "make",
  "work",
  "code",
  "chat",
  "task",
]);

export function defaultThreadFolderState(mode: ThreadRoute): ThreadFolderState {
  return {
    mode,
    folders: [],
    memberships: [],
    version: 0 as AggregateVersion,
  };
}

/**
 * Canonical folder order: pinned folders sit above unpinned folders, and each
 * group preserves its relative `order`. Indices are normalized to `0..n-1`.
 */
export function sortThreadFolders(
  folders: ReadonlyArray<ThreadFolder>,
): ReadonlyArray<ThreadFolder> {
  return [...folders]
    .sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      if (left.order !== right.order) return left.order - right.order;
      return (
        left.createdAt.localeCompare(right.createdAt) ||
        String(left.id).localeCompare(String(right.id))
      );
    })
    .map((folder, index) => (folder.order === index ? folder : { ...folder, order: index }));
}

export function createThreadFolder(
  state: ThreadFolderState,
  input: {
    readonly id: ThreadFolderId;
    readonly name: string;
    readonly icon?: ThreadFolderIcon;
    readonly colour?: ThreadFolderColour;
    readonly pinned?: boolean;
    readonly rule?: ThreadFolderRule;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState; readonly folder: ThreadFolder }> {
  const trimmedName = input.name.trim();
  if (trimmedName.length === 0) {
    return { ok: false, reason: "empty-folder-name" };
  }
  if (state.folders.length >= MAX_THREAD_FOLDERS_PER_MODE) {
    return { ok: false, reason: "folder-limit-reached" };
  }
  const folder: ThreadFolder = {
    id: input.id,
    mode: state.mode,
    name: trimmedName,
    icon: input.icon ?? DEFAULT_THREAD_FOLDER_ICON,
    colour: input.colour ?? DEFAULT_THREAD_FOLDER_COLOUR,
    pinned: input.pinned ?? false,
    order: state.folders.length,
    ...(input.rule === undefined ? {} : { rule: input.rule }),
    createdAt: input.now,
    updatedAt: input.now,
  };
  const folders = sortThreadFolders([...state.folders, folder]);
  const stored = folders.find((candidate) => String(candidate.id) === String(folder.id)) ?? folder;
  return {
    ok: true,
    state: {
      ...state,
      folders,
    },
    folder: stored,
  };
}

export function updateThreadFolder(
  state: ThreadFolderState,
  input: {
    readonly folderId: ThreadFolderId;
    readonly name?: string;
    readonly icon?: ThreadFolderIcon;
    readonly colour?: ThreadFolderColour;
    readonly pinned?: boolean;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState; readonly folder: ThreadFolder }> {
  const existing = state.folders.find((folder) => String(folder.id) === String(input.folderId));
  if (existing === undefined) {
    return { ok: false, reason: "folder-not-found" };
  }
  const nextName = input.name === undefined ? existing.name : input.name.trim();
  if (nextName.length === 0) {
    return { ok: false, reason: "empty-folder-name" };
  }
  const updated: ThreadFolder = {
    ...existing,
    name: nextName,
    icon: input.icon ?? existing.icon,
    colour: input.colour ?? existing.colour,
    pinned: input.pinned ?? existing.pinned,
    updatedAt: input.now,
  };
  const folders = sortThreadFolders(
    state.folders.map((folder) =>
      String(folder.id) === String(input.folderId) ? updated : folder,
    ),
  );
  const stored =
    folders.find((candidate) => String(candidate.id) === String(input.folderId)) ?? updated;
  return {
    ok: true,
    state: {
      ...state,
      folders,
    },
    folder: stored,
  };
}

export function togglePinFolder(
  state: ThreadFolderState,
  input: {
    readonly folderId: ThreadFolderId;
    readonly pinned?: boolean;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState; readonly folder: ThreadFolder }> {
  const existing = state.folders.find((folder) => String(folder.id) === String(input.folderId));
  if (existing === undefined) {
    return { ok: false, reason: "folder-not-found" };
  }
  return updateThreadFolder(state, {
    folderId: input.folderId,
    pinned: input.pinned ?? !existing.pinned,
    now: input.now,
  });
}

export function reorderFolders(
  state: ThreadFolderState,
  input: {
    readonly orderedFolderIds: ReadonlyArray<ThreadFolderId>;
    readonly now: UtcTimestamp;
  },
): ThreadFolderState {
  const byId = new Map(state.folders.map((folder) => [String(folder.id), folder]));
  const seen = new Set<string>();
  const ordered: ThreadFolder[] = [];
  for (const id of input.orderedFolderIds) {
    const key = String(id);
    if (seen.has(key)) continue;
    const folder = byId.get(key);
    if (folder === undefined) continue;
    seen.add(key);
    ordered.push(folder);
  }
  for (const folder of sortThreadFolders(state.folders)) {
    const key = String(folder.id);
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(folder);
  }
  const indexed = ordered.map((folder, index) =>
    folder.order === index ? folder : { ...folder, order: index, updatedAt: input.now },
  );
  return {
    ...state,
    folders: sortThreadFolders(indexed),
  };
}

export function moveFolder(
  state: ThreadFolderState,
  input: {
    readonly folderId: ThreadFolderId;
    readonly direction: ThreadFolderMoveDirection;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState; readonly moved: boolean }> {
  const sorted = sortThreadFolders(state.folders);
  const currentIndex = sorted.findIndex((folder) => String(folder.id) === String(input.folderId));
  if (currentIndex === -1) {
    return { ok: false, reason: "folder-not-found" };
  }
  const current = sorted[currentIndex];
  if (current === undefined) {
    return { ok: false, reason: "folder-not-found" };
  }
  const targetIndex = input.direction === "up" ? currentIndex - 1 : currentIndex + 1;
  const neighbor = sorted[targetIndex];
  if (neighbor === undefined || neighbor.pinned !== current.pinned) {
    return { ok: true, state: { ...state, folders: sorted }, moved: false };
  }
  const reordered = [...sorted];
  reordered[currentIndex] = neighbor;
  reordered[targetIndex] = current;
  return {
    ok: true,
    state: reorderFolders(state, {
      orderedFolderIds: reordered.map((folder) => folder.id),
      now: input.now,
    }),
    moved: true,
  };
}

/**
 * Deletes a folder and returns all of its threads to unfiled. Never deletes
 * threads or alters thread state.
 */
export function deleteFolder(
  state: ThreadFolderState,
  folderId: ThreadFolderId,
): ThreadFolderPolicyResult<{
  readonly state: ThreadFolderState;
  readonly releasedThreadIds: ReadonlyArray<string>;
}> {
  const exists = state.folders.some((folder) => String(folder.id) === String(folderId));
  if (!exists) {
    return { ok: false, reason: "folder-not-found" };
  }
  const releasedThreadIds: string[] = [];
  const memberships: ThreadFolderMembership[] = [];
  for (const entry of state.memberships) {
    if (String(entry.folderId) === String(folderId)) {
      releasedThreadIds.push(entry.threadId);
    } else {
      memberships.push(entry);
    }
  }
  const folders = sortThreadFolders(
    state.folders.filter((folder) => String(folder.id) !== String(folderId)),
  );
  return {
    ok: true,
    state: {
      ...state,
      folders,
      memberships,
    },
    releasedThreadIds,
  };
}

/**
 * Assigns a thread to a single folder, replacing any existing folder
 * membership so every thread belongs to at most one folder.
 */
export function assignThread(
  state: ThreadFolderState,
  input: {
    readonly threadId: string;
    readonly folderId: ThreadFolderId;
    readonly assignedBy: ThreadFolderAssignmentSource;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState }> {
  const exists = state.folders.some((folder) => String(folder.id) === String(input.folderId));
  if (!exists) {
    return { ok: false, reason: "folder-not-found" };
  }
  const withoutThread = state.memberships.filter((entry) => entry.threadId !== input.threadId);
  const nextMembership: ThreadFolderMembership = {
    threadId: input.threadId,
    folderId: input.folderId,
    assignedBy: input.assignedBy,
    assignedAt: input.now,
  };
  return {
    ok: true,
    state: {
      ...state,
      memberships: [...withoutThread, nextMembership],
    },
  };
}

export function assignThreads(
  state: ThreadFolderState,
  input: {
    readonly threadIds: ReadonlyArray<string>;
    readonly folderId: ThreadFolderId;
    readonly assignedBy: ThreadFolderAssignmentSource;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState }> {
  const exists = state.folders.some((folder) => String(folder.id) === String(input.folderId));
  if (!exists) {
    return { ok: false, reason: "folder-not-found" };
  }
  const uniqueIds = [...new Set(input.threadIds)];
  const movingSet = new Set(uniqueIds);
  const kept = state.memberships.filter((entry) => !movingSet.has(entry.threadId));
  const added: ReadonlyArray<ThreadFolderMembership> = uniqueIds.map((threadId) => ({
    threadId,
    folderId: input.folderId,
    assignedBy: input.assignedBy,
    assignedAt: input.now,
  }));
  return {
    ok: true,
    state: {
      ...state,
      memberships: [...kept, ...added],
    },
  };
}

/** Removes a thread from its folder, returning it to unfiled. */
export function removeThread(state: ThreadFolderState, threadId: string): ThreadFolderState {
  const next = state.memberships.filter((entry) => entry.threadId !== threadId);
  if (next.length === state.memberships.length) return state;
  return {
    ...state,
    memberships: next,
  };
}

export function saveFolderRule(
  state: ThreadFolderState,
  input: {
    readonly folderId: ThreadFolderId;
    readonly rule: ThreadFolderRule | null;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState; readonly folder: ThreadFolder }> {
  const existing = state.folders.find((folder) => String(folder.id) === String(input.folderId));
  if (existing === undefined) {
    return { ok: false, reason: "folder-not-found" };
  }
  const updated: ThreadFolder =
    input.rule === null
      ? (() => {
          const { rule: _omitted, ...rest } = existing;
          return { ...rest, updatedAt: input.now };
        })()
      : { ...existing, rule: input.rule, updatedAt: input.now };
  const folders = sortThreadFolders(
    state.folders.map((folder) =>
      String(folder.id) === String(input.folderId) ? updated : folder,
    ),
  );
  const stored =
    folders.find((candidate) => String(candidate.id) === String(input.folderId)) ?? updated;
  return {
    ok: true,
    state: {
      ...state,
      folders,
    },
    folder: stored,
  };
}

export function hasFolderRuleCriteria(rule: ThreadFolderRule): boolean {
  return (
    rule.projectIds.length > 0 ||
    rule.environmentIds.length > 0 ||
    rule.statuses.length > 0 ||
    rule.activity !== "all" ||
    rule.branchPrefix !== undefined ||
    rule.titleContains !== undefined
  );
}

/**
 * Evaluates a folder rule against candidate threads by reusing Project View's
 * status and activity filtering plus folder-specific project, environment,
 * branch-prefix, and title predicates. A rule with no active criteria matches
 * nothing so turning on an empty rule never sweeps the entire sidebar.
 */
export function matchFolderRule<T extends ThreadFolderCandidateThread>(
  rule: ThreadFolderRule,
  threads: ReadonlyArray<T>,
  now: Date = new Date(),
): ReadonlyArray<T> {
  if (!hasFolderRuleCriteria(rule)) return [];

  const viewFilters: ProjectViewFilters = {
    ...DEFAULT_PROJECT_VIEW_FILTERS,
    environmentIds: [...rule.environmentIds],
    activity: rule.activity,
    ...(rule.activityRange === undefined ? {} : { activityRange: rule.activityRange }),
    ...(rule.statuses.length === 0 ? {} : { statuses: [...rule.statuses] }),
  };

  const byView = filterProjectViewThreads(threads, viewFilters, now);
  const projectSet =
    rule.projectIds.length === 0 ? undefined : new Set(rule.projectIds.map((id) => String(id)));
  const envSet = rule.environmentIds.length === 0 ? undefined : new Set(rule.environmentIds);
  const branchPrefix = rule.branchPrefix?.trim().toLowerCase();
  const titleContains = rule.titleContains?.trim().toLowerCase();

  return byView.filter((thread) => {
    if (projectSet !== undefined) {
      if (thread.projectId === undefined || !projectSet.has(thread.projectId)) return false;
    }
    if (envSet !== undefined) {
      const envId = thread.environmentId ?? "local";
      if (!envSet.has(envId)) return false;
    }
    if (branchPrefix !== undefined && branchPrefix.length > 0) {
      if (thread.branch === undefined || !thread.branch.toLowerCase().startsWith(branchPrefix)) {
        return false;
      }
    }
    if (titleContains !== undefined && titleContains.length > 0) {
      if (!thread.title.toLowerCase().includes(titleContains)) {
        return false;
      }
    }
    return true;
  });
}

export function previewFolderRuleMatches(
  state: ThreadFolderState,
  input: {
    readonly folderId?: ThreadFolderId;
    readonly rule: ThreadFolderRule;
    readonly threads: ReadonlyArray<ThreadFolderCandidateThread>;
    readonly now?: Date;
  },
): ThreadFolderRulePreviewResponse {
  const matched = matchFolderRule(input.rule, input.threads, input.now);
  const membershipByThread = new Map(state.memberships.map((entry) => [entry.threadId, entry]));

  const matchingThreadIds: string[] = [];
  const newlyMatchedThreadIds: string[] = [];
  const alreadyInFolderThreadIds: string[] = [];
  const skippedManualThreadIds: string[] = [];
  const skippedPinnedThreadIds: string[] = [];

  for (const thread of matched) {
    matchingThreadIds.push(thread.threadId);
    const current = membershipByThread.get(thread.threadId);
    if (
      input.folderId !== undefined &&
      current !== undefined &&
      String(current.folderId) === String(input.folderId)
    ) {
      alreadyInFolderThreadIds.push(thread.threadId);
      continue;
    }
    if (thread.pinned === true) {
      skippedPinnedThreadIds.push(thread.threadId);
      continue;
    }
    if (current !== undefined && current.assignedBy === "manual") {
      skippedManualThreadIds.push(thread.threadId);
      continue;
    }
    newlyMatchedThreadIds.push(thread.threadId);
  }

  return {
    matchingThreadIds,
    newlyMatchedThreadIds,
    alreadyInFolderThreadIds,
    skippedManualThreadIds,
    skippedPinnedThreadIds,
  };
}

/**
 * Applies enabled folder rules in canonical folder order. Never moves pinned
 * threads out of Pinned and never overwrites threads filed manually.
 */
export function applyFolderRules(
  state: ThreadFolderState,
  threads: ReadonlyArray<ThreadFolderCandidateThread>,
  input: {
    readonly now: UtcTimestamp;
    readonly evaluationDate?: Date;
    readonly onlyFolderId?: ThreadFolderId;
  },
): {
  readonly state: ThreadFolderState;
  readonly filedThreadIds: ReadonlyArray<string>;
} {
  const sortedFolders = sortThreadFolders(state.folders);
  const evaluationDate = input.evaluationDate ?? new Date(Date.parse(input.now));
  const membershipByThread = new Map(state.memberships.map((entry) => [entry.threadId, entry]));
  const claimedInPass = new Set<string>();
  const filedThreadIds: string[] = [];
  let nextState = state;

  for (const folder of sortedFolders) {
    if (input.onlyFolderId !== undefined && String(folder.id) !== String(input.onlyFolderId)) {
      continue;
    }
    if (folder.rule === undefined || !folder.rule.enabled) continue;
    const matched = matchFolderRule(folder.rule, threads, evaluationDate);
    for (const thread of matched) {
      if (claimedInPass.has(thread.threadId)) continue;
      if (thread.pinned === true) continue;
      const existing = membershipByThread.get(thread.threadId);
      if (existing !== undefined && existing.assignedBy === "manual") continue;
      if (existing !== undefined && String(existing.folderId) === String(folder.id)) {
        claimedInPass.add(thread.threadId);
        continue;
      }
      const assigned = assignThread(nextState, {
        threadId: thread.threadId,
        folderId: folder.id,
        assignedBy: "rule",
        now: input.now,
      });
      if (assigned.ok) {
        nextState = assigned.state;
        membershipByThread.set(thread.threadId, {
          threadId: thread.threadId,
          folderId: folder.id,
          assignedBy: "rule",
          assignedAt: input.now,
        });
        claimedInPass.add(thread.threadId);
        filedThreadIds.push(thread.threadId);
      }
    }
  }

  return { state: nextState, filedThreadIds };
}

function extractTokens(text: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const part of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (part.length < 4 || STOPWORDS.has(part)) continue;
    tokens.add(part);
  }
  return tokens;
}

function branchGroupPrefix(branch: string | undefined): string | undefined {
  if (branch === undefined) return undefined;
  const trimmed = branch.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  const slashIndex = trimmed.indexOf("/");
  if (slashIndex > 0) return trimmed.slice(0, slashIndex + 1);
  return undefined;
}

/**
 * Produces confirmation-gated suggestions of unfiled threads related to a
 * folder by Project, branch prefix, or shared keywords. Never mutates state.
 */
export function suggestRelatedThreads(
  state: ThreadFolderState,
  input: {
    readonly folderId: ThreadFolderId;
    readonly threads: ReadonlyArray<ThreadFolderCandidateThread>;
    readonly limit?: number;
  },
): ThreadFolderPolicyResult<{
  readonly suggestions: ReadonlyArray<ThreadFolderRelatedSuggestion>;
}> {
  const folder = state.folders.find((candidate) => String(candidate.id) === String(input.folderId));
  if (folder === undefined) {
    return { ok: false, reason: "folder-not-found" };
  }

  const membershipByThread = new Map(state.memberships.map((entry) => [entry.threadId, entry]));
  const inFolderThreads = input.threads.filter((thread) => {
    const entry = membershipByThread.get(thread.threadId);
    return entry !== undefined && String(entry.folderId) === String(input.folderId);
  });

  const projectNames = new Map<string, string>();
  const branchPrefixes = new Set<string>();
  const topicTokens = new Set<string>(extractTokens(folder.name));

  for (const thread of inFolderThreads) {
    if (thread.projectId !== undefined) {
      projectNames.set(thread.projectId, thread.projectName ?? "this Project");
    }
    const prefix = branchGroupPrefix(thread.branch);
    if (prefix !== undefined) branchPrefixes.add(prefix);
    for (const token of extractTokens(thread.title)) topicTokens.add(token);
  }

  const scored: Array<{
    readonly threadId: string;
    readonly score: number;
    readonly reason: string;
  }> = [];

  for (const thread of input.threads) {
    if (thread.pinned === true) continue;
    if (membershipByThread.has(thread.threadId)) continue;

    let score = 0;
    let reason: string | undefined;

    if (thread.projectId !== undefined && projectNames.has(thread.projectId)) {
      score += 3;
      reason = `Same Project (${projectNames.get(thread.projectId) ?? thread.projectId})`;
    }

    const prefix = branchGroupPrefix(thread.branch);
    if (prefix !== undefined && branchPrefixes.has(prefix)) {
      score += 2;
      if (reason === undefined) {
        reason = `Matches branch prefix ${prefix}`;
      }
    }

    const sharedTopics = [...extractTokens(thread.title)].filter((token) => topicTokens.has(token));
    if (sharedTopics.length > 0) {
      score += sharedTopics.length;
      if (reason === undefined) {
        reason = `Matches topic "${sharedTopics[0]}"`;
      }
    }

    if (score > 0 && reason !== undefined) {
      scored.push({ threadId: thread.threadId, score, reason });
    }
  }

  scored.sort(
    (left, right) => right.score - left.score || left.threadId.localeCompare(right.threadId),
  );
  const limit = input.limit ?? 12;

  return {
    ok: true,
    suggestions: scored.slice(0, limit).map(({ threadId, reason }) => ({ threadId, reason })),
  };
}

/**
 * Applies an approved (and optionally user-edited) folder proposal and produces
 * an undo snapshot capturing the exact prior state.
 */
export function applyFolderProposal(
  state: ThreadFolderState,
  input: {
    readonly proposal: ThreadFolderProposal;
    readonly groups?: ReadonlyArray<ThreadFolderProposalGroup>;
    readonly allocateFolderId: () => ThreadFolderId;
    readonly undoToken: ThreadFolderUndoToken;
    readonly now: UtcTimestamp;
  },
): ThreadFolderPolicyResult<{
  readonly state: ThreadFolderState;
  readonly undoSnapshot: ThreadFolderUndoSnapshot;
  readonly createdFolderIds: ReadonlyArray<ThreadFolderId>;
  readonly assignedThreadIds: ReadonlyArray<string>;
}> {
  if (input.proposal.mode !== state.mode) {
    return { ok: false, reason: "mode-mismatch" };
  }

  const undoSnapshot: ThreadFolderUndoSnapshot = {
    undoToken: input.undoToken,
    mode: state.mode,
    summary: input.proposal.summary,
    previousFolders: [...state.folders],
    previousMemberships: [...state.memberships],
    createdAt: input.now,
  };

  const groups = input.groups ?? input.proposal.groups;
  let nextState = state;
  const createdFolderIds: ThreadFolderId[] = [];
  const assignedThreadIds: string[] = [];
  const placedThreads = new Set<string>();

  for (const group of groups) {
    const trimmedName = group.folderName.trim();
    if (trimmedName.length === 0) continue;
    const eligibleThreads = group.threadIds.filter((threadId) => !placedThreads.has(threadId));
    if (eligibleThreads.length === 0) continue;

    let targetFolder =
      group.folderId !== undefined
        ? nextState.folders.find((folder) => String(folder.id) === String(group.folderId))
        : undefined;

    if (targetFolder === undefined) {
      targetFolder = nextState.folders.find(
        (folder) => folder.name.trim().toLowerCase() === trimmedName.toLowerCase(),
      );
    }

    if (targetFolder === undefined) {
      const created = createThreadFolder(nextState, {
        id: input.allocateFolderId(),
        name: trimmedName,
        ...(group.icon === undefined ? {} : { icon: group.icon }),
        ...(group.colour === undefined ? {} : { colour: group.colour }),
        now: input.now,
      });
      if (!created.ok) {
        return created;
      }
      nextState = created.state;
      targetFolder = created.folder;
      createdFolderIds.push(created.folder.id);
    } else if (
      targetFolder.name !== trimmedName ||
      (group.icon !== undefined && group.icon !== targetFolder.icon) ||
      (group.colour !== undefined && group.colour !== targetFolder.colour)
    ) {
      const updated = updateThreadFolder(nextState, {
        folderId: targetFolder.id,
        name: trimmedName,
        ...(group.icon === undefined ? {} : { icon: group.icon }),
        ...(group.colour === undefined ? {} : { colour: group.colour }),
        now: input.now,
      });
      if (updated.ok) {
        nextState = updated.state;
        targetFolder = updated.folder;
      }
    }

    const assigned = assignThreads(nextState, {
      threadIds: eligibleThreads,
      folderId: targetFolder.id,
      assignedBy: "proposal",
      now: input.now,
    });
    if (!assigned.ok) {
      return assigned;
    }
    nextState = assigned.state;
    for (const threadId of eligibleThreads) {
      placedThreads.add(threadId);
      assignedThreadIds.push(threadId);
    }
  }

  return {
    ok: true,
    state: nextState,
    undoSnapshot,
    createdFolderIds,
    assignedThreadIds,
  };
}

export function restoreFolderUndoSnapshot(
  state: ThreadFolderState,
  snapshot: ThreadFolderUndoSnapshot,
): ThreadFolderPolicyResult<{ readonly state: ThreadFolderState }> {
  if (snapshot.mode !== state.mode) {
    return { ok: false, reason: "mode-mismatch" };
  }
  return {
    ok: true,
    state: {
      ...state,
      folders: sortThreadFolders(snapshot.previousFolders),
      memberships: [...snapshot.previousMemberships],
    },
  };
}
