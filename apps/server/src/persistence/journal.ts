import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { threadMoveHeld } from "./threadMoveOwnership";
import {
  AggregateVersion,
  CodeCheckoutId,
  ThreadId,
  FolderThreadAccess,
  CANVAS_AGGREGATE_TYPE,
  CANVAS_CREATED,
  CANVAS_VERSION_APPENDED,
  decodeCanvasCreated,
  decodeCanvasVersionAppended,
  AppendEventsRequest,
  EventEnvelope as EventEnvelopeSchema,
  LOCAL_HOST_ID,
  ReplayCursor as ReplayCursorSchema,
  type CommittedAppend,
  type EventEnvelope,
  type ReplayCursor,
} from "@octant/contracts";
import { assignAggregateVersions } from "@octant/domain";
import { threadRoute } from "@octant/domain/thread-policy";
import { Schema } from "effect";
import { EventRegistry } from "./eventRegistry";
import {
  classifySqliteFailure,
  ConcurrencyConflict,
  DuplicateEventIdentity,
  EventPayloadInvalid,
  JournalInputInvalid,
  JournalWriteFailed,
  isSqliteDiskFull,
  isSqliteStorageFailure,
  ReplayEventInvalid,
  ThreadIdInUse,
  UnknownEventName,
  UnsupportedEventVersion,
} from "./journalErrors";
import {
  type Projection,
  ProjectionApplicationFailed,
  ProjectionRegistry,
  applyBatchTimed,
  applyTimed,
  recordQuarantine,
} from "./projection";
import { replayAggregateTypesInOrder } from "./journalHydration";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";
import { threadIdHeldByAnotherRoute, threadRouteForStream } from "./threadIdentity";

export interface JournalAppendOptions {
  readonly beforeEvents?: (connection: SqliteConnection) => void | ReadonlyArray<unknown>;
}

export interface JournalOptions {
  readonly connection: SqliteConnection;
  readonly registry: EventRegistry;
  readonly projections: ProjectionRegistry;
  readonly clock: () => string;
  readonly onCommitted?: (append: CommittedAppend) => void;
}

interface AggregateHeadRow {
  readonly aggregate_version: number;
}

interface JournalRow {
  readonly global_sequence: number;
  readonly event_id: string;
  readonly stream: string;
  readonly aggregate_id: string;
  readonly aggregate_version: number;
  readonly event_name: string;
  readonly event_version: number;
  readonly host_id: string;
  readonly correlation_id: string;
  readonly causation_id: string | null;
  readonly actor_kind: string;
  readonly actor_id: string;
  readonly actor_json: string | null;
  readonly occurred_at: string;
  readonly payload_json: string;
}

interface PreparedEvent {
  readonly pending: Schema.Schema.Type<typeof AppendEventsRequest>["events"][number];
  readonly payload: unknown;
  readonly payloadJson: string;
}

export interface JournalCompatibilityIssue {
  readonly eventId: string;
  readonly globalSequence: number;
  readonly eventName: string;
  readonly eventVersion: number;
  readonly reason: ReplayEventInvalid["reason"];
}

export interface AggregateReplayCursor {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly afterVersion: number;
  readonly limit: number;
}

export type JournalCompatibility =
  | { readonly compatible: true }
  | { readonly compatible: false; readonly issue: JournalCompatibilityIssue };

const decodeAppendRequest = Schema.decodeUnknownSync(AppendEventsRequest);
const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursorSchema);
const decodeEventEnvelope = Schema.decodeUnknownSync(EventEnvelopeSchema);

// The registry validates the entire record. Also match its binding and
// identity to the envelope, including during the upgrade scan.
// Otherwise the new shared name could let a valid record pass on the wrong
// stream and only fail later, when its projection is rebuilt.
const hasThreadBinding = Schema.is(
  Schema.Struct({
    thread: Schema.Struct({
      id: ThreadId,
      version: AggregateVersion,
      access: Schema.optional(FolderThreadAccess),
      checkoutId: Schema.optional(CodeCheckoutId),
    }),
  }),
);

function acceptsThreadStream(
  name: string,
  stream: string,
  id: string,
  version: number,
  payload: unknown,
): boolean {
  if (
    name !== "thread.created@1" &&
    name !== "thread.updated@1" &&
    name !== "thread.completion-confirmed@1"
  )
    return true;
  return (
    hasThreadBinding(payload) &&
    payload.thread.id === id &&
    payload.thread.version === version &&
    threadRoute(payload.thread) === threadRouteForStream(stream) &&
    (name !== "thread.completion-confirmed@1" || stream === "thread.folder")
  );
}

/** The index migration 61 adds; a journal opened on an older schema plans without it. */
const THREAD_KIND_INDEX = "event_journal_thread_kind_sequence";

function eventJournalHasIndex(connection: SqliteConnection, name: string): boolean {
  return (
    connection
      .prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'index' AND name = ?")
      .get(name) !== undefined
  );
}

function eventJournalHasActorJson(connection: SqliteConnection): boolean {
  return (
    connection
      .prepare(
        "SELECT 1 AS present FROM pragma_table_info('event_journal') WHERE name = 'actor_json'",
      )
      .get() !== undefined
  );
}

/** Delay from the first pending event to its flush; the lag bound is 250 ms. */
const FLUSH_WINDOW_MS = 100;
const OVERDUE_FLUSH_MS = 200;
const RETRY_BACKOFF_MS = [100, 500, 2_000, 10_000, 30_000] as const;
const HOLD_AFTER_FAILURES = 5;
const HOLD_AFTER_MS = 60_000;
/** Past this the queue is dropped and the flush reads the journal instead. */
const MAX_PENDING_EVENTS = 10_000;
/**
 * Events one flush transaction applies before the loop may turn. One loaded
 * run measured 30–55 ms for about 56 streamed bursts applied one at a time;
 * 32 keeps a chunk near 8 ms of apply work there, and less once a Code
 * turn's bursts are written together.
 */
const FLUSH_CHUNK_EVENTS = 32;
/**
 * Journal rows one gap-replay chunk walks at most. The replay walks the
 * primary key and skips other aggregate types in SQL, so without a window a
 * stretch with few search events made one chunk read it all: 11 ms for 200,000
 * small rows holding none, and more for real ones.
 */
const GAP_SCAN_ROWS = 4_096;

/** The view whose own apply failed a flush, and the event it failed at. */
interface FailingView {
  view?: Projection;
  event?: EventEnvelope;
}

/** Journals with batched-view work waiting, by the connection they write. */
const pendingJournals = new WeakMap<SqliteConnection, Set<Journal>>();

/**
 * Applies the batched derived views' waiting events before a read of their
 * tables, so no read answers from rows older than the journal it has seen.
 * Throws when a flush fails: the read refuses rather than return stale rows.
 */
export function flushDerivedViews(connection: SqliteConnection): void {
  for (const journal of pendingJournals.get(connection) ?? []) journal.flushDerivedViews();
}

function appliesTo(projection: Projection, aggregateType: string): boolean {
  return (
    projection.aggregateTypes === undefined || projection.aggregateTypes.includes(aggregateType)
  );
}

