import { randomUUID } from "node:crypto";
import {
  decodeEventActor,
  decodeUtcTimestamp,
  type AutomationDefinitionDraft,
} from "@octant/contracts";
import { decodeScriptedWorkflowTriggerChoices } from "@octant/contracts/scripted-workflow-triggers";
import {
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
} from "@octant/contracts/scripted-workflows";
import { afterEach, expect, it } from "vitest";
import { AutomationCommandService } from "../automation/automationCommandService";
import { AutomationEventStore } from "../automation/automationEventStore";
import { initialAutomationEventCheckpoint } from "../automation/automationEventSourceState";
import {
  automationSourceSnapshotDigest,
  initialAutomationFileCheckpoint,
} from "../automation/automationFileSourceState";
import {
  AUTOMATION_TEST_IDS,
  automationLocalWindowPrincipal,
  automationWorkflowDraftFixture,
} from "../automation/automationTestFixtures";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { ScriptedWorkflowBindings } from "./scriptedWorkflowBindings";
import { checkWorkflowTriggerInput } from "./scriptedWorkflowTriggerStart";

const hosts: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
});

function fixture() {
  const h = new ScriptedTestHarness();
  hosts.push(h);
  const id = h.enable("weekly-summary");
  const state = () => {
    const definition = h.store.projection.definition(id);
    if (definition === undefined) throw new Error("Expected an enabled workflow.");
    return definition;
  };
  const now = () => decodeUtcTimestamp(h.clock.now());
  const configure = (generation: number, requested: ReadonlyArray<unknown>) => {
    h.store.append(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, id, state().version, [
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged,
        payload: {
          triggerPlan: {
            generation,
            timeZone: "America/New_York",
            anchorAt: now(),
            items: decodeScriptedWorkflowTriggerChoices(requested),
          },
        },
      },
    ]);
  };
  let sourceReads = 0;
  let fileAvailable = true;
  let quiet = true;
  const eventStore = () =>
    new AutomationEventStore({
      journal: h.host.journal,
      uuid: randomUUID,
      actor: decodeEventActor({ kind: "local-user", actorId: AUTOMATION_TEST_IDS.actor }),
    });
  function bindings() {
    const projection = h.host.automation;
    const store = eventStore();
    const commands = new AutomationCommandService({
      store,
      projection,
      hostId: "local",
      clock: now,
    });
    const draft = automationWorkflowDraftFixture();
    const projectBinding = {
      hostId: draft.hostId,
      projectId: draft.projectId,
      projectVersion: draft.projectVersion,
      mode: "work",
      binding: draft.binding,
    } satisfies Pick<
      AutomationDefinitionDraft,
      "hostId" | "projectId" | "projectVersion" | "mode" | "binding"
    >;
    return new ScriptedWorkflowBindings({
      workflows: h.store.projection,
      routines: projection,
      store,
      now,
      wake: () => undefined,
      execute: (...args) => commands.executeWorkflowBinding(...args),
      projectBinding: async () => ({
        ...projectBinding,
        projectId: state().enabled?.projectId ?? projectBinding.projectId,
        binding: {
          ...projectBinding.binding,
          projectId: state().enabled?.projectId ?? projectBinding.projectId,
        },
      }),
      prepareFile: async (command, current) => {
        sourceReads += 1;
        if (!fileAvailable) throw new Error("The inbox is offline.");
        const checkpoint = initialAutomationFileCheckpoint(
          (command.kind === "create-automation" ? "a" : "b").repeat(64),
          now(),
        );
        return {
          kind: "definition",
          automationId: command.automationId,
          expectedVersion: command.expectedVersion,
          definition: command.definition,
          checkpoint,
          current,
        };
      },
      prepareEvent: async (command, current) => {
        const trigger = command.definition.trigger;
        if (trigger.kind !== "integration-event") return undefined;
        const rearm = command.kind === "update-automation" && command.rearmEvents === true;
        const sourceIdentity = (rearm ? "b" : "a").repeat(64);
        return {
          definition: {
            ...command.definition,
            trigger: { ...trigger, sourceIdentity, sourceLabel: "Checks" },
          },
          checkpoint: {
            ...initialAutomationEventCheckpoint(sourceIdentity, now()),
            observationRevision:
              projection.getEventSource(command.automationId)?.observationRevision ?? 0,
          },
          current: () => current() && quiet,
        };
      },
      prepareRearm: async () => {
        throw new Error("No held file batch.");
      },
      prepareFinish: async () => undefined,
    });
  }
  return {
    eventStore,
    setQuiet(value: boolean) {
      quiet = value;
    },
    configure,
    state,
    h,
    bindings,
    now,
    get sourceReads() {
      return sourceReads;
    },
    sourceAvailable(value: boolean) {
      fileAvailable = value;
    },
  };
}

