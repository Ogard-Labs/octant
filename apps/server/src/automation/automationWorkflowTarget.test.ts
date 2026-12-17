import { randomUUID } from "node:crypto";
import {
  decodeAutomationCancelRunRequestId,
  decodeAutomationDefinition,
  decodeAutomationDefinitionDraft,
  decodeAutomationSourceSnapshot,
  decodeAutomationOccurrence,
  decodeUtcTimestamp,
  decodeEventActor,
  type AutomationRun,
} from "@octant/contracts";
import { afterEach, expect, it } from "vitest";
import { openScriptedWorkflowQuestion } from "../scriptedWorkflows/scriptedWorkflowWait";
import type { ScriptedWorkflowCommandPort } from "../scriptedWorkflows/scriptedWorkflowCommandTypes";
import { deterministicUuid } from "../deterministicUuid";
import {
  PROJECT_ID,
  ScriptedTestHarness,
} from "../scriptedWorkflows/scriptedTestScript.test-support";
import {
  workflowHandoffActivity,
  workflowTriggerOrigin,
} from "../scriptedWorkflows/scriptedWorkflowTriggerStart";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationDispatchService } from "./automationDispatchService";
import {
  AUTOMATION_DEFINITION_AGGREGATE_TYPE,
  AUTOMATION_RUN_AGGREGATE_TYPE,
  AutomationEventStore,
} from "./automationEventStore";
import { initialAutomationEventCheckpoint } from "./automationEventSourceState";
import {
  automationSourceSnapshotDigest,
  initialAutomationFileCheckpoint,
} from "./automationFileSourceState";
import { buildAutomationRunForOccurrence } from "./automationRunIdentity";
import { scriptedWorkflowChildRunId } from "../scriptedWorkflows/scriptedWorkflowChildRun";
import { AutomationSchedulerService } from "./automationSchedulerService";
import {
  AUTOMATION_TEST_IDS,
  automationLocalWindowPrincipal,
  automationWorkflowDraftFixture,
  unavailableAutomationWorkDispatchPort,
} from "./automationTestFixtures";

const hosts: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
});

function connect(h: ScriptedTestHarness) {
  const store = new AutomationEventStore({
    journal: h.host.journal,
    uuid: randomUUID,
    actor: decodeEventActor({ kind: "local-user", actorId: AUTOMATION_TEST_IDS.actor }),
  });
  const projection = h.host.automation;
  const now = () => decodeUtcTimestamp(h.clock.now());
  const commands = new AutomationCommandService({ store, projection, hostId: "local", clock: now });
  return { store, projection, commands, now };
}

