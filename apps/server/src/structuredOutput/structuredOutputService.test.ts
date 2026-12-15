import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { scriptedWorkflowThreadLinkId } from "../scriptedWorkflows/scriptedWorkflowEventStore";
import { redactScriptedWorkflowValue } from "../scriptedWorkflows/scriptedWorkflowRedaction";
import {
  heldReply,
  RealWorkflowHost,
  submitOutput,
} from "../scriptedWorkflows/scriptedWorkflowRealHost.test-support";
import { WorkTurnService } from "../work/workTurnService";
import {
  StructuredOutputStore,
  createStructuredOutputHostPort,
  type OwnedOutputAdmission,
  type StructuredOutputOwner,
} from "./structuredOutputService";

const THREAD = "thread-1";
const SCHEMA = {
  type: "object",
  properties: { verdict: { enum: ["ship", "hold"] } },
  required: ["verdict"],
} as const;

function owner(
  key: string,
  options: {
    readonly turnId?: string;
    readonly admit?: (value: unknown) => OwnedOutputAdmission;
    readonly redact?: StructuredOutputOwner["redact"];
    readonly maxValueBytes?: number;
  } = {},
): StructuredOutputOwner & { readonly admitted: Array<unknown> } {
  const admitted: Array<unknown> = [];
  return {
    key,
    turnId: options.turnId ?? `turn-${key}`,
    redact: options.redact ?? ((value) => ({ status: "redacted", value, withheld: false })),
    maxValueBytes: options.maxValueBytes ?? 60 * 1024,
    admit: (value) => {
      const answer = options.admit?.(value) ?? "accepted";
      if (answer === "accepted") admitted.push(value);
      return answer;
    },
    admitted,
  };
}

async function submit(
  store: StructuredOutputStore,
  turnId: string,
  value: unknown,
): Promise<unknown> {
  const port = createStructuredOutputHostPort(THREAD, store, { turnId });
  if (port === undefined) return "no-tool";
  return port.submit(JSON.stringify(value));
}

