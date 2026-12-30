import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECT_LEAVING_MS } from "@octant/domain/octant-connect-policy";
import { runAdmin } from "./adminCli.ts";
import { GB, MB } from "./allowances.ts";
import { authenticatorCode } from "./authenticator.ts";
import { readConnectConfig } from "./config.ts";
import {
  type PasskeyChange,
  registration,
  TestAuthenticator,
  testKey,
} from "./connect.test-support.ts";
import type { Mail } from "./mail.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";

setDefaultTimeout(30_000);

const START = Date.parse("2026-12-26T08:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ME = "me@example.com";

let folder = "";
let service: ConnectService | undefined;
let panel = "";
let now = START;
let mails: Mail[] = [];
let mailFails = false;
let said: string[] = [];

afterEach(() => {
  service?.stop();
  service = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  mails = [];
  mailFails = false;
  said = [];
});

function start(mail = true): void {
  folder = mkdtempSync(join(tmpdir(), "octant-panel-"));
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = taken.port ?? 0;
  void taken.stop(true);
  panel = `http://localhost:${String(port)}`;
  service = startConnectService(
    {
      host: "127.0.0.1",
      port: 0,
      address: undefined,
      dataDir: folder,
      firstEmail: ME,
      smtp: mail
        ? {
            host: "mail.example.com",
            port: 587,
            security: "starttls",
            user: undefined,
            password: undefined,
            from: "octant@example.com",
          }
        : undefined,
      provider: undefined,
      share: undefined,
      trustProxy: true,
      accountMegabits: 200,
      maxSockets: 100,
      panel: { address: panel, email: ME, port },
    },
    {
      clock: () => now,
      sendMail: async (mail) => {
        if (mailFails) throw new Error("The mail server answered 550.");
        mails.push(mail);
      },
      say: (line) => said.push(line),
    },
  );
}

function admin(...args: string[]) {
  const store = new ConnectStore(folder, () => now);
  try {
    return runAdmin(args, store);
  } finally {
    store.close();
  }
}

interface Said {
  readonly status: number;
  readonly cookie: string;
  // Tests read whatever came back.
  readonly body: any;
}
async function call(path: string, init: RequestInit = {}): Promise<Said> {
  const response = await fetch(`${panel}${path}`, init);
  return {
    status: response.status,
    cookie: response.headers.get("set-cookie") ?? "",
    body: await response.json().catch(() => undefined),
  };
}
const send = (path: string, value: unknown, headers: Record<string, string> = {}) =>
  call(path, {
    method: "POST",
    headers: { origin: panel, "content-type": "application/json", ...headers },
    body: JSON.stringify(value),
  });
const cookieOf = ({ cookie }: Said) => ({ cookie: cookie.split(";")[0] ?? "" });

/** What the last code sent says, wherever it went. */
const codeIn = (text = "") => /\b(\d{4} \d{4})\b/.exec(text)?.[1] ?? "";
interface Sent {
  readonly askedId: string;
  readonly code: string;
}
async function sendCode(): Promise<Sent> {
  const { body } = await send("/panel/code/send", {});
  return {
    askedId: body.askedId,
    code: codeIn(body.sentTo === "mail" ? mails.at(-1)?.text : said.at(-1)),
  };
}
const enter = async (authenticator?: string) =>
  await send("/panel/code/use", {
    ...(await sendCode()),
    ...(authenticator === undefined ? {} : { authenticator }),
  });

async function add(key: TestAuthenticator, cookie: object, name = "My Mac"): Promise<Said> {
  const asked = await send("/panel/passkey/new", { name }, { ...cookie });
  if (asked.body.status !== "ok") return asked;
  const credential = key.create(asked.body.options);
  const value = { askedId: asked.body.askedId, name, credential };
  return await send("/panel/passkey/add", value, { ...cookie });
}
async function use(key: TestAuthenticator, change?: PasskeyChange): Promise<Said> {
  const asked = await send("/panel/passkey/ask", {});
  const credential = key.get(asked.body.options, change);
  return await send("/panel/passkey/use", { askedId: asked.body.askedId, credential });
}
/** What an authenticator app shows now. */
const shown = (secret: string) => authenticatorCode(secret, Math.floor(now / 30_000));
async function addApp(cookie: object): Promise<string> {
  const { secret } = (await send("/panel/authenticator/new", {}, { ...cookie })).body;
  const added = await send("/panel/authenticator/add", { code: shown(secret) }, { ...cookie });
  expect(added.body.status).toBe("ok");
  // Its code is spent, so the next one is waited for.
  now += 30_000;
  return secret;
}
/** Opened the first time, by the code that was mailed. */
async function opened() {
  start();
  const cookie = cookieOf(await enter());
  mails = [];
  const state = async () => (await call("/panel/state", { headers: cookie })).body;
  const act = async (value: object) => (await send("/panel/act", value, cookie)).body;
  return { cookie, state, act };
}
async function openedWithPasskey() {
  const { cookie: first } = await opened();
  const key = new TestAuthenticator(panel);
  expect((await add(key, first)).body.status).toBe("ok");
  return { key, cookie: cookieOf(await use(key)) };
}
const stateOf = (cookie: Record<string, string>) => call("/panel/state", { headers: cookie });
const ways = async () => (await call("/panel/ways")).body;

describe("the panel", () => {
  test("listens nowhere unless it is set up, and never on the service's own address", async () => {
    start();
    for (const path of ["/panel/state", "/panel/ways", "/panel.js", "/panel/code/send"]) {
      const answer = await fetch(`${service?.listening ?? ""}${path}`, {
        method: path.endsWith("send") ? "POST" : "GET",
      });
      expect(answer.status).toBe(404);
    }
    const base = { OCTANT_CONNECT_DATA_DIR: "/data", OCTANT_CONNECT_SERVER_CODES: "1" };
    const read = (env: Record<string, string>) => readConnectConfig({ ...base, ...env });
    const none = read({});
    expect(none.status === "ok" && none.config.panel).toBeUndefined();
    const wrong = [
      "http://panel.example.com",
      "https://192.0.2.1",
      "https://connect.example.com",
      "https://connect.example.com:8443",
    ];
    for (const address of wrong) {
      const refused = read({
        OCTANT_CONNECT_ADDRESS: "https://connect.example.com",
        OCTANT_CONNECT_FIRST_EMAIL: ME,
        OCTANT_CONNECT_PANEL_ADDRESS: address,
      });
      expect(refused.status).toBe("refused");
    }
    const right = {
      OCTANT_CONNECT_ADDRESS: "https://connect.example.com",
      OCTANT_CONNECT_PANEL_ADDRESS: "https://connect.example.ts.net",
    };
    const panelOf = (env: Record<string, string>) => {
      const result = read({ ...right, ...env });
      return result.status === "ok" ? result.config.panel : result.reason;
    };
    // Somebody has to be the one its codes go to.
    expect(panelOf({})).toContain("OCTANT_CONNECT_PANEL_EMAIL");
    const first = { OCTANT_CONNECT_FIRST_EMAIL: ME };
    const set = { address: "https://connect.example.ts.net", port: 4120 };
    expect(panelOf(first)).toEqual({ ...set, email: ME });
    expect(panelOf({ ...first, OCTANT_CONNECT_PANEL_EMAIL: "it@example.com" })).toEqual({
      ...set,
      email: "it@example.com",
    });
  });

  test("opens the first time with a code mailed to whoever runs it, which works once", async () => {
    start();
    expect(await ways()).toEqual({
      status: "ok",
      passkey: false,
      code: true,
      authenticator: false,
      mails: true,
    });
    const sent = await sendCode();
    expect(mails.map(({ subject, to }) => [to, subject])).toEqual([
      [ME, "Your code for the Octant Connect panel"],
    ]);
    expect(said).toEqual([]);
    const wrong = { ...sent, code: sent.code === "0000 0000" ? "1111 1111" : "0000 0000" };
    expect((await send("/panel/code/use", wrong)).body.kind).toBe("code-refused");
    const opens = await send("/panel/code/use", sent);
    expect(opens.body.status).toBe("ok");
    expect(opens.cookie).toContain("HttpOnly; SameSite=Strict");
    expect((await stateOf(cookieOf(opens))).body).toMatchObject({ you: "Code", passkeys: [] });
    expect((await send("/panel/code/use", sent)).body.kind).toBe("code-refused");
  });

  test("writes the code to its own output without mail, and when a mail fails", async () => {
    start(false);
    expect((await ways()).mails).toBe(false);
    expect((await enter()).body.status).toBe("ok");
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^octant-connect: code for the panel: \d{4} \d{4}\. It works once, until 2026-12-26 08:10 UTC\.$/,
    );
    service?.stop();
    rmSync(folder, { recursive: true, force: true });

    start();
    mailFails = true;
    expect((await enter()).body.status).toBe("ok");
    expect(said).toHaveLength(2);
    expect(said.join()).not.toContain(ME);
  });

  test("ends a code after ten minutes and after five wrong tries, and sends five an hour", async () => {
    start();
    const late = await sendCode();
    now += 10 * MINUTE;
    expect((await send("/panel/code/use", late)).body.kind).toBe("code-refused");
    const guessed = await sendCode();
    for (let tried = 0; tried < 5; tried += 1) {
      await send("/panel/code/use", { ...guessed, code: "not it" });
    }
    expect((await send("/panel/code/use", guessed)).body.kind).toBe("code-refused");
    // One that is right belongs to the page that asked for it.
    const other = await sendCode();
    const swapped = { askedId: (await sendCode()).askedId, code: other.code };
    expect((await send("/panel/code/use", swapped)).body.kind).toBe("code-refused");
    expect((await send("/panel/code/send", {})).status).toBe(200);
    const sixth = await send("/panel/code/send", {});
    expect(sixth.status).toBe(429);
    expect(sixth.body.retryAfterSeconds).toBe(50 * 60);
  });

  test("with a passkey, a code opens it no more, and who came in by one elsewhere is out", async () => {
    start();
    const mine = cookieOf(await enter());
    const elsewhere = cookieOf(await enter());
    const waiting = await sendCode();
    mails = [];
    const key = new TestAuthenticator(panel);
    expect((await add(key, mine)).body.status).toBe("ok");
    expect(mails.map(({ subject, to }) => [to, subject])).toEqual([
      [ME, "What opens your Octant Connect panel changed"],
    ]);
    expect((await stateOf(mine)).status).toBe(200);
    expect((await stateOf(elsewhere)).status).toBe(401);
    expect(await ways()).toMatchObject({ passkey: true, code: false });
    expect((await send("/panel/code/use", waiting)).body.kind).toBe("code-refused");
    expect((await send("/panel/code/send", {})).body.kind).toBe("not-offered");
    const state = (await stateOf(cookieOf(await use(key)))).body;
    expect(state.you).toBe("My Mac");
    expect(state.log[0]).toMatchObject({ by: "Code", what: "add-passkey", about: "My Mac" });
  });

  test("with an authenticator app, a code needs one from there, which works once", async () => {
    const { cookie } = await opened();
    const wrong = await send("/panel/authenticator/add", { code: "000000" }, cookie);
    expect(wrong.body.kind).toBe("code-refused");
    const secret = await addApp(cookie);
    expect(mails.at(-1)?.text).toContain("An authenticator app was added");
    expect(await ways()).toMatchObject({ passkey: false, code: true, authenticator: true });
    expect((await send("/panel/authenticator/new", {}, cookie)).body.kind).toBe("not-allowed");
    expect(JSON.stringify((await stateOf(cookie)).body)).not.toContain(secret);

    expect((await enter()).body.kind).toBe("code-refused");
    const sent = await sendCode();
    const code = shown(secret);
    const almost = { ...sent, code: "0000 0000", authenticator: code };
    expect((await send("/panel/code/use", almost)).body.kind).toBe("code-refused");
    const both = cookieOf(await send("/panel/code/use", { ...sent, authenticator: code }));
    expect((await stateOf(both)).body.you).toBe("Code and authenticator app");
    expect((await enter(code)).body.kind).toBe("code-refused");

    // Beside a passkey it still opens, and taking it off ends what it opened.
    expect((await add(new TestAuthenticator(panel), both)).body.status).toBe("ok");
    expect(await ways()).toMatchObject({ passkey: true, code: true, authenticator: true });
    expect((await stateOf(cookie)).status).toBe(401);
    const removed = await send("/panel/act", { act: "remove-authenticator" }, both);
    expect(removed.body.status).toBe("ok");
    expect((await stateOf(both)).status).toBe(401);
    expect(await ways()).toMatchObject({ passkey: true, code: false, authenticator: false });
  });

  test("stops whoever reads the mail and guesses at the app, and says that it happened", async () => {
    const { cookie } = await opened();
    const secret = await addApp(cookie);
    const guess = async () => {
      const sent = await sendCode();
      const wrong = shown(secret) === "000000" ? "111111" : "000000";
      for (let tried = 0; tried < 5; tried += 1) {
        await send("/panel/code/use", { ...sent, authenticator: wrong });
      }
    };
    await guess();
    await guess();
    const { met, problems } = (await stateOf(cookie)).body;
    expect(met).toEqual([]);
    expect(problems).toHaveLength(10);
    expect(problems[0].what).toContain("wrong one from the authenticator app");
    const right = await enter(shown(secret));
    expect(right.status).toBe(429);
    expect(right.body.retryAfterSeconds).toBeGreaterThan(23 * 60 * 60);
    now += 24 * HOUR;
    expect((await enter(shown(secret))).body.status).toBe("ok");
  });

  test("a reset on the server ends the codes that were sent, and counts them anew", async () => {
    start();
    let last = await sendCode();
    for (let sent = 1; sent < 5; sent += 1) last = await sendCode();
    expect((await send("/panel/code/send", {})).status).toBe(429);
    admin("panel-reset");
    expect((await send("/panel/code/use", last)).body.kind).toBe("code-refused");
    expect((await enter()).body.status).toBe("ok");
  });

  test("adds nothing for somebody who has not opened it", async () => {
    start();
    const paths = [
      ["/panel/passkey/new", { name: "Theirs" }],
      ["/panel/authenticator/new", {}],
      ["/panel/authenticator/add", { code: "000000" }],
    ] as const;
    for (const [path, value] of paths) expect((await send(path, value)).status).toBe(401);
  });

  test("keeps what the authenticator app was given out of a backup", async () => {
    const { cookie } = await opened();
    const secret = await addApp(cookie);
    const copy = join(folder, "copy.sqlite");
    expect(admin("backup", copy).code).toBe(0);
    expect(readFileSync(copy).includes(secret)).toBe(false);
    expect(readdirSync(folder).filter((name) => name.startsWith("copy"))).toEqual(["copy.sqlite"]);
    expect(admin("backup", copy).code).toBe(1);
    expect(admin("restore", copy).code).toBe(0);
    expect((await ways()).authenticator).toBe(true);
  });

  test("refuses a passkey that is not its own, was not unlocked, or answered elsewhere", async () => {
    const { key } = await openedWithPasskey();
    expect((await use(new TestAuthenticator(panel))).body.kind).toBe("code-refused");
    const changes: PasskeyChange[] = [
      { flags: 0x01 | 0x08 | 0x10 },
      { rpId: "example.com" },
      { client: { origin: "https://example.com" } },
      { client: { challenge: "AAAA" } },
      { client: { crossOrigin: true } },
    ];
    for (const change of changes) expect((await use(key, change)).body.kind).toBe("code-refused");
    const asked = await send("/panel/passkey/ask", {});
    const value = { askedId: asked.body.askedId, credential: key.get(asked.body.options) };
    expect((await send("/panel/passkey/use", value)).body.status).toBe("ok");
    expect((await send("/panel/passkey/use", value)).body.kind).toBe("code-refused");
  });

  test("answers nothing without a sign-in, from another page, or under another name", async () => {
    const { cookie } = await opened();
    const act = { act: "add", email: "new@example.org" };
    expect((await call("/panel/state")).status).toBe(401);
    expect((await call("/panel/people")).status).toBe(401);
    expect((await send("/panel/act", act)).status).toBe(401);
    expect((await send("/panel/act", act, { cookie: "octant-connect-panel=x" })).status).toBe(401);
    expect(
      (await send("/panel/act", act, { ...cookie, origin: "https://example.com" })).status,
    ).toBe(403);
    expect(
      (await send("/panel/act", act, { ...cookie, "content-type": "text/plain" })).status,
    ).toBe(400);
    expect(
      (await call("/panel/state", { headers: { ...cookie, host: "evil.example" } })).status,
    ).toBe(404);
    expect((await call("/", { headers: { host: "evil.example" } })).status).toBe(404);
    expect(admin("people").message).toBe(ME);
  });

  test("closes when nobody is there, after eight hours, and when its passkey goes", async () => {
    const { cookie, key } = await openedWithPasskey();
    const state = async () => (await stateOf(cookie)).body;
    const news = () => call("/panel/state", { headers: { ...cookie, "octant-panel-news": "1" } });
    now += 14 * MINUTE;
    expect((await state()).status).toBe("ok");
    // The page asking for news by itself keeps nobody signed in.
    now += 14 * MINUTE;
    expect((await news()).status).toBe(200);
    now += 2 * MINUTE;
    expect((await news()).status).toBe(401);

    const again = cookieOf(await use(key));
    for (let at = 0; at < 8 * HOUR; at += 10 * MINUTE) {
      expect((await call("/panel/state", { headers: again })).status).toBe(200);
      now += 10 * MINUTE;
    }
    expect((await call("/panel/state", { headers: again })).status).toBe(401);

    const last = cookieOf(await use(key));
    expect(admin("panel-reset").message).toContain("Took 1 passkey off the panel.");
    expect((await call("/panel/state", { headers: last })).status).toBe(401);
    expect((await use(key)).body.kind).toBe("code-refused");
    // A code alone opens it again, and the server puts that one out too.
    const byCode = cookieOf(await enter());
    expect((await stateOf(byCode)).status).toBe(200);
    admin("panel-reset");
    expect((await stateOf(byCode)).status).toBe(401);
  });

  test("signs out only the one that asks", async () => {
    const { cookie, key } = await openedWithPasskey();
    const other = cookieOf(await use(key));
    expect((await send("/panel/sign-out", {}, cookie)).cookie).toContain("Max-Age=0");
    expect((await call("/panel/state", { headers: cookie })).status).toBe(401);
    expect((await call("/panel/state", { headers: other })).status).toBe(200);
  });

  test("serves everything its page loads, itself", async () => {
    start();
    const text = async (path: string) => {
      const response = await fetch(`${panel}${path}`);
      expect([path, response.status]).toEqual([path, 200]);
      return await response.text();
    };
    const html = await text("/");
    const css = await text("/panel.css");
    const named = [
      ...html.matchAll(/(?:href|src)="(\/[^"]+)"/g),
      ...css.matchAll(/url\("([^"]+)"\)/g),
    ].map(([, path]) => path ?? "");
    expect(named).toContain("/fonts/geist.woff2");
    const scripts = new Set(named.filter((path) => path.endsWith(".js")));
    for (const script of scripts) {
      for (const [, path] of (await text(script)).matchAll(/from "\.(\/[^"]+)"/g)) {
        scripts.add(path ?? "");
      }
    }
    expect([...scripts].sort()).toEqual([
      "/chart.js",
      "/credentials.js",
      "/ground.js",
      "/panel.js",
    ]);
    for (const path of named) await text(path);
    const face = await fetch(`${panel}/fonts/geist.woff2`);
    expect(face.headers.get("content-type")).toBe("font/woff2");
    // Nothing but the page's own address may be asked for anything.
    const policy = (await fetch(`${panel}/`)).headers.get("content-security-policy") ?? "";
    expect(policy).not.toContain("http");
    expect(policy).not.toContain("unsafe");
  });

  test("slows down whoever keeps trying", async () => {
    start();
    const seen: number[] = [];
    for (let tried = 0; tried < 32; tried += 1) {
      seen.push((await send("/panel/passkey/ask", {})).status);
    }
    expect(seen.filter((status) => status === 200)).toHaveLength(30);
    expect(seen.at(-1)).toBe(429);
  });

  test("decides who may sign in, and writes down who did what", async () => {
    const { act, cookie, state } = await opened();
    const people = async (find = "") =>
      (await call(`/panel/people?find=${find}`, { headers: cookie })).body.people.map(
        ({ email }: { email: string }) => email,
      );
    const rules = { act: "sign-up", mode: "waiting", perDay: 7, mostPeople: 70 };
    expect((await act(rules)).status).toBe("ok");
    expect(admin("sign-up").message).toContain("waiting list");
    expect((await act({ ...rules, perDay: 0 })).kind).toBe("invalid");

    admin("sign-up", "waiting");
    const store = new ConnectStore(folder, () => now);
    for (const email of ["one@example.org", "two@example.org"]) {
      const asked = { requestId: email, email, network: email, until: now + MINUTE, listed: false };
      expect(store.admissions.ask(asked).does).toBe("waits");
    }
    store.close();
    expect((await act({ act: "let-in", email: "one@example.org" })).status).toBe("ok");
    expect(mails.map(({ subject, to }) => [to, subject])).toEqual([
      ["one@example.org", "You can sign in to Octant Connect"],
    ]);
    expect((await act({ act: "let-in", email: "one@example.org" })).kind).toBe("not-found");
    expect((await act({ act: "decline", email: "two@example.org" })).status).toBe("ok");
    expect((await act({ act: "add", email: "Three@Example.org" })).status).toBe("ok");
    expect(await people()).toEqual([ME, "one@example.org", "three@example.org"]);
    expect(await people("ONE@")).toEqual(["one@example.org"]);
    // A search is text and nothing the database reads.
    expect(await people("%25")).toEqual([]);

    expect((await act({ act: "block", email: "one@example.org" })).status).toBe("ok");
    expect((await act({ act: "remove", email: "three@example.org" })).status).toBe("ok");
    expect(await people()).toEqual([ME]);
    const after = await state();
    expect(after.blocked.map(({ email }: { email: string }) => email)).toEqual(["one@example.org"]);
    expect(after.log.map((each: any) => `${each.by}: ${each.what} ${each.about}`)).toEqual([
      "Code: remove three@example.org",
      "Code: block one@example.org",
      "Code: add three@example.org",
      "Code: decline two@example.org",
      "Code: let-in one@example.org",
      "Code: sign-up waiting, 7 a day, 70 in all",
    ]);
    expect((await act({ act: "add", email: "not an address" })).kind).toBe("invalid");
    expect((await act({ act: "restore", email: ME })).kind).toBe("invalid");
  });

  /** Signs somebody in, which makes the account. */
  const withAccount = (...emails: ReadonlyArray<string>) => {
    const store = new ConnectStore(folder, () => now);
    for (const email of emails) {
      store.addAddress(email);
      store.signIn({ email, registration: registration(testKey(), "computer"), by: "email" });
    }
    store.close();
  };
  const logOf = async (state: () => Promise<any>) =>
    (await state()).log.map(({ about, what }: any) => `${what} ${about}`);

  test("makes plans, gives them to people, and writes down what changed", async () => {
    const { act, cookie, state } = await opened();
    const find = async (more = "") =>
      (await call(`/panel/people?${more}`, { headers: cookie })).body.people;
    const number = (name: string, most: string) => ({ number: name, most });
    const free = { room: "1 GB", people: "none", links: "100", "link-days": "none" };
    expect((await state()).plans).toEqual([
      { plan: "standard", name: "Standard", accounts: 0, numbers: free },
    ]);

    // Of what is sent only what is new is a change.
    const standard = {
      act: "change-plan",
      plan: "standard",
      name: "Free",
      numbers: [
        number("room", "100mb"),
        number("people", "5"),
        number("links", "100"),
        number("link-days", "30"),
      ],
    };
    expect((await act(standard)).status).toBe("ok");
    expect((await act(standard)).kind).toBe("not-found");
    expect((await act({ act: "add-plan", name: " Plus ", numbers: [] })).status).toBe("ok");
    withAccount(ME, "ben@example.org");
    const plus = (await state()).plans[1];
    expect((await state()).plans).toEqual([
      {
        plan: "standard",
        name: "Free",
        accounts: 2,
        numbers: { room: "100 MB", people: "5", links: "100", "link-days": "30" },
      },
      { plan: plus.plan, name: "Plus", accounts: 0, numbers: {} },
    ]);
    const change = (name: string, ...numbers: ReadonlyArray<object>) =>
      act({ act: "change-plan", plan: plus.plan, name, numbers });
    expect((await change("Plus", number("room", "25"), number("links", "none"))).status).toBe("ok");
    const give = (plan: string, lastDay = "", email = "ben@example.org") =>
      act({ act: "plan", email, plan, lastDay });
    expect((await give(plus.plan, "2027-12-31")).status).toBe("ok");
    expect((await give(plus.plan, "2027-12-31")).kind).toBe("not-found");
    expect(await find("find=ben")).toMatchObject([
      { mostBytes: 25 * GB, plan: { plan: plus.plan, lastDay: "2027-12-31" }, numbers: {} },
    ]);
    // Who has which, where somebody who has not signed in has none.
    admin("add", "new@example.com");
    const whose = async (plan: string) =>
      (await find(`plan=${plan}`)).map(({ email }: { email: string }) => email);
    expect(await whose(plus.plan)).toEqual(["ben@example.org"]);
    expect(await whose("standard")).toEqual([ME]);
    expect(await whose("nothing")).toEqual([]);
    expect((await find()).length).toBe(3);

    // The standard takes it back, and what the plan gave goes with it.
    expect((await give("standard")).status).toBe("ok");
    expect(await find("find=ben")).toMatchObject([
      { mostBytes: 100 * MB, plan: { plan: "standard" } },
    ]);
    expect((await give(plus.plan)).status).toBe("ok");
    expect((await change("Pro", number("links", ""))).status).toBe("ok");
    expect((await state()).plans[1]).toMatchObject({ name: "Pro", accounts: 1 });
    expect((await state()).plans[1].numbers).toEqual({ room: "25 GB" });
    expect((await act({ act: "remove-plan", plan: plus.plan })).status).toBe("ok");
    expect((await act({ act: "remove-plan", plan: plus.plan })).kind).toBe("not-found");
    expect(await find("find=ben")).toMatchObject([
      { mostBytes: 100 * MB, plan: { plan: "standard" } },
    ]);
    expect(await logOf(state)).toEqual([
      "remove-plan Pro, which 1 had",
      "change-plan Plus, now Pro: links standard",
      "plan ben@example.org: Plus",
      "plan ben@example.org: Free",
      "plan ben@example.org: Plus until 2027-12-31",
      "change-plan Plus: room 25 GB, links none",
      "add-plan Plus",
      "change-plan Standard, now Free: room 100 MB, people 5, link-days 30",
    ]);
  });

  test("takes back nothing that was changed on the server while a form was open", async () => {
    const { act, state } = await opened();
    await act({ act: "add-plan", name: "Plus", numbers: [] });
    const { plan } = (await state()).plans[1];
    expect(admin("plan", "rename", "Plus", "Pro").code).toBe(0);
    const numbers = [{ number: "room", most: "5GB" }];
    expect((await act({ act: "change-plan", plan, numbers })).status).toBe("ok");
    expect((await state()).plans[1]).toMatchObject({ name: "Pro", numbers: { room: "5 GB" } });

    const page = "https://octant.example.com";
    const terms = { terms: `${page}/terms`, privacy: `${page}/privacy`, from: "2027-02-01" };
    // There is nothing yet that the rest could stay as.
    expect((await act({ act: "terms", terms: terms.terms })).kind).toBe("invalid");
    await act({ act: "terms", ...terms });
    expect(admin("terms", terms.terms, terms.privacy, "2028-01-01").code).toBe(0);
    expect((await act({ act: "terms", privacy: `${page}/notice` })).status).toBe("ok");
    expect((await state()).terms).toMatchObject({
      terms: terms.terms,
      privacy: `${page}/notice`,
      from: "2028-01-01",
    });
  });

  test("changes no plan and gives none when something about it cannot be", async () => {
    const { act, cookie, state } = await opened();
    withAccount(ME);
    const number = (name: string, most: string) => ({ number: name, most });
    await act({ act: "add-plan", name: "Plus", numbers: [number("links", "7")] });
    const [, { plan }] = (await state()).plans;
    const before = (await state()).plans;
    const add = { act: "add-plan", name: "Team", numbers: [] };
    const change = { act: "change-plan", plan, name: "Plus", numbers: [] };
    const free = { act: "change-plan", plan: "standard", name: "Standard", numbers: [] };
    const give = { act: "plan", email: ME, plan, lastDay: "" };
    for (const [value, kind] of [
      [{ ...add, name: "  " }, "invalid"],
      [{ ...add, name: "ben@example.org" }, "invalid"],
      [{ ...add, name: "Remove" }, "invalid"],
      [{ ...add, name: "a".repeat(41) }, "invalid"],
      [{ ...add, name: "PLUS" }, "plan-name-taken"],
      [{ ...add, name: "standard" }, "plan-name-taken"],
      [{ ...add, numbers: [number("room", "much")] }, "invalid"],
      [{ ...change, name: "Standard" }, "plan-name-taken"],
      [{ ...change, numbers: [number("links", "8"), number("room", "0")] }, "invalid"],
      [{ ...change, numbers: [number("friends", "8")] }, "invalid"],
      [{ ...change, plan: "nothing" }, "not-found"],
      [change, "not-found"],
      [{ ...free, numbers: [number("links", "8"), number("room", "")] }, "invalid"],
      [{ act: "remove-plan", plan: "standard" }, "invalid"],
      [{ act: "remove-plan", plan: "nothing" }, "not-found"],
      [{ ...give, email: "nobody@example.com" }, "not-found"],
      [{ ...give, plan: "nothing" }, "not-found"],
      [{ ...give, lastDay: "2026-12-25" }, "invalid"],
      [{ ...give, lastDay: "2027-02-30" }, "invalid"],
      [{ ...give, plan: "standard", lastDay: "2027-12-31" }, "invalid"],
      [{ ...give, plan: "standard" }, "not-found"],
    ] as const) {
      expect([value, (await act(value)).kind]).toEqual([value, kind]);
    }
    expect((await state()).plans).toEqual(before);
    const [me] = (await call("/panel/people", { headers: cookie })).body.people;
    expect(me.plan).toEqual({ plan: "standard" });
    expect((await state()).log.length).toBe(1);
  });

  test("gives one account numbers of its own, and writes down what changed", async () => {
    const { act, cookie, state } = await opened();
    const people = async () => (await call("/panel/people", { headers: cookie })).body.people;
    const number = (name: string, most: string, lastDay = "") => ({ number: name, most, lastDay });
    const set = (numbers: ReadonlyArray<object>, email = ME) =>
      act({ act: "allowance", numbers, email });
    admin("allowance", "room", "100MB");

    // Nobody has numbers before they have an account.
    expect((await set([number("room", "5")])).kind).toBe("not-found");
    expect(await people()).toMatchObject([{ email: ME, hasAccount: false, numbers: {} }]);
    withAccount(ME);
    const own = [
      number("room", "25 GB", "2027-12-31"),
      number("links", "none"),
      number("link-days", ""),
    ];
    expect((await set(own)).status).toBe("ok");
    expect(await people()).toMatchObject([
      {
        email: ME,
        mostBytes: 25 * GB,
        numbers: { room: { most: "25 GB", lastDay: "2027-12-31" }, links: { most: "none" } },
      },
    ]);
    // One that says the same as it did stays the same to the last byte, also with another day.
    const beside = new ConnectStore(folder, () => now);
    const [accountId, uneven] = [beside.accountId(ME) ?? "", 1_572_864_001];
    beside.allowances.setOwn(accountId, "room", { most: uneven, lastDay: undefined });
    const shown = (await people())[0].numbers.room.most;
    expect((await set([number("room", shown)])).kind).toBe("not-found");
    expect((await set([number("room", shown, "2027-12-31")])).status).toBe("ok");
    expect(beside.allowances.own(accountId).get("room")?.most).toBe(uneven);
    beside.close();
    expect((await set([number("room", "none", "2027-12-31")])).status).toBe("ok");
    expect((await people())[0].mostBytes).toBeUndefined();
    expect((await set([number("room", "")])).status).toBe("ok");
    expect(await people()).toMatchObject([
      { mostBytes: 100 * MB, numbers: { links: { most: "none" } } },
    ]);
    expect(await logOf(state)).toEqual([
      `allowance ${ME}: room by the plan`,
      `allowance ${ME}: room none until 2027-12-31`,
      `allowance ${ME}: room 1.465 GB until 2027-12-31`,
      `allowance ${ME}: room 25 GB until 2027-12-31, links none`,
    ]);

    // One that cannot be read keeps the others from being changed too.
    for (const numbers of [
      [number("links", "7"), number("room", "much")],
      [number("links", "7"), number("room", "5", "2026-12-25")],
      [number("links", "7"), number("room", "5", "2027-02-30")],
      [number("links", "7"), number("room", "", "2027-12-31")],
      [number("links", "7"), number("friends", "5")],
      [],
    ]) {
      expect((await set(numbers)).kind).toBe("invalid");
    }
    expect((await act({ act: "allowance", numbers: [number("room", "5")] })).kind).toBe("invalid");
    expect((await set([number("room", "5")], "nobody@example.com")).kind).toBe("not-found");
    expect((await people())[0].numbers).toEqual({ links: { most: "none" } });
  });

  test("sets the terms, says who accepted them, and takes them away", async () => {
    const { act, cookie, state } = await opened();
    withAccount(ME, "ben@example.org");
    const people = async () => (await call("/panel/people", { headers: cookie })).body.people;
    const page = "https://octant.example.com";
    const terms = { terms: `${page}/terms`, privacy: `${page}/privacy`, from: "2027-02-01" };
    expect((await state()).terms).toBeUndefined();
    for (const wrong of [
      { ...terms, terms: "http://octant.example.com/terms" },
      { ...terms, privacy: "octant.example.com/privacy" },
      { ...terms, from: "2027-02-30" },
      { ...terms, from: "" },
    ]) {
      expect((await act({ act: "terms", ...wrong })).kind).toBe("invalid");
    }
    expect((await act({ act: "terms", ...terms })).status).toBe("ok");
    expect((await act({ act: "terms", ...terms })).kind).toBe("not-found");
    expect((await state()).terms).toEqual({ ...terms, accounts: 2, accepted: 0 });

    const beside = new ConnectStore(folder, () => now);
    beside.terms.accept(beside.accountId("ben@example.org") ?? "", terms.from, "octant");
    beside.close();
    expect((await state()).terms).toMatchObject({ accounts: 2, accepted: 1 });
    expect(await people()).toMatchObject([
      { email: "ben@example.org", accepted: { from: terms.from, at: now, by: "octant" } },
      { email: ME },
    ]);
    expect((await people())[1].accepted).toBeUndefined();
    // A corrected link is the same terms, and another day is not.
    expect((await act({ act: "terms", ...terms, terms: `${page}/new` })).status).toBe("ok");
    expect((await state()).terms.accepted).toBe(1);
    expect((await act({ act: "terms", ...terms, from: "2028-01-01" })).status).toBe("ok");
    expect((await state()).terms.accepted).toBe(0);
    expect((await act({ act: "no-terms" })).status).toBe("ok");
    expect((await act({ act: "no-terms" })).kind).toBe("not-found");
    expect((await state()).terms).toBeUndefined();
    const { privacy } = terms;
    expect(await logOf(state)).toEqual([
      "no-terms ",
      `terms that hold from 2028-01-01: ${page}/terms and ${privacy}`,
      `terms that hold from 2027-02-01: ${page}/new and ${privacy}`,
      `terms that hold from 2027-02-01: ${page}/terms and ${privacy}`,
    ]);
  });

  test("says how long an account that nobody uses is kept", async () => {
    const { act, state } = await opened();
    expect((await state()).unusedMonths).toBeUndefined();
    for (const months of [0, 5, 121, 12.5]) {
      expect((await act({ act: "unused", months })).kind).toBe("invalid");
    }
    expect((await act({ act: "unused" })).kind).toBe("not-found");
    expect((await act({ act: "unused", months: 24 })).status).toBe("ok");
    expect((await act({ act: "unused", months: 24 })).kind).toBe("not-found");
    expect((await state()).unusedMonths).toBe(24);
    expect(admin("unused").message).toContain("24 months");
    expect((await act({ act: "unused" })).status).toBe("ok");
    expect((await state()).unusedMonths).toBeUndefined();
    expect(await logOf(state)).toEqual(["unused are kept", "unused are deleted after 24 months"]);
  });

  test("forgets somebody, also in what it wrote down, and shows whose account is about to go", async () => {
    const { act, cookie, state } = await opened();
    const ben = "ben@example.org";
    withAccount(ME, ben);
    const people = async () => (await call("/panel/people", { headers: cookie })).body.people;
    await act({
      act: "allowance",
      email: ben,
      numbers: [{ number: "links", most: "7", lastDay: "" }],
    });
    const beside = new ConnectStore(folder, () => now);
    beside.departures.setOrder(beside.accountId(ben) ?? "", undefined);
    beside.close();
    expect((await people()).map(({ goesAt }: any) => goesAt)).toEqual([
      now + CONNECT_LEAVING_MS,
      undefined,
    ]);
    expect((await act({ act: "forget", email: ben })).status).toBe("ok");
    expect((await act({ act: "forget", email: ben })).kind).toBe("not-found");
    expect((await people()).map(({ email }: any) => email)).toEqual([ME]);
    expect(await logOf(state)).toEqual([
      "forget a deleted address",
      "allowance a deleted address: links 7",
    ]);
    expect(JSON.stringify(await state())).not.toContain(ben);
  });

  test("says that a passkey's name is taken", async () => {
    const { cookie } = await openedWithPasskey();
    expect((await add(new TestAuthenticator(panel), cookie)).body.kind).toBe("name-taken");
    const phone = await add(new TestAuthenticator(panel), cookie, "My phone");
    expect(phone.body.status).toBe("ok");
  });

  test("lets one passkey take another off, and a code opens it again after the last", async () => {
    const { cookie } = await openedWithPasskey();
    const remove = (name: string, by: Record<string, string>) =>
      send("/panel/act", { act: "remove-passkey", name }, by);
    const phone = new TestAuthenticator(panel);
    await add(phone, cookie, "My phone");
    const other = cookieOf(await use(phone));
    expect((await remove("My Mac", other)).body.status).toBe("ok");
    expect((await stateOf(cookie)).status).toBe(401);
    expect((await remove("My phone", other)).body.status).toBe("ok");
    expect((await stateOf(other)).status).toBe(401);
    expect(mails.at(-1)?.text).toContain("A passkey was taken off");
    expect((await enter()).body.status).toBe("ok");
  });

  test("says how the server is, and what went wrong without naming anybody", async () => {
    const { state } = await opened();
    expect((await state()).backedUpAt).toBeUndefined();
    admin("backup", join(folder, "copy.sqlite"));
    mailFails = true;
    await fetch(`${service?.address ?? ""}/v1/sign-in/email`, {
      method: "POST",
      body: JSON.stringify({
        registration: {
          publicKey: await spki(),
          name: "Phone",
          platform: "ios",
          role: "device",
        },
        email: ME,
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const seen = await state();
    expect(seen.backedUpAt).toBe(START);
    expect(seen.problems).toEqual([
      { at: START, what: "A code could not be mailed. The mail server answered 550." },
    ]);
    expect(seen.met).toEqual([{ what: "mail-failed", count: 1, lastAt: START }]);
    expect(seen.server.memory.total).toBeGreaterThan(seen.server.memory.used);
    expect(seen.day.points).toEqual([{ at: START, carriedBytes: 0, computers: 0, connections: 0 }]);
    expect(seen.server.disk.total).toBeGreaterThan(0);
    expect(seen.kept).toEqual({ takes: false, used: 0, total: 10 * GB });
    expect(seen.use).toMatchObject({ sockets: 0, mostSockets: 100, computers: 0, connections: 0 });
  });
});

async function spki(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
}
