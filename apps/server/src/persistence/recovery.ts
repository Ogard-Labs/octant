import { Data } from "effect";
import type { ReplayFailureReason } from "./journalErrors";
import type { Journal, JournalCompatibility } from "./journal";
import {
  type Projection,
  ProjectionQuarantined,
  ProjectionRegistry,
  rebuildProjection,
  rebuildProjections,
} from "./projection";
import type { SqliteConnection } from "./sqlitePort";

export type DatabaseRecoveryState = "current" | "lagging" | "invalid" | "quarantined";

export interface DatabaseStatus {
  readonly migrationVersion: number;
  readonly journalHead: number;
  readonly aggregateCount: number;
  readonly projections: ReadonlyArray<{
    readonly name: string;
    readonly lastSequence: number;
    readonly lag: number;
  }>;
  readonly quarantineCount: number;
  readonly integrity: "ok" | "failed";
  /**
   * Readiness, judged by the authoritative projections alone. A held derived
   * view lags or is quarantined without making the store unready: no command
   * or authority check reads it, so it is listed in `heldDerivedViews`
   * instead, and db:rebuild repairs it.
   */
  readonly state: DatabaseRecoveryState;
  /**
   * Derived views that are quarantined, or lag although they apply inside the
   * append, present only when any are. db:rebuild repairs them.
   */
  readonly heldDerivedViews?: ReadonlyArray<string>;
  /**
   * Batched derived views that lag without a quarantine row: events committed
   * before a crash the views had not flushed yet. The next start's catch-up
   * applies them; they need no rebuild.
   */
  readonly pendingDerivedViews?: ReadonlyArray<string>;
  readonly recoveryReason?: "journal-incompatible";
}

export type DatabaseVerificationIssue =
  | {
      readonly kind: "sqlite-integrity-check";
    }
  | {
      readonly kind: "aggregate-version-gap";
      readonly aggregateType: string;
      readonly expectedVersion: number;
      readonly actualVersion: number;
    }
  | {
      readonly kind: "aggregate-head-mismatch";
      readonly aggregateType: string;
      readonly journalVersion: number;
      readonly headVersion: number | null;
      readonly journalSequence: number;
      readonly headSequence: number | null;
    }
  | {
      readonly kind: "aggregate-head-orphan";
      readonly aggregateType: string;
    }
  | {
      readonly kind: "checkpoint-ahead";
      readonly projectionName: string;
      readonly lastSequence: number;
      readonly journalHead: number;
    }
  | {
      readonly kind: "journal-incompatible";
      readonly reason: ReplayFailureReason;
    };

export interface DatabaseVerification {
  readonly valid: boolean;
  readonly state: DatabaseRecoveryState;
  readonly integrity: "ok" | "failed";
  readonly issues: ReadonlyArray<DatabaseVerificationIssue>;
}

export interface RecoveryInput {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly compatibility?: JournalCompatibility;
  readonly projections: ProjectionRegistry;
  /**
   * The journal sequence an earlier start of this same build already verified
   * (the startup watermark). Rows at or below it skip the structural walk and
   * SQLite's integrity check; rows above it are always checked, and anything
   * suspicious falls back to the full inspection. Omitted or 0 inspects all.
   */
  readonly verifiedThrough?: number;
  /**
   * `quick` runs SQLite's `quick_check`, which walks pages and records but does
   * not compare indexes with their tables. Only a start uses it: the first
   * start of a new build had to run the full check before the host listened,
   * and that grew with the store on every update. Diagnostics, `db:verify`
   * and `db:rebuild` keep the full check.
   */
  readonly integrityCheck?: "full" | "quick";
  /**
   * The outcome of SQLite's check when it already ran elsewhere: on the store
   * worker's connection, so the host thread does not hold every client for
   * the half second `integrity_check` takes on a large store. The journal
   * walk below still runs here.
   */
  readonly sqliteIntegrity?: "ok" | "failed";
}

export interface RebuildInput extends RecoveryInput {
  readonly journal: Journal;
  readonly clock: () => string;
  /** The journal sequence a rebuild has reached; see `ReplayInput.onProgress`. */
  readonly onProgress?: (sequence: number) => void;
}

