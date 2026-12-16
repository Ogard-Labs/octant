import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSlowStatementTally } from "./slowStatementLog";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import {
  HOST_CHECKPOINT_MULTIPLE,
  SQLITE_AUTOCHECKPOINT_FRAMES,
  startStoreWorker,
  type StoreWorker,
} from "./storeWorker";

const directories: Array<string> = [];
const workers: Array<StoreWorker> = [];
const connections: Array<SqliteConnection> = [];

afterEach(async () => {
  // In the host's order: its connection first, then the worker.
  for (const connection of connections.splice(0)) connection.close();
  for (const worker of workers.splice(0)) await worker.stop();
  for (const directory of directories.splice(0))
    rmSync(directory, { force: true, recursive: true });
});

function openStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-store-worker-"));
  directories.push(directory);
  const databasePath = join(directory, "octant.sqlite3");
  const connection = openSqlite(databasePath);
  connections.push(connection);
  connection.exec("CREATE TABLE burst (body TEXT NOT NULL)");
  const insert = connection.prepare("INSERT INTO burst (body) VALUES (?)");
  // About two pages a row, like a streamed append's evidence and journal row.
  const append = () => connection.transaction(() => insert.run("x".repeat(6_000)))();
  return { databasePath, connection, append };
}

function start(options: Parameters<typeof startStoreWorker>[0]): StoreWorker {
  const worker = startStoreWorker(options);
  workers.push(worker);
  return worker;
}

/** Frames in the WAL since it last restarted, as the WAL-index header records it. */
function walFrames(databasePath: string): number {
  return readFileSync(`${databasePath}-shm`).readUInt32LE(16);
}

/** Of those frames, the ones no checkpoint has copied back yet (`nBackfill` at byte 96). */
function walFramesWaiting(databasePath: string): number {
  const walIndex = readFileSync(`${databasePath}-shm`);
  return walIndex.readUInt32LE(16) - walIndex.readUInt32LE(96);
}

const autocheckpoint = (connection: SqliteConnection) =>
  connection.pragma("wal_autocheckpoint", { simple: true });

describe("store worker", () => {
  it("the host's commits leave checkpoints past SQLite's default threshold to the checkpointer", async () => {
    const store = openStore();
    // The worker looks at the WAL only once a minute here, so any checkpoint
    // below would be one the host's own commits ran.
    const worker = start({ ...store, checkpointFrames: 1_000, pollMs: 60_000 });
    expect(await worker.ready).toBe(true);
    expect(autocheckpoint(store.connection)).toBe(1_000 * HOST_CHECKPOINT_MULTIPLE);

    for (let index = 0; index < 600; index += 1) store.append();

    // Past SQLite's default of 1,000 frames, where a host commit would have
    // checkpointed, yet none did: the WAL never restarted.
    expect(walFrames(store.databasePath)).toBeGreaterThan(SQLITE_AUTOCHECKPOINT_FRAMES);
    expect(walFrames(store.databasePath)).toBeLessThan(1_000 * HOST_CHECKPOINT_MULTIPLE);
  });

  it("the WAL stays under the bound across 1,000 appends", async () => {
    const store = openStore();
    const worker = start({ ...store, checkpointFrames: 200, pollMs: 5 });
    expect(await worker.ready).toBe(true);
    let largest = 0;
    for (let index = 0; index < 1_000; index += 1) {
      store.append();
      largest = Math.max(largest, walFrames(store.databasePath));
      // After each burst of ten appends, once the WAL holds the worker's
      // threshold, wait until the worker has copied every frame back. A
      // checkpoint that overlapped the burst left frames only the worker's
      // next try copies. The test waited a fixed 5 ms here before; on a CI
      // runner a checkpoint's syncs outlasted that, and the WAL reached 1,386
      // frames. How fast the disk syncs is benchmark evidence, not this test's.
      if (index % 10 === 9) {
        await vi.waitFor(
          () => {
            if (walFrames(store.databasePath) >= 200) {
              expect(walFramesWaiting(store.databasePath)).toBe(0);
            }
          },
          { timeout: 10_000, interval: 1 },
        );
      }
    }

    // Over 2,000 frames were written, yet the WAL never reached the host's
    // threshold of four times the worker's: a host checkpoint runs inside the
    // commit that reaches it and leaves the WAL at that size until the next
    // write, so every restart came after a checkpoint of the worker's.
    expect(largest).toBeLessThan(200 * HOST_CHECKPOINT_MULTIPLE);
    expect(worker.counters().checkpoints).toBeGreaterThan(0);
  });

  it("the host turns automatic checkpoints back on when the checkpointer exits", async () => {
    const store = openStore();
    const worker = start({ ...store, checkpointFrames: 100 });
    expect(await worker.ready).toBe(true);
    expect(autocheckpoint(store.connection)).toBe(100 * HOST_CHECKPOINT_MULTIPLE);

    // The host never stops the worker with its connection open: the worker's
    // last step closes its `-shm` handle, which drops this process's locks on
    // that file. Here it does, alone in the process, to read the pragma after.
    await worker.stop();

    expect(worker.state()).toBe("exited");
    expect(autocheckpoint(store.connection)).toBe(SQLITE_AUTOCHECKPOINT_FRAMES);
  });

  it("a slow checkpoint on the worker reaches the host-health counters", async () => {
    const store = openStore();
    const tally = createSlowStatementTally();
    const log = vi.fn();
    // Every statement counts as slow here, so the first checkpoint is one.
    const worker = start({
      ...store,
      checkpointFrames: 10,
      pollMs: 5,
      tally,
      slowStatements: { thresholdMs: -1, log },
    });
    expect(await worker.ready).toBe(true);
    for (let index = 0; index < 20; index += 1) store.append();

    await vi.waitFor(() => expect(tally.read().count).toBeGreaterThan(0));
    expect(tally.takeWindow().count).toBeGreaterThan(0);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("on the store worker: PRAGMA wal_checkpoint(PASSIVE)"),
    );
  });

  it("refuses to inspect a backup that is not there and leaves no file behind", async () => {
    const store = openStore();
    const worker = start(store);
    expect(await worker.ready).toBe(true);
    const missing = `${store.databasePath}.backup-gone`;

    expect(await worker.run({ kind: "inspect-backup", path: missing })).toEqual({
      status: "failed",
    });
    expect(existsSync(missing)).toBe(false);
  });

  it("on Windows the host keeps its one connection and automatic checkpoints", async () => {
    const store = openStore();
    const worker = start({ ...store, platform: "win32" });

    expect(worker.state()).toBe("absent");
    expect(await worker.ready).toBe(false);
    expect(autocheckpoint(store.connection)).toBe(SQLITE_AUTOCHECKPOINT_FRAMES);
  });
});
