import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  ActorId,
  CorrelationId,
  EventId,
  UtcTimestamp,
  decodeProjectId,
  decodeProviderInstanceId,
} from "@octant/contracts";
import type {
  ScriptedWorkflowLevel,
  ScriptedWorkflowPrincipal,
  ScriptedWorkflowRunEvent,
} from "@octant/contracts/scripted-workflows";
import { Schema } from "effect";
import { decodeFolderTurnFailure } from "@octant/contracts";
import { FolderTurnServiceError } from "../folder/folderTurnService";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientPrincipal } from "../clientPrincipal";
import {
  scriptedWorkflowReceiptId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import { scriptedWorkflowAgentRunId } from "./scriptedWorkflowRunDriver";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import { scriptedWorkflowQuestionRequestId } from "./scriptedWorkflowWait";
import type { ScriptedWorkflowAgentCaller } from "./scriptedWorkflowService";
import {
  createScriptedWorkflowLiveFacts,
  type ScriptedWorkflowAuthorityFactSources,
} from "./scriptedWorkflowAuthorityFacts";
import {
  FIXTURE_MODEL,
  RealWorkflowHost,
  devicePrincipal,
  pairDevice,
  revokeDevice,
  setDeviceLevel,
  type RealWorkflowService,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * The workflow's live authority facts, read from the host's own records. Every
 * change here is made at the fact's real source (the Project store, the
 * provider registry's journal, the device tables) while the claim waits for
 * Work's fence, and the snapshot the run was approved with is never touched.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

const WAIT = { timeout: 20_000, interval: 25 } as const;

async function realHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.realPolicy = true;
  await host.start();
  return host;
}

type EventName = ScriptedWorkflowRunEvent["name"];

function eventsNamed<N extends EventName>(
  host: RealWorkflowHost,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return host.engine.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

function runOf(host: RealWorkflowHost, runId: string) {
  const run = host.engine.store.readRun(runId);
  if (run === undefined) throw new Error(`no run ${runId}`);
  return run;
}

/** Enables the workflow, starts a run and gives it one agent step. */
async function startAgent(
  host: RealWorkflowHost,
  options: {
    readonly level?: ScriptedWorkflowLevel;
    readonly principal?: ScriptedWorkflowPrincipal;
  } = {},
): Promise<string> {
  const definitionId = host.enable("triage", options.level ?? "auto", options.principal);
  const runId = await host.startRun(definitionId);
  host.script(runId).agent("triage", { brief: "[fx:authority] Label the report." });
  return runId;
}

/**
 * Runs `change` once, after the workflow claimed the turn and before Work asks
 * the fence: the receiver waits while the fact moves at its real source.
 */
function changeBeforeAdmission(host: RealWorkflowHost, change: () => Promise<void> | void): void {
  const work = host.engine.host.work;
  const original = work.startTurn;
  let done = false;
  vi.spyOn(work, "startTurn").mockImplementation(async (command, options) => {
    if (!done) {
      done = true;
      await change();
    }
    return original(command, options);
  });
}

/** The fence refused as `authority`, journaled before Work answered, and nothing reached the provider. */
async function expectRefusedAsAuthority(host: RealWorkflowHost, runId: string): Promise<void> {
  await vi.waitFor(
    () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
    WAIT,
  );
  expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
    cause: "authority",
    phase: "admission",
  });
  expect(host.provider.requests).toHaveLength(0);
}

function projectVersion(host: RealWorkflowHost): number {
  const project = host.boot.persistence.readProject(decodeProjectId(host.projectId));
  if (project === undefined) throw new Error("the Project is gone");
  return Number(project.version);
}

function providerVersion(host: RealWorkflowHost): number {
  const instance = host.boot.persistence.readProviderInstance(
    decodeProviderInstanceId(host.providerInstanceId),
  );
  if (instance === undefined) throw new Error("the provider is gone");
  return Number(instance.version);
}

