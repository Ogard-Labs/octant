// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { NotificationsQuestion } from "./NotificationsQuestion";
import {
  createUnavailableNotificationPermissionPort,
  type MobileNotificationPermissionPort,
  type NotificationPermissionStatus,
} from "./notificationPermissionPort";
import { createPushRegistrationBook, type PushRegistrationBook } from "./pushRegistrationBook";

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

function newBook(): PushRegistrationBook {
  const stored = new Map<string, string>();
  return createPushRegistrationBook({
    getItem: async (key) => stored.get(key) ?? null,
    setItem: async (key, value) => void stored.set(key, value),
    deleteItem: async (key) => void stored.delete(key),
  });
}

/** Asks about the computers that just came here, and keeps who was asked to send. */
async function ask(options: {
  readonly push: Readonly<Record<string, unknown>>;
  /** What the person answers the phone when it asks. */
  readonly answer?: NotificationPermissionStatus;
  /** What the phone was told before. */
  readonly permission?: Partial<MobileNotificationPermissionPort>;
  readonly status?: NotificationPermissionStatus;
  readonly decisionsOnly?: boolean;
  readonly book?: PushRegistrationBook;
  /** A computer the person turned notifications off for. */
  readonly off?: string;
}) {
  const registered: string[] = [];
  const book = options.book ?? newBook();
  const transport = (hostId: string): MobileRemoteTransport => ({
    hostId,
    authenticatedFetch: async ({ method }) => {
      if (method === "GET") {
        const push = options.push[hostId];
        return typeof push === "function" ? await push() : Response.json(push);
      }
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
  const onDone = vi.fn();
  const request = vi.fn(async () => options.answer ?? ("granted" as const));
  const permission: MobileNotificationPermissionPort = {
    ...createUnavailableNotificationPermissionPort("ios"),
    available: true,
    getStatus: async () => options.status ?? "undetermined",
    request,
    getDevicePushToken: async () => "device-token",
    ...options.permission,
  };
  const render = (here: typeof computers) =>
    act(async () =>
      root?.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(NotificationsQuestion, {
            book,
            computers: here,
            decisionsOnly: options.decisionsOnly ?? false,
            note: "Paired with Studio Mac.",
            onDone,
            permission,
            preferences: {
              get: async (hostId) => ({
                hostId,
                threadTitles: false,
                ...(hostId === options.off ? { offWithNotifications: true } : {}),
              }),
            },
          }),
        }),
      ),
    );
  const show = async (here: typeof computers) => {
    await render(here);
    await settle();
  };
  await show(computers);
  const seen = (what: string) =>
    container.querySelector<HTMLElement>(`[data-testid="mobile-notifications-${what}"]`);
  const press = async (what: string) => {
    const found = seen(what);
    if (found === null) throw new Error(`No ${what}.`);
    await act(async () => found.click());
    await settle();
  };
  return { book, computers, container, onDone, press, registered, render, request, seen, show };
}
const BOTH = { [STUDIO]: CAN_SEND, [LAPTOP]: CAN_SEND };

it("turns notifications on for every computer that can send with one tap, and leads on", async () => {
  const { book, container, onDone, press, registered, request } = await ask({ push: BOTH });
  expect(container.textContent).toContain("Paired with Studio Mac.");
  expect(container.textContent).toContain("For Studio Mac, MacBook Pro.");
  // Nothing about the phone goes anywhere, and the phone asks nothing, before the tap.
  expect(registered).toEqual([]);
  expect(request).not.toHaveBeenCalled();
  await press("turn-on");
  expect(registered).toEqual([STUDIO, LAPTOP]);
  expect((await book.list()).map(({ hostId }) => hostId)).toEqual([STUDIO, LAPTOP]);
  expect(onDone).toHaveBeenCalledOnce();
});

it("remembers Not now for every computer that comes after, until the person turns them on", async () => {
  const first = await ask({ push: BOTH });
  await first.press("not-now");
  expect(first.onDone).toHaveBeenCalledOnce();
  expect(first.request).not.toHaveBeenCalled();
  expect(first.registered).toEqual([]);
  const { book } = first;
  await act(async () => root?.unmount());
  const again = await ask({ push: BOTH, book });
  expect(again.seen("question")).toBeNull();
  expect(again.onDone).toHaveBeenCalledOnce();
  await act(async () => root?.unmount());
  // Settings turned them on for one computer, so the next one is asked about again.
  await book.record({ hostId: STUDIO, deviceId: "device", tokenDigest: "a".repeat(64) });
  const later = await ask({ push: BOTH, book });
  expect(later.container.textContent).toContain("For MacBook Pro.");
});

