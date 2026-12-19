import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

const MAX_COLLISION_ATTEMPTS = 100;

export interface FreeDesktopTrashOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly home?: string;
  readonly uid?: number;
  readonly now?: Date;
}

export interface FreeDesktopTrashResult {
  readonly filePath: string;
  readonly infoPath: string;
}

export interface DesktopTrashOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly home?: string;
  readonly uid?: number;
  readonly now?: () => Date;
}

function errnoCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    if (typeof error.code === "string") return error.code;
  }
  return undefined;
}

function pathsOverlap(first: string, second: string): boolean {
  const firstToSecond = relative(first, second);
  if (firstToSecond === "" || (!firstToSecond.startsWith("..") && !isAbsolute(firstToSecond))) {
    return true;
  }
  const secondToFirst = relative(second, first);
  return secondToFirst === "" || (!secondToFirst.startsWith("..") && !isAbsolute(secondToFirst));
}

function isUnreservedTrashPathByte(byte: number): boolean {
  return (
    byte === 0x2f || // /
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    (byte >= 0x61 && byte <= 0x7a) || // a-z
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    byte === 0x2d || // -
    byte === 0x2e || // .
    byte === 0x5f || // _
    byte === 0x7e // ~
  );
}

/**
 * Percent-encode an absolute path for FreeDesktop `.trashinfo` (`Path=`),
 * preserving `/` and unreserved ASCII while encoding spaces, `%`, control
 * characters, and non-ASCII UTF-8 bytes.
 */
export function encodeFreeDesktopTrashPath(targetPath: string): string {
  const bytes = Buffer.from(targetPath, "utf8");
  let encoded = "";
  for (const byte of bytes) {
    encoded += isUnreservedTrashPathByte(byte)
      ? String.fromCharCode(byte)
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return encoded;
}

/**
 * Format a timestamp in local `YYYY-MM-DDTHH:MM:SS` form per the FreeDesktop
 * Trash specification (`DeletionDate=`).
 */
export function formatFreeDesktopTrashDeletionDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
}

/**
 * Resolve the user's home Trash directory (`$XDG_DATA_HOME/Trash`, defaulting
 * to `$HOME/.local/share/Trash`) per the XDG Base Directory and FreeDesktop
 * Trash specifications.
 */
export function resolveLinuxTrashDirectory(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string {
  const xdgDataHome = env.XDG_DATA_HOME?.trim() ?? "";
  if (xdgDataHome !== "" && isAbsolute(xdgDataHome)) {
    return join(resolve(xdgDataHome), "Trash");
  }
  const trimmedHome = home.trim();
  if (trimmedHome === "" || !isAbsolute(trimmedHome)) {
    throw new Error("Cannot resolve Linux Trash directory without an absolute home directory.");
  }
  return join(resolve(trimmedHome), ".local", "share", "Trash");
}

async function ensureOwnedTrashDirectory(directory: string, expectedUid: number): Promise<void> {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (errnoCode(error) !== "EEXIST") throw error;
  }
  const entry = await lstat(directory);
  if (!entry.isDirectory() || entry.isSymbolicLink()) {
    throw new Error(`Refused to use non-directory Linux Trash path: ${directory}`);
  }
  if (entry.uid !== expectedUid) {
    throw new Error(`Refused to use Linux Trash path not owned by current user: ${directory}`);
  }
  if ((entry.mode & 0o022) !== 0) {
    throw new Error(`Refused to use group- or world-writable Linux Trash path: ${directory}`);
  }
}

async function fileEntryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return false;
    throw error;
  }
}

/**
 * Move an item into the user's FreeDesktop Trash (`$XDG_DATA_HOME/Trash`) on
 * the same filesystem without requiring `gio`.
 *
 * Electron's `shell.trashItem` on Linux spawns `gio trash` (`libglib2.0-bin`),
 * which fails with `execvp: gio` on minimal or container-hosted Linux desktops
 * that omit `libglib2.0-bin`. This fallback keeps recoverable Trash semantics:
 * it never deletes the target, never copies across filesystems, and refuses
 * symlinked or unsafe Trash directories.
 */
