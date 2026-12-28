import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type FolderBoundRoute, THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import {
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
} from "@octant/contracts/content-provenance";
import {
  AggregateId,
  CorrelationId,
  EventId,
  EventName,
  decodeAggregateVersion,
  decodeThreadId,
  decodeUtcTimestamp,
  type ConversationBranchOrigin,
  type CheckoutForkOrigin,
  type ContextManifest,
  type ContextPlan,
  type EventActor,
  type WindowId,
  type FolderForkOrigin,
} from "@octant/contracts";
import { activeFolderlessTurns } from "@octant/domain";
import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { CODE_OPERATION_EVENT_RECORDED } from "../checkout/codeOperationEventStore";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { ConnectorAccessStore } from "./connectorAccessStore";
import type { ExtensionToolApprovalService } from "./extensionToolApprovalService";

export const CONNECTOR_HISTORY_HANDOFF_REFUSAL =
  "This provider has no permission to receive the conversation's connector data. Review sharing in the connector's settings or start a fresh conversation.";

type HistoryPoint =
  | { readonly mode: typeof THREAD_ROUTE.text; readonly id: string; readonly sourceVersion: number }
  | {
      readonly mode: FolderBoundRoute;
      readonly id: string;
    };

interface HistoryScope {
  readonly through?: HistoryPoint;
  readonly before?: number;
  readonly captured?: ConnectorHistorySnapshot;
  /** This turn's own merge-back receipts are checked as inputs to the same send. */
  readonly excludeCodeOperationId?: string;
}

interface HistorySlice extends HistoryScope {
  readonly threadId: string;
}

interface HistoryAncestor extends HistorySlice {
  readonly through: HistoryPoint;
  readonly copiedTurnCount?: number;
}

export interface ConnectorHistoryHandoffSource extends HistorySlice {
  readonly previousProviderInstanceId: string | undefined;
}

export type ConnectorHistoryAccess = (
  threadId: string,
  providerInstanceId: string,
  scope?: HistoryScope,
) => boolean;

export interface ConnectorHistoryHandoffTarget {
  readonly threadId: string;
  readonly projectId: string | undefined;
  readonly providerInstanceId: string;
  readonly windowId: WindowId | undefined;
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
  readonly mentioned?: ReadonlyArray<ConnectorHistoryHandoffSource>;
}

type InteractiveConnectorHistoryHandoff = Omit<
  ConnectorHistoryHandoffTarget,
  "windowId" | "mentioned"
> & {
  readonly windowId: WindowId;
  readonly sources: ReadonlyArray<HistorySlice>;
};

export type RequestConnectorHistoryHandoff = (
  transfer: InteractiveConnectorHistoryHandoff,
) => Promise<(() => boolean) | undefined>;

export interface ConnectorHistoryPolicy {
  readonly allows: ConnectorHistoryAccess;
  readonly request?: RequestConnectorHistoryHandoff;
  readonly before?: () => number;
  readonly capture?: (threadId: string) => ConnectorHistorySnapshot;
  readonly retain?: (
    threadId: string,
    sources: ReadonlyArray<ConnectorHistoryHandoffSource>,
  ) => boolean;
}

interface ConnectorHistoryThreadReaders {
  readonly [THREAD_ROUTE.text]: (
    id: ReturnType<typeof decodeThreadId>,
  ) => { readonly branchedFrom?: ConversationBranchOrigin | undefined } | undefined;
  readonly [THREAD_ROUTE.checkout]: (
    id: ReturnType<typeof decodeThreadId>,
  ) => { readonly forkedFrom?: CheckoutForkOrigin | undefined } | undefined;
  readonly [THREAD_ROUTE.folder]: (
    id: ReturnType<typeof decodeThreadId>,
  ) => { readonly forkedFrom?: FolderForkOrigin | undefined } | undefined;
}

