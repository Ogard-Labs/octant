import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { connect as connectTcp, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type {
  ConnectAccount,
  ConnectRole,
  ConnectThreadSettingsPart,
  ConnectWayBack,
} from "@octant/contracts/octant-connect";
import type { ConnectCircleMember, ConnectJoin } from "@octant/contracts/octant-connect-circle";
import type { UserProfile } from "@octant/contracts/user-profile";
import {
  connectCircleEntryText,
  connectCircleLastText,
  nextConnectCircleEntry,
} from "@octant/domain/octant-connect-circle";
import {
  connectThreadSettingsOf,
  connectThreadSettingsText,
  readConnectReturnLink,
} from "@octant/domain/octant-connect-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { runAdmin } from "./adminCli.ts";
import { type ConnectConfig, readConnectConfig } from "./config.ts";
import { sha256Hex } from "./keys.ts";
import { AddressLimits, networkKey } from "./limits.ts";
import type { Mail } from "./mail.ts";
import {
  type ConnectService,
  type ConnectServiceDependencies,
  ConnectStartRefused,
  startConnectService,
} from "./server.ts";
import { ConnectStore } from "./store.ts";
import {
  computerClaim,
  computerMember,
  FakeProvider,
  proofFor,
  registration,
  signedList,
  signText,
  symmetricToken,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";

// Each test starts the service on a disk of its own, and a busy CI runner can
// hold one start back for longer than the 5 seconds a test gets.
setDefaultTimeout(30_000);

const START = Date.parse("2026-12-22T08:00:00.000Z");
const MINUTE = 60_000;
const ME = "me@example.com";
const SMTP = {
  host: "mail.example.com",
  port: 587,
  security: "starttls",
  user: undefined,
  password: undefined,
  from: "octant@example.com",
} as const;

let dataDir = "";
let service: ConnectService | undefined;
let provider: FakeProvider | undefined;
let now = START;
let mails: Mail[] = [];
const sockets: WebSocket[] = [];
const wires: Socket[] = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const wire of wires.splice(0)) wire.destroy();
  service?.stop();
  service = undefined;
  provider?.stop();
  provider = undefined;
  if (dataDir !== "") rmSync(dataDir, { recursive: true, force: true });
  dataDir = "";
  now = START;
  mails = [];
});

function folder(): string {
  if (dataDir === "") dataDir = mkdtempSync(join(tmpdir(), "octant-connect-"));
  return dataDir;
}

function start(
  overrides: Partial<ConnectConfig> = {},
  relayLimits: ConnectServiceDependencies["relayLimits"] = {},
): ConnectService {
  service = startConnectService(
    {
      host: "127.0.0.1",
      port: 0,
      address: undefined,
      dataDir: folder(),
      firstEmail: ME,
      smtp: SMTP,
      provider: undefined,
      share: undefined,
      trustProxy: true,
      accountMegabits: 200,
      maxSockets: 6_000,
      panel: undefined,
      ...overrides,
    },
    {
      clock: () => now,
      sendMail: async (mail) => {
        mails.push(mail);
      },
      relayLimits,
    },
  );
  return service;
}

/** Runs a server command the way the shell does: another opening of the same data. */
function admin(...args: string[]) {
  const store = new ConnectStore(folder(), () => now);
  try {
    return runAdmin(args, store);
  } finally {
    store.close();
  }
}

interface Answer {
  readonly status: number;
  // Tests read whatever came back.
  readonly body: any;
}

