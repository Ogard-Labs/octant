import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  mobileSubagentIsActive,
  readMobileLiveTasks,
  readMobileSubagents,
  type MobileLiveTask,
  type MobileRemoteTransport,
  type MobileSubagent,
} from "@octant/client-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { samePolledValue } from "../runtime/usePolledResource";

/** How often the list is read while something in the thread is at work. */
const WORKING_INTERVAL_MS = 3_000;
/** How often it is read while nothing is; a new subagent starts with a turn. */
const IDLE_INTERVAL_MS = 30_000;
/** One array, so a list nobody has answered yet keeps its identity between renders. */
const NO_SUBAGENTS: ReadonlyArray<MobileSubagent> = [];

export interface ThreadSubagents {
  readonly subagents: ReadonlyArray<MobileSubagent>;
  readonly liveTasks: ReadonlyArray<MobileLiveTask>;
  /** The computer refused: this device may not read the thread's subagents. */
  readonly refused: boolean;
  /** Set until a read answers, when an empty list is not yet a thread without subagents. */
  readonly unanswered: "reading" | "failed" | undefined;
  /** The computer holds more than the phone shows: the oldest finished ones are left out. */
  readonly truncated: boolean;
  readonly refresh: () => void;
}

/**
 * A thread's subagents and background tasks, read from its computer while the
 * thread is on screen: often while a turn or a subagent works, rarely
 * otherwise. A failed read keeps the last list rather than emptying it.
 */
export function useThreadSubagents(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly threadId: string | undefined;
  readonly mode: ThreadRoute | undefined;
  /** A turn is running, so new subagents may start at any moment. */
  readonly turnLive: boolean;
}): ThreadSubagents {
  const { transport, threadId, mode, turnLive } = input;
  // Undefined until a read answers, so an empty list is only ever an answer.
  const [listed, setListed] = useState<ReadonlyArray<MobileSubagent>>();
  const [liveTasks, setLiveTasks] = useState<ReadonlyArray<MobileLiveTask>>([]);
  const [refused, setRefused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [tick, setTick] = useState(0);
  const reading = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    setListed(undefined);
    setLiveTasks([]);
    setRefused(false);
    setFailed(false);
    setTruncated(false);
  }, [transport, threadId]);

  const [active, setActive] = useState(
    () => AppState?.currentState === undefined || AppState.currentState === "active",
  );
  useEffect(() => {
    if (typeof AppState?.addEventListener !== "function") return;
    const subscription = AppState.addEventListener("change", (next) => {
      setActive(next === "active");
    });
    return () => subscription?.remove();
  }, []);

  const subagents = listed ?? NO_SUBAGENTS;
  const working = turnLive || subagents.some((subagent) => mobileSubagentIsActive(subagent.status));

  useEffect(() => {
    if (!active || transport === undefined || threadId === undefined || mode === undefined) return;
    const controller = new AbortController();
    reading.current?.abort();
    reading.current = controller;
    let settled = false;
    void (async () => {
      const [read, tasks] = await Promise.all([
        readMobileSubagents({ transport, threadId, signal: controller.signal }),
        mode === THREAD_ROUTE.text
          ? undefined
          : readMobileLiveTasks({ transport, mode, threadId, signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      settled = true;
      if (read.status === "listed") {
        setListed((previous) =>
          samePolledValue(previous, read.subagents) ? previous : read.subagents,
        );
        setTruncated(read.truncated);
        setRefused(false);
      } else if (read.status === "refused") {
        setListed(undefined);
        setRefused(true);
      } else {
        setFailed(true);
      }
      if (tasks?.status === "listed") {
        setLiveTasks((previous) =>
          samePolledValue(previous, tasks.tasks) ? previous : tasks.tasks,
        );
      } else if (tasks?.status === "refused") {
        setLiveTasks((previous) => (previous.length === 0 ? previous : []));
      }
    })();
    const timer = setTimeout(
      () => {
        // The next read drops this one, so one still out has failed too.
        if (!settled) setFailed(true);
        setTick((value) => value + 1);
      },
      working ? WORKING_INTERVAL_MS : IDLE_INTERVAL_MS,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, transport, threadId, mode, working, tick]);

  const refresh = useCallback(() => setTick((value) => value + 1), []);
  const unanswered = listed !== undefined || refused ? undefined : failed ? "failed" : "reading";
  return { subagents, liveTasks, refused, unanswered, truncated, refresh };
}
