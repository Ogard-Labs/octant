import { afterEach, describe, expect, it } from "vitest";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import { lowerScriptedWorkflowLevel } from "@octant/domain/scripted-workflow-policy";
import { WORKFLOWS_TOOL_NAME } from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import type { ExternalContentIngestionResult } from "../context/externalContentIngestionStore";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
import {
  createScriptedWorkflowTools,
  pageScriptedWorkflowText,
  refuseScriptedWorkflowToolInHostScope,
  scriptedWorkflowLevelOfCodeAccess,
  scriptedWorkflowLevelOfFolderThreadAccess,
  scriptedWorkflowToolOffered,
  scriptedWorkflowToolRefusal,
  type ScriptedWorkflowToolSource,
} from "./scriptedWorkflowTools";
import { DIGEST, PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import type { ScriptedWorkflowDiscovery } from "./scriptedWorkflowDefinitions";

/*
 * The agent's `octant_workflows` tool, driven through the platform handler,
 * the server port and a real workflow service over the layer A test host, so
 * each call passes every layer a provider's call does.
 */

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

const THREAD_ID = "a1000000-0000-4000-8000-000000000001";
const OTHER_THREAD_ID = "a1000000-0000-4000-8000-000000000002";
const OTHER_PROJECT_ID = "6a0c2f1e-3b4d-4e5f-8a6b-7c8d9e0f1a2c";

type Check = Awaited<ReturnType<ScriptedWorkflowServiceOptions["definitions"]["check"]>>;

interface TurnState {
  requested: ScriptedWorkflowLevel;
  grant: ScriptedWorkflowLevel;
  plan: boolean;
  strict: boolean;
  full: boolean;
  exists: boolean;
  allowed: boolean;
  on: boolean;
  supported: boolean;
  answer: () => "approved" | "denied";
  /** Runs while the person is deciding. */
  whileAsking: () => void;
  asked: string[];
  discovered: ScriptedWorkflowDiscovery;
  check: Check;
}

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function newState(): TurnState {
  return {
    requested: "full-access",
    grant: "full-access",
    plan: false,
    strict: false,
    full: true,
    exists: true,
    allowed: true,
    on: true,
    supported: true,
    answer: () => "approved",
    whileAsking: () => undefined,
    asked: [],
    discovered: { status: "discovered", workflows: [] },
    check: { status: "refused", reason: "file-missing" },
  };
}

function recorded(): ExternalContentIngestionResult {
  return { kind: "recorded", taint: { externalContentIngested: true, ingestedSources: [] } };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw new Error("the answer is not an object");
  return Object.fromEntries(Object.entries(value));
}

interface Rig {
  readonly h: ScriptedTestHarness;
  readonly state: TurnState;
  readonly service: ScriptedWorkflowService;
  readonly source: ScriptedWorkflowToolSource;
  readonly tools: AppManagedToolSet;
  readonly marks: Array<{ readonly source: unknown }>;
  call(input: Record<string, unknown>): Promise<{
    readonly result: Record<string, unknown>;
    readonly isError: boolean;
  }>;
}

function rig(
  options: {
    readonly threadId?: string;
    readonly projectId?: string;
    readonly hostRun?: boolean;
    readonly state?: TurnState;
    readonly h?: ScriptedTestHarness;
  } = {},
): Rig {
  const h = options.h ?? newHarness();
  const state = options.state ?? newState();
  const threadId = options.threadId ?? THREAD_ID;
  const refuse = (): never => {
    throw new Error("the tool reads no such definition");
  };
  const service = new ScriptedWorkflowService({
    store: h.store,
    driver: h.driver,
    definitions: {
      discover: async () => state.discovered,
      check: async () => state.check,
      currentDigest: async () => ({ status: "read", digest: DIGEST }),
      review: refuse,
      validate: refuse,
      enable: refuse,
      disable: refuse,
    },
    facts: {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => undefined,
      offeredModelIds: () => undefined,
      readThread: () => undefined,
    },
    windowHoldsProject: () => true,
    switchedOn: () => state.on,
  });
  const source: ScriptedWorkflowToolSource = {
    service,
    switchedOn: () => state.on,
    platformSupported: () => state.supported,
  };
  const marks: Array<{ readonly source: unknown }> = [];
  const tools = createScriptedWorkflowTools({
    source,
    turn: {
      hostRun: options.hostRun ?? false,
      caller: {
        threadId,
        projectId: options.projectId ?? PROJECT_ID,
        liveLevel: () =>
          state.exists ? lowerScriptedWorkflowLevel(state.requested, state.grant) : undefined,
        inPlan: () => state.plan,
        fullAccess: () => state.full,
        strict: () => state.strict,
        threadExists: () => state.exists,
        allowed: () => state.allowed,
      },
      confirm: async (summary) => {
        state.asked.push(summary);
        state.whileAsking();
        return state.answer();
      },
    },
    context: {
      mode: "code",
      inPlan: () => state.plan,
      fullAccess: () => state.full,
      strict: () => state.strict,
      allowed: () => state.allowed,
    },
    threadId,
    recordExternalContentIngestion: (mark) => {
      marks.push({ source: mark.provenance });
      return recorded();
    },
    uuid: () => crypto.randomUUID(),
  });
  return {
    h,
    state,
    service,
    source,
    tools,
    marks,
    call: async (input) => {
      const outcome = await tools.execute({
        name: WORKFLOWS_TOOL_NAME,
        inputJson: JSON.stringify(input),
      });
      return { result: asRecord(outcome.result), isError: outcome.isError === true };
    },
  };
}

/** A run a person started, with one settled step and the result it ended with. */
async function endedRun(h: ScriptedTestHarness, name: string, step: unknown, result: unknown) {
  const runId = await h.start(h.enable(name), `start-${name}`);
  const script = h.script(runId);
  script.step("read-it", step, null);
  script.finish(result);
  await h.settle(runId);
  return runId;
}

describe("the workflows tool", () => {
  it("starts only an enabled workflow of its own Project at or below its level", async () => {
    const r = rig();
    const definitionId = r.h.enable("triage", "auto");

    const unknown = await r.call({ operation: "start", workflow: "nope", key: "k-1" });
    expect(unknown).toMatchObject({ isError: true, result: { error: "not-enabled" } });

    r.state.requested = "ask-first";
    const tooLow = await r.call({ operation: "start", workflow: "triage", key: "k-2" });
    expect(tooLow).toMatchObject({ isError: true, result: { error: "level-exceeds-thread" } });

    r.state.requested = "auto";
    const started = await r.call({ operation: "start", workflow: "triage", key: "k-3" });
    expect(started.isError).toBe(false);
    expect(started.result).toMatchObject({ repeated: false });
    expect(r.h.store.projection.runIds()).toEqual([started.result["runId"]]);

    r.h.disable(definitionId);
    const disabled = await r.call({ operation: "start", workflow: "triage", key: "k-4" });
    expect(disabled).toMatchObject({ isError: true, result: { error: "not-enabled" } });
  });

  it("needs a key, and returns the same run for the same key", async () => {
    const r = rig();
    r.h.enable("triage", "auto");

    const keyless = await r.call({ operation: "start", workflow: "triage" });
    expect(keyless).toMatchObject({ isError: true, result: { error: "invalid-input" } });

    const first = await r.call({
      operation: "start",
      workflow: "triage",
      key: "same",
      input: { n: 1 },
    });
    const again = await r.call({
      operation: "start",
      workflow: "triage",
      key: "same",
      input: { n: 1 },
    });
    expect(again.result).toEqual({ runId: first.result["runId"], repeated: true });

    const other = await r.call({
      operation: "start",
      workflow: "triage",
      key: "same",
      input: { n: 2 },
    });
    expect(other).toMatchObject({ isError: true, result: { error: "key-reused" } });
  });

  it("treats an absent input as the null the worker reads", async () => {
    const r = rig();
    r.h.enable("triage", "auto");

    const without = await r.call({ operation: "start", workflow: "triage", key: "empty" });
    const explicit = await r.call({
      operation: "start",
      workflow: "triage",
      key: "empty",
      input: null,
    });

    expect(explicit.result).toEqual({ runId: without.result["runId"], repeated: true });
  });

  it("offers only reads and validate in Plan, and journals nothing for a refused write", async () => {
    const r = rig();
    const runId = await endedRun(r.h, "triage", { a: 1 }, { done: true });
    r.state.plan = true;
    r.state.check = {
      status: "valid",
      callSites: { agent: 1, command: 0, ask: 0, wait: 0, start: 0 },
      models: [],
      declarationBytes: 12,
      input: false,
      output: true,
    };
    const eventsBefore = r.h.names(runId).length;

    for (const input of [
      { operation: "list" },
      { operation: "runs" },
      { operation: "run", runId },
      { operation: "step", runId, seq: 1 },
      { operation: "result", runId },
      { operation: "validate", file: "triage" },
    ]) {
      expect(await r.call(input)).toMatchObject({ isError: false });
    }
    for (const input of [
      { operation: "start", workflow: "triage", key: "k" },
      { operation: "signal", runId, waitId: "1:1", signalId: "s", value: 1 },
      { operation: "cancel", runId },
    ]) {
      expect(await r.call(input)).toMatchObject({
        isError: true,
        result: { error: "plan-mode-read-only" },
      });
    }
    expect(r.h.names(runId)).toHaveLength(eventsBefore);
    expect(r.h.store.projection.runIds()).toEqual([runId]);
  });

  describe("under Strict below Full access", () => {
    function strictRig() {
      const r = rig();
      r.state.strict = true;
      r.state.full = false;
      r.h.enable("triage", "auto");
      return r;
    }

    it("asks once before a start, naming the revision and the input's digest", async () => {
      const r = strictRig();

      const started = await r.call({
        operation: "start",
        workflow: "triage",
        key: "k",
        input: { n: 1 },
      });

      expect(started.isError).toBe(false);
      expect(r.state.asked).toHaveLength(1);
      expect(r.state.asked[0]).toMatch(/"triage" \(revision [0-9a-f-]+\) with input sha256:/);
    });

    it("refuses a start the person declined, and asks nothing at Full access", async () => {
      const r = strictRig();
      r.state.answer = () => "denied";
      const declined = await r.call({ operation: "start", workflow: "triage", key: "k" });
      expect(declined).toMatchObject({
        isError: true,
        result: { error: "confirmation-declined" },
      });
      expect(r.h.store.projection.runIds()).toEqual([]);

      r.state.full = true;
      r.state.asked.length = 0;
      const started = await r.call({ operation: "start", workflow: "triage", key: "k2" });
      expect(started.isError).toBe(false);
      expect(r.state.asked).toEqual([]);
    });

    it("refuses a start approved after the thread was put in Plan or narrowed during the ask", async () => {
      const inPlan = strictRig();
      inPlan.state.whileAsking = () => {
        inPlan.state.plan = true;
      };
      expect(await inPlan.call({ operation: "start", workflow: "triage", key: "p" })).toMatchObject(
        { isError: true, result: { error: "plan-mode-read-only" } },
      );
      expect(inPlan.h.store.projection.runIds()).toEqual([]);

      const narrowed = strictRig();
      narrowed.state.whileAsking = () => {
        narrowed.state.grant = "ask-first";
      };
      expect(
        await narrowed.call({ operation: "start", workflow: "triage", key: "n" }),
      ).toMatchObject({ isError: true, result: { error: "level-exceeds-thread" } });
      expect(narrowed.h.store.projection.runIds()).toEqual([]);
    });
  });

  it("cancels and signals only runs its thread owns, at or below that run's level", async () => {
    const r = rig();
    r.state.requested = "auto";
    r.h.enable("mine", "auto");
    const mine = await r.call({ operation: "start", workflow: "mine", key: "k-mine" });
    const runId = String(mine.result["runId"]);

    // Another thread's run, started under the same Project.
    const stranger = rig({ h: r.h, threadId: OTHER_THREAD_ID });
    const theirs = await stranger.call({ operation: "start", workflow: "mine", key: "k-theirs" });
    const theirRunId = String(theirs.result["runId"]);
    expect(
      await r.call({ operation: "cancel", runId: theirRunId, reason: "not mine" }),
    ).toMatchObject({ isError: true, result: { error: "not-owned-by-thread" } });

    // A run of another Project is not found, never confirmed to exist.
    const outsider = rig({ h: r.h, projectId: OTHER_PROJECT_ID });
    expect(await outsider.call({ operation: "cancel", runId })).toMatchObject({
      isError: true,
      result: { error: "not-found" },
    });

    // A signal above the thread's live level.
    r.state.requested = "ask-first";
    expect(
      await r.call({ operation: "signal", runId, waitId: "1:1", signalId: "s-1", value: 1 }),
    ).toMatchObject({ isError: true, result: { error: "level-exceeds-thread" } });

    r.state.requested = "auto";
    const cancelled = await r.call({ operation: "cancel", runId, reason: "no longer needed" });
    expect(cancelled).toEqual({ result: { cancelled: true }, isError: false });
    expect(
      r.h.store.projection.runEvents(runId).find((event) => event.name === "cancel-requested")
        ?.payload,
    ).toMatchObject({ cause: "agent", reason: "no longer needed" });
  });

  it("lets a thread a running workflow created read and validate but refuses its writes", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("looker"), "start-looker");
    h.receiver.plan({ endsWith: { kind: "completed" }, reply: "Done." });
    h.script(runId).agent("look", { brief: "Look." });
    await h.settle(runId);
    const stepThreadId = h.store.projection.link(
      scriptedWorkflowThreadLinkId(runId, 1, 1),
    )?.workflowLinkedThreadId;
    if (stepThreadId === undefined) throw new Error("the agent step has no thread");
    const r = rig({ h, threadId: stepThreadId });
    r.state.check = {
      status: "valid",
      callSites: { agent: 1, command: 0, ask: 0, wait: 0, start: 0 },
      models: [],
      declarationBytes: 2,
      input: false,
      output: false,
    };
    h.enable("triage", "auto");

    for (const input of [
      { operation: "list" },
      { operation: "runs" },
      { operation: "run", runId },
      { operation: "validate", file: "looker" },
    ]) {
      expect(await r.call(input)).toMatchObject({ isError: false });
    }
    for (const input of [
      { operation: "start", workflow: "triage", key: "from-step" },
      { operation: "cancel", runId },
    ]) {
      expect(await r.call(input)).toMatchObject({
        isError: true,
        result: { error: "from-workflow-step" },
      });
    }
  });

  describe("validate", () => {
    it("returns diagnostics without source, and call sites and models for a valid file", async () => {
      const r = rig();
      r.state.check = {
        status: "refused",
        reason: "invalid",
        message: "Line 3: run is not a function.",
      };
      const invalid = await r.call({ operation: "validate", file: ".octant/workflows/triage.ts" });
      expect(invalid).toEqual({
        isError: false,
        result: {
          valid: false,
          workflow: "triage",
          reason: "invalid",
          message: "Line 3: run is not a function.",
        },
      });

      r.state.check = {
        status: "valid",
        callSites: { agent: 2, command: 1, ask: 1, wait: 0, start: 0 },
        models: ["fast"],
        declarationBytes: 80,
        input: true,
        output: false,
      };
      const valid = await r.call({ operation: "validate", file: "triage.ts" });
      expect(valid.result).toEqual({
        valid: true,
        workflow: "triage",
        callSites: { agent: 2, command: 1, ask: 1, wait: 0, start: 0 },
        models: ["fast"],
        declarationBytes: 80,
        input: true,
        output: false,
      });
    });

    it("refuses a file that is not a workflow name, and a runtime that is unavailable", async () => {
      const r = rig();
      for (const file of ["other/x.ts", "../x.ts", "Bad Name", ".octant/workflows/a/b.ts"]) {
        expect(await r.call({ operation: "validate", file })).toMatchObject({
          isError: true,
          result: { error: "invalid-input" },
        });
      }
      r.state.check = { status: "refused", reason: "runtime-unavailable" };
      expect(await r.call({ operation: "validate", file: "triage" })).toMatchObject({
        isError: true,
        result: { error: "runtime-unavailable" },
      });
    });
  });

  describe("paging", () => {
    it("pages list by its cursor, twenty at a time", async () => {
      const r = rig();
      r.state.discovered = {
        status: "discovered",
        workflows: Array.from({ length: 45 }, (_, index) => ({
          name: `flow-${String(index).padStart(2, "0")}`,
          status: "read" as const,
          digest: DIGEST,
          bytes: 10,
          state: "needs-review" as const,
        })),
      };
      const sizes: number[] = [];
      const names: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await r.call({
          operation: "list",
          ...(cursor === undefined ? {} : { cursor }),
        });
        expect(page.isError).toBe(false);
        const workflows = page.result["workflows"];
        if (!Array.isArray(workflows)) throw new Error("no workflows");
        sizes.push(workflows.length);
        for (const item of workflows) {
          names.push(String(asRecord(item)["name"]));
          // Only the file's status: no digest, no ids.
          expect(asRecord(item)["file"]).toBe("present");
        }
        cursor = typeof page.result["next"] === "string" ? page.result["next"] : undefined;
      } while (cursor !== undefined);

      expect(sizes).toEqual([20, 20, 5]);
      expect(new Set(names).size).toBe(45);
    });

    it("pages a step value and run result over one answer by offset and the pages join to the whole text", async () => {
      const r = rig();
      // About 48 KB of text: over one answer, under the 64 KiB value bound.
      const big = `${"é".repeat(10_000)}${"😀".repeat(2_000)}${"x".repeat(20_000)}`;
      const runId = await endedRun(r.h, "big", { big }, { big });

      for (const input of [
        { operation: "step", runId, seq: 1 },
        { operation: "result", runId },
      ]) {
        let text = "";
        let offset = 0;
        let pages = 0;
        let length = -1;
        for (;;) {
          const page = await r.call({ ...input, offset });
          expect(page.isError).toBe(false);
          expect(
            new TextEncoder().encode(JSON.stringify(page.result)).byteLength,
          ).toBeLessThanOrEqual(32 * 1024);
          expect(page.result["offset"]).toBe(offset);
          text += String(page.result["text"]);
          length = Number(page.result["length"]);
          pages += 1;
          if (typeof page.result["nextOffset"] !== "number") break;
          expect(page.result["nextOffset"]).toBeGreaterThan(offset);
          offset = page.result["nextOffset"];
        }
        expect(pages).toBeGreaterThan(1);
        expect(text.length).toBe(length);
        expect(JSON.parse(text)).toMatchObject(
          input.operation === "step"
            ? { outcome: "done", value: { big } }
            : { outcome: "completed", value: { big } },
        );
      }
    });

    it("refuses an offset outside the text or inside a surrogate pair", async () => {
      const r = rig();
      const runId = await endedRun(r.h, "pairs", { smile: "😀" }, { smile: "😀" });
      const whole = await r.call({ operation: "result", runId });
      const text = String(whole.result["text"]);
      const inside = text.indexOf("😀") + 1;

      for (const offset of [inside, text.length + 1]) {
        expect(await r.call({ operation: "result", runId, offset })).toMatchObject({
          isError: true,
          result: { error: "bad-offset" },
        });
      }
      expect(await r.call({ operation: "result", runId, offset: text.length })).toMatchObject({
        isError: false,
        result: { text: "" },
      });
    });

    it("never ends a page inside a surrogate pair and always advances", () => {
      const text = "😀".repeat(10);
      let offset = 0;
      const seen: string[] = [];
      while (true) {
        // Room for three code units: a pair and one more half, which must not be cut.
        const page = pageScriptedWorkflowText(text, offset, (slice) => slice.length <= 3);
        if (page.status !== "page") throw new Error("bad offset");
        expect(page.slice.length % 2).toBe(0);
        seen.push(page.slice);
        if (page.nextOffset === undefined) break;
        expect(page.nextOffset).toBeGreaterThan(offset);
        offset = page.nextOffset;
      }
      expect(seen.join("")).toBe(text);
      // A page that cannot fit even one code point still takes one, so paging advances.
      expect(pageScriptedWorkflowText(text, 0, () => false)).toMatchObject({
        status: "page",
        slice: "😀",
        nextOffset: 2,
      });
    });

    it("answers no value for a step that has not settled and a run that has not ended", async () => {
      const r = rig();
      const runId = await r.h.start(r.h.enable("quiet"), "start-quiet");
      expect(await r.call({ operation: "result", runId })).toMatchObject({
        isError: true,
        result: { error: "no-value" },
      });
      expect(await r.call({ operation: "step", runId, seq: 1 })).toMatchObject({
        isError: true,
        result: { error: "not-found" },
      });
    });
  });

  it("marks the reading thread for run, step and result and not for list, runs and validate", async () => {
    const r = rig();
    const runId = await endedRun(r.h, "triage", { a: 1 }, { done: true });
    r.state.check = {
      status: "valid",
      callSites: { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
      models: [],
      declarationBytes: 2,
      input: false,
      output: false,
    };

    for (const input of [
      { operation: "list" },
      { operation: "runs" },
      { operation: "validate", file: "triage" },
      { operation: "help" },
    ]) {
      await r.call(input);
    }
    expect(r.marks).toHaveLength(0);

    for (const input of [
      { operation: "run", runId },
      { operation: "step", runId, seq: 1 },
      { operation: "result", runId },
    ]) {
      await r.call(input);
    }
    expect(r.marks).toHaveLength(3);
  });

  it("refuses a direct call in the host's own scope and offers the tool nowhere there", async () => {
    const hostRig = rig({ hostRun: true });
    hostRig.h.enable("triage", "auto");
    const runId = "00000000-0000-4000-8000-0000000000ff";
    for (const input of [
      { operation: "list" },
      { operation: "validate", file: "triage" },
      { operation: "start", workflow: "triage", key: "k" },
      { operation: "runs" },
      { operation: "run", runId },
      { operation: "step", runId, seq: 1 },
      { operation: "result", runId },
      { operation: "signal", runId, waitId: "1:1", signalId: "s", value: 1 },
      { operation: "cancel", runId },
    ]) {
      expect(await hostRig.call(input)).toMatchObject({
        isError: true,
        result: { error: "host-scope" },
      });
    }

    const other = combineAppManagedToolSets({
      definitions: [{ name: "octant_terminal", inputSchema: { type: "object" } }],
      execute: async () => ({ result: { from: "terminal" }, isError: false }),
    });
    const direct = refuseScriptedWorkflowToolInHostScope(other, true);
    expect(await direct.execute({ name: WORKFLOWS_TOOL_NAME, inputJson: "{}" })).toMatchObject({
      isError: true,
      result: { error: "host-scope" },
    });
    expect(await direct.execute({ name: "octant_terminal", inputJson: "{}" })).toEqual({
      result: { from: "terminal" },
      isError: false,
    });
    const combined = combineAppManagedToolSets(refuseScriptedWorkflowToolInHostScope(other, true));
    expect(await combined.execute({ name: WORKFLOWS_TOOL_NAME, inputJson: "{}" })).toMatchObject({
      isError: true,
      result: { error: "host-scope" },
    });
    expect(await combined.execute({ name: "octant_terminal", inputJson: "{}" })).toEqual({
      result: { from: "terminal" },
      isError: false,
    });
    expect(await combined.execute({ name: "octant_other", inputJson: "{}" })).toEqual({
      result: { error: "tool-unavailable" },
      isError: true,
    });
    expect(refuseScriptedWorkflowToolInHostScope(other, false)).toBe(other);

    const r = rig();
    const person = { hostRun: false, restrictedDevice: false };
    expect(scriptedWorkflowToolOffered(r.source, person)).toBe(true);
    expect(scriptedWorkflowToolOffered(undefined, person)).toBe(false);
    expect(scriptedWorkflowToolOffered(r.source, { ...person, hostRun: true })).toBe(false);
    expect(scriptedWorkflowToolOffered(r.source, { ...person, restrictedDevice: true })).toBe(
      false,
    );
    r.state.on = false;
    expect(scriptedWorkflowToolOffered(r.source, person)).toBe(false);
    r.state.on = true;
    r.state.supported = false;
    expect(scriptedWorkflowToolOffered(r.source, person)).toBe(false);
  });

  it("refuses a call after Workflows is switched off or on an unsupported platform, by name", async () => {
    const r = rig();
    r.state.on = false;
    expect(await r.call({ operation: "list" })).toMatchObject({
      isError: true,
      result: { error: "workflows-off" },
    });
    r.state.on = true;
    r.state.supported = false;
    expect(await r.call({ operation: "runs" })).toMatchObject({
      isError: true,
      result: { error: "unsupported-platform" },
    });
  });

  it("answers a run of another Project as not found on every read", async () => {
    const h = newHarness();
    const runId = await endedRun(h, "triage", { a: 1 }, { done: true });
    const outsider = rig({ h, projectId: OTHER_PROJECT_ID });
    for (const input of [
      { operation: "run", runId },
      { operation: "step", runId, seq: 1 },
      { operation: "result", runId },
    ]) {
      expect(await outsider.call(input)).toMatchObject({
        isError: true,
        result: { error: "not-found" },
      });
    }
  });

  it("answers help, and maps the service's words to the tool's", async () => {
    const r = rig();
    expect((await r.call({ operation: "help" })).result["tool"]).toBe(WORKFLOWS_TOOL_NAME);
    expect(
      ["plan-mode", "not-owned", "ended", "changed-since-review"].map(
        (reason) => scriptedWorkflowToolRefusal(reason).error,
      ),
    ).toEqual(["plan-mode-read-only", "not-owned-by-thread", "run-ended", "needs-review"]);
    expect(scriptedWorkflowToolRefusal("revision-changed").error).toBe("revision-changed");
  });
});