export interface RebuildResult {
  readonly rebuilt: ReadonlyArray<string>;
  readonly journalHead: number;
  /** Derived views that still could not apply an event and stay quarantined. */
  readonly held?: ReadonlyArray<string>;
}

export class UnknownProjection extends Data.TaggedError("UnknownProjection")<{
  readonly projectionName: string;
}> {}

export class IsolatedProjectionRebuildRejected extends Data.TaggedError(
  "IsolatedProjectionRebuildRejected",
)<{
  readonly projectionName: string;
  readonly dependentProjectionName: string;
}> {}

interface CheckpointRow {
  readonly projection_name: string;
  readonly last_sequence: number;
}

interface QuarantineCountRow {
  readonly projection_name: string;
  readonly count: number;
}

export function databaseStatus(input: RecoveryInput): DatabaseStatus {
  return inspectDatabase(input).status;
}

export function verifyDatabase(input: RecoveryInput): DatabaseVerification {
  const inspection = inspectDatabase(input);
  return {
    valid: inspection.issues.length === 0 && inspection.status.quarantineCount === 0,
    state: inspection.status.state,
    integrity: inspection.status.integrity,
    issues: inspection.issues,
  };
}

function inspectDatabase(input: RecoveryInput): {
  readonly status: DatabaseStatus;
  readonly issues: ReadonlyArray<DatabaseVerificationIssue>;
} {
  const migrationVersion = numberValue(
    input.connection
      .prepare("SELECT coalesce(max(version), 0) AS value FROM schema_migrations")
      .get(),
  );
  const journalHead = numberValue(
    input.connection
      .prepare("SELECT coalesce(max(global_sequence), 0) AS value FROM event_journal")
      .get(),
  );
  const verifiedThrough = input.verifiedThrough ?? 0;
  const verifiedAggregateCount = checkedAggregateCount(input.connection, verifiedThrough);
  // Only a clean start of an already-verified build can skip SQLite's
  // integrity check. A new build, a fresh diagnostic or a suspect tail
  // still requires the check even if the aggregate probe succeeds.
  const integrityOk =
    (verifiedThrough > 0 && verifiedAggregateCount !== undefined) ||
    input.sqliteIntegrity === "ok" ||
    (input.sqliteIntegrity === undefined &&
      input.connection.pragma(
        input.integrityCheck === "quick" ? "quick_check" : "integrity_check",
        {
          simple: true,
        },
      ) === "ok");
  const issues: Array<DatabaseVerificationIssue> = [];
  if (!integrityOk) issues.push({ kind: "sqlite-integrity-check" });
  const compatibility = input.compatibility ?? input.journal.inspectCompatibility();
  if (!compatibility.compatible) {
    issues.push({ kind: "journal-incompatible", reason: compatibility.issue.reason });
  }

  const aggregateCount =
    integrityOk && verifiedAggregateCount !== undefined
      ? verifiedAggregateCount
      : inspectAggregateHistory(input.connection, issues);

  const quarantineRows = input.connection
    .prepare(
      "SELECT projection_name, count(*) AS count FROM event_quarantine GROUP BY projection_name",
    )
    .all() as ReadonlyArray<QuarantineCountRow>;
  const derivedNames = new Set(
    input.projections
      .all()
      .filter((projection) => projection.derived === true)
      .map((projection) => projection.name),
  );
  const batchedNames = new Set(
    input.projections
      .all()
      .filter((projection) => projection.batched === true)
      .map((projection) => projection.name),
  );
  let quarantineCount = 0;
  let authoritativeQuarantineCount = 0;
  const quarantinedDerived = new Set<string>();
  for (const row of quarantineRows) {
    quarantineCount += row.count;
    if (derivedNames.has(row.projection_name)) quarantinedDerived.add(row.projection_name);
    else authoritativeQuarantineCount += row.count;
  }
  const checkpoints = input.connection
    .prepare("SELECT projection_name, last_sequence FROM projection_checkpoints")
    .all() as ReadonlyArray<CheckpointRow>;
  const checkpointsByName = new Map(
    checkpoints.map((checkpoint) => [checkpoint.projection_name, checkpoint.last_sequence]),
  );
  const projections = input.projections.all().map((projection) => {
    const lastSequence = checkpointsByName.get(projection.name) ?? 0;
    return {
      name: projection.name,
      lastSequence,
      lag: Math.max(journalHead - lastSequence, 0),
    };
  });
  for (const checkpoint of checkpoints) {
    if (checkpoint.last_sequence > journalHead) {
      issues.push({
        kind: "checkpoint-ahead",
        projectionName: checkpoint.projection_name,
        lastSequence: checkpoint.last_sequence,
        journalHead,
      });
    }
  }
  const lagging = projections.some(
    (projection) => projection.lag > 0 && !derivedNames.has(projection.name),
  );
  const pendingDerivedViews = projections
    .filter(
      (projection) =>
        batchedNames.has(projection.name) &&
        projection.lag > 0 &&
        !quarantinedDerived.has(projection.name),
    )
    .map((projection) => projection.name);
  const heldDerivedViews = projections
    .filter(
      (projection) =>
        derivedNames.has(projection.name) &&
        !pendingDerivedViews.includes(projection.name) &&
        (projection.lag > 0 || quarantinedDerived.has(projection.name)),
    )
    .map((projection) => projection.name);

  return {
    status: {
      migrationVersion,
      journalHead,
      aggregateCount,
      projections,
      quarantineCount,
      integrity: integrityOk ? "ok" : "failed",
      state: classifyState({
        invalid: issues.length > 0,
        quarantineCount: authoritativeQuarantineCount,
        lagging,
      }),
      ...(heldDerivedViews.length === 0 ? {} : { heldDerivedViews }),
      ...(pendingDerivedViews.length === 0 ? {} : { pendingDerivedViews }),
      ...(compatibility.compatible ? {} : { recoveryReason: "journal-incompatible" as const }),
    },
    issues,
  };
}

