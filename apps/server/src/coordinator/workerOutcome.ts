import type { ThreadSettledBy, ThreadWithFolderGrant } from "@octant/contracts";

/** The same projected turn supplies both facts, even when a retry finishes between sweeps. */
export interface CoordinatorTurn {
  readonly id: string;
  readonly failed: boolean;
  /** Where the turn began in the journal, to tell what it can have read. */
  readonly sequence?: number | undefined;
  /** Still under way, parked on a question included; a turn a stop or restart cut is not. */
  readonly running?: boolean | undefined;
  /** Stopped halfway, at a usage limit or by a restart, with the thread waiting for it to go on. */
  readonly parked?: boolean | undefined;
  /** Ended by a Stop before it was done. */
  readonly stopped?: boolean | undefined;
}

export interface WorkerOutcome {
  readonly latestTurnFailed?: true | undefined;
  readonly doneReason?:
    | ThreadSettledBy
    | Exclude<ThreadWithFolderGrant["lifecycle"], "active">
    | undefined;
}

/** Keep provider details and turn ids out of both context and wake records. */
export function workerOutcome<Reason extends WorkerOutcome["doneReason"]>(
  turn: CoordinatorTurn | undefined,
  doneReason: Reason,
) {
  return {
    ...(turn?.failed === true ? { latestTurnFailed: true as const } : {}),
    ...(doneReason === undefined ? {} : { doneReason }),
  };
}

export function describeWorkerOutcome(outcome: WorkerOutcome): string {
  const facts: string[] = [];
  if (outcome.latestTurnFailed === true) facts.push("last turn failed");
  if (outcome.doneReason !== undefined) facts.push(`reason: ${outcome.doneReason}`);
  return facts.length === 0 ? "" : ` (${facts.join(", ")})`;
}
