import { immutableProjection } from "./immutableProjection";
import {
  AggregateId as AggregateIdSchema,
  CODE_EVENT_NAMES,
  THREAD_LINKED_ISSUES_AGGREGATE,
  decodeCodeCheckoutIdentity,
  decodeCodeFileReference,
  decodeCodeRuntimeWork,
  decodeCodeSettings,
  decodeCodeSettingsUpdated,
  decodeCodeThreadView,
  decodePersistedCodeThread,
  decodePersistedCodeThreadCreated,
  decodePersistedCodeThreadUpdated,
  decodeCodeCheckoutObserved,
  decodeCodeCheckoutRemoved,
  decodeCodeFileReferenceUpdated,
  decodeCodeRuntimeWorkUpdated,
  decodeCodeReviewFinding,
  decodeCodeReviewFindingUpdated,
  decodeCodeThreadFollowUp,
  decodePersistedCodeThreadFollowUpUpdated,
  decodeCodePlannerDesignation,
  decodeCodePlannerDesignationUpdated,
  decodeCodePlannerProposalUpdated,
  decodeCodePlannerWorkProposal,
  decodeCodeThreadActivity,
  decodeProjectId,
  type CodePlannerDesignation,
  type CodePlannerProposalId,
  type CodePlannerWorkProposal,
  type CodeThreadActivity,
  type CodeThreadFollowUp,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type CodeFileId,
  type CodeFileReference,
  type CodeRuntimeWork,
  type CodeRuntimeWorkId,
  type CodeReviewFindingId,
  type CodeReviewFinding,
  type CodeThread,
  type CodeThreadId,
  type CodeThreadView,
  type EventEnvelope,
  type ProjectId,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { codeOperationEventIsTurnActivity } from "@octant/domain/code-thread-activity-policy";
import { followUpAwaitsPerson } from "@octant/domain/code-pull-request-switch-policy";
import { Schema } from "effect";
import type { ArchivedThreadsPosition } from "../archivedThreadsPage";
import { archivePageSql } from "./archivedThreads";
import type { Projection } from "./projection";
import type { Journal } from "./journal";
import {
  assertCodeProjectionSchema,
  CODE_PROJECTION_SCHEMA_VERSION,
  CODE_SETTINGS_KEY,
  type CodeCheckoutProjectionRow,
  type CodeFileProjectionRow,
  type CodeRuntimeProjectionRow,
  type CodeReviewProjectionRow,
  type CodeSettingsProjectionRow,
  type CodeThreadActivityProjectionRow,
  type CodeThreadProjectionRow,
  type ProjectedCodeSettings,
} from "./codePersistenceSchema";
import type { SqliteConnection } from "./sqlitePort";
import { keptRowsOf } from "./keptRows";
import { decodeUsageResumeRow, readUsageResumeState } from "./usageResumeProjection";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateIdSchema);
export const CODE_SETTINGS_AGGREGATE_ID = decodeAggregateId("00000000-0000-4000-8000-000000000020");

const codeEventNames = new Set<string>([
  ...CODE_EVENT_NAMES,
  "code.review-finding-updated@1",
  "code.follow-up-updated@1",
  "code.operation-event-recorded@1",
  "code.planner-designation-updated@1",
  "code.planner-proposal-updated@1",
]);

export const CODE_FOLLOW_UP_AGGREGATE_TYPE = "code-thread-follow-up";
export const CODE_OPERATION_AGGREGATE_TYPE = "code-operation";
export const CODE_PLANNER_AGGREGATE_TYPE = "code-planner";
export const CODE_PLANNER_PROPOSAL_AGGREGATE_TYPE = "code-planner-proposal";

export class CodeProjection implements Projection {
  readonly name = "code";
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];

  reset(connection: SqliteConnection): void {
    connection.exec(`
      DELETE FROM code_planner_proposal_projection;
      DELETE FROM code_planner_projection;
      DELETE FROM code_thread_activity_projection;
      DELETE FROM code_thread_follow_up_projection;
      DELETE FROM code_review_projection;
      DELETE FROM code_runtime_projection;
      DELETE FROM code_file_projection;
      DELETE FROM code_checkout_projection;
      DELETE FROM code_thread_projection;
      DELETE FROM code_settings_projection;
    `);
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (!codeEventNames.has(event.eventName)) return;
    assertEnvelope(event.eventVersion === 1);

    switch (event.eventName) {
      case "code.settings-updated@1": {
        assertEnvelope(
          event.aggregateType === "code-settings" &&
            String(event.aggregateId) === String(CODE_SETTINGS_AGGREGATE_ID),
        );
        const settings = decodeProjection(() => decodeCodeSettingsUpdated(event.payload).settings);
        assertEnvelope(settings.version === event.aggregateVersion);
        connection
          .prepare(`
            INSERT INTO code_settings_projection (
              projection_key, schema_version, settings_json, aggregate_version, last_sequence
            ) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (projection_key) DO UPDATE SET
              schema_version = excluded.schema_version,
              settings_json = excluded.settings_json,
              aggregate_version = excluded.aggregate_version,
              last_sequence = excluded.last_sequence
            WHERE excluded.aggregate_version > code_settings_projection.aggregate_version
          `)
          .run(
            CODE_SETTINGS_KEY,
            CODE_PROJECTION_SCHEMA_VERSION,
            JSON.stringify(settings),
            event.aggregateVersion,
            event.globalSequence,
          );
        return;
      }
      case "code.thread-created@1":
      case "code.thread-updated@1": {
        assertEnvelope(event.aggregateType === "code-thread");
        // Replay through the persisted variant so pre-outcome journals (which
        // embed a delivery target without an `outcomeKind`) still decode,
        // defaulting the missing kind. New events always carry a confirmed one.
        const thread = decodeProjection(() =>
          event.eventName === "code.thread-created@1"
            ? decodePersistedCodeThreadCreated(event.payload).thread
            : decodePersistedCodeThreadUpdated(event.payload).thread,
        );
        assertEnvelope(
          String(thread.id) === String(event.aggregateId) &&
            thread.version === event.aggregateVersion,
        );
        upsertThread(connection, thread, event);
        return;
      }
      case "code.checkout-observed@1": {
        assertEnvelope(event.aggregateType === "code-checkout");
        const checkout = decodeProjection(() => decodeCodeCheckoutObserved(event.payload).checkout);
        assertEnvelope(String(checkout.id) === String(event.aggregateId));
        upsertCheckout(connection, checkout, event);
        return;
      }
      case "code.checkout-removed@1": {
        assertEnvelope(event.aggregateType === "code-checkout");
        const removed = decodeProjection(() => decodeCodeCheckoutRemoved(event.payload));
        assertEnvelope(String(removed.checkoutId) === String(event.aggregateId));
        deleteCheckout(connection, removed.checkoutId, event);
        return;
      }
      case "code.file-reference-updated@1": {
        assertEnvelope(event.aggregateType === "code-file");
        const file = decodeProjection(() => decodeCodeFileReferenceUpdated(event.payload).file);
        assertEnvelope(
          String(file.id) === String(event.aggregateId) && file.version === event.aggregateVersion,
        );
        upsertFile(connection, file, event);
        return;
      }
      case "code.runtime-work-updated@1": {
        assertEnvelope(event.aggregateType === "code-runtime");
        const work = decodeProjection(() => decodeCodeRuntimeWorkUpdated(event.payload).work);
        assertEnvelope(String(work.id) === String(event.aggregateId));
        upsertRuntimeWork(connection, work, event);
        return;
      }
      case "code.review-finding-updated@1": {
        assertEnvelope(event.aggregateType === "code-review-finding");
        const finding = decodeProjection(
          () => decodeCodeReviewFindingUpdated(event.payload).finding,
        );
        assertEnvelope(
          String(finding.id) === String(event.aggregateId) &&
            finding.version === event.aggregateVersion,
        );
        upsertReviewFinding(connection, finding, event);
        return;
      }
      case "code.operation-event-recorded@1": {
        assertEnvelope(event.aggregateType === CODE_OPERATION_AGGREGATE_TYPE);
        const frame = decodeProjection(() => decodeCodeOperationEventFrame(event.payload));
        assertEnvelope(String(frame.operationId) === String(event.aggregateId));
        // The operation aggregate is per turn, so its version says nothing about
        // the thread. The journal's global sequence is what orders one thread's
        // turns against each other, and it only ever grows. Every operation
        // event moves it, a read of the checkout included, so when the thread's
        // conversation last moved is kept beside it.
        upsertThreadActivity(
          connection,
          frame.threadId,
          event.globalSequence,
          codeOperationEventIsTurnActivity(frame.event) ? frame.occurredAt : null,
        );
        return;
      }
      case "code.follow-up-updated@1": {
        assertEnvelope(event.aggregateType === CODE_FOLLOW_UP_AGGREGATE_TYPE);
        const followUp = decodeProjection(
          () => decodePersistedCodeThreadFollowUpUpdated(event.payload).followUp,
        );
        assertEnvelope(String(followUp.threadId) === String(event.aggregateId));
        upsertFollowUp(connection, followUp, event);
        return;
      }
      case "code.planner-designation-updated@1": {
        assertEnvelope(event.aggregateType === CODE_PLANNER_AGGREGATE_TYPE);
        const designation = decodeProjection(
          () => decodeCodePlannerDesignationUpdated(event.payload).designation,
        );
        assertEnvelope(String(designation.projectId) === String(event.aggregateId));
        upsertPlannerDesignation(connection, designation, event);
        return;
      }
      case "code.planner-proposal-updated@1": {
        assertEnvelope(event.aggregateType === CODE_PLANNER_PROPOSAL_AGGREGATE_TYPE);
        const proposal = decodeProjection(
          () => decodeCodePlannerProposalUpdated(event.payload).proposal,
        );
        assertEnvelope(String(proposal.id) === String(event.aggregateId));
        upsertPlannerProposal(connection, proposal, event);
      }
    }
  }
}

