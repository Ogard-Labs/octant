// Dual-listener gateway composition.
//
// Composes the private HTTPS listener, remote route policy, signed protocol
// service, HTTP authentication, credential lifecycle, request registry, web
// assets, and an injected authenticated-product seam over one shared
// persistence/service graph. The gateway owns the fetch handler: callers
// cannot inject an arbitrary remote fetch that bypasses route/auth policy.
//
// Remote access is disabled by default. The gateway is constructed only when
// an explicit configuration is supplied, and it builds the exact route/auth
// policy atomically before the listener binds. A failed policy/TLS/bind/auth
// initialization leaves the loopback listener serving unchanged.
//
// Disable/finalization is deterministic: stop admission, invalidate sessions,
// cancel work, then unbind the listener. A failure in durable invalidation or
// cancellation leaves the gateway in a typed `failed` state with admission
// closed and the listener still bound so a retry can complete finalization.

import type { RemotePortForwardService } from "./remotePortForwardService";
import { randomUUID as defaultRandomUUID } from "node:crypto";
import { Schema } from "effect";
import type {
  DeviceAccessLevel,
  PairedDeviceLifetime,
  StableHostId,
} from "@octant/contracts/remote-access";
import {
  HOST_HELLO_CLIENT_NONCE_PARAMETER,
  HostHelloClientNonce,
  REMOTE_AUTHENTICATION_ONLY_CAPABILITY_VECTOR,
  REMOTE_AUTHENTICATION_PROTOCOL_VERSION,
  REMOTE_SECURITY_FLOOR,
  type ProtocolRange,
  type RemoteTimePostureV1,
} from "@octant/contracts/remote-access";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import {
  readDeviceAccessLevel,
  readDeviceApprovedByPerson,
  readDeviceRegistrations,
  readRemoteAccessPaused,
} from "../persistence/remoteAccessProjection";
import { readShellSettings } from "../persistence/shellProjection";
import { readRecentPushDeliveries } from "../persistence/pushDeliveryRecentProjection";
import { RemoteRequestProofService } from "../remoteRequestProofService";
import { RemoteCredentialLifecycleService } from "../remoteCredentialLifecycleService";
import {
  createRemoteRouteHandler,
  createRemoteRoutePolicy,
  REMOTE_CANVAS_DESIGN_PAGE_ROUTE_ID,
  REMOTE_HUB_LINK_ROUTE_IDS,
  REMOTE_AGENT_ACCESS_ROUTE_IDS,
  REMOTE_PROTOCOL_ROUTE_IDS,
  REMOTE_SERVER_PROXY_RELAY_MAX_BODY_BYTES,
  type RemoteRouteDefinition,
  type RemoteRouteFacts,
} from "../remoteRoutePolicy";
import { createRemoteAdmissionPolicy, type RemoteAdmissionPolicy } from "./remoteAdmissionPolicy";
import {
  createPrivateListener,
  type PrivateListener,
  type PrivateListenerConfig,
  type PrivateListenerFailureCode,
} from "../privateListener";
import type { RequestTransportFacts, Serve } from "../server";
import {
  PairingDeviceLifecycleService,
  type PairingClaimResult,
} from "./pairingDeviceLifecycleService";
import type { LocalDeviceAdministrationPort } from "./localDeviceAdministrationRoutes";
import {
  REMOTE_AUTHENTICATION_ONLY_CAPABILITY_DIGEST,
  RemoteProtocolError,
  RemoteProtocolService,
  type HostSigningPort,
} from "./remoteProtocolService";
import {
  createRemoteHttpAuthentication,
  REMOTE_AUTH_ROUTE_IDS,
  remoteAccessPausedResponse,
  type RemoteClientPrincipalHandoff,
  type RemoteCredentialSelfServicePort,
  type RemoteHttpAuthentication,
  type RemoteHttpAuthenticationOptions,
  type RemoteRequestRegistryPort,
  type RemoteServerProxyGrantPort,
} from "./remoteHttpAuthentication";
import {
  pushRegistrationClearReasonFor,
  type PushNotificationTokenStore,
} from "./pushNotificationTokenStore";
import type { RemoteServerGrantCloseReason } from "@octant/contracts";
import {
  proxySessionEndReasonForCredentialChange,
  RemoteServerProxySessions,
} from "./remoteServerProxySessions";
import { createRemoteRequestRegistry } from "./remoteRequestRegistry";
import { executeFinalizationSequence } from "./remoteGatewayFinalization";
import { MonotonicRemoteClock } from "./monotonicRemoteClock";

const DEFAULT_SUPPORTED_PROTOCOL_RANGE: ProtocolRange = { min: 1, max: 1 };
const PROTOCOL_BODY_MAX_BYTES = 8_192;

/**
 * Pre-auth routes that mint new real-time authority. These are
 * refused while the server-owned time posture is `recovery-required` so an
 * unsafe host clock cannot extend the lifetime of freshly issued trust.
 */
const TRUST_ISSUING_PRE_AUTH_ROUTE_IDS: ReadonlySet<string> = new Set([
  REMOTE_PROTOCOL_ROUTE_IDS.pairing,
  REMOTE_PROTOCOL_ROUTE_IDS.negotiate,
  REMOTE_AUTH_ROUTE_IDS.challenge,
  REMOTE_AUTH_ROUTE_IDS.session,
  REMOTE_AUTH_ROUTE_IDS.serverProxySession,
]);

const HUB_LINK_ROUTE_IDS: ReadonlySet<string> = new Set(Object.values(REMOTE_HUB_LINK_ROUTE_IDS));
const AGENT_ACCESS_ROUTE_IDS: ReadonlySet<string> = new Set(
  Object.values(REMOTE_AGENT_ACCESS_ROUTE_IDS),
);

/**
 * How often a ready gateway ends proxy sessions past their expiry, closing their
 * grants, and removes approved devices whose pairing window never finished.
 */
const SERVER_PROXY_SWEEP_INTERVAL_MS = 60_000;

/**
 * The host's grant service as the gateway reaches it: the proxy route opens
 * grants through it, and an ending proxy session closes the grants bound to it.
 */
export interface RemoteServerGrantGatewayPort extends RemoteServerProxyGrantPort {
  readonly closeSession: (sessionIdDigest: string, reason: RemoteServerGrantCloseReason) => void;
  /** Whether a proxy session has a relayed WebSocket open, which keeps it from idling out. */
  readonly holdsOpenSockets: (sessionIdDigest: string) => boolean;
}

/**
 * The injected authenticated-product seam. When undefined, authenticated
 * product handling is unavailable and every authenticated non-self-service
 * route returns 503 until the shared client principal supplies the real
 * product dispatch.
 */
export type RemoteProductDispatch = (
  handoff: RemoteClientPrincipalHandoff,
) => Promise<Response | undefined>;

