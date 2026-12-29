import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  createHash,
  randomBytes as defaultRandomBytes,
  timingSafeEqual,
  verify,
} from "node:crypto";
import {
  AGENT_ACCESS_AGGREGATE,
  AGENT_ACCESS_EVENT_NAMES,
  AGENT_CONNECTION_CODE_PREFIX,
  AGENT_GRANT_IDLE_DAYS,
  AGENT_OAUTH_TOKEN_DAYS,
  AGENT_OAUTH_TOKEN_PATTERN,
  AGENT_SIGN_IN_CODE_ALPHABET,
  AGENT_SIGN_IN_CODE_TTL_MS,
  AGENT_TICKET_TTL_MS,
  MAX_AGENT_GRANT_KEYS,
  MAX_AGENT_GRANTS,
  bearerGrantToken,
  decodeAgentAccessResult,
  decodeAgentClaimRequest,
  decodeAgentGrantScope,
  AgentOAuthConnectionId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  UtcTimestamp,
  type AgentAccessCommand,
  type AgentAccessResult,
  type AgentGrant,
  type AgentGrantMode,
  type AgentGrantScope,
  type AgentGrantView,
  type AgentOAuthApproval,
  type AgentOAuthDisconnectReason,
  type AgentOAuthOriginKind,
  type AgentOAuthSignIn,
  type AgentThreadAttribution,
  type AgentTurnAttribution,
  type AgentPendingClaim,
  type EventActor,
} from "@octant/contracts";
import { agentProofPayload } from "@octant/domain";
import { Schema } from "effect";
import { canonicalDeviceKeyFacts } from "../remote/deviceKeyFacts";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { Journal } from "../persistence/journal";
import {
  countAgentMutationChargedTurnsSince,
  readAgentGrantRecord,
  readAgentGrants,
  readAgentThread,
  readAgentThreadAttributions,
  readAgentTurnAttributions,
  readAgentThreads,
  readPendingAgentMutationThreadIds,
  type AgentThreadRecord,
} from "../persistence/agentAccessProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeConnectionId = Schema.decodeUnknownSync(AgentOAuthConnectionId);
const DAY_MS = 24 * 60 * 60 * 1_000;
const PROOF_SKEW_MS = 30_000;
const NONCE_TTL_MS = 60_000;
const MAX_TICKET_FAILURES = 5;
const LAST_USE_WRITE_INTERVAL_MS = 60_000;
/** Codes are made by the person one at a time; this only bounds memory. */
const MAX_OPEN_SIGN_IN_CODES = 32;
const BEARER_PATTERN = /^oak_([0-9a-f]{32})_([A-Za-z0-9_-]{43})$/;
const LISTENER_OFF_MESSAGE =
  "Remote access is off. Turn it on in Settings › Computers & devices (or run octant listener enable on a headless host) first.";
