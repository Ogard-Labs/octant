import {
  NO_PINNED_TRANSPORT_COPY,
  createHostRouteMemory,
  createRelayAwayMemory,
  createRouteFallbackFetch,
  relayRoutesFor,
  type HostRouteMemory,
  type ListenerOriginTrust,
  type PairedHostEntrance,
  type PinnedListenerTransportPort,
  type RelayAdmissionSignature,
  type RelayAwayMemory,
  type RelayRoute,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import type { ConnectOpening } from "@octant/client-runtime/connect-tunnel";
import type { StableHostId } from "@octant/contracts/remote-access";

/** The phone's pinned transport through a relay; unavailable where the module has no stream. */
export type RelayedListenerTransportPort = (input: {
  readonly origin: string;
  readonly trust: ListenerOriginTrust;
  readonly hostId: string;
  readonly onTrust: (previous: ListenerOriginTrust, next: ListenerOriginTrust) => Promise<void>;
  readonly route: RelayRoute;
}) =>
  | { readonly status: "available"; readonly fetch: typeof globalThis.fetch }
  | { readonly status: "unavailable" };

const ORIGIN_OF_URL = /^(https:\/\/[^/?#]+)/;

/**
 * The `fetch` every session on the phone uses. A request to an origin whose
 * pairing record holds a pin goes through the pinned transport and nowhere
 * else; a request to any other origin uses the platform `fetch`, which never
 * accepts a certificate the host made itself. A record that cannot be read
 * refuses the request rather than falling back.
 */
export function createMobileListenerFetch(input: {
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly pinnedTransport: PinnedListenerTransportPort;
  readonly platformFetch: typeof globalThis.fetch;
  /**
   * Reaching a paired computer when away: Octant Connect while the phone is
   * signed in, or the computer's public entrance. Absent, nothing relays.
   */
  readonly relay?: {
    readonly entranceFor: (origin: string) => Promise<PairedHostEntrance | undefined>;
    readonly transport: RelayedListenerTransportPort;
    /** Signs an admission with this phone's key for that computer, and only that text. */
    readonly admit: (
      origin: string,
      payload: string,
    ) => Promise<RelayAdmissionSignature | undefined>;
    readonly connect?: {
      /** Asked only when the direct way fails. */
      readonly signedIn: () => Promise<boolean>;
      /** Starts a connection through Octant Connect. */
      readonly open: (origin: string, hostId: StableHostId) => Promise<ConnectOpening | undefined>;
    };
  };
  /**
   * The computer an origin belongs to and its routes, primary first. Absent,
   * or for a computer with one route, each origin is reached on its own.
   */
  readonly routesFor?: (
    origin: string,
  ) => Promise<{ readonly primary: string; readonly routes: ReadonlyArray<string> } | undefined>;
}): typeof globalThis.fetch {
  // Per computer, whether its requests go through the relay. `basis` is
  // the pairing and the entrance it was learned under.
  const awayByOrigin = new Map<
    string,
    { readonly basis: string; readonly memory: RelayAwayMemory }
  >();
  const awayFor = (origin: string, basis: string): RelayAwayMemory => {
    const held = awayByOrigin.get(origin);
    if (held?.basis === basis) return held.memory;
    const memory = createRelayAwayMemory();
    awayByOrigin.set(origin, { basis, memory });
    return memory;
  };
  const lastRoute = new Map<string, HostRouteMemory>();
  const routeMemoryFor = (primary: string): HostRouteMemory => {
    const held = lastRoute.get(primary) ?? createHostRouteMemory();
    lastRoute.set(primary, held);
    return held;
  };
  return async (request, init) => {
    const url =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const requested = ORIGIN_OF_URL.exec(url)?.[1];
    if (requested === undefined) return input.platformFetch(request, init);
    // The pairing, its key and its trust are kept under the computer's primary
    // origin, whichever of its routes a request goes to.
    const known = await input.routesFor?.(requested);
    const origin = known?.primary ?? requested;
    const record = await input.deviceKeyStore.findByOrigin(origin);
    const trust = record?.listenerTrust;
    const pinned =
      trust !== undefined &&
      (trust.current.kind === "pinned" || trust.staged?.trust.kind === "pinned");
    if (record === undefined || trust === undefined || !pinned)
      return input.platformFetch(request, init);
    const onTrust = async (previous: ListenerOriginTrust, next: ListenerOriginTrust) => {
      const current = await input.deviceKeyStore.findByOrigin(origin);
      if (current?.keyId !== record.keyId) {
        throw new TypeError("The computer's pairing changed.");
      }
      if (JSON.stringify(current.listenerTrust) === JSON.stringify(next)) return;
      if (JSON.stringify(current.listenerTrust) !== JSON.stringify(previous))
        throw new TypeError("The computer's pairing changed.");
      if (!(await input.deviceKeyStore.updateListenerTrust?.(current.keyId, previous, next)))
        throw new TypeError("The computer's pairing changed.");
    };
    const directFor = (route: string): typeof globalThis.fetch => {
      const transport = input.pinnedTransport({
        origin: route,
        ...(route === origin ? {} : { pairedOrigin: origin }),
        trust,
        hostId: record.hostId,
        onTrust,
      });
      if (transport.status === "unavailable") throw new TypeError(NO_PINNED_TRANSPORT_COPY);
      return transport.fetch;
    };
    // A session lives on the route it was made on, so a request to another of
    // the computer's origins goes to that route alone, never to the relay.
    if (requested !== origin) return directFor(requested)(request, init);
    const relay = input.relay;
    const entrance = await relay?.entranceFor(origin);
    return createRouteFallbackFetch({
      primary: origin,
      routes: known?.routes ?? [origin],
      directFor,
      memory: routeMemoryFor(origin),
      away: awayFor(origin, JSON.stringify([record.keyId, record.hostId, trust, entrance])),
      relays: async () => {
        if (relay === undefined) return [];
        const { connect } = relay;
        const viaConnect = connect !== undefined && (await connect.signedIn());
        const routes = relayRoutesFor({
          entrance,
          ...(viaConnect ? { connect: () => connect.open(origin, record.hostId) } : {}),
          signer: {
            targetMemberId: String(record.hostId),
            admit: async (payload) => {
              const signed = await relay.admit(origin, payload);
              if (signed === undefined) throw new Error("The device key did not sign the relay.");
              return signed;
            },
          },
        });
        const fetches: Array<typeof globalThis.fetch> = [];
        for (const route of routes) {
          const relayed = relay.transport({
            origin,
            trust,
            hostId: String(record.hostId),
            onTrust,
            route,
          });
          if (relayed.status === "available") fetches.push(relayed.fetch);
        }
        return fetches;
      },
    })(request, init);
  };
}
