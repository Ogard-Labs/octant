import type { RefObject } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

interface DeviceConfirmProps {
  readonly pending?: boolean;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** Asked wherever this computer's remote listener can be turned off. */
export function DisableListenerConfirm(
  props: DeviceConfirmProps & {
    /** Left out where the paired devices have not been read. */
    readonly pairedDevices?: number;
  },
) {
  const { pairedDevices = 0, ...dialog } = props;
  const who =
    pairedDevices === 0
      ? "Paired devices stay"
      : pairedDevices === 1
        ? "1 paired device stays"
        : `${String(pairedDevices)} paired devices stay`;
  return (
    <OctantConfirmDialog
      {...dialog}
      confirmLabel="Disable listener"
      destructive
      title="Disable the remote listener?"
    >
      {who} paired but cannot reach this computer until you enable the listener again. Work on this
      computer goes on.
    </OctantConfirmDialog>
  );
}

/** Asked wherever this app's key for another computer can be replaced. */
export function RotateKeyConfirm(props: DeviceConfirmProps & { readonly computer: string }) {
  const { computer, ...dialog } = props;
  return (
    <OctantConfirmDialog
      {...dialog}
      confirmLabel="Rotate key"
      destructive
      title={`Rotate key for ${computer}?`}
    >
      This app gets a new device key for {computer}. The current one stops working immediately and
      cannot be restored. The computer stays paired and reconnects with the new key.
    </OctantConfirmDialog>
  );
}
