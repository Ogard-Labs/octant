import { describe, expect, it } from "vitest";
import { MAX_AGENT_RUN_RESULT_CHARACTERS } from "@octant/contracts";
import type {
  AgentRun,
  AgentRunAuthority,
  AgentRunPoolRoute,
  AgentRunRoutingReceipt,
} from "@octant/contracts";
import {
  AGENT_RUN_MAX_ACTIVE_GLOBAL,
  AGENT_RUN_MAX_ACTIVE_PER_PARENT,
  AGENT_RUN_POOL_WAITING_REASON,
  AGENT_RUN_HELPER_LEVELS,
  AgentRunPolicyRejected,
  acknowledgeAgentRunResult,
  agentRunExecutionRank,
  agentRunHelperCeiling,
  agentRunPoolRouteWaitingReason,
  agentRunResultReference,
  applyAgentRunLifecycleTransition,
  assertAgentRunCapacityAvailable,
  assertCreationPostureAllowsAdmission,
  assertAgentRunSandboxEqualOrNarrower,
  clampAgentRunAuthority,
  clampAgentRunAuthorityAgainstLiveGrant,
  createAgentRunFromRequest,
  effectiveAgentRunExecutionTarget,
  evaluateAgentRunCommand,
  narrowAgentRunGrant,
  validateAgentRunPoolRoute,
  validateFallbackSelection,
} from "./agentRunPolicy";

const now = "2026-08-01T10:00:00.000Z" as const;

const parentAuthority: AgentRunAuthority = {
  filesystem: true,
  shell: true,
  git: true,
  network: true,
  tools: true,
  subagents: true,
  executionPolicy: "approval-gated",
  permissionPersistence: "project-default",
};

const requestedAuthority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: true,
  tools: true,
  subagents: false,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

const routingReceipt: AgentRunRoutingReceipt = {
  executionResolution: {
    providerInstanceId: "44444444-4444-4444-8444-444444444444" as never,
    modelId: "gpt-4o" as never,
    hostId: "local" as never,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
    effectivePermissions: {
      filesystem: false,
      shell: false,
      git: false,
      network: true,
      tools: true,
      subagents: false,
    },
    source: "project-default",
    fallbackChain: ["project-default"],
    downgradeReasons: [],
  },
  selectedExecutionKind: "octant-managed",
  attemptedExecutionKind: "provider-native",
  selectedProviderInstanceId: "44444444-4444-4444-8444-444444444444" as never,
  selectedModelId: "gpt-4o" as never,
  fallbackCandidates: [],
  capabilityDegradations: [],
  contextSnapshotId: "55555555-5555-4555-8555-555555555555" as never,
  effectiveAuthorityDigest: "digest-1",
  usageQuality: "provider-reported",
  hostId: "local" as never,
  mode: "chat",
};

function baseRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "11111111-1111-4111-8111-111111111111" as never,
    requestId: "22222222-2222-4222-8222-222222222222" as never,
    parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
    depth: 0,
    role: "research",
    task: "Summarize the design.",
    creationPosture: "automatic",
    executionKind: "octant-managed",
    lifecycleStatus: "queued",
    authority: requestedAuthority,
    routingReceipt,
    workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    ...overrides,
  };
}

const completedResult = {
  reference: agentRunResultReference(baseRun().id),
  truncated: false,
} as const;
// The reply text is stored beside the run, never on it, so a completion is
// validated against both and the run keeps only the identity.
const completedResultText = "The design summary is ready.";

const requestedCandidate = {
  hostId: "local",
  providerInstanceId: "44444444-4444-4444-8444-444444444444",
  modelId: "gpt-4o",
} as never as {
  hostId: never;
  providerInstanceId: never;
  modelId: never;
};
const fallbackCandidate = {
  hostId: "local",
  providerInstanceId: "77777777-7777-4777-8777-777777777777",
  modelId: "claude-x",
} as never as typeof requestedCandidate;
const pool = {
  candidates: [requestedCandidate, fallbackCandidate],
  mixedVendorEnabled: true,
  fallbackAllowed: true,
  higherCostFallbackAllowed: false,
};

function poolRoute(
  decision: "requested" | "fallback" | "waiting",
): NonNullable<AgentRunRoutingReceipt["poolRoute"]> {
  const shared = {
    request: { pool, requestedCandidate, requiredCapabilities: [] },
    mode: "chat",
    activeHostId: "local",
    parentCandidate: requestedCandidate,
  };
  if (decision === "waiting") {
    return {
      decision: {
        kind: "waiting",
        ...shared,
        eligibility: [
          { candidate: requestedCandidate, eligible: false, reasons: ["model-unavailable"] },
          { candidate: fallbackCandidate, eligible: false, reasons: ["provider-not-ready"] },
        ],
        reason: "no-eligible-candidate",
        message: "No selected model is currently eligible.",
      },
      decidedAt: now,
    } as never as AgentRunPoolRoute;
  }
  return {
    decision: {
      kind: "selected",
      ...shared,
      eligibility:
        decision === "requested"
          ? [
              { candidate: requestedCandidate, eligible: true, reasons: [] },
              { candidate: fallbackCandidate, eligible: true, reasons: [] },
            ]
          : [
              { candidate: requestedCandidate, eligible: false, reasons: ["model-unavailable"] },
              { candidate: fallbackCandidate, eligible: true, reasons: [] },
            ],
      selectedCandidate: decision === "requested" ? requestedCandidate : fallbackCandidate,
      selectionKind: decision,
      reason:
        decision === "requested"
          ? "The requested model is selected and eligible for this execution unit."
          : "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
    },
    decidedAt: now,
  } as never as AgentRunPoolRoute;
}

