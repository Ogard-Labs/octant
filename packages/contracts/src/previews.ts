import { Schema } from "effect";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ProjectId } from "./projects";
import { ThreadId } from "./threadId";
import { CodeCheckoutId, CodeProjectFilePath } from "./checkoutThreads";
import { UtcTimestamp } from "./events";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

export const PreviewTargetId = brandedUuid("PreviewTargetId");
export type PreviewTargetId = typeof PreviewTargetId.Type;
export const PreviewHostId = brandedUuid("PreviewHostId");
export type PreviewHostId = typeof PreviewHostId.Type;
export const PreviewChunkId = brandedUuid("PreviewChunkId");
export type PreviewChunkId = typeof PreviewChunkId.Type;

/**
 * Opaque, server-resolved reference to a preview source. The renderer and
 * remote clients never receive a host filesystem path; the authoritative host
 * maps this token to a Project-confined source during resolution. The token
 * rejects path separators and `file:` URLs so a server bug cannot deliver a
 * renderer-facing path through this field.
 */
export const PreviewOpaqueRef = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => !/[\\/]/.test(value) && !value.startsWith("file:")),
  ),
  Schema.brand("PreviewOpaqueRef"),
);
export type PreviewOpaqueRef = typeof PreviewOpaqueRef.Type;

/**
 * Display name shown to the user. Constrained to a basename (no path
 * separators) so a directory path can never reach the renderer through it.
 */
export const PreviewDisplayName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter((value) => !/[\\/]/.test(value)),
);

export const PreviewTargetKind = Schema.Literals([
  "file",
  "attachment",
  "artifact-version",
  "validation-evidence",
]);
export type PreviewTargetKind = typeof PreviewTargetKind.Type;

export const PreviewTarget = Schema.Struct({
  targetId: PreviewTargetId,
  projectId: ProjectId,
  hostId: PreviewHostId,
  kind: PreviewTargetKind,
  opaqueRef: PreviewOpaqueRef,
  displayName: PreviewDisplayName,
  // Optional: for Code targets, the thread whose worktree the opaque ref was
  // minted for. Lets the pure authority policy fail closed across worktrees
  // within the same checkout Project; the host still enforces worktree containment.
  checkoutThreadId: Schema.optional(ThreadId),
});
export type PreviewTarget = typeof PreviewTarget.Type;

/** A local Files choice. Only its host-minted target can be opened or kept. */
export const PreviewCodeFileRequest = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  projectId: ProjectId,
  relativePath: CodeProjectFilePath,
});
export type PreviewCodeFileRequest = typeof PreviewCodeFileRequest.Type;
export const decodePreviewCodeFileRequest = Schema.decodeUnknownSync(
  PreviewCodeFileRequest,
  STRICT_DECODE_OPTIONS,
);

export const MAX_PREVIEW_WORKBOOK_ROWS = 100_000;
export const MAX_PREVIEW_WORKBOOK_COLUMNS = 1_000;
export const MAX_PREVIEW_WORKBOOK_WORKSHEETS = 256;
const SheetId = PositiveInt.check(Schema.isLessThanOrEqualTo(0xffffffff));
// Worksheet order and sheetId are independent. Bind both to the displayed
// name and one-based cell so a later request cannot retarget an open edit.
const PreviewWorkbookCell = Schema.Struct({
  worksheet: PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_WORKSHEETS)),
  sheetId: SheetId,
  worksheetName: NonEmptyTrimmedString.check(Schema.isMaxLength(255)),
  row: PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_ROWS)),
  column: PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_COLUMNS)),
});
export type PreviewWorkbookCell = typeof PreviewWorkbookCell.Type;

