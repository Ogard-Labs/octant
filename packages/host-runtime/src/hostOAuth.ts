import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { issuerRequestDeadline } from "./issuerRequest";
import {
  SLACK_MCP_USER_OAUTH,
  isSlackMcpUserGrantBinding,
  isSlackMcpUserDescriptorBinding,
  isSlackMcpCallbackUri,
  decodeSlackMcpAccount,
  slackMcpReportedAccount,
} from "./slackMcpOAuth";

import {
  GITHUB_MCP_OAUTH_APP,
  GITHUB_MCP_REPOSITORY_PROFILE,
  type GithubMcpPermissionProfile,
  isGithubMcpGrantBinding,
  isGithubMcpDescriptorBinding,
  isGithubMcpCallbackUri,
  decodeGithubMcpAccount,
  githubMcpReportedAccount,
} from "./githubMcpOAuth";
import {
  decodeGithubActionsSourceRead,
  readGithubActionsSource,
  type GithubActionsSourceRead,
  type GithubActionsSourceResult,
} from "./githubActionsSource";
import type { McpOAuthAccount } from "./mcpOAuthAccount";
import { isGoogleWorkspaceMcpHost, type GoogleWorkspaceAccess } from "@octant/domain";
import {
  GOOGLE_WORKSPACE_MCP_OAUTH,
  googleWorkspaceMcpScopeAccess,
  googleWorkspaceMcpScopes,
  googleWorkspaceMcpScopeMatches,
  isGoogleWorkspaceMcpDescriptorBinding,
  isGoogleWorkspaceMcpGrantBinding,
  googleWorkspaceMcpAuthorizationRequest,
} from "./googleWorkspaceMcpOAuth";

const GRANT_KIND = "host-oauth-grant";
const CALLBACK_PATH = "/oauth/callback";
const OPENROUTER_DIALECT = "openrouter-pkce";
const CHATGPT_PLAN_DIALECT = "chatgpt-plan-siwc";
const MCP_DIALECT = "mcp-authorization";
const SLACK_MCP_DIALECT = SLACK_MCP_USER_OAUTH.dialect;
const GITHUB_MCP_DIALECT = GITHUB_MCP_OAUTH_APP.dialect;
function isMcpDialect(
  dialect: unknown,
): dialect is typeof MCP_DIALECT | typeof SLACK_MCP_DIALECT | typeof GITHUB_MCP_DIALECT {
  return dialect === MCP_DIALECT || dialect === SLACK_MCP_DIALECT || dialect === GITHUB_MCP_DIALECT;
}
const DIRECTORY_DIALECT = "directory-oidc";
// The one directory authority the directory dialect signs in against. The
// broker builds every authority URL from this host and the tenant GUID, so no
// descriptor, configuration, or discovery document can name another identity
// provider or a look-alike sign-in page.
const DIRECTORY_ISSUER = "https://login.microsoftonline.com";
// Resources a directory grant may be issued for. A driver kind names the one
// its endpoint accepts; anything else is refused before a listener opens.
const DIRECTORY_AUDIENCES: ReadonlySet<string> = new Set(["https://cognitiveservices.azure.com"]);
// The issuer dialect signs in to an organization's own OpenID Connect issuer
// for its own model gateway. The configuration names the issuer, fixed when
// the instance is created; the broker reads the issuer's endpoints from its
// discovery document and accepts only endpoints on the issuer's own origin,
// so the document cannot send the person, the code, or the refresh token to
// another host.
const ISSUER_DIALECT = "issuer-oidc";
const DISCOVERY_PATH = "/.well-known/openid-configuration";
// A discovery document lists every capability the issuer has; some run to
// several kilobytes.
const MAX_DISCOVERY_CHARS = 64 * 1_024;
const ISSUER_CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
// Refresh refusals an issuer reports, in OpenID Connect's own words, when the
// person must be present again. The grant stays, as the directory dialect's
// does; every other refusal of the grant or client ends it.
const ISSUER_INTERACTION_ERRORS: ReadonlySet<string> = new Set([
  "interaction_required",
  "login_required",
  "consent_required",
]);
// Identity scopes requested beside the audience's `.default`. The directory
// may leave them out of the echoed scope, so they never count as the token's
// resource.
const DIRECTORY_IDENTITY_SCOPES: ReadonlySet<string> = new Set([
  "openid",
  "profile",
  "offline_access",
  "email",
]);
// Refresh refusals the directory reports with a code that means the person
// must be present again (multi-factor, a password change prompt, consent).
// The grant stays: signing in again in person renews it.
const DIRECTORY_INTERACTION_ERRORS: ReadonlySet<string> = new Set([
  "interaction_required",
  "login_required",
  "consent_required",
]);
const DIRECTORY_INTERACTION_SUBERRORS: ReadonlySet<string> = new Set([
  "basic_action",
  "additional_action",
  "message_only",
  "user_password_expired",
  "consent_required",
]);
// AADSTS50076 and 50079 (multi-factor required or not yet registered), 50158
// (an external security challenge), 65001 (consent not granted).
const DIRECTORY_INTERACTION_CODES: ReadonlySet<number> = new Set([50076, 50079, 50158, 65001]);
// AADSTS70008 and 700082 (refresh token expired from inactivity), 70043
// (expired by a sign-in frequency policy). Every other `invalid_grant`,
// including 50173 (a password change or an administrator's revocation), is
// read as revoked.
const DIRECTORY_EXPIRED_CODES: ReadonlySet<number> = new Set([70008, 700082, 70043]);
// The pages the directory sends a person to with a device code. A code shown
// beside any other address would teach the person to type it into a page
// Octant did not name, which is how device-code phishing works, so the
// broker refuses the attempt instead of printing it.
const DIRECTORY_VERIFICATION_HOSTS: ReadonlySet<string> = new Set([
  "microsoft.com",
  "login.microsoft.com",
  "login.microsoftonline.com",
]);
// The directory keeps a device code for fifteen minutes; an answer claiming
// longer would keep the broker polling for a code nobody can still enter.
const DIRECTORY_DEVICE_MAX_SECONDS = 15 * 60;
const VISIBLE_ASCII_PATTERN = /^[\x21-\x7e]{1,2048}$/;
const ACCOUNT_LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .@_'-]{0,127}$/;
// RFC 6749 §3.3 scope-token: printable ASCII without space, quote, or
// backslash. A resource may advertise a URL-shaped scope; the authorize URL
// and the token form encode it, so the wider grammar leaks nowhere.
const SCOPE_TOKEN_PATTERN = /^[\x21\x23-\x5B\x5D-\x7E]{1,256}$/;
// The ChatGPT plan flow registers a user-defined agent on the first sign-in:
// the authorize request sends this placeholder client id, and the callback
// returns the issued client id (oaiapp_...) that the exchange and every later
// refresh must use. The placeholder is never stored.
const SIWC_DYNAMIC_CLIENT_ID = "dynamic_agent_client";
// The resource every ChatGPT plan authorize, exchange, and refresh names.
const SIWC_RESOURCE = "https://api.openai.com/v1";
// The scope that authorizes plan usage. A valid identity without it is an
// identity-only sign-in: the credential is stored, plan usage stays disabled.
const SIWC_PLAN_SCOPE = "chatgpt.tokens.use.direct";
// The issuer and JWKS location of the ChatGPT plan identity tokens.
const SIWC_ISSUER = "https://auth.openai.com";
const SIWC_JWKS_PATH = "/.well-known/jwks.json";
// OpenRouter exchanges the code for a long-lived user-controlled API key.
// There is no refresh token; the stored refresh field repeats the key and a
// failed refresh sends the user back to sign-in. The key never expires, so
// the grant stores no expiry at all rather than a manufactured one.
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
// A live ChatGPT sign-in driven over Screen Sharing ran past three minutes
// between opening the browser and choosing the account, so the callback hit a
// closed listener. Ten minutes matches how long issuers keep a code valid.
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;
const DEFAULT_DEVICE_INTERVAL_MS = 5_000;
const SLOW_DOWN_MS = 5_000;
// A device-code poll the issuer could not answer (no answer, a 429, or a 5xx)
// is retried after a wait that doubles with each one in a row, up to this,
// and never past the code's own expiry.
const TRANSIENT_POLL_MAX_MS = 60_000;
// A settled attempt stays readable this long past its deadline, longer than
// the server follows one, so a late status read still learns how it ended;
// after that the broker forgets it, so abandoned attempts do not pile up.
const ATTEMPT_RETENTION_MS = 5 * 60_000;
const CANCELLATION_WAIT_MS = 10_000;
const MAX_TOKEN_CHARS = 4_096;
const MAX_RESPONSE_CHARS = 16 * 1_024;
const MAX_RELAY_CALLBACK_CHARS = 4_352;
const MAX_RELAY_FAILURES = 3;
const RELAY_WINDOW_MS = 10 * 60 * 1_000;
const VERIFICATION_HOST_PATTERN = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE_PATTERN = /^[A-Za-z0-9._~-]{1,512}$/;
// The directory's authorization codes are opaque and run past a thousand
// characters (an Entra ID code of 1,350 characters has been reported), so the
// directory callback takes any code the 4,096-character query cap admits.
const DIRECTORY_CODE_PATTERN = /^[A-Za-z0-9._~-]{1,4096}$/;
const ERROR_PATTERN = /^[a-z_]{1,64}$/;
const USER_CODE_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const ISSUED_CLIENT_ID_PATTERN = /^oaiapp_[A-Za-z0-9_-]{1,128}$/;
const EXT_AGENT_HOST_ID_PATTERN = /^urn:[a-z0-9][a-z0-9.:-]{0,127}$/;
const AGENT_NAME_HINT_PATTERN = /^.{1,64}$/;
const JWKS_CACHE_MS = 10 * 60 * 1_000;

export type HostOAuthFlow = "authorization-code-pkce" | "device-code";

/** Vendor wire dialects the host OAuth runner can speak. */
export type HostOAuthDialect =
  | "openrouter-pkce"
  | "chatgpt-plan-siwc"
  | "mcp-authorization"
  | "slack-mcp-user"
  | "github-mcp-oauth-app"
  | "directory-oidc"
  | "issuer-oidc";

export interface McpOAuthClientAuthentication {
  readonly method: "client_secret_post" | "client_secret_basic";
  readonly secretRef: string;
  readonly tokenEndpoint: string;
}

export interface HostOAuthDescriptor {
  readonly descriptorId: string;
  /** Absent only for a dialect that sends no `client_id`. */
  readonly clientId?: string;
  readonly clientAuthentication?: McpOAuthClientAuthentication;
  /** A vendor wire dialect. Absent means the standard OAuth runner path. */
  readonly dialect?: HostOAuthDialect;
  readonly flow: HostOAuthFlow;
  readonly authorizationEndpoint?: string;
  /**
   * Absent only for the directory dialect, whose authority URLs the broker
   * builds itself from the closed issuer host and the tenant.
   */
  readonly tokenEndpoint?: string;
  readonly deviceAuthorizationEndpoint?: string;
  /** MCP device-code flow only: hosts from the issuer's metadata allowed in verification URIs. */
  readonly verificationHosts?: readonly string[];
  readonly scopes: readonly string[];
  readonly termsId: string;
  /**
   * ChatGPT plan dialect only: the stable host id sent as
   * `ext_agent_host_id` and persisted before the first sign-in.
   */
  readonly extAgentHostId?: string;
  /** ChatGPT plan dialect only: the app name sent as `agent_name_hint` on registration. */
  readonly agentNameHint?: string;
  /**
   * MCP authorization dialect only: the canonical address of the MCP server
   * the token is for (RFC 8707), sent as `resource` on authorize, exchange
   * and refresh so the issuer binds the token to that server.
   */
  readonly resource?: string;
  readonly mcpTransportUrl?: string;
  readonly mcpIssuer?: string;
  readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
  /**
   * MCP authorization dialect only: the loopback port the callback listens
   * on. The client registration had to name the redirect address before the
   * flow could begin, so the caller chooses the port and the runner binds it.
   */
  readonly redirectPort?: number;
  /** Closed Slack MCP only: explicit exact retained localhost callback. */
  readonly redirectHostname?: "localhost";
  /**
   * Directory dialect only: the organization's tenant, as a lowercase GUID.
   * A multi-tenant alias would let an account from any tenant answer.
   */
  readonly tenantId?: string;
  /** Directory dialect only: the resource the access token is for, from a closed list. */
  readonly audience?: string;
  /**
   * Directory and issuer dialects: the https origin of the endpoint the grant
   * is signed in for.
   */
  readonly endpointOrigin?: string;
  /**
   * Issuer dialect only: the organization's own OpenID Connect issuer, as its
   * identity tokens name it. The descriptor's one scope is the gateway's.
   */
  readonly issuer?: string;
}

/**
 * What a directory or issuer grant was signed in for. `access` releases such
 * a grant's token only to a caller naming exactly this binding, of the same
 * kind.
 */
export type HostOAuthDirectoryBinding = HostOAuthTenantBinding | HostOAuthIssuerBinding;

/** A tenant of the closed directory, for one driver kind's audience. */
export interface HostOAuthTenantBinding {
  readonly tenantId: string;
  readonly clientId: string;
  readonly audience: string;
  readonly endpointOrigin: string;
}

/** An organization's own issuer, for the one scope its gateway requires. */
export interface HostOAuthIssuerBinding {
  readonly issuer: string;
  readonly clientId: string;
  readonly scope: string;
  readonly endpointOrigin: string;
}

/**
 * `interaction-required` (directory dialect): the directory wants the person
 * present again, for multi-factor or a consent prompt. Unlike the others it
 * keeps the grant, because a later refresh can pass once the person has met
 * the prompt elsewhere. A new sign-in does not renew that grant: it creates
 * another, and the server forgets the kept one when it stores the new pointer.
 */
export type HostOAuthSignInAgainReason =
  | "revoked"
  | "expired"
  | "refresh-reused"
  | "interaction-required"
  | "account-changed"
  | "permission-missing"
  | "permission-mismatch"
  | "identity-unavailable";

export type HostOAuthRefusalReason =
  | "state-mismatch"
  | "verifier-mismatch"
  | "denied"
  | "timeout"
  | "exchange-refused"
  | "unavailable"
  | "terms-required"
  | "invalid";

export type HostOAuthPublicState =
  | {
      readonly kind: "awaiting-consent";
      readonly attemptId: string;
      readonly descriptorId: string;
      readonly flow: "authorization-code-pkce";
      readonly authorizationUrl: string;
      readonly expiresAt: string;
    }
  | {
      readonly kind: "awaiting-consent";
      readonly attemptId: string;
      readonly descriptorId: string;
      readonly flow: "device-code";
      readonly verificationUri: string;
      readonly verificationUriComplete?: string;
      readonly userCode: string;
      readonly expiresAt: string;
    }
  | {
      readonly kind: "signed-in";
      readonly attemptId: string;
      readonly descriptorId: string;
      readonly credentialRef: string;
      /**
       * Directory dialect only: the account the validated identity token
       * named, when it named one in plain text. A label, never a claim set.
       */
      readonly accountLabel?: string;
    }
  | {
      readonly kind: "refused";
      readonly attemptId: string;
      readonly descriptorId: string;
      readonly reason: HostOAuthRefusalReason;
    }
  | { readonly kind: "unknown" };

export type HostOAuthBeginResult =
  | Extract<HostOAuthPublicState, { readonly kind: "awaiting-consent" }>
  | { readonly kind: "refused"; readonly reason: HostOAuthRefusalReason };

export type HostOAuthRefreshResult =
  | { readonly kind: "refreshed" }
  | { readonly kind: "sign-in-again"; readonly reason: HostOAuthSignInAgainReason }
  | { readonly kind: "transient" }
  | { readonly kind: "unavailable" };

export type HostOAuthAccessResult =
  | {
      readonly kind: "granted";
      readonly accessToken: string;
      /** The host checks the broker's actual grant before using the saved sign-in, including in Plan. */
      readonly googleMcp?: {
        readonly resource: string;
        readonly clientId: string;
        readonly scope: string;
      };
      readonly mcpAccount?: McpOAuthAccount;
      readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
      readonly tokenType: string;
      /** Absent when the stored credential does not expire. */
      readonly expiresAt?: string;
      /**
       * False when the sign-in identifies the person but the issuer did not
       * grant the scope that lets requests draw on their subscription; the
       * bearer is valid, subscription-billed requests are not. Absent when
       * the dialect makes no such distinction.
       */
      readonly subscriptionUsageGranted?: boolean;
      /** Verified OAuth scopes stored on the grant (space-split from the token/grant scope). */
      readonly grantedScopes?: ReadonlyArray<string>;
    }
  | { readonly kind: "sign-in-again"; readonly reason: HostOAuthSignInAgainReason }
  /**
   * The caller named a binding the grant was not signed in for, named none
   * for a directory grant, or named one for a grant of another kind.
   */
  | { readonly kind: "binding-mismatch" }
  | { readonly kind: "unavailable" };

export type HostOAuthRelayResult =
  | Extract<HostOAuthPublicState, { readonly kind: "signed-in" | "refused" }>
  | {
      readonly kind: "retry";
      readonly remainingAttempts: 1 | 2;
      readonly reason: "invalid-callback" | "state-mismatch" | "issuer-mismatch";
    }
  | { readonly kind: "sign-in-settled" }
  | { readonly kind: "not-found" };

export interface HostOAuthRuntime {
  readonly githubActionsSource: (
    input: GithubActionsSourceRead,
  ) => Promise<GithubActionsSourceResult>;
  readonly begin: (input: {
    readonly descriptor: HostOAuthDescriptor;
    readonly actorId: string;
    readonly termsAcknowledgedAt: string;
    /**
     * ChatGPT plan reauthorization: the instance's stored grant. The runtime
     * resolves this one credential and reuses its issued client id and
     * identity token. Absent means a first sign-in. The store is not scanned;
     * production stores cannot list their entries.
     */
    readonly credentialRef?: string;
    /** MCP PKCE only: permits a one-time callback relay from the paired device that began it. */
    readonly relayable?: boolean;
  }) => Promise<HostOAuthBeginResult>;
  readonly cancel: (input: {
    readonly attemptId: string;
    readonly descriptorId: string;
    readonly actorId: string;
  }) => Promise<
    { readonly kind: "cancelled" } | { readonly kind: "unavailable" } | { readonly kind: "refused" }
  >;
  readonly relay: (input: {
    readonly attemptId: string;
    readonly descriptorId: string;
    readonly actorId: string;
    readonly callbackUrl: string;
  }) => Promise<HostOAuthRelayResult>;
  readonly status: (attemptId: string) => HostOAuthPublicState;
  readonly refresh: (credentialRef: string) => Promise<HostOAuthRefreshResult>;
  /**
   * A directory grant requires `binding` and releases its token only when the
   * binding equals the one it was signed in for; a grant of any other kind
   * refuses a binding.
   */
  readonly access: (
    credentialRef: string,
    binding?: HostOAuthDirectoryBinding,
  ) => Promise<HostOAuthAccessResult>;
  /**
   * ChatGPT plan dialect only: revoke the refresh token at the issuer's
   * revocation endpoint, then drop the stored grant. Other dialects have no
   * revocation endpoint and simply drop the grant; the directory offers no
   * client-side refresh-token revocation, so its sign-out is local. MCP local
   * retirement joins an in-flight refresh/write before deletion and denies
   * access/refresh until confirmed cleanup; it does not invent issuer revocation.
   */
  readonly revoke: (credentialRef: string) => Promise<HostOAuthRevokeResult>;
  readonly close: () => Promise<void>;
}

/**
 * `not-revoked`: the issuer did not confirm the revocation (unreachable,
 * refused, or no same-origin revocation endpoint). The local grant is kept so
 * the caller can retry or deliberately forget it on this host only.
 * `unavailable`: the grant could not be read or deleted locally.
 */
export type HostOAuthRevokeResult =
  | { readonly kind: "revoked" }
  | { readonly kind: "not-revoked" }
  | { readonly kind: "unavailable" };

interface StoredGrant {
  readonly kind: typeof GRANT_KIND;
  readonly version: 1;
  readonly accessToken: string;
  readonly mcpAccount?: McpOAuthAccount;
  /**
   * Absent when the issuer granted no refresh token (RFC 6749 §5.1 lets it):
   * the access token is the whole grant and expiry means signing in again.
   */
  readonly refreshToken?: string;
  readonly tokenType: string;
  /**
   * Epoch millis of expiry. Absent means the credential never expires:
   * OpenRouter's issued API key stays valid until the user revokes it, and a
   * manufactured far-future expiry would silently break resolution when it
   * eventually passes.
   */
  readonly expiresAt?: number;
  readonly scope: string;
  readonly clientId: string;
  readonly tokenEndpoint: string;
  readonly generation: number;
  readonly dialect?: string;
  /** MCP authorization dialect: the resource every refresh names again. */
  readonly resource?: string;
  readonly mcpTransportUrl?: string;
  readonly mcpIssuer?: string;
  readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
  readonly clientAuthentication?: McpOAuthClientAuthentication;
  /**
   * ChatGPT plan dialect only: the identity token from the last exchange or
   * refresh. Retained so a reauthorization can send it as `id_token_hint`.
   */
  readonly idToken?: string;
  /** ChatGPT plan dialect only: the stable host id the registration is bound to. */
  readonly extAgentHostId?: string;
  /** ChatGPT plan dialect only: the verified `sub` of the identity token. */
  readonly subject?: string;
  /** ChatGPT plan dialect only: the verified `email` claim, when present. */
  readonly email?: string;
  /**
   * ChatGPT plan dialect only: false when the granted scopes do not include
   * the plan-usage scope. The sign-in is still valid for identity; plan
   * usage is disabled until a reauthorization grants the scope.
   */
  readonly planUsageEnabled?: boolean;
  /**
   * Directory dialect only: the binding the identity token proved at sign-in.
   * `access` compares a caller's binding with these and `clientId`. The
   * identity token itself is not kept: nothing later needs it.
   */
  readonly tenantId?: string;
  readonly audience?: string;
  readonly endpointOrigin?: string;
  /**
   * Directory and issuer dialects: a display name from the identity token,
   * when it is plain text.
   */
  readonly accountLabel?: string;
  /**
   * Issuer dialect only: the issuer, the gateway scope, and the key set the
   * discovery document named at sign-in. A refresh uses these and the stored
   * token endpoint; it does not discover again.
   */
  readonly issuer?: string;
  readonly resourceScope?: string;
  readonly jwksUrl?: string;
}

