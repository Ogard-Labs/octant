import { afterEach, expect, it } from "vitest";
import type {
  ScriptedWorkflowCommandInput,
  ScriptedWorkflowCommandPort,
} from "./scriptedWorkflowCommandTypes";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { openScriptedWorkflowQuestion } from "./scriptedWorkflowWait";
import { scriptedWorkflowRecordedResult } from "@octant/domain/scripted-workflow-policy";

const result = {
  termination: "exited",
  exitCode: 1,
  output: "failed test",
  truncated: false,
  durationMs: 42,
  cleanupUncertain: false,
} as const;
const launches: ScriptedWorkflowCommandInput[] = [];
const port: ScriptedWorkflowCommandPort = {
  prepare: async () => ({
    status: "ready",
    cwd: "/project",
    policyDigest: "current",
    destinations: [],
  }),
  execute: async (input, _prepared, lifecycle) => {
    if (!lifecycle.beforeSpawn()) return { status: "unsent", message: "Refused before spawn." };
    launches.push(input);
    lifecycle.onStarted();
    return { status: "ended", result, outsideContent: false };
  },
};
const hosts: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  launches.length = 0;
});
async function start(
  options: {
    reviewed?: boolean;
    marked?: boolean;
    level?: "auto" | "full-access" | "ask-first";
    commands?: ScriptedWorkflowCommandPort;
  } = {},
) {
  const h = new ScriptedTestHarness({ commands: options.commands ?? port });
  hosts.push(h);
  const definition = h.enable("triage", options.level ?? "auto", {
    source: "export default {}",
    declaration: { commands: { test: { run: "bun run test", env: ["FILTER"] } } },
    commandsReviewed: options.reviewed ?? true,
  });
  const id = await h.start(definition);
  if (options.marked)
    h.store.appendRun(h.run(id), [{ name: "outside-content", payload: { source: "signal" } }]);
  const call = (args: unknown = { key: "test", env: { FILTER: "a; b" } }) =>
    h.script(id).call({ kind: "command", name: "check", args, form: "try" });
  const value = () => {
    const run = h.run(id);
    const step = run.steps[0];
    return step && scriptedWorkflowRecordedResult(run, step, undefined);
  };
  return { h, id, call, value };
}
it("returns a nonzero exit as data and replays it without spending a turn or launching again", async () => {
  const { h, id, call, value } = await start();
  expect(call()).toMatchObject({ type: "open" });
  await h.settle(id);
  expect(launches).toMatchObject([
    { command: "bun run test", environment: { FILTER: "a; b" }, timeoutMs: 600000 },
  ]);
  expect(value()).toEqual({ ok: true, value: result });
  expect(h.names(id)).not.toContain("launch-claimed");
  h.restart();
  await h.settle(id);
  expect(value()).toEqual({ ok: true, value: result });
  expect(launches).toHaveLength(1);
});

const person = { kind: "local-user" } as const;
function answer(h: ScriptedTestHarness, id: string, choice: string) {
  const question = openScriptedWorkflowQuestion(h.run(id), h.store.now());
  if (!question) throw new Error("No command confirmation.");
  const input = {
    kind: "answer",
    commandConfirmation: true,
    principal: person,
    runId: id,
    commandId: "confirm",
    requestId: question.requestId,
    attempt: 1,
    choice,
  } as const;
  return { outcome: h.driver.command(input), input };
}

