// @vitest-environment jsdom
import { act, createElement, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { PushNotificationsPanel } from "./PushNotificationsPanel";
import {
  enablePhoneNotifications,
  forgetPhoneNotificationsForHost,
} from "./enablePhoneNotifications";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
  type MobileHostRegistry,
} from "../hosts/HostRegistry";
import {
  createLiveStatusPreferencesStore,
  type LiveStatusPreferencesStore,
} from "./liveStatusPreferences";
import { liveStatusStarts } from "./liveStatusStarts";
import {
  createUnavailableNotificationPermissionPort,
  type NotificationPermissionStatus,
} from "./notificationPermissionPort";
import { createNativeNotificationPermissionPort } from "./octantPushModule";
import { createPushRegistrationBook } from "./pushRegistrationBook";
import { useLiveStatusSync } from "./useLiveStatusSync";
import { usePhoneNotificationRotation } from "./usePhoneNotificationRotation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const emptyStorage = () => ({
  getItem: async () => null,
  setItem: async () => undefined,
  deleteItem: async () => undefined,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    deleteItem: async (key: string) => {
      map.delete(key);
    },
  };
}

const roots: Root[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
});

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const liveHostId = "11111111-1111-4111-8111-111111111111";
const CAN_SEND = { status: "available", platforms: { ios: true, android: true } };
const CANNOT_SEND = { status: "unavailable", reason: "off" };

/** Shows the settings of one computer and keeps what the phone asked it. */
async function showLiveStatusSettings(options: {
  readonly platform: "ios" | "android";
  /** The computer's answer about phone notifications. */
  readonly push: unknown;
  readonly notifications?: "granted" | "denied";
  readonly preferences?: LiveStatusPreferencesStore;
  readonly opensSealedText?: boolean;
  readonly allowHost?: (hostId: string) => Promise<void>;
  readonly forgetHost?: (hostId: string) => Promise<void>;
}) {
  const asked: string[] = [];
  const transport: MobileRemoteTransport = {
    hostId: liveHostId,
    authenticatedFetch: async ({ method, path }) => {
      asked.push(`${method} ${path}`);
      if (method === "GET") return Response.json(options.push);
      return Response.json({
        result: method === "DELETE" ? "cleared" : "registered",
        occurredAt: "2026-11-28T12:00:00.000Z",
      });
    },
  };
  const preferences = options.preferences ?? createLiveStatusPreferencesStore(memoryStorage());
  const book = createPushRegistrationBook(memoryStorage());
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  // Each answer lands, and the panel reads what follows from it, a few times over.
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  };
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(PushNotificationsPanel, {
          transport,
          permission: {
            ...createUnavailableNotificationPermissionPort(options.platform),
            available: true,
            opensSealedText: options.opensSealedText ?? true,
            getStatus: async () => options.notifications ?? "granted",
            request: async () => "granted" as const,
            getDevicePushToken: async () => "device-token-1",
            ...(options.allowHost === undefined ? {} : { allowHost: options.allowHost }),
            ...(options.forgetHost === undefined ? {} : { forgetHost: options.forgetHost }),
          },
          hostLabel: "Studio Mac",
          book,
          liveStatusPreferences: preferences,
          resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
        }),
      }),
    );
  });
  await settle();
  const press = async (selector: string) => {
    const target = container.querySelector<HTMLElement>(selector);
    expect(target).toBeInstanceOf(HTMLElement);
    await act(async () => {
      target?.click();
    });
    await settle();
  };
  return {
    container,
    asked,
    book,
    preferences,
    press,
    liveStatusOn: () =>
      container.querySelector<HTMLInputElement>('input[aria-label="Live status"]')?.checked,
    liveStatusHelp: () =>
      container.querySelector('[data-testid="mobile-push-live-status"]')?.textContent ?? "",
  };
}

