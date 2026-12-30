import {
  type ConnectSharedCard,
  type ConnectSharedEntry,
  type ConnectSharedSays,
  type ConnectSharedSeal,
  type ConnectSharedSigned,
  decodeConnectSharedEntry,
} from "@octant/contracts/connect-shared";
import type {
  ConnectSharedAddRequest,
  ConnectSharedNotTakenWhy,
} from "@octant/contracts/connect-shared-store";
import { CONNECT_PROOF_WINDOW_MS, type ConnectRefusalKind } from "@octant/contracts/octant-connect";
import {
  SHARED_OWNER,
  type SharedBook,
  sharedFilesFor,
  sharedFilesKept,
  type SharedRefusal,
  sharedSealsFor,
  takeSharedEntry,
} from "@octant/domain/connect-shared-book";
import { sharedCardText, sharedEntryText } from "@octant/domain/connect-shared-forms";
import type { KeptRoom } from "./keptRoom.ts";
import { sha256Hex } from "./keys.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import { listOf } from "./listed.ts";
import { type SharedChange, sharedLengthOf } from "./sharedRecords.ts";
import type { ConnectStore } from "./store.ts";

const DAY = 24 * 60 * 60 * 1000;
const MOST = {
  /** Open shares that one account owns, those of them that it gives one other, and those it is in. */
  owned: 500,
  toOne: 200,
  in: 2_000,
  /** Books that are kept of an owner, with those of shares that are over. */
  kept: 10_000,
} as const;
/** Cards of one person that come into a share after they did, and keys that a guest begins, in a day. */
const CARDS = { windowMs: DAY, limit: 10, capacity: 100_000 } as const;
const KEYS = { windowMs: DAY, limit: 50, capacity: 100_000 } as const;

export type Refused = { readonly status: "refused"; readonly kind: ConnectRefusalKind };
export type NotTaken = { readonly status: "not-taken"; readonly why: ConnectSharedNotTakenWhy };
export const refused = (kind: ConnectRefusalKind): Refused => ({ status: "refused", kind });
export const notTaken = (why: ConnectSharedNotTakenWhy): NotTaken => ({ status: "not-taken", why });

/** Undoes all that was written with it. */
class Undone extends Error {
  readonly said: Refused | NotTaken;
  constructor(said: Refused | NotTaken) {
    super(said.status);
    this.said = said;
  }
}
const no = (why: ConnectSharedNotTakenWhy): Undone => new Undone(notTaken(why));

/** What the rules of a book say no to, as whoever sent it hears it. */
const BECAUSE: Readonly<Record<SharedRefusal, Refused | NotTaken>> = {
  "not-next": notTaken("not-next"),
  "not-in": refused("not-allowed"),
  "not-allowed": refused("not-allowed"),
  "key-due": notTaken("key-due"),
  closed: notTaken("over"),
  full: notTaken("too-many"),
  broken: notTaken("broken"),
};

export const cardNameOf = (card: ConnectSharedCard): string => sha256Hex(sharedCardText(card));

/** A computer that is in on its person's list, and the card that it states there. */
export interface SharedAsker {
  readonly accountId: string;
  readonly card: string;
}

/** The cards of those of an account's computers that are in on its list. */
function cardsThatHold(store: ConnectStore, accountId: string): ReadonlySet<string> {
  const computers = listOf(store, accountId)?.computers;
  const holds = (entry: string): boolean => {
    const held = computers?.get(entry);
    return held !== undefined && held.off === undefined;
  };
  return new Set(
    store.shares
      .statements(accountId)
      .flatMap(({ card, statement }) => (holds(statement.entry) ? [card] : [])),
  );
}

/**
 * Whether an owner's room takes so much more from somebody. All others together
 * have half of it, and one of them an eighth.
 */
export function sharedRoomFits(
  { shares }: ConnectStore,
  room: KeptRoom,
  { from, ownerId }: { readonly ownerId: string; readonly from: string },
  bytes: number,
  replacementCredit = 0,
): boolean {
  if (!room.fits(ownerId, bytes, from === ownerId ? replacementCredit : 0)) return false;
  if (from === ownerId) return true;
  const most = room.mostOf(ownerId);
  const { all, one } = shares.bytesOfOthers(ownerId, from);
  const coming = room.comingOthers(ownerId, from);
  return all + coming.all + bytes <= most / 2 && one + coming.one + bytes <= most / 8;
}

