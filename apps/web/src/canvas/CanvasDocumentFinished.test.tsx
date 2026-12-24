import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { describe, expect, it, vi } from "vitest";
import { CanvasDocument } from "./CanvasDocument";
import { canvasFixture } from "./test-fixtures";

const v = CANVAS_SCHEMA_VERSION;

function finished(
  blocks: ReadonlyArray<unknown>,
  document?: CanvasDefinition["document"],
): CanvasDefinition {
  return decodeCanvasDefinition({
    ...canvasFixture,
    schemaVersion: v,
    title: "Quarterly review",
    blocks,
    ...(document === undefined ? {} : { document }),
  });
}

const blocks = [
  { blockId: "summary", schemaVersion: v, kind: "heading", level: 2, text: "Summary" },
  {
    blockId: "intro",
    schemaVersion: v,
    kind: "rich-text",
    text: "Signups grew ([the chart](#block-growth)).[^fx]\n\n[^fx]: At constant rates.",
  },
  { blockId: "detail", schemaVersion: v, kind: "heading", level: 3, text: "Detail" },
  {
    blockId: "growth",
    schemaVersion: v,
    kind: "chart",
    chartType: "line",
    title: "Signups rose every quarter",
    series: [
      {
        seriesId: "s",
        label: "Signups",
        points: [
          { x: "Q1", y: 3 },
          { x: "Q2", y: 5 },
        ],
      },
    ],
    figure: { caption: "Signups by quarter" },
  },
  {
    blockId: "steps",
    schemaVersion: v,
    kind: "pseudocode",
    code: 'if total > 10 then return "done" // finished',
  },
];

describe("a finished document", () => {
  it("draws its header: subtitle, byline and date, and a status badge", () => {
    render(
      <CanvasDocument
        definition={finished(blocks, {
          subtitle: "What changed and what we do next",
          byline: "Finance",
          date: "2026-10-04",
          status: { label: "Draft", tone: "info" },
        })}
      />,
    );
    const header = screen.getByRole("heading", {
      level: 1,
      name: "Quarterly review",
    }).parentElement;
    if (header === null) throw new Error("The title has no header.");
    expect(within(header).getByText("What changed and what we do next")).toBeVisible();
    expect(within(header).getByText("Finance · 4 October 2026")).toBeVisible();
    expect(within(header).getByText("Draft")).toHaveClass("canvas-view__status", "badge");
  });

  it("begins with a contents list linked to each heading's section", () => {
    render(<CanvasDocument definition={finished(blocks, { contents: true })} />);
    const contents = screen.getByRole("navigation", { name: "Contents" });
    const links = within(contents).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Summary", "#block-summary"],
      ["Detail", "#block-detail"],
    ]);
    expect(document.getElementById("block-detail")).not.toBeNull();
  });

  it("captions a numbered figure and reads a reference to it as its number", () => {
    render(<CanvasDocument definition={finished(blocks)} />);
    const figure = document.getElementById("block-growth");
    if (figure === null) throw new Error("The chart has no anchor.");
    expect(figure).toHaveAccessibleDescription("Figure 1. Signups by quarter");
    const reference = screen.getByRole("link", { name: "Figure 1" });
    expect(reference).toHaveAttribute("href", "#block-growth");
    expect(reference).toHaveClass("canvas-cross-reference");
    expect(screen.queryByText(/the chart/u)).toBeNull();
  });

  it("raises each footnote call and sets the notes at the end of the document", () => {
    render(<CanvasDocument definition={finished(blocks)} />);
    const call = screen.getByRole("link", { name: "1" });
    expect(call).toHaveAttribute("href", "#footnote-1");
    expect(call.closest("sup")).not.toBeNull();
    const notes = screen.getByRole("region", { name: "Notes" });
    expect(within(notes).getByText("At constant rates.")).toBeVisible();
    expect(screen.queryByText(/\[\^fx\]/u)).toBeNull();
  });

  it("colours pseudocode by kind without losing a character", () => {
    const { container } = render(<CanvasDocument definition={finished(blocks)} />);
    const code = container.querySelector("[data-block-kind='pseudocode'] code");
    expect(code?.textContent).toBe('if total > 10 then return "done" // finished');
    expect(
      [...(code?.querySelectorAll("span") ?? [])].map((span) => [span.className, span.textContent]),
    ).toEqual([
      ["canvas-pseudocode__keyword", "if"],
      ["canvas-pseudocode__number", "10"],
      ["canvas-pseudocode__keyword", "then"],
      ["canvas-pseudocode__keyword", "return"],
      ["canvas-pseudocode__string", '"done"'],
      ["canvas-pseudocode__comment", "// finished"],
    ]);
  });

  it("prints on the paper its page setup names, and draws no page rules without one", () => {
    const { container, unmount } = render(
      <CanvasDocument
        definition={finished(blocks, {
          page: { size: "letter", cover: true, footer: "Internal", pageNumbers: true },
        })}
      />,
    );
    const style = container.querySelector(".canvas-view > style");
    expect(style?.textContent).toContain("@page { size: Letter; margin: 20mm;");
    expect(style?.textContent).toContain('content: "Internal"');
    expect(container.querySelector(".canvas-view")).toHaveAttribute("data-cover", "true");
    unmount();
    const plain = render(<CanvasDocument definition={finished(blocks)} />);
    expect(plain.container.querySelector(".canvas-view > style")).toBeNull();
  });
});

describe("moving blocks while the person edits", () => {
  it("offers each top-level block's grip, whose steps move it past its neighbours", async () => {
    const onMoveBlockTo = vi.fn();
    render(
      <CanvasDocument
        definition={finished(blocks)}
        documentEditRuntime={{ onUpdateBlock: vi.fn(), onMoveBlockTo }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move Summary" }));
    // The first block has nowhere higher to go.
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(onMoveBlockTo).toHaveBeenCalledWith("summary", "intro", "after");
  });

  it("leads from a block's menu to the tools the block draws only while it is in use", async () => {
    render(
      <CanvasDocument
        definition={finished(blocks)}
        documentEditRuntime={{ onUpdateBlock: vi.fn(), onMoveBlockTo: vi.fn() }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move Summary" }));
    expect(await screen.findByRole("menuitem", { name: "Move down" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Chart data" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Move Signups rose every quarter" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Chart data" }));
    const disclosure = screen.getByText("View chart data");
    expect(disclosure.closest(".canvas-block__tools")).not.toBeNull();
    await waitFor(() => expect(disclosure).toHaveFocus());
  });

  it("draws no grips for a reader who cannot edit", () => {
    render(<CanvasDocument definition={finished(blocks)} />);
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
  });
});
