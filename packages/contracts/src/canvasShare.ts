import { ThreadRoute } from "./threadRoute";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { EXPORT_SENSITIVE_QUERY_KEYS, isCanvasShareSafeText } from "./canvasExportText";
export {
  EXPORT_FILE_PATH_PATTERN,
  EXPORT_SECRET_VALUE_PATTERN,
  EXPORT_SENSITIVE_QUERY_KEYS,
  isCanvasShareSafeText,
  isExportCredentialFreeText,
} from "./canvasExportText";
import { Schema } from "effect";
import {
  CANVAS_MAX_BAR_LIST_ROWS,
  CANVAS_MAX_CHOICE_PROMPT_LENGTH,
  CANVAS_MAX_CHOICE_SECTION_INTRO_LENGTH,
  CANVAS_MAX_CHOICE_SECTION_TITLE_LENGTH,
  CANVAS_MAX_DASHBOARD_CELLS,
  CANVAS_MAX_DESIGN_FRAMES,
  CANVAS_MAX_DIAGRAM_DETAIL_LENGTH,
  CANVAS_MAX_DASHBOARD_COLUMNS,
  CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH,
  CANVAS_MAX_FLOW_EDGES,
  CANVAS_MAX_FLOW_LABEL_LENGTH,
  CANVAS_MAX_DECK_SLIDES,
  CANVAS_MAX_DECK_LABEL_LENGTH,
  CANVAS_MAX_DECK_SLIDE_TAKEAWAY_LENGTH,
  CANVAS_MAX_DECK_SLIDE_TITLE_LENGTH,
  CANVAS_DECK_LEGACY_SLIDE_KINDS,
  CANVAS_MAX_DECK_BUILDS,
  CanvasDeckBuild,
  CanvasDeckSlideLayout,
  CanvasImageAspect,
  CanvasImageFocus,
  CANVAS_MAX_FLOW_ANNOTATIONS,
  CANVAS_MAX_FLOW_ANNOTATION_LENGTH,
  CANVAS_MAX_FLOW_SCREENS,
  CANVAS_MAX_HEATMAP_CELLS,
  CANVAS_MAX_HEATMAP_COLUMNS,
  CANVAS_MAX_HEATMAP_DAYS,
  CANVAS_MAX_HEATMAP_ROWS,
  CANVAS_MAX_MAP_HEIGHT,
  CANVAS_MAX_MAP_LABEL_LENGTH,
  CANVAS_MAX_MAP_LATITUDE,
  CANVAS_MAX_MAP_MARKERS,
  CANVAS_MAX_MAP_METRIC_LENGTH,
  CANVAS_MAX_MAP_NOTE_LENGTH,
  CANVAS_MAX_MAP_ROUTE_POINTS,
  CANVAS_MAX_MAP_ROUTES,
  CANVAS_MAX_MAP_ZOOM,
  CANVAS_MIN_MAP_HEIGHT,
  CANVAS_MIN_MAP_ZOOM,
  CANVAS_MAX_MATRIX_CELLS,
  CANVAS_MAX_MATRIX_CELL_TEXT_LENGTH,
  CANVAS_MAX_MATRIX_CRITERIA,
  CANVAS_MAX_MATRIX_NOTE_LENGTH,
  CANVAS_MAX_MATRIX_OPTIONS,
  CANVAS_MAX_MATRIX_WEIGHT,
  CANVAS_MAX_MATH_CAPTION_LENGTH,
  CANVAS_MAX_MATH_PARAGRAPH_LENGTH,
  CANVAS_MAX_MATH_RUNS,
  CANVAS_MAX_MATH_SOURCE_LENGTH,
  CANVAS_MAX_METRIC_SPARKLINE_POINTS,
  CANVAS_MAX_SANKEY_LINKS,
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS,
  CANVAS_MAX_SPREADSHEET_FORMULA_LENGTH,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  CANVAS_MAX_TREEMAP_LEAVES,
  CANVAS_MAX_TREEMAP_MEASURES,
  CanvasActor,
  CanvasBarListScale,
  CanvasBlock,
  CanvasSpreadsheetCurrencyCode,
  CanvasSpreadsheetCellFormat,
  CANVAS_MAX_SPREADSHEET_CELL_FORMATS,
  canvasSpreadsheetCellFormatsIssue,
  canvasSpreadsheetUsesCellFormats,
  CanvasSpreadsheetErrorCode,
  CanvasWhiteboardConnector,
  CanvasWhiteboardItem,
  CanvasWhiteboardSection,
  CANVAS_MAX_WHITEBOARD_CONNECTORS,
  CANVAS_MAX_WHITEBOARD_ITEMS,
  CANVAS_MAX_WHITEBOARD_SECTIONS,
  CanvasDesignBrand,
  canvasBrandScheme,
  canvasBrandUsesLookFields,
  CanvasDesignFrame,
  CanvasDesignFrameId,
  CanvasDesignMarkup,
  CanvasDesignSize,
  CanvasDesignTheme,
  canvasDesignMarkupHasJsx,
  CANVAS_DESIGN_KIT_LIBRARIES,
  CanvasDesignKitLibrary,
  CANVAS_MAX_DESIGN_DATA_SOURCES,
  CanvasDesignDataSource,
  CanvasDiagramLayoutKind,
  canvasChoiceUsesDecisionForm,
  canvasFlowUsesAnnotations,
  canvasMockupUsesLibrary,
  CanvasHeatmapDate,
  CanvasHeatmapScale,
  CanvasId,
  CanvasMapCoordinate,
  CanvasMapRouteStyle,
  CanvasMatrixGlyph,
  CanvasMatrixPreference,
  CanvasMockupBlock,
  CanvasMetricDirection,
  CanvasNumberFormat,
  CanvasSchemaVersion,
  CanvasTableColumnDisplay,
  CanvasTreemapScale,
  CanvasVersionId,
  canvasChartSeriesIssue,
  canvasChartUsesChangeTypes,
  canvasChartTellsStory,
  canvasWhiteboardPlacesImages,
  canvasChartStoryIssue,
  CanvasChartStoryStep,
  CANVAS_MAX_CHART_STORY_STEPS,
  CANVAS_MAX_SPREADSHEET_SUMMARIES,
  CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS,
  CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
  CANVAS_MIN_CHART_STORY_STEPS,
  canvasChartUsesFlowTypes,
  CANVAS_MAX_BULLET_BANDS,
  canvasMockupUsesCatalog,
  CANVAS_MAX_COLUMN_TRACKS,
  CANVAS_MAX_TABS_LABEL_LENGTH,
  CANVAS_MAX_TABS_PANES,
  CANVAS_MIN_COLUMN_TRACKS,
  isCanvasLayoutGroup,
  CanvasDiagramEdgeStyle,
  CanvasDiagramNodeIcon,
  CanvasDiagramTone,
  canvasDesignUsesDesignFields,
  canvasDiagramUsesRichFields,
  canvasDiagramUsesStyles,
  canvasPlanUsesGantt,
  decodeCanvasDefinition,
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_MAX_DESIGN_ASSETS,
  CanvasDesignAssetId,
  CanvasDesignAssetMediaType,
  CANVAS_MAX_DOCUMENT_BYLINE_LENGTH,
  CANVAS_MAX_DOCUMENT_SUBTITLE_LENGTH,
  CANVAS_MAX_FIGURE_CAPTION_LENGTH,
  CanvasDocumentSetup,
  CanvasDocumentStatus,
  CANVAS_SHEET_READING_MAX_ROWS,
  CANVAS_SHEET_READINGS_SCHEMA_VERSION,
  type CanvasDefinition,
  type CanvasVersion,
} from "./canvas";
import { ActorId, UtcTimestamp } from "./events";
import { CanvasChoiceQuestions } from "./questionnaire";
import { HostId } from "./host";
import { ProjectId } from "./projects";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  GuidString.pipe(Schema.brand<B>(brand));
const boundedNonEmptyText = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));
const boundedText = (maximum: number) => Schema.String.check(Schema.isMaxLength(maximum));
const boundedToken = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.Trimmed.pipe(
    Schema.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(128),
      Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    ),
    Schema.brand<B>(brand),
  );

