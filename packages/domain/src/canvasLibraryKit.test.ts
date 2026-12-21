import { createHash } from "node:crypto";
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
  notices: [],
};

/** A classic library with no licence to carry, to read its script alone. */
const bare: CanvasLibraryKitEntry = { ...CANVAS_LIBRARY_KIT.d3, notices: [] };

/** The script without the comment that carries its licences. */
function body(script: ReturnType<typeof canvasLibraryKitScript>): string {
  return script.kind === "script" ? script.text.slice(script.text.indexOf("*/\n") + 3) : "";
}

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

const ADMITTED = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Unlicense"];

describe("the offline library kit", () => {
  it("pins every library the contract names to one exact version of an admitted licence", () => {
    expect(Object.keys(CANVAS_LIBRARY_KIT).sort()).toEqual([...CANVAS_DESIGN_KIT_LIBRARIES].sort());
    for (const entry of Object.values(CANVAS_LIBRARY_KIT)) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(ADMITTED).toContain(entry.licence);
      expect(entry.files.length).toBe(
        entry.form === "module-pair"
          ? 2
          : entry.form === "commonjs"
            ? (entry.modules?.length ?? 0)
            : 1,
      );
      for (const file of entry.files) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(file.bytes).toBeGreaterThan(0);
        expect(file.copy).toMatch(/^[\w.-]+\.js$/);
      }
      // Its own licence leads, and every licence is one the kit admits, pinned.
      expect(entry.notices[0]).toMatchObject({
        packageName: entry.packageName,
        licence: entry.licence,
        bundled: false,
      });
      for (const notice of entry.notices) {
        expect(ADMITTED).toContain(notice.licence);
        expect(notice.file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(notice.file.copy).toMatch(/^licenses\/[\w./-]+$/);
      }
      for (const file of entry.stylesheets ?? []) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(file.bytes).toBeGreaterThan(0);
        expect(file.copy).toMatch(/^[\w.-]+\.css$/);
      }
    }
    // D3's published file bundles the Delaunay packages, so it carries their licences too.
    expect(
      CANVAS_LIBRARY_KIT.d3.notices.map((notice) => [notice.packageName, notice.licence]),
    ).toEqual([
      ["d3", "ISC"],
      ["delaunator", "ISC"],
      ["robust-predicates", "Unlicense"],
    ]);
    expect(
      Object.values(CANVAS_LIBRARY_KIT).map((entry) => [entry.packageName, entry.global]),
    ).toEqual([
      ["three", "THREE"],
      ["d3", "d3"],
      ["animejs", "anime"],
      ["react", "React"],
      ["reveal.js", "Reveal"],
    ]);
    // React's modules come from three packages, and it carries each licence.
    expect(CANVAS_LIBRARY_KIT.react.notices.map((notice) => notice.packageName)).toEqual([
      "react",
      "react-dom",
      "scheduler",
    ]);
    // reveal.js's file bundles fitty, which it does not install, so the kit keeps that licence.
    expect(
      CANVAS_LIBRARY_KIT.reveal.notices.map((notice) => [
        notice.packageName,
        notice.licence,
        notice.bundled,
        notice.text !== undefined,
      ]),
    ).toEqual([
      ["reveal.js", "MIT", false, false],
      ["fitty", "MIT", true, true],
    ]);
  });

  it("keeps a licence's text only for a bundled package, matched to its pin", () => {
    const kept = Object.values(CANVAS_LIBRARY_KIT).flatMap((entry) =>
      entry.notices.filter((notice) => notice.text !== undefined),
    );
    expect(kept.map((notice) => notice.packageName)).toEqual(["fitty"]);
    for (const notice of kept) {
      expect(notice.bundled).toBe(true);
      const bytes = new TextEncoder().encode(notice.text);
      expect(bytes.byteLength).toBe(notice.file.bytes);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(notice.file.sha256);
    }
    expect(CANVAS_LIBRARY_KIT.reveal.notices[1]?.text).toContain("Rik Schennink");
  });

  it("writes each named library once, in the kit's order", () => {
    expect(canvasLibraryKitOrder(["anime", "three", "anime"])).toEqual(["three", "anime"]);
    expect(canvasLibraryKitOrder(undefined)).toEqual([]);
  });

  it("writes a classic library as published and refuses text that could end its script", () => {
    expect(body(canvasLibraryKitScript(bare, ["self.d3 = {};"], []))).toBe("self.d3 = {};");
    for (const text of ['var s = "</script><img src=x>";', "var s = '<!--';", "a</SCRIPT"]) {
      expect(canvasLibraryKitScript(bare, [text], []).kind).toBe("refused");
    }
    expect(canvasLibraryKitScript(bare, [], []).kind).toBe("refused");
  });

  it("writes each licence the library carries in a comment ahead of it, and refuses one that could end it", () => {
    const d3 = CANVAS_LIBRARY_KIT.d3;
    const script = canvasLibraryKitScript(
      d3,
      ["this.d3 = 1;"],
      ["ISC, Mike Bostock\n", "ISC, Mapbox", "Public domain"],
    );
    expect(script).toEqual({
      kind: "script",
      text: [
        "/*! D3 7.9.2, from Octant's library kit, with the licences its file carries.",
        "",
        "d3 (ISC):",
        "",
        "ISC, Mike Bostock",
        "",
        "delaunator (ISC, bundled in d3):",
        "",
        "ISC, Mapbox",
        "",
        "robust-predicates (Unlicense, bundled in d3):",
        "",
        "Public domain",
        "*/",
        "this.d3 = 1;",
      ].join("\n"),
    });
    // The comment is the script's own: it runs as the library alone would.
    expect(run(script.kind === "script" ? script.text : "")).toEqual({ d3: 1 });
    for (const notice of ["Ends here */ self.x = 1; /*", "a </script> b", "<!-- c"]) {
      expect(canvasLibraryKitScript(d3, ["this.d3 = 1;"], [notice, "b", "c"]).kind).toBe("refused");
    }
    // Every licence the entry lists is carried, or the library is not written.
    expect(canvasLibraryKitScript(d3, ["this.d3 = 1;"], ["a", "b"]).kind).toBe("refused");
  });

  it("writes a library's stylesheet after the same licences, with its frame rules last", () => {
    const reveal = CANVAS_LIBRARY_KIT.reveal;
    const script = canvasLibraryKitScript(
      reveal,
      ["this.Reveal = 1;"],
      ["MIT, Hakim El Hattab", "MIT, Rik Schennink"],
      [".reveal { color: red; }"],
    );
    // Its own licence, then that of fitty, which its file bundles.
    const licences = [
      "",
      "reveal.js (MIT):",
      "",
      "MIT, Hakim El Hattab",
      "",
      "fitty (MIT, bundled in reveal.js):",
      "",
      "MIT, Rik Schennink",
      "*/",
    ];
    // Its file, then the glue that answers Present's steps for it.
    expect(reveal.frameScript).toContain('"octant-step"');
    expect(script).toEqual({
      kind: "script",
      text: [
        "/*! reveal.js 6.0.2, from Octant's library kit, with the licences its file carries.",
        ...licences,
        "this.Reveal = 1;",
        reveal.frameScript ?? "",
      ].join("\n"),
      style: [
        "/*! reveal.js 6.0.2's stylesheet, from Octant's library kit, with the licences its file carries.",
        ...licences,
        ".reveal { color: red; }",
        ":where(.octant-frame, .octant-frame > div) > .reveal { height: 100vh; }",
      ].join("\n"),
    });
    // A stylesheet or licence that could end its style element is refused, and
    // so is a library whose stylesheet, or one of whose licences, is missing.
    for (const css of [".a{}</style><script>go()</script>", "</STYLE"]) {
      expect(canvasLibraryKitScript(reveal, ["x"], ["MIT", "MIT"], [css]).kind).toBe("refused");
    }
    expect(canvasLibraryKitScript(reveal, ["x"], ["a </style> b", "MIT"], [".a{}"]).kind).toBe(
      "refused",
    );
    expect(canvasLibraryKitScript(reveal, ["x"], ["MIT", "MIT"]).kind).toBe("refused");
    expect(canvasLibraryKitScript(reveal, ["x"], ["MIT"], [".a{}"]).kind).toBe("refused");
    // A library with no stylesheet has no style.
    expect(canvasLibraryKitScript(bare, ["self.d3 = {};"], [])).not.toHaveProperty("style");
  });

  it("answers Present's steps for a reveal.js page that does not answer them itself", () => {
    // reveal.js's kit script, its file standing in for the slideshow, in a
    // window whose events are real: the bridge's question is a cancelable
    // event, and the page used the step when one of its listeners cancelled it.
    const page = (deck: {
      readonly ready?: boolean;
      readonly fragments: { readonly prev: boolean; readonly next: boolean };
      readonly routes: Readonly<Record<"left" | "right" | "up" | "down", boolean>>;
    }) => {
      const events = new EventTarget();
      const moved: string[] = [];
      const context: Record<string, unknown> = {
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        slideshow: {
          isReady: () => deck.ready ?? true,
          availableFragments: () => deck.fragments,
          availableRoutes: () => deck.routes,
          next: () => moved.push("next"),
          prev: () => moved.push("previous"),
        },
      };
      context.window = context;
      const script = canvasLibraryKitScript(
        CANVAS_LIBRARY_KIT.reveal,
        ["window.Reveal = window.slideshow;"],
        ["MIT", "MIT"],
        [".reveal {}"],
      );
      runInNewContext(script.kind === "script" ? script.text : "", context);
      const used = (step: string) =>
        !events.dispatchEvent(
          new CustomEvent("octant-step", { cancelable: true, detail: { step } }),
        );
      return { context, moved, used };
    };
    const none = { left: false, right: false, up: false, down: false };
    // A fragment or a slide still to go to that way is a step the page takes.
    const middle = page({
      fragments: { prev: true, next: false },
      routes: { ...none, right: true },
    });
    expect(middle.used("next")).toBe(true);
    expect(middle.used("previous")).toBe(true);
    expect(middle.used("sideways")).toBe(false);
    expect(middle.moved).toEqual(["next", "previous"]);
    // At its last slide's last fragment, and at its first, the deck moves.
    const ends = page({ fragments: { prev: false, next: false }, routes: none });
    expect(ends.used("next")).toBe(false);
    expect(ends.used("previous")).toBe(false);
    expect(ends.moved).toEqual([]);
    // A slideshow that has not started takes nothing.
    const early = page({ ready: false, fragments: { prev: true, next: true }, routes: none });
    expect(early.used("next")).toBe(false);
    expect(early.moved).toEqual([]);
    // A page that listens for the step itself decides: its listener leaves this
    // one, and the glue stands aside until it stops listening.
    const own = page({ fragments: { prev: true, next: true }, routes: none });
    runInNewContext(
      ["var decide = function () {};", 'addEventListener("octant-step", decide);'].join("\n"),
      own.context,
    );
    expect(own.used("next")).toBe(false);
    expect(own.moved).toEqual([]);
    runInNewContext('window.removeEventListener("octant-step", decide);', own.context);
    expect(own.used("next")).toBe(true);
    expect(own.moved).toEqual(["next"]);
  });

  it("joins an ES module to the module it imports as one strict classic script", () => {
    const script = canvasLibraryKitScript(pair, [first, second], []);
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
    const sloppy = canvasLibraryKitScript(pair, [`leaked = 1;\n${first}`, second], []);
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
      expect(canvasLibraryKitScript(pair, [one, two], []).kind).toBe("refused");
    }
  });

  it("joins CommonJS modules in order, each requiring only those before it", () => {
    const set: CanvasLibraryKitEntry = {
      ...CANVAS_LIBRARY_KIT.react,
      files: [
        { path: "a.js", copy: "a.js", bytes: 0, sha256: "" },
        { path: "b.js", copy: "b.js", bytes: 0, sha256: "" },
      ],
      modules: ["base", "base/extra"],
      globals: { Base: ["base"], Both: ["base", "base/extra"] },
      notices: [],
    };
    const base = '"use strict";\nexports.one = 1;\nexports.add = (a) => a + 1;';
    const extra = 'var base = require("base");\nmodule.exports = { two: base.add(base.one) };';
    const script = canvasLibraryKitScript(set, [base, extra], []);
    const context = run(script.kind === "script" ? script.text : "");
    expect((context.Base as { one: number }).one).toBe(1);
    expect(context.Both).toMatchObject({ one: 1, two: 2 });
    expect(Object.isFrozen(context.Both)).toBe(true);
    expect(Object.keys(context).sort()).toEqual(["Base", "Both"]);
    // A module cannot reach one that runs after it, or one the kit does not hold.
    const early = canvasLibraryKitScript(set, ['require("base/extra");', extra], []);
    expect(() => run(early.kind === "script" ? early.text : "")).toThrow(/no module base\/extra/);
    expect(canvasLibraryKitScript({ ...set, modules: ["Base!"] }, [base, extra], []).kind).toBe(
      "refused",
    );
    expect(
      canvasLibraryKitScript({ ...set, globals: { Base: ["missing"] } }, [base, extra], []).kind,
    ).toBe("refused");
  });
});
