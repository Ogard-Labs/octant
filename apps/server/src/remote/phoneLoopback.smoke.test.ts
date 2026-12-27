// The phone's site forwarder behind the phone's own port: the app's Swift and
// Kotlin source for a port on 127.0.0.1, built for a computer and run as a
// command, with real HTTP clients in front and the shared forwarder behind.
// Swift runs where swiftc exists, Kotlin where kotlinc and java do.

import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  openMobileSiteForwarder,
  type LoopbackListenerPort,
  type LoopbackSocket,
  type MobileSiteForwarderOptions,
} from "@octant/client-runtime/mobile-site-forwarder";

const PHONE_MODULE = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../mobile/modules/octant-pinned-tls",
);
const nativeBuild = mkdtempSync(join(tmpdir(), "octant-loopback-"));
const running: ChildProcessWithoutNullStreams[] = [];
afterEach(() => {
  for (const child of running.splice(0)) child.kill("SIGKILL");
});
afterAll(() => rmSync(nativeBuild, { recursive: true, force: true }));

/** The forwarder's port over one run of the command, a call a line. */
function commandPort(start: () => ChildProcessWithoutNullStreams): LoopbackListenerPort {
  return async () => {
    const child = start();
    running.push(child);
    // A line said to a command that just ended is no failure of the test.
    child.stdin.on("error", () => undefined);
    const calls = new Map<number, (value: string | undefined) => void>();
    let next = 0;
    let gone = false;
    createInterface({ input: child.stdout }).on("line", (line) => {
      const [call = "", value = "-"] = line.split(" ");
      calls.get(Number(call))?.(value === "-" ? undefined : value);
      calls.delete(Number(call));
    });
    child.once("close", () => {
      gone = true;
      for (const answer of calls.values()) answer(undefined);
      calls.clear();
    });
    const say = (line: string): void => {
      if (!gone) child.stdin.write(`${line}\n`);
    };
    const answerTo = (call: number): Promise<string | undefined> =>
      gone ? Promise.resolve(undefined) : new Promise((done) => calls.set(call, done));
    const ask = (name: string, ...words: ReadonlyArray<string | number>) => {
      next += 1;
      const answer = answerTo(next);
      say([name, next, ...words].join(" "));
      return answer;
    };
    const port = Number(await answerTo(0));
    if (!Number.isInteger(port)) return undefined;
    const socketOf = (id: string): LoopbackSocket => ({
      read: async () => {
        const bytes = await ask("read", id);
        return bytes === undefined ? undefined : new Uint8Array(Buffer.from(bytes, "base64"));
      },
      write: async (bytes) =>
        (await ask("write", id, Buffer.from(bytes).toString("base64"))) === "true",
      end: () => say(`end ${id}`),
      close: () => say(`close ${id}`),
    });
    return {
      port,
      accept: async () => {
        const id = await ask("accept");
        return id === undefined ? undefined : socketOf(id);
      },
      stop: () => say("stop"),
    };
  };
}