describe("live status in a computer's notification settings", () => {
  afterEach(async () => {
    // The panels are still shown here and follow the board.
    await act(async () => {
      liveStatusStarts.set(liveHostId, undefined);
    });
    document.body.replaceChildren();
  });

  it("starts off on both platforms regardless of what the computer can send", async () => {
    const iphone = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });
    expect(iphone.liveStatusOn()).toBe(false);
    await expect(iphone.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      threadTitles: false,
    });

    const unsendable = await showLiveStatusSettings({ platform: "ios", push: CANNOT_SEND });
    expect(unsendable.liveStatusOn()).toBe(false);

    const android = await showLiveStatusSettings({ platform: "android", push: CAN_SEND });
    expect(android.liveStatusOn()).toBe(false);
    await android.press('input[aria-label="Show thread names"]');
    expect(android.asked).not.toContain("PUT /api/remote/auth/live-status-token");
    expect(android.liveStatusOn()).toBe(false);

    // Android shows its ongoing notification only with notifications allowed.
    const silenced = await showLiveStatusSettings({
      platform: "android",
      push: CAN_SEND,
      notifications: "denied",
    });
    expect(silenced.liveStatusOn()).toBe(false);
  });

  it("does not give an Android token to a computer accepting ordinary alerts alone", async () => {
    const panel = await showLiveStatusSettings({
      platform: "android",
      push: { ...CAN_SEND, liveStatus: false },
    });
    await panel.press('input[aria-label="Live status"]');
    expect(panel.liveStatusOn()).toBe(false);
    expect(panel.asked).not.toContain("PUT /api/remote/auth/live-status-token");
    expect(panel.container.textContent).toContain("Could not change live status.");
    await act(async () => {
      await panel.preferences.set(liveHostId, { liveStatus: true });
    });
    await panel.press('input[aria-label="Show thread names"]');
    expect(panel.asked).not.toContain("PUT /api/remote/auth/live-status-token");
  });

  it("does not register live status when Android still denies notifications", async () => {
    const panel = await showLiveStatusSettings({
      platform: "android",
      push: CAN_SEND,
      notifications: "denied",
    });
    await panel.press('input[aria-label="Live status"]');
    expect(panel.liveStatusOn()).toBe(false);
    expect(panel.asked).not.toContain("PUT /api/remote/auth/live-status-token");
    expect(panel.container.textContent).toContain("Notifications are turned off");
  });

  it("does not reuse a saved Android registration to update titles after permission is revoked", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(liveHostId, { liveStatus: true, threadTitles: true });
    const panel = await showLiveStatusSettings({
      platform: "android",
      push: CAN_SEND,
      notifications: "denied",
      preferences,
    });
    await panel.press('input[aria-label="Show thread names"]');
    expect(panel.asked).not.toContain("PUT /api/remote/auth/live-status-token");
    await expect(preferences.get(liveHostId)).resolves.toMatchObject({ threadTitles: false });
  });

  it("restores Android native eligibility when re-enabling live status alone after turning off notifications", async () => {
    const forgottenHosts = new Set<string>();
    const panel = await showLiveStatusSettings({
      platform: "android",
      push: CAN_SEND,
      allowHost: async (id) => {
        forgottenHosts.delete(id);
      },
      forgetHost: async (id) => {
        forgottenHosts.add(id);
      },
    });
    await panel.press('input[aria-label="Live status"]');
    await panel.press('[data-testid="mobile-push-clear"]');
    expect(forgottenHosts.has(liveHostId)).toBe(true);
    expect(panel.liveStatusOn()).toBe(false);

    panel.asked.length = 0;
    await panel.press('input[aria-label="Live status"]');
    expect(panel.liveStatusOn()).toBe(true);
    expect(forgottenHosts.has(liveHostId)).toBe(false);
    expect(panel.asked).toContain("PUT /api/remote/auth/live-status-token");
    expect(panel.asked).not.toContain("PUT /api/remote/auth/push-token");
    await expect(panel.book.list()).resolves.toEqual([]);
  });

  it("shows the person's choice whatever the computer can send", async () => {
    const turnedOff = createLiveStatusPreferencesStore(memoryStorage());
    await turnedOff.set(liveHostId, { liveStatus: false });
    const off = await showLiveStatusSettings({
      platform: "ios",
      push: CAN_SEND,
      preferences: turnedOff,
    });
    expect(off.liveStatusOn()).toBe(false);

    const turnedOn = createLiveStatusPreferencesStore(memoryStorage());
    await turnedOn.set(liveHostId, { liveStatus: true });
    const on = await showLiveStatusSettings({
      platform: "android",
      push: CANNOT_SEND,
      notifications: "denied",
      preferences: turnedOn,
    });
    expect(on.liveStatusOn()).toBe(true);
  });

  it("keeps the switch's off and on as the person's choice, and tells the computer when it goes off", async () => {
    const panel = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });

    await panel.press('input[aria-label="Live status"]');
    await panel.press('input[aria-label="Live status"]');

    expect(panel.liveStatusOn()).toBe(false);
    expect(panel.container.textContent).toContain("Live status is off for this computer.");
    expect(panel.asked).toContain("DELETE /api/remote/auth/live-status-token");
    await expect(panel.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      liveStatus: false,
      threadTitles: false,
    });

    await panel.press('input[aria-label="Live status"]');

    expect(panel.liveStatusOn()).toBe(true);
    await expect(panel.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      liveStatus: true,
      threadTitles: false,
    });
  });

  it("never confirms turning off alerts when the saved Live status choice could not be changed", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(liveHostId, { liveStatus: true });
    const panel = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND, preferences });
    vi.spyOn(preferences, "set").mockRejectedValueOnce(new Error("locked"));
    await panel.press('[data-testid="mobile-push-clear"]');
    expect(panel.container.textContent).toContain("Could not change live status.");
    expect(panel.liveStatusOn()).toBe(true);
    await panel.press('[data-testid="mobile-push-clear"]');
    expect(panel.liveStatusOn()).toBe(false);
  });

  it("does not restore live status when ordinary alerts are turned on again", async () => {
    const panel = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });
    expect(panel.liveStatusOn()).toBe(false);

    await panel.press('input[aria-label="Live status"]');
    await panel.press('[data-testid="mobile-push-clear"]');

    expect(panel.liveStatusOn()).toBe(false);
    expect(panel.asked).toContain("DELETE /api/remote/auth/live-status-token");
    await expect(panel.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      liveStatus: false,
      offWithNotifications: true,
      threadTitles: false,
    });

    await panel.press('[data-testid="mobile-push-enable"]');

    expect(panel.container.querySelector('[data-testid="mobile-push-on"]')).toBeTruthy();
    expect(panel.liveStatusOn()).toBe(false);
    await expect(panel.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      threadTitles: false,
    });
  });

  it("keeps an off chosen with the switch when the computer's notifications go off and on again", async () => {
    const panel = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });
    await panel.press('input[aria-label="Live status"]');
    await panel.press('[data-testid="mobile-push-enable"]');
    await panel.press('input[aria-label="Live status"]');
    expect(panel.liveStatusOn()).toBe(false);

    await panel.press('[data-testid="mobile-push-clear"]');
    // With both off there is nothing left to turn off.
    expect(panel.container.querySelector('[data-testid="mobile-push-clear"]')).toBeNull();
    await panel.press('[data-testid="mobile-push-enable"]');

    expect(panel.container.querySelector('[data-testid="mobile-push-on"]')).toBeTruthy();
    expect(panel.liveStatusOn()).toBe(false);
    await expect(panel.preferences.get(liveHostId)).resolves.toEqual({
      hostId: liveHostId,
      liveStatus: false,
      threadTitles: false,
    });
  });

  it("names the service that carries the notifications, and what it can read", async () => {
    const line = (panel: { readonly container: HTMLElement }) =>
      panel.container.querySelector('[data-testid="mobile-push-service"]')?.textContent;
    const namesHelp = (panel: { readonly container: HTMLElement }) =>
      panel.container.querySelector('[data-testid="mobile-push-thread-titles"]')?.textContent;

    const direct = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });
    expect(line(direct)).toBeUndefined();
    expect(direct.container.textContent).toContain("sent directly from this computer");
    expect(namesHelp(direct)).not.toContain("The service that sends them");

    const push = { ...CAN_SEND, takesTextKey: true, service: "https://connect.example.com" };
    const hidden = await showLiveStatusSettings({ platform: "ios", push });
    expect(line(hidden)).toBe("Sent through connect.example.com. It can't read the text.");
    expect(hidden.container.textContent).not.toContain("sent directly from this computer");
    expect(namesHelp(hidden)).toContain(
      "The service that sends them can read the names on the lock screen card, but not in notifications.",
    );

    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(liveHostId, { threadTitles: true });
    const named = await showLiveStatusSettings({ platform: "ios", push, preferences });
    expect(line(named)).toBe(
      "Sent through connect.example.com. It can't read the text. On the lock screen card it can read thread names.",
    );
  });

  it("says that an iPhone too old to open the text shows only that there is an update", async () => {
    const push = { ...CAN_SEND, takesTextKey: true, service: "https://connect.example.com" };
    const old = await showLiveStatusSettings({ platform: "ios", push, opensSealedText: false });
    const line = old.container.querySelector('[data-testid="mobile-push-service"]')?.textContent;
    expect(line).toContain("This iPhone needs iOS 17 to show it");
  });

  it("promises no live status through a service before notifications are turned on", async () => {
    const push = { ...CAN_SEND, takesTextKey: true, service: "https://connect.example.com" };
    const iphone = await showLiveStatusSettings({ platform: "ios", push });
    expect(iphone.liveStatusOn()).toBe(false);
    await iphone.press('input[aria-label="Live status"]');
    expect(iphone.liveStatusHelp()).toContain("Turn on notifications to follow it");
    await iphone.press('[data-testid="mobile-push-enable"]');
    expect(iphone.liveStatusHelp()).not.toContain("Turn on notifications to follow it");
    // Android shows it only from what the service brings, so there is nothing to switch yet.
    const android = await showLiveStatusSettings({ platform: "android", push });
    expect(android.liveStatusHelp()).toBe("");
    await android.press('[data-testid="mobile-push-enable"]');
    expect(android.liveStatusHelp()).toContain("Live status");
  });

  it("says who starts the Live Activity while live status is on", async () => {
    const opened = " It starts while Octant is open.";
    const started = " This computer starts it, with Octant open or closed.";
    const iphone = await showLiveStatusSettings({ platform: "ios", push: CAN_SEND });
    expect(iphone.liveStatusOn()).toBe(false);
    await iphone.press('input[aria-label="Live status"]');
    expect(iphone.liveStatusHelp()).toContain(opened);
    expect(iphone.liveStatusHelp()).not.toContain(started);

    await act(async () => {
      liveStatusStarts.set(liveHostId, "starts");
    });
    expect(iphone.liveStatusHelp()).toContain(started);
    expect(iphone.liveStatusHelp()).not.toContain(opened);

    await act(async () => {
      liveStatusStarts.set(liveHostId, "updates");
    });
    expect(iphone.liveStatusHelp()).toContain(opened);

    // Nothing is promised while it is off, and Android has no card to start.
    await iphone.press('input[aria-label="Live status"]');
    expect(iphone.liveStatusHelp()).not.toContain(opened);
    expect(iphone.liveStatusHelp()).not.toContain(started);
    await act(async () => {
      liveStatusStarts.set(liveHostId, "starts");
    });
    const android = await showLiveStatusSettings({ platform: "android", push: CAN_SEND });
    expect(android.liveStatusOn()).toBe(false);
    expect(android.liveStatusHelp()).not.toContain(started);
    expect(android.liveStatusHelp()).not.toContain(opened);
  });
});

