import {
  askRemoteSessionStanding,
  createRemoteProductFetch,
  diagnoseFailedConnection,
  productFetchSession,
  renewProductSessionIfSpent,
} from "@octant/client-runtime";
import {
  createHostUpdateClient,
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { UNKNOWN_HOST_PROTOCOL_MESSAGE } from "@octant/domain";
import type { FleetUpdateSources } from "./fleetUpdateEngine";

export function incompatibleHostGuidance(host: FederatedHostLifecycleSnapshot): string {
  if (host.failedConnection !== undefined)
    return diagnoseFailedConnection(host.failedConnection).nextSteps.join(" ");
  return host.reason ?? UNKNOWN_HOST_PROTOCOL_MESSAGE;
}

/** Bind each update to the registry selection and the computer that actually signed in. */
export function pairedHostUpdateClient(
  sources: Pick<FleetUpdateSources, "hostFederationLifecycle" | "hostFederationTransports">,
  hostId: string,
) {
  const transports = sources.hostFederationTransports;
  const bridge = transports?.get(hostId)?.bridge;
  if (bridge === undefined || transports === undefined) return undefined;
  const snapshot = () =>
    sources.hostFederationLifecycle?.list().find((entry) => String(entry.hostId) === hostId);
  const initial = snapshot();
  const verified = () => {
    const state = bridge.getState();
    return (
      transports.get(hostId)?.bridge === bridge &&
      state.kind === "ready" &&
      String(state.hostId) === hostId &&
      bridge.connection()?.session()?.hostId === hostId
    );
  };
  const fetch = createRemoteProductFetch({ bridge });
  const session = productFetchSession(fetch);
  const current = () => {
    const host = snapshot();
    return (
      host !== undefined &&
      host.through !== "hub" &&
      (host.state === "ready" || host.state === "incompatible") &&
      initial?.state === host.state &&
      session !== undefined &&
      productFetchSession(fetch) === session &&
      verified()
    );
  };
  const authorized = async () => {
    const transport = transports.remoteTransportFor(hostId);
    if (transport?.hostId !== hostId || !current()) return false;
    const { standing } = await askRemoteSessionStanding(transport);
    return (
      standing.actsAsHostPerson &&
      (standing.accessLevel === undefined || standing.accessLevel === "full") &&
      current()
    );
  };
  const observationPort = {
    baseUrl: "http://127.0.0.1",
    fetch: (async (input, init) => {
      const state = bridge.getState();
      if (state.kind !== "ready" && state.kind !== "unauthorized")
        return Response.json({ error: "Waiting for this computer to reconnect." }, { status: 503 });
      if (!verified())
        return Response.json(
          { error: "Octant could not verify the paired computer." },
          { status: 403 },
        );
      return fetch(input, init);
    }) satisfies typeof globalThis.fetch,
    windowCapability: "",
  };
  const observation = createHostUpdateClient(observationPort);
  const port = {
    ...observationPort,
    fetch: (async (input, init) => {
      if (current()) await renewProductSessionIfSpent(fetch);
      return current()
        ? fetch(input, init)
        : Response.json(
            { error: "The paired session changed. Check for updates again." },
            { status: 403 },
          );
    }) satisfies typeof globalThis.fetch,
  };
  const client = createHostUpdateClient(port);
  const change = async <T>(send: () => Promise<T>): Promise<T> => {
    if (!(await authorized()) || !current()) {
      throw new HostUpdateClientError(
        "Check this computer’s connection and Full access before updating.",
        403,
      );
    }
    return send();
  };
  // Only observations of an existing request can cross a session replacement.
  const guarded: HostUpdateClient = {
    ...client,
    update: (request) =>
      request.action === "status"
        ? observation.update(request)
        : change(() => client.update(request)),
    rollback: (request) => change(() => client.rollback(request)),
    setPolicy: (policy) => change(() => client.setPolicy(policy)),
    clearQuarantine: (version) => change(() => client.clearQuarantine(version)),
  };
  const reconnectAfterRestart = () => {
    if (current()) bridge.reconnect();
  };
  return {
    ...guarded,
    current,
    verified,
    authorized,
    reconnectAfterRestart,
    replacementCapabilities: observation.capabilities,
    port,
  };
}

export type PairedHostUpdateClient = NonNullable<ReturnType<typeof pairedHostUpdateClient>>;
