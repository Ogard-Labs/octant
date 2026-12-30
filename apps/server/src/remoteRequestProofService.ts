import { createHash, randomBytes, randomUUID, verify } from "node:crypto";
import {
  decodeRemoteAuthenticatedRequestResultV1,
  decodeRemoteAuthChallengeV1,
  decodeRemoteSessionIssuedV1,
  decodeRemoteRequestFactsV1,
  type RemoteAuthenticatedRequestResultV1,
  type RemoteAuthChallengeV1,
  type RemoteRequestFactsV1,
  type RemoteSessionIssuedV1,
} from "@octant/contracts/remote-request-proof";
import {
  REMOTE_REQUEST_NONCE_RETENTION_MS,
  buildRemoteChallengeProofPayload,
  buildRemoteRequestProofPayload,
  buildRemoteServerProxySessionProofPayload,
  canonicalizeRemotePathQuery,
  evaluateRemoteRequestFreshness,
  sessionExpiry,
} from "@octant/domain";
import { SESSION_IDLE_TTL_MS } from "@octant/domain";
import {
  readDeviceApprovedByPerson,
  readDeviceRegistration,
  readRemoteSessionInvalidation,
} from "./persistence/remoteAccessProjection";
import type { SqliteConnection } from "./persistence/sqlitePort";
import type { ClientPrincipal } from "./clientPrincipal";

const CHALLENGE_TTL_MS = 60_000;
const MAX_NONCES_PER_SESSION = 4_096;
const MAX_TOKEN_ATTEMPTS = 8;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type RemoteRequestProofFailureCategory =
  | "invalid"
  | "expired"
  | "replayed"
  | "capacity"
  | "unavailable";

export class RemoteRequestProofError extends Error {
  readonly category: RemoteRequestProofFailureCategory;
  readonly reasonCode: "expired" | "revoked" | undefined;

  constructor(category: RemoteRequestProofFailureCategory, reasonCode?: "expired" | "revoked") {
    super("Remote authentication proof was rejected.");
    this.name = "RemoteRequestProofError";
    this.category = category;
    this.reasonCode = reasonCode;
  }
}

interface ChallengeRow {
  readonly challenge_id_digest: string;
  readonly host_id: string;
  readonly device_id: string;
  readonly credential_generation: number;
  readonly nonce_digest: string;
  readonly issued_at: number;
  readonly expires_at: number;
  readonly consumed: number;
}

interface SessionRow {
  readonly session_id_digest: string;
  readonly host_id: string;
  readonly device_id: string;
  readonly credential_generation: number;
  readonly origin: string;
  readonly protocol_version: number;
  readonly capability_digest: string;
  readonly issued_at: number;
  readonly last_seen_at: number;
  readonly idle_expires_at: number;
  readonly absolute_expires_at: number;
  readonly csrf_digest: string;
  readonly state: "active" | "expired" | "revoked";
  readonly device_public_key: string;
  readonly device_state: "active" | "expired" | "revoked";
  readonly device_origin: string;
  readonly device_credential_generation: number;
  readonly device_expires_at: string | null;
}

/**
 * Whether a paired device is still before its registration deadline. The
 * deadline is authoritative as soon as it passes, before the expiry is
 * reconciled into the device's state: sign-in and every request read it.
 */
function beforeRegistrationDeadline(expiresAt: string | null, now: number): boolean {
  if (expiresAt === null) return false;
  const deadline = Date.parse(expiresAt);
  return Number.isFinite(deadline) && now < deadline;
}

export interface RemoteSessionFacts {
  readonly hostId: string;
  readonly deviceId: string;
  readonly credentialGeneration: number;
  readonly origin: string;
  readonly protocolVersion: number;
  readonly capabilityDigest: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
}

/**
 * What a challenge proves when a device turns it into a proxy session: the same
 * standing a product session records, with nothing stored. The proxy session
 * lives in the host's memory, so the product session store never holds a row a
 * product route could find.
 */
