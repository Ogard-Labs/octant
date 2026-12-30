import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ConnectSharedRight,
  decodeConnectSharedEntry,
} from "@octant/contracts/connect-shared";
import {
  CONNECT_INVITATION_MOST,
  type ConnectSharedAddRequest,
  decodeConnectShares,
  decodeConnectSharedBookPart,
  decodeConnectSharedPeople,
} from "@octant/contracts/connect-shared-store";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  type SharedBook,
  sharedFilesKept,
  sharedSignerOf,
  takeSharedEntry,
} from "@octant/domain/connect-shared-book";
import { sharedEntryText } from "@octant/domain/connect-shared-forms";
import { missingFiles, runAdmin } from "./adminCli.ts";
import { MB } from "./allowances.ts";
import { copyOf } from "./copy.ts";
import { KeptRoom } from "./keptRoom.ts";
import { sha256Hex } from "./keys.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";
import { Shares } from "./shared.ts";
import {
  lockedNote,
  namedFile,
  randomName,
  type Saying,
  says,
  sealFor,
  sharedFile,
  TestCard,
  type TestComputer,
  TestPerson,
  TestShare,
} from "./shared.test-support.ts";
import { ConnectStore } from "./store.ts";

setDefaultTimeout(30_000);

const START = Date.parse("2026-12-29T08:00:00.000Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const clock = { now: START };
let folder = "";
let store: ConnectStore | undefined;
let told: string[] = [];

afterEach(() => {
  store?.close();
  store = undefined;
  rmSync(folder, { recursive: true, force: true });
  folder = "";
  clock.now = START;
  told = [];
});

const theStore = (): ConnectStore => {
  if (store === undefined) throw new Error("Not opened.");
  return store;
};
const on = { store: theStore, clock };

function open({ at = "data", takes = true } = {}): Shares {
  if (folder === "") folder = mkdtempSync(join(tmpdir(), "octant-shares-"));
  store?.close();
  store = new ConnectStore(join(folder, at), () => clock.now);
  if (takes) store.shares.setTakes(true);
  const room = new KeptRoom(store);
  const changed = (accountId: string) => void told.push(accountId);
  return new Shares({ store, room, clock: () => clock.now, changed });
}

type Said = {
  readonly status: string;
  readonly kind?: string;
  readonly why?: string;
};
/** What came of it in one word. */
const word = ({ kind, status, why }: Said): string => why ?? kind ?? status;

/** Somebody with computers that are in on their list, each with the card that it stated. */
class Somebody {
  readonly person: TestPerson;
  computers: TestComputer[] = [];
  #shares: Shares;

  constructor(shares: Shares, name: string, many = 1) {
    this.#shares = shares;
    this.person = new TestPerson(on, `${name}@example.com`);
    for (let each = 0; each < many; each += 1) this.another();
  }

  get accountId(): string {
    return this.person.accountId;
  }
  get first(): TestComputer {
    return this.at(0);
  }
  at(which: number): TestComputer {
    const computer = this.computers[which];
    if (computer === undefined) throw new Error("No such computer.");
    return computer;
  }

  another(): TestComputer {
    const computer = this.person.signIn();
    this.person.letIn(computer, this.computers[0]);
    this.computers.push(computer);
    expect(this.states(computer)).toBe("done");
    return computer;
  }

  /** As after a restore, or a long time without. The list that they are on stands. */
  signsInAgain(shares: Shares): void {
    this.#shares = shares;
    this.computers = this.computers.map((computer) => this.person.signInAgain(computer));
  }

  states(computer: TestComputer, number = 1, card = computer.card): string {
    const statement = card.statement(this.person.entryOf(computer), computer.identity, number);
    return word(this.#shares.setCard(this.person.asking(computer), statement));
  }

  state(computer = this.first) {
    const state = this.#shares.state(this.person.asking(computer));
    return decodeConnectShares(JSON.parse(JSON.stringify(state)));
  }

  /** What one of their computers hears about a share, if it hears of it at all. */
  hears(share: TestShare, computer = this.first) {
    return this.state(computer).shares.find((head) => head.share === share.share);
  }

  read(share: TestShare, computer = this.first, after = 0) {
    const part = this.#shares.read(this.person.asking(computer), share.share, after);
    return decodeConnectSharedBookPart(JSON.parse(JSON.stringify(part)));
  }

  /** How many entries it gets, or why none. */
  reads(share: TestShare, computer = this.first): number | string {
    const part = this.read(share, computer);
    return part.status === "ok" ? part.entries.length : word(part);
  }

  async sends(share: TestShare, bytes: Uint8Array, computer = this.first): Promise<string> {
    const { digest } = namedFile(bytes);
    return word(
      await this.#shares.addFile(this.person.asking(computer), share.share, digest, bytes),
    );
  }

  async gets(share: TestShare, bytes: Uint8Array, computer = this.first): Promise<string> {
    const { digest } = namedFile(bytes);
    const found = await this.#shares.file(this.person.asking(computer), share.share, digest);
    if (found.status === "refused") return found.kind;
    const pieces: Uint8Array[] = [];
    for await (const piece of found.pieces()) pieces.push(piece);
    return sha256Hex(Buffer.concat(pieces)) === digest ? "the same" : "something else";
  }

  async adds(request: ConnectSharedAddRequest, computer = this.first): Promise<string> {
    return word(await this.#shares.add(this.person.asking(computer), request));
  }

  /** Writes in a book, as far as the service takes it. */
  async says(share: TestShare, ...sayings: ReadonlyArray<Saying>): Promise<string> {
    return this.saysOn(this.first, share, ...sayings);
  }
  async saysOn(
    computer: TestComputer,
    share: TestShare,
    ...sayings: ReadonlyArray<Saying>
  ): Promise<string> {
    const { book, request } = share.run(computer.card, clock.now, ...sayings);
    const said = await this.adds(request, computer);
    if (said === "done") share.book = book;
    return said;
  }

  /** Sends a version's file and then the entry that names it. */
  async writes(share: TestShare, text = sharedFile(), computer = this.first): Promise<string> {
    const sent = await this.sends(share, text, computer);
    return sent === "done" ? this.saysOn(computer, share, says.version(text)) : sent;
  }

  async begins(options?: { readonly after?: TestShare }): Promise<TestShare> {
    const share = new TestShare();
    const cards = this.computers.map(({ card }) => card);
    const prev = options?.after;
    const after =
      prev === undefined
        ? undefined
        : { share: prev.share, place: prev.last.place as never, entry: prev.last.entry };
    expect(await this.says(share, says.open(cards, after))).toBe("done");
    return share;
  }

  invites(share: TestShare, name = randomName(), more: { readonly forMs?: number } = {}): string {
    const { forMs = CONNECT_INVITATION_MOST.ms } = more;
    return word(
      this.#shares.invite(this.person.asking(this.first), {
        invitation: name as never,
        share: share.share,
        until: decodeUtcTimestamp(new Date(clock.now + forMs).toISOString()),
        offer: lockedNote(),
        seals: this.computers.slice(1).map(({ card }) => {
          const { sealed, sealedBy } = sealFor(card.name, 1);
          return { card: card.name, sealed, sealedBy };
        }),
      }),
    );
  }

  answers(name: string, answer = lockedNote()): string {
    const request = { invitation: name as never, answer };
    return word(this.#shares.answer(this.person.asking(this.first), request));
  }

  /** The number that the next person in a share gets. */
  next = (share: TestShare): number => share.book?.people.length ?? 1;

  /** Shares with somebody by an invitation that they answer. */
  async lets(guest: Somebody, share: TestShare, may: ConnectSharedRight = "edit"): Promise<number> {
    const [name, answer, person] = [randomName(), lockedNote(), this.next(share)];
    expect(this.invites(share, name)).toBe("done");
    expect(guest.answers(name, answer)).toBe("done");
    const cards = guest.computers.map(({ card }) => card);
    expect(await this.says(share, says.give(person, may, cards, answer))).toBe("done");
    return person;
  }
}

/** Anna shares, with two computers. Ben may edit, and Cara may view. */
async function three(shares: Shares) {
  const [anna, ben, cara] = [
    new Somebody(shares, "anna", 2),
    new Somebody(shares, "ben", 2),
    new Somebody(shares, "cara"),
  ];
  const share = await anna.begins();
  const text = sharedFile();
  expect(await anna.writes(share, text)).toBe("done");
  expect(await anna.lets(ben, share)).toBe(1);
  expect(await anna.lets(cara, share, "view")).toBe(2);
  return { anna, ben, cara, share, text };
}
const filesOf = (share: TestShare) => {
  const at = join(folder, "data", "shares", share.share);
  return existsSync(at) ? readdirSync(at).length : 0;
};

describe("a card", () => {
  test("is stated by the computer that it is of, and by a higher number again", () => {
    const shares = open();
    const anna = new Somebody(shares, "anna", 2);
    const [one, two] = [anna.at(0), anna.at(1)];
    expect(anna.state().cards.map(({ card }) => card)).toEqual([one.card.card, two.card.card]);
    expect(new Set(told)).toEqual(new Set([anna.accountId]));
    // The same once more is one whose answer got lost.
    expect(anna.states(one)).toBe("done");
    expect(anna.states(one, 1, new TestCard())).toBe("not-next");
    const newer = new TestCard();
    expect(anna.states(one, 2, newer)).toBe("done");
    expect(anna.states(one, 1)).toBe("not-next");
    expect(anna.state().cards.map(({ card }) => card)).toEqual([newer.card, two.card.card]);
  });

  test("is stated once more, by a higher number, with whom its computer knows by then", () => {
    const shares = open();
    const anna = new Somebody(shares, "anna", 2);
    const [one, entry] = [anna.first, anna.person.entryOf(anna.first)];
    const knows = [anna.person.entryOf(anna.at(1))];
    const more = (number: number) => one.card.statement(entry, one.identity, number, knows);
    const state = (statement: ReturnType<typeof more>) =>
      word(shares.setCard(anna.person.asking(one), statement));
    expect(state(more(1))).toBe("not-next");
    expect(state({ ...one.card.statement(entry, one.identity, 2), knows })).toBe("bad-proof");
    expect(state(more(2))).toBe("done");
    expect(state(more(2))).toBe("done");
    expect(anna.state().cards).toMatchObject([
      { number: 2, card: one.card.card, knows },
      { number: 1, card: anna.at(1).card.card, knows: [] },
    ]);
  });

  test("is not taken from another computer, with another signature or of somebody else", () => {
    const shares = open();
    const [anna, ben] = [new Somebody(shares, "anna", 2), new Somebody(shares, "ben")];
    const [one, two] = [anna.at(0), anna.at(1)];
    const state = (computer: TestComputer, statement: ReturnType<TestCard["statement"]>) =>
      word(shares.setCard(anna.person.asking(computer), statement));
    const entry = anna.person.entryOf(one);
    expect(state(two, new TestCard().statement(entry, one.identity, 2))).toBe("not-allowed");
    expect(state(one, new TestCard().statement(entry, two.identity, 2))).toBe("bad-proof");
    // Its keys stand in books, so anybody who is in one could say that they are theirs.
    expect(ben.states(ben.first, 2, one.card)).toBe("no-card");
    expect(anna.states(two, 2, one.card)).toBe("no-card");
    const statement = new TestCard().statement(entry, one.identity, 2);
    const signs = `${statement.card.signs.slice(0, 10)}AAAA${statement.card.signs.slice(14)}`;
    const zeros = Buffer.alloc(44).toString("base64");
    expect(state(one, { ...statement, card: { ...statement.card, signs } })).toBe("broken");
    expect(state(one, { ...statement, card: { ...statement.card, signs: zeros } })).toBe("broken");
    expect(anna.state().cards).toHaveLength(2);
  });

  test("is of nobody who is not in on the list, and goes long after its computer did", async () => {
    const shares = open();
    const anna = new Somebody(shares, "anna", 2);
    const two = anna.at(1);
    const waits = anna.person.signIn();
    const refused = { status: "refused", kind: "not-allowed" };
    expect(shares.state(anna.person.asking(waits))).toEqual(refused as never);
    expect(shares.mayAsk(anna.person.asking(waits), "all")).toBeUndefined();
    const kept = () => theStore().shares.statements(anna.accountId);
    anna.person.takeOff(two, anna.first);
    await shares.lookOver();
    clock.now += 89 * DAY;
    await shares.lookOver();
    expect(kept()).toHaveLength(2);
    clock.now += DAY;
    await shares.lookOver();
    expect(kept().map(({ card }) => card)).toEqual([anna.first.card.name]);
  });
});

describe("a book", () => {
  test("is read by who is in, with the keys that were sealed to them", async () => {
    const shares = open();
    const { anna, ben, cara, share, text } = await three(shares);
    const dora = new Somebody(shares, "dora");
    for (const [who, computer] of [
      [anna, anna.first],
      [anna, anna.at(1)],
      [ben, ben.first],
      [ben, ben.at(1)],
      [cara, cara.first],
    ] as const) {
      const part = who.read(share, computer);
      if (part.status !== "ok") throw new Error(part.status);
      expect(part.entries).toHaveLength(4);
      expect([part.place, part.last]).toEqual([4, share.book?.last ?? ""]);
      expect(part.seals.map(({ by, seal }) => [by, seal.card])).toEqual([
        [anna.first.card.name, computer.card.name],
      ]);
      expect(await who.gets(share, text, computer)).toBe("the same");
      expect(who.hears(share, computer)).toMatchObject({ place: 4, last: share.book?.last });
    }
    expect(anna.hears(share)?.person).toBe(0);
    expect(cara.hears(share)?.person).toBe(2);
    expect(dora.reads(share)).toBe("not-found");
    expect(await dora.gets(share, text)).toBe("not-found");
    expect(dora.hears(share)).toBeUndefined();
    expect(await dora.writes(share)).toBe("not-found");
    // The owner knows everybody's address, and the others know the owner's.
    const people = (who: Somebody) =>
      decodeConnectSharedPeople(shares.people(who.person.asking(who.first), share.share));
    expect(people(anna)).toEqual({
      status: "ok",
      people: [
        { person: 1, address: "ben@example.com" as never },
        { person: 2, address: "cara@example.com" as never },
      ],
    });
    expect(people(ben)).toEqual({
      status: "ok",
      people: [{ person: 0, address: "anna@example.com" as never }],
    });
    expect(word(people(dora))).toBe("not-found");
  });

  test("tells whoever is in it that there is something new", async () => {
    const { anna, ben, cara, share } = await three(open());
    told = [];
    expect(await ben.writes(share)).toBe("done");
    expect([...told].sort()).toEqual([anna, ben, cara].map(({ accountId }) => accountId).sort());
    told = [];
    // Also whoever is not in it any more by what was written.
    expect(await anna.says(share, says.end(2))).toBe("done");
    expect(told).toContain(cara.accountId);
  });

  test("takes nothing that its rules refuse, whoever sends it", async () => {
    const { anna, ben, cara, share, text } = await three(open());
    const words: [string, string][] = [
      ["a guest who lets in", await ben.says(share, says.give(3, "edit", [new TestCard()]))],
      ["a guest who ends", await ben.says(share, says.end(2))],
      ["a guest who changes a right", await ben.says(share, says.right(2, "edit"))],
      ["a guest who closes", await ben.says(share, says.close)],
      ["an owner who leaves", await anna.says(share, says.left)],
      ["a viewer who writes", await cara.says(share, says.version(text))],
      ["a viewer who begins a key", await cara.says(share, says.key)],
      ["a person who is not there", await anna.says(share, says.end(7))],
      ["the same right again", await anna.says(share, says.right(1, "edit"))],
      ["a second beginning", await anna.says(share, says.open([new TestCard()]))],
    ];
    expect(words.map(([, said]) => said)).toEqual([
      ...Array.from({ length: 7 }, () => "not-allowed"),
      "broken",
      "broken",
      "broken",
    ]);
    expect(anna.reads(share)).toBe(4);
    expect(await cara.sends(share, sharedFile())).toBe("not-allowed");
  });

  test("takes only what its writer signed, just now and for this share", async () => {
    const { anna, ben, share } = await three(open());
    const make = (at = clock.now) => share.run(anna.first.card, at, says.end(2)).request;
    const { entries, ...rest } = make();
    const [entry] = entries;
    if (entry === undefined) throw new Error("No entry.");
    const say = (text: string) => ({ ...rest, entries: [anna.first.card.signed(text)] });
    expect(await ben.adds(make())).toBe("not-allowed");
    expect(await anna.adds(make(), anna.at(1))).toBe("not-allowed");
    expect(await anna.adds(make(clock.now - 2 * MINUTE))).toBe("clock-differs");
    expect(await anna.adds(make(clock.now + 2 * MINUTE))).toBe("clock-differs");
    const { signature } = anna.first.card.signed("something else");
    expect(await anna.adds({ ...rest, entries: [{ ...entry, signature }] })).toBe("bad-proof");
    // One text says one thing in one way.
    expect(await anna.adds(say(`${entry.text} `))).toBe("broken");
    expect(await anna.adds(say(JSON.stringify(JSON.parse(entry.text))))).toBe("broken");
    expect(await anna.adds(say("{}"))).toBe("broken");
    const other = await anna.begins();
    expect(await anna.adds({ ...make(), share: other.share })).toBe("broken");
    expect(await anna.adds(make())).toBe("done");
    // The same again names a place that is taken.
    expect(await anna.adds(make())).toBe("not-next");
  });

  test("takes all of a run or nothing of it", async () => {
    const { anna, ben, share } = await three(open());
    const before = share.book;
    const space = anna.state().space.bytes;
    const late = sharedFile();
    // The last of them names a file that nobody sent.
    const run = [says.end(2), says.key, says.right(1, "view"), says.version(late)];
    expect(await anna.says(share, ...run)).toBe("no-file");
    expect(anna.reads(share)).toBe(4);
    expect(anna.state().space.bytes).toBe(space);
    expect(theStore().shares.book(share.share)).toEqual(before as never);
    expect(ben.read(share)).toMatchObject({ seals: [{ seal: { key: 1 } }] });
    expect(await anna.sends(share, late)).toBe("done");
    expect(await anna.says(share, ...run)).toBe("done");
    expect(theStore().shares.book(share.share)).toEqual(share.book as never);
    expect(ben.read(share)).toMatchObject({ place: 8, seals: [{ seal: { key: 2 } }] });
  });

  test("lets one of two in who write at the same moment", async () => {
    const { anna, ben, share } = await three(open());
    const [mine, his] = [sharedFile(), sharedFile()];
    await anna.sends(share, mine);
    await ben.sends(share, his);
    const runs = [
      share.run(anna.first.card, clock.now, says.version(mine)).request,
      share.run(ben.first.card, clock.now, says.version(his)).request,
    ] as const;
    const said = await Promise.all([anna.adds(runs[0]), ben.adds(runs[1])]);
    expect([...said].sort()).toEqual(["done", "not-next"]);
    expect(anna.reads(share)).toBe(5);
  });

  test("needs a seal for each card that gets a key, and takes no others", async () => {
    const shares = open();
    const anna = new Somebody(shares, "anna", 2);
    const share = new TestShare();
    const { request } = share.run(
      anna.first.card,
      clock.now,
      says.open(anna.computers.map(({ card }) => card)),
    );
    const [one, two] = request.seals;
    if (one === undefined || two === undefined) throw new Error("No seals.");
    const other = sealFor(new TestCard().name, 1);
    expect(await anna.adds({ ...request, seals: [one] })).toBe("no-seal");
    expect(await anna.adds({ ...request, seals: [one, { ...two, key: 2 }] })).toBe("no-seal");
    expect(await anna.adds({ ...request, seals: [one, two, other] })).toBe("broken");
    expect(await anna.adds({ ...request, seals: [one, two, two] })).toBe("broken");
    expect(theStore().shares.share(share.share)).toBeUndefined();
    expect(await anna.adds(request)).toBe("done");
  });

  test("comes in parts when it is long", async () => {
    const { anna, share } = await three(open());
    // Many changes of a right, each of a length that no part counts, and then long ones.
    for (let round = 0; round < 40; round += 1) {
      const may = round % 2 === 0 ? "view" : "edit";
      expect(await anna.says(share, says.right(1, may))).toBe("done");
    }
    for (let round = 0; round < 6; round += 1) {
      const more = Array.from({ length: 500 }, (_, at) => says.right(2, at % 2 ? "view" : "edit"));
      expect(await anna.says(share, ...more)).toBe("done");
    }
    let after = 0;
    let parts = 0;
    for (;;) {
      const part = anna.read(share, anna.first, after);
      if (part.status !== "ok") throw new Error(part.status);
      const places = part.entries.map(({ text }) => JSON.parse(text).place as number);
      expect(places[0]).toBe(after + 1);
      after = places.at(-1) ?? 0;
      parts += 1;
      expect(part.place).toBe(3_044);
      if (after === part.place) break;
    }
    expect(parts).toBeGreaterThan(1);
  });
});

describe("somebody's own computers", () => {
  test("wait for one that is in, which lets them in", async () => {
    const shares = open();
    const { anna, ben, share, text } = await three(shares);
    const third = ben.another();
    expect(ben.hears(share, third)).toEqual({
      share: share.share,
      person: 1,
      place: 0,
      last: "0".repeat(64),
      waitsFor: ben.computers.slice(0, 2).map(({ card }) => card.name),
    });
    expect(ben.reads(share, third)).toBe("not-allowed");
    expect(await ben.gets(share, text, third)).toBe("not-allowed");
    // Only cards of the same person, that are in on the list.
    const stranger = new Somebody(shares, "dora");
    expect(await ben.says(share, says.admit(stranger.first.card))).toBe("no-card");
    expect(await ben.says(share, says.admit(new TestCard()))).toBe("no-card");
    expect(await ben.says(share, says.admit(third.card))).toBe("done");
    expect(ben.hears(share, third)).toMatchObject({ place: 5 });
    expect(ben.reads(share, third)).toBe(5);
    expect(await ben.gets(share, text, third)).toBe("the same");
    // One that is off its person's list lets nobody in, and hears nothing.
    ben.person.takeOff(third, ben.first);
    expect(ben.reads(share, third)).toBe("not-allowed");
    expect(await ben.gets(share, text, third)).toBe("not-allowed");
    const card = third.card.name;
    expect(theStore().shares.card(share.share, card, ben.accountId)?.outPlace).toBeUndefined();
    expect(await ben.says(share, says.drop(third.card))).toBe("done");
    expect(await anna.says(share, says.key)).toBe("done");
    expect(theStore().shares.sealsFor(share.share, card)).toEqual([]);
  });

  test("of one person come in ten times a day at most", async () => {
    const shares = open();
    const { ben, share } = await three(shares);
    const more = Array.from({ length: 12 }, () => ben.another());
    const cards = more.map(({ card }) => card);
    // What was not taken counts for nothing.
    expect(await ben.says(share, says.admit(...cards.slice(0, 9)), says.end(2))).toBe(
      "not-allowed",
    );
    expect(await ben.says(share, says.admit(...cards.slice(0, 9)))).toBe("done");
    expect(await ben.says(share, says.admit(...cards.slice(9, 11)))).toBe("too-many");
    expect(await ben.says(share, says.admit(...cards.slice(9, 10)))).toBe("done");
    expect(await ben.says(share, says.admit(...cards.slice(10, 11)))).toBe("too-many");
    clock.now += DAY;
    expect(await ben.says(share, says.admit(...cards.slice(10, 11)))).toBe("done");
  });
});

describe("a seal", () => {
  test("that does not open is said so, and sealed once more by whoever has the key", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const asks = (who: Somebody, key = 1) =>
      word(shares.askSeal(who.person.asking(who.first), share.share, key));
    const seals = (who: Somebody, seal: ReturnType<typeof sealFor>) =>
      word(shares.seal(who.person.asking(who.first), share.share, seal));
    const card = cara.first.card.name;
    // Nobody asked for one, so it changes nothing.
    expect(seals(ben, sealFor(card, 1))).toBe("done");
    expect(cara.read(share)).toMatchObject({ seals: [{ by: anna.first.card.name }] });
    expect(asks(cara, 2)).toBe("not-next");
    told = [];
    expect(asks(cara)).toBe("done");
    expect(new Set(told)).toEqual(new Set([anna, ben, cara].map((who) => who.accountId)));
    // The owner's first computer sealed it already, and the others did not.
    expect(anna.hears(share)?.asks).toBeUndefined();
    expect(anna.hears(share, anna.at(1))?.asks).toEqual([card]);
    expect(ben.hears(share)?.asks).toEqual([card]);
    expect(seals(ben, sealFor(card, 2))).toBe("not-next");
  });

  test("is one from each card, and a new key begins without any that was asked for", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const card = cara.first.card.name;
    const ask = () => word(shares.askSeal(cara.person.asking(cara.first), share.share, 1));
    const by = () => {
      const part = cara.read(share);
      return part.status === "ok" ? part.seals.map((seal) => seal.by) : [];
    };
    expect(ask()).toBe("done");
    expect(ben.hears(share)?.asks).toEqual([card]);
    const seal = sealFor(card, 1);
    expect(word(shares.seal(ben.person.asking(ben.first), share.share, seal))).toBe("done");
    expect(by()).toEqual([anna.first.card.name, ben.first.card.name]);
    expect(ben.hears(share)?.asks).toBeUndefined();
    // It opens as little as the first one. Anna's other computer is the next.
    expect(ask()).toBe("done");
    expect(ben.hears(share)?.asks).toBeUndefined();
    expect(anna.hears(share, anna.at(1))?.asks).toEqual([card]);
    expect(await ben.says(share, says.key)).toBe("done");
    expect(by()).toEqual([ben.first.card.name]);
    expect(anna.hears(share, anna.at(1))?.asks).toBeUndefined();
  });

  test("can be asked for fifty times a day at most", async () => {
    const shares = open();
    const { ben, cara, share } = await three(shares);
    const seal = sealFor(cara.first.card.name, 1);
    const said: string[] = [];
    for (let round = 0; round < 51; round += 1) {
      said.push(word(shares.askSeal(cara.person.asking(cara.first), share.share, 1)));
      shares.seal(ben.person.asking(ben.first), share.share, seal);
    }
    expect(said.slice(0, 50).every((each) => each === "done")).toBe(true);
    expect(said[50]).toBe("too-many");
  });
});