const schedule = {
  trigger: { kind: "weekly-local", weekdays: [1, 2, 3, 4, 5], localTime: "07:00" },
};
const once = { trigger: { kind: "once", at: "2026-11-01T01:30" } };
const interval = { trigger: { kind: "interval", minutes: 30 } };
const inbox = {
  trigger: {
    kind: "file-arrival",
    directory: "Inbox",
    includeExtensions: ["txt", "pdf"],
    excludeDirectories: [],
    settleSeconds: 2,
    automaticStartLimit: 8,
  },
};
const person = automationLocalWindowPrincipal();

it("binds confirmed schedules with the host's zone, fold rule and interval anchor", async () => {
  const f = fixture();
  f.h.clock.set("2026-10-01T15:00:00.000Z");
  f.configure(1, [schedule, once, interval]);
  const result = await f.bindings().repair(f.state(), person, () => true);
  expect(result.incomplete).toBe(false);
  expect(result.bindings.map(({ trigger }) => trigger)).toEqual(
    expect.arrayContaining([
      { ...schedule.trigger, timeZone: "America/New_York" },
      { kind: "once", scheduledAt: "2026-11-01T05:30:00.000Z" },
      { kind: "interval", intervalMinutes: 30, anchorAt: "2026-10-01T15:30:00.000Z" },
    ]),
  );
});

it("keeps an equivalent file source through reordering, replacement, concurrent Repair and restart", async () => {
  const f = fixture();
  f.configure(1, [schedule, inbox, interval]);
  const first = await f.bindings().repair(f.state(), person, () => true);
  const file = first.bindings.find(({ trigger }) => trigger.kind === "file-arrival");
  if (file === undefined) throw new Error("Expected a file binding.");
  expect(first.incomplete).toBe(false);
  const checkpoint = f.h.host.automation.getFileSource(file.id);
  expect(checkpoint?.observationRevision).toBe(1);
  expect(f.sourceReads).toBe(1);
  f.configure(2, [
    { ...inbox, trigger: { ...inbox.trigger, includeExtensions: ["pdf", "txt"] } },
    schedule,
    once,
  ]);
  f.h.restart();
  const repair = f.bindings();
  repair.cleanup();
  expect(repair.view(f.state()).incomplete).toBe(true);
  const [, last] = await Promise.all([
    repair.repair(f.state(), person, () => true),
    repair.repair(f.state(), person, () => true),
  ]);
  expect(last.incomplete).toBe(false);
  expect(last.bindings.find(({ trigger }) => trigger.kind === "file-arrival")?.id).toBe(file.id);
  expect(f.h.host.automation.getFileSource(file.id)).toEqual(checkpoint);
  expect(f.sourceReads).toBe(1);
  expect(
    f.h.host.automation.listDefinitions().find((entry) => entry.trigger.kind === "interval")
      ?.lifecycle,
  ).toBe("archived");
  f.h.disable(f.state().definitionId);
  repair.cleanup();
  expect(
    f.h.host.automation.listDefinitions().every(({ lifecycle }) => lifecycle === "archived"),
  ).toBe(true);
});

it("keeps a partial generation and waits for live person authority before repairing a file source", async () => {
  const f = fixture();
  f.sourceAvailable(false);
  f.configure(1, [schedule, inbox]);
  const partial = await f.bindings().repair(f.state(), person, () => true);
  expect(partial.incomplete).toBe(true);
  expect(partial.bindings).toHaveLength(1);
  f.h.restart();
  const repair = f.bindings();
  f.sourceAvailable(true);
  repair.cleanup();
  expect(f.sourceReads).toBe(1);
  expect((await repair.repair(f.state(), person, () => false)).incomplete).toBe(true);
  expect(f.sourceReads).toBe(1);
  expect((await repair.repair(f.state(), person, () => true)).incomplete).toBe(false);
});

it("accepts reviewed fixed input only when it fits the workflow schema", () => {
  const declaration = {
    input: { type: "object", required: ["label"], properties: { label: { type: "string" } } },
  };
  expect(checkWorkflowTriggerInput(declaration, {})).toMatchObject({ status: "invalid" });
  expect(checkWorkflowTriggerInput(declaration, { label: 7 })).toMatchObject({ status: "invalid" });
  expect(checkWorkflowTriggerInput(declaration, { label: "nightly" })).toEqual({
    status: "valid",
    input: { label: "nightly" },
  });
});

