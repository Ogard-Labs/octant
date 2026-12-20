/**
 * The top-frame passkey bridge for Browser pages (used by macOS system
 * passkeys in an entitled Stable build, and by Octant's direct FIDO2/CTAP2/U2F
 * security-key engine on macOS and Linux).
 *
 * Set as the preload of a Browser page so it runs in that page's top frame and
 * no other. It decides nothing: it reaches only the passkey IPC channels, and
 * the main process admits or refuses each call.
 */
import { contextBridge, ipcRenderer } from "electron";
import {
  BROWSER_PASSKEY_CHANNELS,
  installPasskeyBridge,
  passkeyRequestWithinBounds,
  type PasskeyBridgeCalls,
} from "./browserPasskeyBridge";

export { installPasskeyBridge, type PasskeyBridgeCalls } from "./browserPasskeyBridge";

// A request outside the bounds is refused here, before it crosses to the
// main process, as the browser refuses it: with `TypeError`.
const send = (channel: string, request: unknown): Promise<unknown> =>
  passkeyRequestWithinBounds(request)
    ? ipcRenderer.invoke(channel, request)
    : Promise.resolve({ status: "refused", name: "TypeError" });

contextBridge.executeInMainWorld({
  func: installPasskeyBridge,
  args: [
    {
      register: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.register, request),
      signIn: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.signIn, request),
      cancel: (requestId?: number) => {
        void ipcRenderer.invoke(BROWSER_PASSKEY_CHANNELS.cancel, requestId);
      },
    } satisfies PasskeyBridgeCalls,
  ],
});
