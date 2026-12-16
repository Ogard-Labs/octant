import {
  ProjectionCheckpoint as ProjectionCheckpointSchema,
  ReplayCursor as ReplayCursorSchema,
  type EventEnvelope,
  type ProjectionCheckpoint,
  type ReplayCursor,
} from "@octant/contracts";
import { classifyCheckpoint } from "@octant/domain";
import { Data, Schema } from "effect";
import {
  classifySqliteFailure,
  isSqliteStorageFailure,
  ReplayEventInvalid,
  type ReplayFailureReason,
  type SqliteFailureKind,
} from "./journalErrors";
import type { Journal, JournalCompatibilityIssue } from "./journal";
import { stallAttribution } from "../stallAttribution";
import { replayAggregateTypesInOrder } from "./journalHydration";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";
import { forgetKeptRows } from "./keptRows";

export interface Projection {
  readonly name: string;
  readonly dependencies: ReadonlyArray<string>;
  /**
   * Set by a projection whose state lives only in process memory. Its stored
   * checkpoint says how far a previous process got, not what this one holds,
   * so catch-up replays it from the start of the journal instead of resuming
   * there; resuming left it empty after every restart.
   */
  readonly holdsStateInMemory?: true;
  /**
   * The aggregate types whose events this projection applies, when it applies
   * no others. An in-memory projection that names them is rebuilt at start
   * from those rows alone, through the (type, sequence) index: replaying every
   * row of the journal made each one cost a full pass over unrelated history,
   * about 7 s per projection on a 500,000-event journal.
   */
  readonly aggregateTypes?: ReadonlyArray<string>;
  /**
   * Set by a purely derived view: no command, authority check, or invariant
   * reads it. A failing apply then holds back this projection alone (it is
   * quarantined and its checkpoint stops advancing) and the append commits,
   * instead of rolling back an authoritative write such as Stop or an
   * approval. Every other projection stays authoritative: a failure rolls the
   * whole append back. An authoritative projection may not depend on a
   * derived one, since a held derived view would go stale under it.
   */
  readonly derived?: true;
  /**
   * Set by a derived view whose writes leave the append's transaction: the
   * journal applies it in batches just after commits (`Journal`'s flush), and
   * every reader of its tables flushes first. Only the two search views set
   * it: their full-text index writes put a 4–8 ms tail on about 13% of
   * streamed appends. It keeps no state in memory, so a crash before a flush
   * loses nothing that catch-up at the next start does not replay.
   */
  readonly batched?: true;
  reset(connection: SqliteConnection): void;
  apply(connection: SqliteConnection, event: EventEnvelope): void;
  /**
   * A batched view may apply one flush chunk's events, in journal order, with
   * fewer statements than `apply` takes one event at a time. It must leave
   * exactly the rows `apply` leaves for the same events: rebuild and catch-up
   * still go through `apply`, and their rows must match a flush's.
   */
  applyBatch?(connection: SqliteConnection, events: ReadonlyArray<EventEnvelope>): void;
}

export class DuplicateProjectionRegistration extends Data.TaggedError(
  "DuplicateProjectionRegistration",
)<{ readonly projectionName: string }> {}

export class UnknownProjectionDependency extends Data.TaggedError("UnknownProjectionDependency")<{
  readonly projectionName: string;
  readonly dependencyName: string;
}> {}

export class AuthoritativeProjectionDependsOnDerived extends Data.TaggedError(
  "AuthoritativeProjectionDependsOnDerived",
)<{
  readonly projectionName: string;
  readonly dependencyName: string;
}> {}

export class BatchedProjectionInvalid extends Data.TaggedError("BatchedProjectionInvalid")<{
  readonly projectionName: string;
  readonly reason: "not-derived" | "holds-state-in-memory" | "depended-on-inline";
}> {}

export class CheckpointAheadOfJournal extends Data.TaggedError("CheckpointAheadOfJournal")<{
  readonly projectionName: string;
  readonly lastSequence: number;
  readonly journalHead: number;
}> {}

export class ProjectionApplicationFailed extends Data.TaggedError("ProjectionApplicationFailed")<{
  readonly projectionName: string;
  readonly eventId: string;
  readonly globalSequence: number;
}> {}

