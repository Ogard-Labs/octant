import { CANVAS_LOOK_IDS } from "@octant/contracts/canvas";
import type { SceneMeta } from "./sceneList";

/** The scenes that draw diagrams and maps, and plans and math, in a look. */
export const CANVAS_LOOK_BOARDS_SCENE = "canvas-look-boards";
/** Charts of several types in a light look and a dark one, each in its look's series. */
export const CANVAS_LOOK_CHARTS_SCENE = "canvas-look-charts";
export const CANVAS_LOOK_PLANS_SCENE = "canvas-look-plans";
/** A finished document: header, contents, numbered figures, references, and notes. */
export const CANVAS_FINISHED_DOCUMENT_SCENE = "canvas-finished-document";
/** The document editor open on text with each form it edits and a reference. */
export const CANVAS_DOCUMENT_EDITOR_SCENE = "canvas-document-editor";
/**
 * A sheet with its tools: formats, a totals row, banding, data bars, and a
 * marked value; in the light look a formula's cell in focus, with the bar over it.
 */
export const CANVAS_SHEET_TOOLS_SCENE = "canvas-sheet-tools";
/**
 * A dashboard with its filters, a chart drawn from its sheet, its data link in
 * focus in the light look, and small multiples.
 */
export const CANVAS_DASHBOARD_TOOLS_SCENE = "canvas-dashboard-tools";
/**
 * Two metrics and a table drawn from a sheet, the first metric's rows open
 * under it, and the table's tools in focus in the light look.
 */
export const CANVAS_SHEET_READINGS_SCENE = "canvas-sheet-readings";
/** New Canvas with its templates as drawn tiles, and Import document… in its footer. */
export const CANVAS_CREATE_STARTS_SCENE = "canvas-create-starts";
/** The Import document form before a file is chosen. */
export const CANVAS_DOCUMENT_IMPORT_SCENE = "canvas-document-import";
/** A sheet drawn for paper, as a PDF prints it: every row, the header, the totals. */
export const CANVAS_SHEET_PAPER_SCENE = "canvas-sheet-paper";
/** A sheet sorted as a view, with a named range and two summaries under it. */
export const CANVAS_SHEET_SUMMARIES_SCENE = "canvas-sheet-summaries";
/** The Canvas tab's Page setup dialog, filled in for a letter page with a footer. */
export const CANVAS_PAGE_SETUP_SCENE = "canvas-page-setup";
/** The picture picker `/` opens: the thread's pictures, one chosen, and what it shows. */
export const CANVAS_IMAGE_PICKER_SCENE = "canvas-image-picker";
/** A document being edited, one block's grip open on its steps. */
export const CANVAS_DOCUMENT_REORDER_SCENE = "canvas-document-reorder";
/** A sheet being worked, some cells in formats of their own, its Format menu open. */
export const CANVAS_SHEET_FORMAT_SCENE = "canvas-sheet-format";
/** The comments drawer: a comment on several parts, and a new one gaining a part. */
export const CANVAS_COMMENT_PARTS_SCENE = "canvas-comment-parts";
/** A new comment on two parts whose long names differ only in their last word. */
export const CANVAS_COMMENT_LONG_PARTS_SCENE = "canvas-comment-long-parts";
/** Three parts under one long name without a space: a drawer on one without comments, and one on all. */
export const CANVAS_COMMENT_SAME_NAMES_SCENE = "canvas-comment-same-names";
/** A document naming a file of its Project and a Canvas inline, each a reference that opens it. */
export const CANVAS_FILE_REFERENCES_SCENE = "canvas-file-references";
/** A Canvas in its tab: the bar over it, the tool rail beside it and its comments open. */
export const CANVAS_TAB_SCENE = "canvas-tab";
/** The bar that asks the agent about selected text, a range of a sheet, and a slide. */
export const CANVAS_SELECTION_ASK_SCENE = "canvas-selection-ask";
/** The agent's suggestion under review: words, cells, slides, and the Canvas's title, two decided. */
export const CANVAS_SUGGESTION_REVIEW_SCENE = "canvas-suggestion-review";
/**
 * The line above a Canvas while a suggestion waits, and once the Canvas moved
 * on from it, in the tab's bar and in the side panel.
 */
export const CANVAS_SUGGESTION_NOTICES_SCENE = "canvas-suggestion-notices";
/** The review of a suggestion that replaced one the person had begun deciding. */
export const CANVAS_SUGGESTION_REPLACED_SCENE = "canvas-suggestion-replaced";
/** The review refusing a decision that would keep a reader without the sheet it reads. */
export const CANVAS_SUGGESTION_REFUSED_SCENE = "canvas-suggestion-refused";

/**
 * One scene for each of Octant's looks, its light and dark schemes side by
 * side, and two for the figures, kept apart from the components that draw
 * them so the check, which runs in Node, can read the list without importing
 * a stylesheet.
 */
export const CANVAS_LOOK_SCENES: ReadonlyArray<SceneMeta> = [
  ...CANVAS_LOOK_IDS.map((look) => ({ id: `canvas-look-${look}` })),
  { id: CANVAS_LOOK_BOARDS_SCENE },
  { id: CANVAS_LOOK_CHARTS_SCENE },
  { id: CANVAS_LOOK_PLANS_SCENE },
  { id: CANVAS_FINISHED_DOCUMENT_SCENE },
  { id: CANVAS_DOCUMENT_EDITOR_SCENE },
  { id: CANVAS_SHEET_TOOLS_SCENE },
  { id: CANVAS_DASHBOARD_TOOLS_SCENE },
  { id: CANVAS_SHEET_READINGS_SCENE },
  { id: CANVAS_CREATE_STARTS_SCENE },
  { id: CANVAS_DOCUMENT_IMPORT_SCENE },
  { id: CANVAS_SHEET_PAPER_SCENE },
  { id: CANVAS_SHEET_SUMMARIES_SCENE },
  { id: CANVAS_PAGE_SETUP_SCENE },
  { id: CANVAS_IMAGE_PICKER_SCENE },
  { id: CANVAS_DOCUMENT_REORDER_SCENE, open: '[data-grip-for="plan"]' },
  {
    id: CANVAS_SHEET_FORMAT_SCENE,
    open: ".canvas-spreadsheet__actions button[aria-haspopup='menu']",
  },
  { id: CANVAS_COMMENT_PARTS_SCENE },
  { id: CANVAS_COMMENT_LONG_PARTS_SCENE },
  { id: CANVAS_COMMENT_SAME_NAMES_SCENE },
  { id: CANVAS_TAB_SCENE, full: true, waitFor: '[aria-label="Comment threads"]' },
  { id: CANVAS_FILE_REFERENCES_SCENE },
  { id: CANVAS_SELECTION_ASK_SCENE },
  { id: CANVAS_SUGGESTION_REVIEW_SCENE },
  { id: CANVAS_SUGGESTION_NOTICES_SCENE },
  { id: CANVAS_SUGGESTION_REPLACED_SCENE },
  { id: CANVAS_SUGGESTION_REFUSED_SCENE },
];
