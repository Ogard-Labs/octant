import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import {
  allowAndroidLiveStatusHost,
  drainPendingNativeForgets,
  enablePhoneNotifications,
  forgetPhoneNotificationsForHost,
  formatEnableRefusal,
  rollbackAndroidLiveStatusHost,
  rotatePhoneNotifications,
} from "./enablePhoneNotifications";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import {
  createPushRegistrationBook,
  digestPlatformToken,
  type PushRegistrationBook,
} from "./pushRegistrationBook";

const platformToken = "a".repeat(64);
const rotatedToken = "b".repeat(64);
const hostId = "11111111-1111-4111-8111-111111111111";
const deviceId = "22222222-2222-4222-8222-222222222222";

function memoryBook(values = new Map<string, string>()): PushRegistrationBook {
  return createPushRegistrationBook({
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => void values.set(key, value),
    deleteItem: async (key) => void values.delete(key),
  });
}

function permission(
  overrides: Partial<MobileNotificationPermissionPort> = {},
): MobileNotificationPermissionPort {
  return {
    available: true,
    platform: "ios",
    getStatus: async () => "granted",
    request: async () => "granted",
    getDevicePushToken: async () => platformToken,
    allowHost: async () => undefined,
    forgetHost: async () => undefined,
    ...overrides,
  };
}

function recordingHost(options?: {
  readonly getStatus?: () => Promise<Response>;
  readonly onPut?: () => Promise<void>;
}) {
  const bodies: unknown[] = [];
  const requests: string[] = [];
  const transport: MobileRemoteTransport = {
    hostId,
    authenticatedFetch: async (request) => {
      requests.push(`${request.method} ${request.path}`);
      if (request.method === "GET") {
        if (options?.getStatus !== undefined) return options.getStatus();
        return Response.json({
          status: "available",
          platforms: { ios: true, android: true },
        });
      }
      if (request.method === "DELETE") {
        return Response.json({ result: "cleared", occurredAt: "2026-11-28T12:00:00.000Z" });
      }
      if (options?.onPut !== undefined) await options.onPut();
      bodies.push(JSON.parse(String(request.body)));
      return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
    },
  };
  return { transport, bodies, requests };
}

describe("turning phone notifications on for a computer", () => {
  it("registers the platform token directly with threadTitles off by default and stores only a token digest", async () => {
    const host = recordingHost();
    const book = memoryBook();
    const allowHost = vi.fn(async () => undefined);

    const result = await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission({ allowHost }),
      book,
    });

    expect(result).toEqual({ status: "registered" });
    expect(allowHost).toHaveBeenCalledWith(hostId);
    expect(host.requests).toEqual([
      "GET /api/remote/auth/push-token",
      "PUT /api/remote/auth/push-token",
    ]);
    expect(host.bodies).toEqual([
      {
        version: 2,
        platform: "ios",
        token: platformToken,
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: true,
          threadTitles: false,
        },
      },
    ]);
    const records = await book.list();
    expect(records).toEqual([
      {
        hostId,
        deviceId,
        tokenDigest: await digestPlatformToken(platformToken),
      },
    ]);
    expect(JSON.stringify(records)).not.toContain(platformToken);
  });

  it("refuses older hosts returning 404 or 405, clears local registration, and tells the person to update the host", async () => {
    for (const status of [404, 405]) {
      const host = recordingHost({
        getStatus: async () => new Response("Not Found", { status }),
      });
      const book = memoryBook();
      await book.record({
        hostId,
        deviceId,
        tokenDigest: await digestPlatformToken(platformToken),
      });
      const forgetHost = vi.fn(async () => undefined);

      const result = await enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: permission({ forgetHost }),
        book,
      });

      expect(result).toEqual({ status: "refused", reason: "update-host" });
      expect(formatEnableRefusal("update-host", "Studio Mac")).toBe(
        "Update Octant on Studio Mac to use notifications.",
      );
      expect(forgetHost).toHaveBeenCalledWith(hostId);
      expect(host.bodies).toHaveLength(0);
      expect(await book.list()).toEqual([]);
    }
  });

  it("refuses when the host reports push unavailable without registering", async () => {
    for (const [hostReason, expectedReason] of [
      ["off", "host-push-off"],
      ["no-credentials", "host-no-credentials"],
      ["service-unreachable", "host-service-unreachable"],
    ] as const) {
      const host = recordingHost({
        getStatus: async () => Response.json({ status: "unavailable", reason: hostReason }),
      });
      const book = memoryBook();
      const result = await enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: permission(),
        book,
      });
      expect(result).toEqual({ status: "refused", reason: expectedReason });
      expect(host.bodies).toHaveLength(0);
      expect(await book.list()).toEqual([]);
    }
    expect(formatEnableRefusal("host-service-unreachable", "Studio Mac")).toBe(
      "The notification service that Studio Mac uses did not answer. Try again later.",
    );
  });

  it("refuses registration when the host lacks a credential for this phone's platform, while allowing hub delivery without platforms", async () => {
    const androidOnAppleOnly = recordingHost({
      getStatus: async () =>
        Response.json({ status: "available", platforms: { ios: true, android: false } }),
    });
    const androidBook = memoryBook();
    const androidResult = await enablePhoneNotifications({
      transport: androidOnAppleOnly.transport,
      deviceId,
      permission: permission({ platform: "android" }),
      book: androidBook,
    });
    expect(androidResult).toEqual({
      status: "refused",
      reason: "host-missing-android-credential",
    });
    expect(formatEnableRefusal("host-missing-android-credential", "Studio Mac")).toBe(
      "Add a Google service account in Settings › Notifications on Studio Mac to notify Android devices.",
    );
    expect(androidOnAppleOnly.bodies).toHaveLength(0);
    expect(await androidBook.list()).toEqual([]);

    const iosOnGoogleOnly = recordingHost({
      getStatus: async () =>
        Response.json({ status: "available", platforms: { ios: false, android: true } }),
    });
    const iosBook = memoryBook();
    const iosResult = await enablePhoneNotifications({
      transport: iosOnGoogleOnly.transport,
      deviceId,
      permission: permission({ platform: "ios" }),
      book: iosBook,
    });
    expect(iosResult).toEqual({
      status: "refused",
      reason: "host-missing-ios-credential",
    });
    expect(formatEnableRefusal("host-missing-ios-credential", "Studio Mac")).toBe(
      "Add an Apple push key in Settings › Notifications on Studio Mac to notify iPhones and iPads.",
    );
    expect(iosOnGoogleOnly.bodies).toHaveLength(0);
    expect(await iosBook.list()).toEqual([]);

    // Hub-delegated spoke returns `{ status: "available" }` without `platforms`: still registers.
    const spokeHost = recordingHost({
      getStatus: async () => Response.json({ status: "available" }),
    });
    const spokeBook = memoryBook();
    const spokeResult = await enablePhoneNotifications({
      transport: spokeHost.transport,
      deviceId,
      permission: permission({ platform: "android" }),
      book: spokeBook,
    });
    expect(spokeResult).toEqual({ status: "registered" });
    expect(spokeHost.bodies).toHaveLength(1);
    expect(await spokeBook.list()).toHaveLength(1);
  });

  it("asks the computer for nothing when permission is denied, build is unavailable, token is missing, or deviceId is absent", async () => {
    const cases = [
      { reason: "unavailable", deviceId, overrides: { available: false } },
      {
        reason: "permission-denied",
        deviceId,
        overrides: { request: async () => "denied" as const },
      },
      {
        reason: "no-platform-token",
        deviceId,
        overrides: { getDevicePushToken: async () => undefined },
      },
      { reason: "no-platform-token", deviceId, overrides: { getDevicePushToken: async () => "" } },
      { reason: "no-device-identity", deviceId: undefined, overrides: {} },
    ] as const;

    for (const testCase of cases) {
      const host = recordingHost();
      const book = memoryBook();
      const result = await enablePhoneNotifications({
        transport: host.transport,
        deviceId: testCase.deviceId,
        permission: permission(testCase.overrides),
        book,
      });
      expect(result).toEqual({ status: "refused", reason: testCase.reason });
      expect(host.requests).toEqual([]);
      expect(await book.list()).toEqual([]);
    }
  });
});

