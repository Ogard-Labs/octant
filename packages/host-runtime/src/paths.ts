import { createHash } from "node:crypto";
import { constants, lstatSync, mkdirSync, realpathSync, type Stats } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { dataLocationFilePath, readStoredDataLocation } from "./dataLocation";

const MAX_SOCKET_PATH_BYTES = 103;

export type HostRuntimePathErrorCode =
  | "invalid-path"
  | "unsupported-platform"
  | "unsafe-symlink"
  | "unsafe-owner"
  | "unsafe-mode"
  | "socket-path-too-long"
  /** The data folder chosen in Settings is not there, as when its disk is not connected. */
  | "data-folder-unavailable"
  /** `~/.octant/data-location.json` exists but no Octant could have written it. */
  | "data-location-unreadable";

export class HostRuntimePathError extends Error {
  readonly code: HostRuntimePathErrorCode;
  readonly path: string | undefined;

  constructor(code: HostRuntimePathErrorCode, message: string, path?: string) {
    super(message);
    this.name = "HostRuntimePathError";
    this.code = code;
    this.path = path;
  }
}

export interface HostRuntimePathInput {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly temporaryDirectory: string;
  readonly uid: number;
}

export interface HostRuntimePaths {
  readonly platform: "darwin" | "linux";
  readonly uid: number;
  readonly dataDirectory: string;
  readonly configDirectory: string;
  readonly stateDirectory: string;
  readonly logsDirectory: string;
  readonly runtimeDirectory: string;
  readonly runtimeBaseDirectory: string;
  readonly runtimeBaseIsExternal: boolean;
  readonly socketPath: string;
  readonly ownerReceiptPath: string;
  readonly controlSecretPath: string;
  /**
   * Linux only: the path socket where packaged Octant answers the Nightly
   * status and window protocol. It shares the private per-user runtime
   * folder, never an abstract name or TCP.
   */
  readonly windowsSocketPath: string;
  /** Linux only: the AppImage Octant last launched from, for a host-only start. */
  readonly launcherRecordPath: string;
  /**
   * Where this host writes the secrets a person gives a thread. Named for the
   * data directory like the sockets beside it: every host of one user shares
   * the runtime folder, and each removes its own secrets as it starts.
   */
  readonly threadSecretsDirectory: string;
  readonly bridgeSecretPath: string;
  readonly hostInfoPath: string;
  readonly servicePolicyPath: string;
  readonly serviceLogPath: string;
  /** Atomic terminal result written by the detached upgrade runner for the next host start to journal. */
  readonly hostUpdateResultPath: string;
  /** Pending update marker written before the detached upgrade runner launches. */
  readonly hostUpdatePendingPath: string;
}

