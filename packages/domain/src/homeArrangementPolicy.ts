import type { HomeWidgetId } from "@octant/contracts/home-widgets";
import type {
  HomeCardCustomization,
  HomeSectionColumn,
  HomeSectionPlacement,
  HomeSections,
  HomeSectionWidth,
} from "@octant/contracts/shell";
import { columnsInOrder } from "./homeSectionsPolicy";

// What only Customize does to Home. It is apart from the sections' own rules
// because those are read as the window opens, and this only on the page.

/**
 * Bring back Octant's own order. It writes `null` rather than leaving the
 * sections out, since a settings replacement without them keeps the stored
 * ones; the board is cleared with them, so a client built before sections
 * resets too. The activity choices stay: they are not the arrangement's.
 */
export function resetHomeSections(customization: HomeCardCustomization): HomeCardCustomization {
  return { ...customization, board: null, sections: null };
}

/** Take a section off Home. */
export function hideHomeSection(sections: HomeSections, id: HomeWidgetId): HomeSections {
  const next = sections.filter((section) => section.id !== id);
  return next.length === sections.length ? sections : next;
}

/**
 * A section's width once it stands in the main column. The side column is about
 * a quarter of the page, so one that comes from there keeps the size it had.
 */
function widthInMain(section: HomeSectionPlacement): HomeSectionWidth {
  return section.column === "side" ? "quarter" : (section.width ?? "full");
}

/**
 * Put a section at a place in a column, counted after it leaves its own. A
 * place before the first or after the last is the first or last.
 */
export function moveHomeSection(
  sections: HomeSections,
  id: HomeWidgetId,
  to: { readonly column: HomeSectionColumn; readonly index: number },
): HomeSections {
  const moved = sections.find((section) => section.id === id);
  if (moved === undefined) return sections;
  const rest = sections.filter((section) => section.id !== id);
  const column = rest.filter((section) => section.column === to.column);
  const index = Math.min(Math.max(to.index, 0), column.length);
  const next = columnsInOrder([
    ...rest.filter((section) => section.column !== to.column),
    ...column.slice(0, index),
    { id, column: to.column, width: widthInMain(moved) },
    ...column.slice(index),
  ]);
  const unmoved = next.every(
    (section, at) => section.id === sections[at]?.id && section.column === sections[at]?.column,
  );
  return unmoved ? sections : next;
}

/** Give a section of the main column another width. Its place in the order stays. */
export function setHomeSectionWidth(
  sections: HomeSections,
  id: HomeWidgetId,
  width: HomeSectionWidth,
): HomeSections {
  const changes = sections.some(
    (section) =>
      section.id === id && section.column === "main" && (section.width ?? "full") !== width,
  );
  return changes
    ? sections.map((section) => (section.id === id ? { ...section, width } : section))
    : sections;
}

/** The main column is one set of four tracks, and a width is how many a section takes. */
const LINE = 4;
const TRACKS: { readonly [Width in HomeSectionWidth]: number } = { full: 4, half: 2, quarter: 1 };

/** The narrowest a page draws: a quarter, or a half or a full line where one would be too narrow to read. */
export type HomeNarrowestWidth = HomeSectionWidth;

function tracksOf(section: HomeSectionPlacement, narrowest: HomeNarrowestWidth): number {
  return Math.max(TRACKS[section.width ?? "full"], TRACKS[narrowest]);
}

/**
 * The main column's sections as the lines the page draws: each line is filled
 * in order, and the first section that does not fit starts the next one.
 */
export function homeSectionLines(
  sections: HomeSections,
  narrowest: HomeNarrowestWidth = "quarter",
): ReadonlyArray<HomeSections> {
  const lines: Array<Array<HomeSectionPlacement>> = [];
  let room = 0;
  for (const section of sections) {
    if (section.column !== "main") continue;
    const tracks = tracksOf(section, narrowest);
    if (tracks > room) {
      lines.push([]);
      room = LINE;
    }
    lines.at(-1)?.push(section);
    room -= tracks;
  }
  return lines;
}

/** What a line of the main column has room for beside the sections on it, in tracks. */
function roomOn(line: HomeSections, narrowest: HomeNarrowestWidth): number {
  return line.reduce((left, section) => left - tracksOf(section, narrowest), LINE);
}

/** Whether the line a section stands last on leaves room after it, as the page draws it. */
export function homeLineLeavesRoomAfter(
  sections: HomeSections,
  id: HomeWidgetId,
  narrowest: HomeNarrowestWidth,
): boolean {
  const line = homeSectionLines(sections, narrowest).find((each) => each.at(-1)?.id === id);
  return line !== undefined && roomOn(line, narrowest) > 0;
}

