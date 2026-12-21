import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { CanvasPaperContext } from "../canvasPaper";
import { CanvasBlockRenderer } from "./CanvasBlock";

// More rows than the grid lays out at once, so the grid alone would leave
// most of them out of a printed page.
const ROWS = 80;

const block = decodeCanvasBlock({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  blockId: "orders",
  kind: "spreadsheet",
  title: "Orders",
  sheets: [
    {
      sheetId: "q1",
      name: "First quarter",
      columns: [
        { id: "item", label: "Item", type: "text", widthPx: 300 },
        { id: "amount", label: "Amount", type: "number", widthPx: 100, total: "sum" },
      ],
      rows: Array.from({ length: ROWS }, (_, index) => ({
        id: `r${String(index + 1)}`,
        cells: [`Order ${String(index + 1)}`, index + 1],
      })),
      conditionalFormats: [
        { ruleId: "big", range: "B1:B80", predicate: "gte", value: 80, tone: "success" },
      ],
    },
    {
      sheetId: "notes",
      name: "Notes",
      columns: [{ id: "note", label: "Note", type: "text" }],
      rows: [{ id: "n1", cells: ["Prices exclude tax"] }],
    },
  ],
});

describe("a sheet on paper", () => {
  it("prints every row of every sheet under a header, with its columns fitted and its totals", () => {
    const view = render(
      <CanvasPaperContext.Provider value={true}>
        <CanvasBlockRenderer block={block} />
      </CanvasPaperContext.Provider>,
    );
    expect(view.queryByRole("grid")).toBeNull();
    const tables = view.getAllByRole("table");
    expect(tables.map((table) => table.getAttribute("aria-label"))).toEqual([
      "Orders — First quarter",
      "Orders — Notes",
    ]);
    const [quarter] = tables;
    if (quarter === undefined) throw new Error("expected the first sheet");
    // Every row, then the totals row closing the sheet once.
    expect(quarter.querySelectorAll("tbody tr")).toHaveLength(ROWS + 1);
    expect(quarter.querySelector("thead")?.textContent).toBe("ItemAmount");
    expect(Array.from(quarter.querySelectorAll("col"), (col) => col.style.width)).toEqual([
      "75%",
      "25%",
    ]);
    // The amounts 1 to 80 add to 3,240, however the locale groups it.
    expect(quarter.querySelector("tbody tr:last-child")?.textContent).toMatch(/3\D?240/);
    expect(quarter.querySelector('[data-tone="success"]')?.textContent).toBe("80");
    expect(view.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(view.getByText("Prices exclude tax")).toBeTruthy();
  });

  it("keeps the grid on screen", () => {
    const view = render(<CanvasBlockRenderer block={block} />);
    expect(view.getByRole("grid")).toBeTruthy();
    expect(view.queryByTestId("canvas-spreadsheet-paper")).toBeNull();
  });
});