/** A directory or issuer sign-in or refresh: its binding, authority, and key cache. */
interface DirectoryContext {
  readonly binding: HostOAuthDirectoryBinding;
  readonly authority: DirectoryAuthority;
  readonly jwks: { current: JwksCache | undefined };
}

/** What a refresh needs of an authority; a sign-in also needs its authorize endpoint. */
interface DirectoryAuthority {
  /** The `iss` every identity token from this tenant or issuer carries. */
  readonly issuer: string;
  readonly tokenEndpoint: string;
  readonly jwksUrl: string;
}

interface SignInAuthority extends DirectoryAuthority {
  readonly authorizationEndpoint: string;
}

/** A tenant of the closed directory also serves device authorization. */
interface TenantAuthority extends SignInAuthority {
  readonly deviceAuthorizationEndpoint: string;
}

interface CallbackSession {
  readonly attempt: Attempt;
  readonly attemptId: string;
  readonly descriptor: HostOAuthDescriptor;
  readonly tokenEndpoint: string;
  readonly directory?: DirectoryContext;
  readonly state: string;
  readonly verifier: string;
  readonly challenge: string;
  readonly nonce: string;
  readonly redirectUri: string;
}

interface Attempt {
  status: HostOAuthPublicState;
  readonly descriptorId: string;
  /** When the attempt's consent window or device code runs out, in epoch milliseconds. */
  readonly expiresAt: number;
  readonly listeners: Server[];
  timer: ReturnType<typeof setTimeout> | undefined;
  closed: boolean;
  /** Present only for host-owned MCP attempts. */
  readonly cancelActorId?: string;
  readonly relayable?: boolean;
  readonly begunAt?: number;
  failedRelays?: number;
  relaySession?: CallbackSession;
  cancelRequested?: boolean;
  issuedCredentialRef?: string;
  grantWrite?: Promise<void>;
  cleanup?: Promise<boolean>;
  /**
   * Issued client id the authorize request used, when this attempt is a
   * ChatGPT plan reauthorization. The callback may omit client_id; this is
   * the id retained. A different callback client id is refused.
   */
  expectedIssuedClientId?: string;
}

export function codeVerifierMatchesChallenge(verifier: string, challenge: string): boolean {
  const actual = createHash("sha256").update(verifier).digest("base64url");
  const expected = Buffer.from(challenge);
  const computed = Buffer.from(actual);
  if (expected.length !== computed.length) return false;
  return timingSafeEqual(expected, computed);
}

export function isHostOAuthGrantMaterial(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) && parsed.kind === GRANT_KIND;
  } catch {
    return false;
  }
}

export async function exchangeAuthorizationCode(input: {
  readonly clientAuthentication?: McpOAuthClientAuthentication;
  readonly resolveClientSecret?: (secretRef: string) => Promise<string>;
  readonly tokenEndpoint: string;
  readonly clientId: string;
  readonly code: string;
  readonly redirectUri: string;
  readonly verifier: string;
  readonly challenge: string;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly dialect?: HostOAuthDialect;
  /** MCP authorization dialect: the resource the exchange names (RFC 8707). */
  readonly resource?: string;
  readonly googleAccess?: GoogleWorkspaceAccess;
  readonly mcpTransportUrl?: string;
  readonly mcpIssuer?: string;
  readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
  /** ChatGPT plan dialect: the OIDC nonce bound to the identity token. */
  readonly nonce?: string;
  /** ChatGPT plan dialect: the issued client id captured from the callback. */
  readonly issuedClientId?: string;
  /** ChatGPT plan dialect: the stable host id stored on the grant. */
  readonly extAgentHostId?: string;
  /** ChatGPT plan dialect: the runtime's memoized JWKS cache. */
  readonly jwks?: { current: JwksCache | undefined };
  /** ChatGPT plan dialect: the identity issuer (JWKS + revocation). */
  readonly issuer?: string;
  /** Directory dialect: the binding and authority the attempt began with. */
  readonly directory?: DirectoryContext;
}): Promise<
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | {
      readonly kind: "refused";
      readonly reason: "verifier-mismatch" | "exchange-refused" | "unavailable";
    }
  | { readonly kind: "transient" }
> {
  if (
    input.dialect !== SLACK_MCP_DIALECT &&
    input.dialect !== GITHUB_MCP_DIALECT &&
    (input.mcpPermissionProfile !== undefined ||
      input.mcpTransportUrl !== undefined ||
      input.mcpIssuer !== undefined ||
      input.resource === SLACK_MCP_USER_OAUTH.resource ||
      input.tokenEndpoint === SLACK_MCP_USER_OAUTH.tokenEndpoint ||
      input.resource === GITHUB_MCP_OAUTH_APP.resource ||
      input.tokenEndpoint === GITHUB_MCP_OAUTH_APP.tokenEndpoint)
  )
    return { kind: "refused", reason: "exchange-refused" };
  if (
    input.dialect === SLACK_MCP_DIALECT &&
    (!isSlackMcpUserGrantBinding(input) || !isSlackMcpCallbackUri(input.redirectUri))
  )
    return { kind: "refused", reason: "exchange-refused" };
  if (
    input.dialect === GITHUB_MCP_DIALECT &&
    (!isGithubMcpGrantBinding(input) || !isGithubMcpCallbackUri(input.redirectUri))
  )
    return { kind: "refused", reason: "exchange-refused" };
  if (!codeVerifierMatchesChallenge(input.verifier, input.challenge)) {
    return { kind: "refused", reason: "verifier-mismatch" };
  }
  if (input.dialect === OPENROUTER_DIALECT) {
    return exchangeOpenRouterKey({
      fetch: input.fetch,
      tokenEndpoint: input.tokenEndpoint,
      code: input.code,
      verifier: input.verifier,
    });
  }
  if (input.dialect === CHATGPT_PLAN_DIALECT) {
    const issuedClientId = input.issuedClientId;
    const nonce = input.nonce;
    const extAgentHostId = input.extAgentHostId;
    if (
      issuedClientId === undefined ||
      !ISSUED_CLIENT_ID_PATTERN.test(issuedClientId) ||
      nonce === undefined ||
      extAgentHostId === undefined
    ) {
      return { kind: "refused", reason: "exchange-refused" };
    }
    const exchanged = await exchangeChatGptPlanCode({
      fetch: input.fetch,
      now: input.now,
      tokenEndpoint: input.tokenEndpoint,
      issuedClientId,
      extAgentHostId,
      nonce,
      jwks: input.jwks ?? { current: undefined },
      issuer: input.issuer ?? SIWC_ISSUER,
      code: input.code,
      redirectUri: input.redirectUri,
      verifier: input.verifier,
    });
    if (exchanged.kind === "tokens") return exchanged;
    if (exchanged.kind === "transient") return exchanged;
    if (exchanged.reason === "unavailable") return { kind: "refused", reason: "unavailable" };
    return { kind: "refused", reason: "exchange-refused" };
  }
  if (input.dialect === DIRECTORY_DIALECT || input.dialect === ISSUER_DIALECT) {
    const directory = input.directory;
    const nonce = input.nonce;
    if (directory === undefined || nonce === undefined) {
      return { kind: "refused", reason: "exchange-refused" };
    }
    return exchangeDirectoryCode({
      fetch: input.fetch,
      now: input.now,
      directory,
      nonce,
      code: input.code,
      redirectUri: input.redirectUri,
      verifier: input.verifier,
    });
  }
  const exchanged = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: input.tokenEndpoint,
    form: {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.verifier,
      ...(input.resource === undefined ? {} : { resource: input.resource }),
    },
    clientId: input.clientId,
    tokenEndpoint: input.tokenEndpoint,
    previousRefresh: undefined,
    generation: 0,
    codeExchange: true,
    ...(input.resource === undefined ? {} : { resource: input.resource }),
    ...(input.googleAccess === undefined ? {} : { googleAccess: input.googleAccess }),
    ...(isMcpDialect(input.dialect) ? { refreshTokenOptional: true } : {}),
    ...(input.dialect === SLACK_MCP_DIALECT || input.dialect === GITHUB_MCP_DIALECT
      ? { tokenDialect: input.dialect }
      : {}),
    ...(input.mcpTransportUrl === undefined ? {} : { mcpTransportUrl: input.mcpTransportUrl }),
    ...(input.mcpIssuer === undefined ? {} : { mcpIssuer: input.mcpIssuer }),
    ...(input.mcpPermissionProfile === undefined
      ? {}
      : { mcpPermissionProfile: input.mcpPermissionProfile }),
    ...(input.clientAuthentication === undefined
      ? {}
      : { clientAuthentication: input.clientAuthentication }),
    ...(input.resolveClientSecret === undefined
      ? {}
      : { resolveClientSecret: input.resolveClientSecret }),
  });
  if (exchanged.kind === "tokens") return exchanged;
  if (exchanged.kind === "transient") return exchanged;
  if (exchanged.kind === "pending") return { kind: "refused", reason: "exchange-refused" };
  if (exchanged.reason === "verifier-mismatch" || exchanged.reason === "unavailable") {
    return { kind: "refused", reason: exchanged.reason };
  }
  return { kind: "refused", reason: "exchange-refused" };
}

/**
 * OpenRouter's /auth page accepts the OAuth `state` parameter and echoes it
 * back on the callback, so the dialect sends one and the callback validates
 * it like the standard PKCE path. The code exchange takes a JSON body, not a
 * form. The exchange returns a user-controlled API key; there is no refresh
 * token and no expiry, so the key is stored without an expiry (a non-expiring
 * credential) and the refresh slot repeats the key (a refresh attempt on a
 * revoked key fails and sends the user back to sign-in).
 */
function openRouterAuthorizationRequest(
  endpoint: string,
  input: { readonly redirectUri: string; readonly challenge: string; readonly state: string },
): string {
  const url = new URL(endpoint);
  url.searchParams.set("callback_url", input.redirectUri);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  return url.toString();
}

async function exchangeOpenRouterKey(input: {
  readonly fetch: typeof fetch;
  readonly tokenEndpoint: string;
  readonly code: string;
  readonly verifier: string;
}): Promise<
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | { readonly kind: "refused"; readonly reason: "exchange-refused" | "unavailable" }
  | { readonly kind: "transient" }
> {
  let response: Response;
  let body: Record<string, unknown> | undefined;
  try {
    response = await input.fetch(input.tokenEndpoint, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: input.code,
        code_verifier: input.verifier,
        code_challenge_method: "S256",
      }),
      signal: issuerRequestDeadline(),
    });
    if (response.status === 429 || response.status >= 500) return { kind: "transient" };
    body = await readResponseJson(response);
  } catch {
    return { kind: "refused", reason: "unavailable" };
  }
  const key = body === undefined ? undefined : stringField(body, "key");
  if (!response.ok || key === undefined || key.length > MAX_TOKEN_CHARS) {
    return { kind: "refused", reason: "exchange-refused" };
  }
  return {
    kind: "tokens",
    grant: {
      kind: GRANT_KIND,
      version: 1,
      accessToken: key,
      refreshToken: key,
      tokenType: "Bearer",
      // The issued key has no expiry. Store no expiry rather than a
      // manufactured far-future one: a fake date would eventually pass and
      // break resolution for a key that is still valid.
      scope: "",
      clientId: "",
      tokenEndpoint: input.tokenEndpoint,
      generation: 1,
      dialect: OPENROUTER_DIALECT,
    },
  };
}

/**
 * The ChatGPT plan (Sign in with ChatGPT) dialect. The wire shape differs
 * from the standard runner in four ways: the first authorize request sends
 * `client_id=dynamic_agent_client` plus `agent_name_hint`, `ext_agent_host_id`,
 * an OIDC `nonce`, and `resource`; the callback returns the issued
 * `client_id` alongside the code, and that issued id — never the placeholder
 * — is what the exchange and every later refresh send; the exchange and
 * refresh also send `resource`; and the identity token is validated against
 * the issuer's JWKS (signature, issuer, audience, expiry, nonce) before the
 * grant is stored.
 */
function chatGptPlanAuthorizationRequest(
  endpoint: string,
  input: {
    readonly redirectUri: string;
    readonly scope: string;
    readonly state: string;
    readonly challenge: string;
    readonly nonce: string;
    readonly extAgentHostId: string;
    readonly agentNameHint: string | undefined;
    /** The issued client id on a reauthorization; absent on first sign-in. */
    readonly issuedClientId: string | undefined;
    readonly idTokenHint: string | undefined;
  },
): string {
  const url = new URL(endpoint);
  url.searchParams.set("response_type", "code");
  // First sign-in registers the agent under the placeholder; reauthorization
  // reuses the issued client id stored on the grant.
  url.searchParams.set("client_id", input.issuedClientId ?? SIWC_DYNAMIC_CLIENT_ID);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scope);
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", SIWC_RESOURCE);
  url.searchParams.set("ext_agent_host_id", input.extAgentHostId);
  // The agent name hint is registration-only; a reauthorization omits it.
  if (input.agentNameHint !== undefined)
    url.searchParams.set("agent_name_hint", input.agentNameHint);
  if (input.idTokenHint !== undefined) url.searchParams.set("id_token_hint", input.idTokenHint);
  return url.toString();
}

interface SiwcExchangeContext {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly tokenEndpoint: string;
  readonly issuedClientId: string;
  readonly extAgentHostId: string;
  /**
   * The OIDC nonce bound to an authorization-code exchange. Absent on
   * refresh: a refresh identity token is not bound to a nonce this process
   * sent.
   */
  readonly nonce?: string;
  readonly jwks: { current: JwksCache | undefined };
  readonly issuer: string;
}

/**
 * Exchange a ChatGPT plan authorization code. The form carries the issued
 * client id (captured from the callback), the code, the PKCE verifier, the
 * same redirect URI, and the resource — never a client secret. The identity
 * token is validated before the grant is built.
 */
async function exchangeChatGptPlanCode(
  input: SiwcExchangeContext & {
    readonly code: string;
    readonly redirectUri: string;
    readonly verifier: string;
  },
): Promise<
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | { readonly kind: "refused"; readonly reason: "exchange-refused" | "unavailable" }
  | { readonly kind: "transient" }
> {
  const exchanged = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: input.tokenEndpoint,
    form: {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.issuedClientId,
      code_verifier: input.verifier,
      resource: SIWC_RESOURCE,
    },
    clientId: input.issuedClientId,
    tokenEndpoint: input.tokenEndpoint,
    previousRefresh: undefined,
    generation: 0,
    codeExchange: true,
  });
  if (exchanged.kind === "transient") return exchanged;
  if (exchanged.kind === "pending") return { kind: "refused", reason: "exchange-refused" };
  if (exchanged.kind !== "tokens") {
    if (exchanged.reason === "unavailable") return { kind: "refused", reason: "unavailable" };
    return { kind: "refused", reason: "exchange-refused" };
  }
  const grant = exchanged.grant;
  const idToken = grant.idToken;
  if (idToken === undefined) {
    return { kind: "refused", reason: "exchange-refused" };
  }
  const identity = await validateSiwcIdToken({
    fetch: input.fetch,
    now: input.now,
    idToken,
    expectedAudience: input.issuedClientId,
    ...(input.nonce === undefined ? {} : { expectedNonce: input.nonce }),
    jwks: input.jwks,
    issuer: input.issuer,
  });
  // A JWKS that cannot be obtained is the endpoint's problem, not a bad
  // token: the exchange reports unavailable so a first sign-in can be
  // retried rather than reading as a refused code.
  if (identity.kind === "unavailable") return { kind: "refused", reason: "unavailable" };
  if (identity.kind !== "valid") return { kind: "refused", reason: "exchange-refused" };
  const scopes = parseScopeList(grant.scope);
  return {
    kind: "tokens",
    grant: {
      ...grant,
      dialect: CHATGPT_PLAN_DIALECT,
      idToken,
      extAgentHostId: input.extAgentHostId,
      subject: identity.subject,
      ...(identity.email === undefined ? {} : { email: identity.email }),
      planUsageEnabled: scopes.includes(SIWC_PLAN_SCOPE),
    },
  };
}

/**
 * Refresh a ChatGPT plan grant. The form carries the issued client id, the
 * refresh token, and the resource; the rotating replacement refresh token is
 * stored by the caller. A response without an identity token keeps the prior
 * identity. A response with one is checked for signature, issuer, audience,
 * expiry, and subject — not for a nonce, because refresh does not send one.
 */
async function refreshChatGptPlanGrant(
  input: SiwcExchangeContext & {
    readonly refreshToken: string;
    readonly generation: number;
    readonly priorIdToken?: string;
    readonly priorSubject?: string;
    readonly priorEmail?: string;
    readonly priorPlanUsageEnabled?: boolean;
  },
): Promise<TokenRequestResult> {
  const exchanged = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: input.tokenEndpoint,
    form: {
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
      client_id: input.issuedClientId,
      resource: SIWC_RESOURCE,
    },
    clientId: input.issuedClientId,
    tokenEndpoint: input.tokenEndpoint,
    previousRefresh: input.refreshToken,
    generation: input.generation,
    codeExchange: false,
  });
  if (exchanged.kind !== "tokens") return exchanged;
  const grant = exchanged.grant;
  const idToken = grant.idToken;
  if (idToken === undefined) {
    // A refresh without a new identity token keeps the prior one; the
    // identity it proved is unchanged. The token response itself does not
    // carry those fields, so they are copied from the stored grant.
    return {
      kind: "tokens",
      grant: {
        ...grant,
        dialect: CHATGPT_PLAN_DIALECT,
        extAgentHostId: input.extAgentHostId,
        ...(input.priorIdToken === undefined ? {} : { idToken: input.priorIdToken }),
        ...(input.priorSubject === undefined ? {} : { subject: input.priorSubject }),
        ...(input.priorEmail === undefined ? {} : { email: input.priorEmail }),
        ...(input.priorPlanUsageEnabled === undefined
          ? {}
          : { planUsageEnabled: input.priorPlanUsageEnabled }),
      },
    };
  }
  if (input.priorSubject === undefined) {
    return { kind: "refused", reason: "exchange-refused", error: "id_token_invalid" };
  }
  const identity = await validateSiwcIdToken({
    fetch: input.fetch,
    now: input.now,
    idToken,
    expectedAudience: input.issuedClientId,
    expectedSubject: input.priorSubject,
    jwks: input.jwks,
    issuer: input.issuer,
  });
  // The issuer already rotated the refresh token, so refusing here would
  // make the caller delete the grant and the replacement token with it: the
  // next refresh would fail with refresh_token_reused. An unavailable JWKS
  // (a brief outage, or keys this process could not fetch) keeps the rotated
  // tokens and the prior identity — the same shape as a refresh without an
  // identity token — and validation runs again on a later refresh. The new
  // identity token is NOT kept: it was never verified, and the prior one is
  // still the identity this grant proved.
  if (identity.kind === "unavailable") {
    const { idToken: _unverifiedIdToken, ...rotated } = grant;
    return {
      kind: "tokens",
      grant: {
        ...rotated,
        dialect: CHATGPT_PLAN_DIALECT,
        extAgentHostId: input.extAgentHostId,
        ...(input.priorIdToken === undefined ? {} : { idToken: input.priorIdToken }),
        ...(input.priorSubject === undefined ? {} : { subject: input.priorSubject }),
        ...(input.priorEmail === undefined ? {} : { email: input.priorEmail }),
        ...(input.priorPlanUsageEnabled === undefined
          ? {}
          : { planUsageEnabled: input.priorPlanUsageEnabled }),
      },
    };
  }
  if (identity.kind !== "valid") {
    return { kind: "refused", reason: "exchange-refused", error: "id_token_invalid" };
  }
  const scopes = parseScopeList(grant.scope);
  return {
    kind: "tokens",
    grant: {
      ...grant,
      dialect: CHATGPT_PLAN_DIALECT,
      idToken,
      extAgentHostId: input.extAgentHostId,
      subject: identity.subject,
      ...(identity.email === undefined ? {} : { email: identity.email }),
      planUsageEnabled: scopes.includes(SIWC_PLAN_SCOPE),
    },
  };
}

function parseScopeList(scope: string): readonly string[] {
  return scope.split(/\s+/).filter((entry) => entry.length > 0);
}

/**
 * The directory dialect (an organization's Microsoft Entra ID tenant). The
 * broker builds every authority URL from the closed issuer host and the
 * tenant GUID; the descriptor names only the tenant, the organization's own
 * public client, an audience from a closed list, and the endpoint origin.
 * The identity token is validated against the tenant's published keys
 * (signature, issuer, audience, `tid`, expiry, nonce) before the grant is
 * stored. The access token is never parsed: the directory treats it as
 * opaque to clients, so the tenant-specific authority and the echoed scope
 * bind it instead.
 */
function directoryAuthority(issuerOrigin: string, tenantId: string): TenantAuthority {
  const tenant = `${issuerOrigin}/${tenantId}`;
  return {
    issuer: `${tenant}/v2.0`,
    authorizationEndpoint: `${tenant}/oauth2/v2.0/authorize`,
    deviceAuthorizationEndpoint: `${tenant}/oauth2/v2.0/devicecode`,
    tokenEndpoint: `${tenant}/oauth2/v2.0/token`,
    jwksUrl: `${tenant}/discovery/v2.0/keys`,
  };
}

/**
 * The issuer dialect's authority, read from the issuer's own discovery
 * document. The document must name the configured issuer exactly, put its
 * authorize, token, and key-set endpoints on the issuer's own https origin
 * with no query, and offer PKCE with S256 when it lists challenge methods.
 * Anything else is `invalid`: a look-alike document cannot move the sign-in
 * page or the token exchange to another host. An unreachable issuer, a 429,
 * or a 5xx is `unavailable`.
 */
async function discoverIssuer(
  fetchImpl: typeof fetch,
  issuer: string,
): Promise<
  | { readonly kind: "authority"; readonly authority: SignInAuthority }
  | { readonly kind: "invalid" }
  | { readonly kind: "unavailable" }
