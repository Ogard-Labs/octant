import { homedir } from "node:os";
import { constants, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { openConfinedPath } from "../confinedPathOpen";

/**
 * Where a path a reply cited lands: inside the thread's checkout, where the
 * confined open and its editor take over, or elsewhere on this host.
 */
export type CitedFileLocation =
  | { readonly kind: "checkout"; readonly relativePath: string }
  | { readonly kind: "host"; readonly path: string }
  | { readonly kind: "missing" };

export type CitedHostFileRead =
  | { readonly status: "text"; readonly bytes: Uint8Array }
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
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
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