describe("a file", () => {
  test("is taken from whoever may write, once and whole", async () => {
    const shares = open();
    const { anna, ben, share } = await three(shares);
    const text = sharedFile();
    const { digest } = namedFile(text);
    const sends = async (bytes: Uint8Array, as = digest) =>
      word(await shares.addFile(ben.person.asking(ben.first), share.share, as, bytes));
    expect(await sends(sharedFile())).toBe("broken");
    const other = Buffer.concat([Buffer.from("octlib/1"), Buffer.alloc(4_088)]);
    expect(await sends(other, sha256Hex(other))).toBe("broken");
    for (const size of [4_095, 7 * MB + 1]) {
      expect(await ben.sends(share, sharedFile(size))).toBe("broken");
    }
    expect(filesOf(share)).toBe(1);
    expect(await sends(text)).toBe("done");
    expect(await sends(text)).toBe("done");
    expect(filesOf(share)).toBe(2);
    // Nobody gets one that no entry names.
    expect(await anna.gets(share, text)).toBe("not-found");
    expect(await ben.gets(share, text)).toBe("not-found");
    const wrong = { ...namedFile(text), bytes: 8_192 };
    expect(await ben.says(share, says.version(text, { file: wrong }))).toBe("no-file");
    expect(await ben.says(share, says.version(text))).toBe("done");
    expect(await anna.gets(share, text)).toBe("the same");
    // Only what is of this share is there in it.
    const another = await anna.begins();
    expect(await anna.gets(another, text)).toBe("not-found");
    expect(await anna.says(another, says.version(text))).toBe("no-file");
  });

  test("that two send at the same moment lies there once", async () => {
    const { anna, ben, share } = await three(open());
    const text = sharedFile();
    const said = await Promise.all([
      anna.sends(share, text),
      anna.sends(share, text),
      ben.sends(share, text),
    ]);
    expect(said).toEqual(["done", "done", "done"]);
    expect(filesOf(share)).toBe(2);
    expect(theStore().shares.space(anna.accountId).files).toBe(2);
  });

  test("goes when nothing names it within a day, and when the last version that shows it does", async () => {
    const shares = open();
    const { anna, share, text } = await three(shares);
    const [picture, kept, unused] = [sharedFile(), sharedFile(), sharedFile()];
    for (const each of [picture, kept, unused]) await anna.sends(share, each);
    const thing = (bytes: Uint8Array) => ({ is: sha256Hex("it"), files: [namedFile(bytes)] });
    const next = sharedFile();
    await anna.sends(share, next);
    const brings = [thing(picture), thing(kept)];
    expect(await anna.says(share, says.version(next, { brings, shows: [[1, 2]] }))).toBe("done");
    expect(await anna.gets(share, picture)).toBe("the same");
    const spaceOf = () => theStore().shares.space(anna.accountId);
    expect(spaceOf().files).toBe(5);
    clock.now += DAY - 1;
    await shares.sweep();
    expect(filesOf(share)).toBe(5);
    clock.now += 1;
    await shares.sweep();
    expect([filesOf(share), spaceOf().files]).toEqual([4, 4]);
    // The first version, then the one with both pictures, and forty-eight that show one of them.
    for (let round = 0; round < 48; round += 1) {
      const file = sharedFile();
      await anna.sends(share, file);
      expect(await anna.says(share, says.version(file, { shows: [[2, 2]] }))).toBe("done");
    }
    expect(await anna.gets(share, text)).toBe("the same");
    const writes = async () => {
      const file = sharedFile();
      await anna.sends(share, file);
      return anna.says(share, says.version(file, { shows: [[2, 2]] }));
    };
    expect(await writes()).toBe("done");
    expect(await anna.gets(share, text)).toBe("not-found");
    expect(await anna.gets(share, picture)).toBe("the same");
    expect(await writes()).toBe("done");
    expect(await anna.gets(share, picture)).toBe("not-found");
    expect(await anna.gets(share, kept)).toBe("the same");
    expect([filesOf(share), spaceOf().files]).toEqual([51, 51]);
  });

  test("whose bytes are lost can be sent again, and is no part of a version until then", async () => {
    const { anna, ben, share } = await three(open());
    const text = sharedFile();
    expect(await anna.sends(share, text)).toBe("done");
    const { digest } = namedFile(text);
    const { name = "" } = theStore().shares.file(share.share, digest) ?? {};
    rmSync(join(folder, "data", "shares", share.share, name));
    expect(await anna.says(share, says.version(text))).toBe("no-file");
    expect(await ben.sends(share, text)).toBe("done");
    expect(await anna.says(share, says.version(text))).toBe("done");
    expect(await ben.gets(share, text)).toBe("the same");
    expect(theStore().shares.space(anna.accountId).files).toBe(2);
  });

  test("counts for the owner, and others have a part of their room", async () => {
    const shares = open();
    theStore().allowances.setStandard({ room: 4 * MB });
    const { anna, ben, share } = await three(shares);
    const dora = new Somebody(shares, "dora");
    await anna.lets(dora, share);
    const [half, more] = [512 * 1024 - 60_000, 100_000];
    expect(await ben.writes(share, sharedFile(half))).toBe("done");
    expect(ben.state().space.bytes).toBe(0);
    expect(anna.state().space.bytes).toBeGreaterThan(half);
    // An eighth of the owner's room for one of them.
    expect(await ben.sends(share, sharedFile(more))).toBe("full");
    expect(await dora.writes(share, sharedFile(half))).toBe("done");
    // Half of it for all others together. Two more take the rest of that.
    for (const name of ["emil", "finn"]) {
      const guest = new Somebody(shares, name);
      await anna.lets(guest, share);
      expect(await guest.writes(share, sharedFile(half))).toBe("done");
    }
    const last = new Somebody(shares, "gina");
    await anna.lets(last, share);
    expect(await last.sends(share, sharedFile(half))).toBe("full");
    expect(await anna.writes(share, sharedFile(half))).toBe("done");
  });

  test("enforces individual and aggregate guest room limits across concurrent uploads and revalidates edit rights before commit", async () => {
    const shares = open();
    theStore().allowances.setStandard({ room: 4 * MB });
    const { anna, ben, share } = await three(shares);
    const dora = new Somebody(shares, "dora");
    await anna.lets(dora, share);
    const emil = new Somebody(shares, "emil");
    await anna.lets(emil, share);

    // Individual 1/8 limit = 512 KB. Two concurrent 350 KB uploads by Ben exceed 512 KB together.
    const f1 = sharedFile(350 * 1024);
    const f2 = sharedFile(350 * 1024);
    const results = await Promise.all([ben.sends(share, f1), ben.sends(share, f2)]);
    expect(results.toSorted()).toEqual(["done", "full"]);

    // Aggregate 1/2 limit = 2 MB. Fill up to 1.7 MB across guests, then race two concurrent 250 KB uploads
    // from distinct guests (each under individual 512 KB, each fits solo, together 2.2 MB > 2 MB).
    const fill = new Somebody(shares, "finn");
    await anna.lets(fill, share);
    const gina = new Somebody(shares, "gina");
    await anna.lets(gina, share);
    const hans = new Somebody(shares, "hans");
    await anna.lets(hans, share);
    expect(await dora.writes(share, sharedFile(450 * 1024))).toBe("done");
    expect(await emil.writes(share, sharedFile(450 * 1024))).toBe("done");
    expect(await fill.writes(share, sharedFile(450 * 1024))).toBe("done");
    const aggRace = await Promise.all([
      gina.sends(share, sharedFile(250 * 1024)),
      hans.sends(share, sharedFile(250 * 1024)),
    ]);
    expect(aggRace.toSorted()).toEqual(["done", "full"]);
    expect(theStore().shares.bytesOfOthers(anna.accountId, ben.accountId).all).toBeLessThanOrEqual(
      2 * MB,
    );

    // Post-write edit permission check: if owner revokes edit right while guest upload writes to disk, commit is refused.
    const disk = theStore().shares.disk;
    const origWrite = disk.write.bind(disk);
    let revokedDuringWrite = false;
    disk.write = async (targetShare, bytes) => {
      if (!revokedDuringWrite && targetShare === share.share) {
        revokedDuringWrite = true;
        await anna.says(share, says.right(1, "view"));
      }
      return await origWrite(targetShare, bytes);
    };
    try {
      const revokedOutcome = await ben.sends(share, sharedFile(16 * 1024));
      expect(revokedOutcome).toBe("not-allowed");
    } finally {
      disk.write = origWrite;
    }
  });

  test("lets a successor replacement share upload its initial version even when the predecessor fills the owner's room", async () => {
    const shares = open();
    theStore().allowances.setStandard({ room: 128 * 1024 });
    const { anna, ben, share } = await three(shares);
    // Fill most of Anna's 128 KB room on `share` with a 100 KB file.
    expect(await anna.writes(share, sharedFile(100 * 1024))).toBe("done");
    // A brand-new unrelated share would hit "full" when trying to upload 64 KB.
    const unrelated = await anna.begins();
    expect(await anna.sends(unrelated, sharedFile(64 * 1024))).toBe("full");
    // A successor replacement share (`after: share`) receives replacement credit for `share`'s files
    // through initial upload, version commit, and carrying existing guests over before closing `share`.
    const successor = await anna.begins({ after: share });
    const replacement = sharedFile(64 * 1024);
    expect(await anna.writes(successor, replacement)).toBe("done");
    expect(await anna.says(successor, says.give(1, "edit", [ben.first.card]))).toBe("done");
    expect(await anna.says(share, { kind: "close", next: successor.share })).toBe("done");
  });

  test("refuses onlyIfEmpty close atomically when an open invitation or guest exists", async () => {
    const shares = open();
    const anna = new Somebody(shares, "anna", 2);
    const empty = await anna.begins();
    expect(anna.invites(empty)).toBe("done");
    const { request } = empty.run(anna.first.card, clock.now, says.close);
    // An open invitation from another computer (without advancing book head) blocks `onlyIfEmpty` close.
    expect(await anna.adds({ ...request, onlyIfEmpty: true })).toBe("is-in");
    expect(theStore().shares.share(empty.share)?.overAt).toBeUndefined();
    // Once the invitation is taken back, `onlyIfEmpty` close succeeds.
    const [inv] = anna.state().invitations;
    expect(word(shares.takeBack(anna.person.asking(anna.first), inv!.invitation))).toBe("done");
    expect(await anna.adds({ ...request, onlyIfEmpty: true })).toBe("done");
    expect(theStore().shares.share(empty.share)?.overAt).toBe(clock.now);
  });
});

