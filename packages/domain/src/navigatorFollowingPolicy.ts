import {
  LOCAL_HOST_ID,
  decodeNavigatorSavedSelectionId,
  type HostId,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorBriefingItem,
  type NavigatorSavedAccessibleState,
  type NavigatorSavedEntry,
  type NavigatorSavedEntryState,
  type NavigatorSavedOwnerCoordinator,
  type NavigatorSavedSelectionId,
  type NavigatorSavedTarget,
  type ProjectId,
} from "@octant/contracts";

/**
 * Derive the stable canonical identity key for a saved Navigator selection.
 *
 * Keyed strictly by host, kind, mode, and durable ID (never by title), so two
 * Projects with identical thread titles stay distinct and permanent Project
 * conversations have one stable key before or after their thread is bound.
 */
export function navigatorSavedSelectionId(target: NavigatorSavedTarget): NavigatorSavedSelectionId {
  if (target.kind === "project-conversation") {
    return decodeNavigatorSavedSelectionId(
      `project-conversation:${String(target.hostId)}:${target.mode}:${String(target.projectId)}`,
    );
  }
  return decodeNavigatorSavedSelectionId(
    `thread:${String(target.hostId)}:${target.mode}:${String(target.threadId)}`,
  );
}

/** Stable key identifying a Project on one host for grouping and access checks. */
export function navigatorProjectScopeKey(hostId: HostId, projectId: ProjectId | null): string {
  return projectId === null
    ? `${String(hostId)}:no-project`
    : `${String(hostId)}:${String(projectId)}`;
}

const STATE_PRIORITY_RANK: Readonly<Record<NavigatorSavedEntryState, number>> = {
  "needs-you": 0,
  failed: 1,
  blocked: 2,
  working: 3,
  waiting: 4,
  paused: 5,
  finished: 6,
  idle: 7,
  settled: 8,
  stale: 9,
  unavailable: 10,
};

/**
 * Priority rank for ordering saved selections and Project groups: decisions
 * (`needs-you`) and actionable failures (`failed`, `blocked`) always come first.
 */
export function navigatorSavedStateRank(state: NavigatorSavedEntryState): number {
  return STATE_PRIORITY_RANK[state];
}

/**
 * True for states that must never be reported as completed or finished: stale
 * readings from an unreachable computer and revoked/unavailable selections.
 */
export function isStaleOrUnavailableState(state: NavigatorSavedEntryState): boolean {
  return state === "stale" || state === "unavailable";
}

/** True for states representing a completed or settled outcome. */
export function isCompletedOrSettledState(state: NavigatorSavedEntryState): boolean {
  return state === "finished" || state === "settled";
}

