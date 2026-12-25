import type { MobileInboxRow } from "@octant/client-runtime";
import { createContext, useMemo, useRef } from "react";

/**
 * The threads this phone lists, on the computer it is showing and on the
 * person's others, for words that name one: a reply's link to a thread, and
 * the thread a message came from.
 */
export interface ThreadLinks {
  /** The thread's name, or nothing for one this phone does not list. */
  readonly titleOf: (threadId: string) => string | undefined;
  readonly open: (threadId: string) => void;
}

/** Outside a thread nothing is listed, so a thread's link reads as its words. */
export const ThreadLinksContext = createContext<ThreadLinks>({
  titleOf: () => undefined,
  open: () => undefined,
});

/**
 * Stays the same until a listed thread comes, goes or is renamed: the rows are
 * rebuilt on every live update, and a transcript must not be drawn again for it.
 */
export function useThreadLinks(
  rows: ReadonlyArray<MobileInboxRow>,
  hostId: string | undefined,
  onOpen: (row: MobileInboxRow) => void,
): ThreadLinks {
  // In an order activity does not change, with the shown computer's own last:
  // a thread two computers list is this one's. (Hermes has no `toSorted`.)
  const listed = useMemo(() => {
    const rank = (row: MobileInboxRow) =>
      `${row.hostId === hostId ? 1 : 0} ${row.threadId} ${row.hostId}`;
    return [...rows].sort((left, right) => (rank(left) < rank(right) ? -1 : 1));
  }, [rows, hostId]);
  const latest = useRef({ listed, onOpen });
  latest.current = { listed, onOpen };
  const names = JSON.stringify(listed.map((row) => [row.threadId, row.title]));
  return useMemo(() => {
    const titles = new Map(JSON.parse(names) as ReadonlyArray<readonly [string, string]>);
    return {
      titleOf: (threadId) => titles.get(threadId),
      open: (threadId) => {
        const row = latest.current.listed.filter((entry) => entry.threadId === threadId).at(-1);
        if (row !== undefined) latest.current.onOpen(row);
      },
    };
  }, [names]);
}
