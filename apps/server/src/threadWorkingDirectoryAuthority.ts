import { realpathSync, statSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { ThreadWorkingDirectory } from "@octant/contracts";

export async function resolveThreadWorkingDirectory(
  authoritativeRoot: string,
  relativeDirectory: ThreadWorkingDirectory,
): Promise<string> {
  const canonicalRoot = await canonicalDirectory(authoritativeRoot, "root");
  const requested =
    relativeDirectory === "." ? canonicalRoot : resolve(canonicalRoot, relativeDirectory);
  const canonicalRequested = await canonicalDirectory(requested, "working directory");
  if (!isWithin(canonicalRoot, canonicalRequested)) {
    throw new Error("Thread working directory escapes its authoritative root.");
  }
  return canonicalRequested;
}

/**
 * As `resolveThreadWorkingDirectory`, for a root the host bound. A bound root
 * that is itself a symbolic link is refused rather than followed: an agent
 * can write inside its own folder, so it can remove the folder and leave a
 * link to anywhere in its place, and following that would start the next turn,
 * with the folder's file and shell tools, wherever the link points. A link the
 * person left above the root (a moved folder of Projects) or a parent renamed
 * by case only still resolves as before; an agent cannot replace a parent.
 */
export async function resolveBoundThreadWorkingDirectory(
  boundRoot: string,
  relativeDirectory: ThreadWorkingDirectory,
): Promise<string> {
  const metadata = await lstat(boundRoot).catch(() => undefined);
  if (metadata === undefined || metadata.isSymbolicLink()) {
    throw new Error("Thread root is unavailable.");
  }
  const resolved = await resolveThreadWorkingDirectory(boundRoot, relativeDirectory);
  // A root swapped for a link between the check above and the resolve would
  // resolve elsewhere; the folder must still be the root's own name under its
  // parent's real path.
  const parent = await realpath(dirname(boundRoot)).catch(() => undefined);
  if (parent === undefined || !isWithin(join(parent, basename(boundRoot)), resolved)) {
    throw new Error("Thread root is unavailable.");
  }
  return resolved;
}

async function canonicalDirectory(path: string, label: string): Promise<string> {
  try {
    const canonical = await realpath(path);
    return (await lstat(canonical)).isDirectory()
      ? canonical
      : Promise.reject(new Error(`Thread ${label} is unavailable.`));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Thread ")) throw error;
    throw new Error(`Thread ${label} is unavailable.`);
  }
}

function isWithin(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" || (pathFromRoot !== ".." && !pathFromRoot.startsWith("../"));
}

export function physicalDirectoryIdentity(path: string): string | undefined {
  try {
    if (realpathSync.native(path) !== path) return undefined;
    const facts = statSync(path, { bigint: true });
    return facts.isDirectory() ? `${facts.dev}:${facts.ino}` : undefined;
  } catch {
    return undefined;
  }
}

/** A selected physical directory cannot become a different folder while a turn runs. */
export function threadWorkingDirectoryCurrent(root: string, directory: string): () => boolean {
  const rootIdentity = physicalDirectoryIdentity(root);
  const directoryIdentity = physicalDirectoryIdentity(directory);
  return () =>
    rootIdentity !== undefined &&
    directoryIdentity !== undefined &&
    physicalDirectoryIdentity(root) === rootIdentity &&
    physicalDirectoryIdentity(directory) === directoryIdentity &&
    isWithin(root, directory);
}