/**
 * Keep the full walk in SQLite. Only damaged rows cross into the host, and
 * the check does not retain two maps of aggregate IDs during a cold start.
 * Version gaps follow commit order. The head must match the row with the
 * highest version even if those versions were committed out of order.
 */
function inspectAggregateHistory(
  connection: SqliteConnection,
  issues: DatabaseVerificationIssue[],
): number {
  const gaps = connection
    .prepare(`
    SELECT aggregate_type, expected, aggregate_version FROM (
      SELECT aggregate_type, aggregate_version, 1 + lag(aggregate_version, 1, 0) OVER (
        PARTITION BY aggregate_type, aggregate_id ORDER BY global_sequence
      ) AS expected
      FROM event_journal
    ) WHERE aggregate_version <> expected
  `)
    .all() as ReadonlyArray<{
    readonly aggregate_type: string;
    readonly expected: number;
    readonly aggregate_version: number;
  }>;
  for (const gap of gaps) {
    issues.push({
      kind: "aggregate-version-gap",
      aggregateType: gap.aggregate_type,
      expectedVersion: gap.expected,
      actualVersion: gap.aggregate_version,
    });
  }

  // The unique (type, id, version) key makes the latest version unambiguous.
  const mismatches = connection
    .prepare(`
    WITH latest AS (
      SELECT aggregate_type, aggregate_id, max(aggregate_version) AS aggregate_version
      FROM event_journal GROUP BY aggregate_type, aggregate_id
    )
    SELECT event.aggregate_type, event.aggregate_version, event.global_sequence,
           head.aggregate_version AS head_version, head.last_sequence
    FROM latest
    JOIN event_journal AS event USING (aggregate_type, aggregate_id, aggregate_version)
    LEFT JOIN aggregate_heads AS head USING (aggregate_type, aggregate_id)
    WHERE head.aggregate_version IS NOT event.aggregate_version
       OR head.last_sequence IS NOT event.global_sequence
  `)
    .all() as ReadonlyArray<{
    readonly aggregate_type: string;
    readonly aggregate_version: number;
    readonly global_sequence: number;
    readonly head_version: number | null;
    readonly last_sequence: number | null;
  }>;
  let missing = 0;
  for (const row of mismatches) {
    if (row.head_version === null) missing++;
    issues.push({
      kind: "aggregate-head-mismatch",
      aggregateType: row.aggregate_type,
      journalVersion: row.aggregate_version,
      headVersion: row.head_version,
      journalSequence: row.global_sequence,
      headSequence: row.last_sequence,
    });
  }

  const orphans = connection
    .prepare(`
    SELECT aggregate_type FROM aggregate_heads AS head
    WHERE NOT EXISTS (
      SELECT 1 FROM event_journal AS event
      WHERE event.aggregate_type = head.aggregate_type AND event.aggregate_id = head.aggregate_id
    )
  `)
    .all() as ReadonlyArray<{ readonly aggregate_type: string }>;
  for (const orphan of orphans) {
    issues.push({ kind: "aggregate-head-orphan", aggregateType: orphan.aggregate_type });
  }
  const stored = numberValue(
    connection.prepare("SELECT count(*) AS value FROM aggregate_heads").get(),
  );
  return stored + missing - orphans.length;
}