export class ProjectionStorageFailed extends Data.TaggedError("ProjectionStorageFailed")<{
  readonly projectionName: string;
  readonly operation: "catch-up" | "rebuild";
  readonly category: "busy" | "unavailable";
}> {}

export type QuarantineReason = ReplayFailureReason | "projection-application-failed";

interface QuarantinableEvent {
  readonly eventId: string;
  readonly globalSequence: number;
  readonly eventName: string;
  readonly eventVersion: number;
}

class ProjectionApplyFailure {
  constructor(readonly event: QuarantinableEvent) {}
}

export class ProjectionQuarantined extends Data.TaggedError("ProjectionQuarantined")<{
  readonly projectionName: string;
  readonly eventId: string;
  readonly globalSequence: number;
  readonly eventName: string;
  readonly eventVersion: number;
  readonly reason: QuarantineReason;
}> {}

export class ProjectionRegistry {
  readonly #projections = new Map<string, Projection>();

  register(projection: Projection): ProjectionRegistry {
    if (this.#projections.has(projection.name)) {
      throw new DuplicateProjectionRegistration({ projectionName: projection.name });
    }
    if (projection.batched === true && projection.derived !== true) {
      throw new BatchedProjectionInvalid({
        projectionName: projection.name,
        reason: "not-derived",
      });
    }
    if (projection.batched === true && projection.holdsStateInMemory === true) {
      throw new BatchedProjectionInvalid({
        projectionName: projection.name,
        reason: "holds-state-in-memory",
      });
    }
    for (const dependency of projection.dependencies) {
      const registered = this.#projections.get(dependency);
      if (registered === undefined) {
        throw new UnknownProjectionDependency({
          projectionName: projection.name,
          dependencyName: dependency,
        });
      }
      if (registered.derived === true && projection.derived !== true) {
        throw new AuthoritativeProjectionDependsOnDerived({
          projectionName: projection.name,
          dependencyName: dependency,
        });
      }
      // An inline view applies before the batch it would read from.
      if (registered.batched === true && projection.batched !== true) {
        throw new BatchedProjectionInvalid({
          projectionName: projection.name,
          reason: "depended-on-inline",
        });
      }
    }
    this.#projections.set(projection.name, projection);
    return this;
  }

  all(): ReadonlyArray<Projection> {
    return [...this.#projections.values()];
  }

  get(name: string): Projection | undefined {
    return this.#projections.get(name);
  }
}

export function quarantineIncompatibleJournal(input: {
  readonly connection: SqliteConnection;
  readonly projections: ProjectionRegistry;
  readonly issue: JournalCompatibilityIssue;
  readonly clock: () => string;
}): never {
  const affected = input.projections.all();
  const first = affected[0];
  if (first === undefined) {
    throw new Error("journal compatibility requires a registered projection");
  }

  input.connection.transaction(() => {
    for (const projection of affected) {
      recordQuarantine(
        input.connection,
        projection.name,
        input.issue,
        input.issue.reason,
        input.clock(),
      );
    }
  })();

  throw new ProjectionQuarantined({
    projectionName: first.name,
    ...input.issue,
  });
}

interface CheckpointRow {
  readonly last_sequence: number;
  readonly updated_at: string;
}

interface ReplayInput {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly projection: Projection;
  readonly clock: () => string;
  readonly batchSize?: number;
  /**
   * Called with the journal sequence reached after each committed batch (each
   * event during a rebuild), so a start that replays a long journal can show
   * the desktop it is still working.
   */
  readonly onProgress?: (sequence: number) => void;
}

const decodeCheckpoint = Schema.decodeUnknownSync(ProjectionCheckpointSchema);
const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursorSchema);

export function catchUpProjection(input: ReplayInput): ProjectionCheckpoint {
  try {
    return catchUpProjectionUnsafe(input);
  } catch (error) {
    throwStorageFailure(input.projection.name, "catch-up", error);
  }
}

