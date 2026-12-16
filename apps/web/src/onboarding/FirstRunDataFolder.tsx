import {
  DataFolderMoveConfirm,
  DataFolderPath,
  DataFolderPendingMove,
  type DataFolderMove,
} from "../settings/DataFolderSettings";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { Database } from "../ui/icons";
import { FirstRunOption } from "./FirstRunOption";

/**
 * Optional setup › Data folder: the same move as Settings › Data & storage,
 * offered while the folder is still small. Only the desktop that owns the data
 * can move it, so a window without that bridge, or a folder that
 * OCTANT_DATA_DIR names, shows nothing here.
 */
export function FirstRunDataFolder(props: {
  readonly move: DataFolderMove;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { move } = props;
  const state = move.state;
  if (state?.status !== "available") return null;
  return (
    <FirstRunOption
      className="first-run__data-folder"
      icon={Database}
      label="Data folder"
      onOpenChange={props.onOpenChange}
      open={props.open}
    >
      <p className="first-run__caveat" role="note">
        Octant keeps your threads, their history, settings and caches in this folder. To keep them
        on another disk, move it now while it is small. Octant relaunches from the new folder and
        opens this page again.
      </p>
      <div className="first-run__data-folder-row">
        <DataFolderPath path={state.current} />
        <OctantButton
          disabled={move.busy || move.pick === undefined}
          onClick={move.pick}
          size="sm"
          type="button"
          variant="secondary"
        >
          Move…
        </OctantButton>
      </div>
      {state.moveTo === undefined ? null : (
        <DataFolderPendingMove move={move} moveTo={state.moveTo} />
      )}
      {move.message === undefined ? null : (
        <OctantAlert layout="row" tone="danger">
          {move.message}
        </OctantAlert>
      )}
      <DataFolderMoveConfirm current={state.current} move={move} />
    </FirstRunOption>
  );
}
