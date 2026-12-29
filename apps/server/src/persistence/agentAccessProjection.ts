import {
  AGENT_ACCESS_EVENT_NAMES,
  AGENT_MUTATION_RECEIPT_CAP_PER_CALLER,
  AGENT_MUTATION_RECEIPT_EVENT_NAMES,
  AgentDirectKeyRotatedV1,
  AgentGrantChangedV1,
  AgentGrantCreatedV1,
  AgentGrantRevokedV1,
  AgentKeyEnrolledV1,
  AgentKeyRemovedV1,
  AgentMutationClaimedV1,
  AgentMutationSettledV1,
  AgentThreadStartedV1,
  AgentTurnSentV1,
  MAX_AGENT_TURN_ATTRIBUTIONS,
  decodeAgentGrant,
  decodeAgentMutationReceipt,
  type AgentGrant,
  type AgentGrantMode,
  type AgentMutationReceipt,
  type AgentMutationTool,
  type AgentThreadAttribution,
  type AgentTurnAttribution,
  type EventEnvelope,
} from "@octant/contracts";
import { AGENT_MUTATION_RECEIPT_GRACE_TTL_MS } from "@octant/domain";
import { Schema } from "effect";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

const decodeCreated = Schema.decodeUnknownSync(AgentGrantCreatedV1);
const decodeChanged = Schema.decodeUnknownSync(AgentGrantChangedV1);
const decodeEnrolled = Schema.decodeUnknownSync(AgentKeyEnrolledV1);
const decodeRemoved = Schema.decodeUnknownSync(AgentKeyRemovedV1);
const decodeRotated = Schema.decodeUnknownSync(AgentDirectKeyRotatedV1);
const decodeRevoked = Schema.decodeUnknownSync(AgentGrantRevokedV1);
const decodeThreadStarted = Schema.decodeUnknownSync(AgentThreadStartedV1);
const decodeTurnSent = Schema.decodeUnknownSync(AgentTurnSentV1);
const decodeMutationClaimed = Schema.decodeUnknownSync(AgentMutationClaimedV1);
const decodeMutationSettled = Schema.decodeUnknownSync(AgentMutationSettledV1);

/**
 * Agent grants as the journal records them, one whole row per grant, and the
 * threads each agent started. Each event rewrites the grant row from its prior
 * state, so replay lands on the same rows however often it runs. Bearer key
 * hashes are not here: they live in `agent_access_credential_store`.
 */
