import { FolderBoundRoute } from "./threadRoute";
import { THREAD_ROUTE } from "./threadProtocol";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import {
  CanvasActor,
  CanvasBlockId,
  CanvasDesignComponentId,
  CanvasDesignFrameId,
  CanvasEdgeId,
  CanvasId,
  CanvasNodeId,
  CanvasSchemaVersion,
  CanvasSourceId,
  CanvasTableRowId,
  CanvasVersionCheckpoint,
  CanvasVersionId,
} from "./canvasIdentity";
import { CanvasActionBlock } from "./canvasActionBlock";
import {
  CanvasPresentation,
  CanvasSourceManifest,
  CanvasSourceManifestEntry,
  CanvasSourceVersion,
} from "./canvasCardFields";

export * from "./canvasBrand";
export * from "./canvasCardFields";
export * from "./canvasIdentity";
import { CanvasDesignBrand, canvasBrandUsesLookFields } from "./canvasBrand";
import { ThreadId } from "./threadId";
import { HostId } from "./host";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId } from "./providers";
import { ImageArtifactId } from "./imageGeneration";
import { VideoJobId } from "./videoGeneration";
import { BrowserCaptureId } from "./browserAutomation";
import { CanvasChoiceQuestions } from "./questionnaire";

const strict = { parseOptions: { onExcessProperty: "error" as const } };

// Canvas wire contracts are deliberately versioned independently from event
// envelopes. A decoder must reject a future version until its renderer and
// policy have been reviewed together. The current schema version is declared
// in `canvasIdentity.ts`: version 3 added the mockup block, version 4 the
// thread presentation, version 5 the treemap block, version 6 the heatmap
// block, version 7 the ranked bar-list block, version 8 the
// entity-relationship, swimlane, and mind map diagram kinds, version 9 the
// design block, version 10 the comparison matrix, version 11 the math
// block, version 12 the mockup catalog, version 13 the stable table row
// id, version 14 the funnel, radar, and sankey chart types, version 15 the
// dashboard layout block, version 16 the design document size and workspace
// theme, version 17 a design's declared image assets, version 18 a design
// that runs script, version 19 the tabs and columns layout groups, diagram
// styles, and the plan's Gantt view, version 20 a Chat Canvas owned by
// its thread rather than a memory Project, and version 21 design frame notes,
// brand tokens, captured-page assets, and diagram node icons, details, and
// nested groups, which the
// definition filters below admit only under those declared versions.

// These are renderer-facing aggregate limits. Per-field structural limits are
// also applied below; the domain policy re-checks the aggregate values before
// any definition can reach a renderer or persistence service.
export const CANVAS_MAX_DEPTH = 8;
export const CANVAS_MAX_BLOCKS = 128;
export const CANVAS_MAX_TEXT_BYTES = 256 * 1024;
export const CANVAS_MAX_TABLE_ROWS = 1_024;
export const CANVAS_MAX_SERIES = 64;
export const CANVAS_MAX_DIAGRAM_NODES = 512;
export const CANVAS_MAX_DIAGRAM_EDGES = 1_024;
export const CANVAS_MAX_DIAGRAM_GROUPS = 64;
export const CANVAS_MAX_IMAGES = 64;
export const CANVAS_MAX_VIDEOS = 16;
export const CANVAS_MAX_SPREADSHEET_SHEETS = 12;
export const CANVAS_MAX_SPREADSHEET_COLUMNS = 52;
export const CANVAS_MAX_SPREADSHEET_ROWS = 1_000;
export const CANVAS_MAX_SPREADSHEET_CELLS = 10_000;
export const CANVAS_MAX_SPREADSHEET_FORMULA_LENGTH = 512;
export const CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS = 16;
export const CANVAS_MAX_SPREADSHEET_VALIDATION_VALUES = 64;
export const CANVAS_MAX_SPREADSHEET_DATA_BARS = 8;
export const CANVAS_MAX_SPREADSHEET_NAMES = 32;
export const CANVAS_MAX_SPREADSHEET_NAME_LENGTH = 40;
export const CANVAS_MAX_SPREADSHEET_SUMMARIES = 4;
export const CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS = 2;
export const CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES = 8;
export const CANVAS_MAX_SPREADSHEET_CELL_FORMATS = 32;
export const CANVAS_MAX_FLOW_SCENARIOS = 12;
export const CANVAS_MAX_DIRECTIONS = 16;
export const CANVAS_MAX_PAYLOAD_BYTES = 1024 * 1024;
export const CANVAS_MAX_TABLE_COLUMNS = 64;
export const CANVAS_MAX_CHART_POINTS = 2_048;
export const CANVAS_MAX_TIMELINE_ITEMS = 512;
export const CANVAS_MAX_DIFF_HUNKS = 128;
export const CANVAS_MAX_DIFF_LINES = 4_096;
export const CANVAS_MAX_SUMMARY_ITEMS = 128;
export const CANVAS_MAX_TEXT_LENGTH = 32_768;
export const CANVAS_MAX_PLAN_PHASES = 32;
export const CANVAS_MAX_PLAN_TASKS = 256;
export const CANVAS_MAX_PLAN_TASK_DEPENDENCIES = 16;
export const CANVAS_MAX_PLAN_TASK_SOURCES = 8;
// A mockup is one screen, or a few states of it side by side. Version 3 held a
// single screen of 64 nodes at most six deep; the version-12 catalog adds
// layout containers (stack, row, grid), which cost a level each, and variants,
// which share the node budget, so a document declaring version 12 gets a
// deeper and larger tree. An older document keeps the older bounds.
export const CANVAS_MOCKUP_LEGACY_MAX_DEPTH = 6;
export const CANVAS_MOCKUP_LEGACY_MAX_NODES = 64;
export const CANVAS_MAX_MOCKUP_DEPTH = 8;
export const CANVAS_MAX_MOCKUP_NODES = 160;
export const CANVAS_MAX_MOCKUP_TEXT_LENGTH = 120;
export const CANVAS_MAX_MOCKUP_NOTE_LENGTH = 240;
export const CANVAS_MAX_MOCKUP_VARIANTS = 4;
export const CANVAS_MAX_MOCKUP_ANNOTATIONS = 12;
// A chart's callouts point at the few readings the story is about; past a
// dozen they cover the line they explain.
export const CANVAS_MAX_CHART_NOTES = 12;
export const CANVAS_MAX_CHART_NOTE_LENGTH = 40;
export const CANVAS_MAX_CHART_TITLE_LENGTH = 160;
// A reference line is a budget, a target, or a limit the readings are judged
// against. Past four, their labels crowd the top of the plot and the reader
// stops knowing which line a bar crossed.
export const CANVAS_MAX_CHART_REFERENCE_LINES = 4;
export const CANVAS_MAX_CHART_REFERENCE_LABEL_LENGTH = 40;
// A unit follows every reading ("ms", "req/s", "MB"), so it is a symbol, not a phrase.
export const CANVAS_MAX_CHART_UNIT_LENGTH = 16;
// An image's title names what the picture shows in a line; its badge is a
// status or a severity, a word or two.
export const CANVAS_MAX_IMAGE_TITLE_LENGTH = 120;
export const CANVAS_MAX_IMAGE_BADGE_LENGTH = 32;
// A mockup table shows what a table holds, not its data: a few columns and a
// handful of rows are enough to read the shape.
export const CANVAS_MAX_MOCKUP_TABLE_COLUMNS = 6;
export const CANVAS_MAX_MOCKUP_TABLE_ROWS = 8;
export const CANVAS_MAX_MOCKUP_GRID_COLUMNS = 4;
export const CANVAS_MOCKUP_MIN_FRAME_EDGE = 240;
export const CANVAS_MOCKUP_MAX_FRAME_EDGE = 2_560;
export const CANVAS_MAX_TREEMAP_LEAVES = 4_096;
export const CANVAS_MAX_TREEMAP_DEPTH = 8;
export const CANVAS_MAX_TREEMAP_MEASURES = 8;
export const CANVAS_MAX_TREEMAP_LABEL_LENGTH = 120;
export const CANVAS_MAX_HEATMAP_ROWS = 256;
export const CANVAS_MAX_HEATMAP_COLUMNS = 256;
export const CANVAS_MAX_HEATMAP_CELLS = 16_384;
// Up to three years of days, leap days included, so a calendar heatmap can
// show a year of daily readings and a multi-year view without a silent
// truncation.
export const CANVAS_MAX_HEATMAP_DAYS = 3 * 366;
export const CANVAS_MAX_HEATMAP_NOTE_LENGTH = 120;
export const CANVAS_MAX_DESIGN_FRAMES = 24;
// A frame, and the shared stylesheet, hold one whole screen: a running app
// window at 1440x900 puts its sidebar, panes, tabs, and its script in one
// frame, and a finished one ran past the old 32 KiB. 64 KiB holds that with
// room. The 256 KiB text budget still bounds the design as a whole (about
// three frames this large, or many smaller screens).
export const CANVAS_MAX_DESIGN_MARKUP_LENGTH = 65_536;
// Speaker or screen notes are prose a presenter reads, not markup: a page of
// text per frame.
export const CANVAS_MAX_DESIGN_NOTES_LENGTH = 2_000;
// A flow places screens, not copies, so its budgets are small references: as
// many screens as a design may hold frames, and four links per screen.
export const CANVAS_MAX_FLOW_SCREENS = 24;
export const CANVAS_MAX_FLOW_EDGES = 96;
// An edge label says what the transition is ("Run search"), not a sentence.
export const CANVAS_MAX_FLOW_LABEL_LENGTH = 80;
// A reusable component is a small fixed subtree: few definitions, each small,
// and their nodes count against the block's own node budget as well.
export const CANVAS_MAX_MOCKUP_DEFINITIONS = 8;
export const CANVAS_MAX_MOCKUP_DEFINITION_NODES = 24;
// A deck is an ordered set of references, so its budget is small: as many
// slides as a design may hold frames.
export const CANVAS_MAX_DECK_SLIDES = 24;
// A flow's callouts are the author's shortest notes, like a mockup's.
export const CANVAS_MAX_FLOW_ANNOTATIONS = 12;
export const CANVAS_MAX_FLOW_ANNOTATION_LENGTH = 240;
// A diagram node's detail is a subtitle under its label, not a paragraph.
export const CANVAS_MAX_DIAGRAM_DETAIL_LENGTH = 120;
// A group inside a group inside a group: deeper boundaries stop reading as
// zones and start reading as noise.
export const CANVAS_MAX_DIAGRAM_GROUP_DEPTH = 3;
// A design shows a few real pictures: a screenshot in a phone frame, a hero
// image, a team photo. The host reads and inlines every declared image each
// time the design is drawn, so the count and bytes are bounded per design.
// The design budget keeps one design's resolved images, base64-encoded in a
// JSON response, inside the 8 MiB a paired remote client's gateway forwards.
export const CANVAS_MAX_DESIGN_ASSETS = 12;
export const CANVAS_DESIGN_ASSET_MAX_BYTES = 3 * 1024 * 1024;
export const CANVAS_DESIGN_ASSETS_MAX_BYTES = 5 * 1024 * 1024;
export const CANVAS_MAX_DESIGN_FONTS = 8;
export const CANVAS_MAX_DESIGN_FONT_FACES_PER_FAMILY = 16;
export const CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES =
  CANVAS_MAX_DESIGN_FONTS * CANVAS_MAX_DESIGN_FONT_FACES_PER_FAMILY;
export const CANVAS_DESIGN_FONT_MAX_BYTES = 512 * 1024;
export const CANVAS_DESIGN_FONTS_MAX_BYTES = 2 * 1024 * 1024;
/**
 * How frame markup and styles name a declared asset, in `src`, `srcset`, a CSS
 * `url()`, or an `image-set()` candidate: `octant-asset:hero`. The renderer
 * replaces each reference with the resolved image before the page is drawn.
 */
export const CANVAS_DESIGN_ASSET_SCHEME = "octant-asset:";
// A ranked list is read, not scrolled: the cap is what keeps a "hottest files"
// list from becoming the whole repository. The renderer shows a shorter top N
// and offers Show all up to this bound.
export const CANVAS_MAX_BAR_LIST_ROWS = 500;
// A metric sparkline is a glance at a recent trend, not a chart: a quarter of
// readings at a sample a day is enough, and past that the line is a smear.
export const CANVAS_MAX_METRIC_SPARKLINE_POINTS = 256;
// An entity-relationship entity is a table row set: a schema large enough to
// read still fits beside its neighbours, and past this the picture is a wall.
export const CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY = 64;
// Swimlane lanes are few and ordered; a process with more stages than this is
// a workflow chart, not a lane diagram.
export const CANVAS_MAX_SWIMLANE_LANES = 32;
// A mind map note is a remark beside a topic, not a paragraph; the cap keeps
// the tree readable when every node carries one.
export const CANVAS_MAX_MINDMAP_NOTE_LENGTH = 240;
// A comparison matrix is read across: a dozen options is already a wide table
// at phone width, and four dozen criteria is a long review. Past these the
// decision wants splitting, not a wider grid.
export const CANVAS_MAX_MATRIX_OPTIONS = 12;
export const CANVAS_MAX_MATRIX_CRITERIA = 48;
export const CANVAS_MAX_MATRIX_CELLS = CANVAS_MAX_MATRIX_OPTIONS * CANVAS_MAX_MATRIX_CRITERIA;
// A cell's text is a short reading ("EU only", "beta"); the reasoning behind it
// is a note, which is longer and is listed under the matrix.
export const CANVAS_MAX_MATRIX_CELL_TEXT_LENGTH = 120;
export const CANVAS_MAX_MATRIX_NOTE_LENGTH = 280;
// Weights are relative; a hundred is room for percentages without inviting
// figures whose size says nothing the ratio does not.
export const CANVAS_MAX_MATRIX_WEIGHT = 100;
// A formula is math markup someone reads, not a typeset paper: a thousand
// characters holds a long derivation line or a small aligned system. A
// paragraph with inline formulas is prose, so its runs share one budget the
// domain policy checks, and past these the reasoning wants several blocks.
export const CANVAS_MAX_MATH_SOURCE_LENGTH = 1_000;
export const CANVAS_MAX_MATH_RUNS = 48;
export const CANVAS_MAX_MATH_PARAGRAPH_LENGTH = 4_000;
export const CANVAS_MAX_MATH_CAPTION_LENGTH = 240;
// A funnel is read stage by stage down one column: a dozen and a half stages
// is already a long process, and past that the drop-off between neighbours is
// too thin to see.
export const CANVAS_MAX_FUNNEL_STAGES = 16;
// A radar's spokes share one circle. Fewer than three is a line, not a shape;
// past sixteen the axis labels collide at the rim even in a wide column.
export const CANVAS_MIN_RADAR_AXES = 3;
export const CANVAS_MAX_RADAR_AXES = 16;
// A sankey is a picture of where a whole goes. Sixty-four nodes and a few
// hundred flows still lay out in columns a reader can follow; past that the
// bands are hairlines and the flows want a table.
export const CANVAS_MAX_SANKEY_NODES = 64;
export const CANVAS_MAX_SANKEY_LINKS = 256;
// A funnel stage, a radar axis, and a sankey node are drawn as labels beside
// their marks, so they are names rather than sentences.
export const CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH = 80;
// A waterfall is read step by step along one row of bars: past thirty-two
// steps a bar is too thin to carry its change written at its end.
export const CANVAS_MAX_WATERFALL_STEPS = 32;
// A bullet chart stacks one row per measure. Past sixteen rows the reader
// wants a table, as with a funnel's stages.
export const CANVAS_MAX_BULLET_ROWS = 16;
// A bullet row's bands are qualitative ranges (poor, fair, good) behind its
// bar, told apart by lightness alone; past three, neighbours read as one.
export const CANVAS_MAX_BULLET_BANDS = 3;
// A slope chart names every series at both ends. Past two dozen the end
// labels stack into a column taller than the plot.
export const CANVAS_MAX_SLOPE_SERIES = 24;
// A data story walks one chart through a short argument. One step is a chart
// with a caption; past twelve the reader loses the thread, and a print draws
// the chart once per step.
export const CANVAS_MIN_CHART_STORY_STEPS = 2;
export const CANVAS_MAX_CHART_STORY_STEPS = 12;
// A step names its point in a few words and makes it in a short paragraph
// beside the pinned chart.
export const CANVAS_MAX_CHART_STORY_LABEL_LENGTH = 80;
export const CANVAS_MAX_CHART_STORY_TEXT_LENGTH = 600;
// A dashboard is a glance, not a second document: at most 24 cells on a grid
// of at most four columns, so a wide window shows six rows of tiles and a
// phone a single column it can still scroll through.
export const CANVAS_MAX_DASHBOARD_CELLS = 24;
export const CANVAS_MAX_DASHBOARD_COLUMNS = 4;
export const CANVAS_DEFAULT_DASHBOARD_COLUMNS = 4;
// A tab strip is read at a glance: past a dozen labels it wraps or scrolls,
// and the document wants headings instead. A label names the pane, so it is a
// word or two rather than a sentence.
export const CANVAS_MAX_TABS_PANES = 12;
export const CANVAS_MAX_TABS_LABEL_LENGTH = 80;
// Two to four tracks side by side: one is not columns, and past four a track
// is narrower than a metric tile even on a wide display.
export const CANVAS_MIN_COLUMN_TRACKS = 2;
export const CANVAS_MAX_COLUMN_TRACKS = 4;

// The schema version that introduced each version-gated block kind or hint. A
// document carrying one below the version that introduced it is a declared
// future version, not a corrupt one, so a rolled-back runtime refuses it cleanly.
export const CANVAS_MOCKUP_SCHEMA_VERSION = 3;
export const CANVAS_PRESENTATION_SCHEMA_VERSION = 4;
export const CANVAS_TREEMAP_SCHEMA_VERSION = 5;
export const CANVAS_HEATMAP_SCHEMA_VERSION = 6;
export const CANVAS_BAR_LIST_SCHEMA_VERSION = 7;
// The three remaining diagram kinds shipped as one slice and share a floor:
// they arrive together in the block catalog, so one bump admits them all.
export const CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION = 8;
export const CANVAS_DESIGN_SCHEMA_VERSION = 9;
export const CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION = 10;
export const CANVAS_MATH_SCHEMA_VERSION = 11;
// The mockup catalog: more devices, fidelity, the wider component set, node
// fields, variants, and callouts, and the larger node budget.
export const CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION = 12;
// A table row may carry a stable id, the identity a row comment anchors to.
export const CANVAS_TABLE_ROW_ID_SCHEMA_VERSION = 13;
// The funnel, radar, and sankey chart types shipped as one slice and share a
// floor, as the three diagram kinds do.
export const CANVAS_FLOW_CHARTS_SCHEMA_VERSION = 14;
// The dashboard layout block: a titled grid that places metric, progress,
// status, chart, and table blocks by id.
export const CANVAS_DASHBOARD_SCHEMA_VERSION = 15;
// A design drawn as a document that grows to its content, and a design drawn
// in the workspace theme.
export const CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION = 16;
// A design that declares the images its frames show.
export const CANVAS_DESIGN_ASSET_SCHEMA_VERSION = 17;
// A design that runs its own script, drawn in a frame the host serves.
export const CANVAS_DESIGN_RUNNING_SCHEMA_VERSION = 18;
// The tabs and columns layout groups, which name other blocks of the document.
export const CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION = 19;
// Diagram styling (closed node roles, edge styles and tones, group tones) and
// the plan's Gantt view shipped with the layout groups and share their floor.
export const CANVAS_DIAGRAM_STYLES_SCHEMA_VERSION = CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION;
// A Chat Canvas whose provenance names its thread and no Project
// (`projectId: null`): the Canvas belongs to the thread, as a text thread
// outside a memory Project has no Project to hold it.
export const CANVAS_THREAD_OWNED_SCHEMA_VERSION = 20;
// The design fields wave 2 shares: a frame's notes, a design's brand tokens
// (`theme: "brand"`), a captured page as a design asset, and a diagram node's
// icon and detail with a group's parent group.
export const CANVAS_DESIGN_FIELDS_SCHEMA_VERSION = 21;
// A chart's own title and subtitle, and a point's callout note and emphasis.
export const CANVAS_CHART_CALLOUTS_SCHEMA_VERSION = 22;
// The flow block, which places mockup and design screens on a board with
// labeled edges between them.
export const CANVAS_FLOW_SCHEMA_VERSION = 23;
// The deck block, which presents the document's own screens and data blocks
// as one ordered set of slides.
export const CANVAS_DECK_SCHEMA_VERSION = 25;
// Flow annotations: numbered callouts pinned to a flow's screens.
export const CANVAS_FLOW_ANNOTATIONS_SCHEMA_VERSION = 26;
// The choice block, which asks the person a question whose answer they send
// to the Canvas's own thread as their message.
export const CANVAS_CHOICE_SCHEMA_VERSION = 27;
// Version 28 adds a document's design system: the tokens its typed blocks
// (charts, tables, metrics, diagrams) draw their colours from.
export const CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION = 28;
// A decision form: sections on a choice block and a per-question `allowNote`.
export const CANVAS_DECISION_FORM_SCHEMA_VERSION = 29;
// An image block that draws a generated image (`generatedImageId`) instead of
// naming a manifest source.
export const CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION = 30;
// Version 31 adds generated-video blocks, multi-sheet formula spreadsheets,
// spreadsheet-bound charts, editable mockup layout/style/breakpoint/instance
// fields, stateful flow overlays/validation/scenarios, and named directions.
export const CANVAS_ARTIFACTS_WORKSPACE_SCHEMA_VERSION = 31;
// Version 32 adds Design Studio custom frame sizes and declarative design fonts
// (confined Project .woff2 files and host-cached Google Fonts).
export const CANVAS_DESIGN_STUDIO_SCHEMA_VERSION = 32;
// Version 33 adds what a benchmark or a visual review needs in an inline
// summary: a chart's orientation, log scale, unit, reference lines, and value
// labels (and callouts on grouped bars), a metric's target, and an image
// block's kept copy, Browser capture, title, and badge.
export const CANVAS_REVIEW_READINGS_SCHEMA_VERSION = 33;
// Version 34 adds the first-party geographic map block: markers, routes,
// zoom/pan, deterministic Web Mercator projection, and optional opt-in
// host-proxied map tiles.
export const CANVAS_MAP_SCHEMA_VERSION = 34;
// Version 35 adds looks: a brand (a design's own, or the Canvas design
// system's) may name its `color-scheme` (`light` or `dark`) and name the faces
// Octant bundles in its `font-*` tokens.
export const CANVAS_LOOKS_SCHEMA_VERSION = 35;
// Version 36 lets a choice block name the Canvas behind an option as a look
// or a template the person can keep once they choose it (`candidates`).
export const CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION = 36;
// Version 37 adds what a finished deck needs: a slide's title, takeaway,
// layout, and builds; a deck's transition, header, and footer; the wider set
// of kinds a slide may show; an image block's focus and aspect; and a video
// block's poster moment.
export const CANVAS_DECK_KIT_SCHEMA_VERSION = 37;
// Version 38 lets a running design wear its own brand, which the host writes
// into the page it serves, and name the libraries of the offline kit, which
// the host writes in ahead of its script.
export const CANVAS_RUNNING_KIT_SCHEMA_VERSION = 38;
// Version 39 adds what makes a Canvas read and print as a finished document:
// its document setup (a header under the title, a contents list, and a page
// setup) and a figure caption on the blocks that may be numbered. Text that
// links to a block by `#block-<blockId>` must name a block of the document
// from this version on. The domain policy, not the table of decode floors
// below, refuses a setup or a caption under an older declared version, as it
// does each later version's fields: the host checks a document before it
// writes it.
export const CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION = 39;
// Version 40 lets a document's prose name a Canvas or a thread inline, as a
// Markdown link to `octant:canvas/<canvasId>` or `octant:thread/<threadId>`.
// A reader draws the reference where it may open what it names and the name
// alone where it may not; a share and every export carry the name alone. From
// this version on an `octant:` link must take one of those two forms. Like a
// cross-reference, this is a rule about text, so it is the policy's to check
// from this version on, not a decode floor an earlier document could fail.
export const CANVAS_INLINE_REFERENCES_SCHEMA_VERSION = 40;
// Version 41 gives a sheet the tools of a working grid: a column may hold a
// validation rule (a list of allowed values, or a range a number keeps) and a
// total drawn under its last row (sum, average, count, minimum, or maximum),
// and a sheet may band its rows and draw data bars over a numeric range. The
// domain policy, not this table of decode floors, refuses them under an older
// declared version: the host checks a document before it writes it.
export const CANVAS_SHEET_TOOLS_SCHEMA_VERSION = 41;
// Version 42 lets a dashboard name up to three of its sheet's columns as
// filters, and a line, area, or bar chart draw each series as a small chart.
// The domain policy refuses them under an older declared version, as it does
// a sheet's tools.
export const CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION = 42;
// Version 43 lets a design define components: markup an instance in a frame
// names in its `data-octant-component` attribute. Instances are stored as
// drawn, so a reader that knows nothing of components still draws them.
export const CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION = 43;
// Version 44 adds React prototypes: React in the offline kit, and a running
// design's scripts written as JSX (`<script type="text/jsx">`), which the host
// turns into plain script when it serves the page.
export const CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION = 44;
// Version 45 adds the whiteboard block: notes, text, and shapes placed freely
// on an open board, with connectors between them and labelled sections that
// group them.
export const CANVAS_WHITEBOARD_SCHEMA_VERSION = 45;
// Version 46 lets a running design say it is an animation (`motion`): how many
// seconds it plays, which a recording takes whole.
export const CANVAS_DESIGN_MOTION_SCHEMA_VERSION = 46;
// Version 47 lets a running design read the Canvas's own tables and sheets
// (`data`): the host writes their values into the page it serves, read-only.
export const CANVAS_DESIGN_DATA_SCHEMA_VERSION = 47;
// Version 48 adds three chart types: a waterfall (one series of steps, where
// a step marked `total` is the running total rather than a change), a bullet
// chart (one series of rows, each with its `target` and up to three `bands`),
// and a slope chart (series of exactly two readings at the same two
// categories). Each is drawn from a pure layout in `packages/domain`.
export const CANVAS_CHANGE_CHARTS_SCHEMA_VERSION = 48;
// Version 49 lets a chart tell a data story (`story`): two to twelve steps,
// each a short text the chart is pinned beside, that set the chart's state as
// the reader reaches it (series it highlights, a range it zooms to, a note on
// one reading). The host draws each state from those fields; nothing runs.
export const CANVAS_CHART_STORY_SCHEMA_VERSION = 49;
// Version 50 gives a sheet its working tools: named ranges (`names` on the
// block), which formulas and sheet-bound charts read by name, and summaries
// (`summaries` on a sheet), each grouping the sheet's rows by one or two
// columns and totalling others, recomputed by a pure function whenever the
// sheet changes. Sorting and filtering are the grid's view, never stored.
export const CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION = 50;
// Version 51 places pictures on a whiteboard: an `image` item names an image
// block of the same Canvas and gives it a box on the board. The picture keeps
// its one source and its alt text on that block, so it resolves, is checked,
// and is shared exactly as an image block is; the board only places it.
export const CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION = 51;
// Version 52 lets a deck's slide show a running design's frame: an
// interactive slide. The slide's page is the design's own running page, under
// the same route, ticket, sandbox, policy, and bridge. Present runs it only
// after the presenter chooses Run, and only the current slide; every other
// surface draws its still, a picture the host takes of the running page.
export const CANVAS_RUNNING_SLIDES_SCHEMA_VERSION = 52;
// Version 53 adds reveal.js to the offline kit (`Reveal`), with its
// stylesheet, for a running design that is a slideshow of its own. It is
// pinned and read from the host's own install as the kit's other libraries
// are; its themes and plugins are not in the kit.
export const CANVAS_REVEAL_KIT_SCHEMA_VERSION = 53;
// Version 54 lets a flow's transition move to its screen with motion
// (`transition` on an edge: fade or push), which Play draws as it follows the
// edge and Reduce motion turns into a cut; absent is a cut. A design frame's
// link names the same choice in its markup (`data-octant-transition` on the
// link), which an older reader ignores and follows as a cut, so only the edge
// field is gated.
export const CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION = 54;
// Version 55 lets a range of cells read in a format of its own over its
// column's (`cellFormats` on a sheet), in the same vocabulary a column uses:
// a number, compact, a percentage, bytes, a duration, or a currency.
export const CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION = 55;
// Version 56 lets a metric and a table read a sheet of the same Canvas
// (`sourceSheet`), as a chart does: a metric one cell, or a total over a
// range; a table a range, its columns as the sheet names them. The host reads
// the sheet whenever it saves the Canvas, so the stored value and rows are the
// sheet's, and a reader can open the rows behind them.
export const CANVAS_SHEET_READINGS_SCHEMA_VERSION = 56;
/**
 * The most rows behind one metric or table a reader opens and a share
 * carries, as a chart's drill bounds them; past it, none.
 */
export const CANVAS_SHEET_READING_MAX_ROWS = 500;
// Version 57 lets a document's prose name a file of the Canvas's own Project
// inline, as a Markdown link to `octant:file/<path>`, the path relative to the
// Project's folder. A reader the host lets open the Project's files opens it
// through the Project's file surface; anyone else, and every share and export,
// reads the name alone. Like an inline reference, this is a rule about text,
// so the policy refuses the form in a block written before this version.
export const CANVAS_FILE_REFERENCES_SCHEMA_VERSION = 57;
// Version 58 lets the person have the Canvas's agent suggest its changes
// rather than make them (`agentEdits: "suggest"`; absent, the agent edits
// directly). The host then holds an agent's revision beside the Canvas until
// the person accepts or rejects each change, and only an accepted set becomes
// a version. The setting is the person's: an agent's revision never changes it.
// The number lives here alone, so a later renumbering is this line and the
// identity list.
export const CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION = 58;
// A generated clip runs seconds to minutes; an hour bounds a poster moment.
export const CANVAS_MAX_VIDEO_POSTER_SECONDS = 3_600;
export const CANVAS_MAX_MAP_MARKERS = 64;
export const CANVAS_MAX_MAP_ROUTES = 16;
export const CANVAS_MAX_MAP_ROUTE_POINTS = 256;
export const CANVAS_MAX_MAP_LABEL_LENGTH = 80;
export const CANVAS_MAX_MAP_NOTE_LENGTH = 240;
export const CANVAS_MAX_MAP_METRIC_LENGTH = 48;
// Standard Web Mercator latitude limit (~85.051129 deg); poles project to infinity.
export const CANVAS_MAX_MAP_LATITUDE = 85.051129;
export const CANVAS_MIN_MAP_ZOOM = 1;
export const CANVAS_MAX_MAP_ZOOM = 18;
export const CANVAS_MIN_MAP_HEIGHT = 180;
export const CANVAS_MAX_MAP_HEIGHT = 640;
export const CANVAS_DEFAULT_MAP_HEIGHT = 320;
// The metric's sparkline, goodDirection, and caption arrived with the bar list.
export const CANVAS_METRIC_TREND_SCHEMA_VERSION = 7;

/**
 * Whether a provenance names a thread and no Project: a Chat Canvas that
 * belongs to its thread. Reads loose fields so the domain's declared-version
 * check can ask before the document decodes.
 */
export function canvasProvenanceIsThreadOwned(provenance: {
  readonly mode?: unknown;
  readonly projectId?: unknown;
}): boolean {
  return provenance.mode === THREAD_ROUTE.text && provenance.projectId === null;
}

