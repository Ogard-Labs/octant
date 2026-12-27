/**
 * Files that wait on the phone with their message, each sealed under a key of
 * its own. That key lies only in the outbox's list, itself sealed, so a copy of
 * the app's files opens none of them, and taking a message off the list is
 * enough to make its files unreadable.
 *
 * A file is sealed and opened a piece at a time. Each piece is bound to its
 * file, its place in it and whether it ends it, so pieces cannot be swapped,
 * repeated or left out.
 */

/** Where a file that is to wait comes from: the picker's copy, or a pasted picture. */
export type FileToKeep =
  | { readonly uri: string; readonly bytes?: never }
  | { readonly bytes: Uint8Array; readonly uri?: never };

export interface FileReader {
  readonly size: number;
  /** The next bytes, at most this many; none at the end. */
  readonly read: (length: number) => Promise<Uint8Array>;
  readonly close: () => void;
}

export interface FileWriter {
  readonly write: (bytes: Uint8Array) => Promise<void>;
  readonly close: () => void;
}

/** The folder the sealed files lie in, and the pickers' copies beside it. */
export interface FileShelf {
  readonly source: (uri: string) => FileReader | undefined;
  readonly open: (name: string) => FileReader | undefined;
  readonly create: (name: string) => FileWriter;
  readonly remove: (name: string) => void;
  readonly names: () => ReadonlyArray<string>;
  /** What the phone has left, or undefined where it does not say. */
  readonly room: () => number | undefined;
  /** An opened copy for the composer to show or send again. */
  readonly copyOut: (displayName: string) => { readonly uri: string; readonly file: FileWriter };
  /** Deletes an opened copy, and nothing outside the app's own cache. */
  readonly discardCopy: (uri: string) => void;
  /** Deletes the opened copies an app that was stopped left behind. */
  readonly discardOldCopies: () => void;
}

export type KeepFileResult =
  | { readonly status: "kept"; readonly key: string; readonly byteLength: number }
  | { readonly status: "empty" | "too-large" | "unreadable" | "no-room" };

const PIECE_BYTES = 1024 * 1024;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Left free beside the files, for the phone itself and for the lists it keeps. */
const SPARE_BYTES = 64 * 1024 * 1024;
const SUFFIX = ".sealed";

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

class NoRoom extends Error {}

function readerOf(bytes: Uint8Array): FileReader {
  let at = 0;
  return {
    size: bytes.byteLength,
    read: async (length) => {
      const piece = bytes.subarray(at, at + length);
      at += piece.byteLength;
      return piece;
    },
    close: () => undefined,
  };
}

export class SealedFiles {
  readonly #shelf: FileShelf;
  readonly #crypto: Pick<Crypto, "getRandomValues" | "subtle">;

  constructor(ports: {
    readonly shelf: FileShelf;
    readonly crypto: Pick<Crypto, "getRandomValues" | "subtle">;
  }) {
    this.#shelf = ports.shelf;
    this.#crypto = ports.crypto;
  }

  /** How large a file is, or undefined when it cannot be read. */
  size(from: FileToKeep): number | undefined {
    if (from.uri === undefined) return from.bytes.byteLength;
    try {
      const source = this.#shelf.source(from.uri);
      source?.close();
      return source?.size;
    } catch {
      return undefined;
    }
  }

  hasRoom(bytes: number): boolean {
    const room = this.#shelf.room();
    return room === undefined || room >= bytes + SPARE_BYTES;
  }

