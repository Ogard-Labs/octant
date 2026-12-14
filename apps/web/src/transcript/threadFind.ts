import { createContext, useEffect, useState } from "react";

export type ThreadFindMode = "chat" | "work" | "code";

/**
 * What a transcript's Find may ask the host: which turns of this thread hold
 * the words, and to bring one into view. Absent where the host cannot, and
 * Find then counts only the rows this window holds.
 */
export interface ThreadFindHost {
  /**
   * The turns the host's index says hold `query`, as the ids the thread's own
   * hits name, oldest first. `undefined` when the host cannot answer, which
   * includes a host that predates this read.
   */
  readonly turnsMatching: (
    mode: ThreadFindMode,
    threadId: string,
    query: string,
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<string> | undefined>;
  /** Shows the run of turns that ends with `turnId` and opens Find on `query` there. */
  readonly reveal: (mode: ThreadFindMode, threadId: string, turnId: string, query: string) => void;
}

export const ThreadFindContext = createContext<ThreadFindHost | undefined>(undefined);

/** How long a query rests before the host is asked, so typing does not send a read per key. */
const QUERY_REST_MS = 200;

/**
 * The turns of one thread the host reports as holding `query`, kept for as
 * long as the same query and thread are asked. `pending` is true from the
 * query changing until the host answers.
 */
export function useHostTurnMatches(
  host: ThreadFindHost | undefined,
  thread: { readonly mode: ThreadFindMode; readonly threadId: string } | undefined,
  query: string,
  enabled: boolean,
): { readonly turns: ReadonlyArray<string>; readonly pending: boolean } {
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly turns: ReadonlyArray<string>;
  }>();
  const mode = thread?.mode;
  const threadId = thread?.threadId;
  const key =
    host === undefined || mode === undefined || threadId === undefined || !enabled
      ? undefined
      : `${mode}:${threadId}\u0000${query}`;
  useEffect(() => {
    if (key === undefined || host === undefined || mode === undefined || threadId === undefined) {
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      host.turnsMatching(mode, threadId, query, abort.signal).then(
        (turns) => {
          if (!abort.signal.aborted) setAnswer({ key, turns: turns ?? [] });
        },
        () => {
          if (!abort.signal.aborted) setAnswer({ key, turns: [] });
        },
      );
    }, QUERY_REST_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [host, key, mode, query, threadId]);
  if (key === undefined) return { turns: [], pending: false };
  return answer?.key === key
    ? { turns: answer.turns, pending: false }
    : { turns: [], pending: true };
}