> {
  let body: Record<string, unknown> | undefined;
  try {
    // A redirect is never followed, and it is an issuer answering wrongly,
    // not an unreachable one: under `redirect: "error"` it read as
    // `unavailable`, which tells the person to retry a sign-in that cannot work.
    const response = await fetchImpl(`${issuer.replace(/\/+$/, "")}${DISCOVERY_PATH}`, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: issuerRequestDeadline(),
    });
    if (response.status === 429 || response.status >= 500) return { kind: "unavailable" };
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return { kind: "invalid" };
    }
    body = await readResponseJson(response, MAX_DISCOVERY_CHARS);
  } catch {
    return { kind: "unavailable" };
  }
  if (body === undefined || body.issuer !== issuer) return { kind: "invalid" };
  const origin = new URL(issuer).origin;
  const authorizationEndpoint = issuerEndpoint(body.authorization_endpoint, origin);
  const tokenEndpoint = issuerEndpoint(body.token_endpoint, origin);
  const jwksUrl = issuerEndpoint(body.jwks_uri, origin);
  const methods = body.code_challenge_methods_supported;
  if (
    authorizationEndpoint === undefined ||
    tokenEndpoint === undefined ||
    jwksUrl === undefined ||
    (methods !== undefined && !(Array.isArray(methods) && methods.includes("S256")))
  ) {
    return { kind: "invalid" };
  }
  return {
    kind: "authority",
    authority: { issuer, authorizationEndpoint, tokenEndpoint, jwksUrl },
  };
}

/** An endpoint the discovery document named, only on the issuer's own origin. */
function issuerEndpoint(value: unknown, issuerOrigin: string): string | undefined {
  if (typeof value !== "string" || value.length > 512) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.origin !== issuerOrigin ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

/** The only scopes a directory or issuer sign-in or refresh requests. */
function directoryScope(binding: HostOAuthDirectoryBinding): string {
  const resource = "tenantId" in binding ? `${binding.audience}/.default` : binding.scope;
  return `${resource} openid profile offline_access`;
}

/**
 * Whether the echoed scope names the binding's resource and no other. The
 * identity scopes, which the echo may omit, are ignored. A directory grant's
 * resource scopes must sit under its audience. An issuer grant's must each be
 * the gateway scope or, when that scope asks for a resource's `.default`
 * scopes, sit under that resource; an echo without one is refused, since the
 * token's resource could then not be told.
 */
function scopeBoundToResource(scope: string, binding: HostOAuthDirectoryBinding): boolean {
  const resourceScopes = parseScopeList(scope).filter(
    (entry) => !DIRECTORY_IDENTITY_SCOPES.has(entry),
  );
  if (resourceScopes.length === 0) return false;
  if ("tenantId" in binding) {
    return resourceScopes.every((entry) => entry.startsWith(`${binding.audience}/`));
  }
  const defaultOf = binding.scope.endsWith("/.default")
    ? binding.scope.slice(0, -".default".length)
    : undefined;
  return resourceScopes.every(
    (entry) => entry === binding.scope || (defaultOf !== undefined && entry.startsWith(defaultOf)),
  );
}

/** A display name for the account, only when it is plain text a label can carry. */
function directoryAccountLabel(claims: Readonly<Record<string, unknown>>): string | undefined {
  for (const claim of [claims.preferred_username, claims.name]) {
    if (typeof claim === "string" && ACCOUNT_LABEL_PATTERN.test(claim)) return claim;
  }
  return undefined;
}

async function validateDirectoryIdToken(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly idToken: string;
  readonly directory: DirectoryContext;
  readonly expectedNonce?: string;
  readonly expectedSubject?: string;
}): Promise<
  | { readonly kind: "valid"; readonly subject: string; readonly accountLabel?: string }
  | { readonly kind: "invalid" }
  | { readonly kind: "unavailable" }
> {
  const { binding } = input.directory;
  const identity = await validateIdToken({
    fetch: input.fetch,
    now: input.now,
    idToken: input.idToken,
    expectedAudience: binding.clientId,
    ...(input.expectedNonce === undefined ? {} : { expectedNonce: input.expectedNonce }),
    ...(input.expectedSubject === undefined ? {} : { expectedSubject: input.expectedSubject }),
    jwks: input.directory.jwks,
    issuer: input.directory.authority.issuer,
    jwksUrl: input.directory.authority.jwksUrl,
  });
  if (identity.kind !== "valid") return identity;
  // The issuer already names the tenant; `tid` is checked as well because it
  // is the claim the directory documents as the tenant the person signed in
  // to. An organization's own issuer is itself the whole binding.
  if ("tenantId" in binding && identity.claims.tid !== binding.tenantId) {
    return { kind: "invalid" };
  }
  const accountLabel = directoryAccountLabel(identity.claims);
  return {
    kind: "valid",
    subject: identity.subject,
    ...(accountLabel === undefined ? {} : { accountLabel }),
  };
}

/** The fields a directory or issuer grant keeps so `access` and refresh can check it. */
function grantBindingFields(context: DirectoryContext) {
  const { binding, authority } = context;
  return "tenantId" in binding
    ? {
        dialect: DIRECTORY_DIALECT,
        tenantId: binding.tenantId,
        audience: binding.audience,
        endpointOrigin: binding.endpointOrigin,
      }
    : {
        dialect: ISSUER_DIALECT,
        issuer: binding.issuer,
        resourceScope: binding.scope,
        endpointOrigin: binding.endpointOrigin,
        jwksUrl: authority.jwksUrl,
      };
}

/**
 * Exchange a directory or issuer authorization code. The form carries the
 * public client id, the code, the PKCE verifier, the same redirect URI, and
 * the scope; a public client has no secret or client assertion to send.
 */
async function exchangeDirectoryCode(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly directory: DirectoryContext;
  readonly nonce: string;
  readonly code: string;
  readonly redirectUri: string;
  readonly verifier: string;
}): Promise<
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | { readonly kind: "refused"; readonly reason: "exchange-refused" | "unavailable" }
  | { readonly kind: "transient" }
> {
  const { binding, authority } = input.directory;
  const exchanged = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: authority.tokenEndpoint,
    form: {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: binding.clientId,
      code_verifier: input.verifier,
      scope: directoryScope(binding),
    },
    clientId: binding.clientId,
    tokenEndpoint: authority.tokenEndpoint,
    previousRefresh: undefined,
    generation: 0,
    codeExchange: true,
  });
  if (exchanged.kind === "transient") return exchanged;
  if (exchanged.kind === "pending") return { kind: "refused", reason: "exchange-refused" };
  if (exchanged.kind !== "tokens") {
    if (exchanged.reason === "unavailable") return { kind: "refused", reason: "unavailable" };
    return { kind: "refused", reason: "exchange-refused" };
  }
  return directorySignedInGrant({
    fetch: input.fetch,
    now: input.now,
    directory: input.directory,
    grant: exchanged.grant,
    nonce: input.nonce,
  });
}

/**
 * The grant a finished directory sign-in stores, once the echoed scope sits
 * under the audience and the identity token proves the tenant. A loopback
 * sign-in's token must echo the attempt's nonce; a device-code sign-in sends
 * none, and its token comes straight from the tenant's token endpoint in
 * answer to the attempt's own device code.
 */
async function directorySignedInGrant(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly directory: DirectoryContext;
  readonly grant: StoredGrant;
  readonly nonce: string | undefined;
}): Promise<
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | { readonly kind: "refused"; readonly reason: "exchange-refused" | "unavailable" }
> {
  const { binding } = input.directory;
  const { idToken, ...tokens } = input.grant;
  if (idToken === undefined || !scopeBoundToResource(tokens.scope, binding)) {
    return { kind: "refused", reason: "exchange-refused" };
  }
  const identity = await validateDirectoryIdToken({
    fetch: input.fetch,
    now: input.now,
    idToken,
    directory: input.directory,
    ...(input.nonce === undefined ? {} : { expectedNonce: input.nonce }),
  });
  if (identity.kind === "unavailable") return { kind: "refused", reason: "unavailable" };
  if (identity.kind !== "valid") return { kind: "refused", reason: "exchange-refused" };
  return {
    kind: "tokens",
    grant: {
      ...tokens,
      ...grantBindingFields(input.directory),
      subject: identity.subject,
      ...(identity.accountLabel === undefined ? {} : { accountLabel: identity.accountLabel }),
    },
  };
}

/** A device code the tenant issued, with the page and code the person is shown. */
interface DirectoryDeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresInSeconds: number;
  readonly intervalSeconds: number;
}

/**
 * Ask the tenant's own authority for a device code, requesting only the
 * audience. The directory's free-text `message` is never read: the person is
 * shown the code and a page from the closed list, and nothing the directory
 * wrote. A 4xx answer (an app registration that does not allow public client
 * flows, or a tenant that refuses the client) is refused; only an unreachable
 * directory, a 429, or a 5xx reads unavailable.
 */
async function requestDirectoryDeviceCode(input: {
  readonly fetch: typeof fetch;
  readonly binding: HostOAuthTenantBinding;
}): Promise<
  | { readonly kind: "issued"; readonly code: DirectoryDeviceCode }
  | { readonly kind: "refused"; readonly reason: "exchange-refused" | "unavailable" }
> {
  const { binding } = input;
  const authority = directoryAuthority(DIRECTORY_ISSUER, binding.tenantId);
  let response: Response;
  let body: Record<string, unknown> | undefined;
  try {
    response = await input.fetch(authority.deviceAuthorizationEndpoint, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: binding.clientId,
        scope: directoryScope(binding),
      }).toString(),
      signal: issuerRequestDeadline(),
    });
    if (response.status === 429 || response.status >= 500) {
      return { kind: "refused", reason: "unavailable" };
    }
    body = await readResponseJson(response);
  } catch {
    return { kind: "refused", reason: "unavailable" };
  }
  if (!response.ok || body === undefined) return { kind: "refused", reason: "exchange-refused" };
  const deviceCode = stringField(body, "device_code");
  const userCode = stringField(body, "user_code");
  const verificationUri = stringField(body, "verification_uri");
  const expiresIn = numberField(body, "expires_in");
  const interval = numberField(body, "interval") ?? DEFAULT_DEVICE_INTERVAL_MS / 1_000;
  if (
    deviceCode === undefined ||
    deviceCode.length > MAX_TOKEN_CHARS ||
    userCode === undefined ||
    !USER_CODE_PATTERN.test(userCode) ||
    verificationUri === undefined ||
    !isDirectoryVerificationPage(verificationUri) ||
    expiresIn === undefined ||
    expiresIn <= 0
  ) {
    return { kind: "refused", reason: "exchange-refused" };
  }
  return {
    kind: "issued",
    code: {
      deviceCode,
      userCode,
      verificationUri,
      expiresInSeconds: Math.min(expiresIn, DIRECTORY_DEVICE_MAX_SECONDS),
      intervalSeconds: Math.min(Math.max(1, interval), 60),
    },
  };
}

/**
 * Whether a verification page is one the directory itself serves, over https.
 * The command prints the page as the directory wrote it, and the URL parser
 * drops line breaks and percent-encodes an escape character before it names
 * the host, so the text itself must be visible ASCII as well.
 */
function isDirectoryVerificationPage(value: string): boolean {
  if (!VISIBLE_ASCII_PATTERN.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.port === "" &&
      DIRECTORY_VERIFICATION_HOSTS.has(url.hostname)
    );
  } catch {
    return false;
  }
}

type DevicePoll =
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | { readonly kind: "pending"; readonly slowDown: boolean }
  /** The issuer could not answer this poll; the code may still be entered. */
  | { readonly kind: "transient" }
  | { readonly kind: "refused"; readonly reason: HostOAuthRefusalReason };

/**
 * One poll of a directory device-code sign-in. The directory says a person
 * declined with `authorization_declined`, a code ran out with
 * `expired_token`, and anything else it refuses ends the attempt; a finished
 * sign-in is held to the same scope and identity-token checks as a loopback
 * one, without a nonce.
 */
async function pollDirectoryDevice(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly directory: DirectoryContext;
  readonly deviceCode: string;
}): Promise<DevicePoll> {
  const { binding, authority } = input.directory;
  const polled = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: authority.tokenEndpoint,
    form: {
      grant_type: DEVICE_GRANT,
      client_id: binding.clientId,
      device_code: input.deviceCode,
    },
    clientId: binding.clientId,
    tokenEndpoint: authority.tokenEndpoint,
    previousRefresh: undefined,
    generation: 0,
    codeExchange: true,
  });
  if (polled.kind === "pending") return polled;
  if (polled.kind === "transient") return polled;
  if (polled.kind === "refused") {
    if (polled.reason === "denied" || polled.error === "authorization_declined") {
      return { kind: "refused", reason: "denied" };
    }
    // A code exchange reads no answer at all as `unavailable`.
    if (polled.reason === "unavailable") return { kind: "transient" };
    if (polled.reason === "timeout") return { kind: "refused", reason: polled.reason };
    return { kind: "refused", reason: "exchange-refused" };
  }
  return directorySignedInGrant({
    fetch: input.fetch,
    now: input.now,
    directory: input.directory,
    grant: polled.grant,
    nonce: undefined,
  });
}

/**
 * Refresh a directory or issuer grant, storing the rotated refresh token. A
 * response whose echoed scope leaves the resource ends the grant. A new
 * identity token must keep the tenant (for a directory grant) and subject;
 * one that cannot be checked because the key set is unreachable keeps the
 * rotated tokens and the prior identity, as the ChatGPT plan dialect does,
 * since the issuer may already have retired the previous refresh token.
 */
async function refreshDirectoryGrant(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly directory: DirectoryContext;
  readonly refreshToken: string;
  readonly generation: number;
  readonly subject: string;
  readonly accountLabel: string | undefined;
}): Promise<TokenRequestResult> {
  const { binding, authority } = input.directory;
  const exchanged = await requestTokens({
    fetch: input.fetch,
    now: input.now,
    endpoint: authority.tokenEndpoint,
    form: {
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
      client_id: binding.clientId,
      scope: directoryScope(binding),
    },
    clientId: binding.clientId,
    tokenEndpoint: authority.tokenEndpoint,
    previousRefresh: input.refreshToken,
    generation: input.generation,
    codeExchange: false,
    refreshErrors: "tenantId" in binding ? mapDirectoryRefreshError : mapIssuerRefreshError,
  });
  if (exchanged.kind !== "tokens") return exchanged;
  const { idToken, ...tokens } = exchanged.grant;
  if (!scopeBoundToResource(tokens.scope, binding)) {
    return { kind: "refused", reason: "exchange-refused", error: "scope_unbound" };
  }
  let subject = input.subject;
  let accountLabel = input.accountLabel;
  if (idToken !== undefined) {
    const identity = await validateDirectoryIdToken({
      fetch: input.fetch,
      now: input.now,
      idToken,
      directory: input.directory,
      expectedSubject: input.subject,
    });
    if (identity.kind === "invalid") {
      return { kind: "refused", reason: "exchange-refused", error: "id_token_invalid" };
    }
    if (identity.kind === "valid") {
      subject = identity.subject;
      accountLabel = identity.accountLabel ?? accountLabel;
    }
  }
  return {
    kind: "tokens",
    grant: {
      ...tokens,
      ...grantBindingFields(input.directory),
      subject,
      ...(accountLabel === undefined ? {} : { accountLabel }),
    },
  };
}

/**
 * Map a directory refresh refusal. The directory reports most dead grants as
 * `invalid_grant` and tells them apart with `suberror` and numeric
 * `error_codes`; its free-text description is never read, so no directory
 * text reaches a result.
 */
function mapDirectoryRefreshError(
  error: string,
  body: Readonly<Record<string, unknown>>,
): TokenRequestResult {
  const suberror = stringField(body, "suberror");
  const codes = Array.isArray(body.error_codes)
    ? body.error_codes.filter((code): code is number => typeof code === "number")
    : [];
  const refused = (signInAgain: HostOAuthSignInAgainReason): TokenRequestResult => ({
    kind: "refused",
    reason: "exchange-refused",
    error,
    signInAgain,
  });
  if (
    DIRECTORY_INTERACTION_ERRORS.has(error) ||
    (suberror !== undefined && DIRECTORY_INTERACTION_SUBERRORS.has(suberror)) ||
    codes.some((code) => DIRECTORY_INTERACTION_CODES.has(code))
  ) {
    return refused("interaction-required");
  }
  if (error === "invalid_grant") {
    if (suberror === "token_expired" || codes.some((code) => DIRECTORY_EXPIRED_CODES.has(code))) {
      return refused("expired");
    }
    return refused("revoked");
  }
  // The app registration was removed or no longer allows this client:
  // retrying can never succeed.
  if (error === "invalid_client" || error === "unauthorized_client") return refused("revoked");
  return { kind: "transient" };
}

/**
 * Map an organization issuer's refresh refusal from the standard error code
 * alone. OpenID Connect's interaction errors keep the grant; a refused grant
 * or client ends it as `revoked`, since a generic issuer does not say whether
 * the grant expired or was withdrawn; everything else is transient. The
 * description is never read.
 */
function mapIssuerRefreshError(error: string): TokenRequestResult {
  const refused = (signInAgain: HostOAuthSignInAgainReason): TokenRequestResult => ({
    kind: "refused",
    reason: "exchange-refused",
    error,
    signInAgain,
  });
  if (ISSUER_INTERACTION_ERRORS.has(error)) return refused("interaction-required");
  if (error === "invalid_grant" || error === "invalid_client" || error === "unauthorized_client") {
    return refused("revoked");
  }
  return { kind: "transient" };
}

/** Whether a grant is bound at `access`: a directory or an issuer grant. */
function isBoundGrant(grant: StoredGrant): boolean {
  return grant.dialect === DIRECTORY_DIALECT || grant.dialect === ISSUER_DIALECT;
}

/**
 * A directory or issuer grant releases its token only to a caller naming the
 * binding it was signed in for, of the same kind; a grant of any other kind
 * refuses a binding, so a caller that believes it holds a bound grant never
 * receives another kind's bearer.
 */
function grantAdmitsBinding(
  grant: StoredGrant,
  binding: HostOAuthDirectoryBinding | undefined,
): boolean {
  if (!isBoundGrant(grant)) return binding === undefined;
  const signedInFor = grantDirectoryBinding(grant);
  if (signedInFor === undefined || binding === undefined) return false;
  if (
    signedInFor.clientId !== binding.clientId ||
    signedInFor.endpointOrigin !== binding.endpointOrigin
  ) {
    return false;
  }
  if ("tenantId" in signedInFor) {
    return (
      "tenantId" in binding &&
      signedInFor.tenantId === binding.tenantId &&
      signedInFor.audience === binding.audience
    );
  }
  return (
    "issuer" in binding &&
    signedInFor.issuer === binding.issuer &&
    signedInFor.scope === binding.scope
  );
}

function grantDirectoryBinding(grant: StoredGrant): HostOAuthDirectoryBinding | undefined {
  const { tenantId, audience, issuer, resourceScope, endpointOrigin, clientId } = grant;
  if (endpointOrigin === undefined) return undefined;
  if (grant.dialect === DIRECTORY_DIALECT && tenantId !== undefined && audience !== undefined) {
    return { tenantId, clientId, audience, endpointOrigin };
  }
  if (grant.dialect === ISSUER_DIALECT && issuer !== undefined && resourceScope !== undefined) {
    return { issuer, clientId, scope: resourceScope, endpointOrigin };
  }
  return undefined;
}

/** A validated directory or issuer descriptor's binding; undefined for every other dialect. */
function descriptorDirectoryBinding(
  descriptor: HostOAuthDescriptor,
): HostOAuthDirectoryBinding | undefined {
  const { dialect, tenantId, clientId, audience, endpointOrigin, issuer } = descriptor;
  if (clientId === undefined || endpointOrigin === undefined) return undefined;
  if (dialect === DIRECTORY_DIALECT && tenantId !== undefined && audience !== undefined) {
    return { tenantId, clientId, audience, endpointOrigin };
  }
  const [scope] = descriptor.scopes;
  if (dialect === ISSUER_DIALECT && issuer !== undefined && scope !== undefined) {
    return { issuer, clientId, scope, endpointOrigin };
  }
  return undefined;
}

/** The https origin of a URL with no embedded credentials, or undefined. */
function canonicalHttpsOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

type SiwcIdTokenValidation =
  | { readonly kind: "valid"; readonly subject: string; readonly email?: string }
  | { readonly kind: "invalid" }
  | { readonly kind: "unavailable" };

/**
 * Validate a ChatGPT plan identity token: RS256 signature against the
 * issuer's JWKS, issuer, audience (the issued client id), and expiry.
 * An authorization-code exchange also checks the nonce issued for that
 * attempt. A refresh does not: no nonce was sent, so a nonce check would
 * reject a token that is otherwise valid and delete the grant. A refresh
 * instead requires the subject to equal the stored subject.
 */
async function validateSiwcIdToken(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly idToken: string;
  readonly expectedAudience: string;
  readonly expectedNonce?: string;
  readonly expectedSubject?: string;
  readonly jwks: { current: JwksCache | undefined };
  readonly issuer: string;
}): Promise<SiwcIdTokenValidation> {
  const identity = await validateIdToken({
    ...input,
    jwksUrl: `${input.issuer}${SIWC_JWKS_PATH}`,
  });
  if (identity.kind !== "valid") return identity;
  const email = identity.claims.email;
  return {
    kind: "valid",
    subject: identity.subject,
    ...(typeof email === "string" && email.length > 0 ? { email } : {}),
  };
}

type IdTokenValidation =
  | {
      readonly kind: "valid";
      readonly subject: string;
      readonly claims: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "invalid" }
  | { readonly kind: "unavailable" };

/**
 * Validate an OIDC identity token: RS256 signature against the key set at
 * `jwksUrl`, issuer, audience, expiry, a non-empty subject, and, when given,
 * the nonce and the subject a refresh must keep. A dialect checks its own
 * further claims on the returned set.
 */
