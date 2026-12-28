import { randomUUID } from "node:crypto";
import { collectAgentRunResult } from "./agentRunDelegation";
import { readAgentRunResultText } from "../persistence/agentRunContentStore";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_RUN_CAPACITY_WAITING_REASON,
  AGENT_RUN_DEPENDENCY_WAITING_REASON,
  AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS,
  AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
} from "@octant/domain";
import { Effect, Schema } from "effect";
import {
  AgentRunRequested,
  AgentRunResultDeliverySettled,
  AgentRunResultAcknowledged,
  AgentRunStatusChanged,
  MAX_AGENT_RUN_RESULT_CHARACTERS,
  decodeAgentRunId,
  decodeAggregateVersion,
  SPEND_CEILING_EVENT_NAMES,
  decodeAgentRunParentThreadId,
  decodeAgentRunRequestId,
  decodeCapacityReservationId,
  decodeContextSubjectRef,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeNativeHarnessSlotCandidate,
  type AgentRunAuthority,
  type AgentRunCommand,
  type AgentRun,
  type AgentRunId,
  type AgentRunRoutingReceipt,
  type AgentRunWorkspaceReceipt,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { registerNativeHarnessEvents } from "../harness/nativeHarnessEvents";
import { NativeHarnessSessionStore } from "../harness/nativeHarnessSessionStore";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  AGENT_RUN_REQUESTED,
  AGENT_RUN_RESULT_DELIVERY_SETTLED,
  AGENT_RUN_RESULT_ACKNOWLEDGED,
  AGENT_RUN_STATUS_CHANGED,
  AgentRunEventStore,
} from "./agentRunEventStore";
import { AgentRunPersistenceService } from "./agentRunPersistenceService";
import { AgentRunProjection } from "./agentRunProjection";
import {
  AgentRunOrchestrationError,
  AgentRunOrchestrationService,
  type AgentRunParentAuthorityPort,
  type AgentRunWorkBindingPort,
  type AgentRunParentSessionPort,
  type AgentRunProcessSupervisorPort,
  createInMemoryCapacityPort,
} from "./agentRunOrchestrationService";
import { AgentRunProcessSupervisor } from "./agentRunProcessSupervisor";
import { AgentRunDependencyScheduler } from "./agentRunDependencyScheduler";
import { AgentRunProviderSlotScheduler } from "./agentRunProviderSlotScheduler";
import { createAgentsManagedTools } from "./agentRunManagedTools";
import {
  currentParentAuthorityForWaiter,
  type AgentRunParentThreadFacts,
} from "./agentRunWaiterAuthority";
import { AgentRunSessionError, type AgentRunSessionOutcome } from "./agentRunSessionPort";
import { AgentRunSessionSupervisor } from "./agentRunSessionSupervisor";
import { createAgentRunSessionRuntime } from "./agentRunSessionRuntime";
import {
  makeProviderCapacityScheduler,
  makeUnobservedProviderCapacityFacts,
} from "../context/contextRuntime";
import { unavailableProviderServiceLimits } from "@octant/provider-sdk/context-facts";
import { SpendCeilingService } from "../spendCeilingService";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";

const directories: string[] = [];
const now = "2026-08-01T14:00:00.000Z";
afterEach(() => {
  while (directories.length) {
    const directory = directories.pop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});

const ids = {
  run: decodeAgentRunId("11111111-1111-4111-8111-111111111111"),
  child: decodeAgentRunId("12121212-1212-4121-8121-121212121212"),
  request: decodeAgentRunRequestId("22222222-2222-4222-8222-222222222222"),
  requestChild: decodeAgentRunRequestId("23232323-2323-4232-8232-232323232323"),
  thread: decodeAgentRunParentThreadId("33333333-3333-4333-8333-333333333333"),
  provider: "55555555-5555-4555-8555-555555555555",
  providerB: "56565656-5656-4565-8565-565656565656",
  snapshot: "66666666-6666-4666-8666-666666666666",
  actor: "77777777-7777-4777-8777-777777777777",
  project: "88888888-8888-4888-8888-888888888888",
};

const actor = Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: ids.actor });
const otherThread = decodeAgentRunParentThreadId("34343434-3434-4343-8343-343434343434");

const authority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: true,
  tools: true,
  subagents: true,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

const everythingTheParentMayGrant: AgentRunAuthority = {
  filesystem: true,
  shell: true,
  git: true,
  network: true,
  tools: true,
  subagents: true,
  executionPolicy: "full-access",
  permissionPersistence: "project-default",
};

const routing: AgentRunRoutingReceipt = {
  executionResolution: {
    providerInstanceId: ids.provider as never,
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
      subagents: true,
    },
    source: "project-default",
    fallbackChain: ["project-default"],
    downgradeReasons: [],
  },
  selectedExecutionKind: "octant-managed",
  attemptedExecutionKind: "provider-native",
  selectedProviderInstanceId: ids.provider as never,
  selectedModelId: "gpt-4o" as never,
  fallbackCandidates: [],
  capabilityDegradations: [],
  contextSnapshotId: ids.snapshot as never,
  effectiveAuthorityDigest: "digest",
  usageQuality: "provider-reported",
  hostId: "local" as never,
  mode: "chat",
};

function requestCommand(
  requestId = ids.request,
  workspace: AgentRunWorkspaceReceipt = { kind: "chat-virtual", mode: "chat" },
  parentRunId?: typeof ids.run,
  routingReceipt: AgentRunRoutingReceipt = routing,
): Extract<AgentRunCommand, { kind: "request-agent-run" }> {
  return {
    kind: "request-agent-run",
    requestId,
    parentThreadId: ids.thread,
    ...(parentRunId === undefined ? {} : { parentRunId }),
    role: "research",
    task: "Investigate",
    creationPosture: "automatic",
    requestedAuthority: authority,
    routingReceipt,
    workspaceReceipt: workspace,
  };
}

const poolRequestedCandidate = {
  hostId: "local",
  providerInstanceId: ids.provider,
  modelId: "gpt-4o",
} as never;
const poolFallbackCandidate = {
  hostId: "local",
  providerInstanceId: ids.providerB,
  modelId: "claude-x",
} as never;
const poolFixture = {
  candidates: [poolRequestedCandidate, poolFallbackCandidate],
  mixedVendorEnabled: true,
  fallbackAllowed: true,
  higherCostFallbackAllowed: true,
};

function poolRoutedReceipt(decision: "requested" | "fallback" | "waiting"): AgentRunRoutingReceipt {
  const shared = {
    request: {
      pool: poolFixture,
      requestedCandidate: poolRequestedCandidate,
      requiredCapabilities: [],
    },
    mode: "chat" as const,
    activeHostId: "local" as never,
    parentCandidate: poolRequestedCandidate,
  };
  const poolRoute =
    decision === "waiting"
      ? {
          decision: {
            kind: "waiting" as const,
            ...shared,
            eligibility: [
              {
                candidate: poolRequestedCandidate,
                eligible: false,
                reasons: ["model-unavailable" as const],
              },
              {
                candidate: poolFallbackCandidate,
                eligible: false,
                reasons: ["provider-not-ready" as const],
              },
            ],
            reason: "no-eligible-candidate" as const,
            message: "No selected model is currently eligible.",
          },
          decidedAt: now as never,
        }
      : {
          decision: {
            kind: "selected" as const,
            ...shared,
            eligibility:
              decision === "requested"
                ? [
                    { candidate: poolRequestedCandidate, eligible: true, reasons: [] },
                    { candidate: poolFallbackCandidate, eligible: true, reasons: [] },
                  ]
                : [
                    {
                      candidate: poolRequestedCandidate,
                      eligible: false,
                      reasons: ["model-unavailable" as const],
                    },
                    { candidate: poolFallbackCandidate, eligible: true, reasons: [] },
                  ],
            selectedCandidate:
              decision === "requested" ? poolRequestedCandidate : poolFallbackCandidate,
            selectionKind: decision,
            reason:
              decision === "requested"
                ? "The requested model is selected and eligible for this execution unit."
                : "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
          },
          decidedAt: now as never,
        };
  return {
    ...routing,
    ...(decision === "fallback"
      ? {
          selectedFallback: {
            providerInstanceId: ids.providerB as never,
            modelId: "claude-x" as never,
            reason:
              "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
          },
        }
      : {}),
    poolRoute: poolRoute as never,
  };
}

function createHarness(
  capacity = createInMemoryCapacityPort(),
  withProcesses = true,
  processOverride?: AgentRunProcessSupervisorPort,
  parentSessions?: AgentRunParentSessionPort,
  parentAuthority?: AgentRunParentAuthorityPort,
  workBinding?: AgentRunWorkBindingPort,
  providerSlotWaitLimitMs?: () => number,
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-agentrun-orch-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3")) as SqliteConnection;
  applyMigrations(connection, MIGRATIONS, () => now);
  const registry = registerNativeHarnessEvents(
    new EventRegistry()
      .register(AGENT_RUN_RESULT_DELIVERY_SETTLED, 1, AgentRunResultDeliverySettled)
      .register(AGENT_RUN_REQUESTED, 1, AgentRunRequested)
      .register(AGENT_RUN_STATUS_CHANGED, 1, AgentRunStatusChanged)
      .register(AGENT_RUN_RESULT_ACKNOWLEDGED, 1, AgentRunResultAcknowledged),
  );
  const projections = new ProjectionRegistry().register(new AggregateHeadsProjection());
  const journal = new Journal({ connection, registry, projections, clock: () => now });
  let n = 0;
  const uuid = () => {
    n += 1;
    return n === 1
      ? ids.run
      : n === 2
        ? ids.child
        : `aaaaaaaa-aaaa-4aaa-8aaa-${n.toString(16).padStart(12, "0")}`;
  };
  const store = new AgentRunEventStore({ journal, uuid, actor });
  const projection = new AgentRunProjection();
  const persistence = new AgentRunPersistenceService({
    store,
    projection,
    uuid,
    clock: () => now,
    connection,
  });
  const worktree = {
    isVerifiedIsolation: (workspace: { verified: boolean }) => workspace.verified,
    isParentCheckout: (workspace: { checkoutRoot: string; worktreeRoot: string }) =>
      workspace.checkoutRoot === workspace.worktreeRoot,
  };
  const approvals = { isCurrent: () => true };
  const processes =
    processOverride ??
    (withProcesses
      ? ({
          start: (_run) => undefined,
          stop: async (_runId): Promise<void> => undefined,
        } satisfies AgentRunProcessSupervisorPort)
      : undefined);
  const orchestration = new AgentRunOrchestrationService({
    persistence,
    capacity,
    worktree,
    approvals,
    ...(processes === undefined ? {} : { processes }),
    ...(parentSessions === undefined ? {} : { parentSessions }),
    ...(workBinding === undefined ? {} : { workBinding }),
    ...(providerSlotWaitLimitMs === undefined ? {} : { providerSlotWaitLimitMs }),
    // Most tests are not about the parent's grant, so by default it covers
    // whatever the child was admitted with.
    parentAuthority: parentAuthority ?? { current: () => everythingTheParentMayGrant },
  });
  return { orchestration, persistence, capacity, approvals, store, connection, journal };
}

