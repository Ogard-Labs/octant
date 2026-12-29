import {
  decodeNativeHarnessSlotCandidate,
  decodeUtcTimestamp,
  type CoordinatorChoices,
  type NativeHarnessRoutingConfiguration,
} from "@octant/contracts";
import { decodeChangeReviewFlows } from "@octant/contracts/review-flows";
import { describe, expect, it } from "vitest";
import {
  checkCoordinatorChoices,
  COORDINATOR_CHOICES_UNAVAILABLE_MESSAGES,
  coordinatorChoicesInForce,
  coordinatorChoicesUnavailable,
  coordinatorChoicesWithRole,
  coordinatorModelRoleChoiceOf,
  coordinatorRoutingRoleIds,
  storedCoordinatorChoices,
  type CoordinatorChoicesRecord,
} from "./coordinatorChoicesPolicy";
import { effectiveWorkerRoleSlot } from "./coordinatorWorkerChoicePolicy";
import { builtInModelRoleName, modelRoleNamesFor } from "./modelRoleNames";
import {
  modelRoleListInForce,
  modelRoleListInForceWithSource,
  resolveNativeHarnessRoute,
} from "./nativeHarnessRoutingPolicy";
import {
  coordinatorDefaultReviewFlow,
  REVIEW_FLOW_START_UNAVAILABLE_MESSAGES,
  reviewFlowsBlockText,
  reviewFlowsFramingFor,
  reviewFlowStartUnavailable,
} from "./reviewFlowsPolicy";

const host = "00000000-0000-4000-8000-0000000000aa";
const now = decodeUtcTimestamp("2026-12-23T12:00:00.000Z");
const model = (modelId: string) =>
  decodeNativeHarnessSlotCandidate({
    hostId: host,
    providerInstanceId: "00000000-0000-4000-8000-000000000001",
    modelId,
  });
const [settingsModel, projectModel, ownModel, unlisted] = [
  model("settings-model"),
  model("project-model"),
  model("own-model"),
  model("unlisted-model"),
];

const settings: NativeHarnessRoutingConfiguration = {
  slots: [
    { id: "default" as never, candidates: [settingsModel, projectModel, ownModel] },
    { id: "slow" as never, candidates: [settingsModel, projectModel, ownModel] },
    { id: "deep" as never, candidates: [settingsModel] },
    { id: "live-qa" as never, label: "Live QA", candidates: [settingsModel, ownModel] },
  ],
  jobSlots: [],
};
const project: NativeHarnessRoutingConfiguration = {
  slots: [
    { id: "default" as never, candidates: [projectModel] },
    { id: "slow" as never, candidates: [projectModel] },
  ],
  jobSlots: [],
};
const own = [{ id: "slow" as never, candidates: [ownModel] }] as const;
const allReady = () => ({ ready: true });

