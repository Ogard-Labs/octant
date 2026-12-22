import type { ChatThread, CodeThread, CodeThreadActivity, Project } from "@octant/contracts";
import type { SqliteConnection } from "./sqlitePort";

/**
 * How many characters of stored row JSON, per kind of row, one store keeps
 * decoded between reads. Decoding the Code thread rows was about half of a
 * 100 ms Code list read at 6,000 threads (Effect Schema plus the row checks),
 * and every list read decoded every row again although almost none had
 * changed. A Code thread row measured about 1 KB of JSON, so this keeps about
 * 4,000 threads of each kind, or roughly 4 MB of text plus its decoded copy.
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
 * unchanged version (Chat thread rows are upserted on `>=`). Commits, purges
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

class KeptCodeThreads extends KeptRows<CodeThread> {
  #navigation:
    | { readonly dataVersion: number; readonly threads: ReadonlyArray<CodeThread> }
    | undefined;

  /** Only the host service observes commits. Direct projection reads always read SQLite. */
  navigation(
    connection: SqliteConnection,
    read: () => ReadonlyArray<CodeThread>,
  ): ReadonlyArray<CodeThread> {
    // data_version covers other connections. Local commits, purges and
    // rebuilds call forget or clear, as does any replacement or eviction.
    const dataVersion = connection.pragma("data_version", { simple: true });
    if (typeof dataVersion !== "number") return read();
    if (this.#navigation?.dataVersion === dataVersion) return this.#navigation.threads;
    this.#navigation = undefined;
    const threads = read();
    // Never extend the row budget or retain a joined usage-resume record.
    if (this.holdsAll(threads) && threads.every((thread) => thread.usageResume === undefined)) {
      this.#navigation = { dataVersion, threads };
    }
    return threads;
  }

  override forget(id: string): void {
    // A newly created thread has no previous row but changes the list too.
    this.#navigation = undefined;
    super.forget(id);
  }

  override clear(): void {
    this.#navigation = undefined;
    super.clear();
  }
}

export interface StoreKeptRows {
  readonly codeThreads: KeptCodeThreads;
  codeActivity: ReadonlyArray<CodeThreadActivity>;
  readonly chatThreads: KeptRows<ChatThread>;
  readonly projects: KeptRows<Project>;
}

const keptByConnection = new WeakMap<SqliteConnection, StoreKeptRows>();

/** The decoded rows kept for one store, shared by every reader on its connection. */
export function keptRowsOf(connection: SqliteConnection): StoreKeptRows {
  let kept = keptByConnection.get(connection);
  if (kept === undefined) {
    kept = {
      codeThreads: new KeptCodeThreads(),
      codeActivity: [],
      chatThreads: new KeptRows<ChatThread>(),
      projects: new KeptRows<Project>(),
    };
    keptByConnection.set(connection, kept);
  }
  return kept;
}

/** Drops the kept row of an aggregate a committed append touched. */
export function forgetKeptAggregate(
  connection: SqliteConnection,
  aggregate: { readonly aggregateType: string; readonly aggregateId: string },
): void {
  const kept = keptByConnection.get(connection);
  if (kept === undefined) return;
  const id = String(aggregate.aggregateId);
  if (aggregate.aggregateType === "code-thread") {
    // Schedules, settlements and cancellations also journal on the thread.
    kept.codeThreads.forget(id);
  } else if (aggregate.aggregateType === "chat-thread") kept.chatThreads.forget(id);
  else if (aggregate.aggregateType === "project") kept.projects.forget(id);
}

/** Drops every kept row of a store, after a purge or a rebuild rewrote its projections. */
export function forgetKeptRows(connection: SqliteConnection): void {
  const kept = keptByConnection.get(connection);
  if (kept === undefined) return;
  kept.codeThreads.clear();
  kept.codeActivity = [];
  kept.chatThreads.clear();
  kept.projects.clear();
}
