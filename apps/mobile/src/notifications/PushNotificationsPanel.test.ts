// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { PushNotificationsPanel } from "./PushNotificationsPanel";
import { createLiveStatusPreferencesStore } from "./liveStatusPreferences";
import { createUnavailableNotificationPermissionPort } from "./notificationPermissionPort";
import { createPushRegistrationBook } from "./pushRegistrationBook";
import { useLiveStatusSync } from "./useLiveStatusSync";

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
    expect(container.querySelector('[data-testid="mobile-push-kind-approval"]')).toBeNull();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="mobile-push-settings"]')?.click();
    });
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
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).toContain('"hosts":[]');
    await act(async () => {
      root.render(createElement(Harness));
    });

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
    await act(async () => {
      root.render(createElement(Harness, { ready: false }));
    });
    expect(writeWidgetSnapshot.mock.calls.at(-1)?.[0]).toContain('"hosts":[]');
    expect(endLiveStatus).not.toHaveBeenCalled();
    await act(async () => {
      await livePrefs.set(hostId, { threadTitles: false });
    });
    expect(endLiveStatus).toHaveBeenCalledWith(hostId);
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

    const completionToggle = container.querySelector('input[aria-label="Thread completed"]');
    expect(completionToggle).toBeInstanceOf(HTMLInputElement);
    expect((completionToggle as HTMLInputElement).checked).toBe(true);
    expect(container.querySelector('input[aria-label="Approval needed"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(container.querySelector('input[aria-label="Waiting for you"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(container.querySelector('input[aria-label="Thread failed"]')).toBeInstanceOf(
      HTMLInputElement,
    );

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
});
