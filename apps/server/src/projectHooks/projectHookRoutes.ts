import {
  PROJECT_HOOK_RESULTS_PATH,
  RUN_PROJECT_HOOK_PATH,
  decodeProjectHookManualRun,
  decodeProjectHookThread,
  type ProjectHookThread,
  type ProjectHook,
  type WindowId,
} from "@octant/contracts";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "../principalRouteContext";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { createProjectHookJournal } from "./projectHookJournal";
import type { ProjectHookScope, ProjectHookService } from "./projectHookService";

export function createProjectHookRoutes(options: {
  readonly windows: WindowAuthorityStore;
  readonly journal: ReturnType<typeof createProjectHookJournal>;
  readonly service: ProjectHookService;
  readonly canRead: (window: WindowId, input: ProjectHookThread) => boolean;
  readonly manualHooks: (window: WindowId, input: ProjectHookThread) => ReadonlyArray<ProjectHook>;
  readonly manualScope: (
    window: WindowId,
    input: ProjectHookThread,
  ) => Promise<Pick<ProjectHookScope, "root" | "current"> | undefined>;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const read = url.pathname === PROJECT_HOOK_RESULTS_PATH;
    if (!read && url.pathname !== RUN_PROJECT_HOOK_PATH) return undefined;
    const origin = request.headers.get("origin");
    const headers = { vary: "Origin", "cache-control": "no-store" };
    if (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
      return Response.json({ error: "Renderer origin is not allowed." }, { status: 403, headers });
    const cors = {
      ...headers,
      ...loopbackCorsHeaders(
        origin,
        "GET, POST, OPTIONS",
        "content-type, x-octant-window-capability",
      ),
    };
    const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== (read ? "GET" : "POST"))
      return respond({ error: "This method is unavailable." }, 405);
    let context;
    try {
      context = authenticateRoutePrincipal({ request, store: options.windows, now: Date.now() });
    } catch {
      return respond({ error: "Project hooks require an authenticated window." }, 401);
    }
    const windowId = context.scopeId;
    const local = context.principal.kind === "local-window";
    const admitted = retainRouteAdmissionCurrent({
      request,
      context,
      store: options.windows,
      now: Date.now,
    });
    if (!admitted()) return respond({ error: "The window is no longer available." }, 403);
    if (!read && !local) return respond({ error: "Run a hook from a local Project window." }, 403);
    try {
      if (read) {
        const query = decodeProjectHookThread({
          mode: url.searchParams.get("mode"),
          threadId: url.searchParams.get("threadId"),
        });
        if (!options.canRead(windowId, query))
          return respond({ error: "Hook results are unavailable for this window." }, 403);
        return respond({
          runs: options.journal.recent(query),
          manualHooks: local
            ? options.manualHooks(windowId, query).map(({ id, name }) => ({ id, name }))
            : [],
        });
      }
      const body = await request.text();
      if (Buffer.byteLength(body) > 1024) return respond({ error: "Request is too large." }, 413);
      const command = decodeProjectHookManualRun(JSON.parse(body));
      const hook = options.manualHooks(windowId, command).find(({ id }) => id === command.hookId);
      if (hook === undefined)
        return respond({ error: "This hook is unavailable in the current Project or mode." }, 403);
      const scope = await options.manualScope(windowId, command);
      const current = () =>
        scope?.current() === true &&
        admitted() &&
        options
          .manualHooks(windowId, command)
          .some((candidate) => JSON.stringify(candidate) === JSON.stringify(hook));
      if (scope === undefined || !current())
        return respond({ error: "The Project folder or hook is no longer available." }, 409);
      const previous = options.journal.read(command);
      if (previous !== undefined) return respond(previous);
      const run = await options.service.manual(
        {
          mode: command.mode,
          threadId: command.threadId,
          operationId: command.operationId,
          root: scope.root,
          current,
          signal: request.signal,
        },
        hook,
      );
      if (!admitted()) return respond({ error: "The window is no longer available." }, 403);
      if (!current())
        return respond({ error: "The Project folder or hook is no longer available." }, 409);
      return run === undefined
        ? respond({ error: "The hook is already running." }, 409)
        : respond(run);
    } catch {
      return respond({ error: "The Project hook request could not be completed." }, 400);
    }
  };
}