export interface RemoteGatewayServices {
  /** What this host tells one of its paired devices about reaching it through the hub. */
  readonly relayAddressFor?: (
    deviceId: string,
  ) => import("@octant/contracts").RemoteRelayAddressAnswer;
  /** Public old-key-signed transition, read only over the already pinned hello connection. */
  readonly listenerKeyTransition?: () =>
    | import("@octant/contracts").ListenerKeyTransition
    | undefined;
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  /**
   * Whether a device the pairing record does not prove is an owner device this
   * host honors as its person. Asked at each request; absent, none is.
   */
  readonly ownerDeviceActsAsPerson?: (deviceId: string) => boolean;
  /**
   * Whether a device is turned away although it is still registered: one an
   * ended group let in, whose revoke could not be written yet.
   */
  readonly refusesDevice?: (deviceId: string) => boolean;
  /** How long a device paired now stays paired; the host setting, 30 days when absent. */
  readonly registrationLifetime?: () => PairedDeviceLifetime;
  /** Told once when a person approves a device pairing directly, so every connected device hears of it. */
  /** Told after remote access is paused or resumed, so the public entrance closes or reopens with it. */
  readonly onRemoteAccessPauseChanged?: (paused: boolean) => void;
  /** Told once the host identity is rotated by a recovery, after its devices are revoked. */
  readonly onHostIdentityRotated?: () => void;
  readonly onDevicePaired?: (device: {
    readonly deviceId: string;
    readonly name: string;
    readonly deviceKeyFingerprint: string;
    readonly privateAddress?: string;
  }) => void;
  /** Told when a paired device loses its standing, so its new-device alert is cleared. */
  readonly onDeviceRemoved?: (deviceId: string) => void;
  /** Told when a paired device rotates its key, so relay fingerprint lists update immediately. */
  readonly onDeviceKeyRotated?: (deviceId: string) => void;
  readonly hostId: StableHostId;
  readonly displayName: string;
  readonly serverBuildVersion: string;
  readonly signing: HostSigningPort;
  /**
   * Web assets handler for static GET requests. The gateway does not own the
   * web build; it reuses the same handler as the loopback listener.
   */
  readonly webAssets: (request: Request) => Response | Promise<Response | undefined>;
  /**
   * Authenticated product dispatch seam. When undefined, authenticated product
   * routes fail closed with 503 until a real handler is supplied.
   */
  readonly productDispatch?: RemoteProductDispatch;
  /**
   * Serves a running Canvas design's page for its single-use ticket. The
   * ticket is the page's only authority, so this route needs no session.
   * Undefined answers not found.
   */
  readonly designPage?: (request: Request) => Promise<Response | undefined>;
  /**
   * Member-to-member requests of a hub and its spokes. Each is signed with the
   * sender's identity key and judged by the handler; undefined answers not found.
   */
  readonly hubLink?: (request: Request, facts?: RemoteRouteFacts) => Promise<Response | undefined>;
  /**
   * An outside agent's key claim and MCP endpoint. Each request authenticates
   * itself (a signed bridge request or a bearer agent key) and is judged by the
   * handler with the socket's source class; undefined answers not found.
   */
  readonly agentAccess?: (
    request: Request,
    facts?: RemoteRouteFacts,
    pauseSignal?: AbortSignal,
  ) => Promise<Response | undefined>;
  /**
   * Rereads the host's private addresses before a device asks which origins
   * it serves, so a new address is served by the time the answer names it.
   */
  readonly refreshRoutes?: () => Promise<void>;
  /** The origin of the hub's web app, when this host holds a roster naming one; see the route policy. */
  readonly hubWebOrigin?: () => string | undefined;
  /** The web origins of the roster members the page this hub serves may connect to; see the route policy. */
  readonly spokeWebOrigins?: () => readonly string[];
  readonly serve: Serve;
  readonly now?: () => number;
  readonly monotonicSource?: () => number;
  readonly uuid?: () => string;
  readonly clock?: () => string;
  readonly actorId?: string;
  /**
   * The host's push registrations. Absent, the push registration route
   * answers unavailable rather than keeping a token it would lose.
   */
  readonly pushTokenStore?: PushNotificationTokenStore;
  readonly pushThreadRoute?: RemoteHttpAuthenticationOptions["pushThreadRoute"];
  readonly pushAudience?: import("../push/pushAudience").PushAudience;
  /** Answers whether this host can deliver push notifications (`GET /api/remote/auth/push-token`). */
  readonly pushStatus?: (
    deviceId: string,
  ) => Promise<import("@octant/contracts").RemotePushStatusV1>;
  readonly sendPushTest?: (input: {
    readonly hostId: import("@octant/contracts").StableHostId;
    readonly deviceId: string;
  }) => Promise<import("@octant/contracts").RemotePushTestResultV1>;
  /** Called before a device's push & live-status tokens are cleared on revoke or sign-out. */
  readonly onBeforeClearLiveStatus?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => void;
  /** Called when a device updates its push preferences (e.g. Show thread names) so live status redraws. */
  readonly onPushTokenPreferencesChanged?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => void;
  /** Called when a device registers or clears its live-status token. */
  readonly onLiveStatusTokenChanged?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => void;
  /** Answers, and settles, who starts a phone's live status once it has registered. */
  readonly resolveLiveStatusDelivery?: RemoteHttpAuthenticationOptions["resolveLiveStatusDelivery"];
  /** Called when an iPhone stops reporting the activity it started itself. */
  readonly onLiveStatusActivityTokenDropped?: RemoteHttpAuthenticationOptions["onLiveStatusActivityTokenDropped"];
  /**
   * Opening dev servers from a paired device. Absent, the proxy session route
   * and every proxy route answer unavailable.
   */
  readonly remoteServerGrants?: RemoteServerGrantGatewayPort;
  /** Ports a device its own person paired reaches as raw TCP, under the same proxy session. */
  readonly remotePortForwards?: RemotePortForwardService;
}

export interface RemoteGatewayConfig {
  /** The primary listener: the origin pairing codes name and devices register on. */
  readonly listener: PrivateListenerConfig;
  /**
   * The host's other private addresses, served on the same key and port. A
   * device paired on the primary signs in on any of them.
   */
  readonly routes?: ReadonlyArray<PrivateListenerConfig>;
}

export interface RemoteGatewayOptions extends RemoteGatewayServices {
  readonly config: RemoteGatewayConfig;
}

export type RemoteGatewayState = "disabled" | "ready" | "failed";

/**
 * Finalization failure detail. When `stop` reports unresolved hook failures,
 * the gateway exposes the typed failure so a retry can complete finalization
 * before unbinding.
 */
export interface RemoteGatewayFinalizationFailure {
  readonly kind: "invalidation-failed" | "cancellation-failed";
  readonly cancelHookFailures: number;
}

export interface RemoteGatewayFacts {
  readonly state: RemoteGatewayState;
  readonly origin: string;
  /** The other origins served now, each on its own address. */
  readonly routeOrigins: ReadonlyArray<string>;
  /** Ready, while this computer does not have the primary address. */
  readonly waiting?: true;
  readonly hostId: StableHostId;
  readonly errorCode?: PrivateListenerFailureCode;
  readonly finalizationFailure?: RemoteGatewayFinalizationFailure;
  /** True when admission is closed: new requests are rejected before dispatch. */
  readonly admissionClosed: boolean;
}

export interface RemoteGateway {
  readonly facts: () => RemoteGatewayFacts;
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly restart: (config: RemoteGatewayConfig) => Promise<void>;
  /**
   * Serves exactly these other addresses beside the primary: starts each new
   * one and stops each one that went. Sessions on the primary and on routes
   * that stay are untouched; nothing is finalized.
   */
  readonly setRoutes: (routes: ReadonlyArray<PrivateListenerConfig>) => Promise<void>;
  /** The primary address is back: binds it, or keeps waiting. */
  readonly stopWaiting: () => Promise<void>;
  readonly listener: () => PrivateListener | undefined;
  /** Local packaged-host administration over the loopback desktop bridge. */
  readonly localDeviceAdministration: () => LocalDeviceAdministrationPort | undefined;
  /**
   * The device a pairing ticket made once the person approved it, for a ticket
   * whose proof matches. A hub reads it to tie a joining member to that approval.
   */
  readonly approvedPairingDevice: (ticket: {
    readonly ticketId: string;
    readonly ticketProof: string;
  }) => string | undefined;
  /** The key fingerprint of a paired device the host holds, for a hub to tie a member to it. */
  readonly pairedDeviceKeyFingerprint: (deviceId: string) => string | undefined;
  /**
   * Registers a guest the hub vouched for as an ordinary paired device. The
   * caller has checked the roster, Introduce, and the key's proof.
   */
  readonly admitIntroducedDevice: PairingDeviceLifecycleService["admitIntroducedDevice"];
  /**
   * Ends the open sessions of these devices and keeps their registrations, with
   * the reason journaled on each ended session. A device with none is skipped.
   */
  readonly endDeviceSessions: (deviceIds: ReadonlyArray<string>, reasonCode: string) => void;
}

/**
 * Identity bundle derived from one config so listener, origin, policy, and
 * authentication identities cannot diverge during restart.
 */
interface GatewayIdentity {
  readonly origin: string;
  readonly hostId: StableHostId;
}

/**
 * One atomically-swapped generation bundle. The listener, services, identity,
 * and config all derive from the same generation so `start` always binds the
 * exact generation's config and services together.
 */
interface GatewayGeneration {
  readonly config: RemoteGatewayConfig;
  readonly identity: GatewayIdentity;
  readonly services: GatewayServices;
}

export class RemoteGatewayError extends Error {
  readonly code: PrivateListenerFailureCode;

