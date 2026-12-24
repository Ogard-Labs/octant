import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkbookFrozenPane } from "@octant/contracts/previews";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkbookViewer } from "./WorkbookViewer";
import { buildChunk, buildManifest } from "./previewViewTestModel";

const manifest = buildManifest({ kind: "workbook", displayName: "Costs.xlsx" });

function workbook(frozenPane: WorkbookFrozenPane | undefined) {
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
          return ["A" + row, "B" + row, "C" + row, "D" + row];
        }),
        ...(sequence === 0 && frozenPane ? { frozenPane } : {}),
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
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.tagName === "TR" ? height : 320;
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(0, 0, this.classList.contains("rownum") ? 48 : 80, height);
    },
  );
}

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
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return new DOMRect(0, 0, this.classList.contains("rownum") ? 48.4 : 62.4, 36.5);
      },
    );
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
