import { randomUUID } from "node:crypto";
import { existsSync, rmSync, statfsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const FOLDER = "library";
const PART = ".part";
const AT_ONCE = 32;

export interface LibraryPlace {
  readonly accountId: string;
  readonly row: string;
  readonly number: number;
}

/**
 * The bytes of every library file, one file each and never written to again,
 * so a backup copies each once. What is known of them is in the database, and
 * a file that it does not name is nothing.
 */
export class LibraryDisk {
  readonly #root: string;

  constructor(dataDir: string) {
    this.#root = join(dataDir, FOLDER);
  }

  #folder({ accountId, row }: Omit<LibraryPlace, "number">): string {
    return join(this.#root, accountId, row);
  }

  #path(place: LibraryPlace): string {
    return join(this.#folder(place), String(place.number));
  }

  /** Whole on the disk when this is done, or not there at all. */
  async write(place: LibraryPlace, bytes: Uint8Array): Promise<void> {
    const folder = this.#folder(place);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const part = join(folder, `${randomUUID()}${PART}`);
    try {
      const file = await open(part, "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(part, this.#path(place));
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
  }

  /** Whether it is there with all its bytes. */
  async has(place: LibraryPlace, bytes: number): Promise<boolean> {
    try {
      return (await stat(this.#path(place))).size === bytes;
    } catch {
      return false;
    }
  }

  /** Reads it a piece at a time, so a slow reader holds only one piece in memory. Throws when it is not whole. */
  async *pieces(place: LibraryPlace, bytes: number, size: number): AsyncGenerator<Uint8Array> {
    const file = await open(this.#path(place), "r");
    try {
      if ((await file.stat()).size !== bytes) throw new Error("A library file is not whole.");
      for (let left = bytes; left > 0;) {
        const piece = new Uint8Array(Math.min(size, left));
        const { bytesRead } = await file.read(piece, 0, piece.byteLength, null);
        if (bytesRead === 0) throw new Error("A library file is not whole.");
        left -= bytesRead;
        yield piece.subarray(0, bytesRead);
      }
    } finally {
      await file.close();
    }
  }

  async remove(place: LibraryPlace): Promise<void> {
    await rm(this.#path(place), { force: true });
  }

  async removeRow(row: Omit<LibraryPlace, "number">): Promise<void> {
    await rm(this.#folder(row), { recursive: true, force: true });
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

  /**
   * Removes what is there of an account and `rows` does not name: what a
   * deletion or a stop halfway left. Answers what it names that is not there
   * with all its bytes.
   */
  async compare(
    accountId: string,
    rows: ReadonlyMap<string, ReadonlyMap<number, number>>,
  ): Promise<ReadonlyMap<string, ReadonlyArray<number>>> {
    const folder = join(this.#root, accountId);
    for (const row of await namesIn(folder)) {
      if (!rows.has(row)) await rm(join(folder, row), { recursive: true, force: true });
    }
    const lost = new Map<string, ReadonlyArray<number>>();
    for (const [row, files] of rows) {
      for (const name of await namesIn(join(folder, row))) {
        const isNamed = /^[1-9]\d{0,15}$/.test(name) && files.has(Number(name));
        if (!isNamed) await rm(join(folder, row, name), { recursive: true, force: true });
      }
      const missing: number[] = [];
      const all = [...files];
      for (let at = 0; at < all.length; at += AT_ONCE) {
        const some = all.slice(at, at + AT_ONCE).map(async ([number, bytes]) => {
          if (!(await this.has({ accountId, row, number }, bytes))) missing.push(number);
        });
        await Promise.all(some);
      }
      if (missing.length > 0) lost.set(row, missing);
    }
    if (rows.size === 0) await rm(folder, { recursive: true, force: true });
    return lost;
  }
}

async function namesIn(folder: string): Promise<ReadonlyArray<string>> {
  try {
    return await readdir(folder);
  } catch {
    return [];
  }
}
