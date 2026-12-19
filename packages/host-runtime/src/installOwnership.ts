import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readlink, rename, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
} from "./artifactManifest";
import {
  decodeHeadlessArtifactSignature,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
} from "./artifactSignature";
import type { ReleaseRing } from "./updateReleaseKeys";

/**
 * Metadata written beside `current/` inside a headless install root identifying
 * who manages the installation, how it arrived, and the last version confirmed
 * healthy. One ownership decision governs install, upgrade, self-update,
 * unattended update, remote update, SSH upkeep, rollback, repair and uninstall.
 */
export const INSTALLATION_RECORD_FILENAME = "installation.json";

const RECORD_SCHEMA_VERSION = 1;
const MAX_RECORD_BYTES = 4_096;

export const INSTALLATION_OWNERS = [
  "self-managed",
  "self-built",
  "desktop",
  "package-manager",
  "container",
  "temporary-ssh",
  "unknown-legacy",
  "none",
] as const;
export type InstallationOwner = (typeof INSTALLATION_OWNERS)[number];

export const INSTALLATION_ORIGINS = [
  "installer-script",
  "cli-install",
  "ssh-install",
  "ssh-temporary",
  "desktop",
  "deb",
  "rpm",
  "homebrew",
  "container",
  "unknown",
] as const;
export type InstallationOrigin = (typeof INSTALLATION_ORIGINS)[number];

export type HeadlessInstallationAction =
  | "install"
  | "upgrade-artifact"
  | "self-update"
  | "auto-update"
  | "remote-update"
  | "ssh-update"
  | "rollback"
  | "repair"
  | "uninstall"
  | "change-policy";

export interface InstallationRecord {
  readonly schemaVersion: 1;
  readonly owner: Exclude<InstallationOwner, "none" | "unknown-legacy">;
  readonly origin: InstallationOrigin;
  readonly installedAt: string;
  readonly updatedAt: string;
  readonly ring?: ReleaseRing;
  readonly packageManager?: string;
  readonly lastHealthyVersion?: string;
  readonly lastHealthyAt?: string;
  readonly lastHealthyStoreVersion?: number;
}

export interface ResolvedInstallation {
  readonly installRoot: string;
  readonly owner: InstallationOwner;
  readonly origin: InstallationOrigin;
  readonly record?: InstallationRecord;
  readonly selectedVersion?: string;
  readonly selectedStoreVersion?: number;
  readonly signedRing?: ReleaseRing;
  /** True when a desktop-owned background service conflicts with this root. */
  readonly desktopConflict: boolean;
  /** Set when an existing `installation.json` was unreadable or unsafe. */
  readonly recordError?: string;
}

export type InstallationActionDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code:
        | "desktop-managed"
        | "package-manager-managed"
        | "container-managed"
        | "temporary-ssh"
        | "self-built"
        | "legacy-unverified"
        | "corrupt-ownership"
        | "not-installed";
      readonly message: string;
    };

const RECORDED_OWNERS = new Set<string>([
  "self-managed",
  "self-built",
  "desktop",
  "package-manager",
  "container",
  "temporary-ssh",
]);
const ORIGINS = new Set<string>(INSTALLATION_ORIGINS);
const RINGS = new Set<string>(["stable", "candidate", "preview"]);
const EXTERNAL_READ_ONLY_OWNERS = new Set<string>(["package-manager", "container", "desktop"]);
const ALLOWED_RECORD_KEYS = new Set<string>([
  "schemaVersion",
  "owner",
  "origin",
  "installedAt",
  "updatedAt",
  "ring",
  "packageManager",
  "lastHealthyVersion",
  "lastHealthyAt",
  "lastHealthyStoreVersion",
]);

export function isInstallationOrigin(value: unknown): value is InstallationOrigin {
  return typeof value === "string" && ORIGINS.has(value);
}

/**
 * Derives the install root when an executable or server was launched from
 * `<root>/current/...` or `<root>/versions/<version>/...`. Returns `undefined`
 * for source checkouts or flat unpacked build directories.
 */
export function deriveInstallRootFromArtifactRoot(artifactRoot: string): string | undefined {
  if (!isAbsolute(artifactRoot)) return undefined;
  const normalized = resolve(artifactRoot);
  if (basename(normalized) === "current") {
    return dirname(normalized);
  }
  const parent = dirname(normalized);
  if (basename(parent) === "versions") {
    return dirname(parent);
  }
  return undefined;
}

