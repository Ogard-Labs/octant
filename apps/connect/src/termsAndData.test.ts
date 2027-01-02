import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectRole } from "@octant/contracts/octant-connect";
import {
  connectCircleEntryText,
  connectCircleLastText,
} from "@octant/domain/octant-connect-circle";
import { runAdmin } from "./adminCli.ts";
import { Circles } from "./circles.ts";
import {
  computerClaim,
  computerMember,
  FakeProvider,
  proofFor,
  registration,
  signedList,
  signText,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import { copyOf } from "./copy.ts";
import { monthsFrom, UNUSED_TOLD_MS } from "./departures.ts";
import { KeptRoom } from "./keptRoom.ts";
import { sha256Hex } from "./keys.ts";
import { Leaving } from "./leaving.ts";
import { Library } from "./library.ts";
import type { Mail } from "./mail.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";
import { Tally } from "./tally.ts";
import { Telling, TERMS_TOLD_AFTER_MS } from "./telling.ts";

setDefaultTimeout(30_000);

const START = Date.parse("2026-12-29T08:00:00.000Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ME = "me@example.com";
const BEN = "ben@example.org";
const HOST_ID = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const FIRST = {
  terms: "https://octant.example.com/terms",
  privacy: "https://octant.example.com/privacy#connect",
  from: "2027-02-01",
};
const NEXT = { ...FIRST, from: "2028-01-01" };
const asTyped = ({ from, privacy, terms }: typeof FIRST) => [terms, privacy, from];

let folder = "";
let service: ConnectService | undefined;
let provider: FakeProvider | undefined;
let held: ConnectStore | undefined;
let now = START;
let mails: Mail[] = [];

afterEach(() => {
  service?.stop();
  service = undefined;
  provider?.stop();
  provider = undefined;
  held?.close();
  held = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  mails = [];
});

const newFolder = () => {
  if (folder === "") folder = mkdtempSync(join(tmpdir(), "octant-terms-"));
  return folder;
};

/** By name, since a browser makes no passkey for `127.0.0.1`. */
function start(withProvider = false): void {
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = taken.port ?? 0;
  void taken.stop(true);
  provider = withProvider ? new FakeProvider() : undefined;
  service = startConnectService(
    {
      host: "127.0.0.1",
      port,
      address: `http://localhost:${String(port)}`,
      dataDir: newFolder(),
      firstEmail: ME,
      smtp: {
        host: "mail.example.com",
        port: 587,
        security: "starttls",
        user: undefined,
        password: undefined,
        from: "octant@example.com",
      },
      provider:
        provider === undefined
          ? undefined
          : {
              name: "Example ID",
              issuer: provider.issuer,
              clientId: "client",
              clientSecret: "hush",
            },
      share: undefined,
      trustProxy: true,
      accountMegabits: 200,
      maxSockets: 100,
      panel: undefined,
    },
    { clock: () => now, sendMail: async (mail) => void mails.push(mail) },
  );
}

function admin(...args: string[]) {
  const store = new ConnectStore(newFolder(), () => now);
  try {
    return runAdmin(args, store);
  } finally {
    store.close();
  }
}

let caller = 0;
// Tests read whatever came back.
async function ask(method: string, path: string, value?: unknown, key?: TestKey): Promise<any> {
  const body = value === undefined ? "" : JSON.stringify(value);
  caller += 1;
  const signed = { address: service?.address ?? "", at: now };
  const response = await fetch(`${service?.listening ?? ""}${path}`, {
    method,
    headers: {
      "x-forwarded-for": `10.2.${String((caller >> 8) & 255)}.${String(caller & 255)}`,
      ...(key === undefined
        ? {}
        : { "octant-connect-proof": proofFor(key, { method, path, body }, signed) }),
    },
    ...(body === "" ? {} : { body }),
  });
  return await response.json();
}
const pageAt = async (path: string) => {
  const answer = await fetch(`${service?.listening ?? ""}${path}`, { redirect: "manual" });
  return { status: answer.status, text: await answer.text(), to: answer.headers.get("location") };
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const begin = async (role: ConnectRole = "desktop", email = ME) => {
  const key = testKey();
  const asked = { registration: registration(key, role), email };
  const { requestId } = await ask("POST", "/v1/sign-in/email", asked);
  await settled();
  return { key, requestId, mail: mails.at(-1) };
};
const finish = async ({ key, mail, requestId }: Awaited<ReturnType<typeof begin>>) => {
  const code = /Your code is (\d{4} \d{4})/.exec(mail?.text ?? "")?.[1] ?? "";
  const done = await ask("POST", "/v1/sign-in/complete", { requestId, code }, key);
  expect(done.status).toBe("signed-in");
  return key;
};
const signIn = async (role?: ConnectRole, email?: string) => finish(await begin(role, email));
const notices = (key: TestKey) => ask("GET", "/v1/account/notices", undefined, key);

/** A computer that is in, by a list that it starts with the others that are on it. */
async function startList(...others: ReadonlyArray<TestKey>) {
  const [key, identity] = [await signIn(), testKey()];
  const claim = computerClaim(key, identity, HOST_ID);
  expect((await ask("PUT", "/v1/circle/computer", claim, key)).status).toBe("ok");
  const list: Parameters<typeof signedList>[1] = [
    { kind: "start", member: computerMember(identity, HOST_ID) },
    ...others.map((each) => ({
      kind: "accept" as const,
      member: computerMember(each, HOST_ID),
    })),
  ];
  const entries = signedList(identity, list, now);
  const write = { after: 0, entries, startOver: true };
  expect((await ask("POST", "/v1/circle", write, key)).status).toBe("ok");
  return { key, identity, entries, list };
}
const computerIn = async (): Promise<TestKey> => (await startList()).key;

describe("terms", () => {
  test("are nowhere until somebody sets them, and nowhere again without them", async () => {
    start(true);
    const isNowhere = async () => {
      expect(await ask("GET", "/v1/terms")).toEqual({ status: "ok" });
      expect((await pageAt("/")).text).not.toContain("accept");
      const asked = await begin();
      expect(asked.mail?.text).not.toContain("https://octant.example.com");
      expect(admin("code", ME).message).not.toContain("terms");
      const key = await finish(asked);
      expect(await notices(key)).toEqual({ status: "ok" });
      const wanted = { registration: registration(testKey(), "computer") };
      const { openUrl } = await ask("POST", "/v1/sign-in/provider", wanted);
      const { pathname, search } = new URL(openUrl);
      expect((await pageAt(pathname + search)).status).toBe(302);
    };
    await isNowhere();
    admin("terms", ...asTyped(FIRST));
    expect(await ask("GET", "/v1/terms")).toEqual({ status: "ok", terms: FIRST });
    admin("terms", "none");
    await isNowhere();
  });

  test("are named wherever somebody signs in, and what an older app reads stays as it was", async () => {
    start(true);
    const before = await ask("GET", "/v1/about");
    admin("terms", ...asTyped(FIRST));
    const isNamed = (text: string | undefined) => {
      expect(text).toContain("By signing in you accept the");
      expect(text).toContain(FIRST.terms);
      expect(text).toContain(FIRST.privacy);
    };
    expect(await ask("GET", "/v1/about")).toEqual(before);
    isNamed((await begin()).mail?.text);
    isNamed(admin("code", ME).message);
    isNamed((await pageAt("/")).text);
    admin("sign-up", "open");
    const newcomer = await begin("device", "new@example.org");
    expect(newcomer.mail?.text).toContain("makes an account");
    isNamed(newcomer.mail?.text);

    const wanted = { registration: registration(testKey()), back: { kind: "app" } };
    const passkey = await ask("POST", "/v1/sign-in/browser", { ...wanted, with: "passkey" });
    const withPasskey = new URL(passkey.openUrl);
    isNamed((await pageAt(withPasskey.pathname + withPasskey.search)).text);
    // The browser would leave for the provider at once, which says nothing of this service.
    const elsewhere = await ask("POST", "/v1/sign-in/browser", { ...wanted, with: "provider" });
    const leaves = new URL(elsewhere.openUrl);
    const page = await pageAt(leaves.pathname + leaves.search);
    expect(page.status).toBe(200);
    isNamed(page.text);
    const goesOn = /class="button" href="([^"]+)"/.exec(page.text)?.[1]?.replace("&amp;", "&");
    const left = await pageAt(goesOn ?? "");
    expect([left.status, new URL(left.to ?? "").origin]).toEqual([302, provider?.issuer ?? ""]);
  });

  test("are not asked of somebody who adds a way to sign in", async () => {
    start(true);
    admin("terms", ...asTyped(FIRST));
    const key = await computerIn();
    for (const add of ["passkey", "provider"]) {
      const asked = { add, back: { kind: "app" } };
      const { openUrl } = await ask("POST", "/v1/account/browser", asked, key);
      const { pathname, search } = new URL(openUrl);
      const page = await pageAt(pathname + search);
      expect([page.status, page.text.includes("accept")]).toEqual([
        add === "passkey" ? 200 : 302,
        false,
      ]);
    }
  });

  test("a sign-in accepts those that stood when it began, and Octant those that stand now", async () => {
    start();
    admin("terms", ...asTyped(FIRST));
    const asked = await begin();
    admin("terms", ...asTyped(NEXT));
    const key = await finish(asked);
    expect(await notices(key)).toEqual({ status: "ok", terms: NEXT });
    const accepts = (from: string) => ask("POST", "/v1/terms", { from }, key);
    expect((await accepts(FIRST.from)).kind).toBe("not-found");
    expect((await ask("POST", "/v1/terms", { from: NEXT.from })).kind).toBe("bad-proof");
    now += MINUTE;
    expect((await accepts(NEXT.from)).status).toBe("done");
    const acceptedAt = new Date(now).toISOString();
    expect(await notices(key)).toEqual({ status: "ok", terms: { ...NEXT, acceptedAt } });
    // Accepting them again, or signing in once more, does not make it later than it was.
    now += MINUTE;
    expect((await accepts(NEXT.from)).status).toBe("done");
    expect(await notices(await signIn())).toEqual({ status: "ok", terms: { ...NEXT, acceptedAt } });
    expect(admin("terms").message).toContain("1 of 1 account accepted them.");
  });

  test("a sign-in from before the ones that were accepted takes nothing back", async () => {
    start();
    admin("terms", ...asTyped(FIRST));
    const asked = await begin();
    admin("terms", ...asTyped(NEXT));
    const key = await signIn();
    await finish(asked);
    expect((await notices(key)).terms.acceptedAt).toBe(new Date(now).toISOString());
  });

  test("whoever is put on the waiting list accepts nothing, and reads what is kept", async () => {
    start();
    admin("terms", ...asTyped(FIRST));
    admin("sign-up", "waiting");
    const { mail } = await begin("device", "new@example.org");
    expect(mail?.subject).toContain("waiting list");
    expect(mail?.text).toContain(FIRST.privacy);
    expect(mail?.text).not.toContain(FIRST.terms);
  });

  test.each([
    [["http://octant.example.com/terms", FIRST.privacy, FIRST.from], "https addresses"],
    [["octant.example.com", FIRST.privacy, FIRST.from], "https addresses"],
    [["https://me:secret@octant.example.com/", FIRST.privacy, FIRST.from], "https addresses"],
    [[FIRST.terms, FIRST.privacy, "2027-02-30"], "That is a day"],
    [[FIRST.terms, FIRST.privacy], "octant-connect terms"],
    [["nothing"], "octant-connect terms"],
  ])("cannot be set to %p", (words, says) => {
    const refused = admin("terms", ...words);
    expect([refused.code, refused.message.includes(says)]).toEqual([2, true]);
    expect(admin("terms").message).toContain("There are no terms");
  });
});

/** The parts that tell people something and let accounts go, without the service around them. */
function parts(mailsAtAll = true) {
  held?.close();
  const store = new ConnectStore(newFolder(), () => now);
  held = store;
  const clock = () => now;
  const address = () => "https://connect.example.com";
  /** Addresses whose mail server takes nothing. */
  const refuses = new Set<string>();
  const signIn = {
    proofOf: () => undefined,
    proves: () => false,
    mail: async (_what: string, mail: Mail) => {
      if (refuses.has(mail.to)) return false;
      mails.push(mail);
      return true;
    },
  };
  const library = new Library({ store, room: new KeptRoom(store), changed: () => {} });
  const circles = new Circles({
    store,
    clock,
    changed: () => {},
    proves: () => false,
    tellWaysIn: () => {},
    tellStays: () => {},
  });
  const leaving = new Leaving({
    store,
    library,
    circles,
    signIn,
    relay: { sweep: () => {} },
    tally: new Tally(clock),
    clock,
    address,
    share: undefined,
    fetch,
  });
  const telling = new Telling({ store, signIn, address, mails: mailsAtAll, clock });
  return { store, leaving, telling, refuses };
}
/** Signs somebody in, which makes the account. */
function account(store: ConnectStore, email: string, accepts?: string): string {
  store.addAddress(email);
  const by = "email" as const;
  const entry = store.signIn({ email, registration: registration(testKey()), by, accepts });
  if (entry === undefined) throw new Error("Not signed in.");
  return entry.accountId;
}
const told = () => mails.splice(0).map(({ subject, to }) => `${to}: ${subject}`);

describe("people who have an account already", () => {
  test("hear of terms once, and not before a mistake can be put right", async () => {
    const { store, telling } = parts();
    account(store, ME);
    account(store, BEN, FIRST.from);
    store.addAddress("never@example.com");
    store.terms.set(FIRST);
    now += TERMS_TOLD_AFTER_MS - 1;
    await telling.sweep();
    // Setting them again begins those minutes anew.
    store.terms.set(FIRST);
    now += TERMS_TOLD_AFTER_MS - 1;
    await telling.sweep();
    expect(told()).toEqual([]);
    now += 1;
    await telling.sweep();
    expect(mails[0]?.text).toContain("They hold from 2027-02-01.");
    for (const link of [FIRST.terms, FIRST.privacy, "Delete my account"]) {
      expect(mails[0]?.text).toContain(link);
    }
    expect(told()).toEqual([`${ME}: Terms for Octant Connect`]);
    // Another link under the same day asks nobody again, nor does a start of the service.
    store.terms.set({ ...FIRST, terms: "https://octant.example.com/terms-2" });
    now += DAY;
    await telling.sweep();
    const again = parts();
    await again.telling.sweep();
    expect(told()).toEqual([]);

    // Another day is another version, also to somebody who accepted the one before.
    again.store.terms.set(NEXT);
    now += TERMS_TOLD_AFTER_MS;
    await again.telling.sweep();
    expect(told().sort()).toEqual([
      `${BEN}: New terms for Octant Connect`,
      `${ME}: Terms for Octant Connect`,
    ]);
    again.store.terms.set({ ...NEXT, from: "2029-01-01" });
    again.store.terms.set(undefined);
    now += DAY;
    await again.telling.sweep();
    expect(told()).toEqual([]);
  });

  test("whose mail cannot be sent keep nobody else waiting, and hear of it later", async () => {
    const { refuses, store, telling } = parts();
    account(store, ME);
    now += 1;
    account(store, BEN);
    refuses.add(ME);
    store.terms.set(FIRST);
    now += TERMS_TOLD_AFTER_MS;
    await telling.sweep();
    // A mail server that does not answer is left alone for a while.
    now += MINUTE;
    await telling.sweep();
    expect(told()).toEqual([]);
    now += 10 * MINUTE;
    await telling.sweep();
    expect(told()).toEqual([`${BEN}: Terms for Octant Connect`]);
    refuses.clear();
    now += 23 * 60 * MINUTE;
    await telling.sweep();
    expect(told()).toEqual([]);
    now += 60 * MINUTE;
    await telling.sweep();
    expect(told()).toEqual([`${ME}: Terms for Octant Connect`]);
  });

  test("hear nothing where the service sends no mail, and nothing is written down as told", async () => {
    const { store, telling } = parts(false);
    const me = account(store, ME);
    store.terms.set(FIRST);
    now += DAY;
    await telling.sweep();
    expect([told(), store.departures.allTold(me)]).toEqual([[], []]);
  });
});

describe("an account that nobody uses", () => {
  const MONTHS = 12;

  test("goes once its time is up and its person was told 30 days before", async () => {
    const { leaving, store, telling } = parts();
    account(store, ME);
    const ben = account(store, BEN);
    const sweep = async () => {
      await telling.sweep();
      await leaving.sweep();
    };
    // Nothing goes until somebody sets it, however long it takes.
    now += 3 * 365 * DAY;
    await sweep();
    expect([told(), store.addresses()]).toEqual([[], [BEN, ME]]);
    store.departures.setUnusedMonths(MONTHS);
    const goesAt = monthsFrom(now, MONTHS);
    await sweep();
    now = goesAt - UNUSED_TOLD_MS - 1;
    await sweep();
    expect(told()).toEqual([]);
    now += 1;
    await sweep();
    expect(mails[0]?.text).toContain(new Date(goesAt).toISOString().slice(0, 10));
    expect(told().sort()).toEqual([
      `${BEN}: Your unused Octant Connect account will be deleted`,
      `${ME}: Your unused Octant Connect account will be deleted`,
    ]);
    // Being there once is enough to keep it.
    now += DAY;
    store.departures.used(ben);
    now = goesAt - 1;
    await sweep();
    expect(store.addresses()).toEqual([BEN, ME]);
    now += 1;
    await sweep();
    expect(store.addresses()).toEqual([BEN]);
    expect(told()).toEqual([`${ME}: Your Octant Connect account is deleted`]);
    // The other is told anew, when its own time comes.
    now = monthsFrom(goesAt - UNUSED_TOLD_MS + DAY, MONTHS) - UNUSED_TOLD_MS;
    await sweep();
    expect(told()).toEqual([`${BEN}: Your unused Octant Connect account will be deleted`]);
  });

  test("stays when its person could not be told, or was told by what was set before", async () => {
    const { leaving, refuses, store, telling } = parts();
    account(store, ME);
    account(store, BEN);
    refuses.add(ME);
    store.departures.setUnusedMonths(MONTHS);
    now = monthsFrom(START, MONTHS) - UNUSED_TOLD_MS;
    for (let days = 0; days <= 31; days += 1) {
      await telling.sweep();
      now += DAY;
    }
    // From here on the mail to Ben counts for nothing: it named another day.
    store.departures.setUnusedMonths(6);
    await leaving.sweep();
    expect(store.addresses()).toEqual([BEN, ME]);
    now = monthsFrom(now, 6);
    await leaving.sweep();
    expect(store.addresses()).toEqual([BEN, ME]);
  });

  test("keeps an unlisted account without mailing it even after the deadline", async () => {
    const { leaving, store, telling } = parts();
    account(store, ME);
    account(store, BEN);
    store.departures.setUnusedMonths(MONTHS);
    store.removeAddress(BEN);
    now = monthsFrom(START, MONTHS);
    await telling.sweep();
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(true);
    expect(store.isListed(BEN)).toBe(false);
    expect(told()).toEqual([`${ME}: Your unused Octant Connect account will be deleted`]);
  });

  test("gives a full new warning after access is restored, even if warned before removal", async () => {
    const { leaving, store, telling } = parts();
    account(store, BEN);
    store.departures.setUnusedMonths(MONTHS);
    now = monthsFrom(START, MONTHS) - UNUSED_TOLD_MS;
    await telling.sweep();
    const warning = `${BEN}: Your unused Octant Connect account will be deleted`;
    expect(told()).toEqual([warning]);
    now += DAY;
    store.blockAddress(BEN);
    now += UNUSED_TOLD_MS;
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(true);
    expect(told()).toEqual([]);

    store.addAddress(BEN);
    now += 1;
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(true);
    await telling.sweep();
    await telling.sweep();
    expect(told()).toEqual([warning]);
    now += UNUSED_TOLD_MS - 1;
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(true);
    now += 1;
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(false);
    expect(told()).toEqual([`${BEN}: Your Octant Connect account is deleted`]);
  });

  test("skips a queued warning if the address was taken off while the first was sent", async () => {
    const { store, telling } = parts();
    account(store, ME);
    account(store, BEN);
    store.departures.setUnusedMonths(MONTHS);
    now = monthsFrom(START, MONTHS) - UNUSED_TOLD_MS;
    const sending = telling.sweep();
    expect(mails).toHaveLength(1);
    const second = mails[0]?.to === BEN ? ME : BEN;
    store.removeAddress(second);
    await sending;
    expect(mails).toHaveLength(1);
  });

  test("checks access again before carrying out a deletion selected earlier", async () => {
    const { store, telling } = parts();
    const id = account(store, BEN);
    store.departures.setUnusedMonths(MONTHS);
    now = monthsFrom(START, MONTHS) - UNUSED_TOLD_MS;
    await telling.sweep();
    now += UNUSED_TOLD_MS;
    expect(store.departures.unusedToGo()).toEqual([{ accountId: id, email: BEN }]);
    expect(store.departures.stillUnused(id, BEN)).toBe(true);
    store.removeAddress(BEN);
    expect(store.departures.stillUnused(id, BEN)).toBe(false);
    store.addAddress(BEN);
    expect(store.departures.stillUnused(id, BEN)).toBe(false);
  });

  test("a warning still on its way cannot count for a later admission", async () => {
    const { leaving, store, telling } = parts();
    account(store, BEN);
    store.departures.setUnusedMonths(MONTHS);
    now = monthsFrom(START, MONTHS) - UNUSED_TOLD_MS;
    const sending = telling.sweep();
    now += DAY;
    store.removeAddress(BEN);
    now += DAY;
    store.addAddress(BEN);
    await sending;
    const warning = `${BEN}: Your unused Octant Connect account will be deleted`;
    expect(told()).toEqual([warning]);
    now += UNUSED_TOLD_MS;
    await leaving.sweep();
    expect(store.hasAccount(BEN)).toBe(true);
    await telling.sweep();
    expect(told()).toEqual([warning]);
  });

  test("counts from the day of a restore, by which nothing older is known", async () => {
    const { leaving, store, telling } = parts();
    account(store, ME);
    store.departures.setUnusedMonths(MONTHS);
    const copy = join(folder, "copy.sqlite");
    store.backup(copy);
    now = monthsFrom(START, MONTHS) - DAY;
    await telling.sweep();
    expect(told()).toHaveLength(1);
    expect(store.restore(copy).status).toBe("restored");
    now += 2 * DAY;
    await telling.sweep();
    await leaving.sweep();
    expect([told(), store.hasAccount(ME)]).toEqual([[], true]);
  });

  test("a month without such a day ends on its last one", () => {
    const from = (day: string, months: number) =>
      new Date(monthsFrom(Date.parse(`${day}T12:00:00.000Z`), months)).toISOString().slice(0, 10);
    expect(from("2026-08-31", 6)).toBe("2027-02-28");
    expect(from("2027-03-31", -1)).toBe("2027-02-28");
    expect(from("2028-02-29", 12)).toBe("2029-02-28");
  });
});

// What is kept about a person, table by table. A new table fails here until
// somebody decides whether its person gets to see it.

/** Which of a row's columns the copy has to show, as it is written there. */
const SHOWN: Readonly<Record<string, ReadonlyArray<string>>> = {
  accepted_terms: ["from_day", "at"],
  account_orders: ["due_at"],
  account_plans: ["last_day"],
  account_use: ["at"],
  accounts: ["account_id", "created_at"],
  allowances: ["last_day"],
  blocked_addresses: ["blocked_at"],
  circles: ["circle_id"],
  entries: ["entry_id", "public_key", "name", "signed_in_at"],
  library_orders: ["due_at"],
  library_over: ["row_id"],
  library_rows: ["row_id", "circle_id", "begun_at"],
  library_said: ["text"],
  link_lists: ["circle_id", "until"],
  listed_addresses: ["email", "added_at"],
  passkeys: ["credential_id", "public_key", "added_on"],
  past_circles: ["circle_id", "replaced_at"],
  profiles: ["updated_at"],
  provider_links: ["issuer", "subject", "name"],
  shared_answers: ["invitation", "at"],
  shared_books: ["share_id"],
  shared_invitations: ["invitation", "until"],
  shared_left: ["share_id"],
  shared_people: ["share_id", "since", "out_at"],
  shared_statements: ["entry", "card"],
  signed_up: ["at"],
  thread_settings: ["settings"],
  told: ["what", "at"],
  waiting_addresses: ["asked_at"],
};
const LEFT_OUT: Readonly<Record<string, string>> = {
  circle_order: "It is the order in which the copy names the lists.",
  deleted_accounts: "It is about accounts that are gone, by a number that says nothing.",
  let_in: "It is whom to mail in the next minute.",
  library_facts: "The copy says that it leaves this out.",
  library_files: "The copy says that it leaves these out.",
  server_codes: "It is a code that works for ten minutes, and opens the account.",
};

describe("the copy of what is kept", () => {
  /** Writes something of one person's into every table there is. */
  function fill(store: ConnectStore, email: string, seed: string): string {
    const accountId = account(store, email, FIRST.from);
    const db = new Database(join(folder, "connect.sqlite"));
    const put = (table: string, row: Readonly<Record<string, string | number | null>>) => {
      const names = Object.keys(row);
      db.query(
        `INSERT OR REPLACE INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      ).run(...Object.values(row));
    };
    let at = START + seed.length;
    const next = () => (at += DAY + 1);
    const its = { account_id: accountId };
    const plan = store.allowances.makePlan(`Plan ${seed}`)?.planId ?? "";
    put("signed_up", { email, at: next() });
    put("waiting_addresses", { email, asked_at: next() });
    put("blocked_addresses", { email, blocked_at: next() });
    put("let_in", { email });
    put("server_codes", { email, digest: `code ${seed}`, expires_at: next() });
    put("operator_log", {
      at: next(),
      by: "Studio",
      what: "plan",
      about: `${email}: Plan ${seed}`,
    });
    put("provider_links", {
      ...its,
      link_id: `link ${seed}`,
      issuer: `https://${seed}.example.com`,
      subject: `subject ${seed}`,
      name: `provider ${seed}`,
      linked_at: next(),
    });
    put("profiles", {
      ...its,
      revision: 1,
      profile: JSON.stringify({ displayName: `Ada ${seed}` }),
      updated_at: next(),
    });
    put("thread_settings", {
      ...its,
      revision: 1,
      settings: JSON.stringify({ general: `settings ${seed}` }),
    });
    put("passkeys", {
      ...its,
      credential_id: `credential ${seed}`,
      passkey_id: `passkey ${seed}`,
      public_key: `key ${seed}`,
      algorithm: -7,
      backup_eligible: 1,
      added_on: `Mac ${seed}`,
      added_by: `by ${seed}`,
      added_at: next(),
      last_used_at: null,
    });
    put("circles", { ...its, circle_id: `list ${seed}`, entries: "[]", updated_at: next() });
    put("past_circles", {
      ...its,
      circle_id: `past ${seed}`,
      entries: "[]",
      closed: 1,
      replaced_at: next(),
    });
    put("circle_order", { ...its, seq: null, circle_id: `list ${seed}` });
    put("allowances", {
      ...its,
      number: "links",
      most: 7,
      last_day: `2031-01-0${String(seed.length)}`,
    });
    put("account_plans", { ...its, plan_id: plan, last_day: `2032-01-0${String(seed.length)}` });
    put("link_lists", { ...its, circle_id: `linked ${seed}`, until: next() });
    put("account_orders", { ...its, asked_at: next(), due_at: next() });
    put("library_orders", { ...its, asked_at: next(), due_at: next() });
    put("library_rows", {
      ...its,
      row_id: `row ${seed}`,
      circle_id: `under ${seed}`,
      entry: "e",
      statement: 1,
      begun_at: next(),
      sent_at: next(),
      newest: 1,
      places: 1,
      files: 1,
      bytes: 4096,
    });
    put("library_files", {
      ...its,
      row_id: `row ${seed}`,
      number: 1,
      kind: "keys",
      bytes: 4096,
      name: `file ${seed}`,
      sent_by: "e",
      sent_at: next(),
    });
    put("library_facts", { ...its, seq: null, row_id: `row ${seed}`, kind: "k", what: "w" });
    const over = { rows: [`over ${seed}`], at: "2026-12-29T08:00:00.000Z" };
    put("library_said", { ...its, digest: `digest ${seed}`, text: JSON.stringify(over) });
    put("library_over", { ...its, row_id: `over ${seed}`, entry: "e", statement: 1 });
    // One that was deleted from a phone, which signs for nothing.
    put("library_over", { ...its, row_id: `unsigned ${seed}`, entry: null, statement: null });
    put("deleted_accounts", { account_id: `gone ${seed}`, at: next(), links_ended: 1 });
    const share = { share_id: `share ${seed}` };
    const card = { signs: `signs ${seed}`, receives: `receives ${seed}` };
    const statement = { card, entry: `entry ${seed}`, number: 1, signature: "s" };
    put("shared_statements", {
      ...its,
      entry: statement.entry,
      number: 1,
      card: `card ${seed}`,
      statement: JSON.stringify(statement),
      off_since: null,
    });
    put("shared_books", {
      ...share,
      owner_id: accountId,
      book: "{}",
      place: 1,
      last: `last ${seed}`,
      key_number: 1,
      begun_at: next(),
      changed_at: next(),
      bytes: 70_000 + seed.length,
    });
    put("shared_people", {
      ...its,
      ...share,
      person: 0,
      may: "own",
      since: next(),
      out_at: next(),
    });
    put("shared_left", { ...its, ...share });
    const invitation = `invitation ${seed}`;
    const offer = { card: "c", offer: "o", seals: "[]", until: next() };
    put("shared_invitations", { ...its, ...share, invitation, ...offer });
    const answer = { digest: `answer ${seed}`, answer: "a", at: next() };
    put("shared_answers", { ...its, invitation, ...answer });
    db.close();
    store.departures.toldTerms(accountId, FIRST.from);
    return accountId;
  }
  /** Each table that says something about an account or an address, with what is there. */
  function tables(where: string, value: string) {
    const db = new Database(join(folder, "connect.sqlite"), { readonly: true });
    try {
      return db
        .query<{ name: string }, []>(
          `SELECT DISTINCT tables.name FROM sqlite_master AS tables
             JOIN pragma_table_info(tables.name) AS columns
           WHERE tables.type = 'table' AND columns.name IN ('account_id', 'owner_id', 'email')
           ORDER BY tables.name`,
        )
        .all()
        .map(({ name }) => {
          const has = db
            .query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?)")
            .all(name)
            .some((column) => column.name === where);
          const rows = has
            ? db
                .query<Record<string, string | number | null>, [string]>(
                  `SELECT * FROM ${name} WHERE ${where} = ?`,
                )
                .all(value)
            : [];
          return { name, rows };
        });
    } finally {
      db.close();
    }
  }
  const rowsOf = (accountId: string, email: string) => {
    const [byAccount, ...others] = [
      tables("account_id", accountId),
      tables("owner_id", accountId),
      tables("email", email),
    ];
    return byAccount.map(({ name, rows }, index) => ({
      name,
      rows:
        [rows, ...others.map((each) => each[index]?.rows ?? [])].find((each) => each.length > 0) ??
        [],
    }));
  };
  const written = (value: string | number | null | undefined): ReadonlyArray<string> =>
    typeof value === "number"
      ? [new Date(value).toISOString(), new Date(value).toISOString().slice(0, 10)]
      : [String(value), JSON.stringify(value).slice(1, -1)];

  test("shows what each table says of its person and nothing of anybody else's", () => {
    const { store } = parts();
    const me = fill(store, ME, "mine");
    fill(store, BEN, "of another");
    const copy = copyOf(store, ME, { at: now, where: "this service" });
    const text = JSON.stringify(copy);
    const found = rowsOf(me, ME);
    expect(found.map(({ name }) => name)).toEqual(
      [...Object.keys(SHOWN), ...Object.keys(LEFT_OUT)].sort(),
    );
    for (const { name, rows } of found) {
      const columns = SHOWN[name];
      if (columns === undefined) continue;
      expect([name, rows.length > 0]).toEqual([name, true]);
      for (const row of rows) {
        for (const column of columns) {
          const value = row[column];
          // The settings are there as what they are, and so is what was signed about deleted parts.
          const isThere = ["settings", "text"].includes(column)
            ? text.includes(String(value).slice(1, -1))
            : written(value).some((each) => text.includes(each));
          expect([name, column, isThere]).toEqual([name, column, true]);
        }
      }
    }
    for (const mine of ["Ada mine", "Plan mine"]) expect(text).toContain(mine);
    expect(text).not.toContain("of another");
    expect(text).not.toContain(BEN);
    // Nobody signs in with a copy that was left lying about.
    expect(text).not.toContain("code mine");
  });

  test("is all gone once somebody is forgotten, and so is it from the disk", () => {
    const { store } = parts();
    const me = fill(store, ME, "mine");
    const ben = fill(store, BEN, "of another");
    const before = rowsOf(ben, BEN).map(({ name, rows }) => [name, rows.length]);
    expect(store.forget(ME)).toBe(true);
    expect(rowsOf(me, ME).filter(({ rows }) => rows.length > 0)).toEqual([
      { name: "blocked_addresses", rows: [expect.objectContaining({ email: ME })] },
      { name: "deleted_accounts", rows: [expect.objectContaining({ account_id: me })] },
    ]);
    expect(rowsOf(ben, BEN).map(({ name, rows }) => [name, rows.length])).toEqual(before);
    // What a database let go of can still be read from its file, unless it was written over.
    const files = () =>
      readdirSync(folder)
        .filter((name) => name.startsWith("connect.sqlite"))
        .map((name) => readFileSync(join(folder, name)).toString("latin1"))
        .join("");
    for (const mine of ["Ada mine", "credential mine", "subject mine", "row mine", "list mine"]) {
      expect([mine, files().includes(mine)]).toEqual([mine, false]);
    }
    expect(files()).toContain("Ada of another");
    // The block alone kept the address.
    store.admissions.unblock(ME);
    store.forget(ME);
    expect(files()).not.toContain(ME);
  });

  test("goes to whoever is in, and to nobody that waits", async () => {
    start();
    const alone = await signIn("device");
    const get = (key: TestKey) => ask("GET", "/v1/account/copy", undefined, key);
    expect((await get(alone)).copy.address.email).toBe(ME);
    const studio = await computerIn();
    const { copy, status } = await get(studio);
    expect(status).toBe("ok");
    expect(copy.about).toContain(`localhost:`);
    expect(copy.signedIn).toHaveLength(2);
    // The mail that a code comes to may be somebody else's by now.
    const waits = await signIn();
    expect((await get(waits)).kind).toBe("not-allowed");
    expect((await get(await signIn("computer"))).kind).toBe("not-allowed");
    expect((await ask("GET", "/v1/account/copy")).kind).toBe("bad-proof");
  });

  test("is printed on the server for somebody who asks for it, also about an address alone", () => {
    parts().store.addAddress(ME);
    const { address, notInIt } = JSON.parse(admin("copy", ME).message);
    expect(address).toEqual({ email: ME, maySignInSince: new Date(START).toISOString() });
    expect(notInIt.length).toBeGreaterThan(0);
    expect(admin("copy", BEN)).toEqual({ code: 1, message: `Nothing is kept about ${BEN}.` });
  });
});

