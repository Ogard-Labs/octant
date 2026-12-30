// @vitest-environment jsdom
import { act, createElement, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
  type MobileHostRegistry,
} from "../hosts/HostRegistry";
import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { LIVE_STATUS_LIMITS } from "@octant/domain/push-notification-policy";
import { createLiveStatusPreferencesStore } from "./liveStatusPreferences";
import { liveStatusStarts } from "./liveStatusStarts";
import {
  allowAndroidLiveStatusHost,
  enablePhoneNotifications,
  forgetPhoneNotificationsForHost,
} from "./enablePhoneNotifications";
import {
  createUnavailableNotificationPermissionPort,
  type LiveStatusPushTokenEvent,
  type MobileNotificationPermissionPort,
  type NotificationPermissionStatus,
} from "./notificationPermissionPort";
import { createNativeNotificationPermissionPort } from "./octantPushModule";
import { createPushRegistrationBook, type PushRegistrationBook } from "./pushRegistrationBook";
import { useLiveStatusSync } from "./useLiveStatusSync";
import { usePhoneNotificationRotation } from "./usePhoneNotificationRotation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => vi.importActual("react-native-web"));

const hostId = "11111111-1111-4111-8111-111111111111";
const occurredAt = "2026-11-28T12:00:00.000Z";
const LIVE_STATUS_PATH = "/api/remote/auth/live-status-token";
const CAN_SEND = { status: "available", platforms: { ios: true, android: true } };
const CANNOT_SEND = { status: "unavailable", reason: "off" };

const roots: Root[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  liveStatusStarts.set(hostId, undefined);
  vi.restoreAllMocks();
});

/** Lets each answer land and the hook act on it, a few times over. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(5);
      else await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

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

/** One connection to a computer, and everything the phone asked over it. */
function connection(computer: {
  /** Its answer about phone notifications, or that it is out of reach. */
  push: unknown;
  /** Who it says starts the card; an older computer says nothing. */
  delivery?: "starts" | "updates" | "none";
  /** Whether it takes a clear of the live status registration. */
  clears?: boolean;
  clearError?: number;
  /** It follows no live status for this phone and refuses the registration. */
  refuses?: boolean;
  /** It answers a registration only once `answer` is called. */
  holds?: boolean;
}) {
  const asked: string[] = [];
  const registrations: unknown[] = [];
  const held: Array<() => void> = [];
  const transport: MobileRemoteTransport = {
    hostId,
    authenticatedFetch: async ({ method, path, body }) => {
      asked.push(`${method} ${path}`);
      if (method === "GET") {
        if (computer.push === "out of reach") throw new Error("out of reach");
        return Response.json(computer.push);
      }
      if (path !== LIVE_STATUS_PATH) return new Response(null, { status: 404 });
      if (method === "DELETE") {
        if (computer.clearError) return new Response(null, { status: computer.clearError });
        return computer.clears === false
          ? new Response(null, { status: 503 })
          : Response.json({ result: "cleared", occurredAt });
      }
      registrations.push(JSON.parse(String(body)));
      if (computer.refuses === true) return new Response(null, { status: 403 });
      if (computer.holds === true) await new Promise<void>((resolve) => held.push(resolve));
      return Response.json({
        result: "registered",
        occurredAt,
        ...(computer.delivery === undefined ? {} : { delivery: computer.delivery }),
      });
    },
  };
  const count = (request: string) => asked.filter((entry) => entry === request).length;
  return {
    transport,
    registrations,
    statusReads: () => count("GET /api/remote/auth/push-token"),
    clears: () => count(`DELETE ${LIVE_STATUS_PATH}`),
    /** Lets every registration it held be answered. */
    answer: () => {
      for (const resolve of held.splice(0)) resolve();
    },
  };
}

function phone(
  platform: "ios" | "android",
  options: {
    readonly notifications?: NotificationPermissionStatus;
    /** The token a computer starts the Live Activity with; absent on a phone that has none. */
    readonly startToken?: string;
    /** The push token of a card the phone still shows from earlier. */
    readonly ownCard?: string;
    readonly hostsWritten?: () => boolean;
    readonly namesWritten?: () => boolean;
    /** Whether the system shows a card for the state it is given; it does unless told otherwise. */
    readonly draws?: (counts: { readonly working: number; readonly needsYou: number }) => boolean;
  } = {},
) {
  const updateLiveStatus = vi.fn(
    async (_hostId: string, payload: string) => options.draws?.(JSON.parse(payload).counts) ?? true,
  );
  const endLiveStatus = vi.fn(async (_hostId: string) => {});
  const removeWidgetHost = vi.fn(async (_hostId: string) => {});
  const writeWidgetSnapshot = vi.fn(async (_snapshot: string) => true);
  const setLiveStatusHosts = vi.fn(
    async (_hostIds: ReadonlyArray<string>) => options.hostsWritten?.() ?? true,
  );
  const setComputerNames = vi.fn(
    async (_names: Readonly<Record<string, string>>) => options.namesWritten?.() ?? true,
  );
  const events: {
    activityToken: ((event: LiveStatusPushTokenEvent) => void) | undefined;
    startToken: ((token: string) => void) | undefined;
  } = { activityToken: undefined, startToken: undefined };
  const permission: MobileNotificationPermissionPort = {
    ...createUnavailableNotificationPermissionPort(platform),
    available: true,
    liveStatusSupported: true,
    liveStatusStartSupported: options.startToken !== undefined,
    getStatus: async () => options.notifications ?? "granted",
    getDevicePushToken: async () => "device-token-1",
    updateLiveStatus,
    endLiveStatus,
    removeWidgetHost,
    writeWidgetSnapshot,
    setLiveStatusHosts,
    setComputerNames,
    subscribeLiveStatusPushToken(listener) {
      events.activityToken = listener;
      return () => {
        events.activityToken = undefined;
      };
    },
    ...(options.startToken === undefined
      ? {}
      : {
          getLiveStatusStartToken: async () => options.startToken,
          subscribeLiveStatusStartToken(listener: (token: string) => void) {
            events.startToken = listener;
            return () => {
              events.startToken = undefined;
            };
          },
          getLiveStatusActivityTokens: async () => {
            const tokens = new Map<string, string>();
            if (options.ownCard !== undefined) tokens.set(hostId, options.ownCard);
            return tokens;
          },
        }),
  };
  return {
    permission,
    updateLiveStatus,
    endLiveStatus,
    setLiveStatusHosts,
    setComputerNames,
    writeWidgetSnapshot,
    events,
  };
}

const working: ReadonlyArray<MobileInboxRow> = [
  {
    hostId,
    mode: "code",
    threadId: "one",
    title: "Private thread",
    status: "running",
    freshness: occurredAt,
  },
];

/** The computer's one thread in another state. */
const thread = (state: Partial<MobileInboxRow>): ReadonlyArray<MobileInboxRow> => [
  { ...working[0]!, ...state },
];
const finished = thread({ status: "ready", unread: true });
const failedRun = thread({ status: "failed" });
const waiting = thread({ status: "needs-input" });

interface Shown {
  readonly transport: MobileRemoteTransport;
  readonly health?: MobileHostHealthKind;
  /** The computer's threads; one at work unless given. */
  readonly rows?: ReadonlyArray<MobileInboxRow>;
  /** The paired computers; the one computer unless given. */
  readonly hosts?: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
  /** Whether the list kept from the last run has been read; it has unless given. */
  readonly keptListRead?: boolean;
  /** Whether the computer has given its list over this connection; it has unless given. */
  readonly listed?: boolean;
}

