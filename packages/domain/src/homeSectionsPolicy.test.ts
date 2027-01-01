import { decodeCanvasBlockId, decodeCanvasId } from "@octant/contracts/canvas";
import {
  type HomeCustomCanvasBlockWidget,
  type HomeCustomReadWidget,
} from "@octant/contracts/home-widgets";
import {
  MAX_HOME_CARDS,
  type HomeBoardPlacements,
  type HomeCardCustomization,
  type HomeSections,
} from "@octant/contracts/shell";
import { describe, expect, it } from "vitest";
import {
  deleteCustomHomeWidget,
  dropHomeSection,
  dropHomeSectionAtEnd,
  hideHomeSection,
  homeLineLeavesRoomAfter,
  homeSectionLines,
  moveHomeSection,
  resetHomeSections,
  setHomeSectionWidth,
  type HomeDropPart,
  type HomeNarrowestWidth,
} from "./homeArrangementPolicy";
import {
  addHomeSection,
  findPinnedCanvasBlockWidget,
  homeSectionsOf,
  saveCustomHomeWidget,
} from "./homeSectionsPolicy";

const neverArranged: HomeCardCustomization = { order: [], visibility: [] };

const pluginWidget = "plugin:20000000-0000-4000-8000-00000000c0de:standup-notes";

/** "main: a b | side: c", so an arrangement reads in one line. */
function drawn(sections: HomeSections): string {
  const column = (name: "main" | "side") =>
    sections
      .filter((section) => section.column === name)
      .map((section) => section.id)
      .join(" ");
  return `${column("main")} | ${column("side")}`;
}

const WIDTHS = { f: "full", h: "half", q: "quarter" } as const;

/** "a:h b:q | c", as sections: the width's first letter after each main one. */
function arranged(text: string): HomeSections {
  const [main = "", side = ""] = text.split("|");
  const words = (part: string) => part.split(" ").filter((word) => word !== "");
  return [
    ...words(main).map((word) => {
      const [id = "", width] = word.split(":");
      return { id, column: "main" as const, width: WIDTHS[width as keyof typeof WIDTHS] };
    }),
    ...words(side).map((id) => ({ id, column: "side" as const })),
  ];
}

/** The lines a page draws, "a:h b:q / c:f", and the side column where it holds anything. */
function lines(sections: HomeSections, narrowest?: HomeNarrowestWidth): string {
  const main = homeSectionLines(sections, narrowest).map((line) =>
    line.map(({ id, width = "none" }) => `${id}:${width.slice(0, 1)}`).join(" "),
  );
  const side = sections.filter(({ column }) => column === "side").map(({ id }) => id);
  return [main.join(" / "), ...(side.length === 0 ? [] : [side.join(" ")])].join(" | ");
}

const readWidget: HomeCustomReadWidget = {
  id: "custom:read-1",
  kind: "read",
  title: "My queue",
  icon: "list",
  read: "recent-threads",
  sizes: ["small", "wide", "large"],
  defaultSize: "small",
};

describe("Home's sections", () => {
  it("are Octant's own order when nothing was arranged", () => {
    expect(drawn(homeSectionsOf(neverArranged))).toBe(
      "needs-you working-now finished recent-work | usage pull-requests activity",
    );
  });

  it("leave out a default widget the person switched off before Home had a board", () => {
    expect(
      drawn(
        homeSectionsOf({
          order: ["handovers", "pull-requests"],
          visibility: [
            { id: "pull-requests", visible: false },
            // The four activity cards became one widget; switching one off
            // says nothing about the others.
            { id: "activity-runs", visible: false },
            { id: "ci-failures", visible: true },
          ],
        }),
      ),
    ).toBe("needs-you working-now finished recent-work | usage activity");
  });

  it("keep the person's own order, even an empty one", () => {
    const sections: HomeSections = [
      { id: "activity", column: "main" },
      { id: "usage", column: "side" },
      { id: pluginWidget, column: "main" },
    ];
    expect(drawn(homeSectionsOf({ ...neverArranged, sections }))).toBe(
      `activity ${pluginWidget} | usage`,
    );
    expect(homeSectionsOf({ ...neverArranged, sections: [] })).toEqual([]);
  });
});