export interface RemoteServerProxySessionFacts {
  readonly hostId: string;
  readonly deviceId: string;
  readonly credentialGeneration: number;
  readonly origin: string;
  readonly protocolVersion: number;
  readonly authenticationVersion: number;
  readonly capabilityDigest: string;
  readonly issuedAt: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
}

export interface RemoteDeviceStandingInput {
  readonly hostId: string;
  readonly deviceId: string;
  readonly credentialGeneration: number;
  readonly origin: string;
}

export type RemoteDeviceStanding =
  | "current"
  | "revoked"
  | "credential-expired"
  | "credential-rotated";

type ChallengeTranscript = typeof buildRemoteChallengeProofPayload;

interface AcceptedChallenge {
  readonly row: ChallengeRow;
  readonly challenge: RemoteAuthChallengeV1;
  readonly negotiation: {
    readonly origin: string;
    readonly protocolVersion: number;
    readonly authenticationVersion: number;
    readonly capabilityDigest: string;
  };
}

/** The host's primary origin and every origin it serves now, the primary among them. */
export interface RemoteServedOrigins {
  readonly primary: string;
  readonly origins: ReadonlyArray<string>;
}

/**
 * Whether a device may hold a session on an origin: the one it registered
 * on, or, for a device registered on the host's primary origin, any origin
 * the host serves now. A session stays bound to the one origin it was made
 * on; this decides only which origins a device may make one on and use.
 */
export function deviceMayUseOrigin(
  deviceOrigin: string,
  origin: string,
  served: RemoteServedOrigins | undefined,
): boolean {
  if (deviceOrigin === origin) return true;
  return served !== undefined && deviceOrigin === served.primary && served.origins.includes(origin);
}

export interface RemoteRequestProofServiceOptions {
  readonly now?: () => number;
  /** The origins the gateway serves now; absent, a device uses only the origin it registered on. */
  readonly servedOrigins?: () => RemoteServedOrigins;
  /**
   * Whether a device is turned away although its registration still stands: one
   * an ended group let in, whose revoke could not be written yet.
   */
  readonly refusesDevice?: (deviceId: string) => boolean;
  readonly randomBytes?: (size: number) => Uint8Array;
  readonly randomUUID?: () => string;
  readonly verifySignature?: (input: {
    readonly publicKey: string;
    readonly payload: string;
    readonly signature: string;
  }) => boolean;
  readonly resolveNegotiation?: (input: {
    readonly challengeId: string;
    readonly hostId: string;
    readonly deviceId: string;
    readonly credentialGeneration: number;
  }) =>
    | {
        readonly origin: string;
        readonly protocolVersion: number;
        readonly authenticationVersion: number;
        readonly capabilityDigest: string;
      }
    | undefined;
}

export class RemoteRequestProofService {
  readonly #connection: SqliteConnection;
  readonly #now: () => number;
  readonly #randomBytes: (size: number) => Uint8Array;
  readonly #randomUUID: () => string;
  readonly #verifySignature: NonNullable<RemoteRequestProofServiceOptions["verifySignature"]>;
  readonly #resolveNegotiation: RemoteRequestProofServiceOptions["resolveNegotiation"];
  readonly #servedOrigins: RemoteRequestProofServiceOptions["servedOrigins"];
  readonly #refusesDevice: NonNullable<RemoteRequestProofServiceOptions["refusesDevice"]>;

  constructor(connection: SqliteConnection, options: RemoteRequestProofServiceOptions = {}) {
    this.#connection = connection;
    this.#now = options.now ?? (() => Date.now());
    this.#randomBytes = options.randomBytes ?? randomBytes;
    this.#randomUUID = options.randomUUID ?? randomUUID;
    this.#verifySignature = options.verifySignature ?? verifyP256Signature;
    this.#resolveNegotiation = options.resolveNegotiation;
    this.#servedOrigins = options.servedOrigins;
    this.#refusesDevice = options.refusesDevice ?? (() => false);
  }

