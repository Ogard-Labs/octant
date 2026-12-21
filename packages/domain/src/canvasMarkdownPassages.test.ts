import { describe, expect, it } from "vitest";
import { markdownPassages } from "./canvasMarkdownPassages";

const read = (text: string) => markdownPassages(text.split("\n"), 32);

describe("reading a Markdown file's passages before the parse", () => {
  it.each([
    [
      "code after a list item's own fenced code",
      "- Item\n\n    ```\n    code\n    ```\n\n```json\n[\n  {}\n]\n```\nAfter",
      [
        [0, 1],
        [11, 12],
      ],
    ],
    ["fenced code in a quote", "> ```json\n> [\n>   {},\n> ]\n> ```\nAfter", [[5, 6]]],
    [
      "a table right below a line of text",
      "Intro\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |",
      [
        [0, 1],
        [1, 2],
        [3, 4],
        [4, 5],
      ],
    ],
    [
      "a table without outer pipes whose rows start with marks",
      "a | b\n--- | ---\n**1** | y\n`1` | y\n[1](u) | y",
      [
        [0, 1],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
    ],
    [
      "indented code in a list item after a blank line",
      "- a\n\n      code\n- b",
      [
        [0, 1],
        [3, 4],
      ],
    ],
    ["raw HTML up to a blank line", "<div>\n**x**\n\nAfter", [[3, 4]]],
    ["a comment over several lines", "<!--\n**x**\n-->\nAfter", [[3, 4]]],
    ["a tag that cannot end a paragraph", "Text\n<x>\nmore", [[0, 3]]],
    [
      "a footnote carried on with no indent after one that took four",
      "[^a]:[^a]:]\n    1.",
      [[0, 2]],
    ],
    [
      "an underline below what may be only a link definition, both ways",
      "[a]: b\n===\ntext",
      [
        [0, 1],
        [1, 3],
      ],
    ],
  ])("finds the runs the parser reads passages in: %s", (_name, text, spans) => {
    expect(read(text)).toMatchObject({ kind: "read", spans });
  });

  it("counts the steps back each lazy line asks, two for each line of its paragraph", () => {
    expect(read("> ab\nab\nab")).toEqual({ kind: "read", spans: [[0, 3]], lazy: 6 });
    expect(read("[^a]: one\n    two\n  three")).toEqual({ kind: "read", spans: [[0, 3]], lazy: 4 });
    expect(read("> a\n    code\nb")).toEqual({ kind: "read", spans: [[0, 3]], lazy: 6 });
    // A lazy tag line holds the paragraph open while the parser reads on.
    expect(read("> a\n<x>\nb")).toEqual({
      kind: "read",
      spans: [
        [0, 1],
        [2, 3],
      ],
      lazy: 2,
    });
  });

  it("reads the rest of a file as one run once it follows more than 16 readings, every line counted as lazy", () => {
    // An underline below what may be only a link definition splits the
    // readings, and a `2.` item, which cannot interrupt a paragraph, keeps them
    // apart: it opens a list in the reading the underline ended and carries
    // the paragraph on in the other. Each indent opens the next such item
    // inside the lists the readings hold.
    const chunk = (indent: number) => {
      const pad = " ".repeat(indent);
      return [`${pad}[a]: b`, `${pad}===`, `${pad}2. x`, ""];
    };
    const tail = ["text", "", "more", "more"];
    const followed = [
      [0, 1],
      [1, 3],
      [4, 5],
      [5, 7],
      [8, 9],
      [9, 11],
      [12, 13],
      [13, 15],
    ];
    // At most 12 readings: each run as the parser reads it, and no lazy line.
    expect(read([...[0, 3, 6, 9].flatMap(chunk), ...tail].join("\n"))).toEqual({
      kind: "read",
      spans: [...followed, [16, 17], [18, 20]],
      lazy: 0,
    });
    // 20 readings at the fifth underline: one run from there to the end, and
    // each line past it counted as a lazy line of a paragraph begun at the
    // last blank line, more than the parse asks and never less.
    expect(read([...[0, 3, 6, 9, 12].flatMap(chunk), ...tail].join("\n"))).toEqual({
      kind: "read",
      spans: [...followed, [16, 24]],
      lazy: 8,
    });
  });

  it("stops at nesting past its bound", () => {
    expect(read(`${"> ".repeat(40)}a`)).toEqual({ kind: "too-deep" });
  });
});
