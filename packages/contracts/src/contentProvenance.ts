import { Schema } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateId, AggregateVersion, CorrelationId, UtcTimestamp } from "./events";
import { ThreadRoute } from "./threadRoute";

const opaqueLabel = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.makeFilter(
    (value) => !value.includes("/") && !value.includes("\\") && !value.includes("\0"),
    { message: "Content provenance labels must be opaque and path-free." },
  ),
);

const opaqueReference = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(512),
  Schema.makeFilter(
    (value) => !value.includes("/") && !value.includes("\\") && !value.includes("\0"),
  ),
);

/**
 * Provenance origin for journaled tool results and ingested content payloads.
 * See docs/security/security-architecture-threat-model.md § Untrusted-Content Policy.
 */
export const ContentOrigin = Schema.Literals([
  "tool-result",
  "external-content",
  "user",
  "provider-text",
]);
export type ContentOrigin = typeof ContentOrigin.Type;

const managedConnectorSource = Schema.Union([
  Schema.Literal("unverified-connector"),
  Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)),
]);

export const ContentProvenance = Schema.Struct({
  origin: ContentOrigin,
  sourceLabel: opaqueLabel,
  /** Host-attested catalog connection. Older MCP ingestions have no binding proof. */
  connectorSource: Schema.optional(
    Schema.Union([Schema.Literal("unmanaged-mcp"), managedConnectorSource]),
  ),
});
export type ContentProvenance = typeof ContentProvenance.Type;

/**
 * Journaled ingestion record: provenance + opaque content reference only.
 * Raw bodies and secrets never enter the journal payload. The versioned event
 * `thread.external-content-ingested@1` carries this payload on the
 * `thread-external-content` aggregate (aggregate id = thread id).
 */
export const MAX_CONTENT_SOURCE_LABEL_LENGTH = 128;
export const MAX_CONTENT_REFERENCE_LENGTH = 512;
export const MAX_CONTENT_INGESTED_PAYLOAD_BYTES = 2_048;
export const MAX_NAMED_INGESTED_SOURCES = 64;

export const THREAD_EXTERNAL_CONTENT_AGGREGATE = "thread-external-content";
export const THREAD_EXTERNAL_CONTENT_EVENT_NAMES = {
  ingested: "thread.external-content-ingested@1",
  cleared: "thread.external-content-cleared@1",
  connectorHistoryRetained: "thread.connector-history-retained@1",
} as const;

/** A copied transcript's connector bindings survive source changes and warning clears. */
export const ConnectorHistoryRetainedPayload = Schema.Struct({
  threadId: AggregateId,
  bindings: Schema.NonEmptyArray(managedConnectorSource),
});

export const ContentIngestedPayload = Schema.Struct({
  threadId: AggregateId,
  correlationId: CorrelationId,
  provenance: ContentProvenance,
  contentReference: opaqueReference,
});
export type ContentIngestedPayload = typeof ContentIngestedPayload.Type;

// The same brand as the shell's `WindowId`. It is spelled here because the
// shell contract reaches this module through the tool catalog, and importing
// it back would close that loop.
const clearingWindowId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("WindowId"),
);

const ingestionCount = PositiveInt;

/**
 * Journaled record that a person at a local window reviewed what a thread
 * read and took its mark away. `thread.external-content-cleared@1` carries it
 * on the same aggregate as the ingestions it clears; the envelope's actor and
 * time say who and when. It names what was cleared and never what was read.
 */
export const ContentClearedPayload = Schema.Struct({
  threadId: AggregateId,
  windowId: clearingWindowId,
  clearedSources: Schema.Array(opaqueLabel).check(Schema.isMaxLength(MAX_NAMED_INGESTED_SOURCES)),
  // Zero is allowed so a mark whose ingestion rows are gone can still be cleared.
  ingestionCount: NonNegativeInt,
});
export type ContentClearedPayload = typeof ContentClearedPayload.Type;

/**
 * What a person may answer once for a whole thread, below Full access:
 * starting helper agents after the thread read outside content, and an
 * agent's file transfers into the thread's desktop on this machine.
 */
export const ThreadStandingAnswerSubject = Schema.Literals(["delegation", "desktop-file-transfer"]);
export type ThreadStandingAnswerSubject = typeof ThreadStandingAnswerSubject.Type;

export const THREAD_STANDING_ANSWER_AGGREGATE = "thread-standing-answer";
export const THREAD_STANDING_ANSWER_RECORDED = "thread.standing-answer-recorded@1";

/**
 * Journaled record that a person allowed `subject` for the rest of a thread
 * (aggregate id = thread id); the envelope's actor and time say who and when.
 * `threadMarked` is whether the thread had read outside content when they
 * answered: an answer from before the mark does not cover the thread after
 * it, so the person is asked once more with the mark in front of them.
 */
export const ThreadStandingAnswerRecorded = Schema.Struct({
  threadId: AggregateId,
  subject: ThreadStandingAnswerSubject,
  threadMarked: Schema.Boolean,
});
export type ThreadStandingAnswerRecorded = typeof ThreadStandingAnswerRecorded.Type;
export const decodeThreadStandingAnswerRecorded = Schema.decodeUnknownSync(
  ThreadStandingAnswerRecorded,
  STRICT_DECODE_OPTIONS,
);

