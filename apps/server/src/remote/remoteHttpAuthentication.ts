import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { permitsPush, type PushAudience } from "../push/pushAudience";
import { createHash } from "node:crypto";
import type {
  ObserveForwardedServer,
  RemotePortForwardAsker,
  RemotePortForwardService,
} from "./remotePortForwardService";
import {
  decodeRemotePortForwardCloseRequest,
  decodeRemotePortForwardRequest,
  encodeRemotePortForwardCloseResult,
  encodeRemotePortForwardListResult,
  encodeRemotePortForwardResult,
} from "@octant/contracts";
import {
  REMOTE_ACCESS_PAUSED_REASON,
  type DeviceAccessLevel,
  type RemoteClientPrincipal,
  type StableHostId,
} from "@octant/contracts/remote-access";
import {
  decodeRemoteChallengeRequestV1,
  decodeRemoteKeyRotationRequestV1,
  decodeRemoteOwnDeviceMetadataV1,
  decodeRemoteSelfServiceEmptyBodyV1,
  decodeRemoteSelfServiceReceiptV1,
  decodeRemoteSessionRequestV1,
  decodeRemoteSessionResponseV1,
  decodeRemoteRequestProofV1,
  type RemoteChallengeRequestV1,
  type RemoteRequestProofV1,
  type RemoteSessionRequestV1,
} from "@octant/contracts/remote-request-proof";
import {
  decodeRemoteLiveStatusTokenClearV1,
  decodeRemoteLiveStatusTokenReceiptV1,
  decodeRemoteLiveStatusTokenRegistrationV1,
  decodeRemotePushDeliveryListV1,
  decodeRemotePushStatusV1,
  decodeRemotePushTokenClearV1,
  decodeRemotePushTokenReceiptV1,
  decodeRemotePushTokenRegistrationV2,
  decodeRemotePushViewProfilesUpdate,
  decodeRemotePushTaskFollowUpdate,
  type ThreadRoute,
  type RemotePushDeliveryItemV1,
  type RemotePushTestResultV1,
  type RemoteLiveStatusDelivery,
  type RemotePushPlatform,
  type RemotePushStatusV1,
  decodeRemoteServerGrantRequest,
  encodeRemoteServerGrantResult,
  encodeRemoteServerProxyRefusal,
  type RemoteServerGrantRequest,
  type RemoteServerGrantSource,
  type RemoteServerProxyRefusalReason,
  RELAYED_ADMIN_REFUSED,
  type RemoteRelayAddressAnswer,
} from "@octant/contracts";
import type { RemoteAuthenticatedRequestResultV1 } from "@octant/contracts/remote-request-proof";
import { buildRemoteSessionMetadataPayload, canonicalizeRemotePathQuery } from "@octant/domain";
import {
  AGENT_ACCESS_ORIGIN,
  isAgentGrantSession,
  principalAccessLevel,
  principalActsAsHostPerson,
  principalIsHubIntroduced,
} from "../clientPrincipal";
import {
  RemoteRequestProofError,
  type RemoteRequestProofService,
  type RemoteSessionFacts,
} from "../remoteRequestProofService";
import { routeAcceptsAttachmentType, type RemoteRouteDefinition } from "../remoteRoutePolicy";
import type { PushNotificationTokenStore } from "./pushNotificationTokenStore";
import { withAdmissionRelease } from "./remoteAdmissionPolicy";
import type {
  RemoteServerGrantOpening,
  RemoteServerRelayOutcome,
  RemoteServerUpgradeOutcome,
  RemoteThreadServerObservation,
} from "./remoteServerGrantService";
import {
  REMOTE_SERVER_PROXY_PATH,
  REMOTE_SERVER_PROXY_SESSION_COOKIE,
  digestRemoteServerProxySessionId,
  type RemoteServerProxySessions,
} from "./remoteServerProxySessions";

export const REMOTE_SESSION_COOKIE = "__Secure-octant-remote-session";

export const REMOTE_AUTH_ROUTE_IDS = {
  challenge: "remote-auth-challenge",
  session: "remote-auth-session",
  device: "remote-auth-device",
  signOut: "remote-auth-sign-out",
  rotateKey: "remote-auth-rotate-key",
  revokeSelf: "remote-auth-revoke-self",
  pushToken: "remote-auth-push-token",
  pushDeliveries: "remote-auth-push-deliveries",
  pushTokenTest: "remote-auth-push-token-test",
  liveStatusToken: "remote-auth-live-status-token",
  relayAddress: "remote-relay-address",
  routes: "remote-routes",
  serverProxySession: "remote-auth-server-proxy-session",
} as const;

/** Routes a proxy session reaches, and nothing else does. */
export const REMOTE_SERVER_PROXY_ROUTE_IDS = {
  grants: "server-proxy-grants",
  forwards: "server-proxy-forwards",
  forwardsClose: "server-proxy-forwards-close",
  relay: "server-proxy-relay",
} as const;

/** `/api/server-proxy/<forward id>`: one connection of a port forward, as a WebSocket of bytes. */
const FORWARD_PATH_PATTERN = new RegExp(`^${REMOTE_SERVER_PROXY_PATH}(rpf_[a-f0-9]{64})$`);

/** `/api/server-proxy/<grant id>` and the dev server's own path after it. */
const RELAY_PATH_PATTERN = new RegExp(`^${REMOTE_SERVER_PROXY_PATH}(rsg_[a-f0-9]{64})(/.*)?$`);

const RELAY_REFUSAL: Record<
  RemoteServerProxyRefusalReason,
  { readonly status: number; readonly message: string }
> = {
  "grant-closed": {
    status: 404,
    message: "That server stopped or changed. Open it again from its list.",
  },
  "server-unreachable": {
    status: 502,
    message: "The server did not answer on its own computer.",
  },
  "upgrade-refused": {
    status: 501,
    message: "This route carries only a WebSocket upgrade the server accepts.",
  },
};

const SELF_SERVICE_ROUTE_IDS: ReadonlySet<string> = new Set([
  REMOTE_AUTH_ROUTE_IDS.signOut,
  REMOTE_AUTH_ROUTE_IDS.rotateKey,
  REMOTE_AUTH_ROUTE_IDS.revokeSelf,
]);

const PUSH_TOKEN_ROUTE_IDS: ReadonlySet<string> = new Set([REMOTE_AUTH_ROUTE_IDS.pushToken]);

const CLEARING_COOKIE = `${REMOTE_SESSION_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=/api/; Max-Age=0`;
const CLEARING_PROXY_COOKIE = `${REMOTE_SERVER_PROXY_SESSION_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=${REMOTE_SERVER_PROXY_PATH}; Max-Age=0`;
/** A page retries a proxy request soon; the interface's 60-second back-off would stall it. */
const SERVER_PROXY_RETRY_AFTER_SECONDS = "1";

export interface RemoteSelfServiceReceipt {
  readonly commandId: string;
  readonly result: "applied" | "already-applied";
  readonly occurredAt: string;
  readonly cancellation?: { canceled: number; cancelHookFailures: number };
}

export interface RemoteCredentialSelfServicePort {
  readonly readOwnDevice?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
    readonly credentialGeneration: number;
    readonly sessionIdleExpiresAt?: string;
    readonly sessionAbsoluteExpiresAt?: string;
  }) => ReturnType<typeof decodeRemoteOwnDeviceMetadataV1>;
  readonly signOut: (input: {
    readonly commandId: string;
    readonly hostId: StableHostId;
    readonly deviceId: string;
    readonly sessionIdDigest: string;
  }) => RemoteSelfServiceReceipt;
  readonly selfRotateDevice: (input: {
    readonly commandId: string;
    readonly hostId: StableHostId;
    readonly deviceId: string;
    readonly credentialGeneration: number;
    readonly newDeviceKeyFingerprint: string;
    readonly newDevicePublicKey: string;
    readonly newKeyProof: string;
  }) => RemoteSelfServiceReceipt;
  readonly selfRevokeDevice: (input: {
    readonly commandId: string;
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => RemoteSelfServiceReceipt;
}

interface RemoteCredentialServiceError {
  readonly category: "invalid" | "not-found" | "conflict";
}

const MAX_COOKIE_HEADER_LENGTH = 4_096;
const MAX_BODY_BYTES = 8_192;
const MAX_AUTHENTICATED_BODY_BYTES = 1_048_576;
const MAX_PROOF_HEADER_LENGTH = 8_192;
const MAX_PROOF_JSON_BYTES = 6_144;
const MAX_CSRF_LENGTH = 128;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const COMMAND_ID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const BODY_CONTENT_TYPES = new Set([
  "application/json",
  "application/x-ndjson",
  "application/octet-stream",
]);

export interface RequestTransportFacts {
  readonly listenerTrust: "loopback" | "remote";
  readonly sourceClass: "loopback" | "lan-private" | "tailscale" | "unknown";
  readonly sourceKey: string;
  readonly privateAddress?: string;
  /** Set on a request a device relay carried: the key fingerprint of that relay's device. */
  readonly relayedDeviceFingerprint?: string;
}

export interface RemoteVerifiedRequestFacts {
  readonly method: string;
  readonly canonicalPathQuery: string;
  readonly bodyDigest: string;
  readonly commandId?: string;
  readonly transport: RequestTransportFacts;
}

export interface RemoteAdmissionPort {
  readonly acquire: (input: {
    readonly bucket: "auth" | "product";
    readonly deviceId?: string;
    readonly transport: RequestTransportFacts;
  }) => (() => void) | undefined;
}

export interface RemoteRequestRegistrationPort {
  readonly hostId: string;
  readonly deviceId: string;
  readonly sessionIdDigest: string;
  readonly cancel: () => void;
  /** The request's own abort signal, which names it to `cancelByDevice`'s exception. */
  readonly request?: AbortSignal;
}

export interface RemoteRequestRegistryPort {
  readonly register: (input: RemoteRequestRegistrationPort) => () => void;
  readonly cancelBySession: (sessionIdDigest: string) => {
    canceled: number;
    cancelHookFailures: number;
  };
  readonly cancelByDevice: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly exceptRequest?: AbortSignal;
  }) => {
    canceled: number;
    cancelHookFailures: number;
  };
  readonly cancelAll: () => { canceled: number; cancelHookFailures: number };
  readonly size: () => number;
}

