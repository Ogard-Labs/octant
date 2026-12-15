import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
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
import { decodeWorkTurnFailure } from "@octant/contracts";
import { WorkTurnServiceError } from "../work/workTurnService";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  createScriptedWorkflowLiveFacts,
  type ScriptedWorkflowAuthorityFactSources,
} from "./scriptedWorkflowAuthorityFacts";
import { FIXTURE_MODEL, RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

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

/** A device the host's person paired, current and at Full, as the device tables record it. */
function pairDevice(host: RealWorkflowHost, deviceId: string): void {
  const connection = host.boot.persistence.connection;
  const now = new Date();
  connection
    .prepare(
      `INSERT INTO remote_device_projection (
        device_id, host_id, device_key_fingerprint, device_public_key, device_label,
        origin, protocol_floor, credential_generation, created_at, expires_at, last_seen_at, state
      ) VALUES (?, 'host', ?, 'key', 'Phone', 'https://phone.example', 1, 1, ?, ?, ?, 'active')`,
    )
    .run(
      deviceId,
      "b".repeat(64),
      now.toISOString(),
      new Date(now.getTime() + 86_400_000).toISOString(),
      now.toISOString(),
    );
  connection
    .prepare(
      `INSERT INTO remote_security_audit_projection (
        event_kind, host_id, device_id, protocol_version, credential_generation,
        source_class, result_category, reason_code, correlation_id, occurred_at
      ) VALUES ('device-approved', 'host', ?, 1, 1, 'loopback', 'accepted', 'user-approved', ?, ?)`,
    )
    .run(deviceId, randomUUID(), now.toISOString());
}

function setDeviceLevel(host: RealWorkflowHost, deviceId: string, level: string): void {
  host.boot.persistence.connection
    .prepare(
      `INSERT INTO remote_device_access_level_projection (device_id, host_id, access_level, changed_at)
       VALUES (?, 'host', ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET access_level = excluded.access_level`,
    )
    .run(deviceId, level, new Date().toISOString());
}

function revokeDevice(host: RealWorkflowHost, deviceId: string): void {
  host.boot.persistence.connection
    .prepare(
      "UPDATE remote_device_projection SET state = 'revoked', revoked_at = ?, revoked_reason = 'test' WHERE device_id = ?",
    )
    .run(new Date().toISOString(), deviceId);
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
      // Work decides this from its own catalog (workTurnService.test.ts); here it answers as it does then.
      vi.spyOn(host.engine.host.work, "startTurn").mockImplementation(async (_command, options) => {
        options.recordAuthorityRefusal?.();
        journaled.push(host.names(runId));
        throw new WorkTurnServiceError(
          decodeWorkTurnFailure({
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