const recordedFallback = {
  providerInstanceId: fallbackCandidate.providerInstanceId,
  modelId: fallbackCandidate.modelId,
  reason: "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
};

describe("agentRunPolicy", () => {
  it("rejects Off posture and unconfirmed Ask posture", () => {
    expect(() => assertCreationPostureAllowsAdmission("off", { confirmed: true })).toThrow(
      AgentRunPolicyRejected,
    );
    expect(() => assertCreationPostureAllowsAdmission("ask", { confirmed: false })).toThrow(
      AgentRunPolicyRejected,
    );
    expect(() => assertCreationPostureAllowsAdmission("ask", { confirmed: true })).not.toThrow();
    expect(() =>
      assertCreationPostureAllowsAdmission("automatic", { confirmed: false }),
    ).not.toThrow();
  });

  it("clamps authority and rejects widening beyond parent ceilings", () => {
    const clamped = clampAgentRunAuthority({
      parentAuthority,
      requestedAuthority,
    });
    expect(clamped.filesystem).toBe(false);
    expect(clamped.executionPolicy).toBe("plan");

    expect(() =>
      clampAgentRunAuthority({
        parentAuthority: { ...parentAuthority, shell: false, executionPolicy: "plan" },
        requestedAuthority: { ...requestedAuthority, shell: true, executionPolicy: "full-access" },
      }),
    ).toThrow(/shell|execution policy/i);
  });

  it("clamps against the live parent grant, not only the mode ceiling", () => {
    const modeCeiling = parentAuthority;
    const liveParentGrant: AgentRunAuthority = {
      ...parentAuthority,
      network: false,
      shell: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    };

    expect(() =>
      clampAgentRunAuthority({
        parentAuthority: modeCeiling,
        liveParentGrant,
        requestedAuthority: {
          ...requestedAuthority,
          network: true,
          executionPolicy: "plan",
        },
      }),
    ).toThrow(/network|authority-widening/i);

    const clamped = clampAgentRunAuthority({
      parentAuthority: modeCeiling,
      liveParentGrant,
      requestedAuthority: {
        ...requestedAuthority,
        network: false,
        tools: true,
        executionPolicy: "plan",
      },
    });
    expect(clamped.network).toBe(false);
    expect(clamped.shell).toBe(false);
    expect(clamped.executionPolicy).toBe("plan");
  });

  it("rejects a live parent grant that claims wider authority than the mode ceiling", () => {
    expect(() =>
      clampAgentRunAuthorityAgainstLiveGrant({
        modeCeiling: {
          ...parentAuthority,
          shell: false,
          executionPolicy: "plan",
        },
        liveParentGrant: {
          ...parentAuthority,
          shell: true,
          executionPolicy: "approval-gated",
        },
        requestedAuthority: {
          ...requestedAuthority,
          shell: false,
          executionPolicy: "plan",
        },
      }),
    ).toThrow(/live parent grant|mode ceiling|shell|execution/i);
  });

  it("admits a Code child only with a verified isolated worktree sandbox", () => {
    const codeRouting: AgentRunRoutingReceipt = { ...routingReceipt, mode: "code" };
    const verifiedWorktree = {
      kind: "code-worktree" as const,
      mode: "code" as const,
      projectId: "77777777-7777-4777-8777-777777777777" as never,
      checkoutRoot: "/repo",
      worktreeRoot: "/repo/.octant/worktrees/child-a",
      verified: true,
    };

    expect(() =>
      assertAgentRunSandboxEqualOrNarrower({
        childWorkspace: { ...verifiedWorktree, verified: false },
      }),
    ).toThrow(/verified/i);

    expect(() =>
      assertAgentRunSandboxEqualOrNarrower({
        childWorkspace: {
          ...verifiedWorktree,
          worktreeRoot: "/repo",
        },
      }),
    ).toThrow(/parent checkout|isolated|narrower/i);

    expect(() =>
      assertAgentRunSandboxEqualOrNarrower({ childWorkspace: verifiedWorktree }),
    ).not.toThrow();

    expect(() =>
      createAgentRunFromRequest({
        runId: "11111111-1111-4111-8111-111111111111" as never,
        command: {
          kind: "request-agent-run",
          requestId: "22222222-2222-4222-8222-222222222222" as never,
          parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
          role: "implementation",
          task: "Implement the clamp helper.",
          creationPosture: "automatic",
          requestedAuthority: {
            filesystem: true,
            shell: true,
            git: false,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
          },
          routingReceipt: codeRouting,
          workspaceReceipt: { ...verifiedWorktree, verified: false },
        },
        parentAuthority: {
          ...parentAuthority,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
        },
        liveParentGrant: {
          ...parentAuthority,
          network: false,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
        },
        activeGlobal: 0,
        activeForParent: 0,
        confirmed: true,
        now: now as never,
      }),
    ).toThrow(/verified|invalid-workspace/i);
  });

  it("keeps mixed-vendor pool fallbacks inside the live grant clamp", () => {
    const liveParentGrant: AgentRunAuthority = {
      ...parentAuthority,
      shell: false,
      network: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    };
    const mixedVendorReceipt: AgentRunRoutingReceipt = {
      ...routingReceipt,
      selectedFallback: {
        providerInstanceId: "77777777-7777-4777-8777-777777777777" as never,
        modelId: "claude-x" as never,
        reason: "requested vendor unavailable",
      },
      poolRoute: poolRoute("fallback"),
    };

    expect(() =>
      createAgentRunFromRequest({
        runId: "11111111-1111-4111-8111-111111111111" as never,
        command: {
          kind: "request-agent-run",
          requestId: "22222222-2222-4222-8222-222222222222" as never,
          parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
          role: "research",
          task: "Summarize with a fallback vendor.",
          creationPosture: "automatic",
          requestedAuthority: {
            ...requestedAuthority,
            network: true,
            shell: true,
            executionPolicy: "approval-gated",
          },
          routingReceipt: mixedVendorReceipt,
          workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
        },
        parentAuthority,
        liveParentGrant,
        activeGlobal: 0,
        activeForParent: 0,
        confirmed: true,
        now: now as never,
      }),
    ).toThrow(/shell|network|execution policy|authority-widening/i);
  });

  it("enforces global and per-parent active capacity limits", () => {
    expect(() =>
      assertAgentRunCapacityAvailable({
        activeGlobal: AGENT_RUN_MAX_ACTIVE_GLOBAL,
        activeForParent: 0,
      }),
    ).toThrow(/Global active/);
    expect(() =>
      assertAgentRunCapacityAvailable({
        activeGlobal: 0,
        activeForParent: AGENT_RUN_MAX_ACTIVE_PER_PARENT,
      }),
    ).toThrow(/Per-parent active/);
  });

  it("rejects fallback selections that are identical or unreasoned", () => {
    expect(() =>
      validateFallbackSelection({
        ...routingReceipt,
        selectedFallback: {
          providerInstanceId: routingReceipt.selectedProviderInstanceId,
          modelId: routingReceipt.selectedModelId,
          reason: "same",
        },
      }),
    ).toThrow(AgentRunPolicyRejected);

    expect(() =>
      validateFallbackSelection({
        ...routingReceipt,
        selectedFallback: {
          providerInstanceId: "77777777-7777-4777-8777-777777777777" as never,
          modelId: "other-model" as never,
          reason: "   ",
        },
      }),
    ).toThrow(AgentRunPolicyRejected);
  });

  it("applies lifecycle transitions and forbids terminal auto-complete from queued", () => {
    const started = applyAgentRunLifecycleTransition(baseRun(), "starting", now as never, {
      expectedVersion: 1 as never,
    });
    expect(started.lifecycleStatus).toBe("starting");
    expect(started.version).toBe(2);

    const running = applyAgentRunLifecycleTransition(started, "running", now as never, {
      expectedVersion: 2 as never,
    });
    expect(running.lifecycleStatus).toBe("running");

    expect(() =>
      applyAgentRunLifecycleTransition(baseRun(), "completed", now as never, {
        expectedVersion: 1 as never,
        result: completedResult,
        resultText: completedResultText,
      }),
    ).toThrow(AgentRunPolicyRejected);

    const completed = applyAgentRunLifecycleTransition(running, "completed", now as never, {
      expectedVersion: 3 as never,
      result: completedResult,
      resultText: completedResultText,
    });
    expect(completed.resultAcknowledgement.required).toBe(true);
    expect(completed.resultAcknowledgement.acknowledged).toBe(false);
    expect(completed.result).toEqual(completedResult);
  });

  it("retries a failed child into queued and resumes an interrupted child into starting", () => {
    const failed = applyAgentRunLifecycleTransition(
      applyAgentRunLifecycleTransition(
        applyAgentRunLifecycleTransition(baseRun(), "starting", now as never, {
          expectedVersion: 1 as never,
        }),
        "running",
        now as never,
        { expectedVersion: 2 as never },
      ),
      "failed",
      now as never,
      { expectedVersion: 3 as never, recoveryReason: "provider-unavailable" },
    );
    const queued = applyAgentRunLifecycleTransition(failed, "queued", now as never, {
      expectedVersion: 4 as never,
    });
    expect(queued.lifecycleStatus).toBe("queued");

    const interrupted = applyAgentRunLifecycleTransition(
      applyAgentRunLifecycleTransition(baseRun(), "starting", now as never, {
        expectedVersion: 1 as never,
      }),
      "interrupted",
      now as never,
      { expectedVersion: 2 as never, recoveryReason: "provider-session-resumable" },
    );
    const resumed = applyAgentRunLifecycleTransition(interrupted, "starting", now as never, {
      expectedVersion: 3 as never,
    });
    expect(resumed.lifecycleStatus).toBe("starting");
  });

  it("refuses a completion whose result is missing, oversized, or references another run", () => {
    const running = applyAgentRunLifecycleTransition(
      applyAgentRunLifecycleTransition(baseRun(), "starting", now as never, {
        expectedVersion: 1 as never,
      }),
      "running",
      now as never,
      { expectedVersion: 2 as never },
    );

    expect(() =>
      applyAgentRunLifecycleTransition(running, "completed", now as never, {
        expectedVersion: 3 as never,
      }),
    ).toThrow(/reply the child produced/);

    // A result identity without the reply it stands for is refused just as a
    // missing one is: Completed still requires the reply the child produced.
    expect(() =>
      applyAgentRunLifecycleTransition(running, "completed", now as never, {
        expectedVersion: 3 as never,
        result: completedResult,
      }),
    ).toThrow(/reply the child produced/);

    expect(() =>
      applyAgentRunLifecycleTransition(running, "completed", now as never, {
        expectedVersion: 3 as never,
        result: completedResult,
        resultText: "x".repeat(MAX_AGENT_RUN_RESULT_CHARACTERS + 1),
      }),
    ).toThrow(/bounded result reply/);

    expect(() =>
      applyAgentRunLifecycleTransition(running, "completed", now as never, {
        expectedVersion: 3 as never,
        result: {
          ...completedResult,
          reference: agentRunResultReference("99999999-9999-4999-8999-999999999999" as never),
        },
        resultText: completedResultText,
      }),
    ).toThrow(/result reference of this run/);
  });

  it("requires acknowledgement only after completion and fails closed on replay", () => {
    const completed = applyAgentRunLifecycleTransition(
      applyAgentRunLifecycleTransition(
        applyAgentRunLifecycleTransition(baseRun(), "starting", now as never, {
          expectedVersion: 1 as never,
        }),
        "running",
        now as never,
        { expectedVersion: 2 as never },
      ),
      "completed",
      now as never,
      { expectedVersion: 3 as never, result: completedResult, resultText: completedResultText },
    );
    const acknowledged = acknowledgeAgentRunResult(completed, now as never, 4 as never);
    expect(acknowledged.resultAcknowledgement.acknowledged).toBe(true);
    expect(() => acknowledgeAgentRunResult(acknowledged, now as never, 5 as never)).toThrow(
      /already acknowledged/,
    );
  });

  it("creates a queued run from a valid request and rejects Off posture requests", () => {
    const run = createAgentRunFromRequest({
      runId: "11111111-1111-4111-8111-111111111111" as never,
      command: {
        kind: "request-agent-run",
        requestId: "22222222-2222-4222-8222-222222222222" as never,
        parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
        role: "research",
        task: "Summarize the design.",
        creationPosture: "automatic",
        requestedAuthority,
        routingReceipt,
        workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
      },
      parentAuthority,
      activeGlobal: 0,
      activeForParent: 0,
      confirmed: true,
      now: now as never,
    });
    expect(run.lifecycleStatus).toBe("queued");
    expect(run.authority.network).toBe(true);

    expect(() =>
      createAgentRunFromRequest({
        runId: "11111111-1111-4111-8111-111111111111" as never,
        command: {
          kind: "request-agent-run",
          requestId: "22222222-2222-4222-8222-222222222222" as never,
          parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
          role: "research",
          task: "Summarize the design.",
          creationPosture: "off",
          requestedAuthority,
          routingReceipt,
          workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
        },
        parentAuthority,
        activeGlobal: 0,
        activeForParent: 0,
        confirmed: true,
        now: now as never,
      }),
    ).toThrow(/Off/);
  });
});