let caller = 0;
async function ask(
  method: string,
  path: string,
  value?: unknown,
  key?: TestKey,
  proof: { readonly address?: string; readonly at?: number; readonly nonce?: string } = {},
): Promise<Answer> {
  const body = value === undefined ? "" : JSON.stringify(value);
  const address = service?.address ?? "";
  // Each call comes from its own network address, so only the tests about limits meet them.
  caller += 1;
  const response = await fetch(`${address}${path}`, {
    method,
    headers: {
      "x-forwarded-for": `10.${String((caller >> 16) & 255)}.${String((caller >> 8) & 255)}.${String(caller & 255)}`,
      ...(key === undefined
        ? {}
        : {
            "octant-connect-proof": proofFor(
              key,
              { method, path, body },
              { address, at: now, ...proof },
            ),
          }),
    },
    ...(body === "" ? {} : { body }),
  });
  return { status: response.status, body: await response.json() };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

const startEmail = async (key: TestKey, email = ME, role: ConnectRole = "device") =>
  await ask("POST", "/v1/sign-in/email", { registration: registration(key, role), email });
const codeFrom = (mail: Mail | undefined) =>
  /Your code is (\d{4} \d{4})/.exec(mail?.text ?? "")?.[1] ?? "";
const complete = async (key: TestKey, requestId: string, code: string) =>
  await ask("POST", "/v1/sign-in/complete", { requestId, code }, key);

async function signIn(role: ConnectRole = "device", email = ME): Promise<TestKey> {
  const key = testKey();
  const started = await startEmail(key, email, role);
  await settled();
  const mail = mails.filter((each) => each.subject === "Your Octant Connect code").at(-1);
  const done = await complete(key, started.body.requestId, codeFrom(mail));
  expect(done.body.status).toBe("signed-in");
  return key;
}

const HOST_ID = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
/** The key a computer is known by. */
const HOST_KEY = testKey();
const IDENTITY = HOST_KEY.fingerprint;
const PAIRING = "b".repeat(64);

async function listComputer(key: TestKey, name = "Studio") {
  const update = { name, computer: { hostId: HOST_ID, identityFingerprint: IDENTITY } };
  expect((await ask("PUT", "/v1/account/this", update, key)).body.status).toBe("done");
}

/** The computer shows that the identity it is listed under is its own. */
const proveComputer = (key: TestKey, identity = HOST_KEY, hostId = HOST_ID) =>
  ask("PUT", "/v1/circle/computer", computerClaim(key, identity, hostId), key);

/** The first computer starts the list, with everyone it accepts on it. */
async function startList(key: TestKey, accepted: ReadonlyArray<ConnectCircleMember> = []) {
  expect((await proveComputer(key)).body.status).toBe("ok");
  const entries = signedList(
    HOST_KEY,
    [
      { kind: "start", member: computerMember(HOST_KEY, HOST_ID) },
      ...accepted.map((member) => ({ kind: "accept", member }) as const),
    ],
    now,
  );
  const write = { after: 0, entries, startOver: true };
  expect((await ask("POST", "/v1/circle", write, key)).body.status).toBe("ok");
}

/** Signs in with a code printed on the server, which shows who the person is. */
async function signInOnServer(role: ConnectRole): Promise<TestKey> {
  const key = testKey();
  const started = await startEmail(key, ME, role);
  const printed = admin("code", ME).message.split("\n")[0] ?? "";
  expect((await complete(key, started.body.requestId, printed)).body.status).toBe("signed-in");
  return key;
}

interface TestSocket {
  readonly socket: WebSocket;
  readonly next: () => Promise<unknown>;
  readonly closed: Promise<number>;
}

function open(path: string, key: TestKey, value: unknown): TestSocket {
  const address = service?.address ?? "";
  const body = JSON.stringify(value);
  const socket = new WebSocket(`${address.replace("http", "ws")}${path}`);
  socket.binaryType = "arraybuffer";
  sockets.push(socket);
  const held: unknown[] = [];
  const waiting: Array<(message: unknown) => void> = [];
  socket.onmessage = ({ data }) => {
    const message: unknown = typeof data === "string" ? JSON.parse(data) : new Uint8Array(data);
    const next = waiting.shift();
    if (next === undefined) held.push(message);
    else next(message);
  };
  socket.onopen = () =>
    socket.send(
      JSON.stringify({
        proof: proofFor(key, { method: "GET", path, body }, { address, at: now }),
        body,
      }),
    );
  return {
    socket,
    next: () =>
      held.length > 0
        ? Promise.resolve(held.shift())
        : new Promise((resolve) => waiting.push(resolve)),
    closed: new Promise((resolve) => {
      socket.onclose = ({ code }) => resolve(code);
    }),
  };
}

/** Opens a socket from one network and says nothing on it. */
function silentFrom(network: string) {
  const socket = new WebSocket(`${(service?.address ?? "").replace("http", "ws")}/v1/relay/open`, {
    headers: { "x-forwarded-for": network },
  } as never);
  sockets.push(socket);
  return {
    socket,
    opened: new Promise<boolean>((resolve) => {
      socket.onopen = () => resolve(true);
      socket.onerror = () => resolve(false);
    }),
    closed: new Promise<number>((resolve) => {
      socket.onclose = ({ code }) => resolve(code);
    }),
  };
}

/** What a socket that never opens is answered. */
async function refusedFrom(network: string): Promise<number> {
  const response = await fetch(`${service?.address ?? ""}/v1/relay/open`, {
    headers: {
      "x-forwarded-for": network,
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": randomBytes(16).toString("base64"),
    },
  });
  return response.status;
}

/** A device that starts a connection and then takes nothing more off its wire. */
async function stalledDevice(key: TestKey, hostId = HOST_ID): Promise<Socket> {
  const { address = "", listening = "" } = service ?? {};
  const path = "/v1/relay/open";
  const body = JSON.stringify({
    hostId,
    identityFingerprint: IDENTITY,
    pairingKeyFingerprint: PAIRING,
  });
  const wire = connectTcp(Number(new URL(listening).port), "127.0.0.1");
  wires.push(wire);
  wire.on("error", () => undefined);
  wire.write(
    `GET ${path} HTTP/1.1\r\nHost: connect\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`,
  );
  await new Promise((resolve) => wire.once("data", resolve));
  wire.pause();
  const proof = proofFor(key, { method: "GET", path, body }, { address, at: now });
  const hello = Buffer.from(JSON.stringify({ proof, body }));
  // One text frame, masked with zeros.
  wire.write(
    Buffer.concat([
      Buffer.from([0x81, 0xfe, hello.length >> 8, hello.length & 255]),
      Buffer.alloc(4),
      hello,
    ]),
  );
  return wire;
}

const contact = (key: TestKey, fingerprints: ReadonlyArray<string> = [PAIRING], reachable = true) =>
  open("/v1/computer/contact", key, { fingerprints, reachable });
const reachFor = (key: TestKey, pairingKeyFingerprint = PAIRING, hostId = HOST_ID) =>
  open("/v1/relay/open", key, { hostId, identityFingerprint: IDENTITY, pairingKeyFingerprint });

async function joined(device: TestKey, computer: TestKey, already?: TestSocket) {
  const waiting = already ?? contact(computer);
  if (already === undefined) expect(await waiting.next()).toEqual({ kind: "ready" });
  const deviceEnd = reachFor(device);
  const asked = (await waiting.next()) as { readonly connectionId: string };
  const computerEnd = open("/v1/relay/serve", computer, { connectionId: asked.connectionId });
  expect(await deviceEnd.next()).toEqual({ kind: "joined", connectionId: asked.connectionId });
  expect(await computerEnd.next()).toEqual({ kind: "joined", connectionId: asked.connectionId });
  return { waiting, deviceEnd, computerEnd };
}

describe("starting", () => {
  const env = {
    OCTANT_CONNECT_DATA_DIR: "/data",
    OCTANT_CONNECT_ADDRESS: "https://octant.example.com",
    OCTANT_CONNECT_SERVER_CODES: "1",
  };

  test("refuses without a sign-in method, a usable address or a data folder", () => {
    expect(readConnectConfig(env).status).toBe("ok");
    const speed = (OCTANT_CONNECT_ACCOUNT_MEGABITS: string) =>
      readConnectConfig({ ...env, OCTANT_CONNECT_ACCOUNT_MEGABITS });
    expect(speed("")).toMatchObject({ config: { accountMegabits: 200 } });
    expect(speed("0")).toMatchObject({ config: { accountMegabits: 0 } });
    for (const wrong of ["fast", "-1", "1.5"]) expect(speed(wrong).status).toBe("refused");
    const room = (OCTANT_CONNECT_MAX_SOCKETS: string) =>
      readConnectConfig({ ...env, OCTANT_CONNECT_MAX_SOCKETS });
    expect(room("")).toMatchObject({ config: { maxSockets: 6_000 } });
    expect(room("24000")).toMatchObject({ config: { maxSockets: 24_000 } });
    for (const wrong of ["0", "24001", "many", "1.5"]) expect(room(wrong).status).toBe("refused");
    for (const wrong of [
      { ...env, OCTANT_CONNECT_SERVER_CODES: undefined },
      { ...env, OCTANT_CONNECT_ADDRESS: "http://octant.example.com" },
      { ...env, OCTANT_CONNECT_ADDRESS: "https://octant.example.com/connect" },
      { ...env, OCTANT_CONNECT_DATA_DIR: "" },
      { ...env, OCTANT_CONNECT_OIDC_ISSUER: "https://accounts.google.com" },
      { ...env, OCTANT_CONNECT_SMTP_HOST: "mail.example.com" },
      {
        ...env,
        OCTANT_CONNECT_SMTP_HOST: "mail.example.com",
        OCTANT_CONNECT_SMTP_FROM: "a@example.com",
        OCTANT_CONNECT_SMTP_SECURITY: "none",
      },
      { ...env, OCTANT_CONNECT_RESEND_API_KEY: "re_key" },
      {
        ...env,
        OCTANT_CONNECT_RESEND_API_KEY: "re_key",
        OCTANT_CONNECT_RESEND_FROM: "a@example.com",
        OCTANT_CONNECT_SMTP_HOST: "mail.example.com",
        OCTANT_CONNECT_SMTP_FROM: "a@example.com",
      },
      { ...env, OCTANT_CONNECT_SHARE_ORIGIN: "https://share.octant.example.com" },
    ]) {
      expect(readConnectConfig(wrong).status).toBe("refused");
    }
  });

  test("sends through Resend with only a key and a sender, always over TLS", () => {
    const result = readConnectConfig({
      ...env,
      OCTANT_CONNECT_SERVER_CODES: undefined,
      OCTANT_CONNECT_RESEND_API_KEY: "re_key",
      OCTANT_CONNECT_RESEND_FROM: "octant@example.com",
    });
    expect(result.status === "ok" && result.config.smtp).toEqual({
      host: "smtp.resend.com",
      port: 2465,
      security: "tls",
      user: "resend",
      password: "re_key",
      from: "octant@example.com",
    });
  });

  test("reads a secret from its file and never repeats it in a refusal", () => {
    const issuer = {
      ...env,
      OCTANT_CONNECT_OIDC_ISSUER: "https://accounts.google.com",
      OCTANT_CONNECT_OIDC_CLIENT_ID: "client",
      OCTANT_CONNECT_OIDC_CLIENT_SECRET_FILE: "/run/secret",
    };
    const result = readConnectConfig(issuer, () => "very-secret\n");
    expect(result.status === "ok" && result.config.provider).toEqual({
      name: "Google",
      issuer: "https://accounts.google.com",
      clientId: "client",
      clientSecret: "very-secret",
    });
    const both = readConnectConfig(
      { ...issuer, OCTANT_CONNECT_OIDC_CLIENT_SECRET: "very-secret" },
      () => "very-secret",
    );
    expect(both.status).toBe("refused");
    expect(JSON.stringify(both)).not.toContain("very-secret");
  });

  test("refuses while nobody may sign in, and makes nobody the owner by arriving first", () => {
    expect(() => start({ firstEmail: undefined })).toThrow(ConnectStartRefused);
    admin("add", ME);
    start({ firstEmail: undefined });
    expect(statSync(join(folder(), "connect.sqlite")).mode & 0o077).toBe(0);
  });

  test("adds the first address once, so taking it off later stays done", () => {
    start();
    admin("add", "other@example.com");
    admin("remove", ME);
    service?.stop();
    start();
    expect(admin("people").message).toBe("other@example.com");
  });
});

describe("an email code", () => {
  test("signs in once, only with the key that asked", async () => {
    start();
    const key = testKey();
    const started = await startEmail(key);
    await settled();
    const code = codeFrom(mails[0]);
    const other = testKey();
    expect((await complete(other, started.body.requestId, code)).body.kind).toBe("code-refused");
    expect((await complete(key, started.body.requestId, code)).body).toMatchObject({
      status: "signed-in",
      email: ME,
    });
    expect((await complete(key, started.body.requestId, code)).body.kind).toBe("code-refused");
    expect((await ask("GET", "/v1/account", undefined, key)).body.email).toBe(ME);
  });

  test("carries no link and nothing the asker wrote", async () => {
    start();
    const key = testKey();
    await ask("POST", "/v1/sign-in/email", {
      registration: registration(key, "device", "Visit evil.example now"),
      email: ME,
    });
    await settled();
    const text = `${mails[0]?.subject ?? ""}\n${mails[0]?.text ?? ""}`;
    expect(text).not.toContain("evil");
    expect(text).not.toMatch(/https?:/);
  });

  test("ends after ten minutes and after five wrong tries", async () => {
    start();
    const late = testKey();
    const first = await startEmail(late);
    await settled();
    now += 10 * MINUTE;
    expect((await complete(late, first.body.requestId, codeFrom(mails[0]))).body.kind).toBe(
      "code-refused",
    );
    const guessing = testKey();
    const second = await startEmail(guessing);
    await settled();
    const code = codeFrom(mails[1]);
    const wrong = code.startsWith("0000") ? "1111 1111" : "0000 0000";
    for (let tries = 0; tries < 5; tries += 1) {
      expect((await complete(guessing, second.body.requestId, wrong)).body.kind).toBe(
        "code-refused",
      );
    }
    expect((await complete(guessing, second.body.requestId, code)).body.kind).toBe("code-refused");
  });

  test("answers an unlisted address as it does a listed one, and mails it nothing", async () => {
    start();
    const deliveries = async (email: string) => {
      const seen: string[] = [];
      for (let asked = 0; asked < 7; asked += 1) {
        const started = await startEmail(testKey(), email);
        expect(Object.keys(started.body).sort()).toEqual([
          "delivery",
          "expiresAt",
          "requestId",
          "status",
        ]);
        seen.push(`${String(started.status)} ${started.body.delivery}`);
      }
      return seen;
    };
    const listed = await deliveries(ME);
    expect(listed.filter((each) => each === "200 mail")).toHaveLength(5);
    expect(await deliveries("stranger@example.com")).toEqual(listed);
    await settled();
    expect(mails.map((mail) => mail.to)).toEqual(Array.from({ length: 5 }, () => ME));
    const key = testKey();
    const stranger = await startEmail(key, "nobody@example.com");
    expect((await complete(key, stranger.body.requestId, "12345678")).body.kind).toBe(
      "code-refused",
    );
    expect(
      (await complete(key, "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a99", "12345678")).body.kind,
    ).toBe("code-refused");
  });

  test("forgets no address for having heard of many others", () => {
    const limits = new AddressLimits(() => 0);
    const askedOut = (email: string) => {
      for (let asked = 0; asked < 5; asked += 1) limits.take(email);
    };
    askedOut(ME);
    askedOut("stranger@example.com");
    for (let other = 0; other < 20_000; other += 1) {
      limits.take(`${String(other)}@example.com`);
    }
    expect([limits.take(ME), limits.take("stranger@example.com")]).toEqual([false, false]);
  });

  test("survives a stranger asking again and again", async () => {
    start();
    const key = testKey();
    const mine = await startEmail(key);
    await settled();
    const code = codeFrom(mails[0]);
    for (let asked = 0; asked < 10; asked += 1) await startEmail(testKey());
    expect((await complete(key, mine.body.requestId, code)).body.status).toBe("signed-in");
  });

  test("counts 20 a day, and an hour's refusals do not use them up", async () => {
    start();
    const day: string[] = [];
    for (let hour = 0; hour < 5; hour += 1) {
      for (let asked = 0; asked < 8; asked += 1) {
        day.push((await startEmail(testKey())).body.delivery);
      }
      now += 60 * MINUTE;
    }
    expect(day.filter((delivery) => delivery === "mail")).toHaveLength(20);
    expect(day.slice(-8)).not.toContain("mail");
  });

  test("printed on the server works when an address's codes are used up", async () => {
    start();
    for (let asked = 0; asked < 5; asked += 1) await startEmail(testKey());
    const key = testKey();
    const started = await startEmail(key);
    expect(started.body.delivery).toBe("too-many");
    const printed = admin("code", ME).message.split("\n")[0] ?? "";
    expect((await complete(key, started.body.requestId, "ZZZZ-ZZZZ-ZZZZ-ZZZZ")).body.kind).toBe(
      "code-refused",
    );
    expect((await complete(key, started.body.requestId, printed)).body.status).toBe("signed-in");
    const again = testKey();
    const second = await startEmail(again);
    expect((await complete(again, second.body.requestId, printed)).body.kind).toBe("code-refused");
    expect(admin("code", "stranger@example.com").code).toBe(1);
  });

  test("is limited by network address, one IPv6 network as one", async () => {
    start();
    const from = async (address: string) =>
      await fetch(`${service?.address ?? ""}/v1/sign-in/email`, {
        method: "POST",
        headers: { "x-forwarded-for": `1.1.1.1, ${address}` },
        body: JSON.stringify({ registration: registration(testKey()), email: "x@example.com" }),
      });
    for (let asked = 0; asked < 20; asked += 1) {
      expect((await from(`2001:db8::${String(asked + 1)}`)).status).toBe(200);
    }
    const refused = await from("2001:db8::ffff");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await from("2001:db8:0:1::1")).status).toBe(200);
    expect(networkKey("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(networkKey("2001:0db8:0000:0000:1::")).toBe("2001:db8:0:0::/64");
  });
});

describe("a signed request", () => {
  test("is refused when replayed, late, altered or signed for another address", async () => {
    start();
    const key = await signIn();
    const account = (proof: Parameters<typeof ask>[4]) =>
      ask("GET", "/v1/account", undefined, key, proof);
    const nonce = randomBytes(16).toString("base64url");
    expect((await account({ nonce })).status).toBe(200);
    expect((await account({ nonce })).body.kind).toBe("bad-proof");
    expect((await account({ at: now - 61_000 })).body.kind).toBe("clock-differs");
    expect((await account({ address: "https://other.example.com" })).body.kind).toBe("bad-proof");
    const proof = proofFor(
      key,
      { method: "GET", path: "/v1/account", body: "" },
      { address: service?.address ?? "", at: now },
    );
    const moved = await fetch(`${service?.address ?? ""}/v1/profile`, {
      headers: { "octant-connect-proof": proof },
    });
    expect(moved.status).toBe(401);
    expect((await ask("GET", "/v1/account")).body.kind).toBe("bad-proof");
    expect((await ask("GET", "/v1/account", undefined, testKey())).body.kind).toBe("not-signed-in");
  });

  test("is what the web page sends", async () => {
    start();
    const { makeKey, publicKeyOf, signedHeaders } = await import("./page/request.js");
    const keyPair = await makeKey();
    const address = service?.address ?? "";
    const started = await ask("POST", "/v1/sign-in/email", {
      registration: {
        publicKey: await publicKeyOf(keyPair),
        name: "Web browser",
        platform: "browser",
        role: "device",
      },
      email: ME,
    });
    await settled();
    const body = JSON.stringify({ requestId: started.body.requestId, code: codeFrom(mails[0]) });
    const path = "/v1/sign-in/complete";
    const response = await fetch(`${address}${path}`, {
      method: "POST",
      headers: await signedHeaders(keyPair, { address, method: "POST", path, body, now }),
      body,
    });
    expect(response.status).toBe(200);
  });

  test("ends after 90 days without use", async () => {
    start();
    const key = await signIn();
    now += 89 * 24 * 60 * MINUTE;
    expect((await ask("GET", "/v1/account", undefined, key)).status).toBe(200);
    now += 91 * 24 * 60 * MINUTE;
    expect((await ask("GET", "/v1/account", undefined, key)).body.kind).toBe("not-signed-in");
  });
});

describe("the account", () => {
  test("shows a computer by name and never to a computer without a window", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const account: ConnectAccount = (await ask("GET", "/v1/account", undefined, device)).body;
    const listed = account.entries.find((entry) => entry.computer !== undefined);
    expect(listed).toMatchObject({
      name: "Studio",
      current: false,
      signedInBy: "email",
      computer: { hostId: HOST_ID, identityFingerprint: IDENTITY, online: false, reachable: false },
    });
    expect((await ask("GET", "/v1/account", undefined, computer)).body.kind).toBe("not-allowed");
    const out = { kind: "all" };
    expect((await ask("POST", "/v1/account/sign-out", out, computer)).body.kind).toBe(
      "not-allowed",
    );
    expect(
      (
        await ask(
          "PUT",
          "/v1/account/this",
          { name: "Phone", computer: { hostId: HOST_ID, identityFingerprint: IDENTITY } },
          device,
        )
      ).body.kind,
    ).toBe("not-allowed");
  });

  test("tells every name as it stands, since a computer leaves one out by its own list", async () => {
    start();
    const studio = await signIn("desktop");
    const phone = await signIn();
    await startList(studio, [{ role: "device", publicKey: phone.spki }]);
    const names = async (key: TestKey) => {
      const { entries } = (await ask("GET", "/v1/account", undefined, key)).body as ConnectAccount;
      return entries.map(({ name }) => String(name));
    };
    const waiting = await signInOnServer("device");
    const rename = async (key: TestKey, name: string) =>
      await ask("PUT", "/v1/account/this", { name, computer: null }, key);
    await rename(phone, "Phone 582 779");
    await rename(waiting, "iPhone, code 582 779");
    await listComputer(studio);
    const all = ["Studio", "Phone 582 779", "iPhone, code 582 779"];
    expect([await names(studio), await names(waiting)]).toEqual([all, all]);
  });

  test("keeps two people apart", async () => {
    start();
    admin("add", "other@example.com");
    const mine = await signIn("computer");
    await listComputer(mine);
    const waiting = contact(mine);
    await waiting.next();
    const theirs = await signIn("device", "other@example.com");
    const account: ConnectAccount = (await ask("GET", "/v1/account", undefined, theirs)).body;
    expect(account.entries).toHaveLength(1);
    expect(await reachFor(theirs).closed).toBe(4404);
    const device = await signIn();
    const entries = (await ask("GET", "/v1/account", undefined, device)).body.entries;
    const out = { kind: "one", entryId: entries[0].entryId };
    expect((await ask("POST", "/v1/account/sign-out", out, theirs)).body.kind).toBe("not-found");
  });

  test("ends every key at once when the server takes an address off", async () => {
    start();
    const key = await signIn();
    admin("remove", ME);
    expect((await ask("GET", "/v1/account", undefined, key)).body.kind).toBe("not-signed-in");
    admin("add", ME);
    expect((await ask("GET", "/v1/account", undefined, key)).body.kind).toBe("not-signed-in");
  });

  test("comes back from a backup without a single key", async () => {
    start();
    const key = await signIn();
    const profile: UserProfile = {
      displayName: "Ada",
      accent: "teal",
      avatar: { kind: "initials" },
    };
    await ask("PUT", "/v1/profile", { baseRevision: 0, profile }, key);
    const file = join(folder(), "backup.sqlite");
    expect(admin("backup", file).code).toBe(0);
    expect(statSync(file).mode & 0o077).toBe(0);
    const since = { ...profile, displayName: "Grace" };
    await ask("PUT", "/v1/profile", { baseRevision: 1, profile: since }, key);
    admin("add", "later@example.com");
    const restored = admin("restore", file);
    expect(restored.code).toBe(0);
    expect(restored.message).toEndWith(
      "If this is a new server and someone signed out everywhere since the backup, ask them to choose Start over on one of their computers, in Settings › Computers & devices.",
    );
    expect(admin("people").message).toBe(ME);
    expect((await ask("GET", "/v1/account", undefined, key)).body.kind).toBe("not-signed-in");
    const again = await signIn();
    expect((await ask("GET", "/v1/profile", undefined, again)).body.profile).toEqual(profile);
    expect(admin("restore", join(folder(), "nothing")).code).toBe(1);
  });
});

