import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { AgentRunAuthority } from "./agentRun";
import {
  CANVAS_CARD_TITLE_MAX_CHARS,
  CanvasCardSchemaVersion,
  CanvasCreateDenialCode,
  CanvasCreateReceipt,
  CanvasCreateRequestId,
  CanvasOriginThreadId,
  CanvasThreadReferenceCard,
  CanvasWorkspaceScope,
} from "./canvasCards";
import { HostId } from "./host";
import { ThreadRoute } from "./threadRoute";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * A Word document, Markdown file, or PowerPoint file a person brings into a
 * new Canvas. Kept apart from the card contracts so a window that never
 * imports loads none of it. The request carries the scope a create does, and
 * the host checks it as it checks a create, before it reads the file.
 */

/** The file kinds an import reads. */
export const CanvasDocumentImportFormat = Schema.Literals(["markdown", "word", "powerpoint"]);
export type CanvasDocumentImportFormat = typeof CanvasDocumentImportFormat.Type;

/**
 * The most a request body may carry, in bytes: a 20 MB PowerPoint file as
 * base64, the largest file an import reads, with room for the scope around it.
 * Each format's own bound is checked by the host on the file's bytes.
 */
export const CANVAS_DOCUMENT_IMPORT_MAX_CHARS = 28 * 1024 * 1024;

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

function modeMatchesWorkspace(
  mode: ThreadRoute,
  workspaceKind: CanvasWorkspaceScope["kind"],
): boolean {
  if (mode === THREAD_ROUTE.text) return workspaceKind === "chat-virtual";
  if (mode === THREAD_ROUTE.folder) return workspaceKind === "work-root";
  return workspaceKind === "code-worktree";
}

export const CanvasDocumentImportRequest = Schema.Struct({
  schemaVersion: CanvasCardSchemaVersion,
  kind: Schema.Literal("canvas-document-import"),
  requestId: CanvasCreateRequestId,
  hostId: HostId,
  mode: ThreadRoute,
  workspace: CanvasWorkspaceScope,
  originThreadId: CanvasOriginThreadId,
  requestedAuthority: AgentRunAuthority,
  format: CanvasDocumentImportFormat,
  /** What the person typed; the host falls back to the file's name, never the file's own title. */
  title: Schema.optional(boundedNonEmptyText(CANVAS_CARD_TITLE_MAX_CHARS)),
  fileName: Schema.optional(boundedNonEmptyText(CANVAS_CARD_TITLE_MAX_CHARS)),
  /**
   * A Markdown file's text, or a Word or PowerPoint file's bytes as base64.
   * Bounded by the host, so an oversized file is refused as too large, not malformed.
   */
  content: Schema.String,
}).check(
  Schema.makeFilter((request) => modeMatchesWorkspace(request.mode, request.workspace.kind)),
);
export type CanvasDocumentImportRequest = typeof CanvasDocumentImportRequest.Type;

/**
 * Why a file was not imported. `too-large`: past its format's bound, packed or
 * unpacked, or past its part count. `unreadable`: not a file of its format.
 * `external-reference`: it draws on files outside it. `unsafe-xml`: it
 * declares XML Octant does not read. `empty`: nothing to import.
 */
export const CanvasDocumentImportRefusalReason = Schema.Literals([
  "too-large",
  "unreadable",
  "external-reference",
  "unsafe-xml",
  "empty",
]);
export type CanvasDocumentImportRefusalReason = typeof CanvasDocumentImportRefusalReason.Type;

/** What the import left out, so the person reads it before relying on the Canvas. */
export const CanvasDocumentImportLeftOut = Schema.Struct({
  images: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  markup: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  truncated: Schema.Boolean,
});
export type CanvasDocumentImportLeftOut = typeof CanvasDocumentImportLeftOut.Type;

export const CanvasDocumentImportResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("imported"),
    receipt: CanvasCreateReceipt,
    card: CanvasThreadReferenceCard,
    leftOut: CanvasDocumentImportLeftOut,
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: CanvasDocumentImportRefusalReason,
    message: boundedNonEmptyText(1_024),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasCreateDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasDocumentImportResult = typeof CanvasDocumentImportResult.Type;

export const decodeCanvasDocumentImportRequest = Schema.decodeUnknownSync(
  CanvasDocumentImportRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDocumentImportResult = Schema.decodeUnknownSync(
  CanvasDocumentImportResult,
  STRICT_DECODE_OPTIONS,
);
