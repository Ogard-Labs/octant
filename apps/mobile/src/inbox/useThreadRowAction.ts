import { useState } from "react";
import {
  setMobileThreadRest,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileThreadRestAction,
} from "@octant/client-runtime";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { afterThreadChange } from "./threadChanges";
import type { ThreadRowLocalRun } from "./threadRowActions";
import { t } from "../language/translate";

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
  /** Where a custom snooze asks for its time; absent where no one asks. */
  readonly onAskWakeTime?: (() => void) | undefined;
}): {
  readonly busy: boolean;
  readonly run: (action: MobileThreadRestAction | ThreadRowLocalRun) => void;
} {
  const [busy, setBusy] = useState(false);
  const { showThreadNotice, setRead, refresh } = useMobileThreadActions();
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
      if (action.kind === "ask-wake-time") {
        input.onAskWakeTime?.();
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
              if (action.kind === "pin") void refresh();
              return;
            }
            hapticSuccess();
            if (action.kind === "pin" && action.pinned !== (row.pinned === true)) {
              const verb = action.pinned ? "pinned" : "unpinned";
              showThreadNotice({
                text: action.pinned
                  ? t("Pinned. This thread won’t settle from inactivity.")
                  : t("Unpinned."),
                ...(result.version === undefined
                  ? {}
                  : { undo: { verb, rows: [afterThreadChange(row, result)] } }),
              });
            } else if (action.kind === "put-away" || action.kind === "archive") {
              const verb = action.kind === "put-away" ? "settled" : "archived";
              showThreadNotice({
                text: t`Thread ${verb}`,
                undo: { verb, rows: [afterThreadChange(row, result)] },
              });
            }
            input.onDone(action);
          },
          () => {
            input.onFailed(t("The computer didn’t confirm the change. Check the refreshed list."));
            void refresh();
          },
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
