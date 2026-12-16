import { Worker } from "node:worker_threads";
import {
  slowStatementOptionsFromEnvironment,
  slowStatementTally,
  type SlowStatementOptions,
} from "./slowStatementLog";
import type { SqliteConnection } from "./sqlitePort";
import type {
  HostToStoreWorkerMessage,
  StoreWorkerData,
  StoreWorkerMessage,
  StoreWorkerTask,
  StoreWorkerTaskResult,
} from "./storeWorkerProtocol";

export type { StoreWorkerTask, StoreWorkerTaskResult } from "./storeWorkerProtocol";

/**
 * A task's outcome. `unavailable` means no worker could run it (absent, not
 * yet ready, or exited before answering), so the caller runs the same work
 * on the host connection instead; `failed` means its statement failed.
 */
export type StoreWorkerRun =
  | { readonly status: "done"; readonly result: StoreWorkerTaskResult }
  | { readonly status: "failed" }
  | { readonly status: "unavailable" };

/**
 * The worker checkpoints once the WAL holds this many frames, SQLite's own
 * default threshold, and any of them still waits to be copied back.
 */
export const DEFAULT_CHECKPOINT_FRAMES = 1_000;
/** SQLite's automatic checkpoint threshold, which the host keeps whenever no worker is ready. */
export const SQLITE_AUTOCHECKPOINT_FRAMES = 1_000;
/**
 * While the worker is ready, the host connection checkpoints only past this
 * many times the worker's threshold. The host keeps a threshold rather than
 * none: a worker that falls behind (a long check or backup on its connection,
 * or a thread that stopped answering) cannot report it, and a WAL with no
 * checkpointer grew to 214 MB while commits slowed to 2.8 ms.
 */
export const HOST_CHECKPOINT_MULTIPLE = 4;
const DEFAULT_POLL_MS = 50;
/** How long a stop waits for the worker to close its connection before ending the thread. */
const STOP_DEADLINE_MS = 2_000;

export type StoreWorkerState =
  /** Not started on this platform or store; the host checkpoints as SQLite does by default. */
  "absent" | "starting" | "ready" | "exited";

export interface StoreWorkerCounters {
  readonly checkpoints: number;
  readonly worstCheckpointMs: number;
}

export interface StoreWorker {
  readonly state: () => StoreWorkerState;
  /** Settles `true` once the worker is ready, `false` if it is absent or exits first. */
  readonly ready: Promise<boolean>;
  readonly counters: () => StoreWorkerCounters;
  /** Runs whole-store work on the worker's connection; the host only awaits it. */
  readonly run: (task: StoreWorkerTask) => Promise<StoreWorkerRun>;
  /**
   * Gives the host its automatic checkpoints back and tells the worker to
   * close its connection before it returns; the promise settles when the
   * thread has exited, and ends the thread if it has not by the deadline. A
   * thread inside a statement then (a backup's `VACUUM INTO`) ends only once
   * that statement returns. The host closes its own connection first: the
   * worker's last step closes its `-shm` handle, which drops this process's
   * locks on that file.
   */
  readonly stop: () => Promise<void>;
}

export interface StoreWorkerOptions {
  /** The host's connection, whose automatic checkpoints the worker takes over. */
  readonly connection: SqliteConnection;
  readonly databasePath: string;
  readonly platform?: NodeJS.Platform;
  readonly checkpointFrames?: number;
  readonly pollMs?: number;
  readonly slowStatements?: SlowStatementOptions;
  readonly tally?: { readonly record: (durationMs: number) => void };
}

const absent: StoreWorker = {
  state: () => "absent",
  ready: Promise.resolve(false),
  counters: () => ({ checkpoints: 0, worstCheckpointMs: 0 }),
  run: () => Promise.resolve({ status: "unavailable" }),
  stop: () => Promise.resolve(),
};

/**
 * Starts the store worker for the host's open store. Windows keeps its one
 * natively admitted connection and SQLite's automatic checkpoints: a second
 * admission of the main store in one process is unproven there. An in-memory
 * store has no file for a second connection to open.
 */