export async function validateIdToken(input: {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly idToken: string;
  readonly expectedAudience: string;
  readonly expectedNonce?: string;
  readonly expectedSubject?: string;
  readonly jwks: { current: JwksCache | undefined };
  readonly issuer: string;
  readonly jwksUrl: string;
}): Promise<IdTokenValidation> {
  const segments = input.idToken.split(".");
  if (segments.length !== 3) return { kind: "invalid" };
  const [encodedHeader, encodedPayload, encodedSignature] = segments;
  if (
    encodedHeader === undefined ||
    encodedPayload === undefined ||
    encodedSignature === undefined
  ) {
    return { kind: "invalid" };
  }
  let header: unknown;
  let payload: unknown;
  let signature: Buffer;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    signature = Buffer.from(encodedSignature, "base64url");
  } catch {
    return { kind: "invalid" };
  }
  if (!isRecord(header) || !isRecord(payload)) return { kind: "invalid" };
  if (header.alg !== "RS256" || typeof header.kid !== "string") return { kind: "invalid" };
  const keys = await fetchJwks(input.fetch, input.jwksUrl, input.jwks, input.now, {
    kid: header.kid,
  });
  if (keys.kind === "unavailable") return { kind: "unavailable" };
  const key = keys.keys.get(header.kid);
  if (key === undefined) return { kind: "invalid" };
  const signed = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
  let signatureValid = false;
  try {
    signatureValid = cryptoVerify("RSA-SHA256", signed, key, signature);
  } catch {
    return { kind: "invalid" };
  }
  if (!signatureValid) return { kind: "invalid" };
  if (payload.iss !== input.issuer) return { kind: "invalid" };
  const audience = payload.aud;
  const audienceMatches =
    audience === input.expectedAudience ||
    (Array.isArray(audience) && audience.includes(input.expectedAudience));
  if (!audienceMatches) return { kind: "invalid" };
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return { kind: "invalid" };
  // Allow a small clock skew on expiry, matching the resolver's skew.
  if (payload.exp * 1_000 <= input.now() - 60_000) return { kind: "invalid" };
  if (input.expectedNonce !== undefined && payload.nonce !== input.expectedNonce) {
    return { kind: "invalid" };
  }
  if (typeof payload.sub !== "string" || payload.sub.length === 0) return { kind: "invalid" };
  if (input.expectedSubject !== undefined && payload.sub !== input.expectedSubject) {
    return { kind: "invalid" };
  }
  return { kind: "valid", subject: payload.sub, claims: payload };
}

interface JwksCache {
  readonly keys: ReadonlyMap<string, KeyObject>;
  readonly fetchedAt: number;
  /**
   * When an unknown kid last forced a refetch of a still-fresh key set.
   * Absent means no refetch has happened since the last routine fetch.
   */
  readonly refetchedAt?: number;
}

/**
 * Whether the issuer's JWKS could be obtained. `unavailable` keeps it
 * distinct from a fetched key set that simply lacks the `kid`: an
 * unreachable JWKS must not read as an invalid token, or a brief outage
 * would delete the stored grant.
 */
type JwksResult =
  | { readonly kind: "fetched"; readonly keys: ReadonlyMap<string, KeyObject> }
  | { readonly kind: "unavailable" };

const SIWC_DISCOVERY_PATH = "/.well-known/openid-configuration";

/**
 * Revoke a ChatGPT plan refresh token at the issuer's discovery
 * `revocation_endpoint`. True only when the issuer confirmed the revocation
 * with a 2xx answer. The endpoint must share the issuer's origin: discovery
 * is fetched over the network, and a document naming some other host must
 * not be able to collect the refresh token. A 404 means there was no
 * revocation endpoint to answer, not that the token is dead.
 */
async function revokeSiwcRefreshToken(input: {
  readonly fetch: typeof fetch;
  readonly issuer: string;
  readonly clientId: string;
  readonly refreshToken: string;
}): Promise<boolean> {
  let document: Record<string, unknown> | undefined;
  try {
    const discovery = await input.fetch(`${input.issuer}${SIWC_DISCOVERY_PATH}`, {
      method: "GET",
      redirect: "error",
      headers: { accept: "application/json" },
      signal: issuerRequestDeadline(),
    });
    if (!discovery.ok) return false;
    document = await readResponseJson(discovery);
  } catch {
    return false;
  }
  const endpoint =
    document === undefined ? undefined : stringField(document, "revocation_endpoint");
  if (endpoint === undefined || !allowedEndpoint(endpoint) || !sameOrigin(endpoint, input.issuer)) {
    return false;
  }
  try {
    const response = await input.fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: input.refreshToken,
        token_type_hint: "refresh_token",
        client_id: input.clientId,
      }).toString(),
      signal: issuerRequestDeadline(),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// An unknown `kid` is how issuer key rotation looks from this side: the
// cached key set is younger than the cache window yet no longer names the
// token's key. Each validation may force one refetch of a still-fresh key
// set, but never more often than this floor, so a burst of validations
// cannot turn into a request flood against the issuer.
const JWKS_REFETCH_MS = 30_000;

// A directory key set publishes each key with its certificate chain, several
// keys at a time, so it runs past the token-response limit.
const MAX_JWKS_CHARS = 64 * 1_024;

/**
 * Fetch (and memoize per runtime) the issuer's JWKS. The cache lives on the
 * runtime so a refresh does not re-fetch keys the issuer already published.
 * A still-fresh cached key set that does not name `wanted.kid` is refetched
 * once (bounded by the refetch floor) — that is what issuer key rotation
 * looks like — and any failure to obtain the key set is reported as
 * `unavailable` rather than an empty key set, so a caller can keep the
 * grant instead of reading it as an invalid token.
 */
async function fetchJwks(
  fetchImpl: typeof fetch,
  jwksUrl: string,
  cache: { current: JwksCache | undefined },
  now: () => number,
  wanted: { readonly kid: string } = { kid: "" },
): Promise<JwksResult> {
  const cached = cache.current;
  const fresh = cached !== undefined && now() - cached.fetchedAt < JWKS_CACHE_MS;
  if (fresh && cached !== undefined) {
    // The cached key set is definitive when it names the wanted kid. When
    // it does not, only a refetch can tell issuer rotation from a key this
    // issuer never had; the floor keeps a burst of validations from
    // hammering the issuer after a refetch already happened. Inside the
    // floor the key was never checked against the issuer's current set, so
    // it is unavailable rather than invalid: reading it as invalid deleted a
    // grant whose refresh token the issuer had already rotated.
    const lastForced = cached.refetchedAt ?? 0;
    if (cached.keys.has(wanted.kid)) return { kind: "fetched", keys: cached.keys };
    if (now() - lastForced < JWKS_REFETCH_MS) return { kind: "unavailable" };
  }
  let body: Record<string, unknown> | undefined;
  try {
    const response = await fetchImpl(jwksUrl, {
      method: "GET",
      redirect: "error",
      headers: { accept: "application/json" },
      signal: issuerRequestDeadline(),
    });
    if (!response.ok) return { kind: "unavailable" };
    body = await readResponseJson(response, MAX_JWKS_CHARS);
  } catch {
    return { kind: "unavailable" };
  }
  const keys = body === undefined ? undefined : body.keys;
  if (!Array.isArray(keys)) return { kind: "unavailable" };
  const parsed = new Map<string, KeyObject>();
  for (const entry of keys) {
    if (!isRecord(entry)) continue;
    if (entry.kty !== "RSA") continue;
    if (entry.alg !== undefined && entry.alg !== "RS256") continue;
    if (
      typeof entry.kid !== "string" ||
      typeof entry.n !== "string" ||
      typeof entry.e !== "string"
    ) {
      continue;
    }
    try {
      const key = createPublicKey({
        key: {
          kty: "RSA",
          n: entry.n,
          e: entry.e,
        },
        format: "jwk",
      });
      parsed.set(entry.kid, key);
    } catch {
      continue;
    }
  }
  cache.current = {
    keys: parsed,
    fetchedAt: now(),
    // A fetch the cache age alone did not require is a rotation refetch;
    // recording it keeps the refetch floor honest for later validations.
    ...(fresh ? { refetchedAt: now() } : {}),
  };
  return { kind: "fetched", keys: parsed };
}