describe("mobile notification settings", () => {
  it("explains unavailable push without offering to request permission", () => {
    const markup = renderToStaticMarkup(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(PushNotificationsPanel, {
          transport: undefined,
          permission: createUnavailableNotificationPermissionPort(),
          hostLabel: "Studio Mac",
          book: createPushRegistrationBook(emptyStorage()),
          resolveDeviceId: async () => undefined,
        }),
      }),
    );

    expect(markup).toContain("Push notifications are unavailable in this build.");
    expect(markup).toContain("Open Octant to check for updates");
    expect(markup).not.toContain("Turn on for this computer");
    expect(markup).not.toContain("permission was not granted");
    expect(markup).not.toContain("Turn off for this computer");
  });

  it("tells the person why push is missing and what to do, by the reason the build reports", () => {
    const render = (
      platform: "ios" | "android",
      unavailableReason: "built-without-push" | "simulator" | "no-firebase" | "unknown",
    ) =>
      renderToStaticMarkup(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport: undefined,
            permission: {
              ...createUnavailableNotificationPermissionPort(platform),
              unavailableReason,
            },
            hostLabel: "Studio Mac",
            book: createPushRegistrationBook(emptyStorage()),
            resolveDeviceId: async () => undefined,
          }),
        }),
      );
    expect(render("ios", "built-without-push")).toContain(
      "This build was made without notifications. Install the current TestFlight build.",
    );
    expect(render("ios", "simulator")).toContain("The Simulator cannot receive notifications");
    expect(render("android", "no-firebase")).toContain("without a Firebase project");
    expect(render("ios", "unknown")).toContain("Open Octant to check for updates");
  });

  it("offers to turn notifications on only where the build and device can receive them", () => {
    const render = (available: boolean) =>
      renderToStaticMarkup(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport: undefined,
            permission: { ...createUnavailableNotificationPermissionPort(), available },
            hostLabel: "Studio Mac",
            book: createPushRegistrationBook(emptyStorage()),
            resolveDeviceId: async () => undefined,
          }),
        }),
      );
    expect(render(true)).toContain("Turn on for this computer");
    expect(render(true)).not.toContain("sealed");
    expect(render(false)).not.toContain("Turn on for this computer");
  });

  it("still offers the first Android permission prompt when notifications start disabled", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const request = vi.fn(async () => "denied" as const);
    const container = document.createElement("div");
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            healthRefreshKey: "first",
            transport: {
              hostId,
              authenticatedFetch: async () => Response.json({ status: "available" }),
            },
            permission: {
              ...createUnavailableNotificationPermissionPort("android"),
              available: true,
              getStatus: async () => "denied" as const,
              request,
            },
            hostLabel: "Studio Mac",
            book: createPushRegistrationBook(emptyStorage()),
            liveStatusPreferences: createLiveStatusPreferencesStore(memoryStorage()),
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="mobile-push-enable"]')?.click();
    });
    expect(request).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("this phone's settings");
  });

  it("shows Apple's refusal in plain words when a test notification fails", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    await book.record({
      hostId,
      deviceId: "22222222-2222-4222-8222-222222222222",
      tokenDigest: "a",
    });
    const asked: string[] = [];
    let removed = false;
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        asked.push(`${method} ${path}`);
        if (path === "/api/remote/auth/push-token/test") {
          if (removed) return Response.json({ outcome: "destination-gone" });
          return Response.json({ outcome: "failed", failureCategory: "apns-wrong-environment" });
        }
        return Response.json({ status: "available", platforms: { ios: true, android: true } });
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            healthRefreshKey: "first",
            transport,
            permission: {
              ...createUnavailableNotificationPermissionPort("ios"),
              available: true,
              getStatus: async () => "granted" as const,
            },
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: createLiveStatusPreferencesStore(memoryStorage()),
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    const button = container.querySelector('[data-testid="mobile-push-test"]');
    expect(button).toBeInstanceOf(HTMLElement);
    await act(async () => {
      (button as HTMLElement).click();
    });
    expect(asked).toContain("POST /api/remote/auth/push-token/test");
    expect(container.textContent).toContain("turn Development build off");
    expect(container.querySelector('[data-testid="mobile-push-kind-approval"]')).toBeTruthy();
    removed = true;
    await act(async () => (button as HTMLElement).click());
    expect(container.querySelector('[data-testid="mobile-push-enable"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="mobile-push-test"]')).toBeNull();
    expect(container.textContent).not.toContain("Notifications are on");
    container.remove();
  });

  it("says notifications are on for a computer the phone is registered with, instead of offering to turn them on", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    await book.record({
      hostId,
      deviceId: "22222222-2222-4222-8222-222222222222",
      tokenDigest: "a",
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async () =>
        Response.json({ status: "available", platforms: { ios: true, android: true } }),
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission: { ...createUnavailableNotificationPermissionPort("ios"), available: true },
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: createLiveStatusPreferencesStore(memoryStorage()),
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    expect(container.querySelector('[data-testid="mobile-push-enable"]')).toBeNull();
    expect(container.querySelector('[data-testid="mobile-push-on"]')?.textContent).toBe(
      "Notifications are on for Studio Mac.",
    );
    container.remove();
  });

  it("rechecks blocked or removed registrations without requesting permission or saying alerts are on", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const book = createPushRegistrationBook(memoryStorage());
    await book.record({ hostId, deviceId, tokenDigest: "a" });
    const permission = {
      ...createUnavailableNotificationPermissionPort("ios"),
      available: true,
      request: vi.fn(),
      getStatus: vi
        .fn(async (): Promise<"granted" | "denied"> => "granted")
        .mockResolvedValueOnce("granted")
        .mockResolvedValueOnce("denied"),
    };
    const transport = {
      hostId,
      authenticatedFetch: vi
        .fn(async () => Response.json({ status: "available", viewProfiles: null }))
        .mockResolvedValueOnce(Response.json({ status: "unavailable", reason: "off" }))
        .mockResolvedValueOnce(Response.json({ status: "available" })),
    };
    const container = document.createElement("div");
    const root = createRoot(container);
    roots.push(root);
    const liveStatusPreferences = createLiveStatusPreferencesStore(memoryStorage());
    const show = (refreshKey: string) =>
      act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "dark",
            children: createElement(PushNotificationsPanel, {
              healthRefreshKey: refreshKey,
              transport,
              permission,
              hostLabel: "Studio Mac",
              book,
              liveStatusPreferences,
              resolveDeviceId: async () => deviceId,
            }),
          }),
        );
      });
    await show("first");
    expect(container.textContent).toContain("Turn on Phone notifications");
    expect(container.textContent).not.toContain("Notifications are on");
    expect(container.querySelector('[data-testid="mobile-push-test"]')).toBeNull();
    await show("again");
    expect(container.textContent).toContain("this phone's settings");
    expect(container.textContent).not.toContain("Notifications are on");
    await show("removed");
    expect(container.querySelector('[data-testid="mobile-push-enable"]')).toBeTruthy();
    expect(container.textContent).not.toContain("Notifications are on");
    expect(permission.request).not.toHaveBeenCalled();
  });

  it("says once that notifications are on after turning them on", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json({ status: "available", platforms: { ios: true, android: true } });
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission: {
              ...createUnavailableNotificationPermissionPort("ios"),
              available: true,
              request: async () => "granted" as const,
              getDevicePushToken: async () => "apns-token-1",
            },
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: createLiveStatusPreferencesStore(memoryStorage()),
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });

    await act(async () => {
      (container.querySelector('[data-testid="mobile-push-enable"]') as HTMLElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(container.querySelector('[data-testid="mobile-push-enable"]')).toBeNull();
    expect(container.querySelector('[data-testid="mobile-push-on"]')?.textContent).toBe(
      "Notifications are on for Studio Mac.",
    );
    expect(container.textContent?.split("Notifications are on").length).toBe(2);
    container.remove();
  });

  it("updates the host live-status registration immediately when Show thread names turns off on a live-only Android device", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: true, threadTitles: true });

    const requests: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path, body }) => {
        requests.push({
          method,
          path,
          ...(body === undefined ? {} : { body: JSON.parse(String(body)) }),
        });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json({ status: "available", platforms: { ios: true, android: true } });
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };

    const permission = {
      ...createUnavailableNotificationPermissionPort("android"),
      available: true,
      getStatus: async () => "granted" as const,
      getDevicePushToken: async () => "fcm-live-only-token",
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book: createPushRegistrationBook(emptyStorage()),
            liveStatusPreferences: livePrefs,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });

    const toggle = container.querySelector('input[aria-label="Show thread names"]');
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    expect((toggle as HTMLInputElement).checked).toBe(true);

    await act(async () => {
      (toggle as HTMLInputElement).click();
    });

    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([
      {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: {
          version: 1,
          platform: "android",
          activityToken: "fcm-live-only-token",
          threadTitles: false,
        },
      },
    ]);
    await expect(livePrefs.get(hostId)).resolves.toMatchObject({
      liveStatus: true,
      threadTitles: false,
    });
    container.remove();
  });

  it("re-registers an iOS live-only ActivityKit token when Show thread names turns off", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: true, threadTitles: true });

    let emitToken:
      | ((event: { readonly hostId: string; readonly token: string }) => void)
      | undefined;
    const requests: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path, body }) => {
        requests.push({
          method,
          path,
          ...(body === undefined ? {} : { body: JSON.parse(String(body)) }),
        });
        if (method === "GET") return Response.json(CAN_SEND);
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = {
      ...createUnavailableNotificationPermissionPort("ios"),
      available: true,
      subscribeLiveStatusPushToken: (
        listener: (event: { readonly hostId: string; readonly token: string }) => void,
      ) => {
        emitToken = listener;
        return () => {
          emitToken = undefined;
        };
      },
    };

    const updateLiveStatus = vi.fn(async (_hostId: string, _payload: string) => true);
    const endLiveStatus = vi.fn(async (_hostId: string) => {});
    const writeWidgetSnapshot = vi.fn(async (_snapshot: string) => true);
    function Harness({
      ready = true,
      current = true,
      restricted = false,
    }: {
      ready?: boolean;
      current?: boolean;
      restricted?: boolean;
    }) {
      useLiveStatusSync({
        enabled: true,
        hosts: [{ hostId, label: "Studio Mac" }],
        hostsLoaded: true,
        widgetFocus: restricted ? { restricted, rows: [] } : undefined,
        currentLists: new Map(current ? [[transport, Date.now()]] : []),
        health: [
          {
            hostId,
            origin: "https://host.example",
            label: "Studio Mac",
            kind: ready ? "ready" : "stale",
          },
        ],
        rows: [
          {
            hostId,
            mode: "code",
            threadId: "one",
            title: "Private thread",
            status: "running",
            turnProgress: { completed: 3 },
            freshness: "2026-11-28T12:00:00.000Z",
          },
        ],
        projectName: () => undefined,
        transportForHost: (id) => (id === hostId ? transport : undefined),
        permission: { ...permission, updateLiveStatus, endLiveStatus, writeWidgetSnapshot },
        preferences: livePrefs,
      });
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(createElement(Harness, { current: false }));
    });
    expect(updateLiveStatus).not.toHaveBeenCalled();
    // The kept list fills the widget, under a deadline that has long passed.
    const written = () => JSON.parse(writeWidgetSnapshot.mock.calls.at(-1)?.[0] ?? "").hosts[0];
    expect(written()).toMatchObject({
      rows: [{ threadId: "one", title: "Private thread" }],
      staleAt: "2026-11-28T12:10:00.000Z",
    });
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(Date.parse(written().staleAt)).toBeGreaterThan(Date.now());

    await act(async () => {
      emitToken?.({ hostId, token: "ios-live-activity-token-1" });
    });

    expect(updateLiveStatus.mock.calls.at(-1)?.[1]).toContain("Private thread");
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).toContain("Private thread");
    await act(async () => {
      root.render(createElement(Harness, { restricted: true }));
    });
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).toContain('"focusRestricted":true');
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).not.toContain("Private thread");
    expect(updateLiveStatus.mock.calls.at(-1)?.[1]).toContain("Private thread");
    expect(endLiveStatus).not.toHaveBeenCalled();
    updateLiveStatus.mockClear();
    const deadline = written().staleAt;
    await act(async () => {
      root.render(createElement(Harness, { ready: false }));
    });
    // Out of reach, the rows stay and the deadline is not renewed.
    expect(written()).toMatchObject({ rows: [{ title: "Private thread" }], staleAt: deadline });
    expect(endLiveStatus).not.toHaveBeenCalled();
    await act(async () => {
      await livePrefs.set(hostId, { threadTitles: false });
    });
    expect(endLiveStatus).toHaveBeenCalledWith(hostId);
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).not.toContain("Private thread");
    expect(updateLiveStatus).not.toHaveBeenCalled();
    await act(async () => {
      root.render(createElement(Harness));
    });
    const latest = updateLiveStatus.mock.calls.at(-1)?.[1];
    expect(latest).toContain('"turnProgress":{"completed":3}');
    expect(latest).not.toContain("Private thread");

    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([
      {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: {
          version: 1,
          platform: "ios",
          activityToken: "ios-live-activity-token-1",
          threadTitles: true,
        },
      },
      {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: {
          version: 1,
          platform: "ios",
          activityToken: "ios-live-activity-token-1",
          threadTitles: false,
        },
      },
    ]);
  });

  it("lets a registered phone toggle individual push notification kinds and persists the choice", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const storage = memoryStorage();
    const book = createPushRegistrationBook(storage);
    await book.record({
      hostId,
      deviceId: "22222222-2222-4222-8222-222222222222",
      tokenDigest: "a".repeat(64),
    });

    const puts: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path, body }) => {
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json({ status: "available", platforms: { ios: true, android: true } });
        }
        if (path === "/api/remote/auth/push-token" && method === "PUT") {
          puts.push(JSON.parse(String(body)));
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };

    const permission = {
      ...createUnavailableNotificationPermissionPort("ios"),
      available: true,
      request: async () => "granted" as const,
      getDevicePushToken: async () => "apns-token-1",
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });

    const completionToggle = container.querySelector(
      'input[aria-label="Background turn completed"]',
    );
    expect(completionToggle).toBeInstanceOf(HTMLInputElement);
    expect((completionToggle as HTMLInputElement).checked).toBe(true);
    expect(container.querySelector('input[aria-label="Approval needed"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(container.querySelector('input[aria-label="Waiting for you"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(
      container.querySelector('input[aria-label="Thread failed or interrupted"]'),
    ).toBeInstanceOf(HTMLInputElement);

    await act(async () => {
      (completionToggle as HTMLInputElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(puts).toEqual([
      {
        version: 2,
        platform: "ios",
        token: "apns-token-1",
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: false,
          threadTitles: false,
        },
      },
    ]);
    const saved = (await book.list()).find((entry) => entry.hostId === hostId);
    expect(saved?.completion).toBe(false);
    container.remove();
  });

  it("does not register live status or leave the host unblocked when Android permission is revoked while allowHost is pending in the panel", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: false });

    let status: NotificationPermissionStatus = "granted";
    const forgottenHosts = new Set<string>([hostId]);
    const pendingAllow = Promise.withResolvers<boolean>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });

    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => status,
        requestPermission: async () => status,
        devicePushToken: async () => "fcm-device-token-1",
        allowHost: async (id) => {
          allowEntered();
          const ok = await pendingAllow.promise;
          if (ok) forgottenHosts.delete(id);
          return ok;
        },
        forgetHost: async (id) => {
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    await settle();

    const toggle = container.querySelector<HTMLInputElement>('input[aria-label="Live status"]');
    expect(toggle).toBeInstanceOf(HTMLInputElement);

    await act(async () => {
      toggle?.click();
    });
    await allowStarted;

    // Revoke permission while allowHost is pending in the panel.
    status = "denied";
    pendingAllow.resolve(true);
    await settle();

    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    container.remove();
  });

  it("does not allow the host or attempt registration when the panel unmounts and the lifecycle is cancelled before token arrival", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: false });

    const pendingToken = Promise.withResolvers<string | null>();
    let tokenRequested!: () => void;
    const tokenStarted = new Promise<void>((resolve) => {
      tokenRequested = resolve;
    });
    const allowCalls: string[] = [];
    const forgottenHosts = new Set<string>([hostId]);
    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => "granted",
        requestPermission: async () => "granted",
        devicePushToken: () => {
          tokenRequested();
          return pendingToken.promise;
        },
        allowHost: async (id) => {
          allowCalls.push(id);
          forgottenHosts.delete(id);
          return true;
        },
        forgetHost: async (id) => {
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    await settle();

    const toggle = container.querySelector<HTMLInputElement>('input[aria-label="Live status"]');
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      toggle?.click();
    });
    await tokenStarted;

    // Unmount the panel and cancel the host lifecycle before the push token arrives.
    await act(async () => {
      root.unmount();
    });
    book.lifecycle.cancel(hostId);
    pendingToken.resolve("late-fcm-token");
    await settle();

    expect(allowCalls).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([]);
    container.remove();
  });

  it("does not allow the host or attempt registration when unmounting during Show thread names token fetch", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: true, threadTitles: false });

    const pendingToken = Promise.withResolvers<string | null>();
    let tokenRequested!: () => void;
    const tokenStarted = new Promise<void>((resolve) => {
      tokenRequested = resolve;
    });
    const allowCalls: string[] = [];
    const forgottenHosts = new Set<string>([hostId]);
    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => "granted",
        requestPermission: async () => "granted",
        devicePushToken: () => {
          tokenRequested();
          return pendingToken.promise;
        },
        allowHost: async (id) => {
          allowCalls.push(id);
          forgottenHosts.delete(id);
          return true;
        },
        forgetHost: async (id) => {
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    await settle();

    const toggle = container.querySelector<HTMLInputElement>(
      'input[aria-label="Show thread names"]',
    );
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      toggle?.click();
    });
    await tokenStarted;

    await act(async () => {
      root.unmount();
    });
    book.lifecycle.cancel(hostId);
    pendingToken.resolve("late-fcm-token");
    await settle();

    expect(allowCalls).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    expect(
      requests.filter(
        (req) =>
          (req.path === "/api/remote/auth/live-status-token" ||
            req.path === "/api/remote/auth/push-token") &&
          req.method === "PUT",
      ),
    ).toEqual([]);
    container.remove();
  });

  it("updates only live status and never implicitly re-enables ordinary push when toggling Show thread names after rotation withdrew ordinary notifications", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: true, threadTitles: false });

    let status: NotificationPermissionStatus = "granted";
    const forgottenHosts = new Set<string>();
    const requests: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path, body }) => {
        requests.push({
          method,
          path,
          ...(body === undefined ? {} : { body: JSON.parse(String(body)) }),
        });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({
          result: method === "DELETE" ? "cleared" : "registered",
          occurredAt: "2026-11-28T12:00:00.000Z",
        });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => status,
        requestPermission: async () => status,
        devicePushToken: async () => (status === "granted" ? "fcm-device-token-1" : null),
        allowHost: async (id) => {
          forgottenHosts.delete(id);
          return true;
        },
        forgetHost: async (id) => {
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    // Enable ordinary notifications as well as Live status before mounting the panel.
    expect(
      await enablePhoneNotifications({
        transport,
        deviceId,
        permission,
        book,
      }),
    ).toEqual({ status: "registered" });
    expect(await book.list()).toHaveLength(1);

    function Harness() {
      const transports = useMemo(() => [transport], []);
      usePhoneNotificationRotation({
        enabled: true,
        book,
        permission,
        decisionsOnly: false,
        deviceIdForHost: async (id) => (id === hostId ? deviceId : undefined),
        transportForHost: (id) => (id === hostId ? transport : undefined),
        transports,
      });
      return createElement(ThemeProvider, {
        preference: "light",
        children: createElement(PushNotificationsPanel, {
          transport,
          permission,
          hostLabel: "Studio Mac",
          book,
          liveStatusPreferences: livePrefs,
          resolveDeviceId: async () => deviceId,
        }),
      });
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(createElement(Harness));
    });
    await settle();
    expect(container.querySelector('[data-testid="mobile-push-on"]')).toBeTruthy();

    // Deny Android permission and return to the app so rotation withdraws ordinary push.
    status = "denied";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expect(await book.list()).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    // Panel reacted to book.subscribe and no longer thinks ordinary notifications are on.
    expect(container.querySelector('[data-testid="mobile-push-on"]')).toBeNull();

    // Restore Android permission and toggle Show thread names in the mounted panel.
    requests.length = 0;
    status = "granted";
    const toggle = container.querySelector<HTMLInputElement>(
      'input[aria-label="Show thread names"]',
    );
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      toggle?.click();
    });
    await settle();

    // ONLY Live status updated; ZERO ordinary push PUT and ZERO book entry recreated.
    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([
      {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: {
          version: 1,
          platform: "android",
          activityToken: "fcm-device-token-1",
          threadTitles: true,
        },
      },
    ]);
    expect(
      requests.filter((req) => req.path === "/api/remote/auth/push-token" && req.method === "PUT"),
    ).toEqual([]);
    expect(await book.list()).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(false);
    container.remove();
  });

  it("does not recreate an ordinary book entry or unblock the host when a delayed device-ID lookup resolves after removal starts", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
    await registry.upsert({
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    });

    const pendingDeviceId = Promise.withResolvers<string | undefined>();
    let resolveCalled!: () => void;
    const resolveEntered = new Promise<void>((resolve) => {
      resolveCalled = resolve;
    });
    const allowCalls: string[] = [];
    const forgottenHosts = new Set<string>();
    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({
          result: method === "DELETE" ? "cleared" : "registered",
          occurredAt: "2026-11-28T12:00:00.000Z",
        });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => "granted",
        requestPermission: async () => "granted",
        devicePushToken: async () => "fcm-device-token-1",
        allowHost: async (id) => {
          allowCalls.push(id);
          forgottenHosts.delete(id);
          return true;
        },
        forgetHost: async (id) => {
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            registry,
            resolveDeviceId: () => {
              resolveCalled();
              return pendingDeviceId.promise;
            },
          }),
        }),
      );
    });
    await settle();

    const enableButton = container.querySelector<HTMLElement>('[data-testid="mobile-push-enable"]');
    expect(enableButton).toBeTruthy();
    await act(async () => {
      enableButton?.click();
    });
    await resolveEntered;

    // Removal begins while the ordinary enable device-ID lookup is pending.
    await act(async () => {
      book.markHostRemoving?.(hostId);
      await forgetPhoneNotificationsForHost({
        hostId,
        permission,
        book,
        liveStatusPreferences: livePrefs,
        liveStatusChoice: "forget",
        transport,
        retryOnReconnect: false,
      });
    });

    // Release the delayed device-ID lookup after removal started.
    pendingDeviceId.resolve(deviceId);
    await settle();

    expect(await book.list()).toEqual([]);
    expect(allowCalls).toEqual([]);
    expect(forgottenHosts.has(hostId)).toBe(true);
    expect(
      requests.filter((req) => req.path === "/api/remote/auth/push-token" && req.method === "PUT"),
    ).toEqual([]);
    container.remove();
  });

  it("sends zero Live status PUTs and rolls back forgetHost when Android permission is revoked during the final registry eligibility lookup in the panel", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: false });

    let status: NotificationPermissionStatus = "granted";
    let allowResolved = false;
    const forgottenHosts = new Set<string>([hostId]);
    const forgetCalls: string[] = [];
    const pendingFinalRegistry =
      Promise.withResolvers<Awaited<ReturnType<MobileHostRegistry["get"]>>>();
    let finalRegistryEntered!: () => void;
    const finalRegistryStarted = new Promise<void>((resolve) => {
      finalRegistryEntered = resolve;
    });
    let suspendedFinalLookup = false;
    let postAllowLookupCount = 0;

    const pairedRecord = {
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    };
    const registry: Pick<MobileHostRegistry, "get"> = {
      get: async (id) => {
        if (id !== hostId) return undefined;
        if (allowResolved) {
          postAllowLookupCount += 1;
          // Call 1 after allowHost is inside allowAndroidLiveStatusHost's post-check;
          // call 2 after allowHost is PushNotificationsPanel's final isEligible()
          // immediately before registerMobileLiveStatusToken.
          if (postAllowLookupCount === 2 && !suspendedFinalLookup) {
            suspendedFinalLookup = true;
            finalRegistryEntered();
            return pendingFinalRegistry.promise;
          }
        }
        return pairedRecord;
      },
    };

    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => status,
        requestPermission: async () => status,
        devicePushToken: async () => "fcm-device-token-1",
        allowHost: async (id) => {
          forgottenHosts.delete(id);
          allowResolved = true;
          return true;
        },
        forgetHost: async (id) => {
          forgetCalls.push(id);
          forgottenHosts.add(id);
          return true;
        },
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            registry,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    await settle();

    const toggle = container.querySelector<HTMLInputElement>('input[aria-label="Live status"]');
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      toggle?.click();
    });
    await finalRegistryStarted;

    // Host was allowed, now permission is revoked during the final registry lookup.
    expect(forgottenHosts.has(hostId)).toBe(false);
    status = "denied";
    pendingFinalRegistry.resolve(pairedRecord);
    await settle();

    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([]);
    expect(forgetCalls).toContain(hostId);
    expect(forgottenHosts.has(hostId)).toBe(true);
    expect(container.textContent).not.toContain("Live status is on");
    container.remove();
  });

  it("reports failure honestly and never announces Live status is on when native allowHost returns false or throws", async () => {
    for (const mode of ["returns-false", "throws"] as const) {
      const hostId = "11111111-1111-4111-8111-111111111111";
      const book = createPushRegistrationBook(memoryStorage());
      const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
      await livePrefs.set(hostId, { liveStatus: false });

      const forgottenHosts = new Set<string>([hostId]);
      const requests: Array<{ readonly method: string; readonly path: string }> = [];
      const transport: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: async ({ method, path }) => {
          requests.push({ method, path });
          if (path === "/api/remote/auth/push-token" && method === "GET") {
            return Response.json(CAN_SEND);
          }
          return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
        },
      };
      const permission = createNativeNotificationPermissionPort(
        {
          isSupported: () => true,
          isLiveStatusSupported: () => true,
          permissionStatus: async () => "granted",
          requestPermission: async () => "granted",
          devicePushToken: async () => "fcm-device-token-1",
          allowHost: async () => {
            if (mode === "throws") throw new Error("native prefs write failed");
            return false;
          },
          forgetHost: async (id) => {
            forgottenHosts.add(id);
            return true;
          },
        },
        { platform: "android" },
      );

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      const settle = async () => {
        for (let round = 0; round < 6; round += 1) {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
          });
        }
      };

      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(PushNotificationsPanel, {
              transport,
              permission,
              hostLabel: "Studio Mac",
              book,
              liveStatusPreferences: livePrefs,
              resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
            }),
          }),
        );
      });
      await settle();

      const toggle = container.querySelector<HTMLInputElement>('input[aria-label="Live status"]');
      expect(toggle).toBeInstanceOf(HTMLInputElement);
      await act(async () => {
        toggle?.click();
      });
      await settle();

      expect(container.textContent).not.toContain("Live status is on");
      expect(container.textContent).toContain("Could not change live status.");
      expect(
        requests.filter(
          (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
        ),
      ).toEqual([]);
      expect(forgottenHosts.has(hostId)).toBe(true);
      container.remove();
    }
  });

  it("reports failure honestly on Show thread names when native allowHost returns false on Android", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostId, { liveStatus: true, threadTitles: false });

    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path }) => {
        requests.push({ method, path });
        if (path === "/api/remote/auth/push-token" && method === "GET") {
          return Response.json(CAN_SEND);
        }
        return Response.json({ result: "registered", occurredAt: "2026-11-28T12:00:00.000Z" });
      },
    };
    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => "granted",
        requestPermission: async () => "granted",
        devicePushToken: async () => "fcm-device-token-1",
        allowHost: async () => false,
        forgetHost: async () => true,
      },
      { platform: "android" },
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    };

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PushNotificationsPanel, {
            transport,
            permission,
            hostLabel: "Studio Mac",
            book,
            liveStatusPreferences: livePrefs,
            resolveDeviceId: async () => "22222222-2222-4222-8222-222222222222",
          }),
        }),
      );
    });
    await settle();

    const toggle = container.querySelector<HTMLInputElement>(
      'input[aria-label="Show thread names"]',
    );
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      toggle?.click();
    });
    await settle();

    expect(container.textContent).not.toContain("will include thread and project names");
    expect(container.textContent).toContain("Could not change the setting.");
    expect(
      requests.filter(
        (req) => req.path === "/api/remote/auth/live-status-token" && req.method === "PUT",
      ),
    ).toEqual([]);
    container.remove();
  });
});