function upsertPlannerDesignation(
  connection: SqliteConnection,
  designation: CodePlannerDesignation,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_planner_projection (
        project_id, planner_thread_id, schema_version, designation_json,
        aggregate_version, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (project_id) DO UPDATE SET
        planner_thread_id = excluded.planner_thread_id,
        schema_version = excluded.schema_version,
        designation_json = excluded.designation_json,
        aggregate_version = excluded.aggregate_version,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version >= code_planner_projection.aggregate_version
    `)
    .run(
      designation.projectId,
      designation.kind === "designated" ? designation.plannerThreadId : null,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(designation),
      event.aggregateVersion,
      event.globalSequence,
    );
}

function upsertPlannerProposal(
  connection: SqliteConnection,
  proposal: CodePlannerWorkProposal,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_planner_proposal_projection (
        proposal_id, project_id, status, schema_version, proposal_json,
        aggregate_version, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (proposal_id) DO UPDATE SET
        project_id = excluded.project_id,
        status = excluded.status,
        schema_version = excluded.schema_version,
        proposal_json = excluded.proposal_json,
        aggregate_version = excluded.aggregate_version,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version >= code_planner_proposal_projection.aggregate_version
    `)
    .run(
      proposal.id,
      proposal.projectId,
      proposal.status,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(proposal),
      event.aggregateVersion,
      event.globalSequence,
    );
}

export function readCodePlannerDesignation(
  connection: SqliteConnection,
  projectId: ProjectId,
): CodePlannerDesignation | undefined {
  const row = connection
    .prepare(
      "SELECT schema_version, designation_json FROM code_planner_projection WHERE project_id = ?",
    )
    .get(projectId) as
    | { readonly schema_version: number; readonly designation_json: string }
    | undefined;
  if (row === undefined) return undefined;
  assertCodeProjectionSchema(row.schema_version);
  return decodeCodePlannerDesignation(JSON.parse(row.designation_json));
}

export function readCodePlannerAggregateVersion(
  connection: SqliteConnection,
  projectId: ProjectId,
): number {
  const row = connection
    .prepare(
      "SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?",
    )
    .get(CODE_PLANNER_AGGREGATE_TYPE, projectId) as
    | { readonly aggregate_version: number }
    | undefined;
  return row?.aggregate_version ?? 0;
}

export interface ProjectedCodePlannerProposal {
  readonly proposal: CodePlannerWorkProposal;
  readonly proposalVersion: number;
}

export function readCodePlannerProposal(
  connection: SqliteConnection,
  proposalId: CodePlannerProposalId,
): ProjectedCodePlannerProposal | undefined {
  const row = connection
    .prepare(
      "SELECT schema_version, proposal_json, aggregate_version FROM code_planner_proposal_projection WHERE proposal_id = ?",
    )
    .get(proposalId) as
    | {
        readonly schema_version: number;
        readonly proposal_json: string;
        readonly aggregate_version: number;
      }
    | undefined;
  if (row === undefined) return undefined;
  assertCodeProjectionSchema(row.schema_version);
  return {
    proposal: decodeCodePlannerWorkProposal(JSON.parse(row.proposal_json)),
    proposalVersion: row.aggregate_version,
  };
}

/** Every proposal for a Project, newest journal activity first. */
export function readCodePlannerProposals(
  connection: SqliteConnection,
  projectId: ProjectId,
): ReadonlyArray<ProjectedCodePlannerProposal> {
  return (
    connection
      .prepare(
        `SELECT schema_version, proposal_json, aggregate_version
         FROM code_planner_proposal_projection
         WHERE project_id = ?
         ORDER BY last_sequence DESC, proposal_id ASC`,
      )
      .all(projectId) as ReadonlyArray<{
      readonly schema_version: number;
      readonly proposal_json: string;
      readonly aggregate_version: number;
    }>
  ).map((row) => {
    assertCodeProjectionSchema(row.schema_version);
    return {
      proposal: decodeCodePlannerWorkProposal(JSON.parse(row.proposal_json)),
      proposalVersion: row.aggregate_version,
    };
  });
}

export function countPendingCodePlannerProposals(
  connection: SqliteConnection,
  projectId: ProjectId,
): number {
  const row = connection
    .prepare(
      "SELECT COUNT(*) AS pending FROM code_planner_proposal_projection WHERE project_id = ? AND status = 'pending'",
    )
    .get(projectId) as { readonly pending: number } | undefined;
  return row?.pending ?? 0;
}

/**
 * The position of the thread's latest operation event and, apart from it, the
 * time of its latest event that was a turn moving (`turnAt`, null for any
 * other event). Events arrive in journal order, so an event the row already
 * counted changes nothing, and a rebuild ends on the same row.
 */
