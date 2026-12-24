import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeNativeHarnessSlotCandidate,
  decodeNativeHarnessRouteDecision,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessSlotCandidate,
  decodeAggregateVersion,
  decodeUtcTimestamp,
  decodeProviderContextBlock,
  decodeProjectId,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunCommand,
  type AgentRunCommandResult,
  type NativeHarnessRouteDecision,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { boundedToolResultJson } from "../providers/toolResultJson";
import { evaluateAgentRunCommand } from "@octant/domain";
import { createAgentsManagedTools } from "./agentRunManagedTools";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import type { AgentRunParentSummaryEntry } from "./agentRunProjection";
import type { AgentRunOrchestrationService } from "./agentRunOrchestrationService";
import { NativeHarnessRouter } from "../harness/nativeHarnessRouter";

const scope = {
  parentThreadId: "00000000-0000-4000-8000-000000000020",
  windowId: "window-1",
};

const routeLead = decodeNativeHarnessSlotCandidate({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "direct-model",
});
const routeChild = decodeNativeHarnessSlotCandidate({
  ...routeLead,
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  modelId: "provider-model",
});
const dependencyId = "00000000-0000-4000-8000-000000000061";
const ANTIGRAVITY_HELPER_REFUSAL =
  "Google doesn't support Google Antigravity as a helper agent, or starting helpers from it, on a personal Google sign-in. Switch this provider to a Gemini API key or Agent Platform in Settings, or use another provider for helper work.";
const allowedAuthority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: true,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

