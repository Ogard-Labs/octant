// Whom a computer goes by in the books of shared artifacts, and what it does
// there for its own person's other computers. A book counts only when something
// other than the service's word says that it is the right one. docs/design/
// connect-shared-artifacts.md, "Whom a computer goes by" and "A person's own
// computers", owns the rules.

import {
  CONNECT_SHARED_MOST,
  type ConnectSharedCard,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import { SHARED_OWNER, type SharedBook } from "./connectSharedBook";

export interface SharedKnowledge {
  /** The first entries of the shares that this computer began, or was offered and asked for. */
  readonly began: ReadonlySet<string>;
  /** Whether a card is of another computer of this person's that this one knows. */
  readonly isOwn: (card: string) => boolean;
  /**
   * The books that it goes by already, with those of shares that ended less
   * than thirty days ago as they stood before their end.
   */
  readonly met: ReadonlyArray<SharedBook>;
}

/** The owner's cards in a share that a computer's person is a guest in. */
const ownersMet = (books: ReadonlyArray<SharedBook>, card: string): ReadonlySet<string> =>
  new Set(
    books
      .filter((book) => (book.cards[card]?.person ?? SHARED_OWNER) !== SHARED_OWNER)
      .flatMap((book) => book.people[SHARED_OWNER]?.cards ?? []),
  );

/** Which of some books this computer goes by, by the names of their shares. */
export function sharedMet(
  books: ReadonlyArray<SharedBook>,
  card: string,
  { began, isOwn, met }: SharedKnowledge,
): ReadonlySet<string> {
  const found = new Set<string>();
  const waiting = new Map(books.map((book) => [book.share, book]));
  let known = [...met];
  // One share can be what another is known by.
  for (let last = -1; last !== found.size;) {
    last = found.size;
    const owners = ownersMet(known, card);
    for (const [share, book] of waiting) {
      const own = book.cards[card];
      const byItself = began.has(book.first);
      const byOwn = own !== undefined && own.by !== card && isOwn(own.by);
      const byOwner =
        own !== undefined &&
        own.person !== SHARED_OWNER &&
        book.ownerWrote.some((writer) => owners.has(writer));
      if (!byItself && !byOwn && !byOwner) continue;
      found.add(share);
      waiting.delete(share);
      known = [...known, book];
    }
  }
  return found;
}

/** A card of this person's, as a computer of theirs states it. */
export interface SharedOwnCard {
  readonly statement: Pick<ConnectSharedStatement, "entry" | "number">;
  readonly name: string;
  readonly card: ConnectSharedCard;
  /**
   * Whether the acceptance that it names holds and this computer knows the
   * other one, holds only, or is over.
   */
  readonly standing: "known" | "unknown" | "over";
}

export interface SharedUpkeep {
  readonly admit: ReadonlyArray<ConnectSharedCard>;
  /** By their names. */
  readonly drop: ReadonlyArray<string>;
  /** Cards of this person's that are in and that nobody states. */
  readonly unstated: ReadonlyArray<string>;
}

/** The card that each acceptance goes by, which is the one with the highest number. */
export function newestSharedCards(
  statements: ReadonlyArray<SharedOwnCard>,
): ReadonlyMap<string, SharedOwnCard> {
  const newest = new Map<string, SharedOwnCard>();
  for (const each of statements) {
    const before = newest.get(each.statement.entry);
    if (before === undefined || before.statement.number < each.statement.number) {
      newest.set(each.statement.entry, each);
    }
  }
  return newest;
}

/**
 * What a computer that is in does for its person's others: lets in those that
 * it knows, and drops a card whose acceptance is over or that the same computer
 * has stated a newer one for.
 */
export function sharedUpkeep(
  book: SharedBook,
  card: string,
  statements: ReadonlyArray<SharedOwnCard>,
): SharedUpkeep {
  const person = book.cards[card]?.person;
  const held = person === undefined ? [] : (book.people[person]?.cards ?? []);
  if (book.closed !== undefined || held.length === 0) return { admit: [], drop: [], unstated: [] };
  const newest = newestSharedCards(statements);
  const stated = new Map(statements.map((each) => [each.name, each]));
  const isOver = (name: string): boolean => {
    const own = stated.get(name);
    if (own === undefined) return false;
    return own.standing === "over" || newest.get(own.statement.entry)?.name !== name;
  };
  // Its own card is for the others to drop. It signs with that one.
  const drop = held.filter((name) => name !== card && isOver(name));
  const room = CONNECT_SHARED_MOST.cards - held.length + drop.length;
  const admit = [...newest.values()].filter(
    ({ name, standing }) => standing === "known" && book.cards[name] === undefined,
  );
  return {
    admit: admit.slice(0, room).map((each) => each.card),
    drop,
    unstated: held.filter((name) => !stated.has(name)),
  };
}