/** Complete source text (the selected sheet's CSV for Excel). Preview chunks may be truncated or normalized. */
export const MAX_PREVIEW_EDITOR_BYTES = 5 * 1024 * 1024;
export const PreviewTextRequest = Schema.Struct({
  target: PreviewTarget,
  workbookCell: Schema.optional(PreviewWorkbookCell),
  change: Schema.optional(
    Schema.Struct({
      revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
      text: Schema.String.check(Schema.isMaxLength(MAX_PREVIEW_EDITOR_BYTES)),
    }),
  ),
});
export type PreviewTextRequest = typeof PreviewTextRequest.Type;
export const PreviewTextReply = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["ready", "saved"]),
    fileKey: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    text: Schema.String.check(Schema.isMaxLength(MAX_PREVIEW_EDITOR_BYTES)),
    revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  }),
  Schema.Struct({
    kind: Schema.Literals([
      "conflict",
      "unauthorized",
      "unavailable",
      "unsupported",
      "too-large",
      "failed",
    ]),
  }),
]);
export type PreviewTextReply = typeof PreviewTextReply.Type;
export const decodePreviewTextRequest = Schema.decodeUnknownSync(
  PreviewTextRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewTextReply = Schema.decodeUnknownSync(
  PreviewTextReply,
  STRICT_DECODE_OPTIONS,
);

/**
 * Source-version identity used for stale detection and source-versioned
 * structured selections. The content hash binds selections to the exact bytes
 * the user reviewed.
 */
export const ContentSha256 = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.brand("ContentSha256"),
);
export type ContentSha256 = typeof ContentSha256.Type;

export const PreviewSourceVersion = Schema.Struct({
  contentSha256: ContentSha256,
  byteSize: NonNegativeInt,
  observedAt: UtcTimestamp,
});
export type PreviewSourceVersion = typeof PreviewSourceVersion.Type;

export const PreviewKind = Schema.Literals([
  "text",
  "markdown",
  "image",
  "pdf",
  "table",
  "workbook",
  "document",
  "slides",
  "unsupported",
]);
export type PreviewKind = typeof PreviewKind.Type;

export const PreviewChunkKind = Schema.Literals([
  "text",
  "markdown",
  "image",
  "pdf",
  "table",
  "workbook",
  "document",
  "slides",
]);
export type PreviewChunkKind = typeof PreviewChunkKind.Type;

export const PreviewDelimiter = Schema.Literals([",", "\t", ";", "|"]);
export type PreviewDelimiter = typeof PreviewDelimiter.Type;

export const PreviewFidelityLevel = Schema.Literals(["full", "limited"]);
export type PreviewFidelityLevel = typeof PreviewFidelityLevel.Type;

export const PreviewFidelity = Schema.Struct({
  level: PreviewFidelityLevel,
  notice: Schema.optional(NonEmptyTrimmedString),
}).check(
  Schema.makeFilter((fidelity) => fidelity.level === "full" || fidelity.notice !== undefined, {
    jsonSchema: {},
  }),
);
export type PreviewFidelity = typeof PreviewFidelity.Type;

/**
 * Bounded failure code for `failed` outcomes. Free-text exception messages
 * never cross the wire through `reason`; an optional sanitized `message` may
 * accompany the code when a human-readable hint is safe to surface.
 */
export const PreviewFailureCode = Schema.Literals([
  "decode-failed",
  "read-failed",
  "parse-failed",
  "cancelled",
  "unknown",
]);
export type PreviewFailureCode = typeof PreviewFailureCode.Type;

/**
 * Sanitized renderer-facing diagnostic text. Rejects path separators and
 * common URL schemes so absolute paths, source snippets, credentials, or
 * authority tokens cannot leak through failure messages.
 */
const PreviewSafeDiagnostic = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter((value) => !/[\\/]/.test(value) && !/^(file|https?):/i.test(value)),
);

export const PreviewCapabilityFlags = Schema.Struct({
  canSearch: Schema.Boolean,
  canSelect: Schema.Boolean,
  canZoom: Schema.Boolean,
  canRevealInFinder: Schema.Boolean,
  canOpenExternally: Schema.Boolean,
  canQuickLook: Schema.Boolean,
  canEditInMonaco: Schema.Boolean,
});
export type PreviewCapabilityFlags = typeof PreviewCapabilityFlags.Type;

export const PreviewContentBounds = Schema.Struct({
  pages: Schema.optional(PositiveInt),
  worksheets: Schema.optional(PositiveInt),
  slides: Schema.optional(PositiveInt),
  rows: Schema.optional(PositiveInt),
  columns: Schema.optional(PositiveInt),
  blocks: Schema.optional(NonNegativeInt),
});
export type PreviewContentBounds = typeof PreviewContentBounds.Type;

