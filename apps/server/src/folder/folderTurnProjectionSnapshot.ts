import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type { CommittedAppend } from "@octant/contracts";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { FolderTurnProjection } from "./folderTurnProjection";

/**
 * The folder turn projection lives in memory and was rebuilt from every Work
 * turn event at each start; with 6,000 threads that replay grows without
 * bound. The snapshot keeps the projection's state at a journal sequence, so
 * a start restores it and replays only the rows after it.
 *
 * The journal stays authoritative and the snapshot is disposable: a row
 * written by another build or schema, one above the journal head, or one
 * whose state does not decode reads as "no snapshot", which means a full
 * rebuild, exactly as before the snapshot existed.
 */

/** The version of the state's own encoding; a different one reads as no snapshot. */
export const FOLDER_TURN_SNAPSHOT_SCHEMA_VERSION = 1;

/** How many Work rows may pass between writes, bounding what a crash replays. */
export const FOLDER_TURN_SNAPSHOT_EVENT_INTERVAL = 500;

/**
 * Wait after start before the first write, so serializing every turn does not
 * share the event loop with the first windows' reads.
 */
export const FOLDER_TURN_SNAPSHOT_START_DELAY_MS = 5_000;

/** The aggregate types the projection is built from; the migration's triggers name the same. */
export const FOLDER_TURN_SNAPSHOT_AGGREGATE_TYPES: ReadonlySet<string> = new Set([
  THREAD_PROTOCOL.folderTurn,
  "thread-message-steering",
  "agent-result-steering",
  "helper-question-steering",
]);

export interface FolderTurnSnapshot {
  readonly throughSequence: number;
  readonly state: unknown;
}

/** The snapshot a start may use, or undefined when it must rebuild from the journal. */
export function readFolderTurnSnapshot(
  connection: SqliteConnection,
  fingerprint: string | undefined,
  headSequence: number,
): FolderTurnSnapshot | undefined {
  if (fingerprint === undefined) return undefined;
  try {
    const row = connection
      .prepare(
        "SELECT fingerprint, through_sequence, schema_version, state_json FROM folder_turn_projection_snapshot WHERE fingerprint = ?",
      )
      .get(fingerprint) as
      | {
          readonly fingerprint: unknown;
          readonly through_sequence: unknown;
          readonly schema_version: unknown;
          readonly state_json: unknown;
        }
      | undefined;
    if (row === undefined || row.fingerprint !== fingerprint) return undefined;
    if (row.schema_version !== FOLDER_TURN_SNAPSHOT_SCHEMA_VERSION) return undefined;
    const through = row.through_sequence;
    if (typeof through !== "number" || !Number.isSafeInteger(through)) return undefined;
    if (through < 0 || through > headSequence) return undefined;
    if (typeof row.state_json !== "string") return undefined;
    return { throughSequence: through, state: JSON.parse(row.state_json) as unknown };
  } catch {
    return undefined;
  }
}

/** Replaces the snapshot with the projection's state as of `throughSequence`. */
export function writeFolderTurnSnapshot(
  connection: SqliteConnection,
  input: {
    readonly fingerprint: string;
    readonly throughSequence: number;
    readonly projection: FolderTurnProjection;
    readonly writtenAt: string;
  },
): void {
  const stateJson = JSON.stringify(input.projection.snapshotState());
  connection
    .prepare(`
      INSERT INTO folder_turn_projection_snapshot
        (singleton, fingerprint, through_sequence, schema_version, state_json, written_at)
      VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT (singleton) DO UPDATE SET
        fingerprint = excluded.fingerprint,
        through_sequence = excluded.through_sequence,
        schema_version = excluded.schema_version,
        state_json = excluded.state_json,
        written_at = excluded.written_at
    `)
    .run(
      input.fingerprint,
      input.throughSequence,
      FOLDER_TURN_SNAPSHOT_SCHEMA_VERSION,
      stateJson,
      input.writtenAt,
    );
}

export function clearFolderTurnSnapshot(connection: SqliteConnection): void {
  connection.prepare("DELETE FROM folder_turn_projection_snapshot").run();
}

