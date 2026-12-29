import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  MAX_ACTIVE_WORK_LINKS,
  MAX_NAVIGATOR_BRIEFING_DECISIONS,
  MAX_NAVIGATOR_SAVED_CANDIDATES,
  decodeNavigatorBriefing,
  decodeNavigatorSavedCandidateList,
  decodeNavigatorSavedFollowingState,
  decodeThreadId,
  decodeUtcTimestamp,
  isThreadPendingRequest,
  type ActiveWorkIssue,
  type ActiveWorkPullRequest,
  type ActiveWorkRow,
  type CoordinatorProgressLine,
  type HostId,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorBriefingDecisionKind,
  type NavigatorBriefingItem,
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
  readonly listPendingRequests: (
    windowId: WindowId,
  ) => Promise<PendingRequestList> | PendingRequestList;
  readonly listRemoteHosts?: () => ReadonlyArray<NavigatorFollowingRemoteHost>;
  readonly readRemoteSavedEntry?: (
    windowId: WindowId,
    hostId: HostId,
    target: NavigatorSavedTarget,
  ) => Promise<NavigatorFollowingRemoteResolution | undefined>;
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

interface ResolvedSelectionContext {
  readonly entry: NavigatorSavedEntry;
  readonly decisions: ReadonlyArray<NavigatorBriefingDecision>;
  readonly briefingItem?: NavigatorBriefingItem;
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

/**
 * Authoritative host service for Navigator's explicit Saved following
 * selections and on-demand **Report back** briefings.
 *
 * Hard boundaries enforced here:
 * 1. Every read, save, browse, and briefing rechecks live access on the host;
 *    revoked or inaccessible Projects and threads never expose titles, Project
 *    names, summaries, progress lines, or decisions.
 * 2. Reading or reopening Saved following never triggers a provider turn, model
 *    call, or automatic briefing. Only explicit `requestBriefing` synthesizes
 *    a briefing, purely from host-verified facts.
 * 3. Any cached briefing is held outside the append-only journal and scrubbed
 *    in place whenever access is lost or an entry is unfollowed, removing
 *    revoked details from both open views and saved briefing state immediately.
 * 4. Works identically when experimental Bots are off and grants Navigator zero
 *    new authority over any Project, coordinator, or worker.
 */
export class NavigatorSavedFollowingService {
  readonly #store: NavigatorSavedFollowingStore;
  readonly #data: () => NavigatorSavedFollowingDataPort | undefined;
  readonly #clock: () => string;
  readonly #onChanged: (() => void) | undefined;
  #cachedBriefing: NavigatorBriefing | null = null;

  constructor(options: NavigatorSavedFollowingServiceOptions) {
    this.#store = options.store;
    this.#data = options.data;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#onChanged = options.onChanged;
  }

