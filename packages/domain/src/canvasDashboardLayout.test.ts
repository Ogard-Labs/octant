import { describe, expect, it } from "vitest";
import { opsDashboardExample } from "./canvasDashboardExamples";
import {
  canvasDashboardCellSpan,
  canvasDashboardCellWidth,
  canvasReadingOrder,
  packCanvasDashboardGrid,
  whiteboardPlacedImageIds,
} from "./canvasDashboardLayout";

describe("dashboard reading order", () => {
  it("reads a dashboard's cells where it sits and skips placed blocks at their own positions", () => {
    const intro = { blockId: "intro", kind: "rich-text" };
    const outro = { blockId: "outro", kind: "rich-text" };
    const items = canvasReadingOrder([intro, ...opsDashboardExample, outro]);
    expect(items.map((item) => item.kind)).toEqual(["block", "dashboard", "block"]);
    const dashboard = items[1];
    if (dashboard?.kind !== "dashboard") throw new Error("expected a dashboard");
    expect(dashboard.cells.map((cell) => cell.block.blockId)).toEqual(
      opsDashboardExample[0].cells.map((cell) => cell.blockId),
    );
    expect(dashboard.columns).toBe(4);
  });

  it("reads a block a dashboard placed before the dashboard inside the grid, not twice", () => {
    const tile = { blockId: "a", kind: "metric" };
    const board = { blockId: "b", kind: "dashboard", title: "B", cells: [{ blockId: "a" }] };
    const items = canvasReadingOrder([tile, board]);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe("dashboard");
  });

  it("leaves a block in place when a cell names a kind a dashboard does not draw", () => {
    const heading = { blockId: "h", kind: "heading" };
    const board = { blockId: "b", kind: "dashboard", title: "B", cells: [{ blockId: "h" }] };
    const items = canvasReadingOrder([board, heading]);
    expect(items.map((item) => item.kind)).toEqual(["dashboard", "block"]);
  });
});

describe("flow reading order", () => {
  it("reads a flow's screens inside it and skips placed blocks at their own positions", () => {
    const intro = { blockId: "intro", kind: "rich-text" };
    const outro = { blockId: "outro", kind: "rich-text" };
    const search = { blockId: "search", kind: "mockup" };
    const site = { blockId: "site", kind: "design" };
    const flow = {
      blockId: "app-flow",
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "site" },
      ],
      edges: [],
    };
    const items = canvasReadingOrder([intro, flow, search, site, outro]);
    expect(items.map((item) => item.kind)).toEqual(["block", "flow", "block"]);
    const placed = items[1];
    if (placed?.kind !== "flow") throw new Error("expected a flow");
    expect(placed.screens.map((block) => block.kind)).toEqual(["mockup", "design"]);
  });

  it("keeps a screen in place when the flow names a kind a board does not draw", () => {
    const note = { blockId: "note", kind: "rich-text" };
    const flow = {
      blockId: "app-flow",
      kind: "flow",
      title: "Search flow",
      screens: [{ screenId: "s1", blockId: "note" }],
      edges: [],
    };
    const items = canvasReadingOrder([flow, note]);
    expect(items.map((item) => item.kind)).toEqual(["flow", "block"]);
    const placed = items[0];
    if (placed?.kind !== "flow") throw new Error("expected a flow");
    expect(placed.screens).toHaveLength(0);
  });
});