export function connectorHistoryAncestor(
  readers: ConnectorHistoryThreadReaders,
  threadId: string,
): HistoryAncestor | undefined {
  const branch = readers[THREAD_ROUTE.text](decodeThreadId(threadId))?.branchedFrom;
  if (branch !== undefined)
    return {
      threadId: branch.threadId,
      through: { mode: THREAD_ROUTE.text, id: branch.turnId, sourceVersion: branch.sourceVersion },
      copiedTurnCount: branch.carriedTurnCount,
    };
  const checkoutFork = readers[THREAD_ROUTE.checkout](decodeThreadId(threadId))?.forkedFrom;
  if (checkoutFork !== undefined)
    return {
      threadId: checkoutFork.threadId,
      through: { mode: THREAD_ROUTE.checkout, id: checkoutFork.throughOperationId },
    };
  const folderFork = readers[THREAD_ROUTE.folder](decodeThreadId(threadId))?.forkedFrom;
  if (folderFork !== undefined)
    return {
      threadId: folderFork.threadId,
      through: { mode: THREAD_ROUTE.folder, id: folderFork.throughRequestId },
    };
  return undefined;
}

/** Keep the same authorization guard through planning, native-session copy and send. */
export async function prepareConnectorHistoryHandoff(
  policy: ConnectorHistoryPolicy | undefined,
  target: ConnectorHistoryHandoffTarget,
  sources: ReadonlyArray<ConnectorHistoryHandoffSource>,
): Promise<(() => boolean) | undefined> {
  const { mentioned = [], ...admission } = target;
  // These new inputs are checked explicitly. Their receipt must not count as
  // earlier history when the same admission guard runs again before launch.
  const before = mentioned.length === 0 ? undefined : policy?.before?.();
  const transferred = [...sources, ...mentioned]
    .filter(
      ({ previousProviderInstanceId }) => previousProviderInstanceId !== target.providerInstanceId,
    )
    .map((source) =>
      before === undefined || source.threadId !== target.threadId
        ? source
        : { ...source, before: Math.min(before, source.before ?? before) },
    );
  const current = () =>
    transferred.every(
      (source) => policy?.allows(source.threadId, target.providerInstanceId, source) !== false,
    );
  if (current()) return current;
  if (target.windowId === undefined || policy?.request === undefined) return undefined;
  return policy.request({ ...admission, windowId: target.windowId, sources: transferred });
}

export const CONNECTOR_MENTION_RETENTION_REFUSAL =
  "Could not record the connector history from the mentioned threads. Nothing was sent.";

/** Preserve only transcripts the provider receives, including truncated entries. */
export function retainMentionedConnectorHistory(
  policy: ConnectorHistoryPolicy | undefined,
  threadId: string,
  sources: ReadonlyArray<ConnectorHistoryHandoffSource>,
  context?: { readonly manifest: ContextManifest; readonly plan?: ContextPlan },
): boolean {
  if (policy === undefined || sources.length === 0) return true;
  const plannedStates =
    context?.plan === undefined
      ? undefined
      : new Map(context.plan.entries.map((entry) => [entry.entryId, entry.state]));
  const carried =
    context === undefined
      ? sources
      : sources.filter((source) =>
          context.manifest.entries.some((entry) => {
            if (entry.source.referenceId !== `thread-mention:${source.threadId}`) return false;
            const state = plannedStates === undefined ? entry.state : plannedStates.get(entry.id);
            return (
              state !== undefined &&
              state !== "omitted" &&
              state !== "reserved" &&
              state !== "summarized"
            );
          }),
        );
  return carried.length === 0 || policy.retain?.(threadId, carried) === true;
}

interface ConnectorHistorySource {
  readonly binding: string;
  readonly lastSequence: number;
}

/** Bindings read with the transcript, independent of later source edits or purge. */
type ConnectorHistorySnapshot = ReadonlyArray<ConnectorHistorySource> | "unverified";

const END_OF_JOURNAL = Number.MAX_SAFE_INTEGER;

/** Clearing the injection-warning mark cannot erase information already copied into history. */
function readConnectorHistory(
  connection: SqliteConnection,
  threadId: string,
  before = END_OF_JOURNAL,
): ReadonlyArray<ConnectorHistorySource> | undefined {
  const rows = connection
    .prepare(
      `WITH history AS (
        SELECT event_name, global_sequence, payload_json FROM event_journal
        WHERE stream = ? AND aggregate_id = ? AND global_sequence < ?
      ), bindings AS (
        SELECT json_extract(payload_json, '$.provenance.connectorSource') AS source, global_sequence
        FROM history WHERE event_name = ?
          AND json_extract(payload_json, '$.provenance.sourceLabel') = 'mcp-tool'
        UNION ALL
        SELECT binding.value, global_sequence FROM history, json_each(payload_json, '$.bindings') AS binding
        WHERE event_name = ?
      )
      SELECT source, MAX(global_sequence) AS lastSequence FROM bindings GROUP BY source ORDER BY source`,
    )
    .all(
      THREAD_EXTERNAL_CONTENT_AGGREGATE,
      threadId,
      before,
      THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested,
      THREAD_EXTERNAL_CONTENT_EVENT_NAMES.connectorHistoryRetained,
    );
  const sources: ConnectorHistorySource[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null || !("source" in row)) return undefined;
    if (row.source === "unmanaged-mcp") continue;
    if (
      typeof row.source !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(row.source) ||
      !("lastSequence" in row) ||
      typeof row.lastSequence !== "number"
    )
      return undefined;
    sources.push({ binding: row.source, lastSequence: row.lastSequence });
  }
  return sources;
}

