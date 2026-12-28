import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAdmin } from "./adminCli.ts";
import {
  type Allowance,
  type AllowanceNumber,
  GB,
  MB,
  readDay,
  readMost,
  typeMost,
} from "./allowances.ts";
import { registration, testKey } from "./connect.test-support.ts";
import { ConnectStore } from "./store.ts";

const ME = "me@example.com";
const BEN = "ben@example.org";
const START = Date.parse("2026-12-28T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const STANDARD: Allowance = { room: GB, links: 100, "link-days": Infinity };

let folder = "";
let store: ConnectStore | undefined;
let now = START;

afterEach(() => {
  store?.close();
  store = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
});

function open(): ConnectStore {
  if (folder === "") folder = mkdtempSync(join(tmpdir(), "octant-allowances-"));
  store = new ConnectStore(folder, () => now);
  return store;
}
/** Signs somebody in, which makes the account. */
function account(held: ConnectStore, email: string): string {
  held.addAddress(email);
  const by = "email" as const;
  const entry = held.signIn({ email, registration: registration(testKey(), "computer"), by });
  if (entry === undefined) throw new Error("Not signed in.");
  return entry.accountId;
}
const admin = (held: ConnectStore, words: string) => runAdmin(words.split(" "), held);

describe("a number as it is typed", () => {
  test.each<[AllowanceNumber, string, number | undefined, string?]>([
    ["room", "5", 5 * GB, "5 GB"],
    ["room", " 0.5 ", 512 * MB, "512 MB"],
    ["room", "100MB", 100 * MB, "100 MB"],
    ["room", "1.5 gb", 1_536 * MB, "1.5 GB"],
    ["room", "None", Infinity, "none"],
    ["room", "0", undefined],
    ["room", "-1", undefined],
    ["room", "5 TB", undefined],
    ["room", "0.0001 MB", undefined],
    ["room", "", undefined],
    ["links", "100", 100, "100"],
    ["links", "none", Infinity, "none"],
    ["links", "0", undefined],
    ["links", "1.5", undefined],
    ["links", "5 GB", undefined],
    ["link-days", "365", 365, "365"],
    ["link-days", "1000000", undefined],
  ])("%s %p", (number, typed, most, again = "") => {
    expect(readMost(number, typed)).toBe(most as number);
    if (most === undefined) return;
    expect(typeMost(number, most)).toBe(again);
    expect(readMost(number, again)).toBe(most);
  });

  test("a day is one of the calendar", () => {
    expect(readDay(" 2028-02-29 ")).toBe("2028-02-29");
    for (const typed of ["2027-02-29", "2027-13-01", "27-01-01", "2027-1-1", "tomorrow", ""]) {
      expect(readDay(typed)).toBeUndefined();
    }
  });
});

describe("what an account may have", () => {
  test("is the standard, unless it has a number of its own, through its last day", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    expect(held.allowances.of(me)).toEqual(STANDARD);
    held.allowances.setStandard({ room: 100 * MB });
    held.allowances.setStandard({ links: 5 });
    held.allowances.setOwn(ben, "room", { most: 25 * GB, lastDay: "2026-12-29" });
    held.allowances.setOwn(ben, "links", { most: Infinity, lastDay: undefined });
    expect(held.allowances.of(me)).toEqual({ ...STANDARD, room: 100 * MB, links: 5 });
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, room: 25 * GB, links: Infinity });

    now = Date.parse("2026-12-29T23:59:59.999Z");
    expect(held.allowances.of(ben).room).toBe(25 * GB);
    now += 1;
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, room: 100 * MB, links: Infinity });
    expect([...held.allowances.own(ben).keys()]).toEqual(["links"]);
    held.allowances.setOwn(ben, "links", undefined);
    expect(held.allowances.of(ben)).toEqual(held.allowances.standard());

    // It is on disk, and goes with the account.
    held.allowances.setOwn(ben, "room", { most: GB, lastDay: undefined });
    held.close();
    const again = open();
    expect(again.allowances.of(me).room).toBe(100 * MB);
    expect(again.allowances.of(ben).room).toBe(GB);
    again.deleteAccount(BEN);
    expect(again.allowances.own(ben).size).toBe(0);
    expect(again.allowances.of(account(again, BEN)).room).toBe(100 * MB);
  });

  test("starts from the number that a service from before was given", () => {
    const held = open();
    held.close();
    const db = new Database(join(folder, "connect.sqlite"));
    // It counted a gigabyte as 1,000,000,000 bytes, and some of them did not come out whole.
    const before = 1_000_000_000;
    const rules = JSON.stringify({ takes: true, eachBytes: 5 * before, allBytes: 4.1 * before });
    db.query("INSERT INTO meta (key, value) VALUES ('library', ?)").run(rules);
    db.close();
    const again = open();
    expect(again.allowances.standard()).toEqual({ ...STANDARD, room: 5 * GB });
    expect(again.library.rules()).toMatchObject({ takes: true, allBytes: Math.round(4.1 * GB) });
    again.library.setRules({ takes: false });
    expect(again.library.rules().allBytes).toBe(Math.round(4.1 * GB));
    // Another number alone leaves it where it is, and so does another rule of the library.
    again.allowances.setStandard({ links: 7 });
    again.library.setRules({ allBytes: 60 * GB });
    expect(again.allowances.standard()).toEqual({ ...STANDARD, room: 5 * GB, links: 7 });
    expect(again.library.rules().allBytes).toBe(60 * GB);
    again.allowances.setStandard({ room: Infinity });
    expect(again.allowances.standard().room).toBe(Infinity);
  });

  test("comes back with a backup, except where the account was given numbers since", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    held.allowances.setOwn(me, "room", { most: 25 * GB, lastDay: undefined });
    held.allowances.setOwn(ben, "room", { most: 25 * GB, lastDay: "2027-12-31" });
    held.allowances.setStandard({ room: 100 * MB });
    const copy = join(folder, "copy.sqlite");
    held.backup(copy);
    held.allowances.setOwn(me, "room", undefined);
    held.allowances.setOwn(me, "links", { most: 3, lastDay: undefined });
    held.allowances.setStandard({ room: 200 * MB });
    held.deleteAccount(BEN);
    expect(held.restore(copy).status).toBe("restored");
    // Taking a number back is one of the things that were done since.
    expect(held.allowances.of(me)).toEqual({ ...STANDARD, room: 200 * MB, links: 3 });
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, room: 25 * GB });
  });

  test("a backup's account gets what the one of the same address has now", () => {
    const held = open();
    const copy = join(folder, "copy.sqlite");
    for (const email of [ME, BEN]) {
      held.allowances.setOwn(account(held, email), "room", { most: 25 * GB, lastDay: undefined });
    }
    held.backup(copy);
    // Both begin again, and only one of them is given a number.
    for (const email of [ME, BEN]) held.deleteAccount(email);
    const [me] = [account(held, ME), account(held, BEN)];
    held.allowances.setOwn(me, "links", { most: 3, lastDay: "2027-12-31" });
    expect(held.restore(copy).status).toBe("restored");
    const now = (email: string) => held.allowances.own(held.accountId(email) ?? "");
    expect(held.accountId(ME)).not.toBe(me);
    expect([...now(ME)]).toEqual([["links", { most: 3, lastDay: "2027-12-31" }]]);
    expect([...now(BEN)]).toEqual([]);
  });

  test("a backup from before there were such numbers takes none away", () => {
    const held = open();
    const me = account(held, ME);
    held.allowances.setOwn(me, "links", { most: 3, lastDay: undefined });
    const copy = join(folder, "copy.sqlite");
    held.backup(copy);
    const db = new Database(copy);
    db.exec("DROP TABLE allowances");
    db.close();
    expect(held.restore(copy).status).toBe("restored");
    expect(held.allowances.of(me).links).toBe(3);
  });
});

