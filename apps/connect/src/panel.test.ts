import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAdmin } from "./adminCli.ts";
import { readConnectConfig } from "./config.ts";
import { type PasskeyChange, TestAuthenticator } from "./connect.test-support.ts";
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

afterEach(() => {
  service?.stop();
  service = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  mails = [];
  mailFails = false;
});

function start(): void {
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
      smtp: {
        host: "mail.example.com",
        port: 587,
        security: "starttls",
        user: undefined,
        password: undefined,
        from: "octant@example.com",
      },
      provider: undefined,
      share: undefined,
      trustProxy: true,
      accountMegabits: 200,
      maxSockets: 100,
      panel: { address: panel, port },
    },
    {
      clock: () => now,
      sendMail: async (mail) => {
        if (mailFails) throw new Error("The mail server answered 550.");
        mails.push(mail);
      },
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

const printed = () => admin("panel-code").message.split("\n")[0] ?? "";
async function add(key: TestAuthenticator, name = "My Mac", code = printed()): Promise<Said> {
  const asked = await send("/panel/passkey/new", { code, name });
  if (asked.body.status !== "ok") return asked;
  const credential = key.create(asked.body.options);
  return await send("/panel/passkey/add", { askedId: asked.body.askedId, code, name, credential });
}
async function use(key: TestAuthenticator, change?: PasskeyChange): Promise<Said> {
  const asked = await send("/panel/passkey/ask", {});
  const credential = key.get(asked.body.options, change);
  return await send("/panel/passkey/use", { askedId: asked.body.askedId, credential });
}
async function opened() {
  start();
  const key = new TestAuthenticator(panel);
  const cookie = cookieOf(await add(key));
  const state = async () => (await call("/panel/state", { headers: cookie })).body;
  const act = async (value: object) => (await send("/panel/act", value, cookie)).body;
  return { key, cookie, state, act };
}

describe("the panel", () => {
  test("listens nowhere unless it is set up, and never on the service's own address", async () => {
    start();
    for (const path of ["/panel/state", "/panel.js", "/panel/passkey/ask"]) {
      const answer = await fetch(`${service?.listening ?? ""}${path}`, {
        method: path.endsWith("ask") ? "POST" : "GET",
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
        OCTANT_CONNECT_PANEL_ADDRESS: address,
      });
      expect(refused.status).toBe("refused");
    }
    const right = read({
      OCTANT_CONNECT_ADDRESS: "https://connect.example.com",
      OCTANT_CONNECT_PANEL_ADDRESS: "https://connect.example.ts.net",
    });
    expect(right.status === "ok" && right.config.panel).toEqual({
      address: "https://connect.example.ts.net",
      port: 4120,
    });
  });

  test("opens with a passkey a code from the server added, and the code works once", async () => {
    start();
    const key = new TestAuthenticator(panel);
    const code = printed();
    expect((await add(key, "My Mac", "ABCD-EFGH-JKLM-NPQR")).body.kind).toBe("code-refused");
    const added = await add(key, "My Mac", code);
    expect(added.body.status).toBe("ok");
    expect(added.cookie).toContain("HttpOnly; SameSite=Strict");
    expect((await add(new TestAuthenticator(panel), "Another", code)).body.kind).toBe(
      "code-refused",
    );
    const used = await use(key);
    expect(used.body.status).toBe("ok");
    const state = (await call("/panel/state", { headers: cookieOf(used) })).body;
    expect(state.you).toBe("My Mac");
    expect(state.log[0]).toMatchObject({ what: "add-passkey", about: "My Mac" });
  });

  test("a code from the server ends after ten minutes, and with the next one", async () => {
    start();
    const first = printed();
    const second = printed();
    expect((await add(new TestAuthenticator(panel), "One", first)).body.kind).toBe("code-refused");
    now += 11 * MINUTE;
    expect((await add(new TestAuthenticator(panel), "One", second)).body.kind).toBe("code-refused");
  });

  test("refuses a passkey that is not its own, was not unlocked, or answered elsewhere", async () => {
    const { key } = await opened();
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
    const { cookie, key, state } = await opened();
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
    admin("panel-reset");
    expect((await call("/panel/state", { headers: last })).status).toBe(401);
    expect((await use(key)).body.kind).toBe("code-refused");
  });

  test("signs out only the one that asks", async () => {
    const { cookie, key } = await opened();
    const other = cookieOf(await use(key));
    expect((await send("/panel/sign-out", {}, cookie)).cookie).toContain("Max-Age=0");
    expect((await call("/panel/state", { headers: cookie })).status).toBe(401);
    expect((await call("/panel/state", { headers: other })).status).toBe(200);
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
      "My Mac: remove three@example.org",
      "My Mac: block one@example.org",
      "My Mac: add three@example.org",
      "My Mac: decline two@example.org",
      "My Mac: let-in one@example.org",
      "My Mac: sign-up waiting, 7 a day, 70 in all",
      "The server: add-passkey My Mac",
    ]);
    expect((await act({ act: "add", email: "not an address" })).kind).toBe("invalid");
    expect((await act({ act: "restore", email: ME })).kind).toBe("invalid");
  });

  test("says that a passkey's name is taken, and keeps the code for another", async () => {
    await opened();
    const code = printed();
    expect((await add(new TestAuthenticator(panel), "My Mac", code)).body.kind).toBe("name-taken");
    expect((await add(new TestAuthenticator(panel), "My phone", code)).body.status).toBe("ok");
  });

  test("keeps the last passkey, and lets a second take the first one off", async () => {
    const { act, cookie } = await opened();
    expect((await act({ act: "remove-passkey", name: "My Mac" })).kind).toBe("not-allowed");
    const other = cookieOf(await add(new TestAuthenticator(panel), "My phone"));
    const removed = await send("/panel/act", { act: "remove-passkey", name: "My Mac" }, other);
    expect(removed.body.status).toBe("ok");
    expect((await call("/panel/state", { headers: cookie })).status).toBe(401);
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
    const said = await state();
    expect(said.backedUpAt).toBe(START);
    expect(said.problems).toEqual([
      { at: START, what: "A code could not be mailed. The mail server answered 550." },
    ]);
    expect(said.met).toEqual([{ what: "mail-failed", count: 1, lastAt: START }]);
    expect(said.server.memory.total).toBeGreaterThan(said.server.memory.used);
    expect(said.server.disk.total).toBeGreaterThan(0);
    expect(said.use).toMatchObject({ sockets: 0, mostSockets: 100, computers: 0, connections: 0 });
    now += 25 * HOUR;
    expect(admin("panel-code").code).toBe(0);
  });
});

async function spki(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
}
