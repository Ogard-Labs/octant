import type {
  DocumentListMarker,
  PreviewChunk,
  PreviewDelimiter,
  SlideTable,
  WorkbookCellDetail,
  WorkbookCellValue,
  WorkbookFrozenPane,
  WorkbookMergedCells,
} from "@octant/contracts/previews";
import type { useFileDisplay } from "../privacy/displayMask";
import { displaySlices } from "./structuredDisplay";

/**
 * Accumulated PDF view model: per-page extracted text in page order.
 */
export interface PdfViewModel {
  readonly pages: ReadonlyArray<string>;
}

/**
 * Accumulated table view model: the full row grid and detected delimiter.
 */
export interface TableViewModel {
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly delimiter: PreviewDelimiter;
}

/**
 * Accumulated workbook view model: ordered worksheets of cell grids.
 */
export interface WorkbookViewModel {
  readonly worksheets: ReadonlyArray<{
    readonly number: number;
    readonly name: string;
    readonly sheetId: number | undefined;
    readonly coordinatesValid: boolean;
    readonly frozenPane: WorkbookFrozenPane | undefined;
    readonly mergedCells: WorkbookMergedCells | undefined;
    readonly numericColumns: ReadonlyMap<number, ReadonlySet<number>>;
    readonly details: ReadonlyMap<string, WorkbookCellDetail>;
    readonly rows: ReadonlyArray<ReadonlyArray<WorkbookCellValue>>;
  }>;
}

interface DocumentParagraph {
  readonly index: number;
  readonly text: string;
}

interface DocumentList {
  readonly kind: "list";
  readonly index: number;
  readonly ordered: boolean;
  readonly id: number;
  readonly level: number;
  readonly items: Array<
    DocumentParagraph & {
      readonly marker: DocumentListMarker | undefined;
      readonly children: DocumentList[];
    }
  >;
}

interface DocumentTable {
  readonly kind: "table";
  readonly index: number;
  readonly table: number;
  readonly rows: Array<{
    readonly row: number;
    readonly header: boolean;
    readonly cells: Array<{ readonly column: number; readonly paragraphs: DocumentParagraph[] }>;
  }>;
}

export interface DocumentViewModel {
  readonly paragraphCount: number;
  readonly selectable: ReadonlyArray<DocumentParagraph>;
  readonly blocks: ReadonlyArray<
    | (DocumentParagraph & { readonly kind: "paragraph"; readonly level?: number })
    | DocumentList
    | DocumentTable
  >;
}

/**
 * Accumulated slides view model: slide text in slide order.
 */
export interface SlidesViewModel {
  readonly slides: ReadonlyArray<{
    readonly slideText: string;
    readonly tables?: readonly SlideTable[] | undefined;
    readonly speakerNotes?: string | undefined;
  }>;
}

/**
 * Build a PDF view model from chunks by indexing page text on the
 * `page` descriptor. Chunks arrive in sequence order but are placed by
 * page number so out-of-order or paginated delivery still renders
 * correctly.
 */
export function buildPdfViewModel(chunks: ReadonlyArray<PreviewChunk>): PdfViewModel {
  const pages = new Map<number, string>();
  let maxPage = 0;
  for (const chunk of chunks) {
    if (chunk.payload.kind !== "pdf") continue;
    if (chunk.descriptor.kind !== "pdf") continue;
    const page = chunk.descriptor.page;
    pages.set(page, chunk.payload.pageText);
    if (page > maxPage) maxPage = page;
  }
  const ordered: string[] = [];
  for (let p = 1; p <= maxPage; p += 1) ordered.push(pages.get(p) ?? "");
  return { pages: ordered };
}

/**
 * Build a table view model by concatenating chunk row windows in
 * sequence order. The delimiter is taken from the first chunk.
 */
export function buildTableViewModel(chunks: ReadonlyArray<PreviewChunk>): TableViewModel {
  const rows: string[][] = [];
  let delimiter: PreviewDelimiter = ",";
  for (const chunk of chunks) {
    if (chunk.payload.kind !== "table") continue;
    const chunkDelimiter = chunk.payload.delimiter as PreviewDelimiter;
    if (
      chunkDelimiter === "," ||
      chunkDelimiter === "\t" ||
      chunkDelimiter === ";" ||
      chunkDelimiter === "|"
    ) {
      delimiter = chunkDelimiter;
    }
    for (const row of chunk.payload.rows) rows.push([...row]);
  }
  return { rows, delimiter };
}

/**
 * Build a workbook view model by grouping chunk rows under their
 * worksheet index, preserving worksheet order and the worksheet name
 * from the first chunk of each worksheet.
 */
