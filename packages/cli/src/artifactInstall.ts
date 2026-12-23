import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import {
  chmod,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  rmdir,
  symlink,
  unlink,
} from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep, win32 } from "node:path";
import {
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  encodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  INSTALLATION_RECORD_FILENAME,
  inspectHeadlessArtifact,
  installDirectoryIdentity,
  isWindowsSystemRoot,
  verifyHeadlessArtifactSignature,
  type HeadlessArtifactManifest,
  type HeadlessArtifactRuntimeFacts,
  type ReleaseFeedVerifier,
  withInstallOperation,
  type InstallOperation,
} from "@octant/host-runtime";
import { isOwnedInstallDirectory, isSelectedDirectory } from "./installStaging";

// Coordinates headless install, upgrade, rollback, uninstall, and data
// removal. Every destructive step is preceded by a verified precondition:
// artifacts are inspected before staging and re-verified after copy, store
// migrations require a verified backup receipt, and removals stay confined to
// the exact directories they were asked to touch.

export type HeadlessInstallErrorCode =
  | "artifact-rejected"
  | "artifact-unsigned"
  | "version-already-installed"
  | "not-installed"
  | "incompatible-downgrade"
  | "backup-required"
  | "owner-stop-refused"
  | "restore-failed"
  | "data-confinement"
  | "confirmation-mismatch"
  | "uninstall-failed";

export class HeadlessInstallError extends Error {
  override readonly name = "HeadlessInstallError";
  readonly code: HeadlessInstallErrorCode;