  #mayUse(deviceOrigin: string, origin: string): boolean {
    return deviceMayUseOrigin(deviceOrigin, origin, this.#servedOrigins?.());
  }

  issueChallenge(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly credentialGeneration: number;
  }): RemoteAuthChallengeV1 {
    const device = readDeviceRegistration(this.#connection, input.deviceId);
    if (device === undefined || device.hostId !== input.hostId) {
      throw new RemoteRequestProofError("invalid");
    }
    if (device.state === "revoked" || this.#refusesDevice(input.deviceId)) {
      throw new RemoteRequestProofError("invalid", "revoked");
    }
    const now = this.#now();
    if (device.state === "expired" || !beforeRegistrationDeadline(device.expiresAt, now)) {
      throw new RemoteRequestProofError("invalid", "expired");
    }
    if (device.credentialGeneration !== input.credentialGeneration) {
      throw new RemoteRequestProofError("invalid");
    }

    this.#connection
      .prepare("DELETE FROM remote_auth_challenge_store WHERE expires_at <= ?")
      .run(now);
    const challengeId = this.#uniqueToken("challenge_id_digest");
    const nonce = toBase64Url(this.#randomBytes(32));
    let challenge: RemoteAuthChallengeV1;
    try {
      challenge = decodeRemoteAuthChallengeV1({
        challengeId: challengeId.raw,
        hostId: input.hostId,
        deviceId: input.deviceId,
        credentialGeneration: input.credentialGeneration,
        nonce,
        issuedAt: toUtc(now),
        expiresAt: toUtc(now + CHALLENGE_TTL_MS),
      });
    } catch {
      throw new RemoteRequestProofError("invalid");
    }
    this.#connection
      .prepare(
        `INSERT INTO remote_auth_challenge_store (
          challenge_id_digest, host_id, device_id, credential_generation,
          nonce_digest, issued_at, expires_at, consumed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        digest(challenge.challengeId),
        challenge.hostId,
        challenge.deviceId,
        challenge.credentialGeneration,
        digest(challenge.nonce),
        now,
        now + CHALLENGE_TTL_MS,
      );
    return challenge;
  }

  issueSession(
    input: RemoteAuthChallengeV1 & { readonly signature: string },
  ): RemoteSessionIssuedV1 {
    const { row, challenge, negotiation } = this.#acceptChallenge(
      input,
      buildRemoteChallengeProofPayload,
    );
    const sessionId = this.#uniqueToken("session_id_digest");
    const csrfToken = toBase64Url(this.#randomBytes(32));
    const expiry = sessionExpiry(Date.parse(challenge.issuedAt));
    let issued: RemoteSessionIssuedV1;
    try {
      issued = decodeRemoteSessionIssuedV1({
        hostId: challenge.hostId,
        deviceId: challenge.deviceId,
        sessionId: sessionId.raw,
        credentialGeneration: challenge.credentialGeneration,
        origin: negotiation.origin,
        protocolVersion: negotiation.protocolVersion,
        authenticationVersion: negotiation.authenticationVersion,
        capabilityDigest: negotiation.capabilityDigest,
        ...expiry,
        csrfToken,
      });
    } catch {
      throw new RemoteRequestProofError("invalid");
    }
    try {
      this.#connection.transaction(() => {
        const consumed = this.#connection
          .prepare(
            "UPDATE remote_auth_challenge_store SET consumed = 1 WHERE challenge_id_digest = ? AND consumed = 0",
          )
          .run(row.challenge_id_digest).changes;
        if (consumed !== 1) throw new RemoteRequestProofError("replayed");
        const currentDevice = this.#connection
          .prepare(
            "SELECT state, credential_generation, expires_at FROM remote_device_projection WHERE device_id = ? AND host_id = ?",
          )
          .get(issued.deviceId, issued.hostId) as
          | {
              readonly state: "active" | "expired" | "revoked";
              readonly credential_generation: number;
              readonly expires_at: string;
            }
          | undefined;
        if (
          currentDevice === undefined ||
          currentDevice.state !== "active" ||
          !beforeRegistrationDeadline(currentDevice.expires_at, this.#now()) ||
          currentDevice.credential_generation !== issued.credentialGeneration
        ) {
          throw new RemoteRequestProofError("invalid");
        }
        this.#connection
          .prepare(
            `INSERT INTO remote_session_store (
              session_id_digest, host_id, device_id, credential_generation,
              origin, protocol_version, capability_digest, issued_at, last_seen_at,
              idle_expires_at, absolute_expires_at, csrf_digest, state
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          )
          .run(
            digest(issued.sessionId),
            issued.hostId,
            issued.deviceId,
            issued.credentialGeneration,
            issued.origin,
            issued.protocolVersion,
            issued.capabilityDigest,
            Date.parse(issued.issuedAt),
            Date.parse(issued.issuedAt),
            Date.parse(issued.idleExpiresAt),
            Date.parse(issued.absoluteExpiresAt),
            digest(issued.csrfToken),
          );
      })();
    } catch (error) {
      if (error instanceof RemoteRequestProofError) throw error;
      throw new RemoteRequestProofError("unavailable");
    }
    return issued;
  }

  /**
   * Consume a challenge the device signed for a proxy session. The checks are
   * the product session's, against the proxy transcript, and the challenge is
   * spent in the same transaction that re-reads the device, so one challenge
   * yields one session of one kind.
   */
  issueServerProxySessionFacts(
    input: RemoteAuthChallengeV1 & { readonly signature: string },
  ): RemoteServerProxySessionFacts {
    const { row, challenge, negotiation } = this.#acceptChallenge(
      input,
      buildRemoteServerProxySessionProofPayload,
    );
    try {
      this.#connection.transaction(() => {
        const consumed = this.#connection
          .prepare(
            "UPDATE remote_auth_challenge_store SET consumed = 1 WHERE challenge_id_digest = ? AND consumed = 0",
          )
          .run(row.challenge_id_digest).changes;
        if (consumed !== 1) throw new RemoteRequestProofError("replayed");
        if (!this.isDeviceCurrent({ ...challenge, origin: negotiation.origin })) {
          throw new RemoteRequestProofError("invalid");
        }
      })();
    } catch (error) {
      if (error instanceof RemoteRequestProofError) throw error;
      throw new RemoteRequestProofError("unavailable");
    }
    return {
      hostId: challenge.hostId,
      deviceId: challenge.deviceId,
      credentialGeneration: challenge.credentialGeneration,
      ...negotiation,
      ...sessionExpiry(Date.parse(challenge.issuedAt)),
    };
  }

  /**
   * Whether the device still stands where a session was minted: registered on
   * this host, active, at the same credential generation, for the same origin.
   * A proxy session asks on every request, so a revoke or rotation that commits
   * between two requests refuses the second.
   */
  isDeviceCurrent(input: RemoteDeviceStandingInput): boolean {
    return this.deviceStanding(input) === "current";
  }

  /**
   * Why a device no longer stands where a session was minted, when it does not:
   * gone, revoked, or moved to another origin reads as revoked; an expired
   * credential as expired; a later credential generation as rotated.
   */
  deviceStanding(input: RemoteDeviceStandingInput): RemoteDeviceStanding {
    const device = readDeviceRegistration(this.#connection, input.deviceId);
    if (device === undefined || device.hostId !== input.hostId) return "revoked";
    if (device.state === "revoked" || this.#refusesDevice(input.deviceId)) return "revoked";
    if (device.state === "expired") return "credential-expired";
    if (!beforeRegistrationDeadline(device.expiresAt, this.#now())) return "credential-expired";
    if (device.credentialGeneration !== input.credentialGeneration) return "credential-rotated";
    if (!this.#mayUse(device.origin, input.origin)) return "revoked";
    return "current";
  }

  /**
   * Verify a request proof against the current device key, for a session this
   * store does not hold. The caller owns the session, its freshness, and its
   * nonces; this answers only whether the device that stands now signed it.
   */
  verifyDeviceRequestSignature(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly credentialGeneration: number;
    readonly origin: string;
    readonly sessionId: string;
    readonly proof: Parameters<typeof buildRemoteRequestProofPayload>[0]["proof"] & {
      readonly signature: string;
    };
  }): boolean {
    const device = readDeviceRegistration(this.#connection, input.deviceId);
    if (
      device === undefined ||
      device.hostId !== input.hostId ||
      device.state !== "active" ||
      this.#refusesDevice(input.deviceId) ||
      device.credentialGeneration !== input.credentialGeneration ||
      !this.#mayUse(device.origin, input.origin)
    ) {
      return false;
    }
    return this.#verifySignature({
      publicKey: device.devicePublicKey,
      payload: buildRemoteRequestProofPayload({ sessionId: input.sessionId, proof: input.proof }),
      signature: input.proof.signature,
    });
  }

  /**
   * Every check a signed challenge must pass before it may become a session of
   * either kind, ending with the signature over that kind's transcript. A bad
   * signature spends the challenge; a good one leaves spending it to the
   * caller's transaction.
   */
  #acceptChallenge(
    input: RemoteAuthChallengeV1 & { readonly signature: string },
    transcript: ChallengeTranscript,
  ): AcceptedChallenge {
    let challenge: RemoteAuthChallengeV1;
    try {
      challenge = decodeRemoteAuthChallengeV1({
        challengeId: input.challengeId,
        hostId: input.hostId,
        deviceId: input.deviceId,
        credentialGeneration: input.credentialGeneration,
        nonce: input.nonce,
        issuedAt: input.issuedAt,
        expiresAt: input.expiresAt,
      });
    } catch {
      throw new RemoteRequestProofError("invalid");
    }
    const now = this.#now();
    const row = this.#connection
      .prepare("SELECT * FROM remote_auth_challenge_store WHERE challenge_id_digest = ?")
      .get(digest(challenge.challengeId)) as ChallengeRow | undefined;
    if (
      row === undefined ||
      row.consumed !== 0 ||
      now >= row.expires_at ||
      row.host_id !== challenge.hostId ||
      row.device_id !== challenge.deviceId ||
      row.credential_generation !== challenge.credentialGeneration ||
      row.nonce_digest !== digest(challenge.nonce) ||
      row.issued_at !== Date.parse(challenge.issuedAt) ||
      row.expires_at !== Date.parse(challenge.expiresAt)
    ) {
      throw new RemoteRequestProofError("expired");
    }
    const negotiation = this.#resolveNegotiation?.({
      challengeId: challenge.challengeId,
      hostId: challenge.hostId,
      deviceId: challenge.deviceId,
      credentialGeneration: challenge.credentialGeneration,
    });
    if (negotiation === undefined) throw new RemoteRequestProofError("invalid");
    const device = readDeviceRegistration(this.#connection, challenge.deviceId);
    if (
      device === undefined ||
      device.hostId !== challenge.hostId ||
      device.credentialGeneration !== challenge.credentialGeneration ||
      !this.#mayUse(device.origin, negotiation.origin) ||
      negotiation.protocolVersion < device.protocolFloor
    ) {
      throw new RemoteRequestProofError(
        "invalid",
        device?.state === "expired"
          ? "expired"
          : device?.state === "revoked"
            ? "revoked"
            : undefined,
      );
    }
    if (device.state !== "active" || this.#refusesDevice(challenge.deviceId)) {
      throw new RemoteRequestProofError(
        "invalid",
        device.state === "expired" ? "expired" : "revoked",
      );
    }
    if (
      !this.#verifySignature({
        publicKey: device.devicePublicKey,
        payload: transcript({
          challenge,
          sessionFacts: {
            ...negotiation,
            ...sessionExpiry(Date.parse(challenge.issuedAt)),
          },
        }),
        signature: input.signature,
      })
    ) {
      this.#consumeChallenge(row.challenge_id_digest);
      throw new RemoteRequestProofError("invalid");
    }

    return { row, challenge, negotiation };
  }

  describeSession(sessionId: string): RemoteSessionFacts | undefined {
    const session = readCurrentRemoteSession(
      this.#connection,
      sessionId,
      this.#now(),
      (device, origin) => this.#mayUse(device, origin),
    );
    return session === undefined || this.#refusesDevice(String(session.deviceId))
      ? undefined
      : session;
  }

  verifyRequest(input: unknown): RemoteAuthenticatedRequestResultV1 {
    let facts: RemoteRequestFactsV1;
    try {
      facts = decodeRemoteRequestFactsV1(input);
    } catch {
      throw new RemoteRequestProofError("invalid");
    }
    const canonicalPathQuery = canonicalizeRemotePathQuery(facts.proof.canonicalPathQuery);
    if (canonicalPathQuery !== facts.proof.canonicalPathQuery) {
      throw new RemoteRequestProofError("invalid");
    }
    if (!SAFE_METHODS.has(facts.proof.method) && facts.proof.csrfDigest === undefined) {
      throw new RemoteRequestProofError("invalid");
    }

    const session = this.#connection
      .prepare(
        `SELECT s.*, d.device_public_key, d.state AS device_state,
                d.origin AS device_origin, d.credential_generation AS device_credential_generation,
                d.expires_at AS device_expires_at
         FROM remote_session_store s
         LEFT JOIN remote_device_projection d ON d.device_id = s.device_id
         WHERE s.session_id_digest = ?`,
      )
      .get(digest(facts.sessionId)) as SessionRow | undefined;
    if (
      session === undefined ||
      session.state !== "active" ||
      session.device_state !== "active" ||
      this.#refusesDevice(session.device_id) ||
      !beforeRegistrationDeadline(session.device_expires_at, this.#now()) ||
      session.host_id !== facts.hostId ||
      session.device_id !== facts.deviceId ||
      session.credential_generation !== facts.credentialGeneration ||
      session.device_credential_generation !== session.credential_generation ||
      session.device_credential_generation !== facts.credentialGeneration ||
      session.origin !== facts.origin ||
      session.protocol_version !== facts.protocolVersion ||
      !this.#mayUse(session.device_origin, facts.origin) ||
      (facts.proof.csrfDigest !== undefined && facts.proof.csrfDigest !== session.csrf_digest)
    ) {
      throw new RemoteRequestProofError("invalid");
    }

    const freshness = evaluateRemoteRequestFreshness({
      nowMs: this.#now(),
      proofTimestamp: facts.proof.timestamp,
      session: {
        issuedAt: toUtc(session.issued_at),
        idleExpiresAt: toUtc(session.idle_expires_at),
        absoluteExpiresAt: toUtc(session.absolute_expires_at),
      },
    });
    if (freshness.kind === "rejected") {
      if (freshness.reason === "idle-expiry" || freshness.reason === "absolute-expiry") {
        this.#connection
          .prepare("UPDATE remote_session_store SET state = 'expired' WHERE session_id_digest = ?")
          .run(session.session_id_digest);
        throw new RemoteRequestProofError("expired");
      }
      throw new RemoteRequestProofError("invalid");
    }
    if (
      !this.#verifySignature({
        publicKey: session.device_public_key,
        payload: buildRemoteRequestProofPayload({ sessionId: facts.sessionId, proof: facts.proof }),
        signature: facts.proof.signature,
      })
    ) {
      throw new RemoteRequestProofError("invalid");
    }

    const now = this.#now();
    try {
      this.#connection.transaction(() => {
        this.#connection
          .prepare("DELETE FROM remote_request_nonce_store WHERE expires_at <= ?")
          .run(now);
        const nonceCount = this.#connection
          .prepare(
            "SELECT COUNT(*) AS count FROM remote_request_nonce_store WHERE session_id_digest = ?",
          )
          .get(session.session_id_digest) as { count: number };
        if (nonceCount.count >= MAX_NONCES_PER_SESSION) {
          throw new RemoteRequestProofError("capacity");
        }
        const inserted = this.#connection
          .prepare(
            "INSERT INTO remote_request_nonce_store (session_id_digest, nonce_digest, expires_at) VALUES (?, ?, ?) ON CONFLICT(session_id_digest, nonce_digest) DO NOTHING",
          )
          .run(
            session.session_id_digest,
            digest(facts.proof.nonce),
            now + REMOTE_REQUEST_NONCE_RETENTION_MS,
          ).changes;
        if (inserted !== 1) throw new RemoteRequestProofError("replayed");
        const idleExpiresAt = Math.min(now + SESSION_IDLE_TTL_MS, session.absolute_expires_at);
        const updated = this.#connection
          .prepare(
            `UPDATE remote_session_store
             SET last_seen_at = ?, idle_expires_at = ?
             WHERE session_id_digest = ?
               AND state = 'active'
               AND credential_generation = ?
               AND EXISTS (
                 SELECT 1
                 FROM remote_device_projection d
                 WHERE d.device_id = remote_session_store.device_id
                   AND d.state = 'active'
                   AND d.credential_generation = remote_session_store.credential_generation
               )`,
          )
          .run(
            now,
            idleExpiresAt,
            session.session_id_digest,
            session.credential_generation,
          ).changes;
        if (updated !== 1) throw new RemoteRequestProofError("invalid");
      })();
    } catch (error) {
      if (error instanceof RemoteRequestProofError) throw error;
      throw new RemoteRequestProofError("unavailable");
    }

    return decodeRemoteAuthenticatedRequestResultV1({
      hostId: facts.hostId,
      deviceId: facts.deviceId,
      sessionId: facts.sessionId,
      credentialGeneration: facts.credentialGeneration,
      protocolVersion: facts.protocolVersion,
      origin: facts.origin,
      freshness: freshness.rotate ? "rotation-due" : "current",
    });
  }

  #consumeChallenge(challengeIdDigest: string): void {
    this.#connection
      .prepare("UPDATE remote_auth_challenge_store SET consumed = 1 WHERE challenge_id_digest = ?")
      .run(challengeIdDigest);
  }

  #uniqueToken(column: "challenge_id_digest" | "session_id_digest"): {
    readonly raw: string;
    readonly digest: string;
  } {
    for (let attempt = 0; attempt < MAX_TOKEN_ATTEMPTS; attempt += 1) {
      const raw = this.#randomUUID();
      const value = { raw, digest: digest(raw) };
      const found = this.#connection
        .prepare(
          `SELECT 1 FROM ${column === "challenge_id_digest" ? "remote_auth_challenge_store" : "remote_session_store"} WHERE ${column} = ?`,
        )
        .get(value.digest);
      if (found === undefined) return value;
    }
    throw new RemoteRequestProofError("capacity");
  }
}

