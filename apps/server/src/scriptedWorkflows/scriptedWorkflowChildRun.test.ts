import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import {
  DIGEST,
  Gate,
  ScriptedTestHarness,
  ScriptedTestScript,
} from "./scriptedTestScript.test-support";
import {
  readScriptedWorkflowAuthorityFacts,
  scriptedWorkflowFactsDigest,
} from "./scriptedWorkflowAuthorityFacts";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import { scriptedWorkflowReceiptId } from "./scriptedWorkflowEventStore";
import { RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * Child runs: a workflow started by another workflow's `w.start`. The fakes
 * prove the state machine (the claim, the levels, the end, the recovery); the
 * real host proves the attenuated approval against the facts' real sources.
 */

const PERSON = { kind: "local-user" } as const;
const BRIEF = { brief: "Do the thing." };

const harnesses: ScriptedTestHarness[] = [];
const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const h of harnesses.splice(0)) h.close();
  for (const host of hosts.splice(0)) await host.close();
});

function harness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function eventsNamed<N extends ScriptedWorkflowRunEvent["name"]>(
  h: ScriptedTestHarness,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { readonly name: N }>> {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { readonly name: N }> =>
        event.name === name,
    );
}

function requireDone(outcome: { readonly status: string }): void {
  expect(outcome).toMatchObject({ status: "done" });
}

/** A parent at `parentLevel` that has called `w.start` for a child enabled at `childLevel`. */
async function parentWithChild(
  h: ScriptedTestHarness,
  options: {
    readonly parentLevel?: "ask-first" | "auto" | "full-access";
    readonly childLevel?: "ask-first" | "auto" | "full-access";
    readonly input?: unknown;
  } = {},
) {
  const parentDef = h.enable("parent", options.parentLevel ?? "auto");
  const childDef = h.enable("kid", options.childLevel ?? "auto");
  const parentId = await h.start(parentDef, "start-parent");
  h.script(parentId).start("run-kid", "kid", options.input ?? { x: 1 });
  await h.settle(parentId);
  return { parentDef, childDef, parentId, childId: scriptedWorkflowChildRunId(parentId, 1, 1) };
}

function settledOf(h: ScriptedTestHarness, runId: string) {
  return eventsNamed(h, runId, "step-settled").map((event) => event.payload);
}

