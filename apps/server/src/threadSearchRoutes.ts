import { isThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeProjectId,
  decodeThreadFind,
  decodeThreadSearch,
  MAX_THREAD_FIND_MATCHES,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  MAX_THREAD_SEARCH_PROJECTS,
  THREAD_SEARCH_SCOPES,
  type ThreadSearch,
  type ThreadSearchScope,
  type WindowId,
} from "@octant/contracts";
import type {
  ThreadSearchMode,
  ThreadSearchRows,
  ThreadSearchVisibleThread,
} from "./persistence/threadSearchProjection";
import { authenticateRouteWindowId, boundPrincipalIsThePerson } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const PATH = "/api/search";

/** One thread a mode lists for the caller, in the shape search needs. */
export interface SearchableThread {
  readonly id: string;
  readonly title: string;
  readonly lifecycle: string;
  readonly toolsOff?: boolean | undefined;
  readonly projectId?: string | undefined;
  readonly updatedAt: string;
}

export interface ThreadSearchSources {
  readonly search: (
    query: string,
    visible: ReadonlyArray<ThreadSearchVisibleThread>,
    limit: number,
    order?: "turn",
  ) => ThreadSearchRows;
  /**
   * Each mode's own listing for the caller. A mode the host does not run is
   * absent, and a mode whose listing fails is reported unavailable; neither
   * stops the others from being searched.
   */
  readonly [THREAD_ROUTE.text]?: (windowId: WindowId) => ReadonlyArray<SearchableThread>;
  readonly [THREAD_ROUTE.folder]?: (windowId: WindowId) => ReadonlyArray<SearchableThread>;
  readonly [THREAD_ROUTE.checkout]?: (
    windowId: WindowId,
  ) => Promise<ReadonlyArray<SearchableThread>>;
}

export interface ThreadSearchRouteDependencies {
  readonly sources: ThreadSearchSources;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * `GET /api/search?q=&scope=&project=`: one search over Chat, Work and Code.
 * Each mode names the threads it lists for this caller, and only those are
 * searched, before the hit cap, so neither a hit nor `truncated` reveals a
 * thread the caller could not open. Each repeated `project` narrows that list
 * to the threads filed in one of the named Projects, also before the cap, so
 * a Project the caller does not list answers exactly as one that does not
 * exist.
 */
export function createThreadSearchRouteHandler(dependencies: ThreadSearchRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("unsupported", "Search requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedRendererOrigin(origin)) {
      return failure("unsupported", "Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") {
      return failure("invalid", "Search accepts only GET.", 405, origin);
    }
    if (url.searchParams.has("windowId")) {
      return failure("invalid", "Search requests cannot supply window identity.", 400, origin);
    }
    let windowId: WindowId;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("unauthorized", "Search request is unauthorized.", 401, origin);
      }
      return failure("invalid", "Search request is invalid.", 400, origin);
    }
    const parsed = parseSearchRequest(url);
    if (parsed.status === "refused") return failure("invalid", parsed.message, 400, origin);
    // Constrain both global search and find before querying the index. Even
    // a hit limit or an empty query must not disclose a private conversation.
    const textThreads = dependencies.sources[THREAD_ROUTE.text];
    const sources =
      textThreads === undefined || boundPrincipalIsThePerson(request)
        ? dependencies.sources
        : {
            ...dependencies.sources,
            [THREAD_ROUTE.text]: (id: WindowId) =>
              textThreads(id).filter((thread) => !thread.toolsOff),
          };
    if (parsed.thread !== undefined) {
      const found = await findInThread(sources, windowId, parsed, parsed.thread);
      if (found === undefined) {
        return failure("invalid", "Search thread is not available.", 404, origin);
      }
      return Response.json(decodeThreadFind(found), {
        status: 200,
        headers: corsHeaders(origin),
      });
    }
    const answer = await searchAcrossModes(sources, windowId, parsed);
    return Response.json(decodeThreadSearch(answer), { status: 200, headers: corsHeaders(origin) });
  };
}

