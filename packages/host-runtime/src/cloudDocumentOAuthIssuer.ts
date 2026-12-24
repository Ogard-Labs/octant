import { createHash, randomBytes } from "node:crypto";
import { GOOGLE_WORKSPACE_MCP_OAUTH as google } from "./googleWorkspaceMcpOAuth";
import { validateIdToken } from "./hostOAuth";
import { issuerRequestDeadline } from "./issuerRequest";
import type { CloudDocumentConnect, CloudDocumentGrant } from "./cloudDocumentOAuthTypes";

const graph = "https://graph.microsoft.com";
const microsoft = "https://login.microsoftonline.com";
const consumerTenant = "9188040d-6c67-4c5b-b112-36a304b66dad";
const driveDiscovery =
  "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id,rootUrl,servicePath,auth(oauth2(scopes))";
const driveFile = "https://www.googleapis.com/auth/drive.file";
const driveRead = "https://www.googleapis.com/auth/drive.readonly";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Binding = Omit<CloudDocumentConnect, "windowId">;
export interface DocumentIssuer {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly scopes: readonly string[];
  readonly tenant?: string;
  readonly jwksUrl?: string;
}

export function documentIssuer(binding: Binding): DocumentIssuer | undefined {
  const { route, service, tenant, clientId, permission, picker, offline } = binding;
  if (route === "personal") {
    // Standalone editor scopes don't authorize Drive about.get, our account
    // proof. Never silently add Drive or identity scopes to get one.
    if (
      service !== "drive" ||
      tenant !== undefined ||
      (picker && permission !== "read-write") ||
      !/^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(clientId)
    )
      return;
    // The interactive desktop client uses Drive REST. Its grants have no MCP audience.
    const scopes = picker
      ? [driveFile]
      : permission === "read-write"
        ? [driveRead, driveFile]
        : [driveRead];
    return { ...google, scopes };
  }
  if (
    picker ||
    !uuid.test(clientId) ||
    tenant === undefined ||
    (tenant !== "consumers" && !uuid.test(tenant)) ||
    (service !== "onedrive" && service !== "outlook") ||
    (service === "outlook" && permission !== "read-only")
  )
    return;
  const tid = tenant === "consumers" ? consumerTenant : tenant.toLowerCase();
  const authority = microsoft + "/" + (tid === consumerTenant ? "consumers" : tid);
  const delegated =
    service === "outlook"
      ? "Mail.Read"
      : permission === "read-write"
        ? "Files.ReadWrite"
        : "Files.Read";
  return {
    tenant: tid,
    issuer: microsoft + "/" + tid + "/v2.0",
    authorizationEndpoint: authority + "/oauth2/v2.0/authorize",
    tokenEndpoint: authority + "/oauth2/v2.0/token",
    jwksUrl: authority + "/discovery/v2.0/keys",
    scopes: ["openid", ...(offline ? ["offline_access"] : []), delegated],
  };
}

export interface IssuerIO {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly signal: AbortSignal;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function request(io: IssuerIO, url: string, init: RequestInit = {}) {
  const signal = AbortSignal.any([io.signal, issuerRequestDeadline()]);
  signal.throwIfAborted();
  const response = await io.fetch(url, {
    ...init,
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  if (
    response.redirected ||
    response.status === 429 ||
    response.status >= 500 ||
    (response.status >= 300 && response.status < 400)
  ) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > 64 * 1024) {
      await reader.cancel();
      return;
    }
    chunks.push(next.value);
  }
  const json: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (record(json)) return { ok: response.ok, body: json };
}

/** Check the Drive v3 discovery document and OAuth issuer independently. Never follow a discovered URL. */
export async function confirmGoogleDriveRest(
  io: IssuerIO,
  issuer: DocumentIssuer,
): Promise<boolean> {
  const discovery = await request(io, driveDiscovery);
  if (!discovery?.ok) return false;
  const { id, rootUrl, servicePath, auth } = discovery.body;
  if (
    id !== "drive:v3" ||
    rootUrl !== "https://www.googleapis.com/" ||
    servicePath !== "drive/v3/" ||
    !record(auth) ||
    !record(auth.oauth2)
  )
    return false;
  const scopes = auth.oauth2.scopes;
  if (!record(scopes) || !issuer.scopes.every((scope) => record(scopes[scope]))) return false;
  const metadata = await request(io, google.issuer + "/.well-known/openid-configuration");
  return (
    metadata?.ok === true &&
    metadata.body.issuer === google.issuer &&
    metadata.body.token_endpoint === google.tokenEndpoint &&
    metadata.body.authorization_endpoint === google.authorizationEndpoint &&
    Array.isArray(metadata.body.code_challenge_methods_supported) &&
    metadata.body.code_challenge_methods_supported.includes("S256")
  );
}

export function makeAuthorization(binding: Binding, issuer: DocumentIssuer, redirectUri: string) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const url = new URL(issuer.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: binding.clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    scope: issuer.scopes.join(" "),
    ...(binding.route === "personal"
      ? {
          access_type: binding.offline ? "offline" : "online",
          include_granted_scopes: "false",
          ...(binding.picker
            ? { prompt: "consent", trigger_onepick: "true", allow_multiple: "true" }
            : { prompt: "select_account consent" }),
        }
      : { nonce, prompt: "select_account", response_mode: "query" }),
  }).toString();
  return { state, verifier, nonce, redirectUri, authorizationUrl: url.href };
}

