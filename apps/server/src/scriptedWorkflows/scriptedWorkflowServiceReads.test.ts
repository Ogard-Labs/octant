import { afterEach, describe, expect, it } from "vitest";
import { scriptedWorkflowJsonBytes } from "@octant/contracts/scripted-workflows";
import type { UtcTimestamp } from "@octant/contracts";
import type { ClientPrincipal } from "../clientPrincipal";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowAgentCaller,
  type ScriptedWorkflowReadBounds,
  type ScriptedWorkflowReader,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
import { Gate, PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import { scriptedWorkflowQuestionRequestId } from "./scriptedWorkflowWait";

/*
 * The reads the routes answer with, on the layer A test host: pages that stop
 * before the answer bound and continue from an opaque cursor, and an item that
 * cannot fit a page by itself, named instead of cut.
 */

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

const WINDOW: ClientPrincipal = {
  kind: "local-window",
  windowId: "window-1",
  capabilityGeneration: 0,
};
const PERSON: ScriptedWorkflowReader = { kind: "person", principal: WINDOW };

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function serviceOn(
  h: ScriptedTestHarness,
  options: Partial<ScriptedWorkflowServiceOptions> = {},
): ScriptedWorkflowService {
  return new ScriptedWorkflowService(serviceOptions(h, options));
}

function serviceOptions(
  h: ScriptedTestHarness,
  options: Partial<ScriptedWorkflowServiceOptions> = {},
): ScriptedWorkflowServiceOptions {
  return {
    store: h.store,
    driver: h.driver,
    definitions: stubDefinitions(),
    facts: {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => undefined,
      offeredModelIds: () => undefined,
      readThread: () => undefined,
    },
    windowHoldsProject: () => true,
    switchedOn: () => true,
    ...options,
  };
}

async function startRuns(h: ScriptedTestHarness, count: number): Promise<string[]> {
  const definitionId = h.enable("triage");
  const runIds: string[] = [];
  for (let index = 0; index < count; index += 1)
    runIds.push(await h.start(definitionId, `start-${index}`));
  return runIds;
}

const AGENT_BOUNDS: ScriptedWorkflowReadBounds = {
  answerBytes: 30 * 1_024,
  pageItems: 20,
  logBytes: 4 * 1_024,
};

function agentReader(
  bounds: ScriptedWorkflowReadBounds | undefined = AGENT_BOUNDS,
  projectId: string = PROJECT_ID,
): ScriptedWorkflowReader {
  const caller: ScriptedWorkflowAgentCaller = {
    threadId: "00000000-0000-4000-8000-0000000000aa",
    projectId,
    liveLevel: () => "full-access",
    inPlan: () => false,
    fullAccess: () => true,
    strict: () => false,
    threadExists: () => true,
    allowed: () => true,
  };
  return { kind: "agent", caller, ...(bounds === undefined ? {} : { bounds }) };
}

function bytesOf(items: ReadonlyArray<unknown>): number {
  return scriptedWorkflowJsonBytes(items);
}

describe("the workflow service's reads", () => {
  it("a runs page stops before the answer bound and continues from its cursor", async () => {
    const h = newHarness();
    const runIds = await startRuns(h, 8);
    const everything = serviceOn(h).runs(PERSON, { projectId: PROJECT_ID });
    if (everything.status !== "page") throw new Error("the read was refused");
    const perItem = scriptedWorkflowJsonBytes(everything.items[0]) + 1;
    // Room for three summaries and not a fourth.
    const bound = 2 + perItem * 3 + Math.floor(perItem / 2);
    const bounded = serviceOn(h, { answerBytes: bound });

    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const read = bounded.runs(PERSON, {
        projectId: PROJECT_ID,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (read.status !== "page") throw new Error(`the read answered ${read.status}`);
      expect(bytesOf(read.items)).toBeLessThanOrEqual(bound);
      seen.push(...read.items.map((item) => item.runId));
      cursor = read.next;
      pages += 1;
    } while (cursor !== undefined);

    expect(pages).toBe(3);
    expect(seen).toEqual([...runIds].reverse());
  });

  it("a run that cannot fit a page by itself answers item-too-large naming it, and its cursor goes on", async () => {
    const h = newHarness();
    const runIds = await startRuns(h, 2);
    const tiny = serviceOn(h, { answerBytes: 100 });

    const first = tiny.runs(PERSON, { projectId: PROJECT_ID });

    expect(first).toMatchObject({ status: "item-too-large", item: runIds[1] });
    const skip = first.status === "item-too-large" ? first.skip : undefined;
    expect(skip).toBeDefined();
    expect(
      tiny.runs(PERSON, { projectId: PROJECT_ID, ...(skip === undefined ? {} : { cursor: skip }) }),
    ).toMatchObject({
      status: "item-too-large",
      item: runIds[0],
    });
  });

  it("a runs page never holds more than the limit, and a cursor from nowhere is refused", async () => {
    const h = newHarness();
    await startRuns(h, 4);
    const service = serviceOn(h);

    const page = service.runs(PERSON, { projectId: PROJECT_ID, limit: 3 });
    expect(page.status === "page" && page.items.length).toBe(3);
    expect(page.status === "page" && page.next).toBeDefined();
    expect(service.runs(PERSON, { projectId: PROJECT_ID, limit: 1_000 }).status).toBe("page");
    expect(service.runs(PERSON, { projectId: PROJECT_ID, cursor: "not-a-cursor" })).toEqual({
      status: "refused",
      reason: "bad-cursor",
    });
  });

  it("a definitions page holds at most 50 names and continues from its cursor", async () => {
    const h = newHarness();
    const names = Array.from(
      { length: 120 },
      (_, index) => `workflow-${String(index).padStart(3, "0")}`,
    );
    const service = serviceOn(h, {
      definitions: {
        ...stubDefinitions(),
        discover: async () => ({
          status: "discovered",
          workflows: names.map((name) => ({
            name,
            status: "read" as const,
            digest: `sha256:${"0".repeat(64)}`,
            bytes: 10,
            state: "needs-review" as const,
          })),
        }),
      },
    });

    const seen: string[] = [];
    let cursor: string | undefined;
    const sizes: number[] = [];
    do {
      const read = await service.definitions(PERSON, PROJECT_ID, cursor);
      if (read.status !== "page") throw new Error(`the read answered ${read.status}`);
      sizes.push(read.items.length);
      seen.push(...read.items.map((item) => item.name));
      cursor = read.next;
    } while (cursor !== undefined);

    expect(sizes).toEqual([50, 50, 20]);
    expect(seen).toEqual(names);
  });

  it("a definitions page lists present and missing files together in name order across pages", async () => {
    const h = newHarness();
    // Journaled definitions whose files are gone, between and after the files on disk.
    for (const name of ["workflow-001", "workflow-003", "zz-gone"]) h.enable(name);
    const present = ["workflow-000", "workflow-002", "workflow-004"];
    const mixed = {
      ...stubDefinitions(),
      discover: async () => ({
        status: "discovered" as const,
        workflows: present.map((name) => ({
          name,
          status: "read" as const,
          digest: `sha256:${"0".repeat(64)}`,
          bytes: 10,
          state: "needs-review" as const,
        })),
      }),
    };
    const service = serviceOn(h, { definitions: mixed });
    const first = await service.definitions(PERSON, PROJECT_ID);
    if (first.status !== "page") throw new Error("the read was refused");
    const perItem = scriptedWorkflowJsonBytes(first.items[0]) + 1;
    const bounded = serviceOn(h, {
      answerBytes: 2 + perItem * 2 + 10,
      definitions: mixed,
    });

    expect(first.items.map((item) => [item.name, item.file.status])).toEqual([
      ["workflow-000", "present"],
      ["workflow-001", "missing"],
      ["workflow-002", "present"],
      ["workflow-003", "missing"],
      ["workflow-004", "present"],
      ["zz-gone", "missing"],
    ]);
    // Paged by a bound that fits two: the same order, no repeats, no gaps.
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const read = await bounded.definitions(PERSON, PROJECT_ID, cursor);
      if (read.status !== "page") throw new Error(`the read answered ${read.status}`);
      seen.push(...read.items.map((item) => item.name));
      cursor = read.next;
    } while (cursor !== undefined);
    expect(seen).toEqual(first.items.map((item) => item.name));
  });

  it("a step too large for an answer is named and a step that fits is returned whole", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    h.script(runId).step("flaky", { note: "x".repeat(2_000) }, "done");
    await h.settle(runId);

    expect(serviceOn(h).step(PERSON, runId, 1)).toMatchObject({ status: "found" });
    // The header's share and a little more: the step alone is past what is left.
    expect(serviceOn(h, { answerBytes: 64 * 1_024 + 500 }).step(PERSON, runId, 1)).toMatchObject({
      status: "item-too-large",
      item: "1",
    });
    expect(serviceOn(h).step(PERSON, runId, 9)).toEqual({ status: "refused", reason: "not-found" });
  });

  it("a run whose own record fills the answer names the run in one answer, and a step too large by itself is still named with its skip", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    const script = h.script(runId);
    for (let index = 0; index < 3; index += 1) script.step(`step-${index}`, index, index);
    await h.settle(runId);
    const whole = serviceOn(h).run(agentReader(), runId);
    if (whole.status !== "found") throw new Error(`the read answered ${whole.status}`);
    const recordBytes = scriptedWorkflowJsonBytes(whole.run) + scriptedWorkflowJsonBytes(whole.log);
    const stepBytes = scriptedWorkflowJsonBytes(whole.steps.items[0]) + 1;
    // The smallest bound whose share beside the header holds the record and
    // the page's brackets, and so no step beside them; any step alone fits it.
    let answerBytes = recordBytes;
    while (answerBytes - Math.floor(answerBytes / 4) < recordBytes + 2) answerBytes += 1;
    expect(2 + stepBytes).toBeLessThan(answerBytes - Math.floor(answerBytes / 4));

    const crowded = serviceOn(h).run(agentReader({ ...AGENT_BOUNDS, answerBytes }), runId);

    expect(crowded).toEqual({ status: "item-too-large", item: runId, bytes: recordBytes });

    // A bound too small for the first step by itself names that step and goes on past it.
    const tiny = serviceOn(h).run(agentReader({ ...AGENT_BOUNDS, answerBytes: stepBytes }), runId);
    expect(tiny).toMatchObject({ status: "item-too-large", item: "1" });
    expect(tiny.status === "item-too-large" && tiny.skip).toBeTruthy();
  });

  it("a person who is not the host's person reads nothing", async () => {
    const h = newHarness();
    await startRuns(h, 1);
    const hub: ClientPrincipal = {
      kind: "remote-device",
      hostId: "local" as never,
      deviceId: "00000000-0000-4000-8000-000000000001" as never,
      credentialGeneration: 1,
      origin: "https://octant.invalid",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "00000000-0000-4000-8000-000000000002" as never,
      admittedBy: "hub-roster",
    };

    expect(
      serviceOn(h).runs({ kind: "person", principal: hub }, { projectId: PROJECT_ID }),
    ).toEqual({
      status: "refused",
      reason: "not-the-person",
    });
  });
});

