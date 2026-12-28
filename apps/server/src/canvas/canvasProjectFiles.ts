import { CANVAS_PROJECT_FILE_MATCHES } from "@octant/contracts/canvas-project-files";
import {
  canvasInlineReference,
  canvasInlineReferenceHref,
} from "@octant/domain/canvas-document-policy";
import { readCheckoutCandidates, type CheckoutCandidates } from "../checkout/checkoutCandidates";
import {
  liveCodeDirectoryPort,
  type CodeDirectoryPort,
  type CodeDirectoryStat,
} from "../checkout/codeDirectoryPort";
import {
  joinCodePath,
  readContainedDirectoryNames,
  resolveContainedPath,
} from "../checkout/codePathConfinement";
import { secretGuardRefusal } from "../process/secretGuard";

/** The folders a search never descends into, as a Code search does not. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([".git", "node_modules"]);
/** How many entries one search may resolve, folders included. */
const MAX_ENTRIES = 5_000;
/** How deep below the Project's folder a search looks. */
const MAX_DEPTH = 8;
/** How many names one folder read may cost. */
const MAX_NAMES_PER_FOLDER = 4_000;

export interface CanvasProjectFileSearchInput {
  /** The Project's folder, as the host records its binding. */
  readonly root: string;
  /** Plain words the path holds, matched without case; never a pattern. */
  readonly query: string;
  readonly signal: AbortSignal;
  readonly port?: CodeDirectoryPort;
  /** Git's own list of the folder's files; the walk stands in where Git cannot answer. */
  readonly candidates?: (root: string, signal: AbortSignal) => Promise<CheckoutCandidates>;
  /** Why a path is protected, or undefined; the host's own guard by default. */
  readonly protectedRefusal?: (path: string) => string | undefined;
  readonly maxEntries?: number;
}

export type CanvasProjectFileSearch =
  | {
      readonly kind: "listed";
      readonly paths: ReadonlyArray<string>;
      readonly truncated: boolean;
    }
  | { readonly kind: "unavailable" };

/**
 * The files of a Project's folder whose path holds the words, for `@` in a
 * Canvas document: each by its path relative to the folder, at most
 * {@link CANVAS_PROJECT_FILE_MATCHES}. It reads names only, never a file's
 * bytes, and every path runs the confinement a Code search runs, so a link
 * inside the folder cannot make it list the rest of the host. A protected
 * file, such as one holding keys, is never offered, and neither is a path a
 * file reference cannot name.
 */
export async function searchCanvasProjectFiles(
  input: CanvasProjectFileSearchInput,
): Promise<CanvasProjectFileSearch> {
  const port = input.port ?? liveCodeDirectoryPort;
  const protectedRefusal = input.protectedRefusal ?? ((path: string) => secretGuardRefusal(path));
  const needle = input.query.trim().toLowerCase();
  let root: { readonly canonical: string; readonly stat: CodeDirectoryStat };
  try {
    const canonical = await port.realpath(input.root);
    const stat = await port.stat(canonical);
    if (!stat.isDirectory) return { kind: "unavailable" };
    root = { canonical, stat };
  } catch {
    return { kind: "unavailable" };
  }
  const paths: string[] = [];
  /** More files matched than one answer holds. */
  let more = false;
  const offer = async (path: string, knownFile: boolean): Promise<void> => {
    if (needle !== "" && !path.toLowerCase().includes(needle)) return;
    const named = canvasInlineReference(canvasInlineReferenceHref({ kind: "file", path }));
    if (named?.kind !== "file" || named.path !== path) return;
    const absolute = joinCodePath(root.canonical, path);
    if (protectedRefusal(absolute) !== undefined) return;
    if (!knownFile) {
      const resolved = await resolveContainedPath(port, root.canonical, absolute);
      if (resolved === undefined || !resolved.stat.isFile) return;
    }
    if (paths.length >= CANVAS_PROJECT_FILE_MATCHES) {
      more = true;
      return;
    }
    paths.push(path);
  };

  const listed = await (input.candidates ?? readCheckoutCandidates)(
    root.canonical,
    input.signal,
  ).catch((): CheckoutCandidates => ({ status: "not-git" }));
  if (listed.status === "listed") {
    for (const path of listed.paths) {
      if (input.signal.aborted || more) break;
      await offer(path, false);
    }
    return { kind: "listed", paths, truncated: more || listed.truncated };
  }

  // A folder Git does not keep is walked, breadth first, within its bounds.
  const maxEntries = input.maxEntries ?? MAX_ENTRIES;
  let examined = 0;
  let bounded = false;
  const queue: Array<{
    readonly canonical: string;
    readonly stat: CodeDirectoryStat;
    readonly relative: string;
    readonly depth: number;
  }> = [{ ...root, relative: "", depth: 0 }];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (input.signal.aborted || more || bounded) break;
    const names = await readContainedDirectoryNames(
      port,
      next.canonical,
      next.stat,
      Math.min(MAX_NAMES_PER_FOLDER, maxEntries - examined),
    );
    if (names === undefined) continue;
    for (const name of names) {
      if (more) break;
      if (examined >= maxEntries) {
        bounded = true;
        break;
      }
      examined += 1;
      if (SKIPPED_DIRECTORIES.has(name)) continue;
      const relative = next.relative === "" ? name : `${next.relative}/${name}`;
      const resolved = await resolveContainedPath(
        port,
        root.canonical,
        joinCodePath(next.canonical, name),
      );
      if (resolved === undefined) continue;
      if (resolved.stat.isDirectory) {
        if (next.depth + 1 < MAX_DEPTH) {
          queue.push({ ...resolved, relative, depth: next.depth + 1 });
        }
        continue;
      }
      if (resolved.stat.isFile) await offer(relative, true);
    }
  }
  return { kind: "listed", paths, truncated: more || bounded };
}
