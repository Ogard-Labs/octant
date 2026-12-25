import { type StableHostId, HostHelloV1 } from "@octant/contracts/remote-access";
import { decodeHostAnswer } from "@octant/contracts";
import {
  createDefaultDeviceKeyStore,
  type RemoteDeviceKeyPair,
  type RemoteDeviceKeyStore,
  type RemotePairingApproval,
} from "./remotePairingClient";
import { bindFetchPort } from "./bindFetchPort";
import {
  createHelloClientNonce,
  HOST_HELLO_OUTDATED_STATUS,
  HOST_OUTDATED_MESSAGE,
  hostHelloUrl,
} from "./hostHelloVerification";
import { createPairingDeviceKeyAdapter } from "./pairingDeviceKeyAdapter";
import type { ListenerOriginTrust } from "./remoteListenerTrust";
import {
  carriedByRelay,
  dialledOriginOf,
  markCarriedByRelay,
  type FailedHostConnection,
} from "./hostConnectionFailure";
import {
  atConnectionStage,
  createRemoteConnection,
  rateLimitedConnectionError,
  requireProvenHostHello,
  RemoteConnectionError,
  type RemoteConnection,
  type RemoteConnectionState,
} from "./remoteConnection";

/** Connecting/resume label until the remote hello supplies the host's name. */
const UNKNOWN_REMOTE_HOST_DISPLAY_NAME = "Remote host";

const REFUSAL_REASONS = {
  incompatible: "Remote protocol is incompatible.",
  unauthorized: "Remote device is not authorized.",
} as const;

export type RemoteSessionBridgeState =
  | { readonly kind: "idle" }
  | { readonly kind: "connecting"; readonly hostId: string; readonly displayName: string }
  | { readonly kind: "negotiating"; readonly hostId: string; readonly displayName: string }
  | { readonly kind: "authenticating"; readonly hostId: string; readonly displayName: string }
  | { readonly kind: "ready"; readonly hostId: string; readonly displayName: string }
  | { readonly kind: "stale"; readonly hostId: string; readonly displayName: string }
  | { readonly kind: "reconnecting"; readonly hostId: string; readonly displayName: string }
  | {
      readonly kind: "incompatible";
      readonly reason: string;
      readonly hostId?: string;
      readonly displayName?: string;
      /** The failure itself, which a view diagnoses to name the stage that stopped it. */
      readonly failedConnection?: FailedHostConnection;
    }
  | {
      readonly kind: "unauthorized";
      readonly reason: string;
      readonly reasonCode?: "expired" | "revoked" | "lost-key" | "host-changed";
      readonly hostId?: string;
      readonly displayName?: string;
      readonly failedConnection?: FailedHostConnection;
    }
  | {
      readonly kind: "unavailable";
      readonly reason: string;
      /** Present when the host rate limited this device and named a wait. */
      readonly retryAfterMs?: number;
      readonly hostId?: string;
      readonly displayName?: string;
      readonly failedConnection?: FailedHostConnection;
    };

export interface RemoteSessionBridgeOptions {
  /** Preserve a refusal when reopening the same pairing without retaining its session. */
  readonly previousRefusal?: keyof typeof REFUSAL_REASONS;
  readonly fetch?: typeof globalThis.fetch;
  readonly webBuildVersion?: string;
  readonly deviceKeyStore?: RemoteDeviceKeyStore;
  readonly requestTimeoutMs?: number;
}

/**
 * A replacement device key that exists locally but that the host has not
 * accepted yet.
 *
 * Rotation is irreversible on the host, so the replacement key is written to
 * origin-scoped storage *before* the host is asked to accept it: a storage
 * failure must be discovered while the old registration is still the valid one.
 * The staged record deliberately carries no approved metadata, so
 * `findByOrigin` keeps resolving the old registration until `adopt` runs — an
 * abandoned staging leaves the device authenticating exactly as before.
 *
 * The staged private key never leaves the store; callers prove possession
 * through `sign`.
 */
export interface StagedDeviceKeyRotation {
  /** Key store identifier for the newly staged replacement key. */
  readonly keyId?: string;
  readonly publicKeyPem: string;
  readonly fingerprint: string;
  /** Sign a rotation transcript with the staged key (base64url ieee-p1363). */
  readonly sign: (payload: string) => Promise<string>;
  /**
   * Make the staged key this device's registration after the host accepted it.
   * The caller supplies the generation the host advanced to, because only the
   * caller saw the host's answer.
   */
  readonly adopt: (input: { readonly credentialGeneration: number }) => Promise<void>;
  /** Drop the staged key when the host did not accept it. */
  readonly discard: () => Promise<void>;
}

