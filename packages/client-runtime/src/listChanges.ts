import { MAX_FOLDERLESS_NAVIGATION_THREADS } from "@octant/contracts/folderless-threads";
import type { ListChanges, ListChangesKeys } from "@octant/contracts/list-changes";
import { MAX_THREAD_LIST_ROWS } from "@octant/contracts/thread-list";

type Row = { readonly id: string } | { readonly threadId: string; readonly mode?: string };

export interface ListValue {
  readonly threads?: ReadonlyArray<{ readonly id: string }>;
  readonly runtime?: ReadonlyArray<{ readonly threadId: string }>;
  readonly activity?: ReadonlyArray<{ readonly threadId: string }>;
  readonly rows?: ReadonlyArray<{ readonly mode: string; readonly threadId: string }>;
  readonly shelf?: string;
}

export interface ListBaseline<T> {
  readonly cursor: string;
  readonly value: T;
}

function keyOf(row: Row): string {
  if ("id" in row) return row.id;
  return row.mode === undefined ? row.threadId : `${row.mode}:${row.threadId}`;
}

function indexRows(rows: ReadonlyArray<Row>): Map<string, Row> {
  const index = new Map<string, Row>();
  for (const row of rows) index.set(keyOf(row), row);
  if (index.size !== rows.length) throw new Error("Duplicate list row.");
  return index;
}

function applyRows(
  previous: ReadonlyArray<Row>,
  changed: ReadonlyArray<Row>,
  removed: ReadonlyArray<string> = [],
  order?: ReadonlyArray<string>,
): ReadonlyArray<Row> {
  if (changed.length === 0 && removed.length === 0 && order === undefined) return previous;
  const rows = indexRows(previous);
  const updates = indexRows(changed);
  for (const key of removed) {
    if (!rows.delete(key) || updates.has(key)) throw new Error("Invalid list removal.");
  }
  for (const [key, row] of updates) rows.set(key, row);
  if (order === undefined) return [...rows.values()];
  if (order.length !== rows.size) throw new Error("Incomplete list order.");
  return order.map((key) => {
    const row = rows.get(key);
    if (row === undefined) throw new Error("Unknown or repeated list key.");
    rows.delete(key);
    return row;
  });
}

/**
 * Apply a schema-decoded answer atomically. Every non-table field comes from
 * this answer, including the absence of optional metadata. Reuse unchanged
 * decoded rows instead of decoding the entire assembled list a second time.
 */
export function applyListChanges<T extends ListValue>(
  baseline: ListBaseline<T> | undefined,
  answer: ListChanges<T>,
): T {
  const { value } = answer;
  if (value.rows !== undefined && value.shelf !== "current") {
    throw new Error("Only current lists can receive changes.");
  }
  const tables = ["threads", "runtime", "activity", "rows"] as const;
  if (answer.kind === "full") {
    for (const table of tables) {
      const rows = value[table];
      if (rows !== undefined) indexRows(rows);
    }
    return value;
  }
  if (baseline === undefined || baseline.cursor !== answer.base) {
    throw new Error("List changes do not match the baseline.");
  }
  const merged: Partial<Record<keyof ListChangesKeys, ReadonlyArray<Row>>> = {};
  for (const table of tables) {
    const before = baseline.value[table];
    const changed = value[table];
    const removed = answer.removed[table];
    const order = answer.order[table];
    if (
      before === undefined &&
      changed === undefined &&
      removed === undefined &&
      order === undefined
    )
      continue;
    if (before === undefined || changed === undefined) throw new Error("Unexpected list table.");
    merged[table] = applyRows(before, changed, removed, order);
  }
  // Individual pages and patches are bounded by their schema. Their union
  // must still respect the same bounds, even if both parts were valid alone.
  if (
    (merged.rows?.length ?? 0) > MAX_THREAD_LIST_ROWS ||
    (merged.runtime === undefined &&
      (merged.threads?.length ?? 0) > MAX_FOLDERLESS_NAVIGATION_THREADS)
  ) {
    throw new Error("List changes exceed the page limit.");
  }
  return { ...value, ...merged };
}
