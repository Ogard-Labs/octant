import { useEffect, useState } from "react";
import type {
  DataFolderChoice,
  DataFolderRefusal,
  DataFolderState,
  OctantHostBridge,
} from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { SettingRow, SettingsSection } from "./primitives";

/** Shown home-relative, as the default folder is; the full path stays in the title. */
function homeRelativePath(folder: string): string {
  return folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

export function formatDataSize(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const REFUSALS: Readonly<Record<DataFolderRefusal, (destination: string) => string>> = {
  "inside-current": () => "Choose a folder outside Octant's current data folder.",
  "not-empty": (destination) =>
    `${destination} already holds files. Choose an empty folder, or a folder without an Octant Data folder in it.`,
  "no-permissions": () =>
    "That disk cannot keep a folder private to your account, which Octant needs for its data. Disks formatted as exFAT or FAT, and many network shares, cannot; choose a disk formatted as APFS or Mac OS Extended on a Mac, or a Linux file system.",
  "symbolic-link": () =>
    "That folder is reached through a symbolic link. Choose the folder it points to.",
  "not-yours": () => "That folder belongs to another account on this computer.",
  "no-space": () => "That disk does not have room for Octant's data.",
  unavailable: () =>
    "Octant cannot write to that folder. If it is on another disk, check that the disk is connected.",
  "named-by-service": () =>
    "A service set up with octant server install starts Octant on the current folder and would keep using it. Remove it with octant server uninstall, move the data, then set it up again.",
};

function DataFolderPath(props: { readonly path: string }) {
  return (
    <code className="data-folder-settings__path" title={props.path}>
      {homeRelativePath(props.path)}
    </code>
  );
}

/**
 * Settings › Data & storage › Data folder: where this computer's Octant keeps
 * its data, and moving it to another folder or disk. The desktop main process
 * runs the picker and the checks; a move is made on the next launch, before
 * the host opens the data, so this section only records it and relaunches.
 */
export function DataFolderSettings(props: {
  readonly bridge:
    | Pick<
        OctantHostBridge,
        | "readDataFolder"
        | "chooseDataFolder"
        | "moveDataFolder"
        | "cancelDataFolderMove"
        | "trashPreviousDataFolder"
      >
    | undefined;
  readonly focusedSetting?: string | undefined;
}) {
  const read = props.bridge?.readDataFolder;
  const choose = props.bridge?.chooseDataFolder;
  const move = props.bridge?.moveDataFolder;
  const cancelMove = props.bridge?.cancelDataFolderMove;
  const trashPrevious = props.bridge?.trashPreviousDataFolder;
  const [state, setState] = useState<DataFolderState>();
  const [choice, setChoice] = useState<Extract<DataFolderChoice, { readonly kind: "ready" }>>();
  const [confirmingTrash, setConfirmingTrash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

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

  if (read === undefined || state === undefined || state.status === "unsupported") return null;
  const reread = read;

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch {
      setMessage("Octant could not reach the setting. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const pick = () =>
    run(async () => {
      if (choose === undefined) return;
      const picked = await choose();
      if (picked.kind === "refused")
        setMessage(REFUSALS[picked.reason](picked.destination ?? "That folder"));
      if (picked.kind === "ready") setChoice(picked);
    });
  const startMove = () =>
    run(async () => {
      if (move === undefined) return;
      const started = await move();
      setChoice(undefined);
      if (started.kind === "refused") {
        setMessage(REFUSALS[started.reason]("That folder"));
        return;
      }
      // A cancelled quit (running work kept) leaves the move recorded, and
      // its buttons work again.
      setState(await reread());
    });

  if (state.status === "named-by-environment") {
    return (
      <SettingsSection title="Data folder">
        <div className="setgroup">
          <SettingRow
            description="OCTANT_DATA_DIR names this folder for this launch, so Settings does not move it."
            focused={props.focusedSetting === "data-folder"}
            label="Data folder"
            scope="app"
            settingId="data-folder"
          >
            <DataFolderPath path={state.current} />
          </SettingRow>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      description="Where Octant keeps your threads, their history, settings and caches on this computer."
      title="Data folder"
    >
      <div className="setgroup">
        <SettingRow
          description={
            state.usual ? "Octant's usual folder on this computer." : "A folder you moved it to."
          }
          focused={props.focusedSetting === "data-folder"}
          label="Data folder"
          more="Move copies everything to the folder you choose while Octant is closed, checks every file, and opens Octant from there. Worktrees and files in your Projects stay where they are; worktrees have their own location under Worktrees. On a disk set to ignore ownership (macOS sets external disks that way by default), other accounts on this computer can open the folder."
          scope="app"
          settingId="data-folder"
        >
          <div className="data-folder-settings">
            <DataFolderPath path={state.current} />
            <OctantButton
              disabled={busy || choose === undefined}
              onClick={() => void pick()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Move…
            </OctantButton>
          </div>
        </SettingRow>
        {state.moveTo === undefined ? null : (
          <OctantAlert
            action={
              <div className="data-folder-settings">
                <OctantButton
                  disabled={busy || cancelMove === undefined}
                  onClick={() =>
                    void run(async () => {
                      if (cancelMove !== undefined) setState(await cancelMove());
                    })
                  }
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Don't move
                </OctantButton>
                <OctantButton
                  disabled={busy || move === undefined}
                  onClick={() => void startMove()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Relaunch now
                </OctantButton>
              </div>
            }
            layout="row"
            tone="neutral"
          >
            {`Octant moves its data to ${state.moveTo} the next time it opens.`}
          </OctantAlert>
        )}
        {state.previous === undefined ? null : (
          <SettingRow
            description="Octant no longer uses this folder, which holds your data as it was before the move."
            more="Moving it to the Trash frees its space once you empty the Trash."
            focused={props.focusedSetting === "data-folder-previous"}
            label="Previous data folder"
            scope="app"
            settingId="data-folder-previous"
          >
            <div className="data-folder-settings">
              <DataFolderPath path={state.previous} />
              <OctantButton
                disabled={busy || trashPrevious === undefined}
                onClick={() => setConfirmingTrash(true)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Move to Trash
              </OctantButton>
            </div>
          </SettingRow>
        )}
      </div>
      {message === undefined &&
      (state.removal === undefined || state.removal === "trashed") ? null : (
        <OctantAlert layout="row" tone="danger">
          {message ??
            (state.removal === "in-use"
              ? "Octant is still running on the previous data folder, so it stays."
              : "Octant could not move the previous data folder to the Trash.")}
        </OctantAlert>
      )}
      {choice === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Move and relaunch"
          details={`${formatDataSize(choice.freeBytes)} free on that disk.`}
          onCancel={() => setChoice(undefined)}
          onConfirm={() => void startMove()}
          pending={busy}
          title="Move Octant's data?"
        >
          Octant quits, copies {formatDataSize(choice.bytes)} to {choice.destination}, checks every
          file and opens again from there. Nothing in {homeRelativePath(state.current)} changes, and
          that folder stays until you move it to the Trash.
        </OctantConfirmDialog>
      )}
      {!confirmingTrash || state.previous === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Move to Trash"
          destructive
          onCancel={() => setConfirmingTrash(false)}
          onConfirm={() =>
            void run(async () => {
              setConfirmingTrash(false);
              if (trashPrevious !== undefined) setState(await trashPrevious());
            })
          }
          pending={busy}
          title="Move the previous data folder to the Trash?"
        >
          {state.previous} holds your data as it was before the move. Octant no longer uses it.
        </OctantConfirmDialog>
      )}
    </SettingsSection>
  );
}
