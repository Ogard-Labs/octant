import { decodeUtcTimestamp } from "@octant/contracts";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { ThreadRoute } from "@octant/contracts";
import type {
  ThreadPendingRequest,
  WaitingAsk,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  answeredOnlyInThread,
  answerPendingRequest,
  answerWaitingAsk,
  NOT_DELIVERED,
  pendingRequestKey,
  pendingRequestsForModes,
  waitingAsksForModes,
  type PendingRequestAnswerClients,
  type PendingRequestAnswerResult,
  type PendingRequestResponse,
  type WaitingAskAnswer,
  type WaitingAskAnswerClients,
} from "./pendingRequests";
import {
  usePendingRequests,
  type PendingRequestFreshness,
  type SharedPendingRequestRead,
} from "./usePendingRequests";

/** What a surface needs to list and answer the requests of the modes it speaks for. */
export interface PendingRequestRowsSource extends PendingRequestFreshness {
  /** This window's reader; without one (a remote window) nothing is read. */
  readonly pendingRequestClient: PendingRequestClient | undefined;
  /** The clients each thread view already answers through; a surface adds no route. */
  readonly answerClients: PendingRequestAnswerClients;
  /** The clients the asks' own cards answer through; see {@link WaitingAskAnswerClients}. */
  readonly askClients?: WaitingAskAnswerClients | undefined;
  readonly modes: ReadonlyArray<ThreadRoute>;
  /** The clock the waits read, advanced once a minute by the shell. */
  readonly now: number;
  /**
   * Another surface's read to list from instead of a read of this surface's
   * own. The rows then follow that read's signals, and `refresh` re-reads it.
   */
  readonly shared?: SharedPendingRequestRead;
}

/**
 * One request to draw. `unlisted` marks a request whose answer was refused and
 * which the host has since stopped listing: it stays so its refusal line can be
 * read and offers no answer, until the next read or the shell's next minute
 * tick, whichever comes first; a quiet host may send no next read.
 */
export interface PendingRequestRowEntry {
  readonly request: ThreadPendingRequest;
  readonly unlisted: boolean;
}

const NO_FRESHNESS: PendingRequestFreshness = {
  feedRevision: 0,
  settings: undefined,
  workspace: undefined,
};

/**
 * The requests a surface lists, oldest first, with the answer that delivers a
 * response and re-reads. `rows` is undefined until the first read lands, so a
 * surface can say nothing rather than flash a loading line. Without a source
 * the hook reads nothing.
 */