function delegationPair(
  options: {
    emptySlot?: boolean;
    configuredChildOnly?: boolean;
    unavailableChild?: boolean;
    unavailableParent?: boolean;
    excludedParent?: boolean;
    circuitOpen?: boolean;
    excludedChild?: boolean;
    foreignDependency?: boolean;
    tainted?: boolean;
    askMarkedDelegation?: () => Promise<boolean>;
    paused?: boolean;
    posture?: "off" | "ask" | "automatic";
    unauthorized?: boolean;
    parentAuthority?: AgentRunAuthority;
    liveAuthority?: AgentRunAuthority;
    run?: Partial<AgentRun>;
    noResume?: boolean;
    resumeResult?: AgentRunCommandResult;
    settlementFailure?: "failed" | "new-generation";
    resultText?: string;
    /** The parent thread's provider refuses helper runs, as its profile declares. */
    parentHelperRunRefusal?: string;
    /** The child's provider is an Antigravity instance, which refuses helper runs. */
    antigravityChild?: boolean;
    /** The runtime that carries no Octant tools at the helper's level. */
    toolsUnsupported?: "parent" | "child";
    /** The child's provider is a target, but not for the model the role lists. */
    childModelWithheld?: boolean;
    /**
     * Model roles route this thread's helper that names no model, as the host
     * answers for a coordinator, for a worker, and under Use model roles. Off
     * is a thread a person started, whose helper takes the thread's own model.
     */
    modelRolesApply?: boolean;
    /** The option values the thread's own model runs with, which that model declares. */
    parentModelOptions?: Readonly<Record<string, string>>;
  } = {},
) {
  const commands: AgentRunCommand[] = [];
  const unavailableJudgedAt: Array<ProviderExecutionPolicy | undefined> = [];
  let currentParent: NativeHarnessSlotCandidate = routeLead;
  const resumes: Parameters<AgentRunOrchestrationService["resume"]>[] = [];
  const accepted: unknown[] = [];
  const authorizations: unknown[] = [];
  const decisions: NativeHarnessRouteDecision[] = [];
  const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000bb");
  const admitted = {
    id: dependencyId,
    parentThreadId: scope.parentThreadId,
    lifecycleStatus: "waiting",
    version: 1,
    recoveryReason: "waiting-on-dependencies",
    executionKind: "octant-managed",
    role: "research",
    authority: allowedAuthority,
    routingReceipt: {
      mode: "chat",
      projectId,
      selectedProviderInstanceId: routeChild.providerInstanceId,
      selectedModelId: routeChild.modelId,
    },
    ...options.run,
  } as AgentRun;
  let stored = admitted;
  const settlements: AgentRunCommand[] = [];
  const admission: AgentRunControlAdmissionDependencies = {
    persistence: { getByRequestId: () => undefined },
    orchestration: {
      admit: (input) => {
        commands.push(input.command);
        return { kind: "run-accepted", run: admitted };
      },
    },
    settings: { current: () => ({ creationPosture: options.posture ?? "automatic" }) },
    providerReadiness: { isReady: () => true },
    uuid: () => "00000000-0000-4000-8000-000000000099",
    onExecutionAccepted: (input) => {
      accepted.push(input);
    },
    authorizeCreation: (input) => {
      authorizations.push(input);
      return options.unauthorized
        ? undefined
        : {
            parentMode: "chat",
            parentAuthority: options.parentAuthority ?? allowedAuthority,
            liveAuthority: options.liveAuthority ?? allowedAuthority,
            workspaceParent: { threadId: scope.parentThreadId, mode: "chat" },
            parentRoute: {
              providerInstanceId: currentParent.providerInstanceId,
              modelId: currentParent.modelId,
              ...(currentParent.reasoning === undefined
                ? {}
                : { reasoning: currentParent.reasoning }),
              ...(options.parentModelOptions === undefined
                ? {}
                : { modelOptionValues: options.parentModelOptions }),
              projectId,
            },
            ...(options.parentHelperRunRefusal === undefined
              ? {}
              : { helperRunRefusal: options.parentHelperRunRefusal }),
          };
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
    parentContext: {
      resolve: () => [
        decodeProviderContextBlock({ kind: "user-message", text: "bounded parent context" }),
      ],
    },
  };
  const persistence = {
    applyCommand: (command: AgentRunCommand): AgentRunCommandResult => {
      settlements.push(command);
      if (options.settlementFailure !== undefined) {
        if (options.settlementFailure === "new-generation")
          stored = {
            ...stored,
            generation: 3,
            resultDelivery: {
              outcome: "delivered",
              settledAt: decodeUtcTimestamp("2026-10-03T12:00:00.000Z"),
            },
          };
        return {
          kind: "run-command-failed",
          reason: "stale-version",
          message: "Result changed before settlement.",
        };
      }
      stored = evaluateAgentRunCommand(
        stored,
        command,
        decodeUtcTimestamp("2026-10-03T12:00:00.000Z"),
      );
      return { kind: "run-updated", run: stored };
    },
    getById: () =>
      ({
        ...stored,
        parentThreadId: options.foreignDependency ? "foreign" : stored.parentThreadId,
      }) as AgentRun,
    parentRunFacts: (): ReadonlyArray<AgentRunParentSummaryEntry> => [
      {
        runId: stored.id,
        requestId: stored.requestId,
        parentThreadId: stored.parentThreadId,
        executionKind: stored.executionKind,
        usageQuality: "provider-reported",
        resultAcknowledgement: { required: false, acknowledged: false },
        route: {
          requestedProviderInstanceId: routeChild.providerInstanceId,
          requestedModelId: routeChild.modelId,
          executionProviderInstanceId: routeChild.providerInstanceId,
          executionModelId: routeChild.modelId,
          poolDerived: false,
        },
        version: stored.version,
        createdAt: stored.createdAt,
        updatedAt: stored.updatedAt,
        role: stored.role,
        task: "Look",
        ...(stored.result === undefined ? {} : { resultText: "prior reply" }),
        lifecycleStatus: stored.lifecycleStatus,
        ...(stored.result === undefined ? {} : { result: stored.result }),
      },
    ],
    resultText: () => options.resultText ?? "prior reply",
  };
  const harnessRuns = (candidate: NativeHarnessSlotCandidate) =>
    candidate.providerInstanceId === routeLead.providerInstanceId;
  const router = new NativeHarnessRouter({
    store: {
      host: () =>
        ({
          configuration: {
            slots: options.emptySlot ? [] : [{ id: "default", candidates: [routeLead] }],
            jobSlots: options.emptySlot
              ? DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS.configuration.jobSlots
              : [{ job: "researcher", slotId: "default" }],
          },
          version: 1,
          updatedAt: "2026-10-03T10:00:00.000Z",
        }) as never,
      projectOverride: (id) =>
        String(id) === String(projectId)
          ? ({
              configuration: {
                slots: options.emptySlot
                  ? []
                  : [
                      {
                        id: "default",
                        candidates: options.configuredChildOnly
                          ? [routeChild]
                          : [routeChild, routeLead],
                      },
                    ],
                jobSlots: [],
              },
            } as never)
          : undefined,
    },
    // As in production, Octant Harness itself runs only its own endpoint's
    // model, here the lead's. A helper's route is judged by the targets below.
    isReady: harnessRuns,
    canRunInHarness: harnessRuns,
    now: () => Date.parse("2026-10-03T10:00:00.000Z"),
  });
  if (options.circuitOpen) {
    for (let index = 0; index < 5; index += 1)
      router.reportFailure({
        slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default,
        candidate: routeChild,
        reason: "server-error",
      });
  }
  // Why `agentRunTargetAvailability` would leave each provider out of the targets.
  const parentLeftOut = options.excludedParent
    ? ("project-policy" as const)
    : options.unavailableParent
      ? ("not-ready" as const)
      : options.toolsUnsupported === "parent"
        ? ("tools-unsupported" as const)
        : undefined;
  const childLeftOut = options.antigravityChild
    ? ("helper-runs-refused" as const)
    : options.excludedChild
      ? ("project-policy" as const)
      : options.unavailableChild
        ? ("not-ready" as const)
        : options.toolsUnsupported === "child"
          ? ("tools-unsupported" as const)
          : undefined;
  const listTargets = () =>
    [
      ...(parentLeftOut === undefined ? [routeLead] : []),
      ...(childLeftOut === undefined ? [routeChild] : []),
    ].map((candidate) => {
      const modelId =
        candidate === routeChild && options.childModelWithheld
          ? "another-model"
          : String(candidate.modelId);
      return {
        providerInstanceId: String(candidate.providerInstanceId),
        modelIds: [modelId],
        displayName: String(candidate.modelId),
        driverKind: candidate === routeLead ? "openai" : "claude",
        reasoningByModel: { [modelId]: ["high", "low"] },
        ...(candidate === routeLead && options.parentModelOptions !== undefined
          ? {
              models: [
                {
                  id: modelId,
                  label: modelId,
                  options: [
                    {
                      id: "effort",
                      label: "Effort",
                      kind: "selection" as const,
                      values: ["low", "high"],
                    },
                    { id: "fast", label: "Fast", kind: "boolean" as const, values: [false, true] },
                  ],
                },
              ],
            }
          : {}),
      };
    });
  const listUnavailableTargets = (executionPolicy?: ProviderExecutionPolicy) => {
    unavailableJudgedAt.push(executionPolicy);
    return [
      ...(parentLeftOut === undefined
        ? []
        : [
            {
              providerInstanceId: String(routeLead.providerInstanceId),
              displayName: "Direct endpoint",
              driverKind: "openai",
              reason: parentLeftOut,
            },
          ]),
      ...(childLeftOut === undefined
        ? []
        : [
            options.antigravityChild
              ? {
                  providerInstanceId: String(routeChild.providerInstanceId),
                  displayName: "Google Antigravity",
                  driverKind: "antigravity",
                  reason: childLeftOut,
                  message: ANTIGRAVITY_HELPER_REFUSAL,
                }
              : {
                  providerInstanceId: String(routeChild.providerInstanceId),
                  displayName: "Provider runtime",
                  driverKind: "claude",
                  reason: childLeftOut,
                },
          ]),
    ];
  };
  const common = {
    admission,
    orchestration: {
      start: () => {
        throw new Error("Dependency-parked child must not start");
      },
      ...(options.noResume
        ? {}
        : {
            resume: async (
              ...input: Parameters<AgentRunOrchestrationService["resume"]>
            ): Promise<AgentRunCommandResult> => {
              resumes.push(input);
              if (options.resumeResult !== undefined) return options.resumeResult;
              const result: AgentRunCommandResult = {
                kind: "run-updated",
                run: {
                  ...admitted,
                  lifecycleStatus: "starting",
                  version: decodeAggregateVersion(admitted.version + 1),
                  generation: (admitted.generation ?? 1) + 1,
                },
              };
              input[3]?.resolveLiveAuthority?.();
              input[3]?.onExecutionAccepted?.(result.run);
              return result;
            },
          }),
    },
    persistence,
    uuid: () => "00000000-0000-4000-8000-000000000098",
    listTargets,
    listUnavailableTargets,
    isTainted: () => options.tainted === true,
    ...(options.askMarkedDelegation === undefined
      ? {}
      : { askMarkedDelegation: options.askMarkedDelegation }),
  };
  const managed = createAgentsManagedTools({
    ...common,
    orchestration: { ...common.orchestration, cancelLeafFirst: async () => [] },
    mode: "chat",
    parentThreadId: scope.parentThreadId,
    windowId: scope.windowId,
    routing: {
      router,
      modelRolesApply: () => options.modelRolesApply === true,
      recordDecision: (_parent, decision) => {
        decisions.push(decision);
      },
    },
    isPaused: () => options.paused === true,
    authorizeCancel: () => true,
    recordResultIngestion: () => true,
  });
  return {
    commands,
    unavailableJudgedAt,
    decisions,
    setParentTarget: (candidate: NativeHarnessSlotCandidate) => {
      currentParent = candidate;
    },
    resumes,
    settlements,
    accepted,
    authorizations,
    managed,
    followUp: async (input: { runId: string; expectedVersion: number; message: string }) =>
      (
        await managed.execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "follow-up", ...input }),
        })
      ).result,
    start: async (input: Record<string, unknown>) =>
      (
        await managed.execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "delegate", ...input }),
        })
      ).result,
    wait: async (runId: string) =>
      (
        await managed.execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "wait", runId }),
        })
      ).result,
    status: async () =>
      (
        await managed.execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "status" }),
        })
      ).result,
    capabilities: async () =>
      (
        await managed.execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "capabilities" }),
        })
      ).result,
  };
}

