import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  BROWSER_EDITABLE_WORLD_ID,
  BROWSER_EDITABLE_WORLD_NAME,
  observeBrowserEditableTarget,
} from "./browserEditableObservation";
import {
  BROWSER_PASSKEY_CHANNELS,
  installPasskeyBridge,
  passkeyRequestWithinBounds,
  type PasskeyBridgeCalls,
} from "./browserPasskeyBridge";
import { observeBrowserSelectPopup } from "./browserSelectObservation";

// This preload runs in every frame of Stable's hidden window. The name lets
// Stable find a nested frame's world through the protocol; Electron reaches
// the world by number only in the main frame.
webFrame.setIsolatedWorldInfo(BROWSER_EDITABLE_WORLD_ID, { name: BROWSER_EDITABLE_WORLD_NAME });
contextBridge.exposeInIsolatedWorld(
  BROWSER_EDITABLE_WORLD_ID,
  "octantBrowserEditable",
  observeBrowserEditableTarget(),
);
contextBridge.exposeInIsolatedWorld(
  BROWSER_EDITABLE_WORLD_ID,
  "octantBrowserSelect",
  observeBrowserSelectPopup(),
);

// For human-owned Nightly-shown pages, expose the FIDO passkey bridge strictly
// in the top frame (never in subframes, never in unattended execution pages).
if (webFrame.parent === null && process.argv.includes("--octant-fido-passkeys=1")) {
  const send = (channel: string, request: unknown): Promise<unknown> =>
    passkeyRequestWithinBounds(request)
      ? ipcRenderer.invoke(channel, request)
      : Promise.resolve({ status: "refused", name: "TypeError" });
  const calls: PasskeyBridgeCalls = {
    register: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.register, request),
    signIn: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.signIn, request),
    cancel: (requestId?: number) => {
      void ipcRenderer.invoke(BROWSER_PASSKEY_CHANNELS.cancel, requestId);
    },
  };
  contextBridge.executeInMainWorld({
    func: installPasskeyBridge,
    args: [calls],
  });
}
