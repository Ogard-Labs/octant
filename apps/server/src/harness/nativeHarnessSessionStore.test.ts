import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  EventActor,
  MAX_NATIVE_HARNESS_VIEW_ENTRIES,
  decodeNativeHarnessApproval,
  decodeNativeHarnessQuestion,
  decodeNativeHarnessSlotCandidate,
  decodeNativeHarnessTurnRecord,
  type NativeHarnessTurnRecord,
} from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { registerNativeHarnessEvents } from "./nativeHarnessEvents";
import { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";
import { NativeHarnessTurnObserver } from "./nativeHarnessTurnObserver";

const directories: string[] = [];
const now = "2026-10-06T12:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const threadId = "00000000-0000-4000-8000-000000000020";
const lead = decodeNativeHarnessSlotCandidate({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "frontier-large",
});
let counter = 0;
const uuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${(++counter).toString(16).padStart(12, "0")}`;

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true });
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-harness-session-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function storeOn(connection: SqliteConnection): NativeHarnessSessionStore {
  return new NativeHarnessSessionStore({
    journal: new Journal({
      connection,
      registry: registerNativeHarnessEvents(new EventRegistry()),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => now,
    }),
    uuid,
    actor,
    clock: () => now,
  });
}

function turn(
  sessionId: string,
  sequence: number,
  overrides: Record<string, unknown>,
): NativeHarnessTurnRecord {
  return decodeNativeHarnessTurnRecord({
    turnId: uuid(),
    sessionId,
    sequence,
    job: "lead",
    route: {
      kind: "primary",
      job: "lead",
      slotId: "default",
      candidate: lead,
      decidedAt: now,
      rejected: [],
    },
    toolCalls: 0,
    stopReason: "end-of-turn",
    usage: { inputTokens: 0, outputTokens: 0 },
    startedAt: "2026-10-06T12:00:00.000Z",
    endedAt: "2026-10-06T12:00:10.000Z",
    ...overrides,
  });
}

describe("native harness session totals", () => {
  it.each(["chat", "work", "code"] as const)(
    "restores a runtime provider's cut-off %s turn and forgets recovery after an explicit resume",
    (mode) => {
      const connection = openConnection();
      try {
        const sessions = storeOn(connection);
        const observer = new NativeHarnessTurnObserver({
          sessions,
          router: { resolve: () => ({ kind: "unroutable" }) as never },
          isHarnessProvider: () => false,
          resolveDriver: () => undefined,
          hostId: String(lead.hostId),
          scratchRoot: "/tmp",
          uuid,
          clock: () => now,
        });
        const scope = {
          threadId,
          mode,
          providerInstanceId: lead.providerInstanceId,
          modelId: lead.modelId,
        };
        observer.turnStarted(scope);
        expect(sessions.read(threadId)?.session.status).toBe("running");
        const restarted = storeOn(connection);
        expect(restarted.read(threadId)?.session.status).toBe("recovery-required");
        const identity = restarted.recoveryIdentity(threadId);
        expect(identity).toBeDefined();
        expect(storeOn(connection).recoveryIdentity(threadId)).toBe(identity);
        expect(restarted.resume(threadId)).toBe(true);
        expect(storeOn(connection).read(threadId)?.session.status).toBe("idle");
        expect(storeOn(connection).recoveryIdentity(threadId)).toBeUndefined();
        const next = new NativeHarnessTurnObserver({
          sessions: restarted,
          router: { resolve: () => ({ kind: "unroutable" }) as never },
          isHarnessProvider: () => false,
          resolveDriver: () => undefined,
          hostId: String(lead.hostId),
          scratchRoot: "/tmp",
          uuid,
          clock: () => now,
        });
        next.turnStarted(scope);
        expect(storeOn(connection).recoveryIdentity(threadId)).not.toBe(identity);
        next.turnEnded(scope);
        expect(storeOn(connection).read(threadId)?.session.status).toBe("idle");
      } finally {
        connection.close();
      }
    },
  );

  it("replays one interrupted turn when cancellation follows a completed response", async () => {
    const connection = openConnection();
    try {
      const sessions = storeOn(connection);
      const subject = new NativeHarnessTurnObserver({
        sessions,
        router: {
          resolve: () => ({
            kind: "unroutable",
            job: "advisor",
            rejected: [],
            decidedAt: now as never,
            slotId: "default" as never,
            reason: "slot-empty",
          }),
        },
        isHarnessProvider: () => true,
        resolveDriver: () => undefined,
        hostId: String(lead.hostId),
        scratchRoot: "/tmp",
        uuid,
        clock: () => now,
      });
      const scope = {
        threadId,
        mode: "code" as const,
        providerInstanceId: lead.providerInstanceId,
        modelId: lead.modelId,
      };
      const summary = {
        stopReason: "cancelled" as const,
        startedAt: now,
        endedAt: now,
        usage: { inputTokens: 47_418, outputTokens: 427, cacheReadInputTokens: 45_440 },
        metrics: { precision: "unavailable" as const, wallMs: 0 },
      };
      subject.turnStarted(scope);
      await subject.turnCompleted({
        ...scope,
        text: "Done",
        toolCalls: 4,
        turn: { ...summary, stopReason: "end-of-turn" },
      });
      subject.turnEnded(scope, summary);
      for (const store of [sessions, storeOn(connection)]) {
        const view = store.read(threadId);
        expect(view?.session.turnsRun).toBe(1);
        expect(view?.session.usage).toMatchObject(summary.usage);
        expect(view?.turns).toHaveLength(1);
        expect(view?.turns[0]).toMatchObject({ stopReason: "user-interrupt", toolCalls: 4 });
      }
    } finally {
      connection.close();
    }
  });

  it("rebuilds the same usage and timing totals after a restart", () => {
    const connection = openConnection();
    const live = storeOn(connection);
    const session = live.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead,
    });
    live.recordTurn(
      threadId,
      turn(session.id, 1, {
        usage: {
          inputTokens: 1_000,
          outputTokens: 100,
          cacheReadInputTokens: 800,
          reasoningTokens: 20,
        },
        metrics: {
          precision: "exact",
          wallMs: 10_000,
          timeToFirstTokenMs: 1_000,
          decodeOutputTokens: 100,
          decodeMs: 2_000,
          toolMs: 0,
          modelCalls: 1,
        },
      }),
    );
    live.recordTurn(
      threadId,
      turn(session.id, 2, {
        stopReason: "provider-failure",
        usage: { inputTokens: 500, outputTokens: 0 },
        metrics: { precision: "unavailable", wallMs: 3_000 },
      }),
    );

    const restarted = storeOn(connection);

    const expected = live.read(threadId)?.session;
    const replayed = restarted.read(threadId)?.session;
    expect({
      usage: replayed?.usage,
      metrics: replayed?.metrics,
      turns: replayed?.turnsRun,
    }).toEqual({ usage: expected?.usage, metrics: expected?.metrics, turns: expected?.turnsRun });
    expect(expected?.usage).toEqual({
      inputTokens: 1_500,
      outputTokens: 100,
      cacheReadInputTokens: 800,
      reasoningTokens: 20,
    });
    expect(expected?.metrics).toEqual({
      turns: 2,
      measuredTurns: 1,
      precision: "exact",
      decodeOutputTokens: 100,
      decodeMs: 2_000,
      toolMs: 0,
      timeToFirstTokenTotalMs: 1_000,
    });
  });

  it("keeps counting turns recorded before timing was kept without inventing timing for them", () => {
    const store = storeOn(openConnection());
    const session = store.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });

    store.recordTurn(
      threadId,
      turn(session.id, 1, { usage: { inputTokens: 10, outputTokens: 2 } }),
    );

    const read = store.read(threadId)?.session;
    expect(read?.turnsRun).toBe(1);
    expect(read?.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
    expect(read?.metrics).toBeUndefined();
  });
});

describe("native harness task list", () => {
  const items = [
    { title: "Read the spec", status: "done" },
    { title: "Write the fix", status: "in-progress" },
    { title: "Run the checks", status: "pending" },
  ] as const;

  it("keeps in-progress and done items across a restart", () => {
    const connection = openConnection();
    const live = storeOn(connection);
    live.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });
    expect(live.replaceTasks(threadId, items)).toBe("recorded");
    expect(live.read(threadId)?.tasks).toEqual(items);

    const restarted = storeOn(connection);
    expect(restarted.read(threadId)?.tasks).toEqual(items);
    restarted.replaceTasks(threadId, [{ title: "Ship it", status: "pending" }]);
    expect(storeOn(connection).read(threadId)?.tasks).toEqual([
      { title: "Ship it", status: "pending" },
    ]);
  });

  it("adds no frame when the list is written again unchanged", () => {
    const connection = openConnection();
    const live = storeOn(connection);
    live.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });
    live.replaceTasks(threadId, items);
    live.replaceTasks(threadId, items);
    const row = connection
      .prepare(
        "SELECT COUNT(*) AS n FROM event_journal WHERE event_name = 'native-harness-tasks-replaced@1'",
      )
      .get() as { n: number };
    expect(row.n).toBe(1);
  });

  it("refuses a thread that has no harness session", () => {
    expect(storeOn(openConnection()).replaceTasks(threadId, items)).toBe("no-session");
  });
});

describe("waiting asks in a long session", () => {
  const question = (id: string) =>
    decodeNativeHarnessQuestion({
      id,
      prompt: "Which branch?",
      options: [],
      status: "pending",
      askedAt: now,
    });

  it("counts answered questions and reviewed approvals only for the turn that asked", () => {
    const live = storeOn(openConnection());
    live.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });
    expect(live.hostRequestedInput(threadId)).toBeUndefined();
    live.markRunning(threadId);
    const ask = question(uuid());
    live.askQuestion(threadId, ask);
    live.settleQuestion(threadId, ask.id, { status: "answered", answer: "main" });
    expect(live.hostRequestedInput(threadId)).toBe(true);
    live.settleTurn(threadId);
    live.markRunning(threadId);
    expect(live.hostRequestedInput(threadId)).toBe(false);
    live.askApproval(
      threadId,
      decodeNativeHarnessApproval({
        id: uuid(),
        toolName: "bash",
        summary: "Run tests",
        approvalClass: "terminal",
        status: "approved",
        askedAt: now,
        settledAt: now,
      }),
    );
    expect(live.hostRequestedInput(threadId)).toBe(true);
  });

  it("keeps a waiting question answerable after more asks than the history holds", () => {
    const connection = openConnection();
    const live = storeOn(connection);
    live.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });
    const waiting = uuid();
    live.askQuestion(threadId, question(waiting));
    for (let index = 0; index < MAX_NATIVE_HARNESS_VIEW_ENTRIES + 10; index += 1) {
      const id = uuid();
      live.askQuestion(threadId, question(id));
      live.settleQuestion(threadId, id as never, { status: "cancelled" });
    }
    for (const store of [live, storeOn(connection)]) {
      const questions = store.read(threadId)?.questions ?? [];
      expect(questions.length).toBeLessThanOrEqual(MAX_NATIVE_HARNESS_VIEW_ENTRIES);
      expect(
        questions.filter((entry) => entry.status === "pending").map((entry) => entry.id),
      ).toEqual([waiting]);
    }
    expect(
      live.settleQuestion(threadId, waiting as never, { status: "answered", answer: "main" }),
    ).not.toBe("question-not-found");
  });

  it("shows the oldest waiting questions first when more wait than the view holds", () => {
    const live = storeOn(openConnection());
    live.ensure({ threadId, mode: "code", leadSlotId: "default" as never, lead });
    const ids = Array.from({ length: MAX_NATIVE_HARNESS_VIEW_ENTRIES + 5 }, () => uuid());
    for (const id of ids) live.askQuestion(threadId, question(id));
    expect(live.read(threadId)?.questions.map((entry) => entry.id)).toEqual(
      ids.slice(0, MAX_NATIVE_HARNESS_VIEW_ENTRIES),
    );
    live.settleQuestion(threadId, ids[0] as never, { status: "cancelled" });
    const shown =
      live.read(threadId)?.questions.filter((entry) => entry.status === "pending") ?? [];
    expect(shown.at(-1)?.id).toBe(ids[MAX_NATIVE_HARNESS_VIEW_ENTRIES]);
  });
});
