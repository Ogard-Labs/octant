// Who is in the shares of this computer's person: what they call themselves,
// whose accounts they are, and what they may do. Everything that the person
// can do about somebody who is in one goes through here. docs/design/connect-
// shared-artifacts.md, "What a person sees", owns the rules.

import type { ConnectSharedId, ConnectSharedRight } from "@octant/contracts/connect-shared";
import type { ConnectSharedHostPerson } from "@octant/contracts/connect-shared-host";
import { ConnectName } from "@octant/contracts/octant-connect";
import { UserEmailAddress } from "@octant/contracts/user-profile";
import { SHARED_OWNER, type SharedBook } from "@octant/domain/connect-shared-book";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";
import { Schema } from "effect";
import type { SharedComputer } from "./connectSharedComputer";
import { openSharedName } from "./connectSharedKeys";
import type { KeptShare } from "./connectSharedStore";
import type { SharedStop, SharedSync } from "./connectSharedSync";

const isName = Schema.is(ConnectName);
const isAddress = Schema.is(UserEmailAddress);

/** Somebody in a share, by their number there. */
export interface SharedPersonIn {
  readonly share: ConnectSharedId;
  readonly person: number;
}

type Somebody = Pick<ConnectSharedHostPerson, "address" | "name">;

/** Somebody whose cards are in no share of this person's any more. */
export interface SharedNotMet {
  readonly status: "not-met";
}
const NOT_MET: SharedNotMet = { status: "not-met" };
/** The same for the same account, however that is written. */
const addressOf = ({ addresses = {} }: KeptShare, person: number): string | undefined => {
  const address = addresses[person];
  return address === undefined ? undefined : connectEmailKey(address);
};
const NOT_THERE: SharedStop = { status: "not-taken", why: "over" };

export class SharedPeople {
  readonly #computer: SharedComputer;
  readonly #sync: SharedSync;
  /** Names that were opened, by how they stand locked in a book. */
  readonly #names = new Map<string, ConnectName | undefined>();

  constructor(options: { readonly computer: SharedComputer; readonly sync: SharedSync }) {
    this.#computer = options.computer;
    this.#sync = options.sync;
  }

  /** What they call themselves, and their address, as far as this computer may know either. */
  who({ addresses = {}, book }: KeptShare, person: number): Somebody {
    const name = this.#nameOf(book, person);
    const address = addresses[person];
    return {
      ...(name === undefined ? {} : { name }),
      ...(isAddress(address) ? { address } : {}),
    };
  }

  #nameOf({ people, share }: SharedBook, person: number): ConnectName | undefined {
    const name = people[person]?.name;
    const key = name === undefined ? undefined : this.#computer.keys(share).get(name.key);
    if (name === undefined || key === undefined) return undefined;
    const known = this.#names.get(name.locked);
    if (known !== undefined || this.#names.has(name.locked)) return known;
    const opened = openSharedName({ share, number: name.key, key }, name.locked);
    // Somebody else locked it, so it may be anything.
    const read = isName(opened) ? opened : undefined;
    this.#names.set(name.locked, read);
    return read;
  }

  /** Everybody who is in a share, its owner first. */
  in(kept: KeptShare): ReadonlyArray<ConnectSharedHostPerson> {
    const { book, sealedWrong = [] } = kept;
    const own = this.#computer.personIn(kept);
    return book.people.flatMap(({ by, cards, isIn, may }, person) => {
      if (!isIn) return [];
      const isByGone = person !== SHARED_OWNER && book.cards[by] === undefined;
      return [
        {
          person,
          ...this.who(kept, person),
          may,
          cards,
          ...(person === own ? { own: true as const } : {}),
          ...(isByGone && own === SHARED_OWNER ? { isByGone: true as const } : {}),
          ...(sealedWrong.includes(person) ? { sealedWrong: true as const } : {}),
        },
      ];
    });
  }

  /** How many others are in it. */
  static count({ book }: KeptShare): number {
    return book.people.filter(({ isIn }, person) => isIn && person !== SHARED_OWNER).length;
  }