  constructor(code: PrivateListenerFailureCode) {
    super(`Octant remote gateway ${code.replaceAll("-", " ")}.`);
    this.name = "RemoteGatewayError";
    this.code = code;
  }
}

/**
 * Finalization error — durable invalidation or cancellation reported
 * unresolved hook failures. The listener remains bound and admission remains
 * closed so a retry can complete finalization.
 */
export class RemoteGatewayFinalizationError extends Error {
  readonly detail: RemoteGatewayFinalizationFailure;

  constructor(detail: RemoteGatewayFinalizationFailure) {
    super(`Octant remote gateway finalization ${detail.kind}.`);
    this.name = "RemoteGatewayFinalizationError";
    this.detail = detail;
  }
}

interface GatewayServices {
  /** The fetch a listener calls; each origin gets its own, held to that origin's route policy. */
  readonly gatewayFetchFor: (
    origin: string,
  ) => (request: Request, facts?: RequestTransportFacts) => Promise<Response>;
  readonly localDeviceAdministration: LocalDeviceAdministrationPort;
  readonly stopAdmission: () => void;
  readonly invalidateSessions: () => RemoteCredentialInvalidationResult;
  readonly cancelWork: () => { readonly canceled: number; readonly cancelHookFailures: number };
  /**
   * Durably persist the server-owned monotonic clock high-water
   * mark. Best-effort and safe to call at listener start/stop (outside any
   * database transaction). The durable observed timestamps remain the recovery
   * source if this write is skipped.
   */
  readonly persistClockGuard: () => void;
  /** End proxy sessions past their expiry, so the grants bound to them close. */
  readonly sweepServerProxySessions: () => void;
  /** Remove approved devices whose pairing window never signed in with its key. */
  readonly sweepAbandonedPairings: () => void;
  /**
   * Expire active devices past their registration deadline, ending their
   * sessions and open product streams the way Revoke does.
   */
  readonly sweepExpiredRegistrations: () => void;
  /** True for a live, pending pairing ticket whose proof matches. */
  readonly pairingTicketIsLive: (ticket: {
    readonly ticketId: string;
    readonly ticketProof: string;
  }) => boolean;
  readonly approvedPairingDevice: RemoteGateway["approvedPairingDevice"];
  readonly pairedDeviceKeyFingerprint: RemoteGateway["pairedDeviceKeyFingerprint"];
  readonly admitIntroducedDevice: RemoteGateway["admitIntroducedDevice"];
  readonly endDeviceSessions: RemoteGateway["endDeviceSessions"];
}

interface RemoteCredentialInvalidationResult {
  readonly cancelHookFailures: number;
}

export function createRemoteGateway(options: RemoteGatewayOptions): RemoteGateway {
  // A1: gateway-owned admission gate. Checked synchronously before any
  // route/auth/product dispatch. stop() closes this first. The ref is shared
  // between the gateway closure and the services' gatewayFetch so both see
  // the same closed state.
  const admissionRef = { closed: false };
  // F1: shutdown command ID is rotated on each successful start() (new enabled
  // lifetime). It is stable across retries of one incomplete stop so a
  // crash/retry resumes the same receipt. After successful finalization, the
  // next start() generates a fresh ID so new sessions in the next lifetime are
  // invalidated, not skipped as "already-applied".
  const shutdownCommandIdRef = { value: options.uuid?.() ?? defaultRandomUUID() };
  // A2: one mutable, atomically-swapped generation. start() always binds the
  // exact generation's config + services so listener and policy/auth identity
  // cannot mismatch across restart.
  // The origins served now, read by the routes answer.
  const servedRef: { origins: () => ReadonlyArray<string> } = { origins: () => [] };
  let generation = buildGeneration(
    options,
    options.config,
    admissionRef,
    shutdownCommandIdRef,
    servedRef,
  );
  let listener: PrivateListener | undefined;
  // One admission budget for every listener of a generation.
  let admission: RemoteAdmissionPolicy | undefined;
  const routeListeners = new Map<string, PrivateListener>();
  const servedOrigins = (): ReadonlyArray<string> =>
    listener === undefined ? [] : [generation.identity.origin, ...routeListeners.keys()];
  servedRef.origins = servedOrigins;
  let proxySweep: ReturnType<typeof setInterval> | undefined;
  let state: RemoteGatewayState = "disabled";
  let errorCode: PrivateListenerFailureCode | undefined;
  let finalizationFailure: RemoteGatewayFinalizationFailure | undefined;

  const facts = (): RemoteGatewayFacts => ({
    state,
    origin: generation.identity.origin,
    routeOrigins: [...routeListeners.keys()],
    ...(listener?.facts().waiting === true ? { waiting: true as const } : {}),
    hostId: generation.identity.hostId,
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(finalizationFailure === undefined ? {} : { finalizationFailure }),
    admissionClosed: admissionRef.closed,
  });

  const start = async (): Promise<void> => {
    if (listener !== undefined) return;
    state = "disabled";
    errorCode = undefined;
    finalizationFailure = undefined;
    admissionRef.closed = false;
    try {
      const limits = generation.config.listener.admissionLimits;
      admission = createRemoteAdmissionPolicy(limits === undefined ? {} : { limits });
      listener = createListenerFor(generation.config.listener, generation.identity.origin);
      await listener.start();
      await startRoutes(generation.config.routes ?? []);
      // F1: rotate the shutdown command ID for this new enabled lifetime.
      // A retry of a failed stop keeps the old ID (start is not called between
      // retries); a new enabled lifetime gets a fresh ID so new sessions are
      // invalidated, not skipped as "already-applied".
      shutdownCommandIdRef.value = options.uuid?.() ?? defaultRandomUUID();
      state = "ready";
      const sweeping = generation.services;
      proxySweep = setInterval(() => {
        // Each sweep has its own guard: one that throws must not skip the other
        // this tick, and the next tick retries both.
        try {
          sweeping.sweepServerProxySessions();
        } catch {
          // Retried on the next tick.
        }
        try {
          sweeping.sweepAbandonedPairings();
        } catch {
          // Retried on the next tick.
        }
        try {
          sweeping.sweepExpiredRegistrations();
        } catch {
          // Retried on the next tick.
        }
      }, SERVER_PROXY_SWEEP_INTERVAL_MS);
      proxySweep.unref?.();
      // Persist the monotonic high-water mark now that the listener
      // is bound. Best-effort — a failure must not destabilize the ready
      // listener, and the durable observed timestamps remain the recovery
      // source across a restart.
      persistClockGuardSafely(generation.services);
    } catch (error) {
      listener = undefined;
      state = "failed";
      errorCode = classifyGatewayError(error);
      throw new RemoteGatewayError(errorCode);
    }
  };

  const createListenerFor = (config: PrivateListenerConfig, origin: string): PrivateListener =>
    createPrivateListener({
      config,
      fetch: generation.services.gatewayFetchFor(origin),
      pairingTicketIsLive: generation.services.pairingTicketIsLive,
      serve: options.serve,
      // The largest body any route takes is a relayed dev-server upload; every
      // other route keeps its own smaller budget in the route policy.
      maxRequestBodySize: REMOTE_SERVER_PROXY_RELAY_MAX_BODY_BYTES,
      ...(admission === undefined ? {} : { admission }),
    });

  // An address that will not bind is left unserved, never a reason to stop
  // serving the primary: the address may have gone between reading it and
  // binding it, and the next reread tries it again.
  const startRoutes = async (routes: ReadonlyArray<PrivateListenerConfig>): Promise<void> => {
    for (const config of routes) {
      const origin = listenerConfigOrigin(config);
      if (origin === generation.identity.origin || routeListeners.has(origin)) continue;
      let route: PrivateListener;
      try {
        route = createListenerFor(config, origin);
        await route.start();
      } catch {
        continue;
      }
      routeListeners.set(origin, route);
    }
  };

  const stopRoutes = async (keep: ReadonlySet<string>): Promise<void> => {
    // Deleting the entry being visited is safe while iterating a Map.
    for (const [origin, route] of routeListeners) {
      if (keep.has(origin)) continue;
      try {
        await route.stop();
        routeListeners.delete(origin);
      } catch {
        // Kept, so a later change or stop retries the unbind.
      }
    }
  };

  const setRoutes = async (routes: ReadonlyArray<PrivateListenerConfig>): Promise<void> => {
    if (listener === undefined || state !== "ready" || admissionRef.closed) return;
    await stopRoutes(new Set(routes.map(listenerConfigOrigin)));
    await startRoutes(routes);
  };

  const stop = async (): Promise<void> => {
    // Deterministic disable/finalization order:
    // 1. Stop admission — the gateway-owned gate closes synchronously so new
    //    requests are rejected before route/auth/product dispatch.
    // 2. Invalidate sessions — durable session invalidation commits so
    //    authenticated clients cannot resume after unbind.
    // 3. Cancel work — in-flight request streams are canceled via the
    //    registry so handlers observe the abort signal.
    // 4. Unbind — the listener socket closes only after admission, sessions,
    //    and work are finalized. A4: if invalidation or cancellation reports
    //    unresolved hook failures, the gateway enters a typed `failed` state
    //    with admission closed and the listener still bound so a retry can
    //    complete finalization.
    admissionRef.closed = true;
    if (proxySweep !== undefined) {
      clearInterval(proxySweep);
      proxySweep = undefined;
    }
    const outcome = executeFinalizationSequence(generation.services);
    if (outcome.failure !== undefined) {
      state = "failed";
      finalizationFailure = outcome.failure;
      throw new RemoteGatewayFinalizationError(outcome.failure);
    }
    // Persist the monotonic high-water mark after finalization
    // succeeds but before the socket unbinds, so the last observed time is
    // durable across a clean disable/restart.
    persistClockGuardSafely(generation.services);
    await stopRoutes(new Set());
    if (routeListeners.size > 0) {
      state = "failed";
      errorCode = "shutdown-failed";
      throw new RemoteGatewayError(errorCode);
    }
    const current = listener;
    // F2: retain the listener until unbind succeeds. If unbind rejects, the
    // listener handle is preserved so a retry can unbind. Setting
    // listener = undefined before awaiting would lose the handle and make
    // facts() lie about the bound state.
    if (current !== undefined) {
      try {
        await current.stop();
      } catch (error) {
        state = "failed";
        errorCode = classifyGatewayError(error);
        throw new RemoteGatewayError(errorCode);
      }
    }
    listener = undefined;
    admission?.reset();
    admission = undefined;
    state = "disabled";
    errorCode = undefined;
    finalizationFailure = undefined;
    // Admission remains closed after stop so any in-flight boundary fetch
    // still rejects. start() reopens admission.
  };

  const restart = async (nextConfig: RemoteGatewayConfig): Promise<void> => {
    // A2: rebuild the entire generation atomically. The new identity, services,
    // and config are swapped together so start() binds the exact new
    // generation. No Object.assign on readonly service/identity objects.
    await stop();
    generation = buildGeneration(
      options,
      nextConfig,
      admissionRef,
      shutdownCommandIdRef,
      servedRef,
    );
    await start();
  };

  return {
    facts,
    start,
    stop,
    restart,
    setRoutes,
    stopWaiting: async () => await listener?.stopWaiting(),
    listener: () => listener,
    localDeviceAdministration: () => generation.services.localDeviceAdministration,
    approvedPairingDevice: (ticket) => generation.services.approvedPairingDevice(ticket),
    pairedDeviceKeyFingerprint: (deviceId) =>
      generation.services.pairedDeviceKeyFingerprint(deviceId),
    admitIntroducedDevice: (input) => generation.services.admitIntroducedDevice(input),
    endDeviceSessions: (deviceIds, reasonCode) =>
      generation.services.endDeviceSessions(deviceIds, reasonCode),
  };
}