interface DeviceSessionBinding {
  readonly deviceId: unknown;
  readonly sessionId: unknown;
  readonly credentialGeneration: number;
}

export function isPairedDeviceSessionCurrent(
  connection: SqliteConnection,
  principal: DeviceSessionBinding,
  nowMs: number,
  /** The host's one answer to whether a device is its person's own; read now, since an owner's standing can end. */
  isPersonDevice: (deviceId: string) => boolean = (deviceId) =>
    readDeviceApprovedByPerson(connection, deviceId),
): boolean {
  return (
    isDeviceSessionCurrent(connection, principal, nowMs) &&
    isPersonDevice(String(principal.deviceId))
  );
}

/** Recheck a session whose pairing approval was already verified by the gateway. */
export function isAuthenticatedPairedDeviceSessionCurrent(
  connection: SqliteConnection,
  principal: Extract<ClientPrincipal, { kind: "remote-device" }>,
  nowMs: number,
): boolean {
  return (
    principal.admittedBy === "host-person" && isDeviceSessionCurrent(connection, principal, nowMs)
  );
}

function isDeviceSessionCurrent(
  connection: SqliteConnection,
  principal: DeviceSessionBinding,
  nowMs: number,
): boolean {
  const deviceId = String(principal.deviceId);
  const registration = readDeviceRegistration(connection, deviceId);
  if (
    registration === undefined ||
    registration.state !== "active" ||
    registration.revokedAt !== null ||
    (registration.expiresAt !== null && Date.parse(registration.expiresAt) <= nowMs)
  ) {
    return false;
  }
  if (registration.credentialGeneration !== principal.credentialGeneration) return false;

  const sessionIdDigest = digest(String(principal.sessionId));
  if (readRemoteSessionInvalidation(connection, sessionIdDigest) !== undefined) {
    return false;
  }

  // The gateway checked the session's origin against the origins it served
  // when it made the session, and checks it again on every request, which can
  // arrive only on the listener for that one origin. This recheck runs behind
  // that and has no list of served origins, so it asks only whether the
  // device, its credential and the session still stand.
  const session = readCurrentRemoteSession(
    connection,
    String(principal.sessionId),
    nowMs,
    () => true,
  );
  return (
    session?.deviceId === deviceId &&
    session.credentialGeneration === principal.credentialGeneration
  );
}

