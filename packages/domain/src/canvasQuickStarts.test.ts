import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { validateCanvasDefinition } from "./canvasPolicy";
import { CANVAS_QUICK_STARTS, canvasQuickStart, canvasQuickStartBlocks } from "./canvasQuickStarts";

const definitionWith = (blocks: ReadonlyArray<unknown>) => ({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Quick start",
  provenance: {
    mode: "chat",
    hostId: "local",
    projectId: "11111111-1111-4111-8111-111111111111",
    threadId: "22222222-2222-4222-8222-222222222222",
    actor: { kind: "local-user", actorId: "33333333-3333-4333-8333-333333333333" },
    providerInstanceId: "44444444-4444-4444-8444-444444444444",
    modelId: "octant-local",
    createdAt: "2026-12-20T00:00:00.000Z",
  },
  sourceManifest: [],
  blocks,
});

describe("canvasQuickStartBlocks", () => {
  it("opens every quick start as a Canvas the host's policy accepts", () => {
    for (const start of CANVAS_QUICK_STARTS) {
      const blocks = canvasQuickStartBlocks(start.kind, "Board update");
      expect(() =>
        validateCanvasDefinition(decodeCanvasDefinition(definitionWith(blocks))),
      ).not.toThrow();
    }
  });

  it("opens a document as its title and a line to write over", () => {
    const blocks = canvasQuickStartBlocks("document", "Board update");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "rich-text"]);
    expect(blocks[0]).toMatchObject({ level: 1, text: "Board update" });
  });

  it("opens a sheet as an empty grid named for the Canvas", () => {
    const [sheet] = canvasQuickStartBlocks("sheet", "Budget");
    expect(sheet).toMatchObject({ kind: "spreadsheet", title: "Budget" });
    if (sheet?.kind !== "spreadsheet") throw new Error("Expected a spreadsheet.");
    const [first] = sheet.sheets;
    expect(first.columns.map((column) => column.label)).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(first.rows).toHaveLength(20);
    expect(first.rows.every((row) => row.cells.every((cell) => cell === null))).toBe(true);
  });

  it("opens a presentation as a slide design in the workspace theme, with the title as text", () => {
    const [deck] = canvasQuickStartBlocks("presentation", 'Q3 <script>alert("x")</script>');
    expect(deck).toMatchObject({ kind: "design", size: "slide", theme: "workspace" });
    if (deck?.kind !== "design") throw new Error("Expected a design.");
    expect(deck.frames.map((frame) => String(frame.frameId))).toEqual(["title", "slide-2"]);
    expect(deck.frames[0]?.html).toContain("Q3 &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(deck.frames[0]?.html).not.toContain("<script>");
  });

  it("names a quick start only by the template ids the host keeps for them", () => {
    expect(canvasQuickStart("quick-start-sheet")?.kind).toBe("sheet");
    expect(canvasQuickStart("memo")).toBeUndefined();
  });
});