/** Whether a block uses a metric field introduced at the metric-trend version. */
export function canvasMetricUsesTrendFields(block: {
  readonly kind?: unknown;
  readonly sparkline?: unknown;
  readonly goodDirection?: unknown;
  readonly caption?: unknown;
}): boolean {
  return (
    block.kind === "metric" &&
    (block.sparkline !== undefined ||
      block.goodDirection !== undefined ||
      block.caption !== undefined)
  );
}

/** Whether a block uses a chart field introduced at the chart-callouts version. */
export function canvasChartUsesCallouts(block: {
  readonly kind?: unknown;
  readonly title?: unknown;
  readonly subtitle?: unknown;
  readonly series?: unknown;
}): boolean {
  if (block.kind !== "chart") return false;
  return (
    block.title !== undefined ||
    block.subtitle !== undefined ||
    (Array.isArray(block.series) &&
      block.series.some(
        (series) =>
          typeof series === "object" &&
          series !== null &&
          anyItemCarries((series as Record<string, unknown>)["points"], ["note", "emphasis"]),
      ))
  );
}

/**
 * Whether a block uses a field introduced at the review-readings version: a
 * chart's orientation, scale, unit, reference lines, value labels, or a
 * callout on a grouped bar; a metric's target; or an image block's kept
 * copy, Browser capture, title, or badge. Reads loose fields so the domain's
 * declared-version check can ask before the document decodes.
 */
export function canvasBlockUsesReviewReadings(block: Record<string, unknown>): boolean {
  if (block.kind === "chart") {
    if (
      block.orientation !== undefined ||
      block.scale !== undefined ||
      block.unit !== undefined ||
      block.referenceLines !== undefined ||
      block.valueLabels !== undefined
    ) {
      return true;
    }
    return (
      block.chartType === "grouped-bar" &&
      Array.isArray(block.series) &&
      block.series.some(
        (series) =>
          typeof series === "object" &&
          series !== null &&
          anyItemCarries((series as Record<string, unknown>)["points"], ["note", "emphasis"]),
      )
    );
  }
  if (block.kind === "metric") return block.target !== undefined;
  if (block.kind === "image") {
    return (
      block.keptImage !== undefined ||
      block.browserCaptureId !== undefined ||
      block.title !== undefined ||
      block.badge !== undefined
    );
  }
  return false;
}

// The version-3 mockup components and devices; everything else in the catalog
// arrived at version 12.
export const CANVAS_MOCKUP_LEGACY_COMPONENTS = [
  "window",
  "header",
  "sidebar",
  "list",
  "list-row",
  "form-field",
  "button",
  "toggle",
  "tabs",
  "card",
  "image-placeholder",
  "text",
] as const;
export const CANVAS_MOCKUP_LEGACY_DEVICES = ["desktop", "tablet", "phone"] as const;
const LEGACY_MOCKUP_COMPONENTS: ReadonlySet<unknown> = new Set(CANVAS_MOCKUP_LEGACY_COMPONENTS);
const LEGACY_MOCKUP_DEVICES: ReadonlySet<unknown> = new Set(CANVAS_MOCKUP_LEGACY_DEVICES);
const LEGACY_MOCKUP_NODE_FIELDS: ReadonlySet<string> = new Set([
  "nodeId",
  "component",
  "label",
  "parentId",
  "on",
]);

/**
 * Whether a mockup uses anything the version-12 catalog introduced: a newer
 * device, fidelity, variants, callouts, a catalog component or node field, or
 * more nodes than version 3 allowed. Reads loose fields so the share contract
 * and the domain's declared-version check can ask the same question.
 */
export function canvasMockupUsesCatalog(block: {
  readonly kind?: unknown;
  readonly device?: unknown;
  readonly size?: unknown;
  readonly fidelity?: unknown;
  readonly variants?: unknown;
  readonly annotations?: unknown;
  readonly nodes?: unknown;
}): boolean {
  if (block.kind !== "mockup") return false;
  if (!LEGACY_MOCKUP_DEVICES.has(block.device)) return true;
  if (
    block.size !== undefined ||
    block.fidelity !== undefined ||
    block.variants !== undefined ||
    block.annotations !== undefined
  ) {
    return true;
  }
  if (!Array.isArray(block.nodes)) return false;
  if (block.nodes.length > CANVAS_MOCKUP_LEGACY_MAX_NODES) return true;
  return block.nodes.some(
    (node: unknown) =>
      typeof node === "object" &&
      node !== null &&
      (!LEGACY_MOCKUP_COMPONENTS.has((node as { component?: unknown }).component) ||
        Object.keys(node).some((key) => !LEGACY_MOCKUP_NODE_FIELDS.has(key))),
  );
}

export const DEFAULT_CANVAS_BUDGETS = {
  maxDepth: CANVAS_MAX_DEPTH,
  maxBlocks: CANVAS_MAX_BLOCKS,
  maxTextBytes: CANVAS_MAX_TEXT_BYTES,
  maxTableRows: CANVAS_MAX_TABLE_ROWS,
  maxSeries: CANVAS_MAX_SERIES,
  maxDiagramNodes: CANVAS_MAX_DIAGRAM_NODES,
  maxDiagramEdges: CANVAS_MAX_DIAGRAM_EDGES,
  maxImages: CANVAS_MAX_IMAGES,
  maxPayloadBytes: CANVAS_MAX_PAYLOAD_BYTES,
} as const;
export type CanvasBudgetLimits = typeof DEFAULT_CANVAS_BUDGETS;

const boundedText = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength));
const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
const boundedToken = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.Trimmed.pipe(
    Schema.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(128),
      Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    ),
    Schema.brand<B>(brand),
  );

const FiniteNumber = Schema.Number.check(
  Schema.makeFilter(Number.isFinite, { message: "Artifact numbers must be finite." }),
);
const CanvasText = boundedText(CANVAS_MAX_TEXT_LENGTH);
const CanvasNonEmptyText = boundedNonEmptyText(CANVAS_MAX_TEXT_LENGTH);
const CanvasLabel = boundedNonEmptyText(512);
const CanvasUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          parsed.username === "" &&
          parsed.password === ""
        );
      } catch {
        return false;
      }
    },
    { message: "Artifact links must be credential-free http(s) URLs." },
  ),
);

// ── Provenance ──────────────────────────────────────────────────────────────
//
// The source manifest a definition carries lives in `canvasCardFields.ts`.

const CanvasProvenanceCommon = {
  hostId: HostId,
  projectId: ProjectId,
  actor: CanvasActor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId.check(Schema.isMaxLength(200)),
  createdAt: UtcTimestamp,
} as const;

export const CanvasProvenance = Schema.Union([
  // A Chat Canvas belongs to its thread's memory Project, or, when the thread
  // is in none, to the thread alone (`projectId: null`, from
  // `CANVAS_THREAD_OWNED_SCHEMA_VERSION`). Work and Code always have a Project.
  Schema.Struct({
    ...CanvasProvenanceCommon,
    mode: Schema.Literal(THREAD_ROUTE.text),
    projectId: Schema.NullOr(ProjectId),
    threadId: ThreadId,
  }),
  Schema.Struct({
    ...CanvasProvenanceCommon,
    mode: Schema.Literal(THREAD_ROUTE.folder),
    threadId: ThreadId,
  }),
  Schema.Struct({
    ...CanvasProvenanceCommon,
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    threadId: ThreadId,
  }),
]);
export type CanvasProvenance = typeof CanvasProvenance.Type;

// ── First-party block catalog ───────────────────────────────────────────────

const CanvasBlockFields = {
  blockId: CanvasBlockId,
  schemaVersion: CanvasSchemaVersion,
} as const;

/**
 * A block numbered as a figure or a table, with its caption. The host counts
 * figures and tables apart, in reading order, so the number is never stored:
 * it follows the block wherever it moves. Text refers to it by a fragment that
 * names the block (`#block-<blockId>`), which every surface writes as the
 * number ("Figure 2"). A table is a Table by default; everything else a Figure.
 * From Canvas schema version 39.
 */
export const CanvasFigureNumbering = Schema.Literals(["figure", "table"]);
export type CanvasFigureNumbering = typeof CanvasFigureNumbering.Type;
export const CANVAS_MAX_FIGURE_CAPTION_LENGTH = 240;
export const CanvasFigure = Schema.Struct({
  caption: boundedNonEmptyText(CANVAS_MAX_FIGURE_CAPTION_LENGTH),
  numbering: Schema.optional(CanvasFigureNumbering),
});
export type CanvasFigure = typeof CanvasFigure.Type;
/** The block kinds that may be numbered as a figure or a table. */
export const CANVAS_FIGURE_BLOCK_KINDS = [
  "image",
  "chart",
  "table",
  "math",
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
] as const;
export type CanvasFigureBlockKind = (typeof CANVAS_FIGURE_BLOCK_KINDS)[number];
const figureField = { figure: Schema.optional(CanvasFigure) } as const;

export const CanvasBlockKind = Schema.Literals([
  "heading",
  "rich-text",
  "callout",
  "link",
  "divider",
  "citation",
  "metric",
  "progress",
  "status",
  "key-value",
  "table",
  "chart",
  "timeline",
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
  "code-excerpt",
  "pseudocode",
  "diff",
  "source-reference",
  "summary",
  "artifact-reference",
  "file-reference",
  "preview-reference",
  "browser-reference",
  "evidence-reference",
  "image",
  "video",
  "spreadsheet",
  "plan",
  "mockup",
  "treemap",
  "heatmap",
  "design",
  "bar-list",
  "comparison-matrix",
  "math",
  "dashboard",
  "tabs",
  "columns",
  "flow",
  "deck",
  "choice",
  "map",
  "whiteboard",
]);
export type CanvasBlockKind = typeof CanvasBlockKind.Type;

export const CanvasHeadingBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("heading"),
  level: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
  text: CanvasNonEmptyText,
});
export type CanvasHeadingBlock = typeof CanvasHeadingBlock.Type;

export const CanvasRichTextBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("rich-text"),
  text: CanvasNonEmptyText,
});
export type CanvasRichTextBlock = typeof CanvasRichTextBlock.Type;

export const CanvasCalloutTone = Schema.Literals(["info", "success", "warning", "danger"]);
export type CanvasCalloutTone = typeof CanvasCalloutTone.Type;

export const CanvasCalloutBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("callout"),
  tone: CanvasCalloutTone,
  title: Schema.optional(CanvasLabel),
  text: CanvasNonEmptyText,
});
export type CanvasCalloutBlock = typeof CanvasCalloutBlock.Type;

export const CanvasLinkBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("link"),
  label: CanvasLabel,
  href: CanvasUrl,
});
export type CanvasLinkBlock = typeof CanvasLinkBlock.Type;

export const CanvasDividerBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("divider"),
});
export type CanvasDividerBlock = typeof CanvasDividerBlock.Type;

export const CanvasCitationBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("citation"),
  sourceId: CanvasSourceId,
  label: CanvasLabel,
  quote: Schema.optional(CanvasText),
});
export type CanvasCitationBlock = typeof CanvasCitationBlock.Type;

/**
 * How a block presents a number.
 *
 * Absent reads as the default grouped decimal, so an author who does not care
 * gets locale grouping for free. `compact` is the short reading (1.36M),
 * `percent` reads the value as a ratio where 1 is 100%, `bytes` a base-1024
 * size, and `duration` a count of seconds. The formatter that reads this is
 * shared by charts, metrics, and tables, so one word means the same reading
 * everywhere it appears.
 */
export const CanvasNumberFormat = Schema.Literals([
  "number",
  "compact",
  "percent",
  "bytes",
  "duration",
]);
export type CanvasNumberFormat = typeof CanvasNumberFormat.Type;

export const CanvasScalar = Schema.Union([CanvasText, FiniteNumber, Schema.Boolean, Schema.Null]);
export type CanvasScalar = typeof CanvasScalar.Type;

/**
 * Which way a metric is good when it moves, so a delta's tone is never guessed.
 *
 * `up` means a larger reading is better (throughput), `down` a smaller one
 * (latency, failures), and `neutral` that the metric has no good side (a count
 * of open items that should simply be watched). Absent reads as neutral.
 */
export const CanvasMetricDirection = Schema.Literals(["up", "down", "neutral"]);
export type CanvasMetricDirection = typeof CanvasMetricDirection.Type;

/** What a column's total reads: count counts every cell that holds a value. */
export const CanvasSpreadsheetTotal = Schema.Literals(["sum", "average", "count", "min", "max"]);
export type CanvasSpreadsheetTotal = typeof CanvasSpreadsheetTotal.Type;

/**
 * Where a metric reads its value: one cell of a sheet in the same Canvas, or a
 * total over a range of it. The host reads it whenever it saves the Canvas.
 */
export const CanvasMetricSourceSheet = Schema.Struct({
  blockId: CanvasBlockId,
  sheetId: boundedToken("CanvasSpreadsheetSheetId"),
  range: boundedNonEmptyText(64),
  total: Schema.optional(CanvasSpreadsheetTotal),
});
export type CanvasMetricSourceSheet = typeof CanvasMetricSourceSheet.Type;

/**
 * Where a table reads its columns and rows: a range of a sheet in the same
 * Canvas, each column named as the sheet names it.
 */
export const CanvasTableSourceSheet = Schema.Struct({
  blockId: CanvasBlockId,
  sheetId: boundedToken("CanvasSpreadsheetSheetId"),
  range: boundedNonEmptyText(64),
});
export type CanvasTableSourceSheet = typeof CanvasTableSourceSheet.Type;

export const CanvasMetricBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("metric"),
  label: CanvasLabel,
  value: CanvasScalar,
  unit: Schema.optional(CanvasLabel),
  delta: Schema.optional(FiniteNumber),
  format: Schema.optional(CanvasNumberFormat),
  /**
   * A recent trend drawn beside the value. Wire numbers only; the renderer
   * reads them as one series and the static export draws the same line. The
   * array is bounded so a sparkline stays a glance rather than a chart.
   */
  sparkline: Schema.optional(
    Schema.Array(FiniteNumber).check(Schema.isMaxLength(CANVAS_MAX_METRIC_SPARKLINE_POINTS)),
  ),
  /** How a delta reads; absent means the arrow gives direction without a tone. */
  goodDirection: Schema.optional(CanvasMetricDirection),
  /** A short note under the value, e.g. "since last release". */
  caption: Schema.optional(CanvasText),
  /**
   * The budget or goal a numeric value is judged against, read in the same
   * format and unit. With a goodDirection of up or down the value takes the
   * tone of which side of it the value is on, and the tile says so in words.
   */
  target: Schema.optional(FiniteNumber),
  /** From version 56, the cell or range of a sheet the value is read from. */
  sourceSheet: Schema.optional(CanvasMetricSourceSheet),
});
export type CanvasMetricBlock = typeof CanvasMetricBlock.Type;

export const CanvasProgressBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("progress"),
  label: CanvasLabel,
  value: FiniteNumber.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  detail: Schema.optional(CanvasText),
});
export type CanvasProgressBlock = typeof CanvasProgressBlock.Type;

export const CanvasStatusTone = Schema.Literals([
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
]);
export type CanvasStatusTone = typeof CanvasStatusTone.Type;

export const CanvasStatusBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("status"),
  label: CanvasLabel,
  value: CanvasLabel,
  tone: CanvasStatusTone,
});
export type CanvasStatusBlock = typeof CanvasStatusBlock.Type;

export const CanvasKeyValueEntry = Schema.Struct({
  key: CanvasLabel,
  value: CanvasScalar,
});
export type CanvasKeyValueEntry = typeof CanvasKeyValueEntry.Type;

export const CanvasKeyValueBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("key-value"),
  entries: Schema.Array(CanvasKeyValueEntry).check(Schema.isMaxLength(CANVAS_MAX_SUMMARY_ITEMS)),
});
export type CanvasKeyValueBlock = typeof CanvasKeyValueBlock.Type;

export const CanvasTableColumnType = Schema.Literals([
  "text",
  "number",
  "boolean",
  "date",
  "status",
]);
export type CanvasTableColumnType = typeof CanvasTableColumnType.Type;

/**
 * How a table column draws its cells.
 *
 * Absent reads as plain text. `bar` draws an in-cell bar whose length is the
 * value's share of the column's largest reading, `heat` tints the cell on the
 * shared sequential scale, and `status` reads each value as a badge. A bar or
 * a tint is presentation only: the value is always shown, so colour never
 * carries a reading on its own, and both fall back to the plain value under
 * forced colours.
 */
export const CanvasTableColumnDisplay = Schema.Literals(["text", "bar", "heat", "status"]);
export type CanvasTableColumnDisplay = typeof CanvasTableColumnDisplay.Type;

// `format` and `display` are additive optional presentation fields on the
// existing table kind: they refine how a value is drawn, they never change its
// order or add a block kind. The repository treated `format` this way when it
// was added to the table, metric, and chart columns, so `display` follows the
// same ungated convention. They are the documented exception to gating new
// fields: because the struct is strict, a runtime rolled back past them
// refuses a document that uses them instead of drawing it as plain text.
export const CanvasTableColumn = Schema.Struct({
  id: boundedToken("CanvasTableColumnId"),
  label: CanvasLabel,
  type: CanvasTableColumnType,
  format: Schema.optional(CanvasNumberFormat),
  display: Schema.optional(CanvasTableColumnDisplay),
});
export type CanvasTableColumn = typeof CanvasTableColumn.Type;

export const CanvasTableCell = CanvasScalar;
export type CanvasTableCell = typeof CanvasTableCell.Type;
export const CanvasTableRowCells = Schema.Array(CanvasTableCell).check(
  Schema.isMaxLength(CANVAS_MAX_TABLE_COLUMNS),
);
export type CanvasTableRowCells = typeof CanvasTableRowCells.Type;

/**
 * A row that names itself, so a comment can stay on it.
 *
 * A bare list of cells has only its position, which a sort, a filter, or a
 * revision that inserts a row changes; the id is the author's and outlives
 * all three. A row without one cannot be commented on by itself. Ids are
 * unique within the table, which the domain policy checks.
 */
export const CanvasTableKeyedRow = Schema.Struct({
  id: CanvasTableRowId,
  cells: CanvasTableRowCells,
});
export type CanvasTableKeyedRow = typeof CanvasTableKeyedRow.Type;

export const CanvasTableRow = Schema.Union([CanvasTableRowCells, CanvasTableKeyedRow]);
export type CanvasTableRow = typeof CanvasTableRow.Type;

/** A table row's values in column order, whether or not the row names itself. */
export function canvasTableRowCells(row: CanvasTableRow): CanvasTableRowCells {
  return "cells" in row ? row.cells : row;
}

/** The row's stable id, or undefined for a row that is only a list of cells. */
export function canvasTableRowId(row: CanvasTableRow): CanvasTableRowId | undefined {
  return "cells" in row ? row.id : undefined;
}

/** Whether a block is a table with a row that carries a stable id. */
export function canvasTableUsesRowIds(block: {
  readonly kind?: unknown;
  readonly rows?: unknown;
}): boolean {
  return (
    block.kind === "table" &&
    Array.isArray(block.rows) &&
    block.rows.some(
      (row: unknown) => typeof row === "object" && row !== null && !Array.isArray(row),
    )
  );
}

export const CanvasTableBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("table"),
  ...figureField,
  columns: Schema.NonEmptyArray(CanvasTableColumn).check(
    Schema.isMaxLength(CANVAS_MAX_TABLE_COLUMNS),
  ),
  rows: Schema.Array(CanvasTableRow).check(Schema.isMaxLength(CANVAS_MAX_TABLE_ROWS)),
  /** From version 56, the range of a sheet the columns and rows are read from. */
  sourceSheet: Schema.optional(CanvasTableSourceSheet),
});
export type CanvasTableBlock = typeof CanvasTableBlock.Type;

export const CanvasChartType = Schema.Literals([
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
]);
export type CanvasChartType = typeof CanvasChartType.Type;

/** Whether a block is a chart of a type introduced at the change-charts version. */
export function canvasChartUsesChangeTypes(block: {
  readonly kind?: unknown;
  readonly chartType?: unknown;
}): boolean {
  return (
    block.kind === "chart" &&
    (block.chartType === "waterfall" || block.chartType === "bullet" || block.chartType === "slope")
  );
}

/** Whether a spreadsheet names a range or summarises a sheet, which version 50 introduced. */
export function canvasSpreadsheetUsesSummaries(block: {
  readonly kind?: unknown;
  readonly names?: unknown;
  readonly sheets?: unknown;
}): boolean {
  if (block.kind !== "spreadsheet") return false;
  if (block.names !== undefined) return true;
  return (
    Array.isArray(block.sheets) &&
    block.sheets.some(
      (sheet: unknown) =>
        typeof sheet === "object" &&
        sheet !== null &&
        (sheet as { readonly summaries?: unknown }).summaries !== undefined,
    )
  );
}

/** Whether a spreadsheet gives a range of cells its own format, which version 55 introduced. */
export function canvasSpreadsheetUsesCellFormats(block: {
  readonly kind?: unknown;
  readonly sheets?: unknown;
}): boolean {
  return (
    block.kind === "spreadsheet" &&
    Array.isArray(block.sheets) &&
    block.sheets.some(
      (sheet: unknown) =>
        typeof sheet === "object" &&
        sheet !== null &&
        (sheet as { readonly cellFormats?: unknown }).cellFormats !== undefined,
    )
  );
}

/** Whether a metric or a table reads a sheet, which version 56 introduced. */
export function canvasBlockReadsSheet(block: {
  readonly kind?: unknown;
  readonly sourceSheet?: unknown;
}): boolean {
  return (block.kind === "metric" || block.kind === "table") && block.sourceSheet !== undefined;
}

/** Whether a block is a whiteboard that places a picture, which schema version 51 introduced. */
export function canvasWhiteboardPlacesImages(block: {
  readonly kind?: unknown;
  readonly items?: unknown;
}): boolean {
  return (
    block.kind === "whiteboard" &&
    Array.isArray(block.items) &&
    block.items.some(
      (item: unknown) =>
        typeof item === "object" &&
        item !== null &&
        (item as { readonly type?: unknown }).type === "image",
    )
  );
}

/** Whether a block is a chart that tells a data story, which schema version 49 introduced. */
export function canvasChartTellsStory(block: {
  readonly kind?: unknown;
  readonly story?: unknown;
}): boolean {
  return block.kind === "chart" && block.story !== undefined;
}

/** Whether a block is a chart of a type introduced at the flow-charts version. */
export function canvasChartUsesFlowTypes(block: {
  readonly kind?: unknown;
  readonly chartType?: unknown;
}): boolean {
  return (
    block.kind === "chart" &&
    (block.chartType === "funnel" || block.chartType === "radar" || block.chartType === "sankey")
  );
}

const CanvasChartCategoryLabel = boundedNonEmptyText(CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH);

/**
 * One flow in a sankey: a quantity that moves from one named node to another.
 *
 * Nodes are named by their labels rather than declared apart, so a flow can
 * never point at a node the chart does not hold. Whether the flows form a
 * cycle, and whether each quantity is positive, is the domain policy's to
 * judge, so a refusal names the reason.
 */
export const CanvasChartLink = Schema.Struct({
  source: CanvasChartCategoryLabel,
  target: CanvasChartCategoryLabel,
  value: FiniteNumber,
});
export type CanvasChartLink = typeof CanvasChartLink.Type;

export const CanvasChartPoint = Schema.Struct({
  x: Schema.Union([FiniteNumber, CanvasText]),
  y: FiniteNumber,
  /** A short callout drawn beside the point, such as "+344". */
  note: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_NOTE_LENGTH)),
  /** Marks the reading the chart is about; the rest of its series recedes. */
  emphasis: Schema.optional(Schema.Literal(true)),
  /**
   * A waterfall step drawn from zero as a total rather than as a change: the
   * opening figure when it is the first step, and otherwise a subtotal or the
   * closing figure, whose `y` is the running total. The domain policy refuses
   * a later total whose `y` is not.
   */
  total: Schema.optional(Schema.Literal(true)),
  /** A bullet row's target, drawn as a tick across its bar. */
  target: Schema.optional(FiniteNumber),
  /**
   * A bullet row's qualitative bands, as the upper bound of each from the
   * lowest, drawn behind its bar from zero.
   */
  bands: Schema.optional(
    Schema.Array(FiniteNumber).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_BULLET_BANDS),
    ),
  ),
});
export type CanvasChartPoint = typeof CanvasChartPoint.Type;

/** Which mark a series draws on a bar-and-line chart. Other chart types omit it. */
export const CanvasChartMark = Schema.Literals(["bar", "line"]);
export type CanvasChartMark = typeof CanvasChartMark.Type;

/**
 * Which way a bar chart's bars run. `horizontal` lists the categories down the
 * side, where a long label such as "Gmail index rebuild" reads whole, and runs
 * the value axis across. Absent reads as vertical.
 */
export const CanvasChartOrientation = Schema.Literals(["vertical", "horizontal"]);
export type CanvasChartOrientation = typeof CanvasChartOrientation.Type;

/**
 * How the value axis spaces its readings. `log` gives each power of ten the
 * same room, for readings that span orders of magnitude (0.1 ms beside 190 ms);
 * every reading and reference value is then positive. Absent reads as linear.
 */
export const CanvasChartScale = Schema.Literals(["linear", "log"]);
export type CanvasChartScale = typeof CanvasChartScale.Type;

/**
 * A budget, target, or limit drawn across the plot at its value. `tone` is a
 * theme role for the line and its label, never a colour. `flags` names the
 * side a bar is judged past the line on (`above` for a ceiling such as a
 * frame budget, `below` for a floor such as a throughput goal); a bar past a
 * flagging line takes its tone, and its reading names the line, so the tone
 * never carries the judgement alone.
 */
export const CanvasChartReferenceLine = Schema.Struct({
  value: FiniteNumber,
  label: boundedNonEmptyText(CANVAS_MAX_CHART_REFERENCE_LABEL_LENGTH),
  tone: Schema.optional(CanvasStatusTone),
  flags: Schema.optional(Schema.Literals(["above", "below"])),
});
export type CanvasChartReferenceLine = typeof CanvasChartReferenceLine.Type;

export const CanvasChartSeries = Schema.Struct({
  seriesId: boundedToken("CanvasSeriesId"),
  label: CanvasLabel,
  points: Schema.NonEmptyArray(CanvasChartPoint).check(Schema.isMaxLength(CANVAS_MAX_CHART_POINTS)),
  mark: Schema.optional(CanvasChartMark),
});
export type CanvasChartSeries = typeof CanvasChartSeries.Type;

/**
 * Why a chart's series do not match its type, or undefined when they do.
 *
 * A pie or donut is one series of labeled, non-negative slices. Stacked and
 * grouped bars, and a bar-and-line chart, compare series across one shared
 * category order. Only a bar-and-line chart names each series as a bar or a line.
 * A funnel is one series of labeled stages, a radar compares series across the
 * same labeled axes, and a sankey draws flows between named nodes instead of
 * series. A waterfall is one series of labeled steps, a bullet chart one
 * series of labeled rows that each name a target, and a slope chart compares
 * series of exactly two readings at the same two categories. Values a reader
 * could still draw (a negative flow, a funnel that widens, a waterfall total
 * that is not the running total) are left to the domain policy, which refuses
 * them with a reason.
 */
// Callouts sit on one value axis drawn at the figure's width; a slice, a
// stage, an axis spoke, or a stacked segment has no single point to label.
const CHART_TYPES_WITH_CALLOUTS: ReadonlySet<string> = new Set([
  "line",
  "area",
  "scatter",
  "bar",
  "distribution",
  "grouped-bar",
]);
// Bars that each stand for one reading, so they can lie on their side and
// carry their own value at their end.
const CHART_TYPES_WITH_SINGLE_BARS: ReadonlySet<string> = new Set(["bar", "grouped-bar"]);
// A log axis spaces readings by ratio: a stack's segments, an area's floor,
// and a density's bins all measure from zero, which a log axis has no room for.
const CHART_TYPES_WITH_LOG_SCALE: ReadonlySet<string> = new Set([
  "line",
  "scatter",
  "bar",
  "grouped-bar",
]);
// A reference line crosses the one value axis these charts draw at the
// figure's width; the others have no shared axis to draw it on.
const CHART_TYPES_WITH_REFERENCE_LINES: ReadonlySet<string> = new Set([
  "line",
  "area",
  "scatter",
  "bar",
  "grouped-bar",
]);
// The charts whose every reading is written on one value axis, so a unit
// follows each of them; a share of a whole or a flow reads as its own parts.
const CHART_TYPES_WITH_UNIT: ReadonlySet<string> = new Set([
  "line",
  "area",
  "scatter",
  "bar",
  "distribution",
  "grouped-bar",
  "waterfall",
  "bullet",
  "slope",
]);
// A waterfall's totals and a bullet row's target and bands are marks of their
// own that a sheet's value ranges do not carry, and a slope's two-reading
// shape could only be checked once the sheet computes, so these charts hold
// their readings themselves.
const CHART_TYPES_WITHOUT_SHEET: ReadonlySet<string> = new Set(["waterfall", "bullet", "slope"]);

/**
 * Why a chart's orientation, scale, reference lines, or value labels do not
 * fit its type or readings, or undefined when they do.
 */
function chartReadingsIssue(block: {
  readonly chartType: string;
  readonly series: ReadonlyArray<{ readonly points: ReadonlyArray<{ readonly y: number }> }>;
  readonly orientation?: CanvasChartOrientation | undefined;
  readonly scale?: CanvasChartScale | undefined;
  readonly referenceLines?:
    | ReadonlyArray<{ readonly value: number; readonly flags?: "above" | "below" | undefined }>
    | undefined;
  readonly valueLabels?: true | undefined;
  readonly unit?: string | undefined;
}): string | undefined {
  const singleBars = CHART_TYPES_WITH_SINGLE_BARS.has(block.chartType);
  if (block.unit !== undefined && !CHART_TYPES_WITH_UNIT.has(block.chartType)) {
    return "Only a line, area, scatter, bar, grouped bar, distribution, waterfall, bullet, or slope chart writes a unit after its readings.";
  }
  if (block.orientation === "horizontal" && !singleBars) {
    return "Only a bar or grouped bar chart lies horizontally.";
  }
  if (block.valueLabels !== undefined && !singleBars) {
    return "Only a bar or grouped bar chart writes each value at its bar.";
  }
  const lines = block.referenceLines ?? [];
  if (lines.length > 0 && !CHART_TYPES_WITH_REFERENCE_LINES.has(block.chartType)) {
    return "Only a line, area, scatter, bar, or grouped bar chart draws reference lines.";
  }
  if (lines.length > CANVAS_MAX_CHART_REFERENCE_LINES) {
    return `A chart draws at most ${String(CANVAS_MAX_CHART_REFERENCE_LINES)} reference lines.`;
  }
  if (lines.some((line) => line.flags !== undefined) && !singleBars) {
    return "Only a bar or grouped bar chart flags the bars past a reference line.";
  }
  if (block.scale === "log") {
    if (!CHART_TYPES_WITH_LOG_SCALE.has(block.chartType)) {
      return "Only a line, scatter, bar, or grouped bar chart reads on a log scale.";
    }
    const positive =
      block.series.every((item) => item.points.every((point) => point.y > 0)) &&
      lines.every((line) => line.value > 0);
    if (!positive) {
      return "A log scale reads only positive values, so every reading and reference line is above zero.";
    }
  }
  return undefined;
}