/**
 * Current remote session facts at the gateway's effective time. Reading never
 * extends a deadline. `mayUse` says whether the device's registered origin
 * may hold a session on the session's origin; exact equality unless the
 * caller knows the origins the host serves.
 */
export function readCurrentRemoteSession(
  connection: SqliteConnection,
  sessionId: string,
  now: number,
  mayUse: (deviceOrigin: string, sessionOrigin: string) => boolean = (
    deviceOrigin,
    sessionOrigin,
  ) => deviceOrigin === sessionOrigin,
): RemoteSessionFacts | undefined {
  if (
    !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(sessionId)
  )
    return undefined;
  const row = connection
    .prepare(
      `SELECT s.host_id, s.device_id, s.credential_generation, s.origin, d.origin AS device_origin,
              s.protocol_version, s.capability_digest, s.idle_expires_at, s.absolute_expires_at
       FROM remote_session_store s
       JOIN remote_device_projection d
         ON d.device_id = s.device_id AND d.host_id = s.host_id
       WHERE s.session_id_digest = ?
         AND s.state = 'active'
         AND d.state = 'active'
         AND d.credential_generation = s.credential_generation
         AND s.idle_expires_at > ?
         AND s.absolute_expires_at > ?`,
    )
    .get(digest(sessionId), now, now) as
    | {
        readonly host_id: string;
        readonly device_id: string;
        readonly credential_generation: number;
        readonly origin: string;
        readonly device_origin: string;
        readonly protocol_version: number;
        readonly capability_digest: string;
        readonly idle_expires_at: number;
        readonly absolute_expires_at: number;
      }
    | undefined;
  if (row === undefined || !mayUse(row.device_origin, row.origin)) return undefined;
  return {
    hostId: row.host_id,
    deviceId: row.device_id,
    credentialGeneration: row.credential_generation,
    origin: row.origin,
    protocolVersion: row.protocol_version,
    capabilityDigest: row.capability_digest,
    idleExpiresAt: toUtc(row.idle_expires_at),
    absoluteExpiresAt: toUtc(row.absolute_expires_at),
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function toBase64Url(value: Uint8Array): string {
  return Buffer.from(value).toString("base64url");
}

function toUtc(value: number): string {
  return new Date(value).toISOString();
}

function verifyP256Signature(input: {
  readonly publicKey: string;
  readonly payload: string;
  readonly signature: string;
}): boolean {
  try {
    return verify(
      "sha256",
      Buffer.from(input.payload, "utf8"),
      { key: input.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(input.signature, "base64url"),
    );
  } catch {
    return false;
  }
}
