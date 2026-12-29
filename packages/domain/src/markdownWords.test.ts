import { describe, expect, it } from "vitest";
import { markdownWords } from "./markdownWords";

describe("a message's words without its Markdown marks", () => {
  it.each([
    ["`fix/runners` is pushed.", "fix/runners is pushed."],
    [
      "Done here.\n\n- `fix/updater` is pushed.\n- I wait.",
      "Done here. fix/updater is pushed. I wait.",
    ],
    ["* one\n+ two\n  - three\n1. first\n2) second", "one two three 1. first 2) second"],
    ["- [x] tested\n- [ ] released", "tested released"],
    ["## Status ##\nAll **three** are _done_.", "Status All three are done."],
    ["# C#\n#\t About F# \t## \n### a ## b", "C# About F# a ## b"],
    ["> quoted\n>> twice\n> - an item", "quoted twice an item"],
    ["***Stop***, __read this__ and ~~skip~~ it", "Stop, read this and skip it"],
    ["**bold with `code` and *more* in it**.", "bold with code and more in it."],
    ["**Sum:** 2 * 3 = 6", "Sum: 2 * 3 = 6"],
    [
      "See [the *parser*](https://x.test/a_b_c) and [this](octant:thread/1).",
      "See the parser and this.",
    ],
    ["![A chart](chart.png) [![build](b.svg)](https://ci.test)", "A chart build"],
    ["![A [new] chart](a.png) ![Wow! It works](b.png)", "![A [new] chart](a.png) Wow! It works"],
    [
      "See [the docs](https://x.test/Foo_(bar)), [the page](app/(auth)/page.tsx) (now)",
      "See the docs, the page (now)",
    ],
    [
      '![A map](maps/(old)/a_(1).png "Old (1)") of [f(x)](https://x.test/f_(x)_(y) "One")',
      "A map of f(x)",
    ],
    [
      "![Shot 1](My Files/Shot (1) at 10.00.png) of [the page](app/(auth)/page.tsx)",
      "Shot 1 of the page",
    ],
    ["<https://x.test/a_b_> or **https://x.test/a**", "https://x.test/a_b_ or https://x.test/a"],
    ["Title\n===\nText\n\n---\n\nMore", "Title Text More"],
    [
      "```ts\nconst a = b ** c;\n# not a heading\n```\nThen `**kwargs**`",
      "const a = b ** c; # not a heading Then **kwargs**",
    ],
    ["| File | Lines |\n| --- | ---: |\n| a.ts | 4 |", "File, Lines a.ts, 4"],
    ["File | Lines\n :-- | --: \na.ts | 4", "File, Lines a.ts, 4"],
    ["~~~~ ts\na ~~ b\n~~~~\nThen on", "a ~~ b Then on"],
    ["\\*not a mark\\* and \\`neither\\`", "*not a mark* and `neither`"],
  ])("reads %j as %j", (text, words) => {
    expect(markdownWords(text)).toBe(words);
  });

  it.each([
    "Rename snake_case and user_id to _private or __init__",
    "2 * 3 * 4 is 24, and 2**3**4 is not",
    "Lint *.ts, *.tsx and src/**/*.css, then **/*.md",
    "Call f(*args, **kwargs) or matrix[0](1)",
    "[Bug](it crashes when I open it) again",
    "-5 degrees, #42 and a#b, ~/notes and ~5 minutes",
    "a | b || c",
    "A single ` backtick, one * star and an_underscore_",
    "x < y and y > z",
    "Wait 5 minutes - then merge",
    "C:\\Users\\ada",
  ])("leaves %j as it was written", (text) => {
    expect(markdownWords(text)).toBe(text);
  });

  it("stays quick on a long run of marks", () => {
    const started = performance.now();
    for (const run of ["*", "_", "`", "~", "[", "* ", "**a ", "_a_", ">", "|-", "[a](", "(b)"]) {
      markdownWords(run.repeat(2_400));
    }
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("stays quick on one long line that something else ends", () => {
    const long = (run: string) => run.repeat(200_000 / run.length);
    const started = performance.now();
    for (const line of [
      `# a${long("\t")}b`,
      `${long("\t")}a`,
      `a | b\n${long("\t")}a`,
      `a | b\n-- | --${long(" ")}a`,
      `${long("~")}\``,
      long("!["),
      `https://x.test/${long("*")}a`,
    ]) {
      markdownWords(line);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
