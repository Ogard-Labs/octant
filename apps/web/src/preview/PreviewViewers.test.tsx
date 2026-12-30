import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PdfViewer } from "./PdfViewer";
import { TableViewer } from "./TableViewer";
import { WorkbookViewer } from "./WorkbookViewer";
import { DocumentViewer } from "./DocumentViewer";
import { SlidesViewer } from "./SlidesViewer";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { renderPreviewViewer } from "./PreviewRegistry";
import { buildChunk, buildManifest, wordListPreview } from "./previewViewTestModel";

describe("PdfViewer", () => {
  it("renders extracted page text with page navigation", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "pdf",
        sequence: 0,
        descriptor: { kind: "pdf", page: 1 },
        payload: { kind: "pdf", pageText: "Page one body" },
      }),
      buildChunk({
        kind: "pdf",
        sequence: 1,
        descriptor: { kind: "pdf", page: 2 },
        payload: { kind: "pdf", pageText: "Page two body" },
        isFinal: true,
      }),
    ];
    render(<PdfViewer manifest={manifest} chunks={chunks} />);
    expect(screen.getByRole("document", { name: "Page 1 text" })).toHaveTextContent(
      "Page one body",
    );
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("document", { name: "Page 2 text" })).toHaveTextContent(
      "Page two body",
    );
  });

  it("supports keyboard navigation between extracted pages", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "pdf",
        sequence: 0,
        descriptor: { kind: "pdf", page: 1 },
        payload: { kind: "pdf", pageText: "Page one body" },
      }),
      buildChunk({
        kind: "pdf",
        sequence: 1,
        descriptor: { kind: "pdf", page: 2 },
        payload: { kind: "pdf", pageText: "Page two body" },
        isFinal: true,
      }),
    ];
    render(<PdfViewer manifest={manifest} chunks={chunks} />);

    const page = screen.getByRole("document", { name: "Page 1 text" });
    page.focus();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("document", { name: "Page 2 text" })).toHaveFocus();
  });

  it("surfaces the limited-fidelity notice", () => {
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      fidelity: { level: "limited", notice: "Text extraction only." },
    });
    render(<PdfViewer manifest={manifest} chunks={[]} />);
    expect(screen.getByText("Text extraction only.")).toBeInTheDocument();
  });

  it("renders an empty state when no pages were extracted", () => {
    const manifest = buildManifest({ kind: "pdf", displayName: "empty.pdf" });
    render(<PdfViewer manifest={manifest} chunks={[]} />);
    expect(screen.getByText("No pages extracted.")).toBeInTheDocument();
  });
});

