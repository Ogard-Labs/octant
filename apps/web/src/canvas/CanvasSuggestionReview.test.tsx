import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CanvasDefinition } from "@octant/contracts/canvas";
import type { CanvasSuggestionView } from "@octant/contracts/canvas-suggestion";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasSuggestionNotice, CanvasSuggestionReview } from "./CanvasSuggestionReview";
import {
  canvasSuggestionChangeView,
  canvasSuggestionDeckComparison,
  canvasSuggestionFieldsSentence,
  canvasSuggestionSheetComparison,
  canvasSuggestionWordDiff,
} from "./canvasSuggestionComparison";
import { canvasFixture } from "./test-fixtures";

const block = { schemaVersion: canvasFixture.schemaVersion } as const;

function sheet(rows: ReadonlyArray<readonly [string, ReadonlyArray<string | number | null>]>) {
  return {
    ...block,
    blockId: "budget",
    kind: "spreadsheet",
    title: "Budget",
    sheets: [
      {
        sheetId: "main",
        name: "Main",
        columns: [
          { id: "item", label: "Item", type: "text" },
          { id: "cost", label: "Cost", type: "number" },
        ],
        rows: rows.map(([id, cells]) => ({ id, cells })),
      },
    ],
  } as const;
}

function deck(slides: ReadonlyArray<{ readonly slideId: string; readonly title?: string }>) {
  return {
    ...block,
    blockId: "talk",
    kind: "deck",
    title: "Talk",
    slides: slides.map((slide) => ({ ...slide, blockId: "intro" })),
  } as const;
}

function definition(blocks: ReadonlyArray<unknown>, title = "Plan"): CanvasDefinition {
  return { ...canvasFixture, title, blocks } as unknown as CanvasDefinition;
}

const intro = { ...block, blockId: "intro", kind: "rich-text", text: "The quick fox." } as const;

const base = definition([
  intro,
  sheet([
    ["r1", ["Rent", 1200]],
    ["r2", ["Food", 300]],
  ]),
  deck([
    { slideId: "s1", title: "Why" },
    { slideId: "s2", title: "How" },
  ]),
]);

const proposed = definition(
  [
    { ...intro, text: "The slow fox." },
    sheet([
      ["r1", ["Rent", 1250]],
      ["r2", ["Food", 300]],
      ["r3", ["Travel", 90]],
    ]),
    deck([
      { slideId: "s1", title: "Why now" },
      { slideId: "s3", title: "Next" },
    ]),
    { ...block, blockId: "outro", kind: "heading", level: 2, text: "Thanks" },
  ],
  "Plan for Q3",
);

function view(overrides: Partial<CanvasSuggestionView> = {}): CanvasSuggestionView {
  return {
    suggestionId: "12121212-1212-4212-8212-121212121212",
    baseVersionId: "34343434-3434-4434-8434-343434343434",
    baseSequence: 4,
    author: { kind: "agent", actorId: "56565656-5656-4656-8656-565656565656" },
    turnId: "turn-1",
    prompt: "Tighten the plan",
    proposedAt: "2026-12-21T10:00:00.000Z",
    definition: proposed,
    changes: [
      { changeId: "canvas", kind: "canvas" },
      { changeId: "block:intro", kind: "changed", blockId: "intro" },
      { changeId: "block:budget", kind: "changed", blockId: "budget" },
      { changeId: "block:talk", kind: "changed", blockId: "talk" },
      { changeId: "block:outro", kind: "added", blockId: "outro" },
    ],
    decisions: [],
    stale: false,
    ...overrides,
  } as unknown as CanvasSuggestionView;
}