describe("a full account", () => {
  test("writes nothing new, and can still end what it shares", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const third = ben.another();
    await anna.sends(share, sharedFile(64 * 1024));
    const ready = sharedFile();
    await anna.sends(share, ready);
    theStore().allowances.setStandard({ room: 64 * 1024 });
    expect(anna.state().space).toMatchObject({ mostBytes: 64 * 1024 });
    expect(await anna.sends(share, sharedFile())).toBe("full");
    expect(await anna.says(share, says.version(ready))).toBe("full");
    expect(await anna.says(share, says.key)).toBe("full");
    expect(await anna.says(share, says.right(2, "edit"))).toBe("full");
    expect(await anna.says(share, says.right(1, "view"))).toBe("done");
    expect(await ben.says(share, says.admit(third.card))).toBe("done");
    expect(await anna.says(share, says.end(2))).toBe("done");
    expect(await ben.says(share, says.drop(third.card))).toBe("done");
    expect(await ben.says(share, says.left)).toBe("done");
    expect(cara.hears(share)).toMatchObject({ place: 7 });
    expect(await anna.says(share, says.close)).toBe("done");
    expect(anna.state().space.bytes).toBeLessThan(16 * 1024);
  });
});

describe("an invitation", () => {
  test("is found by its name, answered, and over once somebody is let in by it", async () => {
    const shares = open();
    const [anna, ben, cara] = [
      new Somebody(shares, "anna", 2),
      new Somebody(shares, "ben", 2),
      new Somebody(shares, "cara"),
    ];
    const share = await anna.begins();
    const [name, answer, other] = [randomName(), lockedNote(), lockedNote()];
    expect(anna.invites(share, name)).toBe("done");
    const found = (who: Somebody) => shares.invitation(who.person.asking(who.first), name);
    expect(found(ben)).toMatchObject({ status: "ok", address: "anna@example.com" });
    expect(word(found(anna))).toBe("not-allowed");
    // Each of Anna's computers hears of it, and gets what was sealed to it.
    const [here, there] = anna.computers.map((computer) => anna.state(computer).invitations[0]);
    expect(here).toMatchObject({ invitation: name, card: anna.first.card.name, answers: [] });
    expect([here?.seal, there?.seal?.sealed.length]).toEqual([undefined, 80]);

    told = [];
    expect(ben.answers(name, answer)).toBe("done");
    expect(new Set(told)).toEqual(new Set([anna.accountId, ben.accountId]));
    expect(ben.answers(name, answer)).toBe("done");
    expect(ben.answers(name)).toBe("is-in");
    expect(cara.answers(name, other)).toBe("done");
    expect(anna.answers(name)).toBe("not-allowed");
    expect(found(ben)).toMatchObject({ answered: sha256Hex(answer) });
    expect(anna.state().invitations[0]?.answers).toMatchObject([
      { answer, address: "ben@example.com" },
      { answer: other, address: "cara@example.com" },
    ]);
    expect(ben.state(ben.at(1)).answers).toMatchObject([
      { invitation: name, answer: sha256Hex(answer), address: "anna@example.com" },
    ]);

    const [bens, caras] = [ben, cara].map((who) => who.computers.map(({ card }) => card));
    if (bens === undefined || caras === undefined) throw new Error("No cards.");
    // The cards are of whoever answered, and of nobody else.
    expect(await anna.says(share, says.give(1, "view", caras, answer))).toBe("no-card");
    expect(await anna.says(share, says.give(1, "view", [...bens, ...caras], answer))).toBe(
      "no-card",
    );
    expect(await anna.says(share, says.give(1, "view", bens, lockedNote()))).toBe("no-answer");
    const elsewhere = await anna.begins();
    expect(await anna.says(elsewhere, says.give(1, "view", bens, answer))).toBe("no-answer");
    expect(await anna.says(share, says.give(1, "view", bens, answer))).toBe("done");
    // It was for one person.
    expect(await anna.says(share, says.give(2, "view", caras, other))).toBe("no-answer");
    expect(word(found(cara))).toBe("not-found");
    expect(cara.answers(name)).toBe("no-answer");
    expect([anna.state().invitations, cara.state().answers]).toEqual([[], []]);
  });

  test("that got a no stays answered, and lets nobody in by it", async () => {
    const shares = open();
    const [anna, ben] = [new Somebody(shares, "anna"), new Somebody(shares, "ben")];
    const share = await anna.begins();
    const [name, answer] = [randomName(), lockedNote()];
    anna.invites(share, name);
    ben.answers(name, answer);
    const refuse = (who: Somebody, digest = sha256Hex(answer)) =>
      word(shares.refuse(who.person.asking(who.first), name, digest));
    expect(refuse(ben)).toBe("not-allowed");
    expect(refuse(anna, sha256Hex("another"))).toBe("no-answer");
    expect(refuse(anna)).toBe("done");
    expect(ben.state().answers).toMatchObject([{ invitation: name, no: true }]);
    expect(anna.state().invitations[0]?.answers).toMatchObject([{ no: true }]);
    expect(ben.answers(name)).toBe("is-in");
    expect(await anna.says(share, says.give(1, "view", [ben.first.card], answer))).toBe(
      "no-answer",
    );
  });

  test("can be taken back, and ends by itself after seven days", async () => {
    const shares = open();
    const [anna, ben] = [new Somebody(shares, "anna"), new Somebody(shares, "ben")];
    const share = await anna.begins();
    const [one, two] = [randomName(), randomName()];
    expect(anna.invites(share, one, { forMs: 8 * DAY })).toBe("broken");
    expect(anna.invites(share, one, { forMs: -1 })).toBe("broken");
    for (const name of [one, two]) expect(anna.invites(share, name)).toBe("done");
    // Of two that say the same name the first stands.
    expect(anna.invites(share, one)).toBe("broken");
    const takeBack = (who: Somebody, name: string) =>
      word(shares.takeBack(who.person.asking(who.first), name));
    ben.answers(one);
    expect(takeBack(ben, one)).toBe("not-allowed");
    told = [];
    expect(takeBack(anna, one)).toBe("done");
    expect(told).toContain(ben.accountId);
    expect(takeBack(anna, one)).toBe("no-answer");
    expect(ben.state().answers).toEqual([]);
    clock.now += CONNECT_INVITATION_MOST.ms;
    expect(ben.answers(two)).toBe("no-answer");
    expect(anna.state().invitations).toEqual([]);
    await shares.sweep();
    expect(ben.state().answers).toEqual([]);
  });

  test("is made by the owner's computers alone, for others of them that are in", async () => {
    const shares = open();
    const { anna, ben, share } = await three(shares);
    expect(ben.invites(share)).toBe("not-allowed");
    const late = anna.another();
    // It is on the list, and in no book yet.
    expect(anna.invites(share)).toBe("no-card");
    expect(await anna.says(share, says.admit(late.card))).toBe("done");
    expect(anna.invites(share)).toBe("done");
    // One that could read it ends with the computer that could.
    expect(await anna.says(share, says.drop(late.card))).toBe("done");
    expect(anna.state().invitations).toEqual([]);
  });

  test("is one of twenty new ones in a day, and takes twenty answers", async () => {
    const shares = open();
    const anna = new Somebody(shares, "anna");
    const share = await anna.begins();
    const name = randomName();
    anna.invites(share, name);
    const said = Array.from({ length: 20 }, () => anna.invites(share));
    expect(said.filter((each) => each === "done")).toHaveLength(19);
    expect(said.at(-1)).toBe("too-many");
    const answers = Array.from({ length: 21 }, (_, at) =>
      new Somebody(shares, `guest-${String(at)}`).answers(name),
    );
    expect(answers.slice(0, 20).every((each) => each === "done")).toBe(true);
    expect(answers[20]).toBe("too-many");
    for (let day = 1; day < 3; day += 1) {
      clock.now += DAY;
      for (let round = 0; round < 20; round += 1) anna.invites(share);
    }
    expect(anna.state().invitations).toHaveLength(50);
  });
});

