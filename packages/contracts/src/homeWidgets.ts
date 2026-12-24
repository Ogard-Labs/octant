import { Schema } from "effect";
import { CanvasBlockId, CanvasId } from "./canvasIdentity";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * The size a widget had on the Home board before Home became sections. A
 * section takes the height of what it holds, so Home reads no size; a stored
 * board, a saved personal widget and a plugin's declaration still carry one,
 * and a client built before sections still draws it.
 *
 * The three sizes are fixed for this wire version. A client refuses a known
 * settings field whose value is out of range, and with it the whole settings
 * answer, so a fourth size written here would leave every client built before
 * it without its settings.
 */
export const HomeWidgetSize = Schema.Literals(["small", "wide", "large"]);
export type HomeWidgetSize = typeof HomeWidgetSize.Type;

/**
 * A Home widget. An open vocabulary on purpose, like a start-screen card's
 * id: Octant's widgets have bare ids (`needs-you`), a plugin's name its
 * package and component (`plugin:<packageId>:<componentId>`), a person's own
 * widgets use `custom:<id>`, and the renderer decides which exist. A client
 * ignores a settings field it does not know but refuses a known one whose
 * value is out of range, so a pattern closed now and widened later for a new
 * form of id would make every client built before then refuse the whole
 * settings answer.
 *
 * What the pattern does bound is fixed for this wire version: at most three
 * `:`-separated segments and 128 characters. Widening either needs a new
 * field, not a looser pattern here.
 */
export const HomeWidgetId = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-z][a-z0-9-]*(?::[0-9A-Za-z-]+){0,2}$/),
);
export type HomeWidgetId = typeof HomeWidgetId.Type;

export const PERSONAL_HOME_WIDGET_PREFIX = "custom:" as const;

/** Whether a widget placement id names one of the person's own saved widgets. */
export function isPersonalHomeWidgetId(id: string): boolean {
  return id.startsWith(PERSONAL_HOME_WIDGET_PREFIX);
}

/**
 * Identifier for a personal widget saved in `homeCards.customWidgets`. Always
 * carries the `custom:` prefix so it fits {@link HomeWidgetId} and never
 * collides with Octant's bare widget ids or `plugin:<packageId>:<componentId>`.
 */
export const HomeCustomWidgetId = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^custom:[0-9A-Za-z-]+$/),
);
export type HomeCustomWidgetId = typeof HomeCustomWidgetId.Type;

export const HOME_WIDGET_GLYPHS = [
  "request",
  "running",
  "gauge",
  "pull-request",
  "clock",
  "history",
  "issue",
  "chart",
  "server",
  "computer",
  "automation",
  "handover",
  "check-failed",
  "list",
  "repository",
  "branch",
  "pin",
] as const;

/**
 * The host's icon for a widget's head. A closed list of icons the host draws,
 * so a plugin's or person's widget ships no image, as a theme ships no font.
 */
export const HomeWidgetGlyph = Schema.Literals(HOME_WIDGET_GLYPHS);
export type HomeWidgetGlyph = typeof HomeWidgetGlyph.Type;
export const HomeWidgetIcon = HomeWidgetGlyph;
export type HomeWidgetIcon = HomeWidgetGlyph;

export const HOME_WIDGET_GLYPH_LABELS: { readonly [Glyph in HomeWidgetGlyph]: string } = {
  request: "Alerts",
  running: "Activity",
  gauge: "Gauge",
  "pull-request": "Pull request",
  clock: "Clock",
  history: "History",
  issue: "Issue",
  chart: "Chart",
  server: "Local server",
  computer: "Computer",
  automation: "Automation",
  handover: "Handover",
  "check-failed": "Failing check",
  list: "List",
  repository: "Repository",
  branch: "Branch",
  pin: "Pin",
};

export const HOME_WIDGET_READS = [
  "waiting-requests",
  "working-threads",
  "plan-usage",
  "pull-requests",
  "turns-by-hour",
  "recent-threads",
  "open-issues",
  "new-issues",
  "activity",
  "local-servers",
  "computers",
  "automations",
  "handovers",
  "failing-checks",
  "your-repositories",
  "branches-to-push",
  "routines-due-today",
  "pinned-threads",
  "finished-threads",
] as const;