export function resolveHostRuntimePaths(
  input: HostRuntimePathInput,
  options: { readonly createDataDirectory?: boolean } = {},
): HostRuntimePaths {
  if (input.platform !== "darwin" && input.platform !== "linux") {
    throw new HostRuntimePathError(
      "unsupported-platform",
      `Octant host runtime does not support ${input.platform}.`,
    );
  }
  if (!Number.isSafeInteger(input.uid) || input.uid < 0) {
    throw new HostRuntimePathError("unsafe-owner", "Octant requires a valid user id.");
  }
  const home = requiredAbsolutePath("home", input.home, input.platform);
  requiredAbsolutePath("temporary runtime directory", input.temporaryDirectory, input.platform);
  const explicitData = optionalAbsolutePath(
    "OCTANT_DATA_DIR",
    input.env.OCTANT_DATA_DIR,
    input.platform,
  );
  const storedData =
    explicitData === undefined ? storedDataDirectory(home, input.platform) : undefined;
  // A chosen folder is laid out as an explicit one, which is also how the
  // desktop's own host sees every folder: it always passes OCTANT_DATA_DIR.
  const namedData = explicitData ?? storedData;
  const requestedDataDirectory =
    namedData ?? platformDataDirectory(home, input.platform, input.env);
  // A chosen folder is never made here: it was made when the data moved, and
  // making it again would start an empty host on the disk underneath.
  const createCanonicalDataDirectory =
    options.createDataDirectory !== false &&
    (explicitData !== undefined || (storedData === undefined && isCurrentMacHome(home)));
  const dataDirectory = canonicalDataDirectory(
    requestedDataDirectory,
    input.platform,
    createCanonicalDataDirectory,
  );

  const configDirectory =
    namedData !== undefined
      ? join(dataDirectory, "config")
      : input.platform === "darwin"
        ? join(dataDirectory, "config")
        : join(
            optionalAbsolutePath("XDG_CONFIG_HOME", input.env.XDG_CONFIG_HOME, input.platform) ??
              join(home, ".config"),
            "octant",
          );
  const stateDirectory =
    namedData !== undefined
      ? join(dataDirectory, "state")
      : input.platform === "darwin"
        ? dataDirectory
        : join(
            optionalAbsolutePath("XDG_STATE_HOME", input.env.XDG_STATE_HOME, input.platform) ??
              join(home, ".local", "state"),
            "octant",
          );
  // Octant Nightly's own test host sets this, so its service log never
  // shares Octant's ~/Library/Logs/Octant file.
  const logsDirectory =
    optionalAbsolutePath("OCTANT_LOGS_DIR", input.env.OCTANT_LOGS_DIR, input.platform) ??
    (input.platform === "darwin"
      ? join(home, "Library", "Logs", "Octant")
      : join(stateDirectory, "logs"));

  // Ownership cannot depend on caller-specific TMPDIR/XDG_RUNTIME_DIR values:
  // desktop, CLI, and service entry points may inherit different environments.
  // One fixed, preflighted per-user root keeps the socket boundary unique for
  // every data-directory identity while remaining below sockaddr_un limits.
  const runtimeBaseDirectory = input.platform === "darwin" ? "/private/tmp" : "/tmp";
  const runtimeDirectory = join(runtimeBaseDirectory, `octant-${input.uid}`);
  const identity = createHash("sha256")
    .update("octant.host-runtime.socket.v1\0")
    .update(String(input.uid))
    .update("\0")
    .update(dataDirectory)
    .digest("hex")
    .slice(0, 20);
  const socketPath = join(runtimeDirectory, `${identity}.sock`);
  const windowsSocketPath = join(runtimeDirectory, `${identity}.windows.v1.sock`);
  if (
    Buffer.byteLength(socketPath) > MAX_SOCKET_PATH_BYTES ||
    Buffer.byteLength(windowsSocketPath) > MAX_SOCKET_PATH_BYTES
  ) {
    throw new HostRuntimePathError(
      "socket-path-too-long",
      "Octant control socket path exceeds the safe platform limit.",
      socketPath,
    );
  }

  return Object.freeze({
    platform: input.platform,
    uid: input.uid,
    dataDirectory,
    configDirectory,
    stateDirectory,
    logsDirectory,
    runtimeDirectory,
    runtimeBaseDirectory,
    runtimeBaseIsExternal: false,
    socketPath,
    ownerReceiptPath: join(dataDirectory, "run", "owner.json"),
    controlSecretPath: join(runtimeDirectory, `${identity}.secret`),
    windowsSocketPath,
    launcherRecordPath: join(runtimeDirectory, `${identity}.launcher.json`),
    threadSecretsDirectory: join(runtimeDirectory, "thread-secrets", identity),
    bridgeSecretPath: join(dataDirectory, "octant-bridge-secret"),
    hostInfoPath: join(dataDirectory, "octant-host.json"),
    servicePolicyPath: join(configDirectory, "service-policy.json"),
    serviceLogPath: join(logsDirectory, "service.log"),
    hostUpdateResultPath: join(stateDirectory, "host-update-result.json"),
    hostUpdatePendingPath: join(stateDirectory, "host-update-pending.json"),
  });
}

/**
 * The data folder chosen in Settings (`~/.octant/data-location.json`), or
 * undefined when none is chosen. It must already be a real directory: a disk
 * that is not connected refuses the start instead of opening an empty folder
 * in its place, and a file no Octant wrote refuses instead of being guessed
 * past.
 */
function storedDataDirectory(home: string, platform: "darwin" | "linux"): string | undefined {
  const stored = readStoredDataLocation(home);
  if (stored.status === "absent") return undefined;
  if (stored.status === "unreadable") {
    throw new HostRuntimePathError(
      "data-location-unreadable",
      "Octant could not read where its data folder is.",
      dataLocationFilePath(home),
    );
  }
  const chosen = stored.location.dataDirectory;
  if (chosen === undefined) return undefined;
  const path = requiredAbsolutePath("The chosen data folder", chosen, platform);
  let metadata: Stats;
  try {
    metadata = lstatSync(path);
  } catch (error) {
    throw new HostRuntimePathError(
      "data-folder-unavailable",
      `Octant's data folder is not available: ${safeError(error)}`,
      path,
    );
  }
  if (metadata.isSymbolicLink()) {
    throw new HostRuntimePathError("unsafe-symlink", "Octant refuses symlinked paths.", path);
  }
  if (!metadata.isDirectory()) {
    throw new HostRuntimePathError(
      "data-folder-unavailable",
      "Octant's data folder is not a folder.",
      path,
    );
  }
  return path;
}

