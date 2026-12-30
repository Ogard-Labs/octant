import { randomUUID } from "node:crypto";
import type { ProviderConnection } from "@octant/provider-sdk";
import {
  decodeUtcTimestamp,
  MAX_THREAD_TASKS_PER_TURN,
  type MachineChangeTopic,
  type ProviderInstanceId,
  type ProviderSessionId,
  type ProviderRuntimeEvent,
  type ThreadLiveStep,
  type ThreadTurnProgress,
  type ThreadMessageQueueSnapshot,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  liveTurnStep,
  observeLiveTurn,
  startLiveTurn,
  type LiveTurnState,
} from "@octant/domain/live-turn-policy";

export interface LiveTurnMcpServerAttachment {
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly packageName: string;
  readonly serverName: string;
  readonly source: "explicit" | "project-pin" | "inherited";
  readonly runtimeAtStart: "live-connected" | "cached-deferred";
  readonly toolNames: ReadonlyArray<string>;
}

/** Immutable snapshot of MCP servers and tools attached when a turn began. */
export interface LiveTurnMcpSnapshot {
  readonly turnStartedAt: UtcTimestamp;
  readonly servers: ReadonlyArray<LiveTurnMcpServerAttachment>;
}

/** What a navigation row may carry about a thread whose turn is running. */
export interface LiveTurnFacts {
  readonly turnStartedAt: UtcTimestamp;
  readonly liveStep?: ThreadLiveStep;
  readonly turnProgress?: ThreadTurnProgress;
}

/**
 * The provider connection a running turn holds, so the host can act on that
 * one turn without starting another: stop one subagent the runtime started,
 * or steer a finished child's result in.
 */
export interface LiveTurnConnection {
  readonly connection: ProviderConnection;
  readonly sessionId: ProviderSessionId;
  readonly providerInstanceId: ProviderInstanceId;
  /**
   * Whether a child's result steered in mid-turn is covered by the thread's
   * journaled outside-content mark alone. Every approval gate reads that mark
   * when it decides, so a later tool in the turn acts tainted; a turn whose
   * runtime chose its own approval reviewer while the thread was unmarked
   * keeps that reviewer for the rest of the turn, so it takes no steered
   * result and the result waits for the next turn instead.
   */
  readonly takesSteeredResults: boolean;
}

/**
 * The runner's handle on one thread's turn. A runner calls `begin` when it
 * starts, `observe` for every provider event, and `end` when the turn is over
 * whatever its outcome.
 */
export interface LiveTurnTracker {
  begin(startedAt: string): void;
  observe(event: ProviderRuntimeEvent): void;
  /** Records the connection the turn acquired; it is forgotten at `end`. */
  connect(connection: LiveTurnConnection): void;
  /**
   * Freezes the immutable MCP connector/tool attachment snapshot for this turn
   * once it starts. Later Project override edits or disconnects never mutate it.
   */
  setMcpSnapshot?(servers: ReadonlyArray<LiveTurnMcpServerAttachment>): void;
  /**
   * The runtime accepted the turn's prompt: the connection's `send` returned.
   * A runtime takes a person's note from here on, even before it says anything.
   */
  promptSent(): void;
  /** Only a successfully completed turn may leave questions for the next message. */
  end(outcome?: "completed" | "stopped"): void;
}

export interface LiveTurnRegistryOptions {
  /**
   * Told that a topic's navigation read is out of date. A live step is not a
   * journal event, so nothing else would invalidate the sidebar for it: the
   * host's navigation reads follow the change feed, not a timer.
   */
  readonly onChanged?: (topic: MachineChangeTopic) => void;
  /** How long changes to one topic are held back and merged into a single notice. */
  readonly coalesceMs?: number;
  /**
   * Told on the tick after a turn ends, in any mode, so the batched search
   * views apply its last reply text without waiting for their timer.
   */
  readonly onTurnEnded?: () => void;
}

const DEFAULT_COALESCE_MS = 250;

