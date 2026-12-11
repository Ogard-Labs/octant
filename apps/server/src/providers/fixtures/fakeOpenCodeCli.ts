#!/usr/bin/env bun

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const modePath = join(process.cwd(), ".fake-opencode-mode");
const pidPath = join(process.cwd(), ".fake-opencode-pids");

function mode(): string {
  if (process.env.OCTANT_FAKE_OPENCODE_MODE) {
    return process.env.OCTANT_FAKE_OPENCODE_MODE;
  }
  try {
    return readFileSync(modePath, "utf8").trim();
  } catch {
    return "ready";
  }
}

function recordPid(pid: number): void {
  appendFileSync(pidPath, `${pid}\n`);
}

function spawnDescendant(stubborn: boolean): void {
  const child = Bun.spawn(
    stubborn
      ? ["sh", "-c", "trap '' TERM; while :; do sleep 1; done"]
      : ["sh", "-c", "while :; do sleep 1; done"],
    { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
  );
  recordPid(child.pid);
}

if (process.argv.slice(2).join(" ") === "--version") {
  const selectedMode = mode();
  if (selectedMode.startsWith("probe-")) recordPid(process.pid);
  if (selectedMode === "probe-success-descendant") spawnDescendant(false);
  if (selectedMode === "probe-failure-descendant") {
    spawnDescendant(false);
    console.error("probe failed");
    process.exit(17);
  }
  // The default is a current release; the named modes print one a test needs:
  // the release attested for isolation, one older than the person's own
  // configuration is read on, one older than the oldest supported release,
  // and the bare number OpenCode 1 printed.
  console.log(
    selectedMode === "probe-misleading-version"
      ? "OpenCode build 2.4.1"
      : selectedMode === "isolation-supported"
        ? "opencode v2.0.22"
        : selectedMode === "probe-v2-2" || selectedMode === "v2-2-ready"
          ? "opencode v2.2.0"
          : selectedMode === "probe-too-old" || selectedMode === "too-old-ready"
            ? "opencode v2.0.1"
            : selectedMode === "probe-v1" || selectedMode === "v1-ready"
              ? "1.18.21"
              : "opencode v2.4.1",
  );
  process.exit(0);
}

const selectedMode = mode();
const requestedPort = Number(process.argv.at(-1));
if (
  process.argv.slice(2, -1).join(" ") !== "serve --hostname 127.0.0.1 --port" ||
  !Number.isInteger(requestedPort) ||
  requestedPort < 1 ||
  process.env.OPENCODE_SERVER_USERNAME !== "opencode" ||
  !process.env.OPENCODE_SERVER_PASSWORD
) {
  console.error("invalid invocation");
  process.exit(64);
}

recordPid(process.pid);

if (selectedMode === "early-exit") {
  console.error(
    `private=${process.env.PRIVATE_SECRET} password=${process.env.OPENCODE_SERVER_PASSWORD}`,
  );
  process.exit(23);
}

if (selectedMode === "non-loopback") {
  console.log("opencode server listening on http://0.0.0.0:43210");
  setInterval(() => undefined, 1_000);
} else if (selectedMode === "misleading-line") {
  console.log("INFO opencode server listening on http://127.0.0.1:43210 extra");
  setInterval(() => undefined, 1_000);
} else if (selectedMode === "no-ready" || selectedMode === "stubborn") {
  spawnDescendant(selectedMode === "stubborn");
  if (selectedMode === "stubborn") process.on("SIGTERM", () => undefined);
  setInterval(() => undefined, 1_000);
} else {
  if (selectedMode === "ready-stubborn") spawnDescendant(true);
  const username = process.env.OPENCODE_SERVER_USERNAME;
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const expectedAuthorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const seededMessages: ReadonlyArray<Readonly<Record<string, unknown>>> = [
    {
      id: "msg_1",
      role: "user",
      parts: [
        { type: "text", text: "Review the retry loop." },
        { type: "text", text: "hidden context", synthetic: true },
      ],
    },
    {
      id: "msg_2",
      type: "assistant",
      parts: [
        { type: "reasoning", text: "checking backoff math" },
        { type: "tool", tool: "read" },
        { type: "text", text: "The jitter bound can underflow." },
      ],
    },
    {
      id: "msg_3",
      info: { role: "user" },
      parts: [{ type: "text", text: "Patch it and add a test." }],
    },
    {
      id: "msg_4",
      role: "assistant",
      parts: [{ type: "text", text: "Patched and verified." }],
    },
  ];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    // OpenCode rejects port 0, so the launch passes the port it reserved.
    port: requestedPort,
    fetch(request) {
      if (request.headers.get("authorization") !== expectedAuthorization) {
        return new Response("unauthorized", { status: 401 });
      }
      if (selectedMode !== "session-server") {
        return new Response("ok");
      }
      const url = new URL(request.url);
      const segments = url.pathname.split("/").filter(Boolean);
      const isSessionApi = segments[0] === "api" && segments[1] === "session";
      if (request.method === "GET" && isSessionApi && segments.length === 2) {
        const directory = url.searchParams.get("directory") ?? process.cwd();
        return Response.json({
          data: [
            {
              id: "ses_seeded",
              directory,
              title: "Seeded CLI session",
              time: { updated: 1_700_000_000_000 },
            },
          ],
        });
      }
      if (
        request.method === "GET" &&
        isSessionApi &&
        segments.length === 3 &&
        segments[2] === "ses_seeded"
      ) {
        const headerDir = request.headers.get("x-opencode-directory");
        const directory = headerDir === null ? process.cwd() : decodeURIComponent(headerDir);
        return Response.json({ id: "ses_seeded", directory });
      }
      if (
        request.method === "GET" &&
        isSessionApi &&
        segments.length === 4 &&
        segments[2] === "ses_seeded" &&
        segments[3] === "message"
      ) {
        const cursor = url.searchParams.get("cursor");
        const newestFirst = [...seededMessages].reverse();
        if (cursor === null) {
          return Response.json({
            data: newestFirst.slice(0, 2),
            cursor: { next: "page-2" },
          });
        }
        if (cursor === "page-2") {
          return Response.json({
            data: newestFirst.slice(2),
          });
        }
        return Response.json({ data: [] });
      }
      return new Response("ok");
    },
  });
  console.log(`server listening on http://127.0.0.1:${server.port}`);
}