  constructor(code: HeadlessInstallErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface HeadlessBackupReceipt {
  readonly path: string;
  readonly migrationVersion: number;
  readonly journalHead: number;
  readonly byteLength: number;
}

export interface HeadlessMaintenanceOwner {
  readonly release: () => Promise<void>;
}

/**
 * Injected side-effect ports for the upgrade coordinator. Production wires
 * these to the owner control socket and the user service manager; tests use
 * fixtures.
 */
export interface HeadlessUpgradePorts {
  /** Verified online backup through the owner. `undefined` means unavailable. */
  readonly requestOwnerBackup: (label: string) => Promise<HeadlessBackupReceipt | undefined>;
  /** Distinguish a stop we requested from a host that was already offline. */
  readonly requestOwnerStop: () => Promise<boolean | "already-stopped">;
  /** Exclusive maintenance ownership held across the atomic switch. */
  readonly acquireMaintenanceOwner: () => Promise<HeadlessMaintenanceOwner>;
  readonly startService: () => Promise<void>;
  readonly stopService: () => Promise<void>;
  readonly observeHealth: (expectedVersion?: string) => Promise<"ready" | "unready">;
  /** Offline restore of the store from a verified backup path. */
  readonly restoreStore: (backupPath: string) => Promise<void>;
}

/**
 * Whose word the build's bytes rest on. A published build must carry a
 * signature from the release keys of the ring it names; the person may install
 * a build they made themselves only by saying so, because an unsigned build
 * proves nothing about who produced it.
 */
export type HeadlessArtifactSignaturePolicy =
  | { readonly kind: "release-keys"; readonly verifier?: ReleaseFeedVerifier }
  | { readonly kind: "self-built" };

export interface StageHeadlessArtifactOptions {
  readonly artifactRoot: string;
  readonly installRoot: string;
  readonly runtime: HeadlessArtifactRuntimeFacts;
  readonly signature: HeadlessArtifactSignaturePolicy;
}

export interface StagedHeadlessArtifact {
  readonly manifest: HeadlessArtifactManifest;
  readonly versionRoot: string;
}

export interface HeadlessInstallReport {
  readonly outcome: "installed";
  readonly version: string;
}

export interface UpgradeHeadlessArtifactOptions extends StageHeadlessArtifactOptions {
  /** Source version shown when the local operator reviewed this update. */
  readonly expectedFromVersion?: string;
  /** Trust of the existing source can differ from that of its replacement. */
  readonly sourceSignature?: HeadlessArtifactSignaturePolicy;
  /** Publish ownership and prune only while this operation still owns the installation. */
  readonly onUpgraded?: (
    report: Extract<HeadlessUpgradeReport, { outcome: "upgraded" }>,
    operation: InstallOperation,
  ) => Promise<void>;
  readonly ports: HeadlessUpgradePorts;
}

export interface RollbackHeadlessArtifactOptions {
  readonly installRoot: string;
  readonly targetVersion: string;
  readonly runtime: HeadlessArtifactRuntimeFacts;
  readonly signature: HeadlessArtifactSignaturePolicy;
  readonly ports: HeadlessUpgradePorts;
}

export type HeadlessUpgradeReport =
  | {
      readonly outcome: "upgraded";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly storeMigration: boolean;
    }
  | {
      readonly outcome: "rolled-back";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly storeRestored: boolean;
    }
  | {
      readonly outcome: "recovery-required";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly backupPath: string;
      readonly guidance: string;
    };

export interface WindowsDeferredUninstallPlan {
  readonly pid: number;
  readonly installRoot: string;
  readonly managedEntries: ReadonlyArray<string>;
  readonly systemRoot: string;
}

export interface UninstallHeadlessArtifactOptions {
  readonly installRoot: string;
  readonly dataDirectory: string;
  /** Test seam; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** Test seam; defaults to the running process executable, entry script, and launcher paths. */
  readonly runningProcessPaths?: ReadonlyArray<string>;
  /** Test seam; defaults to `process.pid`. */
  readonly currentPid?: number;
  /** Test seam; defaults to `process.env.SystemRoot ?? "C:\\Windows"`. */
  readonly windowsSystemRoot?: string;
  /** Test seam for scheduling deferred post-exit removal on Windows. */
  readonly scheduleWindowsSelfUninstall?: (plan: WindowsDeferredUninstallPlan) => Promise<void>;
}

export interface HeadlessUninstallReport {
  readonly outcome: "uninstalled";
  readonly dataPreserved: true;
  /**
   * True when Windows self-uninstall was invoked from inside `installRoot` and
   * handed to a detached post-exit cleanup process after verifying safety checks.
   */
  readonly deferred?: boolean;
}

export interface RemoveHeadlessUserDataOptions {
  readonly dataDirectory: string;
  /** Must equal the canonical data directory path exactly. */
  readonly confirmation: string;
}

export interface HeadlessUserDataRemovalReport {
  readonly outcome: "removed";
  readonly dataDirectory: string;
}

const CURRENT_LINK = "current";
const VERSIONS_DIRECTORY = "versions";
const STAGING_DIRECTORY = "staging";
type LockedRoot = Pick<InstallOperation, "installRoot" | "rootIdentity">;
interface PrivateCopy {
  readonly stagingRoot: string;
  readonly stagingIdentity: string;
}

function checkLockedRoot(root: LockedRoot): void {
  if (installDirectoryIdentity(root.installRoot) !== root.rootIdentity)
    throw new HeadlessInstallError("data-confinement", "The installation directory changed.");
}
const MANAGED_TEMP_LINK = /^\.current-[0-9a-f]{12}$/;
const MANAGED_TEMP_RECORD = /^\.installation\.json-[0-9a-f-]{36}\.tmp$/i;

/** True only for direct entries inside `installRoot` that Octant creates and owns. */
export function isManagedInstallRootEntry(name: string): boolean {
  return (
    name === CURRENT_LINK ||
    name === VERSIONS_DIRECTORY ||
    name === STAGING_DIRECTORY ||
    name === INSTALLATION_RECORD_FILENAME ||
    MANAGED_TEMP_LINK.test(name) ||
    MANAGED_TEMP_RECORD.test(name)
  );
}

/**
 * Inspects the artifact, copies it into a private staging directory, verifies
 * the staged bytes again, and atomically promotes the copy to an immutable
 * version directory. A rejected artifact never appears under `versions/`.
 */
export async function stageHeadlessArtifact(
  options: StageHeadlessArtifactOptions,
): Promise<StagedHeadlessArtifact> {
  await mkdir(options.installRoot, { recursive: true, mode: 0o700 });
  return withInstallOperation(options.installRoot, (operation) =>
    stageUnderLock({ ...options, ...operation }),
  );
}

async function stageUnderLock(
  options: StageHeadlessArtifactOptions & LockedRoot,
): Promise<StagedHeadlessArtifact> {
  const copy = await prepareArtifactCopy(options);
  try {
    await promoteArtifactCopy(options, copy, copy.versionRoot);
    return { manifest: copy.manifest, versionRoot: copy.versionRoot };
  } finally {
    await discardArtifactCopy(options, copy);
  }
}

async function discardArtifactCopy(
  root: LockedRoot,
  copy: PrivateCopy,
  path = copy.stagingRoot,
): Promise<void> {
  if (
    !(await isOwnedInstallDirectory(dirname(path))) ||
    installDirectoryIdentity(root.installRoot) !== root.rootIdentity
  )
    return;
  if (installDirectoryIdentity(path) === copy.stagingIdentity) {
    if (isSelectedDirectory(root.installRoot, copy.stagingIdentity)) return;
    await rm(path, { force: true, recursive: true }).catch(() => undefined);
  }
  if (path !== copy.stagingRoot || installDirectoryIdentity(root.installRoot) !== root.rootIdentity)
    return;
  const staging = installDirectoryIdentity(dirname(path));
  if (staging && !isSelectedDirectory(root.installRoot, staging))
    await rmdir(dirname(path)).catch(() => undefined);
}

async function promoteArtifactCopy(
  root: LockedRoot,
  copy: PrivateCopy,
  versionRoot: string,
): Promise<void> {
  checkLockedRoot(root);
  await mkdir(dirname(versionRoot), { recursive: true });
  if (
    !(await isOwnedInstallDirectory(dirname(versionRoot))) ||
    !(await isOwnedInstallDirectory(dirname(copy.stagingRoot))) ||
    installDirectoryIdentity(copy.stagingRoot) !== copy.stagingIdentity ||
    isSelectedDirectory(root.installRoot, copy.stagingIdentity)
  )
    throw new HeadlessInstallError("data-confinement", "The staged installation changed.");
  checkLockedRoot(root);
  await rename(copy.stagingRoot, versionRoot);
}

async function prepareArtifactCopy(
  options: StageHeadlessArtifactOptions & LockedRoot,
): Promise<StagedHeadlessArtifact & PrivateCopy> {
  const manifest = await inspectOrReject(options.artifactRoot, options.runtime, options.signature);
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(manifest.artifactVersion)) {
    throw new HeadlessInstallError("artifact-rejected", "Invalid installation version name.");
  }
  const versionRoot = join(options.installRoot, VERSIONS_DIRECTORY, manifest.artifactVersion);
  if (await pathExists(versionRoot)) {
    throw new HeadlessInstallError(
      "version-already-installed",
      `Octant version ${manifest.artifactVersion} is already installed; refusing to overwrite it.`,
    );
  }
  const staging = join(options.installRoot, STAGING_DIRECTORY);
  checkLockedRoot(options);
  await mkdir(staging, { recursive: true, mode: 0o700 });
  if (!(await isOwnedInstallDirectory(staging))) {
    throw new HeadlessInstallError("data-confinement", "Octant cannot safely stage this build.");
  }
  const stagingRoot = join(
    staging,
    `.install-${manifest.artifactVersion}-${randomBytes(6).toString("hex")}`,
  );
  await mkdir(stagingRoot, { mode: 0o700 });
  const stagingIdentity = installDirectoryIdentity(stagingRoot);
  if (!stagingIdentity)
    throw new HeadlessInstallError("data-confinement", "The staging directory changed.");
  const copy = { stagingRoot, stagingIdentity };
  try {
    // Copy the inventory first so cleanup can recognize even an interrupted payload.
    await cp(
      join(options.artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      join(stagingRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      { dereference: false },
    );
    for (const component of manifest.components) {
      const destination = join(stagingRoot, component.path);
      await mkdir(dirname(destination), { recursive: true });
      await cp(join(options.artifactRoot, component.path), destination, {
        dereference: false,
      });
    }
    if (options.signature.kind === "release-keys") {
      await cp(
        join(options.artifactRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
        join(stagingRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
        { dereference: false },
      );
    }
    // Re-verify the staged copy so a mid-copy mutation of the source cannot
    // promote unverified bytes.
    await inspectOrReject(stagingRoot, options.runtime, options.signature);
    return { manifest, versionRoot, ...copy };
  } catch (error) {
    await discardArtifactCopy(options, copy);
    throw error;
  }
}

/** Stages the artifact and atomically points the `current` link at it. */
export async function installHeadlessArtifact(
  options: StageHeadlessArtifactOptions & {
    readonly onInstalled?: (operation: InstallOperation) => Promise<void>;
  },
): Promise<HeadlessInstallReport> {
  await mkdir(options.installRoot, { recursive: true, mode: 0o700 });
  return withInstallOperation(options.installRoot, async (operation) => {
    const { installRoot } = operation;
    const staged = await stageUnderLock({ ...options, ...operation });
    checkLockedRoot(operation);
    await switchCurrentLink(installRoot, staged.versionRoot);
    if (process.platform !== "win32") {
      await chmod(installRoot, 0o700).catch(() => undefined);
    }
    await options.onInstalled?.(operation);
    return { outcome: "installed", version: staged.manifest.artifactVersion };
  });
}

/**
 * Full upgrade flow: stage and verify the candidate before touching the
 * running host, refuse store downgrades, require a verified backup before a
 * migrating upgrade, gracefully stop the owner, atomically switch under
 * maintenance ownership, restart, observe health, and roll back on failure.
 */
export async function upgradeHeadlessArtifact(
  options: UpgradeHeadlessArtifactOptions,
): Promise<HeadlessUpgradeReport> {
  return withInstallOperation(options.installRoot, async (operation) => {
    const report = await upgradeUnderLock({ ...options, ...operation });
    checkLockedRoot(operation);
    if (report.outcome === "upgraded") await options.onUpgraded?.(report, operation);
    return report;
  });
}

async function upgradeUnderLock(
  options: UpgradeHeadlessArtifactOptions & LockedRoot,
): Promise<HeadlessUpgradeReport> {
  const { ports } = options;
  const current = await readCurrentInstallation(options.installRoot);
  const selectionChanged = () =>
    new HeadlessInstallError(
      "confirmation-mismatch",
      "The selected Octant version changed. Review the update again before installing.",
    );
  if (
    options.expectedFromVersion !== undefined &&
    current.manifest.artifactVersion !== options.expectedFromVersion
  ) {
    throw selectionChanged();
  }
  const matchesSelection = (selected: StagedHeadlessArtifact, expected: StagedHeadlessArtifact) =>
    resolve(selected.versionRoot) === resolve(expected.versionRoot) &&
    encodeHeadlessArtifactManifest(selected.manifest) ===
      encodeHeadlessArtifactManifest(expected.manifest);
  const candidateManifest = await inspectOrReject(
    options.artifactRoot,
    options.runtime,
    options.signature,
  );
  const fromVersion = current.manifest.artifactVersion;
  const toVersion = candidateManifest.artifactVersion;

  if (candidateManifest.storeVersion < current.manifest.storeVersion) {
    throw new HeadlessInstallError(
      "incompatible-downgrade",
      `Octant ${toVersion} targets store version ${candidateManifest.storeVersion}, older than the installed store version ${current.manifest.storeVersion}; downgrade would corrupt the store.`,
    );
  }
  // Keep new bytes private until the switch. A refused stop or a failed
  // lock acquisition must never clean up another owner's selected version.
  const staged = await resolveUpgradeTarget(options, candidateManifest, fromVersion);
  const storeMigration = staged.manifest.storeVersion > current.manifest.storeVersion;

  let backup: HeadlessBackupReceipt | undefined;
  try {
    if (storeMigration) {
      backup = await ports.requestOwnerBackup("pre-upgrade");
      if (backup === undefined) {
        throw new HeadlessInstallError(
          "backup-required",
          "Octant refuses to migrate the store without a verified backup; create one and retry.",
        );
      }
    }

    const stopped = await ports.requestOwnerStop();
    if (!stopped) {
      throw new HeadlessInstallError(
        "owner-stop-refused",
        "The running Octant owner refused a graceful stop; the upgrade was not applied.",
      );
    }

    const refusal = await withMaintenanceOwner(ports, async () => {
      checkLockedRoot(options);
      const selected = await readCurrentInstallation(options.installRoot);
      if (!matchesSelection(selected, current)) {
        // A changed selection may have migrated the store. Only a verified
        // replacement on the same schema can safely resume the stopped owner.
        if (selected.manifest.storeVersion !== current.manifest.storeVersion)
          throw selectionChanged();
        if (stopped === true) {
          await inspectOrReject(selected.versionRoot, options.runtime, options.signature);
        }
        return { error: selectionChanged() };
      }
      if (staged.stagingRoot !== undefined) {
        try {
          if (await pathExists(staged.versionRoot)) {
            throw new HeadlessInstallError(
              "version-already-installed",
              "The target version appeared during the update. Review it again before installing.",
            );
          }
          await promoteArtifactCopy(options, staged, staged.versionRoot);
        } catch (error) {
          // The selected link and store are still untouched.
          return { error };
        }
      }
      try {
        await switchCurrentLink(options.installRoot, staged.versionRoot);
      } catch (error) {
        // A failed junction replacement may leave no selection. Only resume
        // service after positively confirming the original is still intact.
        const intact = await readCurrentInstallation(options.installRoot).catch(() => undefined);
        if (!intact || !matchesSelection(intact, current)) throw error;
        if (stopped === true)
          await inspectOrReject(
            intact.versionRoot,
            options.runtime,
            options.sourceSignature ?? options.signature,
          );
        return { error };
      }
      return undefined;
    });
    if (refusal) {
      // Release maintenance ownership before restarting the selected service.
      // Never start a service that was already stopped when we arrived.
      if (stopped === true) await ports.startService();
      throw refusal.error;
    }
  } finally {
    if (staged.stagingRoot !== undefined) await discardArtifactCopy(options, staged);
  }
  await ports.startService();
  const health = await ports.observeHealth(toVersion);
  // The maintenance lock is released during startup. Never stop another
  // runner's selection or restore our old backup over its newer store.
  const assertCandidateSelected = async () => {
    checkLockedRoot(options);
    if (!matchesSelection(await readCurrentInstallation(options.installRoot), staged)) {
      throw selectionChanged();
    }
  };
  await assertCandidateSelected();
  if (health === "ready") {
    return { outcome: "upgraded", fromVersion, toVersion, storeMigration };
  }

  // Failed health: stop the unhealthy candidate before touching the store, then
  // restore the verified backup (when migrated) and switch `current` back under
  // exclusive maintenance ownership. If restore fails, leave Octant stopped and
  // never restart the older build against a partially migrated store.
  await ports.stopService();
  let rollbackFailed = false;
  await withMaintenanceOwner(ports, async () => {
    await assertCandidateSelected();
    if (backup !== undefined) {
      try {
        await ports.restoreStore(backup.path);
      } catch {
        rollbackFailed = true;
        return;
      }
      await assertCandidateSelected();
    }
    await switchCurrentLink(options.installRoot, current.versionRoot);
    // Remove only our newly promoted candidate while the lock still protects
    // the restored selection. Retained fallback directories remain intact.
    if (staged.stagingRoot !== undefined) {
      await discardArtifactCopy(options, staged, staged.versionRoot);
    }
  });
  if (rollbackFailed && backup !== undefined) {
    return {
      outcome: "recovery-required",
      fromVersion,
      toVersion,
      backupPath: backup.path,
      guidance:
        "Octant is stopped. Automatic restore failed. Preserve the entire data directory. " +
        "Do not use a backup that failed verification. " +
        `Before restarting, recover offline with a verified backup for this host and Octant ${fromVersion}.`,
    };
  }
  await ports.startService();
  return { outcome: "rolled-back", fromVersion, toVersion, storeRestored: backup !== undefined };
}

/**
 * Switches `current` back to a previously retained version under
 * `<installRoot>/versions/<targetVersion>` after re-verifying its manifest and
 * signature (unless `self-built`) and confirming its `storeVersion` matches the
 * currently running build exactly. If the fallback fails its health check,
 * restores the previous link without touching the store.
 */
export async function rollbackHeadlessArtifact(
  options: RollbackHeadlessArtifactOptions,
): Promise<HeadlessUpgradeReport> {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(options.targetVersion)) {
    throw new HeadlessInstallError(
      "artifact-rejected",
      `Refusing invalid rollback version name: ${options.targetVersion}.`,
    );
  }
  return withInstallOperation(options.installRoot, ({ installRoot }) =>
    rollbackUnderLock({ ...options, installRoot }),
  );
}

async function rollbackUnderLock(
  options: RollbackHeadlessArtifactOptions,
): Promise<HeadlessUpgradeReport> {
  const { ports } = options;
  const current = await readCurrentInstallation(options.installRoot);
  const fromVersion = current.manifest.artifactVersion;
  const toVersion = options.targetVersion;
  if (fromVersion === toVersion) {
    return { outcome: "upgraded", fromVersion, toVersion, storeMigration: false };
  }
  const targetRoot = resolve(options.installRoot, VERSIONS_DIRECTORY, toVersion);
  const versionsRoot = resolve(options.installRoot, VERSIONS_DIRECTORY);
  if (!targetRoot.startsWith(versionsRoot + sep)) {
    throw new HeadlessInstallError(
      "artifact-rejected",
      `Rollback version ${toVersion} resolves outside the versions directory.`,
    );
  }
  if (!(await pathExists(targetRoot))) {
    throw new HeadlessInstallError(
      "not-installed",
      `Octant ${toVersion} is not retained under ${versionsRoot}.`,
    );
  }
  const targetManifest = await inspectOrReject(targetRoot, options.runtime, options.signature);
  if (targetManifest.artifactVersion !== toVersion) {
    throw new HeadlessInstallError(
      "artifact-rejected",
      `Retained directory ${toVersion} holds manifest version ${targetManifest.artifactVersion}.`,
    );
  }
  if (targetManifest.storeVersion !== current.manifest.storeVersion) {
    throw new HeadlessInstallError(
      "incompatible-downgrade",
      `Octant ${toVersion} targets store version ${targetManifest.storeVersion}, while the running ${fromVersion} uses store version ${current.manifest.storeVersion}. Restore a matching pre-upgrade backup offline instead of switching binaries.`,
    );
  }
  const stopped = await ports.requestOwnerStop();
  if (!stopped) {
    throw new HeadlessInstallError(
      "owner-stop-refused",
      "The running Octant owner refused a graceful stop; rollback was not applied.",
    );
  }
  await withMaintenanceOwner(ports, async () => {
    await switchCurrentLink(options.installRoot, targetRoot);
  });
  await ports.startService();
  const health = await ports.observeHealth(toVersion);
  if (health === "ready") {
    return { outcome: "upgraded", fromVersion, toVersion, storeMigration: false };
  }
  await ports.stopService();
  await withMaintenanceOwner(ports, async () => {
    await switchCurrentLink(options.installRoot, current.versionRoot);
  });
  await ports.startService();
  return { outcome: "rolled-back", fromVersion, toVersion, storeRestored: false };
}

/**
 * Refuses uninstall layouts where `dataDirectory` lies inside `installRoot`.
 * Strips Windows extended-path prefixes (`\\?\`) and compares case-insensitively
 * on Windows so native profile paths cannot bypass confinement.
 */
export function assertUninstallDataConfinement(
  installRoot: string,
  dataDirectory: string,
  platform: NodeJS.Platform = process.platform,
): void {
  const rootVariants = expandCanonicalPathVariants(installRoot);
  const dataVariants = expandCanonicalPathVariants(dataDirectory);
  for (const rootCandidate of rootVariants) {
    for (const dataCandidate of dataVariants) {
      if (isPathInsideOrEqual(rootCandidate, dataCandidate, platform)) {
        throw new HeadlessInstallError(
          "data-confinement",
          "The data directory lies inside the install root; uninstall would destroy user data.",
        );
      }
    }
  }
}

/**
 * Builds the self-contained Windows PowerShell script that waits for the
 * invoking CLI process to exit and then deletes only Octant's verified managed
 * entries inside `installRoot` without following symlinks or junctions, removing
 * `installRoot` itself only if it is empty afterward.
 */
export function buildWindowsDeferredUninstallScript(
  plan: Pick<WindowsDeferredUninstallPlan, "pid" | "installRoot" | "managedEntries">,
): string {
  if (!Number.isSafeInteger(plan.pid) || plan.pid <= 0) {
    throw new HeadlessInstallError(
      "uninstall-failed",
      "Cannot schedule Windows uninstall without a valid invoking process id.",
    );
  }
  const managedEntries = plan.managedEntries.filter(isManagedInstallRootEntry);
  if (managedEntries.length !== plan.managedEntries.length) {
    throw new HeadlessInstallError(
      "uninstall-failed",
      "Refusing to schedule removal of an unmanaged entry inside the install root.",
    );
  }
  const payloadBase64 = Buffer.from(
    JSON.stringify({
      pid: plan.pid,
      installRoot: stripWindowsExtendedPrefix(plan.installRoot),
      managedEntries,
    }),
    "utf8",
  ).toString("base64");
  // The payload is pure base64 JSON decoded inside PowerShell; no raw path
  // bytes are interpolated into PowerShell syntax.
  return [
    "$ErrorActionPreference = 'Stop'",
    `$cfg = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payloadBase64}')) | ConvertFrom-Json`,
    "$targetPid = [int]$cfg.pid",
    "$installRoot = [string]$cfg.installRoot",
    "$entries = @($cfg.managedEntries)",
    "$proc = $null",
    "try {",
    "  $proc = [System.Diagnostics.Process]::GetProcessById($targetPid)",
    "} catch {",
    "  $proc = $null",
    "}",
    "if ($null -ne $proc) {",
    "  try {",
    "    try {",
    "      $proc.WaitForExit()",
    "    } catch [System.ArgumentException] {",
    "    } catch [System.InvalidOperationException] {",
    "    }",
    "  } finally {",
    "    $proc.Dispose()",
    "  }",
    "}",
    "Start-Sleep -Milliseconds 250",
    "function Test-IsReparsePoint([string]$p) {",
    "  $attr = [System.IO.File]::GetAttributes($p)",
    "  return (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)",
    "}",
    "function Remove-DirectorySafely([string]$dirPath) {",
    "  if (-not [System.IO.Directory]::Exists($dirPath)) { return }",
    "  if (Test-IsReparsePoint $dirPath) {",
    "    [System.IO.Directory]::Delete($dirPath, $false)",
    "    return",
    "  }",
    "  foreach ($file in [System.IO.Directory]::GetFiles($dirPath)) {",
    "    $attr = [System.IO.File]::GetAttributes($file)",
    "    $isReparse = (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)",
    "    if ((-not $isReparse) -and (($attr -band [System.IO.FileAttributes]::ReadOnly) -ne 0)) {",
    "      [System.IO.File]::SetAttributes($file, ($attr -band (-bnot [System.IO.FileAttributes]::ReadOnly)))",
    "    }",
    "    [System.IO.File]::Delete($file)",
    "  }",
    "  foreach ($sub in [System.IO.Directory]::GetDirectories($dirPath)) {",
    "    Remove-DirectorySafely $sub",
    "  }",
    "  $dirAttr = [System.IO.File]::GetAttributes($dirPath)",
    "  if (($dirAttr -band [System.IO.FileAttributes]::ReadOnly) -ne 0) {",
    "    [System.IO.File]::SetAttributes($dirPath, ($dirAttr -band (-bnot [System.IO.FileAttributes]::ReadOnly)))",
    "  }",
    "  [System.IO.Directory]::Delete($dirPath, $false)",
    "}",
    "function Remove-ManagedEntry([string]$root, [string]$name) {",
    "  if ([string]::IsNullOrWhiteSpace($name) -or $name.Contains('\\') -or $name.Contains('/') -or $name -eq '.' -or $name -eq '..') { return }",
    "  $full = [System.IO.Path]::Combine($root, $name)",
    "  try {",
    "    $attr = [System.IO.File]::GetAttributes($full)",
    "  } catch {",
    "    return",
    "  }",
    "  $isDir = (($attr -band [System.IO.FileAttributes]::Directory) -ne 0)",
    "  $isReparse = (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)",
    "  if ($isDir) {",
    "    if ($isReparse) {",
    "      [System.IO.Directory]::Delete($full, $false)",
    "    } else {",
    "      Remove-DirectorySafely $full",
    "    }",
    "  } else {",
    "    if ((-not $isReparse) -and (($attr -band [System.IO.FileAttributes]::ReadOnly) -ne 0)) {",
    "      [System.IO.File]::SetAttributes($full, ($attr -band (-bnot [System.IO.FileAttributes]::ReadOnly)))",
    "    }",
    "    [System.IO.File]::Delete($full)",
    "  }",
    "}",
    "if (-not [System.IO.Directory]::Exists($installRoot)) { exit 0 }",
    "if (Test-IsReparsePoint $installRoot) { exit 1 }",
    "$ordered = @()",
    "foreach ($n in $entries) { if ($n -eq 'current' -or $n -like '.current-*') { $ordered += $n } }",
    "foreach ($n in $entries) { if ($n -ne 'current' -and $n -notlike '.current-*') { $ordered += $n } }",
    "$removeDeadline = [DateTime]::UtcNow.AddSeconds(20)",
    "while ($true) {",
    "  $failed = $false",
    "  foreach ($name in $ordered) {",
    "    try {",
    "      Remove-ManagedEntry $installRoot $name",
    "    } catch {",
    "      $failed = $true",
    "    }",
    "  }",
    "  if (-not $failed) {",
    "    try {",
    "      if ([System.IO.Directory]::Exists($installRoot) -and (-not (Test-IsReparsePoint $installRoot))) {",
    "        if ([System.IO.Directory]::GetFileSystemEntries($installRoot).Length -eq 0) {",
    "          [System.IO.Directory]::Delete($installRoot, $false)",
    "        }",
    "      }",
    "      exit 0",
    "    } catch {",
    "      $failed = $true",
    "    }",
    "  }",
    "  if ([DateTime]::UtcNow -ge $removeDeadline) { exit 1 }",
    "  Start-Sleep -Milliseconds 200",
    "}",
  ].join("\n");
}

const WINDOWS_DEFERRED_UNINSTALL_LAUNCHER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ps = $env:OCTANT_UNINSTALL_POWERSHELL",
  "$wd = $env:OCTANT_UNINSTALL_CWD",
  "$boot = $env:OCTANT_UNINSTALL_BOOTSTRAP",
  "Remove-Item Env:OCTANT_UNINSTALL_POWERSHELL, Env:OCTANT_UNINSTALL_CWD, Env:OCTANT_UNINSTALL_BOOTSTRAP -ErrorAction SilentlyContinue",
  "if ([string]::IsNullOrWhiteSpace($ps) -or [string]::IsNullOrWhiteSpace($wd) -or [string]::IsNullOrWhiteSpace($boot) -or [string]::IsNullOrWhiteSpace($env:OCTANT_UNINSTALL_WORKER_B64)) { exit 1 }",
  "$proc = Start-Process -FilePath $ps -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $boot) -WorkingDirectory $wd -WindowStyle Hidden -PassThru",
  "if ($null -eq $proc -or $proc.Id -le 0) { exit 1 }",
].join("\n");

const WINDOWS_DEFERRED_UNINSTALL_BOOTSTRAP_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$b64 = $env:OCTANT_UNINSTALL_WORKER_B64",
  "Remove-Item Env:OCTANT_UNINSTALL_WORKER_B64 -ErrorAction SilentlyContinue",
  "if ([string]::IsNullOrWhiteSpace($b64)) { exit 1 }",
  "& ([ScriptBlock]::Create([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))))",
].join("\n");

/**
 * Launches the detached hidden Windows PowerShell cleanup worker from outside
 * `installRoot` (using `systemRoot` as cwd so the helper never holds a handle
 * on `installRoot`) and waits for launch confirmation before returning.
 *
 * Uses a short-lived PowerShell launcher calling `Start-Process -WindowStyle Hidden`
 * rather than direct `spawn(..., { detached: true })` because Bun 1.4.4 on Windows
 * terminates direct detached child processes when the parent `bun.exe` exits. The
 * worker script rides in an inherited environment variable so every command line
 * stays well below Windows `ShellExecuteEx` length limits with no temp files.
 */
export async function spawnWindowsDeferredUninstall(
  plan: WindowsDeferredUninstallPlan,
): Promise<void> {
  if (!isWindowsSystemRoot(plan.systemRoot)) {
    throw new HeadlessInstallError(
      "uninstall-failed",
      "Octant could not schedule Windows self-uninstall because SystemRoot is invalid.",
    );
  }
  const powershellPath = win32.join(
    plan.systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  if (!existsSync(powershellPath)) {
    throw new HeadlessInstallError(
      "uninstall-failed",
      `Octant could not schedule Windows self-uninstall because ${powershellPath} is unavailable.`,
    );
  }
  const script = buildWindowsDeferredUninstallScript(plan);
  const workerBase64 = Buffer.from(script, "utf8").toString("base64");
  const launcherEncoded = Buffer.from(
    WINDOWS_DEFERRED_UNINSTALL_LAUNCHER_SCRIPT,
    "utf16le",
  ).toString("base64");
  const bootstrapEncoded = Buffer.from(
    WINDOWS_DEFERRED_UNINSTALL_BOOTSTRAP_SCRIPT,
    "utf16le",
  ).toString("base64");

  const child = spawn(
    powershellPath,
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      launcherEncoded,
    ],
    {
      cwd: plan.systemRoot,
      env: {
        ...process.env,
        OCTANT_UNINSTALL_POWERSHELL: powershellPath,
        OCTANT_UNINSTALL_CWD: plan.systemRoot,
        OCTANT_UNINSTALL_BOOTSTRAP: bootstrapEncoded,
        OCTANT_UNINSTALL_WORKER_B64: workerBase64,
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    },
  );
  let stderrText = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    if (stderrText.length < 4096) stderrText += chunk;
  });
  await new Promise<void>((resolveLaunch, rejectLaunch) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("error", onError);
      child.off("exit", onExit);
      child.off("close", onClose);
      child.stderr?.destroy();
      if (error !== undefined) rejectLaunch(error);
      else resolveLaunch();
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore kill failures on timeout.
      }
      finish(
        new HeadlessInstallError(
          "uninstall-failed",
          "Timed out scheduling the Windows post-exit uninstall helper.",
        ),
      );
    }, 15_000);
    const onError = (error: Error) => {
      finish(
        new HeadlessInstallError(
          "uninstall-failed",
          `Octant could not launch its Windows post-exit uninstall helper: ${error.message}`,
        ),
      );
    };
    const onExit = (code: number | null) => {
      // Resolve immediately on exit 0 so an inherited stderr pipe handle on the
      // detached worker can never delay or deadlock the invoking CLI process.
      if (code === 0) {
        finish();
      }
    };
    const onClose = (code: number | null) => {
      if (code === 0) {
        finish();
        return;
      }
      const detail = stderrText.trim();
      finish(
        new HeadlessInstallError(
          "uninstall-failed",
          detail.length > 0
            ? `Octant could not schedule its Windows post-exit uninstall helper (exit ${String(code)}): ${detail}`
            : `Octant could not schedule its Windows post-exit uninstall helper (exit ${String(code)}).`,
        ),
      );
    };
    child.once("error", onError);
    child.once("exit", onExit);
    child.once("close", onClose);
  });
}