export function createHostOAuthRuntime(options: {
  readonly store: CredentialStore;
  /** Broker-local resolution in the MCP secret namespace; no host receives the value. */
  readonly resolveClientSecret?: (secretRef: string) => Promise<string>;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * ChatGPT plan dialect only: the identity issuer whose JWKS validates the
   * identity token and whose discovery document names the revocation
   * endpoint. Defaults to the production issuer; tests point it at a fake.
   */
  readonly siwcIssuer?: string;
}): HostOAuthRuntime {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sleep = options.sleep ?? defaultSleep;
  const siwcIssuer = options.siwcIssuer ?? SIWC_ISSUER;
  const attempts = new Map<string, Attempt>();
  const inflightRefresh = new Map<string, Promise<HostOAuthRefreshResult>>();
  const retiringMcpGrants = new Set<string>();
  const sourceReads = new Set<AbortController>();
  // The ChatGPT plan dialect memoizes the issuer's JWKS here so a refresh
  // does not re-fetch keys the issuer already published.
  const siwcJwks: { current: JwksCache | undefined } = { current: undefined };
  // The directory dialect publishes one key set per tenant, and an
  // organization's issuer one per key-set address.
  const directoryJwks = new Map<string, { current: JwksCache | undefined }>();
  let closed = false;

  const jwksFor = (key: string): { current: JwksCache | undefined } => {
    let jwks = directoryJwks.get(key);
    if (jwks === undefined) {
      jwks = { current: undefined };
      directoryJwks.set(key, jwks);
    }
    return jwks;
  };

  /**
   * A directory grant's authority is built from the closed host and its
   * tenant; an issuer grant's is the one its discovery document named at
   * sign-in, which the grant keeps.
   */
  const directoryContext = (
    binding: HostOAuthDirectoryBinding,
    issuerAuthority?: DirectoryAuthority,
  ): DirectoryContext | undefined => {
    if ("tenantId" in binding) {
      return {
        binding,
        authority: directoryAuthority(DIRECTORY_ISSUER, binding.tenantId),
        jwks: jwksFor(`tenant:${binding.tenantId}`),
      };
    }
    if (issuerAuthority === undefined) return undefined;
    return {
      binding,
      authority: issuerAuthority,
      jwks: jwksFor(`issuer:${issuerAuthority.jwksUrl}`),
    };
  };

  const publish = (attemptId: string, status: HostOAuthPublicState) => {
    const attempt = attempts.get(attemptId);
    if (attempt === undefined) return;
    attempt.status = status;
  };

  /**
   * Keep a new attempt, forgetting settled ones well past their deadline. One
   * still awaiting an answer is kept: its exchange may yet store a grant,
   * which must stay named by its attempt.
   */
  const track = (attemptId: string, attempt: Attempt) => {
    for (const [id, prior] of attempts) {
      if (
        !(prior.cancelRequested && prior.issuedCredentialRef !== undefined) &&
        prior.status.kind !== "awaiting-consent" &&
        now() > prior.expiresAt + ATTEMPT_RETENTION_MS
      ) {
        attempts.delete(id);
      }
    }
    attempts.set(attemptId, attempt);
  };

  const finishListener = (attempt: Attempt) => {
    if (attempt.timer !== undefined) clearTimeout(attempt.timer);
    attempt.timer = undefined;
    for (const listener of attempt.listeners.splice(0)) {
      if (listener.listening) {
        listener.close();
        listener.closeAllConnections();
      }
    }
  };

  const cleanupCancelledGrant = (attempt: Attempt): Promise<boolean> => {
    if (attempt.cleanup !== undefined) return attempt.cleanup;
    const run = (async () => {
      try {
        await attempt.grantWrite;
      } catch {
        /* Delete the original id even if its write failed. */
      }
      const credentialRef = attempt.issuedCredentialRef;
      if (credentialRef === undefined) return true;
      try {
        await options.store.delete(credentialRef);
        if (attempt.issuedCredentialRef === credentialRef) delete attempt.issuedCredentialRef;
        return true;
      } catch {
        return false;
      }
    })();
    attempt.cleanup = run;
    void run.then((cleaned) => {
      if (!cleaned && attempt.cleanup === run) delete attempt.cleanup;
    });
    return run;
  };

  const cancel = async (input: {
    readonly attemptId: string;
    readonly descriptorId: string;
    readonly actorId: string;
  }): Promise<
    { readonly kind: "cancelled" } | { readonly kind: "unavailable" } | { readonly kind: "refused" }
  > => {
    const attempt = attempts.get(input.attemptId);
    if (
      !UUID_PATTERN.test(input.actorId) ||
      attempt?.cancelActorId !== input.actorId ||
      attempt.descriptorId !== input.descriptorId
    )
      return { kind: "refused" };
    attempt.cancelRequested = true;
    attempt.closed = true;
    finishListener(attempt);
    const cleaned = await waitForCancelledCleanup(attempt);
    if (!cleaned) return { kind: "unavailable" };
    publish(input.attemptId, refused(input.attemptId, attempt.descriptorId, "denied"));
    return { kind: "cancelled" };
  };

  const waitForCancelledCleanup = async (attempt: Attempt): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        cleanupCancelledGrant(attempt),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), CANCELLATION_WAIT_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const begin = async (input: {
    readonly descriptor: HostOAuthDescriptor;
    readonly actorId: string;
    readonly termsAcknowledgedAt: string;
    readonly credentialRef?: string;
    readonly relayable?: boolean;
  }): Promise<HostOAuthBeginResult> => {
    if (closed) return { kind: "refused", reason: "unavailable" };
    if (!UUID_PATTERN.test(input.actorId) || input.termsAcknowledgedAt.trim().length === 0) {
      return { kind: "refused", reason: "terms-required" };
    }
    const descriptor = validateDescriptor(input.descriptor);
    if (descriptor === undefined) return { kind: "refused", reason: "invalid" };
    if (descriptor.flow === "device-code") return beginDevice(descriptor, input.actorId);
    return beginPkce(descriptor, input.credentialRef, input.actorId, input.relayable === true);
  };

  const beginPkce = async (
    descriptor: HostOAuthDescriptor,
    credentialRef: string | undefined,
    actorId: string,
    relayableRequested: boolean,
  ): Promise<HostOAuthBeginResult> => {
    // The directory dialect's descriptor names no URL: the broker builds the
    // tenant's authority from the closed issuer host. The issuer dialect's
    // names none either: the broker reads them from the issuer's discovery
    // document before any listener opens.
    const directoryBinding = descriptorDirectoryBinding(descriptor);
    let signInAuthority: SignInAuthority | undefined;
    if (directoryBinding !== undefined && "issuer" in directoryBinding) {
      const discovered = await discoverIssuer(fetchImpl, directoryBinding.issuer);
      if (discovered.kind !== "authority") return { kind: "refused", reason: discovered.kind };
      signInAuthority = discovered.authority;
    } else if (directoryBinding !== undefined) {
      signInAuthority = directoryAuthority(DIRECTORY_ISSUER, directoryBinding.tenantId);
    }
    const directory =
      directoryBinding === undefined
        ? undefined
        : directoryContext(directoryBinding, signInAuthority);
    const authorizationEndpoint =
      signInAuthority?.authorizationEndpoint ?? descriptor.authorizationEndpoint;
    const tokenEndpoint = directory?.authority.tokenEndpoint ?? descriptor.tokenEndpoint;
    if (authorizationEndpoint === undefined || tokenEndpoint === undefined) {
      return { kind: "refused", reason: "invalid" };
    }
    // Resolve a named grant before opening the loopback listener, so a store
    // failure does not leave a listener behind and a missing grant falls
    // through to first sign-in.
    let issuedGrant: StoredGrant | undefined;
    if (descriptor.dialect === CHATGPT_PLAN_DIALECT && credentialRef !== undefined) {
      const resolved = await resolveChatGptPlanGrant(credentialRef);
      if (resolved.kind === "unavailable") return { kind: "refused", reason: "unavailable" };
      if (resolved.kind === "grant") issuedGrant = resolved.grant;
    }
    const attemptId = randomUUID();
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(24).toString("base64url");
    // The ChatGPT plan and directory dialects bind the identity token to this
    // attempt with an OIDC nonce; the standard and OpenRouter paths send none.
    const nonce = randomBytes(24).toString("base64url");
    const begunAt = now();
    const expiresAt = begunAt + timeoutMs;
    const relayable = relayableRequested && isMcpDialect(descriptor.dialect);
    const attempt: Attempt = {
      descriptorId: descriptor.descriptorId,
      ...(isMcpDialect(descriptor.dialect) ? { cancelActorId: actorId } : {}),
      ...(relayable ? { relayable: true, begunAt, failedRelays: 0 } : {}),
      closed: false,
      listeners: [],
      timer: undefined,
      ...(issuedGrant === undefined ? {} : { expectedIssuedClientId: issuedGrant.clientId }),
      status: {
        kind: "awaiting-consent",
        attemptId,
        descriptorId: descriptor.descriptorId,
        flow: "authorization-code-pkce",
        authorizationUrl: "http://127.0.0.1/",
        expiresAt: new Date(expiresAt).toISOString(),
      },
      expiresAt,
    };
    track(attemptId, attempt);
    let redirectUri = "";
    try {
      const makeSession = (): CallbackSession => ({
        attempt,
        attemptId,
        descriptor,
        tokenEndpoint,
        ...(directory === undefined ? {} : { directory }),
        state,
        verifier,
        challenge,
        nonce,
        redirectUri,
      });
      const onRequest = (request: IncomingMessage, response: ServerResponse) => {
        if (redirectUri === "") {
          response.writeHead(503, { "cache-control": "no-store" });
          response.end();
          return;
        }
        void handleCallback(request, response, makeSession());
      };
      const bindListener = async (listener: Server, port?: number, host?: string) => {
        attempt.listeners.push(listener);
        await listen(listener, port, host);
        // Host close can run while a bind is pending. That late listener still belongs here.
        if (attempt.closed) {
          listener.close();
          listener.closeAllConnections();
          throw new Error("Sign-in closed while binding its callback.");
        }
      };
      const listener = createServer(onRequest);
      await bindListener(listener, descriptor.redirectPort);
      const address = listener.address() as AddressInfo | null;
      if (address === null) {
        finishListener(attempt);
        publish(attemptId, refused(attemptId, descriptor.descriptorId, "unavailable"));
        return { kind: "refused", reason: "unavailable" };
      }
      if (descriptor.redirectHostname === "localhost") {
        // Own both loopback resolutions. A partial bind must never advertise a callback.
        const ipv6 = createServer(onRequest);
        await bindListener(ipv6, address.port, "::1");
      }
      redirectUri = `http://${descriptor.redirectHostname ?? "127.0.0.1"}:${address.port}${CALLBACK_PATH}`;
      if (relayable) attempt.relaySession = makeSession();
      let authorizationUrl: string;
      if (descriptor.dialect === OPENROUTER_DIALECT) {
        authorizationUrl = openRouterAuthorizationRequest(authorizationEndpoint, {
          redirectUri,
          challenge,
          state,
        });
      } else if (descriptor.dialect === CHATGPT_PLAN_DIALECT) {
        // A named grant is a reauthorization: reuse its issued client id and
        // retained identity token. No named grant is a first sign-in under
        // the placeholder, with the agent name hint. The store is not scanned.
        authorizationUrl = chatGptPlanAuthorizationRequest(authorizationEndpoint, {
          redirectUri,
          scope: descriptor.scopes.join(" "),
          state,
          challenge,
          nonce,
          extAgentHostId: descriptor.extAgentHostId ?? "",
          agentNameHint: issuedGrant === undefined ? descriptor.agentNameHint : undefined,
          issuedClientId: issuedGrant?.clientId,
          idTokenHint: issuedGrant?.idToken,
        });
      } else if (directory !== undefined) {
        authorizationUrl = authorizationRequest(authorizationEndpoint, {
          clientId: directory.binding.clientId,
          redirectUri,
          scope: directoryScope(directory.binding),
          state,
          challenge,
          nonce,
        });
      } else {
        authorizationUrl = authorizationRequest(authorizationEndpoint, {
          clientId: descriptor.clientId ?? "",
          redirectUri,
          scope: descriptor.scopes.join(" "),
          state,
          challenge,
          ...(descriptor.resource === undefined ? {} : { resource: descriptor.resource }),
        });
        if (googleWorkspaceMcpScopes(descriptor.resource) !== undefined)
          authorizationUrl = googleWorkspaceMcpAuthorizationRequest(authorizationUrl);
      }
      const awaiting: HostOAuthBeginResult = {
        kind: "awaiting-consent",
        attemptId,
        descriptorId: descriptor.descriptorId,
        flow: "authorization-code-pkce",
        authorizationUrl,
        expiresAt: new Date(expiresAt).toISOString(),
      };
      attempt.status = awaiting;
      attempt.timer = setTimeout(() => {
        if (attempt.closed || attempt.status.kind !== "awaiting-consent") return;
        attempt.closed = true;
        publish(attemptId, refused(attemptId, descriptor.descriptorId, "timeout"));
        finishListener(attempt);
      }, timeoutMs);
      return awaiting;
    } catch {
      attempt.closed = true;
      finishListener(attempt);
      publish(attemptId, refused(attemptId, descriptor.descriptorId, "unavailable"));
      return { kind: "refused", reason: "unavailable" };
    }
  };

  /**
   * Resolve the one ChatGPT plan grant a reauthorization named. A missing or
   * non-plan grant is absent (first sign-in); a store that cannot be read is
   * unavailable. The store is never listed.
   */
  const resolveChatGptPlanGrant = async (
    credentialRef: string,
  ): Promise<
    | { readonly kind: "grant"; readonly grant: StoredGrant }
    | { readonly kind: "absent" }
    | { readonly kind: "unavailable" }
  > => {
    if (!UUID_PATTERN.test(credentialRef)) return { kind: "absent" };
    try {
      const grant = decodeGrant(await options.store.resolve(credentialRef));
      if (grant.dialect === CHATGPT_PLAN_DIALECT && ISSUED_CLIENT_ID_PATTERN.test(grant.clientId)) {
        return { kind: "grant", grant };
      }
      return { kind: "absent" };
    } catch (error) {
      if (
        error instanceof CredentialStoreFailure &&
        (error.category === "missing" || error.category === "invalid")
      ) {
        return { kind: "absent" };
      }
      return { kind: "unavailable" };
    }
  };

  const hasInvalidIssuerParam = (
    descriptor: HostOAuthDescriptor,
    params: URLSearchParams,
  ): boolean => {
    if (
      googleWorkspaceMcpScopes(descriptor.resource) !== undefined &&
      (params.getAll("iss").length > 1 ||
        (params.has("iss") && params.get("iss") !== GOOGLE_WORKSPACE_MCP_OAUTH.issuer))
    ) {
      return true;
    }
    if (
      (descriptor.dialect === SLACK_MCP_DIALECT || descriptor.dialect === GITHUB_MCP_DIALECT) &&
      (params.getAll("iss").length > 1 ||
        (descriptor.dialect === GITHUB_MCP_DIALECT && !params.has("iss")) ||
        (params.has("iss") && params.get("iss") !== descriptor.mcpIssuer))
    ) {
      return true;
    }
    return false;
  };

  /**
   * Shared callback acceptor used by both the loopback HTTP listener and the
   * paired-device one-time relay. Callers must already have atomically claimed
   * `session.attempt.closed = true` and verified `state` and `iss`.
   */
  const acceptValidatedCallback = async (
    session: CallbackSession,
    params: URLSearchParams,
  ): Promise<{
    readonly state: Extract<HostOAuthPublicState, { readonly kind: "signed-in" | "refused" }>;
    readonly httpStatus: number;
  }> => {
    const error = params.get("error");
    if (error !== null) {
      const reason =
        error === "access_denied" ||
        (googleWorkspaceMcpScopes(session.descriptor.resource) !== undefined &&
          error === "admin_policy_enforced")
          ? "denied"
          : "exchange-refused";
      const terminal = refused(session.attemptId, session.descriptor.descriptorId, reason);
      publish(session.attemptId, terminal);
      return { state: terminal, httpStatus: 400 };
    }
    const code = params.get("code") ?? "";
    const codePattern = session.directory === undefined ? CODE_PATTERN : DIRECTORY_CODE_PATTERN;
    if (!codePattern.test(code)) {
      const terminal = refused(
        session.attemptId,
        session.descriptor.descriptorId,
        "exchange-refused",
      );
      publish(session.attemptId, terminal);
      return { state: terminal, httpStatus: 400 };
    }
    // The ChatGPT plan callback returns the issued client id alongside the
    // code. A first sign-in must present an oaiapp_ id — never the
    // dynamic_agent_client placeholder. A reauthorization may omit client_id;
    // the issued id used in the authorize request is retained. A callback
    // client id that differs from that expected id is refused before exchange.
    let issuedClientId: string | undefined;
    if (session.descriptor.dialect === CHATGPT_PLAN_DIALECT) {
      const returned = params.get("client_id");
      const expected = session.attempt.expectedIssuedClientId;
      const omitted = returned === null || returned.length === 0;
      if (omitted) {
        if (expected === undefined) {
          const terminal = refused(
            session.attemptId,
            session.descriptor.descriptorId,
            "exchange-refused",
          );
          publish(session.attemptId, terminal);
          return { state: terminal, httpStatus: 400 };
        }
        issuedClientId = expected;
      } else if (expected !== undefined && returned !== expected) {
        const terminal = refused(
          session.attemptId,
          session.descriptor.descriptorId,
          "exchange-refused",
        );
        publish(session.attemptId, terminal);
        return { state: terminal, httpStatus: 400 };
      } else if (!ISSUED_CLIENT_ID_PATTERN.test(returned)) {
        const terminal = refused(
          session.attemptId,
          session.descriptor.descriptorId,
          "exchange-refused",
        );
        publish(session.attemptId, terminal);
        return { state: terminal, httpStatus: 400 };
      } else {
        issuedClientId = returned;
      }
    }
    const googleAccess = googleWorkspaceMcpScopeAccess(
      session.descriptor.resource,
      session.descriptor.scopes.join(" "),
    );
    const exchanged = await exchangeAuthorizationCode({
      ...(session.descriptor.clientAuthentication === undefined
        ? {}
        : { clientAuthentication: session.descriptor.clientAuthentication }),
      ...(options.resolveClientSecret === undefined
        ? {}
        : { resolveClientSecret: options.resolveClientSecret }),
      tokenEndpoint: session.tokenEndpoint,
      clientId: issuedClientId ?? session.descriptor.clientId ?? "",
      code,
      redirectUri: session.redirectUri,
      verifier: session.verifier,
      challenge: session.challenge,
      fetch: fetchImpl,
      now,
      ...(session.descriptor.dialect === undefined ? {} : { dialect: session.descriptor.dialect }),
      ...(session.descriptor.resource === undefined
        ? {}
        : { resource: session.descriptor.resource }),
      ...(googleAccess === undefined ? {} : { googleAccess }),
      ...(session.descriptor.mcpTransportUrl === undefined
        ? {}
        : { mcpTransportUrl: session.descriptor.mcpTransportUrl }),
      ...(session.descriptor.mcpIssuer === undefined
        ? {}
        : { mcpIssuer: session.descriptor.mcpIssuer }),
      ...(session.descriptor.mcpPermissionProfile === undefined
        ? {}
        : { mcpPermissionProfile: session.descriptor.mcpPermissionProfile }),
      ...(session.nonce === "" ? {} : { nonce: session.nonce }),
      ...(issuedClientId === undefined ? {} : { issuedClientId }),
      ...(session.descriptor.extAgentHostId === undefined
        ? {}
        : { extAgentHostId: session.descriptor.extAgentHostId }),
      jwks: siwcJwks,
      issuer: siwcIssuer,
      ...(session.directory === undefined ? {} : { directory: session.directory }),
    });
    if (session.attempt.cancelRequested) {
      return {
        state: refused(session.attemptId, session.descriptor.descriptorId, "denied"),
        httpStatus: 400,
      };
    }
    if (exchanged.kind === "tokens") {
      const credentialRef = randomUUID();
      session.attempt.issuedCredentialRef = credentialRef;
      try {
        session.attempt.grantWrite = options.store.set(
          credentialRef,
          JSON.stringify(exchanged.grant),
        );
        await session.attempt.grantWrite;
        if (session.attempt.cancelRequested) {
          await cleanupCancelledGrant(session.attempt);
          return {
            state: refused(session.attemptId, session.descriptor.descriptorId, "denied"),
            httpStatus: 400,
          };
        }
        const signedIn: Extract<HostOAuthPublicState, { readonly kind: "signed-in" }> = {
          kind: "signed-in",
          attemptId: session.attemptId,
          descriptorId: session.descriptor.descriptorId,
          credentialRef,
          // Settings shows who signed in; only a directory or issuer grant
          // keeps a label, taken from the identity token it validated.
          ...(isBoundGrant(exchanged.grant) && exchanged.grant.accountLabel !== undefined
            ? { accountLabel: exchanged.grant.accountLabel }
            : {}),
        };
        publish(session.attemptId, signedIn);
        return { state: signedIn, httpStatus: 200 };
      } catch {
        const terminal = refused(session.attemptId, session.descriptor.descriptorId, "unavailable");
        publish(session.attemptId, terminal);
        return { state: terminal, httpStatus: 503 };
      }
    }
    if (exchanged.kind === "transient") {
      const terminal = refused(session.attemptId, session.descriptor.descriptorId, "unavailable");
      publish(session.attemptId, terminal);
      return { state: terminal, httpStatus: 503 };
    }
    const terminal = refused(session.attemptId, session.descriptor.descriptorId, exchanged.reason);
    publish(session.attemptId, terminal);
    return { state: terminal, httpStatus: 400 };
  };

  const handleCallback = async (
    request: IncomingMessage,
    response: ServerResponse,
    session: CallbackSession,
  ) => {
    const remote = request.socket.remoteAddress ?? "";
    if (!isLoopback(remote)) {
      response.writeHead(403, { "cache-control": "no-store" });
      response.end("forbidden");
      return;
    }
    const strictCallback =
      session.descriptor.redirectHostname === "localhost" ||
      session.descriptor.dialect === GITHUB_MCP_DIALECT;
    if (
      strictCallback &&
      (request.headers.host !== new URL(session.redirectUri).host ||
        !request.url?.startsWith("/") ||
        request.url.startsWith("//") ||
        request.url.includes("\\"))
    ) {
      response.writeHead(400, { "cache-control": "no-store" });
      response.end();
      return;
    }
    const url = new URL(request.url ?? "/", session.redirectUri);
    if (strictCallback && url.origin !== new URL(session.redirectUri).origin) {
      response.writeHead(400, { "cache-control": "no-store" });
      response.end();
      return;
    }
    if (request.method !== "GET" || url.pathname !== CALLBACK_PATH) {
      response.writeHead(404, { "cache-control": "no-store" });
      response.end();
      return;
    }
    if (session.attempt.closed) {
      response.writeHead(404, { "cache-control": "no-store" });
      response.end();
      return;
    }
    session.attempt.closed = true;
    const query = url.search.length > 4_096 ? "" : url.search;
    const params = new URLSearchParams(query);
    // Every flow — the standard PKCE path and the dialects — sends a CSRF
    // `state` and must see it echoed back before the code is exchanged.
    const presented = params.get("state") ?? "";
    if (!statesEqual(session.state, presented)) {
      publish(
        session.attemptId,
        refused(session.attemptId, session.descriptor.descriptorId, "state-mismatch"),
      );
      replyCallback(response, 400);
      finishListener(session.attempt);
      return;
    }
    // Closed profiles cannot switch issuer; GitHub advertises and must return it.
    if (hasInvalidIssuerParam(session.descriptor, params)) {
      publish(
        session.attemptId,
        refused(session.attemptId, session.descriptor.descriptorId, "exchange-refused"),
      );
      replyCallback(response, 400);
      finishListener(session.attempt);
      return;
    }
    const accepted = await acceptValidatedCallback(session, params);
    replyCallback(response, accepted.httpStatus);
    finishListener(session.attempt);
  };

  /**
   * One-time callback relay for a paired device's pending PKCE attempt.
   * Failing checks refuse without settling up to three times; the third ends
   * the attempt. A passing check atomically settles through the same acceptor
   * as the loopback listener.
   */
  const relay = async (input: {
    readonly attemptId: string;
    readonly descriptorId: string;
    readonly actorId: string;
    readonly callbackUrl: string;
  }): Promise<HostOAuthRelayResult> => {
    if (
      closed ||
      !UUID_PATTERN.test(input.attemptId) ||
      !UUID_PATTERN.test(input.actorId) ||
      !safeId(input.descriptorId)
    ) {
      return { kind: "not-found" };
    }
    const attempt = attempts.get(input.attemptId);
    const session = attempt?.relaySession;
    if (
      attempt === undefined ||
      attempt.relayable !== true ||
      attempt.cancelActorId !== input.actorId ||
      attempt.descriptorId !== input.descriptorId ||
      session === undefined
    ) {
      return { kind: "not-found" };
    }
    if (attempt.closed) return { kind: "sign-in-settled" };
    const deadline = Math.min((attempt.begunAt ?? 0) + RELAY_WINDOW_MS, attempt.expiresAt);
    if (now() >= deadline) {
      attempt.closed = true;
      finishListener(attempt);
      const terminal = refused(input.attemptId, attempt.descriptorId, "timeout");
      publish(input.attemptId, terminal);
      return terminal;
    }
    const failCheck = (
      reason: "invalid-callback" | "state-mismatch" | "issuer-mismatch",
    ): HostOAuthRelayResult => {
      const failures = (attempt.failedRelays ?? 0) + 1;
      attempt.failedRelays = failures;
      if (failures < MAX_RELAY_FAILURES) {
        return {
          kind: "retry",
          remainingAttempts: (MAX_RELAY_FAILURES - failures) as 1 | 2,
          reason,
        };
      }
      attempt.closed = true;
      finishListener(attempt);
      const terminal = refused(
        input.attemptId,
        attempt.descriptorId,
        reason === "state-mismatch" ? "state-mismatch" : "exchange-refused",
      );
      publish(input.attemptId, terminal);
      return terminal;
    };
    const rawUrl = input.callbackUrl;
    if (
      rawUrl.length === 0 ||
      rawUrl.length > MAX_RELAY_CALLBACK_CHARS ||
      hasForbiddenCallbackChar(rawUrl)
    ) {
      return failCheck("invalid-callback");
    }
    let parsed: URL;
    let expected: URL;
    try {
      parsed = new URL(rawUrl);
      expected = new URL(session.redirectUri);
    } catch {
      return failCheck("invalid-callback");
    }
    if (
      parsed.protocol !== expected.protocol ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.hash !== "" ||
      parsed.hostname !== expected.hostname ||
      parsed.port !== expected.port ||
      parsed.pathname !== expected.pathname ||
      parsed.search.length === 0 ||
      parsed.search.length > 4_096
    ) {
      return failCheck("invalid-callback");
    }
    const params = new URLSearchParams(parsed.search);
    const states = params.getAll("state");
    if (states.length !== 1 || !statesEqual(session.state, states[0] ?? "")) {
      return failCheck("state-mismatch");
    }
    if (hasInvalidIssuerParam(session.descriptor, params)) {
      return failCheck("issuer-mismatch");
    }
    const hasError = params.get("error") !== null;
    const code = params.get("code") ?? "";
    if (!hasError && !CODE_PATTERN.test(code)) {
      return failCheck("invalid-callback");
    }
    if (attempt.closed) return { kind: "sign-in-settled" };
    attempt.closed = true;
    const accepted = await acceptValidatedCallback(session, params);
    finishListener(attempt);
    return accepted.state;
  };

  const beginDevice = async (
    descriptor: HostOAuthDescriptor,
    actorId: string,
  ): Promise<HostOAuthBeginResult> => {
    const directoryBinding = descriptorDirectoryBinding(descriptor);
    if (directoryBinding !== undefined) {
      // Only a tenant of the closed directory signs in with a device code; an
      // organization's own issuer signs in on the loopback redirect alone.
      const directory = directoryContext(directoryBinding);
      if (!("tenantId" in directoryBinding) || directory === undefined) {
        return { kind: "refused", reason: "invalid" };
      }
      return beginDirectoryDevice(descriptor, directory, directoryBinding);
    }
    const deviceEndpoint = descriptor.deviceAuthorizationEndpoint;
    const tokenEndpoint = descriptor.tokenEndpoint;
    if (deviceEndpoint === undefined || tokenEndpoint === undefined) {
      return { kind: "refused", reason: "invalid" };
    }
    const form: Record<string, string> = {
      client_id: descriptor.clientId ?? "",
      ...(descriptor.scopes.length === 0 ? {} : { scope: descriptor.scopes.join(" ") }),
      ...(descriptor.resource === undefined ? {} : { resource: descriptor.resource }),
    };
    const extraHeaders: Record<string, string> = {};
    if (descriptor.clientAuthentication !== undefined) {
      if (
        descriptor.clientAuthentication.tokenEndpoint !== tokenEndpoint ||
        !sameOrigin(deviceEndpoint, tokenEndpoint)
      ) {
        return { kind: "refused", reason: "exchange-refused" };
      }
      const secret = await options.resolveClientSecret?.(descriptor.clientAuthentication.secretRef);
      if (secret === undefined || secret.length === 0 || secret.length > MAX_TOKEN_CHARS) {
        return { kind: "refused", reason: "unavailable" };
      }
      if (descriptor.clientAuthentication.method === "client_secret_post") {
        form.client_secret = secret;
      } else {
        const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
        extraHeaders.authorization = `Basic ${Buffer.from(`${encode(descriptor.clientId ?? "")}:${encode(secret)}`).toString("base64")}`;
        delete form.client_id;
      }
    }
    const issued = await postForm(fetchImpl, deviceEndpoint, form, extraHeaders);
    if (issued.kind !== "json") return { kind: "refused", reason: "unavailable" };
    const deviceCode = stringField(issued.value, "device_code");
    const userCode = stringField(issued.value, "user_code");
    const verificationUri = stringField(issued.value, "verification_uri");
    const verificationUriCompleteRaw = issued.value.verification_uri_complete;
    const verificationUriComplete =
      verificationUriCompleteRaw === undefined
        ? undefined
        : typeof verificationUriCompleteRaw === "string"
          ? verificationUriCompleteRaw
          : null;
    const expiresIn = numberField(issued.value, "expires_in") ?? 300;
    const interval = numberField(issued.value, "interval") ?? DEFAULT_DEVICE_INTERVAL_MS / 1_000;
    const mcpDevice = descriptor.dialect === MCP_DIALECT;
    const allowedVerificationHosts = mcpDevice
      ? new Set(
          descriptor.verificationHosts ?? [
            new URL(deviceEndpoint).host,
            new URL(tokenEndpoint).host,
          ],
        )
      : undefined;
    const verificationAllowed = (uri: string): boolean => {
      if (uri.length === 0 || uri.length > 2_048) return false;
      if (!mcpDevice) return allowedEndpoint(uri);
      try {
        const parsed = new URL(uri);
        return (
          parsed.protocol === "https:" &&
          parsed.username === "" &&
          parsed.password === "" &&
          allowedVerificationHosts !== undefined &&
          allowedVerificationHosts.has(parsed.host)
        );
      } catch {
        return false;
      }
    };
    if (
      deviceCode === undefined ||
      userCode === undefined ||
      !USER_CODE_PATTERN.test(userCode) ||
      verificationUri === undefined ||
      !verificationAllowed(verificationUri) ||
      verificationUriComplete === null ||
      (verificationUriComplete !== undefined && !verificationAllowed(verificationUriComplete))
    ) {
      return { kind: "refused", reason: "exchange-refused" };
    }
    const attemptId = randomUUID();
    const boundedExpiresIn = Math.min(
      Math.max(1, Math.floor(expiresIn)),
      DIRECTORY_DEVICE_MAX_SECONDS,
    );
    const expiresAt = now() + boundedExpiresIn * 1_000;
    const awaiting: Extract<HostOAuthPublicState, { readonly kind: "awaiting-consent" }> = {
      kind: "awaiting-consent",
      attemptId,
      descriptorId: descriptor.descriptorId,
      flow: "device-code",
      verificationUri,
      ...(verificationUriComplete === undefined ? {} : { verificationUriComplete }),
      userCode,
      expiresAt: new Date(expiresAt).toISOString(),
    };
    const attempt: Attempt = {
      descriptorId: descriptor.descriptorId,
      ...(isMcpDialect(descriptor.dialect) ? { cancelActorId: actorId } : {}),
      closed: false,
      listeners: [],
      timer: undefined,
      status: awaiting,
      expiresAt,
    };
    track(attemptId, attempt);
    void pollDevice({
      attempt,
      attemptId,
      descriptor,
      tokenEndpoint,
      deviceCode,
      expiresAt,
      intervalMs: Math.max(1, interval) * 1_000,
    });
    return awaiting;
  };

  /**
   * A directory device-code sign-in, for a host without the desktop app. No
   * listener opens: the person enters the code on another device, at a page
   * from the closed list, and the broker polls the tenant's token endpoint.
   */
  const beginDirectoryDevice = async (
    descriptor: HostOAuthDescriptor,
    directory: DirectoryContext,
    binding: HostOAuthTenantBinding,
  ): Promise<HostOAuthBeginResult> => {
    const issued = await requestDirectoryDeviceCode({ fetch: fetchImpl, binding });
    if (issued.kind === "refused") return issued;
    const { code } = issued;
    const attemptId = randomUUID();
    const expiresAt = now() + code.expiresInSeconds * 1_000;
    const awaiting: Extract<HostOAuthPublicState, { readonly kind: "awaiting-consent" }> = {
      kind: "awaiting-consent",
      attemptId,
      descriptorId: descriptor.descriptorId,
      flow: "device-code",
      verificationUri: code.verificationUri,
      userCode: code.userCode,
      expiresAt: new Date(expiresAt).toISOString(),
    };
    const attempt: Attempt = {
      descriptorId: descriptor.descriptorId,
      closed: false,
      listeners: [],
      timer: undefined,
      status: awaiting,
      expiresAt,
    };
    track(attemptId, attempt);
    void pollDevice({
      attempt,
      attemptId,
      descriptor,
      tokenEndpoint: directory.authority.tokenEndpoint,
      deviceCode: code.deviceCode,
      expiresAt,
      intervalMs: code.intervalSeconds * 1_000,
      directory,
    });
    return awaiting;
  };

  /** One poll of a standard device-code sign-in, read the way RFC 8628 words it. */
  const pollStandardDevice = async (session: {
    readonly descriptor: HostOAuthDescriptor;
    readonly tokenEndpoint: string;
    readonly deviceCode: string;
  }): Promise<DevicePoll> => {
    const polled = await requestTokens({
      ...(session.descriptor.clientAuthentication === undefined
        ? {}
        : { clientAuthentication: session.descriptor.clientAuthentication }),
      ...(options.resolveClientSecret === undefined
        ? {}
        : { resolveClientSecret: options.resolveClientSecret }),
      fetch: fetchImpl,
      now,
      endpoint: session.tokenEndpoint,
      form: {
        grant_type: DEVICE_GRANT,
        device_code: session.deviceCode,
        client_id: session.descriptor.clientId ?? "",
        ...(session.descriptor.resource === undefined
          ? {}
          : { resource: session.descriptor.resource }),
      },
      clientId: session.descriptor.clientId ?? "",
      tokenEndpoint: session.tokenEndpoint,
      previousRefresh: undefined,
      generation: 0,
      codeExchange: true,
      ...(session.descriptor.resource === undefined
        ? {}
        : { resource: session.descriptor.resource }),
      ...(session.descriptor.dialect === MCP_DIALECT ? { refreshTokenOptional: true } : {}),
    });
    if (polled.kind === "pending" || polled.kind === "tokens") return polled;
    // No answer, a 429, or a 5xx: the code may still be entered.
    if (polled.kind === "transient" || polled.reason === "unavailable") {
      return { kind: "transient" };
    }
    return {
      kind: "refused",
      reason: polled.reason === "verifier-mismatch" ? "timeout" : polled.reason,
    };
  };

  const pollDevice = async (session: {
    readonly attempt: Attempt;
    readonly attemptId: string;
    readonly descriptor: HostOAuthDescriptor;
    readonly tokenEndpoint: string;
    readonly deviceCode: string;
    readonly expiresAt: number;
    intervalMs: number;
    readonly directory?: DirectoryContext;
  }) => {
    // Consecutive polls the issuer could not answer. A code that runs out
    // while the issuer is still failing reads `unavailable`, not `timeout`:
    // the person may never have been able to enter it.
    let transientPolls = 0;
    const expire = () => {
      session.attempt.closed = true;
      publish(
        session.attemptId,
        refused(
          session.attemptId,
          session.descriptor.descriptorId,
          transientPolls > 0 ? "unavailable" : "timeout",
        ),
      );
    };
    while (!closed && !session.attempt.closed) {
      if (now() >= session.expiresAt) return expire();
      await sleep(
        transientPolls === 0
          ? session.intervalMs
          : Math.min(session.intervalMs * 2 ** transientPolls, TRANSIENT_POLL_MAX_MS),
      );
      if (closed || session.attempt.closed) return;
      if (now() >= session.expiresAt) return expire();
      const polled =
        session.directory === undefined
          ? await pollStandardDevice(session)
          : await pollDirectoryDevice({
              fetch: fetchImpl,
              now,
              directory: session.directory,
              deviceCode: session.deviceCode,
            });
      if (polled.kind === "transient") {
        transientPolls += 1;
        continue;
      }
      transientPolls = 0;
      if (polled.kind === "pending") {
        if (polled.slowDown) session.intervalMs += SLOW_DOWN_MS;
        continue;
      }
      if (session.attempt.cancelRequested) return;
      session.attempt.closed = true;
      if (polled.kind === "tokens") {
        const credentialRef = randomUUID();
        session.attempt.issuedCredentialRef = credentialRef;
        try {
          session.attempt.grantWrite = options.store.set(
            credentialRef,
            JSON.stringify(polled.grant),
          );
          await session.attempt.grantWrite;
          if (session.attempt.cancelRequested) {
            await cleanupCancelledGrant(session.attempt);
            return;
          }
          publish(session.attemptId, {
            kind: "signed-in",
            attemptId: session.attemptId,
            descriptorId: session.descriptor.descriptorId,
            credentialRef,
            // Only the directory dialect's grant keeps a label, from the
            // identity token it validated.
            ...(polled.grant.dialect === DIRECTORY_DIALECT &&
            polled.grant.accountLabel !== undefined
              ? { accountLabel: polled.grant.accountLabel }
              : {}),
          });
        } catch {
          publish(
            session.attemptId,
            refused(session.attemptId, session.descriptor.descriptorId, "unavailable"),
          );
        }
        return;
      }
      publish(
        session.attemptId,
        refused(session.attemptId, session.descriptor.descriptorId, polled.reason),
      );
      return;
    }
  };

  const refreshOnce = async (credentialRef: string): Promise<HostOAuthRefreshResult> => {
    if (!UUID_PATTERN.test(credentialRef)) return { kind: "unavailable" };
    let current: StoredGrant;
    try {
      current = decodeGrant(await options.store.resolve(credentialRef));
    } catch (error) {
      if (error instanceof UnsupportedGoogleMcpGrant)
        return { kind: "sign-in-again", reason: "permission-mismatch" };
      if (error instanceof CredentialStoreFailure && error.category === "missing") {
        return { kind: "sign-in-again", reason: "expired" };
      }
      return { kind: "unavailable" };
    }
    const generation = current.generation;
    // A dialect grant whose credential never rotates (an OpenRouter key)
    // needs no token exchange: while the grant is stored, it is valid.
    if (current.dialect === OPENROUTER_DIALECT) return { kind: "refreshed" };
    // A grant issued without a refresh token lasts exactly as long as its
    // access token; when that passes, the person signs in again.
    if (current.refreshToken === undefined) {
      if (current.expiresAt === undefined || current.expiresAt > now())
        return { kind: "refreshed" };
      try {
        await options.store.delete(credentialRef);
      } catch {
        return { kind: "unavailable" };
      }
      return { kind: "sign-in-again", reason: "expired" };
    }
    const refreshToken = current.refreshToken;
    if (isBoundGrant(current)) {
      const binding = grantDirectoryBinding(current);
      const directory =
        binding === undefined
          ? undefined
          : directoryContext(
              binding,
              current.issuer === undefined || current.jwksUrl === undefined
                ? undefined
                : {
                    issuer: current.issuer,
                    tokenEndpoint: current.tokenEndpoint,
                    jwksUrl: current.jwksUrl,
                  },
            );
      if (directory === undefined || current.subject === undefined) return { kind: "unavailable" };
      const exchanged = await refreshDirectoryGrant({
        fetch: fetchImpl,
        now,
        directory,
        refreshToken,
        generation,
        subject: current.subject,
        accountLabel: current.accountLabel,
      });
      if (exchanged.kind === "transient" || exchanged.kind === "pending") {
        return { kind: "transient" };
      }
      if (exchanged.kind === "refused") {
        const reason = exchanged.signInAgain ?? refreshRefusal(exchanged.reason, exchanged.error);
        // The grant is kept, not dropped: a later refresh can pass once the
        // person has met the directory's prompt elsewhere. Signing in again
        // creates a new grant, and the server forgets this one then.
        if (reason === "interaction-required") return { kind: "sign-in-again", reason };
        try {
          await options.store.delete(credentialRef);
        } catch {
          return { kind: "unavailable" };
        }
        return { kind: "sign-in-again", reason };
      }
      try {
        const latest = decodeGrant(await options.store.resolve(credentialRef));
        if (latest.generation !== generation) return { kind: "refreshed" };
        await options.store.set(credentialRef, JSON.stringify(exchanged.grant));
        return { kind: "refreshed" };
      } catch {
        return { kind: "unavailable" };
      }
    }
    // The ChatGPT plan dialect refreshes with the issued client id and the
    // resource, and stores the rotating replacement refresh token. A new
    // identity token is checked without a nonce: refresh does not send one,
    // and inventing one would reject the issuer's token and delete the grant.
    if (current.dialect === CHATGPT_PLAN_DIALECT) {
      const exchanged = await refreshChatGptPlanGrant({
        fetch: fetchImpl,
        now,
        tokenEndpoint: current.tokenEndpoint,
        issuedClientId: current.clientId,
        extAgentHostId: current.extAgentHostId ?? "",
        jwks: siwcJwks,
        issuer: siwcIssuer,
        refreshToken,
        generation,
        ...(current.idToken === undefined ? {} : { priorIdToken: current.idToken }),
        ...(current.subject === undefined ? {} : { priorSubject: current.subject }),
        ...(current.email === undefined ? {} : { priorEmail: current.email }),
        ...(current.planUsageEnabled === undefined
          ? {}
          : { priorPlanUsageEnabled: current.planUsageEnabled }),
      });
      if (exchanged.kind === "transient") return { kind: "transient" };
      if (exchanged.kind === "pending") return { kind: "transient" };
      if (exchanged.kind === "refused") {
        const reason = refreshRefusal(exchanged.reason, exchanged.error);
        try {
          await options.store.delete(credentialRef);
        } catch {
          return { kind: "unavailable" };
        }
        return { kind: "sign-in-again", reason };
      }
      try {
        const latest = decodeGrant(await options.store.resolve(credentialRef));
        if (latest.generation !== generation) return { kind: "refreshed" };
        await options.store.set(credentialRef, JSON.stringify(exchanged.grant));
        return { kind: "refreshed" };
      } catch {
        return { kind: "unavailable" };
      }
    }
    const googleAccess = googleWorkspaceMcpScopeAccess(current.resource, current.scope);
    const exchanged = await requestTokens({
      fetch: fetchImpl,
      now,
      endpoint: current.tokenEndpoint,
      form: {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: current.clientId,
        ...(current.resource === undefined ? {} : { resource: current.resource }),
      },
      clientId: current.clientId,
      tokenEndpoint: current.tokenEndpoint,
      previousRefresh: refreshToken,
      previousScope: current.scope,
      ...(current.mcpAccount === undefined ? {} : { previousMcpAccount: current.mcpAccount }),
      generation,
      codeExchange: false,
      ...(current.resource === undefined ? {} : { resource: current.resource }),
      ...(googleAccess === undefined ? {} : { googleAccess }),
      ...(current.dialect === SLACK_MCP_DIALECT || current.dialect === GITHUB_MCP_DIALECT
        ? { tokenDialect: current.dialect }
        : {}),
      ...(current.mcpTransportUrl === undefined
        ? {}
        : { mcpTransportUrl: current.mcpTransportUrl }),
      ...(current.mcpIssuer === undefined ? {} : { mcpIssuer: current.mcpIssuer }),
      ...(current.mcpPermissionProfile === undefined
        ? {}
        : { mcpPermissionProfile: current.mcpPermissionProfile }),
      ...(current.clientAuthentication === undefined
        ? {}
        : { clientAuthentication: current.clientAuthentication }),
      ...(options.resolveClientSecret === undefined
        ? {}
        : { resolveClientSecret: options.resolveClientSecret }),
    });
    if (exchanged.kind === "transient") return { kind: "transient" };
    if (exchanged.kind === "pending") return { kind: "transient" };
    if (exchanged.kind === "refused") {
      const reason =
        (current.dialect === SLACK_MCP_DIALECT || current.dialect === GITHUB_MCP_DIALECT) &&
        exchanged.signInAgain !== undefined
          ? exchanged.signInAgain
          : refreshRefusal(exchanged.reason, exchanged.error);
      try {
        await options.store.delete(credentialRef);
      } catch {
        return { kind: "unavailable" };
      }
      return { kind: "sign-in-again", reason };
    }
    try {
      const latest = decodeGrant(await options.store.resolve(credentialRef));
      if (latest.generation !== generation) return { kind: "refreshed" };
      await options.store.set(credentialRef, JSON.stringify(exchanged.grant));
      return { kind: "refreshed" };
    } catch {
      return { kind: "unavailable" };
    }
  };

  const retireMcpGrant = async (credentialRef: string): Promise<HostOAuthRevokeResult> => {
    // No deletion can precede a refresh's already-issued store write.
    retiringMcpGrants.add(credentialRef);
    try {
      await inflightRefresh.get(credentialRef);
      await options.store.delete(credentialRef);
      retiringMcpGrants.delete(credentialRef);
      return { kind: "revoked" };
    } catch (error) {
      if (error instanceof CredentialStoreFailure && error.category === "missing") {
        retiringMcpGrants.delete(credentialRef);
        return { kind: "revoked" };
      }
      // Keep this exact owner unusable until an explicit cleanup retry succeeds.
      return { kind: "unavailable" };
    }
  };

  const refresh = (credentialRef: string): Promise<HostOAuthRefreshResult> => {
    if (retiringMcpGrants.has(credentialRef)) return Promise.resolve({ kind: "unavailable" });
    const existing = inflightRefresh.get(credentialRef);
    if (existing !== undefined) return existing;
    const run = refreshOnce(credentialRef).finally(() => {
      inflightRefresh.delete(credentialRef);
    });
    inflightRefresh.set(credentialRef, run);
    return run;
  };
  const githubActionsSource = async (
    raw: GithubActionsSourceRead,
  ): Promise<GithubActionsSourceResult> => {
    const request = decodeGithubActionsSourceRead(raw);
    if (request === undefined) return { kind: "refused", reason: "invalid-request" };
    const controller = new AbortController();
    sourceReads.add(controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const available = () =>
      !closed && !controller.signal.aborted && !retiringMcpGrants.has(request.credentialRef);
    const admits = (grant: StoredGrant) =>
      available() &&
      grant.dialect === GITHUB_MCP_DIALECT &&
      grant.mcpPermissionProfile === GITHUB_MCP_REPOSITORY_PROFILE &&
      isGithubMcpGrantBinding(grant) &&
      grant.clientId === request.clientId &&
      grant.clientAuthentication?.secretRef === request.secretRef &&
      grant.mcpAccount?.userId === request.accountId;
    const perform = async (): Promise<GithubActionsSourceResult> => {
      try {
        if (!available()) return { kind: "refused", reason: "connection-unavailable" };
        let grant = decodeGrant(await options.store.resolve(request.credentialRef));
        if (!admits(grant)) return { kind: "refused", reason: "connection-unavailable" };
        if (grant.expiresAt === undefined || grant.expiresAt <= now()) {
          if ((await refresh(request.credentialRef)).kind !== "refreshed" || !available())
            return { kind: "refused", reason: "connection-unavailable" };
          grant = decodeGrant(await options.store.resolve(request.credentialRef));
          if (!admits(grant) || grant.expiresAt === undefined || grant.expiresAt <= now())
            return { kind: "refused", reason: "connection-unavailable" };
        }
        const captured = grant;
        const current = async () => {
          if (!available()) return false;
          try {
            const latest = decodeGrant(await options.store.resolve(request.credentialRef));
            return (
              admits(latest) &&
              latest.generation === captured.generation &&
              latest.accessToken === captured.accessToken &&
              latest.expiresAt !== undefined &&
              latest.expiresAt > now() &&
              available()
            );
          } catch {
            return false;
          }
        };
        const result = await readGithubActionsSource({
          request,
          accessToken: captured.accessToken,
          fetch: fetchImpl,
          signal: controller.signal,
          current,
          now,
        });
        if (result.kind === "refused" && result.reason === "account-changed" && (await current()))
          await retireMcpGrant(request.credentialRef);
        return result;
      } catch {
        return { kind: "refused", reason: "connection-unavailable" };
      }
    };
    try {
      return await Promise.race([
        perform(),
        new Promise<GithubActionsSourceResult>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve({ kind: "refused", reason: "connection-unavailable" });
          }, 20_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      controller.abort();
      sourceReads.delete(controller);
    }
  };

  return Object.freeze({
    begin,
    cancel,
    relay,
    status: (attemptId: string): HostOAuthPublicState => {
      const attempt = attempts.get(attemptId);
      return attempt === undefined ? { kind: "unknown" } : attempt.status;
    },
    refresh,
    githubActionsSource,
    access: async (
      credentialRef: string,
      binding?: HostOAuthDirectoryBinding,
    ): Promise<HostOAuthAccessResult> => {
      if (!UUID_PATTERN.test(credentialRef) || retiringMcpGrants.has(credentialRef))
        return { kind: "unavailable" };
      try {
        const grant = decodeGrant(await options.store.resolve(credentialRef));
        if (retiringMcpGrants.has(credentialRef)) return { kind: "unavailable" };
        if (!grantAdmitsBinding(grant, binding)) return { kind: "binding-mismatch" };
        return {
          kind: "granted",
          accessToken: grant.accessToken,
          tokenType: grant.tokenType,
          ...(grant.resource !== undefined && googleWorkspaceMcpScopes(grant.resource) !== undefined
            ? {
                googleMcp: {
                  resource: grant.resource,
                  clientId: grant.clientId,
                  scope: grant.scope,
                },
              }
            : {}),
          ...(grant.mcpAccount === undefined ? {} : { mcpAccount: grant.mcpAccount }),
          ...(grant.mcpPermissionProfile === undefined
            ? {}
            : { mcpPermissionProfile: grant.mcpPermissionProfile }),
          ...(grant.expiresAt === undefined
            ? {}
            : { expiresAt: new Date(grant.expiresAt).toISOString() }),
          ...(grant.planUsageEnabled === undefined
            ? {}
            : { subscriptionUsageGranted: grant.planUsageEnabled }),
          ...(binding === undefined && grant.scope !== undefined && grant.scope.trim().length > 0
            ? {
                grantedScopes: grant.scope
                  .trim()
                  .split(/\s+/)
                  .filter((entry) => entry.length > 0),
              }
            : {}),
        };
      } catch (error) {
        if (error instanceof UnsupportedGoogleMcpGrant)
          return { kind: "sign-in-again", reason: "permission-mismatch" };
        if (error instanceof CredentialStoreFailure && error.category === "missing") {
          return { kind: "sign-in-again", reason: "expired" };
        }
        return { kind: "unavailable" };
      }
    },
    revoke: async (credentialRef: string): Promise<HostOAuthRevokeResult> => {
      if (!UUID_PATTERN.test(credentialRef)) return { kind: "unavailable" };
      if (retiringMcpGrants.has(credentialRef)) return retireMcpGrant(credentialRef);
      let grant: StoredGrant;
      try {
        grant = decodeGrant(await options.store.resolve(credentialRef));
      } catch (error) {
        if (error instanceof UnsupportedGoogleMcpGrant) return retireMcpGrant(credentialRef);
        if (error instanceof CredentialStoreFailure && error.category === "missing") {
          return inflightRefresh.has(credentialRef) ? { kind: "unavailable" } : { kind: "revoked" };
        }
        return { kind: "unavailable" };
      }
      if (isMcpDialect(grant.dialect)) return retireMcpGrant(credentialRef);
      // Only the ChatGPT plan dialect has a revocation endpoint: the refresh
      // token is revoked at the issuer's discovery revocation_endpoint before
      // the local grant is dropped. Other dialects have nothing to revoke.
      if (grant.dialect === CHATGPT_PLAN_DIALECT && grant.refreshToken !== undefined) {
        const revoked = await revokeSiwcRefreshToken({
          fetch: fetchImpl,
          issuer: siwcIssuer,
          clientId: grant.clientId,
          refreshToken: grant.refreshToken,
        });
        if (!revoked) return { kind: "not-revoked" };
      }
      try {
        await options.store.delete(credentialRef);
      } catch {
        return { kind: "unavailable" };
      }
      return { kind: "revoked" };
    },
    close: async () => {
      closed = true;
      for (const controller of sourceReads) controller.abort();
      const cleanups: Promise<boolean>[] = [];
      for (const attempt of attempts.values()) {
        attempt.closed = true;
        // A completed grant may already belong to the host; ordinary close preserves it.
        if (attempt.cancelActorId !== undefined && attempt.status.kind === "awaiting-consent") {
          attempt.cancelRequested = true;
          cleanups.push(waitForCancelledCleanup(attempt));
        }
        finishListener(attempt);
      }
      if ((await Promise.all(cleanups)).some((cleaned) => !cleaned))
        throw new CredentialStoreFailure("unavailable");
    },
  });
}

export async function handleHostOAuthBrokerRoute(
  pathname: string,
  request: Request,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  const decoded = await readObject(request);
  if (decoded.kind === "too-large") return Response.json({ error: "too-large" }, { status: 413 });
  if (decoded.kind === "invalid")
    return Response.json({ error: "invalid-request" }, { status: 400 });
  if (pathname === "/v1/oauth/github-actions-source") {
    const input = decodeGithubActionsSourceRead(decoded.value);
    return input === undefined
      ? Response.json({ error: "invalid-request" }, { status: 400 })
      : Response.json(await runtime.githubActionsSource(input));
  }
  if (pathname === "/v1/oauth/begin") return beginRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/cancel") return cancelRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/relay") return relayRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/status") return statusRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/refresh") return refreshRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/access") return accessRoute(decoded.value, runtime);
  if (pathname === "/v1/oauth/revoke") return revokeRoute(decoded.value, runtime);
  return Response.json({ error: "not-found" }, { status: 404 });
}