describe("StructuredOutputStore holds", () => {
  it("another writer cannot replace or clear a held expectation", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    expect(store.hold(THREAD, claim, SCHEMA)).toBe("held");

    store.expect(THREAD, { type: "string" });
    store.clear(THREAD);
    store.restore(THREAD, undefined);
    store.restore(THREAD, { schema: { type: "string" } });

    expect(store.isHeld(THREAD)).toBe(true);
    expect(store.hasExpectedSchema(THREAD)).toBe(false);
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toEqual({
      status: "submitted",
      value: { verdict: "ship" },
    });
    expect(claim.admitted).toEqual([{ verdict: "ship" }]);
  });

  it("holding again for the same claim succeeds, and another claim or an ordinary expectation is busy", () => {
    const store = new StructuredOutputStore();
    expect(store.hold(THREAD, owner("a"), SCHEMA)).toBe("held");
    expect(store.hold(THREAD, owner("a"), SCHEMA)).toBe("held");
    expect(store.hold(THREAD, owner("b"), SCHEMA)).toBe("busy");

    const other = new StructuredOutputStore();
    other.expect(THREAD, SCHEMA);
    expect(other.hold(THREAD, owner("a"), SCHEMA)).toBe("busy");
  });

  it("an append failure answers not recorded and stores nothing, and the agent may submit again", async () => {
    const store = new StructuredOutputStore();
    let failing = true;
    const claim = owner("a", { admit: () => (failing ? "not-recorded" : "accepted") });
    store.hold(THREAD, claim, SCHEMA);

    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "rejected",
      error: "not-recorded",
    });
    expect(store.read(THREAD)).toBeUndefined();
    expect(claim.admitted).toEqual([]);

    failing = false;
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "submitted",
    });
    expect(claim.admitted).toEqual([{ verdict: "ship" }]);
  });

  it("refuses output the owner's journal refuses as expired or already accepted", async () => {
    const store = new StructuredOutputStore();
    let answer: OwnedOutputAdmission = "expired";
    const claim = owner("a", { admit: () => answer });
    store.hold(THREAD, claim, SCHEMA);

    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "rejected",
      error: "expired",
    });
    answer = "already-accepted";
    expect(await submit(store, claim.turnId, { verdict: "hold" })).toMatchObject({
      status: "rejected",
      error: "already-accepted",
    });
    expect(store.read(THREAD)).toBeUndefined();
  });

  it("validates the redacted value and says a secret was withheld", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a", {
      redact: (value) => ({
        status: "redacted",
        value: JSON.parse(JSON.stringify(value).replaceAll("ship", "[withheld]")),
        withheld: JSON.stringify(value).includes("ship"),
      }),
    });
    store.hold(THREAD, claim, SCHEMA);

    const refused = await submit(store, claim.turnId, { verdict: "ship" });
    expect(refused).toMatchObject({ status: "rejected", error: "schema-validation-failed" });
    expect(JSON.stringify(refused)).toContain("secret in it was withheld");
    expect(store.lastErrors(THREAD, claim.key)?.length).toBeGreaterThan(0);
    expect(claim.admitted).toEqual([]);

    expect(await submit(store, claim.turnId, { verdict: "hold" })).toMatchObject({
      status: "submitted",
      value: { verdict: "hold" },
    });
  });

  it("refuses a value whose keys would hold a secret, and one over the owner's size", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a", {
      maxValueBytes: 40,
      redact: (value) =>
        JSON.stringify(value).includes("token")
          ? { status: "refused", code: "secret-in-key", message: "A key holds a secret." }
          : { status: "redacted", value, withheld: false },
    });
    store.hold(THREAD, claim, { type: "object" });

    expect(await submit(store, claim.turnId, { token: "x" })).toMatchObject({
      status: "rejected",
      error: "secret-in-key",
    });
    expect(await submit(store, claim.turnId, { verdict: "x".repeat(60) })).toMatchObject({
      status: "rejected",
      error: "output-too-large",
    });
    expect(claim.admitted).toEqual([]);
  });

  it("refuses output whose required field sits only under a __proto__ key, as the raw value would be refused", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a", { redact: redactScriptedWorkflowValue });
    store.hold(THREAD, claim, SCHEMA);
    const port = createStructuredOutputHostPort(THREAD, store, { turnId: claim.turnId });

    expect(await port?.submit('{"__proto__":{"verdict":"ship"}}')).toMatchObject({
      status: "rejected",
      error: "schema-validation-failed",
    });
    expect(claim.admitted).toEqual([]);
  });

  it("a port bound to a claim never fills an expectation a later writer installed", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    store.hold(THREAD, claim, SCHEMA);
    const port = createStructuredOutputHostPort(THREAD, store, { turnId: claim.turnId });

    store.release(THREAD, claim.key);
    store.expect(THREAD, SCHEMA);

    expect(await port?.submit(JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "rejected",
      error: "stale-output",
    });
    expect(store.read(THREAD)?.output).toBeUndefined();
  });

  it("after release a stale submission is refused and other writers work again", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    store.hold(THREAD, claim, SCHEMA);
    store.release(THREAD, owner("b").key);
    expect(store.isHeld(THREAD)).toBe(true);

    store.release(THREAD, claim.key);
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toBe("no-tool");

    store.expect(THREAD, SCHEMA);
    expect(store.submit(THREAD, JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "accepted",
    });
    expect(store.hold(THREAD, owner("b"), SCHEMA)).toBe("busy");
  });

  it("offers no tool to another turn while a claim holds the thread", async () => {
    const store = new StructuredOutputStore();
    store.hold(THREAD, owner("a", { turnId: "turn-a" }), SCHEMA);

    expect(createStructuredOutputHostPort(THREAD, store, { turnId: "turn-b" })).toBeUndefined();
    expect(createStructuredOutputHostPort(THREAD, store)).toBeUndefined();
    expect(store.submit(THREAD, JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "rejected",
    });
  });

  it("existing writers behave as before on targets nobody holds", async () => {
    const store = new StructuredOutputStore({ clock: () => "2026-12-14T00:00:00.000Z" });
    store.expect(THREAD, SCHEMA);
    const waited = store.waitForOutput(THREAD, 1_000);
    const port = createStructuredOutputHostPort(THREAD, store, { turnId: "any-turn" });

    expect(await port?.submit(JSON.stringify({ verdict: "hold" }))).toEqual({
      status: "submitted",
      value: { verdict: "hold" },
    });
    expect(await waited).toEqual({ submitted: true, output: { verdict: "hold" } });
    store.clear(THREAD);
    expect(store.hasExpectedSchema(THREAD)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Owned holds across restarts, through the real host

const BRIEF = "[fx:owned-hold] Label the report.";
const LABEL_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};
const LAUNCH_ACCEPTED_EVENT = "scripted-workflow-run-launch-accepted@1";

const realHosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of realHosts.splice(0)) await host.close();
});

function threadOf(host: RealWorkflowHost, runId: string, attempt: number): string {
  const link = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, attempt));
  if (link === undefined) throw new Error(`attempt ${attempt} never linked a thread`);
  return link.workflowLinkedThreadId;
}

/**
 * A person's Run again on the first attempt, whose claim still has no evidence
 * and, when `withOutput`, an output the agent already submitted. The store holds
 * that claim's expectation only in this process, so a restart must hold it again.
 */
