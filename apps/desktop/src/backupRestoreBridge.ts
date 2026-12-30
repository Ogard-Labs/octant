import type {
  BackupRestoreFailure,
  BackupRestoreOutcome,
  BackupRestoreState,
} from "@octant/contracts/desktop-bridge";

/** Decoders for the Restore answers the main process sends a window. */

const FAILURES: Readonly<Record<BackupRestoreFailure, true>> = {
  "stop-host": true,
  "start-host": true,
  "start-host-unchanged": true,
};

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError("Invalid Restore answer.");
  return value as Readonly<Record<string, unknown>>;
}

export function decodeBackupRestoreState(value: unknown): BackupRestoreState {
  const state = record(value);
  if (state.status === "unsupported" || state.status === "managed")
    return Object.freeze({ status: state.status });
  const { activeAgentCount, activityUnconfirmed } = state;
  if (
    state.status !== "available" ||
    !Number.isSafeInteger(activeAgentCount) ||
    (activeAgentCount as number) < 0 ||
    typeof activityUnconfirmed !== "boolean"
  )
    throw new TypeError("Invalid Restore answer.");
  return Object.freeze({
    status: "available",
    activeAgentCount: activeAgentCount as number,
    activityUnconfirmed,
  });
}

export function decodeBackupRestoreOutcome(value: unknown): BackupRestoreOutcome {
  const outcome = record(value);
  if (outcome.kind === "restored") return Object.freeze({ kind: "restored" });
  if (outcome.kind === "refused" && typeof outcome.message === "string")
    return Object.freeze({ kind: "refused", message: outcome.message });
  if (
    outcome.kind === "failed" &&
    typeof outcome.stage === "string" &&
    Object.hasOwn(FAILURES, outcome.stage)
  )
    return Object.freeze({ kind: "failed", stage: outcome.stage as BackupRestoreFailure });
  throw new TypeError("Invalid Restore answer.");
}
