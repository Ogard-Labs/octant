import type { Dirent } from "node:fs";
import { lstat, readdir, readFile, realpath, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HostUpdateLockError,
  hostUpdatePolicyPath,
  HostUpdatePolicyStore,
  readInstallationRecord,
  withInstallOperation,
  type InstallOperation,
} from "@octant/host-runtime";
import { inspectPrivateCopy, isOwnedStagingDirectory } from "./installStaging";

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

// Local review evidence only. Keep filesystem identities out of the CLI JSON.
const copyIdentity = Symbol("reviewed installation copy");
export interface UpdateStorageCleanupEntry {
  readonly category: "version" | "staging" | "cached-build";
  readonly path: string;
  readonly label: string;
  readonly bytes: number;
  readonly [copyIdentity]?: string;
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
  requested: PlanUpdateStorageCleanupOptions,
  operation?: InstallOperation,
): Promise<UpdateStorageCleanupPlan> {
  const options = {
    ...requested,
    installRoot:
      operation?.installRoot ??
      (await realpath(requested.installRoot).catch(() => requested.installRoot)),
  };
  const keepFallbackCount = Math.max(1, options.keepFallbackCount ?? 1);
  const versionsDir = join(options.installRoot, "versions");
  const stagingDir = join(options.installRoot, "staging");

  const link = join(options.installRoot, "current");
  const current = await lstat(link).catch(() => undefined);
  const resolvedActive = current?.isSymbolicLink()
    ? await realpath(link).catch(() => undefined)
    : undefined;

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
    const resolvedEntry = await realpath(entryPath).catch(() => undefined);
    if (resolvedEntry === undefined) continue;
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

  // An absent, dangling or unrecognized selection is not proof that any
  // version is disposable. Keep every possible source until it is repaired.
  const activeKnown = retained.some((entry) => entry.active);
  nonActiveVersions.forEach((entry, index) => {
    if (!activeKnown || index < keepFallbackCount) {
      retained.push({
        ...entry,
        active: false,
        keepReason: !activeKnown
          ? "selection-unknown"
          : entry.version === lastHealthyVersion
            ? "last-healthy-fallback"
            : "fallback",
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

  const stagingEntries = (await isOwnedStagingDirectory(stagingDir))
    ? await safeReadDir(stagingDir)
    : [];
  const copies = stagingEntries.filter(
    (entry) =>
      entry.isDirectory() &&
      entry.name.startsWith(".install-") &&
      !options.inFlightStagingNames?.has(entry.name),
  );
  if (copies.length > 0) {
    const inspect = async (held: InstallOperation) => {
      if (held.installRoot !== options.installRoot) return;
      for (const { name } of copies) {
        const copy = await inspectPrivateCopy(stagingDir, name);
        if (!copy) continue;
        removals.push({
          category: "staging",
          path: join(stagingDir, name),
          label: name,
          bytes: copy.bytes,
          [copyIdentity]: copy.identity,
        });
      }
    };
    if (operation) await inspect(operation);
    else {
      // Dry runs cannot create a lock. A busy or missing lock proves nothing about a copy.
      await withInstallOperation(options.installRoot, inspect, { existingOnly: true }).catch(
        (error) => {
          if (!(error instanceof HostUpdateLockError)) throw error;
        },
      );
    }
  }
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
  if (options.pinnedVersion !== undefined) keepVersionSet.add(options.pinnedVersion);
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
  policyStore: HostUpdatePolicyStore,
): Promise<{ readonly removedCount: number; readonly reclaimedBytes: number }> {
  if (plan.removals.length === 0) return { removedCount: 0, reclaimedBytes: 0 };
  return withInstallOperation(plan.installRoot, async (operation) => {
    if (operation.installRoot !== plan.installRoot) return { removedCount: 0, reclaimedBytes: 0 };
    // Never extend a reviewed cleanup to new paths or remove a selection or
    // fallback which became protected while the command was awaiting consent.
    const { pinnedVersion } = await policyStore.read();
    const current = await planUpdateStorageCleanup(
      {
        installRoot: plan.installRoot,
        cacheDirectory: plan.cacheDirectory,
        ...(pinnedVersion === undefined ? {} : { pinnedVersion }),
      },
      operation,
    );
    const reviewed = new Map(plan.removals.map((entry) => [entry.path, entry]));
    return removePlannedEntries(
      {
        ...current,
        removals: current.removals.filter((entry) => {
          const previous = reviewed.get(entry.path);
          return previous !== undefined && previous[copyIdentity] === entry[copyIdentity];
        }),
      },
      policyStore,
    );
  });
}

async function removePlannedEntries(
  plan: UpdateStorageCleanupPlan,
  policyStore: HostUpdatePolicyStore,
) {
  if (plan.removals.length === 0) return { removedCount: 0, reclaimedBytes: 0 };
  return policyStore.withStablePin((pinnedVersion) => removeUnpinnedEntries(plan, pinnedVersion));
}

async function removeUnpinnedEntries(
  plan: UpdateStorageCleanupPlan,
  pinnedVersion: string | undefined,
) {
  const allowedRoots = [
    resolve(plan.installRoot, "versions"),
    resolve(plan.installRoot, "staging"),
    resolve(plan.cacheDirectory),
  ];
  let removedCount = 0;
  let reclaimedBytes = 0;
  for (const entry of plan.removals) {
    if (
      pinnedVersion !== undefined &&
      ((entry.category === "version" && entry.label === pinnedVersion) ||
        (entry.category === "cached-build" &&
          CACHED_TARBALL.exec(entry.label)?.[1] === pinnedVersion))
    )
      continue;
    const resolved = resolve(entry.path);
    const confined = allowedRoots.some((root) => resolved.startsWith(`${root}${sep}`));
    if (!confined) continue;
    if (entry.category === "staging") {
      const staging = join(plan.installRoot, "staging");
      if (!(await isOwnedStagingDirectory(staging))) continue;
      if (entry[copyIdentity] !== undefined) {
        const current = await inspectPrivateCopy(staging, entry.label);
        if (!current || current.identity !== entry[copyIdentity]) continue;
      }
    }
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
  readonly operation: InstallOperation;
  readonly dataDirectory: string;
  readonly configDirectory: string;
  readonly keepFallbackCount?: number;
}): Promise<{ readonly removedCount: number; readonly reclaimedBytes: number }> {
  // A pin can be saved after the runner handoff or during health checks.
  // An unreadable policy aborts this best-effort cleanup.
  const policyStore = new HostUpdatePolicyStore({ path: hostUpdatePolicyPath(options) });
  const { pinnedVersion } = await policyStore.read();
  const plan = await planUpdateStorageCleanup(
    {
      installRoot: options.operation.installRoot,
      cacheDirectory: join(options.dataDirectory, "headless-builds"),
      keepFallbackCount: options.keepFallbackCount ?? 1,
      ...(pinnedVersion === undefined ? {} : { pinnedVersion }),
    },
    options.operation,
  );
  return await removePlannedEntries(plan, policyStore);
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