function upsertThreadActivity(
  connection: SqliteConnection,
  threadId: CodeThreadId,
  globalSequence: number,
  turnAt: string | null,
): void {
  connection
    .prepare(`
      INSERT INTO code_thread_activity_projection (
        thread_id, schema_version, last_sequence, last_turn_at
      )
      VALUES (?, ?, ?, ?)
      ON CONFLICT (thread_id) DO UPDATE SET
        schema_version = excluded.schema_version,
        last_sequence = excluded.last_sequence,
        last_turn_at = coalesce(excluded.last_turn_at, code_thread_activity_projection.last_turn_at)
      WHERE excluded.last_sequence > code_thread_activity_projection.last_sequence
    `)
    .run(threadId, CODE_PROJECTION_SCHEMA_VERSION, globalSequence, turnAt);
}

function upsertFollowUp(
  connection: SqliteConnection,
  followUp: CodeThreadFollowUp,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_thread_follow_up_projection (
        thread_id, schema_version, follow_up_json, state, aggregate_version, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (thread_id) DO UPDATE SET
        schema_version = excluded.schema_version,
        follow_up_json = excluded.follow_up_json,
        state = excluded.state,
        aggregate_version = excluded.aggregate_version,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version >= code_thread_follow_up_projection.aggregate_version
    `)
    .run(
      followUp.threadId,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(followUp),
      followUp.state,
      event.aggregateVersion,
      event.globalSequence,
    );
}

export function readCodeThreadFollowUp(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): CodeThreadFollowUp | undefined {
  const row = connection
    .prepare(
      "SELECT schema_version, follow_up_json FROM code_thread_follow_up_projection WHERE thread_id = ?",
    )
    .get(threadId) as
    | { readonly schema_version: number; readonly follow_up_json: string }
    | undefined;
  if (row === undefined) return undefined;
  assertCodeProjectionSchema(row.schema_version);
  return decodeCodeThreadFollowUp(JSON.parse(row.follow_up_json));
}

/** Read open follow-ups together so board attention can exclude optional Auto-fix offers. */
export function readOpenCodeFollowUpThreadIds(
  connection: SqliteConnection,
  threadIds: ReadonlyArray<CodeThreadId>,
): ReadonlySet<string> {
  if (threadIds.length === 0) return new Set();
  const rows = connection
    .prepare(
      `SELECT thread_id, schema_version, follow_up_json FROM code_thread_follow_up_projection
       WHERE thread_id IN (SELECT value FROM json_each(?)) AND state = 'open'`,
    )
    .all(JSON.stringify(threadIds)) as ReadonlyArray<{
    readonly thread_id: string;
    readonly schema_version: number;
    readonly follow_up_json: string;
  }>;
  const waiting = new Set<string>();
  for (const row of rows) {
    assertCodeProjectionSchema(row.schema_version);
    if (followUpAwaitsPerson(decodeCodeThreadFollowUp(JSON.parse(row.follow_up_json)))) {
      waiting.add(row.thread_id);
    }
  }
  return waiting;
}

export function readCodeFollowUpAggregateVersion(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): number {
  const row = connection
    .prepare(
      "SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?",
    )
    .get(CODE_FOLLOW_UP_AGGREGATE_TYPE, threadId) as
    | { readonly aggregate_version: number }
    | undefined;
  return row?.aggregate_version ?? 0;
}

export function hasProcessedCodeFollowUpTrigger(
  connection: SqliteConnection,
  threadId: CodeThreadId,
  sourceEventId: string,
): boolean {
  const row = connection
    .prepare(`
      SELECT 1 AS found
      FROM event_journal
      WHERE aggregate_type = ?
        AND aggregate_id = ?
        AND causation_id = ?
      LIMIT 1
    `)
    .get(CODE_FOLLOW_UP_AGGREGATE_TYPE, threadId, sourceEventId) as
    | { readonly found: 1 }
    | undefined;
  return row !== undefined;
}

function upsertReviewFinding(
  connection: SqliteConnection,
  finding: CodeReviewFinding,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_review_projection (
        finding_id, thread_id, checkout_id, file_id, severity, state,
        schema_version, finding_json, aggregate_version, updated_at, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (finding_id) DO UPDATE SET
        thread_id = excluded.thread_id,
        checkout_id = excluded.checkout_id,
        file_id = excluded.file_id,
        severity = excluded.severity,
        state = excluded.state,
        schema_version = excluded.schema_version,
        finding_json = excluded.finding_json,
        aggregate_version = excluded.aggregate_version,
        updated_at = excluded.updated_at,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version > code_review_projection.aggregate_version
    `)
    .run(
      finding.id,
      finding.threadId,
      finding.checkoutId,
      finding.fileId,
      finding.severity,
      finding.state,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(finding),
      event.aggregateVersion,
      finding.updatedAt,
      event.globalSequence,
    );
}

function upsertThread(
  connection: SqliteConnection,
  thread: CodeThread,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_thread_projection (
        thread_id, project_id, checkout_id, lifecycle, schema_version,
        thread_json, aggregate_version, updated_at, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (thread_id) DO UPDATE SET
        project_id = excluded.project_id,
        checkout_id = excluded.checkout_id,
        lifecycle = excluded.lifecycle,
        schema_version = excluded.schema_version,
        thread_json = excluded.thread_json,
        aggregate_version = excluded.aggregate_version,
        updated_at = excluded.updated_at,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version > code_thread_projection.aggregate_version
    `)
    .run(
      thread.id,
      thread.projectId,
      thread.checkoutId,
      thread.lifecycle,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(thread),
      event.aggregateVersion,
      thread.updatedAt,
      event.globalSequence,
    );
}

function upsertCheckout(
  connection: SqliteConnection,
  checkout: CodeCheckoutIdentity,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_checkout_projection (
        checkout_id, repository_id, availability, schema_version,
        checkout_json, aggregate_version, observed_at, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (checkout_id) DO UPDATE SET
        repository_id = excluded.repository_id,
        availability = excluded.availability,
        schema_version = excluded.schema_version,
        checkout_json = excluded.checkout_json,
        aggregate_version = excluded.aggregate_version,
        observed_at = excluded.observed_at,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version > code_checkout_projection.aggregate_version
    `)
    .run(
      checkout.id,
      checkout.repositoryId,
      checkout.availability,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(checkout),
      event.aggregateVersion,
      checkout.observedAt,
      event.globalSequence,
    );
}

function deleteCheckout(
  connection: SqliteConnection,
  checkoutId: CodeCheckoutId,
  _event: EventEnvelope,
): void {
  connection.prepare("DELETE FROM code_checkout_projection WHERE checkout_id = ?").run(checkoutId);
}

function upsertFile(
  connection: SqliteConnection,
  file: CodeFileReference,
  event: EventEnvelope,
): void {
  connection
    .prepare(`
      INSERT INTO code_file_projection (
        file_id, thread_id, checkout_id, content_id, digest, byte_length,
        state, schema_version, file_json, aggregate_version, updated_at, last_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (file_id) DO UPDATE SET
        thread_id = excluded.thread_id,
        checkout_id = excluded.checkout_id,
        content_id = excluded.content_id,
        digest = excluded.digest,
        byte_length = excluded.byte_length,
        state = excluded.state,
        schema_version = excluded.schema_version,
        file_json = excluded.file_json,
        aggregate_version = excluded.aggregate_version,
        updated_at = excluded.updated_at,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version > code_file_projection.aggregate_version
    `)
    .run(
      file.id,
      file.threadId,
      file.checkoutId,
      file.contentId ?? null,
      file.digest,
      file.byteLength,
      file.state,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(file),
      event.aggregateVersion,
      file.updatedAt,
      event.globalSequence,
    );
}

