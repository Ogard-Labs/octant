import type { CheckoutThreadCommand } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";

export const COORDINATOR_SCOPE_LOCAL_ONLY =
  "Only a window on this computer can change where a coordinator works.";

/** Whether a command saves or previews where a coordinator works. A Stop is neither. */
export function changesCoordinatorScope(command: CheckoutThreadCommand): boolean {
  return (
    command.kind === THREAD_COMMAND.checkout.setCoordinatorScope ||
    (command.kind === THREAD_COMMAND.checkout.previewCoordinatorChange &&
      command.change.kind === "scope")
  );
}
