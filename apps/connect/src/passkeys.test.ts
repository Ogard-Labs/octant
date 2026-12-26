import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ConnectRole,
  type ConnectWayBack,
  decodeConnectAbout,
  decodeConnectAccount,
  decodeConnectPasskeys,
  decodeConnectSignedIn,
} from "@octant/contracts/octant-connect";
import { decodeConnectCircleState } from "@octant/contracts/octant-connect-circle";
import { readConnectReturnLink } from "@octant/domain/octant-connect-policy";
import { runAdmin } from "./adminCli.ts";
import {
  computerClaim,
  computerMember,
  proofFor,
  registration,
  signedList,
  TestAuthenticator,
  TestBrowser,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import type { Mail } from "./mail.ts";
import { passkeyHost } from "./passkeys.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";

// Each test starts the service on a disk of its own, and a busy CI runner can
// hold one start back for longer than the 5 seconds a test gets.
setDefaultTimeout(30_000);

const ME = "me@example.com";
const START = Date.parse("2026-12-22T08:00:00.000Z");
const HOST = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const OTHER_HOST = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12";
const LOOPBACK: ConnectWayBack = { kind: "loopback", port: 54_321 };
const APP: ConnectWayBack = { kind: "app" };

let service: ConnectService | undefined;
let folder = "";
let now = START;
let mails: Mail[] = [];

afterEach(() => {
  browser?.close();
  browser = undefined;
  failing = undefined;
  service?.stop();
  service = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  mails = [];
});

/** By name, since a browser makes no passkey for `127.0.0.1`. */
function start(host = "localhost"): string {
  folder = mkdtempSync(join(tmpdir(), "octant-passkeys-"));
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const { port } = taken;
  void taken.stop(true);
  const address = `http://${host}:${String(port)}`;
  service = startConnectService(
    {
      host: "127.0.0.1",
      port: port ?? 0,
      address,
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
      panel: undefined,
    },
    { clock: () => now, sendMail: async (mail) => void mails.push(mail) },
  );
  return address;
}

function admin(...args: string[]) {
  const store = new ConnectStore(folder, () => now);
  try {
    return runAdmin(args, store);
  } finally {
    store.close();
  }
}

let caller = 0;
async function send(
  method: string,
  path: string,
  body: string,
  headers: Readonly<Record<string, string>>,
  // Tests read whatever came back.
): Promise<any> {
  caller += 1;
  const from = `10.0.${String((caller >> 8) & 255)}.${String(caller & 255)}`;
  const response = await fetch(`${service?.listening ?? ""}${path}`, {
    method,
    headers: { "x-forwarded-for": from, ...headers },
    ...(body === "" ? {} : { body }),
  });
  return await response.json();
}

/** One request an app signs. */
async function ask(method: string, path: string, value?: unknown, key?: TestKey): Promise<any> {
  const body = value === undefined ? "" : JSON.stringify(value);
  const proof = (by: TestKey) =>
    proofFor(by, { method, path, body }, { address: service?.address ?? "", at: now });
  return await send(
    method,
    path,
    body,
    key === undefined ? {} : { "octant-connect-proof": proof(key) },
  );
}

/** One message from this service's own page. */
const fromPage = (step: "start" | "ask" | "answer", value: unknown, change = {}): Promise<any> =>
  send("POST", `/sign-in/passkey/${step}`, JSON.stringify(value), {
    "content-type": "application/json",
    origin: service?.address ?? "",
    ...change,
  });

const complete = (key: TestKey, requestId: string, code: string) =>
  ask("POST", "/v1/sign-in/complete", { requestId, code }, key);

/** Signs in with a mailed code, which shows nothing about the person. */
async function signIn(role: ConnectRole, name = "Phone"): Promise<TestKey> {
  const key = testKey();
  const started = await ask("POST", "/v1/sign-in/email", {
    registration: registration(key, role, name, role === "device" ? "ios" : "macos"),
    email: ME,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const code = /Your code is (\d{4} \d{4})/.exec(mails.at(-1)?.text ?? "")?.[1] ?? "";
  expect((await complete(key, started.requestId, code)).status).toBe("signed-in");
  return key;
}

interface Computer {
  readonly key: TestKey;
  readonly identity: TestKey;
}

async function computer(name: string, hostId: string): Promise<Computer> {
  const key = await signIn("desktop", name);
  const identity = testKey();
  const claimed = await ask(
    "PUT",
    "/v1/circle/computer",
    computerClaim(key, identity, hostId),
    key,
  );
  expect(claimed.status).toBe("ok");
  return { key, identity };
}

/** Studio, which started the list and accepted nobody. */
async function studioIn(): Promise<Computer> {
  const studio = await computer("Studio", HOST);
  const member = computerMember(studio.identity, HOST);
  const entries = signedList(studio.identity, [{ kind: "start", member }], now);
  const write = { after: 0, entries, startOver: true };
  expect((await ask("POST", "/v1/circle", write, studio.key)).status).toBe("ok");
  return studio;
}

/** Mini, which Studio accepted: a write, and one more that takes it off again. */
async function miniIn(studio: Computer) {
  const mini = await computer("Mini", OTHER_HOST);
  const changes = [
    { kind: "start", member: computerMember(studio.identity, HOST) },
    { kind: "accept", member: computerMember(mini.identity, OTHER_HOST) },
    { kind: "remove", member: mini.identity.fingerprint },
  ] as const;
  const entries = signedList(studio.identity, changes, START);
  const write = async (after: number) => {
    const next = { after, entries: entries.slice(after, after + 1) };
    expect((await ask("POST", "/v1/circle", next, studio.key)).status).toBe("ok");
  };
  await write(1);
  return { ...mini, takeOff: () => write(2) };
}

/** The browser's part of adding a passkey, up to the code it carries back. */
async function make(key: TestKey, authenticator: TestAuthenticator) {
  const started = await ask("POST", "/v1/account/browser", { add: "passkey", back: LOOPBACK }, key);
  const { requestId } = started;
  const { options } = await fromPage("ask", { requestId });
  const credential = authenticator.create(options);
  const { back } = await fromPage("answer", { requestId, credential });
  return { requestId, options, code: back?.code as string };
}

const finish = (key: TestKey, { code, requestId }: { code: string; requestId: string }) =>
  ask("POST", "/v1/account/browser/complete", { requestId, code }, key);

async function withPasskey() {
  const address = start();
  const studio = await studioIn();
  const authenticator = new TestAuthenticator(address);
  expect((await finish(studio.key, await make(studio.key, authenticator))).status).toBe("done");
  return { address, studio, authenticator };
}

/** Asks for a sign-in with a passkey and answers what its page is given. */
async function begin(key: TestKey, back = LOOPBACK, role: ConnectRole = "device") {
  const wanted = { registration: registration(key, role), with: "passkey", back };
  const { openUrl, requestId } = await ask("POST", "/v1/sign-in/browser", wanted);
  return { openUrl: openUrl as string, requestId: requestId as string };
}

async function use(authenticator: TestAuthenticator, requestId: string) {
  const { options } = await fromPage("ask", { requestId });
  return await fromPage("answer", { requestId, credential: authenticator.get(options) });
}

const buffer = (text: string) => Uint8Array.from(Buffer.from(text, "base64url")).buffer;
const text = (data: Uint8Array) => Buffer.from(data).toString("base64url");

/** What a page finds in its browser: buffers in, buffers out. */
const credentialsOf = (authenticator: TestAuthenticator) => ({
  create: async ({ publicKey }: any) => {
    if (publicKey.excludeCredentials.some((held: any) => text(held.id) === authenticator.id)) {
      throw new DOMException("It is here already.", "InvalidStateError");
    }
    const { algorithm, id, ...made } = authenticator.create({
      challenge: text(publicKey.challenge),
      rp: publicKey.rp,
      user: { id: text(publicKey.user.id) },
    });
    return {
      id,
      response: {
        clientDataJSON: buffer(made.clientDataJSON),
        getAuthenticatorData: () => buffer(made.authenticatorData),
        getPublicKey: () => buffer(made.publicKey),
        getPublicKeyAlgorithm: () => algorithm,
      },
    };
  },
  get: async ({ publicKey }: any) => {
    const { id, ...said } = authenticator.get({
      challenge: text(publicKey.challenge),
      rpId: publicKey.rpId,
    });
    const response = Object.fromEntries(
      Object.entries(said).map(([name, value]) => [name, buffer(value)]),
    );
    return { id, response };
  },
});

/** The connection is gone, or something in front of the service answers for it. */
const FAILURES = {
  offline: async (): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  },
  "a proxy answers": async () => new Response("<html>Bad gateway</html>", { status: 502 }),
  "a proxy answers in JSON": async () => Response.json({ error: "bad gateway" }, { status: 502 }),
} as const;
/** What a page's own requests come to instead of reaching the service. */
let failing: (() => Promise<Response>) | undefined;
let browser: TestBrowser | undefined;
let opened = 0;
/** Opens a page of this service and runs its own script, against the service. */
async function openPage(url: string, script: string, credentials: unknown, pages = "./page") {
  const { address = "", listening = "" } = service ?? {};
  const { fetch } = globalThis;
  const page = url.replace(address, listening);
  const html = await (await fetch(page)).text();
  browser = new TestBrowser({
    html,
    url,
    credentials,
    fetch: async (path, init) => {
      // The tests' own requests name the service in full.
      if (path.startsWith("http")) return await fetch(path, init);
      if (failing !== undefined) return await failing();
      caller += 1;
      const from = `10.1.${String((caller >> 8) & 255)}.${String(caller & 255)}`;
      const headers = { ...init?.headers, origin: address, "x-forwarded-for": from };
      return await fetch(`${listening}${path}`, { ...init, headers });
    },
  });
  // Under a name of its own, since a script runs once for each.
  opened += 1;
  await import(`${pages}/${script}?opened=${String(opened)}`);
  return browser;
}

const passkeysOf = async (key: TestKey) =>
  decodeConnectPasskeys(await ask("GET", "/v1/passkeys", undefined, key)).passkeys;

describe("a passkey", () => {
  test("signs in the app that asked, once, and says what is asked for", async () => {
    const { address, authenticator } = await withPasskey();
    const key = testKey();
    const { openUrl, requestId } = await begin(key);
    expect(openUrl).toBe(`${address}/sign-in/passkey?request=${requestId}`);
    const asked = await fromPage("ask", { requestId });
    expect(asked).toEqual({
      status: "ok",
      does: "sign-in",
      platform: "ios",
      options: {
        challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        rpId: "localhost",
        userVerification: "required",
        timeout: 120_000,
      },
    });
    const credential = authenticator.get(asked.options);
    const { back, status } = await fromPage("answer", { requestId, credential });
    expect(status).toBe("ok");
    expect(back).toEqual({
      kind: "loopback",
      action: "http://127.0.0.1:54321/octant-connect/return",
      requestId,
      code: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
    });
    expect((await complete(testKey(), requestId, back.code)).kind).toBe("code-refused");
    expect((await complete(key, requestId, "A".repeat(32))).kind).toBe("code-refused");
    const done = await complete(key, requestId, back.code);
    expect(done).toMatchObject({ status: "signed-in", email: ME });
    expect((await complete(key, requestId, back.code)).kind).toBe("code-refused");
    expect((await fromPage("answer", { requestId, credential })).kind).toBe("code-refused");
    expect((await fromPage("ask", { requestId })).kind).toBe("code-refused");
  });

  test("comes back to the phone app by its link, and not after a minute", async () => {
    const { authenticator } = await withPasskey();
    const key = testKey();
    const { requestId } = await begin(key, APP);
    const { back } = await use(authenticator, requestId);
    expect(back.kind).toBe("app");
    const read = readConnectReturnLink(back.url);
    expect(read?.requestId).toBe(requestId);
    now += 60_000;
    expect((await complete(key, requestId, read?.code ?? "")).kind).toBe("code-refused");
    const again = await begin(key, APP);
    const { back: soon } = await use(authenticator, again.requestId);
    now += 59_000;
    const code = readConnectReturnLink(soon.url)?.code ?? "";
    expect((await complete(key, again.requestId, code)).status).toBe("signed-in");
  });

  test("answers each challenge once, whatever comes of it", async () => {
    const { address, authenticator } = await withPasskey();
    const { requestId } = await begin(testKey());
    const first = await fromPage("ask", { requestId });
    const second = await fromPage("ask", { requestId });
    const answer = (credential: unknown) => fromPage("answer", { requestId, credential });
    // Only the page that asked last is answered, and a wrong answer spends what it was given.
    expect((await answer(authenticator.get(first.options))).kind).toBe("code-refused");
    expect((await answer(authenticator.get(second.options))).kind).toBe("code-refused");
    const { options } = await fromPage("ask", { requestId });
    expect((await answer(new TestAuthenticator(address).get(options))).kind).toBe("code-refused");
    expect((await use(authenticator, requestId)).status).toBe("ok");
  });

  test("is refused once it is removed, also on its way back from the browser", async () => {
    const { authenticator, studio } = await withPasskey();
    const key = testKey();
    const { requestId } = await begin(key);
    const { back } = await use(authenticator, requestId);
    const [held] = await passkeysOf(studio.key);
    await ask("POST", "/v1/passkeys/remove", { passkeyId: held?.passkeyId }, studio.key);
    expect((await complete(key, requestId, back.code)).kind).toBe("code-refused");
  });

  test("shows who the person is for half an hour, while it is still there", async () => {
    const { authenticator, studio } = await withPasskey();
    const signedIn = async () => {
      const key = testKey();
      const { requestId } = await begin(key);
      const { back } = await use(authenticator, requestId);
      await complete(key, requestId, back.code);
      return key;
    };
    const account = async (key: TestKey) => (await ask("GET", "/v1/account", undefined, key)).kind;
    // Nobody accepted it, so without that it could read nothing.
    const mailed = await signIn("device");
    const key = await signedIn();
    expect([await account(key), await account(mailed)]).toEqual([undefined, "not-allowed"]);
    now += 30 * 60_000;
    expect(await account(key)).toBe("not-allowed");
    const again = await signedIn();
    expect(await account(again)).toBeUndefined();
    const [held] = await passkeysOf(studio.key);
    expect(held?.lastUsedAt).toBe(new Date(now).toISOString() as never);
    const remove = { passkeyId: held?.passkeyId };
    expect((await ask("POST", "/v1/passkeys/remove", remove, studio.key)).status).toBe("done");
    expect(await account(again)).toBe("not-allowed");
    expect((await use(authenticator, (await begin(testKey())).requestId)).kind).toBe(
      "code-refused",
    );
  });

  test("starts the list over where a mailed code may not", async () => {
    const { authenticator } = await withPasskey();
    const startOver = async (key: TestKey) => {
      const identity = testKey();
      await ask("PUT", "/v1/circle/computer", computerClaim(key, identity, OTHER_HOST), key);
      const member = computerMember(identity, OTHER_HOST);
      const entries = signedList(identity, [{ kind: "start", member }], now);
      return await ask("POST", "/v1/circle", { after: 0, entries, startOver: true }, key);
    };
    expect((await startOver(await signIn("desktop"))).kind).toBe("not-allowed");
    const key = testKey();
    const { requestId } = await begin(key, LOOPBACK, "desktop");
    const { back } = await use(authenticator, requestId);
    await complete(key, requestId, back.code);
    expect((await startOver(key)).status).toBe("ok");
  });

  test("leaves every answer one an older app can read", async () => {
    const { authenticator } = await withPasskey();
    const key = testKey();
    const { requestId } = await begin(key);
    const { back } = await use(authenticator, requestId);
    const done = decodeConnectSignedIn(await complete(key, requestId, back.code));
    expect(Object.keys(done).sort()).toEqual(["email", "entryId", "status"]);
    const account = decodeConnectAccount(await ask("GET", "/v1/account", undefined, key));
    expect(account.entries.map(({ signedInBy }) => signedInBy)).toEqual(["email", "email"]);
    decodeConnectCircleState(await ask("GET", "/v1/circle", undefined, key));
    decodeConnectAbout(await ask("GET", "/v1/about"));
  });
});

describe("this service's own page", () => {
  test("signs in with a request no link can be made of", async () => {
    const { authenticator, studio } = await withPasskey();
    const key = testKey();
    const started = await fromPage("start", {
      registration: registration(key, "device", "Web browser", "browser"),
    });
    const { options, requestId } = started;
    const page = `${service?.listening ?? ""}/sign-in/passkey?request=${String(requestId)}`;
    expect((await fetch(page)).status).toBe(410);
    expect((await fromPage("ask", { requestId })).kind).toBe("code-refused");
    const credential = authenticator.get(options);
    const { back } = await fromPage("answer", { requestId, credential });
    expect(back).toEqual({ kind: "page", code: expect.any(String) });
    expect((await complete(key, requestId, back.code)).status).toBe("signed-in");
    const { entries } = await ask("GET", "/v1/account", undefined, key);
    expect(entries.map(({ name }: { name: string }) => name)).toEqual(["Studio", "Web browser"]);
    const out = { kind: "one", entryId: entries[0].entryId };
    expect((await ask("POST", "/v1/account/sign-out", out, key)).status).toBe("done");
    expect((await ask("GET", "/v1/account", undefined, studio.key)).kind).toBe("not-signed-in");
  });

  test("for an app's sign-in may send its form to that app alone", async () => {
    const { authenticator } = await withPasskey();
    const open = async (requestId: string) => {
      const path = `/sign-in/passkey?request=${requestId}`;
      const page = await fetch(`${service?.listening ?? ""}${path}`);
      const policy = page.headers.get("content-security-policy") ?? "";
      return [page.status, /form-action ([^;]*)/.exec(policy)?.[1]];
    };
    const own = await begin(testKey());
    expect(await open(own.requestId)).toEqual([200, "http://127.0.0.1:54321"]);
    expect(await open((await begin(testKey(), APP)).requestId)).toEqual([200, "'none'"]);
    // Nothing is left to ask once it was answered, and late is late.
    await use(authenticator, own.requestId);
    expect(await open(own.requestId)).toEqual([410, "'none'"]);
    const late = await begin(testKey());
    now += 10 * 60_000;
    expect(await open(late.requestId)).toEqual([410, "'none'"]);
    expect((await fromPage("ask", { requestId: late.requestId })).kind).toBe("code-refused");
  });

  test("is the only one that may ask, by its own origin", async () => {
    await withPasskey();
    const { requestId } = await begin(testKey());
    const refused = async (change: Readonly<Record<string, string>>) =>
      (await fromPage("ask", { requestId }, change)).kind;
    expect(await refused({ origin: "https://evil.example" })).toBe("not-allowed");
    expect(await refused({ origin: "null" })).toBe("not-allowed");
    expect(await refused({ "content-type": "text/plain" })).toBe("invalid");
    expect((await fromPage("ask", { requestId, more: 1 })).kind).toBe("invalid");
    expect((await fromPage("ask", { requestId: "x".repeat(16 * 1024) })).kind).toBe("invalid");
    expect((await fromPage("ask", { requestId })).status).toBe("ok");
  });

  test("sends what its own script makes of the browser's passkey", async () => {
    const address = start();
    const studio = await studioIn();
    const authenticator = new TestAuthenticator(address);
    const credentials = credentialsOf(authenticator);
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { credentials } });
    try {
      const { getPasskey, makePasskey } = await import("./page/credentials.js");
      const add = { add: "passkey", back: LOOPBACK };
      const { requestId } = await ask("POST", "/v1/account/browser", add, studio.key);
      const asked = await fromPage("ask", { requestId });
      const credential = await makePasskey(asked.options);
      const { back } = await fromPage("answer", { requestId, credential });
      expect((await finish(studio.key, { requestId, code: back.code })).status).toBe("done");
      const begun = await begin(testKey());
      const { options } = await fromPage("ask", { requestId: begun.requestId });
      const used = { requestId: begun.requestId, credential: await getPasskey(options) };
      expect((await fromPage("answer", used)).status).toBe("ok");
    } finally {
      if (before !== undefined) Object.defineProperty(globalThis, "navigator", before);
    }
  });
});