/** What ends something or takes it away, and a person's own computers, fit however full it is. */
function needsRoom(says: ConnectSharedSays): boolean {
  switch (says.kind) {
    case "admit":
    case "drop":
    case "end":
    case "left":
    case "close":
      return false;
    case "right":
      return says.may === "edit";
    default:
      return true;
  }
}

interface ReadEntry {
  readonly signed: ConnectSharedSigned;
  readonly digest: string;
  readonly entry: ConnectSharedEntry;
}

interface Adding {
  readonly store: ConnectStore;
  readonly room: KeptRoom;
  readonly clock: Clock;
}

interface Counting extends Adding {
  readonly cards: WindowCounter;
  readonly keys: WindowCounter;
}

/**
 * Adds to the books of shares. An entry has to follow the rules that every
 * computer reads it by, and what those leave open is checked here: whose the
 * cards are that it lets in, how much there may be, and that its files and
 * seals are there.
 */
export class SharedAdding {
  readonly #on: Adding;
  readonly #cards: WindowCounter;
  readonly #keys: WindowCounter;

  constructor(on: Adding) {
    this.#on = on;
    this.#cards = new WindowCounter({ clock: on.clock, ...CARDS });
    this.#keys = new WindowCounter({ clock: on.clock, ...KEYS });
  }

  /**
   * All of a run or nothing of it. `asker` is asked again once the disk has
   * said which files are there. Answers whose computers have something new.
   */
  async add(
    asker: () => SharedAsker | undefined,
    { entries, nextHead, onlyIfEmpty, replacing, seals, share }: ConnectSharedAddRequest,
  ): Promise<{ readonly status: "done"; readonly told: ReadonlySet<string> } | Refused | NotTaken> {
    const { shares } = this.#on.store;
    const asks = asker();
    if (asks === undefined) return refused("not-allowed");
    const read = this.#read(asks, share, entries);
    if ("status" in read) return read;
    const there = await this.#filesThere(share, read);
    // The disk was waited for, and whoever asks may have been taken off meanwhile.
    if (asker()?.card !== asks.card) return refused("not-allowed");
    const told = new Set(shares.accountsIn(share));
    const run = new Run(
      { ...this.#on, cards: this.#cards, keys: this.#keys },
      { asker: asks, nextHead, onlyIfEmpty: onlyIfEmpty === true, replacing, share, seals, there },
    );
    let gone: ReadonlyArray<string>;
    try {
      gone = shares.together(() => run.write(read));
    } catch (error) {
      run.giveBack();
      if (error instanceof Undone) return error.said;
      throw error;
    }
    for (const accountId of shares.accountsIn(share)) told.add(accountId);
    if (shares.share(share)?.overAt === undefined) await shares.disk.remove(share, gone);
    else await shares.disk.removeFolder(share);
    return { status: "done", told };
  }

  /** What was sent, once each is in its one form, of now, and signed by whoever asks. */
  #read(
    { card }: SharedAsker,
    share: string,
    entries: ReadonlyArray<ConnectSharedSigned>,
  ): ReadonlyArray<ReadEntry> | Refused | NotTaken {
    const { clock, store } = this.#on;
    const signs = store.shares.statementOf(card)?.statement.card.signs;
    if (signs === undefined) return refused("not-allowed");
    const now = clock();
    const read: ReadEntry[] = [];
    for (const signed of entries) {
      let entry: ConnectSharedEntry;
      try {
        entry = decodeConnectSharedEntry(signed.text);
      } catch {
        return notTaken("broken");
      }
      if (entry.card !== card) return refused("not-allowed");
      if (entry.share !== share) return notTaken("broken");
      if (Math.abs(Date.parse(entry.at) - now) > CONNECT_PROOF_WINDOW_MS) {
        return refused("clock-differs");
      }
      const digest = sha256Hex(signed.text);
      if (!LIBRARY_KEY_FILE_CRYPTO.holds(signs, sharedEntryText(digest), signed.signature)) {
        return refused("bad-proof");
      }
      read.push({ signed, digest, entry });
    }
    return read;
  }

