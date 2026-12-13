import type { SqliteConnection } from "./persistence/sqlitePort";

type Reader = Pick<SqliteConnection, "prepare">;

function times(connection: Reader, sql: string): ReadonlyMap<string, string> {
  const latest = new Map<string, string>();
  for (const row of connection.prepare(sql).all() as ReadonlyArray<{
    readonly thread_id?: unknown;
    readonly occurred_at?: unknown;
  }>) {
    if (typeof row.thread_id === "string" && typeof row.occurred_at === "string") {
      latest.set(row.thread_id, row.occurred_at);
    }
  }
  return latest;
}

/**
 * When each Code thread last journaled a turn event, in one statement for the
 * whole host. The activity projection keeps the global sequence of that event,
 * which the journal turns into a time; a thread that never ran a turn is absent.
 */
export function readCodeThreadActivityTimes(connection: Reader): ReadonlyMap<string, string> {
  return times(
    connection,
    `SELECT activity.thread_id AS thread_id, journal.occurred_at AS occurred_at
       FROM code_thread_activity_projection AS activity
       JOIN event_journal AS journal ON journal.global_sequence = activity.last_sequence`,
  );
}

/**
 * When each Chat thread last journaled an attempt event, in one grouped
 * statement for the whole host (the attempt table's thread index serves it).
 * ISO times sort as text, so MAX picks the latest.
 */
export function readChatThreadActivityTimes(connection: Reader): ReadonlyMap<string, string> {
  return times(
    connection,
    `SELECT attempt.thread_id AS thread_id, MAX(journal.occurred_at) AS occurred_at
       FROM chat_attempt_projection AS attempt
       JOIN event_journal AS journal ON journal.global_sequence = attempt.last_sequence
      GROUP BY attempt.thread_id`,
  );
}
