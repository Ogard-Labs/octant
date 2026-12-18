import { execFile } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readlink,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type {
  AppReleaseRing,
  AppVersion,
  NightlyInstallRefusal,
  NightlyInstallState,
} from "@octant/contracts/app-updates";
import { decodeAppVersion } from "@octant/contracts/app-updates";
import { compareAppVersions, resolveNightlyInstallRelease } from "@octant/domain";
import { decodeOwnerReceipt } from "@octant/host-runtime/owner-receipt";
import {
  createFeedVerifier,
  fetchUpdateFeed,
  fetchVerifiedArtifact,
  type FeedVerifier,
  isEmptyFeedMarker,
  updateFeedUrl,
} from "./appUpdateFeed";
import type { NativeDesktopPeerStatus } from "./desktopPeerStatus";
import {
  createNodePortableImageFiles,
  defaultProcessIsAlive,
  isPortableImageBytes,
  launchPortableImage,
  readPortableImageLocation,
  type PortableImageFiles,
  type PortableImageSpawn,
} from "./portableImageUpdate";

const run = promisify(execFile);

export const NIGHTLY_BUNDLE_IDENTIFIER = "app.octant.desktop.nightly";
export const NIGHTLY_LINUX_IMAGE_NAME = "Octant-Nightly.AppImage";
export const LINUX_NIGHTLY_RECEIPT_FILENAME = "installed-image.json";
const NIGHTLY_BUNDLE_NAME = "Octant Nightly.app";
const MAX_ARTIFACT_BYTES = 600 * 1024 * 1024;
const MAX_RECEIPT_BYTES = 16_384;
const IMAGE_HEADER_BYTES = 11;
const HASH_CHUNK_BYTES = 64 * 1024;
const LINUX_LAUNCH_OMITTED_ENV_KEYS = [
  "OCTANT_DATA_DIR",
  "OCTANT_SERVER_PORT",
  "OCTANT_LOGS_DIR",
  "OCTANT_DEFAULT_FOLDER",
  "OCTANT_KEYCHAIN_SERVICE_FAMILY",
  "OCTANT_PACKAGED_RUNTIME",
  "OCTANT_WEB_URL",
  "OCTANT_DESKTOP_BRIDGE_SECRET",
  "OCTANT_SERVER_INSTANCE_ID",
  "OCTANT_IMPORT_FILE",
  "OCTANT_IMPORT_STAGES",
  "ELECTRON_RUN_AS_NODE",
] as const;
// Strict nested validation of a freshly extracted bundle hashes every file.
// The native side bounds itself at 20 seconds; this only stops a lost answer
// from holding the row in "installing".
const NATIVE_BOUND_MS = 25_000;
// The feed and the artifact together. A release is at most 600 MB, so 15
// minutes allows about 0.7 MB/s; a server that trickles slower than that is
// refused rather than allowed to hold the install claim indefinitely.
const DOWNLOAD_DEADLINE_MS = 15 * 60 * 1000;

/**
 * Where Nightly goes: beside the running Octant, and nowhere a caller chooses.
 *
 * Derived from the running executable, so the only bundle Octant ever writes
 * is `Octant Nightly.app` in the directory that holds `Octant.app`. A launch
 * that is not a plain `Octant.app` bundle, or one macOS translocated to a
 * read-only random path, has no "beside" to install into.
 */
export function nightlyInstallLocation(
  executablePath: string,
):
  | { readonly kind: "location"; readonly octant: string; readonly nightly: string }
  | { readonly kind: "refused"; readonly refusal: "unsupported-install" } {
  const suffix = "/Octant.app/Contents/MacOS/Octant";
  if (!executablePath.startsWith("/") || !executablePath.endsWith(suffix)) {
    return { kind: "refused", refusal: "unsupported-install" };
  }
  const parent = executablePath.slice(0, -suffix.length);
  if (parent === "" || parent.includes("/AppTranslocation/") || parent.split("/").includes("..")) {
    return { kind: "refused", refusal: "unsupported-install" };
  }
  return {
    kind: "location",
    octant: `${parent}/Octant.app`,
    nightly: `${parent}/${NIGHTLY_BUNDLE_NAME}`,
  };
}

export interface NightlyInstallerRole {
  readonly packaged: boolean;
  readonly flavor: "stable" | "nightly";
  readonly platform: string;
  /** The ring Octant's own updater follows right now; `candidate` is Preview. */
  readonly ring: AppReleaseRing;
}

/**
 * May this app manage a Nightly beside itself, and may it install one now?
 *
 * Only packaged Octant manages Nightly: Nightly never installs itself, and a
 * development build has no signed identity to compare a download with.
 * Installing additionally needs Octant on Preview and either macOS (verified
 * by its code-signature requirement) or Linux (verified via the signed preview
 * feed, SHA-256, type-2 AppImage header, and private install receipt).
 */