describe("sharing one more thing", () => {
  test("with somebody known takes no invitation, for the cards that are in", async () => {
    const shares = open();
    const { anna, ben, cara } = await three(shares);
    const next = await anna.begins();
    const [one, two] = [ben.at(0).card, ben.at(1).card];
    expect(await anna.says(next, says.give(1, "edit", [one, two]))).toBe("done");
    expect(ben.hears(next)).toMatchObject({ person: 1, place: 2 });
    // Two who are known are still two people.
    expect(await anna.says(next, says.give(2, "view", [cara.first.card, one]))).toBe("broken");
    const third = ben.another();
    const more = await anna.begins();
    expect(await anna.says(more, says.give(1, "view", [one, cara.first.card]))).toBe("no-card");
    expect(await anna.says(more, says.give(1, "view", [one, third.card]))).toBe("no-card");
    // Ben knows Anna by hers, which gives him nothing of his own to share with her.
    const his = await ben.begins();
    const hers = anna.computers.map(({ card }) => card);
    expect(await ben.says(his, says.give(1, "view", hers))).toBe("no-card");
  });

  test("takes an invitation for whoever left it, and when nothing is shared any more", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const next = await anna.begins();
    const bens = ben.computers.map(({ card }) => card);
    expect(await anna.says(next, says.give(1, "edit", bens))).toBe("done");
    expect(await ben.says(share, says.left)).toBe("done");
    expect(await anna.says(share, says.key)).toBe("done");
    // The other one is still shared, so he is known, but this one he left.
    expect(await anna.says(share, says.give(3, "edit", bens))).toBe("no-card");
    expect(await anna.lets(ben, share)).toBe(3);
    expect(ben.hears(share)).toMatchObject({ person: 3 });
    // Whom the owner let go comes back without one, for as long as they are known.
    expect(await anna.says(share, says.end(3), says.key)).toBe("done");
    expect(await anna.says(share, says.give(4, "view", bens))).toBe("done");
    expect(await anna.says(share, says.end(2), says.key)).toBe("done");
    expect(await anna.says(share, says.give(5, "view", [cara.first.card]))).toBe("no-card");
  });

  test("counts each person once, up to the owner's number", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    expect(anna.state().people).toEqual({ count: 2 });
    theStore().allowances.setStandard({ people: 2 });
    expect(anna.state().people).toEqual({ count: 2, most: 2 as never });
    const next = await anna.begins();
    const bens = ben.computers.map(({ card }) => card);
    expect(await anna.says(next, says.give(1, "edit", bens))).toBe("done");
    const dora = new Somebody(shares, "dora");
    const [name, answer] = [randomName(), lockedNote()];
    anna.invites(share, name);
    dora.answers(name, answer);
    const lets = () => anna.says(share, says.give(3, "view", [dora.first.card], answer));
    expect(await lets()).toBe("people");
    // Ben is in the other one still.
    expect(await anna.says(share, says.end(1), says.key)).toBe("done");
    expect(await lets()).toBe("people");
    // Whoever goes in the same run makes room for whoever comes.
    expect(
      await anna.says(
        share,
        says.end(2),
        says.key,
        says.give(3, "view", [dora.first.card], answer),
      ),
    ).toBe("done");
    expect(anna.state().people.count).toBe(2);
    // What somebody else shares with a person takes nothing of theirs.
    expect([cara, dora].map((who) => who.state().people.count)).toEqual([0, 0]);
  });
});

