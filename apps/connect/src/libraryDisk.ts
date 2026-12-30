import { join } from "node:path";
import { type LockedFile, LockedFiles } from "./lockedFiles.ts";

export interface LibraryRowFolder {
  readonly accountId: string;
  readonly row: string;
}

const folderOf = ({ accountId, row }: LibraryRowFolder): string => join(accountId, row);

/** The bytes of every library file, in a folder for each row of an account. */
export class LibraryDisk {
  readonly #files: LockedFiles;

  constructor(dataDir: string) {
    this.#files = new LockedFiles(join(dataDir, "library"));
  }

  write(at: LibraryRowFolder, number: number, bytes: Uint8Array): Promise<string> {
    return this.#files.write(folderOf(at), bytes, `${String(number)}-`);
  }

  has(at: LibraryRowFolder, file: LockedFile): Promise<boolean> {
    return this.#files.has(folderOf(at), file);
  }

  pieces(at: LibraryRowFolder, file: LockedFile, size: number): AsyncGenerator<Uint8Array> {
    return this.#files.pieces(folderOf(at), file, size);
  }

  remove(at: LibraryRowFolder, names: ReadonlyArray<string>): Promise<void> {
    return this.#files.remove(folderOf(at), names);
  }

  removeRow(at: LibraryRowFolder): Promise<void> {
    return this.#files.removeFolder(folderOf(at));
  }

  /** At once, since whoever asks for an account to go is told that it is gone. */
  removeAccount(accountId: string): void {
    this.#files.removeFolderNow(accountId);
  }

  free(): number {
    return this.#files.free();
  }

  accountsThere(): Promise<ReadonlyArray<string>> {
    return this.#files.names();
  }

  lost<A extends LockedFile>(
    at: LibraryRowFolder,
    files: ReadonlyArray<A>,
  ): Promise<ReadonlyArray<A>> {
    return this.#files.lost(folderOf(at), files);
  }

  /** What is there of an account that none of its rows names any more. */
  async removeUnnamed(
    accountId: string,
    olderThanMs: number,
    rows: ReadonlyArray<string>,
    namesOf: (row: string) => ReadonlySet<string>,
  ): Promise<void> {
    const none: ReadonlySet<string> = new Set();
    for (const row of await this.#files.names(accountId)) {
      const known = rows.includes(row) ? namesOf(row) : none;
      await this.#files.removeUnnamed(folderOf({ accountId, row }), olderThanMs, known);
    }
  }
}
