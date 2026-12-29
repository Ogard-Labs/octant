import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  MAX_ACTIVE_WORK_LINKS,
  MAX_NAVIGATOR_BRIEFING_DECISIONS,
  MAX_NAVIGATOR_SAVED_CANDIDATES,
  decodeNavigatorBriefing,
  decodeNavigatorResolveOpenResult,
  decodeNavigatorSavedCandidateList,
  decodeNavigatorSavedFollowingState,
  decodeThreadId,
  decodeUtcTimestamp,
  isThreadPendingRequest,
  type ActiveWorkIssue,
  type ActiveWorkPullRequest,
  type ActiveWorkRow,
  type AgentRunId,
  type CoordinatorProgressLine,
  type HostId,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorBriefingDecisionKind,
  type NavigatorBriefingItem,
  type NavigatorResolveOpenInput,
  type NavigatorResolveOpenResult,
  type NavigatorSavedAccessibleState,
  type NavigatorSavedCandidate,
  type NavigatorSavedCandidateList,
  type NavigatorSavedEntry,
  type NavigatorSavedEntryRole,
  type NavigatorSavedFollowingState,
  type NavigatorSavedOpenTarget,
  type NavigatorSavedOwnerCoordinator,
  type NavigatorSavedSelectionId,
  type NavigatorSavedTarget,
  type PendingRequestList,
  type ProjectId,
  type ThreadId,
  type ThreadPendingRequest,
  type WaitingAsk,
  type WindowId,
} from "@octant/contracts";
import {
  compareNavigatorSavedAccessibleEntries,
  deduplicateNavigatorDecisions,
  deriveCoordinatorProgress,
  navigatorProjectScopeKey,
  navigatorSavedSelectionId,
  navigatorSavedStateRank,
  scrubNavigatorBriefing,
  threadBoardGroup,
  type CoordinatorProgressThreadFacts,
} from "@octant/domain";
import { NavigatorAssistantServiceError } from "./navigatorAssistantService";
import {
  NavigatorSavedFollowingStoreError,
  type NavigatorSavedFollowingStore,
  type NavigatorSavedSelectionRecord,
} from "./navigatorSavedFollowingStore";

const MAX_CACHED_WINDOW_BRIEFINGS = 64;

export interface NavigatorFollowingProjectFacts {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: ThreadRoute;
  readonly lifecycle: string;
  readonly origin?: string | undefined;
  /** True only when the Project is active and this window may currently reach it. */
  readonly accessible: boolean;
}

export interface NavigatorFollowingThreadFacts {
  readonly threadId: ThreadId;
  readonly mode: ThreadRoute;
  readonly projectId: ProjectId | null;
  readonly title: string;
  readonly lifecycle: string;
  readonly coordinator: boolean;
  readonly projectConversation: boolean;
  readonly coordinatorThreadId?: ThreadId | undefined;
  readonly completedAt?: string | undefined;
  readonly completionConfirmed?: boolean | undefined;
  readonly executing?: boolean | undefined;
  readonly awaitingKind?: "approval" | "user-input" | undefined;
  readonly latestTurnFailed?: boolean | undefined;
  readonly hasFailingChecks?: boolean | undefined;
  readonly hasPendingChecks?: boolean | undefined;
  readonly limited?: boolean | undefined;
  readonly limitedResetsAt?: string | undefined;
  readonly interrupted?: boolean | undefined;
  readonly waitingSince?: string | undefined;
  readonly lastTurnCompletedAt?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly coordinatorProgress?: CoordinatorProgressLine | undefined;
  readonly pullRequests?: ReadonlyArray<ActiveWorkPullRequest> | undefined;
  readonly issues?: ReadonlyArray<ActiveWorkIssue> | undefined;
}

export interface NavigatorFollowingRemoteHost {
  readonly hostId: HostId;
  readonly name: string;
  readonly reach: "ready" | "stale" | "unavailable";
}

export interface NavigatorFollowingRemoteResolution {
  readonly access: "accessible" | "stale" | "unavailable";
  readonly hostName?: string | undefined;
  readonly role?: NavigatorSavedEntryRole | undefined;
  readonly projectName?: string | undefined;
  readonly title?: string | undefined;
  readonly state?: NavigatorSavedAccessibleState | undefined;
  readonly progress?: CoordinatorProgressLine | undefined;
  readonly updatedAt?: string | undefined;
  readonly resolvedThreadId?: ThreadId | undefined;
  readonly pullRequests?: ReadonlyArray<ActiveWorkPullRequest> | undefined;
  readonly issues?: ReadonlyArray<ActiveWorkIssue> | undefined;
}

export interface NavigatorFollowingRemoteCandidate {
  readonly hostId: HostId;
  readonly hostName: string;
  readonly mode: FolderBoundRoute;
  readonly projectId: ProjectId;
  readonly projectName?: string | undefined;
  readonly threadId: ThreadId;
  readonly role: NavigatorSavedEntryRole;
  readonly title: string;
  readonly state: NavigatorSavedAccessibleState;
  readonly progress?: CoordinatorProgressLine | undefined;
  readonly updatedAt?: string | undefined;
}

/**
 * Authoritative read-only host data needed to resolve saved selections,
 * recheck live access, deduplicate pending decisions, and synthesize on-demand
 * briefings without ever invoking a provider or model.
 */
export interface NavigatorSavedFollowingDataPort {
  readonly localHostId: HostId;
  readonly localHostName: () => string;
  readonly enabledModes: () => ReadonlyArray<ThreadRoute>;
  readonly listProjects: (
    windowId: WindowId,
  ) =>
    | Promise<ReadonlyArray<NavigatorFollowingProjectFacts>>
    | ReadonlyArray<NavigatorFollowingProjectFacts>;
  readonly listCodeThreads: (
    windowId: WindowId,
  ) =>
    | Promise<ReadonlyArray<NavigatorFollowingThreadFacts>>
    | ReadonlyArray<NavigatorFollowingThreadFacts>;
  readonly listWorkThreads: (
    windowId: WindowId,
  ) =>
    | Promise<ReadonlyArray<NavigatorFollowingThreadFacts>>
    | ReadonlyArray<NavigatorFollowingThreadFacts>;
  readonly listChatThreads: () => ReadonlyArray<NavigatorFollowingThreadFacts>;
  readonly projectConversationThreadId: (
    mode: FolderBoundRoute,
    projectId: ProjectId,
  ) => ThreadId | undefined;
  readonly listActiveWork: (
    windowId: WindowId,
  ) => Promise<ReadonlyArray<ActiveWorkRow>> | ReadonlyArray<ActiveWorkRow>;
  /** Must be strictly passive and side-effect-free (no second-opinion model calls). */
  readonly listPendingRequests: (
    windowId: WindowId,
  ) => Promise<PendingRequestList> | PendingRequestList;
  readonly listRemoteHosts?: () => ReadonlyArray<NavigatorFollowingRemoteHost>;
  readonly readRemoteSavedEntry?: (
    windowId: WindowId,
    hostId: HostId,
    target: NavigatorSavedTarget,
  ) => Promise<NavigatorFollowingRemoteResolution | undefined>;
  readonly listRemoteCandidates?: (
    windowId: WindowId,
  ) => Promise<ReadonlyArray<NavigatorFollowingRemoteCandidate>>;
}

/** Late-binding slot populated in `server.ts` after Work/Code/PendingRequests wire. */
export interface NavigatorSavedFollowingDataSlot {
  readonly bind: (port: NavigatorSavedFollowingDataPort) => void;
  readonly current: () => NavigatorSavedFollowingDataPort | undefined;
}

export function createNavigatorSavedFollowingDataSlot(): NavigatorSavedFollowingDataSlot {
  let bound: NavigatorSavedFollowingDataPort | undefined;
  return {
    bind: (port) => {
      bound = port;
    },
    current: () => bound,
  };
}

export interface NavigatorSavedFollowingServiceOptions {
  readonly store: NavigatorSavedFollowingStore;
  readonly data: () => NavigatorSavedFollowingDataPort | undefined;
  readonly clock?: () => string;
  readonly onChanged?: () => void;
}

interface CachedItemProvenance {
  readonly contributorThreadKeys: ReadonlyArray<string>;
  readonly contributorProjectKeys: ReadonlyArray<string>;
  readonly contributorDecisionIds: ReadonlyArray<string>;
}

interface CachedWindowBriefing {
  readonly briefing: NavigatorBriefing;
  readonly itemProvenance: ReadonlyMap<string, CachedItemProvenance>;
}

interface ResolvedSelectionContext {
  readonly entry: NavigatorSavedEntry;
  readonly decisions: ReadonlyArray<NavigatorBriefingDecision>;
  readonly briefingItem?: NavigatorBriefingItem;
  readonly provenance?: CachedItemProvenance;
}

interface LiveHostSnapshot {
  readonly port: NavigatorSavedFollowingDataPort;
  readonly localHostName: string;
  readonly enabledModeSet: ReadonlySet<ThreadRoute>;
  readonly projectsById: ReadonlyMap<string, NavigatorFollowingProjectFacts>;
  readonly threadsByKey: ReadonlyMap<string, NavigatorFollowingThreadFacts>;
  readonly workersByCoordinatorKey: ReadonlyMap<
    string,
    ReadonlyArray<NavigatorFollowingThreadFacts>
  >;
  readonly activeWorkByKey: ReadonlyMap<string, ActiveWorkRow>;
  readonly requestsByThreadKey: ReadonlyMap<string, ReadonlyArray<ThreadPendingRequest>>;
  readonly asksByThreadKey: ReadonlyMap<string, ReadonlyArray<WaitingAsk>>;
  readonly remoteHostsById: ReadonlyMap<string, NavigatorFollowingRemoteHost>;
}