describe("focus on a registered phone", () => {
  it("cancels setup if the pairing is forgotten before the permission prompt closes", async () => {
    const host = recordingHost();
    const book = memoryBook();
    const prompt = Promise.withResolvers<"granted">();
    const asking = Promise.withResolvers<void>();
    const enable = enablePhoneNotifications({
      transport: host.transport,
      book,
      deviceId,
      decisionsOnly: true,
      permission: permission({
        request: () => {
          asking.resolve();
          return prompt.promise;
        },
      }),
    });
    await asking.promise;
    const forgotten = forgetPhoneNotificationsForHost({ hostId, book, permission: permission() });
    prompt.resolve("granted");
    await forgotten;
    expect(await enable).toEqual({ status: "cancelled" });
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
  });

  it("applies focus on the first opt-in and waits for a disconnected computer to confirm restoration", async () => {
    const host = recordingHost();
    const book = memoryBook();
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      book,
      permission: permission(),
      decisionsOnly: true,
    });
    expect(host.bodies[0]).toMatchObject({
      preferences: { approvalNeeded: true, waiting: true, failure: false, completion: false },
    });
    const restore = (connected: boolean) =>
      rotatePhoneNotifications({
        book,
        permission: permission(),
        transportForHost: () => (connected ? host.transport : undefined),
        deviceIdForHost: async () => deviceId,
        decisionsOnly: false,
      });
    expect((await restore(false)).hosts).toEqual([{ hostId, outcome: "not-connected" }]);
    expect(host.bodies).toHaveLength(1);
    await restore(true);
    expect(host.bodies[1]).toMatchObject({ preferences: { failure: true, completion: true } });
  });

  it("quiets routine alerts without changing device choices, then restores them after a token change", async () => {
    const host = recordingHost();
    const book = memoryBook();
    const request = vi.fn(async () => "granted" as const);
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      book,
      permission: permission(),
      newDevices: false,
      threadTitles: true,
      completion: false,
    });
    const change = (decisionsOnly: boolean, token: string) =>
      rotatePhoneNotifications({
        book,
        permission: permission({ request, getDevicePushToken: async () => token }),
        transportForHost: () => host.transport,
        deviceIdForHost: async () => deviceId,
        decisionsOnly,
      });
    const defaults = {
      approvalNeeded: true,
      waiting: true,
      failure: true,
      completion: false,
      threadTitles: true,
      newDevices: false,
    };
    await change(true, platformToken);
    expect(host.bodies.at(-1)).toMatchObject({ preferences: { ...defaults, failure: false } });
    await change(true, rotatedToken);
    expect(host.bodies.at(-1)).toMatchObject({
      token: rotatedToken,
      preferences: { ...defaults, failure: false },
    });
    await change(false, rotatedToken);
    expect(host.bodies.at(-1)).toMatchObject({ token: rotatedToken, preferences: defaults });
    expect(request).not.toHaveBeenCalled();
  });

  it("does not carry an old device’s registration into a replacement pairing on the same computer", async () => {
    const host = recordingHost();
    const book = memoryBook();
    await book.record({ hostId, deviceId, tokenDigest: "old", threadTitles: true });
    await rotatePhoneNotifications({
      book,
      permission: permission(),
      transportForHost: () => host.transport,
      deviceIdForHost: async () => "replacement",
      decisionsOnly: true,
    });
    expect(host.requests).toEqual([]);
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId: "replacement",
      permission: permission(),
      book,
    });
    expect(host.bodies.at(-1)).toMatchObject({ preferences: { threadTitles: false } });
  });

  it("retries a change without a registration receipt even if the person switches back", async () => {
    const book = memoryBook();
    await book.record({
      hostId,
      deviceId,
      tokenDigest: await digestPlatformToken(platformToken),
      waiting: false,
    });
    let clears = true;
    const host = recordingHost();
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async (request) => {
        const response = await host.transport.authenticatedFetch(request);
        return clears && request.method === "PUT"
          ? Response.json({ result: "cleared", occurredAt: "2026-11-28T12:00:00.000Z" })
          : response;
      },
    };
    const change = (decisionsOnly: boolean) =>
      rotatePhoneNotifications({
        book,
        permission: permission(),
        transportForHost: () => transport,
        deviceIdForHost: async () => deviceId,
        decisionsOnly,
      });
    expect((await change(true)).hosts).toEqual([{ hostId, outcome: "failed" }]);
    expect(host.bodies[0]).toMatchObject({
      preferences: { waiting: false, completion: false, failure: false },
    });
    clears = false;
    await change(false);
    expect(host.bodies[1]).toMatchObject({
      preferences: { waiting: false, completion: true, failure: true },
    });
  });
});

