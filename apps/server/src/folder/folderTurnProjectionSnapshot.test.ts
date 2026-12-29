import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FOLDER_TURN_CAPABILITIES,
  decodeProjectId,
  decodeThreadId,
  decodeFolderTurnRequestId,
  type CommittedAppend,
} from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_RESULT_STEERED,
  AGENT_RESULT_STEERING_AGGREGATE_TYPE,
} from "../agentRun/agentResultSteeredRecord";
import {
  HELPER_QUESTION_STEERED,
  HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
} from "../agentRun/helperQuestionSteeredRecord";
import {
  THREAD_MESSAGE_STEERED,
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
} from "../messageQueue/threadMessageSteeredRecord";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  hydrateFolderTurnProjectionFromJournal,
  scanFolderTurns,
  settleFolderTurnsCutOffByRestart,
  FolderTurnProjection,
} from "./folderTurnProjection";
import {
  keepFolderTurnSnapshots,
  readFolderTurnSnapshot,
  FOLDER_TURN_SNAPSHOT_SCHEMA_VERSION,
  writeFolderTurnSnapshot,
} from "./folderTurnProjectionSnapshot";

const now = "2026-12-15T09:00:00.000Z";
const later = "2026-12-15T09:05:00.000Z";
const fingerprint = "build-a";

const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const project = id("d");
const threads = { a: id("a"), b: id("b") } as const;
const requests = { a1: id("1"), a2: id("2"), a3: id("3"), b1: id("4") } as const;
const turnOf = (request: string) => `${request.slice(0, 35)}f`;
const rewindId = id("6");
const lastRewindId = id("0");

interface Row {
  readonly globalSequence: number;
  readonly aggregateType: string;
  readonly aggregateVersion?: number;
  readonly eventName: string;
  readonly eventVersion: number;
  readonly payload: Record<string, unknown>;
}

const accepted = (thread: string, request: string, prompt: string, acceptedAt: string) => ({
  kind: "turn-accepted",
  requestId: request,
  threadId: thread,
  turnId: turnOf(request),
  projectId: project,
  authority: {
    hostId: "local",
    projectId: project,
    bindingRevisionId: id("e"),
    workingDirectory: ".",
    confinementPosture: "project-root-confined",
    providerInstanceId: id("c"),
    modelId: "gpt-5",
  },
  providerSessionId: id("9"),
  prompt,
  capabilities: FOLDER_TURN_CAPABILITIES,
  acceptedAt,
});
const turnKeys = (thread: string, request: string) => ({
  requestId: request,
  threadId: thread,
  turnId: turnOf(request),
});

/**
 * A journal that exercises every kind of state the projection keeps: turns in
 * two threads, notices, every steered record, a rewind taking a turn that was
 * steered into, a turn after the rewind, and a turn a restart would settle.
 */
