import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeAutomationCommandResult,
  decodeAutomationDefinition,
  decodeAutomationThreadId,
  decodeWindowId,
  type AutomationCommand,
  type AutomationDefinition,
  type AutomationId,
  type UtcTimestamp,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  AutomationCommandService,
  type AutomationCommandServiceOptions,
} from "./automationCommandService";
import { prepareAutomationEventDefinition } from "./automationEventSources";
import { createRoutineManagementOperations } from "./routineTools";
import {
  AUTOMATION_BLOCKED,
  AUTOMATION_DEFINITION_AGGREGATE_TYPE,
  AutomationEventStore,
  registerAutomationEvents,
} from "./automationEventStore";
import { AutomationProjection, hydrateAutomationProjection } from "./automationProjection";
import { buildAutomationRunForOccurrence } from "./automationRunIdentity";
import {
  AUTOMATION_TEST_IDS,
  AUTOMATION_TEST_NOW,
  automationDefinitionDraftFixture,
  automationLocalWindowPrincipal,
  automationRemoteDevicePrincipal,
  automationWorkflowDraftFixture,
} from "./automationTestFixtures";

const directories: Array<string> = [];
const now = AUTOMATION_TEST_NOW;

const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: AUTOMATION_TEST_IDS.actor,
});

let uuidCounter = 5_000;
function nextUuid(): string {
  uuidCounter += 1;
  return `cd000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-automation-commands-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

interface Harness {
  readonly projection: AutomationProjection;
  readonly service: AutomationCommandService;
  readonly store: AutomationEventStore;
  readonly journal: Journal;
}

function createHarness(
  options: Pick<AutomationCommandServiceOptions, "coordinatorKeepsPlaybook"> = {},
): Harness {
  const connection = openConnection();
  const registry = registerAutomationEvents(new EventRegistry());
  const projection = new AutomationProjection();
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(projection),
    clock: () => now,
  });
  const store = new AutomationEventStore({ journal, uuid: nextUuid, actor });
  const service = new AutomationCommandService({
    store,
    projection,
    hostId: "local",
    clock: () => now,
    ...options,
  });
  return { projection, service, store, journal };
}

const principal = automationLocalWindowPrincipal();
const interactive = { kind: "interactive" } as const;

function automationId(suffix: string): AutomationId {
  return `ba000000-0000-4000-8000-00000000${suffix}` as AutomationId;
}

function createCommand(id: AutomationId, overrides: Record<string, unknown> = {}) {
  return {
    kind: "create-automation",
    automationId: id,
    expectedVersion: 0,
    principal,
    origin: interactive,
    definition: automationDefinitionDraftFixture(),
    ...overrides,
  } as unknown as AutomationCommand;
}

function created(harness: Harness, id: AutomationId): AutomationDefinition {
  const result = harness.service.execute(createCommand(id));
  expect(result.kind).toBe("automation-created");
  if (result.kind !== "automation-created") throw new Error("expected creation");
  return result.automation;
}

describe("automation command service", () => {
  it("creates an event automation a thread set up only with a source the host prepared for a person", async () => {
    const h = createHarness();
    const originThreadId = decodeAutomationThreadId("ba000000-0000-4000-8000-0000000000aa");
    let sourceAvailable = true;
    const prepared = await prepareAutomationEventDefinition({
      definition: automationDefinitionDraftFixture({
        displayName: "Build failed",
        missedRunPolicy: "skip",
        trigger: {
          kind: "integration-event",
          integrationId: "webhook",
          sourceId: "incoming",
          filters: { endpointId: "endpoint-1", replayKey: "{{body.id}}" },
          pollMinutes: 1,
          automaticStartLimit: 8,
        },
      }),
      sources: {
        choices: async () => [],
        bind: async () => ({
          identity: "a".repeat(64),
          label: "Build failed",
          semantics: "append" as const,
          current: () => sourceAvailable,
          read: async () => ({ kind: "complete" as const, events: [] }),
        }),
      },
      rearm: false,
      current: () => true,
      signal: new AbortController().signal,
      now: () => now as UtcTimestamp,
    });
    if (prepared === undefined) throw new Error("expected a prepared source");
    const create = (id: AutomationId, overrides: Record<string, unknown> = {}) =>
      createCommand(id, { definition: prepared.definition, ...overrides });
    const blocked = { kind: "automation-command-failed", reason: "blocked" };

    // The thread's own words prove no source, and a device below Full access is not the person.
    expect(h.service.execute(create(automationId("7701")), { originThreadId })).toMatchObject(
      blocked,
    );
    expect(
      h.service.execute(
        create(automationId("7702"), { principal: automationRemoteDevicePrincipal() }),
        { originThreadId },
        undefined,
        prepared,
      ),
    ).toMatchObject(blocked);
    // A definition that says anything else than what was prepared is refused too.
    expect(
      h.service.execute(
        createCommand(automationId("7703"), {
          definition: { ...prepared.definition, taskPrompt: "Something else." },
        }),
        { originThreadId },
        undefined,
        prepared,
      ),
    ).toMatchObject(blocked);

    const made = h.service.execute(
      create(automationId("7704")),
      { originThreadId },
      undefined,
      prepared,
    );
    expect(made).toMatchObject({
      kind: "automation-created",
      automation: { originThreadId, trigger: { kind: "integration-event" } },
    });

    sourceAvailable = false;
    expect(
      h.service.execute(create(automationId("7705")), { originThreadId }, undefined, prepared),
    ).toMatchObject(blocked);
  });

  it("refuses public creation and conversion of workflow bindings before appending anything", () => {
    const h = createHarness();
    const id = automationId("3991");
    const definition = automationWorkflowDraftFixture();
    const attempt = createCommand(id, { definition });
    const blocked = {
      kind: "automation-command-failed",
      reason: "blocked",
      message: expect.stringContaining(definition.workflow.name),
    };
    expect(h.service.execute(attempt)).toMatchObject(blocked);
    expect(
      h.service.execute(attempt, {
        originThreadId: decodeAutomationThreadId(AUTOMATION_TEST_IDS.run),
      }),
    ).toMatchObject(blocked);
    expect(h.projection.getDefinition(id)).toBeUndefined();

    const ordinary = created(h, id);
    const update = (automationId: AutomationId, draft: unknown) =>
      createCommand(automationId, {
        kind: "update-automation",
        expectedVersion: 1,
        definition: draft,
      });
    expect(h.service.execute(update(id, definition))).toMatchObject(blocked);
    expect(h.projection.getDefinition(id)).toEqual(ordinary);

    const {
      taskPrompt: _prompt,
      executionProfile: _execution,
      authorityProfile: _authority,
      deliveryTarget: _delivery,
      ...record
    } = ordinary;
    const bound = decodeAutomationDefinition({
      ...record,
      ...definition,
      id: automationId("3992"),
    });
    h.store.appendDefinitionCreated({ automation: bound });
    expect(h.service.execute(update(bound.id, automationDefinitionDraftFixture()))).toMatchObject(
      blocked,
    );
    expect(
      h.service.execute({
        kind: "archive-automation",
        automationId: bound.id,
        expectedVersion: bound.version,
        principal,
        origin: interactive,
      }),
    ).toMatchObject(blocked);
    expect(h.projection.getDefinition(bound.id)).toEqual(bound);
  });

  it("creates a definition with due state, strict receipts, and journal replayability", () => {
    const { service, projection } = createHarness();
    const result = service.execute(createCommand(automationId("3001")));
    expect(() => decodeAutomationCommandResult(result)).not.toThrow();
    expect(result.kind).toBe("automation-created");
    if (result.kind !== "automation-created") return;
    expect(result.automation).toMatchObject({
      id: automationId("3001"),
      lifecycle: "enabled",
      definitionRevision: 1,
      version: 1,
      createdBy: principal,
      updatedBy: principal,
    });
    // Once triggers keep their exact configured instant as the due state.
    const trigger = result.automation.trigger;
    if (trigger.kind !== "once") throw new Error("expected a once trigger");
    expect(result.automation.nextDueAt).toBe(trigger.scheduledAt);
    expect(projection.getDefinition(automationId("3001"))).toEqual(result.automation);

    // A duplicate create for the same id is a typed stale-version conflict.
    const duplicate = service.execute(createCommand(automationId("3001")));
    expect(duplicate).toMatchObject({
      kind: "automation-command-failed",
      reason: "stale-version",
    });
  });

  it("creates a definition paused from its first journaled event when asked", () => {
    const { service, projection } = createHarness();
    const result = service.execute(
      createCommand(automationId("3002"), { initialLifecycle: "paused" }),
    );
    expect(result.kind).toBe("automation-created");
    expect(projection.getDefinition(automationId("3002"))).toMatchObject({
      lifecycle: "paused",
      nextDueAt: null,
      version: 1,
    });
  });

  it("creates weekly-local definitions with durable resolution evidence", () => {
    const { service } = createHarness();
    const result = service.execute(
      createCommand(automationId("3011"), {
        definition: automationDefinitionDraftFixture({
          trigger: {
            kind: "weekly-local",
            weekdays: [1, 3],
            localTime: "09:30",
            timeZone: "Europe/Copenhagen",
          } as never,
        }),
      }),
    );
    expect(result.kind).toBe("automation-created");
    if (result.kind !== "automation-created") return;
    expect(result.automation.nextDueAt).not.toBeNull();
    expect(result.automation.nextDueResolution).toMatchObject({
      timeZone: "Europe/Copenhagen",
      resolvedLocalTime: "09:30",
    });
  });

  it("journals a routine a paired device made, changed and paused with the device as their actor, and a local window's as the store's own", () => {
    const deviceId = "ba000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId };
    const actorsBy = (by: AutomationCommand["principal"]) => {
      const harness = createHarness();
      const id = automationId("00d2");
      const made = harness.service.execute(createCommand(id, { principal: by }));
      if (made.kind !== "automation-created") throw new Error(`expected creation: ${made.kind}`);
      const changed = harness.service.execute({
        ...createCommand(id, { principal: by }),
        kind: "update-automation",
        expectedVersion: made.automation.version,
        definition: automationDefinitionDraftFixture({ displayName: "Renamed" }),
      } as unknown as AutomationCommand);
      if (changed.kind !== "automation-updated")
        throw new Error(`expected update: ${changed.kind}`);
      const paused = harness.service.execute({
        kind: "pause-automation",
        automationId: id,
        expectedVersion: changed.automation.version,
        principal: by,
        origin: interactive,
      } as unknown as AutomationCommand);
      expect(paused.kind).toBe("automation-paused");
      return harness.journal
        .replay({ afterSequence: 0 as never, limit: 100 } as never)
        .map((event) => event.actor);
    };

    // The principal is the one the gateway authenticated, admission included.
    const byDevice = actorsBy({
      ...automationRemoteDevicePrincipal(),
      deviceId,
      admittedBy: "host-person",
    } as never);
    expect(byDevice).toEqual([device, device, device]);
    expect(actorsBy(principal)).toEqual([actor, actor, actor]);
  });

  it("rejects automation-origin mutation before any side effect", () => {
    const { service, projection } = createHarness();
    const origin = {
      kind: "automation-run",
      automationId: AUTOMATION_TEST_IDS.otherAutomation,
      runId: AUTOMATION_TEST_IDS.run,
      occurrenceKey: "manual:recursion",
    } as const;
    const result = service.execute(createCommand(automationId("3021"), { origin }));
    expect(result).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(projection.getDefinition(automationId("3021"))).toBeUndefined();
  });

  it("saves a routine with a Full access execution profile", () => {
    const { service } = createHarness();
    const draft = automationDefinitionDraftFixture();
    const result = service.execute(
      createCommand(automationId("3031"), {
        definition: {
          ...draft,
          executionProfile: { ...draft.executionProfile, executionPolicy: "full-access" },
        },
      }),
    );
    expect(result).toMatchObject({
      kind: "automation-created",
      automation: { executionProfile: { executionPolicy: "full-access" } },
    });
  });

  it("updates with expected version, bumps revision, and rejects stale versions", () => {
    const harness = createHarness();
    const { service } = harness;
    const definition = created(harness, automationId("3041"));

    const stale = service.execute({
      kind: "update-automation",
      automationId: definition.id,
      expectedVersion: 7,
      principal,
      origin: interactive,
      definition: automationDefinitionDraftFixture({ displayName: "Renamed" as never }),
    } as unknown as AutomationCommand);
    expect(stale).toMatchObject({ kind: "automation-command-failed", reason: "stale-version" });

    const updated = service.execute({
      kind: "update-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      definition: automationDefinitionDraftFixture({ displayName: "Renamed" as never }),
    } as unknown as AutomationCommand);
    expect(updated.kind).toBe("automation-updated");
    if (updated.kind !== "automation-updated") return;
    expect(updated.automation).toMatchObject({
      displayName: "Renamed",
      definitionRevision: 2,
      version: 2,
    });

    const missing = service.execute({
      kind: "update-automation",
      automationId: automationId("3049"),
      expectedVersion: 1,
      principal,
      origin: interactive,
      definition: automationDefinitionDraftFixture(),
    } as unknown as AutomationCommand);
    expect(missing).toMatchObject({ kind: "automation-command-failed", reason: "not-found" });
  });

  it("a resume clears the pause's reason and the run that caused it", () => {
    const harness = createHarness();
    const { service, projection } = harness;
    const definition = created(harness, automationId("3050"));

    harness.journal.append({
      aggregate: {
        aggregateType: AUTOMATION_DEFINITION_AGGREGATE_TYPE,
        aggregateId: String(definition.id),
      },
      expectedVersion: 1,
      events: [
        {
          eventId: nextUuid(),
          eventName: AUTOMATION_BLOCKED,
          eventVersion: 1,
          correlationId: nextUuid(),
          actor,
          occurredAt: now,
          payload: {
            automationId: definition.id,
            runId: AUTOMATION_TEST_IDS.run,
            reason: "provider-capability-mismatch",
            recordedAt: now,
          },
        },
      ],
    });
    expect(projection.getDefinition(definition.id)).toMatchObject({
      lifecycle: "paused",
      blockedReason: "provider-capability-mismatch",
      blockedRunId: AUTOMATION_TEST_IDS.run,
    });

    const resumed = service.execute({
      kind: "resume-automation",
      automationId: definition.id,
      expectedVersion: 2,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    expect(resumed.kind).toBe("automation-resumed");
    if (resumed.kind !== "automation-resumed") return;
    expect(resumed.automation.lifecycle).toBe("enabled");
    expect(resumed.automation).not.toHaveProperty("blockedReason");
    expect(resumed.automation).not.toHaveProperty("blockedRunId");
    expect(projection.getDefinition(definition.id)).not.toHaveProperty("blockedRunId");
  });

  it("pauses, resumes, and archives without deleting history", () => {
    const harness = createHarness();
    const { service, projection } = harness;
    const definition = created(harness, automationId("3051"));

    const paused = service.execute({
      kind: "pause-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    expect(paused.kind).toBe("automation-paused");
    if (paused.kind !== "automation-paused") return;
    expect(paused.automation).toMatchObject({ lifecycle: "paused", nextDueAt: null, version: 2 });

    const resumed = service.execute({
      kind: "resume-automation",
      automationId: definition.id,
      expectedVersion: 2,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    expect(resumed.kind).toBe("automation-resumed");
    if (resumed.kind !== "automation-resumed") return;
    expect(resumed.automation).toMatchObject({
      lifecycle: "enabled",
      nextDueAt: definition.nextDueAt,
      version: 3,
    });

    const archived = service.execute({
      kind: "archive-automation",
      automationId: definition.id,
      expectedVersion: 3,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    expect(archived.kind).toBe("automation-archived");
    if (archived.kind !== "automation-archived") return;
    expect(archived.automation).toMatchObject({
      lifecycle: "archived",
      nextDueAt: null,
      version: 4,
    });
    // Archived definitions stay queryable and reject further edits.
    expect(projection.getDefinition(definition.id)?.lifecycle).toBe("archived");
    const editAfterArchive = service.execute({
      kind: "update-automation",
      automationId: definition.id,
      expectedVersion: 4,
      principal,
      origin: interactive,
      definition: automationDefinitionDraftFixture(),
    } as unknown as AutomationCommand);
    expect(editAfterArchive).toMatchObject({
      kind: "automation-command-failed",
      reason: "terminal",
    });
  });

  it("accepts run-now idempotently and reports active conflicts deterministically", () => {
    const harness = createHarness();
    const { service, projection } = harness;
    const definition = created(harness, automationId("3061"));

    const accepted = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    expect(() => decodeAutomationCommandResult(accepted)).not.toThrow();
    expect(accepted.kind).toBe("automation-run-accepted");
    if (accepted.kind !== "automation-run-accepted") return;
    expect(accepted.run).toMatchObject({
      automationId: definition.id,
      lifecycle: "queued",
      version: 1,
    });
    expect(accepted.run.definitionSnapshot.taskPrompt).toBe(definition.taskPrompt);

    // The same request id returns the original receipt without a second run.
    const retried = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    expect(retried.kind).toBe("automation-run-accepted");
    if (retried.kind !== "automation-run-accepted") return;
    expect(retried.run.id).toBe(accepted.run.id);
    expect(projection.listRuns({ automationId: definition.id, limit: 10 }).runs).toHaveLength(1);

    // A different request id while a run is active is a typed conflict.
    const conflict = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.cancelRequest,
    } as unknown as AutomationCommand);
    expect(conflict).toMatchObject({
      kind: "automation-run-active-conflict",
      automationId: definition.id,
      runId: accepted.run.id,
      lifecycle: "queued",
    });
  });

  it("refuses to move an in-thread routine to another Project or mode unless the host checked a thread there", () => {
    const harness = createHarness();
    const origin = { originThreadId: "00000000-0000-4000-8000-000000000079" as never };
    const id = automationId("3075");
    const interval = {
      kind: "interval",
      anchorAt: "2026-09-01T10:00:00.000Z" as UtcTimestamp,
      intervalMinutes: 30 as never,
    } as const;
    const inThread = automationDefinitionDraftFixture({
      targetPolicy: "same-thread",
      trigger: interval,
    });
    expect(harness.service.execute(createCommand(id, { definition: inThread }), origin).kind).toBe(
      "automation-created",
    );
    const elsewhere = "00000000-0000-4000-8000-0000000000fe" as never;
    const moved = harness.service.execute({
      kind: "update-automation",
      automationId: id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      definition: {
        ...inThread,
        projectId: elsewhere,
        binding: { ...inThread.binding, projectId: elsewhere },
        executionProfile: { ...inThread.executionProfile, projectId: elsewhere },
      },
    } as unknown as AutomationCommand);
    expect(moved).toMatchObject({ kind: "automation-command-failed", reason: "invalid" });
    expect(harness.projection.getDefinition(id)?.projectId).toBe(inThread.projectId);
    // A rename that keeps it in its thread is not a move.
    const renamed = harness.service.execute({
      kind: "update-automation",
      automationId: id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      definition: { ...inThread, displayName: "Renamed" },
    } as unknown as AutomationCommand);
    expect(renamed.kind).toBe("automation-updated");
  });

  it("refuses a playbook on create and on edit unless its thread coordinates and the Project keeps it", () => {
    const coordinatorKeepsPlaybook = vi.fn(() => false);
    const harness = createHarness({ coordinatorKeepsPlaybook });
    const thread = "00000000-0000-4000-8000-000000000079";
    const interval = {
      kind: "interval",
      anchorAt: "2026-09-01T10:00:00.000Z" as UtcTimestamp,
      intervalMinutes: 30 as never,
    } as const;
    // Only a Code automation in its thread may name a playbook.
    const codeAuthority = {
      filesystem: true,
      shell: true,
      git: true,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    } as const;
    const base = automationDefinitionDraftFixture();
    const inThread = automationDefinitionDraftFixture({
      mode: "code",
      binding: {
        kind: "code",
        hostId: "local",
        projectId: base.projectId,
        projectVersion: 1,
        bindingRevisionId: AUTOMATION_TEST_IDS.bindingRevision,
        repositoryId: `repo_${"a".repeat(64)}`,
        checkoutId: "aa000000-0000-4000-8000-0000000000d1",
        worktreeReceiptId: "aa000000-0000-4000-8000-0000000000d2",
      } as never,
      executionProfile: { ...base.executionProfile, mode: "code" },
      authorityProfile: {
        ...base.authorityProfile,
        requested: codeAuthority,
        effective: codeAuthority,
      } as never,
      deliveryTarget: { ...base.deliveryTarget, mode: "code" },
      targetPolicy: "same-thread",
      trigger: interval,
    });
    const refusal = {
      kind: "automation-command-failed",
      reason: "invalid",
      message:
        "Only a coordinator thread whose Project keeps that playbook can run it from an automation.",
    };
    const id = automationId("3076");
    expect(
      harness.service.execute(
        createCommand(id, { definition: { ...inThread, playbookName: "Nightly triage" } }),
        { originThreadId: thread as never },
      ),
    ).toMatchObject(refusal);
    expect(coordinatorKeepsPlaybook).toHaveBeenCalledWith(
      thread,
      String(inThread.projectId),
      "Nightly triage",
    );
    expect(harness.projection.getDefinition(id)).toBeUndefined();

    // An edit that adds a playbook to a routine already in the thread.
    expect(
      harness.service.execute(createCommand(id, { definition: inThread }), {
        originThreadId: thread as never,
      }).kind,
    ).toBe("automation-created");
    expect(
      harness.service.execute({
        kind: "update-automation",
        automationId: id,
        expectedVersion: 1,
        principal,
        origin: interactive,
        definition: { ...inThread, playbookName: "Nightly triage" },
      } as unknown as AutomationCommand),
    ).toMatchObject(refusal);
    expect(harness.projection.getDefinition(id)?.playbookName).toBeUndefined();

    // A routine whose playbook was deleted later can still be renamed.
    const kept = automationId("3077");
    coordinatorKeepsPlaybook.mockReturnValue(true);
    const named = { ...inThread, playbookName: "Nightly triage" };
    expect(
      harness.service.execute(createCommand(kept, { definition: named }), {
        originThreadId: thread as never,
      }).kind,
    ).toBe("automation-created");
    coordinatorKeepsPlaybook.mockReturnValue(false);
    expect(
      harness.service.execute({
        kind: "update-automation",
        automationId: kept,
        expectedVersion: 1,
        principal,
        origin: interactive,
        definition: { ...named, displayName: "Renamed" },
      } as unknown as AutomationCommand).kind,
    ).toBe("automation-updated");
  });

  it("runs an in-thread routine now and still refuses Run now for a follow-up", () => {
    const harness = createHarness();
    const origin = { originThreadId: "00000000-0000-4000-8000-000000000079" as never };
    const runNow = (id: AutomationId) =>
      harness.service.execute({
        kind: "run-now-automation",
        automationId: id,
        expectedVersion: 1,
        principal,
        origin: interactive,
        runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
      } as unknown as AutomationCommand);

    const inThreadId = automationId("3071");
    const inThread = harness.service.execute(
      createCommand(inThreadId, {
        definition: automationDefinitionDraftFixture({
          targetPolicy: "same-thread",
          trigger: {
            kind: "interval",
            anchorAt: "2026-09-01T10:00:00.000Z" as UtcTimestamp,
            intervalMinutes: 30 as never,
          },
        }),
      }),
      origin,
    );
    expect(inThread.kind).toBe("automation-created");
    expect(runNow(inThreadId).kind).toBe("automation-run-accepted");

    const followUpId = automationId("3072");
    const followUp = harness.service.execute(
      createCommand(followUpId, {
        definition: automationDefinitionDraftFixture({
          targetPolicy: "same-thread",
          missedRunPolicy: "run-once",
          trigger: { kind: "once", scheduledAt: "2026-09-01T10:00:00.000Z" as UtcTimestamp },
        }),
      }),
      origin,
    );
    expect(followUp.kind).toBe("automation-created");
    expect(runNow(followUpId)).toMatchObject({
      kind: "automation-command-failed",
      reason: "unsupported",
    });
  });

  it("retries a stopped run once under a new run identity and refuses active or foreign history", () => {
    const harness = createHarness();
    const definition = created(harness, automationId("3062"));
    const request = {
      kind: "run-now-automation" as const,
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    };
    const original = harness.service.execute(request as AutomationCommand);
    if (original.kind !== "automation-run-accepted") throw new Error("Expected run");
    const retry = {
      ...request,
      runNowRequestId: AUTOMATION_TEST_IDS.firstTurnRequest,
      retryRunId: original.run.id,
    } as AutomationCommand;
    expect(harness.service.execute(retry)).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
    });
    harness.service.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: original.run.id,
      expectedRunVersion: 1,
      cancelRunRequestId: AUTOMATION_TEST_IDS.cancelRequest,
    } as AutomationCommand);
    const accepted = harness.service.execute(retry);
    expect(accepted).toMatchObject({
      kind: "automation-run-accepted",
      run: {
        occurrence: { kind: "manual", retryOfRunId: original.run.id },
        lifecycle: "queued",
      },
    });
    if (accepted.kind !== "automation-run-accepted") throw new Error("Expected retry");
    expect(accepted.run.id).not.toBe(original.run.id);
    expect(harness.service.execute(retry)).toEqual(accepted);
    expect(
      harness.projection.listRuns({ automationId: definition.id, limit: 10 }).runs,
    ).toHaveLength(2);
    expect(
      harness.service.execute({
        ...request,
        retryRunId: AUTOMATION_TEST_IDS.run,
        runNowRequestId: AUTOMATION_TEST_IDS.cancelRequest,
      } as AutomationCommand),
    ).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
    });
  });

  it("cancels the current run atomically, idempotently, and only once", () => {
    const harness = createHarness();
    const { service } = harness;
    const definition = created(harness, automationId("3071"));
    const accepted = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    if (accepted.kind !== "automation-run-accepted") throw new Error("expected run");

    const cancelled = service.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      cancelRunRequestId: AUTOMATION_TEST_IDS.cancelRequest,
      expectedRunVersion: 1,
    } as unknown as AutomationCommand);
    expect(cancelled.kind).toBe("automation-run-cancelled");
    if (cancelled.kind !== "automation-run-cancelled") return;
    expect(cancelled.run).toMatchObject({ lifecycle: "cancelled", version: 3 });
    expect(cancelled.run.cancellationTombstone?.requestId).toBe(AUTOMATION_TEST_IDS.cancelRequest);

    // Retrying with the same request id returns the original receipt.
    const retried = service.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      cancelRunRequestId: AUTOMATION_TEST_IDS.cancelRequest,
      expectedRunVersion: 1,
    } as unknown as AutomationCommand);
    expect(retried.kind).toBe("automation-run-cancelled");

    // A different cancel request against a terminal run is a typed result.
    const terminal = service.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      cancelRunRequestId: AUTOMATION_TEST_IDS.firstTurnRequest,
      expectedRunVersion: 3,
    } as unknown as AutomationCommand);
    expect(terminal).toMatchObject({ kind: "automation-command-failed", reason: "terminal" });

    // A stale expected run version never mutates history.
    const stale = service.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      cancelRunRequestId: AUTOMATION_TEST_IDS.firstTurnRequest,
      expectedRunVersion: 9,
    } as unknown as AutomationCommand);
    expect(stale).toMatchObject({ kind: "automation-command-failed", reason: "stale-version" });

    // After the active run is terminal, a fresh run-now request is accepted.
    const next = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.firstTurnRequest,
    } as unknown as AutomationCommand);
    expect(next.kind).toBe("automation-run-accepted");
    if (next.kind !== "automation-run-accepted") return;
    expect(next.run.id).not.toBe(accepted.run.id);
  });

  it("allows a remote-device principal only on the owning host", () => {
    const harness = createHarness();
    const { service } = harness;
    const remote = automationRemoteDevicePrincipal();
    const result = service.execute(createCommand(automationId("3081"), { principal: remote }));
    expect(result.kind).toBe("automation-created");

    const foreign = { ...remote, hostId: "other-host" };
    const rejected = service.execute(createCommand(automationId("3082"), { principal: foreign }));
    expect(rejected).toMatchObject({ kind: "automation-command-failed", reason: "unauthorized" });
  });

  it("rejects run-now against an archived definition", () => {
    const harness = createHarness();
    const { service } = harness;
    const definition = created(harness, automationId("3091"));
    service.execute({
      kind: "archive-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    const result = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 2,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    expect(result).toMatchObject({ kind: "automation-command-failed", reason: "terminal" });
  });

  it("confirms an awaiting-confirmation run into dispatching and rejects stale or non-waiting runs", () => {
    const harness = createHarness();
    const { service, store } = harness;
    const definition = created(harness, automationId("3092"));
    const accepted = service.execute({
      kind: "run-now-automation",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    expect(accepted.kind).toBe("automation-run-accepted");
    if (accepted.kind !== "automation-run-accepted") return;

    // A queued run cannot be confirmed.
    const notWaiting = service.execute({
      kind: "confirm-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      expectedRunVersion: 1,
    } as unknown as AutomationCommand);
    expect(notWaiting).toMatchObject({ kind: "automation-command-failed", reason: "invalid" });

    store.appendRunStatusChanged({
      automationId: definition.id,
      runId: accepted.run.id,
      previousLifecycle: "queued",
      lifecycle: "awaiting-confirmation",
      version: 2,
      expectedVersion: 1,
      updatedAt: "2026-08-10T13:01:00.000Z" as UtcTimestamp,
    });

    const stale = service.execute({
      kind: "confirm-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      expectedRunVersion: 1,
    } as unknown as AutomationCommand);
    expect(stale).toMatchObject({ kind: "automation-command-failed", reason: "stale-version" });

    const confirmed = service.execute({
      kind: "confirm-automation-run",
      automationId: definition.id,
      expectedVersion: 1,
      principal,
      origin: interactive,
      runId: accepted.run.id,
      expectedRunVersion: 2,
    } as unknown as AutomationCommand);
    expect(confirmed.kind).toBe("automation-run-confirmed");
    if (confirmed.kind !== "automation-run-confirmed") return;
    expect(confirmed.run.lifecycle).toBe("dispatching");
    expect(confirmed.run.version).toBe(3);
  });

  it("cancels an awaiting-confirmation follow-up run when its definition is archived and preserves the cancellation on replay", () => {
    const harness = createHarness();
    const { service, store, projection } = harness;
    const id = automationId("3093");
    const originThreadId = "00000000-0000-4000-8000-000000000078" as never;
    const createdFollowUp = service.execute(
      createCommand(id, {
        definition: {
          ...automationDefinitionDraftFixture(),
          missedRunPolicy: "run-once",
          targetPolicy: "same-thread",
        },
      }),
      { originThreadId },
    );
    expect(createdFollowUp.kind).toBe("automation-created");
    if (createdFollowUp.kind !== "automation-created") return;

    const scheduledAt = (
      createdFollowUp.automation.trigger.kind === "once"
        ? createdFollowUp.automation.trigger.scheduledAt
        : now
    ) as UtcTimestamp;
    const run = buildAutomationRunForOccurrence({
      definition: createdFollowUp.automation,
      occurrence: {
        kind: "scheduled",
        automationId: id,
        definitionRevision: createdFollowUp.automation.definitionRevision,
        triggerKind: "once",
        scheduledAt,
      },
      now: scheduledAt,
    });
    store.appendRunCreated({ run });
    store.appendRunStatusChanged({
      automationId: id,
      runId: run.id,
      previousLifecycle: "queued",
      lifecycle: "awaiting-confirmation",
      version: 2,
      expectedVersion: 1,
      updatedAt: "2026-09-01T09:01:00.000Z" as UtcTimestamp,
    });

    const archived = service.execute({
      kind: "archive-automation",
      automationId: id,
      expectedVersion: 1,
      principal,
      origin: interactive,
    } as unknown as AutomationCommand);
    expect(archived.kind).toBe("automation-archived");
    expect(projection.getRun(run.id)?.lifecycle).toBe("cancelled");
    expect(projection.getRun(run.id)?.cancellationTombstone).toBeDefined();

    // Replay into a fresh projection yields the same cancelled state.
    const replayed = new AutomationProjection();
    expect(hydrateAutomationProjection({ store, projection: replayed })).toBe("ok");
    expect(replayed.getRun(run.id)?.lifecycle).toBe("cancelled");
    expect(replayed.getRun(run.id)?.cancellationTombstone).toBeDefined();
  });

  it("executes routine management update, run-now, resume, and delete through real AutomationCommand decoding", async () => {
    const { service, projection } = createHarness();
    const id = automationId("9901");
    const created = service.execute(createCommand(id));
    expect(created.kind).toBe("automation-created");
    if (created.kind !== "automation-created") return;

    const offeredRuns: Array<string> = [];
    let pokes = 0;
    const management = createRoutineManagementOperations({
      maySetUpEventSource: () => true,
      historyAvailable: () => true,
      getDefinition: (targetId) => projection.getDefinition(targetId),
      execute: (command) => service.execute(command),
      offerRun: ({ run }) => {
        offeredRuns.push(String(run.id));
      },
      pokeScheduler: () => {
        pokes += 1;
      },
      uuid: nextUuid,
      now: () => Date.parse(now),
    });
    const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");

    // Updating definition fields together with enabled persists both via update-automation + pause-automation.
    const updated = await management.update({
      windowId,
      routine: created.automation,
      name: "Renamed Triage",
      prompt: "Check CI failures and open PRs.",
      everyMinutes: 15,
      enabled: false,
    });
    expect(updated).toEqual({ status: "updated" });
    const afterUpdate = projection.getDefinition(id);
    expect(afterUpdate?.displayName).toBe("Renamed Triage");
    expect(afterUpdate?.taskPrompt).toBe("Check CI failures and open PRs.");
    expect(afterUpdate?.trigger).toMatchObject({ kind: "interval", intervalMinutes: 15 });
    expect(afterUpdate?.lifecycle).toBe("paused");
    expect(pokes).toBe(1);
    if (afterUpdate === undefined) throw new Error("expected updated routine");

    // Resume succeeds and enables the routine.
    expect(await management.resume({ windowId, routine: afterUpdate })).toEqual({
      status: "resumed",
    });
    const afterResume = projection.getDefinition(id);
    expect(afterResume?.lifecycle).toBe("enabled");
    if (afterResume === undefined) throw new Error("expected resumed routine");

    // run-now passes expectedVersion + runNowRequestId, starts a run, and refuses an active conflict without fabricating a runId.
    const started = await management.runNow({ windowId, routine: afterResume });
    expect(started.status).toBe("started");
    expect(offeredRuns).toHaveLength(1);
    if (started.status === "started") {
      expect(started.runId).toBe(offeredRuns[0]);
    }
    const conflict = await management.runNow({ windowId, routine: afterResume });
    expect(conflict.status).toBe("refused");

    // An invalid update combined with enabled refuses without altering lifecycle.
    const followUpId = automationId("9902");
    const followUp = service.execute(
      createCommand(followUpId, {
        definition: automationDefinitionDraftFixture({
          targetPolicy: "same-thread",
          missedRunPolicy: "run-once",
          trigger: { kind: "once", scheduledAt: "2026-09-01T10:00:00.000Z" as UtcTimestamp },
        }),
      }),
      { originThreadId: "00000000-0000-4000-8000-000000000079" as never },
    );
    expect(followUp.kind).toBe("automation-created");
    if (followUp.kind !== "automation-created") return;
    const refusedInvalid = await management.update({
      windowId,
      routine: followUp.automation,
      everyMinutes: 10,
      enabled: false,
    });
    expect(refusedInvalid.status).toBe("refused");
    expect(projection.getDefinition(followUpId)?.lifecycle).toBe("enabled");

    // Delete archives the routine.
    expect(await management.deleteRoutine({ windowId, routine: followUp.automation })).toEqual({
      status: "deleted",
    });
    expect(projection.getDefinition(followUpId)?.lifecycle).toBe("archived");

    // Updating name or prompt on a webhook (integration-event) routine prepares and verifies its event source.
    const webhookId = automationId("9903");
    let sourceAvailable = true;
    const webhookSources = {
      choices: async () => [],
      bind: async () =>
        sourceAvailable
          ? {
              identity: "a".repeat(64),
              label: "Webhook endpoint",
              semantics: "append" as const,
              current: () => sourceAvailable,
              read: async () => ({ kind: "complete" as const, events: [] }),
            }
          : undefined,
    };
    const webhookDraft = automationDefinitionDraftFixture({
      displayName: "Deploy Hook",
      taskPrompt: "Summarize the deploy webhook.",
      missedRunPolicy: "skip",
      trigger: {
        kind: "integration-event",
        integrationId: "webhook",
        sourceId: "incoming",
        filters: { endpointId: "endpoint-1" },
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
    });
    const initialPrep = await prepareAutomationEventDefinition({
      definition: webhookDraft,
      sources: webhookSources,
      rearm: false,
      current: () => true,
      signal: new AbortController().signal,
      now: () => now as UtcTimestamp,
    });
    expect(initialPrep).toBeDefined();
    if (initialPrep === undefined) return;
    const createdWebhook = service.execute(
      createCommand(webhookId, { definition: initialPrep.definition }),
      undefined,
      undefined,
      initialPrep,
    );
    expect(createdWebhook.kind).toBe("automation-created");
    if (createdWebhook.kind !== "automation-created") return;

    const webhookManagement = createRoutineManagementOperations({
      maySetUpEventSource: () => true,
      historyAvailable: () => true,
      getDefinition: (targetId) => projection.getDefinition(targetId),
      execute: (command, prepared) =>
        service.execute(command, undefined, prepared?.fileSource, prepared?.eventSource),
      prepareEventSource: ({ command, current, signal }) => {
        const previous = projection.getDefinition(command.automationId);
        const checkpoint = projection.getEventSource(command.automationId);
        return prepareAutomationEventDefinition({
          definition: command.definition,
          sources: webhookSources,
          ...(previous === undefined ? {} : { previous }),
          ...(checkpoint === undefined ? {} : { checkpoint }),
          rearm: false,
          current,
          signal,
          now: () => now as UtcTimestamp,
        });
      },
      offerRun: () => undefined,
      pokeScheduler: () => undefined,
      uuid: nextUuid,
      now: () => Date.parse(now),
    });

    const updatedWebhook = await webhookManagement.update({
      windowId,
      routine: createdWebhook.automation,
      name: "Deploy Hook v2",
      prompt: "Summarize the deploy webhook with release links.",
    });
    expect(updatedWebhook).toEqual({ status: "updated" });
    const afterWebhookUpdate = projection.getDefinition(webhookId);
    expect(afterWebhookUpdate?.displayName).toBe("Deploy Hook v2");
    expect(afterWebhookUpdate?.taskPrompt).toBe("Summarize the deploy webhook with release links.");
    expect(afterWebhookUpdate?.trigger.kind).toBe("integration-event");

    // When the event source is unavailable, updating refuses cleanly without altering the routine.
    sourceAvailable = false;
    if (afterWebhookUpdate === undefined) throw new Error("expected webhook routine");
    const refusedWebhook = await webhookManagement.update({
      windowId,
      routine: afterWebhookUpdate,
      name: "Deploy Hook v3",
    });
    expect(refusedWebhook.status).toBe("refused");
    expect(projection.getDefinition(webhookId)?.displayName).toBe("Deploy Hook v2");
  });
});
