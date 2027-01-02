import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeAgentRunId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeSiblingThreadId,
  decodeUtcTimestamp,
  decodeProviderModelId,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunCommand,
} from "@octant/contracts";
import {
  AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
  evaluateAgentRunCommand,
  remoteSiblingThreadReference,
} from "@octant/domain";
import type { AgentRunNativeCapabilityEvidence } from "@octant/domain/agent-run-control-policy";
import { modelRolesForHelpers } from "@octant/domain/model-role-names";
import { createPeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { boundedToolResultJson } from "../providers/toolResultJson";
import { HOST_DRAINING_REFUSAL } from "../hostDrain";
import { createAgentsManagedTools, type AgentsToolTarget } from "./agentRunManagedTools";
import { answerChildQuestionAsAgent, childWaitsOnPerson } from "./childPendingRequests";
import { ChildQuestionReports } from "./childQuestionReports";
import { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import type { AgentRunControlParentFacts } from "./agentRunControlService";
import type { AgentRunOrchestrationService } from "./agentRunOrchestrationService";
import type { AgentRunParentSummaryEntry } from "./agentRunProjection";

const ids = {
  thread: "00000000-0000-4000-8000-000000000020",
  window: "window-1",
  provider: decodeProviderInstanceId("00000000-0000-4000-8000-000000000001"),
  run: "00000000-0000-4000-8000-0000000000a1",
  project: "00000000-0000-4000-8000-0000000000b1",
  member: "00000000-0000-4000-8000-0000000000c1",
  targetProject: "00000000-0000-4000-8000-0000000000b2",
};

const authority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: true,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

const ineligibleNative: AgentRunNativeCapabilityEvidence = {
  claimedNativeSupport: "unsupported",
  workspace: false,
  authority: false,
  observability: false,
  cancellation: false,
  steering: false,
  recovery: false,
};

function parentFacts(): AgentRunControlParentFacts {
  return {
    parentMode: "chat",
    parentAuthority: authority,
    liveAuthority: authority,
    workspaceParent: { threadId: ids.thread, mode: "chat" },
    parentRoute: {
      providerInstanceId: ids.provider,
      modelId: decodeProviderModelId("gpt-4o"),
    },
  };
}

function queuedRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: ids.run,
    parentThreadId: ids.thread,
    lifecycleStatus: "queued",
    version: 1,
    ...overrides,
  } as AgentRun;
}

const TARGETS: ReadonlyArray<AgentsToolTarget> = [
  {
    providerInstanceId: String(ids.provider),
    displayName: "OpenAI",
    driverKind: "openai",
    modelIds: ["gpt-4o", "gpt-4o-mini"],
  },
];

function tool(
  options: {
    posture?: "off" | "automatic";
    noRouting?: boolean;
    inheritParentRoute?: boolean;
    tainted?: boolean;
    targets?: ReadonlyArray<AgentsToolTarget>;
    admitted?: {
      admit?: (command: unknown) => ReturnType<AgentRunOrchestrationService["admit"]>;
      start?: () => ReturnType<AgentRunOrchestrationService["start"]>;
    };
    resume?: AgentRunOrchestrationService["resume"];
    steer?: AgentRunOrchestrationService["steer"];
    runs?: ReadonlyArray<AgentRun>;
    summary?: ReadonlyArray<AgentRunParentSummaryEntry>;
    authorizeCancel?: (run: AgentRun) => boolean;
    mode?: ThreadRoute;
    ingestion?: "recorded" | "refused";
    strict?: boolean;
    childMarked?: boolean;
    drainRefusal?: () => string | undefined;
    resultTexts?: Readonly<Record<string, string>>;
    now?: () => number;
    sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
    structuredOutputs?: StructuredOutputStore;
    waitReads?: Parameters<typeof childWaitsOnPerson>[0];
    parent?: Partial<AgentRunControlParentFacts>;
    authorizeCreation?: AgentRunControlAdmissionDependencies["authorizeCreation"];
    workspace?: AgentRunControlAdmissionDependencies["workspace"];
    listTargetsAt?: (executionPolicy?: string) => ReadonlyArray<AgentsToolTarget>;
    listUnavailableTargets?: Parameters<
      typeof createAgentsManagedTools
    >[0]["listUnavailableTargets"];
    remoteDelegation?: Parameters<typeof createAgentsManagedTools>[0]["remoteDelegation"];
    askRemoteQuestionAnswer?: Parameters<
      typeof createAgentsManagedTools
    >[0]["askRemoteQuestionAnswer"];
    questionReports?: ChildQuestionReports;
    parentTurnId?: string;
    shieldReviewsHelpers?:
      | boolean
      | ((target: { readonly providerInstanceId: string; readonly modelId: string }) => boolean);
    answerChildQuestion?: Parameters<typeof createAgentsManagedTools>[0]["answerChildQuestion"];
    paused?: boolean;
    askMarkedDelegation?: () => Promise<boolean>;
    /** Where the calling turn came from; absent, the host names none. */
    coordinatorScopeOrigin?: Parameters<
      typeof createAgentsManagedTools
    >[0]["coordinatorScopeOrigin"];
  } = {},
) {
  const calls: string[] = [];
  const ingested: string[] = [];
  const settlements: AgentRunCommand[] = [];
  const admitted: Array<{ readonly liveAuthority?: AgentRunAuthority }> = [];
  const decisions: string[] = [];
  const runs = [...(options.runs ?? [])];
  return {
    calls,
    admitted,
    decisions,
    settlements,
    ingested,
    currentRuns: () => runs,
    set: createAgentsManagedTools({
      admission: {
        ...(options.drainRefusal === undefined ? {} : { drainRefusal: options.drainRefusal }),
        ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
        persistence: { getByRequestId: () => undefined },
        orchestration: {
          admit: (input: { command: unknown; liveAuthority?: AgentRunAuthority }) => {
            calls.push("admit");
            admitted.push(input);
            const admit = options.admitted?.admit;
            if (admit !== undefined) return admit(input.command);
            return { kind: "run-accepted", run: queuedRun() } as never;
          },
        },
        settings: { current: () => ({ creationPosture: options.posture ?? "automatic" }) },
        providerReadiness: { isReady: () => true },
        uuid: () => "00000000-0000-4000-8000-0000000000ff",
        authorizeCreation: (request) => {
          calls.push("authorize");
          if (options.authorizeCreation !== undefined) {
            return options.authorizeCreation(request);
          }
          return { ...parentFacts(), ...options.parent };
        },
        nativeEvidence: () => ineligibleNative,
      },
      orchestration: {
        start: () => {
          calls.push("start");
          const start = options.admitted?.start;
          if (start !== undefined) return start();
          return {
            kind: "run-updated",
            run: queuedRun({ lifecycleStatus: "running" }),
          } as never;
        },
        // The host records which children wait for a slot; the stub reads the reason.
        waitsForProviderSlot: (run) =>
          run.lifecycleStatus === "waiting" &&
          (runs.find((known) => String(known.id) === String(run.id))?.recoveryReason ??
            (run as AgentRun).recoveryReason) === AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
        cancelLeafFirst: async () => {
          calls.push("cancel");
          return [
            { kind: "run-updated", run: queuedRun({ lifecycleStatus: "cancelled" }) },
          ] as never;
        },
        ...(options.resume === undefined ? {} : { resume: options.resume }),
        ...(options.steer === undefined ? {} : { steer: options.steer }),
      },
      ...(options.coordinatorScopeOrigin === undefined
        ? {}
        : { coordinatorScopeOrigin: options.coordinatorScopeOrigin }),
      persistence: {
        lowerScopeOrigin: (runId, origin) => {
          calls.push(`lower ${String(runId)} ${JSON.stringify(origin)}`);
        },
        parentRunFacts: () => options.summary ?? [],
        getById: (runId) => runs.find((run) => String(run.id) === String(runId)),
        applyCommand: (command) => {
          settlements.push(command);
          const index = runs.findIndex((run) => String(run.id) === String(command.runId));
          const run = evaluateAgentRunCommand(
            runs[index],
            command,
            decodeUtcTimestamp("2026-10-03T12:00:00.000Z"),
          );
          runs[index] = run;
          return { kind: "run-updated", run };
        },
        resultText: (runId) =>
          options.resultTexts?.[String(runId)] ??
          (String(runId) === ids.run ? "child reply" : undefined),
      },
      mode: options.mode ?? "chat",
      windowId: ids.window,
      parentThreadId: ids.thread,
      projectId: ids.project,
      ...(options.shieldReviewsHelpers === undefined
        ? {}
        : {
            shieldReviewsHelpers: (target: {
              readonly providerInstanceId: string;
              readonly modelId: string;
            }) =>
              typeof options.shieldReviewsHelpers === "function"
                ? options.shieldReviewsHelpers(target)
                : options.shieldReviewsHelpers === true,
          }),
      ...(options.structuredOutputs === undefined
        ? {}
        : { structuredOutputs: options.structuredOutputs }),
      listTargets: (executionPolicy) =>
        options.listTargetsAt?.(executionPolicy) ?? options.targets ?? TARGETS,
      ...(options.listUnavailableTargets === undefined
        ? {}
        : { listUnavailableTargets: options.listUnavailableTargets }),
      ...(options.remoteDelegation === undefined
        ? {}
        : { remoteDelegation: options.remoteDelegation }),
      ...(options.askRemoteQuestionAnswer === undefined
        ? {}
        : { askRemoteQuestionAnswer: options.askRemoteQuestionAnswer }),
      recordRemoteResultIngestion: () => {
        if (options.ingestion === "refused") return false;
        ingested.push("remote");
        return true;
      },
      isTainted: () => options.tainted ?? false,
      ...(options.paused === undefined ? {} : { isPaused: () => options.paused === true }),
      ...(options.askMarkedDelegation === undefined
        ? {}
        : { askMarkedDelegation: options.askMarkedDelegation }),
      ...(options.strict === undefined ? {} : { strict: () => options.strict === true }),
      ...(options.childMarked === undefined
        ? {}
        : { childMarked: () => options.childMarked === true }),
      ...(options.noRouting
        ? {}
        : {
            routing: {
              router: {
                resolve: (req) =>
                  ({
                    kind: options.inheritParentRoute ? "inherited-parent" : "primary",
                    job: "researcher",
                    slotId: "default",
                    decidedAt: "2026-10-03T10:00:00.000Z",
                    rejected: [],
                    candidate:
                      options.inheritParentRoute && req.inheritParent !== undefined
                        ? req.inheritParent
                        : {
                            hostId: "00000000-0000-4000-8000-0000000000aa",
                            providerInstanceId: ids.provider,
                            modelId: "gpt-4o",
                          },
                  }) as never,
              },
              // This stand-in router answers by fixture option, whichever way it is asked.
              modelRolesApply: () => options.inheritParentRoute !== true,
              modelRoles: () => modelRolesForHelpers({ slots: [] }),
              recordDecision: (_parent, decision) => {
                decisions.push(decision.kind);
              },
            },
          }),
      authorizeCancel: options.authorizeCancel ?? (() => true),
      recordResultIngestion: (run) => {
        if (options.ingestion === "refused") return false;
        ingested.push(String(run.id));
        return true;
      },
      uuid: () => "00000000-0000-4000-8000-0000000000ee",
      ...(options.now === undefined ? {} : { now: options.now }),
      sleep: options.sleep ?? (() => Promise.resolve()),
      ...(options.waitReads === undefined
        ? {}
        : {
            childWaitsOnPerson: (run: AgentRun) =>
              childWaitsOnPerson(
                options.waitReads as Parameters<typeof childWaitsOnPerson>[0],
                run,
              ),
          }),
      ...(options.questionReports === undefined
        ? {}
        : { childQuestionReports: options.questionReports }),
      ...(options.parentTurnId === undefined ? {} : { parentTurnId: options.parentTurnId }),
      ...(options.answerChildQuestion === undefined
        ? {}
        : { answerChildQuestion: options.answerChildQuestion }),
    }),
  };
}

function call(set: ReturnType<typeof tool>["set"], input: unknown) {
  return set.execute({
    name: "octant_agents",
    inputJson: JSON.stringify(input),
  });
}