describe("canvas suggestion comparison", () => {
  it("marks the words a text change takes out and puts in, keeping the rest", () => {
    expect(canvasSuggestionWordDiff("The quick fox.", "The slow fox.")).toEqual([
      { kind: "same", text: "The " },
      { kind: "removed", text: "quick " },
      { kind: "added", text: "slow " },
      { kind: "same", text: "fox." },
    ]);
    expect(canvasSuggestionWordDiff("", "New words")).toEqual([
      { kind: "added", text: "New words" },
    ]);
  });

  it("lists a sheet's changed cells by address and counts the rows added", () => {
    const comparison = canvasSuggestionSheetComparison(
      base.blocks[1] as never,
      proposed.blocks[1] as never,
    );
    expect(comparison.cells).toEqual([
      { sheet: "Main", address: "B1", before: "1200", after: "1250" },
    ]);
    expect(comparison.rowsAdded).toBe(1);
    expect(comparison.rowsRemoved).toBe(0);
    expect(comparison.moreCells).toBe(0);
    expect(comparison.otherwise).toBe(false);
  });

  it("names each slide a deck change adds, takes out, or changes, by its place", () => {
    const comparison = canvasSuggestionDeckComparison(
      base.blocks[2] as never,
      proposed.blocks[2] as never,
      base.blocks,
      proposed.blocks,
    );
    expect(comparison.slides).toEqual([
      { kind: "changed", place: 1, title: "Why now" },
      { kind: "added", place: 2, title: "Next" },
      { kind: "removed", place: 2, title: "How" },
    ]);
    expect(comparison.otherwise).toBe(false);
  });

  it("reads the Canvas's own fields and an added text block as their changes", () => {
    const canvas = canvasSuggestionChangeView(
      { changeId: "canvas", kind: "canvas" },
      base,
      proposed,
    );
    expect(canvas).toMatchObject({
      kind: "canvas",
      fields: ["the title"],
      title: { before: "Plan", after: "Plan for Q3" },
    });
    const added = canvasSuggestionChangeView(
      { changeId: "block:outro", kind: "added", blockId: "outro" as never },
      base,
      proposed,
    );
    expect(added).toMatchObject({ kind: "text", runs: [{ kind: "added", text: "Thanks" }] });
  });

  it("says what a text change does when it keeps every word", () => {
    const heading = {
      ...block,
      blockId: "title",
      kind: "heading",
      level: 1,
      text: "Plan",
    } as const;
    const callout = {
      ...block,
      blockId: "risk",
      kind: "callout",
      tone: "info",
      text: "Watch the budget.",
    } as const;
    // The last block is only declared at a newer version: nothing a reader sees.
    const from = definition([heading, callout, { ...intro, schemaVersion: 1 }]);
    const to = definition([{ ...heading, level: 2 }, { ...callout, tone: "warning" }, intro]);
    const changeOf = (blockId: string) =>
      canvasSuggestionChangeView(
        { changeId: `block:${blockId}`, kind: "changed", blockId } as never,
        from,
        to,
      );
    expect(changeOf("title")).toMatchObject({ kind: "text", settings: ["the heading level"] });
    expect(changeOf("risk")).toMatchObject({ kind: "text", settings: ["the tone"] });
    render(
      <CanvasSuggestionReview
        base={from}
        busy={false}
        onClose={() => {}}
        onDecide={() => {}}
        suggestion={view({
          definition: to,
          changes: [
            { changeId: "block:title", kind: "changed", blockId: "title" },
            { changeId: "block:risk", kind: "changed", blockId: "risk" },
            { changeId: "block:intro", kind: "changed", blockId: "intro" },
          ] as never,
        })}
      />,
    );
    const rows = screen.getAllByTestId("canvas-suggestion-change");
    expect(rows[0]).toHaveTextContent("Changes the heading level.");
    expect(rows[1]).toHaveTextContent("Changes the tone.");
    expect(rows[2]).toHaveTextContent("Changes this block.");
  });

  it("names the Canvas's changed fields in a plain sentence", () => {
    expect(canvasSuggestionFieldsSentence(["the title"])).toBe("Changes the title.");
    expect(canvasSuggestionFieldsSentence(["the title", "the look"])).toBe(
      "Changes the title and the look.",
    );
    expect(canvasSuggestionFieldsSentence(["the title", "the look", "the page setup"])).toBe(
      "Changes the title, the look and the page setup.",
    );
    expect(canvasSuggestionFieldsSentence([])).toBe("Changes the artifact.");
  });
});