// Share wire contracts version independently from Canvas wire contracts, and
// the same way: the accept list covers every historical version plus the
// current one, so a rolled-forward snapshot stays readable here, while a
// rolled-back runtime whose literal stops at the older number refuses a
// document that declares the newer version cleanly at the schemaVersion field
// — before any block decodes — instead of partially decoding it. Each gated
// kind or field below is admitted only in a document declaring the version that
// introduced it, so an older document carrying one is refused, not misdrawn.
//
// Version 2 accompanies Canvas schema version 3: a share may carry a mockup.
export const CANVAS_SHARE_MOCKUP_SCHEMA_VERSION = 2;
// Version 3 catches the share up with the Canvas data visuals: treemap,
// heatmap, and bar-list blocks, a chart's and a table column's number format,
// a table column's display, and a board's own layout (a diagram's `layout` and
// a node's `positioned`). Until then a Canvas holding any of them could not be
// shared at all.
export const CANVAS_SHARE_VISUALS_SCHEMA_VERSION = 3;
// Version 4 accompanies Canvas schema version 10: a share may carry a
// comparison matrix.
export const CANVAS_SHARE_COMPARISON_MATRIX_SCHEMA_VERSION = 4;
// Version 5 accompanies Canvas schema version 11: a share may carry math.
export const CANVAS_SHARE_MATH_SCHEMA_VERSION = 5;
// Version 6 accompanies Canvas schema version 12: a shared mockup may use the
// catalog (devices, fidelity, components, node fields, variants, callouts).
export const CANVAS_SHARE_MOCKUP_CATALOG_SCHEMA_VERSION = 6;
// Version 7 accompanies Canvas schema version 14: a share may carry a funnel,
// a radar, or a sankey chart, and a sankey's links.
export const CANVAS_SHARE_FLOW_CHARTS_SCHEMA_VERSION = 7;
// Version 8 accompanies Canvas schema version 15: a share may carry a
// dashboard, which names the blocks it places by their ids in the same share.
export const CANVAS_SHARE_DASHBOARD_SCHEMA_VERSION = 8;
// Version 9 accompanies Canvas schema version 19: a share may carry tabs and
// columns, which name the shared blocks they hold, a diagram's edge styles and
// tones and its group tones, and a plan's Gantt view.
export const CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION = 9;
// Version 10 carries a design's frames: its markup, shared as the author wrote
// it. No new Canvas version accompanies it; a reader that never learned to
// draw a shared frame under the frame policy refuses version 10 as a future
// version, so a frame never reaches a viewer that would draw it any other way.
export const CANVAS_SHARE_FRAMES_SCHEMA_VERSION = 10;
// Version 11 carries what Canvas version 21 added to a share: a design's brand
// tokens and a diagram node's icon and detail with a group's parent. A frame's
// presenter notes and a captured-page asset are not carried; the schema still
// accepts notes so a version-11 document stays decodable if that changes.
export const CANVAS_SHARE_DESIGN_FIELDS_SCHEMA_VERSION = 11;
// Version 12 carries the flow block, which places mockup and design screens
// the same share holds. Version 13 carries the mockup library: its new
// components, the progress field, and reusable definitions. A chart's
// callouts stay stripped as before: the public share service refuses a share
// format it does not know, and each bump is what teaches it.
export const CANVAS_SHARE_FLOW_SCHEMA_VERSION = 12;
export const CANVAS_SHARE_MOCKUP_LIBRARY_SCHEMA_VERSION = 13;
// Version 14 carries the deck block: its slides are references to blocks the
// same share holds, and its notes are the presenter's, which never leave.
// Version 15 carries a flow's callouts. Version 16 carries the choice block,
// which a reader of a share sees and cannot answer: a share has no thread.
export const CANVAS_SHARE_DECK_SCHEMA_VERSION = 14;
export const CANVAS_SHARE_FLOW_ANNOTATIONS_SCHEMA_VERSION = 15;
export const CANVAS_SHARE_CHOICE_SCHEMA_VERSION = 16;
// Version 17 carries a decision form's sections and its questions' `allowNote`,
// with Canvas schema version 29. A share never carries a person's answers.
export const CANVAS_SHARE_DECISION_FORM_SCHEMA_VERSION = 17;
// Version 18 carries the images a document displays (maintainer decision,
// 2026-11-22): an image block's generated image and the images a design
// declares, as bytes in the document's `images`, with Canvas schema version
// 30. A reader that never learned to draw them refuses the
// version rather than drawing a block without its picture.
export const CANVAS_SHARE_IMAGES_SCHEMA_VERSION = 18;
// Version 19 carries video block metadata (alt + caption, zero video bytes)
// and multi-sheet spreadsheets (with host-recomputed cached values), alongside
// Canvas schema version 31.
export const CANVAS_SHARE_ARTIFACTS_WORKSPACE_SCHEMA_VERSION = 19;
export const CANVAS_SHARE_DESIGN_STUDIO_SCHEMA_VERSION = 20;
// Version 21 carries the geographic map block: markers, routes, and bounds
// drawn offline with deterministic Web Mercator projection (no remote tile fetches).
export const CANVAS_SHARE_MAP_SCHEMA_VERSION = 21;
// Version 22 accompanies Canvas schema version 35: a share carries the
// Canvas's look (its design system's brand, when that names its scheme) as
// `look`, and a design's brand may name its scheme and the bundled faces.
export const CANVAS_SHARE_LOOKS_SCHEMA_VERSION = 22;
// Version 23 accompanies Canvas schema version 37: a shared deck carries each
// slide's title, takeaway, and layout, the deck's header and footer, and an
// image its focus and aspect. A slide's builds (until share version 33) and
// the deck's transition stay behind: a share draws each slide as its last
// step shows it, and a public link moves between slides by its links without
// motion. A video's poster
// moment stays too, with the video bytes it names.
export const CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION = 23;
export const CANVAS_SHARE_DECK_KIT_REQUIREMENT = `The deck kit requires artifact share version ${String(CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION)}.`;
// Version 24 accompanies Canvas schema version 38: a shared running design
// carries its brand, which a running frame on the share is drawn in, and the
// kit libraries it names. A public share service that cannot write a library
// as pinned says such a design cannot run there rather than running it without.
export const CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION = 24;
export const CANVAS_SHARE_RUNNING_KIT_REQUIREMENT = `Running brands and kit libraries require artifact share version ${String(CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION)}.`;
// Version 25 accompanies Canvas schema version 39: a share carries the
// document's header (subtitle, byline, date, and status), whether it begins
// with a contents list, its numbered figures' captions, and its footnotes,
// each resolved by the host so the service draws them without numbering
// anything itself.
export const CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION = 25;
// Version 26 accompanies Canvas schema version 44: a shared running design may
// name React from the kit. Its JSX leaves as written, as the rest of its
// markup does, and a design's components stay behind, because their
// instances are already drawn in its frames.
export const CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION = 26;
export const CANVAS_SHARE_REACT_PROTOTYPES_REQUIREMENT = `React in the kit requires artifact share version ${String(CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION)}.`;
// Version 27 accompanies Canvas schema version 45: a shared whiteboard, which
// leaves as drawn data, the same as a diagram.
export const CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION = 27;
export const CANVAS_SHARE_WHITEBOARD_REQUIREMENT = `Whiteboard blocks require artifact share version ${String(CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION)}.`;
// Version 28 accompanies Canvas schema version 47: a shared running design
// names the tables and sheets it reads, which leave with the share as blocks
// of their own, so the authenticated viewer writes the share's own values
// into its page. A design's motion (Canvas version 46) stays behind: a share
// runs the page, and only a recording needs to know how long it plays.
export const CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION = 28;
export const CANVAS_SHARE_DESIGN_DATA_REQUIREMENT = `A design that reads the artifact's tables and sheets requires artifact share version ${String(CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION)}.`;
// Version 29 accompanies Canvas schema version 48: a shared waterfall, bullet,
// or slope chart, with a waterfall step's `total` and a bullet row's `target`
// and `bands`, which the share viewer draws as the window does and a public
// link writes as the chart's readings table.
export const CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION = 29;
export const CANVAS_SHARE_CHANGE_CHARTS_REQUIREMENT = `Waterfall, bullet, and slope charts require artifact share version ${String(CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION)}.`;
// Version 30 accompanies Canvas schema version 49: a chart's data story, its
// steps' text and the state each sets, which a public link writes in order
// under the chart's readings.
export const CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION = 30;
export const CANVAS_SHARE_CHART_STORY_REQUIREMENT = `A chart's data story requires artifact share version ${String(CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION)}.`;
// Version 31 accompanies Canvas schema version 50: a sheet's summaries, as
// the tables the host computed from its rows (a share never computes), which
// a public link writes under the sheet. A block's named ranges stay behind:
// a share carries formulas with the values the host worked out, and nothing
// in a share evaluates a formula again.
export const CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION = 31;
export const CANVAS_SHARE_SHEET_SUMMARIES_REQUIREMENT = `A sheet's summaries require artifact share version ${String(CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION)}.`;
// Version 32 accompanies Canvas schema version 51: a picture placed on a
// whiteboard, as an item naming one of the share's image blocks. The picture
// leaves as that block's image, as any image block's does, and a public link
// draws it in the board's picture instead of in the list.
export const CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION = 32;
export const CANVAS_SHARE_WHITEBOARD_IMAGES_REQUIREMENT = `A picture on a whiteboard requires artifact share version ${String(CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION)}.`;
// Version 33 carries a deck slide's builds, with no Canvas version of its
// own: Canvas version 37 brought them. The authenticated viewer's Present
// steps through them as the window's does, and a public link steps through
// them by its links without script. A build naming a table row stays
// behind with the row's id, and the deck's transition stays too: a share
// moves between slides without motion.
export const CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION = 33;
export const CANVAS_SHARE_DECK_BUILDS_REQUIREMENT = `A slide's builds require artifact share version ${String(CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION)}.`;
// Version 34 accompanies Canvas schema version 52: a deck slide that shows a
// design that runs script, with its `still`, the picture the host took of the
// running page, carried as one of the share's images. The authenticated
// viewer's Present runs the slide after Run where that viewer runs prototypes
// and shows the still everywhere else; a public link shows the still and a
// Run link.
export const CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION = 34;
export const CANVAS_SHARE_RUNNING_SLIDES_REQUIREMENT = `A slide that runs script, and its still, require artifact share version ${String(CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION)}.`;
// Version 35 accompanies Canvas schema version 53: a shared running design
// may name reveal.js from the kit, which the share service writes into the
// page it runs from its own pinned install, with the kit's stylesheet.
export const CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION = 35;
export const CANVAS_SHARE_REVEAL_KIT_REQUIREMENT = `reveal.js in the kit requires artifact share version ${String(CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION)}.`;
// Version 36 carries, with no Canvas version of its own, a running design's
// frame written in JSX together with `runningHtml`: the same markup with each
// JSX script turned into plain script by the host's pinned transform as the
// share is built. A public link runs that; the share service transforms
// nothing. It is carried only beside the JSX it stands for, and holds none.
export const CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION = 36;
export const CANVAS_SHARE_JSX_SCRIPT_REQUIREMENT = `A running frame's JSX carried as plain script requires artifact share version ${String(CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION)}, beside the JSX it stands for, in a design that runs script, with no JSX of its own.`;
// Version 37 accompanies the Canvas version of cell formats
// (`CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION`): a range of cells in a
// format of its own, which the share viewer reads its numbers in. A public
// link writes a sheet's values as the host worked them out, as it always has.
export const CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION = 37;
export const CANVAS_SHARE_SHEET_CELL_FORMATS_REQUIREMENT = `A format on a range of cells requires artifact share version ${String(CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION)}.`;
// Version 38 lets a dashboard's filters travel: each filter's column label and
// values, and for each chart placed in it and drawn down one column of the
// filtered sheet, which value each point holds in each filter, all worked out
// by the host. The share viewer only hides the points a pick leaves out; a
// public link draws the dashboard unfiltered, as it always has.
export const CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION = 38;
export const CANVAS_SHARE_DASHBOARD_FILTERS_REQUIREMENT = `A dashboard's filters require artifact share version ${String(CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION)}.`;
/** The most filters a shared dashboard offers, as many as a dashboard names. */
export const CANVAS_SHARE_DASHBOARD_MAX_FILTERS = 3;
/** The most values a shared filter lists, as many as the window offers. */
export const CANVAS_SHARE_DASHBOARD_FILTER_MAX_VALUES = 64;
/** The most points of one chart a shared dashboard's filters name. */
export const CANVAS_SHARE_DASHBOARD_FILTER_MAX_POINTS = CANVAS_MAX_SPREADSHEET_ROWS;

// Version 39 accompanies the Canvas version of sheet readings
// (`CANVAS_SHEET_READINGS_SCHEMA_VERSION`): a metric or table drawn
// from a sheet leaves with the rows behind it, as the host read them, so a
// snapshot's reader opens them without a sheet. A public link carries none.
export const CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION = 39;
export const CANVAS_SHARE_SHEET_ROWS_REQUIREMENT = `The rows behind a metric or table require artifact share version ${String(CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION)}.`;

export const CANVAS_SHARE_SCHEMA_VERSION = 39 as const;
// The newest Canvas block version a share at this version names: sheet
// readings. Canvas schema version 54 adds only a flow transition's motion,
// which stays behind as a deck's does: the share drops it from every edge, so
// a flow leaves without it whatever version it names. The Canvas versions
// after sheet readings, a Project file named inline and the Canvas's own
// setting for how its agent edits, add nothing a share carries.
export const CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION = CANVAS_SHEET_READINGS_SCHEMA_VERSION;
export const CanvasShareSchemaVersion = Schema.Literals([
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  18,
  19,
  20,
  21,
  22,
  23,
  24,
  25,
  26,
  27,
  28,
  29,
  30,
  31,
  32,
  33,
  34,
  35,
  36,
  37,
  38,
  CANVAS_SHARE_SCHEMA_VERSION,
]);
export type CanvasShareSchemaVersion = typeof CanvasShareSchemaVersion.Type;

const shareSafeText = (maximum: number) =>
  boundedNonEmptyText(maximum).check(
    Schema.makeFilter((value) => isCanvasShareSafeText(value), {
      message: "Shared document text must not contain secrets or host paths.",
    }),
  );

/** One numbered figure or table as a share draws it: its number and caption. */
export const CanvasShareFigure = Schema.Struct({
  blockId: boundedToken("CanvasBlockId"),
  label: shareSafeText(32),
  caption: shareSafeText(CANVAS_MAX_FIGURE_CAPTION_LENGTH),
});
export type CanvasShareFigure = typeof CanvasShareFigure.Type;