/**
 * Thread-lifetime taint projection over provenance events.
 * Once true, `externalContentIngested` does not clear on session/turn
 * boundaries; only a person's clear turns it false, until the next ingestion.
 */
export const ThreadExternalContentTaint = Schema.Struct({
  externalContentIngested: Schema.Boolean,
  ingestedSources: Schema.Array(opaqueLabel).check(Schema.isMaxLength(MAX_NAMED_INGESTED_SOURCES)),
});
export type ThreadExternalContentTaint = typeof ThreadExternalContentTaint.Type;

/** One source a thread took outside content from since it was last clear. */
export const ThreadExternalContentSource = Schema.Struct({
  sourceLabel: opaqueLabel,
  ingestionCount,
  // Absent for an ingestion projected before the host recorded its time.
  firstIngestedAt: Schema.optional(UtcTimestamp),
  lastIngestedAt: Schema.optional(UtcTimestamp),
});
export type ThreadExternalContentSource = typeof ThreadExternalContentSource.Type;

/**
 * What a person reviews before clearing: the sources, how often and when each
 * was read, and the aggregate version a clear must name. Never content.
 */
export const ThreadExternalContentState = Schema.Struct({
  threadId: AggregateId,
  externalContentIngested: Schema.Boolean,
  version: AggregateVersion,
  ingestionCount: NonNegativeInt,
  sources: Schema.Array(ThreadExternalContentSource).check(
    Schema.isMaxLength(MAX_NAMED_INGESTED_SOURCES),
  ),
});
export type ThreadExternalContentState = typeof ThreadExternalContentState.Type;

/** At most this many sources ride on one approval; `sourceCount` says how many there are. */
export const MAX_APPROVAL_OUTSIDE_CONTENT_SOURCES = 8;

/**
 * Why an approval on a marked thread asks for this one call: the sources that
 * marked the thread, most recently read first. The host reads them from the
 * journal-derived projection when it asks; no client supplies them. An empty
 * list means the thread is marked but no source is recorded, as when the mark
 * could not be read and the host failed closed.
 */
export const ApprovalOutsideContent = Schema.Struct({
  sources: Schema.Array(ThreadExternalContentSource).check(
    Schema.isMaxLength(MAX_APPROVAL_OUTSIDE_CONTENT_SOURCES),
  ),
  sourceCount: NonNegativeInt,
}).check(
  Schema.makeFilter((reason) => reason.sourceCount >= reason.sources.length, {
    message: "An approval's outside-content source count cannot be below its list.",
  }),
);
export type ApprovalOutsideContent = typeof ApprovalOutsideContent.Type;

const threadScope = { mode: ThreadRoute, threadId: AggregateId };

/**
 * The one request shape of the local-only external-content route. A clear
 * names the version the person was shown, so an ingestion they have not seen
 * refuses it. Nothing here adds or edits a mark.
 */
export const ThreadExternalContentRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read"), ...threadScope }),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    ...threadScope,
    expectedVersion: AggregateVersion,
  }),
]);
export type ThreadExternalContentRequest = typeof ThreadExternalContentRequest.Type;

export const ThreadExternalContentClearRefusal = Schema.Literals([
  "unauthorized",
  "thread-unavailable",
  "turn-active",
  "turn-unconfirmed",
  "stale",
]);
export type ThreadExternalContentClearRefusal = typeof ThreadExternalContentClearRefusal.Type;

/**
 * A decided outcome carries the state as it is now, so a surface can redraw.
 * A refusal for want of authority, or of a thread the window cannot reach,
 * carries none.
 */
export const ThreadExternalContentClearOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("cleared"),
    state: ThreadExternalContentState,
  }),
  Schema.Struct({
    kind: Schema.Literal("already-clear"),
    state: ThreadExternalContentState,
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: ThreadExternalContentClearRefusal,
    state: Schema.optional(ThreadExternalContentState),
  }),
]);
export type ThreadExternalContentClearOutcome = typeof ThreadExternalContentClearOutcome.Type;

export const decodeContentOrigin = Schema.decodeUnknownSync(ContentOrigin, STRICT_DECODE_OPTIONS);
export const decodeContentProvenance = Schema.decodeUnknownSync(
  ContentProvenance,
  STRICT_DECODE_OPTIONS,
);
export const decodeContentIngestedPayload = Schema.decodeUnknownSync(
  ContentIngestedPayload,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadExternalContentTaint = Schema.decodeUnknownSync(
  ThreadExternalContentTaint,
  STRICT_DECODE_OPTIONS,
);
export const decodeContentClearedPayload = Schema.decodeUnknownSync(
  ContentClearedPayload,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadExternalContentState = Schema.decodeUnknownSync(
  ThreadExternalContentState,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadExternalContentRequest = Schema.decodeUnknownSync(
  ThreadExternalContentRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadExternalContentClearOutcome = Schema.decodeUnknownSync(
  ThreadExternalContentClearOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeApprovalOutsideContent = Schema.decodeUnknownSync(
  ApprovalOutsideContent,
  STRICT_DECODE_OPTIONS,
);
