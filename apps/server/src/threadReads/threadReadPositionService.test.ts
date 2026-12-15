import { randomUUID } from "node:crypto";
import { decodeEventActor } from "@octant/contracts";
import { THREAD_READ_POSITION_AGGREGATE_TYPE } from "@octant/contracts/thread-read-positions";
import { describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { readThreadReadPositions } from "../persistence/threadReadPositionProjection";
import { ThreadReadPositionService } from "./threadReadPositionService";

const NOW = "2026-12-12T12:00:00.000Z";
const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ACTOR = decodeEventActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
});

function harness(options: { readonly head?: number } = {}) {
  const connection = openSqlite(":memory:");
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const { events, projections } = createPhase1RuntimeRegistries();
  const journal = new Journal({ connection, registry: events, projections, clock: () => NOW });
  const known = new Set<string>([`code:${THREAD}`, `code:${OTHER}`]);
  const timers: Array<{ readonly run: () => void; cleared: boolean }> = [];
  const flushed: Array<ReadonlyArray<string>> = [];
  const service = new ThreadReadPositionService({
    journal: {
      append: (input) => journal.append(input),
      transaction: (body) => journal.transaction(body),
      headSequence: () => options.head ?? 1_000,
      aggregateVersions: (type) => journal.aggregateVersions(type),
    },
    readPositions: (mode) => readThreadReadPositions(connection, mode),
    threadExists: (mode, threadId) => known.has(`${mode}:${threadId}`),
    uuid: randomUUID,
    clock: () => NOW,
    setTimer: (run) => {
      const timer = { run, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
    onFlushed: (modes) => flushed.push([...modes]),
  });
  const journaled = (): number =>
    (
      connection
        .prepare("SELECT count(*) AS n FROM event_journal WHERE aggregate_type = ?")
        .get(THREAD_READ_POSITION_AGGREGATE_TYPE) as { n: number }
    ).n;
  const fireTimers = (): void => {
    for (const timer of timers.splice(0)) if (!timer.cleared) timer.run();
  };
  return { connection, service, journaled, fireTimers, flushed, known };
}

describe("thread read position service", () => {
  it("journals one read-through event for twenty reads of one thread within the delay", () => {
    const { service, journaled, fireTimers, connection } = harness();
    for (let sequence = 1; sequence <= 20; sequence += 1) {
      service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence }]);
    }
    expect(journaled()).toBe(0);
    expect(service.positions("code").get(THREAD)).toEqual({ readThrough: 20, markedUnread: false });
    fireTimers();
    expect(journaled()).toBe(1);
    expect(readThreadReadPositions(connection, "code").get(THREAD)).toEqual({
      readThrough: 20,
      markedUnread: false,
    });
    connection.close();
  });

  it("never moves a position backwards and journals nothing for a move that changes nothing", () => {
    const { service, journaled, fireTimers, connection } = harness();
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 30 }]);
    fireTimers();
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 12 }]);
    fireTimers();
    expect(journaled()).toBe(1);
    expect(service.positions("code").get(THREAD)?.readThrough).toBe(30);
    connection.close();
  });

  it("holds a position past the journal head at the head", () => {
    const { service, fireTimers, connection } = harness({ head: 50 });
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 9_999 }]);
    fireTimers();
    expect(readThreadReadPositions(connection, "code").get(THREAD)?.readThrough).toBe(50);
    connection.close();
  });

  it("drops a move for a thread that does not exist in the named mode", () => {
    const { service, journaled, fireTimers, connection } = harness();
    const result = service.recordReadThrough(ACTOR, [
      { mode: "chat", threadId: THREAD, sequence: 5 },
      { mode: "code", threadId: "33333333-3333-4333-8333-333333333333", sequence: 5 },
    ]);
    expect(result).toEqual({ status: "recorded", accepted: 0 });
    fireTimers();
    expect(journaled()).toBe(0);
    connection.close();
  });

  it("shows a mark unread at once, journals it with the next flush and clears it with the next read", () => {
    const { service, journaled, fireTimers, flushed, connection } = harness();
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 20 }]);
    fireTimers();
    service.markUnread(ACTOR, "code", THREAD);
    expect(journaled()).toBe(1);
    expect(service.positions("code").get(THREAD)).toEqual({ readThrough: 20, markedUnread: true });
    fireTimers();
    expect(journaled()).toBe(2);
    expect(flushed.at(-1)).toEqual(["code"]);
    // Marking again changes nothing.
    service.markUnread(ACTOR, "code", THREAD);
    fireTimers();
    expect(journaled()).toBe(2);
    // A read at an earlier sequence still clears the mark.
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 5 }]);
    fireTimers();
    expect(readThreadReadPositions(connection, "code").get(THREAD)).toEqual({
      readThrough: 20,
      markedUnread: false,
    });
    connection.close();
  });

  it("journals at most one read and one mark for a thread a device alternates between within the delay", () => {
    const { service, journaled, fireTimers, connection } = harness();
    for (let round = 0; round < 50; round += 1) {
      service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 10 + round }]);
      service.markUnread(ACTOR, "code", THREAD);
    }
    expect(journaled()).toBe(0);
    fireTimers();
    expect(journaled()).toBe(2);
    expect(readThreadReadPositions(connection, "code").get(THREAD)).toEqual({
      readThrough: 59,
      markedUnread: true,
    });
    connection.close();
  });

  it("keeps a held move and then marks the thread unread when the person marks it before the move was journaled", () => {
    const { service, fireTimers, connection } = harness();
    service.recordReadThrough(ACTOR, [{ mode: "code", threadId: THREAD, sequence: 8 }]);
    service.markUnread(ACTOR, "code", THREAD);
    fireTimers();
    expect(readThreadReadPositions(connection, "code").get(THREAD)).toEqual({
      readThrough: 8,
      markedUnread: true,
    });
    connection.close();
  });

  it("flushes held moves when it closes and tells the feed which modes changed", () => {
    const { service, journaled, flushed, connection } = harness();
    service.recordReadThrough(ACTOR, [
      { mode: "code", threadId: THREAD, sequence: 3 },
      { mode: "code", threadId: OTHER, sequence: 4 },
    ]);
    service.close();
    expect(journaled()).toBe(2);
    expect(flushed.at(-1)).toEqual(["code"]);
    connection.close();
  });
});