describe("AgentRunOrchestrationService", () => {
  it("admits a chat child, reserves capacity, and starts after live authority recheck", () => {
    const { orchestration } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    const started = orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(started.kind).toBe("run-updated");
    if (started.kind !== "run-updated") return;
    expect(started.run.lifecycleStatus).toBe("starting");
  });

  it("admits when live authority is narrower than the mode ceiling and clamps the child to it", () => {
    const { orchestration, persistence } = createHarness();
    const modeCeiling = {
      ...authority,
      filesystem: true,
      shell: true,
      git: true,
      network: true,
      executionPolicy: "approval-gated" as const,
    };
    const liveAuthority = {
      ...authority,
      filesystem: true,
      shell: false,
      git: false,
      network: false,
      executionPolicy: "plan" as const,
      permissionPersistence: "current-session" as const,
    };
    const admitted = orchestration.admit({
      command: {
        ...requestCommand(),
        requestedAuthority: {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: true,
          subagents: false,
          executionPolicy: "plan",
          permissionPersistence: "current-session",
        },
      },
      parentAuthority: modeCeiling,
      confirmed: true,
      liveAuthority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    expect(admitted.run.authority.shell).toBe(false);
    expect(admitted.run.authority.executionPolicy).toBe("plan");
    expect(persistence.getById(admitted.run.id)?.authority.network).toBe(false);
  });

  it("rejects admission when live authority claims wider rights than the parent ceiling", () => {
    const { orchestration } = createHarness();
    expect(() =>
      orchestration.admit({
        command: requestCommand(),
        parentAuthority: {
          ...authority,
          shell: false,
          executionPolicy: "plan",
        },
        confirmed: true,
        liveAuthority: {
          ...authority,
          shell: true,
          executionPolicy: "approval-gated",
        },
      }),
    ).toThrow(/drift|wider/i);
  });

  it("rejects admission when managed child execution is unsupported", () => {
    const { orchestration } = createHarness(createInMemoryCapacityPort(), false);

    expect(() =>
      orchestration.admit({
        command: requestCommand(),
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      }),
    ).toThrow(/execution.*unsupported|execution.*unavailable|supervisor/i);
  });

  it("denies code execution in the parent checkout and unverified worktrees", () => {
    const { orchestration } = createHarness();
    expect(() =>
      orchestration.admit({
        command: requestCommand(ids.request, {
          kind: "code-worktree",
          mode: "code",
          projectId: ids.project as never,
          checkoutRoot: "/repo",
          worktreeRoot: "/repo",
          verified: true,
        }),
        parentAuthority: {
          ...authority,
          filesystem: true,
          shell: true,
          git: true,
          executionPolicy: "approval-gated",
        },
        confirmed: true,
        liveAuthority: {
          ...authority,
          filesystem: true,
          shell: true,
          git: true,
          executionPolicy: "approval-gated",
        },
      }),
    ).toThrow(/parent checkout/i);

    expect(() =>
      orchestration.admit({
        command: requestCommand(ids.requestChild, {
          kind: "code-worktree",
          mode: "code",
          projectId: ids.project as never,
          checkoutRoot: "/repo",
          worktreeRoot: "/repo/.oo/wt",
          verified: false,
        }),
        parentAuthority: {
          ...authority,
          filesystem: true,
          shell: true,
          git: true,
          executionPolicy: "approval-gated",
        },
        confirmed: true,
        liveAuthority: {
          ...authority,
          filesystem: true,
          shell: true,
          git: true,
          executionPolicy: "approval-gated",
        },
      }),
    ).toThrow(AgentRunOrchestrationError);
  });

  it("durably waits when capacity is saturated, including on an idempotent retry", () => {
    const capacity = createInMemoryCapacityPort(() => ({ perThread: 4, onHost: 4 }));
    // saturate the app's four slots with another thread's runs
    for (let i = 0; i < 4; i += 1) {
      capacity.tryReserve({
        runId: ids.run,
        providerInstanceId: ids.provider,
        parentThreadId: otherThread,
      });
    }
    const reserve = vi.spyOn(capacity, "tryReserve");
    const { orchestration, persistence } = createHarness(capacity);
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-updated");
    if (admitted.kind !== "run-updated") return;
    expect(admitted.run.lifecycleStatus).toBe("waiting");
    expect(admitted.run.recoveryReason).toMatch(/capacity/i);
    expect(orchestration.startsWithoutPerson(admitted.run)).toBe(true);
    expect(persistence.getById(admitted.run.id)).toMatchObject({
      lifecycleStatus: "waiting",
      recoveryReason: "provider-capacity-saturated",
    });

    const retry = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(retry).toMatchObject({ kind: "run-accepted", run: { lifecycleStatus: "waiting" } });
    expect(reserve).toHaveBeenCalledOnce();
  });

  it("fills recovered helper capacity without waiting for the first helper to finish", () => {
    let ceiling = 0;
    const capacity = createInMemoryCapacityPort(() => ({ perThread: ceiling, onHost: ceiling }));
    const start = vi.fn();
    const { orchestration } = createHarness(capacity, true, { start, stop: async () => undefined });
    for (const requestId of [ids.request, ids.requestChild]) {
      expect(
        orchestration.admit({
          command: requestCommand(requestId),
          parentAuthority: authority,
          confirmed: true,
          liveAuthority: authority,
        }),
      ).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "waiting" } });
    }
    ceiling = 4;
    orchestration.retryResourceWaiters();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("reserves and starts the next capacity waiter when a reservation is released", () => {
    const capacity = createInMemoryCapacityPort(() => ({ perThread: 4, onHost: 4 }));
    const starts: string[] = [];
    const { orchestration, persistence } = createHarness(capacity, true, {
      start: (run) => {
        starts.push(String(run.id));
      },
      stop: async () => undefined,
    });
    const occupyingRun = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(occupyingRun.kind).toBe("run-accepted");
    if (occupyingRun.kind !== "run-accepted") return;

    // Fill the remaining shared provider slots. The subsequent child is
    // admitted durably but waits for capacity rather than being discarded.
    for (let i = 0; i < 3; i += 1) {
      capacity.tryReserve({
        runId: decodeAgentRunId(`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${i}`),
        providerInstanceId: ids.provider,
        parentThreadId: otherThread,
      });
    }
    const waitingRun = orchestration.admit({
      command: requestCommand(ids.requestChild),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(waitingRun).toMatchObject({
      kind: "run-updated",
      run: { lifecycleStatus: "waiting", recoveryReason: "provider-capacity-saturated" },
    });
    if (waitingRun.kind !== "run-updated") return;

    orchestration.onProcessDeath(occupyingRun.run.id, occupyingRun.run.version);

    expect(persistence.getById(waitingRun.run.id)?.lifecycleStatus).toBe("starting");
    expect(persistence.getById(waitingRun.run.id)).not.toHaveProperty("recoveryReason");
    expect(starts).toEqual([String(waitingRun.run.id)]);
  });

  it("cancels leaf-first for a subtree", async () => {
    const { orchestration, persistence } = createHarness();
    const parent = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(parent.kind).toBe("run-accepted");
    if (parent.kind !== "run-accepted") return;
    const child = orchestration.admit({
      command: requestCommand(
        ids.requestChild,
        { kind: "chat-virtual", mode: "chat" },
        parent.run.id,
      ),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(child.kind).toBe("run-accepted");
    if (child.kind !== "run-accepted") return;

    const results = await orchestration.cancelLeafFirst({ runId: parent.run.id, scope: "subtree" });
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(persistence.getById(child.run.id)?.lifecycleStatus).toBe("cancelled");
    expect(persistence.getById(parent.run.id)?.lifecycleStatus).toBe("cancelled");
    // child cancelled before parent in result order
    const statuses = results
      .filter((result) => result.kind === "run-updated")
      .map((result) => (result.kind === "run-updated" ? result.run.id : null));
    expect(statuses.indexOf(child.run.id)).toBeLessThan(statuses.indexOf(parent.run.id));
  });

  it("persists the final review returned while leaf-first cancellation stops a child", async () => {
    const review = {
      capturedAt: now as never,
      baseTree: "a".repeat(40),
      resultTree: "b".repeat(40),
      diff: "final cancelled changes",
      changedPaths: ["file.txt"],
      truncated: false,
    };
    const { orchestration, persistence } = createHarness(undefined, true, {
      start: () => undefined,
      stop: async (runId) => {
        orchestration.onSessionSettled({
          runId,
          outcome: {
            kind: "cancelled",
            evidence: {
              review,
              files: { status: "unavailable", items: [] },
              checks: { status: "unavailable", items: [] },
            },
          },
        });
      },
    });
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    if (admitted.kind !== "run-accepted") throw new Error("Admission failed");
    const result = await orchestration.cancelLeafFirst({ runId: admitted.run.id, scope: "self" });
    expect(result[0]?.kind).toBe("run-updated");
    expect(persistence.reviewSnapshot(admitted.run.id, 1)).toEqual(review);
  });

  it("keeps the run and its reservation live when process termination is not confirmed", async () => {
    const capacity = createInMemoryCapacityPort();
    const release = vi.spyOn(capacity, "release");
    const { orchestration, persistence } = createHarness(capacity, true, {
      start: () => undefined,
      stop: async () => Promise.reject(new Error("termination timeout")),
    });
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;

    const results = await orchestration.cancelLeafFirst({ runId: admitted.run.id, scope: "self" });
    expect(results).toMatchObject([
      { kind: "run-command-failed", message: expect.stringMatching(/termination/i) },
    ]);
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("queued");
    expect(release).not.toHaveBeenCalled();
  });

  it("interrupts on process death without inventing completed", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);
    const running = persistence.applyCommand({
      kind: "mark-agent-run-running",
      runId: admitted.run.id,
      expectedVersion: (admitted.run.version + 1) as never,
    });
    expect(running.kind).toBe("run-updated");
    if (running.kind !== "run-updated") return;
    const interrupted = orchestration.onProcessDeath(admitted.run.id, running.run.version);
    expect(interrupted.kind).toBe("run-updated");
    if (interrupted.kind !== "run-updated") return;
    expect(interrupted.run.lifecycleStatus).toBe("interrupted");
    expect(interrupted.run.lifecycleStatus).not.toBe("completed");
  });

  it("waits when approval/extension drift is detected at start", () => {
    const harness = createHarness();
    harness.approvals.isCurrent = () => false;
    const admitted = harness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    const waited = harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(waited.kind).toBe("run-updated");
    if (waited.kind !== "run-updated") return;
    expect(waited.run.lifecycleStatus).toBe("interrupted");
    expect(waited.run.recoveryReason).toMatch(/drift/i);
  });

  it("starts and stops the supervised child with the AgentRun lifecycle", async () => {
    let onExit: (() => void) | undefined;
    const supervisor = new AgentRunProcessSupervisor({
      port: {
        spawn: () => ({
          pid: 77,
          onExit: (listener) => {
            onExit = listener;
          },
          terminate: async () => onExit?.(),
        }),
      },
    });
    const { persistence, capacity } = createHarness();
    const orchestration = new AgentRunOrchestrationService({
      persistence,
      capacity,
      worktree: {
        isVerifiedIsolation: (workspace) => workspace.verified,
        isParentCheckout: (workspace) => workspace.checkoutRoot === workspace.worktreeRoot,
      },
      approvals: { isCurrent: () => true },
      processes: supervisor,
    });
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;

    const started = orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(started.kind).toBe("run-updated");
    expect(supervisor.activeRunIds()).toEqual([admitted.run.id]);

    await orchestration.cancelLeafFirst({ runId: admitted.run.id, scope: "self" });
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it("interrupts an active run when its supervised process exits unexpectedly", () => {
    let onExit: (() => void) | undefined;
    const supervisor = new AgentRunProcessSupervisor({
      port: {
        spawn: () => ({
          pid: 78,
          onExit: (listener) => {
            onExit = listener;
          },
          terminate: async () => undefined,
        }),
      },
    });
    const { persistence, capacity } = createHarness();
    const orchestration = new AgentRunOrchestrationService({
      persistence,
      capacity,
      worktree: {
        isVerifiedIsolation: (workspace) => workspace.verified,
        isParentCheckout: (workspace) => workspace.checkoutRoot === workspace.worktreeRoot,
      },
      approvals: { isCurrent: () => true },
      processes: supervisor,
    });
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;

    const started = orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(started).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "starting" } });
    onExit?.();

    expect(persistence.getById(admitted.run.id)).toMatchObject({
      lifecycleStatus: "interrupted",
      recoveryReason: "provider-process-death",
    });
  });

  it("records a typed reason when a child cannot start because its transport cannot carry tools", () => {
    const { orchestration, persistence } = createHarness(createInMemoryCapacityPort(), true, {
      start: () => {
        throw new AgentRunSessionError(
          "tools-unsupported",
          "This provider cannot carry Octant's tools.",
        );
      },
      stop: async () => undefined,
    });
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;

    const started = orchestration.start(admitted.run.id, admitted.run.version, authority);

    expect(started.kind).toBe("run-updated");
    expect(persistence.getById(admitted.run.id)).toMatchObject({
      lifecycleStatus: "interrupted",
      recoveryReason: "tools-unsupported",
    });
  });

  it("admits a pool-waiting child durably as Waiting without reserving capacity or starting", () => {
    const capacity = createInMemoryCapacityPort();
    const reserve = vi.spyOn(capacity, "tryReserve");
    const starts: string[] = [];
    const { orchestration, persistence } = createHarness(capacity, true, {
      start: (run) => {
        starts.push(String(run.id));
      },
      stop: async () => undefined,
    });

    const admitted = orchestration.admit({
      command: requestCommand(
        ids.request,
        { kind: "chat-virtual", mode: "chat" },
        undefined,
        poolRoutedReceipt("waiting"),
      ),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });

    expect(admitted).toMatchObject({
      kind: "run-updated",
      run: {
        lifecycleStatus: "waiting",
        recoveryReason: "multi-model-pool-no-eligible-candidate",
      },
    });
    expect(reserve).not.toHaveBeenCalled();
    expect(starts).toEqual([]);
    if (admitted.kind !== "run-updated") return;
    const persisted = persistence.getById(admitted.run.id);
    expect(persisted?.lifecycleStatus).toBe("waiting");
    expect(persisted?.routingReceipt.poolRoute?.decision.kind).toBe("waiting");
    // It starts only when it is requested again.
    if (persisted !== undefined) expect(orchestration.startsWithoutPerson(persisted)).toBe(false);
  });

  it("reserves capacity on the explicit pool fallback target, not the unavailable primary", () => {
    const capacity = createInMemoryCapacityPort();
    const reserve = vi.spyOn(capacity, "tryReserve");
    const { orchestration } = createHarness(capacity);

    const admitted = orchestration.admit({
      command: requestCommand(
        ids.request,
        { kind: "chat-virtual", mode: "chat" },
        undefined,
        poolRoutedReceipt("fallback"),
      ),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });

    expect(admitted.kind).toBe("run-accepted");
    expect(reserve).toHaveBeenCalledWith(
      expect.objectContaining({ providerInstanceId: ids.providerB }),
    );
  });

  it("refuses to start a pool-waiting run so the immutable decision cannot be bypassed", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(
        ids.request,
        { kind: "chat-virtual", mode: "chat" },
        undefined,
        poolRoutedReceipt("waiting"),
      ),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-updated");
    if (admitted.kind !== "run-updated") return;

    const started = orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(started).toMatchObject({
      kind: "run-command-failed",
      reason: "unsupported-transition",
    });
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("waiting");
  });

  it("persists each managed session outcome as the state that outcome actually reports", () => {
    const cases = [
      {
        outcome: { kind: "completed", responseText: "the answer" },
        status: "completed",
      },
      {
        outcome: { kind: "waiting", reason: "provider expects input" },
        status: "waiting",
        reason: /expects input/,
      },
      {
        outcome: { kind: "cancelled" },
        status: "cancelled",
      },
      {
        outcome: {
          kind: "failed",
          failure: { category: "provider-failed", message: "model refused" },
        },
        status: "failed",
        reason: /model refused/,
      },
      {
        outcome: { kind: "interrupted", reason: "deadline exceeded" },
        status: "interrupted",
        reason: /deadline exceeded/,
      },
    ] as const satisfies ReadonlyArray<{
      readonly outcome: AgentRunSessionOutcome;
      readonly status: string;
      readonly reason?: RegExp;
    }>;

    for (const testCase of cases) {
      const { orchestration, persistence } = createHarness();
      const admitted = orchestration.admit({
        command: requestCommand(),
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      });
      expect(admitted.kind).toBe("run-accepted");
      if (admitted.kind !== "run-accepted") return;
      orchestration.start(admitted.run.id, admitted.run.version, authority);

      orchestration.onSessionSettled({
        runId: admitted.run.id,
        outcome: testCase.outcome,
      });

      const settled = persistence.getById(admitted.run.id);
      expect(settled?.lifecycleStatus).toBe(testCase.status);
      if ("reason" in testCase) expect(settled?.recoveryReason).toMatch(testCase.reason);
    }
  });

  it("shows a child as running once its session has started, and still settles it", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("starting");

    const running = orchestration.onSessionRunning(admitted.run.id);
    expect(running).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "running" } });
    // A second report, or one for a run past Starting, records nothing.
    expect(orchestration.onSessionRunning(admitted.run.id)).toBeUndefined();

    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "interrupted", reason: "deadline exceeded" },
    });
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("interrupted");
  });

  it("does not move a child that already settled to running", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);
    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "failed", failure: { category: "provider-failed", message: "boom" } },
    });

    expect(orchestration.onSessionRunning(admitted.run.id)).toBeUndefined();
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("failed");
  });

  it("leaves the parent acknowledgement outstanding when a child completes", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "the answer" },
    });

    const completed = persistence.getById(admitted.run.id);
    expect(completed?.lifecycleStatus).toBe("completed");
    expect(completed?.resultAcknowledgement).toMatchObject({
      required: true,
      acknowledged: false,
    });
  });

  it("journals the managed reply with the completion so a restart replays it", () => {
    const harness = createHarness();
    const admitted = harness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    harness.orchestration.start(admitted.run.id, admitted.run.version, authority);

    harness.orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "  The provider fallback is safe.  " },
    });

    const completed = harness.persistence.getById(admitted.run.id);
    expect(completed?.lifecycleStatus).toBe("completed");
    expect(completed?.result).toEqual({
      reference: `octant://agent-run/${String(admitted.run.id)}/result`,
      truncated: false,
    });
    expect(harness.persistence.resultText(admitted.run.id)).toBe("The provider fallback is safe.");

    const rebuiltProjection = new AgentRunProjection();
    const rebuilt = new AgentRunPersistenceService({
      store: harness.store,
      projection: rebuiltProjection,
      uuid: () => ids.child,
      clock: () => now,
      connection: harness.connection,
    });
    // Replay rebuilds the reply's identity from the journal, and the stored
    // text is still there behind it: a restart hands the parent the same reply.
    rebuilt.rebuildFromJournal();
    expect(rebuilt.getById(admitted.run.id)?.result).toEqual(completed?.result);
    expect(
      rebuilt.parentSummary(ids.thread).find((entry) => entry.runId === admitted.run.id)
        ?.resultText,
    ).toBe("The provider fallback is safe.");
  });

  it("truncates an oversized managed reply with a stated marker instead of discarding it", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "a".repeat(MAX_AGENT_RUN_RESULT_CHARACTERS + 1) },
    });

    const completed = persistence.getById(admitted.run.id);
    expect(completed?.lifecycleStatus).toBe("completed");
    expect(completed?.result?.truncated).toBe(true);
    const storedReply = persistence.resultText(admitted.run.id);
    expect(storedReply?.length).toBeLessThanOrEqual(MAX_AGENT_RUN_RESULT_CHARACTERS);
    expect(storedReply).toMatch(/truncated at 16384 characters\]$/);
  });

  it("records a completion without a visible reply as failed rather than inventing a result", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "   " },
    });

    const settled = persistence.getById(admitted.run.id);
    expect(settled?.lifecycleStatus).toBe("failed");
    expect(settled?.recoveryReason).toMatch(/without-result/);
  });

  it("records a settlement whose journal append throws as failed with a precise reason", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    // The completion append fails once (e.g. the journal write throws); the
    // contained fail path must still record a durable terminal state instead
    // of leaving the run claiming to be active until restart.
    vi.spyOn(persistence, "applyCommand").mockImplementationOnce(() => {
      throw new Error("completion journal append failed");
    });

    const result = orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "the answer" },
    });

    expect(result?.kind).toBe("run-updated");
    const settled = persistence.getById(admitted.run.id);
    expect(settled?.lifecycleStatus).toBe("failed");
    expect(settled?.recoveryReason).toMatch(/settlement-persistence-failure/);
    expect(settled?.recoveryReason).toMatch(/completion journal append failed/);
  });

  it("returns a command failure instead of throwing when even the fail path cannot persist", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    vi.spyOn(persistence, "applyCommand").mockImplementation(() => {
      throw new Error("journal is gone");
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = orchestration.onSessionSettled({
        runId: admitted.run.id,
        outcome: {
          kind: "failed",
          failure: { category: "provider-failed", message: "model refused" },
        },
      });

      expect(result).toMatchObject({ kind: "run-command-failed", reason: "invalid" });
      expect(errorLog).toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
    }
  });

  it("keeps a repeated settle and a settle after recovery idempotent", () => {
    const { orchestration, persistence } = createHarness();
    const admitted = orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(admitted.kind).toBe("run-accepted");
    if (admitted.kind !== "run-accepted") return;
    orchestration.start(admitted.run.id, admitted.run.version, authority);

    orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "the answer" },
    });
    const first = persistence.getById(admitted.run.id);
    const repeated = orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "the answer" },
    });

    expect(repeated).toBeUndefined();
    expect(persistence.getById(admitted.run.id)?.version).toBe(first?.version);

    // A run already recovered as interrupted by restart reconciliation keeps
    // that terminal state; a late settle may not overwrite or re-apply it.
    const interruptedHarness = createHarness();
    const other = interruptedHarness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      confirmed: true,
      liveAuthority: authority,
    });
    expect(other.kind).toBe("run-accepted");
    if (other.kind !== "run-accepted") return;
    interruptedHarness.orchestration.start(other.run.id, other.run.version, authority);
    interruptedHarness.persistence.reconcileAfterRestart();
    const recovered = interruptedHarness.persistence.getById(other.run.id);
    expect(recovered?.lifecycleStatus).toBe("interrupted");

    expect(
      interruptedHarness.orchestration.onSessionSettled({
        runId: other.run.id,
        outcome: { kind: "completed", responseText: "the answer" },
      }),
    ).toBeUndefined();
    expect(interruptedHarness.persistence.getById(other.run.id)).toEqual(recovered);
  });
});

