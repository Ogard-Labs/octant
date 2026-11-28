/**
 * Tags a person puts on a Canvas to find it again.
 *
 * A tag is the person's own filing fact, not part of the document: it never
 * enters a Canvas version, so tagging changes no history, bumps no `updatedAt`,
 * and marks no outside content. Like comments, tags are journaled facts of
 * their own aggregate beside the document; unlike comments they are
 * host-local — a share, an export, a mirrored file, and artifact sync all
 * leave them here.
 */

import { Schema } from "effect";
import { CanvasId } from "./canvasIdentity";
import { UtcTimestamp } from "./events";
import { ImageArtifactId } from "./imageGeneration";
import { VideoJobId } from "./videoGeneration";

const strict = { parseOptions: { onExcessProperty: "error" as const } };

export const CANVAS_TAG_MAX_CHARS = 40;
export const CANVAS_MAX_TAGS_PER_CANVAS = 12;

/**
 * A tag is an exact label: two tags that differ only in case are two tags, and
 * the library's roster shows both. Nothing here normalizes what a person
 * typed, because a roster that silently merged two labels would look like a
 * tag that went missing.
 */
export const CanvasTagName = Schema.NonEmptyTrimmedString.pipe(
  Schema.maxLength(CANVAS_TAG_MAX_CHARS),
);
export type CanvasTagName = typeof CanvasTagName.Type;

// ── Commands ─────────────────────────────────────────────────────────────────

export const CanvasTagAddCommand = Schema.Struct({
  kind: Schema.Literal("canvas-tag-add"),
  canvasId: CanvasId,
  tag: CanvasTagName,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasTagAddCommand = typeof CanvasTagAddCommand.Type;

export const CanvasTagRemoveCommand = Schema.Struct({
  kind: Schema.Literal("canvas-tag-remove"),
  canvasId: CanvasId,
  tag: CanvasTagName,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasTagRemoveCommand = typeof CanvasTagRemoveCommand.Type;

export const CanvasTagCommand = Schema.Union(CanvasTagAddCommand, CanvasTagRemoveCommand);
export type CanvasTagCommand = typeof CanvasTagCommand.Type;

// ── Events ──────────────────────────────────────────────────────────────────

export const CanvasTagAdded = Schema.Struct({
  canvasId: CanvasId,
  tag: CanvasTagName,
  addedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasTagAdded = typeof CanvasTagAdded.Type;

export const CanvasTagRemoved = Schema.Struct({
  canvasId: CanvasId,
  tag: CanvasTagName,
  removedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasTagRemoved = typeof CanvasTagRemoved.Type;

export const CANVAS_TAG_ADDED = "canvas.tag-added@1";
export const CANVAS_TAG_REMOVED = "canvas.tag-removed@1";

export const CanvasTagEvent = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("added"), event: CanvasTagAdded }).annotations(strict),
  Schema.Struct({ kind: Schema.Literal("removed"), event: CanvasTagRemoved }).annotations(strict),
);
export type CanvasTagEvent = typeof CanvasTagEvent.Type;

// ── Command results ──────────────────────────────────────────────────────────

export const CanvasTagDenialCode = Schema.Literal(
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
  "oversized-payload",
  "duplicate-tag",
  "unknown-tag",
  "tag-budget-exceeded",
);
export type CanvasTagDenialCode = typeof CanvasTagDenialCode.Type;

export const CanvasTagCommandResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    sequence: Schema.Int.pipe(Schema.positive()),
    tags: Schema.Array(CanvasTagName).pipe(Schema.maxItems(CANVAS_MAX_TAGS_PER_CANVAS)),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasTagDenialCode,
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(1_024)),
  }).annotations(strict),
);
export type CanvasTagCommandResult = typeof CanvasTagCommandResult.Type;

// ── Decoders ──────────────────────────────────────────────────────────────────

export const decodeCanvasTagCommand = Schema.decodeUnknownEither(CanvasTagCommand);
export const decodeCanvasTagAdded = Schema.decodeUnknownSync(CanvasTagAdded);
export const decodeCanvasTagRemoved = Schema.decodeUnknownSync(CanvasTagRemoved);
export const decodeCanvasTagEvent = Schema.decodeUnknownSync(CanvasTagEvent);
export const decodeCanvasTagCommandResult = Schema.decodeUnknownSync(CanvasTagCommandResult);

// ── Host-local tags on generated image & video artifacts ──────────────────────

export const MediaArtifactTagTarget = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("image"),
    attachmentId: ImageArtifactId,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("video"),
    jobId: VideoJobId,
  }).annotations(strict),
);
export type MediaArtifactTagTarget = typeof MediaArtifactTagTarget.Type;

export const MediaArtifactTagAddCommand = Schema.Struct({
  kind: Schema.Literal("media-artifact-tag-add"),
  target: MediaArtifactTagTarget,
  tag: CanvasTagName,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type MediaArtifactTagAddCommand = typeof MediaArtifactTagAddCommand.Type;

export const MediaArtifactTagRemoveCommand = Schema.Struct({
  kind: Schema.Literal("media-artifact-tag-remove"),
  target: MediaArtifactTagTarget,
  tag: CanvasTagName,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type MediaArtifactTagRemoveCommand = typeof MediaArtifactTagRemoveCommand.Type;

export const MediaArtifactTagCommand = Schema.Union(
  MediaArtifactTagAddCommand,
  MediaArtifactTagRemoveCommand,
);
export type MediaArtifactTagCommand = typeof MediaArtifactTagCommand.Type;

export const MediaArtifactTagAdded = Schema.Struct({
  target: MediaArtifactTagTarget,
  tag: CanvasTagName,
  addedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type MediaArtifactTagAdded = typeof MediaArtifactTagAdded.Type;

export const MediaArtifactTagRemoved = Schema.Struct({
  target: MediaArtifactTagTarget,
  tag: CanvasTagName,
  removedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type MediaArtifactTagRemoved = typeof MediaArtifactTagRemoved.Type;

export const MEDIA_ARTIFACT_TAG_ADDED = "artifact.media-tag-added@1";
export const MEDIA_ARTIFACT_TAG_REMOVED = "artifact.media-tag-removed@1";

export const MediaArtifactTagEvent = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("added"), event: MediaArtifactTagAdded }).annotations(
    strict,
  ),
  Schema.Struct({ kind: Schema.Literal("removed"), event: MediaArtifactTagRemoved }).annotations(
    strict,
  ),
);
export type MediaArtifactTagEvent = typeof MediaArtifactTagEvent.Type;

export const MediaArtifactTagCommandResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    target: MediaArtifactTagTarget,
    sequence: Schema.Int.pipe(Schema.positive()),
    tags: Schema.Array(CanvasTagName).pipe(Schema.maxItems(CANVAS_MAX_TAGS_PER_CANVAS)),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasTagDenialCode,
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(1_024)),
  }).annotations(strict),
);
export type MediaArtifactTagCommandResult = typeof MediaArtifactTagCommandResult.Type;

export const decodeMediaArtifactTagCommand = Schema.decodeUnknownEither(MediaArtifactTagCommand);
export const decodeMediaArtifactTagAdded = Schema.decodeUnknownSync(MediaArtifactTagAdded);
export const decodeMediaArtifactTagRemoved = Schema.decodeUnknownSync(MediaArtifactTagRemoved);
export const decodeMediaArtifactTagCommandResult = Schema.decodeUnknownSync(
  MediaArtifactTagCommandResult,
);
