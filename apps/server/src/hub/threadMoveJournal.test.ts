import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeEventActor,
  THREAD_MOVE_EVENT_NAMES,
  type HubMemberId,
  type MovedThreadReference,
  type ThreadMoveId,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createThreadMoveJournal } from "./threadMoveJournal";

const clock = () => "2026-11-08T12:00:00.000Z";
const folders: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function openJournal(folder = mkdtempSync(join(tmpdir(), "octant-move-journal-"))) {
  if (!folders.includes(folder)) folders.push(folder);
  const connection = openSqlite(join(folder, "events.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, clock);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });
  return {
    folder,
    connection,
    moves: createThreadMoveJournal({
      journal,
      connection,
      localActorId: randomUUID(),
      uuid: randomUUID,
      clock,
    }),
  };
}

const arrival = () => {
  const thread: MovedThreadReference = { mode: "work", threadId: randomUUID() };
  return {
    moveId: randomUUID() as ThreadMoveId,
    thread,
    origin: {
      memberId: randomUUID() as HubMemberId,
      thread: { mode: "work", threadId: randomUUID() } as MovedThreadReference,
    },
  };
};

describe("a limited arrival's record", () => {
  it("fences the thread to the member it came from, across a restart, until a person here adopts it", () => {
    const first = openJournal();
    const moved = arrival();
    first.moves.movedIn({ ...moved, limitedTo: "ask-first" });
    connections.splice(0).forEach((connection) => connection.close());

    const restarted = openJournal(first.folder);
    expect(restarted.moves.limitedArrival(moved.thread.threadId)).toEqual({
      moveId: moved.moveId,
      memberId: moved.origin.memberId,
      level: "ask-first",
    });

    restarted.moves.arrivalAdopted({ moveId: moved.moveId, thread: moved.thread });
    expect(restarted.moves.limitedArrival(moved.thread.threadId)).toBeUndefined();
  });

  it("names the paired device that adopted the thread, and this host for the arrival itself", () => {
    const { connection, moves } = openJournal();
    const moved = arrival();
    moves.movedIn({ ...moved, limitedTo: "ask-first" });
    const device = randomUUID();
    moves.arrivalAdopted({
      moveId: moved.moveId,
      thread: moved.thread,
      actor: decodeEventActor({ kind: "remote-device", actorId: device, deviceId: device }),
    });

    const actors = connection
      .prepare(
        `SELECT event_name, actor_kind, actor_id FROM event_journal
         WHERE aggregate_id = ? ORDER BY global_sequence`,
      )
      .all(moved.moveId);
    expect(actors).toEqual([
      expect.objectContaining({
        event_name: THREAD_MOVE_EVENT_NAMES.movedIn,
        actor_kind: "system",
      }),
      expect.objectContaining({ actor_kind: "remote-device", actor_id: device }),
    ]);
  });

  it("leaves a thread the owner unlocked, or one that arrived under Full access, unfenced", () => {
    const { moves } = openJournal();
    const unlocked = arrival();
    moves.movedIn({ ...unlocked, ownerMemberId: randomUUID() as HubMemberId });
    const fullAccess = arrival();
    moves.movedIn(fullAccess);

    expect(moves.limitedArrival(unlocked.thread.threadId)).toBeUndefined();
    expect(moves.limitedArrival(fullAccess.thread.threadId)).toBeUndefined();
  });
});
