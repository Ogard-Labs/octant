import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  LOCAL_HOST_ID,
  decodeHostId,
  decodeProjectId,
  decodeSiblingThreadId,
  decodeThreadId,
  type ActiveWorkIssue,
  type ActiveWorkPullRequest,
  type ActiveWorkRow,
  type CheckoutThreadNavigation,
  type FolderThreadNavigation,
  type FolderlessThreadNavigation,
  type HostId,
  type NavigatorSavedAccessibleState,
  type NavigatorSavedEntryRole,
  type NavigatorSavedTarget,
  type PendingRequestList,
  type ProductSurfaceSettings,
  type Project,
  type ProjectId,
  type SiblingThreadRow,
  type WindowId,
} from "@octant/contracts";
import { enabledModes, parseRemoteSiblingThreadReference, threadBoardGroup } from "@octant/domain";
import { projectConversationId } from "../checkout/projectConversationBinding";
import { folderProjectConversationId } from "../folder/folderProjectConversationBinding";
import type { RemoteThreadsListResult, RemoteThreadsPort } from "../hub/remoteThreadsClient";
import type { Journal } from "../persistence/journal";
import type {
  NavigatorFollowingProjectFacts,
  NavigatorFollowingRemoteCandidate,
  NavigatorFollowingRemoteHost,
  NavigatorFollowingRemoteResolution,
  NavigatorFollowingThreadFacts,
  NavigatorSavedFollowingDataPort,
} from "./navigatorSavedFollowingService";

export type HostNavigatorRemoteThreadsPort = Pick<RemoteThreadsPort, "members" | "list" | "state">;

export interface HostNavigatorSavedFollowingPortDependencies {
  readonly journal: Pick<Journal, "replayAggregate">;
  readonly localHostName: () => string;
  readonly readSettings: () => ProductSurfaceSettings;
  readonly readProjects: () => ReadonlyArray<Project>;
  readonly windowCanReachProject: (windowId: WindowId, project: Project) => boolean;
  readonly codeNavigation: (
    windowId: WindowId,
  ) => CheckoutThreadNavigation | Promise<CheckoutThreadNavigation>;
  readonly workNavigation: (
    windowId: WindowId,
  ) => FolderThreadNavigation | Promise<FolderThreadNavigation>;
  readonly chatNavigation: () => FolderlessThreadNavigation;
  readonly listActiveWork: (windowId: WindowId) => Promise<ReadonlyArray<ActiveWorkRow>>;
  /** Must be a strictly read-only, side-effect-free reader (e.g. `pendingRequestService.listPassive`). */
  readonly listPendingRequests: (windowId: WindowId) => Promise<PendingRequestList>;
  /**
   * Read-only signed hub peer-threads port (bound via `hostSiblingThreadsSlot`
   * once remote wiring completes). Used only for passive member discovery,
   * `list`, and `state` checks — never invokes `act` or remote turns.
   */
  readonly remoteThreads?: () => HostNavigatorRemoteThreadsPort | undefined;
}

/**
 * Host adapter feeding `NavigatorSavedFollowingService` strictly from existing
 * read-only navigation, active-work, passive pending-request, Project
 * authority, and linked-computer peer-threads ports. Performs zero model or
 * provider calls and never starts remote turns.
 */
