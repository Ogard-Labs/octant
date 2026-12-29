import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ActiveWorkIssue,
  ActiveWorkPullRequest,
  ActiveWorkRow,
  CheckoutThreadNavigation,
  FolderThreadNavigation,
  FolderlessThreadNavigation,
  PendingRequestList,
  ProductSurfaceSettings,
  Project,
  ProjectId,
  WindowId,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { enabledModes } from "@octant/domain";
import { projectConversationId } from "../checkout/projectConversationBinding";
import { folderProjectConversationId } from "../folder/folderProjectConversationBinding";
import type { Journal } from "../persistence/journal";
import type {
  NavigatorFollowingProjectFacts,
  NavigatorFollowingThreadFacts,
  NavigatorSavedFollowingDataPort,
} from "./navigatorSavedFollowingService";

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
  readonly listPendingRequests: (windowId: WindowId) => Promise<PendingRequestList>;
}

/**
 * Host adapter feeding `NavigatorSavedFollowingService` strictly from existing
 * read-only navigation, active-work, pending-request, and Project authority
 * ports. Performs zero model or provider calls.
 */
export function createHostNavigatorSavedFollowingPort(
  deps: HostNavigatorSavedFollowingPortDependencies,
): NavigatorSavedFollowingDataPort {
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
        const updatedAt = latestIso(thread.updatedAt, activity?.lastTurnAt);
        const lastTurnCompletedAt =
          activity?.lastTurnAt !== undefined &&
          runtime?.executing !== true &&
          runtime?.latestTurnFailed !== true &&
          awaitingKind === undefined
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
          ...(runtime?.limited !== undefined ? { limited: true } : {}),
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
        const updatedAt = latestIso(thread.updatedAt, runtime?.lastTurnAt);
        const lastTurnCompletedAt =
          runtime?.lastTurnAt !== undefined &&
          runtime.executing !== true &&
          runtime.latestTurnFailed !== true &&
          awaitingKind === undefined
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
          ...(runtime?.limited !== undefined ? { limited: true } : {}),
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
        const awaitingKind = thread.awaitingInput === true ? "user-input" : undefined;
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
          updatedAt: thread.updatedAt,
        };
      }),
    projectConversationThreadId: (mode, projectId: ProjectId) =>
      mode === THREAD_ROUTE.checkout
        ? projectConversationId(deps.journal, projectId)
        : folderProjectConversationId(deps.journal, projectId),
    listActiveWork: deps.listActiveWork,
    listPendingRequests: deps.listPendingRequests,
  };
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
