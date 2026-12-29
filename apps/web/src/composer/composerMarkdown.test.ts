import { describe, expect, it } from "vitest";
import {
  continueMarkdownLine,
  markdownLayout,
  type MarkdownMark,
  type MarkdownRun,
} from "./composerMarkdown";

const continued = (text: string, chips: ReadonlyArray<{ start: number; end: number }> = []) => {
  const caret = text.indexOf("|");
  // One "|" marks the caret; the value is the text around it.
  const value = `${text.slice(0, caret)}${text.slice(caret + 1)}`;
  const next = continueMarkdownLine(value, caret, chips);
  return next === undefined
    ? undefined
    : `${next.value.slice(0, next.caret)}|${next.value.slice(next.caret)}`;
};

/** Each run's marks and text, with its markers in brackets. */
const runsOf = (value: string): ReadonlyArray<string> =>
  markdownLayout(value, []).runs.map((run: MarkdownRun) => {
    let text = "";
    let at = run.start;
    for (const marker of run.markers) {
      text += `${value.slice(at, marker.start)}[${value.slice(marker.start, marker.end)}]`;
      at = marker.end;
    }
    return `${run.marks.join("+")}:${text}${value.slice(at, run.end)}`;
  });

/** The words of runs with this mark, markers left out. */
const words = (value: string, mark: MarkdownMark): ReadonlyArray<string> =>
  markdownLayout(value, [])
    .runs.filter((run) => run.marks.includes(mark))
    .map((run) => {
      let text = "";
      let at = run.start;
      for (const marker of run.markers) {
        text += value.slice(at, marker.start);
        at = marker.end;
      }
      return text + value.slice(at, run.end);
    })
    .filter((text) => text !== "");

describe("continuing a list", () => {
  it("a line break after a bullet, a numbered item or a task starts the next one", () => {
    expect(continued("- milk|")).toBe("- milk\n- |");
    expect(continued("  * eggs|")).toBe("  * eggs\n  * |");
    expect(continued("1. first|")).toBe("1. first\n2. |");
    expect(continued("9) ninth|")).toBe("9) ninth\n10) |");
    expect(continued("- [x] done|")).toBe("- [x] done\n- [ ] |");
    expect(continued("- split| here")).toBe("- split\n- | here");
  });

  it("a line break on an empty item removes its marker", () => {
    expect(continued("- one\n- |")).toBe("- one\n|");
    expect(continued("- one\n- [ ] |")).toBe("- one\n|");
    expect(continued("plain|")).toBeUndefined();
    // The caret inside the marker is an ordinary line break.
    expect(continued("-| one")).toBeUndefined();
  });

  it("a list line inside an open fence or a chip is left alone", () => {
    expect(continued("```\n- inside|")).toBeUndefined();
    expect(continued("```\ncode\n```\n- after|")).toBe("```\ncode\n```\n- after\n- |");
    expect(continued("- quoted|", [{ start: 2, end: 8 }])).toBeUndefined();
  });
});

