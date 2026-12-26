import type {
  HomeWidgetGlyph,
  HomeWidgetId,
  HomeWidgetRead,
  HomeWidgetSize,
  HomeWidgetView,
} from "@octant/contracts/home-widgets";

export interface HomeWidget {
  readonly id: HomeWidgetId;
  readonly displayName: string;
  readonly declaration: {
    readonly glyph: HomeWidgetGlyph;
    readonly sizes: ReadonlyArray<HomeWidgetSize>;
    readonly defaultSize: HomeWidgetSize;
    readonly read: HomeWidgetRead;
    readonly view: HomeWidgetView;
  };
}

/** Home's built-in widgets, in page order followed by the rest of the gallery. */
const OCTANT_HOME_WIDGETS: ReadonlyArray<HomeWidget> = [
  widget("needs-you", "Needs you", "request", ["wide", "large"], "waiting-requests"),
  widget("working-now", "Working", "running", ["small", "wide", "large"], "working-threads"),
  widget("finished", "Finished since you looked", "list", ["wide", "large"], "finished-threads"),
  widget("recent-work", "Recent work", "history", ["small", "wide", "large"], "recent-threads"),
  widget("pull-requests", "Pull requests", "pull-request", ["wide", "large"], "pull-requests"),
  widget("usage", "Plan limits", "gauge", ["small", "wide"], "plan-usage", {
    piece: "figures",
    figures: ["plan-windows"],
  }),
  // Today's turns stand in this strip too (Home reads both); a widget that
  // draws them alone is a personal one.
  widget("activity", "Today and this week", "chart", ["wide", "large"], "activity", {
    piece: "figures",
    figures: ["prs-merged", "issues-closed", "releases-published", "runs"],
  }),
  widget("new-issues", "New issues", "issue", ["small", "wide", "large"], "new-issues"),
  // The card's id before Home's widgets, kept so a stored choice still names it.
  widget(
    "running-services",
    "Local servers",
    "server",
    ["small", "wide", "large"],
    "local-servers",
  ),
  widget("computers", "Computers", "computer", ["wide", "large"], "computers"),
  widget("automations", "Automations", "automation", ["small", "wide", "large"], "automations"),
  widget("handovers", "Handovers", "handover", ["small", "wide", "large"], "handovers"),
  widget("open-issues", "Open issues", "issue", ["small", "wide", "large"], "open-issues"),
  widget("ci-failures", "CI failures", "check-failed", ["wide", "large"], "failing-checks"),
  widget(
    "your-repositories",
    "Your repositories",
    "repository",
    ["wide", "large"],
    "your-repositories",
  ),
  widget(
    "branches-to-push",
    "Branches with work to push",
    "branch",
    ["wide", "large"],
    "branches-to-push",
  ),
  widget(
    "routines-due-today",
    "Automations due today",
    "automation",
    ["small", "wide", "large"],
    "routines-due-today",
  ),
  widget("pinned-threads", "Pinned threads", "pin", ["small", "wide", "large"], "pinned-threads"),
];

function widget(
  id: HomeWidgetId,
  displayName: string,
  glyph: HomeWidgetGlyph,
  sizes: readonly [HomeWidgetSize, ...HomeWidgetSize[]],
  read: HomeWidgetRead,
  view: HomeWidgetView = { piece: "list" },
): HomeWidget {
  return {
    id,
    displayName,
    declaration: { glyph, sizes, defaultSize: sizes[0], read, view },
  };
}

export function octantHomeWidgets(): ReadonlyArray<HomeWidget> {
  return OCTANT_HOME_WIDGETS;
}