export function nightlyInstallerAuthority(
  role: NightlyInstallerRole,
):
  | { readonly kind: "none" }
  | { readonly kind: "manage"; readonly install: "allowed" | NightlyInstallRefusal } {
  if (!role.packaged || role.flavor !== "stable") return { kind: "none" };
  if (role.platform !== "darwin" && role.platform !== "linux") {
    return { kind: "manage", install: "unsupported-platform" };
  }
  if (role.ring !== "candidate") return { kind: "manage", install: "not-on-preview" };
  return { kind: "manage", install: "allowed" };
}

export interface LinuxNightlyInstallerOptions {
  readonly windowStorageDirectory: string;
  readonly testHostDataDirectory?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly files?: PortableImageFiles;
  readonly spawnImpl?: PortableImageSpawn;
  readonly isProcessAlive?: (pid: number) => boolean;
}

interface LinuxNightlyReceipt {
  readonly schemaVersion: 1;
  readonly product: "octant-nightly";
  readonly version: string;
  readonly sha256: string;
  readonly path: string;
  readonly device: string;
  readonly inode: string;
}

export interface NightlyInstallerOptions {
  /** Read on every call: the ring can change while Octant runs. */
  readonly role: () => NightlyInstallerRole;
  readonly executablePath: string;
  readonly feedBaseUrl: string;
  readonly app: { readonly version: AppVersion; readonly platform: string; readonly arch: string };
  /** A private directory for the download; never the install location. */
  readonly temporaryDirectory: string;
  readonly native: () =>
    | Pick<NativeDesktopPeerStatus, "verifyNightly" | "openNightly" | "nightlyRunning">
    | undefined;
  readonly trash: (path: string) => Promise<void>;
  readonly linux?: LinuxNightlyInstallerOptions;
  readonly verifier?: FeedVerifier;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly maxArtifactBytes?: number;
  readonly extract?: (archive: string, destination: string) => Promise<void>;
  readonly readBundleIdentifier?: (bundle: string) => Promise<string | undefined>;
  readonly readBundleVersion?: (bundle: string) => Promise<string | undefined>;
  /** The bound on the feed and artifact downloads together. */
  readonly downloadDeadlineMs?: number;
}

async function dittoExtract(archive: string, destination: string): Promise<void> {
  // ditto keeps the bundle's symlinks, extended attributes and signature
  // intact, which a generic unzip does not.
  await run("/usr/bin/ditto", ["-x", "-k", archive, destination], { timeout: 120_000 });
}

async function plistValue(bundle: string, key: string): Promise<string | undefined> {
  try {
    const { stdout } = await run(
      "/usr/bin/plutil",
      ["-extract", key, "raw", "-o", "-", join(bundle, "Contents", "Info.plist")],
      { timeout: 5_000 },
    );
    return stdout.trim();
  } catch {
    return undefined;
  }
}

/**
 * Refuse an offer that would not move an installed Nightly forward.
 *
 * A signed feed can be replayed, so an older genuine build verifies as well as
 * the newest one. With Nightly installed, the offer must be strictly newer by
 * the updater's own ordering; an installed version that cannot be read proves
 * nothing and refuses, never downgrades. With no Nightly installed there is
 * nothing to downgrade.
 */
export function nightlyVersionRefusal(
  installed: string | undefined,
  offered: AppVersion,
): "not-newer" | "installed-version-unreadable" | undefined {
  let current: AppVersion;
  try {
    current = decodeAppVersion(installed);
  } catch {
    return "installed-version-unreadable";
  }
  return compareAppVersions(offered, current) > 0 ? undefined : "not-newer";
}