describe("TableViewer", () => {
  it("keeps one keyboard entry point when a refreshed table loses rows and columns", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "table", displayName: "data.csv" });
    const table = (rows: string[][]) => (
      <TableViewer
        manifest={manifest}
        chunks={[
          buildChunk({
            kind: "table",
            sequence: 0,
            isFinal: true,
            descriptor: { kind: "table", startRow: 1, endRow: rows.length },
            payload: { kind: "table", delimiter: ",", rows },
          }),
        ]}
      />
    );
    const { rerender } = render(
      table([
        ["A", "B"],
        ["X", "Y"],
        ["1", "2"],
      ]),
    );
    await user.click(screen.getByRole("cell", { name: "2" }));
    rerender(table([["A"], ["X"]]));
    expect(screen.getByRole("cell", { name: "X" })).toHaveAttribute("tabindex", "0");
    rerender(
      table([
        ["A", "B"],
        ["X", "Y"],
        ["1", "2"],
      ]),
    );
    expect(screen.getByRole("cell", { name: "X" })).toHaveAttribute("tabindex", "0");
  });

  it("counts the rows under the header and lines numbers up on the right", () => {
    const rows = [
      ["Month", "Revenue"],
      ["July", "1,320,000"],
      ["August", "990"],
    ];
    render(
      <TableViewer
        manifest={buildManifest({ kind: "table", displayName: "months.csv" })}
        chunks={[
          buildChunk({
            kind: "table",
            sequence: 0,
            isFinal: true,
            descriptor: { kind: "table", startRow: 1, endRow: rows.length },
            payload: { kind: "table", delimiter: ",", rows },
          }),
        ]}
      />,
    );

    expect(screen.getByText("2 rows")).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Revenue" })).toHaveClass(
      "preview-table__number",
    );
    expect(screen.getByRole("cell", { name: "990" })).toHaveClass("preview-table__number");
    expect(screen.getByRole("cell", { name: "July" })).not.toHaveClass("preview-table__number");
  });

  it("renders the row grid with sticky-header column labels", () => {
    const manifest = buildManifest({
      kind: "table",
      displayName: "data.csv",
      bounds: { rows: 3, columns: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "table",
        sequence: 0,
        descriptor: { kind: "table", startRow: 1, endRow: 3 },
        payload: {
          kind: "table",
          rows: [
            ["name", "age"],
            ["Ada", "36"],
            ["Grace", "85"],
          ],
          delimiter: ",",
        },
        isFinal: true,
      }),
    ];
    render(<TableViewer manifest={manifest} chunks={chunks} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "name" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Ada" })).toBeInTheDocument();
    expect(screen.getByText("CSV")).toBeInTheDocument();
  });

  it("renders an empty state when no rows were parsed", () => {
    const manifest = buildManifest({ kind: "table", displayName: "empty.csv" });
    render(<TableViewer manifest={manifest} chunks={[]} />);
    expect(screen.getByText("No rows parsed.")).toBeInTheDocument();
  });

  it("moves roving focus across header and body cells with arrow keys", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "table",
      displayName: "data.csv",
      bounds: { rows: 3, columns: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "table",
        sequence: 0,
        descriptor: { kind: "table", startRow: 1, endRow: 3 },
        payload: {
          kind: "table",
          rows: [
            ["name", "age"],
            ["Ada", "36"],
            ["Grace", "85"],
          ],
          delimiter: ",",
        },
        isFinal: true,
      }),
    ];
    render(<TableViewer manifest={manifest} chunks={chunks} />);

    const headerCell = screen.getByRole("columnheader", { name: "name" });
    headerCell.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("cell", { name: "Ada" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("cell", { name: "36" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("cell", { name: "85" })).toHaveFocus();
  });
});

