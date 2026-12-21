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
 * from this host's own install, never fetched, each file and each licence it
 * carries matched to its pinned length and SHA-256 before it is used. A
 * packaged app keeps a copy of each beside the built server (`canvas-kit`); a
 * checkout reads the package. A library read whole is kept for the process; a
 * refusal is not, so a library installed or repaired later is read again, and
 * a page is never drawn with a library that differs from its pin.
 */

export type CanvasLibraryKitLoad =
  | {
      readonly status: "ready";
      readonly scripts: ReadonlyArray<string>;
      /** The style elements' text of the libraries with stylesheets, in the kit's order. */
      readonly styles: ReadonlyArray<string>;
    }
  | { readonly status: "refused"; readonly library: string; readonly reason: string };

/**
 * Reads one file of a package, a library or a licence it carries, or
 * `undefined` when none of its places holds it.
 */
export type CanvasLibraryKitReader = (
  packageName: string,
  file: CanvasLibraryKitFile,
) => Uint8Array | undefined;

function readInstalledKitFile(
  packageName: string,
  file: CanvasLibraryKitFile,
): Uint8Array | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const places = [join(here, "canvas-kit", file.copy)];
  // The package, as module resolution would find it: in the nearest
  // `node_modules` from here up.
  for (let folder = here; ; folder = dirname(folder)) {
    places.push(join(folder, "node_modules", packageName, file.path));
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

type CanvasLibraryKitWritten = Extract<CanvasLibraryKitScript, { readonly kind: "script" }>;

const read = new Map<CanvasDesignKitLibrary, CanvasLibraryKitWritten>();

type PinnedRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "differs" };

/** One pinned file's text, or why it cannot be used. */
function readPinned(
  reader: CanvasLibraryKitReader,
  packageName: string,
  file: CanvasLibraryKitFile,
): PinnedRead {
  const bytes = reader(packageName, file);
  if (bytes === undefined) return { kind: "missing" };
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (bytes.byteLength !== file.bytes || digest !== file.sha256) return { kind: "differs" };
  try {
    return { kind: "read", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { kind: "differs" };
  }
}

function loadLibrary(
  entry: CanvasLibraryKitEntry,
  reader: CanvasLibraryKitReader,
): CanvasLibraryKitScript {
  const texts: string[] = [];
  for (const file of [...entry.files, ...(entry.stylesheets ?? [])]) {
    const got = readPinned(reader, file.packageName ?? entry.packageName, file);
    if (got.kind !== "read") {
      return {
        kind: "refused",
        reason:
          got.kind === "missing"
            ? `${entry.name} is not installed on this computer.`
            : `${entry.name} on this computer is not the version Octant admits (${entry.version}).`,
      };
    }
    texts.push(got.text);
  }
  const notices: string[] = [];
  for (const notice of entry.notices) {
    // A licence the kit keeps is pinned as one read from a package is.
    const kept = notice.text;
    const got = readPinned(
      kept === undefined ? reader : () => new TextEncoder().encode(kept),
      notice.packageName,
      notice.file,
    );
    if (got.kind !== "read") {
      return {
        kind: "refused",
        reason:
          got.kind === "missing"
            ? `The licence of ${notice.packageName}, which ${entry.name} carries, is not installed on this computer.`
            : `The licence of ${notice.packageName}, which ${entry.name} carries, is not the one Octant admits.`,
      };
    }
    notices.push(got.text);
  }
  return canvasLibraryKitScript(
    entry,
    texts.slice(0, entry.files.length),
    notices,
    texts.slice(entry.files.length),
  );
}

/**
 * The scripts for the libraries a design names, in the kit's order, and the
 * styles of those with stylesheets, or why one cannot be written. A design
 * that names none gets none. Pass `reader` only to stand in for the install;
 * it bypasses what this process kept.
 */
export function loadCanvasLibraryKit(
  libraries: ReadonlyArray<CanvasDesignKitLibrary> | undefined,
  reader?: CanvasLibraryKitReader,
): CanvasLibraryKitLoad {
  const scripts: string[] = [];
  const styles: string[] = [];
  for (const library of canvasLibraryKitOrder(libraries)) {
    const entry = CANVAS_LIBRARY_KIT[library];
    const kept = reader === undefined ? read.get(library) : undefined;
    const script: CanvasLibraryKitScript =
      kept ?? loadLibrary(entry, reader ?? readInstalledKitFile);
    if (script.kind === "refused") {
      return { status: "refused", library: entry.name, reason: script.reason };
    }
    if (reader === undefined && kept === undefined) read.set(library, script);
    scripts.push(script.text);
    if (script.style !== undefined) styles.push(script.style);
  }
  return { status: "ready", scripts, styles };
}