function upsertRuntimeWork(
  connection: SqliteConnection,
  work: CodeRuntimeWork,
  event: EventEnvelope,
): void {
  const evidence = "evidenceContentId" in work ? work : undefined;
  connection
    .prepare(`
      INSERT INTO code_runtime_projection (
        runtime_work_id, thread_id, work_kind, state, evidence_content_id,
        digest, byte_length, schema_version, work_json, aggregate_version,
        updated_at, last_sequence, first_sequence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      -- \`first_sequence\` is deliberately absent from the update list. It keeps
      -- the journal position where this work first appeared, which is the only
      -- durable chronology a work record has: \`updated_at\` moves with the work
      -- and \`last_sequence\` moves with the latest event, so a restart appending
      -- to an older record would otherwise push it past work that finished
      -- earlier.
      ON CONFLICT (runtime_work_id) DO UPDATE SET
        thread_id = excluded.thread_id,
        work_kind = excluded.work_kind,
        state = excluded.state,
        evidence_content_id = excluded.evidence_content_id,
        digest = excluded.digest,
        byte_length = excluded.byte_length,
        schema_version = excluded.schema_version,
        work_json = excluded.work_json,
        aggregate_version = excluded.aggregate_version,
        updated_at = excluded.updated_at,
        last_sequence = excluded.last_sequence
      WHERE excluded.aggregate_version > code_runtime_projection.aggregate_version
    `)
    .run(
      work.id,
      work.threadId,
      work.kind,
      work.state,
      evidence?.evidenceContentId ?? null,
      evidence?.digest ?? null,
      evidence?.byteLength ?? null,
      CODE_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(work),
      event.aggregateVersion,
      work.updatedAt,
      event.globalSequence,
      event.globalSequence,
    );
}

export function readCodeSettings(connection: SqliteConnection): ProjectedCodeSettings | undefined {
  const row = connection
    .prepare("SELECT * FROM code_settings_projection WHERE projection_key = ?")
    .get(CODE_SETTINGS_KEY) as CodeSettingsProjectionRow | undefined;
  if (row === undefined) return undefined;
  assertCodeProjectionSchema(row.schema_version);
  const settings = decodeCodeSettings(JSON.parse(row.settings_json));
  assertEnvelope(settings.version === row.aggregate_version);
  return {
    settings,
    aggregateVersion: row.aggregate_version,
    lastSequence: row.last_sequence,
  };
}

/** Erasure clears the thread projection but does not release the private folder. */
export function codeProjectHasThreadHistory(
  connection: SqliteConnection,
  projectId: ProjectId,
): boolean {
  return (
    connection
      .prepare(`
    SELECT 1 FROM code_thread_projection WHERE project_id = ?
    UNION ALL
    SELECT 1 FROM thread_purge_tombstone WHERE mode = 'code' AND project_id = ?
    LIMIT 1
  `)
      .get(projectId, projectId) !== undefined
  );
}

export function readCodeThread(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): CodeThread | undefined {
  const row = connection
    .prepare("SELECT * FROM code_thread_projection WHERE thread_id = ?")
    .get(threadId) as CodeThreadProjectionRow | undefined;
  return row === undefined
    ? undefined
    : hydrateThreadUsageResume(connection, decodeKeptThreadRow(connection, row));
}

/**
 * Coordinator sweeps run every three seconds. Only return potential coordinators
 * and their workers so the host needn't hydrate every thread and check every
 * planner designation on an idle store. Keep archived workers for notices,
 * start counts and history. The service still checks current authority.
 */
export function readCodeCoordinatorThreads(
  connection: SqliteConnection,
): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(
    connection,
    `WHERE json_extract(t.thread_json, '$.coordinatorThreadId') IS NOT NULL
       OR (t.lifecycle != 'archived' AND (
         json_extract(t.thread_json, '$.coordinator') = 1
         OR t.thread_id IN (SELECT planner_thread_id FROM code_planner_projection)
       ))`,
    [],
  );
}

/**
 * The delayed maintenance passes used to each load every Code thread. Select
 * potential matches only. Each pass still checks the current record before
 * acting, including the checkout receipt and any open requests.
 */
export function readSettledCodeThreads(connection: SqliteConnection): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(
    connection,
    "WHERE t.lifecycle = 'active' AND json_extract(t.thread_json, '$.completedAt') IS NOT NULL",
    [],
  );
}

export function readManagedWorktreeThreads(
  connection: SqliteConnection,
): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(
    connection,
    `WHERE t.checkout_id IN (
       SELECT checkout_id FROM code_checkout_projection
       WHERE json_extract(checkout_json, '$.kind') = 'managed-worktree'
     )`,
    [],
  );
}

export function readCodeThreadsWithIssueHistory(
  connection: SqliteConnection,
): ReadonlyArray<CodeThread> {
  // An unlink leaves history. The pass can still deliver a held notice.
  return readCodeThreadRows(
    connection,
    "WHERE t.thread_id IN (SELECT aggregate_id FROM aggregate_heads WHERE aggregate_type = ?)",
    [THREAD_LINKED_ISSUES_AGGREGATE],
  );
}

export function readPullRequestSettleCandidates(
  connection: SqliteConnection,
  cachedThreadIds: ReadonlyArray<CodeThreadId>,
): ReadonlyArray<CodeThread> {
  // Keep both sources used by MergedThreadPutAway: refresh rows and journaled
  // observations (cachedGithubObservationFromHistory). Unary + removes TEXT
  // affinity so SQLite probes the thread and kind keys of the expression index
  // instead of scanning the entire operation journal for each thread.
  return readCodeThreadRows(
    connection,
    `WHERE t.lifecycle = 'active' AND (
       t.thread_id IN (SELECT value FROM json_each(?)) OR EXISTS (
         SELECT 1 FROM event_journal INDEXED BY event_journal_thread_result_kind_sequence
         WHERE aggregate_type = 'code-operation'
           AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = +t.thread_id
           AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.kind') END
             IN ('pull-request-review', 'pull-request-state')
       )
     )`,
    [JSON.stringify(cachedThreadIds)],
  );
}

export function readCodeThreads(connection: SqliteConnection): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(connection, "", []);
}

/**
 * The threads a list shows: everything not archived. Archived threads pile up
 * for as long as the host keeps them, so a sidebar read that decoded them all
 * grew with history (5.7 MB of thread JSON at 6,000 threads).
 */
export function readListedCodeThreads(connection: SqliteConnection): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(connection, "WHERE t.lifecycle != 'archived'", []);
}

/**
 * The active threads that run in a folder of their own below their Project's
 * root: the only Code threads that add a skill root. Skill discovery runs while
 * the host starts, and decoding every thread there cost about 30 ms a read at
 * 6,000 threads.
 */
export function readCodeThreadsWithOwnWorkingDirectory(
  connection: SqliteConnection,
): ReadonlyArray<CodeThread> {
  return readCodeThreadRows(
    connection,
    `WHERE t.lifecycle = 'active'
       AND json_extract(t.thread_json, '$.workingDirectory') IS NOT NULL
       AND json_extract(t.thread_json, '$.workingDirectory') != '.'`,
    [],
  );
}

export interface ArchivedThreadsPage {
  readonly before?: ArchivedThreadsPosition;
  readonly limit: number;
}

/** One page of archived threads, newest first, ties broken by id. */
export function readArchivedCodeThreads(
  connection: SqliteConnection,
  page: ArchivedThreadsPage,
): ReadonlyArray<CodeThread> {
  const archive = archivePageSql(page.before);
  return readCodeThreadRows(
    connection,
    `WHERE t.lifecycle = 'archived' ${archive.after}`,
    archive.parameters,
    page.limit,
    archive.time,
  );
}

