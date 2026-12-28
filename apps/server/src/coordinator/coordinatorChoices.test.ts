import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadWithCheckout,
  decodeProjectId,
  decodeWindowId,
  type CheckoutThreadCommand,
  type CheckoutSettings,
  type ThreadWithCheckout,
  type CoordinatorChoices,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessRoutingSettings,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type Project,
} from "@octant/contracts";
import { decodeReviewFlowsDocument } from "@octant/contracts/review-flows";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import { MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { reviewFlowsBlockFor, type ReviewFlowsBlockSources } from "../reviewFlows/reviewFlowsBlock";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import { CoordinatorService, type CoordinatorServicePorts } from "./coordinatorService";

const now = "2026-12-23T12:00:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";
const WORKER = "20000000-0000-4000-8000-000000000002";
const PLANNER = "20000000-0000-4000-8000-000000000003";
const PLANNER_WORKER = "20000000-0000-4000-8000-000000000004";
const CONVERSATION = "20000000-0000-4000-8000-000000000005";
const ORDINARY = "20000000-0000-4000-8000-000000000006";
const NEW_WORKER = "20000000-0000-4000-8000-0000000000aa";
const PROVIDER = "60000000-0000-4000-8000-000000000001";
const HOST = "00000000-0000-4000-8000-0000000000aa";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId(PROJECT);

function model(modelId: string): NativeHarnessSlotCandidate {
  return { hostId: HOST, providerInstanceId: PROVIDER, modelId } as never;
}
const settingsModel = model("settings-model");
const projectModel = model("project-model");
const ownModel = model("own-model");

function slot(id: string, candidates: ReadonlyArray<NativeHarnessSlotCandidate>) {
  return { id: id as never, candidates } as NativeHarnessSlot;
}
const everyModel = [settingsModel, projectModel, ownModel];
/** Settings lists every model for each role; the Project narrows two of them. */
const settingsRoles: NativeHarnessRoutingConfiguration = {
  slots: [slot("default", everyModel), slot("slow", everyModel), slot("deep", everyModel)],
  jobSlots: [],
};
const projectRoles: NativeHarnessRoutingConfiguration = {
  slots: [slot("default", [projectModel]), slot("slow", [projectModel])],
  jobSlots: [],
};
/** The coordinator's own models for Builder and Reviewer. */
const ownRoles: CoordinatorChoices = {
  modelRoles: [
    { id: "default" as never, candidates: [ownModel] },
    { id: "slow" as never, candidates: [ownModel] },
  ],
};

const flows = decodeReviewFlowsDocument({
  flows: [
    {
      name: "Normal",
      when: "Most changes.",
      default: true,
      steps: [[{ kind: "build", modelRole: "default" }]],
    },
    {
      name: "Security",
      when: "Rights, money or data.",
      steps: [[{ kind: "build", modelRole: "deep" }]],
    },
  ],
  otherChecks: [],
});

function checkoutThread(id: string, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Coordinate the release",
    lifecycle: "active",
    providerInstanceId: PROVIDER,
    modelId: "coordinator-model",
    executionPolicy: "auto-accept-edits",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/coordinate",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

const directories: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { force: true, recursive: true });
});

function countStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-coordinator-choices-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite"));
  connections.push(connection);
  const migration = MIGRATIONS.find((entry) => entry.name === "create_coordinator_count_store");
  if (migration === undefined) throw new Error("The coordinator count migration is missing.");
  connection.exec(migration.sql);
  return createCoordinatorCountStore(connection);
}

/**
 * A Project with one coordinator a person made, a worker it started, the
 * Project's designated planner with a worker of its own, the Project
 * conversation and an ordinary thread.
 */
