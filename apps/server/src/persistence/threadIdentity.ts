import { THREAD_STREAM_BY_ROUTE, ThreadStream, ThreadRoute } from "@octant/contracts/thread-route";
import type { SqliteConnection } from "./sqlitePort";

export { THREAD_STREAM_BY_ROUTE };

const ROUTE_BY_THREAD_STREAM = new Map<string, ThreadRoute>(
  ThreadRoute.literals.map((route) => [THREAD_STREAM_BY_ROUTE[route], route]),
);

export function threadRouteForStream(stream: string): ThreadRoute | undefined {
  return ROUTE_BY_THREAD_STREAM.get(stream);
}

/**
 * Find every journal route recorded for this thread ID.
 *
 * All threads share one ID space. The outside-content mark,
 * turn metrics, harness sessions, attachments, worktree receipts, and the
 * thread purge all key by the bare id, so a second route's thread under the
 * same id would share the first one's mark and rows, and purging it would
 * erase them.
 */
export function readRoutesForThreadId(
  connection: SqliteConnection,
  threadId: string,
): ReadonlyArray<ThreadRoute> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT stream FROM event_journal
       WHERE stream IN (?, ?, ?) AND aggregate_id = ?`,
    )
    .all(...ThreadStream.literals, threadId) as ReadonlyArray<{ readonly stream: string }>;
  const routes: ThreadRoute[] = [];
  for (const row of rows) {
    const route = threadRouteForStream(row.stream);
    if (route !== undefined) routes.push(route);
  }
  return routes;
}

/** Whether another route already holds this ID. */
export function threadIdHeldByAnotherRoute(
  connection: SqliteConnection,
  route: ThreadRoute,
  threadId: string,
): boolean {
  return readRoutesForThreadId(connection, threadId).some((holder) => holder !== route);
}

/** Bare IDs must be unique in the projections and in the journal. An
 * incomplete rebuild cannot make the other history a valid fallback. */
export const UNIQUE_THREAD_SOURCE_SQL = `
  NOT EXISTS (
    SELECT 1 FROM thread_projection other
    WHERE other.thread_id = t.thread_id AND other.stream <> t.stream
  ) AND NOT EXISTS (
    SELECT 1 FROM event_journal j
    WHERE j.stream IN ('thread.text', 'thread.folder', 'thread.checkout')
      AND j.aggregate_id = t.thread_id AND j.stream <> t.stream
  )`;

/** Resolve the compatible history reader for a whole page in a single query.
 * Missing and ambiguous identities both leave the entry absent. */
export function readThreadRoutes(
  connection: SqliteConnection,
  threadIds: ReadonlyArray<string>,
): ReadonlyMap<string, ThreadRoute> {
  const routes = new Map<string, ThreadRoute>();
  if (threadIds.length === 0) return routes;
  const rows = connection
    .prepare(`
    SELECT t.stream, t.thread_id FROM thread_projection t
    WHERE t.thread_id IN (SELECT value FROM json_each(?)) AND ${UNIQUE_THREAD_SOURCE_SQL}
  `)
    .all(JSON.stringify([...new Set(threadIds)])) as ReadonlyArray<{
    readonly stream: string;
    readonly thread_id: string;
  }>;
  for (const row of rows) {
    const route = threadRouteForStream(row.stream);
    if (route !== undefined) routes.set(row.thread_id, route);
  }
  return routes;
}

/** No snapshot and a present but unfiled thread have different meanings for
 * a live reservation. Keep the row around until the caller decides. */
export function readThreadProject(
  connection: SqliteConnection,
  stream: string,
  threadId: string,
): { readonly project_id: string | null } | undefined {
  return connection
    .prepare("SELECT project_id FROM thread_projection WHERE stream = ? AND thread_id = ?")
    .get(stream, threadId) as { readonly project_id: string | null } | undefined;
}