it("repairs a replaced folder without losing its activity, debit or held batch through replay", async () => {
  const f = fixture();
  f.configure(1, [inbox]);
  const bindings = f.bindings();
  const [file] = (await bindings.repair(f.state(), person, () => true)).bindings;
  if (file === undefined) throw new Error("Expected a file binding.");
  const before = f.h.host.automation.getFileSource(file.id);
  if (before === undefined) throw new Error("Expected a file checkpoint.");
  const snapshot = Array.from({ length: 33 }, (_, i) => ({
    path: "file" + String(i).padStart(2, "0") + ".txt",
    digest: "b".repeat(64),
    size: 1,
  }));
  const held = {
    files: snapshot.map((file) => file.path),
    snapshot,
    digest: automationSourceSnapshotDigest(snapshot),
    observedAt: f.now(),
  };
  const activityWindow = [randomUUID()];
  f.eventStore().appendOccurrenceLedger({
    automationId: file.id,
    expectedVersion: file.version,
    events: [
      {
        kind: "file-source-observed",
        definitionRevision: 1,
        checkpoint: {
          ...before,
          observationRevision: 2,
          phase: "needs-rearm",
          reason: "source-changed",
          baselineReady: true,
          automaticStarts: 1,
          activityWindow,
          held,
        },
        at: f.now(),
      },
    ],
  });
  const [observed] = bindings.view(f.state()).bindings;
  if (!observed) throw new Error("Expected the observed binding.");
  expect(observed.fileSource?.heldFiles).toHaveLength(32);
  expect(observed).toMatchObject({ omittedHeldFiles: 1 });
  const control = {
    kind: "repair-trigger-source" as const,
    automationId: file.id,
    expectedVersion: observed.version,
    sourceIdentity: before.sourceIdentity,
    observationRevision: 2,
  };
  expect(
    await bindings.control(
      f.state(),
      person,
      { ...control, sourceIdentity: "c".repeat(64) },
      () => true,
    ),
  ).toMatchObject({ status: "refused" });
  expect(f.sourceReads).toBe(1);
  expect(await bindings.control(f.state(), person, control, () => true)).toMatchObject({
    status: "changed",
  });
  expect(await bindings.control(f.state(), person, control, () => true)).toMatchObject({
    status: "refused",
    reason: "stale-version",
  });
  f.h.restart();
  expect(f.h.host.automation.getFileSource(file.id)).toMatchObject({
    observationRevision: 3,
    sourceIdentity: "b".repeat(64),
    phase: "needs-rearm",
    reason: "definition-changed",
    automaticStarts: 1,
    activityWindow,
    held,
  });
});

it.each(["held", "needs-rearm"] as const)(
  "only resets a %s event source after explicit review while quiet",
  async (phase) => {
    const f = fixture();
    const trigger = {
      kind: "integration-event",
      integrationId: "github",
      sourceId: "checks",
      filters: {},
      pollMinutes: 1,
    };
    f.configure(1, [{ trigger }]);
    const bindings = f.bindings();
    const [binding] = (await bindings.repair(f.state(), person, () => true)).bindings;
    if (!binding) throw new Error("Expected an event binding.");
    const before = f.h.host.automation.getEventSource(binding.id);
    if (!before) throw new Error("Expected an event checkpoint.");
    const pending = [
      { id: "one", label: "Test", occurredAt: f.now(), data: "body", routineOutput: false },
    ];
    f.eventStore().appendOccurrenceLedger({
      automationId: binding.id,
      expectedVersion: binding.version,
      events: [
        {
          kind: "event-source-observed",
          definitionRevision: 1,
          checkpoint: {
            ...before,
            observationRevision: 1,
            phase,
            reason: phase === "held" ? "busy-input" : "source-changed",
            baselineReady: true,
            automaticStarts: 1,
            pending,
          },
          at: f.now(),
        },
      ],
    });
    f.configure(2, [{ trigger }]);
    const [observed] = (await bindings.repair(f.state(), person, () => true)).bindings;
    if (!observed) throw new Error("Expected the observed binding.");
    expect(observed.eventSource).toMatchObject({
      phase,
      pendingCount: 1,
      observationRevision: 1,
      sourceIdentity: before.sourceIdentity,
    });
    const control = {
      kind: "repair-trigger-source" as const,
      automationId: binding.id,
      expectedVersion: observed.version,
      sourceIdentity: before.sourceIdentity,
      observationRevision: 1,
    };
    f.setQuiet(false);
    expect(await bindings.control(f.state(), person, control, () => true)).toMatchObject({
      status: "refused",
    });
    f.setQuiet(true);
    expect(
      await bindings.control(f.state(), person, { ...control, observationRevision: 0 }, () => true),
    ).toMatchObject({ status: "refused" });
    expect(await bindings.control(f.state(), person, control, () => true)).toMatchObject({
      status: "changed",
    });
    f.h.restart();
    expect(f.h.host.automation.getEventSource(binding.id)).toMatchObject({
      phase: "arming",
      automaticStarts: 0,
      sourceIdentity: "b".repeat(64),
      pending: [],
    });
  },
);
