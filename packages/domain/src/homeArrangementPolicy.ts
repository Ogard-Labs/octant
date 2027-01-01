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

/** The narrowest a page draws: a quarter, or a half where a quarter would be too narrow to read. */
export type HomeNarrowestWidth = Exclude<HomeSectionWidth, "full">;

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

/** The part of a section another one is held over. */
export type HomeDropPart = "start" | "middle" | "end";

export interface HomeSectionDrop {
  readonly sections: HomeSections;
  /** Where it lands: on one side of the section it is held over, or in its place. */
  readonly lands: "before" | "after" | "place";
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
 * A page that draws quarters as halves (`narrowest`) is shared as it is drawn,
 * so what the person sees marked is what they get. Undefined when the drop
 * changes nothing.
 */
export function dropHomeSection(
  sections: HomeSections,
  id: HomeWidgetId,
  on: { readonly id: HomeWidgetId; readonly part: HomeDropPart },
  narrowest: HomeNarrowestWidth = "quarter",
): HomeSectionDrop | undefined {
  const moved = sections.find((section) => section.id === id);
  const onto = sections.find((section) => section.id === on.id);
  if (moved === undefined || onto === undefined || id === on.id) return undefined;
  if (on.part === "middle" || onto.column === "side") {
    const { column } = onto;
    const index = sections.filter((section) => section.column === column).indexOf(onto);
    const next = moveHomeSection(sections, id, { column, index });
    return next === sections ? undefined : { sections: next, lands: "place" };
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

  if (shareLine(sections)) {
    const next = put(own, ontoWidth, side);
    if (next.every((section, index) => section.id === sections[index]?.id)) return undefined;
    if (shareLine(next)) return { sections: next, lands: side };
  }
  const room = lineOf(rest).reduce((left, section) => left - tracksOf(section, narrowest), LINE);
  const fits = room < TRACKS.half ? "quarter" : own === "full" ? "half" : own;
  const shares = SHARED[ontoWidth].filter(
    ({ moved: width, onto: other }) => Math.min(TRACKS[width], TRACKS[other]) >= TRACKS[narrowest],
  );
  const inItsPlace = { moved: narrower(own, ontoWidth), onto: ontoWidth };
  const beside = [
    ...(room === 0 ? shares : [{ moved: fits, onto: ontoWidth } as const]),
    inItsPlace,
  ]
    .map((widths) => put(widths.moved, widths.onto, side))
    .find(shareLine);
  if (beside !== undefined) return { sections: beside, lands: side };
  // Nothing stands beside a full line that could not be shared.
  if (ontoWidth === "full") {
    return dropHomeSection(sections, id, { id: on.id, part: "middle" }, narrowest);
  }
  const fromAbove = sections.indexOf(moved) < sections.indexOf(onto);
  return {
    sections: put(inItsPlace.moved, ontoWidth, fromAbove ? "after" : "before"),
    lands: "place",
  };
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