async function beginRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  const descriptor = value.descriptor;
  const actorId = value.actorId;
  const termsAcknowledgedAt = value.termsAcknowledgedAt;
  const credentialRef = value.credentialRef;
  const relayable = value.relayable;
  if (
    !isRecord(descriptor) ||
    typeof actorId !== "string" ||
    typeof termsAcknowledgedAt !== "string" ||
    (credentialRef !== undefined &&
      (typeof credentialRef !== "string" || !UUID_PATTERN.test(credentialRef))) ||
    (relayable !== undefined && typeof relayable !== "boolean")
  ) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  const parsed = descriptorFromRecord(descriptor);
  if (parsed === undefined) return Response.json({ error: "invalid-request" }, { status: 400 });
  const started = await runtime.begin({
    descriptor: parsed,
    actorId,
    termsAcknowledgedAt,
    ...(typeof credentialRef === "string" ? { credentialRef } : {}),
    ...(relayable === true ? { relayable: true } : {}),
  });
  return Response.json(publicBegin(started), { headers: { "cache-control": "no-store" } });
}

async function relayRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  if (
    Object.keys(value).length !== 4 ||
    typeof value.attemptId !== "string" ||
    !UUID_PATTERN.test(value.attemptId) ||
    typeof value.actorId !== "string" ||
    !UUID_PATTERN.test(value.actorId) ||
    typeof value.descriptorId !== "string" ||
    typeof value.callbackUrl !== "string" ||
    value.callbackUrl.length === 0 ||
    value.callbackUrl.length > MAX_RELAY_CALLBACK_CHARS
  ) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  const relayed = await runtime.relay({
    attemptId: value.attemptId,
    actorId: value.actorId,
    descriptorId: value.descriptorId,
    callbackUrl: value.callbackUrl,
  });
  const body =
    relayed.kind === "signed-in" || relayed.kind === "refused" ? publicStatus(relayed) : relayed;
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}

async function cancelRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  if (
    Object.keys(value).length !== 3 ||
    typeof value.attemptId !== "string" ||
    !UUID_PATTERN.test(value.attemptId) ||
    typeof value.actorId !== "string" ||
    !UUID_PATTERN.test(value.actorId) ||
    typeof value.descriptorId !== "string"
  )
    return Response.json({ error: "invalid-request" }, { status: 400 });
  return Response.json(
    await runtime.cancel({
      attemptId: value.attemptId,
      actorId: value.actorId,
      descriptorId: value.descriptorId,
    }),
    { headers: { "cache-control": "no-store" } },
  );
}

function statusRoute(value: Record<string, unknown>, runtime: HostOAuthRuntime): Response {
  const attemptId = value.attemptId;
  if (typeof attemptId !== "string" || !UUID_PATTERN.test(attemptId)) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  return Response.json(publicStatus(runtime.status(attemptId)), {
    headers: { "cache-control": "no-store" },
  });
}

async function refreshRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  const credentialRef = value.credentialRef;
  if (typeof credentialRef !== "string" || !UUID_PATTERN.test(credentialRef)) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  return Response.json(await runtime.refresh(credentialRef), {
    headers: { "cache-control": "no-store" },
  });
}

