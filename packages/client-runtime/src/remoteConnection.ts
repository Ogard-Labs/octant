// Single-host remote connection state machine and
// origin-scoped device-key possession.
//
// This module owns the client-runtime connection lifecycle:
// connecting -> negotiating -> authenticating -> ready, with stale,
// reconnecting, incompatible, unauthorized, and unavailable terminal/recovery
// states. It proves possession of a non-exportable browser device key by
// signing v1 challenge and per-request proofs, renews short sessions, and
// stops (clearing authority) on host identity/key mismatch.
//
// Boundaries:
// - The client NEVER grants authority. It only states identity claims that the
//   server verifies before deriving the principal. The durable credential is
//   the non-exportable device key plus the host's device record, never a bearer
//   token. There is no localStorage fallback and no exportable secret.
// - Replay/cursor resume and command correlation/receipt lookup are separate
//   concerns. This module generates a per-mutation command ID header so
//   the server can record idempotent identity, but it does not reissue
//   ambiguous mutations or query results.

import {
  DEVICE_ACCESS_LEVEL_REFUSED_REASON,
  REMOTE_ACCESS_PAUSED_REASON,
  REMOTE_SECURITY_FLOOR,
  HostHelloV1,
  NegotiatedProtocolV1,
  RemoteAuthChallengeV1,
  PairingStatusResultV1,
  RemoteSessionResponseV1,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  MANUAL_HOST_UPDATE_MESSAGE,
  UPDATE_CLIENT_MESSAGE,
  UNKNOWN_HOST_PROTOCOL_MESSAGE,
  buildRemoteChallengeProofPayload,
  buildRemoteRequestProofPayload,
  buildRemoteServerProxySessionProofPayload,
  canonicalizeRemotePathQuery,
  negotiateRemoteProtocol,
  sessionExpiry,
  shouldRotateSession,
} from "@octant/domain";
import { bindFetchPort } from "./bindFetchPort";
import {
  carriedByRelay,
  dialledOriginOf,
  hostRelayOf,
  markCarriedByRelay,
} from "./hostConnectionFailure";
import {
  createHelloClientNonce,
  HOST_HELLO_OUTDATED_STATUS,
  HOST_OUTDATED_MESSAGE,
  hostHelloUrl,
  verifyHostHello,
  type PinnedHostIdentity,
} from "./hostHelloVerification";

const SESSION_COOKIE_NAME = "__Secure-octant-remote-session";
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const CLIENT_PROTOCOL_RANGE = { min: 1, max: 1 } as const;
const CLIENT_BROWSER_CAPABILITIES = ["webcrypto"] as const;
const UTF8_ENCODER = new TextEncoder();
/** SHA-256 of the empty byte sequence, lowercase hex. */
const EMPTY_BODY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/**
 * Header names owned by the connection. Caller-supplied values for these are
 * always overwritten with the authoritative value — a caller must never be able
 * to override the session cookie, device proof, CSRF token, command id, origin,
 * sec-fetch-site, or content-type.
 */
const RESERVED_HEADERS = new Set([
  "origin",
  "sec-fetch-site",
  "cookie",
  "x-octant-device-proof",
  "x-octant-csrf",
  "x-octant-command-id",
  "content-type",
]);

// ── State machine ───────────────────────────────────────────────────────────

export type RemoteConnectionState =
  | "disconnected"
  | "connecting"
  | "negotiating"
  | "authenticating"
  | "ready"
  | "stale"
  | "reconnecting"
  | "incompatible"
  | "unauthorized"
  | "unavailable";

// ── Device key possession ───────────────────────────────────────────────────

export interface DevicePublicKey {
  /** SPKI PEM envelope for an EC P-256 key. Never includes private key material. */
  readonly publicKeyPem: string;
  /** SHA-256 of the canonical SPKI DER, lowercase hex. */
  readonly fingerprint: string;
}

/**
 * Origin-scoped non-exportable device key. The private key never leaves the
 * underlying WebCrypto/IndexedDB store; callers only receive the public key and
 * a signing port that returns base64url ieee-p1363 signatures.
 */
export interface DeviceKeyStore {
  /** Load the existing non-exportable key, or create a new one for pairing. */
  loadOrCreate(): Promise<DevicePublicKey>;
  /** Returns the current public key if a key exists. */
  current(): Promise<DevicePublicKey | undefined>;
  /** Sign a payload with the non-exportable private key (base64url ieee-p1363). */
  sign(payload: string): Promise<string>;
  /** Clear the stored key. Browser storage loss requires re-pairing. */
  clear(): Promise<void>;
}

// ── Device identity (non-secret, origin-scoped metadata) ────────────────────

export interface DeviceIdentity {
  readonly hostId: string;
  readonly deviceId: string;
  readonly credentialGeneration: number;
  /** Trust-on-first-use anchor for reconnect host identity verification. */
  readonly hostKeyFingerprint: string;
}

// ── Session facts (in-memory only; never persisted to localStorage) ─────────

export interface RemoteSessionFacts {
  /** The verified hello for this sign-in, including after an in-place reconnect. */
  readonly serverBuildVersion?: string;
  readonly hostId: string;
  readonly deviceId: string;
  readonly sessionId: string;
  readonly credentialGeneration: number;
  readonly origin: string;
  readonly protocolVersion: number;
  readonly authenticationVersion: number;
  readonly capabilityDigest: string;
  readonly csrfToken: string;
  readonly issuedAt: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
}

// ── Configuration ───────────────────────────────────────────────────────────

export interface PairingCredentials {
  readonly ticketId: string;
  readonly ticketProof: string;
  readonly deviceLabel: string;
}

export interface KnownDevice {
  readonly hostId: string;
  readonly deviceId: string;
  readonly credentialGeneration: number;
  readonly hostKeyFingerprint: string;
}

