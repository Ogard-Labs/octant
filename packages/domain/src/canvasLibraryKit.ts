import { CANVAS_DESIGN_KIT_LIBRARIES, type CanvasDesignKitLibrary } from "@octant/contracts/canvas";

/**
 * The offline library kit: the libraries a running design may name, each
 * pinned to one exact version of a package whose licence Octant admits, read
 * from the host's own install and written into the design's page as one
 * classic script before the design's own, after a comment holding the
 * licences its file carries. Nothing here is fetched, and a library whose
 * bytes differ from its pin is never written.
 */

/** One file a kit library is read from, exactly as its package publishes it. */
export interface CanvasLibraryKitFile {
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
   * joined in order (the second file imports the first).
   */
  readonly form: "classic" | "module-pair";
  readonly files: ReadonlyArray<CanvasLibraryKitFile>;
  /** Its own licence first, then those of the packages its file bundles. */
  readonly notices: ReadonlyArray<CanvasLibraryKitNotice>;
}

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
};

/** The libraries a design names, once each, in the order the kit writes them. */
export function canvasLibraryKitOrder(
  libraries: ReadonlyArray<CanvasDesignKitLibrary> | undefined,
): ReadonlyArray<CanvasDesignKitLibrary> {
  const named = new Set(libraries ?? []);
  return CANVAS_DESIGN_KIT_LIBRARIES.filter((library) => named.has(library));
}

export type CanvasLibraryKitScript =
  | { readonly kind: "script"; readonly text: string }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * Text that could end the `<script>` element it is written into, or switch
 * the parser into a state where a later `</script>` does not end it.
 */
const ENDS_ITS_ELEMENT = /<\/script|<!--/i;

/**
 * The one classic script a library is written into a page as, from the text
 * of its files in the order its entry lists them, after a comment holding the
 * text of each licence its entry lists, in that order too. Refused when the
 * text is not the shape the entry says, or could end its element or comment;
 * the caller has already matched the bytes to their pins.
 */
export function canvasLibraryKitScript(
  entry: CanvasLibraryKitEntry,
  texts: ReadonlyArray<string>,
  notices: ReadonlyArray<string>,
): CanvasLibraryKitScript {
  if (texts.length !== entry.files.length) {
    return { kind: "refused", reason: `${entry.name} is missing a file.` };
  }
  if (notices.length !== entry.notices.length) {
    return { kind: "refused", reason: `${entry.name} is missing a licence.` };
  }
  if (notices.some((notice) => notice.includes("*/") || ENDS_ITS_ELEMENT.test(notice))) {
    return { kind: "refused", reason: `${entry.name} has a licence that could end its comment.` };
  }
  const text =
    entry.form === "classic" ? texts[0] : joinModulePair(entry.global, texts[0], texts[1]);
  if (text === undefined) {
    return { kind: "refused", reason: `${entry.name} is not in the shape the kit reads.` };
  }
  if (ENDS_ITS_ELEMENT.test(text)) {
    return { kind: "refused", reason: `${entry.name} holds text that could end its script.` };
  }
  const carried = entry.notices.map((notice, index) => {
    const from = notice.bundled ? `, bundled in ${entry.packageName}` : "";
    return `${notice.packageName} (${notice.licence}${from}):\n\n${(notices[index] ?? "").trimEnd()}`;
  });
  const comment = `/*! ${entry.name} ${entry.version}, from Octant's library kit, with the licences its file carries.\n\n${carried.join("\n\n")}\n*/`;
  return { kind: "script", text: `${comment}\n${text}` };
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
