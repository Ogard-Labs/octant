import {
  CANVAS_DESIGN_KIT_LIBRARIES,
  CANVAS_DESIGN_STEP_EVENT,
  type CanvasDesignKitLibrary,
} from "@octant/contracts/canvas";

/**
 * The offline library kit: the libraries a running design may name, each
 * pinned to one exact version of a package whose licence Octant admits, read
 * from the host's own install and written into the design's page as one
 * classic script before the design's own, after a comment holding the
 * licences its file carries. A library that needs its stylesheet has it
 * written as one style element before the page's own styles, with the same
 * licences. Nothing here is fetched, and a library whose bytes differ from
 * its pin is never written.
 */

/** One file a kit library is read from, exactly as its package publishes it. */
export interface CanvasLibraryKitFile {
  /** The package it is read from, when that is not the library's own. */
  readonly packageName?: string;
  /** Its path inside the package. */
  readonly path: string;
  /** Its name beside the built server, where a packaged app keeps a copy. */
  readonly copy: string;
  readonly bytes: number;
  /** The SHA-256 of its bytes, in lowercase hex. */
  readonly sha256: string;
}

/** A licence the kit admits, by its SPDX identifier. */
export type CanvasLibraryKitLicence =
  | "MIT"
  | "Apache-2.0"
  | "BSD-2-Clause"
  | "BSD-3-Clause"
  | "ISC"
  | "Unlicense";

/**
 * A licence a library's page carries: the library's own, or that of a
 * package its published file bundles. Its text is read from the installed
 * package, pinned as the library's files are, and written with the library
 * wherever the library is, an exported file included.
 */
export interface CanvasLibraryKitNotice {
  /** The package the licence comes from. */
  readonly packageName: string;
  readonly licence: CanvasLibraryKitLicence;
  /** Whether the package is bundled inside the library's file. */
  readonly bundled: boolean;
  /** Its licence file; `copy` is its path beside the built server. */
  readonly file: CanvasLibraryKitFile;
  /**
   * The licence's text, kept in the kit when its package is one the
   * library's build bundled and its published package neither carries nor
   * installs. It is pinned by `file`'s length and SHA-256 all the same, and
   * nothing is read or copied for it.
   */
  readonly text?: string;
}

export interface CanvasLibraryKitEntry {
  readonly library: CanvasDesignKitLibrary;
  /** The library's own name, as a person reads it. */
  readonly name: string;
  readonly packageName: string;
  /** The one version admitted, exactly. */
  readonly version: string;
  readonly licence: CanvasLibraryKitLicence;
  /** The global the library defines, which the design's script reads. */
  readonly global: string;
  /**
   * How its files become one classic script: `classic` is a file that is one
   * already; `module-pair` is an ES module and the one module it imports,
   * joined in order (the second file imports the first); `commonjs` is a set
   * of CommonJS modules, each run in order with a `require` that hands it
   * only the modules before it.
   */
  readonly form: "classic" | "module-pair" | "commonjs";
  readonly files: ReadonlyArray<CanvasLibraryKitFile>;
  /** For `commonjs`: the name each file is required by, in the order of `files`. */
  readonly modules?: ReadonlyArray<string>;
  /** For `commonjs`: each global it defines, and the modules whose exports it holds. */
  readonly globals?: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Its own licence first, then those of the packages its file bundles. */
  readonly notices: ReadonlyArray<CanvasLibraryKitNotice>;
  /**
   * Packages published with the library at its own version, whose files its
   * script already holds: a page that loads one of them at that version is
   * given the library, as one that loads the library is.
   */
  readonly companions?: ReadonlyArray<string>;
  /**
   * Other paths in the library's own package a page may load it by: the
   * build the kit holds, published another way (unminified, say). A page is
   * given the library for one of these, for one of the kit's own files, or
   * for the package named alone, and for no other file of the package: an
   * add-on, a plugin, or another build is taken out as any script file is.
   */
  readonly scriptPaths?: ReadonlyArray<string>;
  /**
   * The stylesheets the library needs, read and pinned as its files are, and
   * written into the page in this order before the page's own styles.
   */
  readonly stylesheets?: ReadonlyArray<CanvasLibraryKitFile>;
  /**
   * Rules Octant writes after the library's stylesheets so the library fills
   * a design's frame as it fills a page of its own. The page's own styles
   * come later, so a design that sizes the library itself keeps its size.
   */
  readonly frameRules?: string;
  /**
   * Script Octant writes after the library, in the same element, so the
   * library answers what a design's frame asks of a page: reveal.js takes
   * Present's next and previous for a page that does not take them itself.
   * It runs as the library does, in the page under the page's own policy.
   */
  readonly frameScript?: string;
}

