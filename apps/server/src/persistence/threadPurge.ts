import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  BROWSER_PAGE_AGGREGATE_TYPE,
  BROWSER_FLOW_AGGREGATE_TYPE,
  NATIVE_HARNESS_TRANSCRIPT_AGGREGATE_TYPE,
  TOOL_EGRESS_PROJECT_AGGREGATE,
  TOOL_EGRESS_THREAD_AGGREGATE,
  THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
  THREAD_SIDE_TASK_REPORTS_AGGREGATE_TYPE,
  TURN_METRICS_AGGREGATE_TYPE,
  decodeThreadRetentionThreadId,
  decodeProjectId,
  decodeContextSubjectRef,
  type ThreadRoute,
  type ProjectId,
  type ThreadRetentionThreadId,
} from "@octant/contracts";
import { THREAD_READ_POSITION_AGGREGATE_TYPE } from "@octant/contracts/thread-read-positions";
import { PROJECT_INSTRUCTIONS_AGGREGATE_TYPE } from "@octant/contracts/octant-instructions";
import { PROJECT_PLAYBOOKS_AGGREGATE_TYPE } from "@octant/contracts/playbook";
import { EXTENSION_PROJECT_PIN_AGGREGATE } from "@octant/contracts/extension-events";
import {
  CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE,
  CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE,
} from "@octant/contracts/code-language";
import {
  CODE_DEBUG_CONFIGURATION_AGGREGATE,
  CODE_DEBUG_EGRESS_AGGREGATE,
  CODE_DEBUG_SESSION_AGGREGATE,
} from "@octant/contracts/code-debug";
import { SERVER_ATTACHMENT_CLEANUP_AGGREGATE } from "@octant/contracts/server-projects";
import {
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
} from "@octant/contracts/scripted-workflows";
import { purgeAgentRunSubjectContent } from "./agentRunContentStore";
import { collectEvidenceOfThread, deleteEvidenceNoThreadUses } from "./checkoutEvidenceReferences";
import { purgeThreadContent } from "./folderlessThreadProjection";
import { purgeContextCompactions, purgeContextSubjectContent } from "./contextProjection";
import { THREAD_RETENTION_AGGREGATE } from "./threadRetentionProjection";
import { REPLICA_ARTIFACT_EVENT_NAMES } from "../replica/replicaArtifactEvents";
import { REPLICA_MEMBERSHIP_AGGREGATE_TYPE } from "../replica/replicaMembershipProjection";
import type { SqliteConnection } from "./sqlitePort";
import { THREAD_STREAM_BY_ROUTE, threadRouteForStream } from "./threadIdentity";
import { flushDerivedViews } from "./journal";
import { forgetKeptRows } from "./keptRows";

export interface AggregateKey {
  readonly aggregateType: string;
  readonly aggregateId: string;
}

/** Erases what a thread owns and returns the journal aggregates it erased. */
export function erasePurgedThread(input: {
  readonly connection: SqliteConnection;
  readonly mode: ThreadRoute;
  readonly threadId: ThreadRetentionThreadId;
}): ReadonlyArray<AggregateKey> {
  const threadId = String(input.threadId);
  // Pending search text of this thread would come back after the purge.
  flushDerivedViews(input.connection);
  const aggregates = collectOwnedAggregates(input.connection, input.mode, threadId);
  input.connection.pragma("foreign_keys = OFF");
  try {
    // One transaction, so a crash cannot leave the compaction events gone and
    // the surviving ledger versions half-renumbered.
    input.connection.transaction(() => {
      const evidence = collectEvidenceOfThread(input.connection, threadId, aggregates);
      purgeDerivedContent(input.connection, input.mode, threadId);
      delinkUsageRecords(
        input.connection,
        input.mode,
        threadId,
        aggregates
          .filter((aggregate) => aggregate.aggregateType === "agent-run")
          .map((aggregate) => aggregate.aggregateId),
      );
      delinkProjectMemoryProvenance(input.connection, threadId);
      deleteThreadScopedProjectionRows(input.connection, threadId);
      eraseReplicaArtifactCopies(
        input.connection,
        aggregates
          .filter((aggregate) => aggregate.aggregateType === "canvas")
          .map((aggregate) => aggregate.aggregateId),
      );
      deleteJournalEvents(input.connection, aggregates);
      // After the thread's own rows and events are gone, so only another thread's keep a text.
      deleteEvidenceNoThreadUses(input.connection, evidence);
      reconcileAggregateHeads(input.connection);
      clampCheckpointsToJournalHead(input.connection);
    })();
  } finally {
    input.connection.pragma("foreign_keys = ON");
    // A purge rewrites more than the thread's own rows (memory provenance,
    // usage links), so every decoded row kept for this store goes with it.
    forgetKeptRows(input.connection);
  }
  return aggregates;
}

/**
 * A projection caught up before the deletion has already applied every
 * surviving event, which has a lower sequence. Pinning its checkpoint to the
 * new head keeps it current; leaving it past the head is what the store
 * verifier reports as corruption.
 */