/** The part of a section another one is held over, or the room its line leaves after it. */
export type HomeDropPart = "start" | "middle" | "end" | "room";

/**
 * Where a section lands once it is let go: in another one's place, by an edge
 * of one (`above` and `below` for one that gets a line to itself), or at a
 * column's end.
 */
export type HomeDropMark =
  | { readonly at: "place" | "before" | "after" | "above" | "below"; readonly by: HomeWidgetId }
  | { readonly at: "end"; readonly by: HomeSectionColumn };

export interface HomeSectionDrop {
  readonly sections: HomeSections;
  readonly mark: HomeDropMark;
}

/** Where the lines have a section: on which, as the how manieth, and how far along it. */
function drawnAt(
  lines: ReadonlyArray<HomeSections>,
  id: HomeWidgetId,
  narrowest: HomeNarrowestWidth,
): { readonly line: number; readonly nth: number; readonly along: number } {
  const line = lines.findIndex((each) => each.some((section) => section.id === id));
  const nth = lines[line]?.findIndex((section) => section.id === id) ?? -1;
  const before = lines[line]?.slice(0, nth) ?? [];
  return { line, nth, along: before.reduce((sum, each) => sum + tracksOf(each, narrowest), 0) };
}

/**
 * The edge a section stands by in the main column: of the one beside it, or for
 * one alone on its line, of one it is under or over. The one it is held over
 * comes before any other.
 */
function edgeBy(
  sections: HomeSections,
  id: HomeWidgetId,
  onto: HomeWidgetId | undefined,
  narrowest: HomeNarrowestWidth,
): HomeDropMark | undefined {
  const lines = homeSectionLines(sections, narrowest);
  const { line, nth } = drawnAt(lines, id, narrowest);
  const own = lines[line] ?? [];
  const width = own.length === 1 ? tracksOf(own[0] as HomeSectionPlacement, narrowest) : 0;
  const reached = (of: number) =>
    (lines[of] ?? []).filter((each) => drawnAt(lines, each.id, narrowest).along < width);
  const edges = (
    [
      ["after", own.slice(0, nth).slice(-1)],
      ["before", own.slice(nth + 1, nth + 2)],
      ["below", reached(line - 1)],
      ["above", reached(line + 1)],
    ] as const
  ).flatMap(([at, those]) => those.map(({ id: by }) => ({ at, by })));
  return edges.find(({ by }) => by === onto) ?? edges[0];
}

/** The widths two sections can have when they share one's room, widest first. */
const SHARED: {
  readonly [Width in HomeSectionWidth]: ReadonlyArray<{
    readonly moved: HomeSectionWidth;
    readonly onto: HomeSectionWidth;
  }>;
} = {
  full: [
    { moved: "half", onto: "half" },
    { moved: "quarter", onto: "half" },
    { moved: "quarter", onto: "quarter" },
  ],
  half: [{ moved: "quarter", onto: "quarter" }],
  quarter: [],
};

function narrower(left: HomeSectionWidth, right: HomeSectionWidth): HomeSectionWidth {
  return TRACKS[left] < TRACKS[right] ? left : right;
}

/**
 * Drop a section on another one. On the middle it takes that one's place. On a
 * side it stands beside it on the same line:
 *
 * 1. Two that share a line already only change places.
 * 2. Where the line has room, the dropped one takes it, no wider than it was
 *    unless it was a full line.
 * 3. Where it has none, the two share the other one's room: a full line becomes
 *    two halves, a half two quarters. The narrower shares of a full line are for
 *    a line above with room left, which would take the first half up to it.
 * 4. A section that cannot be shared gives up its place, at its own width, and
 *    the others close up, as on the middle.
 *
 * In the room a line leaves it stands beside the last one there, and no other gives
 * way for it: where the lines close up without it and fill that room, only the order
 * changes, as on the middle.
 *
 * The lines may close up so that a place taken is drawn elsewhere, so the mark is
 * read from the lines as they will be. `narrowest` is what the page draws then,
 * and `now` what it draws while the section is held: the side column leaves its
 * room to the main one with its last section. Undefined when the drop changes
 * nothing.
 */
