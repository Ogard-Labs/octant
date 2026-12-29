import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { advertiseListChanges, listChangesQuery, ListChanges } from "./listChanges";
import {
  decodeThreadListFailure,
  decodeThreadListPage,
  THREAD_LIST_PATH,
} from "@octant/contracts/thread-list";
import type { ThreadListPage } from "@octant/contracts/thread-list";
import type { ThreadRoute, WindowId } from "@octant/contracts";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { createLocalWindowReadRoute } from "./localWindowReadRoute";
import {
  decodeThreadListCursor,
  type ThreadListMode,
  type ThreadListQuery,
} from "./threadList/threadListService";
import { boundPrincipalSharesReadState } from "./principalRouteContext";
import { withReadState } from "./threadReads/readStateRows";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

const MODE_NAMES: ReadonlyArray<ThreadListMode> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];

/**
 * The one query this read takes. Each key appears once; `before` resumes a
 * settled or archived page and means nothing on the current shelf, so it is
 * refused there rather than ignored.
 */
export function parseThreadListQuery(params: URLSearchParams): ThreadListQuery | undefined {
  const changes = listChangesQuery(params);
  if (changes === "invalid") return undefined;
  const keys = [...params.keys()].filter((key) => key !== "changes");
  if (new Set(keys).size !== keys.length) return undefined;
  if (keys.some((key) => key !== "shelf" && key !== "before" && key !== "modes")) return undefined;
  const shelf = params.get("shelf") ?? "current";
  if (shelf !== "current" && shelf !== "settled" && shelf !== "archived") return undefined;
  if (shelf !== "current" && changes !== undefined) return undefined;
  const before = params.get("before") ?? undefined;
  if (before !== undefined) {
    if (shelf === "current") return undefined;
    if (!/^[A-Za-z0-9_-]{1,400}$/.test(before) || decodeThreadListCursor(before) === undefined) {
      return undefined;
    }
  }
  const named = params.get("modes");
  const modes = named === null ? MODE_NAMES : named.split(",");
  const chosen = MODE_NAMES.filter((mode) => modes.includes(mode));
  if (chosen.length === 0 || chosen.length !== modes.length) return undefined;
  return { shelf, modes: chosen, ...(before === undefined ? {} : { before }) };
}

export interface ThreadListRouteDependencies {
  readonly service: {
    readonly read: (windowId: WindowId, query: ThreadListQuery) => Promise<ThreadListPage>;
  };
  /**
   * How far the host's own person has read each thread. Rows go out with it
   * only to that person's windows and the devices they paired.
   */
  readonly readPositions?: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * Adds the person's read position to each row, for a caller that shares the
 * person's read state only, reading the positions of the modes the query asked
 * for. Any other caller gets the rows byte for byte as before.
 */
function withThreadListReadState(
  request: Request,
  page: ThreadListPage,
  query: ThreadListQuery,
  readPositions: ThreadListRouteDependencies["readPositions"],
): ThreadListPage {
  if (readPositions === undefined || !boundPrincipalSharesReadState(request)) return page;
  const byMode = new Map(query.modes.map((mode) => [mode, readPositions(mode)] as const));
  const positions = new Map<string, ThreadReadState>();
  for (const row of page.rows) {
    const position = byMode.get(row.mode)?.get(row.threadId);
    if (position !== undefined) positions.set(`${row.mode}:${row.threadId}`, position);
  }
  return {
    ...page,
    rows: withReadState(page.rows, (row) => `${row.mode}:${row.threadId}`, positions),
  };
}

/**
 * `GET /api/thread-list`: one computer's threads across Chat, Work and Code,
 * bounded, for the host's own person at a local window or on a device they
 * paired at Full. A narrower device keeps the modes' own reads.
 */
export function createThreadListRouteHandler(dependencies: ThreadListRouteDependencies) {
  const changes = new ListChanges(dependencies.now);
  const handle = createLocalWindowReadRoute({
    path: THREAD_LIST_PATH,
    noun: "Thread list",
    plural: "Thread lists",
    acceptsQuery: (query) => parseThreadListQuery(query) !== undefined,
    read: async (windowId, _reader, request, principal) => {
      const params = new URL(request.url).searchParams;
      const query = parseThreadListQuery(params);
      const cursor = listChangesQuery(params);
      if (query === undefined || cursor === "invalid")
        throw new Error("The thread list query was already checked.");
      const page = withThreadListReadState(
        request,
        await dependencies.service.read(windowId, query),
        query,
        dependencies.readPositions,
      );
      if (query.shelf !== "current") return page;
      const answer = changes.answer(cursor, principal, page, query.modes);
      return "value" in answer
        ? { ...answer, value: decodeThreadListPage(answer.value) }
        : decodeThreadListPage(answer);
    },
    decodeFailure: decodeThreadListFailure,
    windowAuthorityStore: dependencies.windowAuthorityStore,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  });
  return async (request: Request) => {
    const response = await handle(request);
    if (response?.status !== 200) return response;
    const shelf = new URL(request.url).searchParams.get("shelf");
    return shelf === null || shelf === "current" ? advertiseListChanges(response) : response;
  };
}