export function clampCheckpointsToJournalHead(connection: SqliteConnection): void {
  connection.exec(
    `UPDATE projection_checkpoints
     SET last_sequence = (SELECT coalesce(max(global_sequence), 0) FROM event_journal)
     WHERE last_sequence > (SELECT coalesce(max(global_sequence), 0) FROM event_journal)`,
  );
}

/**
 * Aggregate heads whose journal history is gone leave with it, and a head
 * with surviving events falls back to the surviving version and sequence, so
 * a later append expects a version that exists.
 */
export function reconcileAggregateHeads(connection: SqliteConnection): void {
  connection.exec(
    `DELETE FROM aggregate_heads WHERE NOT EXISTS (
       SELECT 1 FROM event_journal
       WHERE event_journal.stream = aggregate_heads.stream
         AND event_journal.aggregate_id = aggregate_heads.aggregate_id
     )`,
  );
  connection.exec(
    `UPDATE aggregate_heads
     SET aggregate_version = (
           SELECT MAX(event_journal.aggregate_version) FROM event_journal
           WHERE event_journal.stream = aggregate_heads.stream
             AND event_journal.aggregate_id = aggregate_heads.aggregate_id
         ),
         last_sequence = (
           SELECT MAX(event_journal.global_sequence) FROM event_journal
           WHERE event_journal.stream = aggregate_heads.stream
             AND event_journal.aggregate_id = aggregate_heads.aggregate_id
         )
     WHERE EXISTS (
       SELECT 1 FROM event_journal
       WHERE event_journal.stream = aggregate_heads.stream
         AND event_journal.aggregate_id = aggregate_heads.aggregate_id
     )`,
  );
}

// Transcript tombstones remain eligible for cleanup. A deleted folder
// snapshot was never a retention subject. Apply the same rule on both reads.
const RETAINED_THREAD = "(stream != 'thread.folder' OR lifecycle != 'deleted')";

export function retainedThreadExists(
  connection: SqliteConnection,
  route: ThreadRoute,
  id: ThreadRetentionThreadId,
): boolean {
  return (
    connection
      .prepare(`
    SELECT 1 FROM thread_projection
    WHERE thread_id = ? AND stream = ? AND ${RETAINED_THREAD}
  `)
      .get(id, THREAD_STREAM_BY_ROUTE[route]) !== undefined
  );
}

export function listProjectedThreadSubjects(connection: SqliteConnection): ReadonlyArray<{
  readonly mode: ThreadRoute;
  readonly threadId: ThreadRetentionThreadId;
  readonly projectId?: ProjectId;
  readonly updatedAt: string;
}> {
  const rows = connection
    .prepare(`
    SELECT thread_id, stream, project_id, updated_at
    FROM thread_projection
    WHERE ${RETAINED_THREAD}
    ORDER BY updated_at DESC, thread_id ASC, stream ASC
  `)
    .all() as ReadonlyArray<{
    readonly thread_id: string;
    readonly stream: string;
    readonly project_id: string | null;
    readonly updated_at: string;
  }>;
  return rows.map((row) => {
    const mode = threadRouteForStream(row.stream);
    if (mode === undefined) throw new Error("Unknown thread stream");
    return {
      mode,
      threadId: decodeThreadRetentionThreadId(row.thread_id),
      ...(row.project_id === null ? {} : { projectId: decodeProjectId(row.project_id) }),
      updatedAt: row.updated_at,
    };
  });
}

const THREAD_OWNERSHIP_PATHS = [
  "$.file.threadId",
  "$.threadId",
  "$.thread.id",
  "$.parentThreadId",
  "$.run.parentThreadId",
  "$.followUp.threadId",
  "$.version.definition.provenance.threadId",
  "$.version.provenance.threadId",
  "$.anchor.threadId",
  "$.checkpoint.anchor.threadId",
  "$.provenance.threadId",
  "$.record.provenance.threadId",
  "$.record.document.provenance.threadId",
  "$.originThreadId",
  // An agent message is its own aggregate and names both its threads, so a
  // purge of either end takes the message and its refusal with it. Without
  // these a restart replays the message and the purged thread's id back.
  "$.senderThreadId",
  "$.recipientThreadId",
  // A wake-up is its own `thread-wakeup` aggregate; without this a purged
  // thread's wake-ups and their prompts survive the purge.
  "$.wakeup.threadId",
  // A workflow run names the thread that started it here and nowhere else,
  // so purging that thread takes the run tree; a step thread's link to its
  // run names the step thread here, so purging it takes only its links.
  "$.ownerThreadId",
  "$.workflowLinkedThreadId",
  // A review comment, a feedback note, a runtime's work record, a goal and the
  // loop that works on it, a plan, an agent's request and a to-do each hold
  // text or history of their thread and name it only here.
  "$.finding.threadId",
  "$.note.threadId",
  "$.work.threadId",
  "$.goal.threadId",
  "$.loop.threadId",
  "$.plan.threadId",
  "$.request.threadId",
  "$.workItem.threadId",
] as const;

/** The workflow records a removed run takes with it. */
const SCRIPTED_WORKFLOW_RUN_FAMILY = new Set<string>([
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
]);

