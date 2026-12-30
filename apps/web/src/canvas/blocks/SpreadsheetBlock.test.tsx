import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasBlock,
  type CanvasSpreadsheetBlock,
  type CanvasSpreadsheetSheet,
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

afterEach(() => vi.unstubAllGlobals());

/** The room the sheet is drawn in, which jsdom never measures. */
function stubSheetWidth(width: number): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly #report: ResizeObserverCallback;
      constructor(report: ResizeObserverCallback) {
        this.#report = report;
      }
      observe() {
        this.#report(
          [{ contentRect: { width, height: 600 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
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

  it("completes a function name in the formula bar, names the call's arguments, and outlines what a formula reads", () => {
    const view = render(
      <SpreadsheetBlock block={makeBlock()} editRuntime={{ onUpdateBlock: () => undefined }} />,
    );
    const cell = (address: string) => {
      const found = view.container.querySelector<HTMLTableCellElement>(`[data-cell="${address}"]`);
      if (found === null) throw new Error(`expected ${address}`);
      return found;
    };
    // The total in B2 reads B1, so choosing it outlines B1.
    fireEvent.click(cell("B2"));
    expect(cell("B1").classList.contains("canvas-spreadsheet__cell--read")).toBe(true);
    expect(cell("A1").classList.contains("canvas-spreadsheet__cell--read")).toBe(false);

    fireEvent.click(cell("A1"));
    const bar = view.getByRole("combobox", { name: "Formula bar" });
    fireEvent.change(bar, { target: { value: "=rou" } });
    const list = view.getByRole("listbox", { name: "Functions" });
    expect(
      [...list.querySelectorAll(".canvas-spreadsheet__completion-name")].map(
        (name) => name.textContent,
      ),
    ).toEqual(["ROUND", "ROUNDDOWN", "ROUNDUP"]);
    fireEvent.keyDown(bar, { key: "ArrowDown" });
    expect(bar.getAttribute("aria-activedescendant")).toMatch(/ROUNDDOWN$/);
    fireEvent.keyDown(bar, { key: "ArrowUp" });
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(bar).toHaveValue("=ROUND(");
    expect(view.queryByRole("listbox", { name: "Functions" })).toBeNull();
    expect(view.getByTestId("canvas-spreadsheet-arguments")).toHaveTextContent(
      "ROUND(number, [digits])",
    );
  });

  it("types across a row: Tab keeps what was typed and moves one cell on, Shift Tab one back", async () => {
    function Sheet() {
      const [block, setBlock] = useState(makeBlock());
      return (
        <SpreadsheetBlock
          block={block}
          editRuntime={{
            onUpdateBlock: (next) => {
              if (next.kind === "spreadsheet") setBlock(next);
            },
          }}
        />
      );
    }
    const user = userEvent.setup();
    const view = render(<Sheet />);
    const cell = (address: string) => view.container.querySelector(`[data-cell="${address}"]`);
    const first = cell("A1");
    if (first === null) throw new Error("expected A1");
    await user.click(first);
    await user.keyboard("Beta{Tab}");
    expect(cell("A1")).toHaveTextContent("Beta");
    expect(cell("B1")).toHaveFocus();
    await user.keyboard("25{Shift>}{Tab}{/Shift}");
    expect(cell("B1")).toHaveTextContent("25");
    expect(cell("A1")).toHaveFocus();
  });

  it("reads a number typed with its thousands set apart as that number", async () => {
    const onUpdateBlock = vi.fn();
    const user = userEvent.setup();
    for (const [typed, value] of [
      ["1 320", 1320],
      ["-1,320,000.5", -1320000.5],
      ["1,32", "1,32"],
      ["0,125", "0,125"],
      ["-0,250", "-0,250"],
    ] as const) {
      const view = render(<SpreadsheetBlock block={makeBlock()} editRuntime={{ onUpdateBlock }} />);
      await user.click(view.container.querySelector('[data-cell="B1"]') as HTMLElement);
      await user.keyboard(`${typed}{Enter}`);
      const written = onUpdateBlock.mock.lastCall?.[0] as CanvasSpreadsheetBlock;
      expect(written.sheets[0].rows[0]?.cells[1]).toBe(value);
      view.unmount();
    }
  });

  it("keeps what works on the selected cells in one menu where the sheet is narrow", async () => {
    stubSheetWidth(540);
    const updates: CanvasSpreadsheetBlock[] = [];
    const editRuntime = {
      onUpdateBlock: (block: CanvasBlock) => {
        if (block.kind === "spreadsheet") updates.push(block);
      },
    };
    const user = userEvent.setup();
    const view = render(<SpreadsheetBlock block={makeBlock()} editRuntime={editRuntime} />);
    expect(view.getByRole("button", { name: "Add row" })).toBeVisible();
    expect(view.queryByRole("button", { name: /^Delete row/ })).toBeNull();
    await user.click(view.getByRole("button", { name: "More sheet actions" }));
    await user.click(await view.findByRole("menuitem", { name: "Delete row 1" }));
    expect(updates.at(-1)?.sheets[0].rows).toHaveLength(1);
  });

  it("shares the room of a wide sheet to edit among the columns nobody set a width for", () => {
    stubSheetWidth(1488);
    const base = makeBlock();
    const [sheet] = base.sheets;
    const [first, ...rest] = sheet.columns;
    const block: CanvasSpreadsheetBlock = {
      ...base,
      sheets: [{ ...sheet, columns: [{ ...first, widthPx: 90 }, ...rest] }],
    };
    const widths = (view: { readonly container: HTMLElement }) =>
      [...view.container.querySelectorAll("col")].slice(1).map((col) => col.style.width);
    const editing = render(
      <SpreadsheetBlock block={block} editRuntime={{ onUpdateBlock: vi.fn() }} />,
    );
    expect(widths(editing)).toEqual(["90px", ...rest.map(() => "240px")]);
    editing.unmount();
    expect(widths(render(<SpreadsheetBlock block={block} />))).toEqual([
      "90px",
      ...rest.map(() => "120px"),
    ]);
  });

  it("names the one row Delete row takes, with a cell and with several rows selected", () => {
    const updates: CanvasSpreadsheetBlock[] = [];
    const editRuntime = {
      onUpdateBlock: (block: CanvasBlock) => {
        if (block.kind === "spreadsheet") updates.push(block);
      },
    };
    const block = makeBlock();
    const view = render(<SpreadsheetBlock block={block} editRuntime={editRuntime} />);
    const remove = () => view.getByRole("button", { name: /^Delete row/ });
    expect(remove()).toHaveAccessibleName("Delete row 1");
    const cell = (address: string) => {
      const found = view.container.querySelector(`[data-cell="${address}"]`);
      if (found === null) throw new Error(`No cell ${address}`);
      return found;
    };
    fireEvent.click(cell("A1"));
    fireEvent.click(cell("B2"), { shiftKey: true });
    expect(remove()).toHaveAccessibleName("Delete row 2");
    fireEvent.click(remove());
    const [kept] = block.sheets[0].rows;
    expect(updates.at(-1)?.sheets[0].rows.map((row) => row.id)).toEqual([kept?.id]);
    view.rerender(
      <SpreadsheetBlock
        block={{ ...block, sheets: [{ ...block.sheets[0], rows: [] }] }}
        editRuntime={editRuntime}
      />,
    );
    expect(remove()).toHaveAccessibleName("Delete row");
    expect(remove()).toBeDisabled();
  });

  it("keeps the adds together and Delete row last, and adds a row, a column and a sheet by name", () => {
    const updates: CanvasSpreadsheetBlock[] = [];
    const view = render(
      <SpreadsheetBlock
        block={makeBlock()}
        editRuntime={{
          onUpdateBlock: (block) => {
            if (block.kind === "spreadsheet") updates.push(block);
          },
          onAddBlockAfter: () => undefined,
        }}
      />,
    );
    const button = (name: string) => view.getByRole("button", { name });
    const actions = view.container.querySelectorAll(".canvas-spreadsheet__actions button");
    expect([...actions].map((action) => action.textContent)).toEqual([
      "Add row",
      "Add column",
      "Chart this",
      "Summarize",
      "Format",
      "Delete row 1",
    ]);
    const adds = button("Add row").parentElement;
    expect(adds).toContainElement(button("Add column"));
    expect(adds).not.toContainElement(button("Delete row 1"));

    fireEvent.click(button("Add row"));
    expect(updates.at(-1)?.sheets[0].rows).toHaveLength(3);
    fireEvent.click(button("Add column"));
    expect(updates.at(-1)?.sheets[0].columns).toHaveLength(3);
    fireEvent.click(button("Add sheet"));
    expect(updates.at(-1)?.sheets).toHaveLength(3);
  });

  it("charts a selected range after the sheet, bound to the range it was drawn from", () => {
    const added: Array<{ readonly after: string; readonly block: CanvasBlock }> = [];
    const view = render(
      <SpreadsheetBlock
        block={makeBlock()}
        editRuntime={{
          onUpdateBlock: () => undefined,
          onAddBlockAfter: (after, block) => {
            added.push({ after, block });
          },
        }}
      />,
    );
    const cell = (address: string) => {
      const found = view.container.querySelector<HTMLTableCellElement>(`[data-cell="${address}"]`);
      if (found === null) throw new Error(`expected ${address}`);
      return found;
    };
    const chartThis = view.getByRole("button", { name: "Chart this" });
    // One column names nothing to measure, so a single cell cannot be charted.
    expect(chartThis).toBeDisabled();

    fireEvent.click(cell("A1"));
    fireEvent.click(cell("B2"), { shiftKey: true });
    fireEvent.click(chartThis);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      after: "s-1",
      block: {
        kind: "chart",
        chartType: "bar",
        subtitle: "Value by Item",
        sourceSheet: {
          blockId: "s-1",
          sheetId: "main",
          categoryRange: "A1:A2",
          series: [{ label: "Value", valueRange: "B1:B2" }],
        },
      },
    });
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

  describe("sheet tools", () => {
    function ledger() {
      return decodeCanvasSpreadsheetBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: "ledger",
        kind: "spreadsheet",
        title: "Ledger",
        sheets: [
          {
            sheetId: "costs",
            name: "Costs",
            columns: [
              {
                id: "team",
                label: "Team",
                type: "text",
                validation: { kind: "list", values: ["Design", "Platform"] },
              },
              {
                id: "cost",
                label: "Cost",
                type: "number",
                total: "sum",
                validation: { kind: "range", minimum: 0 },
              },
            ],
            rows: [
              { id: "r1", cells: ["Design", 100] },
              { id: "r2", cells: ["Sales", 300] },
              { id: "r3", cells: ["Platform", -50] },
              { id: "r4", cells: ["Design", null] },
            ],
            banded: true,
            dataBars: [{ ruleId: "bars", range: "B1:B3" }],
          },
        ],
      });
    }

    function editing(block: CanvasSpreadsheetBlock) {
      const updates: CanvasBlock[] = [];
      const view = render(
        <SpreadsheetBlock
          block={block}
          editRuntime={{
            onUpdateBlock: (next) => {
              updates.push(next);
            },
          }}
        />,
      );
      const cell = (address: string) => {
        const found = view.container.querySelector<HTMLTableCellElement>(
          `[data-cell="${address}"]`,
        );
        if (found === null) throw new Error(`expected ${address}`);
        return found;
      };
      const lastSheet = (): CanvasSpreadsheetSheet => {
        const last = updates[updates.length - 1];
        if (last?.kind !== "spreadsheet") throw new Error("expected a spreadsheet update");
        return last.sheets[0];
      };
      return { ...view, updates, cell, lastSheet };
    }

    it("draws the totals row, banding, data bars, and marks a value outside its column's rule", () => {
      const { cell, container } = editing(ledger());
      const totals = container.querySelector(".canvas-spreadsheet__totals");
      expect(totals?.textContent).toContain("Total");
      expect(totals?.textContent).toContain("350");
      const bodyRows = container.querySelectorAll("tbody tr");
      expect(bodyRows[1]?.classList.contains("canvas-spreadsheet__row--band")).toBe(true);
      expect(bodyRows[0]?.classList.contains("canvas-spreadsheet__row--band")).toBe(false);
      expect(container.querySelectorAll(".canvas-spreadsheet__bar-fill")).toHaveLength(3);
      expect(cell("B3").querySelector("[data-negative]")).not.toBeNull();
      // Every value beside a bar keeps the room of the column's longest one
      // ("100", "300", "-50"), so the bars share one scale.
      expect(
        ["B1", "B2", "B3"].map((address) =>
          cell(address)
            .querySelector<HTMLElement>(".canvas-spreadsheet__barred")
            ?.style.getPropertyValue("--canvas-sheet-bar-value"),
        ),
      ).toEqual(["3ch", "3ch", "3ch"]);
      expect(cell("A2").getAttribute("aria-invalid")).toBe("true");
      expect(cell("A2").title).toBe("Not in the list: Design, Platform");
      expect(cell("B3").title).toBe("Below 0");
      expect(cell("A1").getAttribute("aria-invalid")).toBeNull();
      expect(cell("B4").getAttribute("aria-invalid")).toBeNull();
    });

    it("extends a selection with Shift and the arrows and clears the whole range", () => {
      const { cell, getByLabelText, lastSheet } = editing(ledger());
      cell("A1").focus();
      fireEvent.keyDown(cell("A1"), { key: "ArrowDown", shiftKey: true });
      expect(document.activeElement).toBe(cell("A2"));
      fireEvent.keyDown(cell("A2"), { key: "ArrowRight", shiftKey: true });
      expect(getByLabelText("Selected cells")).toHaveValue("A1:B2");
      expect(cell("B1").getAttribute("aria-selected")).toBe("true");

      fireEvent.keyDown(cell("B2"), { key: "Delete" });
      expect(lastSheet().rows.map((row) => row.cells)).toEqual([
        [null, null],
        [null, null],
        ["Platform", -50],
        ["Design", null],
      ]);
    });

    it("fills down from the keyboard, and continues a series from the fill handle", () => {
      const first = editing(ledger());
      fireEvent.click(first.cell("B1"));
      fireEvent.click(first.cell("B3"), { shiftKey: true });
      fireEvent.keyDown(first.cell("B3"), { key: "d", ctrlKey: true });
      expect(first.lastSheet().rows.map((row) => row.cells[1])).toEqual([100, 100, 100, null]);
      first.unmount();

      const second = editing(ledger());
      fireEvent.click(second.cell("B1"));
      fireEvent.click(second.cell("B2"), { shiftKey: true });
      const handle = second.getByTestId("canvas-spreadsheet-fill-handle");
      fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
      fireEvent.pointerEnter(second.cell("B4"));
      fireEvent.pointerUp(window, { pointerId: 1 });
      expect(second.lastSheet().rows.map((row) => row.cells[1])).toEqual([100, 300, 500, 700]);
    });

    it("copies a range as tab-separated text and pastes a block where the selection starts", () => {
      const { cell, getByRole, lastSheet } = editing(ledger());
      fireEvent.click(cell("A1"));
      fireEvent.click(cell("B2"), { shiftKey: true });
      let copied = "";
      fireEvent.copy(getByRole("grid"), {
        clipboardData: {
          setData: (_type: string, text: string) => {
            copied = text;
          },
        },
      });
      expect(copied).toBe("Design\t100\nSales\t300");

      fireEvent.click(cell("A3"));
      fireEvent.paste(getByRole("grid"), {
        clipboardData: { getData: () => "Platform\t1\nDesign\t=B3*2\n" },
      });
      const rows = lastSheet().rows.map((row) => row.cells);
      expect(rows[2]).toEqual(["Platform", 1]);
      expect(rows[3]?.[0]).toBe("Design");
      expect(rows[3]?.[1]).toMatchObject({ formula: "=B3*2", cached: 2 });
    });

    it("pastes text marked with an apostrophe as text, never as a formula", () => {
      const { cell, getByRole, lastSheet } = editing(ledger());
      fireEvent.click(cell("A3"));
      fireEvent.paste(getByRole("grid"), {
        clipboardData: { getData: () => "'=HYPERLINK(\"x\")\t'+1\n" },
      });
      expect(lastSheet().rows[2]?.cells.slice(0, 2)).toEqual(['=HYPERLINK("x")', "+1"]);
    });

    it("keeps text the editor would read otherwise as text when it is committed unchanged", () => {
      const texts = ["=A1", "TRUE", "007", "'90s", "1e5", " =B2"];
      const block = decodeCanvasSpreadsheetBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: "texts",
        kind: "spreadsheet",
        title: "Texts",
        sheets: [
          {
            sheetId: "texts",
            name: "Texts",
            columns: [
              { id: "text", label: "Text", type: "text" },
              { id: "number", label: "Number", type: "number" },
            ],
            rows: texts.map((text, index) => ({
              id: `r${String(index + 1)}`,
              cells: [text, index === 0 ? 1e21 : null],
            })),
          },
        ],
      });
      const { cell, getByRole, lastSheet } = editing(block);
      const bar = getByRole("combobox", { name: "Formula bar" });
      const shown: string[] = [];
      for (const [index, text] of texts.entries()) {
        fireEvent.click(cell(`A${String(index + 1)}`));
        shown.push((bar as HTMLInputElement).value);
        fireEvent.keyDown(bar, { key: "Enter" });
        expect(lastSheet().rows[index]?.cells[0]).toBe(text);
      }
      expect(shown).toEqual(["'=A1", "'TRUE", "'007", "''90s", "'1e5", "' =B2"]);
      fireEvent.click(cell("B1"));
      expect((bar as HTMLInputElement).value).toBe("1e+21");
      fireEvent.keyDown(bar, { key: "Enter" });
      expect(lastSheet().rows[0]?.cells[1]).toBe(1e21);
    });

    it("resizes a column from the keyboard and keeps its width", () => {
      const { getByRole, lastSheet } = editing(ledger());
      const separator = getByRole("separator", { name: "Resize column B" });
      expect(separator.getAttribute("aria-valuenow")).toBe("120");
      fireEvent.keyDown(separator, { key: "ArrowRight", shiftKey: true });
      expect(lastSheet().columns[1]?.widthPx).toBe(152);
    });
  });
});

