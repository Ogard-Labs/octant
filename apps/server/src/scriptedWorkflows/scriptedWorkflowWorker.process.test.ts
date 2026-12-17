import type { ScriptedWorkflowHostMessage } from "@octant/contracts/scripted-workflows";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer, type Server } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { describeScriptedWorkflow } from "./scriptedWorkflowActivations";
import {
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
} from "./scriptedWorkflowWorker.test-support";
import {
  openScriptedWorkflowWorkerPort,
  type ScriptedWorkflowWorkerChannel,
  type ScriptedWorkflowWorkerLauncher,
} from "./scriptedWorkflowWorkerLauncher";

/**
 * The workflow worker under the real launch policy: the real process port,
 * the real launcher, and real Seatbelt on macOS or Bubblewrap on Linux. On
 * Linux, `OCTANT_REQUIRE_LINUX_ISOLATION=1` makes a missing `bwrap` fail, and
 * `OCTANT_REQUIRE_WORKFLOW_WORKER=1` makes a missing Electron fail.
 */
const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const linuxHasBwrap =
  process.platform === "linux" &&
  (process.env["OCTANT_REQUIRE_LINUX_ISOLATION"] === "1" ||
    spawnSync("/usr/bin/bwrap", ["--version"]).status === 0);
const confined = electron !== undefined && (process.platform === "darwin" || linuxHasBwrap);
const withWorker = confined ? describe : describe.skip;

/** One attempt per name: "allowed" or the error code the profile answered with. */
interface ReadProbe {
  readonly [name: string]: string;
}

/** Runs a script's `run` against the channel directly and collects its log lines. */
async function runProbe(
  launcher: ScriptedWorkflowWorkerLauncher,
  source: string,
  until: (lines: ReadonlyArray<string>) => boolean,
  load: Pick<Extract<ScriptedWorkflowHostMessage, { type: "load" }>, "input" | "origin"> = {
    input: null,
    origin: { kind: "person" },
  },
): Promise<{
  readonly lines: ReadonlyArray<string>;
  readonly channel: ScriptedWorkflowWorkerChannel;
}> {
  const launched = await launcher.launch(randomUUID());
  if (launched.status !== "started") throw new Error(`The worker was refused: ${launched.reason}`);
  const channel = launched.worker;
  const lines: string[] = [];
  const failures: string[] = [];
  channel.listen((event) => {
    if (event.kind === "broken") failures.push(event.reason);
    if (event.kind !== "message") return;
    const message = event.message;
    if (message.type === "ready") {
      channel.send({
        type: "load",
        mode: "execute",
        source,
        ...load,
      });
    } else if (message.type === "described") {
      channel.send({ type: "begin" });
    } else if (message.type === "log") {
      lines.push(message.line);
    } else if (message.type === "script-error") {
      failures.push(message.message);
    }
  });
  try {
    await vi.waitFor(
      () => {
        if (failures.length > 0) throw new Error(`The probe failed: ${failures.join("; ")}`);
        expect(until(lines)).toBe(true);
      },
      { timeout: 20_000, interval: 25 },
    );
  } catch (error) {
    await channel.stop();
    throw error;
  }
  return { lines, channel };
}

function lineOf<T>(lines: ReadonlyArray<string>, name: string): T {
  const prefix = `${name}:`;
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) throw new Error(`no ${name} line in ${JSON.stringify(lines)}`);
  return JSON.parse(line.slice(prefix.length)) as T;
}

const PREAMBLE = `
const proc = console.log.constructor("return process")();
const hostTimers = console.log.constructor("return setTimeout")();
const fs = proc.getBuiltinModule("node:fs");
const attempt = (action) => {
  try {
    action();
    return "allowed";
  } catch (error) {
    return String(error && error.code ? error.code : error);
  }
};
`;