/**
 * The most notes a share carries and the longest one reads. The host's write
 * policy holds a document's footnotes to the same numbers, so what it admits
 * it can share.
 */
export const CANVAS_SHARE_MAX_FOOTNOTES = 512;
export const CANVAS_SHARE_MAX_FOOTNOTE_LENGTH = 4_000;

/** One footnote, numbered across the document, as plain text. */
export const CanvasShareFootnote = Schema.Struct({
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_SHARE_MAX_FOOTNOTES })),
  text: shareSafeText(CANVAS_SHARE_MAX_FOOTNOTE_LENGTH),
});
export type CanvasShareFootnote = typeof CanvasShareFootnote.Type;

/**
 * The finished-document parts a share draws, from share version 25, resolved
 * by the host: the header under the title, whether a contents list leads,
 * each figure's number and caption, and the footnotes. The page setup is
 * the printer's and stays on the host.
 */
export const CanvasShareDocumentSetup = Schema.Struct({
  subtitle: Schema.optional(shareSafeText(CANVAS_MAX_DOCUMENT_SUBTITLE_LENGTH)),
  byline: Schema.optional(shareSafeText(CANVAS_MAX_DOCUMENT_BYLINE_LENGTH)),
  date: Schema.optional(CanvasDocumentSetup.fields.date),
  status: Schema.optional(CanvasDocumentStatus),
  contents: Schema.optional(Schema.Literal(true)),
  figures: Schema.optional(Schema.Array(CanvasShareFigure).check(Schema.isMaxLength(128))),
  notes: Schema.optional(
    Schema.Array(CanvasShareFootnote).check(Schema.isMaxLength(CANVAS_SHARE_MAX_FOOTNOTES)),
  ),
});
export type CanvasShareDocumentSetup = typeof CanvasShareDocumentSetup.Type;

export const CanvasExportId = brandedUuid("CanvasExportId");
export type CanvasExportId = typeof CanvasExportId.Type;

/**
 * The static export channel. Public links are an export destination of their
 * own (see canvasPublicShare.ts), not a share channel.
 */
export const CanvasShareChannel = Schema.Literal("static-export");
export type CanvasShareChannel = typeof CanvasShareChannel.Type;

/** Consent may only be given by an authenticated local user, never system automation. */
export const CanvasShareLocalUserActor = Schema.Struct({
  kind: Schema.Literal("local-user"),
  actorId: ActorId,
});
export type CanvasShareLocalUserActor = typeof CanvasShareLocalUserActor.Type;

export const CanvasShareConsent = Schema.Struct({
  /** Explicit operator acknowledgement that an offline snapshot will leave the host. */
  acknowledgedOfflineSnapshot: Schema.Literal(true),
  /** Explicit operator acknowledgement that credentials and live host authority are excluded. */
  acknowledgedNoCredentials: Schema.Literal(true),
  /**
   * Explicit operator acknowledgement that a design's markup leaves as
   * written. The secret filter reads values, not markup, so a Canvas that
   * holds a design is shared only with this.
   */
  acknowledgedMarkupSharedAsWritten: Schema.optional(Schema.Literal(true)),
  acknowledgedAt: UtcTimestamp,
  acknowledgedBy: CanvasShareLocalUserActor,
});
export type CanvasShareConsent = typeof CanvasShareConsent.Type;

export const CanvasStaticExportRequest = Schema.Struct({
  schemaVersion: CanvasShareSchemaVersion,
  kind: Schema.Literal("canvas-static-export"),
  exportId: CanvasExportId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  hostId: HostId,
  projectId: ProjectId,
  channel: CanvasShareChannel,
  consent: CanvasShareConsent,
  /** Optional operator note stored with the export receipt; never used as authority. */
  note: Schema.optional(boundedNonEmptyText(512)),
});
export type CanvasStaticExportRequest = typeof CanvasStaticExportRequest.Type;

export const CanvasRedactedProvenance = Schema.Struct({
  hostId: HostId,
  projectId: ProjectId,
  mode: ThreadRoute,
  /** Thread identity is retained as an opaque id; path/credential fields are never present. */
  threadId: GuidString,
  createdAt: UtcTimestamp,
  /** Provider/model identity is reduced to non-secret labels only. */
  providerLabel: boundedNonEmptyText(200),
  modelLabel: boundedNonEmptyText(200),
  actorKind: Schema.Literals(["system", "local-user", "agent"]),
});
export type CanvasRedactedProvenance = typeof CanvasRedactedProvenance.Type;

export const CanvasStaticExportSourceEntry = Schema.Struct({
  sourceId: GuidString,
  kind: boundedNonEmptyText(64),
  displayName: boundedNonEmptyText(256),
  /** Opaque reference only; never a filesystem path or live credential. */
  opaqueRef: boundedNonEmptyText(256),
});
export type CanvasStaticExportSourceEntry = typeof CanvasStaticExportSourceEntry.Type;

/**
 * A share's own name for one image it carries, unrelated to any id on the
 * host: the share leaves without host, Project, thread, or image identity.
 */
export const CanvasShareImageRef = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^image-[1-9][0-9]?$/)),
  Schema.brand("CanvasShareImageRef"),
);
export type CanvasShareImageRef = typeof CanvasShareImageRef.Type;

/** At most this many images, each within the design image cap. */
export const CANVAS_SHARE_MAX_IMAGES = 32;
/** All of a share's images together, the same budget a saved HTML file has. */
export const CANVAS_SHARE_IMAGES_MAX_BYTES = 4 * 1024 * 1024;

/**
 * One image a share carries: a raster the host sniffed from the bytes, never
 * SVG, with its bytes as base64 and their SHA-256, which the approval card
 * shows so approving it names exactly the images that leave.
 */
const shareImageFields = {
  imageRef: CanvasShareImageRef,
  mediaType: CanvasDesignAssetMediaType,
  byteLength: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: CANVAS_DESIGN_ASSET_MAX_BYTES }),
  ),
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
} as const;
const shareImageData = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(Math.ceil(CANVAS_DESIGN_ASSET_MAX_BYTES / 3) * 4),
  Schema.isPattern(/^[A-Za-z0-9+/]*={0,2}$/),
);

export const CanvasShareImage = Schema.Struct({
  ...shareImageFields,
  data: shareImageData,
});
export type CanvasShareImage = typeof CanvasShareImage.Type;

/**
 * An image as a shared snapshot document holds it. The snapshot the host
 * journals names each image by its digest without its bytes, which the host
 * keeps in its managed store for that snapshot and adds when the snapshot is
 * read, so the journal never holds image bytes and a reader sees exactly the
 * bytes that were shared.
 */
export const CanvasShareImageEntry = Schema.Struct({
  ...shareImageFields,
  data: Schema.optional(shareImageData),
});
export type CanvasShareImageEntry = typeof CanvasShareImageEntry.Type;

/** The bytes base64 `data` holds, from its length and padding. */
function shareImageDecodedBytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

/**
 * Whether a share's images hold together: each image's bytes match its
 * declared length, every reference names an image the share carries, no
 * image is carried that nothing shows, and all of them fit the budget.
 */
export function canvasShareImagesAreConsistent(document: {
  readonly blocks: ReadonlyArray<{
    readonly kind: string;
    readonly imageRef?: string | undefined;
    readonly assets?: ReadonlyArray<{ readonly imageRef: string }> | undefined;
    readonly slides?: ReadonlyArray<{ readonly still?: string | undefined }> | undefined;
  }>;
  readonly images?: ReadonlyArray<CanvasShareImageEntry> | undefined;
}): boolean {
  const images = document.images ?? [];
  const carried = new Set(images.map((image) => String(image.imageRef)));
  if (carried.size !== images.length) return false;
  const named = new Set<string>();
  for (const block of document.blocks) {
    if (block.kind === "image" && block.imageRef !== undefined) named.add(block.imageRef);
    if (block.kind === "design") {
      for (const asset of block.assets ?? []) named.add(asset.imageRef);
    }
    if (block.kind === "deck") {
      for (const slide of block.slides ?? []) {
        if (slide.still !== undefined) named.add(slide.still);
      }
    }
  }
  if (named.size !== carried.size || [...named].some((ref) => !carried.has(ref))) return false;
  let total = 0;
  for (const image of images) {
    if (
      image.data !== undefined &&
      (image.data.length % 4 !== 0 || shareImageDecodedBytes(image.data) !== image.byteLength)
    ) {
      return false;
    }
    total += image.byteLength;
  }
  return total <= CANVAS_SHARE_IMAGES_MAX_BYTES;
}

/** Whether a document carries anything share version 18 introduced. */
function carriesShareImages(document: {
  readonly blocks: ReadonlyArray<{
    readonly kind: string;
    readonly imageRef?: string | undefined;
    readonly assets?: ReadonlyArray<unknown> | undefined;
  }>;
  readonly images?: ReadonlyArray<unknown> | undefined;
}): boolean {
  return (
    (document.images ?? []).length > 0 ||
    document.blocks.some(
      (block) =>
        (block.kind === "image" && block.imageRef !== undefined) ||
        (block.kind === "design" && block.assets !== undefined),
    )
  );
}

const exportBlockFields = {
  blockId: boundedToken("CanvasBlockId"),
  schemaVersion: CanvasSchemaVersion,
} as const;
const {
  blockId: _mockupBlockId,
  schemaVersion: _mockupSchemaVersion,
  ...exportMockupFields
} = CanvasMockupBlock.fields;

function exportTextHasNoSecrets(value: string): boolean {
  return isCanvasShareSafeText(value);
}

const ExportLabel = boundedNonEmptyText(512).check(
  Schema.makeFilter((value) => exportTextHasNoSecrets(value), {
    message: "Artifact export labels must not contain secret-bearing text.",
  }),
);

const ExportText = boundedText(32_768).check(
  Schema.makeFilter((value) => exportTextHasNoSecrets(value), {
    message: "Artifact export text must not contain secret-bearing values.",
  }),
);
const ExportNonEmptyText = boundedNonEmptyText(32_768).check(
  Schema.makeFilter((value) => exportTextHasNoSecrets(value), {
    message: "Artifact export text must not contain secret-bearing values.",
  }),
);
const ExportMatrixNote = ExportText.check(Schema.isMaxLength(CANVAS_MAX_MATRIX_NOTE_LENGTH));
const exportMatrixCellFields = {
  criterionId: boundedToken("CanvasNodeId"),
  optionId: boundedToken("CanvasNodeId"),
  note: Schema.optional(ExportMatrixNote),
} as const;
const ExportMathSource = ExportNonEmptyText.check(
  Schema.isMaxLength(CANVAS_MAX_MATH_SOURCE_LENGTH),
);
const ExportUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        if (!(
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          parsed.username === "" &&
          parsed.password === ""
        )) {
          return false;
        }
        for (const key of parsed.searchParams.keys()) {
          if (EXPORT_SENSITIVE_QUERY_KEYS.test(key)) return false;
        }
        return exportTextHasNoSecrets(value);
      } catch {
        return false;
      }
    },
    { message: "Artifact export links must be credential-free http(s) URLs." },
  ),
);
const ExportScalar = Schema.Union([ExportText, Schema.Number, Schema.Boolean, Schema.Null]);

/**
 * The rows behind a metric or table drawn from a sheet, from share version 39,
 * as the host read them: the sheet's columns, and each row by its number on
 * the sheet with its values. The viewer formats them and computes nothing.
 */