export class Journal {
  readonly #connection: SqliteConnection;
  readonly #registry: EventRegistry;
  readonly #projections: ProjectionRegistry;
  readonly #clock: () => string;
  readonly #onCommitted: ((append: CommittedAppend) => void) | undefined;
  readonly #committedListeners = new Set<(append: CommittedAppend) => void>();
  /** Appends inside `transaction`, published only once the whole unit commits. */
  #heldAppends: Array<CommittedAppend> | undefined;
  /** In-memory projections mutated inside the outermost open transaction, rehydrated on rollback. */
  #touchedInMemory: Set<Projection> | undefined;
  readonly #batchCheckpointStatements = new Map<string, SqliteStatement>();
  #cachedProjectionList: ReadonlyArray<Projection> | undefined;
  #cachedDerivedNames: ReadonlySet<string> = new Set();
  #cachedBatched: ReadonlyArray<Projection> = [];
  readonly #projectionsByAggregateType = new Map<
    string,
    {
      readonly authoritative: ReadonlyArray<Projection>;
      readonly derived: ReadonlyArray<Projection>;
      readonly batched: boolean;
    }
  >();
  /** Committed events the batched views have not applied yet, oldest first. */
  #pending: Array<EventEnvelope> = [];
  /** The queue lost events (its cap, or a rolled-back outer transaction): the flush reads the journal. */
  #pendingGap = false;
  /** Batched-view events of the open `transaction` unit, queued only once it commits. */
  #staged: Array<EventEnvelope> | undefined;
  #oldestPendingAt: number | undefined;
  #lastCommittedSequence = 0;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #nextChunk: ReturnType<typeof setImmediate> | undefined;
  /** JSON list of the aggregate types the batched views apply; null when one applies every type. */
  #batchedAggregateTypes: string | null = null;
  #flushFailures = 0;
  /** Callers of `flushDerivedViewsYielding`, released when the chunked flush stops. */
  #yieldingCallers: Array<{
    readonly resolve: () => void;
    readonly reject: (error: unknown) => void;
  }> = [];
  #lastFlushAt: string | undefined;
  readonly #viewFailures = new Map<string, { count: number; readonly since: number }>();
  #settled = false;
  readonly #hasActorJson: boolean;
  readonly #selectHead: SqliteStatement;
  readonly #insertEvent: SqliteStatement;
  readonly #upsertCheckpoint: SqliteStatement;
  readonly #selectQuarantinedProjections: SqliteStatement;
  readonly #selectCheckpoint: SqliteStatement;
  readonly #countQueuedEvents: SqliteStatement;
  readonly #replayBatchedRows: SqliteStatement;
  readonly #selectEventIdentity: SqliteStatement;
  readonly #selectHeadSequence: SqliteStatement;
  readonly #replayRows: SqliteStatement;
  readonly #replayAggregateTypeRows: SqliteStatement;
  readonly #replayNarrowedAggregateTypeRows: SqliteStatement;
  readonly #aggregateVersionRows: SqliteStatement;
  readonly #replayAggregateTypeThreadRows: SqliteStatement;
  readonly #latestAggregateTypeThreadRows: SqliteStatement;
  readonly #aggregateTypeThreadHead: SqliteStatement;
  readonly #aggregateTypeThreadHeads: SqliteStatement;
  readonly #replayThreadAnchoredRows: SqliteStatement;
  readonly #replayAggregateRows: SqliteStatement;
  readonly #replayAggregateBySequenceRows: SqliteStatement;
  readonly #latestThreadKindRows: SqliteStatement;
  readonly #latestThreadResultRows: SqliteStatement;
  readonly #latestThreadKindPerAggregateRows: SqliteStatement;
  readonly #firstAggregateKindRow: SqliteStatement;

  constructor(options: JournalOptions) {
    this.#connection = options.connection;
    this.#registry = options.registry;
    this.#projections = options.projections;
    this.#clock = options.clock;
    this.#onCommitted = options.onCommitted;
    this.#hasActorJson = eventJournalHasActorJson(options.connection);
    this.#selectHead = options.connection.prepare(`
      SELECT aggregate_version
      FROM aggregate_heads
      WHERE stream = ? AND aggregate_id = ?
    `);
    // Pre-v41 upgrade fixtures construct Journal before `actor_json` exists.
    // Production paths always migrate first; recreate Journal after schema upgrades.
    this.#insertEvent = this.#hasActorJson
      ? options.connection.prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id,
        actor_kind, actor_id, actor_json, occurred_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      : options.connection.prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id,
        actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.#upsertCheckpoint = options.connection.prepare(`
      INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT (projection_name) DO UPDATE SET
        last_sequence = excluded.last_sequence,
        updated_at = excluded.updated_at
    `);
    this.#selectQuarantinedProjections = options.connection.prepare(`
      SELECT DISTINCT projection_name FROM event_quarantine
    `);
    this.#selectCheckpoint = options.connection.prepare(`
      SELECT last_sequence FROM projection_checkpoints WHERE projection_name = ?
    `);
    this.#countQueuedEvents = options.connection.prepare(`
      SELECT count(*) AS present
      FROM json_each(?) AS queued
      JOIN event_journal AS journal
        ON journal.global_sequence = json_extract(queued.value, '$[0]')
       AND journal.event_id = json_extract(queued.value, '$[1]')
    `);
    this.#selectEventIdentity = options.connection.prepare(`
      SELECT event_id FROM event_journal WHERE event_id = ?
    `);
    this.#selectHeadSequence = options.connection.prepare(`
      SELECT coalesce(max(global_sequence), 0) AS head_sequence FROM event_journal
    `);
    const actorJsonSelect = this.#hasActorJson ? "actor_json" : "NULL AS actor_json";
    this.#replayRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE global_sequence > ?
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    // The range is walked on the primary key; rows of other aggregate types
    // are skipped in SQL and never decoded.
    this.#replayBatchedRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE global_sequence > ? AND global_sequence <= ?
        AND (? IS NULL OR stream IN (SELECT value FROM json_each(?)))
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    // `aggregate_version > 0` is always true; it is the condition of the
    // (type, sequence) index (migration 79), which only a query that repeats
    // it may use. That index returns the type's rows already in journal order.
    this.#replayAggregateTypeRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND global_sequence > ? AND aggregate_version > 0
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    // The same read with rows a caller has no use for left out in SQL, so
    // they are never parsed or decoded: a startup that needs a few kinds of
    // record from an aggregate type no longer decodes every row of it. Each
    // narrowing is skipped when its parameter is NULL. A payload that is not
    // JSON never reaches `json_extract`, which would fail the whole query;
    // the prefix narrowing keeps such a row instead, so #decodeRow throws
    // `malformed-json` for it exactly as the unnarrowed read does.
    this.#replayNarrowedAggregateTypeRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND global_sequence > ? AND aggregate_version > 0
        AND (? IS NULL OR event_name = ?)
        AND (? IS NULL OR event_name <> ?)
        AND (? IS NULL OR CASE WHEN json_valid(payload_json)
          THEN substr(json_extract(payload_json, ?), 1, length(?)) = ? ELSE 1 END)
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    // Every aggregate of a type with the version of its newest event, read
    // from the unique (type, id, version) index without touching a payload.
    this.#aggregateVersionRows = options.connection.prepare(`
      SELECT aggregate_id, max(aggregate_version) AS aggregate_version
      FROM event_journal
      WHERE stream = ?
      GROUP BY aggregate_id
    `);
    // Filters on the payload's `threadId` in SQL so a per-thread read never
    // decodes other threads' rows: a dogfooding host whose journal was 94%
    // code-checkout observations made every thread history read exhaust its
    // scan bound on rows that were never the thread's. The `'$.threadId'` key
    // is the same payload ownership rule thread purge already relies on, and
    // every returned row still goes through the registered schema in
    // #decodeRow before a caller sees it.
    this.#latestThreadKindRows = options.connection.prepare(`
      SELECT global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = ?
        AND global_sequence < ?
      ORDER BY global_sequence DESC LIMIT ?
    `);
    // The same newest-first thread read keyed on an operation result's kind,
    // through the result-kind index (migration 63), optionally narrowed to
    // one mutation so a reader looking for the newest restore does not decode
    // every commit and push result before it.
    this.#latestThreadResultRows = options.connection.prepare(`
      SELECT global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.kind') END = ?
        AND (? IS NULL OR CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.mutation') END = ?)
        AND global_sequence < ?
      ORDER BY global_sequence DESC LIMIT ?
    `);
    // The last event of one kind of each aggregate that recorded an anchor
    // event of the thread before a sequence, in the order the anchors were
    // journaled: a checkout turn's own usage figure is its last report, the turns
    // are the operations that started one, and a fold over them must run in
    // turn order even when an older turn's report landed after a newer one's.
    // Membership is by the anchor, not by where the report landed. The anchor
    // grouping reads the thread's anchors and the report grouping reads every
    // report of that kind the thread holds, both through the thread-kind
    // index; only the chosen rows decode. The index is named because the
    // grouping by aggregate made the planner prefer the aggregate's own index,
    // which walked every row of the type on the host and parsed each payload:
    // 176 ms for a 40-turn thread among a million Code rows, 0.07 ms on the
    // thread-kind index for the same rows. The host now gathers statistics
    // (plannerStatistics.ts), but the hint stays: the better choice must not
    // depend on a refresh having run or on what a sample of 400 rows showed.
    const threadKindIndex = eventJournalHasIndex(options.connection, THREAD_KIND_INDEX)
      ? `INDEXED BY ${THREAD_KIND_INDEX}`
      : "";
    this.#latestThreadKindPerAggregateRows = options.connection.prepare(`
      SELECT anchors.anchor_sequence AS anchor_sequence,
        event.global_sequence, event.event_id, event.stream, event.aggregate_id,
        event.aggregate_version, event.event_name, event.event_version, event.host_id,
        event.correlation_id, event.causation_id, event.actor_kind, event.actor_id,
        ${this.#hasActorJson ? "event.actor_json" : "NULL AS actor_json"}, event.occurred_at,
        event.payload_json
      FROM (
        SELECT aggregate_id, min(global_sequence) AS anchor_sequence
        FROM event_journal ${threadKindIndex}
        WHERE stream = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = ?
          AND global_sequence < ?
        GROUP BY aggregate_id
      ) AS anchors
      JOIN (
        SELECT aggregate_id, max(global_sequence) AS last_sequence
        FROM event_journal ${threadKindIndex}
        WHERE stream = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = ?
        GROUP BY aggregate_id
      ) AS latest ON latest.aggregate_id = anchors.aggregate_id
      JOIN event_journal AS event ON event.global_sequence = latest.last_sequence
      WHERE anchors.anchor_sequence > ?
      ORDER BY anchors.anchor_sequence ASC
      LIMIT ?
    `);
    // One aggregate's first event of a kind, walking its own unique index in
    // version order so the read stops at the match instead of parsing every
    // event the aggregate recorded after it.
    this.#firstAggregateKindRow = options.connection.prepare(`
      SELECT global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND aggregate_id = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = ?
      ORDER BY aggregate_version ASC
      LIMIT 1
    `);
    // The thread predicate is spelled exactly as the expression in the thread
    // indexes, because SQLite only uses an expression index for a textually
    // identical expression. The bare `json_extract` form this replaced
    // searched on `stream` alone and read every code-operation row's
    // payload, on every batch of every thread's history read. The
    // (type, thread, sequence) index (migration 80) returns the rows after the
    // cursor already in order.
    this.#replayAggregateTypeThreadRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
        AND global_sequence > ?
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    this.#latestAggregateTypeThreadRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
      ORDER BY global_sequence DESC
      LIMIT ?
    `);
    // The size and newest row of the same thread slice, counted on the index
    // alone without reading a payload.
    this.#aggregateTypeThreadHead = options.connection.prepare(`
      SELECT count(*) AS event_count, coalesce(max(global_sequence), 0) AS last_sequence
      FROM event_journal
      WHERE stream = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
    `);
    // The same counts for many threads in one statement. A Code list read
    // asked once per listed thread: 2,800 statements of its 11,234 at 6,000
    // threads. CROSS JOIN keeps the thread list outside, so each thread is
    // one probe of the covering thread index; left to the planner, it walked
    // every row of the aggregate type instead.
    this.#aggregateTypeThreadHeads = options.connection.prepare(`
      SELECT
        thread.value AS thread_id,
        count(*) AS event_count,
        max(event.global_sequence) AS last_sequence
      FROM json_each(?) AS thread
      CROSS JOIN event_journal AS event
        ON event.stream = ?
        AND CASE WHEN json_valid(event.payload_json)
          THEN json_extract(event.payload_json, '$.threadId') END = thread.value
      GROUP BY thread.value
    `);
    // The same thread slice, narrowed in SQL to the aggregates that recorded
    // an event of one kind, plus rows whose event carries a result of one
    // kind. A reader that folds per-operation history (the checkout conversation)
    // ignores every other row, and a thread whose journal was flooded with
    // one-event terminal attaches had 19,026 of those: decoding each one in
    // JavaScript held the event loop for over a second per read.
    //
    // Each half is its own indexed lookup, so SQLite never visits the rows it
    // leaves out. Spelled as one `OR` over the thread slice, the planner
    // walked every row of the thread and parsed each payload to test the
    // result kind — and the flood rows are themselves operation results — so
    // one read could still examine an unbounded suffix. The turn half reads
    // by operation id through the aggregate's unique index; the result half
    // reads the result-kind index (migration 63).
    this.#replayThreadAnchoredRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE global_sequence IN (
        SELECT global_sequence FROM event_journal
        WHERE stream = ?
          AND aggregate_id IN (
            SELECT aggregate_id FROM event_journal
            WHERE stream = ?
              AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
              AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = ?
          )
          AND global_sequence > ?
        UNION ALL
        SELECT global_sequence FROM event_journal
        WHERE stream = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
          AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.kind') END = ?
          AND global_sequence > ?
      )
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
    this.#replayAggregateRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND aggregate_id = ? AND aggregate_version > ?
      ORDER BY aggregate_version ASC
      LIMIT ?
    `);
    // The (type, aggregate, sequence) index (migration 89) returns the rows
    // after the cursor already in order. Chat event streams resume by journal
    // sequence across several aggregates keyed by the thread id, so they need
    // the aggregate scoped by sequence, not by version.
    this.#replayAggregateBySequenceRows = options.connection.prepare(`
      SELECT
        global_sequence, event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, host_id, correlation_id, causation_id, actor_kind,
        actor_id, ${actorJsonSelect}, occurred_at, payload_json
      FROM event_journal
      WHERE stream = ? AND aggregate_id = ? AND global_sequence > ?
      ORDER BY global_sequence ASC
      LIMIT ?
    `);
  }

  append(input: unknown, options?: JournalAppendOptions): CommittedAppend {
    let request: Schema.Schema.Type<typeof AppendEventsRequest>;
    try {
      request = decodeAppendRequest(bindLocalHostAuthority(input));
    } catch {
      throw new JournalInputInvalid({ operation: "append" });
    }

    const prepareEvent = (
      pending: Schema.Schema.Type<typeof AppendEventsRequest>["events"][number],
    ): PreparedEvent => {
      const payload = this.#registry.decode(
        pending.eventName,
        pending.eventVersion,
        pending.payload,
      );
      const payloadJson = serializeJsonPayload(payload, pending.eventName, pending.eventVersion);
      return { pending, payload, payloadJson };
    };
    const prepared = request.events.map(prepareEvent);
    const duplicateInputId = findDuplicate(prepared.map(({ pending }) => pending.eventId));

    const ownsRollbackScope = this.#touchedInMemory === undefined;
    const touchedInMemory = this.#touchedInMemory ?? new Set<Projection>();
    if (ownsRollbackScope) this.#touchedInMemory = touchedInMemory;

    let committed: CommittedAppend;
    let batchedEvents = false;
    try {
      committed = this.#connection.transaction(() => {
        // Canvas versions have their own aggregate, but a pending or released
        // thread cannot gain a new version after its content was reviewed.
        if (request.aggregate.aggregateType === CANVAS_AGGREGATE_TYPE) {
          for (const { eventName, payload } of request.events) {
            const version =
              eventName === CANVAS_CREATED
                ? decodeCanvasCreated(payload).version
                : eventName === CANVAS_VERSION_APPENDED
                  ? decodeCanvasVersionAppended(payload).version
                  : undefined;
            if (version && threadMoveHeld(this, version.definition.provenance.threadId))
              throw new JournalInputInvalid({ operation: "append" });
          }
        }
        // Fence writes here too: background work can arrive after UI admission.
        if (
          [
            "thread.text",
            "thread.checkout",
            "thread.folder",
            "thread-plan",
            "thread-work-list",
            "thread-follow-up",
          ].includes(request.aggregate.aggregateType) &&
          threadMoveHeld(this, request.aggregate.aggregateId)
        ) {
          throw new JournalInputInvalid({ operation: "append" });
        }
        if (
          (request.aggregate.aggregateType === THREAD_PROTOCOL.checkoutOperation ||
            request.aggregate.aggregateType === THREAD_PROTOCOL.folderTurn) &&
          request.events.some(
            ({ payload }) =>
              typeof payload === "object" &&
              payload !== null &&
              "threadId" in payload &&
              typeof payload.threadId === "string" &&
              threadMoveHeld(this, payload.threadId),
          )
        )
          throw new JournalInputInvalid({ operation: "append" });
        const head = this.#selectHead.get(
          request.aggregate.aggregateType,
          request.aggregate.aggregateId,
        ) as AggregateHeadRow | undefined;
        let allPrepared = prepared;
        try {
          const additional = options?.beforeEvents?.(this.#connection) ?? [];
          const decodedAdditional =
            additional.length === 0
              ? []
              : decodeAppendRequest(
                  bindLocalHostAuthority({
                    ...request,
                    events: additional,
                  }),
                ).events;
          allPrepared = [...prepared, ...decodedAdditional.map(prepareEvent)];
        } catch {
          throw new JournalWriteFailed({ operation: "append" });
        }

        const duplicateInputEventId = findDuplicate(
          allPrepared.map(({ pending }) => pending.eventId),
        );
        if (duplicateInputEventId !== undefined) {
          throw new DuplicateEventIdentity({ eventId: duplicateInputEventId });
        }
        const existingEvent = allPrepared.find(
          ({ pending }) => this.#selectEventIdentity.get(pending.eventId) !== undefined,
        );
        if (existingEvent !== undefined) {
          throw new DuplicateEventIdentity({ eventId: existingEvent.pending.eventId });
        }

        // Checked here, inside the append's transaction, so every path that
        // starts a thread is covered and two creations racing on one id
        // cannot both pass.
        const threadMode = threadRouteForStream(request.aggregate.aggregateType);
        if (
          head === undefined &&
          threadMode !== undefined &&
          threadIdHeldByAnotherRoute(this.#connection, threadMode, request.aggregate.aggregateId)
        ) {
          throw new ThreadIdInUse({
            aggregateType: request.aggregate.aggregateType,
            aggregateId: request.aggregate.aggregateId,
          });
        }

        const actualVersion = head?.aggregate_version ?? 0;
        const assignment = assignAggregateVersions(
          request.expectedVersion,
          actualVersion,
          allPrepared.length,
        );
        if (!assignment.ok) {
          throw new ConcurrencyConflict({
            aggregateType: request.aggregate.aggregateType,
            aggregateId: request.aggregate.aggregateId,
            expectedVersion: assignment.expectedVersion,
            actualVersion: assignment.actualVersion,
          });
        }

        const events = allPrepared.map(
          ({ pending, payload, payloadJson }, index): EventEnvelope => {
            const aggregateVersion = assignment.versions[index];
            if (aggregateVersion === undefined) {
              throw new JournalWriteFailed({ operation: "append" });
            }
            if (
              !acceptsThreadStream(
                pending.eventName,
                request.aggregate.aggregateType,
                request.aggregate.aggregateId,
                aggregateVersion,
                payload,
              )
            ) {
              throw new JournalInputInvalid({ operation: "append" });
            }
            if (
              !this.#hasActorJson &&
              pending.actor.kind !== "system" &&
              pending.actor.kind !== "local-user"
            ) {
              throw new JournalWriteFailed({ operation: "append" });
            }
            const result = this.#hasActorJson
              ? this.#insertEvent.run(
                  pending.eventId,
                  request.aggregate.aggregateType,
                  request.aggregate.aggregateId,
                  aggregateVersion,
                  pending.eventName,
                  pending.eventVersion,
                  pending.hostId,
                  pending.correlationId,
                  pending.causationId ?? null,
                  pending.actor.kind,
                  pending.actor.actorId,
                  serializeActorJson(pending.actor),
                  pending.occurredAt,
                  payloadJson,
                )
              : this.#insertEvent.run(
                  pending.eventId,
                  request.aggregate.aggregateType,
                  request.aggregate.aggregateId,
                  aggregateVersion,
                  pending.eventName,
                  pending.eventVersion,
                  pending.hostId,
                  pending.correlationId,
                  pending.causationId ?? null,
                  pending.actor.kind,
                  pending.actor.actorId,
                  pending.occurredAt,
                  payloadJson,
                );
            const globalSequence = Number(result.lastInsertRowid);
            return decodeEventEnvelope({
              ...pending,
              payload,
              globalSequence,
              aggregateType: request.aggregate.aggregateType,
              aggregateId: request.aggregate.aggregateId,
              aggregateVersion,
            });
          },
        ) as [EventEnvelope, ...Array<EventEnvelope>];

        const lastEvent = events.at(-1);
        if (lastEvent === undefined) {
          throw new JournalWriteFailed({ operation: "append" });
        }
        const projections = this.#projections.all();
        const aggregateType = request.aggregate.aggregateType;
        const { authoritative, derived, batched } = this.#projectionsFor(
          projections,
          aggregateType,
        );
        batchedEvents = batched;
        // A derived view with a quarantine row is held: it skips every later
        // event and keeps its checkpoint, so its lag stays visible until
        // db:rebuild replays it whole. Applying it past the gap would report a
        // view that silently missed an event as current.
        const held = new Set<string>();
        if (this.#cachedDerivedNames.size > 0) {
          for (const row of this.#selectQuarantinedProjections.all() as ReadonlyArray<{
            readonly projection_name: string;
          }>) {
            if (this.#cachedDerivedNames.has(row.projection_name)) {
              held.add(row.projection_name);
            }
          }
        }
        for (const event of events) {
          for (const projection of authoritative) {
            try {
              if (projection.holdsStateInMemory === true) touchedInMemory.add(projection);
              applyTimed(projection, this.#connection, event);
            } catch (error) {
              if (isSqliteStorageFailure(error)) throw error;
              throw new ProjectionApplicationFailed({
                projectionName: projection.name,
                eventId: event.eventId,
                globalSequence: event.globalSequence,
              });
            }
          }
          if (derived.length > 0) {
            this.#applyDerivedViews(derived, held, event, touchedInMemory);
          }
        }
        // One checkpoint update per append, not per event or per projection:
        // the whole append commits or rolls back together, so intermediate
        // sequences are never observable and a single batched UPDATE avoids
        // ~47 statement executions on every streamed text delta. The batched
        // views move with it only while nothing waits for them.
        const batchWaits =
          batched ||
          this.#pending.length > 0 ||
          this.#pendingGap ||
          (this.#staged?.length ?? 0) > 0;
        this.#advanceCheckpoints(
          projections,
          batchWaits ? new Set([...held, ...this.#cachedBatched.map(({ name }) => name)]) : held,
          lastEvent.globalSequence,
          this.#clock(),
        );

        return {
          events,
          firstSequence: events[0].globalSequence,
          lastSequence: lastEvent.globalSequence,
          aggregateVersion: lastEvent.aggregateVersion,
        };
      })();
    } catch (error) {
      if (ownsRollbackScope && touchedInMemory.size > 0) {
        this.#rehydrateInMemoryProjections(touchedInMemory);
      }
      if (
        error instanceof ConcurrencyConflict ||
        error instanceof DuplicateEventIdentity ||
        error instanceof ProjectionApplicationFailed ||
        error instanceof ThreadIdInUse
      ) {
        throw error;
      }
      const sqliteFailure = classifySqliteFailure(error);
      const isUniqueConstraint = sqliteFailure === "unique-constraint";
      const isWriteRace = sqliteFailure === "write-race";
      if (!isUniqueConstraint && !isWriteRace) {
        throw new JournalWriteFailed(
          isSqliteDiskFull(error)
            ? { operation: "append", reason: "disk-full" }
            : { operation: "append" },
        );
      }

      try {
        if (isUniqueConstraint) {
          const duplicateId =
            duplicateInputId ??
            prepared.find(
              ({ pending }) => this.#selectEventIdentity.get(pending.eventId) !== undefined,
            )?.pending.eventId;
          if (duplicateId !== undefined) {
            throw new DuplicateEventIdentity({ eventId: duplicateId });
          }
        }

        const currentHead = this.#selectHead.get(
          request.aggregate.aggregateType,
          request.aggregate.aggregateId,
        ) as AggregateHeadRow | undefined;
        const actualVersion = currentHead?.aggregate_version ?? 0;
        if (actualVersion !== request.expectedVersion) {
          throw new ConcurrencyConflict({
            aggregateType: request.aggregate.aggregateType,
            aggregateId: request.aggregate.aggregateId,
            expectedVersion: request.expectedVersion,
            actualVersion,
          });
        }
      } catch (classificationError) {
        if (
          classificationError instanceof DuplicateEventIdentity ||
          classificationError instanceof ConcurrencyConflict
        ) {
          throw classificationError;
        }
      }
      throw new JournalWriteFailed({ operation: "append" });
    } finally {
      if (ownsRollbackScope) this.#touchedInMemory = undefined;
    }

    if (this.#heldAppends === undefined) {
      if (batchedEvents) this.#enqueue(committed.events);
      this.#publish(committed);
      this.#flushIfOverdue();
    } else {
      this.#heldAppends.push(committed);
      if (batchedEvents) {
        this.#staged?.push(...committed.events);
        this.#register();
      }
    }
    return committed;
  }

  #projectionsFor(
    projections: ReadonlyArray<Projection>,
    aggregateType: string,
  ): {
    readonly authoritative: ReadonlyArray<Projection>;
    readonly derived: ReadonlyArray<Projection>;
    readonly batched: boolean;
  } {
    if (
      this.#cachedProjectionList === undefined ||
      this.#cachedProjectionList.length !== projections.length
    ) {
      this.#cachedProjectionList = projections;
      this.#projectionsByAggregateType.clear();
      const derivedNames = new Set<string>();
      for (const projection of projections) {
        if (projection.derived === true) derivedNames.add(projection.name);
      }
      this.#cachedDerivedNames = derivedNames;
      this.#cachedBatched = projections.filter((projection) => projection.batched === true);
      this.#batchedAggregateTypes = this.#cachedBatched.some(
        (view) => view.aggregateTypes === undefined,
      )
        ? null
        : JSON.stringify([
            ...new Set(this.#cachedBatched.flatMap((view) => view.aggregateTypes ?? [])),
          ]);
    }
    const cached = this.#projectionsByAggregateType.get(aggregateType);
    if (cached !== undefined) return cached;
    const authoritative: Array<Projection> = [];
    const derived: Array<Projection> = [];
    let batched = false;
    for (const projection of projections) {
      if (!appliesTo(projection, aggregateType)) continue;
      if (projection.batched === true) batched = true;
      else if (projection.derived === true) derived.push(projection);
      else authoritative.push(projection);
    }
    const entry = { authoritative, derived, batched };
    this.#projectionsByAggregateType.set(aggregateType, entry);
    return entry;
  }

  /**
   * Applies the derived views to one event inside a savepoint, so a view that
   * throws leaves none of its writes behind. The failing view is quarantined
   * at this event and held; the others are applied again without it. A
   * storage failure is not a view's fault and still fails the whole append.
   */
  #applyDerivedViews(
    derived: ReadonlyArray<Projection>,
    held: Set<string>,
    event: EventEnvelope,
    touchedInMemory: Set<Projection>,
  ): void {
    for (;;) {
      const live =
        held.size === 0 ? derived : derived.filter((projection) => !held.has(projection.name));
      if (live.length === 0) return;
      let applying: Projection | undefined;
      this.#connection.exec("SAVEPOINT octant_derived_views");
      try {
        for (const projection of live) {
          applying = projection;
          if (projection.holdsStateInMemory === true) touchedInMemory.add(projection);
          applyTimed(projection, this.#connection, event);
        }
        this.#connection.exec("RELEASE octant_derived_views");
        return;
      } catch (error) {
        if (isSqliteStorageFailure(error) || applying === undefined) {
          // A real SQLITE_FULL can roll back the whole transaction on its own,
          // taking this savepoint with it; "no such savepoint" from the cleanup
          // would then replace the failure that says the disk is full.
          try {
            this.#connection.exec("ROLLBACK TO octant_derived_views");
            this.#connection.exec("RELEASE octant_derived_views");
          } catch {
            // The storage failure below is the one that explains the append.
          }
          throw error;
        }
        this.#connection.exec("ROLLBACK TO octant_derived_views");
        this.#connection.exec("RELEASE octant_derived_views");
        recordQuarantine(
          this.#connection,
          applying.name,
          event,
          "projection-application-failed",
          this.#clock(),
        );
        held.add(applying.name);
      }
    }
  }

  #advanceCheckpoints(
    projections: ReadonlyArray<Projection>,
    held: ReadonlySet<string>,
    lastSequence: number,
    checkpointAt: string,
  ): void {
    const names: string[] = [];
    for (const projection of projections) {
      if (!held.has(projection.name)) names.push(projection.name);
    }
    if (names.length === 0) return;
    if (names.length === 1) {
      const single = names[0];
      if (single !== undefined) this.#upsertCheckpoint.run(single, lastSequence, checkpointAt);
      return;
    }
    const cacheKey = String(names.length);
    let batchUpdate = this.#batchCheckpointStatements.get(cacheKey);
    if (batchUpdate === undefined) {
      const placeholders = names.map(() => "?").join(", ");
      batchUpdate = this.#connection.prepare(
        `UPDATE projection_checkpoints SET last_sequence = ?, updated_at = ? WHERE projection_name IN (${placeholders})`,
      );
      this.#batchCheckpointStatements.set(cacheKey, batchUpdate);
    }
    const result = batchUpdate.run(lastSequence, checkpointAt, ...names);
    if (result.changes < names.length) {
      for (const name of names) {
        this.#upsertCheckpoint.run(name, lastSequence, checkpointAt);
      }
    }
  }

  #rehydrateInMemoryProjections(projections: ReadonlySet<Projection>): void {
    const head = this.headSequence();
    for (const projection of projections) {
      try {
        projection.reset(this.#connection);
        if (head === 0) continue;
        if (projection.aggregateTypes !== undefined) {
          for (const event of replayAggregateTypesInOrder(this, projection.aggregateTypes)) {
            if (event.globalSequence > head) break;
            applyTimed(projection, this.#connection, event);
          }
          continue;
        }
        let afterSequence = 0;
        while (afterSequence < head) {
          const batch = this.replay(decodeReplayCursor({ afterSequence, limit: 1_000 }));
          if (batch.length === 0) break;
          for (const event of batch) {
            if (event.globalSequence > head) break;
            applyTimed(projection, this.#connection, event);
            afterSequence = event.globalSequence;
          }
        }
      } catch {
        // Best-effort rollback recovery; storage errors propagate from the caller.
      }
    }
  }

  /** Rows read inside this journal unit may still be rolled back and their sequences reused. */
  get hasUncommittedAppends(): boolean {
    return this.#heldAppends !== undefined;
  }

  /**
   * Runs `body` as one unit: every append inside it, to any aggregate, commits
   * or rolls back together, and none is published until all of them have
   * committed. A subscriber never sees an append that a later failure in the
   * same unit took back. A unit inside a unit joins the outer one.
   */
  transaction<A>(body: () => A): A {
    if (this.#heldAppends !== undefined) return body();
    const held: Array<CommittedAppend> = [];
    const touched = new Set<Projection>();
    const staged: Array<EventEnvelope> = [];
    this.#heldAppends = held;
    this.#touchedInMemory = touched;
    this.#staged = staged;
    let result: A;
    try {
      result = this.#connection.transaction(body)();
    } catch (error) {
      if (touched.size > 0) this.#rehydrateInMemoryProjections(touched);
      throw error;
    } finally {
      this.#heldAppends = undefined;
      this.#touchedInMemory = undefined;
      this.#staged = undefined;
    }
    if (staged.length > 0) this.#enqueue(staged);
    // Every held append is committed now. A listener that reads a batched
    // table while the first is published must flush them all: a flush to the
    // first append's sequence alone moved past the others' queued events.
    const last = held.at(-1);
    if (last !== undefined) {
      this.#lastCommittedSequence = Math.max(this.#lastCommittedSequence, last.lastSequence);
    }
    for (const committed of held) this.#publish(committed);
    this.#flushIfOverdue();
    return result;
  }

  /**
   * Applies every committed event the batched views still wait for, one
   * bounded chunk per transaction, back to back, so a reader never answers
   * from rows older than the journal it has seen. A view that throws is
   * quarantined and held, as an inline derived view is, and the others
   * commit. Any other failure rolls its chunk back, keeps the queue,
   * schedules a retry and throws, so the reader refuses instead.
   */
  flushDerivedViews(): void {
    if (!this.#derivedViewsWait()) return;
    if (this.#insideTransaction()) {
      // Applied as savepoints the outer transaction may still roll back, so
      // the queue keeps every event until a flush outside it commits.
      while (!this.#connection.transaction(() => this.#applyChunk({}, "journal"))().done) {
        // The reader waits for all of it.
      }
      return;
    }
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    while (this.#flushChunk() === "more") {
      // The reader waits for all of it.
    }
  }

  /**
   * Starts the timer's chunked flush now. A turn end is no reader, so the
   * backlog it finds (after a long failure, the whole gap) is applied a
   * bounded chunk per transaction, letting the event loop turn between them.
   * A failure retries on the backoff; one already waiting keeps its time.
   */
  flushDerivedViewsSoon(): void {
    if (
      this.#nextChunk !== undefined ||
      this.#flushFailures > 0 ||
      !this.#derivedViewsWait() ||
      this.#insideTransaction()
    ) {
      return;
    }
    this.#flushOneChunk();
  }

  /**
   * Applies every committed event the batched views wait for as the timer
   * does, a bounded chunk per transaction with a turn of the event loop
   * between them, and resolves once nothing waits or the store settles. For
   * a fresh status and a backup, which read no batched table: applied back
   * to back, the backlog of a store seeded with 6,000 threads held the event
   * loop for 5.1 s on Node and 9.1 s on Bun before a fresh status, and after
   * a long failure a backlog can be the whole gap. It is the timer's flush,
   * joined while it runs and started now when it does not: a loop of its own
   * beside the timer's applied two chunks a turn. A failure rejects once its
   * retry is scheduled, as `flushDerivedViews` throws.
   */
  async flushDerivedViewsYielding(): Promise<void> {
    if (!this.#derivedViewsWait()) return;
    if (this.#insideTransaction()) {
      this.flushDerivedViews();
      return;
    }
    const finished = new Promise<void>((resolve, reject) => {
      this.#yieldingCallers.push({ resolve, reject });
    });
    if (this.#nextChunk === undefined) this.#flushOneChunk();
    await finished;
  }

  /** Flushes once more before the store closes, and schedules nothing after it. */
  settleDerivedViews(): void {
    try {
      this.flushDerivedViews();
    } catch {
      // Startup catch-up replays what this flush could not apply.
    } finally {
      this.#settled = true;
      if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
      if (this.#nextChunk !== undefined) clearImmediate(this.#nextChunk);
      this.#nextChunk = undefined;
      this.#releaseYieldingCallers();
    }
  }

  /** How far the batched views lag, for host health while the host runs. */
  derivedViewLag(): {
    readonly pendingEvents: number;
    readonly oldestPendingMs: number;
    readonly consecutiveFailures: number;
    readonly lastFlushAt?: string;
  } {
    return {
      // Past the queue's cap the journal holds the events: count them there.
      pendingEvents:
        this.#pendingGap && !this.#settled
          ? Math.max(0, this.#lastCommittedSequence - this.#oldestLiveCheckpoint())
          : this.#pending.length,
      oldestPendingMs:
        this.#oldestPendingAt === undefined ? 0 : Math.max(0, Date.now() - this.#oldestPendingAt),
      consecutiveFailures: this.#flushFailures,
      ...(this.#lastFlushAt === undefined ? {} : { lastFlushAt: this.#lastFlushAt }),
    };
  }

  #derivedViewsWait(): boolean {
    return this.#pending.length > 0 || this.#pendingGap || (this.#staged?.length ?? 0) > 0;
  }

  /** Lets `flushDerivedViews(connection)` find this journal's waiting work. */
  #register(): void {
    let journals = pendingJournals.get(this.#connection);
    if (journals === undefined) pendingJournals.set(this.#connection, (journals = new Set()));
    journals.add(this);
  }

  #enqueue(events: ReadonlyArray<EventEnvelope>): void {
    this.#oldestPendingAt ??= Date.now();
    if (this.#pendingGap) {
      // The flush reads the journal until it catches up; nothing to keep.
    } else if (this.#pending.length + events.length > MAX_PENDING_EVENTS) {
      this.#pending = [];
      this.#pendingGap = true;
    } else if (
      (events[0]?.globalSequence ?? Number.POSITIVE_INFINITY) <=
      (this.#pending.at(-1)?.globalSequence ?? 0)
    ) {
      // An outer rollback gave back a queued event's sequence, and this event
      // took it or one below it. Out of journal order, a flush stopped at the
      // rolled-back event above its target and passed the committed one
      // behind it, so the journal is read instead.
      this.#pending = [];
      this.#pendingGap = true;
    } else {
      this.#pending.push(...events);
    }
    this.#register();
    if (
      this.#flushTimer === undefined &&
      this.#nextChunk === undefined &&
      this.#flushFailures === 0
    ) {
      this.#schedule(FLUSH_WINDOW_MS);
    }
  }

  /**
   * Whether a transaction is open on the connection, which the port does not
   * say. BEGIN refuses inside one and takes no lock outside one.
   */
  #insideTransaction(): boolean {
    if (this.#heldAppends !== undefined) return true;
    try {
      this.#connection.exec("BEGIN");
    } catch {
      return true;
    }
    this.#connection.exec("ROLLBACK");
    return false;
  }

  /**
   * A loop busy past the timer still flushes: the commit that finds the
   * oldest pending event 200 ms old applies a chunk right after itself. An
   * append inside an outer transaction leaves it to the timer, since that
   * transaction may still roll the flush back.
   */
  #flushIfOverdue(): void {
    if (
      this.#oldestPendingAt === undefined ||
      this.#flushFailures > 0 ||
      this.#nextChunk !== undefined ||
      Date.now() - this.#oldestPendingAt < OVERDUE_FLUSH_MS ||
      this.#insideTransaction()
    ) {
      return;
    }
    this.#flushOneChunk();
  }

  #schedule(delayMs: number): void {
    if (this.#settled) return;
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    // A timer never fires inside a transaction: every transaction here is
    // synchronous, so the event loop cannot turn while one is open.
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      // A chain already running applies what the timer was armed for. A retry
      // armed by a reader's failure between its chunks, due before the next
      // one after a stall, started a second chain beside it.
      if (this.#nextChunk === undefined) this.#flushOneChunk();
    }, delayMs);
    this.#flushTimer.unref?.();
  }

  /**
   * The timer and the overdue flush apply one chunk, then let the event loop
   * turn before the next, so a backlog never holds the loop for more than a
   * chunk. One chain runs at a time, and it applies everything committed, so
   * it clears the flush window's timer: a stalled loop leaves that timer
   * armed past an overdue flush, and on the next turn it started a second
   * chain beside the first, two chunks a turn.
   */
  #flushOneChunk(): void {
    this.#nextChunk = undefined;
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    if (this.#settled || !this.#derivedViewsWait()) {
      this.#releaseYieldingCallers();
      return;
    }
    let next: "done" | "more";
    try {
      next = this.#flushChunk();
    } catch (error) {
      // Counted, and retried on the backoff.
      this.#releaseYieldingCallers({ error });
      return;
    }
    if (next === "more") {
      this.#nextChunk = setImmediate(() => this.#flushOneChunk());
      this.#nextChunk.unref?.();
      return;
    }
    this.#releaseYieldingCallers();
  }

  /** Resolves every `flushDerivedViewsYielding` caller, or rejects them with the chunk's failure. */
  #releaseYieldingCallers(failure?: { readonly error: unknown }): void {
    const callers = this.#yieldingCallers;
    if (callers.length === 0) return;
    this.#yieldingCallers = [];
    for (const caller of callers) {
      if (failure === undefined) caller.resolve();
      else caller.reject(failure.error);
    }
  }

  #flushChunk(): "done" | "more" {
    const failing: FailingView = {};
    let chunk: { readonly end: number; readonly done: boolean };
    try {
      chunk = this.#connection.transaction(() => this.#applyChunk(failing, "queue"))();
    } catch (error) {
      // A view just held no longer blocks the others: apply the chunk without it.
      if (this.#flushFailed(error, failing) === "held") return this.#flushChunk();
      throw error;
    }
    this.#flushFailures = 0;
    this.#viewFailures.clear();
    this.#lastFlushAt = this.#clock();
    if (!chunk.done) {
      const rest = this.#pending.findIndex((event) => event.globalSequence > chunk.end);
      this.#pending = rest < 0 ? [] : this.#pending.slice(rest);
      return "more";
    }
    // Every committed event in the queue is at or below the target: each
    // append and each unit raises the committed sequence before any listener
    // can flush. What is left past it was taken back by an outer rollback;
    // kept, it held host health's lag up and re-armed the timer every window.
    this.#pending = [];
    this.#pendingGap = false;
    this.#oldestPendingAt = undefined;
    pendingJournals.get(this.#connection)?.delete(this);
    return "done";
  }

  /**
   * Applies the next chunk of events to every live batched view and moves
   * their checkpoints to the chunk's end. `source` "journal" reads what the
   * open transaction sees, its own uncommitted appends included, and leaves
   * the queue alone.
   */
  #applyChunk(
    failing: FailingView,
    source: "queue" | "journal",
  ): { readonly end: number; readonly done: boolean } {
    const quarantined = this.#quarantinedViews();
    const live = this.#cachedBatched.filter((view) => !quarantined.has(view.name));
    const head = this.headSequence();
    // Never past the journal's head: an append inside an outer transaction
    // that later rolled back published a sequence that does not exist.
    const target = source === "journal" ? head : Math.min(this.#lastCommittedSequence, head);
    if (live.length === 0) return { end: target, done: true };
    const checkpoints = new Map(live.map((view) => [view.name, this.#checkpointOf(view.name)]));
    const from = Math.min(...checkpoints.values());
    const { events, end } =
      source === "journal" || this.#pendingGap
        ? this.#journalChunk(from, target)
        : this.#queueChunk(from, target);
    const checkpointAt = this.#clock();
    for (const view of live) {
      const viewFrom = checkpoints.get(view.name) ?? 0;
      if (viewFrom >= end) continue;
      const mine = events.filter(
        (event) => event.globalSequence > viewFrom && appliesTo(view, event.aggregateType),
      );
      if (this.#applyView(view, mine, failing, checkpointAt) === "held") continue;
      this.#upsertCheckpoint.run(view.name, end, checkpointAt);
    }
    return { end, done: end >= target };
  }

  /**
   * The queue's next chunk after `from`, once the journal confirms each
   * event by sequence and id. A transaction that rolled back after its
   * append was queued gives its sequence back, and a later event may take
   * it: then the journal is read instead.
   */
  #queueChunk(
    from: number,
    target: number,
  ): { readonly events: ReadonlyArray<EventEnvelope>; readonly end: number } {
    const first = this.#pending.findIndex((event) => event.globalSequence > from);
    const events: Array<EventEnvelope> = [];
    let next = first < 0 ? undefined : this.#pending[first];
    while (next !== undefined && next.globalSequence <= target) {
      if (events.length === FLUSH_CHUNK_EVENTS) break;
      events.push(next);
      next = this.#pending[first + events.length];
    }
    if (events.length > 0) {
      const { present } = this.#countQueuedEvents.get(
        JSON.stringify(events.map((event) => [event.globalSequence, event.eventId])),
      ) as { readonly present: number };
      if (present !== events.length) {
        this.#pending = [];
        this.#pendingGap = true;
        return this.#journalChunk(from, target);
      }
    }
    const last = events.at(-1);
    const more = next !== undefined && next.globalSequence <= target && last !== undefined;
    return { events, end: more ? last.globalSequence : target };
  }

  /** The batched views' next chunk of events after `from`, read from a bounded stretch of the journal. */
  #journalChunk(
    from: number,
    target: number,
  ): { readonly events: ReadonlyArray<EventEnvelope>; readonly end: number } {
    const windowEnd = Math.min(target, from + GAP_SCAN_ROWS);
    const events = (
      this.#replayBatchedRows.all(
        from,
        windowEnd,
        this.#batchedAggregateTypes,
        this.#batchedAggregateTypes,
        FLUSH_CHUNK_EVENTS,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
    const last = events.at(-1);
    return {
      events,
      end:
        events.length === FLUSH_CHUNK_EVENTS && last !== undefined
          ? last.globalSequence
          : windowEnd,
    };
  }

  /**
   * Applies one view's share of a chunk in its own savepoint: through its
   * batch apply when it has one, else one event at a time. A view that throws
   * is quarantined at the event that failed and held; a batch does not say
   * which event that was, so its events are applied one at a time again to
   * find it. A storage failure fails the whole chunk.
   */
  #applyView(
    view: Projection,
    events: ReadonlyArray<EventEnvelope>,
    failing: FailingView,
    checkpointAt: string,
  ): "applied" | "held" {
    if (events.length === 0) return "applied";
    const first = events[0];
    if (view.applyBatch !== undefined && events.length > 1) {
      const batch = this.#inSavepoint(() => applyBatchTimed(view, this.#connection, events));
      if (batch.status === "applied") return "applied";
      if (isSqliteStorageFailure(batch.error)) {
        failing.view = view;
        if (first !== undefined) failing.event = first;
        throw batch.error;
      }
    }
    const applying: { event?: EventEnvelope } = {};
    const single = this.#inSavepoint(() => {
      for (const event of events) {
        applying.event = event;
        applyTimed(view, this.#connection, event);
      }
    });
    if (single.status === "applied") return "applied";
    if (isSqliteStorageFailure(single.error) || applying.event === undefined) {
      failing.view = view;
      if (applying.event !== undefined) failing.event = applying.event;
      throw single.error;
    }
    recordQuarantine(
      this.#connection,
      view.name,
      applying.event,
      "projection-application-failed",
      checkpointAt,
    );
    return "held";
  }

  #inSavepoint(
    body: () => void,
  ): { readonly status: "applied" } | { readonly status: "failed"; readonly error: unknown } {
    try {
      this.#connection.exec("SAVEPOINT octant_batched_view");
      body();
      this.#connection.exec("RELEASE octant_batched_view");
      return { status: "applied" };
    } catch (error) {
      try {
        this.#connection.exec("ROLLBACK TO octant_batched_view");
        this.#connection.exec("RELEASE octant_batched_view");
      } catch {
        // A real SQLITE_FULL may have rolled the whole flush back already.
      }
      return { status: "failed", error };
    }
  }

  #quarantinedViews(): ReadonlySet<string> {
    return new Set(
      (
        this.#selectQuarantinedProjections.all() as ReadonlyArray<{
          readonly projection_name: string;
        }>
      ).map((row) => row.projection_name),
    );
  }

  #checkpointOf(name: string): number {
    const row = this.#selectCheckpoint.get(name) as { readonly last_sequence: number } | undefined;
    return row?.last_sequence ?? 0;
  }

  #oldestLiveCheckpoint(): number {
    const quarantined = this.#quarantinedViews();
    const checkpoints = this.#cachedBatched
      .filter((view) => !quarantined.has(view.name))
      .map((view) => this.#checkpointOf(view.name));
    return checkpoints.length === 0 ? this.#lastCommittedSequence : Math.min(...checkpoints);
  }

  /**
   * Retries any failed flush on a growing backoff, then every 30 s. A view
   * whose own apply keeps failing on storage (five attempts over at least a
   * minute) is held, as a view that throws is, so a damaged index cannot
   * refuse every search until the host restarts. Lock contention is retried
   * but never counts toward a hold: a busy store is not a broken view.
   */
  #flushFailed(error: unknown, failing: FailingView): "held" | "retrying" {
    this.#flushFailures += 1;
    const view = failing.view;
    const event = failing.event;
    if (view !== undefined && event !== undefined && classifySqliteFailure(error) === "storage") {
      const now = Date.now();
      const record = this.#viewFailures.get(view.name) ?? { count: 0, since: now };
      record.count += 1;
      this.#viewFailures.set(view.name, record);
      if (record.count >= HOLD_AFTER_FAILURES && now - record.since >= HOLD_AFTER_MS) {
        try {
          this.#connection.transaction(() =>
            recordQuarantine(
              this.#connection,
              view.name,
              event,
              "projection-application-failed",
              this.#clock(),
            ),
          )();
          this.#viewFailures.delete(view.name);
          return "held";
        } catch {
          // Storage refuses this write too; keep retrying on the backoff.
        }
      }
    }
    const step = Math.min(this.#flushFailures, RETRY_BACKOFF_MS.length) - 1;
    this.#schedule(RETRY_BACKOFF_MS[step] ?? FLUSH_WINDOW_MS);
    return "retrying";
  }

  #publish(committed: CommittedAppend): void {
    this.#lastCommittedSequence = Math.max(this.#lastCommittedSequence, committed.lastSequence);
    try {
      this.#onCommitted?.(committed);
    } catch {
      // Publication is best-effort after commit. The durable journal remains
      // authoritative, so a subscriber failure cannot change append success.
    }
    for (const listener of this.#committedListeners) {
      try {
        listener(committed);
      } catch {
        // One runtime observer cannot change the committed journal or starve peers.
      }
    }
  }

  subscribeCommitted(listener: (append: CommittedAppend) => void): () => void {
    this.#committedListeners.add(listener);
    return () => this.#committedListeners.delete(listener);
  }

  replay(cursor: ReplayCursor): ReadonlyArray<EventEnvelope> {
    let decodedCursor: ReplayCursor;
    try {
      decodedCursor = decodeReplayCursor(cursor);
    } catch {
      throw new JournalInputInvalid({ operation: "replay" });
    }

    return (
      this.#replayRows.all(decodedCursor.afterSequence, decodedCursor.limit) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * An aggregate type's events in journal order. The optional narrowings
   * leave rows out before they are read: only one event name, every event
   * name but one, or only rows whose payload value at `path` (dotted keys),
   * read as text, starts with `prefix`. The prefix test may let through a row
   * whose value is not a string, so a caller checks what it reads; every row
   * returned still decodes through the registered schema.
   */
  replayAggregateType(cursor: {
    readonly aggregateType: string;
    readonly afterSequence: number;
    readonly limit: number;
    readonly eventName?: string;
    readonly exceptEventName?: string;
    readonly payloadPrefix?: { readonly path: string; readonly prefix: string };
  }): ReadonlyArray<EventEnvelope> {
    if (
      cursor.aggregateType.trim().length === 0 ||
      !Number.isSafeInteger(cursor.afterSequence) ||
      cursor.afterSequence < 0 ||
      !Number.isSafeInteger(cursor.limit) ||
      cursor.limit < 1 ||
      cursor.limit > 1_000 ||
      cursor.eventName?.trim().length === 0 ||
      cursor.exceptEventName?.trim().length === 0 ||
      (cursor.payloadPrefix !== undefined &&
        (!PAYLOAD_PATH_PATTERN.test(cursor.payloadPrefix.path) ||
          cursor.payloadPrefix.prefix.length === 0))
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    if (
      cursor.eventName === undefined &&
      cursor.exceptEventName === undefined &&
      cursor.payloadPrefix === undefined
    ) {
      return (
        this.#replayAggregateTypeRows.all(
          cursor.aggregateType,
          cursor.afterSequence,
          cursor.limit,
        ) as Array<JournalRow>
      ).map((row) => this.#decodeRow(row));
    }
    const eventName = cursor.eventName ?? null;
    const exceptEventName = cursor.exceptEventName ?? null;
    const path = cursor.payloadPrefix === undefined ? null : `$.${cursor.payloadPrefix.path}`;
    const prefix = cursor.payloadPrefix?.prefix ?? null;
    return (
      this.#replayNarrowedAggregateTypeRows.all(
        cursor.aggregateType,
        cursor.afterSequence,
        eventName,
        eventName,
        exceptEventName,
        exceptEventName,
        path,
        path,
        prefix,
        prefix,
        cursor.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * Every aggregate of a type and the version of its newest event: what a
   * replay of every row of the type would leave as each aggregate's version,
   * without decoding any of them.
   */
  aggregateVersions(
    aggregateType: string,
  ): ReadonlyArray<{ readonly aggregateId: string; readonly aggregateVersion: number }> {
    if (aggregateType.trim().length === 0) throw new JournalInputInvalid({ operation: "replay" });
    return (
      this.#aggregateVersionRows.all(aggregateType) as Array<{
        readonly aggregate_id: string;
        readonly aggregate_version: number;
      }>
    ).map((row) => ({ aggregateId: row.aggregate_id, aggregateVersion: row.aggregate_version }));
  }

  replayAggregateTypeForThread(cursor: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly afterSequence: number;
    readonly limit: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      cursor.aggregateType.trim().length === 0 ||
      cursor.threadId.trim().length === 0 ||
      !Number.isSafeInteger(cursor.afterSequence) ||
      cursor.afterSequence < 0 ||
      !Number.isSafeInteger(cursor.limit) ||
      cursor.limit < 1 ||
      cursor.limit > 1_000
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    return (
      this.#replayAggregateTypeThreadRows.all(
        cursor.aggregateType,
        cursor.threadId,
        cursor.afterSequence,
        cursor.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * The newest `limit` events of one aggregate type that name a thread, newest
   * first: the other end of `replayAggregateTypeForThread`, for a reader that
   * needs the recent part of a long history.
   */
  latestAggregateTypeForThread(slice: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly limit: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      slice.aggregateType.trim().length === 0 ||
      slice.threadId.trim().length === 0 ||
      !Number.isSafeInteger(slice.limit) ||
      slice.limit < 1 ||
      slice.limit > 1_000
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    return (
      this.#latestAggregateTypeThreadRows.all(
        slice.aggregateType,
        slice.threadId,
        slice.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * How many rows `replayAggregateTypeForThread` would return for a thread
   * from the start, and the newest one's sequence (0 for none). A reader that
   * keeps a thread's history compares these with what it read to tell whether
   * rows were appended or removed since, without reading any of them.
   */
  aggregateTypeThreadHead(slice: { readonly aggregateType: string; readonly threadId: string }): {
    readonly eventCount: number;
    readonly lastSequence: number;
  } {
    if (slice.aggregateType.trim().length === 0 || slice.threadId.trim().length === 0) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    const row = this.#aggregateTypeThreadHead.get(slice.aggregateType, slice.threadId) as {
      readonly event_count: number;
      readonly last_sequence: number;
    };
    return { eventCount: row.event_count, lastSequence: row.last_sequence };
  }

  /**
   * {@link aggregateTypeThreadHead} for many threads at once, keyed by thread
   * id. A thread with no rows answers `{ eventCount: 0, lastSequence: 0 }`.
   */
  aggregateTypeThreadHeads(slices: {
    readonly aggregateType: string;
    readonly threadIds: ReadonlyArray<string>;
  }): ReadonlyMap<string, { readonly eventCount: number; readonly lastSequence: number }> {
    if (
      slices.aggregateType.trim().length === 0 ||
      slices.threadIds.some((threadId) => threadId.trim().length === 0)
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    const heads = new Map<string, { readonly eventCount: number; readonly lastSequence: number }>(
      slices.threadIds.map((threadId) => [threadId, { eventCount: 0, lastSequence: 0 }]),
    );
    if (slices.threadIds.length === 0) return heads;
    const rows = this.#aggregateTypeThreadHeads.all(
      JSON.stringify([...new Set(slices.threadIds)]),
      slices.aggregateType,
    ) as ReadonlyArray<{
      readonly thread_id: string;
      readonly event_count: number;
      readonly last_sequence: number;
    }>;
    for (const row of rows) {
      heads.set(row.thread_id, { eventCount: row.event_count, lastSequence: row.last_sequence });
    }
    return heads;
  }

  /**
   * One thread's slice of an aggregate type, restricted to every row of an
   * aggregate that recorded an event of `anchorKind` and to rows whose event
   * carries a result of `resultKind`, in journal order. Rows are still decoded
   * through the registered schema; the filter only decides which rows are read.
   */
  replayThreadAnchoredRows(cursor: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly anchorKind: string;
    readonly resultKind: string;
    readonly afterSequence: number;
    readonly limit: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      cursor.aggregateType.trim().length === 0 ||
      cursor.threadId.trim().length === 0 ||
      cursor.anchorKind.trim().length === 0 ||
      cursor.resultKind.trim().length === 0 ||
      !Number.isSafeInteger(cursor.afterSequence) ||
      cursor.afterSequence < 0 ||
      !Number.isSafeInteger(cursor.limit) ||
      cursor.limit < 1 ||
      cursor.limit > 1_000
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    return (
      this.#replayThreadAnchoredRows.all(
        cursor.aggregateType,
        cursor.aggregateType,
        cursor.threadId,
        cursor.anchorKind,
        cursor.afterSequence,
        cursor.aggregateType,
        cursor.threadId,
        cursor.resultKind,
        cursor.afterSequence,
        cursor.threadId,
        cursor.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * A thread's newest events of one kind, newest first. `beforeSequence`, when
   * given, is exclusive: a reader that walks back asks below the oldest row it
   * already holds.
   */
  latestThreadEvents(input: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly kind: string;
    readonly limit: number;
    readonly beforeSequence?: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      input.aggregateType.trim().length === 0 ||
      input.threadId.trim().length === 0 ||
      input.kind.trim().length === 0 ||
      !validBound(input.beforeSequence) ||
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 1_000
    )
      throw new JournalInputInvalid({ operation: "replay" });
    return (
      this.#latestThreadKindRows.all(
        input.aggregateType,
        input.threadId,
        input.kind,
        input.beforeSequence ?? Number.MAX_SAFE_INTEGER,
        input.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * A thread's newest events carrying a result of one kind, and of one
   * `mutation` when given, newest first, below an exclusive sequence.
   */
  latestThreadResults(input: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly resultKind: string;
    readonly mutation?: string;
    readonly limit: number;
    readonly beforeSequence?: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      input.aggregateType.trim().length === 0 ||
      input.threadId.trim().length === 0 ||
      input.resultKind.trim().length === 0 ||
      (input.mutation !== undefined && input.mutation.trim().length === 0) ||
      !validBound(input.beforeSequence) ||
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 1_000
    )
      throw new JournalInputInvalid({ operation: "replay" });
    return (
      this.#latestThreadResultRows.all(
        input.aggregateType,
        input.threadId,
        input.resultKind,
        input.mutation ?? null,
        input.mutation ?? null,
        input.beforeSequence ?? Number.MAX_SAFE_INTEGER,
        input.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * The last event of `kind` of every aggregate that recorded an `anchorKind`
   * event of the thread below `anchorBeforeSequence`, each with the sequence
   * of that anchor, in anchor order, a batch at a time after
   * `afterAnchorSequence`. An aggregate with no event of `kind` is left out.
   */
  latestThreadEventPerAggregate(input: {
    readonly aggregateType: string;
    readonly threadId: string;
    readonly kind: string;
    readonly anchorKind: string;
    readonly anchorBeforeSequence: number;
    readonly afterAnchorSequence: number;
    readonly limit: number;
  }): ReadonlyArray<{ readonly anchorSequence: number; readonly event: EventEnvelope }> {
    if (
      input.aggregateType.trim().length === 0 ||
      input.threadId.trim().length === 0 ||
      input.kind.trim().length === 0 ||
      input.anchorKind.trim().length === 0 ||
      !validBound(input.anchorBeforeSequence) ||
      !Number.isSafeInteger(input.afterAnchorSequence) ||
      input.afterAnchorSequence < 0 ||
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 1_000
    )
      throw new JournalInputInvalid({ operation: "replay" });
    return (
      this.#latestThreadKindPerAggregateRows.all(
        input.aggregateType,
        input.threadId,
        input.anchorKind,
        input.anchorBeforeSequence,
        input.aggregateType,
        input.threadId,
        input.kind,
        input.afterAnchorSequence,
        input.limit,
      ) as Array<JournalRow & { readonly anchor_sequence: number }>
    ).map((row) => ({ anchorSequence: row.anchor_sequence, event: this.#decodeRow(row) }));
  }

  /** One aggregate's first event of a kind, or undefined when it recorded none. */
  firstAggregateEvent(input: {
    readonly aggregateType: string;
    readonly aggregateId: string;
    readonly kind: string;
  }): EventEnvelope | undefined {
    if (
      input.aggregateType.trim().length === 0 ||
      input.aggregateId.trim().length === 0 ||
      input.kind.trim().length === 0
    )
      throw new JournalInputInvalid({ operation: "replay" });
    const row = this.#firstAggregateKindRow.get(
      input.aggregateType,
      input.aggregateId,
      input.kind,
    ) as JournalRow | undefined;
    return row === undefined ? undefined : this.#decodeRow(row);
  }

  hasEventIdentity(eventId: string): boolean {
    return this.#selectEventIdentity.get(eventId) !== undefined;
  }

  latestAggregateEvent(input: {
    readonly aggregateType: string;
    readonly aggregateId: string;
  }): EventEnvelope | undefined {
    if (input.aggregateType.trim().length === 0 || input.aggregateId.trim().length === 0)
      throw new JournalInputInvalid({ operation: "replay" });
    const head = this.#selectHead.get(input.aggregateType, input.aggregateId) as
      | AggregateHeadRow
      | undefined;
    return head === undefined
      ? undefined
      : this.replayAggregate({ ...input, afterVersion: head.aggregate_version - 1, limit: 1 })[0];
  }

  replayAggregate(cursor: AggregateReplayCursor): ReadonlyArray<EventEnvelope> {
    if (
      cursor.aggregateType.trim().length === 0 ||
      cursor.aggregateId.trim().length === 0 ||
      !Number.isSafeInteger(cursor.afterVersion) ||
      cursor.afterVersion < 0 ||
      !Number.isSafeInteger(cursor.limit) ||
      cursor.limit < 1 ||
      cursor.limit > 1_000
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    return (
      this.#replayAggregateRows.all(
        cursor.aggregateType,
        cursor.aggregateId,
        cursor.afterVersion,
        cursor.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  /**
   * One aggregate's events in global journal order after a sequence: what a
   * stream scoped to a single aggregate resumes with, when its cursor is the
   * journal sequence a frame carried. The (type, aggregate, sequence) index
   * (migration 89) returns the rows after the cursor already in order.
   */
  replayAggregateBySequence(cursor: {
    readonly aggregateType: string;
    readonly aggregateId: string;
    readonly afterSequence: number;
    readonly limit: number;
  }): ReadonlyArray<EventEnvelope> {
    if (
      cursor.aggregateType.trim().length === 0 ||
      cursor.aggregateId.trim().length === 0 ||
      !Number.isSafeInteger(cursor.afterSequence) ||
      cursor.afterSequence < 0 ||
      !Number.isSafeInteger(cursor.limit) ||
      cursor.limit < 1 ||
      cursor.limit > 1_000
    ) {
      throw new JournalInputInvalid({ operation: "replay" });
    }
    return (
      this.#replayAggregateBySequenceRows.all(
        cursor.aggregateType,
        cursor.aggregateId,
        cursor.afterSequence,
        cursor.limit,
      ) as Array<JournalRow>
    ).map((row) => this.#decodeRow(row));
  }

  headSequence(): number {
    return (this.#selectHeadSequence.get() as { readonly head_sequence: number }).head_sequence;
  }

  /**
   * Decodes journal rows after `verifiedThrough` (default: every row) and
   * reports the first one that no longer decodes. A caller passes a non-zero
   * `verifiedThrough` only for rows an earlier scan already found compatible.
   */
  inspectCompatibility(
    batchSize = 100,
    verifiedThrough = 0,
    onProgress?: (decodedThrough: number, journalHead: number) => void,
    onDecoded?: (event: EventEnvelope) => void,
  ): JournalCompatibility {
    const limit = compatibilityBatchSize(batchSize);
    const journalHead = this.headSequence();
    let afterSequence =
      Number.isSafeInteger(verifiedThrough) && verifiedThrough > 0 ? verifiedThrough : 0;

    while (afterSequence < journalHead) {
      const step = this.#inspectCompatibilityBatch(afterSequence, limit, journalHead, onDecoded);
      if (step.kind === "incompatible") return step.compatibility;
      if (step.kind === "end") break;
      afterSequence = step.afterSequence;
      onProgress?.(afterSequence, journalHead);
    }

    return { compatible: true };
  }

  /**
   * `inspectCompatibility` over the journal as it stands when called, giving
   * the event loop a turn whenever a run of batches has held it for
   * `sliceMs`. A fresh status runs it while the host serves clients: in one
   * pass the decode held the event loop for about 300 ms on a 43,838-row
   * journal. Events appended meanwhile were decoded when they were appended.
   */
  async inspectCompatibilityYielding(sliceMs = 20, batchSize = 100): Promise<JournalCompatibility> {
    const limit = compatibilityBatchSize(batchSize);
    const journalHead = this.headSequence();
    let afterSequence = 0;
    let sliceStarted = performance.now();
    while (afterSequence < journalHead) {
      const step = this.#inspectCompatibilityBatch(afterSequence, limit, journalHead);
      if (step.kind === "incompatible") return step.compatibility;
      if (step.kind === "end") break;
      afterSequence = step.afterSequence;
      if (performance.now() - sliceStarted >= sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        sliceStarted = performance.now();
      }
    }
    return { compatible: true };
  }

  #inspectCompatibilityBatch(
    afterSequence: number,
    limit: number,
    journalHead: number,
    onDecoded?: (event: EventEnvelope) => void,
  ):
    | { readonly kind: "incompatible"; readonly compatibility: JournalCompatibility }
    | { readonly kind: "next"; readonly afterSequence: number }
    | { readonly kind: "end" } {
    let through = afterSequence;
    try {
      // Bound the scan to its original head even if a yielding reader saw a
      // later append. Validate each row, then release its decoded payload.
      const rows = this.#replayRows.all(afterSequence, limit) as ReadonlyArray<JournalRow>;
      for (const row of rows) {
        if (row.global_sequence > journalHead) break;
        const event = this.#decodeRow(row);
        through = event.globalSequence;
        onDecoded?.(event);
      }
    } catch (error) {
      if (error instanceof ReplayEventInvalid) {
        return {
          kind: "incompatible",
          compatibility: {
            compatible: false,
            issue: {
              eventId: error.eventId,
              globalSequence: error.globalSequence,
              eventName: error.eventName,
              eventVersion: error.eventVersion,
              reason: error.reason,
            },
          },
        };
      }
      throw error;
    }
    return through === afterSequence ? { kind: "end" } : { kind: "next", afterSequence: through };
  }

  #decodeRow(row: JournalRow): EventEnvelope {
    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(row.payload_json);
    } catch {
      throw replayEventInvalid(row, "malformed-json");
    }

    let payload: unknown;
    try {
      payload = this.#registry.decodePersisted(row.event_name, row.event_version, parsedPayload);
    } catch (error) {
      if (error instanceof UnknownEventName) {
        throw replayEventInvalid(row, "unknown-event-name");
      }
      if (error instanceof UnsupportedEventVersion) {
        throw replayEventInvalid(row, "unsupported-event-version");
      }
      throw replayEventInvalid(row, "event-payload-invalid");
    }

    if (
      !acceptsThreadStream(
        row.event_name,
        row.stream,
        row.aggregate_id,
        row.aggregate_version,
        payload,
      )
    ) {
      throw replayEventInvalid(row, "event-envelope-invalid");
    }
    try {
      return decodeEventEnvelope({
        eventId: row.event_id,
        globalSequence: row.global_sequence,
        aggregateType: row.stream,
        aggregateId: row.aggregate_id,
        aggregateVersion: row.aggregate_version,
        eventName: row.event_name,
        eventVersion: row.event_version,
        hostId: row.host_id,
        correlationId: row.correlation_id,
        ...(row.causation_id === null ? {} : { causationId: row.causation_id }),
        actor: journalActorInput(row),
        occurredAt: row.occurred_at,
        payload,
      });
    } catch {
      throw replayEventInvalid(row, "event-envelope-invalid");
    }
  }
}

function serializeActorJson(actor: EventEnvelope["actor"]): string {
  return JSON.stringify(actor);
}

// The envelope decoder already validates the actor, including the legacy column pair.
function journalActorInput(row: JournalRow): unknown {
  if (row.actor_json !== null && row.actor_json !== undefined && row.actor_json.length > 0) {
    return JSON.parse(row.actor_json);
  }
  // Pre-migration rows only stored kind + actorId (system / local-user).
  return { kind: row.actor_kind, actorId: row.actor_id };
}

function bindLocalHostAuthority(input: unknown): unknown {
  if (typeof input !== "object" || input === null || !("events" in input)) return input;
  const events = (input as { readonly events?: unknown }).events;
  if (!Array.isArray(events)) return input;
  return {
    ...input,
    events: events.map((event) =>
      typeof event === "object" && event !== null ? { hostId: LOCAL_HOST_ID, ...event } : event,
    ),
  };
}

function replayEventInvalid(
  row: JournalRow,
  reason: ConstructorParameters<typeof ReplayEventInvalid>[0]["reason"],
): ReplayEventInvalid {
  return new ReplayEventInvalid({
    eventId: row.event_id,
    globalSequence: row.global_sequence,
    eventName: row.event_name,
    eventVersion: row.event_version,
    reason,
  });
}

function serializeJsonPayload(payload: unknown, eventName: string, eventVersion: number): string {
  try {
    if (!isJsonValue(payload)) throw new Error("not JSON");
    const encoded = JSON.stringify(payload);
    if (encoded === undefined) throw new Error("not JSON");
    return encoded;
  } catch {
    throw new EventPayloadInvalid({ eventName, eventVersion });
  }
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;

  ancestors.add(value);
  const valid = Array.isArray(value)
    ? value.every((entry, index) => index in value && isJsonValue(entry, ancestors))
    : (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null) &&
      Object.values(value).every((entry) => isJsonValue(entry, ancestors));
  ancestors.delete(value);
  return valid;
}

function findDuplicate(values: ReadonlyArray<string>): string | undefined {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return undefined;
}

/** Dotted payload keys a narrowed replay may read, so a caller cannot write its own JSON path. */
const PAYLOAD_PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** An optional exclusive sequence bound: absent, or a positive safe integer. */
function validBound(sequence: number | undefined): boolean {
  return sequence === undefined || (Number.isSafeInteger(sequence) && sequence > 0);
}

function compatibilityBatchSize(batchSize: number): number {
  return Number.isSafeInteger(batchSize) && batchSize >= 1 && batchSize <= 1000 ? batchSize : 100;
}
