import { createHash, randomBytes as defaultRandomBytes, timingSafeEqual } from "node:crypto";
import {
  AGENT_OAUTH_ROUTES,
  AGENT_OAUTH_SCOPE,
  AgentOAuthClientName,
  AgentOAuthRequestId,
  UtcTimestamp,
  type AgentOAuthApproval,
  type AgentOAuthOriginKind,
  type AgentOAuthSignInAnswer,
  type AgentOAuthSignInRequestView,
  type EventActor,
} from "@octant/contracts";
import { Schema } from "effect";
import type { AgentAccessService } from "./agentAccessService";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const isClientName = Schema.is(AgentOAuthClientName);
const decodeRequestId = Schema.decodeUnknownSync(AgentOAuthRequestId);

/** An open sign-in waits this long for the person. */
const SIGN_IN_REQUEST_TTL_MS = 5 * 60 * 1_000;
const MAX_OPEN_SIGN_INS_PER_SOURCE = 5;
const MAX_OPEN_SIGN_INS = 20;
const MAX_WRONG_CODES_PER_SIGN_IN = 5;
const AUTHORIZATION_CODE_TTL_MS = 60_000;
const MAX_AUTHORIZATION_CODES = 64;
const REGISTRATION_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_REGISTRATIONS = 256;
/** One address cannot hold the shared registrations, as it cannot hold every open sign-in. */
const MAX_REGISTRATIONS_PER_SOURCE = 16;
const MAX_RETURN_ADDRESSES = 8;
const MAX_RETURN_ADDRESS_LENGTH = 2_048;
const MAX_STATE_LENGTH = 1_024;
const MINUTE_MS = 60_000;
/** Per-source budgets, in the spirit of pairing's: bounded tries in a window. */
const REGISTRATIONS_PER_SOURCE_PER_MINUTE = 20;
const WRONG_CODES_PER_SOURCE_PER_15_MINUTES = 10;
const TOKEN_REQUESTS_PER_SOURCE_PER_MINUTE = 30;
const TOKEN_REQUESTS_PER_CLIENT_PER_MINUTE = 10;
/**
 * Budgets are keyed by source and by known client only, so their number
 * follows the peers on the private network; this bound and the sweep keep a
 * peer that varies its keys from growing memory.
 */
const MAX_BUDGETS = 4_096;
const PKCE_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const S256_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The address a sign-in arrived on: one Octant serves and named as its issuer. */
export interface AgentOAuthOrigin {
  readonly origin: string;
  readonly kind: AgentOAuthOriginKind;
}

export interface AgentOAuthServiceOptions {
  readonly access: Pick<
    AgentAccessService,
    "read" | "redeemSignInCode" | "connectOAuth" | "revokeOAuthToken" | "storedOAuthClient"
  >;
  readonly now?: () => number;
  readonly randomBytes?: (size: number) => Uint8Array;
}

interface Registration {
  readonly clientName: string;
  readonly redirectUris: ReadonlyArray<string>;
  readonly source: string;
  readonly expiresAt: number;
}

interface Budget {
  readonly windowMs: number;
  readonly uses: ReadonlyArray<number>;
}

interface PendingSignIn {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: ReadonlyArray<string>;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly origin: AgentOAuthOrigin;
  readonly state: string | undefined;
  readonly source: string;
  readonly pageSecretDigest: Buffer;
  readonly expiresAt: number;
  wrongCodes: number;
}

interface IssuedCode {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: ReadonlyArray<string>;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly origin: AgentOAuthOrigin;
  readonly grantId: string;
  /** The grant's generation at approval: a code outlives no step that voids its credentials. */
  readonly generation: number;
  readonly approval: AgentOAuthApproval;
  readonly actor: EventActor;
  readonly expiresAt: number;
}

/** What the sign-in page shows: the name the app gives itself and where it returns. */
export interface AgentSignInPageFacts {
  readonly requestId: string;
  readonly pageSecret: string;
  readonly clientName: string;
  readonly returnAddress: string;
  readonly returnsToThisComputer: boolean;
  readonly origin: AgentOAuthOrigin;
}

export type AgentAuthorizeOutcome =
  /** Shown on the page and never sent to the return address. */
  | { readonly kind: "page-error"; readonly status: number; readonly message: string }
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "page"; readonly page: AgentSignInPageFacts };