describe("octant_agents delegation routing", () => {
  for (const [target, modelRolesApply] of [
    [routeLead, true],
    [routeChild, true],
    [routeLead, false],
    [routeChild, false],
  ] as const) {
    it(`octant_agents admits an explicit ${target.modelId} child with reasoning and sibling context ${modelRolesApply ? "where model roles route helpers" : "in a thread a person started"}`, async () => {
      const pair = delegationPair({ modelRolesApply });
      const result = await pair.start({
        role: "research",
        task: "Combine the findings",
        providerInstanceId: String(target.providerInstanceId),
        modelId: String(target.modelId),
        reasoning: "high",
        after: [dependencyId],
        includeParentContext: true,
      });
      expect(result).toMatchObject({
        status: "accepted",
        target: {
          providerInstanceId: target.providerInstanceId,
          modelId: target.modelId,
          reasoning: "high",
        },
        lifecycleStatus: "waiting",
      });
      expect(pair.commands).toHaveLength(1);
      expect(pair.commands[0]).toMatchObject({
        dependsOn: [dependencyId],
        routingReceipt: {
          selectedProviderInstanceId: target.providerInstanceId,
          selectedModelId: target.modelId,
          rawReasoning: "high",
          admittedContextBlocks: 1,
        },
        requestedAuthority: { executionPolicy: "plan", filesystem: false, shell: false },
      });
      // A named model is the route: no role is walked and no thread model is inherited.
      expect(pair.decisions).toEqual([]);
    });
  }
  it("octant_agents starts a helper of a thread a person started on the thread's own provider, model, reasoning and options while a role is set up on another model", async () => {
    const pair = delegationPair({
      configuredChildOnly: true,
      parentModelOptions: { effort: "high", fast: "true" },
    });
    pair.setParentTarget({ ...routeLead, reasoning: "high" });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: {
        providerInstanceId: routeLead.providerInstanceId,
        modelId: routeLead.modelId,
        reasoning: "high",
        options: { effort: "high", fast: "true" },
      },
      route: { kind: "inherited-parent", requestedSlotId: "default", rejected: [] },
    });
    expect(pair.decisions).toMatchObject([
      {
        kind: "inherited-parent",
        job: "researcher",
        candidate: {
          providerInstanceId: routeLead.providerInstanceId,
          modelId: routeLead.modelId,
          reasoning: "high",
        },
      },
    ]);
    expect(pair.decisions[0]).not.toHaveProperty("slotId");
    expect(decodeNativeHarnessRouteDecision(pair.decisions[0])).toEqual(pair.decisions[0]);
    expect(pair.commands).toHaveLength(1);
    expect(pair.commands[0]).toMatchObject({
      routingReceipt: {
        selectedProviderInstanceId: routeLead.providerInstanceId,
        selectedModelId: routeLead.modelId,
        rawReasoning: "high",
        modelOptionValues: { effort: "high", fast: "true" },
      },
    });
  });
  it("octant_agents starts that helper on the role's model instead where model roles route the thread's helpers", async () => {
    const pair = delegationPair({
      configuredChildOnly: true,
      parentModelOptions: { effort: "high", fast: "true" },
      modelRolesApply: true,
    });
    pair.setParentTarget({ ...routeLead, reasoning: "high" });
    const result = await pair.start({ role: "research", task: "Look" });
    expect(result).toMatchObject({
      status: "accepted",
      target: { providerInstanceId: routeChild.providerInstanceId, modelId: routeChild.modelId },
      route: { kind: "primary", slotId: "default", candidate: routeChild },
    });
    // The thread's options belong to the thread's model, not to the role's.
    expect((result as { target: object }).target).not.toHaveProperty("options");
    expect(pair.commands[0]).toMatchObject({
      routingReceipt: {
        selectedProviderInstanceId: routeChild.providerInstanceId,
        selectedModelId: routeChild.modelId,
      },
    });
  });
  it("octant_agents keeps a helper of a thread a person started on the thread's model while the role's breaker is open", async () => {
    const pair = delegationPair({ configuredChildOnly: true, circuitOpen: true });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: { providerInstanceId: routeLead.providerInstanceId, modelId: routeLead.modelId },
      route: { kind: "inherited-parent" },
    });
  });
  it("octant_agents refuses a helper of a thread a person started when the thread's own model cannot run it, and says why instead of using a role", async () => {
    for (const [options, reason, words] of [
      [
        { excludedParent: true },
        "project-incompatible",
        "this Project's provider policy does not allow it",
      ],
      [{ unavailableParent: true }, "provider-not-ready", "its provider is not ready"],
      [
        { toolsUnsupported: "parent" },
        "capability-incompatible",
        "its runtime does not carry Octant's tools at this helper's level",
      ],
    ] as const) {
      const pair = delegationPair(options);
      expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
        status: "refused",
        reason: "delegate-route-no-eligible-candidate",
        message: expect.stringContaining(words),
      });
      expect(pair.decisions).toMatchObject([
        {
          kind: "unroutable",
          reason: "no-eligible-candidate",
          rejected: [{ candidate: { modelId: routeLead.modelId }, reasons: [reason] }],
        },
      ]);
      expect(pair.commands).toEqual([]);
    }
  });
  it(`octant_agents uses the authorized Project slot and records its fallback`, async () => {
    const primary = delegationPair({ modelRolesApply: true });
    expect(await primary.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: { modelId: routeChild.modelId },
    });
    expect(primary.decisions[0]).toMatchObject({ kind: "primary", candidate: routeChild });
    const fallback = delegationPair({ modelRolesApply: true, excludedChild: true });
    expect(await fallback.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: { modelId: routeLead.modelId },
      route: { kind: "failure-fallback" },
    });
    expect(fallback.decisions[0]).toMatchObject({
      kind: "failure-fallback",
      from: routeChild,
      candidate: routeLead,
    });
  });
  it("octant_agents routes a helper to a role's model on a provider Octant Harness cannot run itself", async () => {
    const pair = delegationPair({ modelRolesApply: true, configuredChildOnly: true });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: { providerInstanceId: routeChild.providerInstanceId, modelId: routeChild.modelId },
      route: { kind: "primary", candidate: routeChild, rejected: [] },
    });
    expect(pair.decisions).toMatchObject([{ kind: "primary", candidate: routeChild }]);
    expect(pair.commands[0]).toMatchObject({
      routingReceipt: {
        selectedProviderInstanceId: routeChild.providerInstanceId,
        selectedModelId: routeChild.modelId,
      },
    });
  });
  it("octant_agents steps past a role's model that fails a named target's check and journals which", async () => {
    for (const [options, reason] of [
      [{ unavailableChild: true }, "provider-not-ready"],
      [{ excludedChild: true }, "project-incompatible"],
      [{ toolsUnsupported: "child" }, "capability-incompatible"],
      [{ antigravityChild: true }, "authority-incompatible"],
      [{ childModelWithheld: true }, "model-unavailable"],
    ] as const) {
      const pair = delegationPair({ ...options, modelRolesApply: true });
      expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
        status: "accepted",
        target: { providerInstanceId: routeLead.providerInstanceId, modelId: routeLead.modelId },
      });
      expect(pair.decisions).toHaveLength(1);
      expect(pair.decisions[0]).toMatchObject({ kind: "failure-fallback", candidate: routeLead });
      expect(pair.decisions[0]?.rejected).toEqual([{ candidate: routeChild, reasons: [reason] }]);
      expect(decodeNativeHarnessRouteDecision(pair.decisions[0])).toEqual(pair.decisions[0]);
    }
  });
  it("octant_agents steps past a role's model that does not offer the reasoning level asked for", async () => {
    const pair = delegationPair({ modelRolesApply: true, configuredChildOnly: true });
    expect(
      await pair.start({ role: "research", task: "Look", reasoning: "not-supported" }),
    ).toEqual({
      status: "refused",
      reason: "delegate-route-no-eligible-candidate",
      message:
        'No model can run this helper. provider-model on provider-model: it does not offer the reasoning level "not-supported". Name a model from capabilities with providerInstanceId and modelId.',
    });
    expect(pair.decisions[0]?.rejected).toEqual([
      { candidate: routeChild, reasons: ["capability-incompatible"] },
    ]);
    expect(pair.commands).toEqual([]);
  });
  it(`octant_agents inherits its authorized parent when no role or default slot is configured`, async () => {
    const pair = delegationPair({ modelRolesApply: true, emptySlot: true });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: { providerInstanceId: routeLead.providerInstanceId, modelId: routeLead.modelId },
      route: {
        kind: "inherited-parent",
        requestedSlotId: "task",
        candidate: {
          hostId: "local",
          providerInstanceId: routeLead.providerInstanceId,
          modelId: routeLead.modelId,
        },
      },
    });
    expect(pair.decisions[0]).toMatchObject({ kind: "inherited-parent", rejected: [] });
    expect(pair.decisions[0]).not.toHaveProperty("slotId");
    expect(decodeNativeHarnessRouteDecision(pair.decisions[0])).toEqual(pair.decisions[0]);
    expect(pair.commands).toHaveLength(1);
  });
  it(`octant_agents inherits the current authorized target and reasoning instead of a captured lead`, async () => {
    const pair = delegationPair({ modelRolesApply: true, emptySlot: true });
    pair.setParentTarget({ ...routeChild, reasoning: "low" });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
      target: {
        providerInstanceId: routeChild.providerInstanceId,
        modelId: routeChild.modelId,
        reasoning: "low",
      },
      route: {
        kind: "inherited-parent",
        candidate: { modelId: routeChild.modelId, reasoning: "low" },
      },
    });
    expect(pair.commands[0]).toMatchObject({ routingReceipt: { rawReasoning: "low" } });
    expect(
      await pair.start({ role: "research", task: "Look again", reasoning: "high" }),
    ).toMatchObject({
      status: "accepted",
      target: { modelId: routeChild.modelId, reasoning: "high" },
    });
  });
  it(`octant_agents cannot inherit an unavailable or policy-excluded parent or unsupported reasoning`, async () => {
    for (const [options, reason, words] of [
      [
        { excludedParent: true },
        "project-incompatible",
        "this Project's provider policy does not allow it",
      ],
      [{ unavailableParent: true }, "provider-not-ready", "its provider is not ready"],
      [{}, "capability-incompatible", 'it does not offer the reasoning level "not-supported"'],
    ] as const) {
      const pair = delegationPair({ ...options, modelRolesApply: true, emptySlot: true });
      const input =
        "excludedParent" in options || "unavailableParent" in options
          ? { role: "research" as const, task: "Look" }
          : { role: "research" as const, task: "Look", reasoning: "not-supported" };
      expect(await pair.start(input)).toMatchObject({
        status: "refused",
        reason: "delegate-route-no-eligible-candidate",
        message: expect.stringContaining(words),
      });
      expect(pair.decisions[0]).toMatchObject({
        kind: "unroutable",
        rejected: [{ candidate: { modelId: routeLead.modelId }, reasons: [reason] }],
      });
      expect(pair.commands).toEqual([]);
    }
  });
  it("octant_agents starts no helper on a thread's own model when its runtime carries no Octant tools, inherited or named, and says why", async () => {
    const pair = delegationPair({
      modelRolesApply: true,
      emptySlot: true,
      toolsUnsupported: "parent",
    });
    expect(await pair.start({ role: "research", task: "Look" })).toEqual({
      status: "refused",
      reason: "delegate-route-no-eligible-candidate",
      message:
        "No model can run this helper. direct-model on Direct endpoint: its runtime does not carry Octant's tools at this helper's level. Name a model from capabilities with providerInstanceId and modelId.",
    });
    expect(pair.decisions).toMatchObject([
      {
        kind: "unroutable",
        reason: "no-eligible-candidate",
        rejected: [
          { candidate: { modelId: routeLead.modelId }, reasons: ["capability-incompatible"] },
        ],
      },
    ]);
    expect(
      await pair.start({
        role: "research",
        task: "Look",
        providerInstanceId: String(routeLead.providerInstanceId),
        modelId: String(routeLead.modelId),
      }),
    ).toMatchObject({ status: "error", error: "delegate-target-unavailable" });
    expect(pair.commands).toEqual([]);
  });
  it(`octant_agents never escapes a configured unavailable, denied or circuit-open route through its parent`, async () => {
    for (const options of [
      { unavailableChild: true },
      { excludedChild: true },
      { circuitOpen: true },
    ]) {
      const pair = delegationPair({ ...options, modelRolesApply: true, configuredChildOnly: true });
      expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
        status: "refused",
        reason: options.circuitOpen
          ? "delegate-route-circuit-open"
          : "delegate-route-no-eligible-candidate",
      });
      expect(pair.decisions[0]).toMatchObject({ kind: "unroutable" });
      expect(pair.commands).toEqual([]);
    }
  });
  it(`octant_agents refuses foreign dependencies and a role outside Chat`, async () => {
    for (const [options, input, reason] of [
      [
        { foreignDependency: true },
        { role: "research", task: "Look", after: [dependencyId] },
        "dependency-not-found",
      ],
      [{}, { role: "implementation", task: "Edit code" }, "unsupported"],
      [{ paused: true }, { role: "research", task: "Look" }, "session-paused"],
    ] as const) {
      const pair = delegationPair(options);
      expect(await pair.start(input)).toMatchObject({ status: "refused", reason });
      expect(pair.commands).toEqual([]);
    }
  });
  it(`octant_agents cannot create new authority from a tainted parent`, async () => {
    const pair = delegationPair({ tainted: true });
    expect(await pair.start({ role: "research", task: "Look" })).toMatchObject({
      status: "error",
      error: "delegate-tainted",
      message: expect.stringContaining("a helper's reply counts"),
    });
    expect(pair.commands).toEqual([]);
  });
  it(`octant_agents asks the person before a thread that has read outside content starts a helper, and starts none they deny`, async () => {
    const askMarkedDelegation = vi.fn(async () => false);
    const denied = delegationPair({ tainted: true, askMarkedDelegation });
    expect(await denied.capabilities()).toMatchObject({ delegationBlocked: false });
    expect(await denied.start({ role: "research", task: "Look" })).toMatchObject({
      status: "error",
      error: "delegate-tainted",
    });
    expect(askMarkedDelegation).toHaveBeenCalledTimes(1);
    expect(denied.commands).toEqual([]);

    askMarkedDelegation.mockResolvedValue(true);
    const allowed = delegationPair({ tainted: true, askMarkedDelegation });
    expect(await allowed.start({ role: "research", task: "Look" })).toMatchObject({
      status: "accepted",
    });
    expect(allowed.commands).toHaveLength(1);
  });
  it(`octant_agents refuses unsupported reasoning and a Project-excluded explicit target`, async () => {
    for (const options of [{}, { excludedChild: true }]) {
      const pair = delegationPair(options);
      const result = await pair.start({
        role: "research",
        task: "Look",
        providerInstanceId: String(routeChild.providerInstanceId),
        modelId: String(routeChild.modelId),
        reasoning: options.excludedChild ? "high" : "not-supported",
      });
      expect(result).toMatchObject({ status: "error", error: "delegate-target-unavailable" });
      expect(pair.commands).toEqual([]);
    }
  });
  it("refuses a helper on Google Antigravity and says why, starting nothing, judged at the level asked for", async () => {
    const pair = delegationPair({ antigravityChild: true });
    for (const level of [undefined, "plan"] as const) {
      expect(
        await pair.start({
          role: "research",
          task: "Look",
          providerInstanceId: String(routeChild.providerInstanceId),
          modelId: String(routeChild.modelId),
          ...(level === undefined ? {} : { level }),
        }),
      ).toEqual({
        status: "error",
        error: "delegate-target-unavailable",
        message: ANTIGRAVITY_HELPER_REFUSAL,
      });
    }
    expect(pair.commands).toEqual([]);
    expect(pair.unavailableJudgedAt).toEqual([undefined, "plan"]);
  });
  it("starts no helper, on any provider, from a thread running on Google Antigravity", async () => {
    const pair = delegationPair({ parentHelperRunRefusal: ANTIGRAVITY_HELPER_REFUSAL });
    for (const input of [
      { role: "research", task: "Look" },
      {
        role: "research",
        task: "Look",
        providerInstanceId: String(routeChild.providerInstanceId),
        modelId: String(routeChild.modelId),
      },
    ])
      expect(await pair.start(input)).toEqual({
        status: "refused",
        reason: "helper-runs-refused",
        message: ANTIGRAVITY_HELPER_REFUSAL,
      });
    expect(pair.commands).toEqual([]);
    expect(await pair.capabilities()).toMatchObject({
      delegationBlocked: true,
      reason: "helper-runs-refused",
    });
    const completed = delegationPair({
      parentHelperRunRefusal: ANTIGRAVITY_HELPER_REFUSAL,
      run: { lifecycleStatus: "completed" },
    });
    expect(
      await completed.followUp({ runId: dependencyId, expectedVersion: 1, message: "Continue" }),
    ).toEqual({
      status: "refused",
      reason: "helper-runs-refused",
      message: ANTIGRAVITY_HELPER_REFUSAL,
    });
    expect(completed.resumes).toEqual([]);
  });
  it("reports bounded context, role routing, and a paused parent in capabilities", async () => {
    const pair = delegationPair({ modelRolesApply: true, paused: true });
    const managed = await pair.managed.execute({
      name: "octant_agents",
      inputJson: JSON.stringify({ operation: "capabilities" }),
    });
    expect(managed.result).toMatchObject({
      status: "ok",
      delegationBlocked: true,
      reason: "session-paused",
      dependencies: true,
      parentContext: true,
      targetSelection: { explicit: true, unnamed: "model-roles", roleSlots: true },
    });
  });
  it("tells a thread a person started that its helper with no named model takes the thread's model", async () => {
    const pair = delegationPair();
    expect(await pair.capabilities()).toMatchObject({
      status: "ok",
      inheritedProviderInstanceId: routeLead.providerInstanceId,
      inheritedModelId: routeLead.modelId,
      targetSelection: { explicit: true, unnamed: "thread-model", roleSlots: false },
    });
  });
});

