import { describe, expect, it, vi } from "vitest";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import { createGitlabRouteHandler } from "./gitlabRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

const snapshot: GitlabConnectionSnapshot = {
  glab: { status: "missing" },
  minimumGlabVersion: "1.130.0",
  gitlabVersionFloor: "19.4",
  hosts: [],
};

function setup(isEffective = true) {
  const service = {
    snapshot: vi.fn(async () => snapshot),
    checkAgain: vi.fn(async () => snapshot),
  };
  const handler = createGitlabRouteHandler({
    service,
    windowAuthorityStore: {} as WindowAuthorityStore,
    isEffective: () => isEffective,
  });
  return { service, handler };
}

function request(path: string, method: string, principal: unknown): Request {
  const value = new Request(`http://127.0.0.1${path}`, {
    method,
    headers: { origin: "http://127.0.0.1" },
  });
  // Test principals are plain objects; the route reads only their shape.
  bindPrincipalRouteContext(value, { principal: principal as never, scopeId: "scope" as never });
  return value;
}

const window = { kind: "local-window", windowId: "window", capabilityGeneration: 1 };

describe("GitLab connection routes", () => {
  it("reads Settings › GitLab, and Check again clears the caches before reading", async () => {
    const { service, handler } = setup();
    const read = await handler(request("/api/gitlab/connection", "GET", window));
    expect(read?.status).toBe(200);
    await expect(read?.json()).resolves.toEqual(snapshot);
    const check = await handler(request("/api/gitlab/connection/check", "POST", window));
    expect(check?.status).toBe(200);
    expect(service.snapshot).toHaveBeenCalledOnce();
    expect(service.checkAgain).toHaveBeenCalledOnce();
  });

  it("answers nothing while the GitLab plugin is switched off", async () => {
    const { service, handler } = setup(false);
    expect(await handler(request("/api/gitlab/connection", "GET", window))).toBeUndefined();
    expect(service.snapshot).not.toHaveBeenCalled();
  });

  it("refuses a provider and an agent grant before any glab read", async () => {
    const { service, handler } = setup();
    const principals = [
      { kind: "provider", providerInstanceId: "provider" },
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
      const answer = await handler(request("/api/gitlab/connection/check", "POST", principal));
      expect(answer?.status).toBe(403);
    }
    expect(service.checkAgain).not.toHaveBeenCalled();
  });

  it("refuses a write to the read route and a read of the check route", async () => {
    const { service, handler } = setup();
    expect((await handler(request("/api/gitlab/connection", "POST", window)))?.status).toBe(400);
    expect((await handler(request("/api/gitlab/connection/check", "GET", window)))?.status).toBe(
      400,
    );
    expect(service.snapshot).not.toHaveBeenCalled();
    expect(service.checkAgain).not.toHaveBeenCalled();
  });
});
