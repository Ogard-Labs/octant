// This computer's part in an artifact library, on what it keeps here and with
// real keys: what counts of what it was handed, which keys it is given, and
// what it writes in its own row. It asks the service for nothing. Every rule
// is the domain's; docs/design/connect-artifact-library.md owns them.

import {
  CONNECT_LIBRARY_ENCLOSURE_FORMAT,
  CONNECT_LIBRARY_FILE_FORMAT,
  decodeConnectLibraryLockedText,
  type ConnectLibraryKeyFile,
  type ConnectLibraryListPoint,
  type ConnectLibraryLockedText,
  type ConnectLibraryNote,
  type ConnectLibraryPiece,
  type ConnectLibraryShows,
  type ConnectLibraryStatement,
} from "@octant/contracts/connect-library";
import {
  encodeConnectLibraryOverText,
  type ConnectLibraryOver,
  type ConnectLibraryOverText,
} from "@octant/contracts/connect-library-store";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import type { LibraryFileId, LibraryPiece } from "@octant/domain/connect-library-enclosures";
import {
  LIBRARY_FIRST,
  libraryOverText,
  libraryStatementText,
} from "@octant/domain/connect-library-forms";
import {
  libraryByCode,
  libraryCodeReaches,
  type LibraryQuestion,
} from "@octant/domain/connect-library-recovery";
import {
  LIBRARY_NOTHING,
  libraryExtentBefore,
  libraryExtentOf,
  libraryListOf,
  libraryListPoint,
  libraryRowOf,
  type LibraryAcceptance,
  type LibraryExtent,
  type LibraryFile,
  type LibraryGap,
  type LibraryList,
  type LibraryRow,
} from "@octant/domain/connect-library-rows";
import {
  libraryProgress,
  libraryStanding,
  type LibraryHeld,
  type LibraryStanding,
} from "@octant/domain/connect-library-standing";
import {
  libraryDeleted,
  libraryEndsOf,
  libraryLockKeysNamed,
  libraryMustWaitFor,
  librarySeenOf,
  planLibraryKeyFile,
  type LibraryKeyFilePlan,
} from "@octant/domain/connect-library-writing";
import {
  compareConnectCircles,
  readConnectCircle,
  type ConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { publicKeyFingerprint, verifySignature } from "../../hub/hubCrypto";
import { connectCircleCrypto } from "../connectCircleKeeper";
import {
  isLibraryTextOf,
  libraryLockedFileOf,
  libraryLockKeyOf as lockKeyIdOf,
  libraryTextDigest,
  lockLibraryFile,
  lockSignedLibraryText,
  openLibraryFile,
  readLibraryKeyFile,
  writeLibraryKeyFile,
  type LibrarySignedText,
} from "./connectLibraryFiles";
import {
  libraryDigestOf,
  libraryLockKeyOf,
  makeLibraryLockKey,
  makeLibraryRow,
  openLibraryRing,
  readLibraryRow,
  type LibraryCodeKeys,
  type LibraryLockKey,
  type LibraryReader,
  type LibraryRowKeys,
} from "./connectLibraryKeys";
import type { KeptLibraryFile, KeptLockedFile, LibraryStore } from "./connectLibraryStore";
import type { LibraryVault } from "./connectLibraryVault";

type LibraryEntry = Extract<ConnectLibraryLockedText, { readonly entry: unknown }>["entry"];
type Ends = ReadonlyArray<LibraryExtent & { readonly row: string }>;
export interface LibraryPlace {
  readonly row: string;
  readonly number: number;
}
type Place = LibraryPlace;

/** Who opens a ring here: one of this computer's own rows, or a recovery code, by name. */
type Readers = ReadonlyArray<
  readonly [name: string, readerOf: (keys: ConnectLibraryKeyFile) => LibraryReader | undefined]
>;

/** What it goes on with between runs, beside the files. */
const NAMES = {
  /** Which list it goes by, and its own acceptance there. */
  goesBy: "goes-by",
  row: "row",
  knows: "knows",
  read: "read",
  goesOn: "goes-on",
  gone: "gone",
  statements: "statements",
} as const;
/** The acceptances of the person's computers that the one with this store knows. */
export const libraryKnown = (store: Pick<LibraryStore, "read">): ReadonlyArray<string> =>
  store.read<ReadonlyArray<string>>(NAMES.knows) ?? [];

interface GoesBy {
  readonly list: string;
  readonly own: string;
}
interface OwnRow {
  readonly row: string;
  /** The acceptance and the number that its statement has. */
  readonly entry: string;
  readonly statement: number;
}

/** A file to send, as the service takes it. */
export interface LibraryOutgoing extends Place {
  readonly kind: "keys" | "change" | "note";
  readonly bytes: Uint8Array;
}

/** Where the bytes of pictures, videos and fonts are, apart from the files that they came in. */
export interface LibraryPieces {
  /** Keeps what a file has of one. Whatever cannot be kept is not here, and is asked for again. */
  readonly keep: (file: LibraryFileId, piece: LibraryPiece, data: Uint8Array) => void;
  /** As that row had it, or nothing where it is not here any more. */
  readonly read: (row: string, piece: LibraryPiece) => Uint8Array | undefined;
  /** Whether that file should come once more. */
  readonly lacks: (file: LibraryFileId, piece: LibraryPiece) => boolean;
  /** Whether a version that is here shows it. */
  readonly isShown: (canvasId: string, sha256: string) => boolean;
}

/** What artifact sync has here, by what its journal says. */
export interface LibrarySynced {
  /** Whether it is done with a change, also one that the person deleted here for good since. */
  readonly isDoneWith: (file: LibraryFilePoint) => boolean;
  readonly hasVersion: (canvasId: string, versionId: string) => boolean;
}

/** What goes into its row beside changes: what a version shows, or a piece of that. */
export type LibraryEnclosing =
  | { readonly shows: ConnectLibraryShows }
  | { readonly piece: ConnectLibraryPiece; readonly data: Uint8Array };

/** One file of the library, by its place and what it is. */
export interface LibraryFilePoint extends Place {
  readonly digest: string;
}
/** One that is deleted for good, with what a note says of it. */
export type LibraryGoneFile = LibraryFilePoint & {
  readonly previous: string;
  readonly text: string;
};

/** Where it was written, or why that has to wait. */
type Wrote = { readonly number: number } | "list" | "key-file" | "too-large";

export interface LibraryComputerOptions {
  readonly store: LibraryStore;
  readonly vault: LibraryVault;
  readonly pieces: LibraryPieces;
  readonly synced: LibrarySynced;
  /** The host identity, which the signed list holds. */
  readonly identity: { readonly publicKey: string; readonly sign: (text: string) => string };
}

/** Nobody writes so many in a row, so a plan that never comes to rest is a fault here. */
const KEY_FILES_AT_ONCE = 4;
/** How much of what waited for its key is opened before anything else gets its turn. */
const OPENED_AT_ONCE_BYTES = 8 * 1024 * 1024;

/** Lets whatever else waits on this computer go first. */
export const turnOver = () => new Promise<void>((resolve) => setImmediate(resolve));

export class LibraryComputer {
  readonly #store: LibraryStore;
  readonly #vault: LibraryVault;
  readonly #pieces: LibraryPieces;
  readonly #synced: LibrarySynced;
  readonly #identity: LibraryComputerOptions["identity"];
  readonly #circles = new Map<string, ConnectCircle>();
  readonly #lists = new Map<string, LibraryList>();
  #goesBy: GoesBy | undefined;
  #row: OwnRow | undefined;
  readonly #knows: Set<string>;
  #read: ReadonlyMap<string, LibraryExtent>;
  /** Rows that somebody deleted, which nothing is taken from or handed back to. */
  readonly #gone: Set<string>;
  /** The highest statement of its own by each acceptance, also of rows that are gone. */
  readonly #statements: Map<string, number>;
  /** Every row that this computer ever began, by name. */
  readonly #rowKeys = new Map<string, LibraryRowKeys>();
  readonly #lockKeys = new Map<string, LibraryLockKey>();
  /** Rings that were opened already, and keys from them that no row here is locked with yet. */
  readonly #opened = new Set<string>();
  readonly #offered = new Map<string, LibraryLockKey>();
  readonly #rowMemo = new Map<string, LibraryRow | undefined>();
  #standing: LibraryStanding | undefined;

  private constructor({ identity, pieces, store, synced, vault }: LibraryComputerOptions) {
    this.#store = store;
    this.#vault = vault;
    this.#pieces = pieces;
    this.#synced = synced;
    this.#identity = identity;
    this.#goesBy = store.read(NAMES.goesBy);
    this.#row = store.read(NAMES.row);
    this.#knows = new Set(libraryKnown(store));
    this.#read = new Map(store.read<ReadonlyArray<[string, LibraryExtent]>>(NAMES.read));
    this.#gone = new Set(store.read<ReadonlyArray<string>>(NAMES.gone));
    this.#statements = new Map(store.read<ReadonlyArray<[string, number]>>(NAMES.statements));
    for (const [row, secret] of store.secrets(vault, "row/")) {
      this.#rowKeys.set(row, readLibraryRow(secret.toString("utf8")));
    }
    for (const key of store.secrets(vault, "lock/").values()) {
      const lockKey = libraryLockKeyOf(key);
      this.#lockKeys.set(lockKey.id, lockKey);
    }
  }

  static async open(options: LibraryComputerOptions): Promise<LibraryComputer> {
    const computer = new LibraryComputer(options);
    for (const entries of options.store.lists().values()) {
      const circle = await readConnectCircle(entries, connectCircleCrypto);
      if (circle !== undefined) computer.#keepList(circle);
    }
    return computer;
  }

  // The lists it goes by.

  #keepList(circle: ConnectCircle): void {
    this.#circles.set(circle.id, circle);
    this.#lists.set(circle.id, libraryListOf(circle, publicKeyFingerprint));
    this.#rowMemo.clear();
    this.#standing = undefined;
  }

  /** Keeps a list as far as it goes. One that parts from what is held here is not that list. */
  async addList(entries: ReadonlyArray<ConnectCircleEntry>): Promise<boolean> {
    const circle = await readConnectCircle(entries, connectCircleCrypto);
    if (circle === undefined) return false;
    const held = this.#circles.get(circle.id);
    if (held !== undefined && compareConnectCircles(held, circle) !== "newer") return false;
    this.#store.putList(circle.id, circle.entries);
    this.#keepList(circle);
    return true;
  }

  hasList = (id: string): boolean => this.#lists.has(id);

  get list(): LibraryList | undefined {
    return this.#lists.get(this.#goesBy?.list ?? "");
  }

  /** Its own acceptance on the list it goes by. */
  get own(): LibraryAcceptance | undefined {
    return this.list?.computers.get(this.#goesBy?.own ?? "");
  }

  /** The row it writes in, or nothing before it has the library. */
  get row(): string | undefined {
    return this.#row?.row;
  }

  /** Whether its row is of the acceptance it goes by, so that it can go on with it. */
  get isRowOwn(): boolean {
    return this.#row !== undefined && this.#row.entry === this.#goesBy?.own;
  }

  /** A later row of the same acceptance is there, which this one forgot when it was put back. */
  get isRowPassed(): boolean {
    const own = this.#row;
    if (own === undefined) return false;
    return this.#rows().some(
      ({ entry, row, statement }) =>
        entry === own.entry && row !== own.row && statement >= own.statement,
    );
  }

  /**
   * Goes by a list that this computer is on, and by its newest acceptance there.
   * Where it had a row on another, or from another time it was in, it begins a
   * new one that brings along what there was, in the same moment.
   */
  goBy(circle: ConnectCircle): void {
    const held = this.#circles.get(circle.id);
    const list = this.#lists.get(circle.id) ?? libraryListOf(circle, publicKeyFingerprint);
    const member = publicKeyFingerprint(this.#identity.publicKey);
    const own = [...list.computers.values()].findLast((each) => each.member === member);
    if (own === undefined || own.off !== undefined) return;
    const before = this.#goesBy;
    if (held !== undefined && before?.list === circle.id && before.own === own.entry) return;
    const earlier =
      before === undefined || before.list === circle.id ? undefined : this.#standOrNothing();
    this.#store.together(() => {
      if (held === undefined) {
        this.#store.putList(circle.id, circle.entries);
        this.#keepList(circle);
      }
      this.#goesBy = { list: circle.id, own: own.entry };
      this.#store.write(NAMES.goesBy, this.#goesBy);
      this.know([own.entry]);
      this.#standing = undefined;
      if (this.#row !== undefined) this.beginRow({ earlier });
    });
  }

  // Whom it knows.

  know(entries: Iterable<string>): void {
    const before = this.#knows.size;
    for (const entry of entries) this.#knows.add(entry);
    if (this.#knows.size === before) return;
    this.#store.write(NAMES.knows, [...this.#knows]);
    this.#standing = undefined;
  }

  acceptance(entry: string): LibraryAcceptance | undefined {
    for (const list of this.#lists.values()) {
      const found = list.computers.get(entry);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /** The acceptance of one that is in now, by its host identity key. */
  acceptanceNow(member: string): LibraryAcceptance | undefined {
    return [...(this.list?.computers.values() ?? [])].find(
      (each) => each.member === member && each.off === undefined,
    );
  }

  // What it is handed.

  /**
   * Keeps what the service has at one place, when it is genuine. It keeps the
   * first that it had, unless that is not one that counts. `other` when a place
   * in the row it writes in has something that this computer never wrote.
   */
  take(place: Place, kind: "keys" | "locked", bytes: Uint8Array): "kept" | "other" | "nothing" {
    const { number, row } = place;
    if (this.#gone.has(row)) return "nothing";
    const had = this.#store.file(row, number);
    const read = this.#readFile(place, kind, bytes);
    if (read === undefined) return "nothing";
    const { kept, signed } = read;
    if (had !== undefined && had.kind !== "shut") {
      const isSame = kept.kind !== "shut" && kept.file.digest === had.file.digest;
      if (isSame) {
        this.#store.setSent(row, number, true);
        this.#putBack(place, had, read);
        this.#keepPiece(place, had, signed);
        return "kept";
      }
      if (row === this.row) return "other";
      if (kept.kind === "shut" || this.#counts(row, had.file)) return "nothing";
    } else if (row === this.row) {
      return "other";
    }
    this.#put(place, kept, {
      ...(signed === undefined ? {} : { signed }),
      ...(kept.kind === "shut" && kept.why === "no-key" ? { locked: bytes } : {}),
    });
    this.#keepPiece(place, kept, signed);
    return "kept";
  }

  /** What was signed in a file that lost it here and is wanted again. */
  #putBack(
    place: Place,
    had: KeptLibraryFile,
    { kept, signed }: { readonly kept: KeptLibraryFile; readonly signed?: LibrarySignedText },
  ): void {
    if (had.kind !== "locked" || had.forgotten !== true || !this.#wants(place, had)) return;
    if (kept.kind !== "locked" || signed === undefined) return;
    const { queueId } = had;
    const as = { ...kept, ...(queueId === undefined ? {} : { queueId }) };
    this.#put(place, as, { signed, isWanted: true });
  }

  #keepPiece(
    place: Place,
    kept: KeptLibraryFile,
    signed: Pick<LibrarySignedText, "data"> | undefined,
  ): void {
    if (kept.kind !== "locked" || kept.encloses?.kind !== "piece") return;
    if (signed?.data !== undefined && this.#wants(place, kept)) {
      const file = { row: place.row, digest: kept.file.digest };
      this.#pieces.keep(file, kept.encloses, signed.data);
    }
  }

  /**
   * Whether what a file holds is to be here. That of an artifact which a person
   * deleted here for good is not, unless sync has that version again, or never
   * heard of the change. A piece is once a version that is here shows it.
   */
  #wants(place: Place, kept: KeptLockedFile): boolean {
    const { about, encloses, forgotten } = kept;
    if (forgotten !== true) return true;
    if (encloses?.kind === "piece") {
      return this.#pieces.isShown(encloses.canvasId, encloses.sha256);
    }
    const { canvasId = "", versionId } = about ?? encloses ?? {};
    const isHere = versionId !== undefined && this.#synced.hasVersion(canvasId, versionId);
    return isHere || this.isUnheard(place, kept);
  }

  /**
   * Whether it is a change that was forgotten here and that sync has no word
   * of: its journal is an older one that was put back, since all that is
   * forgotten is written down there first. An Octant from before did not do
   * that, and let go of the digest of the text as well.
   */
  isUnheard({ number, row }: Place, kept: KeptLockedFile): boolean {
    const { about, file, forgotten, textDigest } = kept;
    const isChange = about !== undefined && forgotten === true && textDigest !== undefined;
    return isChange && !this.#synced.isDoneWith({ row, number, digest: file.digest });
  }

  /** Opens what was there without its key and has it now, so much at a time. */
  async openMore(): Promise<void> {
    const tried = new Set<KeptLibraryFile>();
    while (this.#store.together(() => this.#openSome(tried))) await turnOver();
    if (tried.size > 0) this.#store.shrink();
  }

  /** Says whether there may be more of them. */
  #openSome(tried: Set<KeptLibraryFile>): boolean {
    this.#standOrNothing();
    let opened = 0;
    for (const [row, files] of this.#store.rows) {
      for (const [number, kept] of files) {
        if (kept.kind !== "shut" || kept.why !== "no-key" || tried.has(kept)) continue;
        const hasKey = this.#lockKeys.has(kept.lockKey ?? "");
        const bytes = hasKey ? this.#store.locked(row, number) : undefined;
        if (bytes === undefined) continue;
        tried.add(kept);
        this.take({ row, number }, "locked", bytes);
        opened += bytes.byteLength;
        if (opened >= OPENED_AT_ONCE_BYTES) return true;
      }
    }
    // What was opened may have had another key in it.
    return opened > 0;
  }

  #readFile(
    place: Place,
    kind: "keys" | "locked",
    bytes: Uint8Array,
  ): { readonly kept: KeptLibraryFile; readonly signed?: LibrarySignedText } | undefined {
    if (kind === "keys") {
      let stored: unknown;
      try {
        stored = JSON.parse(Buffer.from(bytes).toString("utf8"));
      } catch {
        return { kept: { kind: "shut", why: "broken" } };
      }
      const read = readLibraryKeyFile(stored, place, (entry) => this.acceptance(entry)?.publicKey);
      // Its list is not here yet, or its computer is on none, so it says nothing so far.
      if (read.kind === "unknown-computer") return undefined;
      if (read.kind === "broken") return { kept: { kind: "shut", why: "broken" } };
      const { code, signature, text } = stored as { code?: never; signature: string; text: string };
      return {
        kept: {
          kind: "keys",
          file: read.file,
          stored: { text, signature, ...(code === undefined ? {} : { code }) },
          sent: true,
        },
      };
    }
    const writingKey = this.#writingKeyOf(place.row);
    if (writingKey === undefined) return undefined;
    const lockKey = lockKeyIdOf(bytes);
    const opened = openLibraryFile(bytes, place, { lockKeys: this.#lockKeys, writingKey });
    if (opened.kind === "shut") {
      return { kept: { ...opened, ...(lockKey === undefined ? {} : { lockKey }) } };
    }
    return {
      kept: {
        kind: "locked",
        file: opened.file,
        lockKey: lockKey ?? "",
        sent: true,
        size: bytes.byteLength,
        ...toldOf(opened.text, opened.signed),
      },
      signed: opened.signed,
    };
  }

  #writingKeyOf(row: string): string | undefined {
    for (const kept of this.#store.rows.get(row)?.values() ?? []) {
      if (kept.kind === "keys" && kept.file.holds.kind === "keys") {
        return kept.file.holds.keys.statement.writingKey;
      }
    }
    return undefined;
  }

  #put(place: Place, kept: KeptLibraryFile, of?: Parameters<LibraryStore["put"]>[3]): void {
    this.#store.put(place.row, place.number, kept, of);
    this.#rowMemo.delete(place.row);
    this.#standing = undefined;
  }

  #counts(row: string, file: LibraryFile): boolean {
    return (
      this.#standOrNothing()
        ?.rows.get(row)
        ?.counts.some(({ digest }) => digest === file.digest) === true
    );
  }

  // What counts.

  #lockKeyIds(): ReadonlySet<string> {
    return new Set(this.#lockKeys.keys());
  }

  #rows(mayUse: (row: string, number: number) => boolean = () => true): ReadonlyArray<LibraryRow> {
    const lists = [...this.#lists.values()];
    return [...this.#store.rows].flatMap(([row, all]) => {
      if (this.#gone.has(row)) return [];
      const isAll = [...all.keys()].every((number) => mayUse(row, number));
      if (isAll && this.#rowMemo.has(row)) return this.#rowMemo.get(row) ?? [];
      const files = new Map<number, LibraryFile>();
      const shut = new Map<number, "no-key" | "broken">();
      const locks = new Set<string>();
      for (const [number, kept] of all) {
        if (!mayUse(row, number)) continue;
        if (kept.kind !== "keys" && kept.lockKey !== undefined) locks.add(kept.lockKey);
        if (kept.kind === "shut") shut.set(number, kept.why);
        else files.set(number, kept.file);
      }
      const read = libraryRowOf({ row, lists, files, shut, locks });
      if (isAll) this.#rowMemo.set(row, read);
      return read ?? [];
    });
  }

  held(): LibraryHeld | undefined {
    const { list } = this;
    if (list === undefined || this.#goesBy === undefined) return undefined;
    return {
      list,
      earlier: [...this.#lists.values()].filter(({ id }) => id !== list.id),
      own: this.#goesBy.own,
      knows: this.#knows,
      rows: this.#rows(),
      read: this.#read,
    };
  }

  /** Works out what counts, and takes the keys it is given, until neither changes. */
  stand(): LibraryStanding {
    const standing = this.#standOrNothing();
    if (standing === undefined) throw new Error("This computer goes by no list.");
    return standing;
  }

  #standOrNothing(): LibraryStanding | undefined {
    if (this.#standing !== undefined) return this.#standing;
    for (;;) {
      const held = this.held();
      if (held === undefined) return undefined;
      const standing = libraryStanding(held);
      this.know(standing.knows);
      if (this.#takeKeys(standing, this.#readers(), (file) => this.#hasListOf(file))) continue;
      const read = libraryProgress(this.#read, standing);
      if (JSON.stringify([...read]) !== JSON.stringify([...this.#read])) {
        this.#read = read;
        this.#store.write(NAMES.read, [...read]);
      }
      this.#standing = standing;
      return standing;
    }
  }

  /** A key is taken only with the list as far as the file names it. */
  #hasListOf({ list }: LibraryFile): boolean {
    const own = this.list;
    return own === undefined || list.id !== own.id || libraryListPoint(own, list) === "held";
  }

  #readers(): Readers {
    return [...this.#rowKeys].map(([row, { receives }]) => [
      row,
      (keys) => {
        const { publicKey } = receives;
        const statement = this.#statementOf(row);
        if (statement === undefined || statement.receivingKey !== publicKey) return undefined;
        const { entry, number } = statement;
        const isGiven = keys.receivers.some(
          (each) => each.entry === entry && each.statement === number,
        );
        return isGiven ? { entry, statement: number, receives } : undefined;
      },
    ]);
  }

  #statementOf(row: string): ConnectLibraryStatement | undefined {
    for (const kept of this.#store.rows.get(row)?.values() ?? []) {
      if (kept.kind === "keys" && kept.file.holds.kind === "keys")
        return kept.file.holds.keys.statement;
    }
    return undefined;
  }

  /** Takes what it is given in files that count, and says whether there was anything new. */
  #takeKeys(
    { rows }: LibraryStanding,
    readers: Readers,
    mayTake: (file: LibraryFile) => boolean,
  ): boolean {
    for (const [row, { counts }] of rows) {
      if (this.#rowKeys.has(row)) continue;
      for (const file of counts) {
        if (file.holds.kind !== "keys" || !mayTake(file)) continue;
        for (const [name, readerOf] of readers) {
          const at = `${file.digest}/${name}`;
          if (this.#opened.has(at)) continue;
          this.#opened.add(at);
          const reader = readerOf(file.holds.keys);
          if (reader === undefined) continue;
          for (const key of openLibraryRing(file.holds.keys, reader)) {
            if (!this.#lockKeys.has(key.id)) this.#offered.set(key.id, key);
          }
        }
      }
    }
    if (this.#offered.size === 0) return false;
    const named = libraryLockKeysNamed(this.#rows());
    let more = false;
    for (const [id, key] of this.#offered) {
      if (!named.has(id)) continue;
      this.#keepLockKey(key);
      more = true;
    }
    return more;
  }

  #keepLockKey(key: LibraryLockKey): void {
    this.#store.addSecret(this.#vault, `lock/${key.id}`, key.key);
    this.#lockKeys.set(key.id, key);
    this.#offered.delete(key.id);
  }

  // What it writes.

  #point(): ConnectLibraryListPoint {
    const { list } = this;
    if (list === undefined) throw new Error("This computer goes by no list.");
    const { digests, id } = list;
    return { id, entries: digests.length, last: digests.at(-1) ?? LIBRARY_FIRST };
  }

  #ownFiles(): ReadonlyArray<LibraryFile> {
    const files = this.#store.rows.get(this.row ?? "") ?? new Map<number, KeptLibraryFile>();
    return [...files]
      .sort(([one], [other]) => one - other)
      .flatMap(([, kept]) => (kept.kind === "shut" ? [] : [kept.file]));
  }

  #newest():
    | { readonly keys: ConnectLibraryKeyFile; readonly ring: ReadonlySet<string> }
    | undefined {
    const files = this.#store.rows.get(this.row ?? "");
    if (files === undefined || !this.isRowOwn) return undefined;
    for (const [, kept] of [...files].sort(([one], [other]) => other - one)) {
      if (kept.kind !== "keys" || kept.file.holds.kind !== "keys") continue;
      return { keys: kept.file.holds.keys, ring: kept.ring ?? new Set() };
    }
    return undefined;
  }

  plan(
    more: { readonly ends?: Ends; readonly earlier?: LibraryStanding | undefined } = {},
  ): LibraryKeyFilePlan | undefined {
    const standing = this.stand();
    const held = this.held();
    if (held === undefined) return undefined;
    const newest = this.#newest();
    const { earlier, ends } = more;
    return planLibraryKeyFile({
      held,
      standing,
      lockKeys: this.#lockKeyIds(),
      ...(newest === undefined ? {} : { newest }),
      ...(ends === undefined ? {} : { ends }),
      ...(earlier === undefined ? {} : { earlier }),
    });
  }

  /** What its newest key file says, to say once more with something added. */
  #again(): LibraryKeyFilePlan | undefined {
    const held = this.held();
    if (held === undefined) return undefined;
    const lockKeys = this.#lockKeyIds();
    const plan = planLibraryKeyFile({ held, standing: this.stand(), lockKeys });
    return plan === undefined ? undefined : { ...plan, lockKey: "same" };
  }

  /**
   * Begins a row: when the library is turned on, after each acceptance, and
   * after this computer's data was put back from a backup. Its statement comes
   * after every one of this acceptance that is known here, and after `above`.
   */
  beginRow(
    options: {
      readonly above?: number;
      readonly code?: LibraryCodeKeys;
      readonly earlier?: LibraryStanding | undefined;
    } = {},
  ): void {
    const own = this.#goesBy?.own;
    if (own === undefined) throw new Error("This computer goes by no list.");
    const { keys, secret } = makeLibraryRow();
    this.#noteStatements();
    const statement = Math.max(this.#statements.get(own) ?? 0, options.above ?? 0) + 1;
    this.#store.together(() => {
      // Nothing more goes into the row it had, so what never got there is written anew.
      const [unsent] = this.waiting();
      if (unsent !== undefined) this.takeBack(unsent);
      // Its keys are here before anything that names them is sent.
      this.#store.addSecret(this.#vault, `row/${keys.row}`, Buffer.from(secret, "utf8"));
      this.#rowKeys.set(keys.row, keys);
      this.#row = { row: keys.row, entry: own, statement };
      this.#store.write(NAMES.row, this.#row);
      this.#noteStatements();
      this.#standing = undefined;
      this.writeKeyFile({ code: options.code, earlier: options.earlier });
    });
  }

  /** So that none is used again, whatever becomes of its row. */
  #noteStatements(): void {
    const own = this.#goesBy?.own;
    const all = [...this.#rows(), ...(this.#row === undefined ? [] : [this.#row])];
    const highest = Math.max(
      0,
      ...all.flatMap(({ entry, statement }) => (entry === own ? [statement] : [])),
    );
    if (own === undefined || highest <= (this.#statements.get(own) ?? 0)) return;
    this.#statements.set(own, highest);
    this.#store.write(NAMES.statements, [...this.#statements]);
  }

  /** The number that the statement of its row has. */
  get statement(): number {
    return this.#row?.statement ?? 0;
  }

  /** Stops writing in its row, for good. What it read stays. */
  endRow(): void {
    this.#row = undefined;
    this.#store.write(NAMES.row, undefined);
    this.#standing = undefined;
  }

  /** Writes a key file when one is due, or whenever it has something of its own to say. */
  writeKeyFile(
    say: {
      readonly ends?: Ends;
      readonly leaving?: true;
      readonly code?: LibraryCodeKeys | undefined;
      readonly newCode?: LibraryCodeKeys;
      readonly earlier?: LibraryStanding | undefined;
    } = {},
  ): boolean {
    const own = this.#row;
    const keys = this.#rowKeys.get(own?.row ?? "");
    if (own === undefined || keys === undefined) return false;
    const planned = this.plan({ ...(say.ends && { ends: say.ends }), earlier: say.earlier });
    const hasMore = [say.ends, say.leaving, say.code, say.newCode].some(
      (each) => each !== undefined,
    );
    if (planned === undefined && !hasMore) return false;
    const plan = planned ?? this.#again();
    if (plan === undefined) return false;
    const { newCode } = say;
    const replaced =
      newCode === undefined
        ? []
        : plan.codes.map(({ signs }) => ({ signs, why: "replaced" as const }));
    const newest = this.#newest();
    const before = this.#lockKeys.get(newest?.keys.lockKey ?? "");
    const isNew = plan.lockKey === "new" || replaced.length > 0 || before === undefined;
    const lockKey = isNew ? makeLibraryLockKey() : before;
    const files = this.#ownFiles();
    const last = files.at(-1);
    const place = {
      row: own.row,
      number: (last?.number ?? 0) + 1,
      previous: last?.digest ?? LIBRARY_FIRST,
      previousKeys: pointOf(libraryExtentOf(files).keys),
    };
    const codes =
      newCode === undefined
        ? plan.codes
        : [
            {
              signs: newCode.signs.publicKey,
              receives: newCode.receives.publicKey,
              made: { row: own.row, number: place.number },
            },
          ];
    const code = say.code ?? newCode;
    const written = writeLibraryKeyFile({
      place,
      list: this.#point(),
      statement: this.#statement(own, keys),
      says: { ...plan, codes, codesGone: [...plan.codesGone, ...replaced] },
      ...(say.leaving === undefined ? {} : { leaving: say.leaving }),
      lockKey,
      lockKeys: [...this.#lockKeys.values()],
      writes: keys.writes,
      ...(code === undefined ? {} : { code: code.signs }),
    });
    const { digest, keys: told, ring, stored } = written;
    this.#store.together(() => {
      if (isNew) this.#keepLockKey(lockKey);
      this.#put(place, {
        kind: "keys",
        file: {
          number: place.number,
          previous: place.previous,
          digest,
          list: told.list,
          holds: { kind: "keys", keys: told, code: code?.signs.publicKey },
        },
        stored,
        ring,
        sent: false,
      });
    });
    return true;
  }

  #statement({ entry, row, statement: number }: OwnRow, keys: LibraryRowKeys) {
    const said = this.#statementOf(row);
    if (said !== undefined) return said;
    const statement = {
      entry,
      number,
      writingKey: keys.writes.publicKey,
      receivingKey: keys.receives.publicKey,
    } as Omit<ConnectLibraryStatement, "signature">;
    return {
      ...statement,
      signature: this.#identity.sign(libraryStatementText(statement)),
    } as ConnectLibraryStatement;
  }

  /** Every key file that is due before anything else, and with `soon` also what could wait. */
  writeDue(soon = true): void {
    for (let round = 0; round < KEY_FILES_AT_ONCE; round += 1) {
      const plan = this.plan();
      if (plan === undefined || (plan.when === "soon" && !soon)) return;
      this.writeKeyFile();
    }
  }

  // What is not here.

  /**
   * The places of each row that something should be at and is not, or does not
   * open and never will. `heads` are the rows of computers that it knows, with
   * the furthest place that the service has of each.
   */
  gaps(heads: Iterable<Place>): ReadonlyMap<string, ReadonlyArray<LibraryGap>> {
    const found = new Map<string, ReadonlyArray<LibraryGap>>();
    for (const [row, { missing }] of this.stand().rows) {
      const broken = [...(this.#store.rows.get(row) ?? [])].flatMap(([number, kept]) =>
        kept.kind === "shut" && kept.why === "broken" ? [{ from: number, to: number }] : [],
      );
      if (missing.length > 0 || broken.length > 0) found.set(row, [...missing, ...broken]);
    }
    // Before one key file of a row is here, nothing in it can be told from a forgery.
    for (const { number, row } of heads) {
      const hasKeys = this.#writingKeyOf(row) !== undefined;
      if (!hasKeys && number > 0 && !this.#gone.has(row)) found.set(row, [{ from: 1, to: number }]);
    }
    return found;
  }

  /**
   * The places in each row of files that are here without what they hold, which
   * is to be here: changes that sync never heard of and waits for, and the
   * rest, such as the bytes of a piece. One that somebody deleted for good does
   * not come again.
   */
  lost(): {
    readonly changes: ReadonlyMap<string, ReadonlyArray<LibraryGap>>;
    readonly others: ReadonlyMap<string, ReadonlyArray<LibraryGap>>;
  } {
    const standing = this.stand();
    const isDeleted = libraryDeleted(standing);
    const changes = new Map<string, LibraryGap[]>();
    const others = new Map<string, LibraryGap[]>();
    for (const [row, { counts }] of standing.rows) {
      for (const file of counts) {
        const place = { row, number: file.number };
        const kept = this.#store.file(row, file.number);
        if (kept?.kind !== "locked" || !kept.sent || isDeleted(row, file)) continue;
        if (!this.#wants(place, kept) || !this.#lacks(place, kept)) continue;
        const lost = this.isUnheard(place, kept) ? changes : others;
        const gaps = lost.get(row) ?? [];
        lost.set(row, gaps);
        gaps.push({ from: file.number, to: file.number });
      }
    }
    return { changes, others };
  }

  #lacks({ row }: Place, { encloses, file, forgotten }: KeptLockedFile): boolean {
    if (encloses?.kind !== "piece") return forgotten === true;
    return this.#pieces.lacks({ row, digest: file.digest }, encloses);
  }

  // The computers whose word it goes on without the rest of the list for.

  waitsFor(): "list" | "key-file" | undefined {
    const goesOn = new Map(this.#store.read<ReadonlyArray<[string, number]>>(NAMES.goesOn));
    return libraryMustWaitFor({ standing: this.stand(), plan: this.plan(), goesOn });
  }

  /** The person lets it go on, for as much of the list as is named by now. */
  goOn(): void {
    const named = [...this.stand().rows].flatMap(([row, { ahead }]) =>
      ahead > 0 ? [[row, ahead] as const] : [],
    );
    this.#store.write(NAMES.goesOn, named);
  }

  /** Signs one change into its row. */
  write(input: {
    readonly queueId: string;
    readonly displayName: string;
    readonly build: (origin: LibraryEntry["origin"]) => LibraryEntry;
  }): Wrote {
    const { build, displayName, queueId } = input;
    return this.#add({
      queueId,
      says: ({ number, publicKey, row }) => {
        const origin = { instanceId: row, sequence: number, publicKey, displayName };
        const entry = build(origin as LibraryEntry["origin"]);
        return {
          format: CONNECT_LIBRARY_FILE_FORMAT,
          entry: withoutStopped(entry, this.stand()),
        };
      },
    });
  }

  /**
   * Signs what a version shows into its row, or a piece of that, which is kept
   * here already. `unread` where the disk gives back something else by now:
   * its row could not go on past a place that it cannot send.
   */
  enclose(what: LibraryEnclosing): Wrote | "unread" {
    const { data, ...says } = "data" in what ? what : { ...what, data: undefined };
    const wrote = this.#add({
      data,
      says: () => ({ format: CONNECT_LIBRARY_ENCLOSURE_FORMAT, ...says }),
    });
    if (typeof wrote === "string" || data === undefined) return wrote;
    const place = { row: this.row ?? "", number: wrote.number };
    const kept = this.#store.file(place.row, place.number);
    if (kept?.kind !== "locked" || this.#signed(place, kept) === undefined) {
      this.takeBack(place);
      return "unread";
    }
    // Its own row is compared with what is here as every other is.
    this.#keepPiece(place, kept, { data });
    return wrote;
  }

  /**
   * Signs a note into its row that these files of an artifact are deleted for
   * good. A place that has another file by now is left out, and the answer is
   * `nothing` when that leaves none.
   */
  writeNote({
    artifact,
    files,
    queueId,
  }: {
    readonly queueId: string;
    readonly artifact: ConnectLibraryNote["artifact"];
    readonly files: ReadonlyArray<LibraryGoneFile>;
  }): Wrote | "nothing" {
    const named = files.flatMap(({ digest, ...file }) =>
      this.heldAt({ ...file, digest }) === undefined ? [] : [file],
    );
    if (named.length === 0) return "nothing";
    const gone = { artifact, files: named };
    return this.#add({ queueId, says: () => ({ format: CONNECT_LIBRARY_FILE_FORMAT, gone }) });
  }

  /** That very file, where it is the one that is held at its place. */
  heldAt({ digest, number, row }: LibraryFilePoint): KeptLockedFile | undefined {
    const kept = this.#store.file(row, number);
    return kept?.kind === "locked" && kept.file.digest === digest ? kept : undefined;
  }

  /** The digest of the text of that very file, as the service handed it out. */
  textDigestIn({ digest, number, row }: LibraryFilePoint, bytes: Uint8Array): string | undefined {
    const { kept, signed } = this.#readFile({ row, number }, "locked", bytes) ?? {};
    if (kept?.kind !== "locked" || kept.file.digest !== digest || signed === undefined) {
      return undefined;
    }
    return kept.textDigest ?? libraryTextDigest(signed.text);
  }

  /** The notes that count, each with the files that it says are deleted for good. */
  notes(): ReadonlyArray<
    Place & { readonly gone: ReadonlyArray<LibraryFilePoint>; readonly isOwn: boolean }
  > {
    const own = this.own?.member;
    const members = new Map(this.#rows().map(({ member, row }) => [row, member]));
    return [...this.stand().rows].flatMap(([row, { counts }]) =>
      counts.flatMap(({ holds, number }) => {
        if (holds.kind !== "note") return [];
        return [{ row, number, gone: holds.gone, isOwn: members.get(row) === own }];
      }),
    );
  }

  /** What a note says, for a computer that says it once more. */
  noteAt({ number, row }: Place):
    | {
        readonly artifact: ConnectLibraryNote["artifact"];
        readonly files: ReadonlyArray<LibraryGoneFile>;
      }
    | undefined {
    const kept = this.#store.file(row, number);
    const signed = this.#store.signed(row, number);
    if (kept?.kind !== "locked" || kept.file.holds.kind !== "note") return undefined;
    const text = signed === undefined ? undefined : decodeConnectLibraryLockedText(signed.text);
    if (text === undefined || !("gone" in text)) return undefined;
    // Each file's digest is worked out from what the note says of it, in the same order.
    const digests = kept.file.holds.gone.map(({ digest }) => digest);
    const files = text.gone.files.flatMap((file, at) => {
      const digest = digests[at];
      return digest === undefined ? [] : [{ ...file, digest }];
    });
    return { artifact: text.gone.artifact, files };
  }

  /**
   * Signs a file into its row, or answers why it has to wait. What was signed
   * is kept before anybody sees it, so there is never another for that place.
   */
  #add(input: {
    readonly says: (place: Place & { readonly publicKey: string }) => object;
    /** What follows the text of a piece. */
    readonly data?: Uint8Array | undefined;
    readonly queueId?: string;
  }): Wrote {
    const { data, queueId, says } = input;
    const row = this.row ?? "";
    const keys = this.#rowKeys.get(row);
    const held = this.held();
    if (keys === undefined || held === undefined || !this.isRowOwn) return "key-file";
    const waits = this.waitsFor();
    if (waits !== undefined) return waits;
    const lockKey = this.#lockKeys.get(this.#newest()?.keys.lockKey ?? "");
    const last = this.#ownFiles().at(-1);
    if (lockKey === undefined || last === undefined) return "key-file";
    const number = last.number + 1;
    const text = {
      row,
      number,
      previous: last.digest,
      list: this.#point(),
      seen: librarySeenOf({ held, standing: this.stand(), row }),
      ...says({ row, number, publicKey: keys.writes.publicKey }),
    } as ConnectLibraryLockedText;
    const locked = lockLibraryFile({ text, data, lockKey, writes: keys.writes });
    if (locked === undefined) return "too-large";
    this.#put(
      { row, number },
      {
        kind: "locked",
        file: libraryLockedFileOf(locked).file,
        lockKey: lockKey.id,
        sent: false,
        size: locked.bytes.byteLength,
        ...(queueId === undefined ? {} : { queueId }),
        ...toldOf(text, locked),
      },
      { signed: locked },
    );
    return { number };
  }

  /** Where in its row it wrote what was asked for by this name. */
  written(queueId: string): { readonly number: number; readonly sent: boolean } | undefined {
    for (const [number, kept] of this.#store.rows.get(this.row ?? "") ?? []) {
      if (kept.kind === "locked" && kept.queueId === queueId) return { number, sent: kept.sent };
    }
    return undefined;
  }

  // What it sends.

  /** What it wrote and the service does not have yet, first to last. */
  waiting(): ReadonlyArray<Place> {
    const row = this.row ?? "";
    return [...(this.#store.rows.get(row) ?? [])]
      .filter(([, kept]) => kept.kind !== "shut" && !kept.sent)
      .map(([number]) => ({ row, number }))
      .sort((one, other) => one.number - other.number);
  }

  /**
   * One file as it is sent. One that was signed before somebody went is locked
   * with the key from after that, as whoever went may have the one it had.
   */
  outgoing({ number, row }: Place): LibraryOutgoing | undefined {
    const kept = this.#store.file(row, number);
    if (kept === undefined || kept.kind === "shut") return undefined;
    if (kept.kind === "keys") {
      const { stored } = kept;
      return { row, number, kind: "keys", bytes: Buffer.from(JSON.stringify(stored), "utf8") };
    }
    const signed = this.#signed({ row, number }, kept);
    const now = row === this.row && !kept.sent ? this.#newest()?.keys.lockKey : undefined;
    const lockKey = this.#lockKeys.get(now ?? kept.lockKey);
    if (signed === undefined || lockKey === undefined) return undefined;
    const bytes = lockSignedLibraryText({ place: { row, number }, ...signed, lockKey });
    if (bytes === undefined) return undefined;
    if (lockKey.id !== kept.lockKey)
      this.#put({ row, number }, { ...kept, lockKey: lockKey.id }, { signed });
    return { row, number, kind: kept.file.holds.kind === "note" ? "note" : "change", bytes };
  }

  /** All that was signed at a place, with the bytes that follow it, as far as it is here. */
  #signed({ number, row }: Place, kept: KeptLockedFile): LibrarySignedText | undefined {
    const signed = this.#store.signed(row, number);
    if (signed === undefined || kept.encloses?.kind !== "piece") return signed;
    const data = this.#pieces.read(row, kept.encloses);
    if (data === undefined) return undefined;
    // It lay on the disk apart from the text, and only what was signed may go out as that.
    const isWhole = isLibraryTextOf({ row, ...kept.file }, libraryTextDigest(signed.text, data));
    return isWhole ? { ...signed, data } : undefined;
  }

  setSent({ number, row }: Place, sent: boolean): void {
    this.#store.setSent(row, number, sent);
  }

  /**
   * One of its own that another computer says is deleted had got there, also
   * where the answer to that was lost: nobody else could name it by its digest
   * before. The service itself says of the place only that a file was deleted
   * there, and not which. Its own notes in this row wait behind such a file.
   */
  learnWhatArrived(): void {
    const waiting = this.waiting();
    if (waiting.length === 0) return;
    const gone = this.notes().flatMap((note) => (note.row === this.row ? [] : note.gone));
    for (const { number, row } of waiting) {
      const kept = this.#store.file(row, number);
      const digest = kept === undefined || kept.kind === "shut" ? undefined : kept.file.digest;
      const isNamed = gone.some(
        (file) => file.digest === digest && file.row === row && file.number === number,
      );
      if (isNamed) this.setSent({ row, number }, true);
    }
  }

  /**
   * Takes back what it signed at that place and after it, which the service
   * said for certain that it does not have. What was asked for is written again.
   * Nobody ever had any of it, so this computer had not come so far either: it
   * would wait for it, if its row ends before that.
   */
  takeBack({ number, row }: Place): void {
    const after = [...(this.#store.rows.get(row) ?? [])].filter(([each]) => each >= number);
    if (row !== this.row || after.some(([, kept]) => kept.kind === "shut" || kept.sent)) return;
    this.#store.together(() => {
      for (const [each] of after) this.#store.forget(row, each);
      this.#read = new Map(this.#read).set(row, libraryExtentBefore(this.extent(row), number));
      this.#store.write(NAMES.read, [...this.#read]);
    });
    this.#rowMemo.delete(row);
    this.#standing = undefined;
  }

  /**
   * Whether its own data was put back from a backup: it ends before the newest
   * file of its own that may have been sent.
   */
  isPutBack(mark: Place | undefined): boolean {
    if (mark === undefined || this.#gone.has(mark.row)) return false;
    return this.#store.last(mark.row) < mark.number;
  }

  /**
   * The files of a row that this computer holds and may hand back: all that it
   * sent in its own, and of another's those that count and were not deleted.
   */
  mayHandBack(row: string): ReadonlyArray<number> {
    if (row === this.row) {
      return [...(this.#store.rows.get(row) ?? [])]
        .flatMap(([number, kept]) => (kept.kind !== "shut" && kept.sent ? [number] : []))
        .sort((one, other) => one - other);
    }
    const standing = this.stand();
    const isDeleted = libraryDeleted(standing);
    return (standing.rows.get(row)?.counts ?? []).flatMap((file) =>
      isDeleted(row, file) ? [] : [file.number],
    );
  }

  // Taking a computer off, and going itself.

  endsFor(member: string): ReturnType<typeof libraryEndsOf> {
    const acceptance = this.acceptanceNow(member);
    const held = this.held();
    if (acceptance === undefined || held === undefined || !this.isRowOwn) return undefined;
    const lockKeys = this.#lockKeyIds();
    return libraryEndsOf({ held, standing: this.stand(), lockKeys, acceptance });
  }

  /** The first half of taking another off. Stopping here changes nothing. */
  setEnds(ends: Ends): void {
    this.writeKeyFile({ ends });
  }

  // The recovery code.

  /** Whether a code that stands would bring back what this one has. */
  isReachedByCode(isThere: (row: string, number: number) => boolean): boolean {
    const held = this.held();
    if (held === undefined) return false;
    const rows = this.#rows(isThere);
    const lists = [...this.#lists.values()];
    return this.stand().codes.some(({ signs }) =>
      libraryCodeReaches({ held: { ...held, rows }, lists, signs }),
    );
  }

  /**
   * Reads the library as the code opens it. Answers which computers the person
   * has to be asked about, or nothing for a code that no file was made with.
   */
  async readWithCode(
    code: LibraryCodeKeys,
    hadAfterwards: ReadonlySet<string>,
  ): Promise<
    | { readonly asks: ReadonlyArray<LibraryQuestion>; readonly standing: LibraryStanding }
    | undefined
  > {
    const signs = code.signs.publicKey;
    for (;;) {
      const lists = [...this.#lists.values()];
      const found = libraryByCode({ signs, lists, rows: this.#rows(), hadAfterwards });
      if (found === undefined) return undefined;
      const reader = [`code/${signs}`, () => ({ code })] as const;
      if (!this.#takeKeys(found.standing, [...this.#readers(), reader], () => true)) return found;
      await this.openMore();
    }
  }

  /** Begins its row with what the code opened, which it says beside its own signature. */
  recover(code: LibraryCodeKeys, earlier: LibraryStanding): void {
    this.#store.together(() => {
      this.know(earlier.knows);
      this.beginRow({ code, earlier });
    });
  }

  // Rows that are over.

  isGone = (row: string): boolean => this.#gone.has(row);

  /** Says that rows are over, signed with the host identity key. */
  sayOver(rows: ConnectLibraryOverText["rows"], at: string): ConnectLibraryOver {
    if (this.#goesBy === undefined) throw new Error("This computer goes by no list.");
    const over = {
      format: "octant.library-over/1",
      list: this.#goesBy.list,
      by: this.#goesBy.own,
      rows,
      at,
    } as ConnectLibraryOverText;
    const digest = libraryDigestOf(encodeConnectLibraryOverText(over));
    return {
      over,
      signature: this.#identity.sign(libraryOverText(digest)) as ConnectLibraryOver["signature"],
    };
  }

  /** Whose word it is that rows are over, where it is one that counts here. */
  overBy({ over, signature }: ConnectLibraryOver): LibraryAcceptance | undefined {
    const by = this.list?.id === over.list ? this.list.computers.get(over.by) : undefined;
    if (by === undefined || by.off !== undefined || !this.#knows.has(by.entry)) return undefined;
    const payload = libraryOverText(libraryDigestOf(encodeConnectLibraryOverText(over)));
    return verifySignature({ payload, signature, publicKey: by.publicKey }) ? by : undefined;
  }

  /** Takes nothing more from these rows, and lets go of what is held of them. */
  goWithout(rows: Iterable<string>): void {
    this.#store.together(() => {
      this.#noteStatements();
      for (const row of rows) {
        this.#gone.add(row);
        for (const number of this.#store.rows.get(row)?.keys() ?? []) {
          this.#store.forget(row, number);
        }
        this.#rowMemo.delete(row);
        if (row === this.row) this.endRow();
      }
      this.#store.write(NAMES.gone, [...this.#gone]);
    });
    this.#standing = undefined;
  }

  knows = (entry: string): boolean => this.#knows.has(entry);
  extent = (row: string): LibraryExtent => this.#read.get(row) ?? LIBRARY_NOTHING;
}

const pointOf = ({ digest, number }: { readonly digest: string; readonly number: number }) => ({
  digest,
  number,
});

/** What an open file holds, for whoever does not open it again. A note stands for itself. */
function toldOf(
  text: ConnectLibraryLockedText,
  signed: LibrarySignedText,
): Pick<KeptLockedFile, "about" | "encloses" | "textDigest"> {
  if ("gone" in text) return {};
  if ("shows" in text) return { encloses: { kind: "shows", ...text.shows } };
  if ("piece" in text) {
    // The bytes that are part of its digest are not kept with it.
    const textDigest = libraryTextDigest(signed.text, signed.data);
    return { encloses: { kind: "piece", ...text.piece }, textDigest };
  }
  const { entry } = text;
  return {
    about: {
      kind: entry.kind,
      canvasId: entry.artifact.canvasId,
      name: entry.origin.displayName,
      ...("bundle" in entry ? { versionId: String(entry.bundle.octant.versionId) } : {}),
      ...("after" in entry ? { after: entry.after } : {}),
    },
  };
}

/** Nobody is to wait for a file of a row that goes no further, or that is no row here. */
function withoutStopped(entry: LibraryEntry, { rows }: LibraryStanding): LibraryEntry {
  if (!("after" in entry)) return entry;
  const isGoing = (row: string) => rows.get(row)?.reach.kind === "whole";
  return { ...entry, after: entry.after.filter(({ instanceId }) => isGoing(instanceId)) };
}