/**
 * Removes only Octant's managed entries inside `installRoot` (preserving user
 * data and any unrelated files) and removes `installRoot` itself only when it
 * is empty. On Windows, when invoked from the installed binary inside
 * `installRoot`, schedules a detached post-exit cleanup helper so Windows file
 * locks on the executing `bun.exe` do not cause `EPERM`.
 */
export async function uninstallHeadlessArtifact(
  options: UninstallHeadlessArtifactOptions,
): Promise<HeadlessUninstallReport> {
  const platform = options.platform ?? process.platform;
  assertUninstallDataConfinement(options.installRoot, options.dataDirectory, platform);
  const installRoot =
    process.platform === "win32"
      ? win32.resolve(stripWindowsExtendedPrefix(options.installRoot))
      : resolve(stripWindowsExtendedPrefix(options.installRoot));

  let rootMeta: Awaited<ReturnType<typeof lstat>>;
  try {
    rootMeta = await lstat(installRoot);
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") {
      return { outcome: "uninstalled", dataPreserved: true };
    }
    throw error;
  }
  if (rootMeta.isSymbolicLink() || !rootMeta.isDirectory()) {
    throw new HeadlessInstallError(
      "data-confinement",
      "The install root is a symlink or not a directory; refusing to remove it.",
    );
  }

  const entries = await readdir(installRoot);
  const managedEntries = entries.filter(isManagedInstallRootEntry);

  const installRootVariants = expandCanonicalPathVariants(installRoot);
  const runningPaths = options.runningProcessPaths ?? defaultRunningProcessPaths();
  const selfUninstallOnWindows =
    platform === "win32" &&
    runningPaths.some((candidate) =>
      installRootVariants.some((rootVariant) =>
        isPathInsideOrEqual(rootVariant, candidate, "win32"),
      ),
    );

  if (selfUninstallOnWindows && managedEntries.length > 0) {
    const systemRoot = options.windowsSystemRoot ?? process.env.SystemRoot ?? "C:\\Windows";
    if (!isWindowsSystemRoot(systemRoot)) {
      throw new HeadlessInstallError(
        "uninstall-failed",
        "Octant could not schedule Windows self-uninstall because SystemRoot is invalid.",
      );
    }
    const schedule = options.scheduleWindowsSelfUninstall ?? spawnWindowsDeferredUninstall;
    try {
      await schedule({
        pid: options.currentPid ?? process.pid,
        installRoot,
        managedEntries,
        systemRoot,
      });
    } catch (error) {
      if (error instanceof HeadlessInstallError) throw error;
      throw new HeadlessInstallError(
        "uninstall-failed",
        `Octant could not schedule Windows self-uninstall: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { outcome: "uninstalled", dataPreserved: true, deferred: true };
  }

  // Remove `current` links first so removing `versions` never touches targets
  // through a link, and never recurse into symlinked or junctioned entries.
  const orderedEntries = [
    ...managedEntries.filter((name) => name === CURRENT_LINK || MANAGED_TEMP_LINK.test(name)),
    ...managedEntries.filter((name) => name !== CURRENT_LINK && !MANAGED_TEMP_LINK.test(name)),
  ];
  for (const name of orderedEntries) {
    const entryPath = join(installRoot, name);
    await removeManagedInstallEntry(entryPath, platform);
  }
  try {
    await rmdir(installRoot);
  } catch (error) {
    const code = (error as { readonly code?: unknown }).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") {
      throw new HeadlessInstallError(
        "uninstall-failed",
        `Octant could not remove ${installRoot}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { outcome: "uninstalled", dataPreserved: true };
}

function stripWindowsExtendedPrefix(path: string): string {
  return path.startsWith("\\\\?\\") && /^[A-Za-z]:\\/.test(path.slice(4)) ? path.slice(4) : path;
}

function stripTrailingPathSeparators(value: string): string {
  let end = value.length;
  while (end > 0) {
    const ch = value.charCodeAt(end - 1);
    if (ch !== 47 /* '/' */ && ch !== 92 /* '\\' */) break;
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function normalizeComparisonPath(value: string, platform: NodeJS.Platform): string {
  if (platform === "win32") {
    return stripTrailingPathSeparators(
      win32.resolve(stripWindowsExtendedPrefix(value)),
    ).toLowerCase();
  }
  return resolve(value);
}

function isPathInsideOrEqual(root: string, candidate: string, platform: NodeJS.Platform): boolean {
  const normRoot = normalizeComparisonPath(root, platform);
  const normCandidate = normalizeComparisonPath(candidate, platform);
  const separator = platform === "win32" ? "\\" : sep;
  return normCandidate === normRoot || normCandidate.startsWith(normRoot + separator);
}

function expandCanonicalPathVariants(value: string): ReadonlyArray<string> {
  const variants: string[] = [value];
  try {
    const resolved = realpathSync(value);
    if (resolved !== value) variants.push(resolved);
  } catch {
    // Ignore unresolvable paths; the raw path is still checked.
  }
  return variants;
}

function defaultRunningProcessPaths(): ReadonlyArray<string> {
  const raw: string[] = [process.execPath];
  if (process.argv[1] !== undefined && process.argv[1] !== "") raw.push(process.argv[1]);
  const launcher = process.env.OCTANT_CLI_LAUNCHER;
  if (launcher !== undefined && launcher !== "") raw.push(launcher);
  const expanded: string[] = [];
  for (const item of raw) {
    expanded.push(...expandCanonicalPathVariants(item));
  }
  return expanded;
}

async function removeManagedInstallEntry(
  entryPath: string,
  platform: NodeJS.Platform,
): Promise<void> {
  let meta: Awaited<ReturnType<typeof lstat>>;
  try {
    meta = await lstat(entryPath);
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return;
    throw error;
  }
  if (meta.isSymbolicLink()) {
    if (platform === "win32") {
      await removeWindowsLink(entryPath);
    } else {
      await unlink(entryPath).catch((error: unknown) => {
        if ((error as { readonly code?: unknown }).code !== "ENOENT") throw error;
      });
    }
    return;
  }
  const maxAttempts = platform === "win32" ? 10 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rm(entryPath, { force: true, recursive: meta.isDirectory() });
      return;
    } catch (error) {
      const code = (error as { readonly code?: unknown }).code;
      const transientLock = platform === "win32" && (code === "EPERM" || code === "EBUSY");
      if (transientLock && attempt < maxAttempts) {
        await new Promise((done) => setTimeout(done, 150));
        continue;
      }
      throw new HeadlessInstallError(
        "uninstall-failed",
        transientLock
          ? `Could not remove ${entryPath} because a process is still holding a file inside it. Stop any running Octant process and try again.`
          : `Could not remove ${entryPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/**
 * Validates exact confirmation, canonical path, and non-symlink directory
 * preconditions for destructive user-data removal without deleting anything.
 */
export async function assertRemoveHeadlessUserDataPreconditions(
  options: RemoveHeadlessUserDataOptions,
): Promise<void> {
  const dataDirectory = options.dataDirectory;
  if (options.confirmation !== dataDirectory) {
    throw new HeadlessInstallError(
      "confirmation-mismatch",
      "User-data removal requires confirming the exact canonical data directory path.",
    );
  }
  if (!isAbsolute(dataDirectory) || resolve(dataDirectory) !== dataDirectory) {
    throw new HeadlessInstallError(
      "data-confinement",
      "User-data removal requires the canonical absolute data directory path.",
    );
  }
  const metadata = await lstat(dataDirectory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new HeadlessInstallError(
      "data-confinement",
      "The data directory is a symlink or not a directory; removal could escape the canonical location.",
    );
  }
}

/**
 * Destroys the canonical data directory. Requires the confirmation string to
 * equal the exact directory path, and refuses symlinked directories so the
 * removal cannot escape the canonical location.
 */
export async function removeHeadlessUserData(
  options: RemoveHeadlessUserDataOptions,
): Promise<HeadlessUserDataRemovalReport> {
  await assertRemoveHeadlessUserDataPreconditions(options);
  await rm(options.dataDirectory, { force: true, recursive: true });
  return { outcome: "removed", dataDirectory: options.dataDirectory };
}

async function inspectOrReject(
  artifactRoot: string,
  runtime: HeadlessArtifactRuntimeFacts,
  signature: HeadlessArtifactSignaturePolicy,
): Promise<HeadlessArtifactManifest> {
  const inspection = await inspectHeadlessArtifact({ artifactRoot, runtime });
  if (!inspection.ok) {
    throw new HeadlessInstallError(
      "artifact-rejected",
      `Octant artifact inspection rejected this artifact: ${inspection.rejection.code}.`,
    );
  }
  if (signature.kind === "self-built") return inspection.manifest;
  // The manifest records every component's digest, and inspection has just
  // matched the files to it, so a signature over the manifest covers them all.
  const check = verifyHeadlessArtifactSignature({
    manifest: inspection.manifest,
    signatureText: await readOptionalText(join(artifactRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME)),
    verifier: signature.verifier ?? createReleaseFeedVerifier(),
  });
  if (check.status === "refused") {
    throw new HeadlessInstallError("artifact-unsigned", unsignedArtifactMessage(check.reason));
  }
  return inspection.manifest;
}

function unsignedArtifactMessage(reason: "missing" | "malformed" | "unverified"): string {
  const finding =
    reason === "missing"
      ? `has no ${HEADLESS_ARTIFACT_SIGNATURE_FILENAME}`
      : reason === "malformed"
        ? `has a ${HEADLESS_ARTIFACT_SIGNATURE_FILENAME} this version cannot read`
        : "is not signed by the Octant release keys for the ring it names";
  return (
    `This Octant build ${finding}, so it was not installed. ` +
    "Download it again from the release page, or pass --self-built if you built it yourself."
  );
}

async function readOptionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  }
}

async function readCurrentInstallation(
  optionsInstallRoot: string,
): Promise<{ readonly manifest: HeadlessArtifactManifest; readonly versionRoot: string }> {
  let versionRoot: string;
  try {
    versionRoot = await readlink(join(optionsInstallRoot, CURRENT_LINK));
  } catch {
    throw new HeadlessInstallError(
      "not-installed",
      "No Octant version is currently installed at this install root.",
    );
  }
  const cleanedTarget =
    versionRoot.startsWith("\\\\?\\") && /^[A-Za-z]:\\/.test(versionRoot.slice(4))
      ? versionRoot.slice(4)
      : versionRoot;
  const resolvedRoot = isAbsolute(cleanedTarget)
    ? cleanedTarget
    : resolve(optionsInstallRoot, cleanedTarget);
  const manifest = decodeHeadlessArtifactManifest(
    await readFile(join(resolvedRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
  );
  return { manifest, versionRoot: resolvedRoot };
}

async function withMaintenanceOwner<T>(
  ports: HeadlessUpgradePorts,
  action: () => Promise<T>,
): Promise<T> {
  const maintenance = await ports.acquireMaintenanceOwner();
  try {
    return await action();
  } finally {
    await maintenance.release();
  }
}

async function switchCurrentLink(installRoot: string, versionRoot: string): Promise<void> {
  await mkdir(installRoot, { recursive: true, mode: 0o700 });
  const linkPath = join(installRoot, CURRENT_LINK);
  const temporary = join(installRoot, `.${CURRENT_LINK}-${randomBytes(6).toString("hex")}`);
  if (process.platform === "win32") {
    // Windows directory junctions require neither elevation nor Developer Mode,
    // unlike symbolic links. Because rename cannot overwrite an existing
    // junction and `rm(..., { recursive: false })` throws EISDIR on junctions,
    // remove the old junction with `rmdir` inside the held maintenance lock.
    await symlink(versionRoot, temporary, "junction");
    try {
      await removeWindowsLink(linkPath);
      await rename(temporary, linkPath);
    } catch (error) {
      await removeWindowsLink(temporary);
      throw error;
    }
    return;
  }
  await symlink(versionRoot, temporary);
  try {
    await rename(temporary, linkPath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function removeWindowsLink(path: string): Promise<void> {
  try {
    await rmdir(path);
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return;
    await unlink(path).catch(() => undefined);
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function readPlainFileBytes(path: string): Promise<Buffer | undefined> {
  try {
    const entry = await lstat(path);
    if (entry.isSymbolicLink() || !entry.isFile()) return undefined;
    return await readFile(path);
  } catch {
    return undefined;
  }
}

/**
 * Resolves the target directory for an upgrade. When upgrading to a non-active
 * version that is already retained under `versions/<toVersion>` (for example,
 * re-updating to a known-good release after an explicit rollback while it is
 * kept as the fallback), reuses the immutable directory only after confirming
 * it is a confined, owned plain directory whose manifest and signature bytes
 * match the verified incoming candidate and whose on-disk components pass full
 * inspection and signature verification. Never overwrites, deletes, or blindly
 * trusts an existing directory.
 */
async function resolveUpgradeTarget(
  options: StageHeadlessArtifactOptions & LockedRoot,
  candidateManifest: HeadlessArtifactManifest,
  fromVersion: string,
): Promise<StagedHeadlessArtifact & (PrivateCopy | { readonly stagingRoot?: never })> {
  const toVersion = candidateManifest.artifactVersion;
  if (toVersion !== fromVersion) {
    const versionsRoot = resolve(options.installRoot, VERSIONS_DIRECTORY);
    const existingRoot = resolve(versionsRoot, toVersion);
    if (existingRoot.startsWith(versionsRoot + sep) && (await pathExists(existingRoot))) {
      const existingStat = await lstat(existingRoot);
      const uid = process.platform === "win32" ? undefined : process.getuid?.();
      if (
        existingStat.isSymbolicLink() ||
        !existingStat.isDirectory() ||
        (uid !== undefined && existingStat.uid !== uid)
      ) {
        throw new HeadlessInstallError(
          "version-already-installed",
          `Octant version ${toVersion} is already installed at a non-regular or foreign path; refusing to reuse or overwrite it.`,
        );
      }
      const [incomingManifest, retainedManifest] = await Promise.all([
        readPlainFileBytes(join(options.artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME)),
        readPlainFileBytes(join(existingRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME)),
      ]);
      if (
        incomingManifest === undefined ||
        retainedManifest === undefined ||
        !incomingManifest.equals(retainedManifest)
      ) {
        throw new HeadlessInstallError(
          "version-already-installed",
          `Octant version ${toVersion} is already installed with a different manifest; refusing to overwrite it.`,
        );
      }
      if (options.signature.kind === "release-keys") {
        const [incomingSig, retainedSig] = await Promise.all([
          readPlainFileBytes(join(options.artifactRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME)),
          readPlainFileBytes(join(existingRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME)),
        ]);
        if (
          incomingSig === undefined ||
          retainedSig === undefined ||
          !incomingSig.equals(retainedSig)
        ) {
          throw new HeadlessInstallError(
            "version-already-installed",
            `Octant version ${toVersion} is already installed with a different signature; refusing to overwrite it.`,
          );
        }
      }
      const retainedParsed = await inspectOrReject(
        existingRoot,
        options.runtime,
        options.signature,
      );
      if (retainedParsed.artifactVersion !== toVersion) {
        throw new HeadlessInstallError(
          "artifact-rejected",
          `Retained directory ${toVersion} holds manifest version ${retainedParsed.artifactVersion}.`,
        );
      }
      return { manifest: retainedParsed, versionRoot: existingRoot };
    }
  }
  return prepareArtifactCopy(options);
}