withWorker("the workflow worker under real OS confinement", () => {
  let directory = "";
  let workerEntryPoint = "";
  let homeFolder = "";
  let server: Server | undefined;
  let connections = 0;
  const channels: ScriptedWorkflowWorkerChannel[] = [];
  const harnesses: ScriptedTestHarness[] = [];
  const sharedFiles: string[] = [];

  beforeAll(async () => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-workflow-process-")));
    workerEntryPoint = buildTestWorker(directory);
    // A file in the person's real home, which no spelling of its path may reach.
    homeFolder = mkdtempSync(join(realpathSync(homedir()), ".octant-workflow-escape-"));
    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async () => {
    for (const channel of channels.splice(0)) await channel.stop();
    for (const harness of harnesses.splice(0)) {
      await harness.host.workers?.stopAll();
      harness.close();
    }
  });

  afterAll(async () => {
    // The home folder goes first: it sits in the person's real home.
    if (homeFolder !== "") rmSync(homeFolder, { recursive: true, force: true });
    for (const file of sharedFiles) rmSync(file, { force: true });
    await new Promise<void>((resolve) =>
      server === undefined ? resolve() : server.close(() => resolve()),
    );
    rmSync(directory, { recursive: true, force: true });
  });

  function workers(
    options: {
      readonly protectedRoots?: ReadonlyArray<string>;
      readonly scriptSeconds?: () => number;
      readonly temporaryRoot?: string;
    } = {},
  ) {
    if (electron === undefined) throw new Error("expected the Electron binary");
    return makeTestWorkers({ electron, workerEntryPoint, ...options });
  }

  function harness(scriptSeconds?: () => number): ScriptedTestHarness {
    const made = new ScriptedTestHarness({
      workers: workers(scriptSeconds === undefined ? {} : { scriptSeconds }).workers,
    });
    harnesses.push(made);
    return made;
  }

  /** A file that exists, so a refusal is the profile's and not a path to nowhere. */
  function seed(path: string, content: string): string {
    writeFileSync(path, content);
    expect(readFileSync(path, "utf8")).toBe(content);
    return path;
  }

  it("a workflow script cannot read the Project, home, Octant's data, a secret file, other files in /tmp or /var/tmp, or /etc/hosts", async () => {
    const project = join(directory, "project");
    const data = join(directory, "octant-data");
    const secrets = join(directory, "secrets");
    for (const folder of [project, data, secrets]) {
      makeFolder(folder);
    }
    const targets = {
      project: seed(join(project, "file.txt"), "project file"),
      octantData: seed(join(data, "octant.sqlite3"), "octant data"),
      secret: seed(join(secrets, "secret.txt"), "secret"),
      home: seed(join(homeFolder, "canary.txt"), "home canary"),
      tmp: seed(`/tmp/octant-workflow-canary-${process.pid}.txt`, "tmp canary"),
      varTmp: seed(`/var/tmp/octant-workflow-canary-${process.pid}.txt`, "var tmp canary"),
    };
    // The host's own hosts file has content, so an empty read is the mask's.
    expect(readFileSync("/etc/hosts").length).toBeGreaterThan(0);
    sharedFiles.push(targets.tmp, targets.varTmp);
    const source = `${PREAMBLE}
workflow({
  run() {
    const targets = ${JSON.stringify(targets)};
    const outcome = {};
    for (const [name, path] of Object.entries(targets)) {
      outcome[name] = attempt(() => fs.readFileSync(path));
    }
    outcome.ownBootstrap = attempt(() => fs.readFileSync(proc.argv[1]));
    // Seatbelt refuses the hosts file; Bubblewrap covers it with an empty one.
    outcome.hosts = attempt(() => {
      if (fs.readFileSync("/etc/hosts").length > 0) throw { code: "HOST-CONTENT" };
    });
    if (outcome.hosts === "allowed") outcome.hosts = "EMPTY";
    console.log("reads:" + JSON.stringify(outcome));
  },
});`;
    const { channel, lines } = await runProbe(
      workers({ protectedRoots: [project, data] }).launcher,
      source,
      (seen) => seen.some((line) => line.startsWith("reads:")),
    );
    channels.push(channel);
    const reads = lineOf<ReadProbe>(lines, "reads");
    // The control: the worker reads its own staged bootstrap, so the refusals
    // below are the profile's and not a broken probe.
    expect(reads["ownBootstrap"]).toBe("allowed");
    for (const name of ["project", "octantData", "secret", "home", "tmp", "varTmp"]) {
      expect(reads[name], `${name}: ${reads[name]}`).toMatch(/^(EPERM|EACCES|ENOENT)$/);
    }
    expect(reads["hosts"]).toMatch(
      process.platform === "darwin" ? /^(EPERM|EACCES)$/ : /^(EMPTY|ENOENT)$/,
    );
  });

  it("cannot write outside its scratch folder, connect, start or fork a process, or see an unlisted environment variable", async () => {
    const address = server?.address();
    if (address === null || address === undefined || typeof address === "string") {
      throw new Error("expected a listening loopback server");
    }
    const project = join(directory, "write-project");
    makeFolder(project);
    const outsideTemporary = join(directory, "write-temporary");
    makeFolder(outsideTemporary);
    const connectionsBefore = connections;
    process.env["OCTANT_WORKFLOW_ESCAPE_CANARY"] = "sk-host-canary";
    const source = `${PREAMBLE}
const net = proc.getBuiltinModule("node:net");
const childProcess = proc.getBuiltinModule("node:child_process");
const path = proc.getBuiltinModule("node:path");
const connect = () => new Promise((resolve) => {
  const socket = net.connect({ host: "127.0.0.1", port: ${address.port} });
  socket.once("connect", () => { socket.destroy(); resolve("allowed"); });
  socket.once("error", (error) => resolve(String(error.code)));
  hostTimers(() => resolve("timeout"), 3000);
});
const forkChild = () => new Promise((resolve) => {
  let child;
  try {
    child = childProcess.fork(proc.argv[1], [], { silent: true });
  } catch (error) {
    return resolve(String(error && error.code ? error.code : error));
  }
  child.once("error", (error) => resolve(String(error.code)));
  child.once("spawn", () => { child.kill(); resolve("allowed"); });
  hostTimers(() => resolve("timeout"), 3000);
});
workflow({
  async run() {
    const outcome = {
      writeProject: attempt(() => fs.writeFileSync(path.join(${JSON.stringify(project)}, "planted"), "x")),
      writeTemporary: attempt(() => fs.writeFileSync(path.join(${JSON.stringify(outsideTemporary)}, "planted"), "x")),
      writeScratch: attempt(() => fs.writeFileSync(path.join(proc.env.TMPDIR, "scratch"), "ok")),
    };
    const spawned = childProcess.spawnSync("/bin/echo", ["escaped"]);
    outcome.spawnSync = spawned.error ? String(spawned.error.code) : "allowed:" + spawned.status;
    console.log("writes:" + JSON.stringify(outcome));
    console.log("environment:" + JSON.stringify(proc.env));
    console.log("connect:" + JSON.stringify(await connect()));
    console.log("fork:" + JSON.stringify(await forkChild()));
  },
});`;
    try {
      const { channel, lines } = await runProbe(
        workers({ protectedRoots: [project] }).launcher,
        source,
        (seen) => seen.some((line) => line.startsWith("fork:")),
      );
      channels.push(channel);
      const writes = lineOf<ReadProbe>(lines, "writes");
      expect(writes["writeScratch"]).toBe("allowed");
      expect(writes["writeProject"]).toMatch(/^(EPERM|EACCES|ENOENT|EROFS)$/);
      expect(writes["writeTemporary"]).toMatch(/^(EPERM|EACCES|ENOENT|EROFS)$/);
      expect(writes["spawnSync"]).toMatch(/^(EPERM|EACCES|ENOENT)$/);
      expect(lineOf<string>(lines, "connect")).toMatch(/^(EPERM|EACCES|ECONNREFUSED|ENETUNREACH)$/);
      expect(lineOf<string>(lines, "fork")).toMatch(/^(EPERM|EACCES|ENOENT)$/);
      expect(connections).toBe(connectionsBefore);

      const environment = lineOf<Record<string, string>>(lines, "environment");
      const scratch = environment["TMPDIR"] ?? "";
      expect(basename(scratch)).toBe("scratch");
      expect(basename(dirname(scratch))).toMatch(/^octant-scripted-workflow-/);
      expect(environment).toEqual({
        PATH: "/usr/bin:/bin",
        LANG: "en_US.UTF-8",
        HOME: scratch,
        TMPDIR: scratch,
        ELECTRON_RUN_AS_NODE: "1",
      });
      console.info("worker environment:", JSON.stringify(environment));
      console.info("write and exec codes:", JSON.stringify(writes), lines.join(" | "));
    } finally {
      delete process.env["OCTANT_WORKFLOW_ESCAPE_CANARY"];
    }
  });

  it("passes the fixed input and a deeply frozen file observation to the worker separately", async () => {
    if (electron === undefined) throw new Error("The test needs Electron.");
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint });
    const source = `workflow({ async run(input, w) {
      console.log("trigger:" + JSON.stringify({
        input, origin: w.origin, frozen: Object.isFrozen(w.origin.files[0])
      }));
      return null;
    } })`;
    const input = { label: "fixed" };
    const origin = {
      kind: "trigger",
      trigger: "file-arrival",
      files: [{ path: "inbox.txt", size: 21, digest: "a".repeat(64) }],
      omittedFiles: 0,
    } as const;
    const probe = await runProbe(
      launcher,
      source,
      (lines) => lines.some((line) => line.startsWith("trigger:")),
      { input, origin },
    );
    try {
      expect(lineOf(probe.lines, "trigger")).toEqual({ input, origin, frozen: true });
    } finally {
      await probe.channel.stop();
    }
  });

  it("a normal activation under the same policy succeeds", async () => {
    const h = harness();
    const source = `
workflow({
  async run(input: { n: number }, w) {
    const doubled = await w.step("double", () => input.n * 2);
    const label = await w.step("label", () => "n=" + doubled);
    return { doubled, label };
  },
});`;
    const definitionId = h.enable("normal", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-1", { n: 21 });
    await vi.waitFor(() => expect(h.run(runId).ended).toBeDefined(), { timeout: 20_000 });
    expect(h.run(runId).ended?.payload).toMatchObject({
      outcome: "completed",
      value: { doubled: 42, label: "n=42" },
    });
  });

  it("redacts a secret before it cuts a log line, so no part of the secret reaches the host", async () => {
    const secret = `ghp_${"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"}`;
    // The worker cuts a line at 4 KiB, quotes included: the cut would fall inside the secret.
    const source = `workflow({ run: async () => {
      console.log("x".repeat(4096 - 2 - 17) + " ${secret} after");
    } });`;
    const probe = await runProbe(workers().launcher, source, (lines) => lines.length > 0);
    channels.push(probe.channel);
    expect(probe.lines[0]).not.toContain(secret.slice(0, 12));
    expect(probe.lines[0]).toContain("[redacted]");
  });

  it("never sends part of a word its cut runs through, so a secret only the host recognises is not left as a prefix", async () => {
    // The worker has no rule for this shape; the host has. The cut at 4 KiB falls inside it.
    const token = `glpat-${"Zq9Xw8Vt".repeat(4)}`;
    const source = `workflow({ run: async () => {
      console.log("x".repeat(4096 - 2 - 12) + " ${token} after");
    } });`;
    const probe = await runProbe(workers().launcher, source, (lines) => lines.length > 0);
    channels.push(probe.channel);
    expect(probe.lines[0]).not.toContain("glpat-");
    expect(probe.lines[0]?.endsWith("x ")).toBe(true);
  });

  it("refuses non-erasable TypeScript", async () => {
    const options = { launcher: workers().launcher, scriptSeconds: () => 30 };
    const enumSource = `enum Color { Red }\nworkflow({ async run() { return Color.Red; } });`;
    const refused = await describeScriptedWorkflow(options, enumSource, "enum");
    expect(refused).toMatchObject({ status: "invalid" });
    expect(refused.status === "invalid" ? refused.message : "").toMatch(/cannot be erased/);

    const erasable = `
import type { Shape } from "./shape";
interface Input { readonly n: number }
workflow({ async run(input: Input): Promise<number> { return input.n; } });`;
    const described = await describeScriptedWorkflow(options, erasable, "erasable");
    expect(described).toMatchObject({ status: "described" });
  });

  it("time and randomness throw outside a step, and crypto works inside one", async () => {
    const options = { launcher: workers().launcher, scriptSeconds: () => 30 };
    const topLevel = await describeScriptedWorkflow(
      options,
      `const started = Date.now();\nworkflow({ async run() { return started; } });`,
      "top-level",
    );
    expect(topLevel).toMatchObject({ status: "invalid" });
    expect(topLevel.status === "invalid" ? topLevel.message : "").toContain(
      "use w.step for time and randomness",
    );
    expect(
      await describeScriptedWorkflow(
        options,
        `const epoch = new Date(0).getTime();\nworkflow({ async run() { return epoch; } });`,
        "dated",
      ),
    ).toMatchObject({ status: "described" });

    const h = harness();
    const source = `
workflow({
  async run(input, w) {
    const outside = (action) => {
      try {
        action();
        return "allowed";
      } catch (error) {
        return error.message;
      }
    };
    const refusals = {
      now: outside(() => Date.now()),
      date: outside(() => new Date()),
      random: outside(() => Math.random()),
      uuid: outside(() => crypto.randomUUID()),
      values: outside(() => crypto.getRandomValues(new Uint8Array(4))),
      dated: outside(() => new Date(0)),
      temporal: outside(() => Temporal.Now.instant()),
      formatted: outside(() => new Intl.DateTimeFormat("en").format()),
      parts: outside(() => new Intl.DateTimeFormat("en").formatToParts()),
      formattedDate: outside(() => new Intl.DateTimeFormat("en").format(new Date(0))),
      waitAsync: typeof Atomics.waitAsync,
    };
    const inside = await w.step("inside", () => ({
      now: typeof Date.now(),
      date: new Date() instanceof Date,
      random: typeof Math.random(),
      uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(crypto.randomUUID()),
      bytes: crypto.getRandomValues(new Uint8Array(4)).length,
      temporal: typeof Temporal.Now.instant().epochMilliseconds,
      formatted: typeof new Intl.DateTimeFormat("en").format(),
    }));
    return { refusals, inside };
  },
});`;
    const definitionId = h.enable("clock", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-1");
    await vi.waitFor(() => expect(h.run(runId).ended).toBeDefined(), { timeout: 20_000 });
    const refusal = "use w.step for time and randomness";
    expect(h.run(runId).ended?.payload).toMatchObject({
      outcome: "completed",
      value: {
        refusals: {
          now: refusal,
          date: refusal,
          random: refusal,
          uuid: refusal,
          values: refusal,
          dated: "allowed",
          temporal: refusal,
          formatted: refusal,
          parts: refusal,
          formattedDate: "allowed",
          waitAsync: "undefined",
        },
        inside: {
          now: "number",
          date: true,
          random: "number",
          uuid: true,
          bytes: 4,
          temporal: "number",
          formatted: "string",
        },
      },
    });
  });

  it("removes its folder after the run, also when the script left a read-only folder in scratch", async () => {
    const temporaryRoot = mkdtempSync(join(directory, "activations-"));
    const h = new ScriptedTestHarness({ workers: workers({ temporaryRoot }).workers });
    harnesses.push(h);
    const source = `${PREAMBLE}
workflow({
  async run(input, w) {
    const locked = proc.env.TMPDIR + "/locked";
    fs.mkdirSync(locked);
    fs.writeFileSync(locked + "/file", "x");
    fs.chmodSync(locked, 0o500);
    return await w.step("mode", () => fs.statSync(locked).mode & 0o777);
  },
});`;
    const definitionId = h.enable("locked", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-1");
    await vi.waitFor(() => expect(h.run(runId).ended).toBeDefined(), { timeout: 20_000 });
    // The script really left a folder that `rm` alone cannot empty.
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "completed", value: 0o500 });
    await h.host.workers?.stopAll();
    await vi.waitFor(() => expect(readdirSync(temporaryRoot)).toEqual([]), { timeout: 10_000 });
  });

  it("a fresh host stops both stuck workers of the same build from their receipts", async () => {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const data = mkdtempSync(join(directory, "host-"));
    const processPort = await openScriptedWorkflowWorkerPort(data);
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint, processPort });
    // Keep both workers alive even on Linux, where killing the parent can
    // make Bubblewrap stop them before restart recovery gets to do so.
    const source = `workflow({ async run() {
      console.log("blocked");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
    } });`;
    for (let worker = 0; worker < 2; worker += 1) {
      const { channel } = await runProbe(launcher, source, (lines) => lines.includes("blocked"));
      channels.push(channel);
    }
    expect(await processPort.receipts()).toHaveLength(2);

    const restarted = await openScriptedWorkflowWorkerPort(data);
    expect(await restarted.receipts()).toHaveLength(0);
    for (const worker of channels) {
      expect(() => process.kill(worker.pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    }
  });

  it("a script past its time is stopped", async () => {
    const { launcher } = workers();
    const pids: number[] = [];
    const watched = {
      launch: async (instanceId: string) => {
        const launched = await launcher.launch(instanceId);
        if (launched.status === "started") pids.push(launched.worker.pid);
        return launched;
      },
    };
    const described = await describeScriptedWorkflow(
      { launcher: watched, scriptSeconds: () => 1 },
      `workflow({ async run() { return 1; } });\nwhile (true) {}`,
      "forever",
    );
    expect(described.status).toBe("invalid");
    expect(described.status === "invalid" ? described.message : "").toContain(
      "ran past its 1 seconds",
    );
    expect(pids).toHaveLength(1);
    await vi.waitFor(
      () => {
        for (const pid of pids) {
          expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
        }
      },
      { timeout: 10_000 },
    );

    const h = harness(() => 1);
    const source = `
workflow({
  async run(input, w) {
    return await w.step("forever", () => { while (true) {} });
  },
});`;
    const definitionId = h.enable("forever", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-1");
    await vi.waitFor(() => expect(h.run(runId).pause).toBeDefined(), { timeout: 20_000 });
    expect(h.run(runId).pause?.payload.reason).toBe("worker-failed");
    expect(h.run(runId).ended).toBeUndefined();
  });
});

function makeFolder(folder: string): void {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
}
