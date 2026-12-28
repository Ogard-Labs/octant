import {
  THREAD_COMMAND_PATH,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { arch, cpus, loadavg, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createCheckoutProject,
  isRecord,
  registerWindowAuthority,
} from "./packaged-smoke-code-project";

// Where the time goes between sending a Code message and its first words
// reaching a client, without the model. The built host runs with a HOME and
// data folder of its own and the real Claude driver; the `claude` program is a
// compiled stand-in that speaks the SDK's stream-json protocol and answers at
// once, so no account is read, nothing leaves the machine and no provider turn
// is billed. The stand-in writes the wall time of its own start, of the
// initialize handshake and of the message to a log, and each sample reports,
// in milliseconds since the start command was sent:
//
//   admission         the start command answered
//   process start     the stand-in's first line ran (spawn plus its own runtime start)
//   initialize        the stand-in answered the SDK's initialize request
//   message           the user message reached the stand-in
//   text journaled    the host recorded the first reply text (the frame's occurredAt)
//   text at client    a client that reads operation events the way the renderer
//                     does (read again at once after frames, after 150 ms when a
//                     read was empty) held the first reply text
//
// Each sample is the first turn of a new thread, after warm-up turns that are
// not reported. The host's own children (git, probes) are not counted apart.
const count = Number(process.argv[2] ?? "15");
const dist = resolve(process.argv[3] ?? "apps/server/dist");
const node = execFileSync(process.argv[4] ?? "node", ["-p", "process.execPath"], {
  encoding: "utf8",
  timeout: 120_000,
}).trim();
const WARM_UP_TURNS = 2;
// What the renderer waits before it reads operation events again after an
// empty read (`useCheckoutThreadController.tsx`).
const RENDERER_EMPTY_READ_WAIT_MS = 150;
if (!Number.isInteger(count) || count < 1 || count > 100) {
  throw new Error("Usage: bun scripts/benchmark-turn-latency.ts [count 1-100] [dist] [node]");
}

// Stopped by a signal or after this long, the run still stops its host and
// stand-ins and removes its folder.
const MAX_RUN_MS = 20 * 60_000;
const controller = new AbortController();
const stop = () => controller.abort();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const lifetime = setTimeout(stop, MAX_RUN_MS);
const STEP_TIMEOUT_MS = 120_000;
const root = await realpath(await mkdtemp(join(tmpdir(), "octant-turn-latency.")));
const timings = join(root, "timings.log");
const claude = join(root, "bin", "claude");
const home = join(root, "home");
const repository = join(root, "repository");
const secret = randomBytes(32).toString("base64url");
const modelId = "claude-sonnet-5-5";

type Phase =
  | "admission"
  | "process start"
  | "initialize"
  | "message"
  | "text journaled"
  | "text at client";
type Sample = Readonly<Record<Phase, number>>;

try {
  await mkdir(join(root, "bin"));
  await mkdir(home);
  await mkdir(repository);
  await writeFile(timings, "");
  await writeFile(join(root, "stand-in.js"), standIn(timings));
  // Compiled, as the real program is: the host's confined probe may run the
  // program itself but not an interpreter found elsewhere on the machine.
  execFileSync(
    process.execPath,
    ["build", "--compile", join(root, "stand-in.js"), "--outfile", claude],
    { timeout: STEP_TIMEOUT_MS },
  );
  // macOS scans a new program at its first launch, for longer than the host's probe waits.
  execFileSync(claude, ["--version"], { timeout: STEP_TIMEOUT_MS });
  const git = (...args: string[]) =>
    execFileSync("/usr/bin/git", args, {
      cwd: repository,
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      timeout: STEP_TIMEOUT_MS,
    });
  git("init", "--quiet", "--initial-branch=main");
  await writeFile(join(repository, "README.md"), "Turn latency fixture\n");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "Start",
  );

  const port = await freePort();
  const host = spawn(node, [join(dist, "main.mjs")], {
    env: {
      HOME: home,
      TMPDIR: root,
      PATH: `${join(root, "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
      OCTANT_DATA_DIR: join(root, "data"),
      OCTANT_SERVER_PORT: String(port),
      OCTANT_DESKTOP_BRIDGE_SECRET: secret,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  host.stderr.on("data", (chunk: Buffer) => {
    errors = (errors + chunk.toString("utf8")).slice(-4_000);
  });
  const exited = new Promise<void>((done) => host.once("close", () => done()));
  try {
    const serverUrl = `http://127.0.0.1:${port}`;
    await until("the host to become ready", async () => {
      if (host.exitCode !== null) throw new Error(`The host exited.\n${errors}`);
      const body: unknown = await fetch(`${serverUrl}/health`, { signal: controller.signal })
        .then((response) => response.json())
        .catch(() => undefined);
      return isRecord(body) && body.storage === "ready";
    });
    console.log(
      JSON.stringify({
        machine: {
          model: execFileSync("/usr/sbin/sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim(),
          uname: release(),
          cpu: cpus()[0]?.model,
          logicalCpus: cpus().length,
          arch: arch(),
        },
        node: execFileSync(node, ["--version"], {
          encoding: "utf8",
          timeout: STEP_TIMEOUT_MS,
        }).trim(),
        count,
        warmUpTurns: WARM_UP_TURNS,
        loadAverage: loadavg(),
      }),
    );

    const window = await registerWindowAuthority(serverUrl, secret);
    const providerInstanceId = randomUUID();
    await window.send(
      "/api/providers/commands",
      {
        kind: "create-claude-provider",
        instanceId: providerInstanceId,
        expectedVersion: 0,
        displayName: "Stand-in",
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: claude,
          authentication: "subscription",
        },
      },
      "create the provider",
    );
    await until("the account check", async () => {
      const probed = await window.send(
        "/api/providers/commands",
        { kind: "probe-provider", instanceId: providerInstanceId },
        "check the account",
        controller.signal,
      );
      return isRecord(probed) && isRecord(probed.result) && probed.result.readiness === "ready";
    });
    const project = await createCheckoutProject({
      serverUrl,
      desktopBridgeSecret: secret,
      window,
      repository,
      name: "Latency",
    });

    const createThread = async (index: number) => {
      const threadId = randomUUID();
      const now = new Date().toISOString();
      await window.send(
        THREAD_COMMAND_PATH.checkout,
        {
          kind: THREAD_COMMAND.checkout.create,
          thread: {
            id: threadId,
            projectId: project.projectId,
            bindingRevisionId: project.bindingRevisionId,
            repositoryId: project.repositoryId,
            checkoutId: project.checkoutId,
            title: `Latency ${String(index + 1)}`,
            lifecycle: "active",
            providerInstanceId,
            modelId,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
            deliveryTarget: {
              branchIntent: "main",
              remoteName: "origin",
              proposedBaseRepository: "local/fixture",
              proposedBaseBranch: "main",
              outcomeKind: "local-implementation",
              confirmedAt: now,
            },
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        },
        "create a checkout thread",
      );
      return { threadId, sessionId: randomUUID() };
    };

    const turn = async (thread: {
      readonly threadId: string;
      readonly sessionId: string;
    }): Promise<Sample> => {
      const stored = await fetch(`${serverUrl}/api/code/evidence`, {
        method: "PUT",
        headers: {
          ...window.headers,
          "content-type": "text/plain; charset=utf-8",
          [THREAD_HEADERS.checkout.threadId]: thread.threadId,
        },
        body: "Say hello.",
        signal: controller.signal,
      });
      if (!stored.ok) throw new Error(`The prompt was not stored (${await stored.text()}).`);
      const prompt: unknown = await stored.json();
      const logged = (await readFile(timings, "utf8")).length;
      const operationId = randomUUID();
      const sentAt = Date.now();
      const started = await window.send(
        THREAD_COMMAND_PATH.checkout,
        {
          kind: "start-provider-turn",
          operationId,
          threadId: thread.threadId,
          checkoutId: project.checkoutId,
          sessionId: thread.sessionId,
          prompt,
        },
        "start a turn",
      );
      const answeredAt = Date.now();
      if (!isRecord(started) || started.kind !== "provider-turn-state") {
        throw new Error(`The turn did not start: ${JSON.stringify(started)}`);
      }
      const text = await firstReplyText(serverUrl, window.headers, thread.threadId, operationId);
      await until(`the end of a turn of ${thread.threadId}`, async () => {
        const read = await fetch(
          `${serverUrl}/api/code/threads/${thread.threadId}/conversation?afterCursor=0&limit=50`,
          { headers: window.headers, signal: controller.signal },
        );
        const page: unknown = await read.json();
        const turns = isRecord(page) && Array.isArray(page.turns) ? page.turns : [];
        const last: unknown = turns.at(-1);
        if (!isRecord(last) || last.operationId !== operationId) return false;
        if (last.status === "failed") throw new Error(`The turn failed: ${JSON.stringify(last)}`);
        return last.status === "completed";
      });
      const events = (await readFile(timings, "utf8"))
        .slice(logged)
        .trim()
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as { readonly event: string; readonly at: number });
      const at = (event: string) => {
        const found = events.find((entry) => entry.event === event);
        if (found === undefined) throw new Error(`The stand-in logged no ${event}.`);
        return found.at - sentAt;
      };
      return {
        admission: answeredAt - sentAt,
        "process start": at("start"),
        initialize: at("initialize"),
        message: at("message"),
        "text journaled": text.journaledAt - sentAt,
        "text at client": text.receivedAt - sentAt,
      };
    };

    for (let index = 0; index < WARM_UP_TURNS; index += 1) {
      await turn(await createThread(index));
    }
    const samples: Sample[] = [];
    for (let index = 0; index < count; index += 1) {
      const thread = await createThread(WARM_UP_TURNS + index);
      const loadAverage = loadavg()[0];
      const sample = await turn(thread);
      samples.push(sample);
      console.log(JSON.stringify({ index: index + 1, loadAverage, ...sample }));
    }
    console.log(JSON.stringify({ summary: summarize(samples), loadAverage: loadavg() }));
  } finally {
    const forceStop = setTimeout(() => host.kill("SIGKILL"), 10_000);
    host.kill("SIGTERM");
    await exited;
    clearTimeout(forceStop);
  }
  console.log(JSON.stringify({ standInsLeft: standIns().length }));
} finally {
  let left: ReadonlyArray<{ readonly pid: number }> = [];
  try {
    left = standIns();
  } catch {
    // A listing that cannot finish still leaves the folder to remove below.
  }
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It exited between the listing and the kill.
    }
  }
  await rm(root, { recursive: true, force: true });
  clearTimeout(lifetime);
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}

