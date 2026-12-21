import type { CanvasBlock, CanvasDesignBlock, CanvasScalar } from "@octant/contracts/canvas";
import type { CanvasStaticExportBlock } from "@octant/contracts/canvas-share";
import { evaluateCanvasSpreadsheet } from "./canvasSpreadsheetFormula";

/**
 * The values a running design reads are written into its page, so they share
 * the page's own size limit. All of a design's sources together stay within
 * this many bytes; a source that would pass it is left out, and the page is
 * told which.
 */
export const CANVAS_DESIGN_DATA_MAX_BYTES = 2 * 1024 * 1024;

/** One column as the page reads it: the author's id, label, and type. */
export interface CanvasDesignPageColumn {
  readonly id: string;
  readonly label: string;
  readonly type: string;
}

/** A row as the page reads it: each column's value under the column's id. */
export type CanvasDesignPageRow = Readonly<Record<string, CanvasScalar>>;

export interface CanvasDesignPageSheet {
  readonly name: string;
  readonly columns: ReadonlyArray<CanvasDesignPageColumn>;
  readonly rows: ReadonlyArray<CanvasDesignPageRow>;
}

/** What `octant.data(name)` returns in the page for one source. */
export type CanvasDesignPageSource =
  | {
      readonly kind: "table";
      readonly columns: ReadonlyArray<CanvasDesignPageColumn>;
      readonly rows: ReadonlyArray<CanvasDesignPageRow>;
    }
  | {
      readonly kind: "sheet";
      readonly title: string;
      readonly sheets: ReadonlyArray<CanvasDesignPageSheet>;
    };

export interface CanvasDesignPageData {
  readonly sources: Readonly<Record<string, CanvasDesignPageSource>>;
  /** Sources the page asks for but does not get: missing, or over the limit. */
  readonly leftOut: ReadonlyArray<string>;
}

type SourceColumn = {
  readonly id: string;
  readonly label: string;
  readonly type: string;
};
type SourceCell =
  | CanvasScalar
  | {
      readonly formula: string;
      readonly cached?: CanvasScalar | undefined;
      readonly error?: string | undefined;
    };
type SourceBlock =
  | {
      readonly kind: "table";
      readonly columns: ReadonlyArray<SourceColumn>;
      readonly rows: ReadonlyArray<
        ReadonlyArray<CanvasScalar> | { readonly cells: ReadonlyArray<CanvasScalar> }
      >;
    }
  | {
      readonly kind: "spreadsheet";
      readonly title: string;
      readonly sheets: ReadonlyArray<{
        readonly name: string;
        readonly columns: ReadonlyArray<SourceColumn>;
        readonly rows: ReadonlyArray<{ readonly cells: ReadonlyArray<SourceCell> }>;
      }>;
    };

/**
 * The data a running design reads, taken from the same Canvas version the
 * reader already holds. Only the sources the design declares are read, and
 * only from tables and sheets; a sheet's formulas are worked out here, so the
 * page gets values and never a formula to run.
 */
export function canvasDesignPageData(
  design: CanvasDesignBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasDesignPageData {
  return pageData(design.data ?? [], (blockId) => {
    const block = blocks.find((candidate) => String(candidate.blockId) === blockId);
    if (block?.kind === "table") return block;
    // Only a sheet the design reads is worked out, once per page.
    if (block?.kind === "spreadsheet") return evaluateCanvasSpreadsheet(block);
    return undefined;
  });
}

/**
 * The same for a design in a shared snapshot, read from the snapshot's own
 * blocks. A shared sheet already carries the values the host worked out when
 * it was shared.
 */
export function canvasSharedDesignPageData(
  design: Extract<CanvasStaticExportBlock, { readonly kind: "design" }>,
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
): CanvasDesignPageData {
  return pageData(design.data ?? [], (blockId) => {
    const block = blocks.find((candidate) => String(candidate.blockId) === blockId);
    return block?.kind === "table" || block?.kind === "spreadsheet" ? block : undefined;
  });
}

function pageData(
  declared: ReadonlyArray<{ readonly name: string; readonly blockId: string }>,
  read: (blockId: string) => SourceBlock | undefined,
): CanvasDesignPageData {
  const encoder = new TextEncoder();
  const sources: Array<readonly [string, CanvasDesignPageSource]> = [];
  const leftOut: string[] = [];
  let bytes = 0;
  for (const { name, blockId } of declared) {
    const block = read(String(blockId));
    if (block === undefined) {
      leftOut.push(name);
      continue;
    }
    const source = pageSource(block);
    const size = encoder.encode(JSON.stringify(source)).length;
    if (bytes + size > CANVAS_DESIGN_DATA_MAX_BYTES) {
      leftOut.push(name);
      continue;
    }
    bytes += size;
    sources.push([name, source]);
  }
  return { sources: Object.fromEntries(sources), leftOut };
}

function pageSource(block: SourceBlock): CanvasDesignPageSource {
  if (block.kind === "table") {
    const columns = block.columns.map(pageColumn);
    return {
      kind: "table",
      columns,
      rows: block.rows.map((row) => pageRow(columns, "cells" in row ? row.cells : row)),
    };
  }
  return {
    kind: "sheet",
    title: block.title,
    sheets: block.sheets.map((sheet) => {
      const columns = sheet.columns.map(pageColumn);
      return {
        name: sheet.name,
        columns,
        rows: sheet.rows.map((row) => pageRow(columns, row.cells.map(cellValue))),
      };
    }),
  };
}

function pageColumn(column: SourceColumn): CanvasDesignPageColumn {
  return { id: String(column.id), label: column.label, type: column.type };
}

// `Object.fromEntries` defines each column as the row's own property, so a
// column named like a built-in property is only a value.
function pageRow(
  columns: ReadonlyArray<CanvasDesignPageColumn>,
  cells: ReadonlyArray<CanvasScalar>,
): CanvasDesignPageRow {
  return Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? null]));
}

function cellValue(cell: SourceCell): CanvasScalar {
  if (cell === null || typeof cell !== "object") return cell;
  return cell.error ?? cell.cached ?? null;
}

/**
 * The script that gives a running page its data: a frozen copy of the values,
 * read with `octant.data(name)`, which returns `undefined` for a name the
 * design does not declare. The values travel as a string the page parses, so
 * nothing in a cell can end the script or run as code. Nothing is asked of the
 * host at run time and nothing goes back to it.
 */
export function canvasDesignDataScript(data: CanvasDesignPageData): string {
  const sources = scriptString(JSON.stringify(data.sources));
  const leftOut = scriptString(JSON.stringify(data.leftOut));
  return `(function () {
  "use strict";
  var freeze = function (value) {
    if (value !== null && typeof value === "object") {
      Object.keys(value).forEach(function (key) { freeze(value[key]); });
      Object.freeze(value);
    }
    return value;
  };
  var sources = freeze(JSON.parse(${sources}));
  var own = Object.prototype.hasOwnProperty;
  var read = function (name) {
    return typeof name === "string" && own.call(sources, name) ? sources[name] : undefined;
  };
  Object.defineProperty(window, "octant", { value: Object.freeze({ data: read }) });
  JSON.parse(${leftOut}).forEach(function (name) {
    console.warn("Octant left out the data source " + name + ": its table or sheet is missing, or it is over the size a page can hold.");
  });
})();`;
}

// A string literal for the page's script. JSON escapes quotes and control
// characters; `<` and the two line separators are escaped as well, so the
// text can never close the script element or break the line.
function scriptString(text: string): string {
  return JSON.stringify(text)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}