export function matchingScopes(response: unknown, issuer: DocumentIssuer): boolean {
  if (typeof response !== "string") return false;
  const scopes = response
    .trim()
    .split(/\s+/)
    .map((scope) =>
      issuer.tenant !== undefined && scope.startsWith(graph + "/")
        ? scope.slice(graph.length + 1)
        : scope,
    );
  if (new Set(scopes).size !== scopes.length || !scopes.every((s) => issuer.scopes.includes(s)))
    return false;
  // Microsoft may omit OIDC protocol scopes in its granted-resource list.
  return issuer.scopes.every((s) => s === "openid" || s === "offline_access" || scopes.includes(s));
}

type Proof =
  | {
      readonly code: string;
      readonly verifier: string;
      readonly redirectUri: string;
      readonly nonce: string;
    }
  | { readonly refreshToken: string; readonly grant: CloudDocumentGrant; readonly nonce?: string };
export type IssuedDocumentToken = {
  readonly kind: "issued";
  readonly account: string;
  readonly accessToken: string;
  readonly expiresAt: number;
  readonly refreshToken?: string;
  readonly nonce?: string;
};
type Exchange = IssuedDocumentToken | { readonly kind: "invalid" | "unavailable" };
const invalid = { kind: "invalid" } as const;
const unavailable = { kind: "unavailable" } as const;
function secret(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]{1,16384}$/.test(value);
}

async function identity(
  io: IssuerIO,
  binding: Binding,
  issuer: DocumentIssuer,
  proof: Proof,
  accessToken: string,
  idToken: unknown,
) {
  if (binding.route === "personal") {
    const about = await request(
      io,
      "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)",
      {
        headers: { authorization: "Bearer " + accessToken },
      },
    );
    if (!about) return unavailable;
    const user = about.body.user;
    if (
      !about.ok ||
      !record(user) ||
      typeof user.permissionId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,256}$/.test(user.permissionId)
    )
      return invalid;
    return { kind: "verified", account: user.permissionId } as const;
  }
  if (!issuer.jwksUrl || !secret(idToken)) return invalid;
  const verified = await validateIdToken({
    fetch: io.fetch,
    now: io.now,
    jwks: { current: undefined },
    issuer: issuer.issuer,
    jwksUrl: issuer.jwksUrl,
    expectedAudience: binding.clientId,
    idToken,
    ...("code" in proof
      ? { expectedNonce: proof.nonce }
      : { expectedSubject: proof.grant.account }),
  });
  if (verified.kind !== "valid") return verified;
  const { aud, tid, exp, nbf, iat, ver } = verified.claims;
  const now = io.now() / 1000;
  if (
    (verified.claims.nonce !== undefined && verified.claims.nonce !== proof.nonce) ||
    aud !== binding.clientId ||
    tid !== issuer.tenant ||
    ver !== "2.0" ||
    !/^[!-~]{1,256}$/.test(verified.subject) ||
    typeof exp !== "number" ||
    !Number.isSafeInteger(exp) ||
    exp <= now ||
    typeof nbf !== "number" ||
    !Number.isSafeInteger(nbf) ||
    nbf <= 0 ||
    nbf > now ||
    typeof iat !== "number" ||
    !Number.isSafeInteger(iat) ||
    iat <= 0 ||
    iat > now ||
    iat >= exp
  )
    return invalid;
  return { kind: "verified", account: verified.subject } as const;
}

export async function exchangeDocumentCode(
  io: IssuerIO,
  binding: Binding,
  issuer: DocumentIssuer,
  proof: Proof,
): Promise<Exchange> {
  try {
    const form = new URLSearchParams({
      client_id: binding.clientId,
      ...("code" in proof
        ? {
            grant_type: "authorization_code",
            code: proof.code,
            code_verifier: proof.verifier,
            redirect_uri: proof.redirectUri,
          }
        : { grant_type: "refresh_token", refresh_token: proof.refreshToken }),
      ...(binding.route === "microsoft" ? { scope: issuer.scopes.join(" ") } : {}),
    });
    const response = await request(io, issuer.tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!response) return unavailable;
    const body = response.body;
    if (!response.ok)
      return body.error === "temporarily_unavailable" || body.error === "server_error"
        ? unavailable
        : invalid;
    const accessToken = body.access_token;
    const refreshToken =
      body.refresh_token === undefined && "refreshToken" in proof
        ? proof.refreshToken
        : body.refresh_token;
    if (
      !secret(accessToken) ||
      (binding.route === "personal" && body.resource !== undefined) ||
      typeof body.token_type !== "string" ||
      body.token_type.toLowerCase() !== "bearer" ||
      typeof body.expires_in !== "number" ||
      !Number.isSafeInteger(body.expires_in) ||
      body.expires_in <= 0 ||
      (binding.offline && !secret(refreshToken)) ||
      (!(binding.route === "personal" && "refreshToken" in proof && body.scope === undefined) &&
        !matchingScopes(body.scope, issuer))
    )
      return invalid;
    const expiresAt = io.now() + body.expires_in * 1000;
    io.signal.throwIfAborted();
    const verified = await identity(io, binding, issuer, proof, accessToken, body.id_token);
    if (verified.kind !== "verified") return verified;
    if (
      ("grant" in proof && verified.account !== proof.grant.account) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= io.now()
    )
      return invalid;
    return {
      kind: "issued",
      account: verified.account,
      ...(issuer.tenant && proof.nonce ? { nonce: proof.nonce } : {}),
      accessToken,
      expiresAt,
      ...(binding.offline && secret(refreshToken) ? { refreshToken } : {}),
    };
  } catch {
    return unavailable;
  }
}