describe("what its pages say", () => {
  const PROMPT_CLOSED = {
    get: async () => {
      throw new DOMException("The prompt was closed.", "NotAllowedError");
    },
  };

  test("adding is almost done until the computer comes back, and a second one here is told apart", async () => {
    const address = start();
    const studio = await studioIn();
    const authenticator = new TestAuthenticator(address);
    const open = async () => {
      const add = { add: "passkey", back: LOOPBACK };
      const { openUrl } = await ask("POST", "/v1/account/browser", add, studio.key);
      return await openPage(openUrl, "passkey.js", credentialsOf(authenticator));
    };
    const page = await open();
    expect(page.text).toContain("Add a passkey to Octant");
    await page.at("go").onclick?.();
    expect(page.text).toBe("Almost done\nGo back to Octant to finish.\nGo back to Octant");
    expect(await passkeysOf(studio.key)).toEqual([]);
    page.close();
    expect((await finish(studio.key, await make(studio.key, authenticator))).status).toBe("done");
    const again = await open();
    await again.at("go").onclick?.();
    expect(again.text).toBe(
      "This device already has a passkey for this account\nGo back to Octant, or try another place to save one.\nTry again",
    );
    // The person chooses another place, with the same question still open.
    Object.assign(navigator, { credentials: credentialsOf(new TestAuthenticator(address)) });
    await again.at("go").onclick?.();
    expect(again.text).toContain("Almost done");
  });

  test("one that did not work sends nobody to a mailed code, and the app's link comes with a warning", async () => {
    const { authenticator } = await withPasskey();
    const { openUrl, requestId } = await begin(testKey(), APP);
    const page = await openPage(openUrl, "passkey.js", PROMPT_CLOSED);
    await page.at("go").onclick?.();
    expect(page.text).toBe(
      "That passkey did not work\nTry again, or go back to Octant and sign in another way.\nTry again",
    );
    Object.assign(navigator, { credentials: credentialsOf(authenticator) });
    await page.at("go").onclick?.();
    expect(page.text).toBe(
      "You are signed in\nGo back to Octant.\nGo back to Octant\nIf someone sent you here, close this page and send its link to nobody.",
    );
    expect(readConnectReturnLink(page.at("back").href)?.requestId).toBe(requestId as never);
  });

  test("a first question that gets no answer is said, not left as an empty page", async () => {
    await withPasskey();
    const { openUrl } = await begin(testKey());
    failing = FAILURES.offline;
    const page = await openPage(openUrl, "passkey.js", PROMPT_CLOSED);
    expect(page.text).toBe(
      "Octant Connect did not answer\nCheck your connection, then load this page again.",
    );
  });

  test("one that worked is not called a failure when the way back cannot be loaded", async () => {
    const { authenticator } = await withPasskey();
    const { openUrl } = await begin(testKey());
    const pages = join(folder, "page");
    cpSync(join(import.meta.dirname, "page"), pages, {
      recursive: true,
      filter: (from) => !from.endsWith("back.js"),
    });
    const page = await openPage(openUrl, "passkey.js", credentialsOf(authenticator), pages);
    await page.at("go").onclick?.();
    expect(page.text).toBe("You are signed in\nGo back to Octant.\nGo back to Octant");
  });

  test("the account page says what signing out there leaves, and where to end that", async () => {
    // The page signs its requests by the clock.
    now = Date.now();
    const { address, authenticator, studio } = await withPasskey();
    await signIn("device", "Tablet");
    const page = await openPage(`${address}/`, "page.js", credentialsOf(authenticator));
    await page.at("passkey").onclick?.();
    expect(page.text).toContain(`Signed in as ${ME}.`);
    await page.at("Sign out Tablet").onclick?.();
    expect(page.at("notice").textContent).toBe(
      "Tablet is signed out here. Your computers may still accept it. Take it off in Octant on one of them, under Settings › Computers & devices.",
    );
    await page.at("all").onclick?.();
    expect(page.at("notice").textContent).toBe(
      "Everything is signed out here. Your computers may still accept your devices. To end that too, sign in to Octant on one of them and sign out everywhere there.",
    );
    expect((await ask("GET", "/v1/circle", undefined, studio.key)).kind).toBe("not-signed-in");
  });

  const NO_ANSWER = "Octant Connect did not answer. Check your connection, then try again.";
  const parts = (page: TestBrowser) =>
    ["ask", "numeric", "account", "again"].filter((id) => !page.at(id).hidden);

  test.each(Object.entries(FAILURES))(
    "the account page never stays empty or silent: %s",
    async (_how, failure) => {
      now = Date.now();
      const { address, authenticator, studio } = await withPasskey();
      failing = failure;
      const first = await openPage(`${address}/`, "page.js", credentialsOf(authenticator));
      expect([first.at("notice").textContent, parts(first)]).toEqual([NO_ANSWER, ["again"]]);
      let loads = 0;
      Object.assign(location, { reload: () => (loads += 1) });
      first.at("again").onclick?.();
      expect(loads).toBe(1);
      first.close();

      failing = undefined;
      const page = await openPage(`${address}/`, "page.js", credentialsOf(authenticator));
      const pressed = async (name: string) => {
        page.at("notice").textContent = "";
        await page.at(name).onclick?.();
        return [page.at("notice").textContent, parts(page)];
      };
      failing = failure;
      expect(await pressed("passkey")).toEqual([NO_ANSWER, ["ask"]]);
      failing = undefined;
      expect(await pressed("passkey")).toEqual(["", ["account"]]);
      failing = failure;
      expect(await pressed("Sign out Studio")).toEqual([NO_ANSWER, ["account"]]);
      expect(await pressed("all")).toEqual([NO_ANSWER, ["account"]]);
      expect((await ask("GET", "/v1/circle", undefined, studio.key)).status).toBe("ok");
    },
  );

  test("what was signed out there is said, whatever becomes of the page's next question", async () => {
    now = Date.now();
    const { address, authenticator } = await withPasskey();
    await signIn("device", "Tablet");
    const page = await openPage(`${address}/`, "page.js", credentialsOf(authenticator));
    await page.at("passkey").onclick?.();
    const reach = globalThis.fetch;
    /** The service does the first thing it is asked, and is not heard from after that. */
    const press = async (name: string, isHeard = true) => {
      failing = undefined;
      const once = async (path: string, init?: RequestInit) => {
        const answer = await reach(path, init);
        failing = FAILURES.offline;
        return isHeard ? answer : await failing();
      };
      Object.assign(globalThis, { fetch: once });
      await page.at(name).onclick?.();
      Object.assign(globalThis, { fetch: reach });
      return page.at("notice").textContent;
    };
    expect(await press("Sign out Tablet", false)).toBe(NO_ANSWER);
    expect(await press("Sign out Tablet")).toStartWith("Tablet is signed out here.");
    expect(page.text).not.toContain("Tablet\n");
    expect(await press("all")).toStartWith("Everything is signed out here.");
    expect(parts(page)).toEqual(["ask"]);
    expect(page.at("offered").hidden).toBe(false);
  });
});

