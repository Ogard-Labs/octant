import { randomBytes } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { BindingReceiptStore } from "./bindingReceiptStore";
import {
  authenticateProjectRequest,
  createProjectBindingRouteHandler,
} from "./projectBindingRoutes";
import { NATIVE_MAIN_HOST_FEATURES } from "./desktopBrokerAdmission";
import { ProjectRootError } from "./projectRootPort";
import { WindowAuthorityError, WindowAuthorityStore } from "./windowAuthorityStore";

const secret = randomBytes(32).toString("base64url");
const capability = randomBytes(32).toString("base64url");
const rendererIdentity = randomBytes(32).toString("base64url");
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000521");

describe("project binding routes", () => {
  it("registers window authority and issues only opaque receipt metadata", async () => {
    const dependencies = routeDependencies(secret);
    const handle = createProjectBindingRouteHandler(dependencies);
    const registration = await handle(
      desktopRequest("/api/desktop/window-authorities", {
        windowId,
        capability,
        rendererIdentity,
      }),
    );
    expect(registration?.status).toBe(204);
    expect(
      dependencies.windowAuthorityStore.authenticateRenderer(capability, rendererIdentity, 0),
    ).toBe(windowId);

    const response = await handle(
      desktopRequest("/api/desktop/project-binding-receipts", {
        windowId,
        projectType: "work",
        path: "/unvalidated/private/path",
      }),
    );
    expect(response?.status).toBe(201);
    const body = await response?.json();
    expect(body).toMatchObject({ projectType: "work" });
    expect(body.receiptId).toHaveLength(43);
    expect(JSON.stringify(body)).not.toContain("unvalidated");
    expect(dependencies.projectRootPort.validate).toHaveBeenCalledWith(
      "work",
      "/unvalidated/private/path",
    );
  });

  it("mints and renews a short native lease only through authenticated desktop requests", async () => {
    const dependencies = routeDependencies(secret);
    const handle = createProjectBindingRouteHandler(dependencies);
    const source = {
      kind: "native-nightly",
      processRegistration: randomBytes(32).toString("base64url"),
      incarnation: "a".repeat(64),
      generation: 3,
    };
    const nativeMainToken = randomBytes(32).toString("base64url");
    const body = { windowId, capability, rendererIdentity, nativeMainToken, source };
    const denied = await handle(
      desktopRequest("/api/desktop/native-window-authorities", body, "wrong"),
    );
    expect(denied?.status).toBe(401);
    const withoutMainToken = await handle(
      desktopRequest("/api/desktop/native-window-authorities", {
        windowId,
        capability,
        rendererIdentity,
        source,
      }),
    );
    expect(withoutMainToken?.status).toBe(400);
    const minted = await handle(desktopRequest("/api/desktop/native-window-authorities", body));
    expect(minted?.status).toBe(201);
    expect(await minted?.json()).toEqual({
      expiresAt: 16_000,
      generation: 3,
      leaseMs: 15_000,
      hostFeatures: NATIVE_MAIN_HOST_FEATURES,
    });
    expect(
      dependencies.windowAuthorityStore.authenticateNativeMain(capability, nativeMainToken, 15_999),
    ).toBe(windowId);
    const renewal = new Request("http://127.0.0.1:13773/api/desktop/native-window-authorities", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-octant-desktop-secret": secret },
      body: JSON.stringify({ windowId, capability, source }),
    });
    expect((await handle(renewal))?.status).toBe(200);
    expect(
      dependencies.windowAuthorityStore.authenticateRenderer(capability, rendererIdentity, 15_999),
    ).toBe(windowId);
    expect(() => dependencies.windowAuthorityStore.authenticate(capability, 16_000)).toThrow(
      WindowAuthorityError,
    );
  });

  it("refuses caller-selected native lease lifetime or source shape without minting authority", async () => {
    const dependencies = routeDependencies(secret);
    const handle = createProjectBindingRouteHandler(dependencies);
    const source = {
      kind: "native-nightly",
      processRegistration: randomBytes(32).toString("base64url"),
      incarnation: "a".repeat(64),
      generation: 1,
    };
    for (const body of [
      { windowId, capability, rendererIdentity, source, expiresAt: Number.MAX_SAFE_INTEGER },
      { windowId, capability, rendererIdentity, source: { ...source, pid: 1 } },
      { windowId, capability, rendererIdentity, source: { ...source, generation: 0 } },
    ]) {
      expect(
        (await handle(desktopRequest("/api/desktop/native-window-authorities", body)))?.status,
      ).toBe(400);
    }
    expect(dependencies.windowAuthorityStore.size()).toBe(0);
  });

  it("fails closed for absent or mismatched secrets, renderer origins, foreign hosts, and excess input", async () => {
    for (const [request, status] of [
      [desktopRequest("/api/desktop/window-authorities", { windowId, capability }, "wrong"), 401],
      [
        new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
          method: "POST",
          headers: { origin: "file://", "x-octant-desktop-secret": secret },
          body: JSON.stringify({ windowId, capability }),
        }),
        401,
      ],
      [
        new Request("http://192.168.1.5:13773/api/desktop/window-authorities", {
          method: "POST",
          headers: { "x-octant-desktop-secret": secret },
          body: JSON.stringify({ windowId, capability }),
        }),
        401,
      ],
      [
        desktopRequest("/api/desktop/window-authorities", {
          windowId,
          capability,
          unexpected: true,
        }),
        400,
      ],
    ] as const) {
      const response = await createProjectBindingRouteHandler(routeDependencies(secret))(request);
      expect(response?.status).toBe(status);
      expect(response?.headers.get("access-control-allow-origin")).toBeNull();
      const responseText = await response?.text();
      expect(responseText).not.toContain(secret);
      expect(responseText).not.toContain("/unvalidated");
    }

    const unavailable = await createProjectBindingRouteHandler(routeDependencies(undefined))(
      desktopRequest("/api/desktop/window-authorities", { windowId, capability }),
    );
    expect(unavailable?.status).toBe(503);
  });

  it("revokes a window and enforces the body limit", async () => {
    const onWindowRevoked = vi.fn();
    const dependencies = { ...routeDependencies(secret), onWindowRevoked };
    const handle = createProjectBindingRouteHandler({ ...dependencies, maxRequestBodySize: 256 });
    await handle(desktopRequest("/api/desktop/window-authorities", { windowId, capability }));
    const revoked = await handle(
      new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
        method: "DELETE",
        headers: { "x-octant-desktop-secret": secret },
        body: JSON.stringify({ windowId }),
      }),
    );
    expect(revoked?.status).toBe(204);
    expect(onWindowRevoked).toHaveBeenCalledWith(windowId);
    expect(() => dependencies.windowAuthorityStore.authenticate(capability, 1_001)).toThrow();

    const oversized = await handle(
      desktopRequest("/api/desktop/window-authorities", {
        windowId,
        capability,
        padding: "x".repeat(300),
      }),
    );
    expect(oversized?.status).toBe(413);
  });

  it("passes the desktop's statement that its app is quitting to a window's revocation, per request", async () => {
    const revocations: Array<unknown> = [];
    const store = new WindowAuthorityStore((_window, revocation) => revocations.push(revocation));
    const handle = createProjectBindingRouteHandler({
      ...routeDependencies(secret),
      windowAuthorityStore: store,
    });
    const revoke = async (body: unknown, providedSecret = secret) =>
      handle(
        new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
          method: "DELETE",
          headers: { "x-octant-desktop-secret": providedSecret },
          body: JSON.stringify(body),
        }),
      );
    const register = () =>
      handle(desktopRequest("/api/desktop/window-authorities", { windowId, capability }));

    await register();
    expect((await revoke({ windowId, desktopQuitAccepted: true }))?.status).toBe(204);
    await register();
    expect((await revoke({ windowId }))?.status).toBe(204);
    await register();
    expect((await revoke({ windowId, desktopQuitAccepted: false }))?.status).toBe(204);
    expect(revocations).toEqual([
      { requestedBy: "desktop", appQuitting: true },
      { requestedBy: "desktop", appQuitting: false },
      { requestedBy: "desktop", appQuitting: false },
    ]);

    // Without the desktop's secret the statement reaches nothing, and the
    // window keeps its authority.
    await register();
    expect((await revoke({ windowId, desktopQuitAccepted: true }, "wrong"))?.status).toBe(401);
    expect((await revoke({ windowId, desktopQuitAccepted: "yes" }))?.status).toBe(400);
    expect((await revoke({ windowId, extra: true }))?.status).toBe(400);
    expect(revocations).toHaveLength(3);
    expect(store.authenticate(capability, 1_001)).toBe(windowId);
  });

  it("returns retryable unavailable when host-time recovery blocks window registration", async () => {
    const unavailableStore = new WindowAuthorityStore(undefined, {
      clockPosture: () => "recovery-required",
    });
    const response = await createProjectBindingRouteHandler({
      ...routeDependencies(secret),
      windowAuthorityStore: unavailableStore,
    })(desktopRequest("/api/desktop/window-authorities", { windowId, capability }));

    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({
      category: "unavailable",
      message: "Desktop Project binding is unavailable while host time recovery is required.",
    });
  });

  it("accepts IPv6 loopback while denying query identities and unsupported methods", async () => {
    const handle = createProjectBindingRouteHandler(routeDependencies(secret));
    const ipv6 = await handle(
      new Request("http://[::1]:13773/api/desktop/window-authorities", {
        method: "POST",
        headers: { "x-octant-desktop-secret": secret },
        body: JSON.stringify({ windowId, capability }),
      }),
    );
    expect(ipv6?.status).toBe(204);

    const queryIdentity = await createProjectBindingRouteHandler(routeDependencies(secret))(
      desktopRequest(`/api/desktop/window-authorities?windowId=${windowId}`, {
        windowId,
        capability,
      }),
    );
    expect(queryIdentity?.status).toBe(400);
    expect(await queryIdentity?.json()).toMatchObject({ category: "invalid" });

    const wrongMethod = await handle(
      new Request("http://[::1]:13773/api/desktop/project-binding-receipts", {
        method: "GET",
        headers: { "x-octant-desktop-secret": secret },
      }),
    );
    expect(wrongMethod?.status).toBe(400);
    expect(await wrongMethod?.json()).toMatchObject({ category: "unsupported" });
  });

  it("derives Project window identity from capability and rejects caller-supplied identities", () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const request = new Request("http://127.0.0.1:13773/api/projects/commands", {
      headers: { "x-octant-window-capability": capability },
    });

    expect(authenticateProjectRequest({ request, body: { kind: "command" }, store, now: 1 })).toBe(
      windowId,
    );
    expect(() =>
      authenticateProjectRequest({ request, body: { kind: "command", windowId }, store, now: 1 }),
    ).toThrow();
    expect(() =>
      authenticateProjectRequest({
        request: new Request(`http://127.0.0.1:13773/api/projects/commands?windowId=${windowId}`, {
          headers: { "x-octant-window-capability": capability },
        }),
        body: { kind: "command" },
        store,
        now: 1,
      }),
    ).toThrow();
    expect(() =>
      authenticateProjectRequest({
        request: new Request("http://127.0.0.1:13773/api/projects/commands", {
          headers: { "x-octant-window-capability": "forged" },
        }),
        body: {},
        store,
        now: 1,
      }),
    ).toThrow();
  });

  it("returns 400 when Code root validation rejects a selected folder", async () => {
    const dependencies = routeDependencies(secret);
    dependencies.projectRootPort.validate = vi.fn(async () => {
      throw new ProjectRootError();
    });
    const response = await createProjectBindingRouteHandler(dependencies)(
      desktopRequest("/api/desktop/project-binding-receipts", {
        windowId,
        projectType: "code",
        path: "/unvalidated/private/path",
      }),
    );

    expect(response?.status).toBe(400);
    expect(await response?.json()).toEqual({
      category: "unavailable",
      message: "The selected Project root is unavailable.",
    });
  });

  it("preserves invalid capability authority errors instead of rewriting them as identity errors", () => {
    const store = new WindowAuthorityStore();
    vi.spyOn(store, "authenticate").mockImplementation(() => {
      throw new WindowAuthorityError("invalid", "Window capability token is invalid.");
    });

    expect(() =>
      authenticateProjectRequest({
        request: new Request("http://127.0.0.1:13773/api/projects/commands", {
          headers: { "x-octant-window-capability": "forged" },
        }),
        body: { kind: "command" },
        store,
        now: 1,
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "WindowAuthorityError",
        category: "invalid",
        message: "Window capability token is invalid.",
      }),
    );
  });
});

