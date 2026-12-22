import { useEffect, useState } from "react";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";

/** Undefined until it was read, and where the phone cannot sign in at all. */
export function useConnectStatus(
  connect: Pick<ConnectDevice, "status" | "subscribe"> | undefined,
): ConnectDeviceStatus | undefined {
  const [status, setStatus] = useState<ConnectDeviceStatus>();
  useEffect(() => {
    if (connect === undefined) return;
    let latest = 0;
    let closed = false;
    const read = (): void => {
      const turn = ++latest;
      void connect
        .status()
        .then((next) => {
          if (!closed && turn === latest) setStatus(next);
        })
        .catch(() => undefined);
    };
    read();
    const unsubscribe = connect.subscribe(read);
    return () => {
      closed = true;
      unsubscribe();
    };
  }, [connect]);
  return status;
}
