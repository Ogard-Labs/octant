import {
  decodeAdoptCodeNativeSession,
  decodeCodeNativeSessionsBefore,
  decodeCodeThreadId,
  decodeImportCodeNativeSession,
  decodeImportFirstRunSessions,
  decodeListFirstRunSessions,
  decodeStopCodeLiveTasks,
  type AdoptCodeNativeSessionResult,
  type CodeLiveTasks,
  type CodeNativeSessionId,
  type CodeNativeSessions,
  type CodeNativeSessionsBefore,
  type ImportCodeNativeSessionResult,
  type CodeThreadId,
  type EventActor,
  type FirstRunSessionList,
  type ImportFirstRunSessions,
  type ImportFirstRunSessionsResult,
  type ListFirstRunSessions,
  type WindowId,
} from "@octant/contracts";
import { authenticateRoutePrincipal, authenticateRouteWindowId } from "../principalRouteContext";
import { eventActorForPrincipal } from "../principalEventActor";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { LiveTasks } from "../providers/outlivingSessions";

const MAX_BODY_BYTES = 4_096;
const LIVE_TASKS_PATH = "/api/code-live-tasks";
const STOP_LIVE_TASKS_PATH = "/api/code-live-tasks/stop";
const NATIVE_SESSIONS_PATH = "/api/code-native-sessions";
const ADOPT_NATIVE_SESSION_PATH = "/api/code-native-sessions/adopt";
const IMPORT_NATIVE_SESSION_PATH = "/api/code-native-sessions/import";
const FIRST_RUN_SESSIONS_PATH = "/api/code-native-sessions/first-run";
const FIRST_RUN_IMPORT_PATH = "/api/code-native-sessions/first-run/import";
const FIRST_RUN_MAX_BODY_BYTES = 16_384;
const NATIVE_SESSION_PATHS = new Set([
  NATIVE_SESSIONS_PATH,
  ADOPT_NATIVE_SESSION_PATH,
  IMPORT_NATIVE_SESSION_PATH,
  FIRST_RUN_SESSIONS_PATH,
  FIRST_RUN_IMPORT_PATH,
]);
const PATHS = new Set([LIVE_TASKS_PATH, STOP_LIVE_TASKS_PATH, ...NATIVE_SESSION_PATHS]);

export interface CodeSessionRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Whether this window may open the Code thread, judged as reading the thread is. */
  readonly canOpenThread: (windowId: WindowId, threadId: CodeThreadId) => boolean;
  readonly liveTasks: (threadId: CodeThreadId) => LiveTasks | undefined;
  readonly stopLiveTasks: (threadId: CodeThreadId) => Promise<boolean>;
  /**
   * Whether this caller is the person: a window on this host or the host's
   * own paired device. An agent or the host acting for a routine is not.
   */
  readonly isPerson: (windowId: WindowId) => boolean;
  /**
   * Whether Strict is on. First run's session import reads provider homes the
   * person has not opened a thread on, so Strict refuses it before any read.
   */
  readonly isStrict?: () => boolean;
  /** The runtime's sessions a thread may start from; absent, none are offered. */
  readonly nativeSessions: () =>
    | {
        readonly list: (
          windowId: WindowId,
          threadId: CodeThreadId,
          before?: CodeNativeSessionsBefore,
        ) => Promise<CodeNativeSessions>;
        readonly adopt: (
          windowId: WindowId,
          threadId: CodeThreadId,
          nativeSessionId: CodeNativeSessionId,
          actor: EventActor,
        ) => Promise<AdoptCodeNativeSessionResult>;
        /** Absent where the runtime offers no import (Work threads). */
        readonly import?: (
          windowId: WindowId,
          threadId: CodeThreadId,
          nativeSessionId: CodeNativeSessionId,
          actor: EventActor,
          before?: CodeNativeSessionsBefore,
        ) => Promise<ImportCodeNativeSessionResult>;
        /** Absent where the host cannot start a thread from a Project alone. */
        readonly firstRun?: {
          readonly list: (
            windowId: WindowId,
            request: ListFirstRunSessions,
          ) => Promise<FirstRunSessionList>;
          readonly import: (
            windowId: WindowId,
            request: ImportFirstRunSessions,
            actor: EventActor,
          ) => Promise<ImportFirstRunSessionsResult>;
        };
      }
    | undefined;
  readonly now?: () => number;
}