describe("the order a role's list is read in", () => {
  it("reads a coordinator's choice first, then the Project's, then Settings'", () => {
    const lists = { host: settings, project, coordinator: own };
    expect(modelRoleListInForceWithSource("slow", lists)).toEqual({
      slot: own[0],
      source: "coordinator",
    });
    expect(modelRoleListInForceWithSource("default", lists)).toMatchObject({
      slot: { candidates: [projectModel] },
      source: "project",
    });
    expect(modelRoleListInForceWithSource("deep", lists)).toMatchObject({
      slot: { candidates: [settingsModel] },
      source: "settings",
    });
    expect(modelRoleListInForce("quick", lists)).toBeUndefined();
    // Without a coordinator's choice the role is the Project's, then Settings'.
    expect(modelRoleListInForce("slow", { host: settings, project })?.candidates).toEqual([
      projectModel,
    ]);
    expect(modelRoleListInForce("slow", { host: settings })?.candidates).toEqual([
      settingsModel,
      projectModel,
      ownModel,
    ]);
  });

  it("routes a helper and a role it names from the coordinator's choice before the Project's", () => {
    const base = { host: settings, project, facts: allReady, now } as const;
    expect(resolveNativeHarnessRoute({ ...base, job: "reviewer", coordinator: own })).toMatchObject(
      { kind: "primary", slotId: "slow", candidate: ownModel },
    );
    expect(resolveNativeHarnessRoute({ ...base, job: "reviewer" })).toMatchObject({
      kind: "primary",
      slotId: "slow",
      candidate: projectModel,
    });
    // A helper that names a role walks that role's list in the same order.
    expect(
      resolveNativeHarnessRoute({
        ...base,
        job: "implementer",
        modelRole: "slow" as never,
        coordinator: own,
      }),
    ).toMatchObject({ kind: "primary", slotId: "slow", candidate: ownModel });
    // A role the coordinator did not choose keeps the Project's list.
    expect(
      resolveNativeHarnessRoute({ ...base, job: "implementer", coordinator: own }),
    ).toMatchObject({ kind: "primary", slotId: "default", candidate: projectModel });
  });

  it("applies the coordinator's own two choices for the role it chose", () => {
    const asks = [{ id: "slow" as never, candidates: [ownModel], askBeforeUsing: true }];
    expect(
      resolveNativeHarnessRoute({
        host: settings,
        project,
        coordinator: asks,
        job: "reviewer",
        facts: allReady,
        now,
      }),
    ).toMatchObject({ kind: "unroutable", slotId: "slow", reason: "approval-required" });
  });

  it("starts a worker from the coordinator's choice for its role", () => {
    const roles = { host: settings, project, coordinator: own };
    expect(effectiveWorkerRoleSlot(roles, "slow")?.candidates).toEqual([ownModel]);
    expect(effectiveWorkerRoleSlot(roles, "default")?.candidates).toEqual([projectModel]);
    expect(effectiveWorkerRoleSlot(roles, "deep")?.candidates).toEqual([settingsModel]);
  });
});

describe("whose choices are in force for a thread", () => {
  const choices: CoordinatorChoices = { modelRoles: [...own], reviewFlows: "off" };
  const threads = new Map<string, CoordinatorChoicesRecord>([
    ["coordinator", { coordinator: true, coordinatorChoices: choices }],
    ["worker", { coordinatorThreadId: "coordinator" }],
    ["stopped", { coordinatorChoices: choices }],
    ["orphan", { coordinatorThreadId: "stopped" }],
    ["planner", { coordinator: true, coordinatorChoices: choices }],
    ["planner-worker", { coordinatorThreadId: "planner" }],
    ["ordinary", {}],
  ]);
  const inForce = (id: string) =>
    coordinatorChoicesInForce({
      thread: threads.get(id)!,
      readThread: (threadId) => threads.get(threadId),
      keepsNone: (thread) => thread === threads.get("planner"),
    });

  it("gives a coordinator its own and a worker its coordinator's, by recorded lineage", () => {
    expect(inForce("coordinator")).toBe(choices);
    expect(inForce("worker")).toBe(choices);
    expect(inForce("ordinary")).toBeUndefined();
  });

  it("gives none to a worker whose coordinator stopped coordinating or is gone", () => {
    expect(inForce("stopped")).toBeUndefined();
    expect(inForce("orphan")).toBeUndefined();
    expect(
      coordinatorChoicesInForce({
        thread: { coordinatorThreadId: "missing" },
        readThread: () => undefined,
        keepsNone: () => false,
      }),
    ).toBeUndefined();
  });

  it("gives none to a designated planner and to the workers it starts", () => {
    expect(inForce("planner")).toBeUndefined();
    expect(inForce("planner-worker")).toBeUndefined();
  });

  it("says which thread keeps choices of its own", () => {
    const facts = { coordinator: true, projectConversation: false, designatedPlanner: false };
    expect(coordinatorChoicesUnavailable(facts)).toBeUndefined();
    expect(coordinatorChoicesUnavailable({ ...facts, coordinator: false })).toBe(
      "not-a-coordinator",
    );
    expect(coordinatorChoicesUnavailable({ ...facts, projectConversation: true })).toBe(
      "project-conversation",
    );
    expect(coordinatorChoicesUnavailable({ ...facts, designatedPlanner: true })).toBe(
      "designated-planner",
    );
    expect(COORDINATOR_CHOICES_UNAVAILABLE_MESSAGES["designated-planner"]).toBe(
      "The thread that surveys the board keeps no model routing of its own. It uses the Project's.",
    );
  });
});

