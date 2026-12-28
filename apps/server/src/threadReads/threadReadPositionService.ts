import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  UtcTimestamp,
  type EventActor,
  type ThreadRoute,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  THREAD_READ_POSITION_AGGREGATE_TYPE,
  THREAD_READ_POSITION_EVENT_NAMES,
} from "@octant/contracts/thread-read-positions";
import {
  applyThreadReadThrough,
  NO_THREAD_READ,
  type ThreadReadState,
} from "@octant/domain/thread-read-policy";
import { ConcurrencyConflict, persistenceFailureMessage } from "../persistence/journalErrors";
import type { Journal } from "../persistence/journal";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeUtcTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/**
 * How long the host holds a person's read moves before journaling them. A
 * window that reads a thread on screen moves its position as the thread
 * grows; one event per thread every 5 s keeps the write load bounded. A crash
 * loses at most this much, and the clients' own stores still hold those moves.
 */
export const READ_POSITION_FLUSH_MS = 5_000;
/** Flushes at once when this many threads hold a move, so memory stays bounded. */
const MAX_PENDING_READ_POSITIONS = 5_000;

/** A read move as the route decoded it; the sequence's brand is the contract's, not this service's. */
export interface ThreadReadMove {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly sequence: number;
}

export type ThreadReadRecordOutcome =
  | { readonly status: "recorded"; readonly accepted: number }
  | { readonly status: "unavailable"; readonly message: string };

export interface ThreadReadPositionServiceOptions {
  readonly journal: Pick<Journal, "append" | "transaction" | "headSequence" | "aggregateVersions">;
  readonly readPositions: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
  readonly threadExists: (mode: ThreadRoute, threadId: string) => boolean;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly setTimer?: (run: () => void, delayMs: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onFlushed?: (modes: ReadonlyArray<ThreadRoute>) => void;
  readonly flushDelayMs?: number;
}

/**
 * What one thread's next flush journals: a read move, then a Mark unread when
 * the person marked it after reading. A read after a mark replaces both, since
 * a read clears the mark.
 */
interface PendingMove {
  readonly mode: ThreadRoute;
  readonly sequence: number | undefined;
  readonly markedUnread: boolean;
  readonly actor: EventActor;
}

/**
 * Keeps how far the host's own person has read each thread. Moves are held in
 * memory and journaled in one transaction per flush, a Mark unread included, so
 * a device that alternates reads and marks still appends at most one pair of
 * events per thread every flush delay. Who may call it is the route's
 * decision, not this class's.
 */
export class ThreadReadPositionService {
  readonly #options: ThreadReadPositionServiceOptions;
  readonly #versions = new Map<string, number>();
  readonly #pending = new Map<string, PendingMove>();
  #hydrated = false;
  #timer: unknown;

  constructor(options: ThreadReadPositionServiceOptions) {
    this.#options = options;
  }

  recordReadThrough(
    actor: EventActor,
    positions: ReadonlyArray<ThreadReadMove>,
  ): ThreadReadRecordOutcome {
    const head = this.#options.journal.headSequence();
    // One projection read per request: a 200-position batch must not re-read
    // every row of the mode for each position.
    const projected = new Map<ThreadRoute, ReadonlyMap<string, ThreadReadState>>();
    let accepted = 0;
    for (const position of positions) {
      const threadId = position.threadId;
      if (!this.#options.threadExists(position.mode, threadId)) continue;
      accepted += 1;
      const sequence = Math.min(position.sequence, head);
      if (
        applyThreadReadThrough(
          this.#current(this.#projectedFor(projected, position.mode), threadId),
          sequence,
        ) === "unchanged"
      )
        continue;
      const held = this.#pending.get(threadId);
      this.#pending.set(threadId, {
        mode: position.mode,
        sequence: Math.max(held?.sequence ?? 0, sequence),
        markedUnread: false,
        actor,
      });
    }
    if (this.#pending.size >= MAX_PENDING_READ_POSITIONS) {
      const flushed = this.flush();
      if (flushed.status === "unavailable") return flushed;
    } else if (this.#pending.size > 0) {
      this.#schedule();
    }
    return { status: "recorded", accepted };
  }

