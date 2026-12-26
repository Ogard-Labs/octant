import { useCallback } from "react";
import { Alert } from "react-native";
import { setMobileThreadRest, type MobileInboxRow } from "@octant/client-runtime";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { settleableRows } from "./threadRowActions";
import { runThreadChanges, selectionNotice } from "./threadChanges";
import { t } from "../language/translate";

/**
 * Settles every thread under a heading, each with its own command and version,
 * and leaves one Undo that re-opens exactly the ones the host settled.
 */
export function useSettleAll(): (rows: ReadonlyArray<MobileInboxRow>) => void {
  const { showThreadNotice, refresh, transportFor } = useMobileThreadActions();
  return useCallback(
    (rows) => {
      void (async () => {
        const outcome = await runThreadChanges(rows, async (row) => {
          const transport = transportFor(row.hostId);
          return transport === undefined
            ? { status: "refused", message: t("This computer is not connected.") }
            : setMobileThreadRest({ transport, row, action: { kind: "put-away" } });
        });
        const { text, undo } = selectionNotice("put-away", outcome);
        if (undo !== undefined) {
          hapticSuccess();
          showThreadNotice({ text, undo });
        } else {
          hapticFailure();
        }
        // Each refused thread is named with the host's words, up to five.
        if (outcome.refused.length > 0)
          Alert.alert(
            text,
            outcome.refused
              .slice(0, 5)
              .map((entry) => `${formatScreenshotSafeLabel(entry.row.title)}: ${entry.message}`)
              .join("\n"),
          );
        await refresh();
      })();
    },
    [showThreadNotice, refresh, transportFor],
  );
}

/** Keeps the rows a heading's Settle all may act on, leaving out computers this phone may only watch. */
export function useSettleableRows(): (
  rows: ReadonlyArray<MobileInboxRow>,
) => ReadonlyArray<MobileInboxRow> {
  const { lastStanding } = useMobileThreadActions();
  return useCallback((rows) => settleableRows(rows, lastStanding), [lastStanding]);
}
