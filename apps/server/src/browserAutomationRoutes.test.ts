import { BrowserFlowRuns } from "./browser/browserFlowRuns";
import { decodeBrowserFlow, decodeBrowserThreadId } from "@octant/contracts";
import type {
  BrowserAutomationSnapshot,
  HubGrant,
  ToolActionAuthority,
  WindowId,
} from "@octant/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserAutomationRouteHandler } from "./browserAutomationRoutes";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { createBrowserCredentialUseService } from "./browser/browserCredentialUseService";
import {
  decodeBrowserCredentialCandidateList,
  decodeBrowserCredentialMetadata,
  decodeBrowserCredentialTarget,
} from "@octant/contracts/browser-credential-use";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = "10000000-0000-4000-8000-000000000001" as WindowId;
const threadId = "20000000-0000-4000-8000-000000000001";
const contextId = "25000000-0000-4000-8000-000000000001";
const authority: ToolActionAuthority = {
  hostId: "30000000-0000-4000-8000-000000000001" as any,
  mode: "work",
  projectId: "40000000-0000-4000-8000-000000000001" as any,
  rootId: "50000000-0000-4000-8000-000000000001" as any,
  providerInstanceId: "60000000-0000-4000-8000-000000000001" as any,
  extension: { kind: "core" },
};
const snapshot: BrowserAutomationSnapshot = {
  status: "running",
  threadId: threadId as any,
  evidence: [],
};

function body() {
  return {
    threadId,
    action: {
      actionId: "70000000-0000-4000-8000-000000000001",
      correlationId: "80000000-0000-4000-8000-000000000001",
      capability: { id: "browser-automation", version: 1 },
      authority,
      intent: "Open an isolated browser context.",
      approval: { kind: "not-required" },
    },
    policy: {
      profileMode: "isolated",
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 300_000,
    },
  };
}