export function canvasChartSeriesIssue(block: {
  readonly chartType: string;
  readonly series: ReadonlyArray<{
    readonly points: ReadonlyArray<{
      readonly x: number | string;
      readonly y: number;
      readonly note?: string | undefined;
      readonly emphasis?: true | undefined;
      readonly total?: true | undefined;
      readonly target?: number | undefined;
      readonly bands?: ReadonlyArray<number> | undefined;
    }>;
    readonly mark?: CanvasChartMark | undefined;
  }>;
  readonly links?: ReadonlyArray<{ readonly source: string; readonly target: string }> | undefined;
  readonly orientation?: CanvasChartOrientation | undefined;
  readonly scale?: CanvasChartScale | undefined;
  readonly referenceLines?:
    | ReadonlyArray<{ readonly value: number; readonly flags?: "above" | "below" | undefined }>
    | undefined;
  readonly valueLabels?: true | undefined;
  readonly unit?: string | undefined;
}): string | undefined {
  const readings = chartReadingsIssue(block);
  if (readings !== undefined) return readings;
  const marked = block.series.some((item) => item.mark !== undefined);
  if (block.chartType !== "bar-line" && marked) {
    return "Only a bar and line chart names a mark on its series.";
  }
  const called = block.series.flatMap((item) =>
    item.points.filter((point) => point.note !== undefined || point.emphasis !== undefined),
  );
  if (called.length > 0 && !CHART_TYPES_WITH_CALLOUTS.has(block.chartType)) {
    return "Only a line, area, scatter, bar, grouped bar, or distribution chart notes or emphasizes a point.";
  }
  if (called.filter((point) => point.note !== undefined).length > CANVAS_MAX_CHART_NOTES) {
    return `A chart carries at most ${String(CANVAS_MAX_CHART_NOTES)} point notes.`;
  }
  const points = block.series.flatMap((item) => item.points);
  if (block.chartType !== "waterfall" && points.some((point) => point.total !== undefined)) {
    return "Only a waterfall chart marks a step as a total.";
  }
  if (
    block.chartType !== "bullet" &&
    points.some((point) => point.target !== undefined || point.bands !== undefined)
  ) {
    return "Only a bullet chart names a target or bands.";
  }
  if (block.chartType === "sankey") return sankeyIssue(block.series.length, block.links);
  if (block.links !== undefined) return "Only a sankey chart carries links.";
  if (block.chartType === "waterfall") return waterfallIssue(block.series);
  if (block.chartType === "bullet") return bulletIssue(block.series);
  if (block.chartType === "slope") return slopeIssue(block.series);
  if (block.chartType === "pie" || block.chartType === "donut") {
    return partToWholeIssue(block.series);
  }
  if (block.chartType === "funnel") return funnelIssue(block.series);
  if (block.chartType === "radar") return radarIssue(block.series);
  if (
    block.chartType === "stacked-bar" ||
    block.chartType === "grouped-bar" ||
    block.chartType === "bar-line"
  ) {
    return alignedSeriesIssue(block.chartType, block.series);
  }
  return undefined;
}

function categoryKey(x: number | string): string {
  return typeof x === "number" ? `n:${String(x)}` : `s:${x}`;
}

function sankeyIssue(
  seriesCount: number,
  links: ReadonlyArray<{ readonly source: string; readonly target: string }> | undefined,
): string | undefined {
  if (seriesCount > 0) return "A sankey chart draws links, not series.";
  if (links === undefined || links.length === 0) return "A sankey chart needs at least one link.";
  const nodes = new Set<string>();
  for (const link of links) {
    nodes.add(link.source);
    nodes.add(link.target);
  }
  if (nodes.size > CANVAS_MAX_SANKEY_NODES) {
    return `A sankey chart names at most ${String(CANVAS_MAX_SANKEY_NODES)} nodes.`;
  }
  return undefined;
}

/** Why a category label cannot name a funnel stage or a radar axis. */
function categoryLabelIssue(x: number | string, what: string): string | undefined {
  if (typeof x !== "string" || x.trim() === "") return `A ${what} needs a label.`;
  if (x.length > CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH) {
    return `A ${what} label is at most ${String(CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH)} characters.`;
  }
  return undefined;
}

function funnelIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
): string | undefined {
  const only = series[0];
  if (series.length !== 1 || only === undefined) {
    return "A funnel chart needs one series of labeled stages.";
  }
  if (only.points.length > CANVAS_MAX_FUNNEL_STAGES) {
    return `A funnel chart has at most ${String(CANVAS_MAX_FUNNEL_STAGES)} stages.`;
  }
  const labels = new Set<string>();
  for (const point of only.points) {
    const issue = categoryLabelIssue(point.x, "funnel stage");
    if (issue !== undefined) return issue;
    if (labels.has(String(point.x))) return "A funnel chart lists each stage once.";
    labels.add(String(point.x));
  }
  return undefined;
}

function radarIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
): string | undefined {
  const first = series[0];
  if (first === undefined) return "A radar chart needs at least one series.";
  if (first.points.length < CANVAS_MIN_RADAR_AXES || first.points.length > CANVAS_MAX_RADAR_AXES) {
    return `A radar chart has ${String(CANVAS_MIN_RADAR_AXES)} to ${String(CANVAS_MAX_RADAR_AXES)} axes.`;
  }
  const labels = new Set<string>();
  for (const point of first.points) {
    const issue = categoryLabelIssue(point.x, "radar axis");
    if (issue !== undefined) return issue;
    if (labels.has(String(point.x))) return "A radar chart lists each axis once.";
    labels.add(String(point.x));
  }
  const keys = first.points.map((point) => categoryKey(point.x));
  for (const item of series) {
    const itemKeys = item.points.map((point) => categoryKey(point.x));
    if (itemKeys.length !== keys.length || itemKeys.some((key, index) => key !== keys[index])) {
      return "Every radar series lists the same axes in the same order.";
    }
  }
  return undefined;
}

/** Why a series cannot be the one series of labeled rows a chart draws, or undefined. */
function labeledRowsIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
  what: {
    readonly chart: string;
    readonly row: string;
    readonly rows: string;
    readonly max: number;
  },
): string | undefined {
  const only = series[0];
  if (series.length !== 1 || only === undefined) {
    return `A ${what.chart} chart needs one series of labeled ${what.rows}.`;
  }
  if (only.points.length > what.max) {
    return `A ${what.chart} chart has at most ${String(what.max)} ${what.rows}.`;
  }
  const labels = new Set<string>();
  for (const point of only.points) {
    const issue = categoryLabelIssue(point.x, `${what.chart} ${what.row}`);
    if (issue !== undefined) return issue;
    if (labels.has(String(point.x))) return `A ${what.chart} chart lists each ${what.row} once.`;
    labels.add(String(point.x));
  }
  return undefined;
}

function waterfallIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
): string | undefined {
  return labeledRowsIssue(series, {
    chart: "waterfall",
    row: "step",
    rows: "steps",
    max: CANVAS_MAX_WATERFALL_STEPS,
  });
}

function bulletIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{
      readonly x: number | string;
      readonly y: number;
      readonly target?: number | undefined;
    }>;
  }>,
): string | undefined {
  const rows = labeledRowsIssue(series, {
    chart: "bullet",
    row: "row",
    rows: "rows",
    max: CANVAS_MAX_BULLET_ROWS,
  });
  if (rows !== undefined) return rows;
  if (series[0]?.points.some((point) => point.target === undefined) === true) {
    return "Every bullet row names its target.";
  }
  return undefined;
}

function slopeIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
): string | undefined {
  const first = series[0];
  if (first === undefined) return "A slope chart needs at least one series.";
  if (series.length > CANVAS_MAX_SLOPE_SERIES) {
    return `A slope chart compares at most ${String(CANVAS_MAX_SLOPE_SERIES)} series.`;
  }
  const keys = first.points.map((point) => categoryKey(point.x));
  if (keys.length !== 2 || keys[0] === keys[1]) {
    return "A slope chart's series each hold two readings, at two different categories.";
  }
  for (const item of series) {
    const itemKeys = item.points.map((point) => categoryKey(point.x));
    if (itemKeys.length !== 2 || itemKeys[0] !== keys[0] || itemKeys[1] !== keys[1]) {
      return "Every slope series reads the same two categories in the same order.";
    }
  }
  return undefined;
}

function partToWholeIssue(
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
  }>,
): string | undefined {
  const only = series[0];
  if (series.length !== 1 || only === undefined) {
    return "A pie or donut chart needs one series of labeled slices.";
  }
  const labels = new Set<string>();
  for (const point of only.points) {
    if (typeof point.x !== "string" || point.x.trim() === "") {
      return "A pie or donut slice needs a label.";
    }
    if (!Number.isFinite(point.y) || point.y < 0) {
      return "A pie or donut slice needs a value that is not negative.";
    }
    if (labels.has(point.x)) return "A pie or donut chart lists each slice once.";
    labels.add(point.x);
  }
  return undefined;
}

function alignedSeriesIssue(
  chartType: string,
  series: ReadonlyArray<{
    readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
    readonly mark?: CanvasChartMark | undefined;
  }>,
): string | undefined {
  if (series.length < 2) {
    return "This chart needs at least two series that share categories.";
  }
  if (chartType === "bar-line") {
    if (series.some((item) => item.mark === undefined)) {
      return "A bar and line chart names each series as a bar or a line.";
    }
    const marks = new Set(series.map((item) => item.mark));
    if (!marks.has("bar") || !marks.has("line")) {
      return "A bar and line chart needs at least one bar series and one line series.";
    }
  }
  const first = series[0];
  if (first === undefined) return "This chart needs at least two series that share categories.";
  const keys = first.points.map((point) => categoryKey(point.x));
  if (new Set(keys).size !== keys.length) return "Each series lists a category once.";
  for (const item of series) {
    const itemKeys = item.points.map((point) => categoryKey(point.x));
    if (itemKeys.length !== keys.length || itemKeys.some((key, index) => key !== keys[index])) {
      return "Every series lists the same categories in the same order.";
    }
    if (chartType === "stacked-bar") {
      for (const point of item.points) {
        if (!Number.isFinite(point.y) || point.y < 0) {
          return "A stacked bar value is not negative.";
        }
      }
    }
  }
  return undefined;
}

/**
 * One step of a chart's data story: a short text the chart is pinned beside,
 * and the state the chart takes while the reader is on it. `highlight` keeps
 * the hue on the named series and draws the rest in the muted ink; `range`
 * zooms to the readings from one category or x value to another, both ends
 * included; `note` writes a short callout on one reading. A step that sets
 * none of them shows the whole chart as written.
 */
export const CanvasChartStoryStep = Schema.Struct({
  stepId: boundedToken("CanvasChartStoryStepId"),
  label: boundedNonEmptyText(CANVAS_MAX_CHART_STORY_LABEL_LENGTH),
  text: boundedNonEmptyText(CANVAS_MAX_CHART_STORY_TEXT_LENGTH),
  highlight: Schema.optional(
    Schema.Array(boundedToken("CanvasSeriesId")).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_SERIES),
    ),
  ),
  range: Schema.optional(
    Schema.Struct({
      from: Schema.Union([FiniteNumber, CanvasText]),
      to: Schema.Union([FiniteNumber, CanvasText]),
    }),
  ),
  note: Schema.optional(
    Schema.Struct({
      seriesId: boundedToken("CanvasSeriesId"),
      x: Schema.Union([FiniteNumber, CanvasText]),
      text: boundedNonEmptyText(CANVAS_MAX_CHART_NOTE_LENGTH),
    }),
  ),
});
export type CanvasChartStoryStep = typeof CanvasChartStoryStep.Type;

// A story steps a chart along one axis of categories or x values, with a
// callout on a reading, so it is told on the charts that carry callouts and
// read left to right or top to bottom.
const CHART_TYPES_WITH_STORY: ReadonlySet<string> = new Set([
  "line",
  "area",
  "scatter",
  "bar",
  "grouped-bar",
]);

/**
 * Why a chart's data story does not fit the chart, or undefined when it does.
 * Every step names series, readings, and categories the chart holds, a range
 * keeps at least one reading of every series, and a note sits inside its
 * step's range.
 */
export function canvasChartStoryIssue(block: {
  readonly chartType: string;
  readonly series: ReadonlyArray<{
    readonly seriesId: string;
    readonly points: ReadonlyArray<{ readonly x: number | string }>;
  }>;
  readonly smallMultiples?: true | undefined;
  readonly story?:
    | ReadonlyArray<{
        readonly stepId: string;
        readonly highlight?: ReadonlyArray<string> | undefined;
        readonly range?:
          | { readonly from: number | string; readonly to: number | string }
          | undefined;
        readonly note?: { readonly seriesId: string; readonly x: number | string } | undefined;
      }>
    | undefined;
}): string | undefined {
  const story = block.story;
  if (story === undefined) return undefined;
  if (!CHART_TYPES_WITH_STORY.has(block.chartType)) {
    return "Only a line, area, scatter, bar, or grouped bar chart tells a data story.";
  }
  if (block.smallMultiples !== undefined) {
    return "A chart that tells a data story draws its series together rather than as small multiples.";
  }
  if (story.length < CANVAS_MIN_CHART_STORY_STEPS || story.length > CANVAS_MAX_CHART_STORY_STEPS) {
    return `A data story has ${String(CANVAS_MIN_CHART_STORY_STEPS)} to ${String(CANVAS_MAX_CHART_STORY_STEPS)} steps.`;
  }
  const stepIds = new Set(story.map((step) => step.stepId));
  if (stepIds.size !== story.length) return "A data story lists each step once.";
  const series = new Map(block.series.map((item) => [item.seriesId, item]));
  const axis = canvasChartStoryAxis(block.series);
  for (const step of story) {
    const highlight = step.highlight ?? [];
    if (new Set(highlight).size !== highlight.length) {
      return "A story step highlights each series once.";
    }
    if (highlight.some((seriesId) => !series.has(seriesId))) {
      return "A story step highlights only series the chart holds.";
    }
    const range = step.range;
    if (range !== undefined && !canvasChartStoryRangeFits(block.series, axis, range)) {
      return "A story step's range runs from one reading's category or x value to a later one, and keeps a reading of every series.";
    }
    const note = step.note;
    if (note !== undefined) {
      const noted = series.get(note.seriesId);
      if (
        noted === undefined ||
        !noted.points.some((point) => categoryKey(point.x) === categoryKey(note.x))
      ) {
        return "A story step's note sits on a reading the chart holds.";
      }
      if (range !== undefined && !canvasChartStoryRangeTest(axis, range)(note.x)) {
        return "A story step's note sits on a reading inside its range.";
      }
    }
  }
  return undefined;
}

type StorySeries = ReadonlyArray<{
  readonly points: ReadonlyArray<{ readonly x: number | string }>;
}>;

type StoryRange = { readonly from: number | string; readonly to: number | string };

/**
 * A chart's axis as a story range reads it, worked out once a chart: whether
 * every reading sits on a number, so a range reads as an interval, and
 * otherwise each category's place along the axis in the order its series
 * first list them, so a range over named categories reads from one place to
 * another.
 */
export interface CanvasChartStoryAxis {
  readonly numeric: boolean;
  readonly places: ReadonlyMap<string, number>;
}

export function canvasChartStoryAxis(series: StorySeries): CanvasChartStoryAxis {
  const numeric = series.every((item) => item.points.every((point) => typeof point.x === "number"));
  const places = new Map<string, number>();
  if (!numeric) {
    for (const item of series) {
      for (const point of item.points) {
        const key = categoryKey(point.x);
        if (!places.has(key)) places.set(key, places.size);
      }
    }
  }
  return { numeric, places };
}

/**
 * Whether a reading at `x` falls inside a story range, worked out once a
 * range on an axis from `canvasChartStoryAxis`: between two numbers on a
 * numeric axis, or between two categories' places along the axis, both ends
 * included. Each reading then costs one lookup, so a story over a long chart
 * is read in time that grows with its readings rather than their square.
 */
export function canvasChartStoryRangeTest(
  axis: CanvasChartStoryAxis,
  range: StoryRange,
): (x: number | string) => boolean {
  if (axis.numeric) {
    const { from, to } = range;
    if (typeof from !== "number" || typeof to !== "number") return () => false;
    return (x) => typeof x === "number" && x >= from && x <= to;
  }
  const from = axis.places.get(categoryKey(range.from));
  const to = axis.places.get(categoryKey(range.to));
  if (from === undefined || to === undefined) return () => false;
  return (x) => {
    const at = axis.places.get(categoryKey(x));
    return at !== undefined && at >= from && at <= to;
  };
}

function canvasChartStoryRangeFits(
  series: StorySeries,
  axis: CanvasChartStoryAxis,
  range: StoryRange,
): boolean {
  if (axis.numeric) {
    if (typeof range.from !== "number" || typeof range.to !== "number") return false;
    if (range.from >= range.to) return false;
  } else {
    const from = axis.places.get(categoryKey(range.from));
    const to = axis.places.get(categoryKey(range.to));
    if (from === undefined || to === undefined || from >= to) return false;
  }
  const holds = canvasChartStoryRangeTest(axis, range);
  return series.every((item) => item.points.some((point) => holds(point.x)));
}

export const CanvasChartSourceSheet = Schema.Struct({
  blockId: CanvasBlockId,
  sheetId: boundedToken("CanvasSpreadsheetSheetId"),
  categoryRange: boundedNonEmptyText(64),
  series: Schema.Array(
    Schema.Struct({
      label: CanvasLabel,
      valueRange: boundedNonEmptyText(64),
      mark: Schema.optional(Schema.Literals(["bar", "line"])),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(CANVAS_MAX_SERIES)),
});
export type CanvasChartSourceSheet = typeof CanvasChartSourceSheet.Type;

export const CanvasChartBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("chart"),
  ...figureField,
  chartType: CanvasChartType,
  /** The finding the chart shows, as a sentence; the Canvas names the subject. */
  title: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_TITLE_LENGTH)),
  /** What is measured and over which span. */
  subtitle: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_TITLE_LENGTH)),
  series: Schema.Array(CanvasChartSeries).check(Schema.isMaxLength(CANVAS_MAX_SERIES)),
  /** A sankey's flows; every other chart type omits it. */
  links: Schema.optional(
    Schema.Array(CanvasChartLink).check(Schema.isMaxLength(CANVAS_MAX_SANKEY_LINKS)),
  ),
  /** How numeric axis values and readings read; absent groups by locale. */
  format: Schema.optional(CanvasNumberFormat),
  /** Optional binding to a spreadsheet block's sheet and ranges inside this artifact. */
  sourceSheet: Schema.optional(CanvasChartSourceSheet),
  /** Which way a bar or grouped bar chart's bars run; absent is vertical. */
  orientation: Schema.optional(CanvasChartOrientation),
  /** How the value axis spaces readings; absent is linear. */
  scale: Schema.optional(CanvasChartScale),
  /** Written after every value reading, such as "ms". */
  unit: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_UNIT_LENGTH)),
  /** Budgets, targets, or limits drawn across the plot. */
  referenceLines: Schema.optional(
    Schema.Array(CanvasChartReferenceLine).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_CHART_REFERENCE_LINES),
    ),
  ),
  /** Writes each bar's reading at its end. */
  valueLabels: Schema.optional(Schema.Literal(true)),
  /** A line, area, or bar chart draws each series as a small chart, on shared axes. */
  smallMultiples: Schema.optional(Schema.Literal(true)),
  /** A data story: steps of text the chart is pinned beside, each setting its state. */
  story: Schema.optional(
    Schema.Array(CanvasChartStoryStep).check(
      Schema.isMinLength(CANVAS_MIN_CHART_STORY_STEPS),
      Schema.isMaxLength(CANVAS_MAX_CHART_STORY_STEPS),
    ),
  ),
})

  .check(
    // The message names the rule the chart broke, so an author can fix it
    // rather than guess. A sheet-bound chart's series are read from its sheet
    // later, so only the rules that do not read them apply here.
    Schema.makeFilter((block) => {
      const readings = chartReadingsIssue(
        block.sourceSheet === undefined ? block : { ...block, series: [] },
      );
      if (readings !== undefined) return readings;
      if (block.sourceSheet !== undefined && CHART_TYPES_WITHOUT_SHEET.has(block.chartType)) {
        return "A waterfall, bullet, or slope chart holds its own readings rather than reading a sheet.";
      }
      if (block.sourceSheet !== undefined && block.story !== undefined) {
        return "A chart that tells a data story holds its own readings rather than reading a sheet.";
      }
      if (
        block.sourceSheet !== undefined &&
        block.series.some((series) =>
          series.points.some(
            (point) =>
              point.total !== undefined || point.target !== undefined || point.bands !== undefined,
          ),
        )
      ) {
        return "A chart that reads a sheet marks no point with total, target, or bands; those belong to a waterfall or bullet chart that holds its own readings.";
      }
      if (block.sourceSheet !== undefined) return true;
      const issue = canvasChartSeriesIssue(block);
      if (issue !== undefined) return `Chart series do not match the chart type. ${issue}`;
      const story = canvasChartStoryIssue(block);
      return story === undefined ? true : `The chart's data story does not fit it. ${story}`;
    }),
  );
export type CanvasChartBlock = typeof CanvasChartBlock.Type;

/**
 * How a treemap colours its cells.
 *
 * `categorical` assigns a hue per top-level group; `sequential` and
 * `diverging` read the colour measure as an ordered value. Diverging centres
 * on the mid-point of the colour domain, so a reading above the middle takes
 * the positive family and one below it the negative family.
 */
export const CanvasTreemapScale = Schema.Literals(["sequential", "diverging", "categorical"]);
export type CanvasTreemapScale = typeof CanvasTreemapScale.Type;

export const CanvasTreemapMeasureId = boundedToken("CanvasTreemapMeasureId");
export type CanvasTreemapMeasureId = typeof CanvasTreemapMeasureId.Type;

export const CanvasTreemapMeasure = Schema.Struct({
  measureId: CanvasTreemapMeasureId,
  label: CanvasLabel,
  format: Schema.optional(CanvasNumberFormat),
});
export type CanvasTreemapMeasure = typeof CanvasTreemapMeasure.Type;

/**
 * One node of a treemap hierarchy.
 *
 * A node names its parent rather than nesting its children: a nested tree at
 * the leaf budget would land past the Canvas depth budget before a repository
 * has named its packages. Values sit on leaves; a group's reading is the sum
 * of its children, so the picture never states a total the leaves do not.
 */
export const CanvasTreemapNode = Schema.Struct({
  nodeId: CanvasNodeId,
  parentId: Schema.optional(CanvasNodeId),
  label: boundedNonEmptyText(CANVAS_MAX_TREEMAP_LABEL_LENGTH),
  /** A leaf may name a manifest source; the host reauthorizes opening it. */
  sourceId: Schema.optional(CanvasSourceId),
  /** The leaf's value for each declared measure. Groups carry none. */
  values: Schema.optional(Schema.Record(CanvasTreemapMeasureId, FiniteNumber)),
});
export type CanvasTreemapNode = typeof CanvasTreemapNode.Type;

export const CanvasTreemapBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("treemap"),
  nodes: Schema.Array(CanvasTreemapNode).check(Schema.isMaxLength(CANVAS_MAX_TREEMAP_LEAVES)),
  measures: Schema.NonEmptyArray(CanvasTreemapMeasure).check(
    Schema.isMaxLength(CANVAS_MAX_TREEMAP_MEASURES),
  ),
  /** The measure rectangles are sized by when the block first draws. */
  sizeBy: CanvasTreemapMeasureId,
  /** The measure cells are coloured by when the block first draws. */
  colorBy: CanvasTreemapMeasureId,
  colorScale: Schema.optional(CanvasTreemapScale),
  /** The node a static export starts from; absent draws the whole hierarchy. */
  startNodeId: Schema.optional(CanvasNodeId),
});
export type CanvasTreemapBlock = typeof CanvasTreemapBlock.Type;

/**
 * A grid coloured by value.
 *
 * A matrix names its rows and columns and carries a sparse cell per
 * coordinate; a calendar carries one reading per date. Both read a value
 * through the shared scale roles (`sequential` or `diverging`), and both draw
 * a missing coordinate apart from a zero: an absent cell is not a reading of
 * nothing.
 */
export const CanvasHeatmapScale = Schema.Literals(["sequential", "diverging"]);
export type CanvasHeatmapScale = typeof CanvasHeatmapScale.Type;

export const CanvasHeatmapLayout = Schema.Literals(["matrix", "calendar"]);
export type CanvasHeatmapLayout = typeof CanvasHeatmapLayout.Type;

export const CanvasHeatmapRowId = boundedToken("CanvasHeatmapRowId");
export type CanvasHeatmapRowId = typeof CanvasHeatmapRowId.Type;
export const CanvasHeatmapColumnId = boundedToken("CanvasHeatmapColumnId");
export type CanvasHeatmapColumnId = typeof CanvasHeatmapColumnId.Type;

export const CanvasHeatmapRow = Schema.Struct({
  rowId: CanvasHeatmapRowId,
  label: CanvasLabel,
});
export type CanvasHeatmapRow = typeof CanvasHeatmapRow.Type;

export const CanvasHeatmapColumn = Schema.Struct({
  columnId: CanvasHeatmapColumnId,
  label: CanvasLabel,
});
export type CanvasHeatmapColumn = typeof CanvasHeatmapColumn.Type;

const CanvasHeatmapNote = boundedText(CANVAS_MAX_HEATMAP_NOTE_LENGTH);

/**
 * One coloured reading at a row and column.
 *
 * A cell names its axes by id rather than by index, so the picture keeps the
 * author's labels when rows are sorted by total as view state, and a
 * coordinate that is not listed reads as missing rather than as zero.
 */
export const CanvasHeatmapCell = Schema.Struct({
  rowId: CanvasHeatmapRowId,
  columnId: CanvasHeatmapColumnId,
  value: FiniteNumber,
  note: Schema.optional(CanvasHeatmapNote),
});
export type CanvasHeatmapCell = typeof CanvasHeatmapCell.Type;

/**
 * A calendar date as `YYYY-MM-DD`; a rolled-over value such as 2026-02-30
 * fails. A heatmap's days and a document's date share it.
 */
export const CanvasCalendarDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter(
    (value) => {
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    },
    { message: "A date must be a real calendar date." },
  ),
);
export type CanvasCalendarDate = typeof CanvasCalendarDate.Type;
export const CanvasHeatmapDate = CanvasCalendarDate;
export type CanvasHeatmapDate = CanvasCalendarDate;

export const CanvasHeatmapDay = Schema.Struct({
  date: CanvasHeatmapDate,
  value: FiniteNumber,
  note: Schema.optional(CanvasHeatmapNote),
});
export type CanvasHeatmapDay = typeof CanvasHeatmapDay.Type;

const CanvasHeatmapFields = {
  ...CanvasBlockFields,
  kind: Schema.Literal("heatmap"),
  /** The reading's name, shown on the legend and in the tooltip. */
  valueLabel: Schema.optional(CanvasLabel),
  /** How each reading reads; absent groups by locale. */
  format: Schema.optional(CanvasNumberFormat),
  scale: Schema.optional(CanvasHeatmapScale),
} as const;

export const CanvasHeatmapMatrixBlock = Schema.Struct({
  ...CanvasHeatmapFields,
  layout: Schema.Literal("matrix"),
  rows: Schema.NonEmptyArray(CanvasHeatmapRow).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_ROWS)),
  columns: Schema.NonEmptyArray(CanvasHeatmapColumn).check(
    Schema.isMaxLength(CANVAS_MAX_HEATMAP_COLUMNS),
  ),
  cells: Schema.Array(CanvasHeatmapCell).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_CELLS)),
});
export type CanvasHeatmapMatrixBlock = typeof CanvasHeatmapMatrixBlock.Type;

export const CanvasHeatmapCalendarBlock = Schema.Struct({
  ...CanvasHeatmapFields,
  layout: Schema.Literal("calendar"),
  days: Schema.NonEmptyArray(CanvasHeatmapDay).check(Schema.isMaxLength(CANVAS_MAX_HEATMAP_DAYS)),
});
export type CanvasHeatmapCalendarBlock = typeof CanvasHeatmapCalendarBlock.Type;

export const CanvasHeatmapBlock = Schema.Union([
  CanvasHeatmapMatrixBlock,
  CanvasHeatmapCalendarBlock,
]);
export type CanvasHeatmapBlock = typeof CanvasHeatmapBlock.Type;

/**
 * How a bar list colours its bars.
 *
 * `neutral` draws every bar in the same ink, which is right when the ranking
 * itself is the point; `sequential` reads each bar's length through the shared
 * scale, which is right when the magnitude is. Absent reads as neutral.
 */
export const CanvasBarListScale = Schema.Literals(["neutral", "sequential"]);
export type CanvasBarListScale = typeof CanvasBarListScale.Type;

/**
 * One ranked entry: a name, its magnitude, and an optional second reading.
 *
 * The label may be a path, which the renderer draws in the shared path style;
 * when the row names a manifest `sourceId`, it also offers Open file through
 * the allowlisted open-source action. Values are magnitudes, so a negative
 * value is refused: a bar's length cannot be less than none.
 */
export const CanvasBarListRow = Schema.Struct({
  label: CanvasLabel,
  value: FiniteNumber,
  secondaryValue: Schema.optional(FiniteNumber),
  sourceId: Schema.optional(CanvasSourceId),
});
export type CanvasBarListRow = typeof CanvasBarListRow.Type;

export const CanvasBarListBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("bar-list"),
  rows: Schema.NonEmptyArray(CanvasBarListRow).check(Schema.isMaxLength(CANVAS_MAX_BAR_LIST_ROWS)),
  /** The reading's name, shown in the tooltip and the table header. */
  valueLabel: Schema.optional(CanvasLabel),
  /** The second reading's name, when rows carry one. */
  secondaryLabel: Schema.optional(CanvasLabel),
  /** How each value reads; absent groups by locale. */
  format: Schema.optional(CanvasNumberFormat),
  /** How the second reading reads; defaults to the primary format. */
  secondaryFormat: Schema.optional(CanvasNumberFormat),
  scale: Schema.optional(CanvasBarListScale),
});
export type CanvasBarListBlock = typeof CanvasBarListBlock.Type;

/**
 * A comparison or decision matrix: options as columns, criteria as rows.
 *
 * Options and criteria take node identifiers so a comment can anchor to a
 * column or a row through the existing node anchor; the board contract has no
 * cell coordinate, so a cell is commented on through its row or column. A cell
 * names its coordinate by id, so a reader may reorder the options by their
 * weighted score as view state without moving a reading to another option.
 */
export const CanvasMatrixOptionId = CanvasNodeId;
export const CanvasMatrixCriterionId = CanvasNodeId;

const CanvasMatrixNote = boundedText(CANVAS_MAX_MATRIX_NOTE_LENGTH);

export const CanvasMatrixOption = Schema.Struct({
  optionId: CanvasMatrixOptionId,
  label: CanvasLabel,
  /** A short line under the option's name, e.g. "managed, EU region". */
  detail: Schema.optional(CanvasMatrixNote),
});
export type CanvasMatrixOption = typeof CanvasMatrixOption.Type;

/**
 * Which end of a criterion is good. `lower` turns the reading round before it
 * counts toward a weighted score, so a low cost or a "no" on lock-in scores
 * well. Absent reads as higher.
 */
export const CanvasMatrixPreference = Schema.Literals(["higher", "lower"]);
export type CanvasMatrixPreference = typeof CanvasMatrixPreference.Type;

export const CanvasMatrixCriterion = Schema.Struct({
  criterionId: CanvasMatrixCriterionId,
  label: CanvasLabel,
  /** Relative importance; absent counts as 1, and 0 keeps the row out of the score. */
  weight: Schema.optional(
    FiniteNumber.check(Schema.isBetween({ minimum: 0, maximum: CANVAS_MAX_MATRIX_WEIGHT })),
  ),
  prefer: Schema.optional(CanvasMatrixPreference),
  detail: Schema.optional(CanvasMatrixNote),
});
export type CanvasMatrixCriterion = typeof CanvasMatrixCriterion.Type;

export const CanvasMatrixGlyph = Schema.Literals(["yes", "partial", "no"]);
export type CanvasMatrixGlyph = typeof CanvasMatrixGlyph.Type;