describe("octant-connect allowance", () => {
  test("shows and sets the standard", () => {
    const held = open();
    expect(admin(held, "allowance").message).toBe(
      [
        "What each account may have, unless it has numbers of its own:",
        "room       1 GB",
        "links      100",
        "link-days  no limit",
      ].join("\n"),
    );
    expect(admin(held, "allowance room 100MB").message).toContain("room       100 MB");
    expect(admin(held, "allowance link-days 30").message).toContain("link-days  30");
    expect(admin(held, "library").message).toContain("Each account may keep 100 MB, and all");
    // The command from before sets the same number.
    admin(held, "library-each 2");
    expect(held.allowances.standard()).toEqual({ room: 2 * GB, links: 100, "link-days": 30 });
    // Only whole bytes can be told to a computer.
    admin(held, "library-each 0.1");
    admin(held, "library-all 10.1");
    expect(held.allowances.standard().room).toBe(Math.round(0.1 * GB));
    expect(held.library.rules().allBytes).toBe(Math.round(10.1 * GB));
    admin(held, "allowance room none");
    expect(admin(held, "library").message).toContain("as much as there is room for, and all of");
  });

  test("shows and sets one account's own", () => {
    const held = open();
    const ben = account(held, BEN);
    const set = admin(held, `allowance Ben@Example.org room 25 --until 2027-12-31`);
    expect(set).toEqual({
      code: 0,
      message: [
        `${BEN} uses 0 MB, and may have:`,
        "room       25 GB, until 2027-12-31",
        "links      100, the standard",
        "link-days  no limit, the standard",
      ].join("\n"),
    });
    expect(admin(held, `allowance ${BEN}`)).toEqual(set);
    expect(admin(held, `allowance ${BEN} links none`).message).toContain("links      no limit\n");
    expect(admin(held, `allowance ${BEN} room standard`).message).toContain(
      "room       1 GB, the standard",
    );
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, links: Infinity });
  });

  test("changes nothing when it cannot be read or is about nobody", () => {
    const held = open();
    const ben = account(held, BEN);
    held.addAddress(ME);
    const yesterday = new Date(START - DAY).toISOString().slice(0, 10);
    for (const [words, code, says] of [
      ["allowance room", 2, "Octant Connect, on the server"],
      ["allowance people 5", 2, "Octant Connect, on the server"],
      ["allowance room 5 6", 2, "Octant Connect, on the server"],
      ["allowance room much", 2, "an amount such as 100MB"],
      ["allowance links 0", 2, "a whole number"],
      ["allowance room standard", 2, "the number you set here"],
      ["allowance room 5 --until 2027-12-31", 2, "no last day"],
      [`allowance ${BEN} room standard --until 2027-12-31`, 2, "no last day"],
      [`allowance ${BEN} room 5 --until`, 2, "Octant Connect, on the server"],
      [`allowance ${BEN} room 5 --until 2027-02-30`, 2, "a day such as"],
      [`allowance ${BEN} room 5 --until ${yesterday}`, 2, "has gone by"],
      [`allowance ${BEN} room 5 --until 2027-12-31 more`, 2, "Octant Connect, on the server"],
      ["allowance @ room 5", 2, "not an email address"],
      ["allowance nobody@example.com", 1, "has no account"],
      [`allowance ${ME} room 5`, 1, "has not signed in yet"],
    ] as const) {
      const said = admin(held, words);
      expect([words, said.code]).toEqual([words, code]);
      expect(said.message).toContain(says);
    }
    expect(held.allowances.standard()).toEqual(STANDARD);
    expect(held.allowances.own(ben).size).toBe(0);
  });
});