export class AgentAccessProjection implements Projection {
  readonly name = "agent-access";
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];

  reset(connection: SqliteConnection): void {
    connection.exec(
      `DELETE FROM agent_access_grant_projection; DELETE FROM agent_access_thread_projection;
       DELETE FROM agent_access_turn_projection; DELETE FROM agent_mutation_receipts;`,
    );
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1) return;
    const name = String(event.eventName);
    if (name === AGENT_MUTATION_RECEIPT_EVENT_NAMES.claimed) {
      const claimed = decodeMutationClaimed(event.payload);
      const alreadyPresent =
        connection
          .prepare(
            `SELECT 1 AS present FROM agent_mutation_receipts
             WHERE caller_id = ? AND tool_name = ? AND key_digest = ?
             LIMIT 1`,
          )
          .get(claimed.callerId, claimed.toolName, claimed.keyDigest) !== undefined;
      if (!alreadyPresent) {
        const total = countAgentMutationReceiptsForCaller(connection, claimed.callerId);
        if (total >= AGENT_MUTATION_RECEIPT_CAP_PER_CALLER) {
          const needed = total - AGENT_MUTATION_RECEIPT_CAP_PER_CALLER + 1;
          pruneExpiredAgentMutationReceipts(
            connection,
            claimed.callerId,
            claimed.claimedAt,
            needed,
          );
        }
      }
      const tombstoneExpiresAt = new Date(
        Date.parse(claimed.expiresAt) + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS,
      ).toISOString();
      connection
        .prepare(
          `INSERT OR REPLACE INTO agent_mutation_receipts
             (caller_id, tool_name, key_digest, payload_digest, outcome, thread_id,
              planned_turn_id, turn_id, mode, project_id, canonical_folder_root_digest,
              planned_project_id, created_project_id, error_category, refusal_code,
              budget_charged_day, budget_refunded, claimed_at, expires_at,
              tombstone_expires_at, settled_at, last_sequence)
           VALUES (?, ?, ?, ?, 'pending', ?, ?, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, NULL, ?)`,
        )
        .run(
          claimed.callerId,
          claimed.toolName,
          claimed.keyDigest,
          claimed.payloadDigest,
          claimed.threadId,
          claimed.plannedTurnId,
          claimed.mode,
          claimed.projectId === undefined ? null : String(claimed.projectId),
          claimed.canonicalFolderRootDigest ?? null,
          claimed.plannedProjectId === undefined ? null : String(claimed.plannedProjectId),
          claimed.budgetChargedDay ?? null,
          claimed.claimedAt,
          claimed.expiresAt,
          tombstoneExpiresAt,
          event.globalSequence,
        );
      return;
    }
    if (name === AGENT_MUTATION_RECEIPT_EVENT_NAMES.settled) {
      const settled = decodeMutationSettled(event.payload);
      connection
        .prepare(
          `UPDATE agent_mutation_receipts
           SET outcome = ?,
               thread_id = ?,
               mode = ?,
               turn_id = ?,
               created_project_id = COALESCE(?, created_project_id),
               error_category = ?,
               refusal_code = ?,
               budget_refunded = CASE WHEN ? = 1 THEN 1 ELSE budget_refunded END,
               settled_at = ?,
               last_sequence = ?
           WHERE caller_id = ? AND tool_name = ? AND key_digest = ?`,
        )
        .run(
          settled.outcome,
          settled.threadId,
          settled.mode,
          settled.turnId ?? null,
          settled.createdProjectId === undefined ? null : String(settled.createdProjectId),
          settled.errorCategory ?? null,
          settled.refusalCode ?? null,
          settled.budgetRefunded === true ? 1 : 0,
          settled.settledAt,
          event.globalSequence,
          settled.callerId,
          settled.toolName,
          settled.keyDigest,
        );
      return;
    }
    if (name === AGENT_ACCESS_EVENT_NAMES.grantCreated) {
      const created = decodeCreated(event.payload);
      write(connection, event, {
        grantId: created.grantId,
        scopeId: created.scopeId,
        name: created.name,
        scope: created.scope,
        state: "active",
        generation: 1,
        keys: [],
        createdAt: created.createdAt,
        expiresAt: created.expiresAt,
      });
      return;
    }
    if (name === AGENT_ACCESS_EVENT_NAMES.turnSent) {
      const sent = decodeTurnSent(event.payload);
      connection
        .prepare(
          // The first record of a turn stands: a later one for the same turn
          // cannot rename who sent it.
          `INSERT OR IGNORE INTO agent_access_turn_projection
             (thread_id, turn_key, grant_id, mode, sent_at, last_sequence)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sent.threadId,
          sent.turnKey,
          String(sent.grantId),
          sent.mode,
          sent.sentAt,
          event.globalSequence,
        );
      bumpVersion(connection, event, String(sent.grantId));
      return;
    }
    if (name === AGENT_ACCESS_EVENT_NAMES.threadStarted) {
      const started = decodeThreadStarted(event.payload);
      connection
        .prepare(
          `INSERT OR REPLACE INTO agent_access_thread_projection
             (thread_id, grant_id, mode, project_id, started_at, last_sequence)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          started.threadId,
          String(started.grantId),
          started.mode,
          started.projectId === undefined ? null : String(started.projectId),
          started.startedAt,
          event.globalSequence,
        );
      bumpVersion(connection, event, String(started.grantId));
      return;
    }
    // An app's sign-in changes no grant fact; its rows live in the OAuth
    // connection store, so only the stream's version moves.
    if (
      name === AGENT_ACCESS_EVENT_NAMES.oauthConnected ||
      name === AGENT_ACCESS_EVENT_NAMES.oauthDisconnected
    ) {
      bumpVersion(connection, event, String(event.aggregateId));
      return;
    }
    const prior = readAgentGrant(connection, String(event.aggregateId));
    if (prior === undefined) return;
    if (name === AGENT_ACCESS_EVENT_NAMES.grantChanged) {
      const changed = decodeChanged(event.payload);
      write(connection, event, {
        ...prior,
        name: changed.name,
        scope: changed.scope,
        generation: changed.generation,
      });
    } else if (name === AGENT_ACCESS_EVENT_NAMES.keyEnrolled) {
      const enrolled = decodeEnrolled(event.payload);
      write(connection, event, {
        ...prior,
        keys: [
          ...prior.keys.filter((key) => key.fingerprint !== enrolled.key.fingerprint),
          enrolled.key,
        ],
      });
    } else if (name === AGENT_ACCESS_EVENT_NAMES.keyRemoved) {
      const removed = decodeRemoved(event.payload);
      write(connection, event, {
        ...prior,
        keys: prior.keys.filter((key) => key.fingerprint !== removed.fingerprint),
        generation: removed.generation,
      });
    } else if (name === AGENT_ACCESS_EVENT_NAMES.directKeyRotated) {
      const rotated = decodeRotated(event.payload);
      write(connection, event, { ...prior, generation: rotated.generation });
    } else if (name === AGENT_ACCESS_EVENT_NAMES.grantRevoked) {
      const revoked = decodeRevoked(event.payload);
      write(connection, event, {
        ...prior,
        state: "revoked",
        generation: revoked.generation,
        revokedAt: revoked.revokedAt,
      });
    }
  }
}

