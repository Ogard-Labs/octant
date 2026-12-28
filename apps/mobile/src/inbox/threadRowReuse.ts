import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow } from "@octant/client-runtime";

/** Keep the same read-only rules for the current, settled and archived lists. */
export function visibleThreadRows(
  rows: ReadonlyArray<MobileInboxRow>,
  knownToolsOff: (hostId: string, threadId: string) => boolean,
  actsAsHostPerson: (hostId: string) => boolean,
): ReadonlyArray<MobileInboxRow> {
  const visible: MobileInboxRow[] = [];
  for (const row of rows) {
    if (
      row.mode !== THREAD_ROUTE.text ||
      (!row.toolsOff && !knownToolsOff(row.hostId, row.threadId))
    ) {
      visible.push(row);
    } else if (actsAsHostPerson(row.hostId)) {
      visible.push(row.toolsOff ? row : { ...row, toolsOff: true });
    }
  }
  return visible;
}

/** Rows are plain data, so two with the same fields read the same to every screen. */
function sameRow(left: MobileInboxRow, right: MobileInboxRow): boolean {
  const mine = Object.entries(left);
  const theirs = new Map(Object.entries(right));
  if (mine.length !== theirs.size) return false;
  for (const [key, value] of mine) {
    if (!theirs.has(key)) return false;
    const other = theirs.get(key);
    if (value === other) continue;
    if (typeof value !== "object" || value === null) return false;
    if (JSON.stringify(value) !== JSON.stringify(other)) return false;
  }
  return true;
}

const keyOf = (row: MobileInboxRow) => `${row.hostId}:${row.mode}:${row.threadId}`;

/**
 * The rows just read, with the earlier object kept for each thread that has not
 * changed. A refresh builds new objects for every row, which re-drew every
 * mounted row and rewrote the kept list although nothing had moved. The same
 * array comes back when nothing changed at all.
 */
export function reuseRows(
  earlier: ReadonlyArray<MobileInboxRow>,
  read: ReadonlyArray<MobileInboxRow>,
): ReadonlyArray<MobileInboxRow> {
  const before = new Map(earlier.map((row) => [keyOf(row), row] as const));
  const kept = read.map((row) => {
    const held = before.get(keyOf(row));
    return held !== undefined && sameRow(held, row) ? held : row;
  });
  return kept.length === earlier.length && kept.every((row, index) => row === earlier[index])
    ? earlier
    : kept;
}