export type AgentPageAnswerOutcome =
  | { readonly kind: "page-error"; readonly status: number; readonly message: string }
  | { readonly kind: "redirect"; readonly url: string }
  | {
      readonly kind: "wrong-code";
      readonly page: AgentSignInPageFacts;
      readonly message: string;
      readonly status: number;
    };

export type AgentOAuthJsonAnswer = {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
};

/**
 * OAuth 2.1 sign-in for the agent endpoint (docs/design/agent-access.md).
 * Registrations, open sign-ins and authorization codes live in this process
 * only and are lost on restart; a finished sign-in is stored by the agent
 * access service with its token's hash. A sign-in finishes only with a
 * sign-in code the person made in Octant for a grant, typed on the page that
 * holds its secret, or with an approval from the person's own paired browser.
 */
export class AgentOAuthService {
  readonly #access: AgentOAuthServiceOptions["access"];
  readonly #now: () => number;
  readonly #randomBytes: (size: number) => Uint8Array;
  readonly #registrations = new Map<string, Registration>();
  readonly #pending = new Map<string, PendingSignIn>();
  readonly #codes = new Map<string, IssuedCode>();
  readonly #budgets = new Map<string, Budget>();
  #budgetsSweptAt = 0;

  constructor(options: AgentOAuthServiceOptions) {
    this.#access = options.access;
    this.#now = options.now ?? Date.now;
    this.#randomBytes = options.randomBytes ?? ((size) => defaultRandomBytes(size));
  }

  protectedResourceMetadata(origin: AgentOAuthOrigin): Readonly<Record<string, unknown>> {
    return {
      resource: resourceOf(origin),
      authorization_servers: [origin.origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [AGENT_OAUTH_SCOPE],
      resource_name: "Octant",
    };
  }

  authorizationServerMetadata(origin: AgentOAuthOrigin): Readonly<Record<string, unknown>> {
    return {
      issuer: origin.origin,
      authorization_endpoint: `${origin.origin}${AGENT_OAUTH_ROUTES.authorize}`,
      token_endpoint: `${origin.origin}${AGENT_OAUTH_ROUTES.token}`,
      registration_endpoint: `${origin.origin}${AGENT_OAUTH_ROUTES.register}`,
      revocation_endpoint: `${origin.origin}${AGENT_OAUTH_ROUTES.revoke}`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [AGENT_OAUTH_SCOPE],
      authorization_response_iss_parameter_supported: true,
    };
  }

  /**
   * RFC 7591 for public clients only. Octant never fetches anything an app
   * names: there are no client metadata documents, so registration is the
   * only way an app introduces itself.
   */
  register(body: unknown, source: string): AgentOAuthJsonAnswer {
    const now = this.#now();
    if (!this.#take(`register:${source}`, REGISTRATIONS_PER_SOURCE_PER_MINUTE, MINUTE_MS)) {
      return { status: 429, body: { error: "temporarily_unavailable" } };
    }
    const metadata = asObject(body);
    if (metadata === undefined) return invalidMetadata("The registration must be a JSON object.");
    const method = metadata["token_endpoint_auth_method"];
    if (method !== undefined && method !== "none") {
      return invalidMetadata("Octant registers public clients only.");
    }
    const grantTypes = metadata["grant_types"];
    if (
      grantTypes !== undefined &&
      (!Array.isArray(grantTypes) ||
        !grantTypes.includes("authorization_code") ||
        grantTypes.some((type) => type !== "authorization_code" && type !== "refresh_token"))
    ) {
      return invalidMetadata("Octant offers the authorization code grant only.");
    }
    const responseTypes = metadata["response_types"];
    if (
      responseTypes !== undefined &&
      (!Array.isArray(responseTypes) || responseTypes.some((type) => type !== "code"))
    ) {
      return invalidMetadata("Octant offers the code response type only.");
    }
    const uris = metadata["redirect_uris"];
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > MAX_RETURN_ADDRESSES ||
      !uris.every((uri) => typeof uri === "string" && returnAddressKind(uri) !== undefined)
    ) {
      return {
        status: 400,
        body: {
          error: "invalid_redirect_uri",
          error_description:
            "Return addresses must be loopback http addresses or exact https addresses.",
        },
      };
    }
    for (const [id, registration] of this.#registrations) {
      if (registration.expiresAt <= now) this.#registrations.delete(id);
    }
    const heldBySource = [...this.#registrations.values()].filter(
      (registration) => registration.source === source,
    ).length;
    if (heldBySource >= MAX_REGISTRATIONS_PER_SOURCE) {
      return { status: 429, body: { error: "temporarily_unavailable" } };
    }
    if (this.#registrations.size >= MAX_REGISTRATIONS) {
      return { status: 503, body: { error: "temporarily_unavailable" } };
    }
    const clientName = cleanClientName(metadata["client_name"]);
    const clientId = Buffer.from(this.#randomBytes(16)).toString("hex");
    const redirectUris: ReadonlyArray<string> = uris.filter(
      (uri): uri is string => typeof uri === "string",
    );
    this.#registrations.set(clientId, {
      clientName,
      redirectUris,
      source,
      expiresAt: now + REGISTRATION_TTL_MS,
    });
    return {
      status: 201,
      body: {
        client_id: clientId,
        client_id_issued_at: Math.floor(now / 1_000),
        client_name: clientName,
        redirect_uris: redirectUris,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
    };
  }