describe("how somebody is out", () => {
  test("at an entry, which is the last that they read", async () => {
    const shares = open();
    const { anna, ben, cara, share, text } = await three(shares);
    expect(await anna.says(share, says.end(1))).toBe("done");
    const end = share.last;
    expect(await anna.says(share, says.key)).toBe("done");
    expect(await anna.writes(share)).toBe("done");
    for (const computer of ben.computers) {
      const part = ben.read(share, computer);
      expect(part).toMatchObject({ status: "ok", place: end.place, last: end.entry, seals: [] });
      expect(ben.reads(share, computer)).toBe(end.place);
      expect(ben.hears(share, computer)).toEqual({
        share: share.share,
        person: 1,
        place: end.place as never,
        last: end.entry,
      });
      expect(await ben.gets(share, text, computer)).toBe("not-allowed");
      expect(await ben.sends(share, sharedFile(), computer)).toBe("not-allowed");
    }
    expect(cara.reads(share)).toBe(end.place + 2);
    // A computer that never was in it hears nothing of what is over for its person.
    expect(ben.hears(share, ben.another())).toBeUndefined();
    clock.now += 90 * DAY;
    expect(theStore().shares.listings(ben.accountId, ben.first.card.name)).toEqual([]);
  });

  test("by asking the service, which the owner's computers then sign", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const third = ben.another();
    const stop = async (who: Somebody, computer = who.first) =>
      word(await shares.stop(who.person.asking(computer), share.share));
    told = [];
    // Any computer that is in on the list may, also one that is in no book.
    expect(await stop(ben, third)).toBe("done");
    expect(new Set(told)).toEqual(new Set([anna.accountId, ben.accountId]));
    expect(await stop(ben)).toBe("done");
    expect(ben.hears(share)).toMatchObject({ leaving: true, place: 4 });
    expect(anna.hears(share)).toMatchObject({ leaves: [1] });
    expect(cara.hears(share)?.leaves).toBeUndefined();
    expect(await anna.says(share, says.end(1), says.key)).toBe("done");
    expect(anna.hears(share)?.leaves).toBeUndefined();
    expect(ben.hears(share)?.leaving).toBeUndefined();
    // He left by himself, whoever signed it.
    const next = await anna.begins();
    const bens = ben.computers.slice(0, 2).map(({ card }) => card);
    expect(await anna.says(share, says.give(3, "edit", bens))).toBe("no-card");
    expect(await anna.lets(new Somebody(shares, "dora"), next)).toBe(1);
    expect(await stop(new Somebody(shares, "emil"))).toBe("not-found");
  });

  test("or everybody, when the owner stops it at the service", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    anna.invites(share);
    told = [];
    const stop = async (who: Somebody) =>
      word(await shares.stop(who.person.asking(who.first), share.share));
    expect(await stop(anna)).toBe("done");
    expect(new Set(told)).toEqual(new Set([anna, ben, cara].map((who) => who.accountId)));
    expect(filesOf(share)).toBe(0);
    for (const who of [anna, ben, cara]) {
      expect(who.hears(share)).toMatchObject({ stopped: true, place: 4 });
      expect(who.reads(share)).toBe(4);
    }
    expect(anna.state()).toMatchObject({ people: { count: 0 }, invitations: [] });
    expect(await ben.says(share, says.left)).toBe("over");
    expect(await ben.sends(share, sharedFile())).toBe("over");
    expect([await stop(anna), await stop(ben)]).toEqual(["done", "done"]);
  });
});

describe("a share that is closed", () => {
  test("keeps its book for ninety days and its name for good", async () => {
    const shares = open();
    const { anna, ben, share, text } = await three(shares);
    await anna.sends(share, sharedFile());
    anna.invites(share);
    expect(await anna.says(share, says.close)).toBe("done");
    expect(filesOf(share)).toBe(0);
    expect(anna.state()).toMatchObject({ invitations: [], people: { count: 0 } });
    for (const who of [anna, ben]) {
      expect(who.read(share)).toMatchObject({ place: 5, seals: [] });
      expect(who.hears(share)?.stopped).toBeUndefined();
      expect(await who.gets(share, text)).toBe("not-found");
      expect(await who.sends(share, text)).toBe("over");
      expect(await who.says(share, says.version(text))).toBe("over");
    }
    clock.now += 90 * DAY - 1;
    await shares.sweep();
    expect(theStore().shares.share(share.share)).toBeDefined();
    clock.now += 1;
    await shares.sweep();
    expect(theStore().shares.share(share.share)).toBeUndefined();
    const { accountId, first } = new Somebody(shares, "dora");
    expect(accountId).not.toBe("");
    const dora = theStore().entry(first.entryId);
    if (dora === undefined) throw new Error("Signed out.");
    // Whoever asks by its name hears that it is over, and nobody begins one of that name.
    expect(shares.read(dora, share.share, 0)).toEqual({ status: "over" });
    const again = new TestShare();
    Object.assign(again, { share: share.share });
    const { request } = again.run(first.card, clock.now, says.open([first.card]));
    expect(word(await shares.add(dora, request))).toBe("over");
  });

  test("by the owner dropping their last computer", async () => {
    const { anna, ben, share } = await three(open());
    const [one, two] = [anna.at(0), anna.at(1)];
    expect(await anna.saysOn(two, share, says.drop(one.card))).toBe("done");
    expect(anna.hears(share, one)).toMatchObject({
      place: 5,
      waitsFor: [two.card.name],
    });
    expect(await anna.saysOn(two, share, says.drop(two.card))).toBe("done");
    expect(filesOf(share)).toBe(0);
    expect(theStore().shares.share(share.share)?.overAt).toBe(clock.now);
    expect(ben.reads(share)).toBe(6);
  });
});