  /** The shares of whoever owns this one, among those that this person is given. */
  ofSameOwner(share: string): ReadonlyArray<string> {
    const kept = this.#computer.share(share);
    if (kept === undefined) return [share];
    const cards = new Set(kept.book.people[SHARED_OWNER]?.cards);
    const address = addressOf(kept, SHARED_OWNER);
    const isTheirs = (other: KeptShare): boolean =>
      (address !== undefined && addressOf(other, SHARED_OWNER) === address) ||
      other.book.people[SHARED_OWNER]?.cards.some((card) => cards.has(card)) === true;
    return [...this.#computer.shares.values()].flatMap((other) => {
      const person = this.#computer.personIn(other);
      const isGuests = person !== undefined && person !== SHARED_OWNER && other.isMet === true;
      return isGuests && isTheirs(other) ? [other.book.share] : [];
    });
  }

  // Those that this person shares with already.

  /** Shares of this person's own that are established and still open. */
  #own(): ReadonlyArray<KeptShare> {
    return [...this.#computer.shares.values()].filter(
      (kept) => kept.isMet === true && kept.end === undefined && this.#computer.isOwnersIn(kept),
    );
  }

  /**
   * Everybody that this person shares something with, each once, and in which
   * share they are found. Two of them are one when they have a card in common.
   */
  known(except?: string): ReadonlyArray<SharedPersonIn & Somebody> {
    const there = except === undefined ? undefined : this.#computer.share(except);
    const taken = new Set(Object.keys(there?.book.cards ?? {}));
    const found = this.#own().flatMap((kept) =>
      kept.book.people.flatMap(({ cards, isIn }, person) =>
        isIn && person !== SHARED_OWNER ? [{ kept, person, cards }] : [],
      ),
    );
    // The one with the most computers comes first, and stands for the others.
    return found
      .toSorted((one, other) => other.cards.length - one.cards.length)
      .flatMap(({ cards, kept, person }) => {
        const isNew = cards.every((card) => !taken.has(card));
        for (const card of cards) taken.add(card);
        const share = kept.book.share as ConnectSharedId;
        return isNew ? [{ share, person, ...this.who(kept, person) }] : [];
      });
  }

  /** Lets somebody into a share that this person shares something else with. */
  async give(
    share: string,
    from: SharedPersonIn,
    may: ConnectSharedRight,
    options?: { readonly replacing?: ConnectSharedId },
  ): Promise<SharedStop | SharedNotMet | undefined> {
    const readFrom = () => {
      const found = this.#own().find(({ book }) => book.share === from.share);
      const person = found?.book.people[from.person];
      const name = found === undefined ? undefined : this.#nameOf(found.book, from.person);
      if (
        found === undefined ||
        from.person === SHARED_OWNER ||
        person?.isIn !== true ||
        name === undefined
      ) {
        return undefined;
      }
      const cards = person.cards.flatMap((card) => {
        const { receives, signs } = found.book.cards[card] ?? {};
        return receives === undefined || signs === undefined ? [] : [{ receives, signs }];
      });
      return cards.length === 0 ? undefined : { person, name, cards };
    };
    if (readFrom() === undefined) return NOT_MET;
    let notMet = false;
    const stop = await this.#sync.say(
      share,
      (run, kept) => {
        if (kept.isMet !== true || kept.end !== undefined || !this.#computer.isOwnersIn(kept)) {
          return { status: "refused", kind: "not-allowed" };
        }
        const current = readFrom();
        if (current === undefined) {
          notMet = true;
          return undefined;
        }
        if (current.person.cards.some((card) => run.book.cards[card] !== undefined)) {
          return { status: "not-taken", why: "is-in" };
        }
        run.give({ may, cards: current.cards, name: current.name });
        return undefined;
      },
      options?.replacing === undefined ? undefined : { replacing: options.replacing },
    );
    if (stop !== undefined) return stop;
    return notMet ? NOT_MET : undefined;
  }

  /** What somebody may do from now on. */
  async changeRight(
    { person, share }: SharedPersonIn,
    may: ConnectSharedRight,
  ): Promise<SharedStop | undefined> {
    return await this.#sync.say(share, (run) => {
      const now = run.book.people[person];
      if (now?.isIn !== true || person === SHARED_OWNER) return NOT_THERE;
      if (now.may !== may) run.say({ kind: "right", person, may });
      return undefined;
    });
  }

  /** They get nothing newer, and Octant takes it off their computers. */
  async end({ person, share }: SharedPersonIn): Promise<SharedStop | undefined> {
    return await this.#sync.say(share, (run) => {
      if (person !== SHARED_OWNER && run.book.people[person]?.isIn === true) {
        run.say({ kind: "end", person });
      }
    });
  }
}