  /**
   * The sign-in page's request. Until the client and its return address are
   * known good, a failure shows on the page and is never redirected; after,
   * it returns to the app as OAuth says.
   */
  authorize(
    query: URLSearchParams,
    origin: AgentOAuthOrigin,
    source: string,
  ): AgentAuthorizeOutcome {
    const now = this.#now();
    const clientId = query.get("client_id") ?? "";
    const client = this.#client(clientId);
    if (client === undefined) {
      return pageError(400, "Octant does not know this app. Start the sign-in again from the app.");
    }
    const redirectUri = query.get("redirect_uri") ?? "";
    if (!registeredReturnAddress(client.redirectUris, redirectUri)) {
      return pageError(
        400,
        "This sign-in names a return address the app did not register. Start the sign-in again from the app.",
      );
    }
    const state = query.get("state") ?? undefined;
    const fail = (error: string, description: string): AgentAuthorizeOutcome => ({
      kind: "redirect",
      url: returnUrl(redirectUri, origin, state, { error, error_description: description }),
    });
    if (state !== undefined && state.length > MAX_STATE_LENGTH) {
      return fail("invalid_request", "state is too long.");
    }
    if (query.get("response_type") !== "code") {
      return fail("unsupported_response_type", "Octant offers the code response type only.");
    }
    const challenge = query.get("code_challenge") ?? "";
    if (query.get("code_challenge_method") !== "S256" || !S256_CHALLENGE_PATTERN.test(challenge)) {
      return fail("invalid_request", "Octant requires PKCE with S256.");
    }
    const resource = query.get("resource");
    if (resource !== resourceOf(origin)) {
      return fail("invalid_target", "resource must name this address's agent endpoint.");
    }
    const scope = query.get("scope");
    if (scope !== null && scope.split(" ").some((entry) => entry !== AGENT_OAUTH_SCOPE)) {
      return fail("invalid_scope", `Octant offers the ${AGENT_OAUTH_SCOPE} scope only.`);
    }
    this.#sweep(now);
    const fromSource = [...this.#pending.values()].filter((entry) => entry.source === source);
    if (
      fromSource.length >= MAX_OPEN_SIGN_INS_PER_SOURCE ||
      this.#pending.size >= MAX_OPEN_SIGN_INS
    ) {
      return pageError(
        429,
        "Too many sign-ins are open. Finish or close one, or wait five minutes, and try again.",
      );
    }
    const id = Buffer.from(this.#randomBytes(16)).toString("base64url");
    const pageSecret = Buffer.from(this.#randomBytes(32)).toString("base64url");
    const pending: PendingSignIn = {
      id,
      clientId,
      clientName: client.clientName,
      redirectUris: client.redirectUris,
      redirectUri,
      codeChallenge: challenge,
      resource,
      origin,
      state,
      source,
      pageSecretDigest: sha256(pageSecret),
      expiresAt: now + SIGN_IN_REQUEST_TTL_MS,
      wrongCodes: 0,
    };
    this.#pending.set(id, pending);
    return { kind: "page", page: pageFacts(pending, pageSecret) };
  }

  /** The page's answer: a sign-in code, or Deny. Either needs the page's own secret. */
  answerOnPage(
    form: URLSearchParams,
    origin: AgentOAuthOrigin,
    source: string,
  ): AgentPageAnswerOutcome {
    const now = this.#now();
    this.#sweep(now);
    const pending = this.#pending.get(form.get("request") ?? "");
    const pageSecret = form.get("page") ?? "";
    if (
      pending === undefined ||
      pending.origin.origin !== origin.origin ||
      !timingSafeEqual(sha256(pageSecret), pending.pageSecretDigest)
    ) {
      return pageError(410, "This sign-in has ended. Start it again from the app.");
    }
    if (form.get("action") === "deny") {
      this.#pending.delete(pending.id);
      return { kind: "redirect", url: deniedUrl(pending) };
    }
    if (
      !this.#take(
        `wrong-code:${source}`,
        WRONG_CODES_PER_SOURCE_PER_15_MINUTES,
        15 * MINUTE_MS,
        false,
      )
    ) {
      return pageError(429, "Too many wrong sign-in codes from this address. Try again later.");
    }
    const redeemed = this.#access.redeemSignInCode(form.get("code") ?? "");
    if (redeemed.kind === "wrong") {
      this.#take(`wrong-code:${source}`, WRONG_CODES_PER_SOURCE_PER_15_MINUTES, 15 * MINUTE_MS);
      pending.wrongCodes += 1;
      if (pending.wrongCodes >= MAX_WRONG_CODES_PER_SIGN_IN) {
        this.#pending.delete(pending.id);
        return pageError(
          410,
          "Five wrong sign-in codes ended this sign-in. Start it again from the app.",
        );
      }
      return {
        kind: "wrong-code",
        status: 400,
        page: pageFacts(pending, pageSecret),
        message:
          "That sign-in code is not right, or it has expired. Check it, or make a new one in Agent access.",
      };
    }
    return {
      kind: "redirect",
      url: this.#approve(
        pending,
        redeemed.grantId,
        redeemed.generation,
        "sign-in-code",
        redeemed.actor,
      ),
    };
  }

  /** A pending sign-in as a paired browser is shown it. */
  describe(requestId: string): AgentOAuthSignInAnswer {
    this.#sweep(this.#now());
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return signInEnded();
    const view: AgentOAuthSignInRequestView = {
      requestId: decodeRequestId(pending.id),
      clientName: pending.clientName,
      returnAddress: pending.redirectUri,
      returnsToThisComputer: returnAddressKind(pending.redirectUri) === "loopback",
      origin: pending.origin.origin,
      originKind: pending.origin.kind,
      expiresAt: decodeTimestamp(new Date(pending.expiresAt).toISOString()),
    };
    return { kind: "request", request: view };
  }

  /**
   * The person approves from their own paired browser at Full. The route
   * checks the principal before calling this; here the grant must still be
   * one an app can sign in to.
   */
  approveFromBrowser(
    requestId: string,
    grantId: string,
    actor: EventActor,
  ): AgentOAuthSignInAnswer {
    this.#sweep(this.#now());
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return signInEnded();
    const grant = this.#access.read(grantId);
    if (grant === undefined) {
      return { kind: "refused", reason: "not-found", message: "No agent grant has that id." };
    }
    if (grant.state !== "active" || Date.parse(grant.expiresAt) <= this.#now()) {
      return { kind: "refused", reason: "revoked", message: "That agent grant has ended." };
    }
    return {
      kind: "redirect",
      url: this.#approve(pending, grantId, grant.generation, "paired-browser", actor),
    };
  }

  denyFromBrowser(requestId: string): AgentOAuthSignInAnswer {
    this.#sweep(this.#now());
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return signInEnded();
    this.#pending.delete(pending.id);
    return { kind: "redirect", url: deniedUrl(pending) };
  }

  /**
   * The authorization code grant. Every failure is `invalid_grant`, whatever
   * the reason, and a code is spent by its first use, right or wrong.
   */
  token(form: URLSearchParams, origin: AgentOAuthOrigin, source: string): AgentOAuthJsonAnswer {
    const now = this.#now();
    if (!this.#take(`token:${source}`, TOKEN_REQUESTS_PER_SOURCE_PER_MINUTE, MINUTE_MS)) {
      return { status: 429, body: { error: "temporarily_unavailable" } };
    }
    // Only a client Octant knows gets its own budget, so a made-up client id
    // leaves nothing behind. It is kept per source too: a client id is no
    // secret (the sign-in link carries it), and another address spending it
    // must not starve the app's own exchange.
    const clientId = form.get("client_id") ?? "";
    if (
      this.#client(clientId) !== undefined &&
      !this.#take(
        `token-client:${clientId}:${source}`,
        TOKEN_REQUESTS_PER_CLIENT_PER_MINUTE,
        MINUTE_MS,
      )
    ) {
      return { status: 429, body: { error: "temporarily_unavailable" } };
    }
    const key = sha256(form.get("code") ?? "").toString("hex");
    const issued = this.#codes.get(key);
    this.#codes.delete(key);
    const verifier = form.get("code_verifier") ?? "";
    const resource = form.get("resource");
    if (
      form.get("grant_type") !== "authorization_code" ||
      issued === undefined ||
      issued.expiresAt <= now ||
      issued.clientId !== clientId ||
      issued.redirectUri !== form.get("redirect_uri") ||
      issued.origin.origin !== origin.origin ||
      (resource !== null && resource !== issued.resource) ||
      !PKCE_PATTERN.test(verifier) ||
      sha256(verifier).toString("base64url") !== issued.codeChallenge
    ) {
      return invalidGrant();
    }
    const connected = this.#access.connectOAuth({
      grantId: issued.grantId,
      clientId: issued.clientId,
      clientName: issued.clientName,
      redirectUris: issued.redirectUris,
      returnAddress: issued.redirectUri,
      origin: issued.origin.origin,
      originKind: issued.origin.kind,
      generation: issued.generation,
      approval: issued.approval,
      actor: issued.actor,
    });
    if (connected.kind !== "connected") return invalidGrant();
    // The sign-in now keeps the registration; it no longer counts as held.
    this.#registrations.delete(issued.clientId);
    return {
      status: 200,
      body: {
        access_token: connected.token,
        token_type: "Bearer",
        expires_in: connected.expiresInSeconds,
        scope: AGENT_OAUTH_SCOPE,
      },
    };
  }

  /** RFC 7009: always answers 200, whether or not the token was live. */
  revoke(form: URLSearchParams): AgentOAuthJsonAnswer {
    this.#access.revokeOAuthToken((form.get("token") ?? "").trim());
    return { status: 200, body: {} };
  }

  #approve(
    pending: PendingSignIn,
    grantId: string,
    generation: number,
    approval: AgentOAuthApproval,
    actor: EventActor,
  ): string {
    const now = this.#now();
    this.#pending.delete(pending.id);
    for (const [key, issued] of this.#codes) if (issued.expiresAt <= now) this.#codes.delete(key);
    // Codes live 60 seconds; this bound only matters if apps never redeem them.
    while (this.#codes.size >= MAX_AUTHORIZATION_CODES) {
      const oldest = this.#codes.keys().next().value;
      if (oldest === undefined) break;
      this.#codes.delete(oldest);
    }
    const code = Buffer.from(this.#randomBytes(32)).toString("base64url");
    this.#codes.set(sha256(code).toString("hex"), {
      clientId: pending.clientId,
      clientName: pending.clientName,
      redirectUris: pending.redirectUris,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      resource: pending.resource,
      origin: pending.origin,
      grantId,
      generation,
      approval,
      actor,
      expiresAt: now + AUTHORIZATION_CODE_TTL_MS,
    });
    return returnUrl(pending.redirectUri, pending.origin, pending.state, { code });
  }

  #client(
    clientId: string,
  ): { readonly clientName: string; readonly redirectUris: ReadonlyArray<string> } | undefined {
    if (clientId === "") return undefined;
    const registered = this.#registrations.get(clientId);
    if (registered !== undefined && registered.expiresAt > this.#now()) return registered;
    return /^[0-9a-f]{32}$/.test(clientId) ? this.#access.storedOAuthClient(clientId) : undefined;
  }

  #sweep(now: number): void {
    for (const [id, pending] of this.#pending)
      if (pending.expiresAt <= now) this.#pending.delete(id);
  }

  /**
   * Counts one use against a sliding window; `record: false` only asks
   * whether one is left. When the budgets are full a new key is refused
   * rather than let one peer push out another's count.
   */
  #take(key: string, limit: number, windowMs: number, record = true): boolean {
    const now = this.#now();
    this.#sweepBudgets(now);
    const held = this.#budgets.get(key);
    const kept = (held?.uses ?? []).filter((at) => now - at < windowMs);
    if (kept.length >= limit) {
      this.#budgets.set(key, { windowMs, uses: kept });
      return false;
    }
    if (!record) return true;
    if (held === undefined && this.#budgets.size >= MAX_BUDGETS) return false;
    this.#budgets.set(key, { windowMs, uses: [...kept, now] });
    return true;
  }

  /** Drops every budget whose window has passed: once a minute, or when they are full. */
  #sweepBudgets(now: number): void {
    if (now - this.#budgetsSweptAt < MINUTE_MS && this.#budgets.size < MAX_BUDGETS) return;
    this.#budgetsSweptAt = now;
    for (const [key, budget] of this.#budgets) {
      if (budget.uses.every((at) => now - at >= budget.windowMs)) this.#budgets.delete(key);
    }
  }

  /** How much this process holds in memory, so its bounds can be checked. */
  held(): {
    readonly registrations: number;
    readonly signIns: number;
    readonly codes: number;
    readonly budgets: number;
  } {
    return {
      registrations: this.#registrations.size,
      signIns: this.#pending.size,
      codes: this.#codes.size,
      budgets: this.#budgets.size,
    };
  }
}