export interface VerifiedInitialHostHello {
  readonly hello: HostHelloV1;
  readonly clientNonce: string;
  readonly origin: string;
  readonly carriedByRelay?: boolean;
}

export interface RemoteConnectionConfig {
  /** Exact configured HTTPS origin. Never wildcarded or inferred. */
  readonly origin: string;
  readonly webBuildVersion: string;
  readonly fetch: typeof globalThis.fetch;
  readonly deviceKey: DeviceKeyStore;
  readonly browserCapabilities?: readonly string[];
  /** Pairing ticket for first-time enrollment. */
  readonly pairing?: PairingCredentials;
  /** Previously paired device identity for reconnect without re-pairing. */
  readonly knownDevice?: KnownDevice;
  /**
   * Optional already-proven host hello from a caller (such as `RemoteSessionBridge`)
   * so the initial `connect()` reuses its fresh nonce instead of issuing a duplicate
   * `/api/remote/hello` round-trip. Consumed once; reconnect/refresh always fetch anew.
   */
  readonly initialHello?: VerifiedInitialHostHello;
  /** Per-request timeout for handshake and renewal calls; defaults to 15 seconds. */
  readonly requestTimeoutMs?: number;
  readonly now?: () => number;
  readonly randomUuid?: () => string;
}

export interface AuthenticatedRequestInput {
  readonly method: string;
  readonly path: string;
  /** A reviewed operation can become stale during renewal or signing. */
  readonly sessionCurrent?: () => boolean;
  readonly query?: string;
  /** JSON string or raw bytes (attachment upload). */
  readonly body?: string | Uint8Array;
  readonly headers?: Record<string, string>;
  /** Abort in-flight fetch (NDJSON subscribe / cancel). */
  readonly signal?: AbortSignal;
  /**
   * Authoritative content-type for mutating requests. Defaults to
   * application/json. Use image/* / application/pdf for chat attachments.
   */
  readonly contentType?: string;
}

// ── Errors ──────────────────────────────────────────────────────────────────

export type RemoteConnectionErrorCategory =
  | "incompatible"
  | "unauthorized"
  | "unavailable"
  | "invalid"
  | "host-changed";

export type RemoteReauthReason = "expired" | "revoked" | "lost-key";
export type RemoteConnectionReason =
  | RemoteReauthReason
  | "client-too-old"
  | "host-outdated"
  | "host-changed"
  | typeof REMOTE_ACCESS_PAUSED_REASON;

/**
 * What a person reads when the host refused a request for a reason that is
 * theirs to change, not a lost credential: the host's remote access is paused,
 * or the access level they chose for this device does not reach the action.
 * Anything else answers nothing, and the caller shows its own words.
 */
export function remoteRefusalCopy(body: unknown): string | undefined {
  const reasonCode =
    typeof body === "object" && body !== null && "reasonCode" in body ? body.reasonCode : undefined;
  if (reasonCode === REMOTE_ACCESS_PAUSED_REASON) {
    return "Remote access is paused on this computer. Resume it in Settings there to reconnect.";
  }
  if (reasonCode === DEVICE_ACCESS_LEVEL_REFUSED_REASON) {
    return "This device's access level doesn't allow that. Change it in Settings on the computer.";
  }
  return undefined;
}

/** Which part of the host's own protocol stopped: its signed hello, or the sign-in after it. */
export type RemoteConnectionStage = "identity" | "session";

export class RemoteConnectionError extends Error {
  readonly category: RemoteConnectionErrorCategory;
  readonly reasonCode: RemoteConnectionReason | undefined;
  /** Set when the host asked this device to wait; the device is still paired. */
  readonly retryAfterMs: number | undefined;
  /** Set where the connection knows which step it was on. */
  readonly stage: RemoteConnectionStage | undefined;

  constructor(
    category: RemoteConnectionErrorCategory,
    message: string,
    reasonCode?: RemoteConnectionReason,
    retryAfterMs?: number,
    context?: { readonly stage?: RemoteConnectionStage; readonly cause?: unknown },
  ) {
    super(message, context?.cause === undefined ? undefined : { cause: context.cause });
    this.name = "RemoteConnectionError";
    this.category = category;
    this.reasonCode = reasonCode;
    this.retryAfterMs = retryAfterMs;
    this.stage = context?.stage;
  }
}

/** Errors that name no step: a request that timed out. */
const STEPLESS_ERRORS = new WeakSet<RemoteConnectionError>();

function timedOutError(): RemoteConnectionError {
  const error = new RemoteConnectionError("unavailable", "Remote host request timed out.");
  STEPLESS_ERRORS.add(error);
  return error;
}

/**
 * Runs one step of the connection and names its stage on a connection error
 * that names none. A transport failure passes through unchanged: it already
 * says where it stopped.
 */
export async function atConnectionStage<T>(
  stage: RemoteConnectionStage,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof RemoteProtocolStatusError && error.stage === undefined) {
      throw new RemoteProtocolStatusError(error.status, error.reasonCode, stage);
    }
    // A timeout or a busy host says nothing about which step failed: the
    // request may have hung anywhere, and a host that rate limits answers
    // before any step is judged. Naming the step would blame it.
    if (
      error instanceof RemoteConnectionError &&
      error.stage === undefined &&
      error.retryAfterMs === undefined &&
      !STEPLESS_ERRORS.has(error)
    ) {
      throw new RemoteConnectionError(
        error.category,
        error.message,
        error.reasonCode,
        error.retryAfterMs,
        { stage, ...(error.cause === undefined ? {} : { cause: error.cause }) },
      );
    }
    throw error;
  }
}

/** The host's own pairing window is one minute, so that is the wait when it names none. */
const DEFAULT_RATE_LIMIT_RETRY_MS = 60_000;
const MAX_RATE_LIMIT_RETRY_MS = 5 * 60_000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000;

