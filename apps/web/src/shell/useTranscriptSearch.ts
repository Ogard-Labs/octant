import { MAX_THREAD_SEARCH_PROJECTS } from "@octant/contracts/thread-transcript-search";
import type {
  ThreadSearchClient,
  ThreadSearchRead,
} from "@octant/client-runtime/thread-search-client";
import { useEffect, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import type { ThreadSearchContentHit } from "./threadSearchViewModel";

export type TranscriptSearchStatus = "idle" | "loading" | "ready" | "unavailable";

export interface TranscriptSearchAnswer {
  readonly hits: ReadonlyArray<ThreadSearchContentHit>;
  readonly truncated: boolean;
}

export interface TranscriptSearchOptions {
  /**
   * The host's message search. A new function means a new mode or scope, so
   * the previous one's hits stop painting until it answers. The signal is
   * aborted once a newer query or search replaces this one.
   */
  readonly search: (query: string, signal: AbortSignal) => Promise<TranscriptSearchAnswer>;
  readonly query: string;
  /** False while the search is not shown, so nothing is requested. */
  readonly enabled: boolean;
  /** How long typing must pause before the host is asked. Defaults to 120ms. */
  readonly delayMs?: number;
  /**
   * Shorter text is not sent to the host and answers `idle`. Defaults to one
   * character.
   */
  readonly minLength?: number;
}

export interface TranscriptSearchListing extends TranscriptSearchAnswer {
  readonly status: TranscriptSearchStatus;
}

interface Answered extends TranscriptSearchAnswer {
  readonly query: string;
  readonly search: TranscriptSearchOptions["search"];
  readonly status: "ready" | "unavailable";
}

/**
 * Message-body hits for the Thread Search overlay, in whichever mode it
 * searches.
 *
 * The renderer never greps its own cache: every content row comes from the
 * host's authenticated transcript-search route for that mode, which already
 * applied host and Project listing authority.
 */
export function useTranscriptSearch(options: TranscriptSearchOptions): TranscriptSearchListing {
  const { search } = options;
  const query = options.query.trim();
  const enabled = options.enabled && query.length >= (options.minLength ?? 1);
  const debouncedQuery = useDebouncedValue(query, options.delayMs ?? 120);
  // What the stored hits answer. Until it names the current debounced query
  // and search, prior results must not paint for the new text or mode,
  // including the render after debounce catches up but before the effect runs.
  const [answered, setAnswered] = useState<Answered | undefined>(undefined);

  useEffect(() => {
    if (!enabled || debouncedQuery === "") {
      setAnswered(undefined);
      return;
    }
    let current = true;
    // A request the person has typed past still runs on the host unless it
    // is abandoned; the answer would be dropped here anyway.
    const abandon = new AbortController();
    void (async () => {
      try {
        const result = await search(debouncedQuery, abandon.signal);
        if (!current) return;
        setAnswered({ ...result, query: debouncedQuery, search, status: "ready" });
      } catch {
        if (!current) return;
        setAnswered({
          hits: [],
          truncated: false,
          query: debouncedQuery,
          search,
          status: "unavailable",
        });
      }
    })();
    return () => {
      current = false;
      abandon.abort();
    };
  }, [search, enabled, debouncedQuery]);

  if (!enabled || query === "") return { hits: [], truncated: false, status: "idle" };
  const fresh =
    query === debouncedQuery &&
    answered !== undefined &&
    answered.query === debouncedQuery &&
    answered.search === search;
  if (!fresh) return { hits: [], truncated: false, status: "loading" };
  return { hits: answered.hits, truncated: answered.truncated, status: answered.status };
}

/**
 * The host's search in the modes the sidebar shows, narrowed to its Project
 * scope: absent searches every Project, an empty scope holds nothing to
 * search. The host narrows before its hit cap; a scope larger than it accepts
 * is searched whole and narrowed here, after the cap.
 *
 * Chat and Work share one list, so that list's search asks for both and keeps
 * the host's order across them: titles, then messages, then tool text, each
 * newest thread first.
 */
export async function searchThreadsInScope(
  client: ThreadSearchClient,
  request: {
    readonly query: string;
    readonly modes: ReadonlyArray<"chat" | "work" | "code">;
    readonly projectIds?: ReadonlyArray<string>;
    readonly signal: AbortSignal;
  },
): Promise<TranscriptSearchAnswer> {
  const { projectIds } = request;
  if (projectIds !== undefined && projectIds.length === 0) return { hits: [], truncated: false };
  const narrowOnHost = projectIds !== undefined && projectIds.length <= MAX_THREAD_SEARCH_PROJECTS;
  const answers = await Promise.all(
    request.modes.map(async (mode) =>
      threadSearchAnswer(
        await client.search(request.query, mode, {
          ...(narrowOnHost ? { projectIds } : {}),
          signal: request.signal,
        }),
      ),
    ),
  );
  const merged =
    answers.length === 1
      ? (answers[0]?.hits ?? [])
      : answers
          .flatMap((answer) => answer.hits)
          .map((hit, order) => ({ hit, order }))
          .sort(
            (left, right) =>
              hitBand(left.hit) - hitBand(right.hit) ||
              (right.hit.updatedAt ?? "").localeCompare(left.hit.updatedAt ?? "") ||
              left.order - right.order,
          )
          .map(({ hit }) => hit);
  const inScope =
    projectIds === undefined || narrowOnHost
      ? merged
      : merged.filter((hit) => hit.projectId !== undefined && projectIds.includes(hit.projectId));
  return { hits: inScope, truncated: answers.some((answer) => answer.truncated) };
}

/** The host's bands, in its order: a title, the conversation, then tool text. */
function hitBand(hit: ThreadSearchContentHit): number {
  if (hit.field === "title") return 0;
  return hit.field === "tool" ? 2 : 1;
}

/**
 * The host's search across modes as overlay hits. A refused or failed read
 * throws, so the overlay says message search is unavailable rather than
 * showing an empty result as if nothing matched.
 */
export function threadSearchAnswer(read: ThreadSearchRead): TranscriptSearchAnswer {
  if (read.status !== "ready") throw new Error(`Search is ${read.status}.`);
  return {
    truncated: read.search.truncated,
    hits: read.search.hits.map((hit): ThreadSearchContentHit => {
      const turnId = hit.mode === "code" ? hit.operationId : hit.turnId;
      return {
        mode: hit.mode,
        threadId: String(hit.threadId),
        title: hit.title,
        ...(hit.projectId === undefined ? {} : { projectId: String(hit.projectId) }),
        lifecycle: hit.lifecycle,
        ...(turnId === undefined ? {} : { turnId: String(turnId) }),
        field: hit.field,
        ...(hit.canvasId === undefined ? {} : { canvasId: String(hit.canvasId) }),
        ...(hit.canvasTitle === undefined ? {} : { canvasTitle: hit.canvasTitle }),
        ...(hit.imported === true ? { imported: true } : {}),
        snippet: hit.snippet,
        updatedAt: hit.updatedAt,
        ...(hit.matchRanges === undefined || hit.matchRanges.length === 0
          ? {}
          : { matchRanges: hit.matchRanges }),
      };
    }),
  };
}
