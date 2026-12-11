import {
  MAX_AGENT_RUN_CONVERSATION_BYTES,
  MAX_AGENT_RUN_CONVERSATION_ENTRIES,
  MAX_AGENT_RUN_CONVERSATION_ENTRY_CHARACTERS,
  type AgentRunConversationEntry,
  type AgentRunConversationTool,
  type ProviderChildActivityEvent,
  type AgentRunConversationReadStatus,
  type AgentRunId,
  type UtcTimestamp,
} from "@octant/contracts";

const encoder = new TextEncoder();

export interface AgentRunLiveConversationSnapshot {
  readonly status: AgentRunConversationReadStatus;
  readonly entries: ReadonlyArray<AgentRunConversationEntry>;
  readonly truncated: boolean;
  readonly staleReason?: string;
}

export interface AgentRunLiveConversationPersistence {
  readonly read: (runId: AgentRunId) => AgentRunLiveConversationSnapshot | undefined;
  readonly write: (runId: AgentRunId, snapshot: AgentRunLiveConversationSnapshot) => void;
  readonly clear: (runId: AgentRunId) => void;
}

interface ConversationState {
  status: "live" | "complete" | "stale";
  entries: AgentRunConversationEntry[];
  nextSequence: number;
  bytes: number;
  truncated: boolean;
  staleReason?: string;
}

interface ConversationSubscriber {
  readonly runId: AgentRunId;
  afterSequence: number;
  readonly queue: AgentRunLiveConversationSnapshot[];
  readonly signal: AbortSignal;
  readonly onAbort: () => void;
  resolve: (() => void) | undefined;
  closed: boolean;
}

const MAX_SUBSCRIBERS_PER_RUN = 8;
const MAX_PENDING_SUBSCRIBER_UPDATES = 32;
/** Cap retained terminal snapshots in memory when backed by purgeable persistence. */
const MAX_CACHED_PERSISTED_RUNS = 64;

/**
 * Bounded child display history with optional purgeable persistence. Live
 * subscription state remains process-local; persisted output never proves
 * execution is live or replaces the journaled AgentRun completion record.
 */
export class AgentRunLiveConversationStore {
  readonly #runs = new Map<AgentRunId, ConversationState>();
  readonly #subscribers = new Map<AgentRunId, Set<ConversationSubscriber>>();
  readonly #lastPersistedAt = new Map<AgentRunId, number>();
  readonly #persistTimers = new Map<AgentRunId, ReturnType<typeof setTimeout>>();
  #closed = false;
  readonly #persistence: AgentRunLiveConversationPersistence | undefined;
  readonly #persistThrottleMs: number;

  constructor(options?: {
    readonly persistence?: AgentRunLiveConversationPersistence;
    /** Coalesce rapid streaming persistence writes during a live run (0 = immediate). */
    readonly persistThrottleMs?: number;
  }) {
    this.#persistence = options?.persistence;
    this.#persistThrottleMs = Math.max(0, options?.persistThrottleMs ?? 0);
  }