/**
 * Present's next and previous for a reveal.js page that takes no step itself,
 * such as a slideshow the person imported. The bridge offers each step as a
 * cancelable `octant-step` event on the page's window; this takes it, by
 * calling `Reveal.next()` or `Reveal.prev()`, while the slideshow has a
 * fragment or a slide to go to that way, so Present moves the deck only past
 * its first and last. A page that listens for the step on its
 * own window decides for itself: each listener it adds there is counted, and
 * while one listens this stands aside. It adds nothing a page could not do:
 * it runs in the page, under the page's policy, and calls only reveal.js's
 * own API. Where nothing asks (no bridge, as on a public link) it is idle,
 * and where there is no window (a test's bare context) it does nothing.
 */
const REVEAL_STEP_GLUE = `(function () {
  "use strict";
  if (typeof window === "undefined") return;
  var type = ${JSON.stringify(CANVAS_DESIGN_STEP_EVENT)};
  var add = window.addEventListener;
  var remove = window.removeEventListener;
  if (typeof add !== "function" || typeof remove !== "function") return;
  var listening = [];
  window.addEventListener = function (name, listener) {
    if (name === type && listener && listening.indexOf(listener) === -1) listening.push(listener);
    return add.apply(this == null ? window : this, arguments);
  };
  window.removeEventListener = function (name, listener) {
    var at = name === type ? listening.indexOf(listener) : -1;
    if (at !== -1) listening.splice(at, 1);
    return remove.apply(this == null ? window : this, arguments);
  };
  add.call(window, type, function (event) {
    var deck = window.Reveal;
    var step = event.detail && event.detail.step;
    if (listening.length > 0 || event.defaultPrevented || !deck) return;
    if (step !== "next" && step !== "previous") return;
    try {
      if (typeof deck.isReady === "function" && !deck.isReady()) return;
      var fragments = deck.availableFragments();
      var routes = deck.availableRoutes();
      var open =
        step === "next"
          ? fragments.next || routes.right || routes.down
          : fragments.prev || routes.left || routes.up;
      if (!open) return;
      if (step === "next") deck.next();
      else deck.prev();
      event.preventDefault();
    } catch (_) {}
  });
})();`;

