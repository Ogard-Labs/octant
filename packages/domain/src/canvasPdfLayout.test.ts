import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  CANVAS_PDF_UPRIGHT_SHEET_COLUMNS,
  canvasPdfContentWidth,
  canvasPdfLayout,
  canvasPdfOnePageFit,
} from "./canvasPdfLayout";

function block(value: Record<string, unknown>): CanvasBlock {
  return decodeCanvasBlock({ schemaVersion: CANVAS_SCHEMA_VERSION, ...value });
}

function sheet(columns: number): CanvasBlock {
  return block({
    blockId: "sheet",
    kind: "spreadsheet",
    title: "Plan",
    sheets: [
      {
        sheetId: "one",
        name: "One",
        columns: Array.from({ length: columns }, (_, index) => ({
          id: `c${String(index)}`,
          label: `Column ${String(index + 1)}`,
          type: "text",
        })),
        rows: [{ id: "r1", cells: Array.from({ length: columns }, () => "x") }],
      },
    ],
  });
}

const heading = block({ blockId: "title", kind: "heading", level: 1, text: "Orders" });
const paragraph = block({ blockId: "words", kind: "rich-text", text: "A paragraph." });

function diagramBlock(blockId: string): CanvasBlock {
  return block({
    blockId,
    kind: "diagram",
    nodes: [
      { nodeId: "a", label: "Start" },
      { nodeId: "b", label: "End" },
    ],
    edges: [{ edgeId: "a-b", source: "a", target: "b" }],
  });
}

const diagram = diagramBlock("flow");

const tile = block({ blockId: "tile", kind: "metric", label: "Orders", value: 4 });
const board = block({
  blockId: "board",
  kind: "dashboard",
  title: "Orders",
  cells: [{ blockId: "tile" }],
});

describe("laying a Canvas on paper", () => {
  it("flows a document upright and a wide sheet on its side", () => {
    expect(canvasPdfLayout([paragraph])).toEqual({ kind: "flow", landscape: false });
    expect(canvasPdfLayout([sheet(CANVAS_PDF_UPRIGHT_SHEET_COLUMNS)])).toEqual({
      kind: "flow",
      landscape: false,
    });
    expect(canvasPdfLayout([sheet(CANVAS_PDF_UPRIGHT_SHEET_COLUMNS + 1)])).toEqual({
      kind: "flow",
      landscape: true,
    });
  });

  it("puts a dashboard on one landscape page and a diagram on one page turned to its shape", () => {
    expect(canvasPdfLayout([heading, board, tile])).toEqual({
      kind: "one-page",
      shape: "landscape",
    });
    expect(canvasPdfLayout([heading, diagram])).toEqual({ kind: "one-page", shape: "drawn" });
    // Beside its data, or beside a second diagram, the Canvas flows.
    expect(canvasPdfLayout([board, tile, sheet(3)])).toEqual({ kind: "flow", landscape: false });
    expect(canvasPdfLayout([diagram, diagramBlock("second")])).toEqual({
      kind: "flow",
      landscape: false,
    });
  });

  it("shrinks a drawing to fit one page and never enlarges it", () => {
    const across = canvasPdfContentWidth(true);
    expect(canvasPdfOnePageFit("landscape", { width: across, height: 300 })).toEqual({
      landscape: true,
      zoom: 1,
    });
    // A landscape page is 1123 by 794 pixels; inside its margins, 1031 by 702.
    expect(across).toBe(1031);
    const tall = canvasPdfOnePageFit("landscape", { width: across, height: 1404 });
    expect(tall).toEqual({ landscape: true, zoom: 0.5 });
    // Twice as tall as wide, it turns the page upright, 702 by 1031 inside.
    const upright = canvasPdfOnePageFit("drawn", { width: across, height: across * 2 });
    expect(upright).toEqual({ landscape: false, zoom: 0.5 });
  });
});
