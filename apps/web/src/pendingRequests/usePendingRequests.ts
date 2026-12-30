import { isThreadPendingRequest } from "@octant/contracts";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type {
  DecisionSuggestion,
  ThreadPendingRequest,
  PendingRequestList,
  WaitingAsk,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { samePollingData } from "../polling/samePollingData";
import type { ListedPendingRequest } from "./pendingRequests";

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
  /**
   * The threads on the Zen desk in front, which this window answers for too. A
   * change reads the list again and clears nothing, because an answer half
   * written in the Inbox stands in a row that clearing would take away. What
   * the window no longer reaches stays until that read lands, and the host
   * checks each answer.
   */
  readonly desk?: unknown;
}

export type PendingRequestRead =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly suggestions?: readonly DecisionSuggestion[];
      readonly truncated?: boolean;
      readonly unavailable?: boolean;
      readonly requests: ReadonlyArray<ThreadPendingRequest>;
      /** The scripted workflow questions waiting on the person; empty from a host that lists none. */
      readonly workflowQuestions: ReadonlyArray<WorkflowQuestionPendingRequest>;
      /** Every other waiting ask; empty from a host that lists none. */
      readonly asks: ReadonlyArray<WaitingAsk>;
      readonly lostOfferModes: ReadonlySet<WaitingAsk["mode"]>;
      /** Counts completed reads, so a caller can tell a fresh answer from the last one. */
      readonly read: number;
    };

// Repeated failed reads must not wake the sidebar on every navigation notice.
const UNAVAILABLE_DECISIONS: PendingRequestRead = {
  status: "ready",
  requests: [],
  workflowQuestions: [],
  asks: [],
  lostOfferModes: EMPTY_LOST_OFFER_MODES,
  read: 0,
  unavailable: true,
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
 * a timer. A refused ordinary read keeps its last answer. Decisions clears
 * its cards on a failed read or a change to the window’s permission scope.
 * After a reply, refresh reads again to remove the answered row.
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
  /** Omit for the current turn only. Use "window" or a thread ID to include history. */
  decisionScope?: string,
): { readonly read: PendingRequestRead; readonly refresh: () => void } {
  const [read, setRead] = useState<PendingRequestRead>({ status: "loading" });
  const [nudge, setNudge] = useState(0);
  const explicitRefreshRef = useRef(false);
  const queue = useRef<ReadQueue | undefined>(undefined);
  const observed = useRef<{ run: string; modes: Set<WaitingAsk["mode"]> } | undefined>(undefined);
  const { desk, feedRevision, settings, workspace } = freshness;
  const scopeSettings = decisionScope === undefined ? undefined : settings;
  const scopeWorkspace = decisionScope === undefined ? undefined : workspace;
  useEffect(() => {
    if (decisionScope !== undefined || client === undefined) {
      observed.current = undefined;
      setRead({ status: "loading" });
    }
    if (client === undefined) {
      queue.current = undefined;
      explicitRefreshRef.current = false;
      return;
    }
    const controller = new AbortController();
    const fetchList = () =>
      decisionScope !== undefined && client.listDecisions !== undefined
        ? client.listDecisions(
            decisionScope === "window" ? undefined : decisionScope,
            controller.signal,
          )
        : client.list(controller.signal);
    queue.current = createReadQueue(fetchList, controller.signal, (list) => {
      if (list === undefined) {
        if (decisionScope !== undefined) setRead(UNAVAILABLE_DECISIONS);
        return;
      }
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
      const answerInThread = new Set(list.answerInThread);
      const requests: ReadonlyArray<ListedPendingRequest> = list.requests
        .filter(isThreadPendingRequest)
        .map((request) =>
          request.deferralKey !== undefined && answerInThread.has(request.deferralKey)
            ? { ...request, answerInThread: true }
            : request,
        );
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
          !current.unavailable &&
          current.truncated === list.truncated &&
          samePollingData(current.suggestions, list.suggestions) &&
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
          truncated: list.truncated,
          ...(list.suggestions === undefined ? {} : { suggestions: list.suggestions }),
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
  }, [client, decisionScope, scopeSettings, scopeWorkspace]);
  useEffect(() => {
    queue.current?.request();
  }, [client, decisionScope, desk, feedRevision, nudge, settings, workspace]);
  const refresh = useCallback(() => {
    explicitRefreshRef.current = true;
    setNudge((current) => current + 1);
  }, []);
  // Stable while nothing changed, so a surface lent this read re-renders only
  // when a read lands.
  return useMemo(() => ({ read, refresh }), [read, refresh]);
}

/**
 * The read held to its last answer while the list is read anew, as opening
 * another Project does. Without it every count, mark and row drawn from the
 * list would leave and come back. The host still checks each answer sent from
 * a held row. Decisions takes the read itself, which clears its cards.
 */
export function useAnsweredRead(shared: SharedPendingRequestRead): SharedPendingRequestRead {
  const answered = useRef(shared);
  if (shared.read.status === "ready") answered.current = shared;
  return answered.current;
}

interface ReadQueue {
  /** Read now, or once more after the read in flight lands. */
  readonly request: () => void;
}

function createReadQueue(
  fetchList: () => Promise<PendingRequestList>,
  signal: AbortSignal,
  landed: (list: PendingRequestList | undefined) => void,
): ReadQueue {
  let inFlight = false;
  let pending = false;
  const run = () => {
    inFlight = true;
    pending = false;
    fetchList()
      .then(
        (list) => {
          if (!signal.aborted) landed(list);
        },
        () => {
          if (!signal.aborted) landed(undefined);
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