interface LiveAuthorizationContext {
  readonly accessibleProjectKeys: ReadonlySet<string>;
  readonly accessibleThreadKeys: ReadonlySet<string>;
  readonly liveDecisionIds: ReadonlySet<string>;
  readonly liveOwnerCoordinatorByThreadKey: ReadonlyMap<
    string,
    NavigatorSavedOwnerCoordinator | undefined
  >;
  readonly liveItemsBySelectionId: ReadonlyMap<string, NavigatorBriefingItem>;
  readonly liveProvenanceBySelectionId: ReadonlyMap<string, CachedItemProvenance>;
}

/**
 * Authoritative host service for Navigator's explicit Saved following
 * selections and on-demand **Report back** briefings.
 *
 * Hard boundaries enforced here:
 * 1. Every read, save, browse, open recheck, and briefing rechecks live access
 *    on the host; revoked or inaccessible Projects and threads never expose
 *    titles, Project names, summaries, progress lines, or decisions.
 * 2. Reading or reopening Saved following never triggers a provider turn, model
 *    call, second-opinion review, or automatic briefing. Only explicit
 *    `requestBriefing` synthesizes a briefing, purely from host-verified facts.
 * 3. Any cached briefing is scoped strictly per calling window outside the
 *    append-only journal and revalidated/scrubbed in place against live
 *    authorized Projects, threads, coordinators, and pending requests whenever
 *    access changes or an entry is unfollowed.
 * 4. Works identically when experimental Bots are off and grants Navigator zero
 *    new authority over any Project, coordinator, or worker.
 */
export class NavigatorSavedFollowingService {
  readonly #store: NavigatorSavedFollowingStore;
  readonly #data: () => NavigatorSavedFollowingDataPort | undefined;
  readonly #clock: () => string;
  readonly #onChanged: (() => void) | undefined;
  readonly #cachedBriefings = new Map<string, CachedWindowBriefing>();

  constructor(options: NavigatorSavedFollowingServiceOptions) {
    this.#store = options.store;
    this.#data = options.data;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#onChanged = options.onChanged;
  }

  /**
   * Read all explicit Saved selections with live access rechecks and live
   * verified status, plus this window's previously requested briefing scrubbed
   * against current live access. Never generates a briefing or calls a model.
   */
  async readState(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    const snapshot = await this.#loadSnapshot(windowId);
    return await this.#buildStateSnapshot(windowId, snapshot);
  }