const ExportSheetRows = Schema.Struct({
  sheetName: ExportLabel,
  columns: Schema.NonEmptyArray(
    Schema.Struct({
      id: boundedToken("CanvasTableColumnId"),
      label: ExportLabel,
      type: Schema.Literals(["text", "number", "boolean", "date", "currency", "percent"]),
      format: Schema.optional(CanvasNumberFormat),
      currencyCode: Schema.optional(CanvasSpreadsheetCurrencyCode),
    }),
  ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS)),
  rows: Schema.Array(
    Schema.Struct({
      rowNumber: Schema.Int.check(
        Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_SPREADSHEET_ROWS }),
      ),
      cells: Schema.Array(ExportScalar).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS)),
    }),
  ).check(Schema.isMaxLength(CANVAS_SHEET_READING_MAX_ROWS)),
}).check(
  Schema.makeFilter((rows) =>
    rows.rows.every((row) => row.cells.length === rows.columns.length)
      ? true
      : "Each row behind a reading holds one value for every column.",
  ),
);

const exportHeatmapFields = {
  ...exportBlockFields,
  kind: Schema.Literal("heatmap"),
  valueLabel: Schema.optional(ExportLabel),
  format: Schema.optional(CanvasNumberFormat),
  scale: Schema.optional(CanvasHeatmapScale),
} as const;

/**
 * Sanitized first-party export blocks. Live sourceId authority is never present.
 * Unsupported or secret-bearing shapes must fail closed at decode time.
 */