describe("the prompt's Markdown layout", () => {
  it("marks the words between bold, italic and strike-through markers, and the markers apart", () => {
    expect(runsOf("a **bold** b")).toEqual(["bold:[**]bold[**]"]);
    expect(runsOf("*it* ~~gone~~")).toEqual(["italic:[*]it[*]", "strike:[~~]gone[~~]"]);
    expect(words("**bold *both* bold**", "italic")).toEqual(["both"]);
    expect(words("**bold *both* bold**", "bold")).toEqual(["bold ", "both", " bold"]);
    // One outermost pair is one group, so its markers show together.
    const groups = new Set(markdownLayout("**a *b* c**", []).runs.map((run) => run.group));
    expect(groups.size).toBe(1);
  });

  it("a run of three markers closes what is open, from the inside out", () => {
    expect(words("***foo***", "bold")).toEqual(["foo"]);
    expect(words("***foo***", "italic")).toEqual(["foo"]);
    expect(words("say ***both*** now", "italic")).toEqual(["both"]);
    // Bold, then italic inside it closing first.
    expect(words("**foo *bar***", "bold")).toEqual(["foo ", "bar"]);
    expect(words("**foo *bar***", "italic")).toEqual(["bar"]);
    // Opened together, italic closing first.
    expect(words("***foo* bar**", "italic")).toEqual(["foo"]);
    expect(words("***foo* bar**", "bold")).toEqual(["foo", " bar"]);
    // Opened together, bold closing first.
    expect(words("***foo** bar*", "bold")).toEqual(["foo"]);
    expect(words("***foo** bar*", "italic")).toEqual(["foo", " bar"]);
    // Italic, then bold inside it closing first.
    expect(words("*foo **bar***", "italic")).toEqual(["foo ", "bar"]);
    expect(words("*foo **bar***", "bold")).toEqual(["bar"]);
    expect(runsOf("***foo** bar*").join(" ")).not.toContain("*foo");
  });

  it("an underscore pair stays text and a link stays plain", () => {
    expect(runsOf("_one_ __two__ [link](https://example.org)")).toEqual([]);
    expect(markdownLayout("[link](x)", []).lines[0]?.kind).toBe("plain");
  });

  it("marks an inline code span, and a fence's lines as code with its language", () => {
    expect(runsOf("run `npm *test*` now")).toEqual(["code:[`]npm *test*[`]"]);
    const layout = markdownLayout("```ts\nconst a = 1;\n```\nafter", []);
    expect(layout.lines.map((line) => line.kind)).toEqual([
      "fence-open",
      "code",
      "fence-close",
      "plain",
    ]);
    expect(layout.lines[0]).toMatchObject({ language: "ts" });
    expect(markdownLayout("```\n**not bold**", []).runs).toEqual([]);
  });

  it("shows a # with nothing after it, which opens the thread list, and hides a heading's", () => {
    expect(markdownLayout("#", []).lines[0]?.kind).not.toBe("heading");
    expect(markdownLayout("###", []).lines[0]?.kind).not.toBe("heading");
    expect(markdownLayout("# ", []).lines[0]).toMatchObject({ kind: "heading", level: 1 });
  });

  it("finds headings, quotes, rules, bullets, numbers and tasks with their markers", () => {
    const value = "# One\n### Three\n> said\n---\n- item\n  12. twelve\n- [x] done\n- [ ] open";
    const layout = markdownLayout(value, []);
    expect(
      layout.lines.map((line) => ({
        ...line,
        marker:
          line.marker === undefined ? undefined : value.slice(line.marker.start, line.marker.end),
        box: line.box === undefined ? undefined : value.slice(line.box.start, line.box.end),
        start: undefined,
        end: undefined,
      })),
    ).toEqual([
      { kind: "heading", level: 1, marker: "# ", box: undefined, start: undefined, end: undefined },
      {
        kind: "heading",
        level: 3,
        marker: "### ",
        box: undefined,
        start: undefined,
        end: undefined,
      },
      { kind: "quote", marker: "> ", box: undefined, start: undefined, end: undefined },
      { kind: "rule", marker: "---", box: undefined, start: undefined, end: undefined },
      { kind: "bullet", indent: 0, marker: "- ", box: undefined, start: undefined, end: undefined },
      {
        kind: "ordered",
        indent: 2,
        number: 12,
        marker: "  12. ",
        box: undefined,
        start: undefined,
        end: undefined,
      },
      {
        kind: "task",
        indent: 0,
        checked: true,
        marker: "- [x] ",
        box: "[x]",
        start: undefined,
        end: undefined,
      },
      {
        kind: "task",
        indent: 0,
        checked: false,
        marker: "- [ ] ",
        box: "[ ]",
        start: undefined,
        end: undefined,
      },
    ]);
  });

  it("marks nothing in a chip, after a backslash or for an unclosed marker", () => {
    expect(runsOf("\\*not\\* and \\`no\\`")).toEqual([]);
    expect(runsOf("**open and *half")).toEqual([]);
    expect(runsOf("a * b * c")).toEqual([]);
    // A chip stops every run, and its line is drawn plain.
    const value = "# **a CHIP b**";
    const layout = markdownLayout(value, [{ start: 7, end: 11 }]);
    expect(layout.runs).toEqual([]);
    expect(layout.lines[0]?.kind).toBe("plain");
  });

  it("reads a long prompt of unclosed markers in linear time", () => {
    const value = `${"~~a ".repeat(20_000)}${"*b ".repeat(20_000)}`;
    const started = performance.now();
    markdownLayout(value, []);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("reads a long line of nested emphasis in linear time", () => {
    // 48,000 characters of pairs nested inside each other took 2.8 s when each
    // run rebuilt its marks from every pair around it.
    const value = `${"*a ".repeat(16_000)}${"a* ".repeat(16_000)}`;
    const started = performance.now();
    const { runs } = markdownLayout(value, []);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(runs.length).toBeGreaterThan(0);
  });
});
