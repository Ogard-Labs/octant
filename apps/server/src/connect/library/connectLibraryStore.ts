// What this computer keeps of one account's artifact library: every file it
// was handed and found genuine, those it wrote itself, the signed lists they
// go by, and its keys, locked. Nothing here decides what counts.
// docs/design/connect-artifact-library.md owns the rules.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  CONNECT_LIBRARY_MAX_TEXT_BYTES,
  decodeConnectLibraryKeyFile,
  type ConnectLibraryStoredKeyFile,
} from "@octant/contracts/connect-library";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import type { LibraryEncloses } from "@octant/domain/connect-library-enclosures";
import type { LibraryFile } from "@octant/domain/connect-library-rows";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import {
  libraryLockedBytes,
  libraryTextDigest,
  type LibrarySignedText,
} from "./connectLibraryFiles";
import type { LibraryVault } from "./connectLibraryVault";

/** What an entry in a locked file is about, so that nobody has to open it again to know. */
export interface LibraryAbout {
  readonly kind: string;
  readonly canvasId: string;
  /** The version it holds, where it holds one. */
  readonly versionId?: string;
  /** What its writer had seen, by row and number. */
  readonly after?: ReadonlyArray<{ readonly instanceId: string; readonly sequence: number }>;
  /** What its computer called itself. */
  readonly name: string;
}

interface Own {
  /** Whether the service has it, as far as this computer was told. */
  readonly sent: boolean;
}

export interface KeptKeyFile extends Own {
  readonly kind: "keys";
  readonly file: LibraryFile;
  readonly stored: ConnectLibraryStoredKeyFile;
  /** Which lock keys it hands on, where this computer wrote it. */
  readonly ring?: ReadonlySet<string>;
}
export interface KeptLockedFile extends Own {
  readonly kind: "locked";
  readonly file: LibraryFile;
  readonly lockKey: string;
  /** Only for a change to an artifact, and the next one only for what it shows. */
  readonly about?: LibraryAbout;
  readonly encloses?: LibraryEncloses;
  /** What asked for it to be written, where this computer wrote it. */
  readonly queueId?: string;
  /** How much room it takes there. */
  readonly size: number;
  /** The digest of its text, where that cannot be worked out from what is kept here. */
  readonly textDigest?: string;
  /** The person deleted here for good what it held. */
  readonly forgotten?: true;
}
/** It is there and does not open. For want of a key, its bytes are kept until that comes. */
export interface KeptShutFile {
  readonly kind: "shut";
  readonly why: "no-key" | "broken";
  readonly lockKey?: string;
}
export type KeptLibraryFile = KeptKeyFile | KeptLockedFile | KeptShutFile;

const SCHEMA = `
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, locked BLOB NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, entries TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS files (
    row TEXT NOT NULL,
    number INTEGER NOT NULL,
    kind TEXT NOT NULL,
    /* What counting takes, as JSON. */
    facts TEXT NOT NULL,
    /* What was signed, compressed. The locked bytes of a file that waits for its key. */
    text BLOB,
    signature TEXT,
    sent INTEGER NOT NULL,
    PRIMARY KEY (row, number)
  ) STRICT;
`;

interface FileFacts {
  readonly file?: Omit<LibraryFile, "holds"> & { readonly holds?: LibraryFile["holds"] };
  readonly code?: ConnectLibraryStoredKeyFile["code"];
  readonly ring?: ReadonlyArray<string>;
  readonly lockKey?: string;
  readonly about?: LibraryAbout;
  readonly encloses?: LibraryEncloses;
  readonly queueId?: string;
  readonly size?: number;
  readonly textDigest?: string;
  readonly why?: KeptShutFile["why"];
}

interface FileRow {
  readonly row: string;
  readonly number: number;
  readonly kind: KeptLibraryFile["kind"];
  readonly facts: string;
  readonly text: Uint8Array | null;
  /** How much of the text there is, compressed. */
  readonly packed: number | null;
  readonly signature: string | null;
  readonly sent: number;
}

const WORTH_SHRINKING_BYTES = 64 * 1024 * 1024;

const unpack = (bytes: Uint8Array | null): string =>
  inflateRawSync(bytes ?? new Uint8Array(), {
    maxOutputLength: CONNECT_LIBRARY_MAX_TEXT_BYTES,
  }).toString("utf8");

/** The version of an artifact that a file holds. */
const versionIn = ({ about }: KeptLockedFile): string | undefined =>
  about?.kind === "artifact-version" ? about.versionId : undefined;
