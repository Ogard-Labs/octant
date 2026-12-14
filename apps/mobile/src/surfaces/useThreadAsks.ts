import { useMemo, useSyncExternalStore } from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { createPollGuard, samePolledValue } from "../runtime/pollGuard";
import { pollWhileActive, type AppActivity } from "../runtime/pollWhileActive";
import { nativeAppActivity, type PolledResource } from "../runtime/usePolledResource";
import {
  readThreadPendingRequests,
  type ThreadPendingRequestsSnapshot,
} from "./threadPendingRequests";

/**
 * A waiting ask holds the turn, so an open thread reads the host's list often.
 * Every card of the thread shares this one read; each used to run its own timer
 * against the same route.
 */
export const THREAD_ASKS_INTERVAL_MS = 2_000;

interface ThreadAsksState {
  readonly value: ThreadPendingRequestsSnapshot | undefined;
  readonly error: unknown;
}

/**
 * One thread's asks, read on one timer however many cards watch them. It reads
 * while someone watches and the app is in front, and stops with the last
 * watcher.
 */
export class SharedThreadAsks {
  readonly #read: () => Promise<ThreadPendingRequestsSnapshot>;
  readonly #intervalMs: number;
  readonly #activity: AppActivity;
  readonly #listeners = new Set<() => void>();
  readonly #onWatched: (watched: boolean) => void;
  #state: ThreadAsksState = { value: undefined, error: undefined };
  #guard = createPollGuard();
  #stop: (() => void) | undefined;

  constructor(input: {
    readonly read: () => Promise<ThreadPendingRequestsSnapshot>;
    readonly intervalMs: number;
    readonly activity: AppActivity;
    /** Called as the first watcher arrives and as the last one leaves. */
    readonly onWatched?: (watched: boolean) => void;
  }) {
    this.#read = input.read;
    this.#intervalMs = input.intervalMs;
    this.#activity = input.activity;
    this.#onWatched = input.onWatched ?? (() => undefined);
  }

  readonly snapshot = (): ThreadAsksState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) {
      this.#onWatched(true);
      this.#start();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      this.#stop?.();
      this.#stop = undefined;
      this.#guard.dispose();
      this.#onWatched(false);
    };
  };

  /** Reads now, even when a timer read is in flight. */
  readonly reload = (): Promise<void> => this.#run(true);

  #start(): void {
    this.#guard = createPollGuard();
    this.#state = { value: undefined, error: undefined };
    void this.#run(false);
    this.#stop = pollWhileActive({
      run: () => void this.#run(false),
      intervalMs: this.#intervalMs,
      activity: this.#activity,
    });
  }

  async #run(force: boolean): Promise<void> {
    const guard = this.#guard;
    const ticket = guard.start({ force });
    if (ticket === undefined) return;
    let next: ThreadAsksState;
    try {
      const value = await this.#read();
      next =
        this.#state.error === undefined && samePolledValue(this.#state.value, value)
          ? this.#state
          : { value, error: undefined };
    } catch (error) {
      // A failed read keeps the last value, so a flaky connection does not blank
      // what the person is deciding on.
      next = { value: this.#state.value, error };
    }
    if (!guard.finish(ticket) || next === this.#state) return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }
}

const byTransport = new WeakMap<MobileRemoteTransport, Map<string, SharedThreadAsks>>();

function sharedFor(
  transport: MobileRemoteTransport,
  mode: "chat" | "code",
  threadId: string,
  intervalMs: number,
): SharedThreadAsks {
  const entries = byTransport.get(transport) ?? new Map<string, SharedThreadAsks>();
  byTransport.set(transport, entries);
  const key = `${mode}:${threadId}:${intervalMs}`;
  const held = entries.get(key);
  if (held !== undefined) return held;
  const shared: SharedThreadAsks = new SharedThreadAsks({
    read: () => readThreadPendingRequests(transport, threadId, mode),
    intervalMs,
    activity: nativeAppActivity,
    onWatched: (watched) => {
      if (watched) entries.set(key, shared);
      else if (entries.get(key) === shared) entries.delete(key);
    },
  });
  entries.set(key, shared);
  return shared;
}

/**
 * The open thread's asks from the host's pending-requests list, narrowed to the
 * thread. Cards of every kind that list covers take their part of this one
 * read; the cards for kinds it does not cover keep their own reads.
 */
export function useThreadAsks(
  transport: MobileRemoteTransport,
  mode: "chat" | "code",
  threadId: string,
  intervalMs: number = THREAD_ASKS_INTERVAL_MS,
): PolledResource<ThreadPendingRequestsSnapshot> {
  const shared = useMemo(
    () => sharedFor(transport, mode, threadId, intervalMs),
    [transport, mode, threadId, intervalMs],
  );
  const state = useSyncExternalStore(shared.subscribe, shared.snapshot);
  return { value: state.value, error: state.error, reload: shared.reload };
}
