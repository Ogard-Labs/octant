import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Queue, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  decodeAgentRunParentThreadId,
  decodeEventActor,
  decodeNativeHarnessRoutingSettings,
  decodeNativeHarnessSlotCandidate,
  decodeProviderInstanceId,
  decodeProviderRuntimeEvent,
  decodeProviderServiceLimits,
  decodeWindowId,
  ACP_AGENT_KINDS,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type AgentRunAuthority,
  type AgentRunId,
  type AgentRunResultDeliveryMark,
  type NativeHarnessRouteDecision,
  type ProviderDriverKind,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import type {
  ProviderAcquireInput,
  ProviderDriver,
  ProviderSessionResume,
  ProviderSessionStart,
} from "@octant/provider-sdk/driver";
import { isNativeHarnessDriverKind, modelRolesRouteHelpers } from "@octant/domain";
import { modelRolesForHelpers } from "@octant/domain/model-role-names";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { createNativeHarnessConnection } from "../harness/nativeHarnessLoop";
import { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import { NativeHarnessSessionStore } from "../harness/nativeHarnessSessionStore";
import { MemoryNativeHarnessTranscriptStore } from "../harness/nativeHarnessTranscriptStore";
import type { NativeHarnessRequest } from "../harness/nativeHarnessTransport";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import {
  AgentResultDeliveryService,
  type AgentResultDeliveryModePort,
} from "./agentResultDeliveryService";
import { agentResultDeliveryBatchPrompt } from "./agentResultDeliveryPrompt";
import { validateAgentResultDelivery } from "./agentResultDeliveryBatch";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import type { AgentsToolUnavailableTarget } from "./agentRunDelegation";
import { AgentRunEventStore } from "./agentRunEventStore";
import { AgentRunLiveConversationStore } from "./agentRunLiveConversationStore";
import { createAgentsManagedTools } from "./agentRunManagedTools";
import {
  AgentRunOrchestrationService,
  createInMemoryCapacityPort,
} from "./agentRunOrchestrationService";
import { AgentRunPersistenceService } from "./agentRunPersistenceService";
import { AgentRunProjection } from "./agentRunProjection";
import { createAgentRunRouteHandler } from "./agentRunRoutes";
import {
  createAgentRunSessionRuntime,
  createRecordedAgentRunContextSnapshotPort,
  type AgentRunSessionRuntimeOptions,
} from "./agentRunSessionRuntime";
import { AgentRunSessionStore } from "./agentRunSessionStore";
import { AgentRunSessionSupervisor } from "./agentRunSessionSupervisor";

const now = "2026-10-03T12:00:00.000Z";
const ids = {
  thread: decodeAgentRunParentThreadId("10000000-0000-4000-8000-000000000001"),
  foreignThread: decodeAgentRunParentThreadId("10000000-0000-4000-8000-000000000002"),
  window: decodeWindowId("10000000-0000-4000-8000-000000000003"),
  foreignWindow: decodeWindowId("10000000-0000-4000-8000-000000000004"),
  octant: decodeProviderInstanceId("10000000-0000-4000-8000-000000000005"),
  provider: decodeProviderInstanceId("10000000-0000-4000-8000-000000000006"),
  claude: decodeProviderInstanceId("10000000-0000-4000-8000-000000000007"),
  opencode: decodeProviderInstanceId("10000000-0000-4000-8000-000000000008"),
  acp: decodeProviderInstanceId("10000000-0000-4000-8000-000000000009"),
  pi: decodeProviderInstanceId("10000000-0000-4000-8000-00000000000a"),
};
type Harness = "Octant Harness" | "provider harness";
const acpKind = ACP_AGENT_KINDS[0];
if (acpKind === undefined) throw new Error("The contract lists no ACP agent kind.");
/**
 * One stand-in for each runtime kind a managed child can run on in
 * production. Each has its own provider instance and model, so a child routed
 * to one is observable only on that driver.
 */
const standIns = {
  claude: { driverKind: "claude", instanceId: ids.claude, modelId: "fixture-claude" },
  codex: { driverKind: "codex", instanceId: ids.provider, modelId: "fixture-provider" },
  opencode: { driverKind: "opencode", instanceId: ids.opencode, modelId: "fixture-opencode" },
  acp: { driverKind: acpKind, instanceId: ids.acp, modelId: "fixture-acp" },
  pi: { driverKind: "pi", instanceId: ids.pi, modelId: "fixture-pi" },
  "openai-compatible": {
    driverKind: "openai-compatible",
    instanceId: ids.octant,
    modelId: "fixture-direct",
  },
} as const satisfies Record<
  string,
  {
    readonly driverKind: ProviderDriverKind;
    readonly instanceId: typeof ids.octant;
    readonly modelId: string;
  }
>;
type StandIn = keyof typeof standIns;
const standInNames = Object.keys(standIns) as ReadonlyArray<StandIn>;
const harnessStandIn: Record<Harness, StandIn> = {
  "Octant Harness": "openai-compatible",
  "provider harness": "codex",
};
const candidates = {
  "Octant Harness": decodeNativeHarnessSlotCandidate({
    hostId: "local",
    providerInstanceId: ids.octant,
    modelId: "fixture-direct",
  }),
  "provider harness": decodeNativeHarnessSlotCandidate({
    hostId: "local",
    providerInstanceId: ids.provider,
    modelId: "fixture-provider",
  }),
};
const liveAuthority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: true,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

/**
 * Fixture transports only: no vendor process, credentials, or network. Direct
 * endpoint children use Octant's real loop; the provider-owned driver emits
 * normalized events at the SDK seam. Both hold their replies until released so
 * sibling admission and separate session identity are observable concurrently.
 */
function fixtureDriver(name: StandIn, released: Promise<void>) {
  const acquired: ProviderAcquireInput[] = [];
  const started: ProviderSessionStart[] = [];
  const resumed: ProviderSessionResume[] = [];
  const requests: NativeHarnessRequest[] = [];
  const transcripts = new MemoryNativeHarnessTranscriptStore();
  const { driverKind, instanceId } = standIns[name];
  const hostOwned = driverKind === "openai-compatible";
  const driver: ProviderDriver = {
    kind: driverKind,
    conversationOwnership: hostOwned ? "host" : "provider",
    probe: () => Effect.die("Fixture readiness is supplied by the host; probing is unexpected."),
    acquire: (input) => {
      acquired.push(input);
      if (hostOwned)
        return createNativeHarnessConnection({
          instanceId: input.instanceId,
          driverKind: "openai-compatible",
          projectRoot: input.projectRoot,
          mode: "chat",
          transcripts,
          admitTurn: () => undefined,
          clock: () => now,
          correlationId: randomUUID,
          transport: {
            open: async () => ({
              fits: () => true,
              send: async (request, stream) => {
                requests.push({
                  ...request,
                  history: request.history.map((message) => ({ ...message })),
                });
                await released;
                const text = `Fixture direct reply: ${request.history.at(-1)?.text}`;
                stream.onEvent({ kind: "text-delta", text });
                stream.onEvent({ kind: "usage", inputTokens: 20, outputTokens: 10 });
                return { text, toolCalls: [] };
              },
              release: () => undefined,
            }),
          },
        }).pipe(
          Effect.map((connection) => ({
            ...connection,
            start: (start: ProviderSessionStart) => {
              started.push(start);
              return connection.start(start);
            },
            resume: (input: ProviderSessionResume) => {
              resumed.push(input);
              return connection.resume(input);
            },
          })),
        );
      return Effect.gen(function* () {
        const queue = yield* Queue.unbounded<ProviderRuntimeEvent>();
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (start: ProviderSessionStart) => {
            started.push(start);
            return Effect.succeed({
              sessionId: start.sessionId,
              resumeCursor: { driverKind, value: `fixture-${name}-session` },
            });
          },
          resume: (input: ProviderSessionResume) => {
            resumed.push(input);
            return Effect.succeed({ sessionId: input.sessionId, resumeCursor: input.resumeCursor });
          },
          send: (turn) =>
            Effect.promise(() => released).pipe(
              Effect.flatMap(() =>
                Queue.offerAll(queue, [
                  decodeProviderRuntimeEvent({
                    kind: "text-delta",
                    instanceId,
                    sessionId: turn.sessionId,
                    sequence: 1,
                    correlationId: randomUUID(),
                    occurredAt: now,
                    text: `Fixture provider reply (${name}): ${turn.prompt}`,
                  }),
                  decodeProviderRuntimeEvent({
                    kind: "usage",
                    instanceId,
                    sessionId: turn.sessionId,
                    sequence: 2,
                    correlationId: randomUUID(),
                    occurredAt: now,
                    inputTokens: 20,
                    outputTokens: 10,
                  }),
                  decodeProviderRuntimeEvent({
                    kind: "completed",
                    instanceId,
                    sessionId: turn.sessionId,
                    sequence: 3,
                    correlationId: randomUUID(),
                    occurredAt: now,
                  }),
                ]),
              ),
              Effect.asVoid,
            ),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.die("No fixture approval is granted."),
          answerUserInput: () => Effect.die("No fixture answer is supplied."),
          answerTool: () => Effect.die("These fixture children do not invoke tools."),
        } satisfies import("@octant/provider-sdk/driver").ProviderConnection;
      });
    },
  };
  return { driver, acquired, started, resumed, requests };
}

