// Starts the store worker from a given entry and checks that it opens the
// store and reports ready. Plain JavaScript, so it runs unchanged under Bun,
// Node, and the packaged app's own Node (`ELECTRON_RUN_AS_NODE=1`), where the
// worker must load `better-sqlite3` from beside the built server.
//
//   node src/persistence/storeWorker.smoke.mjs dist/storeWorker.mjs
//   bun src/persistence/storeWorker.smoke.mjs src/persistence/storeWorkerThread.ts
//   ELECTRON_RUN_AS_NODE=1 <app binary> storeWorker.smoke.mjs <app>/apps/server/dist/storeWorker.mjs
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const entry = process.argv[2];
if (entry === undefined) {
  console.error("Usage: storeWorker.smoke.mjs <path to storeWorker.mjs or storeWorkerThread.ts>");
  process.exit(2);
}
const directory = mkdtempSync(join(tmpdir(), "octant-store-worker-smoke-"));
const databasePath = join(directory, "octant.sqlite3");
const worker = new Worker(pathToFileURL(resolve(entry)), {
  workerData: { databasePath, checkpointFrames: 1_000, pollMs: 50, slowStatementMs: 20 },
});
const timeout = setTimeout(() => {
  console.error("The store worker did not report ready within 10 s.");
  process.exitCode = 1;
  void worker.terminate();
}, 10_000);
try {
  const outcome = await new Promise((settle) => {
    worker.once("error", (error) => settle({ ready: false, reason: String(error) }));
    worker.once("exit", (code) => settle({ ready: false, reason: `exited with code ${code}` }));
    worker.on("message", (message) => {
      if (message?.kind === "ready") settle({ ready: true });
    });
  });
  if (!outcome.ready) throw new Error(`The store worker failed to start: ${outcome.reason}`);
  // The adapter put the store in WAL mode, so the worker's connection is
  // real: bytes 18 and 19 of the database header are 2 in WAL mode.
  const header = readFileSync(databasePath).subarray(18, 20);
  if (header[0] !== 2 || header[1] !== 2) throw new Error("The store worker opened no WAL store.");
  const exited = new Promise((settle) => worker.once("exit", settle));
  worker.postMessage({ kind: "stop" });
  await exited;
  console.log(
    `Octant store worker smoke passed on ${process.versions.bun === undefined ? `Node ${process.version}` : `Bun ${process.versions.bun}`}`,
  );
} finally {
  clearTimeout(timeout);
  rmSync(directory, { recursive: true, force: true });
}
