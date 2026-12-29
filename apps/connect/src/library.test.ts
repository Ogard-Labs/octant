import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ConnectLibrarySentKind,
  decodeConnectLibraryParts,
  decodeConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type { ConnectRole } from "@octant/contracts/octant-connect";
import {
  connectCircleEntryText,
  nextConnectCircleEntry,
} from "@octant/domain/octant-connect-circle";
import {
  CONNECT_LEAVING_MS,
  connectShareEndPayload,
  connectShareMarkPayload,
} from "@octant/domain/octant-connect-policy";
import { Circles } from "./circles.ts";
import {
  computerMember,
  registration,
  signText,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import { KeptRoom } from "./keptRoom.ts";
import { hmacBase64Url, sha256Hex } from "./keys.ts";
import { Leaving } from "./leaving.ts";
import { Library, LIBRARY_ORDER_MS, type LibraryProof } from "./library.ts";
import {
  lockedFile,
  rowsAreOver,
  testCode,
  TestRow,
  type TestStanding,
} from "./library.test-support.ts";
import { runAdmin } from "./adminCli.ts";
import { GB } from "./allowances.ts";
import type { Mail } from "./mail.ts";
import { ConnectStore, type StoredEntry } from "./store.ts";
import { Tally } from "./tally.ts";

setDefaultTimeout(30_000);

const ME = "me@example.com";
const START = Date.parse("2026-12-22T08:00:00.000Z");
let now = START;
let folder = "";
let store: ConnectStore | undefined;
let told: string[] = [];

afterEach(() => {
  store?.close();
  store = undefined;
  rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  told = [];
});

const theStore = (): ConnectStore => {
  if (store === undefined) throw new Error("Not opened.");
  return store;
};

function open(takes = true): Library {
  if (folder === "") folder = mkdtempSync(join(tmpdir(), "octant-library-"));
  store = new ConnectStore(folder, () => now);
  store.addAddress(ME);
  store.addAddress("other@example.com");
  store.library.setRules({ takes });
  const room = new KeptRoom(store);
  return new Library({ store, room, changed: (accountId) => told.push(accountId) });
}

let hosts = 0;
interface Computer {
  readonly identity: TestKey;
  readonly member: ReturnType<typeof computerMember>;
  readonly entryId: string;
}

/** Signs a computer in, which says who it is and is on no list yet. */
function computer(email = ME, identity = testKey(), role: ConnectRole = "desktop"): Computer {
  hosts += 1;
  const hostId = decodeStableHostId(`11111111-1111-4111-8111-${String(hosts).padStart(12, "0")}`);
  const by = "email" as const;
  const signedIn = theStore().signIn({
    email,
    registration: registration(testKey(), role),
    by,
  });
  if (signedIn === undefined) throw new Error("Not signed in.");
  theStore().proveComputer(signedIn, { hostId, identityFingerprint: identity.fingerprint });
  return { identity, member: computerMember(identity, hostId), entryId: signedIn.entryId };
}

function signedIn({ entryId }: Computer): StoredEntry {
  const entry = theStore().entry(entryId);
  if (entry === undefined) throw new Error("Signed out.");
  return entry;
}

/** One signed list, written as its computers change it. */
class List {
  readonly entries: ConnectCircleEntry[] = [];
  readonly digests: string[] = [];
  readonly #accountId: string;

  constructor(first: Computer) {
    this.#accountId = signedIn(first).accountId;
    this.change(first, { kind: "start", member: first.member });
  }

  get id(): string {
    return this.digests[0] ?? "";
  }

  change(
    signer: Computer,
    change: Parameters<typeof nextConnectCircleEntry>[0]["change"],
    isWritten = true,
  ): void {
    const by = signer.identity.fingerprint;
    const at = decodeUtcTimestamp(new Date(now).toISOString());
    const next = nextConnectCircleEntry({ circle: { digests: this.digests }, by, change, at });
    const text = connectCircleEntryText(next);
    this.entries.push({
      ...next,
      signature: signText(signer.identity, text),
    } as ConnectCircleEntry);
    this.digests.push(sha256Hex(text));
    if (isWritten) this.stand();
  }

  accept(by: Computer, other: Computer): void {
    this.change(by, { kind: "accept", member: other.member });
  }

  remove(by: Computer, other: Computer): void {
    this.change(by, { kind: "remove", member: other.identity.fingerprint });
  }

  /** Puts it in the place of whichever list stands. */
  stand(): void {
    now += 1;
    const held = theStore().circle(this.#accountId);
    const written = theStore().writeCircle(this.#accountId, held, this);
    if (written !== "written") throw new Error(written);
  }

  /** The last time that a computer was let in. */
  standing({ identity }: Computer): TestStanding {
    const at = this.entries.findLastIndex(
      (entry) => entry.kind !== "remove" && entry.member.publicKey === identity.spki,
    );
    return { identity, list: this.id, digests: [...this.digests], entry: this.digests[at] ?? "" };
  }

  row(who: Computer, statement = 1): TestRow {
    return new TestRow(this.standing(who), statement);
  }
}

async function send(
  library: Library,
  who: Computer,
  row: TestRow | string,
  number: number,
  bytes: Uint8Array,
  kind: ConnectLibrarySentKind = "keys",
): Promise<string> {
  now += 1;
  const sent = { row: typeof row === "string" ? row : row.row, number, kind };
  const may = library.mayAdd(signedIn(who), sent, bytes.byteLength);
  const said = may.status === "may" ? await library.add(signedIn(who), sent, bytes) : may;
  return said.status === "done" ? "done" : said.status === "refused" ? said.kind : said.why;
}

function stateOf(library: Library, who: Computer) {
  const state = library.state(signedIn(who));
  if (state.status !== "ok") throw new Error(state.kind);
  return decodeConnectLibraryState(JSON.parse(JSON.stringify(state)));
}

async function read(library: Library, who: Computer, row: string, after = 0) {
  const found = library.files(signedIn(who), row, after);
  if (found.status === "refused") return found.kind;
  const pieces: Uint8Array[] = [];
  for await (const piece of found.pieces) pieces.push(piece);
  return decodeConnectLibraryParts(Buffer.concat(pieces));
}

const kinds = (parts: Awaited<ReturnType<typeof read>>) =>
  typeof parts === "string" ? parts : parts.map(({ kind, number }) => `${kind} ${String(number)}`);

/** Two computers on one list, where the first gave its keys to the second. */
async function two() {
  const library = open();
  const one = computer();
  const other = computer();
  const list = new List(one);
  list.accept(one, other);
  const row = list.row(one);
  const gives = [list.standing(other).entry];
  expect(await send(library, one, row, 1, row.keys(1, { gives }))).toBe("done");
  expect(await send(library, one, row, 2, lockedFile(), "change")).toBe("done");
  return { library, one, other, list, row };
}

const folderOf = (row: string): string | undefined => {
  const root = join(folder, "library");
  const account = readdirSync(root).find((each) => existsSync(join(root, each, row)));
  return account === undefined ? undefined : join(root, account, row);
};
const namesOnDisk = (row: string): ReadonlyArray<string> => {
  const at = folderOf(row);
  return at === undefined ? [] : readdirSync(at).sort();
};
/** Each begins with the place it is for. */
const filesOnDisk = (row: string) => namesOnDisk(row).map((name) => name.split("-")[0]);

/** Ends a row by name, which may be one that is not here. */
const ends = (library: Library, who: Computer, list: List, rows: ReadonlyArray<string>) =>
  library.end(signedIn(who), rowsAreOver(list.standing(who), rows, now));
const rowNames = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, () => randomUUID());

const isWithoutCodes = ({ codesMade }: { readonly codesMade: ReadonlyMap<string, number> }) =>
  codesMade.size === 0;

describe("a row", () => {
  test("takes its computer's files in order and gives them to every computer that is in", async () => {
    const { library, one, other, row } = await two();
    const change = lockedFile(5120);
    expect(await send(library, one, row, 3, change, "change")).toBe("done");
    const parts = await read(library, other, row.row);
    expect(kinds(parts)).toEqual(["keys 1", "locked 2", "locked 3", "end 3"]);
    expect(typeof parts === "string" ? "" : Buffer.from((parts[2] as never)["bytes"])).toEqual(
      Buffer.from(change),
    );
    expect(kinds(await read(library, other, row.row, 2))).toEqual(["locked 3", "end 3"]);
    expect(kinds(await read(library, other, row.row, 3))).toEqual(["end 3"]);
    const state = stateOf(library, other);
    expect(state).toMatchObject({ takes: true, over: [], space: { files: 3, mostBytes: GB } });
    expect(state.rows).toMatchObject([{ row: row.row, statement: 1, newest: 3, empty: 0 }]);
    expect(new Set(told).size).toBe(1);
  });

  test("answers in parts when there is more than one answer holds", async () => {
    const { library, one, row } = await two();
    const large = lockedFile(3 * 1024 * 1024);
    for (const number of [3, 4, 5]) {
      expect(await send(library, one, row, number, large, "change")).toBe("done");
    }
    expect(kinds(await read(library, one, row.row, 2))).toEqual(["locked 3", "locked 4", "more 4"]);
    expect(kinds(await read(library, one, row.row, 4))).toEqual(["locked 5", "end 5"]);
  });

  test("takes no place twice and leaves none out", async () => {
    const { library, one, row } = await two();
    expect(await send(library, one, row, 2, lockedFile(), "change")).toBe("taken");
    expect(await send(library, one, row, 4, lockedFile(), "change")).toBe("not-next");
    const both = [3, 3].map((number) => send(library, one, row, number, lockedFile(), "change"));
    expect((await Promise.all(both)).toSorted()).toEqual(["done", "taken"]);
  });

  test("begins with a key file whose statement names the entry that let its computer in", async () => {
    const { library, list, one, other } = await two();
    const row = list.row(other);
    expect(await send(library, other, row, 1, lockedFile(), "change")).toBe("not-next");
    expect(await send(library, other, row, 2, row.keys(2))).toBe("not-next");
    // Somebody else's acceptance, signed with a key that is not its own.
    const claims = new TestRow({ ...list.standing(one), identity: other.identity }, 2);
    expect(await send(library, other, claims, 1, claims.keys(1))).toBe("broken");
    expect(await send(library, other, row, 1, row.keys(1))).toBe("done");
    // The number of a statement goes up, so none that was made earlier comes back.
    const earlier = list.row(other);
    expect(await send(library, other, earlier, 1, earlier.keys(1))).toBe("not-next");
    const later = list.row(other, 2);
    expect(await send(library, other, later, 1, later.keys(1))).toBe("done");
  });

  test("takes only what is in the form that such a file has", async () => {
    const { library, list, one, row } = await two();
    for (const size of [4095, 4097, 5000]) {
      expect(await send(library, one, row, 3, lockedFile(size), "change")).toBe("broken");
    }
    const unmarked = Buffer.from(lockedFile());
    unmarked[0] = 0;
    expect(await send(library, one, row, 3, unmarked, "note")).toBe("broken");
    expect(await send(library, one, row, 3, Buffer.from("{}"))).toBe("broken");
    // One that belongs to another place, and one whose list has more on it than is known here.
    expect(await send(library, one, row, 3, row.keys(4))).toBe("broken");
    const ahead = { id: list.id, entries: 9, last: "a".repeat(64) } as never;
    expect(await send(library, one, row, 3, row.keys(3, { change: { list: ahead } }))).toBe(
      "not-next",
    );
    expect(await send(library, one, row, 3, row.keys(3))).toBe("done");
  });

  test("is nobody's but its own computer's to add to", async () => {
    const { library, one, other, list, row } = await two();
    const third = computer();
    list.accept(one, third);
    // It was given no keys, so it has nothing to hand back.
    expect(await send(library, third, row, 3, lockedFile(), "change")).toBe("not-allowed");
    // The other one was. It may, and the row's own computer takes its place back.
    expect(await send(library, other, row, 3, lockedFile(), "change")).toBe("done");
    expect(await send(library, other, row, 3, lockedFile(), "change")).toBe("taken");
    const own = lockedFile(6144);
    expect(await send(library, one, row, 3, own, "change")).toBe("done");
    expect(await send(library, one, row, 3, own, "change")).toBe("taken");
    expect(filesOnDisk(row.row)).toEqual(["1", "2", "3"]);
  });
});

describe("who is asked from", () => {
  test("only a computer that is in on the list that stands", async () => {
    const { library, list, one, other, row } = await two();
    const waits = computer();
    expect(library.state(signedIn(waits))).toMatchObject({ kind: "not-allowed" });
    expect(await read(library, waits, row.row)).toBe("not-allowed");
    list.remove(one, other);
    expect(library.state(signedIn(other))).toMatchObject({ kind: "not-allowed" });
    expect(await send(library, other, list.row(other), 1, list.row(other).keys(1))).toBe(
      "not-allowed",
    );
    const stranger = computer("other@example.com");
    const theirs = new List(stranger);
    expect(stateOf(library, stranger).rows).toEqual([]);
    expect(await read(library, stranger, row.row)).toBe("not-found");
    expect(library.list(signedIn(stranger), list.id)).toMatchObject({ kind: "not-found" });
    expect(library.list(signedIn(stranger), theirs.id)).toMatchObject({ status: "ok" });
    // To them that name is one of their own that never began.
    expect(await send(library, stranger, row, 3, lockedFile(), "change")).toBe("not-next");
  });

  test("somebody who starts the list over sees the rows and can do nothing with them", async () => {
    const { library, list, one, row } = await two();
    const thief = computer();
    const theirs = new List(thief);
    expect(stateOf(library, thief).rows).toHaveLength(1);
    const own = theirs.row(thief);
    expect(await send(library, thief, own, 1, own.keys(1))).toBe("done");
    expect(await send(library, thief, own, 2, lockedFile(), "note")).toBe("done");
    expect(await send(library, thief, row, 3, lockedFile(), "change")).toBe("not-allowed");
    const files = [{ row: row.row, number: 2 }] as never;
    const note = { row: own.row, number: 2 } as never;
    expect(await library.drop(signedIn(thief), { files, note })).toMatchObject({
      kind: "not-allowed",
    });
    const ends = await library.end(
      signedIn(thief),
      rowsAreOver(theirs.standing(thief), [row.row], now),
    );
    expect(ends).toMatchObject({ kind: "not-allowed" });
    // The person puts their own list back, and may clear away what was begun after it.
    list.stand();
    const over = rowsAreOver(list.standing(one), [own.row], now);
    expect(await library.end(signedIn(one), over)).toEqual({ status: "done" });
    expect(stateOf(library, one).rows.map((each) => each.row)).toEqual([row.row as never]);
    // The other way round it does not go, however often the thief's list comes back.
    theirs.stand();
    const back = rowsAreOver(theirs.standing(thief), [row.row], now);
    expect(await library.end(signedIn(thief), back)).toMatchObject({ kind: "not-allowed" });
  });
});

describe("the space", () => {
  test("new versions wait when it is full, and key files and notes still fit", async () => {
    const { library, one, row } = await two();
    theStore().allowances.setStandard({ room: 10_000 });
    expect(await send(library, one, row, 3, lockedFile(8192), "change")).toBe("full");
    expect(await send(library, one, row, 3, lockedFile(8192), "note")).toBe("done");
    expect(await send(library, one, row, 4, row.keys(4))).toBe("done");
    theStore().allowances.setStandard({ room: GB });
    theStore().library.setRules({ allBytes: 10_000 });
    expect(await send(library, one, row, 5, lockedFile(), "change")).toBe("full");
    theStore().library.setRules({ allBytes: GB });
    expect(await send(library, one, row, 5, lockedFile(), "change")).toBe("done");
  });

  test("is the account's own number to the last byte, until the day after its last", async () => {
    const { library, one, row } = await two();
    const { accountId } = signedIn(one);
    const { allowances } = theStore();
    const file = lockedFile(8192);
    const used = theStore().library.space(accountId).bytes;
    const tomorrow = new Date(now + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    allowances.setStandard({ room: used });
    allowances.setOwn(accountId, "room", { most: used + 8191, lastDay: undefined });
    expect(await send(library, one, row, 3, file, "change")).toBe("full");
    allowances.setOwn(accountId, "room", { most: used + 8192, lastDay: tomorrow });
    expect(stateOf(library, one).space).toMatchObject({ bytes: used, mostBytes: used + 8192 });
    expect(await send(library, one, row, 3, file, "change")).toBe("done");
    expect(await send(library, one, row, 4, file, "change")).toBe("full");

    // Without a limit of its own it has what there is for everybody together.
    allowances.setOwn(accountId, "room", { most: Infinity, lastDay: tomorrow });
    theStore().library.setRules({ allBytes: used + 2 * 8192 });
    expect(stateOf(library, one).space.mostBytes).toBe(used + 2 * 8192);
    expect(await send(library, one, row, 4, file, "change")).toBe("done");
    expect(await send(library, one, row, 5, file, "change")).toBe("full");
    theStore().library.setRules({ allBytes: GB });
    expect(await send(library, one, row, 5, file, "change")).toBe("done");

    // The day after, the standard holds again. It is far less than there is, and all of it stays.
    now = Date.parse(`${tomorrow}T00:00:00.000Z`) + 24 * 60 * 60 * 1000;
    const { files } = theStore().library.space(accountId);
    await library.lookOver();
    expect(stateOf(library, one).space).toMatchObject({ files, mostBytes: used });
    expect(await send(library, one, row, 6, file, "change")).toBe("full");
    expect(kinds(await read(library, one, row.row)).at(-1)).toBe("end 5");
    expect(await send(library, one, row, 6, lockedFile(), "note")).toBe("done");
    const dropped = { files: [{ row: row.row, number: 5 }], note: { row: row.row, number: 6 } };
    expect(await library.drop(signedIn(one), dropped as never)).toEqual({ status: "done" });
    expect(stateOf(library, one).space.bytes).toBeGreaterThan(used);
  });

  test("is told in whole bytes, which is all that a computer can read", async () => {
    const { library, one } = await two();
    for (const [typed, most] of [
      ["library-each 0.1", 0.1],
      ["library-all 0.7", 0.1],
      ["library-each 1.2", 0.7],
    ] as const) {
      expect(runAdmin(typed.split(" "), theStore()).code).toBe(0);
      expect(stateOf(library, one).space.mostBytes).toBe(Math.round(most * GB));
    }
  });

  test("is not given to two accounts that send at the same moment", async () => {
    const { library, one, row } = await two();
    const stranger = computer("other@example.com");
    const theirs = new List(stranger).row(stranger);
    expect(await send(library, stranger, theirs, 1, theirs.keys(1))).toBe("done");
    const file = lockedFile(8192);
    const used = theStore().library.spaceOfAll().bytes;
    theStore().library.setRules({ allBytes: used + file.byteLength });
    const both = await Promise.all([
      send(library, one, row, 3, file, "change"),
      send(library, stranger, theirs, 2, file, "change"),
    ]);
    expect(both).toEqual(["done", "full"]);
    expect(theStore().library.spaceOfAll().bytes).toBe(used + file.byteLength);
    // Neither one that was refused nor one that was kept is counted twice from then on.
    theStore().library.setRules({ allBytes: used + 2 * file.byteLength });
    expect(await send(library, stranger, theirs, 2, file, "change")).toBe("done");
  });

  test("what always fits has a limit too", async () => {
    const { library, one, row } = await two();
    theStore().allowances.setStandard({ room: 0 });
    const large = lockedFile(7 * 1024 * 1024);
    expect(await send(library, one, row, 3, large, "note")).toBe("done");
    expect(await send(library, one, row, 4, large, "note")).toBe("full");
    expect(await send(library, one, row, 4, lockedFile(), "note")).toBe("done");
  });

  test("one computer cannot use up what the others need, also not by what it hands back or whom it lets in", async () => {
    const { library, list, one, other, row } = await two();
    theStore().allowances.setStandard({ room: 0 });
    const large = lockedFile(7 * 1024 * 1024);
    // It has a right to the other one's row, and hands back what never was there.
    expect(await send(library, other, row, 10, large, "note")).toBe("done");
    expect(await send(library, other, row, 11, large, "note")).toBe("full");
    let accomplices = 0;
    for (let said = "done"; said === "done" && accomplices < 40; accomplices += 1) {
      const accomplice = computer();
      list.accept(other, accomplice);
      const own = list.row(accomplice);
      said = await send(library, accomplice, own, 1, own.keys(1));
      if (said === "done") said = await send(library, accomplice, own, 2, large, "note");
    }
    expect(accomplices).toBeGreaterThan(20);
    expect(accomplices).toBeLessThan(40);
    expect(await send(library, one, row, 3, large, "note")).toBe("done");
    expect(await send(library, one, row, 4, row.keys(4))).toBe("done");
  });

  test("a computer begins only so many rows", async () => {
    const { library, list, other } = await two();
    for (let statement = 1; statement <= 50; statement += 1) {
      const row = list.row(other, statement);
      expect(await send(library, other, row, 1, row.keys(1))).toBe("done");
    }
    const more = list.row(other, 51);
    expect(await send(library, other, more, 1, more.keys(1))).toBe("full");
    // Ending them all does not give it more.
    const rows = stateOf(library, other).rows.map(({ row }) => row);
    expect(await ends(library, other, list, rows)).toEqual({ status: "done" });
    expect(await send(library, other, more, 1, more.keys(1))).toBe("full");
  });

  test("somebody hands back no file far past the newest", async () => {
    const { library, other, row } = await two();
    expect(await send(library, other, row, 10_003, lockedFile(), "change")).toBe("not-next");
    expect(await send(library, other, row, 10_002, lockedFile(), "change")).toBe("done");
  });

  test("leaves the disk to everything else here when it is nearly full", async () => {
    const { library, one, row } = await two();
    const { disk } = theStore().library;
    const free = (bytes: number) => Object.assign(disk, { free: () => bytes });
    free(1024 * 1024 * 1024);
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("full");
    expect(await send(library, one, row, 3, lockedFile(), "note")).toBe("done");
    free(256 * 1024 * 1024);
    expect(await send(library, one, row, 4, row.keys(4))).toBe("full");
  });

  test("turned off, it takes no new versions, and nothing at all where it never was on", async () => {
    const { library, one, row } = await two();
    theStore().library.setRules({ takes: false });
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("off");
    expect(await send(library, one, row, 3, lockedFile(), "note")).toBe("done");
    expect(await send(library, one, row, 4, row.keys(4))).toBe("done");
    expect(kinds(await read(library, one, row.row, 2))).toEqual(["locked 3", "keys 4", "end 4"]);
    const stranger = computer("other@example.com");
    const begins = new List(stranger).row(stranger);
    expect(await send(library, stranger, begins, 1, begins.keys(1))).toBe("off");
  });

  test("is counted the same as it goes and all over again", async () => {
    const { library, one, other, row } = await two();
    expect(await send(library, other, row, 4, lockedFile(8192), "change")).toBe("done");
    expect(await send(library, one, row, 4, lockedFile(4096), "note")).toBe("done");
    const { accountId } = signedIn(one);
    const { space, neededBytes } = theStore().library;
    const before = space.call(theStore().library, accountId);
    expect(before).toMatchObject({ files: 3, places: 3 });
    const needed = [...neededBytes.call(theStore().library, accountId).values()];
    expect(needed).toEqual([(before.bytes ?? 0) - 4096]);
    expect(stateOf(library, one).rows).toMatchObject([{ newest: 4, empty: 1 }]);
    // Nothing is lost, so looking the disk over changes nothing.
    await library.lookOver();
    expect(theStore().library.space(accountId)).toEqual(before);
  });
});

describe("dropping files", () => {
  test("takes a note of one's own that came after them, and keeps that they were there", async () => {
    const { library, list, one, other, row } = await two();
    const own = list.row(other);
    expect(await send(library, other, own, 1, own.keys(1))).toBe("done");
    const files = [{ row: row.row, number: 2 }] as never;
    const note = { row: own.row, number: 2 } as never;
    expect(await library.drop(signedIn(other), { files, note })).toMatchObject({
      kind: "not-found",
    });
    expect(await send(library, other, own, 2, lockedFile(), "note")).toBe("done");
    // The first one was given no keys to that row, so it has no right to it.
    const theirs = { files: [{ row: own.row, number: 2 }] as never, note };
    expect(await library.drop(signedIn(one), theirs)).toMatchObject({ kind: "not-allowed" });
    const keyFile = { files: [{ row: row.row, number: 1 }] as never, note };
    expect(await library.drop(signedIn(other), keyFile)).toMatchObject({ kind: "not-allowed" });
    expect(await library.drop(signedIn(other), { files, note })).toEqual({ status: "done" });
    expect(await library.drop(signedIn(other), { files, note })).toEqual({ status: "done" });
    expect(kinds(await read(library, one, row.row))).toEqual(["keys 1", "dropped 2", "end 2"]);
    expect(filesOnDisk(row.row)).toEqual(["1"]);
    // Nobody puts it back, not even its own computer.
    expect(await send(library, one, row, 2, lockedFile(), "change")).toBe("taken");
    // One that came after the note is not what it speaks of.
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    const later = { files: [{ row: row.row, number: 3 }] as never, note };
    expect(await library.drop(signedIn(other), later)).toMatchObject({ kind: "not-allowed" });
  });
});

describe("rows that are over", () => {
  test("go for good, by a computer with a right to them", async () => {
    const { library, list, one, other, row } = await two();
    const third = computer();
    list.accept(one, third);
    const by = (who: Computer) => rowsAreOver(list.standing(who), [row.row], now);
    expect(await library.end(signedIn(third), by(third))).toMatchObject({ kind: "not-allowed" });
    const forged = { ...by(other), signature: by(third).signature };
    expect(await library.end(signedIn(third), forged)).toMatchObject({ kind: "bad-proof" });
    const said = by(other);
    // Any computer that is in may hand in what another signed.
    expect(await library.end(signedIn(third), said)).toEqual({ status: "done" });
    expect(stateOf(library, one)).toMatchObject({ rows: [], over: [said], space: { bytes: 0 } });
    expect(filesOnDisk(row.row)).toEqual([]);
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("over");
    expect(await send(library, one, row, 1, row.keys(1))).toBe("over");
    const again = list.row(one);
    expect(await send(library, one, again, 1, again.keys(1))).toBe("not-next");
    const next = list.row(one, 2);
    expect(await send(library, one, next, 1, next.keys(1))).toBe("done");
  });

  test("one account says nothing about the rows of another", async () => {
    const { library, list, one, row } = await two();
    const stranger = computer("other@example.com");
    const theirs = new List(stranger);
    const next = list.row(one, 2);
    expect(await ends(library, stranger, theirs, [next.row, row.row])).toEqual({ status: "done" });
    expect(await send(library, one, next, 1, next.keys(1))).toBe("done");
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    // A name that somebody else has here already is as good as any other.
    const same = theirs.row(stranger);
    expect(await send(library, stranger, same, 1, same.keys(1))).toBe("done");
    expect(await ends(library, one, list, [same.row])).toEqual({ status: "done" });
    expect(stateOf(library, stranger).rows).toHaveLength(1);
    expect(kinds(await read(library, stranger, same.row))).toEqual(["keys 1", "end 1"]);
  });

  test("an account says only so much of rows that are not here", async () => {
    const { library, list, one, row } = await two();
    const twice = [row.row, row.row];
    expect(await ends(library, one, list, twice)).toMatchObject({ kind: "invalid" });
    const old = rowNames(999);
    expect(await ends(library, one, list, old)).toEqual({ status: "done" });
    const { accountId } = signedIn(one);
    const { bytes } = theStore().library.spaceOfOver(accountId);
    expect(bytes).toBeLessThan(100_000);
    // One that is over already is not kept again.
    expect(await ends(library, one, list, old)).toEqual({ status: "done" });
    expect(theStore().library.spaceOfOver(accountId)).toEqual({ bytes, rows: 999 });
    let said: Awaited<ReturnType<typeof ends>> = { status: "done" };
    let times = 0;
    for (; said.status === "done" && times < 50; times += 1) {
      now += 1;
      said = await ends(library, one, list, [...old, ...rowNames(1)]);
    }
    expect(said).toMatchObject({ kind: "too-many" });
    expect(times).toBeLessThan(20);
    expect(theStore().library.spaceOfOver(accountId).bytes).toBeLessThanOrEqual(1024 * 1024);
    // What is here can still be deleted.
    expect(await ends(library, one, list, [row.row])).toEqual({ status: "done" });
    expect(stateOf(library, one).rows).toEqual([]);
  });

  test("a computer that is in clears away what one left behind that is off the list", async () => {
    const { library, list, one, other, row } = await two();
    const accomplice = computer();
    list.accept(other, accomplice);
    const own = list.row(accomplice);
    expect(await send(library, accomplice, own, 1, own.keys(1))).toBe("done");
    // It gave its keys to nobody, so nobody else has a right to it while it is in.
    expect(await ends(library, one, list, [own.row])).toMatchObject({ kind: "not-allowed" });
    list.remove(one, accomplice);
    expect(await ends(library, one, list, [own.row])).toEqual({ status: "done" });
    // On another list that is no reason: whoever starts one can take anybody off it.
    const thief = computer();
    const theirs = new List(thief);
    theirs.accept(thief, one);
    theirs.remove(thief, one);
    expect(await ends(library, thief, theirs, [row.row])).toMatchObject({ kind: "not-allowed" });
  });

  test("a list that was put aside again takes no right from anybody", async () => {
    const { library, list: earlier, one, row } = await two();
    now += 1000;
    const list = new List(one);
    const own = list.row(one);
    expect(await send(library, one, own, 1, own.keys(1))).toBe("done");
    expect(await send(library, one, own, 2, lockedFile(), "note")).toBe("done");
    // Somebody in the person's mail starts another, lets the computer in there and takes it off.
    const thief = computer();
    const theirs = new List(thief);
    theirs.accept(thief, one);
    theirs.remove(thief, one);
    list.stand();
    const files = [{ row: row.row, number: 2 }] as never;
    const note = { row: own.row, number: 2 } as never;
    expect(await library.drop(signedIn(one), { files, note })).toEqual({ status: "done" });
    expect(await ends(library, one, list, [row.row])).toEqual({ status: "done" });
    expect(earlier.id).not.toBe(list.id);
  });

  test("nothing counts that a computer signed before another took it off", async () => {
    const { library, list, one, other, row } = await two();
    const said = rowsAreOver(list.standing(other), [row.row], now);
    list.remove(one, other);
    expect(await library.end(signedIn(one), said)).toMatchObject({ kind: "not-allowed" });
  });
});

describe("everything, ordered without a computer", () => {
  test("goes after seven days, unless a computer with a right to it stops it", async () => {
    const { library, list, one, row } = await two();
    const thief = computer();
    const asks = signedIn(thief);
    expect(library.order(asks, undefined)).toMatchObject({ kind: "not-allowed" });
    const byThief = { passkeyAddedBy: thief.identity.fingerprint };
    expect(library.order(asks, byThief)).toMatchObject({ kind: "not-allowed" });
    const own = { passkeyAddedBy: one.identity.fingerprint };
    expect(library.order(asks, own)).toEqual({
      status: "ordered",
      at: now + LIBRARY_ORDER_MS,
      isNew: true,
    });
    const goesAt = new Date(now + LIBRARY_ORDER_MS).toISOString();
    expect(stateOf(library, one).goesAt as string).toBe(goesAt);
    now += 1000;
    expect(library.order(asks, "server")).toMatchObject({ isNew: false });
    expect(stateOf(library, one).goesAt as string).toBe(goesAt);
    expect(library.takeBackOrder(asks)).toMatchObject({ kind: "not-allowed" });
    // Even once somebody started the list over, and its own sign-in waits.
    new List(thief);
    expect(library.takeBackOrder(signedIn(one))).toEqual({ status: "done" });
    now += LIBRARY_ORDER_MS;
    await library.sweep();
    list.stand();
    expect(stateOf(library, one).rows).toHaveLength(1);

    expect(library.order(asks, "server")).toMatchObject({ isNew: true });
    now += LIBRARY_ORDER_MS - 1;
    const next = list.row(one, 2);
    expect(await send(library, one, next, 1, next.keys(1))).toBe("done");
    await library.sweep();
    // What was begun after it was ordered stays.
    expect(stateOf(library, one).rows.map((each) => each.row)).toEqual([next.row as never]);
    expect(filesOnDisk(row.row)).toEqual([]);
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("over");
  });
});

describe("the account itself", () => {
  const SHARE = {
    origin: "https://share.example.com",
    reachedAt: "http://share:4100",
    passKey: "k".repeat(43),
  };
  /** Who showed who the person is, and by what. */
  let proofs = new Map<string, LibraryProof>();
  let mails: Mail[] = [];
  /** What the share service was asked, and whether it answers. */
  let asked: Array<{ readonly url: string; readonly body: Record<string, unknown> }> = [];
  let isShareThere = true;
  let tally = new Tally(() => now);

  afterEach(() => {
    proofs = new Map();
    mails = [];
    asked = [];
    isShareThere = true;
  });

  function leavingFrom(library: Library): Leaving {
    const store = theStore();
    const clock = () => now;
    tally = new Tally(clock);
    const proves = (entryId: string) => proofs.has(entryId);
    return new Leaving({
      store,
      library,
      circles: new Circles({
        store,
        clock,
        changed: () => {},
        proves,
        tellWaysIn: () => {},
        tellStays: () => {},
      }),
      signIn: {
        proves,
        proofOf: (entryId) => proofs.get(entryId),
        mail: async (_what, mail) => mails.push(mail) > 0,
      },
      relay: { sweep: () => {} },
      tally,
      clock,
      address: () => "https://connect.example.com",
      share: SHARE,
      fetch: async (url, init) => {
        if (!isShareThere) throw new Error("It is away.");
        asked.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return Response.json({ ended: 1 });
      },
    });
  }

  /** A phone, which is known by the key it signed in with. */
  function phone(): {
    readonly entryId: string;
    readonly member: { role: "device"; publicKey: string };
  } {
    const key = testKey();
    const by = "email" as const;
    const entry = theStore().signIn({ email: ME, registration: registration(key, "device"), by });
    if (entry === undefined) throw new Error("Not signed in.");
    return { entryId: entry.entryId, member: { role: "device", publicKey: key.spki } };
  }
  const entryOf = ({ entryId }: { readonly entryId: string }): StoredEntry => {
    const entry = theStore().entry(entryId);
    if (entry === undefined) throw new Error("Signed out.");
    return entry;
  };

  test("goes at once from a computer that could delete all of it, and later from others", async () => {
    const { library, list, one, other } = await two();
    const leaving = leavingFrom(library);
    const third = computer();
    list.accept(one, third);
    const mobile = phone();
    list.change(one, { kind: "accept", member: mobile.member });
    const windowless = computer(ME, testKey(), "computer");
    list.accept(one, windowless);
    const waits = computer();
    const may = (who: { readonly entryId: string }) => leaving.may(entryOf(who));
    // Its own row, and one that it was given the keys of.
    expect([may(one), may(other)]).toEqual(["now", "now"]);
    // They were there all along, and have no right to that row.
    expect([may(third), may(mobile)]).toEqual(["later", "later"]);
    expect([may(windowless), may(waits)]).toEqual(["no", "no"]);
    // Nobody is given more than was asked for, or sooner.
    expect(await leaving.leave(entryOf(third), { when: "now" })).toBe("not-allowed");
    expect(await leaving.leave(entryOf(waits), { when: "later" })).toBe("not-allowed");
    expect(theStore().hasAccount(ME)).toBe(true);
    expect(mails).toEqual([]);

    expect(await leaving.leave(entryOf(one), { when: "now" })).toBeUndefined();
    expect(theStore().hasAccount(ME)).toBe(false);
    expect(theStore().isListed(ME)).toBe(false);
    expect(theStore().entry(one.entryId)).toBeUndefined();
    expect(readdirSync(join(folder, "library"))).toEqual([]);
    expect(mails.map(({ subject, to }) => [to, subject])).toEqual([
      [ME, "Your Octant Connect account is deleted"],
    ]);
  });

  test("cannot be ended by somebody in the person's mail while anything of theirs is there", async () => {
    const { library, list, one } = await two();
    const leaving = leavingFrom(library);
    const thief = computer();
    const theirs = new List(thief);
    expect(leaving.may(entryOf(thief))).toBe("no");
    // Not by letting the person's own computer in there and taking it off again either.
    theirs.accept(thief, one);
    theirs.remove(thief, one);
    expect(leaving.may(entryOf(thief))).toBe("no");
    list.stand();
    expect(leaving.may(entryOf(thief))).toBe("no");
    expect(leaving.may(entryOf(one))).toBe("now");
    // Links count as much as the library does.
    const row = list.row(one);
    expect(await ends(library, one, list, [row.row])).toBeDefined();
    const other = computer("other@example.com");
    const own = new List(other);
    theStore().departures.noteLink(entryOf(other).accountId, own.id, now + 1000);
    const later = computer("other@example.com");
    new List(later);
    expect(leaving.may(entryOf(later))).toBe("no");
    // Until the last of them can have ended.
    now += 2000;
    expect(leaving.may(entryOf(later))).toBe("now");
  });

  test("is what a computer had a say in until another took it off", async () => {
    const { library, list, one, other } = await two();
    const leaving = leavingFrom(library);
    const third = computer();
    list.accept(one, third);
    proofs.set(phone().entryId, "server");
    expect(await leaving.leave(entryOf(third), { when: "later" })).toBeUndefined();
    // One that signed itself out goes on having it, also while its next sign-in waits.
    list.remove(other, other);
    expect(leaving.may(entryOf(other))).toBe("no");
    expect(leaving.mayKeep(entryOf(other))).toBe(true);
    list.remove(one, third);
    expect(leaving.mayKeep(entryOf(third))).toBe(false);
    expect(leaving.keep(entryOf(third))).toBe("not-allowed");
    expect(leaving.keep(entryOf(other))).toBeUndefined();
    expect(leaving.keep(entryOf(other))).toBe("not-found");
  });

  test("goes after seven days when somebody who counts as the person asks, unless it is stopped", async () => {
    const { library, one } = await two();
    const leaving = leavingFrom(library);
    const thief = computer();
    const asks = phone();
    expect(leaving.may(entryOf(asks))).toBe("no");
    // A passkey says as much as the computer that added it could do.
    proofs.set(asks.entryId, { passkeyAddedBy: thief.identity.fingerprint });
    expect(leaving.may(entryOf(asks))).toBe("no");
    proofs.set(asks.entryId, { passkeyAddedBy: one.identity.fingerprint });
    expect(leaving.may(entryOf(asks))).toBe("later");
    proofs.set(asks.entryId, "server");
    expect(await leaving.leave(entryOf(asks), { when: "now" })).toBe("not-allowed");
    expect(await leaving.leave(entryOf(asks), { when: "later" })).toBeUndefined();
    const { accountId } = entryOf(asks);
    const { departures } = theStore();
    const goesAt = now + CONNECT_LEAVING_MS;
    expect(departures.order(accountId)?.dueAt).toBe(goesAt);
    // Asking again neither puts it off nor mails the person again.
    now += 1000;
    expect(await leaving.leave(entryOf(asks), { when: "later" })).toBeUndefined();
    expect(departures.order(accountId)?.dueAt).toBe(goesAt);
    expect(mails.map(({ subject }) => subject)).toEqual([
      "Your Octant Connect account will be deleted",
    ]);
    expect(mails[0]?.text).toContain(new Date(goesAt).toISOString().slice(0, 10));
    expect(leaving.keep(entryOf(thief))).toBe("not-allowed");
    expect(leaving.keep(entryOf(one))).toBeUndefined();
    now = goesAt;
    await leaving.sweep();
    expect(theStore().hasAccount(ME)).toBe(true);

    expect(await leaving.leave(entryOf(asks), { when: "later" })).toBeUndefined();
    now += CONNECT_LEAVING_MS - 1;
    await leaving.sweep();
    expect(theStore().hasAccount(ME)).toBe(true);
    now += 1;
    await leaving.sweep();
    expect(theStore().hasAccount(ME)).toBe(false);
    expect(mails.at(-1)?.subject).toBe("Your Octant Connect account is deleted");
  });

  test("waits for an hour after a start, so that whoever found nobody here can still keep it", async () => {
    const { library, one } = await two();
    const asks = phone();
    proofs.set(asks.entryId, "server");
    const { accountId } = entryOf(asks);
    expect(await leavingFrom(library).leave(entryOf(asks), { when: "later" })).toBeUndefined();
    now += 2 * CONNECT_LEAVING_MS;
    const later = leavingFrom(library);
    await later.sweep();
    expect(theStore().hasAccount(ME)).toBe(true);
    now += 60 * 60_000 - 1;
    await later.sweep();
    expect(later.keep(entryOf(one))).toBeUndefined();
    now += 1;
    await later.sweep();
    expect(theStore().hasAccount(ME)).toBe(true);
    theStore().departures.setOrder(accountId, undefined);
    now += CONNECT_LEAVING_MS;
    await later.sweep();
    expect(theStore().hasAccount(ME)).toBe(false);
  });

  test("goes with its list or not at all", async () => {
    const { library, list, one, other } = await two();
    const leaving = leavingFrom(library);
    const store = theStore();
    const { accountId } = entryOf(one);
    const held = store.circlesOf(accountId)[0]?.entries ?? [];
    for (const { identity } of [other, one]) {
      list.change(one, { kind: "remove", member: identity.fingerprint }, false);
    }
    const close = { after: held.length, entries: list.entries.slice(held.length) };
    const { departures } = store;
    const real = departures.noteDeleted.bind(departures);
    departures.noteDeleted = () => {
      throw new Error("The disk is full.");
    };
    await expect(leaving.leave(entryOf(one), { when: "now", close })).rejects.toThrow("full");
    expect(store.circlesOf(accountId)[0]?.entries).toEqual(held);
    expect([leaving.may(entryOf(one)), departures.endedList(list.id)]).toEqual(["now", undefined]);
    departures.noteDeleted = real;
    expect(await leaving.leave(entryOf(one), { when: "now", close })).toBeUndefined();
    expect(store.hasAccount(ME)).toBe(false);
    expect(departures.endedList(list.id)).toHaveLength(held.length + 2);
  });

  test("has its links ended by whoever keeps those, however long that takes", async () => {
    const { library, one } = await two();
    const leaving = leavingFrom(library);
    const { accountId } = entryOf(one);
    const mark = hmacBase64Url(SHARE.passKey, connectShareMarkPayload(accountId));
    isShareThere = false;
    expect(await leaving.leave(entryOf(one), { when: "now" })).toBeUndefined();
    await leaving.sweep();
    expect(tally.problems().map(({ what }) => what)).toEqual([
      "The share service did not end the links of a deleted account yet.",
    ]);
    isShareThere = true;
    // It is left alone for a while after it did not answer.
    now += 60_000;
    await leaving.sweep();
    expect(asked).toEqual([]);
    now += 10 * 60_000;
    await leaving.sweep();
    const [first] = asked;
    expect(first?.url).toBe("http://share:4100/api/v1/accounts/end");
    const { expiresAt, signature } = first?.body ?? {};
    const said = { shareOrigin: SHARE.origin, mark, expiresAt: Number(expiresAt) };
    expect(first?.body).toEqual({ mark, expiresAt, signature });
    expect(signature).toBe(hmacBase64Url(SHARE.passKey, connectShareEndPayload(said)));
    // A pass that was given right before was good for five minutes, and those are over here.
    await leaving.sweep();
    expect(asked).toHaveLength(1);
  });

  test("has them ended again once nobody can hold a pass for one more", async () => {
    const { library, one } = await two();
    const leaving = leavingFrom(library);
    expect(await leaving.leave(entryOf(one), { when: "now" })).toBeUndefined();
    // It was asked for at once, and the answer comes when such a pass is over.
    expect(asked).toHaveLength(1);
    now += 5 * 60_000 + 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await leaving.sweep();
    expect(asked).toHaveLength(2);
    now += 60_000;
    await leaving.sweep();
    expect(asked).toHaveLength(2);
  });

  test("says that its links are not ended yet where that cannot be written down", async () => {
    const { library, one } = await two();
    const leaving = leavingFrom(library);
    theStore().departures.linksEnded = () => {
      throw new Error("The database is closed.");
    };
    expect(await leaving.leave(entryOf(one), { when: "now" })).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tally.problems().map(({ what }) => what)).toEqual([
      "The links of a deleted account could not be ended yet.",
    ]);
  });
});

describe("two things at once", () => {
  test("a file that comes as its row goes is over, and does not bring it back", async () => {
    const { library, list, one, row } = await two();
    const asks = signedIn(computer());
    expect(library.order(asks, "server")).toMatchObject({ isNew: true });
    now += LIBRARY_ORDER_MS;
    const { disk } = theStore().library;
    const write = disk.write.bind(disk);
    let sweeps: Promise<void> | undefined;
    // It is due right after the file's bytes came to the disk.
    Object.assign(disk, {
      write: async (...given: Parameters<typeof write>) => {
        const name = await write(...given);
        sweeps = library.sweep();
        await new Promise((resolve) => setTimeout(resolve, 20));
        return name;
      },
    });
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    await sweeps;
    expect(stateOf(library, one).rows).toEqual([]);
    expect(filesOnDisk(row.row)).toEqual([]);
    expect(await send(library, one, row, 4, lockedFile(), "change")).toBe("over");
    expect(list.id).not.toBe("");
  });
});

describe("a recovery code", () => {
  test("gives a right to what it opens, and none once another was made", async () => {
    const library = open();
    const lost = computer();
    const list = new List(lost);
    const row = list.row(lost);
    const code = testCode();
    expect(await send(library, lost, row, 1, row.keys(1, { makes: code }))).toBe("done");
    expect(await send(library, lost, row, 2, lockedFile(), "change")).toBe("done");

    const found = computer();
    const next = new List(found);
    const own = next.row(found);
    expect(await send(library, found, own, 1, own.keys(1, { typed: code }))).toBe("done");
    const over = rowsAreOver(next.standing(found), [row.row], now);
    expect(await library.end(signedIn(found), over)).toEqual({ status: "done" });
  });

  test("gives none once a computer said more than is kept", async () => {
    const library = open();
    const lost = computer();
    const list = new List(lost);
    const row = list.row(lost);
    const code = testCode();
    expect(await send(library, lost, row, 1, row.keys(1, { makes: code }))).toBe("done");
    const many = (count: number) =>
      Array.from({ length: count }, (): readonly [ReturnType<typeof testCode>, "replaced"] => [
        testCode(),
        "replaced",
      ]);
    const { accountId } = signedIn(lost);
    for (let number = 2; !theStore().library.facts(accountId).every(isWithoutCodes); number += 1) {
      expect(number).toBeLessThan(200);
      expect(await send(library, lost, row, number, row.keys(number, { gone: many(20) }))).toBe(
        "done",
      );
    }
    const found = computer();
    const next = new List(found);
    const own = next.row(found);
    expect(await send(library, found, own, 1, own.keys(1, { typed: code }))).toBe("done");
    expect(await ends(library, found, next, [row.row])).toMatchObject({ kind: "not-allowed" });
  });

  test("that was replaced before it was typed gives none", async () => {
    const library = open();
    const mine = computer();
    const list = new List(mine);
    const row = list.row(mine);
    const [old, fresh] = [testCode(), testCode()];
    expect(await send(library, mine, row, 1, row.keys(1, { makes: old }))).toBe("done");
    const replaced = row.keys(2, { makes: fresh, gone: [[old, "replaced"]] });
    expect(await send(library, mine, row, 2, replaced)).toBe("done");
    const thief = computer();
    const theirs = new List(thief);
    const own = theirs.row(thief);
    expect(await send(library, thief, own, 1, own.keys(1, { typed: old }))).toBe("done");
    const over = rowsAreOver(theirs.standing(thief), [row.row], now);
    expect(await library.end(signedIn(thief), over)).toMatchObject({ kind: "not-allowed" });
  });
});

describe("a reader", () => {
  test("that stops in the middle leaves no file open", async () => {
    const { library, one, row } = await two();
    expect(await send(library, one, row, 3, lockedFile(1024 * 1024), "change")).toBe("done");
    const { disk } = theStore().library;
    const pieces = disk.pieces.bind(disk);
    let open = 0;
    Object.assign(disk, {
      pieces: async function* (...given: Parameters<typeof pieces>) {
        open += 1;
        try {
          yield* pieces(...given);
        } finally {
          open -= 1;
        }
      },
    });
    for (let taken = 0; taken < 9; taken += 1) {
      const found = library.files(signedIn(one), row.row, 0);
      if (found.status === "refused") throw new Error(found.kind);
      for (let each = 0; each < taken; each += 1) await found.pieces.next();
      await found.pieces.return(undefined);
      expect(open).toBe(0);
    }
  });

  test("is not told that a file is missing that cannot be read just now", async () => {
    const { library, one, row } = await two();
    const [, second = ""] = namesOnDisk(row.row);
    const path = join(folderOf(row.row) ?? "", second);
    chmodSync(path, 0o000);
    try {
      expect(await read(library, one, row.row).catch(() => "cut off")).toBe("cut off");
    } finally {
      chmodSync(path, 0o600);
    }
  });
});

describe("the disk", () => {
  test("a lost file is an empty place that its computer fills again, and what nobody names goes", async () => {
    const { library, one, other, row } = await two();
    const path = folderOf(row.row) ?? "";
    rmSync(join(path, namesOnDisk(row.row)[1] ?? ""));
    writeFileSync(join(path, "left.part"), "halfway");
    writeFileSync(join(path, "9-0"), "nobody knows this one");
    expect(kinds(await read(library, other, row.row))).toEqual(["keys 1", "end 2"]);
    // It came just now, so it may be a backup that somebody is putting back.
    await library.lookOver();
    expect(filesOnDisk(row.row)).toEqual(["1", "9", "left.part"]);
    await library.lookOver(0);
    expect(filesOnDisk(row.row)).toEqual(["1"]);
    expect(stateOf(library, one).rows).toMatchObject([{ newest: 1, empty: 0 }]);
    expect(await send(library, one, row, 2, lockedFile(), "change")).toBe("done");
    expect(filesOnDisk(row.row)).toEqual(["1", "2"]);
  });

  test("never writes to a file twice, so that a backup has what is there", async () => {
    const { library, one, other, row } = await two();
    expect(await send(library, other, row, 3, lockedFile(), "change")).toBe("done");
    const [, , handedBack = ""] = namesOnDisk(row.row);
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    const [, , own = ""] = namesOnDisk(row.row);
    expect(own).not.toBe(handedBack);
    rmSync(join(folderOf(row.row) ?? "", own));
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    expect(namesOnDisk(row.row)).toHaveLength(3);
    expect(namesOnDisk(row.row)).not.toContain(own);
  });

  test("that does not answer has not lost anything", async () => {
    const { library, one, row } = await two();
    const path = folderOf(row.row) ?? "";
    chmodSync(path, 0o000);
    try {
      // What another account lost is found all the same.
      const stranger = computer("other@example.com");
      const theirs = new List(stranger).row(stranger);
      expect(await send(library, stranger, theirs, 1, theirs.keys(1))).toBe("done");
      rmSync(folderOf(theirs.row) ?? "", { recursive: true });
      expect(await library.lookOver().catch(() => "failed")).toBe("failed");
      expect(stateOf(library, stranger).rows).toMatchObject([{ newest: 0 }]);
      expect(stateOf(library, one).rows).toMatchObject([{ newest: 2, empty: 0 }]);
    } finally {
      chmodSync(path, 0o700);
    }
    await library.lookOver();
    expect(kinds(await read(library, one, row.row))).toEqual(["keys 1", "locked 2", "end 2"]);
  });

  test("keeps nothing of an account that is deleted while a file is on its way", async () => {
    const { library, one, row } = await two();
    const adds = send(library, one, row, 3, lockedFile(), "change");
    await Promise.resolve();
    expect(theStore().deleteAccount(ME)).toBe(true);
    expect(await adds).toBe("not-allowed");
    expect(readdirSync(join(folder, "library"))).toEqual([]);
  });

  test("deleting the account takes its files along", async () => {
    const { library, row } = await two();
    expect(filesOnDisk(row.row)).toHaveLength(2);
    expect(theStore().deleteAccount(ME)).toBe(true);
    expect(readdirSync(join(folder, "library"))).toEqual([]);
    await library.lookOver();
  });
});

describe("a restore", () => {
  test("puts what is here and what the backup has together", async () => {
    const { library, list, one, other, row } = await two();
    const own = list.row(other);
    expect(await send(library, other, own, 1, own.keys(1))).toBe("done");
    expect(await send(library, other, own, 2, lockedFile(), "note")).toBe("done");
    const backup = join(folder, "backup.sqlite");
    theStore().backup(backup);
    // After it: one more file, one dropped, and a row that is over.
    expect(await send(library, one, row, 3, lockedFile(), "change")).toBe("done");
    const files = [{ row: row.row, number: 2 }] as never;
    const note = { row: own.row, number: 2 } as never;
    expect(await library.drop(signedIn(other), { files, note })).toEqual({ status: "done" });
    const said = rowsAreOver(list.standing(other), [own.row], now);
    expect(await library.end(signedIn(other), said)).toEqual({ status: "done" });

    expect(theStore().restore(backup)).toMatchObject({ status: "restored" });
    const again = computer(ME, one.identity);
    expect(kinds(await read(library, again, row.row))).toEqual([
      "keys 1",
      "dropped 2",
      "locked 3",
      "end 3",
    ]);
    expect(stateOf(library, again)).toMatchObject({ over: [said], rows: [{ newest: 3 }] });
  });

  test("keeps the library of somebody who came after the backup, and lets nobody in by it", async () => {
    const library = open();
    // An account that was deleted since, and made anew by the same person.
    computer();
    const backup = join(folder, "backup.sqlite");
    theStore().backup(backup);
    theStore().deleteAccount(ME);
    const later = "later@example.com";
    theStore().addAddress(later);
    const [one, other, without] = [computer(), computer(later), computer("other@example.com")];
    const rows = [one, other].map((who) => new List(who).row(who));
    for (const [at, who] of [one, other].entries()) {
      const row = rows[at];
      if (row === undefined) throw new Error("No row.");
      expect(await send(library, who, row, 1, row.keys(1))).toBe("done");
      expect(await send(library, who, row, 2, lockedFile(), "change")).toBe("done");
    }

    expect(theStore().restore(backup)).toMatchObject({ status: "restored", accounts: 2 });
    for (const each of [one, other, without]) expect(() => signedIn(each)).toThrow("Signed out.");
    expect(theStore().hasAccount("other@example.com")).toBe(false);
    expect(theStore().isListed(later)).toBe(false);
    now += 2 * 60 * 60 * 1000;
    await library.lookOver();
    theStore().addAddress(later);
    for (const [at, email] of [ME, later].entries()) {
      const again = computer(email, [one, other][at]?.identity);
      expect(kinds(await read(library, again, rows[at]?.row ?? ""))).toEqual([
        "keys 1",
        "locked 2",
        "end 2",
      ]);
    }
  });

  test.each([true, false])(
    "on an empty server its files are empty places until somebody hands them back (row known: %p)",
    async (isKnown) => {
      const library = open();
      const [one, other] = [computer(), computer()];
      const list = new List(one);
      list.accept(one, other);
      const row = list.row(one);
      const backup = `${folder}-backup.sqlite`;
      if (!isKnown) theStore().backup(backup);
      const first = row.keys(1, { gives: [list.standing(other).entry] });
      expect(await send(library, one, row, 1, first)).toBe("done");
      expect(await send(library, one, row, 2, lockedFile(), "change")).toBe("done");
      if (isKnown) theStore().backup(backup);
      theStore().close();
      rmSync(folder, { recursive: true, force: true });
      folder = "";
      const fresh = open();
      try {
        expect(theStore().restore(backup)).toMatchObject({ status: "restored" });
      } finally {
        rmSync(backup, { force: true });
      }
      await fresh.lookOver();
      const again = computer(ME, other.identity);
      // Where nothing is known of the row, only its key file says who has a right to it.
      const second = await send(fresh, again, row, 2, lockedFile(), "change");
      expect(second).toBe(isKnown ? "done" : "not-next");
      expect(await send(fresh, again, row, 1, first)).toBe("done");
      if (!isKnown) expect(await send(fresh, again, row, 2, lockedFile(), "change")).toBe("done");
      expect(kinds(await read(fresh, computer(ME, one.identity), row.row))).toEqual([
        "keys 1",
        "locked 2",
        "end 2",
      ]);
    },
  );
});