/**
 * The folder Octant's own host opens when no process named another: the one
 * chosen in Settings, or the platform's usual folder. It reads the choice but
 * never creates or checks a folder, so it answers for a host that is not
 * running; an unreadable choice names the usual folder.
 */
export function octantDataDirectory(
  home: string,
  platform: "darwin" | "linux",
  env: Readonly<Record<string, string | undefined>>,
): string {
  const stored = readStoredDataLocation(home);
  return stored.status === "stored" && stored.location.dataDirectory !== undefined
    ? stored.location.dataDirectory
    : platformDataDirectory(home, platform, env);
}

/** The data directory a host uses when nobody named another one. */
export function platformDataDirectory(
  home: string,
  platform: "darwin" | "linux",
  env: Readonly<Record<string, string | undefined>>,
): string {
  return platform === "darwin"
    ? join(home, "Library", "Application Support", "Octant")
    : join(
        optionalAbsolutePath("XDG_DATA_HOME", env.XDG_DATA_HOME, platform) ??
          join(home, ".local", "share"),
        "octant",
      );
}

/**
 * The folder under the data directory that holds scratch folders when the
 * data directory is not the usual one. Never `scratch`: Chat keeps its
 * per-thread working folders there and empties them.
 */
export const SCRATCH_FOLDERS_DIRECTORY_NAME = "scratch-folders";

export type ScratchRootResolution =
  | { readonly status: "available"; readonly root: string }
  | { readonly status: "unsupported-platform" };

/**
 * Where the host makes a scratch folder for each thread started with No
 * project: `~/.octant/scratch` on macOS and Linux (one path on both, as the
 * maintainer chose it), or `<data directory>/scratch-folders` when the data
 * directory is not the platform's usual one. The desktop always passes
 * `OCTANT_DATA_DIR` to its host, so the test is the directory itself, not the
 * variable: a test or Nightly host with its own data folder then never writes
 * into the person's home. Windows is designed, not built.
 */
export function resolveScratchRoot(input: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dataDirectory: string;
}): ScratchRootResolution {
  if (input.platform !== "darwin" && input.platform !== "linux") {
    return { status: "unsupported-platform" };
  }
  let usual: string | undefined;
  try {
    usual = platformDataDirectory(input.home, input.platform, input.env);
  } catch {
    usual = undefined;
  }
  return {
    status: "available",
    root:
      usual !== undefined && samePath(usual, input.dataDirectory)
        ? join(input.home, ".octant", "scratch")
        : join(input.dataDirectory, SCRATCH_FOLDERS_DIRECTORY_NAME),
  };
}

function samePath(left: string, right: string): boolean {
  if (resolve(left) === resolve(right)) return true;
  try {
    return realpathSync.native(left) === realpathSync.native(right);
  } catch {
    return false;
  }
}

export type ScratchRootPreparation =
  | { readonly status: "ready"; readonly root: string }
  | {
      readonly status: "refused";
      readonly reason: "unsafe-symlink" | "unsafe-owner" | "unsafe-mode" | "invalid-path";
      readonly path: string;
    };

/**
 * Makes the scratch root if it is missing and checks it before any folder is
 * made in it: no symbolic link on the path below the person's home folder,
 * and the root and its parent are real directories the person owns that
 * nobody else can write to. A linked or shared root would bind a folder nobody
 * chose, which the host refuses before any side effect. The home folder is
 * resolved first, as the Project service resolves it, because on some Linux
 * systems it is itself reached through a link (`/home` to `/var/home`); the
 * ready root is named by that real path. A root outside the home folder is
 * checked along its whole path. Folders it makes are private (0700).
 */