describe("a board from before sections", () => {
  it("keeps every widget it had, in its order, with the numbers and pull requests beside the work", () => {
    const board: HomeBoardPlacements = [
      { id: "usage", size: "small" },
      { id: "pull-requests", size: "wide" },
      { id: "retired-widget", size: "large" },
      { id: "needs-you", size: "wide" },
      { id: "computers", size: "large" },
      { id: pluginWidget, size: "small" },
      { id: readWidget.id, size: "small" },
      { id: "custom:plan", size: "small" },
    ];
    const customWidgets = [
      readWidget,
      {
        ...readWidget,
        id: "custom:plan",
        read: "plan-usage" as const,
        sizes: ["small" as const],
      },
    ];
    expect(drawn(homeSectionsOf({ ...neverArranged, board, customWidgets }))).toBe(
      `retired-widget needs-you finished computers ${pluginWidget} custom:read-1 | usage pull-requests custom:plan`,
    );
  });

  it("folds Today into the week's strip, where the first of the two stood", () => {
    const board: HomeBoardPlacements = [
      { id: "today", size: "wide" },
      { id: "usage", size: "small" },
      { id: "activity", size: "wide" },
    ];
    expect(drawn(homeSectionsOf({ ...neverArranged, board }))).toBe(" | activity usage");
    expect(
      drawn(homeSectionsOf({ ...neverArranged, board: [{ id: "today", size: "wide" }] })),
    ).toBe(" | activity");
  });

  it("gains Finished only where it showed the work around it", () => {
    const board = (...ids: ReadonlyArray<string>): HomeCardCustomization => ({
      ...neverArranged,
      board: ids.map((id) => ({ id, size: "wide" as const })),
    });
    expect(drawn(homeSectionsOf(board("working-now", "needs-you", "computers")))).toBe(
      "working-now needs-you finished computers | ",
    );
    expect(drawn(homeSectionsOf(board("computers")))).toBe("computers | ");
    expect(homeSectionsOf(board())).toEqual([]);
    const full = Array.from({ length: MAX_HOME_CARDS - 1 }, (_, index) => `kept-${String(index)}`);
    expect(homeSectionsOf(board("needs-you", ...full))).toHaveLength(MAX_HOME_CARDS);
  });

  it("gives way to sections once the person arranges Home", () => {
    expect(
      homeSectionsOf({
        ...neverArranged,
        board: [{ id: "computers", size: "wide" }],
        sections: [{ id: "usage", column: "side" }],
      }),
    ).toEqual([{ id: "usage", column: "side" }]);
  });
});

describe("arranging Home", () => {
  const sections: HomeSections = [
    { id: "needs-you", column: "main" },
    { id: "working-now", column: "main" },
    { id: "pull-requests", column: "main" },
    { id: "usage", column: "side" },
  ];

  it("moves a section within its column and clamps a move to the ends", () => {
    const move = (id: string, column: "main" | "side", index: number) =>
      drawn(moveHomeSection(sections, id, { column, index }));
    expect(move("pull-requests", "main", 0)).toBe("pull-requests needs-you working-now | usage");
    expect(move("needs-you", "main", 1)).toBe("working-now needs-you pull-requests | usage");
    expect(move("needs-you", "main", 99)).toBe("working-now pull-requests needs-you | usage");
    expect(moveHomeSection(sections, "usage", { column: "side", index: 0 })).toBe(sections);
    expect(moveHomeSection(sections, "not-here", { column: "main", index: 0 })).toBe(sections);
  });

  it("moves a section to a place in the other column", () => {
    expect(drawn(moveHomeSection(sections, "pull-requests", { column: "side", index: 0 }))).toBe(
      "needs-you working-now | pull-requests usage",
    );
    expect(drawn(moveHomeSection(sections, "usage", { column: "main", index: 1 }))).toBe(
      "needs-you usage working-now pull-requests | ",
    );
  });

  it("hides a section and shows another at the end of the column it belongs in", () => {
    const hidden = hideHomeSection(sections, "usage");
    expect(drawn(hidden)).toBe("needs-you working-now pull-requests | ");
    expect(hideHomeSection(hidden, "usage")).toBe(hidden);
    const shown = addHomeSection(hidden, { id: "usage", read: "plan-usage" });
    expect(shown.status === "added" && drawn(shown.sections)).toBe(
      "needs-you working-now pull-requests | usage",
    );
    expect(addHomeSection(sections, { id: "usage" })).toEqual({
      status: "refused",
      reason: "already-placed",
    });
    const full = Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
      id: `kept-${String(index)}`,
      column: "main" as const,
    }));
    expect(addHomeSection(full, { id: "usage" })).toEqual({ status: "refused", reason: "full" });
  });

  it("brings Octant's own order back on Reset and keeps the activity choices", () => {
    const activity: NonNullable<HomeCardCustomization["activity"]> = {
      sharedRange: { kind: "this-month" },
      source: "octant",
      pins: [],
    };
    const reset = resetHomeSections({
      order: [],
      visibility: [{ id: "needs-you", visible: false }],
      activity,
      board: [{ id: "usage", size: "wide" }],
      sections: [],
    });
    // Absent would keep the stored choice, so Reset writes null in both.
    expect(reset.sections).toBeNull();
    expect(reset.board).toBeNull();
    expect(reset.activity).toEqual(activity);
    // A choice made before Home had a board does not outlive Reset.
    expect(homeSectionsOf(reset)).toEqual(homeSectionsOf(neverArranged));
  });
});