describe("WorkbookViewer", () => {
  it("renders worksheet tabs and the active worksheet grid", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "workbook",
      displayName: "sheet.xlsx",
      bounds: { worksheets: 2, rows: 2, columns: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "workbook",
        sequence: 0,
        descriptor: {
          kind: "workbook",
          worksheet: 1,
          startRow: 1,
          endRow: 2,
          startColumn: 1,
          endColumn: 2,
        },
        payload: {
          kind: "workbook",
          worksheetName: "First",
          rows: [
            ["a", "b"],
            ["1", "2"],
          ],
        },
      }),
      buildChunk({
        kind: "workbook",
        sequence: 1,
        descriptor: {
          kind: "workbook",
          worksheet: 2,
          startRow: 1,
          endRow: 2,
          startColumn: 1,
          endColumn: 1,
        },
        payload: { kind: "workbook", worksheetName: "Second", rows: [["x"], ["y"]] },
        isFinal: true,
      }),
    ];
    render(<WorkbookViewer manifest={manifest} chunks={chunks} />);
    expect(screen.getByRole("tab", { name: "First" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("gridcell", { name: "a" })).toBeInTheDocument();
    expect(screen.getByRole("gridcell", { name: "1" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Second" }));
    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("gridcell", { name: "x" })).toBeInTheDocument();
    expect(screen.getByRole("gridcell", { name: "y" })).toBeInTheDocument();
  });

  it("shows coordinates and inert formulas with their actual stored status as the selected cell changes", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "workbook", displayName: "review.xlsx" });
    const chunks = [
      buildChunk({
        kind: "workbook",
        sequence: 0,
        descriptor: {
          kind: "workbook",
          worksheet: 1,
          startRow: 1,
          endRow: 3,
          startColumn: 1,
          endColumn: 27,
        },
        payload: {
          kind: "workbook",
          worksheetName: "Review",
          rows: [
            ["Label", 0],
            ["", ""],
            ["#N/A", "#DIV/0!", ...Array<string>(24).fill(""), false],
          ],
          cellDetails: [
            { row: 1, column: 2, formula: "B9-42", result: "cached" },
            { row: 2, column: 2, formula: 'HYPERLINK("https://example.test")', result: "missing" },
            { row: 3, column: 1, result: "error" },
            { row: 3, column: 2, formula: "1/0", result: "error" },
            { row: 3, column: 27, formula: null, result: "cached" },
          ],
        },
        isFinal: true,
      }),
    ];
    render(<WorkbookViewer manifest={manifest} chunks={chunks} />);
    const bar = screen.getByRole("status", { name: "Formula bar" });
    expect(screen.getByRole("columnheader", { name: "AA" })).toBeVisible();
    expect(screen.getByRole("rowheader", { name: "1" })).toBeVisible();
    expect(screen.getByRole("grid")).toHaveAttribute("aria-readonly", "true");
    expect(screen.getByRole("gridcell", { name: "Label" })).toHaveAttribute("tabindex", "0");
    expect(bar).toHaveTextContent(/A1.*Label/);
    await user.click(screen.getByRole("gridcell", { name: "0" }));
    expect(bar).toHaveTextContent(/B1.*=B9-42.*Cached result 0/);
    await user.keyboard("{ArrowDown}");
    expect(bar).toHaveTextContent(/B2.*=HYPERLINK.*No cached result/);
    expect(screen.queryByRole("link")).toBeNull();
    await user.keyboard("{ArrowDown}");
    expect(bar).toHaveTextContent(/B3.*=1\/0.*Cached error #DIV\/0!/);
    await user.keyboard("{Home}");
    expect(bar).toHaveTextContent(/A3.*Cell error #N\/A/);
    await user.keyboard("{End}");
    expect(bar).toHaveTextContent(/AA3.*Formula unavailable.*Cached result FALSE/);
    expect(screen.getByRole("gridcell", { selected: true })).toHaveFocus();
    await user.keyboard("{Control>}{Home}{/Control}");
    expect(screen.getByRole("gridcell", { name: "Label" })).toHaveFocus();
    await user.keyboard("{PageDown}{ArrowUp}");
    expect(bar).toHaveTextContent(/A2.*Empty cell/);
    await user.keyboard("{PageUp}{Control>}{End}{/Control}");
    expect(screen.getByRole("gridcell", { name: "FALSE" })).toHaveFocus();
  });

  it("keeps dates, uncertain serials and cached date formulas readable by keyboard and on refresh", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "workbook", displayName: "dates.xlsx" });
    const workbook = (date: string) => (
      <WorkbookViewer
        manifest={manifest}
        chunks={[
          buildChunk({
            kind: "workbook",
            sequence: 0,
            descriptor: {
              kind: "workbook",
              worksheet: 1,
              startRow: 1,
              endRow: 1,
              startColumn: 1,
              endColumn: 3,
            },
            payload: {
              kind: "workbook",
              worksheetName: "Schedule",
              rows: [["1900-03-01", "60 (invalid Excel leap day)", date]],
              cellDetails: [{ row: 1, column: 3, result: "cached", formula: "A1+1.5" }],
            },
            isFinal: true,
          }),
        ]}
      />
    );
    const { rerender } = render(workbook("1900-03-02 12:00:00"));
    const bar = screen.getByRole("status", { name: "Formula bar" });
    await user.click(screen.getByRole("gridcell", { name: "1900-03-01" }));
    expect(bar).toHaveTextContent(/A1.*1900-03-01/);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("gridcell", { name: "60 (invalid Excel leap day)" })).toHaveFocus();
    expect(bar).toHaveTextContent(/B1.*60 \(invalid Excel leap day\)/);
    await user.keyboard("{ArrowRight}");
    expect(
      screen.getByRole("gridcell", { name: "1900-03-02 12:00:00" }),
    ).toHaveAccessibleDescription(/Cached result.*may be out of date/);
    expect(bar).toHaveTextContent(/C1.*=A1\+1.5.*Cached result 1900-03-02 12:00:00/);
    rerender(workbook("1904-03-02 12:00:00"));
    expect(screen.getByRole("gridcell", { name: "1904-03-02 12:00:00" })).toHaveFocus();
    expect(bar).toHaveTextContent(/C1.*Cached result 1904-03-02 12:00:00/);
  });

  it("lets the keyboard reach and scroll long formula text and return to the selected cell", async () => {
    const user = userEvent.setup();
    const formula = Array<string>(21).fill("1").join("+\n");
    render(
      <WorkbookViewer
        manifest={buildManifest({ kind: "workbook", displayName: "long.xlsx" })}
        chunks={[
          buildChunk({
            kind: "workbook",
            sequence: 0,
            descriptor: {
              kind: "workbook",
              worksheet: 1,
              startRow: 1,
              endRow: 1,
              startColumn: 1,
              endColumn: 1,
            },
            payload: {
              kind: "workbook",
              worksheetName: "Long",
              rows: [[21]],
              cellDetails: [{ row: 1, column: 1, formula, result: "cached" }],
            },
            isFinal: true,
          }),
        ]}
      />,
    );
    const cell = screen.getByRole("gridcell");
    await user.click(cell);
    await user.tab({ shift: true });
    const contents = screen.getByRole("region", { name: "Cell A1 contents" });
    expect(contents).toHaveFocus();
    expect(contents.textContent).toContain(formula);
    expect(contents).toHaveTextContent("Cached result 21");
    await user.keyboard("{End}");
    await user.tab();
    expect(cell).toHaveFocus();
  });

  it("keeps one tab stop and a formula's absolute address across long row windows", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "workbook", displayName: "long.xlsx" });
    const view = (total: number) => (
      <WorkbookViewer
        manifest={manifest}
        chunks={[
          buildChunk({
            kind: "workbook",
            sequence: 0,
            descriptor: {
              kind: "workbook",
              worksheet: 1,
              startRow: 1,
              endRow: 500,
              startColumn: 1,
              endColumn: 1,
            },
            payload: {
              kind: "workbook",
              worksheetName: "Ledger",
              rows: Array.from({ length: 500 }, (_, index) => [index + 1]),
            },
          }),
          buildChunk({
            kind: "workbook",
            sequence: 1,
            descriptor: {
              kind: "workbook",
              worksheet: 1,
              startRow: 501,
              endRow: 501,
              startColumn: 1,
              endColumn: 1,
            },
            payload: {
              kind: "workbook",
              worksheetName: "Ledger",
              rows: [[total]],
              cellDetails: [{ row: 501, column: 1, formula: "SUM(A1:A500)", result: "cached" }],
            },
            isFinal: true,
          }),
        ]}
      />
    );
    const { rerender } = render(view(125250));
    await user.click(screen.getByRole("gridcell", { name: "1" }));
    await user.keyboard("{Meta>}{End}{/Meta}");
    const bar = screen.getByRole("status", { name: "Formula bar" });
    expect(bar).toHaveTextContent(/A501.*=SUM.*Cached result 125250/);
    expect(screen.getByRole("gridcell", { selected: true })).toHaveFocus();
    screen.getByRole("tab").focus();
    rerender(view(125251));
    expect(screen.getByRole("tab")).toHaveFocus();
    expect(bar).toHaveTextContent(/A501.*=SUM.*Cached result 125251/);
    expect(screen.getAllByRole("gridcell").filter((cell) => cell.tabIndex === 0)).toEqual([
      screen.getByRole("gridcell", { selected: true }),
    ]);
  });

  it("supports keyboard navigation between worksheet tabs and exposes a tab panel", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "workbook",
      displayName: "sheet.xlsx",
      bounds: { worksheets: 2, rows: 1, columns: 1 },
    });
    const chunks = [
      buildChunk({
        kind: "workbook",
        sequence: 0,
        descriptor: {
          kind: "workbook",
          worksheet: 1,
          startRow: 1,
          endRow: 1,
          startColumn: 1,
          endColumn: 1,
        },
        payload: { kind: "workbook", worksheetName: "First", rows: [["a"]] },
      }),
      buildChunk({
        kind: "workbook",
        sequence: 1,
        descriptor: {
          kind: "workbook",
          worksheet: 2,
          startRow: 1,
          endRow: 1,
          startColumn: 1,
          endColumn: 1,
        },
        payload: { kind: "workbook", worksheetName: "Second", rows: [["b"]] },
        isFinal: true,
      }),
    ];
    render(<WorkbookViewer manifest={manifest} chunks={chunks} />);

    const first = screen.getByRole("tab", { name: "First" });
    first.focus();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Second" })).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "Second" })).toBeInTheDocument();
  });
});