export async function prepareScratchRoot(
  requestedRoot: string,
  uid: number,
  home: string,
): Promise<ScratchRootPreparation> {
  let root = resolve(requestedRoot);
  try {
    const below = relative(resolve(home), root);
    const underHome =
      below !== "" && below !== ".." && !below.startsWith(`..${sep}`) && !isAbsolute(below);
    let checkedFrom: string | undefined;
    if (underHome) {
      checkedFrom = await realpath(home).catch((error: unknown) => {
        throw new HostRuntimePathError("invalid-path", safeError(error), home);
      });
      root = join(checkedFrom, below);
    }
    await assertNoSymlinkComponents(root, checkedFrom);
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
    } catch (error) {
      throw new HostRuntimePathError(
        "invalid-path",
        `Octant could not create the scratch folder root: ${safeError(error)}`,
        root,
      );
    }
    await assertNoSymlinkComponents(root, checkedFrom);
    for (const path of [resolve(root, ".."), root]) {
      await assertOwnedNotShared(path, uid);
    }
    return { status: "ready", root };
  } catch (error) {
    if (error instanceof HostRuntimePathError) {
      return {
        status: "refused",
        reason:
          error.code === "unsafe-symlink" ||
          error.code === "unsafe-owner" ||
          error.code === "unsafe-mode"
            ? error.code
            : "invalid-path",
        path: error.path ?? root,
      };
    }
    return { status: "refused", reason: "invalid-path", path: root };
  }
}

async function assertOwnedNotShared(path: string, uid: number): Promise<void> {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch (error) {
    throw new HostRuntimePathError("invalid-path", safeError(error), path);
  }
  if (metadata.isSymbolicLink()) {
    throw new HostRuntimePathError("unsafe-symlink", "Octant refuses symlinked paths.", path);
  }
  if (!metadata.isDirectory()) {
    throw new HostRuntimePathError("invalid-path", "Octant expected a directory.", path);
  }
  if (metadata.uid !== uid) {
    throw new HostRuntimePathError("unsafe-owner", "The folder belongs to another user.", path);
  }
  if ((metadata.mode & 0o022) !== 0) {
    throw new HostRuntimePathError("unsafe-mode", "Other users can write to the folder.", path);
  }
}

const SCRATCH_SLUG_MAX_LENGTH = 32;
const SCRATCH_FOLDER_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A scratch folder's name: `<date>-<slug>-<id>`. The slug keeps only ASCII
 * letters and digits from the title (accents folded), joined by single
 * hyphens and cut to 32 characters; a title with none reads `thread`. The id
 * is the start of the Project's id. Only `[a-z0-9-]` remain, so no title can
 * name a separator, `..`, or another folder.
 */
export function scratchFolderName(input: {
  readonly date: string;
  readonly title: string;
  readonly projectId: string;
  readonly idLength?: 8 | 12;
}): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new HostRuntimePathError("invalid-path", "A scratch folder needs a calendar date.");
  }
  const slug =
    input.title
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, SCRATCH_SLUG_MAX_LENGTH)
      .replace(/-+$/g, "") || "thread";
  const id = input.projectId
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "")
    .slice(0, input.idLength ?? 8);
  return `${input.date}-${slug}-${id}`;
}

export type ScratchFolderCreation =
  | { readonly status: "created"; readonly path: string }
  | { readonly status: "exists" }
  | {
      readonly status: "refused";
      readonly reason:
        | "invalid-name"
        | "unsafe-symlink"
        | "unsafe-owner"
        | "outside-root"
        | "unavailable";
    };

/**
 * Makes one new scratch folder in a prepared root. The make is not recursive,
 * so a name that already exists (a folder, a file, or a link) is reported as
 * `exists` and never reused or followed. The made folder is checked again: a
 * real directory the person owns whose real path is directly inside the root.
 */
export async function createScratchFolder(
  root: string,
  name: string,
  uid: number,
): Promise<ScratchFolderCreation> {
  if (!SCRATCH_FOLDER_NAME.test(name)) return { status: "refused", reason: "invalid-name" };
  const path = join(root, name);
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "EEXIST") return { status: "exists" };
    return { status: "refused", reason: "unavailable" };
  }
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      return { status: "refused", reason: "unsafe-symlink" };
    }
    if (metadata.uid !== uid) return { status: "refused", reason: "unsafe-owner" };
    if (realpathSync.native(path) !== join(realpathSync.native(root), name)) {
      return { status: "refused", reason: "outside-root" };
    }
  } catch {
    return { status: "refused", reason: "unavailable" };
  }
  return { status: "created", path };
}

function canonicalDataDirectory(
  path: string,
  platform: NodeJS.Platform,
  createWhenMissing: boolean,
): string {
  if (platform !== "darwin" || process.platform !== "darwin") return path;
  try {
    if (createWhenMissing) {
      assertNoExistingSymlinkComponentsSync(path);
      mkdirSync(path, { recursive: true, mode: 0o700 });
    } else {
      lstatSync(path);
    }
    assertNoSymlinkComponentsSync(path);
    return realpathSync.native(path);
  } catch (error) {
    if (isMissing(error)) return path;
    if (error instanceof HostRuntimePathError) throw error;
    throw new HostRuntimePathError(
      "invalid-path",
      `Octant could not canonicalize its data directory: ${safeError(error)}`,
      path,
    );
  }
}

