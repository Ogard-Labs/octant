import {
  CONNECT_LIBRARY_MAX_FILE_BYTES,
  type ConnectLibraryKeyFile,
} from "@octant/contracts/connect-library";
import {
  CONNECT_LIBRARY_PART_HEAD_BYTES,
  type ConnectLibraryDropRequest,
  type ConnectLibraryListCopy,
  type ConnectLibraryNotTakenWhy,
  type ConnectLibraryOver,
  type ConnectLibrarySentKind,
  type ConnectLibraryState,
  encodeConnectLibraryOverText,
  encodeConnectLibraryPartHead,
} from "@octant/contracts/connect-library-store";
import type { ConnectRefusalKind } from "@octant/contracts/octant-connect";
import { libraryFileBytes, libraryOverText } from "@octant/domain/connect-library-forms";
import { readLibraryKeyFile } from "@octant/domain/connect-library-key-file";
import { libraryRightsOf, type LibraryRowFacts } from "@octant/domain/connect-library-rights";
import {
  type LibraryAcceptance,
  type LibraryList,
  libraryListOf,
  libraryListPoint,
} from "@octant/domain/connect-library-rows";
import { keyFingerprint, sha256Hex, signatureHolds } from "./keys.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";
import type {
  LibraryFact,
  LibraryRecords,
  StoredLibraryFile,
  StoredLibraryRow,
} from "./libraryRecords.ts";
import type { Clock } from "./limits.ts";
import { type ConnectStore, readStoredCircle, type StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
export const LIBRARY_MOST_FILES = 200_000;
/** Those that were dropped keep their places, so there is a most of these too. */
const MOST_PLACES = 1_000_000;
/**
 * What key files and notes may take when nothing else fits any more. One
 * computer has a part of it, so a stolen one uses up no more than that.
 */
const NEEDED_OF_ONE = { bytes: 16 * MIB, files: 5_000 } as const;
const NEEDED_OF_ALL = { bytes: 128 * MIB, files: 40_000 } as const;
/** Rows that a computer begins in the time that it is in once. It takes a restore or a deletion to begin another. */
const ROWS_PER_ACCEPTANCE = 50;
const ROWS_PER_ACCOUNT = 1_000;
/** Rows that are over and never were here, as somebody says after a restore. */
const MOST_OVER = 10_000;
/** How far past the newest file somebody may hand back one, where those between are lost for good. */
const HANDED_BACK_AHEAD = 10_000;
/** What stays free on the disk for all else here, and a part of it that only key files and notes use. */
const DISK_KEPT_FREE = 1024 * MIB;
const DISK_LAST = 256 * MIB;
/** About how much one answer brings. One file always fits. */
const ANSWER_BYTES = 8 * MIB;
const ANSWER_FILES = 2_000;
const PIECE_BYTES = 256 * 1024;
const REMOVED_AT_ONCE = 32;
export const LIBRARY_ORDER_MS = 7 * 24 * 60 * 60 * 1000;
/** The eight characters that every locked file starts with. */
const LOCKED_MARK = Buffer.from("octlib/1", "ascii");

type Refused = { readonly status: "refused"; readonly kind: ConnectRefusalKind };
type NotTaken = { readonly status: "not-taken"; readonly why: ConnectLibraryNotTakenWhy };
type Done = { readonly status: "done" };
const DONE: Done = { status: "done" };
const refused = (kind: ConnectRefusalKind): Refused => ({ status: "refused", kind });
const notTaken = (why: ConnectLibraryNotTakenWhy): NotTaken => ({ status: "not-taken", why });
const iso = (at: number) => new Date(at).toISOString();

/** A computer that is in, by its acceptance on the list that stands. */
interface Asker {
  readonly accountId: string;
  readonly own: LibraryAcceptance;
  readonly list: LibraryList;
}

interface Sent {
  readonly row: string;
  readonly number: number;
  readonly kind: ConnectLibrarySentKind;
}

type Target = Parameters<LibraryRecords["put"]>[0]["row"];

/** What a sign-in showed of who asks: the server's code, or a passkey and the computer that added it. */
export type LibraryProof = "server" | { readonly passkeyAddedBy: string };

/**
 * Keeps the rows of each account's artifact library and hands them out. It
 * opens none of them. What it checks keeps strangers from filling or emptying
 * an account; which files count, every computer decides for itself.
 */
export class Library {
  readonly #store: ConnectStore;
  readonly #records: LibraryRecords;
  readonly #changed: (accountId: string) => void;
  /** The last thing that each account's library was asked to do, which the next one waits for. */
  readonly #turns = new Map<string, Promise<unknown>>();

  constructor(options: {
    readonly store: ConnectStore;
    /** The account's computers are told that there is something new. */
    readonly changed: (accountId: string) => void;
  }) {
    this.#store = options.store;
    this.#records = options.store.library;
    this.#changed = options.changed;
  }

  /** Whatever writes goes one at a time for each account, so what one checked still holds as it writes. */
  async #inTurn<A>(accountId: string, act: () => Promise<A>): Promise<A> {
    const turn = (this.#turns.get(accountId) ?? Promise.resolve()).then(act, act);
    this.#turns.set(accountId, turn);
    try {
      return await turn;
    } finally {
      if (this.#turns.get(accountId) === turn) this.#turns.delete(accountId);
    }
  }

  // Who asks.

  #asker({ accountId, memberKey }: StoredEntry): Asker | undefined {
    const stands = this.#store.standingCircle(accountId);
    if (memberKey === undefined || stands === undefined) return undefined;
    const list = libraryListOf(readStoredCircle(stands), keyFingerprint);
    const own = [...list.computers.values()].find(
      ({ member, off }) => member === memberKey && off === undefined,
    );
    return own === undefined ? undefined : { accountId, own, list };
  }

  /** Every list of the account in the order they last stood, with the one that stands last. */
  #lists(accountId: string): ReadonlyArray<LibraryList> {
    return this.#store
      .circlesOf(accountId)
      .map((circle) => libraryListOf(readStoredCircle(circle), keyFingerprint));
  }

  #rights(accountId: string, entry: string, more?: LibraryRowFacts): ReadonlySet<string> {
    const facts = this.#records.facts(accountId);
    const rows = more === undefined ? facts : [...facts, more];
    return libraryRightsOf({ lists: this.#lists(accountId), rows }, entry);
  }

  /**
   * What reading every list and working out a right takes, as if so many bytes
   * had been sent. It grows with what an account's own computers put there, so
   * it slows that account and nobody else.
   */
  effort(accountId: string): number {
    const facts = this.#records.countFacts(accountId);
    return this.#store.circlesLength(accountId) * 16 + facts * 1024;
  }

  // Reading.

  state(asking: StoredEntry): ConnectLibraryState | Refused {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const { accountId } = asker;
    const { eachBytes, takes } = this.#records.rules();
    const { bytes, files } = this.#records.space(accountId);
    const order = this.#records.order(accountId);
    return {
      status: "ok",
      takes,
      space: { bytes, mostBytes: eachBytes, files, mostFiles: LIBRARY_MOST_FILES },
      rows: this.#records
        .rows(accountId)
        .map(({ entry, list, newest, places, row, sentAt, statement }) => {
          const head = { row, list, entry, statement, newest, empty: newest - places };
          return { ...head, sentAt: iso(sentAt) } as ConnectLibraryState["rows"][number];
        }),
      over: this.#records.over(accountId),
      ...(order === undefined
        ? {}
        : { goesAt: iso(order.dueAt) as NonNullable<ConnectLibraryState["goesAt"]> }),
    };
  }

  list(asking: StoredEntry, id: string): ConnectLibraryListCopy | Refused {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const found = this.#store.circleNamed(id);
    return found?.accountId === asker.accountId
      ? { status: "ok", entries: [...found.entries] }
      : refused("not-found");
  }

  /** The files of a row past a place, a piece at a time. */
  files(
    asking: StoredEntry,
    row: string,
    after: number,
  ): { readonly status: "ok"; readonly pieces: AsyncGenerator<Uint8Array> } | Refused {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const held = this.#records.row(row);
    if (held === undefined || held.accountId !== asker.accountId) return refused("not-found");
    return { status: "ok", pieces: this.#pieces(held, after) };
  }

  async *#pieces({ accountId, row }: StoredLibraryRow, after: number): AsyncGenerator<Uint8Array> {
    let sent = 0;
    let last = after;
    const found = this.#records.filesAfter(row, after, ANSWER_FILES);
    for (const { bytes, kind, number } of found) {
      if (sent > 0 && sent + bytes > ANSWER_BYTES) {
        yield encodeConnectLibraryPartHead("more", last);
        return;
      }
      sent += bytes + CONNECT_LIBRARY_PART_HEAD_BYTES;
      last = number;
      if (kind === "dropped") {
        yield encodeConnectLibraryPartHead("dropped", number);
        continue;
      }
      const pieces = this.#records.disk.pieces({ accountId, row, number }, bytes, PIECE_BYTES);
      let first: IteratorResult<Uint8Array>;
      try {
        first = await pieces.next();
      } catch {
        // Dropped meanwhile, or lost. It is as if nobody had sent it, until the disk is looked over.
        continue;
      }
      if (first.done === true) continue;
      yield encodeConnectLibraryPartHead(kind === "keys" ? "keys" : "locked", number, bytes);
      yield first.value;
      yield* pieces;
    }
    yield encodeConnectLibraryPartHead(found.length < ANSWER_FILES ? "end" : "more", last);
  }

  // Adding.

  /**
   * Asked before the bytes come, so that nothing is read that cannot be kept.
   * Answers what checking them will take.
   */
  mayAdd(
    asking: StoredEntry,
    sent: Sent,
    bytes: number,
  ): { readonly status: "may"; readonly effort: number } | Refused | NotTaken {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const why = this.#whyNoRoom(asker, sent, bytes);
    if (why !== undefined) return why;
    const isSimple = sent.kind !== "keys" && this.#records.row(sent.row)?.entry === asker.own.entry;
    const effort = isSimple ? 0 : this.effort(asker.accountId);
    // A key file is read as JSON, checked against its form, and its signatures too.
    return { status: "may", effort: effort + (sent.kind === "keys" ? bytes * 10 : 0) };
  }

  #whyNoRoom({ accountId, own }: Asker, { kind, row }: Sent, bytes: number): NotTaken | undefined {
    if (this.#records.isOver(row)) return notTaken("over");
    const { allBytes, eachBytes, takes } = this.#records.rules();
    const space = this.#records.space(accountId);
    // Where it was never offered, nothing is begun.
    if (!takes && (kind === "change" || space.places === 0)) return notTaken("off");
    const free = this.#records.disk.free() - bytes;
    if (space.places >= MOST_PLACES || free < DISK_LAST) return notTaken("full");
    const fits =
      space.bytes + bytes <= eachBytes &&
      space.files < LIBRARY_MOST_FILES &&
      this.#records.spaceOfAll().bytes + bytes <= allBytes &&
      free >= DISK_KEPT_FREE;
    if (fits) return undefined;
    if (kind === "change") return notTaken("full");
    const { all, own: ofOwn } = this.#records.needed(accountId, own.entry);
    const isLeft =
      ofOwn.bytes + bytes <= NEEDED_OF_ONE.bytes &&
      ofOwn.files < NEEDED_OF_ONE.files &&
      all.bytes + bytes <= NEEDED_OF_ALL.bytes &&
      all.files < NEEDED_OF_ALL.files;
    return isLeft ? undefined : notTaken("full");
  }

  add(asking: StoredEntry, sent: Sent, bytes: Uint8Array): Promise<Done | Refused | NotTaken> {
    return this.#inTurn(asking.accountId, async () => {
      const { kind, number, row } = sent;
      const asker = this.#asker(asking);
      if (asker === undefined) return refused("not-allowed");
      const noRoom = this.#whyNoRoom(asker, sent, bytes.byteLength);
      if (noRoom !== undefined) return noRoom;
      const { accountId } = asker;
      const held = this.#records.row(row);
      if (held !== undefined && held.accountId !== accountId) return refused("not-allowed");
      const read = kind === "keys" ? this.#readKeys(accountId, sent, bytes) : undefined;
      if (read !== undefined && "status" in read) return read;
      if (read === undefined && !isLockedFile(bytes)) return notTaken("broken");
      const target: Target | undefined = held ?? read?.target;
      if (target === undefined) return notTaken("not-next");
      // A row has one statement, whoever hands in a file of it.
      const says = read?.target ?? target;
      const isOfRow =
        says.entry === target.entry &&
        says.statement === target.statement &&
        says.list === target.list;
      if (!isOfRow) return notTaken("broken");
      const facts = read?.facts ?? [];
      const byOwn = target.entry === asker.own.entry;
      const why = byOwn
        ? await this.#whyNotNext(target, held, number)
        : await this.#whyNotBack(asker, target, held, number, facts);
      if (why !== undefined) return why;
      await this.#records.disk.write({ accountId, row, number }, bytes);
      const size = bytes.byteLength;
      this.#records.put({ row: target, number, kind, byOwn, bytes: size, facts });
      this.#changed(accountId);
      return DONE;
    });
  }

  /** A key file and what it says, once it is right and names a list and an acceptance held here. */
  #readKeys(
    accountId: string,
    { number, row }: Sent,
    bytes: Uint8Array,
  ): { readonly target: Target; readonly facts: ReadonlyArray<LibraryFact> } | NotTaken {
    let stored: unknown;
    try {
      stored = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return notTaken("broken");
    }
    const lists = this.#lists(accountId);
    const accepted = new Map(lists.flatMap(({ computers }) => [...computers]));
    const read = readLibraryKeyFile(
      stored,
      { row, number },
      LIBRARY_KEY_FILE_CRYPTO,
      (entry) => accepted.get(entry)?.publicKey,
    );
    if (read.kind === "broken") return notTaken("broken");
    if (read.kind === "unknown-computer") return notTaken("not-next");
    const { list: point, statement } = read.keys;
    const list = lists.find(({ id }) => id === point.id);
    // It names the list that its own statement is for, and no more of it than there is.
    const isHeld =
      list !== undefined &&
      list.computers.has(statement.entry) &&
      libraryListPoint(list, point) === "held";
    if (!isHeld) return notTaken("not-next");
    const { holds } = read.file;
    const code = holds.kind === "keys" ? holds.code : undefined;
    return {
      target: {
        row,
        accountId,
        list: point.id,
        entry: statement.entry,
        statement: statement.number,
      },
      // One that never was on a list here cannot ask for anything.
      facts: factsOf(read.keys, code).filter(
        ({ kind, what }) => kind !== "gives" || accepted.has(what),
      ),
    };
  }

  /** Why its own computer may not put a file there, or nothing. */
  async #whyNotNext(
    { accountId, entry, row, statement }: Target,
    held: StoredLibraryRow | undefined,
    number: number,
  ): Promise<NotTaken | undefined> {
    if (held === undefined) {
      const others = this.#records.statementsOf(accountId, entry);
      const isLast = others.every((other) => other < statement);
      if (number !== 1 || !isLast) return notTaken("not-next");
      const isFull =
        others.length >= ROWS_PER_ACCEPTANCE ||
        this.#records.rows(accountId).length >= ROWS_PER_ACCOUNT;
      return isFull ? notTaken("full") : undefined;
    }
    if (number > held.newest + 1) return notTaken("not-next");
    const file = this.#records.file(row, number);
    // What somebody else handed back for it gives way to its own.
    const isIts = file !== undefined && (file.byOwn || file.kind === "dropped");
    return isIts && (await this.#isFilled(held, file)) ? notTaken("taken") : undefined;
  }

  /** Why another computer may not hand back a file there, or nothing. */
  async #whyNotBack(
    { accountId, own }: Asker,
    { entry, row }: Target,
    held: StoredLibraryRow | undefined,
    number: number,
    facts: ReadonlyArray<LibraryFact>,
  ): Promise<Refused | NotTaken | undefined> {
    // What it hands in may be the only thing here that says that it has a right.
    const said = facts.length === 0 ? undefined : { row, entry, ...asFacts(facts) };
    if (!this.#rights(accountId, own.entry, said).has(row)) return refused("not-allowed");
    if (number > (held?.newest ?? 0) + HANDED_BACK_AHEAD) return notTaken("not-next");
    if (held === undefined && this.#records.rows(accountId).length >= ROWS_PER_ACCOUNT) {
      return notTaken("full");
    }
    const file = this.#records.file(row, number);
    const isTaken = held !== undefined && file !== undefined && (await this.#isFilled(held, file));
    return isTaken ? notTaken("taken") : undefined;
  }

  /** One whose bytes are lost is an empty place, whatever is known of it. */
  async #isFilled(
    { accountId, row }: StoredLibraryRow,
    { bytes, kind, number }: StoredLibraryFile,
  ): Promise<boolean> {
    return kind === "dropped" || (await this.#records.disk.has({ accountId, row, number }, bytes));
  }

  // Dropping.

  drop(asking: StoredEntry, { files, note }: ConnectLibraryDropRequest): Promise<Done | Refused> {
    return this.#inTurn(asking.accountId, async () => {
      const asker = this.#asker(asking);
      if (asker === undefined) return refused("not-allowed");
      const { accountId, own } = asker;
      const says = this.#records.row(note.row);
      const saying = this.#records.file(note.row, note.number);
      if (says?.accountId !== accountId || saying === undefined) return refused("not-found");
      const isItsOwn =
        says.entry === own.entry &&
        saying.byOwn &&
        (saying.kind === "note" || saying.kind === "change");
      if (!isItsOwn) return refused("not-allowed");
      const rights = this.#rights(accountId, own.entry);
      const byRow = new Map<string, Set<number>>();
      for (const { number, row } of files) {
        if (!rights.has(row)) return refused("not-allowed");
        const file = this.#records.file(row, number);
        // One that is gone already is what was asked for.
        if (file === undefined || file.kind === "dropped") continue;
        const isBefore = row === note.row ? number < note.number : file.sentAt <= saying.sentAt;
        if (file.kind === "keys" || !isBefore) return refused("not-allowed");
        const had = byRow.get(row);
        if (had === undefined) byRow.set(row, new Set([number]));
        else had.add(number);
      }
      for (const [row, numbers] of byRow) this.#records.drop(row, [...numbers]);
      if (byRow.size > 0) this.#changed(accountId);
      const places = [...byRow].flatMap(([row, numbers]) =>
        [...numbers].map((number) => ({ accountId, row, number })),
      );
      for (let at = 0; at < places.length; at += REMOVED_AT_ONCE) {
        const some = places.slice(at, at + REMOVED_AT_ONCE);
        await Promise.all(some.map((place) => this.#records.disk.remove(place)));
      }
      return DONE;
    });
  }

  // Rows that are over.

  /** By whoever signed it, whichever computer hands it in: after a restore it may be another. */
  end(asking: StoredEntry, said: ConnectLibraryOver): Promise<Done | Refused> {
    return this.#inTurn(asking.accountId, async () => {
      const asker = this.#asker(asking);
      if (asker === undefined) return refused("not-allowed");
      const { accountId, list: standing } = asker;
      const { by, list: id } = said.over;
      const lists = this.#lists(accountId);
      const signer = lists.find((list) => list.id === id)?.computers.get(by);
      if (signer === undefined) return refused("not-found");
      const payload = libraryOverText(sha256Hex(encodeConnectLibraryOverText(said.over)));
      const { signature } = said;
      if (!signatureHolds({ payload, publicKey: signer.publicKey, signature })) {
        return refused("bad-proof");
      }
      // One that was taken off since may have been in the wrong hands when it said so.
      if (signer.off !== undefined && signer.off.by !== by) return refused("not-allowed");
      const rows = [...new Set(said.over.rows.map(({ row }) => row))];
      const there = rows.flatMap((row) => this.#records.row(row) ?? []);
      const rights = this.#rights(accountId, by);
      const isAfter =
        id === standing.id ? this.#store.circlesAfter(accountId, id) : new Set<string>();
      const mayAll = there.every(
        ({ accountId: owner, list, row }) =>
          owner === accountId && (rights.has(row) || isAfter.has(list)),
      );
      if (!mayAll) return refused("not-allowed");
      const news = rows.filter((row) => !this.#records.isOver(row));
      if (news.length === 0) return DONE;
      // One that is not here is over too, so that nobody brings it back after a restore.
      const absent = news.length - there.length;
      if (absent > 0 && this.#records.countOver(accountId) + absent > MOST_OVER) {
        return refused("too-many");
      }
      this.#records.end(accountId, news, said);
      this.#changed(accountId);
      for (const { row } of there) await this.#records.disk.removeRow({ accountId, row });
      return DONE;
    });
  }

  /**
   * Every row, by the person without a computer that may do it at once. It takes
   * a proof that somebody who only reads their mail does not have. Answers when
   * they go.
   */
  order(
    { accountId }: StoredEntry,
    proof: LibraryProof | undefined,
  ): { readonly status: "ordered"; readonly at: number; readonly isNew: boolean } | Refused {
    const rows = this.#records.rows(accountId);
    if (proof === undefined) return refused("not-allowed");
    if (proof !== "server") {
      const rights = this.#rightsOfMember(accountId, proof.passkeyAddedBy);
      if (!rows.every(({ row }) => rights.has(row))) return refused("not-allowed");
    }
    if (rows.length === 0) return refused("not-found");
    const isNew = this.#records.order(accountId) === undefined;
    this.#records.setOrder(accountId, LIBRARY_ORDER_MS);
    this.#changed(accountId);
    return { status: "ordered", at: this.#records.order(accountId)?.dueAt ?? 0, isNew };
  }

  /** Any computer with a right to a row there may stop it, also while its sign-in waits. */
  takeBackOrder({ accountId, memberKey }: StoredEntry): Done | Refused {
    if (this.#records.order(accountId) === undefined) return refused("not-found");
    if (memberKey === undefined || this.#rightsOfMember(accountId, memberKey).size === 0) {
      return refused("not-allowed");
    }
    this.#records.takeBackOrder(accountId);
    this.#changed(accountId);
    return DONE;
  }

  /** What a computer has a right to by the last time that it was in anywhere. */
  #rightsOfMember(accountId: string, memberKey: string): ReadonlySet<string> {
    const last = this.#lists(accountId)
      .flatMap(({ computers }) => [...computers.values()])
      .findLast(({ member }) => member === memberKey);
    const isTakenOff = last?.off !== undefined && last.off.by !== last.entry;
    return last === undefined || isTakenOff ? new Set() : this.#rights(accountId, last.entry);
  }

  // What is done without anybody asking.

  /** Carries out what was ordered and is due. */
  async sweep(): Promise<void> {
    for (const { accountId, rows } of this.#records.carryOutOrders()) {
      this.#changed(accountId);
      for (const row of rows) await this.#records.disk.removeRow({ accountId, row });
    }
  }

  /**
   * Looks the whole disk over. What nobody names goes, and a place whose bytes
   * are lost is empty from then on, so that its computer hands them back.
   */
  async lookOver(): Promise<void> {
    for (const accountId of await this.#records.accountsAnywhere()) {
      await this.#inTurn(accountId, () => this.#records.compareWithDisk(accountId));
    }
  }
}

/** Of the size that such a file always has, and called what it is in its first bytes. */
function isLockedFile(bytes: Uint8Array): boolean {
  const { byteLength } = bytes;
  return (
    byteLength > 0 &&
    byteLength <= CONNECT_LIBRARY_MAX_FILE_BYTES &&
    byteLength === libraryFileBytes(byteLength) &&
    LOCKED_MARK.every((byte, at) => bytes[at] === byte)
  );
}

/** What of a key file decides who has a right to what. `signed` is the code that signed it too. */
function factsOf(
  keys: ConnectLibraryKeyFile,
  signed: string | undefined,
): ReadonlyArray<LibraryFact> {
  const { codes, codesGone, number, receivers, row } = keys;
  const isMadeHere = codes.some(
    ({ made, signs }) => signs === signed && made.row === row && made.number === number,
  );
  const facts: LibraryFact[] = [];
  // First, so that what the same file says of a code comes after it was used.
  if (signed !== undefined && !isMadeHere && number === 1) {
    facts.push({ kind: "begun", what: signed });
  }
  if (signed !== undefined && isMadeHere) facts.push({ kind: "made", what: signed });
  for (const { entry } of receivers) facts.push({ kind: "gives", what: entry });
  for (const { signs, why } of codesGone) {
    if (why !== "used") facts.push({ kind: "ended", what: signs });
  }
  for (const { signs } of codes) facts.push({ kind: "given", what: signs });
  return facts;
}

/** The same as they will stand once the file is kept, as the last there is. */
function asFacts(facts: ReadonlyArray<LibraryFact>): Omit<LibraryRowFacts, "row" | "entry"> {
  const last = Number.MAX_SAFE_INTEGER;
  const of = (wanted: LibraryFact["kind"]) =>
    new Map(facts.flatMap(({ kind, what }) => (kind === wanted ? [[what, last] as const] : [])));
  return {
    gives: of("gives"),
    codesMade: of("made"),
    codesGiven: of("given"),
    codesEnded: of("ended"),
  };
}
