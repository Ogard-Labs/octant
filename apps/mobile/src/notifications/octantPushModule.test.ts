import { describe, expect, it, vi } from "vitest";
import {
  createNativeNotificationPermissionPort,
  type OctantPushNativeModule,
} from "./octantPushModule";

function native(overrides: Partial<OctantPushNativeModule> = {}): OctantPushNativeModule {
  return {
    isSupported: () => true,
    permissionStatus: async () => "granted",
    requestPermission: async () => "granted",
    devicePushToken: async () => "a".repeat(64),
    allowHost: async () => true,
    forgetHost: async () => true,
    ...overrides,
  };
}

describe("the phone's notification port over the native module", () => {
  it("passes the system's permission, token, allowHost, and forgetHost through", async () => {
    const allowHost = vi.fn(async () => true);
    const port = createNativeNotificationPermissionPort(native({ allowHost }), {
      platform: "ios",
    });
    expect(port.available).toBe(true);
    expect(port.platform).toBe("ios");
    expect(await port.getStatus()).toBe("granted");
    expect(await port.request()).toBe("granted");
    expect(await port.getDevicePushToken()).toBe("a".repeat(64));
    await port.allowHost?.("host");
    expect(allowHost).toHaveBeenCalledWith("host");
  });

  it("is unavailable and gives no permission or token where push is unsupported, as on the Simulator", async () => {
    const asked = vi.fn(async () => "granted");
    const port = createNativeNotificationPermissionPort(
      native({
        isSupported: () => false,
        requestPermission: asked,
        permissionStatus: asked,
        devicePushToken: asked,
      }),
      { platform: "ios" },
    );
    expect(port.available).toBe(false);
    expect(await port.getStatus()).toBe("undetermined");
    expect(await port.request()).toBe("denied");
    expect(await port.getDevicePushToken()).toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });

  it("withholds a pending Firebase token if Android permission was revoked", async () => {
    let granted = true;
    const pending = Promise.withResolvers<string>();
    const port = createNativeNotificationPermissionPort(
      native({
        permissionStatus: async () => (granted ? "granted" : "denied"),
        devicePushToken: () => pending.promise,
      }),
      { platform: "android" },
    );
    expect(await port.getStatus()).toBe("granted");
    const result = port.getDevicePushToken();
    granted = false;
    pending.resolve("fcm-live-only-token");
    await expect(result).resolves.toBeUndefined();
    granted = true;
    await expect(port.getDevicePushToken()).resolves.toBe("fcm-live-only-token");
  });

  it("is unavailable in a build with no native module", async () => {
    const port = createNativeNotificationPermissionPort(null, { platform: "android" });
    expect(port.available).toBe(false);
    expect(await port.request()).toBe("denied");
    expect(await port.getDevicePushToken()).toBeUndefined();
    await expect(port.forgetHost("host")).resolves.toBeUndefined();
  });

  it("reads a module that throws, or answers in the wrong shape, as no permission or token", async () => {
    const broken = async () => {
      throw new Error("native failure");
    };
    const throwing = createNativeNotificationPermissionPort(
      native({
        permissionStatus: broken,
        requestPermission: broken,
        devicePushToken: broken,
      }),
      { platform: "ios" },
    );
    expect(await throwing.getStatus()).toBe("undetermined");
    expect(await throwing.request()).toBe("denied");
    expect(await throwing.getDevicePushToken()).toBeUndefined();

    const damaged = createNativeNotificationPermissionPort(
      native({
        isSupported: () => "yes",
        permissionStatus: async () => 1,
        requestPermission: async () => "maybe",
        devicePushToken: async () => 12345,
      }),
      { platform: "ios" },
    );
    expect(damaged.available).toBe(false);

    const lenient = createNativeNotificationPermissionPort(
      native({
        permissionStatus: async () => 1,
        requestPermission: async () => "maybe",
        devicePushToken: async () => 12345,
      }),
      { platform: "ios" },
    );
    expect(await lenient.getStatus()).toBe("undetermined");
    expect(await lenient.request()).toBe("denied");
    expect(await lenient.getDevicePushToken()).toBeUndefined();
  });

  it("refuses an empty, padded or oversized token", async () => {
    for (const token of ["", " token", "t".repeat(4_097), null, undefined]) {
      const port = createNativeNotificationPermissionPort(
        native({ devicePushToken: async () => token }),
        { platform: "android" },
      );
      expect(await port.getDevicePushToken()).toBeUndefined();
    }
  });

  it("asks Android's run-time permission first and treats a refusal as denied without asking the module", async () => {
    const requestPermission = vi.fn(async () => "granted");
    const refused = createNativeNotificationPermissionPort(native({ requestPermission }), {
      platform: "android",
      requestRuntimePermission: async () => false,
    });
    expect(await refused.request()).toBe("denied");
    expect(requestPermission).not.toHaveBeenCalled();

    const allowed = createNativeNotificationPermissionPort(native({ requestPermission }), {
      platform: "android",
      requestRuntimePermission: async () => true,
    });
    expect(await allowed.request()).toBe("granted");
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("forgets a computer even where push is no longer supported, and reports a native failure", async () => {
    const forgetHost = vi.fn(async () => true);
    const unsupported = createNativeNotificationPermissionPort(
      native({ isSupported: () => false, forgetHost }),
      { platform: "ios" },
    );
    await unsupported.forgetHost("host");
    expect(forgetHost).toHaveBeenCalledWith("host");

    const failing = createNativeNotificationPermissionPort(
      native({
        forgetHost: async () => {
          throw new Error("storage busy");
        },
      }),
      { platform: "ios" },
    );
    await expect(failing.forgetHost("host")).rejects.toThrow("storage busy");
  });

  it("reports a cleanup failure rather than treating any answer as success", async () => {
    for (const answer of [false, undefined, null, "true", 0]) {
      const port = createNativeNotificationPermissionPort(
        native({ forgetHost: async () => answer }),
        { platform: "android" },
      );
      await expect(port.forgetHost("host")).rejects.toThrow("could not clear");
    }
    const port = createNativeNotificationPermissionPort(native({ forgetHost: async () => true }), {
      platform: "android",
    });
    await expect(port.forgetHost("host")).resolves.toBeUndefined();
  });

  it("propagates native allowHost rejections and non-true answers instead of treating them as success", async () => {
    const throwing = createNativeNotificationPermissionPort(
      native({
        allowHost: async () => {
          throw new Error("prefs write failed");
        },
      }),
      { platform: "android" },
    );
    await expect(throwing.allowHost?.("host")).rejects.toThrow("prefs write failed");

    for (const answer of [false, undefined, null, "true", 0]) {
      const port = createNativeNotificationPermissionPort(
        native({ allowHost: async () => answer }),
        { platform: "android" },
      );
      await expect(port.allowHost?.("host")).rejects.toThrow("could not resume");
    }

    const { allowHost: _omitted, ...withoutAllowHost } = native();
    const older = createNativeNotificationPermissionPort(withoutAllowHost, {
      platform: "android",
    });
    await expect(older.allowHost?.("host")).resolves.toBeUndefined();
  });
});

describe("a Live Activity a computer starts by push", () => {
  it("says a computer can start one only where the module says so", () => {
    const supported = (module: OctantPushNativeModule | null) =>
      createNativeNotificationPermissionPort(module, { platform: "ios" }).liveStatusStartSupported;
    expect(supported(native({ isLiveStatusStartSupported: () => true }))).toBe(true);
    expect(supported(native({ isLiveStatusStartSupported: () => false }))).toBe(false);
    expect(supported(native({ isLiveStatusStartSupported: () => "yes" }))).toBe(false);
    expect(
      supported(
        native({
          isLiveStatusStartSupported: () => {
            throw new Error("native failure");
          },
        }),
      ),
    ).toBe(false);
    // An older module has no such function, and some builds have no module.
    expect(supported(native())).toBe(false);
    expect(supported(null)).toBe(false);
  });

  it("hands over the start token, and nothing the host would not take", async () => {
    const token = "b".repeat(64);
    const port = createNativeNotificationPermissionPort(
      native({ isLiveStatusStartSupported: () => true, liveStatusStartToken: async () => token }),
      { platform: "ios" },
    );
    expect(await port.getLiveStatusStartToken?.()).toBe(token);

    for (const answer of ["", " token", "t".repeat(4_097), null, undefined, 7]) {
      const refused = createNativeNotificationPermissionPort(
        native({
          isLiveStatusStartSupported: () => true,
          liveStatusStartToken: async () => answer,
        }),
        { platform: "ios" },
      );
      expect(await refused.getLiveStatusStartToken?.()).toBeUndefined();
    }
    const failing = createNativeNotificationPermissionPort(
      native({
        isLiveStatusStartSupported: () => true,
        liveStatusStartToken: async () => {
          throw new Error("native failure");
        },
      }),
      { platform: "ios" },
    );
    expect(await failing.getLiveStatusStartToken?.()).toBeUndefined();

    // Where a computer cannot start the card the module is not asked for a token.
    const liveStatusStartToken = vi.fn(async () => token);
    const unsupported = createNativeNotificationPermissionPort(
      native({ isLiveStatusStartSupported: () => false, liveStatusStartToken }),
      { platform: "ios" },
    );
    expect(await unsupported.getLiveStatusStartToken?.()).toBeUndefined();
    expect(liveStatusStartToken).not.toHaveBeenCalled();
  });

  it("passes on each new start token until unsubscribed", () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const remove = vi.fn();
    const addListener = vi.fn((eventName: string, listener: (payload: unknown) => void) => {
      listeners.set(eventName, listener);
      return { remove };
    });
    const port = createNativeNotificationPermissionPort(
      native({ isLiveStatusStartSupported: () => true, addListener }),
      { platform: "ios" },
    );
    const heard: string[] = [];
    const unsubscribe = port.subscribeLiveStatusStartToken?.((token) => heard.push(token));

    const announce = listeners.get("onLiveStatusStartToken");
    announce?.({ token: "start-token-1" });
    for (const payload of [{ token: " padded" }, { token: "" }, { token: 7 }, {}, null, "token"]) {
      announce?.(payload);
    }
    announce?.({ token: "start-token-2" });
    expect(heard).toEqual(["start-token-1", "start-token-2"]);

    unsubscribe?.();
    expect(remove).toHaveBeenCalledTimes(1);

    // Nothing is subscribed where a computer cannot start the card.
    const unsupported = createNativeNotificationPermissionPort(native({ addListener }), {
      platform: "ios",
    });
    addListener.mockClear();
    unsupported.subscribeLiveStatusStartToken?.(() => undefined)();
    expect(addListener).not.toHaveBeenCalled();
  });

  it("reads the tokens of the cards the phone started itself, by computer", async () => {
    const tokensOf = async (answer: () => Promise<unknown>) => [
      ...((await createNativeNotificationPermissionPort(
        native({ liveStatusActivityTokens: answer }),
        { platform: "ios" },
      ).getLiveStatusActivityTokens?.()) ?? []),
    ];
    expect(
      await tokensOf(async () => ({
        "host-a": "activity-token-a",
        "host-b": " padded",
        "host-c": 7,
        "": "activity-token-d",
      })),
    ).toEqual([["host-a", "activity-token-a"]]);
    // No answer, or one in the wrong shape, reads as no card of the phone's own.
    expect(await tokensOf(async () => null)).toEqual([]);
    expect(await tokensOf(async () => "tokens")).toEqual([]);
    expect(
      await tokensOf(async () => {
        throw new Error("native failure");
      }),
    ).toEqual([]);
    const older = createNativeNotificationPermissionPort(native(), { platform: "ios" });
    expect([...((await older.getLiveStatusActivityTokens?.()) ?? [])]).toEqual([]);
  });

  it("writes the followed computers and reports a write that failed", async () => {
    const setLiveStatusHosts = vi.fn(async (_hostIds: ReadonlyArray<string>) => true as unknown);
    const port = createNativeNotificationPermissionPort(native({ setLiveStatusHosts }), {
      platform: "ios",
    });
    expect(await port.setLiveStatusHosts?.(["host-a", "host-b"])).toBe(true);
    expect(setLiveStatusHosts).toHaveBeenCalledWith(["host-a", "host-b"]);

    for (const answer of [false, undefined, null, "true", 1]) {
      setLiveStatusHosts.mockResolvedValueOnce(answer);
      expect(await port.setLiveStatusHosts?.(["host-a"])).toBe(false);
    }
    setLiveStatusHosts.mockRejectedValueOnce(new Error("native failure"));
    expect(await port.setLiveStatusHosts?.(["host-a"])).toBe(false);

    // A module without the list keeps no card a computer started, so there is nothing to write.
    const older = createNativeNotificationPermissionPort(native(), { platform: "android" });
    expect(await older.setLiveStatusHosts?.(["host-a"])).toBe(true);
    const none = createNativeNotificationPermissionPort(null, { platform: "android" });
    expect(await none.setLiveStatusHosts?.(["host-a"])).toBe(true);
  });

  it("writes the names computers are known by and reports a write that failed", async () => {
    const setComputerNames = vi.fn(
      async (_names: Readonly<Record<string, string>>) => true as unknown,
    );
    const port = createNativeNotificationPermissionPort(native({ setComputerNames }), {
      platform: "ios",
    });
    expect(await port.setComputerNames?.({ "host-a": "Studio" })).toBe(true);
    expect(setComputerNames).toHaveBeenCalledWith({ "host-a": "Studio" });
    setComputerNames.mockResolvedValueOnce(undefined);
    expect(await port.setComputerNames?.({})).toBe(false);
    setComputerNames.mockRejectedValueOnce(new Error("native failure"));
    expect(await port.setComputerNames?.({})).toBe(false);

    // An older module draws the name the computer sent, so there is nothing to write.
    const older = createNativeNotificationPermissionPort(native(), { platform: "android" });
    expect(await older.setComputerNames?.({ "host-a": "Studio" })).toBe(true);
  });
});

describe("the key a computer seals this phone's alerts to", () => {
  it("is passed on only in the shape a computer takes", async () => {
    const textKey = vi.fn(async (_hostId: string, _deviceId: string) => "k".repeat(43) as unknown);
    const port = createNativeNotificationPermissionPort(native({ textKey }), { platform: "ios" });
    expect(await port.getTextKey?.("host", "device")).toBe("k".repeat(43));
    expect(textKey).toHaveBeenCalledWith("host", "device");
    for (const answer of [null, undefined, "", "k".repeat(42), `${"k".repeat(42)}=`, 1]) {
      textKey.mockResolvedValueOnce(answer);
      expect(await port.getTextKey?.("host", "device")).toBeUndefined();
    }
    textKey.mockRejectedValueOnce(new Error("native failure"));
    expect(await port.getTextKey?.("host", "device")).toBeUndefined();
  });

  it("is not there in an older module or a build without push", async () => {
    const older = createNativeNotificationPermissionPort(native(), { platform: "ios" });
    expect(await older.getTextKey?.("host", "device")).toBeUndefined();
    const textKey = vi.fn(async () => "k".repeat(43));
    const unsupported = createNativeNotificationPermissionPort(
      native({ isSupported: () => false, textKey }),
      { platform: "ios" },
    );
    expect(await unsupported.getTextKey?.("host", "device")).toBeUndefined();
    expect(textKey).not.toHaveBeenCalled();
  });
});

describe("why the phone reports push unavailable", () => {
  it("passes the module's reason through and reads anything else as unknown", () => {
    const reasonOf = (answer: unknown, support = false) =>
      createNativeNotificationPermissionPort(
        native({ isSupported: () => support, unavailableReason: () => answer }),
        { platform: "ios" },
      ).unavailableReason;
    expect(reasonOf("built-without-push")).toBe("built-without-push");
    expect(reasonOf("simulator")).toBe("simulator");
    expect(reasonOf("no-firebase")).toBe("no-firebase");
    expect(reasonOf("something else")).toBe("unknown");
    expect(reasonOf("simulator", true)).toBeUndefined();
  });
});

describe("telling the push module which thread is on screen", () => {
  it("passes the open thread to the module and clears it, and tolerates an older module", async () => {
    const setForegroundThread = vi.fn(async () => true);
    const port = createNativeNotificationPermissionPort(native({ setForegroundThread }), {
      platform: "ios",
    });
    await port.setForegroundThread?.("host", "thread");
    await port.setForegroundThread?.(null, null);
    expect(setForegroundThread).toHaveBeenNthCalledWith(1, "host", "thread");
    expect(setForegroundThread).toHaveBeenNthCalledWith(2, "", "");

    const older = createNativeNotificationPermissionPort(native(), { platform: "ios" });
    await expect(older.setForegroundThread?.("host", "thread")).resolves.toBeUndefined();
  });
});
