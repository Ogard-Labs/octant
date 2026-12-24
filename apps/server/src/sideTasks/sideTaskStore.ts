import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  MAX_OPEN_SIDE_TASKS,
  MAX_SIDE_TASK_VIEW_ENTRIES,
  MAX_STARTED_SIDE_TASK_RECEIPTS,
  SideTaskAgentStarted,
  SideTaskContinuedHere,
  SideTaskContinuationRefused,
  SideTaskDismissed,
  SideTaskOffer,
  SideTaskStarted,
  THREAD_SIDE_TASKS_AGGREGATE_TYPE,
  THREAD_SIDE_TASK_EVENT_NAMES,
  decodeThreadSideTasks,
  type AgentRun,
  type SideTask,
  type ThreadSideTasks,
} from "@octant/contracts";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export function registerSideTaskEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(THREAD_SIDE_TASK_EVENT_NAMES.offered, 1, SideTaskOffer)
    .register(THREAD_SIDE_TASK_EVENT_NAMES.started, 1, SideTaskStarted)
    .register(THREAD_SIDE_TASK_EVENT_NAMES.agentStarted, 1, SideTaskAgentStarted)
    .register(THREAD_SIDE_TASK_EVENT_NAMES.dismissed, 1, SideTaskDismissed)
    .register(THREAD_SIDE_TASK_EVENT_NAMES.continuationRefused, 1, SideTaskContinuationRefused)
    .register(THREAD_SIDE_TASK_EVENT_NAMES.continuedHere, 1, SideTaskContinuedHere);
}

/**
 * What settles an offer. `agent-started` is the start a person makes now: an
 * agent of the offering thread. `started` is the thread a start created before
 * side tasks ran as agents; it is still applied so those journals replay.
 */
export type SideTaskSettlement =
  | { readonly kind: "agent-started"; readonly payload: SideTaskAgentStarted }
  | { readonly kind: "started"; readonly payload: SideTaskStarted }
  | { readonly kind: "continued-here"; readonly payload: SideTaskContinuedHere }
  | { readonly kind: "continuation-refused"; readonly payload: SideTaskContinuationRefused }
  | { readonly kind: "dismissed"; readonly payload: SideTaskDismissed };

const SETTLEMENT_EVENT_NAMES = {
  "agent-started": THREAD_SIDE_TASK_EVENT_NAMES.agentStarted,
  started: THREAD_SIDE_TASK_EVENT_NAMES.started,
  "continued-here": THREAD_SIDE_TASK_EVENT_NAMES.continuedHere,
  "continuation-refused": THREAD_SIDE_TASK_EVENT_NAMES.continuationRefused,
  dismissed: THREAD_SIDE_TASK_EVENT_NAMES.dismissed,
} as const;

interface ThreadRecord {
  tasks: SideTask[];
  version: number;
}

/**
 * The side tasks each thread's model offered and what the person did with
 * them, rebuilt from the journal. Only the recent tail is kept in view; an
 * offer that fell off it can no longer be started.
 */
