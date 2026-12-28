import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  writeBridgeSecretFile,
  writeHostInfoFile,
  type BridgeSecretFileInput,
} from "./bridgeSecretFile";
import { openLocalControlSession } from "./localControl";

const secret = `${"S".repeat(42)}A`;
const filesystemTestPlatform: NodeJS.Platform = process.platform === "darwin" ? "darwin" : "linux";

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.fn(impl) as unknown as typeof fetch;
}

async function withRunningHost<T>(fn: (host: BridgeSecretFileInput) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "octant-local-control-"));
  try {
    const host: BridgeSecretFileInput = {
      env: { OCTANT_DATA_DIR: directory },
      platform: filesystemTestPlatform,
      home: directory,
    };
    await writeBridgeSecretFile(host, secret);
    await writeHostInfoFile(host, {
      url: "http://127.0.0.1:13773",
      instanceId: "11111111-1111-4111-8111-111111111111",
    });
    return await fn(host);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("openLocalControlSession", () => {
  it("encodes only thread actions on command endpoints", async () => {
    await withRunningHost(async (host) => {
      const sent: unknown[] = [];
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch(async (input, init) => {
          if (new URL(String(input)).pathname === "/api/desktop/window-authorities")
            return new Response(null, { status: 204 });
          sent.push(JSON.parse(String(init?.body)));
          return Response.json({});
        }),
      });
      if (session.kind !== "opened") throw new Error("expected an opened session");
      const body = { kind: THREAD_COMMAND.folder.startTurn, prompt: THREAD_COMMAND.text.create };
      await session.send({ path: "/api/work/turns", method: "POST", body });
      await session.send({ path: "/api/other", method: "POST", body });
      expect(sent).toEqual([{ ...body, kind: WIRE_THREAD_COMMAND.folder.startTurn }, body]);
    });
  });

  it("refuses the command when this host is not running Octant", async () => {
    const directory = await mkdtemp(join(await realpath(tmpdir()), "octant-local-control-"));
    try {
      const session = await openLocalControlSession({
        host: {
          env: { OCTANT_DATA_DIR: directory },
          platform: filesystemTestPlatform,
          home: directory,
        },
        fetch: mockFetch(() => Promise.reject(new Error("connection refused"))),
      });
      expect(session).toMatchObject({ kind: "refuses", missingEndpoint: true });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("distinguishes denied registration from a missing local endpoint", async () => {
    await withRunningHost(async (host) => {
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch(async () => new Response(null, { status: 403 })),
      });
      expect(session.kind).toBe("refuses");
      expect(session).not.toHaveProperty("missingEndpoint");
    });
  });

  it("refuses the command when the running server never grants it authority", async () => {
    await withRunningHost(async (host) => {
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch(() => Promise.reject(new Error("connection reset"))),
      });
      expect(session).toEqual({
        kind: "refuses",
        reason: "Octant refused this command's local authority.",
      });
    });
  });

  it("says Needs a newer Octant when the host has no route for the command", async () => {
    await withRunningHost(async (host) => {
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch((input) => {
          const path = new URL(String(input)).pathname;
          if (path === "/api/desktop/window-authorities")
            return Promise.resolve(new Response(null, { status: 204 }));
          if (path === "/health")
            return Promise.resolve(Response.json({ product: "Octant", version: "0.9.0" }));
          if (path === "/api/projects/missing")
            return Promise.resolve(Response.json({ message: "No such Project." }, { status: 404 }));
          return Promise.resolve(new Response("Not Found", { status: 404 }));
        }),
      });
      if (session.kind !== "opened") throw new Error("expected an opened session");

      const lacking = await session.send({ path: "/api/new-feature?x=1", method: "POST" });
      const missing = await session.send({ path: "/api/projects/missing", method: "GET" });

      expect(lacking).toEqual({
        status: 404,
        body: {
          message:
            "Needs a newer Octant: the running host (0.9.0) does not offer POST /api/new-feature. Update Octant, then try again.",
        },
      });
      // A route the host has keeps its own refusal for a missing resource.
      expect(missing).toEqual({ status: 404, body: { message: "No such Project." } });
    });
  });

  it("says Needs a newer Octant when the host does not accept command-line sessions", async () => {
    await withRunningHost(async (host) => {
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch((input) =>
          new URL(String(input)).pathname === "/health"
            ? Promise.reject(new Error("connection reset"))
            : Promise.resolve(new Response("Not Found", { status: 404 })),
        ),
      });

      expect(session).toEqual({
        kind: "refuses",
        reason:
          "Needs a newer Octant: the running host does not offer command-line sessions. Update Octant, then try again.",
      });
    });
  });

  it("reports a server that stops answering mid-command instead of failing the process", async () => {
    await withRunningHost(async (host) => {
      let registered = false;
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch((input) => {
          if (!registered && String(input).endsWith("/api/desktop/window-authorities")) {
            registered = true;
            return Promise.resolve(new Response(null, { status: 204 }));
          }
          return Promise.reject(new Error("connection reset"));
        }),
      });
      if (session.kind !== "opened") throw new Error("Expected an opened session.");

      const response = await session.send({ path: "/api/chat/projects", method: "GET" });

      expect(response.status).toBe(0);
      expect(response.body).toEqual({
        message: "Octant stopped answering on this host before the command finished.",
      });
      await expect(session.close()).resolves.toBeUndefined();
    });
  });

  it("streams a held-open response line by line, even when a line arrives in pieces", async () => {
    await withRunningHost(async (host) => {
      const encoder = new TextEncoder();
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch(async (input, init) => {
          if (String(input).endsWith("/window-authorities"))
            return new Response(null, { status: 204 });
          expect(new Headers(init?.headers).get("x-octant-window-capability")).not.toBeNull();
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('{"sequence":1}\n{"seq'));
              controller.enqueue(encoder.encode('uence":2}\n\n{"sequence":3}'));
              controller.close();
            },
          });
          return new Response(body, { status: 200 });
        }),
      });
      if (session.kind !== "opened" || session.stream === undefined) throw new Error("not opened");
      const opened = await session.stream(
        "/api/chat/threads/t/events",
        new AbortController().signal,
      );
      if (opened.kind !== "open") throw new Error("refused");
      const lines: string[] = [];
      for await (const line of opened.lines) lines.push(line);
      expect(lines).toEqual(['{"sequence":1}', '{"sequence":2}', '{"sequence":3}']);
    });
  });

  it("reports a stream the host refuses by its status", async () => {
    await withRunningHost(async (host) => {
      const session = await openLocalControlSession({
        host,
        fetch: mockFetch(async (input) =>
          String(input).endsWith("/window-authorities")
            ? new Response(null, { status: 204 })
            : new Response("{}", { status: 409 }),
        ),
      });
      if (session.kind !== "opened" || session.stream === undefined) throw new Error("not opened");
      await expect(
        session.stream("/api/work/turns/stream/t", new AbortController().signal),
      ).resolves.toEqual({ kind: "refused", status: 409 });
    });
  });
});