  /** Seals a file under a new key, or leaves nothing behind and says why not. */
  async keep(id: string, from: FileToKeep, maxBytes: number): Promise<KeepFileResult> {
    let source: FileReader | undefined;
    try {
      source = from.uri === undefined ? readerOf(from.bytes) : this.#shelf.source(from.uri);
    } catch {
      source = undefined;
    }
    if (source === undefined) return { status: "unreadable" };
    let writer: FileWriter | undefined;
    try {
      const { size } = source;
      if (size === 0) return { status: "empty" };
      if (size > maxBytes) return { status: "too-large" };
      if (!this.hasRoom(size)) return { status: "no-room" };
      const raw = this.#crypto.getRandomValues(new Uint8Array(32));
      const key = await this.#key(raw);
      writer = this.#made(id);
      let sealed = 0;
      for (let index = 0; sealed < size; index += 1) {
        const piece = await readExactly(source, Math.min(PIECE_BYTES, size - sealed));
        if (piece === undefined) {
          this.#discard(id, writer);
          return { status: "unreadable" };
        }
        sealed += piece.byteLength;
        const iv = this.#crypto.getRandomValues(new Uint8Array(IV_BYTES));
        const text = await this.#crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: place(id, index, sealed === size) },
          key,
          piece,
        );
        await written(writer, iv);
        await written(writer, new Uint8Array(text));
      }
      writer.close();
      return { status: "kept", key: toBase64(raw), byteLength: size };
    } catch (cause) {
      this.#discard(id, writer);
      return { status: cause instanceof NoRoom ? "no-room" : "unreadable" };
    } finally {
      source.close();
    }
  }

  /** The file whole, for the one upload that needs it; undefined when it is lost or changed. */
  async open(file: {
    readonly id: string;
    readonly key: string;
    readonly byteLength: number;
  }): Promise<Uint8Array | undefined> {
    const whole = new Uint8Array(file.byteLength);
    let at = 0;
    const opened = await this.#eachPiece(file, async (piece) => {
      whole.set(piece, at);
      at += piece.byteLength;
    });
    return opened ? whole : undefined;
  }

  /** An opened copy in the app's cache, as a picker would leave it; the caller deletes it. */
  async copyOut(file: {
    readonly id: string;
    readonly key: string;
    readonly byteLength: number;
    readonly displayName: string;
  }): Promise<string | undefined> {
    let copy: ReturnType<FileShelf["copyOut"]>;
    try {
      copy = this.#shelf.copyOut(file.displayName);
    } catch {
      return undefined;
    }
    const opened = await this.#eachPiece(file, (piece) => copy.file.write(piece));
    copy.file.close();
    if (opened) return copy.uri;
    this.discardCopy(copy.uri);
    return undefined;
  }

  discardCopy(uri: string): void {
    try {
      this.#shelf.discardCopy(uri);
    } catch {
      // The system clears the cache in its own time.
    }
  }

  remove(id: string): void {
    try {
      this.#shelf.remove(`${id}${SUFFIX}`);
    } catch {
      // Without its key it is unreadable, and the next sweep tries again.
    }
  }

  /** Lets go of every file no waiting message names, as a crash can leave behind. */
  sweep(named: ReadonlySet<string>): void {
    try {
      for (const name of this.#shelf.names())
        if (!name.endsWith(SUFFIX) || !named.has(name.slice(0, -SUFFIX.length)))
          this.#shelf.remove(name);
      this.#shelf.discardOldCopies();
    } catch {
      // Swept at the next launch.
    }
  }

  async #eachPiece(
    file: { readonly id: string; readonly key: string; readonly byteLength: number },
    take: (piece: Uint8Array) => Promise<void>,
  ): Promise<boolean> {
    let reader: FileReader | undefined;
    try {
      reader = this.#shelf.open(`${file.id}${SUFFIX}`);
      if (reader === undefined) return false;
      const key = await this.#key(fromBase64(file.key));
      let opened = 0;
      for (let index = 0; opened < file.byteLength; index += 1) {
        const length = Math.min(PIECE_BYTES, file.byteLength - opened);
        const sealed = await readExactly(reader, IV_BYTES + length + TAG_BYTES);
        if (sealed === undefined) return false;
        opened += length;
        const piece = await this.#crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: sealed.slice(0, IV_BYTES),
            additionalData: place(file.id, index, opened === file.byteLength),
          },
          key,
          sealed.slice(IV_BYTES),
        );
        await take(new Uint8Array(piece));
      }
      return true;
    } catch {
      return false;
    } finally {
      reader?.close();
    }
  }

  #key(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
    return this.#crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  #made(id: string): FileWriter {
    try {
      return this.#shelf.create(`${id}${SUFFIX}`);
    } catch {
      throw new NoRoom();
    }
  }

  #discard(id: string, writer: FileWriter | undefined): void {
    try {
      writer?.close();
    } catch {
      // Closed already.
    }
    this.remove(id);
  }
}

/** A write that fails is a phone without room for it. */
async function written(writer: FileWriter, bytes: Uint8Array): Promise<void> {
  try {
    await writer.write(bytes);
  } catch {
    throw new NoRoom();
  }
}

async function readExactly(
  reader: FileReader,
  length: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const whole = new Uint8Array(length);
  let at = 0;
  while (at < length) {
    const piece = await reader.read(length - at);
    if (piece.byteLength === 0) return undefined;
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}

function place(id: string, index: number, ends: boolean): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`octant.waiting-file.v1:${id}:${index}:${ends ? "end" : "more"}`);
}
