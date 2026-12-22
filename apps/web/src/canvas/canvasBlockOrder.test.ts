import { describe, expect, it } from "vitest";
import { canvasBlockStep, canvasMoveBlock } from "./canvasBlockOrder";

const blocks = ["intro", "chart", "cell", "board", "notes"].map((blockId) => ({ blockId }));
const ids = (list: ReadonlyArray<{ readonly blockId: string }> | undefined) =>
  list?.map((block) => block.blockId);

describe("moving a block in the document", () => {
  it("lands the block before or after the one it was dropped on", () => {
    expect(ids(canvasMoveBlock(blocks, "notes", "chart", "before"))).toEqual([
      "intro",
      "notes",
      "chart",
      "cell",
      "board",
    ]);
    expect(ids(canvasMoveBlock(blocks, "intro", "board", "after"))).toEqual([
      "chart",
      "cell",
      "board",
      "intro",
      "notes",
    ]);
  });

  it("changes nothing for a drop in place or on a block that is not there", () => {
    expect(canvasMoveBlock(blocks, "chart", "chart", "after")).toBeUndefined();
    expect(canvasMoveBlock(blocks, "chart", "intro", "after")).toBeUndefined();
    expect(canvasMoveBlock(blocks, "chart", "gone", "after")).toBeUndefined();
  });

  it("steps past the neighbour that reads at the top level, never onto a placed block", () => {
    // The dashboard "board" places "cell", so a step from "chart" goes past the board.
    const topLevel = ["intro", "chart", "board", "notes"];
    expect(canvasBlockStep(topLevel, "chart", "down")).toEqual({
      targetBlockId: "board",
      place: "after",
    });
    expect(canvasBlockStep(topLevel, "chart", "up")).toEqual({
      targetBlockId: "intro",
      place: "before",
    });
    expect(canvasBlockStep(topLevel, "intro", "up")).toBeUndefined();
    expect(canvasBlockStep(topLevel, "notes", "down")).toBeUndefined();
  });
});
