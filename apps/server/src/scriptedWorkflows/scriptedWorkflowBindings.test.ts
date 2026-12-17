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
import { initialAutomationFileCheckpoint } from "../automation/automationFileSourceState";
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
  function bindings() {
    const projection = h.host.automation;
    const store = new AutomationEventStore({
      journal: h.host.journal,
      uuid: randomUUID,
      actor: decodeEventActor({ kind: "local-user", actorId: AUTOMATION_TEST_IDS.actor }),
    });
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
        const checkpoint = initialAutomationFileCheckpoint("a".repeat(64), now());
        return {
          kind: "definition",
          automationId: command.automationId,
          expectedVersion: command.expectedVersion,
          definition: command.definition,
          checkpoint,
          current,
        };
      },
      prepareEvent: async () => undefined,
      prepareRearm: async () => {
        throw new Error("No held file batch.");
      },
      prepareFinish: async () => undefined,
    });
  }
  return {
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
