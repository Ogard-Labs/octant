import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { SpreadsheetBlock } from "./SpreadsheetBlock";

function makeBlock() {
  return decodeCanvasSpreadsheetBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "s-1",
    kind: "spreadsheet",
    title: "Forecast",
    sheets: [
      {
        sheetId: "main",
        name: "Main",
        columns: [
          { id: "c1", label: "Item", type: "text" },
          { id: "c2", label: "Value", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["Alpha", 10] },
          { id: "r2", cells: ["Total", { formula: "=B1*2" }] },
        ],
        conditionalFormats: [
          {
            ruleId: "cf1",
            range: "B2:B2",
            predicate: "gte",
            value: 20,
            tone: "success",
            badge: "OK",
          },
        ],
      },
      {
        sheetId: "notes",
        name: "Assumptions",
        columns: [{ id: "nc1", label: "Note", type: "text" }],
        rows: [{ id: "nr1", cells: ["Conservative case"] }],
      },
    ],
  });
}

describe("SpreadsheetBlock", () => {
  it("renders evaluated formula cells, conditional formatting badges, and switches sheets", () => {
    const { getByRole, getByText } = render(<SpreadsheetBlock block={makeBlock()} />);
    expect(getByRole("grid")).toBeTruthy();
    expect(getByText("20")).toBeTruthy();
    expect(getByText("OK")).toBeTruthy();

    fireEvent.click(getByRole("tab", { name: "Assumptions" }));
    expect(getByText("Conservative case")).toBeTruthy();
  });

  it("updates cells through the formula bar and recalculates dependent formulas via editRuntime", () => {
    const updates: CanvasBlock[] = [];
    const { container, getByLabelText } = render(
      <SpreadsheetBlock
        block={makeBlock()}
        editRuntime={{
          onUpdateBlock: (next) => {
            updates.push(next);
          },
        }}
      />,
    );
    const cellB1 = container.querySelector('[data-cell="B1"]');
    if (cellB1 === null) throw new Error("expected B1");
    fireEvent.click(cellB1);
    const formulaInput = getByLabelText("Formula bar");
    fireEvent.change(formulaInput, { target: { value: "25" } });
    fireEvent.keyDown(formulaInput, { key: "Enter" });

    expect(updates.length).toBe(1);
    const updated = updates[0];
    expect(updated?.kind).toBe("spreadsheet");
    if (updated?.kind === "spreadsheet") {
      const total = updated.sheets[0]?.rows[1]?.cells[1];
      expect(
        typeof total === "object" && total !== null && "cached" in total ? total.cached : null,
      ).toBe(50);
    }
  });

  it("moves DOM focus with arrow-key navigation so Delete clears the highlighted cell", () => {
    const updates: CanvasBlock[] = [];
    const { container } = render(
      <SpreadsheetBlock
        block={makeBlock()}
        editRuntime={{
          onUpdateBlock: (next) => {
            updates.push(next);
          },
        }}
      />,
    );
    const cellA1 = container.querySelector<HTMLTableCellElement>('[data-cell="A1"]');
    const cellA2 = container.querySelector<HTMLTableCellElement>('[data-cell="A2"]');
    if (cellA1 === null || cellA2 === null) throw new Error("expected A1 and A2");
    cellA1.focus();
    fireEvent.keyDown(cellA1, { key: "ArrowDown" });
    expect(document.activeElement).toBe(cellA2);

    fireEvent.keyDown(cellA2, { key: "Delete" });
    expect(updates.length).toBe(1);
    const updated = updates[0];
    expect(updated?.kind).toBe("spreadsheet");
    if (updated?.kind === "spreadsheet") {
      expect(updated.sheets[0]?.rows[0]?.cells[0]).toBe("Alpha");
      expect(updated.sheets[0]?.rows[1]?.cells[0]).toBeNull();
    }
  });
});