export const CANVAS_LIBRARY_KIT: Readonly<Record<CanvasDesignKitLibrary, CanvasLibraryKitEntry>> = {
  three: {
    library: "three",
    name: "three.js",
    packageName: "three",
    version: "0.187.0",
    licence: "MIT",
    global: "THREE",
    form: "module-pair",
    files: [
      {
        path: "build/three.core.js",
        copy: "three.core.js",
        bytes: 1_474_799,
        sha256: "613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578",
      },
      {
        path: "build/three.module.js",
        copy: "three.module.js",
        bytes: 658_900,
        sha256: "104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341",
      },
    ],
    notices: [
      {
        packageName: "three",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/three/LICENSE",
          bytes: 1_081,
          sha256: "8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc",
        },
      },
    ],
  },
  d3: {
    library: "d3",
    name: "D3",
    packageName: "d3",
    version: "7.9.2",
    licence: "ISC",
    global: "d3",
    form: "classic",
    files: [
      {
        path: "dist/d3.min.js",
        copy: "d3.min.js",
        bytes: 280_622,
        sha256: "912111098ea99503a6f4967361d2bbdc9dbf58cf9c678c8e27e5b02d1a07f0c1",
      },
    ],
    // The same build, unminified.
    scriptPaths: ["dist/d3.js"],
    // `d3-delaunay` in the published file bundles these two.
    notices: [
      {
        packageName: "d3",
        licence: "ISC",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/d3/LICENSE",
          bytes: 731,
          sha256: "2a6d2d5f32ba0b755ddbc1c833f766e30cdbe6ebe9a6d4e3e24427721f0b63d3",
        },
      },
      {
        packageName: "delaunator",
        licence: "ISC",
        bundled: true,
        file: {
          path: "LICENSE",
          copy: "licenses/d3/delaunator/LICENSE",
          bytes: 738,
          sha256: "0b348fff56384b43dbb37593906904e56d0f9deb51eae590d4dc6d427fbf1808",
        },
      },
      {
        packageName: "robust-predicates",
        licence: "Unlicense",
        bundled: true,
        file: {
          path: "LICENSE",
          copy: "licenses/d3/robust-predicates/LICENSE",
          bytes: 1_210,
          sha256: "88d9b4eb60579c191ec391ca04c16130572d7eedc4a86daa58bf28c6e14c9bcd",
        },
      },
    ],
  },
  anime: {
    library: "anime",
    name: "anime.js",
    packageName: "animejs",
    version: "5.1.0",
    licence: "MIT",
    global: "anime",
    form: "classic",
    files: [
      {
        path: "dist/bundles/anime.umd.min.js",
        copy: "anime.umd.min.js",
        bytes: 131_263,
        sha256: "9df840054841d06180fd6c745210647316baaef08b63b066497c38c4590defd2",
      },
    ],
    // The same build, unminified; its module builds define no global.
    scriptPaths: ["dist/bundles/anime.umd.js"],
    notices: [
      {
        packageName: "animejs",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE.md",
          copy: "licenses/animejs/LICENSE.md",
          bytes: 1_075,
          sha256: "3f3e835a9952cfc2a6ca836fb95b3257c981f24fa3ef51249055acb09931897b",
        },
      },
    ],
  },
  react: {
    library: "react",
    name: "React",
    packageName: "react",
    version: "19.3.1",
    licence: "MIT",
    global: "React",
    form: "commonjs",
    files: [
      {
        path: "cjs/react.production.js",
        copy: "react.production.js",
        bytes: 18_040,
        sha256: "0b5529981841afa1b58c76ba85c29bb681ff5f07cd8cde6a10b967d3915b8e1c",
      },
      {
        packageName: "scheduler",
        path: "cjs/scheduler.production.js",
        copy: "scheduler.production.js",
        bytes: 10_181,
        sha256: "679adff761d31e9426604f80c0e99be44a3e6f4c6834b0218ecf0312a67c171f",
      },
      {
        packageName: "react-dom",
        path: "cjs/react-dom.production.js",
        copy: "react-dom.production.js",
        bytes: 7_326,
        sha256: "7a05d7f7bb2b02aae84018a88d4815a2181eef48d2cb8172d403eaa2b131eefd",
      },
      {
        packageName: "react-dom",
        path: "cjs/react-dom-client.production.js",
        copy: "react-dom-client.production.js",
        bytes: 625_168,
        sha256: "a319b413b7a19ee34422d9a12a8e7afd003c07846716d278ba1a0898e8cb6251",
      },
    ],
    modules: ["react", "scheduler", "react-dom", "react-dom/client"],
    companions: ["react-dom"],
    // `ReactDOM` holds the client too, so `ReactDOM.createRoot` is there.
    globals: { React: ["react"], ReactDOM: ["react-dom", "react-dom/client"] },
    notices: [
      {
        packageName: "react",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/react/LICENSE",
          bytes: 1_088,
          sha256: "da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93",
        },
      },
      {
        packageName: "react-dom",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/react-dom/LICENSE",
          bytes: 1_088,
          sha256: "da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93",
        },
      },
      {
        packageName: "scheduler",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/scheduler/LICENSE",
          bytes: 1_088,
          sha256: "da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93",
        },
      },
    ],
  },
  reveal: {
    library: "reveal",
    name: "reveal.js",
    packageName: "reveal.js",
    version: "6.0.2",
    licence: "MIT",
    global: "Reveal",
    form: "classic",
    files: [
      {
        path: "dist/reveal.js",
        copy: "reveal.js",
        bytes: 118_912,
        sha256: "aa1bbbf2617b23a623b23612cb3c5bdb63de512e652bf20fcfa832b045d37844",
      },
    ],
    // Its plugins and themes are published beside it and are not in the kit.
    stylesheets: [
      {
        path: "dist/reveal.css",
        copy: "reveal.css",
        bytes: 53_963,
        sha256: "615ee850cbbb98a0f688b60ed37b21819a3f54c9f3e6f20e33e63693ab74a0c0",
      },
    ],
    // reveal.js sizes a slideshow from its root, which its stylesheet sizes
    // to the root's parent; a design's frame has no height of its own, so a
    // root that is the frame's child, or its wrapper's, takes the frame's.
    frameRules: ":where(.octant-frame, .octant-frame > div) > .reveal { height: 100vh; }",
    frameScript: REVEAL_STEP_GLUE,
    notices: [
      {
        packageName: "reveal.js",
        licence: "MIT",
        bundled: false,
        file: {
          path: "LICENSE",
          copy: "licenses/reveal.js/LICENSE",
          bytes: 1_108,
          sha256: "b2883e4b610bfa1b4d8fff84c4d4b825cc7d553cbd9fec4777c04068a2859dc0",
        },
      },
      // reveal.js's build bundles fitty 2.4.2, which sizes its fitted text;
      // fitty is only a development dependency of reveal.js, so it is not
      // installed with it and its licence, from its published 2.4.2
      // package, is kept here.
      {
        packageName: "fitty",
        licence: "MIT",
        bundled: true,
        file: {
          path: "LICENSE",
          copy: "licenses/reveal.js/fitty/LICENSE",
          bytes: 1_084,
          sha256: "53e4fe18b1542d7c8193cc5a733624aa77b09542730e447736dd6ea8ac0e5c66",
        },
        text: [
          "Copyright (c) 2017-2021 Rik Schennink - All rights reserved.",
          "",
          'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
          "",
          "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.",
          "",
          'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
        ].join("\n"),
      },
    ],
  },
};

