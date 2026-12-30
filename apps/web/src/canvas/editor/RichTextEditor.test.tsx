import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { installProseMirrorDom } from "./proseMirrorDom.test-support";
import { RichTextEditor, type RichTextEditorProps } from "./RichTextEditor";

beforeAll(installProseMirrorDom);

const ID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

function setup(text: string, extra: Partial<RichTextEditorProps> = {}) {
  const onChange = vi.fn();
  const onDone = vi.fn();
  render(
    <RichTextEditor label="Edit text" onChange={onChange} onDone={onDone} text={text} {...extra} />,
  );
  return { onChange, onDone, content: screen.getByRole("textbox", { name: "Edit text" }) };
}

describe("RichTextEditor", () => {
  it("shows the text with real formatting and a formatting bar", () => {
    const { content } = setup("Some **bold** and *italic*.\n\n- one\n- two");
    expect(within(content).getByText("bold").tagName).toBe("STRONG");
    expect(within(content).getByText("italic").tagName).toBe("EM");
    expect(content.querySelectorAll("li")).toHaveLength(2);
    const bar = screen.getByRole("toolbar", { name: "Formatting" });
    for (const name of ["Bold", "Italic", "Strikethrough", "Code", "Bulleted list", "Done"]) {
      expect(within(bar).getByRole("button", { name })).toBeVisible();
    }
  });

  it("hangs the bar under the text at the head of a page, clear of the title", () => {
    const open = (textTop: number) => {
      const rect = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function rectOf(this: HTMLElement) {
          return new DOMRect(
            0,
            this.classList.contains("rich-text-editor") ? textTop : 80,
            300,
            20,
          );
        });
      const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(68);
      const { unmount } = render(
        <div className="canvas-workspace-tab__document">
          <RichTextEditor label="Edit text" onChange={vi.fn()} onDone={vi.fn()} text="Hello" />
        </div>,
      );
      const under = screen
        .getByRole("toolbar", { name: "Formatting" })
        .parentElement?.hasAttribute("data-under");
      unmount();
      rect.mockRestore();
      height.mockRestore();
      return under;
    };
    // The first text under the title, then one further down the page.
    expect(open(160)).toBe(true);
    expect(open(420)).toBe(false);
  });

  it("holds the less-used tools in More formatting under the bar, with the editor still open", async () => {
    const onEditSource = vi.fn();
    const { onChange, onDone } = setup("Plain line.", { onEditSource });
    const more = screen.getByRole("button", { name: "More formatting" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("toolbar", { name: "More formatting" })).not.toBeInTheDocument();

    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    const row = screen.getByRole("toolbar", { name: "More formatting" });
    expect(more).toHaveAttribute("aria-controls", row.id);
    for (const name of ["Strikethrough", "Quote", "Code block", "Table", "Undo", "Redo"]) {
      expect(within(row).getByRole("button", { name })).toBeInTheDocument();
    }
    fireEvent.click(within(row).getByRole("button", { name: "Quote" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("> Plain line."));
    // A tool chosen closes the panel, as a menu's item does.
    expect(screen.queryByRole("toolbar", { name: "More formatting" })).not.toBeInTheDocument();
    fireEvent.click(more);
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "More formatting" })).getByRole("button", {
        name: "Markdown",
      }),
    );
    expect(onEditSource).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("puts the hint back, never an empty text, when what was typed over it is deleted", async () => {
    const HINT = "Start writing here";
    const { content, onChange } = setup("", { placeholder: HINT });
    const write = async (text: string, saved: string) => {
      content.innerHTML = `<p>${text === "" ? "<br>" : text}</p>`;
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(saved));
    };
    await write("Budget", "Budget");
    await write("", HINT);
    expect(onChange).not.toHaveBeenCalledWith("");
    expect(content).toHaveAttribute("data-placeholder", HINT);
    expect(screen.queryByText(/Empty text is not saved/)).toBeNull();
  });

  it("draws a task's box as a checkbox beside its text, and ticks the task with it", async () => {
    const { content, onChange } = setup("- [ ] Draft\n- [x] Sent");
    const [first, second] = within(content).getAllByRole("checkbox", { name: "Checklist item" });
    if (first === undefined || second === undefined) throw new Error("Expected two boxes");
    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
    // The box and its text stand in one item, the box first.
    expect(first.closest("li")).toHaveTextContent("Draft");
    expect(first.nextElementSibling).toHaveTextContent("Draft");

    fireEvent.click(first);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("- [x] Draft\n- [x] Sent"));
    expect(first).toBeChecked();
  });

  it("turns a line into a heading and writes Markdown, never HTML", async () => {
    const { onChange } = setup("Plain line.");
    fireEvent.click(screen.getByRole("button", { name: "Heading" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("## Plain line."));
  });

  it("adds a table in the text, and keeps its row and column tools under one button of the bar", async () => {
    const { content, onChange, onDone } = setup("Before.");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    // The caret is in the table now, so Table opens its tools instead of adding one.
    expect(screen.queryByRole("toolbar", { name: "Table" })).not.toBeInTheDocument();
    const table = screen.getByRole("button", { name: "Table" });
    fireEvent.click(table);
    expect(table).toHaveAttribute("aria-expanded", "true");
    const tools = screen.getByRole("toolbar", { name: "Table" });
    const rows = content.querySelectorAll("tr").length;
    fireEvent.click(within(tools).getByRole("button", { name: "Add row" }));
    expect(content.querySelectorAll("tr")).toHaveLength(rows + 1);
    // Escape closes the tools first, and only then the editor.
    fireEvent.keyDown(content, { key: "Escape" });
    expect(screen.queryByRole("toolbar", { name: "Table" })).not.toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.lastCall?.[0]).toMatch(/^Before\.\n\n\|.*\|\n\|[\s:|-]+\|/u);
  });

  it("finishes on Escape and offers the Markdown itself", () => {
    const onEditSource = vi.fn();
    const { content, onDone } = setup("Text.", { onEditSource });
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(onEditSource).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(content, { key: "Escape" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("adds a typed block after the text from the / menu, never markup inside it", async () => {
    const onInsertBlock = vi.fn();
    const { onChange } = setup("Intro.\n\n/", { onInsertBlock });
    // Any step in the editor reads what was typed before the caret.
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    const menu = await screen.findByRole("listbox", { name: "Insert" });
    // The two kinds of table are told apart by what each is for.
    expect(within(menu).getByText("In the text")).toBeInTheDocument();
    expect(within(menu).getByText("Below the text")).toBeInTheDocument();
    expect(within(menu).getByRole("option", { name: "Simple table" })).toBeInTheDocument();
    expect(within(menu).getByRole("option", { name: /To sort and filter/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("option", { name: /Callout/ }));
    expect(onInsertBlock).toHaveBeenCalledWith("callout");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("Intro."));
  });

  it("charts a sheet of the Canvas and opens the picture picker from the / menu", async () => {
    const onInsertChart = vi.fn();
    const onInsertImage = vi.fn();
    setup("Intro.\n\n/", {
      chartSources: [{ id: "budget/costs", label: "Quarter budget" }],
      onInsertChart,
      onInsertImage,
    });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    const menu = await screen.findByRole("listbox", { name: "Insert" });
    expect(within(menu).getByRole("option", { name: /Image…/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("option", { name: /Chart of Quarter budget/ }));
    expect(onInsertChart).toHaveBeenCalledWith("budget/costs");
  });

  it("offers no chart or picture where the Canvas cannot give one", async () => {
    setup("Intro.\n\n/", { onInsertBlock: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    const menu = await screen.findByRole("listbox", { name: "Insert" });
    expect(within(menu).queryByRole("option", { name: /Chart of/ })).toBeNull();
    expect(within(menu).queryByRole("option", { name: /Image…/ })).toBeNull();
  });

  it("names a Canvas the host lists with @, as a link to it", async () => {
    const searchReferences = vi.fn(async () => [
      { href: `octant:canvas/${ID}`, title: "Q3 plan", meta: "Artifact" },
    ]);
    const { onChange } = setup("See @q3", { searchReferences });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    const menu = await screen.findByRole("listbox", { name: "Artifacts and threads you can name" });
    expect(searchReferences).toHaveBeenCalledWith("q3", expect.any(AbortSignal));
    fireEvent.click(await within(menu).findByRole("option", { name: /Q3 plan/ }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(`See [Q3 plan](octant:canvas/${ID})`),
    );
  });

  it("drops the @ search the person moved past, on the host too", async () => {
    const signals: AbortSignal[] = [];
    const searchReferences = vi.fn(
      (_query: string, signal?: AbortSignal) =>
        new Promise<ReadonlyArray<{ href: string; title: string; meta: string }>>(() => {
          if (signal !== undefined) signals.push(signal);
        }),
    );
    const { content } = setup("See @q3", { searchReferences });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    await waitFor(() => expect(searchReferences).toHaveBeenCalledTimes(1));
    expect(signals[0]?.aborted).toBe(false);

    fireEvent.keyDown(content, { key: "Escape" });
    await waitFor(() => expect(signals[0]?.aborted).toBe(true));
  });
});
