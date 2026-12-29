import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow } from "@octant/client-runtime";

/** Only a listed source on the same computer may disclose a title or open a thread. */
export function forkSourceRow(
  rows: readonly MobileInboxRow[],
  selected: Pick<MobileInboxRow, "hostId" | "threadId" | "mode">,
  thread:
    | {
        readonly id: string;
        readonly branchedFrom?: { readonly threadId: string } | undefined;
        readonly forkedFrom?: { readonly threadId: string } | undefined;
      }
    | undefined,
): MobileInboxRow | undefined {
  if (thread?.id !== selected.threadId) return undefined;
  const id = (selected.mode === THREAD_ROUTE.text ? thread.branchedFrom : thread.forkedFrom)
    ?.threadId;
  if (!id || id === selected.threadId) return undefined;
  return rows.find(
    (candidate) =>
      candidate.hostId === selected.hostId &&
      candidate.mode === selected.mode &&
      candidate.threadId === id &&
      !candidate.restored,
  );
}