function readCodeThreadRows(
  connection: SqliteConnection,
  where: string,
  parameters: ReadonlyArray<string>,
  limit?: number,
  orderTime = "t.updated_at",
): ReadonlyArray<CodeThread> {
  const rows = connection
    .prepare(`
      SELECT t.*, r.resume_json AS ur_resume_json, r.status AS ur_status, r.detail AS ur_detail
      FROM code_thread_projection AS t
      LEFT JOIN usage_resume_projection AS r
        ON r.aggregate_type = 'code-thread' AND r.aggregate_id = t.thread_id
      ${where}
      ORDER BY ${orderTime} DESC, t.thread_id ASC
      ${limit === undefined ? "" : "LIMIT ?"}
    `)
    .all(...parameters, ...(limit === undefined ? [] : [limit])) as ReadonlyArray<
    CodeThreadProjectionRow & {
      readonly ur_resume_json: string | null;
      readonly ur_status: string | null;
      readonly ur_detail: string | null;
    }
  >;
  return rows.map((row) => {
    const thread = decodeKeptThreadRow(connection, row);
    const usageResume = decodeUsageResumeRow({
      resume_json: row.ur_resume_json,
      status: row.ur_status,
      detail: row.ur_detail,
    });
    if (usageResume === undefined && thread.usageResume === undefined) return thread;
    const { usageResume: _embedded, ...rest } = thread;
    return usageResume === undefined ? rest : { ...rest, usageResume };
  });
}

/**
 * Every thread that has journaled operation activity, with the global sequence
 * of its latest operation event. Threads that have never run one are absent, so
 * a caller can tell "nothing has happened" from "sequence zero".
 */
export function readCodeThreadActivity(
  connection: SqliteConnection,
): ReadonlyArray<CodeThreadActivity> {
  // Operation events move independently of the thread aggregate. Always
  // query SQLite, but only decode a row again if one of its columns changed.
  const kept = keptRowsOf(connection);
  const activity = (
    connection
      .prepare("SELECT * FROM code_thread_activity_projection ORDER BY thread_id ASC")
      .all() as ReadonlyArray<CodeThreadActivityProjectionRow>
  ).map((row, index) => {
    assertCodeProjectionSchema(row.schema_version);
    const prior = kept.codeActivity[index];
    if (
      prior?.threadId === row.thread_id &&
      prior.lastSequence === row.last_sequence &&
      prior.lastTurnAt === (row.last_turn_at ?? undefined)
    )
      return prior;
    return Object.freeze(
      decodeCodeThreadActivity({
        threadId: row.thread_id,
        lastSequence: row.last_sequence,
        ...(row.last_turn_at === null ? {} : { lastTurnAt: row.last_turn_at }),
      }),
    );
  });
  // Keep a bounded slice even on stores far larger than the scale fixture.
  kept.codeActivity = activity.slice(0, 4096);
  return activity;
}

export function readCodeCheckout(
  connection: SqliteConnection,
  checkoutId: CodeCheckoutId,
): CodeCheckoutIdentity | undefined {
  const row = connection
    .prepare("SELECT * FROM code_checkout_projection WHERE checkout_id = ?")
    .get(checkoutId) as CodeCheckoutProjectionRow | undefined;
  return row === undefined ? undefined : decodeCheckoutRow(row);
}

/** The checkouts with these ids in one statement, keyed by id; an unknown id has no entry. */
export function readCodeCheckoutsById(
  connection: SqliteConnection,
  checkoutIds: ReadonlyArray<CodeCheckoutId>,
): ReadonlyMap<string, CodeCheckoutIdentity> {
  const byId = new Map<string, CodeCheckoutIdentity>();
  if (checkoutIds.length === 0) return byId;
  const rows = connection
    .prepare(
      "SELECT * FROM code_checkout_projection WHERE checkout_id IN (SELECT value FROM json_each(?))",
    )
    .all(JSON.stringify([...new Set(checkoutIds)])) as ReadonlyArray<CodeCheckoutProjectionRow>;
  for (const row of rows) byId.set(row.checkout_id, decodeCheckoutRow(row));
  return byId;
}

export function readCodeCheckoutAggregateVersion(
  connection: SqliteConnection,
  checkoutId: CodeCheckoutId,
): number {
  const row = connection
    .prepare("SELECT aggregate_version FROM code_checkout_projection WHERE checkout_id = ?")
    .get(checkoutId) as { readonly aggregate_version: number } | undefined;
  return row?.aggregate_version ?? 0;
}

export function readCodeCheckouts(
  connection: SqliteConnection,
): ReadonlyArray<CodeCheckoutIdentity> {
  return (
    connection
      .prepare("SELECT * FROM code_checkout_projection ORDER BY observed_at DESC, checkout_id ASC")
      .all() as ReadonlyArray<CodeCheckoutProjectionRow>
  ).map(decodeCheckoutRow);
}

export function readCodeFileReference(
  connection: SqliteConnection,
  fileId: CodeFileId,
): CodeFileReference | undefined {
  const row = connection
    .prepare("SELECT * FROM code_file_projection WHERE file_id = ?")
    .get(fileId) as CodeFileProjectionRow | undefined;
  return row === undefined ? undefined : decodeFileRow(row);
}

export function readCodeFileReferences(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): ReadonlyArray<CodeFileReference> {
  return (
    connection
      .prepare("SELECT * FROM code_file_projection WHERE thread_id = ? ORDER BY file_id ASC")
      .all(threadId) as ReadonlyArray<CodeFileProjectionRow>
  ).map(decodeFileRow);
}

export interface ProjectedCodeFileContentCandidate {
  readonly projectId: ProjectId;
  readonly reference: CodeFileReference;
}

interface CodeFileContentCandidateRow extends CodeFileProjectionRow {
  readonly thread_project_id: string;
  readonly thread_schema_version: number;
}

/**
 * Every projected file reference that points to `contentId`, paired with its
 * owning thread's project so authority checks can still filter per project.
 */
export function readCodeFileReferencesByContentId(
  connection: SqliteConnection,
  contentId: string,
): ReadonlyArray<ProjectedCodeFileContentCandidate> {
  return (
    connection
      .prepare(`
        SELECT f.*, t.project_id AS thread_project_id, t.schema_version AS thread_schema_version
        FROM code_file_projection f
        JOIN code_thread_projection t ON t.thread_id = f.thread_id
        WHERE f.content_id = ?
        ORDER BY t.updated_at DESC, t.thread_id ASC, f.file_id ASC
      `)
      .all(contentId) as ReadonlyArray<CodeFileContentCandidateRow>
  ).map((row) => {
    assertCodeProjectionSchema(row.thread_schema_version);
    return {
      projectId: decodeProjectId(row.thread_project_id),
      reference: decodeFileRow(row),
    };
  });
}

export function readCodeRuntimeWorkAggregateVersion(
  connection: SqliteConnection,
  workId: CodeRuntimeWorkId,
): number {
  const row = connection
    .prepare("SELECT aggregate_version FROM code_runtime_projection WHERE runtime_work_id = ?")
    .get(workId) as { readonly aggregate_version: number } | undefined;
  return row?.aggregate_version ?? 0;
}