/** Every workflow record of a Project, found by the Project id it carries. */
const SCRIPTED_WORKFLOW_PROJECT_AGGREGATE_TYPES = [
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
] as const;

const CANVAS_LINK_PATHS = [
  "$.canvasId",
  "$.receipt.canvasId",
  "$.version.canvasId",
  "$.record.canvasId",
  "$.record.document.canvasId",
  "$.event.canvasId",
] as const;
const RUN_LINK_PATHS = [
  "$.parentRunId",
  "$.run.parentRunId",
  // Child Browser permissions keep their private task label under the grant;
  // erasing the parent thread must take the permission's complete history too.
  "$.grant.target.grantee.runId",
] as const;

/** Aggregates a purge must not take, even when a payload names the thread. */
// A Project's egress rules name the thread they were granted from, but they
// are the Project's: purging that thread must not take them away. A Project
// erase removes them.
// Retain historical benchmark runs independently of the cell threads they reference.
// An owed remote attachment removal names the purged threadId, and must
// outlive the thread's erasure until the server is reached again and the
// remote folder is deleted.
const RETAINED_AGGREGATE_TYPES = new Set<string>([
  THREAD_RETENTION_AGGREGATE,
  "context-ledger",
  TOOL_EGRESS_PROJECT_AGGREGATE,
  "benchmark-run",
  SERVER_ATTACHMENT_CLEANUP_AGGREGATE,
]);

const USAGE_EVENT_NAME = "context.usage-reconciled@1";

export interface ThreadFileAnchors {
  readonly canvasIds: ReadonlyArray<string>;
  readonly runIds: ReadonlyArray<string>;
}

/** Canvas and agent-run identities a file purge can resolve before journal erasure. */
export function listThreadFileAnchors(
  connection: SqliteConnection,
  mode: ThreadRoute,
  threadId: string,
): ThreadFileAnchors {
  const aggregates = collectOwnedAggregates(connection, mode, threadId);
  return {
    canvasIds: aggregates
      .filter((aggregate) => aggregate.aggregateType === "canvas")
      .map((aggregate) => aggregate.aggregateId),
    runIds: aggregates
      .filter((aggregate) => aggregate.aggregateType === "agent-run")
      .map((aggregate) => aggregate.aggregateId),
  };
}

/**
 * Aggregate types that belong to a Canvas and nothing else: the Canvas, its
 * comments, its agent's suggestions, saved decision-form answers, share and access history, refresh and action receipts,
 * artifact-mirror receipts, and its record of outside content.
 */
const CANVAS_FAMILY_AGGREGATE_TYPES = new Set<string>([
  "canvas",
  "canvas-comments",
  // A suggestion holds the Canvas as the agent would leave it, so it goes too.
  "canvas-suggestions",
  "canvas-choice-answers",
  "canvas-share",
  "canvas-share-access",
  "canvas-refresh",
  "canvas-action",
  "artifact-mirror",
  "canvas-outside-content",
  "canvas-version-images",
  // A person's "Allow network" choice for the Canvas, keyed by the Canvas.
  "canvas-network-access",
  // A link's record goes with its Canvas; the owed revoke of that link is a
  // separate aggregate that names no Canvas, so it outlives the erase.
  "canvas-public-share",
]);

/**
 * Every journal aggregate a Canvas owns, found with the ownership walk the
 * thread purge uses. A Project-scoped erase deletes exactly these, so a
 * Canvas disappears completely instead of leaving subsidiary state a restart
 * or rebuild would resurrect. Only Canvas-owned aggregate types are taken: a
 * thread whose events merely mention the Canvas is not the Project's to erase.
 */
export function collectCanvasFamilyAggregates(
  connection: SqliteConnection,
  canvasId: string,
): ReadonlyArray<AggregateKey> {
  const keys = new Map<string, AggregateKey>();
  const add = (aggregateType: string, aggregateId: string) => {
    if (!CANVAS_FAMILY_AGGREGATE_TYPES.has(aggregateType) || aggregateId.length === 0) return;
    keys.set(`${aggregateType}:${aggregateId}`, { aggregateType, aggregateId });
  };
  add("canvas", canvasId);
  followLinkedAggregates(connection, keys, add, "canvas", CANVAS_LINK_PATHS);
  add("canvas-comments", canvasId);
  add("canvas-suggestions", canvasId);
  add("canvas-choice-answers", canvasId);
  add("artifact-mirror", canvasId);
  add("canvas-outside-content", canvasId);
  add("canvas-version-images", canvasId);
  add("canvas-network-access", canvasId);
  return [...keys.values()];
}

/**
 * Canvas identities a Project owns, by the provenance the journal records.
 */
