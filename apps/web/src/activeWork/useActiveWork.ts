import type { ActiveWorkAnswer, ActiveWorkClient } from "@octant/client-runtime/active-work-client";
import { useEffect, useReducer, useRef } from "react";
import { documentIsVisible } from "../polling/documentVisibility";

/** A computer this window is paired with, and what its session last said of it. */
export interface ActiveWorkHost {
  readonly hostId: string;
  readonly name: string;
  readonly reach: "ready" | "connecting" | "refused" | "unreachable";
  /** When this window was last connected to it; absent when it never was. */
  readonly lastReadyAt?: string;
  /** Paired hosts resolve this on access. A bridge can renew while it stays ready. */
  readonly client?: ActiveWorkClient | undefined;
  /**
   * The existing change signal for that computer. A new value asks for one more
   * read; nothing here runs on a timer of its own.
   */
  readonly revision: unknown;
}

export type ActiveWorkReading =
  | { readonly status: "loading" }
  | ActiveWorkAnswer
  /** The session is down, so nothing is known about the computer now. */
  | { readonly status: "not-connected" };

/** A read that has not answered by now counts as a computer that did not answer. */
const READ_TIMEOUT_MS = 10_000;
/** A streaming reply moves the change signal many times a second; one read covers them. */
const READ_SPACING_MS = 1_000;

/** The last answer from each session, so coming back to the page shows rows at once. */
const lastAnswers = new WeakMap<ActiveWorkClient, ActiveWorkAnswer>();

interface HostReader {
  readonly client: ActiveWorkClient;
  readonly request: () => void;
  readonly stop: () => void;
  revision: unknown;
}

/**
 * Every computer's own active work, each read over its own session and none
 * waiting for another. A computer that stops answering keeps no rows: what it
 * was doing is not what it is doing.
 */
export function useActiveWork(
  hosts: ReadonlyArray<ActiveWorkHost>,
): ReadonlyMap<string, ActiveWorkReading> {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const readers = useRef(new Map<string, HostReader>());

  // Reconcile the current clients after each render. The host list can be
  // unchanged across a renewal, even when the reader itself notices it.
  useEffect(() => {
    const live = readers.current;
    // An answer from before a computer dropped out is not what it is doing
    // when it comes back, so it is not shown again while the next read runs.
    const wanted = new Map(hosts.map((host) => [host.hostId, host]));
    for (const [hostId, reader] of live) {
      const host = wanted.get(hostId);
      if (host?.reach === "ready" && host.client === reader.client) continue;
      if (host !== undefined) lastAnswers.delete(reader.client);
      reader.stop();
      live.delete(hostId);
    }
    for (const host of hosts) {
      const { hostId, client, revision } = host;
      if (client === undefined) continue;
      if (host.reach !== "ready") {
        lastAnswers.delete(client);
        continue;
      }
      const existing = live.get(hostId);
      if (existing === undefined) {
        const reader = startReader(host, client, refresh);
        live.set(hostId, reader);
        reader.request();
      } else if (existing.revision !== revision) {
        existing.revision = revision;
        existing.request();
      }
    }
  });

  useEffect(() => {
    const live = readers.current;
    return () => {
      for (const reader of live.values()) reader.stop();
      live.clear();
    };
  }, []);

  return new Map(
    hosts.map(({ hostId, client, reach }) => [
      hostId,
      reach === "ready" && client !== undefined
        ? (lastAnswers.get(client) ?? { status: "loading" })
        : reach === "connecting"
          ? { status: "loading" }
          : { status: reach === "refused" ? "refused" : "not-connected" },
    ]),
  );
}

function startReader(
  host: ActiveWorkHost,
  client: ActiveWorkClient,
  refresh: () => void,
): HostReader {
  const controller = new AbortController();
  let inFlight = false;
  let pending = false;
  let lastStart = Number.NEGATIVE_INFINITY;
  let hold: ReturnType<typeof setTimeout> | undefined;

  // A read itself can renew the session without a transport notice. Drop
  // the old answer and bind the new reader even if no revision has moved.
  const current = () => {
    if (controller.signal.aborted) return false;
    if (host.client === client) return true;
    lastAnswers.delete(client);
    refresh();
    return false;
  };
  const read = async (): Promise<void> => {
    if (!current()) return;
    inFlight = true;
    pending = false;
    lastStart = Date.now();
    const answer = await client.read(
      AbortSignal.any([controller.signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
    );
    inFlight = false;
    if (!current()) return;
    lastAnswers.set(client, answer);
    refresh();
    if (pending) request();
  };
  const request = () => {
    if (controller.signal.aborted) return;
    pending = true;
    if (inFlight || hold !== undefined || !documentIsVisible()) return;
    const wait = lastStart + READ_SPACING_MS - Date.now();
    if (wait <= 0) {
      void read();
      return;
    }
    hold = setTimeout(() => {
      hold = undefined;
      if (pending && documentIsVisible()) void read();
    }, wait);
  };
  const onVisible = () => {
    if (documentIsVisible() && current() && pending) request();
  };
  document.addEventListener("visibilitychange", onVisible);
  return {
    client,
    revision: host.revision,
    request,
    stop: () => {
      controller.abort();
      if (hold !== undefined) clearTimeout(hold);
      document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