const CanvasMatrixCellCoordinate = {
  criterionId: CanvasMatrixCriterionId,
  optionId: CanvasMatrixOptionId,
  /** Why the cell reads as it does; listed under the matrix, numbered. */
  note: Schema.optional(CanvasMatrixNote),
} as const;

// One reading per cell: a score, a short text, or a yes / partial / no glyph.
// Each shape is strict, so a cell carrying two readings matches none of them
// and is refused rather than drawn as whichever the decoder tried first.
export const CanvasMatrixScoreCell = Schema.Struct({
  ...CanvasMatrixCellCoordinate,
  score: FiniteNumber,
});
export const CanvasMatrixTextCell = Schema.Struct({
  ...CanvasMatrixCellCoordinate,
  text: boundedNonEmptyText(CANVAS_MAX_MATRIX_CELL_TEXT_LENGTH),
});
export const CanvasMatrixGlyphCell = Schema.Struct({
  ...CanvasMatrixCellCoordinate,
  glyph: CanvasMatrixGlyph,
});
export const CanvasMatrixCell = Schema.Union([
  CanvasMatrixScoreCell,
  CanvasMatrixTextCell,
  CanvasMatrixGlyphCell,
]);
export type CanvasMatrixCell = typeof CanvasMatrixCell.Type;

/** The scale scores are read on, e.g. 1 to 5. Absent spans zero to the largest score. */
export const CanvasMatrixScoreRange = Schema.Struct({
  min: FiniteNumber,
  max: FiniteNumber,
})

  .check(
    Schema.makeFilter((range) => range.min < range.max, {
      message: "A comparison matrix score range must run from a lower to a higher score.",
    }),
  );
export type CanvasMatrixScoreRange = typeof CanvasMatrixScoreRange.Type;

export const CanvasComparisonMatrixBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("comparison-matrix"),
  options: Schema.NonEmptyArray(CanvasMatrixOption).check(
    Schema.isMaxLength(CANVAS_MAX_MATRIX_OPTIONS),
  ),
  criteria: Schema.NonEmptyArray(CanvasMatrixCriterion).check(
    Schema.isMaxLength(CANVAS_MAX_MATRIX_CRITERIA),
  ),
  cells: Schema.Array(CanvasMatrixCell).check(Schema.isMaxLength(CANVAS_MAX_MATRIX_CELLS)),
  scoreRange: Schema.optional(CanvasMatrixScoreRange),
  /** The option the author recommends; drawn apart, never inferred from the scores. */
  recommendedOptionId: Schema.optional(CanvasMatrixOptionId),
  /** Why the recommended option, in a sentence or two. */
  recommendation: Schema.optional(boundedText(CANVAS_MAX_MATRIX_NOTE_LENGTH * 2)),
});
export type CanvasComparisonMatrixBlock = typeof CanvasComparisonMatrixBlock.Type;

/**
 * Math written in a TeX-like markup subset and drawn, never run.
 *
 * `display` is one formula set on its own line, with an optional caption that
 * names it for a reader who hears it rather than sees it. `inline` is a
 * paragraph of prose runs and formula runs, so a sentence can carry `x^2`
 * without the whole sentence becoming markup. The source is the reading: it
 * is what export writes, what an assistive reader can reach beside the drawn
 * MathML, and what a reader sees when a formula cannot be drawn. The domain
 * policy refuses the commands that would define macros, link, embed, or
 * recolour, so a formula cannot carry behaviour or step outside the theme.
 */
const CanvasMathSource = boundedNonEmptyText(CANVAS_MAX_MATH_SOURCE_LENGTH);

export const CanvasMathDisplayBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("math"),
  layout: Schema.Literal("display"),
  ...figureField,
  source: CanvasMathSource,
  /** What the formula is, e.g. "Bayes' theorem"; drawn under it and read first. */
  caption: Schema.optional(boundedNonEmptyText(CANVAS_MAX_MATH_CAPTION_LENGTH)),
});
export type CanvasMathDisplayBlock = typeof CanvasMathDisplayBlock.Type;

// One run is either prose or a formula. Each shape is strict, so a run naming
// both reads as neither and is refused rather than drawn as whichever matched.
// Prose keeps its edge spaces: they are what separate a word from the formula
// beside it, so a prose run need only hold something other than whitespace.
export const CanvasMathTextRun = Schema.Struct({
  text: boundedText(CANVAS_MAX_MATH_PARAGRAPH_LENGTH).check(
    Schema.makeFilter((value) => value.trim().length > 0, {
      message: "A math paragraph's prose run must not be blank.",
    }),
  ),
});
export const CanvasMathFormulaRun = Schema.Struct({
  math: CanvasMathSource,
});
export const CanvasMathRun = Schema.Union([CanvasMathTextRun, CanvasMathFormulaRun]);
export type CanvasMathRun = typeof CanvasMathRun.Type;

export const CanvasMathInlineBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("math"),
  layout: Schema.Literal("inline"),
  runs: Schema.NonEmptyArray(CanvasMathRun).check(Schema.isMaxLength(CANVAS_MAX_MATH_RUNS)),
});
export type CanvasMathInlineBlock = typeof CanvasMathInlineBlock.Type;

export type CanvasMathBlock = CanvasMathDisplayBlock | CanvasMathInlineBlock;

export const CanvasTimelineItem = Schema.Struct({
  itemId: boundedToken("CanvasTimelineItemId"),
  title: CanvasLabel,
  startAt: UtcTimestamp,
  endAt: Schema.optional(UtcTimestamp),
  status: Schema.optional(CanvasStatusTone),
  detail: Schema.optional(CanvasText),
});
export type CanvasTimelineItem = typeof CanvasTimelineItem.Type;

export const CanvasTimelineBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("timeline"),
  items: Schema.Array(CanvasTimelineItem).check(Schema.isMaxLength(CANVAS_MAX_TIMELINE_ITEMS)),
});
export type CanvasTimelineBlock = typeof CanvasTimelineBlock.Type;

// Diagram v2 fields: a node may carry an explicit user or agent placement, and
// a diagram may declare whether its layout is authoritative (manual) or
// generated (auto). Layout revisions mint a new immutable Canvas version with
// the authoring actor recorded in provenance.
/**
 * The node roles the layout draws as shapes: a process is a box, a decision a
 * diamond, a terminator a pill, and a node without a role the plain rounded
 * box. Before version 19 a role was free text no renderer read; a block that
 * declares version 19 or newer may only use these, and the domain policy
 * refuses anything else there. An older block keeps whatever it wrote and
 * draws every node as the plain box, even a role that names a shape.
 */
export const CANVAS_DIAGRAM_NODE_ROLES = ["process", "decision", "terminator"] as const;
export const CanvasDiagramNodeRole = Schema.Literals(CANVAS_DIAGRAM_NODE_ROLES);
export type CanvasDiagramNodeRole = typeof CanvasDiagramNodeRole.Type;

/** Whether a line ends in an arrowhead, or is dashed to read as optional or async. */
export const CanvasDiagramEdgeStyle = Schema.Literals(["line", "arrow", "dashed"]);
export type CanvasDiagramEdgeStyle = typeof CanvasDiagramEdgeStyle.Type;

/**
 * A diagram tone is a theme role, never a colour: neutral, the accent, and the
 * success, warning, and danger roles. A tone is emphasis beside the label and
 * the line style, never the only thing that carries a distinction.
 */
export const CanvasDiagramTone = Schema.Literals([
  "neutral",
  "accent",
  "success",
  "warning",
  "danger",
]);
export type CanvasDiagramTone = typeof CanvasDiagramTone.Type;

/**
 * The generic infrastructure glyphs a diagram node may carry. The list is
 * closed and names kinds of thing, never a vendor or a product, so a renderer
 * draws its own glyph for each and an export needs no image.
 */
export const CANVAS_DIAGRAM_NODE_ICONS = [
  "client",
  "browser",
  "mobile",
  "server",
  "service",
  "database",
  "cache",
  "queue",
  "storage",
  "cdn",
  "gateway",
  "auth",
  "function",
  "external",
  "user",
  "analytics",
] as const;
export const CanvasDiagramNodeIcon = Schema.Literals(CANVAS_DIAGRAM_NODE_ICONS);
export type CanvasDiagramNodeIcon = typeof CanvasDiagramNodeIcon.Type;

export const CanvasDiagramNode = Schema.Struct({
  nodeId: CanvasNodeId,
  label: CanvasLabel,
  role: Schema.optional(boundedToken("CanvasNodeRole")),
  icon: Schema.optional(CanvasDiagramNodeIcon),
  /** A short subtitle under the label, such as a technology or a port. */
  detail: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DIAGRAM_DETAIL_LENGTH)),
  x: Schema.optional(FiniteNumber),
  y: Schema.optional(FiniteNumber),
  positioned: Schema.optional(Schema.Literal(true)),
});
export type CanvasDiagramNode = typeof CanvasDiagramNode.Type;

export const CanvasDiagramLayoutKind = Schema.Literals(["auto", "manual"]);
export type CanvasDiagramLayoutKind = typeof CanvasDiagramLayoutKind.Type;

export const CanvasDiagramEdge = Schema.Struct({
  edgeId: CanvasEdgeId,
  source: CanvasNodeId,
  target: CanvasNodeId,
  label: Schema.optional(CanvasLabel),
  style: Schema.optional(CanvasDiagramEdgeStyle),
  tone: Schema.optional(CanvasDiagramTone),
});
export type CanvasDiagramEdge = typeof CanvasDiagramEdge.Type;

/**
 * A named box drawn around some of a diagram's nodes.
 *
 * Groups are what turn a graph into an architecture sketch: the boundary
 * between a client and a server is the point of the drawing, not decoration on
 * top of it. A node may sit in at most one group, so the boundary a reader sees
 * is the one the author meant.
 */
export const CanvasDiagramGroup = Schema.Struct({
  groupId: boundedToken("CanvasGroupId"),
  label: CanvasLabel,
  nodeIds: Schema.Array(CanvasNodeId).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  /** A region's tone, so a zone map reads as areas rather than outlines. */
  tone: Schema.optional(CanvasDiagramTone),
  /**
   * The group this one sits inside, so a cloud region can hold its zones. The
   * domain policy refuses an unknown parent, a cycle, and nesting deeper than
   * `CANVAS_MAX_DIAGRAM_GROUP_DEPTH`.
   */
  parentGroupId: Schema.optional(boundedToken("CanvasGroupId")),
});
export type CanvasDiagramGroup = typeof CanvasDiagramGroup.Type;

/**
 * Whether a block uses a diagram field introduced at the design-fields
 * version. Reads loose fields so the domain's declared-version check can ask
 * the same question of a document that did not decode.
 */
export function canvasDiagramUsesRichFields(block: {
  readonly kind?: unknown;
  readonly nodes?: unknown;
  readonly groups?: unknown;
}): boolean {
  if (block.kind !== "diagram") return false;
  return (
    anyItemCarries(block.nodes, ["icon", "detail"]) ||
    anyItemCarries(block.groups, ["parentGroupId"])
  );
}

/** Whether any item of a loosely read list sets one of the named fields. */
function anyItemCarries(items: unknown, fields: ReadonlyArray<string>): boolean {
  return (
    Array.isArray(items) &&
    items.some(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        fields.some((field) => (item as Record<string, unknown>)[field] !== undefined),
    )
  );
}

/** Whether a block uses a diagram field introduced at the diagram-styles version. */
export function canvasDiagramUsesStyles(block: {
  readonly kind?: unknown;
  readonly edges?: unknown;
  readonly groups?: unknown;
}): boolean {
  if (block.kind !== "diagram") return false;
  return anyItemCarries(block.edges, ["style", "tone"]) || anyItemCarries(block.groups, ["tone"]);
}

/** Whether a role is one the layout draws as a shape. */
export function isCanvasDiagramNodeRole(role: unknown): role is CanvasDiagramNodeRole {
  return CANVAS_DIAGRAM_NODE_ROLES.some((known) => known === role);
}

/** Which way the diagram reads. Layout follows it; it is never inferred. */
export const CanvasDiagramFlow = Schema.Literals(["down", "right"]);
export type CanvasDiagramFlow = typeof CanvasDiagramFlow.Type;

export const CanvasDiagramBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("diagram"),
  ...figureField,
  nodes: Schema.Array(CanvasDiagramNode).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  edges: Schema.Array(CanvasDiagramEdge).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_EDGES)),
  groups: Schema.optional(
    Schema.Array(CanvasDiagramGroup).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_GROUPS)),
  ),
  flow: Schema.optional(CanvasDiagramFlow),
  layout: Schema.optional(CanvasDiagramLayoutKind),
});
export type CanvasDiagramBlock = typeof CanvasDiagramBlock.Type;

/**
 * A sequence diagram beside the generic node/edge board.
 *
 * Participants and messages use the board's node and edge identifiers so a
 * comment can anchor to either. Activations span messages in order on one
 * participant's lifeline. Notes are annotations, not a second graph. The
 * arrays are bounded by the diagram budgets: participants are nodes, messages
 * are edges, notes are groups.
 */
export const CanvasSequenceParticipant = Schema.Struct({
  participantId: CanvasNodeId,
  label: CanvasLabel,
});
export type CanvasSequenceParticipant = typeof CanvasSequenceParticipant.Type;

export const CanvasSequenceMessage = Schema.Struct({
  messageId: CanvasEdgeId,
  from: CanvasNodeId,
  to: CanvasNodeId,
  label: CanvasLabel,
});
export type CanvasSequenceMessage = typeof CanvasSequenceMessage.Type;

export const CanvasSequenceActivation = Schema.Struct({
  activationId: boundedToken("CanvasActivationId"),
  participantId: CanvasNodeId,
  startMessageId: CanvasEdgeId,
  endMessageId: CanvasEdgeId,
});
export type CanvasSequenceActivation = typeof CanvasSequenceActivation.Type;

export const CanvasSequenceNote = Schema.Struct({
  noteId: boundedToken("CanvasNoteId"),
  text: CanvasLabel,
  participantId: Schema.optional(CanvasNodeId),
  afterMessageId: Schema.optional(CanvasEdgeId),
});
export type CanvasSequenceNote = typeof CanvasSequenceNote.Type;

export const CanvasSequenceBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("sequence"),
  ...figureField,
  participants: Schema.Array(CanvasSequenceParticipant).check(
    Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES),
  ),
  messages: Schema.Array(CanvasSequenceMessage).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_EDGES)),
  activations: Schema.optional(
    Schema.Array(CanvasSequenceActivation).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  ),
  notes: Schema.optional(
    Schema.Array(CanvasSequenceNote).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_GROUPS)),
  ),
});
export type CanvasSequenceBlock = typeof CanvasSequenceBlock.Type;

/**
 * A state diagram beside the generic node/edge board.
 *
 * Nesting is a parent id rather than a nested object, so a transition list
 * stays inside the Canvas depth budget. States are nodes and transitions are
 * edges, under the same budgets as a board. A transition names itself; an
 * initial or final state is a role, not a second block.
 */
export const CanvasStateRole = Schema.Literals(["initial", "final"]);
export type CanvasStateRole = typeof CanvasStateRole.Type;

export const CanvasStateNode = Schema.Struct({
  stateId: CanvasNodeId,
  label: CanvasLabel,
  role: Schema.optional(CanvasStateRole),
  parentId: Schema.optional(CanvasNodeId),
});
export type CanvasStateNode = typeof CanvasStateNode.Type;

export const CanvasStateTransition = Schema.Struct({
  transitionId: CanvasEdgeId,
  source: CanvasNodeId,
  target: CanvasNodeId,
  label: CanvasLabel,
});
export type CanvasStateTransition = typeof CanvasStateTransition.Type;

export const CanvasStateBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("state"),
  ...figureField,
  states: Schema.Array(CanvasStateNode).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  transitions: Schema.Array(CanvasStateTransition).check(
    Schema.isMaxLength(CANVAS_MAX_DIAGRAM_EDGES),
  ),
});
export type CanvasStateBlock = typeof CanvasStateBlock.Type;

/**
 * How many of one thing sit at one end of a relationship.
 *
 * The four cardinalities a data model needs: exactly one, at most one, any
 * number, and one or more. They are named rather than drawn as a number so the
 * picture and the export read the same word, and a rolled-back runtime that
 * never learned a new value still refuses it as a corrupt document.
 */
export const CanvasErCardinality = Schema.Literals(["one", "zero-or-one", "many", "one-or-many"]);
export type CanvasErCardinality = typeof CanvasErCardinality.Type;

export const CanvasErAttribute = Schema.Struct({
  attributeId: boundedToken("CanvasErAttributeId"),
  name: CanvasLabel,
  /** The attribute's type, e.g. `uuid` or `text`. Free text, not a type system. */
  type: CanvasLabel,
  /** Whether the attribute is (part of) the entity's key. Absent reads as false. */
  key: Schema.optional(Schema.Literal(true)),
});
export type CanvasErAttribute = typeof CanvasErAttribute.Type;

/** An entity and its named attributes. Attributes nest one level, never deeper. */
export const CanvasErEntity = Schema.Struct({
  entityId: CanvasNodeId,
  label: CanvasLabel,
  attributes: Schema.Array(CanvasErAttribute).check(
    Schema.isMaxLength(CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY),
  ),
});
export type CanvasErEntity = typeof CanvasErEntity.Type;

/**
 * A relationship between two entities.
 *
 * Cardinality is named at each end, so a reader never has to infer "one to
 * many" from an arrow head the drawing happens to use. The label is optional;
 * a relationship without one is still a relationship.
 */
export const CanvasErRelationship = Schema.Struct({
  relationshipId: CanvasEdgeId,
  source: CanvasNodeId,
  target: CanvasNodeId,
  sourceCardinality: CanvasErCardinality,
  targetCardinality: CanvasErCardinality,
  label: Schema.optional(CanvasLabel),
});
export type CanvasErRelationship = typeof CanvasErRelationship.Type;

export const CanvasErBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("er"),
  ...figureField,
  entities: Schema.Array(CanvasErEntity).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  relationships: Schema.Array(CanvasErRelationship).check(
    Schema.isMaxLength(CANVAS_MAX_DIAGRAM_EDGES),
  ),
});
export type CanvasErBlock = typeof CanvasErBlock.Type;

/** Who owns a lane: a person or role (`actor`) or a group (`team`). */
export const CanvasSwimlaneKind = Schema.Literals(["actor", "team"]);
export type CanvasSwimlaneKind = typeof CanvasSwimlaneKind.Type;

/** A lane, ordered by its position in the block. Absent kind reads as `actor`. */
export const CanvasSwimlaneLane = Schema.Struct({
  laneId: boundedToken("CanvasSwimlaneLaneId"),
  label: CanvasLabel,
  kind: Schema.optional(CanvasSwimlaneKind),
});
export type CanvasSwimlaneLane = typeof CanvasSwimlaneLane.Type;

/**
 * A step in a lane. A decision step is a step with a branch, named as a flag
 * rather than a second block kind so the lane order is unaffected.
 */
export const CanvasSwimlaneStep = Schema.Struct({
  stepId: CanvasNodeId,
  laneId: boundedToken("CanvasSwimlaneLaneId"),
  label: CanvasLabel,
  decision: Schema.optional(Schema.Literal(true)),
});
export type CanvasSwimlaneStep = typeof CanvasSwimlaneStep.Type;

export const CanvasSwimlaneConnection = Schema.Struct({
  connectionId: CanvasEdgeId,
  source: CanvasNodeId,
  target: CanvasNodeId,
  label: Schema.optional(CanvasLabel),
});
export type CanvasSwimlaneConnection = typeof CanvasSwimlaneConnection.Type;

export const CanvasSwimlaneBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("swimlane"),
  ...figureField,
  lanes: Schema.NonEmptyArray(CanvasSwimlaneLane).check(
    Schema.isMaxLength(CANVAS_MAX_SWIMLANE_LANES),
  ),
  steps: Schema.Array(CanvasSwimlaneStep).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
  connections: Schema.Array(CanvasSwimlaneConnection).check(
    Schema.isMaxLength(CANVAS_MAX_DIAGRAM_EDGES),
  ),
});
export type CanvasSwimlaneBlock = typeof CanvasSwimlaneBlock.Type;

const CanvasMindmapNote = boundedText(CANVAS_MAX_MINDMAP_NOTE_LENGTH);

/**
 * One topic of a mind map.
 *
 * A topic names its parent rather than nesting: a nested tree would land past
 * the Canvas depth budget before a map named its branches. Exactly one topic
 * has no parent — the root — and the parent chain never loops.
 */
export const CanvasMindmapNode = Schema.Struct({
  nodeId: CanvasNodeId,
  label: CanvasLabel,
  parentId: Schema.optional(CanvasNodeId),
  note: Schema.optional(CanvasMindmapNote),
});
export type CanvasMindmapNode = typeof CanvasMindmapNode.Type;

export const CanvasMindmapBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("mindmap"),
  ...figureField,
  nodes: Schema.Array(CanvasMindmapNode).check(Schema.isMaxLength(CANVAS_MAX_DIAGRAM_NODES)),
});
export type CanvasMindmapBlock = typeof CanvasMindmapBlock.Type;

const CanvasLineNumber = Schema.Int.check(Schema.isGreaterThan(0));

export const CanvasCodeExcerptBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("code-excerpt"),
  language: boundedToken("CanvasLanguage"),
  code: CanvasNonEmptyText,
  sourceId: Schema.optional(CanvasSourceId),
  startLine: Schema.optional(CanvasLineNumber),
  endLine: Schema.optional(CanvasLineNumber),
});
export type CanvasCodeExcerptBlock = typeof CanvasCodeExcerptBlock.Type;

export const CanvasPseudocodeBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("pseudocode"),
  code: CanvasNonEmptyText,
});
export type CanvasPseudocodeBlock = typeof CanvasPseudocodeBlock.Type;

export const CanvasDiffLine = Schema.Struct({
  kind: Schema.Literals(["add", "remove", "context"]),
  text: CanvasText,
});
export type CanvasDiffLine = typeof CanvasDiffLine.Type;

export const CanvasDiffHunk = Schema.Struct({
  header: CanvasLabel,
  lines: Schema.Array(CanvasDiffLine).check(Schema.isMaxLength(CANVAS_MAX_DIFF_LINES)),
});
export type CanvasDiffHunk = typeof CanvasDiffHunk.Type;

export const CanvasDiffBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("diff"),
  sourceId: Schema.optional(CanvasSourceId),
  hunks: Schema.Array(CanvasDiffHunk).check(Schema.isMaxLength(CANVAS_MAX_DIFF_HUNKS)),
});
export type CanvasDiffBlock = typeof CanvasDiffBlock.Type;

export const CanvasSourceReferenceBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("source-reference"),
  sourceId: CanvasSourceId,
  label: CanvasLabel,
  detail: Schema.optional(CanvasText),
});
export type CanvasSourceReferenceBlock = typeof CanvasSourceReferenceBlock.Type;

export const CanvasSummaryKind = Schema.Literals([
  "task",
  "thread",
  "subagent",
  "provider",
  "model",
  "usage",
  "test",
  "pull-request",
]);
export type CanvasSummaryKind = typeof CanvasSummaryKind.Type;

export const CanvasSummaryItem = Schema.Struct({
  label: CanvasLabel,
  value: Schema.optional(CanvasScalar),
  status: Schema.optional(CanvasStatusTone),
});
export type CanvasSummaryItem = typeof CanvasSummaryItem.Type;

export const CanvasSummaryBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("summary"),
  summaryKind: CanvasSummaryKind,
  title: CanvasLabel,
  items: Schema.Array(CanvasSummaryItem).check(Schema.isMaxLength(CANVAS_MAX_SUMMARY_ITEMS)),
});
export type CanvasSummaryBlock = typeof CanvasSummaryBlock.Type;

// A plan is phases of tasks that the person and the agent both work in. A
// task's links are manifest source ids (a thread, PR, file, or source the
// Canvas already declares), never free paths or URLs, so a plan carries no
// authority the manifest does not. `view` is the author's preferred view; a
// reader may switch it without revising the Canvas.
//
// Tasks sit in one list that names each task's phase rather than nesting
// inside phases: nested, a task's dependency list lands past the Canvas depth
// budget the policy enforces on every version envelope.
export const CanvasPlanTaskStatus = Schema.Literals(["todo", "doing", "blocked", "done"]);
export type CanvasPlanTaskStatus = typeof CanvasPlanTaskStatus.Type;

export const CanvasPlanView = Schema.Literals(["checklist", "kanban", "timeline", "gantt"]);
export type CanvasPlanView = typeof CanvasPlanView.Type;

export const CanvasPlanOwner = Schema.Struct({
  kind: Schema.Literals(["person", "agent"]),
  label: Schema.optional(CanvasLabel),
});
export type CanvasPlanOwner = typeof CanvasPlanOwner.Type;

export const CanvasPlanTaskId = boundedToken("CanvasPlanTaskId");
export type CanvasPlanTaskId = typeof CanvasPlanTaskId.Type;

export const CanvasPlanPhaseId = boundedToken("CanvasPlanPhaseId");
export type CanvasPlanPhaseId = typeof CanvasPlanPhaseId.Type;

export const CanvasPlanPhase = Schema.Struct({
  phaseId: CanvasPlanPhaseId,
  title: CanvasLabel,
});
export type CanvasPlanPhase = typeof CanvasPlanPhase.Type;

export const CanvasPlanTask = Schema.Struct({
  taskId: CanvasPlanTaskId,
  phaseId: CanvasPlanPhaseId,
  title: CanvasLabel,
  status: CanvasPlanTaskStatus,
  owner: Schema.optional(CanvasPlanOwner),
  estimate: Schema.optional(boundedNonEmptyText(64)),
  /** Acceptance notes: what done means for this task. */
  notes: Schema.optional(CanvasText),
  startAt: Schema.optional(UtcTimestamp),
  dueAt: Schema.optional(UtcTimestamp),
  dependsOn: Schema.optional(
    Schema.Array(CanvasPlanTaskId).check(Schema.isMaxLength(CANVAS_MAX_PLAN_TASK_DEPENDENCIES)),
  ),
  sourceIds: Schema.optional(
    Schema.Array(CanvasSourceId).check(Schema.isMaxLength(CANVAS_MAX_PLAN_TASK_SOURCES)),
  ),
});
export type CanvasPlanTask = typeof CanvasPlanTask.Type;

/**
 * The closed component catalog: the version-3 components plus these, which
 * arrived with the catalog at version 12. A form field is the labelled text
 * input; there is no separate input component.
 */
export const CANVAS_MOCKUP_CATALOG_COMPONENTS = [
  "stack",
  "row",
  "grid",
  "heading",
  "select",
  "checkbox",
  "table",
  "avatar",
  "badge",
  "icon",
  "nav",
  "modal",
  "toast",
] as const;
// The library wave: controls a screen's chrome needs (search, breadcrumb,
// pagination, stepper, progress, slider, menu), its editorial shapes (hero,
// footer, media, map), and a conversation (chat, chat-message). Plus what a
// block may hold beside them: declared images and reusable definitions.
export const CANVAS_MOCKUP_LIBRARY_SCHEMA_VERSION = 24;
export const CANVAS_MOCKUP_LIBRARY_COMPONENTS = [
  "search",
  "breadcrumb",
  "pagination",
  "stepper",
  "progress",
  "slider",
  "menu",
  "footer",
  "hero",
  "media",
  "map",
  "chat",
  "chat-message",
  "instance",
] as const;
export const CanvasMockupComponent = Schema.Literals([
  ...CANVAS_MOCKUP_LEGACY_COMPONENTS,
  ...CANVAS_MOCKUP_CATALOG_COMPONENTS,
  ...CANVAS_MOCKUP_LIBRARY_COMPONENTS,
]);
export type CanvasMockupComponent = typeof CanvasMockupComponent.Type;

/**
 * Where the screen is shown. `desktop` is a native window, `browser` a web
 * page with a blank address bar, `dock-panel` a narrow tool panel, and
 * `custom` a frame of the block's own `size`.
 */
export const CanvasMockupDevice = Schema.Literals([
  ...CANVAS_MOCKUP_LEGACY_DEVICES,
  "browser",
  "dock-panel",
  "custom",
]);
export type CanvasMockupDevice = typeof CanvasMockupDevice.Type;

/** The nominal frame each preset is drawn at, in CSS pixels. */
export const CANVAS_MOCKUP_DEVICE_SIZE: Readonly<
  Record<
    Exclude<CanvasMockupDevice, "custom">,
    { readonly width: number; readonly height: number | undefined }
  >
> = {
  desktop: { width: 1280, height: 800 },
  browser: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
  // A dock panel is as tall as the window it sits in, so it has no height of
  // its own and grows with its content.
  "dock-panel": { width: 360, height: undefined },
};

/**
 * `wireframe` draws neutral ink and hairlines only. `styled` draws the same
 * tree with the active theme's tokens: accent, tones, and surfaces.
 */
export const CanvasMockupFidelity = Schema.Literals(["wireframe", "styled"]);
export type CanvasMockupFidelity = typeof CanvasMockupFidelity.Type;

/** A semantic tone for a button, badge, or toast; the theme decides the colour. */
export const CanvasMockupTone = Schema.Literals([
  "neutral",
  "accent",
  "success",
  "warning",
  "danger",
]);
export type CanvasMockupTone = typeof CanvasMockupTone.Type;

/**
 * The bundled icon set. Names are meanings, not a vendor's glyph names; each
 * surface maps them to its own drawing.
 */
export const CanvasMockupIcon = Schema.Literals([
  "search",
  "settings",
  "user",
  "bell",
  "home",
  "plus",
  "close",
  "check",
  "chevron-right",
  "chevron-down",
  "menu",
  "more",
  "mail",
  "lock",
  "calendar",
  "folder",
  "file",
  "trash",
  "edit",
  "star",
  "share",
  "filter",
  "info",
  "warning",
]);
export type CanvasMockupIcon = typeof CanvasMockupIcon.Type;

const CanvasMockupText = boundedNonEmptyText(CANVAS_MAX_MOCKUP_TEXT_LENGTH);
const CanvasMockupCell = boundedText(CANVAS_MAX_MOCKUP_TEXT_LENGTH);
const CanvasMockupNodeId = boundedToken("CanvasMockupNodeId");
export const CanvasMockupVariantId = boundedToken("CanvasMockupVariantId");
export type CanvasMockupVariantId = typeof CanvasMockupVariantId.Type;
const CanvasMockupFrameEdge = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(CANVAS_MOCKUP_MIN_FRAME_EDGE),
  Schema.isLessThanOrEqualTo(CANVAS_MOCKUP_MAX_FRAME_EDGE),
);

/**
 * One drawn part of a screen. The tree is a parent chain, not nested objects:
 * a nested screen lands past the Canvas depth budget before a settings screen
 * can name its rows. Each optional field belongs to the components the domain
 * policy names; none of them carries markup, a style, or an image source.
 */

const CanvasMockupSpace = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 128 })),
  Schema.String.check(Schema.isPattern(/^\$space-[a-z0-9][a-z0-9-]{0,31}$/)),
]);
const CanvasMockupColorRef = Schema.Union([
  Schema.Literals(["surface", "ground", "accent", "muted", "border", "transparent"]),
  Schema.String.check(Schema.isPattern(/^\$color-[a-z0-9][a-z0-9-]{0,31}$/)),
]);
const CanvasMockupRadiusRef = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 64 })),
  Schema.String.check(Schema.isPattern(/^\$radius-[a-z0-9][a-z0-9-]{0,31}$/)),
]);
const CanvasMockupDimension = Schema.Union([
  Schema.Literals(["auto", "fill"]),
  Schema.Int.check(Schema.isBetween({ minimum: 16, maximum: 2_560 })),
]);

