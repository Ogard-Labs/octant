import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { canvasBlockName } from "./canvasBlockName";

const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;
const named = (block: Record<string, unknown>) => canvasBlockName(decodeCanvasBlock(block));

const sheet = {
  sheetId: "costs",
  name: "Costs",
  columns: [{ id: "item", label: "Item", type: "text" }],
  rows: [{ id: "venue", cells: ["Venue"] }],
};

describe("what a reader calls a block", () => {
  it("calls a metric, a chart, a table, and a spreadsheet by the name each carries", () => {
    expect(named({ ...base, blockId: "m", kind: "metric", label: "Travel total", value: 1 })).toBe(
      "Travel total",
    );
    const chart = { ...base, blockId: "c", kind: "chart", chartType: "bar", series: [] };
    expect(named({ ...chart, title: "Spend by team", figure: { caption: "Spend" } })).toBe(
      "Spend by team",
    );
    expect(named({ ...chart, figure: { caption: "Spend" } })).toBe("Spend");
    const table = {
      ...base,
      blockId: "t",
      kind: "table",
      columns: [{ id: "item", label: "Item", type: "text" }],
      rows: [],
    };
    expect(named({ ...table, figure: { caption: "Costs by item" } })).toBe("Costs by item");
    expect(
      named({ ...base, blockId: "s", kind: "spreadsheet", title: "Travel costs", sheets: [sheet] }),
    ).toBe("Travel costs");
  });

  it("names a kind with no name of its own in sentence case, every hyphen a space", () => {
    expect(named({ ...base, blockId: "c", kind: "chart", chartType: "bar", series: [] })).toBe(
      "Chart",
    );
    expect(
      named({
        ...base,
        blockId: "t",
        kind: "table",
        columns: [{ id: "item", label: "Item", type: "text" }],
        rows: [],
      }),
    ).toBe("Table");
    expect(named({ ...base, blockId: "intro", kind: "rich-text", text: "Hi" })).toBe("Rich text");
    expect(
      named({ ...base, blockId: "facts", kind: "key-value", entries: [{ key: "A", value: 1 }] }),
    ).toBe("Key value");
    expect(named({ ...base, blockId: "rule", kind: "divider" })).toBe("Divider");
  });

  it("keeps the kinds' own words and a heading's text", () => {
    expect(named({ ...base, blockId: "h", kind: "heading", level: 2, text: "Next steps" })).toBe(
      "Next steps",
    );
    expect(named({ ...base, blockId: "callout", kind: "callout", tone: "info", text: "Hi" })).toBe(
      "Callout",
    );
  });
});