export function usePendingRequestRows(source: PendingRequestRowsSource | undefined): {
  readonly defer: (request: ThreadPendingRequest, until: string | null) => Promise<boolean>;
  readonly rows: ReadonlyArray<PendingRequestRowEntry> | undefined;
  /** Every other waiting ask of the surface's modes, oldest first. */
  readonly asks: ReadonlyArray<WaitingAsk>;
  /**
   * Every workflow question the last read listed. The Inbox and Home
   * narrow them to their modes with `workflowQuestionsForModes`, so the
   * start-up code carries no filter nothing else reads.
   */
  readonly workflowQuestionRead: ReadonlyArray<WorkflowQuestionPendingRequest>;
  readonly offerLostInRestart: boolean;
  readonly answerAsk: (
    ask: WaitingAsk,
    answer: WaitingAskAnswer,
  ) => Promise<PendingRequestAnswerResult>;
  readonly answer: (
    request: ThreadPendingRequest,
    response: PendingRequestResponse,
  ) => Promise<PendingRequestAnswerResult>;
  /** Reads again now, or once more after the read in flight lands. */
  readonly refresh: () => void;
} {
  const own = usePendingRequests(
    source?.shared === undefined ? source?.pendingRequestClient : undefined,
    source ?? NO_FRESHNESS,
  );
  const { read, refresh } = source?.shared ?? own;
  const [refused, setRefused] = useState<ReadonlyMap<string, PendingRequestRowEntry>>(new Map());
  const modes = source?.modes;
  const answerClients = source?.answerClients;
  const now = source?.now;
  const listed = useMemo(
    () =>
      read.status === "ready" && modes !== undefined
        ? pendingRequestsForModes(read.requests, modes)
        : [],
    [modes, read],
  );

  // Each completed read reconciles what a refusal kept on screen: a request
  // the host no longer lists gets one read of grace, then leaves.
  useEffect(() => {
    setRefused((current) => {
      if (current.size === 0) return current;
      const live = new Set(listed.map(pendingRequestKey));
      const next = new Map<string, PendingRequestRowEntry>();
      for (const [key, entry] of current) {
        if (live.has(key)) next.set(key, entry);
        else if (!entry.unlisted) next.set(key, { request: entry.request, unlisted: true });
      }
      return next;
    });
  }, [listed]);

  useEffect(() => {
    setRefused((current) => {
      if (![...current.values()].some((entry) => entry.unlisted)) return current;
      return new Map([...current].filter(([, entry]) => !entry.unlisted));
    });
  }, [now]);

  const answer = useCallback(
    async (
      request: ThreadPendingRequest,
      response: PendingRequestResponse,
    ): Promise<PendingRequestAnswerResult> => {
      if (answerClients === undefined) return NOT_DELIVERED;
      const key = pendingRequestKey(request);
      setRefused((current) => {
        const next = new Map(current);
        next.delete(key);
        return next;
      });
      const result = await answerPendingRequest(
        {
          ...answerClients,
          pendingRequestClient: source?.pendingRequestClient ?? answerClients.pendingRequestClient,
        },
        request,
        response,
      );
      if (result.status === "refused") {
        setRefused((current) => new Map(current).set(key, { request, unlisted: false }));
      }
      refresh();
      return result;
    },
    [answerClients, refresh, source?.pendingRequestClient],
  );

  const rows = useMemo(() => {
    if (read.status === "loading") return undefined;
    const liveKeys = new Set(listed.map(pendingRequestKey));
    return [
      ...listed.map((request) => ({ request, unlisted: false })),
      ...[...refused]
        .filter(([key]) => !liveKeys.has(key))
        .map(([, entry]) => ({ request: entry.request, unlisted: true })),
    ].toSorted((a, b) => {
      const deferred = (request: ThreadPendingRequest) =>
        request.deferredUntil !== undefined && Date.parse(request.deferredUntil) > (now ?? 0)
          ? 1
          : 0;
      return (
        deferred(a.request) - deferred(b.request) ||
        a.request.requestedAt.localeCompare(b.request.requestedAt)
      );
    });
  }, [listed, read.status, refused, now]);

  const defer = useCallback(
    async (request: ThreadPendingRequest, until: string | null) => {
      if (request.deferralKey === undefined || source?.pendingRequestClient?.defer === undefined)
        return false;
      try {
        return await source.pendingRequestClient.defer({
          key: request.deferralKey,
          // Named, the thread's read also finds an earlier choice and a Project
          // this window has not opened.
          ...((request.kind === "decision" && request.historical) || answeredOnlyInThread(request)
            ? { threadId: request.threadId }
            : {}),
          until: until === null ? null : decodeUtcTimestamp(until),
        });
      } finally {
        refresh();
      }
    },
    [source?.pendingRequestClient, refresh],
  );
  const asks = useMemo(
    () =>
      read.status === "ready" && modes !== undefined ? waitingAsksForModes(read.asks, modes) : [],
    [modes, read],
  );
  const workflowQuestionRead = read.status === "ready" ? read.workflowQuestions : [];
  const askClients = source?.askClients;
  const answerAsk = useCallback(
    async (ask: WaitingAsk, choice: WaitingAskAnswer): Promise<PendingRequestAnswerResult> => {
      if (askClients === undefined) return NOT_DELIVERED;
      const result = await answerWaitingAsk(askClients, ask, choice);
      refresh();
      return result;
    },
    [askClients, refresh],
  );
  return {
    rows,
    answer,
    refresh,
    defer,
    asks,
    workflowQuestionRead,
    answerAsk,
    offerLostInRestart:
      read.status === "ready" && (modes?.some((mode) => read.lostOfferModes.has(mode)) ?? false),
  };
}
