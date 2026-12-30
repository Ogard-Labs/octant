import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { connect as connectTcp } from "node:net";
import { join } from "node:path";
import {
  CONNECT_LIBRARY_BODY_HEADER,
  CONNECT_LIBRARY_ROUTES,
  decodeConnectLibraryParts,
  decodeConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import { missingFiles, runAdmin } from "./adminCli.ts";
import { testKey, type TestKey } from "./connect.test-support.ts";
import { sha256Hex } from "./keys.ts";
import { lockedFile, rowsAreOver, TestRow } from "./library.test-support.ts";
import { bodyDigest, type Sent, TestService } from "./signedService.test-support.ts";
import { ConnectStore } from "./store.ts";

setDefaultTimeout(30_000);

const ME = "me@example.com";
const MIB = 1024 * 1024;
let service: TestService | undefined;

afterEach(() => {
  service?.remove();
  service = undefined;
});

const start = (accountMegabits = 0): void => {
  service = new TestService(ME, accountMegabits);
};
const its = (): TestService => {
  if (service === undefined) throw new Error("Not started.");
  return service;
};
const admin = (...args: string[]) => its().admin(...args);
const ask = (method: string, path: string, key: TestKey, sent?: Sent) =>
  its().ask(method, path, key, sent);
const askJson = (method: string, path: string, key: TestKey, value?: unknown) =>
  its().askJson(method, path, key, value);

/** One computer that is in, with the library turned on by the operator. */
async function computer() {
  admin("library", "on");
  const signedIn = await its().computer(ME);
  return { ...signedIn, row: new TestRow(signedIn.standing) };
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
    const { listening } = its();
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
    const { listening } = its();
    const path = filePath(row.row, 2, "change");
    const body = lockedFile(7 * MIB);
    // One of them takes nearly all the room that an account has, until it is gone.
    const wires = [0].map(() => {
      const wire = connectTcp(Number(new URL(listening).port), "127.0.0.1");
      wire.on("error", () => undefined);
      const headers = its().headersFor("PUT", path, key, { body });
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
    const { heard, isTold } = await its().contact(key, { library: true });
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    expect(await put(key, row, 2, lockedFile())).toEqual({ status: "done" });
    await isTold("library");
    expect(heard.filter((kind) => kind === "library")).toHaveLength(1);
  });

  test("mails the person when everything is ordered to go", async () => {
    start();
    const { key, row } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const { order } = CONNECT_LIBRARY_ROUTES;
    expect(await askJson("POST", order, key, {})).toEqual({ status: "done" });
    expect(await askJson("POST", order, key, {})).toEqual({ status: "done" });
    const about = its().mails.filter(({ subject }) => subject.includes("will be deleted"));
    expect(about).toHaveLength(1);
    expect(about[0]?.text).toContain("What is on your computers stays there.");
    expect(await askJson("DELETE", order, key)).toEqual({ status: "done" });
    expect(await askJson("DELETE", order, key)).toMatchObject({ kind: "not-found" });
  });

  test("spends nothing of the account's share for a sign-in that nobody accepted", async () => {
    start(1);
    const { key, row, standing } = await computer();
    expect(await put(key, row, 1, row.keys(1), "keys")).toEqual({ status: "done" });
    const waits = await its().signIn(ME);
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
    const headers = its().headersFor("PUT", path, key, { body });
    const once = async () => {
      const url = `${its().address}${path}`;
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
    expect(admin("library-each", "0.5").message).toContain("Each account may keep 512 MB");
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
    const { dataDir } = its();
    const copy = join(dataDir, "copy.sqlite");
    expect(admin("backup", copy).code).toBe(0);
    its().stop();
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
