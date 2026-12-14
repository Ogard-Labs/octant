import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { HostResourceClient, HostResourceRead } from "@octant/client-runtime";
import { decodeHostAnswer } from "@octant/contracts";
import { HostResourceSnapshot } from "@octant/contracts/host-resources";

export async function readComputerResources(
  client: HostResourceClient,
  transports: HostFederationTransports | undefined,
  localId: string,
  hostId: string,
  signal: AbortSignal,
): Promise<HostResourceRead> {
  if (hostId === localId) return client.read(signal);
  const transport = transports?.remoteTransportFor(hostId);
  if (transport === undefined) return { status: "refused" };
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/host/resources",
      signal,
    });
    if (response.status === 401 || response.status === 403) return { status: "refused" };
    if (!response.ok) return { status: "unavailable" };
    return {
      status: "ready",
      snapshot: decodeHostAnswer(HostResourceSnapshot)(await response.json()),
    };
  } catch {
    return { status: "unavailable" };
  }
}