describe("canvas suggestion review", () => {
  it("draws each change with its comparison and sends the person's decision", async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    render(
      <CanvasSuggestionReview
        base={base}
        busy={false}
        onClose={() => undefined}
        onDecide={onDecide}
        suggestion={view({ decisions: [{ changeId: "canvas", decision: "rejected" }] })}
      />,
    );
    const changes = screen.getAllByTestId("canvas-suggestion-change");
    expect(changes).toHaveLength(5);
    expect(changes[0]).toHaveAttribute("data-decision", "rejected");
    expect(within(changes[0] as HTMLElement).getByText("Rejected")).toBeInTheDocument();
    // The answer given is the marked one; the other steps back beside it.
    const given = within(changes[0] as HTMLElement).getByRole("button", { name: /^Reject: / });
    const other = within(changes[0] as HTMLElement).getByRole("button", { name: /^Accept: / });
    expect(given).toHaveAttribute("aria-pressed", "true");
    expect(given).toHaveClass("canvas-suggestion-review__chosen");
    expect(other).toHaveAttribute("aria-pressed", "false");
    expect(other).not.toHaveClass("canvas-suggestion-review__chosen");
    expect(other.className).toContain("border-transparent");
    // The Canvas's own row says what happened as every row does.
    expect(within(changes[0] as HTMLElement).getByText("Changed")).toBeInTheDocument();
    expect(within(changes[0] as HTMLElement).queryByText("Artifact")).toBeNull();
    const text = changes[1] as HTMLElement;
    expect(text.querySelector("del")?.textContent).toBe("Removed: quick ");
    expect(text.querySelector("ins")?.textContent).toBe("Added: slow ");
    const cells = within(changes[2] as HTMLElement).getByRole("table");
    expect(within(cells).getByRole("rowheader", { name: "Main B1" })).toBeInTheDocument();
    expect(within(changes[2] as HTMLElement).getByText("1 row added.")).toBeInTheDocument();
    expect(within(changes[3] as HTMLElement).getByText("Slide 2 · Next")).toBeInTheDocument();
    expect(screen.getByText("1 of 5 decided")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept: Rich text" }));
    expect(onDecide).toHaveBeenLastCalledWith(
      { kind: "change", changeId: "block:intro" },
      "accepted",
    );
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    expect(onDecide).toHaveBeenLastCalledWith({ kind: "all" }, "accepted");
  });

  it("says how many changes lie below the list, also when the cut falls between two", () => {
    // The list's own rules, with a colour jsdom can read in place of the token.
    const rules = readFileSync(resolve(process.cwd(), "src/styles/canvas.css"), "utf8").match(
      /\n\.canvas-suggestion-review__body[^{]*\{[^}]*\}/gu,
    );
    const sheet = document.createElement("style");
    sheet.textContent = (rules ?? []).join("").replace("var(--oct-hairline)", "rgb(1, 2, 3)");
    document.head.append(sheet);
    try {
      const { container } = render(
        <CanvasSuggestionReview
          base={base}
          busy={false}
          onClose={() => undefined}
          onDecide={() => undefined}
          suggestion={view()}
        />,
      );
      const list = container.querySelector(".canvas-suggestion-review__body") as HTMLElement;
      const line = () => getComputedStyle(list).borderBottomColor;
      // jsdom lays nothing out: five changes of 100px, 12px apart, in a list of `height`.
      const show = (height: number, scrollTop: number) => {
        Object.defineProperties(list, {
          clientHeight: { configurable: true, value: height },
          scrollHeight: { configurable: true, value: 548 },
          scrollTop: { configurable: true, value: scrollTop },
        });
        vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, height));
        list.querySelectorAll(".canvas-suggestion-review__head").forEach((row, index) => {
          const top = index * 112 - scrollTop;
          vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 500, 30));
        });
        fireEvent.scroll(list);
      };

      show(440, 0);
      expect(screen.getByText("1 more change below")).not.toHaveClass("invisible");
      expect(line()).toBe("rgb(1, 2, 3)");
      show(330, 0);
      expect(screen.getByText("2 more changes below")).not.toHaveClass("invisible");

      // At the end the words and the line are gone, and their room is kept.
      show(440, 108);
      expect(screen.getByText("1 more change below")).toHaveClass("invisible");
      expect(line()).not.toBe("rgb(1, 2, 3)");
      expect(getComputedStyle(list).borderBottomWidth).toBe("1px");
    } finally {
      sheet.remove();
    }
  });

  it("offers only Reject all when the Canvas moved on from the suggestion's head", async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    render(
      <CanvasSuggestionReview
        base={base}
        busy={false}
        onClose={() => undefined}
        onDecide={onDecide}
        suggestion={view({ stale: true })}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Accept/u })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Reject:/u })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reject all" }));
    expect(onDecide).toHaveBeenCalledWith({ kind: "all" }, "rejected");
  });

  it("says when the agent replaced a suggestion the person had begun deciding", () => {
    const { rerender } = render(
      <CanvasSuggestionReview
        base={base}
        busy={false}
        onClose={() => undefined}
        onDecide={() => undefined}
        suggestion={view({ earlierDecisionsCleared: true })}
      />,
    );
    expect(screen.getByTestId("canvas-suggestion-replaced")).toHaveTextContent(
      "The agent replaced its suggestion, so your earlier decisions were cleared.",
    );
    rerender(
      <CanvasSuggestionReview
        base={base}
        busy={false}
        onClose={() => undefined}
        onDecide={() => undefined}
        suggestion={view()}
      />,
    );
    expect(screen.queryByTestId("canvas-suggestion-replaced")).toBeNull();
  });

  it("waits for the version the agent started from before it compares", () => {
    render(
      <CanvasSuggestionReview
        base={undefined}
        busy={false}
        onClose={() => undefined}
        onDecide={() => undefined}
        suggestion={view()}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading the artifact the agent started from…",
    );
    expect(screen.getByRole("button", { name: "Accept all" })).toBeDisabled();
  });

  it("says above the Canvas how many changes wait, and opens the review", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    const { rerender } = render(
      <CanvasSuggestionNotice
        onReview={onReview}
        suggestion={view({ decisions: [{ changeId: "canvas", decision: "accepted" }] })}
      />,
    );
    expect(screen.getByTestId("canvas-suggestion-notice")).toHaveTextContent(
      "The agent suggests 5 changes. 1 of 5 decided.",
    );
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(onReview).toHaveBeenCalled();
    rerender(<CanvasSuggestionNotice onReview={onReview} suggestion={view({ stale: true })} />);
    expect(screen.getByTestId("canvas-suggestion-notice")).toHaveTextContent(
      "can only be rejected",
    );
  });
});
