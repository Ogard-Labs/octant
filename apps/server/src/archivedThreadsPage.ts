import { MAX_ARCHIVED_THREADS_PAGE } from "@octant/contracts";

/** The page an archive read gives when the client names no limit. */
export const DEFAULT_ARCHIVED_THREADS_PAGE = 50;

/** Where an archive read resumes: the oldest thread of the page before it. */
export interface ArchivedThreadsPosition {
  readonly updatedAt: string;
  readonly id: string;
}

export function encodeArchivedThreadsCursor(position: ArchivedThreadsPosition): string {
  return `${position.updatedAt}|${position.id}`;
}

export function decodeArchivedThreadsCursor(cursor: string): ArchivedThreadsPosition | undefined {
  const separator = cursor.lastIndexOf("|");
  if (separator <= 0 || separator === cursor.length - 1) return undefined;
  return { updatedAt: cursor.slice(0, separator), id: cursor.slice(separator + 1) };
}

/** Whether a client's limit is one the archive read answers. */
export function isArchivedThreadsLimit(limit: number): boolean {
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_ARCHIVED_THREADS_PAGE;
}

/**
 * Cuts a page one row past its limit into the rows and the cursor of the next
 * page, so a last page that fills the limit exactly carries no cursor.
 */
export function pageOfArchivedThreads<
  T extends { readonly id: unknown; readonly updatedAt: string },
>(
  rows: ReadonlyArray<T>,
  limit: number,
): { readonly threads: ReadonlyArray<T>; readonly nextCursor?: string } {
  const threads = rows.slice(0, limit);
  const last = threads.at(-1);
  if (rows.length <= limit || last === undefined) return { threads };
  return {
    threads,
    nextCursor: encodeArchivedThreadsCursor({ updatedAt: last.updatedAt, id: String(last.id) }),
  };
}
