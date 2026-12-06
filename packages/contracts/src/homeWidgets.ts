import { Schema } from "effect";

/**
 * A Home widget's size on the board: Small is one column by one row, Wide two
 * columns by one row, and Large two columns by two rows.
 *
 * The three sizes are fixed for this wire version. A client refuses a known
 * settings field whose value is out of range, and with it the whole settings
 * answer, so a fourth size written here would leave every client built before
 * it without its settings. A new size needs a new field beside `size`.
 */
export const HomeWidgetSize = Schema.Literals(["small", "wide", "large"]);
export type HomeWidgetSize = typeof HomeWidgetSize.Type;

/**
 * A Home widget. An open vocabulary on purpose, like a start-screen card's
 * id: Octant's widgets have bare ids (`needs-you`), a plugin's name its
 * package and component (`plugin:<packageId>:<componentId>`), and the renderer
 * decides which exist. A client ignores a settings field it does not know but
 * refuses a known one whose value is out of range, so a pattern closed now and
 * widened later for a new form of id would make every client built before
 * then refuse the whole settings answer.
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

/**
 * The host's icon for a widget's head. A closed list of icons the host draws,
 * so a plugin's widget ships no image, as a theme ships no font.
 */
export const HomeWidgetGlyph = Schema.Literals([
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
]);
export type HomeWidgetGlyph = typeof HomeWidgetGlyph.Type;

/**
 * What a widget shows, chosen from reads Octant already makes, each with its
 * own source and cadence. Octant owns the list: a widget names one read and
 * never fetches, so a new widget adds no request, event or polling, and a
 * read's availability (GitHub off, no desktop app) is decided by the read,
 * whichever widget declares it.
 */
export const HomeWidgetRead = Schema.Literals([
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
]);
export type HomeWidgetRead = typeof HomeWidgetRead.Type;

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
