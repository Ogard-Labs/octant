import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  MAX_THREAD_SEARCH_PROJECTS,
  type ThreadSearchScope,
} from "@octant/contracts/thread-transcript-search";
import type {
  ThreadSearchClient,
  ThreadSearchRead,
} from "@octant/client-runtime/thread-search-client";
import { useEffect, useMemo, useState } from "react";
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

interface Answered extends TranscriptSearchAnswer {
  readonly request: Pick<TranscriptSearchOptions, "query" | "search">;
  readonly status: "ready" | "unavailable";
}

export interface TranscriptSearchListing extends TranscriptSearchAnswer {
  readonly status: TranscriptSearchStatus;
}

const EMPTY = { hits: [], truncated: false } as const;

/** Message hits come only from the host's authenticated search for this scope. */
export function useTranscriptSearch(options: TranscriptSearchOptions): TranscriptSearchListing {
  const { search, delayMs = 120 } = options;
  const query = options.query.trim();
  const enabled = options.enabled && query !== "" && query.length >= (options.minLength ?? 1);
  // Returning to the same text after another query still needs a fresh answer.
  const request = useMemo(
    () => (enabled ? { query, search } : undefined),
    [enabled, query, search],
  );
  const [answered, setAnswered] = useState<Answered>();

  useEffect(() => {
    if (request === undefined) {
      setAnswered(undefined);
      return;
    }
    // Abandon immediately on input, including during the next typing pause.
    const abandon = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const result = await request.search(request.query, abandon.signal);
        if (!abandon.signal.aborted) setAnswered({ ...result, request, status: "ready" });
      } catch {
        if (!abandon.signal.aborted) setAnswered({ ...EMPTY, request, status: "unavailable" });
      }
    }, delayMs);
    return () => {
      clearTimeout(timeout);
      abandon.abort();
    };
  }, [request, delayMs]);

  if (request === undefined) return { ...EMPTY, status: "idle" };
  return answered?.request === request ? answered : { ...EMPTY, status: "loading" };
}

/**
 * Full search uses the enabled thread kinds. The sidebar can narrow that
 * further to the Projects in its view. An empty scope holds nothing to search.
 * The host narrows before its hit cap. A scope larger than it accepts is
 * searched whole and narrowed here, after the cap.
 *
 * Keep one host search and its ranking when all kinds are enabled. Otherwise
 * ask only for the enabled kinds and merge those answers in the same order.
 */
export async function searchThreadsInScope(
  client: ThreadSearchClient,
  request: {
    readonly query: string;
    readonly modes: ReadonlyArray<ThreadRoute>;
    readonly projectIds?: ReadonlyArray<string>;
    readonly signal: AbortSignal;
  },
): Promise<TranscriptSearchAnswer> {
  const { modes, projectIds } = request;
  if (projectIds !== undefined && projectIds.length === 0) return { hits: [], truncated: false };
  const narrowOnHost = projectIds !== undefined && projectIds.length <= MAX_THREAD_SEARCH_PROJECTS;
  const scopes: ReadonlyArray<ThreadSearchScope> =
    modes.includes(THREAD_ROUTE.text) &&
    modes.includes(THREAD_ROUTE.folder) &&
    modes.includes(THREAD_ROUTE.checkout)
      ? ["all"]
      : modes;
  const answers = await Promise.all(
    scopes.map(async (scope) =>
      threadSearchAnswer(
        await client.search(request.query, scope, {
          ...(narrowOnHost ? { projectIds } : {}),
          signal: request.signal,
        }),
        scope,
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
function threadSearchAnswer(
  read: ThreadSearchRead,
  scope: ThreadSearchScope,
): TranscriptSearchAnswer {
  if (read.status !== "ready") throw new Error(`Search is ${read.status}.`);
  const { hits, truncated } = read.search;
  const matches = scope === "all" ? hits : hits.filter((hit) => hit.mode === scope);
  return {
    truncated,
    hits: matches.map((hit): ThreadSearchContentHit => {
      const turnId = hit.mode === THREAD_ROUTE.checkout ? hit.operationId : hit.turnId;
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
