import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { CANVAS_DOCUMENT_STARTER_TEXT } from "@octant/domain/canvas-quick-starts";
import { installProseMirrorDom } from "../editor/proseMirrorDom.test-support";
import { TextBlocks, toggleMarkdownTaskCheckbox } from "./TextBlocks";

beforeAll(installProseMirrorDom);

describe("TextBlocks", () => {
  it("renders rich-text Markdown safely while stripping raw HTML and unsafe links", () => {
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("rt-1"),
      text: "Hello **world** with `code` and [safe](https://example.com) plus [bad-js](javascript:alert(1)) [bad-data](data:text/html,hi) [bad-vb](vbscript:msgbox(1)) <script>alert(2)</script>",
    };
    const { container, getByText } = render(<TextBlocks block={block} />);
    expect(getByText("world").tagName).toBe("STRONG");
    expect(getByText("code").tagName).toBe("CODE");
    expect(container.querySelector("script")).toBeNull();
    const hrefs = Array.from(container.querySelectorAll("a"))
      .map((link) => link.getAttribute("href"))
      .filter((href): href is string => href !== null);
    expect(hrefs).toEqual(["https://example.com/"]);
  });

  it("draws a new document's line as a hint and opens an empty editor over it", async () => {
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("text-1"),
      text: CANVAS_DOCUMENT_STARTER_TEXT,
    };
    const onUpdateBlock = vi.fn();
    render(<TextBlocks block={block} editRuntime={{ onUpdateBlock }} />);
    const hint = screen.getByText(CANVAS_DOCUMENT_STARTER_TEXT);
    expect(hint.closest("[data-unwritten]")).not.toBeNull();
    fireEvent.click(hint);
    await waitFor(() =>
      expect(screen.getByRole("textbox")).toHaveAttribute(
        "data-placeholder",
        CANVAS_DOCUMENT_STARTER_TEXT,
      ),
    );
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    // Leaving without a word written changes nothing and refuses nothing.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(onUpdateBlock).not.toHaveBeenCalled();
    expect(screen.getByText(CANVAS_DOCUMENT_STARTER_TEXT)).toBeInTheDocument();
  });

  it("draws each speaker of a saved conversation as a label above the message", () => {
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("thread-1"),
      text: "You\nWhy does the sidebar jump?\n\nAssistant\nThe list is **remounted**.\n\nYou\nThanks.",
    };
    const { container } = render(<TextBlocks block={block} />);
    const messages = Array.from(container.querySelectorAll(".canvas-transcript-message"));
    expect(
      messages.map((message) => [
        message.querySelector(".canvas-transcript-message__speaker")?.textContent,
        message.querySelector(".thread-rich-text")?.textContent,
      ]),
    ).toEqual([
      ["You", "Why does the sidebar jump?"],
      ["Assistant", "The list is remounted."],
      ["You", "Thanks."],
    ]);
  });

  it("leaves a block that only opens with a speaker's word as ordinary text", () => {
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("notes"),
      text: "You\nshould read this first.",
    };
    const { container } = render(<TextBlocks block={block} />);
    expect(container.querySelector(".canvas-transcript-message")).toBeNull();
    expect(container.textContent).toContain("should read this first.");
  });

  it("renders enabled task checkboxes when editable and disabled ones when read-only", () => {
    const updated: CanvasBlock[] = [];
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("rt-2"),
      text: "- [ ] First task\n- [x] Second task",
    };
    const readOnlyRender = render(<TextBlocks block={block} />);
    const readOnlyBox =
      readOnlyRender.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(readOnlyBox?.disabled).toBe(true);
    readOnlyRender.unmount();

    const { container } = render(
      <TextBlocks
        block={block}
        editRuntime={{
          onUpdateBlock: (next) => {
            updated.push(next);
          },
        }}
      />,
    );
    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);
    const first = checkboxes[0];
    if (first === undefined) throw new Error("Expected first checkbox");
    expect(first.disabled).toBe(false);
    fireEvent.click(first);
    expect(updated.length).toBe(1);
    const next = updated[0];
    expect(next?.kind).toBe("rich-text");
    if (next?.kind === "rich-text") {
      expect(next.text).toBe("- [x] First task\n- [x] Second task");
    }
  });

  it("toggles the indexed task checkbox cleanly in toggleMarkdownTaskCheckbox", () => {
    expect(toggleMarkdownTaskCheckbox("- [ ] One\n- [x] Two", 1)).toBe("- [ ] One\n- [ ] Two");
  });

  it("allows clearing heading, rich-text, and callout inline drafts to empty while typing and restores saved text on blur when left blank", async () => {
    type EditableTextBlock = Extract<
      CanvasBlock,
      { readonly kind: "heading" | "rich-text" | "callout" }
    >;

    const cases: ReadonlyArray<{
      readonly initial: EditableTextBlock;
      readonly findTrigger: () => HTMLElement;
      readonly findInput: () => HTMLInputElement | HTMLTextAreaElement;
      /** Text opens in the document editor; its Markdown is one step further. */
      readonly toSource?: () => Promise<void>;
    }> = [
      {
        initial: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          blockId: decodeCanvasBlockId("h-1"),
          level: 2,
          text: "Original heading",
        },
        findTrigger: () => screen.getByRole("heading", { name: "Original heading" }),
        findInput: () => screen.getByRole<HTMLInputElement>("textbox", { name: /Edit heading/ }),
      },
      {
        initial: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: decodeCanvasBlockId("rt-edit"),
          text: "Original body copy",
        },
        findTrigger: () => screen.getByText("Original body copy"),
        findInput: () =>
          screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Edit text block/ }),
        toSource: async () => {
          fireEvent.click(await screen.findByRole("button", { name: "Markdown" }));
        },
      },
      {
        initial: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "callout",
          blockId: decodeCanvasBlockId("c-1"),
          tone: "info",
          text: "Original note",
        },
        findTrigger: () => screen.getByText("Original note"),
        findInput: () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Edit callout/ }),
      },
    ];

    for (const testCase of cases) {
      const onUpdate = vi.fn();
      function Harness({ externalBlock }: { readonly externalBlock?: EditableTextBlock }) {
        const [block, setBlock] = useState<EditableTextBlock>(testCase.initial);
        const current = externalBlock ?? block;
        return (
          <TextBlocks
            block={current}
            editRuntime={{
              onUpdateBlock: (next) => {
                onUpdate(next);
                if (
                  next.kind === "heading" ||
                  next.kind === "rich-text" ||
                  next.kind === "callout"
                ) {
                  setBlock(next);
                }
              },
            }}
          />
        );
      }

      const view = render(<Harness />);
      fireEvent.doubleClick(testCase.findTrigger());
      await testCase.toSource?.();

      // Clearing all text keeps the field empty without snapping back or committing empty text.
      const input = testCase.findInput();
      fireEvent.change(input, { target: { value: "" } });
      expect(input.value).toBe("");
      expect(onUpdate).not.toHaveBeenCalled();

      // Typing replacement text commits cleanly.
      fireEvent.change(input, { target: { value: "Replaced text" } });
      expect(input.value).toBe("Replaced text");
      expect(onUpdate).toHaveBeenCalledTimes(1);

      // Clearing to whitespace and blurring restores the last saved non-empty text.
      fireEvent.change(input, { target: { value: "   " } });
      expect(input.value).toBe("   ");
      expect(onUpdate).toHaveBeenCalledTimes(1);
      fireEvent.blur(input);
      expect(screen.getByText("Replaced text")).toBeVisible();

      // External updates (e.g., undo or agent revision) sync into an active editor draft.
      fireEvent.doubleClick(screen.getByText("Replaced text"));
      await testCase.toSource?.();
      view.rerender(<Harness externalBlock={{ ...testCase.initial, text: "External revision" }} />);
      expect(testCase.findInput().value).toBe("External revision");

      view.unmount();
    }
  });

  it("edits text in the document editor, with its Markdown a step away", async () => {
    const onUpdate = vi.fn();
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("rt-editor"),
      text: "Plain body",
    };
    const onInsertBlockAfter = vi.fn();
    render(
      <TextBlocks block={block} editRuntime={{ onUpdateBlock: onUpdate, onInsertBlockAfter }} />,
    );
    fireEvent.doubleClick(screen.getByText("Plain body"));
    expect(await screen.findByRole("toolbar", { name: "Formatting" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Heading" }));
    await waitFor(() =>
      expect(onUpdate).toHaveBeenLastCalledWith(
        { ...block, text: "## Plain body" },
        "rich-text:rt-editor",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Edit text block rt-editor" }).value,
    ).toBe("## Plain body");
  });
});
