import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadWithCheckout,
  decodeWindowId,
  type CheckoutThreadCommand,
  type CheckoutSettings,
  type MessageSender,
  type ThreadWithCheckout,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type Project,
} from "@octant/contracts";
import { decodeReviewFlowsDocument } from "@octant/contracts/review-flows";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import { CoordinatorService, type CoordinatorServicePorts } from "./coordinatorService";
import type { CoordinatorCandidateFacts } from "./coordinatorWorkerFacts";

const now = "2026-11-15T12:00:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";
const EARLIER = "20000000-0000-4000-8000-000000000002";
const NEW_WORKER = "20000000-0000-4000-8000-0000000000aa";
const ANTHROPIC = "60000000-0000-4000-8000-000000000001";
const OPENAI = "60000000-0000-4000-8000-000000000002";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const PROMPT = "Find and fix the flaky test in the payments package.";

function candidate(provider: string, modelId: string): NativeHarnessSlotCandidate {
  return {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    providerInstanceId: provider,
    modelId,
  } as never;
}
const sonnet = candidate(ANTHROPIC, "sonnet");
const opus = candidate(ANTHROPIC, "opus");
const haiku = candidate(ANTHROPIC, "haiku");
const astra = candidate(OPENAI, "astra");

function slot(
  id: string,
  candidates: ReadonlyArray<NativeHarnessSlotCandidate>,
  askBeforeUsing?: true,
): NativeHarnessSlot {
  return {
    id: id as never,
    candidates,
    ...(askBeforeUsing === undefined ? {} : { askBeforeUsing }),
  } as NativeHarnessSlot;
}

function checkoutThread(id: string, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "A title an agent wrote",
    lifecycle: "active",
    providerInstanceId: ANTHROPIC,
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
  const directory = mkdtempSync(join(tmpdir(), "octant-coordinator-choice-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite"));
  connections.push(connection);
  const migration = MIGRATIONS.find((entry) => entry.name === "create_coordinator_count_store");
  if (migration === undefined) throw new Error("The coordinator count migration is missing.");
  connection.exec(migration.sql);
  return createCoordinatorCountStore(connection);
}

function harness(
  slots: ReadonlyArray<NativeHarnessSlot>,
  options: {
    readonly seesImagesAvailable?: () => boolean;
    readonly providerModels?: CoordinatorServicePorts["providerModels"];
    readonly readModelOptions?: CoordinatorServicePorts["readModelOptions"];
    readonly reviewFlows?: CoordinatorServicePorts["readReviewFlows"];
  } = {},
) {
  const threads = new Map<string, ThreadWithCheckout>([
    [COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true, messageWake: true })],
  ]);
  const executed: Array<{ readonly command: CheckoutThreadCommand; readonly context: unknown }> =
    [];
  const hostTurns: Array<{
    readonly threadId: string;
    readonly prompt: string;
    readonly worker?: MessageSender["worker"];
  }> = [];
  const proposals: Array<{ readonly workerOptions: Record<string, unknown> }> = [];
  const downMarks: string[] = [];
  const moves: Array<{
    readonly workerId: string;
    readonly model: { readonly providerInstanceId: unknown; readonly modelId: unknown };
    readonly choice: unknown;
  }> = [];
  const facts = new Map<string, Partial<CoordinatorCandidateFacts>>();
  const failedFirstTurns = new Set<string>();
  const marked = new Set<string>();
  let turnCount = 0;
  const self = {
    slots,
    settings: undefined as CheckoutSettings | undefined,
    latest: new Map<string, string>(),
    /** What a thread is doing; one with nothing here is idle. */
    states: new Map<string, "working" | "idle">(),
    /** The admission's answer to the next host turns, when it refuses them. */
    refuseHostTurns: undefined as string | undefined,
    /** Whose scope each host turn was started with. */
    hostTurnScopes: [] as unknown[],
  };
  const ports: CoordinatorServicePorts = {
    readThread: (id) => threads.get(id),
    readThreads: () => [...threads.values()],
    readProject: () => ({ id: PROJECT, type: "code", lifecycle: "active" }) as never as Project,
    readSettings: () => self.settings,
    isDesignatedPlanner: () => false,
    isMarked: (id) => marked.has(id),
    threadActivity: (threadId) => {
      const id = self.latest.get(threadId);
      return {
        state: self.states.get(threadId) ?? "idle",
        latestTurn: id === undefined ? undefined : { id, failed: false },
      };
    },
    providerKnown: () => true,
    ...(options.providerModels === undefined ? {} : { providerModels: options.providerModels }),
    ...(options.readModelOptions === undefined
      ? {}
      : { readModelOptions: options.readModelOptions }),
    ...(options.reviewFlows === undefined ? {} : { readReviewFlows: options.reviewFlows }),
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
    // Each turn is its own origin here, so a copy names the turn it is from.
    scopeOriginOfTurn: (operationId) => ({ deviceId: operationId }),
    startHostTurn: async (threadId, prompt, { worker }, scope) => {
      self.hostTurnScopes.push(scope);
      if (self.refuseHostTurns !== undefined) {
        hostTurns.push({ threadId: String(threadId), prompt });
        return { status: "refused", message: self.refuseHostTurns };
      }
      turnCount += 1;
      hostTurns.push({ threadId: String(threadId), prompt, worker });
      const operationId = `turn-${String(turnCount)}`;
      self.latest.set(String(threadId), operationId);
      return { status: "started", operationId };
    },
    propose: (_coordinator, _draft, workerOptions) => {
      proposals.push({ workerOptions: { ...workerOptions } });
      return { status: "proposed", proposalId: "proposal-1" };
    },
    readRoles: () => ({ host: { slots: self.slots, jobSlots: [] } }),
    candidateFacts: (_project, model) => ({
      label: `${String(model.modelId)} name`,
      providerKind: String(model.providerInstanceId) === OPENAI ? "codex" : "claude-code",
      providerName: String(model.providerInstanceId) === OPENAI ? "OpenAI" : "Anthropic",
      allowed: true,
      toolsVerified: true,
      readsImages: true,
      contextTokens: 200_000,
      ...facts.get(String(model.modelId)),
    }),
    ...(options.seesImagesAvailable === undefined
      ? {}
      : { seesImagesAvailable: options.seesImagesAvailable }),
    markProviderDown: (id) => downMarks.push(id),
    moveWorkerToModel: async (worker, model, choice) => {
      moves.push({ workerId: String(worker.id), model, choice });
      threads.set(String(worker.id), {
        ...worker,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        coordinatorChoice: choice,
      });
      return "moved";
    },
    firstTurnFailedBeforeWork: (_worker, operationId) => failedFirstTurns.has(operationId),
    counts: countStore(),
    uuid: () => NEW_WORKER,
    now: () => Date.parse(now),
  };
  return Object.assign(self, {
    service: new CoordinatorService(ports),
    threads,
    executed,
    hostTurns,
    proposals,
    downMarks,
    moves,
    facts,
    failedFirstTurns,
    marked,
  });
}