describe("agentRun pool routing policy", () => {
  it("resolves the effective execution target through the recorded explicit fallback", () => {
    expect(effectiveAgentRunExecutionTarget(routingReceipt)).toEqual({
      providerInstanceId: routingReceipt.selectedProviderInstanceId,
      modelId: routingReceipt.selectedModelId,
    });
    expect(
      effectiveAgentRunExecutionTarget({
        ...routingReceipt,
        selectedFallback: recordedFallback,
        poolRoute: poolRoute("fallback"),
      }),
    ).toEqual({
      providerInstanceId: fallbackCandidate.providerInstanceId,
      modelId: fallbackCandidate.modelId,
    });
  });

  it("reports a waiting recovery reason only for waiting pool routes", () => {
    expect(agentRunPoolRouteWaitingReason(routingReceipt)).toBeUndefined();
    expect(
      agentRunPoolRouteWaitingReason({ ...routingReceipt, poolRoute: poolRoute("requested") }),
    ).toBeUndefined();
    expect(
      agentRunPoolRouteWaitingReason({ ...routingReceipt, poolRoute: poolRoute("waiting") }),
    ).toBe(AGENT_RUN_POOL_WAITING_REASON);
  });

  it("accepts consistent pool routes for requested, fallback, and waiting decisions", () => {
    expect(() =>
      validateAgentRunPoolRoute({ ...routingReceipt, poolRoute: poolRoute("requested") }),
    ).not.toThrow();
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        selectedFallback: recordedFallback,
        poolRoute: poolRoute("fallback"),
      }),
    ).not.toThrow();
    expect(() =>
      validateAgentRunPoolRoute({ ...routingReceipt, poolRoute: poolRoute("waiting") }),
    ).not.toThrow();
    expect(() => validateAgentRunPoolRoute(routingReceipt)).not.toThrow();
  });

  it("rejects pool routes re-scoped to another mode, host, or primary selection", () => {
    const requested = poolRoute("requested");
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        poolRoute: {
          ...requested,
          decision: { ...requested.decision, mode: "work" },
        } as never,
      }),
    ).toThrow(AgentRunPolicyRejected);
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        poolRoute: {
          ...requested,
          decision: { ...requested.decision, activeHostId: "other-host" },
        } as never,
      }),
    ).toThrow(AgentRunPolicyRejected);
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        selectedModelId: "some-other-model" as never,
        poolRoute: requested,
      }),
    ).toThrow(AgentRunPolicyRejected);
  });

  it("rejects a pool fallback route that does not surface its explicit fallback", () => {
    expect(() =>
      validateAgentRunPoolRoute({ ...routingReceipt, poolRoute: poolRoute("fallback") }),
    ).toThrow(AgentRunPolicyRejected);
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        selectedFallback: { ...recordedFallback, modelId: "a-different-model" as never },
        poolRoute: poolRoute("fallback"),
      }),
    ).toThrow(AgentRunPolicyRejected);
  });

  it("rejects requested and waiting pool routes that also record a fallback", () => {
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        selectedFallback: recordedFallback,
        poolRoute: poolRoute("requested"),
      }),
    ).toThrow(AgentRunPolicyRejected);
    expect(() =>
      validateAgentRunPoolRoute({
        ...routingReceipt,
        selectedFallback: recordedFallback,
        poolRoute: poolRoute("waiting"),
      }),
    ).toThrow(AgentRunPolicyRejected);
  });

  it("admits a pool-routed request and rejects an inconsistent pool route at admission", () => {
    const command = (receipt: AgentRunRoutingReceipt) =>
      ({
        kind: "request-agent-run",
        requestId: "22222222-2222-4222-8222-222222222222",
        parentThreadId: "33333333-3333-4333-8333-333333333333",
        role: "research",
        task: "Summarize the design.",
        creationPosture: "automatic",
        requestedAuthority,
        routingReceipt: receipt,
        workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
      }) as never;
    const admitted = createAgentRunFromRequest({
      runId: "11111111-1111-4111-8111-111111111111" as never,
      command: command({ ...routingReceipt, poolRoute: poolRoute("requested") }),
      parentAuthority,
      activeGlobal: 0,
      activeForParent: 0,
      confirmed: true,
      now: now as never,
    });
    expect(admitted.lifecycleStatus).toBe("queued");
    expect(admitted.routingReceipt.poolRoute?.decision.kind).toBe("selected");

    expect(() =>
      createAgentRunFromRequest({
        runId: "11111111-1111-4111-8111-111111111111" as never,
        command: command({ ...routingReceipt, poolRoute: poolRoute("fallback") }),
        parentAuthority,
        activeGlobal: 0,
        activeForParent: 0,
        confirmed: true,
        now: now as never,
      }),
    ).toThrow(AgentRunPolicyRejected);
  });
});