export function buildWorkbookViewModel(chunks: ReadonlyArray<PreviewChunk>): WorkbookViewModel {
  const worksheets = new Map<
    number,
    {
      number: number;
      name: string;
      sheetId: number | undefined;
      coordinatesValid: boolean;
      frozenPane: WorkbookFrozenPane | undefined;
      mergedCells: WorkbookMergedCells | undefined;
      numericColumns: Map<number, ReadonlySet<number>>;
      rows: Array<readonly WorkbookCellValue[]>;
      details: Map<string, WorkbookCellDetail>;
    }
  >();
  for (const chunk of chunks) {
    if (chunk.payload.kind !== "workbook") continue;
    if (chunk.descriptor.kind !== "workbook") continue;
    const index = chunk.descriptor.worksheet;
    let entry = worksheets.get(index);
    if (entry === undefined) {
      entry = {
        number: index,
        name: chunk.payload.worksheetName,
        sheetId: chunk.payload.sheetId,
        coordinatesValid: true,
        frozenPane: chunk.payload.frozenPane,
        mergedCells: chunk.payload.mergedCells,
        numericColumns: new Map(),
        rows: [],
        details: new Map(),
      };
      worksheets.set(index, entry);
    }
    // Never address a quote or edit by a shifted row or another sheet's identity.
    const { startRow, endRow, startColumn, endColumn } = chunk.descriptor;
    if (
      entry.name !== chunk.payload.worksheetName ||
      (chunk.payload.sheetId !== undefined && chunk.payload.sheetId !== entry.sheetId) ||
      startRow !== entry.rows.length + 1 ||
      startColumn !== 1 ||
      endRow !== entry.rows.length + chunk.payload.rows.length ||
      chunk.payload.rows.some((row) => row.length > endColumn) ||
      chunk.payload.cellDetails?.some(
        (detail) => detail.row < startRow || detail.row > endRow || detail.column > endColumn,
      )
    ) {
      entry.coordinatesValid = false;
      entry.sheetId = undefined;
      if (entry.mergedCells) entry.mergedCells = "unsupported";
    } else {
      for (const [row, columns] of chunk.payload.numericColumns ?? []) {
        entry.numericColumns.set(row, new Set(columns));
      }
    }
    for (const row of chunk.payload.rows) entry.rows.push(row);
    for (const detail of chunk.payload.cellDetails ?? []) {
      entry.details.set(`${detail.row - 1}:${detail.column - 1}`, detail);
    }
  }
  const ordered = [...worksheets.entries()].sort((a, b) => a[0] - b[0]).map(([, value]) => value);
  return { worksheets: ordered };
}

// Group adjacent paragraphs after ordering all batches. Never allocate
// padding from a supplied block, table, row, column or indentation number.
export function buildDocumentViewModel(
  chunks: ReadonlyArray<PreviewChunk>,
  display: ReturnType<typeof useFileDisplay>,
): DocumentViewModel {
  const paragraphs = new Map<number, Extract<PreviewChunk["payload"], { kind: "document" }>>();
  for (const chunk of chunks) {
    if (chunk.payload.kind !== "document") continue;
    if (chunk.descriptor.kind !== "document") continue;
    paragraphs.set(chunk.descriptor.blockIndex, chunk.payload);
  }
  const blocks: DocumentViewModel["blocks"][number][] = [];
  const lists: DocumentList[] = [];
  const selectable: DocumentParagraph[] = [];
  const ordered = [...paragraphs].sort(([a], [b]) => a - b);
  const slice = display.enabled
    ? displaySlices(ordered.map(([, block]) => block.text).join("\n"), display)
    : undefined;
  let offset = 0;
  for (const [index, { text: original, structure }] of ordered) {
    // Only the displayed blocks use substitutions. Quote and Edit use the original.
    if (original.trim()) selectable.push({ index, text: original });
    const text = slice ? slice(offset, offset + original.length) : original;
    offset += original.length + 1;
    if (structure?.kind === "list") {
      const { level, id } = structure;
      // A document can put an identity in a counter. Keep it out of both
      // the visible marker and the list's start and value attributes.
      const ordered = structure.ordered && !(display.enabled && structure.marker);
      let list = lists.at(-1);
      while (
        list &&
        (list.level > level || list.id !== id || (list.level === level && list.ordered !== ordered))
      ) {
        lists.pop();
        list = lists.at(-1);
      }
      if (list?.level !== level) {
        const parent = lists.at(-1)?.items.at(-1);
        list = { kind: "list", index, id, level, ordered, items: [] };
        if (parent) parent.children.push(list);
        else blocks.push(list);
        lists.push(list);
      }
      list.items.push({
        index,
        text,
        marker: display.enabled ? undefined : structure.marker,
        children: [],
      });
      continue;
    }
    lists.length = 0;
    if (structure?.kind === "cell") {
      const { table, row, column, header } = structure;
      let group = blocks.at(-1);
      if (group?.kind !== "table" || group.table !== table) {
        group = { kind: "table", index, table, rows: [] };
        blocks.push(group);
      }
      let line = group.rows.at(-1);
      if (line?.row !== row) {
        line = { row, header, cells: [] };
        group.rows.push(line);
      }
      let cell = line.cells.at(-1);
      if (cell?.column !== column) {
        cell = { column, paragraphs: [] };
        line.cells.push(cell);
      }
      cell.paragraphs.push({ index, text });
      continue;
    }
    blocks.push({
      kind: "paragraph",
      index,
      text,
      ...(structure ? { level: structure.level } : {}),
    });
  }
  return { blocks, paragraphCount: paragraphs.size, selectable };
}

/**
 * Build a slides view model by indexing slide text on the `slide`
 * descriptor.
 */
export function buildSlidesViewModel(chunks: ReadonlyArray<PreviewChunk>): SlidesViewModel {
  const slides = new Map<number, SlidesViewModel["slides"][number]>();
  let maxSlide = 0;
  for (const chunk of chunks) {
    if (chunk.payload.kind !== "slides") continue;
    if (chunk.descriptor.kind !== "slides") continue;
    const slide = chunk.descriptor.slide;
    slides.set(slide, chunk.payload);
    if (slide > maxSlide) maxSlide = slide;
  }
  const ordered: SlidesViewModel["slides"][number][] = [];
  for (let s = 1; s <= maxSlide; s += 1) ordered.push(slides.get(s) ?? { slideText: "" });
  return { slides: ordered };
}
