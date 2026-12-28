import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useContext, useMemo, useSyncExternalStore } from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { askFollow, HostNoticesContext, type HostNotices } from "../runtime/hostNotices";
import { createPollGuard, samePolledValue } from "../runtime/pollGuard";
import { pollWhileActive, type AppActivity, type PollFollow } from "../runtime/pollWhileActive";
import { nativeAppActivity, type PolledResource } from "../runtime/usePolledResource";
import {
  readThreadPendingRequests,
  type ThreadPendingRequestsSnapshot,
} from "./threadPendingRequests";

/**
 * A waiting ask holds the turn, so an open thread reads the host's list often
 * unless the host's change stream says when to.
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
  readonly #follow: PollFollow | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #onWatched: (watched: boolean) => void;
  #state: ThreadAsksState = { value: undefined, error: undefined };
  #guard = createPollGuard();
  #stop: (() => void) | undefined;
  /** A notice came while a read was running, so one more follows it. */
  #owed = false;

  constructor(input: {
    readonly read: () => Promise<ThreadPendingRequestsSnapshot>;
    readonly intervalMs: number;
    readonly activity: AppActivity;
    /** The stream that says when these asks may have moved. */
    readonly follow?: PollFollow;
    /** Called as the first watcher arrives and as the last one leaves. */
    readonly onWatched?: (watched: boolean) => void;
  }) {
    this.#read = input.read;
    this.#intervalMs = input.intervalMs;
    this.#activity = input.activity;
    this.#follow = input.follow;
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
    this.#owed = false;
    void this.#run(false);
    this.#stop = pollWhileActive({
      run: (owed) => void this.#run(false, owed),
      intervalMs: this.#intervalMs,
      activity: this.#activity,
      follow: this.#follow,
      failing: () => this.#state.error !== undefined,
    });
  }

  async #run(force: boolean, owed = false): Promise<void> {
    const guard = this.#guard;
    const ticket = guard.start({ force });
    if (ticket === undefined) {
      this.#owed ||= owed;
      return;
    }
    // A reload can join a read that began before the notice, so what that notice
    // asked for is still owed.
    if (!force) this.#owed = false;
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
    if (!guard.finish(ticket)) return;
    if (next !== this.#state) {
      this.#state = next;
      for (const listener of this.#listeners) listener();
    }
    // In the background the return to the front reads anyway.
    if (this.#owed && this.#activity.isActive()) void this.#run(false);
  }
}

const byNotices = new WeakMap<
  HostNotices,
  WeakMap<MobileRemoteTransport, Map<string, SharedThreadAsks>>
>();

function sharedFor(
  notices: HostNotices,
  transport: MobileRemoteTransport,
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout,
  threadId: string,
  intervalMs: number,
): SharedThreadAsks {
  const byTransport =
    byNotices.get(notices) ?? new WeakMap<MobileRemoteTransport, Map<string, SharedThreadAsks>>();
  byNotices.set(notices, byTransport);
  const entries = byTransport.get(transport) ?? new Map<string, SharedThreadAsks>();
  byTransport.set(transport, entries);
  const key = `${mode}:${threadId}:${intervalMs}`;
  const held = entries.get(key);
  if (held !== undefined) return held;
  const shared: SharedThreadAsks = new SharedThreadAsks({
    read: () => readThreadPendingRequests(transport, threadId, mode),
    intervalMs,
    activity: nativeAppActivity,
    follow: askFollow(notices, transport.hostId, { mode }),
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
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout,
  threadId: string,
  intervalMs: number = THREAD_ASKS_INTERVAL_MS,
): PolledResource<ThreadPendingRequestsSnapshot> {
  const notices = useContext(HostNoticesContext);
  const shared = useMemo(
    () => sharedFor(notices, transport, mode, threadId, intervalMs),
    [notices, transport, mode, threadId, intervalMs],
  );
  const state = useSyncExternalStore(shared.subscribe, shared.snapshot);
  return { value: state.value, error: state.error, reload: shared.reload };
}