/**
 * What a widget shows, chosen from reads Octant already makes, each with its
 * own source and cadence. Octant owns the list: a widget names one read and
 * never fetches, so a new widget adds no request, event or polling, and a
 * read's availability (GitHub off, no desktop app) is decided by the read,
 * whichever widget declares it.
 */
export const HomeWidgetRead = Schema.Literals(HOME_WIDGET_READS);
export type HomeWidgetRead = typeof HomeWidgetRead.Type;

export interface HomeWidgetReadDescription {
  readonly label: string;
  readonly summary: string;
}

/**
 * Plain-word descriptions of every closed Home read, shared between the
 * "Make a widget" picker and the plugin trust review prompt so both describe
 * the same read in the same words.
 */
export const HOME_WIDGET_READ_DESCRIPTIONS: {
  readonly [Read in HomeWidgetRead]: HomeWidgetReadDescription;
} = {
  "waiting-requests": {
    label: "Needs you",
    summary: "Approvals, questions, and decisions waiting on you",
  },
  "working-threads": {
    label: "Working",
    summary: "Threads and agents currently running",
  },
  "plan-usage": {
    label: "Usage",
    summary: "Your provider plan usage limits",
  },
  "pull-requests": {
    label: "Your pull requests",
    summary: "Open pull requests from you or waiting on your review",
  },
  "turns-by-hour": {
    label: "Today",
    summary: "Turns by hour today",
  },
  "recent-threads": {
    label: "Recent work",
    summary: "Threads to pick back up",
  },
  "open-issues": {
    label: "Open issues",
    summary: "Unassigned open issues from GitHub and Linear",
  },
  "new-issues": {
    label: "New issues",
    summary: "Newest unassigned issues from GitHub and Linear",
  },
  activity: {
    label: "This week",
    summary: "Merged pull requests, closed issues, releases, and runs",
  },
  "local-servers": {
    label: "Local servers",
    summary: "Dev servers running in your Code Projects",
  },
  computers: {
    label: "Computers",
    summary: "Connected computers and their resource usage",
  },
  automations: {
    label: "Automations",
    summary: "Scheduled automations and their last run",
  },
  handovers: {
    label: "Handovers",
    summary: "Work handed over from other computers",
  },
  "failing-checks": {
    label: "CI failures",
    summary: "Failing checks on your pull requests and branches",
  },
  "your-repositories": {
    label: "Your repositories",
    summary: "GitHub repositories not yet on this computer",
  },
  "branches-to-push": {
    label: "Branches with work to push",
    summary: "Local branches with unpushed commits",
  },
  "routines-due-today": {
    label: "Automations due today",
    summary: "Enabled automations scheduled to run today",
  },
  "pinned-threads": {
    label: "Pinned threads",
    summary: "Active threads pinned to the sidebar",
  },
  "finished-threads": {
    label: "Finished since you looked",
    summary: "Threads whose turn ended and that you have not opened since",
  },
};

/**
 * A fact a `figures` piece can show: the plan's windows as meters, highest use
 * first, or one of the activity read's four counts.
 */
export const HomeWidgetFigure = Schema.Literals([
  "plan-windows",
  "prs-merged",
  "issues-closed",
  "releases-published",
  "runs",
]);
export type HomeWidgetFigure = typeof HomeWidgetFigure.Type;

/** What a `chart` piece draws as bars over today's hours: every turn, or those that finished or failed. */
export const HomeWidgetSeries = Schema.Literals(["turns", "finished", "failed"]);
export type HomeWidgetSeries = typeof HomeWidgetSeries.Type;

/**
 * The host-drawn piece a widget's read fills: a list of that read's rows, one
 * to four figures, or one series as bars. The host draws every piece at a
 * fixed geometry; a widget picks the piece and, for figures and a chart, which
 * of the read's facts, and never supplies markup, text, an address or an action.
 */