function write(connection: SqliteConnection, event: EventEnvelope, grant: AgentGrant): void {
  const decoded = decodeAgentGrant(grant);
  connection
    .prepare(
      `INSERT OR REPLACE INTO agent_access_grant_projection
         (grant_id, scope_id, state, grant_json, aggregate_version, last_sequence)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(decoded.grantId),
      String(decoded.scopeId),
      decoded.state,
      JSON.stringify(decoded),
      Number(event.aggregateVersion),
      event.globalSequence,
    );
}

function bumpVersion(connection: SqliteConnection, event: EventEnvelope, grantId: string): void {
  connection
    .prepare(
      `UPDATE agent_access_grant_projection SET aggregate_version = ?, last_sequence = ?
       WHERE grant_id = ?`,
    )
    .run(Number(event.aggregateVersion), event.globalSequence, grantId);
}

export interface AgentGrantRecord {
  readonly grant: AgentGrant;
  /** The grant aggregate's version, for the next append's expected version. */
  readonly version: number;
}

export function readAgentGrant(
  connection: SqliteConnection,
  grantId: string,
): AgentGrant | undefined {
  return readAgentGrantRecord(connection, grantId)?.grant;
}

export function readAgentGrantRecord(
  connection: SqliteConnection,
  grantId: string,
): AgentGrantRecord | undefined {
  const row = connection
    .prepare(
      `SELECT grant_json, aggregate_version FROM agent_access_grant_projection WHERE grant_id = ?`,
    )
    .get(grantId) as
    | { readonly grant_json: string; readonly aggregate_version: number }
    | undefined;
  return row === undefined
    ? undefined
    : { grant: decodeAgentGrant(JSON.parse(row.grant_json)), version: row.aggregate_version };
}

/** Every grant, newest first. */
export function readAgentGrants(connection: SqliteConnection): ReadonlyArray<AgentGrant> {
  const rows = connection
    .prepare(`SELECT grant_json FROM agent_access_grant_projection ORDER BY last_sequence DESC`)
    .all() as ReadonlyArray<{ readonly grant_json: string }>;
  return rows.map((row) => decodeAgentGrant(JSON.parse(row.grant_json)));
}

export interface AgentThreadRecord {
  readonly threadId: string;
  readonly grantId: string;
  readonly mode: AgentGrantMode;
  readonly projectId?: string;
  readonly startedAt: string;
}

/** The agent grant that started a thread, if any. */
export function readAgentThread(
  connection: SqliteConnection,
  threadId: string,
): AgentThreadRecord | undefined {
  const row = connection
    .prepare(
      `SELECT thread_id, grant_id, mode, project_id, started_at
       FROM agent_access_thread_projection WHERE thread_id = ?`,
    )
    .get(threadId) as ThreadRow | undefined;
  return row === undefined ? undefined : threadRecord(row);
}

/** The threads one grant started, newest first. */
export function readAgentThreads(
  connection: SqliteConnection,
  grantId: string,
): ReadonlyArray<AgentThreadRecord> {
  const rows = connection
    .prepare(
      `SELECT thread_id, grant_id, mode, project_id, started_at
       FROM agent_access_thread_projection WHERE grant_id = ? ORDER BY last_sequence DESC`,
    )
    .all(grantId) as ReadonlyArray<ThreadRow>;
  return rows.map(threadRecord);
}

interface ThreadRow {
  readonly thread_id: string;
  readonly grant_id: string;
  readonly mode: AgentGrantMode;
  readonly project_id: string | null;
  readonly started_at: string;
}

function threadRecord(row: ThreadRow): AgentThreadRecord {
  return {
    threadId: row.thread_id,
    grantId: row.grant_id,
    mode: row.mode,
    ...(row.project_id === null ? {} : { projectId: row.project_id }),
    startedAt: row.started_at,
  };
}

/**
 * Every thread an outside agent started, named by its grant as the grant reads
 * now, so a rename shows on its threads and a revoked grant's threads keep
 * their name.
 */
export function readAgentThreadAttributions(
  connection: SqliteConnection,
): ReadonlyArray<AgentThreadAttribution> {
  const rows = connection
    .prepare(
      `SELECT t.thread_id, t.grant_id, t.mode, g.grant_json
       FROM agent_access_thread_projection t
       JOIN agent_access_grant_projection g ON g.grant_id = t.grant_id
       ORDER BY t.last_sequence DESC`,
    )
    .all() as ReadonlyArray<{
    readonly thread_id: string;
    readonly grant_id: string;
    readonly mode: AgentGrantMode;
    readonly grant_json: string;
  }>;
  return rows.map((row) => {
    const grant = decodeAgentGrant(JSON.parse(row.grant_json));
    return {
      threadId: row.thread_id,
      grantId: grant.grantId,
      agentName: grant.name,
      mode: row.mode,
    };
  });
}

/**
 * The newest turns outside agents sent, each named by its grant as the grant
 * reads now, at most as many as one attribution read carries.
 */
export function readAgentTurnAttributions(
  connection: SqliteConnection,
): ReadonlyArray<AgentTurnAttribution> {
  const rows = connection
    .prepare(
      `SELECT t.thread_id, t.turn_key, g.grant_json
       FROM agent_access_turn_projection t
       JOIN agent_access_grant_projection g ON g.grant_id = t.grant_id
       ORDER BY t.last_sequence DESC
       LIMIT ?`,
    )
    .all(MAX_AGENT_TURN_ATTRIBUTIONS) as ReadonlyArray<{
    readonly thread_id: string;
    readonly turn_key: string;
    readonly grant_json: string;
  }>;
  return rows.map((row) => ({
    threadId: row.thread_id,
    turnKey: row.turn_key,
    agentName: decodeAgentGrant(JSON.parse(row.grant_json)).name,
  }));
}

interface MutationReceiptRow {
  readonly caller_id: string;
  readonly tool_name: string;
  readonly key_digest: string;
  readonly payload_digest: string;
  readonly outcome: string;
  readonly thread_id: string;
  readonly planned_turn_id: string;
  readonly turn_id: string | null;
  readonly mode: string;
  readonly project_id: string | null;
  readonly canonical_folder_root_digest: string | null;
  readonly planned_project_id: string | null;
  readonly created_project_id: string | null;
  readonly error_category: string | null;
  readonly refusal_code: string | null;
  readonly budget_charged_day: string | null;
  readonly budget_refunded: number;
  readonly claimed_at: string;
  readonly expires_at: string;
  readonly tombstone_expires_at: string;
  readonly settled_at: string | null;
}

function decodeMutationReceiptRow(row: MutationReceiptRow): AgentMutationReceipt {
  return decodeAgentMutationReceipt({
    callerId: row.caller_id,
    toolName: row.tool_name,
    keyDigest: row.key_digest,
    payloadDigest: row.payload_digest,
    outcome: row.outcome,
    threadId: row.thread_id,
    plannedTurnId: row.planned_turn_id,
    ...(row.turn_id === null ? {} : { turnId: row.turn_id }),
    mode: row.mode,
    ...(row.project_id === null ? {} : { projectId: row.project_id }),
    ...(row.canonical_folder_root_digest === null
      ? {}
      : { canonicalFolderRootDigest: row.canonical_folder_root_digest }),
    ...(row.planned_project_id === null ? {} : { plannedProjectId: row.planned_project_id }),
    ...(row.created_project_id === null ? {} : { createdProjectId: row.created_project_id }),
    ...(row.error_category === null ? {} : { errorCategory: row.error_category }),
    ...(row.refusal_code === null ? {} : { refusalCode: row.refusal_code }),
    ...(row.budget_charged_day === null ? {} : { budgetChargedDay: row.budget_charged_day }),
    budgetRefunded: row.budget_refunded === 1,
    claimedAt: row.claimed_at,
    expiresAt: row.expires_at,
    tombstoneExpiresAt: row.tombstone_expires_at,
    ...(row.settled_at === null ? {} : { settledAt: row.settled_at }),
  });
}

export function readAgentMutationReceipt(
  connection: SqliteConnection,
  callerId: string,
  toolName: AgentMutationTool,
  keyDigest: string,
): AgentMutationReceipt | undefined {
  const row = connection
    .prepare(
      `SELECT caller_id, tool_name, key_digest, payload_digest, outcome, thread_id,
              planned_turn_id, turn_id, mode, project_id, canonical_folder_root_digest,
              planned_project_id, created_project_id, error_category, refusal_code,
              budget_charged_day, budget_refunded, claimed_at, expires_at,
              tombstone_expires_at, settled_at
       FROM agent_mutation_receipts
       WHERE caller_id = ? AND tool_name = ? AND key_digest = ?`,
    )
    .get(callerId, toolName, keyDigest) as MutationReceiptRow | undefined;
  return row === undefined ? undefined : decodeMutationReceiptRow(row);
}

export function listPendingAgentMutationReceipts(
  connection: SqliteConnection,
): ReadonlyArray<AgentMutationReceipt> {
  const rows = connection
    .prepare(
      `SELECT caller_id, tool_name, key_digest, payload_digest, outcome, thread_id,
              planned_turn_id, turn_id, mode, project_id, canonical_folder_root_digest,
              planned_project_id, created_project_id, error_category, refusal_code,
              budget_charged_day, budget_refunded, claimed_at, expires_at,
              tombstone_expires_at, settled_at
       FROM agent_mutation_receipts
       WHERE outcome = 'pending'
       ORDER BY last_sequence ASC`,
    )
    .all() as ReadonlyArray<MutationReceiptRow>;
  return rows.map(decodeMutationReceiptRow);
}

export function readPendingAgentMutationThreadIds(
  connection: SqliteConnection,
  callerId: string,
): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT thread_id FROM agent_mutation_receipts
       WHERE caller_id = ? AND outcome = 'pending'`,
    )
    .all(callerId) as ReadonlyArray<{ readonly thread_id: string }>;
  return rows.map((row) => row.thread_id);
}

