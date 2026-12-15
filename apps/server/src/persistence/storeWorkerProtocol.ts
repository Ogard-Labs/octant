/**
 * Messages between the host thread and the store worker
 * (`storeWorkerThread.ts`). Types only: the worker entry imports this file by
 * its `.ts` name, so it must stay free of anything a runtime would execute.
 */

export interface StoreWorkerData {
  readonly databasePath: string;
  /** Checkpoint once this many WAL frames wait to be copied into the database. */
  readonly checkpointFrames: number;
  /** How often the worker looks at the WAL. */
  readonly pollMs: number;
  /** Statements slower than this are reported to the host's slow-statement tally. */
  readonly slowStatementMs: number;
}

export type StoreWorkerMessage =
  | { readonly kind: "ready" }
  | {
      readonly kind: "checkpointed";
      /** Frames in the WAL when the checkpoint ran, and how many it copied. */
      readonly walFrames: number;
      readonly copiedFrames: number;
      readonly durationMs: number;
    }
  | { readonly kind: "slow-statement"; readonly shape: string; readonly durationMs: number };

export type HostToStoreWorkerMessage = { readonly kind: "stop" };
