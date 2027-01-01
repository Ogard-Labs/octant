import { projectGithubLaunch } from "../github/projectGithubLaunch";
import { decodeConversationInputManifest } from "@octant/contracts/conversation-inputs";
import { describe, expect, it, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqlite } from "../persistence/sqlitePort";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import {
  purgeAgentRunSubjectContent,
  agentRunContentSubject,
} from "../persistence/agentRunContentStore";
import { AgentRunSessionStore } from "./agentRunSessionStore";
import { AgentRunLiveConversationStore } from "./agentRunLiveConversationStore";
import { Effect, Queue, Stream } from "effect";
import {
  AgentRunRequested,
  AgentRunResultAcknowledged,
  AgentRunResultDeliverySettled,
  AgentRunStatusChanged,
  EventActor,
  decodeContextSubjectRef,
  decodeProviderServiceLimits,
  decodeUtcTimestamp,
  decodeWindowId,
  type AgentRun,
  type AgentRunAuthority,
  type ProviderContextBlock,
  type ProviderExecutionPolicy,
  type ProviderTurnInput,
  type WindowId,
} from "@octant/contracts";
import { Schema } from "effect";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { ProjectionRegistry } from "../persistence/projection";
import {
  AGENT_RUN_REQUESTED,
  AGENT_RUN_RESULT_ACKNOWLEDGED,
  AGENT_RUN_RESULT_DELIVERY_SETTLED,
  AGENT_RUN_STATUS_CHANGED,
  AgentRunEventStore,
} from "./agentRunEventStore";
import {
  AgentRunOrchestrationService,
  createInMemoryCapacityPort,
} from "./agentRunOrchestrationService";
import { AgentRunPersistenceService } from "./agentRunPersistenceService";
import { AgentRunProjection } from "./agentRunProjection";
import { createPersonMemoryAccess } from "../personMemory/personMemoryAccess";
import { PersonMemoryStore, registerPersonMemoryEvents } from "../personMemory/personMemoryStore";
import type {
  ProviderAcquireInput,
  ProviderApprovalAnswer,
  ProviderDriver,
  ProviderSessionStart,
  ProviderSessionResume,
} from "@octant/provider-sdk/driver";
import {
  makeProviderCapacityScheduler,
  makeUnobservedProviderCapacityFacts,
} from "../context/contextRuntime";
import { AgentRunSessionError, type AgentRunSessionOutcome } from "./agentRunSessionPort";
import { AgentRunSessionSupervisor } from "./agentRunSessionSupervisor";
import {
  clampAgentRunSessionAuthority,
  createAgentRunSessionRuntime,
  createRecordedAgentRunContextSnapshotPort,
  MANAGED_AGENT_RUN_TURN_DEADLINE_MS,
  type AgentRunSessionRuntimeOptions,
} from "./agentRunSessionRuntime";
import { RuntimeOutsideContentMarks } from "../context/runtimeOutsideContentMark";
import { appToolHostLines } from "../providers/appToolHostLines";

const testDirectories: string[] = [];
afterEach(() => {
  for (const directory of testDirectories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
function databasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-child-session-"));
  testDirectories.push(directory);
  return join(directory, "child.sqlite");
}

const now = "2026-08-01T14:00:00.000Z";
const retryUntil = "2026-08-01T14:05:00.000Z";
const providerInstanceId = "55555555-5555-4555-8555-555555555555";
const reservationId = "44444444-4444-4444-8444-444444444444";
const sessionId = "99999999-9999-4999-8999-999999999999";
const runId = "11111111-1111-4111-8111-111111111111";
const snapshotId = "66666666-6666-4666-8666-666666666666";

const authority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: false,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};

function agentRun(overrides?: {
  readonly authority?: AgentRunAuthority;
  readonly workspaceReceipt?: AgentRun["workspaceReceipt"];
  readonly contextSnapshot?: ReadonlyArray<ProviderContextBlock>;
}): AgentRun {
  const effective = overrides?.authority ?? authority;
  return {
    id: runId as never,
    requestId: "22222222-2222-4222-8222-222222222222" as never,
    parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
    depth: 0,
    role: "research",
    task: "Summarise the incident report",
    creationPosture: "automatic",
    executionKind: "octant-managed",
    lifecycleStatus: "starting",
    authority: effective,
    routingReceipt: {
      executionResolution: {
        providerInstanceId: providerInstanceId as never,
        modelId: "gpt-4o" as never,
        hostId: "local" as never,
        // Deliberately wider than the run's clamped authority: execution must
        // narrow to the run, never re-widen to what was originally proposed.
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        effectivePermissions: {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: true,
          subagents: true,
        },
        source: "project-default",
        fallbackChain: ["project-default"],
        downgradeReasons: [],
      },
      selectedExecutionKind: "octant-managed",
      attemptedExecutionKind: "octant-managed",
      selectedProviderInstanceId: providerInstanceId as never,
      selectedModelId: "gpt-4o" as never,
      fallbackCandidates: [],
      capabilityDegradations: [],
      contextSnapshotId: snapshotId as never,
      ...(overrides?.contextSnapshot === undefined
        ? {}
        : { admittedContextBlocks: overrides.contextSnapshot.length }),
      effectiveAuthorityDigest: "digest",
      usageQuality: "unavailable",
      hostId: "local" as never,
      mode: overrides?.workspaceReceipt?.mode ?? "chat",
    },
    workspaceReceipt: overrides?.workspaceReceipt ?? {
      kind: "chat-virtual",
      mode: "chat",
    },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 2 as never,
    createdAt: now as never,
    updatedAt: now as never,
  } as AgentRun;
}

/**
 * The production port over a fake content store. The blocks a run was admitted
 * with are stored under its snapshot id, so `stored` standing in for that store
 * is what lets these tests exercise the real resolution and its failures.
 */
function recordedSnapshotPort(
  run: AgentRun,
  stored?: ReadonlyArray<ProviderContextBlock>,
): ReturnType<typeof createRecordedAgentRunContextSnapshotPort> {
  return createRecordedAgentRunContextSnapshotPort({
    getById: (id) => (String(id) === String(run.id) ? run : undefined),
    readAdmittedContext: ({ runId: readRunId, contextSnapshotId }) =>
      String(readRunId) === String(run.id) &&
      String(contextSnapshotId) === String(run.routingReceipt.contextSnapshotId)
        ? stored
        : undefined,
  });
}

function serviceLimits() {
  return decodeProviderServiceLimits({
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
  });
}

function retryingServiceLimits() {
  return decodeProviderServiceLimits({
    providerInstanceId,
    scope: "provider-instance",
    requests: { status: "available", limit: 100, remaining: 0 },
    tokens: { status: "unavailable" },
    concurrency: { status: "available", limit: 2, remaining: 2 },
    retry: { status: "active", until: retryUntil },
    quota: "exhausted",
    source: "runtime-reported",
    confidence: "high",
    updatedAt: now,
  });
}

/** Concurrency of exactly one, so a retained slot is observable as a wait. */
function soleSlotServiceLimits() {
  return decodeProviderServiceLimits({
    providerInstanceId,
    scope: "provider-instance",
    requests: { status: "unavailable" },
    tokens: { status: "unavailable" },
    concurrency: { status: "available", limit: 1, remaining: 1 },
    retry: { status: "inactive" },
    quota: "unknown",
    source: "runtime-reported",
    confidence: "medium",
    updatedAt: now,
  });
}

function scheduler(clock?: () => number) {
  return makeProviderCapacityScheduler({
    now: clock ?? (() => Date.parse(now)),
    random: () => 0.5,
    maxRetryJitterMs: 0,
    ambiguousReservationTtlMs: 60_000,
  });
}

/** Counts terminal capacity signals, so "released exactly once" is provable. */
function countingScheduler(clock?: () => number) {
  const counted = scheduler(clock);
  const recordTerminal = vi.spyOn(counted, "recordTerminal");
  return { capacityScheduler: counted, recordTerminal };
}

function otherTurnSubmission(capacityScheduler: ReturnType<typeof scheduler>) {
  return capacityScheduler.submit({
    reservationId: "77777777-7777-4777-8777-777777777777" as never,
    subject: decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: "88888888-8888-4888-8888-888888888888",
    }),
    providerInstanceId: providerInstanceId as never,
    modelId: "gpt-4o" as never,
    estimatedTokens: 1,
    requests: 1,
    origin: "thread",
  });
}

interface FakeProvider {
  readonly driver: ProviderDriver;
  readonly acquired: ProviderAcquireInput[];
  readonly executionPolicies: ProviderExecutionPolicy[];
  readonly starts: ProviderSessionStart[];
  readonly turns: ProviderTurnInput[];
  readonly answeredApprovals: ReadonlyArray<{ readonly approved: boolean }>;
  readonly answeredTools: ReadonlyArray<{ readonly isError?: boolean }>;
  readonly resumes: ProviderSessionResume[];
  readonly answeredQuestions: Array<{ readonly answer: string }>;
  readonly steered: string[];
  readonly interrupts: string[];
  readonly stops: string[];
  readonly emit: (event: unknown) => Promise<void>;
  /** Lets a provider that could not confirm a shutdown recover for a retry. */
  readonly confirmShutdown: () => void;
}

function fakeProvider(options?: {
  readonly onSend?: (emit: FakeProvider["emit"]) => void;
  /** Rejects both shutdown calls, as a provider whose channel is gone would. */
  readonly shutdownFails?: boolean;
  /** Never settles the named phase, as a wedged subprocess or channel would. */
  readonly wedge?: "start" | "send" | "stop";
  /** Makes teardown asynchronous, as a real control-channel round trip is. */
  readonly shutdownDelayMs?: number;
  readonly resumable?: boolean;
  /** The start's cursor records what the session was opened for, as first-class drivers do. */
  readonly boundCursor?: boolean;
  readonly steerable?: boolean;
  readonly completeOnSteer?: boolean;
  readonly changedResumeIdentity?: boolean;
  /** The runtime this stands in for (default Codex). */
  readonly driverKind?: "codex" | "openai-compatible";
}) {
  let shutdownFails = options?.shutdownFails ?? false;
  let wedge = options?.wedge;
  const queue = Effect.runSync(Queue.unbounded<never>());
  const acquired: ProviderAcquireInput[] = [];
  const executionPolicies: ProviderExecutionPolicy[] = [];
  const starts: ProviderSessionStart[] = [];
  const turns: ProviderTurnInput[] = [];
  const answeredApprovals: { readonly approved: boolean }[] = [];
  const answeredTools: { readonly isError?: boolean }[] = [];
  const resumes: FakeProvider["resumes"] = [];
  const answeredQuestions: FakeProvider["answeredQuestions"] = [];
  const steered: string[] = [];
  const cursor = {
    driverKind: options?.driverKind ?? "codex",
    value: "private-provider-session",
  };
  const interrupts: string[] = [];
  const stops: string[] = [];
  const emit = async (event: unknown): Promise<void> => {
    await Effect.runPromise(Queue.offer(queue, event as never));
  };
  const connection = {
    subscribe: Effect.succeed(Stream.fromQueue(queue)),
    start: (input: ProviderSessionStart) => {
      starts.push(input);
      executionPolicies.push(input.executionPolicy);
      const acquiredFor = acquired.at(-1);
      const started =
        options?.boundCursor && acquiredFor !== undefined
          ? {
              ...cursor,
              binding: {
                instanceId: acquiredFor.instanceId,
                sessionId: input.sessionId,
                projectRoot: acquiredFor.projectRoot,
                mode: acquiredFor.mode ?? ("code" as const),
                modelId: input.modelId,
              },
            }
          : cursor;
      return wedge === "start"
        ? Effect.never
        : Effect.succeed({
            sessionId,
            ...(options?.resumable ? { resumeCursor: started } : {}),
          });
    },
    resume: (input: ProviderSessionResume) => {
      resumes.push(input);
      return Effect.succeed({
        sessionId: options?.changedResumeIdentity ? providerInstanceId : input.sessionId,
      });
    },
    ...(options?.steerable
      ? {
          steer: (input: { readonly message: string }) =>
            Effect.sync(() => {
              steered.push(input.message);
              if (options.completeOnSteer) {
                Effect.runSync(Queue.offer(queue, { kind: "completed", sessionId } as never));
              }
              return "steered" as const;
            }),
        }
      : {}),
    send: (input: ProviderTurnInput) =>
      Effect.sync(() => {
        turns.push(input);
        options?.onSend?.(emit);
      }).pipe(wedge === "send" ? Effect.andThen(Effect.never) : (self) => self),
    interrupt: (session: string) =>
      Effect.suspend(() => {
        interrupts.push(session);
        return shutdownFails
          ? Effect.fail({ category: "provider-failed", message: "Interrupt was refused." })
          : Effect.void;
      }),
    stop: (session: string) =>
      Effect.suspend(() => {
        if (wedge === "stop") {
          stops.push(session);
          return Effect.never;
        }
        const settle = shutdownFails
          ? Effect.fail({ category: "provider-failed", message: "Stop was refused." })
          : Effect.void;
        return options?.shutdownDelayMs === undefined
          ? Effect.sync(() => void stops.push(session)).pipe(Effect.andThen(settle))
          : Effect.sleep(options.shutdownDelayMs).pipe(
              Effect.andThen(Effect.sync(() => void stops.push(session))),
              Effect.andThen(settle),
            );
      }),
    answerApproval: (input: { readonly approved: boolean }) =>
      Effect.sync(() => void answeredApprovals.push(input)),
    answerUserInput: (input: { readonly answer: string }) =>
      Effect.sync(() => void answeredQuestions.push(input)),
    answerTool: (input: { readonly isError?: boolean }) =>
      Effect.sync(() => void answeredTools.push(input)),
  };
  const provider: FakeProvider = {
    driver: {
      kind: options?.driverKind ?? "codex",
      conversationOwnership: "provider",
      acquire: (input: ProviderAcquireInput) => {
        acquired.push(input);
        return Effect.succeed(connection);
      },
    } as unknown as ProviderDriver,
    acquired,
    executionPolicies,
    starts,
    turns,
    answeredApprovals,
    answeredTools,
    resumes,
    answeredQuestions,
    steered,
    interrupts,
    stops,
    emit,
    confirmShutdown: () => {
      shutdownFails = false;
      wedge = undefined;
    },
  };
  return provider;
}

const context: ReadonlyArray<ProviderContextBlock> = [
  { kind: "instructions", text: "Only report what the snapshot contains." },
];

