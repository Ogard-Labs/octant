import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGithubRouteHandler } from "./githubRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";

const store = { authenticateAuthority: vi.fn() } as any;
const service = {
  snapshot: vi.fn(async () => ({ state: "unauthorized", capabilities: [] })),
  profiles: vi.fn(async () => ({ status: "ready", profiles: [] })),
  execute: vi.fn(),
} as any;
const catalogue = {
  read: vi.fn(async () => ({
    kind: "recent-repositories",
    rows: [],
  })),
  recordRecentRepository: vi.fn(async () => ({
    kind: "recent-repositories",
    rows: [],
  })),
} as any;
function request(path = "/api/github/authentication", method = "GET") {
  return new Request(`http://127.0.0.1${path}`, {
    method,
    headers: { origin: "http://127.0.0.1" },
  });
}
function createHandler() {
  return createGithubRouteHandler({ service, catalogue, windowAuthorityStore: store });
}
function jsonRequest(path: string, body: unknown) {
  return new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
    body: JSON.stringify(body),
  });
}
function bindLocalWindow(value: Request) {
  bindPrincipalRouteContext(value, {
    principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
    scopeId: "window" as any,
  });
}

describe("GitHub authentication routes", () => {
  beforeEach(() => vi.clearAllMocks());
  it("falls through when the GitHub integration is not effective", async () => {
    const handler = createGithubRouteHandler({
      service,
      catalogue,
      windowAuthorityStore: store,
      isEffective: () => false,
    });
    const value = request();
    bindPrincipalRouteContext(value, {
      principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
      scopeId: "window" as any,
    });
    expect(await handler(value)).toBeUndefined();
    expect(service.snapshot).not.toHaveBeenCalled();
  });

  it("returns a normalized snapshot to the authenticated local window", async () => {
    const handler = createHandler();
    const value = request();
    bindPrincipalRouteContext(value, {
      principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
      scopeId: "window" as any,
    });
    expect((await handler(value))?.status).toBe(200);
    expect(service.snapshot).toHaveBeenCalledOnce();
  });
  it("allows an authenticated paired user to read owning-host account capability state", async () => {
    const handler = createHandler();
    const value = request();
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
      } as any,
      scopeId: "scope" as any,
    });
    expect((await handler(value))?.status).toBe(200);
    expect(service.snapshot).toHaveBeenCalledOnce();
  });

  it("honors the advertised HEAD authentication snapshot route", async () => {
    const handler = createHandler();
    const value = request("/api/github/authentication", "HEAD");
    bindPrincipalRouteContext(value, {
      principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
      scopeId: "window" as any,
    });

    const response = await handler(value);

    expect(response?.status).toBe(200);
    expect(response?.headers.get("access-control-allow-methods")).toContain("HEAD");
    expect(service.snapshot).toHaveBeenCalledOnce();
  });

  it("returns invalid rather than unavailable for malformed authentication commands", async () => {
    const handler = createHandler();
    const value = new Request("http://127.0.0.1/api/github/authentication/commands", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ kind: "setup", confirmation: "no" }),
    });
    bindPrincipalRouteContext(value, {
      principal: { kind: "local-window", windowId: "window", capabilityGeneration: 1 },
      scopeId: "window" as any,
    });

    expect((await handler(value))?.status).toBe(400);
    expect(service.execute).not.toHaveBeenCalled();
  });
});