export async function moveToFreeDesktopTrash(
  targetPath: string,
  options: FreeDesktopTrashOptions = {},
): Promise<FreeDesktopTrashResult> {
  if (targetPath === "" || targetPath.includes("\0") || !isAbsolute(targetPath)) {
    throw new Error("Refused to move non-absolute path to Linux Trash.");
  }
  const normalizedTarget = resolve(targetPath);
  const baseName = basename(normalizedTarget);
  if (baseName === "" || baseName === "." || baseName === "..") {
    throw new Error("Refused to move root or invalid path to Linux Trash.");
  }

  const targetStat = await lstat(normalizedTarget, { bigint: true });
  const targetParentStat = await stat(dirname(normalizedTarget), { bigint: true });

  const env = options.env ?? process.env;
  const envHome = env.HOME?.trim() ?? "";
  const home = options.home ?? (envHome !== "" ? envHome : homedir());
  const expectedUid = options.uid ?? process.getuid?.();
  if (expectedUid === undefined) {
    throw new Error("Cannot verify Linux Trash directory ownership without a user ID.");
  }

  const trashDir = resolveLinuxTrashDirectory(env, home);
  if (pathsOverlap(normalizedTarget, trashDir)) {
    throw new Error("Refused to move the Linux Trash directory or an ancestor into itself.");
  }

  const dataHome = dirname(trashDir);
  await mkdir(dataHome, { recursive: true, mode: 0o700 });
  const dataHomeStat = await stat(dataHome);
  // Ubuntu user-private-group umask (0002) commonly leaves ~/.local/share at
  // 0775; require current-user ownership and no world-write bit on the parent,
  // while enforcing strict non-group/world-writable checks on Trash itself.
  if (
    !dataHomeStat.isDirectory() ||
    dataHomeStat.uid !== expectedUid ||
    (dataHomeStat.mode & 0o002) !== 0
  ) {
    throw new Error(`Refused to use unsafe Linux data directory for Trash: ${dataHome}`);
  }

  const filesDir = join(trashDir, "files");
  const infoDir = join(trashDir, "info");
  await ensureOwnedTrashDirectory(trashDir, expectedUid);
  await ensureOwnedTrashDirectory(filesDir, expectedUid);
  await ensureOwnedTrashDirectory(infoDir, expectedUid);

  const realTrashDir = await realpath(trashDir);
  const realTargetParent = await realpath(dirname(normalizedTarget));
  const realTargetPath = join(realTargetParent, baseName);
  if (pathsOverlap(normalizedTarget, realTrashDir) || pathsOverlap(realTargetPath, realTrashDir)) {
    throw new Error("Refused to move the Linux Trash directory or an ancestor into itself.");
  }

  const filesDirStat = await lstat(filesDir, { bigint: true });
  if (targetStat.dev !== filesDirStat.dev || targetParentStat.dev !== filesDirStat.dev) {
    throw new Error("Refused to move item to a Linux Trash directory on a different filesystem.");
  }

  const deletionDate = formatFreeDesktopTrashDeletionDate(options.now ?? new Date());
  const trashInfoBody = [
    "[Trash Info]",
    `Path=${encodeFreeDesktopTrashPath(normalizedTarget)}`,
    `DeletionDate=${deletionDate}`,
    "",
  ].join("\n");

  for (let attempt = 0; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const candidate =
      attempt === 0
        ? baseName
        : attempt < MAX_COLLISION_ATTEMPTS
          ? `${baseName}.${attempt + 1}`
          : `${baseName}.${randomUUID()}`;
    const infoPath = join(infoDir, `${candidate}.trashinfo`);
    const filePath = join(filesDir, candidate);

    if (await fileEntryExists(filePath)) {
      continue;
    }

    let handle;
    try {
      handle = await open(
        infoPath,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
        0o600,
      );
    } catch (error) {
      if (errnoCode(error) === "EEXIST") continue;
      throw error;
    }

    let closed = false;
    try {
      await handle.writeFile(trashInfoBody, "utf8");
      await handle.sync();
      await handle.close();
      closed = true;
    } catch (error) {
      if (!closed) {
        await handle.close().catch(() => undefined);
      }
      await unlink(infoPath).catch(() => undefined);
      throw error;
    }

    try {
      // Spec-compliant trashers claim `info/<candidate>.trashinfo` with O_EXCL
      // before touching `files/<candidate>`, and Node exposes no RENAME_NOREPLACE.
      await rename(normalizedTarget, filePath);
      return { filePath, infoPath };
    } catch (error) {
      await unlink(infoPath).catch(() => undefined);
      throw error;
    }
  }

  throw new Error("Could not allocate a unique name in the Linux Trash directory.");
}

/**
 * Move a file or folder to the OS Trash. Tries Electron's native
 * `shell.trashItem` first; on Linux, falls back to the FreeDesktop Trash
 * specification when `shell.trashItem` fails (for example when `gio` from
 * `libglib2.0-bin` is not installed). Never permanently deletes the target.
 */
export function createDesktopTrash(
  electronTrash: (itemPath: string) => Promise<void>,
  options: DesktopTrashOptions = {},
): (itemPath: string) => Promise<void> {
  const platform = options.platform ?? process.platform;
  return async (itemPath: string): Promise<void> => {
    try {
      await electronTrash(itemPath);
      return;
    } catch (nativeError) {
      if (platform !== "linux") {
        throw nativeError;
      }
      try {
        await moveToFreeDesktopTrash(itemPath, {
          ...(options.env === undefined ? {} : { env: options.env }),
          ...(options.home === undefined ? {} : { home: options.home }),
          ...(options.uid === undefined ? {} : { uid: options.uid }),
          ...(options.now === undefined ? {} : { now: options.now() }),
        });
      } catch (fallbackError) {
        throw new AggregateError(
          [nativeError, fallbackError],
          "Failed to move item to Trash via native shell and FreeDesktop Trash fallback.",
        );
      }
    }
  };
}