export function listProjectCanvasIds(
  connection: SqliteConnection,
  projectId: string,
): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT aggregate_id FROM event_journal
       WHERE stream = 'canvas'
         AND json_extract(payload_json, '$.version.definition.provenance.projectId') = ?`,
    )
    .all(projectId) as ReadonlyArray<{ readonly aggregate_id: string }>;
  return rows.map((row) => row.aggregate_id);
}

/**
 * Erases what a Project owns beyond its threads: its memory entries and the
 * complete family of each Canvas it owns. The journal is authoritative, so the
 * history leaves with the projection rows; aggregate heads and quarantine rows
 * that point at it are cleaned in the same pass, so a rebuild cannot bring
 * either back. Returns whether any memory existed, so the report names only
 * scopes that actually held data, and the aggregates it erased, so a live
 * projection that holds them in memory can forget them.
 */
export function erasePurgedProjectData(input: {
  readonly connection: SqliteConnection;
  readonly projectId: string;
  readonly canvasIds: ReadonlyArray<string>;
}): { readonly memoryErased: boolean; readonly erased: ReadonlyArray<AggregateKey> } {
  const { connection, projectId } = input;
  flushDerivedViews(connection);
  const memoryAggregate = { aggregateType: "project-memory", aggregateId: projectId };
  const memoryErased =
    connection
      .prepare(`SELECT 1 AS present FROM project_memory_projection WHERE project_id = ? LIMIT 1`)
      .get(projectId) !== undefined ||
    connection
      .prepare(
        `SELECT 1 AS present FROM event_journal
         WHERE stream = ? AND aggregate_id = ? LIMIT 1`,
      )
      .get(memoryAggregate.aggregateType, memoryAggregate.aggregateId) !== undefined;
  const aggregates = new Map<string, AggregateKey>([
    [`project-memory:${projectId}`, memoryAggregate],
    // The person's instructions for this Project go with it.
    [
      `${PROJECT_INSTRUCTIONS_AGGREGATE_TYPE}:${projectId}`,
      { aggregateType: PROJECT_INSTRUCTIONS_AGGREGATE_TYPE, aggregateId: projectId },
    ],
    [
      `${TOOL_EGRESS_PROJECT_AGGREGATE}:${projectId}`,
      { aggregateType: TOOL_EGRESS_PROJECT_AGGREGATE, aggregateId: projectId },
    ],
    // The Project's playbooks are its data; their runs go with their threads.
    [
      `${PROJECT_PLAYBOOKS_AGGREGATE_TYPE}:${projectId}`,
      { aggregateType: PROJECT_PLAYBOOKS_AGGREGATE_TYPE, aggregateId: projectId },
    ],
    // The Project's saved Browser flows are its data, so an erase takes them.
    [
      `${BROWSER_FLOW_AGGREGATE_TYPE}:${projectId}`,
      { aggregateType: BROWSER_FLOW_AGGREGATE_TYPE, aggregateId: projectId },
    ],
    [
      `${CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE}:${projectId}`,
      { aggregateType: CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE, aggregateId: projectId },
    ],
    [
      `${CODE_DEBUG_CONFIGURATION_AGGREGATE}:${projectId}`,
      { aggregateType: CODE_DEBUG_CONFIGURATION_AGGREGATE, aggregateId: projectId },
    ],
    // Per-Project connector offer overrides belong to the Project; erasing the
    // Project removes both journal history and projection rows, while archiving
    // preserves them.
    [
      `${EXTENSION_PROJECT_PIN_AGGREGATE}:${projectId}`,
      { aggregateType: EXTENSION_PROJECT_PIN_AGGREGATE, aggregateId: projectId },
    ],
  ]);
  // A language server's egress records are the Project's, one aggregate per
  // launch: they name the thread whose read started the server only inside
  // the launch, so a thread purge leaves them and a Project erase takes them.
  for (const aggregate of languageServerEgressAggregates(connection, projectId)) {
    aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
  }
  // A debug session's records and its egress records are the Project's too:
  // a thread purge takes the session records, which name the thread, and a
  // Project erase takes both, with the confirmations above.
  for (const aggregate of [
    ...projectOwnedAggregates(connection, CODE_DEBUG_SESSION_AGGREGATE, "$.projectId", projectId),
    ...projectOwnedAggregates(
      connection,
      CODE_DEBUG_EGRESS_AGGREGATE,
      "$.launch.projectId",
      projectId,
    ),
  ]) {
    aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
  }
  for (const aggregate of projectOwnedAggregates(
    connection,
    "browser-upload-permission",
    "$.permission.target.authority.projectId",
    projectId,
  )) {
    aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
  }
  for (const aggregate of projectOwnedAggregates(
    connection,
    "browser-download-permission",
    "$.permission.target.authority.projectId",
    projectId,
  )) {
    aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
  }
  // A Browser page's record names the Project of its thread, so a Project erase
  // takes the pages a restart left open along with their ends.
  for (const aggregate of projectOwnedAggregates(
    connection,
    BROWSER_PAGE_AGGREGATE_TYPE,
    "$.projectId",
    projectId,
  )) {
    aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
  }
  for (const canvasId of input.canvasIds) {
    for (const aggregate of collectCanvasFamilyAggregates(connection, canvasId)) {
      aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
    }
  }
  // The Project's workflows are its data: definitions, runs, thread links and
  // receipts each carry the Project id, so they go whatever threads the
  // retention selection picked, also when it picked none. A released-turn
  // record carries no Project and stays with its surviving thread.
  for (const aggregateType of SCRIPTED_WORKFLOW_PROJECT_AGGREGATE_TYPES) {
    for (const aggregate of projectOwnedAggregates(
      connection,
      aggregateType,
      "$.projectId",
      projectId,
    )) {
      aggregates.set(`${aggregate.aggregateType}:${aggregate.aggregateId}`, aggregate);
    }
  }
  connection.pragma("foreign_keys = OFF");
  try {
    connection.transaction(() => {
      connection
        .prepare("DELETE FROM project_memory_projection WHERE project_id = ?")
        .run(projectId);
      connection.prepare("DELETE FROM browser_page_projection WHERE project_id = ?").run(projectId);
      connection
        .prepare("DELETE FROM extension_project_pin_projection WHERE project_id = ?")
        .run(projectId);
      eraseReplicaArtifactCopies(connection, input.canvasIds);
      deleteJournalEvents(connection, [...aggregates.values()]);
      reconcileAggregateHeads(connection);
      clampCheckpointsToJournalHead(connection);
    })();
  } finally {
    connection.pragma("foreign_keys = ON");
  }
  return { memoryErased, erased: [...aggregates.values()] };
}

function collectOwnedAggregates(
  connection: SqliteConnection,
  mode: ThreadRoute,
  threadId: string,
): ReadonlyArray<AggregateKey> {
  const keys = new Map<string, AggregateKey>();
  const add = (aggregateType: string, aggregateId: string) => {
    if (RETAINED_AGGREGATE_TYPES.has(aggregateType) || aggregateId.length === 0) return;
    keys.set(`${aggregateType}:${aggregateId}`, { aggregateType, aggregateId });
  };
  add(THREAD_STREAM_BY_ROUTE[mode], threadId);
  add("native-harness-session", threadId);
  // Launch records name the thread only inside their launch, so the egress
  // aggregate is taken by its id rather than by a payload path.
  add(TOOL_EGRESS_THREAD_AGGREGATE, threadId);
  add(TURN_METRICS_AGGREGATE_TYPE, threadId);
  add(THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE, threadId);
  add(THREAD_READ_POSITION_AGGREGATE_TYPE, threadId);
  // A side task's reports carry its replies and name only the parent they are
  // owed to, so the child's are taken by the aggregate's id.
  add(THREAD_SIDE_TASK_REPORTS_AGGREGATE_TYPE, threadId);
  // Coordinator wakes are journaled on the woken thread's id (coordinatorWakeJournal.ts).
  add("coordinator-wake", threadId);
  add("coordinator-staged-start", threadId);
  add("coordinator-scope-origin", threadId);
  // A worker's requests are journaled on the worker's id (coordinatorEscalationJournal.ts).
  add("coordinator-escalation", threadId);
  add("browser-remote-hold", threadId);
  for (const match of aggregatesMatching(connection, THREAD_OWNERSHIP_PATHS, threadId)) {
    add(match.aggregateType, match.aggregateId);
  }
  followLinkedAggregates(connection, keys, add, "canvas", CANVAS_LINK_PATHS);
  for (const canvasId of idsOf(keys, "canvas")) {
    add("canvas-comments", canvasId);
    add("canvas-suggestions", canvasId);
    add("canvas-choice-answers", canvasId);
    add("artifact-mirror", canvasId);
    add("canvas-outside-content", canvasId);
    add("canvas-version-images", canvasId);
    add("canvas-network-access", canvasId);
  }
  followLinkedAggregates(connection, keys, add, "agent-run", RUN_LINK_PATHS);
  // A removed workflow run takes its thread links, its receipts and its
  // child runs. Only workflow records are followed: a released-turn record
  // names no run, so it stays with its surviving step thread.
  followLinkedAggregates(
    connection,
    keys,
    (aggregateType, aggregateId) => {
      if (SCRIPTED_WORKFLOW_RUN_FAMILY.has(aggregateType)) add(aggregateType, aggregateId);
    },
    SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
    ["$.runId", "$.parentRunId"],
  );
  for (const sessionId of [
    ...providerSessionsStartedBy(connection, keys),
    ...childRunSessions(connection, mode, threadId),
  ]) {
    add(NATIVE_HARNESS_TRANSCRIPT_AGGREGATE_TYPE, sessionId);
    add(OLLAMA_SESSION_HISTORY_AGGREGATE_TYPE, sessionId);
    add(CLAUDE_RESUME_IDENTITY_AGGREGATE_TYPE, sessionId);
    for (const match of aggregatesMatching(connection, ["$.sessionId"], sessionId)) {
      add(match.aggregateType, match.aggregateId);
    }
  }
  return [...keys.values()];
}

/**
 * A Claude resume identity is keyed by the Octant session it resumes and never
 * names a thread, so it follows the same session ownership as a transcript.
 */
const CLAUDE_RESUME_IDENTITY_AGGREGATE_TYPE = "claude-resume-identity";

function followLinkedAggregates(
  connection: SqliteConnection,
  keys: Map<string, AggregateKey>,
  add: (aggregateType: string, aggregateId: string) => void,
  aggregateType: string,
  paths: ReadonlyArray<string>,
): void {
  const seen = new Set<string>();
  const pending = idsOf(keys, aggregateType);
  while (pending.length > 0) {
    const id = pending.pop();
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    for (const match of aggregatesMatching(connection, paths, id)) {
      const before = keys.size;
      add(match.aggregateType, match.aggregateId);
      if (keys.size > before && match.aggregateType === aggregateType)
        pending.push(match.aggregateId);
    }
  }
}

function idsOf(keys: Map<string, AggregateKey>, aggregateType: string): string[] {
  const ids: string[] = [];
  for (const key of keys.values()) {
    if (key.aggregateType === aggregateType) ids.push(key.aggregateId);
  }
  return ids;
}

function languageServerEgressAggregates(
  connection: SqliteConnection,
  projectId: string,
): ReadonlyArray<AggregateKey> {
  return projectOwnedAggregates(
    connection,
    CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE,
    "$.launch.projectId",
    projectId,
  );
}

function projectOwnedAggregates(
  connection: SqliteConnection,
  aggregateType: string,
  projectPath: "$.projectId" | "$.launch.projectId" | "$.permission.target.authority.projectId",
  projectId: string,
): ReadonlyArray<AggregateKey> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT aggregate_id FROM event_journal
       WHERE stream = ? AND json_extract(payload_json, '${projectPath}') = ?`,
    )
    .all(aggregateType, projectId) as ReadonlyArray<{
    readonly aggregate_id: string;
  }>;
  return rows.map((row) => ({ aggregateType, aggregateId: row.aggregate_id }));
}