/**
 * Best-effort durable persist of the monotonic clock high-water mark. Wrapped
 * so a persistence failure never destabilizes the listener lifecycle; the
 * durable observed timestamps in the remote stores remain the recovery source.
 */
function persistClockGuardSafely(services: GatewayServices): void {
  try {
    services.persistClockGuard();
  } catch {
    // Ignore — the guard row is a best-effort optimization over the durable
    // observed timestamps already committed to the remote stores.
  }
}

/** How long a routes answer reuses the interfaces it last read. */
const ROUTES_REREAD_COOLDOWN_MS = 5_000;

function buildGeneration(
  options: RemoteGatewayOptions,
  config: RemoteGatewayConfig,
  admissionRef: { closed: boolean },
  shutdownCommandIdRef: { value: string },
  servedRef: { origins: () => ReadonlyArray<string> },
): GatewayGeneration {
  const identity = deriveIdentity(config, options.hostId);
  const services = assembleServices(
    options,
    config,
    identity,
    admissionRef,
    shutdownCommandIdRef,
    servedRef,
  );
  return { config, identity, services };
}

function assembleServices(
  options: RemoteGatewayOptions,
  config: RemoteGatewayConfig,
  identity: GatewayIdentity,
  admissionRef: { closed: boolean },
  shutdownCommandIdRef: { value: string },
  servedRef: { origins: () => ReadonlyArray<string> },
): GatewayServices {
  const uuid = options.uuid ?? (() => defaultRandomUUID());
  const wallClock = options.now ?? (() => Date.now());
  // Server-owned monotonic epoch guard. Every expiry decision in the
  // gateway reads `now`/`clock` from this bound, so a wall-clock rollback (NTP
  // step, manual change, DST/timezone misconfiguration, restart, or restored
  // snapshot) can never revive expired pairing tickets, sessions, devices,
  // challenges, or receipts. The bound is seeded from the persisted guard row
  // and the greatest observed timestamps already committed to the remote stores.
  const monotonicClock = new MonotonicRemoteClock({
    connection: options.connection,
    hostId: identity.hostId,
    wallClock,
    ...(options.monotonicSource === undefined ? {} : { monotonicSource: options.monotonicSource }),
  });
  const now = monotonicClock.now();
  // A6: single clock derivation — both `now` and `clock` derive from the one
  // monotonic bound, so there is no duplicate or divergent clock.
  const clock = monotonicClock.clock();
  const actorId = options.actorId ?? uuid();

  // Pairing device lifecycle service — the gateway owns this composition. It
  // is always constructed from the shared connection/journal so the protocol
  // service claims from the exact in-memory ticket store the gateway owns.
  // No caller-supplied lifecycle override exists on the production options
  // surface; the hostile-browser harness captures this instance through
  // a test-only module mock (vi.mock) absent from the gateway export surface.
  const lifecycle = new PairingDeviceLifecycleService({
    hostId: identity.hostId,
    journal: options.journal,
    connection: options.connection,
    now,
    uuid,
    ...(options.registrationLifetime === undefined
      ? {}
      : { registrationLifetime: options.registrationLifetime }),
  });

  // Protocol service — signed host hello, pairing, negotiation.
  const protocol = new RemoteProtocolService({
    hostId: identity.hostId,
    displayName: options.displayName,
    serverBuildVersion: options.serverBuildVersion,
    remoteOrigin: identity.origin,
    supportedProtocolRange: DEFAULT_SUPPORTED_PROTOCOL_RANGE,
    securityFloor: REMOTE_SECURITY_FLOOR,
    authenticationProtocolVersions: [REMOTE_AUTHENTICATION_PROTOCOL_VERSION],
    signing: options.signing,
    lifecycle,
    journal: options.journal,
    connection: options.connection,
    now,
    uuid,
  });

  // Proof service — challenge/session issuance + request proof verification.
  // resolveNegotiation is wired to the protocol service so session issuance
  // consumes the exact negotiation record.
  let routesReadAtMs = Number.NEGATIVE_INFINITY;
  const proof = new RemoteRequestProofService(options.connection, {
    now,
    resolveNegotiation: (input) => protocol.resolveNegotiation(input),
    ...(options.refusesDevice === undefined ? {} : { refusesDevice: options.refusesDevice }),
    // A device registered on the primary signs in and makes requests on any
    // address the host serves now.
    servedOrigins: () => ({ primary: identity.origin, origins: servedRef.origins() }),
  });

  // Request registry — process-scoped active request tracking.
  const registry = createRemoteRequestRegistry();

  // Proxy sessions — held in memory for this generation only, with their own
  // nonce store and budgets. Every session that ends closes its grants.
  const remoteServerGrants = options.remoteServerGrants;
  const proxySessions =
    remoteServerGrants === undefined
      ? undefined
      : new RemoteServerProxySessions({
          proofs: proof,
          now,
          uuid,
          onSessionEnded: (ended) => {
            remoteServerGrants.closeSession(ended.sessionIdDigest, ended.reason);
            // A forward lives no longer than the proxy session it was opened under.
            options.remotePortForwards?.closeSession(ended.sessionIdDigest);
          },
          holdsOpenSockets: (sessionIdDigest) =>
            remoteServerGrants.holdsOpenSockets(sessionIdDigest) ||
            options.remotePortForwards?.holdsOpenConnections(sessionIdDigest) === true,
        });

  // A device that lost its standing in a past run (a revoke that committed
  // just before the host stopped, ahead of its clear) keeps no push
  // registration. A failure here does not keep remote access off: the store
  // removes a token before it journals the clear, and the next enable tries
  // again.
  const pushTokenStore = options.pushTokenStore;
  if (pushTokenStore !== undefined) {
    const standing = readDeviceRegistrations(options.connection).filter(
      (device) => device.state === "active",
    );
    try {
      pushTokenStore.clearWithoutStanding({
        hasStanding: (registeredHostId, deviceId) =>
          standing.some(
            (device) =>
              String(device.host_id) === registeredHostId && String(device.device_id) === deviceId,
          ),
        now: clock(),
      });
    } catch {
      // Left for the next enable to retry.
    }
  }

  // Credential lifecycle service — sign-out/rotate/revoke with session
  // invalidation. The onSessionsInvalidated callback cancels matching
  // in-flight work via the registry and clears the push registration of a
  // device that signed out or lost its standing.
  const credentialLifecycle = new RemoteCredentialLifecycleService({
    connection: options.connection,
    journal: options.journal,
    actorId,
    uuid,
    clock,
    ...(options.onHostIdentityRotated === undefined
      ? {}
      : { onHostKeyRecovered: options.onHostIdentityRotated }),
    onSessionsInvalidated: (input) => {
      let canceled = 0;
      let cancelHookFailures = 0;
      // A device that loses its standing, rotates, or signs out loses its proxy
      // sessions too, and with them its grants, before this hook returns.
      const proxyEnd = proxySessionEndReasonForCredentialChange(input.reasonCode);
      for (const deviceId of input.deviceIds) {
        try {
          proxySessions?.endDevice(deviceId, proxyEnd);
        } catch {
          cancelHookFailures += 1;
        }
      }
      for (const deviceId of input.deviceIds) {
        const result = registry.cancelByDevice({ hostId: input.hostId, deviceId });
        canceled += result.canceled;
        cancelHookFailures += result.cancelHookFailures;
      }
      const pushClearReason = pushRegistrationClearReasonFor(input.reasonCode);
      // A device that lost its standing (not one that rotated a key) takes its
      // new-device alert with it. A browser that signs out stays paired, so its
      // alert stays until a local window dismisses it or removes the device.
      if (pushClearReason !== undefined && input.reasonCode !== "signed-out") {
        for (const deviceId of input.deviceIds) {
          try {
            options.onDeviceRemoved?.(String(deviceId));
          } catch {
            cancelHookFailures += 1;
          }
        }
      }
      if (
        input.reasonCode === "credential-rotated" ||
        input.reasonCode === "credentials-rotated-all"
      ) {
        for (const deviceId of input.deviceIds) {
          try {
            options.onDeviceKeyRotated?.(String(deviceId));
          } catch {
            cancelHookFailures += 1;
          }
        }
      }
      if (pushTokenStore !== undefined && pushClearReason !== undefined) {
        for (const deviceId of input.deviceIds) {
          try {
            options.onBeforeClearLiveStatus?.({ hostId: options.hostId, deviceId });
          } catch {
            // Best-effort live-status end never prevents token deletion.
          }
          try {
            pushTokenStore.clear({
              hostId: input.hostId,
              deviceId,
              reason: pushClearReason,
              now: clock(),
            });
          } catch {
            cancelHookFailures += 1;
          }
        }
      }
      return { canceled, cancelHookFailures };
    },
  });

  // A device's approval record is written once, with its registration, and
  // never changes, so the answer is kept: the audit table has no device index
  // and this is asked on every product request.
  const approvals = new Map<string, boolean>();
  const approvedByPerson = (deviceId: string): boolean => {
    const known = approvals.get(deviceId);
    if (known !== undefined) return known;
    const approved = readDeviceApprovedByPerson(options.connection, deviceId);
    approvals.set(deviceId, approved);
    return approved;
  };
  // An owner device this host honors is its person too. That standing is the
  // host's answer now, never a kept one: removing the owner, unticking Owners
  // or requiring an unlock of it ends it at the next request.
  const deviceAdmittedBy = (deviceId: string): "host-person" | "hub-roster" =>
    approvedByPerson(deviceId) || options.ownerDeviceActsAsPerson?.(deviceId) === true
      ? "host-person"
      : "hub-roster";
  // A device's level and the pause are read on every request too, and change
  // only through this generation's administration port below, which writes
  // the journal first and then this answer, so the next request sees it.
  const accessLevels = new Map<string, DeviceAccessLevel>();
  const deviceAccessLevel = (deviceId: string): DeviceAccessLevel => {
    const known = accessLevels.get(deviceId);
    if (known !== undefined) return known;
    const level = readDeviceAccessLevel(options.connection, deviceId);
    accessLevels.set(deviceId, level);
    return level;
  };
  let paused: boolean | undefined;
  /**
   * The pause epoch an outside agent's in-flight work binds to: a committed
   * pause aborts the current signal and a fresh one is handed to calls that
   * arrive after it. Loopback MCP traffic never binds to it.
   */
  let outsideAgentAccess = new AbortController();
  const remoteAccessPaused = (): boolean => {
    paused ??= readRemoteAccessPaused(options.connection);
    return paused;
  };
  /**
   * Ends devices' in-flight requests, streams and proxy sessions, so each asks
   * again under the host's new answer. Only the request that made the change
   * is left to finish its reply: the asking device's other work ends with the
   * rest, and its next request meets the new answer.
   */
  const cancelDeviceWork = (
    deviceIds: ReadonlyArray<string>,
    askingRequest: AbortSignal | undefined,
  ): void => {
    for (const deviceId of deviceIds) {
      registry.cancelByDevice({
        hostId: identity.hostId,
        deviceId,
        ...(askingRequest === undefined ? {} : { exceptRequest: askingRequest }),
      });
      proxySessions?.endDevice(deviceId, "proxy-session-ended");
    }
  };

  const localDeviceAdministration: LocalDeviceAdministrationPort = {
    createPairingTicket: (input) => lifecycle.createTicket(input),
    listPendingPairings: () => lifecycle.listPendingClaims(),
    // A level belongs to a device the person paired here. An owner device has
    // none to show or set: it acts as the person or under the hub's rules.
    deviceAccessLevel: (deviceId) =>
      approvedByPerson(deviceId) ? deviceAccessLevel(deviceId) : undefined,
    setDeviceAccessLevel: (input) => {
      const changed = lifecycle.setAccessLevel({
        deviceId: input.deviceId,
        accessLevel: input.accessLevel,
        actor: input.actor,
      });
      accessLevels.set(input.deviceId, changed.accessLevel);
      if (changed.previousLevel !== changed.accessLevel) {
        cancelDeviceWork([input.deviceId], input.askingRequest);
      }
      return changed;
    },
    remoteAccessPaused,
    setRemoteAccessPaused: (input) => {
      paused = lifecycle.setRemoteAccessPaused({ paused: input.paused, actor: input.actor });
      options.onRemoteAccessPauseChanged?.(paused);
      if (paused) {
        outsideAgentAccess.abort();
        outsideAgentAccess = new AbortController();
        cancelDeviceWork(
          readDeviceRegistrations(options.connection)
            .filter((device) => device.state === "active")
            .map((device) => String(device.device_id)),
          input.askingRequest,
        );
      }
      return paused;
    },
    approvePairing: (input) => {
      const approved = lifecycle.approveTicket(input);
      if (approved.firstApproval) {
        options.onDevicePaired?.({
          deviceId: String(approved.device.deviceId),
          name: approved.device.deviceLabel,
          deviceKeyFingerprint: approved.device.deviceKeyFingerprint,
          ...(approved.privateAddress === undefined
            ? {}
            : { privateAddress: approved.privateAddress }),
        });
      }
      return approved;
    },
    denyPairing: (input) => lifecycle.denyTicket(input),
    listDevices: () => lifecycle.listDevices(),
    renameDevice: (input) => lifecycle.renameDevice(input),
    revokeDevice: (input) =>
      credentialLifecycle.revokeDevice({
        commandId: uuid(),
        hostId: identity.hostId,
        deviceId: input.deviceId,
        reasonCode: "local-device-revoked",
        ...(input.actor === undefined ? {} : { actor: input.actor }),
      }),
    revokeAll: (input) =>
      credentialLifecycle.revokeAll({
        commandId: uuid(),
        hostId: identity.hostId,
        reasonCode:
          input?.exceptDeviceId === undefined
            ? "local-all-devices-revoked"
            : "other-devices-signed-out",
        ...(input?.actor === undefined ? {} : { actor: input.actor }),
        ...(input?.exceptDeviceId === undefined ? {} : { exceptDeviceId: input.exceptDeviceId }),
      }),
    reconcileExpired: () =>
      credentialLifecycle.reconcileExpired({
        commandId: uuid(),
        hostId: identity.hostId,
      }),
  };

  // Session revalidation port — re-reads authoritative session state before
  // dispatch to close the verify-vs-revoke TOCTOU.
  const sessionRevalidation = {
    isSessionActive: (sessionId: string) => proof.describeSession(sessionId) !== undefined,
  };

  // Credential self-service port — adapts the lifecycle service to the
  // HTTP authentication self-service route handler.
  const credentialSelfService: RemoteCredentialSelfServicePort = {
    readOwnDevice: (input) =>
      credentialLifecycle.readOwnDeviceMetadata({
        hostId: input.hostId,
        deviceId: input.deviceId,
        credentialGeneration: input.credentialGeneration,
        ...(input.sessionIdleExpiresAt === undefined
          ? {}
          : { sessionIdleExpiresAt: input.sessionIdleExpiresAt }),
        ...(input.sessionAbsoluteExpiresAt === undefined
          ? {}
          : { sessionAbsoluteExpiresAt: input.sessionAbsoluteExpiresAt }),
      }) as ReturnType<NonNullable<RemoteCredentialSelfServicePort["readOwnDevice"]>>,
    signOut: (input) =>
      credentialLifecycle.signOut({
        commandId: input.commandId,
        hostId: input.hostId,
        deviceId: input.deviceId,
        sessionIdDigest: input.sessionIdDigest,
      }),
    selfRotateDevice: (input) =>
      credentialLifecycle.selfRotateDevice({
        commandId: input.commandId,
        hostId: input.hostId,
        deviceId: input.deviceId,
        credentialGeneration: input.credentialGeneration,
        newDeviceKeyFingerprint: input.newDeviceKeyFingerprint,
        newDevicePublicKey: input.newDevicePublicKey,
        newKeyProof: input.newKeyProof,
      }),
    selfRevokeDevice: (input) =>
      credentialLifecycle.selfRevokeDevice({
        commandId: input.commandId,
        hostId: input.hostId,
        deviceId: input.deviceId,
      }),
  };

  // HTTP authentication — pre-auth challenge/session + authenticated
  // self-service and product dispatch.
  const auth: RemoteHttpAuthentication = createRemoteHttpAuthentication({
    proofService: proof,
    signNegotiationMetadata: (payload) =>
      // The host signing port signs negotiation metadata so the client can
      // verify the session response came from the same host identity.
      options.signing.signHostPayload(payload),
    credentialSelfService,
    ...(pushTokenStore === undefined ? {} : { pushTokenStore }),
    ...(options.pushAudience === undefined ? {} : { pushAudience: options.pushAudience }),
    ...(options.pushStatus === undefined ? {} : { pushStatus: options.pushStatus }),
    ...(options.pushThreadRoute ? { pushThreadRoute: options.pushThreadRoute } : {}),
    ...(options.sendPushTest === undefined ? {} : { sendPushTest: options.sendPushTest }),
    readPushViewIds: () =>
      new Set(
        readShellSettings(options.connection)?.settings.mobileThreadViews?.filters.flatMap(
          ({ id }) => (id === undefined ? [] : [id]),
        ),
      ),
    readRecentPushDeliveries: ({ hostId, deviceId }) =>
      readRecentPushDeliveries(options.connection, {
        hostId: String(hostId),
        deviceId,
        now: clock(),
      }),
    ...(options.onPushTokenPreferencesChanged === undefined
      ? {}
      : { onPushTokenPreferencesChanged: options.onPushTokenPreferencesChanged }),
    ...(options.onLiveStatusTokenChanged === undefined
      ? {}
      : { onLiveStatusTokenChanged: options.onLiveStatusTokenChanged }),
    ...(options.resolveLiveStatusDelivery === undefined
      ? {}
      : { resolveLiveStatusDelivery: options.resolveLiveStatusDelivery }),
    ...(options.onLiveStatusActivityTokenDropped === undefined
      ? {}
      : { onLiveStatusActivityTokenDropped: options.onLiveStatusActivityTokenDropped }),
    requestRegistry: registry as RemoteRequestRegistryPort,
    sessionRevalidation,
    sessionNow: now,
    deviceAdmittedBy,
    deviceAccessLevel,
    pairedDeviceKeyFingerprint: (deviceId) =>
      lifecycle.listDevices().find((device) => device.deviceId === deviceId)?.deviceKeyFingerprint,
    ...(options.relayAddressFor === undefined ? {} : { relayAddressFor: options.relayAddressFor }),
    servedOrigins: async () => {
      // A device asks on every sign-in; reading the interfaces at most once
      // every 5 seconds keeps a burst of asks from rereading them each time.
      const at = now();
      if (at - routesReadAtMs >= ROUTES_REREAD_COOLDOWN_MS) {
        routesReadAtMs = at;
        try {
          await options.refreshRoutes?.();
        } catch {
          // The origins already served still answer.
        }
      }
      return servedRef.origins();
    },
    remoteAccessPaused,
    ...(options.productDispatch === undefined ? {} : { productDispatch: options.productDispatch }),
    ...(proxySessions === undefined || remoteServerGrants === undefined
      ? {}
      : {
          serverProxy: {
            sessions: proxySessions,
            grants: remoteServerGrants,
            ...(options.remotePortForwards === undefined
              ? {}
              : { forwards: options.remotePortForwards }),
          },
        }),
  });

  // Route handler — facts-aware so protocol routes receive the trusted
  // source class from the accepted socket.
  // The server-owned time posture gates trust issuance. When the
  // wall clock rolls back beyond tolerance, is malformed, or jumps implausibly
  // forward, `recovery-required` is surfaced and every trust-issuing route
  // fails closed instead of issuing pairing tickets, challenges, or sessions
  // against an unsafe clock frozen at the high-water mark.
  const clockPosture = (): RemoteTimePostureV1 => monotonicClock.posture();

  // Route policy — exact origin from the listener that received the request,
  // so policy identity matches listener identity. Each served address has its
  // own policy and refuses a request naming another origin, even one this
  // host also serves.
  const routeHandlerFor = (origin: string) =>
    createRemoteRouteHandler({
      policy: createRemoteRoutePolicy({
        origin,
        ...(options.hubWebOrigin === undefined ? {} : { hubWebOrigin: options.hubWebOrigin }),
        ...(options.spokeWebOrigins === undefined
          ? {}
          : { spokeWebOrigins: options.spokeWebOrigins }),
      }),
      webAssets: options.webAssets,
      preAuth: async (request, route, facts) =>
        route.id === REMOTE_CANVAS_DESIGN_PAGE_ROUTE_ID
          ? options.designPage?.(request)
          : HUB_LINK_ROUTE_IDS.has(route.id)
            ? options.hubLink?.(request, facts)
            : AGENT_ACCESS_ROUTE_IDS.has(route.id)
              ? // A pause leaves nothing remote but the person's own computers'
                // hub links, so an outside agent's claim and calls are refused
                // too; its grant is kept for when access resumes.
                remoteAccessPaused() || facts?.agentAccessPauseSignal?.aborted === true
                ? remoteAccessPausedResponse()
                : options.agentAccess?.(request, facts, facts?.agentAccessPauseSignal)
              : handlePreAuthRoute(request, route, facts, protocol, auth, clockPosture),
      authenticatedProduct: async (request, route, facts) =>
        handleAuthenticatedRoute(request, route, facts, auth),
      hasServerProxySession: (request) => auth.hasServerProxySession(request),
      serverProxy: async (request, route, facts) =>
        facts === undefined
          ? protocolReject(403)
          : auth.handleServerProxy(request, remoteTransportFacts(facts), route),
    });
  const routeHandlers = new Map<string, ReturnType<typeof routeHandlerFor>>();

  // Gateway fetch — the only fetch a listener ever calls. It checks the
  // admission gate synchronously and adapts transport facts.
  const gatewayFetchFor = (origin: string) => {
    let routeHandler = routeHandlers.get(origin);
    if (routeHandler === undefined) {
      routeHandler = routeHandlerFor(origin);
      routeHandlers.set(origin, routeHandler);
    }
    const handler = routeHandler;
    return (request: Request, transportFacts?: RequestTransportFacts): Promise<Response> =>
      gatewayFetch(handler, request, transportFacts);
  };
  const gatewayFetch = async (
    routeHandler: ReturnType<typeof routeHandlerFor>,
    request: Request,
    transportFacts?: RequestTransportFacts,
  ): Promise<Response> => {
    if (admissionRef.closed) {
      return admissionClosedResponse();
    }
    // A7: undefined transport facts fail closed before protocol/auth dispatch.
    // Do not fabricate an empty sourceKey and rely on downstream behavior.
    if (transportFacts === undefined) {
      return factsMissingResponse();
    }
    const routeFacts: RemoteRouteFacts = {
      sourceClass: transportFacts.sourceClass,
      sourceKey: transportFacts.sourceKey,
      // The policy can await the upload before dispatch. A resumed listener
      // must still refuse a request whose original access period ended.
      agentAccessPauseSignal: remoteAccessPaused()
        ? AbortSignal.abort()
        : outsideAgentAccess.signal,
      ...(transportFacts.relayed === true ? { relayed: true } : {}),
      ...(transportFacts.relayedDeviceFingerprint === undefined
        ? {}
        : { relayedDeviceFingerprint: transportFacts.relayedDeviceFingerprint }),
      ...(transportFacts.privateAddress === undefined
        ? {}
        : { privateAddress: transportFacts.privateAddress }),
    };
    try {
      const response = await routeHandler(request, routeFacts);
      if (
        request.method === "GET" &&
        new URL(request.url).pathname === "/api/remote/hello" &&
        response.status === 200 &&
        options.listenerKeyTransition !== undefined
      ) {
        const transition = options.listenerKeyTransition();
        // A transition is signed for the primary origin and announced on
        // every served origin's hello; the device checks it against the
        // primary origin it paired on.
        response.headers.set(
          "x-octant-listener-transition",
          transition?.origin === identity.origin
            ? Buffer.from(JSON.stringify(transition)).toString("base64url")
            : "none",
        );
      }
      return response;
    } finally {
      // Durably persist any monotonic advance observed while handling
      // this request (outside the handler's own transaction, which has already
      // committed). This keeps an expiry-boundary advance from being lost on a
      // crash before a clean stop. Best-effort — a persistence failure must not
      // change the response the client already received.
      try {
        monotonicClock.persistIfAdvanced();
      } catch {
        // Ignore — the guard row is a best-effort optimization over the durable
        // observed timestamps already committed to the remote stores.
      }
    }
  };

  // F1: shutdown command ID is read from a mutable ref that is rotated on
  // each successful start(). This ensures a retry of a failed stop reuses the
  // same ID (resumes the same receipt), while a new enabled lifetime gets a
  // fresh ID so new sessions are invalidated, not skipped as "already-applied".
  // The finalization sequence (admission → sessions → work → unbind) is
  // executed by `executeFinalizationSequence` from the internal
  // `remoteGatewayFinalization` module. The finalizers below are always
  // assembled from real collaborators — no bypass path exists.
  return {
    gatewayFetchFor,
    localDeviceAdministration,
    stopAdmission: () => {
      // Clear ephemeral protocol state (nonces/negotiations). The admission
      // gate is closed before this is called.
      protocol.clearEphemeralState();
    },
    invalidateSessions: () => {
      // Proxy sessions end first: a listener that stops serving ends every
      // grant whether or not a product session was open.
      proxySessions?.endAll("listener-disabled");
      const receipt = credentialLifecycle.invalidateAllSessions({
        commandId: shutdownCommandIdRef.value,
        hostId: identity.hostId,
        reasonCode: "listener-disabled",
      });
      return {
        cancelHookFailures: receipt.cancellation?.cancelHookFailures ?? 0,
      };
    },
    cancelWork: () => registry.cancelAll(),
    persistClockGuard: () => monotonicClock.persist(),
    sweepServerProxySessions: () => proxySessions?.sweepExpired(),
    sweepAbandonedPairings: () =>
      lifecycle.removeApprovalsWithoutKeyStep((deviceId) => {
        credentialLifecycle.revokeDevice({
          commandId: uuid(),
          hostId: identity.hostId,
          deviceId,
          reasonCode: "pairing-abandoned",
        });
      }),
    // Requests are refused at the deadline, but a product stream admitted
    // before it stays open until something ends it: a deadline that passes
    // with no request, or one a shorter length moved closer, would otherwise
    // keep streaming to the device. Reconciled only when a device is due, so
    // an idle tick journals no receipt.
    sweepExpiredRegistrations: () => {
      const nowMs = Date.parse(clock());
      const due = readDeviceRegistrations(options.connection).some(
        (device) =>
          String(device.host_id) === String(identity.hostId) &&
          device.state === "active" &&
          Date.parse(device.expires_at) <= nowMs,
      );
      if (due) localDeviceAdministration.reconcileExpired();
    },
    pairingTicketIsLive: (ticket) => lifecycle.isLiveTicket(ticket),
    approvedPairingDevice: (ticket) => {
      const status = lifecycle.ticketStatus(ticket);
      return status.status === "approved" ? String(status.deviceId) : undefined;
    },
    pairedDeviceKeyFingerprint: (deviceId) =>
      lifecycle.listDevices().find((device) => device.deviceId === deviceId)?.deviceKeyFingerprint,
    admitIntroducedDevice: (input) => lifecycle.admitIntroducedDevice(input),
    endDeviceSessions: (deviceIds, reasonCode) => {
      for (const deviceId of deviceIds) {
        const ended = credentialLifecycle.endDeviceSessions({
          commandId: uuid(),
          hostId: identity.hostId,
          deviceId,
          reasonCode,
        });
        // A device with no product session open is skipped there, so the
        // invalidation hook never ran for it; a server proxy session it holds
        // without one must end too, or its grants outlive the change.
        if (ended === undefined) {
          proxySessions?.endDevice(deviceId, proxySessionEndReasonForCredentialChange(reasonCode));
        }
      }
    },
  };
}