export function createHostNavigatorSavedFollowingPort(
  deps: HostNavigatorSavedFollowingPortDependencies,
): NavigatorSavedFollowingDataPort {
  // Coalesce only concurrent in-flight `remote.list(memberId)` calls during the
  // same read pass; entries are deleted on settlement so nothing is ever cached.
  const inFlightRemoteLists = new Map<string, Promise<RemoteThreadsListResult>>();

  const listRemoteMember = (
    remote: HostNavigatorRemoteThreadsPort,
    memberId: ReturnType<HostNavigatorRemoteThreadsPort["members"]>[number]["memberId"],
  ): Promise<RemoteThreadsListResult> => {
    const key = String(memberId);
    const existing = inFlightRemoteLists.get(key);
    if (existing !== undefined) return existing;
    const promise = remote.list(memberId).finally(() => {
      if (inFlightRemoteLists.get(key) === promise) {
        inFlightRemoteLists.delete(key);
      }
    });
    inFlightRemoteLists.set(key, promise);
    return promise;
  };

  return {
    localHostId: LOCAL_HOST_ID,
    localHostName: deps.localHostName,
    enabledModes: () => enabledModes(deps.readSettings()),
    listProjects: (windowId): ReadonlyArray<NavigatorFollowingProjectFacts> =>
      deps.readProjects().map((project) => ({
        id: project.id,
        name: project.name,
        type: project.type,
        lifecycle: project.lifecycle,
        ...(project.type !== THREAD_ROUTE.text &&
        "origin" in project &&
        project.origin !== undefined
          ? { origin: project.origin }
          : {}),
        accessible:
          project.lifecycle === "active" &&
          (project.type === THREAD_ROUTE.text
            ? true
            : deps.windowCanReachProject(windowId, project)),
      })),
    listCodeThreads: async (windowId): Promise<ReadonlyArray<NavigatorFollowingThreadFacts>> => {
      const navigation = await deps.codeNavigation(windowId);
      const runtimeById = new Map(
        navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
      );
      const activityById = new Map(
        navigation.activity.map((entry) => [String(entry.threadId), entry] as const),
      );
      const plannerSet = new Set((navigation.plannerThreadIds ?? []).map(String));
      const projectConvSet = new Set((navigation.projectConversationIds ?? []).map(String));

      return navigation.threads.map((thread): NavigatorFollowingThreadFacts => {
        const id = String(thread.id);
        const runtime = runtimeById.get(id);
        const activity = activityById.get(id);
        const pullRequests = extractPullRequests(runtime);
        const issues = extractIssues(runtime);
        const checkStates = (
          runtime?.threadPullRequests?.items ??
          runtime?.pullRequestSummaries?.items ??
          []
        ).map((item) => item.checks);
        const hasFailingChecks = checkStates.includes("failing");
        const hasPendingChecks = !hasFailingChecks && checkStates.includes("pending");
        const awaitingKind =
          runtime?.awaitingKind ?? (runtime?.awaitingInput === true ? "approval" : undefined);
        const interrupted = thread.lifecycle === "interrupted";
        const limited = runtime?.limited !== undefined;
        const updatedAt = latestIso(thread.updatedAt, activity?.lastTurnAt);
        const lastTurnCompletedAt =
          activity?.lastTurnAt !== undefined &&
          runtime?.executing !== true &&
          runtime?.latestTurnFailed !== true &&
          awaitingKind === undefined &&
          !limited &&
          !interrupted
            ? activity.lastTurnAt
            : undefined;
        return {
          threadId: thread.id,
          mode: THREAD_ROUTE.checkout,
          projectId: thread.projectId,
          title: thread.title,
          lifecycle: thread.lifecycle,
          coordinator: thread.coordinator === true || plannerSet.has(id) || projectConvSet.has(id),
          projectConversation: projectConvSet.has(id),
          ...(thread.coordinatorThreadId === undefined
            ? {}
            : { coordinatorThreadId: thread.coordinatorThreadId }),
          ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
          ...(runtime?.executing === undefined ? {} : { executing: runtime.executing }),
          ...(awaitingKind === undefined ? {} : { awaitingKind }),
          ...(runtime?.latestTurnFailed === true ? { latestTurnFailed: true } : {}),
          ...(hasFailingChecks ? { hasFailingChecks: true } : {}),
          ...(hasPendingChecks ? { hasPendingChecks: true } : {}),
          ...(limited ? { limited: true } : {}),
          ...(runtime?.limited?.resetsAt === undefined
            ? {}
            : { limitedResetsAt: runtime.limited.resetsAt }),
          ...(interrupted ? { interrupted: true } : {}),
          ...(runtime?.waitingSince === undefined ? {} : { waitingSince: runtime.waitingSince }),
          ...(lastTurnCompletedAt === undefined ? {} : { lastTurnCompletedAt }),
          ...(updatedAt === undefined ? {} : { updatedAt }),
          ...(runtime?.coordinatorProgress === undefined
            ? {}
            : { coordinatorProgress: runtime.coordinatorProgress }),
          ...(pullRequests.length === 0 ? {} : { pullRequests }),
          ...(issues.length === 0 ? {} : { issues }),
        };
      });
    },
    listWorkThreads: async (windowId): Promise<ReadonlyArray<NavigatorFollowingThreadFacts>> => {
      const navigation = await deps.workNavigation(windowId);
      const runtimeById = new Map(
        navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
      );
      const coordinatorSet = new Set((navigation.coordinatorThreadIds ?? []).map(String));
      const projectConvSet = new Set((navigation.projectConversationIds ?? []).map(String));

      return navigation.threads.map((thread): NavigatorFollowingThreadFacts => {
        const id = String(thread.id);
        const runtime = runtimeById.get(id);
        const awaitingKind =
          runtime?.awaitingKind ?? (runtime?.awaitingInput === true ? "approval" : undefined);
        const limited = runtime?.limited !== undefined;
        const updatedAt = latestIso(thread.updatedAt, runtime?.lastTurnAt);
        const lastTurnCompletedAt =
          runtime?.lastTurnAt !== undefined &&
          runtime.executing !== true &&
          runtime.latestTurnFailed !== true &&
          awaitingKind === undefined &&
          !limited
            ? runtime.lastTurnAt
            : undefined;
        return {
          threadId: thread.id,
          mode: THREAD_ROUTE.folder,
          projectId: thread.projectId,
          title: thread.title,
          lifecycle: thread.lifecycle,
          coordinator: coordinatorSet.has(id) || projectConvSet.has(id),
          projectConversation: projectConvSet.has(id),
          ...(thread.coordinatorThreadId === undefined
            ? {}
            : { coordinatorThreadId: thread.coordinatorThreadId }),
          ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
          ...(thread.completionConfirmed === true ? { completionConfirmed: true } : {}),
          ...(runtime?.executing === undefined ? {} : { executing: runtime.executing }),
          ...(awaitingKind === undefined ? {} : { awaitingKind }),
          ...(runtime?.latestTurnFailed === true ? { latestTurnFailed: true } : {}),
          ...(limited ? { limited: true } : {}),
          ...(runtime?.limited?.resetsAt === undefined
            ? {}
            : { limitedResetsAt: runtime.limited.resetsAt }),
          ...(runtime?.waitingSince === undefined ? {} : { waitingSince: runtime.waitingSince }),
          ...(lastTurnCompletedAt === undefined ? {} : { lastTurnCompletedAt }),
          ...(updatedAt === undefined ? {} : { updatedAt }),
          ...(runtime?.coordinatorProgress === undefined
            ? {}
            : { coordinatorProgress: runtime.coordinatorProgress }),
        };
      });
    },
    listChatThreads: (): ReadonlyArray<NavigatorFollowingThreadFacts> =>
      deps.chatNavigation().threads.map((thread): NavigatorFollowingThreadFacts => {
        const awaitingKind =
          thread.awaitingKind ?? (thread.awaitingInput === true ? "user-input" : undefined);
        const limited = thread.limited !== undefined;
        return {
          threadId: thread.id,
          mode: THREAD_ROUTE.text,
          projectId: thread.projectId ?? null,
          title: thread.title,
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
          executing: thread.executing,
          ...(awaitingKind === undefined ? {} : { awaitingKind }),
          ...(thread.latestTurnFailed === true ? { latestTurnFailed: true } : {}),
          ...(limited ? { limited: true } : {}),
          ...(thread.limited?.resetsAt === undefined
            ? {}
            : { limitedResetsAt: thread.limited.resetsAt }),
          updatedAt: thread.updatedAt,
        };
      }),
    projectConversationThreadId: (mode, projectId: ProjectId) =>
      mode === THREAD_ROUTE.checkout
        ? projectConversationId(deps.journal, projectId)
        : folderProjectConversationId(deps.journal, projectId),
    listActiveWork: deps.listActiveWork,
    listPendingRequests: deps.listPendingRequests,
    listRemoteHosts: (): ReadonlyArray<NavigatorFollowingRemoteHost> => {
      const remote = deps.remoteThreads?.();
      if (remote === undefined) return [];
      const hosts: NavigatorFollowingRemoteHost[] = [];
      for (const member of remote.members()) {
        try {
          hosts.push({
            hostId: decodeHostId(String(member.memberId)),
            name: member.name,
            reach: "ready",
          });
        } catch {
          // Ignore malformed member IDs rather than failing local reads.
        }
      }
      return hosts;
    },
    readRemoteSavedEntry: async (
      _windowId: WindowId,
      hostId: HostId,
      target: NavigatorSavedTarget,
    ): Promise<NavigatorFollowingRemoteResolution | undefined> => {
      const enabled = new Set(enabledModes(deps.readSettings()));
      if (!enabled.has(target.mode)) {
        return { access: "unavailable" };
      }
      const remote = deps.remoteThreads?.();
      if (remote === undefined) return { access: "unavailable" };
      const member = remote.members().find((entry) => String(entry.memberId) === String(hostId));
      if (member === undefined) return { access: "unavailable" };
      if (
        target.kind !== "thread" ||
        target.projectId === null ||
        target.mode === THREAD_ROUTE.text
      ) {
        return { access: "unavailable" };
      }

      const listed = await listRemoteMember(remote, member.memberId);
      if (listed.status === "refused") {
        return {
          access:
            listed.kind === "unauthorized" || listed.kind === "unsupported"
              ? "unavailable"
              : "stale",
        };
      }

      const matched = listed.response.threads.find((row) => {
        const parsed = parseRemoteSiblingThreadReference(row.reference);
        if (parsed === undefined) return false;
        if (
          String(parsed.memberId) !== String(member.memberId) ||
          String(parsed.projectId) !== String(target.projectId) ||
          String(parsed.threadId) !== String(target.threadId)
        ) {
          return false;
        }
        return row.mode === undefined || row.mode === target.mode;
      });

      if (matched !== undefined) {
        return {
          access: "accessible",
          hostName: member.name,
          role: remoteRowRole(matched),
          ...(matched.projectTitle === undefined ? {} : { projectName: matched.projectTitle }),
          title: matched.title,
          state: remoteRowState(matched),
          updatedAt: matched.stateChangedAt,
          ...(matched.pullRequests === undefined ? {} : { pullRequests: matched.pullRequests }),
          ...(matched.issues === undefined ? {} : { issues: matched.issues }),
        };
      }

      // Not in the open peer list: check closed-set state on the remote host to
      // distinguish settled/done work from revoked access or offline peers.
      let siblingThreadId: ReturnType<typeof decodeSiblingThreadId>;
      try {
        siblingThreadId = decodeSiblingThreadId(String(target.threadId));
      } catch {
        return { access: "unavailable" };
      }
      const checked = await remote.state(member.memberId, target.projectId, siblingThreadId);
      if (checked.status === "refused") {
        return {
          access:
            checked.kind === "unauthorized" || checked.kind === "unsupported"
              ? "unavailable"
              : "stale",
        };
      }
      const state: NavigatorSavedAccessibleState =
        checked.response.state === "done"
          ? "settled"
          : checked.response.state === "working"
            ? "working"
            : checked.response.state === "waiting"
              ? "needs-you"
              : checked.response.lastCompletedTurnId !== undefined
                ? "finished"
                : "idle";
      const updatedAt = checked.response.doneAt ?? checked.response.lastCompletedTurnAt;
      return {
        access: "accessible",
        hostName: member.name,
        role: "thread",
        state,
        ...(updatedAt === undefined ? {} : { updatedAt }),
      };
    },
    listRemoteCandidates: async (): Promise<ReadonlyArray<NavigatorFollowingRemoteCandidate>> => {
      const remote = deps.remoteThreads?.();
      if (remote === undefined) return [];
      const enabled = new Set(enabledModes(deps.readSettings()));
      const members = remote.members();
      if (members.length === 0) return [];

      const batches = await Promise.all(
        members.map(async (member) => {
          const listed = await listRemoteMember(remote, member.memberId);
          if (listed.status === "refused")
            return [] as ReadonlyArray<NavigatorFollowingRemoteCandidate>;
          let hostId: HostId;
          try {
            hostId = decodeHostId(String(member.memberId));
          } catch {
            return [] as ReadonlyArray<NavigatorFollowingRemoteCandidate>;
          }
          const items: NavigatorFollowingRemoteCandidate[] = [];
          for (const row of listed.response.threads) {
            const parsed = parseRemoteSiblingThreadReference(row.reference);
            if (parsed === undefined || String(parsed.memberId) !== String(member.memberId)) {
              continue;
            }
            const mode = remoteRowMode(row);
            if (!enabled.has(mode)) continue;
            try {
              const projectId = decodeProjectId(String(parsed.projectId));
              const threadId = decodeThreadId(String(parsed.threadId));
              items.push({
                hostId,
                hostName: member.name,
                mode,
                projectId,
                ...(row.projectTitle === undefined ? {} : { projectName: row.projectTitle }),
                threadId,
                role: remoteRowRole(row),
                title: row.title,
                state: remoteRowState(row),
                updatedAt: row.stateChangedAt,
              });
            } catch {
              // Skip malformed peer rows rather than dropping healthy candidates.
            }
          }
          return items;
        }),
      );
      return batches.flat();
    },
  };
}