/**
 * A host that answered 429 has rate limited this device; it has not rejected
 * it. The pre-auth hello shares the pairing budget, so a paired browser that
 * reloads a few times in a minute is refused here while its credential is
 * still good. The error stays `unavailable` so nothing clears the pairing, and
 * carries the wait the host named.
 */
export function rateLimitedConnectionError(retryAfter: string | null): RemoteConnectionError {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  const retryAfterMs =
    Number.isFinite(seconds) && seconds > 0
      ? Math.min(Math.ceil(seconds) * 1000, MAX_RATE_LIMIT_RETRY_MS)
      : DEFAULT_RATE_LIMIT_RETRY_MS;
  return new RemoteConnectionError(
    "unavailable",
    "The host is busy. Octant will try again shortly.",
    undefined,
    retryAfterMs,
  );
}

// ── Connection ──────────────────────────────────────────────────────────────

type StateListener = (state: RemoteConnectionState, failure?: RemoteConnectionError) => void;

export interface RemoteConnection {
  readonly state: () => RemoteConnectionState;
  readonly onStateChange: (listener: StateListener) => () => void;
  /** Pair (if ticket supplied) or reconnect a known device to ready. */
  readonly connect: () => Promise<void>;
  /** Re-establish a session from stale/disconnected after network loss. */
  readonly reconnect: () => Promise<void>;
  /** Mark stale and clear the in-memory session; retain device identity. */
  readonly disconnect: () => void;
  /** Renew the short-lived session without re-pairing. */
  readonly refresh: () => Promise<void>;
  /** The connection supervisor uses this to renew a session spent in background. */
  readonly renewIfSpent: () => Promise<void>;
  readonly session: () => RemoteSessionFacts | undefined;
  readonly deviceIdentity: () => DeviceIdentity | undefined;
  /** Swap the fetch port (used for tests and listener retargeting). */
  readonly updateFetch: (fetch: typeof globalThis.fetch) => void;
  /** Send an authenticated product request with a per-request device proof. */
  readonly authenticatedFetch: (input: AuthenticatedRequestInput) => Promise<Response>;
  /**
   * Prove this device's key over the proxy transcript and return a proxy
   * session: the one session that reaches the host's dev-server proxy route
   * and nothing else. The product session and this connection's state are
   * left as they are, and a refusal here clears neither.
   */
  readonly issueServerProxySession: () => Promise<RemoteSessionFacts>;
}

