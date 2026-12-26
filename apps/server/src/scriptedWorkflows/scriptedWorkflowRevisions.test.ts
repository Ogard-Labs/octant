import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { scriptedWorkflowReceiptId } from "./scriptedWorkflowEventStore";
import { scriptedWorkflowCommandsAdmitted } from "@octant/domain/scripted-workflow-policy";
import { DIGEST, Gate, PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import {
  RealWorkflowHost,
  devicePrincipal,
  pairDevice,
  type RealWorkflowService,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * What a Disable, a re-Enable and a Reauthorize do to a run, on the layer A
 * test host: the run's own epoch against its definition's, the pause that
 * stays underneath, and the approval a run keeps when a newer revision is
 * enabled.
 */

const harnesses: ScriptedTestHarness[] = [];
const realHosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const h of harnesses.splice(0)) h.close();
  for (const host of realHosts.splice(0)) await host.close();
});

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

const PERSON = { kind: "local-user" } as const;

type EventName = ScriptedWorkflowRunEvent["name"];

function eventsNamed<N extends EventName>(
  h: ScriptedTestHarness,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

/** A run paused as plan-mode, whose Continue is admitted until the workflow is disabled. */
async function pausedRun(h: ScriptedTestHarness, level: "auto" | "ask-first" = "auto") {
  const definitionId = h.enable("triage", level);
  const runId = await h.start(definitionId);
  h.policy.facts = "plan-mode";
  h.script(runId).agent("triage");
  await h.settle(runId);
  h.policy.facts = "hold";
  expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");
  return { definitionId, runId };
}

function pauseVersion(h: ScriptedTestHarness, runId: string): number {
  const version = h.run(runId).pause?.version;
  if (version === undefined) throw new Error("the run is not paused");
  return version;
}

describe("a run under a disabled workflow", () => {
  it("disable makes the run revoked and refuses the next send at once", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    const script = h.script(runId);
    const gate = new Gate();
    h.receiver.plan({ admission: gate });
    script.agent("triage");
    await gate.reached;

    h.disable(definitionId);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    gate.open();
    await h.settle(runId);

    expect(h.receiver.fenceAnswers[0]).toMatchObject({
      phase: "admission",
      status: "refused",
      cause: "revoked",
    });
    expect(h.receiver.turns.size).toBe(0);

    // Enabling again keeps the epoch Disable raised, so the old run stays revoked
    // while a run started afterwards is not.
    h.enable();
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    const fresh = await h.start(definitionId, "start-2");
    expect(h.driver.overlay(h.run(fresh))).toBe("none");
  });

  it("an accepted turn runs to its end under revocation and is recorded", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    h.script(runId).agent("triage");
    await h.settle(runId);
    expect(h.receiver.runningTurns()).toHaveLength(1);

    h.disable(definitionId);
    await h.settle(runId);
    expect(h.receiver.interrupted).toHaveLength(0);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("the turn stopped");
    h.receiver.end(turn.requestId, { kind: "completed" }, "All good.");
    await h.settle(runId);

    expect(eventsNamed(h, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(eventsNamed(h, runId, "step-settled")[0]?.payload.outcome).toBe("done");
    expect(h.names(runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
  });

  it("a pause stays under revocation", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h);
    const before = h.names(runId);

    h.disable(definitionId);
    await h.settle(runId);

    const run = h.run(runId);
    expect(h.driver.overlay(run)).toBe("revoked");
    expect(run.pause?.payload.reason).toBe("plan-mode");
    expect(h.names(runId)).toEqual(before);
    expect(scriptedWorkflowCommandsAdmitted(run, "revoked")).toEqual(["reauthorize", "cancel"]);
  });

  it("continue cannot resume a revoked run", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h);
    const pausedAt = pauseVersion(h, runId);
    h.disable(definitionId);

    expect(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt,
      }),
    ).toEqual({ status: "refused", reason: "not-admitted" });
    await h.settle(runId);

    expect(h.names(runId)).not.toContain("continued");
    expect(h.run(runId).pause?.version).toBe(pausedAt);
  });

  it("reauthorize keeps the run's level and the pause underneath", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h, "ask-first");
    const pausedAt = pauseVersion(h, runId);
    h.disable(definitionId);
    const definition = h.store.projection.definition(definitionId);

    // The definition stays disabled: Disable keeps every revision, and the run is approved one by one.
    const outcome = h.driver.command({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      principal: PERSON,
      revisionId: String(h.run(runId).started.revisionId),
      factsDigest: DIGEST,
    });
    expect(outcome.status).toBe("done");
    await h.settle(runId);

    const run = h.run(runId);
    const event = eventsNamed(h, runId, "reauthorized")[0]?.payload;
    expect(event?.answers).toEqual({ definitionEpoch: definition?.epoch });
    expect(run.authorizationEpoch).toBe(definition?.epoch);
    expect(h.store.projection.definition(definitionId)?.active).toBe(false);
    expect(h.driver.overlay(run)).toBe("none");
    expect(run.started.runLevel).toBe("ask-first");
    expect(run.approved.snapshot?.level).toBe("ask-first");
    expect(run.approved.principal).toEqual(PERSON);
    expect(run.pause?.version).toBe(pausedAt);
    expect(run.pause?.payload.reason).toBe("plan-mode");
    expect(scriptedWorkflowCommandsAdmitted(run, "none")).toEqual(["continue", "cancel"]);

    // The pause is answered by its own button once the revocation has lifted.
    expect(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt,
      }).status,
    ).toBe("done");
  });
});