function journalSequence(row: unknown): number | undefined {
  return typeof row === "object" &&
    row !== null &&
    "sequence" in row &&
    typeof row.sequence === "number"
    ? row.sequence
    : undefined;
}

/** A copied conversation ends at a turn, while connector results have their own aggregate. */
function historyEnd(connection: SqliteConnection, slice: HistorySlice): number | undefined {
  const before = slice.before ?? END_OF_JOURNAL;
  const point = slice.through;
  if (point === undefined) return before;
  let row: unknown;
  switch (point.mode) {
    case THREAD_ROUTE.text:
      row = connection
        .prepare(`
        SELECT MAX(global_sequence) AS sequence FROM event_journal
        WHERE stream = 'thread.text' AND aggregate_id = ?
          AND global_sequence < ? AND aggregate_version <= ?
          AND ((event_name = 'thread.text.turn-created@1' AND json_extract(payload_json, '$.turn.id') = ?)
            OR (event_name = 'thread.text.attempt-updated@1' AND json_extract(payload_json, '$.attempt.turnId') = ?))
      `)
        .get(slice.threadId, before, point.sourceVersion, point.id, point.id);
      break;
    case THREAD_ROUTE.folder:
      row = connection
        .prepare(`
        SELECT MAX(global_sequence) AS sequence FROM event_journal
        WHERE stream = 'work-turn' AND aggregate_id = ? AND global_sequence < ?
          AND event_name = 'thread.folder.turn-updated@1' AND json_extract(payload_json, '$.threadId') = ?
          AND json_extract(payload_json, '$.status') IN ('completed', 'cancelled', 'failed')
      `)
        .get(point.id, before, slice.threadId);
      break;
    case THREAD_ROUTE.checkout:
      row = connection
        .prepare(`
        SELECT MAX(global_sequence) AS sequence FROM event_journal
        WHERE stream = 'code-operation' AND aggregate_id = ? AND global_sequence < ?
          AND event_name = ? AND json_extract(payload_json, '$.threadId') = ?
          AND (
            (json_extract(payload_json, '$.event.kind') = 'operation-state'
              AND json_extract(payload_json, '$.event.state') IN ('completed', 'interrupted', 'failed'))
            OR (json_extract(payload_json, '$.event.kind') = 'operation-result'
              AND json_extract(payload_json, '$.event.result.kind') = 'provider-turn-state'
              AND json_extract(payload_json, '$.event.result.state') IN ('completed', 'interrupted', 'failed'))
          )
      `)
        .get(point.id, before, CODE_OPERATION_EVENT_RECORDED, slice.threadId);
      break;
  }
  const sequence = journalSequence(row);
  return sequence === undefined ? undefined : sequence + 1;
}

function copiedFolderlessTurn(
  connection: SqliteConnection,
  threadId: string,
  sourceVersion: number,
  position: number,
): string | undefined {
  const rows = connection
    .prepare(`
    SELECT json_extract(payload_json, '$.turn.id') AS id,
      json_extract(payload_json, '$.turn.supersedes') AS supersedes,
      EXISTS (
        SELECT 1 FROM event_journal AS rewind, json_each(rewind.payload_json, '$.removedTurnIds') AS removed
        WHERE rewind.stream = 'thread.text' AND rewind.aggregate_id = turns.aggregate_id
          AND rewind.event_name = 'thread.transcript-rewound@1' AND rewind.aggregate_version <= ?
          AND removed.value = json_extract(turns.payload_json, '$.turn.id')
      ) AS rewound
    FROM event_journal AS turns
    WHERE stream = 'thread.text' AND aggregate_id = ? AND aggregate_version <= ?
      AND event_name = 'thread.text.turn-created@1'
    ORDER BY aggregate_version
  `)
    .all(sourceVersion, threadId, sourceVersion) as ReadonlyArray<{
    readonly id: string;
    readonly supersedes: string | null;
    readonly rewound: number;
  }>;
  return activeFolderlessTurns(
    rows.map((row) => ({
      id: row.id,
      ...(row.supersedes === null ? {} : { supersedes: row.supersedes }),
      ...(row.rewound === 0 ? {} : { rewound: true }),
    })),
  )[position - 1]?.id;
}