describe("a child run", () => {
  it("a child runs at the lower level and is admitted with its claim", async () => {
    const h = harness();
    const parentDef = h.enable("parent", "auto");
    const childDef = h.enable("kid", "full-access");
    const parentId = await h.start(parentDef, "start-parent");
    // Switched off in the same tick the step is journaled, before anything claims it.
    h.script(parentId).start("run-kid", "kid", { x: 1 });
    h.policy.on = false;
    await h.driver.idle();
    h.policy.on = true;
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);

    // The host dies right after the claim's own commit.
    const atCrash = await h.crashAfterCommit(parentId, (host) => host.driver.recover(parentId));
    expect(atCrash.at(-1)).toBe("launch-claimed");
    expect(h.names(childId)).toEqual(["run-started", "run-admitted"]);

    const claim = h.run(parentId).steps[0]?.attempts[0]?.claims[0];
    expect(claim).toMatchObject({ seq: 1, attempt: 1, slot: "first", claim: 1 });
    expect(claim?.identity).toEqual({ mode: "child", childRunId: childId });
    const child = h.run(childId);
    expect(child.admitted).toBe(true);
    expect(child.started).toMatchObject({
      definitionId: childDef,
      origin: "parent",
      runLevel: "auto",
      rootRunId: parentId,
      parentRunId: parentId,
      parentSeq: 1,
      parentAttempt: 1,
      ancestors: [parentDef, childDef],
      input: { x: 1 },
    });
    expect(child.started.outsideContent).toBeUndefined();
    // Below its reviewed level, so it carries its own approval at the level it runs at.
    expect(child.started.attenuated?.snapshot.level).toBe("auto");
    expect(h.store.projection.revision(String(child.started.revisionId))?.snapshot.level).toBe(
      "full-access",
    );

    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.host.activations.current(childId)).toBeDefined();
  });

  it("a child at its reviewed level carries no attenuated approval", async () => {
    const h = harness();
    const { childId } = await parentWithChild(h, {
      parentLevel: "full-access",
      childLevel: "auto",
    });
    expect(h.run(childId).started.runLevel).toBe("auto");
    expect(h.run(childId).started.attenuated).toBeUndefined();
  });

  it("a child reserves no agent turn, so a tree limit of one still allows one agent turn", async () => {
    const h = harness();
    h.policy.agentTurnsPerRun = 1;
    const { parentId, childId } = await parentWithChild(h);
    expect(h.run(parentId).agentTurnsReserved).toBe(0);

    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.script(childId).agent("work", BRIEF);
    await h.settle(childId);
    expect(h.run(childId).agentTurnsReserved).toBe(1);
    expect(h.run(childId).pause).toBeUndefined();
    expect(h.receiver.sends).toHaveLength(1);

    // The tree's one turn is spent, so the next agent step meets the limit.
    const replay = h.script(childId);
    expect(replay.agent("work", BRIEF)).toMatchObject({ type: "recorded" });
    replay.agent("more", BRIEF);
    await h.settle(childId);
    expect(h.run(childId).pause?.payload.reason).toBe("limit");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a chain deeper than 16 is refused", async () => {
    const h = harness();
    const definitions = Array.from({ length: 17 }, (_, index) =>
      h.enable(`chain-${index}`, "auto"),
    );
    let runId = await h.start(definitions[0] ?? "", "start-chain");
    // The chain's 16th run has 16 ancestors, counting itself.
    for (let depth = 1; depth < 16; depth += 1) {
      h.script(runId).start("go", `chain-${depth}`);
      await h.settle(runId);
      runId = scriptedWorkflowChildRunId(runId, 1, 1);
      expect(h.run(runId).started.ancestors).toHaveLength(depth + 1);
    }

    h.script(runId).start("go", "chain-16");
    await h.settle(runId);
    expect(h.store.readRun(scriptedWorkflowChildRunId(runId, 1, 1))).toBeUndefined();
    expect(settledOf(h, runId)[0]).toMatchObject({ outcome: "failed", failure: "failed" });
    expect(settledOf(h, runId)[0]?.reason).toContain("depth");
    expect(h.run(runId).pause?.payload.reason).toBe("step-failed");
  });

  it("a workflow cannot start itself or an ancestor", async () => {
    const h = harness();
    const a = h.enable("loop-a", "auto");
    h.enable("loop-b", "auto");
    const aId = await h.start(a, "start-a");

    h.script(aId).start("again", "loop-a");
    await h.settle(aId);
    expect(settledOf(h, aId)[0]?.reason).toContain("cycle");

    const retried = h.driver.command({
      kind: "cancel",
      runId: aId,
      commandId: "cancel-a",
      principal: PERSON,
    });
    requireDone(retried);
    await h.settle(aId);

    const c = h.enable("loop-c", "auto");
    const cId = await h.start(c, "start-c");
    h.script(cId).start("go", "loop-b");
    await h.settle(cId);
    const bId = scriptedWorkflowChildRunId(cId, 1, 1);
    h.script(bId).start("back", "loop-c");
    await h.settle(bId);
    expect(settledOf(h, bId)[0]?.reason).toContain("cycle");
    expect(h.store.readRun(scriptedWorkflowChildRunId(bId, 1, 1))).toBeUndefined();
  });

  it("a child that cannot start fails the step with its cause named, and the try form returns it", async () => {
    const h = harness();
    const parentDef = h.enable("parent", "auto");
    const parentId = await h.start(parentDef, "start-parent");

    h.script(parentId).start("run-kid", "missing", {}, "try");
    await h.settle(parentId);

    expect(h.run(parentId).pause).toBeUndefined();
    expect(settledOf(h, parentId)[0]).toMatchObject({ outcome: "failed", failure: "failed" });
    expect(settledOf(h, parentId)[0]?.reason).toContain("not-enabled");
    expect(eventsNamed(h, parentId, "launch-claimed")).toEqual([]);
    const replay = h.script(parentId);
    expect(replay.start("run-kid", "missing", {}, "try")).toMatchObject({
      type: "recorded",
      result: { ok: false, outcome: "failed" },
    });
  });

  it("a child of a changed or missing file is refused and nothing is claimed", async () => {
    const h = harness();
    const cases = [
      ["changed-since-review", { status: "read", digest: `sha256:${"1".repeat(64)}` }],
      ["file-missing", { status: "file-missing" }],
      ["file-unreadable", { status: "file-unreadable" }],
    ] as const;
    h.enable("kid", "auto");
    for (const [cause, read] of cases) {
      h.files.set("kid", read);
      const parentId = await h.start(h.enable(`parent-${cause}`, "auto"), `start-${cause}`);
      h.script(parentId).start("run-kid", "kid");
      await h.settle(parentId);

      expect(settledOf(h, parentId)[0]?.reason).toContain(cause);
      expect(eventsNamed(h, parentId, "launch-claimed")).toEqual([]);
      expect(h.store.readRun(scriptedWorkflowChildRunId(parentId, 1, 1))).toBeUndefined();
    }
  });

  it("after a crash with the child started the parent recovers the same child, and reads its outcome from the child's end", async () => {
    const h = harness();
    const parentDef = h.enable("parent", "auto");
    h.enable("kid", "auto");
    const parentId = await h.start(parentDef, "start-parent");
    h.script(parentId).start("run-kid", "kid", { x: 1 });
    h.policy.on = false;
    await h.driver.idle();
    h.policy.on = true;
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);

    await h.crashAfterCommit(parentId, (host) => host.driver.recover(parentId));
    await h.driver.recoverAll();
    await h.driver.idle();

    // The one child the claim named, and no second claim.
    expect(eventsNamed(h, parentId, "launch-claimed")).toHaveLength(1);
    expect([...h.store.projection.runIds()].sort()).toEqual([parentId, childId].sort());
    expect(await h.driver.recover(parentId)).toMatchObject({ waiting: ["child"] });
    const activation = h.host.activations.current(childId);
    if (activation === undefined) throw new Error("the child has no activation");

    new ScriptedTestScript(h.driver, childId, activation).finish({ answer: 42 });
    await h.settle(parentId);
    expect(settledOf(h, parentId)).toEqual([expect.objectContaining({ outcome: "done" })]);
    expect(eventsNamed(h, parentId, "launch-claimed")).toHaveLength(1);

    const replay = h.script(parentId);
    expect(replay.start("run-kid", "kid", { x: 1 })).toMatchObject({
      type: "recorded",
      result: { outcome: "completed", value: { answer: 42 } },
    });
  });

  it("a child that ends badly returns its outcome to the parent", async () => {
    const h = harness();
    const { parentId, childId } = await parentWithChild(h);

    requireDone(
      h.driver.command({
        kind: "cancel",
        runId: childId,
        commandId: "cancel-kid",
        principal: PERSON,
      }),
    );
    await h.settle(childId);
    await h.settle(parentId);

    expect(h.run(childId).ended?.payload.outcome).toBe("cancelled");
    expect(h.run(parentId).pause).toBeUndefined();
    expect(h.script(parentId).start("run-kid", "kid", { x: 1 })).toMatchObject({
      type: "recorded",
      result: { outcome: "cancelled" },
    });
  });

  it("a child's end and its parent's settlement commit together", async () => {
    const h = harness();
    const { parentId, childId } = await parentWithChild(h);
    const activation = h.host.activations.current(childId);
    if (activation === undefined) throw new Error("the child has no activation");

    await h.crashAfterCommit(childId, async (host) => {
      new ScriptedTestScript(host.driver, childId, activation).finish(null);
    });

    expect(h.names(childId).at(-1)).toBe("run-ended");
    expect(h.names(parentId).at(-1)).toBe("step-settled");
  });

  it("a parent's cancel refuses its descendants' sends at once", async () => {
    const h = harness();
    const { parentId, childId } = await parentWithChild(h);
    const gate = new Gate();
    h.receiver.plan({ admission: gate });
    h.script(childId).agent("work", BRIEF);
    await gate.reached;

    requireDone(
      h.driver.command({
        kind: "cancel",
        runId: parentId,
        commandId: "cancel-parent",
        principal: PERSON,
      }),
    );
    // The cancel has not reached the child yet, and its send is already refused.
    expect(h.run(childId).cancel).toBeUndefined();
    expect(
      h.host.ownership.fenceCause(
        { runId: childId, seq: 1, attempt: 1, slot: "first", claim: 1 },
        "admission",
      ),
    ).toBe("cancelled");

    gate.open();
    await h.settle(parentId);
    await h.settle(childId);
    await h.settle(parentId);

    expect(h.receiver.fenceAnswers[0]).toMatchObject({
      phase: "admission",
      status: "refused",
      cause: "cancelled",
    });
    expect(h.receiver.turns.size).toBe(0);
    expect(h.run(childId).cancel?.payload.cause).toBe("parent");
    expect(h.run(childId).ended?.payload.outcome).toBe("cancelled");
    expect(h.run(parentId).ended?.payload.outcome).toBe("cancelled");
    expect(settledOf(h, parentId).at(-1)).toMatchObject({ outcome: "cancelled" });
  });

  it("a marked parent passes its mark to the child, and a marked child marks its parent", async () => {
    const h = harness();
    const parentDef = h.enable("parent", "auto");
    h.enable("kid", "auto");
    const parentId = await h.start(parentDef, "start-parent");
    h.store.appendRun(h.run(parentId), [
      { name: "outside-content", payload: { source: "agent-output" } },
    ]);
    h.script(parentId).start("run-kid", "kid");
    await h.settle(parentId);
    expect(h.run(scriptedWorkflowChildRunId(parentId, 1, 1)).started.outsideContent).toBe(
      "inherited",
    );

    const other = await h.start(h.enable("other-parent", "auto"), "start-other");
    h.script(other).start("run-kid", "kid");
    await h.settle(other);
    const marked = scriptedWorkflowChildRunId(other, 1, 1);
    expect(h.run(other).outsideContent).toBe(false);
    h.store.appendRun(h.run(marked), [
      { name: "outside-content", payload: { source: "agent-output" } },
    ]);
    const activation = h.host.activations.current(marked);
    if (activation === undefined) throw new Error("the child has no activation");
    new ScriptedTestScript(h.driver, marked, activation).finish(null);
    await h.settle(other);

    expect(h.names(other).slice(-2)).toEqual(["outside-content", "step-settled"]);
    expect(eventsNamed(h, other, "outside-content")[0]?.payload.source).toBe("child-result");
  });
});