describe("AgentRun dependency graphs", () => {
  const requestIds = [
    decodeAgentRunRequestId("24242424-2424-4242-8242-242424242424"),
    decodeAgentRunRequestId("25252525-2525-4252-8252-252525252525"),
    decodeAgentRunRequestId("26262626-2626-4262-8262-262626262626"),
  ] as const;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function graphHarness(capacity = createInMemoryCapacityPort()) {
    const starts: string[] = [];
    const processes: AgentRunProcessSupervisorPort = {
      start: (run) => {
        starts.push(String(run.id));
      },
      stop: async () => undefined,
    };
    let sessions: NativeHarnessSessionStore | undefined;
    // The rule the host wires: a paused session, or one a restart left
    // needing a check, holds its children.
    const parentSessions: AgentRunParentSessionPort = {
      isHeld: (parentThreadId) => {
        const status = sessions?.read(String(parentThreadId))?.session.status;
        return (
          status === "paused-by-user" ||
          status === "paused-by-advisor" ||
          status === "recovery-required"
        );
      },
    };
    const harness = createHarness(capacity, true, processes, parentSessions);
    sessions = new NativeHarnessSessionStore({
      journal: harness.journal,
      uuid: randomUUID,
      actor,
      clock: () => now,
    });
    sessions.ensure({
      threadId: String(ids.thread),
      mode: "chat",
      leadSlotId: "default" as never,
      lead: decodeNativeHarnessSlotCandidate({
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: ids.provider,
        modelId: "frontier-large",
      }),
    });
    const scheduler = new AgentRunDependencyScheduler({
      agentRuns: harness.persistence,
      orchestration: harness.orchestration,
    });
    const unsubscribe = harness.journal.subscribeCommitted((append) =>
      scheduler.onCommittedAppend(append),
    );
    /** What host boot does: interrupt live runs, then a fresh service and scheduler. */
    const restart = () => {
      unsubscribe();
      harness.persistence.reconcileAfterRestart();
      const orchestration = new AgentRunOrchestrationService({
        persistence: harness.persistence,
        capacity: createInMemoryCapacityPort(),
        worktree: { isVerifiedIsolation: () => true, isParentCheckout: () => false },
        approvals: { isCurrent: () => true },
        processes,
        parentSessions,
        parentAuthority: { current: () => everythingTheParentMayGrant },
      });
      const restarted = new AgentRunDependencyScheduler({
        agentRuns: harness.persistence,
        orchestration,
      });
      harness.journal.subscribeCommitted((append) => restarted.onCommittedAppend(append));
      restarted.start();
      return orchestration;
    };
    const admit = (requestId: (typeof requestIds)[number], dependsOn?: ReadonlyArray<string>) => {
      const admitted = harness.orchestration.admit({
        command: {
          ...requestCommand(requestId),
          ...(dependsOn === undefined ? {} : { dependsOn: dependsOn as never }),
        },
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      });
      if (admitted.kind === "run-command-failed") throw new Error(admitted.message);
      return admitted.run;
    };
    const run = (requestId: (typeof requestIds)[number]) => {
      const admitted = admit(requestId);
      harness.orchestration.start(admitted.id, admitted.version, authority);
      return admitted.id;
    };
    return { ...harness, starts, scheduler, admit, run, restart, sessions };
  }

  it("parks a run that waits on siblings without starting it, and starts it once all completed", async () => {
    const { persistence, orchestration, starts, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    const second = run(requestIds[1]);
    const joined = admit(requestIds[2], [String(first), String(second)]);
    expect(joined).toMatchObject({
      lifecycleStatus: "waiting",
      recoveryReason: AGENT_RUN_DEPENDENCY_WAITING_REASON,
    });
    expect(orchestration.startsWithoutPerson(joined)).toBe(true);

    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "completed", responseText: "first finding" },
    });
    await settle();
    expect(persistence.getById(joined.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(joined.id));

    orchestration.onSessionSettled({
      runId: second,
      outcome: { kind: "completed", responseText: "second finding" },
    });
    await settle();
    expect(persistence.getById(joined.id)?.lifecycleStatus).toBe("starting");
    expect(starts).toContain(String(joined.id));
  });

  it("judges a graph of shared prerequisites once per read: each run once and its parent's hold once", () => {
    let holdReads = 0;
    const harness = createHarness(createInMemoryCapacityPort(), true, undefined, {
      isHeld: () => {
        holdReads += 1;
        return false;
      },
    });
    const request = (n: number) =>
      decodeAgentRunRequestId(`27272727-2727-4272-8272-${String(n).padStart(12, "0")}`);
    const admit = (n: number, dependsOn: ReadonlyArray<AgentRunId>) => {
      const admitted = harness.orchestration.admit({
        command: {
          ...requestCommand(request(n)),
          ...(dependsOn.length === 0 ? {} : { dependsOn }),
        },
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      });
      if (admitted.kind === "run-command-failed") throw new Error(admitted.message);
      return admitted.run;
    };
    const first = admit(0, []);
    harness.orchestration.start(first.id, first.version, authority);
    // Each run waits on every run before it, up to the eight a request may name.
    const parked: AgentRun[] = [];
    for (let n = 1; n <= 9; n += 1) {
      parked.push(admit(n, [first.id, ...parked.slice(-7).map((run) => run.id)]));
    }
    const edges = parked.reduce((total, run) => total + (run.dependsOn?.length ?? 0), 0);
    holdReads = 0;
    const reads = vi.spyOn(harness.persistence, "getById");
    const startsWithoutPerson = harness.orchestration.waitsOnItsOwn();
    expect(parked.map((run) => startsWithoutPerson(run))).toEqual(parked.map(() => true));
    expect(holdReads).toBe(1);
    // Judged once each, a run reads each prerequisite at most twice: once to
    // decide and once to look at what it still waits on. Judged again on
    // every path, the reads grow with the paths, not the edges.
    expect(reads.mock.calls.length).toBeLessThanOrEqual(2 * edges);
  });

  it("fails a waiting run without ever starting it when a dependency fails", async () => {
    const { persistence, orchestration, starts, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);

    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "failed", failure: { category: "provider-failed", message: "refused" } },
    });
    await settle();

    expect(persistence.getById(dependent.id)).toMatchObject({
      lifecycleStatus: "failed",
      recoveryReason: `dependency-failed: ${String(first)}`,
    });
    expect(starts).not.toContain(String(dependent.id));
  });

  it("refuses to admit a run that waits on a sibling that already failed", async () => {
    const { orchestration, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "failed", failure: { category: "provider-failed", message: "refused" } },
    });
    expect(() => admit(requestIds[1], [String(first)])).toThrow(/could never start/);
  });

  it("keeps a run parked on its dependencies across a restart", () => {
    const { persistence, orchestration, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);
    expect(orchestration.startsWithoutPerson(dependent)).toBe(true);

    persistence.reconcileAfterRestart();
    // Its sibling was interrupted and starts again only when a person retries it.
    const parked = persistence.getById(dependent.id);
    if (parked === undefined) throw new Error("The dependent is gone.");
    expect(orchestration.startsWithoutPerson(parked)).toBe(false);

    // The running dependency is interrupted like any child a restart catches;
    // the parked run never held execution, so it keeps waiting for a retry.
    expect(persistence.getById(first)?.lifecycleStatus).toBe("interrupted");
    expect(persistence.getById(dependent.id)).toMatchObject({
      lifecycleStatus: "waiting",
      recoveryReason: AGENT_RUN_DEPENDENCY_WAITING_REASON,
    });
  });

  it("refuses a message for a run still waiting on its dependencies, and leaves it waiting", async () => {
    const { persistence, orchestration, starts, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);
    const waiting = persistence.getById(dependent.id);
    if (waiting === undefined) throw new Error("The dependent is gone.");
    expect(
      await orchestration.resume(dependent.id, waiting.version, authority, {
        message: "Only verify the parser.",
      }),
    ).toMatchObject({
      kind: "run-command-failed",
      message: expect.stringContaining("has not started yet"),
    });
    expect(persistence.getById(dependent.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(dependent.id));
  });

  it("holds a run parked before a restart even once its dependencies complete, until a person resumes it", async () => {
    const { persistence, starts, admit, run, restart } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);
    // The old host finishes what it already noticed before it goes away.
    await settle();

    const orchestration = restart();
    const waiting = persistence.getById(dependent.id);
    if (waiting === undefined) throw new Error("The dependent is gone.");
    expect(await orchestration.resume(dependent.id, waiting.version + 1, authority)).toMatchObject({
      kind: "run-command-failed",
      reason: "stale-version",
    });
    const interrupted = persistence.getById(first);
    if (interrupted === undefined) throw new Error("The dependency is gone.");
    orchestration.retry(first, interrupted.version, authority);
    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "completed", responseText: "first finding" },
    });
    await settle();

    // The parent's session is idle, so only the restart holds the run back.
    expect(persistence.getById(first)?.lifecycleStatus).toBe("completed");
    expect(persistence.getById(dependent.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(dependent.id));

    const parked = persistence.getById(dependent.id);
    if (parked === undefined) throw new Error("The dependent is gone.");
    expect(orchestration.startsWithoutPerson(parked)).toBe(false);
    await orchestration.resume(dependent.id, parked.version, authority);
    expect(persistence.getById(dependent.id)?.lifecycleStatus).toBe("starting");
    expect(starts).toContain(String(dependent.id));
  });

  it("treats a subagent scheduled to auto-resume after a usage limit as starting without a person unless its parent is paused", () => {
    const { orchestration, admit, run, sessions } = graphHarness();
    const first = run(requestIds[0]);
    const base = admit(requestIds[1], [String(first)]);
    const usageLimited: typeof base = {
      ...base,
      lifecycleStatus: "waiting",
      recoveryReason: "provider-usage-limit",
      usageResume: {
        status: "scheduled",
        record: {
          threadId: String(ids.thread),
          turnId: "a0000000-0000-4000-8000-000000000099",
          providerInstanceId: ids.provider as never,
          usageLimit: {
            kind: "exhausted",
          },
          resetsAt: "2026-08-01T11:00:00.000Z" as never,
          scheduledAt: "2026-08-01T10:00:00.000Z" as never,
        },
      },
    };
    expect(orchestration.startsWithoutPerson(usageLimited)).toBe(true);
    sessions.pause(String(ids.thread), "paused-by-user", "Checking the plan.");
    expect(orchestration.startsWithoutPerson(usageLimited)).toBe(false);
  });

  it("notifies work lists at once when resuming a single restart-held subagent that still waits on a running sibling", async () => {
    const { persistence, admit, run } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);
    await settle();

    persistence.reconcileAfterRestart();
    const waitStateChanges = vi.fn();
    const restarted = new AgentRunOrchestrationService({
      persistence,
      capacity: createInMemoryCapacityPort(),
      worktree: { isVerifiedIsolation: () => true, isParentCheckout: () => false },
      approvals: { isCurrent: () => true },
      parentAuthority: { current: () => everythingTheParentMayGrant },
      onWaitStateChanged: waitStateChanges,
    });
    // Retry the first sibling so it is running again; the dependent still waits on it.
    const interrupted = persistence.getById(first);
    if (interrupted === undefined) throw new Error("The dependency is gone.");
    restarted.retry(first, interrupted.version, authority);
    const parked = persistence.getById(dependent.id);
    if (parked === undefined) throw new Error("The dependent is gone.");
    expect(restarted.startsWithoutPerson(parked)).toBe(false);

    // Resuming the dependent lifts the restart hold without journaling, yet refreshes Active work.
    await restarted.resume(dependent.id, parked.version, authority);
    expect(restarted.startsWithoutPerson(parked)).toBe(true);
    expect(waitStateChanges).toHaveBeenCalledTimes(1);
  });

  it("starts no child while its parent's session is paused, and starts it once the session resumes", async () => {
    const { persistence, orchestration, starts, admit, run, sessions } = graphHarness();
    const first = run(requestIds[0]);
    const dependent = admit(requestIds[1], [String(first)]);
    sessions.pause(String(ids.thread), "paused-by-user", "Checking the plan.");
    expect(orchestration.startsWithoutPerson(dependent)).toBe(false);

    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "completed", responseText: "first finding" },
    });
    await settle();
    expect(persistence.getById(dependent.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(dependent.id));

    // Resuming the child alone does not get around its parent's pause.
    const parked = persistence.getById(dependent.id);
    if (parked === undefined) throw new Error("The dependent is gone.");
    expect(await orchestration.resume(dependent.id, parked.version, authority)).toMatchObject({
      kind: "run-command-failed",
      reason: "unsupported-transition",
    });
    expect(starts).not.toContain(String(dependent.id));

    sessions.resume(String(ids.thread));
    await settle();
    expect(persistence.getById(dependent.id)?.lifecycleStatus).toBe("starting");
    expect(starts).toContain(String(dependent.id));
  });

  it("keeps a child waiting for room while its parent's session is paused, and starts it once the session resumes", async () => {
    const { persistence, orchestration, starts, admit, run, sessions } = graphHarness(
      createInMemoryCapacityPort(() => ({ perThread: 1, onHost: 4 })),
    );
    const first = run(requestIds[0]);
    const waiting = admit(requestIds[1]);
    expect(waiting).toMatchObject({
      lifecycleStatus: "waiting",
      recoveryReason: AGENT_RUN_CAPACITY_WAITING_REASON,
    });
    expect(orchestration.startsWithoutPerson(waiting)).toBe(true);
    sessions.pause(String(ids.thread), "paused-by-user", "Checking the plan.");
    expect(orchestration.startsWithoutPerson(waiting)).toBe(false);

    // The first child finishing frees the thread's one slot.
    orchestration.onSessionSettled({
      runId: first,
      outcome: { kind: "completed", responseText: "first finding" },
    });
    await settle();
    expect(persistence.getById(waiting.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(waiting.id));

    // Resuming the child alone does not get around its parent's pause.
    const held = persistence.getById(waiting.id);
    if (held === undefined) throw new Error("The waiting child is gone.");
    expect(await orchestration.resume(waiting.id, held.version, authority)).toMatchObject({
      kind: "run-command-failed",
      reason: "unsupported-transition",
      message: "The parent thread is paused. Resume it first, and this run continues.",
    });
    expect(persistence.getById(waiting.id)?.lifecycleStatus).toBe("waiting");
    expect(starts).not.toContain(String(waiting.id));

    sessions.resume(String(ids.thread));
    await settle();
    expect(persistence.getById(waiting.id)?.lifecycleStatus).toBe("starting");
    expect(starts).toContain(String(waiting.id));
  });
});