/**
 * Handle a pre-auth route: protocol (hello/pairing/negotiate) or auth
 * (challenge/session). Protocol routes require the trusted source class
 * from the transport facts; auth routes delegate to the HTTP authentication
 * handler.
 */
async function handlePreAuthRoute(
  request: Request,
  route: RemoteRouteDefinition,
  facts: RemoteRouteFacts | undefined,
  protocol: RemoteProtocolService,
  auth: RemoteHttpAuthentication,
  clockPosture: () => RemoteTimePostureV1,
): Promise<Response | undefined> {
  // Fail closed on trust issuance while clock recovery is required.
  // Pairing claims, negotiation, challenges, and session issuance all mint new
  // real-time authority; an unsafe clock (rollback beyond tolerance, malformed,
  // or an implausible forward jump) must not extend their lifetime against the
  // frozen high-water mark. Read-only routes (hello, pairing status) are not
  // gated. The posture is checked before the request body is consumed so no
  // protocol state mutates while recovery is required.
  if (TRUST_ISSUING_PRE_AUTH_ROUTE_IDS.has(route.id)) {
    const posture = clockPosture();
    if (posture.posture === "recovery-required") {
      return clockRecoveryRejectResponse();
    }
  }
  try {
    if (route.id === REMOTE_PROTOCOL_ROUTE_IDS.hello) {
      const helloRequest = readHostHelloRequest(request);
      if (helloRequest === undefined) return protocolReject(400);
      return Response.json(protocol.issueHostHello(helloRequest, new URL(request.url).origin), {
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    if (route.id === REMOTE_PROTOCOL_ROUTE_IDS.pairing) {
      if (facts === undefined) return protocolReject(403);
      const body = await readBoundedProtocolBody(request);
      const result = protocol.claimPairing({
        sourceClass: facts.sourceClass,
        request: body,
        ...(facts.privateAddress === undefined ? {} : { privateAddress: facts.privateAddress }),
      });
      return Response.json(pairingClaimToJson(result), {
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    if (route.id === REMOTE_PROTOCOL_ROUTE_IDS.pairingStatus) {
      const body = await readBoundedProtocolBody(request);
      const result = protocol.pairingStatus(body);
      return Response.json(result, {
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    if (route.id === REMOTE_PROTOCOL_ROUTE_IDS.negotiate) {
      if (facts === undefined) return protocolReject(403);
      const body = await readBoundedProtocolBody(request);
      const result = protocol.negotiate({
        sourceClass: facts.sourceClass,
        request: body,
        // The route policy has already held the request to its listener's origin.
        arrivedOrigin: new URL(request.url).origin,
      });
      return Response.json(result, {
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
  } catch (error) {
    // A5: translate RemoteProtocolError to a typed rejection response so
    // malformed/oversize inputs fail before protocol mutation with a
    // proper status code, not a generic 503 from the route handler catch.
    if (error instanceof RemoteProtocolError) {
      return protocolReject(
        error.category === "unavailable" ? 503 : error.category === "invalid" ? 400 : 401,
      );
    }
    throw error;
  }
  // Auth challenge/session routes — delegate to HTTP authentication.
  // A7: facts are always defined here because gatewayFetch rejects undefined
  // facts before dispatch. But handlePreAuthRoute may be called directly in
  // tests; fail closed if facts are missing.
  if (facts === undefined) return protocolReject(403);
  return auth.handlePreAuthRoute(request, route, remoteTransportFacts(facts));
}

/**
 * Handle an authenticated route: self-service (sign-out/rotate/revoke) or
 * product dispatch. Delegates to the HTTP authentication handler which
 * verifies the session cookie + per-request proof before dispatch.
 */
async function handleAuthenticatedRoute(
  request: Request,
  route: RemoteRouteDefinition,
  facts: RemoteRouteFacts | undefined,
  auth: RemoteHttpAuthentication,
): Promise<Response> {
  // A7: fail closed if facts are missing.
  if (facts === undefined) return protocolReject(403);
  return auth.handleAuthenticated(request, remoteTransportFacts(facts), route);
}

function remoteTransportFacts(facts: RemoteRouteFacts): RequestTransportFacts {
  return {
    listenerTrust: "remote",
    sourceClass: facts.sourceClass,
    sourceKey: facts.sourceKey,
    // A relayed request names the device whose tunnel carried it; anything
    // else that came through a relay fails closed in the device-binding check.
    ...(facts.relayed === true
      ? { relayedDeviceFingerprint: facts.relayedDeviceFingerprint ?? "" }
      : {}),
  };
}

function deriveIdentity(config: RemoteGatewayConfig, hostId: StableHostId): GatewayIdentity {
  return { origin: listenerConfigOrigin(config.listener), hostId };
}

function listenerConfigOrigin(config: PrivateListenerConfig): string {
  return (
    config.origin ??
    `https://${config.hostname.includes(":") ? `[${config.hostname}]` : config.hostname}${config.port === 443 ? "" : `:${config.port}`}`
  );
}

function classifyGatewayError(error: unknown): PrivateListenerFailureCode {
  if (error instanceof RemoteGatewayError) return error.code;
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    isPrivateListenerFailureCodeString(error.code)
  ) {
    return error.code as PrivateListenerFailureCode;
  }
  return "bind-failed";
}

function isPrivateListenerFailureCodeString(value: string): boolean {
  return (
    value === "invalid-bind" ||
    value === "invalid-origin" ||
    value === "invalid-tls" ||
    value === "tls-key-exposed" ||
    value === "occupied-port" ||
    value === "interface-unavailable" ||
    value === "cancelled" ||
    value === "shutdown-failed" ||
    value === "bind-failed"
  );
}

/**
 * A5: bounded pre-auth body reader with cancellation. Reads at most
 * PROTOCOL_BODY_MAX_BYTES, cancels the stream on oversize/malformed input,
 * and throws a typed RemoteProtocolError before any protocol mutation.
 */
async function readBoundedProtocolBody(request: Request): Promise<unknown> {
  if (request.body === null) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done || next.value === undefined) break;
      total += next.value.byteLength;
      if (total > PROTOCOL_BODY_MAX_BYTES) {
        await reader.cancel();
        throw new RemoteProtocolError("invalid", "Remote protocol request body is too large.");
      }
      chunks.push(next.value);
    }
  } catch (error) {
    if (error instanceof RemoteProtocolError) throw error;
    await reader.cancel().catch(() => undefined);
    throw new RemoteProtocolError("invalid", "Remote protocol request body is invalid.");
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(body);
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new RemoteProtocolError("invalid", "Remote protocol request body is malformed.");
  }
}

function admissionClosedResponse(): Response {
  return Response.json(
    {
      product: "Octant",
      status: "rejected",
      category: "unavailable",
      message: "Remote gateway admission is closed.",
    },
    {
      status: 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        vary: "Origin",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

function factsMissingResponse(): Response {
  return Response.json(
    {
      product: "Octant",
      status: "rejected",
      category: "unauthorized",
      message: "Remote request transport facts are missing.",
    },
    {
      status: 403,
      headers: {
        "content-type": "application/json; charset=utf-8",
        vary: "Origin",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

/**
 * Trust issuance is paused because the server-owned time posture is
 * `recovery-required`. The response is a typed 503 so clients back off and the
 * host operator can resolve the unsafe clock before new authority is minted.
 */
function clockRecoveryRejectResponse(): Response {
  return Response.json(
    {
      product: "Octant",
      status: "rejected",
      category: "unavailable",
      reasonCode: "clock-recovery-required",
      message: "Remote trust issuance is paused while host clock recovery is required.",
    },
    {
      status: 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        vary: "Origin",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

/**
 * The hello route's whole query: nothing, or exactly one `clientNonce` that is
 * plain base64url. Anything else is refused rather than ignored: a client
 * whose nonce was dropped would otherwise get a hello that answers none.
 */
function readHostHelloRequest(
  request: Request,
): { readonly clientNonce?: string | undefined } | undefined {
  const url = new URL(request.url);
  if (url.search === "") return {};
  const entries = [...url.searchParams];
  const only = entries[0];
  if (entries.length !== 1 || only === undefined) return undefined;
  const [name, value] = only;
  if (name !== HOST_HELLO_CLIENT_NONCE_PARAMETER) return undefined;
  if (!Schema.is(HostHelloClientNonce)(value)) return undefined;
  return { clientNonce: value };
}

function protocolReject(status: number, reasonCode?: "expired" | "revoked"): Response {
  return Response.json(
    {
      product: "Octant",
      status: "rejected",
      category: "unauthorized",
      ...(reasonCode === undefined ? {} : { reasonCode }),
      message: "Remote protocol request rejected.",
    },
    {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        vary: "Origin",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

function pairingClaimToJson(result: PairingClaimResult): unknown {
  return {
    kind: result.kind,
    ticketId: result.ticketId,
    hostId: result.hostId,
    deviceLabel: result.deviceLabel,
    deviceKeyFingerprint: result.deviceKeyFingerprint,
    origin: result.origin,
    sourceClass: result.sourceClass,
    comparisonCode: result.comparisonCode,
    claimedAt: result.claimedAt,
    expiresAt: result.expiresAt,
  };
}

export {
  REMOTE_AUTHENTICATION_ONLY_CAPABILITY_VECTOR,
  REMOTE_AUTHENTICATION_ONLY_CAPABILITY_DIGEST,
  REMOTE_AUTH_ROUTE_IDS,
};