/** Runs the hook for one paired computer with one thread at work. */
async function open(
  permission: MobileNotificationPermissionPort,
  first: Shown,
  preferences = createLiveStatusPreferencesStore(memoryStorage()),
  registrations?: PushRegistrationBook,
) {
  function Harness(props: Shown) {
    useLiveStatusSync({
      enabled: true,
      hosts: props.hosts ?? [{ hostId, label: "Studio Mac" }],
      hostsLoaded: true,
      widgetFocus: undefined,
      currentLists: new Map(
        props.listed === false ? [] : [[props.transport, Date.parse(occurredAt)]],
      ),
      keptListRead: props.keptListRead ?? true,
      health: [
        {
          hostId,
          origin: "https://host.example",
          label: "Studio Mac",
          kind: props.health ?? "ready",
        },
      ],
      rows: props.rows ?? working,
      projectName: () => undefined,
      transportForHost: (id) => (id === hostId ? props.transport : undefined),
      permission,
      preferences,
      registrations,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  const show = async (shown: Shown) => {
    await act(async () => {
      root.render(createElement(Harness, shown));
    });
    await settle();
  };
  await show(first);
  return { show, preferences };
}

async function openFollowing(
  permission: MobileNotificationPermissionPort,
  first: Shown,
  registrations?: PushRegistrationBook,
) {
  const preferences = createLiveStatusPreferencesStore(memoryStorage());
  await preferences.set(hostId, { liveStatus: true });
  return open(permission, first, preferences, registrations);
}

describe("live status with no choice made", () => {
  it.each(["ios", "android"] as const)(
    "keeps %s off across pairing, notifications and token changes",
    async (platform) => {
      const computer = connection({ push: CAN_SEND, delivery: "starts" });
      const device = phone(platform, { startToken: "start-token-1", ownCard: "old-card" });
      const getDevicePushToken = vi.fn(device.permission.getDevicePushToken);
      const book = createPushRegistrationBook(memoryStorage());
      const { show, preferences } = await open(
        { ...device.permission, getDevicePushToken },
        computer,
        undefined,
        book,
      );
      await act(async () => {
        await book.record({ hostId, deviceId: "device", tokenDigest: "digest" });
        await preferences.set(hostId, { threadTitles: true });
        device.events.activityToken?.({ hostId, token: "late" });
        device.events.startToken?.("new-start");
      });
      await show(computer);
      expect(device.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
      expect(device.updateLiveStatus).not.toHaveBeenCalled();
      expect(getDevicePushToken).not.toHaveBeenCalled();
      expect(computer.statusReads()).toBe(0);
      expect(computer.registrations).toEqual([]);
      expect(computer.clears()).toBe(1);
      const again = connection({ push: CAN_SEND });
      await show(again);
      expect(again.clears()).toBe(1);
      expect(again.registrations).toEqual([]);
      await act(async () => {
        await preferences.set(hostId, { liveStatus: true });
      });
      await settle();
      expect(again.registrations).toHaveLength(1);
      expect(device.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
    },
  );

  it("suspends a saved yes while preferences cannot be read and checks again on foreground", async () => {
    const iphone = phone("ios", { startToken: "start" });
    const computer = connection({ push: CAN_SEND });
    const { preferences } = await openFollowing(iphone.permission, computer);
    const list = vi.spyOn(preferences, "list").mockRejectedValueOnce(new Error("locked"));
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    expect(list).toHaveBeenCalled();
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
    expect(computer.clears()).toBe(1);
    const count = computer.registrations.length;
    await act(async () => {
      iphone.events.activityToken?.({ hostId, token: "late" });
    });
    expect(computer.registrations).toHaveLength(count);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
    expect(computer.registrations).toHaveLength(count + 1);
  });

  it("starts no local iPhone card without a choice even when the computer cannot send", async () => {
    const iphone = phone("ios");
    await open(iphone.permission, connection({ push: CANNOT_SEND }));
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
  });
});

describe("live status the person turned on", () => {
  it("is followed where the computer can send to this phone", async () => {
    const computer = connection({ push: CAN_SEND });
    const android = phone("android");

    await openFollowing(android.permission, computer);

    expect(computer.statusReads()).toBe(1);
    expect(computer.registrations).toEqual([
      { version: 1, platform: "android", activityToken: "device-token-1", threadTitles: false },
    ]);
    expect(computer.clears()).toBe(0);
    expect(android.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    expect(android.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
  });

  it("is not followed where the computer cannot send, and the computer is told so once a connection", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const android = phone("android");

    const { show } = await openFollowing(android.permission, computer);
    await show(computer);

    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();
    expect(android.endLiveStatus).not.toHaveBeenCalled();
    // A registration the computer kept from earlier would go on sending.
    expect(computer.clears()).toBe(1);
    // The saved choice survives loss of delivery capability.
    expect(android.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);

    const reconnected = connection({ push: CANNOT_SEND });
    await show(reconnected);
    expect(reconnected.clears()).toBe(1);
    expect(computer.clears()).toBe(1);
  });

  it("keeps a saved local iPhone card without push capability and never shares a token", async () => {
    const computer = connection({ push: CAN_SEND });
    const iphone = phone("ios");
    await openFollowing({ ...iphone.permission, available: false }, computer);
    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    await act(async () => {
      iphone.events.activityToken?.({ hostId, token: "local" });
    });
    expect(computer.statusReads()).toBe(0);
    expect(computer.registrations).toEqual([]);
  });

  it("is drawn by the iPhone itself where the computer cannot send, and nothing is registered", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show, preferences } = await openFollowing(iphone.permission, computer);

    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    act(() => iphone.events.activityToken?.({ hostId, token: "card-token-1" }));
    await show(computer);
    expect(computer.registrations).toEqual([]);
    // One it kept from when it could send would start a second card.
    expect(computer.clears()).toBe(1);

    await act(async () => {
      await preferences.set(hostId, { liveStatus: false });
    });
    await settle();
    expect(iphone.endLiveStatus).toHaveBeenCalledWith(hostId);
  });

  it("is handed to the computer once it can send", async () => {
    const iphone = phone("ios", { startToken: "start-token-1" });
    const { show } = await openFollowing(iphone.permission, connection({ push: CANNOT_SEND }));
    expect(iphone.updateLiveStatus).toHaveBeenCalled();

    const sends = connection({ push: CAN_SEND, delivery: "starts" });
    await show(sends);

    expect(sends.registrations).toHaveLength(1);
    const drawn = iphone.updateLiveStatus.mock.calls.length;
    await show({ ...sends, rows: waiting });
    expect(iphone.updateLiveStatus).toHaveBeenCalledTimes(drawn);
  });

  it("is not followed on an iPhone that shows no Live Activity and hears nothing from the computer", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios");

    await openFollowing({ ...iphone.permission, liveStatusSupported: false }, computer);

    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
    expect(computer.registrations).toEqual([]);
  });

  it("respects Android notification permission even with a saved on choice or a cached token", async () => {
    const computer = connection({ push: CAN_SEND });
    const android = phone("android");
    const getStatus = vi.fn(async (): Promise<"denied" | "granted"> => "denied");
    const getDevicePushToken = vi.fn(android.permission.getDevicePushToken);
    const { preferences } = await open(
      { ...android.permission, getStatus, getDevicePushToken },
      computer,
    );

    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();
    expect(computer.clears()).toBe(1);

    await act(async () => {
      await preferences.set(hostId, { liveStatus: true });
    });
    await settle();

    expect(getDevicePushToken).not.toHaveBeenCalled();
    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();

    const reopen = async () => {
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await settle();
    };
    getStatus.mockResolvedValue("granted");
    await reopen();
    expect(computer.registrations).toEqual([
      { version: 1, platform: "android", activityToken: "device-token-1", threadTitles: false },
    ]);
    expect(android.updateLiveStatus).toHaveBeenCalled();

    getDevicePushToken.mockClear();
    getStatus.mockResolvedValue("denied");
    await reopen();
    await act(async () => {
      await preferences.set(hostId, { threadTitles: true });
    });
    await settle();
    expect(getDevicePushToken).not.toHaveBeenCalled();
    expect(computer.registrations).toHaveLength(1);
    expect(computer.clears()).toBe(2);
    expect(android.endLiveStatus).toHaveBeenCalledWith(hostId);
  });

  it("starts nothing and clears nothing while the computer is out of reach, and asks again later", async () => {
    const answers = { push: "out of reach" as unknown };
    const computer = connection(answers);
    const android = phone("android");
    const clock = vi.spyOn(Date, "now");
    const startedAt = Date.parse(occurredAt);
    clock.mockReturnValue(startedAt);

    const { show } = await openFollowing(android.permission, computer);
    await show(computer);

    expect(computer.statusReads()).toBe(1);
    expect(computer.registrations).toEqual([]);
    expect(computer.clears()).toBe(0);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();

    answers.push = CAN_SEND;
    clock.mockReturnValue(startedAt + 29_999);
    await show(computer);
    expect(computer.statusReads()).toBe(1);

    clock.mockReturnValue(startedAt + 30_000);
    await show(computer);
    expect(computer.statusReads()).toBe(2);
    expect(computer.registrations).toHaveLength(1);
    expect(android.updateLiveStatus).toHaveBeenCalled();
  });

  it("asks the computer again when the app comes forward", async () => {
    const answers = { push: CANNOT_SEND as unknown };
    const computer = connection(answers);
    const android = phone("android");

    await openFollowing(android.permission, computer);
    expect(computer.statusReads()).toBe(1);
    expect(computer.registrations).toEqual([]);

    answers.push = CAN_SEND;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expect(computer.statusReads()).toBe(2);
    expect(computer.registrations).toHaveLength(1);
    expect(android.updateLiveStatus).toHaveBeenCalled();
  });
});

describe("live status the person turned off", () => {
  it("is not followed whatever the computer can send: no card, off the followed list, and the computer is told", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: false });
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await open(iphone.permission, computer, preferences);
    await show(computer);

    // The choice answers it; the computer is not asked what it can send.
    expect(computer.statusReads()).toBe(0);
    expect(computer.registrations).toEqual([]);
    expect(computer.clears()).toBe(1);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
    expect(liveStatusStarts.get(hostId)).toBeUndefined();
  });

  it.each([403, 404, 405])(
    "does not keep retrying a refused or unsupported clear (%i)",
    async (clearError) => {
      const computer = connection({ push: CAN_SEND, clearError });
      vi.useFakeTimers();
      try {
        await open(phone("ios").permission, computer);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(90_000);
        });
        expect(computer.clears()).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("tells the computer again after a clear it did not take, once the wait is over", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: false });
    const answers = { push: CAN_SEND as unknown, clears: false };
    const computer = connection(answers);
    const android = phone("android");
    vi.useFakeTimers();
    const { show } = await open(android.permission, computer, preferences);
    expect(computer.clears()).toBe(1);
    answers.clears = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    vi.useRealTimers();
    expect(computer.clears()).toBe(2);
    await show(computer);
    expect(computer.clears()).toBe(2);
  });
});