describe("completed child follow-ups", () => {
  it("starts a new result generation only for an explicit completed-child follow-up", () => {
    const completed = baseRun({
      lifecycleStatus: "completed",
      result: completedResult,
      resultDelivery: { outcome: "delivered", settledAt: now as never },
      resultAcknowledgement: { required: true, acknowledged: true, acknowledgedAt: now as never },
    });
    const command = {
      kind: "resume-agent-run" as const,
      runId: completed.id,
      expectedVersion: completed.version,
    };
    expect(() => evaluateAgentRunCommand(completed, command, now as never)).toThrow();
    const next = evaluateAgentRunCommand(
      completed,
      { ...command, message: "Expand the answer." },
      now as never,
    );
    expect(next).toMatchObject({
      id: completed.id,
      generation: 2,
      lifecycleStatus: "starting",
      version: 2,
      resultAcknowledgement: { required: false, acknowledged: false },
    });
    expect(next.result).toBeUndefined();
    expect(next.resultDelivery).toBeUndefined();
    expect(completed.result).toEqual(completedResult);
    expect(() =>
      evaluateAgentRunCommand(
        { ...completed, lifecycleStatus: "cancelled" },
        { ...command, message: "Continue" },
        now as never,
      ),
    ).toThrow();
    expect(() =>
      evaluateAgentRunCommand(completed, { ...command, kind: "start-agent-run" }, now as never),
    ).toThrow();
  });

  it("keeps an undelivered completed result until the parent receives or collects it", () => {
    for (const outcome of [undefined, "failed", "invalidated"] as const) {
      const completed = baseRun({
        lifecycleStatus: "completed",
        result: completedResult,
        ...(outcome === undefined ? {} : { resultDelivery: { outcome, settledAt: now as never } }),
      });
      const before = structuredClone(completed);
      expect(() =>
        evaluateAgentRunCommand(
          completed,
          {
            kind: "resume-agent-run",
            runId: completed.id,
            expectedVersion: completed.version,
            message: "Continue",
          },
          now as never,
        ),
      ).toThrow(
        "Collect the current result or wait for delivery to the parent before following up.",
      );
      expect(completed).toEqual(before);
    }
    for (const outcome of ["delivered", "consumed"] as const) {
      const completed = baseRun({ lifecycleStatus: "completed", result: completedResult });
      const settled = evaluateAgentRunCommand(
        completed,
        {
          kind: "settle-agent-run-result-delivery",
          runId: completed.id,
          expectedVersion: completed.version,
          outcome,
          generation: 1,
        },
        now as never,
      );
      expect(
        evaluateAgentRunCommand(
          settled,
          {
            kind: "resume-agent-run",
            runId: settled.id,
            expectedVersion: settled.version,
            message: "Continue",
          },
          now as never,
        ),
      ).toMatchObject({ generation: 2, lifecycleStatus: "starting" });
    }
  });

  it("only replaces an unsuccessful delivery with explicit consumption of the current generation", () => {
    for (const previousOutcome of ["failed", "invalidated", "delivered", "consumed"] as const) {
      const completed = baseRun({
        generation: 2,
        lifecycleStatus: "completed",
        result: completedResult,
        resultDelivery: { outcome: previousOutcome, settledAt: now as never },
      });
      const before = structuredClone(completed);
      for (const outcome of ["failed", "invalidated", "delivered", "consumed"] as const) {
        const command = {
          kind: "settle-agent-run-result-delivery" as const,
          runId: completed.id,
          expectedVersion: completed.version,
          generation: 2,
          outcome,
        };
        if (
          outcome === "consumed" &&
          (previousOutcome === "failed" || previousOutcome === "invalidated")
        ) {
          const consumed = evaluateAgentRunCommand(completed, command, now as never);
          expect(consumed).toMatchObject({
            generation: 2,
            version: completed.version + 1,
            resultDelivery: { outcome: "consumed" },
          });
          expect(() =>
            evaluateAgentRunCommand(
              consumed,
              {
                ...command,
                expectedVersion: consumed.version,
              },
              now as never,
            ),
          ).toThrow("already settled");
        } else {
          expect(() => evaluateAgentRunCommand(completed, command, now as never)).toThrow(
            "already settled",
          );
        }
      }
      for (const generation of [undefined, 1]) {
        expect(() =>
          evaluateAgentRunCommand(
            completed,
            {
              kind: "settle-agent-run-result-delivery",
              runId: completed.id,
              expectedVersion: completed.version,
              ...(generation === undefined ? {} : { generation }),
              outcome: "consumed",
            },
            now as never,
          ),
        ).toThrow("different child result generation");
      }
      expect(completed).toEqual(before);
    }
  });

  it("keeps each result identity distinct and refuses settlement for a previous generation", () => {
    const current = baseRun({ generation: 2, lifecycleStatus: "running" });
    expect(() =>
      applyAgentRunLifecycleTransition(current, "completed", now as never, {
        expectedVersion: current.version,
        result: completedResult,
        resultText: "new reply",
      }),
    ).toThrow();
    const completed = applyAgentRunLifecycleTransition(current, "completed", now as never, {
      expectedVersion: current.version,
      result: { reference: agentRunResultReference(current.id, 2), truncated: false },
      resultText: "new reply",
    });
    expect(completed.result?.reference).not.toBe(completedResult.reference);
    const command = {
      kind: "settle-agent-run-result-delivery" as const,
      runId: completed.id,
      expectedVersion: completed.version,
      outcome: "delivered" as const,
    };
    expect(() => evaluateAgentRunCommand(completed, command, now as never)).toThrow();
    expect(() =>
      evaluateAgentRunCommand(completed, { ...command, generation: 1 }, now as never),
    ).toThrow();
    expect(
      evaluateAgentRunCommand(completed, { ...command, generation: 2 }, now as never).resultDelivery
        ?.outcome,
    ).toBe("delivered");
  });
});