async function bounded(operation: () => Promise<unknown> | undefined): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation() ?? Promise.resolve(undefined),
      new Promise<unknown>((resolve) => {
        timer = setTimeout(() => resolve(undefined), NATIVE_BOUND_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function answered(
  value: unknown,
  kind: "verified" | "started" | "running" | "not-running",
): boolean {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === kind;
}

/**
 * What a native answer other than success means for the row. A signature that
 * did not match is `code-signature`; a check that ran out of time or could not
 * run says so, rather than blaming the publisher.
 */
export function nativeRefusal(value: unknown): NightlyInstallRefusal {
  const reason =
    typeof value === "object" && value !== null && "reason" in value ? value.reason : undefined;
  if (reason === "not-installed") return "not-installed";
  if (reason === "launch-failed") return "launch-failed";
  if (reason === "invalid-peer" || reason === "unsigned-build" || reason === "incompatible-host")
    return "code-signature";
  return "check-unavailable";
}

function errnoCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function linuxReceiptPath(windowStorageDirectory: string): string {
  return join(windowStorageDirectory, LINUX_NIGHTLY_RECEIPT_FILENAME);
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function readNoFollowText(
  path: string,
  maxBytes: number,
): Promise<
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "error" }
> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = errnoCode(error);
    return code === "ENOENT" || code === "ENOTDIR" ? { kind: "missing" } : { kind: "error" };
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { kind: "error" };
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < buffer.byteLength) {
      const { bytesRead } = await handle.read(buffer, total, buffer.byteLength - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > maxBytes) return { kind: "error" };
    return { kind: "ok", text: buffer.subarray(0, total).toString("utf8") };
  } catch {
    return { kind: "error" };
  } finally {
    await handle.close();
  }
}

async function readLinuxNightlyReceipt(
  receiptPath: string,
): Promise<LinuxNightlyReceipt | undefined> {
  const raw = await readNoFollowText(receiptPath, MAX_RECEIPT_BYTES);
  if (raw.kind !== "ok") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== 1 || record.product !== "octant-nightly") return undefined;
  if (
    typeof record.version !== "string" ||
    typeof record.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(record.sha256) ||
    typeof record.path !== "string" ||
    !record.path.startsWith("/") ||
    typeof record.device !== "string" ||
    !/^[0-9]+$/.test(record.device) ||
    typeof record.inode !== "string" ||
    !/^[0-9]+$/.test(record.inode)
  ) {
    return undefined;
  }
  try {
    decodeAppVersion(record.version);
  } catch {
    return undefined;
  }
  return {
    schemaVersion: 1,
    product: "octant-nightly",
    version: record.version,
    sha256: record.sha256,
    path: record.path,
    device: record.device,
    inode: record.inode,
  };
}

async function writeLinuxNightlyReceipt(
  receiptPath: string,
  receipt: LinuxNightlyReceipt,
): Promise<void> {
  const directory = dirname(receiptPath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryEntry = await lstat(directory);
  if (!directoryEntry.isDirectory() || directoryEntry.isSymbolicLink()) {
    throw new Error("Octant refused to write a Nightly receipt through a non-directory.");
  }
  const temporary = join(directory, `.${LINUX_NIGHTLY_RECEIPT_FILENAME}.${randomUUID()}`);
  try {
    await writeFile(temporary, `${JSON.stringify(receipt)}\n`, { mode: 0o600, flag: "wx" });
    await fsyncPath(temporary);
    await rename(temporary, receiptPath);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/**
 * Update the Linux in-app installer receipt when Nightly self-updates the same
 * AppImage path. A manual install has no matching receipt and is left alone.
 */
export async function refreshLinuxNightlyReceipt(input: {
  readonly windowStorageDirectory: string;
  readonly imagePath: string;
  readonly version: string;
  readonly sha256: string;
  readonly size: number;
}): Promise<void> {
  const sha256 = input.sha256.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(input.size) || input.size < 0) {
    return;
  }
  try {
    decodeAppVersion(input.version);
  } catch {
    return;
  }
  const receiptPath = linuxReceiptPath(input.windowStorageDirectory);
  const existing = await readLinuxNightlyReceipt(receiptPath);
  if (existing === undefined || existing.path !== input.imagePath) return;
  let handle;
  try {
    handle = await open(input.imagePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return;
  }
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile() || stat.size !== BigInt(input.size)) return;
    await writeLinuxNightlyReceipt(receiptPath, {
      schemaVersion: 1,
      product: "octant-nightly",
      version: input.version,
      sha256,
      path: input.imagePath,
      device: stat.dev.toString(),
      inode: stat.ino.toString(),
    });
  } finally {
    await handle.close();
  }
}

async function hasPortableImageHeaderNoFollow(path: string): Promise<boolean> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return false;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return false;
    const prefix = Buffer.alloc(IMAGE_HEADER_BYTES);
    let total = 0;
    while (total < IMAGE_HEADER_BYTES) {
      const { bytesRead } = await handle.read(prefix, total, IMAGE_HEADER_BYTES - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return total === IMAGE_HEADER_BYTES && isPortableImageBytes(prefix);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

async function hashPortableImageNoFollow(path: string): Promise<
  | {
      readonly kind: "ok";
      readonly sha256: string;
      readonly device: string;
      readonly inode: string;
      readonly isAppImage: boolean;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | { readonly kind: "error" }
> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT") return { kind: "missing" };
    if (code === "ELOOP" || code === "EISDIR") return { kind: "invalid" };
    return { kind: "error" };
  }
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) return { kind: "invalid" };
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK_BYTES);
    const prefix = Buffer.alloc(IMAGE_HEADER_BYTES);
    let prefixFilled = 0;
    let position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.byteLength, position);
      if (bytesRead === 0) break;
      const slice = chunk.subarray(0, bytesRead);
      hash.update(slice);
      if (prefixFilled < IMAGE_HEADER_BYTES) {
        const take = Math.min(IMAGE_HEADER_BYTES - prefixFilled, bytesRead);
        slice.copy(prefix, prefixFilled, 0, take);
        prefixFilled += take;
      }
      position += bytesRead;
    }
    return {
      kind: "ok",
      sha256: hash.digest("hex"),
      device: stat.dev.toString(),
      inode: stat.ino.toString(),
      isAppImage: prefixFilled === IMAGE_HEADER_BYTES && isPortableImageBytes(prefix),
    };
  } catch {
    return { kind: "error" };
  } finally {
    await handle.close();
  }
}

