import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_MEMBERSHIP_CHANGED } from "@octant/contracts";
import { readHistoricalDelegatedThreadIds } from "../wiring/authority";
import { EventPayloadInvalid } from "./journalErrors";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { makePersistenceLive, Persistence } from "./persistenceService";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";

const directories: Array<string> = [];
const NOW = "2026-12-11T10:00:00.000Z";
const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const CORRELATION_ID = "00000000-0000-4000-8000-000000000002";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

interface HistoricalRow {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateVersion: number;
  readonly eventName: string;
  readonly eventVersion: number;
  readonly payload: unknown;
}

describe("retired hub, delegation, and thread-move journal replay", () => {
  it("replays a SQLite journal containing every retired delegation, thread-move, handover, and membership event without errors or quarantine", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-retired-hub-replay-"));
    directories.push(directory);
    const databasePath = join(directory, "octant.sqlite3");
    const historicalDelegatedThreadId = "77777777-7777-4777-8777-777777777777";
    const movedThreadId = "88888888-8888-4888-8888-888888888888";
    const memberId = "99999999-9999-4999-8999-999999999999";
    const delegationAggregateId = "11111111-1111-4111-8111-111111111111";
    const move1AggregateId = "22222222-2222-4222-8222-222222222222";
    const move2AggregateId = "33333333-3333-4333-8333-333333333333";
    const handoverAggregateId = "44444444-4444-4444-8444-444444444444";
    const movePushAggregateId = "55555555-5555-4555-8555-555555555555";
    const hubAggregateId = "66666666-6666-4666-8666-666666666666";

    const rows: ReadonlyArray<HistoricalRow> = [
      {
        aggregateType: "hub-delegation",
        aggregateId: delegationAggregateId,
        aggregateVersion: 1,
        eventName: "hub-and-spokes.delegation-recorded@1",
        eventVersion: 1,
        payload: {
          change: "received",
          actingPrincipal: { kind: "local-window" },
          requestId: delegationAggregateId,
          memberId,
          threadId: historicalDelegatedThreadId,
        },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 1,
        eventName: "thread.move-started@1",
        eventVersion: 1,
        payload: {
          moveId: move1AggregateId,
          threadId: movedThreadId,
          destinationMemberId: memberId,
        },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 2,
        eventName: "thread.moved-in@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 3,
        eventName: "thread.moved-in@1",
        eventVersion: 2,
        payload: { moveId: move1AggregateId, threadId: movedThreadId, formatVersion: 2 },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 4,
        eventName: "thread.move-requested@1",
        eventVersion: 1,
        payload: { requestId: "req-1", threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 5,
        eventName: "thread.move-arrival-adopted@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 6,
        eventName: "thread.move-committed@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 7,
        eventName: "thread.moved-out@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move2AggregateId,
        aggregateVersion: 1,
        eventName: "thread.move-failed@1",
        eventVersion: 1,
        payload: { moveId: move2AggregateId, reason: "destination-unreachable" },
      },
      {
        aggregateType: "thread-move",
        aggregateId: handoverAggregateId,
        aggregateVersion: 1,
        eventName: "thread.handover-started@1",
        eventVersion: 1,
        payload: { handoverId: handoverAggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: move1AggregateId,
        aggregateVersion: 8,
        eventName: "thread.moved-out-worktree-removed@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-move",
        aggregateId: handoverAggregateId,
        aggregateVersion: 2,
        eventName: "thread.move-continued@1",
        eventVersion: 1,
        payload: { handoverId: handoverAggregateId, threadId: movedThreadId },
      },
      {
        aggregateType: "thread-moved-history",
        aggregateId: movedThreadId,
        aggregateVersion: 1,
        eventName: "thread.moved-history-imported@1",
        eventVersion: 1,
        payload: { threadId: movedThreadId, turnCount: 3 },
      },
      {
        aggregateType: "thread-moved-history",
        aggregateId: movedThreadId,
        aggregateVersion: 2,
        eventName: "thread.moved-history-delivered@1",
        eventVersion: 1,
        payload: { threadId: movedThreadId, deliveredAt: NOW },
      },
      {
        aggregateType: "remote-push-move-waiting",
        aggregateId: movePushAggregateId,
        aggregateVersion: 1,
        eventName: "remote.push-move-waiting-delivery-recorded@1",
        eventVersion: 1,
        payload: { moveId: move1AggregateId, outcome: "delivered", recordedAt: NOW },
      },
      {
        aggregateType: "hub-and-spokes",
        aggregateId: hubAggregateId,
        aggregateVersion: 1,
        eventName: HUB_MEMBERSHIP_CHANGED,
        eventVersion: 1,
        payload: {
          change: "accept-moved-threads-changed",
          actingPrincipal: { kind: "local-window" },
        },
      },
      {
        aggregateType: "hub-and-spokes",
        aggregateId: hubAggregateId,
        aggregateVersion: 2,
        eventName: HUB_MEMBERSHIP_CHANGED,
        eventVersion: 1,
        payload: {
          change: "visitor-comment-received",
          actingPrincipal: { kind: "local-window" },
          memberId,
        },
      },
      {
        aggregateType: "hub-and-spokes",
        aggregateId: hubAggregateId,
        aggregateVersion: 3,
        eventName: HUB_MEMBERSHIP_CHANGED,
        eventVersion: 1,
        payload: {
          change: "visitor-comment-sent",
          actingPrincipal: { kind: "local-window" },
          memberId,
        },
      },
      {
        aggregateType: "hub-and-spokes",
        aggregateId: hubAggregateId,
        aggregateVersion: 4,
        eventName: HUB_MEMBERSHIP_CHANGED,
        eventVersion: 1,
        payload: {
          change: "visitor-comment-dismissed",
          actingPrincipal: { kind: "local-window" },
          memberId,
        },
      },
    ];

    const seeded = openSqlite(databasePath);
    applyMigrations(seeded, MIGRATIONS, () => NOW);
    const insert = seeded.prepare(`
      INSERT INTO event_journal (
        event_id, aggregate_type, aggregate_id, aggregate_version,
        event_name, event_version, correlation_id, actor_kind, actor_id,
        occurred_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'local-user', ?, ?, ?)
    `);
    for (const [index, row] of rows.entries()) {
      insert.run(
        `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        row.aggregateType,
        row.aggregateId,
        row.aggregateVersion,
        row.eventName,
        row.eventVersion,
        CORRELATION_ID,
        ACTOR_ID,
        NOW,
        JSON.stringify(row.payload),
      );
    }
    seeded.close();

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const status = persistence.status({ fresh: true });
          const historicalDelegated = readHistoricalDelegatedThreadIds(persistence.journal);
          return { status, historicalDelegated };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => NOW })),
        ),
      ),
    );

    expect(result.status.state).toBe("current");
    expect(result.status.quarantineCount).toBe(0);
    expect(result.status.journalHead).toBe(rows.length);
    for (const projection of result.status.projections) {
      expect(projection.lastSequence).toBe(rows.length);
      expect(projection.lag).toBe(0);
    }
    expect([...result.historicalDelegated]).toEqual([historicalDelegatedThreadId]);
  });

  it("refuses live writes of retired hub membership change kinds while still decoding them on replay", () => {
    const events = createPhase1RuntimeRegistries().events;
    for (const payload of [
      { change: "accept-moved-threads-changed", actingPrincipal: { kind: "local-window" } },
      { change: "visitor-comment-received", actingPrincipal: { kind: "local-window" } },
      { change: "visitor-comment-sent", actingPrincipal: { kind: "local-window" } },
      { change: "visitor-comment-dismissed", actingPrincipal: { kind: "local-window" } },
    ]) {
      expect(() => events.decode(HUB_MEMBERSHIP_CHANGED, 1, payload)).toThrow(EventPayloadInvalid);
      expect(events.decodePersisted(HUB_MEMBERSHIP_CHANGED, 1, payload)).toEqual(payload);
    }
  });
});