export function createRemoteConnection(config: RemoteConnectionConfig): RemoteConnection {
  const now = config.now ?? (() => Date.now());
  const randomUuid = config.randomUuid ?? (() => globalThis.crypto.randomUUID());
  const requestTimeoutMs =
    config.requestTimeoutMs !== undefined &&
    Number.isFinite(config.requestTimeoutMs) &&
    config.requestTimeoutMs > 0
      ? config.requestTimeoutMs
      : DEFAULT_HANDSHAKE_TIMEOUT_MS;
  let fetch = bindFetchPort(config.fetch);
  let state: RemoteConnectionState = "disconnected";
  // A hello sent to the primary may be answered on another of the host's
  // routes; that sign-in and every request on its session then stay on that
  // route, because the host binds a session to the origin it was made on.
  // Each sign-in carries its own origin, so a proxy session or a refresh
  // never moves a live session's requests.
  let session: RemoteSessionFacts | undefined;
  let sessionTiming: ParsedSessionTiming | undefined;
  let sessionCsrfDigestPromise: Promise<string> | undefined;
  let pendingInitialHello: VerifiedInitialHostHello | undefined = config.initialHello;
  let deviceIdentity: DeviceIdentity | undefined = config.knownDevice;
  let renewal: Promise<void> | undefined;
  let generation = 0;
  let activeAttempt: AbortController | undefined;
  const listeners = new Set<StateListener>();

  const setSession = (next: RemoteSessionFacts | undefined): void => {
    session = next;
    sessionTiming =
      next === undefined
        ? undefined
        : {
            idleExpiresAtMs: Date.parse(next.idleExpiresAt),
            absoluteExpiresAtMs: Date.parse(next.absoluteExpiresAt),
          };
    sessionCsrfDigestPromise = undefined;
  };

  const csrfDigestForSession = (active: RemoteSessionFacts): Promise<string> => {
    if (sessionCsrfDigestPromise === undefined || session !== active) {
      const computed = cryptoSubtleDigest(UTF8_ENCODER.encode(active.csrfToken)).then(toHex);
      if (session === active) sessionCsrfDigestPromise = computed;
      return computed;
    }
    return sessionCsrfDigestPromise;
  };

  const setState = (next: RemoteConnectionState, failure?: RemoteConnectionError): void => {
    state = next;
    for (const listener of listeners) listener(next, failure);
  };

  const supersededAttemptError = (): RemoteConnectionError =>
    new RemoteConnectionError("unavailable", "Remote connection attempt was superseded.");

  const beginAttempt = (): {
    readonly token: number;
    readonly controller: AbortController;
    readonly signal: AbortSignal;
  } => {
    activeAttempt?.abort(supersededAttemptError());
    const controller = new AbortController();
    activeAttempt = controller;
    generation += 1;
    return { token: generation, controller, signal: controller.signal };
  };

  const finishAttempt = (controller: AbortController): void => {
    if (activeAttempt === controller) activeAttempt = undefined;
  };

  const assertCurrentAttempt = (token: number): void => {
    if (token !== generation) throw supersededAttemptError();
  };

  // Whether the last answer the host gave came through the hub's relay.
  let lastCarriedByRelay = false;
  const fetchWithTimeout = async (
    url: string,
    init: RequestInit,
    attemptSignal?: AbortSignal,
  ): Promise<Response> => {
    const controller = new AbortController();
    let timedOut = false;
    const onAttemptAbort = (): void => {
      controller.abort(attemptSignal?.reason ?? supersededAttemptError());
    };
    if (attemptSignal !== undefined) {
      if (attemptSignal.aborted) {
        throw attemptSignal.reason instanceof RemoteConnectionError
          ? attemptSignal.reason
          : supersededAttemptError();
      }
      attemptSignal.addEventListener("abort", onAttemptAbort, { once: true });
    }
    let onAbortPromise: (() => void) | undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbortPromise = () => {
        if (timedOut) {
          reject(timedOutError());
          return;
        }
        reject(
          controller.signal.reason instanceof RemoteConnectionError
            ? controller.signal.reason
            : supersededAttemptError(),
        );
      };
      controller.signal.addEventListener("abort", onAbortPromise, { once: true });
    });
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort(timedOutError());
    }, requestTimeoutMs);
    try {
      const response = await Promise.race([
        fetch(url, { ...init, signal: controller.signal }),
        abortPromise,
      ]);
      lastCarriedByRelay = carriedByRelay(response);
      return response;
    } catch (error) {
      lastCarriedByRelay = false;
      if (timedOut) {
        throw timedOutError();
      }
      if (controller.signal.aborted && controller.signal.reason instanceof RemoteConnectionError) {
        throw controller.signal.reason;
      }
      throw error;
    } finally {
      globalThis.clearTimeout(timer);
      if (attemptSignal !== undefined) {
        attemptSignal.removeEventListener("abort", onAttemptAbort);
      }
      if (onAbortPromise !== undefined) {
        controller.signal.removeEventListener("abort", onAbortPromise);
      }
    }
  };

  const onStateChange = (listener: StateListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const updateFetch = (next: typeof globalThis.fetch): void => {
    fetch = bindFetchPort(next);
  };

  const clearAuthority = (): void => {
    setSession(undefined);
    deviceIdentity = undefined;
    pendingInitialHello = undefined;
  };

  /** Fetches a hello that must answer a nonce this call chose. */
  const fetchHello = async (
    signal?: AbortSignal,
    origin: string = config.origin,
  ): Promise<AnsweredHostHello> => {
    const clientNonce = createHelloClientNonce();
    const response = await fetchWithTimeout(
      hostHelloUrl(origin, clientNonce),
      { method: "GET" },
      signal,
    );
    if (response.status === HOST_HELLO_OUTDATED_STATUS) {
      throw new RemoteConnectionError("incompatible", HOST_OUTDATED_MESSAGE, "host-outdated");
    }
    if (!response.ok) throw await protocolStatusError(response);
    return {
      hello: decodeHostAnswer(HostHelloV1)(await response.json()),
      clientNonce,
      origin: dialledOriginOf(response) ?? origin,
    };
  };

  const verifyHelloOriginAndProtocol = (hello: HostHelloV1, origin: string): void => {
    if (hello.remoteOrigin !== origin) {
      throw new RemoteConnectionError(
        "incompatible",
        "Host hello advertised an unexpected remote origin.",
      );
    }
    const negotiation = negotiateRemoteProtocol({
      server: { ...hello.supportedProtocolRange, securityFloor: hello.securityFloor },
      client: { ...CLIENT_PROTOCOL_RANGE, securityFloor: REMOTE_SECURITY_FLOOR },
    });
    if (negotiation.kind === "rejected") {
      if (hello.supportedProtocolRange.min > CLIENT_PROTOCOL_RANGE.max) {
        throw new RemoteConnectionError("incompatible", UPDATE_CLIENT_MESSAGE, "client-too-old");
      }
      if (hello.supportedProtocolRange.max < CLIENT_PROTOCOL_RANGE.min) {
        throw new RemoteConnectionError(
          "incompatible",
          MANUAL_HOST_UPDATE_MESSAGE,
          "host-outdated",
        );
      }
      throw new RemoteConnectionError("incompatible", UNKNOWN_HOST_PROTOCOL_MESSAGE);
    }
  };

  const verifyHelloIdentity = async (
    { hello, clientNonce, origin }: AnsweredHostHello,
    known: DeviceIdentity | undefined,
  ): Promise<void> => {
    verifyHelloOriginAndProtocol(hello, origin);
    await requireProvenHostHello(hello, known, now(), clientNonce);
  };

  const requestChallenge = async (
    origin: string,
    known: DeviceIdentity,
    signal?: AbortSignal,
  ): Promise<RemoteAuthChallengeV1> => {
    const body = {
      hostId: known.hostId,
      deviceId: known.deviceId,
      credentialGeneration: known.credentialGeneration,
    };
    const response = await fetchWithTimeout(
      new URL("/api/remote/auth/challenge", origin).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      signal,
    );
    if (!response.ok) throw await protocolStatusError(response);
    return decodeHostAnswer(RemoteAuthChallengeV1)(await response.json());
  };

  const negotiate = async (
    origin: string,
    known: DeviceIdentity,
    challenge: RemoteAuthChallengeV1,
    helloNonce: string,
    signal?: AbortSignal,
  ): Promise<NegotiatedProtocolV1> => {
    const body = {
      hostHelloNonce: helloNonce,
      challengeId: challenge.challengeId,
      deviceId: known.deviceId,
      origin,
      clientHello: {
        webBuildVersion: config.webBuildVersion,
        supportedProtocolRange: CLIENT_PROTOCOL_RANGE,
        browserCapabilities: [...(config.browserCapabilities ?? CLIENT_BROWSER_CAPABILITIES)],
      },
    };
    const response = await fetchWithTimeout(
      new URL("/api/remote/negotiate", origin).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      signal,
    );
    if (!response.ok) throw await protocolStatusError(response);
    return decodeHostAnswer(NegotiatedProtocolV1)(await response.json());
  };

  const issueSession = async (
    origin: string,
    known: DeviceIdentity,
    challenge: RemoteAuthChallengeV1,
    negotiated: NegotiatedProtocolV1,
    serverBuildVersion: string,
    kind: SessionKind,
    signal?: AbortSignal,
  ): Promise<RemoteSessionFacts> => {
    const sessionFacts = {
      origin,
      protocolVersion: negotiated.protocolVersion,
      authenticationVersion: negotiated.authenticationVersion,
      capabilityDigest: negotiated.capabilityDigest,
      ...sessionExpiry(Date.parse(challenge.issuedAt)),
    };
    const payload =
      kind === "product"
        ? buildRemoteChallengeProofPayload({ challenge, sessionFacts })
        : buildRemoteServerProxySessionProofPayload({ challenge, sessionFacts });
    const signature = await config.deviceKey.sign(payload);
    const body = {
      challengeId: challenge.challengeId,
      hostId: challenge.hostId,
      deviceId: challenge.deviceId,
      credentialGeneration: challenge.credentialGeneration,
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt,
      signature,
    };
    const route =
      kind === "product" ? "/api/remote/auth/session" : "/api/remote/auth/server-proxy-session";
    const response = await fetchWithTimeout(
      new URL(route, origin).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      signal,
    );
    if (!response.ok) throw await protocolStatusError(response);
    const issued = decodeHostAnswer(RemoteSessionResponseV1)(await response.json());
    if (issued.origin !== origin) {
      throw new RemoteConnectionError(
        "incompatible",
        "Host issued a session for another origin than the one signed in on.",
      );
    }
    const facts = {
      serverBuildVersion,
      hostId: issued.hostId,
      deviceId: issued.deviceId,
      sessionId: issued.sessionId,
      credentialGeneration: issued.credentialGeneration,
      origin: issued.origin,
      protocolVersion: issued.protocolVersion,
      authenticationVersion: issued.authenticationVersion,
      capabilityDigest: issued.capabilityDigest,
      csrfToken: issued.csrfToken,
      issuedAt: issued.issuedAt,
      idleExpiresAt: issued.idleExpiresAt,
      absoluteExpiresAt: issued.absoluteExpiresAt,
    };
    return carriedByRelay(response) ? markCarriedByRelay(facts, hostRelayOf(response)) : facts;
  };

  /**
   * Authenticate an already-known device: hello (verify identity + fresh nonce)
   * -> challenge -> negotiate -> prove possession -> session.
   *
   * `/api/remote/auth/challenge` does not consume `hello.nonce`, so one verified
   * hello supplies both the host's identity/origin and the nonce for `/negotiate`.
   */
  const authenticate = async (
    known: DeviceIdentity,
    kind: SessionKind = "product",
    options?: {
      readonly signal?: AbortSignal;
      readonly token?: number;
      readonly emitAuthenticating?: boolean;
      readonly initialHello?: VerifiedInitialHostHello;
    },
  ): Promise<RemoteSessionFacts> => {
    const signal = options?.signal;
    const answered = await atConnectionStage("identity", async () => {
      if (options?.initialHello !== undefined) {
        lastCarriedByRelay = options.initialHello.carriedByRelay === true;
        verifyHelloOriginAndProtocol(options.initialHello.hello, options.initialHello.origin);
        return options.initialHello;
      }
      const fetched = await fetchHello(signal);
      if (options?.token !== undefined) assertCurrentAttempt(options.token);
      await verifyHelloIdentity(fetched, known);
      return fetched;
    });
    const origin = answered.origin;
    if (options?.token !== undefined) assertCurrentAttempt(options.token);
    const challenge = await atConnectionStage("session", () =>
      requestChallenge(origin, known, signal),
    );
    if (options?.token !== undefined) assertCurrentAttempt(options.token);
    const negotiated = await atConnectionStage("session", () =>
      negotiate(origin, known, challenge, answered.hello.nonce, signal),
    );
    if (options?.token !== undefined) assertCurrentAttempt(options.token);
    if (kind === "product" && options?.emitAuthenticating !== false) setState("authenticating");
    return atConnectionStage("session", () =>
      issueSession(
        origin,
        known,
        challenge,
        negotiated,
        answered.hello.serverBuildVersion,
        kind,
        signal,
      ),
    );
  };

  const pair = async (token: number, signal: AbortSignal): Promise<DeviceIdentity> => {
    if (config.pairing === undefined) {
      throw new RemoteConnectionError("invalid", "No pairing ticket or known device was supplied.");
    }
    const answered = await atConnectionStage("identity", () => fetchHello(signal));
    assertCurrentAttempt(token);
    await atConnectionStage("identity", () => verifyHelloIdentity(answered, undefined));
    assertCurrentAttempt(token);
    const hello = answered.hello;
    const deviceKey = await config.deviceKey.loadOrCreate();
    assertCurrentAttempt(token);
    setState("negotiating");
    const claimBody = {
      ticketId: config.pairing.ticketId,
      ticketProof: config.pairing.ticketProof,
      hostHelloNonce: hello.nonce,
      devicePublicKey: deviceKey.publicKeyPem,
      deviceKeyFingerprint: deviceKey.fingerprint,
      deviceLabel: config.pairing.deviceLabel,
      origin: config.origin,
      clientHello: {
        webBuildVersion: config.webBuildVersion,
        supportedProtocolRange: CLIENT_PROTOCOL_RANGE,
        browserCapabilities: [...(config.browserCapabilities ?? CLIENT_BROWSER_CAPABILITIES)],
      },
    };
    const claimResponse = await fetchWithTimeout(
      new URL("/api/remote/pairing", config.origin).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(claimBody),
      },
      signal,
    );
    assertCurrentAttempt(token);
    if (!claimResponse.ok) {
      throw new RemoteConnectionError("unauthorized", "Pairing claim was rejected.");
    }
    const status = await pollPairingStatus(config.pairing, signal);
    assertCurrentAttempt(token);
    if (
      status.status !== "approved" ||
      status.deviceId === undefined ||
      status.credentialGeneration === undefined
    ) {
      throw new RemoteConnectionError("unauthorized", "Pairing was not approved.");
    }
    return {
      hostId: hello.hostId,
      deviceId: status.deviceId,
      credentialGeneration: status.credentialGeneration,
      hostKeyFingerprint: hello.hostKeyFingerprint,
    };
  };

  const pollPairingStatus = async (
    credentials: PairingCredentials,
    signal?: AbortSignal,
  ): Promise<{ status: string; deviceId?: string; credentialGeneration?: number }> => {
    const body = { ticketId: credentials.ticketId, ticketProof: credentials.ticketProof };
    const response = await fetchWithTimeout(
      new URL("/api/remote/pairing/status", config.origin).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      signal,
    );
    if (!response.ok) return { status: "failed" };
    const result = decodeHostAnswer(PairingStatusResultV1)(await response.json());
    if (result.status === "approved") {
      return {
        status: "approved",
        deviceId: result.deviceId,
        credentialGeneration: result.credentialGeneration,
      };
    }
    return { status: result.status };
  };

  const failConnection = (error: unknown): RemoteConnectionError => {
    const mapped = mapConnectionError(error, clearAuthority);
    // The host's answer came through the hub's relay, so a diagnosis must not
    // read the direct dial that failed before it as passed.
    if (lastCarriedByRelay) markCarriedByRelay(mapped);
    setState(
      mapped.category === "incompatible"
        ? "incompatible"
        : mapped.category === "unavailable"
          ? "unavailable"
          : "unauthorized",
      mapped,
    );
    return mapped;
  };

  const connect = async (): Promise<void> => {
    const attempt = beginAttempt();
    try {
      setState("connecting");
      let known = deviceIdentity;
      if (known === undefined) {
        if (config.pairing === undefined && config.knownDevice === undefined) {
          throw new RemoteConnectionError(
            "invalid",
            "No pairing ticket or known device was supplied.",
          );
        }
        known = await pair(attempt.token, attempt.signal);
        assertCurrentAttempt(attempt.token);
        deviceIdentity = known;
      }
      const initialHello = pendingInitialHello;
      pendingInitialHello = undefined;
      const established = await authenticate(known, "product", {
        signal: attempt.signal,
        token: attempt.token,
        emitAuthenticating: true,
        ...(initialHello === undefined ? {} : { initialHello }),
      });
      assertCurrentAttempt(attempt.token);
      setSession(established);
      setState("ready");
    } catch (error) {
      if (attempt.token !== generation) {
        throw supersededAttemptError();
      }
      throw failConnection(error);
    } finally {
      finishAttempt(attempt.controller);
    }
  };

  const reconnect = async (): Promise<void> => {
    const attempt = beginAttempt();
    try {
      const known = deviceIdentity;
      if (known === undefined) {
        throw new RemoteConnectionError("unauthorized", "No device identity to reconnect.");
      }
      const currentKey = await config.deviceKey.current();
      assertCurrentAttempt(attempt.token);
      if (currentKey === undefined) {
        clearAuthority();
        throw new RemoteConnectionError(
          "unauthorized",
          "Device key is missing; re-pairing is required.",
          "lost-key",
        );
      }
      setState("reconnecting");
      const established = await authenticate(known, "product", {
        signal: attempt.signal,
        token: attempt.token,
        emitAuthenticating: true,
      });
      assertCurrentAttempt(attempt.token);
      setSession(established);
      setState("ready");
    } catch (error) {
      if (attempt.token !== generation) {
        throw supersededAttemptError();
      }
      throw failConnection(error);
    } finally {
      finishAttempt(attempt.controller);
    }
  };

  const disconnect = (): void => {
    generation += 1;
    activeAttempt?.abort(supersededAttemptError());
    activeAttempt = undefined;
    renewal = undefined;
    pendingInitialHello = undefined;
    setSession(undefined);
    setState("stale");
  };

  const refresh = async (): Promise<void> => {
    const known = deviceIdentity;
    if (known === undefined || session === undefined) {
      throw new RemoteConnectionError("unauthorized", "No session to refresh.");
    }
    const attempt = beginAttempt();
    // Keep a healthy ready connection in `"ready"` while renewing its session
    // proactively so downstream caches and subscribers do not drop into stale
    // or reconnecting during routine background rotation.
    const preserveReadyState = state === "ready";
    try {
      if (!preserveReadyState) setState("authenticating");
      const established = await authenticate(known, "product", {
        signal: attempt.signal,
        token: attempt.token,
        emitAuthenticating: !preserveReadyState,
      });
      assertCurrentAttempt(attempt.token);
      setSession(established);
      if (!preserveReadyState) setState("ready");
    } catch (error) {
      if (attempt.token !== generation) {
        throw supersededAttemptError();
      }
      throw failConnection(error);
    } finally {
      finishAttempt(attempt.controller);
    }
  };

  /**
   * Renew the session before it is used, when its own clock says it is spent.
   *
   * A machine that sleeps past the idle window wakes holding a session the host
   * will refuse. Without this, every request after waking is rejected and the
   * client sits at "unavailable" until the user reloads — which is exactly how
   * a paired browser silently stops receiving a thread's events. Renewal proves
   * possession of the same non-exportable device key that paired it, so it
   * grants nothing a fresh sign-in would not.
   *
   * Concurrent requests share one renewal; the first to notice renews and the
   * rest wait for it, so waking up does not re-authenticate once per pending
   * request.
   */
  const renewIfSpent = async (): Promise<void> => {
    if (session === undefined || !sessionNeedsRenewal(session, sessionTiming, now())) return;
    if (renewal === undefined) {
      const currentRenewal = refresh().finally(() => {
        if (renewal === currentRenewal) renewal = undefined;
      });
      renewal = currentRenewal;
    }
    await renewal;
  };

  const authenticatedFetch = async (input: AuthenticatedRequestInput): Promise<Response> => {
    const requestedSession = session;
    await renewIfSpent();
    if (session === undefined || deviceIdentity === undefined) {
      throw new RemoteConnectionError("unauthorized", "No authenticated session is available.");
    }
    const method = input.method.toUpperCase();
    if (!/^[A-Z][A-Z0-9-]{0,15}$/.test(method)) {
      throw new RemoteConnectionError("invalid", "Request method is invalid.");
    }
    const pathQuery = `${input.path}${input.query ?? ""}`;
    const canonical = canonicalizeRemotePathQuery(pathQuery);
    if (canonical === undefined) {
      throw new RemoteConnectionError("invalid", "Request path is invalid.");
    }
    const safe = SAFE_METHODS.has(method);
    const hasBody =
      input.body !== undefined &&
      (input.body instanceof Uint8Array ? input.body.byteLength > 0 : input.body.length > 0);
    if (safe && hasBody) {
      throw new RemoteConnectionError("invalid", "Safe methods cannot carry a body.");
    }
    const bodyBytes = !hasBody
      ? undefined
      : input.body instanceof Uint8Array
        ? input.body
        : UTF8_ENCODER.encode(input.body);
    const bodyDigest =
      bodyBytes === undefined ? EMPTY_BODY_SHA256 : toHex(await cryptoSubtleDigest(bodyBytes));
    const csrfDigest = safe ? undefined : await csrfDigestForSession(session);
    const signed = await signRemoteRequest({
      session,
      method,
      canonicalPathQuery: canonical,
      bodyDigest,
      ...(csrfDigest === undefined ? {} : { csrfDigest }),
      sign: (payload) => config.deviceKey.sign(payload),
      now: now(),
    });
    // Signing can span a background renewal. Never send a reviewed update
    // with the replacement session, even on the same connection.
    if (
      (input.path === "/api/host-control/update" && session !== requestedSession) ||
      input.sessionCurrent?.() === false
    ) {
      return new Response(null, { status: 401 });
    }
    // Apply caller headers first (filtered to exclude reserved names), then
    // apply the connection's authoritative reserved headers after so a caller
    // can never override the session cookie, device proof, CSRF token, command
    // id, origin, sec-fetch-site, or content-type.
    const callerHeaders: Record<string, string> = {};
    if (input.headers !== undefined) {
      for (const [name, value] of Object.entries(input.headers)) {
        if (!RESERVED_HEADERS.has(name.toLowerCase())) {
          callerHeaders[name] = value;
        }
      }
    }
    const headers: Record<string, string> = {
      ...callerHeaders,
      origin: session.origin,
      "sec-fetch-site": "same-origin",
      "x-octant-device-proof": signed.proofHeader,
      cookie: `${SESSION_COOKIE_NAME}=${session.sessionId}`,
    };
    if (!safe) {
      headers["content-type"] = input.contentType ?? "application/json";
      headers["x-octant-csrf"] = session.csrfToken;
      headers["x-octant-command-id"] = randomUuid();
    }
    // The gateway refuses a request whose path and query differ from the
    // canonical form the proof signs (sorted query keys), so send that form.
    return fetch(new URL(canonical, session.origin).toString(), {
      method,
      headers,
      body: safe || bodyBytes === undefined ? null : (bodyBytes as unknown as BodyInit),
      credentials: "include",
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  };

  const issueServerProxySession = async (): Promise<RemoteSessionFacts> => {
    const known = deviceIdentity;
    if (known === undefined) {
      throw new RemoteConnectionError("unauthorized", "No device identity is available.");
    }
    try {
      return await authenticate(known, "server-proxy");
    } catch (error) {
      // The product session answers for itself; a refused proxy session says
      // nothing this connection has not or will not learn on its own route.
      throw mapConnectionError(error, () => undefined);
    }
  };

  return {
    state: () => state,
    onStateChange,
    connect,
    reconnect,
    disconnect,
    refresh,
    renewIfSpent,
    session: () => session,
    deviceIdentity: () => deviceIdentity,
    updateFetch,
    authenticatedFetch,
    issueServerProxySession,
  };
}

type SessionKind = "product" | "server-proxy";

/**
 * The device proof for one request: the signed envelope every authenticated
 * route verifies, product and proxy alike. Returns the encoded proof header;
 * the caller adds the session cookie and, for an unsafe method, the CSRF token.
 */
export async function signRemoteRequest(input: {
  readonly session: Pick<RemoteSessionFacts, "sessionId" | "csrfToken">;
  readonly method: string;
  readonly canonicalPathQuery: string;
  /** SHA-256 of the exact body bytes, lowercase hex; of the empty string when none. */
  readonly bodyDigest: string;
  /** Optional precomputed SHA-256 hex digest of `session.csrfToken` for unsafe methods. */
  readonly csrfDigest?: string;
  readonly sign: (payload: string) => Promise<string>;
  readonly now: number;
}): Promise<{ readonly proofHeader: string }> {
  const safe = SAFE_METHODS.has(input.method);
  const csrfDigest = safe
    ? undefined
    : (input.csrfDigest ??
      toHex(await cryptoSubtleDigest(UTF8_ENCODER.encode(input.session.csrfToken))));
  const timestamp = new Date(input.now).toISOString();
  const nonce = toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const proofPayload = buildRemoteRequestProofPayload({
    sessionId: input.session.sessionId,
    proof: {
      method: input.method,
      canonicalPathQuery: input.canonicalPathQuery,
      bodyDigest: input.bodyDigest,
      csrfDigest,
      timestamp,
      nonce,
    },
  });
  const signature = await input.sign(proofPayload);
  const proof = {
    method: input.method,
    canonicalPathQuery: input.canonicalPathQuery,
    bodyDigest: input.bodyDigest,
    csrfDigest,
    timestamp,
    nonce,
    signature,
  };
  return { proofHeader: toBase64Url(UTF8_ENCODER.encode(JSON.stringify(proof))) };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

interface ParsedSessionTiming {
  readonly idleExpiresAtMs: number;
  readonly absoluteExpiresAtMs: number;
}

/**
 * Whether this session must be replaced before it is used again: either window
 * it was issued with has closed, or it has been alive long enough that the
 * proof policy wants it rotated.
 */
function sessionNeedsRenewal(
  session: RemoteSessionFacts,
  timing: ParsedSessionTiming | undefined,
  nowMs: number,
): boolean {
  const idleExpiresAt = timing?.idleExpiresAtMs ?? Date.parse(session.idleExpiresAt);
  const absoluteExpiresAt = timing?.absoluteExpiresAtMs ?? Date.parse(session.absoluteExpiresAt);
  if (Number.isFinite(idleExpiresAt) && idleExpiresAt <= nowMs) return true;
  if (Number.isFinite(absoluteExpiresAt) && absoluteExpiresAt <= nowMs) return true;
  return shouldRotateSession(session.issuedAt, nowMs);
}

/** A hello and the client nonce the request for it named. */
interface AnsweredHostHello {
  readonly hello: HostHelloV1;
  readonly clientNonce: string;
  /** The host's origin the hello came from: the primary, or another route a route choice dialled. */
  readonly origin: string;
}

/**
 * Refuses a host hello that does not prove the host identity key in answer to
 * `clientNonce`, or (with a pin) proves a different key than the device
 * recorded at pairing.
 */
export async function requireProvenHostHello(
  hello: HostHelloV1,
  pinned: PinnedHostIdentity | undefined,
  now: number,
  clientNonce: string,
): Promise<void> {
  const verification = await verifyHostHello(hello, { pinned, now, clientNonce });
  if (verification.status === "verified") return;
  switch (verification.reason) {
    case "host-changed":
      throw new RemoteConnectionError("host-changed", verification.message);
    case "host-outdated":
      throw new RemoteConnectionError("incompatible", verification.message, "host-outdated");
    case "unproven":
    case "expired":
      // Whatever answered did not prove it is the paired host now. Refuse and
      // keep the device key so a later connection can reach the real host.
      throw new RemoteConnectionError("unavailable", verification.message);
  }
}

class RemoteProtocolStatusError extends Error {
  readonly status: number;
  readonly reasonCode: RemoteReauthReason | undefined;
  /** The step whose request the host refused; a refused hello is identity. */
  readonly stage: RemoteConnectionStage | undefined;

  constructor(status: number, reasonCode?: RemoteReauthReason, stage?: RemoteConnectionStage) {
    super(`Remote protocol request failed with status ${status}.`);
    this.name = "RemoteProtocolStatusError";
    this.status = status;
    this.reasonCode = reasonCode;
    this.stage = stage;
  }
}

function mapConnectionError(error: unknown, clearAuthority: () => void): RemoteConnectionError {
  if (error instanceof RemoteConnectionError) {
    const context = {
      ...(error.stage === undefined ? {} : { stage: error.stage }),
      ...(error.cause === undefined ? {} : { cause: error.cause }),
    };
    if (error.category === "host-changed") {
      clearAuthority();
      return new RemoteConnectionError(
        "host-changed",
        error.message,
        "host-changed",
        undefined,
        context,
      );
    }
    if (error.category === "unauthorized") {
      clearAuthority();
      return new RemoteConnectionError(
        "unauthorized",
        error.message,
        error.reasonCode,
        undefined,
        context,
      );
    }
    return error;
  }
  if (error instanceof RemoteProtocolStatusError) {
    if (error.status === 401) {
      clearAuthority();
      return new RemoteConnectionError(
        "unauthorized",
        error.reasonCode === "expired"
          ? "This remote device credential expired; pair this browser again."
          : error.reasonCode === "revoked"
            ? "This remote device was revoked; pair this browser again."
            : "Remote authentication was rejected.",
        error.reasonCode,
        undefined,
        { stage: error.stage ?? "session" },
      );
    }
    return new RemoteConnectionError(
      "unavailable",
      "Remote protocol request failed.",
      undefined,
      undefined,
      { stage: error.stage ?? "session" },
    );
  }
  // Network failure (fetch threw) or unexpected error. A host that could not be
  // reached has said nothing about this device's credential, so the pairing is
  // kept and the connection can simply be retried. Dropping it here would turn
  // one unreachable moment — waking from sleep before the network is back —
  // into a demand to pair the device again.
  // The transport failure stays as the cause, so a diagnosis can name the
  // stage it stopped at.
  return new RemoteConnectionError(
    "unavailable",
    "Remote host is unavailable.",
    undefined,
    undefined,
    {
      cause: error,
    },
  );
}

async function protocolStatusError(
  response: Response,
): Promise<RemoteProtocolStatusError | RemoteConnectionError> {
  if (response.status === 429)
    return rateLimitedConnectionError(response.headers.get("retry-after"));
  let reasonCode: RemoteReauthReason | undefined;
  try {
    const body = (await response.clone().json()) as { reasonCode?: unknown };
    if (body.reasonCode === "expired" || body.reasonCode === "revoked") {
      reasonCode = body.reasonCode;
    }
    // A paused host still knows this device: the pairing is kept and the
    // person is told why, rather than shown a generic failure.
    const paused =
      body.reasonCode === REMOTE_ACCESS_PAUSED_REASON ? remoteRefusalCopy(body) : undefined;
    if (paused !== undefined) {
      return new RemoteConnectionError("unavailable", paused, REMOTE_ACCESS_PAUSED_REASON);
    }
  } catch {
    // Hosts may intentionally omit a failure body; preserve a generic rejection.
  }
  return new RemoteProtocolStatusError(response.status, reasonCode);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function cryptoSubtleDigest(data: Uint8Array): Promise<ArrayBuffer> {
  return globalThis.crypto.subtle.digest("SHA-256", data.slice().buffer);
}
