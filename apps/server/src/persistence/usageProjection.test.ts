import { SpendCeilingProjection } from "./spendCeilingProjection";
import { ContextProjection } from "./contextProjection";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CodeUsageProjection,
  UsageProjection,
  readUsageRecord,
  queryUsageRecords,
  readAllUsageRecords,
  countUsageRecords,
  purgeUsageOlderThan,
  resetUsageProjection,
  recordUsageAuditEvent,
  readUsageAuditEvents,
} from "./usageProjection";
import { aggregateUsage } from "./usageAggregation";
import { recordsToCsv, recordsToJson, SENSITIVE_EXPORT_FIELDS } from "./usageExport";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { ProjectionRegistry, catchUpProjection, rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { USAGE_PROJECTION_SCHEMA_VERSION } from "./usagePersistenceSchema";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import type { UsageProjectScope } from "../usageProjectScope";
import { recordAgentRunTurnUsage } from "../agentRun/agentRunUsageLedger";
import { SpendCeilingService } from "../spendCeilingService";

const unfiledScope: UsageProjectScope = { kind: "unfiled" };
const directories: Array<string> = [];
const now = "2026-07-24T12:00:00.000Z";
const ids = {
  actor: "63000000-0000-4000-8000-000000000001",
  correlation: "63000000-0000-4000-8000-000000000002",
  aggregate: "63000000-0000-4000-8000-000000000003",
  provider: "63000000-0000-4000-8000-000000000004",
  entry: "63000000-0000-4000-8000-000000000005",
  manifest: "63000000-0000-4000-8000-000000000006",
  plan: "63000000-0000-4000-8000-000000000007",
  usage: "63000000-0000-4000-8000-000000000008",
  usage2: "63000000-0000-4000-8000-000000000009",
  usage3: "63000000-0000-4000-8000-00000000000a",
  checkout: "63000000-0000-4000-8000-00000000000b",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * Seed the old Full access column using the modern journal envelope. Only
 * project usage while composing this fixture, as the checkout projection
 * still has the historical table names. Upgrade in the original order.
 */
const BEFORE_FULL_ACCESS_COLUMN_DROPPED = MIGRATIONS.filter(
  (migration) => migration.version <= 150 && migration.version !== 111,
);

function upgradeUsageFixture(connection: SqliteConnection) {
  // Migration 111 recognizes precisely the name used when these reports
  // were written. Migration 151 then upgrades those same journal rows.
  connection.exec(`UPDATE event_journal SET event_name = 'code.operation-event-recorded@1'
    WHERE event_name = 'thread.checkout.operation-event-recorded@1'`);
  applyMigrations(connection, MIGRATIONS, () => now);
}

function openDatabase(migrations: typeof MIGRATIONS = MIGRATIONS): {
  connection: SqliteConnection;
  journal: Journal;
} {
  const directory = mkdtempSync(join(tmpdir(), "octant-usage-proj-"));
  directories.push(directory);
  const path = join(directory, "octant.sqlite3");
  const connection = openSqlite(path);
  applyMigrations(connection, migrations, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections:
      migrations === BEFORE_FULL_ACCESS_COLUMN_DROPPED
        ? new ProjectionRegistry()
            .register(new AggregateHeadsProjection())
            .register(new ContextProjection())
            .register(new UsageProjection())
            .register(new SpendCeilingProjection())
            .register(new CodeUsageProjection())
        : runtime.projections,
    clock: () => now,
  });
  return { connection, journal };
}

function contextManifestFixture() {
  return {
    id: ids.manifest,
    subject: { aggregateType: "thread.text", aggregateId: ids.aggregate },
    providerInstanceId: ids.provider,
    modelId: "gpt-4o",
    entries: [
      {
        id: ids.entry,
        source: { kind: "message", referenceId: "message-1" },
        category: "conversation",
        label: "Conversation history",
        eligibility: {
          providerInstanceId: ids.provider,
          status: "eligible",
          reason: "selected-provider",
        },
        posture: "required",
        retention: "active",
        priority: 100,
        originalSize: 200,
        includedSize: 200,
        tokens: { kind: "known", tokens: 50, accuracy: "exact-tokenizer" },
        state: "included",
        introducedAtTurn: 1,
        lastUsedAtTurn: 1,
        reuseCount: 0,
        preview: { redacted: true, label: "Conversation history" },
      },
    ],
    overrides: { pinnedEntryIds: [], excludedEntryIds: [] },
    createdAt: now,
  };
}

function contextPlanFixture() {
  return {
    id: ids.plan,
    manifestId: ids.manifest,
    safeInputBudget: 100_000,
    plannedInputTokens: 50,
    reserves: {
      response: 4_096,
      reasoning: 0,
      framing: 1_000,
      variance: 500,
      safety: 0,
    },
    entries: [
      {
        entryId: ids.entry,
        state: "included",
        tokens: { kind: "known", tokens: 50, accuracy: "exact-tokenizer" },
        reason: "required",
      },
    ],
    health: "healthy",
    blocked: false,
    remedies: [],
    createdAt: now,
  };
}

function usageReconciliationFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.usage,
    planId: ids.plan,
    providerInstanceId: ids.provider,
    modelId: "gpt-4o",
    requestShape: "chat-turn",
    plannedInputTokens: 50,
    actualInputTokens: 50,
    actualOutputTokens: 25,
    varianceTokens: 0,
    observedAt: now,
    ...overrides,
  };
}

function pending(eventName: string, payload: unknown) {
  return {
    eventId: crypto.randomUUID(),
    eventName,
    eventVersion: 1,
    correlationId: ids.correlation,
    actor: { kind: "system", actorId: ids.actor },
    occurredAt: now,
    payload,
  };
}