export const CanvasStaticExportBlock = Schema.Union([
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("heading"),
    level: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
    text: ExportNonEmptyText,
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("rich-text"),
    text: ExportNonEmptyText,
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("callout"),
    tone: Schema.Literals(["info", "success", "warning", "danger"]),
    title: Schema.optional(ExportLabel),
    text: ExportNonEmptyText,
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("link"),
    label: ExportLabel,
    href: ExportUrl,
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("divider"),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("citation"),
    label: ExportLabel,
    quote: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("metric"),
    label: ExportLabel,
    value: ExportScalar,
    unit: Schema.optional(ExportLabel),
    delta: Schema.optional(Schema.Number),
    // The reading fields a metric gained after the share contract was first
    // written; without them a shared metric that names any of them was refused.
    format: Schema.optional(CanvasNumberFormat),
    sparkline: Schema.optional(
      Schema.Array(Schema.Number).check(Schema.isMaxLength(CANVAS_MAX_METRIC_SPARKLINE_POINTS)),
    ),
    goodDirection: Schema.optional(CanvasMetricDirection),
    caption: Schema.optional(ExportText),
    sheetRows: Schema.optional(ExportSheetRows),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("progress"),
    label: ExportLabel,
    value: Schema.Number.check(
      Schema.makeFilter((value) => Number.isFinite(value) && value >= 0 && value <= 1, {
        message: "Artifact export progress values must be finite numbers between 0 and 1.",
      }),
    ),
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("status"),
    label: ExportLabel,
    value: ExportLabel,
    tone: Schema.Literals(["neutral", "info", "success", "warning", "danger"]),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("key-value"),
    entries: Schema.Array(
      Schema.Struct({
        key: ExportLabel,
        value: ExportScalar,
      }),
    ).check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("table"),
    columns: Schema.NonEmptyArray(
      Schema.Struct({
        id: boundedToken("CanvasTableColumnId"),
        label: ExportLabel,
        type: Schema.Literals(["text", "number", "boolean", "date", "status"]),
        format: Schema.optional(CanvasNumberFormat),
        display: Schema.optional(CanvasTableColumnDisplay),
      }),
    ).check(Schema.isMaxLength(64)),
    rows: Schema.Array(Schema.Array(ExportScalar).check(Schema.isMaxLength(64))).check(
      Schema.isMaxLength(1_024),
    ),
    sheetRows: Schema.optional(ExportSheetRows),
  }).check(
    Schema.makeFilter((table) =>
      table.sheetRows === undefined || table.sheetRows.rows.length === table.rows.length
        ? true
        : "The rows behind a shared table match its rows, one for one.",
    ),
  ),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("chart"),
    chartType: Schema.Literals([
      "line",
      "bar",
      "area",
      "scatter",
      "distribution",
      "pie",
      "donut",
      "stacked-bar",
      "grouped-bar",
      "bar-line",
      "funnel",
      "radar",
      "sankey",
      "waterfall",
      "bullet",
      "slope",
    ]),
    series: Schema.Array(
      Schema.Struct({
        seriesId: boundedToken("CanvasSeriesId"),
        label: ExportLabel,
        points: Schema.NonEmptyArray(
          Schema.Struct({
            x: Schema.Union([Schema.Number, ExportText]),
            y: Schema.Number,
            // A waterfall's running total and a bullet row's target and bands
            // are readings, not notes, so they leave with the share.
            total: Schema.optional(Schema.Literal(true)),
            target: Schema.optional(Schema.Number),
            bands: Schema.optional(
              Schema.Array(Schema.Number).check(
                Schema.isMinLength(1),
                Schema.isMaxLength(CANVAS_MAX_BULLET_BANDS),
              ),
            ),
          }),
        ).check(Schema.isMaxLength(2_048)),
        mark: Schema.optional(Schema.Literals(["bar", "line"])),
      }),
    ).check(Schema.isMaxLength(64)),
    // A data story's steps leave whole: the text a reader reads beside the
    // chart and the state each step sets.
    story: Schema.optional(
      Schema.Array(CanvasChartStoryStep).check(
        Schema.isMinLength(CANVAS_MIN_CHART_STORY_STEPS),
        Schema.isMaxLength(CANVAS_MAX_CHART_STORY_STEPS),
      ),
    ),
    links: Schema.optional(
      Schema.Array(
        Schema.Struct({
          source: ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH)),
          target: ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH)),
          value: Schema.Number,
        }),
      ).check(Schema.isMaxLength(CANVAS_MAX_SANKEY_LINKS)),
    ),
    format: Schema.optional(CanvasNumberFormat),
  })

    .check(
      Schema.makeFilter((block) => canvasChartSeriesIssue(block) === undefined, {
        message: "Chart series do not match the chart type.",
      }),
      Schema.makeFilter((block) => canvasChartStoryIssue(block) === undefined, {
        message: "The chart's data story does not fit it.",
      }),
    ),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("timeline"),
    items: Schema.Array(
      Schema.Struct({
        itemId: boundedToken("CanvasTimelineItemId"),
        title: ExportLabel,
        startAt: UtcTimestamp,
        endAt: Schema.optional(UtcTimestamp),
        status: Schema.optional(
          Schema.Literals(["neutral", "info", "success", "warning", "danger"]),
        ),
        detail: Schema.optional(ExportText),
      }),
    ).check(Schema.isMaxLength(512)),
  }), // A shared plan keeps its phases and tasks but drops each task's source ids,
  // which only resolve against the host that wrote it.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("plan"),
    title: ExportLabel,
    view: Schema.optional(Schema.Literals(["checklist", "kanban", "timeline", "gantt"])),
    phases: Schema.NonEmptyArray(
      Schema.Struct({
        phaseId: boundedToken("CanvasPlanPhaseId"),
        title: ExportLabel,
      }),
    ).check(Schema.isMaxLength(32)),
    tasks: Schema.Array(
      Schema.Struct({
        taskId: boundedToken("CanvasPlanTaskId"),
        phaseId: boundedToken("CanvasPlanPhaseId"),
        title: ExportLabel,
        status: Schema.Literals(["todo", "doing", "blocked", "done"]),
        owner: Schema.optional(
          Schema.Struct({
            kind: Schema.Literals(["person", "agent"]),
            label: Schema.optional(ExportLabel),
          }),
        ),
        estimate: Schema.optional(ExportLabel),
        notes: Schema.optional(ExportText),
        startAt: Schema.optional(UtcTimestamp),
        dueAt: Schema.optional(UtcTimestamp),
        dependsOn: Schema.optional(
          Schema.Array(boundedToken("CanvasPlanTaskId")).check(Schema.isMaxLength(16)),
        ),
      }),
    ).check(Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("diagram"),
    nodes: Schema.Array(
      Schema.Struct({
        nodeId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        role: Schema.optional(boundedToken("CanvasNodeRole")),
        icon: Schema.optional(CanvasDiagramNodeIcon),
        detail: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DIAGRAM_DETAIL_LENGTH)),
        x: Schema.optional(Schema.Number),
        y: Schema.optional(Schema.Number),
        positioned: Schema.optional(Schema.Literal(true)),
      }),
    ).check(Schema.isMaxLength(512)),
    edges: Schema.Array(
      Schema.Struct({
        edgeId: boundedToken("CanvasEdgeId"),
        source: boundedToken("CanvasNodeId"),
        target: boundedToken("CanvasNodeId"),
        label: Schema.optional(ExportLabel),
        style: Schema.optional(CanvasDiagramEdgeStyle),
        tone: Schema.optional(CanvasDiagramTone),
      }),
    ).check(Schema.isMaxLength(1_024)),
    groups: Schema.optional(
      Schema.Array(
        Schema.Struct({
          groupId: boundedToken("CanvasGroupId"),
          label: ExportLabel,
          nodeIds: Schema.Array(boundedToken("CanvasNodeId")).check(Schema.isMaxLength(512)),
          tone: Schema.optional(CanvasDiagramTone),
          parentGroupId: Schema.optional(boundedToken("CanvasGroupId")),
        }),
      ).check(Schema.isMaxLength(64)),
    ),
    flow: Schema.optional(Schema.Literals(["down", "right"])),
    layout: Schema.optional(CanvasDiagramLayoutKind),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("sequence"),
    participants: Schema.Array(
      Schema.Struct({
        participantId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
      }),
    ).check(Schema.isMaxLength(512)),
    messages: Schema.Array(
      Schema.Struct({
        messageId: boundedToken("CanvasEdgeId"),
        from: boundedToken("CanvasNodeId"),
        to: boundedToken("CanvasNodeId"),
        label: ExportLabel,
      }),
    ).check(Schema.isMaxLength(1_024)),
    activations: Schema.optional(
      Schema.Array(
        Schema.Struct({
          activationId: boundedToken("CanvasActivationId"),
          participantId: boundedToken("CanvasNodeId"),
          startMessageId: boundedToken("CanvasEdgeId"),
          endMessageId: boundedToken("CanvasEdgeId"),
        }),
      ).check(Schema.isMaxLength(512)),
    ),
    notes: Schema.optional(
      Schema.Array(
        Schema.Struct({
          noteId: boundedToken("CanvasNoteId"),
          text: ExportLabel,
          participantId: Schema.optional(boundedToken("CanvasNodeId")),
          afterMessageId: Schema.optional(boundedToken("CanvasEdgeId")),
        }),
      ).check(Schema.isMaxLength(64)),
    ),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("state"),
    states: Schema.Array(
      Schema.Struct({
        stateId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        role: Schema.optional(Schema.Literals(["initial", "final"])),
        parentId: Schema.optional(boundedToken("CanvasNodeId")),
      }),
    ).check(Schema.isMaxLength(512)),
    transitions: Schema.Array(
      Schema.Struct({
        transitionId: boundedToken("CanvasEdgeId"),
        source: boundedToken("CanvasNodeId"),
        target: boundedToken("CanvasNodeId"),
        label: ExportLabel,
      }),
    ).check(Schema.isMaxLength(1_024)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("er"),
    entities: Schema.Array(
      Schema.Struct({
        entityId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        attributes: Schema.Array(
          Schema.Struct({
            attributeId: boundedToken("CanvasErAttributeId"),
            name: ExportLabel,
            type: ExportLabel,
            key: Schema.optional(Schema.Literal(true)),
          }),
        ).check(Schema.isMaxLength(64)),
      }),
    ).check(Schema.isMaxLength(512)),
    relationships: Schema.Array(
      Schema.Struct({
        relationshipId: boundedToken("CanvasEdgeId"),
        source: boundedToken("CanvasNodeId"),
        target: boundedToken("CanvasNodeId"),
        sourceCardinality: Schema.Literals(["one", "zero-or-one", "many", "one-or-many"]),
        targetCardinality: Schema.Literals(["one", "zero-or-one", "many", "one-or-many"]),
        label: Schema.optional(ExportLabel),
      }),
    ).check(Schema.isMaxLength(1_024)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("swimlane"),
    lanes: Schema.NonEmptyArray(
      Schema.Struct({
        laneId: boundedToken("CanvasSwimlaneLaneId"),
        label: ExportLabel,
        kind: Schema.optional(Schema.Literals(["actor", "team"])),
      }),
    ).check(Schema.isMaxLength(32)),
    steps: Schema.Array(
      Schema.Struct({
        stepId: boundedToken("CanvasNodeId"),
        laneId: boundedToken("CanvasSwimlaneLaneId"),
        label: ExportLabel,
        decision: Schema.optional(Schema.Literal(true)),
      }),
    ).check(Schema.isMaxLength(512)),
    connections: Schema.Array(
      Schema.Struct({
        connectionId: boundedToken("CanvasEdgeId"),
        source: boundedToken("CanvasNodeId"),
        target: boundedToken("CanvasNodeId"),
        label: Schema.optional(ExportLabel),
      }),
    ).check(Schema.isMaxLength(1_024)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("mindmap"),
    nodes: Schema.Array(
      Schema.Struct({
        nodeId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        parentId: Schema.optional(boundedToken("CanvasNodeId")),
        note: Schema.optional(ExportText),
      }),
    ).check(Schema.isMaxLength(512)),
  }), // A shared mockup is the live block as it stands: every field is drawn
  // data from closed sets or bounded text, and nothing in it resolves against
  // the host. The share policy still runs the secret filter over its text.
  Schema.Struct({
    ...exportBlockFields,
    ...exportMockupFields,
  }), // A shared treemap or bar list keeps its readings but drops each leaf's or
  // row's source id, which only resolves against the host that wrote it.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("treemap"),
    nodes: Schema.Array(
      Schema.Struct({
        nodeId: boundedToken("CanvasNodeId"),
        parentId: Schema.optional(boundedToken("CanvasNodeId")),
        label: ExportLabel,
        values: Schema.optional(
          Schema.Record(boundedToken("CanvasTreemapMeasureId"), Schema.Number),
        ),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_TREEMAP_LEAVES)),
    measures: Schema.NonEmptyArray(
      Schema.Struct({
        measureId: boundedToken("CanvasTreemapMeasureId"),
        label: ExportLabel,
        format: Schema.optional(CanvasNumberFormat),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_TREEMAP_MEASURES)),
    sizeBy: boundedToken("CanvasTreemapMeasureId"),
    colorBy: boundedToken("CanvasTreemapMeasureId"),
    colorScale: Schema.optional(CanvasTreemapScale),
    startNodeId: Schema.optional(boundedToken("CanvasNodeId")),
  }),
  Schema.Struct({
    ...exportHeatmapFields,
    layout: Schema.Literal("matrix"),
    rows: Schema.NonEmptyArray(
      Schema.Struct({
        rowId: boundedToken("CanvasHeatmapRowId"),
        label: ExportLabel,
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_ROWS)),
    columns: Schema.NonEmptyArray(
      Schema.Struct({
        columnId: boundedToken("CanvasHeatmapColumnId"),
        label: ExportLabel,
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_COLUMNS)),
    cells: Schema.Array(
      Schema.Struct({
        rowId: boundedToken("CanvasHeatmapRowId"),
        columnId: boundedToken("CanvasHeatmapColumnId"),
        value: Schema.Number,
        note: Schema.optional(ExportText),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_CELLS)),
  }),
  Schema.Struct({
    ...exportHeatmapFields,
    layout: Schema.Literal("calendar"),
    days: Schema.NonEmptyArray(
      Schema.Struct({
        date: CanvasHeatmapDate,
        value: Schema.Number,
        note: Schema.optional(ExportText),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_DAYS)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("bar-list"),
    rows: Schema.NonEmptyArray(
      Schema.Struct({
        label: ExportLabel,
        value: Schema.Number,
        secondaryValue: Schema.optional(Schema.Number),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_BAR_LIST_ROWS)),
    valueLabel: Schema.optional(ExportLabel),
    secondaryLabel: Schema.optional(ExportLabel),
    format: Schema.optional(CanvasNumberFormat),
    secondaryFormat: Schema.optional(CanvasNumberFormat),
    scale: Schema.optional(CanvasBarListScale),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("comparison-matrix"),
    options: Schema.NonEmptyArray(
      Schema.Struct({
        optionId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        detail: Schema.optional(ExportMatrixNote),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_MATRIX_OPTIONS)),
    criteria: Schema.NonEmptyArray(
      Schema.Struct({
        criterionId: boundedToken("CanvasNodeId"),
        label: ExportLabel,
        weight: Schema.optional(
          Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: CANVAS_MAX_MATRIX_WEIGHT })),
        ),
        prefer: Schema.optional(CanvasMatrixPreference),
        detail: Schema.optional(ExportMatrixNote),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_MATRIX_CRITERIA)),
    cells: Schema.Array(
      Schema.Union([
        Schema.Struct({ ...exportMatrixCellFields, score: Schema.Number }),
        Schema.Struct({
          ...exportMatrixCellFields,
          text: ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_MATRIX_CELL_TEXT_LENGTH)),
        }),
        Schema.Struct({ ...exportMatrixCellFields, glyph: CanvasMatrixGlyph }),
      ]),
    ).check(Schema.isMaxLength(CANVAS_MAX_MATRIX_CELLS)),
    scoreRange: Schema.optional(Schema.Struct({ min: Schema.Number, max: Schema.Number })),
    recommendedOptionId: Schema.optional(boundedToken("CanvasNodeId")),
    recommendation: Schema.optional(
      ExportText.check(Schema.isMaxLength(CANVAS_MAX_MATRIX_NOTE_LENGTH * 2)),
    ),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("math"),
    layout: Schema.Literal("display"),
    source: ExportMathSource,
    caption: Schema.optional(ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_MATH_CAPTION_LENGTH))),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("math"),
    layout: Schema.Literal("inline"),
    runs: Schema.NonEmptyArray(
      Schema.Union([
        Schema.Struct({
          text: ExportText.check(
            Schema.isMaxLength(CANVAS_MAX_MATH_PARAGRAPH_LENGTH),
            Schema.makeFilter((value) => value.trim().length > 0),
          ),
        }),
        Schema.Struct({ math: ExportMathSource }),
      ]),
    ).check(Schema.isMaxLength(CANVAS_MAX_MATH_RUNS)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("code-excerpt"),
    language: boundedToken("CanvasLanguage"),
    code: ExportNonEmptyText,
    startLine: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    endLine: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("pseudocode"),
    code: ExportNonEmptyText,
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("diff"),
    hunks: Schema.Array(
      Schema.Struct({
        header: ExportLabel,
        lines: Schema.Array(
          Schema.Struct({
            kind: Schema.Literals(["add", "remove", "context"]),
            text: ExportText,
          }),
        ).check(Schema.isMaxLength(4_096)),
      }),
    ).check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("source-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("summary"),
    summaryKind: Schema.Literals([
      "task",
      "thread",
      "subagent",
      "provider",
      "model",
      "usage",
      "test",
      "pull-request",
    ]),
    title: ExportLabel,
    items: Schema.Array(
      Schema.Struct({
        label: ExportLabel,
        value: Schema.optional(ExportScalar),
        status: Schema.optional(
          Schema.Literals(["neutral", "info", "success", "warning", "danger"]),
        ),
      }),
    ).check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("artifact-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("file-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("preview-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("browser-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("evidence-reference"),
    label: ExportLabel,
    detail: Schema.optional(ExportText),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("dashboard"),
    title: ExportLabel,
    columns: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_DASHBOARD_COLUMNS })),
    ),
    cells: Schema.NonEmptyArray(
      Schema.Struct({
        blockId: boundedToken("CanvasBlockId"),
        span: Schema.optional(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_DASHBOARD_COLUMNS })),
        ),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_DASHBOARD_CELLS)),
    /**
     * The filters a reader sets, from share version 38, as the host worked
     * them out: each filter's column label and the values it offers, and for
     * each chart the filters reach, the index of each point's value in each
     * filter (-1 for a value past the list, which no pick keeps).
     */
    filters: Schema.optional(
      Schema.Struct({
        filters: Schema.NonEmptyArray(
          Schema.Struct({
            label: ExportLabel,
            values: Schema.NonEmptyArray(ExportLabel).check(
              Schema.isMaxLength(CANVAS_SHARE_DASHBOARD_FILTER_MAX_VALUES),
            ),
          }),
        ).check(Schema.isMaxLength(CANVAS_SHARE_DASHBOARD_MAX_FILTERS)),
        charts: Schema.Array(
          Schema.Struct({
            blockId: boundedToken("CanvasBlockId"),
            points: Schema.Array(
              Schema.Array(
                Schema.Int.check(
                  Schema.isBetween({
                    minimum: -1,
                    maximum: CANVAS_SHARE_DASHBOARD_FILTER_MAX_VALUES - 1,
                  }),
                ),
              ).check(Schema.isMaxLength(CANVAS_SHARE_DASHBOARD_MAX_FILTERS)),
            ).check(Schema.isMaxLength(CANVAS_SHARE_DASHBOARD_FILTER_MAX_POINTS)),
          }),
        ).check(Schema.isMaxLength(CANVAS_MAX_DASHBOARD_CELLS)),
      }).check(
        Schema.makeFilter((shared) => {
          const issue = canvasShareDashboardFiltersIssue(shared);
          return issue === undefined ? true : issue;
        }),
      ),
    ),
  }).check(
    Schema.makeFilter((dashboard) =>
      dashboard.filters === undefined ||
      dashboard.filters.charts.every((chart) =>
        dashboard.cells.some((cell) => String(cell.blockId) === String(chart.blockId)),
      )
        ? true
        : "A dashboard's filters reach only charts it places.",
    ),
  ),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("image"),
    alt: ExportNonEmptyText,
    caption: Schema.optional(ExportText),
    /** The picture, from share version 18: one of the document's `images`. */
    imageRef: Schema.optional(CanvasShareImageRef),
    /** What stays in frame when a slide crops it, from share version 23. */
    focus: Schema.optional(CanvasImageFocus),
    /** The aspect a slide draws it at, from share version 23. */
    aspect: Schema.optional(CanvasImageAspect),
  }), // Layout groups carry only block ids and short pane labels, so they leave
  // as the author wrote them; the blocks they name are shared beside them.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("tabs"),
    panes: Schema.Array(
      Schema.Struct({
        label: ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_TABS_LABEL_LENGTH)),
        blockIds: Schema.NonEmptyArray(boundedToken("CanvasBlockId")).check(
          Schema.isMaxLength(128),
        ),
      }),
    ).check(Schema.isMinLength(2), Schema.isMaxLength(CANVAS_MAX_TABS_PANES)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("columns"),
    tracks: Schema.Array(
      Schema.Struct({
        blockIds: Schema.NonEmptyArray(boundedToken("CanvasBlockId")).check(
          Schema.isMaxLength(128),
        ),
      }),
    ).check(
      Schema.isMinLength(CANVAS_MIN_COLUMN_TRACKS),
      Schema.isMaxLength(CANVAS_MAX_COLUMN_TRACKS),
    ),
  }), // A design leaves as its frames: markup, written as the author wrote it,
  // which the viewer draws under the frame policy and nothing else. Its
  // declared images do not leave: an asset names a Project file or an image
  // job, which resolve only under this host's authority, so a shared frame
  // draws a placeholder where one was named.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("design"),
    title: ExportNonEmptyText,
    size: CanvasDesignSize,
    theme: Schema.optional(CanvasDesignTheme),
    brand: Schema.optional(CanvasDesignBrand),
    runsScript: Schema.optional(Schema.Literal(true)),
    /** From share version 24, the kit libraries a running design names. */
    libraries: Schema.optional(
      Schema.Array(CanvasDesignKitLibrary).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(CANVAS_DESIGN_KIT_LIBRARIES.length),
      ),
    ),
    /** From share version 28, the tables and sheets a running design reads. */
    data: Schema.optional(
      Schema.Array(CanvasDesignDataSource).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(CANVAS_MAX_DESIGN_DATA_SOURCES),
      ),
    ),
    styles: Schema.optional(CanvasDesignMarkup),
    frames: Schema.Array(
      Schema.Struct({
        ...CanvasDesignFrame.fields,
        /**
         * From share version 36, a running frame written in JSX as it runs:
         * its markup with each JSX script turned into plain script by the
         * host's pinned transform. A public link runs this in place of `html`.
         */
        runningHtml: Schema.optional(CanvasDesignMarkup),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(CANVAS_MAX_DESIGN_FRAMES)),
    /**
     * From share version 18, the declared images the frames name as
     * `octant-asset:<assetId>`, each one of the document's `images`. A
     * declared image the host could not resolve is not listed and draws as a
     * placeholder.
     */
    assets: Schema.optional(
      Schema.Array(
        Schema.Struct({
          assetId: CanvasDesignAssetId,
          imageRef: CanvasShareImageRef,
        }),
      ).check(Schema.isMaxLength(CANVAS_MAX_DESIGN_ASSETS)),
    ),
  }), // A deck carries references and the presenter's notes never leave, so a
  // shared deck walks its slides without the notes panel. From share version
  // 23 a slide carries its title, takeaway, and layout and the deck its
  // running header and footer, from share version 33 its builds, and from
  // share version 34 a running slide's still; the transition stays behind,
  // because a share moves between slides without motion.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("deck"),
    title: ExportLabel,
    header: Schema.optional(ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_DECK_LABEL_LENGTH))),
    footer: Schema.optional(ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_DECK_LABEL_LENGTH))),
    slides: Schema.Array(
      Schema.Struct({
        slideId: boundedToken("CanvasNodeId"),
        blockId: boundedToken("CanvasBlockId"),
        frameId: Schema.optional(CanvasDesignFrameId),
        variantId: Schema.optional(boundedToken("CanvasMockupVariantId")),
        title: Schema.optional(
          ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_DECK_SLIDE_TITLE_LENGTH)),
        ),
        takeaway: Schema.optional(
          ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_DECK_SLIDE_TAKEAWAY_LENGTH)),
        ),
        layout: Schema.optional(CanvasDeckSlideLayout),
        builds: Schema.optional(
          Schema.Array(CanvasDeckBuild).check(
            Schema.isMinLength(1),
            Schema.isMaxLength(CANVAS_MAX_DECK_BUILDS),
          ),
        ),
        // A slide that shows a design that runs script carries the picture
        // the host took of its running page, from share version 34.
        still: Schema.optional(CanvasShareImageRef),
      }),
    ).check(Schema.isMinLength(2), Schema.isMaxLength(CANVAS_MAX_DECK_SLIDES)),
  }), // A choice leaves as its questions. It carries no answer, and the reader
  // offers no send: a share has no thread to send to.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("choice"),
    prompt: ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_CHOICE_PROMPT_LENGTH)),
    questions: CanvasChoiceQuestions.check(
      Schema.makeFilter(
        (questions) =>
          questions.every(
            (question) =>
              exportTextHasNoSecrets(question.prompt) &&
              question.options.every(
                (option) =>
                  exportTextHasNoSecrets(option.label) &&
                  (option.description === undefined || exportTextHasNoSecrets(option.description)),
              ),
          ),
        { message: "Artifact export questions must not contain secret-bearing text." },
      ),
    ),
    // Sections group and title the questions; like the questions, they leave
    // as text and are checked for secret-bearing words.
    sections: Schema.optional(
      Schema.Array(
        Schema.Struct({
          id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
          title: ExportNonEmptyText.check(
            Schema.isMaxLength(CANVAS_MAX_CHOICE_SECTION_TITLE_LENGTH),
          ),
          intro: Schema.optional(
            ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_CHOICE_SECTION_INTRO_LENGTH)),
          ),
          questionIds: Schema.Array(
            Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
          ).check(Schema.isMinLength(1)),
        }),
      ).check(
        Schema.isMinLength(1),
        Schema.makeFilter(
          (sections) =>
            sections.every(
              (section) =>
                exportTextHasNoSecrets(section.title) &&
                (section.intro === undefined || exportTextHasNoSecrets(section.intro)),
            ),
          { message: "Artifact export sections must not contain secret-bearing text." },
        ),
      ),
    ),
  }), // A flow carries references, not content: the screens it names are shared
  // beside it, and a journaled placement is a number pair, so it leaves whole.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("flow"),
    title: ExportLabel,
    layout: CanvasDiagramLayoutKind,
    annotations: Schema.optional(
      Schema.Array(
        Schema.Struct({
          nodeId: boundedToken("CanvasNodeId"),
          note: boundedNonEmptyText(CANVAS_MAX_FLOW_ANNOTATION_LENGTH),
        }),
      ).check(Schema.isMaxLength(CANVAS_MAX_FLOW_ANNOTATIONS)),
    ),
    screens: Schema.Array(
      Schema.Struct({
        screenId: boundedToken("CanvasNodeId"),
        blockId: boundedToken("CanvasBlockId"),
        variantId: Schema.optional(boundedToken("CanvasMockupVariantId")),
        frameId: Schema.optional(CanvasDesignFrameId),
        x: Schema.optional(Schema.Number),
        y: Schema.optional(Schema.Number),
        positioned: Schema.optional(Schema.Literal(true)),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(CANVAS_MAX_FLOW_SCREENS)),
    edges: Schema.Array(
      Schema.Struct({
        edgeId: boundedToken("CanvasEdgeId"),
        fromScreenId: boundedToken("CanvasNodeId"),
        toScreenId: boundedToken("CanvasNodeId"),
        fromNodeId: Schema.optional(boundedToken("CanvasNodeId")),
        label: Schema.optional(ExportLabel.check(Schema.isMaxLength(CANVAS_MAX_FLOW_LABEL_LENGTH))),
        tone: Schema.optional(CanvasDiagramTone),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_FLOW_EDGES)),
  }), // A video block leaves only its redacted alt text and caption — zero video
  // bytes and no host job ID leave in a share.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("video"),
    alt: ExportNonEmptyText,
    caption: Schema.optional(ExportText),
  }), // A spreadsheet leaves with redacted labels, formulas, and host-recomputed
  // cached scalar values so share viewers never execute expressions.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("spreadsheet"),
    title: ExportLabel,
    sheets: Schema.NonEmptyArray(
      Schema.Struct({
        sheetId: boundedToken("CanvasSpreadsheetSheetId"),
        name: ExportLabel.check(Schema.isMaxLength(40)),
        columns: Schema.NonEmptyArray(
          Schema.Struct({
            id: boundedToken("CanvasTableColumnId"),
            label: ExportLabel,
            type: Schema.Literals(["text", "number", "boolean", "date", "currency", "percent"]),
            format: Schema.optional(CanvasNumberFormat),
            currencyCode: Schema.optional(CanvasSpreadsheetCurrencyCode),
            widthPx: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 48, maximum: 480 })),
            ),
          }),
        ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS)),
        rows: Schema.Array(
          Schema.Struct({
            id: boundedToken("CanvasTableRowId"),
            cells: Schema.Array(
              Schema.Union([
                ExportScalar,
                Schema.Struct({
                  formula: ExportNonEmptyText.check(
                    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_FORMULA_LENGTH),
                  ),
                  cached: Schema.optional(ExportScalar),
                  error: Schema.optional(CanvasSpreadsheetErrorCode),
                }),
              ]),
            ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS)),
          }),
        ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_ROWS)),
        frozenRows: Schema.optional(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        ),
        frozenColumns: Schema.optional(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
        ),
        conditionalFormats: Schema.optional(
          Schema.Array(
            Schema.Struct({
              ruleId: boundedToken("CanvasSpreadsheetRuleId"),
              range: ExportNonEmptyText.check(Schema.isMaxLength(64)),
              predicate: Schema.Literals([
                "gt",
                "gte",
                "lt",
                "lte",
                "eq",
                "neq",
                "between",
                "contains",
                "is-empty",
              ]),
              value: Schema.optional(Schema.Union([Schema.Number, ExportLabel])),
              upperValue: Schema.optional(Schema.Number),
              tone: Schema.Literals(["accent", "success", "warning", "danger"]),
              badge: Schema.optional(ExportLabel.check(Schema.isMaxLength(24))),
            }),
          ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS)),
        ),
        // A summary leaves as the table the host computed: its title, its
        // column headings, one row a group, and the row over every group.
        summaries: Schema.optional(
          Schema.Array(
            Schema.Struct({
              summaryId: boundedToken("CanvasSpreadsheetSummaryId"),
              title: ExportLabel,
              columns: Schema.NonEmptyArray(ExportLabel).check(
                Schema.isMaxLength(
                  CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS + CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
                ),
              ),
              rows: Schema.Array(
                Schema.Array(ExportScalar).check(
                  Schema.isMaxLength(
                    CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS + CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
                  ),
                ),
              ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_ROWS)),
              total: Schema.Array(ExportScalar).check(
                Schema.isMaxLength(
                  CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS + CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
                ),
              ),
            }).check(
              Schema.makeFilter(
                (summary) =>
                  summary.total.length === summary.columns.length &&
                  summary.rows.every((row) => row.length === summary.columns.length),
                { message: "A shared summary's rows each hold one value a column." },
              ),
            ),
          ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SUMMARIES)),
        ),
        cellFormats: Schema.optional(
          Schema.Array(CanvasSpreadsheetCellFormat).check(
            Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CELL_FORMATS),
          ),
        ),
      }).check(
        Schema.makeFilter((sheet) => {
          const issue = canvasSpreadsheetCellFormatsIssue(sheet);
          return issue === undefined ? true : issue;
        }),
      ),
    ).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SHEETS)),
  }),
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("map"),
    title: Schema.optional(ExportNonEmptyText.check(Schema.isMaxLength(160))),
    subtitle: Schema.optional(ExportNonEmptyText.check(Schema.isMaxLength(160))),
    center: Schema.optional(CanvasMapCoordinate),
    zoom: Schema.optional(
      Schema.Int.check(
        Schema.isBetween({ minimum: CANVAS_MIN_MAP_ZOOM, maximum: CANVAS_MAX_MAP_ZOOM }),
      ),
    ),
    markers: Schema.Array(
      Schema.Struct({
        markerId: boundedToken("CanvasNodeId"),
        label: ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_MAP_LABEL_LENGTH)),
        lat: Schema.Number.check(
          Schema.makeFilter(
            (value) =>
              Number.isFinite(value) &&
              value >= -CANVAS_MAX_MAP_LATITUDE &&
              value <= CANVAS_MAX_MAP_LATITUDE,
            { message: "Map marker latitude must be a finite Web Mercator coordinate." },
          ),
        ),
        lng: Schema.Number.check(
          Schema.makeFilter((value) => Number.isFinite(value) && value >= -180 && value <= 180, {
            message: "Map marker longitude must be a finite coordinate between -180 and 180.",
          }),
        ),
        order: Schema.optional(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_MAP_MARKERS })),
        ),
        note: Schema.optional(
          ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_MAP_NOTE_LENGTH)),
        ),
        tone: Schema.optional(Schema.Literals(["neutral", "info", "success", "warning", "danger"])),
        category: Schema.optional(ExportNonEmptyText.check(Schema.isMaxLength(32))),
      }),
    ).check(Schema.isMaxLength(CANVAS_MAX_MAP_MARKERS)),
    routes: Schema.optional(
      Schema.Array(
        Schema.Struct({
          routeId: boundedToken("CanvasEdgeId"),
          label: Schema.optional(
            ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_MAP_LABEL_LENGTH)),
          ),
          points: Schema.optional(
            Schema.Array(CanvasMapCoordinate).check(
              Schema.isMinLength(2),
              Schema.isMaxLength(CANVAS_MAX_MAP_ROUTE_POINTS),
            ),
          ),
          markerIds: Schema.optional(
            Schema.Array(boundedToken("CanvasNodeId")).check(
              Schema.isMinLength(2),
              Schema.isMaxLength(CANVAS_MAX_MAP_MARKERS),
            ),
          ),
          style: Schema.optional(CanvasMapRouteStyle),
          tone: Schema.optional(
            Schema.Literals(["neutral", "info", "success", "warning", "danger"]),
          ),
          distanceLabel: Schema.optional(
            ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_MAP_METRIC_LENGTH)),
          ),
          durationLabel: Schema.optional(
            ExportNonEmptyText.check(Schema.isMaxLength(CANVAS_MAX_MAP_METRIC_LENGTH)),
          ),
        }),
      ).check(Schema.isMaxLength(CANVAS_MAX_MAP_ROUTES)),
    ),
    height: Schema.optional(
      Schema.Int.check(
        Schema.isBetween({ minimum: CANVAS_MIN_MAP_HEIGHT, maximum: CANVAS_MAX_MAP_HEIGHT }),
      ),
    ),
  }), // A shared whiteboard is the live block as it stands: positions, closed
  // sets, and bounded text, none of which resolves against the host. The share
  // policy runs the secret filter over its text.
  Schema.Struct({
    ...exportBlockFields,
    kind: Schema.Literal("whiteboard"),
    title: Schema.optional(ExportNonEmptyText.check(Schema.isMaxLength(160))),
    items: Schema.NonEmptyArray(CanvasWhiteboardItem).check(
      Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_ITEMS),
    ),
    connectors: Schema.optional(
      Schema.Array(CanvasWhiteboardConnector).check(
        Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_CONNECTORS),
      ),
    ),
    sections: Schema.optional(
      Schema.Array(CanvasWhiteboardSection).check(
        Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_SECTIONS),
      ),
    ),
  }),
]);
export type CanvasStaticExportBlock = typeof CanvasStaticExportBlock.Type;

