import { decodeCanvasBlockId } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  CANVAS_SELECTION_QUOTE_MAX,
  canvasSelectionActions,
  canvasSelectionAskPrompt,
  canvasSelectionLabel,
} from "./canvasSelectionAsk";

describe("asking the agent about a selection in a Canvas", () => {
  it("offers the actions each selection is for", () => {
    const text = {
      kind: "text" as const,
      blockId: decodeCanvasBlockId("intro"),
      quote: "We grew.",
    };
    expect(canvasSelectionActions(text).map((action) => action.label)).toEqual([
      "Rewrite",
      "Shorten",
      "Expand",
      "Translate…",
    ]);
    const cells = {
      kind: "cells" as const,
      blockId: decodeCanvasBlockId("costs"),
      sheet: "Q3",
      range: "B2:D9",
    };
    expect(canvasSelectionActions(cells).map((action) => action.label)).toEqual([
      "Chart this range",
    ]);
    expect(
      canvasSelectionActions({ ...cells, formula: "=SUM(B2:B9)" }).map((action) => action.label),
    ).toEqual(["Explain this formula", "Chart this range"]);
    const slide = {
      kind: "slide" as const,
      blockId: decodeCanvasBlockId("deck"),
      slideBlockId: decodeCanvasBlockId("signups"),
      position: 2,
      title: "Signups",
    };
    expect(canvasSelectionActions(slide).map((action) => action.label)).toEqual([
      "Rewrite this slide",
      "Visualize this point",
    ]);
    expect(canvasSelectionLabel(cells)).toBe("cells B2:D9");
    expect(canvasSelectionLabel(slide)).toBe("slide 2");
  });

  it("names what was selected, where it stands, and keeps the rest of the Canvas as it is", () => {
    const prompt = canvasSelectionAskPrompt({
      title: "Q3 review",
      canvasId: "11111111-1111-4111-8111-111111111111",
      sequence: 4,
      part: { kind: "text", blockId: decodeCanvasBlockId("intro"), quote: "We grew.\nCosts fell." },
      request: "Shorten this passage, keeping what it says.",
    });
    expect(prompt).toContain(
      'In the artifact "Q3 review" (canvasId 11111111-1111-4111-8111-111111111111, version 4), about this passage of block intro:',
    );
    expect(prompt).toContain("> We grew.\n> Costs fell.");
    expect(prompt).toContain("Request: Shorten this passage, keeping what it says.");
    expect(prompt).toContain("keep every other block identical, including block ids and order");

    const cells = canvasSelectionAskPrompt({
      title: "Q3 review",
      canvasId: "11111111-1111-4111-8111-111111111111",
      sequence: 4,
      part: {
        kind: "cells",
        blockId: decodeCanvasBlockId("costs"),
        sheet: "Q3",
        range: "B2:D9",
        formula: "=SUM(B2:B9)",
      },
      request: "Explain it.",
    });
    expect(cells).toContain('cells B2:D9 of the sheet "Q3" in block costs.');
    expect(cells).toContain("The active cell holds =SUM(B2:B9)");
  });

  it("quotes no more of a long passage than its bound", () => {
    const prompt = canvasSelectionAskPrompt({
      title: "Notes",
      canvasId: "11111111-1111-4111-8111-111111111111",
      sequence: 1,
      part: {
        kind: "text",
        blockId: decodeCanvasBlockId("notes"),
        quote: "a".repeat(CANVAS_SELECTION_QUOTE_MAX + 50),
      },
      request: "Rewrite.",
    });
    expect(prompt).toContain(`> ${"a".repeat(CANVAS_SELECTION_QUOTE_MAX)}…`);
    expect(prompt).not.toContain("a".repeat(CANVAS_SELECTION_QUOTE_MAX + 1));
  });
});