function appendFullUsageCycle(
  journal: Journal,
  reconciliationOverrides: Record<string, unknown> = {},
) {
  journal.append({
    aggregate: { aggregateType: "context-ledger", aggregateId: ids.aggregate },
    expectedVersion: 0,
    events: [
      pending("context.manifest-created@1", { manifest: contextManifestFixture() }),
      pending("context.plan-created@1", { plan: contextPlanFixture() }),
      pending("context.usage-reconciled@1", {
        reconciliation: usageReconciliationFixture(reconciliationOverrides),
      }),
    ],
  });
}

/** The journaled request that names a child run's parent thread and mode. */
function seedChildRunRequest(
  connection: SqliteConnection,
  runId: string,
  parentThreadId: string,
  mode: ThreadRoute,
): void {
  connection
    .prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version, event_name,
        event_version, correlation_id, actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, 'agent-run', ?, 1, 'agent.run-requested@1', 1, ?, 'system', ?, ?, ?)
    `)
    .run(
      crypto.randomUUID(),
      runId,
      ids.correlation,
      ids.actor,
      now,
      JSON.stringify({ run: { id: runId, parentThreadId, routingReceipt: { mode } } }),
    );
}

describe("UsageProjection", () => {
  it("records a child run's turns under the run, priced, with no planning estimate", () => {
    const { connection, journal } = openDatabase();
    const runId = "63000000-0000-4000-8000-000000000030";
    seedChildRunRequest(connection, runId, ids.aggregate, "chat");
    const ledger = { connection, journal, clock: () => now, uuid: () => crypto.randomUUID() };
    const turn = {
      runId: runId as never,
      providerInstanceId: ids.provider as never,
      modelId: "gpt-4o" as never,
    };
    recordAgentRunTurnUsage(ledger, {
      ...turn,
      usage: { inputTokens: 40, outputTokens: 10, costUsd: 0.02 },
    });
    // A later turn that reached the provider and reported nothing.
    recordAgentRunTurnUsage(ledger, turn);

    const records = readAllUsageRecords(connection);
    expect(records).toEqual([
      expect.objectContaining({
        subject: { aggregateType: "agent-run", aggregateId: runId },
        requestShape: "agent-run-turn",
        quality: "exact",
        inputTokens: 40,
        outputTokens: 10,
        cost: { kind: "provider-recorded", usdMicros: 20_000 },
      }),
      expect.objectContaining({
        subject: { aggregateType: "agent-run", aggregateId: runId },
        quality: "unavailable",
        inputTokens: 0,
        outputTokens: 0,
      }),
    ]);
    expect(records[1]?.cost).toBeUndefined();
    expect(records.map((record) => record.plannedInputTokens)).toEqual([undefined, undefined]);
  });

  it("includes reported checkout turn usage once after later reports and replay", () => {
    const { connection, journal } = openDatabase();
    const events = [
      {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "code-model",
        sessionId: ids.entry,
        prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
      },
      { kind: "usage", inputTokens: 10, outputTokens: 2 },
      { kind: "usage", inputTokens: 30, outputTokens: 6 },
      { kind: "operation-state", state: "completed" },
    ];
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: ids.usage },
      expectedVersion: 0,
      events: events.map((event, index) =>
        pending("thread.checkout.operation-event-recorded@1", {
          threadId: ids.aggregate,
          operationId: ids.usage,
          cursor: index + 1,
          occurredAt: now,
          event,
        }),
      ),
    });
    const expected = [
      expect.objectContaining({
        subject: { aggregateType: "thread.checkout", aggregateId: ids.aggregate },
        providerInstanceId: ids.provider,
        modelId: "code-model",
        inputTokens: 30,
        outputTokens: 6,
      }),
    ];
    expect(readAllUsageRecords(connection)).toEqual(expected);
    expect(readAllUsageRecords(connection)[0]?.plannedInputTokens).toBeUndefined();
    expect(readAllUsageRecords(connection)[0]?.varianceTokens).toBeUndefined();
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(readAllUsageRecords(connection)).toEqual(expected);
    expect(readAllUsageRecords(connection)[0]?.plannedInputTokens).toBeUndefined();
    expect(readAllUsageRecords(connection)[0]?.varianceTokens).toBeUndefined();

    // An older host advanced its usage checkpoint but never projected Code.
    // Catching up the new checkpoint must not restore purged Chat records.
    appendFullUsageCycle(journal, { id: ids.usage2 });
    connection.prepare("DELETE FROM usage_record_projection").run();
    connection
      .prepare("DELETE FROM projection_checkpoints WHERE projection_name = 'code-usage'")
      .run();
    catchUpProjection({ connection, journal, projection, clock: () => now });
    expect(readAllUsageRecords(connection)).toEqual(expected);
    catchUpProjection({ connection, journal, projection, clock: () => now });
    expect(readAllUsageRecords(connection)).toEqual(expected);
    connection.close();
  });

  it("prices a checkout turn at its latest report's own cost and keeps it through replay", () => {
    const { connection, journal } = openDatabase();
    const events = [
      {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "code-model",
        sessionId: ids.entry,
        prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
      },
      {
        kind: "usage",
        inputTokens: 10,
        outputTokens: 2,
        costUsd: 0.01,
        cost: { kind: "provider-recorded", usdMicros: 10_000 },
      },
      {
        kind: "usage",
        inputTokens: 30,
        outputTokens: 6,
        costUsd: 0.0375,
        cost: { kind: "provider-recorded", usdMicros: 37_500 },
      },
      { kind: "operation-state", state: "completed" },
    ];
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: ids.usage },
      expectedVersion: 0,
      events: events.map((event, index) =>
        pending("thread.checkout.operation-event-recorded@1", {
          threadId: ids.aggregate,
          operationId: ids.usage,
          cursor: index + 1,
          occurredAt: now,
          event,
        }),
      ),
    });
    const priced = { kind: "provider-recorded", usdMicros: 37_500 };
    expect(readAllUsageRecords(connection)[0]?.cost).toEqual(priced);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(readAllUsageRecords(connection)[0]?.cost).toEqual(priced);

    // A later report for the turn that carries no cost leaves it unpriced.
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: ids.usage },
      expectedVersion: events.length,
      events: [
        pending("thread.checkout.operation-event-recorded@1", {
          threadId: ids.aggregate,
          operationId: ids.usage,
          cursor: events.length + 1,
          occurredAt: now,
          event: { kind: "usage", inputTokens: 40, outputTokens: 7 },
        }),
      ],
    });
    expect(readAllUsageRecords(connection)[0]?.cost).toBeUndefined();
    connection.close();
  });

  it("records a checkout turn's cache and reasoning tokens from its latest report, as Chat and Work do, through replay", () => {
    const { connection, journal } = openDatabase();
    const events = [
      {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "code-model",
        sessionId: ids.entry,
        prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
      },
      {
        kind: "usage",
        inputTokens: 10,
        outputTokens: 2,
        cacheReadInputTokens: 4,
        cacheWriteInputTokens: 1,
        reasoningTokens: 1,
      },
      {
        kind: "usage",
        inputTokens: 30,
        outputTokens: 6,
        cacheReadInputTokens: 20,
        cacheWriteInputTokens: 5,
        reasoningTokens: 3,
      },
      { kind: "operation-state", state: "completed" },
    ];
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: ids.usage },
      expectedVersion: 0,
      events: events.map((event, index) =>
        pending("thread.checkout.operation-event-recorded@1", {
          threadId: ids.aggregate,
          operationId: ids.usage,
          cursor: index + 1,
          occurredAt: now,
          event,
        }),
      ),
    });
    const expected = expect.objectContaining({
      inputTokens: 30,
      outputTokens: 6,
      cacheReadInputTokens: 20,
      cacheWriteInputTokens: 5,
      reasoningTokens: 3,
    });
    expect(readAllUsageRecords(connection)).toEqual([expected]);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(readAllUsageRecords(connection)).toEqual([expected]);

    // A later report that names no cache or reasoning figure replaces the
    // turn's totals, so the turn reads as unreported there, never as zero.
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: ids.usage },
      expectedVersion: events.length,
      events: [
        pending("thread.checkout.operation-event-recorded@1", {
          threadId: ids.aggregate,
          operationId: ids.usage,
          cursor: events.length + 1,
          occurredAt: now,
          event: { kind: "usage", inputTokens: 40, outputTokens: 7 },
        }),
      ],
    });
    const [latest] = readAllUsageRecords(connection);
    expect(latest).toMatchObject({ inputTokens: 40, outputTokens: 7 });
    expect(latest?.cacheReadInputTokens).toBeUndefined();
    expect(latest?.cacheWriteInputTokens).toBeUndefined();
    expect(latest?.reasoningTokens).toBeUndefined();
    connection.close();
  });

  it("reproduces each checkout turn's journaled cost on rebuild and never prices a report journaled without one", () => {
    const { connection, journal } = openDatabase();
    const turn = (operationId: string, usage: object) =>
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 0,
        events: [
          {
            kind: "conversation-turn-started",
            providerInstanceId: ids.provider,
            // The standard-rate table prices this model today.
            modelId: "gpt-5.6-sol",
            sessionId: ids.entry,
            prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
          },
          usage,
          { kind: "operation-state", state: "completed" },
        ].map((event, index) =>
          pending("thread.checkout.operation-event-recorded@1", {
            threadId: ids.aggregate,
            operationId,
            cursor: index + 1,
            occurredAt: now,
            event,
          }),
        ),
      });
    // Journaled before checkout turns were priced: a provider figure and a priced
    // model, but no ledger cost, so the turn stays as unpriced as it was.
    turn(ids.usage, { kind: "usage", inputTokens: 100_000, outputTokens: 10_000, costUsd: 0.6 });
    // Priced against an earlier table revision than the one in force now.
    turn(ids.usage2, {
      kind: "usage",
      inputTokens: 100_000,
      outputTokens: 10_000,
      cost: { kind: "api-estimate", usdMicros: 450_000 },
    });

    const rows = () =>
      connection
        .prepare(
          `SELECT reconciliation_id, cost_usd_micros, cost_kind
          FROM usage_record_projection ORDER BY last_sequence`,
        )
        .all();
    const expected = [
      { reconciliation_id: ids.usage, cost_usd_micros: null, cost_kind: null },
      { reconciliation_id: ids.usage2, cost_usd_micros: 450_000, cost_kind: "api-estimate" },
    ];
    expect(rows()).toEqual(expected);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(rows()).toEqual(expected);
    connection.close();
  });

  it("records a checkout turn that reached its provider and reported no usage as unreported and unpriced, and none that failed before", () => {
    const { connection, journal } = openDatabase();
    const turn = (operationId: string, events: ReadonlyArray<object>) =>
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 0,
        events: events.map((event, index) =>
          pending("thread.checkout.operation-event-recorded@1", {
            threadId: ids.aggregate,
            operationId,
            cursor: index + 1,
            occurredAt: now,
            event,
          }),
        ),
      });
    const started = {
      kind: "conversation-turn-started",
      providerInstanceId: ids.provider,
      modelId: "acp-agent",
      sessionId: ids.entry,
      prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
    };
    const sessionReady = {
      kind: "provider-session-ready",
      sessionId: ids.entry,
      providerInstanceId: ids.provider,
      modelId: "acp-agent",
      checkoutId: ids.checkout,
    };
    turn(ids.usage, [started, sessionReady, { kind: "operation-state", state: "failed" }]);
    // Failed before its provider session was ready for the prompt: nothing
    // was sent, so nothing is owed and no row may make a ceiling refuse.
    turn(ids.usage3, [started, { kind: "operation-state", state: "failed" }]);
    turn(ids.usage2, [
      started,
      {
        kind: "usage",
        inputTokens: 30,
        outputTokens: 6,
        costUsd: 0.01,
        cost: { kind: "provider-recorded", usdMicros: 10_000 },
      },
      { kind: "operation-state", state: "completed" },
    ]);

    const rows = () =>
      connection
        .prepare(
          `SELECT reconciliation_id, quality, input_tokens, cost_usd_micros
          FROM usage_record_projection ORDER BY last_sequence`,
        )
        .all();
    const expected = [
      {
        reconciliation_id: ids.usage,
        quality: "unavailable",
        input_tokens: 0,
        cost_usd_micros: null,
      },
      {
        reconciliation_id: ids.usage2,
        quality: "exact",
        input_tokens: 30,
        cost_usd_micros: 10_000,
      },
    ];
    expect(rows()).toEqual(expected);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(rows()).toEqual(expected);
    connection.close();
  });

  it("keeps a store's Code usage through the upgrade that drops the Full access column, and rebuilds it", () => {
    // A store from before the column was dropped, holding rows that recorded
    // the level, as the build that wrote it did.
    const { connection, journal } = openDatabase(BEFORE_FULL_ACCESS_COLUMN_DROPPED);
    const turn = (operationId: string, executionPolicy: string) =>
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 0,
        events: [
          {
            kind: "conversation-turn-started",
            providerInstanceId: ids.provider,
            modelId: "acp-agent",
            sessionId: ids.entry,
            prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
            executionPolicy,
          },
          { kind: "usage", inputTokens: 30, outputTokens: 6 },
          { kind: "operation-state", state: "completed" },
        ].map((event, index) =>
          pending("thread.checkout.operation-event-recorded@1", {
            threadId: ids.aggregate,
            operationId,
            cursor: index + 1,
            occurredAt: now,
            event,
          }),
        ),
      });
    turn(ids.usage, "full-access");
    turn(ids.usage2, "approval-gated");
    connection
      .prepare(
        "UPDATE usage_record_projection SET ran_at_full_access = 1 WHERE reconciliation_id = ?",
      )
      .run(ids.usage);
    connection
      .prepare(
        "UPDATE usage_record_projection SET ran_at_full_access = 0 WHERE reconciliation_id = ?",
      )
      .run(ids.usage2);

    upgradeUsageFixture(connection);

    const columns = connection
      .prepare("PRAGMA table_info(usage_record_projection)")
      .all() as ReadonlyArray<{ readonly name: string }>;
    expect(columns.map((column) => column.name)).not.toContain("ran_at_full_access");
    expect(
      connection
        .prepare("SELECT name FROM sqlite_master WHERE name = 'usage_turn_level_boundary'")
        .all(),
    ).toEqual([]);
    const rows = () =>
      connection
        .prepare(
          `SELECT reconciliation_id, quality, input_tokens, output_tokens
          FROM usage_record_projection ORDER BY last_sequence`,
        )
        .all();
    const expected = [
      { reconciliation_id: ids.usage, quality: "exact", input_tokens: 30, output_tokens: 6 },
      { reconciliation_id: ids.usage2, quality: "exact", input_tokens: 30, output_tokens: 6 },
    ];
    expect(rows()).toEqual(expected);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(rows()).toEqual(expected);
    turn(ids.usage3, "full-access");
    expect(rows()).toEqual([
      ...expected,
      { reconciliation_id: ids.usage3, quality: "exact", input_tokens: 30, output_tokens: 6 },
    ]);
    connection.close();
  });

  it("remembers which unreported turns ran below Full access when the upgrade drops the level, through a rebuild", () => {
    const { connection, journal } = openDatabase(BEFORE_FULL_ACCESS_COLUMN_DROPPED);
    const unreportedTurn = (operationId: string, executionPolicy: string) =>
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 0,
        events: [
          {
            kind: "conversation-turn-started",
            providerInstanceId: ids.provider,
            modelId: "acp-agent",
            sessionId: ids.entry,
            prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
            executionPolicy,
          },
          { kind: "operation-state", state: "completed" },
        ].map((event, index) =>
          pending("thread.checkout.operation-event-recorded@1", {
            threadId: ids.aggregate,
            operationId,
            cursor: index + 1,
            occurredAt: now,
            event,
          }),
        ),
      });
    unreportedTurn(ids.usage, "full-access");
    unreportedTurn(ids.usage2, "approval-gated");
    unreportedTurn(ids.usage3, "approval-gated");
    const level = connection.prepare(
      "UPDATE usage_record_projection SET ran_at_full_access = ? WHERE reconciliation_id = ?",
    );
    level.run(1, ids.usage);
    level.run(0, ids.usage2);
    // A turn that recorded no level, which the earlier rule read as below Full access.
    level.run(null, ids.usage3);

    upgradeUsageFixture(connection);

    const kept = () =>
      connection
        .prepare(
          "SELECT reconciliation_id FROM usage_unreported_guarded_turn ORDER BY reconciliation_id",
        )
        .all();
    const expected = [{ reconciliation_id: ids.usage2 }, { reconciliation_id: ids.usage3 }];
    expect(kept()).toEqual(expected);
    const projection = createPhase1RuntimeRegistries().projections.get("code-usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    expect(kept()).toEqual(expected);
    connection.close();
  });

  it("keeps a guarded checkout turn still open at the upgrade out of a lifetime ceiling once restart recovery settles it", () => {
    const { connection, journal } = openDatabase(BEFORE_FULL_ACCESS_COLUMN_DROPPED);
    const event = (operationId: string, cursor: number, body: Record<string, unknown>) =>
      pending("thread.checkout.operation-event-recorded@1", {
        threadId: ids.aggregate,
        operationId,
        cursor,
        occurredAt: now,
        event: body,
      });
    // Started and sent to the provider, then cut off by the upgrade's restart
    // with no usage and no terminal state.
    const openTurn = (operationId: string, executionPolicy: string) =>
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 0,
        events: [
          event(operationId, 1, {
            kind: "conversation-turn-started",
            providerInstanceId: ids.provider,
            modelId: "acp-agent",
            sessionId: ids.entry,
            prompt: { contentId: ids.manifest, digest: "a".repeat(64), byteLength: 5 },
            executionPolicy,
          }),
          event(operationId, 2, {
            kind: "provider-session-ready",
            sessionId: ids.entry,
            providerInstanceId: ids.provider,
            modelId: "acp-agent",
            checkoutId: ids.checkout,
          }),
        ],
      });
    openTurn(ids.usage, "approval-gated");
    openTurn(ids.usage2, "full-access");

    upgradeUsageFixture(connection);
    for (const operationId of [ids.usage, ids.usage2])
      journal.append({
        aggregate: { aggregateType: "code-operation", aggregateId: operationId },
        expectedVersion: 2,
        events: [event(operationId, 3, { kind: "operation-state", state: "interrupted" })],
      });

    expect(readUsageRecord(connection, ids.usage)?.quality).toBe("unavailable");
    expect(
      connection.prepare("SELECT reconciliation_id FROM usage_unreported_guarded_turn").all(),
    ).toEqual([{ reconciliation_id: ids.usage }]);
    const service = new SpendCeilingService({
      connection,
      journal,
      clock: () => now,
      uuid: () => crypto.randomUUID(),
      threadExists: () => true,
      // An instance whose release keeps its usage reading unverified.
      notMeasuredProvider: (providerInstanceId, keptBelowFullAccess) =>
        keptBelowFullAccess
          ? { providerInstanceId: providerInstanceId as never, displayName: "Mistral Vibe" }
          : undefined,
    });
    service.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "thread.checkout", threadId: ids.aggregate as never },
      expectedVersion: 0 as never,
      policy: { tokenBudget: 1_000 },
      window: { kind: "lifetime" },
    });
    const admit = () =>
      service.admit({
        reservationId: crypto.randomUUID() as never,
        threadId: ids.aggregate,
        threadType: "thread.checkout",
        turnUpperBoundTokens: 100,
      });
    // The settled Full access turn was measured, so its missing report refuses.
    expect(admit()).toMatchObject({ status: "refused", refusal: { kind: "unknown-spend" } });
    connection
      .prepare("DELETE FROM usage_record_projection WHERE reconciliation_id = ?")
      .run(ids.usage2);
    // The settled guarded turn alone is left out.
    expect(admit()).toMatchObject({ status: "admitted" });
    connection.close();
  });

  it("keeps the rows OpenCode wrote with reasoning apart from output when the upgrade starts counting reasoning inside it", () => {
    const { connection } = openDatabase(BEFORE_FULL_ACCESS_COLUMN_DROPPED);
    const openCode = "63000000-0000-4000-8000-0000000000c1";
    connection
      .prepare(
        `INSERT INTO provider_instance_projection (
          instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
        ) VALUES (?, 1, 'opencode', 1, '{}', 1)`,
      )
      .run(openCode);
    const row = connection.prepare(
      `INSERT INTO usage_record_projection (
        reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
        request_shape, quality, input_tokens, output_tokens, reasoning_tokens,
        planned_input_tokens, variance_tokens, schema_version, attribution_json,
        observed_at, last_sequence, host_id
      ) VALUES (?, 'thread.text', ?, ?, 'model', 'chat-turn', 'exact', 10, 5, ?, 10, 0, 2, '[]', ?, 1, 'local')`,
    );
    row.run(ids.usage, ids.aggregate, openCode, 3, now);
    row.run(ids.usage2, ids.aggregate, openCode, null, now);
    row.run(ids.usage3, ids.aggregate, ids.provider, 3, now);

    upgradeUsageFixture(connection);

    expect(
      connection.prepare("SELECT reconciliation_id FROM usage_reasoning_outside_output").all(),
    ).toEqual([{ reconciliation_id: ids.usage }]);
    connection.close();
  });

  it("keeps a completed request without provider usage as unavailable, not zero", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal, {
      actualInputTokens: 0,
      actualOutputTokens: 0,
      plannedInputTokens: 50,
      varianceTokens: -50,
      providerReported: false,
    });
    const record = readUsageRecord(connection, ids.usage);
    expect(record?.quality).toBe("unavailable");
    expect(record?.inputTokens).toBe(0);
    expect(record?.outputTokens).toBe(0);
    connection.close();
  });

  it("records image-generation units in attribution_json without a schema bump", () => {
    const { connection, journal } = openDatabase();
    journal.append({
      aggregate: { aggregateType: "image-job", aggregateId: ids.aggregate },
      expectedVersion: 0,
      events: [
        pending("context.usage-reconciled@1", {
          reconciliation: {
            id: ids.usage,
            providerInstanceId: ids.provider,
            modelId: "gpt-image-2",
            requestShape: "image-generation",
            plannedInputTokens: 0,
            actualInputTokens: 0,
            actualOutputTokens: 0,
            varianceTokens: 0,
            observedAt: now,
            imageUnits: {
              count: 2,
              quality: "exact",
              size: "1024x1024",
              outputQuality: "high",
            },
          },
        }),
      ],
    });

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    expect(record!.requestShape).toBe("image-generation");
    expect(record!.attribution).toEqual([
      {
        category: "current-request",
        plannedTokens: 0,
        quality: "exact",
        imageCount: 2,
        imageSize: "1024x1024",
        imageQuality: "high",
      },
    ]);
  });

  it("stores the request cost and replays it after a journal rebuild", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal, { cost: { kind: "provider-recorded", usdMicros: 1_250_000 } });

    const record = readUsageRecord(connection, ids.usage);
    expect(record?.cost).toEqual({ kind: "provider-recorded", usdMicros: 1_250_000 });

    const projection = createPhase1RuntimeRegistries().projections.get("usage");
    if (projection === undefined) throw new Error("Usage projection is missing");
    rebuildProjection({ connection, journal, projection, clock: () => now });
    const replayed = readUsageRecord(connection, ids.usage);
    expect(replayed?.cost).toEqual({ kind: "provider-recorded", usdMicros: 1_250_000 });
  });

  it("keeps a record without cost unpriced rather than free", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const record = readUsageRecord(connection, ids.usage);
    expect(record?.cost).toBeUndefined();
  });

  it("builds a usage record from a full context event cycle", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    expect(record!.reconciliationId).toBe(ids.usage);
    expect(record!.providerInstanceId).toBe(ids.provider);
    expect(record!.modelId).toBe("gpt-4o");
    expect(record!.requestShape).toBe("chat-turn");
    expect(record!.inputTokens).toBe(50);
    expect(record!.outputTokens).toBe(25);
    expect(record!.plannedInputTokens).toBe(50);
    expect(record!.varianceTokens).toBe(0);
    expect(record!.quality).toBe("exact");
    expect(record!.subject.aggregateType).toBe("thread.text");
    expect("aggregateId" in record!.subject).toBe(true);
    expect((record!.subject as { readonly aggregateId: string }).aggregateId).toBe(ids.aggregate);
  });

  it("projects authoritative advanced dimensions and keeps missing dimensions unknown", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal, {
      reasoningTokens: 11,
      cacheReadInputTokens: 7,
      cacheWriteInputTokens: 2,
      providerExecutionDurationMs: 840,
    });

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toMatchObject({
      reasoningTokens: 11,
      cacheReadInputTokens: 7,
      cacheWriteInputTokens: 2,
      providerExecutionDurationMs: 840,
    });

    const { connection: unknownConnection, journal: unknownJournal } = openDatabase();
    appendFullUsageCycle(unknownJournal);
    const unknown = readUsageRecord(unknownConnection, ids.usage);
    expect(unknown?.reasoningTokens).toBeUndefined();
    expect(unknown?.cacheReadInputTokens).toBeUndefined();
    expect(unknown?.cacheWriteInputTokens).toBeUndefined();
    expect(unknown?.providerExecutionDurationMs).toBeUndefined();
  });

  it("classifies reconciled quality when variance is non-zero", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal, {
      actualInputTokens: 55,
      varianceTokens: 5,
    });

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    expect(record!.quality).toBe("reconciled");
    expect(record!.varianceTokens).toBe(5);
  });

  it("builds attribution from manifest entries", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    expect(record!.attribution).toHaveLength(1);
    expect(record!.attribution[0]).toEqual({
      category: "conversation",
      plannedTokens: 50,
      quality: "exact",
    });
  });

  it("does not include prompt bodies, file contents, or credentials in records", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    const json = JSON.stringify(record);
    expect(json).not.toContain("promptBody");
    expect(json).not.toContain("fileContents");
    expect(json).not.toContain("credentials");
    expect(json).not.toContain("providerHeaders");
    expect(json).not.toContain("accountId");
    expect(json).not.toContain("message-1");
  });

  it("returns undefined for unknown reconciliation id", () => {
    const { connection } = openDatabase();
    expect(readUsageRecord(connection, "00000000-0000-4000-8000-000000000099")).toBeUndefined();
  });
});

describe("queryUsageRecords", () => {
  it("returns all records with no filter", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records, hasMore } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    expect(records).toHaveLength(1);
    expect(hasMore).toBe(false);
  });

  it("filters by provider instance id", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records } = queryUsageRecords(
      connection,
      { providerInstanceId: ids.provider },
      100,
      0,
      unfiledScope,
    );
    expect(records).toHaveLength(1);

    const { records: noRecords } = queryUsageRecords(
      connection,
      { providerInstanceId: "00000000-0000-4000-8000-000000000099" },
      100,
      0,
      unfiledScope,
    );
    expect(noRecords).toHaveLength(0);
  });

  it("filters by quality", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records: exactRecords } = queryUsageRecords(
      connection,
      { quality: "exact" },
      100,
      0,
      unfiledScope,
    );
    expect(exactRecords).toHaveLength(1);

    const { records: staleRecords } = queryUsageRecords(
      connection,
      { quality: "stale" },
      100,
      0,
      unfiledScope,
    );
    expect(staleRecords).toHaveLength(0);
  });

  it("filters by subject", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records } = queryUsageRecords(
      connection,
      { subjectAggregateType: "thread.text", subjectAggregateId: ids.aggregate },
      100,
      0,
      unfiledScope,
    );
    expect(records).toHaveLength(1);
  });

  it("respects limit and reports hasMore", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records, hasMore } = queryUsageRecords(connection, {}, 0, 0, unfiledScope);
    expect(records).toHaveLength(0);
    expect(hasMore).toBe(true);
  });

  it("paginates with afterSequence", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records: all } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    expect(all).toHaveLength(1);

    const { records: afterAll } = queryUsageRecords(connection, {}, 100, 999, unfiledScope);
    expect(afterAll).toHaveLength(0);
  });
});

describe("readAllUsageRecords", () => {
  it("returns all records ordered by sequence", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const records = readAllUsageRecords(connection);
    expect(records).toHaveLength(1);
    expect(records[0]!.reconciliationId).toBe(ids.usage);
  });
});

describe("usage projection rebuild", () => {
  it("rebuilds usage records from journal replay", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const runtime = createPhase1RuntimeRegistries();
    const usageProjection = runtime.projections.get("usage");
    expect(usageProjection).toBeDefined();

    rebuildProjection({
      connection,
      journal,
      projection: usageProjection!,
      clock: () => now,
    });

    const record = readUsageRecord(connection, ids.usage);
    expect(record).toBeDefined();
    expect(record!.quality).toBe("exact");
    expect(record!.inputTokens).toBe(50);
  });
});

describe("usage project scope", () => {
  const scopeIds = {
    project: "63000000-0000-4000-8000-000000000010",
    otherProject: "63000000-0000-4000-8000-000000000011",
    folderThread: "63000000-0000-4000-8000-000000000012",
    workUsage: "63000000-0000-4000-8000-000000000014",
  } as const;

  function seedUsageRow(
    connection: SqliteConnection,
    input: {
      readonly reconciliationId: string;
      readonly subjectType: string;
      readonly subjectId: string | null;
      readonly sequence: number;
    },
  ): void {
    connection
      .prepare(`
        INSERT INTO usage_record_projection (
          reconciliation_id, subject_type, subject_id, provider_instance_id,
          model_id, request_shape, quality, input_tokens, output_tokens,
          planned_input_tokens, variance_tokens, schema_version,
          attribution_json, observed_at, last_sequence, host_id
        ) VALUES (?, ?, ?, ?, 'gpt-4o', 'chat-turn', 'exact', 100, 50, 95, 5, ?, '[]', ?, ?, 'local')
      `)
      .run(
        input.reconciliationId,
        input.subjectType,
        input.subjectId,
        ids.provider,
        USAGE_PROJECTION_SCHEMA_VERSION,
        now,
        input.sequence,
      );
  }

  /** Appends the authoritative `thread.created@1` the host records. */
  function seedFolderThread(journal: Journal, threadId: string, projectId: string): void {
    journal.append({
      aggregate: { aggregateType: "thread.folder", aggregateId: threadId },
      expectedVersion: 0,
      events: [
        pending("thread.created@1", {
          kind: "thread-created",
          thread: {
            id: threadId,
            projectId,
            title: "Work thread",
            lifecycle: "active",
            providerInstanceId: ids.provider,
            modelId: "gpt-4o",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        }),
      ],
    });
  }

  function subjectIds(connection: SqliteConnection, scope: UsageProjectScope): Array<string> {
    return queryUsageRecords(connection, {}, 100, 0, scope).records.map((record) =>
      "aggregateId" in record.subject ? String(record.subject.aggregateId) : "de-linked",
    );
  }

  it("keeps a Project's Work usage out of an unfiled window", () => {
    const { connection, journal } = openDatabase();
    seedFolderThread(journal, scopeIds.folderThread, scopeIds.project);
    seedUsageRow(connection, {
      reconciliationId: scopeIds.workUsage,
      subjectType: "thread.folder",
      subjectId: scopeIds.folderThread,
      sequence: 10,
    });

    expect(subjectIds(connection, unfiledScope)).toEqual([]);
  });

  it("reads a Project's own Work usage in that Project's window", () => {
    const { connection, journal } = openDatabase();
    seedFolderThread(journal, scopeIds.folderThread, scopeIds.project);
    seedUsageRow(connection, {
      reconciliationId: scopeIds.workUsage,
      subjectType: "thread.folder",
      subjectId: scopeIds.folderThread,
      sequence: 10,
    });

    expect(subjectIds(connection, { kind: "projects", projectIds: [scopeIds.project] })).toEqual([
      scopeIds.folderThread,
    ]);
    expect(
      subjectIds(connection, { kind: "projects", projectIds: [scopeIds.otherProject] }),
    ).toEqual([]);
  });

  it("partitions the ledger so no row is visible to both scopes or to neither", () => {
    const { connection, journal } = openDatabase();
    seedFolderThread(journal, scopeIds.folderThread, scopeIds.project);
    seedUsageRow(connection, {
      reconciliationId: scopeIds.workUsage,
      subjectType: "thread.folder",
      subjectId: scopeIds.folderThread,
      sequence: 10,
    });
    seedUsageRow(connection, {
      reconciliationId: ids.usage,
      subjectType: "context-ledger",
      subjectId: ids.aggregate,
      sequence: 12,
    });

    const unfiled = subjectIds(connection, unfiledScope);
    const filed = subjectIds(connection, { kind: "projects", projectIds: [scopeIds.project] });

    expect(unfiled.filter((subject) => filed.includes(subject))).toEqual([]);
    expect([...unfiled, ...filed].sort()).toEqual([scopeIds.folderThread, ids.aggregate].sort());
    // The host's own person reads both halves.
    expect(subjectIds(connection, { kind: "host" }).sort()).toEqual([...unfiled, ...filed].sort());
  });

  it("places a child run's usage in its parent thread's Project and nowhere else", () => {
    const { connection, journal } = openDatabase();
    const childRun = "63000000-0000-4000-8000-000000000031";
    const unfiledChild = "63000000-0000-4000-8000-000000000032";
    seedFolderThread(journal, scopeIds.folderThread, scopeIds.project);
    seedChildRunRequest(connection, childRun, scopeIds.folderThread, "work");
    // A child of a thread the host cannot place in any Project.
    seedChildRunRequest(connection, unfiledChild, ids.aggregate, "chat");
    seedUsageRow(connection, {
      reconciliationId: "63000000-0000-4000-8000-000000000033",
      subjectType: "agent-run",
      subjectId: childRun,
      sequence: 10,
    });
    seedUsageRow(connection, {
      reconciliationId: "63000000-0000-4000-8000-000000000034",
      subjectType: "agent-run",
      subjectId: unfiledChild,
      sequence: 11,
    });

    expect(subjectIds(connection, { kind: "projects", projectIds: [scopeIds.project] })).toEqual([
      childRun,
    ]);
    expect(
      subjectIds(connection, { kind: "projects", projectIds: [scopeIds.otherProject] }),
    ).toEqual([]);
    expect(subjectIds(connection, unfiledScope)).toEqual([unfiledChild]);
  });

  it("places a de-linked row with the unfiled usage and in no Project's usage", () => {
    const { connection, journal } = openDatabase();
    seedFolderThread(journal, scopeIds.folderThread, scopeIds.project);
    seedUsageRow(connection, {
      reconciliationId: scopeIds.workUsage,
      subjectType: "thread.folder",
      subjectId: scopeIds.folderThread,
      sequence: 10,
    });
    for (const [index, subjectType] of [
      "thread.text",
      "thread.checkout",
      "thread.folder",
    ].entries()) {
      seedUsageRow(connection, {
        reconciliationId: `63000000-0000-4000-8000-0000000000${20 + index}`,
        subjectType,
        subjectId: null,
        sequence: 20 + index,
      });
    }

    // A de-linked row has no Project to place it in, so it is unfiled, and the
    // two scopes still partition the ledger with no row in both or neither.
    const unfiled = subjectIds(connection, unfiledScope);
    const filed = subjectIds(connection, { kind: "projects", projectIds: [scopeIds.project] });
    expect(unfiled).toEqual(["de-linked", "de-linked", "de-linked"]);
    expect(filed).toEqual([scopeIds.folderThread]);
    expect(readAllUsageRecords(connection)).toHaveLength(4);
  });
});

describe("queryUsageRecords filter gaps", () => {
  it("filters by request shape", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records } = queryUsageRecords(
      connection,
      { requestShape: "chat-turn" },
      100,
      0,
      unfiledScope,
    );
    expect(records).toHaveLength(1);

    const { records: none } = queryUsageRecords(
      connection,
      { requestShape: "other-shape" },
      100,
      0,
      unfiledScope,
    );
    expect(none).toHaveLength(0);
  });

  it("filters by mode derived from subject type", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records: chatRecords } = queryUsageRecords(
      connection,
      { mode: "chat" },
      100,
      0,
      unfiledScope,
    );
    expect(chatRecords).toHaveLength(1);

    const { records: codeRecords } = queryUsageRecords(
      connection,
      { mode: "code" },
      100,
      0,
      unfiledScope,
    );
    expect(codeRecords).toHaveLength(0);
  });

  it("filters by host id (local host boundary)", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records: localRecords } = queryUsageRecords(
      connection,
      { hostId: "local" },
      100,
      0,
      unfiledScope,
    );
    expect(localRecords).toHaveLength(1);

    const { records: remoteRecords } = queryUsageRecords(
      connection,
      { hostId: "remote-host" },
      100,
      0,
      unfiledScope,
    );
    expect(remoteRecords).toHaveLength(0);
  });

  it("filters by attribution category", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records } = queryUsageRecords(
      connection,
      { category: "conversation" },
      100,
      0,
      unfiledScope,
    );
    expect(records).toHaveLength(1);

    const { records: none } = queryUsageRecords(
      connection,
      { category: "tool-results" },
      100,
      0,
      unfiledScope,
    );
    expect(none).toHaveLength(0);
  });
});

describe("usage aggregation", () => {
  it("builds daily, weekly, cumulative, and top consumers from records", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);

    const { records } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    const aggregation = aggregateUsage(records);
    expect(aggregation.byDay).toHaveLength(1);
    expect(aggregation.byDay[0]!.inputTokens).toBe(50);
    expect(aggregation.byDay[0]!.exactCount).toBe(1);
    expect(aggregation.byWeek).toHaveLength(1);
    expect(aggregation.cumulative).toHaveLength(1);
    expect(aggregation.cumulative[0]!.cumulativeInputTokens).toBe(50);
    expect(aggregation.topConsumers).toHaveLength(1);
    expect(aggregation.topConsumers[0]!.subjectType).toBe("thread.text");
  });

  it("aggregates measured advanced dimensions without treating unknown as zero", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal, {
      reasoningTokens: 11,
      cacheReadInputTokens: 7,
      providerExecutionDurationMs: 840,
    });
    const { records } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    const aggregation = aggregateUsage(records);
    expect(aggregation.totals.totalReasoningTokens).toBe(11);
    expect(aggregation.totals.totalCacheReadInputTokens).toBe(7);
    expect(aggregation.totals.totalCacheWriteInputTokens).toBeUndefined();
    expect(aggregation.totals.totalProviderExecutionDurationMs).toBe(840);
  });
});

describe("usage retention and reset", () => {
  it("purges records older than a threshold", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);
    expect(countUsageRecords(connection)).toBe(1);

    const purged = purgeUsageOlderThan(connection, "2026-07-25T00:00:00.000Z");
    expect(purged).toBe(1);
    expect(countUsageRecords(connection)).toBe(0);
  });

  it("resets all usage records and returns the purged count", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);
    const count = resetUsageProjection(connection);
    expect(count).toBe(1);
    expect(countUsageRecords(connection)).toBe(0);
  });
});

describe("usage audit log", () => {
  it("records reset, purge, and export audit events without sensitive content", () => {
    const { connection } = openDatabase();
    recordUsageAuditEvent(connection, {
      action: "reset",
      purgedCount: 2,
      details: { reason: "user-requested" },
      occurredAt: now,
    });
    recordUsageAuditEvent(connection, {
      action: "purge",
      purgedCount: 1,
      details: { olderThan: now },
      occurredAt: now,
    });
    recordUsageAuditEvent(connection, {
      action: "export",
      purgedCount: 0,
      details: { format: "csv" },
      occurredAt: now,
    });

    const events = readUsageAuditEvents(connection);
    expect(events).toHaveLength(3);
    expect(events[0]!.action).toBe("reset");
    expect(events[1]!.action).toBe("purge");
    expect(events[2]!.action).toBe("export");
    for (const event of events) {
      const json = event.details_json;
      for (const field of SENSITIVE_EXPORT_FIELDS) {
        expect(json).not.toContain(field);
      }
    }
  });
});

describe("usage export privacy", () => {
  it("CSV export contains only safe fields and no sensitive content", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);
    const { records } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    const csv = recordsToCsv(records);
    expect(csv).toContain("reconciliationId");
    expect(csv).toContain(ids.usage);
    for (const field of SENSITIVE_EXPORT_FIELDS) {
      expect(csv).not.toContain(field);
    }
    expect(csv).not.toContain("message-1");
  });

  it("JSON export contains only safe fields and no sensitive content", () => {
    const { connection, journal } = openDatabase();
    appendFullUsageCycle(journal);
    const { records } = queryUsageRecords(connection, {}, 100, 0, unfiledScope);
    const json = recordsToJson(records);
    const parsed = JSON.parse(json) as ReadonlyArray<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    const keys = Object.keys(parsed[0]!);
    for (const field of SENSITIVE_EXPORT_FIELDS) {
      expect(keys).not.toContain(field);
    }
  });
});
