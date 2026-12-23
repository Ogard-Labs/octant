import {
  LOCAL_HOST_ID,
  decodeEntityId,
  decodeGlobalEntityReference,
  decodeHostId,
  type GlobalEntityReference,
  type HostId,
} from "@octant/contracts/host";
import type { RemoteSessionBridge, RemoteSessionBridgeState } from "./remoteSessionBridge";
import type { RemoteDeviceKeyStore } from "./remotePairingClient";
import type { AuthenticatedRequestInput, RemoteConnection } from "./remoteConnection";
import type {
  ClientHostKind,
  ClientHostRegistration,
  ClientHostRegistry,
} from "./hostFederationRegistry";
import {
  freshnessFromTransportState,
  rejectQueuedAuthorityMutation,
} from "./hostFederationMergedReads";

/**
 * Concurrent direct host transports for Post-preview B2.
 *
 * Maintains an independent `hostId →` session/connection map. Reuses
 * `createRemoteSessionBridge` / `RemoteConnection` for remotes. The local host
 * is always present when enabled and never blocked by remote failures.
 *
 * Non-goals: host-to-host communication, offline mutation queues.
 */

export type FederatedTransportState = RemoteSessionBridgeState | { readonly kind: "local-ready" };

export interface FederatedHostTransportSlot {
  readonly hostId: HostId;
  readonly kind: ClientHostKind;
  readonly displayName: string;
  readonly origin?: string;
  readonly serverBuildVersion?: string;
  readonly state: FederatedTransportState;
  readonly bridge?: RemoteSessionBridge;
  readonly connection?: RemoteConnection;
}

/** Authenticated product port for one remote host (compatible with MobileRemoteTransport). */
export interface FederatedRemoteTransport {
  readonly hostId: string;
  readonly authenticatedFetch: (input: AuthenticatedRequestInput) => Promise<Response>;
}

export interface HostFederationFanOutResult<T> {
  readonly hostId: HostId;
  readonly status: "fulfilled" | "rejected";
  readonly value?: T;
  readonly reason?: unknown;
}

export interface HostFederationTransportFactory {
  readonly createRemoteBridge: (registration: ClientHostRegistration) => RemoteSessionBridge;
}

export interface HostFederationTransportsOptions {
  readonly registry: ClientHostRegistry;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly fetch?: typeof globalThis.fetch;
  readonly webBuildVersion?: string;
  /** Injectable for tests; production uses `createRemoteSessionBridge`. */
  readonly factory?: HostFederationTransportFactory;
}

export interface HostFederationTransports {
  /** Sync transport slots from the registry: enabled hosts only. */
  readonly syncEnabledHosts: () => Promise<void>;
  readonly list: () => ReadonlyArray<FederatedHostTransportSlot>;
  readonly get: (hostId: HostId | string) => FederatedHostTransportSlot | undefined;
  /** Remote authenticated fetch port when the host bridge is ready. */
  readonly remoteTransportFor: (hostId: HostId | string) => FederatedRemoteTransport | undefined;
  /**
   * Disconnect and drop one host's transport without touching others.
   * The local host cannot be removed this way — disable it via the registry.
   */
  readonly disconnectHost: (hostId: HostId | string) => Promise<void>;
  /**
   * Fan-out across current slots with `Promise.allSettled` isolation.
   * One rejection never clears other hosts' sessions.
   */
  readonly fanOut: <T>(
    execute: (slot: FederatedHostTransportSlot) => Promise<T>,
  ) => Promise<ReadonlyArray<HostFederationFanOutResult<T>>>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly disconnectAll: () => void;
}

const DEFAULT_WEB_BUILD_VERSION = "0.1.0";

async function defaultFactory(input: {
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly fetch: typeof globalThis.fetch;
  readonly webBuildVersion: string;
}): Promise<HostFederationTransportFactory> {
  const { createRemoteSessionBridge } = await import("./remoteSessionBridge");
  return {
    createRemoteBridge: () =>
      createRemoteSessionBridge({
        fetch: input.fetch,
        webBuildVersion: input.webBuildVersion,
        deviceKeyStore: input.deviceKeyStore,
      }),
  };
}

