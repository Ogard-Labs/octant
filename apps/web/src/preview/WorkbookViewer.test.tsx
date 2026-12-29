import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkbookFrozenPane, WorkbookMergedCells } from "@octant/contracts/previews";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { SheetRangeGrid, WorkbookViewer } from "./WorkbookViewer";
import { buildChunk, buildManifest } from "./previewViewTestModel";

const manifest = buildManifest({ kind: "workbook", displayName: "Costs.xlsx" });

function workbook(frozenPane: WorkbookFrozenPane | undefined, mergedCells?: WorkbookMergedCells) {
  const chunks = [0, 1].map((sequence) =>
    buildChunk({
      kind: "workbook",
      sequence,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: sequence * 500 + 1,
        endRow: (sequence + 1) * 500,
        startColumn: 1,
        endColumn: 4,
      },
      payload: {
        kind: "workbook",
        worksheetName: "Costs",
        rows: Array.from({ length: 500 }, (_, index) => {
          const row = sequence * 500 + index + 1;
          const cells = ["A" + row, "B" + row, "C" + row, "D" + row];
          if (mergedCells && mergedCells !== "unsupported") {
            for (const range of mergedCells) {
              if (row >= range.startRow && row <= range.endRow) {
                cells.fill(
                  "",
                  range.startColumn - 1 + Number(row === range.startRow),
                  range.endColumn,
                );
              }
            }
          }
          return cells;
        }),
        ...(sequence === 0 && frozenPane ? { frozenPane } : {}),
        ...(sequence === 0 && mergedCells ? { mergedCells } : {}),
      },
      isFinal: sequence === 1,
    }),
  );
  return <WorkbookViewer manifest={manifest} chunks={chunks} />;
}

function size(width: number, height = 32) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === "TR" ? height : 320;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, 0, this.classList.contains("rownum") ? 48 : 80, height);
  });
}

it("aligns numbers and cached amounts across windows without reclassifying equal text", () => {
  const chunks = [0, 1].map((sequence) =>
    buildChunk({
      kind: "workbook",
      sequence,
      isFinal: sequence === 1,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: sequence + 1,
        endRow: sequence + 1,
        startColumn: 1,
        endColumn: 3,
      },
      payload: {
        kind: "workbook",
        worksheetName: "Costs",
        ...(sequence === 0
          ? { rows: [[1234, "1,234.51", "1,234.51"]] }
          : {
              rows: [["1,234.51", "1,234.51", "1,234.51"]],
              numericColumns: [[2, [1, 3]]] as const,
              cellDetails: [{ row: 2, column: 3, formula: "A2", result: "cached" as const }],
            }),
      },
    }),
  );
  const { rerender } = render(<WorkbookViewer manifest={manifest} chunks={chunks} />);
  const cells = screen.getAllByRole("gridcell");
  expect(cells.map((cell) => cell.classList.contains("num"))).toEqual([
    true,
    false,
    false,
    true,
    false,
    true,
  ]);
  expect(cells[5]).toHaveAccessibleDescription(/out of date/);
  // A misplaced window must never give its alignment to another row's text.
  rerender(<WorkbookViewer manifest={manifest} chunks={chunks.toReversed()} />);
  for (const cell of screen.getAllByRole("gridcell", { name: "1,234.51" })) {
    expect(cell).not.toHaveClass("num");
  }
});

it("keeps a range while new rows arrive and drops it when an endpoint disappears", async () => {
  const user = userEvent.setup();
  const chunks = [
    ["A1", "B1"],
    ["A2", "B2", "C2"],
  ].map((row, sequence) =>
    buildChunk({
      kind: "workbook",
      sequence,
      isFinal: sequence === 1,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: sequence + 1,
        endRow: sequence + 1,
        startColumn: 1,
        endColumn: row.length,
      },
      payload: { kind: "workbook", worksheetName: "Costs", rows: [row] },
    }),
  );
  const first = <WorkbookViewer manifest={manifest} chunks={chunks.slice(0, 1)} />;
  const complete = <WorkbookViewer manifest={manifest} chunks={chunks} />;
  const { rerender } = render(first);
  const selected = () =>
    screen.getAllByRole("gridcell", { selected: true }).map((cell) => cell.textContent);
  await user.click(screen.getByRole("gridcell", { name: "A1" }));
  await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
  expect(selected()).toEqual(["A1", "B1"]);
  rerender(complete);
  expect(selected()).toEqual(["A1", "B1"]);
  expect(screen.getByRole("gridcell", { name: "B1" })).toHaveFocus();
  await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
  expect(selected()).toEqual(["A1", "B1", "A2", "B2"]);
  rerender(first);
  expect(selected()).toEqual(["B1"]);
  rerender(complete);
  expect(selected()).toEqual(["B1"]);
});