/**
 * Reads the operation's events as the Code renderer does: one read returns
 * the frames that exist; after frames it reads again at once, after an empty
 * read it waits first. Resolves with the first reply text frame.
 */
async function firstReplyText(
  serverUrl: string,
  headers: Readonly<Record<string, string>>,
  threadId: string,
  operationId: string,
): Promise<{ readonly journaledAt: number; readonly receivedAt: number }> {
  const deadline = performance.now() + 60_000;
  let cursor = 0;
  const seen: string[] = [];
  let last = "";
  for (;;) {
    controller.signal.throwIfAborted();
    if (performance.now() > deadline) {
      throw new Error(
        `No reply text reached the client. Events seen: ${seen.join(", ") || "none"}. Last read: ${last.slice(0, 600)}`,
      );
    }
    const response = await fetch(
      `${serverUrl}/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=${String(cursor)}`,
      { headers, signal: controller.signal },
    );
    if (!response.ok) throw new Error(`The events read failed (${String(response.status)}).`);
    const body = await response.text();
    const receivedAt = Date.now();
    last = body;
    let received = 0;
    for (const line of body.split("\n")) {
      if (line.trim().length === 0) continue;
      const frame: unknown = JSON.parse(line);
      if (!isRecord(frame) || typeof frame.cursor !== "number") continue;
      received += 1;
      cursor = frame.cursor;
      const event = frame.event;
      if (isRecord(event) && typeof event.kind === "string") seen.push(event.kind);
      if (
        isRecord(event) &&
        event.kind === "provider-content" &&
        event.channel === "message" &&
        typeof frame.occurredAt === "string"
      ) {
        return { journaledAt: Date.parse(frame.occurredAt), receivedAt };
      }
    }
    if (received === 0) await delay(RENDERER_EMPTY_READ_WAIT_MS, undefined, controller);
  }
}