describe("AgentRun run slots", () => {
  const thread = (n: number) =>
    decodeAgentRunParentThreadId(`35353535-3535-4353-8353-${String(n).padStart(12, "0")}`);
  const run = (n: number) =>
    decodeAgentRunId(`36363636-3636-4363-8363-${String(n).padStart(12, "0")}`);

  it("holds one thread to its own limit while another thread still gets a slot", () => {
    const capacity = createInMemoryCapacityPort(() => ({ perThread: 2, onHost: 3 }));
    const reserve = (runNumber: number, threadNumber: number) =>
      capacity.tryReserve({
        runId: run(runNumber),
        providerInstanceId: ids.provider,
        parentThreadId: thread(threadNumber),
      });
    expect(reserve(1, 1).status).toBe("reserved");
    expect(reserve(2, 1).status).toBe("reserved");
    expect(reserve(3, 1)).toMatchObject({ status: "queued", scope: "thread" });
    expect(reserve(4, 2).status).toBe("reserved");
    expect(reserve(5, 2)).toMatchObject({ status: "queued", scope: "host" });
  });

  it("applies a changed limit at the next reservation without touching held slots", () => {
    let limits = { perThread: 1, onHost: 1 };
    const capacity = createInMemoryCapacityPort(() => limits);
    const first = capacity.tryReserve({
      runId: run(1),
      providerInstanceId: ids.provider,
      parentThreadId: thread(1),
    });
    expect(first.status).toBe("reserved");
    const second = () =>
      capacity.tryReserve({
        runId: run(2),
        providerInstanceId: ids.provider,
        parentThreadId: thread(1),
      });
    expect(second().status).toBe("queued");
    limits = { perThread: 4, onHost: 8 };
    expect(second().status).toBe("reserved");
  });
});