const standardRoles = [
  slot("quick", [haiku]),
  slot("default", [sonnet, astra]),
  slot("deep", [opus, astra]),
  slot("slow", [sonnet, astra]),
];

function start(fields: Record<string, unknown>) {
  return {
    callerThreadId: COORDINATOR,
    windowId,
    fields: { operation: "start", title: "Fix the flaky test", prompt: PROMPT, ...fields },
    profileAllowsStart: true,
  };
}

function created(h: ReturnType<typeof harness>) {
  return h.executed.find((entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged);
}

describe("choosing a worker's model from the roles", () => {
  it("refuses raw provider and model ids once roles are set up, and creates nothing", async () => {
    const h = harness(standardRoles);
    const answer = await h.service.start(
      start({ task: "feature", size: "normal", providerInstanceId: OPENAI, modelId: "astra" }),
    );
    expect(answer.isError).toBe(true);
    expect(answer.result).toMatchObject({ status: "refused", reason: "policy" });
    expect(String((answer.result as { message: string }).message)).toContain("b1");
    expect(created(h)).toBeUndefined();
  });

  it("keeps today's rule with no roles: the worker runs on the coordinator's own model", async () => {
    const h = harness([slot("deep", [opus])]);
    const answer = await h.service.start(start({}));
    expect(answer.isError).toBe(false);
    expect(created(h)?.command).toMatchObject({
      providerInstanceId: ANTHROPIC,
      modelId: "coordinator-model",
    });
    expect(created(h)?.context).toEqual({ coordinatorThreadId: COORDINATOR });
  });

  it("asks for task and size once roles are set up", async () => {
    const h = harness(standardRoles);
    const answer = await h.service.start(start({}));
    expect(answer.result).toMatchObject({ status: "refused", reason: "policy" });
    expect(created(h)).toBeUndefined();
  });

  it("starts the role's main model and journals the choice on the worker, never the prompt", async () => {
    const h = harness(standardRoles);
    const answer = await h.service.start(start({ task: "feature", size: "normal" }));
    expect(answer.result).toMatchObject({
      status: "started",
      model: "sonnet name",
      role: "Builder",
    });
    expect(created(h)?.command).toMatchObject({ providerInstanceId: ANTHROPIC, modelId: "sonnet" });
    expect(created(h)?.context).toEqual({
      coordinatorThreadId: COORDINATOR,
      coordinatorChoice: { role: "default", rank: "main" },
    });
    expect(JSON.stringify(created(h)?.context)).not.toContain(PROMPT);
  });

  it("starts the fallback when the main model is at its usage limit and records why", async () => {
    const h = harness(standardRoles);
    h.facts.set("sonnet", { usageLimit: { until: "2026-11-15T14:00:00.000Z" } });
    await h.service.start(start({ task: "feature", size: "normal" }));
    expect(created(h)?.command).toMatchObject({ providerInstanceId: OPENAI, modelId: "astra" });
    expect(created(h)?.context).toMatchObject({
      coordinatorChoice: {
        role: "default",
        rank: { fallback: 1 },
        reason: "main sonnet name at usage limit until 14:00 UTC",
      },
    });
  });

  it("records the coordinator's why for an override", async () => {
    const h = harness(standardRoles);
    await h.service.start(
      start({
        task: "feature",
        size: "normal",
        role: "hard-problems",
        why: "touches three packages",
      }),
    );
    expect(created(h)?.context).toMatchObject({
      coordinatorChoice: { role: "deep", rank: "main", why: "touches three packages" },
    });
  });

  it("refuses with every model's reason and the role card when nothing is eligible", async () => {
    const h = harness(standardRoles);
    for (const id of ["sonnet", "astra", "opus"]) h.facts.set(id, { notReady: "provider-down" });
    const answer = await h.service.start(start({ task: "feature", size: "normal" }));
    expect(answer.result).toMatchObject({ status: "refused", reason: "no-eligible-model" });
    const message = String((answer.result as { message: string }).message);
    expect(message).toContain("sonnet name provider down");
    expect(message).toContain("Builder (builder): b1 sonnet name (Anthropic)");
    expect(created(h)).toBeUndefined();
  });

  it("refuses a named model that is not eligible, with its reason", async () => {
    const h = harness(standardRoles);
    h.facts.set("astra", { notReady: "not-signed-in" });
    const answer = await h.service.start(
      start({ task: "feature", size: "normal", model: "b2", why: "long context" }),
    );
    expect(answer.result).toMatchObject({ status: "refused", reason: "model-not-eligible" });
    expect(String((answer.result as { message: string }).message)).toContain(
      "astra name not signed in",
    );
  });

  it("turns a start in an ask-first role into a proposal even under Start without asking", async () => {
    const h = harness([slot("default", [sonnet]), slot("deep", [opus], true)]);
    const answer = await h.service.start(
      start({ task: "feature", size: "hard", why: "a race across two services" }),
    );
    expect(answer.result).toMatchObject({ status: "proposed" });
    expect(created(h)).toBeUndefined();
    expect(h.proposals[0]?.workerOptions).toMatchObject({
      providerInstanceId: ANTHROPIC,
      modelId: "opus",
      modelName: "opus name",
      choice: { role: "deep", rank: "main" },
    });
  });

  it("climbs one tier for a retry of an earlier worker", async () => {
    const h = harness(standardRoles);
    h.threads.set(
      EARLIER,
      checkoutThread(EARLIER, {
        coordinatorThreadId: COORDINATOR,
        coordinatorChoice: { role: "default", rank: "main" },
      }),
    );
    await h.service.start(start({ task: "feature", size: "normal", retries: EARLIER }));
    expect(created(h)?.context).toMatchObject({ coordinatorChoice: { role: "deep" } });
    const stranger = await h.service.start(
      start({ task: "feature", size: "normal", retries: "20000000-0000-4000-8000-0000000000ff" }),
    );
    expect(stranger.result).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("starts a review on another provider than the reviewed worker", async () => {
    const h = harness(standardRoles);
    h.threads.set(
      EARLIER,
      checkoutThread(EARLIER, { coordinatorThreadId: COORDINATOR, modelId: "sonnet" }),
    );
    await h.service.start(start({ task: "review", size: "normal", reviews: EARLIER }));
    expect(created(h)?.command).toMatchObject({ providerInstanceId: OPENAI });
  });

  it("starts the same worker on the next model when its first request failed before any work", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    h.failedFirstTurns.add("turn-1");
    await h.service.sweep();
    expect(h.downMarks).toEqual([ANTHROPIC]);
    expect(h.moves).toHaveLength(1);
    expect(h.moves[0]?.model).toMatchObject({ providerInstanceId: OPENAI, modelId: "astra" });
    expect(h.moves[0]?.choice).toMatchObject({ role: "default", rank: { fallback: 1 } });
    expect(JSON.stringify(h.moves[0]?.choice)).toContain(
      "first request on sonnet name failed before any work",
    );
    expect(h.hostTurns).toEqual([
      { threadId: NEW_WORKER, prompt: PROMPT },
      { threadId: NEW_WORKER, prompt: PROMPT },
    ]);
  });

  it("leaves a worker whose first turn did work on its model", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    await h.service.sweep();
    expect(h.moves).toEqual([]);
  });

  it("moves again when the next model's first request also fails, and stops when none is left", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    h.failedFirstTurns.add("turn-1");
    await h.service.sweep();
    h.failedFirstTurns.add("turn-2");
    await h.service.sweep();
    // Builder's list is spent, so the worker borrows Hard problems.
    expect(h.moves.map((move) => move.model.modelId)).toEqual(["astra", "opus"]);
    // Every model of the roles has failed once: the worker stays for the
    // coordinator and the person.
    h.failedFirstTurns.add("turn-3");
    await h.service.sweep();
    await h.service.sweep();
    expect(h.moves).toHaveLength(2);
    expect(h.hostTurns.filter((turn) => turn.threadId === NEW_WORKER)).toHaveLength(3);
  });

  it("leaves a worker whose model a person changed after its first request failed", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    const worker = h.threads.get(NEW_WORKER);
    if (worker === undefined) throw new Error("no worker");
    h.threads.set(NEW_WORKER, {
      ...worker,
      providerInstanceId: OPENAI as never,
      modelId: "astra" as never,
    });
    h.failedFirstTurns.add("turn-1");
    await h.service.sweep();
    expect(h.moves).toEqual([]);
    expect(h.downMarks).toEqual([]);
    expect(h.hostTurns.filter((turn) => turn.threadId === NEW_WORKER)).toHaveLength(1);
  });

  it("leaves a worker a person closed after its first request failed", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    const worker = h.threads.get(NEW_WORKER);
    if (worker === undefined) throw new Error("no worker");
    h.threads.set(NEW_WORKER, { ...worker, lifecycle: "archived" });
    h.failedFirstTurns.add("turn-1");
    await h.service.sweep();
    expect(h.moves).toEqual([]);
  });

  it("writes a role card of host facts after the roster, with no agent-written text", async () => {
    const h = harness(standardRoles);
    h.facts.set("haiku", { usageLimit: { until: "2026-11-15T14:00:00.000Z" } });
    await h.service.start(start({ task: "feature", size: "normal" }));
    const context = h.service.contextFor(COORDINATOR) ?? "";
    expect(context).toContain("Model roles, written by Octant from its own facts");
    expect(context).toContain(
      "Builder (builder): b1 sonnet name (Anthropic) 200k images:yes ready · fallback b2 astra name (OpenAI) 200k images:yes ready",
    );
    expect(context).toContain(
      "Quick edit (quick-edit): b3 haiku name (Anthropic) 200k images:yes at limit until 14:00 UTC",
    );
    expect(context).toContain(
      "Track record (this coordinator, last 20): b1 1 started, 0 settled, 0 archived before settling",
    );
    expect(context).not.toContain("A title an agent wrote");
    expect(context).not.toContain(PROMPT);
    expect(h.marked.size).toBe(0);
  });

  it("counts workers in other Projects in the track record for a turn with the scope alone", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    const worker = h.threads.get(NEW_WORKER);
    if (worker === undefined) throw new Error("no worker");
    h.threads.set(NEW_WORKER, {
      ...worker,
      projectId: "40000000-0000-4000-8000-0000000000ee" as never,
    });
    const card = (holdsScope: boolean) => h.service.contextFor(COORDINATOR, { holdsScope }) ?? "";
    expect(card(true)).toContain("b1 1 started");
    expect(card(false)).toContain("Track record (this coordinator, last 20): none yet");
    // The card a refused start answers with is the same one.
    const refused = async (scopeOrigin: object | undefined) =>
      JSON.stringify(
        await h.service.start({
          ...start({ task: "feature", size: "normal", model: "b9", why: "It is better." }),
          scopeOrigin,
        }),
      );
    expect(await refused({})).toContain("b1 1 started");
    expect(await refused(undefined)).toContain("none yet");
  });

  it("chooses again in the Builder role for Use Builder instead", () => {
    const h = harness([slot("default", [sonnet]), slot("deep", [opus], true)]);
    expect(h.service.rechooseAsBuilder(COORDINATOR)).toEqual({
      status: "chosen",
      resolved: {
        providerInstanceId: ANTHROPIC,
        modelId: "sonnet",
        choice: { role: "default", rank: "main" },
        modelName: "sonnet name",
      },
    });
  });

  it("keeps a review off the reviewed provider and images readable for Use Builder instead", () => {
    const h = harness([slot("default", [sonnet, astra]), slot("slow", [opus], true)]);
    expect(
      h.service.rechooseAsBuilder(COORDINATOR, { reviewedProviderKind: "claude-code" }),
    ).toMatchObject({ status: "chosen", resolved: { modelId: "astra" } });
    h.facts.set("sonnet", { readsImages: false });
    expect(h.service.rechooseAsBuilder(COORDINATOR, { needsImages: true })).toMatchObject({
      status: "chosen",
      resolved: { modelId: "astra" },
    });
  });

  it("lets image work reach a builder that cannot read images only while Sees images can describe one", () => {
    const able = harness([slot("default", [sonnet]), slot("vision", [haiku])], {
      seesImagesAvailable: () => true,
    });
    able.facts.set("sonnet", { readsImages: false });
    expect(able.service.rechooseAsBuilder(COORDINATOR, { needsImages: true })).toMatchObject({
      status: "chosen",
      resolved: { modelId: "sonnet" },
    });
    // The role lists a model, but the host cannot send it an image now.
    const unable = harness([slot("default", [sonnet]), slot("vision", [haiku])], {
      seesImagesAvailable: () => false,
    });
    unable.facts.set("sonnet", { readsImages: false });
    expect(unable.service.rechooseAsBuilder(COORDINATOR, { needsImages: true })).not.toMatchObject({
      status: "chosen",
    });
  });

  it("keeps the request's filters on an ask-first proposal", async () => {
    const h = harness([slot("default", [sonnet]), slot("slow", [astra], true)]);
    h.threads.set(EARLIER, checkoutThread(EARLIER, { coordinatorThreadId: COORDINATOR }));
    await h.service.start(
      start({ task: "review", size: "normal", reviews: EARLIER, needsImages: true }),
    );
    expect(h.proposals[0]?.workerOptions).toMatchObject({
      needsImages: true,
      reviewedProviderKind: "claude-code",
    });
  });

  it("allows overriding roles with a named account profile, model, why, and model options", async () => {
    const AURORA = "60000000-0000-4000-8000-000000000009";
    const h = harness(standardRoles, {
      providerModels: () => [
        {
          providerInstanceId: AURORA,
          displayName: "Claude Aurora",
          enabled: true,
          ready: true,
          modelIds: ["claude-opus-5-5"],
        },
      ],
      readModelOptions: (providerId, modelId) =>
        providerId === AURORA && modelId === "claude-opus-5-5"
          ? [
              {
                id: "thought_level",
                displayName: "Thought level",
                kind: "selection",
                values: ["low", "medium", "high"],
              },
            ]
          : undefined,
    });

    const answer = await h.service.start(
      start({
        task: "review",
        size: "normal",
        providerInstanceId: "claude aurora",
        modelId: "claude-opus-5-5",
        options: { thought_level: "high" },
        why: "the maintainer asked for Claude Aurora Opus 5.5 High",
      }),
    );

    expect(answer.isError).toBe(false);
    expect(answer.result).toMatchObject({ status: "started" });
    expect(created(h)?.command).toMatchObject({
      providerInstanceId: AURORA,
      modelId: "claude-opus-5-5",
      modelOptionValues: { thought_level: "high" },
    });
    expect(created(h)?.context).toMatchObject({
      coordinatorChoice: {
        why: "the maintainer asked for Claude Aurora Opus 5.5 High",
      },
    });
  });

  it("refuses an explicit provider and model override when tools are not verified or image input is unavailable", async () => {
    const AURORA = "60000000-0000-4000-8000-000000000009";
    const h = harness(standardRoles, {
      seesImagesAvailable: () => false,
      providerModels: () => [
        {
          providerInstanceId: AURORA,
          displayName: "Claude Aurora",
          enabled: true,
          ready: true,
          modelIds: ["claude-opus-5-5"],
        },
      ],
    });
    h.facts.set("claude-opus-5-5", { toolsVerified: false });

    const unverifiedTools = await h.service.start(
      start({
        task: "feature",
        size: "normal",
        providerInstanceId: "Claude Aurora",
        modelId: "claude-opus-5-5",
        why: "user asked for Claude Aurora",
      }),
    );
    expect(unverifiedTools.isError).toBe(true);
    expect(unverifiedTools.result).toMatchObject({
      status: "refused",
      reason: "model-not-eligible",
    });
    expect(String((unverifiedTools.result as { message: string }).message)).toContain(
      "tools are not verified",
    );
    expect(created(h)).toBeUndefined();

    h.facts.set("claude-opus-5-5", { toolsVerified: true, readsImages: false });
    const missingImages = await h.service.start(
      start({
        task: "feature",
        size: "normal",
        needsImages: true,
        providerInstanceId: "Claude Aurora",
        modelId: "claude-opus-5-5",
        why: "user asked for Claude Aurora",
      }),
    );
    expect(missingImages.isError).toBe(true);
    expect(missingImages.result).toMatchObject({
      status: "refused",
      reason: "model-not-eligible",
    });
    expect(String((missingImages.result as { message: string }).message)).toContain(
      "cannot read images",
    );
    expect(created(h)).toBeUndefined();

    const withSeesImages = harness(standardRoles, {
      seesImagesAvailable: () => true,
      providerModels: () => [
        {
          providerInstanceId: AURORA,
          displayName: "Claude Aurora",
          enabled: true,
          ready: true,
          modelIds: ["claude-opus-5-5"],
        },
      ],
    });
    withSeesImages.facts.set("claude-opus-5-5", { toolsVerified: true, readsImages: false });
    const allowedViaSeesImages = await withSeesImages.service.start(
      start({
        task: "feature",
        size: "normal",
        needsImages: true,
        providerInstanceId: "Claude Aurora",
        modelId: "claude-opus-5-5",
        why: "user asked for Claude Aurora",
      }),
    );
    expect(allowedViaSeesImages.isError).toBe(false);
    expect(allowedViaSeesImages.result).toMatchObject({ status: "started" });
  });
});