export class SideTaskStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #clock: () => string;
  readonly #records = new Map<string, ThreadRecord>();
  /**
   * The offer behind every started child, keyed by the child's thread id.
   * The view is bounded, so a long-lived child's offer can fall off it while
   * the child still owes its parent reports; report detection and the
   * reporting switch read this index instead of the capped list.
   */
  readonly #startedOffers = new Map<
    string,
    { readonly parentThreadId: string; readonly offer: SideTaskOffer; readonly startedAt: string }
  >();
  /**
   * The offer behind every started agent, keyed by its run id. An agent's
   * receipt can age out of the view while the run still works or still owes
   * its result, and whoever names the run for a person or words its result for
   * the thread's agent reads this index instead of the capped list.
   */
  readonly #agentOffers = new Map<
    string,
    { readonly parentThreadId: string; readonly offer: SideTaskOffer }
  >();
  /**
   * The order offers were started in, by side task id, for both kinds of
   * start. Receipts age by it, so one clock reading shared by several starts
   * cannot reorder them.
   */
  readonly #startOrder = new Map<string, number>();

  constructor(options: {
    readonly journal: JournalPort;
    readonly uuid: () => string;
    readonly actor: typeof EventActor.Type;
    readonly clock: () => string;
  }) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#clock = options.clock;
    this.#hydrate();
  }

  read(threadId: string): ThreadSideTasks {
    return decodeThreadSideTasks({
      threadId,
      tasks: this.#records.get(threadId)?.tasks ?? [],
    });
  }

  find(threadId: string, sideTaskId: string): SideTask | undefined {
    return this.#records
      .get(threadId)
      ?.tasks.find((task) => String(task.offer.id) === String(sideTaskId));
  }

  /**
   * The offer a started child came from, even after newer offers pushed it
   * out of the parent's view. Answers only for the child this parent
   * started, so a stray child id cannot borrow another thread's offer.
   */
  startedOfferFor(parentThreadId: string, childThreadId: string): SideTaskOffer | undefined {
    const entry = this.#startedOffers.get(childThreadId);
    return entry !== undefined && String(entry.parentThreadId) === parentThreadId
      ? entry.offer
      : undefined;
  }

  /**
   * The offer an agent run was started from, or `undefined` for a run the
   * thread's own agent delegated. The run's request id is the side task's id,
   * so a run whose start was admitted but not yet journaled here is still
   * recognized by the open offer it names. Answers only for the thread the
   * run belongs to.
   */
  offerOfAgentRun(
    run: Pick<AgentRun, "id" | "parentThreadId" | "requestId">,
  ): SideTaskOffer | undefined {
    const parentThreadId = String(run.parentThreadId);
    const started = this.#agentOffers.get(String(run.id));
    if (started !== undefined) {
      return started.parentThreadId === parentThreadId ? started.offer : undefined;
    }
    const named = this.find(parentThreadId, String(run.requestId));
    return named?.status === "offered" ? named.offer : undefined;
  }

  /** Every child this thread's offers started, receipts that aged out included. */
  startedChildrenOf(parentThreadId: string): ReadonlyArray<{
    readonly childThreadId: string;
    readonly offer: SideTaskOffer;
    readonly startedAt: string;
  }> {
    return [...this.#startedOffers]
      .filter(([, entry]) => entry.parentThreadId === parentThreadId)
      .map(([childThreadId, entry]) => ({
        childThreadId,
        offer: entry.offer,
        startedAt: entry.startedAt,
      }));
  }

  /** Every started side-task child across all parents, for sidebar Waiting status. */
  allStartedChildren(): ReadonlyArray<{
    readonly parentThreadId: string;
    readonly childThreadId: string;
    readonly offer: SideTaskOffer;
    readonly startedAt: string;
  }> {
    return [...this.#startedOffers].map(([childThreadId, entry]) => ({
      parentThreadId: entry.parentThreadId,
      childThreadId,
      offer: entry.offer,
      startedAt: entry.startedAt,
    }));
  }

  /** The child an offer of this thread started, even after its receipt aged out. */
  startedChildOf(parentThreadId: string, sideTaskId: string): string | undefined {
    for (const [childThreadId, entry] of this.#startedOffers) {
      if (String(entry.parentThreadId) === parentThreadId && String(entry.offer.id) === sideTaskId)
        return childThreadId;
    }
    return undefined;
  }

  /**
   * Records an offer, unless the thread already has as many waiting on a
   * person as a card stack can reasonably hold.
   */
  offer(offer: SideTaskOffer): "offered" | "too-many-open" {
    const threadId = String(offer.threadId);
    const record = this.#records.get(threadId) ?? { tasks: [], version: 0 };
    if (record.tasks.filter((task) => task.status === "offered").length >= MAX_OPEN_SIDE_TASKS) {
      return "too-many-open";
    }
    this.#append(threadId, record, THREAD_SIDE_TASK_EVENT_NAMES.offered, offer);
    this.#records.set(threadId, record);
    this.#applyOffer(record, offer);
    return "offered";
  }

  settle(
    threadId: string,
    settlement: SideTaskSettlement,
  ): "settled" | "not-found" | "already-settled" {
    const record = this.#records.get(threadId);
    const task = this.find(threadId, String(settlement.payload.sideTaskId));
    if (record === undefined || task === undefined) return "not-found";
    const completesClaim =
      task.status === "continued-here" &&
      task.continuedDelivery === "unconfirmed" &&
      (settlement.kind === "continuation-refused" ||
        (settlement.kind === "continued-here" && settlement.payload.delivery !== "unconfirmed"));
    if (
      (task.status !== "offered" && !completesClaim) ||
      (settlement.kind === "continuation-refused" && !completesClaim)
    )
      return "already-settled";
    this.#append(threadId, record, SETTLEMENT_EVENT_NAMES[settlement.kind], settlement.payload);
    this.#applySettlement(record, settlement);
    return "settled";
  }

  #append(threadId: string, record: ThreadRecord, eventName: string, payload: unknown): void {
    this.#journal.append({
      aggregate: {
        aggregateType: THREAD_SIDE_TASKS_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(threadId),
      },
      expectedVersion: decodeAggregateVersion(record.version),
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: this.#actor,
          occurredAt: this.#clock(),
          payload,
        },
      ],
    });
    record.version += 1;
  }

  #applyOffer(record: ThreadRecord, offer: SideTaskOffer): void {
    record.tasks.push({ offer, status: "offered" });
    this.#boundView(record);
  }

  /**
   * Drops the oldest receipts past the view's bounds, started ones against
   * their own. Those age from their start, not their offer, so starting an old
   * offer never drops the receipt it just made, whether the start was an
   * agent or a thread.
   */
  #boundView(record: ThreadRecord): void {
    if (record.tasks.length <= MAX_SIDE_TASK_VIEW_ENTRIES) return;
    const startedAs = (task: SideTask) => this.#startOrder.get(String(task.offer.id)) ?? 0;
    const started = record.tasks
      .filter((task) => task.status === "started")
      .toSorted((left, right) => startedAs(left) - startedAs(right));
    const others = record.tasks.filter((task) => task.status !== "started");
    const kept = new Set([
      ...started.slice(-MAX_STARTED_SIDE_TASK_RECEIPTS),
      ...others.slice(-MAX_SIDE_TASK_VIEW_ENTRIES),
    ]);
    if (kept.size === record.tasks.length) return;
    record.tasks.splice(0, record.tasks.length, ...record.tasks.filter((task) => kept.has(task)));
  }

  #applySettlement(record: ThreadRecord, settlement: SideTaskSettlement): void {
    const index = record.tasks.findIndex(
      (task) => String(task.offer.id) === String(settlement.payload.sideTaskId),
    );
    const task = record.tasks[index];
    if (task === undefined) return;
    if (settlement.kind === "started") {
      this.#startedOffers.set(String(settlement.payload.startedThreadId), {
        parentThreadId: String(task.offer.threadId),
        offer: task.offer,
        startedAt: settlement.payload.startedAt,
      });
    }
    if (settlement.kind === "agent-started") {
      this.#agentOffers.set(String(settlement.payload.runId), {
        parentThreadId: String(task.offer.threadId),
        offer: task.offer,
      });
    }
    if (settlement.kind === "started" || settlement.kind === "agent-started") {
      this.#startOrder.set(String(task.offer.id), this.#startOrder.size + 1);
    }
    record.tasks[index] = settledTask(task, settlement);
    this.#boundView(record);
  }

  #hydrate(): void {
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      THREAD_SIDE_TASKS_AGGREGATE_TYPE,
    ])) {
      const threadId = String(envelope.aggregateId);
      const record = this.#records.get(threadId) ?? { tasks: [], version: 0 };
      this.#records.set(threadId, record);
      record.version += 1;
      if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.offered) {
        this.#applyOffer(record, envelope.payload as SideTaskOffer);
      } else if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.agentStarted) {
        this.#applySettlement(record, {
          kind: "agent-started",
          payload: envelope.payload as SideTaskAgentStarted,
        });
      } else if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.started) {
        this.#applySettlement(record, {
          kind: "started",
          payload: envelope.payload as SideTaskStarted,
        });
      } else if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.continuedHere) {
        this.#applySettlement(record, {
          kind: "continued-here",
          payload: envelope.payload as SideTaskContinuedHere,
        });
      } else if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.dismissed) {
        this.#applySettlement(record, {
          kind: "dismissed",
          payload: envelope.payload as SideTaskDismissed,
        });
      } else if (envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.continuationRefused) {
        this.#applySettlement(record, {
          kind: "continuation-refused",
          payload: envelope.payload as SideTaskContinuationRefused,
        });
      }
    }
  }
}

/**
 * A started task names the agent a start began or the thread an older start
 * created, never both. A thread start journaled before a context could be
 * chosen carries none; every such start was fresh, so it reads as one.
 */
function settledTask(task: SideTask, settlement: SideTaskSettlement): SideTask {
  if (settlement.kind === "continuation-refused") return { offer: task.offer, status: "offered" };
  if (settlement.kind === "agent-started") {
    return {
      ...task,
      status: "started",
      startedRunId: settlement.payload.runId,
      startedWith: settlement.payload.startedWith,
      settledAt: settlement.payload.startedAt,
    };
  }
  if (settlement.kind === "started") {
    return {
      ...task,
      status: "started",
      startedThreadId: settlement.payload.startedThreadId,
      startedWith: settlement.payload.startedWith ?? "fresh",
      settledAt: settlement.payload.startedAt,
    };
  }
  if (settlement.kind === "continued-here") {
    return {
      ...task,
      status: "continued-here",
      continuedDelivery: settlement.payload.delivery,
      settledAt: settlement.payload.continuedAt,
    };
  }
  return { ...task, status: "dismissed", settledAt: settlement.payload.dismissedAt };
}
