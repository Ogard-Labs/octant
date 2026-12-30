import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeThreadRetentionThreadId,
  decodeEventActor,
  decodeProjectId,
  decodeCodeCheckoutId,
  decodeCodeFileId,
  decodeCodeRuntimeWorkId,
  decodeThreadId,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  USAGE_RESUME_SETTLED,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  CHECKOUT_SETTINGS_AGGREGATE_ID,
  checkoutProjectHasThreadHistory,
  readCodeCheckout,
  readCheckoutCoordinatorThreads,
  readCheckoutThreadsWithIssueHistory,
  readManagedWorktreeThreads,
  readPullRequestSettleCandidates,
  readSettledThreadsWithCheckout,
  readCodeCheckouts,
  readCodeFileReference,
  readCodeFileReferences,
  readCodeFileReferencesByContentId,
  readCheckoutRuntimeWork,
  readCheckoutRuntimeWorks,
  readCheckoutRuntimeWorksForThreads,
  readCodeCheckoutsById,
  readCheckoutSettings,
  readThreadWithCheckout,
  readThreadsWithCheckout,
  readArchivedThreadsWithCheckout,
  readListedThreadsWithCheckout,
  readCheckoutThreadsWithOwnWorkingDirectory,
  readCheckoutThreadActivity,
  readCheckoutThreadView,
  reconcileCheckoutThreadRestart,
} from "./checkoutThreadProjection";
import { Journal } from "./journal";
import { ThreadLinkedIssueStore } from "../trackerIssues/threadLinkedIssueStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { keptRowsOf } from "./keptRows";
import { makePersistenceLive, Persistence, type PersistenceService } from "./persistenceService";
import { erasePurgedThread } from "./threadPurge";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";

const directories: Array<string> = [];
const now = "2026-07-20T22:00:00.000Z";
const ids = {
  actor: "81000000-0000-4000-8000-000000000001",
  correlation: "81000000-0000-4000-8000-000000000002",
  thread: "81000000-0000-4000-8000-000000000003",
  project: "81000000-0000-4000-8000-000000000004",
  binding: "81000000-0000-4000-8000-000000000005",
  checkout: "81000000-0000-4000-8000-000000000006",
  receipt: "81000000-0000-4000-8000-000000000007",
  provider: "81000000-0000-4000-8000-000000000008",
  file: "81000000-0000-4000-8000-000000000009",
  content: "81000000-0000-4000-8000-000000000010",
  runtime: "81000000-0000-4000-8000-000000000011",
  runtimeNewer: "81000000-0000-4000-8000-000000000012",
  runtimeAmbiguous: "81000000-0000-4000-8000-000000000013",
  operation: "81000000-0000-4000-8000-000000000014",
} as const;
const repositoryId = `repo_${"a".repeat(64)}`;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("CheckoutThreadProjection", () => {
  it("keeps a private folder reserved when only the erased thread's tombstone remains", () => {
    const { connection, journal } = openStore();
    try {
      const id = decodeProjectId(ids.project);
      expect(checkoutProjectHasThreadHistory(connection, id)).toBe(false);
      appendFixture(journal);
      expect(checkoutProjectHasThreadHistory(connection, id)).toBe(true);
      erasePurgedThread({
        connection,
        mode: "code",
        threadId: decodeThreadRetentionThreadId(ids.thread),
      });
      connection
        .prepare(`INSERT INTO thread_purge_tombstone
        (mode, thread_id, project_id, purged_at, last_sequence) VALUES ('code', ?, ?, ?, 1)`)
        .run(ids.thread, ids.project, now);
      expect(readThreadsWithCheckout(connection)).toEqual([]);
      expect(checkoutProjectHasThreadHistory(connection, id)).toBe(true);
    } finally {
      connection.close();
    }
  });

  it("projects strict metadata-only Code state and exposes typed reads", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);

      expect(readCheckoutSettings(connection)?.settings.defaultExecutionPolicy).toBe(
        "approval-gated",
      );
      expect(readThreadWithCheckout(connection, decodeThreadId(ids.thread))?.title).toBe(
        "Persistence notes",
      );
      expect(
        readThreadWithCheckout(connection, decodeThreadId(ids.thread))?.providerHandoff,
      ).toEqual({
        previousProviderInstanceId: ids.provider,
        previousModelId: "model-a",
        nextProviderInstanceId: ids.provider,
        nextModelId: "model-b",
        changedAt: now,
      });
      expect(readThreadsWithCheckout(connection).map(({ id }) => String(id))).toEqual([ids.thread]);
      expect(readCodeCheckout(connection, decodeCodeCheckoutId(ids.checkout))?.availability).toBe(
        "available",
      );
      expect(readCodeFileReference(connection, decodeCodeFileId(ids.file))).toMatchObject({
        id: ids.file,
        contentId: ids.content,
        digest: "c".repeat(64),
        byteLength: 12,
        state: "available",
        version: 1,
      });
      expect(readCodeFileReferences(connection, decodeThreadId(ids.thread))).toHaveLength(1);
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(ids.runtime)),
      ).toMatchObject({
        id: ids.runtime,
        state: "running",
      });
      expect(readCheckoutRuntimeWorks(connection, decodeThreadId(ids.thread))).toHaveLength(1);
      expect(readCheckoutThreadView(connection, decodeThreadId(ids.thread))).toMatchObject({
        thread: { id: ids.thread },
        checkout: { id: ids.checkout },
        lastSequence: 2,
      });

      const persisted = JSON.stringify({
        settings: connection.prepare("SELECT * FROM checkout_settings_projection").all(),
        threads: connection
          .prepare("SELECT * FROM thread_projection WHERE stream = 'thread.checkout'")
          .all(),
        checkouts: connection.prepare("SELECT * FROM checkout_projection").all(),
        files: connection.prepare("SELECT * FROM checkout_file_projection").all(),
        runtime: connection.prepare("SELECT * FROM checkout_runtime_projection").all(),
      });
      expect(persisted).not.toContain("/private/");
      expect(persisted).not.toContain("private bytes");
    } finally {
      connection.close();
    }
  });

  it("replays old Code settings and the two clone choices through the same settings event", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      const saved = readCheckoutSettings(connection)?.settings;
      if (saved === undefined) throw new Error("Expected Code settings");
      expect(saved.worktrees?.cloneDependencies).toBeUndefined();
      expect(saved.cloneEnvFilesProjectIds).toBeUndefined();
      const settings = {
        ...saved,
        version: 2,
        worktrees: {
          cloneDependencies: false,
          byProject: { [ids.project]: { cloneDependencies: true } },
        },
        cloneEnvFilesProjectIds: [ids.project],
      };
      journal.append({
        aggregate: {
          aggregateType: "checkout-settings",
          aggregateId: CHECKOUT_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: 1,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000107",
            eventName: "checkout.settings-updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "system", actorId: ids.actor },
            occurredAt: now,
            payload: { kind: "settings-updated", settings },
          },
        ],
      });
      expect(readCheckoutSettings(connection)?.settings).toEqual(settings);
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readCheckoutSettings(connection)?.settings).toEqual(settings);
    } finally {
      connection.close();
    }
  });

  it("rebuilds idempotently from journal sequence zero", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      const expected = projectedRows(connection);

      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(projectedRows(connection)).toEqual(expected);
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(projectedRows(connection)).toEqual(expected);
    } finally {
      connection.close();
    }
  });

  it("F3: deletes the checkout projection on a compensating checkout-removed event", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      // The fixture appends a checkout-observed; verify it is present.
      expect(readCodeCheckout(connection, decodeCodeCheckoutId(ids.checkout))).toBeDefined();

      // Append a compensating checkout-removed.
      journal.append({
        aggregate: { aggregateType: "code-checkout", aggregateId: ids.checkout },
        expectedVersion: 1,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000110",
            eventName: "checkout.removed@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "system", actorId: ids.actor },
            occurredAt: now,
            payload: { kind: "checkout-removed", checkoutId: ids.checkout },
          },
        ],
      });
      rebuildProjection({ connection, journal, projection, clock: () => now });

      // The checkout is gone from the projection; replay cannot expose it.
      expect(readCodeCheckout(connection, decodeCodeCheckoutId(ids.checkout))).toBeUndefined();
      expect(readCodeCheckouts(connection)).toEqual([]);
    } finally {
      connection.close();
    }
  });

  it("projects the durable failed terminal file state at the next aggregate version", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const current = readCodeFileReference(connection, decodeCodeFileId(ids.file));
      if (current === undefined) throw new Error("file fixture missing");
      journal.append({
        aggregate: { aggregateType: "code-file", aggregateId: ids.file },
        expectedVersion: 1,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000012",
            eventName: "thread.checkout.file-reference-updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "system", actorId: ids.actor },
            occurredAt: now,
            payload: {
              kind: "file-reference-updated",
              file: { ...current, state: "failed", version: 2 },
            },
          },
        ],
      });

      expect(readCodeFileReference(connection, decodeCodeFileId(ids.file))).toMatchObject({
        state: "failed",
        version: 2,
      });
    } finally {
      connection.close();
    }
  });

  it("advances a thread's activity sequence for a provider turn that moves nothing on the thread", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const threadId = decodeThreadId(ids.thread);
      const versionBefore = readThreadWithCheckout(connection, threadId)?.version;
      const updatedAtBefore = readThreadWithCheckout(connection, threadId)?.updatedAt;
      expect(readCheckoutThreadActivity(connection)).toEqual([]);

      appendOperationEvent(journal, 1, "running");
      const [first] = readCheckoutThreadActivity(connection);
      expect(String(first?.threadId)).toBe(ids.thread);
      expect(first?.lastSequence).toBeGreaterThan(0);
      expect(readCheckoutThreadActivity(connection)[0]).toBe(first);

      appendOperationEvent(journal, 2, "completed");
      const [second] = readCheckoutThreadActivity(connection);
      expect(second).not.toBe(first);
      // The turn finishing is exactly the moment an unread mark has to notice,
      // and it is invisible on the thread aggregate: same version, same
      // `updatedAt`, higher activity sequence.
      expect(second?.lastSequence).toBeGreaterThan(first!.lastSequence);
      expect(readThreadWithCheckout(connection, threadId)?.version).toBe(versionBefore);
      expect(readThreadWithCheckout(connection, threadId)?.updatedAt).toBe(updatedAtBefore);
    } finally {
      connection.close();
    }
  });

  it("keeps when a thread's last turn moved apart from its latest operation event", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      let expected: string | null = null;
      TURN_AND_OTHER_EVENTS.forEach(([event, turn], index) => {
        const occurredAt = `2026-07-${10 + index}T09:00:00.000Z`;
        const before = readCheckoutThreadActivity(connection)[0]?.lastSequence ?? 0;
        appendOperationEvent(journal, index + 1, "running", event, occurredAt);
        if (turn) expected = occurredAt;
        // Every operation event moves the sequence a read cursor compares
        // against; only a turn moving sets the time a list ages the thread by.
        const [activity] = readCheckoutThreadActivity(connection);
        expect(activity?.lastSequence).toBeGreaterThan(before);
        expect(activity?.lastTurnAt ?? null).toBe(expected);
      });
      expect(expected).toBe("2026-07-18T09:00:00.000Z");

      const rows = projectedRows(connection);
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(projectedRows(connection)).toEqual(rows);
    } finally {
      connection.close();
    }
  });

  it("fills an existing thread's last turn from the journal as the projection would", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const migration = MIGRATIONS.find(({ name }) => name === "record_code_thread_last_turn");
      if (migration === undefined) throw new Error("migration missing");
      const backfill = migration.sql
        .slice(migration.sql.indexOf("UPDATE code_thread_activity_projection"))
        .replaceAll("code_thread_activity_projection", "checkout_activity_projection");
      TURN_AND_OTHER_EVENTS.forEach(([event], index) => {
        appendOperationEvent(
          journal,
          index + 1,
          "running",
          event,
          `2026-07-${10 + index}T09:00:00.000Z`,
        );
        // What the projection keeps as it applies each event is what the
        // migration writes for a store that journaled them before it.
        const projected = lastTurnAtOf(connection);
        connection.exec("UPDATE checkout_activity_projection SET last_turn_at = NULL");
        connection.exec(backfill);
        expect(lastTurnAtOf(connection)).toBe(projected);
      });
      expect(lastTurnAtOf(connection)).toBe("2026-07-18T09:00:00.000Z");
    } finally {
      connection.close();
    }
  });

  it("rebuilds the same rows from a journal whose asks were settled after their turn ended", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      appendOperationEvent(journal, 1, "running");
      appendOperationEvent(journal, 2, "completed");
      appendOperationEvent(journal, 3, "completed", {
        kind: "input-settled",
        ask: "question",
        requestId: "left-question",
        resolution: "unanswered",
      });
      appendOperationEvent(journal, 4, "completed", {
        kind: "input-settled",
        ask: "approval",
        requestId: ids.operation,
        resolution: "interrupted",
      });
      const expected = projectedRows(connection);

      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(projectedRows(connection)).toEqual(expected);
    } finally {
      connection.close();
    }
  });

  it("fails closed when a persisted Code projection row has a future schema version", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      connection
        .prepare("UPDATE checkout_file_projection SET schema_version = 2 WHERE file_id = ?")
        .run(ids.file);

      expect(() => readCodeFileReference(connection, decodeCodeFileId(ids.file))).toThrow(
        "unsupported Code projection schema version",
      );
    } finally {
      connection.close();
    }
  });
});