describe("the live authority facts", () => {
  it("holds for a run whose facts are read unchanged from their sources", async () => {
    const host = await realHost();
    const runId = await startAgent(host);

    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    expect(host.engine.policy.liveFacts(runOf(host, runId))).toBe("hold");
  });

  it("a level lower or higher than the run's pauses the run", async () => {
    const host = await realHost();
    const runId = await startAgent(host, { level: "auto" });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    const run = runOf(host, runId);

    for (const level of ["ask-first", "full-access"] as const) {
      const other = { ...run, started: { ...run.started, runLevel: level } };
      expect(host.engine.policy.liveFacts(other)).toBe("authority");
    }
  });

  it("a child below its reviewed level holds against its attenuated approval and never against the reviewed one", async () => {
    const host = await realHost();
    const parentDef = host.enable("parent", "auto");
    host.enable("kid", "full-access");
    const parentId = await host.startRun(parentDef);
    host.script(parentId).start("run-kid", "kid", {});
    await host.settle(parentId);
    const child = runOf(host, scriptedWorkflowChildRunId(parentId, 1, 1));
    const reviewed = host.engine.store.projection.revision(
      String(child.started.revisionId),
    )?.snapshot;
    if (reviewed === undefined) throw new Error("the child's revision is not in the journal");

    expect(child.started.runLevel).toBe("auto");
    expect(reviewed.level).toBe("full-access");
    expect(host.engine.policy.liveFacts(child)).toBe("hold");
    // The reviewed approval is for another level, so it never holds for this child.
    const againstReviewed = {
      ...child,
      approved: { revisionId: String(child.started.revisionId), snapshot: reviewed },
    };
    expect(host.engine.policy.liveFacts(againstReviewed)).toBe("authority");
  });

  it("a snapshot whose facts differ from the facts read now never holds, whatever its digest", async () => {
    const host = await realHost();
    const runId = await startAgent(host);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    const run = runOf(host, runId);
    const snapshot = host.engine.store.projection.approvedSnapshotOf(run);
    if (snapshot === undefined) throw new Error("the run has no approved snapshot");

    const staleFacts = {
      ...run,
      approved: { ...run.approved, snapshot: { ...snapshot, facts: { projectActive: true } } },
    };
    expect(host.engine.policy.liveFacts(staleFacts)).toBe("authority");
  });

  it("a run above the Project's highest level never holds, whatever its approval says", async () => {
    const host = await realHost();
    const runId = await startAgent(host, { level: "auto" });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    const heldUnder = (accessLimit: "no-full-access" | "ask-first") =>
      createScriptedWorkflowLiveFacts({
        ...host.factSources,
        readProject: (projectId) => {
          const project = host.factSources.readProject(projectId);
          return project?.type === "work" ? { ...project, accessLimit } : project;
        },
        store: host.engine.store,
      })(runOf(host, runId));

    expect(heldUnder("no-full-access")).toBe("hold");
    expect(heldUnder("ask-first")).toBe("authority");
  });

  describe("on a continued thread", () => {
    async function withThread(thread: {
      readonly access: string;
      readonly providerInstanceId?: string;
      readonly modelId?: string;
    }) {
      const host = await realHost();
      const runId = await startAgent(host);
      await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
      const threadId = host.engine.store.projection.link(
        scriptedWorkflowThreadLinkId(runId, 1, 1),
      )?.workflowLinkedThreadId;
      if (threadId === undefined) throw new Error("the step has no thread");
      const claim = { runId, seq: 1, attempt: 1, slot: "first", claim: 1 };
      const real = host.factSources;
      const facts = createScriptedWorkflowLiveFacts({
        ...real,
        store: host.engine.store,
        readThread: (id) =>
          id === threadId
            ? {
                access: thread.access,
                providerInstanceId: thread.providerInstanceId ?? host.providerInstanceId,
                modelId: thread.modelId ?? FIXTURE_MODEL,
              }
            : real.readThread(id),
      });
      return facts(runOf(host, runId), claim);
    }

    it("holds when the thread has the run's level and an approved provider instance and model", async () => {
      expect(await withThread({ access: "auto" })).toBe("hold");
    });

    it("another provider instance pauses the run", async () => {
      expect(await withThread({ access: "auto", providerInstanceId: randomUUID() })).toBe(
        "thread-changed",
      );
    });

    it("another execution policy pauses the run", async () => {
      expect(await withThread({ access: "full-access" })).toBe("thread-changed");
    });

    it("a thread in Plan is held back as plan-mode", async () => {
      expect(await withThread({ access: "plan" })).toBe("plan-mode");
    });
  });

  describe("a step's thread at admission", () => {
    it("a missing step thread is refused at admission as thread-changed", async () => {
      const host = await realHost();
      const work = host.engine.host.work;
      const readThread = work.readThread;
      const claimTimeFacts: string[] = [];
      changeBeforeAdmission(host, () => {
        const run = runOf(host, runId);
        const threadId = host.engine.store.projection.link(
          scriptedWorkflowThreadLinkId(runId, 1, 1),
        )?.workflowLinkedThreadId;
        if (threadId === undefined) throw new Error("the step has no thread");
        // The linked thread is gone by the time Work asks the fence.
        vi.spyOn(work, "readThread").mockImplementation((id) =>
          String(id) === threadId ? undefined : readThread(id),
        );
        const claim = { runId, seq: 1, attempt: 1, slot: "first", claim: 1 };
        claimTimeFacts.push(host.engine.policy.liveFacts(run, claim));
      });
      const runId = await startAgent(host);

      await vi.waitFor(
        () => expect(runOf(host, runId).pause?.payload.reason).toBe("thread-changed"),
        WAIT,
      );
      expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
        cause: "thread-changed",
        phase: "admission",
        by: "fence",
      });
      expect(host.provider.requests).toHaveLength(0);
      // The claim's own check has no phase: a step's thread may not exist yet, so it still holds.
      expect(claimTimeFacts).toEqual(["hold"]);
    });

    it("a checkout thread at another level reads as thread-changed", async () => {
      const host = await realHost();
      const runId = await startAgent(host);
      await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
      const threadId = host.engine.store.projection.link(
        scriptedWorkflowThreadLinkId(runId, 1, 1),
      )?.workflowLinkedThreadId;
      if (threadId === undefined) throw new Error("the step has no thread");
      const claim = { runId, seq: 1, attempt: 1, slot: "first", claim: 1 };
      const checkoutThreadAt = (access: string) =>
        createScriptedWorkflowLiveFacts({
          ...host.factSources,
          store: host.engine.store,
          readThread: () => undefined,
          readThreadWithCheckout: (id) =>
            id === threadId
              ? { access, providerInstanceId: host.providerInstanceId, modelId: FIXTURE_MODEL }
              : undefined,
        })(runOf(host, runId), claim, "admission");

      expect(checkoutThreadAt("auto")).toBe("hold");
      expect(checkoutThreadAt("full-access")).toBe("thread-changed");
    });
  });

  describe("fails closed", () => {
    async function facts(override: Partial<ScriptedWorkflowAuthorityFactSources>) {
      const host = await realHost();
      const runId = await startAgent(host);
      await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
      const reader = createScriptedWorkflowLiveFacts({
        ...host.factSources,
        ...override,
        store: host.engine.store,
      });
      return reader(runOf(host, runId));
    }

    it("when the Project cannot be read", async () => {
      expect(
        await facts({
          readProject: () => {
            throw new Error("the Project store is unreadable");
          },
        }),
      ).toBe("authority");
    });

    it("when the provider's catalog cannot be read", async () => {
      expect(await facts({ offeredModelIds: () => undefined })).toBe("authority");
    });

    it("when the approver is a remote device and there is no device reader", async () => {
      const host = await realHost();
      const deviceId = randomUUID();
      pairDevice(host, deviceId);
      const runId = await startAgent(host, { principal: { kind: "remote-device", deviceId } });
      await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
      const { device: _device, ...withoutDevices } = host.factSources;
      const reader = createScriptedWorkflowLiveFacts({
        ...withoutDevices,
        store: host.engine.store,
      });

      expect(host.engine.policy.liveFacts(runOf(host, runId))).toBe("hold");
      expect(reader(runOf(host, runId))).toBe("authority");
    });
  });

  describe("an extension no longer in force at Work's admission", () => {
    it("is journaled as an authority refusal at admission before Work answers, and pauses the run", async () => {
      const host = await realHost();
      const journaled: string[][] = [];
      // Work decides this from its own catalog (folderTurnService.test.ts); here it answers as it does then.
      vi.spyOn(host.engine.host.work, "startTurn").mockImplementation(async (_command, options) => {
        options.recordAuthorityRefusal?.();
        journaled.push(host.names(runId));
        throw new FolderTurnServiceError(
          decodeFolderTurnFailure({
            category: "unauthorized",
            message: "A selected extension is no longer installed, trusted and enabled.",
          }),
        );
      });
      const runId = await startAgent(host);

      await expectRefusedAsAuthority(host, runId);
      expect(journaled[0]).toContain("launch-refused");
      expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
        by: "receiver",
      });
    });
  });

  describe("a fact that changes at its real source while the receiver waits at the fence", () => {
    it("refuses as authority when the Project's binding moves", async () => {
      const host = await realHost();
      changeBeforeAdmission(host, async () => {
        const folder = join(host.directory, "moved");
        await mkdir(folder);
        const receipt = await host.boot.json("/api/desktop/project-binding-receipts", "POST", {
          windowId: host.windowId,
          projectType: "work",
          path: folder,
        });
        if (typeof receipt !== "object" || receipt === null || !("receiptId" in receipt)) {
          throw new Error("no binding receipt");
        }
        await host.boot.json("/api/projects/commands", "POST", {
          kind: "relink-project",
          projectId: host.projectId,
          expectedVersion: projectVersion(host),
          receiptId: receipt.receiptId,
        });
      });
      const runId = await startAgent(host);

      await expectRefusedAsAuthority(host, runId);
    });

    it("refuses as authority when the provider is disabled", async () => {
      const host = await realHost();
      changeBeforeAdmission(host, async () => {
        await host.boot.json("/api/providers/commands", "POST", {
          kind: "set-provider-enabled",
          instanceId: host.providerInstanceId,
          expectedVersion: providerVersion(host),
          enabled: false,
        });
      });
      const runId = await startAgent(host);

      await expectRefusedAsAuthority(host, runId);
    });

    it("refuses as authority when the provider no longer offers the model", async () => {
      const host = await realHost();
      changeBeforeAdmission(host, () => {
        const persistence = host.boot.persistence;
        const instanceId = decodeProviderInstanceId(host.providerInstanceId);
        const catalog = persistence.readProviderCatalog?.(instanceId);
        if (catalog === undefined) throw new Error("the provider has no catalog");
        const now = new Date().toISOString();
        persistence.journal.append({
          aggregate: { aggregateType: "provider-catalog", aggregateId: instanceId },
          expectedVersion: catalog.version,
          events: [
            {
              eventId: Schema.decodeUnknownSync(EventId)(randomUUID()),
              eventName: "provider.catalog-updated@1",
              eventVersion: 1,
              correlationId: Schema.decodeUnknownSync(CorrelationId)(randomUUID()),
              actor: {
                kind: "local-user" as const,
                actorId: Schema.decodeUnknownSync(ActorId)("00000000-0000-4000-8000-000000000002"),
              },
              occurredAt: Schema.decodeUnknownSync(UtcTimestamp)(now),
              payload: {
                snapshot: {
                  ...catalog,
                  version: Number(catalog.version) + 1,
                  models: catalog.models.filter(({ id }) => String(id) !== FIXTURE_MODEL),
                  updatedAt: now,
                },
              },
            },
          ],
        });
      });
      const runId = await startAgent(host);

      await expectRefusedAsAuthority(host, runId);
    });

    it("refuses as authority when the Project's execution posture changes", async () => {
      const host = await realHost();
      changeBeforeAdmission(host, async () => {
        await host.boot.json("/api/projects/commands", "POST", {
          kind: "change-work-project-permission-mode",
          projectId: host.projectId,
          expectedVersion: projectVersion(host),
          strict: true,
        });
      });
      const runId = await startAgent(host);

      await expectRefusedAsAuthority(host, runId);
    });

    it("refuses as authority when the approving device is narrowed", async () => {
      const host = await realHost();
      const deviceId = randomUUID();
      pairDevice(host, deviceId);
      changeBeforeAdmission(host, () => setDeviceLevel(host, deviceId, "approve-and-steer"));
      const runId = await startAgent(host, { principal: { kind: "remote-device", deviceId } });

      await expectRefusedAsAuthority(host, runId);
    });

    it("refuses as authority when the approving device is revoked", async () => {
      const host = await realHost();
      const deviceId = randomUUID();
      pairDevice(host, deviceId);
      changeBeforeAdmission(host, () => revokeDevice(host, deviceId));
      const runId = await startAgent(host, { principal: { kind: "remote-device", deviceId } });

      await expectRefusedAsAuthority(host, runId);
    });

    it("keeps an owner device the host honors as its person current without a pairing at Full", async () => {
      const host = await realHost();
      const deviceId = randomUUID();
      pairDevice(host, deviceId);
      setDeviceLevel(host, deviceId, "read-only");
      host.ownerDevices.add(deviceId);
      const runId = await startAgent(host, { principal: { kind: "remote-device", deviceId } });

      await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
      expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    });
  });
});