  markUnread(actor: EventActor, mode: ThreadRoute, threadId: string): ThreadReadRecordOutcome {
    if (!this.#options.threadExists(mode, threadId)) return { status: "recorded", accepted: 0 };
    const current = this.#current(this.#options.readPositions(mode), threadId);
    if (current.markedUnread) return { status: "recorded", accepted: 1 };
    // A move still held was made before this mark, so the flush journals it
    // first and the mark follows; the other order would clear the mark again.
    this.#pending.set(threadId, {
      mode,
      sequence: this.#pending.get(threadId)?.sequence,
      markedUnread: true,
      actor,
    });
    this.#schedule();
    return { status: "recorded", accepted: 1 };
  }

  /** The projected positions with the moves still held, so a read sees them at once. */
  positions(mode: ThreadRoute): ReadonlyMap<string, ThreadReadState> {
    const projected = this.#options.readPositions(mode);
    if (this.#pending.size === 0) return projected;
    const merged = new Map(projected);
    for (const [threadId, move] of this.#pending) {
      if (move.mode !== mode) continue;
      merged.set(threadId, withPending(merged.get(threadId) ?? NO_THREAD_READ, move));
    }
    return merged;
  }

  flush(): ThreadReadRecordOutcome {
    this.#cancelTimer();
    if (this.#pending.size === 0) return { status: "recorded", accepted: 0 };
    const moves = [...this.#pending];
    const written = this.#journalInTransaction(
      moves.flatMap(([threadId, move]) => [
        ...(move.sequence === undefined
          ? []
          : [
              {
                threadId,
                eventName: THREAD_READ_POSITION_EVENT_NAMES.readThrough,
                payload: { mode: move.mode, threadId, sequence: move.sequence },
                actor: move.actor,
              },
            ]),
        ...(move.markedUnread
          ? [
              {
                threadId,
                eventName: THREAD_READ_POSITION_EVENT_NAMES.markedUnread,
                payload: { mode: move.mode, threadId },
                actor: move.actor,
              },
            ]
          : []),
      ]),
    );
    if (written.status === "unavailable") {
      this.#schedule();
      return written;
    }
    // Only what was written leaves the queue: a move recorded while the
    // flush ran stays held for the next one.
    for (const [threadId, move] of moves) {
      if (this.#pending.get(threadId) === move) this.#pending.delete(threadId);
    }
    this.#options.onFlushed?.([...new Set(moves.map(([, move]) => move.mode))]);
    return { status: "recorded", accepted: moves.length };
  }

  close(): void {
    this.flush();
    this.#cancelTimer();
  }

  #projectedFor(
    cache: Map<ThreadRoute, ReadonlyMap<string, ThreadReadState>>,
    mode: ThreadRoute,
  ): ReadonlyMap<string, ThreadReadState> {
    const cached = cache.get(mode);
    if (cached !== undefined) return cached;
    const read = this.#options.readPositions(mode);
    cache.set(mode, read);
    return read;
  }

  #current(projected: ReadonlyMap<string, ThreadReadState>, threadId: string): ThreadReadState {
    const state = projected.get(threadId) ?? NO_THREAD_READ;
    const held = this.#pending.get(threadId);
    return held === undefined ? state : withPending(state, held);
  }

  #schedule(): void {
    if (this.#timer !== undefined) return;
    const run = (): void => {
      this.#timer = undefined;
      this.flush();
    };
    const delay = this.#options.flushDelayMs ?? READ_POSITION_FLUSH_MS;
    if (this.#options.setTimer !== undefined) {
      this.#timer = this.#options.setTimer(run, delay);
      return;
    }
    const timer = setTimeout(run, delay);
    timer.unref();
    this.#timer = timer;
  }

  #cancelTimer(): void {
    if (this.#timer === undefined) return;
    if (this.#options.clearTimer !== undefined) this.#options.clearTimer(this.#timer);
    else clearTimeout(this.#timer as ReturnType<typeof setTimeout>);
    this.#timer = undefined;
  }

  #hydrate(): void {
    this.#versions.clear();
    for (const { aggregateId, aggregateVersion } of this.#options.journal.aggregateVersions(
      THREAD_READ_POSITION_AGGREGATE_TYPE,
    )) {
      this.#versions.set(aggregateId, aggregateVersion);
    }
    this.#hydrated = true;
  }

  #journalInTransaction(
    writes: ReadonlyArray<{
      readonly threadId: string;
      readonly eventName: string;
      readonly payload: Record<string, unknown>;
      readonly actor: EventActor;
    }>,
  ):
    | { readonly status: "recorded" }
    | { readonly status: "unavailable"; readonly message: string } {
    if (!this.#hydrated) this.#hydrate();
    for (let attempt = 0; ; attempt += 1) {
      try {
        const next = new Map<string, number>();
        this.#options.journal.transaction(() => {
          for (const write of writes) {
            const version = next.get(write.threadId) ?? this.#versions.get(write.threadId) ?? 0;
            this.#options.journal.append({
              aggregate: {
                aggregateType: THREAD_READ_POSITION_AGGREGATE_TYPE,
                aggregateId: decodeAggregateId(write.threadId),
              },
              expectedVersion: decodeAggregateVersion(version),
              events: [
                {
                  eventId: decodeEventId(this.#options.uuid()),
                  eventName: decodeEventName(write.eventName),
                  eventVersion: 1,
                  correlationId: decodeCorrelationId(this.#options.uuid()),
                  actor: write.actor,
                  occurredAt: decodeUtcTimestamp(this.#options.clock()),
                  payload: write.payload,
                },
              ],
            });
            next.set(write.threadId, version + 1);
          }
        });
        for (const [threadId, version] of next) this.#versions.set(threadId, version);
        return { status: "recorded" };
      } catch (error) {
        // Another writer of the aggregate moved its version: re-read once.
        if (error instanceof ConcurrencyConflict && attempt === 0) {
          this.#hydrate();
          continue;
        }
        return {
          status: "unavailable",
          message: persistenceFailureMessage(error, "Read positions are unavailable."),
        };
      }
    }
  }
}

function withPending(state: ThreadReadState, held: PendingMove): ThreadReadState {
  const moved = held.sequence === undefined ? state : applyThreadReadThrough(state, held.sequence);
  const base = moved === "unchanged" ? state : moved;
  return held.markedUnread ? { readThrough: base.readThrough, markedUnread: true } : base;
}
