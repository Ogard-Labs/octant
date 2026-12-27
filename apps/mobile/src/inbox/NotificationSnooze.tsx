import { useEffect, useState, type ReactNode } from "react";
import { MOBILE_LIST_READ_TIMEOUT_MS, type MobileInboxRow } from "@octant/client-runtime";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";
import { threadRowActions } from "./threadRowActions";
import { useRowWatchOnly } from "./useThreadRowAction";
import { t } from "../language/translate";

/** A link identifies a thread, never its title, version or wake time. */
export function NotificationSnooze({
  target,
  checking,
  onClose,
}: {
  readonly target: MobileInboxRow;
  readonly checking: ReactNode;
  readonly onClose: (notice?: string) => void;
}) {
  const { health, transports } = useMobileSession();
  const { currentLists, rows, refreshComputer } = useMobileThreads();
  const transport = transports.find((t) => t.hostId === target.hostId);
  const state = health.find((host) => host.hostId === target.hostId)?.kind;
  const connecting = state === "connecting" || state === "idle" || state === undefined;
  const watchOnly = useRowWatchOnly(target);
  const [checked, setChecked] = useState<MobileInboxRow>();
  const [completed, setCompleted] = useState(false);
  useEffect(() => {
    setChecked(undefined);
    // On a cold launch the vault and registry can be ready before the connection.
    if (connecting) {
      const timeout = setTimeout(() => setChecked(target), MOBILE_LIST_READ_TIMEOUT_MS);
      return () => clearTimeout(timeout);
    }
    if (state !== "ready" || transport === undefined) {
      setChecked(target);
      return;
    }
    let canceled = false;
    void refreshComputer(target.hostId).then(() => {
      if (!canceled) setChecked(target);
    });
    return () => {
      canceled = true;
    };
  }, [connecting, refreshComputer, state, target, transport]);

  const row = rows.find(
    (r) => r.hostId === target.hostId && r.mode === target.mode && r.threadId === target.threadId,
  );
  const ready = transport !== undefined && currentLists.has(transport) && state === "ready";
  const snooze =
    row &&
    threadRowActions(row, new Date()).find(
      (offer) => offer.kind !== "action" && offer.id === "snooze",
    );
  const reason = !ready
    ? t("Couldn’t check this thread. Reconnect to the computer to snooze it.")
    : watchOnly
      ? t("This phone has read-only access to this computer.")
      : row === undefined || row.completedAt !== undefined
        ? t("This thread is no longer active.")
        : snooze?.kind === "refused"
          ? snooze.reason
          : snooze?.kind !== "choice"
            ? t("This thread is already snoozed.")
            : undefined;

  useEffect(() => {
    if (!completed && checked === target && reason !== undefined) onClose(reason);
  }, [checked, completed, target, reason, onClose]);

  if (checked !== target) return checking;
  if ((!completed && reason !== undefined) || !row) return null;
  return (
    <ThreadRowActionsSheet
      row={row}
      transport={transport}
      snoozeOnly
      onChanged={() => {
        setCompleted(true);
        void refreshComputer(target.hostId);
      }}
      onClose={() => onClose()}
    />
  );
}