describe("the widths of the main column", () => {
  it("are a full line for every Home stored before widths, and are written for every main section", () => {
    const stored: HomeSections = [
      { id: "a", column: "main" },
      { id: "b", column: "main", width: "quarter" },
      // Nothing reads a width in the side column, so none is kept there.
      { id: "c", column: "side", width: "half" },
    ];
    expect(homeSectionsOf({ ...neverArranged, sections: stored })).toEqual([
      { id: "a", column: "main", width: "full" },
      { id: "b", column: "main", width: "quarter" },
      { id: "c", column: "side" },
    ]);
    const main = homeSectionsOf(neverArranged).filter(({ column }) => column === "main");
    expect(main.every(({ width }) => width === "full")).toBe(true);
  });

  it("fill a line in order, and the first section that does not fit starts the next", () => {
    expect(lines(arranged("a:h b:q c:q d:q e:f f:h g:h | side"))).toBe(
      "a:h b:q c:q / d:q / e:f / f:h g:h | side",
    );
    expect(lines(arranged("a:q b:h c:h"))).toBe("a:q b:h / c:h");
    // Where a quarter is too narrow to read, four quarters are two lines of two.
    expect(lines(arranged("a:q b:q c:q d:q"), "half")).toBe("a:q b:q / c:q d:q");
  });

  it("change one section and leave the order alone", () => {
    const sections = arranged("a:f b:f | c");
    expect(lines(setHomeSectionWidth(sections, "b", "quarter"))).toBe("a:f / b:q | c");
    expect(setHomeSectionWidth(sections, "b", "full")).toBe(sections);
    expect(setHomeSectionWidth(sections, "c", "half")).toBe(sections);
  });

  it("stay with a section that moves, and are a quarter for one from the side column", () => {
    const sections = arranged("a:h b:f | c");
    const move = (id: string, column: "main" | "side", index: number) =>
      moveHomeSection(sections, id, { column, index });
    expect(lines(move("a", "main", 1))).toBe("b:f / a:h | c");
    expect(lines(move("c", "main", 2))).toBe("a:h / b:f / c:q");
    expect(move("a", "side", 0)).toEqual([
      { id: "b", column: "main", width: "full" },
      { id: "a", column: "side" },
      { id: "c", column: "side" },
    ]);
  });
});