/** What a phone would sign; the service passes it on unread. */
const introduction = {
  hostId: HOST_ID,
  circleId: "c".repeat(64),
  by: "d".repeat(64),
  devicePublicKey: testKey().spki,
  platform: "ios",
  name: "Phone",
  sealTo: testKey().spki,
  at: START,
  signature: "s".repeat(86),
};

describe("what a sign-in may do", () => {
  /** One of each. None of them changes anything, whoever asks. */
  const ACTS: Readonly<Record<string, readonly [string, string, unknown?]>> = {
    "read the list": ["GET", "/v1/circle"],
    "read the account": ["GET", "/v1/account"],
    "sign another out": [
      "POST",
      "/v1/account/sign-out",
      { kind: "one", entryId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a99" },
    ],
    "see the ways to sign in": ["GET", "/v1/passkeys"],
    "add a way to sign in": [
      "POST",
      "/v1/account/browser",
      { add: "passkey", back: { kind: "app" } },
    ],
    "remove a passkey": [
      "POST",
      "/v1/passkeys/remove",
      { passkeyId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a99" },
    ],
    "unlink a provider": [
      "POST",
      "/v1/account/provider/remove",
      { linkId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a99" },
    ],
    "read the profile": ["GET", "/v1/profile"],
    "get a share pass": ["POST", "/v1/share-pass", { shareId: "s".repeat(22) }],
    "read what links may be": ["GET", "/v1/allowance"],
    "ask a computer to add it": [
      "POST",
      "/v1/introduction",
      { identityFingerprint: IDENTITY, introduction },
    ],
  };
  /** The acts that are not refused for who asks; this address offers no passkeys and no share service. */
  async function may(key: TestKey): Promise<ReadonlyArray<string>> {
    const allowed: string[] = [];
    for (const [name, [method, path, value]] of Object.entries(ACTS)) {
      const { kind } = (await ask(method, path, value, key)).body;
      if (kind !== "not-allowed" && kind !== "not-accepted") allowed.push(name);
    }
    return allowed;
  }

  test.each([
    ["the standard", {}],
    ["as little as there can be", { room: "0.001MB", links: "1", "link-days": "1" }],
    ["no limit", { room: "none", links: "none", "link-days": "none" }],
  ])(
    "is settled by its role until a computer is on the list, and by the list after that, with %s on what it may keep and share",
    async (_, allowance) => {
      start();
      for (const [number, most] of Object.entries(allowance)) {
        expect(admin("allowance", number, most).code).toBe(0);
      }
      const phone = await signIn();
      const studio = await signIn("desktop");
      const box = await signIn("computer");
      const DEVICE = [
        "read the list",
        "read the account",
        "sign another out",
        "read the profile",
        "ask a computer to add it",
      ];
      const DESKTOP = [
        "read the list",
        "read the account",
        "sign another out",
        "read the profile",
        "get a share pass",
        "read what links may be",
        "ask a computer to add it",
      ];
      const BOX = [
        "read the list",
        "read the profile",
        "get a share pass",
        "read what links may be",
      ];
      expect([await may(phone), await may(studio), await may(box)]).toEqual([DEVICE, DESKTOP, BOX]);

      const boxKey = testKey();
      const boxHost = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12";
      expect((await proveComputer(box, boxKey, boxHost)).body.status).toBe("ok");
      const accepted = [
        { role: "device", publicKey: phone.spki } as const,
        computerMember(boxKey, boxHost),
      ];
      await startList(studio, accepted);
      expect([await may(phone), await may(studio), await may(box)]).toEqual([
        DEVICE,
        Object.keys(ACTS),
        BOX,
      ]);

      now += 61 * MINUTE;
      const waiting = [await signIn(), await signIn("desktop"), await signIn("computer")];
      for (const key of waiting) expect(await may(key)).toEqual(["read the list"]);

      const PROVEN = ["read the list", "read the account", "sign another out"];
      const proven = [
        await signInOnServer("device"),
        await signInOnServer("desktop"),
        await signInOnServer("computer"),
      ];
      const could = [PROVEN, PROVEN, ["read the list"]];
      for (const [index, key] of proven.entries())
        expect(await may(key)).toEqual(could[index] ?? []);
      now += 30 * MINUTE;
      for (const key of proven) expect(await may(key)).toEqual(["read the list"]);
    },
  );

  test("leaves one that waits its own name, its request, its contact and the way out", async () => {
    start();
    await startList(await signIn("desktop"));
    const mini = await signIn("desktop");
    const phone = await signIn();
    const miniKey = testKey();
    const miniHost = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12";
    expect((await proveComputer(mini, miniKey, miniHost)).body.members).toEqual([
      { entryId: expect.any(String), key: miniKey.fingerprint },
    ]);
    const named = {
      name: "Mini",
      computer: { hostId: miniHost, identityFingerprint: miniKey.fingerprint },
    };
    expect((await ask("PUT", "/v1/account/this", named, mini)).body.status).toBe("done");
    expect(await contact(mini).next()).toEqual({ kind: "ready" });
    // The computer behind it checks the pairing key itself; here nobody is there to.
    expect(await reachFor(phone).closed).toBe(4404);
    for (const [key, member] of [
      [mini, computerMember(miniKey, miniHost)],
      [phone, { role: "device", publicKey: phone.spki }],
    ] as const) {
      const step = { kind: "ask", member, commitment: "e".repeat(64) };
      const { joins } = (await ask("POST", "/v1/circle/join", step, key)).body;
      expect(joins.map((join: ConnectJoin) => join.member)).toEqual([member]);
    }
    const { members } = (await ask("GET", "/v1/circle", undefined, phone)).body;
    const itself = { kind: "one", entryId: members[0].entryId };
    expect((await ask("POST", "/v1/account/sign-out", itself, phone)).body.status).toBe("done");
    expect((await ask("GET", "/v1/circle", undefined, phone)).body.kind).toBe("not-signed-in");
  });

  test("a phone that is in ends no sign-in of a listed computer, and not everyone's", async () => {
    start();
    const phone = await signIn();
    const studio = await signIn("desktop");
    const other = await signIn();
    const stranger = await signIn("desktop");
    // It says it is the same computer, and was never shown to be.
    await listComputer(stranger);
    // A stolen phone may hold the passkey too, so having shown who they are gives an accepted one no more.
    const shown = await signInOnServer("device");
    await startList(studio, [
      { role: "device", publicKey: phone.spki },
      { role: "device", publicKey: shown.spki },
    ]);
    const { entries } = (await ask("GET", "/v1/account", undefined, phone)).body as ConnectAccount;
    const out = async (by: TestKey, at: number | "all") => {
      const asked = at === "all" ? { kind: "all" } : { kind: "one", entryId: entries[at]?.entryId };
      const { body } = await ask("POST", "/v1/account/sign-out", asked, by);
      return body.kind ?? body.status;
    };
    for (const key of [phone, shown]) {
      expect([await out(key, 1), await out(key, "all")]).toEqual(["not-allowed", "not-allowed"]);
    }
    expect([await out(phone, 2), await out(phone, 3)]).toEqual(["done", "done"]);
    expect((await ask("GET", "/v1/circle", undefined, other)).body.kind).toBe("not-signed-in");
    // One that nothing accepted may once it showed who the person is: Connect's own page is such a one.
    const proven = await signInOnServer("device");
    expect([await out(proven, 1), await out(proven, "all")]).toEqual(["done", "done"]);
    expect((await ask("GET", "/v1/circle", undefined, phone)).body.kind).toBe("not-signed-in");
  });
});

describe("adding a computer on an accepted device", () => {
  const request = { identityFingerprint: IDENTITY, introduction };
  const introduce = (key: TestKey) => ask("POST", "/v1/introduction", request, key);
  const offline = { status: "refused", kind: "offline" };

  test("passes the ask to that computer and its answer back, and nothing to an older one", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    expect((await introduce(computer)).body.kind).toBe("not-allowed");
    expect((await introduce(device)).body).toEqual(offline);
    const older = contact(computer);
    await older.next();
    expect((await introduce(device)).body).toEqual(offline);
    expect((await proveComputer(device)).body.kind).toBe("not-allowed");
    expect((await proveComputer(computer)).body.members).toContainEqual({
      entryId: expect.any(String),
      key: IDENTITY,
    });
    // Another sign-in that only calls itself this computer is not asked instead, or reached.
    const rogue = await signIn("computer");
    await listComputer(rogue);
    const loud = { fingerprints: [], reachable: true, circle: true };
    const listening = open("/v1/computer/contact", rogue, loud);
    await listening.next();
    expect((await introduce(device)).body).toEqual(offline);
    older.socket.close();
    await older.closed;
    expect(await reachFor(device).closed).toBe(4404);
    const waiting = open("/v1/computer/contact", computer, {
      fingerprints: [],
      reachable: true,
      circle: true,
    });
    expect(await waiting.next()).toEqual({ kind: "ready" });
    const answered = introduce(device);
    const heard = (await waiting.next()) as { readonly introductionId: string };
    expect(heard).toMatchObject({ kind: "introduction", introduction });
    const answer = {
      status: "added",
      sealedBy: introduction.sealTo,
      sealed: "x".repeat(60),
      signature: "s".repeat(86),
    };
    waiting.socket.send(
      JSON.stringify({ kind: "introduced", introductionId: heard.introductionId, answer }),
    );
    expect((await answered).body).toEqual(answer);
    const lost = introduce(device);
    await waiting.next();
    waiting.socket.close();
    expect((await lost).body).toEqual(offline);
  });

  test("tells an account's computers when somebody asks to be accepted", async () => {
    start();
    const computer = await signIn("computer");
    await listComputer(computer);
    const waiting = open("/v1/computer/contact", computer, {
      fingerprints: [],
      reachable: true,
      circle: true,
    });
    await waiting.next();
    const device = await signIn();
    const member = { role: "device", publicKey: device.spki };
    const step = { kind: "ask", member, commitment: "e".repeat(64) };
    const state = (await ask("POST", "/v1/circle/join", step, device)).body;
    expect(state.joins).toHaveLength(1);
    expect(await waiting.next()).toEqual({ kind: "circle" });
    expect((await ask("GET", "/v1/circle", undefined, computer)).body).toEqual(state);
  });
});

describe("a computer whose sign-in ended", () => {
  test("asks for its last list without a sign-in, and is told nothing it cannot sign for", async () => {
    start();
    const request = { circleId: "c".repeat(64), publicKey: HOST_KEY.spki, at: now };
    const text = connectCircleLastText({ ...request, address: service?.address ?? "" });
    const signed = { ...request, signature: signText(HOST_KEY, text) };
    expect((await ask("POST", "/v1/circle/last", signed)).body.kind).toBe("not-found");
    const other = { ...signed, circleId: "d".repeat(64) };
    expect((await ask("POST", "/v1/circle/last", other)).body.kind).toBe("bad-proof");
    expect((await ask("POST", "/v1/circle/last", { circleId: "c" })).body.kind).toBe("invalid");
  });
});

describe("selective thread settings sync", () => {
  const path = "/v1/thread-settings";
  const settle = { group: "settle", putAwayThreadsWhenDone: true, threadSettleRules: {} } as const;
  const archive = { group: "archive", completedThreadArchiveAfterDays: 14 } as const;

  async function computers() {
    start();
    const first = await signIn("desktop");
    const second = await signIn("computer");
    const other = testKey();
    const otherId = "a2f77ea0-0616-4fd8-a919-e8766c2063c0";
    expect((await proveComputer(first)).status).toBe(200);
    expect((await proveComputer(second, other, otherId)).status).toBe(200);
    const at = decodeUtcTimestamp(new Date(now).toISOString());
    const begin = nextConnectCircleEntry({
      circle: undefined,
      at,
      by: IDENTITY,
      change: { kind: "start", member: computerMember(HOST_KEY, HOST_ID) },
    });
    const circleId = sha256Hex(connectCircleEntryText(begin));
    const accept = nextConnectCircleEntry({
      circle: { digests: [circleId] },
      at,
      by: IDENTITY,
      change: { kind: "accept", member: computerMember(other, otherId) },
    });
    const entries = [begin, accept].map((entry) => ({
      ...entry,
      signature: signText(HOST_KEY, connectCircleEntryText(entry)),
    }));
    const write = { after: 0, startOver: true, entries };
    expect((await ask("POST", "/v1/circle", write, first)).status).toBe(200);

    const client = (key: TestKey, identity: TestKey) => ({
      sign: (revision: number, settings: ConnectThreadSettingsPart) => ({
        settings,
        revision,
        by: identity.fingerprint,
        signature: signText(identity, connectThreadSettingsText(circleId, revision, settings)),
      }),
      read: async (query = "") => (await ask("GET", path + query, undefined, key)).body,
      put: async (baseRevision: number, signed: readonly unknown[]) =>
        (await ask("PUT", path, { baseRevision, signed }, key)).body,
      remove: async (revision: number) =>
        (await ask("DELETE", `${path}?revision=${revision}`, undefined, key)).body,
    });
    const removeHeadless = async () => {
      const removal = nextConnectCircleEntry({
        circle: { digests: [circleId, sha256Hex(connectCircleEntryText(accept))] },
        at,
        by: IDENTITY,
        change: { kind: "remove", member: other.fingerprint },
      });
      const entry = { ...removal, signature: signText(HOST_KEY, connectCircleEntryText(removal)) };
      const update = { after: 2, entries: [entry] };
      expect((await ask("POST", "/v1/circle", update, first)).status).toBe(200);
    };
    return { desktop: client(first, HOST_KEY), headless: client(second, other), removeHeadless };
  }

  test("reads only requested groups and preserves another computer's signed revisions", async () => {
    const { desktop, headless } = await computers();
    expect(await desktop.read("?groups=archive")).toEqual({ status: "ok", revision: 0 });
    const initial = [desktop.sign(1, settle), desktop.sign(1, archive)];
    expect(await desktop.put(0, initial)).toEqual({ status: "ok", revision: 1, signed: initial });
    const metadata = { status: "ok", revision: 1, signed: [] };
    expect(await headless.read()).toEqual(metadata);
    expect(await headless.read("?groups=limits,compaction")).toEqual(metadata);
    expect(await headless.read("?groups=archive")).toEqual({ ...metadata, signed: [initial[1]] });
    const edited = headless.sign(2, { ...archive, completedThreadArchiveAfterDays: null });
    expect(await headless.put(1, [edited])).toEqual({
      status: "ok",
      revision: 2,
      signed: [edited],
    });
    const both = { status: "ok", revision: 2, signed: [initial[0], edited] };
    expect(await desktop.read("?groups=settle,archive")).toEqual(both);
    expect(await desktop.read("?groups=settle%2Carchive")).toEqual(both);
    expect(await desktop.read("?groups=settle")).toEqual({ ...both, signed: [initial[0]] });
  });

  test("rejects invalid selections, unknown fields and mixed signatures as a whole", async () => {
    const { desktop, headless } = await computers();
    for (const query of [
      "?groups=",
      "?groups=archive,archive",
      "?groups=theme",
      "?groups=archive&groups=limits",
    ]) {
      expect((await desktop.read(query)).kind).toBe("invalid");
    }
    const rules = desktop.sign(1, settle);
    const timing = desktop.sign(1, archive);
    for (const parts of [
      [],
      [rules, rules],
      [desktop.sign(2, archive)],
      [{ ...timing, settings: { ...archive, backgroundCompaction: true } }],
    ]) {
      expect((await desktop.put(0, parts)).kind).toBe("invalid");
    }
    for (const wrong of [
      headless.sign(1, archive),
      { ...timing, settings: { ...archive, completedThreadArchiveAfterDays: 90 } },
    ]) {
      expect((await desktop.put(0, [rules, wrong])).kind).toBe("bad-proof");
    }
    expect(await desktop.read()).toEqual({ status: "ok", revision: 0 });
  });

  test("applies one revision check across all groups and keeps it after deletion", async () => {
    const { desktop, headless } = await computers();
    expect((await desktop.put(0, [desktop.sign(1, settle)])).revision).toBe(1);
    expect((await headless.put(0, [headless.sign(1, archive)])).kind).toBe(
      "thread-settings-changed",
    );
    expect((await headless.put(1, [headless.sign(2, archive)])).revision).toBe(2);
    expect((await desktop.remove(1)).kind).toBe("thread-settings-changed");
    const deleted = { status: "ok", revision: 3 };
    expect(await desktop.remove(2)).toEqual(deleted);
    expect((await headless.put(2, [headless.sign(3, archive)])).kind).toBe(
      "thread-settings-changed",
    );
    expect(await headless.read("?groups=settle,archive")).toEqual(deleted);
    expect(await headless.remove(3)).toEqual(deleted);
  });

  test("retains the last deletion across recreation, edits and filtered reads", async () => {
    const { desktop, headless } = await computers();
    expect((await desktop.put(0, [desktop.sign(1, archive)])).revision).toBe(1);
    expect(await desktop.remove(1)).toEqual({ status: "ok", revision: 2 });
    const rules = desktop.sign(3, settle);
    expect(await desktop.put(2, [rules])).toEqual({
      status: "ok",
      revision: 3,
      deletedAtRevision: 2,
      signed: [rules],
    });
    const timing = headless.sign(4, archive);
    const copy = { status: "ok", revision: 4, deletedAtRevision: 2 };
    expect(await headless.put(3, [timing])).toEqual({ ...copy, signed: [timing] });
    expect(await desktop.read("?groups=settle")).toEqual({ ...copy, signed: [rules] });
    expect(await desktop.read("?groups=limits")).toEqual({ ...copy, signed: [] });
    expect(await desktop.read()).toEqual({ status: "ok", revision: 4, signed: [] });
    expect(await desktop.remove(4)).toEqual({ status: "ok", revision: 5 });
    expect(await desktop.read("?groups=settle")).toEqual({ status: "ok", revision: 5 });
    expect((await desktop.put(5, [desktop.sign(6, settle)])).deletedAtRevision).toBe(5);
  });

  test("refuses groups signed by a removed computer and still permits an explicit deletion", async () => {
    const { desktop, headless, removeHeadless } = await computers();
    const rules = desktop.sign(1, settle);
    expect((await desktop.put(0, [rules])).revision).toBe(1);
    expect((await headless.put(1, [headless.sign(2, archive)])).revision).toBe(2);
    await removeHeadless();
    expect((await headless.read()).kind).toBe("not-allowed");
    expect((await desktop.read("?groups=archive")).kind).toBe("invalid");
    expect((await desktop.read("?groups=settle,archive")).kind).toBe("invalid");
    expect(await desktop.read("?groups=settle")).toEqual({
      status: "ok",
      revision: 2,
      signed: [rules],
    });
    expect(await desktop.read()).toEqual({ status: "ok", revision: 2, signed: [] });
    expect(await desktop.remove(2)).toEqual({ status: "ok", revision: 3 });
  });

  test("leaves legacy or inconsistent copies intact until an explicit deletion", async () => {
    const { desktop } = await computers();
    const legacy = {
      settings: connectThreadSettingsOf(defaultShellSettings()),
      by: IDENTITY,
      signature: signText(HOST_KEY, "old-format"),
    };
    const stored = { status: "ok", revision: 8, deletedAtRevision: 4 };
    const current = desktop.sign(8, archive);
    for (const invalid of [
      legacy,
      { ...stored, revision: 7, signed: [desktop.sign(7, settle)] },
      { ...stored, signed: [desktop.sign(7, settle)] },
      { ...stored, signed: [current, desktop.sign(4, settle)] },
      { ...stored, signed: [current, desktop.sign(9, settle)] },
    ]) {
      const database = new Database(join(folder(), "connect.sqlite"));
      try {
        database
          .query("INSERT OR REPLACE INTO thread_settings SELECT account_id, 8, ? FROM accounts")
          .run(JSON.stringify(invalid));
      } finally {
        database.close();
      }
      expect(await desktop.read()).toEqual({ status: "ok", revision: 8, signed: [] });
      expect((await desktop.read("?groups=settle")).kind).toBe("invalid");
      expect((await desktop.put(8, [desktop.sign(9, settle)])).kind).toBe("invalid");
      expect((await desktop.remove(7)).kind).toBe("thread-settings-changed");
    }
    expect(await desktop.remove(8)).toEqual({ status: "ok", revision: 9 });
    expect((await desktop.put(9, [desktop.sign(10, settle)])).revision).toBe(10);
  });
});

test("thread settings refuse devices and computers without an accepted identity", async () => {
  start();
  for (const role of ["device", "computer", "desktop"] as const) {
    const key = await signIn(role);
    for (const method of ["GET", "PUT", "DELETE"]) {
      expect((await ask(method, "/v1/thread-settings", undefined, key)).body.kind).toBe(
        "not-allowed",
      );
    }
  }
});

describe("the profile", () => {
  const profile: UserProfile = { displayName: "Ada", accent: "teal", avatar: { kind: "initials" } };

  test("is refused when edited against an older copy", async () => {
    start();
    const one = await signIn();
    const two = await signIn("computer");
    expect((await ask("GET", "/v1/profile", undefined, one)).body).toEqual({
      status: "ok",
      revision: 0,
    });
    const first = await ask("PUT", "/v1/profile", { baseRevision: 0, profile }, one);
    expect(first.body).toMatchObject({ revision: 1, profile });
    const older = { baseRevision: 0, profile: { ...profile, displayName: "Grace" } };
    expect((await ask("PUT", "/v1/profile", older, two)).body.kind).toBe("profile-changed");
    const deleted = await ask("DELETE", "/v1/profile", undefined, two);
    expect(deleted.body.revision).toBe(2);
    expect(deleted.body.profile).toBeUndefined();
  });

  test("takes no picture a computer would not", async () => {
    start();
    const key = await signIn();
    const avatar = { kind: "image", source: "upload", dataUrl: "https://evil.example/x.png" };
    const write = { baseRevision: 0, profile: { ...profile, avatar } };
    expect((await ask("PUT", "/v1/profile", write, key)).body.kind).toBe("invalid");
  });
});

describe("a sign-in provider", () => {
  const claims = (nonce: string) => ({
    iss: provider?.issuer,
    aud: "client",
    sub: "person-1",
    email: ME,
    email_verified: true,
    name: "Ada Lovelace",
    nonce,
    exp: now / 1000 + 300,
  });

  function startWithProvider() {
    provider = new FakeProvider();
    return start({
      provider: {
        name: "Example ID",
        issuer: provider.issuer,
        clientId: "client",
        clientSecret: "hush",
      },
    });
  }

  /** Follows the browser to the provider and back, and answers the page it ends on. */
  async function visit(
    openUrl: string,
    change: (claims: Record<string, unknown>) => Record<string, unknown> = (each) => each,
    options: { readonly cookie?: string; readonly state?: string } = {},
  ): Promise<{ readonly status: number; readonly text: string; readonly policy: string }> {
    const left = await fetch(openUrl, { redirect: "manual" });
    const to = new URL(left.headers.get("location") ?? "");
    expect(to.searchParams.get("scope")).toBe("openid email profile");
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    if (provider !== undefined) {
      provider.claims = change(claims(to.searchParams.get("nonce") ?? ""));
    }
    const back = new URL(to.searchParams.get("redirect_uri") ?? "");
    back.searchParams.set("state", options.state ?? to.searchParams.get("state") ?? "");
    back.searchParams.set("code", "provider-code");
    const cookie = options.cookie ?? left.headers.get("set-cookie")?.split(";")[0] ?? "";
    const page = await fetch(back, { headers: { cookie } });
    const policy = page.headers.get("content-security-policy") ?? "";
    return { status: page.status, text: await page.text(), policy };
  }

  const shown = (page: { readonly text: string }) =>
    /class="code">(\d{4} \d{4})</.exec(page.text)?.[1] ?? "";
  const begin = async (key: TestKey, role: ConnectRole = "computer") =>
    (await ask("POST", "/v1/sign-in/provider", { registration: registration(key, role) })).body;
  /** The same for an app whose browser hands the answer back. */
  const beginBack = async (key: TestKey, back: ConnectWayBack) => {
    const wanted = { registration: registration(key), with: "provider", back };
    return (await ask("POST", "/v1/sign-in/browser", wanted)).body;
  };
  /** What the page's form or link carries. */
  const carried = ({ text }: { readonly text: string }) => {
    const [, link] = /<a id="back" class="button" href="([^"]+)"/.exec(text) ?? [];
    if (link !== undefined) return readConnectReturnLink(link.replace("&amp;", "&"));
    const field = (name: string) =>
      new RegExp(`name="${name}" value="([A-Za-z0-9_-]+)"`).exec(text)?.[1] ?? "";
    return { requestId: field("request"), code: field("code") };
  };

  test("signs in with the code its page shows, in the app that asked", async () => {
    startWithProvider();
    const key = testKey();
    const started = await begin(key);
    const code = shown(await visit(started.openUrl));
    expect((await complete(testKey(), started.requestId, code)).body.kind).toBe("code-refused");
    expect((await complete(key, started.requestId, code)).body).toMatchObject({
      status: "signed-in",
      email: ME,
      suggestedName: "Ada Lovelace",
    });
    expect(provider?.tokenRequests[0]?.get("code_verifier")).toHaveLength(43);
    const moved = testKey();
    const again = await begin(moved);
    const page = await visit(again.openUrl, (each) => ({ ...each, email: "renamed@example.com" }));
    expect((await complete(moved, again.requestId, shown(page))).body.email).toBe(ME);
  });

  test("shows a code to type to the command line alone", async () => {
    startWithProvider();
    for (const role of ["device", "desktop"] as const) {
      expect((await begin(testKey(), role)).kind).toBe("not-offered");
    }
    const key = await signIn("desktop");
    await startList(key);
    expect((await ask("POST", "/v1/account/provider", {}, key)).body.kind).toBe("not-offered");
  });

  test.each([
    ["a port on the computer", { kind: "loopback", port: 54_321 }],
    ["the phone app's link", { kind: "app" }],
  ] as const)("hands its answer back by %s, with nothing to type", async (_way, back) => {
    startWithProvider();
    const key = testKey();
    const started = await beginBack(key, back);
    const page = await visit(started.openUrl);
    expect(shown(page)).toBe("");
    expect(page.text).toContain("You are signed in");
    // The link can be copied, and the hidden fields of a form cannot.
    expect(page.text.includes("send its link to nobody")).toBe(back.kind === "app");
    expect(page.text).toContain('src="/back.js"');
    const action = 'action="http://127.0.0.1:54321/octant-connect/return"';
    expect(page.text.includes(action)).toBe(back.kind === "loopback");
    expect(page.policy).toContain(
      `form-action ${back.kind === "loopback" ? "http://127.0.0.1:54321" : "'none'"};`,
    );
    const { code = "", requestId = "" } = carried(page) ?? {};
    expect(requestId).toBe(started.requestId);
    expect(code).toHaveLength(32);
    expect((await complete(testKey(), requestId, code)).body.kind).toBe("code-refused");
    expect((await complete(key, requestId, code)).body).toMatchObject({
      status: "signed-in",
      email: ME,
      suggestedName: "Ada Lovelace",
    });
    expect((await complete(key, requestId, code)).body.kind).toBe("code-refused");
    // A minute later the browser's part is over for good.
    const late = await beginBack(key, back);
    const lately = carried(await visit(late.openUrl))?.code ?? "";
    now += MINUTE;
    expect((await complete(key, late.requestId, lately)).body.kind).toBe("code-refused");
  });

  test("is not left for with a request made for a mail", async () => {
    startWithProvider();
    const mailed = await startEmail(testKey());
    const page = `${service?.address ?? ""}/sign-in/provider?request=${String(mailed.body.requestId)}`;
    expect((await fetch(page, { redirect: "manual" })).status).toBe(410);
  });

  test("refuses an answer with anything wrong in it", async () => {
    startWithProvider();
    const wrong: ReadonlyArray<(each: Record<string, unknown>) => Record<string, unknown>> = [
      (each) => ({ ...each, iss: "https://other.example.com" }),
      (each) => ({ ...each, aud: "another-client" }),
      (each) => ({ ...each, aud: ["client", "another-client"] }),
      (each) => ({ ...each, nonce: "another" }),
      (each) => ({ ...each, exp: now / 1000 - 120 }),
      (each) => ({ ...each, email_verified: false }),
      (each) => ({ ...each, email_verified: "true" }),
      (each) => ({ ...each, email: "stranger@example.com" }),
      (each) => ({ ...each, sub: "" }),
    ];
    for (const change of wrong) {
      const page = await visit((await begin(testKey())).openUrl, change);
      expect([page.status, shown(page)]).toEqual([403, ""]);
    }
    if (provider === undefined) throw new Error("No provider");
    const { claims: held } = provider;
    for (const tamper of [
      (token: string) => `${token.slice(0, -8)}AAAAAAAA`,
      () => symmetricToken(held, "client"),
      (token: string) => `${token.split(".").slice(0, 2).join(".")}.`,
    ]) {
      provider.tamper = tamper;
      expect((await visit((await begin(testKey())).openUrl)).status).toBe(403);
    }
  });

  test("holds the trip to one browser and one state", async () => {
    startWithProvider();
    const key = testKey();
    const url = async () => (await begin(key)).openUrl;
    expect((await visit(await url(), undefined, { cookie: "octant-connect-trip=x" })).status).toBe(
      403,
    );
    expect((await visit(await url(), undefined, { state: "made-up" })).status).toBe(403);
    expect((await fetch(`${service?.address ?? ""}/sign-in/provider?request=none`)).status).toBe(
      410,
    );
  });

  test("never joins an existing account by its email address alone", async () => {
    startWithProvider();
    const key = await signIn("desktop");
    const phone = await signIn();
    await startList(key, [{ role: "device", publicKey: phone.spki }]);
    const page = await visit((await begin(testKey())).openUrl);
    expect(page.status).toBe(403);
    expect(page.text).toContain("already has an account");

    const add = { add: "provider", back: { kind: "loopback", port: 54_321 } };
    // A phone changes no way to sign in, though it is in.
    expect((await ask("POST", "/v1/account/browser", add, phone)).body.kind).toBe("not-allowed");
    const linking = (await ask("POST", "/v1/account/browser", add, key)).body;
    const back = await visit(linking.openUrl);
    expect(back.text).toContain("Go back to Octant to finish</button>");
    const finish = carried(back) ?? { requestId: "", code: "" };
    expect((await complete(key, finish.requestId, finish.code)).body.kind).toBe("code-refused");
    const done = await ask("POST", "/v1/account/browser/complete", finish, key);
    expect(done.body.status).toBe("done");
    expect(mails.at(-1)?.text).toContain("A sign-in provider was linked to your account");

    const linked = testKey();
    const started = await begin(linked);
    const in_ = await complete(linked, started.requestId, shown(await visit(started.openUrl)));
    expect(in_.body.status).toBe("signed-in");
    const account: ConnectAccount = (await ask("GET", "/v1/account", undefined, key)).body;
    expect(account.providerLinks).toHaveLength(1);
    const unlink = { linkId: account.providerLinks[0]?.linkId };
    expect((await ask("POST", "/v1/account/provider/remove", unlink, key)).body.status).toBe(
      "done",
    );
    expect(mails.at(-1)?.text).toContain("A sign-in provider was unlinked from your account");
    expect((await ask("GET", "/v1/account", undefined, linked)).body.kind).toBe("not-signed-in");
    expect((await ask("GET", "/v1/account", undefined, key)).status).toBe(200);
  });

  test("goes as the person puts their own list back, and ends what came in through it", async () => {
    startWithProvider();
    await startList(await signIn("desktop"));
    const intruder = await signInOnServer("desktop");
    const mine = (await ask("GET", "/v1/circle", undefined, intruder)).body.entries;
    const [theirKey, theirHost] = [testKey(), "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12"];
    await proveComputer(intruder, theirKey, theirHost);
    now += MINUTE;
    const member = computerMember(theirKey, theirHost);
    const theirs = signedList(theirKey, [{ kind: "start", member }], now);
    const put = async (key: TestKey, entries: unknown) =>
      (await ask("POST", "/v1/circle", { after: 0, entries, startOver: true }, key)).body.status;
    expect(await put(intruder, theirs)).toBe("ok");

    const add = { add: "provider", back: { kind: "loopback", port: 54_321 } };
    const { openUrl } = (await ask("POST", "/v1/account/browser", add, intruder)).body;
    const finish = carried(await visit(openUrl));
    expect((await ask("POST", "/v1/account/browser/complete", finish, intruder)).body.status).toBe(
      "done",
    );
    const linked = testKey();
    const started = await begin(linked);
    await complete(linked, started.requestId, shown(await visit(started.openUrl)));
    await proveComputer(linked, testKey(), "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a13");
    const waiting = contact(linked);
    expect(await waiting.next()).toEqual({ kind: "ready" });

    const studio = await signInOnServer("desktop");
    await proveComputer(studio);
    // The service looks at what is open after a command on the server too, so that one goes first.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await put(studio, mine)).toBe("ok");
    expect(await waiting.closed).toBe(4401);
    expect(mails.at(-1)?.text).toContain("A sign-in provider was unlinked from your account");
    const account: ConnectAccount = (await ask("GET", "/v1/account", undefined, studio)).body;
    expect(account.providerLinks).toEqual([]);
  });

  test("is not tied to an account made while the person was away at it", async () => {
    startWithProvider();
    const key = testKey();
    const started = await begin(key);
    const code = shown(await visit(started.openUrl));
    await signIn();
    expect((await complete(key, started.requestId, code)).body.kind).toBe("code-refused");
  });
});

