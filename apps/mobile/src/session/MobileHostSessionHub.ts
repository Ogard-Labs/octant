import { AppState } from "react-native";
import { mobileRemoteFetch } from "../runtime/mobileRemoteFetch";
import {
  createConnectionSupervisor,
  createRemoteSessionBridge,
  diagnoseFailedConnection,
  type ConnectionSupervisor,
  type HostConnectionDiagnosis,
  type RemoteDeviceKeyStore,
  type RemoteSessionBridge,
  type RemoteSessionBridgeState,
} from "@octant/client-runtime";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { t } from "../language/translate";

/** In memory across vault locks. Never retain a session, key material or failure payload. */
export type MobilePairingRefusals = Map<string, "unauthorized" | "incompatible">;

function pairingId(host: MobileHostRegistration): string {
  return JSON.stringify([
    host.origin,
    host.hostId,
    host.keyId,
    host.credentialGeneration,
    host.hostKeyFingerprint,
  ]);
}

export type MobileHostHealthKind =
  | "idle"
  | "connecting"
  | "ready"
  | "stale"
  | "unavailable"
  | "unauthorized"
  | "incompatible";

export interface MobileHostHealth {
  readonly hostId: string;
  readonly origin: string;
  readonly label: string;
  readonly kind: MobileHostHealthKind;
  readonly detail?: string;
  /** Which stage stopped the last failed attempt, read from that failure; no probe is run. */
  readonly diagnosis?: HostConnectionDiagnosis;
}

export interface MobileHostSessionSlot {
  readonly registration: MobileHostRegistration;
  readonly bridge: RemoteSessionBridge;
  readonly supervisor: ConnectionSupervisor;
  readonly state: RemoteSessionBridgeState;
}

function healthKind(state: RemoteSessionBridgeState): MobileHostHealthKind {
  switch (state.kind) {
    case "idle":
      return "idle";
    case "connecting":
    case "negotiating":
    case "authenticating":
    case "reconnecting":
      return "connecting";
    case "ready":
      return "ready";
    case "stale":
      return "stale";
    case "unavailable":
      return "unavailable";
    case "unauthorized":
      return "unauthorized";
    case "incompatible":
      return "incompatible";
  }
}

export interface MobileHostSessionHub {
  /** Only the live provider can open the hub again when its effects restart. */
  readonly openSession: () => void;
  readonly syncRegistrations: (registrations: ReadonlyArray<MobileHostRegistration>) => void;
  readonly slots: () => ReadonlyArray<MobileHostSessionSlot>;
  readonly health: () => ReadonlyArray<MobileHostHealth>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly bridgeForOrigin: (origin: string) => RemoteSessionBridge | undefined;
  readonly supervisorForOrigin: (origin: string) => ConnectionSupervisor | undefined;
  readonly disconnectAll: () => void;
}

function observeMobileWake(listener: () => void): () => void {
  if (typeof AppState?.addEventListener !== "function") return () => undefined;
  let previous = AppState.currentState;
  const subscription = AppState.addEventListener("change", (next) => {
    const woke = previous !== "active" && next === "active";
    previous = next;
    if (woke) listener();
  });
  return () => subscription?.remove();
}

// These regular reads are available to a signed-in phone. A feature-specific
// refusal or the sign-in exchange itself must never restart the connection.
function isSessionRead(request: RequestInfo | URL, init?: RequestInit): boolean {
  if ((init?.method ?? "GET") !== "GET") return false;
  const url =
    typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
  const path = new URL(url).pathname;
  return (
    path === "/api/pending-requests" ||
    path === "/api/thread-list" ||
    path === "/api/remote/auth/device"
  );
}

/**
 * One RemoteSessionBridge per paired host origin. Shared device key store;
 * revoke/remove of one origin does not disconnect the others.
 */