function digestsEqual(actualHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(actualHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === 32 && expected.length === 32 && timingSafeEqual(actual, expected);
}

async function verifyLinuxNightly(
  imagePath: string,
  linux: LinuxNightlyInstallerOptions,
): Promise<
  | { readonly kind: "verified"; readonly receipt: LinuxNightlyReceipt }
  | {
      readonly kind: "refused";
      readonly reason: "invalid-peer" | "not-installed" | "native-unavailable";
    }
> {
  const receipt = await readLinuxNightlyReceipt(linuxReceiptPath(linux.windowStorageDirectory));
  if (receipt === undefined || receipt.path !== imagePath) {
    return { kind: "refused", reason: "invalid-peer" };
  }
  const hashed = await hashPortableImageNoFollow(imagePath);
  if (hashed.kind === "missing") return { kind: "refused", reason: "not-installed" };
  if (hashed.kind === "error") return { kind: "refused", reason: "native-unavailable" };
  if (
    hashed.kind !== "ok" ||
    !hashed.isAppImage ||
    hashed.device !== receipt.device ||
    hashed.inode !== receipt.inode ||
    !digestsEqual(hashed.sha256, receipt.sha256)
  ) {
    return { kind: "refused", reason: "invalid-peer" };
  }
  return { kind: "verified", receipt };
}

async function checkLinuxNightlyRunning(
  linux: LinuxNightlyInstallerOptions,
): Promise<
  | { readonly kind: "running" }
  | { readonly kind: "not-running" }
  | { readonly kind: "refused"; readonly reason: "native-unavailable" }
> {
  const isAlive = linux.isProcessAlive ?? defaultProcessIsAlive({ platform: "linux" });
  const lockPath = join(linux.windowStorageDirectory, "SingletonLock");
  let lockEntry;
  try {
    lockEntry = await lstat(lockPath);
  } catch (error) {
    const code = errnoCode(error);
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      return { kind: "refused", reason: "native-unavailable" };
    }
  }
  if (lockEntry !== undefined) {
    if (!lockEntry.isSymbolicLink()) return { kind: "refused", reason: "native-unavailable" };
    let target: string;
    try {
      target = await readlink(lockPath);
    } catch {
      return { kind: "refused", reason: "native-unavailable" };
    }
    const match = /-([1-9][0-9]*)$/.exec(target);
    if (match?.[1] === undefined) return { kind: "refused", reason: "native-unavailable" };
    const pid = Number(match[1]);
    if (!Number.isSafeInteger(pid)) return { kind: "refused", reason: "native-unavailable" };
    if (isAlive(pid)) return { kind: "running" };
  }
  if (linux.testHostDataDirectory !== undefined) {
    const owner = await readNoFollowText(
      join(linux.testHostDataDirectory, "run", "owner.json"),
      MAX_RECEIPT_BYTES,
    );
    if (owner.kind === "error") return { kind: "refused", reason: "native-unavailable" };
    if (owner.kind === "ok") {
      let pid: number;
      try {
        pid = decodeOwnerReceipt(owner.text).pid;
      } catch {
        return { kind: "refused", reason: "native-unavailable" };
      }
      if (isAlive(pid)) return { kind: "running" };
    }
  }
  return { kind: "not-running" };
}

type ResolvedInstallLocation =
  | {
      readonly kind: "location";
      readonly octant: string;
      readonly nightly: string;
      readonly writable: boolean;
    }
  | { readonly kind: "refused"; readonly refusal: "unsupported-install" | "occupied" };

/**
 * Install, open and remove Octant Nightly beside Octant, only when the person
 * asks.
 *
 * Three checks stand between the preview feed and an app on disk: the feed's
 * signature against the preview ring's keys with the signed ring `preview`, the
 * artifact's hash from that signed feed, and on macOS Nightly's own code
 * requirement (its bundle id, Apple-anchored, Octant's Developer ID team) on
 * the extracted bundle before anything moves into place. On Linux, AppImages
 * carry no OS code signature, so the third check verifies the type-2 AppImage
 * header on disk and binds open, replace, and remove to a private receipt in
 * Nightly's window-storage directory. Octant's own updater never reads this
 * feed and never runs this.
 */