function summarize(samples: ReadonlyArray<Sample>) {
  const phases = Object.keys(samples[0] ?? {}) as Phase[];
  return Object.fromEntries(
    phases.map((phase) => {
      const values = samples.map((sample) => sample[phase]).sort((a, b) => a - b);
      return [
        phase,
        {
          samples: values.length,
          p50: values[Math.ceil(0.5 * values.length) - 1],
          p95: values[Math.ceil(0.95 * values.length) - 1],
        },
      ];
    }),
  );
}

/** Every live stand-in, found by this run's own program path. */
function standIns(): ReadonlyArray<{ readonly pid: number }> {
  return execFileSync("/bin/ps", ["-axo", "pid=,command="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
    timeout: STEP_TIMEOUT_MS,
  })
    .split("\n")
    .filter((line) => line.includes(`${claude} `) || line.endsWith(claude))
    .map((line) => ({ pid: Number(line.trim().split(/\s+/)[0]) }));
}

async function until(what: string, ready: () => Promise<boolean>): Promise<void> {
  const deadline = performance.now() + 60_000;
  while (!(await ready())) {
    controller.signal.throwIfAborted();
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await delay(20);
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  await new Promise<void>((done) => server.close(() => done()));
  if (address === null || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

/**
 * A `claude` that answers the host's probes and one reply per message, and
 * logs the wall time of its start, its initialize answer and the message. The
 * host's probes are confined and may write nothing, so only a session logs.
 */
function standIn(timingLog: string): string {
  return `const startedAt = Date.now();
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("2.1.300 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const log = (event, at) => { try { require("node:fs").appendFileSync(${JSON.stringify(timingLog)}, JSON.stringify({ event, at }) + "\\n"); } catch {} };
log("start", startedAt);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1) : args[at + 1]; };
const session = value("--resume") ?? value("--session-id") ?? require("node:crypto").randomUUID();
const uuid = () => require("node:crypto").randomUUID();
const send = (message) => process.stdout.write(JSON.stringify({ session_id: session, uuid: uuid(), ...message }) + "\\n");
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
let initialized = false;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_request") {
    const response = message.request.subtype === "initialize"
      ? { commands: [], agents: [], output_style: "default", available_output_styles: ["default"], account: {},
          models: [{ value: ${JSON.stringify(modelId)}, displayName: "Stand-in", description: "Stand-in" }] }
      : message.request.subtype === "mcp_set_servers"
      ? { added: Object.keys(message.request.servers), removed: [], errors: {} }
      : {};
    process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } }) + "\\n");
    if (message.request.subtype === "initialize") log("initialize", Date.now());
    return;
  }
  if (message.type !== "user") return;
  log("message", Date.now());
  send({ type: "system", subtype: "session_state_changed", state: "running" });
  if (!initialized) {
    initialized = true;
    send({ type: "system", subtype: "init", cwd: process.cwd(), model: value("--model"), permissionMode: value("--permission-mode") ?? "default",
      tools: [], mcp_servers: [], slash_commands: [], output_style: "default", claude_code_version: "2.1.300", apiKeySource: "none", agents: [], skills: [], plugins: [] });
  }
  // The host looks a session up in Claude's own store before it resumes it.
  const fs = require("node:fs"), path = require("node:path");
  const store = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.HOME, ".claude"), "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
  fs.mkdirSync(store, { recursive: true });
  fs.appendFileSync(path.join(store, session + ".jsonl"), JSON.stringify({ type: "user", uuid: uuid(), parentUuid: null, isSidechain: false, sessionId: session, cwd: process.cwd(),
    version: "2.1.300", timestamp: new Date().toISOString(), message: { role: "user", content: "Say hello." } }) + "\\n");
  // The host journals reply text from the stream, as Claude Code sends it with partial messages on.
  const messageId = "msg_" + uuid();
  const stream = (event) => send({ type: "stream_event", parent_tool_use_id: null, event });
  stream({ type: "message_start", message: { id: messageId, type: "message", role: "assistant", model: value("--model"), content: [], stop_reason: null, stop_sequence: null, usage } });
  stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello." } });
  stream({ type: "content_block_stop", index: 0 });
  stream({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage });
  stream({ type: "message_stop" });
  send({ type: "assistant", parent_tool_use_id: null, message: { id: messageId, type: "message", role: "assistant", model: value("--model"),
    content: [{ type: "text", text: "Hello." }], stop_reason: "end_turn", stop_sequence: null, usage } });
  send({ type: "result", subtype: "success", is_error: false, result: "Hello.", duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
    stop_reason: "end_turn", usage, modelUsage: {}, permission_denials: [] });
  send({ type: "system", subtype: "session_state_changed", state: "idle" });
});
`;
}