describe("dropping a section on another", () => {
  /** "after: a:h b:h", where it lands and the lines then; "after a: …" where that is not by the one it is dropped on. */
  const drop = (
    from: string,
    id: string,
    onto: string,
    part: HomeDropPart,
    narrowest?: HomeNarrowestWidth,
  ) => {
    const result = dropHomeSection(arranged(from), id, { id: onto, part }, narrowest);
    if (result === undefined) return undefined;
    const { at, by } = result.mark;
    return `${at}${by === onto ? "" : ` ${by}`}: ${lines(result.sections)}`;
  };

  it.each([
    ["the middle takes its place", "a:f b:f c:f", "c", "a", "middle", "place: c:f / a:f / b:f"],
    ["the middle, from the side", "a:f | c", "c", "a", "middle", "place: c:q / a:f"],
    ["the side column has no sides", "a:f b:f | c", "a", "c", "end", "place: b:f | a c"],
    ["a full line becomes two halves", "a:f b:f c:f", "c", "a", "end", "after: a:h c:h / b:f"],
    ["the same before it", "a:f b:f c:f", "c", "a", "start", "before: c:h a:h / b:f"],
    ["from the side column too", "a:f b:f | c", "c", "b", "end", "after: a:f / b:h c:h"],
    ["a half becomes two quarters", "a:h b:h c:f", "c", "a", "end", "after: a:q c:q b:h"],
    ["a full line takes the room there is", "a:h b:f", "b", "a", "end", "after: a:h b:h"],
    ["at most half a line of it", "a:q b:f", "b", "a", "end", "after: a:q b:h"],
    ["a quarter of it", "a:h b:q c:h", "c", "b", "end", "after: a:h b:q c:q"],
    ["no wider than it was", "a:h b:f c:q", "c", "a", "end", "after: a:h c:q / b:f"],
    ["nor from the side column", "a:h | c", "c", "a", "start", "before: c:q a:h"],
    ["the room a line leaves", "a:q b:f c:h", "c", "a", "room", "after: a:q c:h / b:f"],
    ["the same for a full line", "a:h b:f", "b", "a", "room", "after: a:h b:h"],
  ] as const)("%s", (_, from, id, onto, part, result) => {
    expect(drop(from, id, onto, part)).toBe(result);
  });

  it("gives it a quarter's place where nothing can be shared, and the rest moves on", () => {
    const quarters = "a:q b:q c:q d:q x:f";
    expect(drop(quarters, "x", "b", "end")).toBe("after: a:q b:q x:q c:q / d:q");
    expect(drop(quarters, "x", "a", "start")).toBe("before: x:q a:q b:q c:q / d:q");
    // After the last one is another line, so there it takes that one's place.
    expect(drop(quarters, "x", "d", "end")).toBe("place: a:q b:q c:q x:q / d:q");
  });

  it("shares nobody's room in the room a line leaves, also where the lines close up and fill it", () => {
    // Without b, c moves up beside a, and there is no room after it any more.
    expect(drop("a:h b:h c:h", "b", "c", "room")).toBe("place: a:h c:h / b:h");
    expect(drop("a:h b:h c:h", "b", "c", "end")).toBe("after: a:h c:q b:q");
  });

  it("finds the room after the last one on a line, as the page draws it", () => {
    const roomAfter = (from: string, narrowest: HomeNarrowestWidth = "quarter") =>
      arranged(from)
        .map(({ id }) => id)
        .filter((id) => homeLineLeavesRoomAfter(arranged(from), id, narrowest));
    expect(roomAfter("a:f b:h c:q d:h e:h f:q | s")).toEqual(["c", "f"]);
    // Two quarters are drawn as two halves there, and fill the line.
    expect(roomAfter("a:q b:q c:q", "half")).toEqual(["c"]);
    expect(roomAfter("a:q b:q c:q", "full")).toEqual([]);
  });

  it("takes its place from the side it came from where it cannot stand beside, as on the middle", () => {
    const halves = "a:h b:h c:h d:h";
    for (const part of ["start", "middle", "end"] as const) {
      expect(drop(halves, "a", "c", part, "half")).toBe("place: b:h c:h / a:h d:h");
      expect(drop(halves, "b", "c", part, "half")).toBe("place: a:h c:h / b:h d:h");
      expect(drop(halves, "d", "b", part, "half")).toBe("place: a:h d:h / b:h c:h");
    }
  });

  it("only changes the places of two on one line, and does nothing where it already stands", () => {
    expect(drop("a:h b:h c:f", "b", "a", "start")).toBe("before: b:h a:h / c:f");
    expect(drop("a:h b:h c:f", "b", "a", "end")).toBeUndefined();
    expect(drop("a:h b:h c:f", "a", "a", "end")).toBeUndefined();
    expect(drop("a:f", "gone", "a", "end")).toBeUndefined();
  });

  it("stands beside it also where the line above has room that takes the first of them", () => {
    expect(drop("p:q a:f b:f", "b", "a", "end")).toBe("after: p:q a:h b:q");
    expect(drop("p:h a:f b:f", "b", "a", "end")).toBe("after: p:h a:q b:q");
  });

  it("shares the lines as the page draws them where a quarter is drawn as a half", () => {
    expect(drop("a:f b:f", "b", "a", "end", "half")).toBe("after: a:h b:h");
    expect(drop("a:q b:f", "b", "a", "end", "half")).toBe("after: a:q b:h");
    // Two halves fill the line, and a quarter would be drawn no narrower.
    expect(drop("a:h b:h c:f", "c", "a", "end", "half")).toBe("after: a:h c:h / b:h");
    expect(drop("p:h a:f b:f", "b", "a", "end", "half")).toBe("place: p:h / b:f / a:f");
  });

  it.each([
    ["right of one that took its room", "a:h b:f c:h", "c", "b", "after a: a:h c:h / b:f"],
    ["right of it, when it moved up", "a:q b:h", "a", "b", "after: b:h a:q"],
    ["left of one that follows", "a:h b:h c:f d:h", "a", "c", "before d: b:h / c:f / a:h d:h"],
    ["left of it, when it moved along", "a:q b:h c:q d:h", "d", "c", "before: a:q b:h / d:h c:q"],
    ["on the line under it", "a:f b:h c:h", "a", "c", "below: b:h c:h / a:f"],
    ["under the first of that line", "a:h b:f c:h d:h", "a", "d", "below c: b:f / c:h d:h / a:h"],
    ["on the line over it", "a:h b:h c:f", "c", "b", "above: a:h / c:f / b:h"],
  ] as const)("marks where it lands as the lines close up: %s", (_, from, id, onto, result) =>
    expect(drop(from, id, onto, "middle")).toBe(result),
  );

  it("marks by the lines there are once the side column has given up its room", () => {
    const mark = (now: HomeNarrowestWidth, then: HomeNarrowestWidth) =>
      dropHomeSection(arranged("a:q b:q | s"), "s", { id: "b", part: "middle" }, then, now)?.mark;
    expect(mark("half", "half")).toEqual({ at: "place", by: "b" });
    // Two to a line while it is held, and four once it is let go: a, s and b on one.
    expect(mark("half", "quarter")).toEqual({ at: "before", by: "b" });
  });

  it("goes to a column's end, or beside the last one there where the line has room", () => {
    const end = (from: string, id: string, column: "main" | "side") => {
      const result = dropHomeSectionAtEnd(arranged(from), id, column);
      return result && `${result.mark.at} ${result.mark.by}: ${lines(result.sections)}`;
    };
    expect(end("a:f b:f c:f", "a", "main")).toBe("end main: b:f / c:f / a:f");
    expect(end("a:h b:f c:h", "a", "main")).toBe("after c: b:f / c:h a:h");
    expect(end("a:f b:f | c", "a", "side")).toBe("end side: b:f | c a");
    expect(end("| a", "a", "main")).toBe("end main: a:q");
    expect(end("a:f b:f", "b", "main")).toBeUndefined();
  });

  it("keeps every section once, and marks where it stands, whatever is dropped where", () => {
    const small = [..."fhq"].flatMap((a) =>
      [..."fhq"].flatMap((b) =>
        [..."fhq"].flatMap((c) => [..."fhq"].map((d) => `a:${a} b:${b} c:${c} d:${d} | s`)),
      ),
    );
    const from = [
      "a:h b:q c:q d:f e:q f:h g:h | s t",
      "a:q b:q c:q d:q e:h f:f g:q | s t",
      "a:h b:h c:h d:h e:h f:h g:h | s t",
      ...small,
    ];
    const tracks = { full: 4, half: 2, quarter: 1 };
    /** Every section's place as the page draws it: its column, its line and where on that it begins. */
    const places = (of: HomeSections, narrowest: HomeNarrowestWidth) => {
      const found = new Map<string, { line: number; from: number; to: number }>();
      for (const [line, those] of homeSectionLines(of, narrowest).entries()) {
        let from = 0;
        for (const { id, width = "full" } of those) {
          const to = from + Math.max(tracks[width], tracks[narrowest]);
          found.set(id, { line, from, to });
          from = to;
        }
      }
      // The side column holds one to a line, away from the main one's.
      for (const [line, { id }] of of.filter(({ column }) => column === "side").entries())
        found.set(id, { line: 100 + line, from: 0, to: 4 });
      return found;
    };
    for (const text of from)
      for (const narrowest of ["quarter", "half", "full"] as const) {
        const sections = arranged(text);
        const ids = sections.map(({ id }) => id);
        const before = places(sections, narrowest);
        for (const id of ids)
          for (const onto of ids)
            for (const part of ["start", "middle", "end", "room"] as const) {
              const result = dropHomeSection(sections, id, { id: onto, part }, narrowest);
              if (result === undefined) continue;
              const { at, by } = result.mark;
              const after = places(result.sections, narrowest);
              const is = after.get(id);
              const said = `${id} on the ${part} of ${onto} in ${text}, a ${narrowest} at least, is ${at} ${by}`;
              if ([...after.keys()].sort().join() !== [...ids].sort().join()) expect.fail(said);
              if ([...after.values()].some(({ to }) => to > 4)) expect.fail(said);
              if (lines(result.sections) === lines(sections)) expect.fail(said);
              const other = (at === "place" ? before : after).get(by);
              if (is === undefined || other === undefined) expect.fail(said);
              const overlap = is.from < other.to && other.from < is.to;
              const stands = {
                place: by === onto && is.line === other.line && is.from === other.from,
                after: is.line === other.line && is.from === other.to,
                before: is.line === other.line && is.to === other.from,
                below: is.line === other.line + 1 && overlap,
                above: is.line === other.line - 1 && overlap,
                end: false,
              }[at];
              if (!stands) expect.fail(said);
            }
      }
  });
});