interface SearchRequest {
  readonly query: string;
  readonly scope: ThreadSearchScope;
  /** Absent searches every Project, and threads filed in none. */
  readonly projectIds?: ReadonlySet<string>;
  /** Narrows the search to this one thread; it takes no scope or Project. */
  readonly thread?: { readonly mode: ThreadSearchMode; readonly id: string };
}

type ParsedSearch =
  | ({ readonly status: "parsed" } & SearchRequest)
  | { readonly status: "refused"; readonly message: string };

function parseSearchRequest(url: URL): ParsedSearch {
  for (const key of url.searchParams.keys()) {
    if (key !== "q" && key !== "scope" && key !== "project" && key !== "thread") {
      return { status: "refused", message: "Search request is invalid." };
    }
  }
  const threads = url.searchParams.getAll("thread");
  if (threads.length > 0) {
    const thread = /^([^:]+):([0-9a-f-]{36})$/.exec(threads[0] ?? "");
    const query = (url.searchParams.get("q") ?? "").trim();
    if (
      threads.length > 1 ||
      thread === null ||
      !isThreadRoute(thread[1]) ||
      url.searchParams.has("scope") ||
      url.searchParams.has("project") ||
      url.searchParams.getAll("q").length !== 1 ||
      query.length > MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH
    ) {
      return { status: "refused", message: "Search request is invalid." };
    }
    const mode = thread[1];
    return {
      status: "parsed",
      query,
      scope: mode,
      thread: { mode, id: thread[2] ?? "" },
    };
  }
  if (url.searchParams.getAll("q").length > 1 || url.searchParams.getAll("scope").length > 1) {
    return { status: "refused", message: "Search request is invalid." };
  }
  const query = (url.searchParams.get("q") ?? "").trim();
  if (query.length > MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH) {
    return { status: "refused", message: "Search query is too long." };
  }
  const scope = url.searchParams.get("scope") ?? "all";
  const known = THREAD_SEARCH_SCOPES.find((candidate) => candidate === scope);
  if (known === undefined) return { status: "refused", message: "Search scope is unknown." };
  const projects = url.searchParams.getAll("project");
  if (projects.length === 0) return { status: "parsed", query, scope: known };
  if (projects.length > MAX_THREAD_SEARCH_PROJECTS) {
    return { status: "refused", message: "Search names too many Projects." };
  }
  const projectIds = new Set<string>();
  for (const project of projects) {
    try {
      projectIds.add(String(decodeProjectId(project)));
    } catch {
      return { status: "refused", message: "Search request is invalid." };
    }
  }
  return { status: "parsed", query, scope: known, projectIds };
}

async function searchAcrossModes(
  sources: ThreadSearchSources,
  windowId: WindowId,
  request: SearchRequest,
): Promise<unknown> {
  const modes: ReadonlyArray<ThreadSearchMode> =
    request.scope === "all"
      ? [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout]
      : [request.scope];
  if (request.query.length === 0) {
    return { query: "", scope: request.scope, hits: [], truncated: false, unavailable: [] };
  }
  const listed = new Map<string, SearchableThread & { readonly mode: ThreadSearchMode }>();
  const unavailable: ThreadSearchMode[] = [];
  for (const mode of modes) {
    const threads = await listMode(sources, mode, windowId);
    if (threads === undefined) {
      unavailable.push(mode);
      continue;
    }
    for (const thread of threads) {
      if (
        thread.lifecycle !== "active" &&
        thread.lifecycle !== "archived" &&
        mode !== THREAD_ROUTE.checkout
      ) {
        continue;
      }
      if (
        request.projectIds !== undefined &&
        (thread.projectId === undefined || !request.projectIds.has(thread.projectId))
      ) {
        continue;
      }
      listed.set(`${mode}:${thread.id}`, { ...thread, mode });
    }
  }
  const found = sources.search(
    request.query,
    [...listed.values()].map((thread) => ({
      mode: thread.mode,
      threadId: thread.id,
      updatedAt: thread.updatedAt,
    })),
    MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  );
  const hits = found.matches.flatMap((match) =>
    hitOf(match, listed.get(`${match.mode}:${match.threadId}`)),
  );
  const answer: Record<keyof ThreadSearch, unknown> = {
    query: request.query,
    scope: request.scope,
    hits,
    truncated: found.truncated,
    unavailable,
  };
  return answer;
}

