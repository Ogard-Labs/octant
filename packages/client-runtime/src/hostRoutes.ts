// A host serves every private LAN and Tailscale address it has, all on one key
// and pin. A device keeps the host's routes beside its primary origin, learned
// from the host's own answer. How a device dials over them lives in
// `hostRouteChoice`, which only the desktop's main process and the phone load.

import { REMOTE_ROUTES_PATH, decodeRemoteRoutesAnswer } from "@octant/contracts";
import { classifyRemoteListenerAddress } from "@octant/domain";
import { dialledOriginOf, markDialledOrigin } from "./hostConnectionFailure";
import type { HostFederationTransports } from "./hostFederationTransports";

/** Whether an origin is an exact HTTPS origin on a private LAN or Tailscale address. */
export function isPrivateListenerOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.origin !== origin) return false;
  const reach = classifyRemoteListenerAddress(url.hostname.replace(/^\[(.*)\]$/, "$1"));
  return reach === "lan-private" || reach === "tailscale";
}

/** A host's routes, primary first; a record saved before routes existed has its one origin. */
export function hostRoutesOf(record: {
  readonly origin: string;
  readonly routes?: ReadonlyArray<string> | undefined;
}): ReadonlyArray<string> {
  const others = (record.routes ?? []).filter((route) => route !== record.origin);
  return [record.origin, ...new Set(others)];
}

/**
 * The routes a host's answer names, to keep in place of the saved ones, or
 * "unchanged" when the answer is not a list of origins. An address outside the
 * private network is dropped here and refused again by the transport.
 */
export async function hostRoutesFromResponse(
  response: Response,
): Promise<ReadonlyArray<string> | "unchanged"> {
  if (response.status !== 200) return "unchanged";
  try {
    const answer = decodeRemoteRoutesAnswer(await response.json());
    const routes = answer.origins.filter(isPrivateListenerOrigin);
    return routes.length > 0 ? routes : "unchanged";
  } catch {
    return "unchanged";
  }
}

export { REMOTE_ROUTES_PATH, dialledOriginOf, markDialledOrigin };

/**
 * Asks every connected paired host which addresses it serves now. Where the
 * answer is kept depends on the app: the desktop's main process keeps it from
 * the answer it carries, so `remember` may do nothing there.
 */
export async function learnHostRoutes(input: {
  readonly transports: Pick<HostFederationTransports, "list" | "remoteTransportFor">;
  readonly remember: (origin: string, routes: ReadonlyArray<string>) => void | Promise<void>;
}): Promise<void> {
  await Promise.allSettled(
    input.transports.list().map(async (slot) => {
      const origin = slot.origin;
      const transport = input.transports.remoteTransportFor(slot.hostId);
      if (origin === undefined || transport === undefined) return;
      const learned = await hostRoutesFromResponse(
        await transport.authenticatedFetch({
          method: "GET",
          // Written out for the wiring check, which finds a route's callers by
          // their literal paths; the type keeps it equal to the contract's.
          path: "/api/remote/routes" satisfies typeof REMOTE_ROUTES_PATH,
        }),
      );
      if (learned !== "unchanged") await input.remember(origin, learned);
    }),
  );
}
