import { isThreadPendingRequest } from "@octant/contracts";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type {
  ThreadPendingRequest,
  PendingRequestList,
  WaitingAsk,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { samePollingData } from "../polling/samePollingData";

const EMPTY_WAITING_ASKS: ReadonlyArray<WaitingAsk> = [];
const EMPTY_LOST_OFFER_MODES: ReadonlySet<WaitingAsk["mode"]> = new Set();

function sameModeSet(
  left: ReadonlySet<WaitingAsk["mode"]>,
  right: ReadonlySet<WaitingAsk["mode"]>,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const mode of left) {
    if (!right.has(mode)) return false;
  }
  return true;
}

/**
 * What can change the list without a change-feed signal: the shell settings
 * (a disabled mode is never asked) and the window workspace (which Projects
 * this window can answer for). Each is only compared, never read.
 */
export interface PendingRequestFreshness {
  /**
   * Bumps on the Machine change feed's Chat, Work, and Code navigation topics,
   * and on its tool-approvals topic, which every ask a host service holds
   * moves when it starts or stops waiting.
   */
  readonly feedRevision: number;
  readonly settings: unknown;
  readonly workspace: unknown;
}

export type PendingRequestRead =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly requests: ReadonlyArray<ThreadPendingRequest>;
      /** The scripted workflow questions waiting on the person; empty from a host that lists none. */
      readonly workflowQuestions: ReadonlyArray<WorkflowQuestionPendingRequest>;
      /** Every other waiting ask; empty from a host that lists none. */
      readonly asks: ReadonlyArray<WaitingAsk>;
      readonly lostOfferModes: ReadonlySet<WaitingAsk["mode"]>;
      /** Counts completed reads, so a caller can tell a fresh answer from the last one. */
      readonly read: number;
    };

/** A read one surface owns and lends to another, so both show one fetch. */
export interface SharedPendingRequestRead {
  readonly read: PendingRequestRead;
  /** Reads again now, or once more after the read in flight lands. */
  readonly refresh: () => void;
}

/**
 * Every approval and question this window can answer, read when the card
 * mounts and again when the feed or the shell says something changed: never on
 * a timer. A refused read keeps the last answer, so the card keeps showing
 * what the host last said. `refresh` re-reads, which is how a row leaves after
 * it is answered.
 *
 * Signals are coalesced: at most one read is in flight, and any number of
 * signals that arrive meanwhile become one more read once it lands. A
 * streaming Chat reply moves the navigation topic on every delta, and each
 * host read walks the Work requests and replays Code operation streams, so
 * starting a read per signal would make the host repeat that work for every
 * token while the start screen is open.
 */
export function usePendingRequests(
  client: PendingRequestClient | undefined,
  freshness: PendingRequestFreshness,
): { readonly read: PendingRequestRead; readonly refresh: () => void } {
  const [read, setRead] = useState<PendingRequestRead>({ status: "loading" });
  const [nudge, setNudge] = useState(0);
  const explicitRefreshRef = useRef(false);
  const queue = useRef<ReadQueue | undefined>(undefined);
  const observed = useRef<{ run: string; modes: Set<WaitingAsk["mode"]> } | undefined>(undefined);
  const { feedRevision, settings, workspace } = freshness;
  useEffect(() => {
    if (client === undefined) {
      observed.current = undefined;
      queue.current = undefined;
      explicitRefreshRef.current = false;
      setRead({ status: "loading" });
      return;
    }
    const controller = new AbortController();
    queue.current = createReadQueue(client, controller.signal, (list) => {
      const explicitRefresh = explicitRefreshRef.current;
      explicitRefreshRef.current = false;
      const previous = observed.current;
      const run = list.offerHostRun;
      const lost =
        run !== undefined && previous !== undefined && run !== previous.run
          ? previous.modes
          : undefined;
      observed.current =
        run === undefined
          ? undefined
          : {
              run,
              modes: new Set(
                list.asks?.filter((ask) => ask.kind === "service-offer").map((ask) => ask.mode),
              ),
            };
      const nextAsks = list.asks ?? EMPTY_WAITING_ASKS;
      const requests = list.requests.filter(isThreadPendingRequest);
      const workflowQuestions = list.requests.filter(
        (request): request is WorkflowQuestionPendingRequest =>
          request.kind === "workflow-question",
      );
      setRead((current) => {
        const nextLost =
          lost ?? (current.status === "ready" ? current.lostOfferModes : EMPTY_LOST_OFFER_MODES);
        // Background feed notifications that return the exact same pending list
        // leave state untouched so the shell does not re-render on quiet turns.
        // Explicit refreshes always advance `read` so refused grace rows settle.
        if (
          !explicitRefresh &&
          current.status === "ready" &&
          samePollingData(current.requests, requests) &&
          samePollingData(current.workflowQuestions, workflowQuestions) &&
          samePollingData(current.asks, nextAsks) &&
          sameModeSet(current.lostOfferModes, nextLost)
        ) {
          return current;
        }
        return {
          status: "ready",
          requests,
          workflowQuestions,
          asks: nextAsks,
          lostOfferModes: nextLost,
          read: current.status === "ready" ? current.read + 1 : 1,
        };
      });
    });
    return () => {
      controller.abort();
      queue.current = undefined;
    };
  }, [client]);
  useEffect(() => {
    queue.current?.request();
  }, [client, feedRevision, nudge, settings, workspace]);
  const refresh = useCallback(() => {
    explicitRefreshRef.current = true;
    setNudge((current) => current + 1);
  }, []);
  // Stable while nothing changed, so a surface lent this read re-renders only
  // when a read lands.
  return useMemo(() => ({ read, refresh }), [read, refresh]);
}

interface ReadQueue {
  /** Read now, or once more after the read in flight lands. */
  readonly request: () => void;
}

function createReadQueue(
  client: PendingRequestClient,
  signal: AbortSignal,
  landed: (list: PendingRequestList) => void,
): ReadQueue {
  let inFlight = false;
  let pending = false;
  const run = () => {
    inFlight = true;
    pending = false;
    client
      .list(signal)
      .then(
        (list) => {
          if (!signal.aborted) landed(list);
        },
        () => {
          // A read the host refuses says nothing new; keep what is on screen.
        },
      )
      .finally(() => {
        inFlight = false;
        if (pending && !signal.aborted) run();
      });
  };
  return {
    request: () => {
      if (inFlight) pending = true;
      else run();
    },
  };
}