export const PreviewManifest = Schema.Struct({
  target: PreviewTarget,
  sourceVersion: PreviewSourceVersion,
  kind: PreviewKind,
  sniffedMediaType: NonEmptyTrimmedString,
  byteSize: NonNegativeInt,
  fidelity: PreviewFidelity,
  capabilities: PreviewCapabilityFlags,
  bounds: PreviewContentBounds,
  producedAt: UtcTimestamp,
});
export type PreviewManifest = typeof PreviewManifest.Type;

export const PreviewChunkSequence = NonNegativeInt.pipe(Schema.brand("PreviewChunkSequence"));
export type PreviewChunkSequence = typeof PreviewChunkSequence.Type;

const LineRangeFields = {
  startLine: PositiveInt,
  endLine: PositiveInt,
} as const;

const RowRangeFields = {
  startRow: PositiveInt,
  endRow: PositiveInt,
} as const;

const ColumnRangeFields = {
  startColumn: PositiveInt,
  endColumn: PositiveInt,
} as const;

export const PreviewChunkDescriptor = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("text"), ...LineRangeFields }),
  Schema.Struct({ kind: Schema.Literal("markdown"), ...LineRangeFields }),
  Schema.Struct({ kind: Schema.Literal("image") }),
  Schema.Struct({ kind: Schema.Literal("pdf"), page: PositiveInt }),
  Schema.Struct({ kind: Schema.Literal("table"), ...RowRangeFields }),
  Schema.Struct({
    kind: Schema.Literal("workbook"),
    worksheet: PositiveInt,
    ...RowRangeFields,
    ...ColumnRangeFields,
  }),
  Schema.Struct({ kind: Schema.Literal("document"), blockIndex: NonNegativeInt }),
  Schema.Struct({ kind: Schema.Literal("slides"), slide: PositiveInt }),
]).check(
  Schema.makeFilter((descriptor) => {
    switch (descriptor.kind) {
      case "text":
      case "markdown":
        return descriptor.endLine >= descriptor.startLine;
      case "table":
        return descriptor.endRow >= descriptor.startRow;
      case "workbook":
        return (
          descriptor.endRow >= descriptor.startRow && descriptor.endColumn >= descriptor.startColumn
        );
      default:
        return true;
    }
  }),
);
export type PreviewChunkDescriptor = typeof PreviewChunkDescriptor.Type;

const TextPayload = Schema.Struct({
  kind: Schema.Literal("text"),
  text: Schema.String,
  encoding: NonEmptyTrimmedString,
});

const MarkdownPayload = Schema.Struct({
  kind: Schema.Literal("markdown"),
  text: Schema.String,
  encoding: NonEmptyTrimmedString,
});

const ImagePayload = Schema.Struct({
  kind: Schema.Literal("image"),
  mediaType: NonEmptyTrimmedString,
  // Renderer-facing normalized preview data only: require a safe
  // `data:image/...;base64,...` URL so a malformed parser result cannot
  // trigger a renderer-side network or local-resource load.
  dataUrl: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isPattern(/^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]*$/),
  ),
});

/** Encoded source and extracted text share the local preview's 4 MiB render budget. */
export const MAX_PREVIEW_PDF_BASE64 = 4 * 1024 * 1024;
const PdfPayload = Schema.Struct({
  kind: Schema.Literal("pdf"),
  pageText: Schema.String,
  sourceBase64: Schema.optional(
    Schema.String.check(
      Schema.isMaxLength(MAX_PREVIEW_PDF_BASE64),
      Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
    ),
  ),
  /** Generation-zero page objects in the order used for page quotes. Only with the source. */
  pageObjectNumbers: Schema.optional(Schema.Array(PositiveInt).check(Schema.isMaxLength(10_000))),
  renderedRef: Schema.optional(NonEmptyTrimmedString),
});

const TablePayload = Schema.Struct({
  kind: Schema.Literal("table"),
  rows: Schema.Array(Schema.Array(Schema.String)),
  delimiter: PreviewDelimiter,
});

const WorkbookCellValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null]);
export type WorkbookCellValue = typeof WorkbookCellValue.Type;

// A formatted number travels as display text. Keep its one-based worksheet
// row and columns separate from formula details, which also control editing.
const WorkbookNumericColumns = Schema.Tuple([
  PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_ROWS)),
  Schema.Array(PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_COLUMNS))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_PREVIEW_WORKBOOK_COLUMNS),
  ),
]);
export type WorkbookNumericColumns = typeof WorkbookNumericColumns.Type;

