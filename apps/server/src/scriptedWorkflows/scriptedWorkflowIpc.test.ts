import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PROJECT_ID, ScriptedTestHarness, digestOfArgs } from "./scriptedTestScript.test-support";
import {
  describeScriptedWorkflow,
  type ScriptedWorkflowTimers,
} from "./scriptedWorkflowActivations";
import type {
  ScriptedWorkflowCommandInput,
  ScriptedWorkflowCommandPort,
} from "./scriptedWorkflowCommandTypes";
import {
  ManualTimers,
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
  type FrameTap,
} from "./scriptedWorkflowWorker.test-support";

const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const withWorker = electron === undefined ? describe.skip : describe;

/** A workflow whose declaration is empty and whose `run` is the given body. */
function workflowSource(runBody: string): string {
  return `
workflow({
  async run(input, w) {
${runBody}
  },
});`;
}

/** The worker's real `process`, which a script reaches through a host function's constructor. */
const REAL_PROCESS = `const p = console.log.constructor("return process")();`;
/** Blocks the worker's one thread, so the host runs while the script cannot answer. */
const BLOCK_MS = (ms: number) =>
  `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});`;
const NEVER = "await new Promise(() => {});";

function rawFrame(message: unknown): string {
  return `'=' + JSON.stringify(${JSON.stringify(message)}) + '\\n'`;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type WorkerFrame = { readonly type: string; readonly [field: string]: unknown };

/** Records what the worker writes; every frame these tests read fits one line. */
function frameRecorder() {
  const frames: WorkerFrame[] = [];
  let buffer = "";
  const fromWorker = (text: string): string => {
    buffer += text;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("=")) continue;
      const parsed: unknown = JSON.parse(line.slice(1));
      if (parsed !== null && typeof parsed === "object" && "type" in parsed) {
        frames.push(parsed as WorkerFrame);
      }
    }
    return text;
  };
  return { frames, fromWorker };
}