describe("deleting the account", () => {
  const leave = (key: TestKey, method = "GET", value?: unknown) =>
    ask(method, "/v1/account/leave", value, key);

  test("ends every sign-in and starts anew for whoever comes back", async () => {
    start();
    const studio = await computerIn();
    const phone = await signIn("device");
    expect((await leave(studio)).may).toBe("now");
    expect((await leave(phone)).may).toBe("no");
    expect((await leave(studio, "POST", { when: "soon" })).kind).toBe("invalid");
    admin("add", BEN);
    expect((await leave(studio, "POST", { when: "now" })).status).toBe("done");
    for (const key of [studio, phone]) expect((await notices(key)).kind).toBe("not-signed-in");
    expect(admin("people").message).toBe(BEN);
    await settled();
    expect(mails.at(-1)?.subject).toBe("Your Octant Connect account is deleted");
    // The address is not on the list, so nobody gets a code for it either.
    const before = mails.length;
    await begin();
    expect(mails).toHaveLength(before);
  });

  test("closes the list with it, which computers that were away learn from their own keys", async () => {
    start();
    const [away, stranger] = [testKey(), testKey()];
    const { entries, identity, key, list } = await startList(away);
    const out = [away, identity].map((each) => ({
      kind: "remove" as const,
      member: each.fingerprint,
    }));
    const added = signedList(identity, [...list, ...out], now).slice(entries.length);
    const [close, closed] = [{ after: entries.length, entries: added }, [...entries, ...added]];
    // One that was written on top of another list than the one that stands closes nothing.
    const refused = await leave(key, "POST", { when: "now", close: { ...close, after: 1 } });
    expect([refused.kind, (await notices(key)).status]).toEqual(["circle-changed", "ok"]);
    const [begun] = entries;
    if (begun === undefined) throw new Error("No list.");
    const circleId = sha256Hex(connectCircleEntryText(begun));
    const lastFor = (asks: TestKey) => {
      const asked = { circleId, at: now };
      const text = connectCircleLastText({ ...asked, address: service?.address ?? "" });
      const request = { ...asked, publicKey: asks.spki, signature: signText(asks, text) };
      return ask("POST", "/v1/circle/last", request);
    };
    expect((await lastFor(away)).entries).toHaveLength(entries.length);

    expect((await leave(key, "POST", { when: "now", close })).status).toBe("done");
    expect((await notices(key)).kind).toBe("not-signed-in");
    // Each reads as far as its own end, and nobody else reads anything.
    expect((await lastFor(away)).entries).toEqual(closed.slice(0, -1));
    expect((await lastFor(identity)).entries).toEqual(closed);
    expect((await lastFor(stranger)).kind).toBe("not-found");
    // Nor does it stand again in another account of the same person.
    admin("add", ME);
    const again = await signIn();
    const claim = computerClaim(again, away, HOST_ID);
    expect((await ask("PUT", "/v1/circle/computer", claim, again)).status).toBe("ok");
    expect((await ask("POST", "/v1/circle", { after: 0, entries }, again)).kind).toBe("not-found");
    now += 90 * DAY;
    expect((await lastFor(away)).kind).toBe("not-found");
  });

  test("later is shown on every app, and stopped on any that was in", async () => {
    start();
    const alone = await signIn("device");
    expect((await leave(alone)).may).toBe("now");
    expect((await leave(alone, "DELETE")).kind).toBe("not-found");
    // Asking for later is good wherever it may be done at once.
    expect((await leave(alone, "POST", { when: "later" })).status).toBe("done");
    const goesAt = new Date(now + 7 * DAY).toISOString();
    expect(await notices(alone)).toEqual({ status: "ok", goesAt });
    const studio = await computerIn();
    expect((await notices(studio)).goesAt).toBe(goesAt);
    expect((await leave(studio, "DELETE")).status).toBe("done");
    expect(await notices(alone)).toEqual({ status: "ok" });
  });

  test("later is stopped by the app that asked for it, also where there is no computer", async () => {
    start();
    const alone = await signIn("device");
    expect((await leave(alone, "POST", { when: "later" })).status).toBe("done");
    expect((await leave(alone, "DELETE")).status).toBe("done");
    expect(await notices(alone)).toEqual({ status: "ok" });
  });

  test("later ends when a computer takes off the phone that asked for it, and that is mailed", async () => {
    start();
    const phone = await signIn("device");
    const { entries, identity, key, list } = await startList();
    const member = { role: "device" as const, publicKey: phone.spki };
    const [accepted, taken] = [
      { kind: "accept" as const, member },
      { kind: "remove" as const, member: phone.fingerprint },
    ];
    const all = signedList(identity, [...list, accepted, taken], now);
    const write = (after: number) =>
      ask("POST", "/v1/circle", { after, entries: [all[after]] }, key);
    expect((await write(entries.length)).status).toBe("ok");
    expect((await leave(phone, "POST", { when: "later" })).status).toBe("done");
    expect((await notices(key)).goesAt).toBeDefined();
    expect((await write(entries.length + 1)).status).toBe("ok");
    expect(await notices(key)).toEqual({ status: "ok" });
    await settled();
    expect(mails.at(-1)?.subject).toBe("Your Octant Connect account is not deleted");
  });

  test("is asked only so often, since finding out who may is work", async () => {
    start();
    const alone = await signIn("device");
    const said = [];
    for (let times = 0; times < 11; times += 1) said.push(await leave(alone));
    expect(said.map(({ kind, status }) => kind ?? status)).toEqual([
      ...Array.from({ length: 10 }, () => "ok"),
      "too-many",
    ]);
    expect(said.at(-1)?.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("on the server does the same for whoever asks by mail", async () => {
    start();
    admin("add", BEN);
    const studio = await computerIn();
    expect(admin("forget", ME).message).toStartWith(`Forgot ${ME}:`);
    expect((await notices(studio)).kind).toBe("not-signed-in");
    expect(admin("people").message).toBe(BEN);
    expect(admin("copy", ME).code).toBe(1);
    // A service that nobody may sign in to does not start, so the last one stays.
    expect(admin("forget", BEN).message).toContain("the last one there");
    expect(admin("people").message).toBe(BEN);
  });
});

describe("a backup from before somebody deleted their account", () => {
  function deletedSince() {
    const { store } = parts();
    const me = account(store, ME, FIRST.from);
    const ben = account(store, BEN, FIRST.from);
    store.terms.set(FIRST);
    const copy = join(folder, "copy.sqlite");
    store.backup(copy);
    store.forget(ME);
    return { ben, copy, me, store };
  }

  test("brings back neither it nor its address, however often it is put back", () => {
    const { ben, copy, me, store } = deletedSince();
    for (let times = 0; times < 2; times += 1) {
      expect(store.restore(copy)).toEqual({ status: "restored", accounts: 1 });
      expect([store.addresses(), store.accountId(BEN)]).toEqual([[BEN], ben]);
      // Its links may be back where those are kept, so they are ended once more.
      expect(store.departures.linksToEnd()).toEqual([me]);
      expect(store.terms.accepted(ben)?.from).toBe(FIRST.from);
      expect(store.terms.current()).toEqual(FIRST);
    }
  });

  test("leaves an address that was let in again where it is, without what it had", () => {
    const { copy, me, store } = deletedSince();
    store.addAddress(ME);
    expect(store.restore(copy)).toMatchObject({ status: "restored" });
    expect([store.addresses(), store.hasAccount(ME)]).toEqual([[BEN, ME], false]);
    expect(store.departures.isDeleted(me)).toBe(true);
  });

  test("knows on a new server what was deleted before it was made, and nothing since", () => {
    const { copy, me, store } = deletedSince();
    const later = join(folder, "later.sqlite");
    store.backup(later);
    const fresh = (file: string) => {
      const other = new ConnectStore(mkdtempSync(join(folder, "new-")), () => now);
      expect(other.restore(file).status).toBe("restored");
      const has = [other.hasAccount(ME), other.departures.isDeleted(me), other.terms.current()];
      other.close();
      return has;
    };
    expect(fresh(later)).toEqual([false, true, undefined]);
    // Here nobody can tell, which is why backups have to be deleted too.
    expect(fresh(copy)).toEqual([true, false, undefined]);
  });
});
