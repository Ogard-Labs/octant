import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  FolderlessArchivedThreads,
  CheckoutArchivedThreads,
  ThreadQuietUpdate,
  FolderArchivedThreads,
} from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import { useEffect, useMemo, useRef, useState } from "react";

export interface ArchivedThreadEntry {
  readonly mode: ThreadRoute;
  readonly projectId?: string;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt?: string;
  /** A Work task marked Done, whose Restore clears the mark and whose Undo puts it back. */
  readonly workDone?: boolean;
}

export interface ArchiveRow extends ArchivedThreadEntry {
  readonly updatedAt: string;
  readonly quietUpdate?: ThreadQuietUpdate | undefined;
}

/** The archived threads of one mode, a page at a time; `nextCursor` is present while older ones remain. */
interface ArchivePages {
  readonly status: "loading" | "ready" | "unavailable";
  readonly entries: ReadonlyArray<ArchiveRow>;
  readonly nextCursor?: string;
  readonly loadingMore: boolean;
}

const ARCHIVE_PAGE_SIZE = 50;

export interface ArchiveReader<T> {
  archivedThreads(page: {
    readonly before?: string;
    readonly limit: number;
  }): Promise<{ readonly threads: ReadonlyArray<T>; readonly nextCursor?: string | undefined }>;
}

function useArchivePages<T>(
  reader: ArchiveReader<T> | undefined,
  revision: string,
  toEntry: (thread: T) => ArchiveRow,
): { readonly pages: ArchivePages; readonly loadMore: () => void } {
  const [pages, setPages] = useState<ArchivePages>({
    status: "loading",
    entries: [],
    loadingMore: false,
  });
  const toEntryRef = useRef(toEntry);
  toEntryRef.current = toEntry;
  const readMore = useRef<((before: string) => void) | undefined>(undefined);
  const readFrom = useRef<ArchiveReader<T> | undefined>(undefined);
  useEffect(() => {
    if (reader === undefined) {
      setPages({ status: "ready", entries: [], loadingMore: false });
      return;
    }
    let active = true;
    const load = async (before?: string) => {
      let cursor = before;
      const seen = new Set(before === undefined ? [] : [before]);
      try {
        while (active) {
          const page = await reader.archivedThreads({
            limit: ARCHIVE_PAGE_SIZE,
            ...(cursor === undefined ? {} : { before: cursor }),
          });
          if (!active) return;
          // Code checks Project access after paging. An entirely hidden page
          // gives no boundary for the merge, so follow it until one is known.
          if (page.threads.length === 0 && page.nextCursor !== undefined) {
            if (seen.has(page.nextCursor)) throw new Error("Archive cursor repeated.");
            seen.add(page.nextCursor);
            cursor = page.nextCursor;
            continue;
          }
          const entries = page.threads.map(toEntryRef.current);
          setPages((current) => ({
            status: "ready",
            entries: before === undefined ? entries : [...current.entries, ...entries],
            ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
            loadingMore: false,
          }));
          return;
        }
      } catch {
        if (!active) return;
        if (before === undefined)
          setPages({ status: "unavailable", entries: [], loadingMore: false });
        else setPages((current) => ({ ...current, loadingMore: false }));
      }
    };
    readMore.current = (before) => {
      setPages((current) => ({ ...current, loadingMore: true }));
      void load(before);
    };
    if (readFrom.current !== reader) {
      readFrom.current = reader;
      setPages({ status: "loading", entries: [], loadingMore: false });
    }
    void load();
    return () => {
      active = false;
      readMore.current = undefined;
    };
  }, [reader, revision]);
  const loadMore = () => {
    if (pages.nextCursor !== undefined && !pages.loadingMore) readMore.current?.(pages.nextCursor);
  };
  return { pages, loadMore };
}

// Match the phone's host order. Within a mode the host already breaks ties by id.
const MODE_ORDER: Readonly<Record<ThreadRoute, number>> = {
  [THREAD_ROUTE.text]: 0,
  [THREAD_ROUTE.folder]: 1,
  [THREAD_ROUTE.checkout]: 2,
};