describe("a helper started at a level up to its parent's", () => {
  const grantAt = (executionPolicy: AgentRunAuthority["executionPolicy"]): AgentRunAuthority => ({
    ...parentAuthority,
    executionPolicy,
  });

  it("starts a helper in Plan under a Full access parent, with no shell, Git or network", () => {
    expect(
      narrowAgentRunGrant({ grant: grantAt("full-access"), level: "plan", parentReviewed: false }),
    ).toEqual({
      status: "narrowed",
      authority: {
        ...grantAt("full-access"),
        shell: false,
        git: false,
        network: false,
        executionPolicy: "plan",
      },
    });
  });

  it("refuses a helper level above its parent's", () => {
    expect(
      narrowAgentRunGrant({
        grant: grantAt("approval-gated"),
        level: "auto-accept-edits",
        parentReviewed: false,
      }),
    ).toEqual({ status: "refused", reason: "level-above-parent" });
    expect(
      narrowAgentRunGrant({ grant: grantAt("approval-gated"), level: "auto", parentReviewed: true })
        .status,
    ).toBe("narrowed");
    expect(
      narrowAgentRunGrant({
        grant: grantAt("approval-gated"),
        level: "full-access",
        parentReviewed: true,
      }),
    ).toEqual({ status: "refused", reason: "level-above-parent" });
    expect(
      narrowAgentRunGrant({
        grant: grantAt("plan"),
        level: "approval-gated",
        parentReviewed: false,
      }),
    ).toEqual({ status: "refused", reason: "level-above-parent" });
  });

  it("keeps the parent's reviewer for a helper started at approval-gated under Auto", () => {
    // Only the execution policy narrows; the reviewer is the parent's, read when the helper asks.
    expect(
      narrowAgentRunGrant({
        grant: grantAt("approval-gated"),
        level: "approval-gated",
        parentReviewed: true,
      }),
    ).toEqual({ status: "narrowed", authority: grantAt("approval-gated") });
  });

  it("starts a helper at Full access under a Full access parent", () => {
    expect(
      narrowAgentRunGrant({
        grant: grantAt("full-access"),
        level: "full-access",
        parentReviewed: false,
      }),
    ).toEqual({ status: "narrowed", authority: grantAt("full-access") });
  });

  it("starts a helper at Auto under an Auto parent with the parent's reviewer", () => {
    expect(
      narrowAgentRunGrant({
        grant: grantAt("approval-gated"),
        level: "auto",
        parentReviewed: true,
      }),
    ).toEqual({ status: "narrowed", authority: grantAt("approval-gated") });
  });

  it("starts a helper at Accept edits under a Full access parent", () => {
    expect(
      narrowAgentRunGrant({
        grant: grantAt("full-access"),
        level: "auto-accept-edits",
        parentReviewed: false,
      }),
    ).toEqual({ status: "narrowed", authority: grantAt("auto-accept-edits") });
  });

  it("never gives a helper more than its parent holds, at any level", () => {
    const fullCeiling: AgentRunAuthority = { ...grantAt("full-access"), subagents: true };
    for (const executionPolicy of [
      "plan",
      "approval-gated",
      "auto-accept-edits",
      "full-access",
    ] as const) {
      for (const parentReviewed of [false, true]) {
        for (const level of AGENT_RUN_HELPER_LEVELS) {
          for (const reviewer of [undefined, "octant-shield"] as const) {
            const grant = { ...grantAt(executionPolicy), git: false };
            const narrowed = narrowAgentRunGrant({
              grant,
              level,
              parentReviewed,
              ...(reviewer === undefined ? {} : { reviewer }),
            });
            if (narrowed.status !== "narrowed") continue;
            const helper = narrowed.authority;
            // Ask first answered by a reviewer is Auto, which ranks below Full access.
            const parentRank =
              parentReviewed && executionPolicy === "approval-gated"
                ? agentRunExecutionRank({ ...grant, reviewer: "octant-shield" })
                : agentRunExecutionRank(grant);
            expect(agentRunExecutionRank(helper)).toBeLessThanOrEqual(parentRank);
            for (const key of ["filesystem", "shell", "git", "network", "tools"] as const) {
              if (helper[key]) expect(grant[key]).toBe(true);
            }
            // The rechecks a running helper meets hold it to the same grant.
            expect(
              clampAgentRunAuthority({
                parentAuthority: fullCeiling,
                liveParentGrant: agentRunHelperCeiling({ grant, parentReviewed, helper }),
                requestedAuthority: helper,
              }),
            ).toEqual(helper);
          }
        }
      }
    }
  });

  it("refuses a helper its recorded reviewer answers for once its parent ranks below Auto", () => {
    const atAuto = narrowAgentRunGrant({
      grant: grantAt("full-access"),
      level: "auto",
      parentReviewed: false,
      reviewer: "octant-shield",
    });
    if (atAuto.status !== "narrowed") throw new Error("The helper should start.");
    // A parent lowered to Auto still ranks it, with the reviewer it recorded.
    expect(
      clampAgentRunAuthority({
        parentAuthority: grantAt("full-access"),
        liveParentGrant: agentRunHelperCeiling({
          grant: grantAt("approval-gated"),
          parentReviewed: true,
          helper: atAuto.authority,
        }),
        requestedAuthority: atAuto.authority,
      }),
    ).toEqual(atAuto.authority);
    for (const helper of [atAuto.authority]) {
      for (const lowered of [
        { grant: grantAt("approval-gated"), parentReviewed: false },
        { grant: grantAt("auto-accept-edits"), parentReviewed: false },
        { grant: grantAt("plan"), parentReviewed: true },
      ]) {
        expect(() =>
          clampAgentRunAuthority({
            parentAuthority: grantAt("full-access"),
            liveParentGrant: agentRunHelperCeiling({ ...lowered, helper }),
            requestedAuthority: helper,
          }),
        ).toThrow(AgentRunPolicyRejected);
      }
    }
  });

  it("starts Accept edits under an Auto parent with no reviewer of its own", () => {
    for (const reviewer of [undefined, "octant-shield"] as const) {
      const started = narrowAgentRunGrant({
        grant: grantAt("approval-gated"),
        level: "auto-accept-edits",
        parentReviewed: true,
        ...(reviewer === undefined ? {} : { reviewer }),
      });
      expect(started).toEqual({ status: "narrowed", authority: grantAt("auto-accept-edits") });
      if (started.status !== "narrowed") return;
      // Resumed under the same Auto parent, it still fits.
      expect(
        clampAgentRunAuthority({
          parentAuthority: grantAt("full-access"),
          liveParentGrant: agentRunHelperCeiling({
            grant: grantAt("approval-gated"),
            parentReviewed: true,
            helper: started.authority,
          }),
          requestedAuthority: started.authority,
        }),
      ).toEqual(started.authority);
    }
  });

  it("keeps a helper at Auto under an Auto parent as the parent's own grant, following it down", () => {
    const started = narrowAgentRunGrant({
      grant: grantAt("approval-gated"),
      level: "auto",
      parentReviewed: true,
      reviewer: "octant-shield",
    });
    // No reviewer of its own: the parent's reviewer answers while the parent is at Auto.
    expect(started).toEqual({ status: "narrowed", authority: grantAt("approval-gated") });
    if (started.status !== "narrowed") return;
    // The parent drops to Ask first: the helper is not stopped; its person answers.
    expect(
      clampAgentRunAuthority({
        parentAuthority: grantAt("full-access"),
        liveParentGrant: agentRunHelperCeiling({
          grant: grantAt("approval-gated"),
          parentReviewed: false,
          helper: started.authority,
        }),
        requestedAuthority: started.authority,
      }),
    ).toEqual(started.authority);
  });

  it("starts a helper at Auto under a Full access parent only with a reviewer it records", () => {
    expect(
      narrowAgentRunGrant({ grant: grantAt("full-access"), level: "auto", parentReviewed: false }),
    ).toEqual({ status: "refused", reason: "reviewer-unavailable" });
    expect(
      narrowAgentRunGrant({
        grant: grantAt("full-access"),
        level: "auto",
        parentReviewed: false,
        reviewer: "octant-shield",
      }),
    ).toEqual({
      status: "narrowed",
      authority: { ...grantAt("approval-gated"), reviewer: "octant-shield" },
    });
  });

  it("records no reviewer on a helper at Ask first, Plan, or Full access", () => {
    for (const level of ["plan", "approval-gated", "full-access"] as const) {
      const narrowed = narrowAgentRunGrant({
        grant: grantAt("full-access"),
        level,
        parentReviewed: false,
        reviewer: "octant-shield",
      });
      if (narrowed.status !== "narrowed") throw new Error(narrowed.reason);
      expect(narrowed.authority.reviewer).toBeUndefined();
    }
  });

  it("keeps the narrower level when the helper is resumed", () => {
    const narrowed = narrowAgentRunGrant({
      grant: grantAt("full-access"),
      level: "plan",
      parentReviewed: false,
    });
    if (narrowed.status !== "narrowed") throw new Error(narrowed.reason);
    // A resume clamps the recorded authority to the parent's live grant, which never widens it.
    expect(
      clampAgentRunAuthority({
        parentAuthority: grantAt("full-access"),
        liveParentGrant: grantAt("full-access"),
        requestedAuthority: narrowed.authority,
      }),
    ).toMatchObject({ executionPolicy: "plan", shell: false, git: false, network: false });
  });
});
