import { describe, expect, it } from "vitest";
import {
  MAX_HOME_CARDS,
  type HomeBoardPlacements,
  type HomeCardCustomization,
} from "@octant/contracts/shell";
import {
  addHomeWidget,
  HOME_BOARD_GAP_PX,
  HOME_BOARD_ROW_PX,
  HOME_TILE_GEOMETRY,
  HOME_TILE_HEAD_PX,
  HOME_TILE_SLOT_PX,
  homeBoardOf,
  homeTileHeightPx,
  isDefaultHomeBoard,
  moveHomeWidget,
  removeHomeWidget,
  resetHomeBoard,
  resizeHomeWidget,
  type HomeBoardWindow,
} from "./homeBoardPolicy";

const desktop: HomeBoardWindow = { continuesHandovers: true };
const browser: HomeBoardWindow = { continuesHandovers: false };

const neverArranged: HomeCardCustomization = { order: [], visibility: [] };

const pluginWidget = "plugin:20000000-0000-4000-8000-00000000c0de:standup-notes";

const ids = (board: HomeBoardPlacements): ReadonlyArray<string> =>
  board.map((placement) => placement.id);

describe("Home board", () => {
  it("lays out Octant's default board when nothing was arranged", () => {
    expect(homeBoardOf(neverArranged, desktop)).toEqual([
      { id: "needs-you", size: "wide" },
      { id: "working-now", size: "small" },
      { id: "usage", size: "small" },
      { id: "pull-requests", size: "wide" },
      { id: "today", size: "wide" },
      { id: "recent-work", size: "small" },
      { id: "new-issues", size: "small" },
      { id: "activity", size: "wide" },
      { id: "handovers", size: "small" },
    ]);
  });

  it("offers Handovers on the default board only in a window that can continue a handover", () => {
    expect(ids(homeBoardOf(neverArranged, desktop)).at(-1)).toBe("handovers");
    expect(ids(homeBoardOf(neverArranged, browser))).toEqual([
      "needs-you",
      "working-now",
      "usage",
      "pull-requests",
      "today",
      "recent-work",
      "new-issues",
      "activity",
    ]);
  });

  it("leaves out a default widget the person switched off before the board", () => {
    const customization: HomeCardCustomization = {
      order: ["handovers", "pull-requests"],
      visibility: [
        { id: "pull-requests", visible: false },
        { id: "handovers", visible: false },
        // The four activity cards became one widget; switching one off
        // before the board says nothing about the others.
        { id: "activity-runs", visible: false },
        { id: "ci-failures", visible: true },
      ],
    };
    expect(ids(homeBoardOf(customization, desktop))).toEqual([
      "needs-you",
      "working-now",
      "usage",
      "today",
      "recent-work",
      "new-issues",
      "activity",
    ]);
  });

  it("keeps a stored board as the person arranged it, even an empty one", () => {
    const board: HomeBoardPlacements = [
      { id: "activity", size: "large" },
      { id: pluginWidget, size: "small" },
      { id: "needs-you", size: "wide" },
    ];
    expect(homeBoardOf({ ...neverArranged, board }, desktop)).toEqual(board);
    expect(homeBoardOf({ ...neverArranged, board: [] }, desktop)).toEqual([]);
  });

  it("keeps an unknown widget's place", () => {
    // A widget this build does not know, a plugin's, and Handovers in a
    // browser window that cannot continue one each keep their box and their
    // size, so the board does not move when the cause clears or the window
    // differs; the tile says why it is empty.
    const board: HomeBoardPlacements = [
      { id: "needs-you", size: "wide" },
      { id: "retired-widget", size: "large" },
      { id: pluginWidget, size: "small" },
      { id: "handovers", size: "wide" },
      { id: "usage", size: "small" },
    ];
    expect(homeBoardOf({ ...neverArranged, board }, browser)).toEqual(board);
    expect(ids(moveHomeWidget(board, "usage", 0))).toEqual([
      "usage",
      "needs-you",
      "retired-widget",
      pluginWidget,
      "handovers",
    ]);
  });

  it("brings back Octant's whole default board on Reset and keeps the activity choices", () => {
    const activity: NonNullable<HomeCardCustomization["activity"]> = {
      sharedRange: { kind: "this-month" },
      source: "octant",
      pins: [],
    };
    const arranged: HomeCardCustomization = {
      order: [],
      visibility: [{ id: "needs-you", visible: false }],
      activity,
      board: [{ id: "usage", size: "wide" }],
    };
    const reset = resetHomeBoard(arranged);
    // Absent would keep the stored board (an older client writes no board),
    // so Reset writes null.
    expect(reset.board).toBeNull();
    expect(reset.activity).toEqual(activity);
    // A choice made before the board does not outlive Reset.
    expect(homeBoardOf(reset, desktop)).toEqual(homeBoardOf(neverArranged, desktop));
  });

  it("tells whether Reset would change the board", () => {
    expect(isDefaultHomeBoard(neverArranged)).toBe(true);
    expect(isDefaultHomeBoard({ ...neverArranged, board: null })).toBe(true);
    expect(
      isDefaultHomeBoard({
        order: ["computers"],
        visibility: [{ id: "computers", visible: false }],
      }),
    ).toBe(true);
    expect(isDefaultHomeBoard({ order: [], visibility: [{ id: "usage", visible: false }] })).toBe(
      false,
    );
    expect(isDefaultHomeBoard({ ...neverArranged, board: [] })).toBe(false);
  });

  it("adds a widget at its default size at the end and refuses a 33rd", () => {
    const board: HomeBoardPlacements = [{ id: "needs-you", size: "wide" }];
    expect(addHomeWidget(board, { id: "computers", defaultSize: "wide" })).toEqual({
      status: "added",
      board: [
        { id: "needs-you", size: "wide" },
        { id: "computers", size: "wide" },
      ],
    });
    expect(addHomeWidget(board, { id: "needs-you", defaultSize: "wide" })).toEqual({
      status: "refused",
      reason: "already-placed",
    });

    const full: HomeBoardPlacements = Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
      id: `plugin:package:widget-${index}`,
      size: "small" as const,
    }));
    expect(addHomeWidget(full, { id: "usage", defaultSize: "small" })).toEqual({
      status: "refused",
      reason: "full",
    });
  });

  it("moves a widget to a place and clamps a move to the ends", () => {
    const board: HomeBoardPlacements = [
      { id: "needs-you", size: "wide" },
      { id: "working-now", size: "small" },
      { id: "usage", size: "small" },
      { id: "today", size: "large" },
    ];
    expect(moveHomeWidget(board, "needs-you", 2)).toEqual([
      { id: "working-now", size: "small" },
      { id: "usage", size: "small" },
      { id: "needs-you", size: "wide" },
      { id: "today", size: "large" },
    ]);
    expect(ids(moveHomeWidget(board, "usage", -4))).toEqual([
      "usage",
      "needs-you",
      "working-now",
      "today",
    ]);
    expect(ids(moveHomeWidget(board, "working-now", 40))).toEqual([
      "needs-you",
      "usage",
      "today",
      "working-now",
    ]);
    expect(moveHomeWidget(board, "computers", 0)).toBe(board);
    expect(moveHomeWidget(board, "usage", 2)).toBe(board);
  });

  it("removes a widget or changes its size without moving any other tile", () => {
    const board: HomeBoardPlacements = [
      { id: "needs-you", size: "wide" },
      { id: "working-now", size: "small" },
      { id: "usage", size: "small" },
    ];
    expect(removeHomeWidget(board, "working-now")).toEqual([
      { id: "needs-you", size: "wide" },
      { id: "usage", size: "small" },
    ]);
    expect(resizeHomeWidget(board, "working-now", "large")).toEqual([
      { id: "needs-you", size: "wide" },
      { id: "working-now", size: "large" },
      { id: "usage", size: "small" },
    ]);
    expect(removeHomeWidget(board, "computers")).toBe(board);
    expect(resizeHomeWidget(board, "usage", "small")).toBe(board);
  });

  it("gives each size one fixed height that holds its head and its slots", () => {
    expect(homeTileHeightPx("small")).toBe(HOME_BOARD_ROW_PX);
    expect(homeTileHeightPx("wide")).toBe(HOME_BOARD_ROW_PX);
    expect(homeTileHeightPx("large")).toBe(2 * HOME_BOARD_ROW_PX + HOME_BOARD_GAP_PX);
    for (const size of ["small", "wide", "large"] as const) {
      // 4px above and below the slots.
      const body = HOME_TILE_HEAD_PX + HOME_TILE_GEOMETRY[size].slots * HOME_TILE_SLOT_PX + 8;
      expect(body).toBeLessThanOrEqual(homeTileHeightPx(size));
    }
    expect(HOME_TILE_GEOMETRY.small.slots).toBe(3);
    expect(HOME_TILE_GEOMETRY.wide.slots).toBe(3);
    expect(HOME_TILE_GEOMETRY.large.slots).toBe(7);
  });
});