  /**
   * Explicitly follow an eligible ordinary thread, worker, named coordinator,
   * or permanent Project conversation without sending a message or starting
   * work. Verifies eligibility and live access before persisting.
   */
  async save(
    windowId: WindowId,
    target: NavigatorSavedTarget,
  ): Promise<NavigatorSavedFollowingState> {
    const snapshot = await this.#loadSnapshot(windowId, {
      includePendingRequests: false,
      includeActiveWork: true,
    });
    if (snapshot === undefined) {
      throw new NavigatorAssistantServiceError(
        "unavailable",
        "Navigator following is currently unavailable.",
      );
    }

    const canonical = await this.#authorizeAndCanonicalizeTarget(windowId, target, snapshot);
    try {
      this.#store.save({ target: canonical, savedAt: this.#clock() });
    } catch (error) {
      if (error instanceof NavigatorSavedFollowingStoreError) {
        throw new NavigatorAssistantServiceError(
          error.category === "limit"
            ? "conflict"
            : error.category === "invalid"
              ? "invalid"
              : "unavailable",
          error.message,
        );
      }
      throw new NavigatorAssistantServiceError("unavailable", "The selection could not be saved.");
    }
    this.#onChanged?.();
    return await this.readState(windowId);
  }

  /**
   * Unfollow a saved selection by opaque ID — allowed on accessible, stale, and
   * revoked/unavailable entries alike — without affecting the underlying work
   * and without requesting another report.
   */
  async remove(
    windowId: WindowId,
    selectionId: NavigatorSavedSelectionId,
  ): Promise<NavigatorSavedFollowingState> {
    try {
      const removed = this.#store.remove({ selectionId, removedAt: this.#clock() });
      if (removed) this.#onChanged?.();
    } catch (error) {
      if (error instanceof NavigatorSavedFollowingStoreError) {
        throw new NavigatorAssistantServiceError(
          error.category === "invalid" ? "invalid" : "unavailable",
          error.message,
        );
      }
      throw new NavigatorAssistantServiceError(
        "unavailable",
        "The selection could not be removed.",
      );
    }
    return await this.readState(windowId);
  }

  /** Clear all explicit Saved selections without touching Recent or underlying work. */
  async clear(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    try {
      const cleared = this.#store.clear({ clearedAt: this.#clock() });
      this.#cachedBriefings.clear();
      if (cleared) this.#onChanged?.();
    } catch {
      throw new NavigatorAssistantServiceError(
        "unavailable",
        "Saved selections could not be cleared.",
      );
    }
    return await this.readState(windowId);
  }

  /**
   * Explicitly synthesize a fresh on-demand briefing scoped strictly to the
   * requesting window's live authority. Never called automatically on open or
   * refresh; makes zero model calls.
   */
  async requestBriefing(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    const records = this.#store.list();
    if (records.length === 0) {
      this.#cachedBriefings.delete(String(windowId));
      return await this.readState(windowId);
    }
    const snapshot = await this.#loadSnapshot(windowId);
    if (snapshot === undefined) {
      throw new NavigatorAssistantServiceError(
        "unavailable",
        "Navigator briefing is currently unavailable.",
      );
    }

    const resolved = await Promise.all(
      records.map((record) => this.#resolveRecord(windowId, record, snapshot)),
    );
    const entries = resolved.map((item) => item.entry);
    const decisions = deduplicateNavigatorDecisions(
      resolved.flatMap((item) => item.decisions),
    ).slice(0, MAX_NAVIGATOR_BRIEFING_DECISIONS);

    const accessibleItems = resolved
      .flatMap((item) => (item.briefingItem === undefined ? [] : [item.briefingItem]))
      .sort(compareBriefingItems);

    const blockers = accessibleItems.filter(
      (item) => item.state === "failed" || item.state === "blocked" || item.blockedBy !== undefined,
    );

    let unavailableCount = 0;
    let staleCount = 0;
    for (const entry of entries) {
      if (entry.access === "unavailable") {
        if (entry.state === "stale") staleCount += 1;
        else unavailableCount += 1;
      }
    }

    const briefing = decodeNavigatorBriefing({
      generatedAt: decodeUtcTimestamp(this.#clock()),
      decisions,
      blockers,
      updates: accessibleItems,
      unavailableCount,
      staleCount,
    });

    const itemProvenance = new Map<string, CachedItemProvenance>();
    for (const item of resolved) {
      if (item.briefingItem !== undefined && item.provenance !== undefined) {
        itemProvenance.set(String(item.entry.selectionId), item.provenance);
      }
    }
    this.#setCachedBriefing(windowId, { briefing, itemProvenance });
    this.#onChanged?.();

    return decodeNavigatorSavedFollowingState({
      kind: "navigator-saved-following-state",
      entries,
      uniqueDecisionCount: decisions.length,
      briefing,
    });
  }

  /** Hide and discard this window's cached briefing without touching Saved selections. */
  async dismissBriefing(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    if (this.#cachedBriefings.delete(String(windowId))) {
      this.#onChanged?.();
    }
    return await this.readState(windowId);
  }

  /**
   * Perform an explicit live server access recheck right before opening a saved
   * selection or briefing decision. Refuses revoked, unreachable, or gone
   * targets and returns the freshly scrubbed state snapshot so open views never
   * navigate to stale/revoked content.
   */
  async resolveOpen(
    windowId: WindowId,
    input: NavigatorResolveOpenInput,
  ): Promise<NavigatorResolveOpenResult> {
    const snapshot = await this.#loadSnapshot(windowId);
    if (snapshot === undefined) {
      const stateSnapshot = await this.#buildStateSnapshot(windowId, undefined);
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-unavailable",
        state: "unavailable",
        reason: "Access unavailable",
        stateSnapshot,
      });
    }

    const { target, decisionId } = input;
    if (!snapshot.enabledModeSet.has(target.mode)) {
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-unavailable",
        state: "unavailable",
        reason: "Access unavailable",
        stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
      });
    }

    if (String(target.hostId) !== String(snapshot.port.localHostId)) {
      const host = snapshot.remoteHostsById.get(String(target.hostId));
      if (host === undefined || host.reach === "unavailable") {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "unavailable",
          reason: "Access unavailable",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      if (host.reach === "stale") {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "stale",
          reason: "Computer unreachable",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      const remoteTarget: NavigatorSavedTarget =
        target.kind === "project-conversation"
          ? {
              kind: "project-conversation",
              hostId: target.hostId,
              mode: target.mode,
              projectId: target.projectId,
            }
          : {
              kind: "thread",
              hostId: target.hostId,
              mode: target.mode,
              projectId: target.projectId,
              threadId: target.threadId,
            };
      const resolved = await snapshot.port.readRemoteSavedEntry?.(
        windowId,
        target.hostId,
        remoteTarget,
      );
      if (resolved === undefined || resolved.access === "unavailable") {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "unavailable",
          reason: "Access unavailable",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      if (resolved.access === "stale") {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "stale",
          reason: "Computer unreachable",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      const authorizedTarget: NavigatorSavedOpenTarget =
        target.kind === "project-conversation"
          ? {
              kind: "project-conversation",
              hostId: target.hostId,
              mode: target.mode,
              projectId: target.projectId,
              ...(resolved.resolvedThreadId === undefined
                ? target.threadId === undefined
                  ? {}
                  : { threadId: target.threadId }
                : { threadId: resolved.resolvedThreadId }),
            }
          : {
              kind: "thread",
              hostId: target.hostId,
              mode: target.mode,
              threadId: target.threadId,
              projectId: target.projectId,
              ...(target.requestId === undefined ? {} : { requestId: target.requestId }),
              ...(target.childRunId === undefined ? {} : { childRunId: target.childRunId }),
            };
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-authorized",
        openTarget: authorizedTarget,
      });
    }

    if (target.kind === "project-conversation") {
      const project = snapshot.projectsById.get(String(target.projectId));
      if (
        project === undefined ||
        !project.accessible ||
        project.type !== target.mode ||
        project.origin === "scratch"
      ) {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "unavailable",
          reason: "Access unavailable",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      const boundThreadId = snapshot.port.projectConversationThreadId(target.mode, project.id);
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-authorized",
        openTarget: {
          kind: "project-conversation",
          hostId: snapshot.port.localHostId,
          mode: target.mode,
          projectId: project.id,
          ...(boundThreadId === undefined ? {} : { threadId: boundThreadId }),
        },
      });
    }

    const thread = snapshot.threadsByKey.get(threadKey(target.mode, target.threadId));
    if (thread === undefined || !isAccessibleThreadLifecycle(thread)) {
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-unavailable",
        state: "unavailable",
        reason: "Access unavailable",
        stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
      });
    }
    const project =
      thread.projectId === null ? undefined : snapshot.projectsById.get(String(thread.projectId));
    if (thread.mode !== THREAD_ROUTE.text && (project === undefined || !project.accessible)) {
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-unavailable",
        state: "unavailable",
        reason: "Access unavailable",
        stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
      });
    }
    if (thread.projectId !== null && project !== undefined && !project.accessible) {
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-unavailable",
        state: "unavailable",
        reason: "Access unavailable",
        stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
      });
    }

    if (decisionId !== undefined) {
      const dummySelectionId = navigatorSavedSelectionId({
        kind: "thread",
        hostId: snapshot.port.localHostId,
        mode: thread.mode,
        projectId: thread.projectId,
        threadId: thread.threadId,
      });
      const directDecisions: NavigatorBriefingDecision[] = [];
      const projectName =
        project === undefined || project.origin === "scratch" ? undefined : project.name;
      this.#appendThreadDecisions(
        directDecisions,
        dummySelectionId,
        thread,
        snapshot,
        projectName,
        this.#resolveOwnerCoordinator(thread, snapshot),
      );
      const matched = directDecisions.find((candidate) => candidate.decisionId === decisionId);
      if (matched === undefined) {
        return decodeNavigatorResolveOpenResult({
          kind: "navigator-saved-open-unavailable",
          state: "unavailable",
          reason: "That request is no longer available.",
          stateSnapshot: await this.#buildStateSnapshot(windowId, snapshot),
        });
      }
      return decodeNavigatorResolveOpenResult({
        kind: "navigator-saved-open-authorized",
        openTarget: {
          kind: "thread",
          hostId: snapshot.port.localHostId,
          mode: thread.mode,
          threadId: thread.threadId,
          projectId: thread.projectId,
          ...(matched.origin.requestId === undefined
            ? target.requestId === undefined
              ? {}
              : { requestId: target.requestId }
            : { requestId: matched.origin.requestId }),
          ...(matched.origin.childRunId === undefined
            ? target.childRunId === undefined
              ? {}
              : { childRunId: target.childRunId }
            : { childRunId: matched.origin.childRunId }),
        },
      });
    }

    return decodeNavigatorResolveOpenResult({
      kind: "navigator-saved-open-authorized",
      openTarget: {
        kind: "thread",
        hostId: snapshot.port.localHostId,
        mode: thread.mode,
        threadId: thread.threadId,
        projectId: thread.projectId,
        ...(target.requestId === undefined ? {} : { requestId: target.requestId }),
        ...(target.childRunId === undefined ? {} : { childRunId: target.childRunId }),
      },
    });
  }

  /**
   * List eligible ordinary threads, workers, named coordinators, permanent
   * Project conversations, and reachable linked-computer threads that this
   * window can currently access, for Navigator's Browse picker. Never creates a
   * thread, starts a turn, or calls a model.
   */
  async listCandidates(windowId: WindowId): Promise<NavigatorSavedCandidateList> {
    const snapshot = await this.#loadSnapshot(windowId, {
      includePendingRequests: false,
      includeActiveWork: true,
    });
    if (snapshot === undefined) {
      return decodeNavigatorSavedCandidateList({
        kind: "navigator-saved-candidates",
        candidates: [],
      });
    }

    const candidates: NavigatorSavedCandidate[] = [];
    const seen = new Set<string>();

    // 1. Permanent Project conversations for every accessible non-scratch Code or Work Project,
    // even before any message is sent or conversation thread is created.
    for (const project of snapshot.projectsById.values()) {
      if (!project.accessible || project.origin === "scratch") continue;
      if (project.type !== THREAD_ROUTE.checkout && project.type !== THREAD_ROUTE.folder) continue;
      if (!snapshot.enabledModeSet.has(project.type)) continue;
      const target: NavigatorSavedTarget = {
        kind: "project-conversation",
        hostId: snapshot.port.localHostId,
        mode: project.type,
        projectId: project.id,
      };
      const selectionId = navigatorSavedSelectionId(target);
      if (seen.has(String(selectionId))) continue;
      seen.add(String(selectionId));

      const boundThreadId = snapshot.port.projectConversationThreadId(project.type, project.id);
      const thread =
        boundThreadId === undefined
          ? undefined
          : snapshot.threadsByKey.get(threadKey(project.type, boundThreadId));
      const { state, progress } = this.#evaluateAccessibleThread(
        project.type,
        thread,
        snapshot,
        true,
      );
      candidates.push({
        selectionId,
        target,
        role: "project-conversation",
        hostId: snapshot.port.localHostId,
        hostName: snapshot.localHostName,
        projectId: project.id,
        projectName: project.name,
        title: "Project conversation",
        state,
        ...(progress === undefined ? {} : { progress }),
        saved: this.#store.has(selectionId),
        ...(thread?.updatedAt === undefined
          ? {}
          : { updatedAt: decodeUtcTimestamp(thread.updatedAt) }),
      });
    }

    // 2. Accessible local threads (including interrupted Code threads), named coordinators, and workers.
    for (const thread of snapshot.threadsByKey.values()) {
      if (!isAccessibleThreadLifecycle(thread)) continue;
      if (!snapshot.enabledModeSet.has(thread.mode)) continue;
      if (thread.projectConversation) continue;
      const project =
        thread.projectId === null ? undefined : snapshot.projectsById.get(String(thread.projectId));
      if (thread.mode !== THREAD_ROUTE.text && (project === undefined || !project.accessible)) {
        continue;
      }
      if (thread.projectId !== null && project !== undefined && !project.accessible) {
        continue;
      }

      const target: NavigatorSavedTarget = {
        kind: "thread",
        hostId: snapshot.port.localHostId,
        mode: thread.mode,
        projectId: thread.projectId,
        threadId: thread.threadId,
      };
      const selectionId = navigatorSavedSelectionId(target);
      if (seen.has(String(selectionId))) continue;
      seen.add(String(selectionId));

      const role: NavigatorSavedEntryRole = thread.coordinator
        ? "coordinator"
        : thread.coordinatorThreadId !== undefined
          ? "worker"
          : "thread";
      const { state, progress } = this.#evaluateAccessibleThread(
        thread.mode,
        thread,
        snapshot,
        role === "coordinator",
      );
      const ownerCoordinator = this.#resolveOwnerCoordinator(thread, snapshot);
      candidates.push({
        selectionId,
        target,
        role,
        hostId: snapshot.port.localHostId,
        hostName: snapshot.localHostName,
        projectId: thread.projectId,
        ...(project === undefined || project.origin === "scratch"
          ? {}
          : { projectName: project.name }),
        title: cleanTitle(thread.title, "Untitled thread"),
        state,
        ...(progress === undefined ? {} : { progress }),
        ...(ownerCoordinator === undefined ? {} : { ownerCoordinator }),
        saved: this.#store.has(selectionId),
        ...(thread.updatedAt === undefined
          ? {}
          : { updatedAt: decodeUtcTimestamp(thread.updatedAt) }),
      });
    }

    // 3. Accessible threads on reachable linked computers (read-only peer list).
    if (snapshot.port.listRemoteCandidates !== undefined) {
      const remoteCandidates = await snapshot.port.listRemoteCandidates(windowId).catch(() => []);
      for (const remote of remoteCandidates) {
        if (!snapshot.enabledModeSet.has(remote.mode)) continue;
        const target: NavigatorSavedTarget = {
          kind: "thread",
          hostId: remote.hostId,
          mode: remote.mode,
          projectId: remote.projectId,
          threadId: remote.threadId,
        };
        const selectionId = navigatorSavedSelectionId(target);
        if (seen.has(String(selectionId))) continue;
        seen.add(String(selectionId));
        candidates.push({
          selectionId,
          target,
          role: remote.role,
          hostId: remote.hostId,
          hostName: cleanTitle(remote.hostName, "Linked computer"),
          projectId: remote.projectId,
          ...(remote.projectName === undefined ? {} : { projectName: remote.projectName }),
          title: cleanTitle(remote.title, "Untitled thread"),
          state: remote.state,
          ...(remote.progress === undefined ? {} : { progress: remote.progress }),
          saved: this.#store.has(selectionId),
          ...(remote.updatedAt === undefined
            ? {}
            : { updatedAt: decodeUtcTimestamp(remote.updatedAt) }),
        });
      }
    }

    const roleOrder: Readonly<Record<NavigatorSavedEntryRole, number>> = {
      "project-conversation": 0,
      coordinator: 1,
      thread: 2,
      worker: 3,
    };
    candidates.sort(
      (left, right) =>
        (left.projectName ?? "No Project").localeCompare(right.projectName ?? "No Project") ||
        left.hostName.localeCompare(right.hostName) ||
        roleOrder[left.role] - roleOrder[right.role] ||
        navigatorSavedStateRank(left.state) - navigatorSavedStateRank(right.state) ||
        left.title.localeCompare(right.title) ||
        String(left.selectionId).localeCompare(String(right.selectionId)),
    );

    return decodeNavigatorSavedCandidateList({
      kind: "navigator-saved-candidates",
      candidates: candidates.slice(0, MAX_NAVIGATOR_SAVED_CANDIDATES),
    });
  }

  /**
   * Filter window-local Recent threads against current live access so a revoked
   * Project never exposes its title in Recent either. Short-circuits when empty
   * and never queries pending requests or triggers model reviews.
   */
  async filterAccessibleRecent<
    T extends { readonly mode: FolderBoundRoute; readonly threadId: string },
  >(windowId: WindowId, recent: ReadonlyArray<T>): Promise<ReadonlyArray<T>> {
    if (recent.length === 0) return [];
    const snapshot = await this.#loadSnapshot(windowId, {
      includePendingRequests: false,
      includeActiveWork: false,
    });
    if (snapshot === undefined) return recent;
    return recent.filter((item) => {
      if (!snapshot.enabledModeSet.has(item.mode)) return false;
      const thread = snapshot.threadsByKey.get(`${item.mode}:${String(item.threadId)}`);
      if (thread === undefined || !isAccessibleThreadLifecycle(thread)) return false;
      if (thread.projectId === null) return false;
      const project = snapshot.projectsById.get(String(thread.projectId));
      return project !== undefined && project.accessible;
    });
  }

  async #buildStateSnapshot(
    windowId: WindowId,
    snapshot: LiveHostSnapshot | undefined,
  ): Promise<NavigatorSavedFollowingState> {
    const records = this.#store.list();
    if (snapshot === undefined) {
      const unavailableEntries = records.map((record) =>
        unavailableEntry(record, "unavailable", "Following status unavailable"),
      );
      this.#scrubCachedBriefingInPlace(windowId, unavailableEntries, {
        accessibleProjectKeys: new Set(),
        accessibleThreadKeys: new Set(),
        liveDecisionIds: new Set(),
        liveOwnerCoordinatorByThreadKey: new Map(),
        liveItemsBySelectionId: new Map(),
        liveProvenanceBySelectionId: new Map(),
      });
      return decodeNavigatorSavedFollowingState({
        kind: "navigator-saved-following-state",
        entries: unavailableEntries,
        uniqueDecisionCount: 0,
        briefing: this.#cachedBriefings.get(String(windowId))?.briefing ?? null,
      });
    }

    const resolved = await Promise.all(
      records.map((record) => this.#resolveRecord(windowId, record, snapshot)),
    );
    const entries = resolved.map((item) => item.entry);
    const uniqueDecisions = deduplicateNavigatorDecisions(
      resolved.flatMap((item) => item.decisions),
    );
    const liveAuth = this.#buildLiveAuthorizationContext(snapshot, resolved, uniqueDecisions);
    this.#scrubCachedBriefingInPlace(windowId, entries, liveAuth);

    return decodeNavigatorSavedFollowingState({
      kind: "navigator-saved-following-state",
      entries,
      uniqueDecisionCount: uniqueDecisions.length,
      briefing: this.#cachedBriefings.get(String(windowId))?.briefing ?? null,
    });
  }

  #buildLiveAuthorizationContext(
    snapshot: LiveHostSnapshot,
    resolved: ReadonlyArray<ResolvedSelectionContext>,
    uniqueDecisions: ReadonlyArray<NavigatorBriefingDecision>,
  ): LiveAuthorizationContext {
    const accessibleProjectKeys = new Set<string>();
    const accessibleThreadKeys = new Set<string>();
    const liveOwnerCoordinatorByThreadKey = new Map<
      string,
      NavigatorSavedOwnerCoordinator | undefined
    >();

    // Every Project accessible to this window — including Projects of workers
    // owned by a followed coordinator even when those workers are not directly followed.
    for (const project of snapshot.projectsById.values()) {
      if (!project.accessible) continue;
      if (!snapshot.enabledModeSet.has(project.type)) continue;
      accessibleProjectKeys.add(navigatorProjectScopeKey(snapshot.port.localHostId, project.id));
    }
    if (snapshot.enabledModeSet.has(THREAD_ROUTE.text)) {
      accessibleProjectKeys.add(navigatorProjectScopeKey(snapshot.port.localHostId, null));
    }

    // Every accessible local thread visible to this window.
    for (const thread of snapshot.threadsByKey.values()) {
      if (!isAccessibleThreadLifecycle(thread)) continue;
      if (!snapshot.enabledModeSet.has(thread.mode)) continue;
      const project =
        thread.projectId === null ? undefined : snapshot.projectsById.get(String(thread.projectId));
      if (thread.mode !== THREAD_ROUTE.text && (project === undefined || !project.accessible)) {
        continue;
      }
      if (thread.projectId !== null && project !== undefined && !project.accessible) {
        continue;
      }
      const key = `${String(snapshot.port.localHostId)}:${thread.mode}:${String(thread.threadId)}`;
      accessibleThreadKeys.add(key);
      liveOwnerCoordinatorByThreadKey.set(key, this.#resolveOwnerCoordinator(thread, snapshot));
    }

    const liveItemsBySelectionId = new Map<string, NavigatorBriefingItem>();
    const liveProvenanceBySelectionId = new Map<string, CachedItemProvenance>();
    for (const item of resolved) {
      if (item.entry.access === "accessible") {
        accessibleProjectKeys.add(
          navigatorProjectScopeKey(item.entry.hostId, item.entry.projectId),
        );
        if (item.entry.openTarget.kind === "thread") {
          accessibleThreadKeys.add(
            `${String(item.entry.openTarget.hostId)}:${item.entry.openTarget.mode}:${String(item.entry.openTarget.threadId)}`,
          );
        } else if (item.entry.openTarget.threadId !== undefined) {
          accessibleThreadKeys.add(
            `${String(item.entry.openTarget.hostId)}:${item.entry.openTarget.mode}:${String(item.entry.openTarget.threadId)}`,
          );
        }
        if (item.briefingItem !== undefined) {
          liveItemsBySelectionId.set(String(item.entry.selectionId), item.briefingItem);
        }
        if (item.provenance !== undefined) {
          liveProvenanceBySelectionId.set(String(item.entry.selectionId), item.provenance);
        }
      }
    }

    const liveDecisionIds = new Set(uniqueDecisions.map((decision) => decision.decisionId));

    return {
      accessibleProjectKeys,
      accessibleThreadKeys,
      liveDecisionIds,
      liveOwnerCoordinatorByThreadKey,
      liveItemsBySelectionId,
      liveProvenanceBySelectionId,
    };
  }

  async #loadSnapshot(
    windowId: WindowId,
    options?: {
      readonly includePendingRequests?: boolean;
      readonly includeActiveWork?: boolean;
    },
  ): Promise<LiveHostSnapshot | undefined> {
    const port = this.#data();
    if (port === undefined) return undefined;
    const includePendingRequests = options?.includePendingRequests !== false;
    const includeActiveWork = options?.includeActiveWork !== false;
    const enabledModeSet = new Set(port.enabledModes());
    const [projects, codeThreads, workThreads, activeWork, pendingRequests] = await Promise.all([
      port.listProjects(windowId),
      enabledModeSet.has(THREAD_ROUTE.checkout) ? port.listCodeThreads(windowId) : [],
      enabledModeSet.has(THREAD_ROUTE.folder) ? port.listWorkThreads(windowId) : [],
      includeActiveWork ? port.listActiveWork(windowId) : [],
      includePendingRequests
        ? port.listPendingRequests(windowId)
        : ({ requests: [], truncated: false } satisfies PendingRequestList),
    ]);
    const chatThreads = enabledModeSet.has(THREAD_ROUTE.text) ? port.listChatThreads() : [];

    const projectsById = new Map<string, NavigatorFollowingProjectFacts>();
    for (const project of projects) {
      projectsById.set(String(project.id), project);
    }

    const threadsByKey = new Map<string, NavigatorFollowingThreadFacts>();
    const workersByCoordinatorKey = new Map<string, NavigatorFollowingThreadFacts[]>();
    for (const thread of [...codeThreads, ...workThreads, ...chatThreads]) {
      const key = threadKey(thread.mode, thread.threadId);
      threadsByKey.set(key, thread);
      if (thread.coordinatorThreadId !== undefined) {
        const ownerKey = threadKey(thread.mode, thread.coordinatorThreadId);
        let list = workersByCoordinatorKey.get(ownerKey);
        if (list === undefined) {
          list = [];
          workersByCoordinatorKey.set(ownerKey, list);
        }
        list.push(thread);
      }
    }

    const activeWorkByKey = new Map<string, ActiveWorkRow>();
    for (const row of activeWork) {
      if (row.runId !== undefined) continue;
      activeWorkByKey.set(`${row.mode}:${String(row.threadId)}`, row);
    }

    const requestsByThreadKey = new Map<string, ThreadPendingRequest[]>();
    for (const request of pendingRequests.requests) {
      if (!isThreadPendingRequest(request)) continue;
      const key = `${request.mode}:${String(request.threadId)}`;
      let list = requestsByThreadKey.get(key);
      if (list === undefined) {
        list = [];
        requestsByThreadKey.set(key, list);
      }
      list.push(request);
    }

    const asksByThreadKey = new Map<string, WaitingAsk[]>();
    for (const ask of pendingRequests.asks ?? []) {
      const key = `${ask.mode}:${String(ask.threadId)}`;
      let list = asksByThreadKey.get(key);
      if (list === undefined) {
        list = [];
        asksByThreadKey.set(key, list);
      }
      list.push(ask);
    }

    const remoteHostsById = new Map<string, NavigatorFollowingRemoteHost>();
    for (const host of port.listRemoteHosts?.() ?? []) {
      remoteHostsById.set(String(host.hostId), host);
    }

    return {
      port,
      localHostName: cleanTitle(port.localHostName(), "This computer"),
      enabledModeSet,
      projectsById,
      threadsByKey,
      workersByCoordinatorKey,
      activeWorkByKey,
      requestsByThreadKey,
      asksByThreadKey,
      remoteHostsById,
    };
  }

  async #authorizeAndCanonicalizeTarget(
    windowId: WindowId,
    target: NavigatorSavedTarget,
    snapshot: LiveHostSnapshot,
  ): Promise<NavigatorSavedTarget> {
    if (!snapshot.enabledModeSet.has(target.mode)) {
      throw new NavigatorAssistantServiceError("unavailable", "That mode is not enabled.");
    }

    if (String(target.hostId) !== String(snapshot.port.localHostId)) {
      const remoteHost = snapshot.remoteHostsById.get(String(target.hostId));
      if (remoteHost === undefined || remoteHost.reach !== "ready") {
        throw new NavigatorAssistantServiceError(
          "unavailable",
          "That computer is not reachable right now.",
        );
      }
      const resolved = await snapshot.port.readRemoteSavedEntry?.(windowId, target.hostId, target);
      if (resolved?.access !== "accessible") {
        throw new NavigatorAssistantServiceError(
          "unavailable",
          "That selection is not accessible.",
        );
      }
      return target;
    }

    if (target.kind === "project-conversation") {
      const project = snapshot.projectsById.get(String(target.projectId));
      if (
        project === undefined ||
        !project.accessible ||
        project.type !== target.mode ||
        project.origin === "scratch"
      ) {
        throw new NavigatorAssistantServiceError(
          "unavailable",
          "That Project conversation cannot be followed.",
        );
      }
      return target;
    }

    const thread = snapshot.threadsByKey.get(threadKey(target.mode, target.threadId));
    if (thread === undefined || !isAccessibleThreadLifecycle(thread)) {
      throw new NavigatorAssistantServiceError("unavailable", "That thread cannot be followed.");
    }
    const project =
      thread.projectId === null ? undefined : snapshot.projectsById.get(String(thread.projectId));
    if (thread.mode !== THREAD_ROUTE.text && (project === undefined || !project.accessible)) {
      throw new NavigatorAssistantServiceError("unavailable", "That Project is not accessible.");
    }
    if (thread.projectId !== null && project !== undefined && !project.accessible) {
      throw new NavigatorAssistantServiceError("unavailable", "That Project is not accessible.");
    }
    // Canonicalize a bound permanent Project conversation thread to its stable
    // `project-conversation` identity so following from source and Browse never duplicate.
    if (
      thread.projectConversation &&
      thread.projectId !== null &&
      (thread.mode === THREAD_ROUTE.checkout || thread.mode === THREAD_ROUTE.folder)
    ) {
      return {
        kind: "project-conversation",
        hostId: target.hostId,
        mode: thread.mode,
        projectId: thread.projectId,
      };
    }
    return {
      kind: "thread",
      hostId: target.hostId,
      mode: thread.mode,
      projectId: thread.projectId,
      threadId: thread.threadId,
    };
  }

  async #resolveRecord(
    windowId: WindowId,
    record: NavigatorSavedSelectionRecord,
    snapshot: LiveHostSnapshot,
  ): Promise<ResolvedSelectionContext> {
    const { target } = record;
    if (!snapshot.enabledModeSet.has(target.mode)) {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }

    if (String(target.hostId) !== String(snapshot.port.localHostId)) {
      return await this.#resolveRemoteRecord(windowId, record, snapshot);
    }

    if (target.kind === "project-conversation") {
      const project = snapshot.projectsById.get(String(target.projectId));
      if (
        project === undefined ||
        !project.accessible ||
        project.type !== target.mode ||
        project.origin === "scratch"
      ) {
        return {
          entry: unavailableEntry(record, "unavailable", "Access unavailable"),
          decisions: [],
        };
      }
      const boundThreadId = snapshot.port.projectConversationThreadId(
        target.mode,
        target.projectId,
      );
      const thread =
        boundThreadId === undefined
          ? undefined
          : snapshot.threadsByKey.get(threadKey(target.mode, boundThreadId));
      const evaluation = this.#evaluateAccessibleThread(target.mode, thread, snapshot, true);
      const decisions =
        thread === undefined
          ? []
          : this.#collectDecisionsForSelection(
              record.selectionId,
              thread,
              snapshot,
              true,
              project.name,
            );
      const state: NavigatorSavedAccessibleState =
        decisions.length > 0 ? "needs-you" : evaluation.state;
      const openTarget: NavigatorSavedOpenTarget = {
        kind: "project-conversation",
        hostId: snapshot.port.localHostId,
        mode: target.mode,
        projectId: project.id,
        ...(boundThreadId === undefined ? {} : { threadId: boundThreadId }),
      };
      const entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }> = {
        access: "accessible",
        selectionId: record.selectionId,
        target,
        savedAt: record.savedAt,
        role: "project-conversation",
        hostId: snapshot.port.localHostId,
        hostName: snapshot.localHostName,
        projectId: project.id,
        projectName: project.name,
        title: "Project conversation",
        state,
        ...(evaluation.progress === undefined ? {} : { progress: evaluation.progress }),
        pendingDecisionCount: decisions.length,
        openTarget,
        ...(evaluation.updatedAt === undefined ? {} : { updatedAt: evaluation.updatedAt }),
      };
      const workers =
        thread === undefined
          ? []
          : this.#accessibleWorkersOf(target.mode, thread.threadId, snapshot);
      return {
        entry,
        decisions,
        briefingItem: this.#buildBriefingItem({
          entry,
          thread,
          decisions,
          activeRow:
            thread === undefined
              ? undefined
              : snapshot.activeWorkByKey.get(threadKey(target.mode, thread.threadId)),
          workers,
        }),
        provenance: buildItemProvenance(entry, workers, decisions),
      };
    }

    const thread = snapshot.threadsByKey.get(threadKey(target.mode, target.threadId));
    if (thread === undefined || !isAccessibleThreadLifecycle(thread)) {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }
    const project =
      thread.projectId === null ? undefined : snapshot.projectsById.get(String(thread.projectId));
    if (thread.mode !== THREAD_ROUTE.text && (project === undefined || !project.accessible)) {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }
    if (thread.projectId !== null && project !== undefined && !project.accessible) {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }

    const role: NavigatorSavedEntryRole = thread.projectConversation
      ? "project-conversation"
      : thread.coordinator
        ? "coordinator"
        : thread.coordinatorThreadId !== undefined
          ? "worker"
          : "thread";
    const isCoordinator = role === "coordinator" || role === "project-conversation";
    const evaluation = this.#evaluateAccessibleThread(thread.mode, thread, snapshot, isCoordinator);
    const projectName =
      project === undefined || project.origin === "scratch" ? undefined : project.name;
    const decisions = this.#collectDecisionsForSelection(
      record.selectionId,
      thread,
      snapshot,
      isCoordinator,
      projectName,
    );
    const state: NavigatorSavedAccessibleState =
      decisions.length > 0 ? "needs-you" : evaluation.state;
    const ownerCoordinator = this.#resolveOwnerCoordinator(thread, snapshot);
    const openTarget: NavigatorSavedOpenTarget =
      role === "project-conversation" &&
      thread.projectId !== null &&
      (thread.mode === THREAD_ROUTE.checkout || thread.mode === THREAD_ROUTE.folder)
        ? {
            kind: "project-conversation",
            hostId: snapshot.port.localHostId,
            mode: thread.mode,
            projectId: thread.projectId,
            threadId: thread.threadId,
          }
        : {
            kind: "thread",
            hostId: snapshot.port.localHostId,
            mode: thread.mode,
            threadId: thread.threadId,
            projectId: thread.projectId,
          };

    const entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }> = {
      access: "accessible",
      selectionId: record.selectionId,
      target,
      savedAt: record.savedAt,
      role,
      hostId: snapshot.port.localHostId,
      hostName: snapshot.localHostName,
      projectId: thread.projectId,
      ...(projectName === undefined ? {} : { projectName }),
      title:
        role === "project-conversation"
          ? "Project conversation"
          : cleanTitle(thread.title, "Untitled thread"),
      state,
      ...(evaluation.progress === undefined ? {} : { progress: evaluation.progress }),
      pendingDecisionCount: decisions.length,
      ...(ownerCoordinator === undefined ? {} : { ownerCoordinator }),
      openTarget,
      ...(evaluation.updatedAt === undefined ? {} : { updatedAt: evaluation.updatedAt }),
    };

    const workers = isCoordinator
      ? this.#accessibleWorkersOf(thread.mode, thread.threadId, snapshot)
      : [];

    return {
      entry,
      decisions,
      briefingItem: this.#buildBriefingItem({
        entry,
        thread,
        decisions,
        activeRow: snapshot.activeWorkByKey.get(threadKey(thread.mode, thread.threadId)),
        workers,
      }),
      provenance: buildItemProvenance(entry, workers, decisions),
    };
  }

  async #resolveRemoteRecord(
    windowId: WindowId,
    record: NavigatorSavedSelectionRecord,
    snapshot: LiveHostSnapshot,
  ): Promise<ResolvedSelectionContext> {
    const host = snapshot.remoteHostsById.get(String(record.target.hostId));
    if (host === undefined || host.reach === "unavailable") {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }
    if (host.reach === "stale") {
      return {
        entry: unavailableEntry(record, "stale", "Computer unreachable"),
        decisions: [],
      };
    }
    const remote = await snapshot.port.readRemoteSavedEntry?.(
      windowId,
      record.target.hostId,
      record.target,
    );
    if (remote === undefined || remote.access === "unavailable") {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
    }
    if (remote.access === "stale") {
      return {
        entry: unavailableEntry(record, "stale", "Computer unreachable"),
        decisions: [],
      };
    }
    const role =
      remote.role ??
      (record.target.kind === "project-conversation" ? "project-conversation" : "thread");
    const state = remote.state ?? "idle";
    const openTarget: NavigatorSavedOpenTarget =
      record.target.kind === "project-conversation"
        ? {
            kind: "project-conversation",
            hostId: record.target.hostId,
            mode: record.target.mode,
            projectId: record.target.projectId,
            ...(remote.resolvedThreadId === undefined ? {} : { threadId: remote.resolvedThreadId }),
          }
        : {
            kind: "thread",
            hostId: record.target.hostId,
            mode: record.target.mode,
            threadId: record.target.threadId,
            projectId: record.target.projectId,
          };
    const entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }> = {
      access: "accessible",
      selectionId: record.selectionId,
      target: record.target,
      savedAt: record.savedAt,
      role,
      hostId: record.target.hostId,
      hostName: cleanTitle(remote.hostName ?? host.name, host.name),
      projectId: record.target.projectId,
      ...(remote.projectName === undefined ? {} : { projectName: remote.projectName }),
      title: cleanTitle(
        remote.title ??
          (role === "project-conversation" ? "Project conversation" : "Untitled thread"),
        "Untitled thread",
      ),
      state,
      ...(remote.progress === undefined ? {} : { progress: remote.progress }),
      pendingDecisionCount: 0,
      openTarget,
      ...(remote.updatedAt === undefined
        ? {}
        : { updatedAt: decodeUtcTimestamp(remote.updatedAt) }),
    };
    return {
      entry,
      decisions: [],
      briefingItem: this.#buildBriefingItem({
        entry,
        thread: undefined,
        decisions: [],
        activeRow: undefined,
        workers: [],
        remotePullRequests: remote.pullRequests,
        remoteIssues: remote.issues,
      }),
      provenance: buildItemProvenance(entry, [], []),
    };
  }

  #accessibleWorkersOf(
    mode: ThreadRoute,
    coordinatorThreadId: ThreadId,
    snapshot: LiveHostSnapshot,
  ): ReadonlyArray<NavigatorFollowingThreadFacts> {
    const raw = snapshot.workersByCoordinatorKey.get(threadKey(mode, coordinatorThreadId)) ?? [];
    return raw.filter((worker) => {
      if (!isAccessibleThreadLifecycle(worker)) return false;
      if (worker.projectId === null) return worker.mode === THREAD_ROUTE.text;
      const project = snapshot.projectsById.get(String(worker.projectId));
      return project !== undefined && project.accessible;
    });
  }

  #resolveOwnerCoordinator(
    thread: NavigatorFollowingThreadFacts,
    snapshot: LiveHostSnapshot,
  ): NavigatorSavedOwnerCoordinator | undefined {
    if (thread.coordinatorThreadId === undefined) return undefined;
    const owner = snapshot.threadsByKey.get(threadKey(thread.mode, thread.coordinatorThreadId));
    if (owner === undefined || !isAccessibleThreadLifecycle(owner)) return undefined;
    if (owner.projectId !== null) {
      const ownerProject = snapshot.projectsById.get(String(owner.projectId));
      if (ownerProject === undefined || !ownerProject.accessible) return undefined;
    }
    return {
      threadId: owner.threadId,
      title: owner.projectConversation
        ? "Project conversation"
        : cleanTitle(owner.title, "Coordinator"),
    };
  }

  #evaluateAccessibleThread(
    mode: ThreadRoute,
    thread: NavigatorFollowingThreadFacts | undefined,
    snapshot: LiveHostSnapshot,
    isCoordinator: boolean,
  ): {
    readonly state: NavigatorSavedAccessibleState;
    readonly progress: CoordinatorProgressLine | undefined;
    readonly updatedAt: ReturnType<typeof decodeUtcTimestamp> | undefined;
  } {
    if (thread === undefined) {
      return { state: "idle", progress: undefined, updatedAt: undefined };
    }
    const activeRow = snapshot.activeWorkByKey.get(threadKey(mode, thread.threadId));
    const allWorkers = isCoordinator
      ? (snapshot.workersByCoordinatorKey.get(threadKey(mode, thread.threadId)) ?? [])
      : [];
    const workers = isCoordinator ? this.#accessibleWorkersOf(mode, thread.threadId, snapshot) : [];
    const hasInaccessibleWorker = workers.length < allWorkers.length;

    // Never trust a precomputed coordinator progress line when any worker is
    // inaccessible to the calling window: re-derive strictly from accessible workers.
    let progress =
      isCoordinator && hasInaccessibleWorker
        ? deriveCoordinatorProgress({
            coordinator: toProgressFacts(thread),
            workers: workers.map(toProgressFacts),
            allowWorkerTitles: true,
          })
        : (thread.coordinatorProgress ??
          activeRow?.coordinatorProgress ??
          (isCoordinator
            ? deriveCoordinatorProgress({
                coordinator: toProgressFacts(thread),
                workers: workers.map(toProgressFacts),
                allowWorkerTitles: true,
              })
            : undefined));

    const activeWorkers = workers.filter(
      (worker) => worker.completedAt === undefined && worker.completionConfirmed !== true,
    );
    const boardGroup = activeRow === undefined ? undefined : threadBoardGroup(activeRow.board);
    const isInterrupted =
      thread.interrupted === true ||
      thread.lifecycle === "interrupted" ||
      activeWorkers.some(
        (worker) => worker.interrupted === true || worker.lifecycle === "interrupted",
      );
    const isLimited =
      thread.limited === true || activeWorkers.some((worker) => worker.limited === true);

    let state: NavigatorSavedAccessibleState;
    if (
      thread.awaitingKind !== undefined ||
      activeWorkers.some((worker) => worker.awaitingKind !== undefined) ||
      boardGroup === "needs-you"
    ) {
      state = "needs-you";
    } else if (
      thread.latestTurnFailed === true ||
      activeWorkers.some((worker) => worker.latestTurnFailed === true)
    ) {
      state = "failed";
    } else if (
      thread.hasFailingChecks === true ||
      activeWorkers.some((worker) => worker.hasFailingChecks === true) ||
      progress?.kind === "blocked"
    ) {
      state = "blocked";
    } else if (
      thread.executing === true ||
      activeWorkers.some((worker) => worker.executing === true) ||
      boardGroup === "working"
    ) {
      state = "working";
    } else if (isInterrupted || boardGroup === "paused") {
      state = "paused";
    } else if (
      thread.hasPendingChecks === true ||
      isLimited ||
      thread.waitingSince !== undefined ||
      thread.lifecycle === "waiting" ||
      activeWorkers.some(
        (worker) =>
          worker.hasPendingChecks === true ||
          worker.waitingSince !== undefined ||
          worker.lifecycle === "waiting",
      ) ||
      progress?.kind === "waiting" ||
      boardGroup === "waiting"
    ) {
      state = "waiting";
    } else if (thread.completedAt !== undefined || thread.completionConfirmed === true) {
      state = "settled";
    } else if (
      thread.lastTurnCompletedAt !== undefined ||
      activeWorkers.some((worker) => worker.lastTurnCompletedAt !== undefined) ||
      progress?.kind === "changed" ||
      boardGroup === "finished"
    ) {
      state = "finished";
    } else {
      state = "idle";
    }

    const updated = newestTimestamp([
      thread.updatedAt,
      activeRow?.updatedAt,
      progress?.updatedAt,
      ...activeWorkers.map((worker) => worker.updatedAt),
    ]);
    const updatedTimestamp = updated === undefined ? undefined : decodeUtcTimestamp(updated);

    // Surface usage-limit state honestly on ordinary threads as well as coordinators.
    if (progress === undefined && isLimited) {
      progress = {
        text: "Paused at usage limit",
        kind: "waiting",
        updatedAt: updatedTimestamp ?? decodeUtcTimestamp(this.#clock()),
      };
    }

    return {
      state,
      progress,
      updatedAt: updatedTimestamp,
    };
  }

  #collectDecisionsForSelection(
    selectionId: NavigatorSavedSelectionId,
    thread: NavigatorFollowingThreadFacts,
    snapshot: LiveHostSnapshot,
    includeWorkers: boolean,
    projectName: string | undefined,
  ): ReadonlyArray<NavigatorBriefingDecision> {
    const out: NavigatorBriefingDecision[] = [];
    const ownerForDirect = this.#resolveOwnerCoordinator(thread, snapshot);
    this.#appendThreadDecisions(out, selectionId, thread, snapshot, projectName, ownerForDirect);

    if (includeWorkers) {
      const coordinatorTitle = thread.projectConversation
        ? "Project conversation"
        : cleanTitle(thread.title, "Coordinator");
      const workers = this.#accessibleWorkersOf(thread.mode, thread.threadId, snapshot);
      for (const worker of workers) {
        const workerProject =
          worker.projectId === null
            ? undefined
            : snapshot.projectsById.get(String(worker.projectId));
        const workerProjectName =
          workerProject === undefined || workerProject.origin === "scratch"
            ? undefined
            : workerProject.name;
        this.#appendThreadDecisions(out, selectionId, worker, snapshot, workerProjectName, {
          threadId: thread.threadId,
          title: coordinatorTitle,
        });
      }
    }
    return deduplicateNavigatorDecisions(out);
  }

  #appendThreadDecisions(
    target: NavigatorBriefingDecision[],
    selectionId: NavigatorSavedSelectionId,
    thread: NavigatorFollowingThreadFacts,
    snapshot: LiveHostSnapshot,
    projectName: string | undefined,
    ownerCoordinator: NavigatorSavedOwnerCoordinator | undefined,
  ): void {
    const key = threadKey(thread.mode, thread.threadId);
    const baseOrigin = {
      hostId: snapshot.port.localHostId,
      hostName: snapshot.localHostName,
      mode: thread.mode,
      projectId: thread.projectId,
      ...(projectName === undefined ? {} : { projectName }),
      threadId: thread.threadId,
      threadTitle: thread.projectConversation
        ? "Project conversation"
        : cleanTitle(thread.title, "Untitled thread"),
    };

    for (const request of snapshot.requestsByThreadKey.get(key) ?? []) {
      const identity = pendingRequestOriginIdentity(request);
      target.push({
        decisionId: canonicalPendingRequestKey(request),
        kind: pendingRequestDecisionKind(request),
        prompt: cleanTitle(request.text, "Needs your decision"),
        requestedAt: request.requestedAt,
        origin: {
          ...baseOrigin,
          ...(identity.requestId === undefined ? {} : { requestId: identity.requestId }),
          ...(identity.childRunId === undefined ? {} : { childRunId: identity.childRunId }),
        },
        ...(ownerCoordinator === undefined ? {} : { ownerCoordinator }),
        sourceSelectionIds: [selectionId],
      });
    }

    for (const ask of snapshot.asksByThreadKey.get(key) ?? []) {
      target.push({
        decisionId: `ask:${ask.mode}:${String(ask.threadId)}:${ask.askId}`,
        kind: "ask",
        prompt: cleanTitle(ask.text, "Needs your approval"),
        requestedAt: ask.requestedAt,
        origin: {
          ...baseOrigin,
          requestId: ask.askId,
        },
        ...(ownerCoordinator === undefined ? {} : { ownerCoordinator }),
        sourceSelectionIds: [selectionId],
      });
    }
  }

  #buildBriefingItem(input: {
    readonly entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>;
    readonly thread: NavigatorFollowingThreadFacts | undefined;
    readonly decisions: ReadonlyArray<NavigatorBriefingDecision>;
    readonly activeRow: ActiveWorkRow | undefined;
    readonly workers: ReadonlyArray<NavigatorFollowingThreadFacts>;
    readonly remotePullRequests?: ReadonlyArray<ActiveWorkPullRequest> | undefined;
    readonly remoteIssues?: ReadonlyArray<ActiveWorkIssue> | undefined;
  }): NavigatorBriefingItem {
    const { entry, thread, decisions, activeRow, workers } = input;
    const pullRequests = (
      thread?.pullRequests ??
      activeRow?.pullRequests ??
      input.remotePullRequests ??
      []
    ).slice(0, MAX_ACTIVE_WORK_LINKS);
    const issues = (thread?.issues ?? activeRow?.issues ?? input.remoteIssues ?? []).slice(
      0,
      MAX_ACTIVE_WORK_LINKS,
    );
    const activeWorkers = workers.filter(
      (worker) => worker.completedAt === undefined && worker.completionConfirmed !== true,
    );

    const blockedBy = deriveBlockedBy(entry, decisions, thread, activeWorkers);
    const whatChanged = deriveWhatChanged(entry, pullRequests, thread, activeWorkers);
    const nextStepOwner = deriveNextStepOwner(entry, decisions, thread, activeWorkers);

    return {
      selectionId: entry.selectionId,
      target: entry.target,
      hostId: entry.hostId,
      hostName: entry.hostName,
      projectId: entry.projectId,
      ...(entry.projectName === undefined ? {} : { projectName: entry.projectName }),
      role: entry.role,
      title: entry.title,
      state: entry.state,
      whatChanged,
      ...(blockedBy === undefined ? {} : { blockedBy }),
      nextStepOwner,
      ...(entry.progress === undefined ? {} : { progress: entry.progress }),
      openTarget: entry.openTarget,
      pullRequests,
      issues,
      ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    };
  }

  #setCachedBriefing(windowId: WindowId, entry: CachedWindowBriefing): void {
    const key = String(windowId);
    this.#cachedBriefings.delete(key);
    this.#cachedBriefings.set(key, entry);
    while (this.#cachedBriefings.size > MAX_CACHED_WINDOW_BRIEFINGS) {
      const oldest = this.#cachedBriefings.keys().next().value;
      if (oldest === undefined) break;
      this.#cachedBriefings.delete(oldest);
    }
  }

  #scrubCachedBriefingInPlace(
    windowId: WindowId,
    currentEntries: ReadonlyArray<NavigatorSavedEntry>,
    liveAuth: LiveAuthorizationContext,
  ): void {
    const key = String(windowId);
    const cached = this.#cachedBriefings.get(key);
    if (cached === undefined) return;
    if (currentEntries.length === 0) {
      this.#cachedBriefings.delete(key);
      return;
    }

    const staleItemSelectionIds = new Set<string>();
    for (const [selectionId, prov] of cached.itemProvenance) {
      const threadMissing = prov.contributorThreadKeys.some(
        (threadKeyId) => !liveAuth.accessibleThreadKeys.has(threadKeyId),
      );
      const projectMissing = prov.contributorProjectKeys.some(
        (projectKeyId) => !liveAuth.accessibleProjectKeys.has(projectKeyId),
      );
      const decisionMissing = prov.contributorDecisionIds.some(
        (decisionId) => !liveAuth.liveDecisionIds.has(decisionId),
      );
      if (threadMissing || projectMissing || decisionMissing) {
        staleItemSelectionIds.add(selectionId);
      }
    }

    const scrubbed = scrubNavigatorBriefing({
      briefing: cached.briefing,
      currentEntries,
      accessibleProjectKeys: liveAuth.accessibleProjectKeys,
      accessibleThreadKeys: liveAuth.accessibleThreadKeys,
      liveDecisionIds: liveAuth.liveDecisionIds,
      liveOwnerCoordinatorByThreadKey: liveAuth.liveOwnerCoordinatorByThreadKey,
      liveItemsBySelectionId: liveAuth.liveItemsBySelectionId,
      staleItemSelectionIds,
    });
    if (scrubbed.changed) {
      const keptSelectionIds = new Set<string>([
        ...scrubbed.briefing.updates.map((item) => String(item.selectionId)),
        ...scrubbed.briefing.blockers.map((item) => String(item.selectionId)),
      ]);
      const nextProvenance = new Map<string, CachedItemProvenance>();
      for (const selectionId of keptSelectionIds) {
        if (staleItemSelectionIds.has(selectionId)) {
          const liveProv = liveAuth.liveProvenanceBySelectionId.get(selectionId);
          if (liveProv !== undefined) nextProvenance.set(selectionId, liveProv);
        } else {
          const existingProv = cached.itemProvenance.get(selectionId);
          if (existingProv !== undefined) nextProvenance.set(selectionId, existingProv);
        }
      }
      this.#setCachedBriefing(windowId, {
        briefing: scrubbed.briefing,
        itemProvenance: nextProvenance,
      });
    }
  }
}