/**
 * `GET /api/code-live-tasks?threadId=` reads the background tasks a Code
 * thread's provider session still runs after its turn completed;
 * `POST /api/code-live-tasks/stop` stops them with the session. Both answer
 * only a window that can open the thread.
 *
 * `GET /api/code-native-sessions?threadId=` lists the provider's own sessions
 * an empty Code thread may start from, and names the one it was started from;
 * `POST /api/code-native-sessions/adopt` starts the thread from one, and
 * `POST /api/code-native-sessions/import` makes one a new thread of the
 * thread's Project. The list pages with `before`: the last listed session's
 * `beforeLastModified` and `beforeSessionId`. Each answers only the person,
 * at a window here or on the host's paired device; the runtime then checks
 * the thread's Project and folder.
 *
 * First run has no thread to ask from. `POST /api/code-native-sessions/first-run`
 * lists the sessions of the Projects it added, in the scope the person chose,
 * and `POST /api/code-native-sessions/first-run/import` imports exactly the
 * ids the person ticked for one Project and account. Both answer only a
 * window on this computer, never a paired device, and nothing under Strict.
 */
export function createCodeSessionRouteHandler(deps: CodeSessionRouteDependencies) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!PATHS.has(url.pathname)) return undefined;
    if (NATIVE_SESSION_PATHS.has(url.pathname)) return nativeSessionResponse(request, url, deps);
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || !allowedOrigin(origin))
      return response({ error: "Live task request origin is not allowed." }, 400, null);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: headers(origin) });
    const read = request.method === "GET" && url.pathname === LIVE_TASKS_PATH;
    const stop = request.method === "POST" && url.pathname === STOP_LIVE_TASKS_PATH;
    if (!read && !stop)
      return response({ error: "Live task method is not supported." }, 405, origin);
    let windowId: WindowId;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: deps.windowAuthorityStore,
        now: (deps.now ?? Date.now)(),
      });
    } catch (error) {
      return response(
        { error: "Live task request is unauthorized." },
        error instanceof WindowAuthorityError ? 401 : 400,
        origin,
      );
    }
    if (read) {
      let threadId: CodeThreadId;
      try {
        if (url.searchParams.size !== 1) throw new Error();
        threadId = decodeCodeThreadId(url.searchParams.get("threadId"));
      } catch {
        return response({ error: "Live task target is invalid." }, 400, origin);
      }
      if (!deps.canOpenThread(windowId, threadId))
        return response({ error: "This thread is not open to this window." }, 403, origin);
      const live = deps.liveTasks(threadId);
      const answer: CodeLiveTasks = {
        threadId,
        tasks: (live?.tasks ?? []).slice(0, 64).map((task) => ({
          taskId: task.taskId.slice(0, 256),
          ...(task.description === undefined
            ? {}
            : { description: task.description.slice(0, 512) }),
          ...(task.stoppable === true ? { stoppable: true } : {}),
        })),
        turnRunning: live?.turnRunning ?? false,
      };
      return response(answer, 200, origin);
    }
    if (url.search !== "")
      return response({ error: "Live task command target is invalid." }, 400, origin);
    let threadId: CodeThreadId;
    try {
      const text = await request.text();
      if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw new Error();
      threadId = decodeStopCodeLiveTasks(JSON.parse(text)).threadId;
    } catch {
      return response({ error: "Live task command is invalid." }, 400, origin);
    }
    if (!deps.canOpenThread(windowId, threadId))
      return response({ error: "This thread is not open to this window." }, 403, origin);
    const stopped = await deps.stopLiveTasks(threadId);
    return response({ kind: "code-live-tasks-stopped", stopped }, 200, origin);
  };
}

