import { describe, expect, it, vi } from "vitest";
import {
  clearMobileLiveStatusToken,
  clearMobilePushToken,
  fetchMobilePushDeliveries,
  readMobilePushStatus,
  registerMobileLiveStatusToken,
  registerMobilePushToken,
  sendMobilePushTest,
  saveMobileTaskFollow,
  saveMobilePushViewProfiles,
} from "./mobilePushTokenClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

describe("mobilePushTokenClient", () => {
  it("enables and cancels just one follow without registering a token", async () => {
    const updatedAt = "2026-11-28T12:00:00.000Z";
    const threadId = "11111111-1111-4111-8111-111111111111";
    const taskFollow = { threadId, condition: { kind: "input" } } as const;
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(
        Response.json({ status: "available", taskFollows: { updatedAt, entries: [taskFollow] } }),
      )
      .mockResolvedValueOnce(Response.json({ result: "registered", occurredAt: updatedAt }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    const transport = { hostId: "computer", authenticatedFetch };
    await expect(readMobilePushStatus(transport)).resolves.toMatchObject({
      push: { taskFollows: { updatedAt, entries: [taskFollow] } },
    });
    await saveMobileTaskFollow(transport, updatedAt, threadId, taskFollow.condition);
    expect(authenticatedFetch.mock.calls[1]?.[0]).toMatchObject({
      method: "PUT",
      path: "/api/remote/auth/push-token",
      body: JSON.stringify({ expectedUpdatedAt: updatedAt, taskFollow }),
    });
    await expect(saveMobileTaskFollow(transport, updatedAt, threadId, null)).rejects.toMatchObject({
      category: "stale",
    });
    expect(authenticatedFetch.mock.calls[2]?.[0].body).toBe(
      JSON.stringify({ expectedUpdatedAt: updatedAt, taskFollow: { threadId, condition: null } }),
    );
  });

  it("reads host push availability and recognizes older hosts returning 404 or 405 as update-host", async () => {
    const transportOf = (response: () => Promise<Response>): MobileRemoteTransport => ({
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: response as unknown as MobileRemoteTransport["authenticatedFetch"],
    });

    await expect(
      readMobilePushStatus(
        transportOf(async () =>
          Response.json({ status: "available", platforms: { ios: true, android: false } }),
        ),
      ),
    ).resolves.toEqual({
      status: "ready",
      push: { status: "available", platforms: { ios: true, android: false } },
    });

    await expect(
      readMobilePushStatus(
        transportOf(async () => Response.json({ status: "unavailable", reason: "off" })),
      ),
    ).resolves.toEqual({
      status: "ready",
      push: { status: "unavailable", reason: "off" },
    });

    await expect(
      readMobilePushStatus(
        transportOf(async () => new Response("Method Not Allowed", { status: 405 })),
      ),
    ).resolves.toEqual({ status: "update-host" });

    await expect(
      readMobilePushStatus(transportOf(async () => new Response("Not Found", { status: 404 }))),
    ).resolves.toEqual({ status: "update-host" });
  });

  it("updates just the current phone’s profiles and reports a stale registration", async () => {
    const updatedAt = "2026-11-28T12:00:00.000Z";
    const viewProfiles = [
      { filterId: "11111111-1111-4111-8111-111111111111", profile: { completions: "off" } },
    ] as const;
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(
        Response.json({ status: "available", viewProfiles: { updatedAt, profiles: viewProfiles } }),
      )
      .mockResolvedValueOnce(Response.json({ result: "registered", occurredAt: updatedAt }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    const transport = { hostId: "computer", authenticatedFetch };
    await expect(readMobilePushStatus(transport)).resolves.toMatchObject({
      push: { viewProfiles: { updatedAt, profiles: viewProfiles } },
    });
    await saveMobilePushViewProfiles(transport, updatedAt, viewProfiles);
    expect(authenticatedFetch.mock.calls[1]?.[0]).toMatchObject({
      method: "PUT",
      path: "/api/remote/auth/push-token",
      body: JSON.stringify({ expectedUpdatedAt: updatedAt, viewProfiles }),
    });
    await expect(saveMobilePushViewProfiles(transport, updatedAt, [])).rejects.toMatchObject({
      category: "stale",
    });
  });

  it("registers v2 push tokens directly and clears them over authenticated transport", async () => {
    const fetch = vi.fn(async ({ method }: { method: string; body?: string }) => {
      if (method === "PUT") {
        return Response.json({
          result: "registered",
          occurredAt: "2026-11-28T12:00:00.000Z",
        });
      }
      return Response.json({
        result: "cleared",
        occurredAt: "2026-11-28T12:01:00.000Z",
      });
    });
    const transport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await expect(
      registerMobilePushToken({
        transport,
        platform: "ios",
        token: "opaque-token",
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: true,
          threadTitles: false,
        },
      }),
    ).resolves.toMatchObject({ result: "registered" });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[0]?.body))).toEqual({
      version: 2,
      platform: "ios",
      token: "opaque-token",
      preferences: {
        approvalNeeded: true,
        waiting: true,
        failure: true,
        completion: true,
        threadTitles: false,
      },
    });
    await expect(clearMobilePushToken(transport)).resolves.toMatchObject({ result: "cleared" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reads that a host takes a text key and who carries its notifications, and sends the key", async () => {
    const push = {
      status: "available",
      takesTextKey: true,
      service: "https://connect.example.com",
    } as const;
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json(push))
      .mockResolvedValueOnce(
        Response.json({ result: "registered", occurredAt: "2026-12-27T12:00:00.000Z" }),
      );
    const transport = { hostId: "computer", authenticatedFetch };
    await expect(readMobilePushStatus(transport)).resolves.toEqual({ status: "ready", push });
    const textKey = "K".repeat(43);
    await registerMobilePushToken({
      transport,
      platform: "android",
      token: "opaque-token",
      textKey,
      preferences: {
        approvalNeeded: true,
        waiting: true,
        failure: true,
        completion: true,
        threadTitles: false,
      },
    });
    expect(JSON.parse(String(authenticatedFetch.mock.calls[1]?.[0].body))).toMatchObject({
      version: 2,
      textKey,
    });
  });

  it("fetches device-scoped push deliveries and registers or clears live-status tokens", async () => {
    const calls: Array<{ readonly method: string; readonly path: string; readonly body?: string }> =
      [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: (async (init: { method: string; path: string; body?: string }) => {
        calls.push(init);
        if (init.path === "/api/remote/auth/push-deliveries") {
          return Response.json({
            hostId: "11111111-1111-4111-8111-111111111111",
            deliveries: [
              {
                threadId: "thread-1",
                kind: "approval-needed",
                outcome: "delivered",
                recordedAt: "2026-11-28T12:00:00.000Z",
              },
            ],
          });
        }
        return Response.json({
          result: init.method === "PUT" ? "registered" : "cleared",
          occurredAt: "2026-11-28T12:00:00.000Z",
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const deliveries = await fetchMobilePushDeliveries(transport);
    expect(deliveries).toEqual({
      status: "loaded",
      hostId: "11111111-1111-4111-8111-111111111111",
      deliveries: [
        {
          threadId: "thread-1",
          kind: "approval-needed",
          outcome: "delivered",
          recordedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
    });

    await expect(
      registerMobileLiveStatusToken({
        transport,
        platform: "ios",
        activityToken: "aabbccdd",
        threadTitles: false,
      }),
    ).resolves.toMatchObject({ result: "registered" });
    await expect(clearMobileLiveStatusToken(transport)).resolves.toMatchObject({
      result: "cleared",
    });

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /api/remote/auth/push-deliveries",
      "PUT /api/remote/auth/live-status-token",
      "DELETE /api/remote/auth/live-status-token",
    ]);
  });
});

describe("sendMobilePushTest", () => {
  const transportOf = (
    respond: (init: { method: string; path: string; body?: unknown }) => Response,
  ): MobileRemoteTransport => ({
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: (async (init: { method: string; path: string; body?: unknown }) =>
      respond(init)) as unknown as MobileRemoteTransport["authenticatedFetch"],
  });

  it("asks the host for a test to this phone only, with no device named, and reads why one failed", async () => {
    const seen: Array<{ method: string; path: string; body?: unknown }> = [];
    const result = await sendMobilePushTest(
      transportOf((init) => {
        seen.push(init);
        return Response.json({ outcome: "failed", failureCategory: "apns-wrong-environment" });
      }),
    );
    expect(result).toEqual({
      status: "sent",
      result: { outcome: "failed", failureCategory: "apns-wrong-environment" },
    });
    expect(seen).toEqual([
      { method: "POST", path: "/api/remote/auth/push-token/test", body: "{}" },
    ]);
  });

  it("tells an older computer from a refusal and from one that cannot be reached", async () => {
    expect(await sendMobilePushTest(transportOf(() => new Response("", { status: 404 })))).toEqual({
      status: "update-host",
    });
    expect(await sendMobilePushTest(transportOf(() => new Response("", { status: 403 })))).toEqual({
      status: "rejected",
    });
    expect(await sendMobilePushTest(transportOf(() => new Response("", { status: 500 })))).toEqual({
      status: "unavailable",
    });
  });
});
