import type { OctantMode } from "@octant/contracts";
import type { SqliteConnection } from "./sqlitePort";

/** Journal namespaces retained for existing events and scoped references. */
export const THREAD_AGGREGATE_TYPE_BY_MODE: Readonly<Record<OctantMode, string>> = {
  chat: "chat-thread",
  work: "work-thread",
  code: "code-thread",
};

const MODE_BY_THREAD_AGGREGATE_TYPE = new Map<string, OctantMode>(
  (["chat", "work", "code"] as const).map((mode) => [THREAD_AGGREGATE_TYPE_BY_MODE[mode], mode]),
);

export function threadModeOfAggregateType(aggregateType: string): OctantMode | undefined {
  return MODE_BY_THREAD_AGGREGATE_TYPE.get(aggregateType);
}

/**
 * The modes whose journaled thread answers to this id.
 *
 * All threads share one ID space. The outside-content mark,
 * turn metrics, harness sessions, attachments, worktree receipts, and the
 * thread purge all key by the bare id, so a second mode's thread under the
 * same id would share the first one's mark and rows, and purging it would
 * erase them.
 */
export function readThreadIdModes(
  connection: SqliteConnection,
  threadId: string,
): ReadonlyArray<OctantMode> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT aggregate_type FROM event_journal
       WHERE aggregate_type IN (?, ?, ?) AND aggregate_id = ?`,
    )
    .all(
      THREAD_AGGREGATE_TYPE_BY_MODE.chat,
      THREAD_AGGREGATE_TYPE_BY_MODE.work,
      THREAD_AGGREGATE_TYPE_BY_MODE.code,
      threadId,
    ) as ReadonlyArray<{ readonly aggregate_type: string }>;
  const modes: OctantMode[] = [];
  for (const row of rows) {
    const mode = threadModeOfAggregateType(row.aggregate_type);
    if (mode !== undefined) modes.push(mode);
  }
  return modes;
}

/** Whether a thread of a mode other than `mode` already holds this id. */
export function threadIdHeldByAnotherMode(
  connection: SqliteConnection,
  mode: OctantMode,
  threadId: string,
): boolean {
  return readThreadIdModes(connection, threadId).some((holder) => holder !== mode);
}

/** Bare IDs must be unique in the projections and in the journal. An
 * incomplete rebuild cannot make the other history a valid fallback. */
export const UNIQUE_THREAD_SOURCE_SQL = `
  NOT EXISTS (
    SELECT 1 FROM thread_projection other
    WHERE other.thread_id = t.thread_id AND other.aggregate_type <> t.aggregate_type
  ) AND NOT EXISTS (
    SELECT 1 FROM event_journal j
    WHERE j.aggregate_type IN ('chat-thread', 'work-thread', 'code-thread')
      AND j.aggregate_id = t.thread_id AND j.aggregate_type <> t.aggregate_type
  )`;

/** Resolve the compatible history reader for a whole page in a single query.
 * Missing and ambiguous identities both leave the entry absent. */
export function readThreadRoutes(
  connection: SqliteConnection,
  threadIds: ReadonlyArray<string>,
): ReadonlyMap<string, OctantMode> {
  const routes = new Map<string, OctantMode>();
  if (threadIds.length === 0) return routes;
  const rows = connection
    .prepare(`
    SELECT t.aggregate_type, t.thread_id FROM thread_projection t
    WHERE t.thread_id IN (SELECT value FROM json_each(?)) AND ${UNIQUE_THREAD_SOURCE_SQL}
  `)
    .all(JSON.stringify([...new Set(threadIds)])) as ReadonlyArray<{
    readonly aggregate_type: string;
    readonly thread_id: string;
  }>;
  for (const row of rows) {
    const mode = threadModeOfAggregateType(row.aggregate_type);
    if (mode !== undefined) routes.set(row.thread_id, mode);
  }
  return routes;
}

/** No snapshot and a present but unfiled thread have different meanings for
 * a live reservation. Keep the row around until the caller decides. */
export function readThreadProject(
  connection: SqliteConnection,
  aggregateType: string,
  threadId: string,
): { readonly project_id: string | null } | undefined {
  return connection
    .prepare("SELECT project_id FROM thread_projection WHERE aggregate_type = ? AND thread_id = ?")
    .get(aggregateType, threadId) as { readonly project_id: string | null } | undefined;
}
