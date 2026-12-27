import type {
  MobileRemoteTransport,
  RemoteConnection,
  RemoteSessionBridgeState,
} from "@octant/client-runtime";

import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { t } from "../language/translate";

type SlotConnection = Pick<
  RemoteConnection,
  "authenticatedFetch" | "renewIfSpent" | "deviceIdentity"
> & {
  readonly session: () => { readonly hostId: string } | undefined;
};

export interface SessionTransport extends MobileRemoteTransport {
  /** A fresh inspection may bind to a renewed session. A confirmation must keep its original one. */
  readonly forInspection?: () => Promise<MobileRemoteTransport>;
}

export interface TransportSlot {
  readonly registration: Pick<
    MobileHostRegistration,
    "hostId" | "hostKeyFingerprint" | "credentialGeneration"
  >;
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
) => ReadonlyArray<SessionTransport> {
  const byHost = new Map<
    string,
    {
      readonly connection: SlotConnection;
      readonly kind: "ready" | "stale";
      readonly transport: SessionTransport;
      readonly sessions: WeakSet<object>;
    }
  >();
  let previous: ReadonlyArray<SessionTransport> = [];

  return (slots) => {
    const next: SessionTransport[] = [];
    const seen = new Set<string>();
    for (const slot of slots) {
      if (slot.state.kind !== "ready" && slot.state.kind !== "stale") continue;
      const kind = slot.state.kind;
      const connection = slot.bridge.connection();
      if (connection === undefined) continue;
      const { hostId, hostKeyFingerprint, credentialGeneration } = slot.registration;
      const paired = () => {
        const identity = connection.deviceIdentity();
        return (
          identity?.hostId === hostId &&
          identity.hostKeyFingerprint === hostKeyFingerprint &&
          identity.credentialGeneration === credentialGeneration &&
          slot.bridge.connection() === connection
        );
      };
      // An origin can have a different registration after re-pairing. Never
      // present the registry label as proof of the signed-in computer.
      const matches = () => {
        const state = slot.bridge.getState();
        const session = connection.session();
        return (
          (state.kind === "ready" || state.kind === "stale") &&
          state.hostId === hostId &&
          (session?.hostId === hostId || (state.kind === "stale" && session === undefined))
        );
      };
      if (slot.state.hostId !== hostId || !paired() || !matches()) continue;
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
      const bindSession = () => {
        const current = connection.session();
        const sessions = new WeakSet<object>(current ? [current] : []);
        const transport: MobileRemoteTransport = {
          hostId,
          authenticatedFetch: async (request) => {
            if (!paired()) throw new Error("The paired connection changed.");
            if (!matches()) return new Response(null, { status: 403 });
            if (request.path === "/api/host-control/update") {
              await connection.renewIfSpent();
              if (!paired()) throw new Error("The paired connection changed.");
              if (!matches()) return new Response(null, { status: 403 });
              const live = connection.session();
              if (live === undefined || !sessions.has(live)) {
                return new Response(
                  JSON.stringify({
                    error: t("The paired session changed. Check for updates again."),
                  }),
                  { status: 401 },
                );
              }
            }
            const response = await connection.authenticatedFetch(request);
            if (!paired()) throw new Error("The paired connection changed.");
            if (!matches()) return new Response(null, { status: 403 });
            return response;
          },
        };
        return { transport, sessions };
      };
      const { transport: bound, sessions } = bindSession();
      const transport: SessionTransport = {
        ...bound,
        forInspection: async () => {
          if (paired() && matches()) await connection.renewIfSpent();
          return bindSession().transport;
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