describe("adding and removing one", () => {
  test("keeps it only when the computer that asked comes back for it", async () => {
    const address = start();
    const studio = await studioIn();
    expect(await ask("GET", "/v1/passkeys/offered")).toEqual({ status: "ok", signIn: false });
    const authenticator = new TestAuthenticator(address);
    const made = await make(studio.key, authenticator);
    expect(made.options).toMatchObject({
      rp: { id: "localhost", name: "Octant Connect" },
      user: { name: ME, displayName: ME },
      pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: "public-key", alg })),
      excludeCredentials: [],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
    });
    expect(await passkeysOf(studio.key)).toEqual([]);
    // The code signs nobody in, and is worth nothing to another computer that is in.
    expect((await complete(studio.key, made.requestId, made.code)).kind).toBe("code-refused");
    const mini = await miniIn(studio);
    expect((await finish(mini.key, made)).kind).toBe("code-refused");
    expect((await finish(studio.key, made)).status).toBe("done");
    const [held, ...others] = await passkeysOf(studio.key);
    expect(others).toEqual([]);
    expect(held).toEqual({
      passkeyId: expect.any(String),
      addedOn: "Studio" as never,
      addedBy: studio.identity.fingerprint,
      addedAt: new Date(now).toISOString() as never,
    });
    expect(mails.at(-1)?.text).toContain("A passkey was added to your account");
    expect(await ask("GET", "/v1/passkeys/offered")).toEqual({ status: "ok", signIn: true });
    // The same one is not kept twice, and the browser is told which are here.
    const twice = await make(studio.key, authenticator);
    expect(twice.options.excludeCredentials).toEqual([
      { type: "public-key", id: authenticator.id },
    ]);
    expect((await finish(studio.key, twice)).kind).toBe("code-refused");
    const remove = { passkeyId: held?.passkeyId };
    expect((await ask("POST", "/v1/passkeys/remove", remove, studio.key)).status).toBe("done");
    expect((await ask("POST", "/v1/passkeys/remove", remove, studio.key)).kind).toBe("not-found");
    expect(mails.at(-1)?.text).toContain("A passkey was removed from your account");
  });

  test("is for a window on a computer that is in, not a phone or one that waits", async () => {
    const { studio } = await withPasskey();
    const [held] = await passkeysOf(studio.key);
    for (const key of [await signIn("device"), await signIn("desktop")]) {
      for (const [method, path, value] of [
        ["GET", "/v1/passkeys", undefined],
        ["POST", "/v1/account/browser", { add: "passkey", back: LOOPBACK }],
        ["POST", "/v1/passkeys/remove", { passkeyId: held?.passkeyId }],
      ] as const) {
        expect((await ask(method, path, value, key)).kind).toBe("not-allowed");
      }
    }
    expect(await passkeysOf(studio.key)).toHaveLength(1);
  });

  test("stops at ten", async () => {
    const { address, studio } = await withPasskey();
    const add = async () =>
      await finish(studio.key, await make(studio.key, new TestAuthenticator(address)));
    for (let held = 1; held < 10; held += 1) expect((await add()).status).toBe("done");
    expect((await add()).kind).toBe("code-refused");
    expect(await passkeysOf(studio.key)).toHaveLength(10);
  });

  test("is not kept for a computer taken off while its browser was open", async () => {
    const { address, studio } = await withPasskey();
    const mini = await miniIn(studio);
    const made = await make(mini.key, new TestAuthenticator(address));
    await mini.takeOff();
    expect((await finish(mini.key, made)).kind).toBe("not-allowed");
    expect(await passkeysOf(studio.key)).toHaveLength(1);
  });

  test("goes with a computer another one takes off, and with the address", async () => {
    const { address, authenticator, studio } = await withPasskey();
    const mini = await miniIn(studio);
    const stolen = new TestAuthenticator(address);
    expect((await finish(mini.key, await make(mini.key, stolen))).status).toBe("done");
    expect(await passkeysOf(studio.key)).toHaveLength(2);
    await mini.takeOff();
    expect((await passkeysOf(studio.key)).map(({ addedOn }) => String(addedOn))).toEqual([
      "Studio",
    ]);
    expect(mails.at(-1)?.text).toContain("A passkey was removed from your account");
    const { requestId } = await begin(testKey());
    expect((await use(stolen, requestId)).kind).toBe("code-refused");
    expect((await use(authenticator, requestId)).status).toBe("ok");

    const file = join(folder, "backup.sqlite");
    expect(admin("backup", file).code).toBe(0);
    admin("remove", ME);
    admin("add", ME);
    expect(await ask("GET", "/v1/passkeys/offered")).toMatchObject({ signIn: false });
    // Nor does one come back with everything else.
    expect(admin("restore", file).message).toContain("passkeys have to be added again");
    expect(await ask("GET", "/v1/passkeys/offered")).toMatchObject({ signIn: false });
  });
});

describe("an address that is a number", () => {
  test("has no passkeys", async () => {
    expect(
      [
        "http://127.0.0.1:4110",
        "http://[::1]:4110",
        "https://192.0.2.7",
        "https://octant.example.com.",
        "https://octant.example.com:8443",
        "http://localhost:4110",
      ].map(passkeyHost),
    ).toEqual([
      undefined,
      undefined,
      undefined,
      "octant.example.com",
      "octant.example.com",
      "localhost",
    ]);
    start("127.0.0.1");
    const studio = await studioIn();
    const wanted = { registration: registration(testKey()), with: "passkey", back: APP };
    const add = { add: "passkey", back: LOOPBACK };
    expect((await ask("POST", "/v1/sign-in/browser", wanted)).kind).toBe("not-offered");
    expect((await ask("POST", "/v1/account/browser", add, studio.key)).kind).toBe("not-offered");
    expect((await ask("GET", "/v1/passkeys", undefined, studio.key)).kind).toBe("not-offered");
    expect((await ask("GET", "/v1/passkeys/offered")).signIn).toBe(false);
    const own = { registration: registration(testKey()) };
    expect((await fromPage("start", own)).kind).toBe("not-offered");
  });
});
