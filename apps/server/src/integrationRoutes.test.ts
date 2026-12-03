import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIntegrationRouteHandler } from "./integrationRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";

const store = { authenticateAuthority: vi.fn() };
const service = {
  snapshot: vi.fn(async () => ({ state: "unauthorized", capabilities: [] })),
  accountsSnapshot: vi.fn(async () => ({ accounts: [], oauthConfigured: true })),
  execute: vi.fn(),
  executeOperation: vi.fn(async () => ({
    kind: "ok" as const,
    value: { rows: [], hasNextPage: false },
  })),
  completeAuthorization: vi.fn(async () => ({ kind: "stored" as const })),
  putSecret: vi.fn(async () => ({ kind: "stored" as const })),
  deleteSecret: vi.fn(async () => undefined),
  adoptLegacyPersonalCredential: vi.fn(async () => ({ kind: "stored" as const })),
};

function request(path = "/api/integrations/linear/authentication", method = "GET") {
  return new Request(`http://127.0.0.1${path}`, {
    method,
    headers: { origin: "http://127.0.0.1" },
  });
}

function createHandler() {
  return createIntegrationRouteHandler({
    service: service as never,
    windowAuthorityStore: store as never,
  });
}

function bindLocalWindow(value: Request) {
  bindPrincipalRouteContext(value, {
    principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
    scopeId: "window" as never,
  });
}

describe("integration authentication routes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("falls through when the Linear integration is not effective", async () => {
    const handler = createIntegrationRouteHandler({
      service: service as never,
      windowAuthorityStore: store as never,
      isEffective: (slug) => slug !== "linear",
    });
    const value = request();
    bindLocalWindow(value);
    expect(await handler(value)).toBeUndefined();
    expect(service.snapshot).not.toHaveBeenCalled();
  });

  it("returns a snapshot to the authenticated local window", async () => {
    const handler = createHandler();
    const value = request();
    bindLocalWindow(value);
    const response = await handler(value);
    expect(response?.status).toBe(200);
    expect((await response?.arrayBuffer())?.byteLength).toBeLessThanOrEqual(4_096);
    expect(service.snapshot).toHaveBeenCalledWith("linear", expect.anything());
  });

  it("refuses authentication commands from a remote device", async () => {
    const handler = createHandler();
    const value = new Request("http://127.0.0.1/api/integrations/linear/authentication/commands", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ kind: "setup" }),
    });
    bindPrincipalRouteContext(value, {
      principal: {
        kind: "remote-device",
        hostId: "host",
        deviceId: "device",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session",
      } as never,
      scopeId: "scope" as never,
    });
    const response = await handler(value);
    expect(response?.status).toBe(403);
    expect((await response?.arrayBuffer())?.byteLength).toBeLessThanOrEqual(4_096);
    expect(service.execute).not.toHaveBeenCalled();
  });

  it("stores a personal API key without returning it", async () => {
    const handler = createHandler();
    const value = new Request("http://127.0.0.1/api/integrations/linear/secrets", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({
        kind: "put",
        scope: "personal-api-key",
        credential: "lin_api_abcdefghijklmnop1234",
      }),
    });
    bindLocalWindow(value);
    const response = await handler(value);
    expect(response?.status).toBe(200);
    expect(service.putSecret).toHaveBeenCalledWith(
      "linear",
      "personal-api-key",
      "lin_api_abcdefghijklmnop1234",
      undefined,
    );
    expect(await response?.text()).not.toContain("lin_api_");
  });

  it("routes a read-only issue operation without returning token material", async () => {
    const handler = createHandler();
    const value = new Request("http://127.0.0.1/api/integrations/linear/operations", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({
        kind: "operation",
        operationId: "list-issues",
        input: { search: "browse" },
      }),
    });
    bindLocalWindow(value);
    const response = await handler(value);
    expect(response?.status).toBe(200);
    expect(service.executeOperation).toHaveBeenCalledWith(
      "linear",
      { kind: "operation", operationId: "list-issues", input: { search: "browse" } },
      expect.anything(),
    );
    const text = await response?.text();
    expect(text).not.toMatch(/lin_api_|access_token|refresh_token/);
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(512 * 1_024);
  });

  it("refuses a Linear issue write from any client, the local window included", async () => {
    const handler = createHandler();
    for (const operationId of ["set-issue-state", "comment-issue", "create-issue"]) {
      const value = new Request("http://127.0.0.1/api/integrations/linear/operations", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
        body: JSON.stringify({ kind: "operation", operationId, input: { id: "lin-1" } }),
      });
      bindLocalWindow(value);
      expect((await handler(value))?.status).toBe(403);
    }
    expect(service.executeOperation).not.toHaveBeenCalled();
  });

  it("allows a remote device to read issues and refuses authentication-shaped bodies", async () => {
    const handler = createHandler();
    const read = new Request("http://127.0.0.1/api/integrations/linear/operations", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ kind: "operation", operationId: "list-issues", input: {} }),
    });
    bindPrincipalRouteContext(read, {
      principal: {
        kind: "remote-device",
        hostId: "host",
        deviceId: "device",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session",
      } as never,
      scopeId: "scope" as never,
    });
    expect((await handler(read))?.status).toBe(200);

    const invalid = new Request("http://127.0.0.1/api/integrations/linear/operations", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ kind: "authenticate", command: { kind: "setup" } }),
    });
    bindLocalWindow(invalid);
    expect((await handler(invalid))?.status).toBe(400);
    expect(service.execute).not.toHaveBeenCalled();

    const pairedAuth = new Request(
      "http://127.0.0.1/api/integrations/linear/authentication/commands",
      {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
        body: JSON.stringify({ kind: "setup" }),
      },
    );
    bindPrincipalRouteContext(pairedAuth, {
      principal: {
        kind: "remote-device",
        hostId: "host",
        deviceId: "device",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session",
        admittedBy: "host-person",
      } as never,
      scopeId: "scope" as never,
    });
    service.execute.mockResolvedValueOnce({ state: "unauthorized", capabilities: [] });
    expect((await handler(pairedAuth))?.status).toBe(200);
    expect(service.execute).toHaveBeenCalledOnce();
  });

  it("lists connected accounts on GET /accounts and forwards accountRef on operations and logout", async () => {
    const handler = createHandler();
    const accountsReq = request("/api/integrations/linear/accounts", "GET");
    bindLocalWindow(accountsReq);
    const accountsRes = await handler(accountsReq);
    expect(accountsRes?.status).toBe(200);
    expect(service.accountsSnapshot).toHaveBeenCalledWith("linear", expect.anything());

    const opReq = new Request("http://127.0.0.1/api/integrations/linear/operations", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({
        kind: "operation",
        operationId: "list-issues",
        input: {},
        accountRef: "acct-work",
      }),
    });
    bindLocalWindow(opReq);
    expect((await handler(opReq))?.status).toBe(200);
    expect(service.executeOperation).toHaveBeenCalledWith(
      "linear",
      { kind: "operation", operationId: "list-issues", input: {}, accountRef: "acct-work" },
      expect.anything(),
    );

    const adoptReq = new Request("http://127.0.0.1/api/integrations/linear/secrets", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ kind: "adopt-legacy", scope: "personal-api-key" }),
    });
    bindLocalWindow(adoptReq);
    expect((await handler(adoptReq))?.status).toBe(200);
    expect(service.adoptLegacyPersonalCredential).toHaveBeenCalledWith("linear", expect.anything());
  });
});