describe("agents managed tools", () => {
  it.each([
    ["chat", ["research"]],
    ["work", ["research", "implementation", "review"]],
    ["code", ["implementation", "review"]],
  ] as const)("offers only roles a %s lead can delegate", (mode, roles) => {
    const definition = tool({ mode }).set.definitions.find(
      (entry) => entry.name === "octant_agents",
    );
    expect(definition?.inputSchema).toMatchObject({ properties: { role: { enum: roles } } });
  });

  it("tells the lead how to divide edits safely and check the combined result", () => {
    const { set } = tool({ mode: "code" });
    const guide = set.definitions.find((tool) => tool.name === "octant_agents")?.description;
    expect(guide).toContain("separate worktree");
    expect(tool({ mode: "work" }).set.definitions[0]?.description).toContain(
      "Helpers share this folder",
    );
    expect(guide).toContain("Plan stays read-only");
    expect(guide).toContain("replies, not files");
    expect(guide).toContain("verify the combined result");
  });

  it.each(["chat", "work", "code"] as const)(
    "explains scoped agent mentions to a %s lead",
    (mode) => {
      const guide = tool({ mode }).set.definitions.find(
        (entry) => entry.name === "octant_agents",
      )?.description;
      expect(guide).toContain("@model(<providerInstanceId>/<modelId>");
      expect(guide).toContain("@provider(<providerInstanceId>)");
      expect(guide).toContain("@computer(<member>, project=<projectId>)");
      expect(guide).toContain("pass member and projectId to both capabilities and delegate");
      expect(guide).toContain("without substitution");
    },
  );

  it.each(["chat", "work", "code"] as const)(
    "offers a %s lead modelRole and says when to pass it",
    (mode) => {
      const definition = tool({ mode }).set.definitions.find(
        (entry) => entry.name === "octant_agents",
      );
      expect(definition?.inputSchema).toMatchObject({
        properties: {
          modelRole: {
            type: "string",
            maxLength: 64,
            description:
              "Model role id from capabilities for delegate; the host picks its model. Not with providerInstanceId, modelId or member.",
          },
        },
      });
      expect(definition?.description).toContain(
        "capabilities (roles, modelRoles, targets, unavailableTargets, blocks)",
      );
      expect(definition?.description).toContain(
        "Pass modelRole when a review flow's stage names it; in a thread a person started, only when the person names that role.",
      );
    },
  );

  it("takes modelRole on delegate alone, as a role's id", async () => {
    const { set, calls } = tool();
    for (const invalid of [
      { operation: "capabilities", modelRole: "slow" },
      { operation: "status", modelRole: "slow" },
      { operation: "delegate", task: "Look", modelRole: " " },
      { operation: "delegate", task: "Look", modelRole: "a".repeat(65) },
      { operation: "delegate", task: "Look", modelRole: 7 },
    ]) {
      const outcome = await call(set, invalid);
      expect(outcome.result).toMatchObject({ status: "error", error: "invalid-agents-input" });
    }
    expect(calls).toEqual([]);
  });

  it("never sends a linked computer a helper that names one of this computer's model roles", async () => {
    const touched: string[] = [];
    const { set, calls } = tool({
      remoteDelegation: () =>
        new Proxy(
          {},
          {
            get: (_target, key) => {
              touched.push(String(key));
              return () => undefined;
            },
          },
        ) as never,
    });
    const outcome = await call(set, {
      operation: "delegate",
      task: "Check the diff",
      member: ids.member,
      projectId: ids.targetProject,
      modelRole: "slow",
    });
    expect(outcome.isError).toBeUndefined();
    expect(outcome.result).toMatchObject({
      status: "refused",
      reason: "delegate-model-role-conflict",
      message: expect.stringContaining("never cross a link"),
    });
    expect(touched).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("answers capabilities with the posture, allowed roles, and ready targets", async () => {
    const { set } = tool({ posture: "automatic" });
    const outcome = await call(set, { operation: "capabilities" });
    expect(outcome.result).toMatchObject({
      status: "ok",
      posture: "automatic",
      delegationBlocked: false,
      targets: [
        {
          providerInstanceId: String(ids.provider),
          displayName: "OpenAI",
          modelIds: ["gpt-4o", "gpt-4o-mini"],
        },
      ],
    });
    expect((outcome.result as { roles: string[] }).roles.length).toBeGreaterThan(0);
  });

  it("refuses follow-ups without a current version and bounded explicit message", async () => {
    const { set, calls } = tool();
    const valid = {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 3,
      message: "Continue",
    };
    for (const invalid of [
      { ...valid, runId: undefined },
      { ...valid, expectedVersion: undefined },
      { ...valid, expectedVersion: 0 },
      { ...valid, expectedVersion: 1.5 },
      { ...valid, message: undefined },
      { ...valid, message: " " },
      { ...valid, message: "x".repeat(4097) },
    ])
      expect((await call(set, invalid)).result).toMatchObject({
        status: "error",
        error: "invalid-agents-input",
      });
    expect(calls).toEqual([]);
  });

  it("refuses to delegate while subagents are off, without consulting authority", async () => {
    const { set, calls } = tool({ posture: "off" });
    const outcome = await call(set, { operation: "delegate", task: "Look" });
    expect(outcome.result).toMatchObject({
      status: "refused",
      reason: "creation-posture-off",
    });
    expect(calls).toEqual([]);
  });

  it("refuses to delegate from a thread carrying untrusted content", async () => {
    const { set, calls } = tool({ tainted: true });
    const outcome = await call(set, { operation: "delegate", task: "Look" });
    expect(outcome.result).toMatchObject({
      status: "error",
      error: "delegate-tainted",
      message: expect.stringContaining("clear that from the Outside content row in Environment"),
    });
    expect(calls).toEqual([]);
  });

  it("refuses a delegation target that is not in the advertised set", async () => {
    const { set, calls } = tool();
    const outcome = await call(set, {
      operation: "delegate",
      task: "Look",
      providerInstanceId: "00000000-0000-4000-8000-000000000009",
      modelId: "gpt-4o",
    });
    expect(outcome.result).toMatchObject({
      status: "error",
      error: "delegate-target-unavailable",
    });
    expect(calls).toEqual([]);
  });

  it("admits a delegation through the shared path and starts the queued child", async () => {
    const { set, calls } = tool();
    const outcome = await call(set, {
      operation: "delegate",
      task: "Summarize the diff",
      role: "research",
    });
    expect(calls).toEqual(["authorize", "admit", "start"]);
    expect(outcome.result).toMatchObject({
      status: "accepted",
      runId: ids.run,
      lifecycleStatus: "running",
    });
  });

  it("carries a delegation's trimmed compare group into the admitted child and refuses an overlong one", async () => {
    const admitted: unknown[] = [];
    const { set } = tool({
      admitted: {
        admit: (command) => {
          admitted.push(command);
          return { kind: "run-accepted", run: queuedRun() } as never;
        },
      },
    });
    await call(set, { operation: "delegate", task: "Summarize the diff", compareGroup: " plans " });
    expect(admitted[0]).toMatchObject({ kind: "request-agent-run", compareGroup: "plans" });

    const overlong = await call(set, {
      operation: "delegate",
      task: "Summarize the diff",
      compareGroup: "x".repeat(65),
    });
    expect(overlong.result).toMatchObject({ status: "error", error: "invalid-agents-input" });
    expect(admitted).toHaveLength(1);
  });

  it("refuses an unavailable role route instead of silently inheriting the parent", async () => {
    const { set } = tool({ noRouting: true });
    const outcome = await call(set, {
      operation: "delegate",
      task: "Look",
      reasoning: "high",
    });
    expect(outcome.result).toMatchObject({
      status: "refused",
      reason: "delegate-routing-unavailable",
    });
  });

  it("rejects a foreign dependency before workspace or child admission", async () => {
    const { set, calls } = tool({ runs: [queuedRun({ parentThreadId: "foreign" as never })] });
    const outcome = await call(set, {
      operation: "delegate",
      task: "Look",
      after: [ids.run],
      providerInstanceId: String(ids.provider),
      modelId: "gpt-4o",
    });
    expect(outcome.result).toMatchObject({ status: "refused", reason: "dependency-not-found" });
    expect(calls).not.toContain("admit");
  });

  it("keeps a delegation awaiting person confirmation queued instead of starting it", async () => {
    const { set, calls } = tool({
      admitted: {
        admit: () => ({ kind: "run-accepted", run: queuedRun({ recoveryReason: "x" }) }),
      },
    });
    const outcome = await call(set, { operation: "delegate", task: "Look" });
    expect(calls).toEqual(["authorize", "admit"]);
    expect(outcome.result).toMatchObject({
      status: "accepted",
      runId: ids.run,
      lifecycleStatus: "queued",
    });
  });

  it("reports the admission's refusal instead of inventing a child", async () => {
    const { set } = tool({
      admitted: {
        admit: () => ({ kind: "run-command-failed", reason: "limit-reached", message: "Full." }),
      },
    });
    const outcome = await call(set, { operation: "delegate", task: "Look" });
    expect(outcome.result).toMatchObject({ status: "refused", reason: "limit-reached" });
  });

  it("tells the parent a delegated helper is waiting for a provider slot instead of reporting only its status", async () => {
    const { set } = tool({
      admitted: {
        start: () =>
          ({
            kind: "run-updated",
            run: queuedRun({
              lifecycleStatus: "waiting",
              recoveryReason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
            }),
          }) as never,
      },
    });

    const outcome = await call(set, { operation: "delegate", task: "Look" });

    expect(outcome.result).toMatchObject({
      status: "accepted",
      lifecycleStatus: "waiting",
      reason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
    });
  });

  it("lists only this thread's children on status", async () => {
    const { set } = tool({
      runs: [queuedRun({ lifecycleStatus: "completed", generation: 2 })],
      summary: [
        {
          runId: ids.run as never,
          requestId: "req-1" as never,
          parentThreadId: ids.thread as never,
          role: "research",
          task: "Look",
          lifecycleStatus: "completed",
          executionKind: "octant-managed",
          usageQuality: "provider-reported",
          route: {
            requestedProviderInstanceId: ids.provider,
            requestedModelId: decodeProviderModelId("gpt-4o"),
            executionProviderInstanceId: ids.provider,
            executionModelId: decodeProviderModelId("gpt-4o"),
            poolDerived: false,
          },
          resultAcknowledgement: "pending" as never,
          result: {} as never,
          resultText: "child reply",
          version: 1 as never,
          createdAt: "2026-07-19T22:10:00.000Z" as never,
          updatedAt: "2026-07-19T22:10:00.000Z" as never,
        } as AgentRunParentSummaryEntry,
      ],
    });
    const outcome = await call(set, { operation: "status" });
    expect(outcome.result).toMatchObject({
      status: "ok",
      children: [
        {
          runId: ids.run,
          lifecycleStatus: "completed",
          resultAvailable: true,
          version: 1,
          generation: 2,
        },
      ],
    });
  });

  it("keeps every result owed when an oversized child status list omits replies", async () => {
    const runs = Array.from({ length: 24 }, (_, i) =>
      queuedRun({
        id: decodeAgentRunId(`00000000-0000-4000-8000-${String(i + 100).padStart(12, "0")}`),
        lifecycleStatus: "completed",
        generation: 2,
      }),
    );
    const summary: AgentRunParentSummaryEntry[] = runs.map((run) => ({
      runId: run.id,
      requestId: run.requestId,
      parentThreadId: run.parentThreadId,
      role: "research",
      task: "x".repeat(8192),
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      usageQuality: "provider-reported",
      route: {
        requestedProviderInstanceId: ids.provider,
        requestedModelId: decodeProviderModelId("gpt-4o"),
        executionProviderInstanceId: ids.provider,
        executionModelId: decodeProviderModelId("gpt-4o"),
        poolDerived: false,
      },
      resultAcknowledgement: { required: false, acknowledged: false },
      result: { reference: `octant://agent-run/${run.id}/result/2`, truncated: false },
      resultText: "reply".repeat(3000),
      version: run.version,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    }));
    const subject = tool({ runs, summary });
    const outcome = await call(subject.set, { operation: "status" });
    expect(subject.settlements).toEqual([]);
    expect(subject.currentRuns().every((run) => run.resultDelivery === undefined)).toBe(true);
    const encoded = boundedToolResultJson(outcome.result);
    expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(MAX_PROVIDER_TOOL_RESULT_BYTES);
    const wire = JSON.parse(encoded);
    expect(wire).toMatchObject({ status: "ok", bounds: { truncated: true } });
    expect(wire.children.length).toBeGreaterThan(0);
    expect(wire.children.length).toBeLessThan(24);
    expect(wire.bounds.omittedChildren).toBe(24 - wire.children.length);
    expect(
      wire.children.every((child: Record<string, unknown>) => child.resultText === undefined),
    ).toBe(true);
  });

  it("waits for a completed child and returns its result text", async () => {
    const { set } = tool({
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(outcome.result).toMatchObject({
      status: "completed",
      runId: ids.run,
      text: "child reply",
    });
  });

  const singleChild = { runId: decodeAgentRunId(ids.run) } as AgentRunParentSummaryEntry;

  it("recovers a bare wait once after a single delegation and consumes the same reply", async () => {
    const { set, ingested, settlements } = tool({
      parentTurnId: "turn",
      summary: [singleChild],
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    const delegated = await call(set, { operation: "delegate", task: "Look" });
    expect(delegated.result).toMatchObject({
      status: "accepted",
      runId: ids.run,
      wait: { operation: "wait", runId: ids.run },
    });
    const wait = { operation: "wait", timeoutMs: 120_000 };
    expect((await call(set, wait)).result).toMatchObject({
      status: "completed",
      runId: ids.run,
      text: "child reply",
    });
    expect((await call(set, wait)).result).toMatchObject({
      error: "invalid-agents-input",
      message: expect.stringContaining("status"),
    });
    expect(ingested).toEqual([ids.run]);
    expect(settlements).toHaveLength(1);
  });

  it("never guesses from history, parallel launches or an intervening call", async () => {
    const delegate = { operation: "delegate", task: "Look" };
    const wait = { operation: "wait", timeoutMs: 0 };
    for (const scenario of [
      "history",
      "parallel",
      "intervening",
      "sibling",
      "unbound",
      "refusal",
    ]) {
      const { set, ingested } = tool({
        ...(scenario === "unbound" ? {} : { parentTurnId: "turn" }),
        ...(scenario === "refusal" ? { posture: "off" } : {}),
        runs: [queuedRun({ lifecycleStatus: "completed" })],
        summary:
          scenario === "sibling"
            ? [
                singleChild,
                { ...singleChild, runId: decodeAgentRunId("00000000-0000-4000-8000-0000000000a2") },
              ]
            : [singleChild],
      });
      if (scenario === "parallel") {
        await Promise.all([call(set, delegate), call(set, delegate)]);
      } else if (scenario !== "history") {
        await call(set, delegate);
        if (scenario === "intervening") await call(set, { operation: "capabilities" });
      }
      expect((await call(set, wait)).result, scenario).toMatchObject({
        error: "invalid-agents-input",
        message: expect.stringContaining("runId"),
      });
      expect(ingested).toEqual([]);
    }
  });

  it("never fills in a malformed selector or a target for a different operation", async () => {
    for (const input of [
      { operation: "wait", run_id: ids.run },
      { operation: "wait", runId: null },
      { operation: "wait", runIds: [] },
      { operation: "wait", untilOutput: true },
      { operation: "cancel" },
    ]) {
      const { set, ingested, settlements } = tool({
        parentTurnId: "turn",
        summary: [singleChild],
        runs: [queuedRun({ lifecycleStatus: "completed" })],
      });
      await call(set, { operation: "delegate", task: "Look" });
      expect((await call(set, input)).result).toMatchObject({ error: "invalid-agents-input" });
      expect(ingested).toEqual([]);
      expect(settlements).toEqual([]);
    }
  });

  it("marks the parent as having read outside content before it hands back a child's reply", async () => {
    // The child may relay what it fetched, so its reply counts as outside
    // content however it reaches the parent: as a delivered turn or here.
    const { set, ingested, settlements } = tool({
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    await call(set, { operation: "status" });
    expect(ingested).toEqual([]);
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(outcome.result).toMatchObject({ status: "completed", text: "child reply" });
    expect(ingested).toEqual([ids.run]);
    expect(settlements).toHaveLength(1);
  });

  it("settles a failed child as handed back once wait reports it, so no delivery turn repeats the failure", async () => {
    const { set, settlements } = tool({ runs: [queuedRun({ lifecycleStatus: "failed" })] });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 0 });
    expect(outcome.result).toMatchObject({ status: "failed", runId: ids.run });
    expect(settlements).toEqual([
      expect.objectContaining({ kind: "settle-agent-run-result-delivery", outcome: "consumed" }),
    ]);
  });

  it("under Strict hands back a reply from a child that read no outside content without marking the parent", async () => {
    const { set, ingested, settlements } = tool({
      strict: true,
      childMarked: false,
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(outcome.result).toMatchObject({ status: "completed", text: "child reply" });
    expect(ingested).toEqual([]);
    expect(settlements).toHaveLength(1);
  });

  it("under Strict marks the parent before it hands back a reply from a child that read outside content", async () => {
    const { set, ingested } = tool({
      strict: true,
      childMarked: true,
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(outcome.result).toMatchObject({ status: "completed", text: "child reply" });
    expect(ingested).toEqual([ids.run]);
  });

  it("under Strict treats a child whose own mark cannot be read as marked", async () => {
    const { set, ingested } = tool({
      strict: true,
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(ingested).toEqual([ids.run]);
  });

  it("keeps a child's reply owed when the mark on its parent cannot be recorded", async () => {
    const { set, settlements } = tool({
      ingestion: "refused",
      runs: [queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never })],
    });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    expect(outcome).toMatchObject({
      isError: true,
      result: { error: "result-delivery-unavailable" },
    });
    expect(JSON.stringify(outcome.result)).not.toContain("child reply");
    expect(settlements).toEqual([]);
  });

  it("answers at once for a child waiting for a provider slot, so the parent can end its turn and free the slot the child needs", async () => {
    const waiting = queuedRun({
      lifecycleStatus: "waiting",
      recoveryReason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
    });
    const { set } = tool({
      runs: [waiting],
      summary: [
        {
          runId: waiting.id,
          parentThreadId: waiting.parentThreadId,
          role: "research",
          task: "Look",
          lifecycleStatus: "waiting",
          executionKind: "octant-managed",
          route: {},
          resultAcknowledgement: { required: false, acknowledged: false },
          version: waiting.version,
          updatedAt: "2026-10-17T10:00:00.000Z",
        } as never,
      ],
    });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const listed = await call(set, { operation: "status" });

    expect(waited.result).toMatchObject({
      status: "waiting",
      lifecycleStatus: "waiting",
      runId: ids.run,
      reason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
      message: expect.stringContaining("result is delivered to you"),
    });
    expect(listed.result).toMatchObject({
      children: [{ lifecycleStatus: "waiting", reason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON }],
    });
  });

  it("tells the parent what to do about a failed child on wait and status, bounded and without private paths", async () => {
    const failed = queuedRun({
      lifecycleStatus: "failed",
      recoveryReason: `unauthenticated: Claude authentication is required. Config at /Users/someone/.claude token=abc123 ${"x".repeat(1_000)}`,
    });
    const { set } = tool({
      runs: [failed],
      summary: [
        {
          runId: failed.id,
          requestId: failed.requestId,
          parentThreadId: failed.parentThreadId,
          role: "research",
          task: "Look",
          lifecycleStatus: "failed",
          executionKind: "octant-managed",
          usageQuality: "unavailable",
          route: {
            requestedProviderInstanceId: ids.provider,
            requestedModelId: decodeProviderModelId("gpt-4o"),
            executionProviderInstanceId: ids.provider,
            executionModelId: decodeProviderModelId("gpt-4o"),
            poolDerived: false,
          },
          resultAcknowledgement: { required: false, acknowledged: false },
          version: failed.version,
          updatedAt: failed.updatedAt,
        } as AgentRunParentSummaryEntry,
      ],
    });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 10 });
    const listed = await call(set, { operation: "status" });
    const waitedReason = (waited.result as { reason?: string }).reason ?? "";
    const listedReason =
      (listed.result as { children: ReadonlyArray<{ reason?: string }> }).children[0]?.reason ?? "";

    expect(waited.result).toMatchObject({ status: "failed", runId: ids.run });
    for (const reason of [waitedReason, listedReason]) {
      expect(reason.startsWith("Claude authentication is required.")).toBe(true);
      expect(reason).not.toContain("unauthenticated");
      expect(reason).not.toContain("/Users/someone");
      expect(reason).not.toContain("abc123");
      expect(reason.length).toBeLessThanOrEqual(512);
    }
  });

  it("waits on children on different providers together, returning the first to settle or all of them", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const runs = [
      queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never }),
      queuedRun({ id: second as never, lifecycleStatus: "running" }),
    ];
    const any = await call(tool({ runs }).set, {
      operation: "wait",
      runIds: [ids.run, second],
      waitFor: "any",
      timeoutMs: 10,
    });
    expect(any.result).toMatchObject({
      status: "settled",
      waitFor: "any",
      settled: [{ runId: ids.run, status: "completed", text: "child reply" }],
      pending: [second],
    });
    const all = await call(tool({ runs }).set, {
      operation: "wait",
      runIds: [ids.run, second],
      timeoutMs: 0,
    });
    expect(all.result).toMatchObject({
      status: "still-running",
      waitFor: "all",
      settled: [{ runId: ids.run, status: "completed" }],
      pending: [second],
    });
  });

  it("leaves a finished reply owed when it would not fit a several-child answer", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const done = (id: string) =>
      queuedRun({ id: id as never, lifecycleStatus: "completed", result: { text: "x" } as never });
    const { set, settlements } = tool({
      runs: [done(ids.run), done(second)],
      resultTexts: { [ids.run]: "a".repeat(40_000), [second]: "b".repeat(40_000) },
    });
    const outcome = await call(set, {
      operation: "wait",
      runIds: [ids.run, second],
      timeoutMs: 0,
    });
    expect(outcome.isError).toBeUndefined();
    expect(outcome.result).toMatchObject({
      status: "settled",
      settled: [{ runId: ids.run, status: "completed" }],
      withheld: [second],
      pending: [],
    });
    expect(Buffer.byteLength(JSON.stringify(outcome.result), "utf8")).toBeLessThanOrEqual(65_536);
    // Only the carried reply is settled as handed back; the other stays owed.
    expect(settlements.map((command) => ("runId" in command ? String(command.runId) : ""))).toEqual(
      [ids.run],
    );
  });

  it("leaves every finished reply owed when the turn is interrupted while it waits for the rest", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const controller = new AbortController();
    const { set, settlements, ingested } = tool({
      runs: [
        queuedRun({ lifecycleStatus: "completed", result: { text: "x" } as never }),
        queuedRun({ id: second as never, lifecycleStatus: "running" }),
      ],
      // The person stops the turn while the second child is still running.
      sleep: () => {
        controller.abort();
        return Promise.reject(new Error("aborted"));
      },
    });
    const outcome = await set.execute({
      name: "octant_agents",
      inputJson: JSON.stringify({
        operation: "wait",
        runIds: [ids.run, second],
        timeoutMs: 60_000,
      }),
      signal: controller.signal,
    });
    expect(outcome.result).toMatchObject({ error: "tool-interrupted" });
    expect(settlements).toEqual([]);
    expect(ingested).toEqual([]);
  });

  it("refuses a wait that names both runId and runIds, or repeats a child", async () => {
    const { set } = tool();
    for (const input of [
      { operation: "wait", runId: ids.run, runIds: [ids.run] },
      { operation: "wait", runIds: [ids.run, ids.run] },
      { operation: "status", runIds: [ids.run] },
    ]) {
      expect((await call(set, input)).result).toMatchObject({ error: "invalid-agents-input" });
    }
  });

  it("answers a running child's wait with its live status after the timeout", async () => {
    const { set } = tool({ runs: [queuedRun({ lifecycleStatus: "running" })] });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 0 });
    expect(outcome.result).toMatchObject({
      status: "still-running",
      lifecycleStatus: "running",
    });
  });

  it("reports a child's provider-limit wait on status instead of a pending result", async () => {
    const usageLimit = {
      kind: "exhausted",
      resetsAt: "2026-07-20T00:00:00.000Z",
    } as never;
    const { set } = tool({
      summary: [
        {
          runId: ids.run as never,
          requestId: "req-1" as never,
          parentThreadId: ids.thread as never,
          role: "research",
          task: "Look",
          lifecycleStatus: "waiting",
          executionKind: "octant-managed",
          usageQuality: "provider-reported",
          route: {
            requestedProviderInstanceId: ids.provider,
            requestedModelId: decodeProviderModelId("gpt-4o"),
            executionProviderInstanceId: ids.provider,
            executionModelId: decodeProviderModelId("gpt-4o"),
            poolDerived: false,
          },
          resultAcknowledgement: "pending" as never,
          usageLimit,
          usageResume: { status: "scheduled" } as never,
          version: 3 as never,
          createdAt: "2026-07-19T22:10:00.000Z" as never,
          updatedAt: "2026-07-19T22:10:00.000Z" as never,
        } as AgentRunParentSummaryEntry,
      ],
    });
    const outcome = await call(set, { operation: "status" });
    expect(outcome.result).toMatchObject({
      status: "ok",
      children: [
        {
          runId: ids.run,
          lifecycleStatus: "waiting",
          usageLimit,
          usageResume: { status: "scheduled" },
        },
      ],
    });
    expect(
      (outcome.result as { children: Array<{ resultText?: string }> }).children[0],
    ).not.toHaveProperty("resultText");
  });

  it("answers a provider-limit wait immediately instead of blocking to the deadline", async () => {
    const { set } = tool({
      runs: [
        queuedRun({
          lifecycleStatus: "waiting",
          usageLimit: { kind: "exhausted", resetsAt: "2026-07-20T00:00:00.000Z" } as never,
          usageResume: { status: "scheduled" } as never,
        }),
      ],
    });
    const started = Date.now();
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(outcome.result).toMatchObject({
      status: "waiting",
      lifecycleStatus: "waiting",
      usageLimit: { kind: "exhausted" },
      usageResume: { status: "scheduled" },
    });
    expect(outcome.result).not.toHaveProperty("text");
  });

  it("refuses to wait on a child belonging to another parent", async () => {
    const { set } = tool({
      runs: [queuedRun({ parentThreadId: "00000000-0000-4000-8000-000000000099" as never })],
    });
    const outcome = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 0 });
    expect(outcome.result).toMatchObject({ status: "error", error: "run-not-found" });
  });

  it("cancels this thread's child through the leaf-first path", async () => {
    const { set, calls } = tool({ runs: [queuedRun({ lifecycleStatus: "running" })] });
    const outcome = await call(set, { operation: "cancel", runId: ids.run });
    expect(calls).toEqual(["cancel"]);
    expect(outcome.result).toMatchObject({ status: "cancelled", runId: ids.run });
  });

  it("refuses to cancel when the window lacks cancellation authority", async () => {
    const { set, calls } = tool({
      runs: [queuedRun({ lifecycleStatus: "running" })],
      authorizeCancel: () => false,
    });
    const outcome = await call(set, { operation: "cancel", runId: ids.run });
    expect(calls).toEqual([]);
    expect(outcome.result).toMatchObject({ status: "error", error: "cancel-unauthorized" });
  });

  it("rejects malformed input without touching admission", async () => {
    const { set, calls } = tool();
    const outcome = await call(set, { operation: "delegate" });
    expect(outcome.result).toMatchObject({ status: "error", error: "invalid-agents-input" });
    expect(calls).toEqual([]);
  });

  it("refuses new helper delegation and follow-up while the host is draining before an update", async () => {
    const { set, calls } = tool({
      drainRefusal: () => HOST_DRAINING_REFUSAL,
      runs: [queuedRun({ lifecycleStatus: "completed", executionKind: "octant-managed" })],
    });
    const delegated = await call(set, {
      operation: "delegate",
      role: "research",
      task: "Check the docs",
    });
    expect(delegated.result).toMatchObject({
      status: "refused",
      reason: "unavailable",
      message: HOST_DRAINING_REFUSAL,
    });
    const followedUp = await call(set, {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 1,
      message: "Check one more section",
    });
    expect(followedUp.result).toMatchObject({
      status: "refused",
      reason: "unavailable",
      message: HOST_DRAINING_REFUSAL,
    });
    expect(calls).toEqual(["authorize"]);
  });

  it("registers outputSchema before orchestration.start builds child tools and clears it if start fails", async () => {
    const schema = {
      type: "object",
      required: ["ok"],
      properties: { ok: { type: "boolean" } },
    };
    const store = new StructuredOutputStore();
    let expectedDuringStart = false;
    const { set } = tool({
      structuredOutputs: store,
      admitted: {
        start: () => {
          expectedDuringStart = store.hasExpectedSchema(ids.run);
          return {
            kind: "run-updated",
            run: queuedRun({ lifecycleStatus: "running" }),
          } as never;
        },
      },
    });
    const delegated = await call(set, {
      operation: "delegate",
      role: "research",
      task: "Return structured result",
      outputSchema: schema,
    });
    expect(delegated.result).toMatchObject({ status: "accepted", runId: ids.run });
    expect(expectedDuringStart).toBe(true);
    expect(store.hasExpectedSchema(ids.run)).toBe(true);

    // If orchestration.start fails, the pre-registered expectation is cleaned up.
    const failingStore = new StructuredOutputStore();
    const failing = tool({
      structuredOutputs: failingStore,
      admitted: {
        start: () =>
          ({
            kind: "run-command-failed",
            reason: "unavailable",
            message: "Provider unavailable",
          }) as never,
      },
    });
    const refused = await call(failing.set, {
      operation: "delegate",
      role: "research",
      task: "Return structured result",
      outputSchema: schema,
    });
    expect(refused.result).toMatchObject({ status: "refused", reason: "unavailable" });
    expect(failingStore.hasExpectedSchema(ids.run)).toBe(false);
  });

  it("returns structured outputs from multi-run waits, honors untilOutput, and budgets output bytes", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const schema = {
      type: "object",
      required: ["summary"],
      properties: { summary: { type: "string" } },
    };
    const done = (id: string) =>
      queuedRun({ id: id as never, lifecycleStatus: "completed", result: { text: "ok" } as never });

    // 1. Multi-run wait with untilOutput waits for delayed output submission and returns it.
    const asyncStore = new StructuredOutputStore();
    asyncStore.expect(ids.run, schema);
    const { set: asyncSet } = tool({
      runs: [done(ids.run)],
      resultTexts: { [ids.run]: "done" },
      structuredOutputs: asyncStore,
    });
    setTimeout(() => {
      asyncStore.submit(ids.run, JSON.stringify({ summary: "ready" }));
    }, 15);
    const waited = await call(asyncSet, {
      operation: "wait",
      runIds: [ids.run],
      untilOutput: true,
      timeoutMs: 500,
    });
    expect(waited.isError).toBeUndefined();
    expect(waited.result).toMatchObject({
      status: "settled",
      waitFor: "all",
      settled: [{ runId: ids.run, status: "completed", output: { summary: "ready" } }],
      pending: [],
    });

    // 2. When untilOutput times out before submission, both single-run and multi-run waits leave the child uncollected.
    const pendingStore = new StructuredOutputStore();
    pendingStore.expect(ids.run, schema);
    const { set: pendingSet, settlements: pendingSettlements } = tool({
      runs: [done(ids.run)],
      resultTexts: { [ids.run]: "done" },
      structuredOutputs: pendingStore,
    });
    const singleTimedOut = await call(pendingSet, {
      operation: "wait",
      runId: ids.run,
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(singleTimedOut.result).toMatchObject({
      status: "still-running",
      lifecycleStatus: "completed",
      awaitingOutput: true,
    });
    expect(pendingSettlements).toEqual([]);

    const timedOut = await call(pendingSet, {
      operation: "wait",
      runIds: [ids.run],
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(timedOut.result).toMatchObject({
      status: "still-running",
      waitFor: "all",
      settled: [],
      pending: [ids.run],
    });
    expect(pendingSettlements).toEqual([]);

    // Once output arrives, a subsequent single-run wait collects the child with its structured output.
    pendingStore.submit(ids.run, JSON.stringify({ summary: "submitted-later" }));
    const collectedLater = await call(pendingSet, {
      operation: "wait",
      runId: ids.run,
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(collectedLater.result).toMatchObject({
      status: "completed",
      runId: ids.run,
      output: { summary: "submitted-later" },
    });
    expect(pendingSettlements).toHaveLength(1);

    // 3. Large structured outputs count toward the tool response budget and withhold overflow runs.
    const largeStore = new StructuredOutputStore();
    largeStore.expect(ids.run, schema);
    largeStore.expect(second, schema);
    largeStore.submit(ids.run, JSON.stringify({ summary: "a".repeat(40_000) }));
    largeStore.submit(second, JSON.stringify({ summary: "b".repeat(40_000) }));
    const { set: budgetSet, settlements: budgetSettlements } = tool({
      runs: [done(ids.run), done(second)],
      resultTexts: { [ids.run]: "ok", [second]: "ok" },
      structuredOutputs: largeStore,
    });
    const budgeted = await call(budgetSet, {
      operation: "wait",
      runIds: [ids.run, second],
      timeoutMs: 0,
    });
    expect(budgeted.isError).toBeUndefined();
    expect(budgeted.result).toMatchObject({
      status: "settled",
      settled: [{ runId: ids.run, status: "completed", output: { summary: "a".repeat(40_000) } }],
      withheld: [second],
      pending: [],
    });
    expect(Buffer.byteLength(JSON.stringify(budgeted.result), "utf8")).toBeLessThanOrEqual(65_536);
    expect(
      budgetSettlements.map((command) => ("runId" in command ? String(command.runId) : "")),
    ).toEqual([ids.run]);
  });

  it("records outside-content provenance before returning structured output from a failed or cancelled child", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const schema = {
      type: "object",
      required: ["summary"],
      properties: { summary: { type: "string" } },
    };
    const makeStore = () => {
      const store = new StructuredOutputStore();
      store.expect(ids.run, schema, 1);
      store.expect(second, schema, 1);
      store.submit(ids.run, JSON.stringify({ summary: "from-failed" }));
      store.submit(second, JSON.stringify({ summary: "from-cancelled" }));
      return store;
    };

    // 1. Marked failed/cancelled runs record ingestion before returning structured output.
    const recorded = tool({
      runs: [
        queuedRun({ id: ids.run as never, lifecycleStatus: "failed" }),
        queuedRun({ id: second as never, lifecycleStatus: "cancelled" }),
      ],
      strict: true,
      childMarked: true,
      structuredOutputs: makeStore(),
    });
    const singleRecorded = await call(recorded.set, {
      operation: "wait",
      runId: ids.run,
      timeoutMs: 0,
    });
    expect(singleRecorded.isError).toBeUndefined();
    expect(singleRecorded.result).toMatchObject({
      status: "failed",
      runId: ids.run,
      output: { summary: "from-failed" },
    });
    expect(recorded.ingested).toEqual([ids.run]);

    const multiRecorded = await call(recorded.set, {
      operation: "wait",
      runIds: [ids.run, second],
      timeoutMs: 0,
    });
    expect(multiRecorded.isError).toBeUndefined();
    expect(multiRecorded.result).toMatchObject({
      status: "settled",
      settled: [
        { runId: ids.run, status: "failed", output: { summary: "from-failed" } },
        { runId: second, status: "cancelled", output: { summary: "from-cancelled" } },
      ],
    });
    expect(recorded.ingested).toEqual([ids.run, ids.run, second]);

    // 2. When ingestion recording is refused, both single-run and multi-run waits withhold output.
    const refused = tool({
      runs: [
        queuedRun({ id: ids.run as never, lifecycleStatus: "failed" }),
        queuedRun({ id: second as never, lifecycleStatus: "cancelled" }),
      ],
      strict: true,
      childMarked: true,
      ingestion: "refused",
      structuredOutputs: makeStore(),
    });
    const singleRefused = await call(refused.set, {
      operation: "wait",
      runId: ids.run,
      timeoutMs: 0,
    });
    expect(singleRefused.isError).toBe(true);
    expect(singleRefused.result).toMatchObject({
      status: "error",
      error: "result-delivery-unavailable",
    });
    expect(singleRefused.result).not.toHaveProperty("output");

    const multiRefused = await call(refused.set, {
      operation: "wait",
      runIds: [ids.run, second],
      timeoutMs: 0,
    });
    expect(multiRefused.result).toMatchObject({
      status: "settled",
      settled: [
        { runId: ids.run, status: "error", error: "result-delivery-unavailable" },
        { runId: second, status: "error", error: "result-delivery-unavailable" },
      ],
    });
    for (const entry of (multiRefused.result as { settled: Array<Record<string, unknown>> })
      .settled) {
      expect(entry).not.toHaveProperty("output");
    }

    // 3. Under Strict, an unmarked failed child does not mark the parent and still returns output.
    const unmarked = tool({
      runs: [queuedRun({ id: ids.run as never, lifecycleStatus: "failed" })],
      strict: true,
      childMarked: false,
      structuredOutputs: makeStore(),
    });
    const unmarkedWait = await call(unmarked.set, {
      operation: "wait",
      runId: ids.run,
      timeoutMs: 0,
    });
    expect(unmarkedWait.isError).toBeUndefined();
    expect(unmarkedWait.result).toMatchObject({
      status: "failed",
      runId: ids.run,
      output: { summary: "from-failed" },
    });
    expect(unmarked.ingested).toEqual([]);
  });

  it("binds structured outputs to the active child generation across follow-up resumes", async () => {
    const schema = {
      type: "object",
      required: ["rev"],
      properties: { rev: { type: "number" } },
    };
    const store = new StructuredOutputStore();
    let clearedBeforeResumeReturned = false;
    const childAuthority: AgentRunAuthority = { ...authority, subagents: false };
    const routingReceipt = {
      mode: "chat" as const,
      selectedProviderInstanceId: ids.provider,
      selectedModelId: decodeProviderModelId("gpt-4o"),
    };
    const gen1Completed = queuedRun({
      role: "research",
      authority: childAuthority,
      routingReceipt: routingReceipt as never,
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 2 as never,
      generation: 1 as never,
      result: { text: "gen1" } as never,
    });
    const { set, currentRuns } = tool({
      runs: [gen1Completed],
      resultTexts: { [ids.run]: "reply" },
      structuredOutputs: store,
      resume: async (_runId, _expectedVersion, _liveAuthority, resumeOptions) => {
        const gen2Starting = queuedRun({
          role: "research",
          authority: childAuthority,
          routingReceipt: routingReceipt as never,
          lifecycleStatus: "starting",
          executionKind: "octant-managed",
          version: 3 as never,
          generation: 2 as never,
        });
        currentRuns()[0] = gen2Starting;
        resumeOptions?.onExecutionAccepted?.(gen2Starting);
        clearedBeforeResumeReturned =
          store.readForGeneration(ids.run, 2)?.submittedAt === undefined;
        return { kind: "run-updated", run: gen2Starting } as never;
      },
    });

    // Generation 1 submits structured output.
    store.expect(ids.run, schema, 1);
    expect(store.submit(ids.run, JSON.stringify({ rev: 1 })).status).toBe("accepted");

    // Accepted follow-up resets the structured output store for generation 2 synchronously.
    const followedUp = await call(set, {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 2,
      message: "Compute revision 2",
    });
    expect(followedUp.result).toMatchObject({
      status: "accepted",
      runId: ids.run,
      generation: 2,
    });
    expect(clearedBeforeResumeReturned).toBe(true);
    expect(store.hasExpectedSchema(ids.run)).toBe(true);
    expect(store.readForGeneration(ids.run, 2)?.submittedAt).toBeUndefined();

    // Generation 2 completes before submitting output: wait must not return generation 1's output.
    currentRuns()[0] = queuedRun({
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 4 as never,
      generation: 2 as never,
      result: { text: "gen2" } as never,
    });
    const singleUntilOutput = await call(set, {
      operation: "wait",
      runId: ids.run,
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(singleUntilOutput.result).toMatchObject({
      status: "still-running",
      lifecycleStatus: "completed",
      awaitingOutput: true,
    });

    const multiUntilOutput = await call(set, {
      operation: "wait",
      runIds: [ids.run],
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(multiUntilOutput.result).toMatchObject({
      status: "still-running",
      settled: [],
      pending: [ids.run],
    });

    // Submitting generation 2 output delivers only the new revision.
    expect(store.submit(ids.run, JSON.stringify({ rev: 2 })).status).toBe("accepted");
    const gen2Collected = await call(set, {
      operation: "wait",
      runId: ids.run,
      untilOutput: true,
      timeoutMs: 0,
    });
    expect(gen2Collected.result).toMatchObject({
      status: "completed",
      runId: ids.run,
      generation: 2,
      output: { rev: 2 },
    });

    // Even if generation advances externally without calling resetForGeneration, stale output is ignored.
    currentRuns()[0] = queuedRun({
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 6 as never,
      generation: 3 as never,
      result: { text: "gen3" } as never,
    });
    const externalUntilOutput = await call(set, {
      operation: "wait",
      runId: ids.run,
      untilOutput: true,
      timeoutMs: 10,
    });
    expect(externalUntilOutput.result).toMatchObject({
      status: "still-running",
      lifecycleStatus: "completed",
      awaitingOutput: true,
    });
    const externalPlainWait = await call(set, {
      operation: "wait",
      runId: ids.run,
      timeoutMs: 0,
    });
    expect(externalPlainWait.result).toMatchObject({
      status: "completed",
      runId: ids.run,
      generation: 3,
    });
    expect(externalPlainWait.result).not.toHaveProperty("output");
  });
});

describe("a helper waiting on its person", () => {
  const QUESTION = "00000000-0000-4000-8000-0000000000a1";
  const APPROVAL = "00000000-0000-4000-8000-0000000000b1";
  const TURN = "00000000-0000-4000-8000-0000000000c1";
  const source = {
    runId: ids.run,
    providerInstanceId: ids.provider,
    modelId: "gpt-4o",
  };
  const running = queuedRun({
    lifecycleStatus: "running",
    routingReceipt: { mode: "code" },
  } as Partial<AgentRun>);
  const summary = [
    {
      runId: running.id,
      parentThreadId: running.parentThreadId,
      role: "research",
      task: "Look",
      lifecycleStatus: "running",
      executionKind: "octant-managed",
      route: {},
      resultAcknowledgement: { required: false, acknowledged: false },
      version: running.version,
      updatedAt: "2026-10-17T10:00:00.000Z",
    } as never,
  ];
  /** A parent session holding one pending item the helper asked, with its live waiter. */
  function waiting(
    item:
      | { readonly kind: "question"; readonly secret?: true; readonly questionnaire?: unknown }
      | { readonly kind: "approval" },
  ): Parameters<typeof childWaitsOnPerson>[0] {
    const view =
      item.kind === "question"
        ? {
            questions: [
              {
                id: QUESTION,
                prompt: "Which branch should I rebase onto?",
                options: ["main", "release"],
                status: "pending",
                source,
                askedAt: "2026-10-17T10:00:00.000Z",
                ...(item.secret === true ? { secret: true } : {}),
                ...(item.questionnaire === undefined ? {} : { questionnaire: item.questionnaire }),
              },
            ],
          }
        : {
            questions: [],
            approvals: [
              {
                id: APPROVAL,
                summary: "Run git push --force to the shared remote",
                status: "pending",
                source,
                askedAt: "2026-10-17T10:00:00.000Z",
              },
            ],
          };
    return {
      approvals: {
        waiting: () =>
          item.kind === "approval" ? [{ threadId: String(ids.thread), approvalId: APPROVAL }] : [],
      },
      questions: {
        waiting: () =>
          item.kind === "question" ? [{ threadId: String(ids.thread), questionId: QUESTION }] : [],
      },
      readSession: (threadId) => (threadId === String(ids.thread) ? (view as never) : undefined),
    };
  }

  it("names the helper waiting on a question in status", async () => {
    const { set, ingested } = tool({
      runs: [running],
      summary,
      waitReads: waiting({ kind: "question" }),
    });

    const listed = await call(set, { operation: "status" });

    expect(listed.result).toMatchObject({
      children: [
        {
          runId: ids.run,
          waitingOn: {
            kind: "question",
            requestId: QUESTION,
            prompt: "Which branch should I rebase onto?",
            options: ["main", "release"],
          },
        },
      ],
    });
    // The question is the helper's words: the parent was marked before reading them.
    expect(ingested).toEqual([ids.run]);
  });

  it("answers every wait at once while its helper's question is pending", async () => {
    const reports = new ChildQuestionReports();
    const naps: number[] = [];
    const { set } = tool({
      runs: [running],
      summary,
      waitReads: waiting({ kind: "question" }),
      questionReports: reports,
      parentTurnId: TURN,
      sleep: async (milliseconds) => {
        naps.push(milliseconds);
      },
    });

    const first = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const second = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const several = await call(set, { operation: "wait", runIds: [ids.run], timeoutMs: 120_000 });

    for (const answer of [first, second]) {
      expect(answer.result).toMatchObject({
        status: "waiting-on-person",
        runId: ids.run,
        waitingOn: { kind: "question", requestId: QUESTION },
        message: expect.stringContaining("answers on the card"),
      });
    }
    expect(several.result).toMatchObject({
      status: "waiting-on-person",
      settled: [{ runId: ids.run, status: "waiting-on-person" }],
      pending: [],
    });
    expect(naps).toEqual([]);
    const report = {
      parentThreadId: String(ids.thread),
      parentTurnId: TURN,
      runId: ids.run,
      requestId: QUESTION,
    };
    expect(reports.has(report)).toBe(true);
    reports.settle({ threadId: String(ids.thread), questionId: QUESTION });
    expect(reports.has(report)).toBe(false);
  });

  it("names a helper waiting on its person in a several-run wait, though its earlier output does not fit", async () => {
    const second = "00000000-0000-4000-8000-0000000000a2";
    const schema = {
      type: "object",
      required: ["summary"],
      properties: { summary: { type: "string" } },
    };
    const store = new StructuredOutputStore();
    store.expect(second, schema);
    store.expect(ids.run, schema);
    store.submit(second, JSON.stringify({ summary: "a".repeat(40_000) }));
    store.submit(ids.run, JSON.stringify({ summary: "b".repeat(40_000) }));
    const { set } = tool({
      runs: [
        queuedRun({
          id: second as never,
          lifecycleStatus: "completed",
          result: { text: "ok" } as never,
        }),
        running,
      ],
      resultTexts: { [second]: "ok" },
      structuredOutputs: store,
      waitReads: waiting({ kind: "question" }),
    });

    const waited = await call(set, {
      operation: "wait",
      runIds: [second, ids.run],
      timeoutMs: 0,
    });

    expect(waited.result).toMatchObject({
      status: "waiting-on-person",
      settled: [
        { runId: second, status: "completed" },
        {
          runId: ids.run,
          status: "waiting-on-person",
          waitingOn: { kind: "question", requestId: QUESTION },
        },
      ],
    });
    expect((waited.result as { withheld?: unknown }).withheld).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(waited.result), "utf8")).toBeLessThanOrEqual(65_536);
  });

  it("tells the parent a helper needs an approval without its text", async () => {
    const reports = new ChildQuestionReports();
    const { set, ingested } = tool({
      runs: [running],
      summary,
      waitReads: waiting({ kind: "approval" }),
      questionReports: reports,
      parentTurnId: TURN,
    });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const listed = await call(set, { operation: "status" });

    expect(waited.result).toMatchObject({
      status: "waiting-on-person",
      waitingOn: { kind: "approval", requestId: APPROVAL },
    });
    expect(listed.result).toMatchObject({
      children: [{ waitingOn: { kind: "approval", requestId: APPROVAL } }],
    });
    expect(JSON.stringify([waited.result, listed.result])).not.toContain("git push");
    expect(ingested).toEqual([]);
    expect(
      reports.has({
        parentThreadId: String(ids.thread),
        parentTurnId: TURN,
        runId: ids.run,
        requestId: APPROVAL,
      }),
    ).toBe(false);
  });

  it("leaves a secret question's prompt out", async () => {
    const { set, ingested } = tool({
      runs: [running],
      summary,
      waitReads: waiting({ kind: "question", secret: true }),
    });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const listed = await call(set, { operation: "status" });

    expect(waited.result).toMatchObject({
      status: "waiting-on-person",
      waitingOn: { kind: "question", requestId: QUESTION, secret: true },
    });
    expect(JSON.stringify([waited.result, listed.result])).not.toContain("rebase");
    expect(ingested).toEqual([]);
  });

  it("leaves the question's text out when the parent cannot be marked", async () => {
    const { set } = tool({
      runs: [running],
      summary,
      waitReads: waiting({ kind: "question" }),
      ingestion: "refused",
    });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const listed = await call(set, { operation: "status" });

    expect(waited.result).toMatchObject({
      status: "waiting-on-person",
      waitingOn: { kind: "question", requestId: QUESTION },
    });
    expect(JSON.stringify([waited.result, listed.result])).not.toContain("rebase");
    expect(JSON.stringify([waited.result, listed.result])).not.toContain("release");
  });

  it("returns a wait on several helpers as soon as one waits on its person, the rest pending", async () => {
    const sibling = queuedRun({
      id: "00000000-0000-4000-8000-0000000000a2",
      lifecycleStatus: "running",
      routingReceipt: { mode: "code" },
    } as Partial<AgentRun>);
    const naps: number[] = [];
    // A wait that blocks stops at its first nap rather than spinning to its deadline.
    const sleep = async (milliseconds: number) => {
      naps.push(milliseconds);
      throw new Error("blocked");
    };
    const local = tool({
      runs: [running, sibling],
      summary,
      waitReads: waiting({ kind: "question" }),
      sleep,
    });

    const both = await call(local.set, {
      operation: "wait",
      runIds: [String(sibling.id), ids.run],
      timeoutMs: 120_000,
    });

    expect(both.result).toMatchObject({
      status: "waiting-on-person",
      settled: [{ runId: ids.run, status: "waiting-on-person" }],
      pending: [String(sibling.id)],
    });
    expect(naps).toEqual([]);
  });

  it("says waiting-on-person when every helper settled but one of them waits on its person", async () => {
    const finished = queuedRun({
      id: "00000000-0000-4000-8000-0000000000a2" as never,
      lifecycleStatus: "completed",
      result: { text: "x" } as never,
    });
    const { set } = tool({
      runs: [running, finished],
      summary,
      resultTexts: { [String(finished.id)]: "Done." },
      waitReads: waiting({ kind: "question" }),
    });

    const both = await call(set, {
      operation: "wait",
      runIds: [String(finished.id), ids.run],
      timeoutMs: 0,
    });

    expect(both.result).toMatchObject({
      status: "waiting-on-person",
      settled: expect.arrayContaining([
        expect.objectContaining({ runId: ids.run, status: "waiting-on-person" }),
      ]),
    });
  });

  it("answers a helper with a large output waiting on a long question with its request id and words in one order for one run or several", async () => {
    for (const outputBytes of [50_000, 62_000]) {
      const long = waiting({ kind: "question" });
      const view = long.readSession(String(ids.thread)) as unknown as {
        questions: Array<{ options: ReadonlyArray<string> }>;
      };
      const question = view.questions[0];
      if (question === undefined) throw new Error("fixture has no question");
      // About 15 KiB of words: within one question's bound.
      question.options = Array.from({ length: 4 }, (_, index) =>
        `Option ${String(index)} `.padEnd(3_700, "x"),
      );
      const store = new StructuredOutputStore();
      store.expect(ids.run, { type: "object", properties: { notes: { type: "string" } } });
      const submitted = store.submit(ids.run, JSON.stringify({ notes: "n".repeat(outputBytes) }));
      expect(submitted).toMatchObject({ status: "accepted" });
      const { set } = tool({ runs: [running], summary, waitReads: long, structuredOutputs: store });

      const single = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
      const several = await call(set, { operation: "wait", runIds: [ids.run], timeoutMs: 120_000 });

      for (const entry of [
        single.result,
        (several.result as { settled: ReadonlyArray<unknown> }).settled[0],
      ]) {
        expect(entry).toMatchObject({
          status: "waiting-on-person",
          waitingOn: { kind: "question", requestId: QUESTION },
          outputLeftOut: true,
        });
        expect(JSON.stringify(entry)).toContain("Option 3");
        expect(JSON.stringify(entry)).not.toContain("nnnnnnnn");
      }
      for (const answered of [single, several]) {
        expect(answered.isError).toBeUndefined();
        expect(Buffer.byteLength(JSON.stringify(answered.result), "utf8")).toBeLessThanOrEqual(
          65_536,
        );
      }
    }
  });

  it("names a question too long for one answer without its words, and marks nothing for it", async () => {
    const long = waiting({ kind: "question" });
    const view = long.readSession(String(ids.thread)) as unknown as {
      questions: Array<{ options: ReadonlyArray<string> }>;
    };
    const question = view.questions[0];
    if (question === undefined) throw new Error("fixture has no question");
    question.options = Array.from({ length: 20 }, (_, index) =>
      `Option ${String(index)} `.padEnd(4_000, "x"),
    );
    const { set, ingested } = tool({ runs: [running], summary, waitReads: long });

    const waited = await call(set, { operation: "wait", runId: ids.run, timeoutMs: 120_000 });
    const several = await call(set, { operation: "wait", runIds: [ids.run], timeoutMs: 120_000 });
    const listed = await call(set, { operation: "status" });

    for (const answer of [waited.result, listed.result, several.result]) {
      expect(JSON.stringify(answer)).not.toContain("Option 1");
      expect(Buffer.byteLength(JSON.stringify(answer), "utf8")).toBeLessThan(65_536);
    }
    expect(waited.result).toMatchObject({
      status: "waiting-on-person",
      waitingOn: { kind: "question", requestId: QUESTION, wordsWithheld: true },
    });
    expect(listed.result).toMatchObject({
      children: [{ runId: ids.run, waitingOn: { requestId: QUESTION, wordsWithheld: true } }],
    });
    expect(ingested).toEqual([]);
  });

  it("withholds question words before it drops a helper from status, and keeps every waiting helper's request id", async () => {
    const helpers = Array.from({ length: 5 }, (_, index) =>
      queuedRun({
        id: `00000000-0000-4000-8000-00000000010${String(index)}`,
        lifecycleStatus: "running",
        routingReceipt: { mode: "code" },
      } as Partial<AgentRun>),
    );
    const questionIds = helpers.map(
      (_, index) => `00000000-0000-4000-8000-00000000020${String(index)}`,
    );
    const view = {
      questions: helpers.map((helper, index) => ({
        id: questionIds[index],
        prompt: `Question ${String(index)}`,
        // About 14 KiB of words each: under one question's bound, over the
        // answer's once five are listed.
        options: Array.from({ length: 4 }, (_, option) =>
          `Option ${String(option)} `.padEnd(3_600, "x"),
        ),
        status: "pending",
        source: { ...source, runId: helper.id },
        askedAt: "2026-10-17T10:00:00.000Z",
      })),
    };
    const { set } = tool({
      runs: helpers,
      summary: helpers.map((helper) => ({
        runId: helper.id,
        parentThreadId: helper.parentThreadId,
        role: "research",
        task: "Look",
        lifecycleStatus: "running",
        executionKind: "octant-managed",
        route: {},
        resultAcknowledgement: { required: false, acknowledged: false },
        version: helper.version,
        updatedAt: "2026-10-17T10:00:00.000Z",
      })) as never,
      waitReads: {
        approvals: { waiting: () => [] },
        questions: {
          waiting: () =>
            questionIds.map((questionId) => ({ threadId: String(ids.thread), questionId })),
        },
        readSession: (threadId) => (threadId === String(ids.thread) ? (view as never) : undefined),
      },
    });

    const listed = await call(set, { operation: "status" });
    const wire = listed.result as {
      children: ReadonlyArray<{ waitingOn?: { requestId?: string; wordsWithheld?: true } }>;
      bounds: { omittedChildren: number };
    };

    expect(Buffer.byteLength(JSON.stringify(listed.result), "utf8")).toBeLessThan(65_536);
    expect(wire.bounds.omittedChildren).toBe(0);
    expect(wire.children.map((child) => child.waitingOn?.requestId)).toEqual(questionIds);
    expect(wire.children[0]?.waitingOn?.wordsWithheld).toBeUndefined();
    expect(wire.children.some((child) => child.waitingOn?.wordsWithheld === true)).toBe(true);
  });

  it("keeps every waiting helper's run and request id in a wait on several, within the bound, and marks the parent only for words it returns", async () => {
    const helpers = Array.from({ length: 16 }, (_, index) =>
      queuedRun({
        id: `00000000-0000-4000-8000-${String(100 + index).padStart(12, "0")}`,
        lifecycleStatus: "running",
        routingReceipt: { mode: "code" },
      } as Partial<AgentRun>),
    );
    const questionIds = helpers.map(
      (_, index) => `00000000-0000-4000-8000-${String(200 + index).padStart(12, "0")}`,
    );
    // How close the last helper with words comes to the bound depends on the
    // words' size, so a range of sizes is tried, each near 7 KB.
    for (const optionLength of Array.from({ length: 24 }, (_, step) => 3_200 + step * 25)) {
      const view = {
        questions: helpers.map((helper, index) => ({
          id: questionIds[index],
          prompt: `Question ${String(index)}`,
          // About 7 KB of words each: eight fit with words, sixteen do not.
          options: Array.from({ length: 2 }, (_, option) =>
            `Option ${String(option)} `.padEnd(optionLength, "x"),
          ),
          status: "pending",
          source: { ...source, runId: helper.id },
          askedAt: "2026-10-17T10:00:00.000Z",
        })),
      };
      const { set, ingested } = tool({
        runs: helpers,
        summary,
        waitReads: {
          approvals: { waiting: () => [] },
          questions: {
            waiting: () =>
              questionIds.map((questionId) => ({ threadId: String(ids.thread), questionId })),
          },
          readSession: (threadId) =>
            threadId === String(ids.thread) ? (view as never) : undefined,
        },
      });

      const waited = await call(set, {
        operation: "wait",
        runIds: helpers.map((helper) => String(helper.id)),
        timeoutMs: 120_000,
      });
      const wire = waited.result as {
        status: string;
        settled: ReadonlyArray<{
          runId: string;
          waitingOn?: { requestId?: string; prompt?: string; wordsWithheld?: true };
        }>;
      };

      expect(waited.isError).toBeUndefined();
      expect(Buffer.byteLength(JSON.stringify(waited.result), "utf8")).toBeLessThanOrEqual(65_536);
      expect(wire.status).toBe("waiting-on-person");
      expect(wire.settled.map((entry) => entry.runId)).toEqual(
        helpers.map((helper) => String(helper.id)),
      );
      expect(wire.settled.map((entry) => entry.waitingOn?.requestId)).toEqual(questionIds);
      const shown = wire.settled
        .filter((entry) => entry.waitingOn?.prompt !== undefined)
        .map((entry) => entry.runId);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThan(helpers.length);
      expect(ingested).toEqual(shown);
    }
  });

  it("keeps every waiting helper's run and request id within the answer's bound, however long their tasks", async () => {
    // A thread's whole concurrency ceiling, each helper waiting on its person
    // with the longest task a helper takes, written in three-byte characters.
    const helpers = Array.from({ length: 16 }, (_, index) =>
      queuedRun({
        id: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
        lifecycleStatus: "running",
        routingReceipt: { mode: "code" },
      } as Partial<AgentRun>),
    );
    const questionIds = helpers.map(
      (_, index) => `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
    );
    const view = {
      questions: helpers.map((helper, index) => ({
        id: questionIds[index],
        prompt: `Question ${String(index)}`,
        options: [],
        status: "pending",
        source: { ...source, runId: helper.id },
        askedAt: "2026-10-17T10:00:00.000Z",
      })),
    };
    const task = "調".repeat(8_190) + "\u{1f600}";
    const { set } = tool({
      runs: helpers,
      summary: helpers.map((helper) => ({
        runId: helper.id,
        parentThreadId: helper.parentThreadId,
        role: "research",
        task,
        lifecycleStatus: "running",
        executionKind: "octant-managed",
        route: {
          requestedProviderInstanceId: "codex",
          requestedModelId: "gpt",
          executionProviderInstanceId: "codex",
          executionModelId: "gpt",
          poolDerived: false,
          routingReason: "\u8abf".repeat(1_024),
        },
        resultAcknowledgement: { required: false, acknowledged: false },
        version: helper.version,
        updatedAt: "2026-10-17T10:00:00.000Z",
      })) as never,
      waitReads: {
        approvals: { waiting: () => [] },
        questions: {
          waiting: () =>
            questionIds.map((questionId) => ({ threadId: String(ids.thread), questionId })),
        },
        readSession: (threadId) => (threadId === String(ids.thread) ? (view as never) : undefined),
      },
    });

    const listed = await call(set, { operation: "status" });
    const wire = listed.result as {
      children: ReadonlyArray<{ runId: string; task: string; waitingOn?: { requestId?: string } }>;
    };

    expect(Buffer.byteLength(JSON.stringify(listed.result), "utf8")).toBeLessThanOrEqual(65_536);
    expect(wire.children.map((child) => child.runId)).toEqual(helpers.map((helper) => helper.id));
    expect(wire.children.map((child) => child.waitingOn?.requestId)).toEqual(questionIds);
    for (const child of wire.children) {
      expect(task.startsWith(child.task)).toBe(true);
      expect(child.task.isWellFormed()).toBe(true);
    }
  });
});

describe("a helper started at a chosen level", () => {
  const fullAccess: AgentRunAuthority = {
    filesystem: true,
    shell: true,
    git: true,
    network: true,
    tools: true,
    subagents: true,
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
  };
  // A Work parent: its helpers share the thread's Project folder.
  const at = (
    executionPolicy: AgentRunAuthority["executionPolicy"],
  ): Partial<AgentRunControlParentFacts> => ({
    parentMode: "work",
    parentAuthority: fullAccess,
    liveAuthority: { ...fullAccess, executionPolicy },
    workspaceParent: {
      threadId: ids.thread,
      mode: "work",
      projectId: ids.project,
      bindingRevisionId: "00000000-0000-4000-8000-0000000000d1",
      canonicalRoot: "/projects/notes",
    },
    parentRoute: {
      providerInstanceId: ids.provider,
      modelId: decodeProviderModelId("gpt-4o"),
      projectId: ids.project,
    },
  });
  const workRoot = {
    kind: "work-root",
    mode: "work",
    receiptId: "00000000-0000-4000-8000-0000000000d2",
    projectId: ids.project,
    bindingRevisionId: "00000000-0000-4000-8000-0000000000d1",
    canonicalRoot: "/projects/notes",
  };
  const workspace = {
    prepare: async () => ({ status: "prepared", workspace: workRoot }) as never,
    confirm: async () => ({ status: "refused", reason: "unsupported" }) as never,
    admit: async () => ({ status: "admitted", workspace: workRoot }) as never,
  } as unknown as NonNullable<AgentRunControlAdmissionDependencies["workspace"]>;

  it("starts a helper in Plan under a Full access parent, with no shell, Git or network", async () => {
    const { set, admitted, calls } = tool({ workspace, parent: at("full-access") });

    const result = await call(set, {
      operation: "delegate",
      task: "Read the notes",
      level: "plan",
    });

    expect(result.result).toMatchObject({ status: "accepted" });
    expect(calls).toContain("start");
    expect(admitted[0]?.liveAuthority).toMatchObject({
      executionPolicy: "plan",
      shell: false,
      git: false,
      network: false,
    });
  });

  it("refuses a helper level above its parent's and starts nothing", async () => {
    const { set, calls } = tool({ workspace, parent: at("approval-gated") });

    const result = await call(set, {
      operation: "delegate",
      task: "Push the branch",
      level: "full-access",
    });

    expect(result.result).toMatchObject({ status: "refused", reason: "level-above-parent" });
    expect(calls).not.toContain("admit");
    expect(calls).not.toContain("start");
  });

  it("starts a helper at Full access under a Full access parent", async () => {
    const { set, admitted } = tool({ workspace, parent: at("full-access") });

    await call(set, { operation: "delegate", task: "Ship it", level: "full-access" });

    expect(admitted[0]?.liveAuthority).toEqual(fullAccess);
  });

  it("starts a helper at Auto under an Auto parent with the parent's reviewer", async () => {
    const { set, admitted } = tool({
      workspace,
      parent: { ...at("approval-gated"), parentReviewed: true },
    });

    const result = await call(set, { operation: "delegate", task: "Fix the test", level: "auto" });

    expect(result.isError).not.toBe(true);
    // Auto is the parent's own level: Ask first, with the parent's reviewer answering.
    expect(admitted[0]?.liveAuthority).toEqual({
      ...fullAccess,
      executionPolicy: "approval-gated",
    });
  });

  it("starts Accept edits under an Auto parent with no reviewer of its own, wherever it runs", async () => {
    for (const shieldReviewsHelpers of [true, false]) {
      const { set, admitted } = tool({
        workspace,
        parent: { ...at("approval-gated"), parentReviewed: true },
        shieldReviewsHelpers,
      });

      const result = await call(set, {
        operation: "delegate",
        task: "Edit",
        level: "auto-accept-edits",
      });

      expect(result.result).toMatchObject({ status: "accepted" });
      // It ranks below its Auto parent; the parent's reviewer answers what is not an edit.
      expect(admitted[0]?.liveAuthority).toEqual({
        ...fullAccess,
        executionPolicy: "auto-accept-edits",
      });
    }
  });

  it("records no reviewer on Auto under an Auto parent, which is the parent's own grant", async () => {
    const { set, admitted } = tool({
      workspace,
      parent: { ...at("approval-gated"), parentReviewed: true },
      shieldReviewsHelpers: true,
    });

    await call(set, { operation: "delegate", task: "Fix the test", level: "auto" });

    expect(admitted[0]?.liveAuthority).toEqual({
      ...fullAccess,
      executionPolicy: "approval-gated",
    });
  });

  it("judges Auto's reviewer on the runtime the helper runs on, not the parent's", async () => {
    const judgedOn: string[] = [];
    // Shield can review a helper on the small model only.
    const reviewsOn = (target: { readonly modelId: string }) => {
      judgedOn.push(target.modelId);
      return target.modelId === "gpt-4o-mini";
    };
    const onSmall = tool({ workspace, parent: at("full-access"), shieldReviewsHelpers: reviewsOn });
    const onLarge = tool({ workspace, parent: at("full-access"), shieldReviewsHelpers: reviewsOn });
    const delegateOn = (set: typeof onSmall.set, modelId: string) =>
      call(set, {
        operation: "delegate",
        task: "Edit",
        level: "auto",
        providerInstanceId: String(ids.provider),
        modelId,
      });

    expect((await delegateOn(onSmall.set, "gpt-4o-mini")).result).toMatchObject({
      status: "accepted",
    });
    expect(onSmall.admitted[0]?.liveAuthority).toMatchObject({ reviewer: "octant-shield" });
    // The parent runs on gpt-4o, which Shield could not review either way.
    expect((await delegateOn(onLarge.set, "gpt-4o")).result).toMatchObject({
      status: "refused",
      reason: "reviewer-unavailable",
    });
    expect(judgedOn).toEqual(["gpt-4o-mini", "gpt-4o"]);
  });

  it("starts Auto under a Full access parent with Octant Shield as its recorded reviewer", async () => {
    const { set, admitted } = tool({
      workspace,
      parent: at("full-access"),
      shieldReviewsHelpers: true,
    });

    const result = await call(set, { operation: "delegate", task: "Edit", level: "auto" });

    expect(result.result).toMatchObject({ status: "accepted" });
    expect(admitted[0]?.liveAuthority).toEqual({
      ...fullAccess,
      executionPolicy: "approval-gated",
      reviewer: "octant-shield",
    });
  });

  it("refuses Auto under Full access when the person's reviewer cannot review the helper", async () => {
    const underFull = tool({ workspace, parent: at("full-access"), shieldReviewsHelpers: false });

    const auto = await call(underFull.set, { operation: "delegate", task: "Edit", level: "auto" });

    expect(auto.result).toMatchObject({ status: "refused", reason: "reviewer-unavailable" });
    expect(underFull.calls).not.toContain("start");
    // Refused before anything is journaled, the route decision included.
    expect(underFull.decisions).toEqual([]);
  });

  it("follows up a helper at Accept edits under its Auto parent, and refuses it once the parent drops to Ask first", async () => {
    const helper: AgentRunAuthority = { ...fullAccess, executionPolicy: "auto-accept-edits" };
    const completed = queuedRun({
      role: "research",
      authority: helper,
      routingReceipt: {
        mode: "work",
        projectId: ids.project,
        selectedProviderInstanceId: ids.provider,
        selectedModelId: decodeProviderModelId("gpt-4o"),
      } as never,
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 2 as never,
    });
    const resumedAt: AgentRunAuthority[] = [];
    const resume: AgentRunOrchestrationService["resume"] = async (_id, _version, live) => {
      resumedAt.push(live);
      return {
        kind: "run-updated",
        run: { ...completed, lifecycleStatus: "starting", version: 3 },
      } as never;
    };
    const followUp = {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 2,
      message: "Go on",
    };

    const underAuto = tool({
      workspace,
      mode: "work",
      runs: [completed],
      resume,
      parent: { ...at("approval-gated"), parentReviewed: true },
    });
    expect((await call(underAuto.set, followUp)).result).toMatchObject({ status: "accepted" });
    // The resumed helper is held to the grant at its own level.
    expect(resumedAt).toEqual([helper]);

    const underAskFirst = tool({
      workspace,
      mode: "work",
      runs: [completed],
      resume,
      parent: at("approval-gated"),
    });
    expect((await call(underAskFirst.set, followUp)).result).toMatchObject({
      status: "refused",
      reason: "authority-widening",
    });
    expect(resumedAt).toHaveLength(1);
  });

  it("refuses a follow-up of a helper Shield reviews when Shield cannot review it now, before anything is journaled", async () => {
    const helper: AgentRunAuthority = {
      ...fullAccess,
      executionPolicy: "approval-gated",
      reviewer: "octant-shield",
    };
    const completed = queuedRun({
      role: "research",
      authority: helper,
      routingReceipt: {
        mode: "work",
        projectId: ids.project,
        selectedProviderInstanceId: ids.provider,
        selectedModelId: decodeProviderModelId("gpt-4o"),
      } as never,
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 2 as never,
    });
    let resumed = 0;
    const resume: AgentRunOrchestrationService["resume"] = async () => {
      resumed += 1;
      return {
        kind: "run-updated",
        run: { ...completed, lifecycleStatus: "starting", version: 3 },
      } as never;
    };
    const followUp = {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 2,
      message: "Go on",
    };
    const withShield = (reviews: boolean) =>
      tool({
        workspace,
        mode: "work",
        runs: [completed],
        resume,
        parent: at("full-access"),
        shieldReviewsHelpers: reviews,
      });

    expect((await call(withShield(false).set, followUp)).result).toMatchObject({
      status: "refused",
      reason: "reviewer-unavailable",
    });
    expect(resumed).toBe(0);
    expect((await call(withShield(true).set, followUp)).result).toMatchObject({
      status: "accepted",
    });
    expect(resumed).toBe(1);
  });

  it("records no reviewer on Accept edits under a Full access parent", async () => {
    const { set, admitted } = tool({
      workspace,
      parent: at("full-access"),
      shieldReviewsHelpers: true,
    });

    await call(set, { operation: "delegate", task: "Edit", level: "auto-accept-edits" });

    // At Accept edits its person answers what is not an edit, as for any thread there.
    expect(admitted[0]?.liveAuthority).toEqual({
      ...fullAccess,
      executionPolicy: "auto-accept-edits",
    });
  });

  it("offers a helper only the targets that carry Octant's tools at its level", async () => {
    const judgedAt: Array<string | undefined> = [];
    const { set, calls } = tool({
      workspace,
      parent: at("full-access"),
      listTargetsAt: (executionPolicy) => {
        judgedAt.push(executionPolicy);
        // This runtime carries Octant's tools only at Full access.
        return executionPolicy === undefined || executionPolicy === "full-access" ? TARGETS : [];
      },
    });

    const result = await call(set, {
      operation: "delegate",
      task: "Edit",
      level: "auto-accept-edits",
      providerInstanceId: String(ids.provider),
      modelId: "gpt-4o",
    });

    expect(result.result).toMatchObject({
      status: "error",
      error: "delegate-target-unavailable",
    });
    expect(judgedAt).toContain("auto-accept-edits");
    expect(calls).not.toContain("start");
  });

  it("judges a follow-up's target at the helper's own level, as delegate does", async () => {
    const judgedAt: Array<string | undefined> = [];
    const completed = queuedRun({
      authority: { ...fullAccess, executionPolicy: "auto-accept-edits" },
      routingReceipt: {
        mode: "work",
        projectId: ids.project,
        selectedProviderInstanceId: ids.provider,
        selectedModelId: decodeProviderModelId("gpt-4o"),
      } as never,
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      version: 2 as never,
    });
    const resumed: string[] = [];
    const resume: AgentRunOrchestrationService["resume"] = async (id) => {
      resumed.push(String(id));
      return { kind: "run-updated", run: { ...completed, lifecycleStatus: "starting" } } as never;
    };
    const { set } = tool({
      workspace,
      mode: "work",
      runs: [completed],
      resume,
      parent: at("full-access"),
      listTargetsAt: (executionPolicy) => {
        judgedAt.push(executionPolicy);
        // This runtime carries Octant's tools only at Full access.
        return executionPolicy === undefined || executionPolicy === "full-access" ? TARGETS : [];
      },
    });

    const followedUp = await call(set, {
      operation: "follow-up",
      runId: ids.run,
      expectedVersion: 2,
      message: "Go on",
    });

    expect(followedUp.result).toMatchObject({ status: "refused" });
    expect(judgedAt).toContain("auto-accept-edits");
    expect(resumed).toEqual([]);
  });
});

describe("a parent agent answering its helper's question", () => {
  const QUESTION = "00000000-0000-4000-8000-0000000000a2";
  const APPROVAL = "00000000-0000-4000-8000-0000000000b2";
  const source = { runId: ids.run, providerInstanceId: ids.provider, modelId: "gpt-4o" };
  const running = queuedRun({
    lifecycleStatus: "running",
    routingReceipt: { mode: "code" },
  } as Partial<AgentRun>);

  /** A parent session whose helper waits on one question (or approval), and who answered it. */
  function parentSession(
    item:
      | { readonly kind: "question"; readonly secret?: true; readonly questionnaire?: unknown }
      | { readonly kind: "approval" },
    options: {
      readonly strict?: boolean;
      readonly asked?: "approved" | "denied";
      /** The parent thread cannot be read, so no provider names the answer. */
      readonly unreadableParent?: boolean;
    } = {},
  ) {
    const answers: Array<{ readonly answer: string; readonly actor: unknown }> = [];
    const asks: string[] = [];
    const view = {
      questions:
        item.kind === "question"
          ? [
              {
                id: QUESTION,
                prompt: "Which branch should I rebase onto?",
                options: ["main", "release"],
                status: "pending",
                source,
                askedAt: "2026-10-17T10:00:00.000Z",
                ...(item.secret === true ? { secret: true } : {}),
                ...(item.questionnaire === undefined ? {} : { questionnaire: item.questionnaire }),
              },
            ]
          : [],
      approvals:
        item.kind === "approval"
          ? [
              {
                id: APPROVAL,
                summary: "Push to the shared remote",
                status: "pending",
                source,
                askedAt: "2026-10-17T10:00:00.000Z",
              },
            ]
          : [],
    };
    const answerChildQuestion: Parameters<
      typeof createAgentsManagedTools
    >[0]["answerChildQuestion"] = (question, signal) =>
      answerChildQuestionAsAgent(
        {
          questions: {
            waiting: () =>
              item.kind === "question"
                ? [{ threadId: String(ids.thread), questionId: QUESTION }]
                : [],
            answer: (_threadId, _questionId, answer, actor) => {
              answers.push({ answer, actor });
              return "answered";
            },
          },
          readSession: (threadId) =>
            threadId === String(ids.thread) ? (view as never) : undefined,
          strict: () => options.strict === true,
          ask: async (summary) => {
            asks.push(summary);
            return options.asked ?? "denied";
          },
          providerInstanceId: () =>
            options.unreadableParent === true ? undefined : String(ids.provider),
          uuid: () => "00000000-0000-4000-8000-0000000000d2",
        },
        question,
        signal,
      );
    return { answers, asks, answerChildQuestion };
  }

  it("answers its helper's question with no ask, recorded as the agent with no space around it", async () => {
    const session = parentSession({ kind: "question" });
    const { set } = tool({ runs: [running], answerChildQuestion: session.answerChildQuestion });

    const answered = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: " main\n",
    });

    expect(answered.result).toMatchObject({ status: "answered", requestId: QUESTION });
    expect(session.asks).toEqual([]);
    expect(session.answers).toEqual([
      {
        answer: "main",
        actor: expect.objectContaining({
          kind: "agent",
          providerInstanceId: String(ids.provider),
          threadId: String(ids.thread),
        }),
      },
    ]);
  });

  it("refuses an answer where a follow-up would be refused or would ask the person, leaving the question for the person's card", async () => {
    const asked: string[] = [];
    const gates = [
      { gate: { posture: "off" as const }, reason: "creation-posture-off" },
      { gate: { paused: true }, reason: "session-paused" },
      {
        gate: {
          tainted: true,
          askMarkedDelegation: async () => {
            asked.push("ask");
            return true;
          },
        },
        reason: "delegate-tainted",
      },
    ];
    for (const { gate, reason } of gates) {
      const session = parentSession({ kind: "question" });
      const { set } = tool({
        runs: [running],
        answerChildQuestion: session.answerChildQuestion,
        ...gate,
      });

      const refused = await call(set, {
        operation: "answer",
        runId: String(running.id),
        requestId: QUESTION,
        answer: "main",
      });

      expect(refused.result).toMatchObject({ status: "refused", reason, requestId: QUESTION });
      expect((refused.result as { message: string }).message).toContain(
        "the person answers it on its card",
      );
      expect(session.answers).toEqual([]);
    }
    expect(asked).toEqual([]);
  });

  it("answers a helper's question while the host drains, since the answer ends a running turn rather than starting one", async () => {
    const session = parentSession({ kind: "question" });
    const { set } = tool({
      runs: [running],
      answerChildQuestion: session.answerChildQuestion,
      drainRefusal: () => HOST_DRAINING_REFUSAL,
    });

    const answered = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "main",
    });

    expect(answered.result).toMatchObject({ status: "answered", requestId: QUESTION });
  });

  it("refuses to answer a secret question", async () => {
    const session = parentSession({ kind: "question", secret: true });
    const { set } = tool({ runs: [running], answerChildQuestion: session.answerChildQuestion });

    const refused = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "hunter2",
    });

    expect(refused.result).toMatchObject({ error: "secret-question-forbidden" });
    expect(session.answers).toEqual([]);
  });

  it("finds no approval to answer", async () => {
    const session = parentSession({ kind: "approval" });
    const { set } = tool({ runs: [running], answerChildQuestion: session.answerChildQuestion });

    const refused = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: APPROVAL,
      answer: "approve",
    });

    expect(refused.result).toMatchObject({ error: "request-not-found" });
    expect(session.answers).toEqual([]);
  });

  it("answers run-not-found for another thread's helper", async () => {
    const session = parentSession({ kind: "question" });
    const elsewhere = queuedRun({
      parentThreadId: "00000000-0000-4000-8000-0000000000f9",
    } as Partial<AgentRun>);
    const { set } = tool({ runs: [elsewhere], answerChildQuestion: session.answerChildQuestion });

    const refused = await call(set, {
      operation: "answer",
      runId: String(elsewhere.id),
      requestId: QUESTION,
      answer: "main",
    });

    expect(refused.result).toMatchObject({ error: "run-not-found" });
    expect(session.answers).toEqual([]);
  });

  it("refuses an answer that does not fit a question set before asking anyone, and names its shape", async () => {
    const questionnaire = {
      questions: [
        {
          id: "branch",
          prompt: "Which branch?",
          selection: "single",
          options: [
            { id: "main", label: "main" },
            { id: "release", label: "release" },
          ],
          allowCustom: true,
        },
      ],
    };
    const session = parentSession(
      { kind: "question", questionnaire },
      { strict: true, asked: "approved" },
    );
    const { set } = tool({ runs: [running], answerChildQuestion: session.answerChildQuestion });

    const refused = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "main",
    });
    expect(refused.result).toMatchObject({
      error: "invalid-answer",
      message: expect.stringContaining('"selectedOptionIds"'),
    });
    expect(session.asks).toEqual([]);
    expect(session.answers).toEqual([]);

    // A written answer may run past 4,096 characters within the set's own bound.
    const written = JSON.stringify({
      version: 1,
      answers: [{ questionId: "branch", selectedOptionIds: [], customAnswer: "a".repeat(2_000) }],
      comment: "b".repeat(2_000),
    });
    expect(written.length).toBeGreaterThan(4_096);
    const answered = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: written,
    });
    expect(answered.result).toMatchObject({ status: "answered" });
    expect(session.asks).toHaveLength(1);
    expect(session.answers.map((entry) => entry.answer)).toEqual([written]);
  });

  it("leaves a Work helper's question set whose ids Work cannot show to the person, before asking anyone", async () => {
    const workHelper = queuedRun({
      lifecycleStatus: "running",
      routingReceipt: { mode: "work" },
    } as Partial<AgentRun>);
    const session = parentSession(
      {
        kind: "question",
        questionnaire: {
          questions: [
            {
              id: "layout.choice",
              prompt: "Which layout?",
              selection: "single",
              options: [
                { id: "grid", label: "Grid" },
                { id: "list", label: "List" },
              ],
            },
          ],
        },
      },
      { strict: true, asked: "approved" },
    );
    const { set } = tool({ runs: [workHelper], answerChildQuestion: session.answerChildQuestion });

    const refused = await call(set, {
      operation: "answer",
      runId: String(workHelper.id),
      requestId: QUESTION,
      answer: JSON.stringify({
        version: 1,
        answers: [{ questionId: "layout.choice", selectedOptionIds: ["grid"] }],
      }),
    });
    expect(refused.result).toMatchObject({
      error: "question-set-withheld",
      message: expect.stringContaining("card"),
    });
    expect(session.asks).toEqual([]);
    expect(session.answers).toEqual([]);
  });

  it("asks the person before answering under Strict", async () => {
    const declined = parentSession({ kind: "question" }, { strict: true, asked: "denied" });
    const first = tool({ runs: [running], answerChildQuestion: declined.answerChildQuestion });
    const refused = await call(first.set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "main",
    });
    expect(refused.result).toMatchObject({ error: "answer-declined" });
    expect(declined.asks).toHaveLength(1);
    expect(declined.answers).toEqual([]);

    const allowed = parentSession({ kind: "question" }, { strict: true, asked: "approved" });
    const second = tool({ runs: [running], answerChildQuestion: allowed.answerChildQuestion });
    const answered = await call(second.set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "main",
    });
    expect(answered.result).toMatchObject({ status: "answered" });
    expect(allowed.answers).toHaveLength(1);
  });

  it("asks nobody under Strict for an answer it could not send, as when the parent cannot be read", async () => {
    const session = parentSession(
      { kind: "question" },
      { strict: true, asked: "approved", unreadableParent: true },
    );
    const { set } = tool({ runs: [running], answerChildQuestion: session.answerChildQuestion });
    const outcome = await call(set, {
      operation: "answer",
      runId: String(running.id),
      requestId: QUESTION,
      answer: "main",
    });
    // The question still waits: the agent is told that, not that none exists.
    expect(outcome.result).toMatchObject({
      error: "answer-unavailable",
      message: expect.stringContaining("still waits"),
    });
    expect(session.asks).toEqual([]);
    expect(session.answers).toEqual([]);
  });
});

describe("where a helper's work came from", () => {
  const device = { deviceId: String(ids.window) };

  it.each([[{}], [device], [undefined]])(
    "starts it with its turn's origin (%j)",
    async (origin) => {
      const { set, admitted } = tool({ coordinatorScopeOrigin: () => origin });
      await call(set, { operation: "delegate", role: "research", task: "Check the docs" });
      expect(admitted).toHaveLength(1);
      expect(admitted[0]).toHaveProperty("coordinatorScopeOrigin", origin);
    },
  );

  it.each(["steer", "follow-up", "answer"])(
    "holds it to the turn that sends it words before they arrive (%s)",
    async (operation) => {
      const run = queuedRun({
        lifecycleStatus: operation === "follow-up" ? "completed" : "running",
        executionKind: "octant-managed",
        role: "research",
        authority: { ...authority, subagents: false },
        routingReceipt: {
          mode: "chat",
          selectedProviderInstanceId: ids.provider,
          selectedModelId: decodeProviderModelId("gpt-4o"),
        } as never,
      });
      for (const origin of [undefined, device]) {
        const made: ReturnType<typeof tool> = tool({
          runs: [run],
          coordinatorScopeOrigin: () => origin,
          steer: async () => {
            made.calls.push("words");
            return { kind: "run-updated", run };
          },
          resume: async () => {
            made.calls.push("words");
            return { kind: "run-updated", run };
          },
          answerChildQuestion: async () => {
            made.calls.push("words");
            return "answered" as never;
          },
        });
        await call(made.set, {
          operation,
          runId: String(run.id),
          ...(operation === "answer"
            ? { requestId: ids.run, answer: "main" }
            : { message: "Go on." }),
          ...(operation === "follow-up" ? { expectedVersion: run.version } : {}),
        });
        const lowered = `lower ${String(run.id)} ${JSON.stringify(origin)}`;
        expect(made.calls.filter((entry) => entry === "words" || entry === lowered)).toEqual([
          lowered,
          "words",
        ]);
      }
    },
  );
});

describe("steering a running managed helper", () => {
  it("steers a running managed child mid-turn with lead attribution and points completed children to follow-up", async () => {
    const steered: Array<{
      readonly runId: string;
      readonly expectedVersion: number;
      readonly message: string;
      readonly source?: "person" | "lead";
    }> = [];
    const running = queuedRun({
      lifecycleStatus: "running",
      executionKind: "octant-managed",
      routingReceipt: { mode: "chat" } as AgentRun["routingReceipt"],
    });
    const { set } = tool({
      runs: [running],
      steer: async (input) => {
        steered.push({
          runId: String(input.runId),
          expectedVersion: input.expectedVersion,
          message: input.message,
          ...(input.source === undefined ? {} : { source: input.source }),
        });
        return { kind: "run-updated", run: running };
      },
    });

    const outcome = await call(set, {
      operation: "steer",
      runId: ids.run,
      message: "The lead now has Gmail access; ask the lead for email codes instead.",
    });
    expect(outcome.result).toEqual({
      status: "steered",
      runId: ids.run,
      version: running.version,
    });
    expect(steered).toEqual([
      {
        runId: ids.run,
        expectedVersion: running.version,
        message: "The lead now has Gmail access; ask the lead for email codes instead.",
        source: "lead",
      },
    ]);

    const completed = queuedRun({
      lifecycleStatus: "completed",
      executionKind: "octant-managed",
      routingReceipt: { mode: "chat" } as AgentRun["routingReceipt"],
    });
    const completedTool = tool({ runs: [completed] });
    const refused = await call(completedTool.set, {
      operation: "steer",
      runId: ids.run,
      message: "Too late",
    });
    expect(refused.result).toMatchObject({
      status: "refused",
      reason: "unsupported-transition",
      message: expect.stringContaining("follow-up"),
    });

    // Near-limit lead steer accounts for the `[From parent lead]\n\n` prefix (max 4076 chars).
    const tooLong = await call(set, {
      operation: "steer",
      runId: ids.run,
      message: "a".repeat(4077),
    });
    expect(tooLong.result).toMatchObject({
      status: "refused",
      reason: "invalid-steer",
    });
  });
});

describe("named provider profiles, per-model options, and cross-computer delegation", () => {
  const auroraId = "00000000-0000-4000-8000-000000000011";
  const archiveId = "00000000-0000-4000-8000-000000000012";
  const remoteThreadId = "00000000-0000-4000-8000-000000000091";

  it("reports per-model options, disabled account reasons, search filtering, and linked computers in capabilities, and targets named profiles with options on delegate", async () => {
    const admittedCommands: unknown[] = [];
    const { set } = tool({
      targets: [
        {
          providerInstanceId: auroraId,
          displayName: "Claude Aurora",
          driverKind: "antigravity",
          modelIds: ["claude-opus-5-5"],
          reasoningByModel: {
            "claude-opus-5-5": ["low", "medium", "high"],
          },
          models: [
            {
              id: "claude-opus-5-5",
              label: "Claude Opus 5.5",
              options: [
                {
                  id: "thought_level",
                  label: "Thought level",
                  kind: "selection",
                  values: ["low", "medium", "high"],
                },
                {
                  id: "fast",
                  label: "Fast mode",
                  kind: "boolean",
                  values: [false, true],
                },
              ],
            },
          ],
        },
      ],
      listUnavailableTargets: () => [
        {
          providerInstanceId: archiveId,
          displayName: "Claude Archive",
          driverKind: "claude",
          reason: "disabled",
          message: "Disabled in Settings → Providers.",
        },
      ],
      admitted: {
        admit: (command) => {
          admittedCommands.push(command);
          return { kind: "run-accepted", run: queuedRun() } as never;
        },
      },
      remoteDelegation: () => ({
        mayReachMembers: () => true,
        journal: { helpers: () => [], recordSent: () => undefined },
        remote: {
          members: () => [
            {
              memberId: ids.member as never,
              name: "macmini-devbox",
            },
          ],
          captureLink: () => () => true,
          reachable: async () => true,
          grant: async () => ({
            status: "granted",
            response: {
              threadActions: { projects: "all", level: "auto" },
              workerProjects: {
                platform: "darwin",
                load: "light",
                projects: [
                  {
                    projectId: decodeProjectId(ids.targetProject),
                    name: "Octant Remote",
                    mode: "code",
                  },
                ],
              },
            },
          }),
          list: async () => ({ status: "refused", kind: "unreachable" }),
          read: async () => ({ status: "refused", kind: "unavailable" }),
          state: async () => ({ status: "refused", kind: "unavailable" }),
          act: async () => ({ status: "refused", kind: "unreachable" }),
          capabilities: async (_memberId, query) => ({
            status: "capabilities",
            response: {
              platform: "darwin",
              load: "light",
              ceiling: "auto",
              projects: [
                {
                  projectId: decodeProjectId(ids.targetProject),
                  name: "Octant Remote",
                  mode: "code",
                },
              ],
              targets: [
                {
                  providerInstanceId: "00000000-0000-4000-8000-000000000077",
                  displayName: `Remote (${query?.search ?? "all"})`,
                  driverKind: "claude",
                  modelIds: ["claude-opus-5-5"],
                  models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }],
                },
              ],
              unavailableTargets: [],
            },
          }),
        },
      }),
    });

    const localCaps = await call(set, { operation: "capabilities", search: "aurora" });
    expect(localCaps.isError).toBeUndefined();
    expect(localCaps.result).toMatchObject({
      status: "ok",
      targets: [
        {
          providerInstanceId: auroraId,
          displayName: "Claude Aurora",
          models: [
            {
              id: "claude-opus-5-5",
              options: [
                { id: "thought_level", kind: "selection", values: ["low", "medium", "high"] },
                { id: "fast", kind: "boolean", values: [false, true] },
              ],
            },
          ],
        },
      ],
      members: [{ memberId: ids.member, name: "macmini-devbox" }],
    });

    const disabledSearch = await call(set, { operation: "capabilities", search: "archive" });
    expect(disabledSearch.result).toMatchObject({
      status: "ok",
      targets: [],
      unavailableTargets: [{ displayName: "Claude Archive", reason: "disabled" }],
    });

    const remoteCaps = await call(set, {
      operation: "capabilities",
      member: ids.member,
      projectId: ids.targetProject,
      search: "opus",
    });
    expect(remoteCaps.isError).toBeUndefined();
    expect(JSON.stringify(remoteCaps.result)).toContain("Remote (opus)");

    const delegated = await call(set, {
      operation: "delegate",
      role: "research",
      task: "Review PR #3545 on Opus 5.5 High.",
      providerInstanceId: "claude aurora",
      modelId: "claude-opus-5-5",
      options: { thought_level: "high", fast: false },
    });
    expect(delegated.isError).toBeUndefined();
    expect(admittedCommands[0]).toMatchObject({
      kind: "request-agent-run",
      routingReceipt: {
        selectedProviderInstanceId: auroraId,
        selectedModelId: "claude-opus-5-5",
        rawReasoning: "high",
        modelOptionValues: { thought_level: "high", fast: "false" },
      },
    });
  });

  it("supervises a helper across a linked computer through delegate, status, answer, steer, wait, follow-up, and cancel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-helper-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });

      const remoteActs: Array<{ readonly operation: string; readonly fields: unknown }> = [];
      let remoteState: "working" | "waiting" | "done" = "waiting";
      let pendingQuestions: ReadonlyArray<{
        readonly requestId: string;
        readonly text?: string;
        readonly secret?: boolean;
      }> = [{ requestId: "q-1", text: "Which target branch should I compare against?" }];
      const remoteReference = remoteSiblingThreadReference({
        threadId: decodeSiblingThreadId(remoteThreadId),
        projectId: decodeProjectId(ids.targetProject),
        memberId: ids.member as never,
      });

      const localCompleted = queuedRun({
        id: decodeAgentRunId(ids.run),
        lifecycleStatus: "completed",
        result: { text: "local done" } as never,
      });

      const instance = tool({
        mode: "code",
        parentTurnId: "turn",
        resultTexts: { [ids.run]: "Local review passed." },
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [
              {
                memberId: ids.member as never,
                name: "macmini-devbox",
              },
            ],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({
              status: "granted",
              response: {
                threadActions: { projects: "all", level: "auto" },
                workerProjects: {
                  platform: "darwin",
                  load: "light",
                  projects: [
                    {
                      projectId: decodeProjectId(ids.targetProject),
                      name: "Octant Remote",
                      mode: "code",
                    },
                  ],
                },
              },
            }),
            capabilities: async () => ({
              status: "capabilities",
              response: {
                platform: "darwin",
                load: "light",
                ceiling: "auto",
                projects: [
                  {
                    projectId: decodeProjectId(ids.targetProject),
                    name: "Octant Remote",
                    mode: "code",
                  },
                ],
                targets: [],
                unavailableTargets: [],
              },
            }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () => ({ status: "state", response: { state: remoteState } }) as never,
            read: async () =>
              ({
                status: "read",
                response: {
                  title: "Remote helper",
                  state: remoteState,
                  truncated: false,
                  transcript: [
                    {
                      role: "assistant",
                      text: "Remote review finished with zero blockers.",
                      occurredAt: decodeUtcTimestamp(now),
                    },
                  ],
                },
              }) as never,
            act: async (_memberId, request) => {
              remoteActs.push({ operation: request.operation, fields: request.fields });
              if (request.operation === "launch") {
                return {
                  status: "acted",
                  response: {
                    result: {
                      status: "launched",
                      threads: [{ reference: remoteReference, status: "started" }],
                    },
                    isError: false,
                  },
                };
              }
              if (request.operation === "pending-requests") {
                return {
                  status: "acted",
                  response: {
                    result: {
                      status: "ok",
                      requests: pendingQuestions,
                    },
                    isError: false,
                  },
                };
              }
              return {
                status: "acted",
                response: { result: { status: "ok" }, isError: false },
              };
            },
          },
        }),
      });

      const delegated = await call(instance.set, {
        operation: "delegate",
        member: ids.member,
        projectId: ids.targetProject,
        role: "review",
        task: "Review the macOS build on macmini-devbox.",
        providerInstanceId: "Claude Aurora",
        modelId: "claude-opus-5-5",
        options: { thought_level: "high" },
        isolation: "worktree",
      });
      expect(delegated.isError).toBeUndefined();
      const remoteRunId = (delegated.result as { runId: string }).runId;
      expect(delegated.result).toMatchObject({ wait: { operation: "wait", runId: remoteRunId } });
      const firstWait = await call(instance.set, { operation: "wait", timeoutMs: 120_000 });
      expect(firstWait.result).toMatchObject({
        status: "waiting-on-person",
        runId: remoteRunId,
        waitingOn: { kind: "question", requestId: "q-1" },
      });
      expect(remoteActs[0]).toMatchObject({
        operation: "launch",
        fields: {
          providerInstanceId: "Claude Aurora",
          modelId: "claude-opus-5-5",
          options: { thought_level: "high" },
          workspaceStrategy: { type: "worktree" },
        },
      });

      // Status reports the remote helper waiting on its question.
      const status = await call(instance.set, { operation: "status", runId: remoteRunId });
      expect(status.result).toMatchObject({
        status: "ok",
        children: [
          {
            runId: remoteRunId,
            member: ids.member,
            projectId: ids.targetProject,
            waitingOn: {
              kind: "question",
              requestId: "q-1",
              prompt: expect.stringContaining("Which target branch should I compare against?"),
            },
          },
        ],
      });

      // Answering a non-secret question succeeds; answering a secret question is refused.
      const answered = await call(instance.set, {
        operation: "answer",
        runId: remoteRunId,
        requestId: "q-1",
        answer: "main",
      });
      expect(answered.result).toMatchObject({ status: "answered", requestId: "q-1" });

      pendingQuestions = [{ requestId: "q-secret", secret: true }];
      const secretRefused = await call(instance.set, {
        operation: "answer",
        runId: remoteRunId,
        requestId: "q-secret",
        answer: "do-not-send",
      });
      expect(secretRefused.isError).toBe(true);
      expect(secretRefused.result).toMatchObject({ error: "secret-question-forbidden" });

      // Steer forwards lead attribution while running.
      pendingQuestions = [];
      remoteState = "working";
      const steered = await call(instance.set, {
        operation: "steer",
        runId: remoteRunId,
        message: "Focus on packaging checks.",
      });
      expect(steered.result).toMatchObject({ status: "steered", runId: remoteRunId });
      expect(remoteActs.at(-1)).toMatchObject({
        operation: "send",
        fields: {
          mode: "steer",
          message: "[From parent lead]\n\nFocus on packaging checks.",
        },
      });

      // Multi-run wait settles local and remote helpers together, recording outside-content ingestion.
      instance.currentRuns().push(localCompleted);
      remoteState = "done";
      const multiWait = await call(instance.set, {
        operation: "wait",
        runIds: [ids.run, remoteRunId],
        timeoutMs: 0,
      });
      expect(multiWait.isError).toBeUndefined();
      expect(multiWait.result).toMatchObject({
        status: "settled",
        settled: [
          { runId: ids.run, status: "completed", text: "Local review passed." },
          {
            runId: remoteRunId,
            status: "completed",
            member: ids.member,
            text: expect.stringContaining("Remote review finished with zero blockers."),
          },
        ],
      });
      expect(instance.ingested).toContain("remote");

      // Follow-up resumes the settled remote helper on generation 2, and cancel stops it.
      const latestVersion =
        (
          (await call(instance.set, { operation: "status", runId: remoteRunId })).result as {
            children: ReadonlyArray<{ version: number }>;
          }
        ).children[0]?.version ?? 1;
      const followedUp = await call(instance.set, {
        operation: "follow-up",
        runId: remoteRunId,
        expectedVersion: latestVersion,
        message: "Re-verify after commit.",
      });
      expect(followedUp.result).toMatchObject({
        status: "accepted",
        runId: remoteRunId,
        generation: 2,
      });

      remoteState = "working";
      const cancelled = await call(instance.set, {
        operation: "cancel",
        runId: remoteRunId,
      });
      expect(cancelled.result).toMatchObject({
        status: "cancelled",
        runId: remoteRunId,
      });
      expect(remoteActs.at(-1)?.operation).toBe("interrupt");
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refuses remote capabilities, delegation, answer, steer, follow-up, and cancel when parent authorization fails", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-unauth-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const existingRunId = "00000000-0000-4000-8000-0000000000d9";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId("00000000-0000-4000-8000-0000000000e9"),
        action: "launch",
        outcome: "done",
        helper: {
          runId: existingRunId,
          role: "implementation",
          state: "waiting-for-person",
          generation: 1,
        },
      });
      let remoteCalls = 0;
      const askSpy = vi.fn(async () => true);
      const instance = tool({
        mode: "code",
        strict: true,
        authorizeCreation: () => undefined,
        askRemoteQuestionAnswer: askSpy,
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            read: async () => ({ status: "refused", kind: "unavailable" }),
            state: async () => ({ status: "refused", kind: "unavailable" }),
            capabilities: async () => {
              remoteCalls += 1;
              return { status: "refused", kind: "unavailable" };
            },
            act: async () => {
              remoteCalls += 1;
              return { status: "refused", kind: "unreachable" };
            },
          },
        }),
      });

      const caps = await call(instance.set, { operation: "capabilities", member: ids.member });
      expect(caps.isError).toBe(true);
      expect(caps.result).toMatchObject({ error: "delegate-target-unavailable" });

      const delegated = await call(instance.set, {
        operation: "delegate",
        member: ids.member,
        projectId: ids.targetProject,
        role: "implementation",
        task: "Run remote checks.",
      });
      expect(delegated.result).toMatchObject({ status: "refused", reason: "unauthorized" });

      const steered = await call(instance.set, {
        operation: "steer",
        runId: existingRunId,
        message: "Stop early.",
      });
      expect(steered.result).toMatchObject({ status: "refused", reason: "unauthorized" });

      const followed = await call(instance.set, {
        operation: "follow-up",
        runId: existingRunId,
        expectedVersion: 1,
        message: "Continue.",
      });
      expect(followed.result).toMatchObject({ status: "refused", reason: "unauthorized" });

      const answered = await call(instance.set, {
        operation: "answer",
        runId: existingRunId,
        requestId: "q-1",
        answer: "yes",
      });
      expect(answered.result).toMatchObject({ status: "refused", reason: "unauthorized" });
      expect(askSpy).not.toHaveBeenCalled();

      const cancelled = await call(instance.set, {
        operation: "cancel",
        runId: existingRunId,
      });
      expect(cancelled.isError).toBe(true);
      expect(cancelled.result).toMatchObject({ error: "cancel-unauthorized" });
      expect(remoteCalls).toBe(0);
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refreshes a waiting-for-person remote helper during multi-run wait after the person answers on the remote computer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-wait-refresh-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const remoteRunId = "00000000-0000-4000-8000-0000000000da";
      const remoteThread = "00000000-0000-4000-8000-0000000000ea";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(remoteThread),
        action: "helper-state",
        outcome: "done",
        helper: {
          runId: remoteRunId,
          role: "implementation",
          state: "waiting-for-person",
          generation: 1,
        },
      });
      const localCompleted = queuedRun({
        id: decodeAgentRunId(ids.run),
        lifecycleStatus: "completed",
        result: { text: "local done" } as never,
      });
      const instance = tool({
        mode: "code",
        runs: [localCompleted],
        resultTexts: { [ids.run]: "Local finished." },
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () => ({
              status: "state",
              response: { state: "done", lastCompletedTurnId: "turn-2" } as never,
            }),
            read: async () => ({
              status: "read",
              response: {
                transcript: [{ role: "assistant", text: "Completed after remote answer." }],
              } as never,
            }),
            act: async () => ({ status: "refused", kind: "unreachable" }),
          },
        }),
      });

      const waited = await call(instance.set, {
        operation: "wait",
        runIds: [ids.run, remoteRunId],
        timeoutMs: 0,
      });
      expect(waited.isError).toBeUndefined();
      expect(waited.result).toMatchObject({
        status: "settled",
        settled: [
          { runId: ids.run, status: "completed", text: "Local finished." },
          {
            runId: remoteRunId,
            status: "completed",
            text: expect.stringContaining("Completed after remote answer."),
          },
        ],
      });
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("budgets local and remote waiting helpers together within 64 KiB in status without marking withheld remote question words", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-status-budget-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const largePrompt = "Q".repeat(13_500);
      const localIds = [
        "00000000-0000-4000-8000-000000000101",
        "00000000-0000-4000-8000-000000000102",
        "00000000-0000-4000-8000-000000000103",
        "00000000-0000-4000-8000-000000000104",
      ];
      const localRuns = localIds.map((id) =>
        queuedRun({
          id: decodeAgentRunId(id),
          lifecycleStatus: "running",
          routingReceipt: { mode: "code" } as never,
        }),
      );
      const localSummary: ReadonlyArray<AgentRunParentSummaryEntry> = localIds.map(
        (id) =>
          ({
            runId: decodeAgentRunId(id),
            role: "research",
            task: "T".repeat(13_500),
            lifecycleStatus: "running",
            route: {
              requestedProviderInstanceId: ids.provider,
              requestedModelId: decodeProviderModelId("gpt-4o"),
              executionProviderInstanceId: ids.provider,
              executionModelId: decodeProviderModelId("gpt-4o"),
              poolDerived: false,
            },
          }) as never,
      );
      const remoteIds = [
        "00000000-0000-4000-8000-000000000201",
        "00000000-0000-4000-8000-000000000202",
      ];
      remoteIds.forEach((runId, idx) => {
        peerJournal.recordSent(ids.thread, {
          memberId: ids.member as never,
          projectId: decodeProjectId(ids.targetProject),
          targetThreadId: decodeSiblingThreadId(
            `00000000-0000-4000-8000-00000000030${String(idx + 1)}`,
          ),
          action: "helper-state",
          outcome: "done",
          helper: {
            runId,
            role: "research",
            state: "waiting-for-person",
            generation: 1,
          },
        });
      });

      const instance = tool({
        runs: localRuns,
        summary: localSummary,
        waitReads: {
          approvals: { waiting: () => [] },
          questions: {
            waiting: () =>
              localIds.map((_id, idx) => ({
                threadId: String(ids.thread),
                questionId: `00000000-0000-4000-8000-00000000050${String(idx + 1)}`,
              })),
          },
          readSession: () =>
            ({
              questions: localIds.map((id, idx) => ({
                id: `00000000-0000-4000-8000-00000000050${String(idx + 1)}`,
                prompt: largePrompt,
                options: [],
                status: "pending",
                source: { runId: id, providerInstanceId: ids.provider, modelId: "gpt-4o" },
                askedAt: now,
              })),
            }) as never,
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            read: async () => ({ status: "refused", kind: "unavailable" }),
            state: async () => ({
              status: "state",
              response: { state: "waiting" } as never,
            }),
            act: async (_memberId, action) => {
              if (action.operation === "pending-requests") {
                return {
                  status: "acted",
                  response: {
                    isError: false,
                    result: {
                      requests: [
                        { requestId: `remote-${String(action.threadId)}`, text: largePrompt },
                      ],
                    },
                  },
                };
              }
              return { status: "refused", kind: "unreachable" };
            },
          },
        }),
      });

      const statusRes = await call(instance.set, { operation: "status" });
      expect(statusRes.isError).toBeUndefined();
      const serializedBytes = Buffer.byteLength(JSON.stringify(statusRes.result), "utf8");
      expect(serializedBytes).toBeLessThanOrEqual(MAX_PROVIDER_TOOL_RESULT_BYTES);
      const children = (
        statusRes.result as {
          children: ReadonlyArray<{
            runId: string;
            waitingOn?: { requestId?: string; prompt?: string; wordsWithheld?: boolean };
          }>;
        }
      ).children;
      expect(children).toHaveLength(6);
      for (const remoteId of remoteIds) {
        const row = children.find((entry) => entry.runId === remoteId);
        expect(row?.waitingOn?.requestId).toBeDefined();
        expect(row?.waitingOn?.prompt).toBeUndefined();
        expect(row?.waitingOn?.wordsWithheld).toBe(true);
      }
      // Because local waiting prompts exhausted the 64 KiB budget before remote words,
      // remote outside-content ingestion is not recorded for withheld remote prompts.
      expect(instance.ingested).not.toContain("remote");
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("reads remote questionnaire details, collects unclipped Done replies, and fails a follow-up generation that finishes without a new completed turn", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-gen-questionnaire-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const remoteRunId = "00000000-0000-4000-8000-000000000401";
      const remoteThread = "00000000-0000-4000-8000-000000000402";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(remoteThread),
        action: "launch",
        outcome: "done",
        helper: {
          runId: remoteRunId,
          role: "implementation",
          state: "waiting-for-person",
          generation: 1,
        },
      });

      let currentRemoteState: "working" | "waiting" | "idle" | "done" = "waiting";
      let lastCompletedTurnId: string | undefined;
      const fullSixKilobyteReply = `{"summary":"${"A".repeat(6_200)}"}`;
      const readFlags: Array<boolean | undefined> = [];

      const instance = tool({
        mode: "code",
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () => ({
              status: "state",
              response: {
                state: currentRemoteState,
                ...(lastCompletedTurnId === undefined ? {} : { lastCompletedTurnId }),
              } as never,
            }),
            read: async (_m, _p, _t, readOptions) => {
              readFlags.push(readOptions?.includeDoneForHelper);
              return {
                status: "read",
                response: {
                  transcript: [
                    { role: "assistant", text: `${fullSixKilobyteReply.slice(0, 3_999)}…` },
                  ],
                  latestReply: fullSixKilobyteReply,
                  latestReplyTruncated: false,
                } as never,
              };
            },
            act: async (_m, action) => {
              if (action.operation === "pending-requests" && action.fields.action === "list") {
                return {
                  status: "acted",
                  response: {
                    isError: false,
                    result: {
                      requests: [{ requestId: "q-struct", text: "2 questions" }],
                    },
                  },
                };
              }
              if (action.operation === "pending-requests" && action.fields.action === "read") {
                return {
                  status: "acted",
                  response: {
                    isError: false,
                    result: {
                      request: {
                        requestId: "q-struct",
                        text: "2 questions",
                        questionnaire: {
                          questions: [
                            {
                              id: "scope",
                              header: "Scope",
                              prompt: "Which packages should this touch?",
                              selection: "single",
                              options: [
                                { id: "server-only", label: "Server only" },
                                { id: "full-stack", label: "Server and web" },
                              ],
                            },
                          ],
                        },
                      },
                    },
                  },
                };
              }
              if (action.operation === "send") {
                return {
                  status: "acted",
                  response: { isError: false, result: { status: "sent" } },
                };
              }
              return { status: "refused", kind: "unreachable" };
            },
          },
        }),
      });

      // 1. status reads questionnaire details via pending-requests read instead of only the summary header.
      const statusWaiting = await call(instance.set, { operation: "status", runId: remoteRunId });
      const waitingChild = (
        statusWaiting.result as {
          children: ReadonlyArray<{
            waitingOn?: { prompt?: string; questionnaire?: unknown };
          }>;
        }
      ).children[0];
      expect(waitingChild?.waitingOn?.prompt).toContain("questionId=scope");
      expect(waitingChild?.waitingOn?.prompt).toContain("server-only: Server only");
      expect(waitingChild?.waitingOn?.questionnaire).toEqual({
        questions: [
          {
            id: "scope",
            selection: "single",
            optionIds: ["server-only", "full-stack"],
          },
        ],
      });

      // 2. Generation 1 finishes and reaches Done; wait passes includeDoneForHelper and returns the full >4,000-char reply.
      currentRemoteState = "done";
      lastCompletedTurnId = "10000000-0000-4000-8000-000000000901";
      const gen1Wait = await call(instance.set, {
        operation: "wait",
        runId: remoteRunId,
        timeoutMs: 0,
      });
      expect(readFlags).toContain(true);
      expect(gen1Wait.result).toMatchObject({
        status: "completed",
        generation: 1,
        truncated: false,
        text: expect.stringContaining(fullSixKilobyteReply),
      });

      // If a person subsequently runs another turn on that remote thread before follow-up,
      // waiting on generation 1 refuses rather than mislabeling the newer turn as generation 1.
      lastCompletedTurnId = "10000000-0000-4000-8000-000000000902";
      const staleGen1Wait = await call(instance.set, {
        operation: "wait",
        runId: remoteRunId,
        timeoutMs: 0,
      });
      expect(staleGen1Wait.isError).toBe(true);
      expect(staleGen1Wait.result).toMatchObject({ error: "result-unavailable" });
      lastCompletedTurnId = "10000000-0000-4000-8000-000000000901";

      // 3. Follow-up starts generation 2; if generation 2 stops idle with generation 1's lastCompletedTurnId,
      // wait reports generation 2 as failed rather than returning generation 1's stale reply.
      const statusDone = await call(instance.set, { operation: "status", runId: remoteRunId });
      const versionBeforeFollowUp =
        (
          statusDone.result as {
            children: ReadonlyArray<{ version: number }>;
          }
        ).children[0]?.version ?? 1;
      const followUp = await call(instance.set, {
        operation: "follow-up",
        runId: remoteRunId,
        expectedVersion: versionBeforeFollowUp,
        message: "Run a second pass.",
      });
      expect(followUp.result).toMatchObject({ status: "accepted", generation: 2 });

      currentRemoteState = "idle";
      // lastCompletedTurnId remains generation 1's turn id ("...0901") because generation 2 failed!
      const gen2Wait = await call(instance.set, {
        operation: "wait",
        runId: remoteRunId,
        timeoutMs: 0,
      });
      expect(gen2Wait.result).toMatchObject({
        status: "failed",
        runId: remoteRunId,
        generation: 2,
      });
      expect((gen2Wait.result as { text?: string }).text).toBeUndefined();
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("clears inherited parent reasoning and model options when an implicitly routed delegation passes empty options", async () => {
    const admittedCommands: Array<unknown> = [];
    const { set } = tool({
      inheritParentRoute: true,
      targets: [
        {
          providerInstanceId: String(ids.provider),
          displayName: "OpenAI",
          driverKind: "openai",
          modelIds: ["gpt-4o"],
          reasoningByModel: { "gpt-4o": ["low", "medium", "high"] },
          models: [
            {
              id: "gpt-4o",
              label: "GPT-4o",
              options: [
                {
                  id: "effort",
                  label: "Effort",
                  kind: "selection",
                  values: ["low", "medium", "high"],
                },
                { id: "fast", label: "Fast", kind: "boolean", values: [false, true] },
              ],
            },
          ],
        },
      ],
      parent: {
        parentRoute: {
          providerInstanceId: ids.provider,
          modelId: decodeProviderModelId("gpt-4o"),
          reasoning: "high",
          modelOptionValues: { effort: "high", fast: "true" },
        },
      },
      admitted: {
        admit: (command) => {
          admittedCommands.push(command);
          return { kind: "run-accepted", run: queuedRun() } as never;
        },
      },
    });
    const inherited = await call(set, {
      operation: "delegate",
      role: "research",
      task: "Run with inherited parent options.",
    });
    expect(inherited.isError).toBeUndefined();
    const inheritedReceipt = (
      admittedCommands[0] as {
        routingReceipt?: { rawReasoning?: string; modelOptionValues?: Record<string, string> };
      }
    )?.routingReceipt;
    expect(inheritedReceipt?.rawReasoning).toBe("high");
    expect(inheritedReceipt?.modelOptionValues).toEqual({ effort: "high", fast: "true" });

    const cleared = await call(set, {
      operation: "delegate",
      role: "research",
      task: "Run with provider defaults.",
      options: {},
    });
    expect(cleared.isError).toBeUndefined();
    const clearedReceipt = (
      admittedCommands[1] as {
        routingReceipt?: { rawReasoning?: string; modelOptionValues?: Record<string, string> };
      }
    )?.routingReceipt;
    expect(clearedReceipt?.rawReasoning).toBeUndefined();
    expect(clearedReceipt?.modelOptionValues).toBeUndefined();
  });

  it("refuses steering a remote helper once its turn has settled, both before and after status refresh", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-settled-steer-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const remoteRunId = "00000000-0000-4000-8000-0000000000df";
      const remoteThread = "00000000-0000-4000-8000-0000000000ef";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(remoteThread),
        action: "launch",
        outcome: "done",
        helper: {
          runId: remoteRunId,
          role: "implementation",
          state: "working",
          generation: 1,
        },
      });
      let stateCalls = 0;
      let actCalls = 0;
      const instance = tool({
        mode: "code",
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            capabilities: async () => ({ status: "refused", kind: "unavailable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () => {
              stateCalls += 1;
              return {
                status: "state",
                response: {
                  state: "idle",
                  lastCompletedTurnId: "10000000-0000-4000-8000-000000000999",
                },
              } as never;
            },
            read: async () =>
              ({
                status: "read",
                response: {
                  title: "Remote helper",
                  state: "idle",
                  truncated: false,
                  latestReply: "Settled before steer.",
                  latestReplyTurnId: "10000000-0000-4000-8000-000000000999",
                  transcript: [],
                },
              }) as never,
            act: async () => {
              actCalls += 1;
              return {
                status: "acted",
                response: { result: { status: "steered" }, isError: false },
              };
            },
          },
        }),
      });

      // 1. Even while still journaled as "working" locally, live remote settlement refuses steer without sending.
      const beforeRefresh = await call(instance.set, {
        operation: "steer",
        runId: remoteRunId,
        message: "Too late to steer",
      });
      expect(beforeRefresh.result).toMatchObject({
        status: "refused",
        reason: "unsupported-transition",
        runId: remoteRunId,
        message: expect.stringContaining("follow-up"),
      });
      expect(stateCalls).toBe(1);
      expect(actCalls).toBe(0);

      // 2. Once journaled as "completed", steer refuses up front without even querying remote state,
      // and wait still collects the recorded completed turn cleanly.
      const afterRefresh = await call(instance.set, {
        operation: "steer",
        runId: remoteRunId,
        message: "Still settled",
      });
      expect(afterRefresh.result).toMatchObject({
        status: "refused",
        reason: "unsupported-transition",
        runId: remoteRunId,
        message: expect.stringContaining("follow-up"),
      });
      expect(stateCalls).toBe(1);
      expect(actCalls).toBe(0);

      const collected = await call(instance.set, {
        operation: "wait",
        runId: remoteRunId,
        timeoutMs: 0,
      });
      expect(collected.result).toMatchObject({
        status: "completed",
        runId: remoteRunId,
        text: expect.stringContaining("Settled before steer."),
      });
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refuses cancelling an unconfirmed remote helper without a thread id and clips oversized remote replies into the single-run wait budget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-unconfirmed-and-budget-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const unconfirmedRunId = "00000000-0000-4000-8000-0000000000e1";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        action: "launch",
        outcome: "pending",
        helper: {
          runId: unconfirmedRunId,
          role: "implementation",
          state: "unconfirmed",
          generation: 1,
        },
      });
      const oversizedRunId = "00000000-0000-4000-8000-0000000000e2";
      const oversizedThread = "00000000-0000-4000-8000-0000000000f2";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(oversizedThread),
        action: "helper-state",
        outcome: "done",
        helper: {
          runId: oversizedRunId,
          role: "review",
          state: "completed",
          generation: 1,
          completedTurnId: "10000000-0000-4000-8000-000000000998",
        },
      });
      const oversizedReply = "😀".repeat(32_768);
      const instance = tool({
        mode: "code",
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            capabilities: async () => ({ status: "refused", kind: "unavailable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () =>
              ({
                status: "state",
                response: {
                  state: "idle",
                  lastCompletedTurnId: "10000000-0000-4000-8000-000000000998",
                },
              }) as never,
            read: async () =>
              ({
                status: "read",
                response: {
                  title: "Oversized remote helper",
                  state: "idle",
                  truncated: false,
                  latestReply: oversizedReply,
                  latestReplyTruncated: false,
                  latestReplyTurnId: "10000000-0000-4000-8000-000000000998",
                  transcript: [],
                },
              }) as never,
            act: async () => ({ status: "refused", kind: "unreachable" }),
          },
        }),
      });

      // 1. Unconfirmed launch without targetThreadId refuses cancel rather than falsely reporting cancelled.
      const unconfirmedCancel = await call(instance.set, {
        operation: "cancel",
        runId: unconfirmedRunId,
      });
      expect(unconfirmedCancel.result).toMatchObject({
        status: "refused",
        reason: "remote-cancel-unconfirmed",
        runId: unconfirmedRunId,
      });

      // 2. Single-run wait fits a 65,536-code-unit multibyte reply within the 64 KiB serialized budget with truncated: true.
      const singleWait = await call(instance.set, {
        operation: "wait",
        runId: oversizedRunId,
        timeoutMs: 0,
      });
      expect(singleWait.isError).toBeUndefined();
      expect(singleWait.result).toMatchObject({
        status: "completed",
        runId: oversizedRunId,
        truncated: true,
      });
      expect(Buffer.byteLength(JSON.stringify(singleWait.result), "utf8")).toBeLessThanOrEqual(
        65_536,
      );
      expect(JSON.stringify(singleWait.result)).not.toContain("\\ud8");
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("serializes overlapping remote follow-up calls and reserves the next generation before sending", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-followup-race-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const remoteRunId = "00000000-0000-4000-8000-0000000000e3";
      const remoteThread = "00000000-0000-4000-8000-0000000000f3";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(remoteThread),
        action: "helper-state",
        outcome: "done",
        helper: {
          runId: remoteRunId,
          role: "implementation",
          state: "completed",
          generation: 1,
          completedTurnId: "10000000-0000-4000-8000-000000000997",
        },
      });
      const sentMessages: Array<string> = [];
      const journalVersionsAtSend: Array<number | undefined> = [];
      const journalGenerationsAtSend: Array<number | undefined> = [];
      const instance = tool({
        mode: "code",
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            capabilities: async () => ({ status: "refused", kind: "unavailable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () => {
              await new Promise((resolve) => setTimeout(resolve, 15));
              return {
                status: "state",
                response: {
                  state: "idle",
                  lastCompletedTurnId: "10000000-0000-4000-8000-000000000997",
                },
              } as never;
            },
            read: async () => ({ status: "refused", kind: "unavailable" }),
            act: async (_memberId, request) => {
              const latest = peerJournal
                .helpers(ids.thread)
                .find((row) => row.helper?.runId === remoteRunId);
              journalVersionsAtSend.push(latest?.version);
              journalGenerationsAtSend.push(latest?.helper?.generation);
              sentMessages.push(String((request.fields as { message?: string }).message ?? ""));
              return {
                status: "acted",
                response: { result: { status: "sent" }, isError: false },
              };
            },
          },
        }),
      });

      const initialVersion =
        peerJournal.helpers(ids.thread).find((row) => row.helper?.runId === remoteRunId)?.version ??
        1;
      const [first, second] = await Promise.all([
        call(instance.set, {
          operation: "follow-up",
          runId: remoteRunId,
          expectedVersion: initialVersion,
          message: "First follow-up",
        }),
        call(instance.set, {
          operation: "follow-up",
          runId: remoteRunId,
          expectedVersion: initialVersion,
          message: "Overlapping second follow-up",
        }),
      ]);

      expect(first.result).toMatchObject({
        status: "accepted",
        runId: remoteRunId,
        generation: 2,
      });
      expect(second.result).toMatchObject({
        status: "refused",
        reason: "version-conflict",
        runId: remoteRunId,
      });
      expect(sentMessages).toEqual(["First follow-up"]);
      expect(journalVersionsAtSend[0]).toBeGreaterThan(initialVersion);
      expect(journalGenerationsAtSend).toEqual([2]);
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refuses outputSchema and untilOutput on remote helpers, preserves questionnaire constraints, and serializes remote question answers with refresh and follow-up", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-constraints-and-answer-lock-"));
    try {
      const now = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => now,
      });
      const remoteRunId = "00000000-0000-4000-8000-0000000000e4";
      const remoteThread = "00000000-0000-4000-8000-0000000000f4";
      peerJournal.recordSent(ids.thread, {
        memberId: ids.member as never,
        projectId: decodeProjectId(ids.targetProject),
        targetThreadId: decodeSiblingThreadId(remoteThread),
        action: "launch",
        outcome: "done",
        helper: {
          runId: remoteRunId,
          role: "implementation",
          state: "waiting-for-person",
          generation: 1,
        },
      });
      let remoteState: "waiting" | "working" | "idle" = "waiting";
      let lastCompletedTurnId: string | undefined;
      let notifyRespondInFlight: (() => void) | undefined;
      const respondInFlight = new Promise<void>((resolve) => {
        notifyRespondInFlight = resolve;
      });
      let releaseRespond: (() => void) | undefined;
      const respondGate = new Promise<void>((resolve) => {
        releaseRespond = resolve;
      });
      const instance = tool({
        mode: "code",
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            capabilities: async () => ({ status: "refused", kind: "unavailable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async () =>
              ({
                status: "state",
                response: {
                  state: remoteState,
                  ...(lastCompletedTurnId === undefined ? {} : { lastCompletedTurnId }),
                },
              }) as never,
            read: async () => ({ status: "refused", kind: "unavailable" }),
            act: async (_memberId, action) => {
              if (action.operation === "pending-requests" && action.fields.action === "list") {
                return {
                  status: "acted",
                  response: {
                    isError: false,
                    result: { requests: [{ requestId: "q-multi", text: "Select targets" }] },
                  },
                };
              }
              if (action.operation === "pending-requests" && action.fields.action === "read") {
                return {
                  status: "acted",
                  response: {
                    isError: false,
                    result: {
                      request: {
                        requestId: "q-multi",
                        text: "Select targets",
                        questionnaire: {
                          allowComment: false,
                          questions: [
                            {
                              id: "targets",
                              header: "Targets",
                              prompt: "Pick at least two targets",
                              selection: "multiple",
                              minSelections: 2,
                              maxSelections: 3,
                              allowCustom: false,
                              options: [
                                { id: "linux", label: "Linux", recommended: true },
                                { id: "macos", label: "macOS" },
                                { id: "windows", label: "Windows" },
                              ],
                            },
                          ],
                        },
                      },
                    },
                  },
                };
              }
              if (action.operation === "pending-requests" && action.fields.action === "respond") {
                remoteState = "idle";
                lastCompletedTurnId = "10000000-0000-4000-8000-000000000996";
                notifyRespondInFlight?.();
                await respondGate;
                return {
                  status: "acted",
                  response: { isError: false, result: { status: "answered" } },
                };
              }
              return {
                status: "acted",
                response: { isError: false, result: { status: "sent" } },
              };
            },
          },
        }),
      });

      // 1. Remote delegate rejects outputSchema, and wait on a remote helper rejects untilOutput.
      const rejectedSchema = await call(instance.set, {
        operation: "delegate",
        member: ids.member,
        projectId: ids.targetProject,
        role: "implementation",
        task: "Run remote checks.",
        outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
      });
      expect(rejectedSchema.isError).toBe(true);
      expect(rejectedSchema.result).toMatchObject({ error: "invalid-agents-input" });

      const rejectedUntilOutput = await call(instance.set, {
        operation: "wait",
        runId: remoteRunId,
        untilOutput: true,
        timeoutMs: 0,
      });
      expect(rejectedUntilOutput.isError).toBe(true);
      expect(rejectedUntilOutput.result).toMatchObject({ error: "invalid-agents-input" });

      // 2. Questionnaire constraints (allowCustom, minSelections, maxSelections) are preserved in both prompt and metadata.
      const statusWaiting = await call(instance.set, { operation: "status", runId: remoteRunId });
      const waitingChild = (
        statusWaiting.result as {
          children: ReadonlyArray<{
            waitingOn?: { prompt?: string; questionnaire?: unknown };
          }>;
        }
      ).children[0];
      expect(waitingChild?.waitingOn?.prompt).toContain("minSelections=2");
      expect(waitingChild?.waitingOn?.prompt).toContain("maxSelections=3");
      expect(waitingChild?.waitingOn?.prompt).toContain("allowCustom=false");
      expect(waitingChild?.waitingOn?.questionnaire).toEqual({
        allowComment: false,
        questions: [
          {
            id: "targets",
            selection: "multiple",
            minSelections: 2,
            maxSelections: 3,
            allowCustom: false,
            optionIds: ["linux", "macos", "windows"],
          },
        ],
      });

      // 3. While answer respond is in flight, a concurrent status refresh waits on the per-helper lock
      // so completion is observed after answer finishes rather than answered state overwriting a later generation.
      const answerPromise = call(instance.set, {
        operation: "answer",
        runId: remoteRunId,
        requestId: "q-multi",
        answer: JSON.stringify({
          version: 1,
          answers: [{ questionId: "targets", selectedOptionIds: ["linux", "macos"] }],
        }),
      });
      await respondInFlight;
      const concurrentStatusPromise = call(instance.set, {
        operation: "status",
        runId: remoteRunId,
      });
      releaseRespond?.();
      const [answeredRes, statusAfter] = await Promise.all([
        answerPromise,
        concurrentStatusPromise,
      ]);
      expect(answeredRes.result).toMatchObject({ status: "answered" });
      const settledChild = (
        statusAfter.result as {
          children: ReadonlyArray<{ lifecycleStatus: string; version: number }>;
        }
      ).children[0];
      expect(settledChild?.lifecycleStatus).toBe("completed");
      const followedUp = await call(instance.set, {
        operation: "follow-up",
        runId: remoteRunId,
        expectedVersion: settledChild?.version ?? 1,
        message: "Start generation 2",
      });
      expect(followedUp.result).toMatchObject({ status: "accepted", generation: 2 });
      expect(
        peerJournal.helpers(ids.thread).find((row) => row.helper?.runId === remoteRunId)?.helper
          ?.generation,
      ).toBe(2);
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("paces multi-helper remote polling per linked computer within the rolling 60-second peer budget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-remote-poll-budget-"));
    try {
      const isoNow = "2026-10-18T12:00:00.000Z";
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => isoNow);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => isoNow,
      });
      const peerJournal = createPeerThreadActionsJournal({
        journal,
        connection,
        hostId: () => "00000000-0000-4000-8000-0000000000aa",
        localActorId: "00000000-0000-4000-8000-0000000000bb",
        uuid: randomUUID,
        clock: () => isoNow,
      });
      const remoteRunIds = [
        "00000000-0000-4000-8000-000000000501",
        "00000000-0000-4000-8000-000000000502",
        "00000000-0000-4000-8000-000000000503",
        "00000000-0000-4000-8000-000000000504",
      ];
      const remoteThreadIds = [
        "00000000-0000-4000-8000-000000000601",
        "00000000-0000-4000-8000-000000000602",
        "00000000-0000-4000-8000-000000000603",
        "00000000-0000-4000-8000-000000000604",
      ];
      for (const [idx, runId] of remoteRunIds.entries()) {
        peerJournal.recordSent(ids.thread, {
          memberId: ids.member as never,
          projectId: decodeProjectId(ids.targetProject),
          targetThreadId: decodeSiblingThreadId(remoteThreadIds[idx] ?? remoteThreadIds[0] ?? ""),
          action: "launch",
          outcome: "done",
          helper: {
            runId,
            role: "implementation",
            state: "working",
            generation: 1,
          },
        });
      }

      let virtualNowMs = 1_000_000;
      const polledThreads: string[] = [];
      const instance = tool({
        mode: "code",
        now: () => virtualNowMs,
        sleep: async (ms) => {
          virtualNowMs += ms;
        },
        parent: {
          parentMode: "code",
          parentAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          liveAuthority: { ...authority, executionPolicy: "auto-accept-edits" },
          workspaceParent: { threadId: ids.thread, mode: "code" },
        },
        remoteDelegation: () => ({
          mayReachMembers: () => true,
          journal: peerJournal,
          remote: {
            members: () => [{ memberId: ids.member as never, name: "macmini-devbox" }],
            captureLink: () => () => true,
            reachable: async () => true,
            grant: async () => ({ status: "refused", kind: "unreachable" }),
            capabilities: async () => ({ status: "refused", kind: "unavailable" }),
            list: async () => ({ status: "refused", kind: "unreachable" }),
            state: async (_memberId, _projectId, threadId) => {
              polledThreads.push(String(threadId));
              return { status: "state", response: { state: "working" } } as never;
            },
            read: async () => ({ status: "refused", kind: "unavailable" }),
            act: async () => ({ status: "refused", kind: "unreachable" }),
          },
        }),
      });

      const outcome = await call(instance.set, {
        operation: "wait",
        runIds: remoteRunIds,
        timeoutMs: 60_000,
      });
      expect(outcome.result).toMatchObject({
        status: "still-running",
        pending: remoteRunIds,
      });
      // Across 4 active helpers over a full 60-second window, total state polls to the same computer
      // stay capped at <= 24 requests/minute (leaving >= 36 of the 60/min peer budget for actions/reads),
      // while cycling fairly across every helper.
      expect(polledThreads.length).toBeLessThanOrEqual(24);
      for (const threadId of remoteThreadIds) {
        expect(polledThreads.filter((polled) => polled === threadId).length).toBeGreaterThanOrEqual(
          4,
        );
      }
      connection.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