describe("handing a computer the key it seals alerts to", () => {
  const textKey = "K".repeat(43);
  const takesKey = () =>
    Response.json({
      status: "available",
      platforms: { ios: true, android: true },
      takesTextKey: true,
    });
  const sentKeys = (bodies: ReadonlyArray<unknown>) =>
    bodies.map((body) => (body as { readonly textKey?: string }).textKey);
  const registeredEarlier = async (book: PushRegistrationBook) =>
    book.record({
      hostId,
      deviceId,
      tokenDigest: await digestPlatformToken(platformToken),
      threadTitles: true,
      completion: false,
    });
  const rotate = (
    book: PushRegistrationBook,
    transport: MobileRemoteTransport | undefined,
    port: MobileNotificationPermissionPort,
  ) =>
    rotatePhoneNotifications({
      book,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      permission: port,
      transportForHost: () => transport,
    });

  it("sends the key with the registration only where the computer takes one", async () => {
    const getTextKey = vi.fn(async () => textKey);
    for (const [status, expected] of [
      [takesKey, textKey],
      [undefined, undefined],
    ] as const) {
      const host = recordingHost(status === undefined ? {} : { getStatus: async () => status() });
      const book = memoryBook();
      const result = await enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: permission({ getTextKey }),
        book,
      });
      expect(result).toEqual({ status: "registered" });
      expect(sentKeys(host.bodies)).toEqual([expected]);
      // An older computer refuses a field it does not know, so it is not even named.
      expect(Object.hasOwn(host.bodies[0] as object, "textKey")).toBe(expected !== undefined);
      expect((await book.list())[0]?.textKey).toBe(expected);
    }
    expect(getTextKey.mock.calls).toEqual([[hostId, deviceId]]);
  });

  it("registers without a key on a phone that could not open what is sealed to it", async () => {
    const host = recordingHost({ getStatus: async () => takesKey() });
    const book = memoryBook();
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission({ getTextKey: async () => undefined }),
      book,
    });
    expect(host.bodies).toHaveLength(1);
    expect(host.bodies[0]).not.toHaveProperty("textKey");

    // Nor is anything asked of the computer about it later.
    const before = host.requests.length;
    const report = await rotate(
      book,
      host.transport,
      permission({ getTextKey: async () => undefined }),
    );
    expect(report.hosts).toEqual([{ hostId, outcome: "unchanged" }]);
    expect(host.requests).toHaveLength(before);
  });

  it("hands it over once from a phone registered earlier, keeps every choice, and asks no more", async () => {
    const host = recordingHost({ getStatus: async () => takesKey() });
    const book = memoryBook();
    await registeredEarlier(book);
    const port = permission({ getTextKey: async () => textKey });

    expect((await rotate(book, host.transport, port)).hosts).toEqual([
      { hostId, outcome: "rotated" },
    ]);
    expect(host.requests).toEqual([
      "GET /api/remote/auth/push-token",
      "PUT /api/remote/auth/push-token",
    ]);
    expect(host.bodies).toEqual([
      {
        version: 2,
        platform: "ios",
        token: platformToken,
        textKey,
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: false,
          threadTitles: true,
        },
      },
    ]);
    expect((await book.list())[0]).toMatchObject({
      textKey,
      threadTitles: true,
      completion: false,
    });

    expect((await rotate(book, host.transport, port)).hosts).toEqual([
      { hostId, outcome: "unchanged" },
    ]);
    expect(host.requests).toHaveLength(2);

    // A key the phone lost and made again is handed over again.
    const remade = "L".repeat(43);
    await rotate(book, host.transport, permission({ getTextKey: async () => remade }));
    expect(sentKeys(host.bodies)).toEqual([textKey, remade]);
  });

  it("asks an older computer once for each connection and changes nothing", async () => {
    const book = memoryBook();
    await registeredEarlier(book);
    const before = await book.list();
    const port = permission({ getTextKey: async () => textKey });
    const older = recordingHost();
    for (let opening = 0; opening < 3; opening += 1) {
      expect((await rotate(book, older.transport, port)).hosts).toEqual([
        { hostId, outcome: "unchanged" },
      ]);
    }
    expect(older.requests).toEqual(["GET /api/remote/auth/push-token"]);

    // Updated since, it is asked over its new connection.
    const updated = recordingHost({ getStatus: async () => takesKey() });
    expect(await book.list()).toEqual(before);
    await rotate(book, updated.transport, port);
    expect(sentKeys(updated.bodies)).toEqual([textKey]);
  });

  it("keeps the registration, and tries again, whatever keeps the key from being handed over", async () => {
    const book = memoryBook();
    await registeredEarlier(book);
    const before = await book.list();
    const forgetHost = vi.fn(async () => undefined);
    const port = permission({ getTextKey: async () => textKey, forgetHost });
    let status = () => Response.json({ status: "unavailable", reason: "service-unreachable" });
    let put = async () => undefined as void;
    const host = recordingHost({ getStatus: async () => status(), onPut: () => put() });

    const unchanged = { status: "checked", hosts: [{ hostId, outcome: "unchanged" }] };
    expect(await rotate(book, undefined, port)).toEqual(unchanged);
    expect(await rotate(book, host.transport, port)).toEqual(unchanged);
    status = () => new Response("Not Found", { status: 404 });
    expect(await rotate(book, host.transport, port)).toEqual(unchanged);
    status = takesKey;
    put = async () => {
      throw new Error("connection lost");
    };
    expect(await rotate(book, host.transport, port)).toEqual(unchanged);
    expect(await book.list()).toEqual(before);
    expect(forgetHost).not.toHaveBeenCalled();

    put = async () => undefined;
    expect((await rotate(book, host.transport, port)).hosts).toEqual([
      { hostId, outcome: "rotated" },
    ]);
    expect((await book.list())[0]?.textKey).toBe(textKey);
  });

  it("forgets the key with the computer, and hands over a new one when notifications go on again", async () => {
    const host = recordingHost({ getStatus: async () => takesKey() });
    const book = memoryBook();
    // The phone's own store: one key for each computer, made when asked for.
    const keys = new Map<string, string>();
    let made = 0;
    const port = permission({
      getTextKey: async (id) => {
        if (!keys.has(id)) keys.set(id, String((made += 1)).repeat(43));
        return keys.get(id);
      },
      forgetHost: async (id) => void keys.delete(id),
    });
    const enable = () =>
      enablePhoneNotifications({ transport: host.transport, deviceId, permission: port, book });
    await enable();
    await forgetPhoneNotificationsForHost({
      hostId,
      permission: port,
      book,
      transport: host.transport,
    });
    expect(keys.size).toBe(0);
    expect(await book.list()).toEqual([]);

    await enable();
    expect(sentKeys(host.bodies)).toEqual(["1".repeat(43), "2".repeat(43)]);
  });
});