/** The libraries a design names, once each, in the order the kit writes them. */
export function canvasLibraryKitOrder(
  libraries: ReadonlyArray<CanvasDesignKitLibrary> | undefined,
): ReadonlyArray<CanvasDesignKitLibrary> {
  const named = new Set(libraries ?? []);
  return CANVAS_DESIGN_KIT_LIBRARIES.filter((library) => named.has(library));
}

export type CanvasLibraryKitScript =
  | {
      readonly kind: "script";
      readonly text: string;
      /** The library's style element's text, for a library with stylesheets. */
      readonly style?: string;
    }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * Text that could end the `<script>` element it is written into, or switch
 * the parser into a state where a later `</script>` does not end it.
 */
const ENDS_ITS_ELEMENT = /<\/script|<!--/i;
/** Text that could end the `<style>` element it is written into. */
const ENDS_ITS_STYLE = /<\/style/i;

/**
 * The one classic script a library is written into a page as, from the text
 * of its files in the order its entry lists them, after a comment holding the
 * text of each licence its entry lists, in that order too, and for a library
 * with stylesheets their text, after the same comment, with the entry's frame
 * rules last. Refused when the text is not the shape the entry says, or could
 * end its element or comment; the caller has already matched the bytes to
 * their pins.
 */
export function canvasLibraryKitScript(
  entry: CanvasLibraryKitEntry,
  texts: ReadonlyArray<string>,
  notices: ReadonlyArray<string>,
  stylesheets: ReadonlyArray<string> = [],
): CanvasLibraryKitScript {
  if (texts.length !== entry.files.length) {
    return { kind: "refused", reason: `${entry.name} is missing a file.` };
  }
  if (stylesheets.length !== (entry.stylesheets ?? []).length) {
    return { kind: "refused", reason: `${entry.name} is missing a stylesheet.` };
  }
  if (notices.length !== entry.notices.length) {
    return { kind: "refused", reason: `${entry.name} is missing a licence.` };
  }
  if (
    notices.some(
      (notice) =>
        notice.includes("*/") || ENDS_ITS_ELEMENT.test(notice) || ENDS_ITS_STYLE.test(notice),
    )
  ) {
    return { kind: "refused", reason: `${entry.name} has a licence that could end its comment.` };
  }
  const text =
    entry.form === "classic"
      ? texts[0]
      : entry.form === "module-pair"
        ? joinModulePair(entry.global, texts[0], texts[1])
        : joinCommonJs(entry.modules ?? [], entry.globals ?? {}, texts);
  const joined =
    text === undefined || entry.frameScript === undefined ? text : `${text}\n${entry.frameScript}`;
  if (joined === undefined) {
    return { kind: "refused", reason: `${entry.name} is not in the shape the kit reads.` };
  }
  if (ENDS_ITS_ELEMENT.test(joined)) {
    return { kind: "refused", reason: `${entry.name} holds text that could end its script.` };
  }
  const style = [...stylesheets, ...(entry.frameRules === undefined ? [] : [entry.frameRules])];
  if (style.some((part) => ENDS_ITS_STYLE.test(part))) {
    return {
      kind: "refused",
      reason: `${entry.name} has a stylesheet that could end its element.`,
    };
  }
  const carried = entry.notices.map((notice, index) => {
    const from = notice.bundled ? `, bundled in ${entry.packageName}` : "";
    return `${notice.packageName} (${notice.licence}${from}):\n\n${(notices[index] ?? "").trimEnd()}`;
  });
  const licences = `${carried.join("\n\n")}\n*/`;
  const comment = `/*! ${entry.name} ${entry.version}, from Octant's library kit, with the licences its file carries.\n\n${licences}`;
  return {
    kind: "script",
    text: `${comment}\n${joined}`,
    ...(stylesheets.length === 0
      ? {}
      : {
          style: `/*! ${entry.name} ${entry.version}'s stylesheet, from Octant's library kit, with the licences its file carries.\n\n${licences}\n${style.join("\n")}`,
        }),
  };
}