/**
 * Every match in one thread, when the caller lists it. A thread the caller
 * does not list, or that does not exist, answers `undefined` alike, so the
 * answer never confirms a thread that is not theirs.
 */
async function findInThread(
  sources: ThreadSearchSources,
  windowId: WindowId,
  request: SearchRequest,
  target: { readonly mode: ThreadSearchMode; readonly id: string },
): Promise<unknown> {
  const threads = await listMode(sources, target.mode, windowId);
  const thread = threads?.find((candidate) => candidate.id === target.id);
  if (thread === undefined) return undefined;
  if (request.query.length === 0) {
    return { query: "", scope: target.mode, hits: [], truncated: false, unavailable: [] };
  }
  const found = sources.search(
    request.query,
    [{ mode: target.mode, threadId: thread.id, updatedAt: thread.updatedAt }],
    MAX_THREAD_FIND_MATCHES,
    // Find steps through the thread, so the hits come oldest turn first.
    "turn",
  );
  return {
    query: request.query,
    scope: target.mode,
    hits: found.matches.flatMap((match) => hitOf(match, thread)),
    truncated: found.truncated,
    unavailable: [],
  };
}

/** One match as a hit on the thread that holds it; none when no mode listed that thread. */
function hitOf(match: ThreadSearchRows["matches"][number], thread: SearchableThread | undefined) {
  if (thread === undefined) return [];
  const anchorKey =
    match.field === "canvas"
      ? "canvasId"
      : match.mode === THREAD_ROUTE.checkout
        ? "operationId"
        : "turnId";
  return [
    {
      mode: match.mode,
      threadId: thread.id,
      ...(match.anchorId === "" ? {} : { [anchorKey]: match.anchorId }),
      ...(match.visualTurnId === undefined
        ? {}
        : {
            [match.mode === THREAD_ROUTE.checkout ? "operationId" : "turnId"]: match.visualTurnId,
          }),
      field: match.field,
      ...(match.canvasTitle === undefined || match.canvasTitle.trim() === ""
        ? {}
        : { canvasTitle: match.canvasTitle.trim() }),
      title: thread.title,
      // A waiting or interrupted checkout thread is listed with the live ones.
      lifecycle: thread.lifecycle === "archived" ? "archived" : "active",
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      updatedAt: thread.updatedAt,
      ...(match.imported === true ? { imported: true } : {}),
      snippet: match.snippet,
      ...(match.matchRanges.length === 0 ? {} : { matchRanges: match.matchRanges }),
    },
  ];
}

async function listMode(
  sources: ThreadSearchSources,
  mode: ThreadSearchMode,
  windowId: WindowId,
): Promise<ReadonlyArray<SearchableThread> | undefined> {
  try {
    if (mode === THREAD_ROUTE.text) return sources[THREAD_ROUTE.text]?.(windowId);
    if (mode === THREAD_ROUTE.folder) return sources[THREAD_ROUTE.folder]?.(windowId);
    return await sources[THREAD_ROUTE.checkout]?.(windowId);
  } catch {
    // A mode that cannot list for this caller (not ready, or refused) is
    // reported unavailable rather than failing the search of the others.
    return undefined;
  }
}

function failure(
  category: "invalid" | "unauthorized" | "unsupported",
  message: string,
  status: number,
  origin: string | null,
): Response {
  return Response.json({ category, message }, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
    vary: "Origin",
  });
  if (origin !== null && isAllowedRendererOrigin(origin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}
