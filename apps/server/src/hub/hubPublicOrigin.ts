// Where the public reaches this computer while its entrance is on. The device
// relay's address and a read-only link's whole URL are both built from it.

import { localPublicHost } from "./ownPublicServices";
import type { HubState } from "./hubStateStore";

/**
 * The public address the person typed for their own front, or else the Funnel
 * front on this host's tailnet name, as the local Tailscale daemon reports it
 * (`funnelName`). Undefined while the entrance is off, or the address is not
 * known.
 */
export function hubPublicOrigin(
  state: HubState,
  hubMemberId: string,
  funnelName?: string,
): string | undefined {
  const entrance = state.publicEntrance;
  if (entrance === undefined || localPublicHost(state) !== hubMemberId) return undefined;
  if (entrance.ownFrontOrigin !== undefined) return entrance.ownFrontOrigin;
  if (entrance.funnel === undefined) return undefined;
  if (funnelName?.endsWith(".ts.net") !== true) return undefined;
  return entrance.funnel.port === 443
    ? `https://${funnelName}`
    : `https://${funnelName}:${entrance.funnel.port}`;
}
