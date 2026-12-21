import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANVAS_LIBRARY_KIT,
  canvasLibraryKitOrder,
  canvasLibraryKitScript,
  canvasDesignMarkupHasJsx,
  type CanvasDesignKitLibrary,
  type CanvasLibraryKitFile,
} from "./shareKit.ts";

/**
 * The library kit as this service writes it into a running frame: the same
 * pinned packages the app's host reads, from this service's own install,
 * never fetched. Each file and each licence it carries must match its pinned
 * length and SHA-256 before it is used, and a library that is missing or
 * differs refuses the page with the reason rather than drawing it without.
 * A library read whole is kept for the process; a refusal is not.
 */

export type ShareKitLoad =
  | {
      readonly status: "ready";
      readonly scripts: ReadonlyArray<string>;
      /** The style elements' text of the libraries with stylesheets, in the kit's order. */
      readonly styles: ReadonlyArray<string>;
    }
  | { readonly status: "refused"; readonly library: string; readonly reason: string };

/** Reads one file of a package, or `undefined` when this install lacks it. */
export type ShareKitReader = (
  packageName: string,
  file: CanvasLibraryKitFile,
) => Uint8Array | undefined;

function readInstalled(packageName: string, file: CanvasLibraryKitFile): Uint8Array | undefined {
  // The package as module resolution would find it, in the nearest
  // `node_modules` from here up; a package's own exports may not name the
  // published file, so it is read by its path.
  for (let folder = dirname(fileURLToPath(import.meta.url)); ; folder = dirname(folder)) {
    try {
      return new Uint8Array(readFileSync(join(folder, "node_modules", packageName, file.path)));
    } catch {
      // Not here; look one folder up.
    }
    if (dirname(folder) === folder) return undefined;
  }
}

interface ShareKitLibrary {
  readonly script: string;
  readonly style?: string;
}

const kept = new Map<CanvasDesignKitLibrary, ShareKitLibrary>();

function pinnedText(
  reader: ShareKitReader,
  packageName: string,
  file: CanvasLibraryKitFile,
): string | "missing" | "differs" {
  const bytes = reader(packageName, file);
  if (bytes === undefined) return "missing";
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (bytes.byteLength !== file.bytes || digest !== file.sha256) return "differs";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "differs";
  }
}

function loadLibrary(
  library: CanvasDesignKitLibrary,
  reader: ShareKitReader,
): ShareKitLibrary | { readonly reason: string } {
  const entry = CANVAS_LIBRARY_KIT[library];
  const texts: string[] = [];
  for (const file of [...entry.files, ...(entry.stylesheets ?? [])]) {
    const text = pinnedText(reader, file.packageName ?? entry.packageName, file);
    if (text === "missing") return { reason: `${entry.name} is not installed on this service.` };
    if (text === "differs") {
      return {
        reason: `${entry.name} on this service is not the version Octant admits (${entry.version}).`,
      };
    }
    texts.push(text);
  }
  const notices: string[] = [];
  for (const notice of entry.notices) {
    // A licence the kit keeps is pinned as one read from a package is.
    const kept = notice.text;
    const text = pinnedText(
      kept === undefined ? reader : () => new TextEncoder().encode(kept),
      notice.packageName,
      notice.file,
    );
    if (text === "missing" || text === "differs") {
      return {
        reason: `The licence of ${notice.packageName}, which ${entry.name} carries, is not the one Octant admits on this service.`,
      };
    }
    notices.push(text);
  }
  const script = canvasLibraryKitScript(
    entry,
    texts.slice(0, entry.files.length),
    notices,
    texts.slice(entry.files.length),
  );
  if (script.kind === "refused") return { reason: script.reason };
  return script.style === undefined
    ? { script: script.text }
    : { script: script.text, style: script.style };
}

/**
 * The scripts for the libraries a design names, in the kit's order, and the
 * styles of those with stylesheets, or why one cannot be written. Pass
 * `reader` only to stand in for the install; it bypasses what this process
 * kept.
 */
export function loadShareKit(
  libraries: ReadonlyArray<CanvasDesignKitLibrary> | undefined,
  reader?: ShareKitReader,
): ShareKitLoad {
  const scripts: string[] = [];
  const styles: string[] = [];
  for (const library of canvasLibraryKitOrder(libraries)) {
    const held = reader === undefined ? kept.get(library) : undefined;
    const loaded = held ?? loadLibrary(library, reader ?? readInstalled);
    if ("reason" in loaded) {
      return {
        status: "refused",
        library: CANVAS_LIBRARY_KIT[library].name,
        reason: loaded.reason,
      };
    }
    if (reader === undefined && held === undefined) kept.set(library, loaded);
    scripts.push(loaded.script);
    if (loaded.style !== undefined) styles.push(loaded.style);
  }
  return { status: "ready", scripts, styles };
}

/** Why this service cannot run a design that runs script, or undefined when it can. */
export type ShareRunBlocker =
  | { readonly kind: "kit"; readonly library: string; readonly reason: string }
  | { readonly kind: "jsx" }
  | { readonly kind: "data" };

/**
 * What keeps a running design from running here: a kit library this service
 * cannot write as pinned; a script written as JSX that came without the plain
 * script Octant's host made of it (share version 36), since this service
 * transforms nothing; or the Canvas's tables and sheets, whose values only
 * the host writes into a page.
 */
export function shareRunBlocker(block: {
  readonly libraries?: ReadonlyArray<CanvasDesignKitLibrary> | undefined;
  readonly data?: ReadonlyArray<unknown> | undefined;
  readonly frames: ReadonlyArray<{
    readonly html: string;
    readonly runningHtml?: string | undefined;
  }>;
}): ShareRunBlocker | undefined {
  if ((block.data?.length ?? 0) > 0) return { kind: "data" };
  if (
    block.frames.some(
      (frame) => frame.runningHtml === undefined && canvasDesignMarkupHasJsx(frame.html),
    )
  ) {
    return { kind: "jsx" };
  }
  const kit = loadShareKit(block.libraries);
  return kit.status === "refused"
    ? { kind: "kit", library: kit.library, reason: kit.reason }
    : undefined;
}