function fixture(
  parentHarness: Harness,
  childHarness: Harness,
  spendCeiling?: AgentRunSessionRuntimeOptions["spendCeiling"],
  toolsUnsupportedOn?: StandIn,
  /**
   * The Scout role's models in order, which route a research helper started
   * with no named model; none sets up no role at all. `leftOut` names
   * stand-ins that are no helper's target, and why. The parent is a thread a
   * person started, so the roles route its helper only under `helpers`, unless
   * `coordinatorSide` makes it a coordinator or a coordinator's worker.
   */
  routing?: {
    readonly roles: ReadonlyArray<StandIn>;
    readonly helpers?: "model-roles";
    readonly coordinatorSide?: true;
    readonly leftOut?: Partial<Record<StandIn, AgentsToolUnavailableTarget["reason"]>>;
  },
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-cross-harness-"));
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock: () => now,
  });
  const actor = decodeEventActor({ kind: "local-user", actorId: ids.window });
  const persistence = new AgentRunPersistenceService({
    store: new AgentRunEventStore({ journal, actor, uuid: randomUUID }),
    projection: new AgentRunProjection(),
    connection,
    uuid: randomUUID,
    clock: () => now,
  });
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const drivers = Object.fromEntries(
    standInNames.map((name) => [name, fixtureDriver(name, released)]),
  ) as Record<StandIn, ReturnType<typeof fixtureDriver>>;
  const direct = drivers["openai-compatible"];
  const provider = drivers.codex;
  const standInFor = (id: unknown) =>
    standInNames.find((name) => String(standIns[name].instanceId) === String(id));
  const sessionStore = new AgentRunSessionStore({
    connection,
    getById: (id) => persistence.getById(id),
  });
  const providerCapacity = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0.5,
    maxRetryJitterMs: 0,
    ambiguousReservationTtlMs: 60_000,
  });
  const runtime = createAgentRunSessionRuntime({
    resolveDriver: (id) => {
      const name = standInFor(id);
      return name === undefined ? undefined : drivers[name].driver;
    },
    sessionStore: sessionStore.sessions,
    supportsResume: (id) => standInFor(id) !== undefined,
    ...(toolsUnsupportedOn === undefined
      ? {}
      : {
          // Every child is offered one Octant tool; only the named stand-in's
          // transport reports it cannot carry it.
          appManagedTools: () => ({
            definitions: [
              {
                name: "fixture_lookup",
                inputSchema: { type: "object", properties: {} },
              },
            ],
            execute: async () => ({ result: "unused" }),
          }),
          appManagedToolTransport: ({ providerInstanceId }) =>
            String(providerInstanceId) === String(standIns[toolsUnsupportedOn].instanceId)
              ? "unsupported"
              : "supported",
        }),
    ...(spendCeiling === undefined ? {} : { spendCeiling }),
    capacityScheduler: providerCapacity,
    context: createRecordedAgentRunContextSnapshotPort({
      getById: (id) => persistence.getById(id),
      readAdmittedContext: () => undefined,
    }),
    scratchRoot: () => directory,
    uuid: randomUUID,
    timeoutMs: 5_000,
    serviceLimits: ({ providerInstanceId }) =>
      decodeProviderServiceLimits({
        providerInstanceId,
        scope: "provider-instance",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "available", limit: 2, remaining: 2 },
        retry: { status: "inactive" },
        quota: "unknown",
        source: "runtime-reported",
        confidence: "medium",
        updatedAt: now,
      }),
  });
  const supervisor = new AgentRunSessionSupervisor({
    port: runtime,
    onSessionSettled: (input) => orchestration.onSessionSettled(input),
  });
  const orchestration = new AgentRunOrchestrationService({
    persistence,
    processes: supervisor,
    // Room for one helper on every stand-in at once.
    capacity: createInMemoryCapacityPort(() => ({ perThread: 8, onHost: 8 })),
    worktree: { isVerifiedIsolation: () => false, isParentCheckout: () => true },
    approvals: { isCurrent: () => true },
  });
  const parent = candidates[parentHarness];
  const target = candidates[childHarness];
  const authorizeCreation: AgentRunControlAdmissionDependencies["authorizeCreation"] = ({
    windowId,
    parentThreadId,
  }) =>
    windowId === String(ids.window) && String(parentThreadId) === String(ids.thread)
      ? {
          parentMode: "chat",
          parentAuthority: { ...liveAuthority, network: true },
          liveAuthority,
          workspaceParent: { threadId: String(ids.thread), mode: "chat" },
          parentRoute: { providerInstanceId: parent.providerInstanceId, modelId: parent.modelId },
        }
      : undefined;
  const admission: AgentRunControlAdmissionDependencies = {
    persistence,
    orchestration,
    uuid: randomUUID,
    authorizeCreation,
    settings: { current: () => ({ creationPosture: "automatic" }) },
    providerReadiness: {
      isReady: ({ providerInstanceId }) => standInFor(providerInstanceId) !== undefined,
    },
    nativeEvidence: () => ({
      claimedNativeSupport: "unsupported",
      workspace: false,
      authority: false,
      observability: false,
      cancellation: false,
      steering: false,
      recovery: false,
    }),
  };
  const scoutModels = (routing?.roles ?? []).map((name) =>
    decodeNativeHarnessSlotCandidate({
      hostId: "local",
      providerInstanceId: standIns[name].instanceId,
      modelId: standIns[name].modelId,
    }),
  );
  const settings = decodeNativeHarnessRoutingSettings({
    configuration: {
      slots:
        routing === undefined
          ? [{ id: "default", candidates: [parent] }]
          : scoutModels.length === 0
            ? []
            : [{ id: NATIVE_HARNESS_BUILT_IN_SLOTS.task, candidates: scoutModels }],
      jobSlots: [],
    },
    ...(routing?.helpers === undefined ? {} : { helpersOfStartedThreads: routing.helpers }),
    version: 1,
    updatedAt: now,
  });
  const router = new NativeHarnessRouter({
    store: { host: () => settings, projectOverride: () => undefined },
    isReady: () => true,
    // As the host wires it: Octant Harness itself runs only a model endpoint.
    canRunInHarness: (candidate) => {
      const name = standInFor(candidate.providerInstanceId);
      return name !== undefined && isNativeHarnessDriverKind(standIns[name].driverKind);
    },
  });
  const sessions = new NativeHarnessSessionStore({
    journal,
    actor,
    uuid: randomUUID,
    clock: () => now,
  });
  const common = {
    admission,
    orchestration,
    persistence,
    mode: "chat" as const,
    parentThreadId: String(ids.thread),
    windowId: String(ids.window),
    uuid: randomUUID,
    listTargets: () =>
      standInNames
        .filter((name) => routing?.leftOut?.[name] === undefined)
        .map((name) => ({
          providerInstanceId: String(standIns[name].instanceId),
          modelIds: [standIns[name].modelId],
          displayName: `Fixture ${name}`,
          driverKind: standIns[name].driverKind,
        })),
    listUnavailableTargets: () =>
      standInNames.flatMap((name) => {
        const reason = routing?.leftOut?.[name];
        return reason === undefined
          ? []
          : [
              {
                providerInstanceId: String(standIns[name].instanceId),
                displayName: `Fixture ${name}`,
                driverKind: standIns[name].driverKind,
                reason,
              },
            ];
      }),
  };
  // Both parent harnesses delegate through the same `octant_agents` tool, and
  // a routed helper's decision is journaled on the thread's harness session.
  const tools = createAgentsManagedTools({
    ...common,
    isTainted: () => false,
    authorizeCancel: () => true,
    recordResultIngestion: () => true,
    routing: {
      router,
      modelRolesApply: () =>
        modelRolesRouteHelpers({
          coordinatorSide: routing?.coordinatorSide === true,
          helpersOfStartedThreads: settings.helpersOfStartedThreads,
        }),
      modelRoles: () => modelRolesForHelpers(settings.configuration),
      recordDecision: (_parent: unknown, decision: NativeHarnessRouteDecision) => {
        sessions.ensure({
          threadId: String(ids.thread),
          mode: "chat",
          projectId: undefined,
          leadSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default,
          lead: parent,
        });
        sessions.recordRouteDecision(String(ids.thread), decision);
      },
    },
  });

  // The parent admission port is a fixture sink. Actual mode turn admission,
  // journaled parent marks, crash recovery and dedup are covered by the mode
  // suites; this test follows real child execution through delivery settlement.
  const deliveries: Array<{
    readonly parent: string;
    readonly mark: AgentRunResultDeliveryMark;
    readonly prompt: string;
  }> = [];
  const deliveryPort: AgentResultDeliveryModePort = {
    inspect: async (run) =>
      String(run.parentThreadId) === String(ids.thread)
        ? { kind: "ready" }
        : { kind: "invalid", detail: "Foreign fixture parent" },
    dispatch: async (runs) => {
      const first = runs[0];
      if (first === undefined) throw new Error("Empty fixture delivery");
      const mark: AgentRunResultDeliveryMark = {
        kind: "agent-result",
        runId: first.id,
        runIds: runs.map((run) => run.id),
        runGenerations: runs.map((run) => ({ runId: run.id, generation: run.generation ?? 1 })),
      };
      const validated = validateAgentResultDelivery({
        delivery: mark,
        threadId: String(ids.thread),
        mode: "chat",
        getById: (id) => persistence.getById(id),
      });
      if (validated.kind !== "valid") throw new Error(validated.detail);
      deliveries.push({
        parent: String(ids.thread),
        mark,
        prompt: agentResultDeliveryBatchPrompt(runs, (id) => persistence.resultText(id)),
      });
      return {
        kind: "dispatched",
        runIds: mark.runIds ?? [mark.runId],
        runGenerations: mark.runGenerations,
      };
    },
  };
  const delivery = new AgentResultDeliveryService({
    journal,
    agentRuns: persistence,
    ports: { chat: deliveryPort, work: deliveryPort, code: deliveryPort },
    clock: () => new Date(now),
  });
  const windows = new WindowAuthorityStore();
  const tokens = {
    own: randomBytes(32).toString("base64url"),
    foreign: randomBytes(32).toString("base64url"),
  };
  windows.register({ windowId: ids.window, capability: tokens.own, now: Date.parse(now) });
  windows.register({
    windowId: ids.foreignWindow,
    capability: tokens.foreign,
    now: Date.parse(now),
  });
  const route = createAgentRunRouteHandler({
    listTargets: common.listTargets,
    windowAuthorityStore: windows,
    persistence,
    orchestration,
    liveConversations: new AgentRunLiveConversationStore(),
    authorizeCreation,
    authorizeCancellation: ({ run, windowId }) =>
      String(run.parentThreadId) === String(ids.thread) && windowId === String(ids.window),
    authorizeParentThread: ({ parentThreadId, windowId }) =>
      String(parentThreadId) === String(ids.thread) && windowId === String(ids.window),
    hostPersonReachesRun: (run) => String(run.parentThreadId) === String(ids.thread),
    resolveCenterContext: () => ({ parentThreadTitle: "Fixture parent" }),
    now: () => Date.parse(now),
  });
  return {
    persistence,
    runtime,
    orchestration,
    providerCapacity,
    sessionStore,
    journalRows: () =>
      connection.prepare("SELECT * FROM event_journal ORDER BY global_sequence").all(),
    resume: (runId: string, expectedVersion: number, message: string) =>
      route(
        new Request("http://127.0.0.1/api/agent-runs/resume", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": tokens.own },
          body: JSON.stringify({ runId, expectedVersion, message }),
        }),
      ),
    direct,
    provider,
    drivers,
    deliveries,
    delivery,
    target,
    release,
    delegate: (task: string) =>
      tools.execute({
        name: "octant_agents",
        inputJson: JSON.stringify({
          operation: "delegate",
          role: "research",
          task,
          providerInstanceId: target.providerInstanceId,
          modelId: target.modelId,
        }),
      }),
    /** Starts a helper with no named model, as an agent that leaves the choice to Octant does. */
    delegateRouted: (task: string) =>
      tools.execute({
        name: "octant_agents",
        inputJson: JSON.stringify({ operation: "delegate", role: "research", task }),
      }),
    journaledRoutes: () => sessions.read(String(ids.thread))?.routes ?? [],
    delegateTo: (task: string, to: Harness | StandIn) => {
      const standIn = standIns[to in standIns ? (to as StandIn) : harnessStandIn[to as Harness]];
      return tools.execute({
        name: "octant_agents",
        inputJson: JSON.stringify({
          operation: "delegate",
          role: "research",
          task,
          providerInstanceId: standIn.instanceId,
          modelId: standIn.modelId,
        }),
      });
    },
    waitAll: (runIds: ReadonlyArray<string>) =>
      tools.execute({
        name: "octant_agents",
        inputJson: JSON.stringify({ operation: "wait", runIds, waitFor: "all", timeoutMs: 5_000 }),
      }),
    followUp: (runId: string, expectedVersion: number, message: string) =>
      tools.execute({
        name: "octant_agents",
        inputJson: JSON.stringify({ operation: "follow-up", runId, expectedVersion, message }),
      }),
    acknowledge: (runId: string, expectedVersion: number, foreign = false) =>
      route(
        new Request("http://127.0.0.1/api/agent-runs/acknowledge", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": foreign ? tokens.foreign : tokens.own,
          },
          body: JSON.stringify({ runId, expectedVersion, parentThreadId: ids.thread }),
        }),
      ),
    close: async () => {
      delivery.stop();
      release();
      for (const id of supervisor.activeRunIds()) await supervisor.stop(id);
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

describe("cross-harness delegation with fixture provider transports", () => {
  it("fans one thread's helpers out to two providers and waits on both together", async () => {
    const subject = fixture("provider harness", "provider harness");
    try {
      const runIds: string[] = [];
      for (const [task, harness] of [
        ["Check with the direct endpoint", "Octant Harness"],
        ["Check with the provider runtime", "provider harness"],
      ] as const) {
        const outcome = await subject.delegateTo(task, harness);
        expect(outcome.result).toMatchObject({
          status: "accepted",
          target: { providerInstanceId: candidates[harness].providerInstanceId },
        });
        runIds.push((outcome.result as { runId: string }).runId);
      }
      await expect.poll(() => subject.direct.started.length).toBe(1);
      await expect.poll(() => subject.provider.started.length).toBe(1);
      subject.release();
      const waited = await subject.waitAll(runIds);
      expect(waited.result).toMatchObject({ status: "settled", waitFor: "all", pending: [] });
      const settled = (waited.result as { settled: ReadonlyArray<{ text?: string }> }).settled;
      expect(settled.map((entry) => entry.text?.split(":")[0])).toEqual([
        "Fixture direct reply",
        "Fixture provider reply (codex)",
      ]);
      expect(
        subject.persistence
          .parentSummary(ids.thread)
          .map((entry) => String(entry.route.executionProviderInstanceId)),
      ).toEqual(expect.arrayContaining([String(ids.octant), String(ids.provider)]));
    } finally {
      await subject.close();
    }
  });

  it.each([
    ["Octant Harness", "Octant Harness"],
    ["Octant Harness", "provider harness"],
    ["provider harness", "Octant Harness"],
    ["provider harness", "provider harness"],
  ] as const)(
    "%s delegates independent children to %s and follows up in their saved sessions",
    async (parent, child) => {
      const subject = fixture(parent, child);
      try {
        for (const task of ["Check the first source", "Check the second source"]) {
          const result = await subject.delegate(task);
          expect(result).toMatchObject({
            result: {
              status: "accepted",
              target: {
                providerInstanceId: subject.target.providerInstanceId,
                modelId: subject.target.modelId,
              },
            },
          });
        }
        const runs = [...subject.persistence.snapshot().values()];
        expect(runs).toHaveLength(2);
        expect(new Set(runs.map((run) => String(run.id))).size).toBe(2);
        expect(new Set(runs.map((run) => String(run.requestId))).size).toBe(2);
        for (const run of runs) {
          expect(run.parentThreadId).toBe(ids.thread);
          expect(run.executionKind).toBe("octant-managed");
          expect(run.workspaceReceipt).toMatchObject({ kind: "chat-virtual", mode: "chat" });
          expect(run.authority).toMatchObject({
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            executionPolicy: "plan",
            permissionPersistence: "current-session",
          });
          expect(run.routingReceipt).toMatchObject({
            selectedProviderInstanceId: subject.target.providerInstanceId,
            selectedModelId: subject.target.modelId,
          });
        }
        const selected = child === "Octant Harness" ? subject.direct : subject.provider;
        const unused = child === "Octant Harness" ? subject.provider : subject.direct;
        await expect.poll(() => selected.started.length).toBe(2);
        expect(unused.acquired).toHaveLength(0);
        expect(selected.acquired.map((input) => input.instanceId)).toEqual([
          subject.target.providerInstanceId,
          subject.target.providerInstanceId,
        ]);
        expect(selected.started.map((start) => start.modelId)).toEqual([
          subject.target.modelId,
          subject.target.modelId,
        ]);
        expect(selected.started.every((start) => start.executionPolicy === "plan")).toBe(true);
        expect(new Set(selected.started.map((start) => String(start.sessionId))).size).toBe(2);
        subject.release();
        await expect
          .poll(() =>
            [...subject.persistence.snapshot().values()].map((run) => ({
              status: run.lifecycleStatus,
              reason: run.recoveryReason,
            })),
          )
          .toEqual([
            { status: "completed", reason: undefined },
            { status: "completed", reason: undefined },
          ]);
        subject.delivery.start();
        await expect
          .poll(() =>
            [...subject.persistence.snapshot().values()].map((run) => run.resultDelivery?.outcome),
          )
          .toEqual(["delivered", "delivered"]);
        expect(subject.deliveries).toHaveLength(1);
        expect(subject.deliveries[0]?.parent).toBe(String(ids.thread));
        expect(new Set(subject.deliveries[0]?.mark.runIds)).toEqual(
          new Set(runs.map((run) => run.id)),
        );
        expect(subject.deliveries[0]?.prompt).toContain("Check the first source");
        expect(subject.deliveries[0]?.prompt).toContain("Check the second source");
        expect(subject.persistence.parentSummary(ids.foreignThread)).toEqual([]);
        for (const original of runs) {
          const run = subject.persistence.getById(original.id);
          if (run === undefined) throw new Error("Child missing after delivery");
          expect(subject.persistence.resultText(run.id)).toContain(
            child === "Octant Harness" ? "Fixture direct reply" : "Fixture provider reply",
          );
          expect(run.resultAcknowledgement).toMatchObject({ required: true, acknowledged: false });
          expect((await subject.acknowledge(run.id, run.version, true))?.status).toBe(403);
          expect(subject.persistence.getById(run.id)?.resultAcknowledgement.acknowledged).toBe(
            false,
          );
          expect((await subject.acknowledge(run.id, run.version))?.status).toBe(200);
        }
        subject.persistence.rebuildFromJournal();
        expect(
          subject.persistence
            .parentSummary(ids.thread)
            .map((run) => run.resultAcknowledgement.acknowledged),
        ).toEqual([true, true]);
        subject.delivery.start();
        await Promise.resolve();
        expect(subject.deliveries).toHaveLength(1);

        const original = runs[0];
        if (original === undefined) throw new Error("Expected first child");
        const completed = subject.persistence.getById(original.id);
        if (completed === undefined) throw new Error("Completed child missing after replay");
        const saved = subject.sessionStore.sessions.read(completed);
        if (saved?.resumeCursor === undefined) throw new Error("Completed child has no cursor");
        const firstReply = subject.persistence.resultText(completed.id);
        const message = "Compare the first result with this follow-up evidence";
        const followedUp = await subject.followUp(completed.id, completed.version, message);
        expect(followedUp, subject.persistence.getById(completed.id)?.recoveryReason).toMatchObject(
          {
            result: {
              status: "accepted",
              runId: completed.id,
              generation: 2,
              lifecycleStatus: "starting",
            },
          },
        );
        await expect
          .poll(() => subject.persistence.getById(completed.id))
          .toMatchObject({
            id: completed.id,
            requestId: completed.requestId,
            parentThreadId: completed.parentThreadId,
            lifecycleStatus: "completed",
            generation: 2,
            authority: completed.authority,
            routingReceipt: completed.routingReceipt,
            resultAcknowledgement: { required: true, acknowledged: false },
          });
        const continued = subject.persistence.getById(completed.id);
        if (continued === undefined) throw new Error("Continued child missing");
        expect(continued.resultDelivery).toBeUndefined();
        expect(subject.persistence.snapshot().size).toBe(2);
        expect(subject.sessionStore.sessions.read(continued)).toEqual(saved);
        expect(subject.persistence.resultText(continued.id)).toContain(message);
        expect(subject.persistence.resultText(continued.id)).not.toBe(firstReply);
        expect(selected.started).toHaveLength(2);
        expect(selected.resumed).toEqual([
          expect.objectContaining({
            sessionId: saved.sessionId,
            resumeCursor: saved.resumeCursor,
            modelId: subject.target.modelId,
            executionPolicy: "plan",
          }),
        ]);
        expect(selected.acquired).toHaveLength(3);
        expect(selected.acquired.at(-1)?.instanceId).toBe(subject.target.providerInstanceId);
        expect(unused.acquired).toHaveLength(0);
        if (child === "Octant Harness") {
          expect(selected.requests.at(-1)?.modelId).toBe(subject.target.modelId);
          expect(selected.requests.at(-1)?.history).toEqual([
            { role: "user", text: expect.stringContaining(original.task) },
            { role: "assistant", text: firstReply },
            { role: "user", text: message },
          ]);
        }
        subject.delivery.start();
        await expect
          .poll(() => subject.persistence.getById(continued.id))
          .toMatchObject({ generation: 2, resultDelivery: { outcome: "delivered" } });
        expect(subject.deliveries).toHaveLength(2);
        expect(subject.deliveries[1]).toMatchObject({
          parent: String(ids.thread),
          mark: {
            runId: continued.id,
            runIds: [continued.id],
            runGenerations: [{ runId: continued.id, generation: 2 }],
          },
          prompt: expect.stringContaining(message),
        });
        const delivered = subject.persistence.getById(continued.id);
        if (delivered === undefined) throw new Error("Follow-up delivery missing");
        expect((await subject.acknowledge(delivered.id, delivered.version, true))?.status).toBe(
          403,
        );
        expect(subject.persistence.getById(delivered.id)?.resultAcknowledgement.acknowledged).toBe(
          false,
        );
        expect((await subject.acknowledge(delivered.id, delivered.version))?.status).toBe(200);
        subject.persistence.rebuildFromJournal();
        expect(subject.persistence.getById(delivered.id)?.resultAcknowledgement.acknowledged).toBe(
          true,
        );
        expect(subject.persistence.parentSummary(ids.foreignThread)).toEqual([]);
        subject.delivery.start();
        await Promise.resolve();
        expect(subject.deliveries).toHaveLength(2);
      } finally {
        await subject.close();
      }
    },
  );

  async function delegateToEveryStandIn(subject: ReturnType<typeof fixture>) {
    const runIds = new Map<StandIn, AgentRunId>();
    for (const name of standInNames) {
      const outcome = await subject.delegateTo(`Check with the ${name} runtime`, name);
      expect(outcome.result).toMatchObject({
        status: "accepted",
        target: {
          providerInstanceId: standIns[name].instanceId,
          modelId: standIns[name].modelId,
        },
      });
      runIds.set(name, (outcome.result as { runId: AgentRunId }).runId);
    }
    return runIds;
  }

  function expectedReply(name: StandIn) {
    return name === "openai-compatible"
      ? "Fixture direct reply"
      : `Fixture provider reply (${name})`;
  }

  it("runs one helper on each provider runtime kind from the same thread and waits on every reply", async () => {
    const subject = fixture("provider harness", "provider harness");
    try {
      const runIds = await delegateToEveryStandIn(subject);
      for (const name of standInNames)
        await expect.poll(() => subject.drivers[name].started.length).toBe(1);
      for (const name of standInNames) {
        const driver = subject.drivers[name];
        expect(driver.acquired.map((input) => String(input.instanceId))).toEqual([
          String(standIns[name].instanceId),
        ]);
        expect(driver.started.map((start) => start.modelId)).toEqual([standIns[name].modelId]);
      }
      const sessionIds = standInNames.map((name) =>
        String(subject.drivers[name].started[0]?.sessionId),
      );
      expect(new Set(sessionIds).size).toBe(standInNames.length);

      subject.release();
      const waited = await subject.waitAll([...runIds.values()]);
      expect(waited.result).toMatchObject({ status: "settled", waitFor: "all", pending: [] });
      const settled = (waited.result as { settled: ReadonlyArray<{ text?: string }> }).settled;
      expect(settled).toHaveLength(standInNames.length);
      standInNames.forEach((name, index) => {
        expect(settled[index]?.text).toContain(expectedReply(name));
        expect(settled[index]?.text).toContain(`Check with the ${name} runtime`);
      });
      const summary = subject.persistence.parentSummary(ids.thread);
      for (const name of standInNames) {
        const entry = summary.find((run) => String(run.runId) === runIds.get(name));
        expect(String(entry?.route.executionProviderInstanceId)).toBe(
          String(standIns[name].instanceId),
        );
      }
    } finally {
      await subject.close();
    }
  });

  it("follows each helper up in its saved session on the provider it ran on", async () => {
    const subject = fixture("provider harness", "provider harness");
    try {
      const runIds = await delegateToEveryStandIn(subject);
      subject.release();
      await subject.waitAll([...runIds.values()]);
      const followed: StandIn[] = [];
      for (const name of standInNames) {
        const runId = runIds.get(name);
        const completed = runId === undefined ? undefined : subject.persistence.getById(runId);
        if (completed === undefined) throw new Error(`Missing ${name} helper`);
        const saved = subject.sessionStore.sessions.read(completed);
        expect(saved?.resumeCursor?.driverKind).toBe(standIns[name].driverKind);
        const message = `Follow up on the ${name} result`;
        const outcome = await subject.followUp(completed.id, completed.version, message);
        expect(outcome.result).toMatchObject({ status: "accepted", generation: 2 });
        await expect
          .poll(() => subject.persistence.getById(completed.id))
          .toMatchObject({ lifecycleStatus: "completed", generation: 2 });
        expect(subject.persistence.resultText(completed.id)).toContain(message);
        followed.push(name);
        expect(subject.drivers[name].resumed).toEqual([
          expect.objectContaining({
            sessionId: saved?.sessionId,
            resumeCursor: saved?.resumeCursor,
            modelId: standIns[name].modelId,
          }),
        ]);
        for (const other of standInNames) {
          expect(subject.drivers[other].started).toHaveLength(1);
          expect(subject.drivers[other].resumed).toHaveLength(followed.includes(other) ? 1 : 0);
        }
      }
    } finally {
      await subject.close();
    }
  });

  it("refuses a helper whose transport cannot carry Octant's tools while the others run", async () => {
    const subject = fixture("provider harness", "provider harness", undefined, "acp");
    try {
      const runIds = await delegateToEveryStandIn(subject);
      const refusedId = runIds.get("acp");
      if (refusedId === undefined) throw new Error("Missing ACP helper");
      await expect
        .poll(() => subject.persistence.getById(refusedId))
        .toMatchObject({ lifecycleStatus: "interrupted", recoveryReason: "tools-unsupported" });
      expect(subject.drivers.acp.started).toHaveLength(0);
      const running = standInNames.filter((name) => name !== "acp");
      for (const name of running)
        await expect.poll(() => subject.drivers[name].started.length).toBe(1);
      subject.release();
      const waited = await subject.waitAll(running.map((name) => runIds.get(name) ?? ""));
      expect(waited.result).toMatchObject({ status: "settled", pending: [] });
      const settled = (waited.result as { settled: ReadonlyArray<{ text?: string }> }).settled;
      running.forEach((name, index) => {
        expect(settled[index]?.text).toContain(expectedReply(name));
      });
      expect(subject.drivers.acp.started).toHaveLength(0);
    } finally {
      await subject.close();
    }
  });

  async function expectRoutedHelperRanOnProviderRuntime(
    subject: ReturnType<typeof fixture>,
    outcome: Awaited<ReturnType<ReturnType<typeof fixture>["delegateRouted"]>>,
  ) {
    expect(outcome.result).toMatchObject({
      status: "accepted",
      target: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
    });
    const runId = (outcome.result as { runId: AgentRunId }).runId;
    await expect.poll(() => subject.provider.started.length).toBe(1);
    expect(subject.provider.started[0]?.modelId).toBe(standIns.codex.modelId);
    for (const name of standInNames)
      if (name !== "codex") expect(subject.drivers[name].acquired).toHaveLength(0);
    subject.release();
    await expect.poll(() => subject.persistence.getById(runId)?.lifecycleStatus).toBe("completed");
    expect(subject.persistence.resultText(runId)).toContain("Fixture provider reply (codex)");
  }

  it("runs a helper started with no named model on its role's model on a provider that is not an Octant Harness endpoint, where model roles route the thread's helpers", async () => {
    const subject = fixture("Octant Harness", "Octant Harness", undefined, undefined, {
      roles: ["codex", "openai-compatible"],
      helpers: "model-roles",
    });
    try {
      const outcome = await subject.delegateRouted("Check the routed source");
      await expectRoutedHelperRanOnProviderRuntime(subject, outcome);
      expect(subject.journaledRoutes()).toMatchObject([
        {
          kind: "primary",
          job: "researcher",
          slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
          candidate: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
          rejected: [],
        },
      ]);
    } finally {
      await subject.close();
    }
  });

  it("runs a coordinator's or its worker's helper on the role's model while helpers of started threads keep the thread's model", async () => {
    const subject = fixture("Octant Harness", "Octant Harness", undefined, undefined, {
      roles: ["codex", "openai-compatible"],
      coordinatorSide: true,
    });
    try {
      const outcome = await subject.delegateRouted("Check the routed source");
      await expectRoutedHelperRanOnProviderRuntime(subject, outcome);
      expect(subject.journaledRoutes()).toMatchObject([
        {
          kind: "primary",
          job: "researcher",
          slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
          candidate: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
        },
      ]);
    } finally {
      await subject.close();
    }
  });

  it("steps past a role's model that is no helper's target, journals why, and runs the helper on the next one", async () => {
    const subject = fixture("Octant Harness", "Octant Harness", undefined, undefined, {
      roles: ["acp", "claude", "codex"],
      leftOut: { acp: "tools-unsupported", claude: "project-policy" },
      helpers: "model-roles",
    });
    try {
      const outcome = await subject.delegateRouted("Check the routed source");
      await expectRoutedHelperRanOnProviderRuntime(subject, outcome);
      expect(subject.journaledRoutes()).toMatchObject([
        {
          kind: "failure-fallback",
          slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
          candidate: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
          rejected: [
            { candidate: { providerInstanceId: ids.acp }, reasons: ["capability-incompatible"] },
            { candidate: { providerInstanceId: ids.claude }, reasons: ["project-incompatible"] },
          ],
        },
      ]);
    } finally {
      await subject.close();
    }
  });

  it("gives a helper of a thread a person started the thread's own model while a role is set up on another model", async () => {
    const subject = fixture("provider harness", "provider harness", undefined, undefined, {
      roles: ["openai-compatible", "claude"],
    });
    try {
      const outcome = await subject.delegateRouted("Check with the thread's own model");
      await expectRoutedHelperRanOnProviderRuntime(subject, outcome);
      expect(subject.journaledRoutes()).toMatchObject([
        {
          kind: "inherited-parent",
          job: "researcher",
          requestedSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
          candidate: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
          rejected: [],
        },
      ]);
    } finally {
      await subject.close();
    }
  });

  it("gives a helper its thread's own model when the thread runs on a provider that is not an Octant Harness endpoint and no role is set up", async () => {
    const subject = fixture("provider harness", "provider harness", undefined, undefined, {
      roles: [],
    });
    try {
      const outcome = await subject.delegateRouted("Check with the thread's own model");
      await expectRoutedHelperRanOnProviderRuntime(subject, outcome);
      expect(subject.journaledRoutes()).toMatchObject([
        {
          kind: "inherited-parent",
          requestedSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
          candidate: { providerInstanceId: ids.provider, modelId: standIns.codex.modelId },
          rejected: [],
        },
      ]);
    } finally {
      await subject.close();
    }
  });
});

it("keeps a completed child's reply and generation when spend admission refuses its follow-up", async () => {
  const admit = vi
    .fn()
    .mockReturnValue({ status: "admitted", reservedTokens: 100, reservations: [] });
  const settle = vi.fn();
  const subject = fixture("provider harness", "provider harness", {
    admit,
    settle,
    abandon: vi.fn(),
  });
  try {
    await subject.delegate("Remember the original result");
    subject.release();
    await vi.waitFor(() =>
      expect([...subject.persistence.snapshot().values()][0]?.lifecycleStatus).toBe("completed"),
    );
    const completed = [...subject.persistence.snapshot().values()][0];
    if (completed === undefined) throw new Error("Expected completed child");
    const consumed = subject.persistence.applyCommand({
      kind: "settle-agent-run-result-delivery",
      runId: completed.id,
      expectedVersion: completed.version,
      generation: completed.generation ?? 1,
      outcome: "consumed",
    });
    if (consumed.kind !== "run-updated") throw new Error("Expected consumed result");
    expect(await subject.runtime.checkResume?.(consumed.run)).toEqual({ status: "ready" });
    const saved = subject.sessionStore.sessions.read(consumed.run);
    expect(saved?.resumeCursor?.value).toBe("fixture-codex-session");
    const rows = subject.journalRows();
    const refusal = "This follow-up exceeds the current spend ceiling.";
    admit.mockReturnValue({ status: "refused", refusal: { message: refusal } });
    const message = "Continue with the second source";
    const response = await subject.resume(consumed.run.id, consumed.run.version, message);
    expect(await response?.json()).toMatchObject({ kind: "run-command-failed", message: refusal });
    expect(response?.status).toBe(409);
    expect(subject.persistence.getById(consumed.run.id)).toEqual(consumed.run);
    expect(subject.journalRows()).toEqual(rows);
    expect(subject.sessionStore.sessions.read(consumed.run)).toEqual(saved);
    expect(subject.provider.acquired).toHaveLength(1);
    expect(subject.persistence.resultText(consumed.run.id)).toContain(
      "Remember the original result",
    );
  } finally {
    await subject.close();
  }
});

it.each(["stale-version", "journal-failure"] as const)(
  "releases prepared continuation spend and capacity after %s without abandoning the reply",
  async (failure) => {
    const admit = vi
      .fn()
      .mockReturnValue({ status: "admitted", reservedTokens: 100, reservations: [] });
    const settle = vi.fn();
    const abandon = vi.fn();
    const subject = fixture("provider harness", "provider harness", {
      admit,
      settle,
      abandon,
    });
    try {
      await subject.delegate("Retain this first reply");
      subject.release();
      await vi.waitFor(() =>
        expect([...subject.persistence.snapshot().values()][0]?.lifecycleStatus).toBe("completed"),
      );
      const completed = [...subject.persistence.snapshot().values()][0];
      if (completed === undefined) throw new Error("Expected completed child");
      const consumed = subject.persistence.applyCommand({
        kind: "settle-agent-run-result-delivery",
        runId: completed.id,
        expectedVersion: completed.version,
        generation: completed.generation ?? 1,
        outcome: "consumed",
      });
      if (consumed.kind !== "run-updated") throw new Error("Expected consumed result");
      const rows = subject.journalRows();
      const capacity = subject.providerCapacity.snapshot(ids.provider);
      const beforeSettled = settle.mock.calls.length;
      const beforeAbandoned = abandon.mock.calls.length;
      const message = "Follow-up preserved for retry";
      vi.spyOn(subject.persistence, "applyCommand").mockImplementationOnce(() => {
        if (failure === "journal-failure") throw new Error("Journal unavailable");
        return {
          kind: "run-command-failed",
          reason: "stale-version",
          message: "Version changed before commit",
        };
      });
      const pending = subject.orchestration.resume(
        completed.id,
        consumed.run.version,
        liveAuthority,
        { message },
      );
      if (failure === "journal-failure")
        await expect(pending).rejects.toThrow("Journal unavailable");
      else
        expect(await pending).toMatchObject({
          kind: "run-command-failed",
          reason: "stale-version",
        });
      expect(subject.persistence.getById(completed.id)).toEqual(consumed.run);
      expect(subject.journalRows()).toEqual(rows);
      // The follow-up holds no slot, queues nothing and adds to no allowance.
      // Its request forgets the first reply's ended record, which no bucket
      // this provider reports counts, so nothing is left counted.
      expect(capacity).toEqual({
        allocated: { requests: 1, tokens: 30, concurrency: 0 },
        queue: [],
      });
      expect(subject.providerCapacity.snapshot(ids.provider)).toEqual({
        allocated: { requests: 0, tokens: 0, concurrency: 0 },
        queue: [],
      });
      // The follow-up never started, so its spend reservation is dropped and no
      // turn is recorded for it.
      expect(abandon).toHaveBeenCalledTimes(beforeAbandoned + 1);
      expect(settle).toHaveBeenCalledTimes(beforeSettled);
      expect(subject.provider.acquired).toHaveLength(1);
      const response = await subject.resume(completed.id, consumed.run.version, message);
      expect(response?.status).toBe(200);
      await vi.waitFor(() =>
        expect(subject.persistence.getById(completed.id)).toMatchObject({
          lifecycleStatus: "completed",
          generation: 2,
        }),
      );
      expect(subject.persistence.resultText(completed.id)).toContain(message);
      expect(subject.provider.acquired).toHaveLength(2);
    } finally {
      await subject.close();
    }
  },
);