describe("the models a coordinator may keep", () => {
  it("accepts only models Settings lists for the same role", () => {
    expect(
      checkCoordinatorChoices({ choices: { modelRoles: [...own] }, settings }),
    ).toBeUndefined();
    expect(checkCoordinatorChoices({ choices: {}, settings })).toBeUndefined();
  });

  it("refuses a model Settings does not list for the role, naming the role and the model", () => {
    expect(
      checkCoordinatorChoices({
        choices: { modelRoles: [{ id: "slow" as never, candidates: [ownModel, unlisted] }] },
        settings,
      }),
    ).toEqual({
      reason: "model-not-in-settings",
      roleId: "slow",
      candidate: unlisted,
      message:
        "unlisted-model is not in Settings for Reviewer. A coordinator can use only the models Settings lists.",
    });
    // Settings lists the model for another role only, so this role still refuses it.
    expect(
      checkCoordinatorChoices({
        choices: { modelRoles: [{ id: "deep" as never, candidates: [ownModel] }] },
        settings,
      }),
    ).toMatchObject({ reason: "model-not-in-settings", roleId: "deep", candidate: ownModel });
    // A role Settings does not hold has no list to choose from.
    expect(
      checkCoordinatorChoices({
        choices: { modelRoles: [{ id: "quick" as never, candidates: [ownModel] }] },
        settings,
      }),
    ).toMatchObject({ reason: "model-not-in-settings", roleId: "quick" });
    // A role of the person's own is named as they named it.
    expect(
      checkCoordinatorChoices({
        choices: { modelRoles: [{ id: "live-qa" as never, candidates: [projectModel] }] },
        settings,
      })?.message,
    ).toBe(
      "project-model is not in Settings for Live QA. A coordinator can use only the models Settings lists.",
    );
  });

  it("stores only the parts that say something, and nothing once every part is the Project's", () => {
    expect(storedCoordinatorChoices({})).toBeUndefined();
    expect(storedCoordinatorChoices({ modelRoles: [] })).toBeUndefined();
    expect(storedCoordinatorChoices({ modelRoles: [], defaultFlow: "Security" as never })).toEqual({
      defaultFlow: "Security",
    });
    expect(storedCoordinatorChoices({ modelRoles: [...own], reviewFlows: "off" })).toEqual({
      modelRoles: [...own],
      reviewFlows: "off",
    });
  });

  it("changes one role and keeps the rest", () => {
    const before: CoordinatorChoices = { modelRoles: [...own], reviewFlows: "off" };
    const builder = { id: "default" as never, candidates: [ownModel] };
    expect(coordinatorChoicesWithRole(before, "default", builder)).toEqual({
      modelRoles: [...own, builder],
      reviewFlows: "off",
    });
    expect(coordinatorChoicesWithRole(before, "slow", undefined)).toEqual({ reviewFlows: "off" });
    expect(coordinatorChoicesWithRole(undefined, "default", builder)).toEqual({
      modelRoles: [builder],
    });
  });
});

describe("the roles a coordinator's Model routing shows", () => {
  it("lists the worker roles, then every role a flow's stage names that Settings still holds", () => {
    const flows = [
      {
        name: "QA",
        steps: [
          [{ kind: "build", modelRole: "deep" }],
          [
            { kind: "role-check", name: "Live QA", modelRole: "live-qa" },
            { kind: "role-check", name: "Reads logs", modelRole: "task" },
            { kind: "role-check", name: "Gone", modelRole: "removed-role" },
          ],
          [{ kind: "lead-check", name: "Fact check" }],
        ],
      },
    ] as never;
    const names = modelRoleNamesFor(settings);
    expect(coordinatorRoutingRoleIds({ flows }, names)).toEqual([
      "default",
      "quick",
      "deep",
      "slow",
      "live-qa",
      "task",
    ]);
    // Without flows, or where they could not be read, the worker roles alone.
    expect(coordinatorRoutingRoleIds({ flows: [] }, names)).toEqual([
      "default",
      "quick",
      "deep",
      "slow",
    ]);
    expect(coordinatorRoutingRoleIds(undefined, names)).toHaveLength(4);
  });

  it("keeps a role's models, reasoning levels and two choices, and leaves its name and larger model in Settings", () => {
    const candidates = [{ ...ownModel, reasoning: "high" }, settingsModel];
    expect(
      coordinatorModelRoleChoiceOf({
        id: "live-qa" as never,
        label: "Live QA",
        candidates,
        askBeforeUsing: true,
        continueOnFallback: false,
        overflowPromotion: settingsModel,
      }),
    ).toEqual({
      id: "live-qa",
      candidates,
      askBeforeUsing: true,
      continueOnFallback: false,
    });
    expect(coordinatorModelRoleChoiceOf({ id: "deep" as never, candidates })).toEqual({
      id: "deep",
      candidates,
    });
  });
});