describe("managed child waiting for a provider slot", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  /**
   * A provider that takes two requests at once, both held by folderless turns of
   * other threads (or by the leads of the helpers under test), as an
   * unanswered question in a turn can hold one for a long time. Everything the
   * wait depends on is real: the capacity scheduler, the session runtime and
   * supervisor, the orchestration service, and the slot scheduler.
   */
  function fullProvider(
    options: {
      readonly holderThreads?: ReadonlyArray<string>;
      readonly parentSessions?: AgentRunParentSessionPort;
      /** A scheduler that hears nothing when a slot frees, so only its timer can start a helper. */
      readonly deaf?: boolean;
      /** How long a freed slot is left to a person's turn before a helper may take it. */
      readonly graceMs?: number;
      /** The harness a provider-run child belongs to. */
      readonly driverKind?: "codex" | "claude";
      /** A real spend service, so the tries a waiting helper makes are measured against it. */
      readonly spend?: SpendCeilingService;
      /** How many children one thread may run at once; the default leaves it open. */
      readonly perThread?: number;
      /** The person's setting for how long a helper waits for a full provider. */
      readonly waitLimitMs?: () => number;
    } = {},
  ) {
    const startedAt = Date.now();
    const holderThreads = options.holderThreads ?? [
      "cccccccc-cccc-4ccc-8ccc-aaaaaaaaaaaa",
      "cccccccc-cccc-4ccc-8ccc-bbbbbbbbbbbb",
    ];
    const scheduler = makeProviderCapacityScheduler({
      now: () => Date.parse(now),
      random: () => 0,
      maxRetryJitterMs: 0,
      ambiguousReservationTtlMs: 1000,
    });
    const providerInstanceId = decodeProviderInstanceId(ids.provider);
    scheduler.updateProviderFacts({
      limits: unavailableProviderServiceLimits(
        providerInstanceId,
        now as never,
        "provider-discovery",
      ),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    const holders = holderThreads.map((threadId, index) => {
      const reservationId = decodeCapacityReservationId(
        `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).repeat(12)}`,
      );
      const submission = scheduler.submit({
        reservationId,
        subject: decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: threadId }),
        providerInstanceId,
        modelId: decodeProviderModelId("gpt-4o"),
        estimatedTokens: 10,
        requests: 1,
        origin: "thread",
      });
      expect(submission.status).toBe("dispatched");
      scheduler.markRunning(reservationId);
      return reservationId;
    });
    const acquire = vi.fn(() => Effect.never);
    const runtime = createAgentRunSessionRuntime({
      capacityScheduler: scheduler,
      resolveDriver: () => ({
        kind: options.driverKind ?? "codex",
        probe: () => Effect.never,
        acquire,
      }),
      sessionStore: { read: () => undefined, write: () => true },
      context: { resolve: () => [] },
      scratchRoot: () => "/scratch",
      uuid: randomUUID,
      serviceLimits: makeUnobservedProviderCapacityFacts({
        scheduler,
        now: () => now as never,
      }),
      ...(options.spend === undefined
        ? {}
        : {
            spendCeiling: {
              admit: (request) => options.spend!.admit(request),
              settle: (input) => options.spend!.settle(input),
              abandon: (input) => options.spend!.abandon(input),
            },
          }),
    });
    const supervisor = new AgentRunSessionSupervisor({ port: runtime });
    // What the parent allows now, which a test changes while the helper waits.
    const parent = {
      startsHelpers: true,
      tainted: false,
      thread: { lifecycle: "active", projectId: undefined } as
        | AgentRunParentThreadFacts
        | undefined,
      grant: authority as AgentRunAuthority | undefined,
    };
    const harness = createHarness(
      options.perThread === undefined
        ? createInMemoryCapacityPort()
        : createInMemoryCapacityPort(() => ({ perThread: options.perThread!, onHost: 8 })),
      true,
      supervisor,
      options.parentSessions,
      {
        current: (run) =>
          currentParentAuthorityForWaiter({
            run,
            startsHelpers: () => parent.startsHelpers,
            isTainted: () => parent.tainted,
            parentThread: () => parent.thread,
            parentLiveAuthority: () => parent.grant,
          }),
      },
      undefined,
      options.waitLimitMs,
    );
    const slots = new AgentRunProviderSlotScheduler({
      orchestration: harness.orchestration,
      onCapacityFreed: (listener) =>
        options.deaf === true ? () => undefined : scheduler.onCapacityFreed(listener),
      // The journal's clock is fixed, so time runs on from that moment.
      now: () => Date.parse(now) + (Date.now() - startedAt),
      pollMs: 10,
      graceMs: options.graceMs ?? 5,
    });
    slots.start();
    harness.journal.subscribeCommitted((append) => slots.onCommittedAppend(append));
    cleanups.push(() => slots.stop());
    const delegate = (
      requestId = ids.request,
      parentThreadId = ids.thread,
      executionPolicy: AgentRunAuthority["executionPolicy"] = "plan",
      dependsOn?: ReadonlyArray<AgentRunId>,
    ) => {
      const admitted = harness.orchestration.admit({
        command: {
          ...requestCommand(requestId, undefined, undefined, {
            ...routing,
            executionResolution: { ...routing.executionResolution, executionPolicy },
          }),
          ...(dependsOn === undefined ? {} : { dependsOn: [...dependsOn] }),
          parentThreadId,
          requestedAuthority: { ...authority, network: false, subagents: false, executionPolicy },
        },
        parentAuthority: { ...authority, executionPolicy },
        confirmed: true,
        liveAuthority: { ...authority, executionPolicy },
      });
      // A child that waits on its siblings or on a run slot is parked, not started.
      if (admitted.kind === "run-updated") return admitted.run;
      if (admitted.kind !== "run-accepted") throw new Error("Expected an admitted child");
      const started = harness.orchestration.start(admitted.run.id, admitted.run.version, {
        ...authority,
        executionPolicy,
      });
      if (started.kind !== "run-updated") throw new Error("Expected the child to be recorded");
      return started.run;
    };
    const journaledChanges = () =>
      harness.connection.prepare("SELECT * FROM event_journal ORDER BY global_sequence").all()
        .length;
    const finish = (holder: number) => {
      const reservationId = holders[holder];
      if (reservationId === undefined) throw new Error("No such holder");
      scheduler.recordTerminal({ reservationId, outcome: "completed" });
    };
    return {
      ...harness,
      runtime,
      scheduler,
      providerInstanceId,
      parent,
      acquire,
      supervisor,
      slots,
      delegate,
      finish,
      journaledChanges,
      status: (runId: AgentRunId) => harness.persistence.getById(runId)?.lifecycleStatus,
    };
  }

  it("makes a Chat helper wait while the provider is full and starts it by itself once a turn ends", async () => {
    const provider = fullProvider();

    const helper = provider.delegate();

    expect(helper).toMatchObject({
      lifecycleStatus: "waiting",
      recoveryReason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
    });
    expect(provider.orchestration.startsWithoutPerson(helper)).toBe(true);
    expect(provider.acquire).not.toHaveBeenCalled();
    expect(provider.supervisor.activeRunIds()).toEqual([]);
    // Asking again while the provider is still full journals nothing: each
    // try would otherwise show the helper as Starting and Waiting again.
    const journaled = provider.journaledChanges();
    provider.slots.retryNow();
    expect(provider.journaledChanges()).toBe(journaled);

    provider.finish(0);

    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
    expect(provider.status(helper.id)).toBe("starting");
    expect(provider.persistence.getById(helper.id)).not.toHaveProperty("recoveryReason");
    await provider.supervisor.stop(helper.id);
  });

  it("starts waiting helpers one slot at a time, in the order they began waiting", async () => {
    const provider = fullProvider();
    const first = provider.delegate(ids.request);
    const second = provider.delegate(ids.requestChild);

    provider.finish(0);
    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
    expect(provider.status(first.id)).toBe("starting");
    expect(provider.status(second.id)).toBe("waiting");

    provider.finish(1);
    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledTimes(2));
    expect(provider.status(second.id)).toBe("starting");
    await provider.supervisor.stop(first.id);
    await provider.supervisor.stop(second.id);
  });

  it("lets a person cancel a helper that is waiting, and never starts it afterwards", async () => {
    const provider = fullProvider();
    const helper = provider.delegate();

    const cancelled = await provider.orchestration.cancelLeafFirst({
      runId: helper.id,
      scope: "self",
    });

    expect(cancelled).toEqual([
      expect.objectContaining({ kind: "run-updated", run: expect.objectContaining({}) }),
    ]);
    expect(provider.status(helper.id)).toBe("cancelled");
    provider.finish(0);
    provider.finish(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    provider.slots.retryNow();
    expect(provider.acquire).not.toHaveBeenCalled();
    expect(provider.status(helper.id)).toBe("cancelled");
  });

  it("ends a helper that waited its whole limit as Interrupted with the capacity reason, and Retry starts it once a slot is free", async () => {
    const provider = fullProvider();
    const helper = provider.delegate();
    const parkedAt = Date.parse(helper.updatedAt);

    provider.orchestration.retryProviderSlotWaiters(
      parkedAt + AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS - 1,
    );
    expect(provider.status(helper.id)).toBe("waiting");

    provider.orchestration.retryProviderSlotWaiters(
      parkedAt + AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS,
    );

    const ended = provider.persistence.getById(helper.id);
    expect(ended?.lifecycleStatus).toBe("interrupted");
    expect(ended?.recoveryReason).toMatch(
      /^capacity-unavailable: Waited 30 minutes for a free request slot\. Other turns are using every request/,
    );
    expect(provider.acquire).not.toHaveBeenCalled();

    provider.finish(0);
    const retried = provider.orchestration.retry(helper.id, ended!.version, authority);
    expect(retried).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "starting" } });
    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
    await provider.supervisor.stop(helper.id);
  });

  it("ends a waiting helper at the wait a person chose, read again at every check", () => {
    let waitLimitMs = 60 * 60_000;
    const provider = fullProvider({ waitLimitMs: () => waitLimitMs });
    const helper = provider.delegate();
    const parkedAt = Date.parse(helper.updatedAt);

    // Past the default half hour, inside the hour the person chose.
    provider.orchestration.retryProviderSlotWaiters(parkedAt + 45 * 60_000);
    expect(provider.status(helper.id)).toBe("waiting");

    waitLimitMs = 40 * 60_000;
    provider.orchestration.retryProviderSlotWaiters(parkedAt + 45 * 60_000);
    const ended = provider.persistence.getById(helper.id);
    expect(ended?.lifecycleStatus).toBe("interrupted");
    expect(ended?.recoveryReason).toMatch(
      /^capacity-unavailable: Waited 40 minutes for a free request slot\./,
    );
    expect(provider.acquire).not.toHaveBeenCalled();
  });

  it("does not let a lead that waits for its helper keep the helper from ever starting", async () => {
    // Both slots belong to two Chat leads, and each lead has a helper that
    // waits for a slot. If a lead blocked on its helper, neither lead could end
    // its turn, so neither slot would free and neither helper would start.
    const provider = fullProvider({ holderThreads: [String(ids.thread), String(otherThread)] });
    const helperOfFirst = provider.delegate(ids.request, ids.thread);
    const helperOfSecond = provider.delegate(ids.requestChild, otherThread);
    expect(helperOfFirst.lifecycleStatus).toBe("waiting");
    expect(helperOfSecond.lifecycleStatus).toBe("waiting");
    const toolsOf = (parentThreadId: string) =>
      createAgentsManagedTools({
        persistence: provider.persistence,
        orchestration: provider.orchestration,
        parentThreadId,
        // A wait that blocked would sleep through its whole timeout.
        sleep: () => new Promise<void>(() => undefined),
      } as never);
    const waitFor = (parentThreadId: string, runId: AgentRunId) =>
      Promise.race([
        toolsOf(parentThreadId).execute({
          name: "octant_agents",
          inputJson: JSON.stringify({ operation: "wait", runId, timeoutMs: 120_000 }),
        }),
        new Promise((resolve) => setTimeout(() => resolve("blocked"), 1_000)),
      ]);

    const answers = await Promise.all([
      waitFor(String(ids.thread), helperOfFirst.id),
      waitFor(String(otherThread), helperOfSecond.id),
    ]);

    for (const answer of answers) {
      expect(answer).toMatchObject({
        result: { status: "waiting", reason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON },
      });
    }
    // Free of the wait, the leads end their turns and release their slots.
    provider.finish(0);
    provider.finish(1);
    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledTimes(2));
    expect(provider.status(helperOfFirst.id)).toBe("starting");
    expect(provider.status(helperOfSecond.id)).toBe("starting");
    await provider.supervisor.stop(helperOfFirst.id);
    await provider.supervisor.stop(helperOfSecond.id);
  });

  describe("when the parent's authority changed during the wait", () => {
    const changes: ReadonlyArray<{
      readonly name: string;
      readonly change: (parent: ReturnType<typeof fullProvider>["parent"]) => void;
    }> = [
      {
        name: "the parent thread read untrusted content",
        change: (parent) => {
          parent.tainted = true;
        },
      },
      {
        name: "the parent can no longer start helper agents",
        change: (parent) => {
          parent.startsHelpers = false;
        },
      },
      {
        name: "the parent's grant lost the right to start helpers",
        change: (parent) => {
          parent.grant = { ...authority, subagents: false };
        },
      },
      {
        name: "the parent's grant was narrowed below the helper's",
        change: (parent) => {
          parent.grant = { ...authority, tools: false };
        },
      },
      {
        name: "the parent thread was archived",
        change: (parent) => {
          parent.thread = { lifecycle: "archived" };
        },
      },
      {
        name: "the parent thread was moved to another Project",
        change: (parent) => {
          parent.thread = { lifecycle: "active", projectId: ids.project };
        },
      },
      {
        name: "the parent's grant is gone",
        change: (parent) => {
          parent.grant = undefined;
        },
      },
    ];

    it.each(changes)("ends the helper instead of starting it when $name", async ({ change }) => {
      const provider = fullProvider();
      const helper = provider.delegate();
      change(provider.parent);

      provider.finish(0);
      await vi.waitFor(() => expect(provider.status(helper.id)).toBe("interrupted"));

      expect(provider.persistence.getById(helper.id)?.recoveryReason).toMatch(
        /^authority-drift: The parent thread no longer lets this helper start/,
      );
      expect(provider.acquire).not.toHaveBeenCalled();
      provider.finish(1);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(provider.acquire).not.toHaveBeenCalled();
    });

    it("ends a helper whose execution policy the parent was narrowed below to Plan", () => {
      // Plan is the lowest rank, so a Chat child never exceeds it; a Code child
      // admitted approval-gated does, and the provider's refusal is faked here
      // because only the parent's grant is under test.
      let grant: AgentRunAuthority = { ...authority, executionPolicy: "approval-gated" };
      const prepareStart = vi.fn(() => {
        throw new AgentRunSessionError("capacity-unavailable", "Full.", {
          waitsForCapacity: true,
        });
      });
      const start = vi.fn();
      const harness = createHarness(
        createInMemoryCapacityPort(),
        true,
        { prepareStart, start, stop: async () => undefined },
        undefined,
        { current: () => grant },
      );
      const admitted = harness.orchestration.admit({
        command: {
          ...requestCommand(ids.request, undefined, undefined, {
            ...routing,
            executionResolution: {
              ...routing.executionResolution,
              executionPolicy: "approval-gated",
            },
          }),
          requestedAuthority: {
            ...authority,
            network: false,
            subagents: false,
            executionPolicy: "approval-gated",
          },
        },
        parentAuthority: grant,
        confirmed: true,
        liveAuthority: grant,
      });
      if (admitted.kind !== "run-accepted") throw new Error("Expected an admitted child");
      const waiting = harness.orchestration.start(admitted.run.id, admitted.run.version, grant);
      expect(waiting).toMatchObject({ run: { lifecycleStatus: "waiting" } });

      grant = { ...authority, executionPolicy: "plan" };
      harness.orchestration.retryProviderSlotWaiters(Date.parse(now));

      expect(harness.persistence.getById(admitted.run.id)).toMatchObject({
        lifecycleStatus: "interrupted",
        recoveryReason: expect.stringMatching(/^authority-drift: /),
      });
      expect(prepareStart).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
    });

    it("ends a waiting helper when the host has no way to read its parent's grant", () => {
      const provider = fullProvider();
      const helper = provider.delegate();
      provider.parent.grant = undefined;

      provider.slots.retryNow();

      expect(provider.status(helper.id)).toBe("interrupted");
    });
  });

  describe("the tries a waiting helper makes", () => {
    function realSpendService() {
      const directory = mkdtempSync(join(tmpdir(), "octant-agentrun-spend-"));
      directories.push(directory);
      const connection = openSqlite(join(directory, "spend.sqlite3")) as SqliteConnection;
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      const service = new SpendCeilingService({
        connection,
        journal,
        clock: () => now,
        uuid: () => randomUUID(),
        threadExists: () => true,
        projectExists: () => true,
      });
      expect(
        service.execute("local-window", {
          kind: "set-spend-ceiling",
          scope: { kind: "thread", threadType: "thread.text", threadId: String(ids.thread) },
          expectedVersion: decodeAggregateVersion(0),
          policy: { turnBudget: 3 },
          window: { kind: "lifetime" },
        }).kind,
      ).toBe("set");
      const recordedTurns = () =>
        (
          connection
            .prepare("SELECT COUNT(*) AS n FROM event_journal WHERE event_name = ?")
            .get(SPEND_CEILING_EVENT_NAMES.turnRecorded) as { n: number }
        ).n;
      return { service, recordedTurns };
    }

    it("count no turn against the parent's budget while the provider is full, and one turn once it runs", async () => {
      const { service, recordedTurns } = realSpendService();
      const provider = fullProvider({ spend: service });
      const helper = provider.delegate();
      expect(helper.lifecycleStatus).toBe("waiting");

      for (let attempt = 0; attempt < 5; attempt++) provider.slots.retryNow();

      expect(recordedTurns()).toBe(0);
      provider.finish(0);
      await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
      expect(recordedTurns()).toBe(0);
      await provider.supervisor.stop(helper.id);
      await vi.waitFor(() => expect(recordedTurns()).toBe(1));
    });

    it("leave a person's next turn the slot a turn just freed, and take it only after the grace", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const provider = fullProvider({ graceMs: 250 });
        const helper = provider.delegate();
        provider.finish(0);
        // A person's message a moment after the other turn ended: long enough
        // for several poll ticks to run, so a helper that ignored the grace
        // would have won the slot already.
        await vi.advanceTimersByTimeAsync(40);
        const personsTurn = decodeCapacityReservationId("dddddddd-dddd-4ddd-8ddd-dddddddddddd");

        const submission = provider.scheduler.submit({
          reservationId: personsTurn,
          subject: decodeContextSubjectRef({
            aggregateType: "thread.text",
            aggregateId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          }),
          providerInstanceId: provider.providerInstanceId,
          modelId: decodeProviderModelId("gpt-4o"),
          estimatedTokens: 10,
          requests: 1,
          origin: "thread",
        });

        expect(submission.status).toBe("dispatched");
        provider.scheduler.markRunning(personsTurn);
        expect(provider.status(helper.id)).toBe("waiting");
        provider.scheduler.recordTerminal({ reservationId: personsTurn, outcome: "completed" });
        await vi.advanceTimersByTimeAsync(249);
        expect(provider.acquire).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(provider.acquire).toHaveBeenCalledOnce();
        await provider.supervisor.stop(helper.id);
      } finally {
        vi.useRealTimers();
      }
    });

    it("do not spin when the journal keeps refusing the start", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      cleanups.push(() => error.mockRestore());
      const provider = fullProvider();
      const helper = provider.delegate();
      const rounds = vi.spyOn(provider.orchestration, "retryProviderSlotWaiters");
      vi.spyOn(provider.persistence, "applyCommand").mockImplementation(() => {
        throw new Error("journal unavailable");
      });

      provider.finish(0);
      // A start that fails gives its slot back, which used to tell the waiter a
      // slot had freed, which started it again, on the same stack.
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(rounds.mock.calls.length).toBeLessThan(60);
      expect(provider.acquire).not.toHaveBeenCalled();
      expect(provider.persistence.getById(helper.id)?.lifecycleStatus).toBe("waiting");
    });

    it("end with the workspace reason when the child's workspace is refused during the wait", async () => {
      let bound = true;
      const prepareStart = vi.fn(() => {
        throw new AgentRunSessionError("capacity-unavailable", "Full.", {
          waitsForCapacity: true,
        });
      });
      const harness = createHarness(
        createInMemoryCapacityPort(),
        true,
        { prepareStart, start: vi.fn(), stop: async () => undefined },
        undefined,
        undefined,
        { isCurrent: () => bound },
      );
      const workRoot: AgentRunWorkspaceReceipt = {
        kind: "work-root",
        mode: "work",
        projectId: ids.project as never,
        bindingRevisionId: "99999999-9999-4999-8999-999999999999" as never,
        canonicalRoot: "/work/project",
      };
      const admitted = harness.orchestration.admit({
        command: requestCommand(ids.request, workRoot, undefined, { ...routing, mode: "work" }),
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      });
      if (admitted.kind !== "run-accepted") throw new Error("Expected an admitted child");
      const waiting = harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
      expect(waiting).toMatchObject({ run: { lifecycleStatus: "waiting" } });
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      cleanups.push(() => error.mockRestore());

      bound = false;
      harness.orchestration.retryProviderSlotWaiters(Date.parse(now));

      expect(harness.persistence.getById(admitted.run.id)).toMatchObject({
        lifecycleStatus: "interrupted",
        recoveryReason: expect.stringMatching(/^workspace-denied: /),
      });
      expect(error).not.toHaveBeenCalled();
    });

    it("do not treat a provider's own waiting message that reads like the slot wait as one", async () => {
      const provider = fullProvider({ holderThreads: [] });
      const helper = provider.delegate();
      expect(helper.lifecycleStatus).toBe("starting");
      provider.orchestration.onSessionSettled({
        runId: helper.id,
        outcome: { kind: "waiting", reason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON },
      });
      const parked = provider.persistence.getById(helper.id);
      if (parked === undefined) throw new Error("The helper is gone.");
      expect(parked.lifecycleStatus).toBe("waiting");

      provider.orchestration.retryProviderSlotWaiters(
        Date.parse(parked.updatedAt) + AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS * 2,
      );

      expect(provider.orchestration.waitsForProviderSlot(parked)).toBe(false);
      expect(provider.persistence.getById(helper.id)).toEqual(parked);
      await provider.supervisor.stop(helper.id);
    });
  });

  describe.each(["claude", "codex"] as const)(
    "a %s child that waits for a sibling or a run slot",
    (driverKind) => {
      it("starts once its dependency completed while the parent still allows it", async () => {
        const provider = fullProvider({ holderThreads: [], driverKind });
        const dependencies = new AgentRunDependencyScheduler({
          agentRuns: provider.persistence,
          orchestration: provider.orchestration,
        });
        provider.journal.subscribeCommitted((append) => dependencies.onCommittedAppend(append));
        const first = provider.delegate(ids.request);
        const dependent = provider.delegate(ids.requestChild, ids.thread, "plan", [first.id]);
        expect(dependent.recoveryReason).toBe(AGENT_RUN_DEPENDENCY_WAITING_REASON);

        provider.orchestration.onSessionSettled({
          runId: first.id,
          outcome: { kind: "completed", responseText: "first finding" },
        });

        await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledTimes(2));
        expect(provider.status(dependent.id)).toBe("starting");
        await provider.supervisor.stop(dependent.id);
        await provider.supervisor.stop(first.id);
      });

      it.each([
        [
          "was narrowed",
          (parent: ReturnType<typeof fullProvider>["parent"]) => {
            parent.grant = { ...authority, tools: false };
          },
        ],
        [
          "read untrusted content",
          (parent: ReturnType<typeof fullProvider>["parent"]) => {
            parent.tainted = true;
          },
        ],
        [
          "can no longer start helpers",
          (parent: ReturnType<typeof fullProvider>["parent"]) => {
            parent.startsHelpers = false;
          },
        ],
        [
          "was archived",
          (parent: ReturnType<typeof fullProvider>["parent"]) => {
            parent.thread = { lifecycle: "archived" };
          },
        ],
        [
          "was moved to another Project",
          (parent: ReturnType<typeof fullProvider>["parent"]) => {
            parent.thread = { lifecycle: "active", projectId: ids.project };
          },
        ],
      ])("ends a dependent without starting it when the parent %s", async (_name, change) => {
        const provider = fullProvider({ holderThreads: [], driverKind });
        const dependencies = new AgentRunDependencyScheduler({
          agentRuns: provider.persistence,
          orchestration: provider.orchestration,
        });
        provider.journal.subscribeCommitted((append) => dependencies.onCommittedAppend(append));
        const first = provider.delegate(ids.request);
        const dependent = provider.delegate(ids.requestChild, ids.thread, "plan", [first.id]);
        change(provider.parent);

        provider.orchestration.onSessionSettled({
          runId: first.id,
          outcome: { kind: "completed", responseText: "first finding" },
        });

        await vi.waitFor(() => expect(provider.status(dependent.id)).toBe("interrupted"));
        expect(provider.persistence.getById(dependent.id)?.recoveryReason).toMatch(
          /^authority-drift: /,
        );
        expect(provider.acquire).toHaveBeenCalledOnce();
        await provider.supervisor.stop(first.id);
      });

      it("ends a child queued for a run slot without starting it when the parent was narrowed", async () => {
        const provider = fullProvider({ holderThreads: [], driverKind, perThread: 1 });
        const first = provider.delegate(ids.request);
        const queued = provider.delegate(ids.requestChild);
        expect(queued).toMatchObject({
          lifecycleStatus: "waiting",
          recoveryReason: "provider-capacity-saturated",
        });
        provider.parent.grant = { ...authority, tools: false };

        provider.orchestration.onSessionSettled({
          runId: first.id,
          outcome: { kind: "completed", responseText: "first finding" },
        });

        expect(provider.status(queued.id)).toBe("interrupted");
        expect(provider.persistence.getById(queued.id)?.recoveryReason).toMatch(
          /^authority-drift: /,
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(provider.acquire).toHaveBeenCalledOnce();
        await provider.supervisor.stop(first.id);
      });
    },
  );

  describe("a sibling that becomes ready while the provider is full", () => {
    function dependentOfFullProvider(driverKind: "claude" | "codex") {
      // One slot is held elsewhere and the first helper takes the other, so the
      // provider is full the moment the dependent becomes ready.
      const provider = fullProvider({
        holderThreads: ["cccccccc-cccc-4ccc-8ccc-aaaaaaaaaaaa"],
        driverKind,
      });
      const dependencies = new AgentRunDependencyScheduler({
        agentRuns: provider.persistence,
        orchestration: provider.orchestration,
      });
      provider.journal.subscribeCommitted((append) => dependencies.onCommittedAppend(append));
      const first = provider.delegate(ids.request);
      const dependent = provider.delegate(ids.requestChild, ids.thread, "plan", [first.id]);
      return { provider, first, dependent };
    }

    it.each(["claude", "codex"] as const)(
      "asks the provider a bounded number of times, waits, and starts once a %s slot frees",
      async (driverKind) => {
        const { provider, first, dependent } = dependentOfFullProvider(driverKind);
        await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
        const prepareStart = vi.spyOn(provider.runtime, "prepareStart");

        provider.orchestration.onSessionSettled({
          runId: first.id,
          outcome: { kind: "completed", responseText: "first finding" },
        });
        // The dependent is judged ready on the next tick. Handing the run slot
        // back after the provider refused it used to pick this same run again
        // from inside the call, thousands of times, until the stack ran out.
        await vi.waitFor(() => expect(provider.status(dependent.id)).toBe("waiting"));
        await Promise.resolve();
        expect(prepareStart.mock.calls.length).toBeLessThanOrEqual(2);
        expect(provider.status(dependent.id)).toBe("waiting");
        expect(provider.orchestration.waitsForProviderSlot(dependent)).toBe(true);

        await provider.supervisor.stop(first.id);
        await vi.waitFor(() => expect(provider.status(dependent.id)).toBe("starting"));
        await provider.supervisor.stop(dependent.id);
      },
    );

    it("waits under the slot wait and its own clock, not under the reason it was parked for", async () => {
      const { provider, first, dependent } = dependentOfFullProvider("codex");
      expect(dependent.recoveryReason).toBe(AGENT_RUN_DEPENDENCY_WAITING_REASON);

      provider.orchestration.onSessionSettled({
        runId: first.id,
        outcome: { kind: "completed", responseText: "first finding" },
      });

      await vi.waitFor(() =>
        expect(provider.persistence.getById(dependent.id)?.recoveryReason).toBe(
          AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
        ),
      );
      const waiting = provider.persistence.getById(dependent.id);
      expect(waiting).toMatchObject({ lifecycleStatus: "waiting" });
      // It has not waited for a slot yet, so it is not ended as having waited.
      if (waiting === undefined) throw new Error("The dependent is gone.");
      provider.orchestration.retryProviderSlotWaiters(Date.parse(waiting.updatedAt));
      expect(provider.status(dependent.id)).toBe("waiting");
      await provider.supervisor.stop(first.id);
      await vi.waitFor(() => expect(provider.status(dependent.id)).toBe("starting"));
      await provider.supervisor.stop(dependent.id);
    });
  });

  describe("when a waiting helper's turn at a freed slot ends", () => {
    it.each([
      [
        "a spent spend ceiling",
        () => new AgentRunSessionError("spend-ceiling-exhausted", "The ceiling is used up."),
      ],
      [
        "a capacity refusal that waiting would not help",
        () =>
          new AgentRunSessionError("capacity-unavailable", "The quota is used up.", {
            waitsForCapacity: false,
          }),
      ],
    ])(
      "hands the freed run slot to the next queued child when %s ends the first",
      (_name, refusal) => {
        const calls: Array<string> = [];
        const prepareStart = vi.fn((run: { readonly id: AgentRunId }) => {
          calls.push(String(run.id));
          // A runs, B is refused, C is the one that should get the freed slot.
          if (calls.length === 2) throw refusal();
          return {
            start: (started: { readonly id: AgentRunId }) => ({
              runId: started.id,
              onSettled: () => undefined,
            }),
            release: () => undefined,
          };
        });
        const harness = createHarness(
          createInMemoryCapacityPort(() => ({ perThread: 8, onHost: 1 })),
          true,
          { prepareStart: prepareStart as never, start: vi.fn(), stop: async () => undefined },
        );
        const admit = (requestId: typeof ids.request) => {
          const admitted = harness.orchestration.admit({
            command: {
              ...requestCommand(requestId),
              requestedAuthority: { ...authority, network: false, subagents: false },
            },
            parentAuthority: authority,
            confirmed: true,
            liveAuthority: authority,
          });
          return admitted;
        };
        const first = admit(ids.request);
        if (first.kind !== "run-accepted") throw new Error("Expected the first child admitted");
        harness.orchestration.start(first.run.id, first.run.version, authority);
        const second = admit(ids.requestChild);
        const third = admit(decodeAgentRunRequestId("24242424-2424-4242-8242-242424242424"));
        if (second.kind !== "run-updated" || third.kind !== "run-updated") {
          throw new Error("Expected the later children queued for a run slot");
        }

        harness.orchestration.onSessionSettled({
          runId: first.run.id,
          outcome: { kind: "completed", responseText: "first finding" },
        });

        expect(harness.persistence.getById(second.run.id)?.lifecycleStatus).toBe("interrupted");
        expect(harness.persistence.getById(third.run.id)?.lifecycleStatus).toBe("starting");
        expect(calls).toEqual([String(first.run.id), String(second.run.id), String(third.run.id)]);
      },
    );
  });

  describe("when recording the end of a wait fails", () => {
    it.each([
      [
        "the helper's time ran out",
        (provider: ReturnType<typeof fullProvider>, helper: { readonly updatedAt: string }) =>
          provider.orchestration.retryProviderSlotWaiters(
            Date.parse(helper.updatedAt) + AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS,
          ),
      ],
      [
        "its parent no longer lets it start",
        (provider: ReturnType<typeof fullProvider>) => {
          provider.parent.tainted = true;
          provider.orchestration.retryProviderSlotWaiters(Date.parse(now));
        },
      ],
    ])(
      "keeps the helper where the next round finds it, so it still ends, when %s",
      (_name, end) => {
        const provider = fullProvider();
        const helper = provider.delegate();
        vi.spyOn(provider.persistence, "applyCommand").mockImplementationOnce(() => {
          throw new Error("journal unavailable");
        });

        expect(() => end(provider, helper)).toThrow("journal unavailable");

        expect(provider.status(helper.id)).toBe("waiting");
        expect(provider.orchestration.hasProviderSlotWaiters()).toBe(true);
        end(provider, helper);
        expect(provider.status(helper.id)).toBe("interrupted");
        expect(provider.orchestration.hasProviderSlotWaiters()).toBe(false);
      },
    );

    it("keeps a helper whose workspace was refused waiting when the refusal cannot be recorded", () => {
      let bound = true;
      const prepareStart = vi.fn(() => {
        throw new AgentRunSessionError("capacity-unavailable", "Full.", {
          waitsForCapacity: true,
        });
      });
      const harness = createHarness(
        createInMemoryCapacityPort(),
        true,
        { prepareStart, start: vi.fn(), stop: async () => undefined },
        undefined,
        undefined,
        { isCurrent: () => bound },
      );
      const workRoot: AgentRunWorkspaceReceipt = {
        kind: "work-root",
        mode: "work",
        projectId: ids.project as never,
        bindingRevisionId: "99999999-9999-4999-8999-999999999999" as never,
        canonicalRoot: "/work/project",
      };
      const admitted = harness.orchestration.admit({
        command: requestCommand(ids.request, workRoot, undefined, { ...routing, mode: "work" }),
        parentAuthority: authority,
        confirmed: true,
        liveAuthority: authority,
      });
      if (admitted.kind !== "run-accepted") throw new Error("Expected an admitted child");
      harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
      bound = false;
      vi.spyOn(harness.persistence, "applyCommand").mockImplementationOnce(() => {
        throw new Error("journal unavailable");
      });

      expect(() => harness.orchestration.retryProviderSlotWaiters(Date.parse(now))).toThrow(
        "journal unavailable",
      );
      expect(harness.orchestration.hasProviderSlotWaiters()).toBe(true);
      harness.orchestration.retryProviderSlotWaiters(Date.parse(now));

      expect(harness.persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("interrupted");
    });

    it("ends a sibling that was reopened for a start but could not be parked again, never leaving it Starting", async () => {
      const provider = fullProvider({
        holderThreads: ["cccccccc-cccc-4ccc-8ccc-aaaaaaaaaaaa"],
      });
      const dependencies = new AgentRunDependencyScheduler({
        agentRuns: provider.persistence,
        orchestration: provider.orchestration,
      });
      provider.journal.subscribeCommitted((append) => dependencies.onCommittedAppend(append));
      const first = provider.delegate(ids.request);
      const dependent = provider.delegate(ids.requestChild, ids.thread, "plan", [first.id]);
      const applyCommand = provider.persistence.applyCommand.bind(provider.persistence);
      vi.spyOn(provider.persistence, "applyCommand").mockImplementation((command, ...rest) => {
        if (command.kind === "wait-agent-run") throw new Error("journal unavailable");
        return applyCommand(command, ...rest);
      });

      provider.orchestration.onSessionSettled({
        runId: first.id,
        outcome: { kind: "completed", responseText: "first finding" },
      });

      await vi.waitFor(() => expect(provider.status(dependent.id)).toBe("interrupted"));
      expect(provider.persistence.getById(dependent.id)?.recoveryReason).toMatch(
        /^capacity-unavailable: /,
      );
      await provider.supervisor.stop(first.id);
    });
  });

  it("ends a waiting helper at its limit even while a slot just freed on its provider", () => {
    const provider = fullProvider();
    const helper = provider.delegate();
    const parkedAt = Date.parse(helper.updatedAt);

    provider.orchestration.retryProviderSlotWaiters(
      parkedAt + AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS,
      { mayTry: () => false },
    );

    expect(provider.status(helper.id)).toBe("interrupted");
  });

  it("asks again on a timer, so a limit that frees by the clock starts the helper without any turn ending", async () => {
    const provider = fullProvider({ deaf: true });
    const helper = provider.delegate();
    provider.finish(0);
    expect(provider.status(helper.id)).toBe("waiting");

    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());

    expect(provider.status(helper.id)).toBe("starting");
    await provider.supervisor.stop(helper.id);
  });

  it("keeps a helper waiting while its parent session is paused and starts it once the person resumes", async () => {
    let held = true;
    const provider = fullProvider({ parentSessions: { isHeld: () => held } });
    const helper = provider.delegate();

    provider.finish(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(provider.acquire).not.toHaveBeenCalled();
    expect(provider.status(helper.id)).toBe("waiting");
    expect(provider.orchestration.startsWithoutPerson(helper)).toBe(false);

    held = false;
    provider.slots.retryNow();

    await vi.waitFor(() => expect(provider.acquire).toHaveBeenCalledOnce());
    await provider.supervisor.stop(helper.id);
  });

  it("interrupts a helper that was waiting when the host restarted instead of starting it on its own", async () => {
    const provider = fullProvider();
    const helper = provider.delegate();

    provider.persistence.reconcileAfterRestart();

    expect(provider.persistence.getById(helper.id)).toMatchObject({
      lifecycleStatus: "interrupted",
      recoveryReason: "restart-without-resumable-execution",
    });
    provider.finish(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(provider.acquire).not.toHaveBeenCalled();
  });
});

