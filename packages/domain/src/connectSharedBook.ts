// Reads the book of a shared artifact, one entry after the other: who is in,
// what each may do, which key locks what is written next, and which versions
// there are. The service reads it with this before it takes an entry, and every
// computer reads it again. Signatures are checked where the keys are, with the
// card that is named here. docs/design/connect-shared-artifacts.md, "The book",
// owns the rules.

import {
  CONNECT_SHARED_MOST,
  type ConnectSharedCard,
  type ConnectSharedEntry,
  type ConnectSharedFile,
  type ConnectSharedId,
  type ConnectSharedRight,
  type ConnectSharedSays,
  type ConnectSharedThing,
} from "@octant/contracts/connect-shared";
import { SHARED_FIRST, sharedCardText } from "./connectSharedForms";

/** The number of the owner. The others are numbered from 1, in the order they came. */
export const SHARED_OWNER = 0;

export interface SharedName {
  readonly locked: string;
  /** The number of the key that it is locked with. */
  readonly key: number;
}

export interface SharedPerson {
  readonly may: "own" | ConnectSharedRight;
  readonly isIn: boolean;
  /** The names of their cards that are in. */
  readonly cards: ReadonlyArray<string>;
  /** Kept for as long as they are in, or a version that is kept is theirs. */
  readonly name?: SharedName;
  /** The owner's card that let them in, or last changed what they may do. */
  readonly by: string;
  /** How many entries they have written. */
  readonly entries: number;
}

export interface SharedCardIn extends ConnectSharedCard {
  readonly person: number;
  /** The card that let it in. */
  readonly by: string;
}

/** The numbers from the first to the last. */
type SharedNumbers = readonly [number, number];

export interface SharedVersion {
  readonly place: number;
  /** The digest of its entry. */
  readonly entry: string;
  readonly at: string;
  readonly person: number;
  readonly card: string;
  readonly key: number;
  readonly file: ConnectSharedFile;
  /** The numbers of the things that it shows. */
  readonly shows: ReadonlyArray<SharedNumbers>;
}

export interface SharedKey {
  readonly number: number;
  /** What only this key has. */
  readonly is: string;
  /** The entry that began it. */
  readonly place: number;
  /** The numbers of the earlier ones that its entry holds, in that order. */
  readonly holds: ReadonlyArray<number>;
}

/** What a book says up to its last entry. It is plain data, so it can be kept and gone on from. */
export interface SharedBook {
  readonly share: ConnectSharedId;
  /** The digest of its first entry. */
  readonly first: string;
  /** The last entry, and its digest. */
  readonly place: number;
  readonly last: string;
  readonly mark: string;
  readonly after?: Extract<ConnectSharedSays, { readonly kind: "open" }>["after"];
  /** By their numbers. */
  readonly people: ReadonlyArray<SharedPerson>;
  /** Every card that is in, by its name. */
  readonly cards: Readonly<Record<string, SharedCardIn>>;
  /** The owner's cards that have written in it, whether they are in or not. */
  readonly ownerWrote: ReadonlyArray<string>;
  readonly key: SharedKey;
  /** Somebody or some computer went. Nothing is locked with the present key any more. */
  readonly keyDue: boolean;
  /** Those that are kept, the oldest first. */
  readonly versions: ReadonlyArray<SharedVersion>;
  /** Every thing that a version that is kept shows, by its number. */
  readonly things: Readonly<Record<number, ConnectSharedThing>>;
  readonly nextThing: number;
  /** It is over, and perhaps another goes on from it. */
  readonly closed?: { readonly next?: string };
}

export type SharedRefusal =
  /** It does not follow the last entry. */
  | "not-next"
  /** The card that signs it is not in. */
  | "not-in"
  /** Whoever it is may not say this. */
  | "not-allowed"
  /** A new key comes first. */
  | "key-due"
  | "closed"
  /** The book has no more room for it. */
  | "full"
  /** It says something that cannot be. */
  | "broken";

export type SharedStep =
  | { readonly kind: "taken"; readonly book: SharedBook }
  | { readonly kind: "refused"; readonly because: SharedRefusal };

const refused = (because: SharedRefusal): SharedStep => ({ kind: "refused", because });
const taken = (book: SharedBook): SharedStep => ({ kind: "taken", book });