/**
 * Return addresses an app may register: loopback `http` on any port (RFC
 * 8252), or an exact `https` address. App schemes are refused: Octant cannot
 * tell which app owns one.
 */
export function returnAddressKind(uri: string): "loopback" | "https" | undefined {
  if (uri.length > MAX_RETURN_ADDRESS_LENGTH) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return undefined;
  }
  if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "" || uri.includes("#")) {
    return undefined;
  }
  if (parsed.protocol === "http:") {
    return parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "[::1]"
      ? "loopback"
      : undefined;
  }
  return parsed.protocol === "https:" ? "https" : undefined;
}

/** Exact match, except that a loopback address may name any port. */
function registeredReturnAddress(registered: ReadonlyArray<string>, requested: string): boolean {
  const kind = returnAddressKind(requested);
  if (kind === undefined) return false;
  if (kind === "https") return registered.includes(requested);
  const asked = new URL(requested);
  return registered.some((uri) => {
    if (returnAddressKind(uri) !== "loopback") return false;
    const known = new URL(uri);
    return (
      known.hostname === asked.hostname &&
      known.pathname === asked.pathname &&
      known.search === asked.search
    );
  });
}

function resourceOf(origin: AgentOAuthOrigin): string {
  return `${origin.origin}/api/agent-access/mcp`;
}