export function readCodeRuntimeWork(
  connection: SqliteConnection,
  workId: CodeRuntimeWorkId,
): CodeRuntimeWork | undefined {
  const row = connection
    .prepare("SELECT * FROM code_runtime_projection WHERE runtime_work_id = ?")
    .get(workId) as CodeRuntimeProjectionRow | undefined;
  return row === undefined ? undefined : decodeRuntimeRow(row);
}

/**
 * A projected runtime work record with the chronology callers need to tell an
 * older record from a newer one.
 *
 * `firstSequence` is the journal position of the event that first projected the
 * work. It is assigned once and never rewritten, so it orders records by when
 * the work started rather than by when it was last touched. Neither
 * `work.updatedAt` nor the row's `last_sequence` can do that: reconciliation
 * appends to an old record after newer work has already finished.
 */
export interface ProjectedCodeRuntimeWork {
  readonly work: CodeRuntimeWork;
  readonly firstSequence: number;
}

/**
 * Every runtime work record for a thread, oldest first.
 *
 * Rows projected before `first_sequence` existed fall back to `last_sequence`,
 * the closest journal position those rows still carry.
 */
export function readCodeRuntimeWorks(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): ReadonlyArray<ProjectedCodeRuntimeWork> {
  return (
    connection
      .prepare(
        `SELECT * FROM code_runtime_projection WHERE thread_id = ?
         ORDER BY COALESCE(first_sequence, last_sequence) ASC, runtime_work_id ASC`,
      )
      .all(threadId) as ReadonlyArray<CodeRuntimeProjectionRow>
  ).map((row) => ({
    work: decodeRuntimeRow(row),
    firstSequence: row.first_sequence ?? row.last_sequence,
  }));
}

/**
 * The runtime work records of many threads in one statement, each thread's
 * list in the order `readCodeRuntimeWorks` gives it. Building every row of a
 * sidebar from one read per thread cost 85 ms against 32 ms for the thread
 * rows alone at 6,000 threads. The ids travel as one JSON array so the
 * statement stays the same however many threads ask.
 */
export function readCodeRuntimeWorksForThreads(
  connection: SqliteConnection,
  threadIds: ReadonlyArray<CodeThreadId>,
): ReadonlyMap<string, ReadonlyArray<ProjectedCodeRuntimeWork>> {
  const byThread = new Map<string, Array<ProjectedCodeRuntimeWork>>();
  for (const id of threadIds) byThread.set(String(id), []);
  if (threadIds.length === 0) return byThread;
  // Drive the thread index with the distinct ids directly. IN built a
  // temporary list of every visible thread even for a handful of work rows.
  const rows = connection
    .prepare(
      `SELECT work.* FROM json_each(?) AS thread
       CROSS JOIN code_runtime_projection AS work ON work.thread_id = thread.value
       ORDER BY COALESCE(first_sequence, last_sequence) ASC, runtime_work_id ASC`,
    )
    .all(JSON.stringify([...byThread.keys()])) as ReadonlyArray<CodeRuntimeProjectionRow>;
  for (const row of rows) {
    byThread.get(row.thread_id)?.push({
      work: decodeRuntimeRow(row),
      firstSequence: row.first_sequence ?? row.last_sequence,
    });
  }
  return byThread;
}

/**
 * The threads holding a push or pull request step whose outcome the host
 * never learned: `ambiguous` work that recorded the remote step it was taking.
 */
export function readCodeThreadsWithUnconfirmedRemoteSteps(
  connection: SqliteConnection,
): ReadonlyArray<CodeThreadId> {
  const rows = connection
    .prepare(
      `SELECT * FROM code_runtime_projection WHERE state = 'ambiguous'
       ORDER BY COALESCE(first_sequence, last_sequence) ASC, runtime_work_id ASC`,
    )
    .all() as ReadonlyArray<CodeRuntimeProjectionRow>;
  const threads = new Map<string, CodeThreadId>();
  for (const row of rows) {
    const work = decodeRuntimeRow(row);
    if (work.remoteStep !== undefined) threads.set(String(work.threadId), work.threadId);
  }
  return [...threads.values()];
}

export function readCodeReviewFinding(
  connection: SqliteConnection,
  findingId: CodeReviewFindingId,
): CodeReviewFinding | undefined {
  const row = connection
    .prepare("SELECT * FROM code_review_projection WHERE finding_id = ?")
    .get(findingId) as CodeReviewProjectionRow | undefined;
  return row === undefined ? undefined : decodeReviewFindingRow(row);
}

export function readCodeReviewFindings(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): ReadonlyArray<CodeReviewFinding> {
  return (
    connection
      .prepare(
        "SELECT * FROM code_review_projection WHERE thread_id = ? ORDER BY updated_at DESC, finding_id ASC",
      )
      .all(threadId) as ReadonlyArray<CodeReviewProjectionRow>
  ).map(decodeReviewFindingRow);
}

export function readCodeThreadView(
  connection: SqliteConnection,
  threadId: CodeThreadId,
): CodeThreadView | undefined {
  const thread = readCodeThread(connection, threadId);
  if (thread === undefined) return undefined;
  const checkout = readCodeCheckout(connection, thread.checkoutId);
  if (checkout === undefined) return undefined;
  const linkedCheckouts =
    thread.linkedCheckouts === undefined
      ? undefined
      : thread.linkedCheckouts
          .map((entry) => readCodeCheckout(connection, entry.checkoutId))
          .filter((entry): entry is CodeCheckoutIdentity => entry !== undefined);
  return decodeCodeThreadView({
    thread,
    checkout,
    ...(linkedCheckouts !== undefined && linkedCheckouts.length > 0 ? { linkedCheckouts } : {}),
    lastSequence: thread.version,
  });
}

/**
 * Why a turn that ran in a folder on another machine stopped across a
 * restart. No build runs such turns any more, so one still reading as running
 * is settled rather than left waiting for a session that cannot return.
 */
const REMOTE_TURN_ENDED_BY_RESTART =
  "Octant restarted, and threads in a folder on a remote machine are no longer supported. Nothing was queued.";

/**
 * The head of a turn's operation journal while its latest state still reads
 * running or waiting, or undefined once it settled or never started.
 */
function unsettledOperationHead(
  connection: SqliteConnection,
  journal: Journal,
  work: CodeRuntimeWork,
): number | undefined {
  const stateRow = connection
    .prepare(`
      SELECT aggregate_version FROM event_journal
      WHERE aggregate_type = 'code-operation' AND aggregate_id = ?
        AND (json_extract(payload_json, '$.event.kind') IN ('operation-state', 'conversation-turn-started')
          OR (json_extract(payload_json, '$.event.kind') = 'operation-result'
            AND json_extract(payload_json, '$.event.result.kind') IN ('provider-turn-state', 'operation-failed')))
      ORDER BY aggregate_version DESC LIMIT 1
    `)
    .get(work.id) as { readonly aggregate_version: number } | undefined;
  if (stateRow === undefined) return undefined;
  const latest = journal.replayAggregate({
    aggregateType: "code-operation",
    aggregateId: String(work.id),
    afterVersion: stateRow.aggregate_version - 1,
    limit: 1,
  })[0];
  if (latest === undefined) return undefined;
  const frame = decodeCodeOperationEventFrame(latest.payload);
  if (String(frame.threadId) !== String(work.threadId)) return undefined;
  const event = frame.event;
  const unsettled =
    event.kind === "conversation-turn-started" ||
    (event.kind === "operation-state" &&
      (event.state === "running" || event.state === "waiting")) ||
    (event.kind === "operation-result" &&
      event.result.kind === "provider-turn-state" &&
      (event.result.state === "running" || event.result.state === "waiting"));
  if (!unsettled) return undefined;
  const head = connection
    .prepare(
      "SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = 'code-operation' AND aggregate_id = ?",
    )
    .get(work.id) as { readonly aggregate_version: number } | undefined;
  return head?.aggregate_version;
}

