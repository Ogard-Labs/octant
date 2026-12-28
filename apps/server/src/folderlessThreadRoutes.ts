import { encodeFolderlessFailure } from "@octant/contracts/thread-responses";
import {
  THREAD_PROTOCOL,
  THREAD_COMMAND_PATH,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { advertiseListChanges, listChangesQuery, ListChanges } from "./listChanges";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { THREAD_HELPER_MODEL_REFUSALS } from "@octant/domain/thread-helper-model-policy";
import { withReadStateForRequest } from "./threadReads/readStateRows";
import {
  ATTACHMENT_MEDIA_TYPE_PATTERN,
  FOLDERLESS_ATTACHMENT_MEDIA_TYPES,
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  type FolderlessAttempt,
  type ThreadRoute,
  type FolderlessTurn,
  decodeFolderlessArchivedThreads,
  decodeFolderlessAttachmentId,
  decodeFolderlessCitedFileRequest,
  decodeFolderlessCitedFileResultEnvelope,
  decodeFolderlessThreadCommandResult,
  decodeFolderlessRouteCommand,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadFailure,
  decodeThreadId,
  type ThreadId,
  decodeFolderlessThreadWindow,
  decodeFolderlessThreadWindowRequest,
  decodeCodeEvidenceContentId,
  decodeProjectId,
  MAX_FOLDERLESS_NDJSON_LINE_BYTES,
  GlobalSequence,
  type FolderlessAttachment,
  type FolderlessThreadBootstrap,
  type FolderlessCitedFileResult,
  type FolderlessThreadCommand,
  type FolderlessThreadCommandResult,
  type FolderlessThreadEventFrame,
  type FolderlessThreadFailure,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type FolderlessThreadWindowRequest,
  type ProjectId,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  DEFAULT_ARCHIVED_THREADS_PAGE,
  decodeArchivedThreadsCursor,
  isArchivedThreadsLimit,
  type ArchivedThreadsPosition,
} from "./archivedThreadsPage";
import { MAX_FOLDERLESS_ATTACHMENT_BYTES } from "./folderless/folderlessAttachmentStore";
import { locateHostOnlyCitedFile, readCitedHostFile } from "./checkout/citedFile";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./checkout/codeFileService";
import { CitedHostContentStore } from "./fileImagePreview";
import { principalActsAsHostPerson, WINDOW_CAPABILITY_HEADER } from "./clientPrincipal";
import { secretGuardRefusal } from "./process/secretGuard";
import {
  attachmentPictureResponse,
  decodeAttachmentPictureSize,
  type AttachmentPictures,
  type AttachmentPictureSize,
} from "./image/attachmentPicture";
import {
  FolderlessThreadServiceError,
  type FolderlessThreadService,
} from "./folderless/folderlessThreadService";
import type { ToolsOffThreadService } from "./folderless/toolsOffThreadService";
import {
  MACHINE_CHANGE_CAPACITY_FALLBACK_MS,
  type MachineChangeWaitOutcome,
} from "./machineChangeFeed";
import { isLoopbackHostname } from "./shellRoutes";
import { eventActorForPrincipal } from "./principalEventActor";
import {
  boundMessageSender,
  boundPrincipalIsAgent,
  boundPrincipalIsHubIntroduced,
  boundPrincipalIsThePerson,
  boundPrincipalIsRestricted,
  authenticateRoutePrincipal,
  readPrincipalRouteContext,
  type PrincipalRouteContext,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import { hubActRefusal, type HubActAction, type HubActScopePort } from "./hub/hubActScope";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const JSON_BODY_LIMIT = 1_048_576;
const METHODS = "DELETE, GET, POST, OPTIONS";
const HEADERS = [
  "content-type",
  "x-octant-window-capability",
  THREAD_HEADERS.text.threadId,
  THREAD_HEADERS.text.attachmentId,
  THREAD_HEADERS.text.displayName,
].join(", ");
/**
 * The preference (RFC 7240) of a client that follows the thread by itself: the
 * answer to a message comes once the message is in, not once the reply ends. A
 * header rather than a field, because a host that predates it ignores it.
 */
const ANSWER_AT_ACCEPTANCE = "respond-async";
const MAX_REPLAY_FRAMES = 100;
const decodeGlobalSequence = Schema.decodeUnknownSync(GlobalSequence);

export interface FolderlessThreadRouteDependencies {
  readonly service: FolderlessThreadService;
  /** Hosts without text-only dispatch reject both commands before ordinary Chat. */
  readonly toolsOff?: (current: () => boolean) => Pick<ToolsOffThreadService, "create" | "send">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Makes the smaller pictures of image attachments; absent, the route answers unavailable. */
  readonly attachmentPictures?: AttachmentPictures;
  readonly maxJsonBodySize?: number;
  readonly maxAttachmentBodySize?: number;
  readonly now?: () => number;
  /**
   * Resolves once the journal commits a Chat change. With it, an events
   * stream that has replayed everything stays open and continues from its
   * cursor after the next commit instead of closing at once; without it the
   * stream is a bounded replay.
   */
  readonly waitForThreadChange?: (signal: AbortSignal) => Promise<void | MachineChangeWaitOutcome>;
  /** How long an idle events stream is held open before it closes. */
  readonly idleWaitMs?: number;
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may act in Chat. */
  readonly hubActScope?: () => HubActScopePort | undefined;
  /** Strict for a text thread now; absent fails closed as Strict. */
  readonly resolveStrict?: (threadId: string) => boolean;
  /** Protected-files refusal policy for cited host files; defaults to the host's configured secret guard. */
  readonly protectedRefusal?: (path: string) => string | undefined;
  /** Home directory override for `~/` expansion in tests. */
  readonly homeDirectory?: string;
  /** Window-scoped process-local staging for read-only cited host files opened from Chat replies. */
  readonly citedHostContent?: CitedHostContentStore;
  /**
   * How far the host's own person has read each thread. Rows go out with it
   * only to that person's windows and devices.
   */
  readonly readPositions?: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
}

/* Bun closes a response that has sent nothing for 10 seconds, so an idle
   stream gives up just under that and lets the client reopen it. Before the
   stream waited at all, a completed thread's client reopened it four times a
   second for as long as the thread was on screen. */
const DEFAULT_IDLE_WAIT_MS = 8_000;

export function createFolderlessThreadRouteHandler(
  dependencies: FolderlessThreadRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  const changes = new ListChanges(now);
  const jsonLimit = dependencies.maxJsonBodySize ?? JSON_BODY_LIMIT;
  const attachmentLimit = dependencies.maxAttachmentBodySize ?? MAX_FOLDERLESS_ATTACHMENT_BYTES;
  const citedHostContent = dependencies.citedHostContent ?? new CitedHostContentStore();
  const protectedRefusal =
    dependencies.protectedRefusal ?? ((path: string) => secretGuardRefusal(path));
  const citedAnswer = (result: FolderlessCitedFileResult, origin: string | null) =>
    jsonResponse(
      decodeFolderlessCitedFileResultEnvelope({
        kind: THREAD_PROTOCOL.textCitedFileResult,
        result,
      }),
      200,
      origin,
    );

  const readFolderlessThreadProjectId = (threadId: ThreadId): string | undefined => {
    try {
      const projectId = dependencies.service.readThread(threadId).projectId;
      return projectId === undefined ? undefined : String(projectId);
    } catch {
      return undefined;
    }
  };

  const folderlessThreadCommandHubActRefusal = (
    command: FolderlessThreadCommand,
  ): string | undefined => {
    const scope = dependencies.hubActScope?.();
    if (scope === undefined) return undefined;
    const action: HubActAction =
      command.kind === THREAD_COMMAND.text.create || command.kind === THREAD_COMMAND.text.branch
        ? "start"
        : command.kind === THREAD_COMMAND.text.interruptTurn ||
            command.kind === THREAD_COMMAND.text.forceStopTurn
          ? "stop"
          : command.kind === THREAD_COMMAND.text.answerTurnQuestion
            ? "answer"
            : "turn";
    if (command.kind === THREAD_COMMAND.text.create) {
      const projectId = command.projectId === undefined ? undefined : String(command.projectId);
      return hubActRefusal(scope, projectId, action);
    }
    if (command.kind === THREAD_COMMAND.text.updateSettings) {
      return hubActRefusal(scope, undefined, action);
    }
    const currentRefusal = hubActRefusal(
      scope,
      readFolderlessThreadProjectId(command.threadId),
      action,
    );
    if (currentRefusal !== undefined) return currentRefusal;
    if (command.kind === THREAD_COMMAND.text.move) {
      const targetProjectId =
        command.projectId === undefined ? undefined : String(command.projectId);
      return hubActRefusal(scope, targetProjectId, action);
    }
    return undefined;
  };
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/chat/")) return undefined;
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

    const isBootstrap = url.pathname === "/api/chat/bootstrap";
    const isNavigation = url.pathname === "/api/chat/navigation";
    const isArchived = url.pathname === "/api/chat/archived";
    const isSearch = url.pathname === "/api/chat/search";
    const isTranscriptSearch = url.pathname === "/api/chat/transcript-search";
    const fileAnswer = url.pathname === "/api/chat/question-files";
    const readsFiles =
      request.headers.get("accept") === HARNESS_QUESTION_FILES_MEDIA_TYPE &&
      boundPrincipalIsThePerson(request);
    const isCommands = fileAnswer || url.pathname === THREAD_COMMAND_PATH.text;
    const isAttachments = url.pathname === "/api/chat/attachments";
    const isCitedFile = url.pathname === "/api/chat/cited-file";
    const citedFileContentMatch = /^\/api\/chat\/cited-file\/content\/([^/]+)$/.exec(url.pathname);
    const threadMatch = /^\/api\/chat\/threads\/([^/]+)$/.exec(url.pathname);
    const eventsMatch = /^\/api\/chat\/threads\/([^/]+)\/events$/.exec(url.pathname);
    const windowMatch = /^\/api\/chat\/threads\/([^/]+)\/window$/.exec(url.pathname);
    const attachmentMatch = /^\/api\/chat\/attachments\/([^/]+)$/.exec(url.pathname);
    const pictureMatch = /^\/api\/chat\/attachments\/([^/]+)\/picture$/.exec(url.pathname);
    const isThread = threadMatch !== null;
    const isEvents = eventsMatch !== null;
    const isWindow = windowMatch !== null;
    const isAttachmentRead = attachmentMatch !== null;
    const isAttachmentPicture = pictureMatch !== null;
    const isCitedFileContent = citedFileContentMatch !== null;
    if (
      !isBootstrap &&
      !isNavigation &&
      !isArchived &&
      !isSearch &&
      !isTranscriptSearch &&
      !isCommands &&
      !isAttachments &&
      !isCitedFile &&
      !isCitedFileContent &&
      !isThread &&
      !isEvents &&
      !isWindow &&
      !isAttachmentRead &&
      !isAttachmentPicture
    ) {
      return undefined;
    }

    let commandBody: Awaited<ReturnType<typeof readJsonBody>> | undefined;
    if (isCommands || isCitedFile) {
      commandBody = await readJsonBody(request, fileAnswer ? 8 * 1_024 * 1_024 : jsonLimit);
      if (commandBody.kind === "too-large") {
        return failureResponse(
          { category: "invalid", message: "Request body is too large." },
          413,
          origin,
        );
      }
      if (commandBody.kind === "invalid") {
        return failureResponse(
          { category: "invalid", message: "Command body must be valid JSON." },
          400,
          origin,
        );
      }
    }

    let authenticated: PrincipalRouteContext;
    try {
      authenticated = authenticateFolderlessRequest({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
        ...(commandBody?.kind === "ok" ? { body: commandBody.value } : {}),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(
          { category: "unauthorized", message: "Thread request is unauthorized." },
          401,
          origin,
        );
      }
      if (error instanceof FolderlessThreadRouteRejected) {
        return failureResponse(
          { category: "invalid", message: error.message },
          error.status,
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
    const person = boundPrincipalIsThePerson(request);
    const visibility = person ? {} : { excludeToolsOff: true };
    const checkReader = (threadId: ThreadId) => {
      if (!person && dependencies.service.readThread(threadId).toolsOff) {
        throw new FolderlessThreadServiceError({
          category: "unauthorized",
          message: "This conversation is unavailable.",
        });
      }
    };
    try {
      if (isBootstrap) {
        if (request.method !== "GET" || url.search !== "") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        const bootstrap = await dependencies.service.bootstrap();
        return jsonResponse(
          person
            ? bootstrap
            : { ...bootstrap, threads: bootstrap.threads.filter((thread) => !thread.toolsOff) },
          200,
          origin,
        );
      }
      if (isNavigation) {
        const query = listChangesQuery(url.searchParams);
        const navigationRead =
          query === undefined
            ? readNavigationQuery(url.searchParams)
            : query !== "invalid" && url.searchParams.size === 1
              ? {}
              : undefined;
        if (request.method !== "GET" || navigationRead === undefined || query === "invalid") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        const navigation = dependencies.service.navigation({ ...navigationRead, ...visibility });
        const value = {
          ...navigation,
          threads: withReadStateForRequest(
            request,
            navigation.threads,
            (thread) => String(thread.id),
            () => dependencies.readPositions?.(THREAD_ROUTE.text),
          ),
        };
        if ("pages" in navigationRead) return jsonResponse(value, 200, origin);
        return advertiseListChanges(
          jsonResponse(changes.answer(query, authenticated.principal, value), 200, origin),
        );
      }
      if (isArchived) {
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit === null ? DEFAULT_ARCHIVED_THREADS_PAGE : Number(rawLimit);
        const rawProjectId = url.searchParams.get("projectId");
        const projectId = rawProjectId === null ? undefined : projectIdOrUndefined(rawProjectId);
        if (
          request.method !== "GET" ||
          [...url.searchParams.keys()].some(
            (key) => key !== "limit" && key !== "before" && key !== "projectId",
          ) ||
          !/^\d*$/.test(rawLimit ?? "") ||
          !isArchivedThreadsLimit(limit) ||
          (rawProjectId !== null && projectId === undefined)
        ) {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        const before = url.searchParams.get("before");
        return jsonResponse(
          decodeFolderlessArchivedThreads(
            dependencies.service.archivedThreads({
              limit,
              ...visibility,
              ...(before === null || before === "" ? {} : { before }),
              ...(projectId === undefined ? {} : { projectId }),
            }),
          ),
          200,
          origin,
        );
      }
      if (isSearch) {
        if (request.method !== "GET") {
          return failureResponse(
            { category: "unsupported", message: "HTTP method is not supported for this route." },
            400,
            origin,
          );
        }
        if ([...url.searchParams.keys()].some((key) => key !== "q")) {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        const results = dependencies.service.search(url.searchParams.get("q") ?? "");
        return jsonResponse(
          person ? results : results.filter((thread) => !thread.toolsOff),
          200,
          origin,
        );
      }

      if (isTranscriptSearch) {
        if (request.method !== "GET") {
          return failureResponse(
            { category: "unsupported", message: "HTTP method is not supported for this route." },
            400,
            origin,
          );
        }
        if ([...url.searchParams.keys()].some((key) => key !== "q")) {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        const query = url.searchParams.get("q") ?? "";
        return jsonResponse(
          person
            ? dependencies.service.searchTranscript(query)
            : dependencies.service.searchTranscript(query, { excludeToolsOff: true }),
          200,
          origin,
        );
      }
      if (isThread) {
        if (request.method !== "GET" || url.search !== "") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        let threadId: ThreadId;
        try {
          threadId = decodeThreadId(decodeURIComponent(threadMatch![1] ?? ""));
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread ID is invalid." },
            400,
            origin,
          );
        }
        checkReader(threadId);
        const view = dependencies.service.read(threadId);
        return jsonResponse(readsFiles ? view : legacyThread(view), 200, origin, {
          "cache-control": "no-store",
        });
      }
      if (isWindow) {
        if (request.method !== "GET") {
          return failureResponse(
            { category: "unsupported", message: "HTTP method is not supported for this route." },
            400,
            origin,
          );
        }
        let threadId: ThreadId;
        try {
          threadId = decodeThreadId(decodeURIComponent(windowMatch[1] ?? ""));
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread ID is invalid." },
            400,
            origin,
          );
        }
        const windowRequest = readThreadWindowRequest(url);
        if (windowRequest === undefined) {
          return failureResponse(
            { category: "invalid", message: "Thread window query is invalid." },
            400,
            origin,
          );
        }
        checkReader(threadId);
        const page = decodeFolderlessThreadWindow(
          dependencies.service.readWindow(threadId, windowRequest),
        );
        return jsonResponse(
          readsFiles ? page : { ...page, view: legacyThread(page.view) },
          200,
          origin,
          { "cache-control": "no-store" },
        );
      }
      if (isEvents) {
        if (request.method !== "GET") {
          return failureResponse(
            { category: "unsupported", message: "HTTP method is not supported for this route." },
            400,
            origin,
          );
        }
        let threadId: ThreadId;
        try {
          threadId = decodeThreadId(decodeURIComponent(eventsMatch![1] ?? ""));
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread ID is invalid." },
            400,
            origin,
          );
        }
        const afterSequenceParam = url.searchParams.get("afterSequence");
        // `contents=1` asks for the body behind each streamed delta on its
        // frame. It is opt-in because a client that decodes frames strictly
        // would refuse a field it does not know.
        const contentsParam = url.searchParams.get("contents");
        // `compaction=1` asks for a frame when a compaction of the session
        // ends, opt-in for the same reason.
        const compactionParam = url.searchParams.get("compaction");
        // `appended=1` takes each streamed delta as an
        // `attempt-response-appended` frame; without it the delta still
        // arrives as a full `attempt-updated` for strict event readers.
        const appendedParam = url.searchParams.get("appended");
        // `toolSteps=1` takes each tool event as an `attempt-tool-step` frame
        // carrying the one step it changed; without it the event arrives as
        // a full `attempt-updated`.
        const toolStepsParam = url.searchParams.get("toolSteps");
        // Opt-in flags are validated individually, but an unknown one is
        // ignored rather than refused: a newer client talking to an older
        // host asks for frames this host does not know yet, and the compat
        // path already answers those without the new kind — the full attempt
        // for an appended delta, no frame for a future opt-in. Refusing
        // would break the stream on every version skew.
        if (
          afterSequenceParam === null ||
          url.searchParams.getAll("afterSequence").length > 1 ||
          ["contents", "compaction", "appended", "toolSteps"].some((name) => {
            const values = url.searchParams.getAll(name);
            return values.length > 1 || (values.length === 1 && values[0] !== "1");
          })
        ) {
          return failureResponse(
            { category: "invalid", message: "Thread replay cursor is invalid." },
            400,
            origin,
          );
        }
        let afterSequence: number;
        try {
          afterSequence = decodeGlobalSequence(Number(afterSequenceParam));
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread replay cursor is invalid." },
            400,
            origin,
          );
        }
        checkReader(threadId);
        return ndjsonStreamResponse(
          {
            readsFiles,
            frames: (cursor, signal) =>
              dependencies.service.subscribe(threadId, cursor, signal, {
                contents: contentsParam === "1",
                compaction: compactionParam === "1",
                appended: appendedParam === "1",
                toolSteps: toolStepsParam === "1",
              }),
            afterSequence,
            ...(dependencies.waitForThreadChange === undefined
              ? {}
              : { waitForChange: dependencies.waitForThreadChange }),
            idleWaitMs: dependencies.idleWaitMs ?? DEFAULT_IDLE_WAIT_MS,
          },
          request.signal,
          origin,
        );
      }
      if (isCommands) {
        if (request.method !== "POST" || url.search !== "" || commandBody?.kind !== "ok") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        let command;
        try {
          command = decodeFolderlessRouteCommand(commandBody.value);
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread command is invalid." },
            400,
            origin,
          );
        }
        if (
          fileAnswer !==
          (command.kind === THREAD_COMMAND.text.answerTurnQuestion &&
            command.attachments !== undefined)
        ) {
          return failureResponse(
            {
              category: "invalid",
              message: "Use the question file route only for answers with files.",
            },
            400,
            origin,
          );
        }
        if (fileAnswer && !boundPrincipalIsThePerson(request)) {
          return failureResponse(
            {
              category: "unauthorized",
              message: "Only a window or a device you paired may send question files.",
            },
            403,
            origin,
          );
        }
        if (
          command.kind === THREAD_COMMAND.text.createToolsOff ||
          command.kind === THREAD_COMMAND.text.sendToolsOffTurn
        ) {
          if (dependencies.toolsOff === undefined) {
            return failureResponse(
              { category: "unsupported", message: "Tools off is unavailable on this host." },
              400,
              origin,
            );
          }
          // Even a device paired at Full is not a window on this host. No
          // caller-supplied initiator or ordinary Chat execution context can opt in.
          const current = localWindowAdmission(
            request,
            authenticated,
            dependencies.windowAuthorityStore,
            now,
          );
          const denied = () =>
            failureResponse(
              { category: "unauthorized", message: "Tools off requires a live local window." },
              403,
              origin,
            );
          if (!current()) return denied();
          const service = dependencies.toolsOff(current);
          const { kind, ...input } = command;
          const result =
            kind === THREAD_COMMAND.text.createToolsOff
              ? { kind: "thread-created", thread: service.create(input) }
              : { kind: "turn-created", turn: await service.send(input, request.signal) };
          if (!current()) return denied();
          return jsonResponse(decodeFolderlessThreadCommandResult(result), 200, origin);
        }
        // A device only the hub introduced creates, steers, stops, or answers
        // Text threads only inside a Project the member's Act item names, read
        // at each request. A thread without a Project or a host-wide setting
        // names no Project, so it is refused while this host is in a hub.
        if (boundPrincipalIsHubIntroduced(request)) {
          const refusal = folderlessThreadCommandHubActRefusal(command);
          if (refusal !== undefined) {
            return failureResponse({ category: "unauthorized", message: refusal }, 403, origin);
          }
        }
        // Whether the host may continue an answer by itself after a restart
        // is the person's choice about this computer's unattended work, at a
        // window on it or on a device they paired.
        if (
          boundPrincipalIsRestricted(request) &&
          (command.kind === THREAD_COMMAND.text.setRestartContinuation ||
            (command.kind === THREAD_COMMAND.text.updateSettings &&
              command.restartContinuation !== undefined))
        ) {
          return failureResponse(
            {
              category: "unauthorized",
              message: "Continue after restart is set at a window on this computer.",
            },
            403,
            origin,
          );
        }
        // Moving a thread to another account is the person's own choice; a
        // device that acts on this host without the person's powers may not.
        if (
          boundPrincipalIsRestricted(request) &&
          (command.kind === THREAD_COMMAND.text.moveAccount ||
            command.kind === THREAD_COMMAND.text.setUsageLimitHandoff)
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
        // Which model a thread's agents run on is the person's choice, at a
        // window on this host or on a device they paired. An agent's grant and
        // a hub-introduced device may change a thread's model, never this.
        if (
          !boundPrincipalIsThePerson(request) &&
          (command.kind === THREAD_COMMAND.text.setHelperModel ||
            (command.kind === THREAD_COMMAND.text.create && command.helperModel !== undefined))
        ) {
          return failureResponse(
            { category: "unauthorized", message: THREAD_HELPER_MODEL_REFUSALS["not-a-person"] },
            403,
            origin,
          );
        }
        const answersAtAcceptance = asksForAnswerAtAcceptance(request, command);
        const execute = (onTurnAccepted?: (accepted: FolderlessThreadCommandResult) => void) =>
          dependencies.service.execute(command, {
            ...(onTurnAccepted === undefined ? {} : { onTurnAccepted }),
            windowId: authenticatedWindowId,
            actor: eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
            // The person: a window on this host or a device they paired. Any
            // other device session is refused a secret answer by the service.
            initiator: boundPrincipalIsRestricted(request) ? "agent" : "user",
            ...(boundPrincipalIsAgent(request) ? { fromOutsideAgent: true } : {}),
            ...(command.kind === THREAD_COMMAND.text.sendTurn ? boundMessageSender(request) : {}),
            // Believed only from the person's own window or paired device.
            ...(command.kind === THREAD_COMMAND.text.sendTurn &&
            command.typedByPerson === true &&
            boundPrincipalIsThePerson(request)
              ? { typedByPerson: true as const, connectorTransferSignal: request.signal }
              : {}),
            // Only a turn may describe images; other commands carry no check.
            ...(command.kind === THREAD_COMMAND.text.sendTurn ||
            command.kind === THREAD_COMMAND.text.retryTurn ||
            command.kind === THREAD_COMMAND.text.resumeTurn
              ? imagesCurrentFor(request, dependencies.windowAuthorityStore, now)
              : {}),
          });
        // Whatever ends the turn after its acceptance is in the journal, where
        // the caller that asked for the early answer follows the thread.
        const result = answersAtAcceptance
          ? await new Promise<FolderlessThreadCommandResult>((resolve, reject) => {
              execute(resolve).then(resolve, reject);
            })
          : await execute();
        return jsonResponse(
          readsFiles ? result : legacyEvent(result),
          200,
          origin,
          answersAtAcceptance ? { "preference-applied": ANSWER_AT_ACCEPTANCE } : {},
        );
      }
      if (isCitedFile) {
        if (request.method !== "POST" || url.search !== "" || commandBody?.kind !== "ok") {
          return failureResponse(
            { category: "invalid", message: "Thread cited file request is invalid." },
            400,
            origin,
          );
        }
        let citedInput: ReturnType<typeof decodeFolderlessCitedFileRequest>;
        try {
          citedInput = decodeFolderlessCitedFileRequest(commandBody.value);
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread cited file request is invalid." },
            400,
            origin,
          );
        }
        // Verify the thread exists before touching any host path.
        if (dependencies.service.readThread(citedInput.threadId).toolsOff === true) {
          return failureResponse(
            { category: "unauthorized", message: "Opening files is unavailable with Tools off." },
            403,
            origin,
          );
        }
        const principalContext = authenticateRoutePrincipal({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
        if (!principalActsAsHostPerson(principalContext.principal)) {
          return citedAnswer(
            {
              status: "refused",
              reason: "person-only",
              message: "Only this computer's own person can open a file from a reply.",
            },
            origin,
          );
        }
        // Chat has no bound folders, so any host path is refused under Strict.
        const strict = dependencies.resolveStrict?.(String(citedInput.threadId)) ?? true;
        if (strict) {
          return citedAnswer(
            {
              status: "refused",
              reason: "strict",
              message: "Strict is on and this thread has no linked folder.",
            },
            origin,
          );
        }
        const located = await locateHostOnlyCitedFile(citedInput.path, dependencies.homeDirectory);
        if (located.kind === "no-folder") {
          return citedAnswer(
            {
              status: "refused",
              reason: "no-folder",
              message:
                "This thread has no linked folder. To open a file here, use its full path on this computer.",
            },
            origin,
          );
        }
        if (located.kind === "missing") {
          return citedAnswer(
            { status: "refused", reason: "not-found", message: "No file is at that path." },
            origin,
          );
        }
        const read = await readCitedHostFile(located.path, {
          maximumBytes: MAX_EDITABLE_CODE_FILE_BYTES,
          protectedRefusal,
        });
        switch (read.status) {
          case "refused":
            return citedAnswer(
              { status: "refused", reason: read.reason, message: read.message },
              origin,
            );
          case "read-only":
            return citedAnswer(
              {
                status: "host-read-only",
                path: located.path,
                byteLength: read.byteLength,
                reason: read.reason,
              },
              origin,
            );
          case "text": {
            const content = citedHostContent.put(authenticatedWindowId, read.bytes);
            if (content === undefined) {
              return failureResponse(
                { category: "unavailable", message: "Cited file content is unavailable." },
                503,
                origin,
              );
            }
            return citedAnswer(
              {
                status: "host-file",
                path: located.path,
                content: {
                  contentId: decodeCodeEvidenceContentId(content.contentId),
                  digest: content.digest,
                  byteLength: content.byteLength,
                },
              },
              origin,
            );
          }
          case "image": {
            const content = citedHostContent.put(authenticatedWindowId, read.bytes);
            if (content === undefined) {
              return failureResponse(
                { category: "unavailable", message: "Cited file content is unavailable." },
                503,
                origin,
              );
            }
            return citedAnswer(
              {
                status: "host-image",
                path: located.path,
                mediaType: read.mediaType,
                content: {
                  contentId: decodeCodeEvidenceContentId(content.contentId),
                  digest: content.digest,
                  byteLength: content.byteLength,
                },
              },
              origin,
            );
          }
        }
      }
      if (isCitedFileContent) {
        if (request.method !== "GET" || url.search !== "") {
          return failureResponse(
            { category: "invalid", message: "Thread cited file content request is invalid." },
            400,
            origin,
          );
        }
        const principalContext = authenticateRoutePrincipal({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
        if (!principalActsAsHostPerson(principalContext.principal)) {
          return failureResponse(
            {
              category: "unauthorized",
              message: "Only this computer's own person can read a cited host file.",
            },
            403,
            origin,
          );
        }
        let contentId: string;
        try {
          contentId = String(
            decodeCodeEvidenceContentId(decodeURIComponent(citedFileContentMatch[1] ?? "")),
          );
        } catch {
          return failureResponse(
            { category: "invalid", message: "The cited file content has an invalid ID." },
            400,
            origin,
          );
        }
        const content = citedHostContent.read(authenticatedWindowId, contentId);
        if (content.status === "unauthorized") {
          return failureResponse(
            { category: "unauthorized", message: "Thread cited file content is unauthorized." },
            403,
            origin,
          );
        }
        if (content.status === "unavailable") {
          return failureResponse(
            { category: "unavailable", message: "Cited file content is unavailable." },
            404,
            origin,
          );
        }
        return new Response(Buffer.from(content.bytes), {
          status: 200,
          headers: {
            ...Object.fromEntries(corsHeaders(origin).entries()),
            "content-type": "application/octet-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "x-octant-content-digest": content.digest,
          },
        });
      }
      if (isAttachments) {
        if (request.method !== "POST" || url.search !== "") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        if (boundPrincipalIsHubIntroduced(request)) {
          let attachmentThreadId: ThreadId | undefined;
          try {
            attachmentThreadId = decodeStrictThreadHeader(
              request.headers.get(THREAD_HEADERS.text.threadId),
            );
          } catch {
            attachmentThreadId = undefined;
          }
          const refusal = hubActRefusal(
            dependencies.hubActScope?.(),
            attachmentThreadId === undefined
              ? undefined
              : readFolderlessThreadProjectId(attachmentThreadId),
            "turn",
          );
          if (refusal !== undefined) {
            return failureResponse({ category: "unauthorized", message: refusal }, 403, origin);
          }
        }
        const upload = await readAttachmentUpload(request, attachmentLimit);
        if (upload.kind === "too-large") {
          return failureResponse(
            { category: "invalid", message: "Attachment body is too large." },
            413,
            origin,
          );
        }
        if (upload.kind === "invalid") {
          return failureResponse({ category: "invalid", message: upload.message }, 400, origin);
        }
        const attachment = await dependencies.service.uploadAttachment({
          ...upload.value,
          signal: request.signal,
        });
        return jsonResponse(attachment, 200, origin);
      }
      if (isAttachmentRead) {
        if ((request.method !== "GET" && request.method !== "DELETE") || url.search !== "") {
          return failureResponse(
            { category: "invalid", message: "Thread request is invalid." },
            400,
            origin,
          );
        }
        let attachmentId;
        try {
          attachmentId = decodeFolderlessAttachmentId(
            decodeURIComponent(attachmentMatch![1] ?? ""),
          );
        } catch {
          return failureResponse(
            { category: "invalid", message: "Thread attachment ID is invalid." },
            400,
            origin,
          );
        }
        let threadId: ThreadId;
        try {
          threadId = decodeStrictThreadHeader(request.headers.get(THREAD_HEADERS.text.threadId));
        } catch {
          return failureResponse(
            { category: "invalid", message: "The attachment has an invalid thread." },
            400,
            origin,
          );
        }
        if (request.method === "DELETE") {
          if (boundPrincipalIsHubIntroduced(request)) {
            const refusal = hubActRefusal(
              dependencies.hubActScope?.(),
              readFolderlessThreadProjectId(threadId),
              "turn",
            );
            if (refusal !== undefined) {
              return failureResponse({ category: "unauthorized", message: refusal }, 403, origin);
            }
          }
          return jsonResponse(
            await dependencies.service.discardAttachment(threadId, attachmentId),
            200,
            origin,
          );
        }
        const { bytes, metadata } =
          typeof dependencies.service.readAttachmentWithMetadata === "function"
            ? await dependencies.service.readAttachmentWithMetadata(threadId, attachmentId)
            : {
                bytes: await dependencies.service.readAttachment(threadId, attachmentId),
                metadata: findAttachmentMetadata(dependencies.service.read(threadId), attachmentId),
              };
        return new Response(Buffer.from(bytes), {
          status: 200,
          headers: {
            ...Object.fromEntries(corsHeaders(origin).entries()),
            // A file of any type may be attached, so only the types a model
            // takes natively are served as themselves: an attached HTML or
            // script file is handed back as bytes, never as a page this
            // origin would render.
            "content-type":
              metadata !== undefined &&
              (FOLDERLESS_ATTACHMENT_MEDIA_TYPES as ReadonlyArray<string>).includes(
                metadata.mediaType,
              )
                ? metadata.mediaType
                : "application/octet-stream",
            "x-content-type-options": "nosniff",
            // The renderer reads these bytes into a blob, so a sandbox with no
            // origin costs it nothing and keeps a direct open inert.
            "content-security-policy": "default-src 'none'; sandbox",
            "content-length": String(bytes.byteLength),
          },
        });
      }
      if (isAttachmentPicture) {
        const invalid = (message: string) =>
          failureResponse({ category: "invalid", message }, 400, origin);
        if (request.method !== "GET") return invalid("Thread request is invalid.");
        // The size and nothing else: the thread is named in its header, as
        // for the attachment itself.
        let size: AttachmentPictureSize;
        try {
          if ([...url.searchParams.keys()].join() !== "size") throw new Error("query");
          size = decodeAttachmentPictureSize(url.searchParams.get("size"));
        } catch {
          return invalid("Thread request is invalid.");
        }
        let attachmentId;
        let threadId: ThreadId;
        try {
          attachmentId = decodeFolderlessAttachmentId(decodeURIComponent(pictureMatch?.[1] ?? ""));
          threadId = decodeStrictThreadHeader(request.headers.get(THREAD_HEADERS.text.threadId));
        } catch {
          return invalid("Thread attachment reference is invalid.");
        }
        if (dependencies.attachmentPictures === undefined) {
          return failureResponse(
            { category: "unavailable", message: "Attachment pictures are unavailable." },
            503,
            origin,
          );
        }
        // The attachment's own read: the thread must be one that can be read
        // and own a finalized attachment of this name, and the stored bytes
        // must match its record.
        const { bytes, metadata } =
          typeof dependencies.service.readAttachmentWithMetadata === "function"
            ? await dependencies.service.readAttachmentWithMetadata(threadId, attachmentId)
            : {
                bytes: await dependencies.service.readAttachment(threadId, attachmentId),
                metadata: findAttachmentMetadata(dependencies.service.read(threadId), attachmentId),
              };
        return attachmentPictureResponse(
          metadata === undefined
            ? undefined
            : await dependencies.attachmentPictures.read({
                bytes,
                digest: metadata.digest,
                mediaType: metadata.mediaType,
                size,
              }),
          Object.fromEntries(corsHeaders(origin).entries()),
        );
      }
      return undefined;
    } catch (error) {
      if (error instanceof FolderlessThreadRouteRejected) {
        return failureResponse(
          { category: "invalid", message: error.message },
          error.status,
          origin,
        );
      }
      if (error instanceof FolderlessThreadServiceError)
        return failureResponse(error.failure, origin);
      return failureResponse(
        { category: "unavailable", message: "The thread service is unavailable." },
        503,
        origin,
      );
    }
  };
}

class FolderlessThreadRouteRejected extends Error {
  override readonly message: string;

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.message = message;
    this.name = "FolderlessThreadRouteRejected";
  }
}

function authenticateFolderlessRequest(input: {
  readonly request: Request;
  readonly store: WindowAuthorityStore;
  readonly now: number;
  readonly body?: unknown;
}): PrincipalRouteContext {
  try {
    return authenticateRoutePrincipal(input);
  } catch (error) {
    if (error instanceof WindowAuthorityError) {
      throw new FolderlessThreadRouteRejected(
        error.category === "invalid"
          ? "Thread requests cannot supply window identity."
          : error.message,
        error.category === "invalid" ? 400 : 401,
      );
    }
    throw error;
  }
}

function localWindowAdmission(
  request: Request,
  context: PrincipalRouteContext,
  store: WindowAuthorityStore,
  now: () => number,
): () => boolean {
  const { principal } = context;
  if (principal.kind !== "local-window") return () => false;
  const current = retainRouteAdmissionCurrent({ request, context, store, now });
  const capability = request.headers.get(WINDOW_CAPABILITY_HEADER) ?? "";
  return () => {
    if (!current()) return false;
    try {
      const authority = store.authenticateAuthority(capability, now());
      return (
        authority.windowId === context.scopeId &&
        (authority.generation ?? 0) === principal.capabilityGeneration
      );
    } catch {
      return false;
    }
  };
}

async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

async function readAttachmentUpload(
  request: Request,
  maxBytes: number,
): Promise<
  | {
      kind: "ok";
      value: {
        threadId: ThreadId;
        attachmentId: FolderlessAttachment["id"];
        displayName: string;
        mediaType: string;
        bytes: Uint8Array;
      };
    }
  | { kind: "too-large" }
  | { kind: "invalid"; message: string }
> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  let threadId: ThreadId;
  let attachmentId: FolderlessAttachment["id"];
  let displayName: string;
  let mediaType: string;
  try {
    threadId = decodeStrictThreadHeader(request.headers.get(THREAD_HEADERS.text.threadId));
    attachmentId = decodeFolderlessAttachmentId(
      request.headers.get(THREAD_HEADERS.text.attachmentId) ?? "",
    );
    const encodedDisplayName = request.headers.get(THREAD_HEADERS.text.displayName);
    if (encodedDisplayName === null || encodedDisplayName === "") {
      throw new Error("missing display name");
    }
    displayName = decodeURIComponent(encodedDisplayName);
    if (displayName !== encodedDisplayName && !/^[\w .()-]+$/.test(displayName)) {
      throw new Error("invalid display name");
    }
    mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    // Chat takes a file of any type; whether a turn can give it to the model
    // is decided at send, against the model the turn runs on.
    if (!ATTACHMENT_MEDIA_TYPE_PATTERN.test(mediaType)) {
      return { kind: "invalid", message: "Attachment media type is unsupported." };
    }
  } catch {
    return { kind: "invalid", message: "Thread attachment metadata is invalid." };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes) return { kind: "too-large" };
  return { kind: "ok", value: { threadId, attachmentId, displayName, mediaType, bytes } };
}

function decodeStrictThreadHeader(value: string | null): ThreadId {
  if (value === null || value === "") throw new Error("missing thread id");
  return decodeThreadId(value);
}

function findAttachmentMetadata(
  view: FolderlessThreadView,
  attachmentId: FolderlessAttachment["id"],
): FolderlessAttachment | undefined {
  return view.attachments.find((attachment) => String(attachment.id) === String(attachmentId));
}

function failureResponse(failure: FolderlessThreadFailure, origin: string | null): Response;
function failureResponse(
  failure: FolderlessThreadFailure,
  status: number,
  origin: string | null,
): Response;
function failureResponse(
  failure: FolderlessThreadFailure,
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
          : failure.category === "unsupported"
            ? 400
            : failure.category === "unavailable" || failure.category === "waiting"
              ? 503
              : 400;
  const origin = typeof statusOrOrigin === "number" ? (maybeOrigin ?? null) : statusOrOrigin;
  return jsonResponse(
    encodeFolderlessFailure(decodeFolderlessThreadFailure(failure)),
    status,
    origin,
  );
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = corsHeaders(origin);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return Response.json(body, { status, headers });
}

/**
 * `limit` once, and at most one of `before`, `after`, or `through`, once;
 * nothing else. A malformed query is refused rather than read as the newest
 * page, because a client that asked for an earlier page must never be handed
 * the newest one in its place.
 */
function readThreadWindowRequest(url: URL): FolderlessThreadWindowRequest | undefined {
  const anchors = ["before", "after", "through"] as const;
  const keys = [...url.searchParams.keys()];
  const limit = url.searchParams.getAll("limit");
  if (
    keys.some((key) => key !== "limit" && !anchors.some((anchor) => anchor === key)) ||
    limit.length !== 1 ||
    !/^[0-9]{1,3}$/.test(limit[0] ?? "") ||
    anchors.some((anchor) => url.searchParams.getAll(anchor).length > 1)
  ) {
    return undefined;
  }
  const named: Partial<Record<(typeof anchors)[number], string>> = {};
  for (const anchor of anchors) {
    const value = url.searchParams.get(anchor);
    if (value !== null) named[anchor] = value;
  }
  try {
    return decodeFolderlessThreadWindowRequest({ limit: Number(limit[0]), ...named });
  } catch {
    return undefined;
  }
}

function ndjsonStreamResponse(
  source: {
    readonly readsFiles: boolean;
    readonly frames: (
      afterSequence: number,
      signal: AbortSignal,
    ) => AsyncIterable<FolderlessThreadEventFrame, number>;
    readonly afterSequence: number;
    readonly waitForChange?: (signal: AbortSignal) => Promise<void | MachineChangeWaitOutcome>;
    readonly idleWaitMs: number;
  },
  requestSignal: AbortSignal,
  origin: string | null,
): Response {
  const streamAbort = new AbortController();
  const encoder = new TextEncoder();
  let iterator: AsyncIterator<FolderlessThreadEventFrame, number> | undefined;
  const abort = () => streamAbort.abort();
  requestSignal.addEventListener("abort", abort, { once: true });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      void (async () => {
        try {
          let cursor = source.afterSequence;
          let emitted = 0;
          for (;;) {
            // Armed before the replay so a commit that lands while the replay
            // runs wakes the next pass. The change feed snapshots its head when
            // the wait starts, so a wait armed afterwards would sleep past
            // that commit until the idle bound.
            const pendingChange =
              source.waitForChange === undefined
                ? undefined
                : armChangeWait(source.waitForChange, streamAbort.signal);
            iterator = source.frames(cursor, streamAbort.signal)[Symbol.asyncIterator]();
            while (!streamAbort.signal.aborted && emitted < MAX_REPLAY_FRAMES) {
              const next = await iterator.next();
              if (next.done) {
                cursor = next.value;
                break;
              }
              cursor = next.value.sequence;
              controller.enqueue(
                encoder.encode(
                  serializeNdjsonFrame(
                    source.readsFiles
                      ? next.value
                      : { ...next.value, event: legacyEvent(next.value.event) },
                  ),
                ),
              );
              emitted += 1;
            }
            await iterator.return?.();
            iterator = undefined;
            if (
              streamAbort.signal.aborted ||
              emitted >= MAX_REPLAY_FRAMES ||
              pendingChange === undefined
            ) {
              pendingChange?.release();
              break;
            }
            const changed = await pendingChange.within(source.idleWaitMs);
            if (!changed) break;
          }
          if (!streamAbort.signal.aborted) controller.close();
        } catch (error) {
          if (!streamAbort.signal.aborted) controller.error(error);
        } finally {
          requestSignal.removeEventListener("abort", abort);
          await iterator?.return?.();
        }
      })();
    },
    async cancel() {
      streamAbort.abort();
      requestSignal.removeEventListener("abort", abort);
      await iterator?.return?.();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/x-ndjson",
    },
  });
}

/**
 * Starts listening for a Chat commit now; `within` later reports true when one
 * was committed before the idle bound and false when the bound passed or the
 * stream was aborted. A wait that fails (the change feed is full or closing)
 * counts as the bound passing rather than as a change, so a client never spins
 * on an unavailable feed.
 */
function armChangeWait(
  waitForChange: (signal: AbortSignal) => Promise<void | MachineChangeWaitOutcome>,
  signal: AbortSignal,
): {
  readonly within: (idleWaitMs: number) => Promise<boolean>;
  readonly release: () => void;
} {
  const waitAbort = new AbortController();
  const onAbort = () => waitAbort.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  const outcomePromise = waitForChange(waitAbort.signal).then(
    (outcome): MachineChangeWaitOutcome => outcome ?? (signal.aborted ? "aborted" : "changed"),
    (): MachineChangeWaitOutcome => "closed",
  );
  const release = () => {
    signal.removeEventListener("abort", onAbort);
    waitAbort.abort();
  };
  return {
    release,
    within: async (idleWaitMs) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (signal.aborted) return false;
        const result = await Promise.race<MachineChangeWaitOutcome | "timeout">([
          outcomePromise,
          new Promise<"timeout">((resolve) => {
            timer = setTimeout(() => resolve("timeout"), idleWaitMs);
          }),
        ]);
        if (result === "changed") return !signal.aborted;
        if (result === "capacity") {
          // Wait a bounded fallback instead of replaying in a tight loop when
          // the shared feed is saturated; if the idle bound expires first, close.
          const delay = Math.min(idleWaitMs, MACHINE_CHANGE_CAPACITY_FALLBACK_MS);
          if (delay <= 0 || signal.aborted) return false;
          const slept = await new Promise<boolean>((resolve) => {
            const onStop = () => {
              if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
              resolve(false);
            };
            signal.addEventListener("abort", onStop, { once: true });
            fallbackTimer = setTimeout(() => {
              signal.removeEventListener("abort", onStop);
              resolve(!signal.aborted);
            }, delay);
          });
          return slept && delay < idleWaitMs;
        }
        return false;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
        release();
      }
    },
  };
}