function answers(command: string, args: ReadonlyArray<string>): boolean {
  try {
    execFileSync(command, args, { stdio: "ignore", timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

const swiftcFound = process.platform === "darwin" && answers("xcrun", ["--find", "swiftc"]);
const kotlincFound = answers("kotlinc", ["-version"]) && answers("java", ["-version"]);
// CI sets this where the Kotlin must run, so a machine without a compiler
// fails there rather than leaving the phone's source untested.
const kotlincRequired = process.env.OCTANT_REQUIRE_KOTLINC === "1";

const phones: ReadonlyArray<{
  readonly name: string;
  readonly runs: boolean;
  readonly build: () => void;
  readonly start: () => ChildProcessWithoutNullStreams;
}> = [
  {
    name: "iOS",
    runs: swiftcFound,
    build: () =>
      void execFileSync(
        "xcrun",
        [
          "swiftc",
          "-o",
          join(nativeBuild, "loopback"),
          join(PHONE_MODULE, "ios/LoopbackListener.swift"),
          join(PHONE_MODULE, "test/loopback/main.swift"),
        ],
        { stdio: "inherit", timeout: 240_000 },
      ),
    start: () => spawn(join(nativeBuild, "loopback"), [], { stdio: ["pipe", "pipe", "pipe"] }),
  },
  {
    name: "Android",
    runs: kotlincFound || kotlincRequired,
    build: () =>
      void execFileSync(
        "kotlinc",
        [
          join(PHONE_MODULE, "android/src/main/java/sh/octant/pinnedtls/LoopbackListener.kt"),
          join(PHONE_MODULE, "test/android/LoopbackMain.kt"),
          "-include-runtime",
          "-d",
          join(nativeBuild, "loopback.jar"),
        ],
        { stdio: "inherit", timeout: 240_000 },
      ),
    start: () =>
      spawn("java", ["-jar", join(nativeBuild, "loopback.jar")], {
        stdio: ["pipe", "pipe", "pipe"],
      }),
  },
];

const RELAYED = { "x-octant-server-proxy": "relayed" };

async function openPage(
  start: () => ChildProcessWithoutNullStreams,
  options: Partial<MobileSiteForwarderOptions>,
) {
  const onEnded = vi.fn();
  const forwarder = await openMobileSiteForwarder({
    grant: { grantId: `rsg_${"ab".repeat(32)}`, port: 5173 },
    listenerOrigin: "https://192.168.1.20:9443",
    listen: commandPort(start),
    sign: async () => ({ status: "signed", headers: {} }),
    sendToHost: async () => new Response("the page", { headers: RELAYED }),
    upgradeToHost: () => Promise.reject(new TypeError("No upgrade was expected.")),
    copy: {
      notOpened: "not opened",
      unreadable: "unreadable",
      otherSite: "other site",
      serviceWorker: "no worker",
      download: "no download",
      uploadTooLarge: "too large",
      busy: "busy",
      unreachable: "unreachable",
      serverSilent: "silent",
      ended: { "server-stopped": "stopped", "access-ended": "ended", "port-closed": "closed" },
    },
    onEnded,
    ...options,
  });
  if (forwarder === undefined) throw new Error("The phone's source opened no port.");
  const entered = await fetch(forwarder.entryUrl(), { redirect: "manual" });
  expect(entered.status).toBe(303);
  const cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return { forwarder, cookie, onEnded, port: Number(new URL(forwarder.pageOrigin).port) };
}

const whenClosed = (socket: Socket): Promise<void> =>
  new Promise((done) => {
    socket.on("error", () => undefined);
    socket.once("close", () => done());
    socket.resume();
  });

describe.each(phones)("the phone's own port, from its $name source", ({ runs, build, start }) => {
  beforeAll(() => {
    if (runs) build();
  }, 300_000);

  it.runIf(runs)(
    "carries a page's requests at once, each way and whole",
    async () => {
      const large = Buffer.alloc(3 * 1024 * 1024, "octant ");
      const uploaded: Array<Uint8Array | undefined> = [];
      const { forwarder, cookie } = await openPage(start, {
        sendToHost: async (request) => {
          if (request.method === "POST") uploaded.push(request.body);
          return new Response(request.pathQuery.endsWith("/large") ? large : "small", {
            headers: RELAYED,
          });
        },
      });
      const got = await Promise.all(
        ["/large", "/a", "/b", "/large", "/c", "/d"].map(async (path) => {
          const answer = await fetch(`${forwarder.pageOrigin}${path}`, { headers: { cookie } });
          return Buffer.from(await answer.arrayBuffer());
        }),
      );
      expect(got.map((body) => body.byteLength)).toEqual([
        large.byteLength,
        5,
        5,
        large.byteLength,
        5,
        5,
      ]);
      expect(got[0]?.equals(large)).toBe(true);
      const sent = await fetch(`${forwarder.pageOrigin}/send`, {
        method: "POST",
        headers: { cookie, origin: forwarder.pageOrigin },
        body: large,
      });
      expect(sent.status).toBe(200);
      expect(Buffer.from(uploaded[0] ?? []).equals(large)).toBe(true);
      forwarder.stop();
    },
    60_000,
  );

  it.runIf(runs)(
    "answers an app without the page's cookie nothing of the page",
    async () => {
      const sendToHost = vi.fn(async () => new Response("the page", { headers: RELAYED }));
      const { forwarder } = await openPage(start, { sendToHost });
      const answer = await fetch(`${forwarder.pageOrigin}/`);
      expect(answer.status).toBe(403);
      expect(await answer.text()).not.toContain("the page");
      expect(sendToHost).not.toHaveBeenCalled();
      forwarder.stop();
    },
    60_000,
  );

  it.runIf(runs)(
    "listens on the phone alone",
    async () => {
      const { forwarder, port } = await openPage(start, {});
      const outward = Object.values(networkInterfaces())
        .flatMap((each) => each ?? [])
        .find((each) => each.family === "IPv4" && !each.internal);
      if (outward !== undefined) {
        const reached = await new Promise<boolean>((done) => {
          const socket = connect({ host: outward.address, port, timeout: 2_000 });
          const settle = (value: boolean) => {
            socket.destroy();
            done(value);
          };
          socket.once("connect", () => settle(true));
          socket.once("error", () => settle(false));
          socket.once("timeout", () => settle(false));
        });
        expect(reached).toBe(false);
      }
      forwarder.stop();
    },
    60_000,
  );

  it.runIf(runs)(
    "closes the port and every connection when the page closes",
    async () => {
      const { forwarder, port, onEnded } = await openPage(start, {});
      const idle = connect({ host: "127.0.0.1", port });
      await new Promise<void>((done) => idle.once("connect", () => done()));
      const closed = whenClosed(idle);
      forwarder.stop();
      await closed;
      await vi.waitFor(() => expect(fetch(`${forwarder.pageOrigin}/`)).rejects.toThrow());
      expect(onEnded).not.toHaveBeenCalled();
    },
    60_000,
  );

  it.runIf(runs)(
    "says so when the port goes away under the page",
    async () => {
      const { onEnded } = await openPage(start, {});
      running[running.length - 1]?.kill("SIGKILL");
      await vi.waitFor(() => expect(onEnded).toHaveBeenCalledWith("port-closed"));
    },
    60_000,
  );
});
