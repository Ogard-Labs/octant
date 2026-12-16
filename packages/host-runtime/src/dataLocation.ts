import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";

/**
 * Where Octant's data folder lives when the person chose one in Settings. The
 * file sits in `~/.octant`, outside every data folder, so the desktop, the
 * `octant` command and the background service all read the same choice before
 * any of them knows which data folder to open. An `OCTANT_DATA_DIR` set for a
 * process wins over it.
 */
export const DATA_LOCATION_FILE = "data-location.json";

const MAX_LOCATION_BYTES = 4_096;
const LOCATION_KEYS = ["dataDirectory", "moveTo", "previousDataDirectory"] as const;

export interface StoredDataLocation {
  /** The data folder Octant's host opens; absent keeps the platform's usual folder. */
  readonly dataDirectory?: string | undefined;
  /** A move chosen in Settings, made on the next launch before the host starts. */
  readonly moveTo?: string | undefined;
  /** The folder the last move copied from, kept until the person removes it. */
  readonly previousDataDirectory?: string | undefined;
}

export type StoredDataLocationRead =
  | { readonly status: "absent" }
  | { readonly status: "stored"; readonly location: StoredDataLocation }
  /** A file is there but no Octant could have written it; nothing may guess past it. */
  | { readonly status: "unreadable"; readonly path: string };

export function dataLocationFilePath(home: string): string {
  return join(home, ".octant", DATA_LOCATION_FILE);
}

/**
 * Reads the stored location without following a link or blocking on a FIFO.
 * A missing file is `absent`; anything else that is not a small regular file
 * holding exactly the known fields is `unreadable`, because quietly falling
 * back to the usual folder would start an empty host and look like lost data.
 */
export function readStoredDataLocation(home: string): StoredDataLocationRead {
  const path = dataLocationFilePath(home);
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as { readonly code?: unknown }).code;
    return code === "ENOENT" || code === "ENOTDIR"
      ? { status: "absent" }
      : { status: "unreadable", path };
  }
  try {
    if (!fstatSync(descriptor).isFile()) return { status: "unreadable", path };
    const bytes = Buffer.alloc(MAX_LOCATION_BYTES + 1);
    const read = readSync(descriptor, bytes, 0, bytes.length, 0);
    if (read > MAX_LOCATION_BYTES) return { status: "unreadable", path };
    const location = decodeStoredDataLocation(bytes.subarray(0, read).toString("utf8"));
    return location === undefined ? { status: "unreadable", path } : { status: "stored", location };
  } catch {
    return { status: "unreadable", path };
  } finally {
    closeSync(descriptor);
  }
}

/** Only an object of the known fields, each an absolute, normalized path. */
export function decodeStoredDataLocation(raw: string): StoredDataLocation | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Readonly<Record<string, unknown>>;
  if (Object.keys(record).some((key) => !(LOCATION_KEYS as ReadonlyArray<string>).includes(key)))
    return undefined;
  const location: { -readonly [Key in keyof StoredDataLocation]?: string } = {};
  for (const key of LOCATION_KEYS) {
    const path = record[key];
    if (path === undefined) continue;
    if (!isStoredPath(path)) return undefined;
    location[key] = path;
  }
  return location;
}

function isStoredPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value !== "" &&
    value.trim() === value &&
    isAbsolute(value) &&
    resolve(value) === value
  );
}

export function encodeStoredDataLocation(location: StoredDataLocation): string {
  const ordered: Record<string, string> = {};
  for (const key of LOCATION_KEYS) {
    const path = location[key];
    if (path !== undefined) ordered[key] = path;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * Replaces the stored location in one rename, so a reader sees the old file
 * or the new one, never part of either. A location with no fields removes the
 * file: Octant is back on its usual folder with nothing pending.
 */
export async function writeStoredDataLocation(
  home: string,
  location: StoredDataLocation,
): Promise<void> {
  const path = dataLocationFilePath(home);
  if (LOCATION_KEYS.every((key) => location[key] === undefined)) {
    await rm(path, { force: true });
    return;
  }
  const folder = join(home, ".octant");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = join(folder, `.data-location-${randomUUID()}.json`);
  try {
    await writeFile(temporary, encodeStoredDataLocation(location), { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