function isAccessibleThreadLifecycle(
  thread: Pick<NavigatorFollowingThreadFacts, "mode" | "lifecycle">,
): boolean {
  if (thread.mode === THREAD_ROUTE.checkout) {
    return thread.lifecycle !== "archived";
  }
  return thread.lifecycle === "active";
}

function buildItemProvenance(
  entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>,
  workers: ReadonlyArray<NavigatorFollowingThreadFacts>,
  decisions: ReadonlyArray<NavigatorBriefingDecision>,
): CachedItemProvenance {
  const threadKeys = new Set<string>();
  const projectKeys = new Set<string>([navigatorProjectScopeKey(entry.hostId, entry.projectId)]);
  const decisionIds = new Set<string>();

  if (entry.openTarget.kind === "thread") {
    threadKeys.add(
      `${String(entry.openTarget.hostId)}:${entry.openTarget.mode}:${String(entry.openTarget.threadId)}`,
    );
  } else if (entry.openTarget.threadId !== undefined) {
    threadKeys.add(
      `${String(entry.openTarget.hostId)}:${entry.openTarget.mode}:${String(entry.openTarget.threadId)}`,
    );
  }
  for (const worker of workers) {
    threadKeys.add(`${String(entry.hostId)}:${worker.mode}:${String(worker.threadId)}`);
    projectKeys.add(navigatorProjectScopeKey(entry.hostId, worker.projectId));
  }
  for (const decision of decisions) {
    decisionIds.add(decision.decisionId);
    threadKeys.add(
      `${String(decision.origin.hostId)}:${decision.origin.mode}:${String(decision.origin.threadId)}`,
    );
    projectKeys.add(navigatorProjectScopeKey(decision.origin.hostId, decision.origin.projectId));
    if (decision.ownerCoordinator !== undefined) {
      threadKeys.add(
        `${String(decision.origin.hostId)}:${decision.origin.mode}:${String(decision.ownerCoordinator.threadId)}`,
      );
    }
  }
  return {
    contributorThreadKeys: [...threadKeys],
    contributorProjectKeys: [...projectKeys],
    contributorDecisionIds: [...decisionIds],
  };
}