describe("an iPhone a computer can start the Live Activity on", () => {
  it("hands the computer its start token and draws no card of its own", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { preferences } = await openFollowing(iphone.permission, computer);

    expect(computer.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
    expect(liveStatusStarts.get(hostId)).toBe("starts");
    expect(iphone.setLiveStatusHosts).toHaveBeenCalledTimes(1);
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);

    // The system gives a new token: the computer is told once.
    await act(async () => {
      iphone.events.startToken?.("start-token-2");
    });
    await settle();
    // "Show thread names" reaches the computer with the same token.
    await act(async () => {
      await preferences.set(hostId, { threadTitles: true });
    });
    await settle();

    expect(computer.registrations.slice(1)).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-2", threadTitles: false },
      { version: 1, platform: "ios", pushToStartToken: "start-token-2", threadTitles: true },
    ]);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
    expect(computer.statusReads()).toBe(1);
  });

  it("keeps its token from a computer that sends through a service until notifications are on", async () => {
    const service = "https://connect.example.com";
    const computer = {
      push: { ...CAN_SEND, service, liveStatus: false } as unknown,
      delivery: "starts" as const,
    };
    const reached = connection(computer);
    const iphone = phone("ios", { startToken: "start-token-1" });
    const book = createPushRegistrationBook(memoryStorage());
    const record = { hostId, deviceId: "device-1", tokenDigest: "digest" };

    await openFollowing(iphone.permission, reached, book);
    // The phone draws its own card meanwhile, which nobody else hears of.
    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    expect(reached.registrations).toEqual([]);

    // The person taps Turn on: the computer now follows, and is asked at once.
    computer.push = { ...CAN_SEND, service };
    await act(async () => book.record(record));
    await settle();
    expect(reached.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(liveStatusStarts.get(hostId)).toBe("starts");

    // A rotated token is no new yes, so nothing is asked again for it.
    const reads = reached.statusReads();
    await act(async () => book.record({ ...record, tokenDigest: "digest-2" }));
    await settle();
    expect(reached.statusReads()).toBe(reads);
    expect(reached.registrations).toHaveLength(1);
  });

  it("reports the card it still shows from earlier, so the computer goes on updating that one", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "updates" });
    const iphone = phone("ios", { startToken: "start-token-1", ownCard: "activity-token-0" });

    await openFollowing(iphone.permission, computer);

    expect(computer.registrations).toEqual([
      {
        version: 1,
        platform: "ios",
        activityToken: "activity-token-0",
        pushToStartToken: "start-token-1",
        threadTitles: false,
      },
    ]);
    expect(liveStatusStarts.get(hostId)).toBe("updates");
    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
  });

  it.each([
    { what: "only updates the card", delivery: "updates" as const },
    { what: "declines delivery when registering", delivery: "none" as const },
    { what: "predates the answer", delivery: undefined },
  ])("draws its own card for a computer that $what", async ({ delivery }) => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    // Turned on by the person, so it is followed whatever the computer can send.
    await preferences.set(hostId, { liveStatus: true });
    const computer = connection({
      push: CAN_SEND,
      ...(delivery === undefined ? {} : { delivery }),
    });
    const iphone = phone("ios", { startToken: "start-token-1" });

    await open(iphone.permission, computer, preferences);

    expect(computer.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    expect(liveStatusStarts.get(hostId)).toBe(delivery);

    // The card's own token goes to the computer beside the start token.
    await act(async () => {
      iphone.events.activityToken?.({ hostId, token: "activity-token-1" });
    });
    await settle();

    expect(computer.registrations.slice(1)).toEqual([
      {
        version: 1,
        platform: "ios",
        activityToken: "activity-token-1",
        pushToStartToken: "start-token-1",
        threadTitles: false,
      },
    ]);
  });

  it("writes the followed computers again after a write that failed", async () => {
    let written = false;
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1", hostsWritten: () => written });

    const { show } = await openFollowing(iphone.permission, computer);
    const failed = iphone.setLiveStatusHosts.mock.calls.length;
    expect(failed).toBeGreaterThan(0);
    expect(computer.registrations).toEqual([]);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();

    written = true;
    await show(computer);
    expect(iphone.setLiveStatusHosts.mock.calls.length).toBe(failed + 1);
    await show(computer);
    expect(iphone.setLiveStatusHosts.mock.calls.length).toBe(failed + 1);
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
  });

  it("keeps the names computers are known by for the system side, and drops one that went", async () => {
    const laptop = "22222222-2222-4222-8222-222222222222";
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    let written = false;
    const iphone = phone("ios", { startToken: "start-token-1", namesWritten: () => written });
    const both = [
      { hostId, label: "Studio\u202E Mac" },
      { hostId: laptop, label: "Laptop" },
    ];

    const { show } = await openFollowing(iphone.permission, { ...computer, hosts: both });
    // A name goes on the card as a card shows it, without what could reorder it.
    expect(iphone.setComputerNames).toHaveBeenLastCalledWith({
      [hostId]: "Studio Mac",
      [laptop]: "Laptop",
    });

    // Written again after a write that failed, and then only when it changes.
    written = true;
    await show({ ...computer, hosts: both });
    const writes = iphone.setComputerNames.mock.calls.length;
    await show({ ...computer, hosts: both });
    expect(iphone.setComputerNames).toHaveBeenCalledTimes(writes);

    await show({ ...computer, hosts: [{ hostId, label: "Desk" }] });
    expect(iphone.setComputerNames).toHaveBeenCalledTimes(writes + 1);
    expect(iphone.setComputerNames).toHaveBeenLastCalledWith({ [hostId]: "Desk" });

    await show({ ...computer, health: "unauthorized" });
    expect(iphone.setComputerNames).toHaveBeenLastCalledWith({});
  });

  it("takes a computer that signed this phone out off the followed list and forgets its choices", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true, threadTitles: true });
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await open(iphone.permission, computer, preferences);
    expect(liveStatusStarts.get(hostId)).toBe("starts");

    await show({ ...computer, health: "unauthorized" });

    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
    expect(iphone.endLiveStatus).toHaveBeenCalledWith(hostId);
    expect(liveStatusStarts.get(hostId)).toBeUndefined();
    await expect(preferences.get(hostId)).resolves.toEqual({ hostId, threadTitles: false });
  });

  it("keeps the person's off for a computer that signed this phone out, so it stays off when the pairing returns", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: false, threadTitles: true });
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await open(iphone.permission, computer, preferences);
    await show({ ...computer, health: "unauthorized" });

    // Its thread name consent goes with the pairing; the off stays.
    await expect(preferences.get(hostId)).resolves.toEqual({
      hostId,
      liveStatus: false,
      threadTitles: false,
    });

    const paired = connection({ push: CAN_SEND, delivery: "starts" });
    await show(paired);

    expect(paired.statusReads()).toBe(0);
    expect(paired.registrations).toEqual([]);
    expect(paired.clears()).toBe(1);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
  });

  it("registers again with a computer that was removed and paired again", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await openFollowing(iphone.permission, computer);
    expect(computer.registrations).toHaveLength(1);

    await show({ ...computer, hosts: [] });
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);
    expect(liveStatusStarts.get(hostId)).toBeUndefined();

    const paired = connection({ push: CAN_SEND, delivery: "starts" });
    await show(paired);

    expect(paired.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(liveStatusStarts.get(hostId)).toBe("starts");
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
  });

  it("draws no card for a computer paired again until it answers anew, whatever it answered before", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "updates" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await openFollowing(iphone.permission, computer);
    // It could only update the card, so the phone drew one.
    expect(iphone.updateLiveStatus).toHaveBeenCalled();

    await show({ ...computer, hosts: [] });
    iphone.updateLiveStatus.mockClear();
    const paired = connection({ push: CAN_SEND, delivery: "starts", holds: true });
    await show(paired);

    expect(paired.registrations).toHaveLength(1);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();

    paired.answer();
    await settle();
    expect(liveStatusStarts.get(hostId)).toBe("starts");
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();
  });

  it("keeps the card of a computer in reach when names are hidden: the computer redraws it without them", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true, threadTitles: true });
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    await open(iphone.permission, computer, preferences);
    await act(async () => {
      await preferences.set(hostId, { threadTitles: false });
    });
    await settle();

    expect(computer.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: true },
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(iphone.setLiveStatusHosts).not.toHaveBeenCalledWith([]);
    expect(iphone.endLiveStatus).not.toHaveBeenCalled();
  });

  it("ends the cards of a computer out of reach when names are hidden from it, until it hears", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true, threadTitles: true });
    const answers = { push: CAN_SEND as unknown, delivery: "starts" as const, holds: false };
    const computer = connection(answers);
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await open(iphone.permission, computer, preferences);
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);

    // Out of reach, its card may go on showing the names: the system side
    // stops following it, which ends that card and any it starts.
    answers.holds = true;
    await show({ ...computer, health: "unavailable" });
    await act(async () => {
      await preferences.set(hostId, { threadTitles: false });
    });
    await settle();
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([]);

    // Once it answers a registration without them, it is followed again.
    computer.answer();
    await settle();
    expect(computer.registrations.slice(1)).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(iphone.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);
  });
});