/** How many journal rows the projection is built from, through the (type, sequence) index. */
function countFolderTurnRows(connection: SqliteConnection): number {
  const types = [...FOLDER_TURN_SNAPSHOT_AGGREGATE_TYPES];
  const row = connection
    .prepare(
      `SELECT count(*) AS value FROM event_journal WHERE stream IN (${types.map(() => "?").join(", ")})`,
    )
    .get(...types) as { readonly value: number };
  return row.value;
}

export interface FolderTurnSnapshotKeeper {
  /** Writes a last snapshot if anything changed since the previous one, then stops. */
  readonly close: () => void;
}

/**
 * Saves the folder turn projection after start, every few hundred Work rows,
 * and at a clean stop. Writes run on a timer, never inside a request or an
 * append: every place that journals a Work row applies it to the projection
 * in the same synchronous step, so by the time a timer runs, memory holds
 * every row through the journal head. A failed write is logged without its
 * content and left for the next one.
 *
 * Memory can fall behind the journal in two ways, and then this run writes no
 * more snapshots: a live event failed to apply after its append, or rows the
 * projection was built from were deleted (a thread purge keeps the purged
 * turns in memory until the next start, and they must not be saved again).
 */
export function keepFolderTurnSnapshots(input: {
  readonly connection: SqliteConnection;
  readonly journal: {
    readonly headSequence: () => number;
    readonly subscribeCommitted: (listener: (append: CommittedAppend) => void) => () => void;
  };
  readonly projection: FolderTurnProjection;
  readonly fingerprint: string | undefined;
  readonly clock: () => string;
  readonly startDelayMs?: number;
  readonly eventInterval?: number;
  readonly schedule?: (write: () => void, delayMs: number) => () => void;
  readonly onWriteFailed?: () => void;
}): FolderTurnSnapshotKeeper {
  const fingerprint = input.fingerprint;
  if (fingerprint === undefined) return { close: () => undefined };
  const schedule =
    input.schedule ??
    ((write: () => void, delayMs: number) => {
      const timer = setTimeout(write, delayMs);
      timer.unref?.();
      return () => clearTimeout(timer);
    });
  const eventInterval = input.eventInterval ?? FOLDER_TURN_SNAPSHOT_EVENT_INTERVAL;
  const onWriteFailed =
    input.onWriteFailed ??
    (() =>
      console.warn(
        "[folder turns] The folder turn snapshot was not saved; the next start rebuilds.",
      ));

  let expectedRows: number;
  try {
    expectedRows = countFolderTurnRows(input.connection);
  } catch {
    onWriteFailed();
    return { close: () => undefined };
  }
  let stopped = false;
  let unsaved = true;
  let rowsSinceWrite = 0;
  let cancelPending: (() => void) | undefined;

  const write = () => {
    cancelPending = undefined;
    if (stopped) return;
    try {
      if (input.projection.diverged || countFolderTurnRows(input.connection) !== expectedRows) {
        stopped = true;
        clearFolderTurnSnapshot(input.connection);
        return;
      }
      writeFolderTurnSnapshot(input.connection, {
        fingerprint,
        throughSequence: input.journal.headSequence(),
        projection: input.projection,
        writtenAt: input.clock(),
      });
      unsaved = false;
      rowsSinceWrite = 0;
    } catch {
      onWriteFailed();
    }
  };
  const scheduleWrite = (delayMs: number) => {
    if (cancelPending !== undefined || stopped) return;
    cancelPending = schedule(write, delayMs);
  };

  const unsubscribe = input.journal.subscribeCommitted((append) => {
    let rows = 0;
    for (const event of append.events) {
      if (FOLDER_TURN_SNAPSHOT_AGGREGATE_TYPES.has(event.aggregateType)) rows += 1;
    }
    if (rows === 0) return;
    expectedRows += rows;
    rowsSinceWrite += rows;
    unsaved = true;
    // The append's own projection update follows it synchronously; the timer
    // runs after it.
    if (rowsSinceWrite >= eventInterval) scheduleWrite(0);
  });
  scheduleWrite(input.startDelayMs ?? FOLDER_TURN_SNAPSHOT_START_DELAY_MS);

  return {
    close: () => {
      unsubscribe();
      cancelPending?.();
      cancelPending = undefined;
      if (unsaved) write();
      stopped = true;
    },
  };
}