export function dropHomeSection(
  sections: HomeSections,
  id: HomeWidgetId,
  on: { readonly id: HomeWidgetId; readonly part: HomeDropPart },
  narrowest: HomeNarrowestWidth = "quarter",
  now: HomeNarrowestWidth = narrowest,
): HomeSectionDrop | undefined {
  const moved = sections.find((section) => section.id === id);
  const onto = sections.find((section) => section.id === on.id);
  if (moved === undefined || onto === undefined || id === on.id) return undefined;
  const inItsPlace = (next: HomeSections): HomeSectionDrop => {
    const place = { at: "place", by: on.id } as const;
    if (onto.column === "side") return { sections: next, mark: place };
    const was = drawnAt(homeSectionLines(sections, now), on.id, now);
    const is = drawnAt(homeSectionLines(next, narrowest), id, narrowest);
    const stands = was.line === is.line && was.along === is.along;
    const mark = stands ? place : (edgeBy(next, id, on.id, narrowest) ?? place);
    return { sections: next, mark };
  };
  if (on.part === "middle" || onto.column === "side") {
    const { column } = onto;
    const index = sections.filter((section) => section.column === column).indexOf(onto);
    const next = moveHomeSection(sections, id, { column, index });
    return next === sections ? undefined : inItsPlace(next);
  }
  const rest = sections.filter((section) => section.id !== id);
  const own = widthInMain(moved);
  const ontoWidth = onto.width ?? "full";
  const side = on.part === "start" ? "before" : "after";
  const put = (width: HomeSectionWidth, other: HomeSectionWidth, at: "before" | "after") =>
    columnsInOrder(
      rest.flatMap((section): HomeSections => {
        if (section !== onto) return [section];
        const dropped = { id, column: "main", width } as const;
        const kept = { ...section, width: other };
        return at === "before" ? [dropped, kept] : [kept, dropped];
      }),
    );
  const lineOf = (of: HomeSections) =>
    homeSectionLines(of, narrowest).find((line) => line.some((section) => section.id === on.id)) ??
    [];
  const shareLine = (of: HomeSections) => lineOf(of).some((section) => section.id === id);
  const onTheMiddle = () =>
    dropHomeSection(sections, id, { id: on.id, part: "middle" }, narrowest, now);
  const mark = { at: side, by: on.id } as const;

  if (shareLine(sections)) {
    const next = put(own, ontoWidth, side);
    if (next.every((section, index) => section.id === sections[index]?.id)) return undefined;
    if (shareLine(next)) return { sections: next, mark };
  }
  const room = roomOn(lineOf(rest), narrowest);
  if (on.part === "room" && room === 0) return onTheMiddle();
  const fits = room < TRACKS.half ? "quarter" : own === "full" ? "half" : own;
  const shares = SHARED[ontoWidth].filter(
    ({ moved: width, onto: other }) => Math.min(TRACKS[width], TRACKS[other]) >= TRACKS[narrowest],
  );
  const ofItsWidth = { moved: narrower(own, ontoWidth), onto: ontoWidth };
  const beside = [
    ...(room === 0 ? shares : [{ moved: fits, onto: ontoWidth } as const]),
    ofItsWidth,
  ]
    .map((widths) => put(widths.moved, widths.onto, side))
    .find(shareLine);
  if (beside !== undefined) return { sections: beside, mark };
  // Nothing stands beside a full line that could not be shared.
  if (ontoWidth === "full") return onTheMiddle();
  const fromAbove = sections.indexOf(moved) < sections.indexOf(onto);
  return inItsPlace(put(ofItsWidth.moved, ontoWidth, fromAbove ? "after" : "before"));
}

/**
 * Drop a section at a column's end. Where the last line has room for it, that is
 * beside the last one there. Undefined when it is the last one already.
 */
export function dropHomeSectionAtEnd(
  sections: HomeSections,
  id: HomeWidgetId,
  column: HomeSectionColumn,
  narrowest: HomeNarrowestWidth = "quarter",
): HomeSectionDrop | undefined {
  const next = moveHomeSection(sections, id, { column, index: sections.length });
  if (next === sections) return undefined;
  const edge = edgeBy(next, id, undefined, narrowest);
  return { sections: next, mark: edge?.at === "after" ? edge : { at: "end", by: column } };
}

/** Remove a personal widget from Yours, and from Home where it is shown. */
export function deleteCustomHomeWidget(
  customization: HomeCardCustomization,
  id: HomeWidgetId,
): HomeCardCustomization {
  const { board, sections } = customization;
  return {
    ...customization,
    ...(board === undefined || board === null
      ? {}
      : { board: board.filter((placement) => placement.id !== id) }),
    ...(sections === undefined || sections === null
      ? {}
      : { sections: hideHomeSection(sections, id) }),
    customWidgets: (customization.customWidgets ?? []).filter((widget) => widget.id !== id),
  };
}