function fixtureJournal(): ReadonlyArray<Row> {
  const turn = (
    aggregateVersion: number,
    eventName: string,
    payload: Record<string, unknown>,
  ): Omit<Row, "globalSequence"> => ({
    aggregateType: "work-turn",
    aggregateVersion,
    eventName,
    eventVersion: 1,
    payload,
  });
  const steering = (
    aggregateType: string,
    eventName: string,
    payload: Record<string, unknown>,
  ): Omit<Row, "globalSequence"> => ({
    aggregateType,
    aggregateVersion: 1,
    eventName,
    eventVersion: 1,
    payload,
  });
  const rows: ReadonlyArray<Omit<Row, "globalSequence">> = [
    turn(
      1,
      "thread.folder.turn-accepted@1",
      accepted(threads.a, requests.a1, "Review the plan", now),
    ),
    turn(2, "thread.folder.turn-loop-noticed@1", {
      kind: "turn-loop-noticed",
      ...turnKeys(threads.a, requests.a1),
      toolName: "octant_read",
      count: 6,
      occurredAt: now,
    }),
    steering(AGENT_RESULT_STEERING_AGGREGATE_TYPE, AGENT_RESULT_STEERED, {
      kind: "agent-result-steered",
      threadId: threads.a,
      turnKey: requests.a1,
      delivery: {
        kind: "agent-result",
        runId: id("7"),
        runIds: [id("7")],
        runGenerations: [{ runId: id("7"), generation: 1 }],
      },
      body: "A delegated subagent has finished.",
      steeredAt: now,
    }),
    turn(3, "thread.folder.turn-updated@1", {
      kind: "turn-updated",
      ...turnKeys(threads.a, requests.a1),
      status: "completed",
      response: "The plan holds.",
      updatedAt: now,
    }),
    turn(
      1,
      "thread.folder.turn-accepted@1",
      accepted(threads.b, requests.b1, "Draft the notes", now),
    ),
    turn(
      1,
      "thread.folder.turn-accepted@1",
      accepted(threads.a, requests.a2, "Try another way", now),
    ),
    steering(THREAD_MESSAGE_STEERING_AGGREGATE_TYPE, THREAD_MESSAGE_STEERED, {
      kind: "thread-message-steered",
      mode: "work",
      threadId: threads.a,
      turnKey: requests.a2,
      messageId: id("8"),
      body: "Skip the generated files.",
      steeredAt: now,
    }),
    steering(HELPER_QUESTION_STEERING_AGGREGATE_TYPE, HELPER_QUESTION_STEERED, {
      kind: "helper-question-steered",
      threadId: threads.a,
      turnKey: requests.a2,
      runId: id("7"),
      requestId: id("5"),
      steeredAt: now,
    }),
    turn(2, "thread.folder.turn-updated@1", {
      kind: "turn-updated",
      ...turnKeys(threads.a, requests.a2),
      status: "running",
      transcript: [
        { role: "user", text: "Try another way" },
        { role: "assistant", text: "Reading", status: "running" },
      ],
      updatedAt: now,
    }),
    turn(2, "thread.folder.turn-stall-noticed@1", {
      kind: "turn-stall-noticed",
      ...turnKeys(threads.b, requests.b1),
      idleMs: 1_800_000,
      occurredAt: now,
    }),
    turn(1, "thread.folder-rewound@1", {
      kind: "thread-rewound",
      rewindId,
      threadId: threads.a,
      fromRequestId: requests.a1,
      removedRequestIds: [requests.a2],
      rewoundAt: later,
    }),
    turn(1, "thread.folder.turn-accepted@1", accepted(threads.a, requests.a3, "Start over", later)),
    steering(AGENT_RESULT_STEERING_AGGREGATE_TYPE, AGENT_RESULT_STEERED, {
      kind: "agent-result-steered",
      threadId: threads.a,
      turnKey: requests.a3,
      delivery: {
        kind: "agent-result",
        runId: id("7"),
        runIds: [id("7")],
        runGenerations: [{ runId: id("7"), generation: 2 }],
      },
      body: "The second run has finished.",
      steeredAt: later,
    }),
    turn(2, "thread.folder.turn-updated@1", {
      kind: "turn-updated",
      ...turnKeys(threads.a, requests.a3),
      status: "failed",
      response: "Stopped.",
      failure: { category: "rate-limited", message: "The provider asked Octant to slow down." },
      updatedAt: later,
    }),
    // The journal ends with a thread rewound and no turn after it.
    turn(1, "thread.folder-rewound@1", {
      kind: "thread-rewound",
      rewindId: lastRewindId,
      threadId: threads.b,
      fromRequestId: requests.b1,
      removedRequestIds: [requests.b1],
      rewoundAt: later,
    }),
  ];
  // Unrelated rows sit between them, as other aggregates' rows do.
  return rows.map((row, index) => ({ ...row, globalSequence: index * 2 + 2 }));
}

const journalRows = fixtureJournal();
const head = journalRows.at(-1)?.globalSequence ?? 0;

