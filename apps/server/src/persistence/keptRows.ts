import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { threadRouteForStream } from "./threadIdentity";
import {
  decodeCheckoutThreadActivity,
  type Thread,
  type ThreadWithCheckout,
  type CheckoutThreadActivity,
  type EventEnvelope,
  type Project,
} from "@octant/contracts";
import type { SqliteConnection } from "./sqlitePort";

/**
 * How many characters of stored row JSON, per kind of row, one store keeps
 * decoded between reads. Decoding the checkout thread rows was about half of a
 * 100 ms Code list read at 6,000 threads (Effect Schema plus the row checks),
 * and every list read decoded every row again although almost none had
 * changed. A checkout thread row measured about 1 KB of JSON, so this keeps about
 * 4,000 threads in total, or roughly 4 MB of text plus its decoded copy.
 * Past it the least recently read rows are decoded afresh on their next read,
 * as the kept operation histories are past their frame bound.
 */
const MAX_KEPT_ROW_CHARACTERS = 4_000_000;

interface KeptRow<V> {
  /** The row's schema version, aggregate version and checked columns, as one stamp. */
  readonly stamp: string;
  /** The stored JSON the value was decoded from. */
  readonly text: string;
  readonly value: V;
}

/**
 * Decoded projection rows of one kind, keyed by id, least recently read first.
 *
 * A kept value is answered only while the row read now has the same schema
 * version, the same aggregate version, the same checked columns and the very
 * same stored JSON it was decoded from. Decoding is a pure function of those, so a read never returns
 * a value older than the row it just read, even for a row rewritten at an
 * unchanged version (text thread rows are upserted on `>=`). Commits, purges
 * and rebuilds also drop rows, so what is kept does not outlive its row.
 */
export class KeptRows<V> {
  readonly #rows = new Map<string, KeptRow<V>>();
  #characters = 0;
  #decodes = 0;