// ---------------------------------------------------------------------------
// The workflow service: the rows of the authority table for this slice's commands.

const SOURCE = 'export default workflow({ run: async (w) => { await w.agent("look"); } });\n';

async function serviceHost(): Promise<{
  readonly host: RealWorkflowHost;
  readonly fx: RealWorkflowService;
}> {
  const host = await realHost();
  const fx = host.workflowService();
  await fx.write("triage", SOURCE);
  return { host, fx };
}

/** Enables the workflow as the window does, and returns its definition id. */
async function enabled(fx: RealWorkflowService, name = "triage"): Promise<string> {
  const outcome = await fx.enableAs(fx.window, name);
  if (outcome.status !== "enabled") throw new Error(`enable refused: ${JSON.stringify(outcome)}`);
  return outcome.definitionId;
}

type ConfirmAnswer = "approved" | "denied" | "cancelled" | "expired" | "unavailable";

interface CallerState {
  level: ScriptedWorkflowLevel | undefined;
  plan: boolean;
  full: boolean;
  strict: boolean;
  exists: boolean;
  allowed: boolean;
  /** Runs while the person decides, and answers for them. */
  deciding: () => Promise<ConfirmAnswer> | ConfirmAnswer;
  asked: number;
}

/** An agent's thread as the tool's turn reads it: every answer is live and the test can move it. */
function agentCaller(
  host: RealWorkflowHost,
  threadId: string = randomUUID(),
): { readonly caller: ScriptedWorkflowAgentCaller; readonly state: CallerState } {
  const state: CallerState = {
    level: "full-access",
    plan: false,
    full: true,
    strict: false,
    exists: true,
    allowed: true,
    deciding: () => "approved",
    asked: 0,
  };
  const caller: ScriptedWorkflowAgentCaller = {
    threadId,
    projectId: host.projectId,
    liveLevel: () => state.level,
    inPlan: () => state.plan,
    fullAccess: () => state.full,
    strict: () => state.strict,
    threadExists: () => state.exists,
    allowed: () => state.allowed,
    confirm: async () => {
      state.asked += 1;
      return state.deciding();
    },
  };
  return { caller, state };
}

function startAs(
  fx: RealWorkflowService,
  commandId: string = randomUUID(),
  input: unknown = {},
  principal: ClientPrincipal = fx.window,
) {
  return fx.service.start(principal, { projectId: fx.projectId, name: "triage", input, commandId });
}

function actorOf(host: RealWorkflowHost, runId: string, eventName: string) {
  const events = host.boot.persistence.journal.replayAggregate({
    aggregateType: "scripted-workflow-run",
    aggregateId: runId,
    afterVersion: 0,
    limit: 100,
  });
  return events.find((event) => String(event.eventName).includes(eventName))?.actor;
}

function receiptOf(host: RealWorkflowHost, commandId: string) {
  return host.engine.store.projection.receipt(scriptedWorkflowReceiptId("command", commandId));
}

