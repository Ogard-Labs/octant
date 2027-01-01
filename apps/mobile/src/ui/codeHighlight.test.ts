import { toRegExpDetails } from "oniguruma-to-es";
import { describe, expect, it } from "vitest";
import {
  HIGHLIGHTED_GRAMMARS,
  MAX_HIGHLIGHTED_CHARACTERS,
  grammarForFence,
  grammarForPath,
  highlightCode,
  type CodeInk,
} from "./codeHighlight";

function patternsOf(node: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) patternsOf(item, into);
  } else if (node !== null && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (["match", "begin", "end", "while"].includes(key) && typeof value === "string") {
        into.add(value);
      } else {
        patternsOf(value, into);
      }
    }
  }
  return into;
}

describe("code highlighting", () => {
  // One reading for every language: a hue says the same thing in all of them.
  it.each<[string, string, Readonly<Record<string, CodeInk | undefined>>]>([
    [
      "ts",
      'const answer: Answer = f(42, "no"); // the answer\nexport { answer };',
      {
        const: "codeKeyword",
        answer: undefined,
        Answer: "codeName",
        42: "codeValue",
        no: "codeString",
        "the answer": "codeComment",
      },
    ],
    [
      "py",
      "class Foo(Base):\n    def run(self): return f'{x} there' # note",
      {
        class: "codeKeyword",
        Foo: "codeName",
        Base: "codeName",
        there: "codeString",
        x: undefined,
      },
    ],
    [
      "json",
      '{ "name": "octant", "on": true }',
      { name: "codeName", octant: "codeString", true: "codeValue" },
    ],
    [
      "css",
      ".row { color: #ff8800; }",
      { ".row": "codeName", color: "codeValue", "#ff8800": "codeValue" },
    ],
    [
      "sh",
      'echo "hi" > out.txt # note',
      { echo: "codeName", hi: "codeString", "out.txt": undefined, note: "codeComment" },
    ],
    [
      "rust",
      "#[derive(Debug)]\nlet a = b && 1u8;",
      { derive: "codeValue", let: "codeKeyword", "&&": undefined },
    ],
    ["patch", "+ new\n- old", { new: "success", old: "danger" }],
  ])("reads %s in the theme's hues, keeping every character of it", async (tag, code, inks) => {
    const result = await highlightCode(code, grammarForFence(tag));
    if (result.status !== "highlighted") throw new Error(result.reason);
    expect(result.lines.map((line) => line.map((token) => token.text).join("")).join("\n")).toBe(
      code,
    );
    const tokens = result.lines.flat();
    expect(
      Object.fromEntries(
        Object.keys(inks).map((word) => [
          word,
          tokens.find((token) => token.text.includes(word))?.ink,
        ]),
      ),
    ).toEqual(inks);
  });

  it("leaves code plain when no grammar is carried for its language or it is too long", async () => {
    expect(await highlightCode("main = pure ()", grammarForFence("haskell"))).toEqual({
      status: "plain",
      reason: "no-grammar",
    });
    expect(await highlightCode("x".repeat(MAX_HIGHLIGHTED_CHARACTERS + 1), "typescript")).toEqual({
      status: "plain",
      reason: "too-long",
    });
  });

  it("finds a grammar from a fence tag or a changed file's name", () => {
    expect(grammarForFence("Shell")).toBe("shellscript");
    expect(grammarForFence("tsx title=App.tsx")).toBe("tsx");
    expect(grammarForPath("apps/mobile/src/App.tsx")).toBe("tsx");
    expect(grammarForPath("docker/Dockerfile")).toBe("docker");
    expect(grammarForPath(".gitignore")).toBeUndefined();
    expect(grammarForPath("README")).toBeUndefined();
  });

  // Hermes rejects the `v` flag and inline modifiers, so every pattern of
  // every carried grammar must convert to an ES2018 regex; one that does not
  // would be skipped and leave its language partly coloured.
  it("converts every pattern of every carried grammar to a regex Hermes runs", async () => {
    for (const name of HIGHLIGHTED_GRAMMARS) {
      const module = (await import(/* @vite-ignore */ `@shikijs/langs/${name}`)) as {
        default: unknown;
      };
      for (const pattern of patternsOf(module.default, new Set())) {
        const details = toRegExpDetails(pattern, {
          global: true,
          hasIndices: true,
          target: "ES2018",
          rules: { allowOrphanBackrefs: true, asciiWordBoundaries: true, captureGroup: true },
        });
        expect(details.flags, `${name}: ${pattern}`).not.toContain("v");
      }
    }
  }, 30_000);
});

describe("diff highlighting", () => {
  it("reads removed rows in the old file and added and context rows in the new", async () => {
    const { diffSides } = await import("./codeHighlight");
    const sides = diffSides([
      { kind: "hunk", text: "@@ -1,2 +1,2 @@" },
      { kind: "context", text: " /* a comment" },
      { kind: "removed", text: "-   old */" },
      { kind: "added", text: "+   new */" },
    ]);
    expect(sides.oldCode).toBe("/* a comment\n   old */");
    expect(sides.newCode).toBe("/* a comment\n   new */");
    expect(sides.rowLines).toEqual([
      null,
      { side: "new", line: 0 },
      { side: "old", line: 1 },
      { side: "new", line: 1 },
    ]);
    const coloured = await highlightCode(sides.newCode, "typescript");
    if (coloured.status !== "highlighted") throw new Error(coloured.reason);
    // The second line is still inside the comment the first opened.
    expect(coloured.lines.map((line) => line[0]?.ink)).toEqual(["codeComment", "codeComment"]);
  });
});
