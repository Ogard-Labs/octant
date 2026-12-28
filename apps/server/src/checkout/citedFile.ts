import { homedir } from "node:os";
import { constants, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PreviewableImageMediaType } from "@octant/contracts";
import { openConfinedPath } from "../confinedPathOpen";
import { sniffBinaryImageMediaType } from "../fileImagePreview";

/**
 * Where a path a reply cited lands: inside the thread's checkout, where the
 * confined open and its editor take over, or elsewhere on this host.
 */
export type CitedFileLocation =
  | { readonly kind: "checkout"; readonly relativePath: string }
  | { readonly kind: "host"; readonly path: string }
  | { readonly kind: "missing" };

/**
 * Where a path a Work reply cited lands: inside the Project's main folder
 * (relative path), inside one of its extra folders (`${folder}/${relativePath}`
 * matching Work's listing & preview target convention), elsewhere on this host,
 * or missing.
 */
export type WorkCitedFileLocation =
  | { readonly kind: "project"; readonly workPath: string; readonly canonicalPath: string }
  | { readonly kind: "host"; readonly path: string }
  | { readonly kind: "missing" };

/**
 * Where a path a Chat reply cited lands. Chat has no bound folder, so a
 * relative path never resolves against the server's working directory.
 */
export type HostOnlyCitedFileLocation =
  | { readonly kind: "host"; readonly path: string }
  | { readonly kind: "no-folder" }
  | { readonly kind: "missing" };

export type CitedHostFileRead =
  | { readonly status: "text"; readonly bytes: Uint8Array }
  | {
      readonly status: "image";
      readonly mediaType: PreviewableImageMediaType;
      readonly bytes: Uint8Array;
    }
  | {
      readonly status: "read-only";
      readonly byteLength: number;
      readonly reason: "binary" | "oversized";
    }
  | {
      readonly status: "refused";
      readonly reason: "not-found" | "not-a-file" | "protected" | "unreadable";
      readonly message: string;
    };

/**
 * Places a cited path the way the agent meant it: `~/` is this host's home, a
 * relative path is relative to the checkout the agent works in, and an
 * absolute path is itself. Both sides are compared canonically, because a
 * reply names a file by whatever spelling its tool printed (`/tmp` and
 * `/private/tmp` are one folder on macOS).
 */
export async function locateCitedFile(
  checkoutRoot: string,
  written: string,
  homeDirectory: string = homedir(),
): Promise<CitedFileLocation> {
  if (written.includes("\u0000")) return { kind: "missing" };
  const expanded = written.startsWith("~/") ? join(homeDirectory, written.slice(2)) : written;
  const absolute = isAbsolute(expanded) ? expanded : resolve(checkoutRoot, expanded);
  let canonical: string;
  let canonicalRoot: string;
  try {
    canonical = await realpath(absolute);
    canonicalRoot = await realpath(checkoutRoot);
  } catch {
    return { kind: "missing" };
  }
  if (canonical.startsWith(`${canonicalRoot}${sep}`)) {
    return {
      kind: "checkout",
      relativePath: relative(canonicalRoot, canonical).split(sep).join("/"),
    };
  }
  return { kind: "host", path: canonical };
}

/**
 * Places a cited path for a folder thread against the Project's main folder
 * (and optional working subdirectory for relative paths) and extra folders.
 * Symlinks are canonicalized before deciding containment, so a link inside the
 * Project that points elsewhere is classified as `{ kind: "host" }` and held
 * to the outside-folder rules (Strict, host-person, protected files).
 */
