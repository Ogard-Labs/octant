import { Schema } from "effect";
import {
  ThreadWakeupMode,
  type ThreadWakeupMode as ThreadWakeupModeType,
  type WindowId,
} from "@octant/contracts";
import { decodeThreadWaitCommand, type ThreadWaitCommand } from "@octant/contracts/thread-waits";
import { principalActsAsHostPerson } from "../clientPrincipal";
import { allowedOrigin, headers, response } from "../checkout/codeSessionRoutes";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ThreadWaitsService } from "./threadWaitsService";

const MAX_BODY_BYTES = 4_096;
const WAITS_PATH = "/api/thread-waits";
const COMMANDS_PATH = "/api/thread-waits/commands";
const decodeMode = Schema.decodeUnknownSync(ThreadWakeupMode);
const THREAD_ID_PATTERN = /^[A-Za-z0-9-]{1,255}$/;

export interface ThreadWaitsRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly service: () => ThreadWaitsService | undefined;
  /** Whether this window may open the thread, judged as reading the thread is. */
  readonly canOpenThread: (
    windowId: WindowId,
    mode: ThreadWakeupModeType,
    threadId: string,
  ) => boolean;
  /** True only for a local window or the host's own paired device; never agents, routines, or restricted devices. */
  readonly isPerson: (windowId: WindowId) => boolean;
  readonly now?: () => number;
}

/**
 * `GET /api/thread-waits?mode=&threadId=` lists everything an idle Work or Code
 * thread waits on (live tasks, Code pull requests, wake-ups, and working
 * children) for a window that can open the thread.
 * `POST /api/thread-waits/commands` stops a task, pull-request wait, or managed
 * agent, or cancels/runs a wake-up, only for the person and only within the
 * thread the command names.
 */
export function createThreadWaitsRouteHandler(deps: ThreadWaitsRouteDependencies) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== WAITS_PATH && url.pathname !== COMMANDS_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || !allowedOrigin(origin)) {
      return response({ error: "Thread wait request origin is not allowed." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: headers(origin) });
    }
    const read = request.method === "GET" && url.pathname === WAITS_PATH;
    const execute = request.method === "POST" && url.pathname === COMMANDS_PATH;
    if (!read && !execute) {
      return response({ error: "Thread wait method is not supported." }, 405, origin);
    }
    let windowId: WindowId;
    let principal;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: deps.windowAuthorityStore,
        now: (deps.now ?? Date.now)(),
      });
      windowId = context.scopeId;
      principal = context.principal;
    } catch (error) {
      return response(
        { error: "Thread wait request is unauthorized." },
        error instanceof WindowAuthorityError ? 401 : 400,
        origin,
      );
    }
    const service = deps.service();
    if (service === undefined) {
      return response({ error: "Thread waits are not available yet." }, 503, origin);
    }
    if (read) {
      let mode: ThreadWakeupModeType;
      const threadId = url.searchParams.get("threadId") ?? "";
      try {
        if (url.searchParams.size !== 2 || !THREAD_ID_PATTERN.test(threadId)) throw new Error();
        mode = decodeMode(url.searchParams.get("mode"));
      } catch {
        return response({ error: "Thread wait target is invalid." }, 400, origin);
      }
      if (!deps.canOpenThread(windowId, mode, threadId)) {
        return response({ error: "This thread is not open to this window." }, 403, origin);
      }
      return response(service.read(windowId, mode, threadId), 200, origin);
    }
    if (!principalActsAsHostPerson(principal) || !deps.isPerson(windowId)) {
      return response({ error: "Only the person can change what a thread waits on." }, 403, origin);
    }
    if (url.search !== "") {
      return response({ error: "Thread wait command target is invalid." }, 400, origin);
    }
    let command: ThreadWaitCommand;
    try {
      const text = await request.text();
      if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw new Error();
      command = decodeThreadWaitCommand(JSON.parse(text));
    } catch {
      return response({ error: "Thread wait command is invalid." }, 400, origin);
    }
    if (!deps.canOpenThread(windowId, command.mode, String(command.threadId))) {
      return response({ error: "This thread is not open to this window." }, 403, origin);
    }
    const outcome = await service.execute(windowId, eventActorForPrincipal(principal), command);
    if (outcome.status === 403) {
      return response({ error: outcome.error }, 403, origin);
    }
    return response(outcome.result, 200, origin);
  };
}