describe("the relay", () => {
  test("passes bytes both ways, and says a computer is online while it waits", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { deviceEnd, computerEnd } = await joined(device, computer);
    deviceEnd.socket.send(new Uint8Array([1, 2, 3]));
    expect(await computerEnd.next()).toEqual(new Uint8Array([1, 2, 3]));
    computerEnd.socket.send(JSON.stringify({ kind: "open" }));
    expect(await deviceEnd.next()).toEqual({ kind: "open" });
    const account: ConnectAccount = (await ask("GET", "/v1/account", undefined, device)).body;
    expect(account.entries.at(-1)?.computer).toMatchObject({ online: true, reachable: true });
    deviceEnd.socket.close();
    expect(await computerEnd.closed).toBe(1000);
  });

  test("asks the computer nothing for a device it did not tick, or while it is off", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    expect(await reachFor(device).closed).toBe(4404);
    const waiting = contact(computer);
    await waiting.next();
    expect(await reachFor(device, "c".repeat(64)).closed).toBe(4403);
    expect(await reachFor(device, PAIRING, "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12").closed).toBe(
      4404,
    );
    waiting.socket.send(JSON.stringify({ fingerprints: [PAIRING], reachable: false }));
    await settled();
    expect(await reachFor(device).closed).toBe(4403);
  });

  test("shows whoever runs it a connection that came and went between two looks", async () => {
    const free = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = free.port ?? 0;
    void free.stop(true);
    const address = `http://localhost:${String(port)}`;
    start({ panel: { address, email: ME, port } });
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { waiting, deviceEnd } = await joined(device, computer);
    deviceEnd.socket.close();
    await deviceEnd.closed;
    waiting.socket.close();
    await waiting.closed;
    await settled();

    const post = (path: string, value: object) =>
      fetch(`${address}${path}`, {
        method: "POST",
        headers: { origin: address, "content-type": "application/json" },
        body: JSON.stringify(value),
      });
    const sent = (await (await post("/panel/code/send", {})).json()) as { askedId: string };
    const code = /\b\d{4} \d{4}\b/.exec(mails.at(-1)?.text ?? "")?.[0] ?? "";
    const entered = await post("/panel/code/use", { askedId: sent.askedId, code });
    const cookie = entered.headers.get("set-cookie")?.split(";")[0] ?? "";
    const state = await fetch(`${address}/panel/state`, { headers: { cookie } });
    expect(await state.json()).toMatchObject({
      use: { computers: 0, connections: 0 },
      day: { points: [{ computers: 1, connections: 1 }] },
    });
  });

  test("lets in no stranger, no replay and no computer that was not asked", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    const other = await signIn("computer");
    await listComputer(computer);
    expect(await contact(testKey()).closed).toBe(4401);
    expect(await contact(other).closed).toBe(4403);
    expect(await reachFor(computer).closed).toBe(4403);
    const waiting = contact(computer);
    await waiting.next();
    const deviceEnd = reachFor(device);
    const { connectionId } = (await waiting.next()) as { readonly connectionId: string };
    expect(await open("/v1/relay/serve", other, { connectionId }).closed).toBe(4404);
    const serving = open("/v1/relay/serve", computer, { connectionId });
    await serving.next();
    expect(await open("/v1/relay/serve", computer, { connectionId }).closed).toBe(4404);
    expect(await deviceEnd.next()).toMatchObject({ kind: "joined" });
    const early = reachFor(device);
    await waiting.next();
    early.socket.send("too soon");
    expect(await early.closed).toBe(4401);
  });

  test.each([
    ["the device is unticked", "untick"],
    ["the switch goes off", "off"],
    ["the device is signed out", "device-out"],
    ["the computer is signed out", "computer-out"],
    ["the computer leaves the list", "unlisted"],
    ["the address leaves the server's list", "address"],
  ])("closes an open connection when %s", async (_name, how) => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { waiting, deviceEnd, computerEnd } = await joined(device, computer);
    if (how === "untick") {
      waiting.socket.send(JSON.stringify({ fingerprints: [], reachable: true }));
    } else if (how === "off") {
      waiting.socket.send(JSON.stringify({ fingerprints: [PAIRING], reachable: false }));
    } else if (how === "address") {
      admin("remove", ME);
    } else if (how === "unlisted") {
      await ask("PUT", "/v1/account/this", { name: "Studio", computer: null }, computer);
    } else {
      const helper = await signIn();
      const { entries } = (await ask("GET", "/v1/account", undefined, helper)).body;
      const { entryId } = entries[how === "device-out" ? 0 : 1];
      await ask("POST", "/v1/account/sign-out", { kind: "one", entryId }, helper);
    }
    expect(await deviceEnd.closed).toBeGreaterThanOrEqual(4401);
    expect(await computerEnd.closed).toBeGreaterThanOrEqual(4401);
    expect(await reachFor(device).closed).toBeGreaterThanOrEqual(4401);
  });

  test("holds one computer to 32 connections", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const waiting = contact(computer);
    await waiting.next();
    for (let opened = 0; opened < 32; opened += 1) {
      reachFor(device);
      await waiting.next();
    }
    expect(await reachFor(device).closed).toBe(4429);
  });

  test("holds a network to what strangers there ask, and a sign-in to its own", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    /** Every socket here comes from one network address. */
    const codes = async (key: TestKey, count: number) => {
      const got = new Set<number>();
      for (let left = count; left > 0; left -= 40) {
        const some = Array.from({ length: Math.min(left, 40) }, () => reachFor(key).closed);
        for (const code of await Promise.all(some)) got.add(code);
      }
      return [...got];
    };
    // Nothing is listed, so each is answered and none is held open.
    expect(await codes(device, 1_200)).toEqual([4404]);
    expect(await codes(device, 1)).toEqual([4429]);
    expect(await codes(computer, 1)).toEqual([4403]);
    now += MINUTE;
    expect(await codes(device, 1)).toEqual([4404]);
    expect(await codes(testKey(), 240)).toEqual([4401]);
    const full = await fetch(`${service?.address ?? ""}/v1/relay/open`);
    expect(full.status).toBe(429);
    now += MINUTE;
    expect(await codes(testKey(), 1)).toEqual([4401]);
  });
});

