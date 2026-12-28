import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  decodeThreadGoalUpdated,
  THREAD_GOAL_EVENT_NAMES,
  TOOL_EFFECT_AGGREGATE_TYPE,
  type EventActor,
  type EventEnvelope,
  type ThreadGoal,
  type ThreadGoalUpdated,
} from "@octant/contracts";
import { invalidateCodeGoalChecks, type GoalAggregate } from "@octant/domain";
import { ThreadFileChanges } from "../finishedReceipts/finishedReceiptStore";
import type { Journal } from "../persistence/journal";
import {
  JOURNAL_HYDRATION_BATCH_SIZE,
  replayAggregateTypesInOrder,
} from "../persistence/journalHydration";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { GoalStoreError, type GoalStore } from "./goalService";

export const THREAD_GOAL_AGGREGATE_TYPE = "thread-goal";

/**
 * Fallback actor for the host's own writes, such as a loop charging a round.
 * A change a person asked for names that person, or the device they used.
 */
const GOAL_SERVICE_ACTOR = {
  kind: "system",
  actorId: "00000000-0000-4000-8000-000000000876",
} as const;

type JournalPort = Pick<
  Journal,
  "append" | "replayAggregateType" | "replayAggregateTypeForThread" | "latestAggregateEvent"
>;

export interface JournalGoalStoreOptions {
  readonly journal: JournalPort;
  readonly uuid?: () => string;
}

interface CodeGoalChanges {
  readonly snapshot: number;
  readonly passedAt: ReadonlyMap<string, number>;
  lastChange: number;
}

/**
 * Old snapshots can copy a pass even after a file edit. Only new evidence
 * starts a new pass. Match each previous criterion once, just as revisions
 * do, since adding or moving a criterion can change its numbered id.
 */
function passSequences(
  goal: ThreadGoal,
  sequence: number,
  previous: ThreadGoal | null | undefined,
  passedAt: ReadonlyMap<string, number> | undefined,
): ReadonlyMap<string, number> {
  const passes = new Map<string, number>();
  if (goal.status === "complete") return passes;
  const unclaimed = previous?.id === goal.id ? [...(previous.criteria ?? [])] : [];
  for (const item of goal.criteria ?? []) {
    const index = unclaimed.findIndex(
      (prior) => prior.text === item.text && prior.check === item.check,
    );
    const prior = index === -1 ? undefined : unclaimed.splice(index, 1)[0];
    if (
      item.status !== "met" ||
      item.check === undefined ||
      item.evidence?.kind === "user-confirmation"
    )
      continue;
    const carried =
      prior?.status === "met" && isDeepStrictEqual(prior.evidence, item.evidence)
        ? passedAt?.get(prior.id)
        : undefined;
    passes.set(item.id, carried ?? sequence);
  }
  return passes;
}

/**
 * Durable {@link GoalStore} backed by the authoritative event journal. Every
 * accepted Goal transition appends one `thread.goal-updated@1` event whose
 * aggregate is the thread and whose aggregate version is the Goal `version`,
 * so the journal carries the same optimistic concurrency the Goal policy
 * enforces. Construction replays those snapshots, then applies later file
 * changes to open Code goals. A reload uses journal order even when every
 * check and edit has the same timestamp.
 *
 * The rebuilt map is a projection in the ordinary sense: applying an event
 * whose version is not ahead of the retained aggregate is a no-op, so replaying
 * the same events any number of times produces identical state. The in-memory
 * view is only advanced after the journal has committed, so a failed write
 * leaves both the journal and the served aggregate on the last durable state
 * instead of silently accepting a Goal that was never persisted.
 */