/** A strict reader built before question files refuses the entire attempt on new fields. */
function legacyAttempt(attempt: FolderlessAttempt): FolderlessAttempt {
  let pendingQuestion = attempt.pendingQuestion;
  if (pendingQuestion?.attachmentKinds !== undefined) {
    const { attachmentKinds: _kinds, imageMediaTypes: _media, ...plain } = pendingQuestion;
    pendingQuestion = plain;
  }
  const answeredQuestions = attempt.answeredQuestions?.map(
    ({ answerAttachments: _files, ...plain }) => plain,
  );
  return {
    ...attempt,
    ...(pendingQuestion === undefined ? {} : { pendingQuestion }),
    ...(answeredQuestions === undefined ? {} : { answeredQuestions }),
  };
}
function legacyTurn(turn: FolderlessTurn): FolderlessTurn {
  return { ...turn, attempts: turn.attempts.map(legacyAttempt) };
}
function legacyThread(view: FolderlessThreadView): FolderlessThreadView {
  return { ...view, turns: view.turns.map(legacyTurn) };
}
function legacyEvent(
  event: FolderlessThreadEventFrame["event"],
): FolderlessThreadEventFrame["event"] {
  if (event.kind === "attempt-updated") return { ...event, attempt: legacyAttempt(event.attempt) };
  if (event.kind === "turn-created") return { ...event, turn: legacyTurn(event.turn) };
  return event;
}

