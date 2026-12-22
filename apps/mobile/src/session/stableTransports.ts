import type {
  MobileRemoteTransport,
  RemoteConnection,
  RemoteSessionBridgeState,
} from "@octant/client-runtime";

type SlotConnection = Pick<RemoteConnection, "authenticatedFetch" | "renewIfSpent"> & {
  readonly session: () => { readonly hostId: string } | undefined;
};

export interface TransportSlot {
  readonly registration: { readonly hostId: string };
  readonly bridge: {
    readonly connection: () => SlotConnection | undefined;
    readonly getState: () => RemoteSessionBridgeState;
  };
  readonly state: RemoteSessionBridgeState;
}

/**
 * Builds the usable transports for the paired hosts and keeps object and array
 * identity while nothing a screen could care about changed. The hub emits on
 * every connection tick, and screens refetch their whole inbox whenever the
 * transports array identity changes, so rebuilding it per emit made every tick
 * a full refetch.
 */
export function createStableTransports(): (
  slots: ReadonlyArray<TransportSlot>,
) => ReadonlyArray<MobileRemoteTransport> {
  const byHost = new Map<
    string,
    {
      readonly connection: SlotConnection;
      readonly kind: "ready" | "stale";
      readonly transport: MobileRemoteTransport;
      readonly sessions: WeakSet<object>;
    }
  >();
  let previous: ReadonlyArray<MobileRemoteTransport> = [];

  return (slots) => {
    const next: MobileRemoteTransport[] = [];
    const seen = new Set<string>();
    for (const slot of slots) {
      if (slot.state.kind !== "ready" && slot.state.kind !== "stale") continue;
      const kind = slot.state.kind;
      const connection = slot.bridge.connection();
      if (connection === undefined) continue;
      const hostId = slot.registration.hostId;
      // An origin can have a different registration after re-pairing. Never
      // present the registry label as proof of the signed-in computer.
      const matches = () => {
        const state = slot.bridge.getState();
        const session = connection.session();
        return (
          slot.bridge.connection() === connection &&
          (state.kind === "ready" || state.kind === "stale") &&
          state.hostId === hostId &&
          (session?.hostId === hostId || (state.kind === "stale" && session === undefined))
        );
      };
      if (slot.state.hostId !== hostId || !matches()) continue;
      seen.add(hostId);
      const cached = byHost.get(hostId);
      const session = connection.session();
      if (
        cached !== undefined &&
        cached.connection === connection &&
        cached.kind === kind &&
        (session === undefined || cached.sessions.has(session))
      ) {
        next.push(cached.transport);
        continue;
      }
      // A background renewal can replace the session without changing the
      // connection or emitting a tick. Do not retain the session's credentials.
      const sessions = new WeakSet<object>(session ? [session] : []);
      const transport: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: async (request) => {
          if (request.path === "/api/host-control/update" && matches())
            await connection.renewIfSpent();
          const current = connection.session();
          const changed =
            request.path === "/api/host-control/update" &&
            (current === undefined || !sessions.has(current));
          return matches() && !changed
            ? connection.authenticatedFetch(request)
            : Promise.resolve(new Response(null, { status: 403 }));
        },
      };
      byHost.set(hostId, { connection, kind, transport, sessions });
      next.push(transport);
    }
    for (const hostId of byHost.keys()) {
      if (!seen.has(hostId)) byHost.delete(hostId);
    }
    const unchanged =
      next.length === previous.length && next.every((entry, index) => entry === previous[index]);
    if (unchanged) return previous;
    previous = next;
    return next;
  };
}