type Said<Kind extends ConnectSharedSays["kind"]> = Extract<
  ConnectSharedSays,
  { readonly kind: Kind }
>;

interface SharedReading {
  /** Nothing before the first entry. */
  readonly book: SharedBook | undefined;
  readonly entry: ConnectSharedEntry;
  /** SHA-256 in lowercase hex. */
  readonly digestOf: (text: string) => string;
}

/** The card that an entry has to be signed by, or nothing when that one is not in. */
export function sharedSignerOf({
  book,
  digestOf,
  entry,
}: SharedReading): ConnectSharedCard | undefined {
  if (book !== undefined) return book.cards[entry.card];
  if (entry.says.kind !== "open") return undefined;
  return entry.says.cards.find((card) => digestOf(sharedCardText(card)) === entry.card);
}

/** What the book says with one more entry. `digest` is the one of the entry's text. */
export function takeSharedEntry(input: SharedReading & { readonly digest: string }): SharedStep {
  const { book, digest, entry } = input;
  if (sharedSignerOf(input) === undefined) {
    return refused(book?.closed === undefined ? "not-in" : "closed");
  }
  if (book === undefined) return opened(input);
  const { card, place, previous, says, share } = entry;
  if (book.closed !== undefined) return refused("closed");
  if (share !== book.share) return refused("broken");
  if (place !== book.place + 1 || previous !== book.last) return refused("not-next");
  const person = book.cards[card]?.person ?? -1;
  const writer = book.people[person];
  if (writer === undefined) return refused("not-in");
  if (!mayStillWrite(book, writer, says)) return refused("full");
  const isOwner = person === SHARED_OWNER;
  if (isOwner && !book.ownerWrote.includes(card)) {
    return said({ ...input, book: { ...book, ownerWrote: [...book.ownerWrote, card] }, person });
  }
  return said({ digest, digestOf: input.digestOf, entry, book, person });
}

/** Whether the book has room for what somebody says. What ends something has more of it. */
function mayStillWrite(book: SharedBook, writer: SharedPerson, says: ConnectSharedSays): boolean {
  switch (says.kind) {
    case "close":
      return true;
    case "end":
    case "left":
    case "drop":
      return book.place < CONNECT_SHARED_MOST.entriesWithEnds;
    default:
      return (
        book.place < CONNECT_SHARED_MOST.entries &&
        (writer.may === "own" || writer.entries < CONNECT_SHARED_MOST.entriesOfOne)
      );
  }
}

interface Saying {
  readonly book: SharedBook;
  readonly entry: ConnectSharedEntry;
  readonly digest: string;
  readonly digestOf: (text: string) => string;
  /** Who says it. */
  readonly person: number;
}

function said(saying: Saying): SharedStep {
  const { book, digest, entry, person } = saying;
  const { says } = entry;
  const isOwner = person === SHARED_OWNER;
  const mayEdit = isOwner || book.people[person]?.may === "edit";
  const next: Saying = {
    ...saying,
    book: {
      ...withPerson(book, person, (writer) => ({ ...writer, entries: writer.entries + 1 })),
      place: entry.place,
      last: digest,
    },
  };
  switch (says.kind) {
    case "open":
      return refused("broken");
    case "give":
      if (!isOwner) return refused("not-allowed");
      return book.keyDue ? refused("key-due") : given(next, says);
    case "right":
      return isOwner ? rightChanged(next, says) : refused("not-allowed");
    case "admit":
      return admitted(next, says);
    case "drop":
      return dropped(next, says);
    case "end":
      if (!isOwner) return refused("not-allowed");
      if (says.person === SHARED_OWNER || book.people[says.person]?.isIn !== true) {
        return refused("broken");
      }
      return taken(without(next.book, says.person));
    case "left":
      return isOwner ? refused("not-allowed") : taken(without(next.book, person));
    case "key":
      return mayEdit ? keyBegun(next, says) : refused("not-allowed");
    case "version":
      if (!mayEdit || (says.brings !== undefined && !isOwner)) return refused("not-allowed");
      return book.keyDue ? refused("key-due") : versionAdded(next, says);
    case "close":
      return isOwner
        ? taken({
            ...next.book,
            closed: says.next === undefined ? {} : { next: says.next },
          })
        : refused("not-allowed");
  }
}