it("takes no typing, no key and no paste in a file preview", async () => {
  size(390);
  const user = userEvent.setup();
  render(workbook(undefined));
  const cell = screen.getByRole("gridcell", { name: "B2" });
  await user.dblClick(cell);
  await user.keyboard("x{Enter}{F2}{Delete}");
  await user.paste("y");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(cell).toHaveTextContent(/^B2$/);
  expect(cell).toHaveFocus();
  expect(screen.getByRole("grid")).toHaveAttribute("aria-readonly", "true");
});

describe("Workbook merged cells", () => {
  afterEach(() => vi.restoreAllMocks());
  const corner = { startRow: 1, startColumn: 1, endRow: 2, endColumn: 2 };
  const middle = { startRow: 499, startColumn: 2, endRow: 514, endColumn: 3 };

  it("keeps one accessible anchor spanning the frozen corner and navigates past it", async () => {
    size(420);
    const user = userEvent.setup();
    render(workbook({ rows: 2, columns: 2 }, [corner]));
    const grid = screen.getByRole("grid");
    const anchor = screen.getByRole("gridcell", { name: "A1" });
    expect(anchor).toHaveAttribute("rowspan", "2");
    expect(anchor).toHaveAttribute("colspan", "2");
    expect(anchor).toHaveAttribute("aria-rowspan", "2");
    expect(anchor).toHaveAttribute("aria-colspan", "2");
    expect(anchor).toHaveAttribute("data-frozen-row", "edge");
    expect(anchor).toHaveAttribute("data-frozen-column", "edge");
    expect(grid.querySelector('[data-cell-coord="1:1"]')).toBeNull();
    expect(screen.getByRole("gridcell", { name: "C2" })).toHaveAttribute("aria-colindex", "4");
    await user.click(anchor);
    expect(screen.getByRole("region", { name: "Cell A1:B2 contents" })).toHaveTextContent("A1");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("gridcell", { name: "C1" })).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowLeft}");
    expect(anchor).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("gridcell", { name: "A3" })).toHaveFocus();
    await user.keyboard("{ArrowRight}{ArrowUp}");
    expect(anchor).toHaveFocus();
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });

  it("selects whole intersecting merges, shrinks to the anchor and keeps one tab stop", async () => {
    size(420);
    const user = userEvent.setup();
    // A1:B2 brings C2:C3 into the selection even though both endpoints are on row 1.
    const adjacent = { startRow: 2, endRow: 3, startColumn: 3, endColumn: 3 };
    render(workbook(undefined, [adjacent, corner]));
    const grid = screen.getByRole("grid");
    const cell = (name: string) => screen.getByRole("gridcell", { name });
    const selected = () =>
      Array.from(grid.querySelectorAll('[aria-selected="true"]'), (el) => el.textContent);
    await user.click(cell("D1"));
    await user.keyboard("{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}");
    expect(cell("A1")).toHaveFocus();
    expect(selected()).toEqual(["A1", "C1", "D1", "C2", "D2", "A3", "B3", "D3"]);
    expect(screen.getByRole("status", { name: "Formula bar" })).toHaveTextContent("A1:D3");
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    await user.tab({ shift: true });
    expect(screen.getByRole("region", { name: "Cell A1 contents" })).toHaveFocus();
    await user.tab();
    expect(cell("A1")).toHaveFocus();
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(selected()).toEqual(["C1", "D1"]);
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(selected()).toEqual(["D1"]);
    await user.click(cell("B3"));
    await user.keyboard("{Shift>}{ArrowUp}{ArrowLeft}{ArrowDown}{/Shift}");
    expect(cell("B3")).toHaveFocus();
    expect(selected()).toEqual(["B3"]);
  });

  it("extends by Shift-click across windows without mounting the rectangle, then collapses on click or navigation", async () => {
    size(420);
    const user = userEvent.setup();
    render(workbook({ rows: 2, columns: 1 }, [middle]));
    const grid = screen.getByRole("grid");
    const cell = (name: string) => screen.getByRole("gridcell", { name });
    const bar = screen.getByRole("status", { name: "Formula bar" });
    await user.click(cell("A1"));
    fireEvent.scroll(screen.getByRole("tabpanel"), { target: { scrollTop: 512 * 32 } });
    await user.keyboard("{Shift>}");
    await user.click(cell("B499"));
    await user.keyboard("{/Shift}");
    expect(bar).toHaveTextContent("A1:C514");
    expect(cell("B499")).toHaveFocus();
    expect(cell("A514")).toHaveAttribute("aria-selected", "true");
    expect(cell("D514")).toHaveAttribute("aria-selected", "false");
    expect(grid.querySelectorAll("tr").length).toBeLessThan(65);
    await user.click(cell("B499"));
    expect(screen.getByRole("gridcell", { selected: true })).toHaveFocus();
    expect(bar).toHaveTextContent("B499:C514");
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(bar).toHaveTextContent("B499:D514");
    await user.keyboard("{Home}");
    expect(screen.getByRole("gridcell", { selected: true })).toBe(cell("A499"));
  });

  it("mounts a whole span across two windows and the overscan boundary, even offscreen with focus", async () => {
    size(420);
    const user = userEvent.setup();
    render(workbook({ rows: 2, columns: 1 }, [middle]));
    const grid = screen.getByRole("grid");
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 512 * 32 } });
    const anchor = screen.getByRole("gridcell", { name: "B499" });
    expect(anchor).toHaveAttribute("rowspan", "16");
    expect(grid.querySelector('[data-cell-coord="513:2"]')).toBeNull();
    await user.click(screen.getByRole("gridcell", { name: "D514" }));
    await user.keyboard("{ArrowLeft}");
    expect(anchor).toHaveFocus();
    expect(screen.getByRole("status", { name: "Formula bar" })).toHaveTextContent("B499:C514");
    fireEvent.scroll(panel, { target: { scrollTop: 920 * 32 } });
    expect(anchor).toHaveFocus();
    expect(screen.getByRole("gridcell", { name: "D514" })).toBeInTheDocument();
    expect(screen.queryByRole("gridcell", { name: "A515" })).toBeNull();
    expect(grid.querySelectorAll("tr").length).toBeLessThan(60);
    await user.keyboard("{PageDown}");
    expect(screen.getByRole("gridcell", { name: "B515" })).toHaveFocus();
    await user.keyboard("{PageUp}");
    expect(screen.getByRole("gridcell", { name: "B499" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("gridcell", { name: "B515" })).toHaveFocus();
  });

  it("redirects a covered selection on refresh without taking focus from another control", async () => {
    size(420);
    const user = userEvent.setup();
    const { rerender } = render(workbook(undefined));
    await user.click(screen.getByRole("gridcell", { name: "B2" }));
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 3200 } });
    rerender(workbook(undefined, [corner]));
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveFocus();
    expect(panel.scrollTop).toBe(3200);
    rerender(workbook(undefined));
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveFocus();
    fireEvent.scroll(panel, { target: { scrollTop: 0 } });
    await user.click(screen.getByRole("gridcell", { name: "B2" }));
    screen.getByRole("tab").focus();
    rerender(workbook(undefined, [corner]));
    expect(screen.getByRole("tab")).toHaveFocus();
    expect(screen.getByRole("gridcell", { selected: true })).toHaveTextContent("A1");
  });

  it("keeps keyboard focus in the formula bar and resets its scroll only when the address changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(workbook(undefined));
    await user.click(screen.getByRole("gridcell", { name: "A1" }));
    await user.tab({ shift: true });
    const contents = screen.getByRole("region", { name: "Cell A1 contents" });
    expect(contents).toHaveFocus();
    contents.scrollTop = 72;
    contents.scrollLeft = 20;
    rerender(workbook(undefined));
    expect(contents.scrollTop).toBe(72);
    rerender(workbook(undefined, [corner]));
    expect(screen.getByRole("region", { name: "Cell A1:B2 contents" })).toHaveFocus();
    expect(contents.scrollTop).toBe(0);
    expect(contents.scrollLeft).toBe(0);
    rerender(workbook(undefined));
    expect(contents).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("gridcell", { selected: true })).toHaveFocus();
  });

  it("keeps cells separate for unsupported layouts, missing rows and spans across frozen edges", () => {
    size(420);
    const { rerender } = render(workbook(undefined, "unsupported"));
    const warning = /merged cells are shown separately/i;
    expect(screen.getByText(warning)).toBeVisible();
    expect(screen.getByRole("gridcell", { name: "B2" })).toBeVisible();
    rerender(workbook(undefined, [{ ...middle, endRow: 1001 }]));
    expect(screen.getByText(warning)).toBeVisible();
    rerender(workbook({ rows: 1, columns: 1 }, [corner]));
    expect(screen.getByText(warning)).toBeVisible();
    expect(screen.getByRole("gridcell", { name: "A1" })).not.toHaveAttribute("rowspan");
    expect(screen.getByRole("grid").querySelector('[data-cell-coord="1:1"]')).toBeVisible();
  });
});

