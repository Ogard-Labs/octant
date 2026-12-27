import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONNECT_LIBRARY_BODY_HEADER,
  CONNECT_LIBRARY_ROUTES,
  decodeConnectLibraryParts,
  decodeConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import { CONNECT_PROOF_HEADER, CONNECT_ROUTES } from "@octant/contracts/octant-connect";
import { connectCircleEntryText } from "@octant/domain/octant-connect-circle";
import { missingFiles, runAdmin } from "./adminCli.ts";
import {
  computerClaim,
  computerMember,
  proofFor,
  registration,
  signedList,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import { sha256Hex } from "./keys.ts";
import { lockedFile, rowsAreOver, TestRow } from "./library.test-support.ts";
import type { Mail } from "./mail.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";

setDefaultTimeout(30_000);

const ME = "me@example.com";
const HOST_ID = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const MIB = 1024 * 1024;
let dataDir = "";
let service: ConnectService | undefined;
let mails: Mail[] = [];
const sockets: WebSocket[] = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
  service?.stop();
  service = undefined;
  rmSync(dataDir, { recursive: true, force: true });
  mails = [];
});

function start(accountMegabits = 0): void {
  dataDir = mkdtempSync(join(tmpdir(), "octant-connect-"));
  service = startConnectService(
    {
      host: "127.0.0.1",
      port: 0,
      address: undefined,
      dataDir,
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
      trustProxy: false,
      accountMegabits,
      maxSockets: 6_000,
      panel: undefined,
    },
    { sendMail: async (mail) => void mails.push(mail) },
  );
}

function admin(...args: string[]) {
  const store = new ConnectStore(dataDir);
  try {
    return runAdmin(args, store);
  } finally {
    store.close();
  }
}

interface Sent {
  readonly body?: string | Uint8Array;
  /** What the request says that its body is, where that is not what it is. */
  readonly claims?: string | Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
}

const bodyDigest = (body: string | Uint8Array) =>
  createHash("sha256").update(body).digest("base64url");

/** Signs a request as an app does, whose body may be bytes. */
function headersFor(method: string, path: string, key: TestKey, sent: Sent) {
  const claims = sent.claims ?? sent.body ?? "";
  const address = service?.address ?? "";
  const request = { method, path, body: claims as string };
  return {
    [CONNECT_PROOF_HEADER]: proofFor(key, request, { address, at: Date.now() }),
    ...(claims === "" ? {} : { [CONNECT_LIBRARY_BODY_HEADER]: bodyDigest(claims) }),
    ...sent.headers,
  };
}

const ask = (method: string, path: string, key: TestKey, sent: Sent = {}): Promise<Response> =>
  fetch(`${service?.address ?? ""}${path}`, {
    method,
    headers: headersFor(method, path, key, sent),
    ...(sent.body === undefined ? {} : { body: sent.body as string }),
  });

const askJson = async (method: string, path: string, key: TestKey, value?: unknown) => {
  const sent = value === undefined ? {} : { body: JSON.stringify(value) };
  // Tests read whatever came back.
  return (await (await ask(method, path, key, sent)).json()) as any;
};

/** Signs in with a code from the server, which shows who the person is. */
async function signIn(): Promise<TestKey> {
  const key = testKey();
  const asked = { registration: registration(key, "computer", "Studio", "macos"), email: ME };
  const started = await fetch(`${service?.address ?? ""}/v1/sign-in/email`, {
    method: "POST",
    body: JSON.stringify(asked),
  });
  const { requestId } = (await started.json()) as { requestId: string };
  const code = admin("code", ME).message.split("\n")[0] ?? "";
  const done = await askJson("POST", "/v1/sign-in/complete", key, { requestId, code });
  expect(done.status).toBe("signed-in");
  return key;
}

/** One computer that is in, with the library turned on by the operator. */
async function computer() {
  admin("library", "on");
  const key = await signIn();
  const identity = testKey();
  const claim = computerClaim(key, identity, HOST_ID);
  expect((await askJson("PUT", "/v1/circle/computer", key, claim)).status).toBe("ok");
  const change = { kind: "start", member: computerMember(identity, HOST_ID) } as const;
  const entries = signedList(identity, [change], Date.now());
  const write = { after: 0, entries, startOver: true };
  expect((await askJson("POST", "/v1/circle", key, write)).status).toBe("ok");
  const digests = entries.map((entry) => sha256Hex(connectCircleEntryText(entry)));
  const [entry = ""] = digests;
  const standing = { identity, list: entry, digests, entry };
  return { key, identity, standing, row: new TestRow(standing) };
}