function routeDependencies(desktopBridgeSecret: string | undefined) {
  return {
    desktopBridgeSecret,
    windowAuthorityStore: new WindowAuthorityStore(),
    bindingReceiptStore: new BindingReceiptStore(),
    projectRootPort: {
      validate: vi.fn(async () => ({ canonicalRoot: "/canonical/project" })),
    },
    now: () => 1_000,
  };
}

function desktopRequest(path: string, body: unknown, providedSecret = secret): Request {
  return new Request(`http://127.0.0.1:13773${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-octant-desktop-secret": providedSecret,
    },
    body: JSON.stringify(body),
  });
}

describe("desktop renderer generations", () => {
  const path = "/api/desktop/window-authorities";
  const expectedOrigin = "octant-worktree://" + "1a".repeat(24);
  const token = () => randomBytes(32).toString("base64url");
  const rotation = {
    windowId,
    expectedGeneration: 0,
    newCapability: token(),
    newRendererIdentity: token(),
    newExpectedOrigin: expectedOrigin,
    previewProfile: true,
  };
  const original = { windowId, capability, rendererIdentity };
  const resumed = {
    windowId,
    capability: rotation.newCapability,
    rendererIdentity: rotation.newRendererIdentity,
    rendererGeneration: 1,
    previewProfile: true,
    expectedOrigin,
  };
  const fixture = (enabled = true) => {
    const onRevoked = vi.fn();
    const onWindowRevoked = vi.fn();
    const store = new WindowAuthorityStore(onRevoked, { worktreePreviewEnabled: enabled });
    const handle = createProjectBindingRouteHandler({
      ...routeDependencies(secret),
      windowAuthorityStore: store,
      onWindowRevoked,
    });
    const send = async (method: string, body: unknown, headers?: HeadersInit) =>
      (
        await handle(
          new Request(desktopRequest(path, body), {
            method,
            ...(headers === undefined ? {} : { headers }),
          }),
        )
      )?.status;
    return { send, store, onRevoked, onWindowRevoked };
  };

  it("rotates once without closing the window and ignores a retired window's late close", async () => {
    const { send, store, onRevoked, onWindowRevoked } = fixture();
    expect(await send("POST", original)).toBe(204);
    expect(await send("PUT", rotation, {})).toBe(401);
    expect(
      await send("PUT", rotation, { "x-octant-desktop-secret": secret, origin: expectedOrigin }),
    ).toBe(401);
    expect(await send("PUT", rotation)).toBe(204);
    const lifetime = store.rendererRequest(rotation.newCapability, 1001)?.signal;
    expect(await send("PUT", rotation)).toBe(204);
    expect(store.rendererRequest(rotation.newCapability, 1001)?.signal).toBe(lifetime);
    expect(lifetime?.aborted).toBe(false);
    expect(await send("PUT", { ...rotation, newCapability: token() })).toBe(409);
    expect(await send("PUT", { ...rotation, newRendererIdentity: token() })).toBe(409);
    expect(await send("PUT", { ...rotation, newExpectedOrigin: null, previewProfile: false })).toBe(
      409,
    );
    expect(() => store.authenticate(capability, 1001)).toThrow();
    expect(
      store.authenticateRenderer(rotation.newCapability, rotation.newRendererIdentity, 1001),
    ).toBe(windowId);
    expect(await send("DELETE", { windowId })).toBe(204);
    expect(await send("DELETE", { windowId, rendererGeneration: 0 })).toBe(204);
    expect(store.currentAuthority(windowId, 1001)).toEqual({
      windowId,
      rendererGeneration: 1,
      previewProfile: true,
      expectedOrigin,
    });
    expect(onRevoked).not.toHaveBeenCalled();
    expect(onWindowRevoked).not.toHaveBeenCalled();
    const restore = {
      ...rotation,
      expectedGeneration: 1,
      newExpectedOrigin: null,
      previewProfile: false,
      newCapability: token(),
      newRendererIdentity: token(),
    };
    expect(await send("PUT", restore)).toBe(204);
    expect(lifetime?.aborted).toBe(true);
    expect(await send("PUT", rotation)).toBe(409);
    expect(await send("DELETE", { windowId, rendererGeneration: 1 })).toBe(204);
    expect(store.currentAuthority(windowId, 1001)).toEqual({
      windowId,
      rendererGeneration: 2,
      expectedOrigin: null,
      previewProfile: false,
    });
    expect(await send("DELETE", { windowId, rendererGeneration: 2 })).toBe(204);
    expect(await send("DELETE", { windowId, rendererGeneration: 2 })).toBe(204);
    expect(onWindowRevoked).toHaveBeenCalledTimes(1);
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  it("keeps the profile through a restart and refresh without letting a refresh swap renderer", async () => {
    const { send, store } = fixture();
    expect(await send("POST", resumed)).toBe(204);
    const held = store.rendererRequest(resumed.capability, 1001)?.signal;
    expect(await send("POST", resumed)).toBe(204);
    for (const change of [
      { previewProfile: false, expectedOrigin: null },
      { expectedOrigin: "octant-worktree://" + "82".repeat(24) },
      { rendererGeneration: 2 },
      { capability: token() },
      { rendererIdentity: token() },
      { windowId: "00000000-0000-4000-8000-000000000522" },
    ])
      expect(await send("POST", { ...resumed, ...change })).toBe(409);
    expect(store.rendererRequest(resumed.capability, 1001)?.signal).toBe(held);
    expect(held?.aborted).toBe(false);
    store.registerOrRefresh({ windowId, capability: resumed.capability, now: 1001 });
    expect(store.authenticateAuthority(resumed.capability, 1001)).toEqual({
      windowId,
      rendererGeneration: 1,
      expectedOrigin,
      previewProfile: true,
    });
    expect(() =>
      store.registerOrRefresh({
        windowId,
        capability: resumed.capability,
        rendererIdentity,
        now: 1001,
      }),
    ).toThrow();
    expect(
      await send("POST", { ...original, windowId: "00000000-0000-4000-8000-000000000522" }),
    ).toBe(204);
    expect(
      await send("PUT", {
        ...rotation,
        newCapability: token(),
        newRendererIdentity: token(),
        windowId: "00000000-0000-4000-8000-000000000522",
      }),
    ).toBe(409);
  });

  it("refuses registration and rotation on other hosts, browser sessions and malformed profiles", async () => {
    const otherHost = fixture(false);
    expect(await otherHost.send("POST", resumed)).toBe(400);
    expect(await otherHost.send("POST", original)).toBe(204);
    expect(await otherHost.send("PUT", rotation)).toBe(400);
    const browser = fixture();
    browser.store.registerOrRefresh({ windowId, capability, now: 0 });
    expect(await browser.send("PUT", rotation)).toBe(409);
    const { send, store } = fixture();
    expect(await send("POST", { ...original, rendererGeneration: 1 })).toBe(400);
    expect(await send("POST", { ...resumed, rendererGeneration: 0 })).toBe(400);
    expect(await send("POST", { ...resumed, rendererIdentity: undefined })).toBe(400);
    expect(await send("POST", original)).toBe(204);
    for (const change of [
      { newExpectedOrigin: null },
      { previewProfile: false },
      { newExpectedOrigin: "null" },
      { newExpectedOrigin: expectedOrigin + "/" },
      { newExpectedOrigin: expectedOrigin.toUpperCase() },
      { newExpectedOrigin: expectedOrigin + ":13774" },
      { newExpectedOrigin: expectedOrigin.slice(0, -1) },
      { expectedGeneration: -1 },
      { expectedGeneration: Number.MAX_SAFE_INTEGER },
      { expectedGeneration: 0.5 },
      { other: true },
      { newCapability: "invalid" },
      { newRendererIdentity: "invalid" },
    ])
      expect(await send("PUT", { ...rotation, ...change })).toBe(400);
    expect(await send("PUT", { ...rotation, newRendererIdentity: rendererIdentity })).toBe(409);
    expect(await send("PUT", { ...rotation, newCapability: capability })).toBe(409);
    expect(await send("DELETE", { windowId, rendererGeneration: null })).toBe(400);
    expect(store.authenticate(capability, 1001)).toBe(windowId);
  });
});
