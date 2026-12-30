import {
  AggregateId,
  AggregateVersion,
  CANVAS_AGGREGATE_TYPE,
  CANVAS_CREATED,
  CANVAS_VERSION_APPENDED,
  decodeCanvasActionReceiptRecorded,
  decodeCanvasRefreshReceiptRecorded,
  decodeCanvasRefreshReceipt,
  CorrelationId,
  EventActor,
  EventId,
  decodeCanvasCreated,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionAppended,
  decodeContentIngestedPayload,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
  type CanvasActionReceipt,
  type CanvasCreated,
  type CanvasRefreshReceipt,
  type CanvasId,
  type CanvasVersion,
  type CanvasVersionAppended,
  type EventEnvelope,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  assertCanvasCreate,
  assertCanvasVersionAppend,
  CanvasPolicyRejected,
} from "@octant/domain";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import {
  CANVAS_OUTSIDE_CONTENT_AGGREGATE_TYPE,
  CANVAS_OUTSIDE_CONTENT_CARRIED,
  canvasOutsideContentWriters,
  importedPageWriter,
  markedTemplateWriter,
  movedCanvasWriter,
  isReplicaWriter,
  canvasVersionWriters,
  decodeCanvasOutsideContentCarried,
} from "./canvasOutsideContentMark";

export { CANVAS_AGGREGATE_TYPE, CANVAS_CREATED, CANVAS_VERSION_APPENDED };
export const MAX_CANVAS_REPLAY_LIMIT = 256;
export const CANVAS_REFRESH_RECEIPT_RECORDED = "canvas.refresh-receipt-recorded@1";
export const CANVAS_REFRESH_AGGREGATE_TYPE = "canvas-refresh";
export const CANVAS_ACTION_RECEIPT_RECORDED = "canvas.action-receipt-recorded@1";
export const CANVAS_ACTION_AGGREGATE_TYPE = "canvas-action";
const JOURNAL_REPLAY_BATCH_SIZE = 1_000;
const MAX_JOURNAL_SCAN_EVENTS = 100_000;

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

type JournalPort = Pick<Journal, "append" | "replayAggregate" | "replayAggregateType"> &
  Partial<Pick<Journal, "transaction">>;

export class CanvasEventStoreError extends Error {
  override readonly name = "CanvasEventStoreError";
  readonly category: "invalid" | "journal-mismatch" | "unreadable-mark";

