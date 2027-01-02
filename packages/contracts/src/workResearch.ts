import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ProjectId } from "./projects";
import { AggregateVersion, EventActor, UtcTimestamp } from "./events";
import { PreviewSourceVersion } from "./previews";
import { WorkArtifactRef } from "./workArtifacts";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * Research briefs a folder Project saved. Nothing records research any more;
 * these schemas stay so that journaled briefs replay and stay readable.
 */

/**
 * Branded identity for a bounded Work research brief. One brief owns one
 * folder Project, a bounded source set, captured evidence, generated claims,
 * and a target deliverable. Stable across revisions; the brief `version`
 * distinguishes content generations and backs optimistic concurrency.
 */
export const WorkResearchBriefId = brandedUuid("WorkResearchBriefId");
export type WorkResearchBriefId = typeof WorkResearchBriefId.Type;

/**
 * Branded identity for one explicitly authorized research source. Stable
 * across re-retrievals; the source's `PreviewSourceVersion` distinguishes
 * content generations so stale detection works uniformly with the preview
 * contracts.
 */
export const WorkSourceId = brandedUuid("WorkSourceId");
export type WorkSourceId = typeof WorkSourceId.Type;

/**
 * Branded identity for a finalized source-backed research report. The report
 * carries evidence, claims, and a produced artifact version ref that feeds the
 * existing preview surface without a parallel path.
 */
export const WorkResearchReportId = brandedUuid("WorkResearchReportId");
export type WorkResearchReportId = typeof WorkResearchReportId.Type;

/**
 * Correlation id for a single research command/result pair. The renderer mints
 * this id; the server echoes it on the result so reconnect/replay can
 * reconcile in-flight commands without ambiguity.
 */
export const WorkResearchRequestId = brandedUuid("WorkResearchRequestId");
export type WorkResearchRequestId = typeof WorkResearchRequestId.Type;

/**
 * Explicitly authorized research source kinds. `web` is a browser/web URL;
 * `file` is a file inside the bound Work root; `user-reference` is a
 * user-provided reference the host resolves read-only; `mail-export` is a
 * separately configured read-only mail export. No silent browsing, mailbox
 * access, or connector installation is implied by any kind.
 */
export const WorkSourceKind = Schema.Literals(["web", "file", "user-reference", "mail-export"]);
export type WorkSourceKind = typeof WorkSourceKind.Type;

/**
 * Opaque, server-resolved reference to a research source. The renderer and
 * remote clients never receive a host filesystem path or raw URL authority;
 * the authoritative host maps this token to a Project-confined or explicitly
 * authorized external source during resolution. The token rejects path
 * separators and `file:` URLs so a server bug cannot deliver a
 * renderer-facing path through this field. Mirrors `WorkArtifactRef` so a
 * research source feeds the existing preview/citation surfaces without a
 * parallel path.
 */
export const WorkSourceRef = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => !/[\\/]/.test(value) && !value.startsWith("file:")),
  ),
  Schema.brand("WorkSourceRef"),
);
export type WorkSourceRef = typeof WorkSourceRef.Type;

/**
 * Display name shown to the user for a source. Constrained to a basename (no
 * path separators) so a directory path can never reach the renderer through
 * it. Mirrors `WorkArtifactDisplayName`.
 */
const WorkSourceDisplayName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter((value) => !/[\\/]/.test(value)),
);

/**
 * Source accessibility state. `fresh` means the source's current observation
 * matches its known `PreviewSourceVersion`; `stale` means the source changed
 * since capture; `unavailable` means the source could not be re-observed;
 * `revoked` means the user or host revoked the source's authority. Stale,
 * unavailable, and revoked sources cannot back new claims; revoked sources
 * fail closed without metadata leakage beyond the opaque id.
 */
export const WorkSourceAvailability = Schema.Literals(["fresh", "stale", "unavailable", "revoked"]);
export type WorkSourceAvailability = typeof WorkSourceAvailability.Type;