/**
 * A provider turn this start's reconciliation found still running: the turn
 * the previous host was carrying when it stopped. Only these were cut off by
 * this restart; a turn already waiting before it was cut off by an earlier
 * one, or is waiting on something else, such as a usage limit.
 */
export interface CodeTurnCutOffByRestart {
  readonly threadId: CodeThreadId;
  readonly operationId: string;
}

export function reconcileCodeRestart(input: {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly reconciledAt: string;
  readonly uuid?: () => string;
}): ReadonlyArray<CodeTurnCutOffByRestart> {
  const cutOff: CodeTurnCutOffByRestart[] = [];
  const uuid = input.uuid ?? randomUUID;
  const correlationId = uuid();
  const checkoutRows = input.connection
    .prepare("SELECT * FROM code_checkout_projection WHERE availability = 'available'")
    .all() as ReadonlyArray<CodeCheckoutProjectionRow>;
  for (const row of checkoutRows) {
    const checkout = decodeCheckoutRow(row);
    const reconciled = decodeCodeCheckoutIdentity({
      ...checkout,
      availability: "waiting",
      observedAt: input.reconciledAt,
    });
    input.journal.append({
      aggregate: { aggregateType: "code-checkout", aggregateId: checkout.id },
      expectedVersion: row.aggregate_version,
      events: [
        {
          eventId: uuid(),
          eventName: "code.checkout-observed@1",
          eventVersion: 1,
          correlationId,
          actor: {
            kind: "system",
            actorId: "00000000-0000-4000-8000-000000000021",
          },
          occurredAt: input.reconciledAt,
          payload: { kind: "checkout-observed", checkout: reconciled },
        },
      ],
    });
  }

  // A turn of a thread in a folder on another machine, from a build that could
  // run one, stops as interrupted: its session cannot return. Done before the
  // waits below, which would otherwise keep it waiting.
  const remoteTurns = input.connection
    .prepare(
      "SELECT * FROM code_runtime_projection WHERE work_kind = 'provider-turn' AND state IN ('running', 'waiting')",
    )
    .all() as ReadonlyArray<CodeRuntimeProjectionRow>;
  for (const row of remoteTurns) {
    const work = decodeRuntimeRow(row);
    const thread = readCodeThread(input.connection, work.threadId);
    if (thread === undefined) continue;
    if (readCodeCheckout(input.connection, thread.checkoutId)?.kind !== "remote-root") continue;
    const system = { kind: "system" as const, actorId: "00000000-0000-4000-8000-000000000021" };
    input.journal.append({
      aggregate: { aggregateType: "code-runtime", aggregateId: work.id },
      expectedVersion: row.aggregate_version,
      events: [
        {
          eventId: uuid(),
          eventName: "code.runtime-work-updated@1",
          eventVersion: 1,
          correlationId,
          actor: system,
          occurredAt: input.reconciledAt,
          payload: {
            kind: "runtime-work-updated",
            work: decodeCodeRuntimeWork({ ...work, state: "interrupted" }),
          },
        },
      ],
    });
    const head = unsettledOperationHead(input.connection, input.journal, work);
    if (head === undefined) continue;
    input.journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: String(work.id) },
      expectedVersion: head,
      events: [
        {
          eventId: uuid(),
          eventName: "code.operation-event-recorded@1",
          eventVersion: 1,
          correlationId,
          actor: system,
          occurredAt: input.reconciledAt,
          payload: decodeCodeOperationEventFrame({
            threadId: work.threadId,
            operationId: work.id,
            cursor: head + 1,
            occurredAt: input.reconciledAt,
            event: {
              kind: "operation-state",
              state: "interrupted",
              failure: { category: "failed", message: REMOTE_TURN_ENDED_BY_RESTART },
            },
          }),
        },
      ],
    });
  }

  // Only running work is reconciled. `ambiguous` already says exactly what a
  // restart leaves behind — an outcome that cannot be established — and the
  // board treats it as a live wait for every kind, so rewriting it to
  // `interrupted` would invent a conclusion and let an unresolved Git push,
  // delivery, or review read as Ready.
  const runtimeRows = input.connection
    .prepare("SELECT * FROM code_runtime_projection WHERE state = 'running'")
    .all() as ReadonlyArray<CodeRuntimeProjectionRow>;
  for (const row of runtimeRows) {
    const work = decodeRuntimeRow(row);
    // A restart ends every OS process this host owned. Only a provider turn can
    // legitimately survive as a wait — it may still be owed a resume or an
    // approval — so it becomes `waiting`. Work that reaches a remote (a push,
    // a pull request step) may have landed before the host died without the
    // host ever learning so: it is `ambiguous`, which the board holds for
    // every kind, because `interrupted` would let the thread read Ready over a
    // push nobody can account for. File, terminal, test, review, and local Git
    // work has no process left to wait for and its result is in the checkout,
    // so it is `interrupted`; calling a dead shell "waiting" would leave the
    // thread blocked forever. Delivery work recorded before `remoteStep`
    // existed is still a GitHub call, so its kind alone decides.
    const state =
      work.kind === "provider-turn"
        ? "waiting"
        : work.remoteStep !== undefined || work.kind === "delivery"
          ? "ambiguous"
          : "interrupted";
    // `updatedAt` keeps the moment this work last actually moved. Stamping the
    // restart here would make an old frozen turn look newer than a turn that
    // finished after it, and the board reads the latest provider turn to decide
    // whether the thread is still owed anything. The reconciliation time lives
    // on the event instead.
    const reconciled = decodeCodeRuntimeWork({ ...work, state });
    if (work.kind === "provider-turn")
      cutOff.push({ threadId: work.threadId, operationId: String(work.id) });
    input.journal.append({
      aggregate: { aggregateType: "code-runtime", aggregateId: work.id },
      expectedVersion: row.aggregate_version,
      events: [
        {
          eventId: uuid(),
          eventName: "code.runtime-work-updated@1",
          eventVersion: 1,
          correlationId,
          actor: {
            kind: "system",
            actorId: "00000000-0000-4000-8000-000000000021",
          },
          occurredAt: input.reconciledAt,
          payload: { kind: "runtime-work-updated", work: reconciled },
        },
      ],
    });
  }

  // A prior startup may already have reconciled runtime work while leaving
  // the conversation running. Reconcile both fresh and previously recovered
  // waits; never replace native session events or invent a completed outcome.
  const providerWaits = input.connection
    .prepare(
      "SELECT * FROM code_runtime_projection WHERE work_kind = 'provider-turn' AND state = 'waiting'",
    )
    .all() as ReadonlyArray<CodeRuntimeProjectionRow>;
  for (const row of providerWaits) {
    const work = decodeRuntimeRow(row);
    const stateRow = input.connection
      .prepare(`
      SELECT aggregate_version FROM event_journal
      WHERE aggregate_type = 'code-operation' AND aggregate_id = ?
        AND (json_extract(payload_json, '$.event.kind') IN ('operation-state', 'conversation-turn-started')
          OR (json_extract(payload_json, '$.event.kind') = 'operation-result'
            AND json_extract(payload_json, '$.event.result.kind') IN ('provider-turn-state', 'operation-failed')))
      ORDER BY aggregate_version DESC LIMIT 1
    `)
      .get(work.id) as { readonly aggregate_version: number } | undefined;
    if (stateRow === undefined) continue;
    const aggregate = { aggregateType: "code-operation", aggregateId: String(work.id) };
    const previous = input.journal.replayAggregate({
      ...aggregate,
      afterVersion: stateRow.aggregate_version - 1,
      limit: 1,
    })[0];
    if (previous === undefined) continue;
    const frame = decodeCodeOperationEventFrame(previous.payload);
    if (String(frame.threadId) !== String(work.threadId)) continue;
    const event = frame.event;
    const running =
      event.kind === "conversation-turn-started" ||
      (event.kind === "operation-state" && event.state === "running") ||
      (event.kind === "operation-result" &&
        event.result.kind === "provider-turn-state" &&
        event.result.state === "running");
    if (!running) continue;
    const head = input.connection
      .prepare(`
      SELECT aggregate_version FROM aggregate_heads
      WHERE aggregate_type = 'code-operation' AND aggregate_id = ?
    `)
      .get(work.id) as { readonly aggregate_version: number } | undefined;
    if (head === undefined) continue;
    input.journal.append({
      aggregate,
      expectedVersion: head.aggregate_version,
      events: [
        {
          eventId: uuid(),
          eventName: "code.operation-event-recorded@1",
          eventVersion: 1,
          correlationId,
          actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000021" },
          occurredAt: input.reconciledAt,
          payload: decodeCodeOperationEventFrame({
            threadId: work.threadId,
            operationId: work.id,
            cursor: head.aggregate_version + 1,
            occurredAt: input.reconciledAt,
            event: { kind: "operation-state", state: "waiting" },
          }),
        },
      ],
    });
  }

  const fileRows = input.connection
    .prepare("SELECT * FROM code_file_projection WHERE state = 'saving'")
    .all() as ReadonlyArray<CodeFileProjectionRow>;
  for (const row of fileRows) {
    const file = decodeFileRow(row);
    const reconciled = decodeCodeFileReference({
      ...file,
      state: "interrupted",
      version: row.aggregate_version + 1,
      updatedAt: input.reconciledAt,
    });
    input.journal.append({
      aggregate: { aggregateType: "code-file", aggregateId: file.id },
      expectedVersion: row.aggregate_version,
      events: [
        {
          eventId: uuid(),
          eventName: "code.file-reference-updated@1",
          eventVersion: 1,
          correlationId,
          actor: {
            kind: "system",
            actorId: "00000000-0000-4000-8000-000000000021",
          },
          occurredAt: input.reconciledAt,
          payload: { kind: "file-reference-updated", file: reconciled },
        },
      ],
    });
  }
  return cutOff;
}