  /** The row's decoded value: the kept one when the row is unchanged, else `decode()`. */
  decode(
    id: string,
    row: {
      readonly schemaVersion: number;
      readonly aggregateVersion: number;
      /** The row's other columns the decoder checks against its JSON. */
      readonly columns: ReadonlyArray<string | number | null>;
      readonly text: string;
    },
    decode: () => V,
  ): V {
    const stamp = JSON.stringify([row.schemaVersion, row.aggregateVersion, ...row.columns]);
    const kept = this.#rows.get(id);
    if (kept !== undefined && kept.stamp === stamp && kept.text === row.text) {
      this.#rows.delete(id);
      this.#rows.set(id, kept);
      return kept.value;
    }
    this.forget(id);
    this.#decodes += 1;
    const value = decode();
    this.#rows.set(id, { stamp, text: row.text, value });
    this.#characters += row.text.length;
    for (const oldestId of this.#rows.keys()) {
      if (this.#characters <= MAX_KEPT_ROW_CHARACTERS || oldestId === id) break;
      this.forget(oldestId);
    }
    return value;
  }

  forget(id: string): void {
    const kept = this.#rows.get(id);
    if (kept === undefined) return;
    this.#rows.delete(id);
    this.#characters -= kept.text.length;
  }

  clear(): void {
    this.#rows.clear();
    this.#characters = 0;
  }

  protected holdsAll(ids: ReadonlyArray<{ readonly id: string }>): boolean {
    return (
      this.#characters <= MAX_KEPT_ROW_CHARACTERS &&
      ids.length <= this.#rows.size &&
      ids.every(({ id }) => this.#rows.has(id))
    );
  }

  // `size` and `decodes` exist for the tests: they are how a test proves that a
  // second list read decodes only the rows that changed, and that a commit, a
  // purge or a rebuild leaves nothing kept that could outlive its row.
  get size(): number {
    return this.#rows.size;
  }

  get decodes(): number {
    return this.#decodes;
  }
}

class KeptThreads extends KeptRows<Thread> {
  readonly #lists = new Map<
    "navigation" | "coordinator",
    { readonly dataVersion: number; readonly threads: ReadonlyArray<ThreadWithCheckout> }
  >();

  /** Only the host service observes commits. Direct projection reads always read SQLite. */
  list(
    scope: "navigation" | "coordinator",
    connection: SqliteConnection,
    read: () => ReadonlyArray<ThreadWithCheckout>,
  ): ReadonlyArray<ThreadWithCheckout> {
    // data_version covers other connections. Local commits, purges and
    // rebuilds call forget or clear, as does any replacement or eviction.
    const dataVersion = connection.pragma("data_version", { simple: true });
    if (typeof dataVersion !== "number") return read();
    const kept = this.#lists.get(scope);
    if (kept?.dataVersion === dataVersion) return kept.threads;
    this.#lists.delete(scope);
    const threads = read();
    // Never extend the row budget or retain a joined usage-resume record.
    if (this.holdsAll(threads) && threads.every((thread) => thread.usageResume === undefined)) {
      this.#lists.set(scope, { dataVersion, threads });
    }
    return threads;
  }

  plannerChanged(): void {
    this.#lists.delete("coordinator");
  }

  override forget(id: string): void {
    // A newly created thread has no previous row but changes the list too.
    this.#lists.clear();
    super.forget(id);
  }

  override clear(): void {
    this.#lists.clear();
    super.clear();
  }
}

// Only the exact immutable activity row vouches for its intervening frames.
// Nothing about the stream is exposed in the wire projection.
const textSince = new WeakMap<CheckoutThreadActivity, number>();

export function activityOnlyAddedTextSince(row: CheckoutThreadActivity, sequence: number): boolean {
  return sequence <= row.lastSequence && (textSince.get(row) ?? row.lastSequence) <= sequence;
}

/** Track the latest streamed text per existing row until the next navigation read.
 * A first operation, any other kind of frame or a missing publication means
 * reading the projection again. Direct projection reads always use SQLite. */
class KeptCheckoutActivity {
  #snapshot:
    | {
        readonly dataVersion: number;
        readonly index: Map<string, number>;
        readonly changes: Map<
          number,
          { readonly lastSequence: number; readonly lastTurnAt: string }
        >;
        readonly rows: CheckoutThreadActivity[];
      }
    | undefined;

  clear(): void {
    this.#snapshot = undefined;
  }

  committed(event: EventEnvelope): void {
    const snapshot = this.#snapshot;
    if (snapshot === undefined || event.aggregateType !== THREAD_PROTOCOL.checkoutOperation) return;
    // The projection already validated the frame before commit. Only text
    // always moves both columns and can carry neither a child nor a forge write.
    const frame = event.payload;
    if (
      event.eventName === "thread.checkout.operation-event-recorded@1" &&
      typeof frame === "object" &&
      frame !== null &&
      "threadId" in frame &&
      typeof frame.threadId === "string" &&
      "occurredAt" in frame &&
      typeof frame.occurredAt === "string" &&
      "event" in frame &&
      typeof frame.event === "object" &&
      frame.event !== null &&
      "kind" in frame.event &&
      frame.event.kind === "provider-content"
    ) {
      const index = snapshot.index.get(frame.threadId);
      if (index !== undefined) {
        snapshot.changes.set(index, {
          lastSequence: event.globalSequence,
          lastTurnAt: frame.occurredAt,
        });
        return;
      }
    }
    this.clear();
  }

  navigation(
    connection: SqliteConnection,
    read: () => ReadonlyArray<CheckoutThreadActivity>,
  ): ReadonlyArray<CheckoutThreadActivity> {
    const dataVersion = connection.pragma("data_version", { simple: true });
    const snapshot = this.#snapshot;
    if (snapshot === undefined || dataVersion !== snapshot.dataVersion) {
      this.clear();
      const rows = read();
      if (typeof dataVersion === "number" && rows.length <= 4096) {
        this.#snapshot = {
          dataVersion,
          rows: rows.slice(),
          index: new Map(rows.map((row, index) => [row.threadId, index])),
          changes: new Map(),
        };
      }
      return rows;
    }
    if (snapshot.changes.size > 0) {
      const rows = snapshot.rows;
      for (const [index, change] of snapshot.changes) {
        const prior = rows[index];
        if (!prior || change.lastSequence <= prior.lastSequence) {
          this.clear();
          return read();
        }
        const next = Object.freeze(
          decodeCheckoutThreadActivity({ threadId: prior.threadId, ...change }),
        );
        textSince.set(next, textSince.get(prior) ?? prior.lastSequence);
        rows[index] = next;
      }
      snapshot.changes.clear();
    }
    // Only immutable rows are shared with callers. Prior answers must stay put.
    return snapshot.rows.slice();
  }
}

export interface StoreKeptRows {
  readonly threads: KeptThreads;
  checkoutActivity: ReadonlyArray<CheckoutThreadActivity>;
  readonly navigationActivity: KeptCheckoutActivity;
  readonly projects: KeptRows<Project>;
}

const keptByConnection = new WeakMap<SqliteConnection, StoreKeptRows>();

/** The decoded rows kept for one store, shared by every reader on its connection. */
export function keptRowsOf(connection: SqliteConnection): StoreKeptRows {
  let kept = keptByConnection.get(connection);
  if (kept === undefined) {
    kept = {
      threads: new KeptThreads(),
      checkoutActivity: [],
      navigationActivity: new KeptCheckoutActivity(),
      projects: new KeptRows<Project>(),
    };
    keptByConnection.set(connection, kept);
  }
  return kept;
}

/** Drops the kept row of an aggregate a committed append touched. */
export function forgetKeptAggregate(connection: SqliteConnection, aggregate: EventEnvelope): void {
  const kept = keptByConnection.get(connection);
  if (kept === undefined) return;
  kept.navigationActivity.committed(aggregate);
  const id = String(aggregate.aggregateId);
  if (threadRouteForStream(aggregate.aggregateType) !== undefined) {
    // Schedules, settlements and cancellations also journal on the thread.
    kept.threads.forget(id);
  } else if (aggregate.aggregateType === "code-planner") kept.threads.plannerChanged();
  else if (aggregate.aggregateType === "project") kept.projects.forget(id);
}

/** Drops every kept row of a store, after a purge or a rebuild rewrote its projections. */
export function forgetKeptRows(connection: SqliteConnection): void {
  const kept = keptByConnection.get(connection);
  if (kept === undefined) return;
  kept.threads.clear();
  kept.checkoutActivity = [];
  kept.navigationActivity.clear();
  kept.projects.clear();
}
