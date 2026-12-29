import {
  CONNECT_LIBRARY_MAX_FILE_BYTES,
  type ConnectLibraryKeyFile,
} from "@octant/contracts/connect-library";
import {
  CONNECT_LIBRARY_MOST_PLACES,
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
import {
  libraryListsThatCount,
  libraryRightsOf,
  type LibraryRowFacts,
} from "@octant/domain/connect-library-rights";
import {
  type LibraryAcceptance,
  type LibraryList,
  libraryListOf,
  libraryListPoint,
} from "@octant/domain/connect-library-rows";
import { keyFingerprint, sha256Hex, signatureHolds } from "./keys.ts";
import { LibraryFileLost } from "./libraryDisk.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";
import type {
  LibraryFact,
  LibraryRecords,
  LibraryRowAt,
  StoredLibraryFile,
  StoredLibraryRow,
} from "./libraryRecords.ts";
import { type ConnectStore, readStoredCircle, type StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
export const LIBRARY_MOST_FILES = 200_000;
/** What one computer may have of something, and all of them together. */
interface Shares {
  readonly each: number;
  readonly all: number;
}
/** The bytes that key files and notes may take when nothing else fits any more. */
const NEEDED_BYTES: Shares = { each: 8 * MIB, all: 256 * MIB };
/** How much is kept of what key files say in the open. It is far more than one person's computers say. */
const FACTS: Shares = { each: 2_000, all: 50_000 };
/** Rows that a computer begins in the time that it is in once. It takes a restore or a deletion to begin another. */
const ROWS_PER_ACCEPTANCE = 50;
/** More than all that were ever let in on one list can begin, and as many as an answer names. */
const ROWS_PER_ACCOUNT = 20_000;
/** What an account may say of rows that are over and are not here, as somebody does after a restore. */
const MOST_SAID = { rows: 10_000, bytes: MIB } as const;
/** How far past the newest file somebody may hand back one, where those between are lost for good. */
const HANDED_BACK_AHEAD = 10_000;
/** What stays free on the disk for all else here, and a part of it that only key files and notes use. */
const DISK_KEPT_FREE = 1024 * MIB;
const DISK_LAST = 256 * MIB;
/** About how much one answer brings. One file always fits. */
const ANSWER_BYTES = 8 * MIB;
const ANSWER_FILES = 2_000;
const PIECE_BYTES = 256 * 1024;
/** How long what nobody names stays on the disk, as it may be a backup on its way back. */
const UNNAMED_MS = 60 * 60 * 1000;
export const LIBRARY_ORDER_MS = 7 * 24 * 60 * 60 * 1000;
/** The eight characters that every locked file starts with. */
const LOCKED_MARK = Buffer.from("octlib/1", "ascii");

type Refused = { readonly status: "refused"; readonly kind: ConnectRefusalKind };
type NotTaken = { readonly status: "not-taken"; readonly why: ConnectLibraryNotTakenWhy };
type Done = { readonly status: "done" };
/** What finding out more will take, as if so many bytes had been sent. */
type May = { readonly status: "may"; readonly effort: number };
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
  /** What the disk is writing for any account, which nothing else counts yet. */
  #coming = 0;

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

  /** Whether it is in, which is asked before an account's share is spent on anything it asks. */
  mayAsk(asking: StoredEntry): May | Refused {
    return this.#asker(asking) === undefined
      ? refused("not-allowed")
      : { status: "may", effort: this.effort(asking.accountId) };
  }

  #asker({
    accountId,
    memberKey,
  }: Pick<StoredEntry, "accountId" | "memberKey">): Asker | undefined {
    const stands = this.#store.standingCircle(accountId);
    if (memberKey === undefined || stands === undefined) return undefined;
    const list = libraryListOf(readStoredCircle(stands), keyFingerprint);
    const own = [...list.computers.values()].find(
      ({ member, off }) => member === memberKey && off === undefined,
    );
    return own === undefined ? undefined : { accountId, own, list };
  }

  /** Those by which somebody has a right to anything. */
  #listsThatCount(accountId: string): ReadonlyArray<LibraryList> {
    return libraryListsThatCount(this.#lists(accountId), this.#store.circlesBegun(accountId));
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
    return libraryRightsOf({ lists: this.#listsThatCount(accountId), rows }, entry);
  }

  /**
   * What reading every list and working out a right takes, as if so many bytes
   * had been sent. It grows with what an account's own computers put there, so
   * it slows that account more than anybody else.
   */
  effort(accountId: string): number {
    const facts = this.#records.countFacts(accountId);
    return this.#store.circlesLength(accountId) * 16 + facts * 128;
  }

  // Reading.

  state(asking: StoredEntry): ConnectLibraryState | Refused {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const { accountId } = asker;
    const { allBytes, takes } = this.#records.rules();
    const { bytes, files } = this.#records.space(accountId);
    // An account without a limit still has no more than there is for all of them.
    const mostBytes = Math.min(this.#store.allowances.of(accountId).room, allBytes);
    const order = this.#records.order(accountId);
    return {
      status: "ok",
      takes,
      space: { bytes, mostBytes, files, mostFiles: LIBRARY_MOST_FILES },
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
    const held = this.#records.row({ accountId: asker.accountId, row });
    if (held === undefined) return refused("not-found");
    return { status: "ok", pieces: this.#pieces(held, after) };
  }

  async *#pieces(row: LibraryRowAt, after: number): AsyncGenerator<Uint8Array> {
    let sent = 0;
    let last = after;
    const found = this.#records.filesAfter(row, after, ANSWER_FILES);
    for (const { bytes, kind, name, number } of found) {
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
      const pieces = this.#records.disk.pieces(row, { bytes, name }, PIECE_BYTES);
      let isBegun = false;
      try {
        const first = await pieces.next();
        if (first.done === true) continue;
        yield encodeConnectLibraryPartHead(kind === "keys" ? "keys" : "locked", number, bytes);
        isBegun = true;
        yield first.value;
        yield* pieces;
      } catch (error) {
        // Dropped meanwhile, or lost. It is as if nobody had sent it, until the disk is looked
        // over. After its head, or by any other error, the answer ends without its last word.
        if (isBegun || !(error instanceof LibraryFileLost)) throw error;
      } finally {
        await pieces.return(undefined);
      }
    }
    yield encodeConnectLibraryPartHead(found.length < ANSWER_FILES ? "end" : "more", last);
  }

  // Adding.

  /**
   * Asked before the bytes come, so that nothing is read that cannot be kept.
   * Answers what checking them will take.
   */
  mayAdd(asking: StoredEntry, sent: Sent, bytes: number): May | Refused | NotTaken {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const why = this.#whyNoRoom(asker, sent, bytes);
    if (why !== undefined) return why;
    const { accountId, own } = asker;
    const held = this.#records.row({ accountId, row: sent.row });
    const isSimple = sent.kind !== "keys" && held?.entry === own.entry;
    const effort = isSimple ? 0 : this.effort(accountId);
    // A key file is read as JSON, checked against its form, and its signatures too.
    return { status: "may", effort: effort + (sent.kind === "keys" ? bytes * 10 : 0) };
  }

  #whyNoRoom(asker: Asker, { kind, row }: Sent, bytes: number): NotTaken | undefined {
    const { accountId } = asker;
    if (this.#records.isOver({ accountId, row })) return notTaken("over");
    const { allBytes, takes } = this.#records.rules();
    const space = this.#records.space(accountId);
    // Where it was never offered, nothing is begun.
    if (!takes && (kind === "change" || space.places === 0)) return notTaken("off");
    const free = this.#records.disk.free() - this.#coming - bytes;
    if (space.places >= CONNECT_LIBRARY_MOST_PLACES || free < DISK_LAST) return notTaken("full");
    const fits =
      space.bytes + bytes <= this.#store.allowances.of(accountId).room &&
      space.files < LIBRARY_MOST_FILES &&
      this.#records.spaceOfAll().bytes + this.#coming + bytes <= allBytes &&
      free >= DISK_KEPT_FREE;
    if (fits) return undefined;
    if (kind === "change") return notTaken("full");
    const used = this.#records.neededBytes(accountId);
    const left = leftOf(NEEDED_BYTES, used, asker.list, asker.own.entry);
    return bytes <= left ? undefined : notTaken("full");
  }

  add(asking: StoredEntry, sent: Sent, bytes: Uint8Array): Promise<Done | Refused | NotTaken> {
    return this.#inTurn(asking.accountId, async () => {
      const asker = this.#asker(asking);
      if (asker === undefined) return refused("not-allowed");
      const noRoom = this.#whyNoRoom(asker, sent, bytes.byteLength);
      if (noRoom !== undefined) return noRoom;
      // Other accounts are not waited for, and must not take the same room meanwhile.
      this.#coming += bytes.byteLength;
      try {
        return await this.#put(asker, sent, bytes);
      } finally {
        this.#coming -= bytes.byteLength;
      }
    });
  }

  async #put(asker: Asker, sent: Sent, bytes: Uint8Array): Promise<Done | Refused | NotTaken> {
    const { kind, number, row } = sent;
    const { accountId } = asker;
    const held = this.#records.row({ accountId, row });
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
    const { disk } = this.#records;
    const name = await disk.write(target, number, bytes);
    // The account may be deleted while the disk writes, on the server and at once.
    if (this.#store.standingCircle(accountId) === undefined) {
      disk.removeAccount(accountId);
      return refused("not-allowed");
    }
    const kept = facts.length === 0 ? new Map() : this.#records.factsKept(accountId);
    const mostFacts = leftOf(FACTS, kept, asker.list, target.entry);
    const put = { row: target, number, kind, name, sentBy: asker.own.entry, facts, mostFacts };
    const before = this.#records.put({ ...put, bytes: bytes.byteLength });
    if (before !== undefined) await disk.remove(target, [before.name]);
    this.#changed(accountId);
    return DONE;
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
    target: Target,
    held: StoredLibraryRow | undefined,
    number: number,
  ): Promise<NotTaken | undefined> {
    const { accountId, entry, statement } = target;
    if (held === undefined) {
      const others = this.#records.statementsOf(accountId, entry);
      const isLast = others.every((other) => other < statement);
      if (number !== 1 || !isLast) return notTaken("not-next");
      const isFull =
        others.length >= ROWS_PER_ACCEPTANCE ||
        this.#records.countRows(accountId) >= ROWS_PER_ACCOUNT;
      return isFull ? notTaken("full") : undefined;
    }
    if (number > held.newest + 1) return notTaken("not-next");
    const file = this.#records.file(target, number);
    // What somebody else handed back for it gives way to its own.
    const isIts = file !== undefined && (file.sentBy === entry || file.kind === "dropped");
    return isIts && (await this.#isFilled(held, file)) ? notTaken("taken") : undefined;
  }

  /** Why another computer may not hand back a file there, or nothing. */
  async #whyNotBack(
    { accountId, own }: Asker,
    target: Target,
    held: StoredLibraryRow | undefined,
    number: number,
    facts: ReadonlyArray<LibraryFact>,
  ): Promise<Refused | NotTaken | undefined> {
    const { entry, row } = target;
    // What it hands in may be the only thing here that says that it has a right.
    const said = facts.length === 0 ? undefined : { row, entry, ...asFacts(facts) };
    if (!this.#rights(accountId, own.entry, said).has(row)) return refused("not-allowed");
    if (number > (held?.newest ?? 0) + HANDED_BACK_AHEAD) return notTaken("not-next");
    if (held === undefined && this.#records.countRows(accountId) >= ROWS_PER_ACCOUNT) {
      return notTaken("full");
    }
    const file = this.#records.file(target, number);
    const isTaken = held !== undefined && file !== undefined && (await this.#isFilled(held, file));
    return isTaken ? notTaken("taken") : undefined;
  }

  /** One whose bytes are lost is an empty place, whatever is known of it. */
  async #isFilled(row: LibraryRowAt, file: StoredLibraryFile): Promise<boolean> {
    return file.kind === "dropped" || (await this.#records.disk.has(row, file));
  }

  // Dropping.

  drop(asking: StoredEntry, { files, note }: ConnectLibraryDropRequest): Promise<Done | Refused> {
    return this.#inTurn(asking.accountId, async () => {
      const asker = this.#asker(asking);
      if (asker === undefined) return refused("not-allowed");
      const { accountId, own } = asker;
      const says = this.#records.row({ accountId, row: note.row });
      const saying = this.#records.file({ accountId, row: note.row }, note.number);
      if (says === undefined || saying === undefined) return refused("not-found");
      const isItsOwn =
        says.entry === own.entry &&
        saying.sentBy === own.entry &&
        (saying.kind === "note" || saying.kind === "change");
      if (!isItsOwn) return refused("not-allowed");
      const rights = this.#rights(accountId, own.entry);
      const byRow = new Map<string, Map<number, StoredLibraryFile>>();
      for (const { number, row } of files) {
        if (!rights.has(row)) return refused("not-allowed");
        const file = this.#records.file({ accountId, row }, number);
        // One that is gone already is what was asked for.
        if (file === undefined || file.kind === "dropped") continue;
        const isBefore = row === note.row ? number < note.number : file.sentAt <= saying.sentAt;
        if (file.kind === "keys" || !isBefore) return refused("not-allowed");
        const had = byRow.get(row);
        if (had === undefined) byRow.set(row, new Map([[number, file]]));
        else had.set(number, file);
      }
      const gone = [...byRow].map(([row, had]) => ({
        at: { accountId, row },
        had: [...had.values()],
      }));
      for (const { at, had } of gone) this.#records.drop(at, had);
      if (gone.length > 0) this.#changed(accountId);
      for (const { at, had } of gone) {
        const names = had.map(({ name }) => name);
        await this.#records.disk.remove(at, names);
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
      if (rows.length < said.over.rows.length) return refused("invalid");
      const there = rows.flatMap((row) => this.#records.row({ accountId, row }) ?? []);
      const rights = this.#rights(accountId, by);
      // On the list that stands it may clear away more: what was begun on lists that came
      // after it, and what computers left behind that are off it, whoever they gave keys to.
      const stands = id === standing.id && signer.off === undefined;
      const isAfter = stands ? this.#store.circlesAfter(accountId, id) : new Set<string>();
      const isLeft = (entry: string) => stands && standing.computers.get(entry)?.off !== undefined;
      const mayAll = there.every(
        ({ entry, list, row }) => rights.has(row) || isAfter.has(list) || isLeft(entry),
      );
      if (!mayAll) return refused("not-allowed");
      const news = rows.filter((row) => !this.#records.isOver({ accountId, row }));
      if (news.length === 0) return DONE;
      // One that is not here is over too, so that nobody brings it back after a restore.
      // Only such names can be made up, so whoever speaks of nothing else is never refused.
      if (there.length < rows.length) {
        const kept = this.#records.spaceOfOver(accountId);
        const isTooMuch =
          kept.rows + news.length > MOST_SAID.rows ||
          kept.bytes + JSON.stringify(said).length > MOST_SAID.bytes;
        if (isTooMuch) return refused("too-many");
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
    if (!this.#mayOrder(accountId, proof)) return refused("not-allowed");
    if (this.#records.countRows(accountId) === 0) return refused("not-found");
    const isNew = this.#records.order(accountId) === undefined;
    this.#records.setOrder(accountId, LIBRARY_ORDER_MS);
    this.#changed(accountId);
    return { status: "ordered", at: this.#records.order(accountId)?.dueAt ?? 0, isNew };
  }

  #mayOrder(accountId: string, proof: LibraryProof | undefined): boolean {
    if (proof === undefined || proof === "server") return proof === "server";
    const rights = this.#rightsOfMember(accountId, proof.passkeyAddedBy);
    return this.#records.rows(accountId).every(({ row }) => rights.has(row));
  }

  /** Whether that is somebody's to ask, before the account's share is spent on it. */
  mayOrder({ accountId }: StoredEntry, proof: LibraryProof | undefined): May | Refused {
    return this.#mayOrder(accountId, proof)
      ? { status: "may", effort: this.effort(accountId) }
      : refused("not-allowed");
  }

  mayTakeBackOrder({ accountId, memberKey }: StoredEntry): May | Refused {
    if (this.#records.order(accountId) === undefined) return refused("not-found");
    const last = memberKey === undefined ? undefined : this.#lastIn(accountId, memberKey);
    if (last === undefined) return refused("not-allowed");
    return { status: "may", effort: this.effort(accountId) };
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
    const last = this.#lastIn(accountId, memberKey);
    return last === undefined ? new Set() : this.#rights(accountId, last.entry);
  }

  /** The last time it was in anywhere, unless another took it off then. */
  #lastIn(accountId: string, memberKey: string): LibraryAcceptance | undefined {
    const last = this.#listsThatCount(accountId)
      .flatMap(({ computers }) => [...computers.values()])
      .findLast(({ member }) => member === memberKey);
    const isTakenOff = last?.off !== undefined && last.off.by !== last.entry;
    return isTakenOff ? undefined : last;
  }

  // An account that goes, with all of it.

  /** Without those from a list that an earlier one took the place of again, which was nothing of the person's. */
  #rowsThatCount(accountId: string): ReadonlyArray<StoredLibraryRow> {
    const counts = new Set(this.#listsThatCount(accountId).map(({ id }) => id));
    return this.#records.rows(accountId).filter(({ list }) => counts.has(list));
  }

  /** The signed lists that there are rows of. */
  listsWithRows(accountId: string): ReadonlySet<string> {
    return new Set(this.#rowsThatCount(accountId).map(({ list }) => list));
  }

  /** Whether a computer could delete each row by itself, by the last time that it was in anywhere. */
  mayDeleteEach(accountId: string, memberKey: string): boolean {
    const rows = this.#rowsThatCount(accountId);
    if (rows.length === 0) return true;
    const rights = this.#rightsOfMember(accountId, memberKey);
    // On the list that stands it may clear away what computers left behind that are off it.
    const standing = this.#asker({ accountId, memberKey })?.list;
    const isLeft = (entry: string) => standing?.computers.get(entry)?.off !== undefined;
    return rows.every(({ entry, row }) => rights.has(row) || isLeft(entry));
  }

  // What is done without anybody asking.

  /** Carries out what was ordered and is due. */
  async sweep(): Promise<void> {
    await this.#each(this.#records.dueOrders(), async (accountId) => {
      const rows = this.#records.carryOutOrder(accountId);
      this.#changed(accountId);
      for (const row of rows) await this.#records.disk.removeRow({ accountId, row });
    });
  }

  /** One account after another in its turn. What fails for one is told at the end, and keeps no other waiting. */
  async #each(accounts: Iterable<string>, act: (accountId: string) => Promise<void>) {
    const failed: unknown[] = [];
    for (const accountId of accounts) {
      await this.#inTurn(accountId, () => act(accountId)).catch((error) => failed.push(error));
    }
    if (failed.length > 0) throw new AggregateError(failed);
  }

  /**
   * Looks the whole disk over. What nobody names goes, and a place whose bytes
   * are lost is empty from then on, so that its computer hands them back.
   */
  async lookOver(unnamedMs = UNNAMED_MS): Promise<void> {
    await this.#each(await this.#records.accountsAnywhere(), async (accountId) => {
      // Its files may have outlived it, where the service was stopped or the disk did not answer.
      if (this.#store.departures.isDeleted(accountId)) {
        return this.#records.disk.removeAccount(accountId);
      }
      await this.#records.removeUnnamed(accountId, unnamedMs);
      await this.#records.forgetLost(accountId);
    });
  }
}

/**
 * How much more a computer may have of something that all of an account share.
 * What those that were let in before it have not used of their own part stays
 * theirs. So however many others a stolen computer lets in, they never use up
 * what is left for the computers that were there.
 */
function leftOf(
  { all, each }: Shares,
  used: ReadonlyMap<string, number>,
  { computers }: LibraryList,
  entry: string,
): number {
  let left = all;
  for (const amount of used.values()) left -= amount;
  for (const [other, { off }] of computers) {
    if (other === entry) break;
    if (off === undefined) left -= Math.max(0, each - (used.get(other) ?? 0));
  }
  return Math.min(left, each - (used.get(entry) ?? 0));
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