function returnUrl(
  redirectUri: string,
  origin: AgentOAuthOrigin,
  state: string | undefined,
  values: Readonly<Record<string, string>>,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(values)) url.searchParams.set(name, value);
  if (state !== undefined) url.searchParams.set("state", state);
  url.searchParams.set("iss", origin.origin);
  return url.toString();
}

function deniedUrl(pending: PendingSignIn): string {
  return returnUrl(pending.redirectUri, pending.origin, pending.state, {
    error: "access_denied",
  });
}

function pageFacts(pending: PendingSignIn, pageSecret: string): AgentSignInPageFacts {
  return {
    requestId: pending.id,
    pageSecret,
    clientName: pending.clientName,
    returnAddress: pending.redirectUri,
    returnsToThisComputer: returnAddressKind(pending.redirectUri) === "loopback",
    origin: pending.origin,
  };
}

/**
 * Control and format characters removed, at most 80 characters, and never
 * empty. Format characters include the bidirectional overrides (U+202E and
 * its kin), which would let a name reorder the text around it on the page.
 */
function cleanClientName(value: unknown): string {
  const characters =
    typeof value === "string" ? [...value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()] : [];
  while (characters.join("").length > 80) characters.pop();
  const cleaned = characters.join("").trim();
  return isClientName(cleaned) ? cleaned : "Unnamed app";
}

function pageError(
  status: number,
  message: string,
): {
  readonly kind: "page-error";
  readonly status: number;
  readonly message: string;
} {
  return { kind: "page-error", status, message };
}

function signInEnded(): AgentOAuthSignInAnswer {
  return {
    kind: "refused",
    reason: "not-found",
    message: "This sign-in has ended. Start it again from the app.",
  };
}

function invalidMetadata(description: string): AgentOAuthJsonAnswer {
  return {
    status: 400,
    body: { error: "invalid_client_metadata", error_description: description },
  };
}

function invalidGrant(): AgentOAuthJsonAnswer {
  return { status: 400, body: { error: "invalid_grant" } };
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function asObject(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}