/**
 * The unique (type, id, version) key makes each predecessor unambiguous.
 * Every version above one must have its immediate predecessor earlier in
 * commit order. This also checks the first new row against the trusted prefix.
 * A failed probe falls back to the full walk for exact damage diagnostics.
 */
function checkedAggregateCount(
  connection: SqliteConnection,
  verifiedThrough: number,
): number | undefined {
  // On a full walk let SQLite scan the covering index. On a later start seek
  // directly to the tail, without copying or sorting it in host memory.
  const tail = verifiedThrough > 0;
  const gap = connection
    .prepare(`
      SELECT 1 FROM event_journal AS event
      WHERE ${tail ? "event.global_sequence > ? AND" : ""}
        event.aggregate_version <> 1 AND NOT EXISTS (
          SELECT 1 FROM event_journal AS prior
          WHERE prior.aggregate_type = event.aggregate_type
            AND prior.aggregate_id = event.aggregate_id
            AND prior.aggregate_version = event.aggregate_version - 1
            AND prior.global_sequence < event.global_sequence
        )
      LIMIT 1
    `)
    .get(...(tail ? [verifiedThrough] : []));
  if (gap !== undefined) return undefined;
  const unanchoredHead = connection
    .prepare(`
      SELECT 1 FROM aggregate_heads AS head
      WHERE NOT EXISTS (
        SELECT 1 FROM event_journal AS event
        WHERE event.aggregate_type = head.aggregate_type
          AND event.aggregate_id = head.aggregate_id
          AND event.global_sequence = head.last_sequence
          AND event.aggregate_version = head.aggregate_version
      )
      LIMIT 1
    `)
    .get();
  if (unanchoredHead !== undefined) return undefined;
  // The watermark watches journal writes only. Always check every head. A head
  // that went missing, or fell back to an older row, for an aggregate whose
  // rows are all verified would otherwise pass. Both reads below use the
  // journal's unique (type, id, version) index and decode no rows.
  const staleHead = connection
    .prepare(`
      SELECT 1 FROM aggregate_heads AS head
      WHERE EXISTS (
        SELECT 1 FROM event_journal AS event
        WHERE event.aggregate_type = head.aggregate_type
          AND event.aggregate_id = head.aggregate_id
          AND event.aggregate_version > head.aggregate_version
      )
      LIMIT 1
    `)
    .get();
  if (staleHead !== undefined) return undefined;
  const headSummary = connection
    .prepare(
      "SELECT count(*) AS count, COALESCE(SUM(aggregate_version), 0) AS total_events FROM aggregate_heads",
    )
    .get() as { readonly count: number; readonly total_events: number };
  // Every head names an existing row of its own aggregate (checked above), no
  // aggregate exceeds its head, and every verified/tail aggregate has
  // contiguous versions 1..head, so matching total event counts mean no
  // aggregate lacks a head without scanning DISTINCT over the whole journal.
  const eventCount = numberValue(
    connection.prepare("SELECT count(*) AS value FROM event_journal").get(),
  );
  if (headSummary.total_events !== eventCount) return undefined;
  return headSummary.count;
}