describe("the level an agent's thread holds", () => {
  it("maps a Work access and a Code posture to a workflow level, and Plan or none to no level", () => {
    expect(scriptedWorkflowLevelOfFolderThreadAccess("auto")).toBe("auto");
    expect(scriptedWorkflowLevelOfFolderThreadAccess("auto-accept-edits")).toBe(
      "auto-accept-edits",
    );
    expect(scriptedWorkflowLevelOfFolderThreadAccess("plan")).toBeUndefined();
    expect(scriptedWorkflowLevelOfFolderThreadAccess(undefined)).toBeUndefined();
    expect(scriptedWorkflowLevelOfCodeAccess({ executionPolicy: "full-access" })).toBe(
      "full-access",
    );
    expect(scriptedWorkflowLevelOfCodeAccess({ executionPolicy: "auto-accept-edits" })).toBe(
      "auto-accept-edits",
    );
    expect(
      scriptedWorkflowLevelOfCodeAccess({ executionPolicy: "approval-gated", autoApprove: true }),
    ).toBe("auto");
    expect(
      scriptedWorkflowLevelOfCodeAccess({ executionPolicy: "approval-gated", autoApprove: false }),
    ).toBe("ask-first");
    expect(scriptedWorkflowLevelOfCodeAccess({ executionPolicy: "plan" })).toBeUndefined();
    expect(scriptedWorkflowLevelOfCodeAccess(undefined)).toBeUndefined();
  });
});
