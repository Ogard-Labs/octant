import {
  type HomeCustomCanvasBlockWidget,
  type HomeCustomWidget,
  type HomeWidgetId,
  type HomeWidgetRead,
} from "@octant/contracts/home-widgets";
import {
  MAX_HOME_CARDS,
  type HomeBoardPlacements,
  type HomeCardCustomization,
  type HomeSectionColumn,
  type HomeSectionPlacement,
  type HomeSections,
} from "@octant/contracts/shell";

/**
 * Octant's own Home in reading order: what needs the person, what works, what
 * finished, then the recent work that stands in for them, with the plan's
 * limits, the person's pull requests and the week's numbers beside it.
 */
const DEFAULT_SECTIONS: HomeSections = columnsInOrder([
  { id: "needs-you", column: "main" },
  { id: "working-now", column: "main" },
  { id: "finished", column: "main" },
  { id: "recent-work", column: "main" },
  { id: "usage", column: "side" },
  { id: "pull-requests", column: "side" },
  { id: "activity", column: "side" },
]);

/** The reads that answer with numbers or a pull request's few words; they stand beside the work. */
const SIDE_READS: ReadonlySet<HomeWidgetRead> = new Set([
  "plan-usage",
  "pull-requests",
  "turns-by-hour",
  "activity",
]);
const SIDE_WIDGETS: ReadonlySet<string> = new Set(["usage", "pull-requests", "today", "activity"]);

/** The column a widget starts in: numbers and pull requests beside the work, everything else in it. */
export function homeSectionColumn(widget: {
  readonly id: HomeWidgetId;
  readonly read?: HomeWidgetRead | undefined;
}): HomeSectionColumn {
  return SIDE_WIDGETS.has(widget.id) || (widget.read !== undefined && SIDE_READS.has(widget.read))
    ? "side"
    : "main";
}

/** The default widgets a person switched off on the start screen before Home had a board. */
function switchedOff(customization: HomeCardCustomization): ReadonlySet<string> {
  return new Set(
    customization.visibility
      .filter((preference) => !preference.visible)
      .map((preference) => preference.id),
  );
}

/**
 * A board from before Home became sections, as sections: every widget the
 * person had, in the order they had it. Today became part of the week's
 * strip, so the two are one section, where the first of them stood. Finished
 * did not exist then, so nobody chose to leave it out: a board that showed
 * what works or what waits has it straight after them.
 */
function sectionsOfBoard(
  board: HomeBoardPlacements,
  customWidgets: ReadonlyArray<HomeCustomWidget>,
): HomeSections {
  const readOf = new Map(
    customWidgets.flatMap((widget) =>
      widget.kind === "read" ? [[String(widget.id), widget.read] as const] : [],
    ),
  );
  const seen = new Set<string>();
  const sections: HomeSectionPlacement[] = [];
  for (const placement of board) {
    const id = placement.id === "today" ? "activity" : placement.id;
    if (seen.has(id)) continue;
    seen.add(id);
    sections.push({ id, column: homeSectionColumn({ id, read: readOf.get(id) }) });
  }
  const after = Math.max(
    sections.findIndex(({ id }) => id === "working-now"),
    sections.findIndex(({ id }) => id === "needs-you"),
  );
  if (after !== -1 && sections.length < MAX_HOME_CARDS) {
    sections.splice(after + 1, 0, { id: "finished", column: "main" });
  }
  return columnsInOrder(sections);
}

/**
 * The main column's sections, then the side column's, each in its own order.
 * Every main one says its width, so what is written from here always does; the
 * side column has one width, so none is kept there.
 */
export function columnsInOrder(sections: HomeSections): HomeSections {
  return [
    ...sections.flatMap(({ id, column, width = "full" }) =>
      column === "main" ? [{ id, column, width }] : [],
    ),
    ...sections.flatMap(({ id, column }) => (column === "side" ? [{ id, column }] : [])),
  ];
}

/**
 * The sections a window draws, in reading order within their columns.
 *
 * Stored sections come back as stored, including a widget this window does
 * not know or cannot fill (a retired or missing widget): it keeps
 * its place, and Customize says why it is empty. A board stored before
 * sections becomes sections, and a person who arranged neither gets Octant's
 * own order without the widgets they had switched off. `null` is what Reset
 * writes, so it is the whole default and no earlier choice survives it.
 */