export function createNightlyInstaller(options: NightlyInstallerOptions) {
  const verifier = options.verifier ?? createFeedVerifier();
  const extract = options.extract ?? dittoExtract;
  const readBundleIdentifier =
    options.readBundleIdentifier ?? ((bundle) => plistValue(bundle, "CFBundleIdentifier"));
  const readBundleVersion =
    options.readBundleVersion ?? ((bundle) => plistValue(bundle, "CFBundleShortVersionString"));
  let operation: "installing" | "removing" | undefined;

  async function resolveLocation(platform: string): Promise<ResolvedInstallLocation> {
    if (platform !== "linux") {
      const mac = nightlyInstallLocation(options.executablePath);
      return mac.kind === "location" ? { ...mac, writable: true } : mac;
    }
    const linux = options.linux;
    if (linux === undefined) return { kind: "refused", refusal: "unsupported-install" };
    const files = linux.files ?? createNodePortableImageFiles();
    let portable;
    try {
      portable = await readPortableImageLocation(linux.env ?? process.env, files);
    } catch {
      return { kind: "refused", refusal: "unsupported-install" };
    }
    if (portable.kind === "not-portable") {
      return { kind: "refused", refusal: "unsupported-install" };
    }
    const nightly = join(dirname(portable.path), NIGHTLY_LINUX_IMAGE_NAME);
    if (nightly === portable.path) return { kind: "refused", refusal: "occupied" };
    return {
      kind: "location",
      octant: portable.path,
      nightly,
      writable: portable.kind === "portable",
    };
  }

  /** Replacing or trashing a running Nightly would pull it out from under its windows. */
  async function runningRefusal(
    linux: LinuxNightlyInstallerOptions | undefined,
    native: ReturnType<NightlyInstallerOptions["native"]>,
  ): Promise<NightlyInstallRefusal | undefined> {
    const answer = await bounded(() =>
      linux !== undefined ? checkLinuxNightlyRunning(linux) : native?.nightlyRunning?.(),
    );
    if (answered(answer, "not-running")) return undefined;
    if (answered(answer, "running")) return "nightly-running";
    return "check-unavailable";
  }
  // Claimed before the first await, so a second click cannot start a second
  // install, or a remove, while the first is still checking the location.
  let claimed = false;

  async function occupant(
    path: string,
    linux: LinuxNightlyInstallerOptions | undefined,
  ): Promise<"empty" | "nightly" | "other"> {
    let entry;
    try {
      entry = await lstat(path);
    } catch (error) {
      return errnoCode(error) === "ENOENT" ? "empty" : "other";
    }
    if (linux !== undefined) {
      if (!entry.isFile() || entry.isSymbolicLink()) return "other";
      if (!(await hasPortableImageHeaderNoFollow(path))) return "other";
      const receipt = await readLinuxNightlyReceipt(linuxReceiptPath(linux.windowStorageDirectory));
      return receipt !== undefined && receipt.path === path ? "nightly" : "other";
    }
    if (!entry.isDirectory() || entry.isSymbolicLink()) return "other";
    return (await readBundleIdentifier(path)) === NIGHTLY_BUNDLE_IDENTIFIER ? "nightly" : "other";
  }

  async function readInstalledVersion(
    path: string,
    linux: LinuxNightlyInstallerOptions | undefined,
  ): Promise<string | undefined> {
    if (linux === undefined) return readBundleVersion(path);
    const verdict = await verifyLinuxNightly(path, linux);
    return verdict.kind === "verified" ? verdict.receipt.version : undefined;
  }

  async function state(
    refusal?: NightlyInstallRefusal,
    message?: string,
  ): Promise<NightlyInstallState> {
    const role = options.role();
    const authority = nightlyInstallerAuthority(role);
    if (authority.kind === "none") return { status: "unavailable" };
    const linux = role.platform === "linux" ? options.linux : undefined;
    const detail = {
      ...(refusal === undefined ? {} : { refusal }),
      ...(refusal === undefined
        ? {}
        : { message: message ?? refusalMessage(refusal, role.platform) }),
    };
    if (operation !== undefined) return { status: operation, ...detail };
    const location = await resolveLocation(role.platform);
    const installed =
      location.kind === "location" && (await occupant(location.nightly, linux)) === "nightly";
    if (installed) return { status: "installed", ...detail };
    // Stable without Nightly shows no row; an unsupported platform is told
    // only when it asks, and gets its Nightly from the website.
    if (authority.install !== "allowed" && refusal === undefined) return { status: "unavailable" };
    return { status: "not-installed", ...detail };
  }

  async function install(): Promise<NightlyInstallState> {
    if (claimed) return state();
    claimed = true;
    try {
      return await installClaimed();
    } finally {
      claimed = false;
    }
  }

  async function installClaimed(): Promise<NightlyInstallState> {
    const role = options.role();
    const authority = nightlyInstallerAuthority(role);
    if (authority.kind === "none") return { status: "unavailable" };
    if (authority.install !== "allowed") return state(authority.install);
    const isLinux = role.platform === "linux";
    const linux = isLinux ? options.linux : undefined;
    const location = await resolveLocation(role.platform);
    if (location.kind === "refused") return state(location.refusal);
    if (!location.writable) return state("not-writable");
    if ((await occupant(location.nightly, linux)) === "other") return state("occupied");
    const native = isLinux ? undefined : options.native();
    if (!isLinux && native?.verifyNightly === undefined) return state("code-signature");
    operation = "installing";
    let download: string | undefined;
    let staging: string | undefined;
    const deadline = AbortSignal.timeout(options.downloadDeadlineMs ?? DOWNLOAD_DEADLINE_MS);
    try {
      const refusal = await (async (): Promise<NightlyInstallRefusal | undefined> => {
        if (!verifier.configured("preview")) return "untrusted-signature";
        const fetched = await fetchUpdateFeed(
          updateFeedUrl(options.feedBaseUrl, {
            ring: "preview",
            platform: options.app.platform,
            arch: options.app.arch,
          }),
          {
            version: String(options.app.version),
            platform: options.app.platform,
            arch: options.app.arch,
          },
          options.fetchImpl,
          deadline,
        );
        if (deadline.aborted) return "timed-out";
        if (fetched.kind !== "fetched") return fetched.kind;
        if (isEmptyFeedMarker(fetched.document)) return "no-release";
        const offer = resolveNightlyInstallRelease({
          document: fetched.document,
          platform: options.app.platform,
          arch: options.app.arch,
          verifySignature: verifier.verify,
        });
        if (offer.kind === "refuse") return offer.refusal;
        // Checked before downloading, and again at the move below.
        if ((await occupant(location.nightly, linux)) === "nightly") {
          const stale = nightlyVersionRefusal(
            await readInstalledVersion(location.nightly, linux),
            offer.release.version,
          );
          if (stale !== undefined) return stale;
          const running = await runningRefusal(linux, native);
          if (running !== undefined) return running;
        }
        const artifact = await fetchVerifiedArtifact(
          {
            url: offer.release.url,
            sha256: offer.release.sha256,
            maxBytes: options.maxArtifactBytes ?? MAX_ARTIFACT_BYTES,
          },
          options.fetchImpl,
          deadline,
        );
        if (deadline.aborted) return "timed-out";
        if (artifact.kind === "corrupt") return "corrupt-artifact";
        if (artifact.kind !== "verified") return "unreachable";

        if (linux !== undefined) {
          if (!isPortableImageBytes(artifact.bytes)) return "corrupt-artifact";
          try {
            staging = await mkdtemp(join(dirname(location.nightly), ".octant-nightly-install-"));
          } catch {
            return "not-writable";
          }
          const staged = join(staging, NIGHTLY_LINUX_IMAGE_NAME);
          try {
            await writeFile(staged, artifact.bytes, { mode: 0o644, flag: "wx" });
            await chmod(staged, 0o755);
            await fsyncPath(staged);
          } catch {
            return "not-writable";
          }
          const expectedSha256 = offer.release.sha256.toLowerCase();
          const hashed = await hashPortableImageNoFollow(staged);
          if (
            hashed.kind !== "ok" ||
            !hashed.isAppImage ||
            !digestsEqual(hashed.sha256, expectedSha256)
          ) {
            return "corrupt-artifact";
          }
          const current = await occupant(location.nightly, linux);
          if (current === "other") return "occupied";
          if (current === "nightly") {
            const stale = nightlyVersionRefusal(
              await readInstalledVersion(location.nightly, linux),
              offer.release.version,
            );
            if (stale !== undefined) return stale;
            const running = await runningRefusal(linux, native);
            if (running !== undefined) return running;
          }
          const previous = join(staging, "previous.AppImage");
          if (current === "nightly") {
            try {
              await rename(location.nightly, previous);
            } catch {
              return "not-writable";
            }
          }
          try {
            await rename(staged, location.nightly);
          } catch {
            if (current === "nightly") {
              try {
                await rename(previous, location.nightly);
              } catch {
                staging = undefined;
              }
            }
            return "not-writable";
          }
          try {
            await fsyncPath(dirname(location.nightly));
          } catch {
            // Best-effort durability; the rename already published the image.
          }
          try {
            await writeLinuxNightlyReceipt(linuxReceiptPath(linux.windowStorageDirectory), {
              schemaVersion: 1,
              product: "octant-nightly",
              version: String(offer.release.version),
              sha256: expectedSha256,
              path: location.nightly,
              device: hashed.device,
              inode: hashed.inode,
            });
          } catch {
            if (current === "nightly") {
              try {
                await rename(previous, location.nightly);
              } catch {
                staging = undefined;
              }
            } else {
              await unlink(location.nightly).catch(() => undefined);
            }
            return "not-writable";
          }
          if (current === "nightly") {
            try {
              await options.trash(previous);
            } catch {
              staging = undefined;
            }
          }
          return undefined;
        }

        download = await mkdtemp(join(options.temporaryDirectory, "octant-nightly-download-"));
        const archive = join(download, "nightly.zip");
        await writeFile(archive, artifact.bytes, { mode: 0o600, flag: "wx" });
        // Extracted beside the target, so the final move is a rename on one
        // volume rather than a copy that could leave half a bundle in place.
        try {
          staging = await mkdtemp(join(dirname(location.nightly), ".octant-nightly-install-"));
        } catch {
          return "not-writable";
        }
        await extract(archive, staging);
        const entries = await readdir(staging);
        const staged = join(staging, NIGHTLY_BUNDLE_NAME);
        if (entries.length !== 1 || entries[0] !== NIGHTLY_BUNDLE_NAME) return "code-signature";
        const stagedEntry = await lstat(staged);
        if (!stagedEntry.isDirectory() || stagedEntry.isSymbolicLink()) return "code-signature";
        const verdict = await bounded(() => native?.verifyNightly?.(staged));
        if (!answered(verdict, "verified")) return nativeRefusal(verdict);

        // Checked again just before the move: the location may have changed
        // while the download ran.
        const current = await occupant(location.nightly, undefined);
        if (current === "other") return "occupied";
        if (current === "nightly") {
          const stale = nightlyVersionRefusal(
            await readInstalledVersion(location.nightly, undefined),
            offer.release.version,
          );
          if (stale !== undefined) return stale;
          const running = await runningRefusal(undefined, native);
          if (running !== undefined) return running;
        }
        const previous = join(staging, "previous.app");
        if (current === "nightly") await rename(location.nightly, previous);
        try {
          await rename(staged, location.nightly);
        } catch {
          if (current === "nightly") {
            try {
              await rename(previous, location.nightly);
            } catch {
              // Never delete the only copy of the previous Nightly: leave the
              // staging folder where the person can find it.
              staging = undefined;
            }
          }
          return "not-writable";
        }
        if (current === "nightly") {
          // The previous copy was never checked against Nightly's requirement
          // here, so it goes to the Trash rather than being deleted.
          try {
            await options.trash(previous);
          } catch {
            // Never delete it instead: leave the staging folder in place.
            staging = undefined;
          }
        }
        return undefined;
      })();
      operation = undefined;
      return await state(refusal);
    } catch {
      operation = undefined;
      return state(undefined).then((current) => ({
        ...current,
        message: "Octant could not install Octant Nightly. Nothing was changed.",
      }));
    } finally {
      operation = undefined;
      if (download !== undefined) await rm(download, { recursive: true, force: true });
      if (staging !== undefined) await rm(staging, { recursive: true, force: true });
    }
  }

  async function openNightly(): Promise<NightlyInstallState> {
    if (claimed) return state();
    const role = options.role();
    if (nightlyInstallerAuthority(role).kind === "none") return { status: "unavailable" };
    const linux = role.platform === "linux" ? options.linux : undefined;
    const location = await resolveLocation(role.platform);
    if (location.kind === "refused" || (await occupant(location.nightly, linux)) !== "nightly") {
      return state("not-installed");
    }
    if (linux !== undefined) {
      const verdict = await bounded(() => verifyLinuxNightly(location.nightly, linux));
      if (!answered(verdict, "verified")) return state(nativeRefusal(verdict));
      try {
        await launchPortableImage(location.nightly, {
          env: linux.env ?? process.env,
          omitEnvKeys: LINUX_LAUNCH_OMITTED_ENV_KEYS,
          ...(linux.spawnImpl === undefined ? {} : { spawnImpl: linux.spawnImpl }),
        });
        return state();
      } catch {
        return state("launch-failed");
      }
    }
    const native = options.native();
    const opened = await bounded(() => native?.openNightly?.(location.nightly));
    return answered(opened, "started") ? state() : state(nativeRefusal(opened));
  }

  async function remove(): Promise<NightlyInstallState> {
    if (claimed) return state();
    claimed = true;
    try {
      return await removeClaimed();
    } finally {
      claimed = false;
    }
  }

  async function removeClaimed(): Promise<NightlyInstallState> {
    const role = options.role();
    if (nightlyInstallerAuthority(role).kind === "none") return { status: "unavailable" };
    const linux = role.platform === "linux" ? options.linux : undefined;
    const location = await resolveLocation(role.platform);
    if (location.kind === "refused" || (await occupant(location.nightly, linux)) !== "nightly") {
      return state("not-installed");
    }
    if (!location.writable) return state("not-writable");
    const native = linux === undefined ? options.native() : undefined;
    const running = await runningRefusal(linux, native);
    if (running !== undefined) return state(running);
    // Only a verified Nightly copy is trashed; a bundle that merely carries
    // Nightly's id, or an AppImage that no longer matches its receipt, is left alone.
    const verdict = await bounded(() =>
      linux !== undefined
        ? verifyLinuxNightly(location.nightly, linux)
        : native?.verifyNightly?.(location.nightly),
    );
    if (!answered(verdict, "verified")) {
      const refusal = nativeRefusal(verdict);
      return state(refusal === "code-signature" ? "remove-unverified" : refusal);
    }
    operation = "removing";
    try {
      // Checked again just before the move: Nightly may have been opened.
      const reopened = await runningRefusal(linux, native);
      if (reopened !== undefined) {
        operation = undefined;
        return await state(reopened);
      }
      // The Trash, not a delete: the person can take it back. Shared data lives
      // outside the app and is left alone.
      await options.trash(location.nightly);
      if (linux !== undefined) {
        await rm(linuxReceiptPath(linux.windowStorageDirectory), { force: true }).catch(
          () => undefined,
        );
      }
      operation = undefined;
      return await state();
    } catch {
      operation = undefined;
      return state(undefined).then((current) => ({
        ...current,
        message: "Octant could not move Octant Nightly to the Trash.",
      }));
    } finally {
      operation = undefined;
    }
  }

  return Object.freeze({ state: () => state(), install, open: openNightly, remove });
}