async function accessRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  const credentialRef = value.credentialRef;
  if (typeof credentialRef !== "string" || !UUID_PATTERN.test(credentialRef)) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  const binding = value.binding === undefined ? undefined : bindingFromRecord(value.binding);
  if (value.binding !== undefined && binding === undefined) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  const granted = await runtime.access(credentialRef, binding);
  if (granted.kind !== "granted") {
    return Response.json(granted, { headers: { "cache-control": "no-store" } });
  }
  return Response.json(
    {
      kind: "granted",
      accessToken: granted.accessToken,
      tokenType: granted.tokenType,
      ...(granted.googleMcp === undefined ? {} : { googleMcp: granted.googleMcp }),
      ...(granted.mcpAccount === undefined ? {} : { mcpAccount: granted.mcpAccount }),
      ...(granted.mcpPermissionProfile === undefined
        ? {}
        : { mcpPermissionProfile: granted.mcpPermissionProfile }),
      ...(granted.expiresAt === undefined ? {} : { expiresAt: granted.expiresAt }),
      ...(granted.subscriptionUsageGranted === undefined
        ? {}
        : { subscriptionUsageGranted: granted.subscriptionUsageGranted }),
      ...(granted.grantedScopes === undefined ? {} : { grantedScopes: granted.grantedScopes }),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

const TENANT_BINDING_KEYS: ReadonlySet<string> = new Set([
  "tenantId",
  "clientId",
  "audience",
  "endpointOrigin",
]);
const ISSUER_BINDING_KEYS: ReadonlySet<string> = new Set([
  "issuer",
  "clientId",
  "scope",
  "endpointOrigin",
]);

/**
 * Exactly one kind's four binding fields, each a bounded string; anything
 * else, including a mix of a tenant's and an issuer's, is malformed.
 */
function bindingFromRecord(value: unknown): HostOAuthDirectoryBinding | undefined {
  if (!isRecord(value)) return undefined;
  const keys = Object.keys(value);
  const fields = Object.values(value);
  if (
    keys.length !== 4 ||
    !fields.every((field): field is string => typeof field === "string" && field.length <= 256)
  ) {
    return undefined;
  }
  const { tenantId, issuer, clientId, audience, scope, endpointOrigin } = value;
  if (typeof clientId !== "string" || typeof endpointOrigin !== "string") return undefined;
  if (keys.every((key) => TENANT_BINDING_KEYS.has(key))) {
    if (typeof tenantId !== "string" || typeof audience !== "string") return undefined;
    return { tenantId, clientId, audience, endpointOrigin };
  }
  if (keys.every((key) => ISSUER_BINDING_KEYS.has(key))) {
    if (typeof issuer !== "string" || typeof scope !== "string") return undefined;
    return { issuer, clientId, scope, endpointOrigin };
  }
  return undefined;
}

async function revokeRoute(
  value: Record<string, unknown>,
  runtime: HostOAuthRuntime,
): Promise<Response> {
  const credentialRef = value.credentialRef;
  if (typeof credentialRef !== "string" || !UUID_PATTERN.test(credentialRef)) {
    return Response.json({ error: "invalid-request" }, { status: 400 });
  }
  return Response.json(await runtime.revoke(credentialRef), {
    headers: { "cache-control": "no-store" },
  });
}

function publicBegin(started: HostOAuthBeginResult): HostOAuthBeginResult {
  if (started.kind === "refused") return { kind: "refused", reason: started.reason };
  return publicStatus(started) as HostOAuthBeginResult;
}

function publicStatus(status: HostOAuthPublicState): HostOAuthPublicState {
  if (status.kind === "unknown") return { kind: "unknown" };
  if (status.kind === "refused") {
    return {
      kind: "refused",
      attemptId: status.attemptId,
      descriptorId: status.descriptorId,
      reason: status.reason,
    };
  }
  if (status.kind === "signed-in") {
    return {
      kind: "signed-in",
      attemptId: status.attemptId,
      descriptorId: status.descriptorId,
      credentialRef: status.credentialRef,
      ...(status.accountLabel === undefined ? {} : { accountLabel: status.accountLabel }),
    };
  }
  if (status.flow === "device-code") {
    return {
      kind: "awaiting-consent",
      attemptId: status.attemptId,
      descriptorId: status.descriptorId,
      flow: "device-code",
      verificationUri: status.verificationUri,
      ...(status.verificationUriComplete === undefined
        ? {}
        : { verificationUriComplete: status.verificationUriComplete }),
      userCode: status.userCode,
      expiresAt: status.expiresAt,
    };
  }
  return {
    kind: "awaiting-consent",
    attemptId: status.attemptId,
    descriptorId: status.descriptorId,
    flow: "authorization-code-pkce",
    authorizationUrl: status.authorizationUrl,
    expiresAt: status.expiresAt,
  };
}

type TokenRequestResult =
  | { readonly kind: "tokens"; readonly grant: StoredGrant }
  | {
      readonly kind: "refused";
      readonly reason:
        | "verifier-mismatch"
        | "exchange-refused"
        | "unavailable"
        | "denied"
        | "timeout";
      readonly error?: string;
      /** Directory dialect: the sign-in-again reason its own error codes name. */
      readonly signInAgain?: HostOAuthSignInAgainReason;
    }
  | { readonly kind: "transient" }
  | { readonly kind: "pending"; readonly slowDown: boolean };

async function requestTokens(input: {
  readonly clientAuthentication?: McpOAuthClientAuthentication;
  readonly resolveClientSecret?: (secretRef: string) => Promise<string>;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly endpoint: string;
  readonly form: Readonly<Record<string, string>>;
  readonly clientId: string;
  readonly tokenEndpoint: string;
  readonly previousRefresh: string | undefined;
  readonly previousScope?: string;
  readonly previousMcpAccount?: McpOAuthAccount;
  readonly generation: number;
  readonly codeExchange: boolean;
  /** MCP authorization dialect: kept on the grant so a refresh names it again. */
  readonly resource?: string;
  readonly googleAccess?: GoogleWorkspaceAccess;
  readonly mcpTransportUrl?: string;
  readonly mcpIssuer?: string;
  readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
  /** MCP authorization dialect: an issuer may grant an access token alone. */
  readonly refreshTokenOptional?: boolean;
  readonly tokenDialect?: typeof SLACK_MCP_DIALECT | typeof GITHUB_MCP_DIALECT;
  /**
   * Directory and issuer refresh: read the refusal's error code the way that
   * dialect documents it, never its description.
   */
  readonly refreshErrors?: (
    error: string,
    body: Readonly<Record<string, unknown>>,
  ) => TokenRequestResult;
}): Promise<TokenRequestResult> {
  const expectedGoogleScopes = googleWorkspaceMcpScopes(input.resource, input.googleAccess);
  const google = expectedGoogleScopes !== undefined;
  if (google && !isGoogleWorkspaceMcpGrantBinding(input))
    return { kind: "refused", reason: "exchange-refused" };
  if (input.tokenDialect === SLACK_MCP_DIALECT && !isSlackMcpUserGrantBinding(input))
    return { kind: "refused", reason: "exchange-refused" };
  if (input.tokenDialect === GITHUB_MCP_DIALECT && !isGithubMcpGrantBinding(input))
    return { kind: "refused", reason: "exchange-refused" };
  let response: Response;
  let body: Record<string, unknown> | undefined;
  try {
    const form = new URLSearchParams(input.form);
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (input.tokenDialect === GITHUB_MCP_DIALECT) {
      headers.accept = "application/json";
      headers["user-agent"] = GITHUB_MCP_OAUTH_APP.userAgent;
    }
    if (input.clientAuthentication !== undefined) {
      if (input.clientAuthentication.tokenEndpoint !== input.endpoint)
        return { kind: "refused", reason: "exchange-refused" };
      const secret = await input.resolveClientSecret?.(input.clientAuthentication.secretRef);
      if (secret === undefined || secret.length === 0 || secret.length > MAX_TOKEN_CHARS) {
        return input.codeExchange
          ? { kind: "refused", reason: "unavailable" }
          : { kind: "transient" };
      }
      if (input.clientAuthentication.method === "client_secret_post")
        form.set("client_secret", secret);
      else {
        // RFC 6749 §2.3.1 encodes each component as form data before Basic encoding.
        const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
        headers.authorization = `Basic ${Buffer.from(`${encode(input.clientId)}:${encode(secret)}`).toString("base64")}`;
        form.delete("client_id");
      }
    }
    response = await input.fetch(input.endpoint, {
      method: "POST",
      redirect: "error",
      headers,
      body: form.toString(),
      signal: issuerRequestDeadline(),
    });
    if (response.status === 429 || response.status >= 500) return { kind: "transient" };
    body = await readResponseJson(response);
  } catch {
    // No answer, or one that stopped arriving before its deadline: a device
    // poll reads it as transient and polls again, and a refresh keeps the grant.
    return input.codeExchange ? { kind: "refused", reason: "unavailable" } : { kind: "transient" };
  }
  if (body === undefined) {
    return input.codeExchange
      ? { kind: "refused", reason: "exchange-refused" }
      : { kind: "transient" };
  }
  const error = stringField(body, "error");
  if (error !== undefined) {
    if (input.tokenDialect === SLACK_MCP_DIALECT) {
      if (error === "ratelimited" || error === "service_unavailable") return { kind: "transient" };
      if (
        error === "token_revoked" ||
        error === "invalid_client_id" ||
        error === "bad_client_secret" ||
        error === "bad_redirect_uri"
      )
        return { kind: "refused", reason: "exchange-refused", error };
    }
    // GitHub answers an expired or revoked refresh token with its own code and
    // HTTP 200; retrying never succeeds, so the grant ends and asks for sign-in.
    if (input.tokenDialect === GITHUB_MCP_DIALECT && error === "bad_refresh_token")
      return { kind: "refused", reason: "exchange-refused", error };
    if (input.refreshErrors !== undefined && ERROR_PATTERN.test(error)) {
      return input.refreshErrors(error, body);
    }
    return mapTokenError(error, input.codeExchange);
  }
  if (!response.ok) {
    return input.codeExchange
      ? { kind: "refused", reason: "exchange-refused" }
      : { kind: "transient" };
  }
  const accessToken = stringField(body, "access_token");
  // RFC 6749 §6 lets refresh omit an unchanged scope. Initial consent must
  // report it; a present malformed or widened scope never inherits permission.
  const googleScope =
    google && !input.codeExchange && body.scope === undefined
      ? expectedGoogleScopes.join(" ")
      : (stringField(body, "scope") ?? "");
  if (
    google &&
    (!googleWorkspaceMcpScopeMatches(input.resource, googleScope, input.googleAccess) ||
      stringField(body, "token_type")?.toLowerCase() !== "bearer")
  )
    return { kind: "refused", reason: "exchange-refused" };
  const refreshToken = stringField(body, "refresh_token") ?? input.previousRefresh;
  const reportedTokenType = stringField(body, "token_type");
  if (
    input.tokenDialect === SLACK_MCP_DIALECT &&
    (body.ok !== true ||
      (reportedTokenType !== "user" && reportedTokenType?.toLowerCase() !== "bearer"))
  )
    return { kind: "refused", reason: "exchange-refused" };
  if (
    input.tokenDialect === GITHUB_MCP_DIALECT &&
    (reportedTokenType?.toLowerCase() !== "bearer" ||
      typeof body.expires_in !== "number" ||
      !Number.isSafeInteger(body.expires_in) ||
      body.expires_in <= 0 ||
      !Number.isSafeInteger(input.now() + body.expires_in * 1000) ||
      input.now() + body.expires_in * 1000 > 8_640_000_000_000_000 ||
      stringField(body, "refresh_token") === undefined)
  )
    return { kind: "refused", reason: "exchange-refused" };
  const tokenType =
    input.tokenDialect === SLACK_MCP_DIALECT || input.tokenDialect === GITHUB_MCP_DIALECT
      ? "Bearer"
      : (reportedTokenType ?? "Bearer");
  const expiresIn = numberField(body, "expires_in") ?? 3_600;
  const idToken = stringField(body, "id_token");
  if (
    accessToken === undefined ||
    (refreshToken === undefined && input.refreshTokenOptional !== true) ||
    accessToken.length > MAX_TOKEN_CHARS ||
    (refreshToken !== undefined && refreshToken.length > MAX_TOKEN_CHARS) ||
    (idToken !== undefined && idToken.length > MAX_TOKEN_CHARS)
  ) {
    return { kind: "refused", reason: "exchange-refused" };
  }
  const githubIdentity =
    input.tokenDialect === GITHUB_MCP_DIALECT
      ? await readGithubMcpIdentity(input.fetch, accessToken)
      : undefined;
  if (input.tokenDialect === GITHUB_MCP_DIALECT && githubIdentity === undefined)
    return {
      kind: "refused",
      reason: "exchange-refused",
      ...(input.codeExchange ? {} : { signInAgain: "identity-unavailable" }),
    };
  const reported =
    input.tokenDialect === GITHUB_MCP_DIALECT && githubIdentity !== undefined
      ? githubMcpReportedAccount({
          token: body,
          ...(input.mcpPermissionProfile === undefined
            ? {}
            : { profile: input.mcpPermissionProfile }),
          identity: githubIdentity.body,
          oauthScopes: githubIdentity.oauthScopes,
          ...(input.previousMcpAccount === undefined ? {} : { previous: input.previousMcpAccount }),
        })
      : input.tokenDialect === SLACK_MCP_DIALECT
        ? slackMcpReportedAccount(body, input.previousMcpAccount)
        : { kind: "valid" as const };
  if (reported.kind !== "valid") {
    if (
      reported.kind === "account-changed" ||
      reported.kind === "permission-missing" ||
      reported.kind === "permission-mismatch"
    )
      return {
        kind: "refused",
        reason: input.codeExchange ? "denied" : "exchange-refused",
        ...(input.codeExchange ? {} : { signInAgain: reported.kind }),
      };
    return { kind: "refused", reason: "exchange-refused" };
  }
  return {
    kind: "tokens",
    grant: {
      kind: GRANT_KIND,
      version: 1,
      accessToken,
      ...("account" in reported && reported.account !== undefined
        ? { mcpAccount: reported.account }
        : {}),
      ...(refreshToken === undefined ? {} : { refreshToken }),
      tokenType: tokenType.slice(0, 32),
      expiresAt: input.now() + expiresIn * 1_000,
      scope: (google
        ? googleScope
        : !input.codeExchange && body.scope === undefined
          ? (input.previousScope ?? "")
          : (stringField(body, "scope") ?? "")
      ).slice(0, 512),
      clientId: input.clientId,
      tokenEndpoint: input.tokenEndpoint,
      generation: input.generation + 1,
      ...(idToken === undefined ? {} : { idToken }),
      ...(input.resource === undefined ? {} : { resource: input.resource }),
      ...(google
        ? { dialect: MCP_DIALECT }
        : input.tokenDialect === SLACK_MCP_DIALECT || input.tokenDialect === GITHUB_MCP_DIALECT
          ? { dialect: input.tokenDialect }
          : {}),
      ...(input.mcpTransportUrl === undefined ? {} : { mcpTransportUrl: input.mcpTransportUrl }),
      ...(input.mcpIssuer === undefined ? {} : { mcpIssuer: input.mcpIssuer }),
      ...(input.mcpPermissionProfile === undefined
        ? {}
        : { mcpPermissionProfile: input.mcpPermissionProfile }),
      ...(input.clientAuthentication === undefined
        ? {}
        : { clientAuthentication: input.clientAuthentication }),
    },
  };
}

/** Identity verification is part of this token transaction, never a Settings MCP probe. */
async function readGithubMcpIdentity(
  fetchPort: typeof fetch,
  accessToken: string,
): Promise<
  { readonly body: Record<string, unknown>; readonly oauthScopes: string | null } | undefined
> {
  const signal = issuerRequestDeadline();
  let onAbort: (() => void) | undefined;
  try {
    const request = (async () => {
      const response = await fetchPort(GITHUB_MCP_OAUTH_APP.identityEndpoint, {
        method: "GET",
        redirect: "error",
        signal,
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/vnd.github+json",
          "user-agent": GITHUB_MCP_OAUTH_APP.userAgent,
          "x-github-api-version": GITHUB_MCP_OAUTH_APP.apiVersion,
        },
      });
      if (response.status !== 200) return undefined;
      const body = await readResponseJson(response);
      return body === undefined
        ? undefined
        : { body, oauthScopes: response.headers.get("x-oauth-scopes") };
    })();
    const result = await Promise.race([
      request,
      new Promise<undefined>((resolve) => {
        onAbort = () => resolve(undefined);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) resolve(undefined);
      }),
    ]);
    return signal.aborted ? undefined : result;
  } catch {
    return undefined;
  } finally {
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  }
}

function mapTokenError(error: string, codeExchange: boolean): TokenRequestResult {
  if (!ERROR_PATTERN.test(error)) {
    return codeExchange ? { kind: "refused", reason: "exchange-refused" } : { kind: "transient" };
  }
  if (error === "authorization_pending") return { kind: "pending", slowDown: false };
  if (error === "slow_down") return { kind: "pending", slowDown: true };
  if (error === "access_denied") return { kind: "refused", reason: "denied", error };
  if (error === "expired_token") return { kind: "refused", reason: "timeout", error };
  if (error === "refresh_token_reused")
    return { kind: "refused", reason: "exchange-refused", error };
  // The issuer no longer recognizes the client the grant was issued to (a
  // ChatGPT plan registration that was removed, for example). Retrying can
  // never succeed, so on refresh this ends the grant like a dead refresh
  // token instead of reporting a transient failure forever.
  if (error === "invalid_client") return { kind: "refused", reason: "exchange-refused", error };
  // The ChatGPT plan issuer reports a dead refresh token with its own error
  // codes; every one of them means the grant is gone and the person must
  // sign in again.
  if (
    error === "invalid_grant" ||
    error === "invalid_refresh_token" ||
    error === "token_expired" ||
    error === "refresh_token_expired" ||
    error === "refresh_token_invalidated"
  ) {
    return {
      kind: "refused",
      reason: codeExchange ? "verifier-mismatch" : "exchange-refused",
      error,
    };
  }
  if (codeExchange) return { kind: "refused", reason: "exchange-refused", error };
  return { kind: "transient" };
}

function refreshRefusal(
  reason: "verifier-mismatch" | "exchange-refused" | "unavailable" | "denied" | "timeout",
  error: string | undefined,
): HostOAuthSignInAgainReason {
  if (error === "refresh_token_reused") return "refresh-reused";
  if (error === "expired_token" || error === "token_expired" || reason === "timeout") {
    return "expired";
  }
  // invalid_grant, invalid_refresh_token, refresh_token_expired,
  // refresh_token_invalidated, and invalid_client all mean the grant is gone.
  return "revoked";
}

/** A former generic MCP grant must remain removable without granting access or running refresh. */
class UnsupportedGoogleMcpGrant extends CredentialStoreFailure {}

function decodeGrant(raw: string): StoredGrant {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.kind !== GRANT_KIND || parsed.version !== 1) {
    throw new CredentialStoreFailure("invalid");
  }
  const accessToken = parsed.accessToken;
  const refreshToken = parsed.refreshToken;
  const tokenType = parsed.tokenType;
  const expiresAt = parsed.expiresAt;
  const scope = parsed.scope;
  const clientId = parsed.clientId;
  const tokenEndpoint = parsed.tokenEndpoint;
  const generation = parsed.generation;
  const dialect = parsed.dialect;
  const idToken = parsed.idToken;
  const extAgentHostId = parsed.extAgentHostId;
  const subject = parsed.subject;
  const email = parsed.email;
  const planUsageEnabled = parsed.planUsageEnabled;
  const resource = parsed.resource;
  const clientAuthentication = parseClientAuthentication(parsed.clientAuthentication);
  const mcpTransportUrl = parsed.mcpTransportUrl;
  const mcpIssuer = parsed.mcpIssuer;
  const mcpPermissionProfile = parsed.mcpPermissionProfile;
  if (
    mcpPermissionProfile !== undefined &&
    (dialect !== GITHUB_MCP_DIALECT || mcpPermissionProfile !== GITHUB_MCP_REPOSITORY_PROFILE)
  )
    throw new CredentialStoreFailure("invalid");
  const mcpAccount =
    parsed.mcpAccount === undefined
      ? undefined
      : dialect === GITHUB_MCP_DIALECT
        ? decodeGithubMcpAccount(parsed.mcpAccount, mcpPermissionProfile)
        : decodeSlackMcpAccount(parsed.mcpAccount);
  if (
    (parsed.mcpAccount !== undefined &&
      ((dialect !== SLACK_MCP_DIALECT && dialect !== GITHUB_MCP_DIALECT) ||
        mcpAccount === undefined)) ||
    (dialect === GITHUB_MCP_DIALECT &&
      (mcpAccount?.userId === undefined ||
        typeof expiresAt !== "number" ||
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= 0 ||
        expiresAt > 8_640_000_000_000_000 ||
        typeof refreshToken !== "string" ||
        refreshToken.length === 0 ||
        tokenType !== "Bearer"))
  )
    throw new CredentialStoreFailure("invalid");
  const mcpBinding = {
    mcpPermissionProfile,
    clientId,
    resource,
    tokenEndpoint,
    mcpTransportUrl,
    mcpIssuer,
    clientAuthentication,
  };
  if (
    typeof resource === "string" &&
    isGoogleWorkspaceMcpHost(resource) &&
    (dialect !== MCP_DIALECT ||
      !isGoogleWorkspaceMcpGrantBinding(mcpBinding) ||
      typeof tokenType !== "string" ||
      tokenType.toLowerCase() !== "bearer" ||
      typeof scope !== "string" ||
      googleWorkspaceMcpScopeAccess(resource, scope) === undefined)
  ) {
    if (dialect === undefined || dialect === MCP_DIALECT)
      throw new UnsupportedGoogleMcpGrant("invalid");
    throw new CredentialStoreFailure("invalid");
  }
  if (
    dialect === SLACK_MCP_DIALECT
      ? !isSlackMcpUserGrantBinding(mcpBinding)
      : dialect === GITHUB_MCP_DIALECT
        ? !isGithubMcpGrantBinding(mcpBinding)
        : mcpTransportUrl !== undefined ||
          mcpIssuer !== undefined ||
          resource === SLACK_MCP_USER_OAUTH.resource ||
          tokenEndpoint === SLACK_MCP_USER_OAUTH.tokenEndpoint ||
          resource === GITHUB_MCP_OAUTH_APP.resource ||
          tokenEndpoint === GITHUB_MCP_OAUTH_APP.tokenEndpoint
  )
    throw new CredentialStoreFailure("invalid");
  if (parsed.clientAuthentication !== undefined && clientAuthentication === undefined)
    throw new CredentialStoreFailure("invalid");
  const tenantId = parsed.tenantId;
  const audience = parsed.audience;
  const endpointOrigin = parsed.endpointOrigin;
  const accountLabel = parsed.accountLabel;
  const issuer = parsed.issuer;
  const resourceScope = parsed.resourceScope;
  const jwksUrl = parsed.jwksUrl;
  // A directory or issuer grant without its whole binding and subject cannot
  // be checked at `access` or kept on refresh, so it is unreadable rather
  // than unbound.
  if (
    dialect === DIRECTORY_DIALECT &&
    (typeof tenantId !== "string" ||
      typeof audience !== "string" ||
      typeof endpointOrigin !== "string" ||
      typeof subject !== "string")
  ) {
    throw new CredentialStoreFailure("invalid");
  }
  if (
    dialect === ISSUER_DIALECT &&
    (typeof issuer !== "string" ||
      typeof resourceScope !== "string" ||
      typeof jwksUrl !== "string" ||
      typeof endpointOrigin !== "string" ||
      typeof subject !== "string")
  ) {
    throw new CredentialStoreFailure("invalid");
  }
  if (
    (issuer !== undefined && typeof issuer !== "string") ||
    (resourceScope !== undefined && typeof resourceScope !== "string") ||
    (jwksUrl !== undefined && typeof jwksUrl !== "string") ||
    (tenantId !== undefined && typeof tenantId !== "string") ||
    (audience !== undefined && typeof audience !== "string") ||
    (endpointOrigin !== undefined && typeof endpointOrigin !== "string") ||
    (accountLabel !== undefined && typeof accountLabel !== "string") ||
    (resource !== undefined && typeof resource !== "string") ||
    typeof accessToken !== "string" ||
    (refreshToken !== undefined && typeof refreshToken !== "string") ||
    typeof tokenType !== "string" ||
    (expiresAt !== undefined && typeof expiresAt !== "number") ||
    typeof scope !== "string" ||
    typeof clientId !== "string" ||
    typeof tokenEndpoint !== "string" ||
    typeof generation !== "number" ||
    (dialect !== undefined && typeof dialect !== "string") ||
    (idToken !== undefined && typeof idToken !== "string") ||
    (extAgentHostId !== undefined && typeof extAgentHostId !== "string") ||
    (subject !== undefined && typeof subject !== "string") ||
    (email !== undefined && typeof email !== "string") ||
    (planUsageEnabled !== undefined && typeof planUsageEnabled !== "boolean")
  ) {
    throw new CredentialStoreFailure("invalid");
  }
  return {
    kind: GRANT_KIND,
    version: 1,
    accessToken,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    tokenType,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    scope,
    clientId,
    tokenEndpoint,
    generation,
    ...(resource === undefined ? {} : { resource }),
    ...(typeof mcpTransportUrl === "string" ? { mcpTransportUrl } : {}),
    ...(typeof mcpIssuer === "string" ? { mcpIssuer } : {}),
    ...(mcpPermissionProfile === GITHUB_MCP_REPOSITORY_PROFILE ? { mcpPermissionProfile } : {}),
    ...(mcpAccount === undefined ? {} : { mcpAccount }),
    ...(clientAuthentication === undefined ? {} : { clientAuthentication }),
    ...(dialect === undefined ? {} : { dialect }),
    ...(idToken === undefined ? {} : { idToken }),
    ...(extAgentHostId === undefined ? {} : { extAgentHostId }),
    ...(subject === undefined ? {} : { subject }),
    ...(email === undefined ? {} : { email }),
    ...(planUsageEnabled === undefined ? {} : { planUsageEnabled }),
    ...(tenantId === undefined ? {} : { tenantId }),
    ...(audience === undefined ? {} : { audience }),
    ...(endpointOrigin === undefined ? {} : { endpointOrigin }),
    ...(accountLabel === undefined ? {} : { accountLabel }),
    ...(issuer === undefined ? {} : { issuer }),
    ...(resourceScope === undefined ? {} : { resourceScope }),
    ...(jwksUrl === undefined ? {} : { jwksUrl }),
  };
}