describe("personal widgets", () => {
  const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
  const blockId = decodeCanvasBlockId("metric-latency");
  const pin: HomeCustomCanvasBlockWidget = {
    id: "custom:pin-1",
    kind: "canvas-block",
    title: "P95 latency",
    canvasId,
    blockId,
    sourceLabel: "SLO review",
    icon: "gauge",
    sizes: ["small", "wide", "large"],
    defaultSize: "small",
  };

  it("are saved to Yours and shown on Home, one per pinned Canvas block", () => {
    const created = saveCustomHomeWidget(
      { ...neverArranged, sections: [{ id: "working-now", column: "main" }] },
      pin,
    );
    expect(created).toMatchObject({ placed: true, updated: false });
    expect(created.customization.sections).toEqual([
      { id: "working-now", column: "main", width: "full" },
      { id: "custom:pin-1", column: "main", width: "full" },
    ]);
    expect(
      findPinnedCanvasBlockWidget(created.customization, String(canvasId), String(blockId))?.id,
    ).toBe("custom:pin-1");

    // Pinning the same Canvas block again updates it without a second one.
    const repinned = saveCustomHomeWidget(created.customization, {
      ...pin,
      id: "custom:pin-2",
      title: "P95 latency updated",
    });
    expect(repinned).toMatchObject({ placed: true, updated: true });
    expect(repinned.customization.customWidgets).toEqual([
      { ...pin, title: "P95 latency updated" },
    ]);
    expect(repinned.customization.sections).toHaveLength(2);

    const deleted = deleteCustomHomeWidget(repinned.customization, "custom:pin-1");
    expect(deleted.customWidgets).toEqual([]);
    expect(deleted.sections).toEqual([{ id: "working-now", column: "main", width: "full" }]);
  });

  it("leave a board from before sections as sections once one is shown", () => {
    const limits: HomeCustomReadWidget = { ...readWidget, read: "plan-usage", sizes: ["small"] };
    const saved = saveCustomHomeWidget(
      { ...neverArranged, board: [{ id: "computers", size: "wide" }] },
      limits,
    );
    expect(drawn(homeSectionsOf(saved.customization))).toBe("computers | custom:read-1");
  });

  it("stay in Yours when Home is full, past the number Home holds", () => {
    const sections = Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
      id: `kept-${String(index)}`,
      column: "main" as const,
    }));
    const onFullHome = saveCustomHomeWidget({ ...neverArranged, sections }, readWidget);
    expect(onFullHome.placed).toBe(false);
    expect(onFullHome.customization.sections).toEqual(sections);
    expect(onFullHome.customization.customWidgets).toEqual([readWidget]);
  });
});