describe("reconcileCheckoutThreadRestart", () => {
  it.each([
    ["running", false],
    ["running", true],
    ["waiting", false],
    ["completed", false],
    ["interrupted", false],
    ["failed", false],
  ] as const)(
    "recovers a %s provider turn after prior recovery %s without changing recorded events",
    (state, previouslyReconciled) => {
      const { connection, journal } = openStore();
      try {
        appendFixture(journal);
        if (previouslyReconciled) {
          reconcileCheckoutThreadRestart({
            connection,
            journal,
            reconciledAt: "2026-07-21T07:00:00.000Z",
          });
        }
        const aggregate = { aggregateType: "code-operation", aggregateId: ids.runtime };
        journal.append({
          aggregate,
          expectedVersion: 0,
          events: [
            {
              eventId: "8100000c-0000-4000-8000-000000000001",
              eventName: "thread.checkout.operation-event-recorded@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system", actorId: ids.actor },
              occurredAt: now,
              payload: {
                threadId: ids.thread,
                operationId: ids.runtime,
                cursor: 1,
                occurredAt: now,
                event: { kind: "operation-state", state },
              },
            },
          ],
        });
        const nativeEvent = {
          kind: "provider-session-ready",
          sessionId: ids.runtime,
          providerInstanceId: ids.provider,
          modelId: "model-a",
          checkoutId: ids.checkout,
          resumeCursor: { driverKind: "pi", value: "original-native-session" },
        };
        journal.append({
          aggregate,
          expectedVersion: 1,
          events: [
            {
              eventId: "8100000c-0000-4000-8000-000000000002",
              eventName: "thread.checkout.operation-event-recorded@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system", actorId: ids.actor },
              occurredAt: now,
              payload: {
                threadId: ids.thread,
                operationId: ids.runtime,
                cursor: 2,
                occurredAt: now,
                event: nativeEvent,
              },
            },
          ],
        });
        const replay = () => journal.replayAggregate({ ...aggregate, afterVersion: 0, limit: 100 });
        const original = replay();
        const recovery = { connection, journal, reconciledAt: "2026-07-21T08:00:00.000Z" };
        reconcileCheckoutThreadRestart(recovery);
        const recovered = replay();
        expect(recovered.slice(0, original.length)).toEqual(original);
        expect(
          recovered.map((entry) => decodeCodeOperationEventFrame(entry.payload).event),
        ).toEqual([
          { kind: "operation-state", state },
          nativeEvent,
          ...(state === "running" ? [{ kind: "operation-state", state: "waiting" }] : []),
        ]);
        reconcileCheckoutThreadRestart(recovery);
        expect(replay()).toEqual(recovered);
      } finally {
        connection.close();
      }
    },
  );

  it.each([
    ["running", "running"],
    ["waiting", "waiting"],
    ["completed", "completed"],
  ] as const)(
    "interrupts a %s turn left in a remote folder, since no session can return to it",
    (operationState, workState) => {
      const { connection, journal } = openStore();
      try {
        appendFixture(journal, { remote: true });
        if (workState !== "running") {
          journal.append({
            aggregate: { aggregateType: "code-runtime", aggregateId: ids.runtime },
            expectedVersion: 1,
            events: [
              {
                eventId: "8100000d-0000-4000-8000-000000000001",
                eventName: "thread.checkout.runtime-work-updated@1",
                eventVersion: 1,
                correlationId: ids.correlation,
                actor: { kind: "system", actorId: ids.actor },
                occurredAt: now,
                payload: {
                  kind: "runtime-work-updated",
                  work: {
                    id: ids.runtime,
                    threadId: ids.thread,
                    kind: "provider-turn",
                    state: workState,
                    updatedAt: now,
                  },
                },
              },
            ],
          });
        }
        const aggregate = { aggregateType: "code-operation", aggregateId: ids.runtime };
        journal.append({
          aggregate,
          expectedVersion: 0,
          events: [
            {
              eventId: "8100000d-0000-4000-8000-000000000002",
              eventName: "thread.checkout.operation-event-recorded@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system", actorId: ids.actor },
              occurredAt: now,
              payload: {
                threadId: ids.thread,
                operationId: ids.runtime,
                cursor: 1,
                occurredAt: now,
                event: { kind: "operation-state", state: operationState },
              },
            },
          ],
        });
        const replay = () => journal.replayAggregate({ ...aggregate, afterVersion: 0, limit: 100 });
        const recovery = { connection, journal, reconciledAt: "2026-07-21T08:00:00.000Z" };
        reconcileCheckoutThreadRestart(recovery);
        const events = replay().map((entry) => decodeCodeOperationEventFrame(entry.payload).event);
        const work = readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(ids.runtime));
        if (operationState === "completed") {
          // A settled turn has nothing left to end.
          expect(events).toEqual([{ kind: "operation-state", state: "completed" }]);
          expect(work?.state).toBe("completed");
        } else {
          // Nothing waits for a session that is gone: the turn reads as
          // stopped, not waiting for a resume that cannot reach the target.
          expect(events).toEqual([
            { kind: "operation-state", state: operationState },
            {
              kind: "operation-state",
              state: "interrupted",
              failure: {
                category: "failed",
                message: expect.stringContaining("no longer supported"),
              },
            },
          ]);
          expect(work?.state).toBe("interrupted");
        }
        const settled = replay();
        reconcileCheckoutThreadRestart(recovery);
        expect(replay()).toEqual(settled);
      } finally {
        connection.close();
      }
    },
  );

  it("reads many threads' work records and checkouts in one statement each, the same rows the per-thread reads give", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      for (const [id, state] of [
        [ids.runtimeNewer, "completed"],
        [ids.runtimeAmbiguous, "ambiguous"],
      ] as const) {
        journal.append({
          aggregate: { aggregateType: "code-runtime", aggregateId: id },
          expectedVersion: 0,
          events: [
            {
              eventId: crypto.randomUUID(),
              eventName: "thread.checkout.runtime-work-updated@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system" as const, actorId: ids.actor },
              occurredAt: now,
              payload: {
                kind: "runtime-work-updated",
                work: { id, threadId: ids.thread, kind: "git", state, updatedAt: now },
              },
            },
          ],
        });
      }
      const threadId = decodeThreadId(ids.thread);
      const unknown = Array.from({ length: 1_000 }, (_, index) =>
        decodeThreadId(`82000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
      );
      const prepared: Array<string> = [];
      const counted = {
        ...connection,
        prepare: (sql: string) => {
          prepared.push(sql);
          return connection.prepare(sql);
        },
      };

      const few = readCheckoutRuntimeWorksForThreads(counted, [threadId]);
      const fewStatements = prepared.length;
      const many = readCheckoutRuntimeWorksForThreads(counted, [threadId, ...unknown, threadId]);

      expect(many.get(ids.thread)).toEqual(readCheckoutRuntimeWorks(connection, threadId));
      expect(few.get(ids.thread)).toEqual(many.get(ids.thread));
      expect(many.get(String(unknown[0]))).toEqual([]);
      expect(prepared.length - fewStatements).toBe(fewStatements);
      expect(fewStatements).toBe(1);

      const checkoutId = decodeCodeCheckoutId(ids.checkout);
      const checkouts = readCodeCheckoutsById(connection, [
        checkoutId,
        decodeCodeCheckoutId("82000000-0000-4000-8000-0000000000ff"),
      ]);
      expect([...checkouts.keys()]).toEqual([ids.checkout]);
      expect(checkouts.get(ids.checkout)).toEqual(readCodeCheckout(connection, checkoutId));
    } finally {
      connection.close();
    }
  });

  it("keeps the listed checkout threads of a store with 5,000 archived ones under 3 MB", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      connection
        .prepare(
          `WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < 6000),
             keyed(n, id, lifecycle) AS (
               SELECT n, '84000000-0000-4000-8000-' || printf('%012d', n),
                 CASE WHEN n <= 1000 THEN 'active' ELSE 'archived' END FROM rows)
           INSERT INTO thread_projection
             (stream, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
              aggregate_version, updated_at, last_sequence)
           SELECT 'thread.checkout', keyed.id, source.project_id, source.checkout_id, keyed.lifecycle, source.schema_version,
                  json_set(source.thread_json, '$.id', keyed.id, '$.lifecycle', keyed.lifecycle),
                  source.aggregate_version, source.updated_at, source.last_sequence
           FROM keyed, (SELECT * FROM thread_projection WHERE stream = 'thread.checkout') AS source WHERE source.thread_id = ?`,
        )
        .run(ids.thread);

      const listed = readListedThreadsWithCheckout(connection);

      expect(listed).toHaveLength(1_001);
      expect(JSON.stringify(listed).length).toBeLessThan(3 * 1024 * 1024);
    } finally {
      connection.close();
    }
  });

  it("lists only threads that are not archived and pages the archived ones newest first", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const clone = (
        index: number,
        updatedAt: string,
        quietUpdate?: { readonly at: string; readonly activityAt: string },
      ) => {
        const id = `83000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
        connection
          .prepare(
            `INSERT INTO thread_projection
               (stream, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
                aggregate_version, updated_at, last_sequence)
             SELECT 'thread.checkout', ?, project_id, checkout_id, 'archived', schema_version,
                    json_patch(thread_json, ?), aggregate_version, ?, last_sequence
             FROM thread_projection WHERE stream = 'thread.checkout' AND thread_id = ?`,
          )
          .run(
            id,
            JSON.stringify({ id, lifecycle: "archived", updatedAt, quietUpdate }),
            updatedAt,
            ids.thread,
          );
      };
      const day = (n: number) => `2026-01-0${n}T00:00:00.000Z`;
      // Only the oldest thread's pin is still current. The newer thread
      // moved again after its rename, so its quiet update has lapsed.
      clone(1, day(8), { at: day(8), activityAt: day(1) });
      clone(2, day(2));
      clone(3, day(3));
      clone(4, day(4));
      clone(5, day(5), { at: day(2), activityAt: day(1) });
      clone(6, day(5));
      const listed = readListedThreadsWithCheckout(connection);
      const first = readArchivedThreadsWithCheckout(connection, { limit: 3 });
      const last = first.at(-1);
      const second = readArchivedThreadsWithCheckout(connection, {
        limit: 10,
        before: { order: "activity", timestamp: String(last?.updatedAt), id: String(last?.id) },
      });

      expect(listed.map((thread) => String(thread.id))).toEqual([ids.thread]);
      expect(first.map((thread) => String(thread.id).slice(-1))).toEqual(["5", "6", "4"]);
      expect(second.map((thread) => String(thread.id).slice(-1))).toEqual(["3", "2", "1"]);
      expect(readThreadsWithCheckout(connection)).toHaveLength(7);
    } finally {
      connection.close();
    }
  });

  it("hydrates only coordinator candidates and workers, including a planner and archived workers", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      for (let index = 1; index <= 4; index++) cloneThread(connection, index);
      const kept = keptRowsOf(connection).threads;
      const before = kept.decodes;
      expect(readCheckoutCoordinatorThreads(connection)).toEqual([]);
      expect(kept.decodes).toBe(before);

      const id = (index: number) => `85000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      const update = connection.prepare(
        "UPDATE thread_projection SET thread_json = json_patch(thread_json, ?), lifecycle = ? WHERE stream = 'thread.checkout' AND thread_id = ?",
      );
      update.run(JSON.stringify({ coordinator: true }), "active", id(1));
      update.run(JSON.stringify({ coordinatorThreadId: id(1) }), "active", id(2));
      update.run(
        JSON.stringify({ coordinatorThreadId: id(1), lifecycle: "archived" }),
        "archived",
        id(3),
      );
      const candidates = () =>
        readCheckoutCoordinatorThreads(connection).map((thread) => String(thread.id));
      expect(candidates()).toEqual([id(1), id(2), id(3)]);
      const direction = {
        directionId: id(9),
        coordinatorThreadId: id(1),
        since: "2026-12-30T10:00:00.000Z",
      };
      update.run(JSON.stringify({ coordinatorDirection: direction }), "active", id(4));
      expect(candidates()).toEqual([id(1), id(2), id(3), id(4)]);
      update.run(JSON.stringify({ coordinatorDirection: null }), "active", id(4));
      expect(candidates()).toEqual([id(1), id(2), id(3)]);
      designatePlanner(journal, id(4));
      expect(candidates()).toEqual([id(1), id(2), id(3), id(4)]);
      update.run(JSON.stringify({ lifecycle: "archived" }), "archived", id(4));
      expect(candidates()).toEqual([id(1), id(2), id(3)]);
    } finally {
      connection.close();
    }
  });

  it("narrows the startup sweeps to relevant checkouts, settled threads and issue history", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const thread = readThreadWithCheckout(connection, decodeThreadId(ids.thread));
      expect(readManagedWorktreeThreads(connection)).toEqual([thread]);
      expect(readSettledThreadsWithCheckout(connection)).toEqual([]);
      expect(readCheckoutThreadsWithIssueHistory(connection)).toEqual([]);
      const links = new ThreadLinkedIssueStore({
        connection,
        journal,
        clock: () => now,
        uuid: randomUUID,
        actor: decodeEventActor({ kind: "system", actorId: ids.actor }),
      });
      const issue = { forge: "github", owner: "acme", repository: "app", number: 1 } as const;
      links.link(ids.thread, issue, "person");
      expect(readCheckoutThreadsWithIssueHistory(connection)).toEqual([thread]);
      links.unlink(ids.thread, issue);
      expect(readCheckoutThreadsWithIssueHistory(connection)).toEqual([thread]);
      connection
        .prepare(
          "UPDATE thread_projection SET thread_json = json_set(thread_json, '$.completedAt', ?) WHERE stream = 'thread.checkout'",
        )
        .run(now);
      expect(readSettledThreadsWithCheckout(connection).map((row) => row.id)).toEqual([ids.thread]);
      connection.exec(`
        UPDATE thread_projection SET lifecycle = 'archived', thread_json = json_set(thread_json, '$.lifecycle', 'archived') WHERE stream = 'thread.checkout';
      `);
      expect(readSettledThreadsWithCheckout(connection)).toEqual([]);
      expect(readManagedWorktreeThreads(connection).map((row) => row.id)).toEqual([ids.thread]);
      connection.exec(`
        UPDATE checkout_projection SET checkout_json = json_remove(
          json_set(checkout_json, '$.kind', 'existing-worktree'), '$.ownershipReceiptId'
        );
      `);
      expect(readManagedWorktreeThreads(connection)).toEqual([]);
    } finally {
      connection.close();
    }
  });

  it("checks for PR evidence in both the refresh cache and the indexed operation journal", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      cloneThread(connection, 1);
      const cachedId = decodeThreadId("85000000-0000-4000-8000-000000000001");
      appendOperationEvent(journal, 1, "running");
      expect(readPullRequestSettleCandidates(connection, [])).toEqual([]);
      expect(readPullRequestSettleCandidates(connection, [cachedId]).map((row) => row.id)).toEqual([
        cachedId,
      ]);
      appendOperationEvent(journal, 2, "completed", {
        kind: "operation-result",
        result: {
          kind: "pull-request-state",
          operationId: ids.operation,
          state: "merged",
          number: 7,
          url: "https://github.com/octocat/octant/pull/7",
          headRepository: "octocat/octant",
          baseRepository: "octocat/octant",
          baseBranch: "development",
          headBranch: "feature/phase-7-authority-foundation",
        },
      });
      const plans: string[] = [];
      const candidates = readPullRequestSettleCandidates(
        {
          ...connection,
          prepare(sql) {
            const statement = connection.prepare(sql);
            return {
              ...statement,
              all(...values) {
                const rows = connection.prepare("EXPLAIN QUERY PLAN " + sql).all(...values);
                plans.push(...rows.map((row) => (row as { detail: string }).detail));
                return statement.all(...values);
              },
            };
          },
        },
        [cachedId, decodeThreadId(ids.thread)],
      );
      expect(candidates.map((row) => row.id)).toEqual([ids.thread, cachedId]);
      expect(readPullRequestSettleCandidates(connection, []).map((row) => row.id)).toEqual([
        ids.thread,
      ]);
      expect(plans).toContainEqual(
        expect.stringMatching(
          /event_journal_thread_result_kind_sequence .*<expr>=\? AND <expr>=\?/,
        ),
      );
    } finally {
      connection.close();
    }
  });

  it("finds for skill discovery only the active threads that run in a folder of their own", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const clone = (index: number, lifecycle: string, workingDirectory: string | null) =>
        connection
          .prepare(
            `INSERT INTO thread_projection
               (stream, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
                aggregate_version, updated_at, last_sequence)
             SELECT 'thread.checkout', ?, project_id, checkout_id, ?, schema_version,
                    CASE WHEN ? IS NULL
                      THEN json_remove(json_set(thread_json, '$.id', ?, '$.lifecycle', ?), '$.workingDirectory')
                      ELSE json_set(thread_json, '$.id', ?, '$.lifecycle', ?, '$.workingDirectory', ?)
                    END,
                    aggregate_version, updated_at, last_sequence
             FROM thread_projection WHERE stream = 'thread.checkout' AND thread_id = ?`,
          )
          .run(
            ...[`85000000-0000-4000-8000-${String(index).padStart(12, "0")}`, lifecycle],
            workingDirectory,
            ...[`85000000-0000-4000-8000-${String(index).padStart(12, "0")}`, lifecycle],
            ...[`85000000-0000-4000-8000-${String(index).padStart(12, "0")}`, lifecycle],
            workingDirectory,
            ids.thread,
          );
      clone(1, "active", "packages/app");
      clone(2, "active", ".");
      clone(3, "active", null);
      clone(4, "archived", "packages/app");

      expect(
        readCheckoutThreadsWithOwnWorkingDirectory(connection).map((thread) =>
          String(thread.id).slice(-1),
        ),
      ).toEqual(["1"]);
    } finally {
      connection.close();
    }
  });

  it("keeps turn order and leaves an unresolved outcome unresolved", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const later = "2026-07-20T23:00:00.000Z";
      const appendWork = (id: string, work: { kind: string; state: string; updatedAt: string }) => {
        journal.append({
          aggregate: { aggregateType: "code-runtime", aggregateId: id },
          expectedVersion: 0,
          events: [
            {
              eventId: `8100000a-0000-4000-8000-0000000001${id.slice(-2)}`,
              eventName: "thread.checkout.runtime-work-updated@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system" as const, actorId: ids.actor },
              occurredAt: work.updatedAt,
              payload: {
                kind: "runtime-work-updated",
                work: { id, threadId: ids.thread, ...work },
              },
            },
          ],
        });
      };
      // A newer turn finished after the frozen one, and a Git push never
      // reported an outcome.
      appendWork(ids.runtimeNewer, {
        kind: "provider-turn",
        state: "completed",
        updatedAt: later,
      });
      appendWork(ids.runtimeAmbiguous, { kind: "git", state: "ambiguous", updatedAt: now });

      reconcileCheckoutThreadRestart({
        connection,
        journal,
        reconciledAt: "2026-07-21T08:00:00.000Z",
      });

      const works = readCheckoutRuntimeWorks(connection, decodeThreadId(ids.thread));
      const byId = new Map(works.map((entry) => [String(entry.work.id), entry]));
      // The frozen turn becomes a wait but keeps the time it last moved.
      const frozen = byId.get(ids.runtime);
      expect(frozen?.work.state).toBe("waiting");
      expect(frozen?.work.updatedAt).toBe(now);
      expect(byId.get(ids.runtimeNewer)?.work.updatedAt).toBe(later);
      // Reconciliation appended a fresh event to the older record, so its last
      // journal position now sits past the turn that finished before it. Its
      // first position does not move, and that is what orders the records: the
      // newer turn is still read as the thread's latest one.
      const newer = byId.get(ids.runtimeNewer)!;
      expect(frozen!.firstSequence).toBeLessThan(newer.firstSequence);
      expect(works.map((entry) => String(entry.work.id))).toEqual([
        ids.runtime,
        ids.runtimeNewer,
        ids.runtimeAmbiguous,
      ]);
      const lastSequences = connection
        .prepare(
          "SELECT runtime_work_id, last_sequence FROM checkout_runtime_projection WHERE runtime_work_id IN (?, ?)",
        )
        .all(ids.runtime, ids.runtimeNewer) as ReadonlyArray<{
        readonly runtime_work_id: string;
        readonly last_sequence: number;
      }>;
      const lastById = new Map(
        lastSequences.map((row) => [row.runtime_work_id, row.last_sequence]),
      );
      expect(lastById.get(ids.runtime)!).toBeGreaterThan(lastById.get(ids.runtimeNewer)!);
      // An outcome that could not be established stays unresolved rather than
      // being rewritten into a conclusion nobody observed.
      expect(byId.get(ids.runtimeAmbiguous)?.work.state).toBe("ambiguous");
    } finally {
      connection.close();
    }
  });

  it("looks up every candidate thread and project for a content id through code_file_content_idx", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      const otherProjectId = "81000000-0000-4000-8000-000000000091";
      const otherThreadId = "81000000-0000-4000-8000-000000000092";
      const otherFileId = "81000000-0000-4000-8000-000000000093";
      const common = {
        correlationId: ids.correlation,
        actor: { kind: "system" as const, actorId: ids.actor },
        occurredAt: "2026-07-21T00:00:00.000Z",
      };
      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: otherThreadId },
        expectedVersion: 0,
        events: [
          {
            ...common,
            eventId: "81000000-0000-4000-8000-000000000991",
            eventName: "thread.created@1",
            eventVersion: 1,
            payload: {
              kind: "thread-created",
              thread: {
                id: otherThreadId,
                projectId: otherProjectId,
                bindingRevisionId: ids.binding,
                repositoryId,
                checkoutId: ids.checkout,
                title: "Second project thread",
                lifecycle: "active",
                providerInstanceId: ids.provider,
                modelId: "model-a",
                executionPolicy: "approval-gated",
                permissionPersistence: "current-session",
                deliveryTarget: {
                  branchIntent: "feature/other-branch",
                  remoteName: "origin",
                  proposedBaseRepository: "octocat/octant",
                  proposedBaseBranch: "development",
                  outcomeKind: "opened-pr",
                  confirmedAt: common.occurredAt,
                },
                version: 1,
                createdAt: common.occurredAt,
                updatedAt: common.occurredAt,
              },
            },
          },
        ],
      });
      journal.append({
        aggregate: { aggregateType: "code-file", aggregateId: otherFileId },
        expectedVersion: 0,
        events: [
          {
            ...common,
            eventId: "81000000-0000-4000-8000-000000000992",
            eventName: "thread.checkout.file-reference-updated@1",
            eventVersion: 1,
            payload: {
              kind: "file-reference-updated",
              file: {
                id: otherFileId,
                threadId: otherThreadId,
                checkoutId: ids.checkout,
                contentId: ids.content,
                digest: "c".repeat(64),
                byteLength: 12,
                state: "available",
                version: 1,
                updatedAt: common.occurredAt,
              },
            },
          },
        ],
      });

      const candidates = readCodeFileReferencesByContentId(connection, ids.content);
      expect(candidates.map((candidate) => String(candidate.projectId))).toEqual([
        otherProjectId,
        ids.project,
      ]);
      expect(candidates.map((candidate) => String(candidate.reference.id))).toEqual([
        otherFileId,
        ids.file,
      ]);

      const plan = connection
        .prepare(
          `
            EXPLAIN QUERY PLAN
            SELECT f.*, t.project_id AS thread_project_id, t.schema_version AS thread_schema_version
            FROM checkout_file_projection f
            JOIN (SELECT * FROM thread_projection WHERE stream = 'thread.checkout') t ON t.thread_id = f.thread_id
            WHERE f.content_id = ?
          `,
        )
        .all(ids.content)
        .map((row) => String((row as { readonly detail: string }).detail));
      expect(plan.some((detail) => detail.includes("USING INDEX code_file_content_idx"))).toBe(
        true,
      );
    } finally {
      connection.close();
    }
  });

  it("replays older thread journals without coordinator done-when cleanly alongside newer updates that set and clear it", () => {
    const { connection, journal, projection } = openStore();
    try {
      // Older journal entries contain no coordinatorDoneWhen field.
      appendFixture(journal);
      const before = readThreadsWithCheckout(connection);
      expect(before).toHaveLength(1);
      expect(before[0]?.coordinatorDoneWhen).toBeUndefined();

      const doneWhen = {
        items: [
          {
            kind: "pull-request-merged" as const,
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: 42,
          },
          {
            kind: "pull-request-checks-green" as const,
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: 42,
          },
        ],
      };
      const base = before[0];
      if (base === undefined) throw new Error("expected projected thread");

      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
        expectedVersion: 2,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000201",
            eventName: "thread.updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "local-user", actorId: ids.actor },
            occurredAt: now,
            payload: {
              kind: "thread-updated",
              thread: {
                ...base,
                coordinator: true,
                coordinatorDoneWhen: doneWhen,
                version: 3,
              },
            },
          },
        ],
      });
      expect(readThreadsWithCheckout(connection)[0]?.coordinatorDoneWhen).toEqual(doneWhen);

      // Full rebuild from journal replays both old frames and the new condition.
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readThreadsWithCheckout(connection)[0]?.coordinatorDoneWhen).toEqual(doneWhen);

      // Clearing the condition replays back to absent.
      const { coordinatorDoneWhen: _cleared, ...withoutCondition } =
        readThreadsWithCheckout(connection)[0] ?? base;
      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
        expectedVersion: 3,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000202",
            eventName: "thread.updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "local-user", actorId: ids.actor },
            occurredAt: now,
            payload: {
              kind: "thread-updated",
              thread: { ...withoutCondition, version: 4 },
            },
          },
        ],
      });
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readThreadsWithCheckout(connection)[0]?.coordinatorDoneWhen).toBeUndefined();
    } finally {
      connection.close();
    }
  });

  it("rebuilds a worker's review flow and a Project's Review flows choice from the journal, and replays older journals without them unchanged", () => {
    const { connection, journal, projection } = openStore();
    try {
      // Older journal entries carry neither field.
      appendFixture(journal);
      const olderThread = readThreadsWithCheckout(connection)[0];
      const olderSettings = readCheckoutSettings(connection)?.settings;
      if (olderThread === undefined || olderSettings === undefined)
        throw new Error("expected projected thread and settings");
      expect(olderThread).not.toHaveProperty("coordinatorFlow");
      expect(olderSettings).not.toHaveProperty("reviewFlowsByProject");

      const workerId = "81000000-0000-4000-8000-000000000301";
      const worker = {
        ...olderThread,
        id: workerId,
        title: "Harden the token check",
        coordinatorThreadId: ids.thread,
        coordinatorChoice: { role: "deep", rank: "main" },
        coordinatorFlow: "Security",
        version: 1,
      };
      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: workerId },
        expectedVersion: 0,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000302",
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "system", actorId: ids.actor },
            occurredAt: now,
            payload: { kind: "thread-created", thread: worker },
          },
        ],
      });
      const person = { kind: "local-user", actorId: ids.actor } as const;
      const settings = {
        ...olderSettings,
        version: olderSettings.version + 1,
        reviewFlowsByProject: { [ids.project]: "off" },
      };
      journal.append({
        aggregate: {
          aggregateType: "checkout-settings",
          aggregateId: CHECKOUT_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: 1,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000303",
            eventName: "checkout.settings-updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: person,
            occurredAt: now,
            payload: { kind: "settings-updated", settings },
          },
        ],
      });

      const read = () => ({
        worker: readThreadWithCheckout(connection, decodeThreadId(workerId)),
        older: readThreadWithCheckout(connection, decodeThreadId(ids.thread)),
        settings: readCheckoutSettings(connection)?.settings,
      });
      const live = read();
      expect(live.worker).toMatchObject({
        coordinatorThreadId: ids.thread,
        coordinatorChoice: { role: "deep", rank: "main" },
        coordinatorFlow: "Security",
      });
      expect(live.settings?.reviewFlowsByProject).toEqual({ [ids.project]: "off" });
      expect(live.older).toEqual(olderThread);

      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(read()).toEqual(live);
      // The choice is journaled with the principal who made it.
      expect(
        journal.latestAggregateEvent({
          aggregateType: "checkout-settings",
          aggregateId: CHECKOUT_SETTINGS_AGGREGATE_ID,
        })?.actor,
      ).toEqual(person);
    } finally {
      connection.close();
    }
  });
});

describe("decoded checkout thread rows kept between list reads", () => {
  function withHost(check: (store: PersistenceService) => void) {
    const directory = mkdtempSync(join(tmpdir(), "octant-navigation-"));
    directories.push(directory);
    return Effect.runPromise(
      Effect.scoped(
        Effect.map(Persistence, check).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
  }

  it("keeps a negative navigation summary through committed text only and restores activity after rollback", () =>
    withHost(({ connection, journal, readCheckoutThreadActivity: activity }) => {
      appendFixture(journal);
      appendOperationEvent(journal, 1, "running");
      const store = new CodeOperationEventStore({
        journal,
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        uuid: randomUUID,
        clock: () => now,
      });
      const id = decodeThreadId(ids.thread);
      store.summariesForThreads([id]);
      const skips = () => store.withNavigationSummaries((absent) => absent.has(id), activity());
      const text = {
        kind: "provider-content",
        channel: "message",
        content: { contentId: ids.content, digest: "e".repeat(64), byteLength: 8 },
      };
      const first = activity();
      expect(skips()).toBe(true);
      appendOperationEvent(journal, 2, "running", text);
      appendOperationEvent(journal, 3, "running", text);
      expect(activity()).toEqual(readCheckoutThreadActivity(connection));
      expect(first[0]?.lastSequence).toBe(journal.headSequence() - 2);
      expect(skips()).toBe(true);
      const issue = {
        kind: "tool-activity",
        toolCallId: "close-issue",
        toolName: "Bash",
        state: "completed",
        forgeReferences: [
          {
            forge: "github",
            kind: "issue",
            action: "closed",
            owner: "acme",
            repository: "site",
            number: 3,
          },
        ],
      };
      expect(() =>
        journal.transaction(() => {
          appendOperationEvent(journal, 4, "running", issue);
          expect(skips()).toBe(false);
          throw new Error("rollback");
        }),
      ).toThrow("rollback");
      expect(activity()).toEqual(readCheckoutThreadActivity(connection));
      expect(skips()).toBe(true);
      // The next commit can reuse the rolled-back sequence numbers. A text
      // history read inside the failed unit must not mask that issue write.
      expect(() =>
        journal.transaction(() => {
          appendOperationEvent(journal, 4, "running", text);
          appendOperationEvent(journal, 5, "running", text);
          store.summariesForThreads([id]);
          store.historyForThread(id);
          throw new Error("rollback");
        }),
      ).toThrow("rollback");
      journal.transaction(() => {
        appendOperationEvent(journal, 4, "running", issue);
        appendOperationEvent(journal, 5, "running", text);
      });
      expect(skips()).toBe(false);
      expect(activity()).toEqual(readCheckoutThreadActivity(connection));
      store.summariesForThreads([id]);
      expect(skips()).toBe(false);
      expect(store.historyForThread(id)).toMatchObject({
        status: "ok",
        frames: [{}, {}, {}, { event: issue }, {}],
      });
    }));

  it("reuses idle coordinator reads until a thread or planner changes", () =>
    withHost(
      ({
        journal,
        readCheckoutCoordinatorThreads: candidates,
        readListedThreadsWithCheckout: list,
      }) => {
        const emptyStore = candidates();
        expect(candidates()).toBe(emptyStore);
        appendFixture(journal);
        const listed = list("navigation");
        const idle = candidates();
        expect(idle).not.toBe(emptyStore);
        expect(idle).toEqual([]);
        appendOperationEvent(journal, 1, "running");
        expect(candidates()).toBe(idle);
        designatePlanner(journal, ids.thread);
        const planned = candidates();
        expect(planned.map((thread) => thread.id)).toEqual([ids.thread]);
        expect(candidates()).toBe(planned);
        expect(list("navigation")).toBe(listed);
      },
    ));

  it("reuses the listed rows across operation frames and reloads on every usage-resume change", () =>
    withHost(({ connection, journal, readListedThreadsWithCheckout: list }) => {
      const navigation = () => list("navigation");
      expect(navigation()).toEqual([]);
      appendFixture(journal);
      const first = navigation();
      expect(first).toHaveLength(1);
      expect(Object.isFrozen(first[0])).toBe(true);
      expect(Object.isFrozen(first[0]?.deliveryTarget)).toBe(true);
      appendOperationEvent(journal, 1, "running");
      expect(navigation()).toBe(first);
      expect(list()).not.toBe(first);
      expect(readCheckoutThreadActivity(connection)[0]?.lastSequence).toBe(journal.headSequence());

      const resetsAt = "2026-07-21T13:00:00.000Z";
      const resume = {
        threadId: ids.thread,
        turnId: ids.operation,
        providerInstanceId: ids.provider,
        usageLimit: { kind: "exhausted", resetsAt },
        scheduledAt: now,
        resetsAt,
      };
      const append = (expectedVersion: number, eventName: string, payload: object) =>
        journal.append({
          aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
          expectedVersion,
          events: [
            {
              eventName,
              payload,
              eventId: randomUUID(),
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system", actorId: ids.actor },
              occurredAt: now,
            },
          ],
        });
      append(2, USAGE_RESUME_SCHEDULED, { resume });
      const scheduled = navigation();
      expect(scheduled[0]?.usageResume?.status).toBe("scheduled");
      expect(navigation()).not.toBe(scheduled);
      append(3, USAGE_RESUME_SETTLED, { resume, outcome: "failed" });
      expect(navigation()[0]?.usageResume?.status).toBe("failed");
      append(4, USAGE_RESUME_CANCELLED, { resume });
      expect(navigation()).toEqual(first);

      const archive = () =>
        append(5, "thread.updated@1", {
          kind: "thread-updated",
          thread: { ...first[0], lifecycle: "archived", version: 6 },
        });
      expect(() =>
        journal.transaction(() => {
          archive();
          expect(navigation()).toEqual([]);
          throw new Error("rollback");
        }),
      ).toThrow("rollback");
      expect(navigation()).toEqual(first);
      // Even the first observer of a multi-append commit sees the archive.
      const observed: number[] = [];
      const unsubscribe = journal.subscribeCommitted(() => observed.push(navigation().length));
      journal.transaction(() => {
        appendOperationEvent(journal, 2, "completed");
        archive();
      });
      unsubscribe();
      expect(observed).toEqual([0, 0]);
      expect(navigation()).toEqual([]);
    }));

  it("leaves a list larger than the decoded row budget uncached", () =>
    withHost(({ connection, journal, readListedThreadsWithCheckout: list }) => {
      appendFixture(journal);
      cloneThread(connection, 1);
      connection
        .prepare(
          "UPDATE thread_projection SET thread_json = thread_json || ? WHERE stream = 'thread.checkout'",
        )
        .run(" ".repeat(2_000_000));
      const first = list("navigation");
      expect(first).toHaveLength(2);
      expect(keptRowsOf(connection).threads.size).toBe(1);
      expect(list("navigation")).not.toBe(first);
    }));

  it("reloads navigation after another connection writes, a projection rebuild or a purge", () =>
    withHost(
      ({
        connection,
        journal,
        projections,
        dataDirectory,
        readListedThreadsWithCheckout: list,
        readCheckoutThreadActivity: activity,
      }) => {
        appendFixture(journal);
        appendOperationEvent(journal, 1, "running");
        expect(activity()[0]?.lastTurnAt).toBeUndefined();
        expect(list("navigation")).toHaveLength(1);
        const writer = openSqlite(join(dataDirectory, "octant.sqlite3"));
        try {
          cloneThread(writer, 1);
          writer.prepare("UPDATE checkout_activity_projection SET last_turn_at = ?").run(now);
          expect(activity()[0]?.lastTurnAt).toBe(now);
          expect(list("navigation")).toHaveLength(2);
        } finally {
          writer.close();
        }
        cloneThread(connection, 2);
        expect(readListedThreadsWithCheckout(connection)).toHaveLength(3);
        expect(list("navigation")).toHaveLength(3);
        const projection = projections.get("code");
        if (!projection) throw new Error("Code projection must be registered");
        rebuildProjection({ connection, journal, projection, clock: () => now });
        expect(list("navigation")).toHaveLength(1);
        expect(activity()).toEqual([
          { threadId: ids.thread, lastSequence: journal.headSequence() },
        ]);
        erasePurgedThread({
          connection,
          mode: "code",
          threadId: decodeThreadRetentionThreadId(ids.thread),
        });
        expect(list("navigation")).toEqual([]);
        expect(activity()).toEqual([]);
      },
    ));

  it("a second list read after one append decodes only the changed thread", () => {
    const { connection, journal } = openStore();
    try {
      appendFixture(journal);
      cloneThread(connection, 1);
      cloneThread(connection, 2);
      const kept = keptRowsOf(connection).threads;
      const first = readListedThreadsWithCheckout(connection);
      const decodedByFirstRead = kept.decodes;
      expect(first).toHaveLength(3);

      const current = readThreadWithCheckout(connection, decodeThreadId(ids.thread));
      if (current === undefined) throw new Error("The fixture thread must exist");
      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
        expectedVersion: current.version,
        events: [
          {
            eventId: "81000000-0000-4000-8000-000000000199",
            eventName: "thread.updated@1",
            eventVersion: 1,
            correlationId: ids.correlation,
            actor: { kind: "system", actorId: ids.actor },
            occurredAt: now,
            payload: {
              kind: "thread-updated",
              thread: { ...current, title: "Renamed notes", version: current.version + 1 },
            },
          },
        ],
      });
      const decodedBeforeSecondRead = kept.decodes;
      const second = readListedThreadsWithCheckout(connection);

      expect(kept.decodes - decodedBeforeSecondRead).toBe(1);
      expect(decodedByFirstRead).toBeGreaterThanOrEqual(3);
      expect(second.find((thread) => String(thread.id) === ids.thread)?.title).toBe(
        "Renamed notes",
      );
      expect(second.filter((thread) => String(thread.id) !== ids.thread)).toEqual(
        first.filter((thread) => String(thread.id) !== ids.thread),
      );
    } finally {
      connection.close();
    }
  });

  it("a purge or a rebuild drops every kept row", () => {
    const { connection, journal, projection } = openStore();
    try {
      appendFixture(journal);
      cloneThread(connection, 1);
      const kept = keptRowsOf(connection).threads;
      readListedThreadsWithCheckout(connection);
      expect(kept.size).toBeGreaterThan(0);

      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(kept.size).toBe(0);

      readListedThreadsWithCheckout(connection);
      expect(kept.size).toBeGreaterThan(0);
      erasePurgedThread({
        connection,
        mode: "code",
        threadId: decodeThreadRetentionThreadId(ids.thread),
      });
      expect(kept.size).toBe(0);
      expect(
        readListedThreadsWithCheckout(connection).map((thread) => String(thread.id)),
      ).not.toContain(ids.thread);
    } finally {
      connection.close();
    }
  });
});

/** A copy of the fixture thread under another id, listed and not archived. */
function cloneThread(connection: ReturnType<typeof openSqlite>, index: number): void {
  const id = `85000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  connection
    .prepare(
      `INSERT INTO thread_projection
         (stream, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
          aggregate_version, updated_at, last_sequence)
       SELECT 'thread.checkout', ?, project_id, checkout_id, lifecycle, schema_version,
              json_set(thread_json, '$.id', ?), aggregate_version, updated_at, last_sequence
       FROM thread_projection WHERE stream = 'thread.checkout' AND thread_id = ?`,
    )
    .run(id, id, ids.thread);
}