describe("managed child continuation", () => {
  it.each(["dependency", "capacity"] as const)(
    "leaves a never-started %s wait unchanged after Resume and still releases it normally",
    async (kind) => {
      let slots = kind === "capacity" ? 1 : 4;
      const capacity = createInMemoryCapacityPort(() => ({ perThread: slots, onHost: slots }));
      const reserve = vi.spyOn(capacity, "tryReserve");
      const release = vi.spyOn(capacity, "release");
      const scratchRoot = vi.fn(() => "/scratch");
      const acquire = vi.fn(() => Effect.never);
      const runtime = createAgentRunSessionRuntime({
        capacityScheduler: makeProviderCapacityScheduler({
          now: () => 0,
          random: () => 0,
          maxRetryJitterMs: 0,
          ambiguousReservationTtlMs: 1000,
        }),
        resolveDriver: () => ({ kind: "codex", probe: () => Effect.never, acquire }),
        supportsResume: () => true,
        sessionStore: { read: () => undefined, write: () => true },
        context: { resolve: () => [] },
        scratchRoot,
        uuid: () => ids.run,
      });
      const start = vi.fn((run: Parameters<typeof runtime.start>[0]) => ({
        runId: run.id,
        onSettled: () => undefined,
      }));
      // This test counts fresh starts through `start`, so the port offers no
      // prepared start that would bypass it.
      const { prepareStart: _prepareStart, ...runtimeWithoutPreparedStart } = runtime;
      const supervisor = new AgentRunSessionSupervisor({
        port: { ...runtimeWithoutPreparedStart, start },
      });
      const harness = createHarness(capacity, true, supervisor);
      const scheduler = new AgentRunDependencyScheduler({
        agentRuns: harness.persistence,
        orchestration: harness.orchestration,
      });
      harness.journal.subscribeCommitted((append) => scheduler.onCommittedAppend(append));
      const first = harness.orchestration.admit({
        command: {
          ...requestCommand(),
          requestedAuthority: { ...authority, network: false, subagents: false },
        },
        parentAuthority: authority,
        liveAuthority: authority,
        confirmed: true,
      });
      if (first.kind !== "run-accepted") throw new Error("Expected admitted first child");
      harness.orchestration.start(first.run.id, first.run.version, authority);
      const waiting = harness.orchestration.admit({
        command: {
          ...requestCommand(ids.requestChild),
          requestedAuthority: { ...authority, network: false, subagents: false },
          ...(kind === "dependency" ? { dependsOn: [first.run.id] } : {}),
        },
        parentAuthority: authority,
        liveAuthority: authority,
        confirmed: true,
      });
      if (waiting.kind !== "run-updated") throw new Error("Expected waiting child");
      expect(waiting.run.recoveryReason).toBe(
        kind === "dependency" ? AGENT_RUN_DEPENDENCY_WAITING_REASON : "provider-capacity-saturated",
      );
      // A slot can open without either scheduler dispatching yet. Resume must still
      // leave this never-started child to its original scheduler.
      slots = 4;
      const events = () =>
        harness.connection.prepare("SELECT * FROM event_journal ORDER BY global_sequence").all();
      const beforeEvents = events();
      const beforeReserve = reserve.mock.calls.length;
      const beforeRelease = release.mock.calls.length;
      const result = await harness.orchestration.resume(
        waiting.run.id,
        waiting.run.version,
        authority,
      );
      expect(harness.persistence.getById(waiting.run.id)).toEqual(waiting.run);
      expect(events()).toEqual(beforeEvents);
      expect(reserve).toHaveBeenCalledTimes(beforeReserve);
      expect(release).toHaveBeenCalledTimes(beforeRelease);
      expect(scratchRoot).not.toHaveBeenCalled();
      expect(acquire).not.toHaveBeenCalled();
      expect(result).toEqual(
        kind === "dependency"
          ? { kind: "run-updated", run: waiting.run }
          : {
              kind: "run-command-failed",
              reason: "unsupported-transition",
              message:
                "This child has no saved session to resume; its existing wait remains unchanged.",
            },
      );
      harness.orchestration.onSessionSettled({
        runId: first.run.id,
        outcome: { kind: "completed", responseText: "Dependency finished" },
      });
      await vi.waitFor(() =>
        expect(harness.persistence.getById(waiting.run.id)?.lifecycleStatus).toBe("starting"),
      );
      expect(harness.persistence.getById(waiting.run.id)).not.toHaveProperty("recoveryReason");
      expect(start.mock.calls.map(([run]) => run.id)).toEqual([first.run.id, waiting.run.id]);
    },
  );

  it("resumes a waiting child through its saved session and reserves a new live slot", async () => {
    const start = vi.fn();
    const resume = vi.fn();
    const capacity = createInMemoryCapacityPort();
    const reserve = vi.spyOn(capacity, "tryReserve");
    const harness = createHarness(capacity, true, { start, resume, stop: async () => undefined });
    const admitted = harness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      liveAuthority: authority,
      confirmed: true,
    });
    if (admitted.kind !== "run-accepted") throw new Error("Fixture was not admitted");
    harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
    const waited = harness.orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "waiting", reason: "Needs a follow-up" },
    });
    if (waited?.kind !== "run-updated") throw new Error("Fixture did not wait");
    const continued = await harness.orchestration.resume(
      waited.run.id,
      waited.run.version,
      authority,
    );
    expect(continued).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "starting" } });
    expect(start).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it("preserves an honest resume refusal and never retries the original task automatically", async () => {
    const start = vi.fn();
    const resume = vi.fn(() => {
      throw new AgentRunSessionError(
        "resume-unavailable",
        "The saved session is unavailable. Use Retry.",
      );
    });
    const capacity = createInMemoryCapacityPort();
    const release = vi.spyOn(capacity, "release");
    const harness = createHarness(capacity, true, { start, resume, stop: async () => undefined });
    const admitted = harness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      liveAuthority: authority,
      confirmed: true,
    });
    if (admitted.kind !== "run-accepted") throw new Error("Fixture was not admitted");
    harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
    const waited = harness.orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "waiting", reason: "Provider wait" },
    });
    if (waited?.kind !== "run-updated") throw new Error("Fixture did not wait");
    const continued = await harness.orchestration.resume(
      waited.run.id,
      waited.run.version,
      authority,
    );
    expect(continued).toMatchObject({
      kind: "run-updated",
      run: { lifecycleStatus: "waiting", recoveryReason: expect.stringContaining("Retry") },
    });
    expect(start).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it.each(["waiting", "completed"] as const)(
    "leaves a %s child unchanged when its execution backend cannot resume",
    async (status) => {
      const start = vi.fn();
      const harness = createHarness(createInMemoryCapacityPort(), true, {
        start,
        stop: async () => undefined,
      });
      const admitted = harness.orchestration.admit({
        command: requestCommand(),
        parentAuthority: authority,
        liveAuthority: authority,
        confirmed: true,
      });
      if (admitted.kind !== "run-accepted") throw new Error("Fixture was not admitted");
      harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
      const waited = harness.orchestration.onSessionSettled({
        runId: admitted.run.id,
        outcome:
          status === "waiting"
            ? { kind: "waiting", reason: "Provider wait" }
            : { kind: "completed", responseText: "Retained reply" },
      });
      if (waited?.kind !== "run-updated") throw new Error("Fixture did not wait");
      expect(
        await harness.orchestration.resume(waited.run.id, waited.run.version, authority, {
          message: "Continue",
        }),
      ).toMatchObject({
        kind: "run-command-failed",
        message: expect.stringContaining(
          status === "completed" ? "Start a new delegation from the parent." : "Retry",
        ),
      });
      expect(harness.persistence.getById(waited.run.id)).toEqual(waited.run);
      expect(start).toHaveBeenCalledOnce();
    },
  );
});

