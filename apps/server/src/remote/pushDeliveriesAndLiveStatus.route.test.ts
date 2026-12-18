import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { createRemoteRoutePolicy } from "../remoteRoutePolicy";
import {
  REMOTE_SESSION_COOKIE,
  createRemoteHttpAuthentication,
  type RequestTransportFacts,
} from "./remoteHttpAuthentication";
import type { RemoteRequestProofService } from "../remoteRequestProofService";

describe("push deliveries and live-status token route policy", () => {
  const origin = "https://octant.local:4443";
  const authority = "octant.local:4443";
  const policy = createRemoteRoutePolicy({ origin });

  const makeRequest = (path: string, init: RequestInit = {}): Request => {
    const headers = new Headers(init.headers);
    headers.set("host", authority);
    return new Request(`${origin}${path}`, { ...init, headers });
  };

  it("admits GET /api/remote/auth/push-deliveries with no query parameters and a 64 KiB cap", () => {
    const admitted = policy.inspect(makeRequest("/api/remote/auth/push-deliveries"));
    expect(admitted.kind).toBe("allow");
    if (admitted.kind !== "allow" || admitted.route === undefined) {
      throw new Error("expected allow");
    }
    expect(admitted.route.id).toBe("remote-auth-push-deliveries");
    expect(admitted.surface).toBe("authenticated-product");
    expect(admitted.route.maxResponseBytes).toBe(65_536);

    // Query parameters (such as attempting to specify another deviceId) are refused.
    const withQuery = policy.inspect(
      makeRequest("/api/remote/auth/push-deliveries?deviceId=other"),
    );
    expect(withQuery.kind).toBe("reject");

    // Non-GET methods are refused.
    const post = policy.inspect(
      makeRequest("/api/remote/auth/push-deliveries", {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(post.kind).toBe("reject");
  });

  it("admits only POST /api/remote/auth/push-token/test, with no query naming another device", () => {
    const admitted = policy.inspect(
      makeRequest("/api/remote/auth/push-token/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(admitted.kind).toBe("allow");
    if (admitted.kind !== "allow" || admitted.route === undefined) {
      throw new Error("expected allow");
    }
    expect(admitted.route.id).toBe("remote-auth-push-token-test");
    expect(admitted.surface).toBe("authenticated-product");

    const withQuery = policy.inspect(
      makeRequest("/api/remote/auth/push-token/test?deviceId=other", {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(withQuery.kind).toBe("reject");
    expect(policy.inspect(makeRequest("/api/remote/auth/push-token/test")).kind).toBe("reject");
  });

  it("admits PUT and DELETE /api/remote/auth/live-status-token with no query parameters", () => {
    for (const method of ["PUT", "DELETE"] as const) {
      const admitted = policy.inspect(
        makeRequest("/api/remote/auth/live-status-token", {
          method,
          headers: { "content-type": "application/json" },
        }),
      );
      expect(admitted.kind).toBe("allow");
      if (admitted.kind !== "allow" || admitted.route === undefined) {
        throw new Error("expected allow");
      }
      expect(admitted.route.id).toBe("remote-auth-live-status-token");
      expect(admitted.surface).toBe("authenticated-product");
    }

    const withQuery = policy.inspect(
      makeRequest("/api/remote/auth/live-status-token?deviceId=other", {
        method: "PUT",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(withQuery.kind).toBe("reject");

    const get = policy.inspect(makeRequest("/api/remote/auth/live-status-token"));
    expect(get.kind).toBe("reject");
  });

  it("refuses agent-grant sessions with 403 on both push-deliveries and live-status-token routes", async () => {
    const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const sessionId = "agent_grant_session_id_0123456789abcdef";
    const csrfToken = "agent_grant_csrf_token_0123456789abcdef";
    const proofService = {
      describeSession: () => ({
        hostId,
        deviceId,
        credentialGeneration: 1,
        origin: AGENT_ACCESS_ORIGIN,
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        idleExpiresAt: "2026-11-29T00:00:00.000Z",
        absoluteExpiresAt: "2026-11-29T00:00:00.000Z",
      }),
      verifyRequest: () => ({
        hostId,
        deviceId,
        sessionId,
        credentialGeneration: 1,
        origin: AGENT_ACCESS_ORIGIN,
        protocolVersion: 1,
      }),
    } as unknown as RemoteRequestProofService;

    let readCalled = false;
    let registerCalled = false;
    let testSent = false;
    const auth = createRemoteHttpAuthentication({
      proofService,
      signNegotiationMetadata: (payload) =>
        createHash("sha256").update(payload, "utf8").digest("hex"),
      readRecentPushDeliveries: () => {
        readCalled = true;
        return [];
      },
      sendPushTest: async () => {
        testSent = true;
        return { outcome: "delivered" };
      },
      pushTokenStore: {
        registerLiveStatus: () => {
          registerCalled = true;
          return { result: "registered" };
        },
        clearLiveStatus: () => {
          registerCalled = true;
          return { result: "cleared" };
        },
      } as never,
    });

    const transport: RequestTransportFacts = {
      listenerTrust: "remote",
      sourceClass: "lan-private",
      sourceKey: "lan_client_1",
    };

    const makeSigned = (path: string, method: "GET" | "PUT" | "DELETE" | "POST", body?: string) => {
      const inspected = policy.inspect(
        makeRequest(path, {
          method,
          ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body }),
        }),
      );
      if (inspected.kind !== "allow") throw new Error(`expected route allow for ${method} ${path}`);
      const proof = Buffer.from(
        JSON.stringify({
          method,
          canonicalPathQuery: path,
          bodyDigest: createHash("sha256")
            .update(body ?? "", "utf8")
            .digest("hex"),
          ...(method === "GET"
            ? {}
            : { csrfDigest: createHash("sha256").update(csrfToken, "utf8").digest("hex") }),
          timestamp: "2026-11-28T12:00:00.000Z",
          nonce: `nonce_agent_${method}_${"a".repeat(24)}`,
          signature: "s".repeat(86),
        }),
        "utf8",
      ).toString("base64url");
      const headers = new Headers({
        host: authority,
        origin: AGENT_ACCESS_ORIGIN,
        "sec-fetch-site": "same-origin",
        cookie: `${REMOTE_SESSION_COOKIE}=${sessionId}`,
        "x-octant-device-proof": proof,
        ...(method === "GET"
          ? {}
          : {
              "x-octant-csrf": csrfToken,
              "x-octant-command-id": "66666666-6666-4666-8666-666666666666",
            }),
      });
      if (body !== undefined) headers.set("content-type", "application/json");
      return {
        request: new Request(`${origin}${path}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
        }),
        route: inspected.route,
      };
    };

    const getDeliveries = makeSigned("/api/remote/auth/push-deliveries", "GET");
    expect(
      (await auth.handleAuthenticated(getDeliveries.request, transport, getDeliveries.route))
        .status,
    ).toBe(403);

    const profiles = makeSigned(
      "/api/remote/auth/push-token",
      "PUT",
      JSON.stringify({ expectedUpdatedAt: "2026-11-28T12:00:00.000Z", viewProfiles: [] }),
    );
    expect(
      (await auth.handleAuthenticated(profiles.request, transport, profiles.route)).status,
    ).toBe(403);

    const putLive = makeSigned(
      "/api/remote/auth/live-status-token",
      "PUT",
      JSON.stringify({ version: 1, platform: "ios", activityToken: "aabbccdd" }),
    );
    expect((await auth.handleAuthenticated(putLive.request, transport, putLive.route)).status).toBe(
      403,
    );

    const deleteLive = makeSigned("/api/remote/auth/live-status-token", "DELETE", "{}");
    expect(
      (await auth.handleAuthenticated(deleteLive.request, transport, deleteLive.route)).status,
    ).toBe(403);

    const postTest = makeSigned("/api/remote/auth/push-token/test", "POST", "{}");
    expect(
      (await auth.handleAuthenticated(postTest.request, transport, postTest.route)).status,
    ).toBe(403);

    expect(readCalled).toBe(false);
    expect(registerCalled).toBe(false);
    expect(testSent).toBe(false);
  });

  it.each([true, false])("tests the signed-in device only (pilot: %s)", async (selected) => {
    const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const sessionId = "device_session_id_0123456789abcdefghij";
    const csrfToken = "device_csrf_token_0123456789abcdefghij";
    const proofService = {
      describeSession: () => ({
        hostId,
        deviceId,
        credentialGeneration: 1,
        origin,
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        idleExpiresAt: "2026-11-29T00:00:00.000Z",
        absoluteExpiresAt: "2026-11-29T00:00:00.000Z",
      }),
      verifyRequest: () => ({
        hostId,
        deviceId,
        sessionId,
        credentialGeneration: 1,
        origin,
        protocolVersion: 1,
      }),
    } as unknown as RemoteRequestProofService;
    const tested: Array<{ readonly hostId: string; readonly deviceId: string }> = [];
    const auth = createRemoteHttpAuthentication({
      proofService,
      signNegotiationMetadata: (payload) =>
        createHash("sha256").update(payload, "utf8").digest("hex"),
      pushAudience: {
        mode: "pilot",
        pilotRequired: true,
        deviceIds: new Set([selected ? deviceId : "other"]),
      },
      sendPushTest: async (input) => {
        tested.push(input);
        return { outcome: "delivered" };
      },
    });
    const transport: RequestTransportFacts = {
      listenerTrust: "remote",
      sourceClass: "lan-private",
      sourceKey: "lan_client_1",
    };
    const path = "/api/remote/auth/push-token/test";
    const post = (body: string, nonceSeed: string) => {
      const inspected = policy.inspect(
        makeRequest(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
      );
      if (inspected.kind !== "allow") throw new Error("expected route allow");
      const proof = Buffer.from(
        JSON.stringify({
          method: "POST",
          canonicalPathQuery: path,
          bodyDigest: createHash("sha256").update(body, "utf8").digest("hex"),
          csrfDigest: createHash("sha256").update(csrfToken, "utf8").digest("hex"),
          timestamp: "2026-11-28T12:00:00.000Z",
          nonce: `nonce_${nonceSeed}_${"a".repeat(24)}`,
          signature: "s".repeat(86),
        }),
        "utf8",
      ).toString("base64url");
      const request = new Request(`${origin}${path}`, {
        method: "POST",
        headers: new Headers({
          host: authority,
          origin,
          "sec-fetch-site": "same-origin",
          cookie: `${REMOTE_SESSION_COOKIE}=${sessionId}`,
          "x-octant-device-proof": proof,
          "x-octant-csrf": csrfToken,
          "x-octant-command-id": "66666666-6666-4666-8666-666666666666",
          "content-type": "application/json",
        }),
        body,
      });
      return auth.handleAuthenticated(request, transport, inspected.route);
    };

    // The ids come from the authenticated principal alone; a body naming
    // another device is never read for them.
    const naming = await post(JSON.stringify({ deviceId: "other" }), "other");
    if (!selected) {
      expect(naming.status).toBe(403);
      expect(tested).toEqual([]);
      return;
    }
    expect(naming.status).toBe(200);
    expect(tested).toEqual([{ hostId, deviceId }]);

    const own = await post("{}", "own");
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ outcome: "delivered" });
    expect(tested).toEqual([
      { hostId, deviceId },
      { hostId, deviceId },
    ]);
  });
});