function aggregatesMatching(
  connection: SqliteConnection,
  paths: ReadonlyArray<string>,
  value: string,
): ReadonlyArray<AggregateKey> {
  if (paths.length === 0) return [];
  const clause = paths.map((path) => `json_extract(payload_json, '${path}') = ?`).join(" OR ");
  const rows = connection
    .prepare(`SELECT DISTINCT stream, aggregate_id FROM event_journal WHERE ${clause}`)
    .all(...paths.map(() => value)) as ReadonlyArray<{
    readonly stream: string;
    readonly aggregate_id: string;
  }>;
  return rows.map((row) => ({ aggregateType: row.stream, aggregateId: row.aggregate_id }));
}

/**
 * Ollama keeps its own conversation history per provider session, journaled
 * like a harness transcript and just as silent about the thread.
 */
const OLLAMA_SESSION_HISTORY_AGGREGATE_TYPE = "ollama-session-history";

/**
 * A child run's provider session is recorded only in its private session
 * record, kept under the parent thread in the run content store, never in a
 * journaled event; a child on a harness or Ollama endpoint journals its
 * conversation under that session. The record is read here, before the
 * purge deletes it with the rest of the thread's run content.
 */
function childRunSessions(
  connection: SqliteConnection,
  mode: ThreadRoute,
  threadId: string,
): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT body_text FROM agent_run_content_store
       WHERE subject_type = ? AND subject_id = ? AND content_kind = 'managed-session'`,
    )
    .all(THREAD_STREAM_BY_ROUTE[mode], threadId) as ReadonlyArray<{
    readonly body_text: string;
  }>;
  const sessions: string[] = [];
  for (const row of rows) {
    let record: unknown;
    try {
      record = JSON.parse(row.body_text);
    } catch {
      continue;
    }
    if (typeof record !== "object" || record === null || !("sessionId" in record)) continue;
    const { sessionId } = record;
    if (typeof sessionId === "string" && sessionId.length > 0) sessions.push(sessionId);
  }
  return sessions;
}

/** The thread records that name the provider sessions its turns ran in. */
const SESSION_RECORDING_AGGREGATE_TYPES = [
  "thread.text",
  THREAD_PROTOCOL.folderTurn,
  THREAD_PROTOCOL.checkoutOperation,
] as const;

/**
 * A native-harness transcript is journaled under the provider session id a
 * folderless attempt, folder turn, or Code operation ran, not under the
 * native-harness session record's own id, and its events never name a
 * thread. The thread's own records are the only link: a folderless attempt or Work
 * turn names `providerSessionId`, and a Code operation names it when its turn
 * starts and again at `provider-session-ready`. The start alone counts:
 * Claude records a resume identity as its session opens, and a turn that fails
 * to journal `provider-session-ready` afterwards names the session nowhere
 * else.
 *
 * A session belongs to the thread that recorded it first. A Chat branch copies
 * its source's completed attempts with their real session ids, so the branch
 * names a session it never ran; purging the branch must not take the source's
 * transcript or Claude resume identity, which would break the source's resume,
 * and purging the source still takes both.
 */
function providerSessionsStartedBy(
  connection: SqliteConnection,
  keys: ReadonlyMap<string, AggregateKey>,
): ReadonlyArray<string> {
  const named = connection.prepare(
    `SELECT DISTINCT tree.value AS session_id
     FROM event_journal, json_tree(event_journal.payload_json) AS tree
     WHERE event_journal.stream = ? AND event_journal.aggregate_id = ?
       AND tree.key = 'providerSessionId' AND tree.type = 'text'
     UNION
     SELECT json_extract(payload_json, '$.event.sessionId') AS session_id
     FROM event_journal
     WHERE stream = ? AND aggregate_id = ?
       AND json_extract(payload_json, '$.event.kind') IN
         ('conversation-turn-started', 'provider-session-ready')`,
  );
  const firstRecorder = connection.prepare(
    `SELECT stream, aggregate_id FROM event_journal
     WHERE stream IN (${SESSION_RECORDING_AGGREGATE_TYPES.map(() => "?").join(", ")})
       AND instr(payload_json, ?) > 0
     ORDER BY global_sequence LIMIT 1`,
  );
  const recordingTypes = new Set<string>(SESSION_RECORDING_AGGREGATE_TYPES);
  const sessions = new Set<string>();
  for (const key of keys.values()) {
    if (!recordingTypes.has(key.aggregateType)) continue;
    const rows = named.all(
      key.aggregateType,
      key.aggregateId,
      key.aggregateType,
      key.aggregateId,
    ) as ReadonlyArray<{ readonly session_id: unknown }>;
    for (const row of rows) {
      if (typeof row.session_id === "string" && row.session_id.length > 0)
        sessions.add(row.session_id);
    }
  }
  return [...sessions].filter((sessionId) => {
    const first = firstRecorder.get(...SESSION_RECORDING_AGGREGATE_TYPES, sessionId) as
      | { readonly stream: string; readonly aggregate_id: string }
      | undefined;
    return first !== undefined && keys.has(`${first.stream}:${first.aggregate_id}`);
  });
}

/**
 * Usage rows are host accounting: their token and cost aggregates stay, but a
 * purged thread's identity leaves them. The row keeps its aggregate meaning
 * while spending nothing that names the person's thread: it is
 * de-linked, the id is never retained, and the aggregates are never deleted.
 * The thread's child runs are erased with it, so their rows are de-linked the
 * same way.
 */
function delinkUsageRecords(
  connection: SqliteConnection,
  mode: ThreadRoute,
  threadId: string,
  runIds: ReadonlyArray<string>,
): void {
  connection
    .prepare(
      `UPDATE usage_record_projection
       SET subject_id = NULL
       WHERE subject_id = ? AND subject_type = ?`,
    )
    .run(threadId, THREAD_STREAM_BY_ROUTE[mode]);
  const delinkRun = connection.prepare(
    `UPDATE usage_record_projection
     SET subject_id = NULL
     WHERE subject_id = ? AND subject_type = 'agent-run'`,
  );
  for (const runId of runIds) delinkRun.run(runId);
}

/**
 * Project memory is Project data and survives a thread purge, but an
 * entry's provenance no longer names the purged thread. The entry's text
 * stays; only the thread reference is removed, from the projection and from
 * the journaled memory events it is rebuilt from, so a replay cannot bring the
 * reference back. An agent-written entry is the only provenance that names a
 * thread, and an agent's retraction names one beside it; a superseded event
 * carries it on both of its entries.
 */
function delinkProjectMemoryProvenance(connection: SqliteConnection, threadId: string): void {
  const updateRow = connection.prepare(
    `UPDATE project_memory_projection
     SET entry_json = ?
     WHERE project_id = ? AND entry_id = ?`,
  );
  const rows = connection
    .prepare(
      `SELECT project_id, entry_id, entry_json FROM project_memory_projection
       WHERE instr(entry_json, ?) > 0`,
    )
    .all(threadId) as ReadonlyArray<{
    readonly project_id: string;
    readonly entry_id: string;
    readonly entry_json: string;
  }>;
  for (const row of rows) {
    const entry = parseObject(row.entry_json);
    if (entry !== undefined && withoutThread(entry, threadId)) {
      updateRow.run(JSON.stringify(entry), row.project_id, row.entry_id);
    }
  }
  const updateEvent = connection.prepare(
    `UPDATE event_journal SET payload_json = ? WHERE global_sequence = ?`,
  );
  const events = connection
    .prepare(
      `SELECT global_sequence, payload_json FROM event_journal
       WHERE stream = 'project-memory' AND instr(payload_json, ?) > 0`,
    )
    .all(threadId) as ReadonlyArray<{
    readonly global_sequence: number;
    readonly payload_json: string;
  }>;
  for (const event of events) {
    const payload = parseObject(event.payload_json);
    if (payload === undefined) continue;
    let changed = false;
    for (const entry of [payload.entry, payload.previousEntry]) {
      if (isObject(entry) && withoutThread(entry, threadId)) changed = true;
    }
    if (changed) updateEvent.run(JSON.stringify(payload), event.global_sequence);
  }
}

/** Removes the thread from an entry's provenance and retraction origin; says whether it did. */
function withoutThread(entry: Record<string, unknown>, threadId: string): boolean {
  let removed = false;
  for (const origin of [entry.provenance, entry.retractionOrigin]) {
    if (!isObject(origin) || origin.threadId !== threadId) continue;
    delete origin.threadId;
    removed = true;
  }
  return removed;
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function purgeDerivedContent(
  connection: SqliteConnection,
  mode: ThreadRoute,
  threadId: string,
): void {
  if (mode === THREAD_ROUTE.text) purgeThreadContent(connection, threadId);
  const subject = decodeContextSubjectRef({
    aggregateType: THREAD_STREAM_BY_ROUTE[mode],
    aggregateId: threadId,
  });
  purgeContextSubjectContent(connection, subject);
  purgeContextCompactions(connection, subject);
  purgeAgentRunSubjectContent(connection, subject);
}

function deleteThreadScopedProjectionRows(connection: SqliteConnection, threadId: string): void {
  const tables = (
    connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as ReadonlyArray<{ readonly name: string }>
  )
    .map((row) => row.name)
    .filter(
      (table) =>
        table !== "thread_purge_tombstone" && tableHasColumn(connection, table, "thread_id"),
    );
  for (const table of tables) {
    connection
      .prepare(`DELETE FROM "${table.replaceAll('"', '""')}" WHERE thread_id = ?`)
      .run(threadId);
  }
}

