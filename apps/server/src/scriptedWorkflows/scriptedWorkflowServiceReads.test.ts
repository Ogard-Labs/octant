import { afterEach, describe, expect, it } from "vitest";
import { scriptedWorkflowJsonBytes } from "@octant/contracts/scripted-workflows";
import type { ClientPrincipal } from "../clientPrincipal";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowAgentCaller,
  type ScriptedWorkflowReadBounds,
  type ScriptedWorkflowReader,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
import { scriptedWorkflowQuestionRequestId } from "./scriptedWorkflowWait";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";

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
