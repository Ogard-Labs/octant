import { useCallback } from "react";
import { Alert } from "react-native";
import { setMobileThreadRest, type MobileInboxRow } from "@octant/client-runtime";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { settleAllSummary, settleableRows, settleThreads } from "./threadRowActions";

/**
 * Settles every thread under a heading, each with its own command and version,
 * and leaves one Undo that re-opens exactly the ones the host settled.
 */
export function useSettleAll(): (rows: ReadonlyArray<MobileInboxRow>) => void {
  const { offerUndo, refresh, transportFor } = useMobileThreadActions();
  return useCallback(
    (rows) => {
      void (async () => {
        const outcome = await settleThreads(rows, async (row) => {
          const transport = transportFor(row.hostId);
          return transport === undefined
            ? { status: "refused", message: "This computer is not connected." }
            : setMobileThreadRest({ transport, row, action: { kind: "put-away" } });
        });
        const summary = settleAllSummary(outcome);
        if (outcome.settled.length > 0) {
          hapticSuccess();
          offerUndo({ verb: "settled", text: summary, rows: outcome.settled });
        } else {
          hapticFailure();
        }
        // Each refused thread is named with the host's words, up to five.
        if (outcome.refused.length > 0)
          Alert.alert(
            summary,
            outcome.refused
              .slice(0, 5)
              .map((entry) => `${formatScreenshotSafeLabel(entry.row.title)}: ${entry.message}`)
              .join("\n"),
          );
        await refresh();
      })();
    },
    [offerUndo, refresh, transportFor],
  );
}

/** Keeps the rows a heading's Settle all may act on, leaving out computers this phone may only watch. */
export function useSettleableRows(): (
  rows: ReadonlyArray<MobileInboxRow>,
) => ReadonlyArray<MobileInboxRow> {
  const { lastStanding } = useMobileThreadActions();
  return useCallback((rows) => settleableRows(rows, lastStanding), [lastStanding]);
}