/** Derives the install root when a launcher sits at `<root>/current/bin/octant(.cmd)`. */
export function deriveInstallRootFromLauncher(launcherPath: string): string | undefined {
  if (!isAbsolute(launcherPath)) return undefined;
  const normalized = resolve(launcherPath);
  const name = basename(normalized).toLowerCase();
  if (name !== "octant" && name !== "octant.cmd") return undefined;
  const binDir = dirname(normalized);
  if (basename(binDir) !== "bin") return undefined;
  const currentDir = dirname(binDir);
  if (basename(currentDir) !== "current") return undefined;
  return dirname(currentDir);
}

export function decodeInstallationRecord(input: string): InstallationRecord | undefined {
  if (Buffer.byteLength(input, "utf8") > MAX_RECORD_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_RECORD_KEYS.has(key)) return undefined;
  }
  if (record.schemaVersion !== RECORD_SCHEMA_VERSION) return undefined;
  if (typeof record.owner !== "string" || !RECORDED_OWNERS.has(record.owner)) return undefined;
  if (!isInstallationOrigin(record.origin)) return undefined;
  if (!isIsoTimestamp(record.installedAt) || !isIsoTimestamp(record.updatedAt)) return undefined;
  if (record.ring !== undefined && (typeof record.ring !== "string" || !RINGS.has(record.ring))) {
    return undefined;
  }
  if (
    record.packageManager !== undefined &&
    (typeof record.packageManager !== "string" ||
      record.packageManager.length === 0 ||
      record.packageManager.length > 64)
  ) {
    return undefined;
  }
  if (
    record.lastHealthyVersion !== undefined &&
    (typeof record.lastHealthyVersion !== "string" ||
      record.lastHealthyVersion.length === 0 ||
      record.lastHealthyVersion.length > 64)
  ) {
    return undefined;
  }
  if (record.lastHealthyAt !== undefined && !isIsoTimestamp(record.lastHealthyAt)) {
    return undefined;
  }
  if (
    record.lastHealthyStoreVersion !== undefined &&
    (typeof record.lastHealthyStoreVersion !== "number" ||
      !Number.isSafeInteger(record.lastHealthyStoreVersion) ||
      record.lastHealthyStoreVersion < 0)
  ) {
    return undefined;
  }
  return Object.freeze({
    schemaVersion: 1,
    owner: record.owner as InstallationRecord["owner"],
    origin: record.origin,
    installedAt: record.installedAt,
    updatedAt: record.updatedAt,
    ...(record.ring === undefined ? {} : { ring: record.ring as ReleaseRing }),
    ...(record.packageManager === undefined ? {} : { packageManager: record.packageManager }),
    ...(record.lastHealthyVersion === undefined
      ? {}
      : { lastHealthyVersion: record.lastHealthyVersion }),
    ...(record.lastHealthyAt === undefined ? {} : { lastHealthyAt: record.lastHealthyAt }),
    ...(record.lastHealthyStoreVersion === undefined
      ? {}
      : { lastHealthyStoreVersion: record.lastHealthyStoreVersion }),
  });
}

export async function readInstallationRecord(
  installRoot: string,
  options: { readonly uid?: number } = {},
): Promise<
  | { readonly status: "ok"; readonly record: InstallationRecord }
  | { readonly status: "missing" }
  | { readonly status: "invalid"; readonly reason: string }
> {
  const path = join(installRoot, INSTALLATION_RECORD_FILENAME);
  let stats;
  try {
    stats = await lstat(path);
  } catch (error) {
    if (isMissing(error)) return { status: "missing" };
    return { status: "invalid", reason: "Could not stat installation ownership record." };
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    return { status: "invalid", reason: "Installation ownership record is not a plain file." };
  }
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { status: "invalid", reason: "Installation ownership record could not be read." };
  }
  const decoded = decodeInstallationRecord(text);
  if (decoded === undefined) {
    return { status: "invalid", reason: "Installation ownership record is malformed." };
  }
  const uid = process.platform === "win32" ? undefined : (options.uid ?? process.getuid?.());
  const externalReadOnly = EXTERNAL_READ_ONLY_OWNERS.has(decoded.owner);
  if (uid !== undefined && !externalReadOnly) {
    if (stats.uid !== uid || (stats.mode & 0o077) !== 0) {
      return {
        status: "invalid",
        reason: "Installation ownership record must be owned by this user and private (0600).",
      };
    }
  } else if (process.platform !== "win32" && externalReadOnly && (stats.mode & 0o022) !== 0) {
    return {
      status: "invalid",
      reason: "Externally managed installation ownership record must not be group/world-writable.",
    };
  }
  return { status: "ok", record: decoded };
}