function serializeNdjsonFrame(frame: FolderlessThreadEventFrame): string {
  const line = `${JSON.stringify(decodeFolderlessThreadEventFrame(frame))}\n`;
  if (Buffer.byteLength(line, "utf8") > MAX_FOLDERLESS_NDJSON_LINE_BYTES) {
    throw new FolderlessThreadRouteRejected("Thread replay frame is too large.", 400);
  }
  return line;
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const url = new URL(origin);
    return (
      origin === url.origin &&
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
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

export type { FolderlessThreadBootstrap, FolderlessThreadCommandResult, ThreadWithoutFolder };

function asksForAnswerAtAcceptance(request: Request, command: FolderlessThreadCommand): boolean {
  if (
    command.kind !== THREAD_COMMAND.text.sendTurn &&
    command.kind !== THREAD_COMMAND.text.retryTurn &&
    command.kind !== THREAD_COMMAND.text.resumeTurn
  )
    return false;
  return (request.headers.get("prefer") ?? "")
    .split(",")
    .some((preference) => preference.trim().toLowerCase() === ANSWER_AT_ACCEPTANCE);
}

/**
 * Whether the request still stands while Sees images describes its images:
 * the same check a folder turn's admission makes, read only by the describe.
 */
export function imagesCurrentFor(
  request: Request,
  store: WindowAuthorityStore,
  now: () => number,
): { readonly imagesCurrent?: () => boolean } {
  // A local window's request carries no bound context, so it is resolved
  // again here, exactly as a folder turn's route keeps the one it resolved.
  let context: PrincipalRouteContext;
  try {
    context =
      readPrincipalRouteContext(request) ??
      authenticateRoutePrincipal({ request, store, now: now() });
  } catch {
    return { imagesCurrent: () => false };
  }
  return { imagesCurrent: retainRouteAdmissionCurrent({ request, context, store, now }) };
}

/**
 * The words a navigation read accepts: none, or `reads=pages` with the cursor
 * of an earlier page. Anything else is refused rather than ignored, so a client
 * can tell a host that does not page.
 */
function readNavigationQuery(
  query: URLSearchParams,
): { readonly pages?: true; readonly before?: ArchivedThreadsPosition } | undefined {
  const names = [...query.keys()];
  if (names.length === 0) return {};
  if (new Set(names).size !== names.length || query.get("reads") !== "pages") return undefined;
  if (names.some((name) => name !== "reads" && name !== "before")) return undefined;
  const cursor = query.get("before");
  if (cursor === null) return { pages: true };
  const before = decodeArchivedThreadsCursor(cursor);
  return before === undefined ? undefined : { pages: true, before };
}

/** A Project id from a query, or nothing when it is not one. */
function projectIdOrUndefined(raw: string): ProjectId | undefined {
  try {
    return decodeProjectId(raw);
  } catch {
    return undefined;
  }
}