function harness(choices: CoordinatorChoices | undefined = ownRoles) {
  const own = choices === undefined ? {} : { coordinatorChoices: choices };
  const threads = new Map<string, ThreadWithCheckout>([
    [COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true, messageWake: true, ...own })],
    [
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, coordinatorFlow: "Security" }),
    ],
    // A thread that kept choices and was then designated planner reads none.
    [PLANNER, checkoutThread(PLANNER, { coordinator: true, ...own })],
    [PLANNER_WORKER, checkoutThread(PLANNER_WORKER, { coordinatorThreadId: PLANNER })],
    [CONVERSATION, checkoutThread(CONVERSATION, { coordinator: true })],
    [ORDINARY, checkoutThread(ORDINARY)],
  ]);
  const executed: Array<{ readonly command: CheckoutThreadCommand; readonly context: unknown }> =
    [];
  const self = { settings: undefined as CheckoutSettings | undefined };
  const ports: CoordinatorServicePorts = {
    readThread: (id) => threads.get(id),
    readThreads: () => [...threads.values()],
    readProject: () => ({ id: PROJECT, type: "code", lifecycle: "active" }) as never as Project,
    readSettings: () => self.settings,
    isDesignatedPlanner: (id) => id === PLANNER,
    isProjectConversation: (thread) => String(thread.id) === CONVERSATION,
    isMarked: () => false,
    threadActivity: () => ({ state: "idle", latestTurn: undefined }),
    providerKnown: () => true,
    readReviewFlows: () => flows,
    executeCode: async (_window, command, context) => {
      executed.push({ command, context });
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: "70000000-0000-4000-8000-000000000001",
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.createManaged) {
        threads.set(
          String(command.threadId),
          checkoutThread(String(command.threadId), {
            coordinatorThreadId: COORDINATOR,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
          }),
        );
        return { kind: "managed-thread-created" } as never;
      }
      throw new Error("unexpected command");
    },
    startHostTurn: async () => ({ status: "started", operationId: "turn-1" }),
    propose: () => ({ status: "proposed", proposalId: "proposal-1" }),
    readRoles: () => ({ host: settingsRoles, project: projectRoles }),
    candidateFacts: (_project, candidate) => ({
      label: `${String(candidate.modelId)} name`,
      providerKind: "claude-code",
      providerName: "Anthropic",
      allowed: true,
      toolsVerified: true,
      readsImages: true,
      contextTokens: 200_000,
    }),
    counts: countStore(),
    uuid: () => NEW_WORKER,
    now: () => Date.parse(now),
  };
  const service = new CoordinatorService(ports);
  const stopCoordinating = () => {
    const { coordinator: _role, coordinatorChoices: _choices, ...rest } = threads.get(COORDINATOR)!;
    threads.set(COORDINATOR, rest as ThreadWithCheckout);
  };
  return Object.assign(self, { service, threads, executed, stopCoordinating });
}

function start(fields: Record<string, unknown>, callerThreadId = COORDINATOR) {
  return {
    callerThreadId,
    windowId,
    fields: {
      operation: "start",
      title: "Fix the flaky test",
      prompt: "Find and fix the flaky test.",
      ...fields,
    },
    profileAllowsStart: true,
  };
}

function created(h: ReturnType<typeof harness>) {
  return h.executed.find((entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged);
}

/** The router a helper's route is resolved by, over the same Settings and Project roles. */
function helperRouter() {
  const settings: NativeHarnessRoutingSettings = {
    configuration: settingsRoles,
    version: 1 as never,
    updatedAt: now as never,
  };
  return new NativeHarnessRouter({
    store: {
      host: () => settings,
      projectOverride: () => ({
        projectId,
        configuration: projectRoles,
        version: 1 as never,
        updatedAt: now as never,
      }),
    },
    isReady: () => true,
  });
}

describe("whose choices are in force for a thread", () => {
  it("gives a coordinator its own choices and a worker those of the coordinator that started it", () => {
    const h = harness();
    expect(h.service.choicesInForce(COORDINATOR)).toEqual(ownRoles);
    expect(h.service.choicesInForce(WORKER)).toEqual(ownRoles);
    expect(h.service.choicesInForce(ORDINARY)).toBeUndefined();
    expect(h.service.choicesInForce("missing")).toBeUndefined();
  });

  it("gives a worker none once its coordinator stopped coordinating", () => {
    const h = harness();
    h.stopCoordinating();
    expect(h.service.choicesInForce(COORDINATOR)).toBeUndefined();
    expect(h.service.choicesInForce(WORKER)).toBeUndefined();
  });

  it("gives none to a designated planner, its workers and the Project conversation", () => {
    const h = harness();
    expect(h.service.choicesInForce(PLANNER)).toBeUndefined();
    expect(h.service.choicesInForce(PLANNER_WORKER)).toBeUndefined();
    expect(h.service.choicesInForce(CONVERSATION)).toBeUndefined();
  });
});

describe("the order a role's models are read in", () => {
  it("starts a worker on the coordinator's own model for its role, before the Project's and Settings'", async () => {
    const h = harness();
    const answer = await h.service.start(start({ task: "feature", size: "normal" }));
    expect(answer.result).toMatchObject({
      status: "started",
      role: "Builder",
      model: "own-model name",
    });
    expect(created(h)?.command).toMatchObject({
      providerInstanceId: PROVIDER,
      modelId: "own-model",
    });
    expect(created(h)?.context).toMatchObject({
      coordinatorChoice: { role: "default", rank: "main" },
    });
  });

  it("starts a worker on the Project's model for a role the coordinator did not choose, then Settings'", async () => {
    const project = harness({});
    await project.service.start(start({ task: "feature", size: "normal" }));
    expect(created(project)?.command).toMatchObject({ modelId: "project-model" });

    // Hard problems is neither the coordinator's nor the Project's choice.
    const settings = harness();
    await settings.service.start(start({ task: "feature", size: "hard" }));
    expect(created(settings)?.command).toMatchObject({ modelId: "settings-model" });
  });

  it("starts a worker on the Project's model again after Stop coordinating and Make Coordinator", async () => {
    const h = harness();
    h.stopCoordinating();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, messageWake: true }),
    );
    await h.service.start(start({ task: "feature", size: "normal" }));
    expect(created(h)?.command).toMatchObject({ modelId: "project-model" });
  });

  it("shows the coordinator's agent its own models on the role card", () => {
    const h = harness();
    expect(h.service.contextFor(COORDINATOR)).toContain("Builder (builder): b1 own-model name");
    expect(harness({}).service.contextFor(COORDINATOR)).toContain(
      "Builder (builder): b1 project-model name",
    );
  });

  it("routes a helper of the coordinator and a helper of its worker to the coordinator's choice first", () => {
    const h = harness();
    const router = helperRouter();
    for (const parent of [COORDINATOR, WORKER]) {
      const coordinator = h.service.choicesInForce(parent)?.modelRoles;
      // A helper routed by the role its job is bound to.
      expect(router.resolve({ job: "reviewer", projectId, coordinator })).toMatchObject({
        kind: "primary",
        slotId: "slow",
        candidate: ownModel,
      });
      // A helper that names a model role, and that role's readiness, take the same order.
      expect(
        router.resolve({ job: "custom", modelRole: "default" as never, projectId, coordinator }),
      ).toMatchObject({ kind: "primary", slotId: "default", candidate: ownModel });
      // A role the coordinator did not choose keeps Settings' list, the Project having none.
      expect(
        router.resolve({ job: "custom", modelRole: "deep" as never, projectId, coordinator }),
      ).toMatchObject({ kind: "primary", slotId: "deep", candidate: settingsModel });
    }
  });

  it("routes a helper by the Project's choice where no coordinator's choice is in force", () => {
    const h = harness();
    h.stopCoordinating();
    const router = helperRouter();
    for (const parent of [WORKER, PLANNER, PLANNER_WORKER, ORDINARY]) {
      const coordinator = h.service.choicesInForce(parent)?.modelRoles;
      expect(router.resolve({ job: "reviewer", projectId, coordinator })).toMatchObject({
        kind: "primary",
        slotId: "slow",
        candidate: projectModel,
      });
    }
  });
});