function catchUpProjectionUnsafe(input: ReplayInput): ProjectionCheckpoint {
  const batchSize = normalizeBatchSize(input.batchSize);
  const statements = checkpointStatements(input.connection);
  const journalHead = input.journal.headSequence();
  let current = readOrInitializeCheckpoint(input, statements);
  assertCheckpointIsValid(current, journalHead);
  if (input.projection.holdsStateInMemory === true) {
    input.projection.reset(input.connection);
    current = checkpoint(input.projection.name, 0, current.updatedAt);
    const aggregateTypes = input.projection.aggregateTypes;
    if (aggregateTypes !== undefined) {
      try {
        return replayOwnAggregateTypes(input, statements, aggregateTypes, journalHead);
      } catch (error) {
        if (!(error instanceof ReplayEventInvalid)) throw error;
        // A row that no longer decodes takes the full replay below, which
        // applies the valid prefix and quarantines the row exactly as before.
        input.projection.reset(input.connection);
      }
    }
  }

  while (current.lastSequence < journalHead) {
    let events: ReadonlyArray<EventEnvelope>;
    try {
      events = input.journal
        .replay(replayCursor(current.lastSequence, batchSize))
        .filter((event) => event.globalSequence <= journalHead);
    } catch (error) {
      if (!(error instanceof ReplayEventInvalid)) throw error;
      current = replayValidPrefixOneAtATime(input, statements, current, journalHead);
      try {
        input.journal.replay(replayCursor(current.lastSequence, 1));
      } catch (prefixError) {
        if (prefixError instanceof ReplayEventInvalid) {
          quarantine(input, prefixError, prefixError.reason);
        }
        throw prefixError;
      }
      continue;
    }
    if (events.length === 0) break;
    current = applyBatch(input, statements, events);
  }

  return current;
}

function replayOwnAggregateTypes(
  input: ReplayInput,
  statements: CheckpointStatements,
  aggregateTypes: ReadonlyArray<string>,
  journalHead: number,
): ProjectionCheckpoint {
  const batchSize = normalizeBatchSize(input.batchSize);
  let batch: Array<EventEnvelope> = [];
  for (const event of replayAggregateTypesInOrder(input.journal, aggregateTypes)) {
    if (event.globalSequence > journalHead) break;
    batch.push(event);
    if (batch.length === batchSize) {
      applyBatch(input, statements, batch);
      batch = [];
    }
  }
  if (batch.length > 0) applyBatch(input, statements, batch);
  // Every other row up to the head was never this projection's to apply.
  const updatedAt = input.clock();
  input.connection.transaction(() => {
    statements.upsert.run(input.projection.name, journalHead, updatedAt);
  })();
  return checkpoint(input.projection.name, journalHead, updatedAt);
}

export function rebuildProjection(input: ReplayInput): ProjectionCheckpoint {
  const result = rebuildProjections({ ...input, projections: [input.projection] });
  const rebuilt = result[0];
  if (rebuilt === undefined) throw new Error("projection rebuild result missing");
  return rebuilt;
}

