import type { ThreadMoveThreadStatus } from "@octant/contracts";

/**
 * What holds a thread so that its composer gives way to the frozen bar:
 * moving away, set to move once its turn ends, waiting for an owner phone to
 * confirm the move, handed over through its branch, or arriving here and not
 * yet committed. A failed move holds nothing; its notice sits in the
 * Environment and the composer returns.
 */
export function holdsThread(status: ThreadMoveThreadStatus | undefined): boolean {
  return (
    status?.sending !== undefined ||
    status?.waiting !== undefined ||
    status?.waitingForPhone !== undefined ||
    status?.handedOver !== undefined ||
    status?.arriving !== undefined
  );
}