function compareArchiveRows(left: ArchiveRow, right: ArchiveRow): number {
  const a = threadActivityTime(left);
  const b = threadActivityTime(right);
  if (a !== b) return a > b ? -1 : 1;
  return MODE_ORDER[left.mode] - MODE_ORDER[right.mode];
}

/**
 * A row beyond the newest page end waits until that mode catches up. Include
 * the mode in the cut so a tie on the next page cannot jump a visible row.
 */
function loadedHorizon(sources: ReadonlyArray<ArchivePages>): ArchiveRow | undefined {
  let horizon: ArchiveRow | undefined;
  for (const source of sources) {
    if (source.nextCursor === undefined) continue;
    const oldest = source.entries.at(-1);
    if (
      oldest !== undefined &&
      (horizon === undefined || compareArchiveRows(oldest, horizon) < 0)
    ) {
      horizon = oldest;
    }
  }
  return horizon;
}

/** The host's archive pages, a kind of thread at a time; navigation lists none of them. */
export interface ArchiveReaders {
  readonly folderlessThreadClient?: ArchiveReader<FolderlessArchivedThreads["threads"][number]>;
  readonly checkoutThreadClient?: ArchiveReader<CheckoutArchivedThreads["threads"][number]>;
  readonly folderArchiveClient?: ArchiveReader<FolderArchivedThreads["threads"][number]>;
}

/**
 * The archived threads of every kind as one list, newest first, for the Archive
 * page and the sidebar. A new `revision` reads the newest page again and keeps
 * the rows it has until the answer.
 */
export function useArchivedThreads(
  readers: ArchiveReaders,
  revision = "",
): {
  /** Every row that has its place: none waits for an older page of another kind. */
  readonly rows: ReadonlyArray<ArchiveRow>;
  /** Until every kind has answered once, another kind's first row may still belong on top. */
  readonly loading: boolean;
  readonly unavailable: boolean;
  readonly older: boolean;
  readonly loadingMore: boolean;
  readonly loadOlder: () => void;
} {
  const textPages = useArchivePages(readers.folderlessThreadClient, revision, (thread) => ({
    mode: THREAD_ROUTE.text,
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
  }));
  const checkoutPages = useArchivePages(readers.checkoutThreadClient, revision, (thread) => ({
    mode: THREAD_ROUTE.checkout,
    threadId: String(thread.id),
    title: thread.title,
    projectId: String(thread.projectId),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
  }));
  const folderPages = useArchivePages(readers.folderArchiveClient, revision, (thread) => ({
    mode: THREAD_ROUTE.folder,
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
    ...(thread.completionConfirmed === true ? { workDone: true } : {}),
  }));
  const sources = [checkoutPages, folderPages, textPages];
  const horizon = loadedHorizon(sources.map(({ pages }) => pages));
  const rows = useMemo(
    () =>
      [...checkoutPages.pages.entries, ...folderPages.pages.entries, ...textPages.pages.entries]
        .filter((row) => horizon === undefined || compareArchiveRows(row, horizon) <= 0)
        .sort(compareArchiveRows),
    [textPages.pages.entries, checkoutPages.pages.entries, horizon, folderPages.pages.entries],
  );
  return {
    rows,
    loading: sources.some(({ pages }) => pages.status === "loading"),
    unavailable: sources.some(({ pages }) => pages.status === "unavailable"),
    older: sources.some(({ pages }) => pages.nextCursor !== undefined),
    loadingMore: sources.some(({ pages }) => pages.loadingMore),
    // Only the kind whose loaded pages end at the horizon holds rows back; a
    // page of another kind would add rows that stay hidden.
    loadOlder: () => {
      for (const { loadMore, pages } of sources) {
        if (pages.nextCursor !== undefined && pages.entries.at(-1) === horizon) loadMore();
      }
    },
  };
}
