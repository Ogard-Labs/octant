import type { CanvasVersion } from "@octant/contracts/canvas";
import {
  CANVAS_DOCX_MIME_TYPE,
  CANVAS_HTML_FILE_MAX_BYTES,
  CANVAS_PPTX_MIME_TYPE,
  type CanvasExportRefusal,
  type CanvasHtmlFileRequest,
  type CanvasHtmlFileForm,
} from "@octant/contracts/canvas-export";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import {
  buildCanvasDocx,
  buildCanvasEditablePptx,
  canvasEditableDeck,
  canvasEditablePptxFileName,
  type CanvasEditableDeck,
  buildCanvasSpreadsheetCsv,
  buildCanvasSpreadsheetXlsx,
  canvasDocxFileName,
  canvasPaperLook,
  canvasShareActiveBlocks,
  canvasSpreadsheetFileName,
} from "@octant/domain";

type EditableFormat = Extract<CanvasHtmlFileForm, "docx" | "xlsx" | "csv" | "pptx">;

const mimeTypes = {
  pptx: CANVAS_PPTX_MIME_TYPE,
  docx: CANVAS_DOCX_MIME_TYPE,
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv;charset=utf-8",
} as const;

interface EditableFile {
  readonly kind: "rendered";
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

function tooLarge(format: EditableFormat): CanvasExportRefusal {
  return {
    kind: "refused",
    code: "too-large",
    message: `The ${format.toUpperCase()} file exceeds the ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB limit.`,
  };
}

function editableFile(
  title: string,
  format: EditableFormat,
  bytes: Uint8Array,
): EditableFile | CanvasExportRefusal {
  if (bytes.byteLength > CANVAS_HTML_FILE_MAX_BYTES) return tooLarge(format);
  const fileName =
    format === "docx"
      ? canvasDocxFileName(title)
      : format === "pptx"
        ? canvasEditablePptxFileName(title)
        : canvasSpreadsheetFileName(title, format);
  return {
    kind: "rendered",
    fileName,
    mimeType: mimeTypes[format],
    bytes,
  };
}

/** Both delivery paths use the same verified file. Only the folder review needs its slide text. */
export function renderCanvasEditablePowerPoint(
  version: Pick<CanvasVersion, "definition" | "createdAt">,
  choice: CanvasHtmlFileRequest["pptx"],
):
  | (EditableFile & { readonly deck: Extract<CanvasEditableDeck, { kind: "ready" }> })
  | CanvasExportRefusal {
  const { definition, createdAt } = version;
  const deck = canvasEditableDeck(canvasShareActiveBlocks(definition), choice?.blockId);
  if (deck.kind === "unavailable") {
    return { kind: "refused", code: "unavailable", message: deck.message };
  }
  const bytes = buildCanvasEditablePptx(
    deck,
    new Date(createdAt),
    canvasPaperLook(definition.designSystem),
  );
  const file = editableFile(definition.title, "pptx", bytes);
  if (file.kind === "refused") return file;
  const reopened = readCanvasPowerPointImport(bytes, undefined);
  if (
    !reopened.ok ||
    reopened.found.images !== 0 ||
    reopened.parts.filter((part) => part.kind === "heading").length !== deck.slides.length
  ) {
    return {
      kind: "refused",
      code: "unavailable",
      message: "The editable slides could not be verified. Try PDF instead.",
    };
  }
  return { ...file, deck };
}

/** One file for the authorized reader. The selected version supplies even the ZIP timestamp. */
export function renderCanvasEditableExport(
  version: CanvasVersion,
  format: EditableFormat,
  choice: Pick<CanvasHtmlFileRequest, "xlsx" | "csv" | "pptx">,
): EditableFile | CanvasExportRefusal {
  if (format === "pptx") return renderCanvasEditablePowerPoint(version, choice.pptx);
  const { definition } = version;
  const modifiedAt = new Date(version.createdAt);
  const look = canvasPaperLook(definition.designSystem);
  let bytes: Uint8Array;
  if (format === "docx") {
    bytes = buildCanvasDocx(definition, modifiedAt, look);
  } else {
    const workbooks = canvasShareActiveBlocks(definition).filter(
      (block) => block.kind === "spreadsheet",
    );
    const blockId = format === "xlsx" ? choice.xlsx?.blockId : choice.csv?.blockId;
    // Only a legacy request with no selection may take the first workbook.
    const matches =
      blockId === undefined
        ? [workbooks[0]]
        : workbooks.filter((block) => block.blockId === blockId);
    const spreadsheet = matches.length === 1 ? matches[0] : undefined;
    if (spreadsheet === undefined) {
      return {
        kind: "refused",
        code: "unavailable",
        message:
          blockId === undefined
            ? "This artifact holds no spreadsheet to export."
            : "The selected workbook is unavailable in this version.",
      };
    }
    if (format === "xlsx") {
      bytes = buildCanvasSpreadsheetXlsx(spreadsheet, modifiedAt, look);
    } else {
      const csv = buildCanvasSpreadsheetCsv(spreadsheet, choice.csv?.sheetId);
      if (csv.kind === "too-large") return tooLarge(format);
      if (csv.kind === "unavailable") {
        return {
          kind: "refused",
          code: "unavailable",
          message: "The selected worksheet is unavailable in this workbook.",
        };
      }
      bytes = new TextEncoder().encode(csv.text);
    }
  }
  return editableFile(definition.title, format, bytes);
}