describe("what keeps one from taking the place of others", () => {
  const from = (index: number) => `192.0.2.${String(index)}`;

  test("a flood of silent sockets keeps nobody out that says who they are", async () => {
    start({}, { silent: 5 });
    const device = await signIn();
    const flood = Array.from({ length: 5 }, (_, index) => silentFrom(from(index)));
    for (const { opened } of flood) expect(await opened).toBe(true);
    // Nothing is listed: the answer shows that the sign-in was heard.
    expect(await reachFor(device).closed).toBe(4404);
    expect(await flood[0]?.closed).toBe(4503);
    const late = Array.from({ length: 3 }, (_, index) => silentFrom(from(100 + index)));
    for (const { opened } of late) expect(await opened).toBe(true);
    expect(await reachFor(device).closed).toBe(4404);
  });

  test("one network holds only so many silent sockets, and gets the place of each that ends", async () => {
    start({}, { silentPerNetwork: 3 });
    const held = Array.from({ length: 3 }, () => silentFrom(from(1)));
    for (const { opened } of held) expect(await opened).toBe(true);
    expect(await refusedFrom(from(1))).toBe(429);
    const elsewhere = silentFrom(from(2));
    expect(await elsewhere.opened).toBe(true);
    held[0]?.socket.close();
    await held[0]?.closed;
    await settled();
    expect(await silentFrom(from(1)).opened).toBe(true);
  });

  test("when there is no more room, the account with most gives up a place", async () => {
    // Room for one contact and two connections, which are two sockets each.
    start({ maxSockets: 5 });
    const greedy = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const first = await joined(greedy, computer);
    const second = await joined(greedy, computer, first.waiting);
    expect(await reachFor(greedy).closed).toBe(4503);
    expect(second.deviceEnd.socket.readyState).toBe(WebSocket.OPEN);

    admin("add", "friend@example.com");
    const other = await signIn("computer", "friend@example.com");
    await listComputer(other);
    const modest = contact(other);
    expect(await modest.next()).toEqual({ kind: "ready" });
    // Its oldest connection goes, and its computer can still be reached.
    expect(await first.deviceEnd.closed).toBe(4503);
    expect(await first.computerEnd.closed).toBe(4503);
    for (const { socket } of [modest, first.waiting, second.deviceEnd, second.computerEnd]) {
      expect(socket.readyState).toBe(WebSocket.OPEN);
    }
  });

  test("one that is not let in, or takes its own old place, costs nobody theirs", async () => {
    start({ maxSockets: 3 });
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { computerEnd, deviceEnd, waiting } = await joined(device, computer);
    admin("add", "friend@example.com");
    const other = await signIn("computer", "friend@example.com");
    const connectionId = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a13";
    expect(await open("/v1/relay/serve", other, { connectionId }).closed).toBe(4404);
    expect(await reachFor(await signIn("device", "friend@example.com")).closed).toBe(4404);

    const again = contact(computer);
    expect(await again.next()).toEqual({ kind: "ready" });
    expect(await waiting.closed).toBe(4409);
    for (const { socket } of [again, computerEnd, deviceEnd]) {
      expect(socket.readyState).toBe(WebSocket.OPEN);
    }

    // Its second computer is worth more to it than the connection.
    const second = await signIn("computer");
    const update = {
      name: "Laptop",
      computer: { hostId: connectionId, identityFingerprint: IDENTITY },
    };
    expect((await ask("PUT", "/v1/account/this", update, second)).body.status).toBe("done");
    expect(await contact(second).next()).toEqual({ kind: "ready" });
    expect(await deviceEnd.closed).toBe(4503);
    expect(again.socket.readyState).toBe(WebSocket.OPEN);
  });

  test("an account has a number of connections, whichever of its computers they go to", async () => {
    start({}, { connectionsPerAccount: 3 });
    const other = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a12";
    const device = await signIn();
    const waiting = [];
    for (const hostId of [HOST_ID, other]) {
      const computer = await signIn("computer");
      const update = { name: "Studio", computer: { hostId, identityFingerprint: IDENTITY } };
      expect((await ask("PUT", "/v1/account/this", update, computer)).body.status).toBe("done");
      const each = contact(computer);
      await each.next();
      waiting.push(each);
    }
    const first = reachFor(device);
    await waiting[0]?.next();
    for (let opened = 0; opened < 2; opened += 1) {
      reachFor(device, PAIRING, other);
      await waiting[1]?.next();
    }
    expect(await reachFor(device).closed).toBe(4429);
    expect(await reachFor(device, PAIRING, other).closed).toBe(4429);
    first.socket.close();
    await settled();
    reachFor(device);
    expect(await waiting[0]?.next()).toMatchObject({ kind: "connection" });
  });

  test("a computer that never stops talking loses its contact", async () => {
    start();
    const computer = await signIn("computer");
    await listComputer(computer);
    const waiting = contact(computer);
    await waiting.next();
    const reach = JSON.stringify({ fingerprints: [PAIRING], reachable: true });
    for (let said = 0; said < 600; said += 1) waiting.socket.send(reach);
    await settled();
    expect(waiting.socket.readyState).toBe(WebSocket.OPEN);
    waiting.socket.send(reach);
    expect(await waiting.closed).toBe(4429);
  });

  test("a device that stopped reading ends its own connection and no other", async () => {
    start();
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const waiting = contact(computer);
    await waiting.next();
    const serve = async () => {
      const { connectionId } = (await waiting.next()) as { readonly connectionId: string };
      const end = open("/v1/relay/serve", computer, { connectionId });
      await end.next();
      return end;
    };
    await stalledDevice(device);
    const stalled = await serve();
    const reader = reachFor(device);
    const read = await serve();
    await reader.next();
    const part = new Uint8Array(64 * 1024);
    let ended = false;
    void stalled.closed.then(() => (ended = true));
    for (let sent = 0; sent < 400 && !ended; sent += 1) {
      stalled.socket.send(part);
      if (sent % 10 === 0) await settled();
    }
    expect(await stalled.closed).toBe(4503);
    read.socket.send(new Uint8Array([7]));
    expect(await reader.next()).toEqual(new Uint8Array([7]));
  });

  test("an account that sends too much is slowed, and loses nothing", async () => {
    // Half a megabyte at once, then one a second.
    start({ accountMegabits: 8 });
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { deviceEnd, computerEnd } = await joined(device, computer);
    const began = performance.now();
    const parts = 16;
    for (let index = 0; index < parts; index += 1) {
      computerEnd.socket.send(new Uint8Array(64 * 1024).fill(index));
    }
    for (let index = 0; index < parts; index += 1) {
      const part = (await deviceEnd.next()) as Uint8Array;
      expect([part.length, part[0], part.at(-1)]).toEqual([64 * 1024, index, index]);
    }
    expect(performance.now() - began).toBeGreaterThan(300);
  });

  test("what was held back still arrives when the other end closes", async () => {
    start({ accountMegabits: 1 });
    const device = await signIn();
    const computer = await signIn("computer");
    await listComputer(computer);
    const { deviceEnd, computerEnd } = await joined(device, computer);
    for (let index = 0; index < 6; index += 1) {
      computerEnd.socket.send(new Uint8Array(64 * 1024).fill(index));
    }
    computerEnd.socket.close(1000);
    for (let index = 0; index < 6; index += 1) {
      expect(((await deviceEnd.next()) as Uint8Array)[0]).toBe(index);
    }
    expect(await deviceEnd.closed).toBe(1000);
  });
});