/**
 * Sanitized bounded excerpt of captured evidence. Rejects path separators and
 * common URL schemes so absolute paths, source snippets, credentials, or
 * authority tokens cannot leak through the excerpt. Mirrors
 * `WorkSafeDiagnostic` so the renderer reuses one sanitized-text
 * presentation across Work surfaces.
 */
const WorkResearchExcerpt = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(8_000),
  Schema.makeFilter((value) => !/[\\/]/.test(value) && !/^(file|https?):/i.test(value)),
);

/**
 * Stable per-source citation anchor linking claims to evidence. The anchor is
 * opaque to the renderer and bound to a single source id; a claim cites
 * evidence by listing anchors. The anchor rejects path separators and
 * `file:` URLs so it cannot carry a host path.
 */
export const WorkCitationAnchor = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => !/[\\/]/.test(value) && !value.startsWith("file:")),
  ),
  Schema.brand("WorkCitationAnchor"),
);
export type WorkCitationAnchor = typeof WorkCitationAnchor.Type;

/**
 * Normalized research source record. Carries the stable source id, the owning
 * brief and Project, the source kind, the opaque renderer-facing ref, a
 * basename display name, the retrieval time, a bounded excerpt, the citation
 * anchor, the `PreviewSourceVersion` binding the capture to exact bytes for
 * stale detection, and the current availability state. No host path, no
 * credential, no mailbox body, no authority token.
 */
export const WorkSourceRecord = Schema.Struct({
  sourceId: WorkSourceId,
  briefId: WorkResearchBriefId,
  projectId: ProjectId,
  kind: WorkSourceKind,
  sourceRef: WorkSourceRef,
  displayName: WorkSourceDisplayName,
  retrievedAt: UtcTimestamp,
  excerpt: WorkResearchExcerpt,
  citationAnchor: WorkCitationAnchor,
  sourceVersion: PreviewSourceVersion,
  availability: WorkSourceAvailability,
});
export type WorkSourceRecord = typeof WorkSourceRecord.Type;

/**
 * Bounded source policy for a research brief. `allowedKinds` restricts which
 * source kinds the brief accepts; `maxSources` caps the source set;
 * `excerptByteBudget` caps the total captured evidence bytes across all
 * sources. The server enforces these before recording any source.
 */
export const WorkResearchSourcePolicy = Schema.Struct({
  allowedKinds: Schema.Array(WorkSourceKind).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  maxSources: PositiveInt,
  excerptByteBudget: PositiveInt,
});
export type WorkResearchSourcePolicy = typeof WorkResearchSourcePolicy.Type;

/**
 * Sanitized free-text research question. Rejects path separators and
 * `file:`/`http(s):` schemes so an absolute host path or authority URL can
 * never leak through a question. Mirrors `WorkPromotionSummaryText`.
 */
