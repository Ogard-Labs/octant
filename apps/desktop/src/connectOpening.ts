// The start of a paired computer's connection through Octant Connect. The app's
// Connect key is held by its own host, so main asks that host to sign the
// first message, and gets back the Connect address the app is signed in to.
// The window only says which pairing it is for. Rules: docs/design/octant-connect.md.

import type { ConnectOpening } from "@octant/client-runtime/connect-tunnel";
import type { PairedComputerIdentity } from "@octant/contracts/desktop-bridge";
import { CONNECT_HOST_ROUTES, decodeConnectHostOpenAnswer } from "@octant/contracts/octant-connect";
import type { HubAdministrationControlRuntime } from "./hubAdministrationControls";

const TIMEOUT_MS = 5_000;

/** Undefined while this app is signed in to no Connect service, or its host does not answer. */
export async function askConnectOpening(
  runtime: HubAdministrationControlRuntime,
  pairing: PairedComputerIdentity & { readonly hostId: string },
): Promise<ConnectOpening | undefined> {
  const { hostId, identityFingerprint, pairingKeyFingerprint } = pairing;
  const response = await runtime.fetch(new URL(CONNECT_HOST_ROUTES.open, runtime.serverUrl), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      "content-type": "application/json",
      "x-octant-desktop-secret": runtime.desktopBridgeSecret,
      "x-octant-window-capability": runtime.windowCapability,
    },
    body: JSON.stringify({ hostId, identityFingerprint, pairingKeyFingerprint }),
  });
  if (response.status !== 200) return undefined;
  const answer = decodeConnectHostOpenAnswer(await response.json());
  return answer.status === "ok"
    ? { address: answer.connectAddress, hello: answer.hello }
    : undefined;
}
