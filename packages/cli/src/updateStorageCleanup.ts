import type { Dirent } from "node:fs";
import { lstat, readdir, readFile, readlink, rm } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import {
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  readInstallationRecord,
} from "@octant/host-runtime";

/**
 * Confined retention planner and explicit cleanup for headless update storage:
 * `<installRoot>/versions/`, `<installRoot>/staging/`, and `<dataDir>/headless-builds/`.
 *
 * Always preserves the active `current` version, the last verified healthy
 * fallback (at least one retained fallback when present), any `pinnedVersion`,
 * and in-flight temporary/download files. Never touches `backups/`, user data,
 * symlinks, or unrelated files.
 */

const CACHED_TARBALL =
  /^octant-(.+)-(darwin-arm64|linux-x64|linux-arm64|win32-x64)\.(?:tar\.gz|zip)$/;

export interface RetainedVersionInfo {
  readonly version: string;
  readonly path: string;
  readonly storeVersion?: number;
  readonly bytes: number;
  readonly modifiedMs: number;
  readonly active: boolean;
  readonly keepReason?: string;
}

export interface UpdateStorageCleanupEntry {
  readonly category: "version" | "staging" | "cached-build";
  readonly path: string;
  readonly label: string;
  readonly bytes: number;
}

export interface UpdateStorageCleanupPlan {
  readonly installRoot: string;
  readonly cacheDirectory: string;
  readonly retainedVersions: ReadonlyArray<RetainedVersionInfo>;
  readonly removals: ReadonlyArray<UpdateStorageCleanupEntry>;
  readonly reclaimableBytes: number;
}

export interface PlanUpdateStorageCleanupOptions {
  readonly installRoot: string;
  readonly cacheDirectory: string;
  readonly pinnedVersion?: string;
  readonly keepFallbackCount?: number;
  readonly inFlightStagingNames?: ReadonlySet<string>;
}

export async function planUpdateStorageCleanup(
  options: PlanUpdateStorageCleanupOptions,
): Promise<UpdateStorageCleanupPlan> {
  const keepFallbackCount = Math.max(1, options.keepFallbackCount ?? 1);
  const versionsDir = join(options.installRoot, "versions");
  const stagingDir = join(options.installRoot, "staging");

  const activeTarget = await readlink(join(options.installRoot, "current")).catch(() => undefined);
  const cleanedActiveTarget =
    activeTarget !== undefined &&
    activeTarget.startsWith("\\\\?\\") &&
    /^[A-Za-z]:\\/.test(activeTarget.slice(4))
      ? activeTarget.slice(4)
      : activeTarget;
  const resolvedActive =
    cleanedActiveTarget === undefined
      ? undefined
      : isAbsolute(cleanedActiveTarget)
        ? resolve(cleanedActiveTarget)
        : resolve(options.installRoot, cleanedActiveTarget);

  const record = await readInstallationRecord(options.installRoot);
  const lastHealthyVersion = record.status === "ok" ? record.record.lastHealthyVersion : undefined;

  const retained: RetainedVersionInfo[] = [];
  const removals: UpdateStorageCleanupEntry[] = [];

  const versionEntries = await safeReadDir(versionsDir);
  const nonActiveVersions: Array<{
    readonly version: string;
    readonly path: string;
    readonly storeVersion?: number;
    readonly bytes: number;
    readonly modifiedMs: number;
  }> = [];

  for (const entry of versionEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const entryPath = join(versionsDir, entry.name);
    const stats = await lstat(entryPath).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink() || !stats.isDirectory()) continue;
    const manifestText = await readFile(
      join(entryPath, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      "utf8",
    ).catch(() => undefined);
    if (manifestText === undefined) continue;
    let storeVersion: number | undefined;
    try {
      storeVersion = decodeHeadlessArtifactManifest(manifestText).storeVersion;
    } catch {
      continue;
    }
    const bytes = await measureDirectoryBytes(entryPath);
    const resolvedEntry = resolve(entryPath);
    const active =
      resolvedActive !== undefined &&
      (process.platform === "win32"
        ? resolvedActive.toLowerCase() === resolvedEntry.toLowerCase()
        : resolvedActive === resolvedEntry);
    if (active) {
      retained.push({
        version: entry.name,
        path: entryPath,
        ...(storeVersion === undefined ? {} : { storeVersion }),
        bytes,
        modifiedMs: stats.mtimeMs,
        active: true,
        keepReason: "active",
      });
    } else if (options.pinnedVersion !== undefined && entry.name === options.pinnedVersion) {
      retained.push({
        version: entry.name,
        path: entryPath,
        ...(storeVersion === undefined ? {} : { storeVersion }),
        bytes,
        modifiedMs: stats.mtimeMs,
        active: false,
        keepReason: "pinned",
      });
    } else {
      nonActiveVersions.push({
        version: entry.name,
        path: entryPath,
        ...(storeVersion === undefined ? {} : { storeVersion }),
        bytes,
        modifiedMs: stats.mtimeMs,
      });
    }
  }

  // Prefer the recorded last healthy version first, then most recently modified.
  nonActiveVersions.sort((left, right) => {
    const leftHealthy = left.version === lastHealthyVersion ? 1 : 0;
    const rightHealthy = right.version === lastHealthyVersion ? 1 : 0;
    if (leftHealthy !== rightHealthy) return rightHealthy - leftHealthy;
    return right.modifiedMs - left.modifiedMs;
  });

  nonActiveVersions.forEach((entry, index) => {
    if (index < keepFallbackCount) {
      retained.push({
        ...entry,
        active: false,
        keepReason: entry.version === lastHealthyVersion ? "last-healthy-fallback" : "fallback",
      });
    } else {
      removals.push({
        category: "version",
        path: entry.path,
        label: entry.version,
        bytes: entry.bytes,
      });
    }
  });

  const stagingEntries = await safeReadDir(stagingDir);
  for (const entry of stagingEntries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    if (options.inFlightStagingNames?.has(entry.name) === true) continue;
    const entryPath = join(stagingDir, entry.name);
    const stats = await lstat(entryPath).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink()) continue;
    const bytes = stats.isDirectory() ? await measureDirectoryBytes(entryPath) : stats.size;
    removals.push({
      category: "staging",
      path: entryPath,
      label: entry.name,
      bytes,
    });
  }

  const keepVersionSet = new Set(retained.map((item) => item.version));
  const cacheEntries = await safeReadDir(options.cacheDirectory);
  for (const entry of cacheEntries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    if (entry.name.startsWith(".download-")) continue;
    const match = CACHED_TARBALL.exec(entry.name);
    if (match?.[1] === undefined) continue;
    if (keepVersionSet.has(match[1])) continue;
    const entryPath = join(options.cacheDirectory, entry.name);
    const stats = await lstat(entryPath).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink() || !stats.isFile()) continue;
    removals.push({
      category: "cached-build",
      path: entryPath,
      label: entry.name,
      bytes: stats.size,
    });
  }

  const reclaimableBytes = removals.reduce((sum, entry) => sum + entry.bytes, 0);
  return {
    installRoot: options.installRoot,
    cacheDirectory: options.cacheDirectory,
    retainedVersions: retained,
    removals,
    reclaimableBytes,
  };
}

