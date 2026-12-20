import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CanvasDesignKitLibrary } from "@octant/contracts/canvas";
import {
  CANVAS_LIBRARY_KIT,
  canvasLibraryKitOrder,
  canvasLibraryKitScript,
  type CanvasLibraryKitEntry,
  type CanvasLibraryKitFile,
  type CanvasLibraryKitScript,
} from "@octant/domain";

/**
 * The kit libraries a running page names, as the host writes them in: read
 * from this host's own install, never fetched, each file matched to its pinned
 * length and SHA-256 before it is used. A packaged app keeps a copy of each
 * file beside the built server (`canvas-kit`); a checkout reads the package.
 * A library is read once a process; what it read, or why it could not, is
 * kept, so a page is never drawn with a library that differs from its pin.
 */

export type CanvasLibraryKitLoad =
  | { readonly status: "ready"; readonly scripts: ReadonlyArray<string> }
  | { readonly status: "refused"; readonly library: string; readonly reason: string };

/** Reads one file of a library, or `undefined` when none of its places holds it. */
export type CanvasLibraryKitReader = (
  entry: CanvasLibraryKitEntry,
  file: CanvasLibraryKitFile,
) => Uint8Array | undefined;

function readInstalledKitFile(
  entry: CanvasLibraryKitEntry,
  file: CanvasLibraryKitFile,
): Uint8Array | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const places = [join(here, "canvas-kit", file.copy)];
  // The package, as module resolution would find it: in the nearest
  // `node_modules` from here up.
  for (let folder = here; ; folder = dirname(folder)) {
    places.push(join(folder, "node_modules", entry.packageName, file.path));
    if (dirname(folder) === folder) break;
  }
  for (const place of places) {
    try {
      return new Uint8Array(readFileSync(place));
    } catch {
      // Not here; try the next place.
    }
  }
  return undefined;
}

const read = new Map<CanvasDesignKitLibrary, CanvasLibraryKitScript>();

function loadLibrary(
  entry: CanvasLibraryKitEntry,
  reader: CanvasLibraryKitReader,
): CanvasLibraryKitScript {
  const texts: string[] = [];
  for (const file of entry.files) {
    const bytes = reader(entry, file);
    if (bytes === undefined) {
      return { kind: "refused", reason: `${entry.name} is not installed on this computer.` };
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== file.bytes || digest !== file.sha256) {
      return {
        kind: "refused",
        reason: `${entry.name} on this computer is not the version Octant admits (${entry.version}).`,
      };
    }
    texts.push(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  return canvasLibraryKitScript(entry, texts);
}

/**
 * The scripts for the libraries a design names, in the kit's order, or why
 * one cannot be written. A design that names none gets none. Pass `reader`
 * only to stand in for the install; it bypasses what this process kept.
 */
export function loadCanvasLibraryKit(
  libraries: ReadonlyArray<CanvasDesignKitLibrary> | undefined,
  reader?: CanvasLibraryKitReader,
): CanvasLibraryKitLoad {
  const scripts: string[] = [];
  for (const library of canvasLibraryKitOrder(libraries)) {
    const entry = CANVAS_LIBRARY_KIT[library];
    let script: CanvasLibraryKitScript;
    if (reader !== undefined) script = loadLibrary(entry, reader);
    else {
      const kept = read.get(library);
      script = kept ?? loadLibrary(entry, readInstalledKitFile);
      if (kept === undefined) read.set(library, script);
    }
    if (script.kind === "refused") {
      return { status: "refused", library: entry.name, reason: script.reason };
    }
    scripts.push(script.text);
  }
  return { status: "ready", scripts };
}
