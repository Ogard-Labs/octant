/**
 * The journaled record of a helper's question the host steered into its
 * parent's running turn. The steered note went to the provider only, so
 * without this record the person would never see in the thread that the
 * agent was told. Each record is its own one-event aggregate, as a steered
 * result's is, so it never advances the parent's or the turn's version; each
 * mode's transcript read attaches it to the turn it names.
 */
import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  decodeHelperQuestionSteered,
  EventId,
  MAX_AGENT_RESULTS_STEERED_PER_TURN,
  type AgentRunId,
  type AgentRunParentThreadId,
  type HelperQuestionSteered,
  type HelperQuestionSteeredIntoTurn,
} from "@octant/contracts";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";

export const HELPER_QUESTION_STEERED = "agent.question-steered@1";
export const HELPER_QUESTION_STEERING_AGGREGATE_TYPE = "helper-question-steering";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);

/** Journal reads stop here; a thread steered into this often lists no more. */
const MAX_STEERED_RECORDS_PER_THREAD = 1_000;

/**
 * The key a steered note's record is filed under, from the turn it was steered
 * into: a Work turn is named by its turn id while it runs and recorded by its
 * request id. Read from the turn the steer named, never again after the
 * steer, when a newer turn may already have started.
 */
export function steeredRecordTurnKey(
  mode: string,
  turnKey: string,
  workTurns: ReadonlyArray<{ readonly turnId: string; readonly requestId: string }>,
): string | undefined {
  if (mode !== "work") return turnKey;
  return workTurns.find((turn) => turn.turnId === turnKey)?.requestId;
}

/** Journals that a helper's question was steered into the parent's turn named by `turnKey`. */
export function journalHelperQuestionSteered(
  journal: Pick<Journal, "append">,
  input: {
    readonly threadId: AgentRunParentThreadId;
    readonly turnKey: string;
    readonly runId: AgentRunId;
    readonly requestId: string;
    readonly steeredAt: string;
    readonly uuid: () => string;
    readonly actorId: string;
  },
): HelperQuestionSteered {
  const record = decodeHelperQuestionSteered({
    kind: "helper-question-steered",
    threadId: input.threadId,
    turnKey: input.turnKey,
    runId: input.runId,
    requestId: input.requestId,
    steeredAt: input.steeredAt,
  });
  journal.append({
    aggregate: {
      aggregateType: HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
      aggregateId: decodeAggregateId(input.uuid()),
    },
    expectedVersion: decodeAggregateVersion(0),
    events: [
      {
        eventId: decodeEventId(input.uuid()),
        eventName: HELPER_QUESTION_STEERED,
        eventVersion: 1,
        correlationId: decodeCorrelationId(input.uuid()),
        actor: { kind: "system", actorId: input.actorId },
        occurredAt: record.steeredAt,
        payload: record,
      },
    ],
  });
  return record;
}

/** The record a journal row holds, or undefined for any other row. */
export function helperQuestionSteeredFrom(envelope: {
  readonly eventName: string;
  readonly eventVersion: number;
  readonly payload: unknown;
}): HelperQuestionSteered | undefined {
  if (envelope.eventName !== HELPER_QUESTION_STEERED || envelope.eventVersion !== 1)
    return undefined;
  try {
    return decodeHelperQuestionSteered(envelope.payload);
  } catch {
    return undefined;
  }
}

/** Every steered question journaled for one parent thread, in journal order. */
export function readHelperQuestionsSteered(
  journal: Pick<Journal, "replayAggregateTypeForThread">,
  threadId: string,
): ReadonlyArray<HelperQuestionSteered> {
  const records: HelperQuestionSteered[] = [];
  let afterSequence = 0;
  while (records.length < MAX_STEERED_RECORDS_PER_THREAD) {
    const batch = journal.replayAggregateTypeForThread({
      aggregateType: HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
      threadId,
      afterSequence,
      limit: 200,
    });
    for (const envelope of batch) {
      afterSequence = envelope.globalSequence;
      const record = helperQuestionSteeredFrom(envelope);
      if (record !== undefined) records.push(record);
    }
    if (batch.length < 200) break;
  }
  return records;
}

/**
 * Adds one steered question to what a turn already carries. A record naming a
 * question the turn already shows is the same note read again, so replay and
 * a rebuild leave the turn as it was.
 */
export function withHelperQuestionSteered(
  existing: ReadonlyArray<HelperQuestionSteeredIntoTurn> | undefined,
  record: HelperQuestionSteered,
): ReadonlyArray<HelperQuestionSteeredIntoTurn> {
  const current = existing ?? [];
  if (current.some((entry) => String(entry.requestId) === String(record.requestId))) return current;
  if (current.length >= MAX_AGENT_RESULTS_STEERED_PER_TURN) return current;
  return [
    ...current,
    { runId: record.runId, requestId: record.requestId, steeredAt: record.steeredAt },
  ];
}

/** The steered questions one turn carries, folded from the thread's records. */
export function helperQuestionsSteeredInto(
  records: ReadonlyArray<HelperQuestionSteered>,
  turnKey: string,
): ReadonlyArray<HelperQuestionSteeredIntoTurn> {
  return records
    .filter((record) => record.turnKey === turnKey)
    .reduce<ReadonlyArray<HelperQuestionSteeredIntoTurn>>(withHelperQuestionSteered, []);
}