function inheritedPoint(
  connection: SqliteConnection,
  slice: HistorySlice,
  ancestor: HistoryAncestor,
): HistoryPoint | undefined {
  const inherited = ancestor.through;
  // A fork made from a copied turn can end earlier than its parent's own fork.
  if (slice.through?.mode === THREAD_ROUTE.folder && inherited.mode === THREAD_ROUTE.folder) {
    const copy = connection
      .prepare(`
      SELECT json_extract(payload_json, '$.carriedFrom.requestId') AS source
      FROM event_journal WHERE stream = 'work-turn' AND aggregate_id = ?
        AND event_name = 'thread.folder.turn-accepted@1' AND json_extract(payload_json, '$.threadId') = ?
        AND json_extract(payload_json, '$.carriedFrom.threadId') = ?
    `)
      .get(slice.through.id, slice.threadId, ancestor.threadId);
    if (
      typeof copy === "object" &&
      copy !== null &&
      "source" in copy &&
      typeof copy.source === "string"
    )
      return { mode: THREAD_ROUTE.folder, id: copy.source };
  }
  if (
    slice.through?.mode === THREAD_ROUTE.text &&
    inherited.mode === THREAD_ROUTE.text &&
    ancestor.copiedTurnCount !== undefined
  ) {
    // The branch journals its copied prefix first, in the source's visible order.
    const copy = connection
      .prepare(`
      SELECT aggregate_version - 1 AS sequence FROM event_journal
      WHERE stream = 'thread.text' AND aggregate_id = ? AND event_name = 'thread.text.turn-created@1'
        AND aggregate_version BETWEEN 2 AND ? AND json_extract(payload_json, '$.turn.id') = ?
    `)
      .get(slice.threadId, ancestor.copiedTurnCount + 1, slice.through.id);
    const position = journalSequence(copy);
    if (position !== undefined && position < ancestor.copiedTurnCount) {
      const id = copiedFolderlessTurn(
        connection,
        ancestor.threadId,
        inherited.sourceVersion,
        position,
      );
      return id === undefined ? undefined : { ...inherited, id };
    }
  }
  return inherited;
}

function deliveredMerges(
  connection: SqliteConnection,
  slice: HistorySlice,
  before: number,
): ReadonlyArray<HistorySlice> | undefined {
  const rows = connection
    .prepare(`
    SELECT global_sequence AS sequence, json_extract(payload_json, '$.event.forkThreadId') AS source,
      json_extract(payload_json, '$.event.throughOperationId') AS turn
    FROM event_journal WHERE stream = 'code-operation' AND event_name = ?
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = 'fork-context-delivered'
      AND global_sequence < ? AND aggregate_id <> ?
    ORDER BY global_sequence
  `)
    .all(CODE_OPERATION_EVENT_RECORDED, slice.threadId, before, slice.excludeCodeOperationId ?? "");
  const merges: HistorySlice[] = [];
  for (const row of rows) {
    const sequence = journalSequence(row);
    if (
      sequence === undefined ||
      typeof row !== "object" ||
      row === null ||
      !("source" in row) ||
      typeof row.source !== "string" ||
      !("turn" in row) ||
      typeof row.turn !== "string"
    )
      return undefined;
    merges.push({
      threadId: row.source,
      through: { mode: THREAD_ROUTE.checkout, id: row.turn },
      before: sequence,
    });
  }
  return merges;
}