describe("a child below a disabled parent", () => {
  it("disabling a parent revokes its admitted child until the parent is reauthorized", async () => {
    const h = harness();
    const { parentDef, parentId, childId } = await parentWithChild(h);
    const gate = new Gate();
    h.receiver.plan({ admission: gate });
    h.script(childId).agent("work", BRIEF);
    await gate.reached;
    expect(h.driver.overlay(h.run(childId))).toBe("none");

    h.disable(parentDef);
    expect(h.driver.overlay(h.run(parentId))).toBe("revoked");
    expect(h.driver.overlay(h.run(childId))).toBe("revoked");
    expect(
      h.host.ownership.fenceCause(
        { runId: childId, seq: 1, attempt: 1, slot: "first", claim: 1 },
        "admission",
      ),
    ).toBe("revoked");
    gate.open();
    await h.settle(childId);
    expect(h.receiver.turns.size).toBe(0);

    requireDone(
      h.driver.command({
        kind: "reauthorize",
        runId: parentId,
        commandId: "reauthorize-parent",
        principal: PERSON,
        revisionId: String(h.run(parentId).started.revisionId),
        factsDigest: DIGEST,
      }),
    );
    expect(h.driver.overlay(h.run(parentId))).toBe("none");
    expect(h.driver.overlay(h.run(childId))).toBe("none");
  });

  it("a child revoked only through its parent offers Cancel and refuses Reauthorize without a receipt", async () => {
    const h = harness();
    const { parentDef, childId } = await parentWithChild(h);
    h.disable(parentDef);
    expect(h.driver.overlay(h.run(childId))).toBe("revoked");

    expect(
      h.driver.command({
        kind: "reauthorize",
        runId: childId,
        commandId: "reauthorize-child",
        principal: PERSON,
        revisionId: String(h.run(childId).started.revisionId),
        factsDigest: DIGEST,
      }),
    ).toEqual({ status: "refused", reason: "not-admitted" });
    expect(
      h.store.projection.receipt(scriptedWorkflowReceiptId("command", "reauthorize-child")),
    ).toBeUndefined();
    expect(h.driver.overlay(h.run(childId))).toBe("revoked");
    expect(
      h.driver.command({
        kind: "cancel",
        runId: childId,
        commandId: "cancel-child",
        principal: PERSON,
      }),
    ).toMatchObject({ status: "done" });
  });
});