function setup(
  kind: "scheduled" | "file-arrival" | "integration-event" | "thread-finished" = "scheduled",
  commandPort?: ScriptedWorkflowCommandPort,
) {
  const h = new ScriptedTestHarness(commandPort === undefined ? {} : { commands: commandPort });
  hosts.push(h);
  const definitionId =
    commandPort === undefined
      ? h.enable("weekly-summary")
      : h.enable("weekly-summary", "auto", {
          source: "export default {}",
          declaration: { commands: { tests: { run: "bun run test" } } },
          commandsReviewed: true,
        });
  const enabled = h.store.projection.definition(definitionId)?.enabled;
  if (enabled === undefined) throw new Error("The workflow was not enabled.");
  const session = connect(h);
  const at = session.now();
  const base = automationWorkflowDraftFixture();
  const sourceIdentity = "a".repeat(64);
  const files = decodeAutomationSourceSnapshot([
    { path: "ready.txt", size: 21, digest: "b".repeat(64) },
  ]);
  const threadId = "aa000000-0000-4000-8000-0000000000d0";
  const event = {
    id: "one",
    label: "Delivery",
    data: "payload",
    occurredAt: at,
    routineOutput: false,
  };
  const fileSource = initialAutomationFileCheckpoint(sourceIdentity, at);
  const eventSource = initialAutomationEventCheckpoint(sourceIdentity, at);
  const triggers = {
    scheduled: { kind: "once", scheduledAt: at },
    "file-arrival": {
      kind: "file-arrival",
      directory: ".",
      includeExtensions: [],
      excludeDirectories: [],
      automaticStartLimit: 8,
      settleSeconds: 5,
    },
    "integration-event": {
      kind: "integration-event",
      integrationId: "github",
      sourceId: "checks",
      sourceLabel: "Checks",
      pollMinutes: 1,
      filters: {},
      sourceIdentity,
    },
    "thread-finished": {
      kind: "thread-finished",
      targetThreadId: threadId,
      targetMode: "work",
      targetProjectId: PROJECT_ID,
      condition: "turn-finished",
      armedAt: at,
      expiresAt: h.clock.in(120_000),
    },
  };
  const definition = decodeAutomationDefinition({
    ...base,
    id: AUTOMATION_TEST_IDS.automation,
    projectId: PROJECT_ID,
    binding: { ...base.binding, projectId: PROJECT_ID },
    workflow: {
      ...base.workflow,
      definitionId,
      revisionId: enabled.revisionId,
      input: { label: "fixed" },
    },
    trigger: triggers[kind],
    missedRunPolicy: "run-once",
    lifecycle: "enabled",
    definitionRevision: 1,
    nextDueAt: kind === "scheduled" ? at : null,
    createdBy: automationLocalWindowPrincipal(),
    updatedBy: automationLocalWindowPrincipal(),
    version: 1,
    createdAt: at,
    updatedAt: at,
  });
  session.store.appendDefinitionCreated({
    automation: definition,
    ...(kind === "file-arrival" ? { fileSource } : {}),
    ...(kind === "integration-event" ? { eventSource } : {}),
  });
  const observations = {
    scheduled: { kind, triggerKind: "once", scheduledAt: at },
    "file-arrival": {
      kind,
      source: {
        checkpoint: {
          ...fileSource,
          baseline: files,
          baselineDigest: automationSourceSnapshotDigest(files),
          baselineReady: true,
          observationRevision: 2,
          phase: "watching",
          automaticStarts: 1,
        },
        files: ["ready.txt"],
        automaticStartOrdinal: 1,
      },
    },
    "integration-event": {
      kind,
      source: {
        event,
        checkpoint: {
          ...eventSource,
          baselineReady: true,
          phase: "watching",
          automaticStarts: 1,
          observationRevision: 1,
        },
      },
    },
    "thread-finished": {
      kind,
      targetThreadId: threadId,
      attestedTurnId: "turn-1",
      finishedAt: at,
    },
  };
  const occurrence = decodeAutomationOccurrence({
    ...observations[kind],
    automationId: definition.id,
    definitionRevision: definition.definitionRevision,
  });
  const run = buildAutomationRunForOccurrence({ definition, occurrence, now: at });
  session.store.transaction(() => {
    session.store.appendRunCreated({ run });
    session.store.appendOccurrenceLedger({
      automationId: definition.id,
      expectedVersion: definition.version,
      events: [{ kind: "occurrence-claimed", occurrence, runId: run.id, at }],
    });
  });
  const workflowRunId = deterministicUuid(`scripted-workflow-run:trigger:${run.id}`);
  const dispatch = (beforeCommit?: () => void) =>
    new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      now: session.now,
      code: {
        createApprovalGatedThread: async () => {
          throw new Error("No routine thread may be created.");
        },
        startOrRecoverFirstTurn: async () => {
          throw new Error("No routine turn may be started.");
        },
      },
      work: unavailableAutomationWorkDispatchPort(),
      capacity: {
        admit: () => {
          throw new Error("No routine capacity may be taken.");
        },
      },
      resolveFacts: () => {
        throw new Error("No routine provider is involved.");
      },
      prepareWorkflow: async (current, captured) => {
        beforeCommit?.();
        const origin = workflowTriggerOrigin(captured);
        if (origin === undefined) throw new Error("No trigger origin.");
        return {
          kind: "ready",
          commit: (complete) =>
            h.driver.handoffTrigger({
              occurrenceId: String(captured.id),
              projectId: PROJECT_ID,
              definitionId,
              revisionId: String(current.workflow.revisionId),
              input: captured.definitionSnapshot.workflow?.input,
              origin,
              complete,
            }),
        };
      },
    });
  return { ...session, h, definition, run, dispatch, occurrence, workflowRunId };
}

