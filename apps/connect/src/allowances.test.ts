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
  readPlanName,
  STANDARD_PLAN,
  typeMost,
} from "./allowances.ts";
import { registration, testKey } from "./connect.test-support.ts";
import { ConnectStore } from "./store.ts";

const ME = "me@example.com";
const BEN = "ben@example.org";
const START = Date.parse("2026-12-28T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const STANDARD: Allowance = { room: GB, people: Infinity, links: 100, "link-days": Infinity };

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
/** Another server, which knows nobody yet. */
function openNew(): ConnectStore {
  store?.close();
  store = new ConnectStore(join(folder, "new"), () => now);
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

  test("a plan's name is what somebody can read, and no address or word of the command", () => {
    expect(readPlanName("  Plus   for teams ")).toBe("Plus for teams");
    expect(readPlanName("e\u0301")).toBe("\u00e9");
    expect(readPlanName("a".repeat(40))).toBe("a".repeat(40));
    for (const typed of [
      "",
      " ",
      "a".repeat(41),
      "ben@example.org",
      "Add",
      "a\u202eb",
      "a\u0000",
    ]) {
      expect(readPlanName(typed)).toBeUndefined();
    }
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
    expect(held.restore(copy).status).toBe("restored");
    // Taking a number back is one of the things that were done since.
    expect(held.allowances.of(me)).toEqual({ ...STANDARD, room: 200 * MB, links: 3 });
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, room: 25 * GB });
    // Where nothing was done since, each has what it had then.
    const fresh = openNew();
    expect(fresh.restore(copy).status).toBe("restored");
    expect(fresh.allowances.of(me)).toEqual({ ...STANDARD, room: 25 * GB });
    expect(fresh.allowances.of(ben)).toEqual({ ...STANDARD, room: 25 * GB });
  });

  test("a backup's account gets what the one of the same address has now", () => {
    const held = open();
    const copy = join(folder, "copy.sqlite");
    for (const email of [ME, BEN]) {
      held.allowances.setOwn(account(held, email), "room", { most: 25 * GB, lastDay: undefined });
    }
    held.backup(copy);
    // Both begin again elsewhere, and only one of them is given a number.
    const fresh = openNew();
    const [me] = [account(fresh, ME), account(fresh, BEN)];
    fresh.allowances.setOwn(me, "links", { most: 3, lastDay: "2027-12-31" });
    expect(fresh.restore(copy).status).toBe("restored");
    const now = (email: string) => fresh.allowances.own(fresh.accountId(email) ?? "");
    expect(fresh.accountId(ME)).not.toBe(me);
    expect([...now(ME)]).toEqual([["links", { most: 3, lastDay: "2027-12-31" }]]);
    expect([...now(BEN)]).toEqual([]);
  });

  test("an account that somebody began after deleting the backup's keeps what it has", () => {
    const held = open();
    const copy = join(folder, "copy.sqlite");
    held.allowances.setOwn(account(held, ME), "room", { most: 25 * GB, lastDay: undefined });
    const plus = held.allowances.makePlan("Plus", new Map([["links", 50]]))?.planId ?? "";
    held.backup(copy);
    held.deleteAccount(ME);
    const me = account(held, ME);
    held.allowances.givePlan(me, { planId: plus, lastDay: undefined });
    expect(held.restore(copy).status).toBe("restored");
    expect(held.accountId(ME)).toBe(me);
    expect(held.allowances.of(me)).toEqual({ ...STANDARD, links: 50 });
  });

  test("a backup from before there were such numbers takes none away", () => {
    const held = open();
    const me = account(held, ME);
    held.allowances.setOwn(me, "links", { most: 3, lastDay: undefined });
    const plus = held.allowances.makePlan("Plus", new Map([["room", 25 * GB]]))?.planId ?? "";
    held.allowances.givePlan(me, { planId: plus, lastDay: undefined });
    const copy = join(folder, "copy.sqlite");
    held.backup(copy);
    const db = new Database(copy);
    for (const table of ["allowances", "account_plans", "plans"]) db.exec(`DROP TABLE ${table}`);
    db.close();
    expect(held.restore(copy).status).toBe("restored");
    expect(held.allowances.of(me)).toEqual({ ...STANDARD, room: 25 * GB, links: 3 });
  });
});