// Sparse, one-based worksheet coordinates. A shared formula may have no
// expression in this cell. A stored result never proves the calculation is current.
const WorkbookCellCoordinates = { row: PositiveInt, column: PositiveInt };
const WorkbookCellDetail = Schema.Union([
  Schema.Struct({
    ...WorkbookCellCoordinates,
    result: Schema.Literals(["cached", "missing"]),
    formula: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    ...WorkbookCellCoordinates,
    result: Schema.Literal("error"),
    formula: Schema.optional(Schema.NullOr(Schema.String)),
  }),
]);
export type WorkbookCellDetail = typeof WorkbookCellDetail.Type;

// Share the worksheet decoder's existing ceilings. Counts describe a prefix
// of the grid, never a request to allocate more rows or columns.
const WorkbookFrozenPane = Schema.Union([
  Schema.Literal("unsupported"),
  Schema.Struct({
    rows: NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_ROWS)),
    columns: NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_PREVIEW_WORKBOOK_COLUMNS)),
  }).check(Schema.makeFilter(({ rows, columns }) => rows > 0 || columns > 0)),
]);
export type WorkbookFrozenPane = typeof WorkbookFrozenPane.Type;

// One-based, inclusive worksheet coordinates. A range may cross row windows.
export const MAX_PREVIEW_WORKBOOK_MERGES = 1024;
const WorkbookMergedRange = Schema.Struct({
  ...RowRangeFields,
  ...ColumnRangeFields,
}).check(
  Schema.makeFilter(
    ({ startRow, endRow, startColumn, endColumn }) =>
      startRow <= endRow &&
      endRow <= MAX_PREVIEW_WORKBOOK_ROWS &&
      startColumn <= endColumn &&
      endColumn <= MAX_PREVIEW_WORKBOOK_COLUMNS &&
      (startRow !== endRow || startColumn !== endColumn),
  ),
);
export type WorkbookMergedRange = typeof WorkbookMergedRange.Type;
const WorkbookMergedCells = Schema.Union([
  Schema.Literal("unsupported"),
  Schema.Array(WorkbookMergedRange).check(Schema.isMaxLength(MAX_PREVIEW_WORKBOOK_MERGES)),
]);
export type WorkbookMergedCells = typeof WorkbookMergedCells.Type;

const WorkbookPayload = Schema.Struct({
  kind: Schema.Literal("workbook"),
  worksheetName: NonEmptyTrimmedString,
  /** Only the first local window of a visible worksheet offers an edit identity. */
  sheetId: Schema.optional(SheetId),
  rows: Schema.Array(Schema.Array(WorkbookCellValue)),
  numericColumns: Schema.optional(
    Schema.Array(WorkbookNumericColumns).check(Schema.isMaxLength(MAX_PREVIEW_WORKBOOK_ROWS)),
  ),
  cellDetails: Schema.optional(Schema.Array(WorkbookCellDetail)),
  frozenPane: Schema.optional(WorkbookFrozenPane),
  mergedCells: Schema.optional(WorkbookMergedCells),
});

// Absolute values let a chunk stand alone after a paragraph or a batch boundary.
// No custom counter names, marker text or stylesheet fragments cross the boundary.
export const DocumentListMarker = Schema.Struct({
  value: NonNegativeInt.check(Schema.isLessThanOrEqualTo(0x7fffffff)),
  format: Schema.Literals([
    "decimal",
    "decimal-leading-zero",
    "lower-alpha",
    "upper-alpha",
    "lower-roman",
    "upper-roman",
  ]),
  punctuation: Schema.Literals([".", ")", "()", ""]),
}).check(
  // Beyond these ranges the browser switches to decimal or uses a
  // different letter sequence from Word.
  Schema.makeFilter(({ value, format }) => {
    if (format.endsWith("-roman")) return value >= 1 && value <= 3999;
    if (format.endsWith("-alpha")) return value >= 1 && value <= 26;
    return true;
  }),
);
export type DocumentListMarker = typeof DocumentListMarker.Type;