function replayOf(rows: ReadonlyArray<Row>, seen?: Array<number>) {
  return (cursor: {
    readonly afterSequence: number;
    readonly limit: number;
    readonly aggregateType?: string;
  }) => {
    const batch = rows
      .filter(
        (row) =>
          row.globalSequence > cursor.afterSequence &&
          (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
      )
      .slice(0, cursor.limit);
    seen?.push(...batch.map((row) => row.globalSequence));
    return batch;
  };
}

function rebuild(rows: ReadonlyArray<Row>): FolderTurnProjection {
  const projection = new FolderTurnProjection();
  expect(hydrateFolderTurnProjectionFromJournal({ replay: replayOf(rows), projection })).toBe("ok");
  return projection;
}

/** Everything the projection answers, read through its public surface. */
function reads(projection: FolderTurnProjection) {
  const threadIds = Object.values(threads).map((threadId) => decodeThreadId(threadId));
  return {
    turns: Object.values(requests).map((request) =>
      projection.lookup(decodeFolderTurnRequestId(request)),
    ),
    threads: threadIds.map((threadId) => ({
      list: projection.listForThread(threadId),
      latest: projection.latestForThread(threadId),
      rewoundSinceLatest: projection.rewoundSinceLatest(threadId),
      lastSequence: projection.lastSequenceOf(threadId),
    })),
    project: projection.listForProject(decodeProjectId(project)),
    rewinds: [projection.rewind(rewindId), projection.rewind(lastRewindId)],
    settlements: projection.pendingRestartSettlements(later),
  };
}

const temporaryDirectories: Array<string> = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function migratedStore(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-work-snapshot-"));
  temporaryDirectories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

/** A store holding a snapshot of the projection the first `through` rows build. */
function storeWithSnapshotAt(through: number): SqliteConnection {
  const connection = migratedStore();
  writeFolderTurnSnapshot(connection, {
    fingerprint,
    throughSequence: through,
    projection: rebuild(journalRows.filter((row) => row.globalSequence <= through)),
    writtenAt: now,
  });
  return connection;
}

function startFrom(connection: SqliteConnection, journalFingerprint: string) {
  const seen: Array<number> = [];
  const projection = new FolderTurnProjection();
  const snapshot = readFolderTurnSnapshot(connection, journalFingerprint, head);
  expect(
    hydrateFolderTurnProjectionFromJournal({
      replay: replayOf(journalRows, seen),
      projection,
      ...(snapshot === undefined ? {} : { snapshot }),
    }),
  ).toBe("ok");
  return { projection, seen };
}

describe("Folder turns from a full compatibility scan", () => {
  it.each([5, head])(
    "reuses turns through %i and still replays later turns and all steering",
    (through) => {
      const scan = scanFolderTurns();
      for (const row of journalRows) if (row.globalSequence <= through) scan.accept(row);
      const scannedTurns = scan.take();
      if (scannedTurns === undefined) throw new Error("Missing turn projection");
      expect(scan.take()).toBeUndefined();
      const seen: number[] = [];
      expect(
        hydrateFolderTurnProjectionFromJournal({
          projection: scannedTurns.projection,
          scannedTurns,
          replay: replayOf(journalRows, seen),
        }),
      ).toBe("ok");
      expect(seen.toSorted((a, b) => a - b)).toEqual(
        journalRows
          .filter((row) => row.aggregateType !== "work-turn" || row.globalSequence > through)
          .map((row) => row.globalSequence),
      );
      expect(reads(scannedTurns.projection)).toEqual(reads(rebuild(journalRows)));
    },
  );

  it("prefers a current snapshot that already includes earlier steering", () => {
    const scan = scanFolderTurns();
    for (const row of journalRows) scan.accept(row);
    const scannedTurns = scan.take();
    if (!scannedTurns) throw new Error("Missing turn projection");
    const expected = rebuild(journalRows);
    const seen: number[] = [];
    expect(
      hydrateFolderTurnProjectionFromJournal({
        projection: scannedTurns.projection,
        scannedTurns,
        snapshot: { throughSequence: head, state: expected.snapshotState() },
        replay: replayOf(journalRows, seen),
        maxScan: 1,
      }),
    ).toBe("ok");
    expect(seen).toEqual([]);
    expect(reads(scannedTurns.projection)).toEqual(reads(expected));
  });

  it("discards the entire fold on overflow so ordinary replay enforces the cap", () => {
    const scan = scanFolderTurns(1);
    for (const row of journalRows) scan.accept(row);
    expect(scan.take()).toBeUndefined();
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        projection,
        maxScan: 1,
        replay: replayOf(journalRows),
      }),
    ).toBe("snapshot-required");
    expect(projection.latestForThread(decodeThreadId(threads.a))).toBeUndefined();
  });
});

