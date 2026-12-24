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
import {
  MANUAL_HOST_UPDATE_MESSAGE,
  UNKNOWN_HOST_PROTOCOL_MESSAGE,
  UPDATE_CLIENT_MESSAGE,
} from "@octant/domain";
import type { FleetUpdateSources } from "./fleetUpdateEngine";

export function incompatibleHostGuidance(host: FederatedHostLifecycleSnapshot): string {
  if (host.failedConnection !== undefined)
    return diagnoseFailedConnection(host.failedConnection).nextSteps.join(" ");
  return host.reason ?? UNKNOWN_HOST_PROTOCOL_MESSAGE;
}

// The same field can contain fixed recovery instructions or arbitrary host
// details. Preserve the instructions when projecting it for a masked view.
export function maskedHostUpdateGuidance(message: string): string {
  return message === UPDATE_CLIENT_MESSAGE || message === MANUAL_HOST_UPDATE_MESSAGE
    ? message
    : UNKNOWN_HOST_PROTOCOL_MESSAGE;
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
  const matches = (session: object | undefined) => {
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
  const hasFullAccess = async (session: object | undefined) => {
    const transport = transports.remoteTransportFor(hostId);
    if (transport?.hostId !== hostId || !matches(session)) return false;
    const { standing } = await askRemoteSessionStanding(transport);
    return (
      standing.actsAsHostPerson &&
      (standing.accessLevel === undefined || standing.accessLevel === "full")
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
  const bindSession = () => {
    const session = productFetchSession(fetch);
    const sessionCurrent = () => matches(session);
    const send = createRemoteProductFetch({ bridge, sessionCurrent });
    const port = (
      refusal:
        | { readonly error: string }
        | { readonly category: "unauthorized"; readonly message: string },
    ) => ({
      ...observationPort,
      fetch: (async (input, init) => {
        try {
          if (sessionCurrent()) await renewProductSessionIfSpent(fetch);
          if (sessionCurrent()) {
            const response = await send(input, init);
            if (response.status !== 401 || sessionCurrent()) return response;
          }
        } catch (error) {
          // Renewal can invalidate the session before it throws. A timeout on
          // a still-current session must keep its normal observation path.
          if (sessionCurrent()) throw error;
        }
        return Response.json(refusal, { status: 403 });
      }) satisfies typeof globalThis.fetch,
    });
    return {
      session,
      client: createHostUpdateClient(
        port({ error: "The paired session changed. Check for updates again." }),
      ),
      providerPort: port({
        category: "unauthorized",
        message:
          "The paired session changed. Close and reopen Update all computers to check again.",
      }),
    };
  };
  let reviewed = bindSession();
  const authorized = async (session: object | undefined) =>
    (await hasFullAccess(session)) && matches(session);
  const inspectionSession = async () => {
    if (!matches(productFetchSession(fetch))) return undefined;
    try {
      await renewProductSessionIfSpent(fetch);
    } catch {
      return undefined;
    }
    const target = bindSession();
    if (!(await hasFullAccess(target.session))) return undefined;
    if (matches(target.session)) return target;
    // The standing read can itself renew a spent session. Verify the new
    // session once, without carrying forward the original access decision.
    const next = bindSession();
    return (await authorized(next.session)) ? next : undefined;
  };
  const denied = () =>
    new HostUpdateClientError(
      "Check this computer’s connection and Full access before updating.",
      403,
    );
  const change = async <T>(send: (client: HostUpdateClient) => Promise<T>): Promise<T> => {
    const { session, client } = reviewed;
    if (!(await authorized(session))) throw denied();
    return send(client);
  };
  const guarded: HostUpdateClient = {
    capabilities: () => reviewed.client.capabilities(),
    inspect: async (options) => {
      // Only a fresh inspection can adopt a renewed session. Keep confirmations
      // and any changes already under way on the session that offered them.
      const fresh = !options?.forConfirmation;
      const target = fresh ? await inspectionSession() : reviewed;
      if (!target || (!fresh && !(await authorized(target.session)))) throw denied();
      const result = await target.client.inspect(options);
      if (!matches(target.session)) {
        throw new HostUpdateClientError(
          "The paired session changed. Check for updates again.",
          403,
        );
      }
      if (fresh) reviewed = target;
      return result;
    },
    update: (request) =>
      request.action === "status"
        ? observation.update(request)
        : change((client) => client.update(request)),
    rollback: (request) => change((client) => client.rollback(request)),
    setPolicy: (policy) => change((client) => client.setPolicy(policy)),
    clearQuarantine: (version) => change((client) => client.clearQuarantine(version)),
  };
  const current = () => matches(reviewed.session);
  const reconnectAfterRestart = () => {
    if (current()) bridge.reconnect();
  };
  return {
    ...guarded,
    current,
    verified,
    authorizeInventory: async () => {
      const target = await inspectionSession();
      if (!target || !matches(target.session)) return false;
      reviewed = target;
      return true;
    },
    authorized: () => authorized(reviewed.session),
    reconnectAfterRestart,
    replacementCapabilities: observation.capabilities,
    get providerPort() {
      return reviewed.providerPort;
    },
  };
}

export type PairedHostUpdateClient = NonNullable<ReturnType<typeof pairedHostUpdateClient>>;
