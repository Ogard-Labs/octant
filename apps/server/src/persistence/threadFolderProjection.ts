import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  AggregateId as AggregateIdSchema,
  AggregateVersion as AggregateVersionSchema,
  type AggregateId,
  type AggregateVersion,
  type EventEnvelope,
  type ThreadRoute,
} from "@octant/contracts";
import {
  decodeThreadFolderStateReplaced,
  ThreadFolderStateReplaced,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { defaultThreadFolderState } from "@octant/domain/thread-folder-policy";
import { Schema } from "effect";
import type { EventRegistry } from "./eventRegistry";
import type { Projection } from "./projection";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";

const THREAD_FOLDER_SCHEMA_VERSION = 1;
const decodeAggregateId = Schema.decodeUnknownSync(AggregateIdSchema);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersionSchema);

export const THREAD_FOLDER_AGGREGATE_TYPE = "thread-folders";
export const THREAD_FOLDER_STATE_REPLACED_EVENT = "thread-folders.state-replaced";

const MODE_AGGREGATE_IDS: Readonly<Record<ThreadRoute, AggregateId>> = {
  [THREAD_ROUTE.text]: decodeAggregateId("00000000-0000-4000-8000-0000000000c1"),
  [THREAD_ROUTE.folder]: decodeAggregateId("00000000-0000-4000-8000-0000000000c2"),
  [THREAD_ROUTE.checkout]: decodeAggregateId("00000000-0000-4000-8000-0000000000c3"),
};

export function threadFolderAggregateId(mode: ThreadRoute): AggregateId {
  return MODE_AGGREGATE_IDS[mode];
}

export function registerThreadFolderEvents(events: EventRegistry): void {
  events.register(THREAD_FOLDER_STATE_REPLACED_EVENT, 1, ThreadFolderStateReplaced);
}

interface ThreadFolderRow {
  readonly mode: string;
  readonly schema_version: number;
  readonly state_json: string;
  readonly aggregate_version: number;
}

export class ThreadFolderProjection implements Projection {
  readonly name = "thread-folders";
  readonly dependencies: ReadonlyArray<string> = [];
  #upsertByConnection = new WeakMap<SqliteConnection, SqliteStatement>();

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM thread_folder_projection;");
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventName !== THREAD_FOLDER_STATE_REPLACED_EVENT) return;
    const payload = decodeThreadFolderStateReplaced(event.payload);
    if (
      event.aggregateType !== THREAD_FOLDER_AGGREGATE_TYPE ||
      String(event.aggregateId) !== String(threadFolderAggregateId(payload.mode))
    ) {
      throw new Error("Thread folder event envelope does not match its mode aggregate.");
    }
    this.#upsert(connection).run(
      payload.mode,
      THREAD_FOLDER_SCHEMA_VERSION,
      JSON.stringify(payload),
      event.aggregateVersion,
    );
  }

  #upsert(connection: SqliteConnection): SqliteStatement {
    let statement = this.#upsertByConnection.get(connection);
    if (statement === undefined) {
      statement = connection.prepare(`
        INSERT INTO thread_folder_projection (
          mode, schema_version, state_json, aggregate_version
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT (mode) DO UPDATE SET
          schema_version = excluded.schema_version,
          state_json = excluded.state_json,
          aggregate_version = excluded.aggregate_version
        WHERE excluded.aggregate_version > thread_folder_projection.aggregate_version
      `);
      this.#upsertByConnection.set(connection, statement);
    }
    return statement;
  }
}

export function readThreadFolderState(
  connection: SqliteConnection,
  mode: ThreadRoute,
): ThreadFolderState {
  const row = connection
    .prepare(
      `
        SELECT mode, schema_version, state_json, aggregate_version
        FROM thread_folder_projection
        WHERE mode = ?
      `,
    )
    .get(mode) as ThreadFolderRow | undefined;
  if (row === undefined) {
    return defaultThreadFolderState(mode);
  }
  const payload = decodeThreadFolderStateReplaced(JSON.parse(row.state_json));
  return {
    mode: payload.mode,
    folders: payload.folders,
    memberships: payload.memberships,
    version: decodeAggregateVersion(row.aggregate_version) as AggregateVersion,
  };
}