describe("a plan", () => {
  const plan = (held: ConnectStore, name: string, numbers: Partial<Allowance>) => {
    const change = new Map(Object.entries(numbers) as Array<[AllowanceNumber, number]>);
    const made = held.allowances.makePlan(name, change);
    if (made === undefined) throw new Error("There is one already.");
    return made.planId;
  };

  test("gives its numbers through its last day, and what it leaves out is the standard's", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    const plus = plan(held, "Plus", { room: 25 * GB, "link-days": 365 });
    held.allowances.givePlan(ben, { planId: plus, lastDay: "2026-12-29" });
    const plus365 = { ...STANDARD, room: 25 * GB, "link-days": 365 };
    expect(held.allowances.of(ben)).toEqual(plus365);
    expect(held.allowances.of(me)).toEqual(STANDARD);
    held.allowances.setStandard({ people: 5, links: 5, "link-days": 30 });
    expect(held.allowances.of(ben)).toEqual({ ...plus365, people: 5, links: 5 });
    // Its own number goes before the plan's, also when it is lower.
    held.allowances.setOwn(ben, "room", { most: GB, lastDay: "2026-12-28" });
    expect(held.allowances.of(ben).room).toBe(GB);
    held.allowances.changePlan(plus, { numbers: new Map([["links", Infinity]]) });
    expect(held.allowances.of(ben).links).toBe(Infinity);
    expect([...held.allowances.accountsByPlan()]).toEqual([
      [STANDARD_PLAN, 1],
      [plus, 1],
    ]);
    now = Date.parse("2026-12-29T23:59:59.999Z");
    expect(held.allowances.of(ben).room).toBe(25 * GB);
    now += 1;
    expect(held.allowances.of(ben)).toEqual({ room: GB, people: 5, links: 5, "link-days": 30 });
    expect(held.allowances.heldPlan(ben)).toBeUndefined();
    expect([...held.allowances.accountsByPlan()]).toEqual([[STANDARD_PLAN, 2]]);
    expect(held.allowances.removePlan(plus)).toEqual([]);
  });

  test("is on disk, and goes with the account, and gives the standard once it is removed", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    const plus = plan(held, "Plus", { room: 25 * GB });
    for (const accountId of [me, ben]) {
      held.allowances.givePlan(accountId, { planId: plus, lastDay: undefined });
    }
    held.close();
    const again = open();
    expect(again.allowances.of(me).room).toBe(25 * GB);
    again.deleteAccount(BEN);
    expect(again.allowances.accountsByPlan().get(plus)).toBe(1);
    expect(again.allowances.of(account(again, BEN))).toEqual(STANDARD);
    expect(again.allowances.removePlan(plus)).toEqual([me]);
    expect(again.allowances.removePlan(plus)).toBeUndefined();
    expect(again.allowances.of(me)).toEqual(STANDARD);
    expect(again.allowances.plans().map(({ name }) => name)).toEqual(["Standard"]);
  });

  test("comes back with a backup, except where the account was given another since", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    const [plus, team] = [plan(held, "Plus", { room: 25 * GB }), plan(held, "Team", { links: 9 })];
    held.allowances.givePlan(me, { planId: plus, lastDay: undefined });
    held.allowances.givePlan(ben, { planId: plus, lastDay: "2027-12-31" });
    const copy = join(folder, "copy.sqlite");
    held.backup(copy);
    held.allowances.givePlan(me, { planId: team, lastDay: undefined });
    held.allowances.changePlan(plus, { numbers: new Map([["room", 50 * GB]]) });
    expect(held.restore(copy).status).toBe("restored");
    expect(held.allowances.heldPlan(me)).toEqual({ planId: team, lastDay: undefined });
    // What the plan is here holds, and not what it was in the backup.
    expect(held.allowances.heldPlan(ben)).toEqual({ planId: plus, lastDay: "2027-12-31" });
    expect(held.allowances.of(ben).room).toBe(50 * GB);
    // One that was taken back stays so.
    held.allowances.givePlan(me, { planId: STANDARD_PLAN, lastDay: undefined });
    expect(held.restore(copy).status).toBe("restored");
    expect(held.allowances.heldPlan(me)).toBeUndefined();
  });

  test("comes to a new server with who had it, and goes by the one of that name there", () => {
    const held = open();
    const [me, ben] = [account(held, ME), account(held, BEN)];
    const [plus, team] = [plan(held, "Plus", { room: 25 * GB }), plan(held, "Team", { links: 9 })];
    plan(held, "Nobody's", { links: 7 });
    held.allowances.givePlan(me, { planId: plus, lastDay: undefined });
    held.allowances.givePlan(ben, { planId: team, lastDay: "2027-12-31" });
    const copy = join(folder, "copy.sqlite");
    held.backup(copy);
    const fresh = openNew();
    fresh.allowances.changePlan(STANDARD_PLAN, { name: "Free" });
    const here = plan(fresh, "PLUS", { room: 30 * GB });
    expect(fresh.restore(copy).status).toBe("restored");
    expect(fresh.allowances.plans().map(({ name }) => name)).toEqual(["Free", "PLUS", "Team"]);
    expect(fresh.allowances.heldPlan(me)).toEqual({ planId: here, lastDay: undefined });
    expect(fresh.allowances.of(me).room).toBe(30 * GB);
    expect(fresh.allowances.heldPlan(ben)).toEqual({ planId: team, lastDay: "2027-12-31" });
    expect(fresh.allowances.of(ben).links).toBe(9);
  });
});

