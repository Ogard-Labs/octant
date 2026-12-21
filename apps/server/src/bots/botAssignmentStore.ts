import { isDeepStrictEqual } from "node:util";
import {
  AggregateVersion,
  AutomationDefinitionRevision,
  AutomationId,
  AutomationOccurrence,
  AutomationRunId,
  AutomationTriggerKind,
  CorrelationId,
  EventActor,
  EventId,
  HostId,
  UtcTimestamp,
  WorkThreadId,
  deriveAutomationOccurrenceKey,
  type EventEnvelope,
} from "@octant/contracts";
import { Option, Schema } from "effect";
import { automationRunIdForOccurrence } from "../automation/automationRunIdentity";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";

const strict = { onExcessProperty: "error" } as const;
const guid = Schema.String.check(Schema.isGUID());
export const BotAssignmentId = guid.pipe(Schema.brand("BotAssignmentId"));
export type BotAssignmentId = typeof BotAssignmentId.Type;

// References identify protected records. No free text, paths or source receipts
// belong in these snapshots, even when an assignment has no scheduled trigger.
const reference = guid.pipe(Schema.brand("BotAssignmentReference"));
const references = Schema.Array(reference);
const assignment = Schema.Struct({
  originalRequestRef: reference,
  trigger: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("direct") }),
    Schema.Struct({
      kind: AutomationTriggerKind,
      automationId: AutomationId,
      definitionRevision: AutomationDefinitionRevision,
    }),
  ]),
  scopeSnapshotRef: reference,
  limitsRef: reference,
  dependencyRefs: references,
  destinationRef: reference,
  audienceRef: reference,
  evidenceRequiredRefs: references,
  nextCheckAt: Schema.optionalKey(UtcTimestamp),
});

const progress = Schema.Struct({
  phase: Schema.Literals([
    "claimed",
    "running",
    "waiting",
    "verifying",
    "completed",
    "failed",
    "cancelled",
    "skipped",
  ]),
  workerThreadId: Schema.optionalKey(WorkThreadId),
  reasonRef: Schema.optionalKey(reference),
  nextCheckAt: Schema.optionalKey(UtcTimestamp),
  sourceVersionRef: Schema.optionalKey(reference),
  pendingDecisionRefs: references,
  resultRefs: references,
});

const attribution = { hostId: HostId, actor: EventActor, correlationId: CorrelationId };
const ownership = {
  assignmentId: BotAssignmentId,
  octoId: guid.pipe(Schema.brand("OctoId")),
  generation: Schema.Int.check(Schema.isGreaterThan(0)),
  commandId: EventId,
  expectedRevision: AggregateVersion,
};
const occurrenceFields = {
  ...ownership,
  assignmentRevision: AggregateVersion.check(Schema.isGreaterThan(0)),
  progress,
};
const AssignmentRecorded = Schema.Struct({ ...ownership, assignment });
const OccurrenceTracked = Schema.Struct({ ...occurrenceFields, runId: AutomationRunId });
const assignments = {
  aggregateType: "bot-assignment",
  eventName: "bot.assignment-recorded@1",
  decode: Schema.decodeUnknownSync(AssignmentRecorded, strict),
};
const occurrences = {
  aggregateType: "bot-occurrence",
  eventName: "bot.occurrence-tracked@1",
  decode: Schema.decodeUnknownSync(OccurrenceTracked, strict),
};

export const RecordBotAssignment = Schema.Struct({ ...attribution, ...ownership, assignment });
export type RecordBotAssignment = typeof RecordBotAssignment.Type;
export const TrackBotOccurrence = Schema.Struct({
  ...attribution,
  ...occurrenceFields,
  occurrence: AutomationOccurrence,
});
export type TrackBotOccurrence = typeof TrackBotOccurrence.Type;
const decodeRecord = Schema.decodeUnknownOption(RecordBotAssignment, strict);
const decodeTrack = Schema.decodeUnknownOption(TrackBotOccurrence, strict);

export function registerBotAssignmentEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(assignments.eventName, 1, AssignmentRecorded)
    .register(occurrences.eventName, 1, OccurrenceTracked);
}

interface Owner {
  readonly hostId: HostId;
  readonly octoId: string;
  readonly generation: number;
}

