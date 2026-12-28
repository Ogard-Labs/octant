import {
  THREAD_COMMAND_PATH,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { advertiseListChanges, listChangesQuery, ListChanges } from "./listChanges";
import type { ThreadRoute } from "@octant/contracts";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { THREAD_HELPER_MODEL_REFUSALS } from "@octant/domain/thread-helper-model-policy";
import { withReadStateForRequest } from "./threadReads/readStateRows";
import {
  FolderThreadFailure as FolderThreadFailureSchema,
  decodeWorkBoardQuery,
  decodeWorkBoardView,
  decodeWorkCoordinatorCommand,
  decodeWorkCoordinatorCommandOutcome,
  decodeWorkCoordinatorProposalCommand,
  decodeWorkCoordinatorProposalOutcome,
  decodeWorkCoordinatorView,
  decodeFolderThreadBootstrap,
  decodeFolderArchivedThreads,
  decodeFolderThreadView,
  decodeFolderThreadNavigation,
  decodeFolderThreadCommand,
  decodeFolderThreadCommandResult,
  decodeFolderTranscriptSearch,
  type EventActor,
  type WorkBoardQuery,
  type WorkBoardView,
  type WorkCoordinatorCommand,
  type WorkCoordinatorCommandOutcome,
  type WorkCoordinatorProposalCommand,
  type WorkCoordinatorProposalOutcome,
  type WorkCoordinatorView,
  type FolderThreadBootstrap,
  type FolderArchivedThreads,
  type FolderSettings,
  type ThreadWithFolderGrant,
  type FolderThreadNavigation,
  type FolderThreadCommand,
  type FolderThreadCommandResult,
  type FolderThreadFailure,
  type FolderTranscriptSearch,
  type WindowId,
} from "@octant/contracts";
import {
  NATIVE_ARTIFACTS_LOCAL_ONLY,
  refusesThreadDocumentDelivery,
} from "./threadDocumentDeliveryAuthority";
import { Schema } from "effect";
import { DEFAULT_ARCHIVED_THREADS_PAGE, isArchivedThreadsLimit } from "./archivedThreadsPage";
import { isAgentGrantSession, principalActsAsHostPerson } from "./clientPrincipal";
import { hubActRefusal, type HubActScopePort } from "./hub/hubActScope";
import {
  authenticateRoutePrincipal,
  boundPrincipalIsHubIntroduced,
  boundPrincipalIsRestricted,
  boundPrincipalIsAgent,
  boundPrincipalIsThePerson,
  readPrincipalRouteContext,
} from "./principalRouteContext";
import { eventActorForPrincipal } from "./principalEventActor";
import { isLoopbackHostname } from "./shellRoutes";
import {
  refusesTerminalSessionImport,
  TERMINAL_SESSION_LOCAL_ONLY,
} from "./terminalSessions/terminalSessionAuthority";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { FolderThreadExecutionContext } from "./folder/folderThreadService";

const JSON_BODY_LIMIT = 1_048_576;
const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const decodeFolderThreadFailure = Schema.decodeUnknownSync(FolderThreadFailureSchema);

export interface FolderThreadRouteService {
  readonly bootstrap: (
    authenticatedWindowId: WindowId,
  ) => Promise<FolderThreadBootstrap> | FolderThreadBootstrap;
  readonly navigation: (
    authenticatedWindowId: WindowId,
  ) => Promise<FolderThreadNavigation> | FolderThreadNavigation;
  readonly settings: () => FolderSettings;
  /** One page of archived threads, newest first; see `FolderThreadService`. */
  readonly archivedThreads?: (
    authenticatedWindowId: WindowId,
    request: { readonly limit: number; readonly before?: string },
  ) => Promise<FolderArchivedThreads> | FolderArchivedThreads;
  /** One thread by id, archived or not; bootstrap leaves archived threads out. */
  readonly thread?: (
    authenticatedWindowId: WindowId,
    threadId: string,
  ) => Promise<ThreadWithFolderGrant> | ThreadWithFolderGrant;
  readonly listActiveThreads?: (
    authenticatedWindowId: WindowId,
  ) => ReadonlyArray<FolderThreadNavigation["threads"][number]>;
  readonly runningThreads?: (authenticatedWindowId: WindowId) => Promise<
    ReadonlyArray<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId: FolderThreadNavigation["threads"][number]["projectId"];
      readonly turnStartedAt?: string;
    }>
  >;
  readonly execute: (
    authenticatedWindowId: WindowId,
    command: unknown,
    executionContext?: FolderThreadExecutionContext,
  ) => Promise<FolderThreadCommandResult> | FolderThreadCommandResult;
  readonly queryBoard?: (
    authenticatedWindowId: WindowId,
    query: WorkBoardQuery,
  ) => Promise<WorkBoardView> | WorkBoardView;
  /** Message search over listed folder threads; absent, the route answers unavailable. */
  readonly searchTranscript?: (
    authenticatedWindowId: WindowId,
    query: string,
  ) => Promise<FolderTranscriptSearch> | FolderTranscriptSearch;
  readonly readCoordinator?: (
    authenticatedWindowId: WindowId,
    projectId: string,
  ) => Promise<WorkCoordinatorView> | WorkCoordinatorView;
  readonly executeCoordinator?: (
    authenticatedWindowId: WindowId,
    command: WorkCoordinatorCommand,
    actor?: EventActor,
  ) => Promise<WorkCoordinatorCommandOutcome> | WorkCoordinatorCommandOutcome;
  readonly executeCoordinatorProposal?: (
    authenticatedWindowId: WindowId,
    command: WorkCoordinatorProposalCommand,
    actor?: EventActor,
  ) => Promise<WorkCoordinatorProposalOutcome> | WorkCoordinatorProposalOutcome;
}