withWorker("the workflow worker protocol, with a real worker", () => {
  let directory = "";
  let workerEntryPoint = "";
  const harnesses: ScriptedTestHarness[] = [];

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "octant-workflow-ipc-"));
    workerEntryPoint = buildTestWorker(directory);
  });

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) {
      await harness.host.workers?.stopAll();
      harness.close();
    }
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  /** The activation ids each harness started, in order, across restarts. */
  const startedIds = new WeakMap<ScriptedTestHarness, string[]>();

  function harness(
    options: {
      readonly tap?: FrameTap;
      readonly timers?: ScriptedWorkflowTimers;
      readonly scriptSeconds?: () => number;
      readonly commands?: ScriptedWorkflowCommandPort;
    } = {},
  ): ScriptedTestHarness {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const ids: string[] = [];
    const made = new ScriptedTestHarness({
      ...(options.commands === undefined ? {} : { commands: options.commands }),
      workers: (store) => {
        const workers = makeTestWorkers({
          electron,
          workerEntryPoint,
          ...(options.tap === undefined ? {} : { tap: options.tap }),
          ...(options.timers === undefined ? {} : { timers: options.timers }),
          ...(options.scriptSeconds === undefined ? {} : { scriptSeconds: options.scriptSeconds }),
        }).workers(store);
        const start = workers.start.bind(workers);
        workers.start = (runId, activationId) => {
          ids.push(activationId);
          start(runId, activationId);
        };
        return workers;
      },
    });
    startedIds.set(made, ids);
    harnesses.push(made);
    return made;
  }

  function activationIds(h: ScriptedTestHarness): ReadonlyArray<string> {
    return startedIds.get(h) ?? [];
  }

  async function runToEnd(h: ScriptedTestHarness, runId: string): Promise<void> {
    await vi.waitFor(() => expect(h.run(runId).ended).toBeDefined(), { timeout: 30_000 });
  }

  /** Starts a run of a workflow whose declaration is empty, or the given fields. */
  async function startRun(
    h: ScriptedTestHarness,
    runBody: string,
    options: { readonly name?: string; readonly input?: unknown } = {},
  ): Promise<string> {
    const name = options.name ?? "flow";
    const definitionId = h.enable(name, "auto", {
      source: workflowSource(runBody),
      declaration: {},
    });
    return h.start(definitionId, `start-${name}`, options.input ?? {});
  }

  it("a new step runs its callback after run-callback", async () => {
    const h = harness();
    const source = `
workflow({
  async run(input: { n: number }, w) {
    const doubled = await w.step("double", () => input.n * 2);
    const at = await w.step("time", () => typeof Date.now());
    return { doubled, at };
  },
});`;
    const definitionId = h.enable("double", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-1", { n: 21 });
    await vi.waitFor(() => expect(h.run(runId).ended).toBeDefined(), { timeout: 20_000 });
    expect(h.run(runId).ended?.payload).toMatchObject({
      outcome: "completed",
      value: { doubled: 42, at: "number" },
    });
    expect(h.names(runId)).toEqual([
      "run-started",
      "run-admitted",
      "step-requested",
      "step-settled",
      "step-requested",
      "step-settled",
      "run-ended",
    ]);
  });

  it("splits and joins messages with escaped and multibyte text at frame boundaries", async () => {
    const h = harness();
    // 23 bytes per unit: emoji, CJK, escapes, a raw U+2028 and a quote. The source stays under the journal event size limit, which escape-heavy text reaches before the 128 KiB source limit.
    const unit = ["a", "😀", "日", "\u0001", '"', "\\", String.fromCodePoint(0x2028), "é"].join("");
    const before = unit.repeat(2000);
    const text = unit.repeat(2500);
    const source = `
const BEFORE = ${JSON.stringify(before)};
const TEXT = ${JSON.stringify(text)};
workflow({
  async run(input, w) {
    const text = await w.step("text", () => TEXT);
    return { text, before: BEFORE.length };
  },
});`;
    expect(Buffer.byteLength(source)).toBeGreaterThan(100 * 1024);
    const definitionId = h.enable("frames", "auto", { source, declaration: {} });
    const runId = await h.start(definitionId, "start-frames");
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({
      outcome: "completed",
      value: { text, before: before.length },
    });
    const settled = h.store.projection
      .runEvents(runId)
      .find((event) => event.name === "step-settled");
    expect(JSON.stringify(settled?.payload)).toContain(JSON.stringify(text).slice(1, -1));
  }, 60_000);

  it("a message out of state pauses the run as worker-failed", async () => {
    const h = harness();
    const runId = await startRun(
      h,
      `${REAL_PROCESS}
    p.stdout.write(${rawFrame({ type: "ready" })});
    ${NEVER}`,
    );
    await vi.waitFor(() => expect(h.run(runId).pause).toBeDefined(), { timeout: 30_000 });
    expect(h.run(runId).pause?.payload.reason).toBe("worker-failed");
    expect(h.run(runId).ended).toBeUndefined();
  }, 60_000);

  it("ignores messages from a stopped activation", async () => {
    const recorder = frameRecorder();
    let stopped = false;
    let framesAfterStop = 0;
    const tap: FrameTap = {
      fromWorker: (text) => {
        if (stopped) framesAfterStop += 1;
        return recorder.fromWorker(text);
      },
    };
    const h = harness();
    const runId = await startRun(h, `await w.sleep("nap", "5 minutes");`);
    await vi.waitFor(() => expect(h.names(runId)).toContain("step-requested"), { timeout: 30_000 });
    const [oldId] = activationIds(h);
    if (oldId === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(oldId)).toBe(false), { timeout: 30_000 });
    const before = h.names(runId);
    const late = {
      seq: 2,
      kind: "step",
      form: "call",
      name: "late",
      argsDigest: digestOfArgs(null),
    } as const;
    expect(h.driver.call(runId, oldId, late)).toEqual({ type: "ignored" });
    expect(h.driver.args(runId, oldId, 2, null)).toEqual({ type: "ignored" });
    expect(h.driver.idleReport(runId, oldId, { answered: 3 })).toEqual({ type: "ignored" });
    expect(h.driver.finished(runId, oldId, { outcome: "completed", value: 1 })).toEqual({
      type: "ignored",
    });
    expect(h.names(runId)).toEqual(before);

    // A process that ignores its shutdown keeps writing; the channel hears none of it.
    if (electron === undefined) throw new Error("expected the Electron binary");
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint, tap });
    const launched = await launcher.launch("stale-writer");
    if (launched.status !== "started") throw new Error(launched.message);
    const events: string[] = [];
    const worker = launched.worker;
    let stopping: Promise<void> | undefined;
    worker.listen((event) => {
      if (stopped) events.push(event.kind === "message" ? event.message.type : event.kind);
      if (event.kind === "message" && event.message.type === "ready") {
        worker.send({
          type: "load",
          mode: "execute",
          input: {},
          origin: { kind: "person" },
          source: `
${REAL_PROCESS}
p.on("SIGTERM", () => {});
p.stdin.removeAllListeners("end");
console.log.constructor("return setInterval")()(() => {
  p.stdout.write(${rawFrame({ type: "log", line: "late" })});
}, 5);
workflow({ async run() {} });`,
        });
      }
      if (event.kind === "message" && event.message.type === "described" && !stopped) {
        stopped = true;
        stopping = worker.stop();
      }
    });
    await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 30_000 });
    await stopping;
    expect(framesAfterStop).toBeGreaterThan(0);
    expect(events).toEqual(["exited"]);
  }, 60_000);

  it("refuses args whose digest differs from the call", async () => {
    const h = harness({
      tap: { fromWorker: (text) => text.replace('"brief":"one"', '"brief":"two"') },
    });
    const runId = await startRun(h, `await w.agent("a", { brief: "one" });`);
    await vi.waitFor(() => expect(h.run(runId).pause).toBeDefined(), { timeout: 30_000 });
    expect(h.run(runId).pause?.payload.reason).toBe("worker-failed");
    expect(h.run(runId).steps).toHaveLength(0);
    expect(h.names(runId)).not.toContain("step-requested");
    expect(h.receiver.sends).toHaveLength(0);
  }, 60_000);

  it("replays command results into both script forms and passes a checkout thread by reference", async () => {
    const launches: ScriptedWorkflowCommandInput[] = [];
    const result = {
      termination: "exited",
      exitCode: 2,
      output: "two failed",
      truncated: false,
      durationMs: 20,
      cleanupUncertain: false,
    } as const;
    const h = harness({
      commands: {
        prepare: async () => ({
          status: "ready",
          cwd: "/project",
          policyDigest: "test",
          destinations: [],
        }),
        execute: async (input, _prepared, lifecycle) => {
          if (!lifecycle.beforeSpawn()) return { status: "unsent", message: "Access changed." };
          lifecycle.onStarted();
          launches.push(input);
          return { status: "ended", result, outsideContent: false };
        },
      },
    });
    h.receiver.checkoutProjects.add(PROJECT_ID);
    h.receiver.plan({ endsWith: { kind: "completed" }, reply: "Done." });
    const commands = {
      tests: { run: "bun run test" },
      recheck: { run: "bun run test", env: ["FILTER"], where: "agent-checkout" },
    };
    const definitionId = h.enable("check", "auto", {
      declaration: { commands },
      commandsReviewed: true,
      source: `workflow({
        commands: ${JSON.stringify(commands)},
        async run(input, w) {
          const first = await w.command("before", "tests");
          const fix = await w.agent("fix", { brief: "Fix the tests." });
          const second = await w.command.try("after", "recheck", {
            env: { FILTER: input.filter }, thread: fix.thread,
          });
          return { first, second };
        },
      });`,
    });
    const runId = await h.start(definitionId, "start", { filter: "$HOME; echo ok" });
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({
      outcome: "completed",
      value: { first: result, second: { ok: true, value: result } },
    });
    expect(launches).toMatchObject([
      { command: "bun run test", environment: {} },
      {
        command: "bun run test",
        threadId: expect.any(String),
        environment: { FILTER: "$HOME; echo ok" },
      },
    ]);
    expect(h.receiver.sends).toHaveLength(1);
  }, 60_000);

  it.each([
    { form: "call", expression: 'w.command("check", "tests")', args: { key: "tests" } },
    {
      form: "try",
      expression: 'w.command.try("check", "tests", { env: { CI: input.ci } })',
      args: { key: "tests", env: { CI: "$HOME; echo ok" } },
    },
  ])(
    "a command $form sends only the key and values and fails for an undeclared key",
    async ({ form, expression, args }) => {
      const recorder = frameRecorder();
      const h = harness({ tap: recorder });
      const runId = await startRun(h, `return await ${expression};`, {
        input: { ci: "$HOME; echo ok" },
      });
      await runToEnd(h, runId);
      expect(recorder.frames).toContainEqual({
        type: "call",
        call: { seq: 1, kind: "command", form, name: "check", argsDigest: digestOfArgs(args) },
      });
      expect(recorder.frames).toContainEqual({ type: "args", seq: 1, args });
      expect(h.run(runId).cancel?.payload.failure?.kind).toBe("invalid-arguments");
    },
    60_000,
  );

  it.each([
    'w.command("check", "tests", { key: "different" })',
    'w.command.try("check", "tests", { run: "other" })',
    'w.command("check", "tests", null)',
    'w.command.try("check", "tests", [])',
  ])(
    "refuses malformed command options before requesting a step for %s",
    async (expression) => {
      const recorder = frameRecorder();
      const h = harness({ tap: recorder });
      const runId = await startRun(h, `return await ${expression};`);
      await runToEnd(h, runId);
      expect(h.run(runId).cancel?.payload.failure?.kind).toBe("invalid-arguments");
      expect(recorder.frames.some((frame) => frame.type === "call")).toBe(false);
    },
    60_000,
  );

  it("a second pending call fails the run as parallel-step", async () => {
    const h = harness();
    const runId = await startRun(
      h,
      `const a = w.step("a", () => 1);
    await w.step("b", () => 2);
    return await a;`,
    );
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "parallel-step" },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");
  }, 60_000);

  it("returning without awaiting a step fails the run as unsettled-step", async () => {
    const h = harness();
    const runId = await startRun(
      h,
      `w.sleep("nap", "5 minutes");
    return 1;`,
    );
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "unsettled-step" },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");
  }, 60_000);

  it("a script stuck on its own promise fails as stalled", async () => {
    const h = harness();
    const runId = await startRun(h, NEVER);
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "stalled" },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");
  }, 60_000);

  it("a step callback stuck on its own promise fails as stalled", async () => {
    const h = harness();
    const runId = await startRun(h, `await w.step("x", () => new Promise(() => {}));`);
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "stalled", seq: 1 },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");
  }, 60_000);

  it("with the recorded, new and run-callback replies delayed in transit, the worker sends no idle and the run never fails as stalled", async () => {
    const recorder = frameRecorder();
    const h = harness({
      tap: { toWorker: () => sleep(150), fromWorker: recorder.fromWorker },
    });
    const runId = await startRun(
      h,
      `const a = await w.step("a", () => 1);
    const b = await w.step("b", () => 2);
    await w.sleep("nap", "5 minutes");
    const c = await w.step("c", () => 3);
    return a + b + c;`,
    );
    await vi.waitFor(() => expect(h.names(runId)).toContain("step-requested"), { timeout: 30_000 });
    const [first] = activationIds(h);
    if (first === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(first)).toBe(false), { timeout: 30_000 });
    expect(h.run(runId).ended).toBeUndefined();
    h.clock.advance(6 * 60_000);
    await h.settle(runId);
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "completed", value: 6 });
    expect(activationIds(h)).toHaveLength(2);
    const idles = recorder.frames.filter((frame) => frame.type === "idle");
    expect(idles).toHaveLength(1);
    expect(idles[0]).toMatchObject({ openSeq: 3 });
    expect(recorder.frames.filter((frame) => frame.type === "call")).toHaveLength(7);
  }, 120_000);

  it("a script awaiting a host step parks its activation and keeps the step", async () => {
    const h = harness();
    const runId = await startRun(
      h,
      `const slept = await w.sleep("nap", "5 minutes");
    return "after";`,
    );
    await vi.waitFor(() => expect(h.names(runId)).toContain("step-requested"), { timeout: 30_000 });
    const [first] = activationIds(h);
    if (first === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(first)).toBe(false), { timeout: 30_000 });
    h.host.workers?.stop(runId, first);
    expect(h.names(runId)).not.toContain("step-settled");
    expect(h.run(runId).ended).toBeUndefined();
    expect(h.run(runId).pause).toBeUndefined();
    h.clock.advance(6 * 60_000);
    await h.settle(runId);
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "completed", value: "after" });
    expect(activationIds(h)).toHaveLength(2);
    expect(h.names(runId).filter((name) => name === "step-requested")).toHaveLength(1);
  }, 60_000);

  it("unsettled step, parallel step and a script error end the run failed after the open turn is drained, also across a crash", async () => {
    // The worker waits until the host answers `open`, then holds the script for
    // a while, so the turn is accepted before the fault arrives.
    const open = `${REAL_PROCESS}
    w.agent("a", { brief: "work" });
    await new Promise((resolve) => {
      p.stdin.on("data", (chunk) => {
        if (!String(chunk).includes('"type":"open"')) return;
        ${BLOCK_MS(1500)}
        resolve();
      });
    });`;
    const faults = {
      "unsettled-step": `${open}\n    return 1;`,
      "parallel-step": `${open}\n    await w.step("b", () => 2);`,
      "script-error": `${open}\n    throw new Error("boom");`,
    } as const;
    for (const [kind, body] of Object.entries(faults)) {
      for (const crash of [false, true]) {
        const label = `${kind}${crash ? " across a crash" : ""}`;
        const h = harness();
        // The turn keeps running until the test ends it: the drain waits for that.
        h.receiver.interruptEnds = false;
        const runId = await startRun(h, body, { name: "drain" });
        await vi.waitFor(() => expect(h.run(runId).cancel).toBeDefined(), { timeout: 30_000 });
        const cancel = h.run(runId).cancel?.payload;
        expect(cancel, label).toMatchObject({ cause: "run-failed", failure: { kind } });
        const turns = h.receiver.runningTurns();
        expect(turns, label).toHaveLength(1);
        await sleep(300);
        expect(h.run(runId).ended, label).toBeUndefined();
        if (crash) {
          h.restart();
          await h.settle(runId);
          await sleep(300);
          expect(h.run(runId).ended, label).toBeUndefined();
        }
        const [turn] = turns;
        if (turn === undefined) throw new Error("expected an open turn");
        h.receiver.end(turn.requestId, { kind: "completed" });
        await h.settle(runId);
        await runToEnd(h, runId);
        const ended = h.run(runId).ended?.payload;
        expect(ended, label).toMatchObject({
          outcome: "failed",
          reason: cancel?.failure?.message,
        });
        const names = h.names(runId);
        expect(names.indexOf("cancel-requested"), label).toBeLessThan(names.indexOf("run-ended"));
        expect(h.receiver.sends, label).toHaveLength(1);
      }
    }
  }, 240_000);

  it("a script error outranks finished, and finished outranks the transport's exit", async () => {
    const both = `${rawFrame({ type: "finished", outcome: "completed", value: 1 })} +
      ${rawFrame({ type: "script-error", kind: "script-error", message: "boom" })}`;
    const h = harness();
    const runId = await startRun(
      h,
      `${REAL_PROCESS}
    p.stdout.write(${both});
    ${NEVER}`,
      { name: "error-wins" },
    );
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "script-error", message: "boom" },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");

    const other = harness();
    const finishedRun = await startRun(
      other,
      `${REAL_PROCESS}
    p.stdout.write(${rawFrame({ type: "finished", outcome: "completed", value: "done" })}, () => p.exit(9));
    ${NEVER}`,
      { name: "finished-wins" },
    );
    await runToEnd(other, finishedRun);
    expect(other.run(finishedRun).ended?.payload).toMatchObject({
      outcome: "completed",
      value: "done",
    });
    expect(other.run(finishedRun).pause).toBeUndefined();

    // A line that breaks protocol after `finished` is the transport's failure too.
    const garbled = harness();
    const garbledRun = await startRun(
      garbled,
      `${REAL_PROCESS}
    p.stdout.write(${rawFrame({ type: "finished", outcome: "completed", value: "kept" })} + "=not json\\n");
    ${NEVER}`,
      { name: "finished-before-garbage" },
    );
    await runToEnd(garbled, garbledRun);
    expect(garbled.run(garbledRun).ended?.payload).toMatchObject({
      outcome: "completed",
      value: "kept",
    });
    expect(garbled.run(garbledRun).pause).toBeUndefined();
  }, 60_000);

  it("a label of the wrong type fails the run as invalid-arguments", async () => {
    const h = harness();
    const runId = await startRun(h, `w.title(42);\n    ${NEVER}`);
    await runToEnd(h, runId);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "invalid-arguments" },
    });
    expect(h.run(runId).ended?.payload.outcome).toBe("failed");
    expect(h.names(runId)).not.toContain("labelled");
  }, 60_000);

  it("labels read while replaying journaled steps are not journaled again", async () => {
    const h = harness();
    const runId = await startRun(
      h,
      `w.title("first");
    await w.step("s", () => 1);
    w.title("second");
    await w.sleep("nap", "5 minutes");
    return "after";`,
    );
    await vi.waitFor(
      () => expect(h.names(runId).filter((name) => name === "labelled")).toHaveLength(2),
      { timeout: 30_000 },
    );
    const [first] = activationIds(h);
    if (first === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(first)).toBe(false), { timeout: 30_000 });
    h.clock.advance(6 * 60_000);
    await h.settle(runId);
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "completed", value: "after" });
    expect(activationIds(h)).toHaveLength(2);
    expect(h.names(runId).filter((name) => name === "labelled")).toHaveLength(2);
    expect(h.run(runId).label).toMatchObject({ title: "second" });
  }, 60_000);

  it("a worker that dies with an agent turn open, after the fake agent port recorded that turn's one send, sends nothing again, and the next activation gets the turn's result", async () => {
    // The host's `open` answer is held in transit, so the worker is still
    // waiting for it, with the turn accepted, when the test kills it.
    let holdOpen = true;
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const launched: number[] = [];
    const h = harness({
      tap: {
        started: (pid) => launched.push(pid),
        toWorker: (text) => {
          if (holdOpen && text.includes('"type":"open"')) {
            holdOpen = false;
            return held;
          }
          return undefined;
        },
      },
    });
    h.receiver.plan({ reply: "the agent's answer" });
    const runId = await startRun(
      h,
      `const result = await w.agent("a", { brief: "work" });
    return result;`,
    );
    await vi.waitFor(() => expect(h.receiver.turns.size).toBe(1), { timeout: 30_000 });
    const [pid] = launched;
    if (pid === undefined) throw new Error("expected a launched worker");
    // The whole group: on Linux the launched process is Bubblewrap, whose
    // sandboxed child dies with it.
    process.kill(-pid, "SIGKILL");
    const [first] = activationIds(h);
    if (first === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(first)).toBe(false), { timeout: 30_000 });
    await sleep(300);
    expect(h.receiver.sends).toHaveLength(1);
    expect(h.run(runId).ended).toBeUndefined();
    expect(h.run(runId).pause).toBeUndefined();

    const [turn] = h.receiver.runningTurns();
    if (turn === undefined) throw new Error("expected an open turn");
    h.receiver.end(turn.requestId, { kind: "completed" });
    await h.settle(runId);
    await runToEnd(h, runId);
    release?.();
    expect(h.run(runId).ended?.payload.outcome).toBe("completed");
    expect(JSON.stringify(h.run(runId).ended?.payload)).toContain("the agent's answer");
    expect(h.receiver.sends).toHaveLength(1);
    expect(activationIds(h).length).toBeGreaterThanOrEqual(2);
  }, 90_000);

  it("describe never calls run", async () => {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const recorder = frameRecorder();
    const { launcher } = makeTestWorkers({
      electron,
      workerEntryPoint,
      tap: { fromWorker: recorder.fromWorker },
    });
    const source = `
${REAL_PROCESS}
workflow({
  description: "x",
  async run(input, w) {
    console.log("ran");
    p.stdout.write(${rawFrame({ type: "log", line: "ran too" })});
    p.stdout.write(${rawFrame({ type: "finished", outcome: "completed" })});
  },
});`;
    const described = await describeScriptedWorkflow(
      { launcher, scriptSeconds: () => 30 },
      source,
      "describe-1",
    );
    expect(described).toEqual({ status: "described", declaration: { description: "x" } });
    expect(recorder.frames.map((frame) => frame.type)).toEqual(["ready", "described"]);
  }, 60_000);

  it("a step callback longer than 60 seconds is not cut by the keep-alive", async () => {
    const timers = new ManualTimers();
    const h = harness({ timers, scriptSeconds: () => 600 });
    const runId = await startRun(
      h,
      `return await w.step("slow", () => {
      const end = Date.now() + 1000;
      while (Date.now() < end) {}
      return 7;
    });`,
    );
    await vi.waitFor(() => expect(h.names(runId)).toContain("step-requested"), { timeout: 30_000 });
    timers.advance(61_000);
    await sleep(300);
    timers.advance(61_000);
    await runToEnd(h, runId);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "completed", value: 7 });
    expect(h.run(runId).pause).toBeUndefined();
  }, 60_000);

  it("a stopped worker counts as running until its process has exited, and a purge's quiet waits for that", async () => {
    const h = harness();
    const runId = await startRun(h, NEVER);
    await vi.waitFor(() => expect(activationIds(h)).toHaveLength(1), { timeout: 30_000 });
    const [id] = activationIds(h);
    if (id === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(id)).toBe(true), { timeout: 30_000 });

    const erasure = await h.driver.quiesce({ kind: "project", projectId: PROJECT_ID });

    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "cancelled" });
    expect(h.host.workers?.running(id)).toBe(false);
    erasure.end();
  }, 60_000);

  it("a stop does not count as an exit", async () => {
    const h = harness();
    const runId = await startRun(h, NEVER);
    await vi.waitFor(() => expect(activationIds(h)).toHaveLength(1), { timeout: 30_000 });
    const [id] = activationIds(h);
    if (id === undefined) throw new Error("expected a started activation");
    await vi.waitFor(() => expect(h.host.workers?.running(id)).toBe(true), { timeout: 30_000 });

    h.host.workers?.stop(runId, id);

    expect(h.host.workers?.running(id)).toBe(true);
    await vi.waitFor(() => expect(h.host.workers?.running(id)).toBe(false), { timeout: 30_000 });
  }, 60_000);
});
