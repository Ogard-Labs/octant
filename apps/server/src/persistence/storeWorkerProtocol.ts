/**
 * Messages between the host thread and the store worker
 * (`storeWorkerThread.ts`). Types only: the worker entry imports this file by
 * its `.ts` name, so it must stay free of anything a runtime would execute.
 */

export interface StoreWorkerData {
  readonly databasePath: string;
  /**
   * Checkpoint once the WAL holds this many frames and any of them still waits
   * to be copied into the database.
   */
  readonly checkpointFrames: number;
  /** How often the worker looks at the WAL. */
  readonly pollMs: number;
  /** Statements slower than this are reported to the host's slow-statement tally. */
  readonly slowStatementMs: number;
}

import type { BackupFacts } from "./backupFacts.ts";

/** Whole-store work the host hands the worker and awaits. */
export type StoreWorkerTask =
  | { readonly kind: "integrity-check"; readonly check: "full" | "quick" }
  /** `VACUUM main INTO` a file the host already confined to its data directory. */
  | { readonly kind: "vacuum-into"; readonly path: string }
  /** Opens a written snapshot and reads what its verification decides from. */
  | { readonly kind: "inspect-backup"; readonly path: string };

export type StoreWorkerTaskResult =
  | { readonly kind: "integrity-check"; readonly integrity: "ok" | "failed" }
  | { readonly kind: "vacuum-into" }
  | { readonly kind: "inspect-backup"; readonly facts: BackupFacts };

export type StoreWorkerMessage =
  | { readonly kind: "ready" }
  | {
      readonly kind: "checkpointed";
      /** Frames in the WAL when the checkpoint ran, and how many it copied. */
      readonly walFrames: number;
      readonly copiedFrames: number;
      readonly durationMs: number;
    }
  | { readonly kind: "slow-statement"; readonly shape: string; readonly durationMs: number }
  | { readonly kind: "task-done"; readonly id: number; readonly result: StoreWorkerTaskResult }
  /** The task's statement failed; the reason stays on the worker, as a backup's does. */
  | { readonly kind: "task-failed"; readonly id: number };

export type HostToStoreWorkerMessage =
  | { readonly kind: "stop" }
  | { readonly kind: "task"; readonly id: number; readonly task: StoreWorkerTask };
