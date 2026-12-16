import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { rotatePhoneNotifications } from "./enablePhoneNotifications";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import type { PushRegistrationBook } from "./pushRegistrationBook";

interface Delivery {
  readonly decisionsOnly: boolean;
  readonly result: "off" | "unconfirmed" | "confirmed" | ReadonlyArray<string>;
}

/**
 * Keeps this phone's notification registrations current for as long as the app
 * is open: once when the app starts, again whenever a computer connects, and
 * whenever the app returns to the foreground, which is when the system's push
 * token may have changed. Switching focus uses the same queue. A late receipt
 * for a previous focus must never say that the latest choice was saved.
 */
export function usePhoneNotificationRotation(input: {
  /** Offline sample sessions must not read or mutate the real notification book. */
  readonly enabled: boolean;
  readonly book: PushRegistrationBook;
  readonly permission: MobileNotificationPermissionPort;
  readonly decisionsOnly: boolean;
  readonly deviceIdForHost: (hostId: string) => Promise<string | undefined>;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  /** Changes when a computer connects or drops, so a waiting registration is retried. */
  readonly transports: ReadonlyArray<MobileRemoteTransport>;
}) {
  const latest = useRef(input);
  latest.current = input;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const running = useRef(false);
  const queued = useRef(false);
  const [last, setLast] = useState<Delivery>();

  const run = useCallback(async (): Promise<void> => {
    if (!mounted.current || !latest.current.enabled) return;
    if (running.current) {
      queued.current = true;
      return;
    }
    running.current = true;
    setLast(undefined);
    const { book, permission, decisionsOnly } = latest.current;
    const finish = (result: Delivery["result"]) => {
      if (mounted.current && !queued.current) setLast({ decisionsOnly, result });
    };
    try {
      const report = await rotatePhoneNotifications({
        book,
        permission,
        decisionsOnly,
        transportForHost: (id) =>
          mounted.current && latest.current.enabled
            ? latest.current.transportForHost(id)
            : undefined,
        deviceIdForHost: (id) => latest.current.deviceIdForHost(id),
      });
      if (report.status === "nothing-registered") finish("off");
      else if (report.status !== "checked") finish("unconfirmed");
      else {
        const failures = report.hosts.filter(
          ({ outcome }) =>
            outcome === "not-connected" || outcome === "failed" || outcome === "cleanup-failed",
        );
        finish(
          failures.length
            ? failures.map(({ hostId }) => hostId)
            : report.hosts.some(({ outcome }) => outcome === "rotated" || outcome === "unchanged")
              ? "confirmed"
              : "off",
        );
      }
    } catch {
      finish("unconfirmed");
    } finally {
      running.current = false;
      if (queued.current) {
        queued.current = false;
        void run();
      }
    }
  }, []);

  useEffect(() => {
    if (input.enabled) void run();
  }, [input.enabled, input.transports, input.decisionsOnly, run]);

  useEffect(() => {
    if (!input.enabled) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void run();
    });
    return () => subscription.remove();
  }, [input.enabled, run]);
  const delivery = !input.enabled
    ? "unconfirmed"
    : last?.decisionsOnly === input.decisionsOnly
      ? last.result
      : "updating";
  return { delivery, retry: run };
}