describe("DocumentViewer", () => {
  it("keeps Word values, marker styles and sparse levels through a partial or reordered read", () => {
    const { manifest, chunks } = wordListPreview();
    const { rerender } = render(<DocumentViewer manifest={manifest} chunks={chunks.slice(4)} />);
    const continuation = () => screen.getByText("Agree on owners");
    expect(continuation().closest("ol")).toHaveAttribute("start", "6");
    rerender(<DocumentViewer manifest={manifest} chunks={chunks.reverse()} />);
    expect(continuation()).toHaveAttribute("data-paragraph", "4");
    expect(continuation().closest("ol")).toHaveAttribute("start", "6");
    expect(screen.getByText("Check totals").closest("li")).toHaveAttribute("value", "5");
    const child = screen.getByText("Confirm availability").closest("li");
    expect(child).toHaveStyle({ listStyleType: "lower-alpha" });
    expect(child).toHaveAttribute("data-punctuation", ")");
    expect(child).toHaveAttribute("aria-level", "2");
    const restart = screen.getByText("Review the checklist").closest("li");
    expect(restart).toHaveStyle({ listStyleType: "upper-roman" });
    expect(restart).toHaveAttribute("value", "1");
    const sparse = screen.getByText("Note the revised date").closest("li");
    expect(sparse).toHaveAttribute("aria-level", "3");
    expect(sparse?.parentElement?.parentElement).toBe(screen.getByRole("article"));
    expect(screen.getByText("Follow up").closest("ul")).not.toHaveAttribute("start");
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("renders Word headings, nested lists and table headers in reading order with keyboard access", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "document", displayName: "report.docx" });
    const items = [
      ["Annual review", { kind: "heading", level: 2 }],
      ["Check dates", { kind: "list", id: 7, level: 0, ordered: true }],
      ["June", { kind: "list", id: 7, level: 1, ordered: false }],
      ["Check totals", { kind: "list", id: 7, level: 0, ordered: true }],
      ["Month", { kind: "cell", table: 1, row: 1, column: 1, header: true }],
      ["Total", { kind: "cell", table: 1, row: 1, column: 2, header: true }],
      ["June", { kind: "cell", table: 1, row: 2, column: 1, header: false }],
      ["Final", { kind: "cell", table: 1, row: 2, column: 1, header: false }],
      ["42", { kind: "cell", table: 1, row: 2, column: 2, header: false }],
      ["<img src='untrusted'>", undefined],
    ] as const;
    const chunks = items.map(([text, structure], blockIndex) =>
      buildChunk({
        kind: "document",
        sequence: blockIndex,
        descriptor: { kind: "document", blockIndex },
        payload: { kind: "document", text, ...(structure ? { structure } : {}) },
      }),
    );
    render(<DocumentViewer manifest={manifest} chunks={chunks.reverse()} />);
    const article = screen.getByRole("article");
    expect(within(article).getByRole("heading", { name: "Annual review", level: 2 })).toBeVisible();
    const [ordered, unordered] = within(article).getAllByRole("list");
    expect(ordered?.tagName).toBe("OL");
    expect(ordered?.children).toHaveLength(2);
    expect(unordered?.tagName).toBe("UL");
    expect(unordered?.parentElement).toBe(ordered?.firstElementChild);
    expect(within(article).getAllByRole("listitem")).toHaveLength(3);
    const table = screen.getByRole("table", { name: "Table 1" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("columnheader", { name: "Total" })).toHaveAttribute(
      "scope",
      "col",
    );
    expect(within(table).getByRole("cell", { name: "June Final" }).children).toHaveLength(2);
    expect(within(table).getByRole("cell", { name: "42" })).toBeVisible();
    expect(article.lastElementChild).toHaveTextContent("<img src='untrusted'>");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Limited-fidelity preview.");
    await user.tab();
    expect(screen.getByRole("region", { name: "Table 1 contents" })).toHaveFocus();
  });

  it("renders paragraph blocks in document order", () => {
    const manifest = buildManifest({
      kind: "document",
      displayName: "doc.docx",
      bounds: { blocks: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "document",
        sequence: 0,
        descriptor: { kind: "document", blockIndex: 0 },
        payload: { kind: "document", text: "Title" },
      }),
      buildChunk({
        kind: "document",
        sequence: 1,
        descriptor: { kind: "document", blockIndex: 1 },
        payload: { kind: "document", text: "Body paragraph." },
        isFinal: true,
      }),
    ];
    render(<DocumentViewer manifest={manifest} chunks={chunks} />);
    const blocks = screen.getAllByText(/Title|Body paragraph\./);
    expect(blocks).toHaveLength(2);
  });
});