async function runAgainWithClaimAwaitingEvidence(withOutput: boolean) {
  const host = await RealWorkflowHost.create();
  realHosts.push(host);
  await host.start();
  // The workflow's write of the evidence never lands here, so the claim has none when the person acts.
  const original = Journal.prototype.append;
  vi.spyOn(Journal.prototype, "append").mockImplementation(
    function (this: Journal, input, options) {
      if (JSON.stringify(input).includes(`"eventName":"${LAUNCH_ACCEPTED_EVENT}"`)) {
        // As if another writer always got there first: the driver reads again and finds nothing recorded.
        throw new ConcurrencyConflict({
          aggregateType: "scripted-workflow-run",
          aggregateId: "any",
          expectedVersion: 0,
          actualVersion: 1,
        });
      }
      return original.call(this, input, options);
    },
  );
  const held = heldReply();
  let firstTurns = 0;
  host.provider.respond = (request) => {
    if (request.toolResults.length > 0) return held.reply;
    firstTurns += 1;
    return withOutput && firstTurns === 1 ? submitOutput({ label: "bug" }) : held.reply;
  };
  const runId = await host.startRun(host.enable());
  host.script(runId).agent("triage", { brief: BRIEF, output: LABEL_SCHEMA });
  await vi.waitFor(
    () => {
      const claim = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
      expect(host.provider.requestsMarked(BRIEF)).toHaveLength(withOutput ? 2 : 1);
      expect(claim?.output !== undefined).toBe(withOutput);
    },
    { timeout: 20_000, interval: 50 },
  );
  const first = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
  expect(first?.accepted).toBeUndefined();

  const paused = host.engine.store.readRun(runId);
  if (paused === undefined) throw new Error("the run is gone");
  // Only the pause is written by the test: no real turn leaves a launch uncertain.
  host.engine.store.appendRun(paused, [
    {
      name: "paused",
      payload: {
        reason: "unknown-outcome",
        seq: 1,
        attempt: 1,
        slot: "first",
        message: "The launch may have run.",
      },
    },
  ]);
  const pausedAt = host.engine.store.readRun(runId)?.pause?.version;
  if (pausedAt === undefined) throw new Error("the run did not pause");
  expect(
    host.engine.driver.command({
      kind: "run-again",
      runId,
      commandId: randomUUID(),
      principal: { kind: "local-user" },
      pausedAt,
    }),
  ).toMatchObject({ status: "done" });
  await vi.waitFor(
    () => {
      expect(host.engine.store.readRun(runId)?.steps[0]?.attempts[1]?.claims).toHaveLength(1);
      // The driver links the second attempt's thread only after preparing it,
      // a moment after the claim. A loaded CI runner once read the link first
      // and failed with "attempt 2 never linked a thread".
      threadOf(host, runId, 2);
    },
    { timeout: 20_000, interval: 50 },
  );
  return { host, runId, threadId: threadOf(host, runId, 1) };
}

describe("owned holds after a restart", () => {
  it("after Run again, a restart before the first claim's evidence arrives holds its expectation again before any other writer, with and without accepted output, also on a second boot", async () => {
    for (const withOutput of [false, true]) {
      const { host, runId, threadId } = await runAgainWithClaimAwaitingEvidence(withOutput);
      expect(threadOf(host, runId, 2)).not.toBe(threadId);
      // The store lives in this process: a restart starts with no expectations at all.
      vi.restoreAllMocks();
      const unreadable = vi
        .spyOn(WorkTurnService.prototype, "observeTurn")
        .mockReturnValue({ status: "read-failed" });

      for (const boots of [1, 2]) {
        await host.restart();
        await host.boot.recovered;
        const outputs = host.engine.host.structuredOutputs;
        expect(outputs.isHeld(threadId), `boot ${boots}, output ${withOutput}`).toBe(true);
        // An ordinary writer installs nothing over the held expectation.
        outputs.expect(threadId, { type: "string" });
        expect(outputs.hasExpectedSchema(threadId)).toBe(false);
        expect(outputs.isHeld(threadId)).toBe(true);
        const claim = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
        expect(claim?.ended).toBeUndefined();
        expect(claim?.output !== undefined).toBe(withOutput);
      }

      // Once the evidence arrives the turn's end is recorded and the hold goes.
      unreadable.mockRestore();
      await host.settle(runId);
      await vi.waitFor(
        () =>
          expect(
            host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0]?.ended,
          ).toBeDefined(),
        { timeout: 20_000, interval: 50 },
      );
      expect(host.engine.host.structuredOutputs.isHeld(threadId)).toBe(false);
      host.engine.host.structuredOutputs.expect(threadId, { type: "string" });
      expect(host.engine.host.structuredOutputs.hasExpectedSchema(threadId)).toBe(true);
    }
  }, 180_000);
});