  begin(runId: AgentRunId, options?: { readonly resume?: boolean }): void {
    if (this.#closed) return;
    if (options?.resume === true) {
      const previous = this.#state(runId);
      if (previous !== undefined) {
        previous.status = "live";
        delete previous.staleReason;
        this.#persist(runId);
        return;
      }
    }
    this.clear(runId);
    this.#runs.set(runId, {
      status: "live",
      entries: [],
      nextSequence: 1,
      bytes: 2,
      truncated: false,
    });
    this.#persist(runId);
  }

  appendText(runId: AgentRunId, text: string, occurredAt: UtcTimestamp): void {
    this.#append(runId, text, occurredAt, "assistant");
  }

  appendStatus(runId: AgentRunId, text: string, occurredAt: UtcTimestamp): boolean {
    return this.#append(runId, text, occurredAt, "status");
  }

  /**
   * A tool step the child took: its start and its finish are each an entry,
   * and a reader folds the finish into the start by call id. The start keeps
   * its place, so a step reads where it began both live and in a later
   * snapshot, even when a reply arrived while it ran.
   */
  appendTool(
    runId: AgentRunId,
    tool: AgentRunConversationTool,
    occurredAt: UtcTimestamp,
    generation: number,
  ): void {
    if (this.#closed) return;
    const state = this.#state(runId);
    if (state === undefined || state.status !== "live") return;
    const entry: AgentRunConversationEntry = {
      sequence: state.nextSequence++,
      kind: "tool",
      text: tool.summary ?? tool.toolName,
      occurredAt,
      generation,
      tool,
    };
    state.entries.push(entry);
    state.bytes += entryBytes(entry);
    this.#trim(state);
    this.#publish(runId);
  }

  appendChildActivity(
    runId: AgentRunId,
    event: ProviderChildActivityEvent,
    generation: number,
  ): void {
    const state = this.#state(runId);
    if (state === undefined || state.status !== "live" || this.#closed) return;
    const boundedEvent = { ...event, summary: event.summary.slice(0, 512) };
    if (boundedEvent.summary.length < event.summary.length) state.truncated = true;
    if (
      state.entries.some(
        (entry) =>
          entry.childActivity?.instanceId === event.instanceId &&
          entry.childActivity.sessionId === event.sessionId &&
          entry.childActivity.sequence === event.sequence &&
          JSON.stringify(entry.childActivity) === JSON.stringify(boundedEvent),
      )
    )
      return;
    const entry: AgentRunConversationEntry = {
      sequence: state.nextSequence++,
      kind: "status",
      text: event.summary.slice(0, 512),
      occurredAt: event.occurredAt,
      generation,
      childActivity: boundedEvent,
    };
    state.entries.push(entry);
    state.bytes += entryBytes(entry);
    this.#trim(state);
    this.#publish(runId);
  }

  #append(
    runId: AgentRunId,
    text: string,
    occurredAt: UtcTimestamp,
    kind: AgentRunConversationEntry["kind"],
  ): boolean {
    if (this.#closed) return false;
    const state = this.#state(runId);
    if (state === undefined || state.status !== "live") return false;
    const bounded = takeUtf8Prefix(text, MAX_AGENT_RUN_CONVERSATION_ENTRY_CHARACTERS);
    if (bounded.trim().length === 0) return false;
    if (bounded.length < text.length) state.truncated = true;
    const entry: AgentRunConversationEntry = {
      sequence: state.nextSequence,
      kind,
      text: bounded,
      occurredAt,
    };
    state.nextSequence += 1;
    state.entries.push(entry);
    state.bytes += entryBytes(entry);
    this.#trim(state);
    this.#publish(runId);
    return true;
  }

  complete(runId: AgentRunId): void {
    const state = this.#state(runId);
    if (state?.status === "live") {
      state.status = "complete";
      this.#publish(runId, true);
      this.#evictCompleted();
    }
  }

  markStale(runId: AgentRunId, reason: string): void {
    const state = this.#state(runId);
    if (state === undefined) {
      this.#runs.set(runId, {
        status: "stale",
        entries: [],
        nextSequence: 1,
        bytes: 2,
        truncated: false,
        staleReason: boundReason(reason),
      });
      this.#persistNow(runId);
      this.#evictCompleted();
      return;
    }
    state.status = "stale";
    state.staleReason = boundReason(reason);
    this.#publish(runId, true);
    this.#evictCompleted();
  }

  read(input: {
    readonly runId: AgentRunId;
    readonly afterSequence?: number;
  }): AgentRunLiveConversationSnapshot | undefined {
    const state = this.#state(input.runId);
    if (state === undefined) return undefined;
    const entries =
      input.afterSequence === undefined
        ? state.entries
        : state.entries.filter((entry) => {
            const afterSequence = input.afterSequence;
            return afterSequence !== undefined && entry.sequence > afterSequence;
          });
    return {
      status: state.status,
      entries: [...entries],
      truncated: state.truncated,
      ...(state.staleReason === undefined ? {} : { staleReason: state.staleReason }),
    };
  }

  clear(runId: AgentRunId): void {
    this.#cancelPersistTimer(runId);
    this.#lastPersistedAt.delete(runId);
    this.#runs.delete(runId);
    this.#persistence?.clear(runId);
    const subscribers = this.#subscribers.get(runId);
    if (subscribers === undefined) return;
    for (const subscriber of subscribers) {
      subscriber.closed = true;
      subscriber.resolve?.();
    }
    this.#subscribers.delete(runId);
  }

  /**
   * Host shutdown must abort live transcripts without waiting for HTTP to
   * drain. Open NDJSON subscribers keep connections alive; Git observations
   * still have to stop immediately.
   */
  close(): void {
    this.#closed = true;
    for (const [runId, state] of this.#runs) {
      if (state.status === "live") {
        this.markStale(runId, "The host is shutting down.");
      } else if (this.#persistTimers.has(runId)) {
        this.#persistNow(runId);
      }
    }
    for (const timer of this.#persistTimers.values()) clearTimeout(timer);
    this.#persistTimers.clear();
    for (const subscribers of this.#subscribers.values()) {
      for (const subscriber of subscribers) {
        subscriber.closed = true;
        subscriber.resolve?.();
      }
    }
    this.#subscribers.clear();
  }

  /**
   * Subscribe to one process-local child transcript. The first yielded value
   * is a bounded snapshot after the requested cursor; later values are
   * incremental snapshots published by append/terminal transitions. The
   * subscriber is removed on abort, completion, or generator cancellation.
   */
  async *subscribe(input: {
    readonly runId: AgentRunId;
    readonly afterSequence?: number;
    readonly signal: AbortSignal;
  }): AsyncGenerator<AgentRunLiveConversationSnapshot> {
    if (this.#closed) return;
    const state = this.#state(input.runId);
    if (state === undefined || input.signal.aborted) return;
    const subscribers = this.#subscribers.get(input.runId) ?? new Set();
    if (subscribers.size >= MAX_SUBSCRIBERS_PER_RUN) {
      yield {
        status: "stale",
        entries: [],
        truncated: false,
        staleReason: "Live child transcript has reached its subscriber limit; reconnect later.",
      };
      return;
    }
    const initial = this.read(input);
    if (initial === undefined) return;
    const subscriber: ConversationSubscriber = {
      runId: input.runId,
      afterSequence: input.afterSequence ?? 0,
      queue: [initial],
      signal: input.signal,
      onAbort: () => {
        subscriber.closed = true;
        subscriber.resolve?.();
      },
      resolve: undefined,
      closed: false,
    };
    const lastInitialSequence = initial.entries.at(-1)?.sequence;
    if (lastInitialSequence !== undefined) subscriber.afterSequence = lastInitialSequence;
    subscribers.add(subscriber);
    this.#subscribers.set(input.runId, subscribers);
    input.signal.addEventListener("abort", subscriber.onAbort, { once: true });
    try {
      for (;;) {
        if ((subscriber.closed && subscriber.queue.length === 0) || input.signal.aborted) return;
        const next = subscriber.queue.shift();
        if (next !== undefined) {
          yield next;
          if (next.status !== "live") return;
          continue;
        }
        await new Promise<void>((resolve) => {
          subscriber.resolve = resolve;
        });
        subscriber.resolve = undefined;
      }
    } finally {
      input.signal.removeEventListener("abort", subscriber.onAbort);
      subscriber.closed = true;
      subscribers.delete(subscriber);
      if (subscribers.size === 0) this.#subscribers.delete(input.runId);
    }
  }

  #state(runId: AgentRunId): ConversationState | undefined {
    const cached = this.#runs.get(runId);
    if (cached !== undefined) return cached;
    const stored = this.#persistence?.read(runId);
    if (stored === undefined) return undefined;
    const state: ConversationState = {
      status: stored.status === "complete" ? "complete" : "stale",
      entries: [...stored.entries],
      nextSequence: (stored.entries.at(-1)?.sequence ?? 0) + 1,
      bytes: stored.entries.reduce((bytes, entry) => bytes + entryBytes(entry), 2),
      truncated: stored.truncated,
      ...(stored.status === "complete"
        ? {}
        : {
            staleReason:
              stored.staleReason ??
              "The host restarted. This saved conversation does not confirm a live session.",
          }),
    };
    this.#runs.set(runId, state);
    this.#evictCompleted();
    return state;
  }

  #persist(runId: AgentRunId): void {
    this.#persistNow(runId);
  }

  #persistNow(runId: AgentRunId): void {
    this.#cancelPersistTimer(runId);
    if (this.#persistence === undefined) return;
    const snapshot = this.read({ runId });
    if (snapshot !== undefined) {
      this.#persistence.write(runId, snapshot);
      this.#lastPersistedAt.set(runId, Date.now());
    }
  }

  #schedulePersist(runId: AgentRunId): void {
    if (this.#persistence === undefined) return;
    if (this.#persistThrottleMs <= 0) {
      this.#persistNow(runId);
      return;
    }
    const now = Date.now();
    const last = this.#lastPersistedAt.get(runId) ?? 0;
    const remaining = this.#persistThrottleMs - (now - last);
    if (remaining <= 0) {
      this.#persistNow(runId);
      return;
    }
    if (this.#persistTimers.has(runId)) return;
    const timer = setTimeout(() => {
      this.#persistTimers.delete(runId);
      if (this.#runs.has(runId)) this.#persistNow(runId);
    }, remaining);
    timer.unref?.();
    this.#persistTimers.set(runId, timer);
  }

  #cancelPersistTimer(runId: AgentRunId): void {
    const timer = this.#persistTimers.get(runId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.#persistTimers.delete(runId);
  }

  #evictCompleted(): void {
    if (this.#persistence === undefined || this.#runs.size <= MAX_CACHED_PERSISTED_RUNS) return;
    for (const [runId, state] of this.#runs) {
      if (this.#runs.size <= MAX_CACHED_PERSISTED_RUNS) break;
      if (state.status === "live") continue;
      if ((this.#subscribers.get(runId)?.size ?? 0) > 0) continue;
      if (this.#persistTimers.has(runId)) continue;
      this.#runs.delete(runId);
      this.#lastPersistedAt.delete(runId);
    }
  }

  #trim(state: ConversationState): void {
    while (
      state.entries.length > MAX_AGENT_RUN_CONVERSATION_ENTRIES ||
      state.bytes > MAX_AGENT_RUN_CONVERSATION_BYTES
    ) {
      const removed = state.entries.shift();
      if (removed === undefined) break;
      state.bytes -= entryBytes(removed);
      state.truncated = true;
    }
  }

  #publish(runId: AgentRunId, immediatePersist = false): void {
    if (immediatePersist) this.#persistNow(runId);
    else this.#schedulePersist(runId);
    const subscribers = this.#subscribers.get(runId);
    if (subscribers === undefined || subscribers.size === 0) return;
    for (const subscriber of subscribers) {
      if (subscriber.closed) continue;
      const snapshot = this.read({ runId, afterSequence: subscriber.afterSequence });
      if (snapshot === undefined) {
        subscriber.closed = true;
      } else {
        const lastSequence = snapshot.entries.at(-1)?.sequence;
        if (lastSequence !== undefined) subscriber.afterSequence = lastSequence;
        // Do not queue empty live deltas. Terminal snapshots are meaningful
        // even without entries and are therefore always delivered.
        if (snapshot.entries.length > 0 || snapshot.status !== "live") {
          if (subscriber.queue.length >= MAX_PENDING_SUBSCRIBER_UPDATES) {
            subscriber.queue.length = 0;
            subscriber.queue.push({
              ...snapshot,
              status: "stale",
              staleReason: "Live child transcript consumer fell behind; reconnect to continue.",
            });
            subscriber.closed = true;
            subscriber.resolve?.();
            continue;
          }
          subscriber.queue.push(snapshot);
        }
      }
      subscriber.resolve?.();
    }
  }
}

function entryBytes(entry: AgentRunConversationEntry): number {
  return encoder.encode(JSON.stringify(entry)).byteLength + 1;
}

function takeUtf8Prefix(value: string, maxCharacters: number): string {
  let bounded = value.slice(0, maxCharacters);
  while (
    bounded.length > 0 &&
    encoder.encode(JSON.stringify({ text: bounded })).byteLength > MAX_AGENT_RUN_CONVERSATION_BYTES
  ) {
    bounded = bounded.slice(0, Math.max(0, bounded.length - 256));
  }
  return bounded;
}

function boundReason(value: string): string {
  const trimmed = value.trim();
  return trimmed.length === 0 ? "Live child conversation is stale." : trimmed.slice(0, 512);
}