const IMPORT_FROM_FIRST = /^import \{([^}]*)\} from '\.\/[\w.-]+\.js';[ \t]*$/;
const EXPORT_FROM_FIRST = /^export \{([^}]*)\} from '\.\/[\w.-]+\.js';[ \t]*$/;
const EXPORT_OWN = /^export \{([^}]*)\};?[ \t]*$/;
const MODULE_STATEMENT = /^(?:import|export)\b/;

interface Binding {
  /** The name inside the module. */
  readonly local: string;
  /** The name it is imported or exported as. */
  readonly outer: string;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function bindings(list: string): ReadonlyArray<Binding> | undefined {
  const parsed: Binding[] = [];
  for (const part of list.split(",")) {
    const words = part.trim().split(/\s+/);
    if (words.length === 1 && words[0] === "") continue;
    const [local, as, outer] = words;
    if (local === undefined || !IDENTIFIER.test(local)) return undefined;
    if (words.length === 1) parsed.push({ local, outer: local });
    else if (words.length === 3 && as === "as" && outer !== undefined && IDENTIFIER.test(outer)) {
      parsed.push({ local, outer });
    } else return undefined;
  }
  return parsed;
}

/**
 * An ES module and the module it imports, as one classic script that sets
 * `globalThis[global]` to a frozen object of what the second exports. Each
 * module keeps its own function scope, in strict mode as a module runs, and
 * the first's exports are what the second imports. Read narrowly: the first
 * may hold one `export { … };` and no import; the second one named import
 * and one re-export from the first and one `export { … };`. Anything else,
 * or `import.meta` or a dynamic import anywhere, is not this shape.
 */
function joinModulePair(
  global: string,
  first: string | undefined,
  second: string | undefined,
): string | undefined {
  if (first === undefined || second === undefined) return undefined;
  if (/\bimport\s*\.\s*meta\b|\bimport\s*\(/.test(`${first}\n${second}`)) return undefined;
  const firstLines = first.split("\n");
  const firstStatements = firstLines.flatMap((line, index) =>
    MODULE_STATEMENT.test(line) ? [index] : [],
  );
  if (firstStatements.length !== 1) return undefined;
  const firstAt = firstStatements[0] ?? -1;
  const firstExports = bindings(EXPORT_OWN.exec(firstLines[firstAt] ?? "")?.[1] ?? "");
  if (firstExports === undefined || firstExports.length === 0) return undefined;
  const secondLines = second.split("\n");
  let imported: ReadonlyArray<Binding> | undefined;
  let reexported: ReadonlyArray<Binding> | undefined;
  let exported: ReadonlyArray<Binding> | undefined;
  const body: string[] = [];
  for (const line of secondLines) {
    if (!MODULE_STATEMENT.test(line)) {
      body.push(line);
      continue;
    }
    const importList = IMPORT_FROM_FIRST.exec(line)?.[1];
    const reexportList = EXPORT_FROM_FIRST.exec(line)?.[1];
    const exportList = EXPORT_OWN.exec(line)?.[1];
    if (importList !== undefined && imported === undefined) imported = bindings(importList);
    else if (reexportList !== undefined && reexported === undefined) {
      reexported = bindings(reexportList);
    } else if (exportList !== undefined && exported === undefined) exported = bindings(exportList);
    else return undefined;
    // A list that could not be read leaves its slot unset, which fails below.
    body.push("");
  }
  if (imported === undefined || reexported === undefined || exported === undefined) {
    return undefined;
  }
  const firstNames = new Set(firstExports.map((binding) => binding.outer));
  if (![...imported, ...reexported].every((binding) => firstNames.has(binding.local))) {
    return undefined;
  }
  const record = (list: ReadonlyArray<Binding>) =>
    list.map((binding) => `${binding.outer}: ${binding.local}`).join(", ");
  const firstBody = firstLines.map((line, index) => (index === firstAt ? "" : line)).join("\n");
  const take = imported.map((binding) => `${binding.local}: ${binding.outer}`).join(", ");
  const passOn = reexported
    .map((binding) => `${binding.outer}: __octantKitFirst.${binding.local}`)
    .join(", ");
  return [
    "(function () {",
    '"use strict";',
    "var __octantKitFirst = (function () {",
    firstBody,
    `return { ${record(firstExports)} };`,
    "})();",
    "var __octantKitSecond = (function () {",
    `const { ${take} } = __octantKitFirst;`,
    body.join("\n"),
    `return { ${record(exported)} };`,
    "})();",
    `globalThis[${JSON.stringify(global)}] = Object.freeze(Object.assign({ ${passOn} }, __octantKitSecond));`,
    "})();",
  ].join("\n");
}

const MODULE_NAME = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?$/;

/**
 * CommonJS modules as one classic script that sets each global to the
 * exports of the modules it names. Each module runs once, in order, in its own
 * function scope, and its `require` hands it only a module that ran before it.
 */
function joinCommonJs(
  modules: ReadonlyArray<string>,
  globals: Readonly<Record<string, ReadonlyArray<string>>>,
  texts: ReadonlyArray<string>,
): string | undefined {
  if (modules.length !== texts.length || modules.length === 0) return undefined;
  if (!modules.every((name) => MODULE_NAME.test(name))) return undefined;
  const named = new Set(modules);
  const entries = Object.entries(globals);
  if (entries.length === 0) return undefined;
  for (const [global, from] of entries) {
    if (!IDENTIFIER.test(global) || from.length === 0) return undefined;
    if (!from.every((name) => named.has(name))) return undefined;
  }
  if (texts.some((text) => /\bimport\s*\.\s*meta\b|\bimport\s*\(/.test(text))) return undefined;
  const parts = [
    "(function () {",
    '"use strict";',
    "var __octantKitModules = {};",
    "var __octantKitRequire = function (name) {",
    "  if (Object.prototype.hasOwnProperty.call(__octantKitModules, name)) return __octantKitModules[name];",
    '  throw new Error("Octant\'s library kit has no module " + name + " here.");',
    "};",
  ];
  modules.forEach((name, index) => {
    parts.push(
      `__octantKitModules[${JSON.stringify(name)}] = (function (require) {`,
      "var module = { exports: {} };",
      "var exports = module.exports;",
      texts[index] ?? "",
      "return module.exports;",
      "})(__octantKitRequire);",
    );
  });
  for (const [global, from] of entries) {
    const value =
      from.length === 1
        ? `__octantKitModules[${JSON.stringify(from[0])}]`
        : `Object.freeze(Object.assign({}, ${from.map((name) => `__octantKitModules[${JSON.stringify(name)}]`).join(", ")}))`;
    parts.push(`globalThis[${JSON.stringify(global)}] = ${value};`);
  }
  parts.push("})();");
  return parts.join("\n");
}