export interface FolderThreadRouteDependencies {
  /**
   * How far the host's own person has read each thread. Rows go out with it
   * only to that person's windows and devices.
   */
  readonly readPositions?: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
  readonly service: FolderThreadRouteService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly maxJsonBodySize?: number;
  readonly now?: () => number;
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may start a thread. */
  readonly hubActScope?: () => HubActScopePort | undefined;
}

export function createFolderThreadRouteHandler(dependencies: FolderThreadRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const changes = new ListChanges(now);
  const jsonLimit = dependencies.maxJsonBodySize ?? JSON_BODY_LIMIT;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      url.pathname !== "/api/work/navigation" &&
      url.pathname !== "/api/work/settings" &&
      url.pathname !== "/api/work/board" &&
      url.pathname !== "/api/work/transcript-search" &&
      !url.pathname.startsWith("/api/work/threads") &&
      !url.pathname.startsWith("/api/work/coordinator")
    ) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse(
        { category: "unsupported", message: "Thread API requests must use loopback." },
        400,
        null,
      );
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse(
        { category: "unsupported", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const isBootstrap = url.pathname === "/api/work/threads/bootstrap";
    const isNavigation = url.pathname === "/api/work/navigation";
    const isArchived = url.pathname === "/api/work/threads/archived";
    const isSettings = url.pathname === "/api/work/settings";
    const isCommands = url.pathname === THREAD_COMMAND_PATH.folder;
    const threadMatch =
      /^\/api\/work\/threads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        url.pathname,
      );
    const threadId = threadMatch?.[1];
    const isBoard = url.pathname === "/api/work/board";
    const isTranscriptSearch = url.pathname === "/api/work/transcript-search";
    const isCoordinatorCommands = url.pathname === "/api/work/coordinator/commands";
    const isCoordinatorProposalCommands =
      url.pathname === "/api/work/coordinator/proposals/commands";
    const coordinatorMatch = /^\/api\/work\/coordinator\/([^/]+)$/.exec(url.pathname);
    const coordinatorProjectId =
      coordinatorMatch !== null && !isCoordinatorCommands
        ? decodeURIComponent(coordinatorMatch[1] ?? "")
        : undefined;
    if (
      !isBootstrap &&
      !isNavigation &&
      !isArchived &&
      !isSettings &&
      threadId === undefined &&
      !isCommands &&
      !isBoard &&
      !isTranscriptSearch &&
      !isCoordinatorCommands &&
      !isCoordinatorProposalCommands &&
      coordinatorProjectId === undefined
    ) {
      return undefined;
    }

    let authenticated: ReturnType<typeof authenticateRoutePrincipal>;
    try {
      if (url.searchParams.has("windowId")) {
        throw new FolderThreadRouteRejected("Thread requests cannot supply window identity.", 400);
      }
      authenticated = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(
          { category: "unauthorized", message: "Thread request is unauthorized." },
          401,
          origin,
        );
      }
      return failureResponse(
        { category: "invalid", message: "Thread request is invalid." },
        400,
        origin,
      );
    }

    const authenticatedWindowId = authenticated.scopeId;
    // The bootstrap decorates both its runtime and its activity rows from one
    // lookup; looking up for each list ran the same query twice per read.
    let workPositions: ReadonlyMap<string, ThreadReadState> | undefined;
    const readWorkPositions = () =>
      (workPositions ??= dependencies.readPositions?.(THREAD_ROUTE.folder));
    const readStateRows = <T extends { readonly threadId: string }>(rows: ReadonlyArray<T>) =>
      withReadStateForRequest(request, rows, (row) => String(row.threadId), readWorkPositions);
    const withWorkReadState = <
      T extends {
        readonly runtime: ReadonlyArray<{ readonly threadId: string }>;
        readonly activity?: ReadonlyArray<{ readonly threadId: string }> | undefined;
      },
    >(
      answer: T,
    ): T => ({
      ...answer,
      runtime: readStateRows(answer.runtime),
      ...(answer.activity === undefined ? {} : { activity: readStateRows(answer.activity) }),
    });

    try {
      if (isBootstrap) {
        if (request.method !== "GET" || url.search !== "") {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        return jsonResponse(
          decodeFolderThreadBootstrap(
            withWorkReadState(await dependencies.service.bootstrap(authenticatedWindowId)),
          ),
          200,
          origin,
        );
      }
      if (isSettings) {
        if (request.method !== "GET" || url.search !== "") {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        return jsonResponse(dependencies.service.settings(), 200, origin);
      }
      if (isArchived) {
        if (
          request.method !== "GET" ||
          [...url.searchParams.keys()].some((key) => key !== "limit" && key !== "before")
        ) {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit === null ? DEFAULT_ARCHIVED_THREADS_PAGE : Number(rawLimit);
        if (!/^\d*$/.test(rawLimit ?? "") || !isArchivedThreadsLimit(limit)) {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        if (dependencies.service.archivedThreads === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Archived threads are unavailable." },
            503,
            origin,
          );
        }
        const before = url.searchParams.get("before");
        return jsonResponse(
          decodeFolderArchivedThreads(
            await dependencies.service.archivedThreads(
              authenticatedWindowId,
              before === null || before === "" ? { limit } : { limit, before },
            ),
          ),
          200,
          origin,
        );
      }
      if (threadId !== undefined) {
        if (request.method !== "GET" || url.search !== "") {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        if (dependencies.service.thread === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Thread read is unavailable." },
            503,
            origin,
          );
        }
        return jsonResponse(
          decodeFolderThreadView({
            thread: await dependencies.service.thread(authenticatedWindowId, threadId),
          }),
          200,
          origin,
        );
      }
      if (isNavigation) {
        const query = listChangesQuery(url.searchParams);
        if (
          request.method !== "GET" ||
          query === "invalid" ||
          url.searchParams.size !== (query === undefined ? 0 : 1)
        ) {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        const value = withWorkReadState(
          await dependencies.service.navigation(authenticatedWindowId),
        );
        const answer = changes.answer(query, authenticated.principal, value);
        const checked =
          "value" in answer
            ? { ...answer, value: decodeFolderThreadNavigation(answer.value) }
            : decodeFolderThreadNavigation(answer);
        return advertiseListChanges(jsonResponse(checked, 200, origin));
      }
      if (coordinatorProjectId !== undefined) {
        if (request.method !== "GET" || url.search !== "") {
          throw new FolderThreadRouteRejected("Coordinator request is invalid.", 400);
        }
        if (dependencies.service.readCoordinator === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Coordinator is unavailable." },
            503,
            origin,
          );
        }
        return jsonResponse(
          decodeWorkCoordinatorView(
            await dependencies.service.readCoordinator(authenticatedWindowId, coordinatorProjectId),
          ),
          200,
          origin,
        );
      }
      if (isTranscriptSearch) {
        if (request.method !== "GET" || [...url.searchParams.keys()].some((key) => key !== "q")) {
          throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
        }
        if (dependencies.service.searchTranscript === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Message search is unavailable." },
            503,
            origin,
          );
        }
        return jsonResponse(
          decodeFolderTranscriptSearch(
            await dependencies.service.searchTranscript(
              authenticatedWindowId,
              url.searchParams.get("q") ?? "",
            ),
          ),
          200,
          origin,
        );
      }
      if (request.method !== "POST" || url.search !== "") {
        throw new FolderThreadRouteRejected("Thread request is invalid.", 400);
      }
      requireJsonContentType(request);
      const body = await readBoundedBytes(request, jsonLimit);
      const value = parseJson(body);
      if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
        throw new FolderThreadRouteRejected("Thread requests cannot supply window identity.", 400);
      }
      if (isCoordinatorCommands) {
        if (refusesWorkCoordinatorAction(request)) {
          return failureResponse(
            { category: "unauthorized", message: WORK_COORDINATOR_PERSON_ONLY },
            403,
            origin,
          );
        }
        if (dependencies.service.executeCoordinator === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Coordinator is unavailable." },
            503,
            origin,
          );
        }
        let coordinatorCommand: WorkCoordinatorCommand;
        try {
          coordinatorCommand = decodeWorkCoordinatorCommand(value);
        } catch {
          throw new FolderThreadRouteRejected("Coordinator command is invalid.", 400);
        }
        return jsonResponse(
          decodeWorkCoordinatorCommandOutcome(
            await dependencies.service.executeCoordinator(
              authenticatedWindowId,
              coordinatorCommand,
              eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
            ),
          ),
          200,
          origin,
        );
      }
      if (isCoordinatorProposalCommands) {
        if (refusesWorkCoordinatorAction(request)) {
          return failureResponse(
            { category: "unauthorized", message: WORK_COORDINATOR_PERSON_ONLY },
            403,
            origin,
          );
        }
        if (dependencies.service.executeCoordinatorProposal === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Coordinator is unavailable." },
            503,
            origin,
          );
        }
        let proposalCommand: WorkCoordinatorProposalCommand;
        try {
          proposalCommand = decodeWorkCoordinatorProposalCommand(value);
        } catch {
          throw new FolderThreadRouteRejected("Coordinator proposal command is invalid.", 400);
        }
        if (proposalCommand.kind === "confirm-work-coordinator-proposal") {
          if (refusesTerminalSessionImport(request, proposalCommand.creation)) {
            return failureResponse(
              { category: "unauthorized", message: TERMINAL_SESSION_LOCAL_ONLY },
              403,
              origin,
            );
          }
          if (raisesWorkToFullAccess(proposalCommand.creation) && refusesFullAccessRaise(request)) {
            return failureResponse(
              { category: "unauthorized", message: WORK_FULL_ACCESS_LOCAL_ONLY },
              403,
              origin,
            );
          }
          if (loosensWorkStrict(proposalCommand.creation) && refusesFullAccessRaise(request)) {
            return failureResponse(
              { category: "unauthorized", message: WORK_STRICT_LOCAL_ONLY },
              403,
              origin,
            );
          }
        }
        return jsonResponse(
          decodeWorkCoordinatorProposalOutcome(
            await dependencies.service.executeCoordinatorProposal(
              authenticatedWindowId,
              proposalCommand,
              eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
            ),
          ),
          200,
          origin,
        );
      }
      if (isBoard) {
        if (dependencies.service.queryBoard === undefined) {
          return failureResponse(
            { category: "unavailable", message: "The Board is unavailable." },
            503,
            origin,
          );
        }
        let query: WorkBoardQuery;
        try {
          query = decodeWorkBoardQuery(value);
        } catch {
          throw new FolderThreadRouteRejected("Thread board query is invalid.", 400);
        }
        return jsonResponse(
          decodeWorkBoardView(await dependencies.service.queryBoard(authenticatedWindowId, query)),
          200,
          origin,
        );
      }
      const command = decodeFolderThreadCommand(value);
      // A device only the hub introduced starts a thread only in a Project the
      // member's Act item names, read at this start; the server always binds
      // the scope, so a route built without one belongs to no hub. A fork's
      // Project is its source's, which this route does not read, so a fork
      // from such a device is refused while this host is in a hub, as the
      // Code route does.
      const startProjectId =
        command.kind === THREAD_COMMAND.folder.create
          ? String(command.projectId)
          : command.kind === THREAD_COMMAND.folder.fork
            ? ""
            : undefined;
      if (startProjectId !== undefined && boundPrincipalIsHubIntroduced(request)) {
        const scope = dependencies.hubActScope?.();
        const refusal = hubActRefusal(scope, startProjectId, "start");
        if (refusal !== undefined) {
          // A fork is refused whatever Act names, so it says so rather than
          // pointing at a grant change that would not help.
          const decision = scope?.decide(startProjectId);
          const message =
            command.kind === THREAD_COMMAND.folder.fork &&
            decision?.status === "refused" &&
            decision.kind === "project-not-named"
              ? "A device the hub introduced cannot fork a thread on this computer while it is in a hub."
              : refusal;
          return failureResponse({ category: "unauthorized", message }, 403, origin);
        }
      }
      if (
        boundPrincipalIsRestricted(request) &&
        ((command.kind === THREAD_COMMAND.folder.changeAccess &&
          ((command.strict !== undefined &&
            (command.strict !== true || boundPrincipalIsAgent(request))) ||
            command.fullAccessSandbox !== undefined)) ||
          (command.kind === THREAD_COMMAND.folder.create &&
            ((command.strict !== undefined &&
              (command.strict !== true || boundPrincipalIsAgent(request))) ||
              command.fullAccessSandbox !== undefined)) ||
          (command.kind === THREAD_COMMAND.folder.updateSettings &&
            ((command.defaultStrict !== undefined &&
              (command.defaultStrict !== true || boundPrincipalIsAgent(request))) ||
              command.defaultFullAccessSandbox !== undefined)))
      )
        return failureResponse(
          {
            category: "unauthorized",
            message:
              "Only you, from a window or a device you paired, can change Strict protections.",
          },
          403,
          origin,
        );

      if (command.kind === THREAD_COMMAND.folder.changeBrowserProfile) {
        return failureResponse(
          {
            category: "unauthorized",
            message: "Choose the default Browser profile through this task’s Browser control.",
          },
          403,
          origin,
        );
      }
      if (
        command.kind === THREAD_COMMAND.folder.changeDocumentDelivery &&
        refusesThreadDocumentDelivery(request, command.documentDelivery)
      ) {
        return failureResponse(
          { category: "unauthorized", message: NATIVE_ARTIFACTS_LOCAL_ONLY },
          403,
          origin,
        );
      }
      if (
        command.kind === THREAD_COMMAND.folder.create &&
        refusesTerminalSessionImport(request, command)
      ) {
        return failureResponse(
          { category: "unauthorized", message: TERMINAL_SESSION_LOCAL_ONLY },
          403,
          origin,
        );
      }
      // A hub-introduced device or an agent grant may lower a thread; raising
      // one, or the default new threads start at, to Full access is the
      // person's choice, at a window on this host or on a device they paired,
      // as it is for Code.
      if (raisesWorkToFullAccess(command) && refusesFullAccessRaise(request)) {
        return failureResponse(
          { category: "unauthorized", message: WORK_FULL_ACCESS_LOCAL_ONLY },
          403,
          origin,
        );
      }
      // The per-run Full access flag is typed by the person on `octant agent`
      // at this host; no device and no agent grant sets it.
      if (
        (command.kind === THREAD_COMMAND.folder.changeAccess ||
          command.kind === THREAD_COMMAND.folder.create) &&
        command.fullAccessRunFlag === true &&
        readPrincipalRouteContext(request)?.principal.kind === "remote-device"
      ) {
        return failureResponse(
          {
            category: "unauthorized",
            message:
              "The per-run Full access flag is set by the person on `octant agent` on this host.",
          },
          403,
          origin,
        );
      }
      // Turning Strict off widens what a provider may do, so it follows the
      // same rule: the person, at a window or on a device they paired.
      if (loosensWorkStrict(command) && refusesFullAccessRaise(request)) {
        return failureResponse(
          { category: "unauthorized", message: WORK_STRICT_LOCAL_ONLY },
          403,
          origin,
        );
      }
      // Whether the host may continue a turn by itself after a restart is the
      // person's choice about this computer's unattended work, at a window on
      // it or on a device they paired, as for Code.
      if (setsRestartContinuation(command) && boundPrincipalIsRestricted(request)) {
        return failureResponse(
          { category: "unauthorized", message: RESTART_CONTINUATION_LOCAL_ONLY },
          403,
          origin,
        );
      }
      // Which account a thread runs on, now or when its account hits its
      // usage limit, is the person's own choice; a device that acts on this
      // host without the person's powers may not make it.
      if (
        (command.kind === THREAD_COMMAND.folder.moveAccount ||
          command.kind === THREAD_COMMAND.folder.setUsageLimitHandoff) &&
        boundPrincipalIsRestricted(request)
      ) {
        return failureResponse(
          {
            category: "unauthorized",
            message: "Move a thread to another account at a window or on a device you paired.",
          },
          403,
          origin,
        );
      }
      // Whether a message may start a turn here unattended is the same kind
      // of choice, made where Code's switch is made.
      if (
        command.kind === THREAD_COMMAND.folder.setMessageWake &&
        refusesFullAccessRaise(request)
      ) {
        return failureResponse(
          { category: "unauthorized", message: MESSAGE_WAKE_LOCAL_ONLY },
          403,
          origin,
        );
      }
      if (
        (command.kind === THREAD_COMMAND.folder.openProjectConversation ||
          command.kind === THREAD_COMMAND.folder.setCoordinatorWake ||
          (command.kind === THREAD_COMMAND.folder.updateSettings &&
            (command.coordinatorStarting !== undefined ||
              command.coordinatorStartingByProject !== undefined ||
              command.coordinatorOpenWorkerLimit !== undefined))) &&
        refusesWorkCoordinatorAction(request)
      ) {
        return failureResponse(
          { category: "unauthorized", message: WORK_COORDINATOR_PERSON_ONLY },
          403,
          origin,
        );
      }
      // Which model a thread's agents run on is the person's choice, at a
      // window on this host or on a device they paired. An agent's grant and a
      // hub-introduced device may change a thread's model, never this.
      const setsHelperModel =
        command.kind === THREAD_COMMAND.folder.setHelperModel ||
        (command.kind === THREAD_COMMAND.folder.create && command.helperModel !== undefined);
      const fromPerson = boundPrincipalIsThePerson(request);
      if (setsHelperModel && !fromPerson) {
        return failureResponse(
          { category: "unauthorized", message: THREAD_HELPER_MODEL_REFUSALS["not-a-person"] },
          403,
          origin,
        );
      }
      return jsonResponse(
        decodeFolderThreadCommandResult(
          await dependencies.service.execute(authenticatedWindowId, command, {
            actor: eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
            ...(setsHelperModel && fromPerson ? { fromPerson: true as const } : {}),
          }),
        ),
        200,
        origin,
      );
    } catch (error) {
      if (error instanceof FolderThreadRouteRejected) {
        return failureResponse(
          {
            category:
              error.status === 409 ? "stale" : error.status === 503 ? "unavailable" : "invalid",
            message: error.message,
          },
          error.status,
          origin,
        );
      }
      const serviceFailure = serviceFailureFrom(error);
      if (serviceFailure !== undefined) return failureResponse(serviceFailure, origin);
      return failureResponse(
        { category: "unavailable", message: "The thread service is unavailable." },
        503,
        origin,
      );
    }
  };
}

