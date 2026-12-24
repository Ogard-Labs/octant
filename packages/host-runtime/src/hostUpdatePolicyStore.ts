import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { decodeUtcTimestamp, type AppReleaseRing } from "@octant/contracts";
import {
  decodeHostUpdatePolicy,
  type HostUpdatePolicy,
  type HostUpdatePolicyPatch,
} from "@octant/contracts/host-update";
import { defaultHostUpdatePolicy } from "@octant/domain";
import { withHostUpdatePolicyLock } from "./hostUpdateLock";
import type { HostRuntimePaths } from "./paths";

const POLICY_FILENAME = "host-update-policy.json";
const STATE_FILENAME = "host-update-state.json";
const MAX_BYTES = 8_192;

export function hostUpdatePolicyPath(paths: Pick<HostRuntimePaths, "configDirectory">): string {
  return join(paths.configDirectory, POLICY_FILENAME);
}

export function hostUpdateStatePath(paths: Pick<HostRuntimePaths, "stateDirectory">): string {
  return join(paths.stateDirectory, STATE_FILENAME);
}

export interface HostUpdateSchedulerState {
  readonly schemaVersion: 1;
  readonly lastCheckAt?: string;
  readonly availableVersion?: string;
  readonly availableRing?: AppReleaseRing;
  readonly availableStoreVersion?: number;
  readonly lastFailureAt?: string;
  /** Backoff for the latest failed attempt, including feed and download errors. */
  readonly consecutiveFailures: number;
  /** A successful download does not count as a successful installation. */
  readonly failedInstall?: { readonly version: string; readonly count: number };
  /** Written with the counters before committing the runner's terminal event. */
  readonly lastAppliedResultId?: string;
  readonly quarantinedVersions: ReadonlyArray<string>;
  readonly lastDeferredReason?: string;
  readonly lastDeferredAt?: string;
}

const DEFAULT_SCHEDULER_STATE: HostUpdateSchedulerState = Object.freeze({
  schemaVersion: 1,
  consecutiveFailures: 0,
  quarantinedVersions: Object.freeze([]),
});

export class HostUpdatePolicyStore {
  readonly #path: string;
  readonly #now: () => string;
  readonly #uid: number | undefined;

  constructor(options: {
    readonly path: string;
    readonly now?: () => string;
    readonly uid?: number;
  }) {
    this.#path = options.path;
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#uid = process.platform === "win32" ? undefined : (options.uid ?? process.getuid?.());
  }

  get path(): string {
    return this.#path;
  }