function localSlot(registration: ClientHostRegistration): FederatedHostTransportSlot {
  return {
    hostId: registration.hostId,
    kind: "local",
    displayName: registration.displayName,
    state: { kind: "local-ready" },
  };
}

function remoteSlot(
  registration: ClientHostRegistration,
  bridge: RemoteSessionBridge,
): FederatedHostTransportSlot {
  const state = bridge.getState();
  const connection = bridge.connection();
  const serverBuildVersion = bridge.serverBuildVersion?.();
  return {
    hostId: registration.hostId,
    kind: "remote",
    displayName: registration.displayName,
    ...(registration.origin !== undefined ? { origin: registration.origin } : {}),
    ...(serverBuildVersion !== undefined ? { serverBuildVersion } : {}),
    state,
    bridge,
    ...(connection !== undefined ? { connection } : {}),
  };
}

/**
 * Build a validated `{ hostId, entityId }` reference. Colliding entity IDs on
 * different hosts remain distinct because hostId is part of identity.
 */
export function globalEntityReference(
  hostId: HostId | string,
  entityId: string,
): GlobalEntityReference {
  return decodeGlobalEntityReference({
    hostId: decodeHostId(hostId),
    entityId: decodeEntityId(entityId),
  });
}

/**
 * True when two refs address the same global entity (same host + entity).
 * Same entityId on different hosts does **not** collide.
 */
export function federatedEntityRefsCollide(
  left: GlobalEntityReference,
  right: GlobalEntityReference,
): boolean {
  return left.hostId === right.hostId && left.entityId === right.entityId;
}

/**
 * Execute against only the owning/selected host transport. Never fans out a
 * command. Refuses when the destination slot is missing or not ready so a
 * stale read model cannot authorize a mutation on that host.
 */
export async function routeToOwningHost<T>(input: {
  readonly transports: HostFederationTransports;
  readonly ref: GlobalEntityReference;
  readonly action?: string;
  readonly execute: (slot: FederatedHostTransportSlot) => Promise<T>;
}): Promise<T> {
  const slot = input.transports.get(input.ref.hostId);
  if (slot === undefined) {
    throw new Error(`No transport for owning host ${input.ref.hostId}.`);
  }
  const freshness = freshnessFromTransportState(slot.state);
  const decision = rejectQueuedAuthorityMutation({
    hostId: input.ref.hostId,
    freshness,
    action: input.action ?? "mutate",
  });
  if (!decision.allowed) {
    throw new Error(decision.reason);
  }
  return input.execute(slot);
}

