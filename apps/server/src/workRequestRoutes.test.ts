import {
  decodeWorkRequest,
  decodeWorkRequestId,
  decodeWorkThreadId,
  decodeProjectId,
  decodeWindowId,
  type WorkRequestCommandResult,
  type WorkRequestList,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { HubGrant } from "@octant/contracts";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createWorkRequestRouteHandler } from "./workRequestRoutes";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = decodeWorkThreadId("00000000-0000-4000-8000-000000000902");
const requestId = decodeWorkRequestId("00000000-0000-4000-8000-000000000903");

const pendingRequest = decodeWorkRequest({
  requestId,
  projectId,
  threadId,
  providerInstanceId: "00000000-0000-4000-8000-000000000905",
  providerSessionId: "00000000-0000-4000-8000-000000000906",
  providerRequestId: "provider-req-1",
  detail: { kind: "approval", action: "run-terminal-command", description: "Run `bun install`." },
  status: "pending",
  requestedAt: "2026-08-10T08:00:00.000Z",
  version: 1,
});

describe("Work request routes", () => {
  it("rejects missing window capability on list", async () => {
    const route = routeFixture();
    const response = await route(
      new Request(`http://127.0.0.1/api/work/requests?projectId=${projectId}`),
    );
    expect(response?.status).toBe(401);
  });

  it("lists pending requests for an authenticated window", async () => {
    const list = vi.fn(async (): Promise<WorkRequestList> => ({ requests: [pendingRequest] }));
    const route = routeFixture({ list });
    const response = await route(request(`/api/work/requests?projectId=${projectId}`));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ requests: [pendingRequest] });
    expect(list).toHaveBeenCalledWith(windowId, projectId, undefined);
  });

  it("scopes the list by threadId when supplied", async () => {
    const list = vi.fn(async (): Promise<WorkRequestList> => ({ requests: [pendingRequest] }));
    const route = routeFixture({ list });
    await route(request(`/api/work/requests?projectId=${projectId}&threadId=${threadId}`));
    expect(list).toHaveBeenCalledWith(windowId, projectId, threadId);
  });

  it("rejects a list request missing projectId", async () => {
    const route = routeFixture();
    const response = await route(request("/api/work/requests"));
    expect(response?.status).toBe(400);
  });

  it("attributes person-only answers to an authenticated window or its paired Full device, never an agent", async () => {
    const execute = vi.fn(
      async (): Promise<WorkRequestCommandResult> => ({
        kind: "work-request-resolved",
        request: {
          ...pendingRequest,
          status: "resolved",
          resolution: { kind: "approval", approved: true },
          settledAt: "2026-08-10T08:05:00.000Z",
          version: 2,
        } as never,
      }),
    );
    const route = routeFixture({ execute });
    const command = {
      kind: "resolve-work-request",
      requestId,
      expectedVersion: 1,
      resolution: { kind: "approval", approved: true },
    };
    const response = await route(
      request("/api/work/requests/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      }),
    );
    expect(response?.status).toBe(200);
    // A window on this host speaks for the person, who alone answers a secret question.
    expect(execute).toHaveBeenCalledWith(
      windowId,
      command,
      { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      "user",
    );
    for (const principal of ["full", "agent"] as const) {
      const sent = request("/api/work/requests/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindDevice(sent, principal);
      expect((await route(sent))?.status).toBe(200);
      expect(execute).toHaveBeenLastCalledWith(
        expect.anything(),
        command,
        expect.anything(),
        principal === "full" ? "user" : "agent",
      );
    }
  });

  it("maps request failures to typed HTTP responses", async () => {
    const execute = vi.fn(async () => {
      throw requestFailure("not-found", "Work request was not found.");
    });
    const route = routeFixture({ execute });
    const response = await route(
      request("/api/work/requests/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "cancel-work-request",
          requestId,
          expectedVersion: 1,
        }),
      }),
    );
    expect(response?.status).toBe(404);
    expect(await response?.json()).toEqual({
      code: "not-found",
      message: "Work request was not found.",
    });
  });

  it("a hub-introduced device answers a Work approval or question only in a Project the member's Act item names", async () => {
    const execute = vi.fn(async () => ({
      kind: "work-request-cancelled",
      request: {
        ...pendingRequest,
        status: "cancelled",
        settledAt: "2026-08-10T08:05:00.000Z",
        version: 2,
      },
    }));
    const otherRequestId = "00000000-0000-4000-8000-0000000009c3";
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [projectId] },
    };
    const route = routeFixture(
      { execute },
      {
        hubActScope: () =>
          hubActScopeFromSpokeLink({
            status: () => ({ membership: "member", grant: grant.current }) as never,
          }),
        // The named request is in the named Project; the other in another.
        requestProjectId: (id: string) =>
          id === String(requestId) ? String(projectId) : "30000000-0000-4000-8000-0000000000cc",
      },
    );
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009c0";
    const answer = (id: string, admittedBy: "host-person" | "hub-roster" = "hub-roster") => {
      const remote = request("/api/work/requests/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "cancel-work-request", requestId: id, expectedVersion: 1 }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-0000000009c1" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    expect((await route(answer(String(requestId))))?.status).toBe(200);
    const unnamed = await route(answer(otherRequestId));
    expect(unnamed?.status).toBe(403);
    expect(await unnamed?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot answer approvals or questions in it here.",
    });
    expect(execute).toHaveBeenCalledOnce();

    // Unticking Act refuses the next answer; a device the member's own person
    // paired answers anywhere, as before.
    grant.current = { items: ["roster", "introduce"], actProjects: [] };
    const unticked = await route(answer(String(requestId)));
    expect(unticked?.status).toBe(403);
    expect(await unticked?.json()).toMatchObject({
      message:
        "This computer has not ticked Act for its hub, so a device the hub introduced cannot answer approvals or questions here.",
    });
    expect((await route(answer(otherRequestId, "host-person")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  // One read carries both marks: the reason (Decline with a reason) and the
  // session answer (Allow for this session).
  it.each([
    "says what an ask can be answered with only to a reader that asked for it, and never to an agent",
    "offers Allow for this session to every reader that asked for it, and never to an agent",
  ])("%s", async () => {
    const marked = decodeWorkRequest({
      ...pendingRequest,
      detail: { ...pendingRequest.detail, answers: { reason: true, session: "offered" } },
    });
    const list = vi.fn(async (): Promise<WorkRequestList> => ({ requests: [marked] }));
    const route = routeFixture({ list });
    const read = async (query: string, principal?: "agent" | "steer") => {
      const listed = request(`/api/work/requests?projectId=${projectId}${query}`);
      if (principal !== undefined) bindDevice(listed, principal);
      const response = await route(listed);
      expect(response?.status).toBe(200);
      const list = (await response?.json()) as WorkRequestList | undefined;
      return list?.requests[0]?.detail;
    };
    expect(await read("")).not.toHaveProperty("answers");
    expect(await read("&reads=approval-answers")).toMatchObject({
      answers: { reason: true, session: "offered" },
    });
    expect(await read("&reads=approval-answers", "steer")).toMatchObject({
      answers: { reason: true, session: "offered" },
    });
    expect(await read("&reads=approval-answers", "agent")).not.toHaveProperty("answers");
    expect(list).toHaveBeenCalledWith(windowId, projectId, undefined);
  });

  it("hands on a reason from a device paired at Full or at Approve and steer, and from a hub-introduced device within its Act item", async () => {
    const execute = vi.fn(
      async (): Promise<WorkRequestCommandResult> => ({
        kind: "work-request-resolved",
        request: {
          ...pendingRequest,
          status: "resolved",
          resolution: { kind: "approval", approved: false },
          settledAt: "2026-08-10T08:05:00.000Z",
          version: 2,
        } as never,
        declineReason: "delivered",
      }),
    );
    const route = routeFixture(
      { execute },
      {
        hubActScope: () =>
          hubActScopeFromSpokeLink({
            status: () =>
              ({
                membership: "member",
                grant: { items: ["roster", "introduce", "act"], actProjects: [projectId] },
              }) as never,
          }),
        requestProjectId: () => String(projectId),
      },
    );
    const command = {
      kind: "resolve-work-request",
      requestId,
      expectedVersion: 1,
      resolution: { kind: "approval", approved: false },
      declineReason: "Use the staging bucket.",
    };
    for (const principal of ["full", "steer", "hub"] as const) {
      const sent = request("/api/work/requests/commands?reads=approval-answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindDevice(sent, principal);
      const response = await route(sent);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ declineReason: "delivered" });
      expect(execute).toHaveBeenLastCalledWith(
        expect.anything(),
        command,
        expect.anything(),
        expect.anything(),
      );
    }
  });

  it("rejects a request that supplies window identity", async () => {
    const route = routeFixture();
    const response = await route(
      request(`/api/work/requests?projectId=${projectId}&windowId=sneaky`),
    );
    expect(response?.status).toBe(400);
  });

  it("never exposes host paths or authority tokens in list responses", async () => {
    const route = routeFixture({
      list: async () => ({ requests: [pendingRequest] }),
    });
    const body = JSON.stringify(
      await (await route(request(`/api/work/requests?projectId=${projectId}`)))?.json(),
    );
    expect(body).not.toMatch(/canonicalRoot|bindingReceipt|file:|\\\\/);
  });
});

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

function bindDevice(sent: Request, kind: "full" | "steer" | "hub" | "agent"): void {
  const deviceId = "00000000-0000-4000-8000-0000000009d0";
  bindPrincipalRouteContext(sent, {
    principal: {
      ...createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: kind === "agent" ? "octant-agent-access" : "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-0000000009d1" as never,
        admittedBy: kind === "hub" ? "hub-roster" : "host-person",
      }),
      ...(kind === "steer" ? { accessLevel: "approve-and-steer" } : {}),
    } as never,
    scopeId: deviceId as never,
  });
}

function routeFixture(
  overrides: Record<string, unknown> = {},
  dependencies: Record<string, unknown> = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const service = {
    list: vi.fn(async () => ({ requests: [] })),
    execute: vi.fn(async () => ({
      kind: "work-request-cancelled",
      request: {
        ...pendingRequest,
        status: "cancelled",
        settledAt: "2026-08-10T08:05:00.000Z",
        version: 2,
      },
    })),
    ...overrides,
  };
  return createWorkRequestRouteHandler({
    service: service as never,
    windowAuthorityStore: store,
    now: () => 1,
    ...dependencies,
  });
}

function requestFailure(
  code: "not-found" | "unauthorized",
  message: string,
): Error & { failure: unknown } {
  const error = new Error(message) as Error & { failure: unknown };
  error.failure = { code, message };
  return error;
}