const DocumentPayload = Schema.Struct({
  kind: Schema.Literal("document"),
  text: Schema.String,
  // Only local file previews carry paragraph structure. Coordinates are
  // one-based, list indentation is zero-based, and no source XML travels.
  structure: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("heading"),
        level: PositiveInt.check(Schema.isLessThanOrEqualTo(9)),
      }),
      Schema.Struct({
        kind: Schema.Literal("list"),
        id: NonNegativeInt,
        level: NonNegativeInt.check(Schema.isLessThanOrEqualTo(8)),
        ordered: Schema.Boolean,
        marker: Schema.optional(DocumentListMarker),
      }).check(Schema.makeFilter((item) => !item.marker || (item.ordered && item.id > 0))),
      Schema.Struct({
        kind: Schema.Literal("cell"),
        table: PositiveInt,
        row: PositiveInt,
        column: PositiveInt,
        header: Schema.Boolean,
      }),
    ]),
  ),
});

const OffsetRange = Schema.Struct({ startOffset: NonNegativeInt, endOffset: NonNegativeInt }).check(
  Schema.makeFilter((range) => range.endOffset >= range.startOffset),
);

// Local previews reuse slideText. Each cell is a half-open UTF-16 range
// in that string, with equal offsets for a blank cell.
const SlideTable = Schema.Struct({
  headerRow: Schema.Boolean,
  headerColumn: Schema.Boolean,
  rows: Schema.Array(Schema.Array(OffsetRange).check(Schema.isMinLength(1))).check(
    Schema.isMinLength(1),
  ),
});
export type SlideTable = typeof SlideTable.Type;

const SlidesPayload = Schema.Struct({
  kind: Schema.Literal("slides"),
  slideText: Schema.String,
  tables: Schema.optional(Schema.Array(SlideTable)),
  speakerNotes: Schema.optional(Schema.String),
  renderedRef: Schema.optional(NonEmptyTrimmedString),
}).check(
  Schema.makeFilter(({ slideText, tables }) => {
    if (!tables) return true;
    const newline = slideText.indexOf("\n");
    let cursor = newline < 0 ? slideText.length : newline;
    for (const { rows } of tables) {
      for (const row of rows) {
        if (row.length !== rows[0]?.length) return false;
        for (const { startOffset, endOffset } of row) {
          if (startOffset < cursor || endOffset > slideText.length) return false;
          cursor = endOffset;
        }
      }
    }
    return true;
  }),
);

export const PreviewChunkPayload = Schema.Union([
  TextPayload,
  MarkdownPayload,
  ImagePayload,
  PdfPayload,
  TablePayload,
  WorkbookPayload,
  DocumentPayload,
  SlidesPayload,
]);
export type PreviewChunkPayload = typeof PreviewChunkPayload.Type;

export const PreviewChunk = Schema.Struct({
  chunkId: PreviewChunkId,
  targetId: PreviewTargetId,
  sourceVersion: PreviewSourceVersion,
  kind: PreviewChunkKind,
  sequence: PreviewChunkSequence,
  descriptor: PreviewChunkDescriptor,
  payload: PreviewChunkPayload,
  isFinal: Schema.Boolean,
}).check(
  Schema.makeFilter(
    ({ descriptor, payload, kind }) =>
      descriptor.kind === kind &&
      payload.kind === kind &&
      (payload.kind !== "workbook" ||
        (payload.frozenPane === undefined && payload.mergedCells === undefined) ||
        (descriptor.kind === "workbook" &&
          descriptor.startRow === 1 &&
          descriptor.startColumn === 1)),
  ),
  Schema.makeFilter(({ descriptor, payload }) => {
    if (descriptor.kind !== "workbook" || payload.kind !== "workbook") return true;
    let previousRow = 0;
    for (const [row, columns] of payload.numericColumns ?? []) {
      const cells = payload.rows[row - descriptor.startRow];
      if (!cells || row > descriptor.endRow || row <= previousRow) return false;
      previousRow = row;
      let previousColumn = 0;
      for (const column of columns) {
        const cell = cells[column - descriptor.startColumn];
        if (
          column <= previousColumn ||
          column > descriptor.endColumn ||
          typeof cell !== "string" ||
          !cell
        )
          return false;
        previousColumn = column;
      }
    }
    return true;
  }),
);
export type PreviewChunk = typeof PreviewChunk.Type;

const SelectionTargetFields = {
  targetId: PreviewTargetId,
  sourceVersion: PreviewSourceVersion,
} as const;

