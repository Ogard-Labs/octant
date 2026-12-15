import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeAgentRunId,
  decodeAggregateVersion,
  decodeProjectId,
  decodeProviderInstance,
  decodeProviderInstanceId,
  type ProviderCapabilitySupport,
} from "@octant/contracts";
import { recordAgentRunTurnUsage } from "./agentRun/agentRunUsageLedger";
import {
  backgroundSummarySpend,
  backgroundSummaryUsageRecorder,
} from "./context/backgroundSummarySpend";
import {
  recordOneShotUsage,
  recordShieldReviewUsage,
  recordUnplannedUsage,
} from "./shield/shieldUsageLedger";
import {
  IMAGE_DESCRIPTION_REQUEST_SHAPE,
  IMAGE_DESCRIPTION_USAGE_AGGREGATE_TYPE,
  PROMPT_PREDICTION_REQUEST_SHAPE,
  PROMPT_PREDICTION_USAGE_AGGREGATE_TYPE,
  WORKTREE_BRANCH_SUGGESTION_REQUEST_SHAPE,
  WORKTREE_BRANCH_SUGGESTION_USAGE_AGGREGATE_TYPE,
} from "@octant/contracts";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite } from "./persistence/sqlitePort";
import { readProviderInstances } from "./providers/providerProjection";
import { acpUsageUnverified } from "./providers/acpProfiles";
import { ProviderRuntimeRegistry } from "./providers/providerRuntimeRegistry";
import {
  decodeSpendCeilingReservationId,
  notMeasuredProvider,
  SpendCeilingService,
  type SpendCeilingServiceOptions,
} from "./spendCeilingService";