  /** Those of the files they name that are here with all their bytes, by their digest. */
  async #filesThere(
    share: string,
    read: ReadonlyArray<ReadEntry>,
  ): Promise<ReadonlyMap<string, string>> {
    const { shares } = this.#on.store;
    const named = new Set(
      read.flatMap(({ entry }) => sharedFilesFor(entry.says).map(({ digest }) => digest)),
    );
    const held = [...named].flatMap((digest) => shares.file(share, digest) ?? []);
    const lost = new Set(await shares.disk.lost(share, held));
    return new Map(
      held.flatMap((file) => (lost.has(file) ? [] : [[file.digest, file.name] as const])),
    );
  }
}

/** One run on its way into a book. What it throws undoes everything that it wrote. */
class Run {
  readonly #on: Counting;
  readonly #asker: SharedAsker;
  readonly #share: string;
  readonly #onlyIfEmpty: boolean;
  readonly #replacing: string | undefined;
  readonly #nextHead: ConnectSharedAddRequest["nextHead"];
  readonly #there: ReadonlyMap<string, string>;
  /** Those that no entry asked for yet, by the number of their key and the card. */
  readonly #seals: Map<string, ConnectSharedSeal>;
  readonly #areUnlike: boolean;
  readonly #used: ConnectSharedSeal[] = [];
  readonly #counted: (() => void)[] = [];
  #book: SharedBook | undefined;
  #guests: Set<string> | undefined;

  constructor(
    on: Counting,
    given: {
      readonly asker: SharedAsker;
      readonly nextHead: ConnectSharedAddRequest["nextHead"];
      readonly onlyIfEmpty: boolean;
      readonly replacing: string | undefined;
      readonly share: string;
      readonly seals: ReadonlyArray<ConnectSharedSeal>;
      readonly there: ReadonlyMap<string, string>;
    },
  ) {
    this.#on = on;
    this.#asker = given.asker;
    this.#nextHead = given.nextHead;
    this.#onlyIfEmpty = given.onlyIfEmpty;
    this.#replacing = given.replacing;
    this.#share = given.share;
    this.#there = given.there;
    this.#seals = new Map(given.seals.map((seal) => [sealAt(seal.key, seal.card), seal]));
    this.#areUnlike = this.#seals.size === given.seals.length;
  }