export function rebuildProjections(
  input: Omit<ReplayInput, "projection"> & { readonly projections: ReadonlyArray<Projection> },
): ReadonlyArray<ProjectionCheckpoint> {
  if (input.projections.length === 0) return [];
  // Rows decoded before the rebuild describe the projection it replaces.
  forgetKeptRows(input.connection);
  let activeProjection = input.projections[0] as Projection;
  try {
    return input.connection.transaction(() => {
      const batchSize = normalizeBatchSize(input.batchSize);
      const statements = checkpointStatements(input.connection);
      const journalHead = input.journal.headSequence();

      for (const projection of input.projections) {
        activeProjection = projection;
        projection.reset(input.connection);
        statements.remove.run(projection.name);
      }

      // Single-pass fan-out across all target projections: decoding the journal
      // once instead of once per projection turns a 47-pass rebuild into 1 pass.
      const allScoped = input.projections.every(
        (projection) => projection.aggregateTypes !== undefined,
      );
      const applyEvent = (event: EventEnvelope) => {
        for (const projection of input.projections) {
          if (
            projection.aggregateTypes !== undefined &&
            !projection.aggregateTypes.includes(event.aggregateType)
          ) {
            continue;
          }
          activeProjection = projection;
          applyProjection(input.connection, projection, event);
        }
        input.onProgress?.(event.globalSequence);
      };

      if (journalHead > 0) {
        if (allScoped) {
          const aggregateTypes = [
            ...new Set(input.projections.flatMap((projection) => projection.aggregateTypes ?? [])),
          ];
          for (const event of replayAggregateTypesInOrder(input.journal, aggregateTypes)) {
            if (event.globalSequence > journalHead) break;
            applyEvent(event);
          }
        } else {
          let lastSequence = 0;
          while (lastSequence < journalHead) {
            const events = input.journal
              .replay(replayCursor(lastSequence, batchSize))
              .filter((event) => event.globalSequence <= journalHead);
            if (events.length === 0) break;
            for (const event of events) {
              applyEvent(event);
              lastSequence = event.globalSequence;
            }
          }
        }
      }

      const updatedAt = input.clock();
      const deleteQuarantine = input.connection.prepare(
        "DELETE FROM event_quarantine WHERE projection_name = ?",
      );
      return input.projections.map((projection) => {
        activeProjection = projection;
        statements.upsert.run(projection.name, journalHead, updatedAt);
        deleteQuarantine.run(projection.name);
        return checkpoint(projection.name, journalHead, updatedAt);
      });
    })();
  } catch (error) {
    const activeInput = { ...input, projection: activeProjection };
    if (error instanceof ReplayEventInvalid) {
      quarantine(activeInput, error, error.reason);
    }
    if (error instanceof ProjectionApplyFailure) {
      quarantine(activeInput, error.event, "projection-application-failed");
    }
    throwStorageFailure(activeProjection.name, "rebuild", error);
  }
}

function replayValidPrefixOneAtATime(
  input: ReplayInput,
  statements: CheckpointStatements,
  start: ProjectionCheckpoint,
  journalHead: number,
): ProjectionCheckpoint {
  let current = start;
  while (current.lastSequence < journalHead) {
    let events: ReadonlyArray<EventEnvelope>;
    try {
      events = input.journal.replay(replayCursor(current.lastSequence, 1));
    } catch (error) {
      if (error instanceof ReplayEventInvalid) return current;
      throw error;
    }
    const event = events[0];
    if (event === undefined || event.globalSequence > journalHead) return current;
    current = applyBatch(input, statements, [event]);
  }
  return current;
}

function applyBatch(
  input: ReplayInput,
  statements: CheckpointStatements,
  events: ReadonlyArray<EventEnvelope>,
): ProjectionCheckpoint {
  try {
    const result = input.connection.transaction(() => {
      const lastEvent = events.at(-1);
      if (lastEvent === undefined) {
        return checkpoint(input.projection.name, 0, input.clock());
      }
      for (const event of events) {
        applyProjection(input.connection, input.projection, event);
      }
      // One checkpoint write and schema decode per committed batch rather than
      // per event; any event failure rolls back the entire transaction.
      const updatedAt = input.clock();
      statements.upsert.run(input.projection.name, lastEvent.globalSequence, updatedAt);
      return checkpoint(input.projection.name, lastEvent.globalSequence, updatedAt);
    })();
    input.onProgress?.(result.lastSequence);
    return result;
  } catch (error) {
    if (error instanceof ProjectionApplyFailure) {
      quarantine(input, error.event, "projection-application-failed");
    }
    throw error;
  }
}

interface CheckpointStatements {
  readonly select: SqliteStatement;
  readonly upsert: SqliteStatement;
  readonly remove: SqliteStatement;
}

function checkpointStatements(connection: SqliteConnection): CheckpointStatements {
  return {
    select: connection.prepare(`
      SELECT last_sequence, updated_at
      FROM projection_checkpoints
      WHERE projection_name = ?
    `),
    upsert: connection.prepare(`
      INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT (projection_name) DO UPDATE SET
        last_sequence = excluded.last_sequence,
        updated_at = excluded.updated_at
    `),
    remove: connection.prepare("DELETE FROM projection_checkpoints WHERE projection_name = ?"),
  };
}