describe("the workflow service's authority table", () => {
  describe("the host's person", () => {
    it("is a window that holds the Project or a device paired at Full, and no other principal", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const [full, steer, readOnly, hub, grant] = [1, 2, 3, 4, 5].map(() => randomUUID());
      for (const id of [full, steer, readOnly, hub, grant]) {
        if (id !== undefined) pairDevice(host, id);
      }
      if (steer !== undefined) setDeviceLevel(host, steer, "approve-and-steer");
      if (readOnly !== undefined) setDeviceLevel(host, readOnly, "read-only");
      const principals: ReadonlyArray<readonly [string, ClientPrincipal]> = [
        ["window", fx.window],
        ["full", devicePrincipal(String(full))],
        ["approve-and-steer", devicePrincipal(String(steer), { accessLevel: "approve-and-steer" })],
        ["read-only", devicePrincipal(String(readOnly), { accessLevel: "read-only" })],
        ["hub-introduced", devicePrincipal(String(hub), { admittedBy: "hub-roster" })],
        ["agent-grant", devicePrincipal(String(grant), { origin: "octant-agent-access" })],
      ];

      const outcomes: Array<readonly [string, string]> = [];
      for (const [label, principal] of principals) {
        const outcome = await startAs(fx, `person-${label}`, { label }, principal);
        outcomes.push([label, outcome.status === "started" ? "started" : outcome.reason]);
      }

      expect(outcomes).toEqual([
        ["window", "started"],
        ["full", "started"],
        ["approve-and-steer", "not-the-person"],
        ["read-only", "not-the-person"],
        ["hub-introduced", "not-the-person"],
        ["agent-grant", "not-the-person"],
      ]);
    });

    it("is refused by a window whose workspace does not hold the Project", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      fx.held.delete(host.projectId);

      expect(await startAs(fx)).toEqual({ status: "refused", reason: "not-held" });
      expect(
        fx.service.runs({ kind: "person", principal: fx.window }, { projectId: host.projectId }),
      ).toEqual({ status: "refused", reason: "not-held" });
    });

    it("honors an owner device the host treats as its person, whatever level it was paired at", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const owner = randomUUID();
      pairDevice(host, owner);
      setDeviceLevel(host, owner, "read-only");
      host.ownerDevices.add(owner);

      expect((await startAs(fx, "owner-start", {}, devicePrincipal(owner))).status).toBe("started");
    });

    it("refuses a device narrowed between review and commit, and enables nothing", async () => {
      const { host, fx } = await serviceHost();
      const device = randomUUID();
      pairDevice(host, device);
      // A slow Enable: the device is narrowed while the file is described.
      fx.duringDescribe = () => setDeviceLevel(host, device, "approve-and-steer");

      const outcome = await fx.enableAs(devicePrincipal(device), "triage", "narrowed-enable");

      expect(outcome).toMatchObject({ status: "refused", reason: "unauthorized" });
      expect(
        host.engine.store.projection.definitionIdByName(host.projectId, "triage"),
      ).toBeUndefined();
      expect(receiptOf(host, "narrowed-enable")).toBeUndefined();
    });

    it("refuses a device narrowed since its request was authenticated, before the command is journaled", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const device = randomUUID();
      pairDevice(host, device);
      const principal = devicePrincipal(device);
      const started = await startAs(fx, "before-narrowing", {}, principal);
      if (started.status !== "started") throw new Error("the start was refused");
      setDeviceLevel(host, device, "approve-and-steer");
      const before = host.names(started.runId);

      const cancel = fx.service.command(principal, {
        kind: "cancel",
        runId: started.runId,
        commandId: "after-narrowing",
      });

      expect(cancel).toEqual({ status: "refused", reason: "not-the-person" });
      expect(host.names(started.runId)).toEqual(before);
    });
  });

  describe("a start when Workflows is turned off", () => {
    it("refuses a person's start whose file read finished after Workflows was turned off, and journals nothing", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const read = fx.definitions.currentDigest.bind(fx.definitions);
      vi.spyOn(fx.definitions, "currentDigest").mockImplementation(async (...args) => {
        const answer = await read(...args);
        host.policy.on = false;
        return answer;
      });

      expect(await startAs(fx, "off-while-reading")).toEqual({
        status: "refused",
        reason: "workflows-off",
      });
      expect(host.engine.store.projection.runIds()).toEqual([]);
      expect(receiptOf(host, "off-while-reading")).toBeUndefined();
    });

    it("answers a repeated command id with its first outcome after Disable and while Workflows is off", async () => {
      const { host, fx } = await serviceHost();
      const definitionId = await enabled(fx);
      const first = await startAs(fx, "again", { n: 1 });
      if (first.status !== "started") throw new Error("the start was refused");
      host.disable(definitionId);
      host.policy.on = false;

      expect(await startAs(fx, "again", { n: 1 })).toEqual({
        status: "started",
        runId: first.runId,
        repeated: true,
      });
      expect(await startAs(fx, "other-id", { n: 1 })).toEqual({
        status: "refused",
        reason: "workflows-off",
      });
      expect(host.engine.store.projection.runIds()).toEqual([first.runId]);
    });
  });

  describe("definitions whose file is gone", () => {
    it("a definition whose file was deleted stays listed as missing and can be disabled", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      await rm(join(host.directory, "project", ".octant", "workflows", "triage.ts"));
      const reader = { kind: "person", principal: fx.window } as const;

      const listed = await fx.service.definitions(reader, host.projectId);

      expect(listed).toMatchObject({
        status: "page",
        items: [{ name: "triage", file: { status: "missing" }, enabled: { active: true } }],
      });
      const disabled = await fx.service.disable(fx.window, {
        projectId: host.projectId,
        name: "triage",
        commandId: "disable-missing",
      });
      expect(disabled).toMatchObject({ status: "disabled" });
      expect(await fx.service.definitions(reader, host.projectId)).toMatchObject({
        items: [{ name: "triage", file: { status: "missing" }, enabled: { active: false } }],
      });
    });
  });

  describe("starting from the page", () => {
    it("refuses a file edited since review, a missing file and an unreadable one, and starts nothing", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const file = join(host.directory, "project", ".octant", "workflows", "triage.ts");

      await fx.write("triage", `${SOURCE}// edited\n`);
      expect(await startAs(fx, "edited")).toEqual({
        status: "refused",
        reason: "changed-since-review",
      });
      await rm(file);
      expect(await startAs(fx, "missing")).toEqual({ status: "refused", reason: "file-missing" });
      await mkdir(file);
      expect(await startAs(fx, "unreadable")).toEqual({
        status: "refused",
        reason: "file-unreadable",
      });

      expect(host.engine.store.projection.runIds()).toEqual([]);
    });

    it("answers a lost answer's retry from its receipt even after the file changed", async () => {
      const { fx } = await serviceHost();
      await enabled(fx);
      const first = await startAs(fx, "lost-answer");
      if (first.status !== "started") throw new Error("the start was refused");

      await fx.write("triage", `${SOURCE}// edited after the answer was lost\n`);

      expect(await startAs(fx, "lost-answer")).toEqual({
        status: "started",
        runId: first.runId,
        repeated: true,
      });
    });

    it("is refused while Workflows is off, and a repeat of an earlier start still answers", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const first = await startAs(fx, "before-off");
      if (first.status !== "started") throw new Error("the start was refused");
      host.policy.on = false;

      expect(await startAs(fx, "while-off")).toEqual({
        status: "refused",
        reason: "workflows-off",
      });
      expect(await startAs(fx, "before-off")).toMatchObject({ status: "started", repeated: true });
    });
  });

  describe("receipts", () => {
    it("answers a repeated command with its first outcome only after authority is checked again", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const device = randomUUID();
      pairDevice(host, device);
      const principal = devicePrincipal(device);
      const first = await startAs(fx, "repeat-me", { n: 1 }, principal);
      if (first.status !== "started") throw new Error("the start was refused");

      expect(await startAs(fx, "repeat-me", { n: 1 }, principal)).toEqual({
        status: "started",
        runId: first.runId,
        repeated: true,
      });
      setDeviceLevel(host, device, "read-only");
      expect(await startAs(fx, "repeat-me", { n: 1 }, principal)).toEqual({
        status: "refused",
        reason: "not-the-person",
      });
      expect(host.engine.store.projection.runIds()).toEqual([first.runId]);
    });

    it("refuses the same command id for another value or another principal as command-id-reused", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const device = randomUUID();
      pairDevice(host, device);
      const first = await startAs(fx, "shared-id", { n: 1 });
      if (first.status !== "started") throw new Error("the start was refused");

      expect(await startAs(fx, "shared-id", { n: 2 })).toEqual({
        status: "refused",
        reason: "command-id-reused",
      });
      expect(await startAs(fx, "shared-id", { n: 1 }, devicePrincipal(device))).toEqual({
        status: "refused",
        reason: "command-id-reused",
      });
    });

    it("leaves no receipt for a refused command, so its id is still free", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const device = randomUUID();
      pairDevice(host, device);
      setDeviceLevel(host, device, "read-only");

      const refused = await startAs(
        fx,
        "freed",
        {},
        devicePrincipal(device, { accessLevel: "read-only" }),
      );

      expect(refused).toEqual({ status: "refused", reason: "not-the-person" });
      expect(receiptOf(host, "freed")).toBeUndefined();
      expect((await startAs(fx, "freed")).status).toBe("started");
    });

    it("refuses a command answering a pause that has moved on as pause-changed, with no receipt", async () => {
      const { host, fx } = await serviceHost();
      changeBeforeAdmission(host, async () => {
        await host.boot.json("/api/projects/commands", "POST", {
          kind: "change-work-project-permission-mode",
          projectId: host.projectId,
          expectedVersion: projectVersion(host),
          strict: true,
        });
      });
      const runId = await startAgent(host);
      await expectRefusedAsAuthority(host, runId);
      const pausedAt = runOf(host, runId).pause?.version ?? 0;

      const stale = fx.service.command(fx.window, {
        kind: "continue",
        runId,
        commandId: "stale-continue",
        pausedAt: pausedAt + 1,
      });

      expect(stale).toEqual({ status: "refused", reason: "pause-changed" });
      expect(receiptOf(host, "stale-continue")).toBeUndefined();
    });
  });

  describe("an agent", () => {
    it("starts with the key as its only receipt, and a repeat answers without asking again", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      state.full = false;
      state.strict = true;

      const first = await fx.service.agentStart(caller, {
        name: "triage",
        input: { n: 1 },
        key: "k1",
      });
      const again = await fx.service.agentStart(caller, {
        name: "triage",
        input: { n: 1 },
        key: "k1",
      });
      const reused = await fx.service.agentStart(caller, {
        name: "triage",
        input: { n: 2 },
        key: "k1",
      });

      if (first.status !== "started") throw new Error(`the start was refused: ${first.reason}`);
      expect(again).toEqual({ status: "started", runId: first.runId, repeated: true });
      expect(reused).toEqual({ status: "refused", reason: "key-reused" });
      expect(state.asked).toBe(1);
      expect(host.engine.store.projection.runIds()).toEqual([first.runId]);
      expect(first.runId).toBe(
        scriptedWorkflowAgentRunId(
          caller.threadId,
          host.engine.store.projection.definitionIdByName(host.projectId, "triage") ?? "",
          "k1",
        ),
      );
    });

    it("is refused a key past 128 bytes, and in Plan every write but not a validation or a read", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);

      expect(
        await fx.service.agentStart(caller, { name: "triage", input: {}, key: "k".repeat(129) }),
      ).toEqual({ status: "refused", reason: "invalid-key" });

      state.plan = true;
      expect(
        await fx.service.agentStart(caller, { name: "triage", input: {}, key: "plan" }),
      ).toEqual({
        status: "refused",
        reason: "plan-mode",
      });
      const reader = { kind: "agent", caller } as const;
      expect((await fx.service.definitions(reader, host.projectId)).status).toBe("page");
      expect(fx.service.runs(reader, { projectId: host.projectId }).status).toBe("page");
      expect(
        await fx.service.validate(reader, {
          projectId: host.projectId,
          name: "triage",
          choices: fx.choices,
        }),
      ).toMatchObject({ status: "valid" });
    });

    it("starts only a workflow at or below the thread's live level", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);

      state.level = "ask-first";
      expect(
        await fx.service.agentStart(caller, { name: "triage", input: {}, key: "low" }),
      ).toEqual({
        status: "refused",
        reason: "level-exceeds-thread",
      });
      state.level = "auto";
      expect(
        (await fx.service.agentStart(caller, { name: "triage", input: {}, key: "equal" })).status,
      ).toBe("started");
    });

    it("answers a repeated key with its first outcome after Disable and a drop in the thread's level", async () => {
      const { host, fx } = await serviceHost();
      const definitionId = await enabled(fx);
      const { caller, state } = agentCaller(host);
      const first = await fx.service.agentStart(caller, { name: "triage", input: {}, key: "k1" });
      if (first.status !== "started") throw new Error("the start was refused");
      host.disable(definitionId);
      state.level = "ask-first";

      expect(await fx.service.agentStart(caller, { name: "triage", input: {}, key: "k1" })).toEqual(
        { status: "started", runId: first.runId, repeated: true },
      );
      state.plan = true;
      expect(await fx.service.agentStart(caller, { name: "triage", input: {}, key: "k1" })).toEqual(
        { status: "refused", reason: "plan-mode" },
      );
    });

    it("does not confirm to an agent that a run of another Project exists", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const owner = agentCaller(host);
      const owned = await fx.service.agentStart(owner.caller, {
        name: "triage",
        input: {},
        key: "own",
      });
      if (owned.status !== "started") throw new Error("the start was refused");
      const outside = agentCaller(host);
      const elsewhere = { ...outside.caller, projectId: randomUUID() };

      expect(fx.service.agentCancel(elsewhere, owned.runId)).toEqual({
        status: "refused",
        reason: "not-found",
      });
    });

    it("journals an agent's cancel reason redacted and within 2 KiB", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller } = agentCaller(host);
      const owned = await fx.service.agentStart(caller, { name: "triage", input: {}, key: "own" });
      if (owned.status !== "started") throw new Error("the start was refused");
      const secret = `sk-${"AbCdEfGh12345678".repeat(2)}`;

      expect(
        fx.service.agentCancel(caller, owned.runId, `Stopped: ${secret} ${"x".repeat(4_000)}`),
      ).toEqual({ status: "done" });
      await host.settle(owned.runId);

      const cancel = eventsNamed(host, owned.runId, "cancel-requested")[0]?.payload;
      const reason = cancel?.reason ?? "";
      expect(reason.length).toBeGreaterThan(0);
      expect(reason).not.toContain(secret);
      expect(new TextEncoder().encode(reason).length).toBeLessThanOrEqual(2 * 1_024);
    });

    it("reads and validates only its own Project, and starts nothing in another", async () => {
      const { host, fx } = await serviceHost();
      const { caller } = agentCaller(host);
      const other = { kind: "agent", caller: { ...caller, projectId: randomUUID() } } as const;

      expect(fx.service.runs(other, { projectId: host.projectId })).toEqual({
        status: "refused",
        reason: "not-held",
      });
      expect(
        await fx.service.validate(other, {
          projectId: host.projectId,
          name: "triage",
          choices: fx.choices,
        }),
      ).toEqual({ status: "refused", reason: "not-held" });
    });

    it("cancels a run its thread owns without asking, and not another thread's run, nor in Plan", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      state.full = false;
      state.strict = true;
      const owned = await fx.service.agentStart(caller, { name: "triage", input: {}, key: "own" });
      if (owned.status !== "started") throw new Error("the start was refused");
      const stranger = agentCaller(host);

      state.plan = true;
      expect(fx.service.agentCancel(caller, owned.runId)).toEqual({
        status: "refused",
        reason: "plan-mode",
      });
      state.plan = false;
      expect(fx.service.agentCancel(stranger.caller, owned.runId)).toEqual({
        status: "refused",
        reason: "not-owned",
      });
      expect(fx.service.agentCancel(caller, owned.runId)).toEqual({ status: "done" });
      await host.settle(owned.runId);

      const run = runOf(host, owned.runId);
      expect(run.ended?.payload.outcome).toBe("cancelled");
      const cancel = eventsNamed(host, owned.runId, "cancel-requested")[0]?.payload;
      expect(cancel).toMatchObject({ cause: "agent", by: { kind: "agent" } });
      // Stopping work asks nothing, even under Strict.
      expect(state.asked).toBe(1);
    });
  });

  describe("an agent's start under Strict", () => {
    async function strictStart(
      change: (
        host: RealWorkflowHost,
        fx: RealWorkflowService,
        state: CallerState,
      ) => Promise<void> | void,
    ) {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      state.full = false;
      state.strict = true;
      state.level = "auto";
      state.deciding = async () => {
        await change(host, fx, state);
        return "approved" as const;
      };
      const outcome = await fx.service.agentStart(caller, {
        name: "triage",
        input: {},
        key: "asked",
      });
      return { host, outcome, state };
    }

    it("asks first and starts the run when the person approves", async () => {
      const { host, outcome, state } = await strictStart(() => undefined);

      expect(outcome.status).toBe("started");
      expect(state.asked).toBe(1);
      expect(host.engine.store.projection.runIds()).toHaveLength(1);
    });

    it("does not ask at Full access", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      state.strict = true;

      expect(
        (await fx.service.agentStart(caller, { name: "triage", input: {}, key: "full" })).status,
      ).toBe("started");
      expect(state.asked).toBe(0);
    });

    it("refuses when the person declines or no ask can be made, and starts nothing", async () => {
      const declined = await strictStart(() => undefined);
      expect(declined.outcome.status).toBe("started");

      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      state.full = false;
      state.strict = true;
      state.deciding = () => "denied";
      expect(await fx.service.agentStart(caller, { name: "triage", input: {}, key: "no" })).toEqual(
        {
          status: "refused",
          reason: "confirmation-declined",
        },
      );
      const { confirm: _confirm, ...withoutConfirm } = caller;
      expect(
        await fx.service.agentStart(withoutConfirm, { name: "triage", input: {}, key: "none" }),
      ).toEqual({
        status: "refused",
        reason: "confirmation-unavailable",
      });
      expect(host.engine.store.projection.runIds()).toEqual([]);
    });

    it("refuses as workflows-off when Workflows was turned off while the person decided", async () => {
      const { host, outcome } = await strictStart((turnedOff) => {
        turnedOff.policy.on = false;
      });

      expect(outcome).toEqual({ status: "refused", reason: "workflows-off" });
      expect(host.engine.store.projection.runIds()).toEqual([]);
    });

    it("re-checks Plan after the person approved", async () => {
      const { host, outcome } = await strictStart((_host, _fx, state) => {
        state.plan = true;
      });

      expect(outcome).toEqual({ status: "refused", reason: "plan-mode" });
      expect(host.engine.store.projection.runIds()).toEqual([]);
    });

    it("re-checks that the calling thread still exists, and its Project authority", async () => {
      const gone = await strictStart((_host, _fx, state) => {
        state.exists = false;
      });
      expect(gone.outcome).toEqual({ status: "refused", reason: "thread-gone" });

      const lost = await strictStart((_host, _fx, state) => {
        state.allowed = false;
      });
      expect(lost.outcome).toEqual({ status: "refused", reason: "not-held" });
    });

    it("re-checks the thread's live level after the person approved", async () => {
      const { outcome } = await strictStart((_host, _fx, state) => {
        state.level = "ask-first";
      });

      expect(outcome).toEqual({ status: "refused", reason: "level-exceeds-thread" });
    });

    it("refuses as revision-changed when another revision was enabled while the person decided", async () => {
      const { host, outcome } = await strictStart(async (_host, fx) => {
        await fx.write("triage", `${SOURCE}// a newer revision\n`);
        const second = await fx.enableAs(fx.window);
        if (second.status !== "enabled") throw new Error("the second enable was refused");
      });

      expect(outcome).toEqual({ status: "refused", reason: "revision-changed" });
      expect(host.engine.store.projection.runIds()).toEqual([]);
    });
  });

  describe("a step thread", () => {
    it("may read and validate but is refused every write until its run ends", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const started = await startAs(fx);
      if (started.status !== "started") throw new Error("the start was refused");
      const runId = started.runId;
      await host.engine.driver.idle();
      host.script(runId).agent("triage", { brief: "[fx:authority] Label the report." });
      await vi.waitFor(
        () =>
          expect(
            host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1)),
          ).toBeDefined(),
        WAIT,
      );
      const threadId =
        host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))
          ?.workflowLinkedThreadId ?? "";
      const { caller } = agentCaller(host, threadId);
      const reader = { kind: "agent", caller } as const;

      expect(fx.service.runs(reader, { projectId: host.projectId }).status).toBe("page");
      expect(
        (
          await fx.service.validate(reader, {
            projectId: host.projectId,
            name: "triage",
            choices: fx.choices,
          })
        ).status,
      ).toBe("valid");
      expect(
        await fx.service.agentStart(caller, { name: "triage", input: {}, key: "from-step" }),
      ).toEqual({
        status: "refused",
        reason: "from-workflow-step",
      });
      expect(fx.service.agentCancel(caller, runId)).toEqual({
        status: "refused",
        reason: "from-workflow-step",
      });

      fx.service.command(fx.window, { kind: "cancel", runId, commandId: "end-the-run" });
      await host.settle(runId);
      await vi.waitFor(() => expect(runOf(host, runId).ended).toBeDefined(), WAIT);

      expect(
        await fx.service.agentStart(caller, { name: "triage", input: {}, key: "after-end" }),
      ).toMatchObject({ status: "started" });
    });
  });

  describe("a question", () => {
    const QUESTION = { title: "Open a pull request?", choices: ["Open", "Hold"] };

    /** Enables a workflow of its own, starts it and leaves one question open. */
    async function asking(
      host: RealWorkflowHost,
      fx: RealWorkflowService,
      name: string,
    ): Promise<{ readonly runId: string; readonly requestId: string }> {
      await fx.write(name, SOURCE);
      const definitionId = await enabled(fx, name);
      const runId = await host.startRun(definitionId);
      host.script(runId).ask("ship", QUESTION);
      await host.settle(runId);
      return { runId, requestId: scriptedWorkflowQuestionRequestId(runId, 1, 1) };
    }

    const answerOf = (
      fx: RealWorkflowService,
      principal: ClientPrincipal,
      asked: { readonly runId: string; readonly requestId: string },
      commandId: string,
    ) =>
      fx.service.command(principal, {
        kind: "answer",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 1,
        choice: "Open",
        commandId,
      });

    const withdrawOf = (
      fx: RealWorkflowService,
      principal: ClientPrincipal,
      asked: { readonly runId: string; readonly requestId: string },
      commandId: string,
    ) =>
      fx.service.command(principal, {
        kind: "withdraw",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 1,
        commandId,
      });

    it("is answered or withdrawn by a window, a device paired at Full and an owner device, and by no other principal", async () => {
      const { host, fx } = await serviceHost();
      const [full, steer, readOnly, hub, grant, owner] = [1, 2, 3, 4, 5, 6].map(() => randomUUID());
      for (const id of [full, steer, readOnly, hub, grant, owner]) {
        if (id !== undefined) pairDevice(host, id);
      }
      if (steer !== undefined) setDeviceLevel(host, steer, "approve-and-steer");
      if (readOnly !== undefined) setDeviceLevel(host, readOnly, "read-only");
      if (owner !== undefined) {
        setDeviceLevel(host, owner, "read-only");
        host.ownerDevices.add(owner);
      }
      const refused: ReadonlyArray<readonly [string, ClientPrincipal]> = [
        ["approve-and-steer", devicePrincipal(String(steer), { accessLevel: "approve-and-steer" })],
        ["read-only", devicePrincipal(String(readOnly), { accessLevel: "read-only" })],
        ["hub-introduced", devicePrincipal(String(hub), { admittedBy: "hub-roster" })],
        ["agent-grant", devicePrincipal(String(grant), { origin: "octant-agent-access" })],
      ];
      const open = await asking(host, fx, "refused-all");
      for (const [label, principal] of refused) {
        expect(await answerOf(fx, principal, open, `answer-${label}`), label).toEqual({
          status: "refused",
          reason: "not-the-person",
        });
        expect(withdrawOf(fx, principal, open, `withdraw-${label}`), label).toEqual({
          status: "refused",
          reason: "not-the-person",
        });
        expect(receiptOf(host, `answer-${label}`)).toBeUndefined();
      }
      expect(runOf(host, open.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();

      const byWindow = await asking(host, fx, "by-window");
      const byDevice = await asking(host, fx, "by-device");
      const byOwner = await asking(host, fx, "by-owner");
      expect(withdrawOf(fx, fx.window, byWindow, "window-withdraw").status).toBe("done");
      expect(
        await answerOf(fx, devicePrincipal(String(full)), byDevice, "full-answer"),
      ).toMatchObject({ status: "done" });
      expect(
        await answerOf(fx, devicePrincipal(String(owner)), byOwner, "owner-answer"),
      ).toMatchObject({ status: "done" });
      expect(actorOf(host, byWindow.runId, "step-settled")?.kind).toBe("local-user");
      expect(actorOf(host, byDevice.runId, "step-settled")).toMatchObject({
        kind: "remote-device",
        deviceId: full,
      });
    });

    it("refuses a window that does not hold the Project, and a device narrowed since its request was authenticated", async () => {
      const { host, fx } = await serviceHost();
      const asked = await asking(host, fx, "narrowed");
      const device = randomUUID();
      pairDevice(host, device);
      const principal = devicePrincipal(device);

      setDeviceLevel(host, device, "approve-and-steer");
      expect(await answerOf(fx, principal, asked, "after-narrowing")).toEqual({
        status: "refused",
        reason: "not-the-person",
      });
      setDeviceLevel(host, device, "full");
      fx.held.delete(host.projectId);
      expect(await answerOf(fx, fx.window, asked, "not-held")).toEqual({
        status: "refused",
        reason: "not-held",
      });
      expect(runOf(host, asked.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
      expect(receiptOf(host, "after-narrowing")).toBeUndefined();
      expect(receiptOf(host, "not-held")).toBeUndefined();
    });

    it("answers a repeat with its first outcome only after authority is checked again", async () => {
      const { host, fx } = await serviceHost();
      const asked = await asking(host, fx, "repeated");
      const device = randomUUID();
      pairDevice(host, device);
      const principal = devicePrincipal(device);
      const first = await answerOf(fx, principal, asked, "answer-once");
      if (first.status !== "done") throw new Error("the answer was refused");

      expect(await answerOf(fx, principal, asked, "answer-once")).toEqual({
        ...first,
        repeated: true,
      });
      // Another principal, or the same id for another question, is not a repeat.
      expect(await answerOf(fx, fx.window, asked, "answer-once")).toEqual({
        status: "refused",
        reason: "command-id-reused",
      });
      expect(await withdrawOf(fx, principal, asked, "answer-once")).toEqual({
        status: "refused",
        reason: "command-id-reused",
      });
      setDeviceLevel(host, device, "read-only");
      expect(await answerOf(fx, principal, asked, "answer-once")).toEqual({
        status: "refused",
        reason: "not-the-person",
      });
      expect(
        host.engine.store.projection
          .runEvents(asked.runId)
          .filter((e) => e.name === "step-settled"),
      ).toHaveLength(1);
    });

    it("is listed only to the host's person, for the Projects the reader holds", async () => {
      const { host, fx } = await serviceHost();
      const asked = await asking(host, fx, "listed");
      const full = randomUUID();
      const narrowed = randomUUID();
      pairDevice(host, full);
      pairDevice(host, narrowed);
      setDeviceLevel(host, narrowed, "approve-and-steer");
      const scopeId = String(host.windowId);

      const listed = fx.service.questions({ scopeId, principal: fx.window });
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        kind: "workflow-question",
        requestId: asked.requestId,
        runId: asked.runId,
        attempt: 1,
        workflow: "listed",
        projectId: host.projectId,
        mode: "work",
        step: "ship",
        title: QUESTION.title,
        choices: [{ value: "Open" }, { value: "Hold" }],
      });
      expect(listed[0]?.deadline).toBeUndefined();
      expect(fx.service.questions({ scopeId, principal: devicePrincipal(full) })).toHaveLength(1);
      expect(
        fx.service.questions({
          scopeId,
          principal: devicePrincipal(narrowed, { accessLevel: "approve-and-steer" }),
        }),
      ).toEqual([]);
      expect(
        fx.service.questions({
          scopeId,
          principal: devicePrincipal(randomUUID(), { origin: "octant-agent-access" }),
        }),
      ).toEqual([]);
      fx.held.delete(host.projectId);
      expect(fx.service.questions({ scopeId, principal: fx.window })).toEqual([]);
    });
  });

  describe("a signal", () => {
    const WAIT = { signal: true, timeout: "10 minutes" };

    /** Enables a workflow of its own, starts it and leaves one signal wait open. */
    async function waiting(
      host: RealWorkflowHost,
      fx: RealWorkflowService,
      name: string,
    ): Promise<{ readonly runId: string; readonly waitId: string }> {
      await fx.write(name, SOURCE);
      const definitionId = await enabled(fx, name);
      const runId = await host.startRun(definitionId);
      host.script(runId).wait("go", WAIT);
      await host.settle(runId);
      return { runId, waitId: "1:1" };
    }

    const signalOf = (
      fx: RealWorkflowService,
      principal: ClientPrincipal,
      wait: { readonly runId: string; readonly waitId: string },
      signalId: string,
      value: unknown = { go: true },
    ) => fx.service.signal(principal, { ...wait, signalId, value });

    const signalReceiptOf = (host: RealWorkflowHost, runId: string, signalId: string) =>
      host.engine.store.projection.receipt(scriptedWorkflowReceiptId(`signal:${runId}`, signalId));

    it("is sent by a window, a device paired at Full and an owner device, and by no other principal", async () => {
      const { host, fx } = await serviceHost();
      const [full, steer, readOnly, hub, grant, owner] = [1, 2, 3, 4, 5, 6].map(() => randomUUID());
      for (const id of [full, steer, readOnly, hub, grant, owner]) {
        if (id !== undefined) pairDevice(host, id);
      }
      if (steer !== undefined) setDeviceLevel(host, steer, "approve-and-steer");
      if (readOnly !== undefined) setDeviceLevel(host, readOnly, "read-only");
      if (owner !== undefined) {
        setDeviceLevel(host, owner, "read-only");
        host.ownerDevices.add(owner);
      }
      const refused: ReadonlyArray<readonly [string, ClientPrincipal]> = [
        ["approve-and-steer", devicePrincipal(String(steer), { accessLevel: "approve-and-steer" })],
        ["read-only", devicePrincipal(String(readOnly), { accessLevel: "read-only" })],
        ["hub-introduced", devicePrincipal(String(hub), { admittedBy: "hub-roster" })],
        ["agent-grant", devicePrincipal(String(grant), { origin: "octant-agent-access" })],
      ];
      const open = await waiting(host, fx, "refused-all");
      for (const [label, principal] of refused) {
        expect(signalOf(fx, principal, open, `sig-${label}`), label).toEqual({
          status: "refused",
          reason: "not-the-person",
        });
        expect(signalReceiptOf(host, open.runId, `sig-${label}`)).toBeUndefined();
      }
      expect(runOf(host, open.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();

      const byWindow = await waiting(host, fx, "by-window");
      const byDevice = await waiting(host, fx, "by-device");
      const byOwner = await waiting(host, fx, "by-owner");
      expect(signalOf(fx, fx.window, byWindow, "sig-window").status).toBe("done");
      expect(signalOf(fx, devicePrincipal(String(full)), byDevice, "sig-full")).toMatchObject({
        status: "done",
      });
      expect(signalOf(fx, devicePrincipal(String(owner)), byOwner, "sig-owner")).toMatchObject({
        status: "done",
      });
      expect(actorOf(host, byWindow.runId, "step-settled")?.kind).toBe("local-user");
      expect(actorOf(host, byDevice.runId, "step-settled")).toMatchObject({
        kind: "remote-device",
        deviceId: full,
      });
    });

    it("is refused for a window that does not hold the Project, and a device narrowed since its request was authenticated", async () => {
      const { host, fx } = await serviceHost();
      const wait = await waiting(host, fx, "narrowed");
      const device = randomUUID();
      pairDevice(host, device);

      setDeviceLevel(host, device, "approve-and-steer");
      expect(signalOf(fx, devicePrincipal(device), wait, "sig-narrowed")).toEqual({
        status: "refused",
        reason: "not-the-person",
      });
      fx.held.delete(host.projectId);
      expect(signalOf(fx, fx.window, wait, "sig-not-held")).toEqual({
        status: "refused",
        reason: "not-held",
      });
      expect(runOf(host, wait.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
      expect(signalReceiptOf(host, wait.runId, "sig-narrowed")).toBeUndefined();
      expect(signalReceiptOf(host, wait.runId, "sig-not-held")).toBeUndefined();
    });

    it("answers a repeat with its first outcome only after authority is checked again", async () => {
      const { host, fx } = await serviceHost();
      const wait = await waiting(host, fx, "repeated");
      const device = randomUUID();
      pairDevice(host, device);
      const principal = devicePrincipal(device);
      const first = signalOf(fx, principal, wait, "sig-once");
      if (first.status !== "done") throw new Error("the signal was refused");

      expect(signalOf(fx, principal, wait, "sig-once")).toEqual({ ...first, repeated: true });
      // Another principal is not a repeat.
      expect(signalOf(fx, fx.window, wait, "sig-once")).toEqual({
        status: "refused",
        reason: "signal-id-reused",
      });
      setDeviceLevel(host, device, "read-only");
      expect(signalOf(fx, principal, wait, "sig-once")).toEqual({
        status: "refused",
        reason: "not-the-person",
      });
      expect(
        host.engine.store.projection.runEvents(wait.runId).filter((e) => e.name === "step-settled"),
      ).toHaveLength(1);
    });

    it("is sent by an agent only to a run its thread owns, at or below its live level, and not in Plan", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      const started = await fx.service.agentStart(caller, {
        name: "triage",
        input: {},
        key: "own",
      });
      if (started.status !== "started") throw new Error("the start was refused");
      await host.settle(started.runId);
      host.script(started.runId).wait("go", WAIT);
      await host.settle(started.runId);
      const wait = { runId: started.runId, waitId: "1:1" };
      const stranger = agentCaller(host);

      expect(
        await fx.service.agentSignal(stranger.caller, { ...wait, signalId: "s1", value: 1 }),
      ).toEqual({
        status: "refused",
        reason: "not-owned",
      });
      state.plan = true;
      expect(await fx.service.agentSignal(caller, { ...wait, signalId: "s2", value: 1 })).toEqual({
        status: "refused",
        reason: "plan-mode",
      });
      state.plan = false;
      state.level = "ask-first";
      expect(await fx.service.agentSignal(caller, { ...wait, signalId: "s3", value: 1 })).toEqual({
        status: "refused",
        reason: "level-exceeds-thread",
      });
      state.level = "auto";
      expect(
        await fx.service.agentSignal(caller, { ...wait, signalId: "s4", value: 1 }),
      ).toMatchObject({
        status: "done",
        repeated: false,
      });
      expect(eventsNamed(host, started.runId, "step-settled")[0]?.payload).toMatchObject({
        signal: { signalId: "s4", by: { kind: "agent" } },
      });
      // The agent is never named by thread: its actor is the system, and `by` says whose act it was.
      expect(actorOf(host, started.runId, "step-settled")?.kind).toBe("system");
      expect(signalReceiptOf(host, started.runId, "s4")?.payload.principal).toEqual({
        kind: "agent",
      });
    });

    it("asks a Strict thread below Full access, then reads the thread's level again", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const { caller, state } = agentCaller(host);
      const started = await fx.service.agentStart(caller, {
        name: "triage",
        input: {},
        key: "own",
      });
      if (started.status !== "started") throw new Error("the start was refused");
      await host.settle(started.runId);
      host.script(started.runId).wait("go", WAIT);
      await host.settle(started.runId);
      const wait = { runId: started.runId, waitId: "1:1" };
      state.strict = true;
      state.full = false;
      state.asked = 0;
      state.deciding = () => {
        state.level = "ask-first";
        return "approved";
      };

      expect(await fx.service.agentSignal(caller, { ...wait, signalId: "s1", value: 1 })).toEqual({
        status: "refused",
        reason: "level-exceeds-thread",
      });
      expect(state.asked).toBe(1);
      expect(signalReceiptOf(host, started.runId, "s1")).toBeUndefined();
      expect(runOf(host, started.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
    });
  });

  describe("actors and by", () => {
    it("journals a person's start with the window or device that sent it, and an agent's with by and no thread", async () => {
      const { host, fx } = await serviceHost();
      await enabled(fx);
      const device = randomUUID();
      pairDevice(host, device);
      const byWindow = await startAs(fx, "actor-window");
      const byDevice = await startAs(fx, "actor-device", {}, devicePrincipal(device));
      const { caller } = agentCaller(host);
      const byAgent = await fx.service.agentStart(caller, {
        name: "triage",
        input: {},
        key: "actor-agent",
      });
      if (
        byWindow.status !== "started" ||
        byDevice.status !== "started" ||
        byAgent.status !== "started"
      ) {
        throw new Error("a start was refused");
      }

      expect(actorOf(host, byWindow.runId, "run-started")?.kind).toBe("local-user");
      expect(actorOf(host, byDevice.runId, "run-started")).toMatchObject({
        kind: "remote-device",
        deviceId: device,
      });
      expect(eventsNamed(host, byAgent.runId, "run-started")[0]?.payload).toMatchObject({
        origin: "agent",
        by: { kind: "agent" },
      });
      expect(JSON.stringify(actorOf(host, byAgent.runId, "run-started"))).not.toContain(
        caller.threadId,
      );
    });
  });
});

it("refuses trigger changes and repair from a restricted device before reading a definition", async () => {
  const host = await realHost();
  const principal = devicePrincipal(randomUUID(), { accessLevel: "read-only" });
  const scope = { projectId: host.projectId, name: "private-workflow" };
  const service = host.workflowService().service;
  expect(
    await service.triggers(principal, { kind: "repair-triggers", ...scope, expectedGeneration: 0 }),
  ).toEqual({
    status: "refused",
    reason: "not-the-person",
  });
  expect(
    await service.triggers(principal, {
      kind: "change-triggers",
      ...scope,
      expectedRevisionId: randomUUID(),
      expectedGeneration: 0,
      triggers: [],
    }),
  ).toEqual({
    status: "refused",
    reason: "not-the-person",
  });
});