/** Read the first journaled use of each source snapshot, including recovered attempts. */
function deliveredSideChatSources(
  connection: SqliteConnection,
  threadId: string,
  before: number,
): ReadonlyArray<HistorySlice> | undefined {
  const rows = connection
    .prepare(`
      WITH receipts AS (
        SELECT global_sequence AS sequence, json_extract(attempt.value, '$.sideChatSourceReceipt') AS receipt
        FROM event_journal, json_each(payload_json, '$.turn.attempts') AS attempt
        WHERE stream = 'thread.text' AND aggregate_id = ? AND global_sequence < ?
          AND event_name = 'thread.text.turn-created@1'
        UNION ALL
        SELECT global_sequence, json_extract(payload_json, '$.attempt.sideChatSourceReceipt')
        FROM event_journal WHERE stream = 'thread.text' AND aggregate_id = ?
          AND global_sequence < ? AND event_name = 'thread.text.attempt-updated@1'
      ), snapshots AS (
        SELECT json_extract(receipt, '$.sourceThreadId') AS source,
          json_extract(receipt, '$.sourceMode') AS mode, MIN(sequence) AS sequence
        FROM receipts WHERE receipt IS NOT NULL
        GROUP BY source, mode, json_extract(receipt, '$.contextDigest')
      ), sources AS (
        SELECT source, mode, MAX(sequence) AS sequence FROM snapshots GROUP BY source, mode
      )
      SELECT source, sequence, EXISTS (
        SELECT 1 FROM event_journal
        WHERE stream = CASE sources.mode WHEN ? THEN ? WHEN ? THEN ? WHEN ? THEN ? END
          AND aggregate_id = sources.source
          AND aggregate_version = 1 AND global_sequence < sources.sequence
      ) AS readable FROM sources ORDER BY source, mode
    `)
    .all(
      threadId,
      before,
      threadId,
      before,
      ...THREAD_ROUTES.flatMap((route) => [route, THREAD_STREAM_BY_ROUTE[route]]),
    );
  const sources: HistorySlice[] = [];
  for (const row of rows) {
    const sequence = journalSequence(row);
    if (
      sequence === undefined ||
      typeof row !== "object" ||
      row === null ||
      !("source" in row) ||
      typeof row.source !== "string" ||
      !("readable" in row) ||
      row.readable !== 1
    )
      return undefined;
    // Attempt updates and an "unchanged" notice repeat the same receipt.
    // Later connector use belongs to a newer snapshot, if one is carried.
    sources.push({ threadId: row.source, before: sequence });
  }
  return sources;
}

export function connectorHistoryAdmitsProvider(
  connection: SqliteConnection,
  threadId: string,
  providerInstanceId: string,
  admits: (binding: string, destination: string) => boolean,
): boolean {
  return (
    readConnectorHistory(connection, threadId)?.every((source) =>
      admits(source.binding, providerInstanceId),
    ) === true
  );
}