describe("a coordinator's own choice of flows", () => {
  const stage = { kind: "build", modelRole: "default" };
  const document = decodeChangeReviewFlows({
    expectedVersion: 0,
    document: {
      flows: [
        { name: "Normal", when: "Most changes.", default: true, steps: [[stage]] },
        { name: "Security", when: "For rights, money or data.", steps: [[stage]] },
      ],
      otherChecks: [],
    },
  }).document;
  const block = (coordinatorDefaultFlow?: string) =>
    reviewFlowsBlockText({
      document,
      framing: { kind: "coordinator" },
      roleNames: builtInModelRoleName,
      helperAgents: true,
      ...(coordinatorDefaultFlow === undefined ? {} : { coordinatorDefaultFlow }),
    });

  it("uses the flow a coordinator named as its default, found without regard to case", () => {
    expect(coordinatorDefaultReviewFlow(document, "Security")?.name).toBe("Security");
    expect(coordinatorDefaultReviewFlow(document, "security")?.name).toBe("Security");
    expect(coordinatorDefaultReviewFlow(document, undefined)?.name).toBe("Normal");
  });

  it("uses Settings' default where no flow has the coordinator's name any more", () => {
    expect(coordinatorDefaultReviewFlow(document, "Renamed away")?.name).toBe("Normal");
    expect(coordinatorDefaultReviewFlow({ ...document, flows: [] }, "Security")).toBeUndefined();
  });

  it("marks the coordinator's default flow in its block, and Settings' default otherwise", () => {
    expect(block()).toContain("Normal (default): Most changes.");
    expect(block()).not.toContain("Security (default)");
    expect(block("Security")).toContain("Security (default): For rights, money or data.");
    expect(block("Security")).not.toContain("Normal (default)");
    expect(block("Renamed away")).toContain("Normal (default): Most changes.");
    // Whichever flow is marked, the block is the same length, so its bound holds.
    expect(block("Security")?.length).toBe(block()?.length);
  });

  it("marks only Settings' default for a thread that is not a coordinator", () => {
    const ordinary = reviewFlowsBlockText({
      document,
      framing: { kind: "ordinary-thread" },
      roleNames: builtInModelRoleName,
      helperAgents: true,
      coordinatorDefaultFlow: "Security",
    });
    expect(ordinary).toContain("Normal (default)");
    expect(ordinary).not.toContain("Security (default)");
  });

  it("sends no block to a coordinator whose Review flows is Off, nor to a worker it started", () => {
    const reader = { projectOff: false, coordinates: true, workerFlow: undefined };
    expect(reviewFlowsFramingFor(reader)).toEqual({ kind: "coordinator" });
    expect(reviewFlowsFramingFor({ ...reader, coordinatorOff: true })).toBeUndefined();
    const worker = { projectOff: false, coordinates: false, workerFlow: "Security" };
    expect(reviewFlowsFramingFor(worker)).toEqual({ kind: "worker", flow: "Security" });
    expect(reviewFlowsFramingFor({ ...worker, coordinatorOff: true })).toBeUndefined();
  });

  it("refuses flow on a start by a coordinator whose Review flows is Off", () => {
    const start = { projectOff: false, task: "implement", linked: false };
    expect(reviewFlowStartUnavailable(start)).toBeUndefined();
    expect(reviewFlowStartUnavailable({ ...start, coordinatorOff: true })).toBe("coordinator-off");
    expect(REVIEW_FLOW_START_UNAVAILABLE_MESSAGES["coordinator-off"]).toBe(
      "Review flows are off for this coordinator. Start the worker without flow.",
    );
    // The Project's Off is the wider reason and is the one named.
    expect(reviewFlowStartUnavailable({ ...start, projectOff: true, coordinatorOff: true })).toBe(
      "project-off",
    );
    expect(reviewFlowStartUnavailable({ ...start, task: "review", coordinatorOff: true })).toBe(
      "review",
    );
  });
});