export const CanvasMockupNodeLayout = Schema.Struct({
  direction: Schema.optional(Schema.Literals(["column", "row"])),
  gap: Schema.optional(CanvasMockupSpace),
  padding: Schema.optional(
    Schema.Union([
      CanvasMockupSpace,
      Schema.Struct({
        top: CanvasMockupSpace,
        right: CanvasMockupSpace,
        bottom: CanvasMockupSpace,
        left: CanvasMockupSpace,
      }),
    ]),
  ),
  align: Schema.optional(Schema.Literals(["start", "center", "end", "stretch"])),
  justify: Schema.optional(Schema.Literals(["start", "center", "end", "between"])),
  wrap: Schema.optional(Schema.Boolean),
  width: Schema.optional(CanvasMockupDimension),
  height: Schema.optional(CanvasMockupDimension),
});
export type CanvasMockupNodeLayout = typeof CanvasMockupNodeLayout.Type;

export const CanvasMockupNodeStyle = Schema.Struct({
  fill: Schema.optional(CanvasMockupColorRef),
  textColor: Schema.optional(CanvasMockupColorRef),
  borderColor: Schema.optional(CanvasMockupColorRef),
  radius: Schema.optional(CanvasMockupRadiusRef),
  textSize: Schema.optional(Schema.Literals(["xs", "sm", "base", "lg", "xl", "2xl"])),
  fontWeight: Schema.optional(Schema.Literals(["normal", "medium", "semibold", "bold"])),
  hidden: Schema.optional(Schema.Boolean),
});
export type CanvasMockupNodeStyle = typeof CanvasMockupNodeStyle.Type;

export const CanvasMockupNodeResponsivePatch = Schema.Struct({
  layout: Schema.optional(CanvasMockupNodeLayout),
  style: Schema.optional(CanvasMockupNodeStyle),
  gridColumns: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(CANVAS_MAX_MOCKUP_GRID_COLUMNS),
    ),
  ),
});
export type CanvasMockupNodeResponsivePatch = typeof CanvasMockupNodeResponsivePatch.Type;

export const CanvasMockupFieldValidation = Schema.Struct({
  required: Schema.optional(Schema.Boolean),
  minLength: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 512 }))),
  maxLength: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_048 }))),
  pattern: Schema.optional(Schema.Literals(["email", "number", "currency", "url", "date"])),
  errorMessage: CanvasMockupText,
});
export type CanvasMockupFieldValidation = typeof CanvasMockupFieldValidation.Type;

export const CanvasMockupSlotOverride = Schema.Struct({
  label: Schema.optional(CanvasMockupText),
  value: Schema.optional(CanvasMockupText),
  on: Schema.optional(Schema.Boolean),
  tone: Schema.optional(CanvasMockupTone),
  progress: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
  ),
  hidden: Schema.optional(Schema.Boolean),
});
export type CanvasMockupSlotOverride = typeof CanvasMockupSlotOverride.Type;

export const CanvasMockupNode = Schema.Struct({
  nodeId: CanvasMockupNodeId,
  component: CanvasMockupComponent,
  label: CanvasMockupText,
  parentId: Schema.optional(CanvasMockupNodeId),
  /** Drawn state of a toggle or checkbox, or the current row of a list or nav. Not live. */
  on: Schema.optional(Schema.Boolean),
  /** The variant a top-level node is drawn in. Children inherit their root's. */
  variantId: Schema.optional(CanvasMockupVariantId),
  /** The text shown inside a form field or select. */
  value: Schema.optional(CanvasMockupText),
  tone: Schema.optional(CanvasMockupTone),
  icon: Schema.optional(CanvasMockupIcon),
  /** A table's column headings and its rows of cells. */
  columns: Schema.optional(
    Schema.Array(CanvasMockupText).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_MOCKUP_TABLE_COLUMNS),
    ),
  ),
  rows: Schema.optional(
    Schema.Array(
      Schema.Array(CanvasMockupCell).check(Schema.isMaxLength(CANVAS_MAX_MOCKUP_TABLE_COLUMNS)),
    ).check(Schema.isMaxLength(CANVAS_MAX_MOCKUP_TABLE_ROWS)),
  ),
  /** How many columns a grid lays its children in. */
  gridColumns: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(CANVAS_MAX_MOCKUP_GRID_COLUMNS),
    ),
  ),
  /** A progress bar's or slider's reading, or a stepper's current step, 0 to 100. */
  progress: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
  ),
  /** The reusable definition an instance places. */
  defId: Schema.optional(boundedToken("CanvasMockupDefId")),
  /** Structured layout rules; zero raw CSS strings. */
  layout: Schema.optional(CanvasMockupNodeLayout),
  /** Token-backed visual style overrides; zero raw CSS strings. */
  style: Schema.optional(CanvasMockupNodeStyle),
  /** Responsive layout/style overrides for compact, medium, and expanded widths. */
  breakpoints: Schema.optional(
    Schema.Struct({
      compact: Schema.optional(CanvasMockupNodeResponsivePatch),
      medium: Schema.optional(CanvasMockupNodeResponsivePatch),
      expanded: Schema.optional(CanvasMockupNodeResponsivePatch),
    }),
  ),
  /** Optional named state for component instances (e.g. default, loading, error, disabled). */
  state: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(48))),
  /** Per-slot property overrides on a component instance, keyed by slotId. */
  overrides: Schema.optional(
    Schema.Record(
      Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
      CanvasMockupSlotOverride,
    ),
  ),
  /** Optional declarative validation rule for form inputs in interactive flows. */
  validation: Schema.optional(CanvasMockupFieldValidation),
});
export type CanvasMockupNode = typeof CanvasMockupNode.Type;

/** One frame of a side-by-side set: a state (Empty, Error) or an alternative (A, B). */
export const CanvasMockupVariant = Schema.Struct({
  variantId: CanvasMockupVariantId,
  label: CanvasMockupText,
});
export type CanvasMockupVariant = typeof CanvasMockupVariant.Type;

/**
 * A numbered callout pinned to a node. Its number is its place in the list,
 * and the node it names is the comment anchor a reader replies on.
 */
export const CanvasMockupAnnotation = Schema.Struct({
  nodeId: CanvasMockupNodeId,
  note: boundedNonEmptyText(CANVAS_MAX_MOCKUP_NOTE_LENGTH),
});
export type CanvasMockupAnnotation = typeof CanvasMockupAnnotation.Type;

export const CanvasMockupDefinitionSlot = Schema.Struct({
  slotId: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(64),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  ),
  nodeId: CanvasMockupNodeId,
  editableFields: Schema.Array(
    Schema.Literals(["label", "value", "on", "tone", "progress", "hidden"]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
});
export type CanvasMockupDefinitionSlot = typeof CanvasMockupDefinitionSlot.Type;

/** One reusable local component: a fixed subtree placed by instances. */
export const CanvasMockupDefinition = Schema.Struct({
  defId: boundedToken("CanvasMockupDefId"),
  label: CanvasMockupText,
  variants: Schema.optional(
    Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(48))).check(
      Schema.isMaxLength(8),
    ),
  ),
  slots: Schema.optional(Schema.Array(CanvasMockupDefinitionSlot).check(Schema.isMaxLength(12))),
  nodes: Schema.Array(CanvasMockupNode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_MOCKUP_DEFINITION_NODES),
  ),
});
export type CanvasMockupDefinition = typeof CanvasMockupDefinition.Type;

export const CanvasMockupBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("mockup"),
  device: CanvasMockupDevice,
  /** The frame of a `custom` device. Presets carry their own size. */
  size: Schema.optional(
    Schema.Struct({ width: CanvasMockupFrameEdge, height: CanvasMockupFrameEdge }),
  ),
  fidelity: Schema.optional(CanvasMockupFidelity),
  title: CanvasMockupText,
  variants: Schema.optional(
    Schema.Array(CanvasMockupVariant).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(CANVAS_MAX_MOCKUP_VARIANTS),
    ),
  ),
  nodes: Schema.Array(CanvasMockupNode).check(Schema.isMaxLength(CANVAS_MAX_MOCKUP_NODES)),
  annotations: Schema.optional(
    Schema.Array(CanvasMockupAnnotation).check(Schema.isMaxLength(CANVAS_MAX_MOCKUP_ANNOTATIONS)),
  ),
  /** Local components this block's instances place. */
  definitions: Schema.optional(
    Schema.Array(CanvasMockupDefinition).check(Schema.isMaxLength(CANVAS_MAX_MOCKUP_DEFINITIONS)),
  ),
});
export type CanvasMockupBlock = typeof CanvasMockupBlock.Type;

/**
 * What a design frame is drawn as: a phone, a tablet, a desktop window or web
 * page, or a 16:9 slide, each at a fixed viewport, or a `document` as wide as
 * the Canvas column and as tall as its content, such as an article or a spec.
 */
export const CanvasDesignSize = Schema.Literals([
  "phone",
  "tablet",
  "desktop",
  "slide",
  "document",
]);
export type CanvasDesignSize = typeof CanvasDesignSize.Type;
/** The sizes drawn at a fixed viewport and scaled to fit. */
export type CanvasDesignDeviceSize = Exclude<CanvasDesignSize, "document">;

/**
 * Whether a design frame is drawn in Octant's theme (`workspace`: its colour
 * tokens, light or dark as the workspace is, its fonts, and the frame kit's
 * classes) or as the author's page alone (`none`). A document defaults to
 * `workspace`; a device size defaults to `none`, so a product screen keeps its
 * own brand. `brand` draws the page with the design's own `brand` tokens.
 */
export const CanvasDesignTheme = Schema.Literals(["workspace", "none", "brand"]);
export type CanvasDesignTheme = typeof CanvasDesignTheme.Type;

/**
 * Whether a design uses anything version 13 introduced: the document size or
 * a declared theme. Reads loose fields so the domain's declared-version check
 * can ask the same question of a document that did not decode.
 */
export function canvasDesignUsesDocumentFields(block: {
  readonly kind?: unknown;
  readonly size?: unknown;
  readonly theme?: unknown;
}): boolean {
  return block.kind === "design" && (block.size === "document" || block.theme !== undefined);
}

/**
 * Whether a design declares image assets, which version 17 introduced. Reads
 * loose fields so the domain's declared-version check can ask the same
 * question of a document that did not decode.
 */
export function canvasDesignUsesAssets(block: {
  readonly kind?: unknown;
  readonly assets?: unknown;
}): boolean {
  return block.kind === "design" && block.assets !== undefined;
}

/**
 * Whether a design declares that it runs script, which version 18 introduced.
 * Reads loose fields so the domain's declared-version check can ask the same
 * question of a document that did not decode.
 */
export function canvasDesignRunsScript(block: {
  readonly kind?: unknown;
  readonly runsScript?: unknown;
}): boolean {
  return block.kind === "design" && block.runsScript !== undefined;
}

/**
 * Whether a design uses anything version 21 introduced: a frame's notes, the
 * brand theme or tokens, or a captured page as an asset. Reads loose fields
 * so the domain's declared-version check can ask the same question of a
 * document that did not decode.
 */
export function canvasDesignUsesDesignFields(block: {
  readonly kind?: unknown;
  readonly theme?: unknown;
  readonly brand?: unknown;
  readonly frames?: unknown;
  readonly assets?: unknown;
}): boolean {
  if (block.kind !== "design") return false;
  if (block.theme === "brand" || block.brand !== undefined) return true;
  if (anyItemCarries(block.frames, ["notes"])) return true;
  return (
    Array.isArray(block.assets) &&
    block.assets.some(
      (asset: unknown) =>
        typeof asset === "object" &&
        asset !== null &&
        (asset as { source?: { kind?: unknown } }).source?.kind === "browser-capture",
    )
  );
}

/** The CSS viewport each device size is drawn at. Authors lay frames out against it. */
export const CANVAS_DESIGN_VIEWPORT: Readonly<
  Record<CanvasDesignDeviceSize, { readonly width: number; readonly height: number }>
> = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
  slide: { width: 1920, height: 1080 },
};

export const CanvasDesignMarkup = boundedText(CANVAS_MAX_DESIGN_MARKUP_LENGTH);

/**
 * One screen or slide. `html` is the body of a static page and `frameId` is
 * the fragment other frames link to (`href="#checkout"`). The markup is drawn
 * in a sandboxed frame that runs no script and loads nothing from the network;
 * the domain policy refuses markup that would need either.
 */
export const CANVAS_DESIGN_FRAME_MIN_WIDTH = 240;
export const CANVAS_DESIGN_FRAME_MAX_WIDTH = 2_560;
export const CANVAS_DESIGN_FRAME_MIN_HEIGHT = 240;
export const CANVAS_DESIGN_FRAME_MAX_HEIGHT = 4_096;
/**
 * How tall a document design may grow where it is read, in a thread or the
 * sidebar. Past this it scrolls inside itself or is cut, so an agent is told.
 */
export const CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT = 12_000;

export const CanvasDesignFrameCustomSize = Schema.Struct({
  width: Schema.Int.check(
    Schema.isBetween({
      minimum: CANVAS_DESIGN_FRAME_MIN_WIDTH,
      maximum: CANVAS_DESIGN_FRAME_MAX_WIDTH,
    }),
  ),
  height: Schema.Int.check(
    Schema.isBetween({
      minimum: CANVAS_DESIGN_FRAME_MIN_HEIGHT,
      maximum: CANVAS_DESIGN_FRAME_MAX_HEIGHT,
    }),
  ),
});
export type CanvasDesignFrameCustomSize = typeof CanvasDesignFrameCustomSize.Type;

export const CanvasDesignFrame = Schema.Struct({
  frameId: CanvasDesignFrameId,
  title: CanvasMockupText,
  html: CanvasDesignMarkup,
  /** Optional explicit artboard dimensions for Design Studio frames. */
  customSize: Schema.optional(CanvasDesignFrameCustomSize),
  /** Plain-text notes for the presenter or reviewer; shown as text, never as markup. */
  notes: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DESIGN_NOTES_LENGTH)),
});
export type CanvasDesignFrame = typeof CanvasDesignFrame.Type;

/**
 * The name markup gives a declared asset after the scheme: `octant-asset:hero`.
 * Letters, digits, dots, dashes, and underscores, so a reference ends at the
 * quote, parenthesis, or space around it wherever it is written.
 */
export const CanvasDesignAssetId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)),
  Schema.brand("CanvasDesignAssetId"),
);
export type CanvasDesignAssetId = typeof CanvasDesignAssetId.Type;

// A kept image is named by its SHA-256 and its size, which the host checks on
// every read, so a definition names exactly one set of bytes.
const CanvasKeptImageDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const CanvasKeptImageByteLength = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: CANVAS_DESIGN_ASSET_MAX_BYTES }),
);

/**
 * A picture the host copied when an agent wrote an image block naming a file
 * in its thread's folder or checkout, kept with the Canvas's Project rather
 * than read from the file each time: a review screenshot then outlives the
 * file, a removed worktree, and a later edit, and the file can be deleted so
 * it is never committed. The definition names the copy by digest and size;
 * the bytes are never journaled. A purge erases copies no Canvas still names.
 */
export const CanvasKeptImage = Schema.Struct({
  sha256: CanvasKeptImageDigest,
  byteLength: CanvasKeptImageByteLength,
});
export type CanvasKeptImage = typeof CanvasKeptImage.Type;

/**
 * Where a declared image comes from. A `generated-image` is a completed image
 * an image job made in a thread of the Canvas's own Project, named by its
 * attachment id. A `project-file` is a path relative to the folder a Work
 * thread is bound to or the checkout a checkout thread is bound to; a Chat
 * Project has no folder, so it never resolves one. The definition holds only
 * the reference: the host resolves it under the thread's authority each time
 * the design is drawn, and the bytes are never journaled. A `browser-capture`
 * names a screenshot the Browser kept for the Canvas's own thread; the Browser
 * is a Work and Code tool, so a Chat Canvas refuses it. A `kept-image` is a
 * copy the host kept with its Project when an image block was written (see
 * `CanvasKeptImage`); an image block or published inline visual may name one.
 */
export const CanvasDesignAssetSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("generated-image"),
    imageId: ImageArtifactId,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-file"),
    path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
  }),
  Schema.Struct({
    kind: Schema.Literal("browser-capture"),
    captureId: BrowserCaptureId,
  }),
  Schema.Struct({
    kind: Schema.Literal("kept-image"),
    sha256: CanvasKeptImageDigest,
    byteLength: CanvasKeptImageByteLength,
  }),
]);
export type CanvasDesignAssetSource = typeof CanvasDesignAssetSource.Type;

export const CanvasDesignAsset = Schema.Struct({
  assetId: CanvasDesignAssetId,
  source: CanvasDesignAssetSource,
  /** What the image shows, for the author's own reference and the warnings. */
  description: Schema.optional(CanvasMockupText),
});
export type CanvasDesignAsset = typeof CanvasDesignAsset.Type;

/**
 * Screens of an app or site, or the slides of a deck, written as HTML and CSS.
 * `styles` is one stylesheet every frame shares. `assets` declares the images
 * the frames and styles may name with `octant-asset:<assetId>`. `runsScript`
 * makes the design a running prototype: its inline script and event handlers
 * run in a frame the host serves with its own policy, which still loads
 * nothing from the network. A design without it runs nothing.
 */
export const CanvasDesignFontSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("project-file"),
    path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
    weight: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(32))),
    style: Schema.optional(Schema.Literals(["normal", "italic"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("google-font"),
    weights: Schema.optional(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 900 }))).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(9),
      ),
    ),
    italic: Schema.optional(Schema.Boolean),
  }),
]);
export type CanvasDesignFontSource = typeof CanvasDesignFontSource.Type;

export const CanvasDesignFont = Schema.Struct({
  family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  source: CanvasDesignFontSource,
});
export type CanvasDesignFont = typeof CanvasDesignFont.Type;

/**
 * The libraries of the offline kit a running design may name, in the order
 * the host writes them into its page: three.js (`THREE`), D3 (`d3`),
 * anime.js (`anime`), from version 44 React (`React` and `ReactDOM`), and
 * from version 53 reveal.js (`Reveal`), each a global its script reads.
 */
export const CANVAS_DESIGN_KIT_LIBRARIES = ["three", "d3", "anime", "react", "reveal"] as const;
export const CanvasDesignKitLibrary = Schema.Literals(CANVAS_DESIGN_KIT_LIBRARIES);
export type CanvasDesignKitLibrary = typeof CanvasDesignKitLibrary.Type;

/** The script type a running design writes JSX in, from version 44. */
export const CANVAS_DESIGN_JSX_SCRIPT_TYPE = "text/jsx";
const JSX_SCRIPT = /<script\b[^>]*\btype\s*=\s*["']?text\/jsx\b/i;

/** Whether markup holds a script written as JSX. */
export function canvasDesignMarkupHasJsx(markup: string): boolean {
  return JSX_SCRIPT.test(markup);
}

export const CANVAS_MAX_DESIGN_COMPONENTS = 24;
export const CANVAS_MAX_DESIGN_COMPONENT_EXPOSES = 8;
// An animation is a short piece: a minute holds an explainer or a teaser.
export const CANVAS_MAX_DESIGN_MOTION_SECONDS = 60;
export const CANVAS_MAX_DESIGN_DATA_SOURCES = 8;

/**
 * A running design that is an animation, from version 46: it plays for
 * `seconds` from the moment it starts, and a recording of it takes exactly
 * that long. The page itself draws the motion, with the kit's animation
 * library or its own script; the field tells the host how long it lasts.
 */
export const CanvasDesignMotion = Schema.Struct({
  seconds: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_DESIGN_MOTION_SECONDS }),
  ),
});
export type CanvasDesignMotion = typeof CanvasDesignMotion.Type;

/**
 * A table or sheet of the same Canvas that a running design reads, from
 * version 47, under the `name` its script asks for (`octant.data(name)`). The
 * host writes the block's values into the page when it draws it; the page can
 * read them and change nothing.
 */
export const CanvasDesignDataSource = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/)),
  blockId: CanvasBlockId,
});
export type CanvasDesignDataSource = typeof CanvasDesignDataSource.Type;

/**
 * A component of a design, from version 43: markup with named slots
 * (`data-octant-slot`), which instances in the frames repeat. `exposes` names
 * the style properties an instance may set for itself; an edit to the
 * component keeps those and each slot's text in every instance.
 */
export const CanvasDesignComponent = Schema.Struct({
  componentId: CanvasDesignComponentId,
  name: CanvasMockupText,
  html: CanvasDesignMarkup,
  exposes: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isPattern(/^-?[a-z][a-z-]{0,39}$/))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_DESIGN_COMPONENT_EXPOSES),
    ),
  ),
});
export type CanvasDesignComponent = typeof CanvasDesignComponent.Type;

export const CanvasDesignBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("design"),
  title: CanvasMockupText,
  size: CanvasDesignSize,
  theme: Schema.optional(CanvasDesignTheme),
  brand: Schema.optional(CanvasDesignBrand),
  runsScript: Schema.optional(Schema.Literal(true)),
  /** The kit libraries a running design's script uses, from version 38. */
  libraries: Schema.optional(
    Schema.Array(CanvasDesignKitLibrary).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_DESIGN_KIT_LIBRARIES.length),
    ),
  ),
  styles: Schema.optional(CanvasDesignMarkup),
  assets: Schema.optional(
    Schema.Array(CanvasDesignAsset).check(Schema.isMaxLength(CANVAS_MAX_DESIGN_ASSETS)),
  ),
  fonts: Schema.optional(
    Schema.Array(CanvasDesignFont).check(Schema.isMaxLength(CANVAS_MAX_DESIGN_FONTS)),
  ),
  /** The design's components, from version 43. */
  components: Schema.optional(
    Schema.Array(CanvasDesignComponent).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_DESIGN_COMPONENTS),
    ),
  ),
  /** A running design that is an animation, from version 46. */
  motion: Schema.optional(CanvasDesignMotion),
  /** The tables and sheets a running design reads, from version 47. */
  data: Schema.optional(
    Schema.Array(CanvasDesignDataSource).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_DESIGN_DATA_SOURCES),
    ),
  ),
  frames: Schema.Array(CanvasDesignFrame).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_DESIGN_FRAMES),
  ),
});
export type CanvasDesignBlock = typeof CanvasDesignBlock.Type;

/** Whether a plan names the Gantt view, which arrived at the diagram-styles version. */
export function canvasPlanUsesGantt(block: {
  readonly kind?: unknown;
  readonly view?: unknown;
}): boolean {
  return block.kind === "plan" && block.view === "gantt";
}

/** The image types a design asset may resolve to, read from the bytes. */
export const CanvasDesignAssetMediaType = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
export type CanvasDesignAssetMediaType = typeof CanvasDesignAssetMediaType.Type;

/** The font media type admitted for confined Project or host-cached fonts. */
export const CanvasDesignFontMediaType = Schema.Literal("font/woff2");
export type CanvasDesignFontMediaType = typeof CanvasDesignFontMediaType.Type;

/** Any resolved media type a design asset slot may carry (raster image or woff2 font). */
export const CanvasDesignResolvedAssetMediaType = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "font/woff2",
]);
export type CanvasDesignResolvedAssetMediaType = typeof CanvasDesignResolvedAssetMediaType.Type;

/**
 * Why a declared asset is drawn as a placeholder. `missing`: nothing by that
 * reference exists, or it was deleted. `refused`: it exists but lies outside
 * this Canvas's authority, such as another Project's image, a path that
 * leaves the folder, or a file asked for in Chat. `too-large`: past the
 * per-image budget. `design-budget`: the design's earlier images already
 * spent its budget. `not-an-image`: the bytes are not a PNG, JPEG, GIF, or
 * WebP. `changed`: the Project image file changed after this Canvas version
 * was recorded, so the current bytes are withheld rather than drawn as if they
 * belonged to that version.
 */
export const CanvasDesignAssetUnavailableReason = Schema.Literals([
  "missing",
  "refused",
  "too-large",
  "design-budget",
  "not-an-image",
  "changed",
]);
export type CanvasDesignAssetUnavailableReason = typeof CanvasDesignAssetUnavailableReason.Type;

/**
 * Extra reading state on a resolved image. `unrecorded`: this version holds no
 * recorded Project image digests (made before recording existed, carried in
 * from another computer, or adopted from a replica), so the current file is
 * drawn and the surface labels it.
 */
export const CanvasDesignAssetMark = Schema.Literal("unrecorded");
export type CanvasDesignAssetMark = typeof CanvasDesignAssetMark.Type;

/**
 * How `/api/canvas/design-assets` marks Project images for a client that knows
 * the `changed` reason and `unrecorded` mark. `labelled`: compare superseded
 * versions and mark unrecorded ones, keeping the newest version live.
 * `recorded`: compare even the newest version (the preview miniature).
 */
export const CanvasDesignAssetMarks = Schema.Literals(["labelled", "recorded"]);
export type CanvasDesignAssetMarks = typeof CanvasDesignAssetMarks.Type;

/**
 * What the version shows was made on another of the person's computers and is
 * on its way from there, or may be, so it is worth asking again in a while.
 */
const OnItsWay = Schema.optional(Schema.Literal(true));

export const CanvasDesignAssetResolution = Schema.Union([
  Schema.Struct({
    assetId: CanvasDesignAssetId,
    status: Schema.Literal("resolved"),
    mediaType: CanvasDesignResolvedAssetMediaType,
    // Base64 of at most the per-image budget.
    data: Schema.String.check(
      Schema.isMaxLength(Math.ceil(CANVAS_DESIGN_ASSET_MAX_BYTES / 3) * 4),
      Schema.isPattern(/^[A-Za-z0-9+/]*={0,2}$/),
    ),
    mark: Schema.optional(CanvasDesignAssetMark),
  }),
  Schema.Struct({
    assetId: CanvasDesignAssetId,
    status: Schema.Literal("unavailable"),
    reason: CanvasDesignAssetUnavailableReason,
    onItsWay: OnItsWay,
  }),
]);
export type CanvasDesignAssetResolution = typeof CanvasDesignAssetResolution.Type;

export const CanvasDesignFontFaceResolution = Schema.Union([
  Schema.Struct({
    family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
    status: Schema.Literal("resolved"),
    weight: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(32)),
    style: Schema.Literals(["normal", "italic"]),
    mediaType: CanvasDesignFontMediaType,
    data: Schema.String.check(
      Schema.isMaxLength(Math.ceil(CANVAS_DESIGN_FONT_MAX_BYTES / 3) * 4),
      Schema.isPattern(/^[A-Za-z0-9+/]*={0,2}$/),
    ),
  }),
  Schema.Struct({
    family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
    status: Schema.Literal("unavailable"),
    reason: CanvasDesignAssetUnavailableReason,
    onItsWay: OnItsWay,
  }),
]);
export type CanvasDesignFontFaceResolution = typeof CanvasDesignFontFaceResolution.Type;

/**
 * One design's declared images and fonts as the host resolved them for this reader,
 * now. Never stored: a reader asks again each time it draws the design.
 */
export const CanvasDesignAssetsOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    blockId: CanvasBlockId,
    assets: Schema.Array(CanvasDesignAssetResolution).check(
      Schema.isMaxLength(CANVAS_MAX_DESIGN_ASSETS),
    ),
    resolvedFonts: Schema.optional(
      Schema.Array(CanvasDesignFontFaceResolution).check(
        Schema.isMaxLength(CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES),
      ),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(512),
  }),
]);
export type CanvasDesignAssetsOutcome = typeof CanvasDesignAssetsOutcome.Type;

export const CanvasDesignFontDownloadRequest = Schema.Struct({
  family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  weights: Schema.optional(
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 900 }))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(9),
    ),
  ),
  italic: Schema.optional(Schema.Boolean),
});
export type CanvasDesignFontDownloadRequest = typeof CanvasDesignFontDownloadRequest.Type;
export const decodeCanvasDesignFontDownloadRequest = Schema.decodeUnknownSync(
  CanvasDesignFontDownloadRequest,
  STRICT_DECODE_OPTIONS,
);

export const CanvasDesignFontDownloadOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
    cached: Schema.Boolean,
    faces: Schema.Array(CanvasDesignFontFaceResolution).check(
      Schema.isMaxLength(CANVAS_MAX_DESIGN_FONT_FACES_PER_FAMILY),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: boundedNonEmptyText(512),
  }),
]);
export type CanvasDesignFontDownloadOutcome = typeof CanvasDesignFontDownloadOutcome.Type;
export const decodeCanvasDesignFontDownloadOutcome = Schema.decodeUnknownSync(
  CanvasDesignFontDownloadOutcome,
  STRICT_DECODE_OPTIONS,
);

export const CanvasDesignFontCatalogEntry = Schema.Struct({
  family: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  category: Schema.Literals(["sans", "serif", "display", "mono"]),
  source: Schema.Literals(["bundled", "google-font"]),
  cached: Schema.Boolean,
});
export type CanvasDesignFontCatalogEntry = typeof CanvasDesignFontCatalogEntry.Type;

export const CanvasDesignFontCatalogOutcome = Schema.Struct({
  kind: Schema.Literal("ready"),
  fonts: Schema.Array(CanvasDesignFontCatalogEntry).check(Schema.isMaxLength(128)),
});
export type CanvasDesignFontCatalogOutcome = typeof CanvasDesignFontCatalogOutcome.Type;
export const decodeCanvasDesignFontCatalogOutcome = Schema.decodeUnknownSync(
  CanvasDesignFontCatalogOutcome,
  STRICT_DECODE_OPTIONS,
);

// ── Flow ──────────────────────────────────────────────────────────────────────
//
// A flow composes screens the document already holds into one board: each
// screen is a reference (a mockup variant, or one frame of a design that runs
// no script), and the edges are the transitions between them. The block owns
// the graph alone — the mockup or design keeps the screen's content — so the
// board is cheap inside the block budget and a revision to a screen shows on
// every flow that names it.

/**
 * Whether a mockup uses anything the library wave added: one of its
 * components, a node's progress reading or definition reference, or reusable
 * definitions. Reads loose fields so the domain's declared-version check can
 * ask the same question of a document that did not decode.
 */
export function canvasMockupUsesLibrary(block: {
  readonly kind?: unknown;
  readonly nodes?: unknown;
  readonly definitions?: unknown;
}): boolean {
  if (block.kind !== "mockup") return false;
  if (block.definitions !== undefined) return true;
  const library = new Set<string>(CANVAS_MOCKUP_LIBRARY_COMPONENTS);
  const nodes: ReadonlyArray<unknown> = Array.isArray(block.nodes) ? block.nodes : [];
  return nodes.some(
    (node) =>
      typeof node === "object" &&
      node !== null &&
      (("component" in node && typeof node.component === "string" && library.has(node.component)) ||
        ("defId" in node && node.defId !== undefined) ||
        ("progress" in node && node.progress !== undefined)),
  );
}

/**
 * The mockup components a flow edge may start from. A hotspot is a control a
 * person could tap, so the interactive list is closed: naming one is data the
 * renderer can draw as a link without a script, and a text or image node is
 * refused rather than guessed at.
 */
export const CANVAS_FLOW_HOTSPOT_COMPONENTS = [
  "button",
  "list-row",
  "nav",
  "tabs",
  "select",
  "checkbox",
  "toggle",
  "search",
  "menu",
  "pagination",
  "stepper",
  "slider",
] as const;
export type CanvasFlowHotspotComponent = (typeof CANVAS_FLOW_HOTSPOT_COMPONENTS)[number];
export const CanvasFlowHotspotComponent = Schema.Literals(CANVAS_FLOW_HOTSPOT_COMPONENTS);

/**
 * One screen on the board: a mockup block at one variant (absent is its
 * single frame), or one frame of a design that runs no script. `x` and `y`
 * are a journaled placement, set by a person's drag through the layout-revise
 * path, and `positioned` says the placement is authoritative.
 */
