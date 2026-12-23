import { useEffect, useRef } from "react";
import { setMobileThreadRest, type MobileInboxRow } from "@octant/client-runtime";
import { presentStaleHostSecurity } from "@octant/domain";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { mobileThreadWoke, threadRowKey } from "./threadArrangement";

/**
 * Opening a thread whose snooze ended is the acknowledgement, as on the
 * desktop: its computer drops the spent snooze and the row stops saying so.
 * Every host of a thread asks this once for each `open` it shows, whichever
 * way the thread was reached. A settled thread stays settled, since waking it
 * would bring it back too. Only a snooze that had ended by then is spent:
 * looking at a sleeping thread does not wake it, whatever its agent does
 * meanwhile, and a snooze that ends while it is open is still news for the list.
 */
export function useSnoozeSeen(open: { readonly row: MobileInboxRow }, onScreen: boolean): void {
  const { health } = useMobileSession();
  const { currentLists, lastStanding, refresh, rows, transportFor } = useMobileThreads();
  const visit = useRef<{ readonly at: Date; left: number; asked?: number | undefined }>(undefined);
  useEffect(() => {
    visit.current = onScreen ? { at: new Date(), left: 2 } : undefined;
  }, [onScreen, open]);
  // Each render, since a link opens a thread before its computer has answered.
  useEffect(() => {
    const seen = visit.current;
    if (seen === undefined || seen.left === 0) return;
    // A link or a search hit names its thread alone; the list knows its snooze.
    const key = threadRowKey(open.row);
    const row = rows.find((entry) => threadRowKey(entry) === key);
    if (row?.version === undefined || row.version === seen.asked) return;
    const transport = transportFor(row.hostId);
    const listedAt = transport === undefined ? undefined : currentLists.get(transport);
    // Only its computer knows how the thread stands, not the list the phone kept.
    if (listedAt === undefined || row.completedAt !== undefined) return;
    if (!mobileThreadWoke(row, seen.at)) {
      // A push can open a thread ahead of the list, so the first list read
      // since then has the last word.
      if (listedAt > seen.at.getTime()) seen.left = 0;
      return;
    }
    const standing = lastStanding(row.hostId);
    const reached = health.find((entry) => entry.hostId === row.hostId)?.kind ?? "idle";
    if (
      transport === undefined ||
      standing === undefined ||
      standing.accessLevel === "read-only" ||
      !presentStaleHostSecurity(reached).allowProductMutations
    )
      return;
    const left = seen.left - 1;
    seen.left = 0;
    seen.asked = row.version;
    setMobileThreadRest({ transport, row, action: { kind: "wake" } }).then(
      (result) => {
        // The thread had moved on since the list was read: its next row may ask once more.
        if (result.status === "refused") seen.left = left;
        return refresh();
      },
      () => undefined,
    );
  });
}