export async function writeInstallationRecord(
  installRoot: string,
  record: InstallationRecord,
  options: { readonly uid?: number } = {},
): Promise<void> {
  const encoded = `${JSON.stringify(record, null, 2)}\n`;
  if (decodeInstallationRecord(encoded) === undefined) {
    throw new Error("Refusing to write malformed installation ownership record.");
  }
  await mkdir(installRoot, { recursive: true, mode: 0o700 });
  const rootStats = await lstat(installRoot);
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error("Install root is not a plain directory.");
  }
  const uid = process.platform === "win32" ? undefined : (options.uid ?? process.getuid?.());
  if (uid !== undefined && rootStats.uid !== uid) {
    throw new Error("Install root is not owned by this user.");
  }
  const target = join(installRoot, INSTALLATION_RECORD_FILENAME);
  const existing = await lstat(target).catch((error) => (isMissing(error) ? undefined : null));
  if (existing === null) {
    throw new Error("Could not inspect existing installation ownership record.");
  }
  if (
    existing !== undefined &&
    (existing.isSymbolicLink() || !existing.isFile() || (uid !== undefined && existing.uid !== uid))
  ) {
    throw new Error("Existing installation ownership record is unsafe.");
  }
  const temp = join(installRoot, `.${INSTALLATION_RECORD_FILENAME}-${randomUUID()}.tmp`);
  await writeFile(temp, encoded, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    await chmod(temp, 0o600);
  }
  await rename(temp, target);
}

export async function resolveInstallation(input: {
  readonly installRoot: string;
  readonly uid?: number;
  readonly desktopServiceActive?: boolean;
}): Promise<ResolvedInstallation> {
  const desktopConflict = input.desktopServiceActive === true;
  const read = await readInstallationRecord(
    input.installRoot,
    input.uid === undefined ? {} : { uid: input.uid },
  );
  const current = await readSelectedCurrent(input.installRoot);

  if (read.status === "invalid") {
    return {
      installRoot: input.installRoot,
      owner: "unknown-legacy",
      origin: "unknown",
      desktopConflict,
      recordError: read.reason,
      ...(current?.version === undefined ? {} : { selectedVersion: current.version }),
      ...(current?.storeVersion === undefined
        ? {}
        : { selectedStoreVersion: current.storeVersion }),
      ...(current?.ring === undefined ? {} : { signedRing: current.ring }),
    };
  }
  if (read.status === "ok") {
    return {
      installRoot: input.installRoot,
      owner: read.record.owner,
      origin: read.record.origin,
      record: read.record,
      desktopConflict: desktopConflict && read.record.owner !== "desktop",
      ...(current?.version === undefined ? {} : { selectedVersion: current.version }),
      ...(current?.storeVersion === undefined
        ? {}
        : { selectedStoreVersion: current.storeVersion }),
      ...(current?.ring === undefined ? {} : { signedRing: current.ring }),
    };
  }
  if (current !== undefined) {
    return {
      installRoot: input.installRoot,
      owner: "unknown-legacy",
      origin: "unknown",
      desktopConflict,
      selectedVersion: current.version,
      selectedStoreVersion: current.storeVersion,
      ...(current.ring === undefined ? {} : { signedRing: current.ring }),
    };
  }
  if (desktopConflict) {
    return {
      installRoot: input.installRoot,
      owner: "desktop",
      origin: "desktop",
      desktopConflict: false,
    };
  }
  return {
    installRoot: input.installRoot,
    owner: "none",
    origin: "unknown",
    desktopConflict: false,
  };
}