export class JournalGoalStore implements GoalStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #byThread = new Map<string, GoalAggregate>();
  readonly #codeChanges = new Map<string, CodeGoalChanges>();
  readonly #files = new ThreadFileChanges();

  constructor(options: JournalGoalStoreOptions) {
    this.#journal = options.journal;
    this.#uuid = options.uuid ?? randomUUID;
    this.#rebuild();
  }

  read(threadId: string): GoalAggregate {
    const aggregate = this.#byThread.get(threadId);
    if (aggregate === undefined) return { goal: null, history: [] };
    return { goal: aggregate.goal, history: [...aggregate.history] };
  }

  codeFileChangeSequence(threadId: string): number | undefined {
    return this.#codeChanges.get(threadId)?.lastChange;
  }

  /** A file event changes the projection, never the goal's journal version. */
  onCommittedEvents(events: ReadonlyArray<EventEnvelope>): void {
    for (const event of events) this.#observeFileChange(event);
  }

  write(threadId: string, aggregate: GoalAggregate, actor?: EventActor): void {
    const goal = aggregate.goal;
    if (goal === null || goal.threadId !== threadId) {
      throw new GoalStoreError("failed", "Goal aggregate does not match its thread.");
    }

    let payload: ThreadGoalUpdated;
    try {
      payload = decodeThreadGoalUpdated({ goal, history: aggregate.history });
    } catch {
      throw new GoalStoreError("failed", "Goal aggregate is not a durable Goal update.");
    }

    // The Goal policy assigns `version = expectedVersion + 1`, so the journal
    // head the caller observed is exactly one behind the aggregate being
    // written. Appending against it keeps the durable head and the Goal
    // version the same optimistic-concurrency token.
    const expectedVersion = goal.version - 1;
    let committed;
    try {
      committed = this.#journal.append({
        aggregate: { aggregateType: THREAD_GOAL_AGGREGATE_TYPE, aggregateId: threadId },
        expectedVersion,
        events: [
          {
            eventId: this.#uuid(),
            eventName: THREAD_GOAL_EVENT_NAMES.updated,
            eventVersion: 1,
            correlationId: this.#uuid(),
            actor: actor ?? GOAL_SERVICE_ACTOR,
            occurredAt: goal.updatedAt,
            payload,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        throw new GoalStoreError("conflict", "Goal version conflict; reload and retry.");
      }
      throw new GoalStoreError("failed", "Goal could not be saved.");
    }

    const envelope = committed.events[0];
    if (
      committed.events.length !== 1 ||
      envelope === undefined ||
      envelope.aggregateVersion !== goal.version
    ) {
      throw new GoalStoreError("failed", "Committed Goal event does not match its append.");
    }
    this.#apply(payload, envelope.globalSequence);
  }

  #rebuild(): void {
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      THREAD_GOAL_AGGREGATE_TYPE,
    ])) {
      this.#apply(decodeEnvelope(envelope), envelope.globalSequence);
    }
    // A write can start before the earliest retained pass and settle after.
    let earliest = Infinity;
    for (const [threadId, { passedAt }] of this.#codeChanges) {
      if (passedAt.size === 0) continue;
      const firstPass = Math.min(...passedAt.values());
      earliest = Math.min(earliest, firstPass);
      this.#replayThreadChanges(threadId, TOOL_EFFECT_AGGREGATE_TYPE, 0);
      this.#replayThreadChanges(threadId, THREAD_PROTOCOL.checkoutOperation, firstPass);
    }
    // Editor saves name the thread inside file, outside the thread index.
    if (!Number.isFinite(earliest)) return;
    for (const event of replayAggregateTypesInOrder(this.#journal, ["code-file"], earliest)) {
      this.#observeFileChange(event);
    }
  }

  #replayThreadChanges(threadId: string, aggregateType: string, afterSequence: number): void {
    for (;;) {
      const batch = this.#journal.replayAggregateTypeForThread({
        aggregateType,
        threadId,
        afterSequence,
        limit: JOURNAL_HYDRATION_BATCH_SIZE,
      });
      for (const event of batch) {
        this.#observeFileChange(event);
        afterSequence = event.globalSequence;
      }
      if (batch.length < JOURNAL_HYDRATION_BATCH_SIZE) return;
    }
  }

  #observeFileChange(event: EventEnvelope): void {
    const change = this.#files.observe(event);
    if (change === undefined) return;
    const { threadId } = change;
    const previous = this.#codeChanges.get(threadId);
    if (previous === undefined) return;
    const current = this.#byThread.get(threadId);
    if (current === undefined || current.goal === null || current.goal.status === "complete")
      return;
    // A duplicate from before the snapshot cannot interrupt a running check,
    // but it can still invalidate evidence carried into that snapshot.
    if (event.globalSequence > previous.snapshot) {
      previous.lastChange = Math.max(previous.lastChange, event.globalSequence);
    }
    const goal = invalidateCodeGoalChecks(current.goal, change.turnId, {
      sequence: event.globalSequence,
      passedAt: previous.passedAt,
    });
    if (goal !== current.goal) this.#byThread.set(threadId, { ...current, goal });
  }

  #apply(payload: ThreadGoalUpdated, sequence: number): void {
    const threadId = payload.goal.threadId;
    const retained = this.#byThread.get(threadId)?.goal;
    if (retained !== undefined && retained !== null && payload.goal.version <= retained.version) {
      return;
    }
    const code = this.#codeChanges.get(threadId);
    if (
      code !== undefined ||
      (retained === undefined &&
        this.#journal.latestAggregateEvent({
          aggregateType: "thread.checkout",
          aggregateId: threadId,
        }) !== undefined)
    ) {
      this.#codeChanges.set(threadId, {
        snapshot: sequence,
        passedAt: passSequences(payload.goal, sequence, retained, code?.passedAt),
        lastChange: code?.lastChange ?? 0,
      });
    }
    this.#byThread.set(threadId, { goal: payload.goal, history: [...payload.history] });
  }
}

function decodeEnvelope(envelope: EventEnvelope): ThreadGoalUpdated {
  if (
    envelope.eventName !== THREAD_GOAL_EVENT_NAMES.updated ||
    envelope.eventVersion !== 1 ||
    envelope.aggregateType !== THREAD_GOAL_AGGREGATE_TYPE
  ) {
    throw new GoalStoreError("failed", "Journaled Goal event is not a Goal update.");
  }
  let payload: ThreadGoalUpdated;
  try {
    payload = decodeThreadGoalUpdated(envelope.payload);
  } catch {
    throw new GoalStoreError("failed", "Journaled Goal event payload is invalid.");
  }
  if (
    String(envelope.aggregateId) !== payload.goal.threadId ||
    envelope.aggregateVersion !== payload.goal.version
  ) {
    throw new GoalStoreError("failed", "Journaled Goal event does not match its aggregate.");
  }
  return payload;
}