it.each([
  { key: "other" },
  { key: "test", env: { EXTRA: "x" } },
  { key: "test", env: { FILTER: "x".repeat(4097) } },
  { key: "test", run: "override" },
  { key: "test", env: { FILTER: "abc\0def" } },
  { key: "test", thread: {} },
])("ends the run for invalid arguments even in the try form (%#)", async (args) => {
  const { h, id, call } = await start();
  expect(call(args)).toMatchObject({ type: "stop" });
  await h.settle(id);
  expect(h.run(id).ended?.payload.outcome).toBe("failed");
  expect(launches).toHaveLength(0);
});
it.each([{ reviewed: false }, { level: "ask-first" as const }])(
  "refuses old command metadata and insufficient run authority (%#)",
  async (options) => {
    const { h, id, call } = await start(options);
    expect(call()).toMatchObject({ type: "stop" });
    await h.settle(id);
    expect(h.run(id).ended?.payload.outcome).toBe("failed");
    expect(launches).toHaveLength(0);
  },
);
it("keeps a marked Auto launch pending across restart and consumes the person's answer once", async () => {
  const { h, id, call, value } = await start({ marked: true });
  call();
  await h.settle(id);
  const pending = openScriptedWorkflowQuestion(h.run(id), h.store.now());
  expect(pending?.requestId).toMatch(/^scripted-workflow-command:/);
  expect(pending?.request.detail).toContain("bun run test");
  expect(pending?.request.detail).not.toContain("a; b");
  expect(pending?.request.detail).toContain("FILTER");
  expect(launches).toHaveLength(0);
  h.restart();
  await h.settle(id);
  expect(openScriptedWorkflowQuestion(h.run(id), h.store.now())).toEqual(pending);
  expect(
    h.driver.command({
      kind: "answer",
      runId: id,
      requestId: pending?.requestId ?? "",
      commandId: "legacy",
      principal: person,
      choice: "Run",
      attempt: 1,
    }),
  ).toMatchObject({ status: "refused", reason: "invalid-answer" });
  expect(answer(h, id, "invalid").outcome.status).toBe("refused");
  const { outcome, input } = answer(h, id, "Run");
  expect(outcome.status).toBe("done");
  await h.settle(id);
  expect(h.driver.command(input)).toMatchObject({ status: "done", repeated: true });
  expect(launches).toHaveLength(1);
  expect(value()).toEqual({ ok: true, value: result });
  expect(h.run(id).outsideContent).toBe(true);
});
it("records Skip as declined and never sends a process", async () => {
  const { h, id, call, value } = await start({ marked: true });
  call();
  await h.settle(id);
  expect(answer(h, id, "Skip").outcome.status).toBe("done");
  await h.settle(id);
  expect(value()).toMatchObject({ ok: false, outcome: "declined" });
  expect(launches).toHaveLength(0);
});
it("keeps the outside mark at Full access without adding a prompt", async () => {
  const { h, id, call, value } = await start({ marked: true, level: "full-access" });
  call();
  await h.settle(id);
  expect(value()).toEqual({ ok: true, value: result });
  expect(h.run(id).outsideContent).toBe(true);
  expect(launches).toHaveLength(1);
});
it("refuses to reuse consent after the command's destination policy changes", async () => {
  let current = "initial";
  const { h, id, call, value } = await start({
    marked: true,
    commands: {
      ...port,
      prepare: async () => ({
        status: "ready",
        cwd: "/project",
        policyDigest: current,
        destinations: [],
      }),
    },
  });
  call();
  await h.settle(id);
  current = "changed";
  answer(h, id, "Run");
  await h.settle(id);
  expect(value()).toMatchObject({ ok: false, outcome: "failed" });
  expect(launches).toHaveLength(0);
});
it("records a proven refusal as a failure without offering to repeat an uncertain launch", async () => {
  const { h, id, call, value } = await start({
    commands: {
      ...port,
      execute: async () => ({ status: "unsent", message: "The folder changed." }),
    },
  });
  call();
  await h.settle(id);
  expect(value()).toEqual({ ok: false, outcome: "failed", reason: "The folder changed." });
  expect(h.run(id).pause).toBeUndefined();
});
it("records a proxied result's mark before replay makes any output available", async () => {
  const { h, id, call, value } = await start({
    commands: {
      ...port,
      execute: async (input, prepared, lifecycle) => {
        const end = await port.execute(input, prepared, lifecycle);
        return end.status === "ended" ? { ...end, outsideContent: true } : end;
      },
    },
  });
  call();
  await h.settle(id);
  const run = h.run(id);
  expect(run.outsideContent).toBe(true);
  expect(run.outsideContentVersion).toBeLessThan(run.steps[0]?.attempts[0]?.settled?.version ?? 0);
  expect(value()).toMatchObject({ ok: true });
});
it.each([1, 2, 3])(
  "recovers a crash after command record %s without an automatic repeat",
  async (cut) => {
    const { h, id, call, value } = await start();
    call();
    await h.crashAfterCommit(
      id,
      async (host) => {
        await host.driver.recover(id);
        await host.driver.idle();
      },
      cut,
    );
    const count = launches.length;
    await h.settle(id);
    expect(launches).toHaveLength(count);
    if (cut === 3) {
      expect(value()).toEqual({ ok: true, value: result });
      expect(h.run(id).pause).toBeUndefined();
      return;
    }
    const pause = h.run(id).pause;
    expect(pause?.payload.reason).toBe("unknown-outcome");
    if (!pause) throw new Error("Expected an uncertain launch.");
    const first = h.run(id).steps[0]?.attempts[0]?.command?.operationId;
    expect(
      h.driver.command({
        kind: "run-again",
        runId: id,
        commandId: "again",
        principal: person,
        pausedAt: pause.version,
      }).status,
    ).toBe("done");
    await h.settle(id);
    expect(launches).toHaveLength(count + 1);
    expect(launches.at(-1)?.operationId).not.toBe(first);
    expect(value()).toEqual({ ok: true, value: result });
  },
);

