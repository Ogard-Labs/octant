/**
 * The store worker: a thread with its own connection to the main store that
 * keeps WAL checkpoints off the host thread.
 *
 * With SQLite's automatic checkpoint, the commit that pushes the WAL past
 * 1,000 frames copies them into the database itself, on the host thread:
 * under 28 streamed turns that put COMMIT's p99 at 12-16 ms and its worst at
 * 65-112 ms. Here the checkpoint runs `PASSIVE` on this thread instead, so it
 * never waits for, or blocks, the host's writes.
 *
 * It also runs the whole-store work that held every client for 0.5–3 s on the
 * host thread: `integrity_check`, `quick_check`, `VACUUM INTO` and the check of
 * the written backup. The host awaits each result.
 *
 * Runs as source under Bun and Node (type stripping) and as `storeWorker.mjs`
 * in the built server, so it imports only files named with their extension and
 * uses only syntax a runtime can strip. It reads no product data.
 */
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { endianness } from "node:os";
import { parentPort, workerData } from "node:worker_threads";
import { readBackupFacts } from "./backupFacts.ts";
import type {
  HostToStoreWorkerMessage,
  StoreWorkerData,
  StoreWorkerMessage,
  StoreWorkerTask,
  StoreWorkerTaskResult,
} from "./storeWorkerProtocol.ts";

const port = parentPort;
if (port === null) throw new Error("The store worker runs only as a worker thread.");
const data = workerData as StoreWorkerData;
const open =
  process.versions.bun === undefined
    ? (await import("./sqlitePort.node.ts")).openNodeSqlite
    : (await import("./sqlitePort.bun.ts")).openBunSqlite;
// The same adapter, and so the same pragmas, as the host's own connection.
const connection = open(data.databasePath);
const post = (message: StoreWorkerMessage) => port.postMessage(message);

/**
 * Frames written to the WAL since it last restarted, and those of them not yet
 * copied back, from the WAL-index header at the start of the `-shm` file
 * (SQLite's documented WAL-index format: `mxFrame` at byte 16, the
 * checkpoint's `nBackfill` at byte 96, both in the machine's byte order).
 * Reading it costs a 100-byte read and takes no lock, so polling it is cheap; a
 * torn read only moves one checkpoint by one poll.
 */
const walIndex = Buffer.alloc(100);
let walIndexFile: number | undefined;
function walFrames(): { readonly written: number; readonly waiting: number } | undefined {
  try {
    walIndexFile ??= openSync(`${data.databasePath}-shm`, "r");
    if (readSync(walIndexFile, walIndex, 0, walIndex.length, 0) < walIndex.length) return undefined;
  } catch {
    return undefined;
  }
  const littleEndian = endianness() === "LE";
  const read = (offset: number) =>
    littleEndian ? walIndex.readUInt32LE(offset) : walIndex.readUInt32BE(offset);
  const written = read(16);
  return { written, waiting: Math.max(0, written - read(96)) };
}

function timed<A>(shape: string, run: () => A): { readonly value: A; readonly durationMs: number } {
  const startedAt = performance.now();
  const value = run();
  const durationMs = performance.now() - startedAt;
  if (durationMs > data.slowStatementMs) post({ kind: "slow-statement", shape, durationMs });
  return { value, durationMs };
}

function checkpoint(): void {
  const { value, durationMs } = timed("PRAGMA wal_checkpoint(PASSIVE)", () =>
    connection.pragma("wal_checkpoint(PASSIVE)"),
  );
  const row = Array.isArray(value) ? (value[0] as Record<string, unknown> | undefined) : undefined;
  post({
    kind: "checkpointed",
    walFrames: typeof row?.log === "number" ? row.log : 0,
    copiedFrames: typeof row?.checkpointed === "number" ? row.checkpointed : 0,
    durationMs,
  });
}

// The WAL restarts only at a write that starts after every frame was copied
// back. A checkpoint that overlaps a host commit copies only the frames before
// it, so the WAL keeps growing past it. Waiting for a full threshold of new
// frames before the next try let three such overlaps in a row carry the WAL to
// the host's own threshold, in 8 of 12 runs of a test appending in 5 ms bursts
// with three run at once. So the worker tries again at its next poll while the
// WAL holds a threshold of frames and any of them still waits. A reader that
// holds an older snapshot stops both the copy and the restart; until it ends,
// those tries copy and sync nothing.
//
// Each look comes a poll after the last one ended, not on a fixed interval. On
// a fixed interval a checkpoint slower than the poll started the next at once,
// so slow syncs kept SQLite's checkpoint lock taken nearly all the time. The
// host's own checkpoint past its threshold fails busy on that lock rather than
// wait, and the WAL grew past that threshold: with `checkpoint_fullfsync` on,
// by 40–89 frames over 800 on a fixed 5 ms interval and by 12–23 a poll apart.
// On a CI runner, whose syncs were slower still, it reached 1,386 frames.
let nextPoll: ReturnType<typeof setTimeout> | undefined;
function poll(): void {
  const frames = walFrames();
  if (frames !== undefined && frames.waiting > 0 && frames.written >= data.checkpointFrames) {
    checkpoint();
  }
  nextPoll = setTimeout(poll, data.pollMs);
}
nextPoll = setTimeout(poll, data.pollMs);

function runTask(task: StoreWorkerTask): StoreWorkerTaskResult {
  if (task.kind === "integrity-check") {
    const pragma = task.check === "quick" ? "quick_check" : "integrity_check";
    const { value } = timed(`PRAGMA ${pragma}`, () => connection.pragma(pragma, { simple: true }));
    return { kind: "integrity-check", integrity: value === "ok" ? "ok" : "failed" };
  }
  if (task.kind === "vacuum-into") {
    timed("VACUUM main INTO ?", () =>
      connection.exec(`VACUUM main INTO '${task.path.replace(/'/g, "''")}'`),
    );
    return { kind: "vacuum-into" };
  }
  // Opening a missing file would create an empty store there, which passes
  // the check as a first-launch baseline; the host's own check refuses it too.
  if (!existsSync(task.path)) throw new Error("The backup to inspect is not there.");
  const backup = open(task.path);
  try {
    const { value } = timed("PRAGMA integrity_check (backup)", () =>
      readBackupFacts(backup, "full"),
    );
    return { kind: "inspect-backup", facts: value };
  } finally {
    backup.close();
  }
}

port.on("message", (message: HostToStoreWorkerMessage) => {
  if (message.kind === "task") {
    try {
      post({ kind: "task-done", id: message.id, result: runTask(message.task) });
    } catch {
      post({ kind: "task-failed", id: message.id });
    }
    return;
  }
  clearTimeout(nextPoll);
  // The `-shm` handle closes after the connection: closing any handle to a
  // file drops every lock this process holds on it, SQLite's included. The
  // host closes its own connection before it sends this stop.
  connection.close();
  if (walIndexFile !== undefined) closeSync(walIndexFile);
  port.close();
});

post({ kind: "ready" });