describe("a card the phone draws itself", () => {
  const countsOf = (call: readonly [string, string] | undefined) =>
    call === undefined ? undefined : JSON.parse(call[1]).counts;

  it("starts for running or waiting work, never for a finished or failed run alone", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "updates" });
    const android = phone("android");

    const { show } = await openFollowing(android.permission, { ...computer, rows: failedRun });
    // The work rested long ago, so a card left from before the app closed goes.
    expect(android.endLiveStatus).toHaveBeenCalledExactlyOnceWith(hostId);
    android.endLiveStatus.mockClear();
    await show({ ...computer, rows: finished });
    await show({ ...computer, rows: [] });
    // It is followed and registered; there is only nothing to watch yet.
    expect(computer.registrations).toHaveLength(1);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();

    await show({ ...computer, rows: waiting });
    expect(countsOf(android.updateLiveStatus.mock.calls.at(-1))).toMatchObject({ needsYou: 1 });
    // Once it is there, the card goes on to say how the work ended.
    await show({ ...computer, rows: failedRun });
    expect(countsOf(android.updateLiveStatus.mock.calls.at(-1))).toMatchObject({
      needsYou: 0,
      failed: 1,
    });
    expect(android.endLiveStatus).not.toHaveBeenCalled();
  });

  it("ends 15 minutes after the work rested, as the computer does, and is not drawn again for it", async () => {
    const clock = vi.spyOn(Date, "now");
    const startedAt = Date.parse(occurredAt);
    clock.mockReturnValue(startedAt);
    const computer = connection({ push: CAN_SEND, delivery: "none" });
    const iphone = phone("ios");

    const { show } = await openFollowing(iphone.permission, computer);
    expect(iphone.updateLiveStatus).toHaveBeenCalled();

    // The work finishes a minute in. The card says so and stays for its quiet time.
    clock.mockReturnValue(startedAt + 60_000);
    await show({ ...computer, rows: finished });
    clock.mockReturnValue(startedAt + LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    expect(countsOf(iphone.updateLiveStatus.mock.calls.at(-1))).toMatchObject({
      working: 0,
      done: 1,
    });
    expect(iphone.endLiveStatus).not.toHaveBeenCalled();

    clock.mockReturnValue(startedAt + 60_000 + LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    expect(iphone.endLiveStatus).toHaveBeenCalledExactlyOnceWith(hostId);

    // Nothing brings it back while the work stays rested.
    const drawn = iphone.updateLiveStatus.mock.calls.length;
    clock.mockReturnValue(startedAt + 2 * LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    await show({ ...computer, rows: failedRun });
    expect(iphone.updateLiveStatus).toHaveBeenCalledTimes(drawn);
    expect(iphone.endLiveStatus).toHaveBeenCalledOnce();

    // Work that returns starts a card again, with a quiet time of its own.
    await show(computer);
    expect(iphone.updateLiveStatus.mock.calls.length).toBeGreaterThan(drawn);
    await show({ ...computer, rows: finished });
    expect(iphone.endLiveStatus).toHaveBeenCalledOnce();
  });

  it("brings a card left from before the app closed up to date once, and ends it when its quiet time is up", async () => {
    const clock = vi.spyOn(Date, "now");
    const rested = Date.parse(occurredAt);
    clock.mockReturnValue(rested + 60_000);
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios");

    const { show } = await openFollowing(iphone.permission, { ...computer, rows: finished });
    expect(countsOf(iphone.updateLiveStatus.mock.calls.at(-1))).toMatchObject({
      working: 0,
      done: 1,
    });
    clock.mockReturnValue(rested + LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    expect(iphone.endLiveStatus).toHaveBeenCalledExactlyOnceWith(hostId);

    // With no card left, the phone looks for one once.
    const none = phone("ios", { draws: ({ working: run, needsYou }) => run + needsYou > 0 });
    clock.mockReturnValue(rested + 60_000);
    const later = await openFollowing(none.permission, { ...computer, rows: finished });
    await later.show({ ...computer, rows: failedRun });
    await later.show({ ...computer, rows: finished });
    expect(none.updateLiveStatus).toHaveBeenCalledOnce();
  });

  it("keeps the card while work returns inside its quiet time", async () => {
    const clock = vi.spyOn(Date, "now");
    const startedAt = Date.parse(occurredAt);
    clock.mockReturnValue(startedAt);
    const computer = connection({ push: CAN_SEND, delivery: "updates" });
    const android = phone("android");

    const { show } = await openFollowing(android.permission, computer);
    await show({ ...computer, rows: finished });
    clock.mockReturnValue(startedAt + LIVE_STATUS_LIMITS.idleEndAfterMs - 60_000);
    await show(computer);
    // The quiet time counts from when the work rests the second time.
    clock.mockReturnValue(startedAt + LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    clock.mockReturnValue(startedAt + 2 * LIVE_STATUS_LIMITS.idleEndAfterMs - 60_000);
    await show({ ...computer, rows: finished });
    expect(android.endLiveStatus).not.toHaveBeenCalled();
    clock.mockReturnValue(startedAt + 2 * LIVE_STATUS_LIMITS.idleEndAfterMs);
    await show({ ...computer, rows: finished });
    expect(android.endLiveStatus).toHaveBeenCalledExactlyOnceWith(hostId);
  });

  it("ends on its own clock, to the second, when nothing else happens on the phone", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "none" });
    const android = phone("android");
    const { show } = await openFollowing(android.permission, computer);

    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "Date"],
      now: Date.parse(occurredAt),
    });
    try {
      await show({ ...computer, rows: finished });
      const drawn = android.updateLiveStatus.mock.calls.length;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.idleEndAfterMs - 1_000);
      });
      expect(android.endLiveStatus).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(android.endLiveStatus).toHaveBeenCalledExactlyOnceWith(hostId);
      expect(android.updateLiveStatus).toHaveBeenCalledTimes(drawn);
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets a card the computer ended, instead of drawing it again", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "updates" });
    // The computer ended the card by push: the system has none, and shows a
    // new one only for work that is running or waiting.
    const android = phone("android", { draws: (counts) => counts.working + counts.needsYou > 0 });

    const { show } = await openFollowing(android.permission, computer);
    const whileWorking = android.updateLiveStatus.mock.calls.length;
    await show({ ...computer, rows: finished });
    expect(android.updateLiveStatus).toHaveBeenCalledTimes(whileWorking + 1);

    // Told there is no card, the phone asks for none again while the work rests.
    await show({ ...computer, rows: finished });
    await show({ ...computer, rows: failedRun });
    expect(android.updateLiveStatus).toHaveBeenCalledTimes(whileWorking + 1);
    expect(android.endLiveStatus).not.toHaveBeenCalled();

    await show(computer);
    expect(android.updateLiveStatus.mock.calls.length).toBeGreaterThan(whileWorking + 1);
  });
});

describe("the widget's rows", () => {
  const hostsOf = (call: readonly [string] | undefined) =>
    call === undefined ? undefined : JSON.parse(call[0]).hosts;

  it("stay when Octant opens before a computer answers, and wait for the kept list", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios");
    const opening = { ...computer, health: "connecting" as const, listed: false };

    const { show } = await openFollowing(iphone.permission, {
      ...opening,
      rows: [],
      keptListRead: false,
    });
    expect(iphone.writeWidgetSnapshot).not.toHaveBeenCalled();

    await show(opening);
    expect(hostsOf(iphone.writeWidgetSnapshot.mock.calls.at(-1))).toMatchObject([
      { hostId, rows: [{ threadId: "one" }], staleAt: "2026-11-28T12:10:00.000Z" },
    ]);
    await show(computer);
    await show({ ...computer, health: "stale" });
    expect(hostsOf(iphone.writeWidgetSnapshot.mock.calls.at(-1))).toMatchObject([
      { hostId, rows: [{ threadId: "one" }] },
    ]);
  });

  it("go with a computer that signed this phone out", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios");
    const { show } = await openFollowing(iphone.permission, computer);
    await show({ ...computer, health: "unauthorized" });
    expect(hostsOf(iphone.writeWidgetSnapshot.mock.calls.at(-1))).toEqual([]);
  });
});

describe("a computer's answer about who starts the card", () => {
  it("is asked for again over the connection that replaced the one it came back on", async () => {
    const first = connection({ push: CAN_SEND, delivery: "starts", holds: true });
    const second = connection({ push: CAN_SEND, delivery: "updates" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await openFollowing(iphone.permission, first);
    expect(first.registrations).toHaveLength(1);

    // The computer reconnects before it answered. Its registration stands, so
    // nothing is sent again yet, and nothing says who starts the card.
    await show(second);
    expect(second.registrations).toEqual([]);
    expect(iphone.updateLiveStatus).not.toHaveBeenCalled();

    // The old connection's answer arrives and is not this connection's word.
    await act(async () => {
      first.answer();
    });
    await settle();
    expect(second.registrations).toEqual([
      { version: 1, platform: "ios", pushToStartToken: "start-token-1", threadTitles: false },
    ]);
    expect(liveStatusStarts.get(hostId)).toBe("updates");
    expect(iphone.updateLiveStatus).toHaveBeenCalledWith(hostId, expect.any(String));
    expect(first.registrations).toHaveLength(1);
  });

  it("is not asked for every half minute of a computer that follows no live status for this phone", async () => {
    const clock = vi.spyOn(Date, "now");
    const startedAt = Date.parse(occurredAt);
    clock.mockReturnValue(startedAt);
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });
    const computer = connection({ push: CAN_SEND, refuses: true });
    const android = phone("android");

    const { show } = await open(android.permission, computer, preferences);
    expect(computer.registrations).toHaveLength(1);
    // The phone shows its own notification while Octant is open, as for a
    // computer that cannot send.
    expect(liveStatusStarts.get(hostId)).toBe("none");
    expect(android.updateLiveStatus).toHaveBeenCalled();

    clock.mockReturnValue(startedAt + 10 * 60_000);
    await show(computer);
    await show(computer);
    expect(computer.registrations).toHaveLength(1);

    // It is asked once more when the app comes forward, and over a new connection.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    expect(computer.registrations).toHaveLength(2);
    const reconnected = connection({ push: CAN_SEND, delivery: "updates" });
    await show(reconnected);
    expect(reconnected.registrations).toHaveLength(1);
    expect(liveStatusStarts.get(hostId)).toBe("updates");
  });

  it("is not asked for at all where the computer says it follows no live status for this phone", async () => {
    const computer = connection({
      push: { ...CAN_SEND, liveStatus: false },
      delivery: "updates",
    });
    const android = phone("android");

    await openFollowing(android.permission, computer);

    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();
    expect(computer.clears()).toBe(1);
  });
});