export const PreviewSelection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("text"),
    ...SelectionTargetFields,
    ...LineRangeFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("markdown"),
    ...SelectionTargetFields,
    ...LineRangeFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("pdf"),
    ...SelectionTargetFields,
    page: PositiveInt,
    textRange: Schema.optional(OffsetRange),
  }),
  Schema.Struct({
    kind: Schema.Literal("table"),
    ...SelectionTargetFields,
    ...RowRangeFields,
    ...ColumnRangeFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("workbook"),
    ...SelectionTargetFields,
    worksheet: PositiveInt,
    ...RowRangeFields,
    ...ColumnRangeFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("document"),
    ...SelectionTargetFields,
    blockIndex: NonNegativeInt,
    textRange: Schema.optional(OffsetRange),
  }),
  Schema.Struct({
    kind: Schema.Literal("slides"),
    ...SelectionTargetFields,
    slide: PositiveInt,
  }),
]).check(
  Schema.makeFilter((selection) => {
    switch (selection.kind) {
      case "text":
      case "markdown":
        return selection.endLine >= selection.startLine;
      case "table":
      case "workbook":
        return (
          selection.endRow >= selection.startRow && selection.endColumn >= selection.startColumn
        );
      default:
        return true;
    }
  }),
);
export type PreviewSelection = typeof PreviewSelection.Type;

/**
 * A bounded, source-versioned preview selection attached to the composer as
 * explicit agent context. The selection carries only the opaque target
 * identity and the bounded range; the host reauthorizes the target and
 * rechecks the source version at send time. The renderer never synthesizes
 * selections, paths, or file bodies.
 */
export const PreviewContextSelectionId = brandedUuid("PreviewContextSelectionId");
export type PreviewContextSelectionId = typeof PreviewContextSelectionId.Type;

export const PreviewContextSelection = Schema.Struct({
  id: PreviewContextSelectionId,
  selection: PreviewSelection,
  displayName: PreviewDisplayName,
});
export type PreviewContextSelection = typeof PreviewContextSelection.Type;

export const decodePreviewContextSelectionId = Schema.decodeUnknownSync(
  PreviewContextSelectionId,
  STRICT_DECODE_OPTIONS,
);

export const PreviewViewerMode = Schema.Literals(["preview", "raw"]);
export type PreviewViewerMode = typeof PreviewViewerMode.Type;

export const PreviewViewerScroll = Schema.Struct({
  x: NonNegativeInt,
  y: NonNegativeInt,
});
export type PreviewViewerScroll = typeof PreviewViewerScroll.Type;

export const PreviewViewerState = Schema.Struct({
  targetId: PreviewTargetId,
  sourceVersion: PreviewSourceVersion,
  scroll: Schema.optional(PreviewViewerScroll),
  zoom: Schema.optional(Schema.Number.check(Schema.isGreaterThan(0))),
  page: Schema.optional(PositiveInt),
  worksheet: Schema.optional(PositiveInt),
  slide: Schema.optional(PositiveInt),
  delimiter: Schema.optional(PreviewDelimiter),
  mode: Schema.optional(PreviewViewerMode),
});
export type PreviewViewerState = typeof PreviewViewerState.Type;

export const PreviewOutcome = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ready"), manifest: PreviewManifest }).check(
    Schema.makeFilter(
      (outcome) =>
        outcome.manifest.fidelity.level === "full" && outcome.manifest.kind !== "unsupported",
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("unsupported"),
    target: PreviewTarget,
    mediaType: Schema.optional(NonEmptyTrimmedString),
    canOpenExternally: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("limited-fidelity"),
    manifest: PreviewManifest,
  }).check(Schema.makeFilter((outcome) => outcome.manifest.fidelity.level === "limited")),
  Schema.Struct({
    kind: Schema.Literal("locked"),
    target: PreviewTarget,
    canOpenExternally: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("too-large"),
    target: PreviewTarget,
    byteSize: NonNegativeInt,
    limit: PositiveInt,
    canOpenExternally: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("stale"),
    target: PreviewTarget,
    knownVersion: PreviewSourceVersion,
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), targetId: PreviewTargetId }),
  Schema.Struct({ kind: Schema.Literal("unavailable"), target: PreviewTarget }),
  Schema.Struct({
    kind: Schema.Literal("interrupted"),
    target: PreviewTarget,
    canRetry: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    target: PreviewTarget,
    reason: PreviewFailureCode,
    message: Schema.optional(PreviewSafeDiagnostic),
  }),
]);
export type PreviewOutcome = typeof PreviewOutcome.Type;

