import type { ThreadRoute } from "@octant/contracts/thread-route";
import { readThread } from "./threadProjection";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeThreadWithoutFolder,
  decodeThreadId,
  decodeFolderlessTurnId,
  type FolderlessSettings,
  type ThreadWithoutFolder,
} from "@octant/contracts";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_RESULT_STEERED,
  AGENT_RESULT_STEERING_AGGREGATE_TYPE,
} from "../agentRun/agentResultSteeredRecord";
import { journalHelperQuestionSteered } from "../agentRun/helperQuestionSteeredRecord";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import { flushDerivedViews, Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { refreshPlannerStatistics } from "./plannerStatistics";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { searchThreads } from "./threadSearchProjection";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readFolderlessThreadBootstrapThreads,
  readFolderlessContent,
  readFolderlessSettings,
  readThreadWithoutFolder,
  readThreadsWithoutFolder,
  readFolderlessThreadView,
  readFolderlessThreadWindow,
  FOLDERLESS_THREAD_WINDOW_BYTES,
  FOLDERLESS_TURN_ORDER_SQL,
  readArchivedThreadsWithoutFolder,
  readFolderlessThreadNavigation,
  readPendingFolderlessPurges,
  readThreadFollowUp,
  readThreadWorkList,
  searchFolderlessThreads,
  searchFolderlessTranscript,
  purgeThreadContent,
  writeFolderlessContent,
} from "./folderlessThreadProjection";

