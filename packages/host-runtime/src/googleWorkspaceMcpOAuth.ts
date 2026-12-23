import { googleWorkspaceServiceForResource, type GoogleWorkspaceAccess } from "@octant/domain";

/** Google's native-client wire rules, independently checked inside the credential broker. */
export const GOOGLE_WORKSPACE_MCP_OAUTH = {
  issuer: "https://accounts.google.com",
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
} as const;

export function googleWorkspaceMcpScopes(
  resource: string | undefined,
  access: GoogleWorkspaceAccess = "read-only",
): ReadonlyArray<string> | undefined {
  if (resource === undefined) return undefined;
  const service = googleWorkspaceServiceForResource(resource);
  return access === "read-write" ? service?.writeScopes : service?.scopes;
}

export function googleWorkspaceMcpScopeMatches(
  resource: string | undefined,
  scope: string,
  access: GoogleWorkspaceAccess = "read-only",
): boolean {
  const expected = googleWorkspaceMcpScopes(resource, access);
  if (expected === undefined) return false;
  const granted = scope.split(/\s+/).filter(Boolean);
  return (
    granted.length === expected.length &&
    new Set(granted).size === expected.length &&
    expected.every((entry) => granted.includes(entry))
  );
}

export function googleWorkspaceMcpScopeAccess(
  resource: string | undefined,
  scope: string | undefined,
): GoogleWorkspaceAccess | undefined {
  if (scope === undefined) return undefined;
  if (googleWorkspaceMcpScopeMatches(resource, scope)) return "read-only";
  if (googleWorkspaceMcpScopeMatches(resource, scope, "read-write")) return "read-write";
  return undefined;
}

export function isGoogleWorkspaceMcpDescriptorBinding(value: {
  readonly flow?: string | undefined;
  readonly resource?: string | undefined;
  readonly authorizationEndpoint?: string | undefined;
  readonly tokenEndpoint?: string | undefined;
  readonly clientId?: string | undefined;
  readonly scopes: ReadonlyArray<string>;
  readonly clientAuthentication?: unknown;
  readonly redirectHostname?: string | undefined;
  readonly mcpIssuer?: string | undefined;
  readonly mcpTransportUrl?: string | undefined;
}): boolean {
  return (
    (value.flow === undefined || value.flow === "authorization-code-pkce") &&
    googleWorkspaceMcpScopes(value.resource) !== undefined &&
    value.authorizationEndpoint === GOOGLE_WORKSPACE_MCP_OAUTH.authorizationEndpoint &&
    value.tokenEndpoint === GOOGLE_WORKSPACE_MCP_OAUTH.tokenEndpoint &&
    typeof value.clientId === "string" &&
    /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(value.clientId) &&
    value.clientAuthentication === undefined &&
    value.redirectHostname === undefined &&
    value.mcpIssuer === undefined &&
    value.mcpTransportUrl === undefined &&
    Array.isArray(value.scopes) &&
    value.scopes.every(
      (scope) => typeof scope === "string" && scope.length > 0 && !/\s/.test(scope),
    ) &&
    googleWorkspaceMcpScopeAccess(value.resource, value.scopes.join(" ")) !== undefined
  );
}

export function isGoogleWorkspaceMcpGrantBinding(value: {
  readonly resource?: unknown;
  readonly tokenEndpoint?: unknown;
  readonly clientId?: unknown;
  readonly clientAuthentication?: unknown;
}): boolean {
  return (
    typeof value.resource === "string" &&
    googleWorkspaceMcpScopes(value.resource) !== undefined &&
    value.tokenEndpoint === GOOGLE_WORKSPACE_MCP_OAUTH.tokenEndpoint &&
    typeof value.clientId === "string" &&
    /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(value.clientId) &&
    value.clientAuthentication === undefined
  );
}

/** Fresh account consent obtains the missing local refresh grant; ordinary reconnect never enters it. */
export function googleWorkspaceMcpAuthorizationRequest(authorizationUrl: string): string {
  const url = new URL(authorizationUrl);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account consent");
  url.searchParams.set("include_granted_scopes", "false");
  return url.href;
}