it("promises no more than the focus lets through", async () => {
  const usual = await ask({ push: BOTH });
  expect(usual.container.textContent).toContain("when a thread finishes, fails or waits for you");
  await act(async () => root?.unmount());
  const decisions = await ask({ push: BOTH, decisionsOnly: true });
  expect(decisions.container.textContent).toContain("when a thread waits for your decision");
  expect(decisions.container.textContent).not.toContain("finishes");
});

it("says which service carries them, and that an old iPhone cannot show their text", async () => {
  const carried = { ...CAN_SEND, service: "https://connect.example.com" };
  const push = { [STUDIO]: carried, [LAPTOP]: carried };
  const usual = await ask({ push });
  expect(usual.container.textContent).toContain(
    "For Studio Mac, MacBook Pro.\nSent through connect.example.com. It can't read the text.\nYou can change",
  );
  await act(async () => root?.unmount());
  const old = await ask({ push, permission: { opensSealedText: false } });
  expect(old.container.textContent).toContain("This iPhone needs iOS 17 to show it");
});

it("names every service that will hear of the phone, with the computers it carries", async () => {
  const by = (host: string) => ({ ...CAN_SEND, service: `https://${host}` });
  const push = { [STUDIO]: by("connect.example.com"), [LAPTOP]: by("push.example.org") };
  const two = await ask({ push });
  expect(two.container.textContent).toContain(
    "For Studio Mac. Sent through connect.example.com. It can't read the text.\nFor MacBook Pro. Sent through push.example.org. It can't read the text.\nYou can change",
  );
  await act(async () => root?.unmount());
  // One of them sends by itself, which no service hears of.
  const own = await ask({ push: { ...push, [LAPTOP]: CAN_SEND } });
  expect(own.container.textContent).toContain("can't read the text.\nFor MacBook Pro.\nYou can");
});

it("asks only about computers that can send, and leads straight on when a yes would not work", async () => {
  const one = await ask({ push: { [STUDIO]: CAN_SEND, [LAPTOP]: CANNOT_SEND } });
  expect(one.container.textContent).not.toContain("MacBook Pro");
  await one.press("turn-on");
  expect(one.registered).toEqual([STUDIO]);
  for (const nothing of [
    { push: { [STUDIO]: CANNOT_SEND, [LAPTOP]: CANNOT_SEND } },
    { push: BOTH, permission: { available: false } },
    // The phone never asks again by itself after a no.
    { push: BOTH, status: "denied" as const },
    { push: { [STUDIO]: CAN_SEND, [LAPTOP]: CANNOT_SEND }, off: STUDIO },
  ]) {
    await act(async () => root?.unmount());
    const none = await ask(nothing);
    expect(none.seen("question")).toBeNull();
    expect(none.onDone).toHaveBeenCalledOnce();
  }
});

it("asks on Android though it answers no before it was ever asked", async () => {
  const { seen } = await ask({ push: BOTH, permission: { platform: "android" }, status: "denied" });
  expect(seen("turn-on")).not.toBeNull();
});

it("stops at the first computer when the phone itself says no, says so, and does not ask again", async () => {
  const { book, container, onDone, press, registered, request, seen } = await ask({
    answer: "denied",
    push: BOTH,
  });
  await press("turn-on");
  expect(registered).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("turned off for Octant in this phone's settings");
  expect(seen("turn-on")).toBeNull();
  expect(onDone).not.toHaveBeenCalled();
  await press("continue");
  expect(onDone).toHaveBeenCalledOnce();
  expect(await book.declined()).toBe(true);
});

it("asks a computer again that did not answer, and goes on without one that stays silent", async () => {
  vi.useFakeTimers();
  try {
    let asked = 0;
    const late = async () => {
      asked += 1;
      if (asked === 1) throw new Error("Not connected yet.");
      return Response.json(CAN_SEND);
    };
    const silent = () => new Promise<never>(() => undefined);
    const waiting = ask({ push: { [STUDIO]: late, [LAPTOP]: silent } });
    await vi.advanceTimersByTimeAsync(5_000);
    const { container, onDone, seen } = await waiting;
    expect(seen("checking")).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(container.textContent).toContain("For Studio Mac.");
    expect(onDone).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("waits for a computer that is still connecting, and not for ever", async () => {
  const here = await ask({ push: BOTH });
  const startAgain = async () => {
    await act(async () => root?.unmount());
    root = createRoot(here.container);
  };
  await startAgain();
  await here.show([]);
  expect(here.seen("checking")).not.toBeNull();
  await here.show(here.computers);
  expect(here.seen("question")).not.toBeNull();
  expect(here.onDone).not.toHaveBeenCalled();
  await startAgain();
  vi.useFakeTimers();
  try {
    await here.render([]);
    await act(async () => vi.advanceTimersByTimeAsync(11_000));
    expect(here.onDone).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
