import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TOOL_EFFECT_AGGREGATE_TYPE, TOOL_EFFECT_EVENT_NAMES } from "@octant/contracts";
import { createNativeHarnessGoalPort } from "../harness/nativeHarnessGoal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { GoalService, GoalServiceError } from "./goalService";
import { JournalGoalStore, THREAD_GOAL_AGGREGATE_TYPE } from "./journalGoalStore";

const now = "2026-08-15T09:00:00.000Z";
const directories: Array<string> = [];
const connections: Array<SqliteConnection> = [];

const ids = {
  goal: "3f000000-0000-4000-8000-000000000001",
  revision: "3f000000-0000-4000-8000-000000000002",
  nextRevision: "3f000000-0000-4000-8000-000000000003",
  thread: "3f000000-0000-4000-8000-000000000004",
  otherGoal: "3f000000-0000-4000-8000-000000000005",
  otherRevision: "3f000000-0000-4000-8000-000000000006",
  otherThread: "3f000000-0000-4000-8000-000000000007",
} as const;

afterEach(() => {
  for (const connection of connections.splice(0)) {
    try {
      connection.close();
    } catch {
      // Already closed by the test that exercised a restart.
    }
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function storePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-goal-store-"));
  directories.push(directory);
  return join(directory, "octant.sqlite3");
}

function openJournal(path: string): { readonly journal: Journal; readonly close: () => void } {
  const connection = openSqlite(path);
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  return {
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    }),
    close: () => connection.close(),
  };
}

async function seedGoals(service: GoalService): Promise<void> {
  await service.execute({
    kind: "create-thread-goal",
    threadId: ids.thread,
    expectedVersion: 0,
    goalId: ids.goal,
    revisionId: ids.revision,
    objective: "Make Goals durable",
    budget: { turnBudget: 4 },
  });
  await service.execute({
    kind: "revise-thread-goal",
    threadId: ids.thread,
    expectedVersion: 1,
    goalId: ids.goal,
    revisionId: ids.nextRevision,
    objective: "Make Goals durable across restart",
    budget: { turnBudget: 8 },
  });
  await service.execute({
    kind: "record-thread-goal-usage",
    threadId: ids.thread,
    expectedVersion: 2,
    goalId: ids.goal,
    deltaTokens: 120,
    deltaElapsedMs: 4_000,
    deltaTurns: 1,
  });
  await service.execute({
    kind: "create-thread-goal",
    threadId: ids.otherThread,
    expectedVersion: 0,
    goalId: ids.otherGoal,
    revisionId: ids.otherRevision,
    objective: "Second thread keeps its own Goal",
    budget: {},
  });
}

function append(
  journal: Journal,
  aggregateType: string,
  aggregateId: string,
  eventName: string,
  payload: unknown,
) {
  const aggregate = { aggregateType, aggregateId };
  return journal.append({
    aggregate,
    expectedVersion: journal.latestAggregateEvent(aggregate)?.aggregateVersion ?? 0,
    events: [
      {
        eventId: randomUUID(),
        eventName,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000876" },
        occurredAt: now,
        payload,
      },
    ],
  }).events;
}

