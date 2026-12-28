import { useEffect, useMemo, useState } from "react";
import { mobileNotificationPort } from "./mobileNotificationPort";
import { mobilePushRegistrationBook } from "./mobilePushRegistrationBook";

/**
 * The computers that send this phone notifications, by host id. Undefined
 * until the phone has read them, and where the build cannot receive any.
 */
export function useNotifiedHosts(options: {
  readonly enabled: boolean;
  readonly refreshKey: string;
}): ReadonlySet<string> | undefined {
  const choices = useComputerAlerts(options);
  return useMemo(() => choices && new Set(choices.keys()), [choices]);
}

export interface ComputerAlerts {
  readonly approvals: boolean;
  readonly waiting: boolean;
  readonly failures: boolean;
  readonly completions: boolean;
  readonly devices: boolean;
}

/** Keep registration keys and device identifiers out of display state. */
export function useComputerAlerts(options: {
  readonly enabled: boolean;
  readonly refreshKey: string;
}): ReadonlyMap<string, ComputerAlerts> | undefined {
  const { enabled, refreshKey } = options;
  const [notified, setNotified] = useState<ReadonlyMap<string, ComputerAlerts>>();
  useEffect(() => {
    setNotified(undefined);
    if (!enabled || !mobileNotificationPort.available) return;
    let live = true;
    void mobilePushRegistrationBook()
      .list()
      .then((records) => {
        if (!live) return;
        const next = new Map<string, ComputerAlerts>();
        for (const entry of records) {
          if (entry.forgetPending) continue;
          next.set(entry.hostId, {
            approvals: entry.approvalNeeded !== false,
            waiting: entry.waiting !== false,
            failures: entry.failure !== false,
            completions: entry.completion !== false,
            devices: entry.newDevices !== false,
          });
        }
        setNotified(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, refreshKey]);
  return notified;
}