/** The one that it is a list of, by what that shows. */
const versionListed = ({ encloses }: KeptLockedFile): string | undefined =>
  encloses?.kind === "shows" ? encloses.versionId : undefined;

export class LibraryStore {
  readonly #database: SqliteConnection;
  readonly #files = new Map<string, Map<number, KeptLibraryFile>>();
  /** Versions that the person deleted here for good, and that did not come again since. */
  readonly #forgotten = new Set<string>();

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#database = openSqlite(path);
    this.#database.exec(SCHEMA);
    // Only a key file's own text says what counts by it. The others are read when asked for.
    const rows = this.#database.prepare(`
      SELECT row, number, kind, facts, sent, signature, length(text) AS packed,
        CASE kind WHEN 'keys' THEN text END AS text
      FROM files ORDER BY row, number
    `);
    const here = new Set<string>();
    for (const row of rows.all() as ReadonlyArray<FileRow>) {
      const kept = readFile(row);
      this.#rowOf(row.row).set(row.number, kept);
      const versionId = kept.kind === "locked" ? versionIn(kept) : undefined;
      if (kept.kind !== "locked" || versionId === undefined) continue;
      (kept.forgotten === true ? this.#forgotten : here).add(versionId);
    }
    for (const versionId of here) this.#forgotten.delete(versionId);
  }

  close(): void {
    this.#database.close();
  }

  /** All of it or none, also when this computer stops in between. */
  together<A>(body: () => A): A {
    return this.#database.transaction(body)();
  }

  // Small things that go on between runs, each by a name of its own.

  read<A>(name: string): A | undefined {
    const found = this.#database.prepare("SELECT value FROM kept WHERE name = ?").get(name) as
      | { readonly value: string }
      | undefined;
    return found === undefined ? undefined : (JSON.parse(found.value) as A);
  }

  write(name: string, value: unknown): void {
    if (value === undefined) {
      this.#database.prepare("DELETE FROM kept WHERE name = ?").run(name);
      return;
    }
    this.#database
      .prepare("INSERT INTO kept VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value")
      .run(name, JSON.stringify(value));
  }

  // Keys. They are read only with the vault that locked them.

  addSecret(vault: LibraryVault, name: string, secret: Uint8Array): void {
    this.#database
      .prepare("INSERT INTO secrets VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(name, vault.lock(name, secret));
  }

  /** By name without `prefix`. One that does not open was locked by another vault, and is left out. */
  secrets(vault: LibraryVault, prefix: string): ReadonlyMap<string, Buffer> {
    const found = new Map<string, Buffer>();
    const rows = this.#database
      .prepare("SELECT name, locked FROM secrets WHERE substr(name, 1, ?) = ?")
      .all(prefix.length, prefix) as ReadonlyArray<{
      readonly name: string;
      readonly locked: Uint8Array;
    }>;
    for (const { locked, name } of rows) {
      try {
        found.set(name.slice(prefix.length), vault.open(name, locked));
      } catch {
        continue;
      }
    }
    return found;
  }

  forgetSecrets(): void {
    this.#database.prepare("DELETE FROM secrets").run();
  }

  // Signed lists, each as far as this computer ever had it.

  lists(): ReadonlyMap<string, ReadonlyArray<ConnectCircleEntry>> {
    const rows = this.#database.prepare("SELECT id, entries FROM lists").all() as ReadonlyArray<{
      readonly id: string;
      readonly entries: string;
    }>;
    return new Map(rows.map(({ entries, id }) => [id, JSON.parse(entries)]));
  }

  putList(id: string, entries: ReadonlyArray<ConnectCircleEntry>): void {
    this.#database
      .prepare(
        "INSERT INTO lists VALUES (?, ?) ON CONFLICT DO UPDATE SET entries = excluded.entries",
      )
      .run(id, JSON.stringify(entries));
  }

  // Files.

  get rows(): ReadonlyMap<string, ReadonlyMap<number, KeptLibraryFile>> {
    return this.#files;
  }

  file(row: string, number: number): KeptLibraryFile | undefined {
    return this.#files.get(row)?.get(number);
  }

  /** The number of the last file that is held of a row, of any kind. */
  last(row: string): number {
    let last = 0;
    // A row may hold more files than a call takes arguments.
    for (const number of this.#files.get(row)?.keys() ?? []) last = Math.max(last, number);
    return last;
  }

  #rowOf(row: string): Map<number, KeptLibraryFile> {
    const files = this.#files.get(row) ?? new Map<number, KeptLibraryFile>();
    this.#files.set(row, files);
    return files;
  }

  /**
   * In the place of whatever was there. A locked file comes with what was
   * signed, or as it is. The bytes of a piece are not kept here, and neither is
   * what a version shows that the person deleted here for good before that came,
   * unless it `isWanted` all the same.
   */
  put(
    row: string,
    number: number,
    kept: KeptLibraryFile,
    of: {
      readonly signed?: LibrarySignedText;
      readonly locked?: Uint8Array;
      readonly isWanted?: true;
    } = {},
  ): void {
    const { facts, text } = factsOf(kept, of.signed);
    const bytes = text === undefined ? of.locked : deflateRawSync(text.text);
    this.#database
      .prepare(`
        INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
          kind = excluded.kind, facts = excluded.facts, text = excluded.text,
          signature = excluded.signature, sent = excluded.sent
      `)
      .run(
        row,
        number,
        kept.kind,
        JSON.stringify(facts),
        bytes ?? null,
        text?.signature ?? null,
        kept.kind === "shut" || kept.sent ? 1 : 0,
      );
    this.#rowOf(row).set(number, kept);
    if (kept.kind !== "locked") return;
    this.#forgotten.delete(versionIn(kept) ?? "");
    const isOfForgotten = this.#forgotten.has(versionListed(kept) ?? "");
    if (isOfForgotten && of.isWanted !== true) this.#forgetText(row, number);
  }

  /** The service has it now, or does not after all. */
  setSent(row: string, number: number, sent: boolean): void {
    const kept = this.file(row, number);
    if (kept === undefined || kept.kind === "shut" || kept.sent === sent) return;
    this.#database
      .prepare("UPDATE files SET sent = ? WHERE row = ? AND number = ?")
      .run(sent ? 1 : 0, row, number);
    this.#rowOf(row).set(number, { ...kept, sent });
  }

  forget(row: string, number: number): void {
    this.#database.prepare("DELETE FROM files WHERE row = ? AND number = ?").run(row, number);
    this.#files.get(row)?.delete(number);
  }

  #textOf(row: string, number: number): Partial<Pick<FileRow, "signature" | "text">> {
    const found = this.#database
      .prepare("SELECT text, signature FROM files WHERE row = ? AND number = ?")
      .get(row, number);
    return found ?? {};
  }

  /** The text that was signed. What follows that of a piece is not here. */
  signed(row: string, number: number): LibrarySignedText | undefined {
    const { signature, text } = this.#textOf(row, number);
    if (text === undefined || text === null || typeof signature !== "string") return undefined;
    return { text: unpack(text), signature };
  }

  /** A file as the service handed it out, while it waits for its key. */
  locked(row: string, number: number): Uint8Array | undefined {
    if (this.file(row, number)?.kind !== "shut") return undefined;
    return this.#textOf(row, number).text ?? undefined;
  }

  /**
   * The person deleted these artifacts here for good, so what the files say of
   * them goes. That those were there stays, and so do the other computers' own
   * copies. A change that `cameSince` stays too, with what that version shows.
   * `goes` is told of each change that does not, before anything is forgotten.
   */
  forgetArtifacts(
    canvasIds: ReadonlySet<string>,
    {
      cameSince,
      goes,
    }: {
      readonly cameSince: (kept: KeptLockedFile, row: string, number: number) => boolean;
      readonly goes: (kept: KeptLockedFile, row: string, number: number) => void;
    },
  ): void {
    const files = [...this.#files].flatMap(([row, all]) =>
      [...all].flatMap(([number, kept]) => {
        if (kept.kind !== "locked") return [];
        const { canvasId } = kept.about ?? kept.encloses ?? {};
        if (canvasId === undefined || !canvasIds.has(canvasId)) return [];
        const stays = kept.about !== undefined && cameSince(kept, row, number);
        return [{ kept, number, row, stays }];
      }),
    );
    const staying = new Set(files.map(({ kept, stays }) => (stays ? versionIn(kept) : undefined)));
    const going = files.filter(({ kept, stays }) => {
      const versionId = versionIn(kept) ?? versionListed(kept);
      return !stays && (versionId === undefined || !staying.has(versionId));
    });
    for (const { kept, number, row } of going) {
      if (kept.about !== undefined) goes(kept, row, number);
    }
    this.together(() => {
      for (const { number, row } of going) this.#forgetText(row, number);
    });
  }

  /** That it was there stays, and which version it was of, and its digests and sizes. */
  #forgetText(row: string, number: number): void {
    const kept = this.file(row, number);
    if (kept?.kind !== "locked" || kept.forgotten === true) return;
    const textDigest = kept.textDigest ?? this.#digestOf(row, number);
    const { encloses } = kept;
    const forgotten: KeptLockedFile = {
      ...kept,
      // What it names are files of the person's Projects.
      ...(encloses?.kind === "shows" ? { encloses: { ...encloses, things: [] } } : {}),
      forgotten: true,
      ...(textDigest === undefined ? {} : { textDigest }),
    };
    this.#database
      .prepare("UPDATE files SET text = NULL, facts = ? WHERE row = ? AND number = ?")
      .run(JSON.stringify(lockedFactsOf(forgotten)), row, number);
    this.#rowOf(row).set(number, forgotten);
    const versionId = versionIn(kept);
    if (versionId !== undefined) this.#forgotten.add(versionId);
  }

  /**
   * Gives back to the disk what files took up here while they waited for their
   * key, once there is so much of it that this is worth writing the rest anew.
   */
  shrink(): void {
    const count = (name: string) => Number(this.#database.pragma(name, { simple: true }));
    const free = count("freelist_count");
    const isMuch = free * count("page_size") >= WORTH_SHRINKING_BYTES;
    if (isMuch && free * 2 >= count("page_count")) this.#database.exec("VACUUM");
  }

  /** The digest of a locked file's text, which a note about it gives. */
  textDigest(row: string, number: number): string | undefined {
    const kept = this.file(row, number);
    if (kept?.kind !== "locked") return undefined;
    return kept.textDigest ?? this.#digestOf(row, number);
  }

  #digestOf(row: string, number: number): string | undefined {
    const signed = this.signed(row, number);
    return signed === undefined ? undefined : libraryTextDigest(signed.text);
  }
}

const lockedFactsOf = ({
  about,
  encloses,
  file,
  lockKey,
  queueId,
  size,
  textDigest,
}: KeptLockedFile): FileFacts => ({
  file,
  lockKey,
  size,
  ...(about === undefined ? {} : { about }),
  ...(encloses === undefined ? {} : { encloses }),
  ...(queueId === undefined ? {} : { queueId }),
  ...(textDigest === undefined ? {} : { textDigest }),
});

function factsOf(
  kept: KeptLibraryFile,
  signed: LibrarySignedText | undefined,
): {
  readonly facts: FileFacts;
  readonly text: Pick<LibrarySignedText, "signature" | "text"> | undefined;
} {
  if (kept.kind === "shut") {
    const { lockKey, why } = kept;
    return { facts: lockKey === undefined ? { why } : { why, lockKey }, text: undefined };
  }
  if (kept.kind === "locked") {
    if (signed === undefined) throw new Error("A locked library file is kept with its text.");
    return { facts: lockedFactsOf(kept), text: signed };
  }
  const { file, ring, stored } = kept;
  const { holds: _, ...placed } = file;
  return {
    facts: {
      file: placed,
      ...(stored.code === undefined ? {} : { code: stored.code }),
      ...(ring === undefined ? {} : { ring: [...ring] }),
    },
    text: stored,
  };
}

function readFile({ facts, kind, packed, sent, signature, text }: FileRow): KeptLibraryFile {
  const read = JSON.parse(facts) as FileFacts;
  const { about, code, encloses, file, lockKey, queueId, ring, size, textDigest, why } = read;
  if (kind === "shut" || file === undefined) {
    return { kind: "shut", why: why ?? "broken", ...(lockKey === undefined ? {} : { lockKey }) };
  }
  const isSent = sent === 1;
  if (kind === "keys") {
    const stored = {
      text: unpack(text),
      signature: signature ?? "",
      ...(code === undefined ? {} : { code }),
    };
    const keys = decodeConnectLibraryKeyFile(stored.text);
    return {
      kind,
      file: { ...file, holds: { kind: "keys", keys, code: code?.signs } },
      stored,
      sent: isSent,
      ...(ring === undefined ? {} : { ring: new Set(ring) }),
    };
  }
  const { holds } = file;
  if (holds === undefined) return { kind: "shut", why: "broken" };
  return {
    kind,
    file: { ...file, holds },
    lockKey: lockKey ?? "",
    sent: isSent,
    // One that was kept before its size was takes as much as it did when it was locked.
    size: size ?? libraryLockedBytes(packed ?? 0),
    ...(about === undefined ? {} : { about }),
    ...(encloses === undefined ? {} : { encloses }),
    ...(queueId === undefined ? {} : { queueId }),
    ...(textDigest === undefined ? {} : { textDigest }),
    ...(packed === null ? { forgotten: true as const } : {}),
  };
}
