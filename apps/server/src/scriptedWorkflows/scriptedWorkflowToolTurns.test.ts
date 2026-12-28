import { randomUUID } from "node:crypto";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  createCheckoutProject,
  createCheckoutThread,
  startCheckoutTurnAs,
  type CodeFixtureProject,
} from "./scriptedWorkflowCheckoutTurns.test-support";
import {
  RealWorkflowHost,
  pairDevice,
  setDeviceLevel,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * `octant_workflows` through real folder and checkout turns: the host, the Work and
 * Code tool builders and the provider path are the product's own; a fixture
 * model replies with the tool calls, and every answer is read back from the
 * next request the provider receives. The scenarios run in each scope that is
 * offered the tool (a window and a device paired at Full, in Work and in Code)
 * and for the turns the host runs as itself, which are not.
 */

const TOOL = "octant_workflows";
const DEVICE = "00000000-0000-4000-8000-0000000000d1";
const WAIT = { timeout: 30_000, interval: 25 } as const;
const SOURCE = [
  "export default workflow({",
  '  description: "Fixture",',
  '  run: async (w) => { await w.agent("look"); },',
  "});",
  "",
].join("\n");

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.close();
});

type Access = "ask-first" | "auto-accept-edits" | "plan" | "full-access";
type Answer = Readonly<Record<string, unknown>>;

/** One tool call; `args` may read the answers to the calls before it, and `before` runs just ahead of the call. */
interface ToolCall {
  readonly args: Answer | ((answers: ReadonlyArray<Answer>) => Answer);
  readonly before?: () => void;
}

/** One kind of turn the tool is offered to: a mode in a scope. */
interface Env {
  readonly name: string;
  readonly mode: "work" | "code";
  readonly scope: "window" | "device";
}

const ENVS: ReadonlyArray<Env> = [
  { name: "a Work turn in a window", mode: "work", scope: "window" },
  { name: "a Work turn on a device paired at Full", mode: "work", scope: "device" },
  { name: "a Code turn in a window", mode: "code", scope: "window" },
];

interface Fixture {
  readonly host: RealWorkflowHost;
  readonly project: CodeFixtureProject;
  readonly scripts: Map<string, ReadonlyArray<ToolCall>>;
}

async function booted(setUp?: (host: RealWorkflowHost) => void): Promise<Fixture> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.realPolicy = true;
  setUp?.(host);
  await host.start();
  host.policy.on = true;
  pairDevice(host, DEVICE);
  setDeviceLevel(host, DEVICE, "full");
  const project = await createCheckoutProject(host);
  const scripts = new Map<string, ReadonlyArray<ToolCall>>();
  const answers = new Map<string, Answer[]>();
  // The turn's own prompt carries its marker; each request answers the next call of its script.
  host.provider.respond = (request) => {
    const marker = markerOf(request);
    const calls = marker === undefined ? undefined : scripts.get(marker);
    const seen = (marker === undefined ? undefined : answers.get(marker)) ?? [];
    if (marker !== undefined) {
      answers.set(
        marker,
        request.toolResults.map((text) => JSON.parse(text) as Answer),
      );
    }
    const call = calls?.[request.toolResults.length];
    if (call === undefined) return { kind: "text", text: "Done." };
    call.before?.();
    const resolved = typeof call.args === "function" ? call.args(seen) : call.args;
    return { kind: "tool", name: TOOL, arguments: resolved };
  };
  return { host, project, scripts };
}

function markerOf(request: FixtureRequest): string | undefined {
  for (const message of request.userMessages) {
    const match = /\[fx:([0-9a-f-]+)\]/.exec(message);
    if (match !== null) return match[1];
  }
  return undefined;
}

/** A thread for `env` at the access given; returns its id. */
async function threadFor(fixture: Fixture, env: Env, access: Access): Promise<string> {
  if (env.mode === "work") return fixture.host.createFolderThread({ access });
  const policy = access === "ask-first" ? "approval-gated" : access;
  return createCheckoutThread(fixture.host, fixture.project, policy);
}

interface TurnResult {
  /** What each call answered, parsed, in order. */
  readonly answers: ReadonlyArray<Answer>;
  /** The tools each provider request of the turn was offered. */
  readonly offered: ReadonlyArray<ReadonlyArray<string>>;
}