  /** What was counted for today counts no more, since nothing came of it. */
  giveBack(): void {
    for (const back of this.#counted.splice(0)) back();
  }

  /** Answers the names on the disk of the files that nothing shows any more. */
  write(read: ReadonlyArray<ReadEntry>): ReadonlyArray<string> {
    const { shares } = this.#on.store;
    this.#begin(read);
    for (const each of read) this.#take(each);
    const book = this.#book;
    // Whoever sends seals that nothing asks for has another book than this one.
    if (book === undefined || !this.#areUnlike || this.#seals.size > 0) throw no("broken");
    if (this.#nextHead !== undefined && book.closed?.next === undefined) throw no("broken");
    const by = this.#asker.card;
    const seals = this.#used.flatMap((seal) =>
      seal.key === book.key.number ? [{ by, seal }] : [],
    );
    return shares.finish(book, seals, sharedFilesKept(book));
  }

  /** Reads the book that there is, and asks whether the share takes any more of this. */
  #begin(read: ReadonlyArray<ReadEntry>): void {
    const { room, store } = this.#on;
    const { shares } = store;
    const { accountId, card } = this.#asker;
    const held = shares.share(this.#share);
    if (held === undefined) {
      if (shares.isForgotten(this.#share)) throw no("over");
      if (read[0]?.entry.says.kind !== "open") throw new Undone(refused("not-found"));
    } else {
      const own = shares.card(this.#share, card, accountId);
      if (own === undefined && shares.personOf(this.#share, accountId) === undefined) {
        throw new Undone(refused("not-found"));
      }
      if (own === undefined || own.outPlace !== undefined) {
        throw new Undone(refused("not-allowed"));
      }
      if (held.overAt !== undefined || held.ownerId === undefined) throw no("over");
      if (held.isHeld && read.some(({ entry }) => entry.says.kind !== "close")) throw no("held");
      this.#book = shares.book(this.#share);
    }
    if (this.#replacing !== undefined) {
      // Replacement transfers/reconciliations must only apply while the named predecessor
      // is still open (or genuinely absent from a restored backup without being forgotten).
      if (this.#book?.after?.share !== this.#replacing) throw no("not-next");
      const replaced = shares.share(this.#replacing);
      if (
        replaced === undefined
          ? shares.isForgotten(this.#replacing)
          : replaced.ownerId !== accountId || replaced.overAt !== undefined
      ) {
        throw no("not-next");
      }
    }
    const bytes = read.reduce((sum, { signed }) => sum + sharedLengthOf(signed), 0);
    const ownerId = held?.ownerId ?? accountId;
    const whose = { ownerId, from: accountId };
    const afterShare =
      held?.after ??
      (read[0]?.entry.says.kind === "open" ? read[0].entry.says.after?.share : undefined);
    const predecessor = afterShare === undefined ? undefined : shares.share(afterShare);
    const replacementCredit =
      accountId === ownerId &&
      predecessor !== undefined &&
      predecessor.overAt === undefined &&
      predecessor.ownerId === ownerId &&
      (this.#book === undefined ||
        this.#book.versions.length === 0 ||
        (this.#book.versions.length === 1 &&
          read.every(({ entry }) => entry.says.kind === "give" || !needsRoom(entry.says))))
        ? shares.shareFileBytes(predecessor.share)
        : 0;
    const isFull =
      read.some(({ entry }) => needsRoom(entry.says)) &&
      !sharedRoomFits(store, room, whose, bytes, replacementCredit);
    if (isFull) throw no("full");
  }

  #take({ digest, entry, signed }: ReadEntry): void {
    const { says } = entry;
    const before = this.#book;
    const step = takeSharedEntry({ book: before, digest, digestOf: sha256Hex, entry });
    if (step.kind === "refused") throw new Undone(BECAUSE[step.because]);
    const { book } = step;
    const person = before?.cards[entry.card]?.person ?? SHARED_OWNER;
    const change = this.#changeOf(says, person, before, book);
    const { place } = entry;
    this.#on.store.shares.add(this.#share, { signed, place, digest, person, ...change });
    this.#book = book;
    for (const card of sharedSealsFor(says, book, sha256Hex)) {
      const at = sealAt(book.key.number, card);
      const seal = this.#seals.get(at);
      if (seal === undefined) throw no("no-seal");
      this.#seals.delete(at);
      this.#used.push(seal);
    }
  }

  /** What it changes beside the book, once nothing keeps it from being there. */
  #changeOf(
    says: ConnectSharedSays,
    person: number,
    before: SharedBook | undefined,
    after: SharedBook,
  ): Omit<SharedChange, "signed" | "place" | "digest" | "person"> {
    const { accountId } = this.#asker;
    const cardsOf = (whose: number) => before?.people[whose]?.cards ?? [];
    switch (says.kind) {
      case "open": {
        this.#mayOpen(says);
        const cards = this.#cardsOf(accountId, says.cards);
        this.#on.store.shares.begin(this.#share, accountId, says.after?.share);
        return { gives: { person, accountId, may: "own" }, comes: { person, cards } };
      }
      case "give": {
        const { answer, may } = says;
        const cards = says.cards.map(cardNameOf);
        const given = answer === undefined ? this.#known(cards) : this.#answered(answer, cards);
        this.#mayGive(given, may, cards);
        const gives = { person: says.person, accountId: given, may };
        return { gives, answer, comes: { person: says.person, cards } };
      }
      case "right": {
        if (says.may === "edit") {
          const afterShare = this.#book?.after?.share;
          const from =
            afterShare === undefined ? undefined : this.#on.store.shares.share(afterShare);
          if (from !== undefined) {
            if (from.overAt !== undefined) {
              if (this.#on.store.shares.book(from.share)?.closed?.next !== this.#share) {
                throw no("not-next");
              }
            } else if (!from.isHeld) {
              const targetAccount = this.#on.store.shares.accountOf(this.#share, says.person);
              const prior =
                targetAccount === undefined
                  ? undefined
                  : this.#on.store.shares.personOf(from.share, targetAccount);
              if (
                prior === undefined ||
                prior.person <= 0 ||
                prior.outAt !== undefined ||
                prior.may !== "edit"
              ) {
                throw no("not-next");
              }
            }
          }
        }
        return { right: { person: says.person, may: says.may } };
      }
      case "admit": {
        const cards = this.#cardsOf(accountId, says.cards);
        this.#countToday(this.#on.cards, `${this.#share} ${String(person)}`, cards.length);
        return { comes: { person, cards } };
      }
      case "drop": {
        this.#guests = undefined;
        // With the owner's last one it is over, as by a close, and the book keeps that card.
        if (after.closed !== undefined) return {};
        const isOut = person !== SHARED_OWNER && after.people[person]?.isIn === false;
        return { goes: says.cards, ...(isOut ? { out: { person, isOwnDoing: true } } : {}) };
      }
      case "end":
        this.#guests = undefined;
        return { goes: cardsOf(says.person), out: { person: says.person, isOwnDoing: false } };
      case "left":
        return { goes: cardsOf(person), out: { person, isOwnDoing: true } };
      case "key":
        if (person !== SHARED_OWNER) this.#countToday(this.#on.keys, accountId, 1);
        return {};
      case "version": {
        const afterShare = this.#book?.after?.share;
        if (afterShare !== undefined) {
          const from = this.#on.store.shares.share(afterShare);
          if (from !== undefined) {
            if (from.overAt === undefined) {
              // While replacement of a live (non-held) predecessor is still in flight, only the
              // single initial standing version before any guests are transferred may be written.
              if (
                !from.isHeld &&
                ((this.#book?.versions.length ?? 0) >= 1 ||
                  this.#book?.people.slice(1).some((entry) => entry.isIn) === true)
              ) {
                throw no("not-next");
              }
            } else if (this.#on.store.shares.book(from.share)?.closed?.next !== this.#share) {
              throw no("not-next");
            }
          }
        }
        return { files: this.#filesOf(says) };
      }
      case "close": {
        if (this.#onlyIfEmpty) {
          const hasGuests = before?.people.slice(1).some((entry) => entry.isIn) === true;
          if (hasGuests || this.#on.store.shares.hasOpenInvitation(this.#share)) {
            throw no("is-in");
          }
        }
        // Atomically reject closing a predecessor without naming its open successor as `next`
        // so concurrent replacement on another computer can never leave an orphaned successor.
        const openSuccessors = this.#on.store.shares.openSuccessorsOf(this.#share);
        if (
          openSuccessors.length > 0 &&
          (says.next === undefined || openSuccessors.some((child) => child !== says.next))
        ) {
          throw no("not-next");
        }
        // When `nextHead` is specified, atomically require the named successor to still be open
        // at the exact reconciled head so a concurrent guest transfer cannot sneak in just before close.
        if (this.#nextHead !== undefined) {
          if (says.next === undefined) throw no("broken");
          const child = this.#on.store.shares.share(says.next);
          if (
            child === undefined ||
            child.overAt !== undefined ||
            child.place !== this.#nextHead.place ||
            child.last !== this.#nextHead.entry
          ) {
            throw no("not-next");
          }
        }
        return {};
      }
    }
  }

  /** Their names, where all of them are cards of that account's computers. */
  #cardsOf(accountId: string, cards: ReadonlyArray<ConnectSharedCard>): ReadonlyArray<string> {
    const names = cards.map(cardNameOf);
    const its = cardsThatHold(this.#on.store, accountId);
    if (names.some((name) => !its.has(name))) throw no("no-card");
    return names;
  }

  #mayTakeNew(): void {
    if (!this.#on.store.shares.takes()) throw no("off");
  }

  #mayOpen({ after }: Extract<ConnectSharedSays, { readonly kind: "open" }>): void {
    this.#mayTakeNew();
    const { shares } = this.#on.store;
    const { accountId } = this.#asker;
    const from = after === undefined ? undefined : shares.share(after.share);
    if (after !== undefined && from !== undefined) {
      if (from.ownerId !== accountId) throw no("broken");
      // Cannot open a replacement for a predecessor that Connect already knows has ended.
      if (from.overAt !== undefined) throw no("not-next");
      // On a live (non-held) predecessor, `after` must match Connect's exact live head so a
      // delayed replacement cannot proceed after concurrent guest removal or right changes.
      if (!from.isHeld && (after.place !== from.place || after.entry !== from.last)) {
        throw no("not-next");
      }
      // One at a time, or a chain of them would be a way around how many there may be.
      const before = from.after === undefined ? undefined : shares.share(from.after);
      const isUnderWay = before !== undefined && before.overAt === undefined;
      if (shares.isGoneOnFrom(from.share) || isUnderWay) throw no("not-next");
    }
    const takesItsPlace = from !== undefined && from.overAt === undefined ? 1 : 0;
    if (
      shares.countOwned(accountId) - takesItsPlace >= MOST.owned ||
      shares.countKept(accountId) >= MOST.kept
    ) {
      throw no("too-many");
    }
  }

  /** The account of whoever answered, which every one of the cards has to be of. */
  #answered(answer: string, cards: ReadonlyArray<string>): string {
    const { store } = this.#on;
    const given = store.shares.answer(answer);
    const isHere =
      given !== undefined &&
      !given.isNo &&
      store.shares.invitation(given.invitation)?.share === this.#share;
    if (!isHere) throw no("no-answer");
    const its = cardsThatHold(store, given.accountId);
    if (cards.some((card) => !its.has(card))) throw no("no-card");
    return given.accountId;
  }

  /** The account whose cards these are in another share of this owner's, which it is in. */
  #known(cards: ReadonlyArray<string>): string {
    const { shares } = this.#on.store;
    const [account, ...others] = new Set(
      cards.map((card) => shares.guestOf(this.#asker.accountId, card)),
    );
    const isOne = account !== undefined && others.length === 0;
    // Whoever left this one by themselves comes back by an invitation alone.
    if (!isOne || shares.hasLeft(this.#share, account)) throw no("no-card");
    return account;
  }

  #mayGive(given: string, may: "view" | "edit", cards: ReadonlyArray<string>): void {
    this.#mayTakeNew();
    const { allowances, shares } = this.#on.store;
    const { accountId } = this.#asker;
    const held = shares.personOf(this.#share, given);
    if (held !== undefined && held.outAt === undefined) throw no("is-in");
    this.#guests ??= new Set(shares.guestsOf(accountId));
    if (!this.#guests.has(given) && this.#guests.size >= allowances.of(accountId).people) {
      throw no("people");
    }
    this.#guests.add(given);
    const afterShare = this.#book?.after?.share;
    const from = afterShare === undefined ? undefined : shares.share(afterShare);
    const prior =
      from !== undefined && from.overAt === undefined && from.ownerId === accountId
        ? shares.personOf(from.share, given)
        : undefined;
    const replacingShareId =
      prior !== undefined && prior.person > 0 && prior.outAt === undefined
        ? from?.share
        : undefined;
    if (
      shares.countIn(given, undefined, replacingShareId) >= MOST.in ||
      shares.countIn(given, accountId, replacingShareId) >= MOST.toOne
    ) {
      throw no("too-many");
    }
    if (from !== undefined) {
      if (from.overAt !== undefined) {
        // Never grant access on an orphaned successor whose predecessor closed without naming it.
        if (shares.book(from.share)?.closed?.next !== this.#share) throw no("not-next");
      } else if (!from.isHeld) {
        // While replacement of a live predecessor is still in flight, only people currently in
        // that predecessor (with at most their live right and cards active there) may be
        // transferred into the successor.
        if (prior === undefined || prior.person <= 0 || prior.outAt !== undefined) {
          throw no("not-next");
        }
        if (may === "edit" && prior.may !== "edit") {
          throw no("not-next");
        }
        const fromBook = shares.book(from.share);
        if (
          fromBook === undefined ||
          cards.some((card) => fromBook.cards[card]?.person !== prior.person)
        ) {
          throw no("not-next");
        }
      }
    }
  }

  #filesOf(says: Extract<ConnectSharedSays, { readonly kind: "version" }>): ReadonlyArray<string> {
    this.#mayTakeNew();
    const { shares } = this.#on.store;
    return sharedFilesFor(says).map(({ bytes, digest }) => {
      const file = shares.file(this.#share, digest);
      const isHere =
        file !== undefined && file.bytes === bytes && this.#there.get(digest) === file.name;
      if (!isHere) throw no("no-file");
      return digest;
    });
  }

  #countToday(counter: WindowCounter, key: string, times: number): void {
    for (let time = 0; time < times; time += 1) {
      if (counter.take(key) > 0) throw no("too-many");
      this.#counted.push(() => counter.giveBack(key));
    }
  }
}

const sealAt = (key: number, card: string): string => `${String(key)} ${card}`;