export interface RemoteSessionRevalidationPort {
  readonly isSessionActive: (sessionId: string) => boolean;
}

export interface RemoteClientPrincipalHandoff {
  readonly request: Request;
  readonly principal: RemoteClientPrincipal;
  readonly freshness: "current" | "rotation-due";
  readonly requestFacts: RemoteVerifiedRequestFacts;
  /**
   * S1: The combined abort signal (client-disconnect + registry cancellation)
   * that the product handler must observe. When this signal aborts, the handler
   * must stop work immediately — a revoke/rotate has invalidated the session.
   */
  readonly abortSignal?: AbortSignal;
  /**
   * Aborts only when the device's authority ends: it was revoked, its key or
   * level changed, or remote access was paused. A dropped connection leaves it
   * alone, so work that outlives its request can still ask whether it may go on.
   */
  readonly authorityEnded?: AbortSignal;
  /** Gateway's shared monotonic clock so long-lived routes match gateway session expiry checks. */
  readonly sessionNow?: () => number;
}

/**
 * The grant service as the proxy route reaches it. The route has already
 * authenticated the proxy session and the request proof; the port re-derives
 * the request's scope from the principal.
 */
export interface RemoteServerProxyGrantPort {
  readonly open: (input: {
    readonly request: Request;
    readonly principal: Extract<RemoteClientPrincipal, { readonly kind: "remote-device" }>;
    readonly sessionIdDigest: string;
    readonly grantRequest: RemoteServerGrantRequest;
    readonly stillAuthorized: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<RemoteServerGrantOpening>;
  /** Relay one authenticated request under a grant to its dev server. */
  readonly relay: (input: {
    readonly request: Request;
    readonly principal: Extract<RemoteClientPrincipal, { readonly kind: "remote-device" }>;
    readonly sessionIdDigest: string;
    readonly grantId: string;
    readonly method: string;
    /** The dev server's own path and query. */
    readonly pathQuery: string;
    /** The request's headers as they reached the proxy route. */
    readonly headers: ReadonlyArray<readonly [string, string]>;
    readonly body: Uint8Array | undefined;
    readonly stillAuthorized: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<RemoteServerRelayOutcome>;
  /**
   * Observe a thread's listed server for a port forward, under the device's
   * own scope as a grant request is. Absent, a forward naming a server is
   * refused as unavailable.
   */
  readonly observeThreadServer?: (input: {
    readonly request: Request;
    readonly principal: Extract<RemoteClientPrincipal, { readonly kind: "remote-device" }>;
    readonly source: RemoteServerGrantSource;
    readonly signal: AbortSignal;
  }) => Promise<RemoteThreadServerObservation>;
  /** Open a WebSocket under a grant to its dev server, for an authenticated upgrade. */
  readonly relayUpgrade: (input: {
    readonly request: Request;
    readonly principal: Extract<RemoteClientPrincipal, { readonly kind: "remote-device" }>;
    readonly sessionIdDigest: string;
    readonly grantId: string;
    readonly pathQuery: string;
    readonly headers: ReadonlyArray<readonly [string, string]>;
    readonly stillAuthorized: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<RemoteServerUpgradeOutcome>;
}

export interface RemoteServerProxyAuthentication {
  readonly sessions: RemoteServerProxySessions;
  readonly grants: RemoteServerProxyGrantPort;
  /** Ports a paired device reaches as raw TCP; absent, both forward routes refuse. */
  readonly forwards?: RemotePortForwardService;
}

interface RemoteRequestVerifier {
  readonly verifyRequest: (input: unknown) => RemoteAuthenticatedRequestResultV1;
}

export interface RemoteHttpAuthenticationOptions {
  readonly proofService: RemoteRequestProofService;
  /** A paired device's key fingerprint, for tying a relayed session to its relay's device. */
  readonly pairedDeviceKeyFingerprint?: (deviceId: string) => string | undefined;
  /** What this host tells one of its paired devices about reaching it through the hub. */
  readonly relayAddressFor?: (deviceId: string) => RemoteRelayAddressAnswer;
  /** The origins the host serves now, primary first; it rereads the host's addresses first. */
  readonly servedOrigins?: () => Promise<ReadonlyArray<string>>;
  readonly signNegotiationMetadata: (payload: string) => string;
  readonly admission?: RemoteAdmissionPort;
  readonly credentialSelfService?: RemoteCredentialSelfServicePort;
  readonly pushTokenStore?: PushNotificationTokenStore;
  readonly pushAudience?: PushAudience;
  readonly pushStatus?: (deviceId: string) => Promise<RemotePushStatusV1>;
  readonly readPushViewIds?: () => ReadonlySet<string>;
  readonly pushThreadRoute?: (threadId: string) => ThreadRoute | undefined;
  readonly readRecentPushDeliveries?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => ReadonlyArray<RemotePushDeliveryItemV1>;
  /** Sends the asking device a test notification; its ids come only from the principal. */
  readonly sendPushTest?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => Promise<RemotePushTestResultV1>;
  readonly onPushTokenPreferencesChanged?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => void;
  readonly onLiveStatusTokenChanged?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
  }) => void;
  /**
   * Answers who starts a phone's live status once it has registered, and
   * settles that on the host so the host does what it answered.
   */
  readonly resolveLiveStatusDelivery?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
    readonly platform: RemotePushPlatform;
  }) => Promise<RemoteLiveStatusDelivery>;
  /** An iPhone stopped reporting the activity it started itself; the host ends that card. */
  readonly onLiveStatusActivityTokenDropped?: (input: {
    readonly hostId: StableHostId;
    readonly deviceId: string;
    readonly token: string;
  }) => void;
  readonly requestRegistry?: RemoteRequestRegistryPort;
  readonly sessionRevalidation?: RemoteSessionRevalidationPort;
  readonly sessionNow?: () => number;
  readonly productDispatch?: (
    handoff: RemoteClientPrincipalHandoff,
  ) => Promise<Response | undefined>;
  /** The proxy session and its routes. Absent, both answer unavailable. */
  readonly serverProxy?: RemoteServerProxyAuthentication;
  /**
   * Whether the host's own person approved this device's pairing, or the hub's
   * roster introduced it. Absent, every device is held to the remote action
   * catalogue.
   */
  readonly deviceAdmittedBy?: (deviceId: string) => "host-person" | "hub-roster";
  /**
   * The level the host's person chose for a device they paired, read from the
   * host's own record on every request like the admission. Absent, a device is
   * judged by its admission alone.
   */
  readonly deviceAccessLevel?: (deviceId: string) => DeviceAccessLevel;
  /**
   * Whether the person paused remote access. While it answers yes, every
   * paired device's session request and authenticated request is refused.
   */
  readonly remoteAccessPaused?: () => boolean;
}

export interface RemoteHttpAuthentication {
  readonly handlePreAuthRoute: (
    request: Request,
    route: RemoteRouteDefinition,
    transport: RequestTransportFacts,
  ) => Promise<Response | undefined>;
  readonly handleAuthenticated: (
    request: Request,
    transport: RequestTransportFacts,
    route?: RemoteRouteDefinition,
  ) => Promise<Response>;
  /**
   * Whether a request's proxy cookie names a live proxy session whose device
   * still stands. The listener asks before reading a proxy request's body.
   */
  readonly hasServerProxySession: (request: Request) => boolean;
  /** A route only a proxy session reaches; a product session cookie is never read here. */
  readonly handleServerProxy: (
    request: Request,
    transport: RequestTransportFacts,
    route: RemoteRouteDefinition,
  ) => Promise<Response>;
}

type RemoteAuthFailureCategory =
  | "invalid"
  | "unauthorized"
  | "rate-limited"
  | "unavailable"
  | "too-large";

type RemoteAuthFailureReason = "expired" | "revoked" | typeof REMOTE_ACCESS_PAUSED_REASON;

/**
 * The refusal every paired request meets while remote access is paused. It is
 * a 403 that leaves the session cookie in place, so no client reads it as a
 * lost credential and forgets its pairing (a 401 would).
 */
function pausedFailure(): RemoteHttpAuthFailure {
  return new RemoteHttpAuthFailure(403, "unavailable", false, REMOTE_ACCESS_PAUSED_REASON);
}

/** The same refusal, for a route that authenticates itself outside this module (an agent grant's). */
export function remoteAccessPausedResponse(): Response {
  return mapFailure(pausedFailure());
}

class RemoteHttpAuthFailure extends Error {
  readonly status: number;
  readonly category: RemoteAuthFailureCategory;
  readonly clearSession: boolean;
  readonly reasonCode: RemoteAuthFailureReason | undefined;

  constructor(
    status: number,
    category: RemoteAuthFailureCategory,
    clearSession = false,
    reasonCode?: RemoteAuthFailureReason,
  ) {
    super("Remote request rejected.");
    this.name = "RemoteHttpAuthFailure";
    this.status = status;
    this.category = category;
    this.clearSession = clearSession;
    this.reasonCode = reasonCode;
  }
}

export function createRemoteHttpAuthentication(
  options: RemoteHttpAuthenticationOptions,
): RemoteHttpAuthentication {
  // S1: In a production-capable configuration (productDispatch exists), the
  // registry and authoritative session revalidation must both be wired. Without
  // the registry, cancellation cannot reach in-flight work. Without revalidation,
  // the verify-vs-revoke TOCTOU is open. Fail construction closed if incomplete.
  if (options.productDispatch !== undefined) {
    if (options.requestRegistry === undefined) {
      throw new Error(
        "Remote HTTP authentication requires a request registry when product dispatch is configured.",
      );
    }
    if (options.sessionRevalidation === undefined) {
      throw new Error(
        "Remote HTTP authentication requires session revalidation when product dispatch is configured.",
      );
    }
  }

  const handleChallenge = async (body: RemoteChallengeRequestV1): Promise<Response> => {
    // Lifecycle state is local security-panel information. Keep the unauthenticated
    // challenge surface generic so a remote caller cannot enumerate device state.
    const challenge = issueWithServiceErrors(() => options.proofService.issueChallenge(body), {
      exposeLifecycleReason: false,
    });
    return jsonResponse(200, challenge);
  };

  /** Who let a device on, and the narrower level its person chose, marked on its principal. */
  const markAdmission = (principal: RemoteClientPrincipal): RemoteClientPrincipal => {
    if (principal.kind !== "remote-device") return principal;
    const deviceId = String(principal.deviceId);
    const admittedBy = options.deviceAdmittedBy?.(deviceId);
    if (admittedBy === undefined) return principal;
    const accessLevel =
      admittedBy === "host-person" ? options.deviceAccessLevel?.(deviceId) : undefined;
    return Object.freeze({
      ...principal,
      admittedBy,
      ...(accessLevel === undefined || accessLevel === "full" ? {} : { accessLevel }),
    });
  };

  const handleSession = async (body: RemoteSessionRequestV1): Promise<Response> => {
    if (options.remoteAccessPaused?.() === true) throw pausedFailure();
    const issued = issueWithServiceErrors(() => options.proofService.issueSession(body), {
      exposeLifecycleReason: false,
    });
    const response = decodeRemoteSessionResponseV1({
      hostId: issued.hostId,
      deviceId: issued.deviceId,
      sessionId: issued.sessionId,
      credentialGeneration: issued.credentialGeneration,
      origin: issued.origin,
      protocolVersion: issued.protocolVersion,
      authenticationVersion: issued.authenticationVersion,
      capabilityDigest: issued.capabilityDigest,
      issuedAt: issued.issuedAt,
      idleExpiresAt: issued.idleExpiresAt,
      absoluteExpiresAt: issued.absoluteExpiresAt,
      csrfToken: issued.csrfToken,
      negotiationSignature: options.signNegotiationMetadata(
        buildRemoteSessionMetadataPayload({
          hostId: issued.hostId,
          deviceId: issued.deviceId,
          credentialGeneration: issued.credentialGeneration,
          origin: issued.origin,
          protocolVersion: issued.protocolVersion,
          authenticationVersion: issued.authenticationVersion,
          capabilityDigest: issued.capabilityDigest,
          issuedAt: issued.issuedAt,
          idleExpiresAt: issued.idleExpiresAt,
          absoluteExpiresAt: issued.absoluteExpiresAt,
        }),
      ),
    });
    return jsonResponse(200, response, {
      "set-cookie": `${REMOTE_SESSION_COOKIE}=${issued.sessionId}; Secure; HttpOnly; SameSite=Strict; Path=/api/`,
    });
  };

  // The hub admitted the relay for one listed device; a challenge, session, or
  // proxy request for any other device the caller holds is refused inside it,
  // so an unlisted credential never reaches the host through that device's
  // tunnel.
  const assertRelayedDeviceMatches = (transport: RequestTransportFacts, deviceId: string): void => {
    if (
      transport.relayedDeviceFingerprint !== undefined &&
      (transport.relayedDeviceFingerprint.length === 0 ||
        options.pairedDeviceKeyFingerprint?.(deviceId) !== transport.relayedDeviceFingerprint)
    ) {
      throw new RemoteHttpAuthFailure(403, "unauthorized");
    }
  };

  /**
   * Turn a challenge the device signed over the proxy transcript into a proxy
   * session. It shares the auth budget with product session issuance, because
   * both mint authority, but the session it makes lives in a store of its own.
   */
  const handleServerProxySession = async (
    request: Request,
    transport: RequestTransportFacts,
  ): Promise<Response> => {
    let release: (() => void) | undefined;
    try {
      const facts = requireTransportFacts(transport);
      const proxy = options.serverProxy;
      if (proxy === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
      if (options.remoteAccessPaused?.() === true) throw pausedFailure();
      const body = decodeBounded(decodeRemoteSessionRequestV1, await readJsonBody(request));
      assertRelayedDeviceMatches(transport, String(body.deviceId));
      if (options.remoteAccessPaused?.() === true) throw pausedFailure();
      release = options.admission?.acquire({
        bucket: "auth",
        deviceId: body.deviceId,
        transport: facts,
      });
      if (options.admission !== undefined && release === undefined) {
        throw new RemoteHttpAuthFailure(429, "rate-limited");
      }
      const issued = issueWithServiceErrors(() => proxy.sessions.issue(body), {
        exposeLifecycleReason: false,
      });
      const response = decodeRemoteSessionResponseV1({
        hostId: issued.facts.hostId,
        deviceId: issued.facts.deviceId,
        sessionId: issued.sessionId,
        credentialGeneration: issued.facts.credentialGeneration,
        origin: issued.facts.origin,
        protocolVersion: issued.facts.protocolVersion,
        authenticationVersion: issued.facts.authenticationVersion,
        capabilityDigest: issued.facts.capabilityDigest,
        issuedAt: issued.facts.issuedAt,
        idleExpiresAt: issued.facts.idleExpiresAt,
        absoluteExpiresAt: issued.facts.absoluteExpiresAt,
        csrfToken: issued.csrfToken,
        negotiationSignature: options.signNegotiationMetadata(
          buildRemoteSessionMetadataPayload(issued.facts),
        ),
      });
      return jsonResponse(200, response, {
        "set-cookie": `${REMOTE_SERVER_PROXY_SESSION_COOKIE}=${issued.sessionId}; Secure; HttpOnly; SameSite=Strict; Path=${REMOTE_SERVER_PROXY_PATH}`,
      });
    } catch (error) {
      // A refused proxy session clears the proxy cookie only; the product
      // session it may sit beside is untouched.
      return mapFailure(error, "server-proxy");
    } finally {
      release?.();
    }
  };

  const handlePreAuthRoute = async (
    request: Request,
    route: RemoteRouteDefinition,
    transport: RequestTransportFacts,
  ): Promise<Response | undefined> => {
    if (route.id === REMOTE_AUTH_ROUTE_IDS.serverProxySession) {
      return handleServerProxySession(request, transport);
    }
    if (route.id !== REMOTE_AUTH_ROUTE_IDS.challenge && route.id !== REMOTE_AUTH_ROUTE_IDS.session)
      return undefined;
    let release: (() => void) | undefined;
    try {
      const facts = requireTransportFacts(transport);
      if (route.id === REMOTE_AUTH_ROUTE_IDS.challenge) {
        const body = decodeBounded(decodeRemoteChallengeRequestV1, await readJsonBody(request));
        assertRelayedDeviceMatches(transport, String(body.deviceId));
        release = options.admission?.acquire({
          bucket: "auth",
          deviceId: body.deviceId,
          transport: facts,
        });
        if (options.admission !== undefined && release === undefined) {
          throw new RemoteHttpAuthFailure(429, "rate-limited");
        }
        return await handleChallenge(body);
      }
      const body = decodeBounded(decodeRemoteSessionRequestV1, await readJsonBody(request));
      assertRelayedDeviceMatches(transport, String(body.deviceId));
      release = options.admission?.acquire({
        bucket: "auth",
        deviceId: body.deviceId,
        transport: facts,
      });
      if (options.admission !== undefined && release === undefined) {
        throw new RemoteHttpAuthFailure(429, "rate-limited");
      }
      return await handleSession(body);
    } catch (error) {
      return mapFailure(error);
    } finally {
      release?.();
    }
  };

  const handleAuthenticated = async (
    request: Request,
    transport: RequestTransportFacts,
    route?: RemoteRouteDefinition,
  ): Promise<Response> => {
    let admissionRelease: (() => void) | undefined;
    let registryRelease: (() => void) | undefined;
    try {
      const facts = requireTransportFacts(transport);
      const sessionId = readSessionCookie(request.headers);
      const sessionFacts = options.proofService.describeSession(sessionId);
      if (sessionFacts === undefined) {
        throw new RemoteHttpAuthFailure(401, "unauthorized", true);
      }
      assertRelayedDeviceMatches(transport, String(sessionFacts.deviceId));
      // Checked before anything the request asks is read or done, for every
      // authenticated route, the device's own self-service included.
      if (options.remoteAccessPaused?.() === true) throw pausedFailure();
      admissionRelease = options.admission?.acquire({
        bucket: "product",
        deviceId: sessionFacts.deviceId,
        transport: facts,
      });
      if (options.admission !== undefined && admissionRelease === undefined) {
        throw new RemoteHttpAuthFailure(429, "rate-limited");
      }
      const verified = await authenticateRequest(
        request,
        sessionId,
        sessionFacts,
        facts,
        options.proofService,
        route,
      );
      // S1: Create the registry abort controller before registration. The
      // combined signal merges client-disconnect (request.signal) with the
      // registry cancellation so revoke/rotate during an in-flight dispatch
      // aborts the handler synchronously, not just the response stream. It is
      // also this request's identity in the registry, so a change the request
      // itself makes can end the device's other work and leave its own reply.
      const registryAbort = new AbortController();
      const combinedSignal = combineAbortSignals(request.signal, registryAbort.signal);
      const sessionIdDigest = sha256Hex(sessionId);
      const isSelfServiceRoute = route !== undefined && SELF_SERVICE_ROUTE_IDS.has(route.id);
      const isOwnDeviceRoute = route?.id === REMOTE_AUTH_ROUTE_IDS.device;
      const isPushTokenRoute = route !== undefined && PUSH_TOKEN_ROUTE_IDS.has(route.id);

      if (options.requestRegistry !== undefined && verified.principal.kind === "remote-device") {
        const remotePrincipal = verified.principal;
        try {
          registryRelease = options.requestRegistry.register({
            hostId: remotePrincipal.hostId,
            deviceId: remotePrincipal.deviceId,
            sessionIdDigest,
            cancel: () => registryAbort.abort(),
            request: combinedSignal,
          });
        } catch {
          // Registry capacity exhausted — fail closed.
          throw new RemoteHttpAuthFailure(503, "unavailable");
        }
      }

      // Read again once the body has arrived and the request is registered: a
      // pause or a level change made while a body was still uploading found no
      // registry entry to cancel, so it is judged here instead. From here on
      // either change cancels this request through its entry.
      if (options.remoteAccessPaused?.() === true) throw pausedFailure();
      // Who let the device on, and its level, are read from the host's own
      // record at each request, never from the session or the client. Without
      // the port the principal carries no admission and stays held to the
      // catalogue.
      const handoff = { ...verified, principal: markAdmission(verified.principal) };

      // F2: Revalidate the session immediately before dispatch/effect to close
      // the verify-vs-revoke TOCTOU. A session revoked between proof verification
      // and registration/dispatch must not escape cancellation.
      if (options.sessionRevalidation !== undefined) {
        if (!options.sessionRevalidation.isSessionActive(sessionId)) {
          registryRelease?.();
          registryRelease = undefined;
          throw new RemoteHttpAuthFailure(401, "unauthorized", true);
        }
      }

      if (isOwnDeviceRoute) {
        const response = await handleOwnDeviceRoute(handoff, sessionId, options);
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }

      if (route?.id === REMOTE_AUTH_ROUTE_IDS.relayAddress) {
        registryRelease?.();
        registryRelease = undefined;
        // Refused through the relay before routing; this holds even if a
        // relayed request reached here some other way.
        if (transport.relayedDeviceFingerprint !== undefined) {
          return jsonResponse(403, { status: "refused", kind: RELAYED_ADMIN_REFUSED });
        }
        const principal = handoff.principal;
        if (principal.kind !== "remote-device" || options.relayAddressFor === undefined) {
          return jsonResponse(200, { status: "unavailable" });
        }
        return jsonResponse(200, options.relayAddressFor(String(principal.deviceId)));
      }

      if (route?.id === REMOTE_AUTH_ROUTE_IDS.routes) {
        registryRelease?.();
        registryRelease = undefined;
        const origins = (await options.servedOrigins?.()) ?? [];
        // A session always arrives on a served origin, so the list is never
        // empty while one is open; the arriving origin stands in if it is.
        return jsonResponse(200, {
          origins: origins.length > 0 ? origins : [new URL(request.url).origin],
        });
      }

      if (isPushTokenRoute) {
        const response = await handlePushTokenRoute(handoff, sessionId, options);
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }

      if (route?.id === REMOTE_AUTH_ROUTE_IDS.pushTokenTest) {
        const response = await handlePushTestRoute(handoff, options);
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }

      if (route?.id === REMOTE_AUTH_ROUTE_IDS.pushDeliveries) {
        const response = handlePushDeliveriesRoute(handoff, options);
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }

      if (route?.id === REMOTE_AUTH_ROUTE_IDS.liveStatusToken) {
        const response = await handleLiveStatusTokenRoute(handoff, sessionId, options);
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }

      if (isSelfServiceRoute) {
        const response = await handleSelfServiceRoute(
          handoff,
          route!,
          sessionId,
          options,
          registryAbort.signal,
        );
        // Self-service responses are non-streaming; release immediately.
        registryRelease?.();
        registryRelease = undefined;
        return response;
      }
      if (options.productDispatch === undefined) {
        throw new RemoteHttpAuthFailure(503, "unavailable");
      }
      // S1: Bind the combined client-disconnect + registry abort signal into
      // the handoff request before dispatch. The handler observes this signal
      // and must stop work when it aborts.
      const dispatchHandoff: RemoteClientPrincipalHandoff = {
        ...handoff,
        request: bindAbortSignal(handoff.request, combinedSignal),
        abortSignal: combinedSignal,
        authorityEnded: registryAbort.signal,
        ...(options.sessionNow === undefined ? {} : { sessionNow: options.sessionNow }),
      };
      const response = await options.productDispatch(dispatchHandoff);
      if (response === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");

      // Release the registry entry only after the response body stream closes,
      // errors, or completes. For non-streaming responses (null/locked body),
      // release immediately.
      return withNoStore(wrapResponseForRegistryRelease(response, registryRelease, registryAbort));
    } catch (error) {
      registryRelease?.();
      registryRelease = undefined;
      return mapFailure(error);
    } finally {
      admissionRelease?.();
    }
  };

  /**
   * A proxy route: the proxy session cookie, the same signed envelope product
   * routes use, verified against the proxy session's own nonces, and the
   * proxy's own concurrency budget. The product session cookie, if a browser
   * sends it too, is never read, and a product session id presented in the
   * proxy cookie names no proxy session.
   */
  const handleServerProxy = async (
    request: Request,
    transport: RequestTransportFacts,
    route: RemoteRouteDefinition,
  ): Promise<Response> => {
    let release: (() => void) | undefined;
    let grantRelease: (() => void) | undefined;
    try {
      const facts = requireTransportFacts(transport);
      const proxy = options.serverProxy;
      if (proxy === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
      const sessionId = readSessionCookie(request.headers, REMOTE_SERVER_PROXY_SESSION_COOKIE);
      const session = proxy.sessions.describe(sessionId);
      if (session === undefined) throw new RemoteHttpAuthFailure(401, "unauthorized", true);
      assertRelayedDeviceMatches(transport, String(session.deviceId));
      if (options.remoteAccessPaused?.() === true) throw pausedFailure();
      release = proxy.sessions.acquire(session.deviceId);
      if (release === undefined) throw new RemoteHttpAuthFailure(503, "rate-limited");
      const verified = await authenticateRequest(
        request,
        sessionId,
        session,
        facts,
        proxy.sessions,
        route,
      );
      if (verified.principal.kind !== "remote-device") {
        throw new RemoteHttpAuthFailure(403, "invalid");
      }
      const handoff = { ...verified, principal: markAdmission(verified.principal) };
      // A dev server reached through the proxy is operated, not only read, so
      // a device its person paired read-only reaches none of it.
      if (principalAccessLevel(handoff.principal) === "read-only") {
        throw new RemoteHttpAuthFailure(403, "unauthorized");
      }
      // A forward's server is observed under the device's own scope, bound to
      // this request; the host, not the client, says which port it holds.
      const remoteDevice = handoff.principal;
      const observeThreadServer = proxy.grants.observeThreadServer;
      const observeServer: ObserveForwardedServer | undefined =
        observeThreadServer === undefined || remoteDevice.kind !== "remote-device"
          ? undefined
          : (source, signal) =>
              observeThreadServer({
                request: handoff.request,
                principal: remoteDevice,
                source,
                signal: signal ?? request.signal,
              });
      if (route.id === REMOTE_SERVER_PROXY_ROUTE_IDS.forwards) {
        if (proxy.forwards === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
        const asker = forwardAsker(handoff.principal);
        if (handoff.requestFacts.method === "GET") {
          if (asker === "agent-grant") throw new RemoteHttpAuthFailure(403, "unauthorized");
          return jsonResponse(
            200,
            encodeRemotePortForwardListResult(
              proxy.forwards.listForDevice({
                deviceId: String(verified.principal.deviceId),
                sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
              }),
            ),
          );
        }
        const forwardRequest = decodeBounded(
          decodeRemotePortForwardRequest,
          await readJsonObject(handoff.request),
        );
        return jsonResponse(
          200,
          encodeRemotePortForwardResult(
            await proxy.forwards.open({
              deviceId: String(verified.principal.deviceId),
              asker,
              sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
              request: forwardRequest,
              ...(observeServer === undefined ? {} : { observeServer }),
              stillAuthorized: () => proxy.sessions.describe(sessionId) !== undefined,
              signal: request.signal,
            }),
          ),
        );
      }
      if (route.id === REMOTE_SERVER_PROXY_ROUTE_IDS.forwardsClose) {
        if (proxy.forwards === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
        if (forwardAsker(handoff.principal) === "agent-grant") {
          throw new RemoteHttpAuthFailure(403, "unauthorized");
        }
        const closeRequest = decodeBounded(
          decodeRemotePortForwardCloseRequest,
          await readJsonObject(handoff.request),
        );
        return jsonResponse(
          200,
          encodeRemotePortForwardCloseResult(
            proxy.forwards.closeForDevice({
              deviceId: String(verified.principal.deviceId),
              sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
              forwardId: String(closeRequest.forwardId),
            }),
          ),
        );
      }
      const forwardId = FORWARD_PATH_PATTERN.exec(new URL(request.url).pathname)?.[1];
      if (route.id === REMOTE_SERVER_PROXY_ROUTE_IDS.relay && forwardId !== undefined) {
        if (
          proxy.forwards === undefined ||
          handoff.requestFacts.method !== "GET" ||
          request.headers.get("upgrade")?.toLowerCase() !== "websocket"
        ) {
          return refusedRelay("upgrade-refused").response;
        }
        const accepted = await proxy.forwards.accept({
          deviceId: String(verified.principal.deviceId),
          sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
          forwardId,
          ...(observeServer === undefined ? {} : { observeServer }),
          signal: request.signal,
        });
        if (accepted.kind === "refused") {
          if (accepted.reason === "busy") throw new RemoteHttpAuthFailure(503, "rate-limited");
          if (accepted.reason === "unavailable") {
            throw new RemoteHttpAuthFailure(503, "unavailable");
          }
          return refusedRelay("grant-closed").response;
        }
        const held = release;
        release = undefined;
        return held === undefined
          ? accepted.response
          : withAdmissionRelease(accepted.response, held);
      }
      if (route.id === REMOTE_SERVER_PROXY_ROUTE_IDS.relay) {
        const relayed = await relayToGrant(request, handoff, sessionId, proxy);
        if (relayed.kind !== "relayed") return relayed.response;
        // The request keeps its place in the device's proxy budget until the
        // dev server's response has finished streaming.
        const held = release;
        release = undefined;
        return held === undefined ? relayed.response : withAdmissionRelease(relayed.response, held);
      }
      if (route.id !== REMOTE_SERVER_PROXY_ROUTE_IDS.grants) {
        throw new RemoteHttpAuthFailure(404, "invalid");
      }
      const grantRequest = decodeBounded(
        decodeRemoteServerGrantRequest,
        await readJsonObject(handoff.request),
      );
      grantRelease = proxy.sessions.beginGrantRequest(session.deviceId);
      if (grantRelease === undefined) throw new RemoteHttpAuthFailure(503, "rate-limited");
      if (handoff.principal.kind !== "remote-device") {
        throw new RemoteHttpAuthFailure(403, "unauthorized");
      }
      const opening = await proxy.grants.open({
        request: handoff.request,
        principal: handoff.principal,
        sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
        grantRequest,
        stillAuthorized: () => proxy.sessions.describe(sessionId) !== undefined,
        signal: request.signal,
      });
      if (opening.kind === "session-ended") {
        throw new RemoteHttpAuthFailure(401, "unauthorized", true);
      }
      if (opening.kind === "unavailable") throw new RemoteHttpAuthFailure(503, "unavailable");
      return jsonResponse(200, encodeRemoteServerGrantResult(opening.result));
    } catch (error) {
      return mapFailure(error, "server-proxy");
    } finally {
      grantRelease?.();
      release?.();
    }
  };

  const hasServerProxySession = (request: Request): boolean => {
    const sessions = options.serverProxy?.sessions;
    if (sessions === undefined) return false;
    try {
      return (
        sessions.describe(
          readSessionCookie(request.headers, REMOTE_SERVER_PROXY_SESSION_COOKIE),
        ) !== undefined
      );
    } catch {
      return false;
    }
  };

  return { handlePreAuthRoute, handleAuthenticated, handleServerProxy, hasServerProxySession };
}

/**
 * Who asks for a port forward, from the host's own record of the device: a
 * device its person paired at Full forwards any port, one they paired at
 * Approve and steer forwards a thread's server, a device only the hub
 * introduced forwards a thread's server within the member's Act item, and an
 * agent grant forwards nothing. A Read only device never reaches the proxy.
 */
function forwardAsker(principal: RemoteClientPrincipal): RemotePortForwardAsker {
  if (isAgentGrantSession(principal)) return "agent-grant";
  if (principalActsAsHostPerson(principal)) return "host-person";
  if (principalAccessLevel(principal) !== undefined) return "steering-device";
  return principalIsHubIntroduced(principal) ? "hub-introduced" : "agent-grant";
}

/**
 * Relay a request whose proof the proxy session accepted. The grant id comes
 * from the path the proof signed; the grant service decides whether it opens
 * anything. A WebSocket upgrade (a `GET` asking for `websocket`) opens a socket
 * under the grant; any other upgrade is refused here, before any check or
 * connection.
 */
async function relayToGrant(
  request: Request,
  handoff: RemoteClientPrincipalHandoff & { readonly body: Uint8Array },
  sessionId: string,
  proxy: RemoteServerProxyAuthentication,
): Promise<
  | { readonly kind: "relayed"; readonly response: Response }
  | { readonly kind: "answered"; readonly response: Response }
> {
  const principal = handoff.principal;
  if (principal.kind !== "remote-device") throw new RemoteHttpAuthFailure(403, "invalid");
  const url = new URL(request.url);
  const target = RELAY_PATH_PATTERN.exec(url.pathname);
  const grantId = target?.[1];
  if (grantId === undefined) throw new RemoteHttpAuthFailure(404, "invalid");
  const method = handoff.requestFacts.method;
  if (request.headers.has("upgrade")) {
    if (method !== "GET" || request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return refusedRelay("upgrade-refused");
    }
    const upgrade = await proxy.grants.relayUpgrade({
      request: handoff.request,
      principal,
      sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
      grantId,
      pathQuery: `${target?.[2] ?? "/"}${url.search}`,
      headers: [...request.headers],
      stillAuthorized: () => proxy.sessions.describe(sessionId) !== undefined,
      signal: request.signal,
    });
    switch (upgrade.kind) {
      case "upgraded":
        return { kind: "relayed", response: upgrade.response };
      case "refused":
        return refusedRelay(upgrade.reason);
      case "busy":
        throw new RemoteHttpAuthFailure(503, "rate-limited");
      case "session-ended":
        throw new RemoteHttpAuthFailure(401, "unauthorized", true);
      case "unavailable":
        throw new RemoteHttpAuthFailure(503, "unavailable");
    }
  }
  const outcome = await proxy.grants.relay({
    request: handoff.request,
    principal,
    sessionIdDigest: digestRemoteServerProxySessionId(sessionId),
    grantId,
    method,
    pathQuery: `${target?.[2] ?? "/"}${url.search}`,
    headers: [...request.headers],
    body: method === "GET" || method === "HEAD" ? undefined : handoff.body,
    stillAuthorized: () => proxy.sessions.describe(sessionId) !== undefined,
    signal: request.signal,
  });
  switch (outcome.kind) {
    case "relayed":
      return { kind: "relayed", response: outcome.response };
    case "refused":
      return refusedRelay(outcome.reason);
    case "session-ended":
      throw new RemoteHttpAuthFailure(401, "unauthorized", true);
    case "unavailable":
      throw new RemoteHttpAuthFailure(503, "unavailable");
  }
}

function refusedRelay(reason: RemoteServerProxyRefusalReason): {
  readonly kind: "answered";
  readonly response: Response;
} {
  const { status, message } = RELAY_REFUSAL[reason];
  return {
    kind: "answered",
    response: jsonResponse(
      status,
      encodeRemoteServerProxyRefusal({ kind: "remote-server-proxy-refused", reason, message }),
    ),
  };
}

async function handleOwnDeviceRoute(
  handoff: RemoteClientPrincipalHandoff,
  // The authenticated session, read from the cookie before the handoff: the
  // handed-off request has its cookie stripped, and reading the session from
  // it refused every own-device read (observed as a 401 in the route's test).
  sessionId: string,
  options: RemoteHttpAuthenticationOptions,
): Promise<Response> {
  const service = options.credentialSelfService;
  const readOwnDevice = service?.readOwnDevice;
  if (readOwnDevice === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
  const principal = handoff.principal;
  if (principal.kind !== "remote-device") {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  const session = options.proofService.describeSession(sessionId);
  try {
    const metadata = issueWithServiceErrors(() =>
      readOwnDevice({
        hostId: principal.hostId,
        deviceId: principal.deviceId,
        credentialGeneration: principal.credentialGeneration,
        ...(session === undefined
          ? {}
          : {
              sessionIdleExpiresAt: session.idleExpiresAt,
              sessionAbsoluteExpiresAt: session.absoluteExpiresAt,
            }),
      }),
    );
    // The same reading of the principal the product routes decide by, so a
    // client never offers a control this session would be refused.
    // Only a device the host's person paired has a level; the hub's and an
    // agent grant's sessions say none.
    const ownLevel =
      principal.admittedBy === "host-person" && !isAgentGrantSession(principal)
        ? (principalAccessLevel(principal) ?? "full")
        : undefined;
    return jsonResponse(200, {
      ...metadata,
      actsAsHostPerson: principalActsAsHostPerson(principal) && !isAgentGrantSession(principal),
      ...(ownLevel === undefined ? {} : { accessLevel: ownLevel }),
    });
  } catch (error) {
    throw mapCredentialServiceError(error);
  }
}

async function handlePushTokenRoute(
  handoff: RemoteClientPrincipalHandoff,
  sessionId: string,
  options: RemoteHttpAuthenticationOptions,
): Promise<Response> {
  const store = options.pushTokenStore;
  if (store === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
  if (handoff.principal.kind !== "remote-device" || isAgentGrantSession(handoff.principal)) {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  const { hostId, deviceId } = handoff.principal;
  const occurredAt = new Date().toISOString();
  // Reading the body yields, and a revoke or sign-out can commit meanwhile and
  // clear this device's registration. The session is checked again after the
  // read, with nothing between the check and the store, so a registration
  // can never land after the clear.
  const requireActiveSession = (): void => {
    if (
      options.sessionRevalidation !== undefined &&
      !options.sessionRevalidation.isSessionActive(sessionId)
    ) {
      throw new RemoteHttpAuthFailure(401, "unauthorized", true);
    }
  };
  if (handoff.request.method === "GET") {
    const status =
      options.pushStatus === undefined
        ? ({ status: "unavailable", reason: "off" } as const)
        : await options.pushStatus(deviceId);
    requireActiveSession();
    // A delegated push sender can report availability only. These choices
    // belong to the local listener's device, never the forwarding hub.
    // Live status is closed wherever its registration below is refused, and
    // the phone is told so here instead of finding out by being refused.
    // Through a service it opens once the person has turned notifications on,
    // so a phone nobody asked yet keeps its start token to itself.
    const liveStatusClosed =
      !liveStatusOpen(options) ||
      (status.status === "available" &&
        status.service !== undefined &&
        store.get({ hostId, deviceId }) === undefined);
    const available =
      status.status === "available"
        ? {
            status: status.status,
            platforms: status.platforms,
            ...(status.service === undefined ? {} : { service: status.service }),
            ...(liveStatusClosed ? { liveStatus: false } : {}),
            takesTextKey: true,
          }
        : { status: status.status, reason: status.reason };
    if (!principalActsAsHostPerson(handoff.principal) || !options.readPushViewIds) {
      return jsonResponse(200, decodeRemotePushStatusV1(available));
    }
    const current = store.get({ hostId, deviceId });
    const readMode = options.pushThreadRoute;
    const follows = !readMode
      ? {}
      : {
          taskFollows: current
            ? {
                updatedAt: current.updatedAt,
                entries:
                  current.taskFollows?.filter(({ threadId }) => readMode(threadId) !== undefined) ??
                  [],
              }
            : null,
        };
    if (available.status !== "available") {
      return jsonResponse(200, decodeRemotePushStatusV1({ ...available, ...follows }));
    }
    const ids = current?.viewProfiles?.length ? options.readPushViewIds() : undefined;
    return jsonResponse(
      200,
      decodeRemotePushStatusV1({
        ...available,
        ...follows,
        viewProfiles: current
          ? {
              updatedAt: current.updatedAt,
              profiles: current.viewProfiles?.filter(({ filterId }) => ids?.has(filterId)) ?? [],
            }
          : null,
      }),
    );
  }
  if (handoff.request.method === "PUT") {
    if (options.pushAudience && !permitsPush(options.pushAudience, deviceId))
      throw new RemoteHttpAuthFailure(403, "invalid");
    const raw = await readJsonObject(handoff.request);
    if (typeof raw === "object" && raw !== null && "taskFollow" in raw) {
      const {
        expectedUpdatedAt,
        taskFollow: { threadId, condition },
      } = decodeBounded(decodeRemotePushTaskFollowUpdate, raw);
      if (!principalActsAsHostPerson(handoff.principal) || !options.pushThreadRoute) {
        throw new RemoteHttpAuthFailure(403, "invalid");
      }
      const status = condition && (await options.pushStatus?.(deviceId));
      requireActiveSession();
      const current = store.get({ hostId, deviceId });
      const mode = options.pushThreadRoute(threadId);
      if (
        !current ||
        current.updatedAt !== expectedUpdatedAt ||
        !mode ||
        (condition?.kind === "merge-ready" && mode !== THREAD_ROUTE.checkout) ||
        (condition &&
          (status?.status !== "available" || status.platforms?.[current.platform] === false))
      ) {
        throw new RemoteHttpAuthFailure(409, "invalid");
      }
      const { result } = store.setTaskFollow({ hostId, deviceId }, threadId, condition, occurredAt);
      return jsonResponse(200, decodeRemotePushTokenReceiptV1({ result, occurredAt }));
    }
    if (typeof raw === "object" && raw !== null && "viewProfiles" in raw) {
      const change = decodeBounded(decodeRemotePushViewProfilesUpdate, raw);
      requireActiveSession();
      if (!principalActsAsHostPerson(handoff.principal) || !options.readPushViewIds) {
        throw new RemoteHttpAuthFailure(403, "invalid");
      }
      const current = store.get({ hostId, deviceId });
      const ids = options.readPushViewIds();
      if (
        !current ||
        current.updatedAt !== change.expectedUpdatedAt ||
        change.viewProfiles.some(({ filterId }) => !ids.has(filterId))
      ) {
        throw new RemoteHttpAuthFailure(409, "invalid");
      }
      const { result } = store.register({
        hostId,
        deviceId,
        platform: current.platform,
        token: current.token,
        preferences: current.preferences,
        textKey: current.textKey,
        viewProfiles: change.viewProfiles,
        now: occurredAt,
      });
      return jsonResponse(200, decodeRemotePushTokenReceiptV1({ result, occurredAt }));
    }
    const body = decodeBounded(decodeRemotePushTokenRegistrationV2, raw);
    requireActiveSession();
    const outcome = store.register({
      hostId,
      deviceId,
      platform: body.platform,
      token: body.token,
      preferences: body.preferences,
      textKey: body.textKey,
      now: occurredAt,
    });
    if (outcome.result === "registered") {
      options.onPushTokenPreferencesChanged?.({ hostId, deviceId });
    }
    return jsonResponse(
      200,
      decodeRemotePushTokenReceiptV1({ result: outcome.result, occurredAt }),
    );
  }
  if (handoff.request.method === "DELETE") {
    decodeBounded(decodeRemotePushTokenClearV1, await readJsonObject(handoff.request));
    requireActiveSession();
    const outcome = store.clear({ hostId, deviceId, reason: "device-cleared", now: occurredAt });
    return jsonResponse(
      200,
      decodeRemotePushTokenReceiptV1({ result: outcome.result, occurredAt }),
    );
  }
  throw new RemoteHttpAuthFailure(400, "invalid");
}

async function handlePushTestRoute(
  handoff: RemoteClientPrincipalHandoff,
  options: RemoteHttpAuthenticationOptions,
): Promise<Response> {
  if (handoff.principal.kind !== "remote-device" || isAgentGrantSession(handoff.principal)) {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  if (options.sendPushTest === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
  decodeBounded(decodeRemotePushTokenClearV1, await readJsonObject(handoff.request));
  // Host and device ids come strictly from the authenticated principal, so a
  // device can test only its own registration.
  const { hostId, deviceId } = handoff.principal;
  if (options.pushAudience && !permitsPush(options.pushAudience, deviceId))
    throw new RemoteHttpAuthFailure(403, "invalid");
  return jsonResponse(200, await options.sendPushTest({ hostId, deviceId }));
}

function handlePushDeliveriesRoute(
  handoff: RemoteClientPrincipalHandoff,
  options: RemoteHttpAuthenticationOptions,
): Response {
  if (handoff.principal.kind !== "remote-device" || isAgentGrantSession(handoff.principal)) {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  if (handoff.request.method !== "GET") {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  if (options.readRecentPushDeliveries === undefined) {
    throw new RemoteHttpAuthFailure(503, "unavailable");
  }
  // Host and device ids come strictly from the authenticated principal, never
  // from request parameters, so a device never reads another device's receipts.
  const { hostId, deviceId } = handoff.principal;
  const deliveries = options.readRecentPushDeliveries({ hostId, deviceId });
  return jsonResponse(200, decodeRemotePushDeliveryListV1({ hostId, deliveries }));
}

/** Live status is followed for every paired phone or for none: a pilot's audience closes it. */
function liveStatusOpen(options: Pick<RemoteHttpAuthenticationOptions, "pushAudience">): boolean {
  return options.pushAudience === undefined || options.pushAudience.mode === "on";
}

async function handleLiveStatusTokenRoute(
  handoff: RemoteClientPrincipalHandoff,
  sessionId: string,
  options: RemoteHttpAuthenticationOptions,
): Promise<Response> {
  const store = options.pushTokenStore;
  if (store === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
  if (handoff.principal.kind !== "remote-device" || isAgentGrantSession(handoff.principal)) {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  const { hostId, deviceId } = handoff.principal;
  const occurredAt = new Date().toISOString();
  const requireActiveSession = (): void => {
    if (
      options.sessionRevalidation !== undefined &&
      !options.sessionRevalidation.isSessionActive(sessionId)
    ) {
      throw new RemoteHttpAuthFailure(401, "unauthorized", true);
    }
  };
  if (handoff.request.method === "PUT") {
    if (!liveStatusOpen(options)) throw new RemoteHttpAuthFailure(403, "invalid");
    const body = decodeBounded(
      decodeRemoteLiveStatusTokenRegistrationV1,
      await readJsonObject(handoff.request),
    );
    requireActiveSession();
    const previous = store.getLiveStatus({ hostId, deviceId });
    const outcome = store.registerLiveStatus({
      hostId,
      deviceId,
      platform: body.platform,
      ...(body.activityToken === undefined ? {} : { activityToken: body.activityToken }),
      ...(body.pushToStartToken === undefined ? {} : { pushToStartToken: body.pushToStartToken }),
      ...(body.channelId === undefined ? {} : { channelId: body.channelId }),
      ...(body.threadTitles === undefined ? {} : { threadTitles: body.threadTitles }),
      now: occurredAt,
    });
    // Settled before the redraw below, so the redraw already follows the answer.
    const delivery = await options.resolveLiveStatusDelivery?.({
      hostId,
      deviceId,
      platform: body.platform,
    });
    // The host is about to start this phone's card. One the phone started
    // itself and no longer reports would stay beside it with nobody updating
    // it, so that one is ended. A replaced token may be the same card.
    if (
      delivery === "starts" &&
      body.activityToken === undefined &&
      previous?.platform === "ios" &&
      previous.activityToken !== undefined
    ) {
      options.onLiveStatusActivityTokenDropped?.({
        hostId,
        deviceId,
        token: previous.activityToken,
      });
    }
    if (outcome.result === "registered") {
      options.onLiveStatusTokenChanged?.({ hostId, deviceId });
    }
    return jsonResponse(
      200,
      decodeRemoteLiveStatusTokenReceiptV1({
        result: outcome.result,
        occurredAt,
        ...(delivery === undefined ? {} : { delivery }),
      }),
    );
  }
  if (handoff.request.method === "DELETE") {
    decodeBounded(decodeRemoteLiveStatusTokenClearV1, await readJsonObject(handoff.request));
    requireActiveSession();
    const outcome = store.clearLiveStatus({ hostId, deviceId });
    options.onLiveStatusTokenChanged?.({ hostId, deviceId });
    return jsonResponse(
      200,
      decodeRemoteLiveStatusTokenReceiptV1({ result: outcome.result, occurredAt }),
    );
  }
  throw new RemoteHttpAuthFailure(400, "invalid");
}

async function handleSelfServiceRoute(
  handoff: RemoteClientPrincipalHandoff,
  route: RemoteRouteDefinition,
  sessionId: string,
  options: RemoteHttpAuthenticationOptions,
  _abortSignal: AbortSignal,
): Promise<Response> {
  const service = options.credentialSelfService;
  if (service === undefined) throw new RemoteHttpAuthFailure(503, "unavailable");
  const commandId = handoff.requestFacts.commandId;
  if (commandId === undefined) throw new RemoteHttpAuthFailure(400, "invalid");
  if (handoff.principal.kind !== "remote-device") {
    throw new RemoteHttpAuthFailure(403, "invalid");
  }
  const { hostId, deviceId, credentialGeneration } = handoff.principal;
  const sessionIdDigest = sha256Hex(sessionId);
  // S3: Clear the cookie on sign-out, revoke, AND rotate — rotation invalidates
  // the current session and the client must re-authenticate with the new key.
  const clearCookie =
    route.id === REMOTE_AUTH_ROUTE_IDS.signOut ||
    route.id === REMOTE_AUTH_ROUTE_IDS.revokeSelf ||
    route.id === REMOTE_AUTH_ROUTE_IDS.rotateKey;
  try {
    let receipt: RemoteSelfServiceReceipt;
    // S3: Track defense-in-depth registry cancellation results separately so
    // they can be aggregated with the lifecycle outcome.
    let defenseResult: { canceled: number; cancelHookFailures: number } = {
      canceled: 0,
      cancelHookFailures: 0,
    };
    if (route.id === REMOTE_AUTH_ROUTE_IDS.signOut) {
      decodeBounded(decodeRemoteSelfServiceEmptyBodyV1, await readJsonObject(handoff.request));
      receipt = service.signOut({ commandId, hostId, deviceId, sessionIdDigest });
      // Defense-in-depth: cancel the registry entry for this session even if
      // the lifecycle service's onSessionsInvalidated callback already did.
      if (options.requestRegistry !== undefined) {
        defenseResult = options.requestRegistry.cancelBySession(sessionIdDigest);
      }
    } else if (route.id === REMOTE_AUTH_ROUTE_IDS.rotateKey) {
      const body = decodeBounded(
        decodeRemoteKeyRotationRequestV1,
        await readJsonObject(handoff.request),
      );
      receipt = service.selfRotateDevice({
        commandId,
        hostId,
        deviceId,
        credentialGeneration,
        newDeviceKeyFingerprint: body.newDeviceKeyFingerprint,
        newDevicePublicKey: body.newDevicePublicKey,
        newKeyProof: body.newKeyProof,
      });
      // Rotation invalidates all sessions for the device.
      if (options.requestRegistry !== undefined) {
        defenseResult = options.requestRegistry.cancelByDevice({ hostId, deviceId });
      }
    } else if (route.id === REMOTE_AUTH_ROUTE_IDS.revokeSelf) {
      decodeBounded(decodeRemoteSelfServiceEmptyBodyV1, await readJsonObject(handoff.request));
      receipt = service.selfRevokeDevice({ commandId, hostId, deviceId });
      // Revocation invalidates all sessions for the device.
      if (options.requestRegistry !== undefined) {
        defenseResult = options.requestRegistry.cancelByDevice({ hostId, deviceId });
      }
    } else {
      throw new RemoteHttpAuthFailure(503, "unavailable");
    }
    // S3: Aggregate lifecycle + defense cancellation outcomes. If any
    // cancellation failed, the work may continue — never imply success.
    const lifecycleFailures = receipt.cancellation?.cancelHookFailures ?? 0;
    const totalFailures = lifecycleFailures + defenseResult.cancelHookFailures;
    if (totalFailures > 0) {
      // The durable action committed but cancellation did not fully reach
      // all in-flight work. Return 503 so the client retries. The cookie is
      // cleared because the durable action invalidated the current session.
      throw new RemoteHttpAuthFailure(503, "unavailable", clearCookie);
    }
    const wire = decodeRemoteSelfServiceReceiptV1({
      commandId: receipt.commandId,
      result: receipt.result,
      occurredAt: receipt.occurredAt,
    });
    return jsonResponse(200, wire, clearCookie ? { "set-cookie": CLEARING_COOKIE } : {});
  } catch (error) {
    // S3: If the error is already a RemoteHttpAuthFailure with clearCookie,
    // propagate it as-is so the cookie clearing header survives.
    if (error instanceof RemoteHttpAuthFailure && error.clearSession) {
      throw error;
    }
    throw mapCredentialServiceError(error);
  }
}

function mapCredentialServiceError(error: unknown): RemoteHttpAuthFailure {
  if (error instanceof RemoteHttpAuthFailure) return error;
  const category = (error as Partial<RemoteCredentialServiceError> | null)?.category;
  if (category === "invalid") return new RemoteHttpAuthFailure(400, "invalid");
  if (category === "not-found") return new RemoteHttpAuthFailure(401, "unauthorized", true);
  if (category === "conflict") return new RemoteHttpAuthFailure(409, "invalid");
  return new RemoteHttpAuthFailure(503, "unavailable");
}

/**
 * S1: Combines multiple abort signals into one. If any source signal aborts,
 * the combined signal aborts synchronously. This merges client-disconnect
 * (request.signal) with registry cancellation so the product handler sees a
 * single signal that fires on either event.
 */
function combineAbortSignals(...signals: ReadonlyArray<AbortSignal | undefined>): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal === undefined) continue;
    if (signal.aborted) {
      controller.abort(signal.reason);
      return controller.signal;
    }
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

/**
 * S1: Returns a new Request with the given abort signal bound. The fetch
 * runtime observes request.signal for cancellation; binding the combined
 * signal ensures the handler's downstream work (fetch calls, etc.) aborts
 * when the registry or client disconnects.
 */
function bindAbortSignal(request: Request, signal: AbortSignal): Request {
  // If the request already has the same signal, no-op.
  if (request.signal === signal) return request;
  return new Request(request, { signal });
}

/**
 * B4: Wraps a product dispatch response so the registry entry is released only
 * after the body stream closes, errors, completes, or is canceled. For
 * non-streaming responses (null/locked body), release is immediate.
 *
 * Cancellation authority: the AbortController signal (fired by the registry
 * cancel hook) is the authoritative cancellation signal. When it fires, the
 * wrapper errors the stream (preventing further client bytes) and releases
 * the registry entry exactly once. The underlying `source.cancel()` call is
 * best-effort — it tells the upstream body to stop producing bytes, but its
 * completion or rejection is NOT observable to the registry or lifecycle
 * service. The registry hook only knows that `AbortController.abort()` was
 * called, which is the truthful cancellation boundary.
 */
function wrapResponseForRegistryRelease(
  response: Response,
  registryRelease: (() => void) | undefined,
  abortController: AbortController,
): Response {
  if (registryRelease === undefined) return response;
  const body = response.body;
  // No body or already-locked body: release immediately.
  if (body === null || body.locked) {
    registryRelease();
    return response;
  }
  const release = registryRelease;
  let released = false;
  const doRelease = (): void => {
    if (released) return;
    released = true;
    release();
  };
  // Build a new ReadableStream that reads from the original body, checks the
  // abort signal on each chunk, and releases the registry entry on
  // completion, error, or cancellation.
  const source = body.getReader();
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const wrapped = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
    async pull(controller) {
      if (abortController.signal.aborted) {
        controller.error(new Error("Request canceled."));
        doRelease();
        return;
      }
      try {
        const { done, value } = await source.read();
        if (done) {
          controller.close();
          doRelease();
          return;
        }
        if (abortController.signal.aborted) {
          controller.error(new Error("Request canceled."));
          doRelease();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        doRelease();
      }
    },
    cancel() {
      // B4: Consumer cancellation — best-effort upstream cancel. The
      // authoritative cancellation signal is the AbortController, which the
      // registry hook fires. Release exactly once regardless of upstream
      // cancel outcome.
      source.cancel("Request canceled.").catch(() => {});
      doRelease();
    },
  });
  // B4: Proactively error the stream when the abort signal fires, even if
  // the consumer is not actively pulling. This prevents further client bytes.
  // The authoritative cancellation is the abort signal itself; source.cancel()
  // is best-effort and its rejection is not surfaced to the registry.
  abortController.signal.addEventListener(
    "abort",
    () => {
      source.cancel("Request canceled.").catch(() => {});
      try {
        streamController?.error(new Error("Request canceled."));
      } catch {
        // Controller may already be closed/errored.
      }
      doRelease();
    },
    { once: true },
  );
  return new Response(wrapped, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function readJsonObject(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
}

async function authenticateRequest(
  request: Request,
  sessionId: string,
  sessionFacts: Pick<
    RemoteSessionFacts,
    | "hostId"
    | "deviceId"
    | "credentialGeneration"
    | "origin"
    | "protocolVersion"
    | "capabilityDigest"
  >,
  transport: RequestTransportFacts,
  verifier: RemoteRequestVerifier,
  route: RemoteRouteDefinition | undefined,
): Promise<RemoteClientPrincipalHandoff & { readonly body: Uint8Array }> {
  // A request relayed to a dev server is the page's own: its query keeps the
  // order and form the page wrote (the proof signs the canonical form), any
  // media type passes, and its body budget is the relay route's.
  const relay = route?.relaysDevServer === true;
  const method = request.method.toUpperCase();
  if (!/^[A-Z][A-Z0-9-]{0,15}$/.test(method)) throw new RemoteHttpAuthFailure(400, "invalid");
  const safe = SAFE_METHODS.has(method);

  // A session stays on the origin it was negotiated on. With one origin per
  // host this always held; a host that serves several private addresses must
  // not let a session made on one be used on another. An agent grant's
  // session names no address, so it keeps answering on every one.
  if (
    sessionFacts.origin !== AGENT_ACCESS_ORIGIN &&
    new URL(request.url).origin !== sessionFacts.origin
  ) {
    throw new RemoteHttpAuthFailure(401, "unauthorized");
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== sessionFacts.origin) {
    throw new RemoteHttpAuthFailure(401, "unauthorized");
  }
  if (!safe && origin !== sessionFacts.origin) {
    throw new RemoteHttpAuthFailure(401, "unauthorized");
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!safe && fetchSite !== "same-origin") {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  if (safe && fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }

  const url = new URL(request.url);
  const canonicalPathQuery = canonicalizeRemotePathQuery(`${url.pathname}${url.search}`);
  if (
    canonicalPathQuery === undefined ||
    (!relay && canonicalPathQuery !== `${url.pathname}${url.search}`) ||
    // The path itself is already canonical; only a query may differ in form.
    (relay && canonicalPathQuery.split("?", 1)[0] !== url.pathname)
  ) {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }

  const envelope = decodeProofEnvelope(request.headers);

  let csrfDigest: string | undefined;
  let commandId: string | undefined;
  if (!safe) {
    const csrf = boundedHeader(request.headers, "x-octant-csrf", {
      maxLength: MAX_CSRF_LENGTH,
      pattern: BASE64URL_PATTERN,
      missingStatus: 401,
    });
    csrfDigest = sha256Hex(csrf);
    const commandIdHeader = request.headers.get("x-octant-command-id");
    if (commandIdHeader === null || !COMMAND_ID_PATTERN.test(commandIdHeader)) {
      throw new RemoteHttpAuthFailure(400, "invalid");
    }
    commandId = commandIdHeader;
  }

  // A route that declares its own body budget (dev-server relays, attachment
  // uploads, Files saves, and bounded multi-file bootstrap landing) uses it;
  // other product routes keep the default 1 MiB ceiling.
  const bodyBudget = relay
    ? (route?.maxBodyBytes ?? 0)
    : (route?.maxBodyBytes ?? MAX_AUTHENTICATED_BODY_BYTES);
  const body = await readBoundedBody(request, safe ? 0 : bodyBudget, safe ? 400 : 413);
  if (safe && body.byteLength > 0) throw new RemoteHttpAuthFailure(400, "invalid");
  if (!safe && !relay) {
    const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    // The outer route policy owns per-route media types (Code evidence is text).
    // Keep the conservative defaults for callers without a classified route.
    const allowed = route?.allowedContentTypes;
    if (
      contentType === undefined ||
      !(allowed === undefined
        ? BODY_CONTENT_TYPES.has(contentType)
        : route?.acceptsAnyAttachmentType === true
          ? routeAcceptsAttachmentType(route, contentType)
          : allowed.includes(contentType))
    ) {
      throw new RemoteHttpAuthFailure(400, "invalid");
    }
  }

  const bodyDigest = sha256Hex(body);
  if (
    envelope.method !== method ||
    envelope.canonicalPathQuery !== canonicalPathQuery ||
    envelope.bodyDigest !== bodyDigest ||
    envelope.csrfDigest !== csrfDigest
  ) {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }

  const result = issueWithServiceErrors(() =>
    verifier.verifyRequest({
      hostId: sessionFacts.hostId,
      deviceId: sessionFacts.deviceId,
      sessionId,
      credentialGeneration: sessionFacts.credentialGeneration,
      origin: sessionFacts.origin,
      protocolVersion: sessionFacts.protocolVersion,
      proof: {
        method,
        canonicalPathQuery,
        bodyDigest,
        ...(csrfDigest === undefined ? {} : { csrfDigest }),
        timestamp: envelope.timestamp,
        nonce: envelope.nonce,
        signature: envelope.signature,
      },
    }),
  );

  const principal: RemoteClientPrincipal = {
    kind: "remote-device",
    hostId: result.hostId,
    deviceId: result.deviceId,
    credentialGeneration: result.credentialGeneration,
    origin: result.origin,
    protocolVersion: result.protocolVersion,
    capabilityDigest: sessionFacts.capabilityDigest,
    sessionId: result.sessionId,
  };
  const requestFacts: RemoteVerifiedRequestFacts = Object.freeze({
    method,
    canonicalPathQuery,
    bodyDigest,
    ...(commandId === undefined ? {} : { commandId }),
    transport,
  });
  // Safe methods never carry a body (rejected above), so a body built from the
  // hashed bytes always accompanies a method that permits one; unsafe methods
  // keep a non-null stream even when the prepared body is zero-length.
  const forwardInit: RequestInit = { headers: strippedHeaders(request.headers) };
  if (!safe) forwardInit.body = body as BodyInit;
  const forwarded = new Request(request, forwardInit);
  return { request: forwarded, principal, freshness: result.freshness, requestFacts, body };
}

const SOURCE_CLASSES: ReadonlySet<string> = new Set(["loopback", "lan-private", "tailscale"]);
const SOURCE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

function requireTransportFacts(input: unknown): RequestTransportFacts {
  const candidate = input as Partial<RequestTransportFacts> | null | undefined;
  if (
    candidate === null ||
    candidate === undefined ||
    candidate.listenerTrust !== "remote" ||
    typeof candidate.sourceClass !== "string" ||
    !SOURCE_CLASSES.has(candidate.sourceClass) ||
    typeof candidate.sourceKey !== "string" ||
    !SOURCE_KEY_PATTERN.test(candidate.sourceKey)
  ) {
    throw new RemoteHttpAuthFailure(503, "unavailable");
  }
  return Object.freeze({
    listenerTrust: candidate.listenerTrust,
    sourceClass: candidate.sourceClass,
    sourceKey: candidate.sourceKey,
  });
}

const STRIPPED_HEADER_NAMES: ReadonlySet<string> = new Set([
  "cookie",
  "x-octant-device-proof",
  "x-octant-csrf",
  "origin",
  "authorization",
  "proxy-authorization",
  "forwarded",
  "x-real-ip",
  "x-client-cert",
  "x-forwarded-client-cert",
  "ssl-client-cert",
]);

function strippedHeaders(headers: Headers): Headers {
  const result = new Headers();
  for (const [name, value] of headers) {
    const normalized = name.toLowerCase();
    if (
      STRIPPED_HEADER_NAMES.has(normalized) ||
      normalized.startsWith("sec-fetch-") ||
      normalized.startsWith("x-forwarded-")
    ) {
      continue;
    }
    result.set(name, value);
  }
  return result;
}

function decodeProofEnvelope(headers: Headers): RemoteRequestProofV1 {
  const raw = headers.get("x-octant-device-proof");
  if (raw === null) throw new RemoteHttpAuthFailure(401, "unauthorized");
  if (raw.length === 0 || raw.length > MAX_PROOF_HEADER_LENGTH || !BASE64URL_PATTERN.test(raw)) {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(raw, "base64url");
  } catch {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  if (
    bytes.length === 0 ||
    bytes.length > MAX_PROOF_JSON_BYTES ||
    bytes.toString("base64url") !== raw
  ) {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  try {
    return decodeRemoteRequestProofV1(parsed);
  } catch {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
}

function readSessionCookie(headers: Headers, cookieName = REMOTE_SESSION_COOKIE): string {
  const header = headers.get("cookie");
  if (header === null) throw new RemoteHttpAuthFailure(401, "unauthorized");
  if (header.length > MAX_COOKIE_HEADER_LENGTH) {
    throw new RemoteHttpAuthFailure(400, "invalid", true);
  }
  let value: string | undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    if (part.slice(0, separator).trim() !== cookieName) continue;
    if (value !== undefined) throw new RemoteHttpAuthFailure(400, "invalid", true);
    value = part.slice(separator + 1).trim();
  }
  if (value === undefined || value === "") throw new RemoteHttpAuthFailure(401, "unauthorized");
  return value;
}

function boundedHeader(
  headers: Headers,
  name: string,
  options: {
    readonly maxLength: number;
    readonly pattern?: RegExp;
    readonly missingStatus: 400 | 401;
  },
): string {
  const value = headers.get(name);
  if (value === null) throw new RemoteHttpAuthFailure(options.missingStatus, "unauthorized");
  if (
    value.length === 0 ||
    value.length > options.maxLength ||
    (options.pattern !== undefined && !options.pattern.test(value))
  ) {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  return value;
}

function readJsonBody(request: Request): Promise<unknown> {
  return readBoundedBody(request, MAX_BODY_BYTES, 400).then((body) => {
    try {
      return JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new RemoteHttpAuthFailure(400, "invalid");
    }
  });
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
  overLimitStatus: 400 | 413,
): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^(?:0|[1-9][0-9]*)$/.test(declared)) {
      throw new RemoteHttpAuthFailure(400, "invalid");
    }
    const parsed = Number.parseInt(declared, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > maxBytes) {
      throw new RemoteHttpAuthFailure(overLimitStatus, "too-large");
    }
  }
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overflow = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        overflow = true;
        break;
      }
      chunks.push(value);
    }
  } catch {
    // Release authority synchronously; cancel the upstream stream best-effort
    // so a hostile never-settling cancel() cannot hold the HTTP response.
    void reader.cancel().catch(() => undefined);
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
  if (overflow) {
    void reader.cancel().catch(() => undefined);
    throw new RemoteHttpAuthFailure(overLimitStatus, "too-large");
  }
  reader.releaseLock();
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0] as Uint8Array;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function decodeBounded<T>(decode: (input: unknown) => T, input: unknown): T {
  try {
    return decode(input);
  } catch {
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
}

function issueWithServiceErrors<T>(
  run: () => T,
  options: { readonly exposeLifecycleReason?: boolean } = {},
): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof RemoteRequestProofError) {
      throw new RemoteHttpAuthFailure(
        error.category === "unavailable" ? 503 : 401,
        error.category === "unavailable" ? "unavailable" : "unauthorized",
        error.category === "expired",
        options.exposeLifecycleReason === false ? undefined : error.reasonCode,
      );
    }
    throw new RemoteHttpAuthFailure(400, "invalid");
  }
}

type RemoteSessionKind = "product" | "server-proxy";

function mapFailure(error: unknown, session: RemoteSessionKind = "product"): Response {
  if (error instanceof RemoteHttpAuthFailure) {
    return failureResponse(
      error.status,
      error.category,
      error.clearSession,
      error.reasonCode,
      session,
    );
  }
  return failureResponse(503, "unavailable", false, undefined, session);
}

function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...extraHeaders },
  });
}

function failureResponse(
  status: number,
  category: RemoteAuthFailureCategory,
  clearSession = false,
  reasonCode?: RemoteAuthFailureReason,
  session: RemoteSessionKind = "product",
): Response {
  return jsonResponse(
    status,
    {
      product: "Octant",
      status: "rejected",
      category,
      ...(reasonCode === undefined ? {} : { reasonCode }),
      message:
        reasonCode === REMOTE_ACCESS_PAUSED_REASON
          ? "Remote access is paused on this computer. Resume it in Settings there."
          : "Remote request rejected.",
    },
    {
      ...(category === "rate-limited"
        ? {
            "retry-after": session === "server-proxy" ? SERVER_PROXY_RETRY_AFTER_SECONDS : "60",
          }
        : {}),
      ...(clearSession
        ? { "set-cookie": session === "server-proxy" ? CLEARING_PROXY_COOKIE : CLEARING_COOKIE }
        : {}),
    },
  );
}

function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
