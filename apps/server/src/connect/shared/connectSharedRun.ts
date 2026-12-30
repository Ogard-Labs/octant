// Entries that this computer adds to the book of a share in one go. Each goes
// on from the one before it by the same rules that everybody reads them by, so
// nothing is sent that the service or another computer would refuse. docs/
// design/connect-shared-artifacts.md, "The book" and "The keys of a share",
// owns the rules.

import {
  CONNECT_SHARED_ENTRY_FORMAT,
  type ConnectSharedCard,
  type ConnectSharedSays,
  type ConnectSharedSeal,
  type ConnectSharedSigned,
} from "@octant/contracts/connect-shared";
import type { ConnectSharedAddRequest } from "@octant/contracts/connect-shared-store";
import {
  sharedKeysNeeded,
  sharedSealsFor,
  takeSharedEntry,
  type SharedBook,
  type SharedRefusal,
} from "@octant/domain/connect-shared-book";
import { SHARED_FIRST } from "@octant/domain/connect-shared-forms";
import {
  lockSharedName,
  lockSharedRing,
  newSharedKey,
  sealSharedKey,
  sharedDigestOf,
  sharedKeyIs,
  signSharedEntry,
  type SharedCardKeys,
  type SharedKeyAt,
} from "./connectSharedKeys";

type Said<Kind extends ConnectSharedSays["kind"]> = Omit<
  Extract<ConnectSharedSays, { readonly kind: Kind }>,
  "kind"
>;

/** The rules do not let this computer say that, as the book is now. */
export class SharedRunRefused extends Error {
  readonly because: SharedRefusal;
  constructor(because: SharedRefusal) {
    super(`Not said in a shared book: ${because}`);
    this.because = because;
  }
}

export class SharedRun {
  readonly #share: string;
  readonly #own: SharedCardKeys;
  readonly #at: () => string;
  readonly #keys: Map<number, Uint8Array>;
  readonly #made = new Map<number, Uint8Array>();
  readonly #entries: ConnectSharedSigned[] = [];
  readonly #seals: ConnectSharedSeal[] = [];
  #book: SharedBook | undefined;

  constructor({
    at,
    book,
    keys = new Map(),
    own,
    share,
  }: {
    readonly share: string;
    /** As far as it goes now. Nothing where the share begins with this. */
    readonly book?: SharedBook | undefined;
    /** Those of its keys that this computer has. */
    readonly keys?: ReadonlyMap<number, Uint8Array>;
    readonly own: SharedCardKeys;
    /** When an entry is signed, since a file may have to be sent between two of them. */
    readonly at: () => string;
  }) {
    this.#share = share;
    this.#book = book;
    this.#keys = new Map(keys);
    this.#own = own;
    this.#at = at;
  }

  /** The book with all that was said so far. */
  get book(): SharedBook {
    if (this.#book === undefined) throw new Error("A share begins with its first entry.");
    return this.#book;
  }

  /** The key that everything is locked with from here on. */
  get present(): SharedKeyAt {
    const { number } = this.book.key;
    const key = this.#keys.get(number);
    if (key === undefined) throw new Error("The present key of the share is not here.");
    return { share: this.#share, number, key };
  }

  /** The one that the next version is locked with, also where a new one has to begin before it. */
  get coming(): SharedKeyAt {
    return this.#isKeyDue() ? this.#newKey(this.book.key.number + 1) : this.present;
  }

  /** The keys that begin with this, which its computer keeps once the entries are in the book. */
  get made(): ReadonlyMap<number, Uint8Array> {
    return this.#made;
  }

  get request(): ConnectSharedAddRequest {
    return {
      share: this.#share as ConnectSharedAddRequest["share"],
      entries: this.#entries,
      seals: this.#seals,
    };
  }

  /** The first entry, with the first key. */
  open(says: Omit<Said<"open">, "rules" | "key" | "name"> & { readonly name: string }): void {
    const first = this.#newKey(1);
    const { name, ...rest } = says;
    this.#say({
      kind: "open",
      rules: 1,
      ...rest,
      key: sharedKeyIs(first),
      name: lockSharedName(first, name),
    });
  }

  /** A new key, which holds those before it that are still needed. */
  key(): void {
    const next = this.#newKey(this.book.key.number + 1);
    const earlier = sharedKeysNeeded(this.book).map((number) => this.#keys.get(number));
    this.#say({
      kind: "key",
      number: next.number,
      key: sharedKeyIs(next),
      ring: lockSharedRing(next, earlier),
    });
  }

  /** Whether a new one has to be there first, or the present one is not here. */
  #isKeyDue(): boolean {
    return this.book.keyDue || !this.#keys.has(this.book.key.number);
  }

  keyIfDue(): void {
    if (this.#isKeyDue()) this.key();
  }

  /** Lets somebody new in, who is the next person in the book. */
  give(says: Omit<Said<"give">, "person" | "name"> & { readonly name: string }): void {
    this.keyIfDue();
    const { name, ...rest } = says;
    this.#say({
      kind: "give",
      person: this.book.people.length,
      ...rest,
      name: lockSharedName(this.present, name),
    });
  }

  /** What takes no key. */
  say(
    says: Extract<ConnectSharedSays, { kind: "right" | "drop" | "end" | "left" | "close" }>,
  ): void {
    this.#say(says);
  }

  /** More of this person's own computers. */
  admit(cards: ReadonlyArray<ConnectSharedCard>): void {
    this.#say({ kind: "admit", cards });
  }

  /** Its file is locked with the `coming` key, and is at the service. */
  version(says: Said<"version">): void {
    this.keyIfDue();
    this.#say({ kind: "version", ...says });
  }

  /** The same one for as long as it is not in the book. */
  #newKey(number: number): SharedKeyAt {
    const key = this.#made.get(number) ?? newSharedKey();
    this.#keys.set(number, key);
    this.#made.set(number, key);
    return { share: this.#share, number, key };
  }

  #say(says: ConnectSharedSays): void {
    const book = this.#book;
    const { digest, entry, signed } = signSharedEntry(
      {
        format: CONNECT_SHARED_ENTRY_FORMAT,
        share: this.#share,
        place: (book?.place ?? 0) + 1,
        previous: book?.last ?? SHARED_FIRST,
        at: this.#at(),
        says,
      },
      this.#own,
    );
    const step = takeSharedEntry({ book, entry, digest, digestOf: sharedDigestOf });
    if (step.kind === "refused") throw new SharedRunRefused(step.because);
    this.#book = step.book;
    this.#entries.push(signed);
    for (const name of sharedSealsFor(says, step.book, sharedDigestOf)) {
      const card = step.book.cards[name];
      if (card !== undefined) this.#seals.push(sealSharedKey(this.present, card));
    }
  }
}