describe("octant_agents completed child follow-up", () => {
  it(`octant_agents refuses a follow-up outside the current parent policy or child state`, async () => {
    const cases: ReadonlyArray<readonly [Parameters<typeof delegationPair>[0], string]> = [
      [{ posture: "off" }, "creation-posture-off"],
      [{ posture: "ask" }, "creation-posture-off"],
      [{ paused: true }, "session-paused"],
      [{ tainted: true }, "delegate-tainted"],
      [{ unauthorized: true }, "unauthorized"],
      [{ parentAuthority: { ...allowedAuthority, subagents: false } }, "unauthorized"],
      [{ liveAuthority: { ...allowedAuthority, tools: false } }, "authority-widening"],
      [{ excludedChild: true }, "delegate-target-unavailable"],
      [{ run: { parentThreadId: "foreign" as AgentRun["parentThreadId"] } }, "run-not-found"],
      [{ run: { version: 2 as AgentRun["version"] } }, "stale-version"],
      [{ run: { lifecycleStatus: "cancelled" } }, "unsupported-transition"],
      [{ run: { executionKind: "provider-native" } }, "unsupported-transition"],
      [{ noResume: true }, "follow-up-unavailable"],
    ];
    for (const [options, reason] of cases) {
      const pair = delegationPair({
        ...options,
        run: { lifecycleStatus: "completed", ...options?.run },
      });
      expect(
        await pair.followUp({
          runId: dependencyId,
          expectedVersion: 1,
          message: "Continue",
        }),
      ).toMatchObject({ status: "refused", reason });
      expect(pair.resumes).toEqual([]);
      expect(pair.accepted).toEqual([]);
      expect(pair.commands).toEqual([]);
    }
  });
  for (const outcome of [undefined, "failed", "invalidated"] as const) {
    it(`octant_agents waits for a reply with ${outcome ?? "no"} delivery and exposes the resulting current version`, async () => {
      const pair = delegationPair({
        run: {
          lifecycleStatus: "completed",
          generation: 2,
          ...(outcome === undefined
            ? {}
            : {
                resultDelivery: {
                  outcome,
                  settledAt: decodeUtcTimestamp("2026-10-03T11:00:00.000Z"),
                },
              }),
          result: { truncated: false } as AgentRun["result"],
        },
      });
      const collect = () => pair.wait(dependencyId);
      expect(await collect()).toMatchObject({
        status: "completed",
        text: "prior reply",
        version: 2,
        generation: 2,
      });
      expect(pair.settlements).toEqual([
        {
          kind: "settle-agent-run-result-delivery",
          runId: dependencyId,
          expectedVersion: 1,
          generation: 2,
          outcome: "consumed",
        },
      ]);
      expect(await collect()).toMatchObject({ version: 2, generation: 2 });
      expect(pair.settlements).toHaveLength(1);
    });
  }
  it(`octant_agents leaves an oversized encoded reply owed and never returns a lossy preview as consumed`, async () => {
    const pair = delegationPair({
      resultText: "\u0000".repeat(16_384),
      run: {
        lifecycleStatus: "completed",
        generation: 2,
        result: { truncated: false } as AgentRun["result"],
      },
    });
    const result = await pair.wait(dependencyId);
    expect(pair.settlements).toEqual([]);
    expect(result).toMatchObject({ status: "error", error: "result-too-large" });
    const encoded = boundedToolResultJson(result);
    expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(MAX_PROVIDER_TOOL_RESULT_BYTES);
    expect(JSON.parse(encoded)).not.toHaveProperty("preview");
  });
  it(`octant_agents includes metadata in the response budget before consuming an escaped reply`, async () => {
    for (const [length, fits] of [
      [10_899, true],
      [10_900, false],
    ] as const) {
      const text = "\u0000".repeat(length);
      const pair = delegationPair({
        resultText: text,
        run: {
          lifecycleStatus: "completed",
          generation: 2,
          result: { truncated: false } as AgentRun["result"],
        },
      });
      const result = await pair.wait(dependencyId);
      const encoded = boundedToolResultJson(result);
      expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(MAX_PROVIDER_TOOL_RESULT_BYTES);
      expect(pair.settlements).toHaveLength(fits ? 1 : 0);
      expect(JSON.parse(encoded)).toMatchObject(
        fits
          ? { status: "completed", text, generation: 2, version: 2 }
          : { status: "error", error: "result-too-large" },
      );
    }
  });
  it(`octant_agents withholds a reply when its delivery cannot be settled for that generation`, async () => {
    for (const outcome of [undefined, "failed", "invalidated"] as const) {
      for (const settlementFailure of ["failed", "new-generation"] as const) {
        const pair = delegationPair({
          settlementFailure,
          run: {
            lifecycleStatus: "completed",
            generation: 2,
            ...(outcome === undefined
              ? {}
              : {
                  resultDelivery: {
                    outcome,
                    settledAt: decodeUtcTimestamp("2026-10-03T11:00:00.000Z"),
                  },
                }),
            result: { truncated: false } as AgentRun["result"],
          },
        });
        const result = await pair.wait(dependencyId);
        expect(result).toMatchObject({ status: "error", error: "result-delivery-unavailable" });
        expect(result).not.toHaveProperty("text");
        expect(pair.settlements).toEqual([
          {
            kind: "settle-agent-run-result-delivery",
            runId: dependencyId,
            expectedVersion: 1,
            generation: 2,
            outcome: "consumed",
          },
        ]);
      }
    }
  });
  it(`octant_agents returns a resume refusal without binding a new execution`, async () => {
    const pair = delegationPair({
      run: { lifecycleStatus: "completed" },
      resumeResult: {
        kind: "run-command-failed",
        reason: "limit-reached",
        message: "No child slot is available.",
      },
    });
    expect(
      await pair.followUp({
        runId: dependencyId,
        expectedVersion: 1,
        message: "Continue",
      }),
    ).toEqual({
      status: "refused",
      reason: "limit-reached",
      message: "No child slot is available.",
    });
    expect(pair.resumes).toHaveLength(1);
    expect(pair.accepted).toEqual([]);
    expect(pair.commands).toEqual([]);
  });
  it(`octant_agents reports the version and generation attached to the collected result`, async () => {
    const pair = delegationPair({
      run: {
        lifecycleStatus: "completed",
        generation: 2,
        result: { truncated: false } as AgentRun["result"],
      },
    });
    const status = await pair.status();
    expect((status as { children: unknown[] }).children).toEqual([
      expect.objectContaining({
        runId: dependencyId,
        version: 1,
        generation: 2,
      }),
    ]);
    const collected = await pair.wait(dependencyId);
    expect(collected).toMatchObject({
      status: "completed",
      version: 2,
      generation: 2,
      text: "prior reply",
    });
  });
  it(`octant_agents continues the same child with an explicit message and current version`, async () => {
    const pair = delegationPair({
      run: {
        lifecycleStatus: "completed",
        resultDelivery: {
          outcome: "consumed",
          settledAt: decodeUtcTimestamp("2026-10-03T12:00:00.000Z"),
        },
      },
    });
    const input = {
      runId: dependencyId,
      expectedVersion: 1,
      message: "Compare that finding with the second source.",
    };
    expect(await pair.followUp(input)).toMatchObject({
      status: "accepted",
      runId: dependencyId,
      lifecycleStatus: "starting",
      generation: 2,
      version: 2,
    });
    expect(pair.resumes).toEqual([
      [dependencyId, 1, allowedAuthority, expect.objectContaining({ message: input.message })],
    ]);
    expect(pair.authorizations).toEqual([
      { parentThreadId: scope.parentThreadId, windowId: scope.windowId },
      { parentThreadId: scope.parentThreadId, windowId: scope.windowId },
    ]);
    expect(pair.accepted).toEqual([
      {
        run: expect.objectContaining({ id: dependencyId, lifecycleStatus: "starting" }),
        windowId: scope.windowId,
        operation: "resume",
      },
    ]);
    expect(pair.commands).toEqual([]);
    expect(pair.decisions).toEqual([]);
  });
});
