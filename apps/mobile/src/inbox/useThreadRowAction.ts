import { useState } from "react";
import {
  setMobileThreadRest,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileThreadRestAction,
} from "@octant/client-runtime";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { useMobileThreadActions } from "./MobileThreadsContext";
import type { ThreadRowLocalRun } from "./threadRowActions";

/**
 * Sends one row action to its computer, and what the computer said if it
 * refused. The phone's own actions (read marks, asking for a new title) are
 * done here without a request.
 */
export function useThreadRowAction(input: {
  readonly row: MobileInboxRow;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onDone: (action: MobileThreadRestAction) => void;
  readonly onFailed: (message: string) => void;
  /** Where a rename asks for the new title; absent where no one asks. */
  readonly onAskTitle?: (() => void) | undefined;
}): {
  readonly busy: boolean;
  readonly run: (action: MobileThreadRestAction | ThreadRowLocalRun) => void;
} {
  const [busy, setBusy] = useState(false);
  const { offerUndo, setRead } = useMobileThreadActions();
  const { row, transport } = input;
  return {
    busy,
    run: (action) => {
      if (action.kind === "mark-read" || action.kind === "mark-unread") {
        setRead(row, action.kind === "mark-read");
        return;
      }
      if (action.kind === "ask-title") {
        input.onAskTitle?.();
        return;
      }
      if (transport === undefined || busy) return;
      setBusy(true);
      setMobileThreadRest({ transport, row, action })
        .then(
          (result) => {
            if (result.status === "refused") {
              hapticFailure();
              input.onFailed(result.message);
              return;
            }
            hapticSuccess();
            // Settling and archiving each leave the way back over the list.
            if (action.kind === "put-away")
              offerUndo({ verb: "settled", text: "Thread settled", rows: [row] });
            if (action.kind === "archive") {
              // The row's own version is stale after the archive; keep the host's answer, or none.
              const { version: _stale, ...rest } = row;
              offerUndo({
                verb: "archived",
                text: "Thread archived",
                rows: [result.version === undefined ? rest : { ...rest, version: result.version }],
              });
            }
            input.onDone(action);
          },
          () => input.onFailed("The host could not be reached. Nothing changed."),
        )
        .finally(() => setBusy(false));
    },
  };
}

/**
 * Whether this phone's session on the thread's computer may only watch, as that
 * computer last said; unknown counts as able, as the row's actions always did.
 */
export function useRowWatchOnly(row: Pick<MobileInboxRow, "hostId">): boolean {
  const { lastStanding } = useMobileThreadActions();
  return lastStanding(row.hostId)?.accessLevel === "read-only";
}
