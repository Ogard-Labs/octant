import { CANVAS_SCHEMA_VERSION, decodeCanvasSpreadsheetBlock } from "@octant/contracts/canvas";
import { spreadsheetRangeText } from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  cellText,
  changedCells,
  clipboardText,
  copiedCells,
  rangeCells,
  rangeText,
} from "./sheetRangeText";

describe("the text of an opened range", () => {
  it.each([
    ["Costs!A1:C3", "\tRent\t=E8\n\t409\t\n\t\t"],
    ["A1:A3", "\n\n"],
    ["'Q1! Lee''s'!Z9:AA9", "\t 3.10 "],
  ])("keeps every cell of %s through a round trip, blank rows and columns too", (anchor, text) => {
    const range = rangeCells(anchor, text);
    expect(range).toBeDefined();
    expect(rangeText(range?.rows ?? [])).toBe(text);
  });

  it("holds a typed value to one cell and alters nothing else in it", () => {
    expect(cellText("North\tand\r\nSouth\n")).toBe("North and South");
    for (const kept of ["3.10", "007", " =A1 ", "2026-08-01", "1 234,50", ""])
      expect(cellText(kept)).toBe(kept);
  });

  it("counts the cells that differ", () => {
    expect(changedCells([["a", ""]], [["a", ""]])).toBe(0);
    expect(changedCells([["a", ""], ["b"]], [["a", "1"], ["B"]])).toBe(2);
  });
});

describe("cells from the clipboard", () => {
  it("reads a block from either kind of line end, and drops only the last one", () => {
    expect(copiedCells("a\tb\r\nc\t\r\n")).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    expect(copiedCells("a\rb")).toEqual([["a"], ["b"]]);
    expect(copiedCells("a\n\n")).toEqual([["a"], [""]]);
  });

  it.each([
    'Name\tNote\nLea\t"first line\nsecond line"\tlast',
    '"North\tand South"\t1',
    '"say ""yes""\nthen go"',
    'a\t"\nb"',
  ])("refuses a cell that runs over a line break or a tab (case %#)", (text) => {
    expect(copiedCells(text)).toBeUndefined();
  });

  it.each(['5" pipe\t6" pipe', '"a"\tb', '"open\tb\nc\td', '"a"\t"b"\n"c"\t"d"'])(
    "keeps quotes that belong to a cell's own words (case %#)",
    (text) => {
      expect(rangeText(copiedCells(text) ?? [])).toBe(text);
    },
  );

  it("drops the mark an artifact's sheet puts before text, and never makes a formula or a number", () => {
    const sheet = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "notes",
      kind: "spreadsheet",
      title: "Notes",
      sheets: [
        {
          sheetId: "notes",
          name: "Notes",
          columns: [{ id: "note", label: "Note", type: "text" }],
          rows: ["- note", "+47 22 33", "@lea", "'90s", "-5", "=A1"].map((text, index) => ({
            id: `r${String(index)}`,
            cells: [text],
          })),
        },
      ],
    }).sheets[0];
    const text = sheet && spreadsheetRangeText(sheet, { top: 0, bottom: 5, left: 0, right: 0 });
    // Without its mark the last one would be saved as a formula.
    expect(copiedCells(text ?? "")?.flat()).toEqual([
      "- note",
      "+47 22 33",
      "@lea",
      "'90s",
      "-5",
      "'=A1",
    ]);
    expect(copiedCells("'-5\t'-1.50\t'+4791234567\t'note")).toEqual([
      ["'-5", "-1.50", "+4791234567", "'note"],
    ]);
  });

  it.each([
    [[["a"], [""]]],
    [[[""]]],
    [
      [
        ["a", "b"],
        ["", ""],
      ],
    ],
    [[["a"], [""], [""]]],
  ])("copies cells that paste back whole, a blank last row too (case %#)", (rows) => {
    expect(copiedCells(clipboardText(rows))).toEqual(rows);
  });
});