interface StoreOptions {
  readonly enabled: () => boolean;
  readonly identity: () => Owner | undefined;
  readonly journal: Pick<
    Journal,
    "transaction" | "append" | "latestAggregateEvent" | "replayAggregate"
  >;
}

type Refusal = {
  readonly ok: false;
  readonly reason:
    | "disabled"
    | "invalid-command"
    | "stale-identity"
    | "stale-revision"
    | "command-conflict"
    | "assignment-conflict"
    | "occurrence-conflict";
};
type Payload = typeof AssignmentRecorded.Type | typeof OccurrenceTracked.Type;
interface Stream<T extends Payload> {
  readonly aggregateType: string;
  readonly eventName: string;
  readonly decode: (input: unknown) => T;
}
type Snapshot<T extends Payload> = T & {
  readonly hostId: HostId;
  readonly revision: AggregateVersion;
};
export type BotAssignment = Snapshot<typeof AssignmentRecorded.Type>;
export type BotOccurrence = Snapshot<typeof OccurrenceTracked.Type>;
type Result<T> = { readonly ok: true; readonly record: T } | Refusal;

function owns(identity: Owner | undefined, record: Owner): boolean {
  return (
    identity !== undefined &&
    identity.hostId === record.hostId &&
    identity.octoId === record.octoId &&
    identity.generation === record.generation
  );
}

function aggregateId(payload: Payload): string {
  return "runId" in payload ? payload.runId : payload.assignmentId;
}

function snapshot<T extends Payload>(stream: Stream<T>, event: EventEnvelope): Snapshot<T> {
  const payload = stream.decode(event.payload);
  if (
    event.aggregateType !== stream.aggregateType ||
    event.eventName !== stream.eventName ||
    event.eventVersion !== 1 ||
    event.aggregateId !== aggregateId(payload) ||
    event.aggregateVersion !== payload.expectedRevision + 1 ||
    event.eventId !== payload.commandId
  ) {
    throw new Error("Invalid bot assignment journal entry.");
  }
  return { ...payload, hostId: event.hostId, revision: event.aggregateVersion };
}

/** Each stream holds complete snapshots. Read its head lazily, including after restart. */
export class JournalBotAssignmentStore {
  readonly #options: StoreOptions;

  constructor(options: StoreOptions) {
    this.#options = options;
  }

  read(assignmentId: BotAssignmentId): BotAssignment | undefined {
    return this.#read(assignments, assignmentId);
  }

  readOccurrence(runId: AutomationRunId): BotOccurrence | undefined {
    return this.#read(occurrences, runId);
  }

