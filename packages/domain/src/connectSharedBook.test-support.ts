import type {
  ConnectSharedCard,
  ConnectSharedEntry,
  ConnectSharedSays,
} from "@octant/contracts/connect-shared";
import { digestOf } from "./connectSharedArtifact.test-support";
import {
  sharedKeysNeeded,
  sharedRingLetters,
  takeSharedEntry,
  type SharedBook,
  type SharedStep,
} from "./connectSharedBook";
import { SHARED_FIRST, sharedCardText } from "./connectSharedForms";

// Shares for the tests of their rules. A card is a name here, and nothing is
// signed: the book says which card has to have signed, and the host's own tests
// hold it to that with real keys.

export const SHARE = "5a".repeat(16) as ConnectSharedEntry["share"];
export const NAME = "n".repeat(379);

export const cardOf = (computer: string): ConnectSharedCard =>
  ({ signs: `${computer} signs`, receives: `${computer} receives` }) as ConnectSharedCard;
export const cardName = (computer: string): string => digestOf(sharedCardText(cardOf(computer)));

export const fileOf = (name: string, bytes = 4_096) => ({ digest: digestOf(name), bytes });
export const thingOf = (name: string, pieces = 1) => ({
  is: digestOf(`what ${name} is`),
  files: Array.from({ length: pieces }, (_, piece) => fileOf(`${name} ${String(piece)}`)),
});

/** What each kind of entry says, with little to fill in. */
export const says = {
  open: (...computers: ReadonlyArray<string>): ConnectSharedSays => ({
    kind: "open",
    rules: 1,
    cards: computers.map(cardOf),
    mark: digestOf("mark"),
    key: digestOf("key 1"),
    name: NAME,
  }),
  give: (
    person: number,
    may: "view" | "edit",
    ...computers: ReadonlyArray<string>
  ): ConnectSharedSays => ({
    kind: "give",
    person,
    may,
    cards: computers.map(cardOf),
    answer: digestOf("answer"),
    name: NAME,
  }),
  right: (person: number, may: "view" | "edit"): ConnectSharedSays => ({
    kind: "right",
    person,
    may,
  }),
  admit: (...computers: ReadonlyArray<string>): ConnectSharedSays => ({
    kind: "admit",
    cards: computers.map(cardOf),
  }),
  drop: (...computers: ReadonlyArray<string>): ConnectSharedSays => ({
    kind: "drop",
    cards: computers.map(cardName),
  }),
  end: (person: number): ConnectSharedSays => ({ kind: "end", person }),
  left: { kind: "left" } as ConnectSharedSays,
  /** The next key after what a book says. */
  key: (book: SharedBook | undefined): ConnectSharedSays => {
    const number = (book?.key.number ?? 0) + 1;
    const holds = book === undefined ? 1 : sharedKeysNeeded(book).length;
    return {
      kind: "key",
      number,
      key: digestOf(`key ${String(number)}`),
      ring: "r".repeat(sharedRingLetters(holds)),
    };
  },
  version: (
    text: string,
    more: Partial<Extract<ConnectSharedSays, { readonly kind: "version" }>> = {},
  ): ConnectSharedSays => ({ kind: "version", file: fileOf(text), shows: [], ...more }),
  close: { kind: "close" } as ConnectSharedSays,
};

/** The entry after a book's last, by a computer. */
export const entryAfter = (
  book: SharedBook | undefined,
  computer: string,
  what: ConnectSharedSays,
): ConnectSharedEntry => ({
  format: "octant.share-entry/1",
  share: SHARE,
  place: (book?.place ?? 0) + 1,
  previous: book?.last ?? SHARED_FIRST,
  at: "2026-12-29T12:00:00.000Z" as ConnectSharedEntry["at"],
  card: cardName(computer),
  says: what,
});

export const step = (
  book: SharedBook | undefined,
  computer: string,
  what: ConnectSharedSays,
): SharedStep => {
  const entry = entryAfter(book, computer, what);
  return takeSharedEntry({ book, entry, digest: digestOf(JSON.stringify(entry)), digestOf });
};

/** The book after one entry more, which has to be taken. */
export function after(
  book: SharedBook | undefined,
  computer: string,
  what: ConnectSharedSays,
): SharedBook {
  const next = step(book, computer, what);
  if (next.kind === "refused") throw new Error(`${what.kind} was refused: ${next.because}`);
  return next.book;
}

/** Writes several in a row. The first of each pair is the computer. */
export const written = (
  book: SharedBook | undefined,
  ...entries: ReadonlyArray<
    readonly [string, ConnectSharedSays | ((book: SharedBook) => ConnectSharedSays)]
  >
): SharedBook => {
  let now = book;
  for (const [computer, what] of entries) {
    if (typeof what !== "function") now = after(now, computer, what);
    else if (now !== undefined) now = after(now, computer, what(now));
  }
  if (now === undefined) throw new Error("Nothing was written.");
  return now;
};

/** Anna's, with two of her computers, Ben who can edit with two of his, and Cara who can view. */
export const openShare = (): SharedBook =>
  written(
    undefined,
    ["anna", says.open("anna", "anna-2")],
    ["anna", says.version("first")],
    ["anna", says.give(1, "edit", "ben")],
    ["ben", says.admit("ben-2")],
    ["anna-2", says.give(2, "view", "cara")],
  );
