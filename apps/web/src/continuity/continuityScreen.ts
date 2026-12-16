import { createContext } from "react";
import type { RemoteAccessAdministrationBridge } from "../shell/hostBridge";

// Both shells provide the screen before any thread loads its Continue controls.
export const ContinuityScreenContext = createContext<{
  readonly hostLabel?: string;
  readonly screenLabel?: string;
  readonly origin?: string;
  readonly bridge?: Pick<
    RemoteAccessAdministrationBridge,
    "getPrivateListenerStatus" | "getRemoteDeviceInventory"
  >;
}>({});