const HOUR = 60 * 60 * 1_000;
const BRIEF = { brief: "Do the thing." };

function foundRun(
  service: ScriptedWorkflowService,
  runId: string,
  reader: ScriptedWorkflowReader = PERSON,
) {
  const read = service.run(reader, runId);
  if (read.status !== "found") throw new Error(`the read answered ${read.status}`);
  return read;
}

/** An agent step that sent and is still running its turn. */
async function runningAgentStep(h: ScriptedTestHarness) {
  const runId = await h.start(h.enable("triage"), "start-agent");
  h.receiver.plan({ reply: "All good." });
  h.script(runId).agent("triage", BRIEF);
  await h.settle(runId);
  const turn = h.receiver.runningTurns()[0];
  if (turn === undefined) throw new Error("the agent step has no running turn");
  return { runId, turn };
}

function stamp(h: ScriptedTestHarness, afterNow: number): UtcTimestamp {
  return new Date(Date.parse(h.clock.now()) + afterNow).toISOString() as UtcTimestamp;
}

describe("the buttons and waits a run answer carries", () => {
  it("a usage-limited run with a valid reset admits Continue, Continue at reset, Retry and Cancel, and one with a past reset admits no Continue at reset", async () => {
    for (const [resetIn, admits] of [
      [HOUR, ["continue", "continue-at-reset", "retry", "cancel"]],
      [-HOUR, ["continue", "retry", "cancel"]],
    ] as const) {
      const h = newHarness();
      const { runId, turn } = await runningAgentStep(h);
      h.receiver.end(turn.requestId, {
        kind: "usage-limited",
        resetAt: stamp(h, resetIn),
        resetValid: true,
      });
      await h.settle(runId);

      const { run } = foundRun(serviceOn(h), runId);

      expect(run.status).toBe("paused");
      expect(run.admits).toEqual(admits);
      expect(run.pause).toMatchObject({ reason: "usage-limited", version: expect.any(Number) });
      expect(run.pause?.message).toEqual(expect.any(String));
      expect(run.pause?.occurredAt).toEqual(expect.any(String));
      if (resetIn > 0) expect(run.pause?.resetAt).toBe(stamp(h, resetIn));
    }
  });

  it("a limit pause admits Continue below the setting's maximum and Cancel alone at it, and names the limit it reached", async () => {
    for (const [stepsMaximum, admits] of [
      [1_000, ["continue", "cancel"]],
      [2, ["cancel"]],
    ] as const) {
      const stepsPerRun = 2;
      const h = newHarness();
      h.policy.stepsPerRun = stepsPerRun;
      h.policy.stepsMaximum = stepsMaximum;
      const runId = await h.start(h.enable("triage"), "start-limit");
      const script = h.script(runId);
      for (let step = 1; step <= stepsPerRun; step += 1) script.step(`step-${step}`, step);
      script.step("one-too-many", 0);
      await h.settle(runId);
      expect(h.run(runId).pause?.payload.reason).toBe("limit");

      const { run } = foundRun(serviceOn(h), runId);

      expect(run.admits).toEqual(admits);
      expect(run.pause?.limit).toBe("steps");
    }
  });

  it("an agent-turn limit pause names the agent-turns limit", async () => {
    const h = newHarness();
    h.policy.agentTurnsPerRun = 1;
    const runId = await h.start(h.enable("triage"), "start-turns");
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.script(runId).agent("first", BRIEF);
    await h.settle(runId);
    const replay = h.script(runId);
    replay.agent("first", BRIEF);
    replay.agent("second", BRIEF);
    await h.settle(runId);

    const { run } = foundRun(serviceOn(h), runId);

    expect(run.agentTurns).toBe(1);
    expect(run.pause).toMatchObject({ reason: "limit", limit: "agent-turns" });
  });

  it("a revoked run admits Reauthorize and Cancel and keeps its pause underneath", async () => {
    const h = newHarness();
    const definitionId = h.enable("triage");
    const runId = await h.start(definitionId, "start-revoked");
    h.script(runId).step("one", 1);
    h.store.appendRun(h.run(runId), [
      { name: "paused", payload: { reason: "authority-changed", message: "Authority changed." } },
    ]);
    h.disable(definitionId);

    const { run } = foundRun(serviceOn(h), runId);

    expect(run.overlay).toBe("revoked");
    expect(run.pause?.reason).toBe("authority-changed");
    expect(run.admits).toEqual(["reauthorize", "cancel"]);
  });

  it("a run waiting on a question says so and carries the open question for the person, and not for an agent", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("triage"), "start-ask");
    h.script(runId).ask("open-pr", {
      title: "Open a pull request?",
      choices: ["Open", "Hold"],
      timeout: "10 minutes",
    });
    await h.settle(runId);
    const service = serviceOn(h);

    const person = foundRun(service, runId);
    const agent = foundRun(service, runId, {
      kind: "agent",
      caller: {
        threadId: "thread-1",
        projectId: PROJECT_ID,
        liveLevel: () => "auto",
        inPlan: () => false,
        fullAccess: () => false,
        strict: () => true,
        threadExists: () => true,
        allowed: () => true,
      },
    });

    expect(person.run.waiting).toMatchObject({ on: "question" });
    expect(person.question).toMatchObject({
      requestId: scriptedWorkflowQuestionRequestId(runId, 1, 1),
      attempt: 1,
      step: "open-pr",
      title: "Open a pull request?",
      choices: [{ value: "Open" }, { value: "Hold" }],
    });
    expect(agent.run.waiting).toMatchObject({ on: "question" });
    expect(agent.question).toBeUndefined();
  });

  it("an agent step says where its turn is and names its thread only once the thread exists", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("triage"), "start-position");
    h.receiver.plan({ reply: "All good." });
    h.script(runId).agent("triage", BRIEF);
    const threadOf = () =>
      h.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))?.workflowLinkedThreadId;
    let threadExists = false;
    const service = serviceOn(h, {
      facts: {
        hostId: () => "host-1",
        readProject: () => ({ type: "work" }) as never,
        readProviderInstance: () => undefined,
        offeredModelIds: () => undefined,
        readThread: (id) =>
          threadExists && id === threadOf()
            ? { access: "approval", providerInstanceId: "p", modelId: "m" }
            : undefined,
      },
    });

    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("no running turn");
    expect(foundRun(service, runId).steps.items[0]?.agent).toMatchObject({ position: "running" });
    expect(foundRun(service, runId).steps.items[0]?.agent?.thread).toBeUndefined();

    threadExists = true;
    const running = foundRun(service, runId).steps.items[0]?.agent;
    expect(running?.thread).toEqual({ mode: "work", threadId: turn.threadId });

    h.receiver.end(turn.requestId, { kind: "completed" });
    await h.settle(runId);
    expect(foundRun(service, runId).steps.items[0]?.agent).toMatchObject({ position: "ended" });
  });

  it("a checkout Project's agent step names its checkout thread once it exists and its turn wait carries the Code mode", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("triage"), "start-code-position");
    h.receiver.plan({ reply: "All good." });
    h.script(runId).agent("triage", BRIEF);
    const threadOf = () =>
      h.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))?.workflowLinkedThreadId;
    let threadExists = false;
    const service = serviceOn(h, {
      facts: {
        hostId: () => "host-1",
        readProject: () => ({ type: "code" }) as never,
        readProviderInstance: () => undefined,
        offeredModelIds: () => undefined,
        readThread: () => undefined,
        readThreadWithCheckout: (id) =>
          threadExists && id === threadOf()
            ? { access: "approval", providerInstanceId: "p", modelId: "m" }
            : undefined,
      },
    });

    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("no running turn");
    expect(foundRun(service, runId).steps.items[0]?.agent?.thread).toBeUndefined();

    threadExists = true;
    expect(foundRun(service, runId).steps.items[0]?.agent?.thread).toEqual({
      mode: "code",
      threadId: turn.threadId,
    });
    expect(foundRun(service, runId).run.waiting).toMatchObject({
      on: "turn",
      threadId: turn.threadId,
      mode: "code",
    });

    h.receiver.end(turn.requestId, { kind: "completed" });
    await h.settle(runId);
  });

  it("a run that failed before its first step tells the person why, in its own answer only", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    h.script(runId).step("Read the files", null);
    await h.settle(runId);
    const service = serviceOn(h);

    const read = foundRun(service, runId);
    expect(read.steps.items).toEqual([]);
    expect(read.run).toMatchObject({
      outcome: "failed",
      reason: expect.stringMatching(/^Step name "Read the files" is not allowed\./),
    });
    expect(foundRun(service, runId, agentReader()).run).not.toHaveProperty("reason");
    const list = service.runs(PERSON, { projectId: PROJECT_ID });
    if (list.status !== "page") throw new Error(`the read answered ${list.status}`);
    expect(list.items[0]).toMatchObject({ outcome: "failed" });
    expect(list.items[0]).not.toHaveProperty("reason");
  });

  it("a running agent turn reads as waiting on its turn in its thread, and a claim with no evidence as waiting on evidence since the claim", async () => {
    const h = newHarness();
    const { runId, turn } = await runningAgentStep(h);

    const running = foundRun(serviceOn(h), runId).run.waiting;

    expect(running).toEqual({ on: "turn", threadId: turn.threadId, since: turn.acceptedAt });

    const second = newHarness();
    const claimed = await second.start(second.enable("triage"), "start-evidence");
    const gate = new Gate();
    second.receiver.plan({ answer: gate });
    second.script(claimed).agent("triage", BRIEF);
    for (let tries = 0; tries < 500 && second.receiver.turns.size === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const claim = second.run(claimed).steps[0]?.attempts[0]?.claims[0];
    const claimedAt = second.store.projection
      .runEvents(claimed)
      .find((event) => event.version === claim?.claimedVersion)?.occurredAt;

    // The receiver holds the turn, but its acceptance is not on the journal yet.
    expect(claim?.accepted).toBeUndefined();
    expect(foundRun(serviceOn(second), claimed).run.waiting).toEqual({
      on: "evidence",
      since: claimedAt,
    });

    gate.open();
    await second.settle(claimed);
  });

  it("names the run that owns a folder turn and reads a released turn as not owned", async () => {
    const h = newHarness();
    const { runId, turn } = await runningAgentStep(h);
    const service = serviceOn(h);

    expect(
      service.turnOwner(PERSON, { mode: "work", threadId: turn.threadId, turnId: turn.turnId }),
    ).toEqual({ status: "owned", runId, workflow: "triage", projectId: PROJECT_ID });
    expect(
      service.turnOwner(PERSON, { mode: "work", threadId: turn.threadId, turnId: "someone-else" }),
    ).toEqual({ status: "not-owned" });
    expect(
      serviceOn(h, { windowHoldsProject: () => false }).turnOwner(PERSON, {
        mode: "work",
        threadId: turn.threadId,
        turnId: turn.turnId,
      }),
    ).toEqual({ status: "refused", reason: "not-held" });
  });
});