describe("browser automation routes", () => {
  let store: WindowAuthorityStore;
  let service: {
    create: ReturnType<typeof vi.fn>;
    act: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    inspect: ReturnType<typeof vi.fn>;
    inspectThread: ReturnType<typeof vi.fn>;
    releaseThread: ReturnType<typeof vi.fn>;
    takeOver: ReturnType<typeof vi.fn>;
    handBack: ReturnType<typeof vi.fn>;
  };
  let handler: ReturnType<typeof createBrowserAutomationRouteHandler>;

  beforeEach(() => {
    store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    service = {
      create: vi.fn(async () => snapshot),
      act: vi.fn(async () => snapshot),
      cancel: vi.fn(async () => snapshot),
      stop: vi.fn(async () => snapshot),
      inspect: vi.fn(() => snapshot),
      inspectThread: vi.fn(() => snapshot),
      releaseThread: vi.fn(async () => ({ status: "ready", threadId, evidence: [] })),
      takeOver: vi.fn(() => ({ ...snapshot, waitingForPerson: "take-over" })),
      handBack: vi.fn(() => snapshot),
    };
    handler = createBrowserAutomationRouteHandler({
      service: service as any,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
  });

  it("reads Browser admission only after the window can inspect its thread", async () => {
    const availability = vi.fn(() => ({
      status: "omitted" as const,
      reason: "no-tool-transport" as const,
    }));
    let admitted = true;
    const read = createBrowserAutomationRouteHandler({
      service: {
        create: async () => snapshot,
        act: async () => snapshot,
        cancel: async () => snapshot,
        stop: async () => snapshot,
        inspect: () => snapshot,
        inspectThread: () => snapshot,
        releaseThread: async () => snapshot,
      },
      agentAvailability: availability,
      authority: { canAccessWindow: () => admitted, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const request = () =>
      new Request("http://127.0.0.1/api/browser/contexts/current", {
        method: "POST",
        headers: { "x-octant-window-capability": capability },
        body: JSON.stringify({ threadId }),
      });
    const response = await read(request());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      agentAvailability: { status: "omitted", reason: "no-tool-transport" },
    });
    expect(availability).toHaveBeenCalledTimes(1);
    admitted = false;
    expect((await read(request()))?.status).toBe(403);
    expect(availability).toHaveBeenCalledTimes(1);
  });

  describe("task default profile transaction", () => {
    const choice = { threadId, mode: "work", expectedVersion: 1, profile: "personal" };
    const post = (path: string, value: unknown) =>
      new Request(`http://127.0.0.1/api/browser/${path}`, {
        method: "POST",
        headers: { "x-octant-window-capability": capability },
        body: JSON.stringify(value),
      });
    function fixture() {
      let version = 1;
      let model = "model-a";
      let profile = "private" as "private" | "personal";
      const save = vi.fn(async (_windowId, _command, commit) => {
        commit(() => {
          version += 1;
          profile = "personal";
        });
        return { status: "saved" as const };
      });
      const bind = vi.fn();
      const switchTaskProfile = vi.fn(async (input) => {
        expect(input.isCurrent()).toBe(true);
        expect(input.profile).toEqual({ kind: "personal" });
        const saved = await input.save((persist: () => void) => {
          persist();
          return true;
        });
        if (saved.status === "refused") return saved;
        input.bind(contextId, authority);
        return { status: "changed", browser: snapshot };
      });
      const read = vi.fn(() => ({ version: version as never, modelId: model, profile }));
      const handler = createBrowserAutomationRouteHandler({
        service: { ...service, switchTaskProfile } as any,
        taskProfiles: { read, save, bind },
        authority: { canAccessWindow: () => true, resolve: () => authority },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      return {
        handler,
        save,
        bind,
        read,
        switchTaskProfile,
        edit: () => {
          version += 1;
          model = "model-b";
        },
      };
    }
    it("reads only the task selection and saves through the shared switch boundary", async () => {
      const f = fixture();
      const current = await f.handler(post("task-profile/current", { threadId, mode: "work" }));
      expect(await current?.json()).toMatchObject({ threadId, version: 1, profile: "private" });
      const changed = await f.handler(post("task-profile", choice));
      expect(changed?.status).toBe(200);
      expect(await changed?.json()).toMatchObject({
        selection: { profile: "personal", version: 2 },
      });
      expect(f.save).toHaveBeenCalledOnce();
      expect(f.bind).toHaveBeenCalledWith(contextId, "model-a", authority);
      // The switch's record carries the request's own actor.
      expect(f.switchTaskProfile.mock.calls[0]?.[0]).toMatchObject({
        actor: { kind: "local-user" },
      });
    });
    it("detects a concurrent task/model edit while staging", async () => {
      const f = fixture();
      f.switchTaskProfile.mockImplementationOnce(async (input) => {
        f.edit();
        expect(input.isCurrent()).toBe(false);
        return {
          status: "refused",
          failure: { category: "stale", message: "Task changed." },
        } as any;
      });
      expect((await f.handler(post("task-profile", choice)))?.status).toBe(409);
      expect(f.save).not.toHaveBeenCalled();
      expect(f.bind).not.toHaveBeenCalled();
    });
    it("refuses stale versions and strict extra fields before creating any context", async () => {
      const f = fixture();
      expect(
        (await f.handler(post("task-profile", { ...choice, expectedVersion: 2 })))?.status,
      ).toBe(409);
      expect((await f.handler(post("task-profile", { ...choice, cookies: "never" })))?.status).toBe(
        400,
      );
      expect(f.switchTaskProfile).not.toHaveBeenCalled();
    });
    it("refuses paired devices before reading the stored selection", async () => {
      const f = fixture();
      const request = post("task-profile/current", { threadId, mode: "work" });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          hostId: "local" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
        }),
        scopeId: windowId,
      } as any);
      expect((await f.handler(request))?.status).toBe(403);
      expect(f.read).not.toHaveBeenCalled();
    });
  });

  it("refuses login-permission commands from an unauthenticated, outside or hub-only caller and decodes them strictly", async () => {
    const execute = vi.fn(async () => ({ kind: "browser-credential-grants" as const, grants: [] }));
    const login = createBrowserAutomationRouteHandler({
      service: {
        create: async () => snapshot,
        act: async () => snapshot,
        cancel: async () => snapshot,
        stop: async () => snapshot,
        inspect: () => snapshot,
        inspectThread: () => snapshot,
        releaseThread: async () => snapshot,
      },
      credentialUse: { execute },
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 4096,
    });
    const payload = { kind: "list-browser-credential-grants", contextId, threadId, mode: "work" };
    const request = (host: string, authenticated = true, data: object = payload) =>
      new Request(`http://${host}/api/browser/credential-use`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authenticated ? { "x-octant-window-capability": capability } : {}),
        },
        body: JSON.stringify(data),
      });
    expect((await login(request("127.0.0.1", false)))?.status).toBe(401);
    expect((await login(request("outside.example")))?.status).toBe(403);
    const paired = request("127.0.0.1");
    bindPrincipalRouteContext(paired, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "90000000-0000-4000-8000-000000000001" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "a1000000-0000-4000-8000-000000000001" as never,
      }),
      scopeId: windowId,
    });
    expect((await login(paired))?.status).toBe(403);
    expect(
      (await login(request("127.0.0.1", true, { ...payload, topOrigin: "https://forged.example" })))
        ?.status,
    ).toBe(400);
    expect(
      (
        await login(
          request("127.0.0.1", true, {
            kind: "confirm-browser-credential-fill",
            contextId,
            threadId,
            mode: "work",
            planId: contextId,
            password: "fixture-private",
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await login(
          request("127.0.0.1", true, {
            kind: "stage-browser-credential-fill",
            contextId,
            threadId,
            mode: "work",
            planId: contextId,
          }),
        )
      )?.status,
    ).toBe(400);
    expect(execute).not.toHaveBeenCalled();
    const response = await login(request("127.0.0.1"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ kind: "browser-credential-grants", grants: [] });
    expect(execute).toHaveBeenCalledWith(windowId, payload, expect.any(AbortSignal));
  });

  it("rejects an unauthenticated browser scope request", async () => {
    const response = await handler(
      new Request("http://127.0.0.1/api/browser/scope", {
        method: "POST",
        body: JSON.stringify({ threadId, mode: "work" }),
      }),
    );
    expect(response?.status).toBe(401);
  });

  it("rejects a scope and context create from a window without that thread Project", async () => {
    const isolatedHandler = createBrowserAutomationRouteHandler({
      service: service as any,
      authority: { canAccessWindow: () => false, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const scope = await isolatedHandler(
      new Request("http://127.0.0.1/api/browser/scope", {
        method: "POST",
        headers,
        body: JSON.stringify({ threadId, mode: "work" }),
      }),
    );
    expect(scope?.status).toBe(403);

    const created = await isolatedHandler(
      new Request("http://127.0.0.1/api/browser/contexts", {
        method: "POST",
        headers,
        body: JSON.stringify(body()),
      }),
    );
    expect(created?.status).toBe(403);
    expect(service.create).not.toHaveBeenCalled();

    const current = await isolatedHandler(
      new Request("http://127.0.0.1/api/browser/contexts/current", {
        method: "POST",
        headers,
        body: JSON.stringify({ threadId }),
      }),
    );
    expect(current?.status).toBe(403);
    expect(service.inspectThread).not.toHaveBeenCalled();
  });

  it("returns only the server-resolved authority for an authenticated thread", async () => {
    const response = await handler(
      new Request("http://127.0.0.1/api/browser/scope", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ threadId, mode: "work" }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ threadId, authority });
  });

  it("takes a fresh picture of the thread's page unless the read opts out of one", async () => {
    const peekThread = vi.fn(async () => snapshot);
    const peeking = createBrowserAutomationRouteHandler({
      service: { ...service, peekThread } as any,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const read = (payload: object) =>
      peeking(
        new Request("http://127.0.0.1/api/browser/contexts/current", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify(payload),
        }),
      );

    expect((await read({ threadId }))?.status).toBe(200);
    expect(peekThread).toHaveBeenCalledOnce();
    expect(service.inspectThread).not.toHaveBeenCalled();

    expect((await read({ threadId, freshPicture: false }))?.status).toBe(200);
    expect(peekThread).toHaveBeenCalledOnce();
    expect(service.inspectThread).toHaveBeenCalledOnce();
  });

  it("lists and decides a browser origin approval under the authenticated window", async () => {
    const approvals = {
      list: vi.fn(
        () =>
          [
            {
              approvalId: "90000000-0000-4000-8000-000000000001",
              threadId,
              mode: "chat",
              origin: "https://example.com",
              requestedAt: "2026-09-09T10:00:00.000Z",
            },
          ] as never,
      ),
      decide: vi.fn(() => true),
    };
    const answeredElsewhere = vi.fn((_threadId: string) => undefined);
    const approvalHandler = createBrowserAutomationRouteHandler({
      service: service as any,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      approvals,
      answeredElsewhere,
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const listed = await approvalHandler(
      new Request("http://127.0.0.1/api/browser/approvals", {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "list" }),
      }),
    );
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toHaveLength(1);
    const decided = await approvalHandler(
      new Request("http://127.0.0.1/api/browser/approvals", {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "decide",
          approvalId: "90000000-0000-4000-8000-000000000001",
          decision: "approved",
        }),
      }),
    );
    expect(decided?.status).toBe(200);
    expect(approvals.decide).toHaveBeenCalledWith(
      windowId,
      {
        approvalId: "90000000-0000-4000-8000-000000000001",
        decision: "approved",
      },
      expect.objectContaining({ kind: "local-user" }),
    );
    // A window answering its own turn leaves the turn free to arm with no card.
    expect(answeredElsewhere).not.toHaveBeenCalled();
  });

  it("a hub-introduced device answers a checkout or folder thread's Browser prompt only in a Project the member's Act item names", async () => {
    const codeApproval = "90000000-0000-4000-8000-000000000011";
    const chatApproval = "90000000-0000-4000-8000-000000000012";
    const approvals = {
      list: vi.fn(
        () =>
          [
            {
              approvalId: codeApproval,
              threadId,
              mode: "code",
              origin: "https://example.com",
              requestedAt: "2026-09-09T10:00:00.000Z",
            },
            {
              approvalId: chatApproval,
              threadId,
              mode: "chat",
              origin: "https://example.com",
              requestedAt: "2026-09-09T10:00:00.000Z",
            },
          ] as never,
      ),
      decide: vi.fn(() => true),
    };
    const namedProject = "90000000-0000-4000-8000-000000000013";
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [] },
    };
    const approvalHandler = createBrowserAutomationRouteHandler({
      service: service as never,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      approvals,
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
      hubActScope: () =>
        hubActScopeFromSpokeLink({
          status: () => ({ membership: "member", grant: grant.current }) as never,
        }),
      workspaceThreadProjectId: () => namedProject,
    });
    const decide = (approvalId: string) => {
      const request = new Request("http://127.0.0.1/api/browser/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "decide", approvalId, decision: "approved" }),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          deviceId: "90000000-0000-4000-8000-000000000014" as never,
          hostId: "local" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000015" as never,
          admittedBy: "hub-roster",
        }),
        scopeId: windowId,
      });
      return approvalHandler(request);
    };

    const unnamed = await decide(codeApproval);
    expect(unnamed?.status).toBe(403);
    expect(await unnamed?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot answer approvals or questions in it here.",
    });
    // Chat is not held to the Act item.
    expect((await decide(chatApproval))?.status).toBe(200);
    grant.current = { items: ["roster", "introduce", "act"], actProjects: [namedProject as never] };
    expect((await decide(codeApproval))?.status).toBe(200);
    expect(approvals.decide).toHaveBeenCalledTimes(2);
  });

  it("dispatches a strict create command under the authenticated window", async () => {
    const response = await handler(
      new Request("http://127.0.0.1/api/browser/contexts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(body()),
      }),
    );
    expect(response?.status).toBe(200);
    // The person's own open route is the one that says the person opened it.
    expect(service.create).toHaveBeenCalledWith({
      windowId,
      ...body(),
      openedByPerson: true,
      actor: { kind: "local-user", actorId: expect.any(String) },
    });
    expect(await response?.json()).toEqual(snapshot);
  });

  it("dispatches inspect and stop with the authenticated window and owning thread", async () => {
    for (const [path, method] of [
      ["inspect", service.inspect],
      ["stop", service.stop],
    ] as const) {
      const response = await handler(
        new Request(`http://127.0.0.1/api/browser/contexts/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({ contextId, threadId }),
        }),
      );
      expect(response?.status).toBe(200);
      // The route is the person's own pane, so what it ends is ended by the person.
      expect(method).toHaveBeenCalledWith(
        ...(path === "stop"
          ? [
              windowId,
              threadId,
              contextId,
              "person",
              { kind: "local-user", actorId: expect.any(String) },
            ]
          : [windowId, threadId, contextId]),
      );
    }
  });

  it("dispatches thread-scoped reconnect and release under the authenticated window", async () => {
    for (const [path, method] of [
      ["current", service.inspectThread],
      ["release", service.releaseThread],
    ] as const) {
      const response = await handler(
        new Request(`http://127.0.0.1/api/browser/contexts/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({ threadId }),
        }),
      );
      expect(response?.status).toBe(200);
      expect(method).toHaveBeenCalledWith(
        ...(path === "release"
          ? [windowId, threadId, "person", { kind: "local-user", actorId: expect.any(String) }]
          : [windowId, threadId]),
      );
    }
  });

  it("rejects malformed commands without invoking the runtime", async () => {
    const response = await handler(
      new Request("http://127.0.0.1/api/browser/contexts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ threadId }),
      }),
    );
    expect(response?.status).toBe(400);
    expect(service.create).not.toHaveBeenCalled();
  });

  it("lets a hub-introduced device act inside the page but never drive the host's browser, and a device the host's own person paired navigate and type", async () => {
    function pairedRequest(kind: string, admittedBy?: "host-person" | "hub-roster"): Request {
      const request = new Request("http://127.0.0.1/api/browser/actions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          actionId: "70000000-0000-4000-8000-000000000001",
          contextId,
          correlationId: "80000000-0000-4000-8000-000000000001",
          authority,
          kind,
          ...(kind === "click" ? { point: { x: 0.5, y: 0.5 } } : {}),
          ...(kind === "navigate" ? { target: "https://example.com/" } : {}),
          ...(kind === "type" ? { target: "#field", value: "text" } : {}),
        }),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: windowId,
      });
      return request;
    }

    expect((await handler(pairedRequest("click")))?.status).toBe(200);
    expect(service.act).toHaveBeenCalledOnce();

    for (const kind of ["navigate", "type", "close-tab"]) {
      expect((await handler(pairedRequest(kind)))?.status).toBe(403);
      expect((await handler(pairedRequest(kind, "hub-roster")))?.status).toBe(403);
    }
    expect(service.act).toHaveBeenCalledOnce();

    for (const kind of ["navigate", "type"]) {
      expect((await handler(pairedRequest(kind, "host-person")))?.status).toBe(200);
    }
    expect(service.act).toHaveBeenCalledTimes(3);
    // A person-paired device's navigation is the person's own browsing, as a
    // local window's is; a hub-introduced or restricted device is refused above.
    expect(service.act).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({ kind: "navigate" }),
        startedBy: "person",
      }),
    );
  });

  it("marks a navigation from a window of this computer as the person's, and no other action", async () => {
    const act = (kind: string) =>
      handler(
        new Request("http://127.0.0.1/api/browser/actions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({
            actionId: "70000000-0000-4000-8000-000000000001",
            contextId,
            correlationId: "80000000-0000-4000-8000-000000000001",
            authority,
            kind,
            ...(kind === "navigate" ? { target: "https://example.com/" } : {}),
            ...(kind === "click" ? { point: { x: 0.5, y: 0.5 } } : {}),
          }),
        }),
      );

    expect((await act("navigate"))?.status).toBe(200);
    expect(service.act).toHaveBeenLastCalledWith(
      expect.objectContaining({
        startedBy: "person",
        request: expect.objectContaining({ kind: "navigate" }),
      }),
    );
    expect((await act("click"))?.status).toBe(200);
    expect(service.act).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ startedBy: "person" }),
    );
  });

  it("names who relayed an action and whether the device is the host's person, so only a window or a Full device may take a held headless page by acting", async () => {
    const body = JSON.stringify({
      actionId: "70000000-0000-4000-8000-000000000001",
      contextId,
      correlationId: "80000000-0000-4000-8000-000000000001",
      authority,
      kind: "click",
      point: { x: 0.5, y: 0.5 },
    });
    const fromWindow = new Request("http://127.0.0.1/api/browser/actions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": capability },
      body,
    });
    expect((await handler(fromWindow))?.status).toBe(200);
    expect(service.act).toHaveBeenLastCalledWith(
      expect.objectContaining({ relayedBy: { kind: "local-window" } }),
    );

    const fromDevice = (
      admittedBy: "host-person" | "hub-roster",
      accessLevel?: "approve-and-steer" | "read-only",
    ) => {
      const request = new Request("http://127.0.0.1/api/browser/actions", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          admittedBy,
          ...(accessLevel === undefined ? {} : { accessLevel }),
        }),
        scopeId: windowId,
      });
      return request;
    };
    // A Full device the person paired is the person: its action may take a
    // held page over.
    expect((await handler(fromDevice("host-person")))?.status).toBe(200);
    expect(service.act).toHaveBeenLastCalledWith(
      expect.objectContaining({
        relayedBy: {
          kind: "device",
          deviceId: "90000000-0000-4000-8000-000000000001",
          asPerson: true,
        },
      }),
    );
    // Approve and steer and a hub-introduced device are not, so the service
    // refuses their action while another device holds the page.
    for (const request of [
      fromDevice("host-person", "approve-and-steer"),
      fromDevice("hub-roster"),
    ]) {
      expect((await handler(request))?.status).toBe(200);
      expect(service.act).toHaveBeenLastCalledWith(
        expect.objectContaining({
          relayedBy: {
            kind: "device",
            deviceId: "90000000-0000-4000-8000-000000000001",
            asPerson: false,
          },
        }),
      );
    }
    // No session and no window capability: refused before the service.
    const calls = vi.mocked(service.act).mock.calls.length;
    const unauthenticated = await handler(
      new Request("http://127.0.0.1/api/browser/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(vi.mocked(service.act).mock.calls.length).toBe(calls);
  });

  it("serves the watch to a local window and a person-paired device, and refuses a roster device, an agent grant, a device below Full and a caller with no session", async () => {
    const watchHeadlessPage = vi.fn(() => ({
      status: "watching" as const,
      stream: new Response('{"kind":"frame"}\n').body as ReadableStream<Uint8Array>,
    }));
    const watching = createBrowserAutomationRouteHandler({
      service: { ...service, watchHeadlessPage } as any,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const watch = (
      admittedBy?: "host-person" | "hub-roster",
      origin = "https://octant.example",
      accessLevel?: "approve-and-steer" | "read-only",
    ) => {
      const request = new Request("http://127.0.0.1/api/browser/remote-control/watch", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify({ threadId }),
      });
      if (admittedBy !== undefined) {
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin,
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
            admittedBy,
            ...(accessLevel === undefined ? {} : { accessLevel }),
          }),
          scopeId: windowId,
        });
      }
      return watching(request);
    };

    for (const response of [await watch(), await watch("host-person")]) {
      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
      expect(await response?.text()).toBe('{"kind":"frame"}\n');
    }
    // A caller with no window capability and no session.
    const unauthenticated = await watching(
      new Request("http://127.0.0.1/api/browser/remote-control/watch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId }),
      }),
    );
    for (const response of [
      await watch("hub-roster"),
      await watch("host-person", "octant-agent-access"),
      await watch("host-person", "https://octant.example", "approve-and-steer"),
      await watch("host-person", "https://octant.example", "read-only"),
      unauthenticated,
    ]) {
      expect(response?.status).toBe(403);
      expect(await response?.json()).toEqual({
        status: "refused",
        reason: "remote-control-not-person",
      });
    }
    expect(watchHeadlessPage).toHaveBeenCalledTimes(2);

    watchHeadlessPage.mockReturnValueOnce({ status: "refused" } as never);
    const refused = await watch();
    expect(refused?.status).toBe(404);
    expect(await refused?.json()).toEqual({ status: "refused", reason: "page-not-here" });
  });

  it("refuses a paired device that asks to record the host's page", async () => {
    for (const kind of ["record-start", "record-stop"]) {
      const request = new Request("http://127.0.0.1/api/browser/actions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          actionId: "70000000-0000-4000-8000-000000000001",
          contextId,
          correlationId: "80000000-0000-4000-8000-000000000001",
          authority,
          kind,
        }),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
        }),
        scopeId: windowId,
      });
      const response = await handler(request);
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({
        message: "Recording the host's browser is not a remote action.",
      });
    }
    expect(service.act).not.toHaveBeenCalled();
  });

  describe("taking the page over from the agent", () => {
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const takeOver = "/api/browser/contexts/take-over";
    const handBack = "/api/browser/contexts/hand-back";
    const paths = [takeOver, handBack];
    const post = (path: string, extra: Record<string, unknown> = {}) =>
      new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ threadId, ...extra }),
      });

    it("asks the service under the authenticated window and the named thread", async () => {
      const taken = await handler(post(takeOver));
      expect(taken?.status).toBe(200);
      const held = (await taken?.json()) as { waitingForPerson?: string } | undefined;
      expect(held?.waitingForPerson).toBe("take-over");
      expect(service.takeOver).toHaveBeenCalledWith(windowId, threadId);
      expect((await handler(post(handBack)))?.status).toBe(200);
      expect(service.handBack).toHaveBeenCalledWith(windowId, threadId);
    });

    it("refuses without the window's capability, and malformed input", async () => {
      for (const path of paths) {
        const bare = await handler(
          new Request(`http://127.0.0.1${path}`, {
            method: "POST",
            body: JSON.stringify({ threadId }),
          }),
        );
        expect(bare?.status).toBe(401);
        expect((await handler(post(path, { extra: true })))?.status).toBe(400);
      }
      expect(service.takeOver).not.toHaveBeenCalled();
      expect(service.handBack).not.toHaveBeenCalled();
    });

    it("refuses a window that cannot see the thread before the service is asked", async () => {
      const elsewhere = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => false, resolve: () => authority },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      for (const path of paths) expect((await elsewhere(post(path)))?.status).toBe(403);
      expect(service.takeOver).not.toHaveBeenCalled();
      expect(service.handBack).not.toHaveBeenCalled();
    });

    it("refuses a paired device even where it could tap the page", async () => {
      for (const path of paths) {
        const request = post(path);
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          }),
          scopeId: windowId,
        });
        expect((await handler(request))?.status).toBe(403);
      }
      expect(service.takeOver).not.toHaveBeenCalled();
      expect(service.handBack).not.toHaveBeenCalled();
    });

    it("passes the service's refusal on: no page, a routine, or the agent's own sign-in ask", async () => {
      service.takeOver.mockReturnValueOnce({
        status: "failed",
        threadId,
        evidence: [],
        failure: { category: "unavailable", message: "There is no page to take over." },
      });
      const none = await handler(post(takeOver));
      expect(none?.status).toBe(409);
      service.takeOver.mockReturnValueOnce({
        status: "failed",
        threadId,
        evidence: [],
        failure: {
          category: "unauthorized",
          message: "A routine has no person to take over a page.",
        },
      });
      expect((await handler(post(takeOver)))?.status).toBe(403);
    });
  });

  describe("thread captures", () => {
    const captureId = "b0000000-0000-4000-8000-000000000001";
    const capture = {
      captureId,
      threadId,
      origin: "https://example.com",
      url: "https://example.com/",
      hash: "a".repeat(64),
      size: 4,
      mime: "image/png",
      capturedAt: "2026-10-12T09:00:00.000Z",
    };
    const step = {
      stepId: "b0000000-0000-4000-8000-000000000020",
      threadId,
      operation: "click",
      origin: "https://example.com",
      path: "/",
      recordedAt: "2026-10-12T09:00:00.000Z",
    };
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };

    // Live Browser authority and being able to open the thread are separate
    // facts: an archived thread has lost the first and kept the second.
    function withCaptures(
      canAccessWindow = true,
      canOpenThread = canAccessWindow,
      windowCanOpenThread = vi.fn(async (..._asked: ReadonlyArray<unknown>) => canOpenThread),
    ) {
      const captures = {
        list: vi.fn(() => [capture] as never),
        listSteps: vi.fn(() => [step] as never),
        read: vi.fn(async (_thread: unknown, id: unknown) =>
          String(id) === captureId
            ? { capture, bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) }
            : undefined,
        ),
        readPoster: vi.fn(async (_thread: unknown, id: unknown) =>
          String(id) === captureId
            ? Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])
            : undefined,
        ),
      };
      return {
        captures,
        windowCanOpenThread,
        handler: createBrowserAutomationRouteHandler({
          service: service as any,
          captures: captures as never,
          windowCanOpenThread,
          authority: {
            canAccessWindow: () => canAccessWindow,
            resolve: () => authority,
          },
          windowAuthorityStore: store,
          maxRequestBodySize: 64_000,
        }),
      };
    }

    const post = (path: string, payload: unknown, extra: Record<string, string> = {}) =>
      new Request(`http://127.0.0.1/api/browser/captures${path}`, {
        method: "POST",
        headers: { ...headers, ...extra },
        body: JSON.stringify(payload),
      });

    function asPairedDevice(request: Request, admittedBy?: "host-person" | "hub-roster"): Request {
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: windowId,
      });
      return request;
    }

    it("lists a thread's captures and serves one as an image for a window that can open the thread", async () => {
      const { captures, handler: capturing } = withCaptures();
      const listed = await capturing(post("", { threadId }));
      expect(listed?.status).toBe(200);
      expect(await listed?.json()).toEqual({ captures: [capture] });
      expect(captures.list).toHaveBeenCalledWith(threadId);

      const image = await capturing(post("/image", { threadId, captureId }));
      expect(image?.status).toBe(200);
      expect(await image?.json()).toEqual({
        captureId,
        dataUrl: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64")}`,
      });
    });

    it("serves a recording's poster when asked for it, and says when it has none", async () => {
      const { captures, handler: capturing } = withCaptures();
      const poster = await capturing(post("/image", { threadId, captureId, poster: true }));
      expect(poster?.status).toBe(200);
      expect(await poster?.json()).toEqual({
        captureId,
        dataUrl: `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]).toString("base64")}`,
      });
      expect(captures.read).not.toHaveBeenCalled();
      const other = "c0000000-0000-4000-8000-0000000000ff";
      const missing = await capturing(post("/image", { threadId, captureId: other, poster: true }));
      expect(missing?.status).toBe(404);
      // The poster is read under the same refusals as the capture itself.
      const refused = withCaptures(false);
      expect(
        (await refused.handler(post("/image", { threadId, captureId, poster: true })))?.status,
      ).toBe(403);
      expect(refused.captures.readPoster).not.toHaveBeenCalled();
    });

    it("lists a thread's steps for a window that can open the thread, and refuses everyone else", async () => {
      const allowed = withCaptures();
      const listed = await allowed.handler(
        new Request("http://127.0.0.1/api/browser/steps", {
          method: "POST",
          headers,
          body: JSON.stringify({ threadId }),
        }),
      );
      expect(listed?.status).toBe(200);
      expect(await listed?.json()).toEqual({ steps: [step] });

      const refused = withCaptures(false);
      const stepsRequest = () =>
        new Request("http://127.0.0.1/api/browser/steps", {
          method: "POST",
          headers,
          body: JSON.stringify({ threadId }),
        });
      expect((await refused.handler(stepsRequest()))?.status).toBe(403);
      // A paired device reads no part of the proof, as it reads no capture.
      expect((await allowed.handler(asPairedDevice(stepsRequest())))?.status).toBe(403);
      const wrong = await allowed.handler(
        new Request("http://127.0.0.1/api/browser/steps", {
          method: "POST",
          headers: { ...headers, "x-octant-window-capability": "wrong" },
          body: JSON.stringify({ threadId }),
        }),
      );
      expect(wrong?.status).toBe(401);
      expect(refused.captures.listSteps).not.toHaveBeenCalled();
      expect(allowed.captures.listSteps).toHaveBeenCalledOnce();
    });

    it("asks whether the thread is open to the paired device that asked, not to a window it does not have", async () => {
      const { handler: capturing, windowCanOpenThread } = withCaptures();
      expect((await capturing(asPairedDevice(post("", { threadId }), "host-person")))?.status).toBe(
        200,
      );
      expect(windowCanOpenThread).toHaveBeenCalledWith(
        windowId,
        threadId,
        expect.objectContaining({
          kind: "remote-device",
          deviceId: "90000000-0000-4000-8000-000000000001",
        }),
      );
    });

    it("lists a thread's journaled downloads for a local window or Full person-paired device and refuses restricted devices", async () => {
      const downloadEntry = {
        kind: "saved" as const,
        threadId,
        origin: "https://example.com",
        path: "downloads/report.pdf",
        sizeBytes: 128,
        mediaType: "application/pdf",
        sha256: "a".repeat(64),
        savedAt: "2026-11-01T09:00:00.000Z",
      };
      const listDownloads = vi.fn(() => [downloadEntry]);
      const downloadsRoute = createBrowserAutomationRouteHandler({
        service: service as any,
        listDownloads: listDownloads as never,
        windowCanOpenThread: async () => true,
        authority: {
          canAccessWindow: () => true,
          resolve: () => authority,
        },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const downloadsRequest = () =>
        new Request("http://127.0.0.1/api/browser/downloads", {
          method: "POST",
          headers,
          body: JSON.stringify({ threadId }),
        });

      const fromLocal = await downloadsRoute(downloadsRequest());
      expect(fromLocal?.status).toBe(200);
      expect(await fromLocal?.json()).toEqual({ downloads: [downloadEntry] });

      const fromFullDevice = await downloadsRoute(
        asPairedDevice(downloadsRequest(), "host-person"),
      );
      expect(fromFullDevice?.status).toBe(200);
      expect(await fromFullDevice?.json()).toEqual({ downloads: [downloadEntry] });

      // Unproved and hub-introduced paired devices are refused before listDownloads runs.
      expect((await downloadsRoute(asPairedDevice(downloadsRequest())))?.status).toBe(403);
      expect((await downloadsRoute(asPairedDevice(downloadsRequest(), "hub-roster")))?.status).toBe(
        403,
      );
      expect(listDownloads).toHaveBeenCalledTimes(2);
    });

    it("refuses a caller with no window capability", async () => {
      const { captures, handler: capturing } = withCaptures();
      for (const [path, payload] of [
        ["", { threadId }],
        ["/image", { threadId, captureId }],
      ] as const) {
        const response = await capturing(
          post(path, payload, { "x-octant-window-capability": "wrong" }),
        );
        expect(response?.status).toBe(401);
      }
      expect(captures.list).not.toHaveBeenCalled();
      expect(captures.read).not.toHaveBeenCalled();
    });

    it("refuses a window that cannot open the thread", async () => {
      const { captures, handler: capturing } = withCaptures(false);
      expect((await capturing(post("", { threadId })))?.status).toBe(403);
      expect((await capturing(post("/image", { threadId, captureId })))?.status).toBe(403);
      expect(captures.list).not.toHaveBeenCalled();
      expect(captures.read).not.toHaveBeenCalled();
    });

    it("still shows an archived thread's captures to a window that can open it, but takes no new one", async () => {
      const { captures, handler: capturing } = withCaptures(false, true);
      const listed = await capturing(post("", { threadId }));
      expect(listed?.status).toBe(200);
      expect(await listed?.json()).toEqual({ captures: [capture] });
      expect((await capturing(post("/image", { threadId, captureId })))?.status).toBe(200);
      expect(captures.read).toHaveBeenCalledOnce();

      const taken = await capturing(
        post("/take", {
          threadId,
          request: {
            actionId: "70000000-0000-4000-8000-000000000001",
            contextId,
            correlationId: "80000000-0000-4000-8000-000000000001",
            authority,
            kind: "screenshot",
          },
        }),
      );
      expect(taken?.status).toBe(403);
    });

    it("refuses to read captures when the host cannot say which threads a window opens", async () => {
      const captures = { list: vi.fn(() => [capture] as never), read: vi.fn() };
      const capturing = createBrowserAutomationRouteHandler({
        service: service as any,
        captures: captures as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      expect((await capturing(post("", { threadId })))?.status).toBe(403);
      expect((await capturing(post("/image", { threadId, captureId })))?.status).toBe(403);
      expect(captures.list).not.toHaveBeenCalled();
      expect(captures.read).not.toHaveBeenCalled();
    });

    it("refuses a paired device even for a thread its host window can open", async () => {
      const { captures, handler: capturing } = withCaptures();
      expect((await capturing(asPairedDevice(post("", { threadId }))))?.status).toBe(403);
      expect(
        (await capturing(asPairedDevice(post("/image", { threadId, captureId }))))?.status,
      ).toBe(403);
      expect(captures.list).not.toHaveBeenCalled();
      expect(captures.read).not.toHaveBeenCalled();
    });

    it("lists and serves captures and steps to a device the host's own person paired, and refuses a hub-introduced device", async () => {
      const { captures, handler: capturing } = withCaptures();
      const person = (path: string, payload: unknown) =>
        asPairedDevice(post(path, payload), "host-person");
      const hub = (path: string, payload: unknown) =>
        asPairedDevice(post(path, payload), "hub-roster");
      expect((await capturing(person("", { threadId })))?.status).toBe(200);
      expect((await capturing(person("/image", { threadId, captureId })))?.status).toBe(200);
      expect(captures.list).toHaveBeenCalledOnce();
      expect(captures.read).toHaveBeenCalledOnce();
      expect((await capturing(hub("", { threadId })))?.status).toBe(403);
      expect((await capturing(hub("/image", { threadId, captureId })))?.status).toBe(403);
      expect(captures.list).toHaveBeenCalledOnce();
      expect(captures.read).toHaveBeenCalledOnce();
    });

    it("does not serve a capture id the thread does not own", async () => {
      const { handler: capturing } = withCaptures();
      const response = await capturing(
        post("/image", {
          threadId,
          captureId: "b0000000-0000-4000-8000-0000000000ff",
        }),
      );
      expect(response?.status).toBe(404);
    });

    const screenshotRequest = {
      actionId: "70000000-0000-4000-8000-000000000001",
      contextId,
      correlationId: "80000000-0000-4000-8000-000000000001",
      authority,
      kind: "screenshot",
    };

    it("keeps nothing for an ordinary screenshot action, so refreshing a preview saves no picture", async () => {
      const response = await handler(
        new Request("http://127.0.0.1/api/browser/actions", {
          method: "POST",
          headers,
          body: JSON.stringify(screenshotRequest),
        }),
      );
      expect(response?.status).toBe(200);
      expect(service.act.mock.lastCall?.[0]).not.toHaveProperty("capturedBy");
    });

    it("brings a picture back with a person's click on a page they see only as a picture", async () => {
      const response = await handler(
        new Request("http://127.0.0.1/api/browser/actions", {
          method: "POST",
          headers,
          body: JSON.stringify({
            ...screenshotRequest,
            kind: "click",
            target: "#go",
          }),
        }),
      );
      expect(response?.status).toBe(200);
      expect(service.act.mock.lastCall?.[0]).toMatchObject({
        request: { kind: "click", include: ["screenshot"] },
      });
    });

    it("keeps a screenshot as the person's only through the explicit take route", async () => {
      const { handler: capturing } = withCaptures();
      const response = await capturing(post("/take", { threadId, request: screenshotRequest }));
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual(snapshot);
      expect(service.act).toHaveBeenLastCalledWith(
        expect.objectContaining({
          windowId,
          capturedBy: "person",
          // The capture is journaled as whoever took it.
          capturedByActor: expect.objectContaining({ kind: "local-user" }),
        }),
      );
    });

    it("keeps the person's recording through the take route", async () => {
      const { handler: capturing } = withCaptures();
      for (const kind of ["record-start", "record-stop"] as const) {
        const response = await capturing(
          post("/take", { threadId, request: { ...screenshotRequest, kind } }),
        );
        expect(response?.status).toBe(200);
        expect(service.act).toHaveBeenLastCalledWith(
          expect.objectContaining({
            request: expect.objectContaining({ kind }),
            capturedBy: "person",
            capturedByActor: expect.objectContaining({ kind: "local-user" }),
          }),
        );
      }
    });

    it("refuses a recording from a roster device and an agent grant", async () => {
      const { handler: capturing } = withCaptures();
      const body = { threadId, request: { ...screenshotRequest, kind: "record-start" } };
      expect((await capturing(asPairedDevice(post("/take", body), "hub-roster")))?.status).toBe(
        403,
      );
      const grant = post("/take", body);
      bindPrincipalRouteContext(grant, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "octant-agent-access",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });
      expect((await capturing(grant))?.status).toBe(403);
      expect(service.act).not.toHaveBeenCalled();
    });

    it("refuses to take a capture of anything but a screenshot or a recording", async () => {
      const { handler: capturing } = withCaptures();
      const response = await capturing(
        post("/take", {
          threadId,
          request: { ...screenshotRequest, kind: "navigate" },
        }),
      );
      expect(response?.status).toBe(400);
      expect(await response?.json()).toMatchObject({ category: "invalid" });
      expect(service.act).not.toHaveBeenCalled();
    });

    it("refuses to take a capture without capability, for another thread's window, or from a paired device", async () => {
      const { handler: capturing } = withCaptures();
      const body = { threadId, request: screenshotRequest };
      expect(
        (await capturing(post("/take", body, { "x-octant-window-capability": "wrong" })))?.status,
      ).toBe(401);
      expect((await capturing(asPairedDevice(post("/take", body))))?.status).toBe(403);
      const { handler: isolated } = withCaptures(false);
      expect((await isolated(post("/take", body)))?.status).toBe(403);
      expect(service.act).not.toHaveBeenCalled();
    });

    it("refuses to take a capture through a context that belongs to another thread", async () => {
      service.inspect.mockReturnValue({
        status: "failed",
        threadId,
        evidence: [],
        failure: {
          category: "unauthorized",
          message: "Browser context is not owned.",
        },
      });
      const { handler: capturing } = withCaptures();
      const response = await capturing(post("/take", { threadId, request: screenshotRequest }));
      expect(response?.status).toBe(403);
      expect(service.act).not.toHaveBeenCalled();
    });
  });

  it("carries a Project browser command with the window and caller the host proved", async () => {
    const projectBrowsers = {
      execute: vi.fn(async () => ({
        kind: "project-browser-refused" as const,
        reason: "unauthorized" as const,
        message: "Not here.",
      })),
    };
    const withProjects = createBrowserAutomationRouteHandler({
      service: service as any,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      projectBrowsers,
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const command = {
      kind: "open",
      projectId: "40000000-0000-4000-8000-000000000001",
      url: "https://example.com/",
    };
    const post = (value: unknown, headers: Record<string, string> = {}) =>
      new Request("http://127.0.0.1/api/browser/project-contexts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
          ...headers,
        },
        body: JSON.stringify(value),
      });

    const response = await withProjects(post(command));
    expect(response?.status).toBe(200);
    expect(projectBrowsers.execute).toHaveBeenCalledWith(
      windowId,
      "local-window",
      command,
      expect.objectContaining({ kind: "local-user" }),
    );

    // A caller cannot name a thread's context or its origin approval here.
    expect((await withProjects(post({ ...command, threadId })))?.status).toBe(400);
    expect(
      (await withProjects(post(command, { "x-octant-window-capability": "wrong" })))?.status,
    ).toBe(401);
    expect(projectBrowsers.execute).toHaveBeenCalledOnce();

    const paired = post(command);
    bindPrincipalRouteContext(paired, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "90000000-0000-4000-8000-000000000001" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "a1000000-0000-4000-8000-000000000001" as never,
      }),
      scopeId: windowId,
    });
    const pairedActor1 = {
      kind: "remote-device",
      actorId: "90000000-0000-4000-8000-000000000001",
      deviceId: "90000000-0000-4000-8000-000000000001",
    };
    const pairedActor2 = {
      kind: "remote-device",
      actorId: "90000000-0000-4000-8000-000000000002",
      deviceId: "90000000-0000-4000-8000-000000000002",
    };
    await withProjects(paired);
    expect(projectBrowsers.execute).toHaveBeenLastCalledWith(
      windowId,
      "remote-device",
      command,
      pairedActor1,
    );

    // A device the host's own person paired opens the person's page as a window does.
    const person = post(command);
    bindPrincipalRouteContext(person, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "90000000-0000-4000-8000-000000000001" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "a1000000-0000-4000-8000-000000000002" as never,
        admittedBy: "host-person",
      }),
      scopeId: windowId,
    });
    await withProjects(person);
    expect(projectBrowsers.execute).toHaveBeenLastCalledWith(
      windowId,
      "local-window",
      command,
      pairedActor1,
    );
    // A device the host's own person paired opens a profile page as a window does.
    const profiled = post({ ...command, profile: "personal" });
    bindPrincipalRouteContext(profiled, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "90000000-0000-4000-8000-000000000001" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "a1000000-0000-4000-8000-000000000003" as never,
        admittedBy: "host-person",
      }),
      scopeId: windowId,
    });
    await withProjects(profiled);
    expect(projectBrowsers.execute).toHaveBeenLastCalledWith(
      windowId,
      "local-window",
      {
        ...command,
        profile: "personal",
      },
      pairedActor1,
    );
    expect(projectBrowsers.execute).toHaveBeenCalledTimes(4);

    // A hub-introduced device stays held to the remote-device caller.
    const hubProfiled = post({ ...command, profile: "personal" });
    bindPrincipalRouteContext(hubProfiled, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "90000000-0000-4000-8000-000000000002" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "a1000000-0000-4000-8000-000000000004" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: windowId,
    });
    await withProjects(hubProfiled);
    expect(projectBrowsers.execute).toHaveBeenLastCalledWith(
      windowId,
      "remote-device",
      {
        ...command,
        profile: "personal",
      },
      pairedActor2,
    );

    const without = await handler(post(command));
    expect(without?.status).toBe(503);
  });

  describe("Browser profiles", () => {
    const profileContext = {
      contextId,
      threadId,
      actionId: "70000000-0000-4000-8000-000000000001",
      correlationId: "80000000-0000-4000-8000-000000000001",
      authority,
      policy: {
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-10-31T12:00:00.000Z",
    };
    const signedInSnapshot = {
      status: "running",
      threadId,
      context: profileContext,
      observation: {
        contextId,
        actionId: profileContext.actionId,
        correlationId: profileContext.correlationId,
        authority,
        url: "https://example.com/account",
        title: "Your account",
        extractedText: "Signed in as the person",
        screenshotDataUrl: "data:image/png;base64,AAAA",
        observedAt: "2026-10-31T12:00:00.000Z",
        stale: false,
      },
      evidence: [],
    } as unknown as BrowserAutomationSnapshot;
    const post = (path: string, value: unknown, paired = false) => {
      const request = new Request(`http://127.0.0.1/api/browser/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(value),
      });
      if (paired) {
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          }),
          scopeId: windowId,
        });
      }
      return request;
    };

    it("carries a profile command with the caller the host proved", async () => {
      const profiles = {
        execute: vi.fn(async () => ({
          kind: "browser-profiles" as const,
          profiles: [],
        })),
      };
      const withProfiles = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        profiles,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const clear = {
        kind: "clear",
        profile: { kind: "personal" },
        scope: "all",
      };

      // The route names who asked, so the service journals a change as theirs.
      const pairedDeviceId = "90000000-0000-4000-8000-000000000001";
      expect((await withProfiles(post("profiles", clear)))?.status).toBe(200);
      expect(profiles.execute).toHaveBeenLastCalledWith(
        "local-window",
        clear,
        expect.objectContaining({ kind: "local-user" }),
      );
      await withProfiles(post("profiles", clear, true));
      expect(profiles.execute).toHaveBeenLastCalledWith("remote-device", clear, {
        kind: "remote-device",
        actorId: pairedDeviceId,
        deviceId: pairedDeviceId,
      });

      const personPaired = new Request("http://127.0.0.1/api/browser/profiles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(clear),
      });
      bindPrincipalRouteContext(personPaired, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000009" as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });
      expect((await withProfiles(personPaired))?.status).toBe(200);
      expect(profiles.execute).toHaveBeenLastCalledWith("person-paired-device", clear, {
        kind: "remote-device",
        actorId: pairedDeviceId,
        deviceId: pairedDeviceId,
      });

      // Login permission answers a person-paired device only for a page it holds.
      const credUse = new Request("http://127.0.0.1/api/browser/credential-use", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "list-browser-credential-grants",
          contextId,
          threadId,
          mode: "work",
        }),
      });
      bindPrincipalRouteContext(credUse, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000010" as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });
      const credentialExecute = vi.fn();
      const withCredentials = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        credentialUse: { execute: credentialExecute } as never,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const credResponse = await withCredentials(credUse);
      expect(await credResponse?.json()).toMatchObject({
        kind: "browser-credential-refused",
        reason: "hold-required",
      });
      expect(credentialExecute).not.toHaveBeenCalled();
      // A profile cannot be named by a caller that decides its own scope or store path.
      expect(
        (await withProfiles(post("profiles", { ...clear, partition: "persist:other" })))?.status,
      ).toBe(400);
      expect((await handler(post("profiles", clear)))?.status).toBe(503);
    });

    it("lets a device the host's own person paired review session, upload and download permissions under its own scope, and refuses a hub-introduced device", async () => {
      const deviceId = "90000000-0000-4000-8000-000000000002";
      const fromDevice = (path: string, admittedBy: "host-person" | "hub-roster") => {
        const request = new Request(`http://127.0.0.1/api/browser/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "list" }),
        });
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: deviceId as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000002" as never,
            admittedBy,
          }),
          scopeId: deviceId as never,
        });
        return request;
      };
      const sessionGrants = {
        execute: vi.fn(async () => ({ kind: "browser-session-grants" as const, grants: [] })),
      };
      const uploadPermissions = {
        execute: vi.fn(async () => ({ kind: "upload-permissions" as const, permissions: [] })),
      };
      const downloadPermissions = {
        execute: vi.fn(async () => ({ kind: "download-permissions" as const, permissions: [] })),
      };
      const route = createBrowserAutomationRouteHandler({
        service: service as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        sessionGrants,
        uploadPermissions,
        downloadPermissions,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });

      for (const [path, port] of [
        ["session-grants", sessionGrants],
        ["upload-permissions", uploadPermissions],
        ["download-permissions", downloadPermissions],
      ] as const) {
        expect(await (await route(fromDevice(path, "hub-roster")))?.json()).toMatchObject({
          reason: "not-local",
        });
        expect(port.execute).not.toHaveBeenCalled();
        expect((await route(fromDevice(path, "host-person")))?.status).toBe(200);
        // The device's own scope is what the permission's record names.
        expect(port.execute).toHaveBeenCalledWith(
          deviceId,
          { kind: "list" },
          {
            kind: "remote-device",
            actorId: deviceId,
            deviceId,
          },
        );
      }
    });

    it("admits only authenticated local session-permission commands and strictly decodes their scope", async () => {
      const sessionGrants = {
        execute: vi.fn(async () => ({ kind: "browser-session-grants" as const, grants: [] })),
      };
      const route = createBrowserAutomationRouteHandler({
        service: service as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        sessionGrants,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      expect(await (await route(post("session-grants", { kind: "list" })))?.json()).toEqual({
        kind: "browser-session-grants",
        grants: [],
      });
      expect(sessionGrants.execute).toHaveBeenCalledOnce();
      expect(
        await (await route(post("session-grants", { kind: "list" }, true)))?.json(),
      ).toMatchObject({ reason: "not-local" });
      expect(
        (await route(post("session-grants", { kind: "list", target: "injected" })))?.status,
      ).toBe(400);
      expect(
        (
          await route(
            new Request("http://127.0.0.1/api/browser/session-grants", {
              method: "POST",
              body: JSON.stringify({ kind: "list" }),
            }),
          )
        )?.status,
      ).toBe(401);
      expect(sessionGrants.execute).toHaveBeenCalledOnce();
    });

    it("admits only authenticated local upload-manifest commands and strictly decodes their scope", async () => {
      const uploadPermissions = {
        execute: vi.fn(async () => ({ kind: "upload-permissions" as const, permissions: [] })),
      };
      const route = createBrowserAutomationRouteHandler({
        service: service as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        uploadPermissions,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      expect(await (await route(post("upload-permissions", { kind: "list" })))?.json()).toEqual({
        kind: "upload-permissions",
        permissions: [],
      });
      expect(uploadPermissions.execute).toHaveBeenCalledOnce();
      expect(
        await (await route(post("upload-permissions", { kind: "list" }, true)))?.json(),
      ).toMatchObject({ reason: "not-local" });
      expect(
        (await route(post("upload-permissions", { kind: "list", target: "injected" })))?.status,
      ).toBe(400);
      expect(
        (
          await route(
            new Request("http://127.0.0.1/api/browser/upload-permissions", {
              method: "POST",
              body: JSON.stringify({ kind: "list" }),
            }),
          )
        )?.status,
      ).toBe(401);
      expect(uploadPermissions.execute).toHaveBeenCalledOnce();
    });

    it("admits only authenticated local download-manifest commands and strictly decodes their scope", async () => {
      const downloadPermissions = {
        execute: vi.fn(async () => ({ kind: "download-permissions" as const, permissions: [] })),
      };
      const route = createBrowserAutomationRouteHandler({
        service: service as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        downloadPermissions,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      expect(await (await route(post("download-permissions", { kind: "list" })))?.json()).toEqual({
        kind: "download-permissions",
        permissions: [],
      });
      expect(downloadPermissions.execute).toHaveBeenCalledOnce();
      expect(
        await (await route(post("download-permissions", { kind: "list" }, true)))?.json(),
      ).toMatchObject({ reason: "not-local" });
      expect(
        (await route(post("download-permissions", { kind: "list", target: "injected" })))?.status,
      ).toBe(400);
      expect(
        (
          await route(
            new Request("http://127.0.0.1/api/browser/download-permissions", {
              method: "POST",
              body: JSON.stringify({ kind: "list" }),
            }),
          )
        )?.status,
      ).toBe(401);
      expect(downloadPermissions.execute).toHaveBeenCalledOnce();
    });

    it("lists and deletes saved flows for a local window and refuses a paired device", async () => {
      const flowProject = "40000000-0000-4000-8000-000000000001";
      const flows = {
        summaries: vi.fn(() => []),
        delete: vi.fn((_project: unknown, name: string) => name === "Order check"),
      };
      const withFlows = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        flows: flows as never,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const body = async (response: Response | undefined) => response?.json();

      expect(await body(await withFlows(post("flows", { kind: "list" })))).toEqual({
        kind: "browser-flows",
        flows: [],
      });
      const remove = { kind: "delete", projectId: flowProject, name: "Order check" };
      expect(await body(await withFlows(post("flows", remove)))).toMatchObject({
        kind: "browser-flow-deleted",
      });
      expect(flows.delete).toHaveBeenLastCalledWith(
        flowProject,
        "Order check",
        expect.objectContaining({ kind: "local-user" }),
      );
      expect(await body(await withFlows(post("flows", { ...remove, name: "Gone" })))).toMatchObject(
        { kind: "browser-flows-refused", reason: "not-found" },
      );

      flows.delete.mockClear();
      expect(await body(await withFlows(post("flows", remove, true)))).toMatchObject({
        kind: "browser-flows-refused",
        reason: "not-local",
      });
      expect(await body(await withFlows(post("flows", { kind: "list" }, true)))).toMatchObject({
        reason: "not-local",
      });
      expect(flows.delete).not.toHaveBeenCalled();
      expect((await handler(post("flows", { kind: "list" })))?.status).toBe(503);
    });

    it("binds reviewed flow effects to the authenticated local window and refuses remote or unreviewed starts", async () => {
      const flowProject = authority.projectId;
      if (flowProject === undefined) throw Error("Project fixture missing");
      const task = {
        threadId: decodeBrowserThreadId(threadId),
        mode: "work" as const,
        title: "Check",
        modelId: "synthetic" as never,
        accessLabel: "Ask first",
        profileLabel: "Private",
      };
      const flow = decodeBrowserFlow({
        name: "Check",
        savedAt: new Date().toISOString(),
        steps: [
          {
            operation: "navigate",
            input: { operation: "navigate", url: "https://example.com/" },
            expect: { path: "/" },
          },
        ],
      });
      const execute = vi.fn(async () => ({
        isError: false,
        result: { page: { url: "https://example.com/" } },
      }));
      const runs = new BrowserFlowRuns({
        readFlow: () => flow,
        tasks: () => [task],
        bindTask: () => ({
          fingerprint: "current",
          refs: () => [],
          execute,
          claim: () => ({ release: () => undefined }),
        }),
        uuid: () => contextId,
        now: Date.now,
      });
      const handler = createBrowserAutomationRouteHandler({
        service: service as never,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        flows: { summaries: () => [], delete: () => false },
        flowRuns: runs,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      try {
        const review = {
          kind: "review-run",
          projectId: flowProject,
          threadId,
          mode: "work",
          name: "Check",
        };
        expect(await (await handler(post("flows", review, true)))?.json()).toMatchObject({
          reason: "not-local",
        });
        expect(
          await (
            await handler(post("flows", { kind: "start-run", runId: contextId, values: [] }))
          )?.json(),
        ).toMatchObject({ reason: "not-found" });
        expect((await handler(post("flows", { ...review, authority })))?.status).toBe(400);
        expect(execute).not.toHaveBeenCalled();
        expect(await (await handler(post("flows", review)))?.json()).toMatchObject({
          kind: "browser-flow-run",
          run: { state: "review" },
        });
        expect(execute).not.toHaveBeenCalled();
        expect(
          await (
            await handler(post("flows", { kind: "start-run", runId: contextId, values: [] }, true))
          )?.json(),
        ).toMatchObject({ reason: "not-local" });
        expect(execute).not.toHaveBeenCalled();
        await handler(post("flows", { kind: "start-run", runId: contextId, values: [] }));
        await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      } finally {
        runs.close();
      }
    });

    it("carries an extensions command with the window and the caller the host proved", async () => {
      const extensions = {
        execute: vi.fn(async () => ({
          kind: "browser-extensions" as const,
          extensions: [],
        })),
      };
      const withExtensions = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        extensions,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const list = { kind: "list" };

      const pairedDeviceId = "90000000-0000-4000-8000-000000000001";
      expect((await withExtensions(post("extensions", list)))?.status).toBe(200);
      expect(extensions.execute).toHaveBeenLastCalledWith(
        windowId,
        "local-window",
        list,
        expect.objectContaining({ kind: "local-user" }),
      );
      await withExtensions(post("extensions", list, true));
      expect(extensions.execute).toHaveBeenLastCalledWith(windowId, "remote-device", list, {
        kind: "remote-device",
        actorId: pairedDeviceId,
        deviceId: pairedDeviceId,
      });
      // A folder path is never accepted from the caller; only a picker receipt is.
      expect(
        (await withExtensions(post("extensions", { kind: "install", path: "/Users/x/ext" })))
          ?.status,
      ).toBe(400);
      expect((await handler(post("extensions", list)))?.status).toBe(503);
    });

    it("withholds a signed-in page from a paired device and shows it to the local window", async () => {
      service.inspectThread.mockReturnValue(signedInSnapshot);
      const current = { threadId };

      const local = await handler(post("contexts/current", current));
      const paired = await handler(post("contexts/current", current, true));

      expect(await local?.json()).toMatchObject({
        observation: {
          title: "Your account",
          extractedText: "Signed in as the person",
        },
      });
      const withheld = await paired?.json();
      expect(withheld).toMatchObject({
        failure: {
          reason: "profile-not-local",
          message: "Signed-in page — open it on this Mac.",
        },
      });
      expect(JSON.stringify(withheld)).not.toContain("Your account");
      expect(JSON.stringify(withheld)).not.toContain("Signed in as the person");
      expect(JSON.stringify(withheld)).not.toContain("data:image");
    });

    it("refuses a paired device's tap on a signed-in page without reaching the service", async () => {
      const action = {
        actionId: profileContext.actionId,
        contextId,
        correlationId: profileContext.correlationId,
        authority,
        kind: "click",
        point: { x: 0.5, y: 0.5 },
      };
      const withProfileOf = createBrowserAutomationRouteHandler({
        service: { ...service, profileOf: () => ({ kind: "personal" }) } as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });

      const refused = await withProfileOf(post("actions", action, true));

      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({
        reason: "profile-not-local",
      });
      expect(service.act).not.toHaveBeenCalled();
    });
  });

  describe("the Project's live agent pages", () => {
    const projectId = "40000000-0000-4000-8000-000000000001";
    const otherThread = "20000000-0000-4000-8000-000000000002";
    const page = (id: string, extra: Record<string, unknown> = {}) => ({
      threadId: id,
      contextId,
      threadTitle: "Research pricing",
      agentActive: true,
      ...extra,
    });

    function listing(
      options: {
        readonly canOpenProject?: boolean;
        readonly canAccessThread?: (id: string) => boolean;
      } = {},
    ) {
      const listProjectAgentPages = vi.fn(
        (input: { readonly threadTitle: (id: never) => unknown }) => {
          // The route decides which threads the window may name.
          const named = [threadId, otherThread].filter(
            (id) => input.threadTitle(id as never) !== undefined,
          );
          return named.map((id) => page(id));
        },
      );
      const handlerWithPages = createBrowserAutomationRouteHandler({
        service: { ...service, listProjectAgentPages } as any,
        authority: {
          canAccessWindow: (_window, id) => options.canAccessThread?.(String(id)) ?? true,
          resolve: () => authority,
        },
        projectAgentPages: {
          windowCanOpenProject: async () => options.canOpenProject ?? true,
          threadTitle: (id) => `Title of ${String(id).slice(-1)}`,
        },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const post = (value: unknown, pair = false) => {
        const request = new Request("http://127.0.0.1/api/browser/project-agent-pages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify(value),
        });
        if (pair) {
          bindPrincipalRouteContext(request, {
            principal: createRemoteDevicePrincipal({
              hostId: "local" as never,
              deviceId: "90000000-0000-4000-8000-000000000001" as never,
              credentialGeneration: 1,
              origin: "https://octant.example",
              protocolVersion: 1,
              capabilityDigest: "a".repeat(64),
              sessionId: "a1000000-0000-4000-8000-000000000001" as never,
            }),
            scopeId: windowId,
          });
        }
        return request;
      };
      return { handlerWithPages, listProjectAgentPages, post };
    }

    it("lists a Project's pages for a window that holds the Project and each thread", async () => {
      const { handlerWithPages, listProjectAgentPages, post } = listing();
      const response = await handlerWithPages(post({ projectId, mode: "work" }));
      expect(response?.status).toBe(200);
      const answer = (await response?.json()) as {
        pages: ReadonlyArray<{ threadId: string }>;
      };
      expect(answer.pages.map((entry) => entry.threadId)).toEqual([threadId, otherThread]);
      expect(listProjectAgentPages).toHaveBeenCalledWith(
        expect.objectContaining({
          windowId,
          projectId,
          mode: "work",
          remote: false,
        }),
      );
    });

    it("leaves out a thread the window cannot see and refuses a Project it cannot open", async () => {
      const hidden = listing({ canAccessThread: (id) => id === threadId });
      const some = await hidden.handlerWithPages(hidden.post({ projectId, mode: "work" }));
      const answer = (await some?.json()) as {
        pages: ReadonlyArray<{ threadId: string }>;
      };
      expect(answer.pages.map((entry) => entry.threadId)).toEqual([threadId]);

      const closed = listing({ canOpenProject: false });
      const refused = await closed.handlerWithPages(closed.post({ projectId, mode: "work" }));
      expect(refused?.status).toBe(403);
      expect(closed.listProjectAgentPages).not.toHaveBeenCalled();
    });

    it("tells the service a paired device asked, and refuses bad input and bad capability", async () => {
      const { handlerWithPages, listProjectAgentPages, post } = listing();
      expect((await handlerWithPages(post({ projectId, mode: "work" }, true)))?.status).toBe(200);
      expect(listProjectAgentPages).toHaveBeenCalledWith(expect.objectContaining({ remote: true }));
      listProjectAgentPages.mockClear();

      expect((await handlerWithPages(post({ projectId, mode: "chat" })))?.status).toBe(400);
      expect((await handlerWithPages(post({ projectId, mode: "work", threadId })))?.status).toBe(
        400,
      );
      const unauthenticated = new Request("http://127.0.0.1/api/browser/project-agent-pages", {
        method: "POST",
        body: JSON.stringify({ projectId, mode: "work" }),
      });
      expect((await handlerWithPages(unauthenticated))?.status).toBe(401);
      expect(listProjectAgentPages).not.toHaveBeenCalled();
    });

    it("is unavailable on a host with no Project threads to name", async () => {
      const bare = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });
      const response = await bare(
        new Request("http://127.0.0.1/api/browser/project-agent-pages", {
          method: "POST",
          headers: { "x-octant-window-capability": capability },
          body: JSON.stringify({ projectId, mode: "work" }),
        }),
      );
      expect(response?.status).toBe(503);
    });
  });

  describe("paired-device remote hold, profile visibility, and flows", () => {
    it("admits take-over, input, stream, file upload, and hand-back only for a person-paired device and refuses hub-roster or agent-grant callers", async () => {
      const leaseId = "33333333-3333-4333-8333-333333333333";
      const chooserId = "44444444-4444-4444-8444-444444444444";
      const target = {
        threadId,
        contextId,
        tabId: "tab-1",
        documentVersion: "a".repeat(64),
        profileKind: "personal" as const,
        originPolicyVersion: "policy-v1",
      };
      const pairedBrowserControl = {
        takeOver: vi.fn(async () => ({
          status: "held" as const,
          leaseId: leaseId as never,
          expiresAt: "2026-11-20T12:00:00.000Z" as never,
          target: target as never,
        })),
        handBackForThread: vi.fn(async () => ({ status: "released" as const })),
        execute: vi.fn(async () => ({
          status: "input" as const,
          lastAcceptedSequence: 1,
          effect: "completed" as const,
        })),
        openStream: vi.fn(() => ({
          status: "stream" as const,
          stream: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(`${JSON.stringify({ kind: "reclaimed-locally" })}\n`),
              );
              controller.close();
            },
          }),
        })),
        uploadFile: vi.fn(async () => ({ status: "released" as const })),
      };
      const route = createBrowserAutomationRouteHandler({
        service: service as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        pairedBrowserControl: pairedBrowserControl as any,
        resolvePairedDeviceName: () => "Henrik's iPhone",
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });

      const bindRemote = (
        request: Request,
        admittedBy?: "host-person" | "hub-roster",
        origin = "https://octant.example",
        accessLevel?: "approve-and-steer" | "read-only",
      ) => {
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin,
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
            ...(admittedBy === undefined ? {} : { admittedBy }),
            ...(accessLevel === undefined ? {} : { accessLevel }),
          }),
          scopeId: windowId,
        });
        return request;
      };

      // Hub-introduced device and agent grant are refused remote-control-not-person.
      for (const path of [
        "/api/browser/contexts/take-over",
        "/api/browser/contexts/hand-back",
        "/api/browser/remote-control/input",
        "/api/browser/remote-control/stream",
        "/api/browser/remote-control/file",
      ]) {
        const roster = bindRemote(
          new Request(`http://127.0.0.1${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ threadId }),
          }),
          "hub-roster",
        );
        const rosterRes = await route(roster);
        expect(rosterRes?.status).toBe(403);
        expect(await rosterRes?.json()).toEqual({
          status: "refused",
          reason: "remote-control-not-person",
        });

        const agentGrant = bindRemote(
          new Request(`http://127.0.0.1${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ threadId }),
          }),
          "host-person",
          "octant-agent-access",
        );
        const grantRes = await route(agentGrant);
        expect(grantRes?.status).toBe(403);
        expect(await grantRes?.json()).toEqual({
          status: "refused",
          reason: "remote-control-not-person",
        });

        // A device the person paired below Full is held to its level.
        for (const level of ["approve-and-steer", "read-only"] as const) {
          const below = bindRemote(
            new Request(`http://127.0.0.1${path}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ threadId }),
            }),
            "host-person",
            "https://octant.example",
            level,
          );
          const belowRes = await route(below);
          expect(belowRes?.status).toBe(403);
        }

        // No window capability and no session.
        const noSession = await route(
          new Request(`http://127.0.0.1${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ threadId }),
          }),
        );
        expect([401, 403]).toContain(noSession?.status);
      }
      expect(pairedBrowserControl.takeOver).not.toHaveBeenCalled();

      // Person-paired device opens a lease, streams NDJSON, sends touch input, uploads file, and hands back.
      const takeOverReq = bindRemote(
        new Request("http://127.0.0.1/api/browser/contexts/take-over", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId }),
        }),
        "host-person",
      );
      const takeOverRes = await route(takeOverReq);
      expect(takeOverRes?.status).toBe(200);
      expect(await takeOverRes?.json()).toMatchObject({
        pairedLease: { leaseId },
      });

      const streamReq = bindRemote(
        new Request("http://127.0.0.1/api/browser/remote-control/stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ leaseId }),
        }),
        "host-person",
      );
      const streamRes = await route(streamReq);
      expect(streamRes?.status).toBe(200);
      expect(streamRes?.headers.get("content-type")).toBe("application/x-ndjson");
      expect(await streamRes?.text()).toContain("reclaimed-locally");

      const inputReq = bindRemote(
        new Request("http://127.0.0.1/api/browser/remote-control/input", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "input",
            leaseId,
            sequence: 1,
            events: [{ kind: "tap", frameId: 1, x: 0.5, y: 0.5 }],
          }),
        }),
        "host-person",
      );
      const inputRes = await route(inputReq);
      expect(inputRes?.status).toBe(200);
      expect(await inputRes?.json()).toEqual({
        status: "input",
        lastAcceptedSequence: 1,
        effect: "completed",
      });

      const fileReq = bindRemote(
        new Request("http://127.0.0.1/api/browser/remote-control/file", {
          method: "POST",
          headers: {
            "content-type": "application/octet-stream",
            "x-octant-browser-lease-id": leaseId,
            "x-octant-browser-chooser-id": chooserId,
            "x-octant-browser-file-name": "photo.png",
          },
          body: new Uint8Array([1, 2, 3, 4]),
        }),
        "host-person",
      );
      const fileRes = await route(fileReq);
      expect(fileRes?.status).toBe(200);
      expect(pairedBrowserControl.uploadFile).toHaveBeenCalledOnce();

      const handBackReq = bindRemote(
        new Request("http://127.0.0.1/api/browser/contexts/hand-back", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, leaseId }),
        }),
        "host-person",
      );
      const handBackRes = await route(handBackReq);
      expect(handBackRes?.status).toBe(200);
      expect(pairedBrowserControl.handBackForThread).toHaveBeenCalledOnce();
    });

    it("lets a person-paired device see signed-in profile pages and manage profiles/flows while keeping cookie import local", async () => {
      const profiles = {
        execute: vi.fn(async (_caller, command) =>
          command.kind === "import-sources"
            ? {
                kind: "browser-profile-refused" as const,
                reason: "profile-not-local" as const,
                message: "Cookie import is done on this Mac.",
              }
            : { kind: "browser-profiles" as const, profiles: [] },
        ),
      };
      const flows = {
        summaries: vi.fn(() => []),
        delete: vi.fn(() => true),
      };
      const profileSnapshot = {
        status: "running",
        threadId,
        context: {
          contextId,
          threadId,
          actionId: "70000000-0000-4000-8000-000000000001",
          correlationId: "80000000-0000-4000-8000-000000000001",
          authority,
          policy: {
            profileMode: "isolated",
            profile: { kind: "personal" },
            allowedOrigins: ["https://account.example"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
          state: "active",
          createdAt: "2026-10-31T12:00:00.000Z",
        },
        observation: {
          contextId,
          actionId: "70000000-0000-4000-8000-000000000001",
          correlationId: "80000000-0000-4000-8000-000000000001",
          authority,
          url: "https://account.example/home",
          title: "Account Home",
          extractedText: "Signed in",
          screenshotDataUrl: "data:image/jpeg;base64,AAAA",
          observedAt: "2026-10-31T12:00:00.000Z",
          stale: false,
        },
        evidence: [],
      };
      const route = createBrowserAutomationRouteHandler({
        service: {
          ...service,
          inspectThread: vi.fn(() => profileSnapshot),
          peekThread: vi.fn(async () => profileSnapshot),
        } as any,
        authority: { canAccessWindow: () => true, resolve: () => authority },
        profiles: profiles as any,
        flows: flows as any,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });

      const makeRemote = (
        path: string,
        body: unknown,
        admittedBy: "host-person" | "hub-roster",
      ) => {
        const req = new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        bindPrincipalRouteContext(req, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
            admittedBy,
          }),
          scopeId: windowId,
        });
        return req;
      };

      const personRead = await route(
        makeRemote("/api/browser/contexts/current", { threadId }, "host-person"),
      );
      expect(await personRead?.json()).toMatchObject({
        observation: { url: "https://account.example/home", title: "Account Home" },
      });

      const rosterRead = await route(
        makeRemote("/api/browser/contexts/current", { threadId }, "hub-roster"),
      );
      expect(await rosterRead?.json()).toMatchObject({
        failure: { reason: "profile-not-local" },
      });

      const personProfiles = await route(
        makeRemote("/api/browser/profiles", { kind: "list" }, "host-person"),
      );
      expect(personProfiles?.status).toBe(200);
      expect(profiles.execute).toHaveBeenCalledWith(
        "person-paired-device",
        { kind: "list" },
        expect.objectContaining({ kind: "remote-device" }),
      );

      const personFlows = await route(
        makeRemote("/api/browser/flows", { kind: "list" }, "host-person"),
      );
      expect(await personFlows?.json()).toEqual({ kind: "browser-flows", flows: [] });

      const rosterFlows = await route(
        makeRemote("/api/browser/flows", { kind: "list" }, "hub-roster"),
      );
      expect(await rosterFlows?.json()).toMatchObject({
        kind: "browser-flows-refused",
        reason: "not-local",
      });
    });

    it("refuses take-over on /api/browser/remote-control/input when the thread is outside the device's Project scope", async () => {
      const store = new WindowAuthorityStore();
      const windowId = "10000000-0000-4000-8000-000000000001" as never;
      const outOfScopeThread = decodeBrowserThreadId("99000000-0000-4000-8000-000000000099");
      const execute = vi.fn();
      const route = createBrowserAutomationRouteHandler({
        service: {} as any,
        authority: { canAccessWindow: () => false, resolve: () => undefined },
        pairedBrowserControl: {
          takeOver: vi.fn(),
          handBack: vi.fn(),
          execute,
          openStream: vi.fn(),
          uploadFile: vi.fn(),
        } as any,
        windowAuthorityStore: store,
        maxRequestBodySize: 64_000,
      });

      const req = new Request("http://127.0.0.1/api/browser/remote-control/input", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "take-over",
          target: {
            threadId: outOfScopeThread,
            contextId: "88000000-0000-4000-8000-000000000088",
            tabId: "tab-1",
            documentVersion: "a".repeat(64),
            profileKind: "private",
            originPolicyVersion: "v1",
          },
        }),
      });
      bindPrincipalRouteContext(req, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000001" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });

      const response = await route(req);
      expect(response?.status).toBe(403);
      expect(await response?.json()).toEqual({ status: "refused", reason: "authority-ended" });
      expect(execute).not.toHaveBeenCalled();
    });
  });
});

