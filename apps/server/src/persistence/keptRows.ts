import type { ChatThread, CodeThread, Project } from "@octant/contracts";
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
    for (const [oldestId, oldest] of this.#rows) {
      if (this.#characters <= MAX_KEPT_ROW_CHARACTERS || oldestId === id) break;
      this.#rows.delete(oldestId);
      this.#characters -= oldest.text.length;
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

export interface StoreKeptRows {
  readonly codeThreads: KeptRows<CodeThread>;
  readonly chatThreads: KeptRows<ChatThread>;
  readonly projects: KeptRows<Project>;
}

const keptByConnection = new WeakMap<SqliteConnection, StoreKeptRows>();

/** The decoded rows kept for one store, shared by every reader on its connection. */
export function keptRowsOf(connection: SqliteConnection): StoreKeptRows {
  let kept = keptByConnection.get(connection);
  if (kept === undefined) {
    kept = {
      codeThreads: new KeptRows<CodeThread>(),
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
  if (aggregate.aggregateType === "code-thread") kept.codeThreads.forget(id);
  else if (aggregate.aggregateType === "chat-thread") kept.chatThreads.forget(id);
  else if (aggregate.aggregateType === "project") kept.projects.forget(id);
}

/** Drops every kept row of a store, after a purge or a rebuild rewrote its projections. */
export function forgetKeptRows(connection: SqliteConnection): void {
  const kept = keptByConnection.get(connection);
  if (kept === undefined) return;
  kept.codeThreads.clear();
  kept.chatThreads.clear();
  kept.projects.clear();
}