/** Single authoritative ownership policy for all headless installation actions. */
export function evaluateInstallationAction(
  installation: ResolvedInstallation,
  action: HeadlessInstallationAction,
): InstallationActionDecision {
  if (installation.recordError !== undefined) {
    return {
      allowed: false,
      code: "corrupt-ownership",
      message: `${installation.recordError} Inspect ${installation.installRoot} before making changes.`,
    };
  }
  if (installation.desktopConflict && action !== "uninstall") {
    return {
      allowed: false,
      code: "desktop-managed",
      message:
        "A desktop-managed Octant service is active for this user. Manage updates from the Octant desktop app or remove its background service before changing this headless installation.",
    };
  }
  switch (installation.owner) {
    case "self-managed":
      return { allowed: true };
    case "none":
      if (action === "install" || action === "uninstall" || action === "repair") {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: "not-installed",
        message: `No Octant headless installation was found at ${installation.installRoot}.`,
      };
    case "self-built":
      if (
        action === "install" ||
        action === "upgrade-artifact" ||
        action === "rollback" ||
        action === "repair" ||
        action === "uninstall" ||
        action === "change-policy"
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: "self-built",
        message:
          "This installation was installed with --self-built and has no release signature. Rebuild and run `octant server upgrade --artifact <dir> --self-built` to update it.",
      };
    case "desktop":
      return {
        allowed: false,
        code: "desktop-managed",
        message:
          "This Octant installation is managed by the desktop app. Update, repair, or remove it from the Octant desktop app.",
      };
    case "package-manager": {
      const manager = installation.record?.packageManager ?? installation.origin;
      const hint =
        manager === "deb" || manager === "apt"
          ? "Download the verified .deb package from GitHub Releases and install it with `sudo apt-get install ./octant-headless_<version>_<arch>.deb` (or remove it with `sudo apt-get remove octant-headless`)."
          : manager === "rpm" || manager === "dnf"
            ? "Run `sudo dnf upgrade octant`."
            : manager === "homebrew"
              ? "Run `brew upgrade octant`."
              : `Update or remove it with ${manager}.`;
      return {
        allowed: false,
        code: "package-manager-managed",
        message: `This Octant installation is managed by a system package manager (${manager}). ${hint}`,
      };
    }
    case "container":
      return {
        allowed: false,
        code: "container-managed",
        message:
          "This Octant installation runs inside a container image. Pull a newer verified image and replace the container to update it.",
      };
    case "temporary-ssh":
      return {
        allowed: false,
        code: "temporary-ssh",
        message:
          "This is a temporary SSH session runtime. Adopt it explicitly as a persistent installation before updating or configuring it.",
      };
    case "unknown-legacy":
      if (action === "upgrade-artifact" || action === "uninstall" || action === "repair") {
        return { allowed: true };
      }
      if (
        installation.signedRing !== undefined &&
        (action === "self-update" ||
          action === "remote-update" ||
          action === "ssh-update" ||
          action === "change-policy")
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: "legacy-unverified",
        message:
          installation.signedRing === undefined
            ? `An unrecognized legacy installation exists at ${installation.installRoot} without an ownership marker or release signature. Run \`octant doctor\` or reinstall explicitly.`
            : `This legacy installation at ${installation.installRoot} has no ownership record. Run \`octant doctor --fix\` or \`octant update\` once to adopt it before enabling automatic updates or rollback.`,
      };
  }
}

export async function recordHealthyInstallationVersion(input: {
  readonly installRoot: string;
  readonly version: string;
  readonly storeVersion: number;
  readonly ring?: ReleaseRing;
  readonly now?: () => string;
  readonly uid?: number;
}): Promise<void> {
  const read = await readInstallationRecord(
    input.installRoot,
    input.uid === undefined ? {} : { uid: input.uid },
  );
  if (read.status !== "ok") return;
  if (read.record.owner !== "self-managed" && read.record.owner !== "self-built") return;
  if (
    read.record.lastHealthyVersion === input.version &&
    read.record.lastHealthyStoreVersion === input.storeVersion
  ) {
    return;
  }
  const timestamp = (input.now ?? (() => new Date().toISOString()))();
  await writeInstallationRecord(
    input.installRoot,
    {
      ...read.record,
      updatedAt: timestamp,
      ...(input.ring === undefined ? {} : { ring: input.ring }),
      lastHealthyVersion: input.version,
      lastHealthyAt: timestamp,
      lastHealthyStoreVersion: input.storeVersion,
    },
    input.uid === undefined ? {} : { uid: input.uid },
  );
}

async function readSelectedCurrent(installRoot: string): Promise<
  | {
      readonly version: string;
      readonly storeVersion: number;
      readonly ring?: ReleaseRing;
    }
  | undefined
> {
  let target: string;
  try {
    target = await readlink(join(installRoot, "current"));
  } catch {
    return undefined;
  }
  // Windows junctions often resolve through readlink with a `\\?\` extended-path prefix.
  const cleanedTarget =
    target.startsWith("\\\\?\\") && /^[A-Za-z]:\\/.test(target.slice(4)) ? target.slice(4) : target;
  const resolved = isAbsolute(cleanedTarget) ? cleanedTarget : resolve(installRoot, cleanedTarget);
  try {
    const manifest = decodeHeadlessArtifactManifest(
      await readFile(join(resolved, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
    );
    const sigText = await readFile(
      join(resolved, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
      "utf8",
    ).catch(() => undefined);
    const sig = sigText === undefined ? undefined : decodeHeadlessArtifactSignature(sigText);
    return {
      version: manifest.artifactVersion,
      storeVersion: manifest.storeVersion,
      ...(sig === undefined ? {} : { ring: sig.ring }),
    };
  } catch {
    return undefined;
  }
}

function isIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 64 &&
    !Number.isNaN(Date.parse(value))
  );
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}