function parseTimestampMs(timestamp: string | undefined): number {
  if (timestamp === undefined) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(timestamp);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

type AccessibleEntry = Extract<NavigatorSavedEntry, { readonly access: "accessible" }>;
type UnavailableEntry = Extract<NavigatorSavedEntry, { readonly access: "unavailable" }>;

export function compareNavigatorSavedAccessibleEntries(
  left: AccessibleEntry,
  right: AccessibleEntry,
): number {
  const rankDiff = navigatorSavedStateRank(left.state) - navigatorSavedStateRank(right.state);
  if (rankDiff !== 0) return rankDiff;
  const decisionDiff = right.pendingDecisionCount - left.pendingDecisionCount;
  if (decisionDiff !== 0) return decisionDiff;
  const activityDiff =
    parseTimestampMs(right.updatedAt ?? right.savedAt) -
    parseTimestampMs(left.updatedAt ?? left.savedAt);
  if (activityDiff !== 0) return activityDiff;
  return String(left.selectionId).localeCompare(String(right.selectionId));
}

export interface NavigatorSavedProjectGroup {
  readonly key: string;
  readonly hostId: HostId;
  readonly hostName: string;
  readonly projectId: ProjectId | null;
  readonly projectName: string;
  readonly entries: ReadonlyArray<AccessibleEntry>;
  readonly topState: NavigatorSavedAccessibleState;
  readonly latestActivityMs: number;
}

export interface GroupedNavigatorSavedEntries {
  readonly groups: ReadonlyArray<NavigatorSavedProjectGroup>;
  readonly unavailable: ReadonlyArray<UnavailableEntry>;
  /**
   * True when entries include a non-local computer or span multiple hosts, so
   * the UI identifies the host beside each Project group.
   */
  readonly identifyHost: boolean;
}

/**
 * Group accessible saved selections by `(hostId, projectId)`, put Project
 * groups with decisions and actionable failures first, and isolate unavailable
 * or stale entries without leaking restricted Project names.
 */
export function groupNavigatorSavedEntries(
  entries: ReadonlyArray<NavigatorSavedEntry>,
): GroupedNavigatorSavedEntries {
  const accessible: AccessibleEntry[] = [];
  const unavailable: UnavailableEntry[] = [];
  for (const entry of entries) {
    if (entry.access === "accessible") accessible.push(entry);
    else unavailable.push(entry);
  }

  const hostIds = new Set<string>();
  let hasRemoteHost = false;
  for (const entry of entries) {
    const id = String(entry.target.hostId);
    hostIds.add(id);
    if (id !== String(LOCAL_HOST_ID)) hasRemoteHost = true;
  }

  const byProject = new Map<
    string,
    {
      readonly key: string;
      readonly hostId: HostId;
      readonly hostName: string;
      readonly projectId: ProjectId | null;
      readonly projectName: string;
      readonly entries: AccessibleEntry[];
    }
  >();

  for (const entry of accessible) {
    const key = navigatorProjectScopeKey(entry.hostId, entry.projectId);
    let bucket = byProject.get(key);
    if (bucket === undefined) {
      bucket = {
        key,
        hostId: entry.hostId,
        hostName: entry.hostName,
        projectId: entry.projectId,
        projectName: entry.projectName ?? "No Project",
        entries: [],
      };
      byProject.set(key, bucket);
    }
    bucket.entries.push(entry);
  }

  const groups: NavigatorSavedProjectGroup[] = [];
  for (const bucket of byProject.values()) {
    const sorted = [...bucket.entries].sort(compareNavigatorSavedAccessibleEntries);
    const first = sorted[0];
    if (first === undefined) continue;
    let latestActivityMs = Number.NEGATIVE_INFINITY;
    for (const item of sorted) {
      const ms = parseTimestampMs(item.updatedAt ?? item.savedAt);
      if (ms > latestActivityMs) latestActivityMs = ms;
    }
    groups.push({
      key: bucket.key,
      hostId: bucket.hostId,
      hostName: bucket.hostName,
      projectId: bucket.projectId,
      projectName: bucket.projectName,
      entries: sorted,
      topState: first.state,
      latestActivityMs,
    });
  }

  groups.sort((left, right) => {
    const rankDiff =
      navigatorSavedStateRank(left.topState) - navigatorSavedStateRank(right.topState);
    if (rankDiff !== 0) return rankDiff;
    const activityDiff = right.latestActivityMs - left.latestActivityMs;
    if (activityDiff !== 0) return activityDiff;
    const nameDiff = left.projectName.localeCompare(right.projectName);
    if (nameDiff !== 0) return nameDiff;
    return left.key.localeCompare(right.key);
  });

  const sortedUnavailable = [...unavailable].sort((left, right) => {
    const rankDiff = navigatorSavedStateRank(left.state) - navigatorSavedStateRank(right.state);
    if (rankDiff !== 0) return rankDiff;
    return (
      parseTimestampMs(right.savedAt) - parseTimestampMs(left.savedAt) ||
      String(left.selectionId).localeCompare(String(right.selectionId))
    );
  });

  return {
    groups,
    unavailable: sortedUnavailable,
    identifyHost: hasRemoteHost || hostIds.size > 1,
  };
}

/**
 * Deduplicate pending decisions by canonical `decisionId`.
 *
 * When a worker is followed directly AND also owned by a followed coordinator,
 * both paths discover the same underlying request; this merges their
 * `sourceSelectionIds` and preserves `origin` pointing to the worker/thread
 * that owns the original request so the decision counts once.
 */
export function deduplicateNavigatorDecisions(
  decisions: ReadonlyArray<NavigatorBriefingDecision>,
): ReadonlyArray<NavigatorBriefingDecision> {
  const byId = new Map<string, NavigatorBriefingDecision>();
  for (const candidate of decisions) {
    const existing = byId.get(candidate.decisionId);
    if (existing === undefined) {
      byId.set(candidate.decisionId, {
        ...candidate,
        sourceSelectionIds: uniqueSelectionIds(candidate.sourceSelectionIds),
      });
      continue;
    }
    const mergedSources = uniqueSelectionIds([
      ...existing.sourceSelectionIds,
      ...candidate.sourceSelectionIds,
    ]);
    const ownerCoordinator = existing.ownerCoordinator ?? candidate.ownerCoordinator;
    byId.set(candidate.decisionId, {
      ...existing,
      ...(ownerCoordinator === undefined ? {} : { ownerCoordinator }),
      sourceSelectionIds: mergedSources,
    });
  }

  return [...byId.values()].sort(
    (left, right) =>
      parseTimestampMs(left.requestedAt) - parseTimestampMs(right.requestedAt) ||
      left.decisionId.localeCompare(right.decisionId),
  );
}

function uniqueSelectionIds(
  ids: ReadonlyArray<NavigatorSavedSelectionId>,
): ReadonlyArray<NavigatorSavedSelectionId> {
  const seen = new Set<string>();
  const out: NavigatorSavedSelectionId[] = [];
  for (const id of ids) {
    const key = String(id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  return out;
}

export interface ScrubNavigatorBriefingInput {
  readonly briefing: NavigatorBriefing;
  /** Currently live-accessible saved selection entries. */
  readonly currentEntries: ReadonlyArray<NavigatorSavedEntry>;
  /**
   * All Project scope keys (`navigatorProjectScopeKey(hostId, projectId)`)
   * currently accessible to the reading window — including Projects of workers
   * owned by a followed coordinator even when those workers are not directly
   * followed. When omitted, defaults to Projects of accessible `currentEntries`.
   */
  readonly accessibleProjectKeys?: ReadonlySet<string>;
  /**
   * All live accessible thread keys (`${hostId}:${mode}:${threadId}`) visible
   * to the reading window. When provided, every cached decision's `origin`
   * thread and optional `ownerCoordinator` thread are revalidated against this
   * live set.
   */
  readonly accessibleThreadKeys?: ReadonlySet<string>;
  /**
   * Live authorized pending decision IDs visible to the reading window across
   * its currently followed selections. When provided, any cached decision whose
   * ID is no longer live-authorized is dropped immediately.
   */
  readonly liveDecisionIds?: ReadonlySet<string>;
  /**
   * Live authorized `ownerCoordinator` by thread key (`${hostId}:${mode}:${threadId}`),
   * used to revalidate or strip `ownerCoordinator` metadata on cached decisions
   * whenever a coordinator or its Project is revoked.
   */
  readonly liveOwnerCoordinatorByThreadKey?: ReadonlyMap<
    string,
    NavigatorSavedOwnerCoordinator | undefined
  >;
  /**
   * Freshly derived briefing items computed strictly from the caller's live
   * authorized snapshot, keyed by `selectionId`. Used to replace derived
   * coordinator or thread text (`progress`, `whatChanged`, `blockedBy`,
   * `nextStepOwner`) whenever a referenced worker, coordinator, Project, or
   * decision is revoked or removed.
   */
  readonly liveItemsBySelectionId?: ReadonlyMap<string, NavigatorBriefingItem>;
  /**
   * Selection IDs whose previously cached briefing item depended on a worker,
   * Project, or decision that is no longer authorized, so their cached item
   * must be replaced from `liveItemsBySelectionId` without generating a new
   * briefing timestamp.
   */
  readonly staleItemSelectionIds?: ReadonlySet<string>;
}

/**
 * Fail-closed scrubber for a cached/displayed briefing whenever access changes
 * or an entry is unfollowed.
 *
 * Revalidates every decision (`decisionId`, origin Project, origin thread,
 * remaining sources, and `ownerCoordinator`) and every briefing item against
 * the caller's live authorized snapshot, replacing any item whose derived
 * progress/blocker/next-step text depended on revoked work so zero restricted
 * titles, summaries, or questions can survive.
 */
export function scrubNavigatorBriefing(input: ScrubNavigatorBriefingInput): {
  readonly briefing: NavigatorBriefing;
  readonly changed: boolean;
} {
  const { briefing, currentEntries } = input;
  const accessibleSelectionIds = new Set<string>();
  const entryAccessibleProjectKeys = new Set<string>();
  const unavailableThreadKeys = new Set<string>();
  let unavailableCount = 0;
  let staleCount = 0;

  for (const entry of currentEntries) {
    if (entry.access === "accessible") {
      accessibleSelectionIds.add(String(entry.selectionId));
      entryAccessibleProjectKeys.add(navigatorProjectScopeKey(entry.hostId, entry.projectId));
    } else {
      if (entry.target.kind === "thread") {
        unavailableThreadKeys.add(
          `${String(entry.target.hostId)}:${entry.target.mode}:${String(entry.target.threadId)}`,
        );
      }
      if (entry.state === "stale") {
        staleCount += 1;
      } else {
        unavailableCount += 1;
      }
    }
  }

  const accessibleProjectKeys = input.accessibleProjectKeys ?? entryAccessibleProjectKeys;
  const accessibleThreadKeys = input.accessibleThreadKeys;
  const liveDecisionIds = input.liveDecisionIds;
  const liveOwnerByThread = input.liveOwnerCoordinatorByThreadKey;
  const liveItemsBySelectionId = input.liveItemsBySelectionId;
  const affectedSelectionIds = new Set<string>(input.staleItemSelectionIds ?? []);

  let removedAny = false;

  const decisions: NavigatorBriefingDecision[] = [];
  for (const decision of briefing.decisions) {
    const originProjectKey = navigatorProjectScopeKey(
      decision.origin.hostId,
      decision.origin.projectId,
    );
    const originThreadKey = `${String(decision.origin.hostId)}:${decision.origin.mode}:${String(decision.origin.threadId)}`;
    const remainingSources = decision.sourceSelectionIds.filter((id) =>
      accessibleSelectionIds.has(String(id)),
    );
    const projectAuthorized = accessibleProjectKeys.has(originProjectKey);
    const threadAuthorized =
      accessibleThreadKeys !== undefined
        ? accessibleThreadKeys.has(originThreadKey)
        : !unavailableThreadKeys.has(originThreadKey);
    const decisionAuthorized =
      liveDecisionIds === undefined || liveDecisionIds.has(decision.decisionId);

    if (
      !projectAuthorized ||
      !threadAuthorized ||
      !decisionAuthorized ||
      remainingSources.length === 0
    ) {
      removedAny = true;
      for (const sourceId of decision.sourceSelectionIds) {
        affectedSelectionIds.add(String(sourceId));
      }
      continue;
    }

    let nextOwner = decision.ownerCoordinator;
    let ownerChanged = false;
    if (decision.ownerCoordinator !== undefined) {
      const ownerThreadKey = `${String(decision.origin.hostId)}:${decision.origin.mode}:${String(decision.ownerCoordinator.threadId)}`;
      const ownerAuthorized =
        (accessibleThreadKeys !== undefined
          ? accessibleThreadKeys.has(ownerThreadKey)
          : !unavailableThreadKeys.has(ownerThreadKey)) &&
        (liveOwnerByThread === undefined ||
          (liveOwnerByThread.get(originThreadKey) !== undefined &&
            String(liveOwnerByThread.get(originThreadKey)?.threadId) ===
              String(decision.ownerCoordinator.threadId)));
      if (!ownerAuthorized) {
        nextOwner = undefined;
        ownerChanged = true;
        removedAny = true;
      } else {
        const liveOwner = liveOwnerByThread?.get(originThreadKey);
        if (liveOwner !== undefined && liveOwner.title !== decision.ownerCoordinator.title) {
          nextOwner = liveOwner;
          ownerChanged = true;
          removedAny = true;
        }
      }
    }

    const sourcesChanged = remainingSources.length !== decision.sourceSelectionIds.length;
    if (sourcesChanged) {
      removedAny = true;
      for (const sourceId of remainingSources) {
        affectedSelectionIds.add(String(sourceId));
      }
    }

    if (sourcesChanged || ownerChanged) {
      const { ownerCoordinator: _droppedOwner, ...rest } = decision;
      decisions.push({
        ...rest,
        ...(nextOwner === undefined ? {} : { ownerCoordinator: nextOwner }),
        sourceSelectionIds: remainingSources,
      });
    } else {
      decisions.push(decision);
    }
  }

  const reconcileItem = (
    item: NavigatorBriefingItem,
    requireBlocker: boolean,
  ): NavigatorBriefingItem | undefined => {
    const id = String(item.selectionId);
    const accessible =
      accessibleSelectionIds.has(id) &&
      accessibleProjectKeys.has(navigatorProjectScopeKey(item.hostId, item.projectId));
    if (!accessible) {
      removedAny = true;
      return undefined;
    }
    if (liveItemsBySelectionId !== undefined && affectedSelectionIds.has(id)) {
      const liveItem = liveItemsBySelectionId.get(id);
      if (liveItem === undefined) {
        removedAny = true;
        return undefined;
      }
      if (
        requireBlocker &&
        liveItem.state !== "failed" &&
        liveItem.state !== "blocked" &&
        liveItem.blockedBy === undefined
      ) {
        removedAny = true;
        return undefined;
      }
      if (!sameBriefingItemContent(item, liveItem)) {
        removedAny = true;
        return liveItem;
      }
    }
    return item;
  };

  const blockers: NavigatorBriefingItem[] = [];
  for (const item of briefing.blockers) {
    const next = reconcileItem(item, true);
    if (next !== undefined) blockers.push(next);
  }

  const updates: NavigatorBriefingItem[] = [];
  for (const item of briefing.updates) {
    const next = reconcileItem(item, false);
    if (next !== undefined) updates.push(next);
  }

  const countsChanged =
    unavailableCount !== briefing.unavailableCount || staleCount !== briefing.staleCount;
  const changed = removedAny || countsChanged;

  if (!changed) {
    return { briefing, changed: false };
  }

  return {
    changed: true,
    briefing: {
      generatedAt: briefing.generatedAt,
      decisions,
      blockers,
      updates,
      unavailableCount,
      staleCount,
      ...(removedAny || briefing.scrubbedForAccessChange === true
        ? { scrubbedForAccessChange: true as const }
        : {}),
    },
  };
}

function sameBriefingItemContent(
  left: NavigatorBriefingItem,
  right: NavigatorBriefingItem,
): boolean {
  return (
    left.title === right.title &&
    left.projectName === right.projectName &&
    left.state === right.state &&
    left.whatChanged === right.whatChanged &&
    left.blockedBy === right.blockedBy &&
    left.nextStepOwner === right.nextStepOwner &&
    left.progress?.text === right.progress?.text &&
    left.progress?.kind === right.progress?.kind
  );
}