describe("the folder turn snapshot", () => {
  it("a second start replays only Work events recorded after the watermark", () => {
    const through = journalRows[8]?.globalSequence ?? 0;
    const { projection, seen } = startFrom(storeWithSnapshotAt(through), fingerprint);

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((sequence) => sequence > through)).toBe(true);
    expect(reads(projection)).toEqual(reads(rebuild(journalRows)));
  });

  describe("a mismatched watermark rebuilds the Work projection in full", () => {
    const through = journalRows[8]?.globalSequence ?? 0;
    const expectFullRebuild = (connection: SqliteConnection, journalFingerprint = fingerprint) => {
      const { projection, seen } = startFrom(connection, journalFingerprint);
      expect(seen).toContain(journalRows[0]?.globalSequence);
      expect(reads(projection)).toEqual(reads(rebuild(journalRows)));
    };

    it("when another build wrote it", () => {
      expectFullRebuild(storeWithSnapshotAt(through), "build-b");
    });

    it("when it was taken above the journal head", () => {
      const connection = storeWithSnapshotAt(through);
      connection
        .prepare("UPDATE folder_turn_projection_snapshot SET through_sequence = ?")
        .run(head + 1);
      expectFullRebuild(connection);
    });

    it("when its encoding is another version", () => {
      const connection = storeWithSnapshotAt(through);
      connection
        .prepare("UPDATE folder_turn_projection_snapshot SET schema_version = ?")
        .run(FOLDER_TURN_SNAPSHOT_SCHEMA_VERSION + 1);
      expectFullRebuild(connection);
    });

    it("when its state does not decode", () => {
      for (const corrupt of [
        '{"turns": 5}',
        JSON.stringify({
          turns: [{ requestId: requests.a1 }],
          threads: [],
          rewinds: [],
          rewoundSinceLatest: [],
          lastSequences: [],
        }),
      ]) {
        const connection = storeWithSnapshotAt(through);
        connection
          .prepare("UPDATE folder_turn_projection_snapshot SET state_json = ?")
          .run(corrupt);
        expectFullRebuild(connection);
      }
    });
  });

  it("restores to a full rebuild from a snapshot taken after any prefix of the journal", () => {
    const expected = reads(rebuild(journalRows));
    for (let k = 0; k <= journalRows.length; k += 1) {
      const through = k === 0 ? 0 : (journalRows[k - 1]?.globalSequence ?? 0);
      const { projection, seen } = startFrom(storeWithSnapshotAt(through), fingerprint);
      expect(seen.every((sequence) => sequence > through)).toBe(true);
      expect(reads(projection), `snapshot after ${k} rows`).toEqual(expected);
    }
  });

  it("restores what a full rebuild reads when it was saved from memory after a restart settled a turn", () => {
    // A start journals its restart settlements after hydration, so a snapshot
    // saved later carries them from memory, not from a replay.
    const settledRows: Array<Row> = [...journalRows];
    const live = rebuild(journalRows);
    const settled = settleFolderTurnsCutOffByRestart({
      projection: live,
      journal: {
        append: (request) => {
          const { expectedVersion, events } = request as {
            readonly expectedVersion: number;
            readonly events: ReadonlyArray<{
              readonly eventName: string;
              readonly eventVersion: number;
              readonly payload: Record<string, unknown>;
            }>;
          };
          for (const event of events) {
            settledRows.push({
              globalSequence: head + settledRows.length - journalRows.length + 1,
              aggregateType: "work-turn",
              aggregateVersion: expectedVersion + 1,
              eventName: event.eventName,
              eventVersion: event.eventVersion,
              payload: event.payload,
            });
          }
          return { lastSequence: settledRows.at(-1)?.globalSequence ?? head };
        },
      },
      settledAt: later,
      uuid: () => id("7"),
      actorId: id("8"),
    });
    expect(settled.length).toBeGreaterThan(0);
    const through = settledRows.at(-1)?.globalSequence ?? head;
    const connection = migratedStore();
    writeFolderTurnSnapshot(connection, {
      fingerprint,
      throughSequence: through,
      projection: live,
      writtenAt: later,
    });

    const snapshot = readFolderTurnSnapshot(connection, fingerprint, through);
    expect(snapshot).toBeDefined();
    const restored = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: replayOf(settledRows),
        projection: restored,
        ...(snapshot === undefined ? {} : { snapshot }),
      }),
    ).toBe("ok");
    expect(reads(restored)).toEqual(reads(rebuild(settledRows)));
  });

  it("is cleared when a row the projection is built from is rewritten or deleted", () => {
    const connection = storeWithSnapshotAt(head);
    const insert = connection.prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, causation_id, actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, ?, ?, 1, 'fixture', 1, ?, NULL, 'system', ?, ?, '{}')
    `);
    insert.run(id("1"), "browser-page", id("2"), id("3"), id("4"), now);
    insert.run(id("5"), "work-turn", id("6"), id("7"), id("8"), now);
    const snapshot = () => readFolderTurnSnapshot(connection, fingerprint, head);

    connection.prepare("DELETE FROM event_journal WHERE stream = 'browser-page'").run();
    expect(snapshot()).toBeDefined();
    connection.prepare("UPDATE event_journal SET payload_json = '{\"x\":1}'").run();
    expect(snapshot()).toBeUndefined();

    writeFolderTurnSnapshot(connection, {
      fingerprint,
      throughSequence: head,
      projection: rebuild(journalRows),
      writtenAt: now,
    });
    connection.prepare("DELETE FROM event_journal WHERE stream = 'work-turn'").run();
    expect(snapshot()).toBeUndefined();
  });
});

describe("keeping the folder turn snapshot", () => {
  function keeper(
    input: {
      readonly eventInterval?: number;
      readonly before?: (connection: SqliteConnection) => void;
    } = {},
  ) {
    const connection = migratedStore();
    input.before?.(connection);
    const projection = rebuild(journalRows);
    let journalHead = head;
    const listeners = new Set<(append: CommittedAppend) => void>();
    const timers: Array<() => void> = [];
    const kept = keepFolderTurnSnapshots({
      connection,
      journal: {
        headSequence: () => journalHead,
        subscribeCommitted: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      projection,
      fingerprint,
      clock: () => later,
      ...(input.eventInterval === undefined ? {} : { eventInterval: input.eventInterval }),
      schedule: (write) => {
        timers.push(write);
        return () => timers.splice(timers.indexOf(write), 1);
      },
    });
    let rowNumber = 0;
    const commit = (aggregateType: string) => {
      journalHead += 1;
      rowNumber += 1;
      const rowId = (digit: string) =>
        `${id(digit).slice(0, 30)}${String(rowNumber).padStart(6, "0")}`;
      connection
        .prepare(`
          INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
            correlation_id, causation_id, actor_kind, actor_id, occurred_at, payload_json
          ) VALUES (?, ?, ?, 1, 'fixture', 1, ?, NULL, 'system', ?, ?, '{}')
        `)
        .run(rowId("1"), aggregateType, rowId("2"), rowId("3"), id("4"), now);
      for (const listener of listeners) {
        listener({ events: [{ aggregateType, globalSequence: journalHead }] } as never);
      }
    };
    const runTimers = () => {
      for (const write of timers.splice(0)) write();
    };
    const saved = () => readFolderTurnSnapshot(connection, fingerprint, journalHead);
    return { connection, projection, kept, commit, runTimers, saved, timers };
  }

  it("saves the projection after start without writing inside the start", () => {
    const { saved, runTimers, projection } = keeper();
    expect(saved()).toBeUndefined();
    runTimers();
    expect(saved()?.throughSequence).toBe(head);
    const restored = new FolderTurnProjection();
    restored.restore(saved()?.state);
    expect(reads(restored)).toEqual(reads(projection));
  });

  it("saves again after the event interval and at a clean stop, and only Work rows count", () => {
    const { saved, runTimers, commit, kept, timers } = keeper({ eventInterval: 2 });
    runTimers();
    commit("code-operation");
    commit("work-turn");
    expect(timers).toHaveLength(0);
    commit("thread-message-steering");
    expect(timers).toHaveLength(1);
    runTimers();
    expect(saved()?.throughSequence).toBe(head + 3);
    commit("work-turn");
    kept.close();
    expect(saved()?.throughSequence).toBe(head + 4);
  });

  it("stops saving once rows the projection holds were deleted, so a purge is not saved back", () => {
    const { connection, saved, runTimers, commit, kept } = keeper({
      before: (store) =>
        store
          .prepare(`
            INSERT INTO event_journal (
              event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
              correlation_id, causation_id, actor_kind, actor_id, occurred_at, payload_json
            ) VALUES (?, 'work-turn', ?, 1, 'fixture', 1, ?, NULL, 'system', ?, ?, '{}')
          `)
          .run(id("1"), id("2"), id("3"), id("4"), now),
    });
    runTimers();
    expect(saved()).toBeDefined();
    // A purge deletes the thread's rows; memory still holds its turns.
    connection.prepare("DELETE FROM event_journal").run();
    expect(saved()).toBeUndefined();
    commit("work-turn");
    kept.close();
    expect(saved()).toBeUndefined();
  });

  it("never saves a projection that missed a live event", () => {
    const { saved, runTimers, projection } = keeper();
    expect(() =>
      projection.apply({
        ...accepted(threads.a, id("5"), " not trimmed ", now),
      } as never),
    ).toThrow();
    runTimers();
    expect(saved()).toBeUndefined();
  });

  it("rejects legacy snapshots missing turnLastSequences and rebuilds identical per-request sequences before a routine turn", () => {
    const userReq = id("1");
    const routineReq = id("2");
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: id("9"), change: "finished" as const },
    };
    const baseRows: ReadonlyArray<Row> = [
      {
        globalSequence: 2,
        aggregateType: "work-turn",
        aggregateVersion: 1,
        eventName: "thread.folder.turn-accepted@1",
        eventVersion: 1,
        payload: accepted(threads.a, userReq, "Coordinate the pass", now),
      },
      {
        globalSequence: 4,
        aggregateType: "work-turn",
        aggregateVersion: 2,
        eventName: "thread.folder.turn-updated@1",
        eventVersion: 1,
        payload: {
          kind: "turn-updated",
          ...turnKeys(threads.a, userReq),
          status: "completed",
          response: "User reply finished.",
          updatedAt: now,
        },
      },
    ];
    const withRoutineRows: ReadonlyArray<Row> = [
      ...baseRows,
      {
        globalSequence: 6,
        aggregateType: "work-turn",
        aggregateVersion: 1,
        eventName: "thread.folder.turn-accepted@1",
        eventVersion: 1,
        payload: {
          ...accepted(threads.a, routineReq, "Worker finished", later),
          sender: routineSender,
        },
      },
      {
        globalSequence: 8,
        aggregateType: "work-turn",
        aggregateVersion: 2,
        eventName: "thread.folder.turn-updated@1",
        eventVersion: 1,
        payload: {
          kind: "turn-updated",
          ...turnKeys(threads.a, routineReq),
          status: "completed",
          response: "Noted.",
          updatedAt: later,
        },
      },
    ];

    // 1. Live / full replay reference.
    const fullReplay = rebuild(withRoutineRows);
    expect(fullReplay.turnLastSequenceOf(decodeFolderTurnRequestId(userReq))).toBe(4);
    expect(fullReplay.turnLastSequenceOf(decodeFolderTurnRequestId(routineReq))).toBe(8);

    // 2. Current snapshot restore followed by routine turn replay.
    const baseSnapshotState = rebuild(baseRows).snapshotState();
    const fromCurrentSnapshot = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: replayOf(withRoutineRows),
        projection: fromCurrentSnapshot,
        snapshot: { throughSequence: 4, state: baseSnapshotState },
      }),
    ).toBe("ok");
    expect(fromCurrentSnapshot.turnLastSequenceOf(decodeFolderTurnRequestId(userReq))).toBe(4);
    expect(fromCurrentSnapshot.turnLastSequenceOf(decodeFolderTurnRequestId(routineReq))).toBe(8);

    // 3. Legacy snapshot missing `turnLastSequences` must be rejected and trigger full journal rebuild.
    const { turnLastSequences: _omitted, ...legacyState } = baseSnapshotState;
    expect(() => new FolderTurnProjection().restore(legacyState)).toThrow();
    const seenFromLegacy: number[] = [];
    const fromLegacySnapshot = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: replayOf(withRoutineRows, seenFromLegacy),
        projection: fromLegacySnapshot,
        snapshot: { throughSequence: 4, state: legacyState },
      }),
    ).toBe("ok");
    expect(seenFromLegacy).toContain(2);
    expect(fromLegacySnapshot.turnLastSequenceOf(decodeFolderTurnRequestId(userReq))).toBe(4);
    expect(fromLegacySnapshot.turnLastSequenceOf(decodeFolderTurnRequestId(routineReq))).toBe(8);
  });
});
