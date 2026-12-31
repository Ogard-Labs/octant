import { describe, expect, it } from "vitest";
import { savedNoteTitle } from "./saveNote";

describe("a saved text's name", () => {
  it("is a prompt's first line with words, as written, cut at a word", () => {
    expect(savedNoteTitle("\n\n  # Fix  **this** \nthen that", "prompt")).toBe("# Fix **this**");
    const long = savedNoteTitle(`${"word ".repeat(15)}another one here`, "prompt");
    expect(long).toBe(`${"word ".repeat(15).trim()}`);
    expect(savedNoteTitle("x".repeat(200), "prompt")).toHaveLength(80);
    // A line of exactly the limit is whole.
    expect(savedNoteTitle(`${"a".repeat(76)} end next`, "prompt")).toBe(`${"a".repeat(76)} end`);
  });

  it.each([
    ["## What *changed* in `main` ##\nMore", "What changed in main"],
    ["```ts\nconst a = 1;\n```", "const a = 1;"],
    ["---\n- [x] **Done**: see [the notes](https://example.com/a_b)", "Done: see the notes"],
    ["> 1. snake_case_name stays", "snake_case_name stays"],
    ["![A chart](chart.png)", "A chart"],
    ["***", "Note"],
  ])("is a reply's first line without its Markdown: %j", (text, title) => {
    expect(savedNoteTitle(text, "note")).toBe(title);
  });
});