/**
 * The journaled thread copy can embed a resume state that later events moved
 * past; the usage-resume projection is the authoritative read, so every read
 * overrides the embedded copy with it (including clearing it).
 */
function hydrateThreadUsageResume(connection: SqliteConnection, thread: CodeThread): CodeThread {
  const usageResume = readUsageResumeState(connection, "code-thread", String(thread.id));
  const { usageResume: _embedded, ...rest } = thread;
  return usageResume === undefined ? rest : { ...rest, usageResume };
}

/** {@link decodeThreadRow}, answered from the store's kept rows while the row is unchanged. */
function decodeKeptThreadRow(
  connection: SqliteConnection,
  row: CodeThreadProjectionRow,
): CodeThread {
  return keptRowsOf(connection).codeThreads.decode(
    row.thread_id,
    {
      schemaVersion: row.schema_version,
      aggregateVersion: row.aggregate_version,
      columns: [row.project_id, row.checkout_id, row.lifecycle, row.updated_at],
      text: row.thread_json,
    },
    () => immutableProjection(decodeThreadRow(row)),
  );
}

function decodeThreadRow(row: CodeThreadProjectionRow): CodeThread {
  assertCodeProjectionSchema(row.schema_version);
  // Projection rows written before delivery outcomes existed store a delivery
  // target without an `outcomeKind`; decode through the persisted variant so
  // those cached rows survive without a forced rebuild.
  const thread = decodePersistedCodeThread(JSON.parse(row.thread_json));
  assertEnvelope(
    String(thread.id) === row.thread_id &&
      String(thread.projectId) === row.project_id &&
      String(thread.checkoutId) === row.checkout_id &&
      thread.lifecycle === row.lifecycle &&
      thread.version === row.aggregate_version &&
      String(thread.updatedAt) === row.updated_at,
  );
  return thread;
}

function decodeCheckoutRow(row: CodeCheckoutProjectionRow): CodeCheckoutIdentity {
  assertCodeProjectionSchema(row.schema_version);
  const checkout = decodeCodeCheckoutIdentity(JSON.parse(row.checkout_json));
  assertEnvelope(
    String(checkout.id) === row.checkout_id &&
      String(checkout.repositoryId) === row.repository_id &&
      checkout.availability === row.availability &&
      String(checkout.observedAt) === row.observed_at,
  );
  return checkout;
}

function decodeFileRow(row: CodeFileProjectionRow): CodeFileReference {
  assertCodeProjectionSchema(row.schema_version);
  const file = decodeCodeFileReference(JSON.parse(row.file_json));
  assertEnvelope(
    String(file.id) === row.file_id &&
      String(file.threadId) === row.thread_id &&
      String(file.checkoutId) === row.checkout_id &&
      (file.contentId === undefined ? null : String(file.contentId)) === row.content_id &&
      file.digest === row.digest &&
      file.byteLength === row.byte_length &&
      file.state === row.state &&
      file.version === row.aggregate_version &&
      String(file.updatedAt) === row.updated_at,
  );
  return file;
}

function decodeRuntimeRow(row: CodeRuntimeProjectionRow): CodeRuntimeWork {
  assertCodeProjectionSchema(row.schema_version);
  const work = decodeCodeRuntimeWork(JSON.parse(row.work_json));
  const evidence = "evidenceContentId" in work ? work : undefined;
  assertEnvelope(
    String(work.id) === row.runtime_work_id &&
      String(work.threadId) === row.thread_id &&
      work.kind === row.work_kind &&
      work.state === row.state &&
      (evidence === undefined ? null : String(evidence.evidenceContentId)) ===
        row.evidence_content_id &&
      (evidence?.digest ?? null) === row.digest &&
      (evidence?.byteLength ?? null) === row.byte_length &&
      String(work.updatedAt) === row.updated_at,
  );
  return work;
}

function decodeReviewFindingRow(row: CodeReviewProjectionRow): CodeReviewFinding {
  assertCodeProjectionSchema(row.schema_version);
  const finding = decodeCodeReviewFinding(JSON.parse(row.finding_json));
  assertEnvelope(
    String(finding.id) === row.finding_id &&
      String(finding.threadId) === row.thread_id &&
      String(finding.checkoutId) === row.checkout_id &&
      String(finding.fileId) === row.file_id &&
      finding.severity === row.severity &&
      finding.state === row.state &&
      finding.version === row.aggregate_version &&
      String(finding.updatedAt) === row.updated_at,
  );
  return finding;
}

function decodeProjection<T>(decode: () => T): T {
  try {
    return decode();
  } catch {
    throw new Error("Code projection event payload is invalid");
  }
}

function assertEnvelope(condition: boolean): asserts condition {
  if (!condition) throw new Error("Code projection event envelope is inconsistent");
}
import { randomUUID } from "node:crypto";