  constructor(category: CanvasEventStoreError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface CanvasEventStoreOptions {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  /**
   * Whether a thread or managed child writing a version is marked with
   * outside content now. When it is, the version and the Canvas's own record
   * of that mark commit as one unit, so no moment exists at which the Canvas
   * holds the writer's text and carries no mark. Absent records nothing.
   */
  readonly writerMarked?: (writerId: string) => boolean;
}

export interface AppendCanvasCreateInput {
  readonly renderedText?: string;
  readonly visualTurnId?: string | null | undefined;
  readonly canvasId: CanvasId;
  readonly version: CanvasVersion;
  readonly occurredAt: UtcTimestamp;
  /**
   * The version holds a page a person imported from outside Octant. The
   * Canvas's record of that commits with the version, or neither does.
   */
  readonly importedPage?: true;
  /**
   * The Canvas was carried in with a moved thread and held outside content
   * where it came from. Its record of that commits with the version.
   */
  readonly movedWithOutsideContent?: true;
  /**
   * The Canvas was made from a template saved from a Canvas that carried
   * outside content. Its record of that commits with the version.
   */
  readonly fromMarkedTemplate?: true;
  /**
   * Who the journal names for the create, when not the store's own actor: a
   * device the host's own person paired, which acts as that person while the
   * version keeps the person as its author.
   */
  readonly actor?: typeof EventActor.Type;
}

export interface AppendCanvasVersionInput {
  readonly canvasId: CanvasId;
  readonly current: CanvasVersion;
  readonly next: CanvasVersion;
  readonly occurredAt: UtcTimestamp;
  readonly refreshReceipt?: CanvasRefreshReceipt;
  /** The appended version carries content imported from outside Octant (e.g., CSV/XLSX). */
  readonly importedPage?: true;
  /**
   * Who the journal names for the version append, when not the store's own
   * actor: a device the host's own person paired, which acts as that person
   * while the version keeps a valid CanvasActor as its author.
   */
  readonly actor?: typeof EventActor.Type;
}

export interface AppendCanvasRefreshReceiptInput {
  readonly receipt: CanvasRefreshReceipt;
  readonly occurredAt: UtcTimestamp;
}

export interface AppendCanvasActionReceiptInput {
  readonly receipt: CanvasActionReceipt;
  readonly occurredAt: UtcTimestamp;
}

export interface ReplayCanvasInput {
  readonly canvasId: CanvasId;
  readonly afterVersion: number;
  readonly limit: number;
}

export type CanvasReplay =
  | {
      readonly status: "ok";
      readonly events: ReadonlyArray<EventEnvelope>;
      readonly nextCursor: number;
    }
  | {
      readonly status: "snapshot-required";
      readonly reason:
        | "gap"
        | "identity-mismatch"
        | "invalid-frame"
        | "cursor-ahead"
        | "scan-limit";
    };

/**
 * Server-authoritative Canvas event store. Appends Canvas create/version
 * lifecycle events to the journal with optimistic concurrency on the Canvas
 * aggregate version (which equals the version sequence). Replay rebuilds
 * Canvas history for projection catch-up after reconnect/restart and reports
 * gaps or identity mismatch rather than silently repairing them.
 */
export class CanvasEventStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #writerMarked: ((writerId: string) => boolean) | undefined;

  constructor(options: CanvasEventStoreOptions) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#writerMarked = options.writerMarked;
    try {
      this.#actor = decodeActor(options.actor);
    } catch {
      throw new CanvasEventStoreError("invalid", "Artifact event actor is invalid.");
    }
  }

  appendCreate(input: AppendCanvasCreateInput): EventEnvelope {
    let canvasId: CanvasId;
    let aggregateId: typeof AggregateId.Type;
    let eventId: typeof EventId.Type;
    let correlationId: typeof CorrelationId.Type;
    let payload: CanvasCreated;
    let version: CanvasVersion;
    try {
      canvasId = decodeCanvasId(input.canvasId);
      version = assertCanvasCreate(canvasId, input.version);
      aggregateId = decodeAggregateId(canvasId);
      eventId = decodeEventId(this.#uuid());
      correlationId = decodeCorrelationId(this.#uuid());
      payload = decodeCanvasCreated({
        canvasId,
        version,
        ...(input.renderedText === undefined ? {} : { renderedText: input.renderedText }),
        ...(input.visualTurnId === undefined ? {} : { visualTurnId: input.visualTurnId }),
      });
    } catch (error) {
      throw new CanvasEventStoreError(
        "invalid",
        policyReason(error, "Artifact create append is invalid."),
      );
    }

    let committed;
    try {
      committed = this.#carryingOutsideContent(
        version,
        input.occurredAt,
        () =>
          this.#journal.append({
            aggregate: { aggregateType: CANVAS_AGGREGATE_TYPE, aggregateId },
            expectedVersion: 0,
            events: [
              {
                eventId,
                eventName: CANVAS_CREATED,
                eventVersion: 1,
                correlationId,
                actor: input.actor ?? this.#actor,
                occurredAt: input.occurredAt,
                payload,
              },
            ],
          }),
        [
          ...(input.importedPage === true ? [importedPageWriter(version.versionId)] : []),
          ...(input.movedWithOutsideContent === true ? [movedCanvasWriter(version.versionId)] : []),
          ...(input.fromMarkedTemplate === true ? [markedTemplateWriter(version.versionId)] : []),
        ],
      );
    } catch (error) {
      throw this.#wrapConcurrency(error);
    }