export interface RemoteSessionBridge {
  readonly getState: () => RemoteSessionBridgeState;
  readonly subscribe: (listener: (state: RemoteSessionBridgeState) => void) => () => void;
  readonly connect: (approval: RemotePairingApproval) => void;
  /** Rehydrate a paired device from origin-scoped IndexedDB metadata. */
  readonly resume: (origin: string) => void;
  /** Remove the persisted device registration after an authenticated self-revoke. */
  readonly forgetDeviceKey: () => Promise<void>;
  /**
   * Generate and stage a replacement device key for an authenticated key
   * rotation. The bridge owns the key store and the active key id, so it is the
   * only place that can swap a registration without losing the device.
   */
  readonly stageDeviceKeyRotation: () => Promise<StagedDeviceKeyRotation>;
  readonly reconnect: () => void;
  readonly disconnect: () => void;
  readonly connection: () => RemoteConnection | undefined;
  /** Signs a request payload with the currently active paired device key. */
  readonly signWithDeviceKey?: (payload: string) => Promise<string>;
  /** The `serverBuildVersion` from this session's verified signed host hello, once read. */
  readonly serverBuildVersion?: () => string | undefined;
}

const KEY_ALGORITHM: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-256" };
const KEY_USAGES: KeyUsage[] = ["sign", "verify"];

const DEFAULT_WEB_BUILD_VERSION = "0.1.0";
const DEFAULT_HELLO_TIMEOUT_MS = 15_000;

