import { describe, expect, it } from "vitest";
import {
  citedFilePathFromReplyLink,
  liveParagraphs,
  replySegments,
  sentSegments,
  threadIdFromReplyLink,
} from "./replyMarkdown";

describe("a reply's Markdown", () => {
  it("splits independent live paragraphs without breaking Markdown containers", () => {
    expect(liveParagraphs("Start\nnext line\n\n**Bold**\n\nLast")).toEqual([
      "Start\nnext line",
      "**Bold**",
      "Last",
    ]);
    for (const markdown of [
      "[see][ref]\n\n[ref]: https://example.com",
      "1. first\n\n   more\n\n2. next",
      "> ~~~\n\npart\n\n> ~~~",
      "First\n\n# Heading",
      "Intro\n\n<div>\n\nBody\n\n</div>",
    ])
      expect(liveParagraphs(markdown)).toEqual([markdown]);
    const many = Array.from({ length: 200 }, (_, index) => String(index)).join("\n\n");
    expect(liveParagraphs(many)).toHaveLength(64);
    expect(liveParagraphs(many).join("\n\n")).toBe(many);
  });

  it("keeps code apart from prose, with its language", () => {
    expect(replySegments("Run **this**:\n\n```sh\nbun test\n```\n\n| a | b |\n|---|---|")).toEqual([
      { kind: "prose", markdown: "Run **this**:" },
      { kind: "code", language: "sh", code: "bun test" },
      { kind: "prose", markdown: "| a | b |\n|---|---|" },
    ]);
  });

  it("closes a fence only with one as long, and shows a fence still being written", () => {
    expect(replySegments("````md\n```\ninner\n```\n````\nafter")).toEqual([
      { kind: "code", language: "md", code: "```\ninner\n```" },
      { kind: "prose", markdown: "after" },
    ]);
    expect(replySegments("```ts\nconst a = 1")).toEqual([
      { kind: "code", language: "ts", code: "const a = 1" },
    ]);
  });

  it("leaves a list step's indent out of its code, and keeps the code's own", () => {
    expect(replySegments("1. Run:\n   ```py\n   if a:\n     b()\n\n   ```\n2. Done")).toEqual([
      { kind: "prose", markdown: "1. Run:" },
      { kind: "code", language: "py", code: "if a:\n  b()\n" },
      { kind: "prose", markdown: "2. Done" },
    ]);
  });

  it.each([
    ["deeper in a list", "- a\n  - b\n     ```ts\n     read[key](src)\n     ```\n  - c"],
    ["in a quote", "> Try:\n> ```ts\n> read[key](src)\n> ```\n\nafter"],
    ["on its list mark", "- ```ts\n  read[key](src)\n  ```\n- after"],
    ["indented as code", "Like so:\n\n    read[key](src)"],
  ])("leaves a block %s in the prose around it, its code untouched", (_where, written) => {
    expect(replySegments(written)).toEqual([{ kind: "prose", markdown: written }]);
  });

  it("never loads a picture a reply points at, and shows its address as a link", () => {
    expect(replySegments("See ![the chart](https://example.com/a.png 'title') now")).toEqual([
      { kind: "prose", markdown: "See [the chart](https://example.com/a.png) now" },
    ]);
    expect(replySegments("![](https://example.com/a.png)")).toEqual([
      { kind: "prose", markdown: "[https://example.com/a.png](https://example.com/a.png)" },
    ]);
  });

  it.each([
    "![a [b]](http://e/p.png)",
    "![a\\]b](http://e/p.png)",
    "![ref]\n\n[ref]: http://e/p.png",
    "![chart][ref]\n\n[ref]: http://e/p.png",
    "``![i](http://e/p.png)` x",
    "`a` ![i](<http://e/p q.png>) `b`",
    "![i](http://e/p(1).png)",
    '| a |\n|---|\n| ![i](http://e/p.png "t") |',
    "[![i](http://e/p.png)](http://e)",
    "!![i](http://e/p.png)",
  ])("leaves no picture in %s", (written) => {
    for (const segment of replySegments(written))
      if (segment.kind === "prose") expect(segment.markdown).not.toContain("![");
  });

  it.each([
    "[call](tel:123)",
    "[call](<tel:123>)",
    "[call]( TEL:123)",
    "[call](&#116;el:123)",
    "[call](t&#101;l:123)",
    "[app](octant://pair?x)",
    "[js](javascript:alert(1))",
    "[call][ref]\n\n[ref]: tel:123",
    "<tel:123>",
    "<octant://pair>",
    `[a](${" ".repeat(11)}tel:1)`,
    `[a][r]\n\n[r]:${" ".repeat(40)}tel:1`,
    "> [a](\n> tel:1)",
    "> [r]:\n> tel:1\n\n[r]",
    "[a](x[b](tel:2)",
    "[a](https://x[b](tel:2)",
    "`](`[a](tel:1)",
    "]:[a](tel:1)",
    `<octant://${"x".repeat(3_000)}>`,
    "[a](< tel:1>)",
    "<a@example.com>",
    "mailto:a@example.com",
    "ftp://example.com",
  ])("makes no link of %s", (written) => {
    for (const segment of replySegments(written))
      if (segment.kind === "prose")
        expect(segment.markdown).not.toMatch(
          /\][(:][\s>]*<?\s*(?:tel:|&|t&|octant:|javascript:)|<(?:tel:|octant:|a@)|(?:mailto|ftp):/i,
        );
  });

  it("keeps a link to a web page, however it is written", () => {
    for (const written of [
      "[page](https://example.com/a:b?c=d&e)",
      "[page](<https://example.com>)",
      "<https://example.com>",
      "[page][ref]\n\n[ref]: https://example.com",
      "See [1] it works",
      "[note](see below for more)",
    ])
      expect(replySegments(written)).toEqual([{ kind: "prose", markdown: written }]);
  });

  it.each([
    [
      "Fixed in [checkoutThreadRoutes.ts](/Users/me/app/checkoutThreadRoutes.ts:42).",
      "Fixed in checkoutThreadRoutes.ts.",
    ],
    ["See [the app](src/app.ts) and [LICENSE](LICENSE)", "See the app and LICENSE"],
    ["[`plan.md`](</Users/me/My Project/plan.md>)", "`plan.md`"],
    ['1. Read [this](file:///tmp/a.md "Notes")', "1. Read this"],
    ["Back to [the top](#top)", "Back to the top"],
    ["[](src/app.ts)", "src/app.ts"],
  ])("reads %s as its words where nothing would open it", (written, words) => {
    expect(replySegments(written)).toEqual([{ kind: "prose", markdown: words }]);
  });

  it("leaves no markup that loads something", () => {
    const [segment] = replySegments('<IMG src="http://e/a.png"> <video src="x"> </picture> <b>');
    expect(segment?.kind === "prose" ? segment.markdown : "").toBe(
      '<\u200BIMG src="http://e/a.png"> <\u200Bvideo src="x"> <\u200B/picture> <b>',
    );
  });

  it("reads a long reply quickly, however it is written", () => {
    const started = performance.now();
    replySegments("![a](".repeat(20_000) + "x".repeat(200_000));
    replySegments("](".repeat(100_000));
    replySegments(`](${" ".repeat(200_000)}`);
    replySegments("<a".repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("a person's message", () => {
  it.each([
    "Error on line 3:\n  at foo\n  at bar",
    "3. third\n4. fourth\n\n  - nested",
    "# text, *as typed*  ",
    "\n\nstarts lower down",
    "See [the app](src/app.ts)",
  ])("keeps %j as it was typed", (written) => {
    expect(sentSegments(written)).toEqual([{ kind: "prose", markdown: written }]);
  });

  it("takes only its fenced blocks apart", () => {
    expect(sentSegments("  Look:\n\n```sh\n  bun test\n```\n\n\nthen\n```\na\n```\n")).toEqual([
      { kind: "prose", markdown: "  Look:" },
      { kind: "code", language: "sh", code: "  bun test" },
      { kind: "prose", markdown: "\nthen" },
      { kind: "code", code: "a" },
    ]);
  });
});

describe("the threads a reply names", () => {
  const listed = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
  const other = "8a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
  const prose = (text: string) => {
    const [segment] = replySegments(text, { listsThread: (id) => id === listed });
    return segment?.kind === "prose" ? segment.markdown : "";
  };

  it("links a listed thread, whatever its title holds, and leaves any other as its words", () => {
    const markdown = prose(
      `Took over [[WIP] Release](octant:thread/${listed}); [Docs](octant:thread/${other}) can close.`,
    );
    expect(markdown).toBe(`Took over [[WIP] Release](#octant-thread-${listed}); Docs can close.`);
    expect(threadIdFromReplyLink(`#octant-thread-${listed}`)).toBe(listed);
    expect(threadIdFromReplyLink("https://example.com")).toBeUndefined();
  });

  it("makes no link of one written as code", () => {
    expect(prose(`\`[Docs](octant:thread/${listed})\``)).not.toContain("#octant-thread-");
  });

  it("reads a long reply of unfinished links quickly", () => {
    const started = performance.now();
    prose("[[a] ".repeat(40_000));
    prose("[a](octant:thread/".repeat(20_000));
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("the files a Code reply cites", () => {
  const prose = (text: string) => {
    const [segment] = replySegments(text, { citedFiles: true });
    return segment?.kind === "prose" ? segment.markdown : "";
  };
  const linkTargets = (markdown: string) =>
    [...markdown.matchAll(/\]\((#octant-file-[0-9a-f]+)\)/g)].map((match) =>
      citedFilePathFromReplyLink(match[1] ?? ""),
    );

  it("turns a linked path and a path in inline code into links that open the file", () => {
    const markdown = prose(
      "See [the route](apps/server/src/checkoutThreadRoutes.ts:42), `src/app.ts:7` and [notes](</Users/me/My Project/plan.md>).",
    );
    expect(linkTargets(markdown)).toEqual([
      "apps/server/src/checkoutThreadRoutes.ts",
      "src/app.ts",
      "/Users/me/My Project/plan.md",
    ]);
    // The words stay as the reply wrote them.
    expect(markdown).toContain("[the route](#octant-file-");
    expect(markdown).toContain("[`src/app.ts:7`](#octant-file-");
  });

  it("leaves web links, bare names, identifiers, pictures and code blocks as they were", () => {
    for (const written of [
      "[page](https://example.com/a.ts)",
      "`index.ts` and `props.onOpenFile` and `bun run test`",
      "[a](tel:123)",
    ]) {
      expect(prose(written)).not.toContain("#octant-file-");
    }
    expect(prose("![chart](src/chart.png)")).not.toContain("#octant-file-");
    expect(replySegments("```\nsrc/app.ts:7\n```", { citedFiles: true })).toEqual([
      { kind: "code", code: "src/app.ts:7" },
    ]);
  });

  it("makes no file link where the reply's view cannot open one", () => {
    expect(replySegments("`src/app.ts:7`")).toEqual([
      { kind: "prose", markdown: "`src/app.ts:7`" },
    ]);
  });

  it("reads only the links it made", () => {
    expect(citedFilePathFromReplyLink("https://example.com")).toBeUndefined();
    expect(citedFilePathFromReplyLink("#octant-file-zz")).toBeUndefined();
  });

  it("reads a long reply quickly with file links on", () => {
    const started = performance.now();
    replySegments("[a](".repeat(20_000) + "x".repeat(200_000), { citedFiles: true });
    replySegments("`".repeat(100_000), { citedFiles: true });
    replySegments("[`a/b.ts`](".repeat(20_000), { citedFiles: true });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