  /**
   * Read all explicit Saved selections with live access rechecks and live
   * verified status, plus any previously requested briefing scrubbed against
   * current access. Never generates a briefing or calls a model.
   */
  async readState(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    const records = this.#store.list();
    const snapshot = await this.#loadSnapshot(windowId);
    if (snapshot === undefined) {
      const unavailableEntries = records.map((record) =>
        unavailableEntry(record, "unavailable", "Following status unavailable"),
      );
      this.#scrubCachedBriefingInPlace(unavailableEntries);
      return decodeNavigatorSavedFollowingState({
        kind: "navigator-saved-following-state",
        entries: unavailableEntries,
        uniqueDecisionCount: 0,
        briefing: this.#cachedBriefing,
      });
    }

    const resolved = await Promise.all(
      records.map((record) => this.#resolveRecord(windowId, record, snapshot)),
    );
    const entries = resolved.map((item) => item.entry);
    const uniqueDecisions = deduplicateNavigatorDecisions(
      resolved.flatMap((item) => item.decisions),
    );
    this.#scrubCachedBriefingInPlace(entries);

    return decodeNavigatorSavedFollowingState({
      kind: "navigator-saved-following-state",
      entries,
      uniqueDecisionCount: uniqueDecisions.length,
      briefing: this.#cachedBriefing,
    });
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
    const snapshot = await this.#loadSnapshot(windowId);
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
      this.#cachedBriefing = null;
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
   * Explicitly synthesize a fresh on-demand briefing on what changed, what is
   * blocked, who owns the next step, and which deduplicated decisions need the
   * person. Never called automatically on open or refresh; makes zero model calls.
   */
  async requestBriefing(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    const records = this.#store.list();
    if (records.length === 0) {
      this.#cachedBriefing = null;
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
    this.#cachedBriefing = briefing;
    this.#onChanged?.();

    return decodeNavigatorSavedFollowingState({
      kind: "navigator-saved-following-state",
      entries,
      uniqueDecisionCount: decisions.length,
      briefing,
    });
  }

  /** Hide and discard the cached briefing without touching Saved selections. */
  async dismissBriefing(windowId: WindowId): Promise<NavigatorSavedFollowingState> {
    if (this.#cachedBriefing !== null) {
      this.#cachedBriefing = null;
      this.#onChanged?.();
    }
    return await this.readState(windowId);
  }

  /**
   * List eligible ordinary threads, workers, named coordinators, and permanent
   * Project conversations that this window can currently access, for Navigator's
   * Browse picker. Never creates a thread or starts a turn.
   */
  async listCandidates(windowId: WindowId): Promise<NavigatorSavedCandidateList> {
    const snapshot = await this.#loadSnapshot(windowId);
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

    // 2. Active eligible threads, named coordinators, and workers.
    for (const thread of snapshot.threadsByKey.values()) {
      if (thread.lifecycle !== "active") continue;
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

    const roleOrder: Readonly<Record<NavigatorSavedEntryRole, number>> = {
      "project-conversation": 0,
      coordinator: 1,
      thread: 2,
      worker: 3,
    };
    candidates.sort(
      (left, right) =>
        (left.projectName ?? "No Project").localeCompare(right.projectName ?? "No Project") ||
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
   * Project never exposes its title in Recent either.
   */
  async filterAccessibleRecent<
    T extends { readonly mode: FolderBoundRoute; readonly threadId: string },
  >(windowId: WindowId, recent: ReadonlyArray<T>): Promise<ReadonlyArray<T>> {
    const snapshot = await this.#loadSnapshot(windowId);
    if (snapshot === undefined) return recent;
    return recent.filter((item) => {
      if (!snapshot.enabledModeSet.has(item.mode)) return false;
      const thread = snapshot.threadsByKey.get(`${item.mode}:${String(item.threadId)}`);
      if (thread === undefined || thread.lifecycle !== "active") return false;
      if (thread.projectId === null) return false;
      const project = snapshot.projectsById.get(String(thread.projectId));
      return project !== undefined && project.accessible;
    });
  }

  async #loadSnapshot(windowId: WindowId): Promise<LiveHostSnapshot | undefined> {
    const port = this.#data();
    if (port === undefined) return undefined;
    const enabledModeSet = new Set(port.enabledModes());
    const [projects, codeThreads, workThreads, activeWork, pendingRequests] = await Promise.all([
      port.listProjects(windowId),
      enabledModeSet.has(THREAD_ROUTE.checkout) ? port.listCodeThreads(windowId) : [],
      enabledModeSet.has(THREAD_ROUTE.folder) ? port.listWorkThreads(windowId) : [],
      port.listActiveWork(windowId),
      port.listPendingRequests(windowId),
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

    if (!snapshot.enabledModeSet.has(target.mode)) {
      throw new NavigatorAssistantServiceError("unavailable", "That mode is not enabled.");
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
    if (thread === undefined || thread.lifecycle !== "active") {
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
    if (String(target.hostId) !== String(snapshot.port.localHostId)) {
      return await this.#resolveRemoteRecord(windowId, record, snapshot);
    }

    if (!snapshot.enabledModeSet.has(target.mode)) {
      return {
        entry: unavailableEntry(record, "unavailable", "Access unavailable"),
        decisions: [],
      };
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
      const entry: NavigatorSavedEntry = {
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
          workers:
            thread === undefined
              ? []
              : this.#accessibleWorkersOf(target.mode, thread.threadId, snapshot),
        }),
      };
    }

    const thread = snapshot.threadsByKey.get(threadKey(target.mode, target.threadId));
    if (thread === undefined || thread.lifecycle !== "active") {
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

    const entry: NavigatorSavedEntry = {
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

    return {
      entry,
      decisions,
      briefingItem: this.#buildBriefingItem({
        entry,
        thread,
        decisions,
        activeRow: snapshot.activeWorkByKey.get(threadKey(thread.mode, thread.threadId)),
        workers: isCoordinator
          ? this.#accessibleWorkersOf(thread.mode, thread.threadId, snapshot)
          : [],
      }),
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
    const entry: NavigatorSavedEntry = {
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
      }),
    };
  }

  #accessibleWorkersOf(
    mode: ThreadRoute,
    coordinatorThreadId: ThreadId,
    snapshot: LiveHostSnapshot,
  ): ReadonlyArray<NavigatorFollowingThreadFacts> {
    const raw = snapshot.workersByCoordinatorKey.get(threadKey(mode, coordinatorThreadId)) ?? [];
    return raw.filter((worker) => {
      if (worker.lifecycle !== "active") return false;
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
    if (owner === undefined || owner.lifecycle !== "active") return undefined;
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
    const workers = isCoordinator ? this.#accessibleWorkersOf(mode, thread.threadId, snapshot) : [];
    const progress =
      thread.coordinatorProgress ??
      activeRow?.coordinatorProgress ??
      (isCoordinator
        ? deriveCoordinatorProgress({
            coordinator: toProgressFacts(thread),
            workers: workers.map(toProgressFacts),
            allowWorkerTitles: true,
          })
        : undefined);

    const activeWorkers = workers.filter(
      (worker) => worker.completedAt === undefined && worker.completionConfirmed !== true,
    );
    const boardGroup = activeRow === undefined ? undefined : threadBoardGroup(activeRow.board);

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
    } else if (thread.interrupted === true || boardGroup === "paused") {
      state = "paused";
    } else if (
      thread.hasPendingChecks === true ||
      thread.limited === true ||
      thread.waitingSince !== undefined ||
      activeWorkers.some(
        (worker) =>
          worker.hasPendingChecks === true ||
          worker.limited === true ||
          worker.waitingSince !== undefined,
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
    return {
      state,
      progress,
      updatedAt: updated === undefined ? undefined : decodeUtcTimestamp(updated),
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
    const origin = {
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
      target.push({
        decisionId: canonicalPendingRequestKey(request),
        kind: pendingRequestDecisionKind(request),
        prompt: cleanTitle(request.text, "Needs your decision"),
        requestedAt: request.requestedAt,
        origin,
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
        origin,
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
  }): NavigatorBriefingItem {
    const { entry, thread, decisions, activeRow, workers } = input;
    const pullRequests = (thread?.pullRequests ?? activeRow?.pullRequests ?? []).slice(
      0,
      MAX_ACTIVE_WORK_LINKS,
    );
    const issues = (thread?.issues ?? activeRow?.issues ?? []).slice(0, MAX_ACTIVE_WORK_LINKS);
    const activeWorkers = workers.filter(
      (worker) => worker.completedAt === undefined && worker.completionConfirmed !== true,
    );

    const blockedBy = deriveBlockedBy(entry, decisions, thread, activeWorkers);
    const whatChanged = deriveWhatChanged(entry, pullRequests, thread, activeWorkers);
    const nextStepOwner = deriveNextStepOwner(entry, decisions, activeWorkers);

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

  #scrubCachedBriefingInPlace(currentEntries: ReadonlyArray<NavigatorSavedEntry>): void {
    if (this.#cachedBriefing === null) return;
    if (currentEntries.length === 0) {
      this.#cachedBriefing = null;
      return;
    }
    const scrubbed = scrubNavigatorBriefing({
      briefing: this.#cachedBriefing,
      currentEntries,
    });
    if (scrubbed.changed) {
      this.#cachedBriefing = scrubbed.briefing;
    }
  }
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

function canonicalPendingRequestKey(request: ThreadPendingRequest): string {
  if (request.kind === "decision" && request.deferralKey !== undefined) {
    return `decision:${request.mode}:${String(request.threadId)}:${request.deferralKey}`;
  }
  if (request.kind === "child-approval" || request.kind === "child-question") {
    return `${request.kind}:${request.mode}:${String(request.threadId)}:${String(request.child.runId)}:${request.text}`;
  }
  if (request.kind === "lead-approval" || request.kind === "lead-question") {
    return `${request.kind}:${request.mode}:${String(request.threadId)}:${request.text}`;
  }
  return `${request.kind}:${request.mode}:${String(request.threadId)}:${JSON.stringify(request.answer)}`;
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
  if (thread?.limited === true || activeWorkers.some((worker) => worker.limited === true)) {
    return "Paused at provider usage limit";
  }
  return undefined;
}

function deriveWhatChanged(
  entry: Extract<NavigatorSavedEntry, { readonly access: "accessible" }>,
  pullRequests: ReadonlyArray<ActiveWorkPullRequest>,
  thread: NavigatorFollowingThreadFacts | undefined,
  activeWorkers: ReadonlyArray<NavigatorFollowingThreadFacts>,
): string {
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
      return "Paused before completion";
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
