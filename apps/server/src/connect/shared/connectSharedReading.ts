// Reads the book of a share as the service hands it out, and believes none of
// it: each entry has to follow the rules and to be signed by the card that they
// name. docs/design/connect-shared-artifacts.md, "The book" and "When it ends",
// owns the rules.

import {
  CONNECT_SHARED_RULES,
  connectSharedRulesOf,
  type ConnectSharedEntry,
  type ConnectSharedSigned,
} from "@octant/contracts/connect-shared";
import {
  SHARED_OWNER,
  sharedKeysNeeded,
  sharedSignerOf,
  takeSharedEntry,
  type SharedBook,
} from "@octant/domain/connect-shared-book";
import {
  isSharedCard,
  isSharedEntryBy,
  readSharedEntry,
  sharedDigestOf,
  type SharedEntryRead,
} from "./connectSharedKeys";
import type { KeptShare, SharedEnd } from "./connectSharedStore";

export type SharedReading =
  | { readonly kind: "read"; readonly kept: KeptShare }
  /** It goes by rules that this Octant does not know yet. */
  | { readonly kind: "later" }
  /** It does not go on from what is kept here, as when the service was put back to an earlier time. */
  | { readonly kind: "other" }
  /** Something in it cannot be, and an honest service would not have it. */
  | { readonly kind: "wrong" };

const WRONG = { kind: "wrong" } as const;

/** What is kept of a share with more entries of its book. The whole of them counts or nothing. */
export function readSharedEntries({
  card,
  entries,
  kept: before,
  now,
  share,
}: {
  readonly share: string;
  readonly kept: KeptShare | undefined;
  readonly entries: ReadonlyArray<ConnectSharedSigned>;
  /** The name of the card that this computer goes by. */
  readonly card: string | undefined;
  readonly now: string;
}): SharedReading {
  let kept = before;
  for (const signed of entries) {
    if (kept === undefined && (connectSharedRulesOf(signed.text) ?? 0) > CONNECT_SHARED_RULES) {
      return { kind: "later" };
    }
    const read = readOne(signed);
    if (read?.entry.share !== share) return WRONG;
    const book = kept?.book;
    const isNext = book === undefined || read.entry.previous === book.last;
    if (!isNext) return { kind: "other" };
    const reading = { book, entry: read.entry, digestOf: sharedDigestOf };
    const signer = sharedSignerOf(reading);
    if (signer === undefined || !isSharedEntryBy(read, signer)) return WRONG;
    const step = takeSharedEntry({ ...reading, digest: read.digest });
    if (step.kind === "refused") return WRONG;
    kept = withEntry(kept, read.entry, step.book, { card, now });
  }
  if (kept === undefined) return WRONG;
  const needed = new Set([...sharedKeysNeeded(kept.book), kept.book.key.number]);
  const keys = Object.entries(kept.keys).filter(([number]) => needed.has(Number(number)));
  return { kind: "read", kept: { ...kept, keys: Object.fromEntries(keys) } };
}

/**
 * What is kept of a share that a card of its owner's closes in another book
 * than the one that is kept here. After the service was put back, the owner
 * closes the earlier book that it has.
 */
export function readSharedClose({
  kept,
  now,
  signed,
}: {
  readonly kept: KeptShare;
  readonly signed: ConnectSharedSigned;
  readonly now: string;
}): KeptShare | undefined {
  const { book } = kept;
  const read = readOne(signed);
  if (read === undefined || read.entry.share !== book.share || kept.end !== undefined) {
    return undefined;
  }
  const { card: by, says } = read.entry;
  const signer = book.cards[by];
  if (says.kind !== "close" || signer?.person !== SHARED_OWNER || !isSharedEntryBy(read, signer)) {
    return undefined;
  }
  const closed = says.next === undefined ? {} : { next: says.next };
  return { ...kept, book: { ...book, closed }, end: { how: "closed", at: now, by, before: book } };
}

/** Nothing when it is no entry, or lets in a card that no key could be sealed to. */
function readOne(signed: ConnectSharedSigned): SharedEntryRead | undefined {
  try {
    const read = readSharedEntry(signed);
    const { says } = read.entry;
    const isGood = !("cards" in says) || says.kind === "drop" || says.cards.every(isSharedCard);
    return isGood ? read : undefined;
  } catch {
    return undefined;
  }
}

function withEntry(
  kept: KeptShare | undefined,
  { card: by, says }: ConnectSharedEntry,
  book: SharedBook,
  own: { readonly card: string | undefined; readonly now: string },
): KeptShare {
  const { keys = {}, ...rest } = kept ?? {};
  const next: KeptShare = {
    ...rest,
    book,
    keys:
      says.kind === "open"
        ? { 1: says.key }
        : says.kind === "key"
          ? { ...keys, [says.number]: says.key }
          : keys,
    ...(says.kind === "key" ? { ring: says.ring } : {}),
  };
  if (own.card === undefined) return next;
  const was = kept?.book;
  if (was?.cards[own.card] === undefined) {
    if (book.cards[own.card] === undefined) return next;
    // This computer is in now, perhaps once more after it was taken out alone.
    const { answer: _answer, end: _end, ...fresh } = next;
    const isGiven = says.kind === "give" && says.answer !== undefined;
    return isGiven ? { ...fresh, answer: says.answer } : fresh;
  }
  const how = endOf(was, book, { by, card: own.card });
  return how === undefined ? next : { ...next, end: { how, at: own.now, by, before: was } };
}

/** How an entry ended it for this computer, if it did. */
function endOf(
  was: SharedBook,
  book: SharedBook,
  { by, card }: { readonly by: string; readonly card: string },
): SharedEnd["how"] | undefined {
  if (book.closed !== undefined) return "closed";
  if (book.cards[card] !== undefined) return undefined;
  const person = was.cards[card]?.person ?? -1;
  if (book.people[person]?.isIn === true) return "computer";
  return was.cards[by]?.person === person ? "left" : "ended";
}