function refusalMessage(refusal: NightlyInstallRefusal, platform: string): string {
  const isLinux = platform === "linux";
  switch (refusal) {
    case "unreachable":
      return "The Nightly download could not be reached.";
    case "malformed":
      return "The Nightly feed answered with something Octant could not read.";
    case "untrusted-signature":
      return "The Nightly feed was not signed by Octant's preview or stable key, so nothing was installed.";
    case "wrong-platform":
      return "That Nightly build is not built for this computer.";
    case "wrong-ring":
      return "The Nightly feed held a build signed for another ring, so it was refused.";
    case "wrong-app":
      return "The Nightly feed held a build of Octant, not Octant Nightly, so it was refused.";
    case "corrupt-artifact":
      return "The download did not match the hash in the signed feed, so it was discarded.";
    case "no-release":
      return "No Nightly build is published yet.";
    case "code-signature":
      return isLinux
        ? "The file did not match Octant Nightly's verified image, so it was not used."
        : "The downloaded app is not Octant Nightly signed by Octant's own developer, so it was not installed.";
    case "not-newer":
      return "The installed Octant Nightly is already this build or newer, so it was left in place.";
    case "installed-version-unreadable":
      return "Octant could not read the installed Octant Nightly's version, so it did not replace it.";
    case "check-unavailable":
      return "Octant could not finish checking Octant Nightly, so nothing was changed. Try again.";
    case "remove-unverified":
      return isLinux
        ? "The file at Octant Nightly's location does not match the Octant Nightly image Octant installed, so Octant did not move it to the Trash."
        : "The app at Octant Nightly's location is not Octant Nightly signed by Octant's own developer, so Octant did not move it to the Trash.";
    case "nightly-running":
      return "Octant Nightly is open. Quit Octant Nightly first, then try again.";
    case "launch-failed":
      return isLinux
        ? "Octant could not open Octant Nightly. Try again, or open the AppImage beside Octant."
        : "macOS did not open Octant Nightly. Try again, or open it from Applications.";
    case "timed-out":
      return "The Nightly download took too long, so it was stopped and nothing was changed.";
    case "occupied":
      return isLinux
        ? "Another file is already named Octant Nightly beside Octant, so Octant left it alone."
        : "Another app is already named Octant Nightly beside Octant, so Octant left it alone.";
    case "not-writable":
      return isLinux
        ? "Octant cannot write beside itself, so Nightly was not changed."
        : "Octant cannot write beside itself, so Nightly was not installed.";
    case "unsupported-install":
      return isLinux
        ? "This copy of Octant is not running from an AppImage, so Octant Nightly cannot be installed beside it. Download it from octant.sh."
        : "This copy of Octant is not in a folder Nightly can be placed beside. Move Octant to Applications first.";
    case "unsupported-platform":
      return "Installing Octant Nightly from Octant is not supported on this platform. Download it from octant.sh.";
    case "not-on-preview":
      return "Octant installs Nightly only while it follows Preview.";
    case "not-installed":
      return "Octant Nightly is not installed beside Octant.";
  }
}