describe("an account that goes", () => {
  test("stops what it owns, and is out of what others share once they sign that", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const his = await ben.begins();
    await ben.writes(his);
    await ben.lets(cara, his, "view");
    expect(theStore().deleteAccount("ben@example.com")).toBe(true);
    expect(filesOf(his)).toBe(0);
    expect(cara.hears(his)).toMatchObject({ stopped: true, place: 3 });
    expect(cara.reads(his)).toBe(3);
    expect(anna.hears(share)).toMatchObject({ leaves: [1] });
    expect(word(shares.people(anna.person.asking(anna.first), share.share))).toBe("ok");
    const people = shares.people(anna.person.asking(anna.first), share.share);
    expect(people).toMatchObject({ people: [{ person: 2 }] });
    expect(await anna.says(share, says.end(1), says.key)).toBe("done");
    // Whoever signs up with that address later is somebody else.
    const again = new Somebody(shares, "ben");
    expect(again.state().shares).toEqual([]);
    expect([again.reads(share), again.reads(his)]).toEqual(["not-found", "not-found"]);
    expect(cara.hears(share)).toMatchObject({ place: 6 });
  });

  test("leaves a book that nobody is in any more until its days are over", async () => {
    const shares = open();
    const { anna, share } = await three(shares);
    for (const name of ["anna", "ben", "cara"]) theStore().deleteAccount(`${name}@example.com`);
    expect(theStore().shares.space(anna.accountId)).toEqual({ bytes: 0, files: 0 });
    expect(theStore().shares.share(share.share)).toMatchObject({ isStopped: true });
    clock.now += 90 * DAY;
    await shares.sweep();
    expect(theStore().shares.isForgotten(share.share)).toBe(true);
  });
});

describe("beginning anew", () => {
  test("gives another share to whoever is in the one before, and closes that", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    expect(await cara.says(share, says.left)).toBe("done");
    const next = new TestShare();
    const cards = anna.computers.map(({ card }) => card);
    const bens = ben.computers.map(({ card }) => card);
    const { place, entry } = share.last;
    const after = { share: share.share, place: place as never, entry };
    expect(await anna.says(next, says.open(cards, after))).toBe("done");
    expect(await anna.writes(next)).toBe("done");
    expect(await anna.says(next, says.give(1, "edit", bens))).toBe("done");
    // Cara left the one before, and so she left this one.
    expect(await anna.says(next, says.give(2, "view", [cara.first.card]))).toBe("no-card");
    // One at a time, or a chain of them would be more than an account may have.
    const more = new TestShare();
    expect(await anna.says(more, says.open(cards, after))).toBe("not-next");
    const further = {
      share: next.share,
      place: next.last.place as never,
      entry: next.last.entry,
    };
    expect(await anna.says(more, says.open(cards, further))).toBe("not-next");
    expect(await anna.says(share, { kind: "close", next: next.share })).toBe("done");
    expect(await anna.says(more, says.open(cards, further))).toBe("done");
    expect(theStore().shares.countOwned(anna.accountId)).toBe(1);
  });

  test("is not from what somebody else shares", async () => {
    const shares = open();
    const { ben, share } = await three(shares);
    const { place, entry } = share.last;
    const after = { share: share.share, place: place as never, entry };
    const opens = says.open([ben.first.card], after);
    expect(await ben.says(new TestShare(), opens)).toBe("broken");
    // One that this service does not know may have been lost with its disk.
    const lost = { ...after, share: randomName() as never };
    expect(await ben.says(new TestShare(), says.open([ben.first.card], lost))).toBe("done");
  });
});

describe("a restore", () => {
  /** On another server that knows nobody, or on the same one again. */
  const restored = (at = "data") => {
    const shares = open({ at });
    expect(theStore().restore(join(folder, "backup.sqlite")).status).toBe("restored");
    return shares;
  };
  const backUp = () => theStore().backup(join(folder, "backup.sqlite"));

  test("holds what only the backup has, until its owner begins it anew", async () => {
    let shares = open();
    const { anna, ben, cara, share, text } = await three(shares);
    anna.invites(share);
    await anna.sends(share, sharedFile());
    backUp();
    // Since then Cara was let go of, which the backup does not know.
    expect(await anna.says(share, says.end(2), says.key)).toBe("done");
    cpSync(join(folder, "data", "shares"), join(folder, "new", "shares"), { recursive: true });
    shares = restored("new");
    expect(theStore().shares.counts()).toEqual({ open: 1, held: 1 });
    for (const who of [anna, ben, cara]) who.signsInAgain(shares);

    for (const who of [anna, ben, cara]) {
      expect(who.hears(share)).toMatchObject({ held: true, place: 4 });
      expect(who.reads(share)).toBe(4);
      expect(await who.gets(share, text)).toBe("the same");
    }
    expect(anna.state()).toMatchObject({ takes: true, invitations: [], people: { count: 2 } });
    // Those who wrote since have a longer book. Nobody goes on from the older one.
    share.book = theStore().shares.book(share.share);
    for (const saying of [says.end(2), says.key, says.right(2, "edit"), says.version(text)]) {
      expect(await anna.says(share, saying)).toBe("held");
    }
    expect(await ben.says(share, says.left)).toBe("held");
    expect(await ben.sends(share, sharedFile())).toBe("held");
    expect(anna.invites(share)).toBe("held");

    const next = new TestShare();
    const [cards, bens] = [anna, ben].map((who) => who.computers.map(({ card }) => card));
    const { place, entry } = share.last;
    const opens = says.open(cards ?? [], { share: share.share, place: place as never, entry });
    expect(await anna.says(next, opens, says.give(1, "edit", bens ?? []))).toBe("done");
    expect(await ben.writes(next)).toBe("done");
    expect(await anna.says(share, { kind: "close", next: next.share })).toBe("done");
    expect(theStore().shares.counts()).toEqual({ open: 1, held: 0 });
    expect(cara.hears(next)).toBeUndefined();
  });

  test("lets anybody out of a held one, and the owner stop it", async () => {
    let shares = open();
    const { anna, ben, share } = await three(shares);
    backUp();
    shares = restored("new");
    for (const who of [anna, ben]) who.signsInAgain(shares);
    const stop = async (who: Somebody) =>
      word(await shares.stop(who.person.asking(who.first), share.share));
    expect(await stop(ben)).toBe("done");
    expect(ben.hears(share)).toMatchObject({ held: true, leaving: true });
    expect(anna.hears(share)).toMatchObject({ held: true, leaves: [1] });
    // He left, so what goes on from it is not shared with him.
    const next = new TestShare();
    const { place, entry } = share.last;
    const after = { share: share.share, place: place as never, entry };
    const opens = says.open(
      anna.computers.map(({ card }) => card),
      after,
    );
    const gives = says.give(1, "edit", [ben.first.card]);
    expect(await anna.says(next, opens, gives)).toBe("no-card");
    expect(await stop(anna)).toBe("done");
    expect(ben.hears(share)).toMatchObject({ stopped: true });
    expect(ben.hears(share)?.held).toBeUndefined();
  });

  test("says which files are not here, which are there again when it is begun anew", async () => {
    let shares = open();
    const { share } = await three(shares);
    backUp();
    shares = restored("new");
    expect(await missingFiles(theStore())).toContain("1 file of shared artifacts is not here.");
    await shares.lookOver(0);
    expect(theStore().shares.files(share.share)).toHaveLength(1);
  });

  test("keeps what is here as it is, and opens nothing that was over", async () => {
    let shares = open();
    const { anna, ben, share } = await three(shares);
    const [closed, stopped] = [await anna.begins(), await anna.begins()];
    backUp();
    expect(await anna.says(share, says.end(2), says.key)).toBe("done");
    expect(await anna.says(closed, says.close)).toBe("done");
    await shares.stop(anna.person.asking(anna.first), stopped.share);
    const since = await anna.begins();
    const invitation = randomName();
    clock.now += 90 * DAY;
    // Their names are all that is left of the two.
    await shares.sweep();
    for (const who of [anna, ben]) who.signsInAgain(shares);
    expect(anna.invites(share, invitation)).toBe("done");
    shares = restored();
    for (const who of [anna, ben]) who.signsInAgain(shares);
    const kept = theStore().shares;
    expect(kept.book(share.share)).toEqual(share.book as never);
    expect(kept.share(share.share)).toMatchObject({ isHeld: false, place: 6 });
    expect(kept.share(since.share)).toMatchObject({ isHeld: false, place: 1 });
    expect([closed, stopped].map((each) => kept.share(each.share))).toEqual([undefined, undefined]);
    expect(kept.isForgotten(closed.share)).toBe(true);
    expect(kept.counts()).toEqual({ open: 2, held: 0 });
    expect(kept.accountsIn(share.share)).toEqual([anna.accountId, ben.accountId]);
    expect(anna.state().invitations).toMatchObject([{ invitation }]);
    expect(filesOf(share)).toBe(1);
    expect(await ben.writes(share)).toBe("done");
  });

  test("brings nothing of an account that was deleted since", async () => {
    let shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const his = await ben.begins();
    await ben.lets(cara, his, "view");
    backUp();
    theStore().deleteAccount("ben@example.com");
    clock.now += 90 * DAY;
    await shares.sweep();
    shares = restored();
    for (const who of [anna, cara]) who.signsInAgain(shares);
    expect(theStore().shares.isForgotten(his.share)).toBe(true);
    expect(anna.hears(share)).toMatchObject({ leaves: [1] });
    expect(cara.state().shares.map((head) => head.share)).toEqual([share.share]);
  });
});