const PROOF_PATTERN =
  /^v1\.([0-9a-f-]{36})\.([0-9a-f]{64})\.(\d{10,16})\.([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{40,200})$/;

export type AgentSourceClass = "loopback" | "lan-private" | "tailscale";

export interface AgentListenerFacts {
  readonly origin: string;
  /** The self-made certificate's pin; absent for a certificate the person serves. */
  readonly pin?: string;
  readonly hostId: string;
}

export interface AgentAccessServiceOptions {
  readonly connection: SqliteConnection;
  readonly journal: Pick<Journal, "append">;
  readonly uuid: () => string;
  readonly now?: () => number;
  readonly randomBytes?: (size: number) => Uint8Array;
  /** The private listener's origin, certificate pin, and host id, while it is on. */
  readonly listener: () => AgentListenerFacts | undefined;
  /** An active Project's type, or undefined when no active Project has the id. */
  readonly projectType: (projectId: string) => ThreadRoute | undefined;
}

/** Who made a grant change, for the journal. */
export type AgentAccessActor = EventActor;

export type AgentAuthentication =
  | {
      readonly kind: "authenticated";
      readonly grant: AgentGrant;
      readonly credential: "bridge" | "direct" | "oauth";
      /** Ends when the grant is revoked or changed. */
      readonly signal: AbortSignal;
    }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

interface Ticket {
  readonly grantId: string;
  readonly proofDigest: Buffer;
  readonly expiresAt: number;
  failures: number;
}

interface SignInCode {
  readonly grantId: string;
  readonly expiresAt: number;
  /** Who made the code: the sign-in it finishes is journaled as theirs. */
  readonly actor: EventActor;
}

/** One app's OAuth sign-in as the host store keeps it. */
interface OAuthConnectionRow {
  readonly connection_id: string;
  readonly grant_id: string;
  readonly generation: number;
  readonly client_id: string;
  readonly client_name: string;
  readonly redirect_uris_json: string;
  readonly return_address: string;
  readonly origin: string;
  readonly origin_kind: AgentOAuthOriginKind;
  readonly salt: string;
  readonly hash: string;
  readonly signed_in_at: string;
  readonly expires_at: string;
  readonly last_used_at: string | null;
  readonly last_source_class: AgentSourceClass | null;
}

export type AgentSignInCodeRedemption =
  | {
      readonly kind: "redeemed";
      readonly grantId: string;
      /** The grant's generation now: the sign-in is refused if it changes before the token. */
      readonly generation: number;
      readonly actor: EventActor;
    }
  | { readonly kind: "wrong" };

export type AgentOAuthConnectResult =
  | {
      readonly kind: "connected";
      readonly token: string;
      readonly expiresInSeconds: number;
    }
  | { readonly kind: "refused" };

interface PendingKey {
  readonly label: string;
  readonly publicKey: string;
  readonly claimedAt: UtcTimestamp;
  /** The claimed code's deadline: an unconfirmed claim lapses with its code. */
  readonly expiresAt: number;
}

/**
 * Agent grants: who may reach this host as an outside agent, with what scope,
 * through which credentials. The journal holds every grant fact; tickets,
 * unconfirmed claims, nonces, and use counters live in this process only, so a
 * restart forgets them and nothing half-made survives it.
 */
export class AgentAccessService {
  readonly #options: AgentAccessServiceOptions;
  readonly #now: () => number;
  readonly #randomBytes: (size: number) => Uint8Array;
  /** Turn starts admitted but not yet started, per grant. */
  readonly #turnStarts = new Map<string, number>();
  /** Per-grant FIFO queue serializing running-turn admission across keyed and unkeyed requests. */
  readonly #admissionQueues = new Map<string, Promise<void>>();
  /** Monotonic per-grant counter bumped whenever a pending hold or receipt transitions. */
  readonly #admissionEpochs = new Map<string, number>();
  /** Threads each grant's agent ran turns on, for its running-turn limit. */
  readonly #turnThreads = new Map<string, Map<string, AgentGrantMode>>();
  readonly #tickets = new Map<string, Ticket>();
  readonly #pending = new Map<string, Map<string, PendingKey>>();
  readonly #nonces = new Map<string, Map<string, number>>();
  readonly #requests = new Map<string, Array<number>>();
  readonly #turns = new Map<string, Array<number>>();
  readonly #signals = new Map<string, AbortController>();
  readonly #lastUseWrite = new Map<string, number>();
  readonly #revokedListeners = new Set<(grant: AgentGrant) => void>();
  /** Sign-in codes by the hex SHA-256 of the code; the code itself is never kept. */
  readonly #signInCodes = new Map<string, SignInCode>();
  /** Ends one app's open MCP sessions and event streams when its sign-in ends. */
  readonly #connectionSignals = new Map<string, AbortController>();
  readonly #connectionLastUseWrite = new Map<string, number>();

  constructor(options: AgentAccessServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#randomBytes = options.randomBytes ?? ((size) => defaultRandomBytes(size));
  }

  /** Called with each grant the moment it is revoked or expires. */
  onRevoked(listener: (grant: AgentGrant) => void): () => void {
    this.#revokedListeners.add(listener);
    return () => this.#revokedListeners.delete(listener);
  }

  list(): ReadonlyArray<AgentGrantView> {
    return readAgentGrants(this.#options.connection).map((grant) => this.#view(grant));
  }

  read(grantId: string): AgentGrant | undefined {
    return readAgentGrantRecord(this.#options.connection, grantId)?.grant;
  }

  /** Recheck standing while a subscribed client holds no open MCP request. */
  readActive(grantId: string): AgentGrant | undefined {
    const grant = this.read(grantId);
    return grant?.state === "active" &&
      Date.parse(grant.expiresAt) > this.#now() &&
      this.#options.listener() !== undefined
      ? grant
      : undefined;
  }

  /** Whether the listener is on: with it off, every agent request is refused, loopback included. */
  listenerOn(): boolean {
    return this.#options.listener() !== undefined;
  }

  projectIsActive(projectId: string): boolean {
    return this.#options.projectType(projectId) !== undefined;
  }

  execute(command: AgentAccessCommand, actor: AgentAccessActor): AgentAccessResult {
    switch (command.kind) {
      case "create":
        return this.#create(command.draft.name, command.draft.scope, command.draft.days, actor);
      case "change":
        return this.#change(command, actor);
      case "revoke":
        return this.#revokeByPerson(command.grantId, actor);
      case "issue-ticket":
        return this.#issueTicket(command.grantId);
      case "confirm-key":
        return this.#confirmKey(command.grantId, command.fingerprint, actor);
      case "remove-key":
        return this.#removeKey(command.grantId, command.fingerprint, actor);
      case "rotate-direct-key":
        return this.#rotateDirectKey(command.grantId, actor);
      case "issue-sign-in-code":
        return this.#issueSignInCode(command.grantId, actor);
      case "sign-out-app":
        return this.#signOutApp(command.grantId, command.connectionId, actor);
    }
  }

  /**
   * Takes a sign-in code typed on a sign-in page. A right code works once,
   * for its grant, within its five minutes. A wrong one changes no code: a
   * guess names no code, so counting it against open codes would let anyone
   * who can open a sign-in page end the person's. The sign-in service counts
   * wrong tries per page and per source instead.
   */
  redeemSignInCode(entered: string): AgentSignInCodeRedemption {
    const now = this.#now();
    for (const [key, code] of this.#signInCodes) {
      if (code.expiresAt <= now) this.#signInCodes.delete(key);
    }
    const normalized = entered.toUpperCase().replace(/[\s-]/g, "");
    const digest = normalized.length === 12 ? sha256(Buffer.from(normalized)).toString("hex") : "";
    const code = this.#signInCodes.get(digest);
    if (code === undefined) return { kind: "wrong" };
    this.#signInCodes.delete(digest);
    const grant = this.read(code.grantId);
    if (!isActive(grant)) return { kind: "wrong" };
    return {
      kind: "redeemed",
      grantId: code.grantId,
      generation: grant.generation,
      actor: code.actor,
    };
  }

  /**
   * The listener turned off or the host identity rotated: every active
   * grant's credentials are voided in one journaled step each (generation
   * + 1, as a grant change with its name and scope unchanged), its apps are
   * signed out, its open sign-in codes end, and its open sessions and event
   * streams end. Enrolled bridge keys and a direct key are not removed, as
   * for any other grant change; they work again once the listener is back.
   */
  voidEveryGrant(): void {
    for (const grant of readAgentGrants(this.#options.connection)) {
      if (!isActive(grant)) continue;
      const record = readAgentGrantRecord(this.#options.connection, String(grant.grantId));
      if (record === undefined || !isActive(record.grant)) continue;
      this.#append(
        String(grant.grantId),
        record.version,
        AGENT_ACCESS_EVENT_NAMES.grantChanged,
        systemActor(),
        {
          grantId: record.grant.grantId,
          name: record.grant.name,
          scope: record.grant.scope,
          generation: record.grant.generation + 1,
          changedAt: iso(this.#now()),
        },
      );
      this.#credentialsVoided(String(grant.grantId), systemActor());
    }
  }

  /**
   * Finishes an app's sign-in for a grant the person approved: stores the
   * token's salted hash beside the direct keys' and journals the sign-in as
   * the person who made the code or approved it. The token lasts 30 days and
   * never past its grant.
   */
  connectOAuth(input: {
    readonly grantId: string;
    readonly clientId: string;
    readonly clientName: string;
    readonly redirectUris: ReadonlyArray<string>;
    readonly returnAddress: string;
    readonly origin: string;
    readonly originKind: AgentOAuthOriginKind;
    /** The grant's generation when the person approved; a later step that voids credentials refuses it. */
    readonly generation: number;
    readonly approval: AgentOAuthApproval;
    readonly actor: EventActor;
  }): AgentOAuthConnectResult {
    const now = this.#now();
    const record = readAgentGrantRecord(this.#options.connection, input.grantId);
    if (
      record === undefined ||
      !isActive(record.grant) ||
      record.grant.generation !== input.generation ||
      Date.parse(record.grant.expiresAt) <= now ||
      this.#options.listener() === undefined
    ) {
      return { kind: "refused" };
    }
    const expiresAt = Math.min(
      now + AGENT_OAUTH_TOKEN_DAYS * DAY_MS,
      Date.parse(record.grant.expiresAt),
    );
    const connectionId = Buffer.from(this.#randomBytes(16)).toString("hex");
    const secret = Buffer.from(this.#randomBytes(32)).toString("base64url");
    const salt = Buffer.from(this.#randomBytes(16)).toString("hex");
    this.#options.connection
      .prepare(
        `INSERT INTO agent_access_oauth_connection_store
           (connection_id, grant_id, generation, client_id, client_name, redirect_uris_json,
            return_address, origin, origin_kind, salt, hash, signed_in_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        connectionId,
        input.grantId,
        record.grant.generation,
        input.clientId,
        input.clientName,
        JSON.stringify(input.redirectUris),
        input.returnAddress,
        input.origin,
        input.originKind,
        salt,
        bearerHash(salt, secret),
        iso(now),
        iso(expiresAt),
      );
    this.#append(
      input.grantId,
      record.version,
      AGENT_ACCESS_EVENT_NAMES.oauthConnected,
      input.actor,
      {
        grantId: input.grantId,
        connectionId,
        clientName: input.clientName,
        returnHost: new URL(input.returnAddress).host,
        originKind: input.originKind,
        approval: input.approval,
        connectedAt: iso(now),
      },
    );
    return {
      kind: "connected",
      token: `oat_${connectionId}_${secret}`,
      expiresInSeconds: Math.max(1, Math.floor((expiresAt - now) / 1_000)),
    };
  }

  /** An app signing itself out (RFC 7009). Anything but its own live token changes nothing. */
  revokeOAuthToken(token: string): void {
    const row = this.#oauthRow(token);
    if (row !== undefined) this.#endSignIn(row, "revoked-by-app", systemActor());
  }

  /**
   * A registration an app made, kept with a sign-in it finished, so the app
   * can sign in again under the same client id while it stays signed in.
   */
  storedOAuthClient(
    clientId: string,
  ): { readonly clientName: string; readonly redirectUris: ReadonlyArray<string> } | undefined {
    const row = this.#options.connection
      .prepare(
        `SELECT client_name, redirect_uris_json FROM agent_access_oauth_connection_store
         WHERE client_id = ? ORDER BY signed_in_at DESC LIMIT 1`,
      )
      .get(clientId) as
      | { readonly client_name: string; readonly redirect_uris_json: string }
      | undefined;
    if (row === undefined) return undefined;
    const uris: unknown = JSON.parse(row.redirect_uris_json);
    return Array.isArray(uris) && uris.every((uri) => typeof uri === "string")
      ? { clientName: row.client_name, redirectUris: uris }
      : undefined;
  }

  /**
   * An agent's machine claims a ticket with the public key it just made. The
   * key is held as pending until the person confirms its fingerprint; a bad
   * proof counts against the ticket and every failure answers the same.
   */
  claim(
    body: unknown,
  ): { readonly kind: "pending"; readonly grantId: string } | { readonly kind: "refused" } {
    let request;
    try {
      request = decodeAgentClaimRequest(body);
    } catch {
      return { kind: "refused" };
    }
    const ticket = this.#tickets.get(String(request.ticketId));
    if (ticket === undefined || ticket.expiresAt <= this.#now()) {
      this.#tickets.delete(String(request.ticketId));
      return { kind: "refused" };
    }
    const offered = sha256(Buffer.from(request.ticketProof, "base64url"));
    if (!timingSafeEqual(offered, ticket.proofDigest)) {
      ticket.failures += 1;
      if (ticket.failures >= MAX_TICKET_FAILURES) this.#tickets.delete(String(request.ticketId));
      return { kind: "refused" };
    }
    const facts = canonicalDeviceKeyFacts(request.publicKey);
    const grant = this.read(ticket.grantId);
    if (facts === undefined || facts.fingerprint !== request.fingerprint || !isActive(grant)) {
      this.#tickets.delete(String(request.ticketId));
      return { kind: "refused" };
    }
    this.#tickets.delete(String(request.ticketId));
    const pending = this.#pending.get(ticket.grantId) ?? new Map<string, PendingKey>();
    pending.set(facts.fingerprint, {
      label: request.label,
      publicKey: facts.canonicalPem,
      claimedAt: iso(this.#now()),
      expiresAt: ticket.expiresAt,
    });
    this.#pending.set(ticket.grantId, pending);
    return { kind: "pending", grantId: ticket.grantId };
  }

  /**
   * Checks one agent request's credential. Bridge requests are signed over the
   * exact request with an enrolled key; direct requests carry the bearer key.
   * Every failure is `unauthorized`, whatever the reason.
   */
  authenticate(input: {
    readonly method: string;
    readonly pathWithQuery: string;
    readonly body: Uint8Array;
    readonly proof: string | null;
    readonly authorization: string | null;
    readonly sourceClass: AgentSourceClass;
    /** The origin the request came in on; an `oat_` token works only on its own. */
    readonly origin?: string;
  }): AgentAuthentication {
    const now = this.#now();
    const listener = this.#options.listener();
    if (listener === undefined) return { kind: "unauthorized" };
    let grant: AgentGrant | undefined;
    let credential: "bridge" | "direct" | "oauth";
    let signIn: OAuthConnectionRow | undefined;
    if (input.proof !== null) {
      const match = PROOF_PATTERN.exec(input.proof);
      if (match === null) return { kind: "unauthorized" };
      const [, grantId = "", fingerprint = "", timestamp = "", nonce = "", signature = ""] = match;
      grant = this.read(grantId);
      const key = grant?.keys.find((entry) => entry.fingerprint === fingerprint);
      const at = Number(timestamp);
      if (grant === undefined || key === undefined || Math.abs(now - at) > PROOF_SKEW_MS) {
        return { kind: "unauthorized" };
      }
      const payload = agentProofPayload({
        method: input.method,
        pathWithQuery: input.pathWithQuery,
        bodyDigest: createHash("sha256").update(input.body).digest("hex"),
        timestamp,
        nonce,
        hostId: listener.hostId,
        grantId,
        fingerprint,
      });
      if (!verifyP256(key.publicKey, payload, signature)) return { kind: "unauthorized" };
      if (!this.#takeNonce(grantId, nonce, now)) return { kind: "unauthorized" };
      credential = "bridge";
    } else if (
      input.authorization !== null &&
      input.authorization.startsWith("Bearer ") &&
      AGENT_OAUTH_TOKEN_PATTERN.test(input.authorization.slice("Bearer ".length).trim())
    ) {
      signIn = this.#oauthRow(input.authorization.slice("Bearer ".length).trim());
      if (signIn === undefined || input.origin === undefined || signIn.origin !== input.origin) {
        return { kind: "unauthorized" };
      }
      grant = this.read(signIn.grant_id);
      // Every step that voids a grant's credentials raises its generation; a
      // sign-in made before it never works again, even if its row survived.
      if (grant === undefined || grant.generation !== signIn.generation) {
        return { kind: "unauthorized" };
      }
      if (Date.parse(signIn.expires_at) <= now) {
        this.#endSignIn(signIn, "expired", systemActor());
        return { kind: "unauthorized" };
      }
      credential = "oauth";
    } else if (input.authorization !== null && input.authorization.startsWith("Bearer ")) {
      const match = BEARER_PATTERN.exec(input.authorization.slice("Bearer ".length).trim());
      if (match === null) return { kind: "unauthorized" };
      const grantId = grantIdFromToken(match[1] ?? "");
      grant = this.read(grantId);
      if (grant === undefined || !grant.scope.direct) return { kind: "unauthorized" };
      const stored = this.#credential(grantId);
      if (stored?.salt === null || stored?.hash === null || stored === undefined) {
        return { kind: "unauthorized" };
      }
      const offered = Buffer.from(bearerHash(stored.salt, match[2] ?? ""), "hex");
      if (!timingSafeEqual(offered, Buffer.from(stored.hash, "hex"))) {
        return { kind: "unauthorized" };
      }
      credential = "direct";
    } else {
      return { kind: "unauthorized" };
    }
    if (!isActive(grant)) return { kind: "unauthorized" };
    if (Date.parse(grant.expiresAt) <= now) {
      this.#revoke(grant, "expired", systemActor());
      return { kind: "unauthorized" };
    }
    const lastUse = this.#credential(String(grant.grantId))?.last_used_at;
    const idleSince = Date.parse(lastUse ?? grant.createdAt);
    if (now - idleSince > AGENT_GRANT_IDLE_DAYS * DAY_MS) {
      this.#revoke(grant, "idle", systemActor());
      return { kind: "unauthorized" };
    }
    const window = recent(this.#requests, String(grant.grantId), now, 60_000);
    if (window.length >= grant.scope.limits.requestsPerMinute) {
      return { kind: "limited", retryAfterSeconds: 60 };
    }
    window.push(now);
    this.#recordUse(String(grant.grantId), input.sourceClass, now);
    if (signIn !== undefined) this.#recordSignInUse(signIn.connection_id, input.sourceClass, now);
    const grantSignal = this.#signal(String(grant.grantId));
    return {
      kind: "authenticated",
      grant,
      credential,
      signal:
        signIn === undefined
          ? grantSignal
          : AbortSignal.any([grantSignal, this.#connectionSignal(signIn.connection_id)]),
    };
  }

  /** Counts one non-idempotent turn against the grant's rolling 24-hour limit, or refuses it. */
  takeTurn(grantId: string): boolean {
    const grant = this.read(grantId);
    if (!isActive(grant)) return false;
    const now = this.#now();
    const turns = recent(this.#turns, grantId, now, DAY_MS);
    const durableCharged = countAgentMutationChargedTurnsSince(
      this.#options.connection,
      `grant:${grantId}`,
      iso(now - DAY_MS),
    );
    if (turns.length + durableCharged >= grant.scope.limits.turnsPerDay) return false;
    turns.push(now);
    return true;
  }

  /** Non-idempotent turns counted in memory for this grant during the rolling 24-hour window. */
  nonIdempotentTurnsCount(grantId: string): number {
    return recent(this.#turns, grantId, this.#now(), DAY_MS).length;
  }

  /** Non-idempotent turn starts currently held in memory for this grant. */
  nonIdempotentTurnStarts(grantId: string): number {
    return this.#turnStarts.get(grantId) ?? 0;
  }

  /** Active durable pending mutation receipt thread IDs currently reserved for this grant. */
  pendingMutationThreadIds(grantId: string): ReadonlyArray<string> {
    return readPendingAgentMutationThreadIds(this.#options.connection, `grant:${grantId}`);
  }

  /** Monotonic per-grant admission transition counter used to detect stale live-running scans. */
  turnAdmissionEpoch(grantId: string): number {
    return this.#admissionEpochs.get(grantId) ?? 0;
  }

  /** Marks that a pending reservation or in-memory turn start transitioned for this grant. */
  markTurnAdmissionChanged(grantId: string): void {
    this.#admissionEpochs.set(grantId, (this.#admissionEpochs.get(grantId) ?? 0) + 1);
  }

  /**
   * Serializes running-turn admission (live running scan + reservation check)
   * per grant so keyed and unkeyed requests share one atomic admission gate.
   */
  async serializeTurnAdmission<T>(grantId: string, work: () => Promise<T> | T): Promise<T> {
    const prior = this.#admissionQueues.get(grantId) ?? Promise.resolve();
    const current = Promise.withResolvers<void>();
    const tail = prior.then(() => current.promise);
    this.#admissionQueues.set(grantId, tail);
    await prior;
    try {
      return await work();
    } finally {
      current.resolve();
      if (this.#admissionQueues.get(grantId) === tail) {
        this.#admissionQueues.delete(grantId);
      }
    }
  }

  /** Journals that an agent started a thread, so it is its own from then on. */
  recordThreadStarted(input: {
    readonly grantId: string;
    readonly threadId: string;
    readonly mode: AgentGrantMode;
    readonly projectId?: string;
  }): void {
    const record = readAgentGrantRecord(this.#options.connection, input.grantId);
    if (record === undefined) return;
    this.#append(
      input.grantId,
      record.version,
      AGENT_ACCESS_EVENT_NAMES.threadStarted,
      systemActor(),
      {
        grantId: input.grantId,
        threadId: input.threadId,
        mode: input.mode,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        startedAt: iso(this.#now()),
      },
    );
  }

  /**
   * Journals a prompt an agent sent a thread, by the id the thread's turn
   * record keeps, so the transcript names the agent as that turn's sender.
   */
  recordTurnSent(input: {
    readonly grantId: string;
    readonly threadId: string;
    readonly mode: AgentGrantMode;
    readonly turnKey: string;
  }): void {
    const record = readAgentGrantRecord(this.#options.connection, input.grantId);
    if (record === undefined) return;
    this.#append(input.grantId, record.version, AGENT_ACCESS_EVENT_NAMES.turnSent, systemActor(), {
      grantId: input.grantId,
      threadId: input.threadId,
      mode: input.mode,
      turnKey: input.turnKey,
      sentAt: iso(this.#now()),
    });
  }

  /**
   * Holds one of a grant's running-turn places from the limit check until the
   * turn has started or failed to. Running turns are read from the threads,
   * which show a turn only once it starts, so two starts checked at the same
   * moment would otherwise both see room for one.
   */
  holdTurnStart(grantId: string): {
    readonly startingAlready: number;
    readonly release: () => void;
  } {
    const startingAlready = this.#turnStarts.get(grantId) ?? 0;
    this.#turnStarts.set(grantId, startingAlready + 1);
    let released = false;
    return {
      startingAlready,
      release: () => {
        if (released) return;
        released = true;
        const left = (this.#turnStarts.get(grantId) ?? 1) - 1;
        if (left <= 0) this.#turnStarts.delete(grantId);
        else this.#turnStarts.set(grantId, left);
        this.markTurnAdmissionChanged(grantId);
      },
    };
  }

  /**
   * Notes a thread the agent ran a turn on, so the running-turn limit reads it
   * even when the agent did not start the thread (a Project thread the person
   * made). Kept in memory, newest last, until observed inactive so a long-running
   * thread is never evicted from admission accounting.
   */
  noteTurnThread(grantId: string, threadId: string, mode: AgentGrantMode): void {
    const threads = this.#turnThreads.get(grantId) ?? new Map<string, AgentGrantMode>();
    threads.delete(threadId);
    threads.set(threadId, mode);
    this.#turnThreads.set(grantId, threads);
  }

  /**
   * Removes a thread from in-memory non-owned active-turn tracking once an
   * authoritative status read confirms it is no longer running or no longer exists.
   */
  forgetTurnThread(grantId: string, threadId: string): void {
    const threads = this.#turnThreads.get(grantId);
    if (threads === undefined) return;
    threads.delete(threadId);
    if (threads.size === 0) this.#turnThreads.delete(grantId);
  }

  turnThreadsOf(
    grantId: string,
  ): ReadonlyArray<{ readonly threadId: string; readonly mode: AgentGrantMode }> {
    return [...(this.#turnThreads.get(grantId) ?? new Map<string, AgentGrantMode>())].map(
      ([threadId, mode]) => ({ threadId, mode }),
    );
  }

  threadOwner(threadId: string): AgentThreadRecord | undefined {
    return readAgentThread(this.#options.connection, threadId);
  }

  threadsOf(grantId: string): ReadonlyArray<AgentThreadRecord> {
    return readAgentThreads(this.#options.connection, grantId);
  }

  /** Every thread an outside agent started, with its agent's name, for "Started by" labels. */
  attributions(): ReadonlyArray<AgentThreadAttribution> {
    return readAgentThreadAttributions(this.#options.connection);
  }

  /** The newest turns outside agents sent, with each agent's name, for per-turn sender labels. */
  turnAttributions(): ReadonlyArray<AgentTurnAttribution> {
    return readAgentTurnAttributions(this.#options.connection);
  }

  /** The grant a product-layer scope id belongs to, for attribution. */
  grantForScope(scopeId: string): AgentGrant | undefined {
    return readAgentGrants(this.#options.connection).find(
      (grant) => String(grant.scopeId) === scopeId,
    );
  }

  /** Ends every grant past its absolute or idle limit; run at start and on a timer. */
  reconcileExpired(): void {
    const now = this.#now();
    for (const row of this.#oauthRows()) {
      if (Date.parse(row.expires_at) <= now) this.#endSignIn(row, "expired", systemActor());
    }
    for (const grant of readAgentGrants(this.#options.connection)) {
      if (!isActive(grant)) continue;
      const lastUse = this.#credential(String(grant.grantId))?.last_used_at;
      if (Date.parse(grant.expiresAt) <= now) this.#revoke(grant, "expired", systemActor());
      else if (now - Date.parse(lastUse ?? grant.createdAt) > AGENT_GRANT_IDLE_DAYS * DAY_MS) {
        this.#revoke(grant, "idle", systemActor());
      }
    }
  }

  // ── Commands ──────────────────────────────────────────────────────────────

  #create(
    name: string,
    scope: AgentGrantScope,
    days: number,
    actor: EventActor,
  ): AgentAccessResult {
    const invalid = this.#invalidScope(scope);
    if (invalid !== undefined) return refused("invalid", invalid);
    const active = readAgentGrants(this.#options.connection).filter(isActive);
    if (active.length >= MAX_AGENT_GRANTS) {
      return refused("too-many", `At most ${MAX_AGENT_GRANTS} agent grants can be active.`);
    }
    const grantId = this.#options.uuid();
    const now = this.#now();
    this.#append(grantId, 0, AGENT_ACCESS_EVENT_NAMES.grantCreated, actor, {
      grantId,
      scopeId: this.#options.uuid(),
      name,
      scope,
      createdAt: iso(now),
      expiresAt: iso(now + days * DAY_MS),
    });
    return this.#grantResult(grantId);
  }

  #change(
    command: Extract<AgentAccessCommand, { kind: "change" }>,
    actor: EventActor,
  ): AgentAccessResult {
    const record = readAgentGrantRecord(this.#options.connection, String(command.grantId));
    if (record === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(record.grant)) return refused("revoked", "That agent grant is revoked.");
    if (record.grant.generation !== command.expectedGeneration) {
      return refused("stale", "The grant changed elsewhere first; read it again.");
    }
    const invalid = this.#invalidScope(command.scope);
    if (invalid !== undefined) return refused("invalid", invalid);
    this.#append(
      String(command.grantId),
      record.version,
      AGENT_ACCESS_EVENT_NAMES.grantChanged,
      actor,
      {
        grantId: command.grantId,
        name: command.name,
        scope: command.scope,
        generation: record.grant.generation + 1,
        changedAt: iso(this.#now()),
      },
    );
    if (!command.scope.direct) this.#clearBearer(String(command.grantId));
    this.#credentialsVoided(String(command.grantId), actor);
    return this.#grantResult(String(command.grantId));
  }

  #revokeByPerson(grantId: string, actor: EventActor): AgentAccessResult {
    const grant = this.read(grantId);
    if (grant === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(grant)) return { kind: "done" };
    this.#revoke(grant, "person", actor);
    return { kind: "done" };
  }

  #issueTicket(grantId: string): AgentAccessResult {
    const grant = this.read(grantId);
    if (grant === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(grant)) return refused("revoked", "That agent grant is revoked.");
    const listener = this.#options.listener();
    if (listener === undefined) {
      return refused("listener-off", LISTENER_OFF_MESSAGE);
    }
    const now = this.#now();
    for (const [id, ticket] of this.#tickets) if (ticket.expiresAt <= now) this.#tickets.delete(id);
    const ticketId = this.#options.uuid();
    const proof = Buffer.from(this.#randomBytes(32));
    const expiresAt = now + AGENT_TICKET_TTL_MS;
    this.#tickets.set(ticketId, {
      grantId,
      proofDigest: sha256(proof),
      expiresAt,
      failures: 0,
    });
    const code = {
      origin: listener.origin,
      hostId: listener.hostId,
      grantId,
      ticketId,
      ticketProof: proof.toString("base64url"),
      ...(listener.pin === undefined ? {} : { pin: listener.pin }),
    };
    return {
      kind: "ticket",
      connectionCode: `${AGENT_CONNECTION_CODE_PREFIX}${Buffer.from(JSON.stringify(code)).toString("base64url")}`,
      expiresAt: iso(expiresAt),
    };
  }

  #confirmKey(grantId: string, fingerprint: string, actor: EventActor): AgentAccessResult {
    const record = readAgentGrantRecord(this.#options.connection, grantId);
    if (record === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(record.grant)) return refused("revoked", "That agent grant is revoked.");
    const pending = this.#pending.get(grantId)?.get(fingerprint);
    if (pending !== undefined && pending.expiresAt <= this.#now()) {
      this.#pending.get(grantId)?.delete(fingerprint);
      return refused(
        "not-pending",
        "That key claimed a connection code that has since expired. Make a new code and join again.",
      );
    }
    if (pending === undefined) {
      return refused("not-pending", "No key with that fingerprint is waiting to be confirmed.");
    }
    if (record.grant.keys.length >= MAX_AGENT_GRANT_KEYS) {
      return refused("too-many", `A grant holds at most ${MAX_AGENT_GRANT_KEYS} keys.`);
    }
    this.#append(grantId, record.version, AGENT_ACCESS_EVENT_NAMES.keyEnrolled, actor, {
      grantId,
      key: {
        fingerprint,
        publicKey: pending.publicKey,
        label: pending.label,
        enrolledAt: iso(this.#now()),
      },
    });
    this.#pending.get(grantId)?.delete(fingerprint);
    return this.#grantResult(grantId);
  }

  #removeKey(grantId: string, fingerprint: string, actor: EventActor): AgentAccessResult {
    const record = readAgentGrantRecord(this.#options.connection, grantId);
    if (record === undefined) return refused("not-found", "No agent grant has that id.");
    if (!record.grant.keys.some((key) => key.fingerprint === fingerprint)) {
      return refused("not-found", "That grant has no key with that fingerprint.");
    }
    this.#append(grantId, record.version, AGENT_ACCESS_EVENT_NAMES.keyRemoved, actor, {
      grantId,
      fingerprint,
      generation: record.grant.generation + 1,
      removedAt: iso(this.#now()),
    });
    this.#credentialsVoided(grantId, actor);
    return this.#grantResult(grantId);
  }

  #rotateDirectKey(grantId: string, actor: EventActor): AgentAccessResult {
    const record = readAgentGrantRecord(this.#options.connection, grantId);
    if (record === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(record.grant)) return refused("revoked", "That agent grant is revoked.");
    if (!record.grant.scope.direct) {
      return refused("invalid", "Turn direct access on for this grant before issuing a key.");
    }
    const listener = this.#options.listener();
    if (listener === undefined) {
      return refused("listener-off", LISTENER_OFF_MESSAGE);
    }
    const secret = Buffer.from(this.#randomBytes(32)).toString("base64url");
    const salt = Buffer.from(this.#randomBytes(16)).toString("hex");
    this.#options.connection
      .prepare(
        `INSERT INTO agent_access_credential_store (grant_id, salt, hash) VALUES (?, ?, ?)
         ON CONFLICT(grant_id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash`,
      )
      .run(grantId, salt, bearerHash(salt, secret));
    this.#append(grantId, record.version, AGENT_ACCESS_EVENT_NAMES.directKeyRotated, actor, {
      grantId,
      generation: record.grant.generation + 1,
      rotatedAt: iso(this.#now()),
    });
    this.#credentialsVoided(grantId, actor);
    return {
      kind: "direct-key",
      key: `oak_${bearerGrantToken(grantId)}_${secret}`,
      endpoint: new URL("/api/agent-access/mcp", listener.origin).toString(),
    };
  }

  #issueSignInCode(grantId: string, actor: EventActor): AgentAccessResult {
    const grant = this.read(grantId);
    if (grant === undefined) return refused("not-found", "No agent grant has that id.");
    if (!isActive(grant)) return refused("revoked", "That agent grant is revoked.");
    if (this.#options.listener() === undefined)
      return refused("listener-off", LISTENER_OFF_MESSAGE);
    const now = this.#now();
    for (const [key, code] of this.#signInCodes) {
      if (code.expiresAt <= now) this.#signInCodes.delete(key);
    }
    if (this.#signInCodes.size >= MAX_OPEN_SIGN_IN_CODES) {
      return refused(
        "too-many",
        "Too many sign-in codes are open. Wait a few minutes and try again.",
      );
    }
    // The alphabet has exactly 32 symbols, so a byte's low five bits pick one
    // evenly. A modulo by the alphabet's length gave the same codes, but code
    // scanning flagged it as biased because it could not see the length.
    const symbols = [...this.#randomBytes(12)]
      .map((byte) => AGENT_SIGN_IN_CODE_ALPHABET.charAt(byte & 0b11111))
      .join("");
    const expiresAt = now + AGENT_SIGN_IN_CODE_TTL_MS;
    this.#signInCodes.set(sha256(Buffer.from(symbols)).toString("hex"), {
      grantId,
      expiresAt,
      actor,
    });
    return decodeAgentAccessResult({
      kind: "sign-in-code",
      grantId,
      code: `${symbols.slice(0, 4)}-${symbols.slice(4, 8)}-${symbols.slice(8)}`,
      expiresAt: iso(expiresAt),
    });
  }

  #signOutApp(grantId: string, connectionId: string, actor: EventActor): AgentAccessResult {
    const row = this.#oauthRows(grantId).find((entry) => entry.connection_id === connectionId);
    if (row === undefined) return refused("not-found", "That app is not signed in to this grant.");
    this.#endSignIn(row, "signed-out", actor);
    return this.#grantResult(grantId);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** A live `oat_` token's sign-in, its secret checked against the stored hash in constant time. */
  #oauthRow(token: string): OAuthConnectionRow | undefined {
    const match = AGENT_OAUTH_TOKEN_PATTERN.exec(token);
    if (match === null) return undefined;
    const row = this.#options.connection
      .prepare(`SELECT * FROM agent_access_oauth_connection_store WHERE connection_id = ?`)
      .get(match[1] ?? "") as OAuthConnectionRow | undefined;
    if (row === undefined) return undefined;
    const offered = Buffer.from(bearerHash(row.salt, match[2] ?? ""), "hex");
    return timingSafeEqual(offered, Buffer.from(row.hash, "hex")) ? row : undefined;
  }

  #oauthRows(grantId?: string): ReadonlyArray<OAuthConnectionRow> {
    return (
      grantId === undefined
        ? this.#options.connection
            .prepare(`SELECT * FROM agent_access_oauth_connection_store ORDER BY signed_in_at`)
            .all()
        : this.#options.connection
            .prepare(
              `SELECT * FROM agent_access_oauth_connection_store WHERE grant_id = ?
               ORDER BY signed_in_at`,
            )
            .all(grantId)
    ) as ReadonlyArray<OAuthConnectionRow>;
  }

  /**
   * What follows each step that raises a grant's generation: its open
   * sign-in codes end, every app's sign-in to it ends, and its open sessions
   * and event streams end, so nothing made before the step outlives it. An
   * authorization code already handed out carries the old generation and is
   * refused when it is exchanged.
   */
  #credentialsVoided(grantId: string, actor: EventActor): void {
    for (const [key, code] of this.#signInCodes) {
      if (code.grantId === grantId) this.#signInCodes.delete(key);
    }
    this.#endSessions(grantId);
    for (const row of this.#oauthRows(grantId)) this.#endSignIn(row, "grant-ended", actor);
  }

  /** Deletes one sign-in, journals why, and ends its open sessions and event streams. */
  #endSignIn(row: OAuthConnectionRow, reason: AgentOAuthDisconnectReason, actor: EventActor): void {
    const deleted = this.#options.connection
      .prepare(`DELETE FROM agent_access_oauth_connection_store WHERE connection_id = ?`)
      .run(row.connection_id);
    this.#connectionSignals.get(row.connection_id)?.abort();
    this.#connectionSignals.delete(row.connection_id);
    this.#connectionLastUseWrite.delete(row.connection_id);
    if (deleted.changes === 0) return;
    const record = readAgentGrantRecord(this.#options.connection, row.grant_id);
    if (record === undefined) return;
    this.#append(row.grant_id, record.version, AGENT_ACCESS_EVENT_NAMES.oauthDisconnected, actor, {
      grantId: row.grant_id,
      connectionId: row.connection_id,
      reason,
      disconnectedAt: iso(this.#now()),
    });
  }

  #connectionSignal(connectionId: string): AbortSignal {
    const existing = this.#connectionSignals.get(connectionId);
    if (existing !== undefined && !existing.signal.aborted) return existing.signal;
    const controller = new AbortController();
    this.#connectionSignals.set(connectionId, controller);
    return controller.signal;
  }

  #recordSignInUse(connectionId: string, sourceClass: AgentSourceClass, now: number): void {
    const last = this.#connectionLastUseWrite.get(connectionId) ?? 0;
    if (now - last < LAST_USE_WRITE_INTERVAL_MS) return;
    this.#connectionLastUseWrite.set(connectionId, now);
    this.#options.connection
      .prepare(
        `UPDATE agent_access_oauth_connection_store SET last_used_at = ?, last_source_class = ?
         WHERE connection_id = ?`,
      )
      .run(iso(now), sourceClass, connectionId);
  }

  #invalidScope(scope: AgentGrantScope): string | undefined {
    try {
      decodeAgentGrantScope(scope);
    } catch {
      return "The grant's scope is not valid.";
    }
    for (const projectId of scope.projects) {
      const type = this.#options.projectType(String(projectId));
      if (type === undefined) return `No active Project has the id ${String(projectId)}.`;
      if (type !== THREAD_ROUTE.text && !scope.modes.includes(type)) {
        return `A ${type} Project needs the ${type} mode in the grant.`;
      }
    }
    if (scope.projects.length === 0 && scope.modes.some((mode) => mode !== THREAD_ROUTE.text)) {
      return "Grant access to at least one Project to include folder or general threads.";
    }
    return undefined;
  }

  #revoke(grant: AgentGrant, reason: "person" | "expired" | "idle", actor: EventActor): void {
    const record = readAgentGrantRecord(this.#options.connection, String(grant.grantId));
    if (record === undefined || !isActive(record.grant)) return;
    this.#append(
      String(grant.grantId),
      record.version,
      AGENT_ACCESS_EVENT_NAMES.grantRevoked,
      actor,
      {
        grantId: grant.grantId,
        reason,
        generation: record.grant.generation + 1,
        revokedAt: iso(this.#now()),
      },
    );
    this.#clearBearer(String(grant.grantId));
    this.#pending.delete(String(grant.grantId));
    for (const [id, ticket] of this.#tickets) {
      if (ticket.grantId === String(grant.grantId)) this.#tickets.delete(id);
    }
    this.#credentialsVoided(String(grant.grantId), actor);
    const revoked = this.read(String(grant.grantId));
    if (revoked !== undefined) for (const listener of this.#revokedListeners) listener(revoked);
  }

  #signal(grantId: string): AbortSignal {
    const existing = this.#signals.get(grantId);
    if (existing !== undefined && !existing.signal.aborted) return existing.signal;
    const controller = new AbortController();
    this.#signals.set(grantId, controller);
    return controller.signal;
  }

  #endSessions(grantId: string): void {
    this.#signals.get(grantId)?.abort();
    this.#signals.delete(grantId);
    this.#nonces.delete(grantId);
  }

  #takeNonce(grantId: string, nonce: string, now: number): boolean {
    const seen = this.#nonces.get(grantId) ?? new Map<string, number>();
    for (const [value, expiresAt] of seen) if (expiresAt <= now) seen.delete(value);
    if (seen.has(nonce)) return false;
    seen.set(nonce, now + NONCE_TTL_MS);
    this.#nonces.set(grantId, seen);
    return true;
  }

  #credential(grantId: string):
    | {
        readonly salt: string | null;
        readonly hash: string | null;
        readonly last_used_at: string | null;
        readonly last_source_class: AgentSourceClass | null;
      }
    | undefined {
    return this.#options.connection
      .prepare(
        `SELECT salt, hash, last_used_at, last_source_class FROM agent_access_credential_store
         WHERE grant_id = ?`,
      )
      .get(grantId) as
      | {
          readonly salt: string | null;
          readonly hash: string | null;
          readonly last_used_at: string | null;
          readonly last_source_class: AgentSourceClass | null;
        }
      | undefined;
  }

  #clearBearer(grantId: string): void {
    this.#options.connection
      .prepare(
        `UPDATE agent_access_credential_store SET salt = NULL, hash = NULL WHERE grant_id = ?`,
      )
      .run(grantId);
  }

  #recordUse(grantId: string, sourceClass: AgentSourceClass, now: number): void {
    const last = this.#lastUseWrite.get(grantId) ?? 0;
    if (now - last < LAST_USE_WRITE_INTERVAL_MS) return;
    this.#lastUseWrite.set(grantId, now);
    this.#options.connection
      .prepare(
        `INSERT INTO agent_access_credential_store (grant_id, last_used_at, last_source_class)
         VALUES (?, ?, ?)
         ON CONFLICT(grant_id) DO UPDATE SET
           last_used_at = excluded.last_used_at, last_source_class = excluded.last_source_class`,
      )
      .run(grantId, iso(now), sourceClass);
  }

  #view(grant: AgentGrant): AgentGrantView {
    const grantId = String(grant.grantId);
    const stored = this.#credential(grantId);
    const now = this.#now();
    const pending: ReadonlyArray<AgentPendingClaim> = [
      ...(this.#pending.get(grantId)?.entries() ?? []),
    ]
      .filter(([, entry]) => entry.expiresAt > now)
      .map(([fingerprint, entry]) => ({
        grantId: grant.grantId,
        fingerprint,
        label: entry.label,
        claimedAt: entry.claimedAt,
      }));
    return {
      grant,
      pendingClaims: pending,
      directKey: stored?.hash !== null && stored?.hash !== undefined,
      ...(stored?.last_used_at === null || stored?.last_used_at === undefined
        ? {}
        : { lastUsedAt: decodeTimestamp(stored.last_used_at) }),
      ...(stored?.last_source_class === null || stored?.last_source_class === undefined
        ? {}
        : { lastSourceClass: stored.last_source_class }),
      threadsStarted: this.threadsOf(grantId).length,
      turnsToday:
        recent(this.#turns, grantId, now, DAY_MS).length +
        countAgentMutationChargedTurnsSince(
          this.#options.connection,
          `grant:${grantId}`,
          iso(now - DAY_MS),
        ),
      signIns: this.#oauthRows(grantId).map((row): AgentOAuthSignIn => ({
        connectionId: decodeConnectionId(row.connection_id),
        clientName: row.client_name,
        returnHost: new URL(row.return_address).host,
        originKind: row.origin_kind,
        signedInAt: decodeTimestamp(row.signed_in_at),
        expiresAt: decodeTimestamp(row.expires_at),
        ...(row.last_used_at === null ? {} : { lastUsedAt: decodeTimestamp(row.last_used_at) }),
        ...(row.last_source_class === null ? {} : { lastSourceClass: row.last_source_class }),
      })),
    };
  }

  #grantResult(grantId: string): AgentAccessResult {
    const grant = this.read(grantId);
    return grant === undefined
      ? refused("not-found", "No agent grant has that id.")
      : decodeAgentAccessResult({ kind: "grant", grant: this.#view(grant) });
  }

  #append(
    grantId: string,
    expectedVersion: number,
    eventName: string,
    actor: EventActor,
    payload: unknown,
  ): void {
    this.#options.journal.append({
      aggregate: {
        aggregateType: AGENT_ACCESS_AGGREGATE,
        aggregateId: decodeAggregateId(grantId),
      },
      expectedVersion: decodeAggregateVersion(expectedVersion),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: decodeEventName(eventName),
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor,
          occurredAt: iso(this.#now()),
          payload,
        },
      ],
    });
  }
}

function isActive(grant: AgentGrant | undefined): grant is AgentGrant {
  return grant !== undefined && grant.state === "active";
}

function verifyP256(publicKey: string, payload: string, signature: string): boolean {
  try {
    return verify(
      "sha256",
      Buffer.from(payload, "utf8"),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}

function bearerHash(salt: string, secret: string): string {
  return createHash("sha256").update(`${salt}:${secret}`).digest("hex");
}

function grantIdFromToken(token: string): string {
  return `${token.slice(0, 8)}-${token.slice(8, 12)}-${token.slice(12, 16)}-${token.slice(16, 20)}-${token.slice(20)}`;
}

function sha256(value: Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}

function recent(
  store: Map<string, Array<number>>,
  key: string,
  now: number,
  windowMs: number,
): Array<number> {
  const kept = (store.get(key) ?? []).filter((at) => now - at < windowMs);
  store.set(key, kept);
  return kept;
}

function iso(at: number): UtcTimestamp {
  return decodeTimestamp(new Date(at).toISOString());
}

/** The host itself, for facts no person decided: an expiry, a thread an agent started. */
function systemActor(): EventActor {
  return { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID };
}

/** The person at this host, for grant changes made at a local window or the loopback CLI. */
export const AGENT_ACCESS_LOCAL_ACTOR: EventActor = {
  kind: "local-user",
  actorId: OCTANT_LOCAL_ACTOR_ID,
};

function refused(
  reason: Extract<AgentAccessResult, { kind: "refused" }>["reason"],
  message: string,
): AgentAccessResult {
  return { kind: "refused", reason, message };
}