export const CanvasFlowScreenPresentation = Schema.Literals([
  "screen",
  "modal",
  "drawer",
  "sheet",
  "toast",
]);
export type CanvasFlowScreenPresentation = typeof CanvasFlowScreenPresentation.Type;

export const CanvasFlowScreen = Schema.Struct({
  screenId: CanvasNodeId,
  blockId: CanvasBlockId,
  /** One variant of a mockup; absent is its single frame. */
  variantId: Schema.optional(CanvasMockupVariantId),
  /** One frame of a design that runs no script; required when the block is a design. */
  frameId: Schema.optional(CanvasDesignFrameId),
  /** How this screen presents when navigated to; overlays layer above the active base screen. */
  presentation: Schema.optional(CanvasFlowScreenPresentation),
  x: Schema.optional(FiniteNumber),
  y: Schema.optional(FiniteNumber),
  positioned: Schema.optional(Schema.Literal(true)),
});
export type CanvasFlowScreen = typeof CanvasFlowScreen.Type;

/**
 * One transition between two screens of the same flow. `fromNodeId` names the
 * hotspot the person taps, a node of the from-screen's mockup from the
 * interactive list; absent is a screen-level link, and a design screen has no
 * hotspots, so an edge from one always omits it.
 */
/** A numbered callout pinned to a flow screen; its number is its place in the list, and a comment on it anchors to the screen's node. */
export const CanvasFlowAnnotation = Schema.Struct({
  nodeId: CanvasNodeId,
  note: boundedNonEmptyText(CANVAS_MAX_FLOW_ANNOTATION_LENGTH),
});
export type CanvasFlowAnnotation = typeof CanvasFlowAnnotation.Type;

export const CanvasFlowEdgeAction = Schema.Literals([
  "navigate",
  "open-overlay",
  "dismiss-overlay",
  "submit-form",
]);
export type CanvasFlowEdgeAction = typeof CanvasFlowEdgeAction.Type;

export const CanvasFlowAsyncOutcome = Schema.Struct({
  loadingScreenId: Schema.optional(CanvasNodeId),
  delayMs: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 150, maximum: 3_000 }))),
  defaultOutcome: Schema.Literals(["success", "failure"]),
  failureScreenId: Schema.optional(CanvasNodeId),
});
export type CanvasFlowAsyncOutcome = typeof CanvasFlowAsyncOutcome.Type;

/**
 * How Play moves to a transition's screen. Each is drawn as CSS keyframes over
 * the motion tokens, the way a deck moves between slides, and under Reduce
 * motion every transition is a cut. Absent is a cut.
 */
export const CANVAS_FLOW_TRANSITIONS = ["fade", "push"] as const;
export const CanvasFlowTransition = Schema.Literals(CANVAS_FLOW_TRANSITIONS);
export type CanvasFlowTransition = typeof CanvasFlowTransition.Type;

export const CanvasFlowEdge = Schema.Struct({
  edgeId: CanvasEdgeId,
  fromScreenId: CanvasNodeId,
  toScreenId: CanvasNodeId,
  fromNodeId: Schema.optional(CanvasNodeId),
  label: Schema.optional(boundedNonEmptyText(CANVAS_MAX_FLOW_LABEL_LENGTH)),
  tone: Schema.optional(CanvasDiagramTone),
  action: Schema.optional(CanvasFlowEdgeAction),
  validateScreen: Schema.optional(Schema.Boolean),
  asyncOutcome: Schema.optional(CanvasFlowAsyncOutcome),
  transition: Schema.optional(CanvasFlowTransition),
});
export type CanvasFlowEdge = typeof CanvasFlowEdge.Type;

export const CanvasFlowScenario = Schema.Struct({
  scenarioId: boundedToken("CanvasFlowScenarioId"),
  name: CanvasLabel,
  startScreenId: CanvasNodeId,
  initialValues: Schema.optional(
    Schema.Record(
      Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      Schema.Union([Schema.String.check(Schema.isMaxLength(512)), Schema.Boolean]),
    ),
  ),
  emptyDataNodeIds: Schema.optional(Schema.Array(CanvasNodeId).check(Schema.isMaxLength(32))),
  edgeOutcomes: Schema.optional(
    Schema.Record(
      Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      Schema.Array(Schema.Literals(["success", "failure"])).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(16),
      ),
    ),
  ),
});
export type CanvasFlowScenario = typeof CanvasFlowScenario.Type;

/**
 * A flow block: the screens of one app or site, connected. The layout is
 * `auto` until a person drags a screen, which journals `manual` positions,
 * exactly as a diagram board does.
 */
export const CanvasFlowBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("flow"),
  title: CanvasLabel,
  layout: Schema.optional(CanvasDiagramLayoutKind),
  screens: Schema.Array(CanvasFlowScreen).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_FLOW_SCREENS),
  ),
  edges: Schema.Array(CanvasFlowEdge).check(Schema.isMaxLength(CANVAS_MAX_FLOW_EDGES)),
  annotations: Schema.optional(
    Schema.Array(CanvasFlowAnnotation).check(Schema.isMaxLength(CANVAS_MAX_FLOW_ANNOTATIONS)),
  ),
  scenarios: Schema.optional(
    Schema.Array(CanvasFlowScenario).check(Schema.isMaxLength(CANVAS_MAX_FLOW_SCENARIOS)),
  ),
});
export type CanvasFlowBlock = typeof CanvasFlowBlock.Type;

/** Whether a flow moves to a screen with a transition, which schema version 52 introduced. */
export function canvasFlowUsesTransitions(block: {
  readonly kind?: unknown;
  readonly edges?: unknown;
}): boolean {
  return (
    block.kind === "flow" &&
    Array.isArray(block.edges) &&
    block.edges.some(
      (edge: unknown) =>
        typeof edge === "object" &&
        edge !== null &&
        (edge as { readonly transition?: unknown }).transition !== undefined,
    )
  );
}

/** Whether a flow carries callouts, which arrived at the annotations version. */
export function canvasFlowUsesAnnotations(block: {
  readonly kind?: unknown;
  readonly annotations?: unknown;
}): boolean {
  return block.kind === "flow" && Array.isArray(block.annotations) && block.annotations.length > 0;
}

// ── Deck ──────────────────────────────────────────────────────────────────────
//
// A deck presents what the document already holds, in the order the author
// chooses: a design's frame, a mockup screen, or a data block, each with the
// presenter's own notes. It references rather than copies, so a slide keeps
// its block's one definition, comments, and identity, and Present walks the
// set across blocks.

/** The block kinds a slide could show before schema version 37. */
export const CANVAS_DECK_LEGACY_SLIDE_KINDS = [
  "design",
  "mockup",
  "chart",
  "table",
  "metric",
  "progress",
  "status",
] as const;

/**
 * The block kinds a slide may show. From schema version 37 a slide may also
 * show the diagram family, an image, math, a map, a plan, or rich text, each
 * drawn inside a slide layout with the deck's header and footer.
 */
export const CANVAS_DECK_SLIDE_KINDS = [
  ...CANVAS_DECK_LEGACY_SLIDE_KINDS,
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
  "image",
  "math",
  "map",
  "plan",
  "rich-text",
] as const;
export type CanvasDeckSlideKind = (typeof CANVAS_DECK_SLIDE_KINDS)[number];

/**
 * The slide kit layouts a typed slide is drawn in. `headline` sets the title
 * over the block with the takeaway under it, `split` sets the title and
 * takeaway beside the block, `full-bleed` lets the block fill the slide under
 * a caption scrim, and `big-number` sets a metric's value large with its
 * takeaway. A design slide lays itself out with the kit's classes instead.
 */
export const CANVAS_DECK_SLIDE_LAYOUTS = ["headline", "split", "full-bleed", "big-number"] as const;
export const CanvasDeckSlideLayout = Schema.Literals(CANVAS_DECK_SLIDE_LAYOUTS);
export type CanvasDeckSlideLayout = typeof CanvasDeckSlideLayout.Type;

/**
 * How a build arrives. Each is drawn as CSS keyframes over the motion
 * tokens, and under Reduce motion every entrance is an appear.
 */
export const CANVAS_DECK_BUILD_ENTRANCES = ["appear", "fade", "rise", "scale", "wipe"] as const;
export const CanvasDeckBuildEntrance = Schema.Literals(CANVAS_DECK_BUILD_ENTRANCES);
export type CanvasDeckBuildEntrance = typeof CanvasDeckBuildEntrance.Type;

/** How Present moves between slides: one choice for the whole deck. */
export const CANVAS_DECK_TRANSITIONS = ["none", "fade", "push"] as const;
export const CanvasDeckTransition = Schema.Literals(CANVAS_DECK_TRANSITIONS);
export type CanvasDeckTransition = typeof CanvasDeckTransition.Type;

// A build paces a reveal; past a dozen steps a slide wants splitting.
export const CANVAS_MAX_DECK_BUILDS = 12;
// A slide's title states its takeaway in a line; the takeaway is a sentence.
export const CANVAS_MAX_DECK_SLIDE_TITLE_LENGTH = 120;
export const CANVAS_MAX_DECK_SLIDE_TAKEAWAY_LENGTH = 240;
// A deck's header and footer repeat on every slide, so each is a short label.
export const CANVAS_MAX_DECK_LABEL_LENGTH = 80;

/**
 * One step of a slide's reveal: the anchor it shows and how it arrives. In a
 * design the anchor is a `data-octant-id` in the slide's frame; in a typed
 * block it is a node, edge, or group of a diagram, a series of a chart, or a
 * row of a table.
 */
export const CanvasDeckBuild = Schema.Struct({
  anchor: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  ),
  entrance: Schema.optional(CanvasDeckBuildEntrance),
});
export type CanvasDeckBuild = typeof CanvasDeckBuild.Type;

/**
 * One slide: a block the document holds, with the frames and variants named
 * where the block has them, and the presenter's own notes, which never
 * leave the host. From schema version 37 a slide may carry a title that
 * states its takeaway, the takeaway itself, a layout, and its builds.
 */
export const CanvasDeckSlide = Schema.Struct({
  slideId: CanvasNodeId,
  blockId: CanvasBlockId,
  /** A design slide names the frame it shows; required for a design. */
  frameId: Schema.optional(CanvasDesignFrameId),
  /** A mockup slide names the variant it shows; required when the mockup declares variants. */
  variantId: Schema.optional(CanvasMockupVariantId),
  notes: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DESIGN_NOTES_LENGTH)),
  /** The slide's title, stating its takeaway. It names the slide in exports. */
  title: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DECK_SLIDE_TITLE_LENGTH)),
  /** What the reader should take from a typed slide, set under or beside the block. */
  takeaway: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DECK_SLIDE_TAKEAWAY_LENGTH)),
  /** The kit layout a typed slide is drawn in. */
  layout: Schema.optional(CanvasDeckSlideLayout),
  /** The anchors Present reveals in order before it moves on. */
  builds: Schema.optional(
    Schema.Array(CanvasDeckBuild).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_DECK_BUILDS),
    ),
  ),
});
export type CanvasDeckSlide = typeof CanvasDeckSlide.Type;

export const CanvasDeckBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("deck"),
  title: CanvasLabel,
  slides: Schema.Array(CanvasDeckSlide).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(CANVAS_MAX_DECK_SLIDES),
  ),
  /** How Present moves between slides; `none` when absent. */
  transition: Schema.optional(CanvasDeckTransition),
  /** A label every typed slide repeats at its top, such as the deck's subject. */
  header: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DECK_LABEL_LENGTH)),
  /** A label every typed slide repeats at its foot, beside its position. */
  footer: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DECK_LABEL_LENGTH)),
});
export type CanvasDeckBlock = typeof CanvasDeckBlock.Type;

/**
 * Whether a block uses a field or kind of schema version 37: a deck's
 * transition, header, or footer, a slide's title, takeaway, layout, or
 * builds, or a slide showing a kind a deck could not show before; an image
 * block's focus or aspect; or a video block's poster moment. Reads loose
 * fields so the declared-version check can ask before the document decodes.
 */
export function canvasBlockUsesDeckKit(
  block: Record<string, unknown>,
  blocks: ReadonlyArray<Record<string, unknown>>,
): boolean {
  if (block.kind === "image") return block.focus !== undefined || block.aspect !== undefined;
  if (block.kind === "video") return block.posterAt !== undefined;
  if (block.kind !== "deck") return false;
  if (block.transition !== undefined || block.header !== undefined || block.footer !== undefined) {
    return true;
  }
  const legacy: ReadonlySet<string> = new Set(CANVAS_DECK_LEGACY_SLIDE_KINDS);
  const slides = Array.isArray(block.slides) ? block.slides : [];
  return slides.some((slide) => {
    if (typeof slide !== "object" || slide === null) return false;
    const fields = slide as Record<string, unknown>;
    if (
      fields.title !== undefined ||
      fields.takeaway !== undefined ||
      fields.layout !== undefined ||
      fields.builds !== undefined
    ) {
      return true;
    }
    const shown = blocks.find((candidate) => candidate.blockId === fields.blockId);
    return typeof shown?.kind === "string" && !legacy.has(shown.kind);
  });
}

// ── Choice ────────────────────────────────────────────────────────────────────
//
// A question the person answers in the Canvas. The questions take the inline
// questionnaire's shape and bounds, so an agent asks in a Canvas the way it
// asks in a thread. The block holds no answer and no authority: the reader
// sends the person's choice to the Canvas's own thread as an ordinary message
// of theirs, and the host admits it like any other.

export const CANVAS_MAX_CHOICE_PROMPT_LENGTH = 1_024;

export const CANVAS_MAX_CHOICE_SECTION_TITLE_LENGTH = 256;
export const CANVAS_MAX_CHOICE_SECTION_INTRO_LENGTH = 1_024;

/** A titled group of a decision form's questions, in the order the form draws them. */
export const CanvasChoiceSection = Schema.Struct({
  id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  title: boundedNonEmptyText(CANVAS_MAX_CHOICE_SECTION_TITLE_LENGTH),
  intro: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHOICE_SECTION_INTRO_LENGTH)),
  questionIds: Schema.Array(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  ).check(Schema.isMinLength(1)),
});
export type CanvasChoiceSection = typeof CanvasChoiceSection.Type;

/**
 * Whether sections name every question exactly once and repeat no id. A form
 * with sections is fully grouped: a question outside every section would have
 * no place to draw, and one in two would draw twice.
 */
export function canvasChoiceSectionsPlaceEveryQuestion(
  questions: ReadonlyArray<{ readonly id: string }>,
  sections:
    | ReadonlyArray<{ readonly id: string; readonly questionIds: ReadonlyArray<string> }>
    | undefined,
): boolean {
  if (sections === undefined) return true;
  const sectionIds = sections.map((section) => section.id);
  if (new Set(sectionIds).size !== sectionIds.length) return false;
  const placed = sections.flatMap((section) => section.questionIds);
  const known = new Set(questions.map((question) => question.id));
  return (
    new Set(placed).size === placed.length &&
    placed.length === known.size &&
    placed.every((id) => known.has(id))
  );
}

/** Whether a choice block carries a field only a decision form (schema version 29) has. */
export function canvasChoiceUsesDecisionForm(block: {
  readonly kind?: unknown;
  readonly questions?: unknown;
  readonly sections?: unknown;
}): boolean {
  return (
    block.kind === "choice" &&
    (block.sections !== undefined ||
      (Array.isArray(block.questions) &&
        block.questions.some(
          (question: unknown) =>
            typeof question === "object" &&
            question !== null &&
            Reflect.get(question, "allowNote") !== undefined,
        )))
  );
}

/** The most options of one choice block that may stand for a look or a template. */
export const CANVAS_MAX_CHOICE_CANDIDATES = 20;

/**
 * An option that stands for a look or a template an agent made in another
 * Canvas. Once the person chooses that option, the form offers to keep the
 * look that Canvas wears, or the Canvas as a template. The agent only names
 * the Canvas: the host pins it, at its version then, with the person's
 * answer, and keeping is the person's own act, from their window.
 */
export const CanvasChoiceCandidate = Schema.Struct({
  questionId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  optionId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  canvasId: CanvasId,
  keep: Schema.Literals(["look", "template"]),
});
export type CanvasChoiceCandidate = typeof CanvasChoiceCandidate.Type;

/**
 * Whether every candidate names one of the block's questions and one of that
 * question's options, and no option stands for the same kind of thing twice.
 */
export function canvasChoiceCandidatesNameOptions(
  questions: ReadonlyArray<{
    readonly id: string;
    readonly options: ReadonlyArray<{ readonly id: string }>;
  }>,
  candidates: ReadonlyArray<CanvasChoiceCandidate> | undefined,
): boolean {
  if (candidates === undefined) return true;
  const keys = candidates.map(
    (candidate) => `${candidate.questionId}\u0000${candidate.optionId}\u0000${candidate.keep}`,
  );
  if (new Set(keys).size !== keys.length) return false;
  return candidates.every((candidate) =>
    questions.some(
      (question) =>
        question.id === candidate.questionId &&
        question.options.some((option) => option.id === candidate.optionId),
    ),
  );
}

export const CanvasChoiceBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("choice"),
  prompt: boundedNonEmptyText(CANVAS_MAX_CHOICE_PROMPT_LENGTH),
  questions: CanvasChoiceQuestions,
  sections: Schema.optional(Schema.Array(CanvasChoiceSection).check(Schema.isMinLength(1))),
  /** Options that stand for a look or a template; from Canvas schema version 36. */
  candidates: Schema.optional(
    Schema.Array(CanvasChoiceCandidate).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MAX_CHOICE_CANDIDATES),
    ),
  ),
})

  .check(
    Schema.makeFilter(
      (block) => canvasChoiceSectionsPlaceEveryQuestion(block.questions, block.sections),
      {
        message: "A choice block's sections must place every question exactly once.",
      },
    ),
    Schema.makeFilter(
      (block) => canvasChoiceCandidatesNameOptions(block.questions, block.candidates),
      {
        message:
          "A choice block's candidates must each name one of its questions and one of that question's options, once for each kind.",
      },
    ),
  );
export type CanvasChoiceBlock = typeof CanvasChoiceBlock.Type;

/**
 * Where the host serves a running design's page. A reader never names a
 * design here: the only query is a ticket the host issued for one Canvas
 * version, design, and start frame.
 */
export const CANVAS_DESIGN_PAGE_PATH = "/api/canvas/design-page";
/**
 * How long a running design's ticket lasts. The reader loads the page as soon
 * as it holds the ticket, so a few seconds is enough, and a ticket copied out
 * of a frame's address is useless almost at once.
 */
export const CANVAS_DESIGN_RUN_TICKET_TTL_MS = 10_000;
/**
 * The bridge a running page talks to its host through. The host writes the
 * bridge script first in the page; it posts the page's height, its script
 * errors, and a heartbeat every interval, and nothing else. Agent script can
 * post the same messages, so the host treats each one as a claim to bound,
 * never as a command.
 */
export const CANVAS_DESIGN_BRIDGE_CHANNEL = "octant-design-frame@1";
export const CANVAS_DESIGN_HEARTBEAT_INTERVAL_MS = 1_000;
export const CANVAS_DESIGN_BRIDGE_MAX_ERROR_LENGTH = 280;
/**
 * The event a running page's bridge dispatches on its window when Present asks
 * it for the next or previous step (`event.detail.step` is `"next"` or
 * `"previous"`). It is cancelable: a page that takes the step itself calls
 * `preventDefault()`, and the bridge answers Present that it was used, so the
 * deck stays on the slide. The question carries the step alone and the answer
 * a yes or no; neither can carry anything else.
 */
export const CANVAS_DESIGN_STEP_EVENT = "octant-step";
/** The steps Present asks a running slide's page to take. */
export const CANVAS_DESIGN_STEPS = ["next", "previous"] as const;
export type CanvasDesignStep = (typeof CANVAS_DESIGN_STEPS)[number];

/**
 * The workspace theme a design frame is drawn in: the scheme and the computed
 * `--oct-*` token values from the reader's window. Carried on export, HTML
 * file, and running-design requests so the host can paint a workspace-themed
 * page without giving the frame same-origin access. Values are bounded and
 * re-checked by the host before writing.
 */
export const CanvasFrameTheme = Schema.Struct({
  scheme: Schema.Literals(["light", "dark"]),
  tokens: Schema.Array(
    Schema.Tuple([
      Schema.String.check(Schema.isPattern(/^--oct-[a-z0-9-]{1,40}$/)),
      Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(512),
        Schema.isPattern(/^[^<>{};\\]*$/),
      ),
    ]),
  ).check(Schema.isMaxLength(96)),
});
export type CanvasFrameTheme = typeof CanvasFrameTheme.Type;

export const CanvasDesignRunRequest = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  /**
   * The frame the page opens on; the design's first frame when omitted. A
   * document design run from a frame named here shows that frame alone, as
   * a deck slide does.
   */
  frameId: Schema.optional(CanvasDesignFrameId),
  /** The reader's workspace theme, used when a running document design carries `theme: "workspace"`. */
  frameTheme: Schema.optional(CanvasFrameTheme),
});
export type CanvasDesignRunRequest = typeof CanvasDesignRunRequest.Type;

/**
 * A running design's page, offered to one reader once. `page` is a path on
 * the host holding a single-use ticket; the reader loads it in a frame
 * sandboxed to `allow-scripts` alone, so the page's origin is opaque.
 */
export const CanvasDesignRunOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    blockId: CanvasBlockId,
    page: Schema.String.check(
      Schema.isPattern(/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(512),
  }),
]);
export type CanvasDesignRunOutcome = typeof CanvasDesignRunOutcome.Type;

/**
 * Asks to run the page a thread's tool call published (a Claude artifact),
 * from the host's own snapshot of it. The host finds the snapshot in that
 * thread's journal under the window's read authority; nothing the request
 * carries becomes the page.
 */
export const PublishedSnapshotRunRequest = Schema.Struct({
  mode: FolderBoundRoute,
  threadId: GuidString,
  toolCallId: boundedNonEmptyText(255),
});
export type PublishedSnapshotRunRequest = typeof PublishedSnapshotRunRequest.Type;

/** A published snapshot's running page, offered once, under the design page's rules. */
export const PublishedSnapshotRunOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    page: Schema.String.check(
      Schema.isPattern(/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: boundedNonEmptyText(512),
  }),
]);
export type PublishedSnapshotRunOutcome = typeof PublishedSnapshotRunOutcome.Type;

export const CanvasPlanBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("plan"),
  title: CanvasLabel,
  view: Schema.optional(CanvasPlanView),
  phases: Schema.NonEmptyArray(CanvasPlanPhase).check(Schema.isMaxLength(CANVAS_MAX_PLAN_PHASES)),
  tasks: Schema.Array(CanvasPlanTask).check(Schema.isMaxLength(CANVAS_MAX_PLAN_TASKS)),
});
export type CanvasPlanBlock = typeof CanvasPlanBlock.Type;

const CanvasReferenceFields = {
  ...CanvasBlockFields,
  sourceId: CanvasSourceId,
  label: CanvasLabel,
  detail: Schema.optional(CanvasText),
} as const;

export const CanvasArtifactReferenceBlock = Schema.Struct({
  ...CanvasReferenceFields,
  kind: Schema.Literal("artifact-reference"),
});
export type CanvasArtifactReferenceBlock = typeof CanvasArtifactReferenceBlock.Type;

export const CanvasFileReferenceBlock = Schema.Struct({
  ...CanvasReferenceFields,
  kind: Schema.Literal("file-reference"),
});
export type CanvasFileReferenceBlock = typeof CanvasFileReferenceBlock.Type;

export const CanvasPreviewReferenceBlock = Schema.Struct({
  ...CanvasReferenceFields,
  kind: Schema.Literal("preview-reference"),
});
export type CanvasPreviewReferenceBlock = typeof CanvasPreviewReferenceBlock.Type;

export const CanvasBrowserReferenceBlock = Schema.Struct({
  ...CanvasReferenceFields,
  kind: Schema.Literal("browser-reference"),
});
export type CanvasBrowserReferenceBlock = typeof CanvasBrowserReferenceBlock.Type;

export const CanvasEvidenceReferenceBlock = Schema.Struct({
  ...CanvasReferenceFields,
  kind: Schema.Literal("evidence-reference"),
});
export type CanvasEvidenceReferenceBlock = typeof CanvasEvidenceReferenceBlock.Type;

/**
 * A short status beside an image's title, such as "P1" or "Fixed". The tone is
 * a theme role, never a colour, and the label always says what it means.
 */
export const CanvasImageBadge = Schema.Struct({
  label: boundedNonEmptyText(CANVAS_MAX_IMAGE_BADGE_LENGTH),
  tone: CanvasStatusTone,
});
export type CanvasImageBadge = typeof CanvasImageBadge.Type;

/**
 * A picture with its description. It names exactly one of a manifest source,
 * which draws as its description; a completed generated image
 * (`generatedImageId`, its attachment id); a copy the host kept with the
 * Project when the block was written from a file in the thread's folder or
 * checkout (`keptImage`, see `CanvasKeptImage`); or a screenshot the Browser
 * kept for the Canvas's own thread (`browserCaptureId`). The host resolves the
 * picture under the Canvas version's own provenance each time a reader draws
 * it, exactly as a design's asset of the same kind resolves, so a kept copy
 * and a capture are refused in Chat. A picture is named on the block rather
 * than in the source manifest because a manifest entry names a Project, and a
 * Canvas its text thread owns has none. The definition holds only the
 * reference; the bytes are never journaled.
 */
/**
 * The shapes a layout may crop an image to. A slide or a card draws the
 * picture at this aspect, cropping around its focus.
 */
export const CANVAS_IMAGE_ASPECTS = ["16:9", "4:3", "3:2", "1:1", "4:5", "9:16"] as const;
export const CanvasImageAspect = Schema.Literals(CANVAS_IMAGE_ASPECTS);
export type CanvasImageAspect = typeof CanvasImageAspect.Type;

/**
 * The point of a picture that must stay in frame when a layout crops it, as
 * percentages of its width and height from its top left corner. It is drawn
 * as `object-position`, so the crop moves toward it rather than cutting it off.
 */
export const CanvasImageFocus = Schema.Struct({
  x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  y: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
});
export type CanvasImageFocus = typeof CanvasImageFocus.Type;

export const CanvasImageBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("image"),
  ...figureField,
  sourceId: Schema.optional(CanvasSourceId),
  generatedImageId: Schema.optional(ImageArtifactId),
  keptImage: Schema.optional(CanvasKeptImage),
  browserCaptureId: Schema.optional(BrowserCaptureId),
  alt: CanvasNonEmptyText,
  /** What the picture shows, in a line, set above the caption. */
  title: Schema.optional(boundedNonEmptyText(CANVAS_MAX_IMAGE_TITLE_LENGTH)),
  badge: Schema.optional(CanvasImageBadge),
  caption: Schema.optional(CanvasText),
  /** What must stay in frame when a layout crops the picture, from schema version 37. */
  focus: Schema.optional(CanvasImageFocus),
  /** The aspect a layout draws the picture at, from schema version 37. */
  aspect: Schema.optional(CanvasImageAspect),
})

  .check(
    Schema.makeFilter(
      (block) =>
        [block.sourceId, block.generatedImageId, block.keptImage, block.browserCaptureId].filter(
          (reference) => reference !== undefined,
        ).length === 1,
      {
        message:
          "An image block names exactly one of sourceId, generatedImageId, keptImage, or browserCaptureId.",
      },
    ),
  );
export type CanvasImageBlock = typeof CanvasImageBlock.Type;

/**
 * The asset id an image block's picture travels under when the host resolves
 * it through the design asset read, so a reader and an export draw it with
 * the same authority, budget, and placeholders a design's images use.
 */
export const CANVAS_IMAGE_BLOCK_ASSET_ID: CanvasDesignAssetId =
  Schema.decodeSync(CanvasDesignAssetId)("image");

/**
 * The one asset an image block declares: its generated image, kept copy, or
 * Browser capture, or none for a block that names a manifest source.
 */
export function canvasImageBlockAssets(
  block: Pick<CanvasImageBlock, "generatedImageId" | "keptImage" | "browserCaptureId">,
): ReadonlyArray<CanvasDesignAsset> {
  const source: CanvasDesignAssetSource | undefined =
    block.generatedImageId !== undefined
      ? { kind: "generated-image", imageId: block.generatedImageId }
      : block.keptImage !== undefined
        ? { kind: "kept-image", ...block.keptImage }
        : block.browserCaptureId !== undefined
          ? { kind: "browser-capture", captureId: block.browserCaptureId }
          : undefined;
  return source === undefined ? [] : [{ assetId: CANVAS_IMAGE_BLOCK_ASSET_ID, source }];
}

/** Whether an image block draws a picture the host resolves, rather than a description. */
export function canvasImageBlockDrawsPicture(
  block: Pick<CanvasImageBlock, "generatedImageId" | "keptImage" | "browserCaptureId">,
): boolean {
  return canvasImageBlockAssets(block).length > 0;
}

/**
 * A host-rendered video block referencing a completed generated video clip by
 * job ID. Bytes remain in the video clip store and stream via short-lived
 * byte-range tickets; never embedded in JSON versions, shares, or HTML frames.
 */
export const CanvasVideoBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("video"),
  generatedVideoJobId: VideoJobId,
  alt: CanvasNonEmptyText,
  caption: Schema.optional(CanvasText),
  /**
   * The moment, in seconds from the start, the clip's poster frame is taken
   * from, from schema version 37: the still a thumbnail, a slide, and a
   * picture export show before the clip plays.
   */
  posterAt: Schema.optional(
    FiniteNumber.check(Schema.isBetween({ minimum: 0, maximum: CANVAS_MAX_VIDEO_POSTER_SECONDS })),
  ),
});
export type CanvasVideoBlock = typeof CanvasVideoBlock.Type;

export const CanvasVideoTicketRequest = Schema.Struct({
  canvasId: CanvasId,
  versionId: Schema.optional(CanvasVersionId),
  blockId: CanvasBlockId,
});
export type CanvasVideoTicketRequest = typeof CanvasVideoTicketRequest.Type;

export const CanvasVideoTicketOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    blockId: CanvasBlockId,
    url: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
    expiresAt: UtcTimestamp,
    durationSeconds: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    resolution: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(32))),
  }),
  Schema.Struct({
    kind: Schema.Literal("unauthorized"),
    canvasId: CanvasId,
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: CanvasNonEmptyText,
    onItsWay: OnItsWay,
  }),
]);
export type CanvasVideoTicketOutcome = typeof CanvasVideoTicketOutcome.Type;

// ── Multi-sheet formula spreadsheet block ────────────────────────────────────

export const CanvasSpreadsheetErrorCode = Schema.Literals([
  "#REF!",
  "#DIV/0!",
  "#CYCLE!",
  "#VALUE!",
  "#NAME?",
  "#N/A",
  "#NUM!",
]);
export type CanvasSpreadsheetErrorCode = typeof CanvasSpreadsheetErrorCode.Type;

export const CanvasSpreadsheetFormulaCell = Schema.Struct({
  formula: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_FORMULA_LENGTH),
    Schema.makeFilter((value) => value.startsWith("="), {
      message: "Spreadsheet formulas must begin with '='.",
    }),
  ),
  cached: Schema.optional(CanvasScalar),
  error: Schema.optional(CanvasSpreadsheetErrorCode),
});
export type CanvasSpreadsheetFormulaCell = typeof CanvasSpreadsheetFormulaCell.Type;

export const CanvasSpreadsheetCellValue = Schema.Union([
  CanvasScalar,
  CanvasSpreadsheetFormulaCell,
]);
export type CanvasSpreadsheetCellValue = typeof CanvasSpreadsheetCellValue.Type;