describe("a run's own approval", () => {
  it("stays the revision's snapshot when a newer revision is enabled, until a reauthorization replaces it", async () => {
    const h = newHarness();
    const definitionId = h.enable("triage", "ask-first");
    const runId = await h.start(definitionId);
    const firstRevision = String(h.run(runId).started.revisionId);

    h.enable("triage", "auto");
    const approved = h.store.projection.approvedSnapshotOf(h.run(runId));
    expect(approved?.level).toBe("ask-first");
    expect(h.run(runId).approved.revisionId).toBe(firstRevision);
    expect(h.driver.overlay(h.run(runId))).toBe("none");
  });

  it("finds a definition again by its Project and name, and each revision by the version it made", async () => {
    const h = newHarness();
    const definitionId = h.enable("triage");
    const firstVersion = h.store.projection.definition(definitionId)?.version ?? 0;
    h.enable("triage", "ask-first");

    const projection = h.store.projection;
    expect(projection.definitionIdByName(PROJECT_ID, "triage")).toBe(definitionId);
    expect(projection.definitionIdByName(PROJECT_ID, "other")).toBeUndefined();
    const revisions = [firstVersion, firstVersion + 1].map((version) =>
      projection.revisionIdByVersion(definitionId, version),
    );
    expect(new Set(revisions).size).toBe(2);
    expect(projection.revision(revisions[1] ?? "")).toMatchObject({
      name: "triage",
      snapshot: { level: "ask-first" },
      principal: PERSON,
    });

    projection.forget({ definitionIds: [definitionId] });
    expect(projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
    expect(projection.revisionIdByVersion(definitionId, firstVersion)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Reauthorize through the workflow service, over the host's own records.

const WAIT = { timeout: 20_000, interval: 25 } as const;
const SOURCE = 'export default workflow({ run: async (w) => { await w.agent("look"); } });\n';

/** An enabled workflow and one started run, with the real policy reading the host's records. */
async function realRun(): Promise<{
  readonly host: RealWorkflowHost;
  readonly fx: RealWorkflowService;
  readonly runId: string;
}> {
  const host = await RealWorkflowHost.create();
  realHosts.push(host);
  host.realPolicy = true;
  await host.start();
  const fx = host.workflowService();
  await fx.write("triage", SOURCE);
  const enabled = await fx.enableAs(fx.window);
  if (enabled.status !== "enabled") throw new Error("the enable was refused");
  const started = await fx.service.start(fx.window, {
    projectId: host.projectId,
    name: "triage",
    input: {},
    commandId: "start-1",
  });
  if (started.status !== "started") throw new Error("the start was refused");
  await host.engine.driver.idle();
  return { host, fx, runId: started.runId };
}

function disable(fx: RealWorkflowService, projectId: string) {
  return fx.service.disable(fx.window, { projectId, name: "triage", commandId: "disable-1" });
}

function sheet(fx: RealWorkflowService, runId: string, principal = fx.window) {
  const read = fx.service.revision(principal, runId);
  if (read.status !== "found" || read.current.status !== "read") {
    throw new Error("the sheet has no facts to approve");
  }
  return {
    revisionId: read.revisionId,
    factsDigest: read.current.factsDigest,
    current: read.current,
  };
}

/** A new Project version: a fact that changes and still holds. */
function renameProject(host: RealWorkflowHost) {
  const project = host.boot.persistence.readProject(host.projectId as never);
  return host.boot.json("/api/projects/commands", "POST", {
    kind: "rename-project",
    projectId: host.projectId,
    expectedVersion: Number(project?.version),
    name: `Renamed ${randomUUID()}`,
  });
}

describe("reauthorize through the workflow service", () => {
  it("reauthorize journals the snapshot the person saw and the principal, and the approved facts rebuild after a restart", async () => {
    const { host, fx, runId } = await realRun();
    const device = randomUUID();
    pairDevice(host, device);
    const approver = devicePrincipal(device);
    await disable(fx, host.projectId);
    expect(host.engine.driver.overlay(host.engine.store.readRun(runId) ?? fail())).toBe("revoked");
    const shown = sheet(fx, runId, approver);

    const outcome = fx.service.command(approver, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      revisionId: shown.revisionId,
      factsDigest: shown.factsDigest,
    });

    expect(outcome.status).toBe("done");
    const journaled = host.engine.store.projection
      .runEvents(runId)
      .find((event) => event.name === "reauthorized");
    expect(journaled?.payload).toMatchObject({
      principal: { kind: "remote-device", deviceId: device },
      factsDigest: shown.factsDigest,
      snapshot: { level: "auto", facts: shown.current.facts },
    });

    await host.restart();
    const rebuilt = host.engine.store.readRun(runId) ?? fail();
    expect(host.engine.store.projection.approvedSnapshotOf(rebuilt)).toEqual(
      journaled?.name === "reauthorized" ? journaled.payload.snapshot : undefined,
    );
    expect(host.engine.store.projection.approvedPrincipalOf(rebuilt)).toEqual({
      kind: "remote-device",
      deviceId: device,
    });
    expect(host.engine.driver.overlay(rebuilt)).toBe("none");
    expect(host.engine.policy.liveFacts(rebuilt)).toBe("hold");
  });

  it("reauthorize is refused as facts-changed when a fact moved while the sheet was open, also for a disabled definition's run", async () => {
    const { host, fx, runId } = await realRun();
    await disable(fx, host.projectId);
    const shown = sheet(fx, runId);
    await renameProject(host);
    const request = {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      revisionId: shown.revisionId,
    } as const;

    const refused = fx.service.command(fx.window, { ...request, factsDigest: shown.factsDigest });

    expect(refused).toMatchObject({ status: "refused", reason: "facts-changed" });
    expect(
      refused.status === "refused" && "factsDigest" in refused ? refused.factsDigest : "",
    ).not.toBe(shown.factsDigest);
    expect(host.names(runId)).not.toContain("reauthorized");
    expect(
      host.engine.store.projection.receipt(scriptedWorkflowReceiptId("command", "reauthorize-1")),
    ).toBeUndefined();

    // The sheet shows the new facts; the person acts again, on a definition that stays disabled.
    const again = sheet(fx, runId);
    expect(again.factsDigest).not.toBe(shown.factsDigest);
    expect(
      fx.service.command(fx.window, { ...request, factsDigest: again.factsDigest }).status,
    ).toBe("done");
    const definitionId = String(host.engine.store.readRun(runId)?.started.definitionId);
    expect(host.engine.store.projection.definition(definitionId)?.active).toBe(false);
  });

  it("reauthorize is refused, whatever the digest, when a fact cannot hold for any approval", async () => {
    const { host, fx, runId } = await realRun();
    await disable(fx, host.projectId);
    const shown = sheet(fx, runId);
    await host.boot.json("/api/providers/commands", "POST", {
      kind: "set-provider-enabled",
      instanceId: host.providerInstanceId,
      expectedVersion: Number(
        host.boot.persistence.readProviderInstance(host.providerInstanceId as never)?.version,
      ),
      enabled: false,
    });

    const refused = fx.service.command(fx.window, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      revisionId: shown.revisionId,
      factsDigest: shown.factsDigest,
    });

    expect(refused).toMatchObject({ status: "refused", reason: "provider-disabled" });
    expect(host.names(runId)).not.toContain("reauthorized");
  });

  it("a highest level set below the run's stops it, and reauthorize is refused until it is lifted", async () => {
    const { host, fx, runId } = await realRun();
    const setLimit = (accessLimit: "ask-first" | null) =>
      host.boot.json("/api/projects/commands", "POST", {
        kind: "change-project-access-limit",
        projectId: host.projectId,
        expectedVersion: Number(
          host.boot.persistence.readProject(host.projectId as never)?.version,
        ),
        accessLimit,
      });
    const reauthorize = (commandId: string) => {
      const shown = sheet(fx, runId);
      return fx.service.command(fx.window, {
        kind: "reauthorize",
        runId,
        commandId,
        revisionId: shown.revisionId,
        factsDigest: shown.factsDigest,
      });
    };
    await disable(fx, host.projectId);

    await setLimit("ask-first");
    expect(host.engine.policy.liveFacts(host.engine.store.readRun(runId) ?? fail())).toBe(
      "authority",
    );
    expect(reauthorize("reauthorize-1")).toMatchObject({
      status: "refused",
      reason: "above-project-limit",
    });
    expect(host.names(runId)).not.toContain("reauthorized");

    await setLimit(null);
    expect(reauthorize("reauthorize-2").status).toBe("done");
  });

  it("authority-changed offers reauthorize, which approves a new Project version", async () => {
    const { host, fx, runId } = await realRun();
    const work = host.engine.host.work;
    const original = work.startTurn;
    let moved = false;
    vi.spyOn(work, "startTurn").mockImplementation(async (command, options) => {
      if (!moved) {
        moved = true;
        await renameProject(host);
      }
      return original(command, options);
    });
    host.script(runId).agent("triage", { brief: "[fx:revisions] Label the report." });
    await vi.waitFor(
      () =>
        expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("authority-changed"),
      WAIT,
    );
    const paused = host.engine.store.readRun(runId) ?? fail();
    expect(scriptedWorkflowCommandsAdmitted(paused, "none")).toContain("reauthorize");
    const before = host.engine.store.projection.approvedSnapshotOf(paused)?.facts;
    const shown = sheet(fx, runId);

    const outcome = fx.service.command(fx.window, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      pausedAt: paused.pause?.version ?? 0,
      revisionId: shown.revisionId,
      factsDigest: shown.factsDigest,
    });

    expect(outcome.status).toBe("done");
    const approved = host.engine.store.projection.approvedSnapshotOf(
      host.engine.store.readRun(runId) ?? fail(),
    );
    expect(approved?.facts).toEqual(shown.current.facts);
    expect(approved?.facts).not.toEqual(before);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    expect(host.provider.requests).toHaveLength(1);
  });
});

function fail(): never {
  throw new Error("the run is gone");
}
