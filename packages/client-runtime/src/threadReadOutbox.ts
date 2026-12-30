import type { ThreadRoute } from "@octant/contracts/thread-route";
import { MAX_THREAD_READ_POSITIONS_PER_REQUEST } from "@octant/contracts/thread-read-positions";

export type ThreadReadSendOutcome =
  | { readonly kind: "recorded" }
  | { readonly kind: "not-shared" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "failed" };

type Mode = ThreadRoute;

/** What the outbox asks to send; the client decodes it into the wire request. */
export type ThreadReadSendRequest =
  | {
      readonly kind: "read-through";
      readonly positions: ReadonlyArray<{
        readonly mode: Mode;
        readonly threadId: string;
        readonly sequence: number;
      }>;
    }
  | { readonly kind: "mark-unread"; readonly mode: Mode; readonly threadId: string };

export interface ThreadReadOutboxOptions {
  readonly send: (request: ThreadReadSendRequest) => Promise<ThreadReadSendOutcome>;
  /** How long moves are held so a thread read on screen sends one position, not many. */
  readonly delayMs?: number;
  /** How long a Mark unread this device sent keeps the thread unread before the host's rows report it. */
  readonly pendingMarkTtlMs?: number;
  readonly setTimer?: (run: () => void, delayMs: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly now?: () => number;
}

export interface ThreadReadOutbox {
  /** Whether the host's list rows carry read state for this person; false until they do. */
  setShared(shared: boolean): void;
  moved(mode: Mode, threadId: string, sequence: number): void;
  markedUnread(mode: Mode, threadId: string): void;
  pendingMarkedUnread(mode: Mode, threadId: string): boolean;
  /**
   * This device read the thread after the host's rows last said it was marked
   * unread, and the host has not yet said otherwise. Without it a thread the
   * person just opened would keep reading unread until the next list read.
   */
  readSinceHostMark(mode: Mode, threadId: string): boolean;
  /**
   * Tells when a bridge above ran out on its own. The host's rows may have
   * answered while it still stood, and nothing else would draw the row again.
   */
  subscribe(listener: () => void): () => void;
  flush(): Promise<void>;
}

const MAX_RETRY_MS = 60_000;

const key = (mode: Mode, threadId: string): string => `${mode}:${threadId}`;

/**
 * Sends how far a person has read to the host that keeps it for them. A host
 * that does not share read state (an older one, or one where this device is a
 * guest) is never sent anything: the outbox stays closed until that host's
 * rows carry read state, and closes again when the host answers 404 or
 * `not-shared`.
 */
export function createThreadReadOutbox(options: ThreadReadOutboxOptions): ThreadReadOutbox {
  const delayMs = options.delayMs ?? 2_000;
  const pendingMarkTtlMs = options.pendingMarkTtlMs ?? 10_000;
  const now = options.now ?? Date.now;
  let shared = false;
  let timer: unknown;
  let sending: Promise<void> = Promise.resolve();
  const moves = new Map<string, { mode: Mode; threadId: string; sequence: number }>();
  const unsentMarks = new Map<string, { mode: Mode; threadId: string }>();
  const pendingMarks = new Map<string, number>();
  const readSinceMarks = new Map<string, number>();
  let failures = 0;
  const listeners = new Set<() => void>();
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  const watchExpiry = (): void => {
    if (listeners.size === 0 || expiryTimer !== undefined) return;
    const ends = [...pendingMarks.values(), ...readSinceMarks.values()].filter(Number.isFinite);
    if (ends.length === 0) return;
    expiryTimer = setTimeout(
      () => {
        expiryTimer = undefined;
        for (const marks of [pendingMarks, readSinceMarks]) {
          for (const [id, end] of marks) if (end <= now()) marks.delete(id);
        }
        for (const listener of listeners) listener();
        watchExpiry();
      },
      Math.max(0, Math.min(...ends) - now()),
    );
  };

  const cancelTimer = (): void => {
    if (timer === undefined) return;
    if (options.clearTimer !== undefined) options.clearTimer(timer);
    else clearTimeout(timer as ReturnType<typeof setTimeout>);
    timer = undefined;
  };
  const close = (): void => {
    shared = false;
    moves.clear();
    unsentMarks.clear();
    pendingMarks.clear();
    readSinceMarks.clear();
    cancelTimer();
    failures = 0;
  };
  const schedule = (afterMs: number = delayMs): void => {
    if (timer !== undefined) return;
    const run = (): void => {
      timer = undefined;
      void flush();
    };
    timer = options.setTimer?.(run, afterMs) ?? setTimeout(run, afterMs);
  };
  // A send that failed (a 503 while the host restarts, a dropped connection)
  // is tried again with a growing wait; otherwise a Mark unread would revert
  // on screen and never reach the host.
  const retryLater = (): void => {
    failures += 1;
    schedule(Math.min(delayMs * 2 ** failures, MAX_RETRY_MS));
  };

  async function drain(): Promise<void> {
    while (shared && (unsentMarks.size > 0 || moves.size > 0)) {
      const mark = unsentMarks.entries().next();
      if (mark.done !== true) {
        const [markKey, value] = mark.value;
        unsentMarks.delete(markKey);
        const outcome = await options.send({
          kind: "mark-unread",
          mode: value.mode,
          threadId: value.threadId,
        });
        if (outcome.kind === "recorded") {
          failures = 0;
          if (pendingMarks.has(markKey)) {
            pendingMarks.set(markKey, now() + pendingMarkTtlMs);
            watchExpiry();
          }
        } else if (outcome.kind === "failed") {
          unsentMarks.set(markKey, value);
          retryLater();
          return;
        } else {
          close();
        }
        continue;
      }
      const batch = [...moves.values()].slice(0, MAX_THREAD_READ_POSITIONS_PER_REQUEST);
      for (const move of batch) moves.delete(key(move.mode, move.threadId));
      const outcome = await options.send({
        kind: "read-through",
        positions: batch.map(({ mode, threadId, sequence }) => ({ mode, threadId, sequence })),
      });
      if (outcome.kind === "failed") {
        // A move that arrived while this one was out is further along; keep the larger.
        // A Mark unread made while it was out is newer than this read: sent
        // again after the mark, the read would clear it on the host.
        for (const move of batch) {
          if (unsentMarks.has(key(move.mode, move.threadId))) continue;
          const newer = moves.get(key(move.mode, move.threadId));
          if (newer === undefined || newer.sequence < move.sequence) {
            moves.set(key(move.mode, move.threadId), move);
          }
        }
        retryLater();
        return;
      }
      failures = 0;
      if (outcome.kind !== "recorded") close();
    }
  }

  function flush(): Promise<void> {
    cancelTimer();
    sending = sending.then(drain, drain);
    return sending;
  }

  return {
    setShared(next) {
      if (next) shared = true;
      else close();
    },
    moved(mode, threadId, sequence) {
      if (!shared) return;
      // Reading the thread again clears a Mark unread on the host.
      pendingMarks.delete(key(mode, threadId));
      readSinceMarks.set(key(mode, threadId), now() + pendingMarkTtlMs);
      watchExpiry();
      const held = moves.get(key(mode, threadId));
      if (held === undefined || held.sequence < sequence) {
        moves.set(key(mode, threadId), { mode, threadId, sequence });
      }
      schedule();
    },
    markedUnread(mode, threadId) {
      if (!shared) return;
      const id = key(mode, threadId);
      moves.delete(id);
      readSinceMarks.delete(id);
      unsentMarks.set(id, { mode, threadId });
      // Held until the host has it: the clock starts when the send succeeds.
      pendingMarks.set(id, Number.POSITIVE_INFINITY);
      void flush();
    },
    pendingMarkedUnread(mode, threadId) {
      const expiry = pendingMarks.get(key(mode, threadId));
      if (expiry === undefined) return false;
      if (expiry > now()) return true;
      pendingMarks.delete(key(mode, threadId));
      return false;
    },
    readSinceHostMark(mode, threadId) {
      const expiry = readSinceMarks.get(key(mode, threadId));
      if (expiry === undefined) return false;
      if (expiry > now()) return true;
      readSinceMarks.delete(key(mode, threadId));
      return false;
    },
    subscribe(listener) {
      listeners.add(listener);
      watchExpiry();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || expiryTimer === undefined) return;
        clearTimeout(expiryTimer);
        expiryTimer = undefined;
      };
    },
    flush,
  };
}
