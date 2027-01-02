import { randomBytes } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { CredentialRequests } from "./credentialRequests";
import { createCredentialRequestRoutes } from "./credentialRequestRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { linearCredentialOperation } from "../plugins/linear/linearCredentialOperation";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { classifyProductAction } from "../authenticatedProductRoutes";

const services: CredentialRequests[] = [];
afterEach(() => {
  for (const service of services) service.close();
  services.length = 0;
});
function setup() {
  const store = new WindowAuthorityStore();
  const capability = randomBytes(32).toString("base64url");
  const windowId = decodeWindowId("00000000-0000-4000-8000-000000000001");
  store.register({ windowId, capability, now: Date.now() });
  const fetch = vi.fn(
    async (_request: Request) => new Response('{"data":{"viewer":{"id":"account"}}}'),
  );
  const service = new CredentialRequests({
    fetch,
    resolveLinked: async () => ({ status: "read", value: "fixture-linked-token" }),
  });
  services.push(service);
  const pending = service.request({
    windowId: String(windowId),
    threadId: "thread",
    operation: linearCredentialOperation,
    current: () => store.listWindowIds().includes(windowId),
    signal: new AbortController().signal,
  });
  const id = service.view(String(windowId), "thread").requests[0]?.id;
  const route = createCredentialRequestRoutes(service, store);
  const request = (body?: unknown, token = capability) =>
    new Request(
      `http://127.0.0.1/api/credential-requests${body === undefined ? "?threadId=thread" : ""}`,
      {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-octant-window-capability": token, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
  return { store, windowId, fetch, pending, id, route, request };
}
describe("credential request routes", () => {
  it("authenticates the card and accepts one private submission with no echoed value", async () => {
    const h = setup();
    expect((await h.route(h.request(undefined, "wrong")))?.status).toBe(401);
    expect(await (await h.route(h.request()))?.json()).toMatchObject({
      requests: [{ state: "pending", consumer: "Linear" }],
    });
    const answer = await h.route(h.request({ id: h.id, action: "allow", secret: "token-private" }));
    expect(await answer?.json()).toEqual({ status: "accepted" });
    expect(await h.pending).toEqual({ status: "used" });
    expect(h.fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe("token-private");
    expect(h.fetch.mock.calls[0]?.[0].redirect).toBe("error");
  });
  it("rejects remote principals, arbitrary destinations and oversized submissions", async () => {
    const h = setup();
    const remote = h.request({ id: h.id, action: "allow", secret: "token" });
    bindPrincipalRouteContext(remote, {
      principal: { kind: "remote-device" } as never,
      scopeId: h.windowId,
    });
    expect((await h.route(remote))?.status).toBe(403);
    expect(classifyProductAction(remote)).toBeUndefined();
    expect(
      (
        await h.route(
          h.request({ id: h.id, action: "allow", secret: "token", url: "https://evil.test" }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (await h.route(h.request({ id: h.id, action: "allow", secret: "x".repeat(9000) })))?.status,
    ).toBe(413);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("refuses an expired window without using the token", async () => {
    const h = setup();
    h.store.revoke(h.windowId);
    expect((await h.route(h.request({ id: h.id, action: "allow", secret: "token" })))?.status).toBe(
      401,
    );
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

it("accepts a local linked-field submission without returning its resolved token", async () => {
  const h = setup();
  const answer = {
    id: h.id,
    action: "allow-linked",
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  };
  expect((await h.route(h.request(answer, "wrong")))?.status).toBe(401);
  expect((await h.route(h.request({ ...answer, secret: "not-allowed" })))?.status).toBe(400);
  expect(await (await h.route(h.request(answer)))?.json()).toEqual({ status: "accepted" });
  expect(await h.pending).toEqual({ status: "used" });
  expect(h.fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe("fixture-linked-token");
  expect(await (await h.route(h.request(answer)))?.json()).toEqual({ status: "refused" });
  expect(await (await h.route(h.request()))?.text()).not.toContain("fixture-linked-token");
});

describe("paired-device one-use credential routes", () => {
  const deviceId = "00000000-0000-4000-8000-000000000091";
  const hostId = "00000000-0000-4000-8000-000000000092";
  const sessionId = "00000000-0000-4000-8000-000000000093";

  function pairedSetup(sessionCurrent: () => boolean = () => true) {
    const store = new WindowAuthorityStore();
    const deviceScope = decodeWindowId(deviceId);
    const fetch = vi.fn(
      async (_request: Request) => new Response('{"data":{"viewer":{"id":"account"}}}'),
    );
    const service = new CredentialRequests({ fetch });
    services.push(service);
    const pending = service.request({
      windowId: deviceId,
      threadId: "thread-paired",
      operation: linearCredentialOperation,
      current: sessionCurrent,
      signal: new AbortController().signal,
    });
    const id = service.view(deviceId, "thread-paired").requests[0]?.id;
    const route = createCredentialRequestRoutes(service, store, { sessionCurrent });
    const fullPrincipal = createRemoteDevicePrincipal({
      deviceId: Schema.decodeUnknownSync(DeviceId)(deviceId),
      hostId: Schema.decodeUnknownSync(StableHostId)(hostId),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)(sessionId),
      credentialGeneration: 1,
      origin: "https://paired.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      admittedBy: "host-person",
    });
    const makeRequest = (
      principal: ReturnType<typeof createRemoteDevicePrincipal>,
      body?: unknown,
    ) => {
      const req = new Request(
        `http://127.0.0.1/api/credential-requests${body === undefined ? "?threadId=thread-paired" : ""}`,
        {
          method: body === undefined ? "GET" : "POST",
          ...(body === undefined
            ? {}
            : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        },
      );
      bindPrincipalRouteContext(req, { principal, scopeId: deviceScope });
      return req;
    };
    return { fetch, pending, id, route, fullPrincipal, makeRequest };
  }

  it("admits a host-person-paired Full device to view and submit one-use credentials without echoing secrets", async () => {
    const h = pairedSetup();
    const listed = await h.route(h.makeRequest(h.fullPrincipal));
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toMatchObject({
      requests: [{ id: h.id, state: "pending", consumer: "Linear" }],
    });

    const submitted = await h.route(
      h.makeRequest(h.fullPrincipal, {
        id: h.id,
        action: "allow",
        secret: "paired-only-secret-value",
      }),
    );
    expect(submitted?.status).toBe(200);
    const replyText = await submitted?.text();
    expect(replyText).toBe('{"status":"accepted"}');
    expect(replyText).not.toContain("paired-only-secret-value");
    expect(await h.pending).toEqual({ status: "used" });
    expect(h.fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe(
      "paired-only-secret-value",
    );
    const settledText = await (await h.route(h.makeRequest(h.fullPrincipal)))?.text();
    expect(settledText).not.toContain("paired-only-secret-value");
  });

  it("refuses restricted, read-only, guest, and agent-grant devices and stops when a session ends", async () => {
    let active = true;
    const h = pairedSetup(() => active);
    const refusedPrincipals = [
      createRemoteDevicePrincipal({ ...h.fullPrincipal, accessLevel: "read-only" }),
      createRemoteDevicePrincipal({ ...h.fullPrincipal, accessLevel: "approve-and-steer" }),
      createRemoteDevicePrincipal({ ...h.fullPrincipal, admittedBy: "hub-roster" }),
      createRemoteDevicePrincipal({ ...h.fullPrincipal, origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const principal of refusedPrincipals) {
      expect((await h.route(h.makeRequest(principal)))?.status).toBe(403);
      expect(
        (
          await h.route(
            h.makeRequest(principal, { id: h.id, action: "allow", secret: "blocked-secret" }),
          )
        )?.status,
      ).toBe(403);
    }
    active = false;
    expect((await h.route(h.makeRequest(h.fullPrincipal)))?.status).toBe(401);
    expect(
      (
        await h.route(
          h.makeRequest(h.fullPrincipal, { id: h.id, action: "allow", secret: "after-signout" }),
        )
      )?.status,
    ).toBe(401);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("lets a directly person-paired Full device view and approve an owner-visible local card via allow-managed while blocking restricted viewers", async () => {
    const store = new WindowAuthorityStore();
    const localWindowId = decodeWindowId("00000000-0000-4000-8000-000000000011");
    store.register({
      windowId: localWindowId,
      capability: randomBytes(32).toString("base64url"),
      now: Date.now(),
    });
    const deviceScope = decodeWindowId(deviceId);
    const bindingId = "00000000-0000-4000-8000-0000000000bb";
    const receipts: Array<{ receipt: unknown; actor: unknown }> = [];
    const fetch = vi.fn(
      async (_request: Request) => new Response('{"data":{"viewer":{"id":"account"}}}'),
    );
    const service = new CredentialRequests({
      fetch,
      hostLabel: "Office Mac",
      listManagedBindings: async () => [
        { bindingId, displayName: "Work account", bindingRevision: "rev-7" },
      ],
      resolveManaged: async () => ({ status: "read", value: "managed-phone-approved-token" }),
      verifyManagedBindingCurrent: async () => true,
      recordReceipt: (receipt, actor) => receipts.push({ receipt, actor }),
    });
    services.push(service);
    const pending = service.request({
      windowId: String(localWindowId),
      threadId: "thread-cross-device",
      threadRoute: THREAD_ROUTE.text,
      ownerVisible: true,
      operation: linearCredentialOperation,
      current: () => store.listWindowIds().includes(localWindowId),
      signal: new AbortController().signal,
    });
    const route = createCredentialRequestRoutes(service, store, { sessionCurrent: () => true });
    const fullPrincipal = createRemoteDevicePrincipal({
      deviceId: Schema.decodeUnknownSync(DeviceId)(deviceId),
      hostId: Schema.decodeUnknownSync(StableHostId)(hostId),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)(sessionId),
      credentialGeneration: 1,
      origin: "https://paired.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      admittedBy: "host-person",
    });
    const restrictedPrincipal = createRemoteDevicePrincipal({
      ...fullPrincipal,
      accessLevel: "approve-and-steer",
    });
    const makeReq = (principal: typeof fullPrincipal, body?: unknown) => {
      const req = new Request(
        `http://127.0.0.1/api/credential-requests${body === undefined ? "?threadId=thread-cross-device" : ""}`,
        {
          method: body === undefined ? "GET" : "POST",
          ...(body === undefined
            ? {}
            : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        },
      );
      bindPrincipalRouteContext(req, { principal, scopeId: deviceScope });
      return req;
    };

    // Restricted device cannot discover the card or its managed bindings.
    expect((await route(makeReq(restrictedPrincipal)))?.status).toBe(403);

    // Directly paired Full device sees the local owner-visible card with opaque bindings.
    const listed = await route(makeReq(fullPrincipal));
    expect(listed?.status).toBe(200);
    const view = (await listed?.json()) as {
      requests: Array<{ id: string; managedBindings?: Array<{ bindingId: string }> }>;
    };
    expect(view.requests).toHaveLength(1);
    expect(view.requests[0]?.managedBindings).toEqual([
      {
        bindingId,
        displayName: "Work account",
        bindingRevision: "rev-7",
        hostLabel: "Office Mac",
      },
    ]);

    const approved = await route(
      makeReq(fullPrincipal, {
        id: view.requests[0]?.id,
        action: "allow-managed",
        bindingId,
        bindingRevision: "rev-7",
      }),
    );
    expect(approved?.status).toBe(200);
    expect(await approved?.json()).toEqual({ status: "accepted" });
    expect(await pending).toEqual({ status: "used" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe(
      "managed-phone-approved-token",
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.actor).toEqual({
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    });
    expect(JSON.stringify(receipts)).not.toContain("managed-phone-approved-token");
  });
});