it("starts another capacity waiter without restarting a continuation whose resume cannot be persisted", async () => {
  const start = vi.fn();
  const resume = vi.fn();
  const capacity = createInMemoryCapacityPort(() => ({ perThread: 1, onHost: 1 }));
  const release = vi.spyOn(capacity, "release");
  const harness = createHarness(capacity, true, { start, resume, stop: async () => undefined });
  const admitted = harness.orchestration.admit({
    command: requestCommand(),
    parentAuthority: authority,
    liveAuthority: authority,
    confirmed: true,
  });
  if (admitted.kind !== "run-accepted") throw new Error("Fixture was not admitted");
  harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
  const waited = harness.orchestration.onSessionSettled({
    runId: admitted.run.id,
    outcome: { kind: "waiting", reason: "Provider wait" },
  });
  if (waited?.kind !== "run-updated") throw new Error("Fixture did not wait");
  // A saved continuation can itself be capacity-eligible. It must not be
  // mistaken for a fresh start when its resume transaction fails.
  const resuming = harness.persistence.applyCommand({
    kind: "resume-agent-run",
    runId: waited.run.id,
    expectedVersion: waited.run.version,
  });
  if (resuming.kind !== "run-updated") throw new Error("Fixture did not resume");
  const continuation = harness.persistence.applyCommand({
    kind: "wait-agent-run",
    runId: resuming.run.id,
    expectedVersion: resuming.run.version,
    recoveryReason: "provider-capacity-saturated",
  });
  if (continuation.kind !== "run-updated") throw new Error("Fixture did not park");
  const blocker = capacity.tryReserve({
    runId: decodeAgentRunId(randomUUID()),
    parentThreadId: otherThread,
    providerInstanceId: ids.provider,
  });
  if (blocker.status !== "reserved") throw new Error("Fixture did not reserve the slot");
  const next = harness.orchestration.admit({
    command: requestCommand(ids.requestChild),
    parentAuthority: authority,
    liveAuthority: authority,
    confirmed: true,
  });
  if (next.kind !== "run-updated") throw new Error("Fixture did not queue the next child");
  expect(next.run).toMatchObject({
    lifecycleStatus: "waiting",
    recoveryReason: "provider-capacity-saturated",
  });
  capacity.release(blocker.reservationId);
  // The journal fails once after Resume reserved the freed slot; subsequent
  // writes can admit the independent waiter normally.
  vi.spyOn(harness.journal, "append").mockImplementationOnce(() => {
    throw new Error("Journal unavailable");
  });
  await expect(
    harness.orchestration.resume(continuation.run.id, continuation.run.version, authority),
  ).rejects.toThrow("Journal unavailable");
  expect(resume).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(3);
  expect(harness.persistence.getById(continuation.run.id)).toEqual(continuation.run);
  expect(harness.persistence.getById(next.run.id)?.lifecycleStatus).toBe("starting");
  expect(start.mock.calls.map(([run]) => run.id)).toEqual([admitted.run.id, next.run.id]);
});

