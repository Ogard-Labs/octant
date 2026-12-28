import { THREAD_PROTOCOL } from "./threadProtocol";
import { Schema } from "effect";
import {
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { CodeEvidenceReference, PreviewableImageMediaType } from "./checkoutThreads";
import { UtcTimestamp } from "./events";
import { PreviewHostId, PreviewOpaqueRef, PreviewTargetId } from "./previews";
import { ProjectId } from "./projects";
import { WorkArtifactFormat, WorkArtifactId } from "./workArtifacts";
import { ThreadId } from "./threadId";

/**
 * Bound on one listing response. A Work folder is a person's documents
 * directory, not a repository, but it can still hold more than a panel can
 * usefully show; the panel renders a bounded window and says so in words.
 */
export const MAX_WORK_FILE_LISTING_ENTRIES = 1_000;

/** Bound on how deep a single listing walk descends below the bound root. */
export const MAX_WORK_FILE_LISTING_DEPTH = 8;

/**
 * Whether Work wrote this file, which is what lets the panel put the work's own
 * output above the rest of the folder it happens to sit in.
 *
 * The grain is the Project, not the thread: an artifact mutation frame records
 * the Project it changed and no thread, so the host cannot say which task wrote
 * a file without inventing the attribution. `untouched` therefore means "this
 * folder already held it", not "a different task wrote it".
 */
export const WorkFileListingOrigin = Schema.Literals(["authored", "untouched"]);
export type WorkFileListingOrigin = typeof WorkFileListingOrigin.Type;

/**
 * The artifact facts the host holds for a listed file, present only for a file
 * Work itself wrote. A file the folder already contained has no artifact
 * identity, no version, and no format the host can state honestly — its
 * extension is a guess, and the panel is not entitled to present a guess as a
 * fact the host verified.
 */
export const WorkFileListingArtifact = Schema.Struct({
  artifactId: WorkArtifactId,
  format: WorkArtifactFormat,
  /** Monotonic version sequence, so "v3" in the panel is the host's count. */
  sequence: PositiveInt,
});
export type WorkFileListingArtifact = typeof WorkFileListingArtifact.Type;

/**
 * How a listed file is opened in the preview surface.
 *
 * Both values are minted by the host and stable for as long as it remembers the
 * path, which is what makes reopening a file select the tab it already has
 * rather than stacking a second one. The renderer never names a path: it holds
 * these tokens and the host holds the mapping, so a client cannot ask for a
 * file the listing did not show it.
 */
export const WorkFileListingPreview = Schema.Struct({
  targetId: PreviewTargetId,
  opaqueRef: PreviewOpaqueRef,
});
export type WorkFileListingPreview = typeof WorkFileListingPreview.Type;

/**
 * One listed entry. `path` is always relative to the Project's bound folder —
 * the host absolute path is never part of this contract, so a renderer or
 * remote client cannot learn where the folder lives on the host.
 */
export const WorkFileListingEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("directory"),
    path: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    path: NonEmptyTrimmedString,
    byteLength: NonNegativeInt,
    origin: WorkFileListingOrigin,
    artifact: Schema.optional(WorkFileListingArtifact),
    preview: Schema.optional(WorkFileListingPreview),
  }),
]);
export type WorkFileListingEntry = typeof WorkFileListingEntry.Type;

/**
 * One bounded, ephemeral listing of the folder bound to a folder thread's
 * Project. `truncated` is authoritative: the panel must tell the user the
 * listing is incomplete rather than presenting a partial walk as the folder.
 */
export const WorkFileListing = Schema.Struct({
  kind: Schema.Literal("work-file-listing"),
  threadId: ThreadId,
  projectId: ProjectId,
  /** Absent when the listing starts at the bound folder itself. */
  directory: Schema.optional(NonEmptyTrimmedString),
  entries: Schema.Array(WorkFileListingEntry),
  /**
   * The preview host these entries' targets belong to. Absent on a host that
   * serves no preview, which lists files without making them openable.
   */
  previewHostId: Schema.optional(PreviewHostId),
  truncated: Schema.Boolean,
  observedAt: UtcTimestamp,
});
export type WorkFileListing = typeof WorkFileListing.Type;

export const WorkFileListingFailure = Schema.Struct({
  category: Schema.Literals(["invalid", "unauthorized", "unavailable", "not-found"]),
  message: NonEmptyTrimmedString,
});
export type WorkFileListingFailure = typeof WorkFileListingFailure.Type;

export const WorkFileListingResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("listed"),
    listing: WorkFileListing,
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    failure: WorkFileListingFailure,
  }),
]);
export type WorkFileListingResult = typeof WorkFileListingResult.Type;

/**
 * A path a Project terminal printed, resolved to the preview a click on it
 * opens. The host resolves it inside the Project's bound folder and answers
 * `refused` for anything outside it or missing; like a listing, the answer
 * names the file only relative to that folder.
 */
export const WorkFilePrintedPathResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("resolved"),
    path: NonEmptyTrimmedString,
    preview: WorkFileListingPreview,
    previewHostId: PreviewHostId,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals(["outside-folder", "missing", "no-preview"]),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    failure: WorkFileListingFailure,
  }),
]);
export type WorkFilePrintedPathResult = typeof WorkFilePrintedPathResult.Type;

export const decodeWorkFilePrintedPathResult = Schema.decodeUnknownSync(
  WorkFilePrintedPathResult,
  STRICT_DECODE_OPTIONS,
);

/**
 * Answer to opening a path a Work reply cited. A path inside the Project's
 * main folder or extra folders resolves to the same path-free preview token a
 * folder listing mints; a path elsewhere on the host opens read-only under the
 * same host-person, Strict, and protected-files rules Code enforces.
 */
export const WorkCitedFileResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("project-file"),
    path: NonEmptyTrimmedString,
    preview: WorkFileListingPreview,
    previewHostId: PreviewHostId,
  }),
  Schema.Struct({
    status: Schema.Literal("host-file"),
    path: Schema.String,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-image"),
    path: Schema.String,
    mediaType: PreviewableImageMediaType,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-read-only"),
    path: Schema.String,
    byteLength: NonNegativeInt,
    reason: Schema.Literals(["binary", "oversized"]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-found",
      "not-a-file",
      "protected",
      "person-only",
      "on-server",
      "no-preview",
      "unreadable",
      "strict",
    ]),
    message: Schema.String,
  }),
]);
export type WorkCitedFileResult = typeof WorkCitedFileResult.Type;

export const WorkCitedFileResultEnvelope = Schema.Struct({
  kind: Schema.Literal(THREAD_PROTOCOL.folderCitedFileResult),
  result: WorkCitedFileResult,
});
export type WorkCitedFileResultEnvelope = typeof WorkCitedFileResultEnvelope.Type;

export const decodeWorkCitedFileResultEnvelope = Schema.decodeUnknownSync(
  WorkCitedFileResultEnvelope,
  STRICT_DECODE_OPTIONS,
);

export const decodeWorkFileListingEntry = Schema.decodeUnknownSync(
  WorkFileListingEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkFileListing = Schema.decodeUnknownSync(
  WorkFileListing,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkFileListingFailure = Schema.decodeUnknownSync(
  WorkFileListingFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkFileListingResult = Schema.decodeUnknownSync(
  WorkFileListingResult,
  STRICT_DECODE_OPTIONS,
);