export const decodePreviewTargetId = Schema.decodeUnknownSync(
  PreviewTargetId,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewHostId = Schema.decodeUnknownSync(PreviewHostId, STRICT_DECODE_OPTIONS);
export const decodePreviewChunkId = Schema.decodeUnknownSync(PreviewChunkId, STRICT_DECODE_OPTIONS);
export const decodePreviewOpaqueRef = Schema.decodeUnknownSync(
  PreviewOpaqueRef,
  STRICT_DECODE_OPTIONS,
);
export const decodeContentSha256 = Schema.decodeUnknownSync(ContentSha256, STRICT_DECODE_OPTIONS);
export const decodePreviewTarget = Schema.decodeUnknownSync(PreviewTarget, STRICT_DECODE_OPTIONS);
export const decodePreviewSourceVersion = Schema.decodeUnknownSync(
  PreviewSourceVersion,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewFidelity = Schema.decodeUnknownSync(
  PreviewFidelity,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewCapabilityFlags = Schema.decodeUnknownSync(
  PreviewCapabilityFlags,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewContentBounds = Schema.decodeUnknownSync(
  PreviewContentBounds,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewManifest = Schema.decodeUnknownSync(
  PreviewManifest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewChunkDescriptor = Schema.decodeUnknownSync(
  PreviewChunkDescriptor,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewChunkPayload = Schema.decodeUnknownSync(
  PreviewChunkPayload,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewChunk = Schema.decodeUnknownSync(PreviewChunk, STRICT_DECODE_OPTIONS);
export const decodePreviewSelection = Schema.decodeUnknownSync(
  PreviewSelection,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewViewerState = Schema.decodeUnknownSync(
  PreviewViewerState,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewOutcome = Schema.decodeUnknownSync(PreviewOutcome, STRICT_DECODE_OPTIONS);

/**
 * Renderer request to open a preview for an opaque target. The server
 * re-resolves the opaque ref to a confined path, re-authorizes against the
 * active host/mode/Project, and returns a typed `PreviewOutcome`. An optional
 * `knownVersion` enables stale detection: when the source changed since the
 * caller last saw it, the outcome is `stale` rather than a fresh `ready`.
 */
export const PreviewOpenRequest = Schema.Struct({
  target: PreviewTarget,
  knownVersion: Schema.optional(PreviewSourceVersion),
});
export type PreviewOpenRequest = typeof PreviewOpenRequest.Type;

/**
 * Renderer request to refresh an already-open preview. Semantically an open
 * with a mandatory `knownVersion`: the server re-authorizes and re-resolves,
 * surfacing `stale` when the source version changed. It never starts a fresh
 * preview of an unknown source.
 */
export const PreviewRefreshRequest = Schema.Struct({
  target: PreviewTarget,
  knownVersion: PreviewSourceVersion,
});
export type PreviewRefreshRequest = typeof PreviewRefreshRequest.Type;

/**
 * Renderer request for the next bounded batch of preview chunks. The server
 * re-authorizes and re-resolves, re-checks the source version against the
 * caller's recorded version (stale mid-stream aborts), and emits at most
 * `maxChunks` decoded chunks starting after `afterSequence`. The final chunk
 * carries `isFinal: true`.
 */
export const PreviewChunksRequest = Schema.Struct({
  target: PreviewTarget,
  sourceVersion: PreviewSourceVersion,
  afterSequence: PreviewChunkSequence,
  maxChunks: Schema.optional(PositiveInt),
  /** First local file chunk only. An omitted source always leaves the text preview usable. */
  includePdfSource: Schema.optional(Schema.Literal(true)),
});
export type PreviewChunksRequest = typeof PreviewChunksRequest.Type;

/**
 * Renderer request to cancel an in-flight chunk stream. The server
 * re-authorizes the target before aborting its server-side stream state so a
 * revoked window cannot use cancellation to probe target existence.
 */
export const PreviewCancelRequest = Schema.Struct({
  target: PreviewTarget,
});
export type PreviewCancelRequest = typeof PreviewCancelRequest.Type;

/**
 * Reply to a chunks request. Success carries a bounded batch; every failure
 * branch is a distinct typed outcome that mirrors `PreviewOutcome` minus the
 * `ready`/`limited-fidelity`/`locked`/`too-large` branches (those surface at
 * open time, not during streaming). Unauthorized discloses only the target id.
 */
export const PreviewChunksReply = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("chunks"), chunks: Schema.Array(PreviewChunk) }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), targetId: PreviewTargetId }),
  Schema.Struct({ kind: Schema.Literal("unavailable"), target: PreviewTarget }),
  Schema.Struct({
    kind: Schema.Literal("stale"),
    target: PreviewTarget,
    knownVersion: PreviewSourceVersion,
  }),
  Schema.Struct({
    kind: Schema.Literal("interrupted"),
    target: PreviewTarget,
    canRetry: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    target: PreviewTarget,
    reason: PreviewFailureCode,
    message: Schema.optional(PreviewSafeDiagnostic),
  }),
  Schema.Struct({
    kind: Schema.Literal("unsupported"),
    target: PreviewTarget,
    mediaType: Schema.optional(NonEmptyTrimmedString),
    canOpenExternally: Schema.Boolean,
  }),
]);
export type PreviewChunksReply = typeof PreviewChunksReply.Type;

/**
 * Reply to a cancel request. `cancelled` confirms an in-flight stream was
 * aborted; `not-found` means no stream was active for the target; unauthorized
 * discloses only the target id.
 */
export const PreviewCancelReply = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("cancelled") }),
  Schema.Struct({ kind: Schema.Literal("not-found") }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), targetId: PreviewTargetId }),
]);
export type PreviewCancelReply = typeof PreviewCancelReply.Type;

