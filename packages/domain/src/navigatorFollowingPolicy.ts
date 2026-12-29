import {
  LOCAL_HOST_ID,
  decodeNavigatorSavedSelectionId,
  type HostId,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorSavedAccessibleState,
  type NavigatorSavedEntry,
  type NavigatorSavedEntryState,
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
}

/**
 * Fail-closed scrubber for a cached/displayed briefing whenever access changes
 * or an entry is unfollowed.
 *
 * Strips every decision, blocker, and update referencing a selection, thread,
 * or Project that is no longer accessible to the reading window, and updates
 * `unavailableCount` / `staleCount` from the current live entries without
 * generating a new report.
 */
export function scrubNavigatorBriefing(input: ScrubNavigatorBriefingInput): {
  readonly briefing: NavigatorBriefing;
  readonly changed: boolean;
} {
  const { briefing, currentEntries } = input;
  const accessibleSelectionIds = new Set<string>();
  const accessibleProjectKeys = new Set<string>();
  const accessibleThreadKeys = new Set<string>();
  let unavailableCount = 0;
  let staleCount = 0;

  for (const entry of currentEntries) {
    if (entry.access === "accessible") {
      accessibleSelectionIds.add(String(entry.selectionId));
      accessibleProjectKeys.add(navigatorProjectScopeKey(entry.hostId, entry.projectId));
      if (entry.openTarget.kind === "thread") {
        accessibleThreadKeys.add(
          `${String(entry.openTarget.hostId)}:${entry.openTarget.mode}:${String(entry.openTarget.threadId)}`,
        );
      } else if (entry.openTarget.threadId !== undefined) {
        accessibleThreadKeys.add(
          `${String(entry.openTarget.hostId)}:${entry.openTarget.mode}:${String(entry.openTarget.threadId)}`,
        );
      }
    } else if (entry.state === "stale") {
      staleCount += 1;
    } else {
      unavailableCount += 1;
    }
  }

  let removedAny = false;

  const decisions: NavigatorBriefingDecision[] = [];
  for (const decision of briefing.decisions) {
    const originProjectKey = navigatorProjectScopeKey(
      decision.origin.hostId,
      decision.origin.projectId,
    );
    const remainingSources = decision.sourceSelectionIds.filter((id) =>
      accessibleSelectionIds.has(String(id)),
    );
    const originAccessible =
      accessibleProjectKeys.has(originProjectKey) &&
      (remainingSources.length > 0 ||
        accessibleThreadKeys.has(
          `${String(decision.origin.hostId)}:${decision.origin.mode}:${String(decision.origin.threadId)}`,
        ));
    if (!originAccessible || remainingSources.length === 0) {
      removedAny = true;
      continue;
    }
    if (remainingSources.length !== decision.sourceSelectionIds.length) {
      removedAny = true;
      decisions.push({ ...decision, sourceSelectionIds: remainingSources });
    } else {
      decisions.push(decision);
    }
  }

  const keepItem = (item: NavigatorBriefing["updates"][number]): boolean => {
    const kept =
      accessibleSelectionIds.has(String(item.selectionId)) &&
      accessibleProjectKeys.has(navigatorProjectScopeKey(item.hostId, item.projectId));
    if (!kept) removedAny = true;
    return kept;
  };

  const blockers = briefing.blockers.filter(keepItem);
  const updates = briefing.updates.filter(keepItem);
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