export function createHostFederationTransports(
  options: HostFederationTransportsOptions,
): HostFederationTransports {
  const webBuildVersion = options.webBuildVersion ?? DEFAULT_WEB_BUILD_VERSION;
  let factory = options.factory;
  let pendingDisconnects: Set<string> | undefined;

  const bridges = new Map<string, RemoteSessionBridge>();
  const unsubscribers = new Map<string, () => void>();
  const registrations = new Map<string, ClientHostRegistration>();
  const listeners = new Set<() => void>();
  let localRegistration: ClientHostRegistration | undefined;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const dropRemote = (hostId: string) => {
    const unsubscribe = unsubscribers.get(hostId);
    if (unsubscribe !== undefined) {
      unsubscribe();
      unsubscribers.delete(hostId);
    }
    const bridge = bridges.get(hostId);
    if (bridge !== undefined) {
      bridge.disconnect();
      bridges.delete(hostId);
    }
    registrations.delete(hostId);
  };

  const ensureRemote = (
    registration: ClientHostRegistration,
    factory: HostFederationTransportFactory,
  ): RemoteSessionBridge => {
    const hostId = registration.hostId;
    const existing = bridges.get(hostId);
    if (existing !== undefined) {
      const previous = registrations.get(hostId);
      const credentialChanged =
        previous?.credential?.keyId !== registration.credential?.keyId ||
        previous?.origin !== registration.origin;
      if (!credentialChanged) {
        registrations.set(hostId, registration);
        return existing;
      }
      dropRemote(hostId);
    }
    const bridge = factory.createRemoteBridge(registration);
    bridges.set(hostId, bridge);
    registrations.set(hostId, registration);
    unsubscribers.set(
      hostId,
      bridge.subscribe(() => {
        emit();
      }),
    );
    if (registration.origin !== undefined) {
      bridge.resume(registration.origin);
    }
    return bridge;
  };

  const buildSlots = (): FederatedHostTransportSlot[] => {
    const slots: FederatedHostTransportSlot[] = [];
    if (localRegistration !== undefined && localRegistration.enabled) {
      slots.push(localSlot(localRegistration));
    }
    for (const registration of registrations.values()) {
      const bridge = bridges.get(registration.hostId);
      if (bridge === undefined) continue;
      slots.push(remoteSlot(registration, bridge));
    }
    return slots;
  };

  return {
    async syncEnabledHosts() {
      // A superseding sync replaces this set. Disconnecting just one host
      // during a read must not suppress unrelated pairings in that read.
      const disconnected = new Set<string>();
      pendingDisconnects = disconnected;
      const listed = await options.registry.list();
      if (pendingDisconnects !== disconnected) return;
      const enabled = listed.filter((host) => host.enabled && !disconnected.has(host.hostId));
      const nextRemoteIds = new Set(
        enabled.filter((host) => host.kind === "remote").map((host) => host.hostId as string),
      );

      // A local-only window needs no session bridge. A pairing can be
      // removed while the first remote connection is loading.
      if (nextRemoteIds.size > 0 && !factory) {
        factory = await defaultFactory({
          deviceKeyStore: options.deviceKeyStore,
          fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
          webBuildVersion,
        }).catch(() => undefined);
        // A missing chunk leaves remote slots unavailable until the next
        // sync. Still publish the local computer and its working session.
        if (pendingDisconnects !== disconnected) return;
      }

      for (const hostId of Array.from(bridges.keys())) {
        if (!nextRemoteIds.has(hostId)) {
          dropRemote(hostId);
        }
      }

      localRegistration = enabled.find((host) => host.kind === "local");

      for (const registration of enabled) {
        if (pendingDisconnects !== disconnected) return;
        if (registration.kind === "remote" && factory && !disconnected.has(registration.hostId)) {
          ensureRemote(registration, factory);
        }
      }
      if (pendingDisconnects === disconnected) pendingDisconnects = undefined;
      emit();
    },

    list() {
      return buildSlots();
    },

    get(hostId) {
      const id = decodeHostId(hostId);
      return buildSlots().find((slot) => slot.hostId === id);
    },

    remoteTransportFor(hostId) {
      const id = decodeHostId(hostId);
      if (id === LOCAL_HOST_ID) return undefined;
      const bridge = bridges.get(id);
      if (bridge === undefined) return undefined;
      if (bridge.getState().kind !== "ready") return undefined;
      const connection = bridge.connection();
      if (connection === undefined) return undefined;
      return {
        hostId: id,
        authenticatedFetch: (input) => connection.authenticatedFetch(input),
      };
    },

    async disconnectHost(hostId) {
      const id = decodeHostId(hostId);
      if (id === LOCAL_HOST_ID) {
        throw new Error(
          "Cannot disconnect the local host transport via revoke; update the registry instead.",
        );
      }
      pendingDisconnects?.add(id);
      dropRemote(id);
      emit();
    },

    async fanOut(execute) {
      const slots = buildSlots();
      const settled = await Promise.allSettled(slots.map((slot) => execute(slot)));
      return settled.map(
        (result, index): HostFederationFanOutResult<Awaited<ReturnType<typeof execute>>> => {
          const slot = slots[index];
          if (slot === undefined) throw new Error("Host federation lost a fan-out slot.");
          const hostId = slot.hostId;
          if (result.status === "fulfilled") {
            return { hostId, status: "fulfilled", value: result.value };
          }
          return { hostId, status: "rejected", reason: result.reason };
        },
      );
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    disconnectAll() {
      pendingDisconnects = undefined;
      for (const hostId of Array.from(bridges.keys())) {
        dropRemote(hostId);
      }
      localRegistration = undefined;
      emit();
    },
  };
}