function unavailableEntry(
  record: NavigatorSavedSelectionRecord,
  state: "stale" | "unavailable",
  reason: string,
): NavigatorSavedEntry {
  return {
    access: "unavailable",
    selectionId: record.selectionId,
    target: record.target,
    savedAt: record.savedAt,
    state,
    reason,
  };
}

function threadKey(mode: ThreadRoute, threadId: ThreadId | string): string {
  return `${mode}:${String(threadId)}`;
}

function toProgressFacts(thread: NavigatorFollowingThreadFacts): CoordinatorProgressThreadFacts {
  return {
    threadId: String(thread.threadId),
    title: thread.title,
    ...(thread.executing === undefined ? {} : { executing: thread.executing }),
    ...(thread.awaitingKind === undefined ? {} : { awaitingKind: thread.awaitingKind }),
    ...(thread.latestTurnFailed === undefined ? {} : { latestTurnFailed: thread.latestTurnFailed }),
    ...(thread.limited === undefined ? {} : { limited: thread.limited }),
    ...(thread.waitingSince === undefined ? {} : { waitingSince: thread.waitingSince }),
    ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
    ...(thread.lastTurnCompletedAt === undefined
      ? {}
      : { lastTurnCompletedAt: thread.lastTurnCompletedAt }),
    ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
    ...(thread.hasFailingChecks === undefined ? {} : { hasFailingChecks: thread.hasFailingChecks }),
    ...(thread.hasPendingChecks === undefined ? {} : { hasPendingChecks: thread.hasPendingChecks }),
    ...(thread.pullRequests === undefined
      ? {}
      : { openPullRequestCount: thread.pullRequests.length }),
  };
}