function isCurrentMacHome(home: string): boolean {
  if (process.platform !== "darwin") return false;
  try {
    return realpathSync.native(home) === realpathSync.native(homedir());
  } catch {
    return false;
  }
}

function assertNoExistingSymlinkComponentsSync(path: string): void {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  const segments = absolute.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      const metadata = lstatSync(current);
      if (metadata.isSymbolicLink()) {
        throw new HostRuntimePathError(
          "unsafe-symlink",
          "Octant refuses paths containing symbolic links.",
          current,
        );
      }
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
  }
}

function assertNoSymlinkComponentsSync(path: string): void {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  const segments = absolute.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    const metadata = lstatSync(current);
    if (metadata.isSymbolicLink()) {
      throw new HostRuntimePathError(
        "unsafe-symlink",
        "Octant refuses paths containing symbolic links.",
        current,
      );
    }
  }
}

export async function prepareHostRuntimePaths(paths: HostRuntimePaths): Promise<void> {
  if (paths.runtimeBaseIsExternal) {
    await assertPrivateDirectory(paths.runtimeBaseDirectory, paths.uid, false);
  }
  const directories = new Set([
    paths.dataDirectory,
    paths.configDirectory,
    paths.stateDirectory,
    paths.logsDirectory,
    paths.runtimeDirectory,
    resolve(paths.ownerReceiptPath, ".."),
  ]);
  await Promise.all(
    [...directories].map((directory) => ensurePrivateDirectory(directory, paths.uid)),
  );
}