function designatePlanner(journal: Journal, plannerThreadId: string): void {
  journal.append({
    aggregate: { aggregateType: "code-planner", aggregateId: ids.project },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "checkout.planner-designation-updated@1",
        eventVersion: 1,
        correlationId: ids.correlation,
        actor: { kind: "system", actorId: ids.actor },
        occurredAt: now,
        payload: {
          kind: "planner-designation-updated",
          designation: {
            kind: "designated",
            projectId: ids.project,
            plannerThreadId,
            designatedAt: now,
          },
        },
      },
    ],
  });
}

function openStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-code-projection-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const projection = runtime.projections.get("code");
  if (projection === undefined) throw new Error("Code projection must be registered");
  return {
    connection,
    projection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    }),
  };
}

function appendFixture(journal: Journal, options: { readonly remote?: boolean } = {}): void {
  const common = {
    correlationId: ids.correlation,
    actor: { kind: "system", actorId: ids.actor },
    occurredAt: now,
  } as const;
  const thread = {
    id: ids.thread,
    projectId: ids.project,
    bindingRevisionId: ids.binding,
    repositoryId,
    checkoutId: ids.checkout,
    title: "Persistence notes",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/phase-7-authority-foundation",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as const;
  const checkout =
    options.remote === true
      ? ({
          id: ids.checkout,
          repositoryId,
          kind: "remote-root",
          availability: "available",
          head: { kind: "none" },
          observedAt: now,
        } as const)
      : ({
          id: ids.checkout,
          repositoryId,
          kind: "managed-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
          ownershipReceiptId: ids.receipt,
          observedAt: now,
        } as const);

  for (const input of [
    {
      aggregate: {
        aggregateType: "checkout-settings",
        aggregateId: CHECKOUT_SETTINGS_AGGREGATE_ID,
      },
      eventId: "81000000-0000-4000-8000-000000000101",
      eventName: "checkout.settings-updated@1",
      payload: {
        kind: "settings-updated",
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: now,
        },
      },
    },
    {
      aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
      eventId: "81000000-0000-4000-8000-000000000102",
      eventName: "thread.created@1",
      payload: { kind: "thread-created", thread },
    },
    {
      aggregate: { aggregateType: "thread.checkout", aggregateId: ids.thread },
      eventId: "81000000-0000-4000-8000-000000000103",
      eventName: "thread.updated@1",
      payload: {
        kind: "thread-updated",
        thread: {
          ...thread,
          providerHandoff: {
            previousProviderInstanceId: ids.provider,
            previousModelId: "model-a",
            nextProviderInstanceId: ids.provider,
            nextModelId: "model-b",
            changedAt: now,
          },
          version: 2,
        },
      },
    },
    {
      aggregate: { aggregateType: "code-checkout", aggregateId: ids.checkout },
      eventId: "81000000-0000-4000-8000-000000000104",
      eventName: "checkout.observed@1",
      payload: { kind: "checkout-observed", checkout },
    },
    {
      aggregate: { aggregateType: "code-file", aggregateId: ids.file },
      eventId: "81000000-0000-4000-8000-000000000105",
      eventName: "thread.checkout.file-reference-updated@1",
      payload: {
        kind: "file-reference-updated",
        file: {
          id: ids.file,
          threadId: ids.thread,
          checkoutId: ids.checkout,
          contentId: ids.content,
          digest: "c".repeat(64),
          byteLength: 12,
          state: "available",
          version: 1,
          updatedAt: now,
        },
      },
    },
    {
      aggregate: { aggregateType: "code-runtime", aggregateId: ids.runtime },
      eventId: "81000000-0000-4000-8000-000000000106",
      eventName: "thread.checkout.runtime-work-updated@1",
      payload: {
        kind: "runtime-work-updated",
        work: {
          id: ids.runtime,
          threadId: ids.thread,
          kind: "provider-turn",
          state: "running",
          updatedAt: now,
        },
      },
    },
  ] as const) {
    const actualVersion = input.eventName === "thread.updated@1" ? 1 : 0;
    journal.append({
      aggregate: input.aggregate,
      expectedVersion: actualVersion,
      events: [
        {
          ...common,
          eventId: input.eventId,
          eventName: input.eventName,
          eventVersion: 1,
          payload: input.payload,
        },
      ],
    });
  }
}