interface LiveTurn {
  readonly owner: symbol;
  readonly topic: MachineChangeTopic;
  readonly startedAt: UtcTimestamp;
  state: LiveTurnState;
  completedSteps: number;
  tasks?: Map<string, boolean>;
  replacements?: Map<string, boolean>;
  connection?: LiveTurnConnection;
  mcpSnapshot?: LiveTurnMcpSnapshot;
  /** Whether the runtime has the turn's prompt: it was sent, or it answered. */
  answering?: true;
  /** Messages from a paired device this turn took, or is being asked to take. */
  deviceMessages: number;
  /** Messages the person wrote to the thread since this turn began. */
  personMessages: number;
}

function progress(turn: LiveTurn): ThreadTurnProgress | undefined {
  if (turn.tasks?.size) {
    let completed = 0;
    for (const done of turn.tasks.values()) if (done) completed++;
    return { completed, total: turn.tasks.size };
  }
  return turn.completedSteps > 0 ? { completed: turn.completedSteps } : undefined;
}

/** A restated plan can replace even a full list. Keep ids and completion bits only. */
function observeProgress(turn: LiveTurn, event: ProviderRuntimeEvent): boolean {
  if (event.kind === "tool-success") {
    turn.completedSteps++;
    return !turn.tasks?.size;
  }
  if (event.kind === "task-progress") {
    const tasks = (turn.tasks ??= new Map());
    const completed = event.status === "completed";
    if (!tasks.has(event.taskId) && tasks.size >= MAX_THREAD_TASKS_PER_TURN) {
      const replacements = (turn.replacements ??= new Map());
      if (replacements.size < MAX_THREAD_TASKS_PER_TURN || replacements.has(event.taskId))
        replacements.set(event.taskId, completed);
      return false;
    }
    if (tasks.get(event.taskId) === completed) return false;
    tasks.set(event.taskId, completed);
    return true;
  }
  if (event.kind !== "task-list") return false;
  const next = new Map<string, boolean>();
  for (const id of event.taskIds) {
    const done = turn.tasks?.get(id) ?? turn.replacements?.get(id);
    if (done !== undefined) next.set(id, done);
    if (next.size === MAX_THREAD_TASKS_PER_TURN) break;
  }
  const before = progress(turn);
  turn.tasks = next;
  delete turn.replacements;
  const after = progress(turn);
  return before?.completed !== after?.completed || before?.total !== after?.total;
}

/**
 * Process-local record of what each running turn is doing, for the Chat, Work,
 * and Code navigation reads.
 *
 * It is deliberately not journaled: a turn that was running when the host
 * stopped is reconciled to interrupted on restart, so there is nothing live to
 * rebuild, and a step line that survived a restart would describe a process
 * that no longer exists. An entry lives only between `begin` and `end`, and a
 * tracker only ever touches the entry it began, so a late `end` from an older
 * turn cannot erase the turn that replaced it.
 */
export class LiveTurnRegistry {
  // The words stay in the reply. The shortcut for sending an ordinary
  // answer is ephemeral, like the live connection, but survives completion.
  readonly #offers = new Map<
    string,
    {
      readonly topic: MachineChangeTopic;
      readonly provider: string;
      readonly pending: Array<NonNullable<ThreadMessageQueueSnapshot["question"]>>;
    }
  >();
  readonly #turns = new Map<string, LiveTurn>();
  readonly #onChanged: ((topic: MachineChangeTopic) => void) | undefined;
  readonly #onTurnEnded: (() => void) | undefined;
  readonly #coalesceMs: number;
  readonly #pending = new Map<MachineChangeTopic, ReturnType<typeof setTimeout>>();
  readonly #progressListeners = new Set<() => void>();
  readonly #progressChanged = new Set<MachineChangeTopic>();

  /** Work can report task changes without a journal append. Share the navigation cadence. */
  subscribeProgress(listener: () => void): () => void {
    this.#progressListeners.add(listener);
    return () => this.#progressListeners.delete(listener);
  }

