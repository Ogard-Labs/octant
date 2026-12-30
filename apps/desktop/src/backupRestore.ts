import type { BackupRestoreOutcome, BackupRestoreState } from "@octant/contracts/desktop-bridge";
import type { UpdateWorkInFlight } from "@octant/domain";
import type { HostRecoveryOutcome } from "./hostRecovery";
import type { LocalHostSnapshot } from "./hostLifecycle";

/**
 * Settings › Data & storage › Restore, owned by the main process. A backup is
 * put back only while the host is stopped, so this stops Octant's own host,
 * runs the same offline maintenance as the recovery screen, and starts the
 * host again whatever the restore answered. The window names no backup and no
 * folder: the maintenance command picks the newest finished one itself.
 */
export function createBackupRestoreControl(options: {
  readonly snapshot: () => Pick<LocalHostSnapshot, "ownership">;
  /** Agents still at work, which the stop would cut off. */
  readonly workInFlight: () => Promise<UpdateWorkInFlight>;
  /** Stops the host and holds every start until `startHost`; rejects when it cannot. */
  readonly stopHost: () => Promise<void>;
  /** Lets the host start again, and starts it. */
  readonly startHost: () => Promise<void>;
  readonly restore: () => Promise<HostRecoveryOutcome>;
  /** Every window shows the store that was replaced, so each loads again. */
  readonly reloadWindows: () => void;
}) {
  let running = false;
  // A host the background service or another app runs is not this app's to stop.
  const managed = () => options.snapshot().ownership === "managed";
  return {
    state: async (): Promise<BackupRestoreState> => {
      if (managed()) return { status: "managed" };
      const work = await options.workInFlight();
      return {
        status: "available",
        activeAgentCount: work.activeAgentCount,
        activityUnconfirmed: work.activityUnconfirmed,
      };
    },
    restore: async (): Promise<BackupRestoreOutcome> => {
      if (running) return { kind: "refused", message: "Octant is already putting a backup back." };
      if (managed())
        return {
          kind: "refused",
          message: "Octant runs in the background, so it was not stopped.",
        };
      running = true;
      try {
        try {
          await options.stopHost();
        } catch {
          return { kind: "failed", stage: "stop-host" };
        }
        const outcome = await options.restore().catch((): HostRecoveryOutcome => ({
          status: "refused",
          message: "Octant could not restore its backup. Nothing was changed.",
        }));
        const restored = outcome.status === "repaired";
        try {
          await options.startHost();
        } catch {
          return { kind: "failed", stage: restored ? "start-host" : "start-host-unchanged" };
        }
        if (!restored) return { kind: "refused", message: outcome.message };
        options.reloadWindows();
        return { kind: "restored" };
      } finally {
        running = false;
      }
    },
  };
}