/**
 * Damage a full rebuild from the journal repairs without changing the journal.
 * Every issue here lives in a projection table (aggregate heads are one) or a
 * projection checkpoint. A failed SQLite integrity check, a version gap inside
 * the journal, or a journal row this build cannot decode is journal damage: a
 * rebuild would replay the same rows and cannot fix it, so it stays a refusal.
 */
const PROJECTION_ISSUE_KINDS: ReadonlySet<DatabaseVerificationIssue["kind"]> = new Set([
  "aggregate-head-mismatch",
  "aggregate-head-orphan",
  "checkpoint-ahead",
]);

export function damageIsProjectionOnly(verification: DatabaseVerification): boolean {
  return (
    verification.integrity === "ok" &&
    verification.issues.every((issue) => PROJECTION_ISSUE_KINDS.has(issue.kind))
  );
}

/**
 * Rebuilds the authoritative projections as one unit, then each derived view
 * on its own. A derived view that still cannot apply an event is quarantined
 * again and reported as held, without undoing the authoritative repair: no
 * authoritative projection depends on a derived one.
 */
export function rebuildAll(input: RebuildInput): RebuildResult {
  // The Work turn projection lives in memory and rebuilds at each start; a
  // full rebuild drops its snapshot so that start replays the journal whole.
  input.connection.prepare("DELETE FROM work_turn_projection_snapshot").run();
  const ordered = orderByDependencies(input.projections.all());
  const authoritative = ordered.filter((projection) => projection.derived !== true);
  rebuildProjections({
    connection: input.connection,
    journal: input.journal,
    projections: authoritative,
    clock: input.clock,
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
  });
  const rebuilt = authoritative.map((projection) => projection.name);
  const held: Array<string> = [];
  for (const projection of ordered) {
    if (projection.derived !== true) continue;
    try {
      rebuildProjection({
        connection: input.connection,
        journal: input.journal,
        projection,
        clock: input.clock,
        ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
      });
      rebuilt.push(projection.name);
    } catch (error) {
      if (!(error instanceof ProjectionQuarantined)) throw error;
      held.push(projection.name);
    }
  }
  return {
    rebuilt,
    journalHead: input.journal.headSequence(),
    ...(held.length === 0 ? {} : { held }),
  };
}

export function rebuildProjectionByName(
  input: RebuildInput & { readonly projectionName: string },
): RebuildResult {
  const projection = input.projections.get(input.projectionName);
  if (projection === undefined) {
    throw new UnknownProjection({ projectionName: input.projectionName });
  }
  const dependent = input.projections
    .all()
    .find((candidate) => candidate.dependencies.includes(projection.name));
  if (dependent !== undefined) {
    throw new IsolatedProjectionRebuildRejected({
      projectionName: projection.name,
      dependentProjectionName: dependent.name,
    });
  }
  rebuildProjection({
    connection: input.connection,
    journal: input.journal,
    projection,
    clock: input.clock,
  });
  return { rebuilt: [projection.name], journalHead: input.journal.headSequence() };
}

function orderByDependencies(projections: ReadonlyArray<Projection>): ReadonlyArray<Projection> {
  const byName = new Map(projections.map((projection) => [projection.name, projection]));
  const visited = new Set<string>();
  const ordered: Array<Projection> = [];

  function visit(projection: Projection): void {
    if (visited.has(projection.name)) return;
    for (const dependencyName of projection.dependencies) {
      const dependency = byName.get(dependencyName);
      if (dependency !== undefined) visit(dependency);
    }
    visited.add(projection.name);
    ordered.push(projection);
  }
  for (const projection of projections) visit(projection);
  return ordered;
}

function numberValue(row: unknown): number {
  return (row as { readonly value: number }).value;
}

function classifyState(input: {
  readonly invalid: boolean;
  readonly quarantineCount: number;
  readonly lagging: boolean;
}): DatabaseRecoveryState {
  if (input.invalid) return "invalid";
  if (input.quarantineCount > 0) return "quarantined";
  if (input.lagging) return "lagging";
  return "current";
}