function pendingRequestDecisionKind(request: ThreadPendingRequest): NavigatorBriefingDecisionKind {
  switch (request.kind) {
    case "approval":
    case "child-approval":
    case "lead-approval":
      return "approval";
    case "decision":
      return "decision";
    case "question":
    case "child-question":
    case "lead-question":
      return "question";
  }
}

function pendingRequestOriginIdentity(request: ThreadPendingRequest): {
  readonly requestId?: string;
  readonly childRunId?: AgentRunId;
} {
  switch (request.kind) {
    case "child-approval":
    case "child-question":
      return {
        requestId: request.requestId ?? canonicalPendingRequestKey(request),
        childRunId: request.child.runId,
      };
    case "lead-approval":
    case "lead-question":
      return { requestId: request.requestId ?? canonicalPendingRequestKey(request) };
    case "approval":
      return {
        requestId:
          request.mode === THREAD_ROUTE.checkout
            ? String(request.answer.approvalId)
            : String(request.answer.requestId),
      };
    case "question":
      return { requestId: String(request.answer.requestId) };
    case "decision":
      return {
        requestId:
          request.mode === THREAD_ROUTE.checkout
            ? String(request.answer.operationId)
            : String(request.answer.turnId),
      };
  }
}

function canonicalPendingRequestKey(request: ThreadPendingRequest): string {
  if (request.kind === "decision" && request.deferralKey !== undefined) {
    return `decision:${request.mode}:${String(request.threadId)}:${request.deferralKey}`;
  }
  if (request.kind === "child-approval" || request.kind === "child-question") {
    const uniquePart = request.requestId ?? request.text;
    return `${request.kind}:${request.mode}:${String(request.threadId)}:${String(request.child.runId)}:${uniquePart}`;
  }
  if (request.kind === "lead-approval" || request.kind === "lead-question") {
    const uniquePart = request.requestId ?? request.text;
    return `${request.kind}:${request.mode}:${String(request.threadId)}:${uniquePart}`;
  }
  return `${request.kind}:${request.mode}:${String(request.threadId)}:${JSON.stringify(request.answer)}`;
}