  async read(fallbackRing: AppReleaseRing = "stable"): Promise<HostUpdatePolicy> {
    const text = await readPrivateJsonText(this.#path, this.#uid);
    if (text === undefined) {
      return defaultHostUpdatePolicy(decodeUtcTimestamp(this.#now()), fallbackRing);
    }
    const parsed: unknown = JSON.parse(text);
    return decodeHostUpdatePolicy(parsed);
  }

  /** After a cleanup scan, re-read the pin and keep it stable during deletion. */
  async withStablePin<T>(remove: (pinnedVersion: string | undefined) => Promise<T>): Promise<T> {
    return withHostUpdatePolicyLock(this.#path, async () =>
      remove((await this.read()).pinnedVersion),
    );
  }

  async update(
    patch: HostUpdatePolicyPatch,
    fallbackRing: AppReleaseRing = "stable",
  ): Promise<HostUpdatePolicy> {
    return withHostUpdatePolicyLock(this.#path, () => this.#update(patch, fallbackRing));
  }

  async #update(
    patch: HostUpdatePolicyPatch,
    fallbackRing: AppReleaseRing,
  ): Promise<HostUpdatePolicy> {
    const current = await this.read(fallbackRing).catch(() =>
      defaultHostUpdatePolicy(decodeUtcTimestamp(this.#now()), fallbackRing),
    );
    const pinnedVersion =
      patch.pinnedVersion === undefined
        ? current.pinnedVersion
        : patch.pinnedVersion === null
          ? undefined
          : patch.pinnedVersion;
    const maintenanceWindow =
      patch.maintenanceWindow === undefined
        ? current.maintenanceWindow
        : patch.maintenanceWindow === null
          ? undefined
          : patch.maintenanceWindow;
    const mode =
      patch.mode ??
      (pinnedVersion !== undefined && patch.pinnedVersion !== undefined ? "pinned" : current.mode);
    const next: HostUpdatePolicy = decodeHostUpdatePolicy({
      schemaVersion: 1,
      mode,
      ring: patch.ring ?? current.ring,
      cadenceHours: patch.cadenceHours ?? current.cadenceHours,
      updatedAt: this.#now(),
      ...(pinnedVersion === undefined ? {} : { pinnedVersion }),
      ...(maintenanceWindow === undefined ? {} : { maintenanceWindow }),
    });
    await writePrivateJsonText(this.#path, JSON.stringify(next, null, 2) + "\n", this.#uid);
    return next;
  }
}

export class HostUpdateStateStore {
  readonly #path: string;
  readonly #uid: number | undefined;

  constructor(options: { readonly path: string; readonly uid?: number }) {
    this.#path = options.path;
    this.#uid = process.platform === "win32" ? undefined : (options.uid ?? process.getuid?.());
  }

  async read(): Promise<HostUpdateSchedulerState> {
    try {
      const text = await readPrivateJsonText(this.#path, this.#uid);
      if (text === undefined) return DEFAULT_SCHEDULER_STATE;
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return DEFAULT_SCHEDULER_STATE;
      }
      const r = parsed as Record<string, unknown>;
      if (r.schemaVersion !== 1) return DEFAULT_SCHEDULER_STATE;
      const quarantined = Array.isArray(r.quarantinedVersions)
        ? r.quarantinedVersions
            .filter((v): v is string => typeof v === "string" && v.length <= 64)
            .slice(-16)
        : [];
      const failures =
        typeof r.consecutiveFailures === "number" &&
        Number.isSafeInteger(r.consecutiveFailures) &&
        r.consecutiveFailures >= 0
          ? r.consecutiveFailures
          : 0;
      const failed = r.failedInstall;
      const failedInstall =
        typeof failed === "object" &&
        failed !== null &&
        "version" in failed &&
        typeof failed.version === "string" &&
        failed.version.length <= 64 &&
        "count" in failed &&
        typeof failed.count === "number" &&
        Number.isSafeInteger(failed.count) &&
        failed.count > 0
          ? Object.freeze({ version: failed.version, count: Math.min(failed.count, 3) })
          : undefined;
      const ring =
        r.availableRing === "stable" ||
        r.availableRing === "candidate" ||
        r.availableRing === "preview"
          ? r.availableRing
          : undefined;
      return Object.freeze({
        schemaVersion: 1,
        consecutiveFailures: failures,
        ...(failedInstall === undefined ? {} : { failedInstall }),
        ...(typeof r.lastAppliedResultId === "string" && r.lastAppliedResultId.length === 36
          ? { lastAppliedResultId: r.lastAppliedResultId }
          : {}),
        quarantinedVersions: Object.freeze(quarantined),
        ...(typeof r.lastCheckAt === "string" ? { lastCheckAt: r.lastCheckAt } : {}),
        ...(typeof r.availableVersion === "string" ? { availableVersion: r.availableVersion } : {}),
        ...(ring === undefined ? {} : { availableRing: ring }),
        ...(typeof r.availableStoreVersion === "number" &&
        Number.isSafeInteger(r.availableStoreVersion)
          ? { availableStoreVersion: r.availableStoreVersion }
          : {}),
        ...(typeof r.lastFailureAt === "string" ? { lastFailureAt: r.lastFailureAt } : {}),
        ...(typeof r.lastDeferredReason === "string"
          ? { lastDeferredReason: r.lastDeferredReason }
          : {}),
        ...(typeof r.lastDeferredAt === "string" ? { lastDeferredAt: r.lastDeferredAt } : {}),
      });
    } catch {
      return DEFAULT_SCHEDULER_STATE;
    }
  }

  async write(state: HostUpdateSchedulerState): Promise<void> {
    await writePrivateJsonText(this.#path, JSON.stringify(state, null, 2) + "\n", this.#uid);
  }
}

async function readPrivateJsonText(
  path: string,
  uid: number | undefined,
): Promise<string | undefined> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Refusing non-regular file at ${path}.`);
    }
    if (uid !== undefined && (stats.uid !== uid || (stats.mode & 0o077) !== 0)) {
      throw new Error(`Refusing file with unsafe ownership or permissions at ${path}.`);
    }
    if (stats.size > MAX_BYTES) {
      throw new Error(`File exceeds size limit at ${path}.`);
    }
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  }
}

async function writePrivateJsonText(
  path: string,
  content: string,
  uid: number | undefined,
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const existing = await lstat(path).catch((e) =>
    (e as { readonly code?: unknown }).code === "ENOENT" ? undefined : null,
  );
  if (existing === null) throw new Error(`Could not inspect ${path}.`);
  if (existing !== undefined && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new Error(`Refusing to overwrite symlink or non-file at ${path}.`);
  }
  if (existing !== undefined && uid !== undefined && existing.uid !== uid) {
    throw new Error(`Refusing to overwrite file owned by another user at ${path}.`);
  }
  const temp = join(dir, `.update-${randomUUID()}.tmp`);
  await writeFile(temp, content, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    await chmod(temp, 0o600);
  }
  await rename(temp, path);
}