describe("where sharing is off", () => {
  test("nothing new is taken, and what is shared is read, left and ended", async () => {
    const shares = open({ takes: false });
    const early = new Somebody(shares, "early");
    expect(early.state()).toMatchObject({ takes: false, rules: 1 });
    expect(await early.says(new TestShare(), says.open([early.first.card]))).toBe("off");
    theStore().shares.setTakes(true);
    const { anna, ben, cara, share, text } = await three(shares);
    const [name, waits] = [randomName(), sharedFile()];
    anna.invites(share, name);
    await anna.sends(share, waits);
    theStore().shares.setTakes(false);
    expect(anna.invites(share)).toBe("off");
    expect(early.answers(name)).toBe("off");
    expect(await anna.sends(share, sharedFile())).toBe("off");
    expect(await anna.says(share, says.version(waits))).toBe("off");
    const third = ben.another();
    expect(await ben.says(share, says.admit(third.card))).toBe("done");
    expect(await ben.gets(share, text, third)).toBe("the same");
    expect(await anna.says(share, says.right(1, "view"))).toBe("done");
    expect(await ben.says(share, says.left)).toBe("done");
    expect(await anna.says(share, says.key)).toBe("done");
    expect(await anna.says(share, says.give(3, "view", [cara.first.card]))).toBe("broken");
    expect(await anna.says(share, says.end(2), says.key)).toBe("done");
    expect(await anna.says(share, says.give(3, "view", [cara.first.card]))).toBe("no-card");
    expect(await anna.says(share, says.close)).toBe("done");
  });
});

describe("how much there may be", () => {
  /** Writes rows that no test could wait for being made one by one. */
  const write = (sql: string, ...values: ReadonlyArray<string | number>) => {
    const db = new Database(join(folder, "data", "connect.sqlite"));
    db.query(sql).run(...values);
    db.close();
  };
  const COUNT = "WITH RECURSIVE counted(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM counted";

  test("is five hundred shares of one account, and two hundred of them with one person", async () => {
    const shares = open();
    const { anna, ben, share } = await three(shares);
    const said: string[] = [];
    const all: TestShare[] = [];
    const gives = says.give(1, "view", [ben.first.card]);
    for (let each = 0; each < 500; each += 1) {
      const next = new TestShare();
      const opens = says.open([anna.first.card]);
      said.push(await anna.says(next, opens, ...(each < 199 ? [gives] : [])));
      all.push(next);
    }
    expect(said.slice(0, 499).every((each) => each === "done")).toBe(true);
    expect(said[499]).toBe("too-many");
    const last = all[300] ?? share;
    expect(await anna.says(last, gives)).toBe("too-many");
    // Opening an EMPTY successor must NOT free a guest slot for an unrelated share (no 200 -> 199 -> 201 bypass).
    const successor = await anna.begins({ after: share });
    expect(theStore().shares.countIn(ben.accountId, anna.accountId)).toBe(200);
    expect(await anna.says(last, gives)).toBe("too-many");
    // Transferring Ben into the successor IS allowed, and still keeps Ben's effective count at 200.
    expect(await anna.says(successor, gives)).toBe("done");
    expect(theStore().shares.countIn(ben.accountId, anna.accountId)).toBe(200);
    expect(await anna.says(last, gives)).toBe("too-many");
    // Even a successor of a share Ben was NOT in cannot let Ben exceed 200 open shares.
    const unrelatedSuccessor = await anna.begins({ after: all[250]! });
    expect(await anna.says(unrelatedSuccessor, gives)).toBe("too-many");
    expect(theStore().shares.countIn(ben.accountId, anna.accountId)).toBe(200);
    // Closing the successor without closing the predecessor keeps count at 200 (never 201).
    expect(await anna.says(successor, says.close)).toBe("done");
    expect(theStore().shares.countIn(ben.accountId, anna.accountId)).toBe(200);
    expect(await anna.says(last, gives)).toBe("too-many");
    expect(await anna.says(share, says.close)).toBe("done");
    expect(await anna.says(unrelatedSuccessor, says.close)).toBe("done");
    expect(await anna.says(last, gives)).toBe("done");
    await anna.begins();
  });

  test("stopping an open predecessor on Connect stops its unfinished successor, while stopping a completed predecessor leaves its successor open", async () => {
    const shares = open();
    const { anna, ben, share } = await three(shares);
    const gives = says.give(1, "view", [ben.first.card]);
    // 1. Open predecessor with unfinished successor: signed close without `next` (or wrong `next`)
    //    is atomically rejected by Connect so concurrent sign-out/stop can never orphan the successor!
    const unfinishedNext = await anna.begins({ after: share });
    expect(await anna.says(unfinishedNext, gives)).toBe("done");
    expect(await anna.says(share, says.close)).toBe("not-next");
    expect(
      await anna.says(share, { kind: "close", next: "0".repeat(32) as typeof share.share }),
    ).toBe("not-next");
    expect(theStore().shares.share(share.share)?.overAt).toBeUndefined();
    // Account-authorized owner stop() atomically closes both in the database before disk cleanup.
    expect(word(await shares.stop(anna.person.asking(anna.first), share.share))).toBe("done");
    expect(theStore().shares.share(share.share)?.overAt).toBeDefined();
    expect(theStore().shares.share(unfinishedNext.share)?.overAt).toBeDefined();

    // 2. Completed replacement (predecessor closed with matching `next`): accepted, and stale stop() leaves successor open.
    const pred2 = await anna.begins();
    const next2 = await anna.begins({ after: pred2 });
    expect(await anna.says(pred2, { kind: "close", next: next2.share })).toBe("done");
    expect(word(await shares.stop(anna.person.asking(anna.first), pred2.share))).toBe("done");
    expect(theStore().shares.share(next2.share)?.overAt).toBeUndefined();

    // 3. Stale replacement head and concurrent guest removal/downgrade on predecessor are rejected atomically.
    const otherShare = await anna.begins();
    expect(await anna.lets(ben, otherShare, "edit")).toBe(1);
    const pred3 = await anna.begins();
    expect(await anna.lets(ben, pred3, "edit")).toBe(1);
    const staleAfter = {
      share: pred3.share,
      place: pred3.last.place as never,
      entry: pred3.last.entry,
    };
    // Remove Ben from pred3 (advancing pred3 head): opening successor with stale head MUST fail with not-next.
    expect(await anna.says(pred3, says.end(1), says.key)).toBe("done");
    expect(await anna.says(new TestShare(), says.open([anna.first.card], staleAfter))).toBe(
      "not-next",
    );
    // Even if successor opened BEFORE Ben was removed, Connect rejects giving Ben the successor once removed from pred3
    // (even though Ben still shares `otherShare` with Anna!), and rejects upgrading a downgraded right or writing a 2nd version while open.
    const pred4 = await anna.begins();
    expect(await anna.lets(ben, pred4, "edit")).toBe(1);
    const next4 = await anna.begins({ after: pred4 });
    expect(await anna.writes(next4)).toBe("done");
    expect(await anna.writes(next4)).toBe("not-next");
    expect(await anna.says(pred4, says.right(1, "view"))).toBe("done");
    expect(await anna.says(next4, says.give(1, "edit", [ben.first.card]))).toBe("not-next");
    // Transferring Ben as view-only works while in pred4, but upgrading back to edit while pred4 has view-only is rejected.
    expect(await anna.says(next4, says.give(1, "view", [ben.first.card]))).toBe("done");
    expect(await anna.says(next4, says.right(1, "edit"))).toBe("not-next");
    expect(await anna.says(next4, says.end(1), says.key)).toBe("done");
    expect(await anna.says(pred4, says.end(1), says.key)).toBe("done");
    expect(await anna.says(next4, says.give(2, "view", [ben.first.card]))).toBe("not-next");
    // Opening a replacement for an already-closed predecessor is also rejected with not-next.
    expect(await anna.says(next4, says.close)).toBe("done");
    expect(await anna.says(pred4, says.close)).toBe("done");
    expect(
      await anna.says(
        new TestShare(),
        says.open([anna.first.card], {
          share: pred4.share,
          place: pred4.last.place as never,
          entry: pred4.last.entry,
        }),
      ),
    ).toBe("not-next");

    // 4. Delayed replacement `give` (carrying `replacing: pred`) is rejected atomically once another
    //    computer completes replacement (closing `pred` with `next`), while a legitimate post-replacement
    //    normal `give` (without `replacing`) still succeeds.
    const pred5 = await anna.begins();
    expect(await anna.lets(ben, pred5, "edit")).toBe(1);
    const next5 = await anna.begins({ after: pred5 });
    expect(await anna.writes(next5)).toBe("done");
    // Another owner computer removes Ben and completes replacement with an empty guest list.
    expect(await anna.says(pred5, says.end(1), says.key)).toBe("done");
    expect(await anna.says(pred5, { kind: "close", next: next5.share })).toBe("done");
    // Delayed replacement `give(Ben)` carrying `replacing: pred5` is atomically rejected.
    const delayedGive = next5.run(
      anna.first.card,
      clock.now,
      says.give(1, "edit", [ben.first.card]),
    );
    expect(await anna.adds({ ...delayedGive.request, replacing: pred5.share })).toBe("not-next");
    expect(ben.hears(next5)).toBeUndefined();
    // Legitimate new post-replacement `give` (without `replacing`) succeeds cleanly.
    expect(await anna.says(next5, says.give(1, "view", [ben.first.card]))).toBe("done");
    expect(ben.hears(next5)).toBeDefined();

    // 5. Opposite ordering: if another computer lands a transfer on `next` just before `pred` closes
    //    with `{ kind: "close", next }` carrying `nextHead`, Connect atomically rejects the stale close!
    const pred6 = await anna.begins();
    expect(await anna.lets(ben, pred6, "edit")).toBe(1);
    const next6 = await anna.begins({ after: pred6 });
    expect(await anna.writes(next6)).toBe("done");
    const staleNextHead = { place: next6.last.place as never, entry: next6.last.entry };
    // Concurrent transfer advances `next6` before `pred6`'s close arrives.
    expect(await anna.says(next6, says.give(1, "edit", [ben.first.card]))).toBe("done");
    const staleClose = pred6.run(anna.first.card, clock.now, {
      kind: "close",
      next: next6.share,
    });
    expect(await anna.adds({ ...staleClose.request, nextHead: staleNextHead })).toBe("not-next");
    expect(theStore().shares.share(pred6.share)?.overAt).toBeUndefined();
    // Re-reconciling and closing with the current `nextHead` succeeds cleanly.
    const freshNextHead = { place: next6.last.place as never, entry: next6.last.entry };
    expect(await anna.adds({ ...staleClose.request, nextHead: freshNextHead })).toBe("done");
    expect(theStore().shares.share(pred6.share)?.overAt).toBe(clock.now);
  });

  test("is two thousand that somebody is in, and ten thousand books of one owner", async () => {
    const shares = open();
    const { anna, ben, cara, share } = await three(shares);
    const books = `INSERT INTO shared_books
      (share_id, owner_id, book, place, last, key_number, begun_at, changed_at, over_at)
      ${COUNT} WHERE n < ?) SELECT ? || n, ?, '{}', 1, 'x', 1, 1, 1, ? FROM counted`;
    write(books, 1_999, "other ", cara.accountId, null as never);
    write(
      `INSERT INTO shared_people (share_id, person, account_id, may, since)
       SELECT share_id, 1, ?, 'view', 1 FROM shared_books WHERE owner_id = ?`,
      ben.accountId,
      cara.accountId,
    );
    const next = await anna.begins();
    const gives = says.give(1, "view", [ben.first.card]);
    expect(await anna.says(next, gives)).toBe("too-many");
    expect(await anna.says(share, says.end(1), says.key)).toBe("done");
    // Now that he is out of that one, nobody knows whose these cards are.
    expect(await anna.says(next, gives)).toBe("no-card");
    write(books, 9_998, "over ", anna.accountId, clock.now);
    expect(await anna.says(new TestShare(), says.open([anna.first.card]))).toBe("too-many");
  });

  test("is fifty keys of a guest in a day, and as many of the owner's as they need", async () => {
    const { anna, ben, share } = await three(open());
    const said: string[] = [];
    for (let each = 0; each < 51; each += 1) said.push(await ben.says(share, says.key));
    expect(said.slice(0, 50).every((each) => each === "done")).toBe(true);
    expect(said[50]).toBe("too-many");
    for (let each = 0; each < 51; each += 1) {
      expect(await anna.says(share, says.key)).toBe("done");
    }
    clock.now += DAY;
    expect(await ben.says(share, says.key)).toBe("done");
  });
});

