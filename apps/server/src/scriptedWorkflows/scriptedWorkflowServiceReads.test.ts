import { afterEach, describe, expect, it } from "vitest";
import { scriptedWorkflowJsonBytes } from "@octant/contracts/scripted-workflows";
import type { ClientPrincipal } from "../clientPrincipal";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowReader,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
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
  return new ScriptedWorkflowService({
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
  });
}

async function startRuns(h: ScriptedTestHarness, count: number): Promise<string[]> {
  const definitionId = h.enable("triage");
  const runIds: string[] = [];
  for (let index = 0; index < count; index += 1)
    runIds.push(await h.start(definitionId, `start-${index}`));
  return runIds;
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

function stubDefinitions(): ScriptedWorkflowServiceOptions["definitions"] {
  return {
    discover: async () => ({ status: "discovered", workflows: [] }),
    review: async () => ({ status: "no-folder" }),
    validate: async () => ({ status: "refused", reason: "no-folder" }),
    enable: async () => ({ status: "refused", reason: "no-folder" }),
    disable: async () => ({ status: "refused", reason: "not-found" }),
    currentDigest: async () => ({ status: "file-missing" }),
  };
}
