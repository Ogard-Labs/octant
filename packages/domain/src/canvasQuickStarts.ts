import {
  CANVAS_MAX_MOCKUP_TEXT_LENGTH,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";

/**
 * The quick starts: a blank document, sheet, or presentation a person opens
 * at once and edits by hand. The window asks for one by a template id the
 * host keeps for itself, so a quick start needs no field of its own on the
 * create request, and the host builds its blocks; the window never sends
 * them.
 */

export const CANVAS_QUICK_STARTS = [
  {
    templateId: "quick-start-document",
    kind: "document",
    title: "New document",
    summary: "A blank page to write in, with headings, lists, and tables.",
    untitled: "Untitled document",
  },
  {
    templateId: "quick-start-sheet",
    kind: "sheet",
    title: "New sheet",
    summary: "An empty grid for numbers and formulas.",
    untitled: "Untitled sheet",
  },
  {
    templateId: "quick-start-presentation",
    kind: "presentation",
    title: "New presentation",
    summary: "A title slide and a content slide to build on.",
    untitled: "Untitled presentation",
  },
] as const;

export type CanvasQuickStart = (typeof CANVAS_QUICK_STARTS)[number];

/**
 * What the Artifacts page starts beside a new thread: a quick start, the
 * blank design, or a template the host offers.
 */
export interface CanvasStart {
  readonly templateId: string;
  /** Names the thread it opens. */
  readonly title: string;
  /** Names the Canvas until the person titles it. */
  readonly untitled: string;
  /** The person's own template, read by id from their library. */
  readonly kept?: true;
}
export type CanvasQuickStartKind = CanvasQuickStart["kind"];

/** The quick start a template id names, when the host keeps that id for one. */
export function canvasQuickStart(templateId: string): CanvasQuickStart | undefined {
  return CANVAS_QUICK_STARTS.find((start) => start.templateId === templateId);
}

/** A blank sheet's size: room to start typing, far inside the grid's caps. */
const SHEET_COLUMNS = 6;
const SHEET_ROWS = 20;

/**
 * A slide is drawn at 1920x1080 and scaled as a picture, so it is laid out in
 * pixels with body text at 32px or above. In the workspace theme it reads the
 * host's tokens, so the deck takes the workspace's colours and fonts, and a
 * look chosen later restyles it.
 */
const SLIDE_STYLES = [
  ".slide { width: 1920px; height: 1080px; box-sizing: border-box; padding: 96px 160px; display: flex; flex-direction: column; justify-content: center; gap: 32px; background: var(--oct-bg); color: var(--oct-fg); }",
  "h1 { font-size: 96px; line-height: 1.1; margin: 0; }",
  "h2 { font-size: 64px; line-height: 1.15; margin: 0; }",
  "p, li { font-size: 40px; line-height: 1.5; margin: 0; }",
  "ul { margin: 0; padding-left: 48px; }",
  ".subtitle { color: var(--oct-muted); }",
].join("\n");

/**
 * The line a new document holds, since text is never stored empty. A document
 * that still holds it is unwritten: the window draws it as a hint, and the
 * first words typed stand in its place.
 */
export const CANVAS_DOCUMENT_STARTER_TEXT = "Start writing here.";

/** The words on a recipe board's one note, a hint until someone writes over them. */
export const CANVAS_BOARD_STARTER_TEXT = "Write the first idea here, or add a note.";

/**
 * The blocks a quick start opens with. A document is one line to write over,
 * under the title the page itself draws, a sheet is an empty grid named for the Canvas, and a
 * presentation is a slide design whose two frames hold the title and a
 * first content slide.
 */
export function canvasQuickStartBlocks(
  kind: CanvasQuickStartKind,
  title: string,
): ReadonlyArray<CanvasBlock> {
  if (kind === "document") {
    return [
      decodeCanvasBlock({
        blockId: "text-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "rich-text",
        text: CANVAS_DOCUMENT_STARTER_TEXT,
      }),
    ];
  }
  if (kind === "sheet") {
    const columns = Array.from({ length: SHEET_COLUMNS }, (_, index) => ({
      id: `col-${String(index + 1)}`,
      label: String.fromCharCode(65 + index),
      type: "text",
    }));
    const rows = Array.from({ length: SHEET_ROWS }, (_, index) => ({
      id: `row-${String(index + 1)}`,
      cells: columns.map(() => null),
    }));
    return [
      decodeCanvasBlock({
        blockId: "sheet-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "spreadsheet",
        title,
        sheets: [{ sheetId: "sheet-1", name: "Sheet 1", columns, rows }],
      }),
    ];
  }
  const name = title.slice(0, CANVAS_MAX_MOCKUP_TEXT_LENGTH).trim();
  return [
    decodeCanvasBlock({
      blockId: "slides-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: name,
      size: "slide",
      theme: "workspace",
      styles: SLIDE_STYLES,
      frames: [
        {
          frameId: "title",
          title: "Title",
          html: `<section class="slide" data-octant-id="title-slide"><h1 data-octant-id="title">${escapeText(title)}</h1><p class="subtitle" data-octant-id="subtitle">Add a subtitle</p></section>`,
        },
        {
          frameId: "slide-2",
          title: "Slide 2",
          html: '<section class="slide" data-octant-id="content-slide"><h2 data-octant-id="heading">Add a heading</h2><ul data-octant-id="points"><li>Add a point</li><li>Add another</li></ul></section>',
        },
      ],
    }),
  ];
}

// The title is the person's words, and a frame is markup, so nothing in it
// may be read as an element.
function escapeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
