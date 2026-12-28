import { decodeUtcTimestamp, type UtcTimestamp } from "@octant/contracts";
import type { SqliteConnection } from "./persistence/sqlitePort";

type Reader = Pick<SqliteConnection, "prepare">;

/** An empty thread has no activity to record. The journal requires absent fields to be omitted. */
export function snoozeActivity(lastActivityAt: UtcTimestamp | undefined) {
  return lastActivityAt === undefined ? {} : { lastActivityAt };
}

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

function time(connection: Reader, sql: string, threadId: string): UtcTimestamp | undefined {
  const row = connection.prepare(sql).get(threadId) as
    | { readonly occurred_at?: unknown }
    | undefined;
  return typeof row?.occurred_at === "string" ? decodeUtcTimestamp(row.occurred_at) : undefined;
}

/**
 * When each checkout thread's last turn moved, in one statement for the whole
 * host. The activity projection keeps that time beside the sequence of the
 * thread's latest operation event, which also moves when a window only reads
 * the thread's checkout; a thread that never ran a turn is absent.
 */
export function readCheckoutThreadActivityTimes(connection: Reader): ReadonlyMap<string, string> {
  return times(
    connection,
    `SELECT thread_id, last_turn_at AS occurred_at
       FROM checkout_activity_projection
      WHERE last_turn_at IS NOT NULL`,
  );
}

/** When one checkout thread's last turn moved, if it ever ran one. */
export function readCheckoutThreadActivityTime(
  connection: Reader,
  threadId: string,
): UtcTimestamp | undefined {
  return time(
    connection,
    `SELECT last_turn_at AS occurred_at
       FROM checkout_activity_projection
      WHERE thread_id = ?`,
    threadId,
  );
}

/**
 * When each text thread last journaled an attempt event, in one grouped
 * statement for the whole host (the attempt table's thread index serves it).
 * ISO times sort as text, so MAX picks the latest.
 */
export function readFolderlessThreadActivityTimes(connection: Reader): ReadonlyMap<string, string> {
  return times(
    connection,
    `SELECT attempt.thread_id AS thread_id, MAX(journal.occurred_at) AS occurred_at
       FROM chat_attempt_projection AS attempt
       JOIN event_journal AS journal ON journal.global_sequence = attempt.last_sequence
      GROUP BY attempt.thread_id`,
  );
}

/** When one text thread last journaled an attempt event, if it ever did. */
export function readFolderlessThreadActivityTime(
  connection: Reader,
  threadId: string,
): UtcTimestamp | undefined {
  return time(
    connection,
    `SELECT MAX(journal.occurred_at) AS occurred_at
       FROM chat_attempt_projection AS attempt
       JOIN event_journal AS journal ON journal.global_sequence = attempt.last_sequence
      WHERE attempt.thread_id = ?`,
    threadId,
  );
}