describe("SlidesViewer", () => {
  it("interleaves named tables with text and keeps arrow keys available to scroll them", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "slides", displayName: "review.pptx" });
    const slideText =
      "Review\nBefore\nItem\nCost\nMay\nJune\n42\nFinal\nBetween\n<img src='unknown'>\nAfter";
    function cell(text: string) {
      const startOffset = slideText.indexOf(text);
      return { startOffset, endOffset: startOffset + text.length };
    }
    const blank = { startOffset: cell("May").endOffset, endOffset: cell("May").endOffset };
    const chunks = [
      buildChunk({
        kind: "slides",
        sequence: 0,
        descriptor: { kind: "slides", slide: 1 },
        payload: {
          kind: "slides",
          slideText,
          speakerNotes: "Check totals",
          tables: [
            {
              headerRow: true,
              headerColumn: true,
              rows: [
                [cell("Item"), cell("Cost")],
                [cell("May"), blank],
                [cell("June"), cell("42\nFinal")],
              ],
            },
            { headerRow: false, headerColumn: false, rows: [[cell("<img src='unknown'>")]] },
          ],
        },
      }),
      buildChunk({
        kind: "slides",
        sequence: 1,
        descriptor: { kind: "slides", slide: 2 },
        payload: { kind: "slides", slideText: "Summary\nPlain text" },
        isFinal: true,
      }),
    ];
    render(<SlidesViewer manifest={manifest} chunks={chunks} />);
    const slide = screen.getByRole("document", { name: "Slide 1 text" });
    const first = screen.getByRole("table", { name: "Table 1" });
    const second = screen.getByRole("table", { name: "Table 2" });
    expect(Array.from(slide.children, (node) => node.textContent)).toEqual([
      "Review",
      "Before",
      "ItemCostMayJune42\nFinal",
      "Between",
      "<img src='unknown'>",
      "After",
    ]);
    expect(within(first).getAllByRole("row")).toHaveLength(3);
    expect(within(first).getByRole("columnheader", { name: "Cost" })).toHaveAttribute(
      "scope",
      "col",
    );
    expect(within(first).getByRole("rowheader", { name: "May" })).toHaveAttribute("scope", "row");
    expect(within(first).getByRole("cell", { name: "" })).toBeEmptyDOMElement();
    expect(within(first).getByRole("cell", { name: "42\nFinal" })).toBeVisible();
    expect(within(second).getByRole("cell")).toHaveTextContent("<img src='unknown'>");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("region", { name: "Speaker notes" })).toHaveTextContent("Check totals");
    expect(screen.getByRole("status")).toHaveTextContent("Limited-fidelity preview.");
    slide.focus();
    await user.tab();
    await user.keyboard("{ArrowRight}{ArrowDown}");
    expect(screen.getByRole("region", { name: "Table 1 contents" })).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("document", { name: "Slide 2 text" })).toHaveFocus();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Plain text")).toBeVisible();
  });

  it("starts the next slide's table at its first column after horizontal scrolling", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "slides", displayName: "review.pptx" });
    const chunks = [1, 2].map((slide) =>
      buildChunk({
        kind: "slides",
        sequence: slide - 1,
        descriptor: { kind: "slides", slide },
        payload: {
          kind: "slides",
          slideText: `Slide ${slide}\nItem\nCost`,
          tables: [
            {
              headerRow: true,
              headerColumn: false,
              rows: [
                [
                  { startOffset: 8, endOffset: 12 },
                  { startOffset: 13, endOffset: 17 },
                ],
              ],
            },
          ],
        },
        isFinal: slide === 2,
      }),
    );
    render(<SlidesViewer manifest={manifest} chunks={chunks} />);
    const first = screen.getByRole("region", { name: "Table 1 contents" });
    first.focus();
    first.scrollLeft = 120;
    await user.tab({ shift: true });
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("document", { name: "Slide 2 text" })).toHaveFocus();
    expect(screen.getByRole("region", { name: "Table 1 contents" }).scrollLeft).toBe(0);
  });

  it("renders slide title and body with slide navigation", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "slides",
      displayName: "deck.pptx",
      bounds: { slides: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "slides",
        sequence: 0,
        descriptor: { kind: "slides", slide: 1 },
        payload: {
          kind: "slides",
          slideText: "Intro\nfirst bullet",
          speakerNotes: "Explain the assumptions",
        },
      }),
      buildChunk({
        kind: "slides",
        sequence: 1,
        descriptor: { kind: "slides", slide: 2 },
        payload: { kind: "slides", slideText: "Demo\nstep one" },
        isFinal: true,
      }),
    ];
    render(<SlidesViewer manifest={manifest} chunks={chunks} />);
    expect(screen.getByRole("heading", { name: "Intro" })).toBeInTheDocument();
    expect(screen.getByText("first bullet")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Speaker notes" })).toHaveTextContent(
      "Explain the assumptions",
    );
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(screen.getByRole("heading", { name: "Demo" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Speaker notes" })).toBeNull();
  });

  it("supports keyboard navigation between slides", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({
      kind: "slides",
      displayName: "deck.pptx",
      bounds: { slides: 2 },
    });
    const chunks = [
      buildChunk({
        kind: "slides",
        sequence: 0,
        descriptor: { kind: "slides", slide: 1 },
        payload: { kind: "slides", slideText: "Intro\nfirst bullet" },
      }),
      buildChunk({
        kind: "slides",
        sequence: 1,
        descriptor: { kind: "slides", slide: 2 },
        payload: { kind: "slides", slideText: "Demo\nstep one" },
        isFinal: true,
      }),
    ];
    render(<SlidesViewer manifest={manifest} chunks={chunks} />);

    const first = screen.getByRole("document", { name: "Slide 1 text" });
    first.focus();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("document", { name: "Slide 2 text" })).toHaveFocus();
  });
});