describe("an agent's reads", () => {
  it("page by the bounds it is given: at most twenty items within its byte bound", async () => {
    const h = newHarness();
    const runIds = await startRuns(h, 25);
    const names = Array.from({ length: 45 }, (_, i) => `workflow-${String(i).padStart(3, "0")}`);
    const service = serviceOn(h, {
      definitions: {
        ...stubDefinitions(),
        discover: async () => ({
          status: "discovered",
          workflows: names.map((name) => ({
            name,
            status: "read" as const,
            digest: `sha256:${"0".repeat(64)}`,
            bytes: 10,
            state: "needs-review" as const,
          })),
        }),
      },
    });
    const reader = agentReader();

    const seenRuns: string[] = [];
    const runSizes: number[] = [];
    let cursor: string | undefined;
    do {
      const read = service.runs(reader, {
        projectId: PROJECT_ID,
        limit: 1_000,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (read.status !== "page") throw new Error(`the read answered ${read.status}`);
      expect(bytesOf(read.items)).toBeLessThanOrEqual(AGENT_BOUNDS.answerBytes);
      runSizes.push(read.items.length);
      seenRuns.push(...read.items.map((item) => item.runId));
      cursor = read.next;
    } while (cursor !== undefined);
    expect(runSizes).toEqual([20, 5]);
    expect(seenRuns).toEqual([...runIds].reverse());

    const seenNames: string[] = [];
    const nameSizes: number[] = [];
    cursor = undefined;
    do {
      const read = await service.definitions(reader, PROJECT_ID, cursor);
      if (read.status !== "page") throw new Error(`the read answered ${read.status}`);
      expect(bytesOf(read.items)).toBeLessThanOrEqual(AGENT_BOUNDS.answerBytes);
      nameSizes.push(read.items.length);
      seenNames.push(...read.items.map((item) => item.name));
      cursor = read.next;
    } while (cursor !== undefined);
    // The 45 files on disk and the one journaled definition, `triage`.
    expect(nameSizes).toEqual([20, 20, 6]);
    expect(seenNames).toEqual([...names, "triage"].sort());
  });

  it("get a run answer whose steps page by its bounds", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    const script = h.script(runId);
    for (let index = 0; index < 5; index += 1) script.step(`step-${index}`, index, index);
    await h.settle(runId);
    const service = serviceOn(h);
    const reader = agentReader({ ...AGENT_BOUNDS, pageItems: 2 });

    const first = service.run(reader, runId);
    if (first.status !== "found") throw new Error(`the read answered ${first.status}`);
    expect(first.steps.items.map((step) => step.seq)).toEqual([1, 2]);
    const next = service.run(reader, runId, first.steps.next);
    if (next.status !== "found") throw new Error(`the read answered ${next.status}`);
    expect(next.steps.items.map((step) => step.seq)).toEqual([3, 4]);
  });

  it("keep a run answer's log within the share its bounds give", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    const lines = Array.from({ length: 20_000 }, (_, i) => `${i} ${"x".repeat(1_000)}`);
    const service = serviceOn(h, { logLines: () => lines });

    const read = service.run(agentReader(), runId);

    if (read.status !== "found") throw new Error(`the read answered ${read.status}`);
    expect(read.log.length).toBeGreaterThan(0);
    expect(scriptedWorkflowJsonBytes(read.log)).toBeLessThanOrEqual(AGENT_BOUNDS.logBytes);
    expect(scriptedWorkflowJsonBytes(read)).toBeLessThanOrEqual(AGENT_BOUNDS.answerBytes);
  });

  it("name an item larger than its page, with a cursor past it", async () => {
    const h = newHarness();
    const runIds = await startRuns(h, 2);
    const whole = serviceOn(h).runs(PERSON, { projectId: PROJECT_ID });
    if (whole.status !== "page") throw new Error("the read was refused");
    const perItem = scriptedWorkflowJsonBytes(whole.items[0]);
    const reader = agentReader({ ...AGENT_BOUNDS, answerBytes: perItem });
    const service = serviceOn(h);

    const first = service.runs(reader, { projectId: PROJECT_ID });

    expect(first).toMatchObject({ status: "item-too-large", item: runIds[1] });
    const skip = first.status === "item-too-large" ? first.skip : undefined;
    expect(skip).toBeDefined();
    expect(
      service.runs(reader, {
        projectId: PROJECT_ID,
        ...(skip === undefined ? {} : { cursor: skip }),
      }),
    ).toMatchObject({ status: "item-too-large", item: runIds[0] });
  });

  it("read a step's value as JSON text, an agent step's from its accepted output", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    const script = h.script(runId);
    script.step("flaky", { note: "hello" }, "done");
    script.agent("triage");
    await h.settle(runId);
    // The agent step settled with a reply, its value accepted in a claim.
    const folded = h.store.readRun(runId);
    if (folded === undefined) throw new Error("no folded run");
    const agentStep = folded.steps[1];
    const attempt = agentStep?.attempts[0];
    const plain = folded.steps[0]?.attempts[0];
    if (agentStep === undefined || attempt === undefined || plain === undefined) {
      throw new Error("the steps were not requested");
    }
    const settledAt = { version: 99, occurredAt: h.clock.now() };
    const withAgent = {
      ...folded,
      steps: [
        {
          ...folded.steps[0],
          attempts: [
            {
              ...plain,
              settled: {
                ...settledAt,
                payload: { runId, seq: 1, attempt: 1, outcome: "done", value: { note: "hello" } },
              },
            },
          ],
        },
        {
          ...agentStep,
          attempts: [
            {
              ...attempt,
              claims: [
                {
                  seq: 2,
                  attempt: 1,
                  slot: "a",
                  claim: 1,
                  output: {
                    value: { label: "bug" },
                    outsideContent: false,
                    ...settledAt,
                  },
                },
              ],
              settled: {
                ...settledAt,
                payload: { runId, seq: 2, attempt: 1, outcome: "done", reply: "Labelled it." },
              },
            },
          ],
        },
      ],
    };
    const service = serviceOn(h);
    const patched = new ScriptedWorkflowService({
      ...serviceOptions(h),
      store: {
        projection: h.store.projection,
        now: () => h.store.now(),
        readRun: () => withAgent as never,
      },
    });

    const plainRead = patched.stepValue(agentReader(), runId, 1);
    const agentRead = patched.stepValue(agentReader(), runId, 2);

    expect(plainRead).toMatchObject({ status: "found", seq: 1, kind: "step" });
    expect(plainRead.status === "found" && JSON.parse(plainRead.text)).toEqual({
      outcome: "done",
      value: { note: "hello" },
    });
    expect(agentRead.status === "found" && JSON.parse(agentRead.text)).toEqual({
      outcome: "done",
      value: { label: "bug" },
      reply: "Labelled it.",
    });
    expect(service.stepValue(agentReader(), runId, 9)).toEqual({
      status: "refused",
      reason: "not-found",
    });
  });

  it("read an answered ask with its choice and no principal", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("asked"), "start-asked");
    expect(
      h.script(runId).ask("ship", { title: "Ship it?", choices: ["Open", "Hold"] }),
    ).toMatchObject({ type: "open" });
    await h.settle(runId);
    h.driver.command({
      kind: "answer",
      runId,
      requestId: scriptedWorkflowQuestionRequestId(runId, 1, 1),
      attempt: 1,
      choice: "Open",
      reason: "Looks fine",
      commandId: "answer-1",
      principal: { kind: "local-user" },
    });
    await h.settle(runId);

    const read = serviceOn(h).stepValue(agentReader(), runId, 1);

    if (read.status !== "found") throw new Error(`the read answered ${read.status}`);
    expect(JSON.parse(read.text)).toEqual({
      outcome: "done",
      closedBy: "answer",
      answer: { choice: "Open", reason: "Looks fine" },
    });
    expect(read.text).not.toContain("local-user");
  });

  it("find no value in a step that has not settled, nor in a run that has not ended", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    const script = h.script(runId);
    script.ask("ship", { title: "Ship it?", choices: ["Open", "Hold"] });
    await h.settle(runId);
    const service = serviceOn(h);

    expect(service.stepValue(agentReader(), runId, 1)).toEqual({
      status: "no-value",
      reason: "not-settled",
    });
    expect(service.runResult(agentReader(), runId)).toEqual({
      status: "no-value",
      reason: "not-ended",
    });

    const finished = await h.start(h.enable("finisher"), "start-finished");
    h.script(finished).finish({ answer: 42 });
    await h.settle(finished);
    const result = service.runResult(agentReader(), finished);
    if (result.status !== "found") throw new Error(`the read answered ${result.status}`);
    expect(result.outcome).toBe("completed");
    expect(JSON.parse(result.text)).toEqual({ outcome: "completed", value: { answer: 42 } });
    // The page counts a run's duration to this moment, so only an ended run has one.
    const summaryOf = (id: string) => {
      const read = service.run(agentReader(), id);
      if (read.status !== "found") throw new Error(`the read answered ${read.status}`);
      return read.run;
    };
    const { endedAt, startedAt } = summaryOf(finished);
    expect(Date.parse(endedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(startedAt));
    expect(summaryOf(runId).endedAt).toBeUndefined();
  });

  it("find nothing of another Project's runs, the same as an unknown run id", async () => {
    const h = newHarness();
    const [runId] = await startRuns(h, 1);
    if (runId === undefined) throw new Error("no run");
    h.script(runId).step("flaky", 1, 1);
    await h.settle(runId);
    const service = serviceOn(h);
    const elsewhere = agentReader(AGENT_BOUNDS, "00000000-0000-4000-8000-0000000000bb");
    const unknown = "00000000-0000-4000-8000-0000000000cc";
    const notFound = { status: "refused", reason: "not-found" };

    expect(service.run(elsewhere, runId)).toEqual(notFound);
    expect(service.step(elsewhere, runId, 1)).toEqual(notFound);
    expect(service.stepValue(elsewhere, runId, 1)).toEqual(notFound);
    expect(service.runResult(elsewhere, runId)).toEqual(notFound);
    expect(service.run(elsewhere, unknown)).toEqual(notFound);
    expect(service.stepValue(elsewhere, unknown, 1)).toEqual(notFound);
    // A person's read and an agent of this Project are unchanged.
    expect(service.run(PERSON, runId).status).toBe("found");
    expect(service.run(agentReader(), runId).status).toBe("found");
  });
});

function stubDefinitions(): ScriptedWorkflowServiceOptions["definitions"] {
  return {
    discover: async () => ({ status: "discovered", workflows: [] }),
    review: async () => ({ status: "no-folder" }),
    validate: async () => ({ status: "refused", reason: "no-folder" }),
    check: async () => ({ status: "refused", reason: "no-folder" }),
    enable: async () => ({ status: "refused", reason: "no-folder" }),
    disable: async () => ({ status: "refused", reason: "not-found" }),
    currentDigest: async () => ({ status: "file-missing" }),
  };
}