async function nativeSessionResponse(
  request: Request,
  url: URL,
  deps: CodeSessionRouteDependencies,
): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!isLoopbackHostname(url.hostname) || !allowedOrigin(origin))
    return response({ error: "Session request origin is not allowed." }, 400, null);
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: headers(origin) });
  const read = request.method === "GET" && url.pathname === NATIVE_SESSIONS_PATH;
  const adopt = request.method === "POST" && url.pathname === ADOPT_NATIVE_SESSION_PATH;
  const importing = request.method === "POST" && url.pathname === IMPORT_NATIVE_SESSION_PATH;
  const firstRunList = request.method === "POST" && url.pathname === FIRST_RUN_SESSIONS_PATH;
  const firstRunImport = request.method === "POST" && url.pathname === FIRST_RUN_IMPORT_PATH;
  if (!read && !adopt && !importing && !firstRunList && !firstRunImport)
    return response({ error: "Session method is not supported." }, 405, origin);
  let windowId: WindowId;
  let actor: EventActor;
  let local: boolean;
  try {
    const context = authenticateRoutePrincipal({
      request,
      store: deps.windowAuthorityStore,
      now: (deps.now ?? Date.now)(),
    });
    windowId = context.scopeId;
    actor = eventActorForPrincipal(context.principal);
    local = context.principal.kind === "local-window";
  } catch (error) {
    return response(
      { error: "Session request is unauthorized." },
      error instanceof WindowAuthorityError ? 401 : 400,
      origin,
    );
  }
  if (!deps.isPerson(windowId))
    return response({ error: "Only the person can start a thread from a session." }, 403, origin);
  if (firstRunList || firstRunImport)
    return firstRunSessionResponse({ request, url, deps, origin, windowId, actor, local });
  const sessions = deps.nativeSessions();
  if (sessions === undefined)
    return response({ error: "Sessions are not available yet." }, 503, origin);
  if (read) {
    let threadId: CodeThreadId;
    let before: CodeNativeSessionsBefore | undefined;
    try {
      const names = [...url.searchParams.keys()];
      const paged = names.includes("beforeLastModified") || names.includes("beforeSessionId");
      if (names.length !== (paged ? 3 : 1) || new Set(names).size !== names.length)
        throw new Error();
      threadId = decodeCodeThreadId(url.searchParams.get("threadId"));
      if (paged) {
        const lastModified = url.searchParams.get("beforeLastModified") ?? "";
        if (!/^\d{1,16}$/u.test(lastModified)) throw new Error();
        before = decodeCodeNativeSessionsBefore({
          lastModified: Number(lastModified),
          nativeSessionId: url.searchParams.get("beforeSessionId"),
        });
      }
    } catch {
      return response({ error: "Session target is invalid." }, 400, origin);
    }
    return response(await sessions.list(windowId, threadId, before), 200, origin);
  }
  if (url.search !== "")
    return response({ error: "Session command target is invalid." }, 400, origin);
  let command:
    | ReturnType<typeof decodeAdoptCodeNativeSession>
    | ReturnType<typeof decodeImportCodeNativeSession>;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw new Error();
    command = importing
      ? decodeImportCodeNativeSession(JSON.parse(text))
      : decodeAdoptCodeNativeSession(JSON.parse(text));
  } catch {
    return response({ error: "Session command is invalid." }, 400, origin);
  }
  if (command.kind === "import-code-native-session") {
    if (sessions.import === undefined)
      return response({ error: "This thread cannot import sessions." }, 404, origin);
    return response(
      await sessions.import(
        windowId,
        command.threadId,
        command.nativeSessionId,
        actor,
        command.before,
      ),
      200,
      origin,
    );
  }
  return response(
    await sessions.adopt(windowId, command.threadId, command.nativeSessionId, actor),
    200,
    origin,
  );
}

async function firstRunSessionResponse(input: {
  readonly request: Request;
  readonly url: URL;
  readonly deps: CodeSessionRouteDependencies;
  readonly origin: string | null;
  readonly windowId: WindowId;
  readonly actor: EventActor;
  readonly local: boolean;
}): Promise<Response> {
  const { request, url, deps, origin, windowId, actor } = input;
  const refuse = (message: string, status: number) =>
    response({ kind: "first-run-sessions-refused", message }, status, origin);
  // The host's own paired device is the person elsewhere, but first run reads
  // this computer's provider homes, so only a window here may ask.
  if (!input.local)
    return refuse("Bringing in past sessions needs a window on this computer.", 403);
  if (deps.isStrict?.() === true)
    return refuse("Bringing in past sessions is unavailable while Strict is on.", 403);
  if (url.search !== "") return refuse("Session command target is invalid.", 400);
  const firstRun = deps.nativeSessions()?.firstRun;
  if (firstRun === undefined) return refuse("Sessions are not available yet.", 503);
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > FIRST_RUN_MAX_BODY_BYTES) throw new Error();
    body = JSON.parse(text);
  } catch {
    return refuse("Session command is invalid.", 400);
  }
  if (url.pathname === FIRST_RUN_SESSIONS_PATH) {
    let command: ListFirstRunSessions;
    try {
      command = decodeListFirstRunSessions(body);
    } catch {
      return refuse("Session command is invalid.", 400);
    }
    return response(await firstRun.list(windowId, command), 200, origin);
  }
  let command: ImportFirstRunSessions;
  try {
    command = decodeImportFirstRunSessions(body);
  } catch {
    return refuse("Session command is invalid.", 400);
  }
  return response(await firstRun.import(windowId, command, actor), 200, origin);
}

// Shared with the Work session routes, which answer the same origins.
export function allowedOrigin(origin: string | null): boolean {
  return origin === null || isAllowedRendererOrigin(origin);
}
export function headers(origin: string | null): Record<string, string> {
  return {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...loopbackCorsHeaders(
      origin,
      "GET, POST, OPTIONS",
      "content-type, x-octant-window-capability",
    ),
  };
}
export function response(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