const filePath = (row: string, number: number, kind: string) =>
  `${CONNECT_LIBRARY_ROUTES.files}?row=${row}&number=${String(number)}&kind=${kind}`;

async function put(
  key: TestKey,
  row: TestRow,
  number: number,
  body: Uint8Array,
  kind = "change",
): Promise<unknown> {
  return (await ask("PUT", filePath(row.row, number, kind), key, { body })).json();
}

const read = async (key: TestKey, row: string, after = 0) => {
  const path = `${CONNECT_LIBRARY_ROUTES.files}?row=${row}&after=${String(after)}`;
  const response = await ask("GET", path, key);
  return decodeConnectLibraryParts(new Uint8Array(await response.arrayBuffer()));
};

describe("the artifact library over the wire", () => {
  test("is kept, read, dropped and ended", async () => {
    start();
    const { key, row, standing } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const large = lockedFile(7 * MIB);
    expect(await put(key, row, 2, large)).toEqual({ status: "done" });
    expect(await put(key, row, 2, large)).toEqual({ status: "not-taken", why: "taken" });
    expect(await put(key, row, 3, lockedFile(), "note")).toEqual({ status: "done" });
    const [first, second, third, last] = await read(key, row.row);
    expect(first).toMatchObject({ kind: "keys", number: 1 });
    if (second?.kind !== "locked") throw new Error("Not a locked file.");
    expect(sha256Hex(second.bytes)).toBe(sha256Hex(large));
    expect([third?.number, last]).toEqual([3, { kind: "end", number: 3 }]);

    const drop = {
      files: [{ row: row.row, number: 2 }],
      note: { row: row.row, number: 3 },
    };
    expect(await askJson("POST", CONNECT_LIBRARY_ROUTES.drop, key, drop)).toEqual({
      status: "done",
    });
    expect((await read(key, row.row, 1)).map(({ kind }) => kind)).toEqual([
      "dropped",
      "locked",
      "end",
    ]);
    const state = decodeConnectLibraryState(
      await askJson("GET", CONNECT_LIBRARY_ROUTES.library, key),
    );
    expect(state).toMatchObject({ takes: true, space: { files: 2 }, rows: [{ newest: 3 }] });
    const list = await askJson("GET", `${CONNECT_LIBRARY_ROUTES.list}?id=${standing.list}`, key);
    expect(list.entries).toHaveLength(1);

    const over = rowsAreOver(standing, [row.row], Date.now());
    expect(await askJson("POST", CONNECT_LIBRARY_ROUTES.over, key, over)).toEqual({
      status: "done",
    });
    expect(await askJson("GET", CONNECT_LIBRARY_ROUTES.library, key)).toMatchObject({
      rows: [],
      over: [over],
    });
    expect(await put(key, row, 4, lockedFile())).toEqual({ status: "not-taken", why: "over" });
  });

  test("takes nothing but what its sender signed", async () => {
    start();
    const { key, row } = await computer();
    const path = filePath(row.row, 1, "keys");
    const body = row.keys(1);
    const answers = async (sent: Sent, by = key) => {
      const response = await ask("PUT", path, by, sent);
      return ((await response.json()) as { kind: string }).kind;
    };
    expect(await answers({ body, claims: row.keys(1) })).toBe("bad-proof");
    expect(await answers({ body, headers: { [CONNECT_LIBRARY_BODY_HEADER]: "none" } })).toBe(
      "invalid",
    );
    const other = bodyDigest("something else");
    expect(await answers({ body, headers: { [CONNECT_LIBRARY_BODY_HEADER]: other } })).toBe(
      "bad-proof",
    );
    expect(await answers({ body }, testKey())).toBe("not-signed-in");
    expect(await read(key, row.row).catch(() => "nothing")).toBe("nothing");
    // Every request has one form.
    for (const wrong of [
      `${CONNECT_LIBRARY_ROUTES.files}?number=1&row=${row.row}&kind=keys`,
      `${path}&more=1`,
      filePath(row.row, 0, "keys"),
      filePath("no-row", 1, "keys"),
      filePath(row.row, 1, "other"),
    ]) {
      expect((await ask("PUT", wrong, key, { body })).status).toBe(400);
    }
    expect((await ask("PATCH", CONNECT_LIBRARY_ROUTES.library, key, { body })).status).toBe(404);
  });

  test("holds every other request to what it was", async () => {
    start();
    const { key, row } = await computer();
    const { listening = "" } = service ?? {};
    const large = "x".repeat(300 * 1024);
    const post = (path: string, body: string | ReadableStream) =>
      fetch(`${listening}${path}`, { method: "POST", body, duplex: "half" } as RequestInit);
    expect((await post("/v1/sign-in/email", large)).status).toBe(400);
    // The same without saying how long it is.
    const stream = new Response(large).body;
    if (stream === null) throw new Error("No body.");
    expect((await post("/v1/sign-in/email", stream)).status).toBe(400);
    const tooLarge = randomBytes(2 * MIB + 1);
    const keys = await ask("PUT", filePath(row.row, 1, "keys"), key, { body: tooLarge });
    expect(keys.status).toBe(400);
  });

  test("does not wait for a body that never comes whole", async () => {
    start();
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const { listening = "" } = service ?? {};
    const path = filePath(row.row, 2, "change");
    const body = lockedFile(7 * MIB);
    // One of them takes nearly all the room that an account has, until it is gone.
    const wires = [0].map(() => {
      const wire = connectTcp(Number(new URL(listening).port), "127.0.0.1");
      wire.on("error", () => undefined);
      const headers = headersFor("PUT", path, key, { body });
      wire.write(
        [
          `PUT ${path} HTTP/1.1`,
          "Host: connect",
          `Content-Length: ${String(body.byteLength)}`,
          ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
          "",
          "",
        ].join("\r\n"),
      );
      wire.write(body.subarray(0, 1000));
      return wire;
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await put(key, row, 2, body)).toMatchObject({ status: "refused", kind: "too-many" });
    for (const wire of wires) wire.destroy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await put(key, row, 2, body)).toEqual({ status: "done" });
  });

  test("keeps no room for a reader that went away", async () => {
    start();
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    expect(await put(key, row, 2, lockedFile(6 * MIB))).toEqual({ status: "done" });
    const path = `${CONNECT_LIBRARY_ROUTES.files}?row=${row.row}&after=0`;
    for (let time = 0; time < 24; time += 1) {
      const response = await ask("GET", path, key);
      expect(response.status).toBe(200);
      const reader = response.body?.getReader();
      await reader?.read();
      await reader?.cancel();
      if (time % 8 === 7) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await read(key, row.row)).toHaveLength(3);
  });

  test("counts toward the account's share", async () => {
    start(8);
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const began = performance.now();
    expect(await put(key, row, 2, lockedFile(MIB))).toEqual({ status: "done" });
    await read(key, row.row);
    // One megabyte a second, with half a second of it at once.
    expect(performance.now() - began).toBeGreaterThan(700);
  });

  test("tells a computer that keeps one here that there is something new", async () => {
    start();
    const { key, row } = await computer();
    const body = JSON.stringify({ fingerprints: [], reachable: false, library: true });
    const path = CONNECT_ROUTES.contact;
    const address = service?.address ?? "";
    const socket = new WebSocket(`${address.replace("http", "ws")}${path}`);
    sockets.push(socket);
    const heard: string[] = [];
    const told = new Promise<void>((resolve) => {
      socket.onmessage = ({ data }) => {
        heard.push((JSON.parse(String(data)) as { kind: string }).kind);
        if (heard.at(-1) === "library") resolve();
      };
    });
    const ready = new Promise<void>((resolve, reject) => {
      socket.onerror = () => reject(new Error("Not let in."));
      socket.onopen = () => {
        const proof = proofFor(key, { method: "GET", path, body }, { address, at: Date.now() });
        socket.send(JSON.stringify({ proof, body }));
        resolve();
      };
    });
    await ready;
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    expect(await put(key, row, 2, lockedFile())).toEqual({ status: "done" });
    await told;
    expect(heard.filter((kind) => kind === "library")).toHaveLength(1);
  });

  test("mails the person when everything is ordered to go", async () => {
    start();
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const { order } = CONNECT_LIBRARY_ROUTES;
    expect(await askJson("POST", order, key, {})).toEqual({ status: "done" });
    expect(await askJson("POST", order, key, {})).toEqual({ status: "done" });
    const about = mails.filter(({ subject }) => subject.includes("will be deleted"));
    expect(about).toHaveLength(1);
    expect(about[0]?.text).toContain("What is on your computers stays there.");
    expect(await askJson("DELETE", order, key)).toEqual({ status: "done" });
    expect(await askJson("DELETE", order, key)).toMatchObject({ kind: "not-found" });
  });

  test("spends nothing of the account's share for a sign-in that nobody accepted", async () => {
    start(1);
    const { key, row, standing } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const waits = await signIn();
    const { drop, order, over } = CONNECT_LIBRARY_ROUTES;
    const file = { row: row.row, number: 1 };
    const said = rowsAreOver(standing, [row.row], Date.now());
    const began = performance.now();
    for (let time = 0; time < 40; time += 1) {
      const answers = [
        await askJson("POST", drop, waits, { files: [file], note: file }),
        await askJson("POST", over, waits, said),
      ];
      expect(answers.map(({ kind }) => kind)).toEqual(["not-allowed", "not-allowed"]);
    }
    // An eighth of a megabyte a second: each of those would have cost a kilobyte at least.
    const stops: string[] = [];
    for (let time = 0; time < 12; time += 1)
      stops.push((await askJson("DELETE", order, waits)).kind);
    expect(stops.slice(0, 10).every((kind) => kind === "not-found")).toBe(true);
    expect(stops.slice(10)).toEqual(["too-many", "too-many"]);
    expect(await put(key, row, 2, lockedFile())).toEqual({ status: "done" });
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  test("takes a request that was signed only once", async () => {
    start();
    const { key, row } = await computer();
    const path = filePath(row.row, 1, "keys");
    const body = row.keys(1);
    const headers = headersFor("PUT", path, key, { body });
    const once = async () => {
      const url = `${service?.address ?? ""}${path}`;
      return (await (await fetch(url, { method: "PUT", headers, body: body as never })).json()) as {
        kind?: string;
        status: string;
      };
    };
    expect(await once()).toEqual({ status: "done" });
    expect(await once()).toMatchObject({ status: "refused", kind: "bad-proof" });
  });

  test("is turned on, limited and counted on the server", async () => {
    start();
    expect(admin("library").message).toContain("Artifact libraries are off");
    const { key, row } = await computer();
    expect(admin("library").message).toContain("0 accounts keep 0 MB in 0 files.");
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    expect(await put(key, row, 2, lockedFile(MIB))).toEqual({ status: "done" });
    expect(admin("library-each", "0.5").message).toContain("Each account may keep 500 MB");
    expect(admin("library-all", "20").message).toContain("all of them 20.0 GB");
    expect(admin("library").message).toContain("1 account keeps 2 MB in 2 files.");
    for (const wrong of ["0", "-1", "many", "1.25"]) {
      expect(admin("library-all", wrong).code).toBe(2);
    }
    expect(admin("library", "maybe").code).toBe(2);
    expect(admin("library", "off").code).toBe(0);
    expect(await put(key, row, 3, lockedFile())).toEqual({ status: "not-taken", why: "off" });
  });

  test("says after a restore how many files nobody brought", async () => {
    start();
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    expect(await put(key, row, 2, lockedFile())).toEqual({ status: "done" });
    const copy = join(dataDir, "copy.sqlite");
    expect(admin("backup", copy).code).toBe(0);
    service?.stop();
    service = undefined;
    rmSync(join(dataDir, "library"), { recursive: true });
    const store = new ConnectStore(dataDir);
    try {
      expect(runAdmin(["restore", copy], store).code).toBe(0);
      expect(await missingFiles(store)).toContain("2 files of the artifact libraries are not here");
      expect(await missingFiles(store)).toBe("");
    } finally {
      store.close();
    }
  });
});
