import type { AskPresentationState } from "@octant/theme/status-presentation";
import { useMemo, useRef } from "react";
import { waitingReason } from "../decisions/decisionAccess";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { samePollingData } from "../polling/samePollingData";

type WaitingThreads = ReadonlyMap<string, AskPresentationState>;

const NONE: WaitingThreads = new Map();

/**
 * The threads that wait for the person, by id and with what they ask for, for
 * the cards on the Zen desk that do not draw it. The window knows them already:
 * `marked` are the ones the sidebar says Needs you of, and `read` is the
 * window's own list, which also holds what a thread's state leaves out, such as
 * a tool or a site. A closed desk has none, and the value is a new one only
 * when what waits is.
 */
export function useZenWaitingThreads(
  active: boolean,
  marked: WaitingThreads,
  read: PendingRequestRead | undefined,
): WaitingThreads {
  const found = useMemo(
    () => (active ? waitingThreads(marked, read) : NONE),
    [active, marked, read],
  );
  const held = useRef(NONE);
  if (!samePollingData(held.current, found)) held.current = found;
  return held.current;
}

function waitingThreads(
  marked: WaitingThreads,
  read: PendingRequestRead | undefined,
): WaitingThreads {
  const waiting = new Map(marked);
  if (read?.status !== "ready" || read.unavailable === true) return waiting;
  for (const item of [...read.requests, ...read.asks]) {
    // The turn that left a decision is over, and the thread waits for nothing.
    if (item.kind === "decision") continue;
    const threadId = String(item.threadId);
    const asks = waitingReason(item) === "approval-required" ? "approval" : "user-input";
    waiting.set(threadId, (waiting.get(threadId) ?? asks) === asks ? asks : "user-input");
  }
  return waiting;
}
