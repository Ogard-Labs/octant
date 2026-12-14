import { useEffect } from "react";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";

/**
 * Names the thread on screen to the push module, so a completion about it is
 * listed without a banner. A page pushed over a thread (Settings, a pull
 * request) leaves it mounted, so the name follows `onScreen`, not mounting:
 * kept while covered, the module dropped that thread's completions on Android
 * and hid their banner on iOS while the person could not see the thread.
 */
export function useForegroundThread(
  port: Pick<MobileNotificationPermissionPort, "setForegroundThread">,
  hostId: string | undefined,
  threadId: string | undefined,
  onScreen: boolean,
): void {
  useEffect(() => {
    if (!onScreen || hostId === undefined || threadId === undefined) return;
    void port.setForegroundThread?.(hostId, threadId);
    return () => {
      void port.setForegroundThread?.(null, null);
    };
  }, [port, hostId, threadId, onScreen]);
}
