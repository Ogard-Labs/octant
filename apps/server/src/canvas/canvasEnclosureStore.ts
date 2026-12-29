// The pictures, videos and fonts that artifacts show, where the artifacts are
// kept together with a person's other computers on Octant Connect: those of
// each version made here, as they were then, and those that came from the
// other computers. They lie apart from the library that they went through, so
// they stay when that is turned off or deleted, and go when their artifact is
// deleted here for good.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeSync,
} from "node:fs";
import { copyFile, link, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { connectLibraryPieceLength } from "@octant/contracts/connect-library";
import {
  libraryNameMayChange,
  libraryPieceStarts,
  type LibraryFileId,
  type LibraryPiece,
  type LibraryThing,
} from "@octant/domain/connect-library-enclosures";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";

/** Which bytes something is, by their digest. */
export type CanvasEnclosedBytes = Omit<LibraryThing, "name">;

/**
 * Who says what a version shows. For one that was made here that is this
 * computer, and for any other the one that this computer has the version from.
 */
export const CANVAS_SHOWN_BY = { here: 0, sender: 1, another: 2 } as const;
type ShownBy = (typeof CANVAS_SHOWN_BY)[keyof typeof CANVAS_SHOWN_BY];

export interface CanvasEnclosedVersion {
  readonly canvasId: string;
  readonly versionId: string;
  readonly madeAt: number;
}
/** One from another computer, and which one that is where that is known. */
export interface CanvasCameVersion extends CanvasEnclosedVersion {
  readonly maker?: string | undefined;
}

export type CanvasEnclosureFound =
  | (CanvasEnclosedBytes & {
      readonly status: "here";
      /** Whether that version itself was said to show it, and not another of the artifact. */
      readonly isOfVersion: boolean;
    })
  /** Which bytes it is was said and they are not here, or it may be said any moment. */
  | { readonly status: "comes"; readonly said?: CanvasEnclosedBytes };

/** Whether something is kept, or this computer has no room for it, or it is not to be had. */
export type CanvasEnclosureKept = "kept" | "no-room" | "failed";

/** What a version shows that is here whole. */
export interface CanvasEnclosureOffer extends CanvasEnclosedVersion {
  readonly things: ReadonlyArray<LibraryThing>;
  /** Then these are what this computer says of it, and never what only another one does. */
  readonly isMadeHere: boolean;
}

export interface CanvasEnclosureStoreOptions {
  readonly folder: string;
  readonly now?: () => number;
  /** Only tests say otherwise than the disk. */
  readonly freeBytes?: () => number;
}

/** A computer with less than this to spare takes no more of them in. */
const KEPT_FREE_BYTES = 1024 * 1024 * 1024;
/** For so long after a version came, what it shows may still be on its way. */
const EXPECTED_FOR_MS = 10 * 60_000;
/** What came for an artifact that never did itself goes after this long. */
const UNKNOWN_FOR_MS = 24 * 60 * 60_000;

const INDEX = "index.sqlite";
/** Both become the names of files. */
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS artifacts (
    canvas TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    /* The person deleted it here for good, or it never came. */
    gone INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS versions (
    canvas TEXT NOT NULL,
    version TEXT NOT NULL,
    made INTEGER NOT NULL,
    since INTEGER NOT NULL,
    collected INTEGER NOT NULL,
    /* Made on this computer. */
    here INTEGER NOT NULL,
    /* The computer that it is from, where that is another and is known. */
    maker TEXT,
    PRIMARY KEY (canvas, version)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shown (
    canvas TEXT NOT NULL,
    version TEXT NOT NULL,
    name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    said INTEGER NOT NULL,
    PRIMARY KEY (canvas, version, name)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS whole (
    canvas TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    PRIMARY KEY (canvas, sha256)
  ) STRICT;
  /* What came of something in one computer's row. */
  CREATE TABLE IF NOT EXISTS parts (
    canvas TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    row TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    wrong INTEGER NOT NULL,
    PRIMARY KEY (canvas, sha256, row)
  ) STRICT;
  /*
   * The files that had it, by their digests, and where the piece in each
   * begins. Of what is here whole, those that were found to have the same.
   * They go with the part that they are of, also where that begins anew.
   */
  CREATE TABLE IF NOT EXISTS pieces (
    canvas TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    row TEXT NOT NULL,
    file TEXT NOT NULL,
    start INTEGER NOT NULL,
    PRIMARY KEY (canvas, sha256, row, file),
    FOREIGN KEY (canvas, sha256, row) REFERENCES parts ON DELETE CASCADE
  ) STRICT;
`;
const TABLES = ["artifacts", "versions", "shown", "whole", "parts", "pieces"] as const;

interface Version {
  readonly madeAt: number;
  /** Since when it may be told what this shows. */
  readonly since: number;
  /** Everything it shows was looked for here. */
  isCollected: boolean;
  isMadeHere: boolean;
  maker: string | undefined;
  readonly shown: Map<string, CanvasEnclosedBytes & { readonly by: ShownBy }>;
}
interface Part {
  readonly bytes: number;
  /** What came is something else than its digest says. */
  readonly isWrong: boolean;
  /** Those that had a piece of it, by their digests. */
  readonly files: Set<string>;
  /** Where those pieces begin. Several files may have the same one. */
  readonly starts: Set<number>;
}
interface Artifact {
  readonly at: number;
  readonly versions: Map<string, Version>;
  readonly whole: Map<string, number>;
  /** By digest and row. */
  readonly parts: Map<string, Part>;
  /** The revision with which the computer that a version is from last said more of it, or this one. */
  heardAt: number;
  /** The one with which the disk last lost something of it, or with which it began here. */
  lostAt: number;
}

const digestOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const partOf = (sha256: string, row: string): string => `${sha256}.${row}`;

/** Whether it is the file that is wrong, and not only what the disk does just now. */
function isDamaged(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  return code.startsWith("SQLITE_CORRUPT") || code === "SQLITE_NOTADB";
}

/** Some of a file, or nothing where it does not go that far. */
function readRange(path: string, from: number, length: number): Buffer | undefined {
  let file: number;
  try {
    file = openSync(path, "r");
  } catch {
    return undefined;
  }
  try {
    const bytes = Buffer.alloc(length);
    for (let read = 0; read < length;) {
      const more = readSync(file, bytes, read, length - read, from + read);
      if (more === 0) return undefined;
      read += more;
    }
    return bytes;
  } catch {
    return undefined;
  } finally {
    closeSync(file);
  }
}

/** On the disk before anything says that it is. */
function writeAt(path: string, from: number, bytes: Uint8Array): void {
  // Created when it is not there, and what others wrote to it stays.
  const file = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o600);
  try {
    for (let written = 0; written < bytes.byteLength;) {
      written += writeSync(file, bytes, written, bytes.byteLength - written, from + written);
    }
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** Another one as soon as anything was written to the file, or it is another file. */
function stampOf(path: string): string | undefined {
  try {
    const { ctimeNs, ino, mtimeNs, size } = statSync(path, { bigint: true });
    return [ino, size, mtimeNs, ctimeNs].join("/");
  } catch {
    return undefined;
  }
}

async function digestOfFile(path: string): Promise<string | undefined> {
  const hash = createHash("sha256");
  try {
    for await (const bytes of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
      hash.update(bytes as Uint8Array);
    }
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}

export class CanvasEnclosureStore {
  readonly #folder: string;
  readonly #now: () => number;
  readonly #freeBytes: () => number;
  readonly #database: SqliteConnection;
  readonly #artifacts = new Map<string, Artifact>();
  readonly #gone = new Set<string>();
  readonly #arrived = new Set<(canvasId: string) => void>();
  /** Files that were looked over since this started, as they were then. */
  readonly #checked = new Map<string, string>();
  /** Large files are looked over one after another, apart from everything else. */
  #finishing: Promise<void> = Promise.resolve();
  #keeping: Promise<unknown> = Promise.resolve();
  #revision = 0;
  #offers: Offered | undefined;
  #isClosed = false;

  constructor(options: CanvasEnclosureStoreOptions) {
    this.#folder = options.folder;
    this.#now = options.now ?? Date.now;
    this.#freeBytes =
      options.freeBytes ??
      (() => {
        const { bavail, bsize } = statfsSync(this.#folder);
        return bavail * bsize;
      });
    this.#database = this.#openIndex();
    // Octant may have stopped in the middle of writing one.
    for (const canvasId of this.#artifacts.keys()) {
      for (const name of namesIn(this.#folderOf(canvasId))) {
        if (name.endsWith(".new")) this.#remove(join(canvasId, name));
      }
    }
    // Something may have been whole when this computer stopped, and not looked over yet.
    for (const [canvasId, { parts, whole }] of this.#artifacts) {
      for (const [name, part] of parts) {
        const [sha256 = "", row = ""] = name.split(".");
        if (isAll(part) && !whole.has(sha256)) this.#finishSoon({ canvasId, sha256, row });
      }
    }
  }

  /**
   * One that is damaged is put aside, and what it said comes again with the
   * library. Where the disk is only full or away just now, the one that is
   * there stays as it is, and this time goes on in memory.
   */
  #openIndex(): SqliteConnection {
    const path = join(this.#folder, INDEX);
    try {
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      return this.#openAt(path);
    } catch (error) {
      if (!isDamaged(error)) return this.#openAt(":memory:");
      try {
        rmSync(`${path}.broken`, { force: true });
        renameSync(path, `${path}.broken`);
        for (const beside of ["-wal", "-shm"]) rmSync(path + beside, { force: true });
        return this.#openAt(path);
      } catch {
        return this.#openAt(":memory:");
      }
    }
  }

  #openAt(path: string): SqliteConnection {
    this.#artifacts.clear();
    this.#gone.clear();
    const database = openSqlite(path);
    try {
      database.exec(SCHEMA);
      this.#read(database);
      return database;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  #read(database: SqliteConnection): void {
    const all = <A>(table: (typeof TABLES)[number]) =>
      database.prepare(`SELECT * FROM ${table}`).all() as ReadonlyArray<
        A & { readonly canvas: string }
      >;
    for (const { at, canvas, gone } of all<{ at: number; gone: number }>("artifacts")) {
      if (gone === 1) this.#gone.add(canvas);
      else this.#artifacts.set(canvas, emptyArtifact(at));
    }
    const of = ({ canvas }: { readonly canvas: string }) => this.#artifacts.get(canvas);
    for (const each of all<{
      version: string;
      made: number;
      since: number;
      collected: number;
      here: number;
      maker: string | null;
    }>("versions")) {
      of(each)?.versions.set(each.version, {
        madeAt: each.made,
        since: each.since,
        isCollected: each.collected === 1,
        isMadeHere: each.here === 1,
        maker: each.maker ?? undefined,
        shown: new Map(),
      });
    }
    for (const each of all<LibraryThing & { version: string; said: ShownBy }>("shown")) {
      const { bytes, name, said, sha256, version } = each;
      of(each)?.versions.get(version)?.shown.set(name, { sha256, bytes, by: said });
    }
    for (const each of all<CanvasEnclosedBytes>("whole")) {
      of(each)?.whole.set(each.sha256, each.bytes);
    }
    for (const each of all<CanvasEnclosedBytes & Row & { wrong: number }>("parts")) {
      const { bytes, row, sha256, wrong } = each;
      of(each)?.parts.set(partOf(sha256, row), emptyPart(bytes, wrong === 1));
    }
    for (const each of all<Row & { sha256: string; file: string; start: number }>("pieces")) {
      const part = of(each)?.parts.get(partOf(each.sha256, each.row));
      part?.files.add(each.file);
      part?.starts.add(each.start);
    }
  }

  close(): void {
    this.#isClosed = true;
    this.#database.close();
  }

  /** Once every large file was looked over. */
  async whenIdle(): Promise<void> {
    for (let last; last !== this.#finishing;) {
      last = this.#finishing;
      await last;
    }
  }

  /** Changes with whatever is said to be shown, and with what is here of it. */
  get revision(): number {
    return this.#revision;
  }

  /** Told of an artifact each time something came that it shows. */
  onArrived(told: (canvasId: string) => void): void {
    this.#arrived.add(told);
  }

  // Files.

  #folderOf = (canvasId: string): string => join(this.#folder, canvasId);
  #wholeAt = (canvasId: string, sha256: string): string => join(this.#folderOf(canvasId), sha256);
  #partAt = ({ canvasId, row, sha256 }: Omit<LibraryPiece, "bytes" | "from"> & Row): string =>
    join(this.#folderOf(canvasId), `${partOf(sha256, row)}.part`);

  /** One that is deleted here comes back only with a version of it. */
  #artifactOf(canvasId: string): Artifact | undefined {
    const had = this.#artifacts.get(canvasId);
    if (had !== undefined) return had;
    if (this.#gone.has(canvasId) || !ID.test(canvasId)) return undefined;
    const at = this.#now();
    this.#database.prepare("INSERT OR REPLACE INTO artifacts VALUES (?, ?, 0)").run(canvasId, at);
    const made = emptyArtifact(at, this.#revision);
    this.#artifacts.set(canvasId, made);
    return made;
  }

  #hasRoomFor(bytes: number): boolean {
    try {
      return this.#freeBytes() - bytes >= KEPT_FREE_BYTES;
    } catch {
      return false;
    }
  }

  /** `from` is the row that it came in, where it came in pieces, which are right then. */
  #setWhole(canvasId: string, { bytes, sha256 }: CanvasEnclosedBytes, from = ""): void {
    const artifact = this.#artifactOf(canvasId);
    if (artifact === undefined) return;
    this.#database.transaction(() => {
      this.#database
        .prepare("INSERT OR REPLACE INTO whole VALUES (?, ?, ?)")
        .run(canvasId, sha256, bytes);
      // What came of it in part from others was compared with nothing, and comes again for that.
      this.#database
        .prepare("DELETE FROM parts WHERE canvas = ? AND sha256 = ? AND row <> ? AND wrong = 0")
        .run(canvasId, sha256, from);
    })();
    artifact.whole.set(sha256, bytes);
    for (const [name, { isWrong }] of artifact.parts) {
      const row = name.slice(sha256.length + 1);
      if (isWrong || row === from || !name.startsWith(sha256)) continue;
      artifact.parts.delete(name);
      rmSync(this.#partAt({ canvasId, sha256, row }), { force: true });
    }
    this.#changed(canvasId);
  }

  #changed(canvasId: string): void {
    this.#revision += 1;
    for (const told of this.#arrived) told(canvasId);
  }

  /**
   * It is not there after all, or not as it was. So it is asked for again, of
   * whoever was found wrong by it too, and is looked for once more where the
   * versions that were made here had it from.
   */
  #lose(canvasId: string, sha256: string): void {
    const artifact = this.#artifacts.get(canvasId);
    if (artifact === undefined) return;
    const madeHere = [...artifact.versions].filter(([, { isCollected, shown }]) => {
      const isIts = (each: { readonly sha256: string; readonly by: ShownBy }) =>
        each.sha256 === sha256 && each.by === CANVAS_SHOWN_BY.here;
      return isCollected && [...shown.values()].some(isIts);
    });
    this.#database.transaction(() => {
      for (const table of ["whole", "parts"]) {
        this.#database
          .prepare(`DELETE FROM ${table} WHERE canvas = ? AND sha256 = ?`)
          .run(canvasId, sha256);
      }
      for (const [versionId] of madeHere) {
        this.#database
          .prepare("UPDATE versions SET collected = 0 WHERE canvas = ? AND version = ?")
          .run(canvasId, versionId);
      }
    })();
    artifact.whole.delete(sha256);
    for (const name of artifact.parts.keys()) {
      if (name.startsWith(sha256)) artifact.parts.delete(name);
    }
    for (const [, version] of madeHere) version.isCollected = false;
    this.#revision += 1;
    artifact.lostAt = this.#revision;
  }

  /**
   * Changes when the disk loses something of an artifact, and when that begins
   * here anew. There is nothing of one that is not here.
   */
  lostOf = (canvasId: string): number | undefined => this.#artifacts.get(canvasId)?.lostAt;

  /** Whether all of it is here. */
  has = (canvasId: string, sha256: string): boolean =>
    this.#artifacts.get(canvasId)?.whole.has(sha256) === true;

  /** Whether this computer has room to keep it, or has it already. */
  couldKeep = (canvasId: string, { bytes, sha256 }: CanvasEnclosedBytes): boolean =>
    this.has(canvasId, sha256) || this.#hasRoomFor(bytes);

  /** Keeps a picture or a font, or answers nothing where this computer has no room for it. */
  keepBytes(canvasId: string, bytes: Uint8Array): CanvasEnclosedBytes | undefined {
    const what = { sha256: digestOf(bytes), bytes: bytes.byteLength };
    if (this.has(canvasId, what.sha256)) return what;
    if (bytes.byteLength === 0 || !this.#hasRoomFor(bytes.byteLength)) return undefined;
    return this.#writeWhole(canvasId, what, bytes) ? what : undefined;
  }

  #writeWhole(
    canvasId: string,
    what: CanvasEnclosedBytes,
    bytes: Uint8Array,
    from?: string,
  ): boolean {
    if (this.#artifactOf(canvasId) === undefined) return false;
    const path = this.#wholeAt(canvasId, what.sha256);
    try {
      mkdirSync(this.#folderOf(canvasId), { recursive: true, mode: 0o700 });
      rmSync(`${path}.new`, { force: true });
      writeAt(`${path}.new`, 0, bytes);
      renameSync(`${path}.new`, path);
    } catch {
      return false;
    }
    this.#setWhole(canvasId, what, from);
    return true;
  }

  /**
   * Keeps a video, by a second name for the same file where the disk has such,
   * since Octant never writes to a finished one again. That is one after
   * another, as versions that were made in a row often show the same one.
   */
  async keepFile(
    canvasId: string,
    from: string,
    what: CanvasEnclosedBytes,
  ): Promise<CanvasEnclosureKept> {
    const artifact = this.#artifacts.get(canvasId);
    const keeping = this.#keeping.then(() => this.#keepFile(canvasId, from, what, artifact));
    this.#keeping = keeping.catch(() => undefined);
    const kept = await keeping;
    // It may also have come from another computer meanwhile.
    return this.has(canvasId, what.sha256) ? "kept" : kept;
  }

  /** For the artifact as it was when that was asked, where there was one. */
  async #keepFile(
    canvasId: string,
    from: string,
    what: CanvasEnclosedBytes,
    asked: Artifact | undefined,
  ): Promise<CanvasEnclosureKept> {
    if (this.has(canvasId, what.sha256)) return "kept";
    if (!DIGEST.test(what.sha256)) return "failed";
    // More room would not help where it is gone, or is not what it was.
    const there = await stat(from).catch(() => undefined);
    if (there?.size !== what.bytes) return "failed";
    // It may have been deleted here for good meanwhile, and be here again since.
    if (asked !== undefined && this.#artifacts.get(canvasId) !== asked) return "failed";
    if (this.#isClosed || this.#artifactOf(canvasId) === undefined) return "failed";
    const path = this.#wholeAt(canvasId, what.sha256);
    const beside = `${path}.new`;
    try {
      mkdirSync(this.#folderOf(canvasId), { recursive: true, mode: 0o700 });
      await rm(beside, { force: true });
      const isLinked = await link(from, beside).then(
        () => true,
        () => false,
      );
      if (!isLinked) {
        if (!this.#hasRoomFor(what.bytes)) return "no-room";
        // Never over a name that is there, which might be one of the video itself.
        const how = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;
        await copyFile(from, beside, how);
      }
      if ((await digestOfFile(beside)) !== what.sha256) {
        await rm(beside, { force: true });
        return "failed";
      }
      if (this.#isClosed || this.#gone.has(canvasId)) return "failed";
      await rename(beside, path);
    } catch {
      await rm(beside, { force: true }).catch(() => undefined);
      return this.#hasRoomFor(what.bytes) ? "failed" : "no-room";
    }
    if (this.#isClosed) return "failed";
    this.#setWhole(canvasId, what);
    return "kept";
  }

  /** All of a picture or a font, checked, or nothing where it is not here any more. */
  async read(canvasId: string, sha256: string): Promise<Uint8Array | undefined> {
    if (!this.has(canvasId, sha256)) return undefined;
    const bytes = await readFile(this.#wholeAt(canvasId, sha256)).catch(() => undefined);
    if (bytes !== undefined && digestOf(bytes) === sha256) return new Uint8Array(bytes);
    if (!this.#isClosed) this.#lose(canvasId, sha256);
    return undefined;
  }

  /** Where a video lies, for whoever shows some of it at a time. */
  async pathOf(canvasId: string, sha256: string): Promise<string | undefined> {
    const bytes = this.#artifacts.get(canvasId)?.whole.get(sha256);
    if (bytes === undefined) return undefined;
    const path = this.#wholeAt(canvasId, sha256);
    try {
      const file = await open(path, "r");
      const { size } = await file.stat().finally(() => file.close());
      if (size === bytes) return path;
    } catch {
      // Not there.
    }
    if (!this.#isClosed) this.#lose(canvasId, sha256);
    return undefined;
  }

  /**
   * Whether it is still what it was when it was kept, before any of it goes
   * out. A video goes in many pieces, and is read once for as long as nobody
   * writes to its file.
   */
  async isIntact(canvasId: string, sha256: string): Promise<boolean> {
    if (!this.has(canvasId, sha256)) return false;
    const path = this.#wholeAt(canvasId, sha256);
    const stamp = stampOf(path);
    if (stamp !== undefined && this.#checked.get(path) === stamp) return true;
    if ((await digestOfFile(path)) !== sha256) {
      if (!this.#isClosed) this.#lose(canvasId, sha256);
      return false;
    }
    if (stamp !== undefined) this.#checked.set(path, stamp);
    return true;
  }

  // Pieces, as they come in the rows of other computers.

  readonly pieces = {
    keep: (file: LibraryFileId, piece: LibraryPiece, data: Uint8Array): void => {
      this.#keepPiece({ ...file, ...piece }, data);
    },

    read: (row: string, piece: LibraryPiece): Uint8Array | undefined => {
      const { canvasId, from, sha256 } = piece;
      const artifact = this.#artifacts.get(canvasId);
      const isWhole = artifact?.whole.has(sha256) === true;
      const isPart = artifact?.parts.get(partOf(sha256, row))?.starts.has(from) === true;
      if (!isWhole && !isPart) return undefined;
      const path = isWhole ? this.#wholeAt(canvasId, sha256) : this.#partAt({ row, ...piece });
      return readRange(path, from, connectLibraryPieceLength(piece));
    },

    /**
     * One that has no room here, or is of something that is wrong, need not
     * come again. Of what is here whole each file comes once, to be compared
     * with it, also one that has a piece which another file there had before.
     */
    lacks: (
      { digest, row }: LibraryFileId,
      { bytes, canvasId, from, sha256 }: LibraryPiece,
    ): boolean => {
      if (this.#gone.has(canvasId) || !ID.test(canvasId)) return false;
      const { parts, whole } = this.#artifacts.get(canvasId) ?? emptyArtifact(0);
      const part = parts.get(partOf(sha256, row));
      if (part?.isWrong === true || part?.files.has(digest) === true) return false;
      if (whole.has(sha256)) return true;
      return part?.starts.has(from) !== true && this.#hasRoomFor(leftOf(bytes, part));
    },

    /** Whether a version of the artifact that is here is said to show it. */
    isShown: (canvasId: string, sha256: string): boolean =>
      [...(this.#artifacts.get(canvasId)?.versions.values() ?? [])].some(({ shown }) =>
        [...shown.values()].some((each) => each.sha256 === sha256),
      ),
  };

  #keepPiece(piece: LibraryPiece & LibraryFileId, data: Uint8Array): void {
    const { bytes, canvasId, digest, from, row, sha256 } = piece;
    if (!ID.test(row) || !DIGEST.test(sha256)) return;
    const artifact = this.#artifactOf(canvasId);
    if (artifact === undefined) return;
    const partNow = () => artifact.parts.get(partOf(sha256, row));
    const before = partNow();
    if (before?.isWrong === true) return;
    const whole = artifact.whole.get(sha256);
    // What is here has the length that it has, whatever anybody says of it.
    if ((whole ?? before?.bytes ?? bytes) !== bytes) return this.#setWrong(piece);
    if (whole !== undefined) {
      const there = readRange(this.#wholeAt(canvasId, sha256), from, data.byteLength);
      if (there?.equals(data) === false) return this.#setWrong(piece);
      if (there !== undefined) {
        if (before?.files.has(digest) !== true) this.#addPiece(piece);
        return;
      }
      this.#lose(canvasId, sha256);
    }
    const part = partNow();
    if (part?.starts.has(from) === true || !this.#hasRoomFor(leftOf(bytes, part))) return;
    if (data.byteLength === bytes) {
      if (digestOf(data) !== sha256) this.#setWrong(piece);
      else if (this.#writeWhole(canvasId, { sha256, bytes }, data, row)) this.#addPiece(piece);
      return;
    }
    try {
      mkdirSync(this.#folderOf(canvasId), { recursive: true, mode: 0o700 });
      writeAt(this.#partAt(piece), from, data);
    } catch {
      return;
    }
    if (isAll(this.#addPiece(piece))) this.#finishSoon(piece);
  }

  /** Each costs the same, since somebody may send very many files of one thing. */
  #addPiece(piece: LibraryPiece & LibraryFileId): Part {
    const { canvasId, digest, from, row, sha256 } = piece;
    const had = this.#artifacts.get(canvasId)?.parts.get(partOf(sha256, row));
    const part = had ?? this.#setPart(piece, false);
    this.#database
      .prepare("INSERT OR REPLACE INTO pieces VALUES (?, ?, ?, ?, ?)")
      .run(canvasId, sha256, row, digest, from);
    part.files.add(digest);
    part.starts.add(from);
    this.#revision += 1;
    return part;
  }

  /** Begins it anew, with no pieces of it. */
  #setPart(piece: Omit<LibraryPiece, "from"> & Row, isWrong: boolean): Part {
    const { bytes, canvasId, row, sha256 } = piece;
    const part = emptyPart(bytes, isWrong);
    this.#database
      .prepare("INSERT OR REPLACE INTO parts VALUES (?, ?, ?, ?, ?)")
      .run(canvasId, sha256, row, bytes, isWrong ? 1 : 0);
    this.#artifactOf(canvasId)?.parts.set(partOf(sha256, row), part);
    this.#revision += 1;
    return part;
  }

  #setWrong(piece: Omit<LibraryPiece, "from"> & Row): void {
    this.#setPart(piece, true);
    rmSync(this.#partAt(piece), { force: true });
  }

  /** Whether a row was found to have something else than it said. */
  isWrong = (canvasId: string, sha256: string, row: string): boolean =>
    this.#artifacts.get(canvasId)?.parts.get(partOf(sha256, row))?.isWrong === true;

  /** Whether the piece in a file was found to be just what is here of that. */
  isRight = (canvasId: string, sha256: string, { digest, row }: LibraryFileId): boolean => {
    const { parts, whole } = this.#artifacts.get(canvasId) ?? emptyArtifact(0);
    return whole.has(sha256) && parts.get(partOf(sha256, row))?.files.has(digest) === true;
  };

  #finishSoon(piece: Omit<LibraryPiece, "bytes" | "from"> & Row): void {
    this.#finishing = this.#finishing.then(async () => {
      try {
        await this.#finish(piece);
      } catch {
        // It is looked over again when Octant starts the next time.
      }
    });
  }

  async #finish(piece: Omit<LibraryPiece, "bytes" | "from"> & Row): Promise<void> {
    const { canvasId, row, sha256 } = piece;
    const partNow = () => {
      const { parts, whole } = this.#artifacts.get(canvasId) ?? emptyArtifact(0);
      return whole.has(sha256) ? undefined : parts.get(partOf(sha256, row));
    };
    if (this.#isClosed || partNow() === undefined) return;
    const digest = await digestOfFile(this.#partAt(piece));
    // It may have been deleted, or come whole from another computer meanwhile.
    const part = this.#isClosed ? undefined : partNow();
    if (part === undefined || !isAll(part)) return;
    if (digest === undefined) {
      this.#setPart({ ...piece, bytes: part.bytes }, false);
      return;
    }
    if (digest !== sha256) {
      this.#setWrong({ ...piece, bytes: part.bytes });
      return;
    }
    renameSync(this.#partAt(piece), this.#wholeAt(canvasId, sha256));
    this.#setWhole(canvasId, { sha256, bytes: part.bytes }, row);
  }

  // What versions show.

  #versionOf(
    { canvasId, madeAt, versionId }: CanvasEnclosedVersion,
    since: number,
  ): Version | undefined {
    const artifact = this.#artifactOf(canvasId);
    const had = artifact?.versions.get(versionId);
    if (artifact === undefined || had !== undefined) return had;
    this.#database
      .prepare("INSERT INTO versions VALUES (?, ?, ?, ?, 0, 0, NULL)")
      .run(canvasId, versionId, madeAt, since);
    const made: Version = {
      madeAt,
      since,
      isCollected: false,
      isMadeHere: false,
      maker: undefined,
      shown: new Map(),
    };
    artifact.versions.set(versionId, made);
    return made;
  }

  /** These versions are here now, also of an artifact that was deleted here before. */
  #begin(versions: Iterable<CanvasCameVersion>, since: number): void {
    this.#database.transaction(() => {
      for (const each of versions) {
        const { canvasId, maker, versionId } = each;
        const isKnown = this.#artifacts.get(canvasId)?.versions.has(versionId) === true;
        if (!isKnown && this.#gone.delete(canvasId)) {
          this.#database.prepare("DELETE FROM artifacts WHERE canvas = ?").run(canvasId);
        }
        const version = this.#versionOf(each, since);
        if (version === undefined || version.maker !== undefined || maker === undefined) continue;
        this.#database
          .prepare("UPDATE versions SET maker = ? WHERE canvas = ? AND version = ?")
          .run(maker, canvasId, versionId);
        version.maker = maker;
      }
    })();
  }

  /**
   * From other computers, so what they show may be on its way. Whom a version
   * is from stays, also when the library that it came with is there no more.
   */
  came(versions: Iterable<CanvasCameVersion>): void {
    this.#begin(versions, this.#now());
  }

  /** The other computer that a version is from, where that is known. */
  makerOf = (canvasId: string, versionId: string): string | undefined =>
    this.#artifacts.get(canvasId)?.versions.get(versionId)?.maker;

  /** On this computer, which has what they show or never will. */
  wereMade(versions: ReadonlyArray<CanvasEnclosedVersion>): void {
    this.#begin(versions, 0);
    this.#database.transaction(() => {
      for (const { canvasId, versionId } of versions) {
        const version = this.#artifacts.get(canvasId)?.versions.get(versionId);
        if (version === undefined || version.isMadeHere) continue;
        this.#database
          .prepare("UPDATE versions SET here = 1 WHERE canvas = ? AND version = ?")
          .run(canvasId, versionId);
        version.isMadeHere = true;
        this.#revision += 1;
      }
    })();
  }

  /**
   * What a version shows, by whoever says it. The first word stays unless a
   * better one comes, and nothing is said of an artifact that was deleted.
   */
  tell(
    version: CanvasEnclosedVersion,
    things: Iterable<LibraryThing>,
    by: ShownBy,
    options: { readonly isAll?: true } = {},
  ): void {
    const { canvasId, versionId } = version;
    const said = this.#versionOf(version, 0);
    if (said === undefined) return;
    let isNew = false;
    this.#database.transaction(() => {
      for (const { bytes, name, sha256 } of things) {
        if ((said.shown.get(name)?.by ?? Infinity) <= by || !DIGEST.test(sha256)) continue;
        this.#database
          .prepare("INSERT OR REPLACE INTO shown VALUES (?, ?, ?, ?, ?, ?)")
          .run(canvasId, versionId, name, sha256, bytes, by);
        said.shown.set(name, { sha256, bytes, by });
        isNew = true;
      }
      if (options.isAll !== true || said.isCollected) return;
      this.#database
        .prepare("UPDATE versions SET collected = 1 WHERE canvas = ? AND version = ?")
        .run(canvasId, versionId);
      said.isCollected = true;
    })();
    if (!isNew) return;
    this.#changed(canvasId);
    const artifact = this.#artifacts.get(canvasId);
    if (artifact !== undefined && by <= CANVAS_SHOWN_BY.sender) artifact.heardAt = this.#revision;
  }

  /** Whether a version was made here, and was not deleted here for good since. */
  isMadeHere = (canvasId: string, versionId: string): boolean =>
    this.#artifacts.get(canvasId)?.versions.get(versionId)?.isMadeHere === true;

  /** Whether all that a version shows was looked for here. */
  isCollected = (canvasId: string, versionId: string): boolean =>
    this.#artifacts.get(canvasId)?.versions.get(versionId)?.isCollected === true;

  /**
   * What a version shows by a name: its own, or else what the version nearest
   * before it does that is said to show something by that name. A file of a
   * Project may have changed in between, so for one of those it waits a while
   * for the version's own first.
   */
  find(
    canvasId: string,
    versionId: string,
    name: string,
    /** Where the version may not be known here: one that was made in Plan, or before the library. */
    madeAt?: number,
  ): CanvasEnclosureFound | undefined {
    const artifact = this.#artifacts.get(canvasId);
    if (artifact === undefined) return undefined;
    const version = artifact.versions.get(versionId);
    const isSaid = (version?.shown.size ?? 0) > 0 || version?.isCollected === true;
    const isExpected =
      version !== undefined && !isSaid && this.#now() - version.since < EXPECTED_FOR_MS;
    const own = version?.shown.get(name);
    const mayBeAnother = !isExpected || !libraryNameMayChange(name);
    const at = version?.madeAt ?? madeAt ?? Infinity;
    const found = own ?? (mayBeAnother ? nearestOf(artifact, name, at) : undefined);
    if (found === undefined) return isExpected ? { status: "comes" } : undefined;
    const { sha256 } = found;
    // Whoever told of it may have said another length than it has.
    const bytes = artifact.whole.get(sha256);
    if (bytes !== undefined) {
      return { status: "here", sha256, bytes, isOfVersion: own !== undefined };
    }
    return { status: "comes", said: { sha256, bytes: found.bytes } };
  }

  /** Changes when more is said of what versions show, by whoever is believed for the next one. */
  heardOf = (canvasId: string): number => this.#artifacts.get(canvasId)?.heardAt ?? 0;

  /** What this computer itself has said that a version shows by a name. */
  ownWord(canvasId: string, versionId: string, name: string): CanvasEnclosedBytes | undefined {
    const said = this.#artifacts.get(canvasId)?.versions.get(versionId)?.shown.get(name);
    return said?.by === CANVAS_SHOWN_BY.here ? said : undefined;
  }

  /** Every name that a version, or any of its artifact, shows something by. */
  namesOf(canvasId: string): ReadonlySet<string> {
    const versions = this.#artifacts.get(canvasId)?.versions.values() ?? [];
    return new Set([...versions].flatMap(({ shown }) => [...shown.keys()]));
  }

  /**
   * What these versions show, by each name as the first of them does that
   * shows something by it. Only the computer that each is from is believed.
   */
  shownBy(
    canvasId: string,
    versionIds: Iterable<string>,
  ): ReadonlyMap<string, CanvasEnclosedBytes> {
    const found = new Map<string, CanvasEnclosedBytes>();
    const versions = this.#artifacts.get(canvasId)?.versions;
    for (const versionId of versionIds) {
      for (const [name, { by, bytes, sha256 }] of versions?.get(versionId)?.shown ?? []) {
        if (by <= CANVAS_SHOWN_BY.sender && !found.has(name)) found.set(name, { sha256, bytes });
      }
    }
    return found;
  }

  /** What each version shows that is here whole, newest first. */
  offers(): ReadonlyArray<CanvasEnclosureOffer> {
    if (this.#offers?.revision !== this.#revision) {
      const offers = [...this.#artifacts].flatMap(([canvasId, { versions, whole }]) =>
        [...versions].flatMap(([versionId, { isMadeHere, madeAt, shown }]) => {
          const things = [...shown].flatMap(([name, { by, sha256 }]) => {
            const bytes = whole.get(sha256);
            const isAnothers = isMadeHere && by === CANVAS_SHOWN_BY.another;
            return bytes === undefined || isAnothers ? [] : [{ name, sha256, bytes }];
          });
          return things.length === 0 ? [] : [{ canvasId, versionId, madeAt, things, isMadeHere }];
        }),
      );
      offers.sort((one, other) => other.madeAt - one.madeAt);
      this.#offers = { revision: this.#revision, offers };
    }
    return this.#offers.offers;
  }

  /** What versions are said to show that is not here, and whether for want of room. */
  coming(
    isMeant: (
      version: CanvasEnclosedVersion & {
        /** Since when it may come, or 0 for one that was made here, which had it or never will. */
        readonly since: number;
      },
      what: CanvasEnclosedBytes,
    ) => boolean,
  ): {
    readonly things: number;
    readonly bytes: number;
    readonly hasRoom: boolean;
  } {
    let things = 0;
    let bytes = 0;
    let largest = 0;
    for (const [canvasId, { parts, versions, whole }] of this.#artifacts) {
      const lacks = new Map<string, number>();
      for (const [versionId, { madeAt, shown, since }] of versions) {
        const version = { canvasId, versionId, madeAt, since };
        for (const each of shown.values()) {
          if (whole.has(each.sha256) || !isMeant(version, each)) continue;
          lacks.set(each.sha256, each.bytes);
        }
      }
      for (const [name, part] of parts) {
        const [sha256 = ""] = name.split(".");
        const left = lacks.get(sha256);
        if (left === undefined || part.isWrong) continue;
        lacks.set(sha256, Math.min(left, leftOf(part.bytes, part)));
      }
      things += lacks.size;
      for (const each of lacks.values()) {
        bytes += each;
        largest = Math.max(largest, each);
      }
    }
    return { things, bytes, hasRoom: largest === 0 || this.#hasRoomFor(largest) };
  }

  // When artifacts go.

  /**
   * The person deleted these here for good, with everything that they showed.
   * It never fails, as a purge goes on after it: what the disk does not let go
   * of now goes when Octant starts the next time.
   */
  forget(canvasIds: Iterable<string>): void {
    for (const canvasId of canvasIds) {
      if (!ID.test(canvasId)) continue;
      const wasHere = this.#artifacts.delete(canvasId);
      if (!wasHere && this.#gone.has(canvasId)) continue;
      this.#gone.add(canvasId);
      try {
        this.#database.transaction(() => {
          for (const table of TABLES) {
            this.#database.prepare(`DELETE FROM ${table} WHERE canvas = ?`).run(canvasId);
          }
          this.#database
            .prepare("INSERT INTO artifacts VALUES (?, ?, 1)")
            .run(canvasId, this.#now());
        })();
      } catch {
        // It is of no artifact any more, which a later start finds out by itself.
      }
      this.#remove(canvasId);
      // An index that was put aside may speak of it too.
      this.#remove(`${INDEX}.broken`);
      this.#revision += 1;
    }
  }

  #remove(name: string): void {
    try {
      rmSync(join(this.#folder, name), { recursive: true, force: true });
    } catch {
      // It is tried again with the next start.
    }
  }

  /**
   * Once Octant has started: lets go of what is of no artifact here any more,
   * of what came for one that never did itself, and of what the disk did not
   * let go of before.
   */
  sweep(isKnown: (canvasId: string) => boolean): void {
    if (this.#isClosed) return;
    const now = this.#now();
    this.forget(
      [...this.#artifacts].flatMap(([canvasId, { at, versions }]) => {
        const wasHere = versions.size > 0 || now - at >= UNKNOWN_FOR_MS;
        return wasHere && !isKnown(canvasId) ? [canvasId] : [];
      }),
    );
    for (const canvasId of namesIn(this.#folder)) {
      if (this.#gone.has(canvasId)) this.#remove(canvasId);
    }
  }
}

interface Row {
  readonly row: string;
}
interface Offered {
  readonly revision: number;
  readonly offers: ReadonlyArray<CanvasEnclosureOffer>;
}

function namesIn(folder: string): ReadonlyArray<string> {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

const emptyArtifact = (at: number, lostAt = 0): Artifact => ({
  at,
  versions: new Map(),
  whole: new Map(),
  parts: new Map(),
  heardAt: 0,
  lostAt,
});

const emptyPart = (bytes: number, isWrong: boolean): Part => ({
  bytes,
  isWrong,
  files: new Set(),
  starts: new Set(),
});

const isAll = ({ bytes, isWrong, starts }: Part): boolean =>
  !isWrong && libraryPieceStarts(bytes).every((from) => starts.has(from));

/** How much of it is still to come from the row that this part is of. */
const leftOf = (bytes: number, part: Part | undefined): number =>
  [...(part?.starts ?? [])].reduce(
    (left, from) => left - connectLibraryPieceLength({ bytes, from }),
    bytes,
  );

/** What the last version up to then shows by that name, or else the first one after it. */
function nearestOf(
  { versions }: Artifact,
  name: string,
  at: number,
): CanvasEnclosedBytes | undefined {
  let before: { readonly madeAt: number; readonly found: CanvasEnclosedBytes } | undefined;
  let after: typeof before;
  for (const { madeAt, shown } of versions.values()) {
    const found = shown.get(name);
    if (found === undefined) continue;
    if (madeAt <= at) {
      if (madeAt >= (before?.madeAt ?? -Infinity)) before = { madeAt, found };
    } else if (madeAt < (after?.madeAt ?? Infinity)) after = { madeAt, found };
  }
  return (before ?? after)?.found;
}