function remoteRowMode(row: SiblingThreadRow): FolderBoundRoute {
  if (row.mode !== undefined) return row.mode;
  return row.repository !== undefined ||
    row.branch !== undefined ||
    row.ownWorktree === true ||
    row.kind === "coordinator" ||
    row.kind === "worker"
    ? THREAD_ROUTE.checkout
    : THREAD_ROUTE.folder;
}

function remoteRowRole(row: SiblingThreadRow): NavigatorSavedEntryRole {
  if (row.kind === "coordinator") return "coordinator";
  if (row.kind === "worker") return "worker";
  return "thread";
}

function remoteRowState(row: SiblingThreadRow): NavigatorSavedAccessibleState {
  if (row.board !== undefined) {
    const group = threadBoardGroup(row.board);
    switch (group) {
      case "needs-you":
        return "needs-you";
      case "working":
        return "working";
      case "paused":
        return "paused";
      case "waiting":
        return "waiting";
      case "done":
        return "settled";
      case "finished":
        return "finished";
    }
  }
  switch (row.state) {
    case "waiting-for-person":
      return "needs-you";
    case "working":
      return "working";
    case "idle":
      return row.hasCompletedTurn === true ? "finished" : "idle";
  }
}

function extractPullRequests(
  runtime: CheckoutThreadNavigation["runtime"][number] | undefined,
): ReadonlyArray<ActiveWorkPullRequest> {
  const items = runtime?.threadPullRequests?.items ?? runtime?.pullRequestSummaries?.items ?? [];
  return items.map(({ identity }) => ({
    owner: identity.repositoryOwner,
    repository: identity.repositoryName,
    number: identity.number,
  }));
}

function extractIssues(
  runtime: CheckoutThreadNavigation["runtime"][number] | undefined,
): ReadonlyArray<ActiveWorkIssue> {
  const items = runtime?.touchedIssues?.items ?? [];
  return items.map((issue) =>
    issue.forge === "github"
      ? {
          forge: issue.forge,
          owner: issue.owner,
          repository: issue.repository,
          number: issue.number,
        }
      : { forge: issue.forge, identifier: issue.identifier },
  );
}

function latestIso(left: string | undefined, right: string | undefined): string | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Date.parse(right) > Date.parse(left) ? right : left;
}
