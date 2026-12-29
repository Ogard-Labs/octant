// People who share with each other, as the service sees them: computers on
// signed lists, cards, and entries that are signed as they have to be, with
// random bytes wherever a computer locks something.

import { randomBytes } from "node:crypto";
import {
  CONNECT_SHARED_ENTRY_FORMAT,
  type ConnectSharedCard,
  type ConnectSharedId,
  type ConnectSharedRight,
  type ConnectSharedSays,
  type ConnectSharedSeal,
  type ConnectSharedSigned,
  type ConnectSharedStatement,
  encodeConnectSharedEntry,
} from "@octant/contracts/connect-shared";
import type { ConnectSharedAddRequest } from "@octant/contracts/connect-shared-store";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import {
  type SharedBook,
  sharedKeysNeeded,
  sharedRingLetters,
  sharedSealsFor,
  takeSharedEntry,
} from "@octant/domain/connect-shared-book";
import {
  SHARED_FILE_START,
  SHARED_FIRST,
  sharedEntryText,
  sharedStatementText,
} from "@octant/domain/connect-shared-forms";
import {
  connectCircleEntryText,
  nextConnectCircleEntry,
} from "@octant/domain/octant-connect-circle";
import {
  computerMember,
  registration,
  signText,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import { sha256Hex } from "./keys.ts";
import { TestSigner } from "./library.test-support.ts";
import { cardNameOf } from "./sharedAdding.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const letters = (bytes: number) => randomBytes(bytes).toString("base64url");
export const randomName = () => randomBytes(16).toString("hex");
const iso = (at: number) => decodeUtcTimestamp(new Date(at).toISOString());

/** A name, an offer or an answer as it is locked: a nonce, what it is filled up to, and a tag. */
export const lockedName = () => letters(12 + 256 + 16);
export const lockedNote = () => letters(12 + 2_048 + 16);

/** The two keys that a computer goes by in shares. */
export class TestCard {
  readonly card: ConnectSharedCard;
  readonly name: string;
  readonly #writes = new TestSigner();

  constructor() {
    this.card = { signs: this.#writes.publicKey, receives: testKey().spki } as ConnectSharedCard;
    this.name = cardNameOf(this.card);
  }

  /** That it is of the computer that this entry of a signed list let in. */
  statement(
    entry: string,
    identity: TestKey,
    number = 1,
    knows: ReadonlyArray<string> = [],
  ): ConnectSharedStatement {
    const text = sharedStatementText({ entry, knows, number }, this.name);
    const signature = signText(identity, text) as ConnectSharedStatement["signature"];
    return { entry, number, card: this.card, knows, signature };
  }

  signed(text: string): ConnectSharedSigned {
    return { text, signature: this.#writes.sign(sharedEntryText(sha256Hex(text))) };
  }
}

/** A locked file of any size that one may have. */
export const sharedFile = (size = 4_096): Uint8Array =>
  Buffer.concat([Buffer.from(SHARED_FILE_START), randomBytes(size - SHARED_FILE_START.length)]);
export const namedFile = (bytes: Uint8Array) => ({
  digest: sha256Hex(bytes),
  bytes: bytes.byteLength,
});

type Version = Extract<ConnectSharedSays, { readonly kind: "version" }>;

export const says = {
  open: (
    cards: ReadonlyArray<TestCard>,
    after?: Extract<ConnectSharedSays, { readonly kind: "open" }>["after"],
  ): ConnectSharedSays => ({
    kind: "open",
    rules: 1,
    cards: cards.map(({ card }) => card),
    mark: sha256Hex(randomName()),
    key: sha256Hex(randomName()),
    name: lockedName(),
    ...(after === undefined ? {} : { after }),
  }),
  give: (
    person: number,
    may: ConnectSharedRight,
    cards: ReadonlyArray<TestCard>,
    answer?: string,
  ): ConnectSharedSays => ({
    kind: "give",
    person,
    may,
    cards: cards.map(({ card }) => card),
    ...(answer === undefined ? {} : { answer: sha256Hex(answer) }),
    name: lockedName(),
  }),
  right: (person: number, may: ConnectSharedRight): ConnectSharedSays => ({
    kind: "right",
    person,
    may,
  }),
  admit: (...cards: ReadonlyArray<TestCard>): ConnectSharedSays => ({
    kind: "admit",
    cards: cards.map(({ card }) => card),
  }),
  drop: (...cards: ReadonlyArray<TestCard>): ConnectSharedSays => ({
    kind: "drop",
    cards: cards.map(({ name }) => name),
  }),
  end: (person: number): ConnectSharedSays => ({ kind: "end", person }),
  left: { kind: "left" } as ConnectSharedSays,
  /** The next key after what a book says. */
  key: (book: SharedBook): ConnectSharedSays => ({
    kind: "key",
    number: book.key.number + 1,
    key: sha256Hex(randomName()),
    ring: "r".repeat(sharedRingLetters(sharedKeysNeeded(book).length)),
  }),
  version: (text: Uint8Array, more: Partial<Version> = {}): ConnectSharedSays => ({
    kind: "version",
    file: namedFile(text),
    shows: [],
    ...more,
  }),
  close: { kind: "close" } as ConnectSharedSays,
};
export type Saying = ConnectSharedSays | ((book: SharedBook) => ConnectSharedSays);

/** One share as those who write in it know it. */
export class TestShare {
  readonly share = randomName() as ConnectSharedId;
  /** What was taken. */
  book: SharedBook | undefined;

  /** The place that an entry stands at, and what the book says after it. */
  get last() {
    return { share: this.share, place: this.book?.place ?? 0, entry: this.book?.last ?? "" };
  }

  /**
   * What a computer sends to say these, one after the other, with a seal for
   * each card that gets the present key by it. Where the rules say no, it is
   * sent as it is, for the service to say the same.
   */
  run(by: TestCard, at: number, ...sayings: ReadonlyArray<Saying>) {
    let { book } = this;
    let isTaken = true;
    const entries: ConnectSharedSigned[] = [];
    const seals: ConnectSharedSeal[] = [];
    for (const saying of sayings) {
      let what: ConnectSharedSays;
      if (typeof saying !== "function") what = saying;
      else if (book === undefined) throw new Error("There is no book yet.");
      else what = saying(book);
      const entry = {
        format: CONNECT_SHARED_ENTRY_FORMAT,
        share: this.share,
        place: (book?.place ?? 0) + 1,
        previous: book?.last ?? SHARED_FIRST,
        at: iso(at),
        card: by.name,
        says: what,
      };
      const text = encodeConnectSharedEntry(entry);
      entries.push(by.signed(text));
      const step = takeSharedEntry({ book, entry, digest: sha256Hex(text), digestOf: sha256Hex });
      if (step.kind === "refused") {
        isTaken = false;
        break;
      }
      book = step.book;
      for (const card of sharedSealsFor(what, book, sha256Hex)) {
        seals.push(sealFor(card, book.key.number));
      }
    }
    const request: ConnectSharedAddRequest = { share: this.share, entries, seals };
    return { request, book, isTaken };
  }
}

export const sealFor = (card: string, key: number): ConnectSharedSeal => ({
  key,
  card,
  sealedBy: testKey().spki as ConnectSharedSeal["sealedBy"],
  sealed: letters(60),
});

/** A computer that is signed in, with the card that it has when it is let in. */
export interface TestComputer {
  readonly identity: TestKey;
  readonly member: ReturnType<typeof computerMember>;
  readonly entryId: string;
  readonly card: TestCard;
}

interface TestService {
  readonly store: () => ConnectStore;
  /** Every list has a time of its own, so the clock goes on with each change. */
  readonly clock: { now: number };
}

let hosts = 0;

/** Somebody with a signed list of their own computers. */
export class TestPerson {
  readonly email: string;
  readonly #on: TestService;
  readonly #entries: ConnectCircleEntry[] = [];
  readonly #digests: string[] = [];

  constructor(on: TestService, email: string) {
    this.#on = on;
    this.email = email;
    on.store().addAddress(email);
  }

  get accountId(): string {
    return this.#on.store().accountId(this.email) ?? "";
  }

  /** Signs one in, which is on no list yet. */
  signIn(card = new TestCard()): TestComputer {
    hosts += 1;
    const hostId = `11111111-1111-4111-8111-${String(hosts).padStart(12, "0")}`;
    const identity = testKey();
    return this.signInAgain({ identity, member: computerMember(identity, hostId), card });
  }

  /** The same computer with a new sign-in, as after a restore. */
  signInAgain({ card, identity, member }: Omit<TestComputer, "entryId">): TestComputer {
    const store = this.#on.store();
    const made = registration(testKey(), "desktop", "Studio", "macos");
    const signedIn = store.signIn({ email: this.email, registration: made, by: "email" });
    if (signedIn === undefined) throw new Error("Not signed in.");
    const { hostId } = member;
    store.proveComputer(signedIn, { hostId, identityFingerprint: identity.fingerprint });
    return { identity, member, entryId: signedIn.entryId, card };
  }

  /** The first one starts the list, and any other is let in by one that is on it. */
  letIn(computer: TestComputer, by = computer): void {
    this.#change(by, {
      kind: this.#entries.length === 0 ? "start" : "accept",
      member: computer.member,
    });
  }

  takeOff(computer: TestComputer, by: TestComputer): void {
    this.#change(by, { kind: "remove", member: computer.identity.fingerprint });
  }

  #change(
    { identity }: TestComputer,
    change: Parameters<typeof nextConnectCircleEntry>[0]["change"],
  ): void {
    const { clock, store } = this.#on;
    clock.now += 1;
    const circle = { digests: this.#digests };
    const next = nextConnectCircleEntry({
      circle,
      by: identity.fingerprint,
      change,
      at: iso(clock.now),
    });
    const text = connectCircleEntryText(next);
    this.#entries.push({ ...next, signature: signText(identity, text) } as ConnectCircleEntry);
    this.#digests.push(sha256Hex(text));
    const { accountId } = this;
    const list = { entries: this.#entries, id: this.#digests[0] ?? "" };
    const written = store().writeCircle(accountId, store().circle(accountId), list);
    if (written !== "written") throw new Error(written);
  }

  /** The entry that let a computer in the last time. */
  entryOf({ identity }: TestComputer): string {
    const at = this.#entries.findLastIndex(
      (entry) => entry.kind !== "remove" && entry.member.publicKey === identity.spki,
    );
    return this.#digests[at] ?? "";
  }

  /** The sign-in that a computer asks with. */
  asking({ entryId }: TestComputer): StoredEntry {
    const entry = this.#on.store().entry(entryId);
    if (entry === undefined) throw new Error("Signed out.");
    return entry;
  }
}
