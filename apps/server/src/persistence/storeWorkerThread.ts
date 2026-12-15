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
 * Runs as source under Bun and Node (type stripping) and as `storeWorker.mjs`
 * in the built server, so it imports only files named with their extension and
 * uses only syntax a runtime can strip. It reads no product data.
 */
import { closeSync, openSync, readSync } from "node:fs";
import { endianness } from "node:os";
import { parentPort, workerData } from "node:worker_threads";
import type {
  HostToStoreWorkerMessage,
  StoreWorkerData,
  StoreWorkerMessage,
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
 * Frames written to the WAL and not yet copied back, from the WAL-index
 * header at the start of the `-shm` file (SQLite's documented WAL-index
 * format: `mxFrame` at byte 16, the checkpoint's `nBackfill` at byte 96, both
 * in the machine's byte order). Reading it costs a 100-byte read and takes no
 * lock, so polling it is cheap; a torn read only moves one checkpoint by one
 * poll.
 */
const walIndex = Buffer.alloc(100);
let walIndexFile: number | undefined;
function pendingFrames(): number | undefined {
  try {
    walIndexFile ??= openSync(`${data.databasePath}-shm`, "r");
    if (readSync(walIndexFile, walIndex, 0, walIndex.length, 0) < walIndex.length) return undefined;
  } catch {
    return undefined;
  }
  const littleEndian = endianness() === "LE";
  const read = (offset: number) =>
    littleEndian ? walIndex.readUInt32LE(offset) : walIndex.readUInt32BE(offset);
  return Math.max(0, read(16) - read(96));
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

const poll = setInterval(() => {
  const pending = pendingFrames();
  if (pending !== undefined && pending >= data.checkpointFrames) checkpoint();
}, data.pollMs);

port.on("message", (message: HostToStoreWorkerMessage) => {
  if (message.kind !== "stop") return;
  clearInterval(poll);
  if (walIndexFile !== undefined) closeSync(walIndexFile);
  connection.close();
  port.close();
});

post({ kind: "ready" });
