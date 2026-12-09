import { realpathSync, statSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { relative, resolve } from "node:path";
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
 * As `resolveThreadWorkingDirectory`, for a root the host bound by its real
 * path. A bound root that no longer is its own real path (an agent removed
 * the folder and left a symbolic link in its place, or a folder above it was
 * swapped) is refused rather than followed, as the status-file seed refuses
 * it: following it would start the turn, with the folder's file and shell
 * tools, wherever the link points.
 */
export async function resolveBoundThreadWorkingDirectory(
  boundRoot: string,
  relativeDirectory: ThreadWorkingDirectory,
): Promise<string> {
  const real = await realpath(boundRoot).catch(() => undefined);
  if (real !== boundRoot) throw new Error("Thread root is unavailable.");
  return resolveThreadWorkingDirectory(boundRoot, relativeDirectory);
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