const WorkResearchQuestion = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(2_000),
  Schema.makeFilter(
    (value) => !/[\\/]/.test(value) && !/(?:^|\s|[([{<])(file|https?):/i.test(value),
  ),
);

/**
 * Sanitized free-text research note. Same constraints as a question.
 */
const WorkResearchNote = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_000),
  Schema.makeFilter(
    (value) => !/[\\/]/.test(value) && !/(?:^|\s|[([{<])(file|https?):/i.test(value),
  ),
);

/**
 * Target deliverable kind for a research brief. The report is produced through
 * ordinary Work artifact/version workflows; the kind tells the renderer
 * which artifact format to offer.
 */
export const WorkResearchDeliverableKind = Schema.Literals([
  "report",
  "comparison-table",
  "spreadsheet",
  "presentation",
  "source-pack",
]);
export type WorkResearchDeliverableKind = typeof WorkResearchDeliverableKind.Type;

export const WorkResearchBriefStatus = Schema.Literals([
  "draft",
  "gathering",
  "analyzing",
  "finalized",
  "cancelled",
]);
export type WorkResearchBriefStatus = typeof WorkResearchBriefStatus.Type;

/**
 * Normalized bounded research brief. Carries the stable brief id, the owning
 * folder Project, the research questions, the source policy, notes, target
 * deliverables, the current status, and the monotonic `version` backing
 * optimistic concurrency. No host path, no credential, no authority token.
 */
export const WorkResearchBrief = Schema.Struct({
  briefId: WorkResearchBriefId,
  projectId: ProjectId,
  questions: Schema.Array(WorkResearchQuestion).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(16),
  ),
  sourcePolicy: WorkResearchSourcePolicy,
  notes: Schema.Array(WorkResearchNote).check(Schema.isMaxLength(64)),
  deliverables: Schema.Array(WorkResearchDeliverableKind).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  status: WorkResearchBriefStatus,
  createdBy: EventActor,
  createdAt: UtcTimestamp,
  version: AggregateVersion,
});
export type WorkResearchBrief = typeof WorkResearchBrief.Type;

/**
 * Captured evidence distinct from generated claims. One evidence entry binds
 * a bounded excerpt to its source id and citation anchor at a specific
 * retrieval time. The renderer presents evidence separately from conclusions
 * so unsupported claims are visible.
 */
export const WorkResearchEvidence = Schema.Struct({
  evidenceId: brandedUuid("WorkResearchEvidenceId"),
  briefId: WorkResearchBriefId,
  sourceId: WorkSourceId,
  citationAnchor: WorkCitationAnchor,
  excerpt: WorkResearchExcerpt,
  retrievedAt: UtcTimestamp,
});
export type WorkResearchEvidence = typeof WorkResearchEvidence.Type;

/**
 * Generated conclusion. `citationAnchors` link the claim to recorded evidence;
 * a claim with no resolvable anchors is flagged `unsupported` by the pure
 * provenance policy and shown honestly to the user. The claim text is
 * sanitized free text mirroring `WorkPromotionSummaryText`.
 */
const WorkResearchClaimText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(8_000),
  Schema.makeFilter(
    (value) => !/[\\/]/.test(value) && !/(?:^|\s|[([{<])(file|https?):/i.test(value),
  ),
);

export const WorkResearchClaim = Schema.Struct({
  claimId: brandedUuid("WorkResearchClaimId"),
  briefId: WorkResearchBriefId,
  text: WorkResearchClaimText,
  citationAnchors: Schema.Array(WorkCitationAnchor).check(Schema.isMaxLength(64)),
  unsupported: Schema.Boolean,
});
export type WorkResearchClaim = typeof WorkResearchClaim.Type;

/**
 * Finalized source-backed research report. Carries the stable report id, the
 * owning brief and Project, the recorded evidence, the generated claims, and
 * an opaque artifact ref feeding the existing preview surface through the
 * ordinary Work artifact/version workflow. No host path, no credential, no
 * authority token.
 */
export const WorkResearchReport = Schema.Struct({
  reportId: WorkResearchReportId,
  briefId: WorkResearchBriefId,
  projectId: ProjectId,
  evidence: Schema.Array(WorkResearchEvidence).check(Schema.isMaxLength(256)),
  claims: Schema.Array(WorkResearchClaim).check(Schema.isMaxLength(128)),
  producedArtifactRef: WorkArtifactRef,
  finalizedAt: UtcTimestamp,
});
export type WorkResearchReport = typeof WorkResearchReport.Type;

/**
 * Success-only research transition subset. The server journals only
 * successful transitions as versioned events; failure results never change
 * brief state and are not journaled. Projections rebuild brief state from this
 * success-only stream.
 */
export const WorkResearchSuccessTransition = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("brief-created"),
    brief: WorkResearchBrief,
  }).check(Schema.makeFilter((t) => t.brief.status === "draft", { jsonSchema: {} })),
  Schema.Struct({
    kind: Schema.Literal("source-added"),
    brief: WorkResearchBrief,
    source: WorkSourceRecord,
  }).check(
    Schema.makeFilter(
      (t) => t.source.briefId === t.brief.briefId && t.source.projectId === t.brief.projectId,
      { jsonSchema: {} },
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("source-revoked"),
    brief: WorkResearchBrief,
    sourceId: WorkSourceId,
  }),
  Schema.Struct({
    kind: Schema.Literal("evidence-recorded"),
    brief: WorkResearchBrief,
    evidence: WorkResearchEvidence,
  }).check(Schema.makeFilter((t) => t.evidence.briefId === t.brief.briefId, { jsonSchema: {} })),
  Schema.Struct({
    kind: Schema.Literal("claim-recorded"),
    brief: WorkResearchBrief,
    claim: WorkResearchClaim,
  }).check(Schema.makeFilter((t) => t.claim.briefId === t.brief.briefId, { jsonSchema: {} })),
  Schema.Struct({
    kind: Schema.Literal("report-finalized"),
    brief: WorkResearchBrief,
    report: WorkResearchReport,
  }).check(
    Schema.makeFilter(
      (t) => t.report.briefId === t.brief.briefId && t.report.projectId === t.brief.projectId,
      { jsonSchema: {} },
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("retrieval-cancelled"),
    brief: WorkResearchBrief,
    sourceId: WorkSourceId,
  }),
]);
export type WorkResearchSuccessTransition = typeof WorkResearchSuccessTransition.Type;

