import type { EventEnvelope, ThreadRoute } from "@octant/contracts";
import {
  decodeThreadMarkedUnread,
  decodeThreadReadThrough,
  THREAD_READ_POSITION_AGGREGATE_TYPE,
  THREAD_READ_POSITION_EVENT_NAMES,
  ThreadMarkedUnread,
  ThreadReadThrough,
} from "@octant/contracts/thread-read-positions";
import {
  applyThreadMarkedUnread,
  applyThreadReadThrough,
  NO_THREAD_READ,
  type ThreadReadState,
} from "@octant/domain/thread-read-policy";
import type { EventRegistry } from "./eventRegistry";
import type { Projection } from "./projection";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";

export function registerThreadReadPositionEvents(events: EventRegistry): void {
  events.register(THREAD_READ_POSITION_EVENT_NAMES.readThrough, 1, ThreadReadThrough);
  events.register(THREAD_READ_POSITION_EVENT_NAMES.markedUnread, 1, ThreadMarkedUnread);
}

interface ReadPositionRow {
  readonly read_through: number;
  readonly marked_unread: number;
}

/**
 * How far the host's person has read each thread. Derived: no command or
 * authority check reads it, so a failing apply holds back this view alone and
 * never blocks an append.
 */
export class ThreadReadPositionProjection implements Projection {
  readonly name = "thread-read-positions";
  readonly dependencies: ReadonlyArray<string> = [];
  readonly derived = true as const;
  readonly #statements = new WeakMap<
    SqliteConnection,
    { readonly select: SqliteStatement; readonly upsert: SqliteStatement }
  >();

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM thread_read_position_projection;");
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    const isReadThrough = event.eventName === THREAD_READ_POSITION_EVENT_NAMES.readThrough;
    if (!isReadThrough && event.eventName !== THREAD_READ_POSITION_EVENT_NAMES.markedUnread) return;
    const moved = isReadThrough ? decodeThreadReadThrough(event.payload) : undefined;
    const payload = moved ?? decodeThreadMarkedUnread(event.payload);
    if (
      event.aggregateType !== THREAD_READ_POSITION_AGGREGATE_TYPE ||
      String(event.aggregateId) !== payload.threadId
    ) {
      throw new Error("Thread read position event envelope does not match its thread aggregate.");
    }
    const statements = this.#prepare(connection);
    const row = statements.select.get(payload.threadId) as ReadPositionRow | undefined;
    const current: ThreadReadState =
      row === undefined
        ? NO_THREAD_READ
        : { readThrough: row.read_through, markedUnread: row.marked_unread === 1 };
    const next =
      moved === undefined
        ? applyThreadMarkedUnread(current)
        : applyThreadReadThrough(current, moved.sequence);
    if (next === "unchanged") return;
    statements.upsert.run(
      payload.threadId,
      payload.mode,
      next.readThrough,
      next.markedUnread ? 1 : 0,
      event.aggregateVersion,
    );
  }

  #prepare(connection: SqliteConnection): {
    readonly select: SqliteStatement;
    readonly upsert: SqliteStatement;
  } {
    let statements = this.#statements.get(connection);
    if (statements === undefined) {
      statements = {
        select: connection.prepare(
          "SELECT read_through, marked_unread FROM thread_read_position_projection WHERE thread_id = ?",
        ),
        upsert: connection.prepare(`
          INSERT INTO thread_read_position_projection (
            thread_id, mode, read_through, marked_unread, aggregate_version
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (thread_id) DO UPDATE SET
            mode = excluded.mode,
            read_through = excluded.read_through,
            marked_unread = excluded.marked_unread,
            aggregate_version = excluded.aggregate_version
          WHERE excluded.aggregate_version > thread_read_position_projection.aggregate_version
        `),
      };
      this.#statements.set(connection, statements);
    }
    return statements;
  }
}

export function readThreadReadPositions(
  connection: SqliteConnection,
  mode: ThreadRoute,
): ReadonlyMap<string, ThreadReadState> {
  const rows = connection
    .prepare(
      "SELECT thread_id, read_through, marked_unread FROM thread_read_position_projection WHERE mode = ?",
    )
    .all(mode) as ReadonlyArray<ReadPositionRow & { readonly thread_id: string }>;
  return new Map(
    rows.map((row) => [
      row.thread_id,
      { readThrough: row.read_through, markedUnread: row.marked_unread === 1 },
    ]),
  );
}