export function homeSectionsOf(customization: HomeCardCustomization): HomeSections {
  const { board, sections } = customization;
  if (sections === null) return DEFAULT_SECTIONS;
  if (sections !== undefined) return columnsInOrder(sections);
  if (board === null) return DEFAULT_SECTIONS;
  if (board !== undefined) return sectionsOfBoard(board, customization.customWidgets ?? []);
  const off = switchedOff(customization);
  return off.size === 0 ? DEFAULT_SECTIONS : DEFAULT_SECTIONS.filter(({ id }) => !off.has(id));
}

export type HomeSectionAddition =
  | { readonly status: "added"; readonly sections: HomeSections }
  | { readonly status: "refused"; readonly reason: "already-placed" | "full" };

/**
 * Show a section at the end of the column it belongs in, a full line in the
 * main one. Home holds each
 * widget once and at most {@link MAX_HOME_CARDS} sections, as the settings
 * contract does.
 */
export function addHomeSection(
  sections: HomeSections,
  widget: { readonly id: HomeWidgetId; readonly read?: HomeWidgetRead | undefined },
): HomeSectionAddition {
  if (sections.some((section) => section.id === widget.id)) {
    return { status: "refused", reason: "already-placed" };
  }
  if (sections.length >= MAX_HOME_CARDS) return { status: "refused", reason: "full" };
  return {
    status: "added",
    sections: columnsInOrder([...sections, { id: widget.id, column: homeSectionColumn(widget) }]),
  };
}

/** Find an already-saved pinned Canvas block widget by Canvas and block id. */
export function findPinnedCanvasBlockWidget(
  customization: HomeCardCustomization | undefined,
  canvasId: string,
  blockId: string,
): HomeCustomCanvasBlockWidget | undefined {
  return customization?.customWidgets?.find(
    (widget): widget is HomeCustomCanvasBlockWidget =>
      widget.kind === "canvas-block" &&
      String(widget.canvasId) === String(canvasId) &&
      String(widget.blockId) === String(blockId),
  );
}

export interface SaveCustomHomeWidgetResult {
  readonly status: "saved";
  readonly widget: HomeCustomWidget;
  readonly placed: boolean;
  readonly updated: boolean;
  readonly customization: HomeCardCustomization;
}

/**
 * Save a personal widget into `homeCards.customWidgets` (deduplicating canvas
 * block widgets by `canvasId + blockId`) and show it at the end of its column
 * while Home holds fewer than {@link MAX_HOME_CARDS} sections. On a full Home
 * the widget is still saved in Yours, and the sections stay as they are.
 */
export function saveCustomHomeWidget(
  customization: HomeCardCustomization,
  widget: HomeCustomWidget,
): SaveCustomHomeWidgetResult {
  const existing = customization.customWidgets ?? [];
  const existingIndex = existing.findIndex((candidate) => {
    if (candidate.id === widget.id) return true;
    return (
      widget.kind === "canvas-block" &&
      candidate.kind === "canvas-block" &&
      String(candidate.canvasId) === String(widget.canvasId) &&
      String(candidate.blockId) === String(widget.blockId)
    );
  });
  const previous = existingIndex === -1 ? undefined : existing[existingIndex];
  const saved: HomeCustomWidget = previous === undefined ? widget : { ...widget, id: previous.id };
  const customWidgets =
    existingIndex === -1
      ? [...existing, saved]
      : existing.map((candidate, index) => (index === existingIndex ? saved : candidate));
  const sections = homeSectionsOf(customization);
  const addition = addHomeSection(sections, {
    id: saved.id,
    read: saved.kind === "read" ? saved.read : undefined,
  });
  return {
    status: "saved",
    widget: saved,
    placed: addition.status === "added" || addition.reason === "already-placed",
    updated: previous !== undefined,
    customization: {
      ...customization,
      ...(addition.status === "added" ? { sections: addition.sections } : {}),
      customWidgets,
    },
  };
}