export const decodePreviewOpenRequest = Schema.decodeUnknownSync(
  PreviewOpenRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewRefreshRequest = Schema.decodeUnknownSync(
  PreviewRefreshRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewChunksRequest = Schema.decodeUnknownSync(
  PreviewChunksRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewCancelRequest = Schema.decodeUnknownSync(
  PreviewCancelRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewChunksReply = Schema.decodeUnknownSync(
  PreviewChunksReply,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewCancelReply = Schema.decodeUnknownSync(
  PreviewCancelReply,
  STRICT_DECODE_OPTIONS,
);

/**
 * External-application preview handoff kinds. The renderer requests exactly
 * one authenticated command per affordance: reveal the confined export in
 * Finder, open a Quick Look panel, or open it in the system default
 * application. Every request carries only the opaque target ref; no host path
 * and no generic shell-open ever crosses the wire.
 */
export const PreviewHandoffKind = Schema.Literals([
  "reveal-in-finder",
  "quick-look",
  "open-external",
]);
export type PreviewHandoffKind = typeof PreviewHandoffKind.Type;

/**
 * Renderer request for an authenticated external-application preview handoff.
 * The server re-resolves the opaque ref to a confined path, re-authorizes the
 * target against the active host/mode/Project, and fails closed in plan mode
 * and for remote least-authority principals. Success replies never carry a
 * host path; the authenticated desktop bridge resolves the ref again for
 * native execution.
 */
export const PreviewHandoffRequest = Schema.Struct({
  target: PreviewTarget,
  kind: PreviewHandoffKind,
});
export type PreviewHandoffRequest = typeof PreviewHandoffRequest.Type;

/**
 * Reply to a handoff request. `done` confirms the command was authorized and
 * dispatched without disclosing a path. `unauthorized` discloses only the
 * opaque target id; `unavailable` surfaces a missing source or offline host;
 * `failed` carries a bounded reason and sanitized message (cancellation
 * reports reason `cancelled`).
 */
export const PreviewHandoffReply = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("done"),
    handoffKind: PreviewHandoffKind,
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), targetId: PreviewTargetId }),
  Schema.Struct({ kind: Schema.Literal("unavailable"), target: PreviewTarget }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    reason: PreviewFailureCode,
    message: Schema.optional(PreviewSafeDiagnostic),
  }),
]);
export type PreviewHandoffReply = typeof PreviewHandoffReply.Type;

export const decodePreviewHandoffRequest = Schema.decodeUnknownSync(
  PreviewHandoffRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePreviewHandoffReply = Schema.decodeUnknownSync(
  PreviewHandoffReply,
  STRICT_DECODE_OPTIONS,
);