describe("GitHub catalogue routes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("dispatches a validated catalogue read for the authenticated local window", async () => {
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/reads", {
      kind: "repositories",
      pageSize: 30,
      search: "atlas",
    });
    bindLocalWindow(value);

    const response = await handler(value);

    expect(response?.status).toBe(200);
    expect(catalogue.read).toHaveBeenCalledWith(
      { kind: "repositories", pageSize: 30, search: "atlas" },
      expect.any(AbortSignal),
    );
  });

  it("allows an authenticated host-person-paired device to read the owning host's catalogue", async () => {
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/reads", {
      kind: "issues",
      owner: "octant",
      name: "octant",
      pageSize: 10,
    });
    bindPrincipalRouteContext(value, {
      principal: {
        kind: "remote-device",
        hostId: "host",
        deviceId: "device",
        admittedBy: "host-person",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session",
      } as any,
      scopeId: "scope" as any,
    });

    expect((await handler(value))?.status).toBe(200);
    expect(catalogue.read).toHaveBeenCalledOnce();
  });

  it("rejects hub-introduced, restricted, and agent-grant principals on catalogue reads and recents", async () => {
    const handler = createHandler();
    const principals = [
      {
        kind: "remote-device",
        hostId: "host",
        deviceId: "hub-guest",
        admittedBy: "hub-roster",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session-guest",
      },
      {
        kind: "remote-device",
        hostId: "host",
        deviceId: "restricted-phone",
        admittedBy: "host-person",
        accessLevel: "read-only",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session-ro",
      },
      {
        kind: "remote-device",
        hostId: "host",
        deviceId: "agent-grant",
        admittedBy: "host-person",
        origin: "octant-agent-access",
        credentialGeneration: 1,
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session-agent",
      },
    ];
    for (const principal of principals) {
      const readReq = jsonRequest("/api/github/catalogue/reads", {
        kind: "repositories",
        pageSize: 10,
      });
      bindPrincipalRouteContext(readReq, { principal: principal as any, scopeId: "scope" as any });
      expect((await handler(readReq))?.status).toBe(403);

      const recentsReq = jsonRequest("/api/github/catalogue/recents", {
        nodeId: "R_1",
      });
      bindPrincipalRouteContext(recentsReq, {
        principal: principal as any,
        scopeId: "scope" as any,
      });
      expect((await handler(recentsReq))?.status).toBe(403);

      const authCmdReq = jsonRequest("/api/github/authentication/commands", {
        kind: "logout",
      });
      bindPrincipalRouteContext(authCmdReq, {
        principal: principal as any,
        scopeId: "scope" as any,
      });
      expect((await handler(authCmdReq))?.status).toBe(403);
    }
    expect(catalogue.read).not.toHaveBeenCalled();
    expect(catalogue.recordRecentRepository).not.toHaveBeenCalled();
    expect(service.execute).not.toHaveBeenCalled();
  });

  it("rejects non-user principals before any GitHub read", async () => {
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/reads", {
      kind: "repositories",
      pageSize: 30,
    });
    bindPrincipalRouteContext(value, {
      principal: { kind: "provider", providerInstanceId: "provider" } as any,
      scopeId: "scope" as any,
    });

    expect((await handler(value))?.status).toBe(403);
    expect(catalogue.read).not.toHaveBeenCalled();
  });

  it("rejects raw endpoint or field selection as invalid before the service", async () => {
    const handler = createHandler();
    for (const body of [
      { kind: "repositories", pageSize: 30, endpoint: "/user/repos" },
      { kind: "issues", owner: "octant", name: "octant", pageSize: 10, fields: ["x"] },
      { kind: "mutate" },
      "text",
    ]) {
      const value = jsonRequest("/api/github/catalogue/reads", body);
      bindLocalWindow(value);
      expect((await handler(value))?.status).toBe(400);
    }
    expect(catalogue.read).not.toHaveBeenCalled();
  });

  it("only accepts POST for catalogue reads", async () => {
    const handler = createHandler();
    const value = request("/api/github/catalogue/reads", "GET");
    bindLocalWindow(value);
    expect((await handler(value))?.status).toBe(400);
    expect(catalogue.read).not.toHaveBeenCalled();
  });

  it("records an explicit recent selection through the strict command", async () => {
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/recents", {
      kind: "record-recent-repository",
      nodeId: "R_kgDOG8x1Aa",
    });
    bindLocalWindow(value);

    expect((await handler(value))?.status).toBe(200);
    expect(catalogue.recordRecentRepository).toHaveBeenCalledWith(
      { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
      expect.any(AbortSignal),
    );
  });

  it("rejects recents commands with extra fields", async () => {
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/recents", {
      kind: "record-recent-repository",
      nodeId: "R_kgDOG8x1Aa",
      cloneUrl: "https://github.com/x/y.git",
    });
    bindLocalWindow(value);

    expect((await handler(value))?.status).toBe(400);
    expect(catalogue.recordRecentRepository).not.toHaveBeenCalled();
  });

  it("returns unavailable when the catalogue service itself fails", async () => {
    catalogue.read.mockRejectedValueOnce(new Error("boom"));
    const handler = createHandler();
    const value = jsonRequest("/api/github/catalogue/reads", {
      kind: "repositories",
      pageSize: 30,
    });
    bindLocalWindow(value);

    expect((await handler(value))?.status).toBe(503);
  });

  it("lists signed-in gh profiles for local windows and person-paired devices while refusing hub-introduced guests", async () => {
    const handler = createHandler();
    const localReq = request("/api/github/profiles", "GET");
    bindLocalWindow(localReq);
    expect((await handler(localReq))?.status).toBe(200);
    expect(service.profiles).toHaveBeenCalledTimes(1);

    const pairedReq = request("/api/github/profiles", "GET");
    bindPrincipalRouteContext(pairedReq, {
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
      } as any,
      scopeId: "scope" as any,
    });
    expect((await handler(pairedReq))?.status).toBe(200);
    expect(service.profiles).toHaveBeenCalledTimes(2);

    const guestReq = request("/api/github/profiles", "GET");
    bindPrincipalRouteContext(guestReq, {
      principal: {
        kind: "remote-device",
        hostId: "host",
        deviceId: "guest-device",
        credentialGeneration: 1,
        origin: "https://remote.test",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "guest-session",
        admittedBy: "hub-roster",
      } as any,
      scopeId: "guest-scope" as any,
    });
    expect((await handler(guestReq))?.status).toBe(403);
    expect(service.profiles).toHaveBeenCalledTimes(2);
  });
});
