import type { HostControlStatus } from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import { formatMemoryEventTime } from "./hostMemoryNotice";
import { SettingRow } from "../settings/primitives";
import type {
  BackupRestoreOutcome,
  BackupRestoreState,
  OctantHostBridge,
} from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

export type RestoreBackupBridge = Pick<OctantHostBridge, "readBackupRestore" | "restoreBackup">;

const FAILURES: Readonly<
  Record<Extract<BackupRestoreOutcome, { readonly kind: "failed" }>["stage"], string>
> = {
  "stop-host": "Octant could not stop its work, so nothing was changed.",
  "start-host": "The backup is back, but Octant did not start again. Quit it, then open it again.",
  "start-host-unchanged":
    "Nothing was changed, but Octant did not start again. Quit it, then open it again.",
};

/** What stops when the server does, from a count the desktop just read. */
function stoppedWork(state: Extract<BackupRestoreState, { readonly status: "available" }>): string {
  if (state.activeAgentCount > 0)
    return state.activeAgentCount === 1
      ? "One agent is working and will be stopped."
      : `${String(state.activeAgentCount)} agents are working and will be stopped.`;
  return state.activityUnconfirmed ? "An agent that is working will be stopped." : "";
}

/**
 * Putting the newest backup back. A backup goes in only while the server is
 * stopped, so the desktop app that runs it does the whole of it: stop, put
 * back, start, and reload every window. Anywhere else the row says where the
 * restore is rather than offering a button that can only refuse.
 */
export function RestoreBackupRow(props: {
  readonly bridge: RestoreBackupBridge | undefined;
  readonly lastBackup: HostControlStatus["lastBackup"];
}) {
  const read = props.bridge?.readBackupRestore;
  const restore = props.bridge?.restoreBackup;
  const [state, setState] = useState<BackupRestoreState>({ status: "unsupported" });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (read === undefined) return;
    let active = true;
    void read().then(
      (next) => {
        if (active) setState(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [read]);

  async function ask(): Promise<void> {
    if (read === undefined) return;
    setProblem(undefined);
    try {
      // Read again: agents may have started since the page opened.
      const now = await read();
      setState(now);
      if (now.status === "available") setAsking(true);
    } catch {
      setProblem("Octant could not reach the desktop app. Try again.");
    }
  }

  async function run(): Promise<void> {
    if (restore === undefined) return;
    setBusy(true);
    try {
      const outcome = await restore();
      // Every window is loading the restored data now; the dialog stays until then.
      if (outcome.kind === "restored") return;
      setProblem(outcome.kind === "refused" ? outcome.message : FAILURES[outcome.stage]);
    } catch {
      setProblem("Octant could not reach the desktop app. Open it again to see what it holds.");
    }
    setBusy(false);
    setAsking(false);
  }

  const offered = state.status === "available" && restore !== undefined;
  return (
    <>
      <SettingRow
        description={description(state, offered, props.lastBackup !== undefined)}
        label="Restore"
        {...(problem === undefined ? {} : { problem })}
        scope="host"
        settingId="host-restore"
      >
        {offered && props.lastBackup !== undefined ? (
          <OctantButton
            className="settings-view__action"
            onClick={() => void ask()}
            ref={button}
            type="button"
            variant="secondary"
          >
            Restart and restore…
          </OctantButton>
        ) : null}
      </SettingRow>
      {asking && state.status === "available" && props.lastBackup !== undefined ? (
        <OctantConfirmDialog
          confirmLabel={busy ? "Restoring…" : "Restart and restore"}
          destructive
          details={
            busy ? (
              <OctantAlert layout="row" tone="neutral">
                Octant is putting the backup back. Its windows reload when it is done.
              </OctantAlert>
            ) : undefined
          }
          onCancel={() => setAsking(false)}
          onConfirm={() => void run()}
          pending={busy}
          restoreFocus={button}
          title={`Go back to the backup from ${formatMemoryEventTime(props.lastBackup.at)}?`}
        >
          {[
            "Everything Octant has recorded since then is lost, and this cannot be undone. Files in your Projects are not touched.",
            stoppedWork(state),
          ]
            .filter((sentence) => sentence !== "")
            .join(" ")}
        </OctantConfirmDialog>
      ) : null}
    </>
  );
}

function description(state: BackupRestoreState, offered: boolean, hasBackup: boolean): string {
  if (state.status === "managed")
    return "Turn off Keep Octant running in the background to put a backup back here.";
  if (!offered)
    return "The desktop app on the Mac or Linux computer that runs Octant can put one back.";
  return hasBackup
    ? "Puts the last backup back. What Octant recorded after it is lost."
    : "There is no backup to put back yet.";
}