describe("renderPreviewViewer", () => {
  it("dispatches to the PDF viewer for pdf kind", () => {
    const manifest = buildManifest({ kind: "pdf", displayName: "report.pdf" });
    const chunks = [
      buildChunk({
        kind: "pdf",
        sequence: 0,
        descriptor: { kind: "pdf", page: 1 },
        payload: { kind: "pdf", pageText: "body" },
        isFinal: true,
      }),
    ];
    const { container } = render(<>{renderPreviewViewer({ manifest, chunks })}</>);
    expect(container.querySelector(".preview-pdf__page")).toBeInTheDocument();
  });

  it("renders an honest unsupported state for unknown kinds", () => {
    const manifest = buildManifest({ kind: "unsupported", displayName: "blob.bin" });
    const { container } = render(<>{renderPreviewViewer({ manifest, chunks: [] })}</>);
    expect(container.querySelector(".preview-empty")).toBeInTheDocument();
  });

  it("projects a sensitive filename even when the first-party viewer is disabled", () => {
    const manifest = buildManifest({ kind: "document", displayName: "Ada@example.com.docx" });
    const preview = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        {renderPreviewViewer({
          manifest,
          chunks: [],
          effectivePlugins: new Map([["preview-viewers", false]]),
        })}
      </FileDisplayMaskContext>
    );
    const mounted = render(preview(true));
    expect(screen.getByRole("heading")).toHaveTextContent("••••");
    expect(mounted.container.innerHTML).not.toContain("Ada");
    mounted.rerender(preview(false));
    expect(screen.getByRole("heading")).toHaveTextContent("Ada@example.com.docx");
  });

  it("renders structured formats as unsupported when the preview-viewers plugin is not effective", () => {
    const manifest = buildManifest({ kind: "pdf", displayName: "report.pdf" });
    const { container } = render(
      <>
        {renderPreviewViewer({
          manifest,
          chunks: [],
          effectivePlugins: new Map([["preview-viewers", false]]),
        })}
      </>,
    );
    expect(container.querySelector(".preview-empty")).toBeInTheDocument();
    expect(container.querySelector(".preview-pdf__page")).not.toBeInTheDocument();
  });

  it("renders HTML inside a strictly sandboxed iframe and SVG through img in Work previews", () => {
    const htmlManifest = buildManifest({
      kind: "text",
      displayName: "page.html",
    });
    const htmlChunks = [
      buildChunk({
        kind: "text",
        sequence: 0,
        descriptor: { kind: "text", startLine: 1, endLine: 1 },
        payload: {
          kind: "text",
          text: "<h1>Work HTML</h1><script>alert(1)</script>",
          encoding: "utf-8",
        },
        isFinal: true,
      }),
    ];
    const htmlView = render(
      <>{renderPreviewViewer({ manifest: htmlManifest, chunks: htmlChunks })}</>,
    );
    const frame = screen.getByTitle("HTML preview of page.html");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>Work HTML</h1>");
    htmlView.unmount();

    const commentedHeadManifest = buildManifest({
      kind: "text",
      displayName: "commented.html",
    });
    const commentedHeadChunks = [
      buildChunk({
        kind: "text",
        sequence: 0,
        descriptor: { kind: "text", startLine: 1, endLine: 1 },
        payload: {
          kind: "text",
          text: '<!-- <head> --><img src="/secret.png">',
          encoding: "utf-8",
        },
        isFinal: true,
      }),
    ];
    const commentedView = render(
      <>{renderPreviewViewer({ manifest: commentedHeadManifest, chunks: commentedHeadChunks })}</>,
    );
    const commentedSrcDoc = screen
      .getByTitle("HTML preview of commented.html")
      .getAttribute("srcdoc");
    expect(commentedSrcDoc).toMatch(
      /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="[^"]+"><!-- <head> -->/,
    );
    commentedView.unmount();

    const svgManifest = buildManifest({
      kind: "text",
      displayName: "diagram.svg",
    });
    const svgChunks = [
      buildChunk({
        kind: "text",
        sequence: 0,
        descriptor: { kind: "text", startLine: 1, endLine: 1 },
        payload: {
          kind: "text",
          text: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          encoding: "utf-8",
        },
        isFinal: true,
      }),
    ];
    const svgView = render(
      <>{renderPreviewViewer({ manifest: svgManifest, chunks: svgChunks })}</>,
    );
    const img = screen.getByRole("img", { name: "diagram.svg" });
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(svgView.container.querySelector("script")).toBeNull();
    svgView.unmount();
  });
});