describe("a pass for the share service", () => {
  const share = {
    origin: "https://share.octant.example.com",
    reachedAt: "https://share.octant.example.com",
    passKey: "k".repeat(43),
  };
  const signed = (text: string) =>
    createHmac("sha256", share.passKey).update(text).digest("base64url");

  test("goes to a computer, for one link, and to no device", async () => {
    start({ share });
    const about = await ask("GET", "/v1/about");
    expect(about.body.shareAddress).toBe(share.origin);
    const computer = await signIn("computer");
    const shareId = "s".repeat(22);
    const pass = (await ask("POST", "/v1/share-pass", { shareId }, computer)).body.pass;
    const [version, id, expiresAt, mark, links, days, signature] = pass.split(".");
    expect([version, id, Number(expiresAt), links, days]).toEqual([
      "v2",
      shareId,
      now + 5 * MINUTE,
      "100",
      "none",
    ]);
    expect(mark).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const facts = [share.origin, id, expiresAt, mark, links, days].join("|");
    expect(signature).toBe(signed(`octant/connect-share-pass/v2|${facts}`));
    const device = await signIn();
    expect((await ask("POST", "/v1/share-pass", { shareId }, device)).body.kind).toBe(
      "not-allowed",
    );
    // Nor to a computer that waits to be accepted.
    await startList(await signIn("desktop"));
    expect((await ask("POST", "/v1/share-pass", { shareId }, computer)).body.kind).toBe(
      "not-allowed",
    );
    expect((await ask("GET", "/v1/allowance", undefined, computer)).body.kind).toBe("not-allowed");
  });

  test("says what this account's links may be, with one mark for all of them", async () => {
    start({ share });
    const [one, other] = [await signIn("computer"), await signIn("computer")];
    admin("add", "other@example.com");
    const stranger = await signIn("computer", "other@example.com");
    const facts = async (key: TestKey) => {
      const { body } = await ask("POST", "/v1/share-pass", { shareId: "s".repeat(22) }, key);
      const [, , , mark, links, days] = body.pass.split(".");
      return { mark, links, days, says: (await ask("GET", "/v1/allowance", undefined, key)).body };
    };
    const before = await facts(one);
    expect(before.says).toEqual({ status: "ok", mostLinks: 100 });
    admin("allowance", "link-days", "30");
    admin("allowance", "me@example.com", "links", "5");
    const mine = await facts(one);
    expect(mine).toEqual({
      mark: before.mark,
      links: "5",
      days: "30",
      says: { status: "ok", mostLinks: 5, mostLinkDays: 30 },
    });
    expect(await facts(other)).toEqual(mine);
    const theirs = await facts(stranger);
    expect(theirs).toMatchObject({ links: "100", days: "30" });
    expect(theirs.mark).not.toBe(mine.mark);
    // It is made from an id that nobody outside the service has seen, and not from the address.
    for (const email of ["me@example.com", "other@example.com"]) {
      expect([mine.mark, theirs.mark]).not.toContain(
        signed(`octant/connect-share-mark/v1|${email}`),
      );
    }
  });

  test("made links that end with its account, also when that is deleted by a command", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const shares = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        asked.push({ path: new URL(request.url).pathname, ...((await request.json()) as object) });
        return Response.json({ ended: 1 });
      },
    });
    try {
      // Reached inside the server, while the pass and the order name what people see.
      start({ share: { ...share, reachedAt: `http://127.0.0.1:${String(shares.port)}` } });
      const computer = await signIn("computer");
      const { pass } = (await ask("POST", "/v1/share-pass", { shareId: "s".repeat(22) }, computer))
        .body;
      const mark = String(pass).split(".")[3] ?? "";
      expect(admin("delete-account", "me@example.com").code).toBe(0);
      for (let tries = 0; asked.length === 0 && tries < 100; tries += 1) await Bun.sleep(50);
      const expiresAt = now + 2 * MINUTE;
      const signature = signed(
        `octant/connect-share-end/v1|${share.origin}|${mark}|${String(expiresAt)}`,
      );
      expect(asked).toEqual([{ path: "/api/v1/accounts/end", mark, expiresAt, signature }]);
    } finally {
      await shares.stop(true);
    }
  });
});

describe("what a browser gets", () => {
  test("cannot be framed, cached or made to run anything else", async () => {
    start();
    const page = await fetch(`${service?.address ?? ""}/`);
    expect(page.status).toBe(200);
    const policy = page.headers.get("content-security-policy");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect((await ask("GET", "/nothing")).status).toBe(404);
  });
});