  constructor(options: LiveTurnRegistryOptions = {}) {
    this.#onChanged = options.onChanged;
    this.#onTurnEnded = options.onTurnEnded;
    this.#coalesceMs = options.coalesceMs ?? DEFAULT_COALESCE_MS;
  }

  /**
   * A tool-heavy turn can change its step many times a second, and every notice
   * costs each client a navigation read, so the notices are merged: one goes
   * out after the first change, carrying whatever the step has become by then.
   */
  #changed(topic: MachineChangeTopic): void {
    if (this.#pending.has(topic) || (!this.#onChanged && !this.#progressListeners.size)) return;
    const timer = setTimeout(() => {
      this.#pending.delete(topic);
      this.#onChanged?.(topic);
      if (this.#progressChanged.delete(topic)) {
        for (const listener of this.#progressListeners) listener();
      }
    }, this.#coalesceMs);
    timer.unref?.();
    this.#pending.set(topic, timer);
  }

  /** How many turns run on this host now, for the load level other members read. */
  count(): number {
    return this.#turns.size;
  }

  hasQuestion(threadId: string): boolean {
    return this.#offers.has(threadId);
  }

  question(threadId: string, mode: string, provider: string) {
    const offer = this.#offers.get(threadId);
    return offer?.topic === `${mode}-navigation` && offer.provider === provider
      ? offer.pending[0]
      : undefined;
  }

  closeQuestion(threadId: string, id: string): void {
    const offer = this.#offers.get(threadId);
    if (offer?.pending[0]?.id !== id) return;
    offer.pending.shift();
    if (offer.pending.length === 0) this.#offers.delete(threadId);
    this.#changed("thread-message-queue");
  }

  forgetQuestions(threadId: string): void {
    if (this.#offers.delete(threadId)) this.#changed("thread-message-queue");
  }

  tracker(threadId: string, topic: MachineChangeTopic): LiveTurnTracker {
    const owner = Symbol(threadId);
    const own = (): LiveTurn | undefined => {
      const turn = this.#turns.get(threadId);
      return turn?.owner === owner ? turn : undefined;
    };
    return {
      begin: (startedAt) => {
        // A start time that is not a timestamp is not one the row can show, so
        // the turn simply goes unreported rather than failing to run.
        try {
          const decoded = decodeUtcTimestamp(startedAt);
          this.forgetQuestions(threadId);
          this.#turns.set(threadId, {
            owner,
            topic,
            startedAt: decoded,
            state: startLiveTurn(decoded),
            completedSteps: 0,
            deviceMessages: 0,
            personMessages: 0,
          });
        } catch {
          this.#turns.delete(threadId);
        }
        this.#changed(topic);
      },
      observe: (event) => {
        const turn = own();
        if (turn === undefined) return;
        if (turn.connection !== undefined) turn.answering = true;
        if (event.kind === "user-input-offer") {
          const provider = String(event.instanceId);
          const current = this.#offers.get(threadId);
          const pending = current?.provider === provider ? current.pending : [];
          pending.push({ id: randomUUID(), questions: event.questions });
          this.#offers.set(threadId, { topic, provider, pending });
          this.#changed("thread-message-queue");
          return;
        }
        if (event.kind === "failed" || event.kind === "interrupted") this.forgetQuestions(threadId);
        if (observeProgress(turn, event)) {
          this.#progressChanged.add(topic);
          this.#changed(topic);
        }
        // Text deltas arrive many times a second and never move the step; the
        // fold hands back the same state for them, so they cost one comparison.
        const next = observeLiveTurn(turn.state, event);
        if (next === turn.state) return;
        const moved =
          JSON.stringify(liveTurnStep(next)) !== JSON.stringify(liveTurnStep(turn.state));
        turn.state = next;
        if (moved) this.#changed(topic);
      },
      connect: (connection) => {
        const turn = own();
        if (turn !== undefined) turn.connection = connection;
      },
      setMcpSnapshot: (servers) => {
        const turn = own();
        if (turn === undefined || turn.mcpSnapshot !== undefined) return;
        turn.mcpSnapshot = Object.freeze({
          turnStartedAt: turn.startedAt,
          servers: Object.freeze(
            servers.map((server) =>
              Object.freeze({
                ...server,
                toolNames: Object.freeze([...server.toolNames]),
              }),
            ),
          ),
        });
      },
      promptSent: () => {
        const turn = own();
        if (turn?.connection !== undefined) turn.answering = true;
      },
      end: (outcome) => {
        if (own() === undefined) return;
        this.#turns.delete(threadId);
        if (outcome !== "completed") this.forgetQuestions(threadId);
        this.#changed(topic);
        const onTurnEnded = this.#onTurnEnded;
        if (onTurnEnded !== undefined) setImmediate(onTurnEnded);
      },
    };
  }

  /** The connection of the thread's running turn, once the turn acquired one. */
  connection(threadId: string): LiveTurnConnection | undefined {
    return this.#turns.get(threadId)?.connection;
  }

  /**
   * The connection of the thread's running turn once its runtime has its
   * prompt: `send` returned, or the runtime answered with an event (every
   * event a runner observes follows the send). A runner records the
   * connection before it opens the session and sends the prompt, and a
   * runtime refuses a person's note until the prompt is open, so a note
   * offered sooner is not refused for good, just offered again later. A
   * runtime that stays silent through its first request (the Octant Harness
   * waiting on the model) still takes a note once the prompt is sent.
   */
  answeringConnection(threadId: string): LiveTurnConnection | undefined {
    const turn = this.#turns.get(threadId);
    return turn?.answering === true ? turn.connection : undefined;
  }

  /**
   * Holds the thread's running turn to what a paired device's own turn may do,
   * for the rest of that turn. It is set before the runtime is asked to take
   * the device's message, so no tool only a window's turn has can act on it;
   * the answer lifts the hold again when the runtime did not take it. Undefined
   * with no turn running. Like the turn, it lives in memory alone.
   */
  holdToDevice(threadId: string): (() => void) | undefined {
    const turn = this.#turns.get(threadId);
    if (turn === undefined) return undefined;
    turn.deviceMessages++;
    let held = true;
    return () => {
      if (held) turn.deviceMessages--;
      held = false;
    };
  }

  /** Whether the running turn carries a paired device's message sent into it. */
  heldToDevice(threadId: string): boolean {
    return (this.#turns.get(threadId)?.deviceMessages ?? 0) > 0;
  }

  /** The person wrote to the thread, for the turn it is running or its next one. */
  personWrote(threadId: string): void {
    const turn = this.#turns.get(threadId);
    if (turn !== undefined) turn.personMessages++;
  }

  /**
   * How many messages the person wrote since the thread's running turn began,
   * so a tool that keeps the turn waiting can stop for them. A runtime shows
   * its agent a message only once the tool call it is in returns.
   */
  personMessages(threadId: string): number {
    return this.#turns.get(threadId)?.personMessages ?? 0;
  }

  /** The immutable MCP attachment snapshot frozen when the thread's running turn started. */
  mcpSnapshot(threadId: string): LiveTurnMcpSnapshot | undefined {
    return this.#turns.get(threadId)?.mcpSnapshot;
  }

  /** The thread's live-turn facts, or nothing when no turn is running. */
  read(threadId: string): LiveTurnFacts | undefined {
    const turn = this.#turns.get(threadId);
    if (turn === undefined) return undefined;
    const step = liveTurnStep(turn.state);
    const turnProgress = progress(turn);
    return {
      turnStartedAt: turn.startedAt,
      ...(turnProgress === undefined ? {} : { turnProgress }),
      ...(step === undefined ? {} : { liveStep: step }),
    };
  }

  /** Every turn currently running, by thread id and mode topic. */
  activeEntries(): ReadonlyArray<{
    readonly threadId: string;
    readonly topic: MachineChangeTopic;
  }> {
    const entries: Array<{ readonly threadId: string; readonly topic: MachineChangeTopic }> = [];
    for (const [threadId, turn] of this.#turns) {
      entries.push({ threadId, topic: turn.topic });
    }
    return entries;
  }
}