describe("naming a review flow on a start", () => {
  const build = (modelRole: string) => ({ kind: "build", modelRole });
  const diffReview = { kind: "role-check", name: "Diff review", modelRole: "slow" };
  const flows = decodeReviewFlowsDocument({
    flows: [
      { name: "Normal", when: "Most changes.", default: true, steps: [[build("default")]] },
      { name: "Security", when: "Rights, money or data.", steps: [[build("deep")], [diffReview]] },
      { name: "Typo", when: "One-line fixes.", steps: [[build("quick")]] },
    ],
    otherChecks: [],
  });
  const withFlows = (slots: ReadonlyArray<NativeHarnessSlot> = standardRoles) =>
    harness(slots, { reviewFlows: () => flows });

  it("starts the worker in the flow's Build role with no why, and journals the flow's name on it with the model choice", async () => {
    const h = withFlows();
    const answer = await h.service.start(
      start({ task: "feature", size: "quick", flow: "  security " }),
    );
    expect(answer.result).toMatchObject({
      status: "started",
      role: "Hard problems",
      model: "opus name",
      flow: "Security",
    });
    expect(created(h)?.command).toMatchObject({ providerInstanceId: ANTHROPIC, modelId: "opus" });
    // The name as Settings holds it, never the agent's spelling.
    expect(created(h)?.context).toMatchObject({
      coordinatorThreadId: COORDINATOR,
      coordinatorChoice: { role: "deep", rank: "main" },
      coordinatorFlow: "Security",
    });
    expect(JSON.stringify(created(h)?.context)).not.toContain("why");
  });

  it("gives a worker started without a flow none", async () => {
    const h = withFlows();
    const answer = await h.service.start(start({ task: "feature", size: "quick" }));
    expect(answer.result).toMatchObject({ status: "started", role: "Quick edit" });
    expect(answer.result).not.toHaveProperty("flow");
    expect(created(h)?.context).not.toHaveProperty("coordinatorFlow");
  });

  it("lets an explicit role still override the flow's Build role with its why, and keeps the flow", async () => {
    const h = withFlows();
    const missing = await h.service.start(
      start({ task: "feature", size: "normal", flow: "Security", role: "quick-edit" }),
    );
    expect(missing.result).toMatchObject({ status: "refused", reason: "policy" });
    await h.service.start(
      start({
        task: "feature",
        size: "normal",
        flow: "Security",
        role: "quick-edit",
        why: "a one-line change",
      }),
    );
    expect(created(h)?.context).toMatchObject({
      coordinatorChoice: { role: "quick", why: "a one-line change" },
      coordinatorFlow: "Security",
    });
  });

  it("starts a retry one tier above the worker it retries and never below the flow's Build role", async () => {
    const retryOf = async (retriedRole: string, flow: string) => {
      const h = withFlows();
      h.threads.set(
        EARLIER,
        checkoutThread(EARLIER, {
          coordinatorThreadId: COORDINATOR,
          coordinatorChoice: { role: retriedRole, rank: "main" },
        }),
      );
      await h.service.start(start({ task: "feature", size: "quick", retries: EARLIER, flow }));
      return created(h)?.context;
    };
    // One tier above the retried worker, where that is above the Build role.
    expect(await retryOf("quick", "Typo")).toMatchObject({
      coordinatorChoice: { role: "default" },
      coordinatorFlow: "Typo",
    });
    expect(await retryOf("default", "Normal")).toMatchObject({
      coordinatorChoice: { role: "deep" },
    });
    // The Build role where it is higher: the retry never starts below it.
    expect(await retryOf("quick", "Security")).toMatchObject({
      coordinatorChoice: { role: "deep" },
      coordinatorFlow: "Security",
    });
  });

  it("carries the flow on a proposal, which starts nothing until a person approves", async () => {
    const asking = withFlows([
      slot("quick", [haiku]),
      slot("default", [sonnet]),
      slot("deep", [opus], true),
    ]);
    const asked = await asking.service.start(
      start({ task: "feature", size: "quick", flow: "Security" }),
    );
    expect(asked.result).toMatchObject({ status: "proposed" });
    expect(created(asking)).toBeUndefined();
    expect(asking.proposals[0]?.workerOptions).toMatchObject({
      modelId: "opus",
      choice: { role: "deep", rank: "main" },
      flow: "Security",
    });

    const proposing = withFlows();
    proposing.settings = {
      coordinatorStarting: "propose-for-approval",
    } as unknown as CheckoutSettings;
    await proposing.service.start(start({ task: "feature", size: "normal", flow: "normal" }));
    expect(created(proposing)).toBeUndefined();
    expect(proposing.proposals[0]?.workerOptions).toMatchObject({ flow: "Normal" });
    // A proposal for a start that named none carries none.
    await proposing.service.start(start({ task: "feature", size: "normal" }));
    expect(proposing.proposals[1]?.workerOptions).not.toHaveProperty("flow");
  });

  it("answers a name that matches no flow with the flows, and an empty list on a host with none", async () => {
    const h = withFlows();
    const unknown = await h.service.start(
      start({ task: "feature", size: "normal", flow: "Thorough" }),
    );
    expect(unknown).toMatchObject({
      isError: true,
      result: {
        status: "refused",
        reason: "flow-unknown",
        flows: ["Normal", "Security", "Typo"],
      },
    });
    const empty = await h.service.start(start({ task: "feature", size: "normal", flow: "" }));
    expect(empty.result).toMatchObject({ reason: "flow-unknown" });

    const none = harness(standardRoles);
    const answer = await none.service.start(
      start({ task: "feature", size: "normal", flow: "Normal" }),
    );
    expect(answer.result).toMatchObject({ status: "refused", reason: "flow-unknown", flows: [] });
    expect(created(h)).toBeUndefined();
    expect(created(none)).toBeUndefined();
    expect(h.proposals).toEqual([]);
  });

  it("answers flow-unavailable for a Project with flows off, for a review and for a linked worker, each saying which", async () => {
    const off = withFlows();
    off.settings = { reviewFlowsByProject: { [PROJECT]: "off" } } as unknown as CheckoutSettings;
    const projectOff = await off.service.start(
      start({ task: "feature", size: "normal", flow: "Normal" }),
    );
    expect(projectOff.result).toMatchObject({
      status: "refused",
      reason: "flow-unavailable",
      message: expect.stringContaining("off for this Project"),
    });
    // The same start without the flow still starts there.
    expect(
      (await off.service.start(start({ task: "feature", size: "normal" }))).result,
    ).toMatchObject({ status: "started" });
    expect(created(off)?.context).not.toHaveProperty("coordinatorFlow");

    const h = withFlows();
    h.threads.set(EARLIER, checkoutThread(EARLIER, { coordinatorThreadId: COORDINATOR }));
    const review = await h.service.start(
      start({ task: "review", size: "normal", reviews: EARLIER, flow: "Normal" }),
    );
    expect(review.result).toMatchObject({
      status: "refused",
      reason: "flow-unavailable",
      message: expect.stringContaining("review is itself a check"),
    });
    const linked = await h.service.start({
      ...start({ flow: "Normal" }),
      linked: { targets: [], current: () => true },
    });
    expect(linked.result).toMatchObject({
      status: "refused",
      reason: "flow-unavailable",
      message: expect.stringContaining("flows are kept on this host"),
    });
    expect(created(h)).toBeUndefined();
    expect(h.proposals).toEqual([]);
  });

  it("records the flow on a host with no model roles, where the worker runs on the coordinator's own model", async () => {
    const h = harness([], { reviewFlows: () => flows });
    const answer = await h.service.start(start({ flow: "Security" }));
    expect(answer.result).toMatchObject({ status: "started", flow: "Security" });
    expect(created(h)?.command).toMatchObject({ modelId: "coordinator-model" });
    expect(created(h)?.context).toMatchObject({ coordinatorFlow: "Security" });
    expect(created(h)?.context).not.toHaveProperty("coordinatorChoice");
  });

  it("keeps the flow's Build role when a worker's first request fails and it starts on the next model", async () => {
    const h = withFlows();
    await h.service.start(start({ task: "feature", size: "quick", flow: "Security" }));
    expect(created(h)?.command).toMatchObject({ modelId: "opus" });
    h.failedFirstTurns.add("turn-1");
    await h.service.sweep();
    // Hard problems' next model, never Quick edit's, which size alone would pick.
    expect(h.moves[0]).toMatchObject({
      workerId: NEW_WORKER,
      model: { providerInstanceId: OPENAI, modelId: "astra" },
      choice: { role: "deep" },
    });
  });
});

