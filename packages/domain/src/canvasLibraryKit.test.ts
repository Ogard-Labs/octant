import { runInNewContext } from "node:vm";
import { CANVAS_DESIGN_KIT_LIBRARIES } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  CANVAS_LIBRARY_KIT,
  canvasLibraryKitOrder,
  canvasLibraryKitScript,
  type CanvasLibraryKitEntry,
} from "./canvasLibraryKit";

const pair: CanvasLibraryKitEntry = {
  ...CANVAS_LIBRARY_KIT.three,
  name: "pair",
  global: "KIT",
  files: [
    { path: "first.js", copy: "first.js", bytes: 0, sha256: "" },
    { path: "second.js", copy: "second.js", bytes: 0, sha256: "" },
  ],
};

const first = [
  "const one = 1;",
  "function helper() { return one + 1; }",
  "class Box { size() { return helper(); } }",
  "export { one as ONE, Box };",
].join("\n");

const second = [
  "import { ONE, Box as Crate } from './first.js';",
  "export { Box } from './first.js';",
  "const two = ONE + 1;",
  "class Big extends Crate {}",
  "export { two as TWO, Big };",
].join("\n");

function run(text: string): Record<string, unknown> {
  const context: Record<string, unknown> = {};
  runInNewContext(text, context);
  return context;
}

describe("the offline library kit", () => {
  it("pins every library the contract names to one exact version of an admitted licence", () => {
    expect(Object.keys(CANVAS_LIBRARY_KIT).sort()).toEqual([...CANVAS_DESIGN_KIT_LIBRARIES].sort());
    for (const entry of Object.values(CANVAS_LIBRARY_KIT)) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"]).toContain(entry.licence);
      expect(entry.files.length).toBe(entry.form === "module-pair" ? 2 : 1);
      for (const file of entry.files) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(file.bytes).toBeGreaterThan(0);
        expect(file.copy).toMatch(/^[\w.-]+\.js$/);
      }
    }
    expect(
      Object.values(CANVAS_LIBRARY_KIT).map((entry) => [entry.packageName, entry.global]),
    ).toEqual([
      ["three", "THREE"],
      ["d3", "d3"],
      ["animejs", "anime"],
    ]);
  });

  it("writes each named library once, in the kit's order", () => {
    expect(canvasLibraryKitOrder(["anime", "three", "anime"])).toEqual(["three", "anime"]);
    expect(canvasLibraryKitOrder(undefined)).toEqual([]);
  });

  it("writes a classic library as published and refuses text that could end its script", () => {
    const d3 = CANVAS_LIBRARY_KIT.d3;
    expect(canvasLibraryKitScript(d3, ["self.d3 = {};"])).toEqual({
      kind: "script",
      text: "self.d3 = {};",
    });
    for (const text of ['var s = "</script><img src=x>";', "var s = '<!--';", "a</SCRIPT"]) {
      expect(canvasLibraryKitScript(d3, [text]).kind).toBe("refused");
    }
    expect(canvasLibraryKitScript(d3, []).kind).toBe("refused");
  });

  it("joins an ES module to the module it imports as one strict classic script", () => {
    const script = canvasLibraryKitScript(pair, [first, second]);
    expect(script.kind).toBe("script");
    const text = script.kind === "script" ? script.text : "";
    const context = run(text);
    const kit = context.KIT as {
      readonly ONE: unknown;
      readonly TWO: unknown;
      readonly Box: new () => { size(): number };
      readonly Big: new () => { size(): number };
    };
    expect(kit.TWO).toBe(2);
    // What the second module imports but does not export stays its own.
    expect(kit.ONE).toBeUndefined();
    expect(new kit.Big().size()).toBe(2);
    expect(new kit.Box().size()).toBe(2);
    expect(Object.isFrozen(kit)).toBe(true);
    // Each module keeps its own scope: nothing but the global leaks out.
    expect(Object.keys(context)).toEqual(["KIT"]);
    // Strict, as a module runs.
    const sloppy = canvasLibraryKitScript(pair, [`leaked = 1;\n${first}`, second]);
    expect(() => run(sloppy.kind === "script" ? sloppy.text : "")).toThrow(/leaked/);
  });

  it("refuses modules that are not the shape it reads", () => {
    for (const [one, two] of [
      [first, second.replace("const two", "const meta = import.meta.url;\nconst two")],
      [first, second.replace("const two", "import('./elsewhere.js');\nconst two")],
      [`${first}\nexport const extra = 1;`, second],
      [first, `${second}\nexport default Big;`],
      [first, second.replace("export { Box }", "export { Missing }")],
      [first, second.replace("import { ONE, Box as Crate } from './first.js';\n", "")],
      [first, second.replace("ONE, Box as Crate", "ONE, Box as")],
    ] as const) {
      expect(canvasLibraryKitScript(pair, [one, two]).kind).toBe("refused");
    }
  });
});
