import { useEffect, useState } from "react";
import type { ArchiveReader } from "../shell/archivedThreads";

export type ArchivedModeThreadsStatus = "idle" | "loading" | "ready" | "unavailable";

/** Pages the Thread Search overlay reads in one open; older threads stay reachable by transcript search. */
export const ARCHIVED_SEARCH_MAX_PAGES = 5;
const PAGE_SIZE = 100;

/**
 * Archived checkout or folder threads for the Thread Search overlay. Their lists no
 * longer carry archived threads, so the overlay reads the host's archive pages
 * while it is open and reports a pending or refused read as such rather than
 * as an empty group.
 */
export function useArchivedModeThreads<T>(
  reader: ArchiveReader<T> | undefined,
  enabled: boolean,
): { readonly threads: ReadonlyArray<T>; readonly status: ArchivedModeThreadsStatus } {
  const [state, setState] = useState<{
    readonly threads: ReadonlyArray<T>;
    readonly status: ArchivedModeThreadsStatus;
  }>({ threads: [], status: "idle" });
  useEffect(() => {
    if (!enabled || reader === undefined) {
      setState({ threads: [], status: "idle" });
      return;
    }
    let current = true;
    setState({ threads: [], status: "loading" });
    void (async () => {
      try {
        const threads: T[] = [];
        let before: string | undefined;
        for (let page = 0; page < ARCHIVED_SEARCH_MAX_PAGES; page += 1) {
          const answer = await reader.archivedThreads({
            limit: PAGE_SIZE,
            ...(before === undefined ? {} : { before }),
          });
          if (!current) return;
          threads.push(...answer.threads);
          before = answer.nextCursor;
          if (before === undefined) break;
        }
        setState({ threads, status: "ready" });
      } catch {
        if (current) setState({ threads: [], status: "unavailable" });
      }
    })();
    return () => {
      current = false;
    };
  }, [enabled, reader]);
  return state;
}