describe("octant-connect allowance", () => {
  test("shows and sets the standard", () => {
    const held = open();
    expect(admin(held, "allowance").message).toBe(
      [
        "What each account may have, unless it has a plan or numbers of its own:",
        "room       1 GB",
        "people     no limit",
        "links      100",
        "link-days  no limit",
      ].join("\n"),
    );
    expect(admin(held, "allowance room 100MB").message).toContain("room       100 MB");
    expect(admin(held, "allowance link-days 30").message).toContain("link-days  30");
    expect(admin(held, "library").message).toContain("Each account may keep 100 MB, and all");
    // The command from before sets the same number.
    admin(held, "library-each 2");
    expect(held.allowances.standard()).toEqual({ ...STANDARD, room: 2 * GB, "link-days": 30 });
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
        "people     no limit, the standard",
        "links      100, the standard",
        "link-days  no limit, the standard",
      ].join("\n"),
    });
    expect(admin(held, `allowance ${BEN}`)).toEqual(set);
    expect(admin(held, `allowance ${BEN} links none`).message).toContain("links      no limit\n");
    expect(admin(held, `allowance ${BEN} people 5`).message).toContain("people     5\n");
    expect(admin(held, `allowance ${BEN} room standard`).message).toContain(
      "room       1 GB, the standard",
    );
    expect(held.allowances.of(ben)).toEqual({ ...STANDARD, people: 5, links: Infinity });
  });

  test("changes nothing when it cannot be read or is about nobody", () => {
    const held = open();
    const ben = account(held, BEN);
    held.addAddress(ME);
    const yesterday = new Date(START - DAY).toISOString().slice(0, 10);
    for (const [words, code, says] of [
      ["allowance room", 2, "Octant Connect, on the server"],
      ["allowance friends 5", 2, "Octant Connect, on the server"],
      ["allowance people 0", 2, "a whole number"],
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

describe("octant-connect plan", () => {
  test("makes, changes, renames and removes one", () => {
    const held = open();
    const [me] = [account(held, ME), account(held, BEN)];
    expect(admin(held, "plan add Plus").code).toBe(0);
    admin(held, "plan Plus room 25GB");
    admin(held, "plan rename standard Free");
    expect(admin(held, "plan Free links 5")).toEqual({
      code: 0,
      message: [
        "Free, for everybody without another plan: 2 accounts",
        "room       1 GB",
        "people     no limit",
        "links      5",
        "link-days  no limit",
        "",
        "Plus: 0 accounts",
        "room       25 GB",
        "people     no limit, the standard",
        "links      5, the standard",
        "link-days  no limit, the standard",
      ].join("\n"),
    });
    expect(held.allowances.standard().links).toBe(5);
    expect(admin(held, `plan ${ME} plus --until 2027-12-31`).message).toBe(
      [
        `${ME} has Plus until 2027-12-31.`,
        `${ME} uses 0 MB, and may have:`,
        "room       25 GB, by Plus until 2027-12-31",
        "people     no limit, the standard",
        "links      5, the standard",
        "link-days  no limit, the standard",
      ].join("\n"),
    );
    admin(held, `allowance ${ME} room 30`);
    expect(admin(held, `plan ${ME}`).message).toContain("room       30 GB\n");
    expect(admin(held, "plan Plus room standard").message).toContain(
      "room       1 GB, the standard",
    );
    expect(admin(held, "plan remove Plus").message).toBe(
      `Removed Plus. 1 account goes by the standard now:\n${ME}`,
    );
    expect(admin(held, `plan ${ME}`).message).toContain(`${ME} has Free.`);
    admin(held, "plan add Plus");
    admin(held, `plan ${ME} Plus`);
    expect(admin(held, `plan ${ME} standard`).message).toContain(`${ME} has Free.`);
    expect(admin(held, "plan remove plus").message).toBe("Removed Plus. Nobody had it.");
    expect(held.allowances.heldPlan(me)).toBeUndefined();
  });

  test("changes nothing when it cannot be read or is about nothing", () => {
    const held = open();
    const me = account(held, ME);
    held.addAddress(BEN);
    admin(held, "plan add Plus");
    const before = admin(held, "plan").message;
    for (const [words, code, says] of [
      ["plan Plus", 2, "Octant Connect, on the server"],
      ["plan Plus room", 2, "Octant Connect, on the server"],
      ["plan Plus friends 5", 2, "Octant Connect, on the server"],
      ["plan Plus room 5 --until 2027-12-31", 2, "Octant Connect, on the server"],
      ["plan Plus room much", 2, "an amount such as 100MB"],
      ["plan Plus links 0", 2, "a whole number"],
      ["plan standard room standard", 2, "the number you set here"],
      ["plan Plsu room 5", 1, "There is no plan called Plsu. There are Standard, Plus."],
      ["plan add", 2, "Octant Connect, on the server"],
      ["plan add Big plan", 2, "Octant Connect, on the server"],
      ["plan add rename", 2, "is not add, remove, rename or standard"],
      ["plan add standard", 1, "There is a plan called standard already"],
      ["plan add PLUS", 1, "There is a plan called PLUS already"],
      ["plan rename Plus", 2, "Octant Connect, on the server"],
      ["plan rename Plus Standard", 1, "There is a plan called Standard already"],
      ["plan rename Plsu Pro", 1, "There is no plan called Plsu"],
      ["plan remove standard", 2, "is what everybody else has"],
      ["plan remove Plsu", 1, "There is no plan called Plsu"],
      ["plan remove Plus now", 2, "Octant Connect, on the server"],
      [`plan ${ME} Plsu`, 1, "There is no plan called Plsu"],
      [`plan ${ME} standard --until 2027-12-31`, 2, "no last day"],
      [`plan ${ME} Plus --until 2026-12-27`, 2, "has gone by"],
      [`plan ${ME} Plus --until soon`, 2, "a day such as"],
      [`plan ${ME} Plus 2027-12-31`, 2, "Octant Connect, on the server"],
      [`plan ${BEN} Plus`, 1, "has not signed in yet"],
      ["plan nobody@example.com", 1, "has no account"],
    ] as const) {
      const said = admin(held, words);
      expect([words, said.code]).toEqual([words, code]);
      expect(said.message).toContain(says);
    }
    expect(admin(held, "plan").message).toBe(before);
    expect(held.allowances.heldPlan(me)).toBeUndefined();
  });
});