const withPerson = (
  book: SharedBook,
  person: number,
  change: (was: SharedPerson) => SharedPerson,
): SharedBook => ({
  ...book,
  people: book.people.map((each, number) => (number === person ? change(each) : each)),
});

/** The cards by their names, or nothing when one of them is there already or stands twice. */
function newCards(
  { book, digestOf }: Pick<Saying, "digestOf"> & { readonly book: Pick<SharedBook, "cards"> },
  cards: ReadonlyArray<ConnectSharedCard>,
  as: Pick<SharedCardIn, "person" | "by">,
): Readonly<Record<string, SharedCardIn>> | undefined {
  const added = Object.fromEntries(
    cards.map(({ receives, signs }) => [
      digestOf(sharedCardText({ receives, signs })),
      { signs, receives, ...as },
    ]),
  );
  const names = Object.keys(added);
  return names.length === cards.length && names.every((name) => book.cards[name] === undefined)
    ? added
    : undefined;
}

function opened({
  digest,
  digestOf,
  entry,
}: SharedReading & { readonly digest: string }): SharedStep {
  const { card, place, previous, says, share } = entry;
  if (says.kind !== "open" || place !== 1 || previous !== SHARED_FIRST) return refused("broken");
  const cards = newCards({ book: { cards: {} }, digestOf }, says.cards, {
    person: SHARED_OWNER,
    by: card,
  });
  if (cards === undefined || says.after?.share === share) return refused("broken");
  return taken({
    share,
    first: digest,
    place,
    last: digest,
    mark: says.mark,
    ...(says.after === undefined ? {} : { after: says.after }),
    people: [
      {
        may: "own",
        isIn: true,
        cards: Object.keys(cards),
        name: { locked: says.name, key: 1 },
        by: card,
        entries: 1,
      },
    ],
    cards,
    ownerWrote: [card],
    key: { number: 1, is: says.key, place, holds: [] },
    keyDue: false,
    versions: [],
    things: {},
    nextThing: 1,
  });
}

function given({ book, digestOf, entry }: Saying, says: Said<"give">): SharedStep {
  if (says.person !== book.people.length) return refused("broken");
  const by = entry.card;
  const cards = newCards({ book, digestOf }, says.cards, { person: says.person, by });
  if (cards === undefined) return refused("broken");
  const person: SharedPerson = {
    may: says.may,
    isIn: true,
    cards: Object.keys(cards),
    name: { locked: says.name, key: book.key.number },
    by,
    entries: 0,
  };
  return taken({
    ...book,
    people: [...book.people, person],
    cards: { ...book.cards, ...cards },
  });
}

function rightChanged({ book, entry }: Saying, says: Said<"right">): SharedStep {
  const person = book.people[says.person];
  if (person?.isIn !== true || person.may === "own" || person.may === says.may) {
    return refused("broken");
  }
  return taken(withPerson(book, says.person, (was) => ({ ...was, may: says.may, by: entry.card })));
}

function admitted({ book, digestOf, entry, person }: Saying, says: Said<"admit">): SharedStep {
  const cards = newCards({ book, digestOf }, says.cards, { person, by: entry.card });
  const held = book.people[person]?.cards.length ?? 0;
  if (cards === undefined || held + says.cards.length > CONNECT_SHARED_MOST.cards) {
    return refused("broken");
  }
  return taken({
    ...withPerson(book, person, (was) => ({
      ...was,
      cards: [...was.cards, ...Object.keys(cards)],
    })),
    cards: { ...book.cards, ...cards },
  });
}

function dropped({ book, person }: Saying, says: Said<"drop">): SharedStep {
  const going = new Set(says.cards);
  const holder = book.people[person];
  if (
    holder === undefined ||
    going.size !== says.cards.length ||
    says.cards.some((card) => book.cards[card]?.person !== person)
  ) {
    return refused("broken");
  }
  // With the last one the person is out, and with the owner's last one it is over.
  if (going.size === holder.cards.length) {
    return taken(person === SHARED_OWNER ? { ...book, closed: {} } : without(book, person));
  }
  return taken({
    ...withPerson(book, person, (was) => ({
      ...was,
      cards: was.cards.filter((card) => !going.has(card)),
    })),
    cards: withoutCards(book, going),
    keyDue: true,
  });
}