describe("Workbook frozen panes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps a focused row in view when a refresh unfreezes it", async () => {
    size(390);
    const { rerender } = render(workbook({ rows: 1, columns: 0 }));
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 320 } });
    const cell = screen.getByRole("gridcell", { name: "A1" });
    cell.getBoundingClientRect = () =>
      new DOMRect(48, cell.hasAttribute("data-frozen-row") ? 32 : 32 - panel.scrollTop, 80, 32);
    await userEvent.setup().click(cell);
    rerender(workbook(undefined));
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().top).toBe(32);
  });

  it("remembers C1 was visible before B shrank and became frozen", async () => {
    size(560);
    const { rerender } = render(workbook({ rows: 0, columns: 1 }));
    const panel = screen.getByRole("tabpanel");
    const cell = screen.getByRole("gridcell", { name: "C1" });
    panel.scrollLeft = 160;
    let width = 160;
    cell.getBoundingClientRect = () => new DOMRect(128 + width - panel.scrollLeft, 32, 80, 32);
    await userEvent.setup().click(cell);
    expect(cell.getBoundingClientRect().left).toBe(128);
    width = 80;
    rerender(workbook({ rows: 0, columns: 2 }));
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().left).toBe(208);
  });

  it.each([0, 40])(
    "preserves the reading position when unmasking after scrolling %i px from the right edge",
    async (distance) => {
      size(390);
      const rows = [["Item", "", "", "", "", "owner@example.test"]];
      const range = (enabled: boolean) => (
        <FileDisplayMaskContext value={{ enabled }}>
          <SheetRangeGrid name="Budget" firstRow={27} firstColumn={26} rows={rows} />
        </FileDisplayMaskContext>
      );
      const { rerender } = render(range(false));
      const panel = screen.getByRole("grid").parentElement;
      if (!panel) throw new Error("Missing sheet scroller");
      const cell = screen.getByRole("gridcell", { name: "AE27 owner@example.test" });
      cell.getBoundingClientRect = () =>
        new DOMRect(470.375 - panel.scrollLeft, 32, cell.textContent === "••••" ? 80 : 160, 32);
      panel.scrollLeft = 240;
      await userEvent.setup().click(cell);
      rerender(range(true));
      expect(cell).toHaveTextContent("••••");
      // The narrower table clamps scrollLeft. A reader may also scroll away.
      fireEvent.scroll(panel, { target: { scrollLeft: 160 - distance } });
      rerender(range(false));
      expect(cell).toHaveFocus();
      if (distance === 0) expect(cell.getBoundingClientRect().right).toBe(panel.clientWidth);
      else expect(panel.scrollLeft).toBe(160 - distance);
    },
  );

  it.each([40, 80])(
    "respects a manual scroll of %i px behind a widening column",
    async (offset) => {
      size(390);
      const { rerender } = render(workbook({ rows: 1, columns: 1 }));
      const panel = screen.getByRole("tabpanel");
      const cell = screen.getByRole("gridcell", { name: "B1" });
      const header = screen.getByRole("columnheader", { name: "A" });
      let width = 80;
      header.getBoundingClientRect = () => new DOMRect(48, 0, width, 32);
      cell.getBoundingClientRect = () => new DOMRect(48 + width - panel.scrollLeft, 32, 80, 32);
      await userEvent.setup().click(cell);
      fireEvent.scroll(panel, { target: { scrollLeft: offset, scrollTop: 320 } });
      expect(cell.getBoundingClientRect().left).toBe(128 - offset);
      width = 160;
      rerender(workbook({ rows: 1, columns: 1 }));
      expect(cell).toHaveFocus();
      expect(panel.scrollLeft).toBe(offset);
      expect(panel.scrollTop).toBe(320);
    },
  );

  it("keeps the reading position when wider rows release a column during scrolling", async () => {
    size(300, 35);
    let resizeHeader: (() => void) | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly callback: ResizeObserverCallback) {}
        observe(target: Element) {
          if (target.tagName === "TH") resizeHeader = () => this.callback([], this);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    render(workbook({ rows: 0, columns: 1 }));
    const panel = screen.getByRole("tabpanel");
    const cell = screen.getByRole("gridcell", { name: "A1" });
    cell.getBoundingClientRect = () => new DOMRect(48, 35 - panel.scrollTop, 80, 35);
    await userEvent.setup().click(cell);
    expect(cell).toHaveAttribute("data-frozen-column");
    fireEvent.scroll(panel, { target: { scrollTop: 498 * 35 } });
    const header = screen.getByRole("columnheader", { name: "A" });
    header.getBoundingClientRect = () => new DOMRect(48, 0, 270, 35);
    act(() => resizeHeader?.());
    expect(cell).not.toHaveAttribute("data-frozen-column");
    expect(cell).toHaveFocus();
    expect(panel.scrollTop).toBe(498 * 35);
  });

  it("keeps focus visible when a refreshed frozen column widens without changing the count", async () => {
    size(390);
    const { rerender } = render(workbook({ rows: 0, columns: 1 }));
    const panel = screen.getByRole("tabpanel");
    const cell = screen.getByRole("gridcell", { name: "C1" });
    // A grows from 80 to 160 while B shrinks by the same amount.
    panel.scrollLeft = 160;
    cell.getBoundingClientRect = () => new DOMRect(288 - panel.scrollLeft, 32, 80, 32);
    await userEvent.setup().click(cell);
    const header = screen.getByRole("columnheader", { name: "A" });
    header.getBoundingClientRect = () => new DOMRect(48, 0, 160, 32);
    rerender(workbook({ rows: 0, columns: 1 }));
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().left).toBe(208);
  });

  it("keeps keyboard focus visible when the cell is wider than the scrolling area", async () => {
    size(300, 35);
    const user = userEvent.setup();
    const { rerender } = render(workbook({ rows: 1, columns: 1 }));
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 498 * 35 } });
    const first = screen.getByRole("gridcell", { name: "A500" });
    const cell = screen.getByRole("gridcell", { name: "B500" });
    cell.getBoundingClientRect = () =>
      new DOMRect(128 - panel.scrollLeft, 500 * 35 - panel.scrollTop, 220, 35);
    await user.click(first);
    await user.keyboard("{ArrowRight}");
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().top).toBe(70);
    rerender(workbook({ rows: 2, columns: 1 }));
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().top).toBe(105);
    expect(panel.scrollLeft).toBe(0);
    fireEvent.scroll(panel, { target: { scrollLeft: 40 } });
    rerender(workbook({ rows: 1, columns: 1 }));
    expect(panel.scrollLeft).toBe(40);
  });

  it("reveals a focused cell covered by a refreshed pane without following ordinary scrolls", async () => {
    size(390, 35);
    const { rerender } = render(workbook({ rows: 1, columns: 0 }));
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 498 * 35 } });
    const cell = screen.getByRole("gridcell", { name: "A500" });
    cell.getBoundingClientRect = () => new DOMRect(48, 500 * 35 - panel.scrollTop, 80, 35);
    await userEvent.setup().click(cell);
    rerender(workbook({ rows: 2, columns: 0 }));
    expect(cell).toHaveFocus();
    expect(cell.getBoundingClientRect().top).toBe(105);
    fireEvent.scroll(panel, { target: { scrollTop: 700 * 35 } });
    rerender(workbook({ rows: 3, columns: 0 }));
    expect(cell).toHaveFocus();
    expect(panel.scrollTop).toBe(700 * 35);
    cell.blur();
    rerender(workbook({ rows: 4, columns: 0 }));
    expect(cell).not.toHaveFocus();
    expect(panel.scrollTop).toBe(700 * 35);
  });

  it("keeps the same visible rows when a refresh removes the frozen pane", () => {
    size(390, 35);
    const { rerender } = render(workbook({ rows: 1, columns: 0 }));
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 498 * 35 } });
    expect(screen.getByRole("gridcell", { name: "A505" })).toBeInTheDocument();
    rerender(workbook(undefined));
    expect(screen.getByRole("gridcell", { name: "A505" })).toBeInTheDocument();
    expect(panel.scrollTop).toBe(498 * 35);
  });

  it("keeps the frozen rows, labels and one selected cell across windows and a refreshed layout", async () => {
    size(390);
    const user = userEvent.setup();
    const { rerender } = render(workbook({ rows: 2, columns: 2 }));
    const grid = screen.getByRole("grid");
    const corner = screen.getByRole("gridcell", { name: "B2" });
    expect(corner).toHaveStyle({ top: "64px", left: "128px" });
    expect(screen.getByRole("rowheader", { name: "2" })).toHaveStyle({ top: "64px" });
    expect(screen.getByRole("columnheader", { name: "B" })).toHaveStyle({ left: "128px" });
    const panel = screen.getByRole("tabpanel");
    fireEvent.scroll(panel, { target: { scrollTop: 16_000 } });
    expect(screen.queryByRole("gridcell", { name: "B3" })).toBeNull();
    expect(screen.getByRole("gridcell", { name: "B501" })).toHaveStyle({ left: "128px" });
    expect(screen.getByRole("gridcell", { name: "B2" })).toBe(corner);
    await user.click(corner);
    await user.keyboard("{Control>}{End}{/Control}");
    expect(screen.getByRole("gridcell", { name: "D1000" })).toHaveFocus();
    expect(screen.getByRole("gridcell", { name: "B1000" })).toHaveStyle({ left: "128px" });
    expect(screen.getByRole("gridcell", { name: "B2" })).toBe(corner);
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(grid.querySelectorAll("tr").length).toBeLessThan(50);
    await user.keyboard("{Home}");
    expect(screen.getByRole("gridcell", { name: "A1000" })).toHaveFocus();
    rerender(workbook({ rows: 1, columns: 0 }));
    expect(screen.getByRole("gridcell", { name: "A1000" })).toHaveFocus();
    expect(grid.querySelector("[data-frozen-column]")).toBeNull();
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveStyle({ top: "32px" });
    rerender(workbook(undefined));
    expect(grid.querySelector("[data-frozen-row]")).toBeNull();
    expect(screen.getByRole("status", { name: "Formula bar" })).toHaveTextContent("A1000");
  });

  it("sets the frozen edges on whole pixels, so no scrolling text shows between two columns", () => {
    size(560);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, 0, this.classList.contains("rownum") ? 48.4 : 62.4, 36.5);
    });
    render(workbook({ rows: 0, columns: 3 }));
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveStyle({ left: "48px" });
    // Each column starts where the one before it ends when both are drawn on whole pixels.
    expect(screen.getByRole("gridcell", { name: "B1" })).toHaveStyle({ left: "110px" });
    expect(screen.getByRole("gridcell", { name: "C1" })).toHaveStyle({ left: "172px" });
    expect(screen.getByRole("columnheader", { name: "C" })).toHaveStyle({ left: "172px" });
  });

  it("scrolls back to the first moving column without placing it behind the frozen column", async () => {
    size(300);
    const user = userEvent.setup();
    render(workbook({ rows: 0, columns: 1 }));
    const panel = screen.getByRole("tabpanel");
    panel.scrollLeft = 60;
    const first = screen.getByRole("gridcell", { name: "A1" });
    const next = screen.getByRole("gridcell", { name: "B1" });
    next.getBoundingClientRect = () => new DOMRect(128 - panel.scrollLeft, 32, 80, 32);
    await user.click(first);
    await user.keyboard("{ArrowRight}");
    expect(next).toHaveFocus();
    expect(panel.scrollLeft).toBe(0);
    expect(first).toHaveStyle({ left: "48px" });
    expect(first).not.toHaveAttribute("data-frozen-row");
  });

  it("releases only the axis that would cover the scrollable cells and explains unsupported views", () => {
    size(200);
    const { rerender } = render(workbook({ rows: 1, columns: 2 }));
    const grid = screen.getByRole("grid");
    expect(grid.querySelector("[data-frozen-column]")).toBeNull();
    expect(screen.getByText(/frozen columns need more space/i)).toBeVisible();
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveStyle({ top: "32px" });
    rerender(workbook({ rows: 999, columns: 0 }));
    expect(grid.querySelectorAll("tr").length).toBeLessThan(50);
    expect(screen.getByText(/frozen rows need more space/i)).toBeVisible();
    rerender(workbook("unsupported"));
    expect(screen.getByText(/pane layout is unavailable/i)).toBeVisible();
    expect(grid.querySelector("[data-frozen-row]")).toBeNull();
    expect(screen.getByRole("gridcell", { name: "A1" })).toHaveAttribute("tabindex", "0");
  });
});