export const HomeWidgetView = Schema.Union([
  Schema.Struct({ piece: Schema.Literal("list") }),
  Schema.Struct({
    piece: Schema.Literal("figures"),
    figures: Schema.Array(HomeWidgetFigure).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(4),
      Schema.makeFilter((figures) => new Set(figures).size === figures.length),
    ),
  }),
  Schema.Struct({ piece: Schema.Literal("chart"), series: HomeWidgetSeries }),
]);
export type HomeWidgetView = typeof HomeWidgetView.Type;
export type HomeWidgetPiece = HomeWidgetView["piece"];

/** The pieces, sizes, figures and series one read can fill. */
export interface HomeWidgetReadShape {
  readonly pieces: ReadonlyArray<HomeWidgetPiece>;
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly figures: ReadonlyArray<HomeWidgetFigure>;
  readonly series: ReadonlyArray<HomeWidgetSeries>;
}

const EVERY_SIZE: ReadonlyArray<HomeWidgetSize> = ["small", "wide", "large"];
// A Small tile is about 258px wide at four columns: no room beside a row's
// title for two answer buttons (each at least 72px), a review chip, a failing
// check's two actions or a computer's meters, nor for 24 bars, nor for the
// activity figures with their comparisons under the timeframe's name.
const WIDE_OR_LARGE: ReadonlyArray<HomeWidgetSize> = ["wide", "large"];
const list = (sizes: ReadonlyArray<HomeWidgetSize>): HomeWidgetReadShape => ({
  pieces: ["list"],
  sizes,
  figures: [],
  series: [],
});

/**
 * Which pieces, sizes, figures and series each read can fill, as data. The
 * widget declaration's filter refuses anything else, so a plugin's widget and
 * Octant's are held to one table.
 */
export const HOME_WIDGET_READ_SHAPES: { readonly [Read in HomeWidgetRead]: HomeWidgetReadShape } = {
  "waiting-requests": list(WIDE_OR_LARGE),
  "working-threads": list(EVERY_SIZE),
  "plan-usage": {
    pieces: ["figures"],
    // Small shows two meters and Wide four; a plan has no more windows than that.
    sizes: ["small", "wide"],
    figures: ["plan-windows"],
    series: [],
  },
  "pull-requests": list(WIDE_OR_LARGE),
  "turns-by-hour": {
    pieces: ["chart"],
    sizes: WIDE_OR_LARGE,
    figures: [],
    series: ["turns", "finished", "failed"],
  },
  "recent-threads": list(EVERY_SIZE),
  "open-issues": list(EVERY_SIZE),
  "new-issues": list(EVERY_SIZE),
  activity: {
    pieces: ["figures"],
    sizes: WIDE_OR_LARGE,
    figures: ["prs-merged", "issues-closed", "releases-published", "runs"],
    series: [],
  },
  "local-servers": list(EVERY_SIZE),
  computers: list(WIDE_OR_LARGE),
  automations: list(EVERY_SIZE),
  handovers: list(EVERY_SIZE),
  "failing-checks": list(WIDE_OR_LARGE),
  // A repository's owner/name and Clone control, and a branch's name, ahead
  // count and Push control, need two columns to stay legible beside each other.
  "your-repositories": list(WIDE_OR_LARGE),
  "branches-to-push": list(WIDE_OR_LARGE),
  "routines-due-today": list(EVERY_SIZE),
  "pinned-threads": list(EVERY_SIZE),
  "finished-threads": list(WIDE_OR_LARGE),
};

/**
 * Whether a widget declares only what its read can fill, at sizes it can take,
 * and starts at one of its own sizes.
 */
export function homeWidgetFitsItsRead(widget: {
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly defaultSize: HomeWidgetSize;
  readonly read: HomeWidgetRead;
  readonly view: HomeWidgetView;
}): boolean {
  const shape = HOME_WIDGET_READ_SHAPES[widget.read];
  if (!widget.sizes.includes(widget.defaultSize)) return false;
  if (!widget.sizes.every((size) => shape.sizes.includes(size))) return false;
  if (!shape.pieces.includes(widget.view.piece)) return false;
  switch (widget.view.piece) {
    case "list":
      return true;
    case "figures":
      return widget.view.figures.every((figure) => shape.figures.includes(figure));
    case "chart":
      return shape.series.includes(widget.view.series);
  }
}