const directories: Array<string> = [];
const now = "2026-07-19T12:00:00.000Z";
const ids = {
  actor: "82000000-0000-4000-8000-000000000001",
  correlation: "82000000-0000-4000-8000-000000000002",
  provider: "82000000-0000-4000-8000-000000000003",
  thread: "82000000-0000-4000-8000-000000000010",
  threadB: "82000000-0000-4000-8000-000000000011",
  turn: "82000000-0000-4000-8000-000000000020",
  attempt: "82000000-0000-4000-8000-000000000021",
  retryAttempt: "82000000-0000-4000-8000-000000000022",
  content: "82000000-0000-4000-8000-000000000030",
  manifest: "82000000-0000-4000-8000-000000000040",
  session: "82000000-0000-4000-8000-000000000041",
  workItem: "82000000-0000-4000-8000-000000000050",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-chat-projection-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function folderlessThreadRuntime() {
  const runtime = createPhase1RuntimeRegistries();
  const projection = runtime.projections.get("chat");
  if (projection === undefined) throw new Error("chat projection must be registered");
  return { runtime, projection };
}

function journal(connection: SqliteConnection) {
  const { runtime } = folderlessThreadRuntime();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
}

function pending(eventName: string, payload: unknown, eventId = crypto.randomUUID()) {
  return {
    eventId,
    eventName,
    eventVersion: 1,
    correlationId: ids.correlation,
    actor: { kind: "system" as const, actorId: ids.actor },
    occurredAt: now,
    payload,
  };
}

function thread(overrides: Record<string, unknown> = {}): ThreadWithoutFolder {
  return decodeThreadWithoutFolder({
    id: ids.thread,
    title: "Provider-neutral Chat",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm, direct, and useful.",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function settings(overrides: Partial<FolderlessSettings> = {}): FolderlessSettings {
  return {
    defaultProviderInstanceId: ids.provider,
    defaultModelId: "model-a",
    defaultResearchEnabled: false,
    defaultResearchRouting: "automatic",
    defaultPersonalityInstructions: "Be calm.",
    version: 1,
    updatedAt: now,
    ...overrides,
  } as FolderlessSettings;
}

function digest(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

describe("Chat authority on replay", () => {
  const restricted = { toolsOff: true, restartContinuationOff: true };
  const pinned = { ...restricted, toolsOffEndpointDigest: digest("destination") };
  it.each([
    { before: restricted, after: {} },
    { before: {}, after: restricted },
    { before: restricted, after: pinned },
    { before: pinned, after: restricted },
    { before: pinned, after: { ...pinned, toolsOffEndpointDigest: digest("other") } },
    { before: restricted, after: { ...restricted, modelId: "another-model" } },
    { before: restricted, after: { ...restricted, providerInstanceId: ids.actor } },
  ])(
    "rejects changing the creation restriction or its endpoint in a later snapshot %#",
    ({ before, after }) => {
      const connection = openConnection();
      const store = journal(connection);
      const aggregate = { aggregateType: "thread.text", aggregateId: ids.thread };
      const created = thread(before);
      store.append({
        aggregate,
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
      });
      expect(() =>
        store.append({
          aggregate,
          expectedVersion: 1,
          events: [
            pending("thread.updated@1", {
              kind: "thread-updated",
              thread: thread({ ...after, version: 2 }),
            }),
          ],
        }),
      ).toThrow();
      expect(readThreadWithoutFolder(connection, created.id)).toEqual(created);
      connection.close();
    },
  );
});

it("projects Chat sidebar choices and only the parent identity of a branch", () => {
  const connection = openConnection();
  const store = journal(connection);
  const restricted = thread({ toolsOff: true, restartContinuationOff: true });
  const branch = thread({
    id: ids.threadB,
    autoSettle: "never",
    branchedFrom: {
      threadId: ids.actor,
      turnId: ids.turn,
      sourceVersion: 1,
      carriedTurnCount: 0,
      omittedAttachmentCount: 0,
      branchedAt: now,
    },
  });
  for (const created of [restricted, branch]) {
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: created.id },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
    });
  }
  const rows = readFolderlessThreadNavigation(connection);
  expect(rows.find((row) => row.id === restricted.id)).toMatchObject({
    toolsOff: true,
    restartContinuationOff: true,
  });
  const ordinary = readFolderlessThreadNavigation(connection, { excludeToolsOff: true });
  expect(ordinary).toHaveLength(1);
  expect(ordinary[0]?.autoSettle).toBe("never");
  expect(ordinary[0]?.branchedFrom).toEqual({ threadId: ids.actor });
  expect(ordinary[0]).not.toHaveProperty("personalityInstructions");
  connection.close();
});

describe("FolderlessThreadProjection at scale", () => {
  const seedThreads = (connection: SqliteConnection, from: number, to: number) => {
    const template = JSON.stringify(thread());
    connection
      .prepare(`
      WITH RECURSIVE rows(n) AS (SELECT ? UNION ALL SELECT n + 1 FROM rows WHERE n < ?),
        keyed(n, id, stamp) AS (
          SELECT n, '82100000-0000-4000-8000-' || printf('%012d', n),
            strftime('%Y-%m-%dT%H:%M:%fZ', 1784000000 + n, 'unixepoch') FROM rows)
      INSERT INTO thread_projection
        (stream, thread_id, project_id, lifecycle, schema_version, thread_json, aggregate_version, updated_at, last_sequence)
      SELECT 'thread.text', id, NULL, 'active', 1,
        json_set(?, '$.id', id, '$.updatedAt', stamp), 1, stamp, n FROM keyed
    `)
      .run(from, to, template);
    connection
      .prepare(`
      WITH RECURSIVE rows(n) AS (SELECT ? UNION ALL SELECT n + 1 FROM rows WHERE n < ?)
      INSERT INTO text_turn_projection
        (turn_id, thread_id, sequence, schema_version, turn_json, aggregate_version, created_at, last_sequence)
      SELECT 'turn-' || n, '82100000-0000-4000-8000-' || printf('%012d', n), 1, 1, '{}', 1, ?, n FROM rows
    `)
      .run(from, to, now);
    connection
      .prepare(`
      WITH RECURSIVE rows(n) AS (SELECT ? UNION ALL SELECT n + 1 FROM rows WHERE n < ?)
      INSERT INTO text_attempt_projection
        (attempt_id, turn_id, thread_id, schema_version, attempt_json, aggregate_version, last_sequence)
      SELECT 'attempt-' || n, 'turn-' || n, '82100000-0000-4000-8000-' || printf('%012d', n), 1,
        '{"outcome":"completed"}', 1, n FROM rows
    `)
      .run(from, to);
  };

  const gatheredRows = (connection: SqliteConnection, table: string) =>
    Number(
      String(
        (
          connection.prepare("SELECT stat FROM sqlite_stat1 WHERE tbl = ? LIMIT 1").get(table) as
            | { readonly stat: string }
            | undefined
        )?.stat,
      ).split(" ")[0],
    );

  it("reads one thread's row past the 1,000 the listing keeps, the same row the full read gives", () => {
    const connection = openConnection();
    seedThreads(connection, 1, 1_200);
    const oldest = "82100000-0000-4000-8000-000000000001";
    const full = readFolderlessThreadNavigation(connection);

    const single = readFolderlessThreadNavigation(connection, { threadIds: [oldest] });

    expect(full.findIndex((row) => String(row.id) === oldest)).toBeGreaterThanOrEqual(1_000);
    expect(single).toEqual(full.filter((row) => String(row.id) === oldest));
    expect(single).toHaveLength(1);
  });

  it("replaces statistics gathered at 100 threads with the grown store's once the host refreshes, and still lists every thread quickly", () => {
    const connection = openConnection();
    seedThreads(connection, 1, 100);
    refreshPlannerStatistics(connection, { initial: true });
    expect(gatheredRows(connection, "thread_projection")).toBe(100);
    seedThreads(connection, 101, 6_000);
    // A running host has served reads on this connection; optimize looks at
    // the tables those reads used.
    readFolderlessThreadNavigation(connection);

    refreshPlannerStatistics(connection, { initial: false });
    const startedAt = performance.now();
    const rows = readFolderlessThreadNavigation(connection);
    const elapsedMs = performance.now() - startedAt;

    expect(gatheredRows(connection, "thread_projection")).toBe(6_000);
    expect(rows).toHaveLength(6_000);
    // A smoke, not a benchmark: stale statistics took seconds on a real store,
    // and this full read of 6,000 rows took about 125 ms here. Wall time varies
    // by machine, so the proof of fresh statistics is the gathered row count
    // above; the 100 ms answer for a capped page waits for Chat navigation to
    // apply its limit in SQL.
    expect(elapsedMs).toBeLessThan(1_000);
  }, 60_000);
});

describe("FolderlessThreadProjection", () => {
  it("loads only settled active threads for the archive sweep", () => {
    const connection = openConnection();
    try {
      const store = journal(connection);
      const settled = thread({ completedAt: now });
      for (const created of [
        settled,
        thread({ id: ids.threadB }),
        thread({
          id: "82000000-0000-4000-8000-000000000013",
          lifecycle: "archived",
          completedAt: now,
        }),
      ]) {
        store.append({
          aggregate: { aggregateType: "thread.text", aggregateId: created.id },
          expectedVersion: 0,
          events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
        });
      }
      expect(readThreadsWithoutFolder(connection)).toHaveLength(3);
      expect(readThreadsWithoutFolder(connection, { settledOnly: true })).toEqual([settled]);
    } finally {
      connection.close();
    }
  });

  it("decodes only visible active threads at bootstrap and breaks update ties by id", () => {
    const connection = openConnection();
    const store = journal(connection);
    const hidden = thread({ id: "82000000-0000-4000-8000-000000000012" });
    const archived = thread({ id: "82000000-0000-4000-8000-000000000013", lifecycle: "archived" });
    const visible = [thread(), thread({ id: ids.threadB })];
    for (const created of [hidden, archived, ...visible.toReversed()]) {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: created.id },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
      });
    }
    // Decoding either excluded row would reject the entire answer.
    connection
      .prepare(
        "UPDATE thread_projection SET schema_version = 2 WHERE stream = 'thread.text' AND thread_id IN (?, ?)",
      )
      .run(hidden.id, archived.id);
    expect(readFolderlessThreadBootstrapThreads(connection, [hidden.id])).toEqual(visible);
    expect(() => readFolderlessThreadBootstrapThreads(connection, [])).toThrow(
      "unsupported thread projection schema version",
    );
    connection.close();
  });

  it("pages archived threads in the listing's order, each once, when they share an update time", () => {
    const connection = openConnection();
    const store = journal(connection);
    const archived = [0, 1, 2, 3, 4].map((n) =>
      thread({ id: `82000000-0000-4000-8000-0000000001${n}0`, lifecycle: "archived" }),
    );
    for (const created of [
      thread(),
      ...archived,
      thread({ id: ids.threadB, lifecycle: "deleted" }),
    ]) {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: created.id },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
      });
    }
    const idsOf = (rows: ReadonlyArray<ThreadWithoutFolder>) => rows.map((row) => String(row.id));

    const first = readArchivedThreadsWithoutFolder(connection, { limit: 2 });
    expect(idsOf(first)).toEqual(idsOf(archived.slice(0, 2)));
    const last = first.at(-1);
    if (last === undefined) throw new Error("the first page must hold rows");
    const rest = readArchivedThreadsWithoutFolder(connection, {
      before: { order: "activity", timestamp: last.updatedAt, id: String(last.id) },
      excludeIds: [String(archived[3]?.id)],
      limit: 10,
    });
    expect(idsOf(rest)).toEqual([String(archived[2]?.id), String(archived[4]?.id)]);
  });

  it("reads one Project's archived threads when asked", () => {
    const connection = openConnection();
    const store = journal(connection);
    const project = "82000000-0000-4000-8000-000000000090";
    const inProject = thread({ id: ids.thread, lifecycle: "archived", projectId: project });
    const elsewhere = thread({ id: ids.threadB, lifecycle: "archived" });
    for (const created of [inProject, elsewhere]) {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: created.id },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
      });
    }

    expect(
      readArchivedThreadsWithoutFolder(connection, { projectId: project, limit: 10 }).map((row) =>
        String(row.id),
      ),
    ).toEqual([ids.thread]);
    expect(readArchivedThreadsWithoutFolder(connection, { limit: 10 })).toHaveLength(2);
  });

  it("reads active navigation without scanning archived activity", () => {
    const connection = openConnection();
    const store = journal(connection);
    for (const created of [thread(), thread({ id: ids.threadB, lifecycle: "archived" })]) {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: created.id },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
      });
    }
    connection
      .prepare(`
      INSERT INTO text_turn_projection
        (turn_id, thread_id, sequence, schema_version, turn_json, aggregate_version, created_at, last_sequence)
      VALUES (?, ?, 1, 1, '{}', 1, ?, 3)
    `)
      .run(ids.turn, ids.threadB, now);
    connection.exec(`
      WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < 20000)
      INSERT INTO text_attempt_projection
        (attempt_id, turn_id, thread_id, schema_version, attempt_json, aggregate_version, last_sequence)
      SELECT 'archived-' || n, '${ids.turn}', '${ids.threadB}', 1,
        '{"outcome":"completed"}', 1, n + 3 FROM rows
    `);
    const navigationSql: string[] = [];
    const observed: SqliteConnection = {
      ...connection,
      prepare(sql) {
        navigationSql.push(sql);
        return connection.prepare(sql);
      },
    };
    const expected = [{ id: ids.thread, lastSequence: 1, executing: false, followUpOpen: false }];
    expect(readFolderlessThreadNavigation(observed)).toEqual([
      expect.objectContaining(expected[0]),
    ]);
    const query = navigationSql[0];
    if (query === undefined) throw new Error("navigation must query its projection");
    const plan = connection.prepare(`EXPLAIN QUERY PLAN ${query}`).all();
    // A metadata read must not visit the archived rows, irrespective of their count.
    // Check access paths rather than a machine-dependent wall-clock threshold.
    const historicalTables = [
      "text_turn_projection",
      "text_attempt_projection",
      "text_attachment_projection",
      "text_citation_projection",
      "thread_work_item_projection",
      "thread_follow_up_projection",
      "text_purge_projection",
      "text_turn_route_projection",
    ];
    for (const table of historicalTables) {
      expect(JSON.stringify(plan)).not.toMatch(new RegExp(`SCAN ${table}\\b`));
      expect(JSON.stringify(plan)).toContain(`SEARCH ${table}`);
    }
    connection
      .prepare(`
      INSERT INTO text_turn_projection
        (turn_id, thread_id, sequence, schema_version, turn_json, aggregate_version, created_at, last_sequence)
      VALUES ('active-turn', ?, 1, 1, '{}', 1, ?, 30000)
    `)
      .run(ids.thread, now);
    connection
      .prepare(`
      INSERT INTO text_attempt_projection
        (attempt_id, turn_id, thread_id, schema_version, attempt_json, aggregate_version, last_sequence)
      VALUES ('active-attempt', 'active-turn', ?, 1, '{"outcome":"streaming"}', 1, 30001)
    `)
      .run(ids.thread);
    expect(readFolderlessThreadNavigation(connection)).toEqual([
      expect.objectContaining({ id: ids.thread, lastSequence: 30001, executing: true }),
    ]);
    connection.exec(`UPDATE text_attempt_projection
      SET attempt_json = '{"outcome":"waiting"}', last_sequence = 30002
      WHERE attempt_id = 'active-attempt'`);
    expect(readFolderlessThreadNavigation(connection)).toEqual([
      expect.objectContaining({ id: ids.thread, lastSequence: 30002, executing: false }),
    ]);
    connection.close();
  });

  it("projects settings, threads, turns, and content reads", () => {
    const connection = openConnection();
    const store = journal(connection);
    const created = thread();
    const body = "hello world";
    const contentDigest = digest(body);

    store.append({
      aggregate: { aggregateType: "text-settings", aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID },
      expectedVersion: 0,
      events: [
        pending("text.settings-updated@1", {
          kind: "settings-updated",
          settings: settings(),
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [
        pending("thread.created@1", {
          kind: "thread-created",
          thread: created,
        }),
      ],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: contentDigest,
                byteLength: body.length,
              },
              attachmentIds: [],
              attempts: [
                {
                  id: ids.attempt,
                  turnId: ids.turn,
                  threadId: ids.thread,
                  providerInstanceId: ids.provider,
                  providerSessionId: ids.session,
                  modelId: "model-a",
                  contextManifestId: ids.manifest,
                  outcome: "completed",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body,
            digest: contentDigest,
            byteLength: body.length,
          });
        },
      },
    );

    expect(readFolderlessSettings(connection)?.settings.defaultModelId).toBe("model-a");
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))?.title).toBe(
      "Provider-neutral Chat",
    );
    expect(readThreadsWithoutFolder(connection)).toHaveLength(1);
    expect(readFolderlessThreadNavigation(connection)).toEqual([
      {
        id: decodeThreadId(ids.thread),
        title: "Provider-neutral Chat",
        providerInstanceId: ids.provider,
        updatedAt: now,
        lastSequence: expect.any(Number),
        followUpOpen: false,
        executing: false,
      },
    ]);
    expect(readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns).toHaveLength(1);
    expect(readFolderlessContent(connection, ids.content)).toMatchObject({
      body,
      role: "user",
      digest: contentDigest,
    });
    expect(searchFolderlessThreads(connection, "provider-neutral")).toHaveLength(1);

    expect(() =>
      writeFolderlessContent(connection, {
        contentId: ids.content,
        threadId: ids.thread,
        role: "user",
        body: "mutated body",
        digest: digest("mutated body"),
        byteLength: "mutated body".length,
      }),
    ).toThrow();
    expect(readFolderlessContent(connection, ids.content)?.body).toBe(body);

    connection
      .prepare(
        "UPDATE thread_projection SET schema_version = 2 WHERE stream = 'thread.text' AND thread_id = ?",
      )
      .run(ids.thread);
    expect(() => readThreadsWithoutFolder(connection)).toThrow(
      "unsupported thread projection schema version",
    );
    expect(() => searchFolderlessThreads(connection, "provider-neutral")).toThrow(
      "unsupported text projection schema version",
    );
    connection
      .prepare(
        "UPDATE thread_projection SET schema_version = 1 WHERE stream = 'thread.text' AND thread_id = ?",
      )
      .run(ids.thread);
    connection
      .prepare("UPDATE text_turn_projection SET schema_version = 2 WHERE turn_id = ?")
      .run(ids.turn);
    expect(() => readFolderlessThreadView(connection, decodeThreadId(ids.thread))).toThrow(
      "unsupported text projection schema version",
    );
    connection.close();
  });

  it("tracks pending purges and tombstones deleted threads without requiring purged bodies on rebuild", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const created = thread();
    const body = "purge me";
    const contentDigest = digest(body);

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: created })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: contentDigest,
                byteLength: body.length,
              },
              attachmentIds: [],
              attempts: [],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body,
            digest: contentDigest,
            byteLength: body.length,
          });
        },
      },
    );
    // A turn advanced the command version without replacing the snapshot.
    expect(readThread(connection, created.id)?.version).toBe(2);
    expect(readThreadWithoutFolder(connection, created.id)?.version).toBe(1);
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.deletion-requested@1", {
          kind: "deletion-requested",
          threadId: ids.thread,
          requestedAt: now,
        }),
      ],
    });
    connection
      .prepare(
        `
          INSERT INTO text_turn_route_projection (
            turn_id, thread_id, schema_version, decision_json, aggregate_version, decided_at, last_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(ids.turn, ids.thread, 1, "{}", 1, now, 1);

    expect(readPendingFolderlessPurges(connection)).toEqual([
      {
        threadId: decodeThreadId(ids.thread),
        requestedAt: now,
        lastSequence: 3,
      },
    ]);
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))?.lifecycle).toBe(
      "deleting",
    );

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 3,
      events: [
        pending("thread.text.deleted@1", {
          kind: "deleted",
          threadId: ids.thread,
          deletedAt: "2026-07-19T12:05:00.000Z",
        }),
      ],
    });

    expect(readFolderlessContent(connection, ids.content)).toBeUndefined();
    expect(
      connection
        .prepare("SELECT COUNT(*) AS count FROM text_turn_route_projection WHERE thread_id = ?")
        .get(ids.thread),
    ).toEqual({ count: 0 });
    expect(readThreadsWithoutFolder(connection)).toHaveLength(0);
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))?.lifecycle).toBe(
      "deleted",
    );
    expect(readPendingFolderlessPurges(connection)).toEqual([]);
    expect(
      connection
        .prepare(
          "SELECT state, requested_at, completed_at FROM text_purge_projection WHERE thread_id = ?",
        )
        .get(ids.thread),
    ).toEqual({
      state: "completed",
      requested_at: now,
      completed_at: "2026-07-19T12:05:00.000Z",
    });

    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))?.lifecycle).toBe(
      "deleted",
    );
    expect(readFolderlessContent(connection, ids.content)).toBeUndefined();
    expect(
      connection
        .prepare("SELECT COUNT(*) AS count FROM text_turn_route_projection WHERE thread_id = ?")
        .get(ids.thread),
    ).toEqual({ count: 0 });
    connection.close();
  });

  it("purges text_turn_route_projection rows when a thread is deleted", () => {
    const connection = openConnection();
    const store = journal(connection);

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });

    connection
      .prepare(
        `
          INSERT INTO text_turn_route_projection (
            turn_id, thread_id, schema_version, decision_json, aggregate_version, decided_at, last_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        ids.turn,
        ids.thread,
        1,
        JSON.stringify({
          threadId: ids.thread,
          turnId: ids.turn,
          decision: {
            kind: "waiting",
            request: {},
            mode: "chat",
            activeHostId: ids.provider,
            parentCandidate: {},
            eligibility: [],
            reason: "no-eligible-candidate",
            message: "none",
          },
          decidedAt: now,
        }),
        1,
        now,
        1,
      );

    const routeCount = () =>
      (
        connection
          .prepare("SELECT COUNT(*) AS count FROM text_turn_route_projection WHERE thread_id = ?")
          .get(ids.thread) as { readonly count: number }
      ).count;
    expect(routeCount()).toBe(1);

    purgeThreadContent(connection, ids.thread);

    expect(routeCount()).toBe(0);
    connection.close();
  });

  it("shows a child result steered into a running turn on that turn, through replay and a rebuild", () => {
    const connection = openConnection();
    const store = journal(connection);
    const { projection } = folderlessThreadRuntime();
    const runId = "82000000-0000-4000-8000-000000000060";
    const record = {
      kind: "agent-result-steered",
      threadId: ids.thread,
      turnKey: ids.turn,
      delivery: {
        kind: "agent-result",
        runId,
        runIds: [runId],
        runGenerations: [{ runId, generation: 1 }],
      },
      body: "A delegated subagent has finished.",
      steeredAt: now,
    };
    const steer = () =>
      store.append({
        aggregate: {
          aggregateType: AGENT_RESULT_STEERING_AGGREGATE_TYPE,
          aggregateId: crypto.randomUUID(),
        },
        expectedVersion: 0,
        events: [pending(AGENT_RESULT_STEERED, record)],
      });

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    const attempt = {
      id: ids.attempt,
      turnId: ids.turn,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      modelId: "model-a",
      contextManifestId: ids.manifest,
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: digest("delegate it"),
                byteLength: "delegate it".length,
              },
              attachmentIds: [],
              attempts: [attempt],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "delegate it",
            digest: digest("delegate it"),
            byteLength: "delegate it".length,
          });
        },
      },
    );
    steer();
    // The turn ends after the result entered it; the card stays.
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: { ...attempt, outcome: "completed" },
        }),
      ],
    });
    // The same delivery read again shows once.
    steer();

    const expected = [
      { delivery: record.delivery, body: record.body, steeredAt: record.steeredAt },
    ];
    expect(
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredResults,
    ).toEqual(expected);

    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredResults,
    ).toEqual(expected);
    connection.close();
  });

  it("shows a helper's question steered into a running turn, journaled through the host's own event registry", () => {
    const connection = openConnection();
    const store = journal(connection);
    const { projection } = folderlessThreadRuntime();
    const runId = "82000000-0000-4000-8000-000000000060";
    const requestId = "82000000-0000-4000-8000-000000000061";
    let next = 0;
    const steer = () =>
      journalHelperQuestionSteered(store, {
        threadId: ids.thread as never,
        turnKey: ids.turn,
        runId: runId as never,
        requestId,
        steeredAt: now,
        uuid: () => `82000000-0000-4000-8000-0000000001${String(next++).padStart(2, "0")}`,
        actorId: ids.actor,
      });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    const attempt = {
      id: ids.attempt,
      turnId: ids.turn,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      modelId: "model-a",
      contextManifestId: ids.manifest,
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: digest("delegate it"),
                byteLength: "delegate it".length,
              },
              attachmentIds: [],
              attempts: [attempt],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "delegate it",
            digest: digest("delegate it"),
            byteLength: "delegate it".length,
          });
        },
      },
    );
    steer();
    // The turn ends after the result entered it; the card stays.
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: { ...attempt, outcome: "completed" },
        }),
      ],
    });
    // The same delivery read again shows once.
    steer();

    const expected = [{ runId, requestId, steeredAt: now }];
    expect(
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredQuestions,
    ).toEqual(expected);

    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredQuestions,
    ).toEqual(expected);
    connection.close();
  });

  describe("a message the person steered into a running turn", () => {
    function seedRunningTurn(store: Journal) {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
      });
      store.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
          expectedVersion: 1,
          events: [
            pending("thread.text.turn-created@1", {
              kind: "turn-created",
              turn: {
                id: ids.turn,
                threadId: ids.thread,
                sequence: 1,
                userMessageRef: {
                  contentId: ids.content,
                  digest: digest("build it"),
                  byteLength: "build it".length,
                },
                attachmentIds: [],
                attempts: [
                  {
                    id: ids.attempt,
                    turnId: ids.turn,
                    threadId: ids.thread,
                    providerInstanceId: ids.provider,
                    providerSessionId: ids.session,
                    modelId: "model-a",
                    contextManifestId: ids.manifest,
                    outcome: "streaming",
                    responseRefs: [],
                    citationIds: [],
                    createdAt: now,
                    updatedAt: now,
                  },
                ],
                createdAt: now,
              },
            }),
          ],
        },
        {
          beforeEvents(inner) {
            writeFolderlessContent(inner, {
              contentId: ids.content,
              threadId: ids.thread,
              role: "user",
              body: "build it",
              digest: digest("build it"),
              byteLength: "build it".length,
            });
          },
        },
      );
    }
    let next = 0;
    const steer = (store: Journal, mode: ThreadRoute, messageId: string) =>
      journalThreadMessageSteered(store, {
        mode,
        threadId: ids.thread,
        turnKey: ids.turn,
        messageId,
        body: "Use staging.",
        steeredAt: now,
        uuid: () => `83000000-0000-4000-8000-0000000002${String(next++).padStart(2, "0")}`,
        actor: { kind: "local-user", actorId: ids.actor as never },
      });
    const messageId = "83000000-0000-4000-8000-000000000001";

    it("shows a message steered into a running folderless turn on that turn, once, across replay and rebuild", () => {
      const connection = openConnection();
      const store = journal(connection);
      const { projection } = folderlessThreadRuntime();
      seedRunningTurn(store);
      steer(store, "chat", messageId);
      steer(store, "chat", messageId);

      const expected = [{ messageId, body: "Use staging.", steeredAt: now }];
      expect(
        readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredMessages,
      ).toEqual(expected);

      rebuildProjection({ connection, journal: store, projection, clock: () => now });

      expect(
        readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredMessages,
      ).toEqual(expected);
      connection.close();
    });

    it("leaves folderless turns alone for a Work or Code steered message", () => {
      const connection = openConnection();
      const store = journal(connection);
      seedRunningTurn(store);
      steer(store, "work", messageId);
      steer(store, "code", "83000000-0000-4000-8000-000000000002");

      expect(
        readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.steeredMessages,
      ).toBeUndefined();
      connection.close();
    });
  });

  it("adds a retry attempt to the projected turn and thread view", () => {
    const connection = openConnection();
    const store = journal(connection);

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: digest("retry me"),
                byteLength: "retry me".length,
              },
              attachmentIds: [],
              attempts: [
                {
                  id: ids.attempt,
                  turnId: ids.turn,
                  threadId: ids.thread,
                  providerInstanceId: ids.provider,
                  providerSessionId: ids.session,
                  modelId: "model-a",
                  contextManifestId: ids.manifest,
                  outcome: "failed",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "retry me",
            digest: digest("retry me"),
            byteLength: "retry me".length,
          });
        },
      },
    );
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: {
            id: ids.retryAttempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: ids.provider,
            providerSessionId: "82000000-0000-4000-8000-000000000042",
            modelId: "model-a",
            contextManifestId: "82000000-0000-4000-8000-000000000043",
            outcome: "queued",
            responseRefs: [],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
        }),
      ],
    });

    expect(
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.attempts.map(
        ({ id }) => id,
      ),
    ).toEqual([ids.attempt, ids.retryAttempt]);
    expect(readFolderlessThreadNavigation(connection)).toEqual([
      expect.objectContaining({
        id: decodeThreadId(ids.thread),
        executing: true,
      }),
    ]);
    connection.close();
  });

  it("finds every streamed delta of a reply while indexing each body only once", () => {
    const connection = openConnection();
    const store = journal(connection);
    const deltas = ["zebra crossing", " then walrus", " finally quokka"];
    const deltaIds = deltas.map((_, index) => `82000000-0000-4000-8000-00000000006${index}`);
    const attempt = {
      id: ids.attempt,
      turnId: ids.turn,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      modelId: "model-a",
      contextManifestId: ids.manifest,
      outcome: "queued",
      responseRefs: [] as Array<{ contentId: string; digest: string; byteLength: number }>,
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: digest("ask"),
                byteLength: "ask".length,
              },
              attachmentIds: [],
              attempts: [attempt],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "ask",
            digest: digest("ask"),
            byteLength: "ask".length,
          });
        },
      },
    );
    const indexWrites: Array<number> = [];
    deltas.forEach((body, index) => {
      const contentId = deltaIds[index]!;
      attempt.responseRefs = [
        ...attempt.responseRefs,
        { contentId, digest: digest(body), byteLength: body.length },
      ];
      const before = connection.prepare("SELECT total_changes() AS changes").get() as {
        readonly changes: number;
      };
      store.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
          expectedVersion: 2 + index,
          events: [
            pending("thread.text.attempt-updated@1", {
              kind: "attempt-updated",
              attempt: { ...attempt, outcome: "streaming" },
            }),
          ],
        },
        {
          beforeEvents(inner) {
            writeFolderlessContent(inner, {
              contentId,
              threadId: ids.thread,
              role: "assistant",
              body,
              digest: digest(body),
              byteLength: body.length,
            });
          },
        },
      );
      const after = connection.prepare("SELECT total_changes() AS changes").get() as {
        readonly changes: number;
      };
      indexWrites.push(after.changes - before.changes);
    });

    for (const word of ["zebra", "walrus", "quokka"]) {
      expect(
        searchFolderlessTranscript(connection, word, new Set()).hits.map((hit) => hit.turnId),
      ).toEqual([ids.turn]);
    }
    expect(
      connection
        .prepare(
          "SELECT COUNT(*) AS count FROM text_transcript_search_projection WHERE turn_id = ?",
        )
        .get(ids.turn),
    ).toEqual({ count: 4 });
    // Each delta writes the same number of rows: the earlier deltas' bodies
    // are not read and rewritten again as the reply grows.
    expect(new Set(indexWrites).size).toBe(1);

    // Search across modes finds the turn by words spread over its prompt and
    // two reply pieces, and the deleted thread leaves it.
    const visible = [{ mode: "chat" as const, threadId: ids.thread, updatedAt: now }];
    expect(
      searchThreads(connection, "ask walrus quokka", visible, 50).matches.map((match) => [
        match.anchorId,
        match.field,
      ]),
    ).toEqual([[ids.turn, "reply"]]);
    expect(searchThreads(connection, "neutral", visible, 50).matches).toEqual([
      expect.objectContaining({ field: "title", anchorId: "" }),
    ]);
    // Research notes are part of the reply the thread shows.
    const researchId = "82000000-0000-4000-8000-000000000071";
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 2 + deltas.length,
        events: [
          pending("thread.text.attempt-updated@1", {
            kind: "attempt-updated",
            attempt: {
              ...attempt,
              outcome: "streaming",
              researchRef: {
                contentId: researchId,
                digest: digest("lemur census notes"),
                byteLength: "lemur census notes".length,
              },
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: researchId,
            threadId: ids.thread,
            role: "research",
            body: "lemur census notes",
            digest: digest("lemur census notes"),
            byteLength: "lemur census notes".length,
          });
        },
      },
    );
    expect(
      searchThreads(connection, "lemur census", visible, 50).matches.map((match) => match.anchorId),
    ).toEqual([ids.turn]);

    // A rewind removes the turns it names and never a Canvas the thread made.
    const canvasId = "82000000-0000-4000-8000-000000000072";
    store.append({
      aggregate: { aggregateType: "canvas", aggregateId: canvasId },
      expectedVersion: 0,
      events: [
        pending("canvas.created@1", {
          canvasId,
          version: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            canvasId,
            versionId: "82000000-0000-4000-8000-000000000073",
            sequence: 1,
            definition: {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              title: "Habitat map",
              provenance: {
                mode: "chat",
                hostId: "local",
                projectId: null,
                threadId: ids.thread,
                actor: { kind: "system", actorId: ids.actor },
                providerInstanceId: ids.provider,
                modelId: "model-a",
                createdAt: now,
              },
              sourceManifest: [],
              blocks: [
                {
                  blockId: "intro",
                  schemaVersion: CANVAS_SCHEMA_VERSION,
                  kind: "rich-text",
                  text: "Wetland corridors",
                },
              ],
            },
            createdBy: { kind: "system", actorId: ids.actor },
            createdAt: now,
          },
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 3 + deltas.length,
      events: [
        pending("thread.transcript-rewound@1", {
          kind: "thread-rewound",
          thread: thread({ version: 4 + deltas.length }),
          rewindId: "82000000-0000-4000-8000-000000000074",
          fromTurnId: ids.turn,
          removedTurnIds: [ids.turn],
          rewoundAt: now,
        }),
      ],
    });
    expect(searchThreads(connection, "lemur census", visible, 50).matches).toEqual([]);
    expect(
      searchThreads(connection, "wetland corridors", visible, 50).matches.map((match) => [
        match.field,
        match.anchorId,
      ]),
    ).toEqual([["canvas", canvasId]]);

    // An attachment's file name joins its turn's prompt; a purged one leaves it.
    const attachment = (status: "finalized" | "purged") =>
      pending("thread.text.attachment-updated@1", {
        kind: "attachment-updated",
        attachment: {
          id: "82000000-0000-4000-8000-000000000070",
          threadId: ids.thread,
          turnId: ids.turn,
          displayName: "budget-q3.pdf",
          mediaType: "application/pdf",
          byteLength: 10,
          digest: digest("pdf"),
          status,
          createdAt: now,
        },
      });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 4 + deltas.length,
      events: [attachment("finalized")],
    });
    expect(
      searchThreads(connection, "budget-q3", visible, 50).matches.map((match) => [
        match.anchorId,
        match.field,
      ]),
    ).toEqual([[ids.turn, "prompt"]]);
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 5 + deltas.length,
      events: [attachment("purged")],
    });
    expect(searchThreads(connection, "budget-q3", visible, 50).matches).toEqual([]);
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 6 + deltas.length,
      events: [
        pending("thread.text.deleted@1", { kind: "deleted", threadId: ids.thread, deletedAt: now }),
      ],
    });
    flushDerivedViews(connection);
    expect(
      connection
        .prepare("SELECT COUNT(*) AS count FROM thread_search_document WHERE thread_id = ?")
        .get(ids.thread),
    ).toEqual({ count: 0 });
    connection.close();
  });

  it("appends a streamed reference to the attempt and its turn without re-journaling the attempt", () => {
    const connection = openConnection();
    const store = journal(connection);
    const deltas = [
      { contentId: "82000000-0000-4000-8000-000000000070", body: "first" },
      { contentId: "82000000-0000-4000-8000-000000000071", body: "second" },
      { contentId: "82000000-0000-4000-8000-000000000072", body: "third" },
    ] as const;
    const queuedAttempt = {
      id: ids.attempt,
      turnId: ids.turn,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      modelId: "model-a",
      contextManifestId: ids.manifest,
      outcome: "queued",
      responseRefs: [] as Array<{ contentId: string; digest: string; byteLength: number }>,
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: {
                contentId: ids.content,
                digest: digest("ask"),
                byteLength: "ask".length,
              },
              attachmentIds: [],
              attempts: [queuedAttempt],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "ask",
            digest: digest("ask"),
            byteLength: "ask".length,
          });
        },
      },
    );
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 2,
        events: [
          pending("thread.text.attempt-updated@1", {
            kind: "attempt-updated",
            attempt: {
              ...queuedAttempt,
              outcome: "streaming",
              responseRefs: [
                { contentId: deltas[0].contentId, digest: digest(deltas[0].body), byteLength: 5 },
              ],
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: deltas[0].contentId,
            threadId: ids.thread,
            role: "assistant",
            body: deltas[0].body,
            digest: digest(deltas[0].body),
            byteLength: deltas[0].body.length,
          });
        },
      },
    );
    deltas.slice(1).forEach(({ contentId, body }, index) => {
      store.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
          expectedVersion: 3 + index,
          events: [
            pending("thread.text.attempt-response-appended@1", {
              kind: "attempt-response-appended",
              threadId: ids.thread,
              turnId: ids.turn,
              attemptId: ids.attempt,
              responseRef: {
                contentId,
                digest: digest(body),
                byteLength: body.length,
              },
              updatedAt: `2026-07-19T12:00:0${index + 2}.000Z`,
            }),
          ],
        },
        {
          beforeEvents(inner) {
            writeFolderlessContent(inner, {
              contentId,
              threadId: ids.thread,
              role: "assistant",
              body,
              digest: digest(body),
              byteLength: body.length,
            });
          },
        },
      );
    });

    const attempt = readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]
      ?.attempts[0];
    expect(attempt?.responseRefs.map((reference) => reference.contentId)).toEqual(
      deltas.map((delta) => delta.contentId),
    );
    expect(attempt?.updatedAt).toBe("2026-07-19T12:00:03.000Z");
    // The user message and the three deltas each indexed exactly once.
    expect(
      connection
        .prepare(
          "SELECT COUNT(*) AS count FROM text_transcript_search_projection WHERE turn_id = ?",
        )
        .get(ids.turn),
    ).toEqual({ count: 4 });
    connection.close();
  });

  it("writes no more for a streamed delta late in a long reply than for an early one, and rebuilds the same reply", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    // Every string the host binds into a write, so a projection that rewrote
    // the attempt row and turn JSON per delta shows up as bytes that grow
    // with the reply.
    let boundBytes = 0;
    const prepare = connection.prepare.bind(connection);
    connection.prepare = (sql) => {
      const statement = prepare(sql);
      return {
        ...statement,
        run: (...parameters) => {
          for (const parameter of parameters) {
            if (typeof parameter === "string") boundBytes += parameter.length;
          }
          return statement.run(...parameters);
        },
        get: (...parameters) => statement.get(...parameters),
        all: (...parameters) => statement.all(...parameters),
      };
    };
    const contentId = (index: number) =>
      `82000000-0000-4000-8000-${(0x100 + index).toString(16).padStart(12, "0")}`;
    const body = "token";
    const reference = (id: string) => ({ contentId: id, digest: digest(body), byteLength: 5 });
    const attempt = {
      id: ids.attempt,
      turnId: ids.turn,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      modelId: "model-a",
      contextManifestId: ids.manifest,
      outcome: "streaming",
      responseRefs: [reference(contentId(0))],
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };
    const writeBody = (id: string) => ({
      beforeEvents(inner: SqliteConnection) {
        writeFolderlessContent(inner, {
          contentId: id,
          threadId: ids.thread,
          role: "assistant",
          body,
          digest: digest(body),
          byteLength: body.length,
        });
      },
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: { contentId: ids.content, digest: digest("ask"), byteLength: 3 },
              attachmentIds: [],
              attempts: [attempt],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner: SqliteConnection) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "ask",
            digest: digest("ask"),
            byteLength: 3,
          });
          writeBody(contentId(0)).beforeEvents(inner);
        },
      },
    );
    // Count each delta's search writes with that delta. Otherwise the append
    // that crosses the flush deadline also pays for earlier queued events.
    flushDerivedViews(connection);
    const deltaCount = 400;
    const bytesPerDelta: Array<number> = [];
    for (let index = 1; index <= deltaCount; index += 1) {
      const before = boundBytes;
      store.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
          expectedVersion: 1 + index,
          events: [
            pending("thread.text.attempt-response-appended@1", {
              kind: "attempt-response-appended",
              threadId: ids.thread,
              turnId: ids.turn,
              attemptId: ids.attempt,
              responseRef: reference(contentId(index)),
              updatedAt: now,
            }),
          ],
        },
        writeBody(contentId(index)),
      );
      flushDerivedViews(connection);
      bytesPerDelta.push(boundBytes - before);
    }
    // Search across modes leads each piece in with the end of the reply so
    // far, which grows only until it reaches its fixed length; from there on a
    // late delta writes exactly what an earlier one did.
    expect(bytesPerDelta.at(-1)).toBe(bytesPerDelta[99]);

    const streamedIds = Array.from({ length: deltaCount + 1 }, (_, index) => contentId(index));
    const readAttempt = () =>
      readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]?.attempts[0];
    expect(readAttempt()?.responseRefs.map((ref) => ref.contentId)).toEqual(streamedIds);

    // The settling attempt carries every reference; folding it in leaves the
    // same reply, and so does rebuilding the projection from the journal.
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2 + deltaCount,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: { ...attempt, outcome: "completed", responseRefs: streamedIds.map(reference) },
        }),
      ],
    });
    expect(readAttempt()?.responseRefs.map((ref) => ref.contentId)).toEqual(streamedIds);
    rebuildProjection({ connection, journal: store, projection, clock: () => now });
    expect(readAttempt()?.responseRefs.map((ref) => ref.contentId)).toEqual(streamedIds);
    expect(readAttempt()?.outcome).toBe("completed");
    connection.close();
  });

  it("puts a journaled tool step on its attempt, keeps the reply streamed so far, and replays it without a second row", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const refA = { contentId: ids.content, digest: digest("a"), byteLength: 1 };
    const refB = {
      contentId: "82000000-0000-4000-8000-000000000071",
      digest: digest("b"),
      byteLength: 1,
    };

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: refA,
              attachmentIds: [],
              attempts: [
                {
                  id: ids.attempt,
                  turnId: ids.turn,
                  threadId: ids.thread,
                  providerInstanceId: ids.provider,
                  providerSessionId: ids.session,
                  modelId: "model-a",
                  contextManifestId: ids.manifest,
                  outcome: "queued",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "a",
            digest: digest("a"),
            byteLength: 1,
          });
        },
      },
    );
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: {
            id: ids.attempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: ids.provider,
            providerSessionId: ids.session,
            modelId: "model-a",
            contextManifestId: ids.manifest,
            outcome: "streaming",
            responseRefs: [refA],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
        }),
      ],
    });
    const appended = pending("thread.text.attempt-response-appended@1", {
      kind: "attempt-response-appended",
      threadId: ids.thread,
      turnId: ids.turn,
      attemptId: ids.attempt,
      responseRef: refB,
      updatedAt: "2026-07-19T12:00:02.000Z",
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 3,
        events: [appended],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: refB.contentId,
            threadId: ids.thread,
            role: "assistant",
            body: "b",
            digest: digest("b"),
            byteLength: 1,
          });
        },
      },
    );

    const step = (aggregateVersion: number, state: string, at: string) => {
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: aggregateVersion,
        events: [
          pending("thread.text.attempt-tool-step@1", {
            kind: "attempt-tool-step",
            threadId: ids.thread,
            turnId: ids.turn,
            attemptId: ids.attempt,
            toolStep: { toolCallId: "call-1", toolName: "Web search", state },
            ...(state === "completed" ? { reasoningMs: 4_000 } : {}),
            updatedAt: at,
          }),
        ],
      });
    };
    step(4, "started", "2026-07-19T12:00:03.000Z");
    step(5, "completed", "2026-07-19T12:00:04.000Z");
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 6,
      events: [
        pending("thread.text.attempt-tool-step@1", {
          kind: "attempt-tool-step",
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.attempt,
          toolStepsTruncated: true,
          updatedAt: "2026-07-19T12:00:05.000Z",
        }),
      ],
    });
    // The turn's final whole-attempt snapshot restates the same totals.
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 7,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: {
            id: ids.attempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: ids.provider,
            providerSessionId: ids.session,
            modelId: "model-a",
            contextManifestId: ids.manifest,
            outcome: "completed",
            responseRefs: [refA, refB],
            citationIds: [],
            toolSteps: [{ toolCallId: "call-1", toolName: "Web search", state: "completed" }],
            toolStepsTruncated: true,
            reasoningMs: 4_000,
            createdAt: now,
            updatedAt: "2026-07-19T12:00:06.000Z",
          },
        }),
      ],
    });
    const envelopes = store
      .replay({ afterSequence: 0, limit: 100 } as never)
      .filter(
        (entry) =>
          entry.eventName === "thread.text.attempt-response-appended@1" ||
          entry.eventName === "thread.text.attempt-tool-step@1",
      );
    // Applied twice, as a replay over a projection that is already ahead does.
    for (const envelope of [...envelopes, ...envelopes]) projection.apply(connection, envelope);
    // The incremental reasoning total reaches the projection before the whole
    // attempt does — and the replayed step rows must not drop it.
    const midAttempt = readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]
      ?.attempts[0];
    expect(midAttempt?.reasoningMs).toBe(4_000);

    const snapshot = store
      .replay({ afterSequence: 0, limit: 100 } as never)
      .filter((entry) => entry.eventName === "thread.text.attempt-updated@1")
      .at(-1);
    if (snapshot === undefined) throw new Error("expected the attempt snapshot event");
    projection.apply(connection, snapshot);

    const attempt = readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]
      ?.attempts[0];
    expect(attempt?.reasoningMs).toBe(4_000);
    expect(attempt?.toolSteps).toEqual([
      { toolCallId: "call-1", toolName: "Web search", state: "completed" },
    ]);
    expect(attempt?.toolStepsTruncated).toBe(true);
    expect(attempt?.updatedAt).toBe("2026-07-19T12:00:06.000Z");
    expect(attempt?.responseRefs.map((reference) => reference.contentId)).toEqual([
      ids.content,
      "82000000-0000-4000-8000-000000000071",
    ]);
    connection.close();
  });

  it("replays turn loop and stall notices onto the folderless attempt idempotently", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const refA = { contentId: ids.content, digest: digest("a"), byteLength: 1 };

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: refA,
              attachmentIds: [],
              attempts: [
                {
                  id: ids.attempt,
                  turnId: ids.turn,
                  threadId: ids.thread,
                  providerInstanceId: ids.provider,
                  providerSessionId: ids.session,
                  modelId: "model-a",
                  contextManifestId: ids.manifest,
                  outcome: "streaming",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "a",
            digest: digest("a"),
            byteLength: 1,
          });
        },
      },
    );
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.turn-loop-noticed@1", {
          kind: "turn-loop-noticed",
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.attempt,
          toolName: "octant_lookup",
          count: 6,
          occurredAt: "2026-07-19T12:01:00.000Z",
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 3,
      events: [
        pending("thread.text.turn-stall-noticed@1", {
          kind: "turn-stall-noticed",
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.attempt,
          idleMs: 1_800_000,
          occurredAt: "2026-07-19T12:31:00.000Z",
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 4,
      events: [
        pending("thread.text.turn-loop-stopped@1", {
          kind: "turn-loop-stopped",
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.attempt,
          toolName: "octant_lookup",
          count: 6,
          occurredAt: "2026-07-19T12:32:00.000Z",
        }),
      ],
    });

    const envelopes = store.replay({ afterSequence: 0, limit: 100 } as never);
    projection.reset(connection);
    for (const envelope of [...envelopes, ...envelopes]) projection.apply(connection, envelope);

    const replayed = readFolderlessThreadView(connection, decodeThreadId(ids.thread))?.turns[0]
      ?.attempts[0];
    expect(replayed?.loopNotice).toEqual({
      kind: "turn-loop-stopped",
      toolName: "octant_lookup",
      count: 6,
      occurredAt: "2026-07-19T12:32:00.000Z",
    });
    expect(replayed?.stallNotice).toEqual({
      kind: "turn-stall-noticed",
      idleMs: 1_800_000,
      occurredAt: "2026-07-19T12:31:00.000Z",
    });
    connection.close();
  });

  it("replays the same appended event without duplicating its reference", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const refA = { contentId: ids.content, digest: digest("a"), byteLength: 1 };
    const refB = {
      contentId: "82000000-0000-4000-8000-000000000071",
      digest: digest("b"),
      byteLength: 1,
    };

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 1,
        events: [
          pending("thread.text.turn-created@1", {
            kind: "turn-created",
            turn: {
              id: ids.turn,
              threadId: ids.thread,
              sequence: 1,
              userMessageRef: refA,
              attachmentIds: [],
              attempts: [
                {
                  id: ids.attempt,
                  turnId: ids.turn,
                  threadId: ids.thread,
                  providerInstanceId: ids.provider,
                  providerSessionId: ids.session,
                  modelId: "model-a",
                  contextManifestId: ids.manifest,
                  outcome: "queued",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
            },
          }),
        ],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: ids.content,
            threadId: ids.thread,
            role: "user",
            body: "a",
            digest: digest("a"),
            byteLength: 1,
          });
        },
      },
    );
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 2,
      events: [
        pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: {
            id: ids.attempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: ids.provider,
            providerSessionId: ids.session,
            modelId: "model-a",
            contextManifestId: ids.manifest,
            outcome: "streaming",
            responseRefs: [refA],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
        }),
      ],
    });
    const appended = pending("thread.text.attempt-response-appended@1", {
      kind: "attempt-response-appended",
      threadId: ids.thread,
      turnId: ids.turn,
      attemptId: ids.attempt,
      responseRef: refB,
      updatedAt: "2026-07-19T12:00:02.000Z",
    });
    store.append(
      {
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 3,
        events: [appended],
      },
      {
        beforeEvents(inner) {
          writeFolderlessContent(inner, {
            contentId: refB.contentId,
            threadId: ids.thread,
            role: "assistant",
            body: "b",
            digest: digest("b"),
            byteLength: 1,
          });
        },
      },
    );

    const envelope = store
      .replay({ afterSequence: 0, limit: 100 } as never)
      .find((entry) => entry.eventName === "thread.text.attempt-response-appended@1");
    if (envelope === undefined) throw new Error("appended event must be journaled");
    projection.apply(connection, envelope);

    expect(
      readFolderlessThreadView(
        connection,
        decodeThreadId(ids.thread),
      )?.turns[0]?.attempts[0]?.responseRefs.map((reference) => reference.contentId),
    ).toEqual([ids.content, "82000000-0000-4000-8000-000000000071"]);
    connection.close();
  });

  it("projects work lists and follow-up with stable ordering and acknowledgement", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    store.append({
      aggregate: { aggregateType: "thread-work-list", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [
        pending("thread.work-updated@1", {
          kind: "work-updated",
          workItem: {
            id: ids.workItem,
            threadId: ids.thread,
            title: "Beta",
            status: "pending",
            position: 1,
            origin: "agent",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        }),
        pending("thread.work-updated@1", {
          kind: "work-updated",
          workItem: {
            id: "82000000-0000-4000-8000-000000000051",
            threadId: ids.thread,
            title: "Alpha",
            status: "pending",
            position: 0,
            origin: "user",
            version: 2,
            createdAt: now,
            updatedAt: now,
          },
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread-follow-up", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [
        pending("thread.follow-up-updated@1", {
          kind: "follow-up-updated",
          followUp: {
            threadId: ids.thread,
            state: "open",
            origin: "automatic",
            reason: "Blocked on approval",
            triggerSequence: 5,
            acknowledgedThroughSequence: 0,
            createdAt: now,
          },
        }),
      ],
    });
    store.append({
      aggregate: { aggregateType: "thread-follow-up", aggregateId: ids.thread },
      expectedVersion: 1,
      events: [
        pending("thread.follow-up-updated@1", {
          kind: "follow-up-updated",
          followUp: {
            threadId: ids.thread,
            state: "completed",
            origin: "automatic",
            reason: "Blocked on approval",
            triggerSequence: 5,
            acknowledgedThroughSequence: 5,
            createdAt: now,
            completedAt: "2026-07-19T12:05:00.000Z",
          },
        }),
      ],
    });

    const threadId = decodeThreadId(ids.thread);
    expect(readThreadWorkList(connection, threadId).items.map((item) => item.title)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(readThreadWorkList(connection, threadId).items[1]?.origin).toBe("agent");
    expect(readThreadFollowUp(connection, threadId)).toMatchObject({
      state: "completed",
      acknowledgedThroughSequence: 5,
    });
    expect(readFolderlessThreadView(connection, threadId)).toMatchObject({
      workListVersion: 2,
      followUpVersion: 2,
    });

    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(readThreadWorkList(connection, threadId).items.map((item) => item.title)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(readThreadFollowUp(connection, threadId)?.acknowledgedThroughSequence).toBe(5);
    expect(readFolderlessThreadView(connection, threadId)).toMatchObject({
      workListVersion: 2,
      followUpVersion: 2,
    });
    connection.close();
  });

  it("rebuilds thread metadata deterministically for active threads", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const first = thread({ id: ids.thread, title: "Alpha" });
    const second = thread({
      id: ids.threadB,
      title: "Beta search",
      updatedAt: "2026-07-19T12:10:00.000Z",
    });

    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: first })],
    });
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.threadB },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: second })],
    });
    const body = "survives projection rebuild";
    writeFolderlessContent(connection, {
      contentId: ids.content,
      threadId: ids.thread,
      role: "user",
      body,
      digest: digest(body),
      byteLength: body.length,
    });

    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(readThreadsWithoutFolder(connection).map((entry) => entry.title)).toEqual([
      "Beta search",
      "Alpha",
    ]);
    expect(searchFolderlessThreads(connection, "beta")).toHaveLength(1);
    expect(readFolderlessContent(connection, ids.content)?.body).toBe(body);
    connection.close();
  });

  it("rebuilds a thread's pin from the journal, on its navigation row too, and keeps an archived thread archived and pinned", () => {
    const connection = openConnection();
    const { projection } = folderlessThreadRuntime();
    const store = journal(connection);
    const record = (
      expectedVersion: number,
      kind: "thread-created" | "thread-updated",
      recorded: ThreadWithoutFolder,
    ) =>
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: recorded.id },
        expectedVersion,
        events: [
          pending(kind === "thread-created" ? "thread.created@1" : "thread.updated@1", {
            kind,
            thread: recorded,
          }),
        ],
      });
    record(0, "thread-created", thread());
    record(1, "thread-updated", thread({ pinned: true, version: 2 }));
    record(0, "thread-created", thread({ id: ids.threadB }));
    record(1, "thread-updated", thread({ id: ids.threadB, pinned: true, version: 2 }));
    record(
      2,
      "thread-updated",
      thread({ id: ids.threadB, pinned: true, lifecycle: "archived", version: 3 }),
    );

    const read = () => ({
      navigation: readFolderlessThreadNavigation(connection).map((row) => ({
        id: row.id,
        pinned: row.pinned,
      })),
      kept: readThreadWithoutFolder(connection, decodeThreadId(ids.thread)),
      put: readThreadWithoutFolder(connection, decodeThreadId(ids.threadB)),
    });
    const before = read();
    expect(before.navigation).toEqual([{ id: ids.thread, pinned: true }]);
    expect(before.kept).toMatchObject({ lifecycle: "active", pinned: true });
    expect(before.put).toMatchObject({ lifecycle: "archived", pinned: true });

    // Twice: a rebuild is idempotent, so a second one changes nothing either.
    rebuildProjection({ connection, journal: store, projection, clock: () => now });
    rebuildProjection({ connection, journal: store, projection, clock: () => now });

    expect(read()).toEqual(before);
    connection.close();
  });

  it("reads a thread row rewritten at an unchanged version as it now stands", () => {
    const connection = openConnection();
    const store = journal(connection);
    const threadId = decodeThreadId(ids.thread);
    store.append({
      aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
      expectedVersion: 0,
      events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
    });
    expect(readThreadWithoutFolder(connection, threadId)?.title).toBe("Provider-neutral Chat");
    expect(readThreadsWithoutFolder(connection).map((entry) => entry.title)).toEqual([
      "Provider-neutral Chat",
    ]);

    // The projection upserts a Chat row on an equal aggregate version, so one
    // version can carry new JSON. Written here without an append, nothing drops
    // the decoded copy the reads above kept.
    connection
      .prepare(
        `UPDATE thread_projection
         SET thread_json = json_set(thread_json, '$.title', 'Renamed in place')
         WHERE stream = 'thread.text' AND thread_id = ?`,
      )
      .run(ids.thread);

    expect(readThreadWithoutFolder(connection, threadId)?.title).toBe("Renamed in place");
    expect(readThreadsWithoutFolder(connection).map((entry) => entry.title)).toEqual([
      "Renamed in place",
    ]);
    connection.close();
  });

  describe("thread windows", () => {
    const threadId = decodeThreadId(ids.thread);
    const turnId = (index: number) => `83000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const contentId = (index: number, role: "user" | "assistant") =>
      `84000000-0000-4000-8${role === "user" ? "0" : "1"}00-${String(index).padStart(12, "0")}`;

    /**
     * A thread of `count` exchanges journaled through the projection, each a
     * message and a completed reply. `supersedes` maps a turn's index to the
     * index of the earlier turn its message revised.
     */
    function seedThread(
      count: number,
      options: {
        readonly supersedes?: ReadonlyMap<number, number>;
        /** Turns whose attempt stopped waiting on a spent usage limit. */
        readonly limitedAt?: ReadonlySet<number>;
        /** Turns whose attempt ended in another outcome than completed. */
        readonly outcomeAt?: ReadonlyMap<number, "failed" | "interrupted" | "cancelled">;
        readonly bodyOf?: (index: number) => string;
        readonly replyOf?: (index: number) => string;
      } = {},
    ): SqliteConnection {
      const connection = openConnection();
      const store = journal(connection);
      store.append({
        aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [pending("thread.created@1", { kind: "thread-created", thread: thread() })],
      });
      for (let index = 0; index < count; index += 1) {
        const prompt = options.bodyOf?.(index) ?? `Message ${String(index)}`;
        const reply = options.replyOf?.(index) ?? `Reply ${String(index)}`;
        const revised = options.supersedes?.get(index);
        store.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: ids.thread },
            expectedVersion: index + 1,
            events: [
              pending("thread.text.turn-created@1", {
                kind: "turn-created",
                turn: {
                  id: turnId(index),
                  threadId: ids.thread,
                  sequence: index + 1,
                  userMessageRef: {
                    contentId: contentId(index, "user"),
                    digest: digest(prompt),
                    byteLength: Buffer.byteLength(prompt),
                  },
                  attachmentIds: [],
                  ...(revised === undefined ? {} : { supersedes: turnId(revised) }),
                  attempts: [
                    {
                      id: `85000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
                      turnId: turnId(index),
                      threadId: ids.thread,
                      providerInstanceId: ids.provider,
                      providerSessionId: ids.session,
                      modelId: "model-a",
                      contextManifestId: ids.manifest,
                      ...(options.limitedAt?.has(index) === true
                        ? { outcome: "waiting", usageLimit: { kind: "exhausted" } }
                        : { outcome: options.outcomeAt?.get(index) ?? "completed" }),
                      responseRefs: [
                        {
                          contentId: contentId(index, "assistant"),
                          digest: digest(reply),
                          byteLength: Buffer.byteLength(reply),
                        },
                      ],
                      citationIds: [],
                      createdAt: now,
                      updatedAt: now,
                    },
                  ],
                  createdAt: now,
                },
              }),
            ],
          },
          {
            beforeEvents(inner) {
              for (const [role, body] of [
                ["user", prompt],
                ["assistant", reply],
              ] as const) {
                writeFolderlessContent(inner, {
                  contentId: contentId(index, role),
                  threadId: ids.thread,
                  role,
                  body,
                  digest: digest(body),
                  byteLength: Buffer.byteLength(body),
                });
              }
            },
          },
        );
      }
      return connection;
    }

    function window(
      connection: SqliteConnection,
      limit: number,
      anchor:
        | { readonly kind: "newest" }
        | { readonly kind: "before" | "after" | "through"; readonly index: number } = {
        kind: "newest",
      },
    ) {
      const read = readFolderlessThreadWindow(connection, threadId, {
        limit,
        anchor:
          anchor.kind === "newest"
            ? anchor
            : { kind: anchor.kind, turnId: decodeFolderlessTurnId(turnId(anchor.index)) },
      });
      if (read.kind !== "window") throw new Error(`Expected a window, read ${read.kind}.`);
      return read.window;
    }

    const turnIndexes = (view: { readonly turns: ReadonlyArray<{ readonly id: string }> }) =>
      view.turns.map((turn) => Number(String(turn.id).slice(-12)));

    /** The navigation row's limit, and whether reading it folded the turn order. */
    function limitedRead(connection: SqliteConnection) {
      const prepare = vi.spyOn(connection, "prepare");
      const limited = readFolderlessThreadNavigation(connection)[0]?.limited;
      const foldedTurnOrder = prepare.mock.calls.some(([sql]) => sql === FOLDERLESS_TURN_ORDER_SQL);
      prepare.mockRestore();
      return { limited, foldedTurnOrder };
    }

    it("says Limited for a stop on the newest turn", () => {
      const connection = seedThread(3, { limitedAt: new Set([2]) });

      expect(limitedRead(connection).limited).toEqual({});
      expect(readFolderlessThreadNavigation(connection)[0]?.stoppedAttemptId).toBe(
        "85000000-0000-4000-8000-000000000002",
      );
      connection.close();
    });

    it("reads no turn order for a usage-limit stop a later turn has passed", () => {
      const connection = seedThread(3, { limitedAt: new Set([1]) });

      expect(limitedRead(connection)).toEqual({ limited: undefined, foldedTurnOrder: false });
      connection.close();
    });

    it("keeps Limited when only a superseded turn and a rewound edit follow the stop", () => {
      // Turn 2 revised turn 1 and was then rewound, so turn 0 is the newest
      // active turn while turn 1 stays unrewound behind it.
      const connection = seedThread(3, {
        limitedAt: new Set([0]),
        supersedes: new Map([[2, 1]]),
      });
      connection
        .prepare(
          "UPDATE text_turn_projection SET turn_json = json_set(turn_json, '$.rewound', json(?)) WHERE turn_id = ?",
        )
        .run(
          JSON.stringify({ rewindId: "86000000-0000-4000-8000-000000000001", rewoundAt: now }),
          turnId(2),
        );

      expect(limitedRead(connection).limited).toEqual({});
      connection.close();
    });

    const latestTurnFailed = (connection: SqliteConnection) =>
      readFolderlessThreadNavigation(connection)[0]?.latestTurnFailed;

    it("says a thread's latest turn failed, and which attempt, until a retry or a later turn replaces it", () => {
      const failedLast = seedThread(3, { outcomeAt: new Map([[2, "failed"]]) });
      expect(readFolderlessThreadNavigation(failedLast)[0]).toMatchObject({
        latestTurnFailed: true,
        stoppedAttemptId: "85000000-0000-4000-8000-000000000002",
      });
      // A retry appends a newer attempt to the same turn.
      const retryWith = (id: string, outcome: string) => {
        const turn = JSON.parse(
          (
            failedLast
              .prepare("SELECT turn_json FROM text_turn_projection WHERE turn_id = ?")
              .get(turnId(2)) as { readonly turn_json: string }
          ).turn_json,
        ) as { attempts: Array<Record<string, unknown>> };
        const retry = { ...turn.attempts[0], id, outcome };
        failedLast
          .prepare(
            "UPDATE text_turn_projection SET turn_json = json_insert(turn_json, '$.attempts[#]', json(?)) WHERE turn_id = ?",
          )
          .run(JSON.stringify(retry), turnId(2));
        failedLast
          .prepare(
            `INSERT INTO text_attempt_projection
               (attempt_id, turn_id, thread_id, schema_version, attempt_json, aggregate_version, last_sequence)
             SELECT ?, turn_id, thread_id, schema_version, json(?), aggregate_version, last_sequence
             FROM text_attempt_projection WHERE attempt_id = ?`,
          )
          .run(id, JSON.stringify(retry), "85000000-0000-4000-8000-000000000002");
      };
      // A retry that fails again is a new stop, named by its own attempt.
      retryWith("85000000-0000-4000-8000-000000000098", "failed");
      expect(readFolderlessThreadNavigation(failedLast)[0]).toMatchObject({
        latestTurnFailed: true,
        stoppedAttemptId: "85000000-0000-4000-8000-000000000098",
      });
      retryWith("85000000-0000-4000-8000-000000000099", "completed");
      expect(latestTurnFailed(failedLast)).toBeUndefined();
      expect(readFolderlessThreadNavigation(failedLast)[0]).not.toHaveProperty("stoppedAttemptId");
      failedLast.close();

      const passed = seedThread(3, { outcomeAt: new Map([[1, "failed"]]) });
      expect(latestTurnFailed(passed)).toBeUndefined();
      passed.close();

      // The failed turn 1 was edited (turn 2) and the edit rewound: turn 0 is
      // the newest active turn, and the failure is no longer in the thread.
      const editedAway = seedThread(3, {
        outcomeAt: new Map([[1, "failed"]]),
        supersedes: new Map([[2, 1]]),
      });
      editedAway
        .prepare(
          "UPDATE text_turn_projection SET turn_json = json_set(turn_json, '$.rewound', json(?)) WHERE turn_id = ?",
        )
        .run(
          JSON.stringify({ rewindId: "86000000-0000-4000-8000-000000000002", rewoundAt: now }),
          turnId(2),
        );
      expect(latestTurnFailed(editedAway)).toBeUndefined();
      editedAway.close();

      // A rewound edit after two failed turns leaves neither passed; the
      // newest failure is the current stop.
      const twoFailed = seedThread(4, {
        outcomeAt: new Map([
          [1, "failed"],
          [2, "failed"],
        ]),
        supersedes: new Map([[3, 0]]),
      });
      twoFailed
        .prepare(
          "UPDATE text_turn_projection SET turn_json = json_set(turn_json, '$.rewound', json(?)) WHERE turn_id = ?",
        )
        .run(
          JSON.stringify({ rewindId: "86000000-0000-4000-8000-000000000003", rewoundAt: now }),
          turnId(3),
        );
      expect(readFolderlessThreadNavigation(twoFailed)[0]?.stoppedAttemptId).toBe(
        "85000000-0000-4000-8000-000000000002",
      );
      twoFailed.close();
    });

    it("says nothing of failure for an interrupted, cancelled, completed or copied latest turn", () => {
      for (const outcome of ["interrupted", "cancelled"] as const) {
        const connection = seedThread(2, { outcomeAt: new Map([[1, outcome]]) });
        expect(latestTurnFailed(connection)).toBeUndefined();
        connection.close();
      }
      const completed = seedThread(2);
      expect(latestTurnFailed(completed)).toBeUndefined();
      completed.close();

      // A branch carries its source's turns; one that failed there is a copy.
      const branch = seedThread(2, { outcomeAt: new Map([[1, "failed"]]) });
      branch
        .prepare(
          "UPDATE thread_projection SET thread_json = json_set(thread_json, '$.branchedFrom', json(?)) WHERE stream = 'thread.text'",
        )
        .run(
          JSON.stringify({
            threadId: "87000000-0000-4000-8000-000000000001",
            turnId: "87000000-0000-4000-8000-000000000002",
            sourceVersion: 4,
            carriedTurnCount: 2,
            omittedAttachmentCount: 0,
            branchedAt: now,
          }),
        );
      expect(latestTurnFailed(branch)).toBeUndefined();
      branch.close();
    });

    it("opens on the newest active turns without reading earlier message bodies", () => {
      const connection = seedThread(10);
      // Remove the earlier bodies: a read that touched them would fail.
      for (let index = 0; index < 7; index += 1) {
        connection
          .prepare("DELETE FROM text_content_store WHERE content_id IN (?, ?)")
          .run(contentId(index, "user"), contentId(index, "assistant"));
      }
      expect(() => readFolderlessThreadView(connection, threadId)).toThrow();

      const newest = window(connection, 3);

      expect(turnIndexes(newest.view)).toEqual([7, 8, 9]);
      expect(newest.view.contents.map((content) => content.body).toSorted()).toEqual([
        "Message 7",
        "Message 8",
        "Message 9",
        "Reply 7",
        "Reply 8",
        "Reply 9",
      ]);
      expect(newest).toMatchObject({
        version: 1,
        hasEarlier: true,
        hasLater: false,
        supersededTurnCount: 0,
      });
      connection.close();
    });

    it("returns the page before, after, or ending with a named turn", () => {
      const connection = seedThread(10);

      const before = window(connection, 3, { kind: "before", index: 7 });
      expect(turnIndexes(before.view)).toEqual([4, 5, 6]);
      expect(before).toMatchObject({ hasEarlier: true, hasLater: true });

      const through = window(connection, 3, { kind: "through", index: 2 });
      expect(turnIndexes(through.view)).toEqual([0, 1, 2]);
      expect(through).toMatchObject({ hasEarlier: false, hasLater: true });

      const after = window(connection, 3, { kind: "after", index: 6 });
      expect(turnIndexes(after.view)).toEqual([7, 8, 9]);
      expect(after).toMatchObject({ hasEarlier: true, hasLater: false });
      connection.close();
    });

    it("pages over active turns only and counts the turns an edit superseded", () => {
      // Turn 5 revises turn 2, which leaves 2, 3, and 4 out of the conversation.
      const connection = seedThread(6, { supersedes: new Map([[5, 2]]) });

      const newest = window(connection, 2);
      expect(turnIndexes(newest.view)).toEqual([1, 5]);
      expect(newest).toMatchObject({ hasEarlier: true, supersededTurnCount: 3 });
      expect(turnIndexes(window(connection, 2, { kind: "before", index: 1 }).view)).toEqual([0]);
      connection.close();
    });

    it("answers stale for an anchor that is superseded or not in the thread", () => {
      const connection = seedThread(6, { supersedes: new Map([[5, 2]]) });

      for (const anchor of [3, 40]) {
        expect(
          readFolderlessThreadWindow(connection, threadId, {
            limit: 3,
            anchor: { kind: "before", turnId: decodeFolderlessTurnId(turnId(anchor)) },
          }),
        ).toEqual({ kind: "stale" });
      }
      expect(
        readFolderlessThreadWindow(connection, decodeThreadId(ids.threadB), {
          limit: 3,
          anchor: { kind: "newest" },
        }),
      ).toEqual({ kind: "missing" });
      connection.close();
    });

    it("stops short of its limit once its encoded turns pass the page budget", () => {
      // Each body is encoded twice, as text and as parts, so three of these
      // pass the budget and two do not.
      const large = "x".repeat(Math.ceil(FOLDERLESS_THREAD_WINDOW_BYTES / 5));
      const connection = seedThread(4, {
        bodyOf: (index) => (index >= 1 ? `${large}${String(index)}` : "small"),
      });

      const newest = window(connection, 30);
      expect(turnIndexes(newest.view)).toEqual([2, 3]);
      expect(newest.hasEarlier).toBe(true);
      expect(turnIndexes(window(connection, 30, { kind: "before", index: 2 }).view)).toEqual([
        0, 1,
      ]);

      // One turn larger than the whole budget still makes a page of its own.
      const huge = "y".repeat(900_000);
      const oversized = seedThread(2, {
        bodyOf: (index) => (index === 1 ? huge : "small"),
        replyOf: (index) => (index === 1 ? huge : "small"),
      });
      expect(turnIndexes(window(oversized, 30).view)).toEqual([1]);
      connection.close();
      oversized.close();
    });

    it("carries the page's own attachments, sources, and route receipts", () => {
      const connection = seedThread(6);
      const insertAttachment = (id: string, turn: number | undefined) =>
        connection
          .prepare(
            `INSERT INTO text_attachment_projection (
               attachment_id, thread_id, turn_id, schema_version, attachment_json,
               aggregate_version, last_sequence
             ) VALUES (?, ?, ?, 1, ?, 1, 1)`,
          )
          .run(
            id,
            ids.thread,
            turn === undefined ? null : turnId(turn),
            JSON.stringify({
              id,
              threadId: ids.thread,
              ...(turn === undefined ? {} : { turnId: turnId(turn) }),
              displayName: "notes.txt",
              mediaType: "text/plain",
              byteLength: 4,
              digest: digest("note"),
              status: turn === undefined ? "pending" : "finalized",
              createdAt: now,
            }),
          );
      insertAttachment("86000000-0000-4000-8000-000000000001", 1);
      insertAttachment("86000000-0000-4000-8000-000000000002", undefined);
      const citationId = "87000000-0000-4000-8000-000000000001";
      connection
        .prepare(
          `INSERT INTO text_citation_projection (
             citation_id, thread_id, turn_id, attempt_id, schema_version, citation_json,
             aggregate_version, last_sequence
           ) VALUES (?, ?, ?, ?, 1, ?, 1, 1)`,
        )
        .run(
          citationId,
          ids.thread,
          turnId(1),
          `85000000-0000-4000-8000-${"1".padStart(12, "0")}`,
          JSON.stringify({
            citationId,
            threadId: ids.thread,
            turnId: turnId(1),
            attemptId: `85000000-0000-4000-8000-${"1".padStart(12, "0")}`,
            sourceTitle: "Source",
            sourceUrl: "https://example.com/",
            backend: "searxng",
            retrievedAt: now,
          }),
        );
      const candidate = (modelId: string) => ({
        hostId: "local",
        providerInstanceId: ids.provider,
        modelId,
      });
      const insertDecision = (decisionTurnId: string) =>
        connection
          .prepare(
            `INSERT INTO text_turn_route_projection (
               turn_id, thread_id, schema_version, decision_json, aggregate_version,
               decided_at, last_sequence
             ) VALUES (?, ?, 1, ?, 1, ?, 1)`,
          )
          .run(
            decisionTurnId,
            ids.thread,
            JSON.stringify({
              threadId: ids.thread,
              turnId: decisionTurnId,
              decision: {
                kind: "waiting",
                request: {
                  pool: {
                    candidates: [candidate("model-a"), candidate("model-b")],
                    mixedVendorEnabled: false,
                    fallbackAllowed: false,
                    higherCostFallbackAllowed: false,
                  },
                  requiredCapabilities: [],
                },
                mode: "chat",
                activeHostId: "local",
                parentCandidate: candidate("model-a"),
                eligibility: [
                  {
                    candidate: candidate("model-a"),
                    eligible: false,
                    reasons: ["provider-not-ready"],
                  },
                  {
                    candidate: candidate("model-b"),
                    eligible: false,
                    reasons: ["provider-not-ready"],
                  },
                ],
                reason: "no-eligible-candidate",
                message: "No model in the pool is ready.",
              },
              decidedAt: now,
            }),
            now,
          );
      insertDecision(turnId(1));
      // A waiting receipt whose turn the host never accepted.
      const neverAccepted = "88000000-0000-4000-8000-000000000001";
      insertDecision(neverAccepted);

      const newest = window(connection, 3);
      expect(newest.view.attachments.map((attachment) => attachment.id)).toEqual([
        "86000000-0000-4000-8000-000000000002",
      ]);
      expect(newest.view.citations).toEqual([]);
      expect(newest.view.routeDecisions?.map((decision) => decision.turnId)).toEqual([
        neverAccepted,
      ]);

      const earlier = window(connection, 3, { kind: "before", index: 3 });
      expect(turnIndexes(earlier.view)).toEqual([0, 1, 2]);
      expect(earlier.view.attachments.map((attachment) => attachment.id)).toEqual([
        "86000000-0000-4000-8000-000000000001",
      ]);
      expect(earlier.view.citations.map((citation) => citation.citationId)).toEqual([citationId]);
      expect(earlier.view.routeDecisions?.map((decision) => decision.turnId)).toEqual([turnId(1)]);
      connection.close();
    });
  });
});