/**
 * Artifact sync keeps its own copies of a Canvas: a queued publish carries
 * the bundle, comment change, or decision-form answer change, and an entry a
 * pull kept - a version, a tombstone, a comment change, or a decision-form
 * answer change - carries its exact text. Both live under the replica
 * aggregate, which the Canvas family walk does not reach, so a purge erases
 * them here. A queued publish of an erased Canvas is dropped. A kept entry
 * becomes a content-free erased slot, so its slot stays settled and a later
 * pull does not import the erased content again. Slots this host published
 * keep their content-free `published` record for the same reason. The copy
 * already in the store is the store's: nothing here deletes from it.
 */
function eraseReplicaArtifactCopies(
  connection: SqliteConnection,
  canvasIds: ReadonlyArray<string>,
): void {
  for (const canvasId of canvasIds) {
    const queued = connection
      .prepare(
        `SELECT global_sequence FROM event_journal
         WHERE stream = ? AND (
           (event_name IN (?, ?, ?, ?) AND json_extract(payload_json, '$.artifact.canvasId') = ?)
           OR (event_name = ? AND json_extract(payload_json, '$.canvasId') = ?)
           OR (event_name IN (?, ?, ?, ?) AND json_extract(payload_json, '$.backfillId') IN (
             SELECT json_extract(payload_json, '$.backfillId') FROM event_journal
             WHERE event_name = ? AND json_extract(payload_json, '$.canvasId') = ?
           ))
         )`,
      )
      .all(
        REPLICA_MEMBERSHIP_AGGREGATE_TYPE,
        REPLICA_ARTIFACT_EVENT_NAMES.queued,
        REPLICA_ARTIFACT_EVENT_NAMES.commentQueued,
        REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillQueued,
        canvasId,
        REPLICA_ARTIFACT_EVENT_NAMES.withdrawn,
        canvasId,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillStarted,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillStopped,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillResumed,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillRestoring,
        REPLICA_ARTIFACT_EVENT_NAMES.backfillStarted,
        canvasId,
      ) as ReadonlyArray<{ readonly global_sequence: number }>;
    for (const row of queued) {
      connection
        .prepare(`DELETE FROM event_quarantine WHERE global_sequence = ?`)
        .run(row.global_sequence);
      connection
        .prepare(`DELETE FROM event_journal WHERE global_sequence = ?`)
        .run(row.global_sequence);
    }
    connection
      .prepare(
        `UPDATE event_journal
         SET event_name = ?,
             payload_json = json_object(
               'instanceId', json_extract(payload_json, '$.instanceId'),
               'sequence', json_extract(payload_json, '$.sequence')
             )
         WHERE stream = ? AND event_name = ?
           AND json_extract(payload_json, '$.text') IS NOT NULL
           AND json_extract(json_extract(payload_json, '$.text'), '$.artifact.canvasId') = ?`,
      )
      .run(
        REPLICA_ARTIFACT_EVENT_NAMES.slotErased,
        REPLICA_MEMBERSHIP_AGGREGATE_TYPE,
        REPLICA_ARTIFACT_EVENT_NAMES.reconciled,
        canvasId,
      );
  }
}

export function deleteJournalEvents(
  connection: SqliteConnection,
  aggregates: ReadonlyArray<AggregateKey>,
): void {
  for (const aggregate of aggregates) {
    const sequences = connection
      .prepare(
        `SELECT global_sequence FROM event_journal
         WHERE stream = ? AND aggregate_id = ? AND event_name != ?`,
      )
      .all(aggregate.aggregateType, aggregate.aggregateId, USAGE_EVENT_NAME) as ReadonlyArray<{
      readonly global_sequence: number;
    }>;
    for (const row of sequences) {
      connection
        .prepare(`DELETE FROM event_quarantine WHERE global_sequence = ?`)
        .run(row.global_sequence);
    }
    connection
      .prepare(
        `DELETE FROM event_journal
         WHERE stream = ? AND aggregate_id = ? AND event_name != ?`,
      )
      .run(aggregate.aggregateType, aggregate.aggregateId, USAGE_EVENT_NAME);
  }
}

function tableHasColumn(connection: SqliteConnection, table: string, column: string): boolean {
  const columns = connection
    .prepare(`PRAGMA table_info("${table.replaceAll('"', '""')}")`)
    .all() as ReadonlyArray<{ readonly name: string }>;
  return columns.some((entry) => entry.name === column);
}