export function createConnectorHistoryPolicy(options: {
  readonly connection: SqliteConnection;
  readonly journal?: Pick<Journal, "append" | "headSequence">;
  readonly actor?: EventActor;
  readonly readAncestor: (threadId: string) => HistoryAncestor | undefined;
  readonly readDestination: (
    providerInstanceId: string,
  ) => { readonly label: string; readonly revision: string } | undefined;
  readonly access: Pick<ConnectorAccessStore, "providerModeForHistory" | "historyPolicyRevision">;
  readonly approvals: Pick<ExtensionToolApprovalService, "requestConnectorHistory">;
}): ConnectorHistoryPolicy {
  const collect = (roots: ReadonlyArray<HistorySlice>) => {
    const seen = new Map<string, number>();
    const history: Array<readonly [string, ReadonlyArray<ConnectorHistorySource>]> = [];
    const pending = [...roots];
    for (let slice = pending.pop(); slice !== undefined; slice = pending.pop()) {
      const { threadId } = slice;
      if (slice.captured !== undefined) {
        if (slice.captured === "unverified") return undefined;
        history.push([threadId, slice.captured]);
        continue;
      }
      const before = historyEnd(options.connection, slice);
      if (before === undefined) return undefined;
      // A merge back can lead to a fork that inherited older turns from this
      // thread. Both edges go back in the journal, so an already covered prefix is enough.
      const key = JSON.stringify([threadId, slice.excludeCodeOperationId]);
      if ((seen.get(key) ?? 0) >= before) continue;
      seen.set(key, before);
      const sources = readConnectorHistory(options.connection, threadId, before);
      const merges = deliveredMerges(options.connection, slice, before);
      const sideChats = deliveredSideChatSources(options.connection, threadId, before);
      if (sources === undefined || merges === undefined || sideChats === undefined)
        return undefined;
      history.push([threadId, sources]);
      for (const merge of merges) pending.push(merge);
      for (const snapshot of sideChats) pending.push(snapshot);
      const ancestor = options.readAncestor(threadId);
      if (ancestor === undefined) continue;
      const through = inheritedPoint(options.connection, slice, ancestor);
      if (through === undefined) return undefined;
      const created = journalSequence(
        options.connection
          .prepare(`
        SELECT MIN(global_sequence) AS sequence FROM event_journal
        WHERE stream = ? AND aggregate_id = ? AND event_name = ?
      `)
          .get(THREAD_STREAM_BY_ROUTE[through.mode], threadId, "thread.created@1"),
      );
      pending.push({
        threadId: ancestor.threadId,
        through,
        before: Math.min(before - 1, created ?? before),
      });
    }
    return history;
  };
  const read = (roots: ReadonlyArray<HistorySlice>, destination: string) => {
    const history = collect(roots);
    if (history === undefined) return undefined;
    let asks = false;
    for (const [, sources] of history) {
      for (const { binding } of sources) {
        const mode = options.access.providerModeForHistory(binding, destination);
        if (mode === "off") return undefined;
        if (mode === "ask") asks = true;
      }
    }
    return { history, asks };
  };
  const journal = options.journal;
  return {
    ...(journal === undefined ? {} : { before: () => journal.headSequence() + 1 }),
    capture: (threadId) =>
      collect([{ threadId }])?.flatMap(([, sources]) => sources) ?? "unverified",
    retain: (threadId, sources) => {
      const history = collect(sources);
      const bindings =
        history === undefined
          ? ["unverified-connector"]
          : [
              ...new Set(history.flatMap(([, retained]) => retained.map(({ binding }) => binding))),
            ].sort();
      if (bindings.length === 0) return true;
      if (journal === undefined || options.actor === undefined) return false;
      try {
        const aggregateId = Schema.decodeUnknownSync(AggregateId)(threadId);
        journal.append({
          aggregate: { aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE, aggregateId },
          expectedVersion: decodeAggregateVersion(
            readAggregateVersion(
              options.connection,
              THREAD_EXTERNAL_CONTENT_AGGREGATE,
              aggregateId,
            ),
          ),
          events: [
            {
              eventName: Schema.decodeUnknownSync(EventName)(
                THREAD_EXTERNAL_CONTENT_EVENT_NAMES.connectorHistoryRetained,
              ),
              eventId: Schema.decodeUnknownSync(EventId)(randomUUID()),
              correlationId: Schema.decodeUnknownSync(CorrelationId)(randomUUID()),
              eventVersion: 1,
              actor: options.actor,
              occurredAt: decodeUtcTimestamp(new Date().toISOString()),
              payload: { threadId: aggregateId, bindings },
            },
          ],
        });
        return true;
      } catch {
        return false;
      }
    },
    allows: (threadId, providerInstanceId, scope) =>
      read([{ ...scope, threadId }], providerInstanceId)?.asks === false,
    request: async (transfer) => {
      const { providerInstanceId, sources } = transfer;
      const snapshot = () => {
        if (transfer.current?.() === false) return undefined;
        const destination = options.readDestination(providerInstanceId);
        const contents = read(sources, providerInstanceId);
        if (destination === undefined || contents === undefined) return undefined;
        return {
          ...destination,
          asks: contents.asks,
          version: JSON.stringify([
            destination.revision,
            options.access.historyPolicyRevision(),
            contents.history,
          ]),
        };
      };
      const initial = snapshot();
      if (initial === undefined || transfer.signal?.aborted === true) return undefined;
      if (!initial.asks) return () => snapshot()?.asks === false;
      // The answer allows only the history shown for this attempted transfer.
      // A newer result from the same connector also changes its disclosure.
      const current = () => snapshot()?.version === initial.version;
      const approved = await options.approvals.requestConnectorHistory({
        windowId: transfer.windowId,
        threadId: transfer.threadId,
        projectId: transfer.projectId,
        providerLabel: initial.label,
        current,
        ...(transfer.signal === undefined ? {} : { signal: transfer.signal }),
      });
      return approved && current() ? current : undefined;
    },
  };
}