describe("toggling thread titles and new devices, and token rotation", () => {
  it("re-registers immediately when toggling Show thread names or New devices and preserves both across token rotation", async () => {
    const host = recordingHost();
    const book = memoryBook();

    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission(),
      book,
    });
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission(),
      book,
      threadTitles: true,
    });
    await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission(),
      book,
      newDevices: false,
    });

    const prefs = host.bodies.map(
      (body) =>
        (body as { preferences: { threadTitles: boolean; newDevices?: boolean } }).preferences,
    );
    expect(prefs).toEqual([
      { approvalNeeded: true, waiting: true, failure: true, completion: true, threadTitles: false },
      { approvalNeeded: true, waiting: true, failure: true, completion: true, threadTitles: true },
      {
        approvalNeeded: true,
        waiting: true,
        failure: true,
        completion: true,
        threadTitles: true,
        newDevices: false,
      },
    ]);

    const rotated = await rotatePhoneNotifications({
      book,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      permission: permission({ getDevicePushToken: async () => rotatedToken }),
      transportForHost: () => host.transport,
    });
    expect(rotated).toEqual({
      status: "checked",
      hosts: [{ hostId, outcome: "rotated" }],
    });
    expect(host.bodies.at(-1)).toMatchObject({
      version: 2,
      token: rotatedToken,
      preferences: { threadTitles: true, newDevices: false },
    });
  });

  it("forgets every computer when the person withdraws system notification permission", async () => {
    const host = recordingHost();
    const book = memoryBook();
    await book.record({
      hostId,
      deviceId,
      tokenDigest: await digestPlatformToken(platformToken),
    });
    const forgetHost = vi.fn(async () => undefined);

    const report = await rotatePhoneNotifications({
      book,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      permission: permission({ getStatus: async () => "denied", forgetHost }),
      transportForHost: () => host.transport,
    });
    expect(report).toEqual({
      status: "checked",
      hosts: [{ hostId, outcome: "permission-withdrawn" }],
    });
    expect(forgetHost).toHaveBeenCalledWith(hostId);
    expect(host.requests).toContain("DELETE /api/remote/auth/push-token");
    expect(await book.list()).toEqual([]);
  });

  it("retries an offline permission withdrawal after restart, even if permission returns", async () => {
    const storage = new Map<string, string>();
    const book = memoryBook(storage);
    const host = recordingHost();
    await book.record({ hostId, deviceId, tokenDigest: "old", threadTitles: true });
    const forgetHost = vi.fn(async () => undefined);
    const rotation = { book, decisionsOnly: false, deviceIdForHost: async () => deviceId };
    const first = await rotatePhoneNotifications({
      ...rotation,
      permission: permission({ getStatus: async () => "denied", forgetHost }),
      transportForHost: () => undefined,
    });
    expect(forgetHost).toHaveBeenCalledWith(hostId);
    expect(first).toEqual({ status: "checked", hosts: [{ hostId, outcome: "not-connected" }] });
    const restarted = memoryBook(storage);
    expect(await restarted.list()).toMatchObject([{ hostId, deviceId, forgetPending: true }]);
    const getDevicePushToken = vi.fn(async () => rotatedToken);
    const retry = {
      ...rotation,
      book: restarted,
      permission: permission({ getDevicePushToken }),
      transportForHost: () => host.transport,
    };
    await rotatePhoneNotifications(retry);
    await rotatePhoneNotifications(retry);
    expect(host.requests).toEqual([
      "DELETE /api/remote/auth/push-token",
      "DELETE /api/remote/auth/live-status-token",
    ]);
    expect(getDevicePushToken).not.toHaveBeenCalled();
    expect(await restarted.list()).toEqual([]);
  });

  it("retries an explicit opt-out after a timeout and keeps it pending after a failed retry", async () => {
    const book = memoryBook();
    await book.record({ hostId, deviceId, tokenDigest: "old" });
    const host = recordingHost();
    const port = permission();
    const forgotten = await forgetPhoneNotificationsForHost({
      book,
      hostId,
      permission: port,
      transport: { hostId, authenticatedFetch: () => new Promise(() => {}) },
      waitMs: 1,
    });
    expect(forgotten).toEqual({ clearedOnComputer: false, localCleared: true });
    const rotation = {
      book,
      permission: port,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
    };
    const unavailable = {
      hostId,
      authenticatedFetch: async () => new Response(null, { status: 503 }),
    };
    await rotatePhoneNotifications({ ...rotation, transportForHost: () => unavailable });
    expect(await book.list()).toMatchObject([{ hostId, deviceId, forgetPending: true }]);
    await rotatePhoneNotifications({ ...rotation, transportForHost: () => host.transport });
    expect(host.requests).toContain("DELETE /api/remote/auth/push-token");
    expect(await book.list()).toEqual([]);
  });

  it("never replays a pending withdrawal against a replacement pairing", async () => {
    const book = memoryBook();
    const host = recordingHost();
    await book.record({ hostId, deviceId, tokenDigest: "old", forgetPending: true });
    await rotatePhoneNotifications({
      book,
      decisionsOnly: false,
      deviceIdForHost: async () => "replacement",
      permission: permission(),
      transportForHost: () => host.transport,
    });
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
  });

  it("does not let a stale retry clear a newer opt-in", async () => {
    const book = memoryBook();
    const host = recordingHost();
    const port = permission();
    await book.record({ hostId, deviceId, tokenDigest: "old", forgetPending: true });
    const stale = await book.list();
    await enablePhoneNotifications({ book, permission: port, deviceId, transport: host.transport });
    vi.spyOn(book, "list").mockResolvedValueOnce(stale);
    await rotatePhoneNotifications({
      book,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      permission: port,
      transportForHost: () => host.transport,
    });
    expect(host.requests).toEqual([
      "GET /api/remote/auth/push-token",
      "PUT /api/remote/auth/push-token",
    ]);
    expect(await book.list()).toEqual([
      { hostId, deviceId, tokenDigest: await digestPlatformToken(platformToken) },
    ]);
  });

  it("cancels an in-flight enable when forgetting a computer and keeps a forgetPending marker if local cleanup fails", async () => {
    let releasePut: (() => void) | undefined;
    const putStarted = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    let finishPut: (() => void) | undefined;
    const host = recordingHost({
      onPut: async () => {
        releasePut?.();
        await new Promise<void>((resolve) => {
          finishPut = resolve;
        });
      },
    });
    const book = memoryBook();
    const enablePromise = enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission(),
      book,
    });
    await putStarted;
    const forgetPromise = forgetPhoneNotificationsForHost({
      hostId,
      permission: permission(),
      book,
      transport: host.transport,
    });
    finishPut?.();

    expect(await enablePromise).toEqual({ status: "cancelled" });
    expect(await forgetPromise).toEqual({ clearedOnComputer: true, localCleared: true });
    expect(await book.list()).toEqual([]);

    await book.record({
      hostId,
      deviceId,
      tokenDigest: await digestPlatformToken(platformToken),
    });
    const failedForget = await forgetPhoneNotificationsForHost({
      hostId,
      permission: permission({
        forgetHost: async () => {
          throw new Error("storage locked");
        },
      }),
      book,
    });
    expect(failedForget).toEqual({ clearedOnComputer: false, localCleared: false });
    expect((await book.list())[0]?.forgetPending).toBe(true);
  });

  it("refuses to create a new ordinary registration when requireExisting is set after withdrawal", async () => {
    const host = recordingHost();
    const book = memoryBook();
    const request = vi.fn(async () => "granted" as const);
    const result = await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission({ request }),
      book,
      threadTitles: true,
      requireExisting: true,
    });
    expect(result).toEqual({ status: "not-registered" });
    expect(request).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
  });

  it("rolls back native allowHost if Android permission is revoked while allowHost is pending", async () => {
    let status: "granted" | "denied" = "granted";
    const pendingAllow = Promise.withResolvers<void>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });
    const forgottenHosts = new Set<string>([hostId]);
    const forgetHost = vi.fn(async (id: string) => {
      forgottenHosts.add(id);
    });
    const book = memoryBook();

    const outcomePromise = allowAndroidLiveStatusHost({
      hostId,
      book,
      permission: permission({
        platform: "android",
        getStatus: async () => status,
        allowHost: async (id) => {
          allowEntered();
          await pendingAllow.promise;
          forgottenHosts.delete(id);
        },
        forgetHost,
      }),
    });
    await allowStarted;

    status = "denied";
    pendingAllow.resolve();

    expect(await outcomePromise).toBe("denied");
    expect(forgetHost).toHaveBeenCalledWith(hostId);
    expect(forgottenHosts.has(hostId)).toBe(true);
  });

  it("refuses ordinary enablePhoneNotifications after removal starts even when requireExisting is false", async () => {
    const host = recordingHost();
    const book = memoryBook();
    const request = vi.fn(async () => "granted" as const);
    const allowHost = vi.fn(async () => undefined);

    // Case 1: removal already started before enablePhoneNotifications is invoked
    // (for example, after a delayed device-id lookup resolves).
    book.markHostRemoving?.(hostId);
    const alreadyRemoving = await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission({ platform: "android", request, allowHost }),
      book,
    });
    expect(alreadyRemoving).toEqual({ status: "cancelled" });
    expect(request).not.toHaveBeenCalled();
    expect(allowHost).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);

    // Case 2: removal starts while permission.request is pending on an ordinary enable.
    book.clearHostRemoving?.(hostId);
    const pendingRequest = Promise.withResolvers<"granted" | "denied">();
    let requestEntered!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      requestEntered = resolve;
    });
    const inFlightEnable = enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: permission({
        platform: "android",
        request: () => {
          requestEntered();
          return pendingRequest.promise;
        },
        allowHost,
      }),
      book,
    });
    await requestStarted;
    book.markHostRemoving?.(hostId);
    pendingRequest.resolve("granted");

    expect(await inFlightEnable).toEqual({ status: "cancelled" });
    expect(allowHost).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
  });

  it("persists a failed native rollback across restart, refuses allowHost until drained, and restores the block on rotation retry", async () => {
    const storage = new Map<string, string>();
    const book = memoryBook(storage);
    let status: "granted" | "denied" = "granted";
    let failForget = true;
    const forgottenHosts = new Set<string>([hostId]);
    const pendingAllow = Promise.withResolvers<void>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });
    const allowCalls: string[] = [];
    const forgetCalls: string[] = [];
    const port = permission({
      platform: "android",
      getStatus: async () => status,
      allowHost: async (id) => {
        allowCalls.push(id);
        if (allowCalls.length === 1) {
          allowEntered();
          await pendingAllow.promise;
        }
        forgottenHosts.delete(id);
      },
      forgetHost: async (id) => {
        forgetCalls.push(id);
        if (failForget) throw new Error("native prefs unavailable");
        forgottenHosts.add(id);
      },
    });

    const outcomePromise = allowAndroidLiveStatusHost({
      hostId,
      book,
      permission: port,
    });
    await allowStarted;

    status = "denied";
    pendingAllow.resolve();
    expect(await outcomePromise).toBe("denied");
    expect(forgetCalls).toEqual([hostId]);
    // First rollback threw, so native forget is persisted for durable retry.
    expect(forgottenHosts.has(hostId)).toBe(false);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);

    // After app restart (fresh book over same storage), even if permission
    // returned, allowAndroidLiveStatusHost refuses until the failed rollback drains.
    const restarted = memoryBook(storage);
    status = "granted";
    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restarted,
        permission: port,
      }),
    ).toBe("pending-withdrawal");
    expect(allowCalls).toEqual([hostId]);

    // Rotation retry drains the pending native forget even with no ordinary push record.
    failForget = false;
    const report = await rotatePhoneNotifications({
      book: restarted,
      permission: port,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      transportForHost: () => undefined,
    });
    expect(report).toEqual({
      status: "checked",
      hosts: [{ hostId, outcome: "forgotten" }],
    });
    expect(forgetCalls).toEqual([hostId, hostId]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    expect(await restarted.listPendingNativeForgets?.()).toEqual([]);

    // Once drained, a fresh allowAndroidLiveStatusHost succeeds cleanly.
    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restarted,
        permission: port,
      }),
    ).toBe("allowed");
    expect(forgottenHosts.has(hostId)).toBe(false);
  });

  it("skips a stale rollback after a 5s removal timeout once a genuine new pairing takes over, while still rolling back if not re-paired", async () => {
    vi.useFakeTimers();
    try {
      const book = memoryBook();
      const forgottenHosts = new Set<string>([hostId]);
      const slowOldAllow = Promise.withResolvers<void>();
      let oldAllowEntered!: () => void;
      const oldAllowStarted = new Promise<void>((resolve) => {
        oldAllowEntered = resolve;
      });
      let allowCount = 0;
      const forgetCalls: string[] = [];
      const port = permission({
        platform: "android",
        getStatus: async () => "granted",
        allowHost: async (id) => {
          allowCount += 1;
          if (allowCount === 1) {
            oldAllowEntered();
            await slowOldAllow.promise;
          }
          forgottenHosts.delete(id);
        },
        forgetHost: async (id) => {
          forgetCalls.push(id);
          forgottenHosts.add(id);
        },
      });

      const staleAllowPromise = allowAndroidLiveStatusHost({
        hostId,
        book,
        permission: port,
      });
      await oldAllowStarted;

      // Removal starts while old allowHost is stuck; advance past the 5s timeout.
      const forgetPromise = forgetPhoneNotificationsForHost({
        hostId,
        permission: port,
        book,
        liveStatusChoice: "forget",
        retryOnReconnect: false,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      await forgetPromise;
      expect(forgetCalls).toEqual([hostId]);
      expect(forgottenHosts.has(hostId)).toBe(true);

      // Complete removal, then genuinely re-pair the same hostId and allow it.
      book.clearHostRemoving?.(hostId);
      book.markHostPaired?.(hostId);
      expect(
        await allowAndroidLiveStatusHost({
          hostId,
          book,
          permission: port,
        }),
      ).toBe("allowed");
      expect(forgottenHosts.has(hostId)).toBe(false);

      // Now the slow old allowHost finally resolves: its stale rollback MUST NOT
      // call forgetHost on the brand-new pairing.
      slowOldAllow.resolve();
      expect(await staleAllowPromise).toBe("ineligible");
      expect(forgetCalls).toEqual([hostId]);
      expect(forgottenHosts.has(hostId)).toBe(false);

      // Contrast: when the host is removed past the 5s timeout and NOT re-paired,
      // a slow old allowHost resolving afterwards MUST still roll back forgetHost.
      const unPairedHostId = "33333333-3333-4333-8333-333333333333";
      const slowRemovedAllow = Promise.withResolvers<void>();
      let removedAllowEntered!: () => void;
      const removedAllowStarted = new Promise<void>((resolve) => {
        removedAllowEntered = resolve;
      });
      const removedForgotten = new Set<string>([unPairedHostId]);
      const removedForgets: string[] = [];
      const removedPort = permission({
        platform: "android",
        getStatus: async () => "granted",
        allowHost: async (id) => {
          removedAllowEntered();
          await slowRemovedAllow.promise;
          removedForgotten.delete(id);
        },
        forgetHost: async (id) => {
          removedForgets.push(id);
          removedForgotten.add(id);
        },
      });
      const removedAllowPromise = allowAndroidLiveStatusHost({
        hostId: unPairedHostId,
        book,
        permission: removedPort,
      });
      await removedAllowStarted;
      const removedForgetPromise = forgetPhoneNotificationsForHost({
        hostId: unPairedHostId,
        permission: removedPort,
        book,
        liveStatusChoice: "forget",
        retryOnReconnect: false,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      await removedForgetPromise;
      book.clearHostRemoving?.(unPairedHostId);
      expect(removedForgets).toEqual([unPairedHostId]);
      expect(removedForgotten.has(unPairedHostId)).toBe(true);

      // Without re-pairing, slow allowHost unblocks and rollback re-applies forgetHost.
      slowRemovedAllow.resolve();
      expect(await removedAllowPromise).toBe("ineligible");
      expect(removedForgets).toEqual([unPairedHostId, unPairedHostId]);
      expect(removedForgotten.has(unPairedHostId)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed in allowAndroidLiveStatusHost and enablePhoneNotifications when pending native-forget storage is unreadable, while drainPendingNativeForgets catches and recovers", async () => {
    const values = new Map<string, string>();
    const initialBook = memoryBook(values);
    expect(await initialBook.markPendingNativeForget?.(hostId, 0)).toBe(true);

    let failPendingRead = true;
    const restarted = createPushRegistrationBook({
      getItem: async (key) => {
        if (failPendingRead && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("secure storage locked");
        }
        return values.get(key) ?? null;
      },
      setItem: async (key, value) => void values.set(key, value),
      deleteItem: async (key) => void values.delete(key),
    });

    const host = recordingHost();
    const allowHost = vi.fn(async () => undefined);
    const forgetHost = vi.fn(async () => undefined);
    const port = permission({
      platform: "android",
      getStatus: async () => "granted",
      allowHost,
      forgetHost,
    });

    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restarted,
        permission: port,
      }),
    ).toBe("failed");
    expect(allowHost).not.toHaveBeenCalled();

    await expect(
      enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: port,
        book: restarted,
      }),
    ).rejects.toThrow("secure storage locked");
    expect(allowHost).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
    expect(await restarted.list()).toEqual([]);

    expect(await drainPendingNativeForgets({ book: restarted, permission: port })).toEqual({
      drained: [],
      failed: [],
    });
    expect(forgetHost).not.toHaveBeenCalled();

    // Once storage recovers, drain retries and clears the persisted rollback marker.
    failPendingRead = false;
    expect(await drainPendingNativeForgets({ book: restarted, permission: port })).toEqual({
      drained: [hostId],
      failed: [],
    });
    expect(forgetHost).toHaveBeenCalledWith(hostId);
    expect(await restarted.listPendingNativeForgets?.()).toEqual([]);
  });

  it("rechecks pairing generation after a suspended registry.get inside rollbackAndroidLiveStatusHost before calling forgetHost or persisting retry", async () => {
    vi.useFakeTimers();
    try {
      const book = memoryBook();
      const forgottenHosts = new Set<string>([hostId]);
      const slowOldAllow = Promise.withResolvers<void>();
      let oldAllowEntered!: () => void;
      const oldAllowStarted = new Promise<void>((resolve) => {
        oldAllowEntered = resolve;
      });
      const pendingRollbackLookup = Promise.withResolvers<MobileHostRegistration | undefined>();
      let rollbackLookupEntered!: () => void;
      const rollbackLookupStarted = new Promise<void>((resolve) => {
        rollbackLookupEntered = resolve;
      });

      let currentRegistryRecord: MobileHostRegistration | undefined = {
        hostId,
        origin: "https://host.example",
        label: "Studio Mac",
        keyId: "key-1",
        credentialGeneration: 1,
        hostKeyFingerprint: "fp-1",
      };
      let suspendNextRegistryGet = false;
      const registry = {
        get: async (id: string) => {
          if (id !== hostId) return undefined;
          if (suspendNextRegistryGet) {
            suspendNextRegistryGet = false;
            rollbackLookupEntered();
            return pendingRollbackLookup.promise;
          }
          return currentRegistryRecord;
        },
      };

      let allowCount = 0;
      const forgetCalls: string[] = [];
      const port = permission({
        platform: "android",
        getStatus: async () => "granted",
        allowHost: async (id) => {
          allowCount += 1;
          if (allowCount === 1) {
            oldAllowEntered();
            await slowOldAllow.promise;
          }
          forgottenHosts.delete(id);
        },
        forgetHost: async (id) => {
          forgetCalls.push(id);
          forgottenHosts.add(id);
        },
      });

      const staleAllowPromise = allowAndroidLiveStatusHost({
        hostId,
        book,
        registry,
        permission: port,
      });
      await oldAllowStarted;

      // Removal starts and times out past 5s while old allowHost is still hung.
      const forgetPromise = forgetPhoneNotificationsForHost({
        hostId,
        permission: port,
        book,
        liveStatusChoice: "forget",
        retryOnReconnect: false,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      await forgetPromise;
      expect(forgetCalls).toEqual([hostId]);
      expect(forgottenHosts.has(hostId)).toBe(true);

      // Release slowOldAllow while rollback's registry.get is suspended BEFORE re-pair.
      currentRegistryRecord = undefined;
      suspendNextRegistryGet = true;
      slowOldAllow.resolve();
      await rollbackLookupStarted;

      // Complete removal, genuinely re-pair with key-2, and allow the new pairing.
      book.clearHostRemoving?.(hostId);
      currentRegistryRecord = {
        hostId,
        origin: "https://host.example",
        label: "Studio Mac",
        keyId: "key-2",
        credentialGeneration: 2,
        hostKeyFingerprint: "fp-1",
      };
      book.markHostPaired?.(hostId);
      expect(
        await allowAndroidLiveStatusHost({
          hostId,
          book,
          registry,
          permission: port,
        }),
      ).toBe("allowed");
      expect(forgottenHosts.has(hostId)).toBe(false);

      // Release the stale suspended registry.get (returning undefined from pre-repair):
      // post-registry.get generation recheck MUST skip forgetHost!
      pendingRollbackLookup.resolve(undefined);
      expect(await staleAllowPromise).toBe("ineligible");
      expect(forgetCalls).toEqual([hostId]);
      expect(forgottenHosts.has(hostId)).toBe(false);
      expect(await book.listPendingNativeForgets?.()).toEqual([]);

      // Also verify the catch-path post-registry.get generation recheck before markPendingNativeForget.
      const pendingCatchLookup = Promise.withResolvers<MobileHostRegistration | undefined>();
      let catchLookupEntered!: () => void;
      const catchLookupStarted = new Promise<void>((resolve) => {
        catchLookupEntered = resolve;
      });
      let lookupCalls = 0;
      const rollbackPromise = rollbackAndroidLiveStatusHost({
        hostId,
        permission: permission({
          platform: "android",
          forgetHost: async () => {
            throw new Error("native prefs unavailable");
          },
        }),
        book,
        generation: book.getHostGeneration?.(hostId),
        registry: {
          get: async () => {
            lookupCalls += 1;
            if (lookupCalls === 2) {
              catchLookupEntered();
              return pendingCatchLookup.promise;
            }
            return undefined;
          },
        },
        expectedKeyId: "key-2",
      });
      await catchLookupStarted;
      book.markHostPaired?.(hostId);
      pendingCatchLookup.resolve(undefined);
      expect(await rollbackPromise).toBe("superseded");
      expect(await book.listPendingNativeForgets?.()).toEqual([]);

      // Also verify drainPendingNativeForgets rechecks generation immediately before forgetHost
      // if a newer pairing generation takes ownership while listPendingNativeForgets resolves.
      const pendingDrainList =
        Promise.withResolvers<
          ReadonlyArray<{ readonly hostId: string; readonly generation: number }>
        >();
      let drainListEntered!: () => void;
      const drainListStarted = new Promise<void>((resolve) => {
        drainListEntered = resolve;
      });
      let drainListCalls = 0;
      const currentGen = book.getHostGeneration?.(hostId) ?? 0;
      const drainForget = vi.fn(async () => undefined);
      const drainPromise = drainPendingNativeForgets({
        book: {
          lifecycle: book.lifecycle,
          getHostGeneration: (id) => book.getHostGeneration?.(id) ?? 0,
          clearPendingNativeForget: (id, gen) =>
            book.clearPendingNativeForget?.(id, gen) ?? Promise.resolve(),
          listPendingNativeForgets: async () => {
            drainListCalls += 1;
            if (drainListCalls === 1) return [{ hostId, generation: currentGen }];
            drainListEntered();
            return pendingDrainList.promise;
          },
        },
        permission: { forgetHost: drainForget },
      });
      await drainListStarted;
      book.markHostPaired?.(hostId);
      pendingDrainList.resolve([{ hostId, generation: currentGen }]);
      expect(await drainPromise).toEqual({ drained: [], failed: [] });
      expect(drainForget).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves a pending native forget before accepting a new ordinary enablePhoneNotifications opt-in and fails closed if cleanup fails", async () => {
    const values = new Map<string, string>();
    let failClearWrite = false;
    const book = createPushRegistrationBook({
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => {
        if (failClearWrite && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("clear write failed");
        }
        values.set(key, value);
      },
      deleteItem: async (key) => {
        if (failClearWrite && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("clear delete failed");
        }
        values.delete(key);
      },
    });
    expect(await book.markPendingNativeForget?.(hostId, 0)).toBe(true);

    const events: string[] = [];
    const forgottenHosts = new Set<string>();
    let failForget = true;
    const host = recordingHost();
    const port = permission({
      platform: "android",
      allowHost: async (id) => {
        events.push(`allow:${id}`);
        forgottenHosts.delete(id);
      },
      forgetHost: async (id) => {
        events.push(`forget:${id}`);
        if (failForget) throw new Error("native prefs unavailable");
        forgottenHosts.add(id);
      },
    });

    // If forgetHost fails, enablePhoneNotifications fails closed without registering.
    await expect(
      enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: port,
        book,
      }),
    ).rejects.toThrow("native prefs unavailable");
    expect(events).toEqual([`forget:${hostId}`]);
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);

    // If clearing the pending marker fails, enablePhoneNotifications also fails closed.
    failForget = false;
    failClearWrite = true;
    events.length = 0;
    await expect(
      enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: port,
        book,
      }),
    ).rejects.toThrow("clear delete failed");
    expect(events).toEqual([`forget:${hostId}`]);
    expect(host.requests).toEqual([]);
    expect(await book.list()).toEqual([]);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);

    // Once both succeed, enablePhoneNotifications drains the pending forget FIRST,
    // then proceeds with allowHost -> PUT -> book.record.
    failClearWrite = false;
    events.length = 0;
    const result = await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: port,
      book,
    });
    expect(result).toEqual({ status: "registered" });
    expect(events).toEqual([`forget:${hostId}`, `allow:${hostId}`]);
    expect(forgottenHosts.has(hostId)).toBe(false);
    expect(await book.listPendingNativeForgets?.()).toEqual([]);
    expect(await book.list()).toHaveLength(1);

    // Subsequent foreground rotation has no stale pending forget left to clobber the host.
    events.length = 0;
    const rotated = await rotatePhoneNotifications({
      book,
      permission: port,
      decisionsOnly: false,
      deviceIdForHost: async () => deviceId,
      transportForHost: () => host.transport,
    });
    expect(rotated).toEqual({ status: "checked", hosts: [{ hostId, outcome: "unchanged" }] });
    expect(events).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(false);
    expect(await book.list()).toHaveLength(1);
  });

  it("invalidates a suspended same-pairing rollback when enablePhoneNotifications acquires ordinary ownership and serializes rollback against active ordinary registrations", async () => {
    const book = memoryBook();
    const host = recordingHost();
    const forgottenHosts = new Set<string>();
    const forgetCalls: string[] = [];
    let status: "granted" | "denied" = "denied";
    const port = permission({
      platform: "android",
      getStatus: async () => status,
      request: async () => status,
      allowHost: async (id) => {
        forgottenHosts.delete(id);
      },
      forgetHost: async (id) => {
        forgetCalls.push(id);
        forgottenHosts.add(id);
      },
    });
    const pairedRecord: MobileHostRegistration = {
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    };

    const pendingRollbackLookup = Promise.withResolvers<MobileHostRegistration | undefined>();
    let lookupEntered!: () => void;
    const lookupStarted = new Promise<void>((resolve) => {
      lookupEntered = resolve;
    });
    const initialGeneration = book.getHostGeneration?.(hostId);
    const staleRollback = rollbackAndroidLiveStatusHost({
      hostId,
      permission: port,
      book,
      generation: initialGeneration,
      registry: {
        get: async () => {
          lookupEntered();
          return pendingRollbackLookup.promise;
        },
      },
      expectedKeyId: "key-1",
    });
    await lookupStarted;

    // Permission returns and the user opts into ordinary alerts on the SAME pairing.
    status = "granted";
    const enabled = await enablePhoneNotifications({
      transport: host.transport,
      deviceId,
      permission: port,
      book,
    });
    expect(enabled).toEqual({ status: "registered" });
    expect(book.getHostGeneration?.(hostId)).toBe((initialGeneration ?? 0) + 1);

    // Releasing the suspended rollback with the same keyId MUST skip forgetHost.
    pendingRollbackLookup.resolve(pairedRecord);
    expect(await staleRollback).toBe("superseded");
    expect(forgetCalls).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(false);
    expect(await book.listPendingNativeForgets?.()).toEqual([]);

    // Even if a caller omits markHostOptedIn/generation bump, serialized rollback
    // still sees the active ordinary registration while permission is granted.
    const bookWithoutBump = {
      lifecycle: book.lifecycle,
      list: book.list,
      ...(book.isHostRemoving === undefined ? {} : { isHostRemoving: book.isHostRemoving }),
      getHostGeneration: () => 0,
      ...(book.markPendingNativeForget === undefined
        ? {}
        : { markPendingNativeForget: book.markPendingNativeForget }),
    };
    expect(
      await rollbackAndroidLiveStatusHost({
        hostId,
        permission: port,
        book: bookWithoutBump,
        generation: 0,
        registry: { get: async () => pairedRecord },
        expectedKeyId: "key-1",
      }),
    ).toBe("superseded");
    expect(forgetCalls).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(false);
  });

  it("fails closed when persisted pending native-forget storage is zero-length after restart", async () => {
    const values = new Map<string, string>([["octant.mobile.pending-native-forgets.v1", ""]]);
    const restarted = createPushRegistrationBook({
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => void values.set(key, value),
      deleteItem: async (key) => void values.delete(key),
    });
    const host = recordingHost();
    const allowHost = vi.fn(async () => undefined);
    const port = permission({
      platform: "android",
      getStatus: async () => "granted",
      allowHost,
    });

    await expect(restarted.listPendingNativeForgets?.()).rejects.toThrow();
    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restarted,
        permission: port,
      }),
    ).toBe("failed");
    await expect(
      enablePhoneNotifications({
        transport: host.transport,
        deviceId,
        permission: port,
        book: restarted,
      }),
    ).rejects.toThrow();
    expect(allowHost).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
  });
});