export function startStoreWorker(options: StoreWorkerOptions): StoreWorker {
  const platform = options.platform ?? process.platform;
  if (platform === "win32" || options.databasePath === ":memory:") return absent;
  const checkpointFrames = options.checkpointFrames ?? DEFAULT_CHECKPOINT_FRAMES;
  const slowStatements = options.slowStatements ?? slowStatementOptionsFromEnvironment();
  const tally = options.tally ?? slowStatementTally;
  const data: StoreWorkerData = {
    databasePath: options.databasePath,
    checkpointFrames,
    pollMs: options.pollMs ?? DEFAULT_POLL_MS,
    slowStatementMs: slowStatements.thresholdMs,
  };
  const worker = new Worker(storeWorkerEntry(), { workerData: data });
  // The host's exit never waits for this thread. The host closes its own
  // connection before it stops the worker, whose connection, closing last,
  // checkpoints what is left.
  worker.unref();

  let state: StoreWorkerState = "starting";
  let checkpoints = 0;
  let nextTaskId = 0;
  const tasks = new Map<number, (run: StoreWorkerRun) => void>();
  let worstCheckpointMs = 0;
  let settleReady: (ready: boolean) => void = () => undefined;
  const ready = new Promise<boolean>((resolve) => {
    settleReady = resolve;
  });
  const setHostCheckpoint = (frames: number) => {
    try {
      options.connection.pragma(`wal_autocheckpoint = ${frames}`);
    } catch {
      // The host closed its connection first; nothing is left to checkpoint.
    }
  };
  const exited = new Promise<void>((resolve) => {
    worker.once("exit", () => {
      if (state !== "exited") setHostCheckpoint(SQLITE_AUTOCHECKPOINT_FRAMES);
      state = "exited";
      settleReady(false);
      for (const settle of tasks.values()) settle({ status: "unavailable" });
      tasks.clear();
      resolve();
    });
  });
  // An error ends the thread; the exit above gives the host its checkpoints back.
  worker.on("error", (error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    slowStatements.log?.(`[store-worker] stopped: ${reason}`);
  });
  worker.on("message", (message: StoreWorkerMessage) => {
    if (message.kind === "ready") {
      if (state !== "starting") return;
      state = "ready";
      setHostCheckpoint(checkpointFrames * HOST_CHECKPOINT_MULTIPLE);
      settleReady(true);
      return;
    }
    if (message.kind === "task-done" || message.kind === "task-failed") {
      const settle = tasks.get(message.id);
      tasks.delete(message.id);
      settle?.(
        message.kind === "task-done"
          ? { status: "done", result: message.result }
          : { status: "failed" },
      );
      return;
    }
    if (message.kind === "checkpointed") {
      checkpoints += 1;
      worstCheckpointMs = Math.max(worstCheckpointMs, message.durationMs);
      return;
    }
    tally.record(message.durationMs);
    slowStatements.log?.(
      `[slow-statement] ${Math.round(message.durationMs)} ms over ${slowStatements.thresholdMs} ms on the store worker: ${message.shape}`,
    );
  });

  return {
    state: () => state,
    ready,
    counters: () => ({ checkpoints, worstCheckpointMs: Math.round(worstCheckpointMs) }),
    run: (task) => {
      if (state !== "ready") return Promise.resolve({ status: "unavailable" });
      nextTaskId += 1;
      const id = nextTaskId;
      const message: HostToStoreWorkerMessage = { kind: "task", id, task };
      return new Promise<StoreWorkerRun>((settle) => {
        tasks.set(id, settle);
        worker.postMessage(message);
      });
    },
    stop: async () => {
      if (state === "exited") return;
      setHostCheckpoint(SQLITE_AUTOCHECKPOINT_FRAMES);
      state = "exited";
      const stop: HostToStoreWorkerMessage = { kind: "stop" };
      worker.postMessage(stop);
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => {
        deadline = setTimeout(() => resolve("late"), STOP_DEADLINE_MS);
      });
      try {
        if ((await Promise.race([exited, late])) === "late") await worker.terminate();
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

/** Source runs start the TypeScript entry; the built server ships it as `storeWorker.mjs`. */
function storeWorkerEntry(): URL {
  return new URL(
    import.meta.url.endsWith(".ts") ? "./storeWorkerThread.ts" : "./storeWorker.mjs",
    import.meta.url,
  );
}