export const CanvasStaticExportDocument = Schema.Struct({
  schemaVersion: CanvasShareSchemaVersion,
  kind: Schema.Literal("canvas-static-export-document"),
  exportId: CanvasExportId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  exportedAt: UtcTimestamp,
  title: boundedNonEmptyText(256).check(
    Schema.makeFilter((value) => isCanvasShareSafeText(value), {
      message: "Artifact export document titles must not contain secrets or host paths.",
    }),
  ),
  channel: Schema.Literals(["static-export", "authenticated-snapshot"]),
  sharingEnabled: Schema.Literal(true),
  provenance: CanvasRedactedProvenance,
  sourceManifest: Schema.Array(CanvasStaticExportSourceEntry).check(Schema.isMaxLength(128)),
  /**
   * Blocks are restricted to the sanitized first-party export union. Unknown
   * kinds, future schema versions, and source-bound authority fields fail closed.
   */
  blocks: Schema.Array(CanvasStaticExportBlock).check(Schema.isMaxLength(128)),
  /** The images the blocks display, from share version 18. */
  images: Schema.optional(
    Schema.Array(CanvasShareImageEntry).check(Schema.isMaxLength(CANVAS_SHARE_MAX_IMAGES)),
  ),
  /** The Canvas's look, from share version 22. */
  look: Schema.optional(CanvasDesignBrand),
  /** The document's header, figures, and notes, from share version 25. */
  document: Schema.optional(CanvasShareDocumentSetup),
  threatModelId: Schema.Literals([
    "canvas-share-static-export-v1",
    "canvas-share-authenticated-snapshot-v1",
  ]),
})

  .check(
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_IMAGES_SCHEMA_VERSION ||
        !carriesShareImages(document),
      { message: "Shared images require artifact share version 18." },
    ),
    Schema.makeFilter((document) => canvasShareImagesAreConsistent(document), {
      message:
        "A share's images must each be named by a block, match their length, and fit the image budget.",
    }),
    Schema.makeFilter((document) => canvasShareLookIsAdmitted(document, document.schemaVersion), {
      message:
        "A share's look must name its scheme, and a look or a brand that names its scheme or a bundled face requires artifact share version 22.",
    }),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION ||
        document.document === undefined,
      { message: "A shared document header, figures, or notes require artifact share version 25." },
    ), // Same version gate as the live definition: mockup blocks are declared by
    // share version 2, which accompanies Canvas schema version 3. A v1
    // document carrying one is refused at decode, not partially rendered.
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_MOCKUP_SCHEMA_VERSION ||
        !document.blocks.some((block) => block.kind === "mockup"),
      { message: "Mockup blocks require artifact share version 2." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_VISUALS_SCHEMA_VERSION ||
        !document.blocks.some(exportBlockUsesVisuals),
      {
        message:
          "Treemap, heatmap, and bar-list blocks, number formats on charts and table columns, table column displays, and a board's own layout require artifact share version 3.",
      },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_COMPARISON_MATRIX_SCHEMA_VERSION ||
        !document.blocks.some((block) => block.kind === "comparison-matrix"),
      { message: "Comparison matrix blocks require artifact share version 4." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_MATH_SCHEMA_VERSION ||
        !document.blocks.some((block) => block.kind === "math"),
      { message: "Math blocks require artifact share version 5." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_MOCKUP_CATALOG_SCHEMA_VERSION ||
        !document.blocks.some(canvasMockupUsesCatalog),
      { message: "A mockup that uses the catalog requires artifact share version 6." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_FLOW_CHARTS_SCHEMA_VERSION ||
        !document.blocks.some(canvasChartUsesFlowTypes),
      { message: "Funnel, radar, and sankey charts require artifact share version 7." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_DASHBOARD_SCHEMA_VERSION ||
        !document.blocks.some((block) => block.kind === "dashboard"),
      { message: "Dashboard blocks require artifact share version 8." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION ||
        !document.blocks.some(
          (block) =>
            isCanvasLayoutGroup(block) ||
            canvasDiagramUsesStyles(block) ||
            canvasPlanUsesGantt(block),
        ),
      {
        message:
          "Tabs, columns, diagram edge styles and tones, group tones, and the plan's Gantt view require artifact share version 9.",
      },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_FRAMES_SCHEMA_VERSION ||
        !document.blocks.some((block) => block.kind === "design"),
      { message: "Design frames require artifact share version 10." },
    ),
    Schema.makeFilter(
      (document) =>
        document.schemaVersion >= CANVAS_SHARE_DESIGN_FIELDS_SCHEMA_VERSION ||
        !document.blocks.some(
          (block) => canvasDesignUsesDesignFields(block) || canvasDiagramUsesRichFields(block),
        ),
      {
        message:
          "Brand tokens and diagram icons, details, and nested groups require artifact share version 11.",
      },
    ),
    Schema.makeFilter(
      (document) =>
        (document.schemaVersion >= CANVAS_SHARE_FLOW_SCHEMA_VERSION ||
          !document.blocks.some((block) => block.kind === "flow")) &&
        (document.schemaVersion >= CANVAS_SHARE_MOCKUP_LIBRARY_SCHEMA_VERSION ||
          !document.blocks.some((block) => canvasMockupUsesLibrary(block))) &&
        (document.schemaVersion >= CANVAS_SHARE_DECK_SCHEMA_VERSION ||
          !document.blocks.some((block) => block.kind === "deck")) &&
        (document.schemaVersion >= CANVAS_SHARE_FLOW_ANNOTATIONS_SCHEMA_VERSION ||
          !document.blocks.some((block) => canvasFlowUsesAnnotations(block))) &&
        (document.schemaVersion >= CANVAS_SHARE_CHOICE_SCHEMA_VERSION ||
          !document.blocks.some((block) => block.kind === "choice")) &&
        (document.schemaVersion >= CANVAS_SHARE_DECISION_FORM_SCHEMA_VERSION ||
          !document.blocks.some((block) => canvasChoiceUsesDecisionForm(block))) &&
        (document.schemaVersion >= CANVAS_SHARE_ARTIFACTS_WORKSPACE_SCHEMA_VERSION ||
          !document.blocks.some(
            (block) => block.kind === "video" || block.kind === "spreadsheet",
          )) &&
        (document.schemaVersion >= CANVAS_SHARE_MAP_SCHEMA_VERSION ||
          !document.blocks.some((block) => block.kind === "map")),
      {
        message:
          "Flow blocks require artifact share version 12, the mockup library requires artifact share version 13, a deck block requires artifact share version 14, flow callouts require artifact share version 15, a choice block requires artifact share version 16, a decision form's sections and notes require artifact share version 17, video or spreadsheet blocks require artifact share version 19, and map blocks require artifact share version 21.",
      },
    ),
    Schema.makeFilter(
      (document) => canvasShareDeckKitIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_DECK_KIT_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareRunningKitIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_RUNNING_KIT_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareReactPrototypesIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_REACT_PROTOTYPES_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareWhiteboardIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_WHITEBOARD_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareDesignDataIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_DESIGN_DATA_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareChangeChartsIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_CHANGE_CHARTS_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareChartStoriesIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_CHART_STORY_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareSheetSummariesIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_SHEET_SUMMARIES_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareWhiteboardImagesIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_WHITEBOARD_IMAGES_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareDeckBuildsIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_DECK_BUILDS_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareRunningSlidesIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_RUNNING_SLIDES_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareRevealKitIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_REVEAL_KIT_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareJsxScriptIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_JSX_SCRIPT_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareSheetCellFormatsIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_SHEET_CELL_FORMATS_REQUIREMENT },
    ),
    Schema.makeFilter(
      (document) => canvasShareDashboardFiltersIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_DASHBOARD_FILTERS_REQUIREMENT },
    ),
    Schema.makeFilter((document) => canvasShareDashboardFiltersFitCharts(document.blocks), {
      message: "A dashboard's filters reach only charts the share holds, point for point.",
    }),
    Schema.makeFilter(
      (document) => canvasShareSheetRowsIsAdmitted(document.blocks, document.schemaVersion),
      { message: CANVAS_SHARE_SHEET_ROWS_REQUIREMENT },
    ),
  );

/**
 * Whether a share's blocks fit its version: a frame's JSX carried as plain
 * script needs share version 36, and is carried only beside the JSX it stands
 * for, in a design that runs script, holding no JSX itself.
 */
export function canvasShareJsxScriptIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return blocks.every(
    (block) =>
      block.kind !== "design" ||
      block.frames.every(
        (frame) =>
          frame.runningHtml === undefined ||
          (shareSchemaVersion >= CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION &&
            block.runsScript === true &&
            canvasDesignMarkupHasJsx(frame.html) &&
            !canvasDesignMarkupHasJsx(frame.runningHtml)),
      ),
  );
}

/** Whether a share's blocks fit its version: reveal.js from the kit needs share version 35. */
export function canvasShareRevealKitIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION ||
    !blocks.some((block) => block.kind === "design" && block.libraries?.includes("reveal") === true)
  );
}

