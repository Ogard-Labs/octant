import { fireEvent, render, screen, within } from "@testing-library/react";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { CanvasBlockRenderer } from "./CanvasBlock";
import { SharedReadingRows } from "./SheetReadings";

const sheet = {
  blockId: "orders",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "spreadsheet",
  title: "Orders",
  sheets: [
    {
      sheetId: "q1",
      name: "Q1",
      columns: [
        { id: "month", label: "Month", type: "text" },
        { id: "north", label: "North", type: "number" },
        { id: "note", label: "Note", type: "text" },
      ],
      rows: [
        { id: "r1", cells: ["Jan", 3, "Launch"] },
        { id: "r2", cells: ["Feb", 5, "Steady"] },
      ],
    },
  ],
};

/** The reading alone, with the sheet it reads among the Canvas's blocks. */
function renderReading(reading: unknown) {
  const block = decodeCanvasBlock(reading);
  render(<CanvasBlockRenderer allBlocks={[decodeCanvasBlock(sheet), block]} block={block} />);
}

describe("a metric or table drawn from a sheet", () => {
  it("reads a metric's total from the sheet and opens the rows behind it", () => {
    renderReading({
      blockId: "north-total",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "North",
      value: 0,
      sourceSheet: { blockId: "orders", sheetId: "q1", range: "B1:B2", total: "sum" },
    });

    expect(screen.getByText("8")).toBeVisible();
    const toggle = screen.getByRole("button", { name: "Show 2 rows" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const rows = screen.getByRole("region", { name: "Rows behind North" });
    // Every column of the sheet, not only the one the metric reads.
    expect(within(rows).getByRole("columnheader", { name: "Note" })).toBeVisible();
    expect(within(rows).getByText("Launch")).toBeVisible();
    fireEvent.click(within(rows).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Rows behind North" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show 2 rows" })).toHaveFocus();
  });

  it("reads a table's columns and rows from the sheet's range", () => {
    renderReading({
      blockId: "months",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "stale", label: "Stale", type: "text" }],
      rows: [],
      sourceSheet: { blockId: "orders", sheetId: "q1", range: "A1:B2" },
    });

    expect(screen.getByRole("columnheader", { name: /Month/ })).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: /Stale/ })).toBeNull();
    expect(screen.getByText("Feb")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 rows" }));
    expect(
      within(screen.getByRole("region", { name: "Rows behind Q1" })).getByText("Steady"),
    ).toBeVisible();
  });

  it("opens a share's rows as the snapshot carries them", () => {
    render(
      <SharedReadingRows
        label="North"
        rows={{
          sheetName: "Q1",
          columns: [
            { id: "month", label: "Month", type: "text" },
            { id: "north", label: "North", type: "number" },
          ] as never,
          rows: [{ rowNumber: 1, cells: ["Jan", 3] }],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show 1 row" }));
    expect(screen.getByText("North: 1 row on Q1")).toBeVisible();
  });
});