export function createRemoteSessionBridge(
  options: RemoteSessionBridgeOptions = {},
): RemoteSessionBridge {
  const fetch = bindFetchPort(options.fetch ?? globalThis.fetch);
  const webBuildVersion = options.webBuildVersion ?? DEFAULT_WEB_BUILD_VERSION;
  const deviceKeyStore = options.deviceKeyStore ?? createDefaultDeviceKeyStore();
  const requestTimeoutMs =
    options.requestTimeoutMs !== undefined &&
    Number.isFinite(options.requestTimeoutMs) &&
    options.requestTimeoutMs > 0
      ? options.requestTimeoutMs
      : DEFAULT_HELLO_TIMEOUT_MS;

  let state: RemoteSessionBridgeState =
    options.previousRefusal === undefined
      ? { kind: "idle" }
      : { kind: options.previousRefusal, reason: REFUSAL_REASONS[options.previousRefusal] };
  let activeConnection: RemoteConnection | undefined;
  let unsubscribeActiveConnection: (() => void) | undefined;
  let activeDeviceKeyId: string | undefined;
  let bridgeGeneration = 0;
  let pendingHelloController: AbortController | undefined;
  // Origin-scoped facts a staged rotation must reuse verbatim: a replacement
  // key belongs to the same origin, host, and device or it is a different
  // registration entirely.
  let activeRegistration:
    | {
        readonly origin: string;
        readonly hostId: StableHostId;
        readonly deviceId: string;
        readonly listenerTrust: ListenerOriginTrust;
      }
    | undefined;
  let hostFacts:
    | {
        readonly hostId: string;
        readonly displayName: string;
        readonly hostKeyFingerprint: string;
        readonly serverBuildVersion: string;
      }
    | undefined;
  const listeners = new Set<(state: RemoteSessionBridgeState) => void>();

  const emit = (next: RemoteSessionBridgeState) => {
    state = next;
    for (const listener of listeners) {
      listener(next);
    }
  };

  const factsFromHello = (hello: {
    hostId: string;
    displayName: string;
    hostKeyFingerprint: string;
    serverBuildVersion: string;
  }) => ({
    hostId: hello.hostId,
    displayName: hello.displayName,
    hostKeyFingerprint: hello.hostKeyFingerprint,
    serverBuildVersion: hello.serverBuildVersion,
  });

  const mapConnectionState = (
    connectionState: RemoteConnectionState,
    facts: { hostId: string; displayName: string },
  ): RemoteSessionBridgeState => {
    switch (connectionState) {
      case "connecting":
        return { kind: "connecting", ...facts };
      case "negotiating":
        return { kind: "negotiating", ...facts };
      case "authenticating":
        return { kind: "authenticating", ...facts };
      case "ready":
        return { kind: "ready", ...facts };
      case "stale":
        return { kind: "stale", ...facts };
      case "reconnecting":
        return { kind: "reconnecting", ...facts };
      case "incompatible":
      case "unauthorized":
        return { kind: connectionState, reason: REFUSAL_REASONS[connectionState], ...facts };
      case "unavailable":
        return { kind: "unavailable", reason: "Remote host is unavailable.", ...facts };
      case "disconnected":
        return { kind: "idle" };
    }
  };

  // A failure never deletes the device key. A hello signed by another key, or
  // a 401 naming the device revoked or expired, arrives before the client has
  // authenticated whoever answered, so anything at the host's address could
  // send it. The key goes only when the person signs out, removes the host, or
  // pairs again (a new approval replaces the origin's other registrations).
  const failFromError = (
    error: unknown,
    facts?: { hostId: string; displayName: string },
  ): RemoteSessionBridgeState => {
    const origin = activeRegistration?.origin;
    const failedConnection: FailedHostConnection =
      origin === undefined ? { error } : { error, origin };
    if (error instanceof RemoteConnectionError) {
      const partial = { ...(facts === undefined ? {} : facts), failedConnection };
      switch (error.category) {
        case "incompatible":
          return { kind: "incompatible", reason: error.message, ...partial };
        case "unauthorized":
          return {
            kind: "unauthorized",
            reason: error.message,
            ...(error.reasonCode === "expired" ||
            error.reasonCode === "revoked" ||
            error.reasonCode === "lost-key" ||
            error.reasonCode === "host-changed"
              ? { reasonCode: error.reasonCode }
              : {}),
            ...partial,
          };
        case "host-changed":
          return {
            kind: "unauthorized",
            reason: error.message,
            reasonCode: "host-changed",
            ...partial,
          };
        case "unavailable":
          return {
            kind: "unavailable",
            reason: error.message,
            ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }),
            ...partial,
          };
        default:
          return { kind: "unavailable", reason: error.message, ...partial };
      }
    }
    const partial = { ...(facts === undefined ? {} : facts), failedConnection };
    return { kind: "unavailable", reason: "Remote host is unavailable.", ...partial };
  };

  const beginOperation = (): number => {
    bridgeGeneration += 1;
    pendingHelloController?.abort();
    pendingHelloController = undefined;
    return bridgeGeneration;
  };

  const detachActiveConnection = (): void => {
    unsubscribeActiveConnection?.();
    unsubscribeActiveConnection = undefined;
    if (activeConnection !== undefined) {
      const prior = activeConnection;
      activeConnection = undefined;
      prior.disconnect();
    }
  };

  const establishConnection = async (
    approval: RemotePairingApproval,
    operation: number,
  ): Promise<void> => {
    const clientNonce = createHelloClientNonce();
    const helloController = new AbortController();
    pendingHelloController = helloController;
    let timedOut = false;
    const helloTimer = globalThis.setTimeout(() => {
      timedOut = true;
      helloController.abort();
    }, requestTimeoutMs);
    let helloResponse: Response;
    try {
      helloResponse = await fetch(hostHelloUrl(approval.origin, clientNonce), {
        method: "GET",
        signal: helloController.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new RemoteConnectionError("unavailable", "Remote host hello timed out.");
      }
      throw error;
    } finally {
      globalThis.clearTimeout(helloTimer);
      if (pendingHelloController === helloController) pendingHelloController = undefined;
    }
    // A hello the hub's relay carried that this check then refuses keeps the
    // relay mark, so its diagnosis names the relay route and never reads the
    // direct dial that failed first as passed.
    const carriedHello = carriedByRelay(helloResponse);
    let hello: HostHelloV1;
    try {
      if (operation !== bridgeGeneration) return;
      if (helloResponse.status === HOST_HELLO_OUTDATED_STATUS) {
        throw new RemoteConnectionError(
          "incompatible",
          HOST_OUTDATED_MESSAGE,
          "host-outdated",
          undefined,
          {
            stage: "identity",
          },
        );
      }
      if (helloResponse.status === 429) {
        throw rateLimitedConnectionError(helloResponse.headers.get("retry-after"));
      }
      if (!helloResponse.ok) {
        throw new RemoteConnectionError(
          "unavailable",
          "Remote host hello failed.",
          undefined,
          undefined,
          {
            stage: "identity",
          },
        );
      }
      hello = decodeHostAnswer(HostHelloV1)(await helloResponse.json());
      if (operation !== bridgeGeneration) return;
      // The display name shown while connecting comes from this hello, so it is
      // checked against the key recorded at pairing before anything is shown.
      // The connection below checks every hello it fetches again.
      await atConnectionStage("identity", () =>
        requireProvenHostHello(
          hello,
          { hostId: approval.hostId, hostKeyFingerprint: approval.hostKeyFingerprint },
          Date.now(),
          clientNonce,
        ),
      );
    } catch (error) {
      if (carriedHello && typeof error === "object" && error !== null) markCarriedByRelay(error);
      throw error;
    }
    if (operation !== bridgeGeneration) return;
    const facts = factsFromHello(hello);
    hostFacts = facts;
    const helloOrigin = dialledOriginOf(helloResponse) ?? approval.origin;

    detachActiveConnection();
    const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, approval.deviceKeyId);
    const connection = createRemoteConnection({
      origin: approval.origin,
      webBuildVersion,
      fetch,
      deviceKey,
      initialHello: {
        hello,
        clientNonce,
        origin: helloOrigin,
        carriedByRelay: carriedHello,
      },
      ...(options.requestTimeoutMs === undefined
        ? {}
        : { requestTimeoutMs: options.requestTimeoutMs }),
      knownDevice: {
        hostId: facts.hostId,
        deviceId: approval.deviceId,
        credentialGeneration: approval.credentialGeneration,
        hostKeyFingerprint: facts.hostKeyFingerprint,
      },
    });

    activeConnection = connection;
    let establishing = true;
    unsubscribeActiveConnection = connection.onStateChange((connectionState, failure) => {
      if (activeConnection !== connection) return;
      if (connectionState === "disconnected") return;
      // While `connection.connect()` is still settling, let the catch path emit
      // the single structured failure (preserving `retryAfterMs`) rather than
      // double-counting the failure on `ConnectionSupervisor`.
      if (
        establishing &&
        (connectionState === "unavailable" || connectionState === "unauthorized")
      ) {
        return;
      }
      // In-place renewal has no outer bridge catch to supply the rejected range.
      emit(
        connectionState === "incompatible" && failure
          ? failFromError(failure, facts)
          : mapConnectionState(connectionState, facts),
      );
    });

    try {
      await connection.connect();
    } finally {
      establishing = false;
    }
    if (operation !== bridgeGeneration || activeConnection !== connection) return;
    emit(mapConnectionState(connection.state(), facts));
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    connect: (approval) => {
      const operation = beginOperation();
      detachActiveConnection();
      hostFacts = undefined;
      activeDeviceKeyId = approval.deviceKeyId;
      activeRegistration = {
        origin: approval.origin,
        hostId: approval.hostId,
        deviceId: approval.deviceId,
        listenerTrust: approval.listenerTrust,
      };
      emit({
        kind: "connecting",
        hostId: approval.hostId,
        displayName: UNKNOWN_REMOTE_HOST_DISPLAY_NAME,
      });
      void establishConnection(approval, operation).catch((error) => {
        if (operation !== bridgeGeneration) return;
        detachActiveConnection();
        emit(failFromError(error, hostFacts));
      });
    },
    resume: (origin) => {
      const operation = beginOperation();
      detachActiveConnection();
      hostFacts = undefined;
      void (async () => {
        let metadata: Awaited<ReturnType<RemoteDeviceKeyStore["findByOrigin"]>>;
        try {
          metadata = await deviceKeyStore.findByOrigin(origin);
        } catch {
          if (operation !== bridgeGeneration) return;
          emit({
            kind: "unavailable",
            reason: "Remote device storage is temporarily unavailable.",
          });
          return;
        }
        if (operation !== bridgeGeneration) return;
        if (metadata === undefined) {
          emit({ kind: "idle" });
          return;
        }
        let keyPair: Awaited<ReturnType<RemoteDeviceKeyStore["get"]>>;
        try {
          keyPair = await deviceKeyStore.get(metadata.keyId);
        } catch {
          if (operation !== bridgeGeneration) return;
          emit({
            kind: "unavailable",
            reason: "Remote device storage is temporarily unavailable.",
            hostId: metadata.hostId,
          });
          return;
        }
        if (operation !== bridgeGeneration) return;
        if (keyPair === undefined) {
          await deviceKeyStore.remove(metadata.keyId).catch(() => undefined);
          if (operation !== bridgeGeneration) return;
          emit({
            kind: "unauthorized",
            reason: "This browser lost its device key; pair this browser again.",
            reasonCode: "lost-key",
            hostId: metadata.hostId,
          });
          return;
        }
        activeDeviceKeyId = metadata.keyId;
        activeRegistration = {
          origin: metadata.origin,
          hostId: metadata.hostId,
          deviceId: metadata.deviceId,
          listenerTrust: metadata.listenerTrust,
        };
        emit({
          kind: "connecting",
          hostId: metadata.hostId,
          displayName: UNKNOWN_REMOTE_HOST_DISPLAY_NAME,
        });
        await establishConnection(
          {
            ticketId: "00000000-0000-4000-8000-000000000000",
            hostId: metadata.hostId,
            deviceId: metadata.deviceId,
            credentialGeneration: metadata.credentialGeneration,
            deviceKeyId: metadata.keyId,
            origin: metadata.origin,
            hostKeyFingerprint: metadata.hostKeyFingerprint,
            listenerTrust: metadata.listenerTrust,
          },
          operation,
        );
      })().catch((error) => {
        if (operation !== bridgeGeneration) return;
        detachActiveConnection();
        emit(failFromError(error, hostFacts));
      });
    },
    reconnect: () => {
      const connection = activeConnection;
      const facts = hostFacts;
      if (connection === undefined || facts === undefined) {
        emit({
          kind: "unauthorized",
          reason: "No remote session to reconnect.",
        });
        return;
      }
      const operation = beginOperation();
      emit({ kind: "reconnecting", ...facts });
      void connection.reconnect().then(
        () => {
          if (operation !== bridgeGeneration || activeConnection !== connection) return;
          emit(mapConnectionState(connection.state(), facts));
        },
        (error) => {
          if (operation !== bridgeGeneration || activeConnection !== connection) return;
          detachActiveConnection();
          emit(failFromError(error, facts));
        },
      );
    },
    forgetDeviceKey: async () => {
      const keyId = activeDeviceKeyId;
      if (keyId === undefined) return;
      await deviceKeyStore.remove(keyId);
      activeDeviceKeyId = undefined;
      activeRegistration = undefined;
    },
    stageDeviceKeyRotation: async () => {
      const supersededKeyId = activeDeviceKeyId;
      const registration = activeRegistration;
      const facts = hostFacts;
      if (supersededKeyId === undefined || registration === undefined || facts === undefined) {
        throw new Error("No paired device registration is available to rotate.");
      }
      // Platform stores that persist PKCS8 outside WebCrypto need extractable
      // private keys; browser IndexedDB stores keep them non-extractable.
      const extractable = deviceKeyStore.requiresExtractablePrivateKeys === true;
      const keyPair = (await crypto.subtle.generateKey(
        KEY_ALGORITHM,
        extractable,
        KEY_USAGES,
      )) as RemoteDeviceKeyPair;
      const stagedKeyId = await deviceKeyStore.set(keyPair, registration);
      const stagedKey = createPairingDeviceKeyAdapter(deviceKeyStore, stagedKeyId);
      let derived: Awaited<ReturnType<typeof stagedKey.loadOrCreate>>;
      try {
        derived = await stagedKey.loadOrCreate();
      } catch (error) {
        await deviceKeyStore.remove(stagedKeyId).catch(() => undefined);
        throw error;
      }
      return {
        keyId: stagedKeyId,
        publicKeyPem: derived.publicKeyPem,
        fingerprint: derived.fingerprint,
        sign: (payload) => stagedKey.sign(payload),
        adopt: async ({ credentialGeneration }) => {
          await deviceKeyStore.updateMetadata(stagedKeyId, {
            deviceId: registration.deviceId,
            credentialGeneration,
            hostKeyFingerprint: facts.hostKeyFingerprint,
            // A new device key is not a new listener: the origin keeps its trust.
            listenerTrust: registration.listenerTrust,
          });
          activeDeviceKeyId = stagedKeyId;
          // Only now is the superseded record redundant. Removing it earlier
          // would leave the origin with no resolvable registration if the
          // metadata write failed, and its failure here is not worth losing a
          // rotation the host already committed.
          await deviceKeyStore.remove(supersededKeyId).catch(() => undefined);
        },
        discard: async () => {
          await deviceKeyStore.remove(stagedKeyId);
        },
      };
    },
    disconnect: () => {
      beginOperation();
      detachActiveConnection();
      hostFacts = undefined;
      activeRegistration = undefined;
      emit({ kind: "idle" });
    },
    connection: () => activeConnection,
    signWithDeviceKey: async (payload: string) => {
      const keyId = activeDeviceKeyId;
      if (keyId === undefined) throw new Error("No paired device key is active.");
      return createPairingDeviceKeyAdapter(deviceKeyStore, keyId).sign(payload);
    },
    serverBuildVersion: () =>
      activeConnection?.session()?.serverBuildVersion ?? hostFacts?.serverBuildVersion,
  };
}