const directories: Array<string> = [];
const now = "2026-09-09T12:00:00.000Z";
const ids = {
  thread: "73000000-0000-4000-8000-000000000001",
  project: "73000000-0000-4000-8000-000000000002",
  child: "73000000-0000-4000-8000-000000000003",
  provider: "73000000-0000-4000-8000-000000000004",
  silentProvider: "73000000-0000-4000-8000-000000000005",
  reservationA: decodeSpendCeilingReservationId("73000000-0000-4000-8000-0000000000aa"),
  reservationB: decodeSpendCeilingReservationId("73000000-0000-4000-8000-0000000000bb"),
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openService(options?: {
  readonly clock?: () => string;
  readonly agentRuns?: SpendCeilingServiceOptions["agentRuns"];
  readonly notMeasuredProvider?: SpendCeilingServiceOptions["notMeasuredProvider"];
}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-spend-ceiling-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const service = new SpendCeilingService({
    connection,
    journal,
    clock: options?.clock ?? (() => now),
    uuid: () => crypto.randomUUID(),
    threadExists: () => true,
    projectExists: () => true,
    ...(options?.agentRuns === undefined ? {} : { agentRuns: options.agentRuns }),
    ...(options?.notMeasuredProvider === undefined
      ? {}
      : { notMeasuredProvider: options.notMeasuredProvider }),
  });
  return { connection, journal, service, path: join(directory, "octant.sqlite3") };
}

function remainingOf(
  snapshot: ReturnType<SpendCeilingService["snapshot"]>,
  scope: "project" | "thread",
) {
  if ("kind" in snapshot) throw new Error("snapshot was unauthorized");
  return scope === "project" ? snapshot.projectRemaining : snapshot.threadRemaining;
}

function insertUsage(
  connection: ReturnType<typeof openSqlite>,
  input: {
    readonly id: string;
    readonly subjectType: string;
    readonly subjectId: string;
    readonly tokens: {
      readonly input: number;
      readonly output: number;
      readonly reasoning?: number;
    };
    readonly quality?: string;
    readonly sequence: number;
    readonly observedAt?: string;
    readonly costUsdMicros?: number;
    readonly costKind?: "provider-recorded" | "api-estimate";
    readonly providerInstanceId?: string;
  },
): void {
  connection
    .prepare(
      `INSERT INTO usage_record_projection (
        reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
        request_shape, quality, input_tokens, output_tokens, reasoning_tokens,
        cache_read_input_tokens, cache_write_input_tokens, provider_execution_duration_ms,
        cost_usd_micros, cost_kind,
        planned_input_tokens, variance_tokens, schema_version, attribution_json,
        observed_at, last_sequence, host_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      input.subjectType,
      input.subjectId,
      input.providerInstanceId ?? ids.provider,
      "gpt-4o",
      "chat-turn",
      input.quality ?? "exact",
      input.tokens.input,
      input.tokens.output,
      input.tokens.reasoning ?? null,
      null,
      null,
      null,
      input.costUsdMicros ?? null,
      input.costUsdMicros === undefined ? null : (input.costKind ?? "provider-recorded"),
      input.tokens.input,
      0,
      2,
      "[]",
      input.observedAt ?? now,
      input.sequence,
      "local",
    );
}

function seedChatThread(
  connection: ReturnType<typeof openSqlite>,
  threadId: string,
  projectId: string | null,
): void {
  connection
    .prepare(
      `INSERT INTO chat_thread_projection (
        thread_id, project_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES (?, ?, 'active', 1, '{}', 1, ?, 1)`,
    )
    .run(threadId, projectId, now);
}

/** The journaled request that names a child run's parent thread and mode. */
function seedChildRun(
  connection: ReturnType<typeof openSqlite>,
  runId: string,
  parentThreadId: string,
  routeProjectId?: string,
): void {
  connection
    .prepare(
      `INSERT INTO event_journal (
        event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
        event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, 'agent-run', ?, 1, 'agent.run-requested@1', 1, ?, 'system', ?, ?, ?)`,
    )
    .run(
      crypto.randomUUID(),
      runId,
      crypto.randomUUID(),
      ids.provider,
      now,
      JSON.stringify({
        run: {
          id: runId,
          parentThreadId,
          routingReceipt: {
            mode: "chat",
            ...(routeProjectId === undefined ? {} : { projectId: routeProjectId }),
          },
        },
      }),
    );
}

describe("SpendCeilingService", () => {
  it("does not count an image job made in a Project thread toward that Project's token ceiling", () => {
    const { connection, service } = openService();
    seedChatThread(connection, ids.thread, ids.project);
    const jobId = "73000000-0000-4000-8000-0000000000c1";
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'image-job', ?, 1, 'image.job-queued@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        jobId,
        crypto.randomUUID(),
        ids.provider,
        now,
        JSON.stringify({ job: { id: jobId, threadKind: "chat-thread", scopeId: ids.thread } }),
      );
    // A provider that reports no token counts leaves an unavailable row.
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-0000000000c2",
      subjectType: "image-job",
      subjectId: jobId,
      tokens: { input: 0, output: 0 },
      quality: "unavailable",
      sequence: 1,
    });
    const set = service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });
    expect(set.kind).toBe("set");

    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      turnUpperBoundTokens: 100,
    });
    expect(admission.status).toBe("admitted");
  });

  it("journals a paired device's ceiling with the device as its actor and as who set it, and a local window's as the local user", () => {
    const deviceId = "71000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const setBy = (actor?: never) => {
      const { journal, service } = openService();
      const before = journal.headSequence();
      const set = service.execute(
        "person-paired-device",
        {
          kind: "set-spend-ceiling",
          scope: { kind: "project", projectId: decodeProjectId(ids.project) },
          expectedVersion: decodeAggregateVersion(0),
          policy: { tokenBudget: 1_000 },
          window: { kind: "calendar", period: "day", timeZone: "UTC" },
        },
        actor,
      );
      const events = journal.replay({ afterSequence: before as never, limit: 100 } as never);
      return {
        journaled: events.map((event) => event.actor),
        setBy: set.kind === "set" ? set.ceiling.setBy : undefined,
      };
    };

    expect(setBy(device)).toEqual({ journaled: [device], setBy: device });
    const local = setBy();
    expect(local.journaled.map((actor) => actor.kind)).toEqual(["local-user"]);
    expect(local.setBy).toMatchObject({ kind: "local-user" });
  });

  it("reserves remaining tokens so concurrent turns cannot both admit past the ceiling", () => {
    const { service } = openService();
    const set = service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    expect(set.kind).toBe("set");

    const first = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 600,
    });
    expect(first).toMatchObject({ status: "admitted", reservedTokens: 600 });

    const second = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 600,
    });
    expect(second.status).toBe("refused");
    if (second.status !== "refused") return;
    expect(second.refusal.kind).toBe("exhausted");
    expect(second.refusal.message).toContain("thread");
  });

  it("counts child agent-run usage against the parent thread ceiling", () => {
    const { connection, service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000101",
      subjectType: "agent-run",
      subjectId: ids.child,
      tokens: { input: 700, output: 200 },
      sequence: 1,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 200,
      childSubjectIds: [ids.child],
    });
    expect(admission.status).toBe("refused");
    if (admission.status !== "refused") return;
    expect(admission.refusal.kind).toBe("exhausted");
  });

  it("counts reasoning once, as the part of output it already is", () => {
    const { connection, service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000102",
      subjectType: "code-thread",
      subjectId: ids.thread,
      tokens: { input: 500, output: 300, reasoning: 250 },
      sequence: 1,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "code-thread",
      turnUpperBoundTokens: 200,
    });
    expect(admission.status).toBe("admitted");
  });

  it.each([
    ["as OpenCode now reports it, reasoning inside output", 350, false],
    ["from before OpenCode's reasoning was added into output", 200, true],
  ] as const)(
    "counts an OpenCode turn's reasoning against a token ceiling %s",
    (_label, output, reasoningOutsideOutput) => {
      const { connection, service } = openService();
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "lifetime" },
      });
      const id = "73000000-0000-4000-8000-000000000103";
      // 500 input, 200 of answer and 150 of reasoning: 850 spent.
      insertUsage(connection, {
        id,
        subjectType: "code-thread",
        subjectId: ids.thread,
        tokens: { input: 500, output, reasoning: 150 },
        sequence: 1,
      });
      if (reasoningOutsideOutput)
        connection
          .prepare("INSERT INTO usage_reasoning_outside_output (reconciliation_id) VALUES (?)")
          .run(id);
      const admit = (reservationId: typeof ids.reservationA, turnUpperBoundTokens: number) =>
        service.admit({
          reservationId,
          threadId: ids.thread,
          threadType: "code-thread",
          turnUpperBoundTokens,
        });
      expect(admit(ids.reservationA, 250)).toMatchObject({
        status: "refused",
        refusal: { kind: "exhausted" },
      });
      expect(admit(ids.reservationB, 150)).toMatchObject({ status: "admitted" });
    },
  );

  it("counts Octant Shield's reviews against the reviewed Code thread's ceiling", () => {
    const { connection, journal, service } = openService();
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    for (const usage of [
      { inputTokens: 500, outputTokens: 20 },
      { inputTokens: 360, outputTokens: 20 },
    ]) {
      recordShieldReviewUsage(ledger, {
        threadId: ids.thread,
        providerInstanceId: ids.provider as never,
        modelId: "small-model" as never,
        usage,
      });
    }
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "code-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ committedTokens: 900 });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "code-thread",
      turnUpperBoundTokens: 200,
      countsAsTurn: false,
    });
    expect(admission.status).toBe("refused");
  });

  it.each(["chat-thread", "work-thread", "code-thread"] as const)(
    "counts each prediction for its %s, including requests with unknown spend",
    (threadType) => {
      const { connection, journal, service } = openService();
      const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
      connection
        .prepare(
          `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, '{}')`,
        )
        .run(
          crypto.randomUUID(),
          threadType,
          ids.thread,
          threadType.split("-")[0] + ".thread-created@1",
          crypto.randomUUID(),
          "local",
          now,
        );
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType, threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "lifetime" },
      });
      const request = {
        threadId: ids.thread,
        providerInstanceId: ids.provider as never,
        modelId: "model-a" as never,
        aggregateType: PROMPT_PREDICTION_USAGE_AGGREGATE_TYPE,
        requestShape: PROMPT_PREDICTION_REQUEST_SHAPE,
      };
      recordOneShotUsage(ledger, { ...request, usage: { inputTokens: 64, outputTokens: 8 } });
      expect(
        remainingOf(
          service.snapshot({
            principalKind: "local-window",
            threadId: ids.thread,
            threadType,
          }),
          "thread",
        ),
      ).toMatchObject({ committedTokens: 72 });
      expect(
        connection
          .prepare(
            "SELECT subject_type, planning_available FROM usage_record_projection WHERE request_shape = ?",
          )
          .get(request.requestShape),
      ).toMatchObject({ subject_type: threadType, planning_available: 0 });
      recordOneShotUsage(ledger, request);
      expect(
        service.admit({
          reservationId: ids.reservationA,
          threadId: ids.thread,
          threadType,
          turnUpperBoundTokens: 1,
          countsAsTurn: false,
        }),
      ).toMatchObject({ status: "refused", refusal: { kind: "unknown-spend" } });
    },
  );

  it("counts an image Sees images described against the thread's ceiling", () => {
    const { connection, journal, service } = openService();
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    recordOneShotUsage(ledger, {
      threadId: ids.thread,
      providerInstanceId: ids.provider as never,
      modelId: "vision-model" as never,
      usage: { inputTokens: 880, outputTokens: 20 },
      aggregateType: IMAGE_DESCRIPTION_USAGE_AGGREGATE_TYPE,
      requestShape: IMAGE_DESCRIPTION_REQUEST_SHAPE,
    });
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "code-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ committedTokens: 900 });
    expect(
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "code-thread",
        turnUpperBoundTokens: 200,
        countsAsTurn: false,
      }).status,
    ).toBe("refused");
  });

  it("counts a summary a driver prepared ahead of time against the thread's ceiling once it settles", () => {
    const { connection, journal, service } = openService();
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    const port = backgroundSummarySpend(
      {
        admit: (request) => service.admit(request),
        settle: (input) => service.settle(input),
        recordBackgroundSummaryUsage: backgroundSummaryUsageRecorder(ledger),
      },
      {
        threadId: ids.thread,
        threadType: "code-thread",
        providerInstanceId: ids.provider as never,
      },
      () => crypto.randomUUID(),
    );
    const reservation = port?.reserve(700);
    if (reservation?.status !== "reserved") throw new Error("The preparation was reserved");
    reservation.settle({
      status: "reported",
      modelId: "model-a" as never,
      usage: { inputTokens: 600, outputTokens: 40, cacheReadInputTokens: 500 },
    });
    // The summary is never used, but what it spent stays counted.
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "code-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ committedTokens: 640 });
    expect(
      connection
        .prepare(
          "SELECT subject_type, subject_id FROM usage_record_projection WHERE request_shape = ?",
        )
        .get("background-summary"),
    ).toEqual({ subject_type: "code-thread", subject_id: ids.thread });
    expect(
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "code-thread",
        turnUpperBoundTokens: 400,
        countsAsTurn: false,
      }).status,
    ).toBe("refused");
    // A host with no ledger to record on offers the driver no port.
    expect(
      backgroundSummarySpend(
        { admit: (request) => service.admit(request), settle: (input) => service.settle(input) },
        {
          threadId: ids.thread,
          threadType: "code-thread",
          providerInstanceId: ids.provider as never,
        },
        () => crypto.randomUUID(),
      ),
    ).toBeUndefined();
  });

  it("counts a suggested branch name against its own Project's ceiling and no other's", () => {
    const { connection, journal, service } = openService();
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    const otherProject = "73000000-0000-4000-8000-000000000009";
    for (const projectId of [ids.project, otherProject]) {
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "calendar", period: "day", timeZone: "UTC" },
      });
    }
    recordUnplannedUsage(ledger, {
      aggregateType: WORKTREE_BRANCH_SUGGESTION_USAGE_AGGREGATE_TYPE,
      aggregateId: ids.project,
      requestShape: WORKTREE_BRANCH_SUGGESTION_REQUEST_SHAPE,
      providerInstanceId: ids.provider as never,
      modelId: "model-a" as never,
      usage: { inputTokens: 880, outputTokens: 20 },
    });
    const suggestion = (projectId: string) =>
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.reservationA,
        threadType: "code-thread",
        projectId,
        turnUpperBoundTokens: 200,
        countsAsTurn: false,
      }).status;
    expect(suggestion(ids.project)).toBe("refused");
    expect(suggestion(otherProject)).toBe("admitted");
  });

  it("counts Octant Shield's reviews against the reviewed Work thread's ceiling", () => {
    const { connection, journal, service } = openService();
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    // A Work thread has a journal of its own, which tells its reviews from a Code thread's.
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'work-thread', ?, 1, 'work.thread-created@1', 1, ?, 'system', ?, ?, '{}')`,
      )
      .run(crypto.randomUUID(), ids.thread, crypto.randomUUID(), "local", now);
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "work-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    for (const usage of [
      { inputTokens: 500, outputTokens: 20 },
      { inputTokens: 360, outputTokens: 20 },
    ]) {
      recordShieldReviewUsage(ledger, {
        threadId: ids.thread,
        providerInstanceId: ids.provider as never,
        modelId: "small-model" as never,
        usage,
      });
    }
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "work-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ committedTokens: 900 });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "work-thread",
      turnUpperBoundTokens: 200,
      countsAsTurn: false,
    });
    expect(admission.status).toBe("refused");
  });

  it("counts a child run under another thread of the same Project against the Project ceiling", () => {
    const { connection, journal, service } = openService();
    const sibling = "73000000-0000-4000-8000-000000000011";
    const otherProject = "73000000-0000-4000-8000-000000000012";
    const otherThread = "73000000-0000-4000-8000-000000000013";
    const elsewhereChild = "73000000-0000-4000-8000-000000000014";
    seedChatThread(connection, ids.thread, ids.project);
    seedChatThread(connection, sibling, ids.project);
    seedChatThread(connection, otherThread, otherProject);
    seedChildRun(connection, ids.child, sibling);
    seedChildRun(connection, elsewhereChild, otherThread);
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    // The sibling thread's child spent 900 tokens and $0.50, through the same
    // path a managed child's settle takes; a child in another Project spent more.
    recordAgentRunTurnUsage(ledger, {
      runId: decodeAgentRunId(ids.child),
      providerInstanceId: ids.provider as never,
      modelId: "gpt-4o" as never,
      usage: { inputTokens: 800, outputTokens: 100, costUsd: 0.5 },
    });
    recordAgentRunTurnUsage(ledger, {
      runId: decodeAgentRunId(elsewhereChild),
      providerInstanceId: ids.provider as never,
      modelId: "gpt-4o" as never,
      usage: { inputTokens: 5_000, outputTokens: 0, costUsd: 9 },
    });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000, costBudgetUsdCents: 100 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });

    // The Project overview reads the child's spend without naming any thread.
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ committedTokens: 900, usedUsdCents: 50, remainingUsdCents: 50 });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      turnUpperBoundTokens: 200,
    });
    expect(admission.status).toBe("refused");
    if (admission.status !== "refused") return;
    expect(admission.refusal).toMatchObject({ kind: "exhausted", scopeKind: "project" });
  });

  it("refuses unavailable usage instead of treating missing tokens as zero", () => {
    const { connection, service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000102",
      subjectType: "chat-thread",
      subjectId: ids.thread,
      tokens: { input: 0, output: 0 },
      quality: "unavailable",
      sequence: 1,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 10,
    });
    expect(admission.status).toBe("refused");
    if (admission.status !== "refused") return;
    expect(admission.refusal.kind).toBe("unknown-spend");
  });

  describe("a provider whose runtime never reports usage", () => {
    const silent = {
      providerInstanceId: decodeProviderInstanceId(ids.silentProvider),
      displayName: "Agent CLI",
    };
    // As the host reads it: only the instance whose runtime declares usage
    // unsupported is named; every other provider counts.
    const notMeasuredProvider = (providerInstanceId: string) =>
      providerInstanceId === ids.silentProvider ? silent : undefined;

    function unreportedTurn(
      connection: ReturnType<typeof openSqlite>,
      input: {
        readonly id: string;
        readonly providerInstanceId: string;
        readonly sequence: number;
      },
    ): void {
      insertUsage(connection, {
        id: input.id,
        subjectType: "chat-thread",
        subjectId: ids.thread,
        tokens: { input: 0, output: 0 },
        quality: "unavailable",
        sequence: input.sequence,
        providerInstanceId: input.providerInstanceId,
      });
    }

    it("admits a turn under token and money ceilings and names the provider as not measured", () => {
      const { connection, service } = openService({ notMeasuredProvider });
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000, costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      });
      // Rows already in the ledger are read by the provider's capability
      // too, so a thread with unreported turns from before is not stuck.
      unreportedTurn(connection, {
        id: "73000000-0000-4000-8000-000000000401",
        providerInstanceId: ids.silentProvider,
        sequence: 1,
      });
      unreportedTurn(connection, {
        id: "73000000-0000-4000-8000-000000000402",
        providerInstanceId: ids.silentProvider,
        sequence: 2,
      });

      expect(
        service.admit({
          reservationId: ids.reservationA,
          threadId: ids.thread,
          threadType: "chat-thread",
          turnUpperBoundTokens: 100,
        }).status,
      ).toBe("admitted");
      const snapshot = service.snapshot({
        principalKind: "local-window",
        threadId: ids.thread,
        threadType: "chat-thread",
      });
      expect(remainingOf(snapshot, "thread")).toMatchObject({
        committedTokens: 0,
        usedUsdCents: 0,
        notMeasuredProviders: [silent],
      });
      expect(snapshot).not.toHaveProperty("refusal");
    });

    it("still refuses an unreported turn from a provider that can report usage", () => {
      const { connection, service } = openService({ notMeasuredProvider });
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000, costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      });
      unreportedTurn(connection, {
        id: "73000000-0000-4000-8000-000000000411",
        providerInstanceId: ids.silentProvider,
        sequence: 1,
      });
      // A failed turn on a provider that reports usage is never free.
      unreportedTurn(connection, {
        id: "73000000-0000-4000-8000-000000000412",
        providerInstanceId: ids.provider,
        sequence: 2,
      });

      const admission = service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        turnUpperBoundTokens: 100,
      });
      expect(admission).toMatchObject({
        status: "refused",
        refusal: { kind: "unknown-spend", dimension: "monetary" },
      });
      // The reading names only the provider it leaves out.
      expect(
        remainingOf(
          service.snapshot({
            principalKind: "local-window",
            threadId: ids.thread,
            threadType: "chat-thread",
          }),
          "thread",
        )?.notMeasuredProviders,
      ).toEqual([silent]);
    });

    it("counts another provider's spend in the same Project and refuses on it", () => {
      const { connection, service } = openService({ notMeasuredProvider });
      seedChatThread(connection, ids.thread, ids.project);
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "project", projectId: decodeProjectId(ids.project) },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "calendar", period: "day", timeZone: "UTC" },
      });
      unreportedTurn(connection, {
        id: "73000000-0000-4000-8000-000000000421",
        providerInstanceId: ids.silentProvider,
        sequence: 1,
      });
      insertUsage(connection, {
        id: "73000000-0000-4000-8000-000000000422",
        subjectType: "chat-thread",
        subjectId: ids.thread,
        tokens: { input: 800, output: 100 },
        sequence: 2,
      });

      expect(
        remainingOf(
          service.snapshot({ principalKind: "local-window", projectId: ids.project }),
          "project",
        ),
      ).toMatchObject({ committedTokens: 900, notMeasuredProviders: [silent] });
      const admission = service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        projectId: ids.project,
        turnUpperBoundTokens: 200,
      });
      expect(admission).toMatchObject({
        status: "refused",
        refusal: { kind: "exhausted", scopeKind: "project" },
      });
    });

    it("still refuses a money ceiling over reported usage that has no price", () => {
      const { connection, service } = openService({ notMeasuredProvider });
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      });
      // Tokens with no cost and no rate are unpriced, not unreported, even
      // from a provider whose unreported turns are left out.
      insertUsage(connection, {
        id: "73000000-0000-4000-8000-000000000431",
        subjectType: "chat-thread",
        subjectId: ids.thread,
        tokens: { input: 100, output: 0 },
        sequence: 1,
        providerInstanceId: ids.silentProvider,
      });

      const admission = service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        turnUpperBoundTokens: 100,
      });
      expect(admission).toMatchObject({
        status: "refused",
        refusal: { kind: "unknown-spend", dimension: "monetary" },
      });
    });
  });

  it("refuses a hard-ceiling turn with no per-turn upper bound", () => {
    const { service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
    });
    expect(admission.status).toBe("refused");
    if (admission.status !== "refused") return;
    expect(admission.refusal.kind).toBe("missing-turn-bound");
  });

  it("records an overrun and blocks further admission without widening", () => {
    const { service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    expect(
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        turnUpperBoundTokens: 100,
      }).status,
    ).toBe("admitted");
    service.settle({ reservationId: ids.reservationA, observedTokens: 250 });
    const next = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 10,
    });
    expect(next.status).toBe("refused");
    if (next.status !== "refused") return;
    expect(next.refusal.kind).toBe("overrun");
  });

  it("does not sum imported provider history into the ceiling", () => {
    const { connection, service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    connection.exec(`
      CREATE TABLE IF NOT EXISTS local_usage_history_projection (
        source_event_id TEXT PRIMARY KEY,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL
      );
      INSERT INTO local_usage_history_projection VALUES ('imported', 999999, 999999);
    `);
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 100,
    });
    expect(admission.status).toBe("admitted");
  });

  it("releases in-flight reservations on restart so a crash cannot leak capacity", () => {
    const first = openService();
    first.service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    expect(
      first.service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        turnUpperBoundTokens: 900,
      }).status,
    ).toBe("admitted");
    first.connection.close();

    const runtime = createPhase1RuntimeRegistries();
    const connection = openSqlite(first.path);
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    });
    const restarted = new SpendCeilingService({
      connection,
      journal,
      clock: () => now,
      uuid: () => crypto.randomUUID(),
      threadExists: () => true,
      projectExists: () => true,
    });
    const admission = restarted.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 900,
    });
    expect(admission.status).toBe("admitted");
    connection.close();
  });

  it("advances the projected ceiling version when an overrun is recorded", () => {
    const { service } = openService();
    expect(
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "lifetime" },
      }).kind,
    ).toBe("set");
    expect(
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "chat-thread",
        turnUpperBoundTokens: 100,
      }).status,
    ).toBe("admitted");
    service.settle({ reservationId: ids.reservationA, observedTokens: 250 });
    const snapshot = service.snapshot({
      principalKind: "local-window",
      threadId: ids.thread,
      threadType: "chat-thread",
    });
    expect("thread" in snapshot && snapshot.thread?.version).toBe(2);
    const raise = service.execute("local-window", {
      kind: "raise-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(2),
      tokenBudget: 5_000,
    });
    expect(raise.kind).toBe("raised");
  });

  it("refuses a turn once the monetary ceiling is used up", () => {
    const { connection, service } = openService();
    expect(
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      }).kind,
    ).toBe("set");
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000301",
      subjectType: "chat-thread",
      subjectId: ids.thread,
      tokens: { input: 100, output: 0 },
      sequence: 1,
      costUsdMicros: 25_000_000,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 100,
    });
    expect(admission).toMatchObject({
      status: "refused",
      refusal: { kind: "exhausted", dimension: "monetary" },
    });
  });

  it("refuses a monetary ceiling when in-window usage has no price", () => {
    const { connection, service } = openService();
    expect(
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      }).kind,
    ).toBe("set");
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000302",
      subjectType: "chat-thread",
      subjectId: ids.thread,
      tokens: { input: 100, output: 0 },
      sequence: 1,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 100,
    });
    expect(admission).toMatchObject({
      status: "refused",
      refusal: { kind: "unknown-spend", dimension: "monetary" },
    });
    // The reading names the money budget it cannot measure instead of
    // leaving it out, so a surface can say so beside the other budgets.
    const snapshot = service.snapshot({
      principalKind: "local-window",
      threadId: ids.thread,
      threadType: "chat-thread",
    });
    expect(remainingOf(snapshot, "thread")).toMatchObject({ ceilingUsdCents: 25_00 });
    expect(remainingOf(snapshot, "thread")).not.toHaveProperty("remainingUsdCents");
  });

  it("counts a child run in its parent thread's current Project, not the one its route named", () => {
    const { connection, journal, service } = openService();
    const otherProject = "73000000-0000-4000-8000-000000000021";
    // The child was delegated while its thread was in this Project; the thread
    // has since moved to another one.
    seedChatThread(connection, ids.thread, otherProject);
    seedChildRun(connection, ids.child, ids.thread, ids.project);
    recordAgentRunTurnUsage(
      { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() },
      {
        runId: decodeAgentRunId(ids.child),
        providerInstanceId: ids.provider as never,
        modelId: "gpt-4o" as never,
        usage: { inputTokens: 700, outputTokens: 200, costUsd: 25 },
      },
    );
    for (const projectId of [ids.project, otherProject]) {
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000, costBudgetUsdCents: 25_00 },
        window: { kind: "calendar", period: "month", timeZone: "UTC" },
      });
    }
    const overview = (projectId: string) =>
      remainingOf(service.snapshot({ principalKind: "local-window", projectId }), "project");

    expect(overview(otherProject)).toMatchObject({ remainingTokens: 100, remainingUsdCents: 0 });
    expect(overview(ids.project)).toMatchObject({ remainingTokens: 1_000, usedUsdCents: 0 });
  });

  it("reads remaining money in cents and raises a money ceiling that survives restart", () => {
    const { connection, journal, service } = openService();
    const scope = {
      kind: "thread" as const,
      threadType: "chat-thread" as const,
      threadId: ids.thread,
    };
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope,
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 25_00 },
      window: { kind: "lifetime" },
    });
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000303",
      subjectType: "chat-thread",
      subjectId: ids.thread,
      tokens: { input: 100, output: 0 },
      sequence: 1,
      costUsdMicros: 10_404_999,
      costKind: "api-estimate",
    });
    const before = service.snapshot({
      principalKind: "local-window",
      threadId: ids.thread,
      threadType: "chat-thread",
    });
    expect(before).toMatchObject({
      threadRemaining: { ceilingUsdCents: 25_00, usedUsdCents: 10_40, remainingUsdCents: 14_59 },
    });

    expect(
      service.execute("local-window", {
        kind: "raise-spend-ceiling",
        scope,
        expectedVersion: decodeAggregateVersion(1),
        costBudgetUsdCents: 10_00,
      }),
    ).toMatchObject({ kind: "refused", refusal: { kind: "not-a-raise" } });
    expect(
      service.execute("local-window", {
        kind: "raise-spend-ceiling",
        scope,
        expectedVersion: decodeAggregateVersion(1),
        costBudgetUsdCents: 40_00,
      }),
    ).toMatchObject({
      kind: "raised",
      ceiling: { policy: { costBudgetUsdCents: 40_00 } },
      previousCostBudgetUsdCents: 25_00,
    });

    const restarted = new SpendCeilingService({
      connection,
      journal,
      clock: () => now,
      uuid: () => crypto.randomUUID(),
    });
    expect(
      restarted.snapshot({
        principalKind: "local-window",
        threadId: ids.thread,
        threadType: "chat-thread",
      }),
    ).toMatchObject({
      thread: { policy: { costBudgetUsdCents: 40_00 } },
      threadRemaining: { ceilingUsdCents: 40_00, usedUsdCents: 10_40, remainingUsdCents: 29_59 },
    });
  });

  it("counts only scoped usage inside the calendar window", () => {
    const { connection, service } = openService();
    expect(
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1_000 },
        window: { kind: "calendar", period: "day", timeZone: "UTC" },
      }).kind,
    ).toBe("set");
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000201",
      subjectType: "chat-thread",
      subjectId: ids.thread,
      tokens: { input: 800, output: 0 },
      sequence: 1,
      observedAt: "2026-09-08T12:00:00.000Z",
    });
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000202",
      subjectType: "chat-thread",
      subjectId: "73000000-0000-4000-8000-000000000099",
      tokens: { input: 900, output: 0 },
      sequence: 2,
      observedAt: now,
    });
    const admission = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      turnUpperBoundTokens: 200,
    });
    expect(admission).toMatchObject({ status: "admitted", reservedTokens: 200 });
  });

  it("journals raise and clear so a person can recover", () => {
    const { service, journal } = openService();
    const set = service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 100 },
      window: { kind: "lifetime" },
    });
    expect(set.kind).toBe("set");
    const raise = service.execute("local-window", {
      kind: "raise-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(1),
      tokenBudget: 5_000,
    });
    expect(raise.kind).toBe("raised");
    const clear = service.execute("local-window", {
      kind: "clear-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(2),
    });
    expect(clear.kind).toBe("cleared");
    expect(
      service.execute("remote-device", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(3),
        policy: { tokenBudget: 100 },
        window: { kind: "lifetime" },
      }).kind,
    ).toBe("refused");
    void journal;
  });

  it("sets a new ceiling after a clear, on thread and Project scopes", () => {
    const { service } = openService();
    const scopes = [
      { kind: "thread", threadType: "work-thread", threadId: ids.thread },
      { kind: "project", projectId: decodeProjectId(ids.project) },
    ] as const;
    for (const scope of scopes) {
      const window =
        scope.kind === "thread"
          ? ({ kind: "lifetime" } as const)
          : ({ kind: "calendar", period: "day", timeZone: "UTC" } as const);
      expect(
        service.execute("local-window", {
          kind: "set-spend-ceiling",
          scope,
          expectedVersion: decodeAggregateVersion(0),
          policy: { turnBudget: 2 },
          window,
        }).kind,
      ).toBe("set");
      expect(
        service.execute("local-window", {
          kind: "clear-spend-ceiling",
          scope,
          expectedVersion: decodeAggregateVersion(1),
        }).kind,
      ).toBe("cleared");
      const reset = service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope,
        expectedVersion: decodeAggregateVersion(0),
        policy: { turnBudget: 3 },
        window,
      });
      expect(reset).toMatchObject({ kind: "set", ceiling: { version: 3 } });
      expect(
        service.execute("local-window", {
          kind: "raise-spend-ceiling",
          scope,
          expectedVersion: decodeAggregateVersion(3),
          turnBudget: 4,
        }).kind,
      ).toBe("raised");
    }
  });

  it("refuses a Project turn once its daily agent run time is used up, across restart", () => {
    let clock = "2026-09-09T09:00:00.000Z";
    const first = openService({ clock: () => clock });
    first.service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { runTimeBudgetSeconds: 7_200 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });
    const turn = {
      threadId: ids.thread,
      threadType: "work-thread" as const,
      projectId: ids.project,
    };
    expect(first.service.admit({ ...turn, reservationId: ids.reservationA }).status).toBe(
      "admitted",
    );
    clock = "2026-09-09T10:30:00.000Z";
    first.service.settle({ reservationId: ids.reservationA });
    expect(
      remainingOf(
        first.service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({
      usedRunTimeSeconds: 5_400,
      remainingRunTimeSeconds: 1_800,
    });

    // An in-flight turn's elapsed time counts before it settles.
    expect(first.service.admit({ ...turn, reservationId: ids.reservationB }).status).toBe(
      "admitted",
    );
    clock = "2026-09-09T11:00:00.000Z";
    const third = decodeSpendCeilingReservationId("73000000-0000-4000-8000-0000000000cc");
    const refused = first.service.admit({ ...turn, reservationId: third });
    expect(refused.status).toBe("refused");
    if (refused.status !== "refused") return;
    expect(refused.refusal).toMatchObject({ dimension: "run-time", scopeKind: "project" });
    first.service.settle({ reservationId: ids.reservationB });
    first.connection.close();

    const runtime = createPhase1RuntimeRegistries();
    const connection = openSqlite(first.path);
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => clock,
    });
    const restarted = new SpendCeilingService({
      connection,
      journal,
      clock: () => clock,
      uuid: () => crypto.randomUUID(),
      threadExists: () => true,
      projectExists: () => true,
    });
    expect(restarted.admit({ ...turn, reservationId: third }).status).toBe("refused");
    clock = "2026-09-10T00:00:01.000Z";
    expect(restarted.admit({ ...turn, reservationId: third }).status).toBe("admitted");
    connection.close();
  });

  it("counts turns settled before a turn ceiling was set, charged their elapsed time", () => {
    let clock = now;
    const { service } = openService({ clock: () => clock });
    const turn = { threadId: ids.thread, threadType: "chat-thread" as const };
    service.admit({ ...turn, reservationId: ids.reservationA });
    clock = "2026-09-09T12:00:30.000Z";
    service.settle({ reservationId: ids.reservationA });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { turnBudget: 2, runTimeBudgetSeconds: 3_600 },
      window: { kind: "lifetime" },
    });
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "chat-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ usedTurns: 1, remainingTurns: 1, usedRunTimeSeconds: 30 });
    expect(service.admit({ ...turn, reservationId: ids.reservationB }).status).toBe("admitted");
    const third = decodeSpendCeilingReservationId("73000000-0000-4000-8000-0000000000cc");
    const refused = service.admit({ ...turn, reservationId: third });
    expect(refused.status).toBe("refused");
    if (refused.status !== "refused") return;
    expect(refused.refusal).toMatchObject({ dimension: "turns", ceilingTurns: 2 });
  });

  it("reserves monetary cents for concurrent image admissions and releases cleanly on settle or abandon", () => {
    const { service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 10 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });
    const first = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      estimatedCostUsdCents: 6,
      countsAsTurn: false,
      skipTokenCeiling: true,
    });
    expect(first).toMatchObject({ status: "admitted", reservedCostUsdCents: 6 });

    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 10, usedUsdCents: 0, remainingUsdCents: 4 });

    const second = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      estimatedCostUsdCents: 6,
      countsAsTurn: false,
      skipTokenCeiling: true,
    });
    expect(second).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        scopeKind: "project",
        remainingUsdCents: 4,
        ceilingUsdCents: 10,
      },
    });

    service.abandon({ reservationId: ids.reservationA });
    const retried = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      estimatedCostUsdCents: 6,
      countsAsTurn: false,
      skipTokenCeiling: true,
    });
    expect(retried).toMatchObject({ status: "admitted", reservedCostUsdCents: 6 });
    service.settle({ reservationId: ids.reservationB });
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 10, usedUsdCents: 0, remainingUsdCents: 10 });
  });

  it("counts settled image-job cost against thread and Project monetary ceilings even when the image provider reports no tokens", () => {
    const { connection, service } = openService();
    seedChatThread(connection, ids.thread, ids.project);
    const jobId = "73000000-0000-4000-8000-0000000000d1";
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'image-job', ?, 1, 'image.job-queued@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        jobId,
        crypto.randomUUID(),
        ids.provider,
        now,
        JSON.stringify({ job: { id: jobId, threadKind: "chat-thread", scopeId: ids.thread } }),
      );
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-0000000000d2",
      subjectType: "image-job",
      subjectId: jobId,
      tokens: { input: 0, output: 0 },
      quality: "unavailable",
      costUsdMicros: 80_000,
      costKind: "api-estimate",
      sequence: 1,
    });

    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 10 },
      window: { kind: "lifetime" },
    });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 10 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });

    const snapshot = service.snapshot({
      principalKind: "local-window",
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
    });
    expect(remainingOf(snapshot, "thread")).toMatchObject({
      ceilingUsdCents: 10,
      usedUsdCents: 8,
      remainingUsdCents: 2,
    });
    expect(remainingOf(snapshot, "project")).toMatchObject({
      ceilingUsdCents: 10,
      usedUsdCents: 8,
      remainingUsdCents: 2,
    });

    const refused = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      estimatedCostUsdCents: 4,
      countsAsTurn: false,
      skipTurnAndRunTimeCeiling: true,
      skipTokenCeiling: true,
    });
    expect(refused).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        remainingUsdCents: 2,
        ceilingUsdCents: 10,
      },
    });
  });

  it("still refuses a non-turn Shield-style admission when the active turn exhausted the thread turn ceiling", () => {
    const { service } = openService();
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "work-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { turnBudget: 1 },
      window: { kind: "lifetime" },
    });
    expect(
      service.admit({
        reservationId: ids.reservationA,
        threadId: ids.thread,
        threadType: "work-thread",
      }).status,
    ).toBe("admitted");

    // Without skipTurnAndRunTimeCeiling, countsAsTurn: false still respects the turn ceiling.
    const shieldLike = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "work-thread",
      countsAsTurn: false,
    });
    expect(shieldLike).toMatchObject({
      status: "refused",
      refusal: { kind: "exhausted", dimension: "turns", ceilingTurns: 1 },
    });
  });

  it("follows a Chat thread's current Project for live monetary reservations when the thread moves Projects", () => {
    const { connection, service } = openService();
    const projectB = "73000000-0000-4000-8000-000000000099";
    seedChatThread(connection, ids.thread, ids.project);
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 4 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(projectB) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 4 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });

    const first = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: ids.project,
      estimatedCostUsdMicros: 40_000,
      countsAsTurn: false,
      skipTurnAndRunTimeCeiling: true,
      skipTokenCeiling: true,
    });
    expect(first.status).toBe("admitted");

    // Move the Chat thread from Project A to Project B while the image job is still in flight.
    connection
      .prepare("UPDATE chat_thread_projection SET project_id = ? WHERE thread_id = ?")
      .run(projectB, ids.thread);

    // Project A's 4-cent budget is freed immediately; Project B now carries the 4-cent reservation.
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, remainingUsdCents: 4 });
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: projectB }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, remainingUsdCents: 0 });

    const refusedOnB = service.admit({
      reservationId: ids.reservationB,
      threadId: ids.thread,
      threadType: "chat-thread",
      projectId: projectB,
      estimatedCostUsdMicros: 40_000,
      countsAsTurn: false,
      skipTurnAndRunTimeCeiling: true,
      skipTokenCeiling: true,
    });
    expect(refusedOnB).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        scopeKind: "project",
        scopeId: projectB,
      },
    });
  });

  it("follows a moved Work thread's latest Project for both live reservations and settled image spend", () => {
    const { connection, service } = openService();
    const projectB = "73000000-0000-4000-8000-000000000098";
    const jobId = "73000000-0000-4000-8000-000000000097";
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'work-thread', ?, 1, 'work.thread-created@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        ids.thread,
        crypto.randomUUID(),
        ids.provider,
        now,
        JSON.stringify({
          kind: "thread-created",
          thread: { id: ids.thread, projectId: ids.project },
        }),
      );
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(ids.project) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 4 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: decodeProjectId(projectB) },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 4 },
      window: { kind: "calendar", period: "day", timeZone: "UTC" },
    });

    const first = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "work-thread",
      projectId: ids.project,
      estimatedCostUsdMicros: 40_000,
      countsAsTurn: false,
      skipTurnAndRunTimeCeiling: true,
      skipTokenCeiling: true,
    });
    expect(first.status).toBe("admitted");

    // Move the Work thread from Project A to Project B via work.thread-updated@1.
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'work-thread', ?, 2, 'work.thread-updated@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        ids.thread,
        crypto.randomUUID(),
        ids.provider,
        now,
        JSON.stringify({ kind: "thread-updated", thread: { id: ids.thread, projectId: projectB } }),
      );

    // While the first reservation is still live, it counts against Project B and frees Project A.
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, remainingUsdCents: 4 });
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: projectB }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, remainingUsdCents: 0 });
    expect(
      service.admit({
        reservationId: ids.reservationB,
        threadId: ids.thread,
        threadType: "work-thread",
        projectId: projectB,
        estimatedCostUsdMicros: 40_000,
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
        skipTokenCeiling: true,
      }),
    ).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        scopeKind: "project",
        scopeId: projectB,
      },
    });

    // Once the image job settles its usage row, the charge stays on Project B rather than reverting to A.
    connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
        ) VALUES (?, 'image-job', ?, 1, 'image.job-queued@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        jobId,
        crypto.randomUUID(),
        ids.provider,
        now,
        JSON.stringify({ job: { id: jobId, threadKind: "work-thread", scopeId: ids.thread } }),
      );
    insertUsage(connection, {
      id: "73000000-0000-4000-8000-000000000197",
      subjectType: "image-job",
      subjectId: jobId,
      tokens: { input: 0, output: 0 },
      quality: "unavailable",
      costUsdMicros: 40_000,
      costKind: "api-estimate",
      sequence: 1,
    });
    service.settle({ reservationId: ids.reservationA });

    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: ids.project }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, usedUsdCents: 0, remainingUsdCents: 4 });
    expect(
      remainingOf(
        service.snapshot({ principalKind: "local-window", projectId: projectB }),
        "project",
      ),
    ).toMatchObject({ ceilingUsdCents: 4, usedUsdCents: 4, remainingUsdCents: 0 });
    expect(
      service.admit({
        reservationId: ids.reservationB,
        threadId: ids.thread,
        threadType: "work-thread",
        projectId: projectB,
        estimatedCostUsdMicros: 40_000,
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
        skipTokenCeiling: true,
      }),
    ).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        scopeKind: "project",
        scopeId: projectB,
      },
    });
  });

  it("refuses a fractional-cent image admission and never overstates remaining spend in the readout", () => {
    const { connection, service } = openService();
    // Three 53,000-micro images = 159,000 micros (15.9 cents) under a 21-cent ceiling (210,000 micros).
    for (const [index, jobSuffix] of ["e1", "e2", "e3"].entries()) {
      const jobId = `73000000-0000-4000-8000-0000000000${jobSuffix}`;
      connection
        .prepare(
          `INSERT INTO event_journal (
            event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
            event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
          ) VALUES (?, 'image-job', ?, 1, 'image.job-queued@1', 1, ?, 'system', ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          jobId,
          crypto.randomUUID(),
          ids.provider,
          now,
          JSON.stringify({ job: { id: jobId, threadKind: "chat-thread", scopeId: ids.thread } }),
        );
      insertUsage(connection, {
        id: `73000000-0000-4000-8000-0000000001${jobSuffix}`,
        subjectType: "image-job",
        subjectId: jobId,
        tokens: { input: 0, output: 0 },
        quality: "unavailable",
        costUsdMicros: 53_000,
        costKind: "api-estimate",
        sequence: index + 1,
      });
    }
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
      expectedVersion: decodeAggregateVersion(0),
      policy: { costBudgetUsdCents: 21 },
      window: { kind: "lifetime" },
    });

    // Exact remaining is 51,000 micros (5.1 cents), so the readout floors to 5 cents, not 6.
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "chat-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ ceilingUsdCents: 21, usedUsdCents: 15, remainingUsdCents: 5 });

    const fourth = service.admit({
      reservationId: ids.reservationA,
      threadId: ids.thread,
      threadType: "chat-thread",
      estimatedCostUsdMicros: 53_000,
      countsAsTurn: false,
      skipTurnAndRunTimeCeiling: true,
      skipTokenCeiling: true,
    });
    expect(fourth).toMatchObject({
      status: "refused",
      refusal: {
        kind: "exhausted",
        dimension: "monetary",
        remainingUsdCents: 5,
        ceilingUsdCents: 21,
      },
    });

    // A live fractional-cent reservation (4.5 cents) on top of 15.9 cents leaves 0.6 cents -> 0 whole cents.
    expect(
      service.admit({
        reservationId: ids.reservationB,
        threadId: ids.thread,
        threadType: "chat-thread",
        estimatedCostUsdMicros: 45_000,
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
        skipTokenCeiling: true,
      }).status,
    ).toBe("admitted");
    expect(
      remainingOf(
        service.snapshot({
          principalKind: "local-window",
          threadId: ids.thread,
          threadType: "chat-thread",
        }),
        "thread",
      ),
    ).toMatchObject({ ceilingUsdCents: 21, usedUsdCents: 15, remainingUsdCents: 0 });
    service.abandon({ reservationId: ids.reservationB });
  });
});

describe("notMeasuredProvider", () => {
  const providerIds = {
    measuredOut: "73000000-0000-4000-8000-000000000501",
    disabled: "73000000-0000-4000-8000-000000000502",
    deleted: "73000000-0000-4000-8000-000000000503",
    unprobed: "73000000-0000-4000-8000-000000000504",
    unproven: "73000000-0000-4000-8000-000000000505",
  } as const;

  function append(
    journal: ReturnType<typeof openService>["journal"],
    instanceId: string,
    expectedVersion: number,
    eventName: string,
    payload: unknown,
  ): void {
    journal.append({
      aggregate: { aggregateType: "provider-instance", aggregateId: instanceId },
      expectedVersion,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName,
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "local-user", actorId: ids.provider },
          occurredAt: now,
          payload,
        },
      ],
    });
  }

  function instance(id: string, overrides: Record<string, unknown> = {}) {
    return decodeProviderInstance({
      id,
      displayName: `Agent ${id.slice(-3)}`,
      driverKind: "opencode",
      configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  }

  function observe(
    registry: ProviderRuntimeRegistry,
    id: string,
    usage: ProviderCapabilitySupport,
    detectedVersion?: string,
  ): void {
    registry.setObservedState({
      instanceId: id,
      readiness: "ready",
      processState: "stopped",
      ...(detectedVersion === undefined ? {} : { detectedVersion }),
      models: [],
      capabilities: {
        streaming: "supported",
        resume: "unsupported",
        interruption: "unsupported",
        approvals: "unsupported",
        userQuestions: "unsupported",
        reasoning: "unsupported",
        usage,
        toolActivity: "unsupported",
        fileChanges: "unsupported",
        diffs: "unsupported",
        taskProgress: "unsupported",
        nativeChildAgents: "unsupported",
        nativeAttachments: "unsupported",
        nativeWebResearch: "unsupported",
        appManagedTools: "unsupported",
        citations: "unsupported",
        harnessAutoReview: "unsupported",
      },
      observedAt: now,
    });
  }

  it.each([
    ["historical unreported", "tokens"],
    ["historical unreported", "monetary"],
    ["unpriced reported", "monetary"],
  ] as const)(
    "refuses %s Vibe usage under a %s ceiling after usage support is confirmed",
    (quality, dimension) => {
      const registry = new ProviderRuntimeRegistry();
      const { connection, journal, service } = openService({
        notMeasuredProvider: (id) =>
          notMeasuredProvider(
            {
              readProviderInstances: () => readProviderInstances(connection),
              observedState: registry.observedState.bind(registry),
            },
            id,
          ),
      });
      const providerId = providerIds.measuredOut;
      append(journal, providerId, 0, "provider.instance-created@1", {
        instance: instance(providerId, {
          displayName: "Mistral Vibe",
          driverKind: "mistral-vibe",
          configuration: {
            kind: "mistral-vibe-acp",
            binaryPath: "/usr/local/bin/vibe-acp",
            authentication: "api-key",
          },
        }),
      });
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "chat-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: dimension === "tokens" ? { tokenBudget: 1_000 } : { costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      });
      insertUsage(connection, {
        id: "73000000-0000-4000-8000-000000000511",
        subjectType: "chat-thread",
        subjectId: ids.thread,
        providerInstanceId: providerId,
        tokens: { input: quality === "historical unreported" ? 0 : 100, output: 0 },
        quality: quality === "historical unreported" ? "unavailable" : "exact",
        sequence: 1,
      });
      if (quality === "historical unreported") {
        observe(registry, providerId, "unsupported");
        expect(
          remainingOf(
            service.snapshot({
              principalKind: "local-window",
              threadId: ids.thread,
              threadType: "chat-thread",
            }),
            "thread",
          ),
        ).toMatchObject({
          notMeasuredProviders: [{ providerInstanceId: providerId, displayName: "Mistral Vibe" }],
        });
      }
      observe(registry, providerId, "supported");
      expect(
        service.admit({
          reservationId: ids.reservationA,
          threadId: ids.thread,
          threadType: "chat-thread",
          turnUpperBoundTokens: 100,
        }),
      ).toMatchObject({
        status: "refused",
        refusal: { kind: "unknown-spend", dimension },
      });
    },
  );

  it.each(["tokens", "monetary"] as const)(
    "keeps leaving out a guarded Vibe turn from before the upgrade under a %s ceiling while its release keeps usage unverified, and refuses one at Full access",
    (dimension) => {
      const registry = new ProviderRuntimeRegistry();
      const { connection, journal, service } = openService({
        notMeasuredProvider: (id, keptBelowFullAccess) =>
          notMeasuredProvider(
            {
              readProviderInstances: () => readProviderInstances(connection),
              observedState: registry.observedState.bind(registry),
              usageUnverified: (instance, version) =>
                acpUsageUnverified(instance.driverKind, version),
            },
            id,
            keptBelowFullAccess,
          ),
      });
      const providerId = providerIds.measuredOut;
      append(journal, providerId, 0, "provider.instance-created@1", {
        instance: instance(providerId, {
          displayName: "Mistral Vibe",
          driverKind: "mistral-vibe",
          configuration: {
            kind: "mistral-vibe-acp",
            binaryPath: "/usr/local/bin/vibe-acp",
            authentication: "api-key",
          },
        }),
      });
      service.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "code-thread", threadId: ids.thread },
        expectedVersion: decodeAggregateVersion(0),
        policy: dimension === "tokens" ? { tokenBudget: 1_000 } : { costBudgetUsdCents: 25_00 },
        window: { kind: "lifetime" },
      });
      const unreported = (id: string, sequence: number) =>
        insertUsage(connection, {
          id,
          subjectType: "code-thread",
          subjectId: ids.thread,
          providerInstanceId: providerId,
          tokens: { input: 0, output: 0 },
          quality: "unavailable",
          sequence,
        });
      // A guarded turn the upgrade that dropped the ledger's level kept.
      unreported("73000000-0000-4000-8000-000000000521", 1);
      connection
        .prepare("INSERT INTO usage_unreported_guarded_turn (reconciliation_id) VALUES (?)")
        .run("73000000-0000-4000-8000-000000000521");
      const admit = (reservationId: typeof ids.reservationA) =>
        service.admit({
          reservationId,
          threadId: ids.thread,
          threadType: "code-thread",
          turnUpperBoundTokens: 100,
        });
      // The reviewed release measured guarded turns then too, so the turn counts.
      observe(registry, providerId, "supported", "3.0.3");
      expect(admit(ids.reservationA)).toMatchObject({
        status: "refused",
        refusal: { kind: "unknown-spend", dimension },
      });
      observe(registry, providerId, "supported", "3.0.4");
      expect(
        remainingOf(
          service.snapshot({
            principalKind: "local-window",
            threadId: ids.thread,
            threadType: "code-thread",
          }),
          "thread",
        ),
      ).toMatchObject({
        notMeasuredProviders: [{ providerInstanceId: providerId, displayName: "Mistral Vibe" }],
      });
      expect(admit(ids.reservationA)).toMatchObject({ status: "admitted" });
      service.release(ids.reservationA);
      // A Full access turn from the same release was measured, so its missing report refuses.
      unreported("73000000-0000-4000-8000-000000000522", 2);
      expect(admit(ids.reservationB)).toMatchObject({
        status: "refused",
        refusal: { kind: "unknown-spend", dimension },
      });
    },
  );

  it("leaves out only an enabled instance whose runtime declares usage unsupported", () => {
    const { connection, journal } = openService();
    const registry = new ProviderRuntimeRegistry();
    for (const id of Object.values(providerIds)) {
      append(journal, id, 0, "provider.instance-created@1", { instance: instance(id) });
    }
    observe(registry, providerIds.measuredOut, "unsupported");
    // Disabled while a session was live: its observation was never cleared.
    observe(registry, providerIds.disabled, "unsupported");
    append(journal, providerIds.disabled, 1, "provider.instance-enabled-changed@1", {
      instance: instance(providerIds.disabled, { enabled: false, version: 2 }),
    });
    // Removed, with its last observation still held.
    observe(registry, providerIds.deleted, "unsupported");
    append(journal, providerIds.deleted, 1, "provider.instance-removed@1", {
      instanceId: providerIds.deleted,
      version: 2,
    });
    // Not proven either way.
    observe(registry, providerIds.unproven, "unavailable");
    const host = {
      readProviderInstances: () => readProviderInstances(connection),
      observedState: registry.observedState.bind(registry),
    };

    expect(notMeasuredProvider(host, providerIds.measuredOut)).toEqual({
      providerInstanceId: decodeProviderInstanceId(providerIds.measuredOut),
      displayName: "Agent 501",
    });
    for (const counted of [
      providerIds.disabled,
      providerIds.deleted,
      providerIds.unprobed,
      providerIds.unproven,
    ]) {
      expect(notMeasuredProvider(host, counted)).toBeUndefined();
    }
  });
});
