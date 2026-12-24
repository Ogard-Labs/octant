import { randomBytes, randomUUID } from "node:crypto";
import { decodeStableHostId, decodeWindowId, DeviceId, RemoteSessionId } from "@octant/contracts";
import {
  CLOUD_DOCUMENT_MAX_BYTES,
  type CloudDocumentRequest,
} from "@octant/contracts/cloud-documents";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createCloudDocumentRoutes } from "./cloudDocumentRoutes";

const url = "http://127.0.0.1:13773/api/cloud-documents";
const windowId = decodeWindowId(randomUUID());
const capability = randomBytes(32).toString("base64url");
const headers = { "content-type": "application/json", "x-octant-window-capability": capability };
const context = { mode: "work", projectId: randomUUID(), threadId: randomUUID() } as const;
const open = { context, command: { kind: "open", opaqueRef: "item" } };
const posted = (body: unknown = open, init?: RequestInit) =>
  new Request(url, { method: "POST", headers, body: JSON.stringify(body), ...init });

function fixture() {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: Date.now() });
  const state = { bindingId: "live", plan: false };
  const service = vi.fn<
    (window: string, body: CloudDocumentRequest, signal: AbortSignal) => Promise<unknown>
  >(async () => ({ outcome: "listed", items: [] }));
  const scopes: unknown[] = [];
  const route = createCloudDocumentRoutes({
    windowAuthorityStore: store,
    admit: async () => () => ({ ...context, ...state, principalId: "person", actor: "person" }),
    createService: (resolve) => ({
      async request(id, body, signal) {
        scopes.push(resolve(id, body.context));
        const result = await service(id, body, signal);
        scopes.push(resolve(id, body.context));
        return result;
      },
    }),
  });
  return { route, store, state, service, scopes };
}

describe("local cloud document POST", () => {
  it("matches only its own path and answers local renderer preflight without authorizing a call", async () => {
    const { route, service } = fixture();
    expect(await route(new Request(url + "/other"))).toBeUndefined();
    const origin = "http://localhost:13773";
    const response = await route(new Request(url, { method: "OPTIONS", headers: { origin } }));
    expect(response?.status).toBe(204);
    expect(response?.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response?.headers.get("access-control-allow-headers")).toContain(
      "x-octant-window-capability",
    );
    expect(service).not.toHaveBeenCalled();
  });

  it("refuses a foreign origin, another listener, invalid capability, remote session, query or forged field", async () => {
    const { route, service } = fixture();
    const remote = posted();
    bindPrincipalRouteContext(remote, {
      scopeId: windowId,
      principal: createRemoteDevicePrincipal({
        deviceId: Schema.decodeUnknownSync(DeviceId)(windowId),
        hostId: decodeStableHostId(randomUUID()),
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
        capabilityDigest: "a".repeat(64),
        credentialGeneration: 1,
        protocolVersion: 1,
        origin: "https://paired.invalid",
        admittedBy: "host-person",
      }),
    });
    for (const request of [
      new Request(url, { headers }),
      new Request(url + "?windowId=" + windowId, posted()),
      new Request("https://example.invalid/api/cloud-documents", posted()),
      posted(open, { headers: { ...headers, origin: "http://localhost:9900" } }),
      posted(open, { headers: { ...headers, origin: "https://example.invalid" } }),
      posted(open, { headers: { ...headers, "x-octant-window-capability": "unregistered" } }),
      posted(open, { headers: { ...headers, cookie: "octant-remote-session=foo" } }),
      remote,
      posted({ ...open, context: { ...context, mode: "chat" } }),
      posted({ ...open, context: { ...context, principalId: windowId } }),
      posted({ ...open, command: { ...open.command, permission: "read-write" } }),
      posted(open, { body: "invalid-json" }),
    ]) {
      const response = await route(request);
      expect(response?.ok).toBe(false);
      expect(response?.headers.get("cache-control")).toBe("no-store");
      expect(await response?.json()).toEqual({ outcome: "refused" });
    }
    expect(service).not.toHaveBeenCalled();
  });

  it("accepts a full size edit once and bounds the actual encoded request independently of its declared length", async () => {
    const { route, service } = fixture();
    const base64 = Buffer.alloc(CLOUD_DOCUMENT_MAX_BYTES).toString("base64");
    const call = posted({
      context,
      command: {
        kind: "save",
        opaqueRef: "document",
        operationId: randomUUID(),
        revision: randomUUID(),
        edit: { kind: "bytes", base64 },
      },
    });
    const response = await route(call);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(service).toHaveBeenCalledTimes(1);
    expect(service.mock.calls[0]?.[0]).toBe(windowId);
    expect(service.mock.calls[0]?.[2]).toBe(call.signal);
    expect(
      (await route(posted(open, { body: JSON.stringify(open) + " ".repeat(12 * 1024 * 1024) })))
        ?.status,
    ).toBe(413);
    expect(
      (await route(posted(open, { headers: { ...headers, "content-length": "99999999" } })))
        ?.status,
    ).toBe(413);
    expect(service).toHaveBeenCalledTimes(1);
  });

  it("rejects replacement of a window under the same id while decoding the body", async () => {
    const { route, store, service } = fixture();
    const pending = route(posted());
    store.revoke(windowId);
    store.register({
      windowId,
      capability: randomBytes(32).toString("base64url"),
      now: Date.now(),
    });
    expect((await pending)?.status).toBe(403);
    expect(service).not.toHaveBeenCalled();
  });

  it.each(["withdrawal", "cancellation", "Plan", "rebind"])(
    "cuts off a pending request after %s",
    async (action) => {
      const { route, state, store, scopes, service } = fixture();
      const controller = new AbortController();
      const start = Promise.withResolvers<void>();
      const wait = Promise.withResolvers<void>();
      service.mockImplementation(async () => {
        start.resolve();
        await wait.promise;
        return { outcome: "opened", text: "sensitive" };
      });
      const pending = route(posted(open, { signal: controller.signal }));
      await start.promise;
      if (action === "withdrawal") {
        store.revoke(windowId);
        store.register({
          windowId,
          capability: randomBytes(32).toString("base64url"),
          now: Date.now(),
        });
      } else if (action === "Plan") state.plan = true;
      else if (action === "rebind") state.bindingId = "other";
      else controller.abort();
      wait.resolve();
      const result = await pending;
      expect(await result?.json()).toEqual({ outcome: "refused" });
      expect(scopes).toEqual([expect.objectContaining({ bindingId: "live" }), undefined]);
    },
  );

  it("does not return a provider failure or its payload", async () => {
    const { route, service } = fixture();
    service.mockRejectedValue(new Error("private bearer or document contents"));
    expect(await (await route(posted()))?.json()).toEqual({ outcome: "refused" });
  });

  it("keeps concurrent admissions separate even for two reads from the same window", async () => {
    const { route, service, scopes } = fixture();
    const first = new AbortController();
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    service.mockImplementationOnce(async () => {
      entered.resolve();
      await finish.promise;
      return { outcome: "opened" };
    });
    const waiting = route(posted(open, { signal: first.signal }));
    await entered.promise;
    expect((await route(posted()))?.status).toBe(200);
    first.abort();
    finish.resolve();
    expect((await waiting)?.status).toBe(403);
    const valid = expect.objectContaining({ bindingId: "live" });
    expect(scopes).toEqual([valid, valid, valid, undefined]);
  });
});