describe("a coordinator's own choice of flows", () => {
  const sources: ReviewFlowsBlockSources = {
    document: () => flows,
    modelRoles: () => settingsRoles,
    helperAgents: () => true,
    byProject: () => undefined,
  };
  const blockFor = (h: ReturnType<typeof harness>, threadId: string) => {
    const thread = h.threads.get(threadId)!;
    return reviewFlowsBlockFor(
      sources,
      {
        projectId: PROJECT,
        coordinatorFlow: thread.coordinatorFlow,
        coordinatorChoices: h.service.choicesInForce(threadId),
      },
      h.service.isCoordinator(threadId),
    );
  };

  it("sends no block to a coordinator with Review flows Off, nor to a worker it started", () => {
    const on = harness();
    expect(blockFor(on, COORDINATOR)?.text).toContain("Normal (default)");
    expect(blockFor(on, WORKER)?.text).toContain('chose the flow "Security"');

    const off = harness({ reviewFlows: "off" });
    expect(blockFor(off, COORDINATOR)).toBeUndefined();
    expect(blockFor(off, WORKER)).toBeUndefined();
    // The worker keeps its flow: after Stop coordinating the choice is gone with the role.
    off.stopCoordinating();
    expect(blockFor(off, WORKER)?.text).toContain('chose the flow "Security"');
  });

  it("refuses flow on a start by a coordinator with Review flows Off, and starts the worker without it", async () => {
    const h = harness({ reviewFlows: "off" });
    const refused = await h.service.start(
      start({ task: "feature", size: "normal", flow: "Normal" }),
    );
    expect(refused.result).toEqual({
      status: "refused",
      reason: "flow-unavailable",
      message: "Review flows are off for this coordinator. Start the worker without flow.",
    });
    expect(created(h)).toBeUndefined();
    expect(
      (await h.service.start(start({ task: "feature", size: "normal" }))).result,
    ).toMatchObject({ status: "started" });
    expect(created(h)?.context).not.toHaveProperty("coordinatorFlow");
  });

  it("marks the coordinator's Default flow in its block, and Settings' default where that flow is gone", () => {
    const named = blockFor(harness({ defaultFlow: "Security" as never }), COORDINATOR)?.text;
    expect(named).toContain("Security (default): Rights, money or data.");
    expect(named).not.toContain("Normal (default)");

    const gone = blockFor(harness({ defaultFlow: "Renamed away" as never }), COORDINATOR)?.text;
    expect(gone).toContain("Normal (default): Most changes.");
    expect(gone).not.toContain("Security (default)");
  });

  it("leaves a start that names no flow without one, whatever the coordinator's Default flow", async () => {
    const h = harness({ defaultFlow: "Security" as never });
    await h.service.start(start({ task: "feature", size: "normal" }));
    expect(created(h)?.context).not.toHaveProperty("coordinatorFlow");
  });
});