function readOrInitializeCheckpoint(
  input: ReplayInput,
  statements: CheckpointStatements,
): ProjectionCheckpoint {
  const row = statements.select.get(input.projection.name) as CheckpointRow | undefined;
  if (row !== undefined) {
    return checkpoint(input.projection.name, row.last_sequence, row.updated_at);
  }
  const updatedAt = input.clock();
  input.connection.transaction(() => {
    statements.upsert.run(input.projection.name, 0, updatedAt);
  })();
  return checkpoint(input.projection.name, 0, updatedAt);
}

function checkpoint(
  projectionName: string,
  lastSequence: number,
  updatedAt: string,
): ProjectionCheckpoint {
  return decodeCheckpoint({ projectionName, lastSequence, updatedAt });
}

function replayCursor(afterSequence: number, limit: number): ReplayCursor {
  return decodeReplayCursor({ afterSequence, limit });
}

function assertCheckpointIsValid(value: ProjectionCheckpoint, journalHead: number): void {
  if (classifyCheckpoint(value.lastSequence, journalHead) === "invalid") {
    throw new CheckpointAheadOfJournal({
      projectionName: value.projectionName,
      lastSequence: value.lastSequence,
      journalHead,
    });
  }
}

function quarantine(
  input: ReplayInput,
  event: QuarantinableEvent,
  reason: QuarantineReason,
): never {
  const failure = new ProjectionQuarantined({
    projectionName: input.projection.name,
    eventId: event.eventId,
    globalSequence: event.globalSequence,
    eventName: event.eventName,
    eventVersion: event.eventVersion,
    reason,
  });
  input.connection.transaction(() => {
    recordQuarantine(input.connection, input.projection.name, event, reason, input.clock());
  })();
  throw failure;
}

export function recordQuarantine(
  connection: SqliteConnection,
  projectionName: string,
  event: QuarantinableEvent,
  reason: QuarantineReason,
  observedAt: string,
): void {
  connection
    .prepare(`
      INSERT INTO event_quarantine (
        projection_name, global_sequence, event_id, reason, observed_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (projection_name, global_sequence) DO UPDATE SET
        event_id = excluded.event_id,
        reason = excluded.reason,
        observed_at = excluded.observed_at
    `)
    .run(projectionName, event.globalSequence, event.eventId, reason, observedAt);
}

/**
 * Applies one projection and records the span, so a stall during an append can
 * be traced to the projection that held the loop. Records on failure too: a
 * projection that throws after a long synchronous run still held it.
 */
export function applyTimed(
  projection: Projection,
  connection: SqliteConnection,
  event: EventEnvelope,
): void {
  const start = performance.now();
  try {
    projection.apply(connection, event);
  } finally {
    stallAttribution.recordSpan("projection", start, performance.now(), projection.name);
  }
}

/** `applyBatch` when the view has one, else `apply` on each event. */
export function applyBatchTimed(
  projection: Projection,
  connection: SqliteConnection,
  events: ReadonlyArray<EventEnvelope>,
): void {
  const start = performance.now();
  try {
    if (projection.applyBatch === undefined) {
      for (const event of events) projection.apply(connection, event);
    } else {
      projection.applyBatch(connection, events);
    }
  } finally {
    stallAttribution.recordSpan("projection", start, performance.now(), projection.name);
  }
}

function applyProjection(
  connection: SqliteConnection,
  projection: Projection,
  event: EventEnvelope,
): void {
  try {
    applyTimed(projection, connection, event);
  } catch (error) {
    if (isSqliteStorageFailure(error)) throw error;
    throw new ProjectionApplyFailure(event);
  }
}

function throwStorageFailure(
  projectionName: string,
  operation: "catch-up" | "rebuild",
  error: unknown,
): never {
  const failureKind = classifySqliteFailure(error);
  if (isStorageFailure(failureKind)) {
    throw new ProjectionStorageFailed({
      projectionName,
      operation,
      category: failureKind === "write-race" ? "busy" : "unavailable",
    });
  }
  throw error;
}

function isStorageFailure(
  failureKind: SqliteFailureKind | undefined,
): failureKind is "write-race" | "storage" {
  return failureKind === "write-race" || failureKind === "storage";
}

function normalizeBatchSize(batchSize: number | undefined): number {
  if (batchSize === undefined) return 100;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) return 100;
  return batchSize;
}
