import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { TextBlocks, toggleMarkdownTaskCheckbox } from "./TextBlocks";

describe("TextBlocks", () => {
  it("renders rich-text Markdown safely while stripping raw HTML and javascript links", () => {
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("rt-1"),
      text: "Hello **world** with `code` and [safe](https://example.com) plus [bad](javascript:alert(1)) <script>alert(2)</script>",
    };
    const { container, getByText } = render(<TextBlocks block={block} />);
    expect(getByText("world").tagName).toBe("STRONG");
    expect(getByText("code").tagName).toBe("CODE");
    expect(container.querySelector("script")).toBeNull();
    const links = Array.from(container.querySelectorAll("a"));
    expect(
      links.some((link) => (link.getAttribute("href") ?? "").startsWith("https://example.com")),
    ).toBe(true);
    expect(links.some((link) => (link.getAttribute("href") ?? "").startsWith("javascript:"))).toBe(
      false,
    );
  });

  it("toggles a Markdown task checkbox in place through the edit runtime", () => {
    const updated: CanvasBlock[] = [];
    const block: Extract<CanvasBlock, { readonly kind: "rich-text" }> = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      blockId: decodeCanvasBlockId("rt-2"),
      text: "- [ ] First task\n- [x] Second task",
    };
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
    const checkboxes = container.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);
    const first = checkboxes[0];
    if (first === undefined) throw new Error("Expected first checkbox");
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
});