export function createMobileHostSessionHub(input: {
  readonly refusals?: MobilePairingRefusals | undefined;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly fetch?: typeof globalThis.fetch;
  /** The computer's session ended, or it is reached under another pairing. */
  readonly onSessionEnded?: (origin: string) => void;
  readonly webBuildVersion: string;
}): MobileHostSessionHub {
  const refusals: MobilePairingRefusals = input.refusals ?? new Map();
  const bridges = new Map<string, RemoteSessionBridge>();
  const unsubscribers = new Map<string, () => void>();
  const supervisors = new Map<string, ConnectionSupervisor>();
  const registrations = new Map<string, MobileHostRegistration>();
  const listeners = new Set<() => void>();
  const unreachable = new WeakSet<RemoteSessionBridgeState>();
  let closed = false;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const removeBridge = (origin: string): void => {
    unsubscribers.get(origin)?.();
    unsubscribers.delete(origin);
    supervisors.get(origin)?.stop();
    supervisors.delete(origin);
    bridges.get(origin)?.disconnect();
    bridges.delete(origin);
    input.onSessionEnded?.(origin);
  };

  const ensureBridge = (registration: MobileHostRegistration): RemoteSessionBridge => {
    const existing = bridges.get(registration.origin);
    if (existing !== undefined) return existing;
    const pairing = pairingId(registration);
    const previousRefusal = refusals.get(pairing);
    // A signed-in session can outlive its network route. Observe the final
    // transport outcome after direct/relay fallback, keeping the session and
    // its ordinary recovery reads alive.
    const send = input.fetch ?? mobileRemoteFetch;
    let started = 0;
    let settled = 0;
    let awaitingConfirmation = false;
    const bridge: RemoteSessionBridge = createRemoteSessionBridge({
      ...(previousRefusal === undefined ? {} : { previousRefusal }),
      fetch: async (request, init) => {
        const state = bridge.getState();
        if (state.kind !== "ready") return send(request, init);
        const order = ++started;
        const session = bridge.connection()?.session();
        let response: Response | undefined;
        try {
          response = await send(request, init);
          return response;
        } finally {
          if (
            order > settled &&
            !init?.signal?.aborted &&
            bridges.get(registration.origin) === bridge &&
            bridge.getState() === state &&
            bridge.connection()?.session() === session
          ) {
            settled = order;
            // A restart can discard the host's session before the phone's
            // renewal deadline. Reconnect once, never replay the request.
            // A second refusal leaves manual Reconnect available.
            const check =
              (awaitingConfirmation || response?.status === 401) && isSessionRead(request, init);
            if (check && response?.ok) awaitingConfirmation = false;
            if (check && response?.status === 401 && !awaitingConfirmation) {
              awaitingConfirmation = true;
              supervisor.retryNow();
            } else if (response !== undefined && !awaitingConfirmation && response.status !== 401) {
              if (unreachable.delete(state)) emit();
            } else if ((response === undefined || check) && !unreachable.has(state)) {
              unreachable.add(state);
              emit();
            }
          }
        }
      },
      webBuildVersion: input.webBuildVersion,
      deviceKeyStore: input.deviceKeyStore,
    });
    const supervisor = createConnectionSupervisor({
      bridge,
      origin: registration.origin,
      observeWake: observeMobileWake,
    });
    bridges.set(registration.origin, bridge);
    supervisors.set(registration.origin, supervisor);
    const unsubscribeBridge = bridge.subscribe(({ kind }) => {
      if (kind === "unauthorized" || kind === "incompatible") refusals.set(pairing, kind);
      if (kind === "ready" || kind === "idle") refusals.delete(pairing);
      emit();
    });
    const unsubscribeSupervisor = supervisor.subscribe(() => {
      emit();
    });
    unsubscribers.set(registration.origin, () => {
      unsubscribeBridge();
      unsubscribeSupervisor();
    });
    supervisor.start();
    return bridge;
  };

  return {
    openSession() {
      closed = false;
    },
    syncRegistrations(next) {
      // A host removal can finish reading the registry after lock. Its old
      // snapshot must neither open a connection nor prune the next vault's refusals.
      if (closed) return;
      const pairings = new Set(next.map(pairingId));
      for (const pairing of refusals.keys()) {
        if (!pairings.has(pairing)) refusals.delete(pairing);
      }
      const nextOrigins = new Set(next.map((host) => host.origin));
      for (const origin of unsubscribers.keys()) {
        if (nextOrigins.has(origin)) continue;
        removeBridge(origin);
        registrations.delete(origin);
      }
      for (const registration of next) {
        const previous = registrations.get(registration.origin);
        if (previous !== undefined && pairingId(previous) !== pairingId(registration)) {
          removeBridge(registration.origin);
        }
        registrations.set(registration.origin, registration);
        ensureBridge(registration);
      }
      emit();
    },
    slots() {
      const result: MobileHostSessionSlot[] = [];
      for (const registration of registrations.values()) {
        const bridge = bridges.get(registration.origin);
        if (bridge === undefined) continue;
        const supervisor = supervisors.get(registration.origin);
        if (supervisor === undefined) continue;
        result.push({ registration, bridge, supervisor, state: bridge.getState() });
      }
      return result;
    },
    health() {
      return this.slots().map((slot) => {
        const kind = unreachable.has(slot.state) ? "unavailable" : healthKind(slot.state);
        const detail =
          "reason" in slot.state && typeof slot.state.reason === "string"
            ? slot.state.reason
            : undefined;
        const supervisorStatus = slot.supervisor.status();
        const supervisorDetail =
          supervisorStatus.kind === "waiting-to-retry"
            ? t("Reconnecting to this host.")
            : supervisorStatus.kind === "offline"
              ? t("Waiting for the network.")
              : undefined;
        const detailParts: ReadonlyArray<string> = [detail, supervisorDetail].filter(
          (value): value is string => value !== undefined,
        );
        const failedConnection =
          "failedConnection" in slot.state ? slot.state.failedConnection : undefined;
        const diagnosis =
          failedConnection === undefined ? undefined : diagnoseFailedConnection(failedConnection);
        return {
          hostId: slot.registration.hostId,
          origin: slot.registration.origin,
          label: slot.registration.label,
          kind,
          ...(diagnosis === undefined ? {} : { diagnosis }),
          ...(detailParts.length === 0
            ? {}
            : {
                detail: detailParts.join(" · "),
              }),
        };
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    bridgeForOrigin(origin) {
      return bridges.get(origin);
    },
    supervisorForOrigin(origin) {
      return supervisors.get(origin);
    },
    disconnectAll() {
      closed = true;
      for (const origin of unsubscribers.keys()) removeBridge(origin);
      registrations.clear();
      emit();
    },
  };
}