describe("a child's attenuated approval on the real host", () => {
  async function realHost(): Promise<RealWorkflowHost> {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.realPolicy = true;
    await host.start();
    return host;
  }

  async function childAtLowerLevel(host: RealWorkflowHost) {
    const parentDef = host.enable("parent", "auto");
    host.enable("kid", "full-access");
    const parentId = await host.startRun(parentDef);
    host.script(parentId).start("run-kid", "kid", {});
    await host.settle(parentId);
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);
    const child = host.engine.store.readRun(childId);
    if (child === undefined) throw new Error("the child never started");
    return { parentId, childId, child };
  }

  it("a child's attenuated policy is stored apart from its reviewed maximum and holds at the fence", async () => {
    const host = await realHost();
    const { childId, child } = await childAtLowerLevel(host);
    const projection = host.engine.store.projection;

    expect(child.started.runLevel).toBe("auto");
    expect(projection.revision(String(child.started.revisionId))?.snapshot.level).toBe(
      "full-access",
    );
    expect(projection.approvedSnapshotOf(child)?.level).toBe("auto");
    expect(host.engine.policy.liveFacts(child)).toBe("hold");
    // Held against the reviewed maximum instead, the same child would read as changed.
    const reviewedOnly = { ...child, approved: { revisionId: String(child.started.revisionId) } };
    expect(host.engine.policy.liveFacts(reviewedOnly)).toBe("authority");

    host.script(childId).agent("work", { brief: "[fx:child] Label the report." });
    await vi.waitFor(() => expect(host.provider.requestsMarked("[fx:child]")).toHaveLength(1), {
      timeout: 20_000,
      interval: 25,
    });
    expect(
      host.engine.store.projection.runEvents(childId).filter((e) => e.name === "launch-refused"),
    ).toEqual([]);
  }, 60_000);

  it("reauthorizing a child keeps its attenuated level", async () => {
    const host = await realHost();
    const { childId, child } = await childAtLowerLevel(host);
    const projection = host.engine.store.projection;
    const snapshot = projection.approvedSnapshotOf(child);
    if (snapshot === undefined) throw new Error("the child has no approved snapshot");

    host.disable(String(child.started.definitionId));
    expect(host.engine.driver.overlay(host.engine.store.readRun(childId) ?? child)).toBe("revoked");
    const read = readScriptedWorkflowAuthorityFacts(host.factSources, {
      projectId: host.projectId,
      principal: PERSON,
      level: snapshot.level,
      snapshot,
    });
    if (read.status !== "read") throw new Error("the facts are unreadable");
    const outcome = host.engine.driver.command({
      kind: "reauthorize",
      runId: childId,
      commandId: "reauthorize-kid",
      principal: PERSON,
      revisionId: String(child.started.revisionId),
      factsDigest: scriptedWorkflowFactsDigest(read.facts) ?? "",
    });

    expect(outcome).toMatchObject({ status: "done" });
    const after = host.engine.store.readRun(childId);
    if (after === undefined) throw new Error("the child is gone");
    expect(projection.approvedSnapshotOf(after)?.level).toBe("auto");
    expect(host.engine.driver.overlay(after)).toBe("none");
    expect(host.engine.policy.liveFacts(after)).toBe("hold");
  }, 60_000);
});