export function countAgentMutationChargedTurnsSince(
  connection: SqliteConnection,
  callerId: string,
  sinceIso: string,
): number {
  const row = connection
    .prepare(
      `SELECT count(*) AS total FROM agent_mutation_receipts
       WHERE caller_id = ?
         AND budget_charged_day IS NOT NULL
         AND budget_refunded = 0
         AND claimed_at > ?`,
    )
    .get(callerId, sinceIso) as { readonly total: number } | undefined;
  return row?.total ?? 0;
}

export function countPrunableAgentMutationReceipts(
  connection: SqliteConnection,
  callerId: string,
  nowIso: string,
): number {
  const row = connection
    .prepare(
      `SELECT count(*) AS total FROM agent_mutation_receipts
       WHERE caller_id = ?
         AND outcome IN ('accepted', 'rejected')
         AND tombstone_expires_at <= ?`,
    )
    .get(callerId, nowIso) as { readonly total: number } | undefined;
  return row?.total ?? 0;
}

export function countAgentMutationReceiptsForCaller(
  connection: SqliteConnection,
  callerId: string,
): number {
  const row = connection
    .prepare(`SELECT count(*) AS total FROM agent_mutation_receipts WHERE caller_id = ?`)
    .get(callerId) as { readonly total: number } | undefined;
  return row?.total ?? 0;
}

