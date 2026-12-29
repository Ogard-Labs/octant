import {
  CANVAS_MAX_WHITEBOARD_ITEMS,
  CANVAS_MAX_WHITEBOARD_LABEL_LENGTH,
  CANVAS_WHITEBOARD_EXTENT,
  decodeCanvasBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { onboardingWorkshopWhiteboardExample } from "./canvasWhiteboardExamples";
import {
  addWhiteboardNote,
  editWhiteboardItemText,
  layoutCanvasWhiteboard,
  moveWhiteboardItems,
  moveWhiteboardSection,
  removeWhiteboardItem,
  WHITEBOARD_MARGIN,
  WHITEBOARD_NOTE_EDGE,
  whiteboardOutline,
  whiteboardPictureReading,
  whiteboardSectionAt,
  wrapWhiteboardText,
} from "./canvasWhiteboardLayout";

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe("whiteboard layout", () => {
  const board = onboardingWorkshopWhiteboardExample();

  it("files each note in the section its centre falls in, and leaves the title loose", () => {
    const layout = layoutCanvasWhiteboard(board);
    const filed = new Map(
      layout.items.map((placed) => [String(placed.item.itemId), placed.sectionId]),
    );
    expect(filed.get("project-first")).toBe("stalls");
    expect(filed.get("finished")).toBe("ideas");
    expect(filed.get("test")).toBe("next");
    expect(filed.get("heading")).toBeUndefined();
  });

  it("keeps the worked example's notes apart and fits a margin around everything drawn", () => {
    const layout = layoutCanvasWhiteboard(board);
    const boxes = layout.items.map((placed) => placed.box);
    for (const [index, box] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
    }
    expect(layout.bounds.x).toBe(-WHITEBOARD_MARGIN);
    expect(layout.bounds.y).toBe(-48 - WHITEBOARD_MARGIN);
    expect(layout.bounds.width).toBe(860 + WHITEBOARD_MARGIN * 2);
  });

  it("starts and ends each connector on the outlines it joins", () => {
    const layout = layoutCanvasWhiteboard(board);
    const answers = layout.connectors.find(
      (placed) => String(placed.connector.connectorId) === "c1",
    );
    // Two notes on one row: the line leaves the right edge and meets the left one.
    expect(answers?.from.x).toBeCloseTo(30 + WHITEBOARD_NOTE_EDGE);
    expect(answers?.from.y).toBe(128);
    expect(answers?.to.x).toBeCloseTo(330);
    expect(answers?.to.y).toBe(128);
    const toDiamond = layout.connectors.find(
      (placed) => String(placed.connector.connectorId) === "c4",
    );
    // A diamond's left point, not its bounding box's corner.
    expect(toDiamond?.to.x).toBeCloseTo(640);
    expect(toDiamond?.to.y).toBeCloseTo(128);
  });

  it("wraps words to the width and ends a cut note in an ellipsis", () => {
    expect(wrapWhiteboardText("one two three four", 60, "note")).toEqual([
      "one two",
      "three",
      "four",
    ]);
    const cut = wrapWhiteboardText("word ".repeat(80), 136, "note", 3);
    expect(cut).toHaveLength(3);
    expect(cut[2]?.endsWith("\u2026")).toBe(true);
    expect(wrapWhiteboardText("x".repeat(40), 80, "note")).toEqual([
      "x".repeat(10),
      "x".repeat(10),
      "x".repeat(10),
      "x".repeat(10),
    ]);
  });

  it("files an item inside a nested section under the smaller one", () => {
    const outer = { sectionId: "outer", label: "Outer", x: 0, y: 0, width: 600, height: 600 };
    const inner = { sectionId: "inner", label: "Inner", x: 100, y: 100, width: 200, height: 200 };
    const sections = [outer, inner] as unknown as Parameters<typeof whiteboardSectionAt>[0];
    expect(whiteboardSectionAt(sections, { x: 120, y: 120, width: 40, height: 40 })).toBe("inner");
    expect(whiteboardSectionAt(sections, { x: 400, y: 400, width: 40, height: 40 })).toBe("outer");
    expect(
      whiteboardSectionAt(sections, { x: 900, y: 900, width: 40, height: 40 }),
    ).toBeUndefined();
  });

  it("moves items to whole points inside the extent and ignores ids the board lacks", () => {
    const moved = moveWhiteboardItems(
      board,
      new Map([
        ["sample", { x: 340.6, y: 50.2 }],
        ["draft", { x: CANVAS_WHITEBOARD_EXTENT * 2, y: -CANVAS_WHITEBOARD_EXTENT * 2 }],
        ["ghost", { x: 1, y: 1 }],
      ]),
    );
    const at = new Map(moved.items.map((item) => [String(item.itemId), item]));
    expect(at.get("sample")).toMatchObject({ x: 341, y: 50 });
    expect(at.get("draft")).toMatchObject({
      x: CANVAS_WHITEBOARD_EXTENT,
      y: -CANVAS_WHITEBOARD_EXTENT,
    });
    expect(moved.items).toHaveLength(board.items.length);
  });

  it("moves a section with the notes filed in it and leaves the others", () => {
    const moved = moveWhiteboardSection(board, "ideas", { x: 0, y: 40 });
    const at = new Map(moved.items.map((item) => [String(item.itemId), item]));
    expect(at.get("sample")).toMatchObject({ x: 330, y: 88 });
    expect(at.get("finished")).toMatchObject({ x: 330, y: 448 });
    expect(at.get("project-first")).toMatchObject({ x: 30, y: 48 });
    expect(moved.sections?.find((section) => String(section.sectionId) === "ideas")).toMatchObject({
      y: 40,
    });
    expect(moveWhiteboardSection(board, "missing", { x: 10, y: 10 })).toBe(board);
  });

  it("rewrites an item's words, keeps a note when the words are blank, and drops a blank shape label", () => {
    const renamed = editWhiteboardItemText(board, "sample", "  Start from a sample  ");
    expect(renamed.items.find((item) => String(item.itemId) === "sample")).toMatchObject({
      text: "Start from a sample",
    });
    const blankNote = editWhiteboardItemText(board, "sample", "   ");
    expect(blankNote.items.find((item) => String(item.itemId) === "sample")).toMatchObject({
      text: "Start from a sample Project",
    });
    const unlabelled = editWhiteboardItemText(board, "test", "");
    expect(unlabelled.items.find((item) => String(item.itemId) === "test")).not.toHaveProperty(
      "label",
    );
    const long = editWhiteboardItemText(board, "test", "y".repeat(200));
    const shape = long.items.find((item) => String(item.itemId) === "test");
    expect(shape?.type === "shape" ? shape.label?.length : 0).toBe(
      CANVAS_MAX_WHITEBOARD_LABEL_LENGTH,
    );
  });

  it("reads a board as sections in order, then loose items, then its connections", () => {
    const outline = whiteboardOutline(board);
    expect(outline.groups.map((group) => group.label)).toEqual([
      "Where people stall",
      "Ideas",
      "Next",
      undefined,
    ]);
    expect(outline.groups[0]?.entries).toEqual([
      "Setup asks for a Project before showing anything",
      "Nobody finds the import button",
      "An empty artifact looks broken",
    ]);
    expect(outline.groups[3]?.entries).toEqual(["First ten minutes"]);
    expect(outline.links[0]).toBe(
      "Setup asks for a Project before showing anything \u2192 Start from a sample Project: answers",
    );
    const unlabelled = editWhiteboardItemText(board, "test", "");
    expect(whiteboardOutline(unlabelled).links).toContain(
      "Start from a sample Project \u2192 a diamond",
    );
  });

  it("places a picture in its box with no words, leaves it out of a words edit, and reads it as its alt text", () => {
    const picture = {
      itemId: "sketch-on-board",
      type: "image" as const,
      imageBlockId: "sketch",
      x: 40,
      y: 520,
      width: 320,
      height: 200,
    };
    const pictured = decodeCanvasBlock({ ...board, items: [...board.items, picture] });
    if (pictured.kind !== "whiteboard") throw new Error("expected a whiteboard");
    const placed = layoutCanvasWhiteboard(pictured).items.find(
      (entry) => String(entry.item.itemId) === "sketch-on-board",
    );
    expect(placed?.box).toEqual({ x: 40, y: 520, width: 320, height: 200 });
    expect(placed?.lines).toEqual([]);
    expect(editWhiteboardItemText(pictured, "sketch-on-board", "Words").items.at(-1)).toEqual(
      pictured.items.at(-1),
    );
    const alts = new Map([["sketch", "A sketch of the new onboarding screen"]]);
    const loose = (outline: ReturnType<typeof whiteboardOutline>) =>
      outline.groups.find((group) => group.label === undefined)?.entries;
    expect(loose(whiteboardOutline(pictured, (id) => alts.get(id)))).toContain(
      "Image: A sketch of the new onboarding screen",
    );
    expect(loose(whiteboardOutline(pictured))).toContain("An image");
    expect(whiteboardPictureReading("  ")).toBe("An image");
  });

  it("adds a note centred where asked, under a free id, and refuses a full board", () => {
    const added = addWhiteboardNote(board, { x: 1000, y: 300 }, "  Ask support  ");
    expect(added?.itemId).toBe(`note-${String(board.items.length + 1)}`);
    expect(added?.block.items.at(-1)).toMatchObject({
      type: "note",
      text: "Ask support",
      x: 1000 - WHITEBOARD_NOTE_EDGE / 2,
      y: 300 - WHITEBOARD_NOTE_EDGE / 2,
    });
    expect(() => decodeCanvasBlock(added?.block)).not.toThrow();
    const full = {
      ...board,
      items: Array.from({ length: CANVAS_MAX_WHITEBOARD_ITEMS }, () => board.items[0]),
    } as unknown as typeof board;
    expect(addWhiteboardNote(full, { x: 0, y: 0 }, "One more")).toBeUndefined();
  });

  it("puts each new note beside what stands there, never on top of it", () => {
    const [first] = board.items;
    let grown: typeof board = { ...board, items: [first], sections: [], connectors: [] };
    const box = layoutCanvasWhiteboard(grown).items[0]?.box;
    if (box === undefined) throw new Error("Expected a placed item.");
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    for (let count = 0; count < 12; count += 1) {
      const added = addWhiteboardNote(grown, at, "One more");
      if (added === undefined) throw new Error("Expected room for a note.");
      grown = added.block;
    }
    const boxes = layoutCanvasWhiteboard(grown).items.map((placed) => placed.box);
    expect(boxes).toHaveLength(13);
    for (const [index, one] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) expect(overlaps(one, other)).toBe(false);
    }
  });

  it("removes an item with the connectors that join it, and keeps a board's last item", () => {
    const removed = removeWhiteboardItem(board, "sample");
    expect(removed?.items.some((item) => String(item.itemId) === "sample")).toBe(false);
    expect(removed?.connectors?.map((connector) => String(connector.connectorId))).toEqual([
      "c2",
      "c3",
    ]);
    expect(removeWhiteboardItem(board, "ghost")).toBeUndefined();
    const [first] = board.items;
    expect(
      removeWhiteboardItem({ ...board, items: [first] }, String(first.itemId)),
    ).toBeUndefined();
  });
});