describe("Android native eligibility with notification rotation", () => {
  const deviceId = "device-android-1";
  const removedHostId = "22222222-2222-4222-8222-222222222222";
  const PUSH_PATH = "/api/remote/auth/push-token";

  function nativeAndroidMock(
    options: {
      readonly initialStatus?: NotificationPermissionStatus;
      readonly devicePushToken?: () => Promise<string | null>;
      readonly allowHost?: (id: string) => Promise<unknown>;
      readonly forgetHost?: (id: string) => Promise<unknown>;
    } = {},
  ) {
    let status: NotificationPermissionStatus = options.initialStatus ?? "granted";
    const forgottenHosts = new Set<string>();
    const acceptedLocalUpdates: Array<{ readonly hostId: string; readonly payload: string }> = [];
    const rejectedLocalUpdates: Array<{ readonly hostId: string; readonly payload: string }> = [];
    const allowCalls: string[] = [];
    const forgetCalls: string[] = [];
    const endCalls: string[] = [];

    const permission = createNativeNotificationPermissionPort(
      {
        isSupported: () => true,
        isLiveStatusSupported: () => true,
        permissionStatus: async () => status,
        requestPermission: async () => status,
        devicePushToken:
          options.devicePushToken ??
          (async () => (status === "granted" ? "fcm-device-token-1" : null)),
        allowHost: async (id) => {
          allowCalls.push(id);
          if (options.allowHost !== undefined) {
            const answer = await options.allowHost(id);
            if (answer === true) forgottenHosts.delete(id);
            return answer;
          }
          forgottenHosts.delete(id);
          return true;
        },
        forgetHost: async (id) => {
          forgetCalls.push(id);
          if (options.forgetHost !== undefined) {
            const answer = await options.forgetHost(id);
            if (answer === true) forgottenHosts.add(id);
            return answer;
          }
          forgottenHosts.add(id);
          return true;
        },
        updateLiveStatus: async (id, payloadJson) => {
          // Mirrors OctantPushModule.kt: forgotten hosts are rejected natively.
          if (forgottenHosts.has(id)) {
            rejectedLocalUpdates.push({ hostId: id, payload: payloadJson });
            return false;
          }
          acceptedLocalUpdates.push({ hostId: id, payload: payloadJson });
          return true;
        },
        endLiveStatus: async (id) => {
          endCalls.push(id);
          return true;
        },
        writeWidgetSnapshot: async () => true,
        removeWidgetHost: async () => true,
      },
      { platform: "android" },
    );

    return {
      permission,
      forgottenHosts,
      acceptedLocalUpdates,
      rejectedLocalUpdates,
      allowCalls,
      forgetCalls,
      endCalls,
      setStatus: (next: NotificationPermissionStatus) => {
        status = next;
      },
      // Mirrors OctantMessagingService.kt: drops incoming live-status for forgotten hosts or denied notifications.
      acceptsIncomingLiveStatus: (id: string) => status === "granted" && !forgottenHosts.has(id),
    };
  }

  function fullConnection() {
    const asked: string[] = [];
    const pushRegistrations: unknown[] = [];
    const liveRegistrations: unknown[] = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ method, path, body }) => {
        asked.push(`${method} ${path}`);
        if (path === PUSH_PATH) {
          if (method === "GET") return Response.json(CAN_SEND);
          if (method === "PUT") {
            pushRegistrations.push(JSON.parse(String(body)));
            return Response.json({ result: "registered", occurredAt });
          }
          if (method === "DELETE") {
            return Response.json({ result: "cleared", occurredAt });
          }
        }
        if (path === LIVE_STATUS_PATH) {
          if (method === "PUT") {
            liveRegistrations.push(JSON.parse(String(body)));
            return Response.json({ result: "registered", occurredAt, delivery: "updates" });
          }
          if (method === "DELETE") {
            return Response.json({ result: "cleared", occurredAt });
          }
        }
        return new Response(null, { status: 404 });
      },
    };
    return { transport, asked, pushRegistrations, liveRegistrations };
  }

  async function mountBoth(input: {
    readonly permission: MobileNotificationPermissionPort;
    readonly book: PushRegistrationBook;
    readonly preferences: ReturnType<typeof createLiveStatusPreferencesStore>;
    readonly registry?: Pick<MobileHostRegistry, "get"> | undefined;
    readonly hosts?: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
    readonly transport: MobileRemoteTransport | undefined;
    readonly health?: MobileHostHealthKind;
  }) {
    function Harness(props: {
      readonly hosts: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
      readonly transport: MobileRemoteTransport | undefined;
      readonly health?: MobileHostHealthKind | undefined;
      readonly readAt?: number | undefined;
    }) {
      const readyTransport = props.health === "unavailable" ? undefined : props.transport;
      const transports = useMemo(() => (readyTransport ? [readyTransport] : []), [readyTransport]);
      usePhoneNotificationRotation({
        enabled: true,
        book: input.book,
        permission: input.permission,
        decisionsOnly: false,
        deviceIdForHost: async (id) => (id === hostId ? deviceId : undefined),
        transportForHost: (id) => (id === hostId ? readyTransport : undefined),
        transports,
      });
      useLiveStatusSync({
        enabled: true,
        hosts: props.hosts,
        hostsLoaded: true,
        widgetFocus: undefined,
        currentLists: new Map(
          readyTransport ? [[readyTransport, props.readAt ?? Date.parse(occurredAt)]] : [],
        ),
        keptListRead: true,
        health: props.hosts.map((host) => ({
          hostId: host.hostId,
          origin: "https://host.example",
          label: host.label,
          kind: props.health ?? (props.transport ? "ready" : "unavailable"),
        })),
        rows: working,
        projectName: () => undefined,
        transportForHost: (id) => (id === hostId ? readyTransport : undefined),
        permission: input.permission,
        preferences: input.preferences,
        registrations: input.book,
        registry: input.registry,
      });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    roots.push(root);
    let currentHosts = input.hosts ?? [{ hostId, label: "Studio Mac" }];
    const update = async (next: {
      readonly hosts?: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
      readonly transport: MobileRemoteTransport | undefined;
      readonly health?: MobileHostHealthKind | undefined;
      readonly readAt?: number | undefined;
    }) => {
      if (next.hosts !== undefined) currentHosts = next.hosts;
      await act(async () => {
        root.render(createElement(Harness, { ...next, hosts: currentHosts }));
      });
      await settle();
    };
    const reopen = async () => {
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await settle();
    };
    await update({ hosts: currentHosts, transport: input.transport, health: input.health });
    return { update, reopen };
  }

  it("restores live status eligibility when Android permission returns without opting back into ordinary alerts or unblocking removed hosts", async () => {
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());

    // A previously removed computer was forgotten and must stay blocked.
    await forgetPhoneNotificationsForHost({
      hostId: removedHostId,
      permission: android.permission,
      book,
      liveStatusPreferences: preferences,
      retryOnReconnect: false,
    });
    expect(android.forgottenHosts.has(removedHostId)).toBe(true);

    // Pair and enable both ordinary notifications and Live status for the active computer.
    await preferences.set(hostId, { liveStatus: true });
    const enabled = await enablePhoneNotifications({
      transport: computer.transport,
      deviceId,
      permission: android.permission,
      book,
    });
    expect(enabled).toEqual({ status: "registered" });
    expect(await book.list()).toHaveLength(1);

    const { reopen } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptedLocalUpdates.length).toBeGreaterThan(0);
    expect(android.rejectedLocalUpdates).toEqual([]);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(computer.liveRegistrations).toHaveLength(1);

    // Revoke Android notification permission and return to the app.
    computer.pushRegistrations.length = 0;
    computer.liveRegistrations.length = 0;
    android.acceptedLocalUpdates.length = 0;
    android.rejectedLocalUpdates.length = 0;
    android.setStatus("denied");
    await reopen();

    // Rotation withdrew the ordinary registration and added the host to the native forgotten filter.
    expect(computer.asked).toContain(`DELETE ${PUSH_PATH}`);
    expect(computer.asked).toContain(`DELETE ${LIVE_STATUS_PATH}`);
    expect(await book.list()).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
    expect(await android.permission.updateLiveStatus?.(hostId, "{}")).toBe(false);

    // Restore Android notification permission and return to the app.
    android.acceptedLocalUpdates.length = 0;
    android.rejectedLocalUpdates.length = 0;
    android.allowCalls.length = 0;
    android.setStatus("granted");
    await reopen();

    // Live status native eligibility is restored for the still-paired computer:
    // both local updates and incoming FCM live-status payloads are accepted again.
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.allowCalls).toContain(hostId);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(android.acceptedLocalUpdates.some((entry) => entry.hostId === hostId)).toBe(true);
    expect(android.rejectedLocalUpdates).toEqual([]);
    expect(computer.liveRegistrations).toEqual([
      { version: 1, platform: "android", activityToken: "fcm-device-token-1", threadTitles: false },
    ]);

    // Ordinary alerts were NOT implicitly re-enabled.
    expect(computer.pushRegistrations).toEqual([]);
    expect(await book.list()).toEqual([]);

    // The removed computer stayed blocked throughout.
    expect(android.forgottenHosts.has(removedHostId)).toBe(true);
    expect(android.allowCalls).not.toContain(removedHostId);
    expect(android.acceptsIncomingLiveStatus(removedHostId)).toBe(false);
    expect(await android.permission.updateLiveStatus?.(removedHostId, "{}")).toBe(false);
  });

  it("resumes live status alone after revoke and restore without enabling ordinary alerts", async () => {
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());

    await preferences.set(hostId, { liveStatus: true });
    const { reopen } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    expect(computer.liveRegistrations).toHaveLength(1);
    expect(computer.pushRegistrations).toEqual([]);
    expect(android.acceptedLocalUpdates.length).toBeGreaterThan(0);

    android.setStatus("denied");
    await reopen();
    expect(android.endCalls).toContain(hostId);
    expect(computer.asked).toContain(`DELETE ${LIVE_STATUS_PATH}`);

    computer.liveRegistrations.length = 0;
    android.acceptedLocalUpdates.length = 0;
    android.rejectedLocalUpdates.length = 0;
    android.setStatus("granted");
    await reopen();

    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(android.acceptedLocalUpdates.some((entry) => entry.hostId === hostId)).toBe(true);
    expect(android.rejectedLocalUpdates).toEqual([]);
    expect(computer.liveRegistrations).toEqual([
      { version: 1, platform: "android", activityToken: "fcm-device-token-1", threadTitles: false },
    ]);
    expect(computer.pushRegistrations).toEqual([]);
    expect(await book.list()).toEqual([]);
  });

  it("waits for an offline permission withdrawal to finish on reconnect before restoring live status eligibility", async () => {
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());

    await preferences.set(hostId, { liveStatus: true });
    await enablePhoneNotifications({
      transport: computer.transport,
      deviceId,
      permission: android.permission,
      book,
    });

    const { update, reopen } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    expect(computer.liveRegistrations).toHaveLength(1);

    // Go offline, then revoke Android notification permission.
    await update({ transport: undefined, health: "unavailable" });
    computer.pushRegistrations.length = 0;
    computer.liveRegistrations.length = 0;
    android.setStatus("denied");
    await reopen();

    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(await book.list()).toMatchObject([{ hostId, deviceId, forgetPending: true }]);

    // Restore permission while the computer is still offline: the host stays
    // forgotten locally until the pending ordinary-push withdrawal reaches it.
    android.allowCalls.length = 0;
    android.setStatus("granted");
    await reopen();
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);

    // Reconnect: pending withdrawal finishes first, then Live status restores cleanly.
    android.acceptedLocalUpdates.length = 0;
    android.rejectedLocalUpdates.length = 0;
    await update({ transport: computer.transport, health: "ready" });

    expect(computer.asked).toContain(`DELETE ${PUSH_PATH}`);
    expect(await book.list()).toEqual([]);
    expect(computer.pushRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(android.acceptedLocalUpdates.some((entry) => entry.hostId === hostId)).toBe(true);
    expect(android.rejectedLocalUpdates).toEqual([]);
    expect(computer.liveRegistrations).toEqual([
      { version: 1, platform: "android", activityToken: "fcm-device-token-1", threadTitles: false },
    ]);
  });

  it("withholds Android live status registration when permission is revoked while the token request is in flight", async () => {
    const pendingToken = Promise.withResolvers<string | null>();
    const android = nativeAndroidMock({
      devicePushToken: () => pendingToken.promise,
    });
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    await mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    expect(computer.liveRegistrations).toEqual([]);

    android.setStatus("denied");
    pendingToken.resolve("late-fcm-token");
    await settle();

    expect(computer.liveRegistrations).toEqual([]);
  });

  it("keeps a removed computer natively blocked during the HostsScreen removal race before hosts refreshes, and allows it cleanly if re-paired later", async () => {
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
    const hostRegistration = {
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    };
    await registry.upsert(hostRegistration);
    await preferences.set(hostId, { liveStatus: true });
    await enablePhoneNotifications({
      transport: computer.transport,
      deviceId,
      permission: android.permission,
      book,
    });

    const { update } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      registry,
      transport: computer.transport,
    });
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(computer.liveRegistrations).toHaveLength(1);

    // Reproduce the HostsScreen removal sequence while React's `hosts` prop
    // STILL lists the computer being removed: forget notifications (clearing
    // preferences and deleting the book entry, which notifies book subscribers)
    // BEFORE removing from the registry and refreshing the paired list.
    android.allowCalls.length = 0;
    android.acceptedLocalUpdates.length = 0;
    computer.liveRegistrations.length = 0;
    await act(async () => {
      book.markHostRemoving?.(hostId);
      await forgetPhoneNotificationsForHost({
        hostId,
        permission: android.permission,
        book,
        liveStatusPreferences: preferences,
        liveStatusChoice: "forget",
        transport: computer.transport,
        retryOnReconnect: false,
      });
    });
    await settle();

    // Even before `registry.remove` and before React's `hosts` prop updates,
    // the removed computer stays in OctantForgottenHosts and allowHost is never called.
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.acceptedLocalUpdates).toEqual([]);

    // Finish removing from registry, still before React's `hosts` prop updates.
    await registry.remove(hostId);
    await settle();
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);

    // Now React's paired-computer list drops the removed computer.
    await update({ hosts: [], transport: undefined, health: "unavailable" });
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);
    expect(book.isHostRemoving?.(hostId)).toBe(false);

    // Later, genuinely re-pairing the computer clears the removal guard and works cleanly.
    await registry.upsert({ ...hostRegistration, keyId: "key-2" });
    await act(async () => {
      book.clearHostRemoving?.(hostId);
    });
    await update({
      hosts: [{ hostId, label: "Studio Mac" }],
      transport: computer.transport,
      health: "ready",
    });
    // Pairing again is not permission to send Live status.
    expect(android.allowCalls).not.toContain(hostId);
    expect(computer.liveRegistrations).toEqual([]);
    await act(async () => {
      await preferences.set(hostId, { liveStatus: true });
    });
    await settle();
    expect(android.allowCalls).toContain(hostId);
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(computer.liveRegistrations).toHaveLength(1);
  });

  it("keeps a removed computer blocked when live status was explicitly off before removal and checks the authoritative host registry before allowHost", async () => {
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
    await registry.upsert({
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    });
    // Live status was explicitly turned off while ordinary push stayed enabled.
    await preferences.set(hostId, { liveStatus: false });
    await enablePhoneNotifications({
      transport: computer.transport,
      deviceId,
      permission: android.permission,
      book,
    });

    const { reopen } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      registry,
      transport: computer.transport,
    });
    android.allowCalls.length = 0;

    // Removing the computer deletes the live-status preference and book entry before
    // React's hosts prop updates.
    await act(async () => {
      await forgetPhoneNotificationsForHost({
        hostId,
        permission: android.permission,
        book,
        liveStatusPreferences: preferences,
        transport: computer.transport,
        retryOnReconnect: false,
      });
    });
    await settle();

    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);

    // Even if the in-memory removal guard were cleared while `hosts` prop is still
    // stale, an authoritative registry without the host still blocks allowHost.
    await registry.remove(hostId);
    await act(async () => {
      book.clearHostRemoving?.(hostId);
    });
    await reopen();
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.allowCalls).toEqual([]);
  });

  it("re-applies forgetHost and suppresses registration when Android permission is revoked while allowHost is pending in useLiveStatusSync", async () => {
    const pendingAllow = Promise.withResolvers<boolean>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });
    const android = nativeAndroidMock({
      allowHost: async () => {
        allowEntered();
        return pendingAllow.promise;
      },
    });
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });
    // Start with the host already forgotten (e.g. returning after an earlier denial).
    android.forgottenHosts.add(hostId);

    const mountPromise = mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    await allowStarted;

    // Permission is revoked while native allowHost is still pending.
    android.setStatus("denied");
    pendingAllow.resolve(true);
    await mountPromise;
    await settle();

    // Native filter MUST stay blocked via forgetHost rollback and NO Live status PUT is sent.
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.forgetCalls).toContain(hostId);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.acceptedLocalUpdates).toEqual([]);
  });

  it("does not register or treat local updates as allowed when native allowHost fails, and succeeds on the next sync after allowHost recovers", async () => {
    let failAllow = true;
    const android = nativeAndroidMock({
      allowHost: async () => {
        if (failAllow) throw new Error("native prefs unavailable");
        return true;
      },
    });
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });
    android.forgottenHosts.add(hostId);

    const { reopen } = await mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });

    // Native allowHost threw: no remote PUT, host stays blocked, no false local allowance.
    expect(android.allowCalls).toEqual([hostId]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.acceptedLocalUpdates).toEqual([]);
    expect(android.rejectedLocalUpdates).toEqual([]);

    // Once native allowHost recovers, the next sync retries cleanly and registers + updates.
    failAllow = false;
    await reopen();

    expect(android.allowCalls).toEqual([hostId, hostId]);
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(computer.liveRegistrations).toEqual([
      { version: 1, platform: "android", activityToken: "fcm-device-token-1", threadTitles: false },
    ]);
    expect(android.acceptedLocalUpdates.some((entry) => entry.hostId === hostId)).toBe(true);
    expect(android.rejectedLocalUpdates).toEqual([]);
  });

  it("keeps a removed computer blocked with zero allowHost and zero Live status PUT when a delayed initial ordinary registration write finishes after removal starts", async () => {
    const storeValues = new Map<string, string>();
    const pendingBookWrite = Promise.withResolvers<void>();
    let bookWriteEntered!: () => void;
    const bookWriteStarted = new Promise<void>((resolve) => {
      bookWriteEntered = resolve;
    });
    let delayedOnce = false;
    const book = createPushRegistrationBook({
      getItem: async (key) => storeValues.get(key) ?? null,
      setItem: async (key, value) => {
        if (key === "octant.mobile.push-registrations.v2" && !delayedOnce) {
          delayedOnce = true;
          bookWriteEntered();
          await pendingBookWrite.promise;
        }
        storeValues.set(key, value);
      },
      deleteItem: async (key) => {
        storeValues.delete(key);
      },
    });
    const android = nativeAndroidMock();
    const computer = fullConnection();
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
    await registry.upsert({
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    });
    await preferences.set(hostId, { liveStatus: false });

    await mountBoth({
      permission: android.permission,
      book,
      preferences,
      registry,
      transport: computer.transport,
    });
    android.allowCalls.length = 0;
    computer.liveRegistrations.length = 0;

    // Start an initial ordinary registration whose final book.record storage write is delayed.
    const enablePromise = enablePhoneNotifications({
      transport: computer.transport,
      deviceId,
      permission: android.permission,
      book,
    });
    await bookWriteStarted;
    // Clear counts recorded before removal begins.
    android.allowCalls.length = 0;
    computer.liveRegistrations.length = 0;

    // Removal begins while the initial ordinary registration write is still pending
    // and React's hosts list still contains the computer.
    let forgetPromise!: ReturnType<typeof forgetPhoneNotificationsForHost>;
    await act(async () => {
      book.markHostRemoving?.(hostId);
      forgetPromise = forgetPhoneNotificationsForHost({
        hostId,
        permission: android.permission,
        book,
        liveStatusPreferences: preferences,
        liveStatusChoice: "forget",
        transport: computer.transport,
        retryOnReconnect: false,
      });
    });

    // Release the delayed storage write after removal started.
    pendingBookWrite.resolve();
    await act(async () => {
      await Promise.all([enablePromise, forgetPromise]);
    });
    await settle();

    // Removal guard stayed intact, no allowHost ran, no Live status PUT went out,
    // and the removed computer stays natively forgotten.
    expect(book.isHostRemoving?.(hostId)).toBe(true);
    expect(await book.list()).toEqual([]);
    expect(android.allowCalls).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
  });

  it("sends zero Live status PUTs and re-applies forgetHost when Android permission is revoked during the final registry lookup in useLiveStatusSync", async () => {
    let allowResolved = false;
    let tokenResolved = false;
    const pendingFinalRegistry =
      Promise.withResolvers<Awaited<ReturnType<MobileHostRegistry["get"]>>>();
    let finalRegistryEntered!: () => void;
    const finalRegistryStarted = new Promise<void>((resolve) => {
      finalRegistryEntered = resolve;
    });
    let suspendedFinalLookup = false;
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
        if (allowResolved && tokenResolved && !suspendedFinalLookup) {
          suspendedFinalLookup = true;
          finalRegistryEntered();
          return pendingFinalRegistry.promise;
        }
        return pairedRecord;
      },
    };

    const android = nativeAndroidMock({
      allowHost: async () => {
        allowResolved = true;
        return true;
      },
      devicePushToken: async () => {
        tokenResolved = true;
        return "fcm-device-token-1";
      },
    });
    android.forgottenHosts.add(hostId);
    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const mountPromise = mountBoth({
      permission: android.permission,
      book,
      preferences,
      registry,
      transport: computer.transport,
    });
    await finalRegistryStarted;

    // allowHost already succeeded; now permission is revoked while the final
    // registry lookup before registerMobileLiveStatusToken is suspended.
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    android.setStatus("denied");
    pendingFinalRegistry.resolve(pairedRecord);
    await mountPromise;
    await settle();

    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgetCalls).toContain(hostId);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
  });

  it("retains a failed native rollback for a live-only host across hooks and restores the native block on reopen", async () => {
    const store = memoryStorage();
    const book = createPushRegistrationBook(store);
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const pendingAllow = Promise.withResolvers<boolean>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });
    let failForget = true;
    const android = nativeAndroidMock({
      allowHost: async () => {
        allowEntered();
        return pendingAllow.promise;
      },
      forgetHost: async () => {
        if (failForget) throw new Error("native prefs unavailable");
        return true;
      },
    });
    android.forgottenHosts.add(hostId);
    const computer = fullConnection();

    const mountPromise = mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    await allowStarted;

    // Permission is revoked while allowHost is pending; the first rollback
    // forgetHost rejects, leaving the live-only host temporarily unblocked.
    android.setStatus("denied");
    pendingAllow.resolve(true);
    const { reopen } = await mountPromise;
    await settle();

    expect(await book.list()).toEqual([]);
    expect(android.forgetCalls).toEqual([hostId]);
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);
    // Persisted across restart too.
    expect(await createPushRegistrationBook(store).listPendingNativeForgets?.()).toEqual([
      { hostId, generation: 0 },
    ]);
    expect(computer.liveRegistrations).toEqual([]);

    // Refuses to re-allow while the same-generation failed rollback is unresolved.
    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book,
        permission: { ...android.permission, getStatus: async () => "granted" },
      }),
    ).toBe("pending-withdrawal");

    // Once native storage recovers, reopen/foreground retries forgetHost and
    // restores the native block cleanly.
    failForget = false;
    await reopen();

    expect(android.forgetCalls).toEqual([hostId, hostId]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
    expect(await book.listPendingNativeForgets?.()).toEqual([]);
  });

  it("does not let a stale rollback after the 5s lifecycle timeout block a genuine new pairing of the same host", async () => {
    vi.useFakeTimers();
    try {
      const slowOldAllow = Promise.withResolvers<boolean>();
      let oldAllowEntered!: () => void;
      const oldAllowStarted = new Promise<void>((resolve) => {
        oldAllowEntered = resolve;
      });
      let allowCount = 0;
      const android = nativeAndroidMock({
        allowHost: async () => {
          allowCount += 1;
          if (allowCount === 1) {
            oldAllowEntered();
            return slowOldAllow.promise;
          }
          return true;
        },
      });
      android.forgottenHosts.add(hostId);

      const computer = fullConnection();
      const book = createPushRegistrationBook(memoryStorage());
      const preferences = createLiveStatusPreferencesStore(memoryStorage());
      const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
      const originalRegistration = {
        hostId,
        origin: "https://host.example",
        label: "Studio Mac",
        keyId: "key-1",
        credentialGeneration: 1,
        hostKeyFingerprint: "fp-1",
      };
      await registry.upsert(originalRegistration);
      await preferences.set(hostId, { liveStatus: true });

      const mountPromise = mountBoth({
        permission: android.permission,
        book,
        preferences,
        registry,
        transport: computer.transport,
      });
      await oldAllowStarted;
      const { update } = await mountPromise;

      // Start explicit removal while the initial allowHost is hung; advance
      // past the 5s lifecycle wait so removal times out and completes.
      let forgetPromise!: ReturnType<typeof forgetPhoneNotificationsForHost>;
      await act(async () => {
        book.markHostRemoving?.(hostId);
        forgetPromise = forgetPhoneNotificationsForHost({
          hostId,
          permission: android.permission,
          book,
          liveStatusPreferences: preferences,
          liveStatusChoice: "forget",
          transport: computer.transport,
          retryOnReconnect: false,
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
        await forgetPromise;
      });
      await registry.remove(hostId);
      await update({ hosts: [], transport: undefined, health: "unavailable" });
      expect(android.forgottenHosts.has(hostId)).toBe(true);
      expect(android.forgetCalls).toEqual([hostId]);

      // Genuinely re-pair the same hostId with a new device key and register it.
      const rePairedComputer = fullConnection();
      await registry.upsert({ ...originalRegistration, keyId: "key-2" });
      await preferences.set(hostId, { liveStatus: true });
      await act(async () => {
        book.markHostPaired?.(hostId);
      });
      await update({
        hosts: [{ hostId, label: "Studio Mac" }],
        transport: rePairedComputer.transport,
        health: "ready",
      });

      expect(android.forgottenHosts.has(hostId)).toBe(false);
      expect(rePairedComputer.liveRegistrations).toHaveLength(1);
      expect(android.acceptedLocalUpdates.length).toBeGreaterThan(0);

      // Now the slow old allowHost from the removed pairing finally resolves.
      // Its cancelled rollback MUST NOT call forgetHost on the new pairing.
      const forgetCountBefore = android.forgetCalls.length;
      const acceptedBefore = android.acceptedLocalUpdates.length;
      android.rejectedLocalUpdates.length = 0;
      slowOldAllow.resolve(true);
      await settle();

      expect(android.forgetCalls.length).toBe(forgetCountBefore);
      expect(android.forgottenHosts.has(hostId)).toBe(false);
      expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
      expect(await book.listPendingNativeForgets?.()).toEqual([]);

      // Verify the new pairing's next local live-status update still succeeds.
      await update({
        hosts: [{ hostId, label: "Studio Mac" }],
        transport: rePairedComputer.transport,
        health: "ready",
        readAt: Date.parse(occurredAt) + 1_000,
      });
      expect(android.acceptedLocalUpdates.length).toBeGreaterThan(acceptedBefore);
      expect(android.rejectedLocalUpdates).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed with zero allowHost and zero Live status PUTs across both hooks when persisted rollback storage is unreadable after restart until storage recovers", async () => {
    const rawValues = new Map<string, string>();
    const initialBook = createPushRegistrationBook({
      getItem: async (key) => rawValues.get(key) ?? null,
      setItem: async (key, value) => void rawValues.set(key, value),
      deleteItem: async (key) => void rawValues.delete(key),
    });
    expect(await initialBook.markPendingNativeForget?.(hostId, 0)).toBe(true);

    // Simulate app restart with storage reads failing for pending native-forget markers.
    let storageUnreadable = true;
    const restartedBook = createPushRegistrationBook({
      getItem: async (key) => {
        if (storageUnreadable && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("secure storage unavailable");
        }
        return rawValues.get(key) ?? null;
      },
      setItem: async (key, value) => void rawValues.set(key, value),
      deleteItem: async (key) => void rawValues.delete(key),
    });

    const nativeOps: string[] = [];
    const android = nativeAndroidMock({
      allowHost: async () => {
        nativeOps.push("allow");
        return true;
      },
      forgetHost: async () => {
        nativeOps.push("forget");
        return true;
      },
    });
    android.forgottenHosts.add(hostId);
    const computer = fullConnection();
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const { reopen } = await mountBoth({
      permission: android.permission,
      book: restartedBook,
      preferences,
      transport: computer.transport,
    });

    // While pending-rollback storage is unreadable, both hooks fail closed:
    // zero allowHost, zero Live status PUTs, and host stays natively blocked.
    expect(android.allowCalls).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restartedBook,
        permission: android.permission,
      }),
    ).toBe("failed");
    await expect(
      enablePhoneNotifications({
        transport: computer.transport,
        deviceId,
        permission: android.permission,
        book: restartedBook,
      }),
    ).rejects.toThrow("secure storage unavailable");
    expect(android.allowCalls).toEqual([]);
    expect(computer.pushRegistrations).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);

    // Reopen while still unreadable still produces zero allowHost and zero PUTs.
    await reopen();
    expect(android.allowCalls).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);

    // Once storage recovers, reopen drains the persisted rollback marker FIRST.
    storageUnreadable = false;
    await reopen();
    expect(nativeOps[0]).toBe("forget");
    expect(android.forgetCalls).toContain(hostId);
    expect(await restartedBook.listPendingNativeForgets?.()).toEqual([]);
  });

  it("does not call forgetHost on a new pairing when a stale rollback registry.get lookup finishes after the 5s removal timeout and re-pair", async () => {
    vi.useFakeTimers();
    try {
      const slowOldAllow = Promise.withResolvers<boolean>();
      let oldAllowEntered!: () => void;
      const oldAllowStarted = new Promise<void>((resolve) => {
        oldAllowEntered = resolve;
      });
      let allowCount = 0;
      const android = nativeAndroidMock({
        allowHost: async () => {
          allowCount += 1;
          if (allowCount === 1) {
            oldAllowEntered();
            return slowOldAllow.promise;
          }
          return true;
        },
      });
      android.forgottenHosts.add(hostId);

      const computer = fullConnection();
      const book = createPushRegistrationBook(memoryStorage());
      const preferences = createLiveStatusPreferencesStore(memoryStorage());
      const backingRegistry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
      const originalRegistration = {
        hostId,
        origin: "https://host.example",
        label: "Studio Mac",
        keyId: "key-1",
        credentialGeneration: 1,
        hostKeyFingerprint: "fp-1",
      };
      await backingRegistry.upsert(originalRegistration);
      await preferences.set(hostId, { liveStatus: true });

      const pendingRollbackLookup =
        Promise.withResolvers<Awaited<ReturnType<MobileHostRegistry["get"]>>>();
      let rollbackLookupEntered!: () => void;
      const rollbackLookupStarted = new Promise<void>((resolve) => {
        rollbackLookupEntered = resolve;
      });
      let suspendNextRegistryGet = false;
      const registry: Pick<MobileHostRegistry, "get"> = {
        get: async (id) => {
          if (id === hostId && suspendNextRegistryGet) {
            suspendNextRegistryGet = false;
            rollbackLookupEntered();
            return pendingRollbackLookup.promise;
          }
          return backingRegistry.get(id);
        },
      };

      const mountPromise = mountBoth({
        permission: android.permission,
        book,
        preferences,
        registry,
        transport: computer.transport,
      });
      await oldAllowStarted;
      const { update } = await mountPromise;

      // Start explicit removal while the old allowHost is hung and advance past 5s timeout.
      let forgetPromise!: ReturnType<typeof forgetPhoneNotificationsForHost>;
      await act(async () => {
        book.markHostRemoving?.(hostId);
        forgetPromise = forgetPhoneNotificationsForHost({
          hostId,
          permission: android.permission,
          book,
          liveStatusPreferences: preferences,
          liveStatusChoice: "forget",
          transport: computer.transport,
          retryOnReconnect: false,
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
        await forgetPromise;
      });
      await backingRegistry.remove(hostId);
      await update({ hosts: [], transport: undefined, health: "unavailable" });
      expect(android.forgottenHosts.has(hostId)).toBe(true);
      expect(android.forgetCalls).toEqual([hostId]);

      // Release slowOldAllow BEFORE re-pairing so rollback starts at generation 0
      // and suspends on its registry.get lookup.
      suspendNextRegistryGet = true;
      slowOldAllow.resolve(true);
      await rollbackLookupStarted;

      // Complete genuine re-pair with key-2 and register Live status while the
      // stale rollback registry.get is still suspended.
      const rePairedComputer = fullConnection();
      await backingRegistry.upsert({ ...originalRegistration, keyId: "key-2" });
      await preferences.set(hostId, { liveStatus: true });
      await act(async () => {
        book.markHostPaired?.(hostId);
      });
      await update({
        hosts: [{ hostId, label: "Studio Mac" }],
        transport: rePairedComputer.transport,
        health: "ready",
      });

      expect(android.forgottenHosts.has(hostId)).toBe(false);
      expect(rePairedComputer.liveRegistrations).toHaveLength(1);
      expect(android.acceptedLocalUpdates.length).toBeGreaterThan(0);

      // Release the stale suspended registry.get (resolving to undefined):
      // generation recheck after registry.get MUST prevent a second forgetHost.
      const forgetCountBefore = android.forgetCalls.length;
      const acceptedBefore = android.acceptedLocalUpdates.length;
      android.rejectedLocalUpdates.length = 0;
      pendingRollbackLookup.resolve(undefined);
      await settle();

      expect(android.forgetCalls.length).toBe(forgetCountBefore);
      expect(android.forgottenHosts.has(hostId)).toBe(false);
      expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
      expect(await book.listPendingNativeForgets?.()).toEqual([]);

      await update({
        hosts: [{ hostId, label: "Studio Mac" }],
        transport: rePairedComputer.transport,
        health: "ready",
        readAt: Date.parse(occurredAt) + 1_000,
      });
      expect(android.acceptedLocalUpdates.length).toBeGreaterThan(acceptedBefore);
      expect(android.rejectedLocalUpdates).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves a pending native rollback before enabling ordinary alerts so foreground rotation does not forget the newly enabled host", async () => {
    const store = memoryStorage();
    const book = createPushRegistrationBook(store);
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const pendingAllow = Promise.withResolvers<boolean>();
    let allowEntered!: () => void;
    const allowStarted = new Promise<void>((resolve) => {
      allowEntered = resolve;
    });
    let failForget = true;
    const android = nativeAndroidMock({
      allowHost: async () => {
        if (android.allowCalls.length === 1) {
          allowEntered();
          return pendingAllow.promise;
        }
        return true;
      },
      forgetHost: async () => {
        if (failForget) throw new Error("native prefs unavailable");
        return true;
      },
    });
    android.forgottenHosts.add(hostId);
    const computer = fullConnection();

    const mountPromise = mountBoth({
      permission: android.permission,
      book,
      preferences,
      transport: computer.transport,
    });
    await allowStarted;

    // Revoke permission while allowHost is pending and reject the rollback forgetHost.
    android.setStatus("denied");
    pendingAllow.resolve(true);
    const { reopen } = await mountPromise;
    await settle();

    expect(await book.list()).toEqual([]);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);
    expect(android.forgetCalls).toEqual([hostId]);
    expect(computer.liveRegistrations).toEqual([]);

    // Disable Live status, restore permission and native forgetHost, then opt into ordinary alerts.
    await act(async () => {
      await preferences.set(hostId, { liveStatus: false });
    });
    await settle();
    android.setStatus("granted");
    failForget = false;
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId, generation: 0 }]);

    let enabled!: Awaited<ReturnType<typeof enablePhoneNotifications>>;
    await act(async () => {
      enabled = await enablePhoneNotifications({
        transport: computer.transport,
        deviceId,
        permission: android.permission,
        book,
      });
    });
    await settle();
    expect(enabled).toEqual({ status: "registered" });
    expect(await book.listPendingNativeForgets?.()).toEqual([]);
    expect(await book.list()).toHaveLength(1);
    expect(android.forgottenHosts.has(hostId)).toBe(false);

    // Foreground rotation runs both hooks: ordinary registration stays active
    // and the host stays natively unblocked (no stale forgetHost retry).
    const forgetsAfterEnable = android.forgetCalls.length;
    await reopen();

    expect(android.forgetCalls.length).toBe(forgetsAfterEnable);
    expect(await book.list()).toHaveLength(1);
    expect((await book.list())[0]?.forgetPending).toBeUndefined();
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
  });

  it("does not let a delayed live-status rollback forget a newer ordinary opt-in on the same pairing across foreground rotations", async () => {
    let allowResolved = false;
    let tokenResolved = false;
    let permissionRevoked = false;
    const pendingRollbackLookup =
      Promise.withResolvers<Awaited<ReturnType<MobileHostRegistry["get"]>>>();
    let rollbackLookupEntered!: () => void;
    const rollbackLookupStarted = new Promise<void>((resolve) => {
      rollbackLookupEntered = resolve;
    });
    let suspendedRollbackLookup = false;
    const pairedRecord = {
      hostId,
      origin: "https://host.example",
      label: "Studio Mac",
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "fp-1",
    };

    const android = nativeAndroidMock({
      allowHost: async () => {
        allowResolved = true;
        return true;
      },
      devicePushToken: async () => {
        tokenResolved = true;
        return "fcm-device-token-1";
      },
    });
    android.forgottenHosts.add(hostId);

    const registry: Pick<MobileHostRegistry, "get"> = {
      get: async (id) => {
        if (id !== hostId) return undefined;
        if (permissionRevoked && !suspendedRollbackLookup) {
          suspendedRollbackLookup = true;
          rollbackLookupEntered();
          return pendingRollbackLookup.promise;
        }
        if (allowResolved && tokenResolved && !permissionRevoked) {
          permissionRevoked = true;
          // Revoke Android notification permission right before the post-lookup check
          // in useLiveStatusSync so rollbackDenied -> rollbackAndroidLiveStatusHost runs.
          android.setStatus("denied");
        }
        return pairedRecord;
      },
    };

    const computer = fullConnection();
    const book = createPushRegistrationBook(memoryStorage());
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const mountPromise = mountBoth({
      permission: android.permission,
      book,
      preferences,
      registry,
      transport: computer.transport,
    });
    await rollbackLookupStarted;
    const { reopen } = await mountPromise;

    // Rollback is now suspended on its registry.get lookup; no Live status PUT went out.
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgetCalls).toEqual([]);

    // Disable Live status, restore permission, and enable ordinary alerts on the SAME pairing.
    await act(async () => {
      await preferences.set(hostId, { liveStatus: false });
    });
    await settle();
    android.setStatus("granted");

    let enabled!: Awaited<ReturnType<typeof enablePhoneNotifications>>;
    await act(async () => {
      enabled = await enablePhoneNotifications({
        transport: computer.transport,
        deviceId,
        permission: android.permission,
        book,
      });
    });
    await settle();
    expect(enabled).toEqual({ status: "registered" });
    expect(await book.list()).toHaveLength(1);
    expect(android.forgottenHosts.has(hostId)).toBe(false);

    // Release the stale suspended rollback lookup returning the same pairing record.
    pendingRollbackLookup.resolve(pairedRecord);
    await settle();

    // Trigger 2 foreground rotations across both hooks.
    await reopen();
    await reopen();

    expect(android.forgetCalls).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(false);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(true);
    expect(await book.list()).toHaveLength(1);
    expect((await book.list())[0]?.forgetPending).toBeUndefined();
    expect(await book.listPendingNativeForgets?.()).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(computer.pushRegistrations).toHaveLength(1);
  });

  it("fails closed with zero allowHost and zero Live status PUTs across both hooks when persisted rollback storage is empty string after restart", async () => {
    const rawValues = new Map<string, string>([["octant.mobile.pending-native-forgets.v1", ""]]);
    const restartedBook = createPushRegistrationBook({
      getItem: async (key) => rawValues.get(key) ?? null,
      setItem: async (key, value) => void rawValues.set(key, value),
      deleteItem: async (key) => void rawValues.delete(key),
    });

    await expect(restartedBook.listPendingNativeForgets?.()).rejects.toThrow();

    const android = nativeAndroidMock();
    android.forgottenHosts.add(hostId);
    const computer = fullConnection();
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: true });

    const { reopen } = await mountBoth({
      permission: android.permission,
      book: restartedBook,
      preferences,
      transport: computer.transport,
    });

    expect(android.allowCalls).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);

    expect(
      await allowAndroidLiveStatusHost({
        hostId,
        book: restartedBook,
        permission: android.permission,
      }),
    ).toBe("failed");
    await expect(
      enablePhoneNotifications({
        transport: computer.transport,
        deviceId,
        permission: android.permission,
        book: restartedBook,
      }),
    ).rejects.toThrow();

    await reopen();
    expect(android.allowCalls).toEqual([]);
    expect(computer.pushRegistrations).toEqual([]);
    expect(computer.liveRegistrations).toEqual([]);
    expect(android.forgottenHosts.has(hostId)).toBe(true);
    expect(android.acceptsIncomingLiveStatus(hostId)).toBe(false);
  });
});