it("collects after failed delivery before following up and preserves both journaled settlements", async () => {
  const outcome = "failed" as const;
  const resume = vi.fn();
  const harness = createHarness(undefined, true, {
    start: vi.fn(),
    resume,
    checkResume: () => ({ status: "ready" }),
    stop: async () => undefined,
  });
  const { orchestration, persistence } = harness;
  const admitted = orchestration.admit({
    command: requestCommand(),
    parentAuthority: authority,
    confirmed: true,
    liveAuthority: authority,
  });
  if (admitted.kind !== "run-accepted") throw new Error("admission failed");
  orchestration.start(admitted.run.id, admitted.run.version, authority);
  orchestration.onSessionSettled({
    runId: admitted.run.id,
    outcome: { kind: "completed", responseText: "First reply" },
  });
  const completed = persistence.getById(admitted.run.id);
  if (completed?.result === undefined) throw new Error("completion failed");
  expect(
    await orchestration.resume(completed.id, completed.version, authority, {
      message: "Too early",
    }),
  ).toMatchObject({
    kind: "run-command-failed",
    message: "Collect the current result or wait for delivery to the parent before following up.",
  });
  expect(persistence.getById(completed.id)).toEqual(completed);
  expect(persistence.resultText(completed.id)).toBe("First reply");
  expect(resume).not.toHaveBeenCalled();
  const undelivered = persistence.applyCommand({
    kind: "settle-agent-run-result-delivery",
    runId: completed.id,
    expectedVersion: completed.version,
    outcome,
  });
  if (undelivered.kind !== "run-updated") throw new Error("delivery settlement failed");
  expect(
    await orchestration.resume(completed.id, undelivered.run.version, authority, {
      message: "Still too early",
    }),
  ).toMatchObject({ kind: "run-command-failed" });
  expect(persistence.getById(completed.id)).toEqual(undelivered.run);
  const collected = collectAgentRunResult(persistence, undelivered.run, "First reply", () => true);
  expect(collected).toMatchObject({
    status: "completed",
    text: "First reply",
    generation: 1,
    version: undelivered.run.version + 1,
  });
  persistence.rebuildFromJournal();
  const consumed = persistence.getById(completed.id);
  if (consumed === undefined) throw new Error("missing collected run");
  expect(consumed).toMatchObject({
    version: undelivered.run.version + 1,
    resultDelivery: { outcome: "consumed" },
    result: completed.result,
  });
  expect(persistence.resultText(completed.id)).toBe("First reply");
  const settlementReplay = harness.store.replayAll(100);
  if (settlementReplay.status !== "ok") throw new Error("settlement replay failed");
  const settlements = settlementReplay.events
    .filter((event) => event.eventName === AGENT_RUN_RESULT_DELIVERY_SETTLED)
    .map((event) => Schema.decodeUnknownSync(AgentRunResultDeliverySettled)(event.payload));
  expect(settlements).toMatchObject([
    { version: undelivered.run.version, delivery: { outcome } },
    { version: consumed.version, delivery: { outcome: "consumed" } },
  ]);
  const acknowledged = persistence.applyCommand({
    kind: "acknowledge-agent-run-result",
    runId: completed.id,
    expectedVersion: consumed.version,
  });
  if (acknowledged.kind !== "run-updated") throw new Error("acknowledgement failed");
  const next = await orchestration.resume(completed.id, acknowledged.run.version, authority, {
    message: "Explain the evidence",
  });
  expect(next).toMatchObject({
    kind: "run-updated",
    run: { generation: 2, lifecycleStatus: "starting" },
  });
  expect(resume).toHaveBeenCalledWith(expect.objectContaining({ generation: 2 }), {
    message: "Explain the evidence",
  });
  expect(persistence.getById(completed.id)?.result).toBeUndefined();
  expect(persistence.getById(completed.id)?.resultDelivery).toBeUndefined();
  persistence.rebuildFromJournal();
  expect(persistence.getById(completed.id)).toMatchObject({
    generation: 2,
    resultAcknowledgement: { required: false, acknowledged: false },
  });
  expect(persistence.getById(completed.id)?.result).toBeUndefined();
  expect(persistence.getById(completed.id)?.resultDelivery).toBeUndefined();
  orchestration.onSessionSettled({
    runId: completed.id,
    outcome: { kind: "completed", responseText: "Second reply" },
  });
  persistence.rebuildFromJournal();
  const followup = persistence.getById(completed.id);
  expect(followup).toMatchObject({
    lifecycleStatus: "completed",
    generation: 2,
    result: { reference: `octant://agent-run/${completed.id}/result/2` },
    resultAcknowledgement: { required: true, acknowledged: false },
  });
  expect(persistence.resultText(completed.id)).toBe("Second reply");
  expect(
    readAgentRunResultText(harness.connection, {
      runId: completed.id,
      reference: completed.result.reference,
    }),
  ).toBe("First reply");
  const rebuilt = new AgentRunProjection();
  const replay = harness.store.replayAll(100);
  if (replay.status !== "ok") throw new Error("replay failed");
  for (const event of replay.events) rebuilt.apply(harness.connection, event);
  expect(rebuilt.getById(completed.id)).toEqual(followup);
  if (followup === undefined) throw new Error("missing follow-up");
  expect(
    persistence.applyCommand({
      kind: "settle-agent-run-result-delivery",
      runId: completed.id,
      expectedVersion: followup.version,
      generation: 1,
      outcome: "delivered",
    }),
  ).toMatchObject({ kind: "run-command-failed" });
  expect(
    persistence.applyCommand({
      kind: "settle-agent-run-result-delivery",
      runId: completed.id,
      expectedVersion: followup.version,
      generation: 2,
      outcome: "delivered",
    }),
  ).toMatchObject({ kind: "run-updated" });
});

it("keeps completion unchanged when follow-up resume evidence, authority or capacity is unavailable", async () => {
  const resume = vi.fn();
  const checkResume = vi.fn((): { status: "ready" } | { status: "refused"; message: string } => ({
    status: "refused",
    message: "No compatible cursor",
  }));
  const capacity = createInMemoryCapacityPort();
  const reserve = vi.spyOn(capacity, "tryReserve");
  const { orchestration, persistence, approvals } = createHarness(capacity, true, {
    start: vi.fn(),
    resume,
    checkResume,
    stop: async () => undefined,
  });
  const admitted = orchestration.admit({
    command: requestCommand(),
    parentAuthority: authority,
    confirmed: true,
    liveAuthority: authority,
  });
  if (admitted.kind !== "run-accepted") throw new Error("admission failed");
  orchestration.start(admitted.run.id, admitted.run.version, authority);
  orchestration.onSessionSettled({
    runId: admitted.run.id,
    outcome: { kind: "completed", responseText: "Keep this reply" },
  });
  const finished = persistence.getById(admitted.run.id);
  if (finished === undefined) throw new Error("completion failed");
  const delivered = persistence.applyCommand({
    kind: "settle-agent-run-result-delivery",
    runId: finished.id,
    expectedVersion: finished.version,
    generation: finished.generation ?? 1,
    outcome: "delivered",
  });
  if (delivered.kind !== "run-updated") throw new Error("delivery failed");
  const completed = delivered.run;
  reserve.mockClear();
  expect(
    await orchestration.resume(completed.id, completed.version, authority, { message: "Continue" }),
  ).toMatchObject({ kind: "run-command-failed" });
  expect(reserve).not.toHaveBeenCalled();
  checkResume.mockReturnValue({ status: "ready" });
  expect(await orchestration.resume(completed.id, completed.version, authority)).toMatchObject({
    kind: "run-command-failed",
  });
  approvals.isCurrent = () => false;
  expect(
    await orchestration.resume(completed.id, completed.version, authority, { message: "Continue" }),
  ).toMatchObject({ kind: "run-command-failed" });
  approvals.isCurrent = () => true;
  reserve.mockReturnValue({ status: "queued", scope: "host", reason: "full" });
  expect(
    await orchestration.resume(completed.id, completed.version, authority, { message: "Continue" }),
  ).toMatchObject({ kind: "run-command-failed", reason: "limit-reached" });
  expect(persistence.getById(completed.id)).toEqual(completed);
  expect(resume).not.toHaveBeenCalled();
});

it("refuses completed-child follow-ups at the existing unfinished-child admission limit", async () => {
  const resume = vi.fn();
  const { orchestration, persistence } = createHarness(undefined, true, {
    start: vi.fn(),
    resume,
    checkResume: () => ({ status: "ready" }),
    stop: async () => undefined,
  });
  const admitted = orchestration.admit({
    command: requestCommand(),
    parentAuthority: authority,
    confirmed: true,
    liveAuthority: authority,
  });
  if (admitted.kind !== "run-accepted") throw new Error("admission failed");
  orchestration.start(admitted.run.id, admitted.run.version, authority);
  orchestration.onSessionSettled({
    runId: admitted.run.id,
    outcome: { kind: "completed", responseText: "Completed" },
  });
  const finished = persistence.getById(admitted.run.id);
  if (finished === undefined) throw new Error("completion failed");
  const delivered = persistence.applyCommand({
    kind: "settle-agent-run-result-delivery",
    runId: finished.id,
    expectedVersion: finished.version,
    generation: finished.generation ?? 1,
    outcome: "delivered",
  });
  if (delivered.kind !== "run-updated") throw new Error("delivery failed");
  const completed = delivered.run;
  for (let i = 0; i < 16; i++) {
    const requested = persistence.requestRun({
      command: requestCommand(
        decodeAgentRunRequestId(`bbbbbbbb-bbbb-4bbb-8bbb-${i.toString(16).padStart(12, "0")}`),
      ),
      parentAuthority: authority,
      confirmed: true,
    });
    expect(requested.kind).toBe("run-accepted");
  }
  expect(
    await orchestration.resume(completed.id, completed.version, authority, { message: "Continue" }),
  ).toMatchObject({ kind: "run-command-failed", reason: "limit-reached" });
  expect(persistence.getById(completed.id)).toEqual(completed);
  expect(resume).not.toHaveBeenCalled();
});

it.each(["workspace-refused", "stale-version", "authority-revoked", "accepted"] as const)(
  "rechecks a completed child's async preflight before mutation: %s",
  async (scenario) => {
    let finish:
      | ((value: { status: "ready" } | { status: "refused"; message: string }) => void)
      | undefined;
    const readiness = new Promise<{ status: "ready" } | { status: "refused"; message: string }>(
      (resolve) => {
        finish = resolve;
      },
    );
    let bound = false;
    const acquired = vi.fn();
    const resume = vi.fn(() => {
      void Promise.resolve().then(() => acquired(bound));
    });
    const capacity = createInMemoryCapacityPort();
    const reserve = vi.spyOn(capacity, "tryReserve");
    const harness = createHarness(capacity, true, {
      start: vi.fn(),
      resume,
      checkResume: () => readiness,
      stop: async () => undefined,
    });
    const admitted = harness.orchestration.admit({
      command: requestCommand(),
      parentAuthority: authority,
      liveAuthority: authority,
      confirmed: true,
    });
    if (admitted.kind !== "run-accepted") throw new Error("Expected admitted child");
    harness.orchestration.start(admitted.run.id, admitted.run.version, authority);
    harness.orchestration.onSessionSettled({
      runId: admitted.run.id,
      outcome: { kind: "completed", responseText: "Retained original reply" },
    });
    const completed = harness.persistence.getById(admitted.run.id);
    if (completed === undefined) throw new Error("Expected completed child");
    const delivered = harness.persistence.applyCommand({
      kind: "settle-agent-run-result-delivery",
      runId: completed.id,
      expectedVersion: completed.version,
      generation: completed.generation ?? 1,
      outcome: "delivered",
    });
    if (delivered.kind !== "run-updated") throw new Error("Expected delivered result");
    reserve.mockClear();
    const accepted = vi.fn(() => {
      bound = true;
    });
    let live: AgentRunAuthority | undefined = authority;
    const pending = harness.orchestration.resume(completed.id, delivered.run.version, authority, {
      message: "Continue with the evidence",
      resolveLiveAuthority: () => live,
      onExecutionAccepted: accepted,
    });
    expect(harness.persistence.getById(completed.id)).toEqual(delivered.run);
    expect(reserve).not.toHaveBeenCalled();
    if (scenario === "stale-version")
      harness.persistence.applyCommand({
        kind: "acknowledge-agent-run-result",
        runId: completed.id,
        expectedVersion: delivered.run.version,
      });
    if (scenario === "authority-revoked") live = undefined;
    const before = harness.persistence.getById(completed.id);
    const events = () =>
      harness.connection.prepare("SELECT * FROM event_journal ORDER BY global_sequence").all();
    const beforeEvents = events();
    finish?.(
      scenario === "workspace-refused"
        ? { status: "refused", message: "Original workspace is gone" }
        : { status: "ready" },
    );
    const result = await pending;
    if (scenario === "accepted") {
      expect(result).toMatchObject({
        kind: "run-updated",
        run: { generation: 2, lifecycleStatus: "starting" },
      });
      expect(accepted).toHaveBeenCalledOnce();
      expect(acquired).toHaveBeenCalledExactlyOnceWith(true);
    } else {
      expect(result).toMatchObject({
        kind: "run-command-failed",
        reason: scenario === "stale-version" ? "stale-version" : "unsupported-transition",
      });
      expect(harness.persistence.getById(completed.id)).toEqual(before);
      expect(events()).toEqual(beforeEvents);
      expect(reserve).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
      expect(accepted).not.toHaveBeenCalled();
    }
  },
);