export function deriveHostRuntimeHostId(dataDirectory: string): string {
  const digest = createHash("sha256")
    .update("octant.preview-host.v1\0")
    .update(dataDirectory)
    .digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function optionalAbsolutePath(
  name: string,
  value: string | undefined,
  platform: NodeJS.Platform,
): string | undefined {
  if (value === undefined) return undefined;
  return requiredAbsolutePath(name, value, platform);
}

function requiredAbsolutePath(name: string, value: string, platform: NodeJS.Platform): string {
  if (value === "" || value.trim() !== value || !isAbsolute(value)) {
    throw new HostRuntimePathError(
      "invalid-path",
      name === "OCTANT_DATA_DIR"
        ? "OCTANT_DATA_DIR must be an absolute path"
        : `${name} must be a non-empty absolute path without surrounding whitespace.`,
      value,
    );
  }
  const absolute = resolve(value);
  if (platform === "darwin") {
    if (absolute === "/tmp") return "/private/tmp";
    if (absolute.startsWith("/tmp/")) return `/private${absolute}`;
    if (absolute === "/var") return "/private/var";
    if (absolute.startsWith("/var/")) return `/private${absolute}`;
  }
  return absolute;
}

async function ensurePrivateDirectory(path: string, uid: number): Promise<void> {
  await assertNoSymlinkComponents(path);
  try {
    await mkdir(path, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new HostRuntimePathError(
      "invalid-path",
      `Octant could not create runtime directory: ${safeError(error)}`,
      path,
    );
  }
  await assertNoSymlinkComponents(path);
  await assertPrivateDirectory(path, uid, true);
}

export type HostRuntimeDirectoryPrivacy =
  | { readonly status: "made-private"; readonly path: string }
  | {
      readonly status: "refused";
      readonly reason: "not-a-directory" | "symbolic-link" | "not-yours" | "unavailable";
      readonly path: string;
    };

/**
 * Takes group and other access away from a runtime directory the person owns,
 * which is the one repair an `unsafe-mode` refusal allows. A data folder made
 * with the system's default permissions (0755) stopped the app with only
 * Quit. The startup check is not loosened: this sets 0700 only after
 * re-checking, on the opened directory itself, that it is a real directory
 * owned by `uid` with no symbolic link on its path, and the next start checks
 * it again from scratch.
 */
export async function makeHostRuntimeDirectoryPrivate(
  path: string,
  uid: number,
): Promise<HostRuntimeDirectoryPrivacy> {
  try {
    await assertNoSymlinkComponents(path);
  } catch {
    return { status: "refused", reason: "symbolic-link", path };
  }
  let handle;
  try {
    // O_NOFOLLOW and O_DIRECTORY make the checks below apply to the directory
    // the chmod changes, not to whatever the path names a moment later.
    handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") return { status: "refused", reason: "symbolic-link", path };
    if (code === "ENOTDIR") return { status: "refused", reason: "not-a-directory", path };
    return { status: "refused", reason: "unavailable", path };
  }
  try {
    const metadata = await handle.stat();
    if (!metadata.isDirectory()) return { status: "refused", reason: "not-a-directory", path };
    if (metadata.uid !== uid) return { status: "refused", reason: "not-yours", path };
    await handle.chmod(0o700);
    return { status: "made-private", path };
  } catch {
    return { status: "refused", reason: "unavailable", path };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function assertPrivateDirectory(
  path: string,
  uid: number,
  requireExactMode: boolean,
): Promise<void> {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch (error) {
    throw new HostRuntimePathError(
      "invalid-path",
      `Octant runtime directory is unavailable: ${safeError(error)}`,
      path,
    );
  }
  if (metadata.isSymbolicLink()) {
    throw new HostRuntimePathError("unsafe-symlink", "Octant refuses symlinked paths.", path);
  }
  if (!metadata.isDirectory()) {
    throw new HostRuntimePathError("invalid-path", "Octant expected a directory.", path);
  }
  if (metadata.uid !== uid) {
    throw new HostRuntimePathError(
      "unsafe-owner",
      "Octant runtime paths must be owned by the current user.",
      path,
    );
  }
  const mode = metadata.mode & 0o777;
  if ((requireExactMode && mode !== 0o700) || (!requireExactMode && (mode & 0o077) !== 0)) {
    throw new HostRuntimePathError(
      "unsafe-mode",
      "Octant runtime paths must not be accessible to group or other users.",
      path,
    );
  }
}

/**
 * Refuses a symbolic link on the path. With `trustedBase` (a real path the
 * path lies below) only the components below it are checked.
 */
async function assertNoSymlinkComponents(path: string, trustedBase?: string): Promise<void> {
  const absolute = resolve(path);
  const root = trustedBase ?? parse(absolute).root;
  const segments = absolute.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink()) {
        throw new HostRuntimePathError(
          "unsafe-symlink",
          "Octant refuses paths containing symbolic links.",
          current,
        );
      }
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
  }
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message : "unknown filesystem failure";
}

/** What the compile cache decision needs to know about a folder. */
export interface CompileCacheFolderFacts {
  readonly isDirectory: boolean;
  readonly ownerId: number;
  readonly mode: number;
}

/**
 * A folder may hold or contain the cache only when it is a real directory this
 * user owns and nobody else can write to. Reading is harmless (the cache holds
 * compiled code of the signed bundle, nothing secret); a writer could plant
 * code the next launch would run.
 */
export function mayEnableCompileCache(facts: CompileCacheFolderFacts, uid: number): boolean {
  return facts.isDirectory && facts.ownerId === uid && (facts.mode & 0o022) === 0;
}

function compileCacheFacts(stats: Stats): CompileCacheFolderFacts {
  return { isDirectory: stats.isDirectory(), ownerId: stats.uid, mode: stats.mode };
}

function lstatIfPresent(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Turns on V8's compiled-code cache in `<parent>/compile-cache` when the parent
 * already exists and `mayEnableCompileCache` accepts it, creating only that
 * last folder (owner-only) and refusing an existing one that is a symlink,
 * foreign, or writable by others. Returns whether it was enabled; a skipped
 * launch gets the cache on the next one, after the host has prepared its folder.
 */
export function enableCompileCacheBeneath(
  parent: string,
  enable: (directory: string) => unknown,
): boolean {
  if (process.platform === "win32") return false;
  const uid = process.getuid?.();
  if (uid === undefined) return false;
  const folder: Stats | undefined = lstatIfPresent(parent);
  if (folder === undefined || !mayEnableCompileCache(compileCacheFacts(folder), uid)) return false;
  const directory = join(parent, "compile-cache");
  let existing: Stats | undefined = lstatIfPresent(directory);
  if (existing === undefined) {
    try {
      mkdirSync(directory, { recursive: false, mode: 0o700 });
    } catch (error) {
      if ((error as { readonly code?: unknown }).code !== "EEXIST") throw error;
    }
    existing = lstatIfPresent(directory);
  }
  if (existing === undefined || !mayEnableCompileCache(compileCacheFacts(existing), uid)) {
    return false;
  }
  enable(directory);
  return true;
}
