import { type ReactNode, useEffect, useState } from "react";
import { homeRelativePath } from "../lib/homeRelativePath";
import { MiddleTruncatedText } from "../lib/MiddleTruncatedText";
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

export type DataFolderBridge = Pick<
  OctantHostBridge,
  | "readDataFolder"
  | "chooseDataFolder"
  | "moveDataFolder"
  | "cancelDataFolderMove"
  | "trashPreviousDataFolder"
  | "revealDataFolder"
>;

export interface DataFolderMove {
  /** Absent until the desktop answers, and where this window cannot move the data. */
  readonly state: DataFolderState | undefined;
  /** A picked folder waiting for the person to confirm the move. */
  readonly choice: Extract<DataFolderChoice, { readonly kind: "ready" }> | undefined;
  readonly busy: boolean;
  /** Why the last request did not go through. */
  readonly message: string | undefined;
  readonly pick: (() => void) | undefined;
  readonly startMove: (() => void) | undefined;
  readonly closeChoice: () => void;
  readonly dropMove: (() => void) | undefined;
  readonly trashPrevious: (() => void) | undefined;
}

/**
 * Reads where Octant keeps its data and runs the requests that move it. The
 * desktop main process runs the picker and the checks; a move is made on the
 * next launch, before the host opens the data, so this only records it and
 * relaunches. Settings and first run share it.
 *
 * `inView` reads again each time the surface comes back into view. First run
 * stays mounted while Settings covers it, and a move dropped there otherwise
 * stayed on offer in first run, where Relaunch now was refused.
 */
export function useDataFolderMove(
  bridge: DataFolderBridge | undefined,
  inView = true,
): DataFolderMove {
  const read = bridge?.readDataFolder;
  const choose = bridge?.chooseDataFolder;
  const move = bridge?.moveDataFolder;
  const cancelMove = bridge?.cancelDataFolderMove;
  const trash = bridge?.trashPreviousDataFolder;
  const [state, setState] = useState<DataFolderState>();
  const [choice, setChoice] = useState<DataFolderMove["choice"]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    if (read === undefined || !inView) return;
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
  }, [read, inView]);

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

  return {
    state: read === undefined ? undefined : state,
    choice,
    busy,
    message,
    pick:
      choose === undefined
        ? undefined
        : () =>
            void run(async () => {
              const picked = await choose();
              if (picked.kind === "refused")
                setMessage(REFUSALS[picked.reason](picked.destination ?? "That folder"));
              if (picked.kind === "ready") setChoice(picked);
            }),
    startMove:
      move === undefined || read === undefined
        ? undefined
        : () =>
            void run(async () => {
              const started = await move();
              setChoice(undefined);
              if (started.kind === "refused") {
                setMessage(REFUSALS[started.reason]("That folder"));
                return;
              }
              // A cancelled quit (running work kept) leaves the move recorded,
              // and its buttons work again.
              setState(await read());
            }),
    closeChoice: () => setChoice(undefined),
    dropMove:
      cancelMove === undefined
        ? undefined
        : () =>
            void run(async () => {
              setState(await cancelMove());
            }),
    trashPrevious:
      trash === undefined
        ? undefined
        : () =>
            void run(async () => {
              setState(await trash());
            }),
  };
}

/**
 * A path to read, not to copy: the ordinary face, cut in the middle so the
 * folder's own name stays, the whole path in its tooltip. As inline code its
 * width cap did not hold where the path stood alone in a row, and a launch
 * folder ran to the card's edge.
 */
export function DataFolderPath(props: { readonly path: string }) {
  return (
    <MiddleTruncatedText
      className="data-folder-settings__path"
      title={props.path}
      value={homeRelativePath(props.path)}
    />
  );
}

/**
 * The data folder's own name at the row's end, the whole path in its tooltip:
 * as a line of its own under the sentence, the full path stretched the row by
 * a line to say what the name says.
 */
function DataFolderName(props: { readonly path: string }) {
  const name = props.path.split(/[\\/]/).findLast((part) => part.length > 0) ?? props.path;
  return (
    <span className="data-folder-settings__path" title={props.path}>
      {name}
    </span>
  );
}