export const CanvasSpreadsheetCurrencyCode = Schema.Literals([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CAD",
  "AUD",
  "CHF",
  "SEK",
  "NOK",
  "DKK",
]);
export type CanvasSpreadsheetCurrencyCode = typeof CanvasSpreadsheetCurrencyCode.Type;

/**
 * A column's validation rule: a list of the values a cell may hold (a cell is
 * then picked from the list), or a range a number keeps, open at either end.
 * The policy refuses a range with no bound or a minimum above its maximum.
 */
export const CanvasSpreadsheetValidation = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("list"),
    values: Schema.NonEmptyArray(CanvasLabel).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_VALIDATION_VALUES),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("range"),
    minimum: Schema.optional(FiniteNumber),
    maximum: Schema.optional(FiniteNumber),
  }),
]);
export type CanvasSpreadsheetValidation = typeof CanvasSpreadsheetValidation.Type;

export const CanvasSpreadsheetColumn = Schema.Struct({
  id: boundedToken("CanvasTableColumnId"),
  label: CanvasLabel,
  type: Schema.Literals(["text", "number", "boolean", "date", "currency", "percent"]),
  format: Schema.optional(CanvasNumberFormat),
  currencyCode: Schema.optional(CanvasSpreadsheetCurrencyCode),
  widthPx: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 48, maximum: 480 }))),
  /** A rule a value in the column keeps; a value outside it is marked, never refused. */
  validation: Schema.optional(CanvasSpreadsheetValidation),
  /** What the totals row reads under the column. */
  total: Schema.optional(CanvasSpreadsheetTotal),
});
export type CanvasSpreadsheetColumn = typeof CanvasSpreadsheetColumn.Type;

export const CanvasSpreadsheetRow = Schema.Struct({
  id: CanvasTableRowId,
  cells: Schema.Array(CanvasSpreadsheetCellValue).check(
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS),
  ),
});
export type CanvasSpreadsheetRow = typeof CanvasSpreadsheetRow.Type;

export const CanvasSpreadsheetConditionalFormat = Schema.Struct({
  ruleId: boundedToken("CanvasSpreadsheetRuleId"),
  range: boundedNonEmptyText(64),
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
  value: Schema.optional(Schema.Union([FiniteNumber, CanvasLabel])),
  upperValue: Schema.optional(FiniteNumber),
  tone: Schema.Literals(["accent", "success", "warning", "danger"]),
  badge: Schema.optional(boundedNonEmptyText(24)),
});
export type CanvasSpreadsheetConditionalFormat = typeof CanvasSpreadsheetConditionalFormat.Type;

/**
 * How a range of cells reads over its column's format: a number, compact, a
 * percentage, bytes, or a duration as a column's `format` draws it, or a
 * currency in `currencyCode` (USD when none is named). It changes how a number
 * reads, never what the cell holds.
 */
export const CanvasSpreadsheetCellFormat = Schema.Struct({
  /** The cells, as an address on the sheet such as `B2` or `B2:D9`. */
  range: boundedNonEmptyText(64),
  format: Schema.Literals(["number", "compact", "percent", "bytes", "duration", "currency"]),
  currencyCode: Schema.optional(CanvasSpreadsheetCurrencyCode),
});
export type CanvasSpreadsheetCellFormat = typeof CanvasSpreadsheetCellFormat.Type;

/** A cell address on the sheet itself, such as `B2`. */
const SHEET_CELL_ADDRESS = /^([A-Z]{1,2})([1-9]\d{0,3})$/u;

/**
 * Whether a cell address or a range of them, such as `B2` or `B2:D9`, falls
 * within the columns and rows a sheet can hold, so no part of it names a
 * cell the grid can never draw.
 */
function sheetRangeAddressFits(range: string): boolean {
  const corners = range.split(":");
  if (corners.length > 2) return false;
  return corners.every((corner) => {
    const match = SHEET_CELL_ADDRESS.exec(corner);
    if (match === null) return false;
    let column = 0;
    for (const letter of match[1] ?? "") column = column * 26 + letter.charCodeAt(0) - 64;
    return (
      column <= CANVAS_MAX_SPREADSHEET_COLUMNS && Number(match[2]) <= CANVAS_MAX_SPREADSHEET_ROWS
    );
  });
}

/** Why a sheet's cell formats do not fit it, or undefined when they do. */
export function canvasSpreadsheetCellFormatsIssue(sheet: {
  readonly cellFormats?: ReadonlyArray<CanvasSpreadsheetCellFormat> | undefined;
}): string | undefined {
  for (const entry of sheet.cellFormats ?? []) {
    if (!sheetRangeAddressFits(entry.range)) {
      return "A cell format names cells of its own sheet, such as B2 or B2:D9.";
    }
    if (entry.currencyCode !== undefined && entry.format !== "currency") {
      return "Only a currency format names a currency.";
    }
  }
  return undefined;
}

/** In-cell bars over a numeric range of the sheet, such as `C1:C12`, on one scale. */
export const CanvasSpreadsheetDataBars = Schema.Struct({
  ruleId: CanvasSpreadsheetConditionalFormat.fields.ruleId,
  range: CanvasSpreadsheetConditionalFormat.fields.range,
});
export type CanvasSpreadsheetDataBars = typeof CanvasSpreadsheetDataBars.Type;

/**
 * Whether a name can name a range: a letter or underscore first, then
 * letters, digits, or underscores, up to 40 characters, and never a word a
 * formula already reads as something else (a cell such as `Q4` or `FY2026`,
 * `TRUE` and `FALSE`, or a row-and-column address such as `R2C3`, `R`, or
 * `C`, which a workbook refuses as a name). A cell here is one to three
 * letters then one to seven digits, which holds every address a workbook
 * reads (up to column XFD and row 1,048,576), so a name such as `FY202612`
 * or `AB123456` that a workbook reads as a cell is refused too. A dot is left
 * out, because `Q4.Sales` would start with a cell that moves when rows are
 * copied or deleted.
 */
export function canvasSpreadsheetNameIsValid(name: string): boolean {
  return (
    name.length <= CANVAS_MAX_SPREADSHEET_NAME_LENGTH &&
    /^[A-Za-z_][A-Za-z0-9_]*$/u.test(name) &&
    !/^[A-Za-z]{1,3}[0-9]{1,7}$/u.test(name) &&
    !/^r[0-9]*c?[0-9]*$/iu.test(name) &&
    !/^c[0-9]*$/iu.test(name) &&
    !/^(true|false)$/iu.test(name)
  );
}

/**
 * A range written as one cell or two corners on its own sheet, such as `B2`
 * or `B2:B13`, in capitals and without `$`: a name is fixed, so it has no
 * relative form to mark.
 */
export function canvasSpreadsheetNamedRangeIsValid(range: string): boolean {
  return /^[A-Z]{1,3}[1-9][0-9]{0,4}(?::[A-Z]{1,3}[1-9][0-9]{0,4})?$/u.test(range);
}

/**
 * A name for a range of one sheet, which a formula on any sheet reads as that
 * range (`=SUM(Revenue)`) and a sheet-bound chart reads in place of an
 * address. Names belong to the block, so each is unique in it, ignoring case.
 */
export const CanvasSpreadsheetName = Schema.Struct({
  name: Schema.String.check(
    Schema.makeFilter(canvasSpreadsheetNameIsValid, {
      message:
        "A range's name starts with a letter or underscore, holds letters, digits, or underscores, runs to 40 characters, and does not read as a cell such as Q4 or R2C3, or as TRUE or FALSE.",
    }),
  ),
  sheetId: boundedToken("CanvasSpreadsheetSheetId"),
  range: Schema.String.check(
    Schema.makeFilter(canvasSpreadsheetNamedRangeIsValid, {
      message: "A named range is written as one cell or two corners, such as B2 or B2:B13.",
    }),
  ),
});
export type CanvasSpreadsheetName = typeof CanvasSpreadsheetName.Type;

/** One value a summary reads for each group: a column and how it is totalled. */
export const CanvasSpreadsheetSummaryValue = Schema.Struct({
  columnId: CanvasSpreadsheetColumn.fields.id,
  total: CanvasSpreadsheetTotal,
});
export type CanvasSpreadsheetSummaryValue = typeof CanvasSpreadsheetSummaryValue.Type;

/**
 * A summary of a sheet: its rows grouped by one or two columns, with each
 * value totalled per group as a column's total is, and a last row over every
 * row. It is a definition: the table is recomputed from the rows, so it never
 * goes stale and is never stored.
 */
export const CanvasSpreadsheetSummary = Schema.Struct({
  summaryId: boundedToken("CanvasSpreadsheetSummaryId"),
  title: Schema.optional(CanvasLabel),
  groupBy: Schema.Array(CanvasSpreadsheetColumn.fields.id).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SUMMARY_GROUPS),
  ),
  values: Schema.Array(CanvasSpreadsheetSummaryValue).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES),
  ),
});
export type CanvasSpreadsheetSummary = typeof CanvasSpreadsheetSummary.Type;

/** Why a sheet's summaries do not fit its columns, or undefined when they do. */
export function canvasSpreadsheetSummariesIssue(sheet: {
  readonly columns: ReadonlyArray<{ readonly id: string }>;
  readonly summaries?: ReadonlyArray<CanvasSpreadsheetSummary> | undefined;
}): string | undefined {
  const columns = new Set(sheet.columns.map((column) => String(column.id)));
  const ids = new Set<string>();
  for (const summary of sheet.summaries ?? []) {
    if (ids.has(String(summary.summaryId))) return "A sheet lists each summary once.";
    ids.add(String(summary.summaryId));
    const groups = summary.groupBy.map(String);
    if (new Set(groups).size !== groups.length) {
      return "A summary groups by each column once.";
    }
    const values = summary.values.map((value) => `${String(value.columnId)}:${value.total}`);
    if (new Set(values).size !== values.length) {
      return "A summary reads each total of a column once.";
    }
    const read = [...groups, ...summary.values.map((value) => String(value.columnId))];
    if (read.some((column) => !columns.has(column))) {
      return "A summary reads only columns its sheet holds.";
    }
  }
  return undefined;
}

/** Why a block's names do not fit it, or undefined when they do. */
export function canvasSpreadsheetNamesIssue(block: {
  readonly sheets: ReadonlyArray<{ readonly sheetId: string }>;
  readonly names?: ReadonlyArray<CanvasSpreadsheetName> | undefined;
}): string | undefined {
  const sheets = new Set(block.sheets.map((sheet) => String(sheet.sheetId)));
  const seen = new Set<string>();
  for (const entry of block.names ?? []) {
    const key = entry.name.toLowerCase();
    if (seen.has(key)) return "A spreadsheet names each range once, ignoring case.";
    seen.add(key);
    if (!sheets.has(String(entry.sheetId))) {
      return "A named range sits on a sheet the spreadsheet holds.";
    }
  }
  return undefined;
}

export const CanvasSpreadsheetSheet = Schema.Struct({
  sheetId: boundedToken("CanvasSpreadsheetSheetId"),
  name: boundedNonEmptyText(40),
  columns: Schema.NonEmptyArray(CanvasSpreadsheetColumn).check(
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_COLUMNS),
  ),
  rows: Schema.Array(CanvasSpreadsheetRow).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_ROWS)),
  frozenRows: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
  frozenColumns: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
  conditionalFormats: Schema.optional(
    Schema.Array(CanvasSpreadsheetConditionalFormat).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS),
    ),
  ),
  /** Whether every other row is drawn on the band, so a wide row is easy to follow. */
  banded: Schema.optional(Schema.Boolean),
  dataBars: Schema.optional(
    Schema.Array(CanvasSpreadsheetDataBars).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_DATA_BARS),
    ),
  ),
  /** Summary tables drawn under the sheet, each recomputed from its rows. */
  summaries: Schema.optional(
    Schema.Array(CanvasSpreadsheetSummary).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SUMMARIES),
    ),
  ),
  /** Ranges of cells that read in a format of their own; a later one wins where two overlap. */
  cellFormats: Schema.optional(
    Schema.Array(CanvasSpreadsheetCellFormat).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CELL_FORMATS),
    ),
  ),
}).check(
  Schema.makeFilter((sheet) => {
    const issue =
      canvasSpreadsheetSummariesIssue(sheet) ?? canvasSpreadsheetCellFormatsIssue(sheet);
    return issue === undefined ? true : issue;
  }),
);
export type CanvasSpreadsheetSheet = typeof CanvasSpreadsheetSheet.Type;

export const CanvasSpreadsheetBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("spreadsheet"),
  title: CanvasLabel,
  sheets: Schema.NonEmptyArray(CanvasSpreadsheetSheet).check(
    Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SHEETS),
  ),
  /** Ranges named for the whole block, which formulas and charts read by name. */
  names: Schema.optional(
    Schema.Array(CanvasSpreadsheetName).check(Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_NAMES)),
  ),
}).check(
  Schema.makeFilter((block) => {
    const issue = canvasSpreadsheetNamesIssue(block);
    return issue === undefined ? true : issue;
  }),
);
export type CanvasSpreadsheetBlock = typeof CanvasSpreadsheetBlock.Type;
export const decodeCanvasSpreadsheetBlock = Schema.decodeUnknownSync(
  CanvasSpreadsheetBlock,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasTableRowId = Schema.decodeUnknownSync(
  CanvasTableRowId,
  STRICT_DECODE_OPTIONS,
);

/**
 * The agent's change to a sheet's tools, which leaves the cells where they
 * are, so banding a sheet or totalling a column never means sending the whole
 * block again. A field present replaces the sheet's or the column's own, and
 * `null` takes it away; a field left out keeps what is there. The block that
 * results is checked whole, as any revision is, before anything is written.
 */
export const CanvasSpreadsheetToolEdit = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("set-sheet-tools"),
    sheetId: CanvasSpreadsheetName.fields.sheetId,
    frozenRows: Schema.optional(
      Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
    ),
    frozenColumns: Schema.optional(
      Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    ),
    banded: Schema.optional(Schema.NullOr(Schema.Boolean)),
    conditionalFormats: Schema.optional(
      Schema.NullOr(
        Schema.Array(CanvasSpreadsheetConditionalFormat).check(
          Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS),
        ),
      ),
    ),
    dataBars: Schema.optional(
      Schema.NullOr(
        Schema.Array(CanvasSpreadsheetDataBars).check(
          Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_DATA_BARS),
        ),
      ),
    ),
    summaries: Schema.optional(
      Schema.NullOr(
        Schema.Array(CanvasSpreadsheetSummary).check(
          Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_SUMMARIES),
        ),
      ),
    ),
    cellFormats: Schema.optional(
      Schema.NullOr(
        Schema.Array(CanvasSpreadsheetCellFormat).check(
          Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_CELL_FORMATS),
        ),
      ),
    ),
  }),
  Schema.Struct({
    op: Schema.Literal("set-column"),
    sheetId: CanvasSpreadsheetName.fields.sheetId,
    columnId: CanvasSpreadsheetColumn.fields.id,
    label: Schema.optional(CanvasLabel),
    format: Schema.optional(Schema.NullOr(CanvasNumberFormat)),
    currencyCode: Schema.optional(Schema.NullOr(CanvasSpreadsheetCurrencyCode)),
    widthPx: Schema.optional(
      Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 48, maximum: 480 }))),
    ),
    validation: Schema.optional(Schema.NullOr(CanvasSpreadsheetValidation)),
    total: Schema.optional(Schema.NullOr(CanvasSpreadsheetTotal)),
  }),
  Schema.Struct({
    op: Schema.Literal("set-names"),
    names: Schema.Array(CanvasSpreadsheetName).check(
      Schema.isMaxLength(CANVAS_MAX_SPREADSHEET_NAMES),
    ),
  }),
]);
export type CanvasSpreadsheetToolEdit = typeof CanvasSpreadsheetToolEdit.Type;
export const decodeCanvasSpreadsheetToolEdit = Schema.decodeUnknownSync(
  CanvasSpreadsheetToolEdit,
  STRICT_DECODE_OPTIONS,
);

/**
 * One persistent named design/product direction inside a single Artifact.
 * Tracks origin lineage without splitting the journal into a multi-head DAG.
 */
export const CanvasDirection = Schema.Struct({
  directionId: boundedToken("CanvasDirectionId"),
  name: CanvasLabel,
  status: Schema.Literals(["active", "chosen", "discarded"]),
  origin: Schema.Struct({
    versionId: CanvasVersionId,
    sequence: Schema.Int.check(Schema.isGreaterThan(0)),
    blockId: CanvasBlockId,
    screenId: Schema.optional(boundedNonEmptyText(128)),
  }),
  blockIds: Schema.Array(CanvasBlockId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_BLOCKS),
  ),
  rationale: Schema.optional(boundedNonEmptyText(2_000)),
  createdAt: UtcTimestamp,
  decidedAt: Schema.optional(UtcTimestamp),
});
export type CanvasDirection = typeof CanvasDirection.Type;

/**
 * The block kinds a dashboard may place. A dashboard is never among them, so
 * a grid never holds a grid; neither does prose, a diagram, or an action,
 * which read as a document rather than at a glance.
 */
export const CANVAS_DASHBOARD_CELL_KINDS = [
  "metric",
  "progress",
  "status",
  "chart",
  "table",
] as const;
export type CanvasDashboardCellKind = (typeof CANVAS_DASHBOARD_CELL_KINDS)[number];

/**
 * One place on the grid. It names a block elsewhere in the same document
 * rather than holding a copy, so the block keeps its own id, its comments,
 * and its one definition; `span` is how many columns it takes on a wide grid.
 */
export const CanvasDashboardCell = Schema.Struct({
  blockId: CanvasBlockId,
  span: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_DASHBOARD_COLUMNS })),
  ),
});
export type CanvasDashboardCell = typeof CanvasDashboardCell.Type;

/**
 * A KPI dashboard: a titled grid of the document's metric, progress, status,
 * chart, and table blocks. The grid is drawn where the dashboard sits, its
 * cells in the order listed, and each placed block is drawn there instead of
 * at its own position. A layout block rather than a document-level field, so
 * it is version-gated, revised, commented on, and described like every other
 * kind, and a Canvas can hold a dashboard beside ordinary prose.
 */
export const CanvasDashboardBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("dashboard"),
  /** Names the region a screen reader lands on. */
  title: CanvasLabel,
  /** Columns on a wide grid; absent means four. Narrow widths draw one. */
  columns: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_DASHBOARD_COLUMNS })),
  ),
  cells: Schema.NonEmptyArray(CanvasDashboardCell).check(
    Schema.isMaxLength(CANVAS_MAX_DASHBOARD_CELLS),
  ),
  /**
   * Columns of the one sheet the cells' charts draw from, each a filter the
   * reader sets; the policy refuses cells drawn from two sheets.
   */
  filters: Schema.optional(
    Schema.NonEmptyArray(CanvasSpreadsheetColumn.fields.id).check(Schema.isMaxLength(3)),
  ),
});
export type CanvasDashboardBlock = typeof CanvasDashboardBlock.Type;

/**
 * Layout groups: tabs and columns arrange blocks the document already holds.
 *
 * A group names its children by block id rather than nesting them, so every
 * child keeps the identity a comment anchors to and a revision edits, and the
 * version envelope stays inside the depth budget. Groups are one level deep:
 * the domain policy refuses a child that is itself a group, a child named
 * twice, and a name that holds no block. Which tab is selected is the
 * reader's view state; it is never part of the document.
 */
export const CanvasTabsPane = Schema.Struct({
  label: boundedNonEmptyText(CANVAS_MAX_TABS_LABEL_LENGTH),
  blockIds: Schema.NonEmptyArray(CanvasBlockId).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
});
export type CanvasTabsPane = typeof CanvasTabsPane.Type;

export const CanvasTabsBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("tabs"),
  panes: Schema.Array(CanvasTabsPane).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(CANVAS_MAX_TABS_PANES),
  ),
});
export type CanvasTabsBlock = typeof CanvasTabsBlock.Type;

export const CanvasColumnTrack = Schema.Struct({
  blockIds: Schema.NonEmptyArray(CanvasBlockId).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
});
export type CanvasColumnTrack = typeof CanvasColumnTrack.Type;

export const CanvasColumnsBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("columns"),
  tracks: Schema.Array(CanvasColumnTrack).check(
    Schema.isMinLength(CANVAS_MIN_COLUMN_TRACKS),
    Schema.isMaxLength(CANVAS_MAX_COLUMN_TRACKS),
  ),
});
export type CanvasColumnsBlock = typeof CanvasColumnsBlock.Type;

export type CanvasLayoutGroupBlock = CanvasTabsBlock | CanvasColumnsBlock;

/** Whether a block is a layout group, which may name children but never be one. */
export function isCanvasLayoutGroup(block: { readonly kind?: unknown }): boolean {
  return block.kind === "tabs" || block.kind === "columns";
}

/** The child block ids a layout group names, in reading order. */
export function canvasLayoutGroupChildIds(
  block: CanvasLayoutGroupBlock,
): ReadonlyArray<CanvasBlockId> {
  return block.kind === "tabs"
    ? block.panes.flatMap((pane) => pane.blockIds)
    : block.tracks.flatMap((track) => track.blockIds);
}

export const CanvasMapCoordinate = Schema.Struct({
  lat: FiniteNumber.check(
    Schema.isBetween({ minimum: -CANVAS_MAX_MAP_LATITUDE, maximum: CANVAS_MAX_MAP_LATITUDE }),
  ),
  lng: FiniteNumber.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});
export type CanvasMapCoordinate = typeof CanvasMapCoordinate.Type;

export const CanvasMapMarker = Schema.Struct({
  markerId: CanvasNodeId,
  label: boundedNonEmptyText(CANVAS_MAX_MAP_LABEL_LENGTH),
  ...CanvasMapCoordinate.fields,
  order: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_MAP_MARKERS })),
  ),
  note: Schema.optional(boundedNonEmptyText(CANVAS_MAX_MAP_NOTE_LENGTH)),
  tone: Schema.optional(CanvasStatusTone),
  category: Schema.optional(boundedNonEmptyText(32)),
});
export type CanvasMapMarker = typeof CanvasMapMarker.Type;

export const CanvasMapRouteStyle = Schema.Literals(["solid", "dashed"]);
export type CanvasMapRouteStyle = typeof CanvasMapRouteStyle.Type;

export const CanvasMapRoute = Schema.Struct({
  routeId: CanvasEdgeId,
  label: Schema.optional(boundedNonEmptyText(CANVAS_MAX_MAP_LABEL_LENGTH)),
  points: Schema.optional(
    Schema.Array(CanvasMapCoordinate).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(CANVAS_MAX_MAP_ROUTE_POINTS),
    ),
  ),
  markerIds: Schema.optional(
    Schema.Array(CanvasNodeId).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(CANVAS_MAX_MAP_MARKERS),
    ),
  ),
  style: Schema.optional(CanvasMapRouteStyle),
  tone: Schema.optional(CanvasStatusTone),
  distanceLabel: Schema.optional(boundedNonEmptyText(CANVAS_MAX_MAP_METRIC_LENGTH)),
  durationLabel: Schema.optional(boundedNonEmptyText(CANVAS_MAX_MAP_METRIC_LENGTH)),
});
export type CanvasMapRoute = typeof CanvasMapRoute.Type;

export const CanvasMapBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("map"),
  title: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_TITLE_LENGTH)),
  subtitle: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_TITLE_LENGTH)),
  center: Schema.optional(CanvasMapCoordinate),
  zoom: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: CANVAS_MIN_MAP_ZOOM, maximum: CANVAS_MAX_MAP_ZOOM }),
    ),
  ),
  markers: Schema.Array(CanvasMapMarker).check(Schema.isMaxLength(CANVAS_MAX_MAP_MARKERS)),
  routes: Schema.optional(
    Schema.Array(CanvasMapRoute).check(Schema.isMaxLength(CANVAS_MAX_MAP_ROUTES)),
  ),
  height: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: CANVAS_MIN_MAP_HEIGHT, maximum: CANVAS_MAX_MAP_HEIGHT }),
    ),
  ),
});
export type CanvasMapBlock = typeof CanvasMapBlock.Type;

// A whiteboard holds a workshop's worth of notes, not a document's worth of
// data: past a few hundred items a board stops reading as one picture.
export const CANVAS_MAX_WHITEBOARD_ITEMS = 200;
export const CANVAS_MAX_WHITEBOARD_CONNECTORS = 200;
export const CANVAS_MAX_WHITEBOARD_SECTIONS = 24;
export const CANVAS_MAX_WHITEBOARD_TEXT_LENGTH = 280;
export const CANVAS_MAX_WHITEBOARD_LABEL_LENGTH = 80;
// Board coordinates are whole points around an origin; the bound keeps a
// stray number from stretching the fitted view to nothing.
export const CANVAS_WHITEBOARD_EXTENT = 20_000;
export const CANVAS_MIN_WHITEBOARD_ITEM_EDGE = 24;
export const CANVAS_MAX_WHITEBOARD_ITEM_EDGE = 2_000;

const CanvasWhiteboardCoordinate = Schema.Int.check(
  Schema.isBetween({ minimum: -CANVAS_WHITEBOARD_EXTENT, maximum: CANVAS_WHITEBOARD_EXTENT }),
);
const CanvasWhiteboardEdge = Schema.Int.check(
  Schema.isBetween({
    minimum: CANVAS_MIN_WHITEBOARD_ITEM_EDGE,
    maximum: CANVAS_MAX_WHITEBOARD_ITEM_EDGE,
  }),
);
/**
 * A whiteboard tint is a theme role, never a colour: neutral, the accent, and
 * the success and danger roles. A tint groups notes; it is not a status, so the
 * board has no warning tint, whose role reads as amber.
 */
export const CanvasWhiteboardTone = Schema.Literals(["neutral", "accent", "success", "danger"]);
export type CanvasWhiteboardTone = typeof CanvasWhiteboardTone.Type;

const whiteboardText = boundedNonEmptyText(CANVAS_MAX_WHITEBOARD_TEXT_LENGTH);
const whiteboardLabel = boundedNonEmptyText(CANVAS_MAX_WHITEBOARD_LABEL_LENGTH);

/** A note: a short thought on a tinted square, the board's main unit. */
export const CanvasWhiteboardNote = Schema.Struct({
  itemId: CanvasNodeId,
  type: Schema.Literal("note"),
  text: whiteboardText,
  x: CanvasWhiteboardCoordinate,
  y: CanvasWhiteboardCoordinate,
  width: Schema.optional(CanvasWhiteboardEdge),
  height: Schema.optional(CanvasWhiteboardEdge),
  tone: Schema.optional(CanvasWhiteboardTone),
});
export type CanvasWhiteboardNote = typeof CanvasWhiteboardNote.Type;

/** Free text written on the board: a heading over a cluster, or a remark. */
export const CanvasWhiteboardTextItem = Schema.Struct({
  itemId: CanvasNodeId,
  type: Schema.Literal("text"),
  text: whiteboardText,
  x: CanvasWhiteboardCoordinate,
  y: CanvasWhiteboardCoordinate,
  width: Schema.optional(CanvasWhiteboardEdge),
  size: Schema.optional(Schema.Literals(["body", "title"])),
});
export type CanvasWhiteboardTextItem = typeof CanvasWhiteboardTextItem.Type;

export const CanvasWhiteboardShapeKind = Schema.Literals(["rectangle", "ellipse", "diamond"]);
export type CanvasWhiteboardShapeKind = typeof CanvasWhiteboardShapeKind.Type;

/** An outlined shape with an optional label inside it. */
export const CanvasWhiteboardShape = Schema.Struct({
  itemId: CanvasNodeId,
  type: Schema.Literal("shape"),
  shape: CanvasWhiteboardShapeKind,
  label: Schema.optional(whiteboardLabel),
  x: CanvasWhiteboardCoordinate,
  y: CanvasWhiteboardCoordinate,
  width: CanvasWhiteboardEdge,
  height: CanvasWhiteboardEdge,
  tone: Schema.optional(CanvasWhiteboardTone),
});
export type CanvasWhiteboardShape = typeof CanvasWhiteboardShape.Type;

/**
 * A picture placed on the board: it names an image block of the same Canvas
 * and gives it a box. The picture's source, alt text, and caption stay on
 * that block, which the board draws in place of the list; the box keeps the
 * whole picture, fitted inside it.
 */
export const CanvasWhiteboardImage = Schema.Struct({
  itemId: CanvasNodeId,
  type: Schema.Literal("image"),
  imageBlockId: CanvasBlockId,
  x: CanvasWhiteboardCoordinate,
  y: CanvasWhiteboardCoordinate,
  width: CanvasWhiteboardEdge,
  height: CanvasWhiteboardEdge,
});
export type CanvasWhiteboardImage = typeof CanvasWhiteboardImage.Type;

export const CanvasWhiteboardItem = Schema.Union([
  CanvasWhiteboardNote,
  CanvasWhiteboardTextItem,
  CanvasWhiteboardShape,
  CanvasWhiteboardImage,
]);
export type CanvasWhiteboardItem = typeof CanvasWhiteboardItem.Type;

/** A line from one item to another; an arrow unless its style says otherwise. */
export const CanvasWhiteboardConnector = Schema.Struct({
  connectorId: CanvasEdgeId,
  from: CanvasNodeId,
  to: CanvasNodeId,
  label: Schema.optional(whiteboardLabel),
  style: Schema.optional(CanvasDiagramEdgeStyle),
});
export type CanvasWhiteboardConnector = typeof CanvasWhiteboardConnector.Type;

/**
 * A labelled area drawn behind items. An item belongs to the section its
 * centre falls in, so moving a note into a section is all it takes to file it.
 */
export const CanvasWhiteboardSection = Schema.Struct({
  sectionId: boundedToken("CanvasWhiteboardSectionId"),
  label: whiteboardLabel,
  x: CanvasWhiteboardCoordinate,
  y: CanvasWhiteboardCoordinate,
  width: CanvasWhiteboardEdge,
  height: CanvasWhiteboardEdge,
  tone: Schema.optional(CanvasWhiteboardTone),
});
export type CanvasWhiteboardSection = typeof CanvasWhiteboardSection.Type;

export const CanvasWhiteboardBlock = Schema.Struct({
  ...CanvasBlockFields,
  kind: Schema.Literal("whiteboard"),
  title: Schema.optional(boundedNonEmptyText(CANVAS_MAX_CHART_TITLE_LENGTH)),
  items: Schema.NonEmptyArray(CanvasWhiteboardItem).check(
    Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_ITEMS),
  ),
  connectors: Schema.optional(
    Schema.Array(CanvasWhiteboardConnector).check(
      Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_CONNECTORS),
    ),
  ),
  sections: Schema.optional(
    Schema.Array(CanvasWhiteboardSection).check(Schema.isMaxLength(CANVAS_MAX_WHITEBOARD_SECTIONS)),
  ),
});
export type CanvasWhiteboardBlock = typeof CanvasWhiteboardBlock.Type;