describe("browser page offer routes", () => {
  const pageId = "26000000-0000-4000-8000-000000000001";
  const offer = {
    pageId,
    status: "offered" as const,
    profile: { kind: "private" as const },
  };
  const command = { threadId, mode: "work", pageId };
  const emptySnapshot: BrowserAutomationSnapshot = {
    status: "ready",
    threadId: threadId as never,
    evidence: [],
  };

  function routes() {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    const service = {
      create: vi.fn(async (_input: unknown) => emptySnapshot),
      act: async () => emptySnapshot,
      cancel: async () => emptySnapshot,
      stop: vi.fn(async (..._input: ReadonlyArray<unknown>) => emptySnapshot),
      inspect: () => emptySnapshot,
      inspectThread: () => emptySnapshot,
      releaseThread: async () => emptySnapshot,
    };
    const pageOffers = {
      read: vi.fn(async () => offer),
      claim: vi.fn(async () => ({ status: "claimed" as const, profile: offer.profile })),
      dismiss: vi.fn((..._args: ReadonlyArray<unknown>) => ({ status: "dismissed" as const })),
      release: vi.fn(() => ({ status: "released" as const })),
      holdForOpen: vi.fn((..._args: ReadonlyArray<unknown>) => "held" as string),
    };
    const handler = createBrowserAutomationRouteHandler({
      service,
      pageOffers: pageOffers as never,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });
    const call = (
      path: string,
      payload: unknown,
      device?: { readonly admittedBy?: "host-person" | "hub-roster"; readonly level?: string },
    ) => {
      const request = new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(payload),
      });
      if (device !== undefined) {
        bindPrincipalRouteContext(request, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: "90000000-0000-4000-8000-000000000001" as never,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "a1000000-0000-4000-8000-000000000001" as never,
            ...(device.admittedBy === undefined ? {} : { admittedBy: device.admittedBy }),
            ...(device.level === undefined ? {} : { accessLevel: device.level as never }),
          }),
          scopeId: windowId,
        });
      }
      return handler(request);
    };
    return { call, pageOffers, service };
  }

  it("shows the offer on the thread's Browser read and claims and dismisses it for a local window", async () => {
    const { call, pageOffers } = routes();
    const read = await call("/api/browser/contexts/current", { threadId });
    expect(await read?.json()).toMatchObject({ reopenOffer: offer });
    const claimed = await call("/api/browser/page-offer/claim", command);
    expect(await claimed?.json()).toEqual({ status: "claimed", profile: offer.profile });
    const dismissed = await call("/api/browser/page-offer/dismiss", command);
    expect(await dismissed?.json()).toEqual({ status: "dismissed" });
    expect(pageOffers.claim).toHaveBeenCalledOnce();
    expect(pageOffers.dismiss).toHaveBeenCalledOnce();
  });

  it("opens as the person and honours a reopen only while this window holds the reservation", async () => {
    const { call, service, pageOffers } = routes();
    const open = {
      ...body(),
      reopenPageId: pageId,
    };
    await call("/api/browser/contexts", open);
    expect(service.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ openedByPerson: true, reopensPageId: pageId }),
    );
    pageOffers.holdForOpen.mockReturnValue("not-offered");
    await call("/api/browser/contexts", open);
    const unheld = service.create.mock.calls.at(-1)?.[0] as { reopensPageId?: string };
    expect(unheld.reopensPageId).toBeUndefined();
  });

  it("refuses an open that names a page another window holds, with a reason the pane shows", async () => {
    const { call, service, pageOffers } = routes();
    pageOffers.holdForOpen.mockReturnValue("held-by-other");
    const response = await call("/api/browser/contexts", { ...body(), reopenPageId: pageId });
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({
      category: "unavailable",
      message: expect.stringContaining("Another window or device"),
    });
    expect(service.create).not.toHaveBeenCalled();
  });

  it("gives a reservation back on the release route", async () => {
    const { call, pageOffers } = routes();
    const released = await call("/api/browser/page-offer/release", command);
    expect(await released?.json()).toEqual({ status: "released" });
    expect(pageOffers.release).toHaveBeenCalledOnce();
  });

  it("names the paired device, not the host, on what it dismisses and closes", async () => {
    const { call, service, pageOffers } = routes();
    const device = { admittedBy: "host-person" as const };
    await call("/api/browser/page-offer/dismiss", command, device);
    expect(pageOffers.dismiss.mock.calls[0]?.[2]).toMatchObject({
      kind: "remote-device",
      deviceId: "90000000-0000-4000-8000-000000000001",
    });
    await call(
      "/api/browser/contexts/stop",
      { contextId: "25000000-0000-4000-8000-000000000001", threadId },
      { level: "read-only" },
    );
    expect(service.stop.mock.calls[0]?.[4]).toMatchObject({ kind: "remote-device" });
  });

  it("follows the open rule for a device the host's own person paired at Full", async () => {
    const { call } = routes();
    const device = { admittedBy: "host-person" as const };
    const read = await call("/api/browser/contexts/current", { threadId }, device);
    expect(await read?.json()).toMatchObject({ reopenOffer: offer });
    const claimed = await call("/api/browser/page-offer/claim", command, device);
    expect(await claimed?.json()).toMatchObject({ status: "claimed" });
  });

  it.each([
    [
      "a device paired below Full",
      { admittedBy: "host-person" as const, level: "approve-and-steer" },
    ],
    ["a read-only device", { admittedBy: "host-person" as const, level: "read-only" }],
    ["a hub-introduced device", { admittedBy: "hub-roster" as const }],
    ["a restricted device", {}],
  ])("gives %s neither the offer nor the action, and touches no record", async (_name, device) => {
    const { call, pageOffers } = routes();
    const read = await call("/api/browser/contexts/current", { threadId }, device);
    expect(JSON.stringify(await read?.json())).not.toContain("reopenOffer");
    for (const action of ["claim", "dismiss", "release"]) {
      const refused = await call(`/api/browser/page-offer/${action}`, command, device);
      expect(await refused?.json()).toEqual({ status: "refused", reason: "not-allowed" });
    }
    expect(pageOffers.read).not.toHaveBeenCalled();
    expect(pageOffers.claim).not.toHaveBeenCalled();
    expect(pageOffers.dismiss).not.toHaveBeenCalled();
  });

  it("propagates the paired device EventActor across browser mutation routes instead of local-user", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: "A".repeat(43), now: 1_000 });
    const deviceId = "90000000-0000-4000-8000-000000000001";
    const expectedActor = {
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    };
    const projectId = "41000000-0000-4000-8000-000000000001";
    const ctxId = "25000000-0000-4000-8000-000000000001";
    const runId = "26000000-0000-4000-8000-000000000001";
    const approvalId = "27000000-0000-4000-8000-000000000001";
    const permissionId = "28000000-0000-4000-8000-000000000001";
    const grantId = "29000000-0000-4000-8000-000000000001";
    const snap = {
      threadId,
      status: "ready",
      evidence: [],
      contexts: [],
    };
    const service = {
      create: vi.fn(async () => snap),
      act: vi.fn(async () => snap),
      cancel: vi.fn(async () => snap),
      stop: vi.fn(async () => snap),
      inspect: vi.fn(() => snap),
      inspectThread: vi.fn(() => snap),
      releaseThread: vi.fn(async () => snap),
    };
    const downloadPermissions = {
      execute: vi.fn(async () => ({
        kind: "download-permission-revoked" as const,
        permissionId: permissionId as never,
      })),
    };
    const uploadPermissions = {
      execute: vi.fn(async () => ({
        kind: "upload-permission-revoked" as const,
        permissionId: permissionId as never,
      })),
    };
    const sessionGrants = {
      execute: vi.fn(async () => ({
        kind: "browser-session-revoked" as const,
        grantId: grantId as never,
      })),
    };
    const approvals = {
      list: vi.fn(
        () =>
          [
            {
              approvalId,
              threadId,
              mode: "code",
              origin: "https://example.com",
              requestedAt: "2026-09-09T10:00:00.000Z",
            },
          ] as never,
      ),
      decide: vi.fn(() => true),
    };
    const answeredElsewhere = vi.fn((_threadId: string) => undefined);
    const pageOffers = {
      read: vi.fn(async () => undefined),
      claim: vi.fn(async () => ({ status: "refused" as const, reason: "not-offered" as const })),
      release: vi.fn(() => ({ status: "released" as const })),
      dismiss: vi.fn(() => ({ status: "dismissed" as const })),
      holdForOpen: vi.fn(() => "not-offered" as const),
    };
    const projectBrowsers = {
      execute: vi.fn(async () => ({
        kind: "project-browser" as const,
        browser: {
          projectId: projectId as never,
          mode: "work" as const,
          subjectId: threadId as never,
        },
      })),
    };
    const boundActors: Array<unknown> = [];
    const flow = decodeBrowserFlow({
      name: "Check",
      savedAt: "2026-11-29T12:00:00.000Z",
      steps: [
        {
          operation: "navigate",
          input: { operation: "navigate", url: "https://example.com/" },
          expect: { path: "/" },
        },
      ],
    });
    const flowRuns = new BrowserFlowRuns({
      readFlow: () => flow,
      tasks: () => [
        {
          threadId: threadId as never,
          mode: "work",
          title: "Flow thread",
          modelId: "model-1" as never,
          accessLabel: "Auto",
          profileLabel: "Private",
        },
      ],
      bindTask: (_w, _p, _t, actor) => {
        boundActors.push(actor);
        return {
          fingerprint: "fp-1",
          refs: () => [],
          execute: async () => ({
            isError: true,
            result: {
              failedStep: {
                step: 1,
                operation: "navigate",
                reason: "person-handoff",
              },
            },
          }),
          claim: () => ({ release: () => undefined }),
        };
      },
      uuid: () => runId,
      now: () => 1_000,
    });
    const handler = createBrowserAutomationRouteHandler({
      service: service as never,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      downloadPermissions,
      uploadPermissions,
      sessionGrants,
      approvals,
      answeredElsewhere,
      pageOffers,
      projectBrowsers,
      flows: { summaries: () => [], delete: () => true },
      flowRuns,
      windowAuthorityStore: store,
      maxRequestBodySize: 64_000,
    });

    const fromPaired = (path: string, payload: unknown) => {
      const request = new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "11111111-1111-4111-8111-111111111111" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000001" as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });
      return handler(request);
    };

    try {
      expect(
        (await fromPaired("/api/browser/download-permissions", { kind: "revoke", permissionId }))
          ?.status,
      ).toBe(200);
      expect(downloadPermissions.execute).toHaveBeenLastCalledWith(
        windowId,
        { kind: "revoke", permissionId },
        expectedActor,
      );

      expect(
        (await fromPaired("/api/browser/upload-permissions", { kind: "revoke", permissionId }))
          ?.status,
      ).toBe(200);
      expect(uploadPermissions.execute).toHaveBeenLastCalledWith(
        windowId,
        { kind: "revoke", permissionId },
        expectedActor,
      );

      expect(
        (await fromPaired("/api/browser/session-grants", { kind: "revoke", grantId }))?.status,
      ).toBe(200);
      expect(sessionGrants.execute).toHaveBeenLastCalledWith(
        windowId,
        { kind: "revoke", grantId },
        expectedActor,
      );

      expect(
        (
          await fromPaired("/api/browser/approvals", {
            kind: "decide",
            approvalId,
            decision: "approved",
            remember: true,
          })
        )?.status,
      ).toBe(200);
      expect(approvals.decide).toHaveBeenLastCalledWith(
        windowId,
        expect.objectContaining({ approvalId, decision: "approved", remember: true }),
        expectedActor,
      );
      // The device's answer marks the turn it fed, so its finish-wait keeps the card.
      expect(answeredElsewhere).toHaveBeenCalledWith(String(threadId));

      expect((await fromPaired("/api/browser/page-offer/release", command))?.status).toBe(200);
      expect(pageOffers.release).toHaveBeenLastCalledWith(windowId, command, expectedActor);

      expect(
        (await fromPaired("/api/browser/project-contexts", { kind: "stop", projectId }))?.status,
      ).toBe(200);
      expect(projectBrowsers.execute).toHaveBeenLastCalledWith(
        windowId,
        "local-window",
        { kind: "stop", projectId },
        expectedActor,
      );

      expect(
        (
          await fromPaired("/api/browser/flows", {
            kind: "review-run",
            projectId,
            threadId,
            mode: "work",
            name: "Check",
          })
        )?.status,
      ).toBe(200);
      expect(
        (await fromPaired("/api/browser/flows", { kind: "start-run", runId, values: [] }))?.status,
      ).toBe(200);
      expect((await fromPaired("/api/browser/flows", { kind: "cancel-run", runId }))?.status).toBe(
        200,
      );
      expect(boundActors.length).toBeGreaterThanOrEqual(2);
      for (const actor of boundActors) expect(actor).toEqual(expectedActor);

      expect(
        (
          await fromPaired("/api/browser/actions", {
            actionId: "31000000-0000-4000-8000-000000000001",
            contextId: ctxId,
            correlationId: "32000000-0000-4000-8000-000000000001",
            authority,
            kind: "click",
            point: { x: 0.5, y: 0.5 },
          })
        )?.status,
      ).toBe(200);
      expect(service.act).toHaveBeenLastCalledWith(
        expect.objectContaining({ windowId, actor: expectedActor }),
      );

      expect(
        (
          await fromPaired("/api/browser/contexts/cancel", {
            threadId,
            contextId: ctxId,
            cancellation: {
              actionId: "31000000-0000-4000-8000-000000000001",
              correlationId: "32000000-0000-4000-8000-000000000001",
              authority,
              reason: "user-requested",
            },
          })
        )?.status,
      ).toBe(200);
      expect(service.cancel).toHaveBeenLastCalledWith(
        expect.objectContaining({ windowId, threadId, contextId: ctxId, actor: expectedActor }),
      );
    } finally {
      flowRuns.close();
    }
  });
});

