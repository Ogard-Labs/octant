import type { CanvasVersion } from "@octant/contracts/canvas";
import {
  CANVAS_HTML_FILE_MAX_BYTES,
  CANVAS_PPTX_MIME_TYPE,
  type CanvasExportRefusal,
  type CanvasHtmlFileRequest,
  type CanvasHtmlFileForm,
} from "@octant/contracts/canvas-export";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import {
  buildCanvasDocx,
  buildCanvasEditablePptx,
  canvasEditableDeck,
  buildCanvasSpreadsheetXlsx,
  canvasExportStem,
  canvasPaperLook,
  canvasShareActiveBlocks,
  serializeCanvasSpreadsheetCsv,
} from "@octant/domain";

type EditableFormat = Extract<CanvasHtmlFileForm, "docx" | "xlsx" | "csv" | "pptx">;

const mimeTypes = {
  pptx: CANVAS_PPTX_MIME_TYPE,
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv;charset=utf-8",
} as const;

/** One file for the authorized reader. The selected version supplies even the ZIP timestamp. */
export function renderCanvasEditableExport(
  version: CanvasVersion,
  format: EditableFormat,
  choice: Pick<CanvasHtmlFileRequest, "xlsx" | "csv" | "pptx">,
):
  | {
      readonly kind: "rendered";
      readonly fileName: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }
  | CanvasExportRefusal {
  const { definition } = version;
  // Filter before deriving Word’s outline and notes or resolving a deck or workbook.
  const blocks = canvasShareActiveBlocks(definition);
  const modifiedAt = new Date(version.createdAt);
  const look = canvasPaperLook(definition.designSystem);
  let bytes: Uint8Array;
  if (format === "docx") {
    bytes = buildCanvasDocx({ ...definition, blocks }, modifiedAt, look);
  } else if (format === "pptx") {
    const deck = canvasEditableDeck(blocks, choice.pptx?.blockId);
    if (deck.kind === "unavailable") {
      return { kind: "refused", code: "unavailable", message: deck.message };
    }
    bytes = buildCanvasEditablePptx(deck, modifiedAt, look);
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
  } else {
    const workbooks = blocks.filter((block) => block.kind === "spreadsheet");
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
            ? "This Canvas holds no spreadsheet to export."
            : "The selected workbook is unavailable in this version.",
      };
    }
    if (format === "xlsx") {
      bytes = buildCanvasSpreadsheetXlsx(spreadsheet, modifiedAt, look);
    } else {
      const text = serializeCanvasSpreadsheetCsv(spreadsheet, choice.csv?.sheetId);
      if (text === undefined) {
        return {
          kind: "refused",
          code: "unavailable",
          message: "The selected worksheet is unavailable in this workbook.",
        };
      }
      bytes = new TextEncoder().encode(text);
    }
  }
  if (bytes.byteLength > CANVAS_HTML_FILE_MAX_BYTES) {
    return {
      kind: "refused",
      code: "too-large",
      message: `The ${format.toUpperCase()} file exceeds the ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB limit.`,
    };
  }
  const stem = isCanvasShareSafeText(definition.title)
    ? canvasExportStem(definition.title)
    : "canvas";
  return { kind: "rendered", fileName: `${stem}.${format}`, mimeType: mimeTypes[format], bytes };
}
