import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIssueActionRouteHandler } from "./issueActionRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";

const service = {
  act: vi.fn(async () => ({ status: "done" as const })),
  readContext: vi.fn(async () => ({
    status: "refused" as const,
    reason: "not-connected" as const,
  })),
};
const windowAuthorityStore = {
  authenticateAuthority: vi.fn(() => {
    throw new Error("no window capability");
  }),
} as any;
const handler = createIssueActionRouteHandler({ service, windowAuthorityStore });

const command = {
  kind: "comment",
  requestId: "11111111-1111-4111-8111-111111111111",
  forge: "github",
  owner: "acme",
  name: "app",
  number: 7,
  body: "Hi",
};
const query = { forge: "github", owner: "acme", name: "app", number: 7 };

/** What a paired device's revocation aborts. */
let authority = new AbortController();

function post(path: string, body: unknown, principal?: object, init: RequestInit = {}) {
  const request = new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
  if (principal !== undefined) {
    bindPrincipalRouteContext(request, {
      principal: principal as any,
      scopeId: "scope" as any,
      authorityEnded: authority.signal,
    });
  }
  return handler(request);
}

const window = { kind: "local-window", windowId: "window", capabilityGeneration: 1 };
const deviceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const device = {
  kind: "remote-device",
  hostId: "host",
  deviceId,
  admittedBy: "host-person",
  credentialGeneration: 1,
  origin: "https://remote.test",
  protocolVersion: 1,
  capabilityDigest: "a".repeat(64),
  sessionId: "session",
};

describe("issue action routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authority = new AbortController();
  });

  it("tells the service when a phone may no longer answer, and not when its request ended", async () => {
    const left = new AbortController();
    await post("/api/issues/actions", command, device, { signal: left.signal });
    const [, , stillAllowed] = service.act.mock.lastCall as unknown as [
      unknown,
      unknown,
      () => boolean,
    ];
    left.abort();
    expect(stillAllowed()).toBe(true);
    authority.abort();
    expect(stillAllowed()).toBe(false);
  });

  it("answers a local window and a Full device its person paired, each journaled as itself", async () => {
    for (const [principal, actor] of [
      [window, { kind: "local-user" }],
      [device, { kind: "remote-device", deviceId }],
    ] as const) {
      expect((await post("/api/issues/actions", command, principal))?.status).toBe(200);
      expect(service.act).toHaveBeenLastCalledWith(
        command,
        expect.objectContaining(actor),
        expect.any(Function),
      );
      expect((await post("/api/issues/action-context", query, principal))?.status).toBe(200);
    }
    expect(service.readContext).toHaveBeenCalledTimes(2);
  });

  it("refuses everybody else before the service hears of it", async () => {
    for (const principal of [
      { ...device, accessLevel: "read-only" },
      { ...device, accessLevel: "approve-and-steer" },
      { ...device, admittedBy: "hub-roster" },
      { ...device, origin: "octant-agent-access" },
      { kind: "provider", providerInstanceId: "provider" },
    ]) {
      expect((await post("/api/issues/actions", command, principal))?.status).toBe(403);
      expect((await post("/api/issues/action-context", query, principal))?.status).toBe(403);
    }
    expect((await post("/api/issues/actions", command))?.status).toBe(401);
    expect(service.act).not.toHaveBeenCalled();
    expect(service.readContext).not.toHaveBeenCalled();
  });

  it("refuses anything outside the exact action set, and never with 404", async () => {
    for (const body of [
      "{",
      { ...command, kind: "delete" },
      { ...command, arguments: ["--web"] },
      { ...command, owner: "acme/app" },
      { ...command, body: "  " },
      { ...command, body: "x".repeat(16 * 1024 + 1) },
      { ...command, requestId: "again" },
      { ...command, kind: "labels", add: ["a"], remove: ["a"] },
      { ...command, kind: "labels", add: [], remove: [] },
    ]) {
      expect((await post("/api/issues/actions", body, window))?.status).toBe(400);
    }
    expect((await post("/api/issues/actions", "x".repeat(41 * 1024), window))?.status).toBe(413);
    expect((await post("/api/issues/actions?x=1", command, window))?.status).toBe(400);
    expect(service.act).not.toHaveBeenCalled();
    service.act.mockRejectedValueOnce(new Error("disk"));
    expect((await post("/api/issues/actions", command, window))?.status).toBe(503);
    expect(await post("/api/issues/other", command, window)).toBeUndefined();
  });
});