describe("a sheet's view, names, and summaries", () => {
  function seats(extra: Readonly<Record<string, unknown>> = {}) {
    return decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "seats",
      kind: "spreadsheet",
      title: "Seats",
      sheets: [
        {
          sheetId: "seats",
          name: "Seats",
          columns: [
            { id: "team", label: "Team", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["North", 120] },
            { id: "r2", cells: ["South", 80] },
            { id: "r3", cells: ["North", 60] },
          ],
        },
      ],
      ...extra,
    });
  }

  function working(block: CanvasSpreadsheetBlock) {
    const updates: CanvasSpreadsheetBlock[] = [];
    const runtime = {
      onUpdateBlock: (next: CanvasBlock) => {
        if (next.kind === "spreadsheet") updates.push(next);
      },
    };
    const view = render(<SpreadsheetBlock block={block} editRuntime={runtime} />);
    const cell = (address: string) => {
      const found = view.container.querySelector<HTMLTableCellElement>(`[data-cell="${address}"]`);
      if (found === null) throw new Error(`expected ${address}`);
      return found;
    };
    const rowNumbers = () =>
      [...view.container.querySelectorAll(".canvas-spreadsheet__grid tbody th")].map(
        (header) => header.textContent,
      );
    const redraw = (next: CanvasSpreadsheetBlock) =>
      view.rerender(<SpreadsheetBlock block={next} editRuntime={runtime} />);
    return { ...view, updates, cell, rowNumbers, redraw };
  }

  it("sorts and filters as a view of the stored rows and edits nothing while it is on", () => {
    const { getByLabelText, getByRole, queryByRole, rowNumbers, updates } = working(seats());
    fireEvent.click(getByRole("button", { name: "Cost" }));
    expect(getByRole("columnheader", { name: /Cost/ })).toHaveAttribute("aria-sort", "ascending");
    // Each row keeps its own number, so the view never hides where a row lives.
    expect(rowNumbers()).toEqual(["3", "2", "1"]);
    // A sort alone keeps every row, so the line says only the order.
    expect(getByRole("status")).toHaveTextContent(
      "Rows sorted by Cost, ascending. Clear the view to edit the sheet.",
    );
    expect(getByRole("combobox", { name: "Formula bar" })).toBeDisabled();

    // The filter is a compact field on the formula bar's row.
    const filter = getByLabelText("Filter rows");
    expect(filter.closest(".canvas-spreadsheet__formula-bar")).not.toBeNull();
    fireEvent.change(filter, { target: { value: "north" } });
    expect(rowNumbers()).toEqual(["3", "1"]);
    expect(getByRole("status")).toHaveTextContent(
      "Showing 2 of 3 rows, sorted by Cost, ascending.",
    );
    fireEvent.click(getByRole("button", { name: "Cost" }));
    expect(rowNumbers()).toEqual(["1", "3"]);

    fireEvent.click(getByRole("button", { name: "Clear view" }));
    expect(rowNumbers()).toEqual(["1", "2", "3"]);
    expect(getByRole("combobox", { name: "Formula bar" })).not.toBeDisabled();
    // With no view applied the line is gone.
    expect(queryByRole("status")).toBeNull();
    expect(updates).toEqual([]);
  });

  it("names the selected cells from the box beside the formula bar, goes to a name, and removes it", () => {
    const { cell, getByLabelText, getByRole, getByText, redraw, updates } = working(seats());
    fireEvent.click(cell("B1"));
    fireEvent.click(cell("B3"), { shiftKey: true });
    const box = getByLabelText("Selected cells");
    expect(box).toHaveValue("B1:B3");

    // An address goes to its cells; a word that is neither an address nor a
    // name a formula could read is refused with the rule.
    fireEvent.change(box, { target: { value: "Net cost" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(getByText(/does not read as a cell such as Q4/)).toBeTruthy();
    expect(updates).toEqual([]);

    fireEvent.change(box, { target: { value: "Costs" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(updates.at(-1)?.names).toEqual([{ name: "Costs", sheetId: "seats", range: "B1:B3" }]);
    const named = updates.at(-1);
    if (named === undefined) throw new Error("expected the named block");
    redraw(named);
    expect(getByLabelText("Selected cells")).toHaveValue("Costs");

    fireEvent.click(cell("A1"));
    expect(getByLabelText("Selected cells")).toHaveValue("A1");
    fireEvent.change(getByLabelText("Selected cells"), { target: { value: "costs" } });
    fireEvent.keyDown(getByLabelText("Selected cells"), { key: "Enter" });
    expect(getByLabelText("Selected cells")).toHaveValue("Costs");

    fireEvent.click(getByRole("button", { name: "Remove the name Costs" }));
    expect(updates.at(-1)).not.toHaveProperty("names");
  });

  it("summarizes a selection under the sheet and removes the summary", () => {
    const { cell, getByRole, redraw, updates } = working(seats());
    fireEvent.click(cell("A1"));
    fireEvent.click(cell("B1"), { shiftKey: true });
    fireEvent.click(getByRole("button", { name: "Summarize" }));
    const summarized = updates.at(-1);
    expect(summarized?.sheets[0].summaries).toMatchObject([
      { groupBy: ["team"], values: [{ columnId: "cost", total: "sum" }] },
    ]);
    if (summarized === undefined) throw new Error("expected the summarized block");
    redraw(summarized);

    const summary = getByRole("region", { name: "Cost by Team" });
    expect(
      [...summary.querySelectorAll("tr")].map((row) =>
        [...row.querySelectorAll("th, td")].map((each) => each.textContent),
      ),
    ).toEqual([
      ["Team", "Total of Cost"],
      ["North", "180"],
      ["South", "80"],
      ["All rows", "260"],
    ]);
    // The sheet's tabs stay with its grid; its summaries follow them.
    expect(
      getByRole("tablist", { name: "Sheets" }).compareDocumentPosition(summary) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Remove the summary Cost by Team" }));
    expect(updates.at(-1)?.sheets[0]).not.toHaveProperty("summaries");
  });

  it("reads a selection in a format of its own, and gives a cell back to its column's", async () => {
    const { cell, findByRole, getByRole, redraw, updates } = working(seats());
    fireEvent.click(cell("B1"));
    fireEvent.click(cell("B2"), { shiftKey: true });
    await userEvent.click(getByRole("button", { name: "Format" }));
    await userEvent.click(await findByRole("menuitem", { name: "Percentage" }));
    const formatted = updates.at(-1);
    expect(formatted?.sheets[0].cellFormats).toEqual([{ range: "B1:B2", format: "percent" }]);
    // The cell keeps what it holds; only how it reads changes.
    expect(formatted?.sheets[0].rows[0]?.cells[1]).toBe(120);
    if (formatted === undefined) throw new Error("expected the formatted block");
    redraw(formatted);
    expect(cell("B1").textContent).toContain("%");
    expect(cell("B3").textContent).not.toContain("%");

    fireEvent.click(cell("B1"));
    await userEvent.click(getByRole("button", { name: "Format" }));
    await userEvent.click(await findByRole("menuitem", { name: /Column/ }));
    expect(updates.at(-1)?.sheets[0].cellFormats).toEqual([{ range: "B2", format: "percent" }]);
  });
});
