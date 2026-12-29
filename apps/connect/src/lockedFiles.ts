import { randomBytes } from "node:crypto";
import { existsSync, rmSync, statfsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const PART = ".part";
const AT_ONCE = 32;

/** A file whose bytes are gone or not all there. No other error says that. */
export class LockedFileLost extends Error {}

export interface LockedFile {
  readonly name: string;
  readonly bytes: number;
}

/**
 * Folders of files that nobody here can open, each under a name that is used
 * once and never written to again, so a backup copies each once. What is known
 * of them is in the database, and one that it does not name is nothing.
 */
export class LockedFiles {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  #path(folder: string, name: string): string {
    return join(this.#root, folder, name);
  }

  /** Answers its name. It is whole on the disk when this is done, or not there at all. */
  async write(folder: string, bytes: Uint8Array, begins = ""): Promise<string> {
    const at = join(this.#root, folder);
    await mkdir(at, { recursive: true, mode: 0o700 });
    const name = `${begins}${randomBytes(8).toString("hex")}`;
    const part = join(at, `${name}${PART}`);
    try {
      const file = await open(part, "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(part, this.#path(folder, name));
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    }
    const held = await open(at, "r");
    try {
      await held.sync();
    } finally {
      await held.close();
    }
    return name;
  }

  /** Whether it is there with all its bytes. A disk that does not answer says neither. */
  async has(folder: string, { bytes, name }: LockedFile): Promise<boolean> {
    try {
      return (await stat(this.#path(folder, name))).size === bytes;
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
    folder: string,
    { bytes, name }: LockedFile,
    size: number,
  ): AsyncGenerator<Uint8Array> {
    const file = await open(this.#path(folder, name), "r").catch((error: unknown) => {
      throw isMissing(error) ? new LockedFileLost() : error;
    });
    try {
      if ((await file.stat()).size !== bytes) throw new LockedFileLost();
      for (let left = bytes; left > 0;) {
        const piece = new Uint8Array(Math.min(size, left));
        const { bytesRead } = await file.read(piece, 0, piece.byteLength, null);
        if (bytesRead === 0) throw new LockedFileLost();
        left -= bytesRead;
        yield piece.subarray(0, bytesRead);
      }
    } finally {
      await file.close();
    }
  }

  async remove(folder: string, names: ReadonlyArray<string>): Promise<void> {
    await someAtOnce(names, (name) => rm(this.#path(folder, name), { force: true }));
  }

  async removeFolder(folder: string): Promise<void> {
    await rm(join(this.#root, folder), { recursive: true, force: true });
  }

  /** Before this answers, for whoever is told that it is gone. */
  removeFolderNow(folder: string): void {
    rmSync(join(this.#root, folder), { recursive: true, force: true });
  }

  /** What is left on the disk for a service that is not the system's own. */
  free(): number {
    const at = existsSync(this.#root) ? this.#root : join(this.#root, "..");
    const { bavail, bsize } = statfsSync(at);
    return bavail * bsize;
  }

  /** The names in a folder, or at the root of all of them. */
  names(folder = ""): Promise<ReadonlyArray<string>> {
    return namesIn(join(this.#root, folder));
  }

  /** Those that are not there with all their bytes. */
  async lost<A extends LockedFile>(
    folder: string,
    files: ReadonlyArray<A>,
  ): Promise<ReadonlyArray<A>> {
    const lost: A[] = [];
    await someAtOnce(files, async (file) => {
      if (!(await this.has(folder, file))) lost.push(file);
    });
    return lost;
  }

  /**
   * Removes what a deletion or a stop halfway left in a folder. What came there
   * lately may be a backup that is being put back, or a file that is about to
   * be named, so it is left alone.
   */
  async removeUnnamed(
    folder: string,
    olderThanMs: number,
    known: ReadonlySet<string>,
  ): Promise<void> {
    const before = Date.now() - olderThanMs;
    const unnamed = (await this.names(folder)).filter((name) => !known.has(name));
    await someAtOnce(unnamed, async (name) => {
      const { ctimeMs } = await stat(this.#path(folder, name));
      if (Math.floor(ctimeMs) <= before) {
        await rm(this.#path(folder, name), { recursive: true, force: true });
      }
    });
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