export const CanvasBlock = Schema.Union([
  CanvasHeadingBlock,
  CanvasRichTextBlock,
  CanvasCalloutBlock,
  CanvasLinkBlock,
  CanvasDividerBlock,
  CanvasCitationBlock,
  CanvasMetricBlock,
  CanvasProgressBlock,
  CanvasStatusBlock,
  CanvasKeyValueBlock,
  CanvasTableBlock,
  CanvasChartBlock,
  CanvasTimelineBlock,
  CanvasDiagramBlock,
  CanvasSequenceBlock,
  CanvasStateBlock,
  CanvasErBlock,
  CanvasSwimlaneBlock,
  CanvasMindmapBlock,
  CanvasCodeExcerptBlock,
  CanvasPseudocodeBlock,
  CanvasDiffBlock,
  CanvasSourceReferenceBlock,
  CanvasSummaryBlock,
  CanvasArtifactReferenceBlock,
  CanvasFileReferenceBlock,
  CanvasPreviewReferenceBlock,
  CanvasBrowserReferenceBlock,
  CanvasEvidenceReferenceBlock,
  CanvasImageBlock,
  CanvasVideoBlock,
  CanvasSpreadsheetBlock,
  CanvasMockupBlock,
  CanvasDesignBlock,
  CanvasPlanBlock,
  CanvasTreemapBlock, // A heatmap has two layouts with different shapes, so both structs join the
  // union directly rather than nesting a union: the block catalog derives one
  // kind per member, and a nested union would hide its members from it.
  CanvasHeatmapMatrixBlock,
  CanvasHeatmapCalendarBlock,
  CanvasBarListBlock,
  CanvasComparisonMatrixBlock,
  CanvasMathDisplayBlock,
  CanvasMathInlineBlock,
  CanvasDashboardBlock, // Typed actions (Canvas D). The block is a declarative reference to an
  // allowlisted command; the server reauthorizes every action before any side
  // effect, so union membership never makes a definition executable.
  CanvasActionBlock,
  CanvasTabsBlock,
  CanvasColumnsBlock,
  CanvasFlowBlock,
  CanvasDeckBlock,
  CanvasChoiceBlock,
  CanvasMapBlock,
  CanvasWhiteboardBlock,
]);
export type CanvasBlock = typeof CanvasBlock.Type;

/**
 * The loose shape the version gates read: enough of a definition to ask
 * whether it carries a gated kind or hint, without requiring it to decode.
 */
interface CanvasVersionGateInput {
  readonly schemaVersion: number;
  readonly presentation?: unknown;
  readonly designSystem?: unknown;
  readonly directions?: unknown;
  readonly agentEdits?: unknown;
  /** Absent from an artifact that is shared with somebody, which says nothing of where it was made. */
  readonly provenance?: unknown;
  readonly blocks: ReadonlyArray<Record<string, unknown>>;
}

/** One version floor: what a document must not carry before the version that introduced it. */
interface CanvasVersionGate {
  /** The Canvas schema version that introduced the gated thing. */
  readonly since: number;
  /** Whether the document carries the gated thing. */
  readonly carries: (definition: CanvasVersionGateInput) => boolean;
  /** What the floor requires, as the author reads it. */
  readonly requirement: string;
}

const ofKind =
  (kind: string) =>
  (definition: CanvasVersionGateInput): boolean =>
    definition.blocks.some((block) => block.kind === kind);

/**
 * Every version floor the definition schema holds, in the order they shipped.
 * `carries` reads loose shapes, so the check asks the same question of a
 * document that did not decode.
 */
const CANVAS_VERSION_GATES: readonly CanvasVersionGate[] = [
  {
    since: CANVAS_MOCKUP_SCHEMA_VERSION,
    carries: ofKind("mockup"),
    requirement: `Mockup blocks require artifact schema version ${String(CANVAS_MOCKUP_SCHEMA_VERSION)} or newer.`,
  },
  {
    since: CANVAS_THREAD_OWNED_SCHEMA_VERSION,
    carries: (definition) =>
      typeof definition.provenance === "object" &&
      definition.provenance !== null &&
      canvasProvenanceIsThreadOwned(definition.provenance),
    requirement: `An artifact owned by its thread requires artifact schema version ${String(CANVAS_THREAD_OWNED_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_PRESENTATION_SCHEMA_VERSION,
    carries: (definition) => definition.presentation !== undefined,
    requirement: `A thread presentation requires artifact schema version ${String(CANVAS_PRESENTATION_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_TREEMAP_SCHEMA_VERSION,
    carries: ofKind("treemap"),
    requirement: `Treemap blocks require artifact schema version ${String(CANVAS_TREEMAP_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_HEATMAP_SCHEMA_VERSION,
    carries: ofKind("heatmap"),
    requirement: `Heatmap blocks require artifact schema version ${String(CANVAS_HEATMAP_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_BAR_LIST_SCHEMA_VERSION,
    carries: ofKind("bar-list"),
    requirement: `Bar-list blocks require artifact schema version ${String(CANVAS_BAR_LIST_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some(
        (block) => block.kind === "er" || block.kind === "swimlane" || block.kind === "mindmap",
      ),
    requirement: `Entity-relationship, swimlane, and mind map blocks require artifact schema version ${String(CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_METRIC_TREND_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasMetricUsesTrendFields),
    requirement: `A metric sparkline, goodDirection, or caption requires artifact schema version ${String(CANVAS_METRIC_TREND_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_SCHEMA_VERSION,
    carries: ofKind("design"),
    requirement: `Design blocks require artifact schema version ${String(CANVAS_DESIGN_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION,
    carries: ofKind("comparison-matrix"),
    requirement: `Comparison matrix blocks require artifact schema version ${String(CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_MATH_SCHEMA_VERSION,
    carries: ofKind("math"),
    requirement: `Math blocks require artifact schema version ${String(CANVAS_MATH_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasMockupUsesCatalog),
    requirement: `A mockup's catalog components, devices, fidelity, variants, callouts, or more than ${String(CANVAS_MOCKUP_LEGACY_MAX_NODES)} nodes require artifact schema version ${String(CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_TABLE_ROW_ID_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasTableUsesRowIds),
    requirement: `A table row id requires artifact schema version ${String(CANVAS_TABLE_ROW_ID_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_FLOW_CHARTS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasChartUsesFlowTypes),
    requirement: `Funnel, radar, and sankey charts require artifact schema version ${String(CANVAS_FLOW_CHARTS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DASHBOARD_SCHEMA_VERSION,
    carries: ofKind("dashboard"),
    requirement: `Dashboard blocks require artifact schema version ${String(CANVAS_DASHBOARD_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesDocumentFields),
    requirement: `A design document size or theme requires artifact schema version ${String(CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_ASSET_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesAssets),
    requirement: `Design assets require artifact schema version ${String(CANVAS_DESIGN_ASSET_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_RUNNING_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignRunsScript),
    requirement: `A design that runs script requires artifact schema version ${String(CANVAS_DESIGN_RUNNING_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(isCanvasLayoutGroup),
    requirement: `Tabs and columns require artifact schema version ${String(CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DIAGRAM_STYLES_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some(
        (block) => canvasDiagramUsesStyles(block) || canvasPlanUsesGantt(block),
      ),
    requirement: `Diagram edge styles and tones, group tones, and the plan's Gantt view require artifact schema version ${String(CANVAS_DIAGRAM_STYLES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some(
        (block) => canvasDesignUsesDesignFields(block) || canvasDiagramUsesRichFields(block),
      ),
    requirement: `Frame notes, brand tokens, captured-page assets, and diagram icons, details, and nested groups require artifact schema version ${String(CANVAS_DESIGN_FIELDS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_CHART_CALLOUTS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasChartUsesCallouts),
    requirement: `A chart title, subtitle, point note, or point emphasis requires artifact schema version ${String(CANVAS_CHART_CALLOUTS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_FLOW_SCHEMA_VERSION,
    carries: ofKind("flow"),
    requirement: `Flow blocks require artifact schema version ${String(CANVAS_FLOW_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_MOCKUP_LIBRARY_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasMockupUsesLibrary),
    requirement: `The mockup library requires artifact schema version ${String(CANVAS_MOCKUP_LIBRARY_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DECK_SCHEMA_VERSION,
    carries: ofKind("deck"),
    requirement: `A deck block requires artifact schema version ${String(CANVAS_DECK_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_FLOW_ANNOTATIONS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasFlowUsesAnnotations),
    requirement: `Flow callouts require artifact schema version ${String(CANVAS_FLOW_ANNOTATIONS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_CHOICE_SCHEMA_VERSION,
    carries: ofKind("choice"),
    requirement: `A choice block requires artifact schema version ${String(CANVAS_CHOICE_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DECISION_FORM_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasChoiceUsesDecisionForm),
    requirement: `A choice block's sections and per-question notes require artifact schema version ${String(CANVAS_DECISION_FORM_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION,
    carries: (definition) => definition.designSystem !== undefined,
    requirement: `An artifact design system requires artifact schema version ${String(CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some(
        (block) => block.kind === "image" && block.generatedImageId !== undefined,
      ),
    requirement: `An image block that draws a generated image requires artifact schema version ${String(CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_ARTIFACTS_WORKSPACE_SCHEMA_VERSION,
    carries: (definition) =>
      (Array.isArray(definition.directions) && definition.directions.length > 0) ||
      definition.blocks.some(canvasBlockUsesArtifactsWorkspaceFields),
    requirement: `Video blocks, spreadsheets, spreadsheet-bound charts, editable mockup layout/style/breakpoint fields, stateful flow scenarios, and named directions require artifact schema version ${String(CANVAS_ARTIFACTS_WORKSPACE_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_STUDIO_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesStudioFields),
    requirement: `Design Studio custom frame sizes and declarative design fonts require artifact schema version ${String(CANVAS_DESIGN_STUDIO_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_REVIEW_READINGS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasBlockUsesReviewReadings),
    requirement: `A chart's orientation, scale, unit, reference lines, value labels, or grouped-bar callouts, a metric's target, and an image block's kept copy, Browser capture, title, or badge require artifact schema version ${String(CANVAS_REVIEW_READINGS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_MAP_SCHEMA_VERSION,
    carries: ofKind("map"),
    requirement: `Map blocks require artifact schema version ${String(CANVAS_MAP_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_LOOKS_SCHEMA_VERSION,
    carries: canvasUsesLookFields,
    requirement: `A brand that names its color-scheme or a bundled face, or a design system that declares faces, requires artifact schema version ${String(CANVAS_LOOKS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some((block) => block.kind === "choice" && block.candidates !== undefined),
    requirement: `A choice block's candidates require artifact schema version ${String(CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DECK_KIT_SCHEMA_VERSION,
    carries: (definition) =>
      definition.blocks.some((block) => canvasBlockUsesDeckKit(block, definition.blocks)),
    requirement: `The deck kit requires artifact schema version ${String(CANVAS_DECK_KIT_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_RUNNING_KIT_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesRunningKit),
    requirement: `Running brands and kit libraries require artifact schema version ${String(CANVAS_RUNNING_KIT_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesComponents),
    requirement: `Design components require artifact schema version ${String(CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesReactPrototype),
    requirement: `React in the kit and scripts written as JSX require artifact schema version ${String(CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_WHITEBOARD_SCHEMA_VERSION,
    carries: ofKind("whiteboard"),
    requirement: `Whiteboard blocks require artifact schema version ${String(CANVAS_WHITEBOARD_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_MOTION_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesMotion),
    requirement: `A design's motion requires artifact schema version ${String(CANVAS_DESIGN_MOTION_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_DESIGN_DATA_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignReadsData),
    requirement: `A design that reads the artifact's tables and sheets requires artifact schema version ${String(CANVAS_DESIGN_DATA_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasChartUsesChangeTypes),
    requirement: `Waterfall, bullet, and slope charts require artifact schema version ${String(CANVAS_CHANGE_CHARTS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_CHART_STORY_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasChartTellsStory),
    requirement: `A chart's data story requires artifact schema version ${String(CANVAS_CHART_STORY_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasSpreadsheetUsesSummaries),
    requirement: `Named ranges and sheet summaries require artifact schema version ${String(CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasWhiteboardPlacesImages),
    requirement: `A picture on a whiteboard requires artifact schema version ${String(CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
    carries: canvasDeckShowsRunningDesign,
    requirement: `A deck slide that shows a design that runs script requires artifact schema version ${String(CANVAS_RUNNING_SLIDES_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_REVEAL_KIT_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasDesignUsesRevealKit),
    requirement: `reveal.js in the kit requires artifact schema version ${String(CANVAS_REVEAL_KIT_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasFlowUsesTransitions),
    requirement: `A flow transition's motion requires artifact schema version ${String(CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasSpreadsheetUsesCellFormats),
    requirement: `A format on a range of cells requires artifact schema version ${String(CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_SHEET_READINGS_SCHEMA_VERSION,
    carries: (definition) => definition.blocks.some(canvasBlockReadsSheet),
    requirement: `A metric or table that reads a sheet requires artifact schema version ${String(CANVAS_SHEET_READINGS_SCHEMA_VERSION)}.`,
  },
  {
    since: CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION,
    carries: (definition) => definition.agentEdits !== undefined,
    requirement: `Having the agent suggest its changes requires artifact schema version ${String(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION)}.`,
  },
];

/** Whether a design names reveal.js from the kit, which schema version 53 introduced. */
export function canvasDesignUsesRevealKit(block: Record<string, unknown>): boolean {
  return (
    block.kind === "design" && Array.isArray(block.libraries) && block.libraries.includes("reveal")
  );
}

/**
 * Whether a deck shows a design that runs script on one of its slides, which
 * schema version 52 introduced. Read from loose shapes, as every gate is.
 */
export function canvasDeckShowsRunningDesign(definition: CanvasVersionGateInput): boolean {
  const running = new Set(
    definition.blocks
      .filter((block) => block.kind === "design" && block.runsScript === true)
      .map((block) => String(block.blockId)),
  );
  if (running.size === 0) return false;
  return definition.blocks.some(
    (block) =>
      block.kind === "deck" &&
      Array.isArray(block.slides) &&
      block.slides.some(
        (slide: unknown) =>
          typeof slide === "object" &&
          slide !== null &&
          running.has(String((slide as Record<string, unknown>).blockId)),
      ),
  );
}

/** Whether a design says it is an animation, which schema version 46 introduced. */
export function canvasDesignUsesMotion(block: Record<string, unknown>): boolean {
  return block.kind === "design" && block.motion !== undefined;
}

/** Whether a design reads the Canvas's tables or sheets, which schema version 47 introduced. */
export function canvasDesignReadsData(block: Record<string, unknown>): boolean {
  return block.kind === "design" && block.data !== undefined;
}

/** Whether a design defines components, which schema version 43 introduced. */
export function canvasDesignUsesComponents(block: Record<string, unknown>): boolean {
  return block.kind === "design" && block.components !== undefined;
}

/**
 * Whether a design uses what schema version 44 introduced: React from the kit,
 * or a script written as JSX.
 */
export function canvasDesignUsesReactPrototype(block: Record<string, unknown>): boolean {
  if (block.kind !== "design") return false;
  if (Array.isArray(block.libraries) && block.libraries.includes("react")) return true;
  if (!Array.isArray(block.frames)) return false;
  return block.frames.some(
    (frame: unknown) =>
      typeof frame === "object" &&
      frame !== null &&
      "html" in frame &&
      typeof frame.html === "string" &&
      canvasDesignMarkupHasJsx(frame.html),
  );
}

/** Whether a design uses what schema version 38 introduced: a brand while it runs script, or kit libraries. */
export function canvasDesignUsesRunningKit(block: Record<string, unknown>): boolean {
  if (block.kind !== "design") return false;
  if (block.libraries !== undefined) return true;
  return block.runsScript === true && block.brand !== undefined;
}

/** Whether a document's design system or any design's brand uses the look fields of schema version 35. */
export function canvasUsesLookFields(definition: CanvasVersionGateInput): boolean {
  const system = definition.designSystem;
  if (
    typeof system === "object" &&
    system !== null &&
    (canvasBrandUsesLookFields((system as Record<string, unknown>).brand) ||
      (Array.isArray((system as Record<string, unknown>).fonts) &&
        ((system as Record<string, unknown>).fonts as ReadonlyArray<unknown>).length > 0))
  ) {
    return true;
  }
  return definition.blocks.some(
    (block) => block.kind === "design" && canvasBrandUsesLookFields(block.brand),
  );
}

/** Whether a design block uses custom frame sizes or declarative fonts introduced at schema version 32. */
export function canvasDesignUsesStudioFields(block: Record<string, unknown>): boolean {
  if (block.kind !== "design") return false;
  if (Array.isArray(block.fonts) && block.fonts.length > 0) return true;
  const frames = Array.isArray(block.frames) ? block.frames : [];
  return frames.some(
    (frame) =>
      typeof frame === "object" &&
      frame !== null &&
      (frame as Record<string, unknown>).customSize !== undefined,
  );
}

/** Whether a block uses any kind or field introduced at Canvas schema version 31. */
export function canvasBlockUsesArtifactsWorkspaceFields(block: Record<string, unknown>): boolean {
  if (block.kind === "video" || block.kind === "spreadsheet") return true;
  if (block.kind === "chart" && block.sourceSheet !== undefined) return true;
  if (block.kind === "mockup") {
    const nodes = Array.isArray(block.nodes) ? block.nodes : [];
    if (
      nodes.some((node) => {
        if (typeof node !== "object" || node === null) return false;
        const candidate = node as Record<string, unknown>;
        return (
          candidate.layout !== undefined ||
          candidate.style !== undefined ||
          candidate.breakpoints !== undefined ||
          candidate.state !== undefined ||
          candidate.overrides !== undefined ||
          candidate.validation !== undefined
        );
      })
    ) {
      return true;
    }
    const defs = Array.isArray(block.definitions) ? block.definitions : [];
    if (
      defs.some((def) => {
        if (typeof def !== "object" || def === null) return false;
        const candidate = def as Record<string, unknown>;
        return candidate.variants !== undefined || candidate.slots !== undefined;
      })
    ) {
      return true;
    }
  }
  if (block.kind === "flow") {
    if (Array.isArray(block.scenarios) && block.scenarios.length > 0) return true;
    const screens = Array.isArray(block.screens) ? block.screens : [];
    if (
      screens.some(
        (screen) =>
          typeof screen === "object" &&
          screen !== null &&
          (screen as Record<string, unknown>).presentation !== undefined,
      )
    ) {
      return true;
    }
    const edges = Array.isArray(block.edges) ? block.edges : [];
    if (
      edges.some((edge) => {
        if (typeof edge !== "object" || edge === null) return false;
        const candidate = edge as Record<string, unknown>;
        return (
          candidate.action !== undefined ||
          candidate.validateScreen !== undefined ||
          candidate.asyncOutcome !== undefined
        );
      })
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a document carries nothing a later floor introduced than it
 * declares. The decode filter below and the domain's declared-version check
 * both ask this one question, so a new gate is one row in the table.
 */
export function canvasCarriesNoLaterFloor(definition: CanvasVersionGateInput): boolean {
  return CANVAS_VERSION_GATES.every(
    (gate) => definition.schemaVersion >= gate.since || !gate.carries(definition),
  );
}

/** The floor a document failed, as the author reads it; the first failing floor wins. */
export function canvasLaterFloorMessage(actual: unknown): string {
  if (typeof actual === "object" && actual !== null) {
    const candidate = actual as CanvasVersionGateInput;
    if (typeof candidate.schemaVersion === "number" && Array.isArray(candidate.blocks)) {
      const failed = CANVAS_VERSION_GATES.find(
        (gate) => candidate.schemaVersion < gate.since && gate.carries(candidate),
      );
      if (failed !== undefined) return failed.requirement;
    }
  }
  return "A block or field in this artifact requires a newer artifact schema version than the document declares.";
}

/**
 * The floors the definition schema holds, as data: the version each starts at
 * and what it requires, in the order the schema checks them. The member
 * listing of the artifact format reference carries them for a reader that
 * cannot import this module.
 */
export const CANVAS_VERSION_FLOORS: ReadonlyArray<{
  readonly since: number;
  readonly requirement: string;
}> = CANVAS_VERSION_GATES.map(({ since, requirement }) => ({ since, requirement }));

/**
 * The design system a Canvas follows: its name, where it came from (a
 * `DESIGN.md` path, as the person reads it), and its tokens. Typed blocks draw
 * their colours from the tokens; a design keeps its own brand. The Canvas
 * carries its own copy, so a later edit to the file changes the Canvas only
 * when someone applies the design system again.
 */
export const CanvasDesignSystem = Schema.Struct({
  name: boundedNonEmptyText(128),
  source: Schema.optional(boundedNonEmptyText(1024)),
  brand: CanvasDesignBrand,
  /**
   * The faces a look's `font-*` tokens may name beyond the bundled ones: a
   * Google font the host has cached, or a Project `.woff2` file, declared as
   * a design declares its own. From Canvas schema version 35.
   */
  fonts: Schema.optional(
    Schema.Array(CanvasDesignFont).check(Schema.isMaxLength(CANVAS_MAX_DESIGN_FONTS)),
  ),
});
export type CanvasDesignSystem = typeof CanvasDesignSystem.Type;

export const CANVAS_MAX_DOCUMENT_SUBTITLE_LENGTH = 240;
export const CANVAS_MAX_DOCUMENT_BYLINE_LENGTH = 160;
export const CANVAS_MAX_DOCUMENT_STATUS_LENGTH = 32;
export const CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH = 120;

/** A badge in the document header: a word or two and a theme tone, never a colour. */
export const CanvasDocumentStatus = Schema.Struct({
  label: boundedNonEmptyText(CANVAS_MAX_DOCUMENT_STATUS_LENGTH),
  tone: CanvasStatusTone,
});
export type CanvasDocumentStatus = typeof CanvasDocumentStatus.Type;

export const CanvasPageSize = Schema.Literals(["a4", "letter"]);
export type CanvasPageSize = typeof CanvasPageSize.Type;
export const CanvasPageMargins = Schema.Literals(["narrow", "normal", "wide"]);
export type CanvasPageMargins = typeof CanvasPageMargins.Type;

/**
 * How a Canvas prints: the paper, its margins, a cover drawn from the
 * document header, and a running header and footer with page numbers. The
 * running text is plain text written into the page's own margin, never
 * markup.
 */
export const CanvasPageSetup = Schema.Struct({
  size: CanvasPageSize,
  margins: Schema.optional(CanvasPageMargins),
  cover: Schema.optional(Schema.Literal(true)),
  header: Schema.optional(boundedNonEmptyText(CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH)),
  footer: Schema.optional(boundedNonEmptyText(CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH)),
  pageNumbers: Schema.optional(Schema.Literal(true)),
});
export type CanvasPageSetup = typeof CanvasPageSetup.Type;

/**
 * What makes a Canvas read and print as a finished document: the header under
 * its title (a subtitle, a byline, a date, and a status badge), a contents
 * list built from its headings, and its page setup. From Canvas schema
 * version 39.
 */
export const CanvasDocumentSetup = Schema.Struct({
  subtitle: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DOCUMENT_SUBTITLE_LENGTH)),
  byline: Schema.optional(boundedNonEmptyText(CANVAS_MAX_DOCUMENT_BYLINE_LENGTH)),
  /**
   * A calendar date, `YYYY-MM-DD`, drawn as day, month name, and year; a
   * rolled-over value such as 2026-02-30 fails.
   */
  date: Schema.optional(CanvasCalendarDate),
  status: Schema.optional(CanvasDocumentStatus),
  /** Begin the document with a contents list of its headings. */
  contents: Schema.optional(Schema.Literal(true)),
  page: Schema.optional(CanvasPageSetup),
});
export type CanvasDocumentSetup = typeof CanvasDocumentSetup.Type;

/** The one way a person can have the agent's revisions held: as suggestions. */
export const CanvasAgentEdits = Schema.Literal("suggest");
export type CanvasAgentEdits = typeof CanvasAgentEdits.Type;

export const CanvasDefinition = Schema.Struct({
  schemaVersion: CanvasSchemaVersion,
  title: boundedNonEmptyText(256),
  provenance: CanvasProvenance,
  sourceManifest: CanvasSourceManifest,
  presentation: Schema.optional(CanvasPresentation),
  designSystem: Schema.optional(CanvasDesignSystem),
  document: Schema.optional(CanvasDocumentSetup),
  directions: Schema.optional(
    Schema.Array(CanvasDirection).check(Schema.isMaxLength(CANVAS_MAX_DIRECTIONS)),
  ),
  /**
   * How the Canvas takes its agent's revisions: `suggest` holds each one for
   * the person to accept or reject change by change; absent, the agent edits
   * directly. Only the person sets it.
   */
  agentEdits: Schema.optional(CanvasAgentEdits),
  blocks: Schema.Array(CanvasBlock)
    .check(Schema.isMaxLength(CANVAS_MAX_BLOCKS))
    .check(
      Schema.makeFilter(
        (blocks) => blocks.filter((block) => block.kind === "image").length <= CANVAS_MAX_IMAGES,
        { message: `Artifact image blocks exceed ${CANVAS_MAX_IMAGES}.` },
      ),
    )
    .check(
      Schema.makeFilter(
        (blocks) => blocks.filter((block) => block.kind === "video").length <= CANVAS_MAX_VIDEOS,
        { message: `Artifact video blocks exceed ${CANVAS_MAX_VIDEOS}.` },
      ),
    ),
})

  .check(
    // Version-gated blocks and hints: a rolled-back runtime that never
    // learned a kind or hint must see a document carrying it as a declared
    // future version, not as a document that failed to decode. Each gate
    // keeps its own floor so an earlier document stays valid. The gates are
    // data, not a pipe of filters: the chain of `Schema.filter` steps once
    // crossed Effect's inference-depth cliff (a definition's type degraded to
    // unknown in downstream typechecks), and a table cannot — a new floor is
    // a new row.
    Schema.makeFilter((definition) =>
      canvasCarriesNoLaterFloor(definition) ? true : canvasLaterFloorMessage(definition),
    ),
  );
export type CanvasDefinition = typeof CanvasDefinition.Type;

export const CanvasVersion = Schema.Struct({
  schemaVersion: CanvasSchemaVersion,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  definition: CanvasDefinition,
  createdBy: CanvasActor,
  createdAt: UtcTimestamp,
  checkpoint: Schema.optional(CanvasVersionCheckpoint),
});
export type CanvasVersion = typeof CanvasVersion.Type;

// ── Decoders ────────────────────────────────────────────────────────────────

export const decodeCanvasVersionId = Schema.decodeUnknownSync(
  CanvasVersionId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSourceId = Schema.decodeUnknownSync(CanvasSourceId, STRICT_DECODE_OPTIONS);
export const decodeCanvasBlockId = Schema.decodeUnknownSync(CanvasBlockId, STRICT_DECODE_OPTIONS);
export const decodeCanvasDesignAssetId = Schema.decodeUnknownSync(
  CanvasDesignAssetId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSchemaVersion = Schema.decodeUnknownSync(
  CanvasSchemaVersion,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasActor = Schema.decodeUnknownSync(CanvasActor, STRICT_DECODE_OPTIONS);
export const decodeCanvasProvenance = Schema.decodeUnknownSync(
  CanvasProvenance,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSourceVersion = Schema.decodeUnknownSync(
  CanvasSourceVersion,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSourceManifestEntry = Schema.decodeUnknownSync(
  CanvasSourceManifestEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSourceManifest = Schema.decodeUnknownSync(
  CanvasSourceManifest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasBlockKind = Schema.decodeUnknownSync(
  CanvasBlockKind,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasBlock = Schema.decodeUnknownSync(CanvasBlock, STRICT_DECODE_OPTIONS);
export const decodeCanvasDefinition = Schema.decodeUnknownSync(
  CanvasDefinition,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVersion = Schema.decodeUnknownSync(CanvasVersion, STRICT_DECODE_OPTIONS);
export const decodeCanvasPresentation = Schema.decodeUnknownSync(
  CanvasPresentation,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDiagramLayoutKind = Schema.decodeUnknownSync(
  CanvasDiagramLayoutKind,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPlanTaskId = Schema.decodeUnknownSync(
  CanvasPlanTaskId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPlanPhaseId = Schema.decodeUnknownSync(
  CanvasPlanPhaseId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasNodeId = Schema.decodeUnknownSync(CanvasNodeId, STRICT_DECODE_OPTIONS);
export const decodeCanvasDesignAssetMarks = Schema.decodeUnknownSync(
  CanvasDesignAssetMarks,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDesignAssetsOutcome = Schema.decodeUnknownSync(
  CanvasDesignAssetsOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVideoTicketRequest = Schema.decodeUnknownSync(
  CanvasVideoTicketRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVideoTicketOutcome = Schema.decodeUnknownSync(
  CanvasVideoTicketOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDesignRunRequest = Schema.decodeUnknownSync(
  CanvasDesignRunRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDesignRunOutcome = Schema.decodeUnknownSync(
  CanvasDesignRunOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodePublishedSnapshotRunRequest = Schema.decodeUnknownSync(
  PublishedSnapshotRunRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePublishedSnapshotRunOutcome = Schema.decodeUnknownSync(
  PublishedSnapshotRunOutcome,
  STRICT_DECODE_OPTIONS,
);

// ── Journaled lifecycle events ──────────────────────────────────────────────
//
// Canvas lifecycle is persisted as authoritative journal events. Each event
// carries the immutable CanvasVersion envelope defined by A1, so projections
// and replay never need to re-derive version identity. Event payloads contain
// only bounded Canvas data, provenance, and opaque source references — never
// secrets, credentials, or executable code.

export const CANVAS_VISUAL_TEXT_MAX_CHARS = 16_384;
export const CanvasCreated = Schema.Struct({
  canvasId: CanvasId,
  version: CanvasVersion,
  /** Host turn or Code operation that published this visual. Null means no known turn. */
  visualTurnId: Schema.optional(Schema.NullOr(GuidString)),
  /** Visible text measured by the host for Find. Never supplied by a Canvas author. */
  renderedText: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(CANVAS_VISUAL_TEXT_MAX_CHARS)),
  ),
});
export type CanvasCreated = typeof CanvasCreated.Type;

export const CanvasVersionAppended = Schema.Struct({
  canvasId: CanvasId,
  version: CanvasVersion,
  // Optional refresh receipt is carried in the same journal event as the
  // version so successful refreshes are idempotent across crash boundaries.
  refreshReceipt: Schema.optional(Schema.Unknown),
});
export type CanvasVersionAppended = typeof CanvasVersionAppended.Type;

export const CANVAS_AGGREGATE_TYPE = "canvas";
export const CANVAS_CREATED = "canvas.created@1";
export const CANVAS_VERSION_APPENDED = "canvas.version-appended@1";

export const CANVAS_EVENT_NAMES = [CANVAS_CREATED, CANVAS_VERSION_APPENDED] as const;
export type CanvasEventName = (typeof CANVAS_EVENT_NAMES)[number];

export const decodeCanvasCreated = Schema.decodeUnknownSync(CanvasCreated, STRICT_DECODE_OPTIONS);
export const decodeCanvasVersionAppended = Schema.decodeUnknownSync(
  CanvasVersionAppended,
  STRICT_DECODE_OPTIONS,
);

// ── Version Project image digests ───────────────────────────────────────────
//
// Recorded in a separate per-Canvas aggregate so older versions never present
// a replaced Project file as the original without copying image bytes into the
// journal or changing the strict CanvasVersion shape.

const CanvasVersionImageSha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const CanvasVersionImageDigest = Schema.Union([
  Schema.Struct({
    blockId: CanvasBlockId,
    assetId: CanvasDesignAssetId,
    status: Schema.Literal("recorded"),
    sha256: CanvasVersionImageSha256,
  }),
  Schema.Struct({
    blockId: CanvasBlockId,
    assetId: CanvasDesignAssetId,
    status: Schema.Literal("unavailable"),
  }),
]);
export type CanvasVersionImageDigest = typeof CanvasVersionImageDigest.Type;

export const CanvasVersionImagesRecorded = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  images: Schema.Array(CanvasVersionImageDigest).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_BLOCKS * CANVAS_MAX_DESIGN_ASSETS),
  ),
});
export type CanvasVersionImagesRecorded = typeof CanvasVersionImagesRecorded.Type;

export const CANVAS_VERSION_IMAGES_AGGREGATE_TYPE = "canvas-version-images";
export const CANVAS_VERSION_IMAGES_RECORDED = "canvas.version-images-recorded@1";

export const decodeCanvasVersionImagesRecorded = Schema.decodeUnknownSync(
  CanvasVersionImagesRecorded,
  STRICT_DECODE_OPTIONS,
);