const withoutCards = (book: SharedBook, going: ReadonlySet<string>): SharedBook["cards"] =>
  Object.fromEntries(Object.entries(book.cards).filter(([name]) => !going.has(name)));

/** The book with a person out of it. */
function without(book: SharedBook, person: number): SharedBook {
  const going = new Set(book.people[person]?.cards ?? []);
  return namesForgotten(
    {
      ...withPerson(book, person, (was) => ({ ...was, isIn: false, cards: [] })),
      cards: withoutCards(book, going),
      keyDue: true,
    },
    [person],
  );
}

/** The name of somebody who is out goes with the last version of theirs. */
function namesForgotten(book: SharedBook, people: ReadonlyArray<number>): SharedBook {
  const going = new Set(
    people.filter(
      (person) =>
        book.people[person]?.isIn === false &&
        book.versions.every((version) => version.person !== person),
    ),
  );
  if (going.size === 0) return book;
  return {
    ...book,
    people: book.people.map((each, number) => {
      if (!going.has(number)) return each;
      const { name: _name, ...rest } = each;
      return rest;
    }),
  };
}

/**
 * The numbers of the keys that something is still locked with: a version that
 * is kept, and the name of somebody who is in or wrote one. The newest of them,
 * when there are more than an entry holds.
 */
export function sharedKeysNeeded(book: SharedBook): ReadonlyArray<number> {
  const numbers = new Set([
    ...book.versions.map(({ key }) => key),
    ...book.people.flatMap(({ name }) => (name === undefined ? [] : [name.key])),
  ]);
  return [...numbers].sort((one, other) => one - other).slice(-CONNECT_SHARED_MOST.ringKeys);
}

const NONCE_AND_TAG = 12 + 16;

/** How many letters the earlier keys take, locked: 32 bytes for each. */
export const sharedRingLetters = (keys: number): number =>
  Math.ceil(((NONCE_AND_TAG + 32 * keys) * 4) / 3);

function keyBegun({ book, entry }: Saying, says: Said<"key">): SharedStep {
  const holds = sharedKeysNeeded(book);
  if (
    says.number !== book.key.number + 1 ||
    says.key === book.key.is ||
    says.ring.length !== sharedRingLetters(holds.length)
  ) {
    return refused("broken");
  }
  return taken({
    ...book,
    key: { number: says.number, is: says.key, place: entry.place, holds },
    keyDue: false,
  });
}

/** Whether these are written the one way there is: the lowest first, none twice, and as few as can be. */
const areInOrder = (numbers: ReadonlyArray<SharedNumbers>): boolean =>
  numbers.every(([first, last], at) => {
    const before = numbers[at - 1];
    return first <= last && (before === undefined || first > before[1] + 1);
  });

const countOf = (numbers: ReadonlyArray<SharedNumbers>): number =>
  numbers.reduce((sum, [first, last]) => sum + last - first + 1, 0);

/** Every number that these stand for. */
export function* sharedNumbersIn(numbers: ReadonlyArray<SharedNumbers>): Generator<number> {
  for (const [first, last] of numbers) {
    for (let number = first; number <= last; number += 1) yield number;
  }
}

/** The numbers, written the one way there is. */
export function writeSharedNumbers(numbers: Iterable<number>): ReadonlyArray<SharedNumbers> {
  const written: [number, number][] = [];
  for (const number of [...new Set(numbers)].sort((one, other) => one - other)) {
    const last = written.at(-1);
    if (last !== undefined && last[1] === number - 1) last[1] = number;
    else written.push([number, number]);
  }
  return written;
}

const includes = (numbers: ReadonlyArray<SharedNumbers>, number: number): boolean =>
  numbers.some(([first, last]) => first <= number && number <= last);

