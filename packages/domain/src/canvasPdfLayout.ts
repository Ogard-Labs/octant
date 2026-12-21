import type { CanvasBlock } from "@octant/contracts/canvas";
import { artifactKindForBlocks } from "./artifactLibraryPolicy";
import { canvasReadingOrder } from "./canvasDashboardLayout";

/**
 * How a Canvas without a page setup is laid on paper when it exports to PDF.
 *
 * The host prints on A4 at the browser's 96 pixels to the inch, inside a 12mm
 * margin. What the Canvas shows decides the paper: a document flows over as
 * many upright pages as it needs; a sheet flows the same way, on its side when
 * it is too wide to read upright; a dashboard is one landscape page; and a
 * diagram is one page turned to its own shape. A Canvas with a page setup
 * always prints on the paper the setup names, and a deck or a design keeps
 * its own page per slide or frame.
 */

/** A4 at 96 pixels to the inch, upright. */
export const CANVAS_PDF_PAPER_PX = { width: 794, height: 1123 } as const;

/**
 * The 12mm margin the host prints inside, in the same pixels, rounded up so
 * a drawing laid out to fit inside it never runs a fraction past the edge.
 */
export const CANVAS_PDF_MARGIN_PX = 46;

/** A sheet with more columns than this prints on its side. */
export const CANVAS_PDF_UPRIGHT_SHEET_COLUMNS = 6;

export type CanvasPdfLayout =
  /** Flowed over as many pages as it needs, upright or on its side. */
  | { readonly kind: "flow"; readonly landscape: boolean }
  /** Shrunk, never enlarged, to fit one page; `shape` turns the page to the drawing. */
  | { readonly kind: "one-page"; readonly shape: "landscape" | "drawn" };

/** Blocks that title or divide what a page shows, and do not decide its paper. */
const FRAMING_KINDS: ReadonlySet<string> = new Set(["heading", "divider"]);

/** Blocks drawn as one diagram, which a page fits whole. */
const DIAGRAM_KINDS: ReadonlySet<string> = new Set([
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
]);

/**
 * A Canvas that shows one dashboard, or one diagram, beside nothing but its
 * headings is laid on one page. The blocks a dashboard places are drawn
 * inside it, so they do not count beside it; a sheet its charts draw from
 * does, and a Canvas that also shows its data flows, since the rows would be
 * too small to read on one page.
 */
export function canvasPdfLayout(blocks: ReadonlyArray<CanvasBlock>): CanvasPdfLayout {
  const shown = canvasReadingOrder(blocks).filter(
    (item) => item.kind !== "block" || !FRAMING_KINDS.has(item.block.kind),
  );
  const only = shown.length === 1 ? shown[0] : undefined;
  if (only?.kind === "dashboard") return { kind: "one-page", shape: "landscape" };
  if (only?.kind === "block" && DIAGRAM_KINDS.has(only.block.kind)) {
    return { kind: "one-page", shape: "drawn" };
  }
  if (artifactKindForBlocks(blocks) !== "spreadsheet") return { kind: "flow", landscape: false };
  let widest = 0;
  for (const block of blocks) {
    if (block.kind !== "spreadsheet") continue;
    for (const sheet of block.sheets) widest = Math.max(widest, sheet.columns.length);
  }
  return { kind: "flow", landscape: widest > CANVAS_PDF_UPRIGHT_SHEET_COLUMNS };
}

/** The width inside the margins of a page, upright or on its side. */
export function canvasPdfContentWidth(landscape: boolean): number {
  const across = landscape ? CANVAS_PDF_PAPER_PX.height : CANVAS_PDF_PAPER_PX.width;
  return across - 2 * CANVAS_PDF_MARGIN_PX;
}

export interface CanvasPdfOnePageFit {
  readonly landscape: boolean;
  /** The scale the drawing prints at: 1 when it fits as drawn, less when it does not. */
  readonly zoom: number;
}

/**
 * The page a one-page layout prints on, and the scale that fits the drawing
 * inside its margins. The drawing is laid out once, at the width inside a
 * landscape page's margins, and only shrinks from there, so nothing reflows
 * between the screen's layout and the printed one.
 */
export function canvasPdfOnePageFit(
  shape: "landscape" | "drawn",
  drawn: { readonly width: number; readonly height: number },
): CanvasPdfOnePageFit {
  const landscape = shape === "landscape" || drawn.width >= drawn.height;
  const across = canvasPdfContentWidth(landscape);
  const down =
    (landscape ? CANVAS_PDF_PAPER_PX.width : CANVAS_PDF_PAPER_PX.height) - 2 * CANVAS_PDF_MARGIN_PX;
  const width = Math.max(1, drawn.width);
  const height = Math.max(1, drawn.height);
  return { landscape, zoom: Math.min(1, across / width, down / height) };
}