export async function applyUpdateStorageCleanup(
  plan: UpdateStorageCleanupPlan,
): Promise<{ readonly removedCount: number; readonly reclaimedBytes: number }> {
  const allowedRoots = [
    resolve(plan.installRoot, "versions"),
    resolve(plan.installRoot, "staging"),
    resolve(plan.cacheDirectory),
  ];
  let removedCount = 0;
  let reclaimedBytes = 0;
  for (const entry of plan.removals) {
    const resolved = resolve(entry.path);
    const confined = allowedRoots.some((root) => resolved.startsWith(`${root}${sep}`));
    if (!confined) continue;
    const stats = await lstat(resolved).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink()) continue;
    await rm(resolved, { recursive: entry.category !== "cached-build", force: true });
    removedCount += 1;
    reclaimedBytes += entry.bytes;
  }
  return { removedCount, reclaimedBytes };
}

/**
 * Default post-upgrade retention: active build + 1 previous healthy fallback +
 * any pinned build. Runs strictly inside `<installRoot>/{versions,staging}` and
 * `<dataDir>/headless-builds`; never touches backups or user data.
 */
export async function pruneUpdateStorageAfterUpgrade(options: {
  readonly installRoot: string;
  readonly dataDirectory: string;
  readonly pinnedVersion?: string;
  readonly keepFallbackCount?: number;
}): Promise<{ readonly removedCount: number; readonly reclaimedBytes: number }> {
  const plan = await planUpdateStorageCleanup({
    installRoot: options.installRoot,
    cacheDirectory: join(options.dataDirectory, "headless-builds"),
    keepFallbackCount: options.keepFallbackCount ?? 1,
    ...(options.pinnedVersion === undefined ? {} : { pinnedVersion: options.pinnedVersion }),
  });
  if (plan.removals.length === 0) return { removedCount: 0, reclaimedBytes: 0 };
  return await applyUpdateStorageCleanup(plan);
}

async function safeReadDir(directory: string): Promise<ReadonlyArray<Dirent>> {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function measureDirectoryBytes(directory: string): Promise<number> {
  let total = 0;
  const entries = await safeReadDir(directory);
  for (const entry of entries) {
    const full = join(directory, entry.name);
    const stats = await lstat(full).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink()) continue;
    if (stats.isDirectory()) {
      total += await measureDirectoryBytes(full);
    } else if (stats.isFile()) {
      total += stats.size;
    }
  }
  return total;
}