function runtimeOptions(
  provider: FakeProvider,
  overrides?: Partial<AgentRunSessionRuntimeOptions>,
): AgentRunSessionRuntimeOptions {
  const uuids = [reservationId, sessionId];
  let index = 0;
  return {
    resolveDriver: () => provider.driver,
    capacityScheduler: scheduler(),
    context: { resolve: () => context },
    uuid: () => uuids[index++] ?? `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
    scratchRoot: () => "/tmp/octant-agent-run-scratch/child",
    serviceLimits: () => serviceLimits(),
    timeoutMs: 2_000,
    ...overrides,
  };
}

function settled(handle: {
  readonly onSettled: (listener: (outcome: AgentRunSessionOutcome) => void) => void;
}): Promise<AgentRunSessionOutcome> {
  return new Promise((resolve) => handle.onSettled(resolve));
}

describe("clampAgentRunSessionAuthority", () => {
  it("re-derives authority from the run instead of re-widening to the receipt proposal", () => {
    // The routing receipt records the wider originally-proposed authority; the
    // run carries the clamped one. Execution must land on the run's.
    expect(clampAgentRunSessionAuthority(agentRun())).toEqual(authority);
  });

  it("fails closed when the stored authority is wider than its recorded ceilings", () => {
    const widened = agentRun({
      authority: { ...authority, shell: true, executionPolicy: "full-access" },
    });

    expect(() => clampAgentRunSessionAuthority(widened)).toThrowError(AgentRunSessionError);
    try {
      clampAgentRunSessionAuthority(widened);
    } catch (error) {
      expect((error as AgentRunSessionError).reason).toBe("authority-drift");
    }
  });
});

describe("createRecordedAgentRunContextSnapshotPort", () => {
  it("resolves the admitted selection recorded with the run's own snapshot id", () => {
    const run = agentRun();
    const port = recordedSnapshotPort(run);

    // A run whose admission recorded no parent context runs with none, and
    // never consults the store for blocks it was never admitted with.
    expect(
      port.resolve({
        runId: run.id,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }),
    ).toEqual([]);
  });

  it("resolves exactly the parent selection admitted with the run", () => {
    const admitted: ReadonlyArray<ProviderContextBlock> = [
      { kind: "user-message", text: "Which service paged first?" },
      { kind: "assistant-message", text: "The ingest worker paged at 02:14." },
    ];
    const run = agentRun({ contextSnapshot: admitted });
    const port = recordedSnapshotPort(run, admitted);

    expect(
      port.resolve({
        runId: run.id,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }),
    ).toEqual(admitted);
  });

  it("fails closed when the admitted selection was purged with its parent thread", () => {
    // The run still records that it was admitted with one block; the block
    // itself went with the deleted thread. Running the child on an empty
    // selection would give it less context than the user approved, so the
    // start fails closed instead.
    const run = agentRun({
      contextSnapshot: [{ kind: "user-message", text: "Which service paged first?" }],
    });
    const port = recordedSnapshotPort(run);

    expect(
      port.resolve({
        runId: run.id,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }),
    ).toBeUndefined();
  });

  it("hands a run started by its graph the replies of the runs it waited for", () => {
    const first = {
      ...agentRun(),
      id: "44444444-4444-4444-8444-444444444441" as never,
      task: "Map the ingest paths",
    } as AgentRun;
    const second = {
      ...agentRun(),
      id: "44444444-4444-4444-8444-444444444442" as never,
      role: "review",
    } as AgentRun;
    const joined = { ...agentRun(), dependsOn: [first.id, second.id] } as AgentRun;
    const runs = new Map([first, second, joined].map((entry) => [String(entry.id), entry]));
    const replies = new Map([
      [String(first.id), "Ingest has two paths."],
      [String(second.id), "Both paths look safe."],
    ]);
    const port = createRecordedAgentRunContextSnapshotPort({
      getById: (id) => runs.get(String(id)),
      readAdmittedContext: () => undefined,
      readResultText: (id) => replies.get(String(id)),
    });
    const resolve = () =>
      port.resolve({
        runId: joined.id,
        contextSnapshotId: joined.routingReceipt.contextSnapshotId,
      });

    const context = resolve();
    expect(context?.map((block) => block.kind)).toEqual(["work-item", "work-item"]);
    expect(context?.[0]?.text).toContain("Its task: Map the ingest paths");
    expect(context?.[0]?.text).toContain("Ingest has two paths.");
    expect(context?.[1]?.text).toContain("Result of review run");

    // A reply that is gone fails the start closed: the run would otherwise
    // begin without the input it was told to wait for.
    replies.delete(String(second.id));
    expect(resolve()).toBeUndefined();
  });

  it("fails closed for an unknown run or a snapshot id the run never recorded", () => {
    const admitted: ReadonlyArray<ProviderContextBlock> = [
      { kind: "user-message", text: "Which service paged first?" },
    ];
    const run = agentRun({ contextSnapshot: admitted });
    const port = recordedSnapshotPort(run, admitted);

    expect(
      port.resolve({
        runId: "22222222-2222-4222-8222-222222222222" as never,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }),
    ).toBeUndefined();
    expect(
      port.resolve({
        runId: run.id,
        contextSnapshotId: "77777777-7777-4777-8777-777777777777" as never,
      }),
    ).toBeUndefined();
  });
});

describe("createAgentRunSessionRuntime", () => {
  it("reports a child as running once its session starts, before the turn ends", async () => {
    const provider = fakeProvider();
    const running: string[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { onSessionRunning: ({ runId: id }) => running.push(String(id)) }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    expect(running).toEqual([runId]);
    await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("runs a helper agent in its parent thread's runtime scratch", async () => {
    const provider = fakeProvider();
    const scratch = { kind: "thread", folder: "/octant-data/runtime-scratch/parent" } as const;
    const runtimeScratch = vi.fn(async () => scratch);
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { runtimeScratch }));
    const run = agentRun();
    const outcome = settled(runtime.start(run));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    expect(runtimeScratch).toHaveBeenCalledWith(expect.objectContaining({ id: run.id }));
    expect(provider.acquired[0]?.runtimeScratch).toEqual(scratch);
    await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("starts a child of a Strict thread under Strict, with approvals that each hold for one call", async () => {
    for (const [strict, answer] of [
      [() => true, true],
      [undefined, true],
      [() => true, "for-session"],
    ] as const) {
      const provider = fakeProvider();
      const approve = vi.fn(async () => answer);
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          ...(strict === undefined ? {} : { strict }),
          interactions: { approve },
        }),
      );
      const outcome = settled(runtime.start(agentRun()));
      await vi.waitFor(() => expect(provider.turns.length).toBe(1));
      expect(provider.starts[0]).toMatchObject({ strict: true });
      await provider.emit({
        kind: "approval-request",
        sessionId,
        requestId: "permission-1",
        action: "shell",
        description: "Run tests",
      });
      await vi.waitFor(() => expect(provider.answeredApprovals).toHaveLength(1));
      expect(approve).toHaveBeenCalledWith(expect.objectContaining({ strict: true }));
      expect(provider.answeredApprovals).toMatchObject([
        answer === true ? { approved: true, scope: "once" } : { approved: false, scope: "once" },
      ]);
      expect(provider.answeredApprovals[0]).not.toHaveProperty("persistence");
      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await expect(outcome).resolves.toMatchObject({ kind: "completed" });
    }
  });

  it("sends Allow once as one action outside Strict, and keeps only what the person chose to keep for the agent's session", async () => {
    for (const answer of [true, "for-session"] as const) {
      const provider = fakeProvider();
      const strictFor = vi.fn(() => false);
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          strict: strictFor,
          interactions: { approve: async () => answer, keepsAnswers: () => true },
        }),
      );
      const run = agentRun();
      const outcome = settled(runtime.start(run));
      await vi.waitFor(() => expect(provider.turns.length).toBe(1));
      expect(strictFor).toHaveBeenCalledWith(expect.objectContaining({ id: run.id }));
      expect(provider.starts[0]).toMatchObject({ strict: false });
      expect(provider.acquired[0]?.permissionPersistence).toBe("current-session");
      await provider.emit({
        kind: "approval-request",
        sessionId,
        requestId: "permission-1",
        action: "shell",
        description: "Run tests",
      });
      await vi.waitFor(() => expect(provider.answeredApprovals).toHaveLength(1));
      expect(provider.answeredApprovals).toEqual([
        {
          sessionId,
          requestId: "permission-1",
          approved: true,
          ...(answer === true ? { scope: "once" } : { persistence: "current-session" }),
        },
      ]);
      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await expect(outcome).resolves.toMatchObject({ kind: "completed" });
    }
  });

  it("asks again for the same command after Allow once, and not after an answer kept for the session", async () => {
    // What a driver may do with an answer: keep it only when it names no
    // single call and the person's setting, or the answer itself, says so.
    const asksFor = async (answer: true | "for-session") => {
      const provider = fakeProvider();
      const approve = vi.fn(async () => answer);
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, { strict: () => false, interactions: { approve } }),
      );
      const outcome = settled(runtime.start(agentRun()));
      await vi.waitFor(() => expect(provider.turns.length).toBe(1));
      for (const requestId of ["permission-1", "permission-2"]) {
        const kept = provider.answeredApprovals.some((given) => {
          const { approved, scope, persistence } = given as ProviderApprovalAnswer;
          return (
            approved && scope !== "once" && (persistence ?? "current-session") === "current-session"
          );
        });
        if (kept) continue;
        const answered = provider.answeredApprovals.length;
        await provider.emit({
          kind: "approval-request",
          sessionId,
          requestId,
          action: "shell",
          description: "Run tests",
        });
        await vi.waitFor(() => expect(provider.answeredApprovals).toHaveLength(answered + 1));
      }
      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await expect(outcome).resolves.toMatchObject({ kind: "completed" });
      return approve.mock.calls.length;
    };
    expect(await asksFor(true)).toBe(2);
    expect(await asksFor("for-session")).toBe(1);
  });

  it("says on the call why a request was denied without asking, and carries on", async () => {
    const provider = fakeProvider();
    const steps: unknown[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        strict: () => false,
        interactions: { approve: async () => "only-for-session" },
        onToolActivity: ({ tool }) => steps.push(tool),
      }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await provider.emit({
      kind: "tool-start",
      sessionId,
      toolCallId: "call-1",
      toolName: "Edit file",
      argument: "src/app.ts",
    });
    await provider.emit({
      kind: "approval-request",
      sessionId,
      requestId: "permission-1",
      action: "edit",
      description: "Edit file",
      toolCallId: "call-1",
      sessionAnswer: "only",
    });
    await vi.waitFor(() => expect(provider.answeredApprovals).toHaveLength(1));
    expect(provider.answeredApprovals).toMatchObject([{ approved: false, scope: "once" }]);
    // The runtime ends the call it was refused in its own words: one end is enough.
    await provider.emit({
      kind: "tool-failure",
      sessionId,
      toolCallId: "call-1",
      message: "Rejected",
    });
    await provider.emit({ kind: "text-delta", sessionId, text: "I left the file as it was." });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
    expect(steps).toEqual([
      { toolCallId: "call-1", toolName: "Edit file", state: "started", summary: "src/app.ts" },
      {
        toolCallId: "call-1",
        toolName: "Edit file",
        state: "failed",
        summary:
          "Denied: this agent can only be allowed for its whole session. To be asked, have Strict off and How long approvals last at Up to the whole session.",
      },
    ]);
  });

  it("says why it denied a request for a call it never saw start, as a step of its own", async () => {
    for (const toolCallId of [undefined, "call-unseen"]) {
      const provider = fakeProvider();
      const steps: unknown[] = [];
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          interactions: { approve: async () => "only-for-session" },
          onToolActivity: ({ tool }) => steps.push(tool),
        }),
      );
      const outcome = settled(runtime.start(agentRun()));
      await vi.waitFor(() => expect(provider.turns.length).toBe(1));
      await provider.emit({
        kind: "approval-request",
        sessionId,
        requestId: "permission-1",
        action: "execute",
        description: "Run the database migration",
        ...(toolCallId === undefined ? {} : { toolCallId }),
        sessionAnswer: "only",
      });
      await vi.waitFor(() => expect(provider.answeredApprovals).toHaveLength(1));
      await provider.emit({ kind: "text-delta", sessionId, text: "I did not migrate." });
      await provider.emit({ kind: "completed", sessionId });
      await expect(outcome).resolves.toMatchObject({ kind: "completed" });
      expect(steps).toEqual([
        {
          toolCallId: "permission-1",
          toolName: "Run the database migration",
          state: "started",
        },
        {
          toolCallId: "permission-1",
          toolName: "Run the database migration",
          state: "failed",
          summary: expect.stringMatching(/^Denied: .* Up to the whole session\.$/),
        },
      ]);
    }
  });

  it("lets a child's turn run through more than 256 events to its end", async () => {
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
    const outcome = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    for (let index = 0; index < 300; index += 1) {
      await provider.emit({ kind: "text-delta", sessionId, text: "word " });
    }
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("preserves whitespace-only and newline-only text-delta chunks in streamed child output", async () => {
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
    const outcome = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await provider.emit({ kind: "text-delta", sessionId, text: "Hello" });
    await provider.emit({ kind: "text-delta", sessionId, text: " " });
    await provider.emit({ kind: "text-delta", sessionId, text: "world" });
    await provider.emit({ kind: "text-delta", sessionId, text: "\n" });
    await provider.emit({ kind: "text-delta", sessionId, text: "line 2" });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({
      kind: "completed",
      responseText: "Hello world\nline 2",
    });
  });

  it("scopes a Code helper to the selected login, releases it on stop, and refuses a signed-out launch before acquiring the driver", async () => {
    const run = agentRun({
      workspaceReceipt: {
        kind: "code-worktree",
        mode: "code",
        projectId: "88888888-8888-4888-8888-888888888888" as never,
        checkoutRoot: "/repo",
        worktreeRoot: "/child",
        verified: true,
      },
    });
    const profile = { host: "github.com", login: "work" };
    const github = { host: profile.host, configDirectory: "/private/selected" };
    const cleanup = vi.fn();
    const launch = vi.fn(async () => ({ github, cleanup }));
    const startChild = (strict: boolean) => {
      const provider = fakeProvider();
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          strict: () => strict,
          verifyCodeWorkspace: async () => ({ status: "verified", identity: "child" }),
          githubLaunch: () => projectGithubLaunch(() => profile, { launch }),
          githubProviderChannels: () => ({ telemetry: true, selfUpdate: false }),
        }),
      );
      return { provider, outcome: settled(runtime.start(run)) };
    };
    const first = startChild(false);
    await vi.waitFor(() => expect(first.provider.turns.length).toBe(1));
    expect(launch).toHaveBeenCalledWith(profile, expect.any(AbortSignal));
    expect(first.provider.starts[0]).toMatchObject({
      ownChannels: { github, telemetry: true, selfUpdate: false },
    });
    expect(cleanup).not.toHaveBeenCalled();
    await first.provider.emit({ kind: "text-delta", sessionId, text: "Done", occurredAt: now });
    await first.provider.emit({ kind: "completed", sessionId });
    await expect(first.outcome).resolves.toMatchObject({ kind: "completed" });
    expect(cleanup).toHaveBeenCalledOnce();
    launch.mockRejectedValueOnce(new Error("private diagnostic"));
    const signedOut = startChild(false);
    await expect(signedOut.outcome).resolves.toMatchObject({
      kind: "failed",
      failure: { category: "unavailable", message: expect.stringContaining("signed out") },
    });
    expect(signedOut.provider.acquired).toHaveLength(0);
    const strict = startChild(true);
    await vi.waitFor(() => expect(strict.provider.turns.length).toBe(1));
    expect(strict.provider.starts[0]).not.toHaveProperty("ownChannels.github");
    expect(launch).toHaveBeenCalledTimes(2);
    await strict.provider.emit({ kind: "text-delta", sessionId, text: "Done", occurredAt: now });
    await strict.provider.emit({ kind: "completed", sessionId });
    await expect(strict.outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("does not report running for a child whose workspace cannot be verified", async () => {
    const running: string[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        onSessionRunning: ({ runId: id }) => running.push(String(id)),
        verifyCodeWorkspace: async () => ({ status: "refused", reason: "Workspace changed." }),
      }),
    );
    const outcome = await settled(
      runtime.start(
        agentRun({
          workspaceReceipt: {
            kind: "code-worktree",
            mode: "code",
            projectId: "88888888-8888-4888-8888-888888888888" as never,
            checkoutRoot: "/repo",
            worktreeRoot: "/child",
            verified: true,
          },
        }),
      ),
    );
    expect(outcome.kind).toBe("interrupted");
    expect(running).toEqual([]);
  });

  it("lets a turn work past two minutes before the default runtime deadline ends it", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      const { timeoutMs: _bounded, ...withoutDeadline } = runtimeOptions(provider);
      const runtime = createAgentRunSessionRuntime(withoutDeadline);
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(provider.turns.length).toBe(1);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(outcome).toBeUndefined();

      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome?.kind).toBe("completed");
      expect(outcome?.evidence?.workingTime).toMatchObject({
        activeMs: 10 * 60_000,
        totalActiveMs: 10 * 60_000,
        attempts: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the person's selected bound for a fresh attempt without treating the default as a second cutoff", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, { workingTimeLimitMs: () => 90 * 60_000 }),
      );
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(31 * 60_000);
      expect(outcome).toBeUndefined();
      await provider.emit({ kind: "completed", sessionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome?.evidence?.workingTime).toMatchObject({
        activeMs: 31 * 60_000,
        limitMs: 90 * 60_000,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never cuts off a turn the person gave no working-time limit, and records no limit", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      const limits: Array<number | "none"> = [];
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          workingTimeLimitMs: () => "none",
          onSessionStarted: ({ workingTimeLimitMs }) => limits.push(workingTimeLimitMs),
        }),
      );
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(10 * 60 * 60_000);
      expect(outcome).toBeUndefined();
      expect(limits).toEqual(["none"]);
      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome).toMatchObject({ kind: "completed" });
      expect(outcome?.evidence?.workingTime).toMatchObject({ activeMs: 10 * 60 * 60_000 });
      expect(outcome?.evidence?.workingTime?.limitMs).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps provider startup bounded when the person allows a longer working window", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider({ wedge: "start" });
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, { workingTimeLimitMs: () => 90 * 60_000 }),
      );
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 1);
      expect(outcome).toMatchObject({
        kind: "failed",
        failure: { message: expect.stringContaining("did not start within 2 minutes") },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("still ends a turn that never finishes once the default deadline passes", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      const { timeoutMs: _bounded, ...withoutDeadline } = runtimeOptions(provider);
      const runtime = createAgentRunSessionRuntime(withoutDeadline);
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(MANAGED_AGENT_RUN_TURN_DEADLINE_MS - 1_000);
      expect(outcome).toBeUndefined();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(outcome).toMatchObject({
        kind: "interrupted",
        reason: expect.stringContaining("Working-time limit reached"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cut off a child run while it waits for a person's approval", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      let answer: (approved: boolean) => void = () => undefined;
      const { timeoutMs: _bounded, ...withoutDeadline } = runtimeOptions(provider, {
        interactions: {
          approve: () =>
            new Promise<boolean>((resolve) => {
              answer = resolve;
            }),
        },
      });
      const runtime = createAgentRunSessionRuntime(withoutDeadline);
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(provider.turns.length).toBe(1);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await provider.emit({
        kind: "approval-request",
        sessionId,
        requestId: "permission-1",
        action: "shell",
        description: "Run tests",
      });
      await vi.advanceTimersByTimeAsync(2 * MANAGED_AGENT_RUN_TURN_DEADLINE_MS);
      expect(outcome).toBeUndefined();

      answer(true);
      await vi.advanceTimersByTimeAsync(0);
      // A child's request is answered for that one call, never remembered.
      expect(provider.answeredApprovals).toMatchObject([{ approved: true, scope: "once" }]);
      await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
      await provider.emit({ kind: "completed", sessionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome?.kind).toBe("completed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not charge a Browser sign-in wait to the child's working time", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      let resume = () => {};
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          timeoutMs: 1000,
          appManagedTools: () => ({
            definitions: [{ name: "octant_browser", description: "Browser", inputSchema: {} }],
            execute: async (call) => {
              call.onApprovalWaitStarted?.();
              await new Promise<void>((resolve) => {
                resume = resolve;
              });
              call.onApprovalWait?.(2000);
              return { result: { status: "continued" } };
            },
          }),
        }),
      );
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(0);
      await provider.emit({
        kind: "tool-request",
        sessionId,
        instanceId: providerInstanceId,
        sequence: 1,
        requestId: "sign-in",
        toolName: "octant_browser",
        inputJson: "{}",
        occurredAt: now,
      });
      await vi.advanceTimersByTimeAsync(2000);
      expect(outcome).toBeUndefined();
      resume();
      await vi.advanceTimersByTimeAsync(0);
      await provider.emit({ kind: "text-delta", sessionId, text: "Verified." });
      await provider.emit({ kind: "completed", sessionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome?.kind).toBe("completed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("still cuts off a child that works past the deadline", async () => {
    vi.useFakeTimers();
    try {
      const provider = fakeProvider();
      let answer: (approved: boolean) => void = () => undefined;
      const { timeoutMs: _bounded, ...withoutDeadline } = runtimeOptions(provider, {
        interactions: {
          approve: () =>
            new Promise<boolean>((resolve) => {
              answer = resolve;
            }),
        },
      });
      const runtime = createAgentRunSessionRuntime(withoutDeadline);
      let outcome: AgentRunSessionOutcome | undefined;
      runtime.start(agentRun()).onSettled((value) => {
        outcome = value;
      });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await provider.emit({
        kind: "approval-request",
        sessionId,
        requestId: "permission-1",
        action: "shell",
        description: "Run tests",
      });
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      answer(true);
      await vi.advanceTimersByTimeAsync(0);

      // Ten working minutes before the wait count toward the bound; the hour
      // spent waiting for the person does not.
      await vi.advanceTimersByTimeAsync(MANAGED_AGENT_RUN_TURN_DEADLINE_MS - 10 * 60_000 - 1_000);
      expect(outcome).toBeUndefined();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(outcome).toMatchObject({
        kind: "interrupted",
        reason: expect.stringContaining("Working-time limit reached"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishes managed response deltas without changing the terminal outcome", async () => {
    const provider = fakeProvider();
    const started: string[] = [];
    const deltas: Array<{ readonly text: string; readonly occurredAt: string }> = [];
    const settledOutcomes: AgentRunSessionOutcome[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        onSessionStarted: ({ runId: startedRunId }) => started.push(String(startedRunId)),
        onTextDelta: ({ text, occurredAt }) => deltas.push({ text, occurredAt }),
        onSessionSettled: ({ outcome }) => settledOutcomes.push(outcome),
      }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await provider.emit({ kind: "text-delta", sessionId, text: "partial" });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
    expect(started).toHaveLength(1);
    expect(deltas).toEqual([
      {
        text: "partial",
        occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      },
    ]);
    expect(settledOutcomes).toHaveLength(1);
  });

  it("reports each tool step a managed child takes, its finish named by its start", async () => {
    const provider = fakeProvider();
    const steps: unknown[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { onToolActivity: ({ tool }) => steps.push(tool) }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await provider.emit({
      kind: "tool-start",
      sessionId,
      toolCallId: "call-1",
      toolName: "Bash",
      argument: "bun run test\nsecond line",
    });
    await provider.emit({
      kind: "tool-failure",
      sessionId,
      toolCallId: "call-1",
      message: "2 failed",
    });
    // A finish whose start was never seen has no name to show.
    await provider.emit({ kind: "tool-success", sessionId, toolCallId: "call-9", summary: "done" });
    await provider.emit({ kind: "text-delta", sessionId, text: "Two tests fail." });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
    expect(steps).toEqual([
      { toolCallId: "call-1", toolName: "Bash", state: "started", summary: "bun run test" },
      { toolCallId: "call-1", toolName: "Bash", state: "failed", summary: "2 failed" },
    ]);
  });

  it("ignores malformed provider events and keeps a throwing observer from failing the run", async () => {
    const provider = fakeProvider();
    const deltas: string[] = [];
    const observations: unknown[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        onChildActivity: (input) => observations.push(input),
        onTextDelta: ({ text }) => {
          deltas.push(text);
          throw new Error("observer failed");
        },
      }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await provider.emit({ kind: "text-delta", sessionId });
    await provider.emit({
      kind: "child-agent-activity",
      sessionId,
      instanceId: providerInstanceId,
      sequence: 1,
      correlationId: "82000000-0000-4000-8000-000000000071",
      occurredAt: now,
      childAgentId: "child-1",
      status: "running",
      summary: "secret native transcript",
    });
    await provider.emit({ kind: "text-delta", sessionId, text: "visible", occurredAt: now });
    await provider.emit({ kind: "completed", sessionId });
    await expect(outcome).resolves.toMatchObject({ kind: "completed", responseText: "visible" });
    expect(deltas).toEqual(["visible"]);
    expect(observations).toMatchObject([
      { run: { id: runId }, event: { childAgentId: "child-1", kind: "child-agent-activity" } },
    ]);
  });

  it.each(["completed", "failed"] as const)(
    "records bounded reports and host tool returns on %s without inferring checks",
    async (terminal) => {
      const provider = fakeProvider();
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          appManagedTools: () => ({
            definitions: [{ name: "read_notes", description: "Read notes", inputSchema: {} }],
            execute: async () => ({ result: { text: "All tests pass", exitCode: 0 } }),
          }),
        }),
      );
      const outcome = settled(runtime.start(agentRun()));
      await provider.emit({
        kind: "file-change",
        sessionId,
        instanceId: providerInstanceId,
        sequence: 1,
        path: "src/notes.ts",
        change: "modified",
        occurredAt: now,
      });
      await provider.emit({
        kind: "file-change",
        sessionId,
        instanceId: providerInstanceId,
        sequence: 2,
        path: "/another/workspace/secret.ts",
        change: "modified",
        occurredAt: now,
      });
      await provider.emit({
        kind: "tool-request",
        sessionId,
        instanceId: providerInstanceId,
        sequence: 3,
        requestId: "tool-1",
        toolName: "read_notes",
        inputJson: "{}",
        occurredAt: now,
      });
      await provider.emit({ kind: "text-delta", sessionId, text: "All tests pass. Deployed." });
      await provider.emit(
        terminal === "completed"
          ? { kind: "completed", sessionId }
          : {
              kind: "failed",
              sessionId,
              failure: { category: "provider-failed", message: "Stopped" },
            },
      );
      const result = await outcome;
      expect(result).toMatchObject({
        kind: terminal,
        evidence: {
          files: {
            status: "truncated",
            items: [{ path: "src/notes.ts", source: "provider-reported", verified: false }],
          },
          checks: {
            status: "recorded",
            items: [
              {
                label: "Tool execution: read_notes",
                outcome: "unknown",
                source: "host-recorded",
                toolExecution: { toolName: "read_notes", isError: false },
              },
            ],
          },
        },
      });
      expect(JSON.stringify(result)).not.toContain("another/workspace");
    },
  );

  it("records a child's tool calls on the run's own record before they take effect", async () => {
    const provider = fakeProvider();
    const recorded: string[] = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({
          definitions: [{ name: "octant_browser", description: "Browser", inputSchema: {} }],
          execute: async () => {
            recorded.push("ran");
            return { result: { ok: true } };
          },
        }),
        toolEffects: (run) => {
          recorded.push(`record:${String(run.id)}`);
          return {
            tools: (set) => ({
              ...set,
              execute: async (input) => {
                recorded.push(`intended:${input.name}:${String(input.toolCallId)}`);
                const result = await set.execute(input);
                recorded.push("settled");
                return result;
              },
            }),
            observe: (event, hostTools) => {
              if (event.kind === "tool-start")
                recorded.push(
                  `observed:${event.toolName}:${String(hostTools?.definitions[0]?.name)}`,
                );
            },
          };
        },
      }),
    );
    const outcome = settled(runtime.start(agentRun()));
    await provider.emit({
      kind: "tool-start",
      sessionId,
      instanceId: providerInstanceId,
      sequence: 1,
      toolCallId: "rt-1",
      toolName: "Bash",
      occurredAt: now,
    });
    await provider.emit({
      kind: "tool-request",
      sessionId,
      instanceId: providerInstanceId,
      sequence: 2,
      requestId: "tool-1",
      toolName: "octant_browser",
      inputJson: "{}",
      occurredAt: now,
    });
    await provider.emit({ kind: "text-delta", sessionId, text: "Done." });
    await provider.emit({ kind: "completed", sessionId });
    await outcome;

    expect(recorded).toEqual([
      `record:${String(runId)}`,
      "observed:Bash:octant_browser",
      "intended:octant_browser:tool-1",
      "ran",
      "settled",
    ]);
  });

  it("runs the child as an in-process provider session under the clamped authority", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({
          kind: "text-delta",
          sessionId,
          text: "Report ready.",
        }).then(() =>
          emit({
            kind: "usage",
            sessionId,
            inputTokens: 20,
            outputTokens: 5,
          }).then(() => emit({ kind: "completed", sessionId })),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const handle = runtime.start(agentRun());
    const outcome = await settled(handle);

    expect(outcome).toMatchObject({
      kind: "completed",
      responseText: "Report ready.",
      usage: { inputTokens: 20, outputTokens: 5 },
    });
    expect(provider.acquired[0]).toMatchObject({
      mode: "chat",
      projectRoot: "/tmp/octant-agent-run-scratch/child",
    });
    expect(provider.executionPolicies).toEqual(["plan"]);
    expect(provider.turns[0]).toMatchObject({
      prompt: "Summarise the incident report",
      context: [
        {
          kind: "instructions",
          text: "Only report what the snapshot contains.",
        },
      ],
      attachments: [],
      tools: [],
    });
    expect(provider.stops).toEqual([sessionId]);
  });

  it("sends the child exactly the parent context its admission recorded", async () => {
    const admitted: ReadonlyArray<ProviderContextBlock> = [
      { kind: "user-message", text: "Which service paged first?" },
      { kind: "assistant-message", text: "The ingest worker paged at 02:14." },
    ];
    const run = agentRun({ contextSnapshot: admitted });
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Read." }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        // The production port, not the fixture: a child must run under the
        // selection its own journaled admission recorded.
        context: recordedSnapshotPort(run, admitted),
      }),
    );

    const handle = runtime.start(run);
    await settled(handle);

    expect(provider.turns[0]?.context).toEqual(admitted);
  });

  it("tells a child when to use each Octant tool it is offered, once, after its admitted context", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Done." }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const definitions = [
      { name: "octant_canvas", description: "Artifact", inputSchema: {} },
      { name: "read_notes", description: "Read notes", inputSchema: {} },
    ];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({ definitions, execute: async () => ({ result: {} }) }),
      }),
    );

    await settled(runtime.start(agentRun()));

    const [line] = appToolHostLines(definitions);
    expect(line?.tool).toBe("octant_canvas");
    expect(provider.turns[0]?.context).toEqual([
      ...context,
      { kind: "instructions", text: line?.text, tool: "octant_canvas" },
    ]);
  });

  it("delivers admitted original inputs and refuses provider startup after their source is revoked", async () => {
    const original = agentRun();
    const run = {
      ...original,
      routingReceipt: {
        ...original.routingReceipt,
        admittedInputCount: 1,
        contextInputPolicy: "preserve" as const,
      },
    };
    const manifest = decodeConversationInputManifest({
      version: 1,
      purpose: "child-delegation",
      items: [
        {
          status: "included",
          input: {
            source: {
              mode: "chat",
              threadId: "33333333-3333-4333-8333-333333333333",
              attachmentId: "77777777-7777-4777-8777-777777777777",
            },
            displayName: "Original report.pdf",
            mediaType: "application/pdf",
            byteLength: 4,
            digest: "a".repeat(64),
          },
        },
      ],
    });
    const attachments = [
      {
        attachmentId: "source-report",
        displayName: "Original report.pdf",
        mediaType: "application/pdf",
        bytes: new Uint8Array([1, 2, 3, 4]),
      },
    ];
    let available = true;
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Read the original report." }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        context: { resolve: () => context, inputs: () => (available ? manifest : undefined) },
        inputsCurrent: () => available,
        prepareInputs: async () => attachments,
      }),
    );
    const firstOutcome = await settled(runtime.start(run));
    expect(firstOutcome).toMatchObject({ kind: "completed" });
    expect(provider.turns[0]?.attachments).toEqual(attachments);
    available = false;
    const refused = await settled(runtime.start(run));
    expect(refused.kind).toBe("failed");
    expect(provider.starts).toHaveLength(1);
    expect(provider.turns).toHaveLength(1);
  });

  it("declines provider approvals instead of consenting on the user's behalf", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({
          kind: "approval-request",
          sessionId,
          requestId: "req-1",
          action: "write-file",
          description: "Write a report",
        }).then(() =>
          emit({ kind: "text-delta", sessionId, text: "Done." }).then(() =>
            emit({ kind: "completed", sessionId }),
          ),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome.kind).toBe("completed");
    expect(provider.answeredApprovals).toMatchObject([{ approved: false }]);
  });

  it("reports a completion without a visible reply as failed rather than completed", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "   " }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({
      kind: "failed",
      failure: { category: "provider-failed" },
    });
  });

  it("marks a child under its run id when its runtime searches the web, and stops it when it cannot", async () => {
    const childTurn = (emit: FakeProvider["emit"]) => {
      void (async () => {
        await emit({ kind: "tool-start", sessionId, toolCallId: "call-1", toolName: "Read" });
        await emit({
          kind: "outside-content-read",
          sessionId,
          correlationId: "77777777-7777-4777-8777-777777777777",
          toolCallId: "call-2",
          toolName: "webSearch",
          source: "web-search",
        });
        await emit({ kind: "text-delta", sessionId, text: "Found it." });
        await emit({ kind: "completed", sessionId });
      })();
    };
    const marks: unknown[] = [];
    const provider = fakeProvider({ onSend: childTurn });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        outsideContentMarks: new RuntimeOutsideContentMarks((mark) => {
          marks.push(mark);
          return {
            kind: "recorded",
            taint: { externalContentIngested: true, ingestedSources: ["runtime-web-search"] },
          };
        }),
      }),
    );

    expect(await settled(runtime.start(agentRun()))).toMatchObject({ kind: "completed" });
    expect(marks).toEqual([
      expect.objectContaining({
        threadId: runId,
        provenance: { origin: "tool-result", sourceLabel: "runtime-web-search" },
      }),
    ]);

    const unmarked = fakeProvider({ onSend: childTurn });
    const refusing = createAgentRunSessionRuntime(
      runtimeOptions(unmarked, {
        outsideContentMarks: new RuntimeOutsideContentMarks(() => ({
          kind: "refused",
          reason: "contended",
        })),
      }),
    );
    expect(await settled(refusing.start(agentRun()))).toMatchObject({
      kind: "failed",
      failure: {
        category: "provider-failed",
        message:
          "The model read outside content and this thread could not be marked with it, so the turn was stopped. Try again.",
      },
    });
    expect(unmarked.interrupts).toEqual([sessionId]);
  });

  it("cancels the session and resolves stop only after the provider is stopped", async () => {
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const handle = runtime.start(agentRun());
    const outcome = settled(handle);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await runtime.stop(agentRun().id);

    expect(await outcome).toMatchObject({ kind: "cancelled" });
    expect(provider.interrupts).toEqual([sessionId]);
    expect(provider.stops).toEqual([sessionId]);
  });

  it("shuts down and releases a confirmed cancellation exactly once", async () => {
    const capacityScheduler = scheduler();
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { capacityScheduler }));

    const handle = runtime.start(agentRun());
    const outcome = settled(handle);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await runtime.stop(agentRun().id);
    // The session is gone once its stop is confirmed, so a repeated stop must
    // not shut the provider down or end the reservation a second time.
    await runtime.stop(agentRun().id);

    expect(await outcome).toMatchObject({ kind: "cancelled" });
    expect(provider.interrupts).toEqual([sessionId]);
    expect(provider.stops).toEqual([sessionId]);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("rejects the stop when the provider shutdown was never confirmed", async () => {
    const provider = fakeProvider({ shutdownFails: true });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const handle = runtime.start(agentRun());
    const outcomes: AgentRunSessionOutcome[] = [];
    handle.onSettled((observed) => void outcomes.push(observed));
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));

    await expect(runtime.stop(agentRun().id)).rejects.toThrowError(/shutdown was not confirmed/i);

    // The provider execution may still be live, so no terminal outcome may be
    // published: a cancellation nobody observed must stay pending.
    expect(outcomes).toEqual([]);
    expect(provider.stops).toEqual([sessionId]);
  });

  it("reports a turn the provider already ended even when its shutdown fails", async () => {
    const provider = fakeProvider({
      shutdownFails: true,
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Report ready." }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const outcome = await settled(runtime.start(agentRun()));

    // The provider reported this turn's end itself, so the result is delivered.
    // Withholding it would strand a finished child on a teardown detail.
    expect(outcome).toMatchObject({ kind: "completed", responseText: "Report ready." });
  });

  it("keeps a session whose shutdown failed supervised and stops it on a retry", async () => {
    const provider = fakeProvider({ shutdownFails: true });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
    const observed: AgentRunSessionOutcome[] = [];
    const supervisor = new AgentRunSessionSupervisor({
      port: runtime,
      onSessionSettled: (input) => void observed.push(input.outcome),
    });
    const run = agentRun();

    supervisor.start(run);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await expect(supervisor.stop(run.id)).rejects.toThrowError(/shutdown was not confirmed/i);

    // The runtime's rejection is what lets the supervisor keep the session, so
    // nothing terminal is journaled and the cancellation stays retryable.
    expect(supervisor.activeRunIds()).toEqual([run.id]);
    expect(observed).toEqual([]);

    provider.confirmShutdown();
    await supervisor.stop(run.id);

    expect(provider.stops).toEqual([sessionId, sessionId]);
    expect(observed).toMatchObject([{ kind: "cancelled" }]);
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it("completes a teardown the provider answers asynchronously after cancelling", async () => {
    // The bound reopens interruptibility inside a finalizer that cancellation
    // itself triggered, so a teardown with a real round trip is the case that
    // proves the escape abandons only a wedged call — never the shutdown.
    const provider = fakeProvider({ shutdownDelayMs: 20 });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));

    const handle = runtime.start(agentRun());
    const outcome = settled(handle);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await runtime.stop(agentRun().id);

    expect(await outcome).toMatchObject({ kind: "cancelled" });
    expect(provider.stops).toEqual([sessionId]);
  });

  it("bounds a teardown the provider never settles instead of hanging the stop", async () => {
    const capacityScheduler = scheduler();
    const provider = fakeProvider({ wedge: "stop" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { capacityScheduler, shutdownTimeoutMs: 50 }),
    );
    const observed: AgentRunSessionOutcome[] = [];
    const supervisor = new AgentRunSessionSupervisor({
      port: runtime,
      onSessionSettled: (input) => void observed.push(input.outcome),
    });
    const run = agentRun();

    supervisor.start(run);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));

    // A stop that never settles must reject on the teardown bound rather than
    // wait forever: a hang would publish no outcome and free nothing at all.
    await expect(supervisor.stop(run.id)).rejects.toThrowError(/shutdown was not confirmed/i);

    // Unconfirmed is the same state a rejected stop produces, so the session
    // stays owned and its cancellation stays pending and retryable.
    expect(supervisor.activeRunIds()).toEqual([run.id]);
    expect(observed).toEqual([]);
    // The bound lets the release path finish without ending the reservation:
    // the connection behind it could not be stopped, so its slot stays claimed.
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("running");

    provider.confirmShutdown();
    await supervisor.stop(run.id);

    expect(observed).toMatchObject([{ kind: "cancelled" }]);
    expect(supervisor.activeRunIds()).toEqual([]);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("keeps the provider's slot claimed while a shutdown stays unconfirmed", async () => {
    let clockMs = Date.parse(now);
    const capacityScheduler = scheduler(() => clockMs);
    const provider = fakeProvider({ wedge: "stop" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        capacityScheduler,
        shutdownTimeoutMs: 50,
        serviceLimits: () => soleSlotServiceLimits(),
        capacityEnforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
      }),
    );
    const supervisor = new AgentRunSessionSupervisor({ port: runtime, onSessionSettled: () => {} });
    const run = agentRun();

    supervisor.start(run);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await expect(supervisor.stop(run.id)).rejects.toThrowError(/shutdown was not confirmed/i);

    // The provider never confirmed it ended the session, so the request behind
    // this reservation may still be executing. Reporting it terminal would let
    // the scheduler age it out and dispatch work past the provider's boundary.
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("running");

    clockMs += 120_000;
    expect(capacityScheduler.expireAmbiguous().released).toEqual([]);
    expect(otherTurnSubmission(capacityScheduler).status).toBe("queued");
  });

  it("releases the retained slot once a retried shutdown is finally confirmed", async () => {
    let clockMs = Date.parse(now);
    const { capacityScheduler, recordTerminal } = countingScheduler(() => clockMs);
    const provider = fakeProvider({ wedge: "stop" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        capacityScheduler,
        shutdownTimeoutMs: 50,
        serviceLimits: () => soleSlotServiceLimits(),
        capacityEnforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
      }),
    );
    const observed: AgentRunSessionOutcome[] = [];
    const supervisor = new AgentRunSessionSupervisor({
      port: runtime,
      onSessionSettled: (input) => void observed.push(input.outcome),
    });
    const run = agentRun();

    supervisor.start(run);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await expect(supervisor.stop(run.id)).rejects.toThrowError(/shutdown was not confirmed/i);
    expect(recordTerminal).not.toHaveBeenCalled();

    provider.confirmShutdown();
    await supervisor.stop(run.id);

    // A confirmed shutdown is the fact that ends the reservation, and it ends it
    // exactly once even though the deferred release ran on the retry path.
    expect(observed).toMatchObject([{ kind: "cancelled" }]);
    expect(recordTerminal).toHaveBeenCalledTimes(1);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
    clockMs += 120_000;
    expect(capacityScheduler.expireAmbiguous().released).toHaveLength(1);
    expect(otherTurnSubmission(capacityScheduler).status).toBe("dispatched");
  });

  it("releases a confirmed cancellation exactly once", async () => {
    const { capacityScheduler, recordTerminal } = countingScheduler();
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { capacityScheduler }));

    const handle = runtime.start(agentRun());
    const outcome = settled(handle);
    await vi.waitFor(() => expect(provider.turns.length).toBe(1));
    await runtime.stop(agentRun().id);
    await runtime.stop(agentRun().id);

    expect(await outcome).toMatchObject({ kind: "cancelled" });
    expect(recordTerminal).toHaveBeenCalledTimes(1);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("releases a confirmed deadline shutdown exactly once", async () => {
    const { capacityScheduler, recordTerminal } = countingScheduler();
    const provider = fakeProvider({ wedge: "send" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { capacityScheduler, timeoutMs: 50 }),
    );

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome.kind).toBe("interrupted");
    expect(provider.stops).toEqual([sessionId]);
    expect(recordTerminal).toHaveBeenCalledTimes(1);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("ends a session wedged in provider acquisition at the runtime deadline", async () => {
    const capacityScheduler = scheduler();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        capacityScheduler,
        timeoutMs: 50,
        resolveDriver: () => ({ acquire: () => Effect.never }) as unknown as ProviderDriver,
      }),
    );

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({
      kind: "interrupted",
      reason: expect.stringContaining("Working-time limit reached"),
    });
    // A provider that never came up must not hold its reservation until the
    // host restarts.
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("ends a session wedged in provider startup at the runtime deadline", async () => {
    const capacityScheduler = scheduler();
    const provider = fakeProvider({ wedge: "start" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { capacityScheduler, timeoutMs: 50 }),
    );

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({
      kind: "interrupted",
      reason: expect.stringContaining("Working-time limit reached"),
    });
    // The connection was acquired before the deadline fired, so it is stopped
    // rather than leaked.
    expect(provider.stops).toEqual([sessionId]);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("ends a session wedged in its first send at the runtime deadline", async () => {
    const capacityScheduler = scheduler();
    const provider = fakeProvider({ wedge: "send" });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { capacityScheduler, timeoutMs: 50 }),
    );

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({
      kind: "interrupted",
      reason: expect.stringContaining("Working-time limit reached"),
    });
    expect(provider.stops).toEqual([sessionId]);
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("fails closed when the provider instance is not configured on this host", () => {
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), { resolveDriver: () => undefined }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "provider-unavailable" }),
    );
  });

  it("refuses to start a Work child run on a provider the Project policy excludes", () => {
    const provider = fakeProvider();
    const asked: Array<{ project: unknown; provider: string; model: string }> = [];
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        isTargetAllowedByProjectPolicy: ({ run, providerInstanceId: id, modelId }) => {
          asked.push({
            project:
              "projectId" in run.workspaceReceipt ? run.workspaceReceipt.projectId : undefined,
            provider: String(id),
            model: String(modelId),
          });
          return false;
        },
      }),
    );

    expect(() =>
      runtime.start(
        agentRun({
          workspaceReceipt: {
            kind: "work-root",
            mode: "work",
            projectId: "88888888-8888-4888-8888-888888888888" as never,
            bindingRevisionId: "77777777-7777-4777-8777-777777777777" as never,
            canonicalRoot: "/work",
          },
        }),
      ),
    ).toThrowError(expect.objectContaining({ reason: "provider-unavailable" }));
    expect(asked).toEqual([
      {
        project: "88888888-8888-4888-8888-888888888888",
        provider: providerInstanceId,
        model: "gpt-4o",
      },
    ]);
    expect(provider.acquired).toHaveLength(0);
  });

  it("refuses a queued child whose provider the Project policy dropped after admission", () => {
    let policyAllows = true;
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { isTargetAllowedByProjectPolicy: () => policyAllows }),
    );
    const queued = agentRun({
      workspaceReceipt: {
        kind: "code-worktree",
        mode: "code",
        projectId: "88888888-8888-4888-8888-888888888888" as never,
        checkoutRoot: "/repo",
        worktreeRoot: "/repo/.worktrees/child",
        verified: true,
      },
    });
    policyAllows = false;

    expect(() => runtime.start(queued)).toThrowError(
      expect.objectContaining({ reason: "provider-unavailable" }),
    );
    expect(provider.acquired).toHaveLength(0);
  });

  it("starts no child on a provider that refuses helper runs, even one admitted before it did", () => {
    const provider = fakeProvider();
    const refusal = "Google doesn't support Google Antigravity as a helper agent.";
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        helperRunRefusal: (id) => (String(id) === providerInstanceId ? refusal : undefined),
      }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "provider-unavailable", message: refusal }),
    );
    expect(provider.acquired).toHaveLength(0);
  });

  it("refuses to resume a saved child whose provider the Project policy no longer allows", async () => {
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider({ resumable: true }), {
        supportsResume: () => true,
        sessionStore: {
          read: () =>
            ({
              sessionId,
              resumeCursor: { value: "private-provider-session" },
            }) as never,
          write: () => true,
        },
        isTargetAllowedByProjectPolicy: () => false,
      }),
    );

    expect(await runtime.checkResume?.({ ...agentRun(), lifecycleStatus: "completed" })).toEqual({
      status: "refused",
      message: expect.stringContaining("provider policy"),
    });
  });

  it("refuses to resume a Shield-reviewed helper while Shield cannot review it, so an automatic resume journals nothing", async () => {
    const provider = fakeProvider({ resumable: true });
    const unreviewed = "Shield cannot review this helper now.";
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        supportsResume: () => true,
        sessionStore: {
          read: () =>
            ({
              sessionId,
              resumeCursor: { value: "private-provider-session" },
            }) as never,
          write: () => true,
        },
        reviewerRefusal: () => unreviewed,
      }),
    );

    expect(await runtime.checkResume?.({ ...agentRun(), lifecycleStatus: "completed" })).toEqual({
      status: "refused",
      message: unreviewed,
    });
    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "provider-unavailable", message: unreviewed }),
    );
    expect(provider.acquired).toHaveLength(0);
  });

  it("fails closed when the admitted context snapshot cannot be resolved", () => {
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), { context: { resolve: () => undefined } }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "context-unavailable" }),
    );
  });

  it("fails closed when a Chat child has no scratch root on this host", () => {
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), { scratchRoot: () => undefined }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "workspace-unavailable" }),
    );
  });

  it("fails closed when a Code child's worktree is not verified", () => {
    const runtime = createAgentRunSessionRuntime(runtimeOptions(fakeProvider()));

    expect(() =>
      runtime.start(
        agentRun({
          workspaceReceipt: {
            kind: "code-worktree",
            mode: "code",
            projectId: "88888888-8888-4888-8888-888888888888" as never,
            checkoutRoot: "/repo",
            worktreeRoot: "/repo/.worktrees/child",
            verified: false,
          },
        }),
      ),
    ).toThrowError(expect.objectContaining({ reason: "workspace-unavailable" }));
  });

  it("drops reserved spend without recording a turn when provider capacity prevents a child from starting", () => {
    const settle = vi.fn();
    const abandon = vi.fn();
    const admit = vi.fn().mockReturnValue({
      status: "admitted",
      reservedTokens: 100,
      reservations: [],
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        serviceLimits: () => undefined,
        spendCeiling: { admit, settle, abandon },
      }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "capacity-unavailable" }),
    );
    expect(admit).toHaveBeenCalledOnce();
    expect(abandon).toHaveBeenCalledExactlyOnceWith({
      reservationId: admit.mock.calls[0]?.[0].reservationId,
    });
    expect(settle).not.toHaveBeenCalled();
  });

  it("records every request of a child turn in the usage ledger once, with its cost", async () => {
    const recordUsage = vi.fn();
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Report ready." })
          .then(() =>
            emit({
              kind: "usage",
              sessionId,
              inputTokens: 20,
              outputTokens: 5,
              requestStartedAt: now,
              costUsd: 0.25,
            }),
          )
          .then(() =>
            emit({
              kind: "usage",
              sessionId,
              inputTokens: 30,
              outputTokens: 10,
              requestStartedAt: now,
              costUsd: 0.5,
            }),
          )
          .then(() => emit({ kind: "completed", sessionId }));
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { recordUsage }));

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({ usage: { inputTokens: 50, outputTokens: 15 } });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      run: agentRun(),
      providerInstanceId,
      modelId: "gpt-4o",
      usage: { inputTokens: 50, outputTokens: 15, costUsd: 0.75 },
    });
  });

  it("records a child turn that failed after its prompt was sent as unreported", async () => {
    const recordUsage = vi.fn();
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({
          kind: "failed",
          sessionId,
          failure: { category: "provider-failed", message: "The endpoint closed." },
        });
      },
    });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { recordUsage }));

    await settled(runtime.start(agentRun()));

    // No usage: the ledger row is unreported, so no ceiling counts it as free.
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      run: agentRun(),
      providerInstanceId,
      modelId: "gpt-4o",
    });
  });

  it("leaves no ledger row for a child that never reached the provider", async () => {
    const recordUsage = vi.fn();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        recordUsage,
        verifyCodeWorkspace: async () => ({ status: "refused", reason: "Worktree moved." }),
      }),
    );

    const outcome = await settled(
      runtime.start(
        agentRun({
          workspaceReceipt: {
            kind: "code-worktree",
            mode: "code",
            projectId: "88888888-8888-4888-8888-888888888888" as never,
            checkoutRoot: "/repo",
            worktreeRoot: "/repo/.worktrees/child",
            verified: true,
          },
        }),
      ),
    );

    expect(outcome.kind).toBe("interrupted");
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it("admits a Chat child against its parent thread's Project ceiling", () => {
    const admit = vi.fn().mockReturnValue({
      status: "refused",
      refusal: { kind: "exhausted", message: "The Project ceiling is used up." },
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        spendCeiling: { admit, settle: vi.fn(), abandon: vi.fn() },
      }),
    );
    const run = agentRun();
    const inProject = {
      ...run,
      routingReceipt: {
        ...run.routingReceipt,
        projectId: "88888888-8888-4888-8888-888888888888" as never,
      },
    };

    expect(() => runtime.start(inProject)).toThrowError(
      expect.objectContaining({ reason: "spend-ceiling-exhausted" }),
    );
    expect(admit).toHaveBeenCalledWith(
      expect.objectContaining({
        threadType: "thread.text",
        projectId: "88888888-8888-4888-8888-888888888888",
      }),
    );
  });

  it("fails closed when provider capacity facts are unavailable", () => {
    const options = runtimeOptions(fakeProvider());
    const runtime = createAgentRunSessionRuntime({
      ...options,
      serviceLimits: () => undefined,
    });

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "capacity-unavailable" }),
    );
  });

  it("leaves an observed provider retry window authoritative when a managed child starts", () => {
    const capacityScheduler = scheduler();
    capacityScheduler.updateProviderFacts({
      limits: retryingServiceLimits(),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        capacityScheduler,
        serviceLimits: makeUnobservedProviderCapacityFacts({
          scheduler: capacityScheduler,
          now: () => new Date().toISOString() as never,
        }),
      }),
    );

    // The child is ordinary work: a wait this host already observed applies to
    // it exactly as it applies to a folderless turn.
    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "capacity-unavailable" }),
    );
    // And starting a child must not degrade the shared scheduler for the
    // unrelated turns that observed those limits.
    expect(capacityScheduler.providerFacts(providerInstanceId as never)?.limits).toMatchObject({
      retry: { status: "active", until: retryUntil },
      quota: "exhausted",
      confidence: "high",
    });
  });

  it("ends the capacity reservation when the provider cannot be acquired", async () => {
    const capacityScheduler = scheduler();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        capacityScheduler,
        resolveDriver: () =>
          ({
            acquire: () =>
              Effect.fail({
                category: "unauthenticated",
                message: "No credential.",
              } as never),
          }) as unknown as ProviderDriver,
      }),
    );

    const outcome = await settled(runtime.start(agentRun()));

    expect(outcome).toMatchObject({
      kind: "failed",
      failure: { category: "unauthenticated" },
    });
    // Terminal without provider-reported usage: concurrency is freed and the
    // reserved tokens stay honestly ambiguous rather than leaking as running.
    expect(capacityScheduler.getReservation(reservationId as never)?.state).toBe("ambiguous");
  });

  it("lists the Canvas tool for a managed child when the transport can carry it", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "text-delta", sessionId, text: "Drafted." }).then(() =>
          emit({ kind: "completed", sessionId }),
        );
      },
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({
          definitions: [
            {
              name: "octant_canvas",
              description: "Author an artifact in this run's workspace.",
              inputSchema: { type: "object" },
            },
          ],
          execute: async () => ({ result: { ok: true } }),
        }),
        appManagedToolTransport: () => "supported",
      }),
    );

    await settled(runtime.start(agentRun()));

    expect(provider.turns[0]?.tools.map((tool) => tool.name)).toContain("octant_canvas");
    expect(provider.acquired).toHaveLength(1);
  });

  it("asks whether the transport carries a child's tools at the level the child's session runs at", async () => {
    const provider = fakeProvider({
      onSend: (emit) => {
        void emit({ kind: "completed", sessionId });
      },
    });
    const appManagedToolTransport = vi.fn(() => "supported" as const);
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({
          definitions: [
            {
              name: "octant_canvas",
              description: "Author an artifact in this run's workspace.",
              inputSchema: { type: "object" },
            },
          ],
          execute: async () => ({ result: { ok: true } }),
        }),
        appManagedToolTransport,
      }),
    );
    const run = agentRun();

    await settled(runtime.start(run));

    expect(appManagedToolTransport).toHaveBeenCalledWith(
      expect.objectContaining({ executionPolicy: run.authority.executionPolicy }),
    );
  });

  it("closes child-owned tools before publishing a failed acquisition outcome", async () => {
    let closed = false;
    const close = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      closed = true;
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        resolveDriver: () =>
          ({
            acquire: () =>
              Effect.fail({ category: "unauthenticated", message: "No credential." } as never),
          }) as unknown as ProviderDriver,
        appManagedTools: () => ({ definitions: [], execute: async () => ({ result: {} }), close }),
      }),
    );
    const outcome = await settled(runtime.start(agentRun()));
    expect(outcome.kind).toBe("failed");
    expect(closed).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("settles honestly when child-owned tool cleanup does not finish", async () => {
    const close = vi.fn(() => new Promise<void>(() => {}));
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(fakeProvider(), {
        resolveDriver: () =>
          ({
            acquire: () =>
              Effect.fail({ category: "unauthenticated", message: "No credential." } as never),
          }) as unknown as ProviderDriver,
        appManagedTools: () => ({ definitions: [], execute: async () => ({ result: {} }), close }),
      }),
    );
    expect(await settled(runtime.start(agentRun()))).toMatchObject({
      kind: "interrupted",
      reason: "Closing this agent's tools did not finish within three seconds.",
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the provider transport cannot carry the child's tools", () => {
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({
          definitions: [
            {
              name: "octant_canvas",
              description: "Author an artifact in this run's workspace.",
              inputSchema: { type: "object" },
            },
          ],
          execute: async () => ({ result: { ok: true } }),
        }),
        appManagedToolTransport: () => "unsupported",
      }),
    );

    expect(() => runtime.start(agentRun())).toThrowError(
      expect.objectContaining({ reason: "tools-unsupported" }),
    );
    expect(provider.acquired).toEqual([]);
  });

  it("waits and reads the provider again when the host has no reading of it", async () => {
    const provider = fakeProvider();
    const probe = vi.fn(() => Effect.never);
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        appManagedTools: () => ({
          definitions: [
            {
              name: "octant_canvas",
              description: "Author an artifact in this run's workspace.",
              inputSchema: { type: "object" },
            },
          ],
          execute: async () => ({ result: { ok: true } }),
        }),
        appManagedToolTransport: () => "unavailable",
        resolveDriver: () => ({ ...provider.driver, probe }),
      }),
    );

    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(() => runtime.start(agentRun())).toThrowError(
        expect.objectContaining({ reason: "provider-unavailable", waitsForCapacity: true }),
      );
    }
    expect(probe).toHaveBeenCalledTimes(1);
    expect(provider.acquired).toEqual([]);
  });
});

describe("managed child interaction continuity", () => {
  it("waits for the person's approval and answers a duplicated request only once", async () => {
    const provider = fakeProvider();
    let decide: (approved: boolean) => void = () => undefined;
    const approve = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          decide = resolve;
        }),
    );
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { interactions: { approve } }),
    );
    const result = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    const request = {
      kind: "approval-request",
      sessionId,
      requestId: "permission-1",
      action: "shell",
      description: "Run the tests",
      occurredAt: now,
    };
    await provider.emit(request);
    await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
    expect(provider.answeredApprovals).toEqual([]);
    decide(true);
    await vi.waitFor(() =>
      expect(provider.answeredApprovals).toEqual([expect.objectContaining({ approved: true })]),
    );
    await provider.emit(request);
    await provider.emit({ kind: "text-delta", sessionId, text: "Tests complete", occurredAt: now });
    await provider.emit({ kind: "completed", sessionId });
    expect((await result).kind).toBe("completed");
    expect(approve).toHaveBeenCalledOnce();
    expect(provider.answeredApprovals).toHaveLength(1);
  });

  it("expires a pending question on cancellation and never delivers a late answer", async () => {
    const provider = fakeProvider();
    let answer: (text: string) => void = () => undefined;
    let questionSignal: AbortSignal | undefined;
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        interactions: {
          askUser: ({ signal }) => {
            questionSignal = signal;
            return new Promise<string>((resolve) => {
              answer = resolve;
            });
          },
        },
      }),
    );
    const run = agentRun();
    const result = settled(runtime.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await provider.emit({
      kind: "user-input-request",
      sessionId,
      requestId: "question-1",
      prompt: "Which branch?",
      options: [],
    });
    await vi.waitFor(() => expect(questionSignal).toBeDefined());
    await runtime.stop(run.id);
    expect(questionSignal?.aborted).toBe(true);
    answer("main");
    expect((await result).kind).toBe("cancelled");
    expect(provider.answeredQuestions).toEqual([]);
  });

  it("steers only a live capable session and refuses after cancellation", async () => {
    const provider = fakeProvider({ steerable: true });
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
    const run = agentRun();
    runtime.start(run);
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await expect(
      runtime.steer?.({ runId: run.id, message: "Focus on the failing test" }),
    ).resolves.toBe("steered");
    expect(provider.steered).toEqual(["Focus on the failing test"]);
    await runtime.stop(run.id);
    await expect(runtime.steer?.({ runId: run.id, message: "Too late" })).resolves.toBe(
      "unsupported",
    );
  });
});

describe("durable child provider identity", () => {
  it("cancels pending workspace verification without acquiring a provider or overwriting saved state", async () => {
    const provider = fakeProvider();
    const counted = countingScheduler();
    const write = vi.fn(() => true);
    const onSessionStarted = vi.fn();
    let verificationSignal: AbortSignal | undefined;
    let finishVerification: (value: {
      readonly status: "verified";
      readonly identity: string;
    }) => void = () => undefined;
    const verification = new Promise<{ readonly status: "verified"; readonly identity: string }>(
      (resolve) => {
        finishVerification = resolve;
      },
    );
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        capacityScheduler: counted.capacityScheduler,
        sessionStore: { read: () => undefined, write },
        onSessionStarted,
        verifyCodeWorkspace: ({ signal }) => {
          verificationSignal = signal;
          return verification;
        },
      }),
    );
    const run = agentRun({
      workspaceReceipt: {
        kind: "code-worktree",
        mode: "code",
        projectId: "88888888-8888-4888-8888-888888888888" as never,
        checkoutRoot: "/repo",
        worktreeRoot: "/child",
        verified: true,
      },
    });
    const result = settled(runtime.start(run));
    await vi.waitFor(() => expect(verificationSignal).toBeDefined());
    await runtime.stop(run.id);
    expect(verificationSignal?.aborted).toBe(true);
    finishVerification({ status: "verified", identity: "late-directory" });
    expect((await result).kind).toBe("cancelled");
    expect(write).not.toHaveBeenCalled();
    expect(onSessionStarted).not.toHaveBeenCalled();
    expect(provider.acquired).toEqual([]);
    expect(counted.recordTerminal).toHaveBeenCalledOnce();
  });

  it.each(["openai-compatible", "codex"] as const)(
    "captures the verified generation around %s execution and after teardown",
    async (kind) => {
      const provider = fakeProvider();
      const base = agentRun({
        authority: { ...authority, filesystem: true, git: true, executionPolicy: "approval-gated" },
        workspaceReceipt: {
          kind: "code-worktree",
          mode: "code",
          projectId: "88888888-8888-4888-8888-888888888888" as never,
          checkoutRoot: "/repo",
          worktreeRoot: "/child",
          verified: true,
        },
      });
      const run = {
        ...base,
        routingReceipt: {
          ...base.routingReceipt,
          executionResolution: {
            ...base.routingReceipt.executionResolution,
            effectivePermissions: {
              ...base.routingReceipt.executionResolution.effectivePermissions,
              filesystem: true,
              git: true,
            },
          },
        },
      };
      const review = {
        capturedAt: now as never,
        baseTree: "a".repeat(40),
        resultTree: "b".repeat(40),
        diff: "retained generation",
        changedPaths: ["file.txt"],
        truncated: false,
      };
      const finish = vi.fn(async () => {
        expect(provider.stops).toHaveLength(1);
        return review;
      });
      const begin = vi.fn(
        async (
          input: Parameters<
            NonNullable<AgentRunSessionRuntimeOptions["reviewCapture"]>["begin"]
          >[0],
        ) => {
          expect(input.checkoutRoot).toBe("/child");
          expect(provider.acquired).toHaveLength(0);
          expect(await input.authorize(new AbortController().signal)).toBe(true);
          return { baseTree: review.baseTree, finish };
        },
      );
      const runtime = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          resolveDriver: () => ({ ...provider.driver, kind }),
          verifyCodeWorkspace: async () => ({ status: "verified", identity: "child-identity" }),
          canCaptureReview: () => true,
          reviewCapture: { begin },
        }),
      );
      const done = settled(runtime.start(run));
      await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
      await provider.emit({ kind: "text-delta", sessionId, text: "Completed", occurredAt: now });
      await provider.emit({ kind: "completed", sessionId });
      expect(await done).toMatchObject({ kind: "completed", evidence: { review } });
      expect(begin).toHaveBeenCalledOnce();
      expect(finish).toHaveBeenCalledOnce();
    },
  );

  it("keeps the original generation baseline through a saved native resume", async () => {
    const connection = openSqlite(databasePath());
    applyMigrations(connection, MIGRATIONS, () => now);
    const base = agentRun({
      authority: { ...authority, filesystem: true, git: true, executionPolicy: "approval-gated" },
      workspaceReceipt: {
        kind: "code-worktree",
        mode: "code",
        projectId: "88888888-8888-4888-8888-888888888888" as never,
        checkoutRoot: "/repo",
        worktreeRoot: "/child",
        verified: true,
      },
    });
    let run = {
      ...base,
      routingReceipt: {
        ...base.routingReceipt,
        executionResolution: {
          ...base.routingReceipt.executionResolution,
          effectivePermissions: {
            ...base.routingReceipt.executionResolution.effectivePermissions,
            filesystem: true,
            git: true,
          },
        },
      },
    };
    const store = new AgentRunSessionStore({ connection, getById: () => run });
    const baseline = "a".repeat(40);
    const begin = vi.fn(
      async (
        input: Parameters<NonNullable<AgentRunSessionRuntimeOptions["reviewCapture"]>["begin"]>[0],
      ) => ({
        baseTree: input.baseTree ?? baseline,
        finish: async () => undefined,
        release: async () => undefined,
      }),
    );
    const provider = fakeProvider({ resumable: true });
    const shared = {
      sessionStore: store.sessions,
      supportsResume: () => true,
      verifyCodeWorkspace: async () => ({
        status: "verified" as const,
        identity: "child-identity",
      }),
      canCaptureReview: () => true,
      reviewCapture: { begin },
    };
    const first = createAgentRunSessionRuntime(runtimeOptions(provider, shared));
    const done = settled(first.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await first.stop(run.id);
    await done;
    run = { ...run, lifecycleStatus: "interrupted" };
    expect(store.sessions.read(run)?.reviewBaseline).toMatchObject({
      generation: 1,
      tree: baseline,
    });
    const nextProvider = fakeProvider({ resumable: true });
    const next = createAgentRunSessionRuntime(runtimeOptions(nextProvider, shared));
    const resumed = next.resume?.(run);
    if (resumed === undefined) throw new Error("No continuation");
    await vi.waitFor(() => expect(nextProvider.turns).toHaveLength(1));
    expect(begin.mock.calls[1]?.[0].baseTree).toBe(baseline);
    await next.stop(run.id);
    await settled(resumed);
    const replacement = fakeProvider({ resumable: true });
    const retried = createAgentRunSessionRuntime(
      runtimeOptions(replacement, {
        ...shared,
        verifyCodeWorkspace: async () => ({
          status: "verified",
          identity: "replacement-directory",
        }),
      }),
    );
    const replaced = settled(retried.start(run));
    await vi.waitFor(() => expect(replacement.turns).toHaveLength(1));
    expect(begin).toHaveBeenCalledTimes(2);
    expect(store.sessions.read(run)?.reviewBaseline).toEqual({
      generation: 1,
      workspaceIdentity: "replacement-directory",
    });
    await retried.stop(run.id);
    await replaced;
    connection.close();
  });

  it("refuses a Code start before provider acquisition without a live workspace verifier", async () => {
    const provider = fakeProvider();
    const counted = countingScheduler();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { capacityScheduler: counted.capacityScheduler }),
    );
    const result = await settled(
      runtime.start(
        agentRun({
          workspaceReceipt: {
            kind: "code-worktree",
            mode: "code",
            projectId: "88888888-8888-4888-8888-888888888888" as never,
            checkoutRoot: "/repo",
            worktreeRoot: "/child",
            verified: true,
          },
        }),
      ),
    );
    expect(result).toMatchObject({
      kind: "interrupted",
      reason: expect.stringContaining("workspace-unavailable"),
    });
    expect(provider.acquired).toEqual([]);
    expect(counted.recordTerminal).toHaveBeenCalledOnce();
  });

  it("refuses a replaced Code workspace on resume without rewriting its saved session or publishing a new turn", async () => {
    const connection = openSqlite(databasePath());
    applyMigrations(connection, MIGRATIONS, () => now);
    const run = agentRun({
      workspaceReceipt: {
        kind: "code-worktree",
        mode: "code",
        projectId: "88888888-8888-4888-8888-888888888888" as never,
        checkoutRoot: "/repo",
        worktreeRoot: "/child",
        verified: true,
      },
    });
    const store = new AgentRunSessionStore({ connection, getById: () => run });
    const provider = fakeProvider({ resumable: true });
    const first = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        sessionStore: store.sessions,
        supportsResume: () => true,
        verifyCodeWorkspace: async () => ({ status: "verified", identity: "original-directory" }),
      }),
    );
    const done = settled(first.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await provider.emit({
      kind: "text-delta",
      sessionId,
      text: "Child committed",
      occurredAt: now,
    });
    await provider.emit({ kind: "completed", sessionId });
    expect((await done).kind).toBe("completed");
    const saved = store.sessions.read(run);
    expect(saved?.workspaceIdentity).toBe("original-directory");
    const nextProvider = fakeProvider({ resumable: true });
    const onSessionStarted = vi.fn();
    const second = createAgentRunSessionRuntime(
      runtimeOptions(nextProvider, {
        sessionStore: store.sessions,
        supportsResume: () => true,
        verifyCodeWorkspace: async () => ({
          status: "verified",
          identity: "replacement-directory",
        }),
        onSessionStarted,
      }),
    );
    expect(await second.checkResume?.({ ...run, lifecycleStatus: "completed" })).toMatchObject({
      status: "refused",
    });
    expect(store.sessions.read(run)).toEqual(saved);
    expect(nextProvider.acquired).toEqual([]);
    const handle = second.resume?.(run);
    if (handle === undefined) throw new Error("expected resume handle");
    expect(await settled(handle)).toMatchObject({
      kind: "interrupted",
      reason: expect.stringContaining("workspace-unavailable"),
    });
    expect(nextProvider.acquired).toEqual([]);
    expect(store.sessions.read(run)).toEqual(saved);
    expect(onSessionStarted).not.toHaveBeenCalled();
    if (saved === undefined) throw new Error("Expected saved Code session");
    const { workspaceIdentity: _, ...legacyRecord } = saved;
    store.sessions.write(run, legacyRecord);
    expect(await second.checkResume?.(run)).toMatchObject({ status: "refused" });
    expect(nextProvider.acquired).toEqual([]);
    connection.close();
  });

  it("keeps the binding a child session was started with when its turn restates the native id", async () => {
    const path = databasePath();
    const connection = openSqlite(path);
    applyMigrations(connection, MIGRATIONS, () => now);
    const run = agentRun();
    const durable = new AgentRunSessionStore({ connection, getById: () => run });
    const provider = fakeProvider({ resumable: true, boundCursor: true });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { sessionStore: durable.sessions, supportsResume: () => true }),
    );
    const result = settled(runtime.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    const started = durable.sessions.read(run)?.resumeCursor;
    expect(started?.binding).toBeDefined();
    await provider.emit({ kind: "text-delta", sessionId, text: "Report", occurredAt: now });
    await provider.emit({
      kind: "completed",
      sessionId,
      resumeCursor: { driverKind: "codex", value: "private-provider-session" },
    });
    expect((await result).kind).toBe("completed");
    expect(durable.sessions.read(run)?.resumeCursor).toEqual(started);
    connection.close();
  });

  it.each([
    ["chat", true],
    ["code", true],
    ["code", false],
  ] as const)(
    "continues the same %s child session after runtime restart without replaying its original task (Strict %s)",
    async (mode, strict) => {
      const path = databasePath();
      let connection = openSqlite(path);
      applyMigrations(connection, MIGRATIONS, () => now);
      const base = agentRun(
        mode === "code"
          ? {
              workspaceReceipt: {
                kind: "code-worktree",
                mode: "code",
                projectId: "88888888-8888-4888-8888-888888888888" as never,
                checkoutRoot: "/repo",
                worktreeRoot: "/child",
                verified: true,
              },
            }
          : undefined,
      );
      const run = { ...base, routingReceipt: { ...base.routingReceipt, rawReasoning: "high" } };
      const modelOptionValues = { [mode === "chat" ? "reasoning" : "effort"]: "high" };
      const durable = new AgentRunSessionStore({ connection, getById: () => run });
      const provider = fakeProvider({ resumable: true });
      const options = runtimeOptions(provider, {
        sessionStore: durable.sessions,
        supportsResume: () => true,
        resolveModelOptionValues: () => modelOptionValues,
        verifyCodeWorkspace: async () => ({ status: "verified", identity: "original-directory" }),
      });
      const first = createAgentRunSessionRuntime(options);
      const result = settled(first.start(run));
      await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
      await provider.emit({ kind: "text-delta", sessionId, text: "First report", occurredAt: now });
      await provider.emit({ kind: "completed", sessionId });
      expect((await result).kind).toBe("completed");
      expect(provider.starts[0]?.modelOptionValues).toEqual(modelOptionValues);
      const recorded = durable.sessions.read(run);
      expect(recorded?.resumeCursor?.value).toBe("private-provider-session");
      connection.close();
      connection = openSqlite(path);
      const restored = new AgentRunSessionStore({ connection, getById: () => run });
      const github = { host: "github.com", configDirectory: "/private/resumed" };
      const launch = vi.fn(async () => ({ github, cleanup: vi.fn() }));
      const second = createAgentRunSessionRuntime(
        runtimeOptions(provider, {
          sessionStore: restored.sessions,
          supportsResume: () => true,
          strict: () => strict,
          interactions: { keepsAnswers: () => false },
          githubLaunch: () =>
            projectGithubLaunch(() => ({ host: github.host, login: "work" }), { launch }),
          resolveModelOptionValues: () => modelOptionValues,
          verifyCodeWorkspace: async () => ({ status: "verified", identity: "original-directory" }),
        }),
      );
      const unavailable = createAgentRunSessionRuntime(
        runtimeOptions(provider, { sessionStore: restored.sessions, supportsResume: () => true }),
      );
      expect(
        await unavailable.checkResume?.({ ...run, lifecycleStatus: "completed" }),
      ).toMatchObject({ status: "refused" });
      expect(await second.checkResume?.({ ...run, lifecycleStatus: "completed" })).toEqual({
        status: "ready",
      });
      expect(await second.checkResume?.({ ...run, lifecycleStatus: "cancelled" })).toMatchObject({
        status: "refused",
      });
      expect(provider.acquired).toHaveLength(1);
      const continued = second.resume?.(
        { ...run, generation: 2 },
        { message: "Add the regression evidence" },
      );
      expect(continued).toBeDefined();
      await vi.waitFor(() => expect(provider.turns).toHaveLength(2));
      expect(provider.resumes).toEqual([
        expect.objectContaining({
          sessionId,
          resumeCursor: recorded?.resumeCursor,
          modelOptionValues,
          strict,
          ...(strict ? {} : { ownChannels: expect.objectContaining({ github }) }),
        }),
      ]);
      // The person has since chosen One action at a time.
      expect(provider.acquired[1]?.permissionPersistence).toBe(
        strict ? undefined : "project-default",
      );
      expect(launch).toHaveBeenCalledTimes(strict ? 0 : 1);
      expect(provider.turns[1]?.prompt).toBe("Add the regression evidence");
      expect(provider.turns[1]?.context).toEqual([]);
      await second.stop(run.id);
      purgeAgentRunSubjectContent(connection, agentRunContentSubject(run));
      expect(restored.sessions.read(run)).toBeUndefined();
      connection.close();
    },
  );

  it("refuses an unavailable reasoning choice before acquiring a provider", () => {
    const base = agentRun();
    const run = { ...base, routingReceipt: { ...base.routingReceipt, rawReasoning: "high" } };
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
    expect(() => runtime.start(run)).toThrow("selected reasoning");
    expect(provider.acquired).toEqual([]);
  });

  it("forwards non-reasoning model options to the child session runtime and refuses unsupported stored options before acquiring a provider", async () => {
    const base = agentRun();
    const run = {
      ...base,
      routingReceipt: {
        ...base.routingReceipt,
        modelOptionValues: { fast: "false" },
      },
    };
    const unsupportedProvider = fakeProvider();
    const unsupportedRuntime = createAgentRunSessionRuntime(runtimeOptions(unsupportedProvider));
    expect(() => unsupportedRuntime.start(run)).toThrow("selected model options");
    expect(unsupportedProvider.acquired).toEqual([]);

    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        resolveModelOptionValues: () => ({ fast: "false" }),
      }),
    );
    const result = settled(runtime.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await provider.emit({ kind: "text-delta", sessionId, text: "Fast off", occurredAt: now });
    await provider.emit({ kind: "completed", sessionId });
    expect((await result).kind).toBe("completed");
    expect(provider.starts[0]?.modelOptionValues).toEqual({ fast: "false" });
  });

  it("refuses resume without a recoverable cursor, without invoking a replacement start", async () => {
    const provider = fakeProvider();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, { supportsResume: () => true }),
    );
    expect(
      await runtime.checkResume?.({ ...agentRun(), lifecycleStatus: "completed" }),
    ).toMatchObject({
      status: "refused",
      message:
        "This agent has no saved conversation it can continue. Start a new agent from its thread.",
    });
    expect(await runtime.checkResume?.(agentRun())).toMatchObject({ status: "refused" });
    expect(() => runtime.resume?.(agentRun())).toThrow("Retry");
    expect(provider.acquired).toEqual([]);
  });
});

describe("child continuation authority and recovery", () => {
  it("rejects a changed session acknowledgement before sending a follow-up", async () => {
    const run = agentRun();
    const connection = openSqlite(databasePath());
    applyMigrations(connection, MIGRATIONS, () => now);
    const store = new AgentRunSessionStore({ connection, getById: () => run });
    const firstProvider = fakeProvider({ resumable: true });
    const first = createAgentRunSessionRuntime(
      runtimeOptions(firstProvider, { sessionStore: store.sessions, supportsResume: () => true }),
    );
    first.start(run);
    await vi.waitFor(() => expect(firstProvider.turns).toHaveLength(1));
    await first.stop(run.id);
    const provider = fakeProvider({ changedResumeIdentity: true });
    const next = createAgentRunSessionRuntime(
      runtimeOptions(provider, { sessionStore: store.sessions, supportsResume: () => true }),
    );
    const handle = next.resume?.(run);
    if (handle === undefined) throw new Error("The continuation port is unavailable");
    await expect(settled(handle)).resolves.toMatchObject({
      kind: "failed",
      failure: { category: "stale-resume" },
    });
    expect(provider.turns).toEqual([]);
    connection.close();
  });

  it("refuses a cursor for another workspace and does not reserve provider capacity", async () => {
    const run = agentRun();
    const connection = openSqlite(databasePath());
    applyMigrations(connection, MIGRATIONS, () => now);
    const store = new AgentRunSessionStore({ connection, getById: () => run });
    const provider = fakeProvider({ resumable: true });
    const first = createAgentRunSessionRuntime(
      runtimeOptions(provider, { sessionStore: store.sessions, supportsResume: () => true }),
    );
    first.start(run);
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await first.stop(run.id);
    const nextProvider = fakeProvider();
    const capacityScheduler = scheduler();
    const reserve = vi.spyOn(capacityScheduler, "submit");
    const next = createAgentRunSessionRuntime(
      runtimeOptions(nextProvider, {
        capacityScheduler,
        sessionStore: store.sessions,
        supportsResume: () => true,
        scratchRoot: () => "/another-root",
      }),
    );
    expect(() => next.resume?.(run)).toThrow("Retry");
    expect(nextProvider.acquired).toEqual([]);
    expect(reserve).not.toHaveBeenCalled();
    connection.close();
  });

  it("restores bounded partial history as stale, continues its sequence, and keeps cursors private", async () => {
    const run = agentRun();
    const path = databasePath();
    let connection = openSqlite(path);
    applyMigrations(connection, MIGRATIONS, () => now);
    let store = new AgentRunSessionStore({ connection, getById: () => run });
    const live = new AgentRunLiveConversationStore({ persistence: store.conversations });
    live.begin(run.id);
    live.appendStatus(run.id, "Person: First task", now as never);
    live.appendText(run.id, "Partial report", now as never);
    store.sessions.write(run, {
      binding: "a".repeat(64),
      sessionId: sessionId as never,
      resumeCursor: { driverKind: "codex", value: "private-native-cursor" },
    });
    connection.close();
    connection = openSqlite(path);
    store = new AgentRunSessionStore({ connection, getById: () => run });
    const restored = new AgentRunLiveConversationStore({ persistence: store.conversations });
    expect(restored.read({ runId: run.id })).toMatchObject({
      status: "stale",
      entries: [
        { sequence: 1, kind: "status" },
        { sequence: 2, text: "Partial report" },
      ],
    });
    expect(JSON.stringify(restored.read({ runId: run.id }))).not.toContain("private-native-cursor");
    restored.begin(run.id, { resume: true });
    restored.appendText(run.id, "Continued report", now as never);
    expect(restored.read({ runId: run.id, afterSequence: 2 })?.entries).toMatchObject([
      { sequence: 3, text: "Continued report" },
    ]);
    purgeAgentRunSubjectContent(connection, agentRunContentSubject(run));
    connection
      .prepare(
        "INSERT INTO thread_purge_tombstone(mode, thread_id, purged_at, last_sequence) VALUES (?, ?, ?, 1)",
      )
      .run("chat", String(run.parentThreadId), now);
    restored.appendText(run.id, "Late output must not restore the deleted history", now as never);
    expect(
      store.sessions.write(run, { binding: "a".repeat(64), sessionId: sessionId as never }),
    ).toBe(false);
    expect(connection.prepare("SELECT * FROM agent_run_content_store").all()).toEqual([]);
    connection.close();
  });

  it("expires an unanswered permission when the provider finishes on its own", async () => {
    const provider = fakeProvider();
    let approvalSignal: AbortSignal | undefined;
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        interactions: {
          approve: ({ signal }) => {
            approvalSignal = signal;
            return new Promise<boolean>(() => undefined);
          },
        },
      }),
    );
    const result = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await provider.emit({
      kind: "approval-request",
      sessionId,
      requestId: "permission-1",
      action: "shell",
      description: "Run tests",
    });
    await vi.waitFor(() => expect(approvalSignal).toBeDefined());
    await provider.emit({
      kind: "text-delta",
      sessionId,
      text: "I did not need that command",
      occurredAt: now,
    });
    await provider.emit({ kind: "completed", sessionId });
    expect((await result).kind).toBe("completed");
    expect(approvalSignal?.aborted).toBe(true);
    expect(provider.answeredApprovals).toEqual([]);
  });

  it("releases admission reservations if private session storage cannot be written", () => {
    const provider = fakeProvider();
    const counted = countingScheduler();
    const release = vi.spyOn(counted.capacityScheduler, "releaseUnstarted");
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        capacityScheduler: counted.capacityScheduler,
        sessionStore: {
          read: () => undefined,
          write: () => {
            throw new Error("Storage unavailable");
          },
        },
      }),
    );
    expect(() => runtime.start(agentRun())).toThrow();
    expect(release).toHaveBeenCalledOnce();
    expect(provider.acquired).toEqual([]);
  });
});

it("answers a child's repeated question only once and records the person's answer", async () => {
  const provider = fakeProvider();
  const askUser = vi.fn(async () => "main");
  const onUserMessage = vi.fn();
  const runtime = createAgentRunSessionRuntime(
    runtimeOptions(provider, { interactions: { askUser }, onUserMessage }),
  );
  const result = settled(runtime.start(agentRun()));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  const question = {
    kind: "user-input-request",
    sessionId,
    requestId: "question-1",
    prompt: "Which branch?",
    options: [],
  };
  await provider.emit(question);
  await vi.waitFor(() => expect(provider.answeredQuestions).toHaveLength(1));
  await provider.emit(question);
  await provider.emit({ kind: "text-delta", sessionId, text: "Using main", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  expect((await result).kind).toBe("completed");
  expect(askUser).toHaveBeenCalledOnce();
  expect(provider.answeredQuestions).toHaveLength(1);
  expect(onUserMessage).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "answer", text: "Question: Which branch?\nAnswer: main" }),
  );
});

it("lets a child outside Strict be asked a secret, hands it the answer and keeps only that one was given", async () => {
  const sentinel = "hunter2-secret-sentinel";
  for (const parentOutsideStrict of [true, false]) {
    const provider = fakeProvider();
    const askUser = vi.fn(async () => sentinel);
    const onUserMessage = vi.fn();
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        interactions: { askUser },
        onUserMessage,
        asksSecretQuestions: () => parentOutsideStrict,
      }),
    );
    const result = settled(runtime.start(agentRun()));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    // The secret question follows its own option; with no Strict value
    // resolved for the child, its session is Strict.
    expect(provider.starts[0]).toMatchObject({ strict: true });
    if (!parentOutsideStrict) {
      expect(provider.starts[0]).not.toHaveProperty("asksSecretQuestions");
      await provider.emit({ kind: "completed", sessionId });
      await result;
      continue;
    }
    expect(provider.starts[0]).toMatchObject({ asksSecretQuestions: true });
    await provider.emit({
      kind: "user-input-request",
      sessionId,
      requestId: "question-1",
      prompt: "Database credential?",
      options: [],
      secret: true,
    });
    await vi.waitFor(() => expect(provider.answeredQuestions).toHaveLength(1));
    await provider.emit({ kind: "text-delta", sessionId, text: "Connected", occurredAt: now });
    await provider.emit({ kind: "completed", sessionId });
    expect((await result).kind).toBe("completed");
    expect(provider.answeredQuestions[0]).toMatchObject({ answer: sentinel });
    expect(onUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "answer",
        text: expect.stringContaining("Database credential?"),
      }),
    );
    expect(JSON.stringify(onUserMessage.mock.calls)).not.toContain(sentinel);
  }
});

it("refuses an unanswered question instead of manufacturing an empty provider answer", async () => {
  const provider = fakeProvider();
  const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
  const result = settled(runtime.start(agentRun()));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  await provider.emit({
    kind: "user-input-request",
    sessionId,
    requestId: "question-1",
    prompt: "Which branch?",
    options: [],
  });
  await expect(result).resolves.toMatchObject({
    kind: "failed",
    failure: { category: "unsupported" },
  });
  expect(provider.answeredQuestions).toEqual([]);
  expect(provider.interrupts).toEqual([sessionId]);
  expect(provider.stops).toEqual([sessionId]);
});

it("refuses malformed saved cursors without launching another provider session", async () => {
  const run = agentRun();
  const connection = openSqlite(databasePath());
  applyMigrations(connection, MIGRATIONS, () => now);
  const store = new AgentRunSessionStore({ connection, getById: () => run });
  const provider = fakeProvider({ resumable: true });
  const first = createAgentRunSessionRuntime(
    runtimeOptions(provider, { sessionStore: store.sessions, supportsResume: () => true }),
  );
  first.start(run);
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  await first.stop(run.id);
  connection
    .prepare(
      "UPDATE agent_run_content_store SET body_text = ? WHERE content_kind = 'managed-session'",
    )
    .run(
      JSON.stringify({
        binding: "a".repeat(64),
        sessionId,
        resumeCursor: { driverKind: "codex", value: { invalid: true } },
      }),
    );
  expect(store.sessions.read(run)).toBeUndefined();
  expect(() => first.resume?.(run)).toThrow("Retry");
  expect(provider.acquired).toHaveLength(1);
  connection.close();
});

it("reports acknowledged steering as delivered when the provider immediately completes", async () => {
  const provider = fakeProvider({ steerable: true, completeOnSteer: true });
  const onUserMessage = vi.fn();
  const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { onUserMessage }));
  const run = agentRun();
  const result = settled(runtime.start(run));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  await provider.emit({ kind: "text-delta", sessionId, text: "Answer", occurredAt: now });
  expect(await runtime.steer?.({ runId: run.id, message: "Finish with the evidence" })).toBe(
    "steered",
  );
  expect((await result).kind).toBe("completed");
  expect(provider.steered).toEqual(["Finish with the evidence"]);
  expect(onUserMessage).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "steering", text: "Finish with the evidence" }),
  );
  expect(await runtime.steer?.({ runId: run.id, message: "Too late" })).toBe("unsupported");
});

it("frames lead steering distinctly for the child runtime and records it as lead-steering", async () => {
  const provider = fakeProvider({ steerable: true, completeOnSteer: true });
  const onUserMessage = vi.fn();
  const runtime = createAgentRunSessionRuntime(runtimeOptions(provider, { onUserMessage }));
  const run = agentRun();
  const result = settled(runtime.start(run));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  await provider.emit({ kind: "text-delta", sessionId, text: "Noted.", occurredAt: now });
  expect(
    await runtime.steer?.({
      runId: run.id,
      message: "Ask the lead for staging email codes instead.",
      source: "lead",
    }),
  ).toBe("steered");
  expect((await result).kind).toBe("completed");
  expect(provider.steered).toEqual([
    "[From parent lead]\n\nAsk the lead for staging email codes instead.",
  ]);
  expect(onUserMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "lead-steering",
      text: "Ask the lead for staging email codes instead.",
    }),
  );
});

it("keeps an accepted steering acknowledgement when the session ends before the caller resumes", async () => {
  const provider = fakeProvider({ steerable: true });
  const runtime = createAgentRunSessionRuntime(runtimeOptions(provider));
  const run = agentRun();
  runtime.start(run);
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  const acknowledged = runtime.steer?.({ runId: run.id, message: "Record this instruction" });
  expect(provider.steered).toEqual(["Record this instruction"]);
  // stop aborts pending input synchronously, before the acknowledged Promise's continuation runs.
  await runtime.stop(run.id);
  expect(await acknowledged).toBe("steered");
});

it.each(["unsent", "uncertain"] as const)(
  "recovers a committed child follow-up after reopening private state: %s delivery",
  async (phase) => {
    const path = databasePath();
    let connection = openSqlite(path);
    applyMigrations(connection, MIGRATIONS, () => now);
    let run = agentRun();
    const durable = new AgentRunSessionStore({ connection, getById: () => run });
    const provider = fakeProvider({ resumable: true });
    const first = createAgentRunSessionRuntime(
      runtimeOptions(provider, { sessionStore: durable.sessions, supportsResume: () => true }),
    );
    const finished = settled(first.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    await provider.emit({ kind: "completed", sessionId });
    await finished;
    run = { ...run, lifecycleStatus: "completed" };
    const message = "Preserve this exact accepted follow-up across the crash";
    const preparation = first.prepareResume?.(run, { message });
    expect(preparation).toBeDefined();
    expect(durable.sessions.read(run)).toMatchObject({
      sessionId,
      pendingContinuation: { generation: 2, message, state: "unsent" },
    });
    // The lifecycle commit survived, but the process ended before launching its
    // prepared session. The new host gets new in-memory capacity and driver state.
    run = { ...run, lifecycleStatus: "interrupted", generation: 2 };
    connection.close();
    connection = openSqlite(path);
    const restored = new AgentRunSessionStore({ connection, getById: () => run });
    const resumedProvider = fakeProvider({
      resumable: true,
      ...(phase === "uncertain" ? { wedge: "send" as const } : {}),
    });
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(resumedProvider, {
        sessionStore: restored.sessions,
        supportsResume: () => true,
      }),
    );
    const resumed = runtime.resume?.(run);
    if (resumed === undefined) throw new Error("Expected saved continuation");
    await vi.waitFor(() => expect(resumedProvider.turns).toHaveLength(1));
    expect(resumedProvider.turns[0]?.prompt).toBe(message);
    expect(resumedProvider.resumes[0]).toMatchObject({
      sessionId,
      resumeCursor: { value: "private-provider-session" },
    });
    if (phase === "uncertain") {
      expect(restored.sessions.read(run)).toMatchObject({
        pendingContinuation: { generation: 2, message, state: "delivery-unknown" },
      });
      await runtime.stop(run.id);
      const third = createAgentRunSessionRuntime(
        runtimeOptions(fakeProvider({ resumable: true }), {
          sessionStore: restored.sessions,
          supportsResume: () => true,
        }),
      );
      expect(await third.checkResume?.(run)).toMatchObject({
        status: "refused",
        message: expect.stringContaining("may already have reached"),
      });
      expect(restored.sessions.read(run)).toMatchObject({ pendingContinuation: { message } });
    } else {
      await resumedProvider.emit({ kind: "completed", sessionId });
      await settled(resumed);
      expect(restored.sessions.read(run)).not.toHaveProperty("pendingContinuation");
    }
    purgeAgentRunSubjectContent(connection, agentRunContentSubject(run));
    expect(restored.sessions.read(run)).toBeUndefined();
    connection.close();
  },
);

it("preserves an unsent follow-up for genuine resume after provider acquisition fails", async () => {
  const path = databasePath();
  let connection = openSqlite(path);
  applyMigrations(connection, MIGRATIONS, () => now);
  let run = agentRun();
  const durable = new AgentRunSessionStore({ connection, getById: () => run });
  const provider = fakeProvider({ resumable: true });
  const first = createAgentRunSessionRuntime(
    runtimeOptions(provider, {
      sessionStore: durable.sessions,
      supportsResume: () => true,
    }),
  );
  const finished = settled(first.start(run));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  await provider.emit({ kind: "completed", sessionId });
  await finished;
  run = { ...run, lifecycleStatus: "completed" };
  const acquire = vi.fn(() =>
    Effect.fail({ category: "provider-failed" as const, message: "Transport unavailable" }),
  );
  const failedRuntime = createAgentRunSessionRuntime(
    runtimeOptions(provider, {
      resolveDriver: () => ({ ...provider.driver, acquire }),
      sessionStore: durable.sessions,
      supportsResume: () => true,
    }),
  );
  const message = "Continue with the accepted follow-up, without repeating the original task";
  const prepared = failedRuntime.prepareResume?.(run, { message });
  if (prepared === undefined) throw new Error("Missing continuation preparation");
  run = { ...run, lifecycleStatus: "starting", generation: 2 };
  const outcome = await settled(prepared.start(run));
  expect(acquire).toHaveBeenCalledOnce();
  expect(outcome).toMatchObject({
    kind: "interrupted",
    reason: expect.stringContaining("follow-up-not-sent"),
  });
  expect(durable.sessions.read(run)).toMatchObject({
    pendingContinuation: { generation: 2, message, state: "unsent" },
  });
  run = { ...run, lifecycleStatus: "interrupted" };
  connection.close();
  connection = openSqlite(path);
  const restored = new AgentRunSessionStore({ connection, getById: () => run });
  const recoveredProvider = fakeProvider({ resumable: true });
  const recovered = createAgentRunSessionRuntime(
    runtimeOptions(recoveredProvider, {
      sessionStore: restored.sessions,
      supportsResume: () => true,
    }),
  );
  expect(await recovered.checkResume?.(run)).toEqual({ status: "ready" });
  const handle = recovered.resume?.(run);
  if (handle === undefined) throw new Error("Missing resumed session");
  await vi.waitFor(() => expect(recoveredProvider.turns).toHaveLength(1));
  expect(recoveredProvider.starts).toEqual([]);
  expect(recoveredProvider.resumes).toMatchObject([
    { sessionId, resumeCursor: { value: "private-provider-session" } },
  ]);
  expect(recoveredProvider.turns[0]?.prompt).toBe(message);
  await recoveredProvider.emit({ kind: "completed", sessionId });
  await settled(handle);
  expect(restored.sessions.read(run)).not.toHaveProperty("pendingContinuation");
  connection.close();
});

it("includes the lead thread's person-memory block once on start and does not send it again on a continuation", async () => {
  const path = databasePath();
  const connection = openSqlite(path);
  applyMigrations(connection, MIGRATIONS, () => now);
  const run = agentRun();
  const durable = new AgentRunSessionStore({ connection, getById: () => run });
  const provider = fakeProvider({ resumable: true });
  const runtime = createAgentRunSessionRuntime(
    runtimeOptions(provider, {
      sessionStore: durable.sessions,
      supportsResume: () => true,
      personMemoryBlock: () => "What Octant remembers: prefers CSV.",
    }),
  );

  const first = settled(runtime.start(run));
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  expect(provider.turns[0]?.context?.filter((block) => block.kind === "person-memory")).toEqual([
    { kind: "person-memory", text: "What Octant remembers: prefers CSV." },
  ]);
  await provider.emit({ kind: "text-delta", sessionId, text: "First answer", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  expect((await first).kind).toBe("completed");

  const continued = runtime.resume?.(
    { ...run, lifecycleStatus: "completed", generation: 2 },
    { message: "Follow up on the export" },
  );
  if (continued === undefined) throw new Error("Missing resumed session");
  await vi.waitFor(() => expect(provider.turns).toHaveLength(2));
  expect(provider.turns[1]?.context).toEqual([]);
  await provider.emit({ kind: "text-delta", sessionId, text: "Second answer", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  expect((await settled(continued)).kind).toBe("completed");
  connection.close();
});

describe("the repository's own instruction files for a child agent", () => {
  const blocks = [
    { kind: "repository-instructions", key: "named", text: "The files: AGENTS.md." },
    {
      kind: "repository-instructions",
      key: "text",
      text: "Contents of AGENTS.md: Run the checks.",
    },
  ] as const;
  const worktree = {
    kind: "code-worktree",
    mode: "code",
    projectId: "88888888-8888-4888-8888-888888888888" as never,
    checkoutRoot: "/repo",
    worktreeRoot: "/child",
    verified: true,
  } as const;
  const child = (
    driverKind: "openai-compatible" | "codex",
    overrides: Partial<AgentRunSessionRuntimeOptions> = {},
  ) => {
    const provider = fakeProvider({ resumable: true, driverKind });
    const repositoryInstructions = vi.fn(async () => blocks);
    const runtime = createAgentRunSessionRuntime(
      runtimeOptions(provider, {
        verifyCodeWorkspace: async () => ({ status: "verified", identity: "child" }),
        repositoryInstructions,
        ...overrides,
      }),
    );
    return { provider, runtime, repositoryInstructions };
  };
  const finish = async (provider: FakeProvider, outcome: Promise<AgentRunSessionOutcome>) => {
    await provider.emit({ kind: "text-delta", sessionId, text: "Done", occurredAt: now });
    await provider.emit({ kind: "completed", sessionId });
    expect((await outcome).kind).toBe("completed");
  };

  it("go with its first turn and with each follow-up on Octant Harness, read from its own worktree", async () => {
    const connection = openSqlite(databasePath());
    applyMigrations(connection, MIGRATIONS, () => now);
    const run = agentRun({ workspaceReceipt: worktree });
    const durable = new AgentRunSessionStore({ connection, getById: () => run });
    const { provider, runtime, repositoryInstructions } = child("openai-compatible", {
      sessionStore: durable.sessions,
      supportsResume: () => true,
    });
    const first = settled(runtime.start(run));
    await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
    expect(provider.turns[0]?.context).toEqual(expect.arrayContaining([...blocks]));
    expect(repositoryInstructions).toHaveBeenCalledExactlyOnceWith({
      providerInstanceId,
      modelId: "gpt-4o",
      from: { kind: "host", workingFolder: "/child" },
    });
    await finish(provider, first);

    const continued = runtime.resume?.(
      { ...run, lifecycleStatus: "completed", generation: 2 },
      { message: "Follow up on the export" },
    );
    if (continued === undefined) throw new Error("Missing resumed session");
    await vi.waitFor(() => expect(provider.turns).toHaveLength(2));
    expect(provider.turns[1]?.context).toEqual(blocks);
    await finish(provider, settled(continued));
    connection.close();
  });

  it("are not read for a runtime that reads them itself, or for a child without a folder", async () => {
    const codex = child("codex");
    const inFolder = settled(codex.runtime.start(agentRun({ workspaceReceipt: worktree })));
    await vi.waitFor(() => expect(codex.provider.turns).toHaveLength(1));
    await finish(codex.provider, inFolder);
    expect(codex.repositoryInstructions).not.toHaveBeenCalled();

    const chat = child("openai-compatible");
    const withoutFolder = settled(chat.runtime.start(agentRun()));
    await vi.waitFor(() => expect(chat.provider.turns).toHaveLength(1));
    await finish(chat.provider, withoutFolder);
    expect(chat.repositoryInstructions).not.toHaveBeenCalled();
  });
});

it("omits the person-memory block when the lead thread does not take part and never duplicates one already in admitted context", async () => {
  const provider = fakeProvider({
    onSend: (emit) => {
      void emit({ kind: "completed", sessionId });
    },
  });
  const withoutMemory = createAgentRunSessionRuntime(
    runtimeOptions(provider, {
      personMemoryBlock: () => undefined,
    }),
  );
  await settled(withoutMemory.start(agentRun()));
  expect(provider.turns[0]?.context?.filter((block) => block.kind === "person-memory")).toEqual([]);

  const secondProvider = fakeProvider({
    onSend: (emit) => {
      void emit({ kind: "completed", sessionId });
    },
  });
  const alreadyHeld = createAgentRunSessionRuntime(
    runtimeOptions(secondProvider, {
      context: {
        resolve: () => [{ kind: "person-memory", text: "Existing block." }],
      },
      personMemoryBlock: () => "Would duplicate.",
    }),
  );
  await settled(alreadyHeld.start(agentRun()));
  expect(
    secondProvider.turns[0]?.context?.filter((block) => block.kind === "person-memory"),
  ).toEqual([{ kind: "person-memory", text: "Existing block." }]);
});

it("offers octant_past_threads to a child only when its clamped authority allows tools", async () => {
  const toolFactory = ({ authority: childAuthority }: { readonly authority: AgentRunAuthority }) =>
    childAuthority.tools
      ? {
          definitions: [
            {
              name: "octant_past_threads",
              description: "Search remembered past threads.",
              inputSchema: { type: "object" },
            },
          ],
          execute: async () => ({ result: { text: "No remembered thread matches." } }),
        }
      : undefined;

  const withToolsProvider = fakeProvider({
    onSend: (emit) => {
      void emit({ kind: "text-delta", sessionId, text: "Checked." }).then(() =>
        emit({ kind: "completed", sessionId }),
      );
    },
  });
  const withToolsRuntime = createAgentRunSessionRuntime(
    runtimeOptions(withToolsProvider, {
      appManagedTools: toolFactory,
      appManagedToolTransport: () => "supported",
    }),
  );
  await settled(withToolsRuntime.start(agentRun()));
  expect(withToolsProvider.turns[0]?.tools?.map((tool) => tool.name)).toContain(
    "octant_past_threads",
  );

  const withoutToolsProvider = fakeProvider({
    onSend: (emit) => {
      void emit({ kind: "text-delta", sessionId, text: "Checked." }).then(() =>
        emit({ kind: "completed", sessionId }),
      );
    },
  });
  const withoutToolsRuntime = createAgentRunSessionRuntime(
    runtimeOptions(withoutToolsProvider, {
      appManagedTools: toolFactory,
      appManagedToolTransport: () => "supported",
    }),
  );
  await settled(withoutToolsRuntime.start(agentRun({ authority: { ...authority, tools: false } })));
  expect(withoutToolsProvider.turns[0]?.tools).toEqual([]);
});

it("restores person memory on retry and resume after restart for a trusted window, and withholds both for a restricted device", async () => {
  const LOCAL = decodeWindowId("cccccccc-0000-4000-8000-000000000001");
  const HUB_DEVICE = decodeWindowId("cccccccc-0000-4000-8000-000000000004");
  const actor = Schema.decodeUnknownSync(EventActor)({
    kind: "local-user",
    actorId: "77777777-7777-4777-8777-777777777777",
  });
  const path = databasePath();
  const connection = openSqlite(path);
  applyMigrations(connection, MIGRATIONS, () => now);
  const registry = registerPersonMemoryEvents(
    new EventRegistry()
      .register(AGENT_RUN_RESULT_DELIVERY_SETTLED, 1, AgentRunResultDeliverySettled)
      .register(AGENT_RUN_REQUESTED, 1, AgentRunRequested)
      .register(AGENT_RUN_STATUS_CHANGED, 1, AgentRunStatusChanged)
      .register(AGENT_RUN_RESULT_ACKNOWLEDGED, 1, AgentRunResultAcknowledged),
  );
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const memoryStore = new PersonMemoryStore({
    connection,
    journal,
    uuid: () => crypto.randomUUID(),
    clock: () => decodeUtcTimestamp("2026-08-01T12:00:00.000Z"),
    actor,
  });
  memoryStore.remember({
    source: {
      mode: "chat",
      threadId: "aaaaaaaa-0000-4000-8000-000000000001" as never,
      title: "Invoices",
      providerInstanceId: providerInstanceId as never,
      endedAt: decodeUtcTimestamp("2026-08-01T12:00:00.000Z"),
    },
    summary: "Built an invoice export.",
    entries: [{ kind: "preference", content: "Prefers CSV over spreadsheets." }],
  });
  const personMemoryAccess = createPersonMemoryAccess({
    store: memoryStore,
    isRestrictedDeviceScope: (scope) => String(scope) === String(HUB_DEVICE),
    projectLabel: () => "Shop",
  });

  const eventStore = new AgentRunEventStore({
    journal,
    uuid: () => crypto.randomUUID(),
    actor,
  });
  const persistence = new AgentRunPersistenceService({
    store: eventStore,
    projection: new AgentRunProjection(),
    uuid: () => crypto.randomUUID(),
    clock: () => now,
    connection,
  });
  const sessionStore = new AgentRunSessionStore({
    connection,
    getById: (id) => persistence.getById(id),
  });
  // Simulates the in-memory agentRunExecutionWindows map cleared on host restart.
  const executionOwners = new Map<string, WindowId>();
  const resolveOwner = (run: AgentRun, ownerWindowId?: string): WindowId | undefined =>
    ownerWindowId === undefined
      ? executionOwners.get(String(run.requestId))
      : decodeWindowId(ownerWindowId);
  const leadOf = (run: AgentRun, ownerWindowId?: string) => ({
    mode: run.routingReceipt.mode,
    threadId: String(run.parentThreadId),
    createdAt: "2026-08-01T13:00:00.000Z",
    windowId: resolveOwner(run, ownerWindowId),
  });

  const provider = fakeProvider({ resumable: true });
  const capacityScheduler = scheduler();
  const uuidQueue: string[] = [];
  const runtime = createAgentRunSessionRuntime(
    runtimeOptions(provider, {
      capacityScheduler,
      serviceLimits: () => soleSlotServiceLimits(),
      capacityEnforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
      sessionStore: sessionStore.sessions,
      supportsResume: () => true,
      appManagedToolTransport: () => "supported",
      // `fakeProvider.start` always answers with `sessionId`, so each fresh
      // start that dispatches queues `[reservationId, sessionId]`.
      uuid: () => uuidQueue.shift() ?? crypto.randomUUID(),
      personMemoryBlock: (run, ownerWindowId) =>
        personMemoryAccess.childBlockFor(leadOf(run, ownerWindowId)),
      appManagedTools: ({ run, authority: childAuthority, ownerWindowId }) =>
        personMemoryAccess.childToolsFor(
          leadOf(run, ownerWindowId),
          childAuthority,
          // Live execution checks only the live owner binding, never falling
          // back to the captured `ownerWindowId`, so revocation takes effect
          // immediately while the child is still running.
          () => executionOwners.get(String(run.requestId)),
        ),
    }),
  );
  let settledByRun:
    | ((settled: {
        readonly runId: AgentRun["id"];
        readonly outcome: AgentRunSessionOutcome;
      }) => void)
    | undefined;
  const supervisor = new AgentRunSessionSupervisor({
    port: runtime,
    onSessionSettled: (event) => settledByRun?.(event),
  });
  const orchestration = new AgentRunOrchestrationService({
    persistence,
    capacity: createInMemoryCapacityPort(),
    approvals: { isCurrent: () => true },
    worktree: { isVerifiedIsolation: () => true, isParentCheckout: () => false },
    processes: supervisor,
  });
  settledByRun = (event) => orchestration.onSessionSettled(event);

  const seedRun = agentRun();
  const admitted = orchestration.admit({
    command: {
      kind: "request-agent-run",
      requestId: seedRun.requestId,
      parentThreadId: seedRun.parentThreadId,
      role: "research",
      task: seedRun.task,
      creationPosture: "automatic",
      requestedAuthority: authority,
      routingReceipt: seedRun.routingReceipt,
      workspaceReceipt: seedRun.workspaceReceipt,
    },
    parentAuthority: authority,
    liveAuthority: authority,
    confirmed: true,
  });
  if (admitted.kind !== "run-accepted") throw new Error("Expected admitted child run");
  const interrupted = persistence.applyCommand({
    kind: "interrupt-agent-run",
    runId: admitted.run.id,
    expectedVersion: admitted.run.version,
    recoveryReason: "Host restarted while child was active.",
  });
  if (interrupted.kind !== "run-updated") throw new Error("Expected interrupted run");

  // 1. Simulate restart (empty executionOwners) and retry from a trusted window.
  executionOwners.clear();
  uuidQueue.push(crypto.randomUUID(), sessionId);
  const retried = orchestration.retry(interrupted.run.id, interrupted.run.version, authority, {
    ownerWindowId: String(LOCAL),
  });
  expect(retried).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "starting" } });
  // Matches `agentRunRoutes` binding synchronously after `retry` is accepted.
  if (retried.kind === "run-updated") {
    executionOwners.set(String(retried.run.requestId), LOCAL);
  }
  await vi.waitFor(() => expect(provider.turns).toHaveLength(1));
  expect(provider.turns[0]?.context?.filter((block) => block.kind === "person-memory")).toEqual([
    expect.objectContaining({
      kind: "person-memory",
      text: expect.stringContaining("Prefers CSV over spreadsheets."),
    }),
  ]);
  expect(provider.turns[0]?.tools?.map((tool) => tool.name)).toContain("octant_past_threads");
  // While the window binding is live, `octant_past_threads` succeeds; once
  // revoked, the very next call on the same running child is refused.
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 1,
    requestId: "past-threads-before-revoke",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(1));
  expect(provider.answeredTools[0]?.isError).toBeFalsy();
  executionOwners.delete(String(admitted.run.requestId));
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 2,
    requestId: "past-threads-after-revoke",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(2));
  expect(provider.answeredTools[1]?.isError).toBe(true);
  await provider.emit({ kind: "text-delta", sessionId, text: "First reply", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  await vi.waitFor(() =>
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("completed"),
  );

  // 2. Simulate restart again (empty executionOwners) and resume from a trusted window.
  executionOwners.clear();
  const completed = persistence.getById(admitted.run.id);
  if (completed === undefined) throw new Error("Expected completed run");
  const delivered = persistence.applyCommand({
    kind: "settle-agent-run-result-delivery",
    runId: completed.id,
    expectedVersion: completed.version,
    generation: completed.generation ?? 1,
    outcome: "delivered",
  });
  if (delivered.kind !== "run-updated") throw new Error("Expected delivered run");
  const resumed = await orchestration.resume(delivered.run.id, delivered.run.version, authority, {
    message: "Check the invoice format",
    ownerWindowId: String(LOCAL),
    onExecutionAccepted: (accepted) => {
      executionOwners.set(String(accepted.requestId), LOCAL);
    },
  });
  expect(resumed).toMatchObject({ kind: "run-updated", run: { lifecycleStatus: "starting" } });
  await vi.waitFor(() => expect(provider.turns).toHaveLength(2));
  expect(provider.turns[1]?.context).toEqual([]);
  expect(provider.turns[1]?.tools?.map((tool) => tool.name)).toContain("octant_past_threads");
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 3,
    requestId: "past-threads-resumed-live",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(3));
  expect(provider.answeredTools[2]?.isError).toBeFalsy();
  executionOwners.delete(String(admitted.run.requestId));
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 4,
    requestId: "past-threads-resumed-revoked",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(4));
  expect(provider.answeredTools[3]?.isError).toBe(true);
  await provider.emit({ kind: "text-delta", sessionId, text: "Second reply", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  await vi.waitFor(() =>
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("completed"),
  );

  // 3. Simulate restart again and resume from a restricted unproved device: gets no tools.
  executionOwners.clear();
  const completedAgain = persistence.getById(admitted.run.id);
  if (completedAgain === undefined) throw new Error("Expected completed run");
  const deliveredAgain = persistence.applyCommand({
    kind: "settle-agent-run-result-delivery",
    runId: completedAgain.id,
    expectedVersion: completedAgain.version,
    generation: completedAgain.generation ?? 1,
    outcome: "delivered",
  });
  if (deliveredAgain.kind !== "run-updated") throw new Error("Expected delivered run");
  const restrictedResume = await orchestration.resume(
    deliveredAgain.run.id,
    deliveredAgain.run.version,
    authority,
    {
      message: "Follow up from hub device",
      ownerWindowId: String(HUB_DEVICE),
      onExecutionAccepted: (accepted) => {
        executionOwners.set(String(accepted.requestId), HUB_DEVICE);
      },
    },
  );
  expect(restrictedResume).toMatchObject({
    kind: "run-updated",
    run: { lifecycleStatus: "starting" },
  });
  await vi.waitFor(() => expect(provider.turns).toHaveLength(3));
  expect(provider.turns[2]?.context).toEqual([]);
  expect(provider.turns[2]?.tools).toEqual([]);
  await provider.emit({ kind: "text-delta", sessionId, text: "Third reply", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  await vi.waitFor(() =>
    expect(persistence.getById(admitted.run.id)?.lifecycleStatus).toBe("completed"),
  );

  // 4. Simulate restart and retry an interrupted run from a restricted unproved device: gets neither block nor tool.
  const secondRun = agentRun();
  const secondAdmitted = orchestration.admit({
    command: {
      kind: "request-agent-run",
      requestId: "22222222-2222-4222-8222-222222222299" as never,
      parentThreadId: secondRun.parentThreadId,
      role: "research",
      task: secondRun.task,
      creationPosture: "automatic",
      requestedAuthority: authority,
      routingReceipt: secondRun.routingReceipt,
      workspaceReceipt: secondRun.workspaceReceipt,
    },
    parentAuthority: authority,
    liveAuthority: authority,
    confirmed: true,
  });
  if (secondAdmitted.kind !== "run-accepted") throw new Error("Expected second admitted run");
  const secondInterrupted = persistence.applyCommand({
    kind: "interrupt-agent-run",
    runId: secondAdmitted.run.id,
    expectedVersion: secondAdmitted.run.version,
    recoveryReason: "Host restarted while child was active.",
  });
  if (secondInterrupted.kind !== "run-updated") throw new Error("Expected second interrupted run");
  executionOwners.clear();
  uuidQueue.push(crypto.randomUUID(), sessionId);
  const restrictedRetry = orchestration.retry(
    secondInterrupted.run.id,
    secondInterrupted.run.version,
    authority,
    { ownerWindowId: String(HUB_DEVICE) },
  );
  expect(restrictedRetry).toMatchObject({
    kind: "run-updated",
    run: { lifecycleStatus: "starting" },
  });
  await vi.waitFor(() => expect(provider.turns).toHaveLength(4));
  expect(provider.turns[3]?.context?.filter((block) => block.kind === "person-memory")).toEqual([]);
  expect(provider.turns[3]?.tools).toEqual([]);
  await provider.emit({ kind: "text-delta", sessionId, text: "Fourth reply", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  await vi.waitFor(() =>
    expect(persistence.getById(secondAdmitted.run.id)?.lifecycleStatus).toBe("completed"),
  );

  // 5. Simulate restart where retry hits full provider capacity and returns Waiting,
  // then an explicit resume once capacity frees starts the child, binds its execution
  // owner so live octant_past_threads searches succeed, and still refuses after revocation.
  const thirdRun = agentRun();
  const thirdAdmitted = orchestration.admit({
    command: {
      kind: "request-agent-run",
      requestId: "33333333-3333-4333-8333-333333333399" as never,
      parentThreadId: thirdRun.parentThreadId,
      role: "research",
      task: thirdRun.task,
      creationPosture: "automatic",
      requestedAuthority: authority,
      routingReceipt: thirdRun.routingReceipt,
      workspaceReceipt: thirdRun.workspaceReceipt,
    },
    parentAuthority: authority,
    liveAuthority: authority,
    confirmed: true,
  });
  if (thirdAdmitted.kind !== "run-accepted") throw new Error("Expected third admitted run");
  const thirdInterrupted = persistence.applyCommand({
    kind: "interrupt-agent-run",
    runId: thirdAdmitted.run.id,
    expectedVersion: thirdAdmitted.run.version,
    recoveryReason: "Host restarted while child was active.",
  });
  if (thirdInterrupted.kind !== "run-updated") throw new Error("Expected third interrupted run");
  executionOwners.clear();
  const blocker = otherTurnSubmission(capacityScheduler);
  expect(blocker.status).toBe("dispatched");
  const waitingRetry = orchestration.retry(
    thirdInterrupted.run.id,
    thirdInterrupted.run.version,
    authority,
    { ownerWindowId: String(LOCAL) },
  );
  expect(waitingRetry).toMatchObject({
    kind: "run-updated",
    run: { lifecycleStatus: "waiting" },
  });
  if (waitingRetry.kind !== "run-updated") throw new Error("Expected waiting run");
  // While the provider slot is still full, an explicit resume stays waiting and
  // does not bind an execution owner.
  const blockedResumeAccepted = vi.fn();
  const stillWaiting = await orchestration.resume(
    waitingRetry.run.id,
    waitingRetry.run.version,
    authority,
    {
      ownerWindowId: String(LOCAL),
      onExecutionAccepted: blockedResumeAccepted,
    },
  );
  expect(stillWaiting).toMatchObject({
    kind: "run-updated",
    run: { lifecycleStatus: "waiting" },
  });
  expect(blockedResumeAccepted).not.toHaveBeenCalled();
  expect(executionOwners.has(String(thirdAdmitted.run.requestId))).toBe(false);

  // Free the provider slot and explicitly resume the waiting child.
  if (blocker.status !== "dispatched") throw new Error("Expected dispatched blocker");
  capacityScheduler.recordTerminal({
    reservationId: blocker.reservation.id,
    outcome: "completed",
  });
  const waitingLatest = persistence.getById(thirdAdmitted.run.id);
  if (waitingLatest === undefined) throw new Error("Expected waiting run after capacity block");
  uuidQueue.push(crypto.randomUUID(), sessionId);
  const resumedFromWait = await orchestration.resume(
    waitingLatest.id,
    waitingLatest.version,
    authority,
    {
      ownerWindowId: String(LOCAL),
      onExecutionAccepted: (accepted) => {
        executionOwners.set(String(accepted.requestId), LOCAL);
      },
    },
  );
  expect(resumedFromWait).toMatchObject({
    kind: "run-updated",
    run: { lifecycleStatus: "starting" },
  });
  await vi.waitFor(() => expect(provider.turns).toHaveLength(5));
  expect(provider.turns[4]?.context?.filter((block) => block.kind === "person-memory")).toEqual([
    expect.objectContaining({
      kind: "person-memory",
      text: expect.stringContaining("Prefers CSV over spreadsheets."),
    }),
  ]);
  expect(provider.turns[4]?.tools?.map((tool) => tool.name)).toContain("octant_past_threads");
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 5,
    requestId: "past-threads-capacity-wait-live",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(5));
  expect(provider.answeredTools[4]?.isError).toBeFalsy();
  executionOwners.delete(String(thirdAdmitted.run.requestId));
  await provider.emit({
    kind: "tool-request",
    sessionId,
    instanceId: providerInstanceId,
    sequence: 6,
    requestId: "past-threads-capacity-wait-revoked",
    toolName: "octant_past_threads",
    inputJson: JSON.stringify({ query: "invoice" }),
    occurredAt: now,
  });
  await vi.waitFor(() => expect(provider.answeredTools).toHaveLength(6));
  expect(provider.answeredTools[5]?.isError).toBe(true);
  await provider.emit({ kind: "text-delta", sessionId, text: "Fifth reply", occurredAt: now });
  await provider.emit({ kind: "completed", sessionId });
  await vi.waitFor(() =>
    expect(persistence.getById(thirdAdmitted.run.id)?.lifecycleStatus).toBe("completed"),
  );

  memoryStore.close();
  connection.close();
});