export async function locateWorkCitedFile(input: {
  readonly mainRoot: string;
  /** Thread's selected working folder root for relative citations, distinct from the Project main root. */
  readonly workingRoot?: string | undefined;
  readonly workingDirectory?: string | undefined;
  readonly extraFolders?: ReadonlyArray<string> | undefined;
  readonly written: string;
  readonly homeDirectory?: string | undefined;
}): Promise<WorkCitedFileLocation> {
  if (input.written.includes("\u0000")) return { kind: "missing" };
  const home = input.homeDirectory ?? homedir();
  const expanded = input.written.startsWith("~/")
    ? join(home, input.written.slice(2))
    : input.written;

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(input.mainRoot);
  } catch {
    return { kind: "missing" };
  }

  let canonical: string | undefined;
  if (isAbsolute(expanded)) {
    canonical = await realpath(expanded).catch(() => undefined);
  } else {
    const baseRoot = input.workingRoot ?? input.mainRoot;
    const candidates: string[] = [];
    if (input.workingDirectory !== undefined && input.workingDirectory !== "") {
      candidates.push(resolve(baseRoot, input.workingDirectory, expanded));
    }
    candidates.push(resolve(baseRoot, expanded));
    if (baseRoot !== input.mainRoot) {
      candidates.push(resolve(input.mainRoot, expanded));
    }
    for (const candidate of candidates) {
      canonical = await realpath(candidate).catch(() => undefined);
      if (canonical !== undefined) break;
    }
  }
  if (canonical === undefined) return { kind: "missing" };

  if (canonical.startsWith(`${canonicalRoot}${sep}`)) {
    return {
      kind: "project",
      workPath: relative(canonicalRoot, canonical).split(sep).join("/"),
      canonicalPath: canonical,
    };
  }
  for (const folder of input.extraFolders ?? []) {
    const canonicalExtra = await realpath(folder).catch(() => undefined);
    if (canonicalExtra !== undefined && canonical.startsWith(`${canonicalExtra}${sep}`)) {
      const extraRelative = relative(canonicalExtra, canonical).split(sep).join("/");
      return {
        kind: "project",
        workPath: `${folder}/${extraRelative}`,
        canonicalPath: canonical,
      };
    }
  }
  return { kind: "host", path: canonical };
}

/**
 * Places a cited path for a text thread, which has no bound folder. Only an
 * absolute path or `~/` path resolves on the host; a relative path refuses as
 * `no-folder` rather than resolving against the server process directory.
 */
export async function locateHostOnlyCitedFile(
  written: string,
  homeDirectory: string = homedir(),
): Promise<HostOnlyCitedFileLocation> {
  if (written.includes("\u0000")) return { kind: "missing" };
  const expanded = written.startsWith("~/") ? join(homeDirectory, written.slice(2)) : written;
  if (!isAbsolute(expanded)) return { kind: "no-folder" };
  try {
    return { kind: "host", path: await realpath(expanded) };
  } catch {
    return { kind: "missing" };
  }
}

/**
 * Whether a canonical path sits inside one of the folders, each compared by
 * its own canonical path; a folder that no longer exists holds nothing.
 */
export async function insideAnyFolder(
  canonicalPath: string,
  folders: ReadonlyArray<string>,
): Promise<boolean> {
  for (const folder of folders) {
    const canonicalFolder = await realpath(folder).catch(() => undefined);
    if (canonicalFolder !== undefined && canonicalPath.startsWith(`${canonicalFolder}${sep}`))
      return true;
  }
  return false;
}

/**
 * Reads a file outside the checkout for the read-only viewer. The protected
 * files list the person keeps in Settings is asked first, so a link to a key
 * puts nothing on screen. The open itself refuses a link in any component
 * (`openConfinedPath`), so the bytes read are the file at the canonical path
 * that was judged, not one a swapped folder pointed to afterwards.
 */
export async function readCitedHostFile(
  canonicalPath: string,
  options: {
    readonly maximumBytes: number;
    readonly protectedRefusal: (path: string) => string | undefined;
  },
): Promise<CitedHostFileRead> {
  const refusal = options.protectedRefusal(canonicalPath);
  if (refusal !== undefined) return { status: "refused", reason: "protected", message: refusal };
  let handle: Awaited<ReturnType<typeof openConfinedPath>>;
  try {
    handle = await openConfinedPath(canonicalPath, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT"
      ? { status: "refused", reason: "not-found", message: "The file no longer exists." }
      : { status: "refused", reason: "unreadable", message: "This computer cannot read the file." };
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return { status: "refused", reason: "not-a-file", message: "That path is not a file." };
    }
    if (stats.size > options.maximumBytes) {
      return { status: "read-only", byteLength: stats.size, reason: "oversized" };
    }
    // One byte past the limit tells a file that grew since the stat from one
    // that fits, without reading the rest of it.
    const buffer = new Uint8Array(options.maximumBytes + 1);
    let length = 0;
    while (length < buffer.byteLength) {
      const { bytesRead } = await handle.read(buffer, length, buffer.byteLength - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > options.maximumBytes) {
      return { status: "read-only", byteLength: length, reason: "oversized" };
    }
    const bytes = buffer.slice(0, length);
    if (!isUtf8WithoutNul(bytes)) {
      const mediaType = sniffBinaryImageMediaType(bytes, canonicalPath);
      if (mediaType !== undefined) {
        return { status: "image", mediaType, bytes };
      }
      return { status: "read-only", byteLength: length, reason: "binary" };
    }
    return { status: "text", bytes };
  } catch {
    return {
      status: "refused",
      reason: "unreadable",
      message: "This computer cannot read the file.",
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function isUtf8WithoutNul(bytes: Uint8Array): boolean {
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (bytes[index] === 0) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}