function formatUsageLimitReason(
  thread: NavigatorFollowingThreadFacts | undefined,
  activeWorkers: ReadonlyArray<NavigatorFollowingThreadFacts>,
): string {
  const limitedWorker = activeWorkers.find((worker) => worker.limited === true);
  const resetsAt =
    thread?.limited === true ? thread.limitedResetsAt : limitedWorker?.limitedResetsAt;
  const suffix = resetsAt === undefined ? "" : ` (resets ${resetsAt})`;
  if (thread?.limited !== true && limitedWorker !== undefined) {
    return `${cleanTitle(limitedWorker.title, "Worker")} paused at provider usage limit${suffix}`;
  }
  return `Paused at provider usage limit${suffix}`;
}

function deriveBlockedBy(
  entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>,
  decisions: ReadonlyArray<NavigatorBriefingDecision>,
  thread: NavigatorFollowingThreadFacts | undefined,
  activeWorkers: ReadonlyArray<NavigatorFollowingThreadFacts>,
): string | undefined {
  const firstDecision = decisions[0];
  if (firstDecision !== undefined) {
    return decisions.length === 1
      ? `Waiting for your decision on ${firstDecision.origin.threadTitle}`
      : `${String(decisions.length)} decisions waiting for you`;
  }
  if (entry.state === "failed") {
    const failedWorker = activeWorkers.find((worker) => worker.latestTurnFailed === true);
    if (failedWorker !== undefined) {
      return `${cleanTitle(failedWorker.title, "Worker")} failed`;
    }
    return "Latest turn failed";
  }
  if (entry.state === "blocked") {
    if (entry.progress !== undefined) return entry.progress.text;
    if (
      thread?.hasFailingChecks === true ||
      activeWorkers.some((worker) => worker.hasFailingChecks === true)
    ) {
      return "Checks are failing";
    }
    return "Blocked";
  }
  if (entry.state === "paused") {
    const interruptedWorker = activeWorkers.find(
      (worker) => worker.interrupted === true || worker.lifecycle === "interrupted",
    );
    if (interruptedWorker !== undefined) {
      return `${cleanTitle(interruptedWorker.title, "Worker")} was interrupted`;
    }
    return "Interrupted before completion";
  }
  if (thread?.limited === true || activeWorkers.some((worker) => worker.limited === true)) {
    return formatUsageLimitReason(thread, activeWorkers);
  }
  return undefined;
}

