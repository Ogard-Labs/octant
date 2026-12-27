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

  /** A paired phone's own session asking the live-status route, with the store written down. */
  function phoneOnLiveStatusRoute(
    options: Pick<
      Parameters<typeof createRemoteHttpAuthentication>[0],
      "pushAudience" | "pushStatus" | "resolveLiveStatusDelivery"
    > = {},
  ) {
    const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const sessionId = "device_session_id_0123456789abcdefghij";
    const csrfToken = "device_csrf_token_0123456789abcdefghij";
    const session = { hostId, deviceId, credentialGeneration: 1, origin, protocolVersion: 1 };
    const proofService = {
      describeSession: () => ({
        ...session,
        capabilityDigest: "a".repeat(64),
        idleExpiresAt: "2026-12-21T00:00:00.000Z",
        absoluteExpiresAt: "2026-12-21T00:00:00.000Z",
      }),
      verifyRequest: () => ({ ...session, sessionId }),
    } as unknown as RemoteRequestProofService;
    const happened: Array<string> = [];
    let stored: Record<string, unknown> | undefined;
    const alerts: Array<Record<string, unknown>> = [];
    const auth = createRemoteHttpAuthentication({
      proofService,
      signNegotiationMetadata: (payload) =>
        createHash("sha256").update(payload, "utf8").digest("hex"),
      ...options,
      ...(options.resolveLiveStatusDelivery === undefined
        ? {}
        : {
            resolveLiveStatusDelivery: async (input) => {
              // The host settles its answer on the registration it just stored.
              happened.push(`settle ${String(stored?.["pushToStartToken"] ?? "no start token")}`);
              return options.resolveLiveStatusDelivery!(input);
            },
          }),
      onLiveStatusTokenChanged: () => happened.push("changed"),
      onLiveStatusActivityTokenDropped: ({ token }) => happened.push(`dropped ${token}`),
      pushTokenStore: {
        get: () => alerts.at(-1),
        getLiveStatus: () => stored,
        registerLiveStatus: ({ now: _now, ...registration }: Record<string, unknown>) => {
          const same = JSON.stringify(stored) === JSON.stringify(registration);
          stored = registration;
          happened.push("stored");
          return { result: same ? "already-registered" : "registered" };
        },
        clearLiveStatus: () => {
          const had = stored !== undefined;
          stored = undefined;
          return { result: had ? "cleared" : "already-cleared" };
        },
        register: ({ now: _now, ...registration }: Record<string, unknown>) => {
          alerts.push(registration);
          return { result: "registered" };
        },
      } as never,
    });
    let asked = 0;
    const ask = async (
      method: "PUT" | "DELETE",
      body: unknown,
      path = "/api/remote/auth/live-status-token",
    ) => {
      const text = JSON.stringify(body);
      const inspected = policy.inspect(
        makeRequest(path, { method, headers: { "content-type": "application/json" }, body: text }),
      );
      if (inspected.kind !== "allow") throw new Error("expected route allow");
      asked += 1;
      const proof = Buffer.from(
        JSON.stringify({
          method,
          canonicalPathQuery: path,
          bodyDigest: createHash("sha256").update(text, "utf8").digest("hex"),
          csrfDigest: createHash("sha256").update(csrfToken, "utf8").digest("hex"),
          timestamp: "2026-12-20T08:00:00.000Z",
          nonce: `nonce_${asked}_${"a".repeat(24)}`,
          signature: "s".repeat(86),
        }),
        "utf8",
      ).toString("base64url");
      const response = await auth.handleAuthenticated(
        new Request(`${origin}${path}`, {
          method,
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
          body: text,
        }),
        { listenerTrust: "remote", sourceClass: "lan-private", sourceKey: "lan_client_1" },
        inspected.route,
      );
      const answer: unknown = response.status === 200 ? await response.json() : undefined;
      return { status: response.status, answer: answer as Record<string, unknown> | undefined };
    };
    /** What the host answers this phone about phone notifications. */
    const readStatus = async (): Promise<unknown> => {
      const statusPath = "/api/remote/auth/push-token";
      const inspected = policy.inspect(makeRequest(statusPath));
      if (inspected.kind !== "allow") throw new Error("expected route allow");
      asked += 1;
      const proof = Buffer.from(
        JSON.stringify({
          method: "GET",
          canonicalPathQuery: statusPath,
          bodyDigest: createHash("sha256").update("", "utf8").digest("hex"),
          timestamp: "2026-12-20T08:00:00.000Z",
          nonce: `nonce_${asked}_${"a".repeat(24)}`,
          signature: "s".repeat(86),
        }),
        "utf8",
      ).toString("base64url");
      const response = await auth.handleAuthenticated(
        new Request(`${origin}${statusPath}`, {
          headers: new Headers({
            host: authority,
            origin,
            "sec-fetch-site": "same-origin",
            cookie: `${REMOTE_SESSION_COOKIE}=${sessionId}`,
            "x-octant-device-proof": proof,
          }),
        }),
        { listenerTrust: "remote", sourceClass: "lan-private", sourceKey: "lan_client_1" },
        inspected.route,
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    return { ask, readStatus, happened, alerts, stored: () => stored, hostId, deviceId };
  }

  const activityToken = "a".repeat(64);
  const startToken = "c".repeat(64);
  const ios = { version: 1, platform: "ios" } as const;

  it("answers a live-status registration with who starts the card, settled on the stored registration", async () => {
    const phone = phoneOnLiveStatusRoute({ resolveLiveStatusDelivery: async () => "starts" });
    const first = await phone.ask("PUT", { ...ios, pushToStartToken: startToken });
    expect(first.status).toBe(200);
    expect(first.answer).toMatchObject({ result: "registered", delivery: "starts" });
    // Nothing of the host's own, such as its channel, is answered to a phone.
    expect(Object.keys(first.answer ?? {}).sort()).toEqual(["delivery", "occurredAt", "result"]);
    expect(phone.happened).toEqual(["stored", `settle ${startToken}`, "changed"]);
    expect(phone.stored()).toEqual({
      hostId: phone.hostId,
      deviceId: phone.deviceId,
      platform: "ios",
      pushToStartToken: startToken,
    });

    // The same words again still get the answer, and redraw nothing.
    const again = await phone.ask("PUT", { ...ios, pushToStartToken: startToken });
    expect(again.answer).toMatchObject({ result: "already-registered", delivery: "starts" });
    expect(phone.happened.slice(3)).toEqual(["stored", `settle ${startToken}`]);

    const cleared = await phone.ask("DELETE", {});
    expect(cleared.status).toBe(200);
    expect(cleared.answer?.["result"]).toBe("cleared");
    expect(cleared.answer?.["delivery"]).toBeUndefined();

    // A host that cannot say (an earlier wiring) answers as before.
    const silent = phoneOnLiveStatusRoute();
    const plain = await silent.ask("PUT", { ...ios, activityToken });
    expect(Object.keys(plain.answer ?? {}).sort()).toEqual(["occurredAt", "result"]);
  });

  it("ends the card a phone started itself only when the host starts the next one", async () => {
    const reports = { ...ios, activityToken, pushToStartToken: startToken };
    const stops = { ...ios, pushToStartToken: startToken };

    const starting = phoneOnLiveStatusRoute({ resolveLiveStatusDelivery: async () => "starts" });
    await starting.ask("PUT", reports);
    expect(starting.happened).not.toContain(`dropped ${activityToken}`);
    await starting.ask("PUT", stops);
    expect(starting.happened.slice(3)).toEqual([
      "stored",
      `settle ${startToken}`,
      `dropped ${activityToken}`,
      "changed",
    ]);
    // Reporting a different card of its own is no dropped card.
    await starting.ask("PUT", { ...reports, activityToken: "b".repeat(64) });
    expect(starting.happened.filter((entry) => entry.startsWith("dropped"))).toHaveLength(1);

    // A host that only updates would leave the phone with no card at all.
    for (const delivery of ["updates", "none"] as const) {
      const following = phoneOnLiveStatusRoute({ resolveLiveStatusDelivery: async () => delivery });
      await following.ask("PUT", reports);
      const answer = await following.ask("PUT", stops);
      expect(answer.answer?.["delivery"]).toBe(delivery);
      expect(following.happened.some((entry) => entry.startsWith("dropped"))).toBe(false);
    }
  });

  it("refuses a live-status registration outside an open audience or naming what only the host keeps", async () => {
    for (const pushAudience of [
      {
        mode: "pilot",
        pilotRequired: true,
        deviceIds: new Set(["22222222-2222-4222-8222-222222222222"]),
      },
      { mode: "off", pilotRequired: true },
      { mode: "invalid", pilotRequired: true },
    ] as const) {
      const phone = phoneOnLiveStatusRoute({
        pushAudience,
        resolveLiveStatusDelivery: async () => "starts",
      });
      expect((await phone.ask("PUT", { ...ios, pushToStartToken: startToken })).status).toBe(403);
      expect(phone.happened).toEqual([]);
    }

    const phone = phoneOnLiveStatusRoute({ resolveLiveStatusDelivery: async () => "starts" });
    for (const body of [
      { ...ios },
      { ...ios, pushToStartToken: startToken, broadcastChannel: "Y2hhbm5lbA==" },
      { ...ios, pushToStartToken: startToken, startsByPush: true },
      { ...ios, pushToStartToken: "" },
    ]) {
      expect((await phone.ask("PUT", body)).status).toBe(400);
    }
    expect(phone.happened).toEqual([]);
  });

  it("tells a phone that live status is closed wherever its registration would be refused", async () => {
    const platforms = { ios: true, android: true };
    const pushStatus = async () => ({ status: "available", platforms }) as const;

    // The pilot's own phone gets its alerts, and no live status.
    const pilot = phoneOnLiveStatusRoute({
      pushAudience: {
        mode: "pilot",
        pilotRequired: true,
        deviceIds: new Set(["22222222-2222-4222-8222-222222222222"]),
      },
      pushStatus,
    });
    expect(await pilot.readStatus()).toEqual({
      status: "available",
      platforms,
      liveStatus: false,
      takesTextKey: true,
    });
    expect((await pilot.ask("PUT", { ...ios, activityToken })).status).toBe(403);

    // An open audience, and a host that has none, say nothing: live status is followed.
    for (const open of [{}, { pushAudience: { mode: "on", pilotRequired: false } }] as const) {
      const phone = phoneOnLiveStatusRoute({ ...open, pushStatus });
      expect(await phone.readStatus()).toEqual({
        status: "available",
        platforms,
        takesTextKey: true,
      });
      expect((await phone.ask("PUT", { ...ios, activityToken })).status).toBe(200);
    }

    // A host that sends nothing says only that.
    const off = phoneOnLiveStatusRoute({
      pushAudience: { mode: "off", pilotRequired: true },
      pushStatus: async () => ({ status: "unavailable", reason: "off" }) as const,
    });
    expect(await off.readStatus()).toEqual({ status: "unavailable", reason: "off" });
  });

  it("tells a phone which service carries its notifications, and takes the key they are sealed to", async () => {
    const service = "https://connect.example";
    const platforms = { ios: true, android: false };
    const phone = phoneOnLiveStatusRoute({
      pushStatus: async () => ({ status: "available", platforms, service }) as const,
    });
    // Live status goes through the service too, so it waits for the person's yes.
    const asked = { status: "available", platforms, service, takesTextKey: true };
    expect(await phone.readStatus()).toEqual({ ...asked, liveStatus: false });

    const path = "/api/remote/auth/push-token";
    const registration = {
      version: 2,
      platform: "ios",
      token: activityToken,
      preferences: {
        approvalNeeded: true,
        waiting: true,
        completion: true,
        failure: true,
        threadTitles: false,
      },
    };
    const textKey = "k".repeat(43);
    expect((await phone.ask("PUT", { ...registration, textKey }, path)).status).toBe(200);
    expect(await phone.readStatus()).toEqual(asked);
    // An app from before there was a key registers as it always has.
    expect((await phone.ask("PUT", registration, path)).status).toBe(200);
    expect((await phone.ask("PUT", { ...registration, textKey: "short" }, path)).status).toBe(400);
    expect(phone.alerts.map((alert) => alert["textKey"])).toEqual([textKey, undefined]);

    const unreachable = phoneOnLiveStatusRoute({
      pushStatus: async () => ({ status: "unavailable", reason: "service-unreachable" }) as const,
    });
    expect(await unreachable.readStatus()).toEqual({
      status: "unavailable",
      reason: "service-unreachable",
    });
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