it.each(["scheduled", "file-arrival", "integration-event", "thread-finished"] as const)(
  "starts one durable workflow from %s and retains it across replay",
  async (kind) => {
    const { h, definition, run, dispatch, projection, workflowRunId } = setup(kind);
    await dispatch().dispatchNow(definition.id, run.id);
    const completed = projection.getRun(run.id);
    expect(completed).toMatchObject({
      lifecycle: "completed",
      version: 3,
      workflowHandoff: { workflowRunId },
    });
    expect(completed?.threadId).toBeUndefined();
    expect(completed?.dispatchIntent).toBeUndefined();
    expect(completed?.runtimeLaunchClaim).toBeUndefined();
    const started = h.run(workflowRunId);
    expect(started.started.input).toEqual({ label: "fixed" });
    expect(started.started.triggerOrigin?.trigger).toBe(kind === "scheduled" ? "once" : kind);
    expect(started.outsideContentVersion).toBe(
      kind === "file-arrival" || kind === "integration-event" ? 1 : undefined,
    );
    await dispatch().dispatchNow(definition.id, run.id);
    expect(h.names(workflowRunId).filter((name) => name === "run-started")).toHaveLength(1);
    await h.settle(workflowRunId);
    const restarted = h.restart();
    expect(restarted.automation.getRun(run.id)?.workflowHandoff).toEqual(
      completed?.workflowHandoff,
    );
    expect(h.run(workflowRunId).started.triggerOrigin).toEqual(started.started.triggerOrigin);
  },
);

it("honors a cancellation that commits while workflow admission is checking the source", async () => {
  const { h, definition, run, commands, dispatch, projection, workflowRunId } = setup();
  await dispatch(() => {
    const live = projection.getRun(run.id);
    if (live === undefined) throw new Error("No claimed occurrence.");
    expect(
      commands.executeWorkflowBinding(
        {
          kind: "cancel-current-automation-run",
          automationId: definition.id,
          runId: run.id,
          cancelRunRequestId: decodeAutomationCancelRunRequestId(randomUUID()),
          expectedRunVersion: live.version,
          expectedVersion: projection.getDefinition(definition.id)?.version ?? definition.version,
          principal: automationLocalWindowPrincipal(),
          origin: { kind: "interactive" },
        },
        { definitionId: String(definition.workflow?.definitionId), projectId: PROJECT_ID },
      ),
    ).toMatchObject({
      kind: "automation-run-cancelled",
    });
  }).dispatchNow(definition.id, run.id);
  expect(projection.getRun(run.id)?.lifecycle).toBe("cancelled");
  expect(h.store.readRun(workflowRunId)).toBeUndefined();
});

it("rolls the workflow start back when the occurrence cannot complete", () => {
  const { h, definition, run, projection, workflowRunId } = setup();
  if (definition.workflow === undefined) throw new Error("The occurrence did not name a workflow.");
  expect(() =>
    h.driver.handoffTrigger({
      occurrenceId: String(run.id),
      projectId: PROJECT_ID,
      definitionId: String(definition.workflow?.definitionId),
      revisionId: String(definition.workflow?.revisionId),
      input: {},
      origin: { kind: "trigger", trigger: "once", scheduledAt: decodeUtcTimestamp(h.clock.now()) },
      complete: () => {
        throw new Error("The lease expired.");
      },
    }),
  ).toThrow("The lease expired.");
  expect(h.store.readRun(workflowRunId)).toBeUndefined();
  expect(projection.getRun(run.id)?.lifecycle).toBe("queued");
});