/**
 * Whether a share's blocks fit its version: a slide that shows a design that
 * runs script, and a slide's still, need share version 34.
 */
export function canvasShareRunningSlidesIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  if (shareSchemaVersion >= CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION) return true;
  const running = new Set(
    blocks
      .filter((block) => block.kind === "design" && block.runsScript === true)
      .map((block) => String(block.blockId)),
  );
  return !blocks.some(
    (block) =>
      block.kind === "deck" &&
      block.slides.some((slide) => slide.still !== undefined || running.has(String(slide.blockId))),
  );
}

/** Whether a share's blocks fit its version: a slide's builds need share version 33. */
export function canvasShareDeckBuildsIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION ||
    !blocks.some(
      (block) => block.kind === "deck" && block.slides.some((slide) => slide.builds !== undefined),
    )
  );
}

/** Whether a block carries the rows behind it, which share version 39 introduced. */
export function canvasShareBlockCarriesSheetRows(block: CanvasStaticExportBlock): boolean {
  return (block.kind === "metric" || block.kind === "table") && block.sheetRows !== undefined;
}

/** Whether a share's blocks fit its version: the rows behind a reading need share version 39. */
export function canvasShareSheetRowsIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION ||
    !blocks.some(canvasShareBlockCarriesSheetRows)
  );
}