it.each([false, true])(
  "lets a committed cancel win before or after spawn (started = %s)",
  async (started) => {
    const invoked = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let allowed = false;
    const { h, id, call } = await start({
      commands: {
        ...port,
        execute: async (_input, _prepared, lifecycle) => {
          if (started) {
            allowed = lifecycle.beforeSpawn();
            lifecycle.onStarted();
          }
          invoked.resolve();
          await finish.promise;
          if (!started) allowed = lifecycle.beforeSpawn();
          return allowed
            ? { status: "ended", result, outsideContent: false }
            : { status: "unsent", message: "Cancelled." };
        },
      },
    });
    call();
    await invoked.promise;
    expect(
      h.driver.command({ kind: "cancel", principal: person, runId: id, commandId: "cancel" })
        .status,
    ).toBe("done");
    finish.resolve();
    await h.settle(id);
    expect(allowed).toBe(started);
    expect(h.run(id).ended?.payload.outcome).toBe("cancelled");
    expect(h.run(id).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("cancelled");
  },
);

it("keeps a recorded answer across a restart while switched off and asks again for the next command", async () => {
  const { h, id, call } = await start({ marked: true });
  call();
  await h.settle(id);
  h.policy.on = false;
  const { input } = answer(h, id, "Run");
  await h.settle(id);
  h.restart();
  await h.settle(id);
  expect(launches).toHaveLength(0);
  h.policy.on = true;
  await h.settle(id);
  expect(launches).toHaveLength(1);
  const script = h.script(id);
  script.call({
    kind: "command",
    name: "check",
    args: { key: "test", env: { FILTER: "a; b" } },
    form: "try",
  });
  script.call({ kind: "command", name: "second", args: { key: "test" } });
  await h.settle(id);
  const next = openScriptedWorkflowQuestion(h.run(id), h.store.now());
  expect(next?.requestId).toMatch(/^scripted-workflow-command:/);
  expect(next?.requestId).not.toBe(input.requestId);
  expect(h.driver.command({ ...input, commandId: "stale" }).status).toBe("refused");
  expect(launches).toHaveLength(1);
});

it.each(["authority", "mark", "other writer"] as const)(
  "checks the last committed state at spawn after a change to %s",
  async (change) => {
    const entered = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const { h, id, call } = await start({
      commands: {
        ...port,
        execute: async (input, prepared, lifecycle) => {
          entered.resolve();
          await proceed.promise;
          return port.execute(input, prepared, lifecycle);
        },
      },
    });
    call();
    await entered.promise;
    if (change === "authority") h.policy.facts = "authority";
    else if (change === "mark")
      h.store.appendRun(h.run(id), [{ name: "outside-content", payload: { source: "signal" } }]);
    else
      h.appendElsewhere(id, [
        { name: "cancel-requested", payload: { cause: "person", commandId: "cancel" } },
      ]);
    proceed.resolve();
    await h.settle(id);
    expect(launches).toHaveLength(0);
    expect(h.run(id).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe(
      change === "other writer" ? "cancelled" : "failed",
    );
  },
);

it("rejects restored command progress for a different operation without sending it", async () => {
  const { h, id, call } = await start({ marked: true });
  call();
  await h.settle(id);
  h.store.appendRun(h.run(id), [
    {
      name: "command-progress",
      payload: {
        seq: 1,
        attempt: 1,
        operationId: "8728a41d-be58-4a01-95ac-b8bc3b159030",
        progress: { stage: "answered", choice: "Run", answeredAt: h.store.now(), by: person },
      },
    },
  ]);
  h.restart();
  await h.settle(id);
  expect(h.run(id).conflict).toBeDefined();
  expect(launches).toHaveLength(0);
});
