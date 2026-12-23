// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { NotificationsOffer } from "./NotificationsOffer";
import {
  createUnavailableNotificationPermissionPort,
  type NotificationPermissionStatus,
} from "./notificationPermissionPort";
import { createPushRegistrationBook } from "./pushRegistrationBook";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const STUDIO = "11111111-1111-4111-8111-111111111111";
const LAPTOP = "22222222-2222-4222-8222-222222222222";
const CAN_SEND = { status: "available", platforms: { ios: true, android: true } };
const CANNOT_SEND = { status: "unavailable", reason: "off" };

let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

/** Offers notifications for the computers that just came here, and keeps who was asked to send. */
async function offer(options: {
  readonly push: Readonly<Record<string, unknown>>;
  readonly permission?: NotificationPermissionStatus;
  readonly available?: boolean;
  readonly decisionsOnly?: boolean;
}) {
  const registered: string[] = [];
  const stored = new Map<string, string>();
  const book = createPushRegistrationBook({
    getItem: async (key) => stored.get(key) ?? null,
    setItem: async (key, value) => void stored.set(key, value),
    deleteItem: async (key) => void stored.delete(key),
  });
  const transport = (hostId: string): MobileRemoteTransport => ({
    hostId,
    authenticatedFetch: async ({ method }) => {
      if (method === "GET") return Response.json(options.push[hostId]);
      registered.push(hostId);
      return Response.json({ result: "registered", occurredAt: "2026-12-22T12:00:00.000Z" });
    },
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const computers = [
    { hostId: STUDIO, label: "Studio Mac" },
    { hostId: LAPTOP, label: "MacBook Pro" },
  ].map((each) => ({
    ...each,
    transport: transport(each.hostId),
    deviceId: async () => "33333333-3333-4333-8333-333333333333",
  }));
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(NotificationsOffer, {
          book,
          computers,
          decisionsOnly: options.decisionsOnly ?? false,
          permission: {
            ...createUnavailableNotificationPermissionPort("ios"),
            available: options.available ?? true,
            getStatus: async () => "undetermined" as const,
            request: async () => options.permission ?? ("granted" as const),
            getDevicePushToken: async () => "device-token",
          },
        }),
      }),
    ),
  );
  await settle();
  const turnOn = async () => {
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-notifications-turn-on"]')?.click(),
    );
    await settle();
  };
  return { book, container, registered, turnOn };
}

it("turns notifications on for every computer that can send, with one tap", async () => {
  const { book, container, registered, turnOn } = await offer({
    push: { [STUDIO]: CAN_SEND, [LAPTOP]: CAN_SEND },
  });
  expect(registered).toEqual([]);
  await turnOn();
  expect(registered).toEqual([STUDIO, LAPTOP]);
  expect((await book.list()).map(({ hostId }) => hostId)).toEqual([STUDIO, LAPTOP]);
  expect(container.textContent).toContain("On for Studio Mac, MacBook Pro");
});

it("promises no more than the focus lets through", async () => {
  const push = { [STUDIO]: CAN_SEND, [LAPTOP]: CAN_SEND };
  const usual = await offer({ push });
  expect(usual.container.textContent).toContain("when a thread finishes, fails or waits for you");
  await act(async () => root?.unmount());
  const decisions = await offer({ push, decisionsOnly: true });
  expect(decisions.container.textContent).toContain("when a thread waits for your decision");
  expect(decisions.container.textContent).not.toContain("finishes");
});

it("leaves out a computer that cannot send, and offers nothing when none can", async () => {
  const one = await offer({ push: { [STUDIO]: CAN_SEND, [LAPTOP]: CANNOT_SEND } });
  await one.turnOn();
  expect(one.registered).toEqual([STUDIO]);
  expect(one.container.textContent).toContain("On for Studio Mac");
  expect(one.container.textContent).not.toContain("MacBook Pro");
  await act(async () => root?.unmount());
  const none = await offer({ push: { [STUDIO]: CANNOT_SEND, [LAPTOP]: CANNOT_SEND } });
  expect(none.container.textContent).toBe("");
  await act(async () => root?.unmount());
  const cannotReceive = await offer({
    available: false,
    push: { [STUDIO]: CAN_SEND, [LAPTOP]: CAN_SEND },
  });
  expect(cannotReceive.container.textContent).toBe("");
});

it("stops at the first computer when the phone itself says no, and says so", async () => {
  const { container, registered, turnOn } = await offer({
    permission: "denied",
    push: { [STUDIO]: CAN_SEND, [LAPTOP]: CAN_SEND },
  });
  await turnOn();
  expect(registered).toEqual([]);
  expect(container.textContent).toContain("turned off for Octant in this phone's settings");
  expect(container.querySelector('[data-testid="mobile-notifications-turn-on"]')).not.toBeNull();
});