/** A move the person chose that waits for Octant's next launch. */
export function DataFolderPendingMove(props: {
  readonly move: DataFolderMove;
  readonly moveTo: string;
}) {
  const { move } = props;
  return (
    <OctantAlert
      action={
        <div className="data-folder-settings">
          <OctantButton
            disabled={move.busy || move.dropMove === undefined}
            onClick={move.dropMove}
            size="sm"
            type="button"
            variant="ghost"
          >
            Don't move
          </OctantButton>
          <OctantButton
            disabled={move.busy || move.startMove === undefined}
            onClick={move.startMove}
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
      {`Octant moves its data to ${props.moveTo} the next time it opens.`}
    </OctantAlert>
  );
}

/** Asks before a picked folder takes the data, naming its size and what stays. */
export function DataFolderMoveConfirm(props: {
  readonly move: DataFolderMove;
  readonly current: string;
}) {
  const { move } = props;
  const choice = move.choice;
  if (choice === undefined) return null;
  return (
    <OctantConfirmDialog
      confirmLabel="Move and relaunch"
      details={`${formatDataSize(choice.freeBytes)} free on that disk.`}
      onCancel={move.closeChoice}
      onConfirm={() => move.startMove?.()}
      pending={move.busy}
      title="Move Octant's data?"
    >
      Octant quits, copies {formatDataSize(choice.bytes)} to {choice.destination}, checks every file
      and opens again from there. Nothing in {homeRelativePath(props.current)} changes, and that
      folder stays until you move it to the Trash.
    </OctantConfirmDialog>
  );
}

/**
 * Settings › Data & storage › Your data › Data folder: where this computer's
 * Octant keeps its data, and moving it to another folder or disk. With
 * `frame` it hands its rows and its notice to the section that holds them:
 * Your data leads its group with the rows and puts the notice after the
 * group, as every Settings notice sits (null for both where the folder cannot
 * be moved). Without, it draws a section of its own, where Your data's other
 * rows are not offered.
 */
export function DataFolderSettings(props: {
  readonly bridge: DataFolderBridge | undefined;
  readonly focusedSetting?: string | undefined;
  readonly frame?: (parts: { readonly rows: ReactNode; readonly notice: ReactNode }) => ReactNode;
}) {
  const move = useDataFolderMove(props.bridge);
  const [confirmingTrash, setConfirmingTrash] = useState(false);
  const { state, busy, message } = move;
  // Only Octant's own window on a Mac shows the folder; a browser or a
  // paired client has no such action, and the app names no file manager on
  // other systems.
  const reveal = props.bridge?.revealDataFolder;
  const revealButton =
    reveal === undefined ? null : (
      <OctantButton
        onClick={() => void reveal().catch(() => undefined)}
        size="sm"
        type="button"
        variant="outline"
      >
        Show in Finder
      </OctantButton>
    );

  if (state === undefined || state.status === "unsupported") {
    return props.frame === undefined ? null : props.frame({ rows: null, notice: null });
  }

  if (state.status === "named-by-environment") {
    const row = (
      <SettingRow
        description="Octant was started with this folder named for this launch, so Settings does not move it."
        focused={props.focusedSetting === "data-folder"}
        label="Data folder"
        scope="app"
        settingId="data-folder"
      >
        <div className="data-folder-settings">
          <DataFolderName path={state.current} />
          {revealButton}
        </div>
      </SettingRow>
    );
    return props.frame !== undefined ? (
      props.frame({ rows: row, notice: null })
    ) : (
      <SettingsSection title="Your data">
        <div className="setgroup">{row}</div>
      </SettingsSection>
    );
  }

  const rows = (
    <>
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
          <DataFolderName path={state.current} />
          {revealButton}
          <OctantButton
            disabled={busy || move.pick === undefined}
            onClick={move.pick}
            size="sm"
            type="button"
            variant="secondary"
          >
            Move…
          </OctantButton>
        </div>
      </SettingRow>
      {state.moveTo === undefined ? null : (
        <DataFolderPendingMove move={move} moveTo={state.moveTo} />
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
              disabled={busy || move.trashPrevious === undefined}
              onClick={() => setConfirmingTrash(true)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Move to Trash…
            </OctantButton>
          </div>
        </SettingRow>
      )}
    </>
  );
  // A notice and its dialogs follow the group, never a row inside it.
  const notice = (
    <>
      {message === undefined &&
      (state.removal === undefined || state.removal === "trashed") ? null : (
        <OctantAlert layout="row" tone="danger">
          {message ??
            (state.removal === "in-use"
              ? "Octant is still running on the previous data folder, so it stays."
              : "Octant could not move the previous data folder to the Trash.")}
        </OctantAlert>
      )}
      <DataFolderMoveConfirm current={state.current} move={move} />
      {!confirmingTrash || state.previous === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Move to Trash"
          destructive
          onCancel={() => setConfirmingTrash(false)}
          onConfirm={() => {
            setConfirmingTrash(false);
            move.trashPrevious?.();
          }}
          pending={busy}
          title="Move the previous data folder to the Trash?"
        >
          {state.previous} holds your data as it was before the move. Octant no longer uses it.
        </OctantConfirmDialog>
      )}
    </>
  );
  return props.frame !== undefined ? (
    props.frame({ rows, notice })
  ) : (
    <SettingsSection
      description="Where Octant keeps your threads, their history, settings and caches on this computer."
      title="Your data"
    >
      <div className="setgroup">{rows}</div>
      {notice}
    </SettingsSection>
  );
}
