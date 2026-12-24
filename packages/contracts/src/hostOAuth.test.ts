import { describe, expect, it } from "vitest";
import {
  decodeMcpOAuthClientRegistration,
  decodeHostOAuthDescriptor,
  decodeHostOAuthJournalRecord,
  decodeHostOAuthSignInOffer,
  decodeHostOAuthSignInState,
  decodeSubscriptionOAuthOffer,
} from "./hostOAuth";

describe("host OAuth contracts", () => {
  it("accepts only the closed GitHub OAuth App read descriptor and actionable reconnect reasons", () => {
    const descriptor = {
      descriptorId: "github-read",
      clientId: "owned-app",
      dialect: "github-mcp-oauth-app",
      flow: "authorization-code-pkce",
      authorizationEndpoint: "https://github.com/login/oauth/authorize",
      tokenEndpoint: "https://github.com/login/oauth/access_token",
      resource: "https://api.githubcopilot.com/mcp/",
      mcpTransportUrl: "https://api.githubcopilot.com/mcp/",
      mcpIssuer: "https://github.com/login/oauth",
      redirectPort: 43125,
      scopes: ["read:user", "offline_access"],
      termsId: "github-read-1",
      clientAuthentication: {
        method: "client_secret_post",
        secretRef: "55000000-0000-4000-8000-000000000001",
        tokenEndpoint: "https://github.com/login/oauth/access_token",
      },
    };
    expect(decodeHostOAuthDescriptor(descriptor)).toEqual(descriptor);
    const repositories = {
      ...descriptor,
      mcpPermissionProfile: "github-repositories-read-write",
      scopes: ["read:user", "repo", "offline_access"],
    };
    expect(decodeHostOAuthDescriptor(repositories)).toEqual(repositories);
    for (const change of [
      { mcpPermissionProfile: undefined },
      { mcpPermissionProfile: "public_repo" },
      { scopes: ["read:user", "offline_access"] },
      { dialect: "mcp-authorization" },
    ]) {
      expect(() => decodeHostOAuthDescriptor({ ...repositories, ...change })).toThrow();
    }
    for (const change of [
      { scopes: ["repo", "offline_access"] },
      { redirectHostname: "localhost" },
      { dialect: "mcp-authorization" },
      { resource: "https://api.githubcopilot.com/" },
      { mcpIssuer: "https://other.example" },
      { tokenEndpoint: "https://other.example/token" },
      { clientAuthentication: undefined },
      {
        clientAuthentication: { ...descriptor.clientAuthentication, method: "client_secret_basic" },
      },
    ]) {
      expect(() => decodeHostOAuthDescriptor({ ...descriptor, ...change })).toThrow();
    }
    for (const reason of ["permission-mismatch", "identity-unavailable"])
      expect(
        decodeHostOAuthSignInState({
          kind: "sign-in-again",
          credentialRef: "55000000-0000-4000-8000-000000000001",
          reason,
        }),
      ).toEqual({
        kind: "sign-in-again",
        credentialRef: "55000000-0000-4000-8000-000000000001",
        reason,
      });
  });

  it("accepts reusable registration metadata and refuses raw secrets or unbound confidential clients", () => {
    const registration = {
      kind: "registered",
      clientId: "owned-client",
      issuer: "https://auth.example",
      resource: "https://mcp.example/mcp",
      redirectPort: 43126,
    };
    expect(decodeMcpOAuthClientRegistration(registration)).toEqual(registration);
    expect(
      decodeMcpOAuthClientRegistration({
        ...registration,
        kind: "metadata-document",
        clientId: "https://client.example/oauth.json",
      }).kind,
    ).toBe("metadata-document");
    for (const invalid of [
      { ...registration, clientSecret: "must-not-accept" },
      { ...registration, kind: "metadata-document", clientId: "plain-client-id" },
      {
        ...registration,
        clientAuthentication: { method: "client_secret_post", secretRef: "not-a-ref" },
      },
      {
        ...registration,
        clientAuthentication: {
          method: "client_secret_post",
          secretRef: "44000000-0000-4000-8000-000000000001",
        },
      },
    ])
      expect(() => decodeMcpOAuthClientRegistration(invalid)).toThrow();
    const descriptor = {
      descriptorId: "registered-mcp",
      clientId: "owned-client",
      dialect: "mcp-authorization",
      flow: "authorization-code-pkce",
      authorizationEndpoint: "https://auth.example/authorize",
      tokenEndpoint: "https://auth.example/token",
      scopes: [],
      termsId: "terms-1",
      resource: registration.resource,
      clientAuthentication: {
        method: "client_secret_post",
        secretRef: "44000000-0000-4000-8000-000000000001",
        tokenEndpoint: "https://other.example/token",
      },
    };
    expect(() => decodeHostOAuthDescriptor(descriptor)).toThrow();
  });

  it("rejects a journal record that carries a token", () => {
    expect(() =>
      decodeHostOAuthJournalRecord({
        name: "host-oauth.sign-in-completed",
        descriptorId: "sample-http",
        attemptId: "6b0d0c2e-0d3a-4f0b-9c1a-6e5d4c3b2a19",
        credentialRef: "7c1e1d3f-1e4b-4051-8d2b-7f6e5d4c3b2a",
        accessToken: "must-not-decode",
      }),
    ).toThrow();
  });

  it("rejects a sign-in state that carries a refresh token", () => {
    expect(() =>
      decodeHostOAuthSignInState({
        kind: "signed-in",
        attemptId: "6b0d0c2e-0d3a-4f0b-9c1a-6e5d4c3b2a19",
        descriptorId: "sample-http",
        credentialRef: "7c1e1d3f-1e4b-4051-8d2b-7f6e5d4c3b2a",
        refreshToken: "must-not-decode",
      }),
    ).toThrow();
  });

  it("requires the API-key path on every sign-in offer", () => {
    const offer = decodeHostOAuthSignInOffer({
      oauth: { available: true, termsRequired: true },
      apiKey: { available: true },
    });
    expect(offer.apiKey.available).toBe(true);
    expect(() =>
      decodeHostOAuthSignInOffer({
        oauth: { available: true, termsRequired: false },
        apiKey: { available: false },
      }),
    ).toThrow();
  });

  it("round-trips a dialect descriptor without a client ID or scopes", () => {
    const decoded = decodeHostOAuthDescriptor({
      descriptorId: "openrouter",
      dialect: "openrouter-pkce",
      flow: "authorization-code-pkce",
      authorizationEndpoint: "https://openrouter.ai/auth",
      tokenEndpoint: "https://openrouter.ai/api/v1/auth/keys",
      scopes: [],
      termsId: "openrouter-terms-1",
    });
    expect(decoded.dialect).toBe("openrouter-pkce");
    expect(decoded.clientId).toBeUndefined();
    expect(decoded.scopes).toEqual([]);
  });

  it("requires a client ID and one scope for a standard flow", () => {
    expect(() =>
      decodeHostOAuthDescriptor({
        descriptorId: "sample-http",
        flow: "authorization-code-pkce",
        authorizationEndpoint: "https://example.com/authorize",
        tokenEndpoint: "https://example.com/token",
        scopes: [],
        termsId: "terms-1",
      }),
    ).toThrow();
    expect(() =>
      decodeHostOAuthDescriptor({
        descriptorId: "sample-http",
        clientId: "client",
        flow: "authorization-code-pkce",
        authorizationEndpoint: "https://example.com/authorize",
        tokenEndpoint: "https://example.com/token",
        scopes: [],
        termsId: "terms-1",
      }),
    ).toThrow();
  });

  it("refuses a dialect paired with a device-code grant", () => {
    expect(() =>
      decodeHostOAuthDescriptor({
        descriptorId: "openrouter",
        dialect: "openrouter-pkce",
        flow: "device-code",
        tokenEndpoint: "https://openrouter.ai/api/v1/auth/keys",
        deviceAuthorizationEndpoint: "https://openrouter.ai/api/v1/auth/device",
        scopes: [],
        termsId: "openrouter-terms-1",
      }),
    ).toThrow();
  });

  it("carries a directory sign-in's tenant, client, audience, and endpoint, and no URL or scope", () => {
    const directory = {
      descriptorId: "azure-foundry-directory",
      dialect: "directory-oidc",
      flow: "authorization-code-pkce",
      clientId: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
      tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
      audience: "https://cognitiveservices.azure.com",
      endpointOrigin: "https://contoso.openai.azure.com",
      scopes: [],
      termsId: "azure-foundry-directory-1",
    } as const;
    expect(decodeHostOAuthDescriptor(directory)).toEqual(directory);

    // The broker builds the authority from its closed issuer host, so a
    // directory descriptor that names a URL could point a sign-in elsewhere.
    for (const extra of [
      { tokenEndpoint: "https://login.example/token" },
      { authorizationEndpoint: "https://login.example/authorize" },
      { scopes: ["https://other.example/.default"] },
      { tenantId: "common" },
      { clientId: "octant" },
      { endpointOrigin: "https://contoso.openai.azure.com/openai/v1/" },
    ]) {
      expect(() => decodeHostOAuthDescriptor({ ...directory, ...extra })).toThrow();
    }
    // Every other flow still names its token endpoint and no directory field.
    expect(() =>
      decodeHostOAuthDescriptor({
        descriptorId: "openrouter",
        dialect: "openrouter-pkce",
        flow: "authorization-code-pkce",
        authorizationEndpoint: "https://openrouter.ai/auth",
        scopes: [],
        termsId: "openrouter-terms-1",
      }),
    ).toThrow();
  });

  it("lets directory and generic MCP authorization pair with device-code, while excluding closed vendor profiles", () => {
    const directory = {
      descriptorId: "azure-foundry-directory",
      dialect: "directory-oidc",
      flow: "device-code",
      clientId: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
      tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
      audience: "https://cognitiveservices.azure.com",
      endpointOrigin: "https://contoso.openai.azure.com",
      scopes: [],
      termsId: "azure-foundry-directory-1",
    } as const;
    expect(decodeHostOAuthDescriptor(directory)).toEqual(directory);
    // The broker builds the tenant's device authorization URL itself.
    expect(() =>
      decodeHostOAuthDescriptor({
        ...directory,
        deviceAuthorizationEndpoint: "https://login.example/devicecode",
      }),
    ).toThrow();
    // Generic MCP authorization accepts RFC 8628 device authorization with allowed verification hosts.
    const mcpDevice = {
      descriptorId: "mcp-server",
      dialect: "mcp-authorization",
      flow: "device-code",
      clientId: "public-client",
      tokenEndpoint: "https://idp.example/token",
      deviceAuthorizationEndpoint: "https://idp.example/device",
      verificationHosts: ["idp.example", "verify.idp.example"],
      resource: "https://mcp.example/",
      scopes: [],
      termsId: "mcp-terms-1",
    } as const;
    expect(decodeHostOAuthDescriptor(mcpDevice)).toEqual(mcpDevice);
    // Closed profiles (Google Workspace, GitHub OAuth App, Slack) keep excluding device authorization.
    for (const excluded of [
      { ...mcpDevice, resource: "https://gmailmcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, resource: "https://drivemcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, resource: "https://calendarmcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, resource: "https://docsmcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, resource: "https://sheetsmcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, resource: "https://slidesmcp.googleapis.com/mcp/v1" },
      { ...mcpDevice, dialect: "github-mcp-oauth-app" },
      { ...mcpDevice, dialect: "slack-mcp-user" },
      { ...mcpDevice, dialect: "openrouter-pkce" },
    ]) {
      expect(() => decodeHostOAuthDescriptor(excluded)).toThrow();
    }
    // Journal records carry relay and device-code flows plus cancellation without any code or token.
    const attemptId = "66000000-0000-4000-8000-000000000001";
    const credentialRef = "66000000-0000-4000-8000-000000000002";
    expect(
      decodeHostOAuthJournalRecord({
        name: "host-oauth.sign-in-started",
        descriptorId: "mcp-server",
        attemptId,
        flow: "relay",
      }),
    ).toMatchObject({ name: "host-oauth.sign-in-started", flow: "relay" });
    expect(
      decodeHostOAuthJournalRecord({
        name: "host-oauth.sign-in-completed",
        descriptorId: "mcp-server",
        attemptId,
        credentialRef,
        flow: "device-code",
      }),
    ).toMatchObject({ name: "host-oauth.sign-in-completed", flow: "device-code" });
    expect(
      decodeHostOAuthJournalRecord({
        name: "host-oauth.sign-in-cancelled",
        descriptorId: "mcp-server",
        attemptId,
        flow: "relay",
      }),
    ).toMatchObject({ name: "host-oauth.sign-in-cancelled", flow: "relay" });
    expect(() =>
      decodeHostOAuthJournalRecord({
        name: "host-oauth.sign-in-cancelled",
        descriptorId: "mcp-server",
        attemptId,
        code: "must-never-journal",
      }),
    ).toThrow();
  });

  it("carries a gateway sign-in's own issuer, client, one scope, and endpoint, and no URL", () => {
    const gateway = {
      descriptorId: "gateway-directory",
      dialect: "issuer-oidc",
      flow: "authorization-code-pkce",
      clientId: "0oa1octantDesktop",
      issuer: "https://login.example.test/oauth2/gateway",
      endpointOrigin: "https://llm.example.test",
      scopes: ["gateway.models"],
      termsId: "gateway-directory-1",
    } as const;
    expect(decodeHostOAuthDescriptor(gateway)).toEqual(gateway);

    // The broker discovers the issuer's own endpoints, so a descriptor that
    // names a URL, a tenant, an audience, or more than the one resource scope
    // could steer the sign-in somewhere the configuration never named.
    for (const extra of [
      { tokenEndpoint: "https://login.example/token" },
      { authorizationEndpoint: "https://login.example/authorize" },
      { tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f" },
      { audience: "https://cognitiveservices.azure.com" },
      { scopes: [] },
      { scopes: ["gateway.models", "gateway.admin"] },
      { scopes: ["openid"] },
      { issuer: "http://login.example.test" },
      { issuer: "https://login.example.test/?x=1" },
      { clientId: "a/b" },
      { endpointOrigin: "https://llm.example.test/v1/" },
    ]) {
      expect(() => decodeHostOAuthDescriptor({ ...gateway, ...extra })).toThrow();
    }
    // No other dialect names an issuer.
    expect(() =>
      decodeHostOAuthDescriptor({
        descriptorId: "azure-foundry-directory",
        dialect: "directory-oidc",
        flow: "authorization-code-pkce",
        clientId: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
        tenantId: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
        audience: "https://cognitiveservices.azure.com",
        endpointOrigin: "https://contoso.openai.azure.com",
        issuer: "https://login.example.test/oauth2/gateway",
        scopes: [],
        termsId: "azure-foundry-directory-1",
      }),
    ).toThrow();
  });

  it("names a directory account on a finished sign-in and a sign-in the organization wants repeated in person", () => {
    expect(
      decodeHostOAuthSignInState({
        kind: "signed-in",
        attemptId: "80000000-0000-4000-8000-000000000001",
        descriptorId: "azure-foundry-directory",
        credentialRef: "80000000-0000-4000-8000-000000000002",
        accountLabel: "person@contoso.example",
      }),
    ).toMatchObject({ accountLabel: "person@contoso.example" });
    expect(
      decodeHostOAuthSignInState({
        kind: "sign-in-again",
        credentialRef: "80000000-0000-4000-8000-000000000002",
        reason: "interaction-required",
      }),
    ).toMatchObject({ reason: "interaction-required" });
  });

  it("requires an allowed endpoint on every catalog offer", () => {
    const offer = decodeSubscriptionOAuthOffer({
      descriptor: {
        descriptorId: "openrouter",
        dialect: "openrouter-pkce",
        flow: "authorization-code-pkce",
        authorizationEndpoint: "https://openrouter.ai/auth",
        tokenEndpoint: "https://openrouter.ai/api/v1/auth/keys",
        scopes: [],
        termsId: "openrouter-terms-1",
      },
      accountLabel: "OpenRouter account",
      termsSummary: "Terms.",
      driverKinds: ["openai-compatible"],
      allowedEndpoint: "https://openrouter.ai/api/v1",
    });
    expect(offer.allowedEndpoint).toBe("https://openrouter.ai/api/v1");
    expect(() =>
      decodeSubscriptionOAuthOffer({
        descriptor: {
          descriptorId: "openrouter",
          dialect: "openrouter-pkce",
          flow: "authorization-code-pkce",
          authorizationEndpoint: "https://openrouter.ai/auth",
          tokenEndpoint: "https://openrouter.ai/api/v1/auth/keys",
          scopes: [],
          termsId: "openrouter-terms-1",
        },
        accountLabel: "OpenRouter account",
        termsSummary: "Terms.",
        driverKinds: ["openai-compatible"],
      }),
    ).toThrow();
  });
});