  #read<T extends Payload>(stream: Stream<T>, id: string): Snapshot<T> | undefined {
    const { enabled, identity, journal } = this.#options;
    const owner = enabled() ? identity() : undefined;
    if (!owner) return undefined;
    const event = journal.latestAggregateEvent({
      aggregateType: stream.aggregateType,
      aggregateId: id,
    });
    const record = event && snapshot(stream, event);
    return record && owns(owner, record) ? record : undefined;
  }

  record(input: RecordBotAssignment): Result<BotAssignment> {
    if (!this.#options.enabled()) return { ok: false, reason: "disabled" };
    const decoded = decodeRecord(input);
    if (Option.isNone(decoded)) return { ok: false, reason: "invalid-command" };
    const { hostId, actor, correlationId, ...payload } = decoded.value;
    return this.#write(assignments, { hostId, actor, correlationId, payload }, (current) =>
      current && current.assignment.originalRequestRef !== payload.assignment.originalRequestRef
        ? "assignment-conflict"
        : undefined,
    );
  }

  trackOccurrence(input: TrackBotOccurrence): Result<BotOccurrence> {
    if (!this.#options.enabled()) return { ok: false, reason: "disabled" };
    const decoded = decodeTrack(input);
    if (Option.isNone(decoded)) return { ok: false, reason: "invalid-command" };
    const { hostId, actor, correlationId, occurrence, ...fields } = decoded.value;
    // A scheduler receipt may contain source details. Only its run identity crosses
    // into this journal stream. Tracking never claims or launches a scheduler run.
    const runId = automationRunIdForOccurrence(deriveAutomationOccurrenceKey(occurrence));
    return this.#write(
      occurrences,
      { hostId, actor, correlationId, payload: { ...fields, runId } },
      (current) => {
        // New claims use the latest assignment. An already claimed run keeps
        // its original snapshot even if the next occurrence has new limits.
        if (
          current &&
          (current.assignmentId !== fields.assignmentId ||
            current.assignmentRevision !== fields.assignmentRevision)
        )
          return "occurrence-conflict";
        let parent = this.read(fields.assignmentId);
        if (current && parent && parent.revision > fields.assignmentRevision) {
          const pinned = this.#options.journal.replayAggregate({
            aggregateType: assignments.aggregateType,
            aggregateId: fields.assignmentId,
            afterVersion: fields.assignmentRevision - 1,
            limit: 1,
          })[0];
          parent = pinned && snapshot(assignments, pinned);
          if (parent && !owns(current, parent)) return "stale-identity";
        }
        if (!parent || parent.revision !== fields.assignmentRevision) return "stale-revision";
        const trigger = parent.assignment.trigger;
        const kind = occurrence.kind === "scheduled" ? occurrence.triggerKind : occurrence.kind;
        if (
          trigger.kind === "direct" ||
          trigger.automationId !== occurrence.automationId ||
          trigger.definitionRevision !== occurrence.definitionRevision ||
          (kind !== "manual" && trigger.kind !== kind)
        ) {
          return "assignment-conflict";
        }
        if (!current) {
          return fields.progress.phase === "claimed" ? undefined : "occurrence-conflict";
        }
        if (
          fields.progress.phase === "claimed" ||
          ["completed", "failed", "cancelled", "skipped"].includes(current.progress.phase) ||
          (current.progress.workerThreadId &&
            current.progress.workerThreadId !== fields.progress.workerThreadId)
        ) {
          return "occurrence-conflict";
        }
        return undefined;
      },
    );
  }

  #write<T extends Payload>(
    stream: Stream<T>,
    request: {
      readonly hostId: HostId;
      readonly actor: EventActor;
      readonly correlationId: CorrelationId;
      readonly payload: T;
    },
    validate: (current: Snapshot<T> | undefined) => Refusal["reason"] | undefined,
  ): Result<Snapshot<T>> {
    const { journal, identity, enabled } = this.#options;
    const { hostId, actor, correlationId, payload } = request;
    const aggregate = { aggregateType: stream.aggregateType, aggregateId: aggregateId(payload) };
    const { commandId, expectedRevision } = payload;
    try {
      return journal.transaction((): Result<Snapshot<T>> => {
        const owner = identity();
        if (!owns(owner, { ...payload, hostId })) return { ok: false, reason: "stale-identity" };
        const head = journal.latestAggregateEvent(aggregate);
        const current = head && snapshot(stream, head);
        if (current && !owns(owner, current)) return { ok: false, reason: "stale-identity" };
        // One event per command. Its globally unique id excludes reuse on another
        // stream. The expected revision locates the original outcome even after edits.
        if ((current?.revision ?? 0) !== expectedRevision) {
          const [prior] = journal.replayAggregate({
            ...aggregate,
            afterVersion: expectedRevision,
            limit: 1,
          });
          if (prior?.eventId !== commandId) return { ok: false, reason: "stale-revision" };
          if (
            prior.hostId !== hostId ||
            prior.correlationId !== correlationId ||
            !isDeepStrictEqual(prior.actor, actor) ||
            !isDeepStrictEqual(prior.payload, payload)
          ) {
            return { ok: false, reason: "command-conflict" };
          }
          return { ok: true, record: snapshot(stream, prior) };
        }
        const reason = validate(current);
        if (reason) return { ok: false, reason };
        if (!enabled()) return { ok: false, reason: "disabled" };
        const committed = journal.append({
          aggregate,
          expectedVersion: expectedRevision,
          events: [
            {
              eventId: commandId,
              eventName: stream.eventName,
              eventVersion: 1,
              hostId,
              actor,
              correlationId,
              occurredAt: new Date().toISOString(),
              payload,
            },
          ],
        });
        return { ok: true, record: snapshot(stream, committed.events[0]) };
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) return { ok: false, reason: "stale-revision" };
      if (error instanceof DuplicateEventIdentity) return { ok: false, reason: "command-conflict" };
      throw error;
    }
  }
}