/**
 * Journalable Work research frame. The server appends one frame per
 * successful transition as a versioned `folder.research-recorded@1` event; the
 * aggregate is the brief and the aggregate version is the brief `version`,
 * backing optimistic concurrency on `expectedVersion`. Replay rebuilds the
 * frame stream for a brief idempotently so projections can reconstruct brief
 * state after reconnect or restart. The frame carries the request id
 * correlation, the owning Project, and the sanitized success transition (no
 * host path, no credential, no authority token). The frame's `projectId` must
 * match the transition's brief `projectId` so a cross-Project replay cannot
 * corrupt another Project's projection.
 */
export const WorkResearchFrame = Schema.Struct({
  requestId: WorkResearchRequestId,
  projectId: ProjectId,
  sequence: AggregateVersion,
  occurredAt: UtcTimestamp,
  transition: WorkResearchSuccessTransition,
}).check(
  Schema.makeFilter((frame) => frame.transition.brief.projectId === frame.projectId, {
    jsonSchema: {},
  }),
);
export type WorkResearchFrame = typeof WorkResearchFrame.Type;

export const WORK_RESEARCH_EVENT_NAMES = ["folder.research-recorded@1"] as const;
export type WorkResearchEventName = (typeof WORK_RESEARCH_EVENT_NAMES)[number];

export const decodeWorkResearchBriefId = Schema.decodeUnknownSync(
  WorkResearchBriefId,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkSourceId = Schema.decodeUnknownSync(WorkSourceId, STRICT_DECODE_OPTIONS);
export const decodeWorkResearchReportId = Schema.decodeUnknownSync(
  WorkResearchReportId,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchRequestId = Schema.decodeUnknownSync(
  WorkResearchRequestId,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkSourceRef = Schema.decodeUnknownSync(WorkSourceRef, STRICT_DECODE_OPTIONS);
export const decodeWorkCitationAnchor = Schema.decodeUnknownSync(
  WorkCitationAnchor,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchBrief = Schema.decodeUnknownSync(
  WorkResearchBrief,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkSourceRecord = Schema.decodeUnknownSync(
  WorkSourceRecord,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchEvidence = Schema.decodeUnknownSync(
  WorkResearchEvidence,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchClaim = Schema.decodeUnknownSync(
  WorkResearchClaim,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchReport = Schema.decodeUnknownSync(
  WorkResearchReport,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkResearchFrame = Schema.decodeUnknownSync(
  WorkResearchFrame,
  STRICT_DECODE_OPTIONS,
);

export function decodeWorkResearchEventPayload(
  eventName: WorkResearchEventName | string,
  payload: unknown,
): unknown {
  switch (eventName) {
    case "folder.research-recorded@1":
      return decodeWorkResearchFrame(payload);
    default:
      throw new Error("Unknown Work research persistence event");
  }
}