async function codeGoal(journal: Journal) {
  append(journal, "thread.checkout", ids.thread, "thread.created@1", {
    kind: "thread-created",
    thread: {
      id: ids.thread,
      projectId: randomUUID(),
      bindingRevisionId: randomUUID(),
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: randomUUID(),
      title: "Parser",
      lifecycle: "active",
      providerInstanceId: randomUUID(),
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/parser",
        remoteName: "origin",
        proposedBaseRepository: "example/parser",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: now,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  });
  const store = new JournalGoalStore({ journal });
  const stopTracking = journal.subscribeCommitted(({ events }) => store.onCommittedEvents(events));
  const service = new GoalService({ store, clock: () => now });
  await service.execute({
    kind: "create-thread-goal",
    threadId: ids.thread,
    goalId: ids.goal,
    revisionId: ids.revision,
    expectedVersion: 0,
    objective: "Verify the parser",
    budget: {},
    criteria: [
      { text: "Tests pass", check: "test" },
      { text: "Reviewed" },
      { text: "Lint passes", check: "lint" },
    ],
  });
  return { service, stopTracking };
}

function pass(service: GoalService, criterionId: string, turnId?: string) {
  return service.execute({
    kind: "record-thread-goal-check",
    threadId: ids.thread,
    goalId: ids.goal,
    expectedVersion: service.read(ids.thread).goal?.version,
    criterionId,
    outcome: "met",
    evidence: {
      kind: criterionId === "c2" ? "user-confirmation" : "test",
      referenceId: randomUUID(),
      summary: "Passed",
      observedAt: now,
      ...(turnId === undefined ? {} : { turnId }),
    },
  });
}

function save(journal: Journal, threadId: string, state: string) {
  const id = randomUUID();
  return append(journal, "code-file", id, "thread.checkout.file-reference-updated@1", {
    kind: "file-reference-updated",
    file: {
      id,
      threadId,
      checkoutId: randomUUID(),
      relativePath: "parser.ts",
      digest: "a".repeat(64),
      byteLength: 12,
      state,
      version: 1,
      updatedAt: now,
    },
  });
}

describe("JournalGoalStore", () => {
  it("does not refresh a legacy pass when a later snapshot records a person's confirmation", async () => {
    const path = storePath();
    const first = openJournal(path);
    const { service, stopTracking } = await codeGoal(first.journal);
    // An older host retained all passing checks when writing the next snapshot.
    stopTracking();
    await pass(service, "c1");
    save(first.journal, ids.thread, "completed");
    const confirmed = await pass(service, "c2");
    expect(confirmed.goal.criteria?.map((item) => item.status)).toEqual(["met", "met", "unmet"]);
    first.close();

    const { journal } = openJournal(path);
    const store = new JournalGoalStore({ journal });
    const goals = new GoalService({ store, clock: () => now });
    const port = createNativeHarnessGoalPort({ goals, threadId: ids.thread, uuid: randomUUID });
    expect(port.read()?.criteria?.map((item) => item.status)).toEqual(["unmet", "met", "unmet"]);
    expect(port.read()?.criteria?.[1]).toEqual(confirmed.goal.criteria?.[1]);
    const check = async (criterionId: string) => {
      const criterion = port.read()?.criteria?.find((item) => item.id === criterionId);
      if (criterion?.check === undefined) throw new Error("Missing command");
      return port.recordCheck({
        criterionId,
        checked: {
          goalId: confirmed.goal.id,
          text: criterion.text,
          check: criterion.check,
          fileChangeSequence: port.codeFileChangeSequence(),
        },
        outcome: "met",
        evidence: {
          kind: "test",
          referenceId: randomUUID(),
          summary: "Passed",
          observedAt: confirmed.goal.createdAt,
        },
      });
    };
    expect(await check("c3")).toMatchObject({ status: "recorded", goal: { status: "active" } });
    expect(await check("c1")).toMatchObject({ status: "recorded", goal: { status: "complete" } });
  });

  it("retains newer passes when a legacy revision reorders criteria and leaves completed goals alone", async () => {
    const { journal } = openJournal(storePath());
    const { service, stopTracking } = await codeGoal(journal);
    stopTracking();
    await pass(service, "c1");
    save(journal, ids.thread, "completed");
    const newer = await pass(service, "c3");
    await service.execute({
      kind: "revise-thread-goal",
      threadId: ids.thread,
      goalId: ids.goal,
      revisionId: ids.nextRevision,
      expectedVersion: newer.goal.version,
      objective: newer.goal.objective,
      criteria: [
        { text: "Lint passes", check: "lint" },
        { text: "Reviewed" },
        { text: "Tests pass", check: "test" },
      ],
    });
    expect(
      new JournalGoalStore({ journal }).read(ids.thread).goal?.criteria?.map((item) => item.status),
    ).toEqual(["met", "unmet", "unmet"]);
    const confirmed = await pass(service, "c2");
    const finished = await service.execute({
      kind: "complete-thread-goal",
      threadId: ids.thread,
      goalId: ids.goal,
      expectedVersion: confirmed.goal.version,
    });
    expect(new JournalGoalStore({ journal }).read(ids.thread)).toEqual(finished);
  });

  it("uses the rerun's journal position when both passes have the same timestamp", async () => {
    const { journal } = openJournal(storePath());
    const { service, stopTracking } = await codeGoal(journal);
    stopTracking();
    await pass(service, "c1");
    const saved = save(journal, ids.thread, "completed");
    const rechecked = await pass(service, "c1");
    const rebuilt = new JournalGoalStore({ journal });
    const sequence = rebuilt.codeFileChangeSequence(ids.thread);
    rebuilt.onCommittedEvents(saved);
    expect(rebuilt.codeFileChangeSequence(ids.thread)).toBe(sequence);
    expect(rebuilt.read(ids.thread)).toEqual(rechecked);
  });

  it("withdraws only older automated passes after a save, live and after restart, without spending a goal version", async () => {
    const path = storePath();
    const first = openJournal(path);
    const { service } = await codeGoal(first.journal);
    await pass(service, "c1");
    const before = await pass(service, "c2");
    save(first.journal, ids.otherThread, "completed");
    save(first.journal, ids.thread, "failed");
    expect(service.read(ids.thread)).toEqual(before);
    expect(new JournalGoalStore({ journal: first.journal }).read(ids.thread)).toEqual(before);
    const saved = save(first.journal, ids.thread, "completed");
    const changed = service.read(ids.thread);
    expect(changed.goal?.version).toBe(before.goal.version);
    expect(changed.goal?.criteria?.map((item) => item.status)).toEqual(["unmet", "met", "unmet"]);
    first.close();

    const second = openJournal(path);
    const store = new JournalGoalStore({ journal: second.journal });
    expect(store.read(ids.thread)).toEqual(changed);
    const resumed = new GoalService({ store, clock: () => now });
    const last = await pass(resumed, "c3");
    const complete = { kind: "complete-thread-goal", threadId: ids.thread, goalId: ids.goal };
    await expect(
      resumed.execute({ ...complete, expectedVersion: last.goal.version }),
    ).rejects.toMatchObject({ category: "conflict" });
    const rechecked = await pass(resumed, "c1");
    store.onCommittedEvents(saved);
    expect(store.read(ids.thread)).toEqual(rechecked);
    const finished = await resumed.execute({
      ...complete,
      expectedVersion: rechecked.goal.version,
    });
    expect(finished.goal.status).toBe("complete");
    expect(new JournalGoalStore({ journal: second.journal }).read(ids.thread)).toEqual(finished);
  });

  it("distinguishes a turn summary from an actual later tool write in the same turn", async () => {
    const { journal } = openJournal(storePath());
    const { service } = await codeGoal(journal);
    const turnId = randomUUID();
    const call = { threadId: ids.thread, turnId, toolCallId: "write-1" };
    append(journal, TOOL_EFFECT_AGGREGATE_TYPE, turnId, TOOL_EFFECT_EVENT_NAMES.intended, {
      ...call,
      toolName: "edit",
      effect: "side-effecting",
      origin: "host",
    });
    await pass(service, "c1", randomUUID());
    await pass(service, "c3", turnId);
    append(journal, "code-operation", turnId, "thread.checkout.operation-event-recorded@1", {
      threadId: ids.thread,
      operationId: turnId,
      cursor: 1,
      occurredAt: now,
      event: {
        kind: "conversation-turn-changed-files",
        changedFiles: { files: [], total: 1, truncated: true },
      },
    });
    const summary = service.read(ids.thread);
    expect(summary.goal?.criteria?.map((item) => item.status)).toEqual(["unmet", "unmet", "met"]);
    expect(new JournalGoalStore({ journal }).read(ids.thread)).toEqual(summary);
    append(journal, TOOL_EFFECT_AGGREGATE_TYPE, turnId, TOOL_EFFECT_EVENT_NAMES.settled, {
      ...call,
      outcome: "succeeded",
    });
    const edited = service.read(ids.thread);
    expect(edited.goal?.criteria?.map((item) => item.status)).toEqual(["unmet", "unmet", "unmet"]);
    expect(new JournalGoalStore({ journal }).read(ids.thread)).toEqual(edited);
  });

  it("rebuilds the identical aggregate from the journal after a restart", async () => {
    const path = storePath();
    const first = openJournal(path);
    const before = new JournalGoalStore({ journal: first.journal });
    await seedGoals(new GoalService({ store: before, clock: () => now }));
    const beforeThread = before.read(ids.thread);
    const beforeOther = before.read(ids.otherThread);
    expect(beforeThread.goal?.version).toBe(3);
    expect(beforeThread.history).toHaveLength(2);
    first.close();

    const second = openJournal(path);
    const after = new JournalGoalStore({ journal: second.journal });

    expect(after.read(ids.thread)).toEqual(beforeThread);
    expect(after.read(ids.otherThread)).toEqual(beforeOther);
    expect(after.read("3f000000-0000-4000-8000-0000000000ff")).toEqual({ goal: null, history: [] });
  });

  it("keeps commanding the rebuilt Goal without reusing a spent version", async () => {
    const path = storePath();
    const first = openJournal(path);
    await seedGoals(
      new GoalService({
        store: new JournalGoalStore({ journal: first.journal }),
        clock: () => now,
      }),
    );
    first.close();

    const second = openJournal(path);
    const service = new GoalService({
      store: new JournalGoalStore({ journal: second.journal }),
      clock: () => now,
    });

    await expect(
      service.execute({
        kind: "pause-thread-goal",
        threadId: ids.thread,
        expectedVersion: 1,
        goalId: ids.goal,
      }),
    ).rejects.toMatchObject({ category: "stale" });

    const paused = await service.execute({
      kind: "pause-thread-goal",
      threadId: ids.thread,
      expectedVersion: 3,
      goalId: ids.goal,
    });
    expect(paused.goal.status).toBe("paused");
    expect(paused.goal.version).toBe(4);
  });

  it("replays idempotently so a rebuilt store never doubles history", async () => {
    const path = storePath();
    const opened = openJournal(path);
    const store = new JournalGoalStore({ journal: opened.journal });
    await seedGoals(new GoalService({ store, clock: () => now }));

    const rebuiltOnce = new JournalGoalStore({ journal: opened.journal });
    const rebuiltTwice = new JournalGoalStore({ journal: opened.journal });

    expect(rebuiltOnce.read(ids.thread)).toEqual(store.read(ids.thread));
    expect(rebuiltTwice.read(ids.thread)).toEqual(rebuiltOnce.read(ids.thread));
  });

  it("reports a moved journal head as stale instead of overwriting it", async () => {
    const path = storePath();
    const opened = openJournal(path);
    const store = new JournalGoalStore({ journal: opened.journal });
    const service = new GoalService({ store, clock: () => now });
    const created = await service.execute({
      kind: "create-thread-goal",
      threadId: ids.thread,
      expectedVersion: 0,
      goalId: ids.goal,
      revisionId: ids.revision,
      objective: "Concurrency stays optimistic",
      budget: {},
    });

    // A second writer advances the durable head under the in-memory view.
    opened.journal.append({
      aggregate: { aggregateType: THREAD_GOAL_AGGREGATE_TYPE, aggregateId: ids.thread },
      expectedVersion: 1,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.goal-updated@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000876" },
          occurredAt: now,
          payload: {
            goal: { ...created.goal, status: "paused", version: 2 },
            history: created.history,
          },
        },
      ],
    });

    await expect(
      service.execute({
        kind: "pause-thread-goal",
        threadId: ids.thread,
        expectedVersion: 1,
        goalId: ids.goal,
      }),
    ).rejects.toMatchObject({ name: "GoalServiceError", category: "stale" });
  });

  it("fails closed and retains the last durable Goal when the journal write fails", async () => {
    const path = storePath();
    const opened = openJournal(path);
    let failAppend = false;
    const store = new JournalGoalStore({
      journal: {
        append: (input, options) => {
          if (failAppend) throw new Error("journal unavailable");
          return opened.journal.append(input, options);
        },
        replayAggregateType: (cursor) => opened.journal.replayAggregateType(cursor),
        replayAggregateTypeForThread: (cursor) =>
          opened.journal.replayAggregateTypeForThread(cursor),
        latestAggregateEvent: (input) => opened.journal.latestAggregateEvent(input),
      },
    });
    const service = new GoalService({ store, clock: () => now });
    const created = await service.execute({
      kind: "create-thread-goal",
      threadId: ids.thread,
      expectedVersion: 0,
      goalId: ids.goal,
      revisionId: ids.revision,
      objective: "Never drop a Goal",
      budget: {},
    });

    failAppend = true;
    await expect(
      service.execute({
        kind: "pause-thread-goal",
        threadId: ids.thread,
        expectedVersion: 1,
        goalId: ids.goal,
      }),
    ).rejects.toBeInstanceOf(GoalServiceError);

    expect(store.read(ids.thread).goal).toEqual(created.goal);
    failAppend = false;
    expect(new JournalGoalStore({ journal: opened.journal }).read(ids.thread).goal).toEqual(
      created.goal,
    );
  });
});
