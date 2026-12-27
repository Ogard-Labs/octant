import { useCallback } from "react";
import {
  readMobileHostInbox,
  restoreArchivedMobileThread,
  setMobileThreadRest,
  type MobileInboxRow,
  type MobileThreadRestAction,
  type MobileThreadRestResult,
} from "@octant/client-runtime";
import { presentStaleHostSecurity } from "@octant/domain";
import { useMobileSession } from "../session/MobileSessionContext";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { threadRowKey } from "./threadArrangement";
import { runThreadChanges, selectionNotice } from "./threadChanges";
import type { SelectionRun } from "./threadRowActions";
import { t } from "../language/translate";

export function useSendThreadChange() {
  const { health } = useMobileSession();
  const { transportFor, lastStanding } = useMobileThreadActions();
  return useCallback(
    async (
      row: MobileInboxRow,
      action: MobileThreadRestAction,
    ): Promise<MobileThreadRestResult> => {
      const transport = transportFor(row.hostId);
      if (transport === undefined)
        return { status: "refused", message: t("This computer is not connected.") };
      if (lastStanding(row.hostId)?.accessLevel === "read-only" || row.toolsOff)
        return { status: "refused", message: t("This device cannot change this thread.") };
      const gate = presentStaleHostSecurity(
        health.find((entry) => entry.hostId === row.hostId)?.kind ?? "idle",
      );
      if (!gate.allowProductMutations) return { status: "refused", message: gate.message };
      if (action.kind === "unarchive") return restoreArchivedMobileThread({ transport, row });
      if (row.version !== undefined) return setMobileThreadRest({ transport, row, action });

      // Never replace a missing pin or settlement receipt with another device's later version.
      if (action.kind === "pin" || (action.kind === "reopen" && action.undoesSettle === true)) {
        return {
          status: "refused",
          message: t("The computer didn’t confirm the thread version. Check the refreshed list."),
        };
      }
      // Only an Undo can lack a version. A host that omitted it from the reply
      // must still show the expected state before we use the version it lists.
      const latest = await readMobileHostInbox(transport, {
        threadList: lastStanding(row.hostId)?.actsAsHostPerson === true,
      });
      const current = latest.rows.find((entry) => threadRowKey(entry) === threadRowKey(row));
      if (
        current === undefined ||
        (action.kind === "reopen" && current.completedAt === undefined) ||
        (action.kind === "wake" && current.snooze === undefined)
      ) {
        return {
          status: "refused",
          message: t("The thread changed. Refresh the list and try again."),
        };
      }
      return setMobileThreadRest({ transport, row: current, action });
    },
    [health, lastStanding, transportFor],
  );
}

export function useRunSelection() {
  const { refresh, setRead, showThreadNotice } = useMobileThreadActions();
  const send = useSendThreadChange();
  return useCallback(
    async (rows: ReadonlyArray<MobileInboxRow>, action: SelectionRun) => {
      if (action.kind === "mark-read" || action.kind === "mark-unread") {
        for (const row of rows) setRead(row, action.kind === "mark-read");
        showThreadNotice(selectionNotice(action.kind, { changed: rows, refused: [] }));
        return;
      }
      const result = await runThreadChanges(rows, (row) => send(row, action));
      if (result.changed.length > 0) hapticSuccess();
      else hapticFailure();
      showThreadNotice(selectionNotice(action.kind, result));
      await refresh();
    },
    [refresh, send, setRead, showThreadNotice],
  );
}
