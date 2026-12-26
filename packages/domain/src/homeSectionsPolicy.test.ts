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
  hideHomeSection,
  moveHomeSection,
  resetHomeSections,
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
      { id: "working-now", column: "main" },
      { id: "custom:pin-1", column: "main" },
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
    expect(deleted.sections).toEqual([{ id: "working-now", column: "main" }]);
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