/**
 * Why a shared dashboard's filters do not hold together, or undefined when
 * they do: each chart lists each point's value once for every filter, as an
 * index the filter lists, and names a chart once.
 */
export function canvasShareDashboardFiltersIssue(shared: {
  readonly filters: ReadonlyArray<{ readonly values: ReadonlyArray<string> }>;
  readonly charts: ReadonlyArray<{
    readonly blockId: string;
    readonly points: ReadonlyArray<ReadonlyArray<number>>;
  }>;
}): string | undefined {
  const named = new Set<string>();
  for (const chart of shared.charts) {
    if (named.has(String(chart.blockId))) return "A dashboard's filters name each chart once.";
    named.add(String(chart.blockId));
    for (const point of chart.points) {
      if (point.length !== shared.filters.length) {
        return "Each point of a filtered chart holds one value for every filter.";
      }
      if (point.some((index, filter) => index >= (shared.filters[filter]?.values.length ?? 0))) {
        return "A filtered point names a value its filter lists.";
      }
    }
  }
  return undefined;
}

/** Whether a share's blocks fit its version: a dashboard's filters need share version 38. */
export function canvasShareDashboardFiltersIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION ||
    !blocks.some((block) => block.kind === "dashboard" && block.filters !== undefined)
  );
}

/**
 * Whether each chart a shared dashboard's filters reach is a chart the share
 * holds, with as many points in every series as the filters name.
 */
export function canvasShareDashboardFiltersFitCharts(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
): boolean {
  const charts = new Map(
    blocks.flatMap((block) =>
      block.kind === "chart" ? [[String(block.blockId), block] as const] : [],
    ),
  );
  return blocks.every(
    (block) =>
      block.kind !== "dashboard" ||
      block.filters === undefined ||
      block.filters.charts.every((reached) => {
        const chart = charts.get(String(reached.blockId));
        return (
          chart !== undefined &&
          chart.series.every((series) => series.points.length === reached.points.length)
        );
      }),
  );
}

/** Whether a share's blocks fit its version: a format on a range of cells needs share version 37. */
export function canvasShareSheetCellFormatsIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION ||
    !blocks.some(canvasSpreadsheetUsesCellFormats)
  );
}

/** Whether a share's blocks fit its version: a picture on a board needs share version 32. */
export function canvasShareWhiteboardImagesIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION ||
    !blocks.some(canvasWhiteboardPlacesImages)
  );
}

/** Whether a share's blocks fit its version: a sheet's summaries need share version 31. */
export function canvasShareSheetSummariesIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION ||
    !blocks.some(
      (block) =>
        block.kind === "spreadsheet" && block.sheets.some((sheet) => sheet.summaries !== undefined),
    )
  );
}

/** Whether a share's blocks fit its version: a chart's data story needs share version 30. */
export function canvasShareChartStoriesIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION ||
    !blocks.some(canvasChartTellsStory)
  );
}

/** Whether a share's blocks fit its version: a waterfall, bullet, or slope chart needs share version 29. */
export function canvasShareChangeChartsIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION ||
    !blocks.some(canvasChartUsesChangeTypes)
  );
}

/** Whether a share's blocks fit its version: a running design's brand or libraries need share version 24. */
export function canvasShareRunningKitIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION ||
    !blocks.some(
      (block) =>
        block.kind === "design" &&
        (block.libraries !== undefined || (block.runsScript === true && block.brand !== undefined)),
    )
  );
}

/** Whether a share's blocks fit its version: a design that reads data needs share version 28. */
export function canvasShareDesignDataIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION ||
    !blocks.some((block) => block.kind === "design" && block.data !== undefined)
  );
}

/** Whether a share's blocks fit its version: a whiteboard needs share version 27. */
export function canvasShareWhiteboardIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION ||
    !blocks.some((block) => block.kind === "whiteboard")
  );
}

/** Whether a share's blocks fit its version: React from the kit needs share version 26. */
export function canvasShareReactPrototypesIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION ||
    !blocks.some((block) => block.kind === "design" && block.libraries?.includes("react") === true)
  );
}

/** Whether a share's blocks fit its version: the deck kit needs share version 23. */
export function canvasShareDeckKitIsAdmitted(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  shareSchemaVersion: number,
): boolean {
  return (
    shareSchemaVersion >= CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION ||
    !blocks.some(
      (block) =>
        canvasShareBlockUsesDeckKit(block) || canvasShareBlockShowsNewSlideKind(block, blocks),
    )
  );
}

/** Whether a shared block carries a field share version 23 introduced. */
export function canvasShareBlockUsesDeckKit(block: CanvasStaticExportBlock): boolean {
  if (block.kind === "image") return block.focus !== undefined || block.aspect !== undefined;
  if (block.kind !== "deck") return false;
  return (
    block.header !== undefined ||
    block.footer !== undefined ||
    block.slides.some(
      (slide) =>
        slide.title !== undefined || slide.takeaway !== undefined || slide.layout !== undefined,
    )
  );
}

const SHARE_LEGACY_SLIDE_KINDS: ReadonlySet<string> = new Set(CANVAS_DECK_LEGACY_SLIDE_KINDS);

/** Whether a shared deck shows a block of a kind decks learned at share version 23. */
function canvasShareBlockShowsNewSlideKind(
  block: CanvasStaticExportBlock,
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
): boolean {
  if (block.kind !== "deck") return false;
  const kinds = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate.kind]));
  return block.slides.some((slide) => {
    const kind = kinds.get(String(slide.blockId));
    return kind !== undefined && !SHARE_LEGACY_SLIDE_KINDS.has(kind);
  });
}
export type CanvasStaticExportDocument = typeof CanvasStaticExportDocument.Type;

/**
 * Whether a share's look and its designs' brands fit its share version: a
 * look must name its scheme (a design system that names none is not carried),
 * and a look, or a design brand using the look fields, needs share version 22.
 */
export function canvasShareLookIsAdmitted(
  document: {
    readonly look?: Readonly<Record<string, string>> | undefined;
    readonly blocks: ReadonlyArray<CanvasStaticExportBlock>;
  },
  shareSchemaVersion: number,
): boolean {
  if (document.look !== undefined && canvasBrandScheme(document.look) === undefined) return false;
  if (shareSchemaVersion >= CANVAS_SHARE_LOOKS_SCHEMA_VERSION) return true;
  return (
    document.look === undefined &&
    !document.blocks.some(
      (block) => block.kind === "design" && canvasBrandUsesLookFields(block.brand),
    )
  );
}

/** Whether a shared block uses a kind or field introduced at share version 3. */
function exportBlockUsesVisuals(block: CanvasStaticExportBlock): boolean {
  switch (block.kind) {
    case "treemap":
    case "heatmap":
    case "bar-list":
      return true;
    case "chart":
      return block.format !== undefined;
    case "table":
      return block.columns.some(
        (column) => column.format !== undefined || column.display !== undefined,
      );
    case "diagram":
      return (
        block.layout !== undefined || block.nodes.some((node) => node.positioned !== undefined)
      );
    default:
      return false;
  }
}

export const CanvasStaticExportReceipt = Schema.Struct({
  schemaVersion: CanvasShareSchemaVersion,
  kind: Schema.Literal("canvas-static-export-receipt"),
  exportId: CanvasExportId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  exportedAt: UtcTimestamp,
  channel: CanvasShareChannel,
  document: CanvasStaticExportDocument,
  /** Validated dual-consent evidence retained for the operator receipt. */
  consent: CanvasShareConsent,
  /** Optional operator note preserved from the explicit export request. */
  note: Schema.optional(
    boundedNonEmptyText(512).check(
      Schema.makeFilter((value) => exportTextHasNoSecrets(value), {
        message: "Artifact export notes must not contain secret-bearing or host-path text.",
      }),
    ),
  ),
})

  .check(
    Schema.makeFilter(
      (receipt) =>
        receipt.channel === "static-export" &&
        receipt.document.channel === "static-export" &&
        receipt.document.threatModelId === "canvas-share-static-export-v1",
      {
        message:
          "Artifact static export receipts must embed only static-export documents and threat models.",
      },
    ),
  );
export type CanvasStaticExportReceipt = typeof CanvasStaticExportReceipt.Type;

export const decodeCanvasStaticExportRequest = Schema.decodeUnknownSync(
  CanvasStaticExportRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasStaticExportDocument = Schema.decodeUnknownSync(
  CanvasStaticExportDocument,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasStaticExportReceipt = Schema.decodeUnknownSync(
  CanvasStaticExportReceipt,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasShareConsent = Schema.decodeUnknownSync(
  CanvasShareConsent,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasStaticExportBlock = Schema.decodeUnknownSync(
  CanvasStaticExportBlock,
  STRICT_DECODE_OPTIONS,
);

/** Helper retained for policy tests that need to re-decode a local definition. */
export function decodeCanvasDefinitionForShare(value: unknown): CanvasDefinition {
  return decodeCanvasDefinition(value);
}

export type { CanvasActor, CanvasBlock, CanvasVersion };