/** Runs one turn on `threadId` that makes `calls` and waits for it to end. */
async function turn(
  fixture: Fixture,
  env: Env | "host",
  threadId: string,
  calls: ReadonlyArray<ToolCall>,
): Promise<TurnResult> {
  const { host } = fixture;
  const marker = randomUUID();
  fixture.scripts.set(marker, calls);
  const prompt = `[fx:${marker}] Use the workflows tool.`;
  if (env === "host" || env.mode === "work") {
    const scope = env === "host" ? "host" : env.scope === "window" ? "window" : { device: DEVICE };
    const requestId = await host.startFolderTurnAs(scope, threadId, prompt);
    await expect.poll(() => host.turn(requestId)?.status, WAIT).toBe("completed");
  } else {
    await startCheckoutTurnAs(
      host,
      fixture.project,
      env.scope === "window" ? "window" : { device: DEVICE },
      threadId,
      prompt,
    );
    await expect
      .poll(() => host.provider.requestsMarked(marker).length, WAIT)
      .toBeGreaterThanOrEqual(calls.length + 1);
  }
  const requests = host.provider.requestsMarked(marker);
  const last = requests.at(-1);
  return {
    answers: (last?.toolResults ?? []).map((text) => JSON.parse(text) as Answer),
    offered: requests.map((request) => request.tools),
  };
}

/** Writes and enables `name` at `level` through the person's window, as the review sheet does. */
async function enable(
  fixture: Fixture,
  name: string,
  level: ScriptedWorkflowLevel,
  env?: Env,
): Promise<string> {
  const service = fixture.host.toolService;
  const projectId = env === undefined ? fixture.host.projectId : projectIdOf(fixture, env);
  Object.assign(service.choices, { level });
  await service.write(name, SOURCE, projectId);
  const outcome = await service.enableAs(service.window, name, randomUUID(), projectId);
  if (outcome.status !== "enabled") throw new Error(`${name} was not enabled: ${outcome.status}`);
  return outcome.definitionId;
}

function projectIdOf(fixture: Fixture, env: Env): string {
  return env.mode === "code" ? fixture.project.projectId : fixture.host.projectId;
}

function runCount(host: RealWorkflowHost): number {
  return host.engine.store.projection.runIds().length;
}

function eventCount(host: RealWorkflowHost): number {
  const { projection } = host.engine.store;
  return projection
    .runIds()
    .reduce((total, runId) => total + projection.runEvents(runId).length, 0);
}

