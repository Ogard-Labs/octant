import { randomUUID } from "node:crypto";
import { LIST_CHANGES_HEADER, ListChangesQuery } from "@octant/contracts/list-changes";
import { Schema } from "effect";
import { isImmutableProjection } from "./persistence/immutableProjection";
import type { ClientPrincipal } from "./clientPrincipal";

const isQuery = Schema.is(ListChangesQuery);

export function listChangesQuery(
  params: URLSearchParams,
): ListChangesQuery | undefined | "invalid" {
  const values = params.getAll("changes");
  if (values.length === 0) return undefined;
  const [value] = values;
  return values.length === 1 && isQuery(value) ? value : "invalid";
}

export function advertiseListChanges(response: Response): Response {
  response.headers.set(LIST_CHANGES_HEADER, "1");
  response.headers.append("access-control-expose-headers", LIST_CHANGES_HEADER);
  response.headers.set("cache-control", "no-store");
  return response;
}

type Row = { readonly id: string } | { readonly threadId: string; readonly mode?: string };
const tables = ["threads", "runtime", "activity", "rows"] as const;
type Table = (typeof tables)[number];
type List = Partial<Record<Table, readonly Row[]>>;
type Keys = Partial<Record<Table, string[]>>;
type Snapshot = Partial<Record<Table, Map<string, string>>>;

interface Baseline {
  readonly scope: string;
  readonly expires: number;
  readonly size: number;
  readonly data: Snapshot;
  readonly threads?: { readonly positions: WeakMap<Row, number>; readonly size: number };
}

// Bound both a crowd of small clients and a few large stores. A missing
// baseline only costs a replacement. No projection or journal is pinned.
const MAX_BASELINES = 32;
const MAX_CHARACTERS = 8_000_000;
const MAX_CHANGES = 512;
const LIFETIME_MS = 60_000;

function keyFor(table: Table, row: Row): string {
  if ("id" in row) return row.id;
  return table === "rows" ? `${row.mode}:${row.threadId}` : row.threadId;
}

/** Surviving rows retain their order. New rows are appended unless the host says otherwise. */
function changedOrder(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] | undefined {
  const keys = after.keys();
  for (const id of before.keys()) {
    if (after.has(id) && keys.next().value !== id) return [...after.keys()];
  }
  // The rest are new and the upserts already carry their relative order.
  return undefined;
}

/**
 * One cache per route, local to this host lifetime. The caller always
 * reauthorizes and builds the current visible answer (including live facts)
 * first. Keep the exact wire values, never a mutable view of a projection.
 */
export class ListChanges {
  readonly #baselines = new Map<string, Baseline>();
  readonly #now: () => number;
  #size = 0;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  #forget(cursor: string, baseline: Baseline) {
    this.#baselines.delete(cursor);
    this.#size -= baseline.size;
  }

  answer(
    query: ListChangesQuery | undefined,
    principal: ClientPrincipal,
    value: List,
    modes?: readonly string[],
  ) {
    if (query === undefined) return value;
    const scope = JSON.stringify([principal, modes]);
    const now = this.#now();
    const previous = this.#baselines.get(query);
    const before = previous?.scope === scope && previous.expires > now ? previous.data : undefined;
    const data: Snapshot = {};
    let threads: Baseline["threads"];
    const updates: Array<{ table: Map<string, string>; key: string; text: string }> = [];
    const upserts: List = {};
    const removed: Keys = {};
    const order: Keys = {};
    let size = 0;
    let count = 0;
    let replace = before === undefined;
    for (const table of tables) {
      const rows = value[table];
      const old = before?.[table];
      if (rows === undefined) {
        if (old !== undefined) replace = true;
        continue;
      }
      if (!old) replace = true;
      // A live step often leaves every authorized thread object in place.
      // Only frozen projection rows get a position. A session override or
      // joined resume record still goes through the exact wire comparison.
      const prior = table === "threads" && old ? previous?.threads : undefined;
      if (
        prior &&
        old &&
        old.size === rows.length &&
        rows.every((row, index) => prior.positions.get(row) === index)
      ) {
        data[table] = old;
        upserts[table] = [];
        size += prior.size;
        if (size > MAX_CHARACTERS) return value;
        threads = prior;
        continue;
      }
      // Live rows usually change in place. A cursor is consumed once, so
      // when the keys still match we can pass its table to the next cursor.
      // Defer all writes until the entire answer fits and passes validation.
      if (old && table !== "threads" && old.size === rows.length) {
        const keys = old.keys();
        if (rows.every((row) => keys.next().value === keyFor(table, row))) {
          const changed: Row[] = [];
          for (const row of rows) {
            const key = keyFor(table, row);
            const text = JSON.stringify(row);
            size += key.length + text.length;
            if (size > MAX_CHARACTERS) return value;
            if (old.get(key) === text) continue;
            changed.push(row);
            updates.push({ table: old, key, text });
          }
          count += changed.length;
          upserts[table] = changed;
          data[table] = old;
          continue;
        }
      }
      const positions = table === "threads" ? new WeakMap<Row, number>() : undefined;
      const startSize = size;
      const next = new Map<string, string>();
      const changed: Row[] = [];
      for (const row of rows) {
        const key = keyFor(table, row);
        const previousRow = old?.get(key);
        const encoded =
          prior?.positions.has(row) && previousRow !== undefined
            ? previousRow
            : JSON.stringify(row);
        if (positions && isImmutableProjection(row)) positions.set(row, next.size);
        size += key.length + encoded.length;
        if (size > MAX_CHARACTERS || next.has(key)) return value;
        next.set(key, encoded);
        if (old && previousRow !== encoded) changed.push(row);
      }
      if (positions) threads = { positions, size: size - startSize };
      data[table] = next;
      if (!old) continue;
      upserts[table] = changed;
      const gone = [];
      for (const key of old.keys()) if (!next.has(key)) gone.push(key);
      if (gone.length) removed[table] = gone;
      count += changed.length + gone.length;
      const keys = changedOrder(old, next);
      if (keys) order[table] = keys;
    }

    if (previous?.scope === scope) this.#forget(query, previous);
    for (const { table, key, text } of updates) table.set(key, text);
    for (const [id, entry] of this.#baselines) {
      if (
        entry.expires > now &&
        this.#baselines.size < MAX_BASELINES &&
        this.#size + size <= MAX_CHARACTERS
      )
        break;
      this.#forget(id, entry);
    }
    const cursor = randomUUID();
    this.#baselines.set(cursor, {
      scope,
      expires: now + LIFETIME_MS,
      size,
      data,
      ...(threads && { threads }),
    });
    this.#size += size;
    if (replace || count > MAX_CHANGES) return { kind: "full", cursor, value };
    return { kind: "delta", base: query, cursor, value: { ...value, ...upserts }, removed, order };
  }
}