/**
 * Prunes ONLY settled terminal (`accepted` / `rejected`) receipts past the
 * 7-day tombstone grace window, oldest first. Never prunes `pending` or
 * `unconfirmed` rows.
 */
export function pruneExpiredAgentMutationReceipts(
  connection: SqliteConnection,
  callerId: string,
  nowIso: string,
  limit: number,
): number {
  if (limit <= 0) return 0;
  const result = connection
    .prepare(
      `DELETE FROM agent_mutation_receipts
       WHERE rowid IN (
         SELECT rowid FROM agent_mutation_receipts
         WHERE caller_id = ?
           AND outcome IN ('accepted', 'rejected')
           AND tombstone_expires_at <= ?
         ORDER BY claimed_at ASC, last_sequence ASC
         LIMIT ?
       )`,
    )
    .run(callerId, nowIso, limit);
  return result.changes;
}

export function deletePrunableAgentMutationReceipt(
  connection: SqliteConnection,
  callerId: string,
  toolName: AgentMutationTool,
  keyDigest: string,
  nowIso: string,
): number {
  const result = connection
    .prepare(
      `DELETE FROM agent_mutation_receipts
       WHERE caller_id = ?
         AND tool_name = ?
         AND key_digest = ?
         AND outcome IN ('accepted', 'rejected')
         AND tombstone_expires_at <= ?`,
    )
    .run(callerId, toolName, keyDigest, nowIso);
  return result.changes;
}

export function hasAgentTurnAttribution(
  connection: SqliteConnection,
  threadId: string,
  turnKey: string,
): boolean {
  const row = connection
    .prepare(
      `SELECT 1 AS present FROM agent_access_turn_projection
       WHERE thread_id = ? AND turn_key = ? LIMIT 1`,
    )
    .get(threadId, turnKey);
  return row !== undefined;
}
