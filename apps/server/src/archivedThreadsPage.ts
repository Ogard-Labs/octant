import { MAX_ARCHIVED_THREADS_PAGE } from "@octant/contracts";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";

/** The page an archive read gives when the client names no limit. */
export const DEFAULT_ARCHIVED_THREADS_PAGE = 50;

export type ThreadPageOrder = "activity" | "updated";

interface ThreadPageTime {
  readonly timestamp: string;
  readonly order: ThreadPageOrder;
}

/**
 * An older host paged by update time. Finish those pages in their original
 * order, or a quiet row already seen above the cut could appear again below
 * it. Chat navigation still pages by update time and keeps its wire format.
 */
const ACTIVITY_PREFIX = "activity:";

export function encodeThreadPageTime(timestamp: string, order: ThreadPageOrder): string {
  return order === "activity" ? ACTIVITY_PREFIX + timestamp : timestamp;
}

export function decodeThreadPageTime(value: string): ThreadPageTime | undefined {
  const activity = value.startsWith(ACTIVITY_PREFIX);
  const timestamp = activity ? value.slice(ACTIVITY_PREFIX.length) : value;
  if (Number.isNaN(Date.parse(timestamp))) return undefined;
  return { timestamp, order: activity ? "activity" : "updated" };
}

/** Where an archive read resumes: the oldest thread of the page before it. */
export interface ArchivedThreadsPosition extends ThreadPageTime {
  readonly id: string;
}

export function decodeArchivedThreadsCursor(cursor: string): ArchivedThreadsPosition | undefined {
  const separator = cursor.lastIndexOf("|");
  if (separator <= 0 || separator === cursor.length - 1) return undefined;
  const time = decodeThreadPageTime(cursor.slice(0, separator));
  return time === undefined ? undefined : { ...time, id: cursor.slice(separator + 1) };
}

/** Whether a client's limit is one the archive read answers. */
export function isArchivedThreadsLimit(limit: number): boolean {
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_ARCHIVED_THREADS_PAGE;
}

interface ThreadRow {
  readonly id: unknown;
  readonly updatedAt: string;
  readonly quietUpdate?: { readonly at: string; readonly activityAt: string } | undefined;
}

function position(row: ThreadRow, order: ThreadPageOrder): ArchivedThreadsPosition {
  return {
    order,
    timestamp: order === "updated" ? row.updatedAt : threadActivityTime(row),
    id: String(row.id),
  };
}

function compare(a: ArchivedThreadsPosition, b: ArchivedThreadsPosition): number {
  if (a.timestamp !== b.timestamp) return a.timestamp > b.timestamp ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The in-memory equivalent of the Chat and Code archive queries. */
export function archivedThreadRows<T extends ThreadRow>(
  rows: ReadonlyArray<T>,
  before: ArchivedThreadsPosition | undefined,
  limit: number,
): ReadonlyArray<T> {
  const order = before?.order ?? "activity";
  return rows
    .filter((row) => before === undefined || compare(position(row, order), before) > 0)
    .sort((a, b) => compare(position(a, order), position(b, order)))
    .slice(0, limit);
}

/**
 * Cuts a page one row past its limit into the rows and the cursor of the next
 * page, so a last page that fills the limit exactly carries no cursor.
 */
export function pageOfArchivedThreads<T extends ThreadRow>(
  rows: ReadonlyArray<T>,
  limit: number,
  order: ThreadPageOrder = "activity",
): { readonly threads: ReadonlyArray<T>; readonly nextCursor?: string } {
  const threads = rows.slice(0, limit);
  const last = threads.at(-1);
  if (rows.length <= limit || last === undefined) return { threads };
  const { timestamp, id } = position(last, order);
  return {
    threads,
    nextCursor: `${encodeThreadPageTime(timestamp, order)}|${id}`,
  };
}