describe("Login permission from a device that acts as the person", () => {
  const deviceId = "90000000-0000-4000-8000-000000000001";
  const deviceScope = deviceId as WindowId;
  const item = {
    store: "onepassword" as const,
    accountId: "a".repeat(26),
    vaultId: "v".repeat(26),
    itemId: "i".repeat(26),
  };
  const page = decodeBrowserCredentialTarget({
    contextId,
    threadId,
    mode: "work",
    projectId: authority.projectId,
    profile: { kind: "project", projectId: authority.projectId },
    topOrigin: "https://login.example:8443",
    frame: { kind: "top", origin: "https://login.example:8443" },
  });
  // The fixture's private fields are what the host keeps; none may reach a device.
  const saved = decodeBrowserCredentialMetadata({
    item,
    title: "Fixture login",
    version: 1,
    websiteOrigins: [page.topOrigin, "https://other-site.example"],
    storeRevision: "link-1",
  });
  const candidate = { item, accountName: "Personal", vaultName: "Private", title: "Fixture login" };

  function setup(options: { readonly holds?: boolean } = {}) {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    const record = vi.fn();
    const candidates = vi.fn(async () => ({
      status: "listed" as const,
      ...decodeBrowserCredentialCandidateList({ candidates: [candidate], truncated: false }),
    }));
    let sequence = 10;
    const credentialUse = createBrowserCredentialUseService({
      currentTarget: async () => ({ kind: "browser-credential-target", target: page }),
      metadata: async () => ({ status: "described", metadata: saved }),
      candidates,
      record,
      now: () => Date.parse("2026-12-01T10:00:00Z"),
      uuid: () => `b0000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
    });
    const execute = vi.spyOn(credentialUse, "execute");
    const holdsPage = vi.fn(() => options.holds ?? true);
    const login = createBrowserAutomationRouteHandler({
      service: {
        create: async () => snapshot,
        act: async () => snapshot,
        cancel: async () => snapshot,
        stop: async () => snapshot,
        inspect: () => snapshot,
        inspectThread: () => snapshot,
        releaseThread: async () => snapshot,
      },
      credentialUse,
      pairedBrowserControl: { holdsPage } as never,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      windowAuthorityStore: store,
      maxRequestBodySize: 4096,
    });
    return { login, record, candidates, execute, holdsPage };
  }

  const device = (overrides: Partial<Parameters<typeof createRemoteDevicePrincipal>[0]> = {}) =>
    createRemoteDevicePrincipal({
      hostId: "local" as never,
      deviceId: deviceId as never,
      credentialGeneration: 1,
      origin: "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "a1000000-0000-4000-8000-000000000001" as never,
      admittedBy: "host-person",
      ...overrides,
    });
  type Principal = ReturnType<typeof device>;
  const post = (command: object, principal?: Principal) => {
    const request = new Request("http://127.0.0.1/api/browser/credential-use", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(principal === undefined ? { "x-octant-window-capability": capability } : {}),
      },
      body: JSON.stringify({ contextId, threadId, mode: "work", ...command }),
    });
    if (principal !== undefined)
      bindPrincipalRouteContext(request, { principal, scopeId: deviceScope });
    return request;
  };
  async function answer(
    login: ReturnType<typeof setup>["login"],
    command: object,
    principal?: Principal,
  ) {
    const response = await login(post(command, principal));
    const text = (await response?.text()) ?? "";
    return { status: response?.status, text, body: JSON.parse(text) as Record<string, unknown> };
  }

  it("reviews one item for the page's exact site, allows it, and records the grant a window records", async () => {
    const atWindow = setup();
    const atDevice = setup();
    const grantOf = async (f: ReturnType<typeof setup>, principal?: Principal) => {
      const reviewed = await answer(
        f.login,
        { kind: "review-browser-credential", item },
        principal,
      );
      expect(reviewed.body).toMatchObject({
        kind: "browser-credential-review",
        metadata: { title: "Fixture login" },
        target: { topOrigin: page.topOrigin, profile: page.profile },
      });
      const allowed = await answer(
        f.login,
        { kind: "allow-browser-credential", reviewId: reviewed.body.reviewId, scope: "project" },
        principal,
      );
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ kind: "browser-credential-grants" });
      return f.record.mock.calls.at(-1);
    };
    const windowGrant = await grantOf(atWindow);
    const deviceGrant = await grantOf(atDevice, device());
    expect(atDevice.holdsPage).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId,
        sessionId: "a1000000-0000-4000-8000-000000000001",
        credentialGeneration: 1,
      }),
      contextId,
    );
    // The same grant, with the device's scope id and the device as the actor.
    expect(deviceGrant?.[0]).toEqual({ ...windowGrant?.[0], windowId: deviceScope });
    expect(windowGrant?.[1]).toBeUndefined();
    expect(deviceGrant?.[1]).toEqual({ kind: "remote-device", actorId: deviceId, deviceId });
  });

  it("revokes a permission from the device", async () => {
    const f = setup();
    const reviewed = await answer(f.login, { kind: "review-browser-credential", item }, device());
    const allowed = await answer(
      f.login,
      { kind: "allow-browser-credential", reviewId: reviewed.body.reviewId, scope: "task" },
      device(),
    );
    const grantId = (allowed.body.grants as ReadonlyArray<{ grantId: string }>)[0]?.grantId;
    const revoked = await answer(f.login, { kind: "revoke-browser-credential", grantId }, device());
    expect(revoked.body).toEqual({ kind: "browser-credential-grants", grants: [] });
    expect(f.record).toHaveBeenLastCalledWith(
      { name: "browser-credential.revoked", grantId, reason: "revoked", windowId: deviceScope },
      { kind: "remote-device", actorId: deviceId, deviceId },
    );
  });

  it("answers a device with names and ids alone: no value, no store change, and no other site", async () => {
    const f = setup();
    const listed = await answer(f.login, { kind: "list-browser-credential-candidates" }, device());
    expect(listed.body).toEqual({
      kind: "browser-credential-candidates",
      topOrigin: page.topOrigin,
      candidates: [candidate],
      truncated: false,
    });
    expect(f.candidates).toHaveBeenCalledWith(page.topOrigin);
    const reviewed = await answer(f.login, { kind: "review-browser-credential", item }, device());
    const allowed = await answer(
      f.login,
      { kind: "allow-browser-credential", reviewId: reviewed.body.reviewId, scope: "project" },
      device(),
    );
    const grants = await answer(f.login, { kind: "list-browser-credential-grants" }, device());
    for (const response of [listed, reviewed, allowed, grants]) {
      expect(response.status).toBe(200);
      expect(response.text).not.toContain("other-site.example");
      expect(response.text).not.toMatch(
        /"password"|"username"|"reference"|op:\/\/|"value"|"fields"|linkedAt/i,
      );
    }
    expect(reviewed.body).toMatchObject({ metadata: { websiteOrigins: [page.topOrigin] } });
    // A device's command never names a store to link, unlock or change.
    for (const command of [
      { kind: "link-secret-store", store: "onepassword" },
      { kind: "list-browser-credential-candidates", origin: "https://other-site.example" },
      { kind: "review-browser-credential", item: { ...item, unlock: true } },
    ])
      expect((await f.login(post(command, device())))?.status).toBe(400);
  });

  it.each([
    ["a device below Full", device({ accessLevel: "approve-and-steer" })],
    ["a read-only device", device({ accessLevel: "read-only" })],
    ["a hub member that is not an owner device", device({ admittedBy: "hub-roster" })],
    ["an agent grant", device({ origin: AGENT_ACCESS_ORIGIN })],
  ])("refuses %s before anything runs", async (_name, principal) => {
    const f = setup();
    const refused = await answer(
      f.login,
      { kind: "list-browser-credential-candidates" },
      principal,
    );
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ category: "unauthorized" });
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.candidates).not.toHaveBeenCalled();
  });

  it("refuses a device that does not hold the page", async () => {
    const f = setup({ holds: false });
    for (const command of [
      { kind: "list-browser-credential-candidates" },
      { kind: "review-browser-credential", item },
      { kind: "list-browser-credential-grants" },
    ]) {
      const refused = await answer(f.login, command, device());
      expect(refused.body).toMatchObject({
        kind: "browser-credential-refused",
        reason: "hold-required",
      });
    }
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  });
});