function serviceFailureFrom(error: unknown): FolderThreadFailure | undefined {
  if (!isRecord(error) || !("failure" in error)) return undefined;
  try {
    return decodeFolderThreadFailure(error.failure);
  } catch {
    return undefined;
  }
}

function failureResponse(failure: FolderThreadFailure, origin: string | null): Response;
function failureResponse(
  failure: FolderThreadFailure,
  status: number,
  origin: string | null,
): Response;
function failureResponse(
  failure: FolderThreadFailure,
  statusOrOrigin: number | string | null,
  maybeOrigin?: string | null,
): Response {
  const status =
    typeof statusOrOrigin === "number"
      ? statusOrOrigin
      : failure.category === "unauthorized"
        ? 401
        : failure.category === "stale"
          ? 409
          : failure.category === "unavailable" ||
              failure.category === "waiting" ||
              failure.category === "interrupted" ||
              failure.category === "failed" ||
              failure.category === "disconnected"
            ? 503
            : 400;
  const origin = typeof statusOrOrigin === "number" ? (maybeOrigin ?? null) : statusOrOrigin;
  return jsonResponse(decodeFolderThreadFailure(failure), status, origin);
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function requireJsonContentType(request: Request): void {
  if (request.headers.get("content-type")?.trim().toLowerCase() !== "application/json") {
    throw new FolderThreadRouteRejected("Thread command content type is invalid.", 400);
  }
}

async function readBoundedBytes(request: Request, maximumBytes: number): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) {
      throw new FolderThreadRouteRejected("Content length is invalid.", 400);
    }
    if (BigInt(declared) > BigInt(maximumBytes)) {
      throw new FolderThreadRouteRejected("Request body is too large.", 413);
    }
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maximumBytes) {
    throw new FolderThreadRouteRejected("Request body is too large.", 413);
  }
  return bytes;
}

function parseJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new FolderThreadRouteRejected("Command body must be valid UTF-8 JSON.", 400);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new FolderThreadRouteRejected("Command body must be valid JSON.", 400);
  }
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const parsed = new URL(origin);
    return (
      origin === parsed.origin &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedOrigin(origin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

class FolderThreadRouteRejected extends Error {
  override readonly name = "FolderThreadRouteRejected";

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const WORK_FULL_ACCESS_LOCAL_ONLY = "Full access is chosen in the Octant window on this host.";

/** Whether a command would put a folder thread, or new folder threads, at Full access. */
function raisesWorkToFullAccess(command: FolderThreadCommand): boolean {
  switch (command.kind) {
    case THREAD_COMMAND.folder.create:
    case THREAD_COMMAND.folder.changeAccess:
      return command.access === "full-access";
    case THREAD_COMMAND.folder.updateSettings:
      return command.defaultAccess === "full-access";
    default:
      return false;
  }
}

const WORK_STRICT_LOCAL_ONLY =
  "Strict is turned off in the Octant window on this host or on a device you paired.";

/** Whether a command could turn Strict off for a Thread or as Work's default. */
function loosensWorkStrict(command: FolderThreadCommand): boolean {
  switch (command.kind) {
    case THREAD_COMMAND.folder.create:
      return command.strict === false;
    case THREAD_COMMAND.folder.changeAccess:
      return command.strict === false || command.strict === null;
    case THREAD_COMMAND.folder.updateSettings:
      return command.defaultStrict === false;
    default:
      return false;
  }
}

const RESTART_CONTINUATION_LOCAL_ONLY =
  "Continue after restart is set at a window on this computer.";

const MESSAGE_WAKE_LOCAL_ONLY = "Wake when a message arrives is set at a window on this computer.";
const WORK_COORDINATOR_PERSON_ONLY =
  "Only you, from a window or a device you paired, can manage coordinators and worker proposals.";

function refusesWorkCoordinatorAction(request: Request): boolean {
  const principal = readPrincipalRouteContext(request)?.principal;
  if (principal === undefined) return false;
  return !principalActsAsHostPerson(principal) || isAgentGrantSession(principal);
}

function setsRestartContinuation(command: FolderThreadCommand): boolean {
  return (
    command.kind === THREAD_COMMAND.folder.setRestartContinuation ||
    (command.kind === THREAD_COMMAND.folder.updateSettings &&
      command.restartContinuation !== undefined)
  );
}

/**
 * A request from anyone but the host's own person. A device that person paired
 * raises a thread or the default to Full access exactly as a local window does
 * (maintainer decision, 2026-11-12). An agent grant's session raises only what
 * its own guard admitted before this route: a thread, when the person chose
 * Full access for that grant.
 */
function refusesFullAccessRaise(request: Request): boolean {
  const principal = readPrincipalRouteContext(request)?.principal;
  return (
    principal !== undefined &&
    !principalActsAsHostPerson(principal) &&
    !isAgentGrantSession(principal)
  );
}
