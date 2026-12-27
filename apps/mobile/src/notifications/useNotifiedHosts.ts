import { useEffect, useState } from "react";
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
  const { enabled, refreshKey } = options;
  const [notified, setNotified] = useState<ReadonlySet<string>>();
  useEffect(() => {
    if (!enabled || !mobileNotificationPort.available) return;
    let live = true;
    void mobilePushRegistrationBook()
      .list()
      .then((records) => {
        if (!live) return;
        setNotified(
          new Set(records.flatMap((entry) => (entry.forgetPending === true ? [] : [entry.hostId]))),
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, refreshKey]);
  return notified;
}
