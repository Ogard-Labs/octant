// The two questions a desktop window asks each paired computer after it
// connects: where its hub's relay is, and which private addresses it serves.
// Main keeps both from the answers it carries, so the window keeps nothing.
// One module, loaded only in the desktop app, so both learners share a chunk.

import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { learnHostRoutes } from "@octant/client-runtime/host-routes";
import { learnRelayAddresses } from "@octant/client-runtime/paired-host-relay";

export async function learnPairedComputerAnswers(
  transports: Pick<HostFederationTransports, "list" | "remoteTransportFor">,
): Promise<void> {
  await Promise.all([
    learnRelayAddresses({ transports, remember: () => undefined }),
    learnHostRoutes({ transports, remember: () => undefined }),
  ]);
}