function deriveWhatChanged(
  entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>,
  pullRequests: ReadonlyArray<ActiveWorkPullRequest>,
  thread: NavigatorFollowingThreadFacts | undefined,
  activeWorkers: ReadonlyArray<NavigatorFollowingThreadFacts>,
): string {
  if (thread?.limited === true || activeWorkers.some((worker) => worker.limited === true)) {
    return formatUsageLimitReason(thread, activeWorkers);
  }
  if (entry.progress !== undefined) return entry.progress.text;
  if (pullRequests.length === 1 && pullRequests[0] !== undefined) {
    const pr = pullRequests[0];
    return `Open pull request ${pr.owner}/${pr.repository}#${String(pr.number)}`;
  }
  if (pullRequests.length > 1) {
    return `${String(pullRequests.length)} open pull requests`;
  }
  const finishedWorkers = activeWorkers.filter(
    (worker) => worker.lastTurnCompletedAt !== undefined,
  );
  if (finishedWorkers.length > 0) {
    return finishedWorkers.length === 1
      ? `${cleanTitle(finishedWorkers[0]?.title ?? "Worker", "Worker")} finished`
      : `${String(finishedWorkers.length)} workers finished`;
  }
  switch (entry.state) {
    case "needs-you":
      return "Waiting for your input";
    case "failed":
      return "Stopped on an error";
    case "blocked":
      return "Blocked on checks or prerequisites";
    case "working":
      return "Turn is running";
    case "waiting":
      return "Waiting for external update";
    case "paused":
      return "Interrupted before completion";
    case "finished":
      return "Completed turn ready for review";
    case "settled":
      return "Settled";
    case "idle":
      return thread === undefined ? "No messages yet" : "No new changes";
  }
}

function deriveNextStepOwner(
  entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>,
  decisions: ReadonlyArray<NavigatorBriefingDecision>,
  thread: NavigatorFollowingThreadFacts | undefined,
  activeWorkers: ReadonlyArray<NavigatorFollowingThreadFacts>,
): string {
  if (decisions.length > 0 || entry.state === "needs-you") {
    const first = decisions[0];
    return first === undefined ? "You" : `You (${first.origin.threadTitle})`;
  }
  if (entry.state === "failed" || entry.state === "blocked") {
    return "You (review failure)";
  }
  if (entry.state === "working") {
    if (entry.role === "coordinator") {
      return `Coordinator: ${entry.title}`;
    }
    if (entry.role === "project-conversation") {
      return entry.projectName === undefined
        ? "Project conversation"
        : `Project conversation (${entry.projectName})`;
    }
    return `Agent (${entry.title})`;
  }
  if (entry.state === "waiting") {
    if (thread?.limited === true || activeWorkers.some((worker) => worker.limited === true)) {
      return "You (wait for usage limit reset or switch model)";
    }
    const runningWorkers = activeWorkers.filter((worker) => worker.executing === true);
    if (runningWorkers.length > 0) return `Coordinator: ${entry.title}`;
    return "Waiting on checks or external update";
  }
  if (entry.state === "paused") {
    return "You (resume or follow up)";
  }
  if (entry.state === "settled") {
    return "Settled";
  }
  if (entry.state === "finished") {
    return "You (review result)";
  }
  return "You (start or assign work)";
}

function compareBriefingItems(left: NavigatorBriefingItem, right: NavigatorBriefingItem): number {
  const rankDiff = navigatorSavedStateRank(left.state) - navigatorSavedStateRank(right.state);
  if (rankDiff !== 0) return rankDiff;
  const leftMs =
    left.updatedAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(left.updatedAt);
  const rightMs =
    right.updatedAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(right.updatedAt);
  if (rightMs !== leftMs) return rightMs - leftMs;
  return String(left.selectionId).localeCompare(String(right.selectionId));
}

function newestTimestamp(candidates: ReadonlyArray<string | undefined>): string | undefined {
  let best: string | undefined;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const ms = Date.parse(candidate);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = candidate;
    }
  }
  return best;
}

function cleanTitle(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed.length === 0 ? fallback : trimmed;
}

export { compareNavigatorSavedAccessibleEntries, decodeThreadId };
