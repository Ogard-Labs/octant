import type { ArchivedThreadsPosition } from "../archivedThreadsPage";

// Match threadActivityTime on the archived thread record. A later change
// invalidates an older pin or rename even though its quietUpdate remains.
const ACTIVITY_TIME = `CASE WHEN json_extract(t.thread_json, '$.quietUpdate.at') = t.updated_at
  THEN json_extract(t.thread_json, '$.quietUpdate.activityAt') ELSE t.updated_at END`;

/** Cut Chat and Code pages in SQL, before decoding the thread records. */
export function archivePageSql(before: ArchivedThreadsPosition | undefined) {
  const time = before?.order === "updated" ? "t.updated_at" : ACTIVITY_TIME;
  return {
    time,
    after: before === undefined ? "" : `AND (${time} < ? OR (${time} = ? AND t.thread_id > ?))`,
    parameters: before === undefined ? [] : [before.timestamp, before.timestamp, before.id],
  };
}