it("uses the pre-thread lease to recover a workflow occurrence", async () => {
  const { h, definition, run, store, dispatch, projection, now, workflowRunId } = setup();
  store.appendRunStatusChanged({
    automationId: definition.id,
    runId: run.id,
    previousLifecycle: "queued",
    lifecycle: "dispatching",
    expectedVersion: run.version,
    version: run.version + 1,
    updatedAt: now(),
  });
  h.clock.advance(600_000);
  const offers: AutomationRun[] = [];
  const scheduler = new AutomationSchedulerService({
    store,
    projection,
    now,
    dispatch: { offer: ({ run: offered }) => offers.push(offered) },
  });
  expect(scheduler.runPass().recoveredRunIds).toEqual([run.id]);
  expect(offers[0]).toMatchObject({ lifecycle: "recovering-dispatch" });
  await dispatch().dispatchNow(definition.id, run.id);
  expect(projection.getRun(run.id)).toMatchObject({
    lifecycle: "completed",
    workflowHandoff: { workflowRunId },
  });
});

it("records a named failure when a due occurrence reaches Workflows while off", async () => {
  const { h, definition, run, dispatch, projection, workflowRunId } = setup();
  h.policy.on = false;
  await dispatch().dispatchNow(definition.id, run.id);
  expect(projection.getRun(run.id)).toMatchObject({
    lifecycle: "failed",
    failure: { reason: "workflows-off" },
  });
  expect(h.store.readRun(workflowRunId)).toBeUndefined();
});

it("keeps handed-off activity busy until its worker exits and holds missing evidence", async () => {
  const { h, definition, run, dispatch, projection, workflowRunId } = setup("file-arrival");
  await dispatch().dispatchNow(definition.id, run.id);
  await h.settle(workflowRunId);
  const completed = projection.getRun(run.id);
  if (completed === undefined) throw new Error("No handed-off occurrence.");
  const read = (id: string) => h.store.readRun(id);
  expect(workflowHandoffActivity(completed, read, () => false)).toBe("busy");
  expect(
    workflowHandoffActivity(
      completed,
      () => undefined,
      () => false,
    ),
  ).toBe("unknown");
  h.script(workflowRunId).finish(null);
  await h.settle(workflowRunId);
  expect(workflowHandoffActivity(completed, read, () => true)).toBe("busy");
  expect(workflowHandoffActivity(completed, read, () => false)).toBe("quiet");
});

it("records stale-generation on an offered occurrence after its binding changes", async () => {
  const { definition, run, commands, projection, dispatch, h, workflowRunId } = setup();
  const original = projection.getDefinition(definition.id);
  if (original?.targetPolicy !== "workflow-run")
    throw new Error("Expected a live workflow binding.");
  const draft = decodeAutomationDefinitionDraft({
    ...automationWorkflowDraftFixture(),
    projectId: original.projectId,
    binding: original.binding,
    trigger: original.trigger,
    workflow: { ...original.workflow, generation: original.workflow.generation + 1 },
  });
  expect(
    commands.executeWorkflowBinding(
      {
        kind: "update-automation",
        automationId: original.id,
        expectedVersion: original.version,
        definition: draft,
        principal: automationLocalWindowPrincipal(),
        origin: { kind: "interactive" },
      },
      { definitionId: String(original.workflow.definitionId), projectId: PROJECT_ID },
    ),
  ).toMatchObject({
    kind: "automation-updated",
  });
  await dispatch().dispatchNow(definition.id, run.id);
  expect(projection.getRun(run.id)).toMatchObject({
    lifecycle: "failed",
    failure: { reason: "stale-generation" },
  });
  expect(h.store.readRun(workflowRunId)).toBeUndefined();
});