describe("tabs and columns reading order", () => {
  it("reads a dashboard inside a tab pane with its cells, and neither again at its own position", () => {
    const tabs = {
      blockId: "brief",
      kind: "tabs",
      panes: [
        { label: "Metrics", blockIds: ["board"] },
        { label: "Notes", blockIds: ["note"] },
      ],
    };
    const board = { blockId: "board", kind: "dashboard", title: "B", cells: [{ blockId: "a" }] };
    const tile = { blockId: "a", kind: "metric" };
    const note = { blockId: "note", kind: "rich-text" };
    const outro = { blockId: "outro", kind: "rich-text" };
    const items = canvasReadingOrder([tabs, board, tile, note, outro]);
    expect(items.map((item) => item.kind)).toEqual(["group", "block"]);
    const group = items[0];
    if (group?.kind !== "group") throw new Error("expected a group");
    const [metrics, notes] = group.sections;
    expect(metrics?.map((item) => item.kind)).toEqual(["dashboard"]);
    const placed = metrics?.[0];
    expect(
      placed?.kind === "dashboard" ? placed.cells.map((cell) => cell.block.blockId) : [],
    ).toEqual(["a"]);
    expect(notes?.map((item) => (item.kind === "block" ? item.block.blockId : ""))).toEqual([
      "note",
    ]);
  });

  it("reads each column's children in track order and skips a group named inside a group", () => {
    const row = {
      blockId: "row",
      kind: "columns",
      tracks: [{ blockIds: ["left", "inner"] }, { blockIds: ["right"] }],
    };
    const inner = { blockId: "inner", kind: "columns", tracks: [] };
    const left = { blockId: "left", kind: "rich-text" };
    const right = { blockId: "right", kind: "rich-text" };
    const items = canvasReadingOrder([row, inner, left, right]);
    const group = items[0];
    if (group?.kind !== "group") throw new Error("expected a group");
    expect(
      group.sections.map((section) =>
        section.map((item) => (item.kind === "block" ? item.block.blockId : "")),
      ),
    ).toEqual([["left"], ["right"]]);
  });
});

describe("dashboard cell spans", () => {
  it("gives a tile one column and a chart or table two unless the author says otherwise", () => {
    expect(canvasDashboardCellSpan("metric", undefined, 4)).toBe(1);
    expect(canvasDashboardCellSpan("chart", undefined, 4)).toBe(2);
    expect(canvasDashboardCellSpan("table", undefined, 1)).toBe(1);
    expect(canvasDashboardCellSpan("metric", 3, 4)).toBe(3);
  });

  it("packs cells into rows in order, wrapping a cell that does not fit", () => {
    const packed = packCanvasDashboardGrid(
      [
        { block: "a", span: 1 },
        { block: "b", span: 2 },
        { block: "c", span: 2 },
        { block: "d", span: 3 },
      ],
      3,
    );
    expect(packed.map(({ block, row, column }) => [block, row, column])).toEqual([
      ["a", 0, 0],
      ["b", 0, 1],
      ["c", 1, 0],
      ["d", 2, 0],
    ]);
  });
});

describe("dashboard cell widths", () => {
  it("draws a cell across the whole grid at dock width and at its span on a wide one", () => {
    const at = (gridWidth: number, span: number) =>
      canvasDashboardCellWidth({ gridWidth, columns: 4, span, kind: "chart" });
    expect(at(400, 1)).toBe(374);
    expect(at(700, 1)).toBe((700 - 12) / 2 - 26);
    expect(at(1000, 1)).toBe((1000 - 36) / 4 - 26);
    expect(at(1000, 4)).toBe(1000 - 26);
    expect(canvasDashboardCellWidth({ gridWidth: 400, columns: 4, span: 1, kind: "metric" })).toBe(
      400,
    );
  });
});

describe("whiteboard reading order", () => {
  const board = (imageBlockId: string) => ({
    blockId: "board",
    kind: "whiteboard",
    items: [{ itemId: "picture", type: "image", imageBlockId }],
  });

  it("reads an image a board places in the board, not again where it sits", () => {
    const sketch = { blockId: "sketch", kind: "image" };
    const row = { blockId: "row", kind: "columns", tracks: [{ blockIds: ["sketch"] }] };
    expect(whiteboardPlacedImageIds([board("sketch"), sketch])).toEqual(new Set(["sketch"]));
    expect(canvasReadingOrder([sketch, board("sketch")]).map((item) => item.kind)).toEqual([
      "block",
    ]);
    // A group never draws a picture its board already draws.
    const items = canvasReadingOrder([board("sketch"), row, sketch]);
    const group = items[1];
    if (group?.kind !== "group") throw new Error("expected a group");
    expect(group.sections).toEqual([[]]);
  });

  it("leaves a block in place when a picture names one that is not an image", () => {
    const note = { blockId: "note", kind: "rich-text" };
    expect(whiteboardPlacedImageIds([board("note"), note]).size).toBe(0);
    expect(canvasReadingOrder([board("note"), note]).map((item) => item.kind)).toEqual([
      "block",
      "block",
    ]);
  });
});