describe("octant_workflows through assembled folder and checkout turns", () => {
  it("a real folder turn and a real checkout turn in a window's scope, and for a device paired at Full, list the tool only while Workflows is on", async () => {
    const fixture = await booted();
    for (const env of ENVS) {
      fixture.host.policy.on = true;
      const on = await turn(fixture, env, await threadFor(fixture, env, "ask-first"), [
        { args: { operation: "help" } },
      ]);
      expect(
        on.offered.every((tools) => tools.includes(TOOL)),
        env.name,
      ).toBe(true);
      expect(on.answers[0], env.name).toMatchObject({ tool: TOOL });

      fixture.host.policy.on = false;
      const off = await turn(fixture, env, await threadFor(fixture, env, "ask-first"), []);
      expect(off.offered.length, env.name).toBeGreaterThan(0);
      expect(
        off.offered.some((tools) => tools.includes(TOOL)),
        env.name,
      ).toBe(false);
    }
  }, 120_000);

  it("a folder turn the host runs as itself never lists it, and a forced direct call there starts no run and journals no workflow event", async () => {
    const fixture = await booted();
    await enable(fixture, "starter", "ask-first");
    const threadId = await fixture.host.createFolderThread();
    const runs = runCount(fixture.host);
    const events = eventCount(fixture.host);
    const forced = await turn(fixture, "host", threadId, [
      { args: { operation: "start", workflow: "starter", key: "forced" } },
    ]);
    expect(forced.offered.length).toBeGreaterThan(0);
    expect(forced.offered.some((tools) => tools.includes(TOOL))).toBe(false);
    // The Octant Harness refuses a name the turn never listed before any tool
    // set is asked, so the answer is the harness's own, not the host-scope refusal
    // the set would give; the set's refusal is proven where a set sees the call.
    expect(forced.answers[0]).toMatchObject({
      tool: TOOL,
      error: expect.stringContaining("was offered"),
    });
    expect(runCount(fixture.host)).toBe(runs);
    expect(eventCount(fixture.host)).toBe(events);
  }, 60_000);

  it("a workflow's own Code step turn, which the host runs as itself, never lists it, and a forced direct call there starts no run and journals no workflow event", async () => {
    const fixture = await booted((host) => {
      host.codeProject = true;
    });
    const { host } = fixture;
    // The step's Project holds a workflow a forced start could reach.
    host.otherProjectRoots.set(host.checkoutProjectId, host.codeRoot);
    host.toolService.held.add(host.checkoutProjectId);
    const service = host.toolService;
    Object.assign(service.choices, { level: "ask-first" });
    await service.write("starter", SOURCE, host.checkoutProjectId);
    const enabled = await service.enableAs(
      service.window,
      "starter",
      randomUUID(),
      host.checkoutProjectId,
    );
    expect(enabled.status).toBe("enabled");

    const marker = randomUUID();
    fixture.scripts.set(marker, [
      { args: { operation: "start", workflow: "starter", key: "forced" } },
    ]);
    const { runId } = await host.startCodeStep(`[fx:${marker}]`);
    await expect.poll(() => host.names(runId), WAIT).toContain("step-settled");

    const requests = host.provider.requestsMarked(marker);
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(requests.some((request) => request.tools.includes(TOOL))).toBe(false);
    // The Octant Harness refuses a name the turn never listed before any tool
    // set is asked, as it does in a folder turn the host runs as itself.
    expect(JSON.parse(requests.at(-1)?.toolResults[0] ?? "{}")).toMatchObject({
      tool: TOOL,
      error: expect.stringContaining("was offered"),
    });
    // The step's own run is the only run, and every workflow event is its own.
    expect(host.engine.store.projection.runIds()).toEqual([runId]);
    expect(eventCount(host)).toBe(host.engine.store.projection.runEvents(runId).length);
  }, 120_000);

  it("a device paired below Full is not offered the tool", async () => {
    const fixture = await booted();
    setDeviceLevel(fixture.host, DEVICE, "approve-and-steer");
    const threadId = await fixture.host.createFolderThread();
    const restricted = await turn(fixture, ENVS[1] as Env, threadId, []);
    expect(restricted.offered.length).toBeGreaterThan(0);
    expect(restricted.offered.some((tools) => tools.includes(TOOL))).toBe(false);
  }, 60_000);

  for (const env of ENVS) {
    it(`each operation and its refusals answer through ${env.name}`, async () => {
      const fixture = await booted();
      const { host } = fixture;
      const tag = env.mode + env.scope;
      const definitions = {
        wait: await enable(fixture, `${tag}-wait`, "ask-first", env),
        done: await enable(fixture, `${tag}-done`, "ask-first", env),
        stranger: await enable(fixture, `${tag}-stranger`, "ask-first", env),
        starter: await enable(fixture, `${tag}-starter`, "ask-first", env),
      };
      await enable(fixture, `${tag}-heavy`, "full-access", env);
      await fixture.host.toolService.write(`${tag}-draft`, SOURCE, projectIdOf(fixture, env));

      const threadId = await threadFor(fixture, env, "auto-accept-edits");
      // Runs this thread started, one open at a signal wait and one finished,
      // and a run the person started from the page.
      const own = (definitionId: string, key: string) => {
        const started = host.engine.driver.startRun({
          definitionId,
          input: {},
          origin: "agent",
          key,
          ownerThreadId: threadId,
        });
        if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
        return started.runId;
      };
      const waiting = own(definitions.wait, "pre-wait");
      const finished = own(definitions.done, "pre-done");
      const strangerRun = await host.startRun(definitions.stranger);
      await host.engine.driver.idle();
      const waitScript = host.script(waiting);
      waitScript.step("gather", { found: 3 });
      waitScript.wait("go", { signal: true, timeout: "10 minutes" });
      await host.settle(waiting);
      host.script(finished).finish({ done: true, items: [1, 2, 3] });
      await host.settle(finished);
      const before = {
        runs: runCount(host),
        strangerEvents: host.engine.store.projection.runEvents(strangerRun).length,
      };

      const waitIdOf = (answers: ReadonlyArray<Answer>) => {
        const waits = (answers[5] as { waits?: ReadonlyArray<{ waitId: string }> }).waits;
        return waits?.[0]?.waitId ?? "none";
      };
      const calls: ReadonlyArray<ToolCall> = [
        /* 0 */ { args: { operation: "help" } },
        /* 1 */ { args: { operation: "list" } },
        /* 2 */ { args: { operation: "validate", file: `${tag}-draft` } },
        /* 3 */ {
          args: { operation: "start", workflow: `${tag}-starter`, input: { a: 1 }, key: "k1" },
        },
        /* 4 */ {
          args: { operation: "start", workflow: `${tag}-starter`, input: { a: 1 }, key: "k1" },
        },
        /* 5 */ { args: { operation: "run", runId: waiting } },
        /* 6 */ { args: { operation: "runs" } },
        /* 7 */ { args: { operation: "step", runId: waiting, seq: 1 } },
        /* 8 */ { args: { operation: "result", runId: finished } },
        /* 9 */ {
          args: (answers) => ({
            operation: "signal",
            runId: waiting,
            waitId: waitIdOf(answers),
            value: { go: 1 },
            signalId: "s1",
          }),
        },
        /* 10 */ {
          args: (answers) => ({
            operation: "signal",
            runId: waiting,
            waitId: waitIdOf(answers),
            value: { go: 1 },
            signalId: "s1",
          }),
        },
        /* 11 */ {
          args: (answers) => ({
            operation: "signal",
            runId: waiting,
            waitId: waitIdOf(answers),
            value: { go: 2 },
            signalId: "s1",
          }),
        },
        /* 12 */ {
          args: { operation: "signal", runId: waiting, waitId: "99:1", value: {}, signalId: "s2" },
        },
        /* 13 */ {
          args: { operation: "start", workflow: `${tag}-starter`, input: { a: 2 }, key: "k1" },
        },
        /* 14 */ { args: { operation: "start", workflow: `${tag}-heavy`, key: "k2" } },
        /* 15 */ { args: { operation: "start", workflow: `${tag}-missing`, key: "k3" } },
        /* 16 */ { args: { operation: "cancel", runId: strangerRun } },
        /* 17 */ { args: { operation: "cancel", runId: finished } },
        /* 18 */ { args: { operation: "step", runId: waiting, seq: 1, offset: 9999 } },
        /* 19 */ { args: { operation: "run", runId: randomUUID() } },
        /* 20 */ { args: { operation: "validate", file: "../escape" } },
        /* 21 */ { args: { operation: "cancel", runId: waiting, reason: "No longer needed." } },
      ];
      const { answers } = await turn(fixture, env, threadId, calls);
      expect(answers).toHaveLength(calls.length);

      expect(answers[0]).toMatchObject({ tool: TOOL });
      expect(answers[1]).toMatchObject({
        workflows: expect.arrayContaining([
          expect.objectContaining({
            name: `${tag}-starter`,
            file: "present",
            enabled: expect.objectContaining({ level: "ask-first", active: true }),
          }),
          expect.objectContaining({ name: `${tag}-draft`, file: "present" }),
        ]),
      });
      expect(answers[2]).toMatchObject({
        valid: true,
        workflow: `${tag}-draft`,
        callSites: { agent: 1 },
      });
      expect(answers[2]).not.toHaveProperty("source");
      expect(answers[3]).toMatchObject({ repeated: false, runId: expect.any(String) });
      expect(answers[4]).toMatchObject({ repeated: true, runId: (answers[3] as Answer).runId });
      expect(answers[5]).toMatchObject({
        run: { runId: waiting, workflow: `${tag}-wait` },
        steps: expect.any(Array),
        waits: [expect.objectContaining({ waitId: expect.any(String) })],
        ended: false,
      });
      expect(answers[5]?.["run"]).not.toHaveProperty("definitionId");
      expect(answers[6]).toMatchObject({
        runs: expect.arrayContaining([
          expect.objectContaining({ runId: waiting, status: expect.any(String) }),
        ]),
      });
      expect(JSON.stringify(answers[6])).not.toContain("definitionId");
      expect(answers[7]).toMatchObject({
        runId: waiting,
        seq: 1,
        offset: 0,
        length: expect.any(Number),
      });
      expect(answers[7]).not.toHaveProperty("nextOffset");
      expect(String(answers[7]?.["text"])).toContain("found");
      expect(answers[8]).toMatchObject({ runId: finished, outcome: "completed" });
      expect(String(answers[8]?.["text"])).toContain("items");
      expect(answers[9]).toMatchObject({ delivered: true, repeated: false });
      expect(answers[10]).toMatchObject({ delivered: true, repeated: true });
      expect(answers[11]).toMatchObject({ error: "signal-id-reused" });
      expect(answers[12]).toMatchObject({ error: "wait-not-open" });
      expect(answers[13]).toMatchObject({ error: "key-reused" });
      expect(answers[14]).toMatchObject({ error: "level-exceeds-thread" });
      expect(answers[15]).toMatchObject({ error: "not-enabled" });
      expect(answers[16]).toMatchObject({ error: "not-owned-by-thread" });
      expect(answers[17]).toMatchObject({ error: "run-ended" });
      expect(answers[18]).toMatchObject({ error: "bad-offset" });
      expect(answers[19]).toMatchObject({ error: "not-found" });
      expect(answers[20]).toMatchObject({ error: "invalid-input" });
      expect(answers[21]).toMatchObject({ cancelled: true });
      // The refused calls changed nothing: only the one run the first start made is new,
      // and the person's run was left as it was.
      expect(runCount(host)).toBe(before.runs + 1);
      expect(host.engine.store.projection.runEvents(strangerRun)).toHaveLength(
        before.strangerEvents,
      );
    }, 120_000);

    it(`Plan refuses a start through ${env.name}, and switching Workflows off in the middle of the turn refuses the next call`, async () => {
      const fixture = await booted();
      const { host } = fixture;
      const tag = env.mode + env.scope;
      await enable(fixture, `${tag}-starter`, "ask-first", env);
      const planThread = await threadFor(fixture, env, "plan");
      const runs = runCount(host);
      const planned = await turn(fixture, env, planThread, [
        { args: { operation: "start", workflow: `${tag}-starter`, key: "plan" } },
        { args: { operation: "list" } },
      ]);
      expect(planned.answers[0]).toMatchObject({ error: "plan-mode-read-only" });
      // Plan stays readable.
      expect(planned.answers[1]).toHaveProperty("workflows");
      expect(runCount(host)).toBe(runs);

      const switched = await turn(fixture, env, await threadFor(fixture, env, "ask-first"), [
        { args: { operation: "list" } },
        {
          before: () => {
            host.policy.on = false;
          },
          args: { operation: "start", workflow: `${tag}-starter`, key: "off" },
        },
      ]);
      expect(switched.answers[0]).toHaveProperty("workflows");
      expect(switched.answers[1]).toMatchObject({ error: "workflows-off" });
      expect(runCount(host)).toBe(runs);
    }, 120_000);
  }

  it("a person's turn on a thread a workflow run created may read workflows but not start one", async () => {
    const fixture = await booted();
    const { host } = fixture;
    const definitionId = await enable(fixture, "stepper", "ask-first");
    await enable(fixture, "target", "ask-first");
    const runId = await host.startRun(definitionId);
    host.script(runId).agent("look", { brief: "[fx:step] Look." });
    // The thread exists before the step releases its sandbox. The run stays open after this step.
    await expect.poll(() => host.names(runId), WAIT).toContain("step-settled");
    const stepThreadId = stepThread(host, runId);
    if (typeof stepThreadId !== "string") throw new Error("the step has no thread");
    expect(host.engine.host.work.turnsOnThread(stepThreadId)[0]?.status).toBe("completed");
    const runs = runCount(host);
    const asked = await turn(fixture, ENVS[0] as Env, stepThreadId, [
      { args: { operation: "list" } },
      { args: { operation: "start", workflow: "target", key: "from-step" } },
    ]);
    expect(asked.answers[0]).toHaveProperty("workflows");
    expect(asked.answers[1]).toMatchObject({ error: "from-workflow-step" });
    expect(runCount(host)).toBe(runs);
  }, 120_000);
});

/** The thread the run's agent step runs on, once its turn was launched. */
function stepThread(host: RealWorkflowHost, runId: string): string | undefined {
  return host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))
    ?.workflowLinkedThreadId;
}