/** The canonical piece and facts for a read when a personal widget omits `view`. */
export function defaultHomeWidgetViewForRead(read: HomeWidgetRead): HomeWidgetView {
  const shape = HOME_WIDGET_READ_SHAPES[read];
  const piece = shape.pieces[0];
  if (piece === "figures") {
    return { piece: "figures", figures: [...shape.figures] };
  }
  if (piece === "chart") {
    return { piece: "chart", series: shape.series[0] ?? "turns" };
  }
  return { piece: "list" };
}

const HomeWidgetSizes = Schema.Array(HomeWidgetSize).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(3),
  Schema.makeFilter((sizes) => new Set(sizes).size === sizes.length),
);

const HomeCustomWidgetTitle = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80));
const HomeCustomWidgetSourceLabel = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(120),
);

/**
 * A personal widget created via "Make a widget": chooses strictly from
 * Octant's closed reads, icons, and sizes. Carries no script, URL, or markup.
 */
export const HomeCustomReadWidget = Schema.Struct({
  id: HomeCustomWidgetId,
  kind: Schema.Literal("read"),
  title: HomeCustomWidgetTitle,
  icon: HomeWidgetIcon,
  read: HomeWidgetRead,
  sizes: HomeWidgetSizes,
  defaultSize: HomeWidgetSize,
  view: Schema.optional(HomeWidgetView),
}).check(
  Schema.makeFilter((widget) =>
    homeWidgetFitsItsRead({
      sizes: widget.sizes,
      defaultSize: widget.defaultSize,
      read: widget.read,
      view: widget.view ?? defaultHomeWidgetViewForRead(widget.read),
    }),
  ),
);
export type HomeCustomReadWidget = typeof HomeCustomReadWidget.Type;

/**
 * A personal widget pinned from a saved Canvas block via "Pin to Home": names
 * the Canvas and block by id only, read-only through the window's authorized
 * Canvas client. Never carries markup, scripts, or prototype execution state.
 */
export const HomeCustomCanvasBlockWidget = Schema.Struct({
  id: HomeCustomWidgetId,
  kind: Schema.Literal("canvas-block"),
  title: HomeCustomWidgetTitle,
  canvasId: CanvasId,
  blockId: CanvasBlockId,
  sourceLabel: Schema.optional(HomeCustomWidgetSourceLabel),
  icon: Schema.optional(HomeWidgetIcon),
  sizes: HomeWidgetSizes,
  defaultSize: HomeWidgetSize,
}).check(Schema.makeFilter((widget) => widget.sizes.includes(widget.defaultSize)));
export type HomeCustomCanvasBlockWidget = typeof HomeCustomCanvasBlockWidget.Type;

export const HomeCustomWidget = Schema.Union([HomeCustomReadWidget, HomeCustomCanvasBlockWidget]);
export type HomeCustomWidget = typeof HomeCustomWidget.Type;

/**
 * The person's saved personal widgets (gallery's "Yours" section), with unique
 * widget ids and at most one pinned widget per `(canvasId, blockId)`.
 */
export const HomeCustomWidgets = Schema.Array(HomeCustomWidget).check(
  Schema.makeFilter((widgets) => {
    const seenIds = new Set<string>();
    const seenBlocks = new Set<string>();
    for (const widget of widgets) {
      if (seenIds.has(widget.id)) return false;
      seenIds.add(widget.id);
      if (widget.kind === "canvas-block") {
        const blockKey = `${String(widget.canvasId)}:${String(widget.blockId)}`;
        if (seenBlocks.has(blockKey)) return false;
        seenBlocks.add(blockKey);
      }
    }
    return true;
  }),
);
export type HomeCustomWidgets = typeof HomeCustomWidgets.Type;

export const decodeHomeCustomWidget = Schema.decodeUnknownSync(
  HomeCustomWidget,
  STRICT_DECODE_OPTIONS,
);
export const decodeHomeCustomWidgets = Schema.decodeUnknownSync(
  HomeCustomWidgets,
  STRICT_DECODE_OPTIONS,
);
