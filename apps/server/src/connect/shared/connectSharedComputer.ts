// This computer among the people it shares with: the card that it goes by, the
// other computers of its person that it knows, the books that it goes by, and
// the keys that it was given. It asks nobody anything; `connectSharedSync.ts`
// does. docs/design/connect-shared-artifacts.md, "A card", "Whom a computer
// goes by" and "The keys of a share", owns the rules.

import {
  CONNECT_SHARED_MOST,
  type ConnectSharedCard,
  type ConnectSharedSigned,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import type { ConnectSharedBookPart } from "@octant/contracts/connect-shared-store";
import type { LibraryAcceptance, LibraryList } from "@octant/domain/connect-library-rows";
import { SHARED_OWNER, type SharedVersion } from "@octant/domain/connect-shared-book";
import {
  newestSharedCards,
  sharedMet,
  sharedUpkeep,
  type SharedOwnCard,
  type SharedUpkeep,
} from "@octant/domain/connect-shared-meeting";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";
import type { LibraryVault } from "../library/connectLibraryVault";
import {
  isSharedStatementOf,
  makeSharedCard,
  openSharedRing,
  openSharedSeal,
  readSharedCard,
  sharedCardNameOf,
  sharedDigestOf,
  stateSharedCard,
  type SharedCardKeys,
} from "./connectSharedKeys";
import { readSharedClose, readSharedEntries, type SharedReading } from "./connectSharedReading";
import {
  sharedKeyName,
  sharedKeysAt,
  type KeptShare,
  type SharedGuestKept,
  type SharedHomeKept,
  type SharedStore,
} from "./connectSharedStore";
import {
  readSharedVersion,
  sharedStanding,
  type SharedStanding,
  type SharedVersionRead,
} from "./connectSharedVersions";

const NAMES = {
  /** What this computer states of the card that it goes by. */
  card: "card",
  /** The acceptances of its person's computers that it knows. */
  knows: "knows",
  /** The first entries of the shares that it began, or was offered and asked for. */
  began: "began",
  /** The answers that it gave to offers. */
  asked: "asked",
  /** The cards that each address came with when it was last seen. */
  seen: "seen",
  /** Whose computer each card of this person's is, also after its statement is gone. */
  cards: "own-cards",
} as const;

const DAY = 24 * 60 * 60 * 1000;
/** An invitation lasts seven days, and this computer may be off for long after it was let in. */
const ASKED_COUNTS_MS = 365 * DAY;
/** How long an owner counts as somebody this person has met after a share with them ended. */
export const SHARED_END_COUNTS_MS = 30 * DAY;

/** The seals that the service hands out for this computer, each from another card. */
export type SharedSeals = Extract<ConnectSharedBookPart, { readonly status: "ok" }>["seals"];

/** That this computer asked somebody to be let in. */
export interface SharedAsked {
  readonly invitation: string;
  /** The digest of the answer that it gave, as it was sent. */
  readonly answer: string;
  readonly share: string;
  /** The digest of the first entry of that share, as the offer names it. */
  readonly first: string;
  /** What whoever invited goes by, and the name of their card. */
  readonly from: string;
  readonly card: string;
  readonly at: number;
}

/** What a computer that is in on its person's list knows of the others there. */
export interface SharedList {
  readonly own: LibraryAcceptance;
  readonly list: LibraryList;
}

export class SharedComputer {
  readonly #store: SharedStore;
  readonly #vault: LibraryVault;
  readonly #sign: (text: string) => string;
  readonly #now: () => number;
  #own: SharedCardKeys | undefined;
  #statement: ConnectSharedStatement | undefined;
  #list: SharedList | undefined;
  readonly #knows: Set<string>;
  /** The acceptance that each card of this person's was stated for. */
  readonly #entries: Map<string, string>;
  readonly #keys = new Map<string, Map<number, Buffer>>();
  /** What came of each version that was read, by share and the digest of its entry. */
  readonly #versions = new Map<string, Map<string, SharedVersionRead>>();

  constructor(options: {
    readonly store: SharedStore;
    readonly vault: LibraryVault;
    /** With the host identity key. */
    readonly sign: (text: string) => string;
    readonly now: () => number;
  }) {
    const { now, sign, store, vault } = options;
    this.#store = store;
    this.#vault = vault;
    this.#sign = sign;
    this.#now = now;
    store.attachVault(vault);
    this.#knows = new Set(store.kept.read<ReadonlyArray<string>>(NAMES.knows));
    this.#entries = new Map(store.kept.read<ReadonlyArray<readonly [string, string]>>(NAMES.cards));
    const statement = store.kept.read<ConnectSharedStatement>(NAMES.card);
    if (statement === undefined) return;
    const name = sharedCardNameOf(statement.card);
    const secret = store.kept.secret(vault, `card/${name}`);
    if (secret === undefined) return;
    this.#own = readSharedCard(secret.toString("utf8"));
    this.#statement = statement;
  }

  // Its card.

  /** Nothing before it has one for the time that it is in on its person's list now. */
  get own(): SharedCardKeys | undefined {
    return this.#statement?.entry === this.#list?.own.entry ? this.#own : undefined;
  }

  get statement(): ConnectSharedStatement | undefined {
    return this.own === undefined ? undefined : this.#statement;
  }

  /**
   * Goes by a list that this computer is in on, by those of its person's
   * computers that it `knows` already, and by what these state.
   */
  goBy(
    list: SharedList,
    {
      knows,
      statements,
    }: {
      readonly knows: Iterable<string>;
      readonly statements: ReadonlyArray<ConnectSharedStatement>;
    },
  ): void {
    this.#list = list;
    const stated = this.#stated(statements);
    const cards = this.#entries.size;
    for (const { card, entry } of stated) this.#entries.set(sharedCardNameOf(card), entry);
    if (this.#entries.size > cards) this.#store.kept.write(NAMES.cards, [...this.#entries]);
    this.#learn([list.own.entry, ...knows]);
    this.#learnFromStatements(stated);
  }

  /** Those that the computer that they name has signed. */
  #stated(
    statements: ReadonlyArray<ConnectSharedStatement>,
  ): ReadonlyArray<ConnectSharedStatement> {
    const computers = this.#list?.list.computers;
    return statements.filter((statement) => {
      const publicKey = computers?.get(statement.entry)?.publicKey;
      return publicKey !== undefined && isSharedStatementOf(statement, publicKey);
    });
  }

  /**
   * The card that this computer goes by, made where it has none for this time
   * that it is in, and stated once more where it knows more by now. `stated`
   * are those that the service has.
   */
  card(stated: ReadonlyArray<ConnectSharedStatement>): ConnectSharedStatement {
    const list = this.#list;
    if (list === undefined) throw new Error("A card is stated by a computer that is in.");
    const { entry } = list.own;
    const there = stated.filter((each) => each.entry === entry);
    const highest = Math.max(0, ...there.map(({ number }) => number));
    const { own, statement } = this;
    const isNewest =
      statement !== undefined &&
      (statement.number > highest ||
        there.some(({ signature }) => signature === statement.signature));
    const knows = this.#knownIn(list);
    if (isNewest && knows.every((each) => statement.knows.includes(each))) return statement;
    const isItsOwnThere = there.some(
      ({ card, number }) => number === highest && sharedCardNameOf(card) === own?.name,
    );
    const { keys, secret }: { readonly keys: SharedCardKeys; readonly secret?: string } =
      own !== undefined && (isNewest || isItsOwnThere) ? { keys: own } : makeSharedCard();
    const number = Math.max(highest, statement?.number ?? 0) + 1;
    const made = stateSharedCard({ entry, number, knows }, keys, this.#sign);
    this.#store.together(() => {
      if (secret !== undefined) {
        // Nothing is sealed to the one before it any more.
        this.#store.kept.forgetSecrets("card/");
        this.#store.kept.addSecret(this.#vault, `card/${keys.name}`, Buffer.from(secret, "utf8"));
      }
      this.#store.kept.write(NAMES.card, made);
    });
    this.#own = keys;
    this.#statement = made;
    this.#entries.set(keys.name, entry);
    return made;
  }

  /** The others that it knows and that are in, which is what it says to them. */
  #knownIn({ list, own }: SharedList): ReadonlyArray<string> {
    const others = [...list.computers.values()].flatMap(({ entry, off }) =>
      off === undefined && entry !== own.entry && this.#knows.has(entry) ? [entry] : [],
    );
    return others.sort();
  }

  /** Those that a share begins with: its own, and those of its person's others that it knows. */
  cardsToBegin(
    statements: ReadonlyArray<ConnectSharedStatement>,
  ): ReadonlyArray<ConnectSharedCard> {
    const { own } = this;
    if (own === undefined) throw new Error("A share is begun by a computer that has a card.");
    const others = [...newestSharedCards(this.#ownCards(statements)).values()].flatMap(
      ({ card, name, standing }) => (standing === "known" && name !== own.name ? [card] : []),
    );
    return [own.card, ...others].slice(0, CONNECT_SHARED_MOST.cards);
  }

  // Whom it knows of its person's.

  #learn(entries: Iterable<string>): void {
    const before = this.#knows.size;
    for (const entry of entries) this.#knows.add(entry);
    if (this.#knows.size > before) this.#store.kept.write(NAMES.knows, [...this.#knows]);
  }

  /**
   * Those that one which it knows states that it knows: outward from itself, so
   * that some which only know each other prove nothing. One that is off teaches
   * nothing any more, since nobody can say when it stated that.
   */
  #learnFromStatements(stated: ReadonlyArray<ConnectSharedStatement>): void {
    const computers = this.#list?.list.computers;
    const those = stated.filter(({ entry }) => computers?.get(entry)?.off === undefined);
    for (let last = -1; last !== this.#knows.size;) {
      last = this.#knows.size;
      const said = those.flatMap(({ entry, knows }) => (this.#knows.has(entry) ? knows : []));
      // What is not on the list is nobody.
      this.#learn(said.filter((entry) => computers?.has(entry)));
    }
  }

  /** The computer of this person's that a card is of, by its host identity, while that is in. */
  memberOf(card: string): string | undefined {
    const computer = this.#list?.list.computers.get(this.#entries.get(card) ?? "");
    return computer?.off === undefined ? computer?.member : undefined;
  }

  /** Those of this person's computers with a card that this one does not know, and lets in nowhere. */
  strangers(statements: ReadonlyArray<ConnectSharedStatement>): ReadonlyArray<string> {
    const members = this.#ownCards(statements).flatMap(({ name, standing }) =>
      standing === "unknown" ? (this.memberOf(name) ?? []) : [],
    );
    return [...new Set(members)];
  }

  /** Whether a card is of a computer of this person's that this one knows. */
  readonly isOwn = (card: string): boolean => {
    const entry = this.#entries.get(card);
    return entry !== undefined && this.#knows.has(entry);
  };

  /** One that it knows lets in others in a book, and so says that they are this person's. */
  #learnFromBooks(): void {
    for (let last = -1; last !== this.#knows.size;) {
      last = this.#knows.size;
      const said = [...this.#store.shares.values()].flatMap(({ book }) =>
        Object.entries(book.cards).flatMap(([name, { by }]) => {
          const isOnesOwn = book.cards[by]?.person === book.cards[name]?.person;
          const entry = this.#entries.get(name);
          return isOnesOwn && entry !== undefined && this.isOwn(by) ? [entry] : [];
        }),
      );
      this.#learn(said);
    }
  }

  /** The cards of this person's computers, and how each of these stands to this one. */
  #ownCards(statements: ReadonlyArray<ConnectSharedStatement>): ReadonlyArray<SharedOwnCard> {
    const computers = this.#list?.list.computers;
    return this.#stated(statements).flatMap((statement) => {
      const computer = computers?.get(statement.entry);
      if (computer === undefined) return [];
      const isKnown = this.#knows.has(statement.entry);
      const standing = computer.off === undefined ? (isKnown ? "known" : "unknown") : "over";
      const { card } = statement;
      return [{ statement, card, name: sharedCardNameOf(card), standing }];
    });
  }

  /** What it does in a book for its person's other computers. */
  upkeep(share: string, statements: ReadonlyArray<ConnectSharedStatement>): SharedUpkeep {
    const book = this.#store.shares.get(share)?.book;
    const { own } = this;
    if (book === undefined || own === undefined) return { admit: [], drop: [], unstated: [] };
    return sharedUpkeep(book, own.name, this.#ownCards(statements));
  }

  // Books.

  get shares(): ReadonlyMap<string, KeptShare> {
    return this.#store.shares;
  }

  /** How many books are here that nothing but the service's word speaks for. */
  get unmet(): number {
    return [...this.shares.values()].filter(({ isMet }) => isMet !== true).length;
  }

  share(share: string): KeptShare | undefined {
    return this.#store.shares.get(share);
  }

  /** This person's number in a share, where this computer is in it. */
  personIn({ book, end }: KeptShare): number | undefined {
    const { own } = this;
    return own === undefined || end !== undefined ? undefined : book.cards[own.name]?.person;
  }

  isOwnersIn(kept: KeptShare): boolean {
    return this.personIn(kept) === SHARED_OWNER;
  }

  read(share: string, entries: ReadonlyArray<ConnectSharedSigned>): SharedReading["kind"] {
    const reading = readSharedEntries({
      share,
      entries,
      kept: this.share(share),
      card: this.own?.name,
      now: this.#at(),
    });
    if (reading.kind === "read") this.#keep(reading.kept);
    return reading.kind;
  }

  /** What this computer wrote, once it is in the book, with the keys that it began by that. */
  wrote(
    share: string,
    {
      entries,
      keys,
    }: {
      readonly entries: ReadonlyArray<ConnectSharedSigned>;
      readonly keys: ReadonlyMap<number, Uint8Array>;
    },
  ): void {
    this.#store.together(() => {
      if (this.read(share, entries) !== "read") throw new Error("It wrote what it cannot read.");
      this.addKeys(share, keys);
    });
  }

  /** Whether the last entry of another book than the one here is one by which its owner closes it. */
  closedElsewhere(share: string, signed: ConnectSharedSigned): boolean {
    const kept = this.share(share);
    const closed =
      kept === undefined ? undefined : readSharedClose({ kept, signed, now: this.#at() });
    if (closed !== undefined) this.#store.put(closed);
    return closed !== undefined;
  }

  #at(): string {
    return new Date(this.#now()).toISOString();
  }

  #keep(kept: KeptShare): void {
    const { book, keys } = kept;
    const { share } = book;
    this.#store.together(() => {
      this.#store.put(kept);
      this.#store.keepTexts(share, new Set(book.versions.map(({ file }) => file.digest)));
      const cached = this.#versions.get(share);
      if (cached !== undefined) {
        const retained = new Set(book.versions.map(({ entry }) => entry));
        for (const entry of cached.keys()) {
          if (!retained.has(entry)) cached.delete(entry);
        }
        if (cached.size === 0) this.#versions.delete(share);
      }
      for (const number of this.#keysOf(share).keys()) {
        if (keys[number] !== undefined) continue;
        this.#keysOf(share).delete(number);
        this.#store.kept.forgetSecret(sharedKeyName(share, number));
      }
      if (kept.end === undefined) this.#pruneActiveMedia(kept);
    });
  }

  /** Drops cached attachment pieces and decoded videos no longer needed by retained versions or drafts. */
  #pruneActiveMedia(kept: KeptShare, extraShown?: ReadonlySet<string>): void {
    const { book, guest } = kept;
    const { share } = book;
    const retainedDigests = new Set<string>(extraShown);
    for (const thing of Object.values(book.things)) {
      for (const file of thing.files) retainedDigests.add(file.digest);
    }
    for (const shown of [...(guest?.draft?.shows ?? []), ...(guest?.lastSent?.shows ?? [])]) {
      for (const file of shown.files) retainedDigests.add(file.digest);
    }
    this.#store.keepShown(share, retainedDigests);
    if (retainedDigests.size === 0) {
      this.#store.keepVideoCache(share, new Set());
      return;
    }
    const retainedSha256 = new Set<string>();
    for (const shown of [...(guest?.draft?.shows ?? []), ...(guest?.lastSent?.shows ?? [])]) {
      retainedSha256.add(shown.sha256);
    }
    let allShownVersionsKnown = true;
    for (const at of book.versions) {
      if (at.shows.length === 0) continue;
      if (!this.hasText(share, at)) {
        allShownVersionsKnown = false;
        continue;
      }
      const read = this.version(kept, at);
      if (read?.kind !== "good") {
        if (read === undefined) allShownVersionsKnown = false;
        continue;
      }
      for (const shown of read.text.shows.values()) retainedSha256.add(shown.sha256);
    }
    if (allShownVersionsKnown) {
      this.#store.keepVideoCache(share, retainedSha256);
    }
  }

  /** This computer begins it itself, or asks to be let into it. */
  begins(first: string): void {
    const began = this.#store.kept.read<ReadonlyArray<string>>(NAMES.began) ?? [];
    if (!began.includes(first)) this.#store.kept.write(NAMES.began, [...began, first]);
  }

  /** This computer asks by an answer to be let into a share. */
  asks(asked: Omit<SharedAsked, "at">): void {
    const now = this.#now();
    const before = this.asked.filter(({ at }) => now - at < ASKED_COUNTS_MS);
    this.#store.kept.write(NAMES.asked, [...before, { ...asked, at: now }]);
  }

  get asked(): ReadonlyArray<SharedAsked> {
    return this.#store.kept.read<ReadonlyArray<SharedAsked>>(NAMES.asked) ?? [];
  }

  /** Which of the books it goes by. What it goes by once, it goes by from then on. */
  meet(): void {
    const { own } = this;
    if (own === undefined) return;
    this.#learnFromBooks();
    const all = [...this.#store.shares.values()];
    const began = new Set(this.#store.kept.read<ReadonlyArray<string>>(NAMES.began));
    const asked = new Map(this.asked.map(({ answer, first }) => [answer, first]));
    // It asked for this one, and was let in by what it answered.
    for (const { answer, book } of all) {
      if (answer !== undefined && asked.get(answer) === book.first) began.add(book.first);
    }
    const waiting = all.filter(({ isMet }) => isMet !== true);
    const met = all.flatMap(({ book, end, isMet }) => {
      if (isMet !== true) return [];
      if (end === undefined) return [book];
      const counts = this.#now() - Date.parse(end.at) < SHARED_END_COUNTS_MS;
      return counts && end.before !== undefined ? [end.before] : [];
    });
    const found = sharedMet(
      waiting.map(({ book, end }) => end?.before ?? book),
      own.name,
      { began, isOwn: this.isOwn, met },
    );
    for (const kept of waiting) {
      if (found.has(kept.book.share)) this.#store.put({ ...kept, isMet: true });
    }
  }

  /** The artifact of this person's own that a share is of, as it stands in a thread here. */
  setHome(share: string, home: SharedHomeKept): void {
    const kept = this.share(share);
    if (kept !== undefined) this.#store.put({ ...kept, home });
  }

  /** What this computer keeps for a guest's editing in a share. */
  setGuest(share: string, guest: SharedGuestKept | undefined): void {
    const kept = this.share(share);
    if (kept === undefined) return;
    if (guest === undefined) {
      const { guest: _guest, ...rest } = kept;
      this.#store.put(rest);
      if (rest.end === undefined) this.#pruneActiveMedia(rest);
      return;
    }
    const updated = { ...kept, guest };
    this.#store.put(updated);
    if (updated.end === undefined) this.#pruneActiveMedia(updated);
  }

  // Addresses.

  /** Those of the people in a share, as the service says it. */
  addAddresses(share: string, addresses: ReadonlyMap<number, string>): void {
    const kept = this.share(share);
    if (kept === undefined) return;
    const all = { ...kept.addresses, ...Object.fromEntries(addresses) };
    this.#store.put({ ...kept, addresses: all });
  }

  /** Remembers which cards came with which address, also for when they share nothing any more. */
  noteSeen(): void {
    const cards = new Map<string, Set<string>>();
    for (const { addresses = {}, book, end, isMet } of this.shares.values()) {
      if (isMet !== true || end !== undefined) continue;
      for (const [person, address] of Object.entries(addresses)) {
        const key = connectEmailKey(address);
        const known = cards.get(key) ?? new Set<string>();
        for (const card of book.people[Number(person)]?.cards ?? []) known.add(card);
        if (known.size > 0) cards.set(key, known);
      }
    }
    const before = this.#seen();
    const now = Object.fromEntries([...cards].map(([key, known]) => [key, [...known].sort()]));
    const isMore = Object.entries(now).some(([key, known]) => known.join() !== before[key]?.join());
    if (isMore) this.#store.kept.write(NAMES.seen, { ...before, ...now });
  }

  #seen(): Readonly<Record<string, ReadonlyArray<string>>> {
    return this.#store.kept.read(NAMES.seen) ?? {};
  }

  /** Whether an address is one that this computer has seen, and only with other cards. */
  isKnownOtherwise(address: string, card: string): boolean {
    const cards = this.#seen()[connectEmailKey(address)];
    return cards !== undefined && !cards.includes(card);
  }

  // What is over.

  /**
   * Of a share that is over here nothing stays but its book, for as long as it
   * says whom this person has met, and the pieces that `shown` names. The rest
   * waits as long as that where something here `needs` it. `listed` are those
   * that the service still says something about.
   */
  sweep(
    listed: ReadonlySet<string>,
    {
      needs,
      shown,
    }: {
      readonly needs: (share: string) => boolean;
      readonly shown: (share: string) => ReadonlySet<string>;
    },
  ): void {
    for (const kept of this.shares.values()) {
      const { book, end, isMet } = kept;
      const { share } = book;
      const isListed = listed.has(share);
      if (end === undefined) {
        if (isMet !== true && !isListed) this.#forget(share);
        else this.#pruneActiveMedia(kept, shown(share));
        continue;
      }
      const isLong = this.#now() - Date.parse(end.at) >= SHARED_END_COUNTS_MS;
      if (isLong && !isListed) {
        this.#forget(share);
        continue;
      }
      if (!isLong && needs(share)) continue;
      this.#keys.delete(share);
      this.#versions.delete(share);
      this.#store.empty(share, shown(share));
      if (!isLong || end.before === undefined) continue;
      const { before: _before, ...rest } = end;
      this.#store.put({ ...kept, end: rest });
    }
  }

  /** Clears cached versions, media, and wrapped keys for a share that just ended. */
  emptyEnded(share: string, except: ReadonlySet<string> = new Set()): void {
    this.#keys.delete(share);
    this.#versions.delete(share);
    this.#store.empty(share, except);
  }

  #forget(share: string): void {
    this.#keys.delete(share);
    this.#versions.delete(share);
    this.#store.forget(share);
  }

  // Keys.

  #keysOf(share: string): Map<number, Buffer> {
    const held = this.#keys.get(share);
    if (held !== undefined) return held;
    const secrets = this.#store.kept.secrets(this.#vault, sharedKeysAt(share));
    const keys = new Map([...secrets].map(([number, key]) => [Number(number), key]));
    this.#keys.set(share, keys);
    return keys;
  }

  keys(share: string): ReadonlyMap<number, Buffer> {
    return this.#keysOf(share);
  }

  #addKey(share: string, number: number, key: Uint8Array): void {
    if (this.#keysOf(share).has(number)) return;
    this.#store.kept.addSecret(this.#vault, sharedKeyName(share, number), key);
    this.#keysOf(share).set(number, Buffer.from(key));
  }

  /** Those that this computer made. */
  addKeys(share: string, keys: ReadonlyMap<number, Uint8Array>): void {
    const kept = this.share(share);
    this.#store.together(() => {
      for (const [number, key] of keys) {
        if (kept?.keys[number] !== undefined) this.#addKey(share, number, key);
      }
    });
  }

  hasPresentKey({ book }: KeptShare): boolean {
    return this.#keysOf(book.share).has(book.key.number);
  }

  /**
   * Opens the present key by one of the seals, and the earlier ones by that.
   * Answers whose seals hold something else than the book means.
   */
  openKeys(share: string, seals: SharedSeals): ReadonlyArray<string> {
    const { own } = this;
    const kept = this.share(share);
    if (own === undefined || kept === undefined) return [];
    const { book, keys, ring } = kept;
    const { is, number } = book.key;
    const wrong: string[] = [];
    this.#store.together(() => {
      for (const { by, seal } of seals) {
        if (this.#keysOf(share).has(number)) break;
        if (seal.key !== number) continue;
        const key = openSharedSeal(seal, { share, number, is }, own);
        if (key === undefined) wrong.push(by);
        else this.#addKey(share, number, key);
      }
      this.#noteWrong(kept, wrong);
      const present = this.#keysOf(share).get(number);
      if (present === undefined || ring === undefined) return;
      const holds = book.key.holds.map((each) => ({ share, number: each, is: keys[each] ?? "" }));
      const lacks = holds.some((each) => each.is !== "" && !this.#keysOf(share).has(each.number));
      if (!lacks) return;
      for (const [each, key] of openSharedRing({ share, number, key: present }, ring, holds)) {
        this.#addKey(share, each, key);
      }
    });
    return wrong;
  }

  #noteWrong(kept: KeptShare, cards: ReadonlyArray<string>): void {
    const { book, sealedWrong = [] } = kept;
    const people = cards.flatMap((card) => book.cards[card]?.person ?? []);
    const all = new Set([...sealedWrong, ...people]);
    if (all.size > sealedWrong.length) this.#store.put({ ...kept, sealedWrong: [...all] });
  }

  // Versions.

  /**
   * What comes of a version. Nothing while its file or its key may still come:
   * a key that the present one does not hold is lost.
   */
  version(kept: KeptShare, at: SharedVersion): SharedVersionRead | undefined {
    const { book } = kept;
    const { share } = book;
    const known = this.#versions.get(share)?.get(at.entry);
    if (known !== undefined) return known;
    const key = this.#keysOf(share).get(at.key);
    if (key === undefined) return this.hasPresentKey(kept) ? { kind: "broken" } : undefined;
    const file = this.#store.text(share, at.file.digest);
    if (file === undefined) return undefined;
    const read = readSharedVersion(book, at, key, file);
    let ofShare = this.#versions.get(share);
    if (ofShare === undefined) {
      ofShare = new Map();
      this.#versions.set(share, ofShare);
    }
    ofShare.set(at.entry, read);
    return read;
  }

  hasText(share: string, { file }: SharedVersion): boolean {
    return this.#store.hasText(share, file.digest);
  }

  /** Its file, as it came from the service. Whether it is the one that the book means. */
  addText(share: string, { file }: SharedVersion, data: Uint8Array): boolean {
    const isIt = data.byteLength === file.bytes && sharedDigestOf(data) === file.digest;
    if (isIt) this.#store.putText(share, file.digest, data);
    return isIt;
  }

  standing(kept: KeptShare): {
    readonly standing: SharedStanding;
    readonly passedOver: ReadonlyArray<SharedVersion>;
  } {
    return sharedStanding(kept.book, (at) => this.version(kept, at));
  }
}