function validateDescriptor(descriptor: HostOAuthDescriptor): HostOAuthDescriptor | undefined {
  if (!safeId(descriptor.descriptorId) || !safeId(descriptor.termsId)) return undefined;
  const dialect = descriptor.dialect;
  if (
    isGoogleWorkspaceMcpHost(descriptor.resource) &&
    (dialect !== MCP_DIALECT || !isGoogleWorkspaceMcpDescriptorBinding(descriptor))
  )
    return undefined;
  if (
    descriptor.mcpPermissionProfile !== undefined &&
    (dialect !== GITHUB_MCP_DIALECT ||
      descriptor.mcpPermissionProfile !== GITHUB_MCP_REPOSITORY_PROFILE)
  )
    return undefined;
  if (
    dialect !== undefined &&
    dialect !== OPENROUTER_DIALECT &&
    dialect !== CHATGPT_PLAN_DIALECT &&
    dialect !== MCP_DIALECT &&
    dialect !== SLACK_MCP_DIALECT &&
    dialect !== GITHUB_MCP_DIALECT &&
    dialect !== DIRECTORY_DIALECT &&
    dialect !== ISSUER_DIALECT
  ) {
    return undefined;
  }
  if (
    descriptor.clientAuthentication !== undefined &&
    (!isMcpDialect(dialect) ||
      parseClientAuthentication(descriptor.clientAuthentication) === undefined ||
      descriptor.clientAuthentication.tokenEndpoint !== descriptor.tokenEndpoint)
  )
    return undefined;
  if (
    dialect === SLACK_MCP_DIALECT
      ? !isSlackMcpUserDescriptorBinding(descriptor)
      : dialect === GITHUB_MCP_DIALECT
        ? !isGithubMcpDescriptorBinding(descriptor)
        : descriptor.redirectHostname !== undefined ||
          descriptor.mcpTransportUrl !== undefined ||
          descriptor.mcpIssuer !== undefined ||
          descriptor.resource === SLACK_MCP_USER_OAUTH.resource ||
          descriptor.authorizationEndpoint === SLACK_MCP_USER_OAUTH.authorizationEndpoint ||
          descriptor.tokenEndpoint === SLACK_MCP_USER_OAUTH.tokenEndpoint ||
          descriptor.resource === GITHUB_MCP_OAUTH_APP.resource ||
          descriptor.authorizationEndpoint === GITHUB_MCP_OAUTH_APP.authorizationEndpoint ||
          descriptor.tokenEndpoint === GITHUB_MCP_OAUTH_APP.tokenEndpoint
  )
    return undefined;
  if (dialect === DIRECTORY_DIALECT) return validateDirectoryDescriptor(descriptor);
  if (dialect === ISSUER_DIALECT) return validateIssuerDescriptor(descriptor);
  if (
    descriptor.tenantId !== undefined ||
    descriptor.audience !== undefined ||
    descriptor.endpointOrigin !== undefined ||
    descriptor.issuer !== undefined
  ) {
    return undefined;
  }
  if (isMcpDialect(dialect)) {
    // The MCP authorization flow registered its client before beginning and
    // names the server the token is for; a server may grant with no scope.
    if (
      typeof descriptor.clientId !== "string" ||
      !(safeClientId(descriptor.clientId) || safeMetadataClientId(descriptor.clientId))
    ) {
      return undefined;
    }
    if (descriptor.resource === undefined || !allowedEndpoint(descriptor.resource)) {
      return undefined;
    }
    if (
      descriptor.redirectPort !== undefined &&
      (!Number.isInteger(descriptor.redirectPort) ||
        descriptor.redirectPort < 1024 ||
        descriptor.redirectPort > 65535)
    ) {
      return undefined;
    }
  } else if (descriptor.resource !== undefined || descriptor.redirectPort !== undefined) {
    return undefined;
  }
  // A dialect entry declares its own wire shape (OpenRouter: no client
  // registration, no scopes; ChatGPT plan: no client registration, but a
  // stable host id and an agent name hint). Every other flow needs a client
  // identity and at least one scope.
  if (dialect === undefined) {
    if (typeof descriptor.clientId !== "string" || !safeClientId(descriptor.clientId)) {
      return undefined;
    }
    if (descriptor.scopes.length === 0) return undefined;
  }
  if (dialect === CHATGPT_PLAN_DIALECT) {
    // The ChatGPT plan flow registers its client during the first sign-in,
    // so the descriptor declares no client id; it must declare the stable
    // host id and the agent name hint the registration sends, and at least
    // one scope.
    if (descriptor.clientId !== undefined) return undefined;
    if (
      descriptor.extAgentHostId === undefined ||
      !EXT_AGENT_HOST_ID_PATTERN.test(descriptor.extAgentHostId)
    ) {
      return undefined;
    }
    if (
      descriptor.agentNameHint === undefined ||
      !AGENT_NAME_HINT_PATTERN.test(descriptor.agentNameHint)
    ) {
      return undefined;
    }
    if (descriptor.scopes.length === 0) return undefined;
  }
  if (descriptor.flow !== "authorization-code-pkce" && descriptor.flow !== "device-code")
    return undefined;
  if (
    descriptor.verificationHosts !== undefined &&
    (dialect !== MCP_DIALECT ||
      descriptor.flow !== "device-code" ||
      descriptor.verificationHosts.length === 0 ||
      descriptor.verificationHosts.length > 16 ||
      !descriptor.verificationHosts.every((host) => VERIFICATION_HOST_PATTERN.test(host)))
  ) {
    return undefined;
  }
  // Closed dialects (OpenRouter, ChatGPT plan, Slack, GitHub, Google Workspace,
  // issuer-oidc) keep their PKCE profiles; generic MCP authorization may also
  // use standard RFC 8628 device authorization.
  if (
    dialect !== undefined &&
    !(
      dialect === MCP_DIALECT &&
      googleWorkspaceMcpScopes(descriptor.resource) === undefined &&
      descriptor.redirectPort === undefined &&
      descriptor.redirectHostname === undefined
    ) &&
    descriptor.flow !== "authorization-code-pkce"
  ) {
    return undefined;
  }
  if (descriptor.tokenEndpoint === undefined || !allowedEndpoint(descriptor.tokenEndpoint)) {
    return undefined;
  }
  if (descriptor.scopes.length > 16) return undefined;
  if (!descriptor.scopes.every((scope) => SCOPE_TOKEN_PATTERN.test(scope))) return undefined;
  if (descriptor.flow === "authorization-code-pkce") {
    if (
      descriptor.authorizationEndpoint === undefined ||
      !allowedEndpoint(descriptor.authorizationEndpoint)
    ) {
      return undefined;
    }
  }
  if (descriptor.flow === "device-code") {
    if (
      descriptor.deviceAuthorizationEndpoint === undefined ||
      !allowedEndpoint(descriptor.deviceAuthorizationEndpoint)
    ) {
      return undefined;
    }
  }
  return descriptor;
}

/**
 * A directory descriptor names its tenant, the organization's own public
 * client, an audience from the closed list, and the endpoint origin, and
 * nothing else: no URL (the broker builds the authority, device authorization
 * included) and no scope (the broker requests only the audience). The flow is
 * the loopback PKCE redirect or, for a host without the desktop app, a device
 * code; the server decides which an instance may begin.
 */
function validateDirectoryDescriptor(
  descriptor: HostOAuthDescriptor,
): HostOAuthDescriptor | undefined {
  const { tenantId, clientId, audience, endpointOrigin } = descriptor;
  if (
    (descriptor.flow !== "authorization-code-pkce" && descriptor.flow !== "device-code") ||
    tenantId === undefined ||
    !UUID_PATTERN.test(tenantId) ||
    clientId === undefined ||
    !UUID_PATTERN.test(clientId) ||
    audience === undefined ||
    !DIRECTORY_AUDIENCES.has(audience) ||
    endpointOrigin === undefined ||
    canonicalHttpsOrigin(endpointOrigin) !== endpointOrigin ||
    descriptor.scopes.length !== 0 ||
    descriptor.authorizationEndpoint !== undefined ||
    descriptor.tokenEndpoint !== undefined ||
    descriptor.deviceAuthorizationEndpoint !== undefined ||
    descriptor.resource !== undefined ||
    descriptor.redirectPort !== undefined ||
    descriptor.extAgentHostId !== undefined ||
    descriptor.agentNameHint !== undefined ||
    descriptor.issuer !== undefined
  ) {
    return undefined;
  }
  return descriptor;
}

/**
 * An issuer descriptor names the organization's own issuer, its public
 * client, the one scope its gateway requires, and the endpoint origin, and
 * nothing else: no URL (the broker discovers the issuer's own) and only the
 * loopback PKCE flow. An identity scope names no resource, so it cannot be
 * the gateway's.
 */
function validateIssuerDescriptor(
  descriptor: HostOAuthDescriptor,
): HostOAuthDescriptor | undefined {
  const { issuer, clientId, endpointOrigin } = descriptor;
  const [scope, ...more] = descriptor.scopes;
  if (
    descriptor.flow !== "authorization-code-pkce" ||
    issuer === undefined ||
    !isIssuer(issuer) ||
    clientId === undefined ||
    !ISSUER_CLIENT_ID_PATTERN.test(clientId) ||
    scope === undefined ||
    more.length !== 0 ||
    !SCOPE_TOKEN_PATTERN.test(scope) ||
    DIRECTORY_IDENTITY_SCOPES.has(scope) ||
    endpointOrigin === undefined ||
    canonicalHttpsOrigin(endpointOrigin) !== endpointOrigin ||
    descriptor.tenantId !== undefined ||
    descriptor.audience !== undefined ||
    descriptor.authorizationEndpoint !== undefined ||
    descriptor.tokenEndpoint !== undefined ||
    descriptor.deviceAuthorizationEndpoint !== undefined ||
    descriptor.resource !== undefined ||
    descriptor.redirectPort !== undefined ||
    descriptor.extAgentHostId !== undefined ||
    descriptor.agentNameHint !== undefined
  ) {
    return undefined;
  }
  return descriptor;
}

/** An https issuer with no credentials, query, fragment, or space, as tokens name it. */
function isIssuer(value: string): boolean {
  if (value.length > 256 || !value.startsWith("https://") || /[\s?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

function descriptorFromRecord(value: Record<string, unknown>): HostOAuthDescriptor | undefined {
  const flow = value.flow;
  const descriptorId = value.descriptorId;
  const clientId = value.clientId;
  const clientAuthentication = parseClientAuthentication(value.clientAuthentication);
  if (value.clientAuthentication !== undefined && clientAuthentication === undefined)
    return undefined;
  const tokenEndpoint = value.tokenEndpoint;
  const termsId = value.termsId;
  const scopes = value.scopes;
  if (
    (flow !== "authorization-code-pkce" && flow !== "device-code") ||
    typeof descriptorId !== "string" ||
    (clientId !== undefined && typeof clientId !== "string") ||
    (tokenEndpoint !== undefined && typeof tokenEndpoint !== "string") ||
    typeof termsId !== "string" ||
    !Array.isArray(scopes) ||
    !scopes.every((scope): scope is string => typeof scope === "string")
  ) {
    return undefined;
  }
  const authorizationEndpoint = value.authorizationEndpoint;
  const deviceAuthorizationEndpoint = value.deviceAuthorizationEndpoint;
  const verificationHosts = value.verificationHosts;
  if (
    verificationHosts !== undefined &&
    (!Array.isArray(verificationHosts) ||
      !verificationHosts.every((host): host is string => typeof host === "string"))
  ) {
    return undefined;
  }
  const dialect = value.dialect;
  if (
    dialect !== undefined &&
    dialect !== OPENROUTER_DIALECT &&
    dialect !== CHATGPT_PLAN_DIALECT &&
    dialect !== MCP_DIALECT &&
    dialect !== SLACK_MCP_DIALECT &&
    dialect !== GITHUB_MCP_DIALECT &&
    dialect !== DIRECTORY_DIALECT &&
    dialect !== ISSUER_DIALECT
  ) {
    return undefined;
  }
  const extAgentHostId = value.extAgentHostId;
  const agentNameHint = value.agentNameHint;
  const resource = value.resource;
  const mcpTransportUrl = value.mcpTransportUrl;
  const mcpIssuer = value.mcpIssuer;
  const mcpPermissionProfile = value.mcpPermissionProfile;
  if (
    mcpPermissionProfile !== undefined &&
    (dialect !== GITHUB_MCP_DIALECT || mcpPermissionProfile !== GITHUB_MCP_REPOSITORY_PROFILE)
  )
    return undefined;
  const redirectPort = value.redirectPort;
  const redirectHostname = value.redirectHostname;
  const tenantId = value.tenantId;
  const audience = value.audience;
  const endpointOrigin = value.endpointOrigin;
  const issuer = value.issuer;
  if (
    (issuer !== undefined && typeof issuer !== "string") ||
    (tenantId !== undefined && typeof tenantId !== "string") ||
    (audience !== undefined && typeof audience !== "string") ||
    (endpointOrigin !== undefined && typeof endpointOrigin !== "string") ||
    (extAgentHostId !== undefined && typeof extAgentHostId !== "string") ||
    (agentNameHint !== undefined && typeof agentNameHint !== "string") ||
    (resource !== undefined && typeof resource !== "string") ||
    (mcpTransportUrl !== undefined && typeof mcpTransportUrl !== "string") ||
    (mcpIssuer !== undefined && typeof mcpIssuer !== "string") ||
    (redirectHostname !== undefined && redirectHostname !== "localhost") ||
    (redirectPort !== undefined && typeof redirectPort !== "number")
  ) {
    return undefined;
  }
  return validateDescriptor({
    descriptorId,
    ...(typeof clientId === "string" ? { clientId } : {}),
    ...(clientAuthentication === undefined ? {} : { clientAuthentication }),
    ...(dialect === undefined ? {} : { dialect }),
    flow,
    ...(typeof tokenEndpoint === "string" ? { tokenEndpoint } : {}),
    termsId,
    scopes,
    ...(typeof authorizationEndpoint === "string" ? { authorizationEndpoint } : {}),
    ...(typeof deviceAuthorizationEndpoint === "string" ? { deviceAuthorizationEndpoint } : {}),
    ...(Array.isArray(verificationHosts) ? { verificationHosts } : {}),
    ...(typeof extAgentHostId === "string" ? { extAgentHostId } : {}),
    ...(typeof agentNameHint === "string" ? { agentNameHint } : {}),
    ...(typeof resource === "string" ? { resource } : {}),
    ...(typeof mcpTransportUrl === "string" ? { mcpTransportUrl } : {}),
    ...(typeof mcpIssuer === "string" ? { mcpIssuer } : {}),
    ...(mcpPermissionProfile === GITHUB_MCP_REPOSITORY_PROFILE ? { mcpPermissionProfile } : {}),
    ...(typeof redirectPort === "number" ? { redirectPort } : {}),
    ...(redirectHostname === "localhost" ? { redirectHostname } : {}),
    ...(typeof tenantId === "string" ? { tenantId } : {}),
    ...(typeof audience === "string" ? { audience } : {}),
    ...(typeof endpointOrigin === "string" ? { endpointOrigin } : {}),
    ...(typeof issuer === "string" ? { issuer } : {}),
  });
}

function authorizationRequest(
  endpoint: string,
  input: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly scope: string;
    readonly state: string;
    readonly challenge: string;
    /** RFC 8707: the server the token is for; the MCP dialect always names it. */
    readonly resource?: string;
    /** OIDC nonce the identity token must echo; the directory dialect sends one. */
    readonly nonce?: string;
  },
): string {
  const url = new URL(endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  // An empty scope is left off: an MCP server that advertises none grants
  // without one, and some issuers refuse `scope=`.
  if (input.scope.length > 0) url.searchParams.set("scope", input.scope);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (input.resource !== undefined) url.searchParams.set("resource", input.resource);
  if (input.nonce !== undefined) url.searchParams.set("nonce", input.nonce);
  return url.toString();
}

function sameOrigin(value: string, other: string): boolean {
  try {
    return new URL(value).origin === new URL(other).origin;
  } catch {
    return false;
  }
}

function allowedEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username !== "" || url.password !== "") return false;
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function safeId(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
}

function parseClientAuthentication(value: unknown): McpOAuthClientAuthentication | undefined {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) => key !== "method" && key !== "secretRef" && key !== "tokenEndpoint",
    ) ||
    (value.method !== "client_secret_post" && value.method !== "client_secret_basic") ||
    typeof value.secretRef !== "string" ||
    !UUID_PATTERN.test(value.secretRef) ||
    typeof value.tokenEndpoint !== "string" ||
    !allowedEndpoint(value.tokenEndpoint)
  )
    return undefined;
  return { method: value.method, secretRef: value.secretRef, tokenEndpoint: value.tokenEndpoint };
}

function safeMetadataClientId(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      value.length <= 2048 &&
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === "" &&
      url.pathname !== "/"
    );
  } catch {
    return false;
  }
}

function safeClientId(value: string): boolean {
  return /^[^\s/?#]{1,256}$/.test(value);
}

function statesEqual(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function refused(
  attemptId: string,
  descriptorId: string,
  reason: HostOAuthRefusalReason,
): Extract<HostOAuthPublicState, { readonly kind: "refused" }> {
  return { kind: "refused", attemptId, descriptorId, reason };
}

function replyCallback(response: ServerResponse, status: number): void {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end("<!doctype html><p>You can close this window.</p>");
}

function hasForbiddenCallbackChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f || code === 0x5c || code === 0x23) return true;
  }
  return false;
}

function isLoopback(address: string): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function listen(server: Server, port = 0, host = "127.0.0.1"): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ port, host, ...(host === "::1" ? { ipv6Only: true } : {}) });
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function postForm(
  fetchImpl: typeof fetch,
  endpoint: string,
  fields: Readonly<Record<string, string>>,
  extraHeaders?: Readonly<Record<string, string>>,
): Promise<
  { readonly kind: "json"; readonly value: Record<string, unknown> } | { readonly kind: "failed" }
> {
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded", ...extraHeaders },
      body: new URLSearchParams(fields).toString(),
      signal: issuerRequestDeadline(),
    });
    if (!response.ok) return { kind: "failed" };
    const value = await readResponseJson(response);
    return value === undefined ? { kind: "failed" } : { kind: "json", value };
  } catch {
    return { kind: "failed" };
  }
}

/**
 * An answer's JSON object, or `undefined` for one too long or not an object.
 * A body that stops arriving (the request's deadline passed, or the
 * connection dropped) throws, so every caller reads the body inside the same
 * `try` as its request and treats it as no answer.
 */
async function readResponseJson(
  response: Response,
  limit = MAX_RESPONSE_CHARS,
): Promise<Record<string, unknown> | undefined> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) return undefined;
  const text = await response.text();
  if (text.length > limit) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

async function readObject(
  request: Request,
): Promise<
  | { readonly kind: "ok"; readonly value: Record<string, unknown> }
  | { readonly kind: "invalid" }
  | { readonly kind: "too-large" }
> {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_RESPONSE_CHARS) return { kind: "too-large" };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(value) ? { kind: "ok", value } : { kind: "invalid" };
  } catch {
    return { kind: "invalid" };
  }
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === "string" && field.length > 0 ? field : undefined;
}

function numberField(value: Record<string, unknown>, key: string): number | undefined {
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