function versionAdded(saying: Saying, says: Said<"version">): SharedStep {
  const { book, digest, entry, person } = saying;
  const { brings = [], file, shows } = says;
  if (!areInOrder(shows) || countOf(shows) > CONNECT_SHARED_MOST.shown) return refused("broken");
  const files = brings.reduce((sum, thing) => sum + thing.files.length, 0);
  if (files > CONNECT_SHARED_MOST.broughtFiles) return refused("broken");
  const nextThing = book.nextThing + brings.length;
  const things: Record<number, ConnectSharedThing> =
    brings.length === 0
      ? book.things
      : {
          ...book.things,
          ...Object.fromEntries(brings.map((thing, at) => [book.nextThing + at, thing])),
        };
  // It shows nothing that is not there, and brings nothing that it does not show.
  for (const number of sharedNumbersIn(shows)) {
    if (things[number] === undefined) return refused("broken");
  }
  if (brings.some((_thing, at) => !includes(shows, book.nextThing + at))) return refused("broken");
  const version: SharedVersion = {
    place: entry.place,
    entry: digest,
    at: entry.at,
    person,
    card: entry.card,
    key: book.key.number,
    file,
    shows,
  };
  const versions = versionsKept([...book.versions, version]);
  const gone = book.versions.filter((each) => !versions.includes(each));
  return taken(
    namesForgotten(
      { ...book, versions, things: thingsKept(things, versions, gone), nextThing },
      gone.map((each) => each.person),
    ),
  );
}

/** The newest, and the owner's last one: what was taken out of an artifact is put back from it. */
function versionsKept(versions: ReadonlyArray<SharedVersion>): ReadonlyArray<SharedVersion> {
  const isOwners = ({ person }: SharedVersion): boolean => person === SHARED_OWNER;
  const newest = versions.slice(-CONNECT_SHARED_MOST.versions);
  const owners = newest.some(isOwners) ? undefined : versions.findLast(isOwners);
  return owners === undefined ? newest : [owners, ...newest];
}

/** The things without those that only versions showed that are not kept any more. */
function thingsKept(
  things: Readonly<Record<number, ConnectSharedThing>>,
  kept: ReadonlyArray<SharedVersion>,
  gone: ReadonlyArray<SharedVersion>,
): Readonly<Record<number, ConnectSharedThing>> {
  const over = new Set(gone.flatMap(({ shows }) => [...sharedNumbersIn(shows)]));
  if (over.size === 0) return things;
  for (const { shows } of kept) for (const number of sharedNumbersIn(shows)) over.delete(number);
  if (over.size === 0) return things;
  return Object.fromEntries(Object.entries(things).filter(([number]) => !over.has(Number(number))));
}

// What an entry needs beside it.

/**
 * The cards that an entry has to come with a seal for, of the key that is the
 * present one after it: each that it lets in, or for a new key each that is in.
 */
export function sharedSealsFor(
  says: ConnectSharedSays,
  after: SharedBook,
  digestOf: (text: string) => string,
): ReadonlyArray<string> {
  switch (says.kind) {
    case "open":
    case "give":
    case "admit":
      return says.cards.map((card) => digestOf(sharedCardText(card)));
    case "key":
      return Object.keys(after.cards);
    default:
      return [];
  }
}

/** The files that an entry names and that have to be there before it. */
export const sharedFilesFor = (says: ConnectSharedSays): ReadonlyArray<ConnectSharedFile> =>
  says.kind === "version" ? [says.file, ...(says.brings ?? []).flatMap(({ files }) => files)] : [];

/** Every file that is kept, each once. */
export function sharedFilesKept(book: SharedBook): ReadonlyMap<string, ConnectSharedFile> {
  if (book.closed !== undefined) return new Map();
  return new Map(
    [
      ...book.versions.map(({ file }) => file),
      ...Object.values(book.things).flatMap(({ files }) => files),
    ].map((file) => [file.digest, file]),
  );
}

/** Whether somebody may write versions. */
export const sharedMayWrite = (book: SharedBook, person: number): boolean => {
  const may = book.people[person]?.isIn === true ? book.people[person].may : "view";
  return book.closed === undefined && may !== "view";
};

/** How full the book is for somebody, from 0 to 1: as a whole, or their own part of it. */
export function sharedBookUse(book: SharedBook, person: number): number {
  const whole = book.place / CONNECT_SHARED_MOST.entries;
  const own = (book.people[person]?.entries ?? 0) / CONNECT_SHARED_MOST.entriesOfOne;
  return Math.min(1, person === SHARED_OWNER ? whole : Math.max(whole, own));
}