/**
 * One provider-turn event on the `code-operation` aggregate. Deliberately
 * touches nothing on `thread.checkout`, which is the whole point of the case.
 */
function appendOperationEvent(
  journal: Journal,
  cursor: number,
  state: "running" | "completed",
  event: Record<string, unknown> = { kind: "operation-state", state },
  occurredAt: string = now,
): void {
  journal.append({
    aggregate: { aggregateType: "code-operation", aggregateId: ids.operation },
    expectedVersion: cursor - 1,
    events: [
      {
        eventId: `8100000b-0000-4000-8000-${String(cursor).padStart(12, "0")}`,
        eventName: "thread.checkout.operation-event-recorded@1",
        eventVersion: 1,
        correlationId: ids.correlation,
        actor: { kind: "system", actorId: ids.actor },
        occurredAt,
        payload: {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor,
          occurredAt,
          event,
        },
      },
    ],
  });
}

/** One event of each kind this file can journal, with whether it is a turn moving. */
const TURN_AND_OTHER_EVENTS: ReadonlyArray<readonly [Record<string, unknown>, boolean]> = [
  // The state every tool beside the thread reports through.
  [{ kind: "operation-state", state: "running" }, false],
  [{ kind: "runtime-turn-started", trigger: "person-message" }, true],
  [{ kind: "tool-activity", toolCallId: "call-1", toolName: "Read", state: "started" }, true],
  [{ kind: "turn-stall-noticed", idleMs: 60_000 }, false],
  [{ kind: "input-settled", ask: "question", requestId: "asked", resolution: "answered" }, true],
  // The host settles an ask nobody answered; that is not the thread moving.
  [{ kind: "input-settled", ask: "question", requestId: "left", resolution: "unanswered" }, false],
  [{ kind: "task-list", taskIds: [] }, true],
  [{ kind: "conversation-turn-stop-requested" }, true],
  [
    {
      kind: "operation-result",
      result: { kind: "provider-turn-state", operationId: ids.operation, state: "completed" },
    },
    true,
  ],
  [{ kind: "operation-state", state: "completed" }, false],
  // The end the host writes at a restart for a turn it never sent.
  [
    {
      kind: "operation-result",
      result: {
        kind: "provider-turn-state",
        operationId: ids.operation,
        state: "failed",
        failure: {
          category: "failed",
          message: "Octant restarted before this turn reached its provider.",
          cause: "restart",
        },
      },
    },
    false,
  ],
];

function lastTurnAtOf(connection: ReturnType<typeof openSqlite>): string | null | undefined {
  return (
    connection
      .prepare("SELECT last_turn_at FROM checkout_activity_projection WHERE thread_id = ?")
      .get(ids.thread) as { readonly last_turn_at: string | null } | undefined
  )?.last_turn_at;
}

function projectedRows(connection: ReturnType<typeof openSqlite>) {
  return {
    settings: connection.prepare("SELECT * FROM checkout_settings_projection").all(),
    threads: connection
      .prepare("SELECT * FROM thread_projection WHERE stream = 'thread.checkout'")
      .all(),
    checkouts: connection.prepare("SELECT * FROM checkout_projection").all(),
    files: connection.prepare("SELECT * FROM checkout_file_projection").all(),
    runtime: connection.prepare("SELECT * FROM checkout_runtime_projection").all(),
    activity: connection.prepare("SELECT * FROM checkout_activity_projection").all(),
  };
}