it("retains a file origin and its outside-content mark after removing the routine history", async () => {
  const { h, definition, run, dispatch, workflowRunId } = setup("file-arrival");
  await dispatch().dispatchNow(definition.id, run.id);
  await h.settle(workflowRunId);
  h.host.connection
    .prepare("DELETE FROM aggregate_heads WHERE aggregate_type IN (?, ?)")
    .run(AUTOMATION_DEFINITION_AGGREGATE_TYPE, AUTOMATION_RUN_AGGREGATE_TYPE);
  h.host.connection
    .prepare("DELETE FROM event_journal WHERE aggregate_type IN (?, ?)")
    .run(AUTOMATION_DEFINITION_AGGREGATE_TYPE, AUTOMATION_RUN_AGGREGATE_TYPE);
  h.restart();
  expect(h.host.automation.getDefinition(definition.id)).toBeUndefined();
  expect(h.run(workflowRunId)).toMatchObject({
    outsideContentVersion: 1,
    started: { triggerOrigin: { files: [{ path: "ready.txt", size: 21 }], omittedFiles: 0 } },
  });
});

it("marks a workflow child from an event occurrence and holds its source on missing child evidence", async () => {
  const { h, definition, run, dispatch, workflowRunId, projection } = setup("integration-event");
  h.enable("child");
  await dispatch().dispatchNow(definition.id, run.id);
  await h.settle(workflowRunId);
  h.script(workflowRunId).start("child-step", "child", {});
  await h.settle(workflowRunId);
  const childId = scriptedWorkflowChildRunId(workflowRunId, 1, 1);
  expect(h.run(childId)).toMatchObject({
    started: { outsideContent: "inherited" },
    outsideContentVersion: 1,
  });
  const completed = projection.getRun(run.id);
  if (completed === undefined) throw new Error("No handed-off occurrence.");
  expect(
    workflowHandoffActivity(
      completed,
      (id) => h.store.readRun(id),
      () => false,
    ),
  ).toBe("busy");
  expect(
    workflowHandoffActivity(
      completed,
      (id) => (id === childId ? undefined : h.store.readRun(id)),
      () => false,
    ),
  ).toBe("unknown");
});

it.each(["file-arrival", "integration-event"] as const)(
  "keeps the %s start marked through approval and holds the source when command cleanup is uncertain",
  async (kind) => {
    let launched = false;
    const { h, definition, run, dispatch, projection, workflowRunId } = setup(kind, {
      prepare: async () => ({
        status: "ready",
        policyDigest: "test",
        destinations: [],
        cwd: "/project",
      }),
      execute: async (input, _, lifecycle) => {
        if (!lifecycle.beforeSpawn()) return { status: "unsent", message: "Refused." };
        lifecycle.onStarted();
        launched = input.outsideContent;
        return {
          status: "ended",
          outsideContent: false,
          result: {
            termination: "timed-out",
            exitCode: null,
            output: "",
            durationMs: 5,
            truncated: false,
            cleanupUncertain: true,
          },
        };
      },
    });
    await dispatch().dispatchNow(definition.id, run.id);
    await h.settle(workflowRunId);
    const check = { kind: "command", name: "test", args: { key: "tests" } } as const;
    h.script(workflowRunId).call(check);
    await h.settle(workflowRunId);
    const confirmation = openScriptedWorkflowQuestion(h.run(workflowRunId), h.store.now());
    if (!confirmation) throw new Error("A marked trigger needs command confirmation.");
    expect(launched).toBe(false);
    expect(
      h.driver.command({
        kind: "answer",
        runId: workflowRunId,
        requestId: confirmation.requestId,
        choice: "Run",
        commandConfirmation: true,
        attempt: 1,
        principal: { kind: "local-user" },
        commandId: "approve",
      }).status,
    ).toBe("done");
    await h.settle(workflowRunId);
    expect(launched).toBe(true);
    const replay = h.script(workflowRunId);
    replay.call(check);
    replay.finish(null);
    await h.settle(workflowRunId);
    expect(h.run(workflowRunId).ended?.payload.outcome).toBe("completed");
    const completed = projection.getRun(run.id);
    if (completed === undefined) throw new Error("Expected a handoff.");
    expect(
      workflowHandoffActivity(
        completed,
        (id) => h.store.readRun(id),
        () => false,
      ),
    ).toBe("unknown");
  },
);