/** The same numbers for the same seed. */
function numbersFrom(seed: number): (most: number) => number {
  let state = seed;
  return (most) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >> 8) % most;
  };
}

describe("whatever people do in whatever order", () => {
  /** What stands beside the book says the same as the book. */
  function agrees(shares: Shares, share: TestShare): void {
    const { shares: records } = theStore();
    const book = records.book(share.share);
    const held = records.share(share.share);
    if (book === undefined || held === undefined) throw new Error("There is no book.");
    expect(book).toEqual(share.book as never);
    expect([held.place, held.last, held.key]).toEqual([book.place, book.last, book.key.number]);
    const db = new Database(join(folder, "data", "connect.sqlite"), { readonly: true });
    const rows = <A>(what: string) =>
      db.query<A, [string]>(`SELECT ${what} WHERE share_id = ?`).all(share.share);
    try {
      const cards = rows<{ card: string; person: number; out_place: number | null }>(
        "* FROM shared_cards",
      );
      const isIn = cards.filter((card) => card.out_place === null);
      const isOver = book.closed !== undefined;
      expect(new Map(isIn.map(({ card, person }) => [card, person]))).toEqual(
        new Map(Object.entries(book.cards).map(([card, { person }]) => [card, person])),
      );
      const people = rows<{ person: number; may: string; out_at: number | null; bytes: number }>(
        "* FROM shared_people",
      );
      expect(people.map(({ may, out_at }) => [may, out_at === null])).toEqual(
        book.people.map(({ isIn: is, may }) => [may, is]),
      );
      const files = rows<{ digest: string; name: string; bytes: number; is_named: number }>(
        "* FROM shared_files",
      );
      const named = files.filter((file) => file.is_named === 1).map(({ digest }) => digest);
      expect(new Set(named)).toEqual(new Set(sharedFilesKept(book).keys()));
      const entries = rows<{ text: string; signature: string }>("* FROM shared_entries");
      expect(entries).toHaveLength(book.place);
      const sum = (each: ReadonlyArray<number>) => each.reduce((all, one) => all + one, 0);
      const bytes =
        sum(entries.map(({ signature, text }) => text.length + signature.length)) +
        sum(files.map((file) => file.bytes));
      expect([held.bytes, sum(people.map((person) => person.bytes))]).toEqual([bytes, bytes]);
      const at = join(folder, "data", "shares", share.share);
      const there = existsSync(at) ? readdirSync(at) : [];
      expect(there.sort()).toEqual(files.map(({ name }) => name).sort());
      for (const { card, out_place: outPlace } of cards) {
        const keys = records.sealsFor(share.share, card).map(({ seal }) => seal.key);
        const isGiven = outPlace === null && !isOver;
        expect([keys.length > 0, keys.every((key) => key === book.key.number)]).toEqual([
          isGiven,
          true,
        ]);
      }
    } finally {
      db.close();
    }
    expect(shares).toBeDefined();
  }

  test("everybody reads the same book, and what stands beside it agrees", async () => {
    const done = new Map<string, number>();
    for (let seed = 1; seed <= 12; seed += 1) {
      const shares = open({ at: "data" });
      const next = numbersFrom(seed * 7_919);
      const [anna, ...guests] = ["anna", "ben", "cara", "dora"].map(
        (name) => new Somebody(shares, `${name}-${String(seed)}`, 2),
      );
      if (anna === undefined) throw new Error("Nobody.");
      const share = await anna.begins();
      for (let step = 0; step < 60 && share.book?.closed === undefined; step += 1) {
        const guest = guests[next(guests.length)] ?? anna;
        const who = next(2) === 0 ? anna : guest;
        const computer = who.at(next(who.computers.length));
        const person = 1 + next(share.book?.people.length ?? 1);
        const own = who.computers.map(({ card }) => card);
        const card = own[next(own.length)] ?? computer.card;
        const may = next(2) === 0 ? ("view" as const) : ("edit" as const);
        const file = sharedFile(4_096 + next(3) * 4_096);
        clock.now += 1_000;
        const acts: Readonly<Record<string, () => Promise<string>>> = {
          version: () => who.writes(share, file, computer),
          "version with a key": async () => {
            await who.sends(share, file, computer);
            return who.saysOn(computer, share, says.key, says.version(file));
          },
          key: () => who.saysOn(computer, share, says.key),
          right: () => who.saysOn(computer, share, says.right(person, may)),
          end: () => who.saysOn(computer, share, says.end(person)),
          left: () => who.saysOn(computer, share, says.left),
          drop: () => who.saysOn(computer, share, says.drop(card)),
          admit: () => who.saysOn(computer, share, says.admit(card)),
          give: async () => {
            const [name, answer] = [randomName(), lockedNote()];
            if (anna.invites(share, name) !== "done") return "no invitation";
            if (guest.answers(name, answer) !== "done") return "no answer";
            const cards = guest.computers.map((each) => each.card);
            return anna.says(share, says.give(anna.next(share), may, cards, answer));
          },
          close: () => (next(12) === 0 ? who.says(share, says.close) : Promise.resolve("not now")),
        };
        const names = Object.keys(acts);
        const name = names[next(names.length)] ?? "";
        const said = (await acts[name]?.()) ?? "";
        const what = `${name}: ${said}`;
        done.set(what, (done.get(what) ?? 0) + 1);
        agrees(shares, share);
      }
      // Each reads it from the start by the same rules, with the signatures.
      for (const who of [anna, ...guests]) {
        const part = who.read(share);
        if (part.status !== "ok") continue;
        let book: SharedBook | undefined;
        for (const { signature, text } of part.entries) {
          const entry = decodeConnectSharedEntry(text);
          const digest = sha256Hex(text);
          const signer = sharedSignerOf({ book, entry, digestOf: sha256Hex });
          expect(
            LIBRARY_KEY_FILE_CRYPTO.holds(signer?.signs ?? "", sharedEntryText(digest), signature),
          ).toBe(true);
          const step = takeSharedEntry({ book, entry, digest, digestOf: sha256Hex });
          if (step.kind === "refused") throw new Error(step.because);
          book = step.book;
        }
        expect([book?.place, book?.last]).toEqual([part.place, part.last]);
      }
    }
    // The runs come to all of them, with a yes and with a no.
    for (const each of ["version", "key", "right", "end", "left", "drop", "admit", "give"]) {
      expect([each, done.has(`${each}: done`)]).toEqual([each, true]);
    }
    expect([...done.keys()].filter((each) => !each.endsWith(": done")).length).toBeGreaterThan(12);
  });
});

describe("whoever runs the service", () => {
  const admin = (...words: ReadonlyArray<string>) => runAdmin(words, theStore());

  test("turns sharing on, sees how much there is, and ends one by its name", async () => {
    const shares = open({ takes: false });
    expect(admin("sharing").message).toContain("Sharing is off");
    expect(admin("sharing", "on").message).toContain("Sharing is on");
    const { anna, ben, share } = await three(shares);
    const now = admin("sharing").message;
    expect(now).toContain("1 share is open. 1 MB in 1 file count as their owners' room.");
    expect(admin("allowance", "anna@example.com").message).toContain(
      "anna@example.com uses 1 MB and shares with 2 people, and may have:",
    );
    expect(admin("sharing", "maybe").code).toBe(2);
    expect(admin("stop-share", "that one")).toMatchObject({ code: 2 });
    expect(admin("stop-share", randomName())).toMatchObject({ code: 1 });
    expect(admin("stop-share", share.share)).toMatchObject({ code: 0 });
    expect(filesOf(share)).toBe(0);
    expect(admin("stop-share", share.share)).toMatchObject({ code: 1 });
    for (const who of [anna, ben]) expect(who.hears(share)).toMatchObject({ stopped: true });
    expect(admin("sharing", "off").message).toContain("0 shares are open.");
  });

  test("can give everybody a copy of what is kept, without a word of anybody else", async () => {
    const shares = open();
    const { anna, ben, share } = await three(shares);
    const name = randomName();
    anna.invites(share, name);
    const his = await ben.begins();
    const copy = (who: Somebody) =>
      copyOf(theStore(), who.person.email, { at: clock.now, where: "this service" });
    expect(copy(ben)["sharing"]).toMatchObject({
      computers: ben.computers.map(({ card }) => ({ card: card.name })),
      shares: [
        { share: share.share, youAre: "somebody it is shared with", youMay: "edit" },
        { share: his.share, youAre: "who shares it" },
      ],
    });
    expect(copy(anna)["sharing"]).toMatchObject({
      shares: [{ share: share.share }],
      invitationsYouMade: [{ invitation: name, share: share.share }],
    });
    const text = JSON.stringify(copy(ben));
    for (const other of ["anna@example.com", "cara@example.com", anna.accountId]) {
      expect(text).not.toContain(other);
    }
  });
});