const WORKER = "20000000-0000-4000-8000-0000000000bb";

/** Reports the thread's latest turn as stopped on the model it runs on now. */
function stopNow(
  h: ReturnType<typeof harness>,
  threadId: string,
  availability: "usage-limit" | "down" | undefined,
) {
  const thread = h.threads.get(threadId);
  return h.service.continueOnFallback(threadId, availability, {
    operationId: h.latest.get(threadId) ?? "none",
    providerInstanceId: String(thread?.providerInstanceId),
    modelId: String(thread?.modelId),
  });
}

describe("continuing a running worker on its role's fallback", () => {
  function running(
    slots: ReadonlyArray<NativeHarnessSlot>,
    overrides: Record<string, unknown> = {},
  ) {
    const h = harness(slots);
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        modelId: "sonnet",
        coordinatorChoice: { role: "default", rank: "main" },
        ...overrides,
      }),
    );
    h.latest.set(WORKER, "stopped-turn");
    return h;
  }
  const workerTurns = (h: ReturnType<typeof harness>) =>
    h.hostTurns.filter((turn) => turn.threadId === WORKER);

  it("moves a worker that hit its usage limit mid-run to the next model and continues with one host turn", async () => {
    const h = running(standardRoles);
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("continued");
    // The turn goes on for whoever started the one that stopped.
    expect(h.hostTurnScopes[0]).toEqual({ deviceId: "stopped-turn" });
    expect(h.moves).toEqual([
      {
        workerId: WORKER,
        model: astra,
        choice: {
          role: "default",
          rank: { fallback: 1 },
          reason: "sonnet name (Anthropic) at usage limit; continued on astra name (OpenAI)",
          move: "continued-on-fallback",
        },
      },
    ]);
    expect(workerTurns(h)).toHaveLength(1);
    expect(workerTurns(h)[0]?.prompt).toContain(
      "Octant moved this thread from sonnet name (Anthropic) to astra name (OpenAI) because sonnet name hit its usage limit",
    );
    expect(workerTurns(h)[0]?.prompt).toContain("continue where you left off");
  });

  it("moves a worker whose provider failed for availability mid-run, and marks it down", async () => {
    const h = running(standardRoles);
    expect(await stopNow(h, WORKER, "down")).toBe("continued");
    expect(h.downMarks).toEqual([ANTHROPIC]);
    expect(h.moves[0]?.model).toBe(astra);
    expect(workerTurns(h)[0]?.prompt).toContain("because sonnet name was unavailable");
  });

  it("moves within the same provider by the ordinary model change the runtime switches on", async () => {
    const h = running([slot("default", [sonnet, opus, astra])]);
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("continued");
    // The same provider change a person's model pick makes: the runtime
    // carries the session on with a model switch where the provider supports
    // one, and starts a disclosed hand-off where it does not.
    expect(h.moves[0]?.model).toBe(opus);
    expect(h.moves[0]?.choice).toMatchObject({ rank: { fallback: 1 } });
  });

  it("passes over a sibling model the host's own facts hold at the limit too", async () => {
    const h = running([slot("default", [sonnet, opus, astra])]);
    h.facts.set("opus", { usageLimit: {} });
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("continued");
    expect(h.moves[0]?.model).toBe(astra);
    expect(h.moves[0]?.choice).toMatchObject({ rank: { fallback: 2 } });
  });

  it("counts a stop with no availability signal only while the host's facts hold the account at its limit", async () => {
    const h = running(standardRoles);
    expect(await stopNow(h, WORKER, undefined)).toBe("stays");
    expect(h.moves).toHaveLength(0);
    h.latest.set(WORKER, "another-stop");
    h.facts.set("sonnet", { usageLimit: { until: "2026-11-15T14:00:00.000Z" } });
    expect(await stopNow(h, WORKER, undefined)).toBe("continued");
    expect(h.moves[0]?.model).toBe(astra);
  });

  it("pauses as before when the role's Continue on the fallback box is off", async () => {
    const h = running([
      { ...slot("default", [sonnet, astra]), continueOnFallback: false } as NativeHarnessSlot,
    ]);
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
    expect(h.moves).toHaveLength(0);
    expect(h.hostTurns).toHaveLength(0);
  });

  it("pauses rather than move into a role that asks a person first", async () => {
    const h = running([slot("default", [sonnet]), slot("deep", [opus], true)]);
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
    expect(h.moves).toHaveLength(0);
    expect(h.hostTurns).toHaveLength(0);
  });

  it("acts only on the turn that stopped: a person's turn or model change since leaves the worker", async () => {
    const stoppedOn = {
      operationId: "stopped-turn",
      providerInstanceId: ANTHROPIC,
      modelId: "sonnet",
    };
    const personTurn = running(standardRoles);
    // A person's message started a turn between the stop and the hook.
    personTurn.latest.set(WORKER, "person-turn");
    expect(await personTurn.service.continueOnFallback(WORKER, "usage-limit", stoppedOn)).toBe(
      "stays",
    );
    const personModel = running(standardRoles, { modelId: "opus" });
    expect(await personModel.service.continueOnFallback(WORKER, "usage-limit", stoppedOn)).toBe(
      "stays",
    );
    expect([...personTurn.moves, ...personModel.moves]).toHaveLength(0);
    expect([...personTurn.hostTurns, ...personModel.hostTurns]).toHaveLength(0);
    // The same stop with nothing changed since moves it.
    const unchanged = running(standardRoles);
    expect(await unchanged.service.continueOnFallback(WORKER, "usage-limit", stoppedOn)).toBe(
      "continued",
    );
  });

  it("never moves a worker whose model a person changed", async () => {
    const h = running(standardRoles, { coordinatorChoice: { role: "default", rank: "person" } });
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
    expect(h.moves).toHaveLength(0);
  });

  it("never moves a thread a person started, the coordinator itself, or one put away, Done, snoozed or archived", async () => {
    const person = running(standardRoles, {
      coordinatorThreadId: undefined,
      coordinatorChoice: undefined,
    });
    expect(await stopNow(person, WORKER, "usage-limit")).toBe("stays");
    const coordinator = running(standardRoles);
    coordinator.latest.set(COORDINATOR, "its-turn");
    expect(await stopNow(coordinator, COORDINATOR, "usage-limit")).toBe("stays");
    for (const rest of [
      { completedAt: now },
      { markedDoneAt: now },
      { snooze: { until: "2026-11-16T09:00:00.000Z", at: now } },
      { lifecycle: "archived" },
    ]) {
      const h = running(standardRoles, rest);
      expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
      expect(h.moves).toHaveLength(0);
    }
    expect(person.moves).toHaveLength(0);
    expect(coordinator.moves).toHaveLength(0);
  });

  it("leaves a worker with the person's own usage-limit hand-off to that hand-off", async () => {
    const h = running(standardRoles, { usageLimitHandoff: { providerInstanceId: OPENAI } });
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
  });

  it("walks the list once and pauses at its end, never looping back", async () => {
    const h = running([slot("default", [sonnet, astra])]);
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("continued");
    // The same stop reported twice moves the worker once.
    h.latest.set(WORKER, "stopped-turn");
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("stays");
    // The continuing turn stops too: nothing is left after astra, so it pauses.
    h.latest.set(WORKER, "continued-turn-stopped");
    expect(await stopNow(h, WORKER, "down")).toBe("stays");
    expect(h.moves).toHaveLength(1);
    expect(workerTurns(h)).toHaveLength(1);
  });

  it("tells the coordinator with a continued-on-fallback notice of host facts that does not mark it", async () => {
    const h = running(standardRoles);
    await stopNow(h, WORKER, "usage-limit");
    const context = h.service.contextFor(COORDINATOR) ?? "";
    expect(context).toContain(`${WORKER}@${PROJECT} continued-on-fallback at ${now}`);
    expect(context).not.toContain("A title an agent wrote");
    expect(h.marked.size).toBe(0);
    // The notice woke the idle coordinator under the ordinary wake bounds.
    expect(h.hostTurns.find((turn) => turn.threadId === COORDINATOR)?.worker).toEqual({
      threadId: WORKER,
      change: "changed-model",
    });
  });

  it("still wakes a coordinator that was working for the new model, while the worker works on", async () => {
    const h = running(standardRoles);
    h.states.set(COORDINATOR, "working");
    await stopNow(h, WORKER, "usage-limit");
    h.states.set(WORKER, "working");
    await h.service.sweep();
    // A wait that ran out says that the worker works, and nothing of its model.
    h.service.saw(COORDINATOR, `${WORKER}@${PROJECT}`, "working");
    const woken = () => h.hostTurns.filter((turn) => turn.threadId === COORDINATOR);
    expect(woken()).toEqual([]);
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(woken().map(({ worker }) => worker)).toEqual([
      { threadId: WORKER, change: "changed-model" },
    ]);
  });

  it("treats a refused continuing turn as an ordinary refusal: moved, told, and no turn", async () => {
    const h = running(standardRoles);
    h.refuseHostTurns = "This Project reached its spend ceiling.";
    expect(await stopNow(h, WORKER, "usage-limit")).toBe("continued");
    expect(h.moves).toHaveLength(1);
    expect(h.latest.get(WORKER)).toBe("stopped-turn");
    expect(h.service.contextFor(COORDINATOR)).toContain("continued-on-fallback");
  });

  it("leaves a first turn that failed before any work to the first-request move", async () => {
    const h = harness(standardRoles);
    await h.service.start(start({ task: "feature", size: "normal" }));
    const operationId = h.latest.get(NEW_WORKER) ?? "";
    h.failedFirstTurns.add(operationId);
    expect(await stopNow(h, NEW_WORKER, "down")).toBe("stays");
    expect(h.moves).toHaveLength(0);
  });
});
