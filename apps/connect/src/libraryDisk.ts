import { randomBytes } from "node:crypto";
import { existsSync, rmSync, statfsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const FOLDER = "library";
const PART = ".part";
const AT_ONCE = 32;

export interface LibraryRowFolder {
  readonly accountId: string;
  readonly row: string;
}

/** A file whose bytes are gone or not all there. No other error says that. */
export class LibraryFileLost extends Error {}

interface Named {
  readonly name: string;
  readonly bytes: number;
}

/**
 * The bytes of every library file, each under a name that is used once and
 * never written to again, so a backup copies each once. What is known of them
 * is in the database, and one that it does not name is nothing.
 */
export class LibraryDisk {
  readonly #root: string;

  constructor(dataDir: string) {
    this.#root = join(dataDir, FOLDER);
  }

  #folder({ accountId, row }: LibraryRowFolder): string {
    return join(this.#root, accountId, row);
  }

  #path(at: LibraryRowFolder, name: string): string {
    return join(this.#folder(at), name);
  }

  /** Answers its name. It is whole on the disk when this is done, or not there at all. */
  async write(at: LibraryRowFolder, number: number, bytes: Uint8Array): Promise<string> {
    const folder = this.#folder(at);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const name = `${String(number)}-${randomBytes(8).toString("hex")}`;
    const part = join(folder, `${name}${PART}`);
    try {
      const file = await open(part, "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(part, this.#path(at, name));
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    }
    const held = await open(folder, "r");
    try {
      await held.sync();
    } finally {
      await held.close();
    }
    return name;
  }

  /** Whether it is there with all its bytes. A disk that does not answer says neither. */
  async has(at: LibraryRowFolder, { bytes, name }: Named): Promise<boolean> {
    try {
      return (await stat(this.#path(at, name))).size === bytes;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  /**
   * Reads it a piece at a time, so a slow reader holds only one piece in
   * memory. Whoever stops before the end has to return it, which closes the file.
   */
  async *pieces(
    at: LibraryRowFolder,
    { bytes, name }: Named,
    size: number,
  ): AsyncGenerator<Uint8Array> {
    const file = await open(this.#path(at, name), "r").catch((error: unknown) => {
      throw isMissing(error) ? new LibraryFileLost() : error;
    });
    try {
      if ((await file.stat()).size !== bytes) throw new LibraryFileLost();
      for (let left = bytes; left > 0;) {
        const piece = new Uint8Array(Math.min(size, left));
        const { bytesRead } = await file.read(piece, 0, piece.byteLength, null);
        if (bytesRead === 0) throw new LibraryFileLost();
        left -= bytesRead;
        yield piece.subarray(0, bytesRead);
      }
    } finally {
      await file.close();
    }
  }

  async remove(at: LibraryRowFolder, names: ReadonlyArray<string>): Promise<void> {
    await someAtOnce(names, (name) => rm(this.#path(at, name), { force: true }));
  }

  async removeRow(at: LibraryRowFolder): Promise<void> {
    await rm(this.#folder(at), { recursive: true, force: true });
  }

  /** At once, since whoever asks for an account to go is told that it is gone. */
  removeAccount(accountId: string): void {
    rmSync(join(this.#root, accountId), { recursive: true, force: true });
  }

  /** What is left on the disk for a service that is not the system's own. */
  free(): number {
    const at = existsSync(this.#root) ? this.#root : join(this.#root, "..");
    const { bavail, bsize } = statfsSync(at);
    return bavail * bsize;
  }

  accountsThere(): Promise<ReadonlyArray<string>> {
    return namesIn(this.#root);
  }

  /** Those that are not there with all their bytes. */
  async lost<A extends Named>(
    at: LibraryRowFolder,
    files: ReadonlyArray<A>,
  ): Promise<ReadonlyArray<A>> {
    const lost: A[] = [];
    await someAtOnce(files, async (file) => {
      if (!(await this.has(at, file))) lost.push(file);
    });
    return lost;
  }

  /**
   * Removes what a deletion or a stop halfway left of an account. What came
   * there lately may be a backup that is being put back, or a file that is
   * about to be named, so it is left alone.
   */
  async removeUnnamed(
    accountId: string,
    olderThanMs: number,
    rows: ReadonlyArray<string>,
    namesOf: (row: string) => ReadonlySet<string>,
  ): Promise<void> {
    const before = Date.now() - olderThanMs;
    const none: ReadonlySet<string> = new Set();
    for (const row of await namesIn(join(this.#root, accountId))) {
      const at = { accountId, row };
      const known = rows.includes(row) ? namesOf(row) : none;
      const names = await namesIn(this.#folder(at));
      const unnamed = names.filter((name) => !known.has(name));
      await someAtOnce(unnamed, async (name) => {
        const { ctimeMs } = await stat(this.#path(at, name));
        if (Math.floor(ctimeMs) <= before)
          await rm(this.#path(at, name), { recursive: true, force: true });
      });
    }
  }
}

async function someAtOnce<A>(
  all: ReadonlyArray<A>,
  act: (each: A) => Promise<unknown>,
): Promise<void> {
  for (let at = 0; at < all.length; at += AT_ONCE) {
    await Promise.all(all.slice(at, at + AT_ONCE).map(act));
  }
}

/** Only this says that something is not there. Any other error says nothing about it. */
const isMissing = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ENOENT" || error.code === "ENOTDIR");

async function namesIn(folder: string): Promise<ReadonlyArray<string>> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}