    return this.#assertCommitted(
      committed.events[0],
      aggregateId,
      version.sequence,
      CANVAS_CREATED,
      "Artifact create",
    );
  }

  appendVersion(input: AppendCanvasVersionInput): EventEnvelope {
    let canvasId: CanvasId;
    let aggregateId: typeof AggregateId.Type;
    let expectedVersion: typeof AggregateVersion.Type;
    let eventId: typeof EventId.Type;
    let correlationId: typeof CorrelationId.Type;
    let payload: CanvasVersionAppended;
    let next: CanvasVersion;
    try {
      canvasId = decodeCanvasId(input.canvasId);
      next = assertCanvasVersionAppend(canvasId, input.current, input.next);
      expectedVersion = decodeAggregateVersion(input.current.sequence);
      aggregateId = decodeAggregateId(canvasId);
      eventId = decodeEventId(this.#uuid());
      correlationId = decodeCorrelationId(this.#uuid());
      payload = decodeCanvasVersionAppended({
        canvasId,
        version: next,
        ...(input.refreshReceipt === undefined ? {} : { refreshReceipt: input.refreshReceipt }),
      });
      if (next.sequence !== expectedVersion + 1) {
        throw new Error("version sequence must be one greater than expected head");
      }
    } catch (error) {
      throw new CanvasEventStoreError(
        "invalid",
        policyReason(error, "Artifact version append is invalid."),
      );
    }

    let committed;
    try {
      committed = this.#carryingOutsideContent(
        next,
        input.occurredAt,
        () =>
          this.#journal.append({
            aggregate: { aggregateType: CANVAS_AGGREGATE_TYPE, aggregateId },
            expectedVersion,
            events: [
              {
                eventId,
                eventName: CANVAS_VERSION_APPENDED,
                eventVersion: 1,
                correlationId,
                actor: input.actor ?? this.#actor,
                occurredAt: input.occurredAt,
                payload,
              },
            ],
          }),
        input.importedPage === true ? [importedPageWriter(next.versionId)] : [],
      );
    } catch (error) {
      throw this.#wrapConcurrency(error);
    }

    return this.#assertCommitted(
      committed.events[0],
      aggregateId,
      next.sequence,
      CANVAS_VERSION_APPENDED,
      "Artifact version append",
    );
  }

  appendRefreshReceipt(input: AppendCanvasRefreshReceiptInput): EventEnvelope {
    const receipt = decodeCanvasRefreshReceiptRecorded({ receipt: input.receipt }).receipt;
    const aggregateId = decodeAggregateId(receipt.requestId);
    const eventId = decodeEventId(this.#uuid());
    const correlationId = decodeCorrelationId(this.#uuid());
    let committed;
    try {
      committed = this.#journal.append({
        aggregate: { aggregateType: CANVAS_REFRESH_AGGREGATE_TYPE, aggregateId },
        expectedVersion: 0,
        events: [
          {
            eventId,
            eventName: CANVAS_REFRESH_RECEIPT_RECORDED,
            eventVersion: 1,
            correlationId,
            actor: this.#actor,
            occurredAt: input.occurredAt,
            payload: { receipt },
          },
        ],
      });
    } catch (error) {
      throw this.#wrapConcurrency(error);
    }
    return this.#assertCommitted(
      committed.events[0],
      aggregateId,
      1,
      CANVAS_REFRESH_RECEIPT_RECORDED,
      "Artifact refresh receipt",
      CANVAS_REFRESH_AGGREGATE_TYPE,
    );
  }

  appendActionReceipt(input: AppendCanvasActionReceiptInput): EventEnvelope {
    const receipt = decodeCanvasActionReceiptRecorded({ receipt: input.receipt }).receipt;
    const aggregateId = decodeAggregateId(receipt.requestId);
    const eventId = decodeEventId(this.#uuid());
    const correlationId = decodeCorrelationId(this.#uuid());
    let committed;
    try {
      committed = this.#journal.append({
        aggregate: { aggregateType: CANVAS_ACTION_AGGREGATE_TYPE, aggregateId },
        expectedVersion: 0,
        events: [
          {
            eventId,
            eventName: CANVAS_ACTION_RECEIPT_RECORDED,
            eventVersion: 1,
            correlationId,
            actor: this.#actor,
            occurredAt: input.occurredAt,
            payload: { receipt },
          },
        ],
      });
    } catch (error) {
      throw this.#wrapConcurrency(error);
    }
    return this.#assertCommitted(
      committed.events[0],
      aggregateId,
      1,
      CANVAS_ACTION_RECEIPT_RECORDED,
      "Artifact action receipt",
      CANVAS_ACTION_AGGREGATE_TYPE,
    );
  }

  replayActionReceipts(): ReadonlyArray<CanvasActionReceipt> {
    const receipts: CanvasActionReceipt[] = [];
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_ACTION_AGGREGATE_TYPE,
    ])) {
      if (envelope.eventName !== CANVAS_ACTION_RECEIPT_RECORDED) continue;
      try {
        receipts.push(decodeCanvasActionReceiptRecorded(envelope.payload).receipt);
      } catch {
        // Ignore malformed cache entries; lifecycle state remains journaled.
      }
    }
    return receipts;
  }

  replayRefreshReceipts(): ReadonlyArray<CanvasRefreshReceipt> {
    const receipts: CanvasRefreshReceipt[] = [];
    // A refresh that made no new version records its own receipt; one that did
    // carries the receipt on the version.
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_REFRESH_AGGREGATE_TYPE,
      CANVAS_AGGREGATE_TYPE,
    ])) {
      try {
        if (envelope.eventName === CANVAS_REFRESH_RECEIPT_RECORDED) {
          receipts.push(decodeCanvasRefreshReceiptRecorded(envelope.payload).receipt);
        } else if (envelope.eventName === CANVAS_VERSION_APPENDED) {
          const payload = decodeCanvasVersionAppended(envelope.payload);
          if (payload.refreshReceipt !== undefined) {
            receipts.push(decodeCanvasRefreshReceipt(payload.refreshReceipt));
          }
        }
      } catch {
        // Ignore malformed cache entries; lifecycle state remains journaled.
      }
    }
    return receipts;
  }

  replayCanvas(input: ReplayCanvasInput): CanvasReplay {
    let canvasId: CanvasId;
    try {
      canvasId = decodeCanvasId(input.canvasId);
      if (
        !Number.isSafeInteger(input.afterVersion) ||
        input.afterVersion < 0 ||
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > MAX_CANVAS_REPLAY_LIMIT
      ) {
        throw new Error("invalid cursor");
      }
    } catch {
      throw new CanvasEventStoreError("invalid", "Artifact replay is invalid.");
    }

    const events: EventEnvelope[] = [];
    let expectedVersion = input.afterVersion + 1;
    let afterVersion = input.afterVersion;
    let scannedEvents = 0;
    let sawCreate = input.afterVersion > 0;

    while (events.length < input.limit) {
      const batchSize = Math.min(JOURNAL_REPLAY_BATCH_SIZE, input.limit - events.length);
      const batch = this.#journal.replayAggregate({
        aggregateType: CANVAS_AGGREGATE_TYPE,
        aggregateId: String(canvasId),
        afterVersion,
        limit: batchSize,
      });
      if (batch.length === 0) break;
      for (const envelope of batch) {
        scannedEvents += 1;
        if (scannedEvents > MAX_JOURNAL_SCAN_EVENTS) {
          return { status: "snapshot-required", reason: "scan-limit" };
        }
        afterVersion = envelope.aggregateVersion;
        if (envelope.eventName === CANVAS_CREATED) {
          if (envelope.aggregateVersion !== 1) {
            return { status: "snapshot-required", reason: "gap" };
          }
          if (!this.#decodePayloadSafe(envelope)) {
            return { status: "snapshot-required", reason: "invalid-frame" };
          }
          sawCreate = true;
          expectedVersion = 2;
          events.push(envelope);
          if (events.length >= input.limit) break;
          continue;
        }
        if (!sawCreate) {
          return { status: "snapshot-required", reason: "gap" };
        }
        if (envelope.aggregateVersion !== expectedVersion) {
          return { status: "snapshot-required", reason: "gap" };
        }
        if (!this.#decodePayloadSafe(envelope)) {
          return { status: "snapshot-required", reason: "invalid-frame" };
        }
        events.push(envelope);
        expectedVersion = envelope.aggregateVersion + 1;
        if (events.length >= input.limit) break;
      }
      if (batch.length < batchSize) break;
    }

    const lastEvent = events.at(-1);
    return {
      status: "ok",
      events,
      nextCursor: lastEvent === undefined ? input.afterVersion : lastEvent.aggregateVersion,
    };
  }

  #decodePayloadSafe(envelope: EventEnvelope): boolean {
    try {
      if (envelope.eventName === CANVAS_CREATED) {
        const payload = decodeCanvasCreated(envelope.payload);
        decodeCanvasVersion(payload.version);
        return true;
      }
      if (envelope.eventName === CANVAS_VERSION_APPENDED) {
        const payload = decodeCanvasVersionAppended(envelope.payload);
        decodeCanvasVersion(payload.version);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Records the synced author of each version this computer took from another
   * one before such versions carried their own author. Those versions name the
   * thread they landed in as their writer, so a person's Clear on that thread
   * would let it read the synced text unmarked. The thread's journaled
   * ingestion of the version (`replica-artifact:<canvas>:<version>`) survives
   * a Clear, so it identifies them. Idempotent: a version already named is
   * skipped, and a version the Canvas does not hold (or a purged Canvas) adds
   * nothing.
   */
  carryAdoptedVersionWriters(input: {
    readonly versionIdsOf: (canvasId: string) => ReadonlyArray<string> | undefined;
    readonly occurredAt: UtcTimestamp;
  }): void {
    const journal = this.#journal;
    if (!recordsMarks(journal)) return;
    let afterSequence = 0;
    while (true) {
      const page = journal.replayAggregateType({
        aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE,
        afterSequence,
        limit: 1_000,
        eventName: THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested,
        payloadPrefix: { path: "contentReference", prefix: "replica-artifact:" },
      });
      for (const event of page) {
        afterSequence = event.globalSequence;
        const reference = decodeContentIngestedPayload(event.payload).contentReference;
        const [, canvasId, versionId] = reference.split(":");
        if (canvasId === undefined || versionId === undefined) continue;
        if (input.versionIdsOf(canvasId)?.includes(versionId) !== true) continue;
        const recorded = canvasOutsideContentWriters(journal, canvasId);
        if (recorded.includes(versionId)) continue;
        const { occurredAt } = input;
        this.#recordWriters({ canvasId, versionId, recorded, writers: [versionId], occurredAt });
      }
      if (page.length < 1_000) return;
    }
  }

  /**
   * Records once that somebody who is no thread here wrote in a Canvas. It
   * comes before what they wrote is appended, so at no moment the Canvas holds
   * that and does not say so. Throws where it cannot be recorded.
   */
  carryOutsideWriter(input: {
    readonly canvasId: CanvasId;
    readonly versionId: string;
    readonly writerId: string;
    readonly occurredAt: UtcTimestamp;
  }): void {
    const journal = this.#journal;
    if (!recordsMarks(journal)) throw unreadableMark();
    const { canvasId, occurredAt, versionId, writerId } = input;
    const recorded = canvasOutsideContentWriters(journal, String(canvasId));
    if (recorded.includes(writerId)) return;
    this.#recordWriters({ canvasId, versionId, recorded, writers: [writerId], occurredAt });
  }

  #recordWriters({
    canvasId,
    occurredAt,
    recorded,
    versionId,
    writers,
  }: {
    readonly canvasId: string;
    readonly versionId: string;
    /** Those that it names already. */
    readonly recorded: ReadonlyArray<string>;
    readonly writers: ReadonlyArray<string>;
    readonly occurredAt: UtcTimestamp;
  }): void {
    this.#journal.append({
      aggregate: {
        aggregateType: CANVAS_OUTSIDE_CONTENT_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(canvasId),
      },
      expectedVersion: decodeAggregateVersion(recorded.length),
      events: writers.map((writerId) => ({
        eventId: decodeEventId(this.#uuid()),
        eventName: CANVAS_OUTSIDE_CONTENT_CARRIED,
        eventVersion: 1,
        correlationId: decodeCorrelationId(this.#uuid()),
        actor: this.#actor,
        occurredAt,
        payload: decodeCanvasOutsideContentCarried({ canvasId, versionId, writerId }),
      })),
    });
  }

  /**
   * Commits a version, and first, in the same journal unit, the Canvas's
   * record of each writer that is marked with outside content now and that the
   * Canvas does not already name. A mark that cannot be read or recorded
   * refuses the version rather than letting it land unmarked. `outside`
   * names writers recorded whatever their marks, such as an imported page.
   */
  #carryingOutsideContent<A>(
    version: CanvasVersion,
    occurredAt: UtcTimestamp,
    commit: () => A,
    outside: ReadonlyArray<string> = [],
  ): A {
    const writerMarked = this.#writerMarked;
    if (writerMarked === undefined && outside.length === 0) return commit();
    const journal = this.#journal;
    const canvasId = String(version.canvasId);
    let recorded: ReadonlyArray<string>;
    let marked: ReadonlyArray<string>;
    try {
      recorded = recordsMarks(journal) ? canvasOutsideContentWriters(journal, canvasId) : [];
      marked = [
        ...outside.filter((writerId) => !recorded.includes(writerId)),
        ...canvasVersionWriters(version).filter(
          (writerId) =>
            !recorded.includes(writerId) &&
            writerMarked !== undefined &&
            // A synced version has no thread of its own to be marked: it is as
            // marked as the thread it lands in, which took it as outside content.
            writerMarked(
              isReplicaWriter(version, writerId)
                ? String(version.definition.provenance.threadId)
                : writerId,
            ),
        ),
      ];
    } catch {
      throw unreadableMark();
    }
    if (marked.length === 0) return commit();
    if (!recordsMarks(journal)) throw unreadableMark();
    return journal.transaction(() => {
      const versionId = String(version.versionId);
      this.#recordWriters({ canvasId, versionId, recorded, writers: marked, occurredAt });
      return commit();
    });
  }

  #wrapConcurrency(error: unknown): CanvasEventStoreError {
    if (error instanceof ConcurrencyConflict) {
      return new CanvasEventStoreError(
        "invalid",
        "Artifact expected version does not match the current head.",
      );
    }
    if (error instanceof DuplicateEventIdentity) {
      return new CanvasEventStoreError("invalid", "Artifact event identity is already committed.");
    }
    throw error;
  }

  #assertCommitted(
    envelope: EventEnvelope | undefined,
    aggregateId: typeof AggregateId.Type,
    aggregateVersion: number,
    eventName: string,
    label: string,
    aggregateType = CANVAS_AGGREGATE_TYPE,
  ): EventEnvelope {
    if (
      envelope === undefined ||
      envelope.aggregateType !== aggregateType ||
      envelope.aggregateId !== aggregateId ||
      envelope.aggregateVersion !== aggregateVersion ||
      envelope.eventName !== eventName ||
      envelope.eventVersion !== 1
    ) {
      throw new CanvasEventStoreError(
        "journal-mismatch",
        `Committed ${label} event does not match its append.`,
      );
    }
    return envelope;
  }
}

/**
 * A policy refusal names what the author wrote wrong, such as a design frame
 * with a script; the author can only fix it if the reason reaches them. Any
 * other failure keeps the generic message.
 */
function policyReason(error: unknown, fallback: string): string {
  return error instanceof CanvasPolicyRejected ? error.message : fallback;
}

/** Whether this journal can read a Canvas's recorded writers and commit a mark with a version. */
function recordsMarks(
  journal: JournalPort,
): journal is JournalPort & Pick<Journal, "transaction" | "replayAggregate"> {
  return journal.transaction !== undefined && journal.replayAggregate !== undefined;
}

/** Why nothing was written, and what the person can do: the check can pass on a second try. */
export const UNREADABLE_MARK_MESSAGE =
  "The artifact could not be checked for outside content, so nothing was written. Try again.";

function unreadableMark(): CanvasEventStoreError {
  return new CanvasEventStoreError("unreadable-mark", UNREADABLE_MARK_MESSAGE);
}
