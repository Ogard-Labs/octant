// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { LIVE_STATUS_LIMITS } from "@octant/domain/push-notification-policy";
import { createLiveStatusPreferencesStore } from "./liveStatusPreferences";
import { liveStatusStarts } from "./liveStatusStarts";
import {
  createUnavailableNotificationPermissionPort,
  type LiveStatusPushTokenEvent,
  type MobileNotificationPermissionPort,
  type NotificationPermissionStatus,
} from "./notificationPermissionPort";
import { createPushRegistrationBook, type PushRegistrationBook } from "./pushRegistrationBook";
import { useLiveStatusSync } from "./useLiveStatusSync";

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

describe("live status with no choice made", () => {
  it("is followed where the computer can send to this phone", async () => {
    const computer = connection({ push: CAN_SEND });
    const android = phone("android");

    await open(android.permission, computer);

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

    const { show } = await open(android.permission, computer);
    await show(computer);

    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();
    expect(android.endLiveStatus).not.toHaveBeenCalled();
    // A registration the computer kept from earlier would go on sending.
    expect(computer.clears()).toBe(1);
    // Only a choice to turn it off takes a computer off the followed list.
    expect(android.setLiveStatusHosts).toHaveBeenLastCalledWith([hostId]);

    const reconnected = connection({ push: CANNOT_SEND });
    await show(reconnected);
    expect(reconnected.clears()).toBe(1);
    expect(computer.clears()).toBe(1);
  });

  it("is drawn by the iPhone itself where the computer cannot send, and nothing is registered", async () => {
    const computer = connection({ push: CANNOT_SEND });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show, preferences } = await open(iphone.permission, computer);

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
    const { show } = await open(iphone.permission, connection({ push: CANNOT_SEND }));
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

    await open({ ...iphone.permission, liveStatusSupported: false }, computer);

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

    const { show } = await open(android.permission, computer);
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

    await open(android.permission, computer);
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

  it("tells the computer again after a clear it did not take, once the wait is over", async () => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    await preferences.set(hostId, { liveStatus: false });
    const answers = { push: CAN_SEND as unknown, clears: false };
    const computer = connection(answers);
    const android = phone("android");
    const clock = vi.spyOn(Date, "now");
    const startedAt = Date.parse(occurredAt);
    clock.mockReturnValue(startedAt);

    const { show } = await open(android.permission, computer, preferences);
    expect(computer.clears()).toBe(1);

    answers.clears = true;
    clock.mockReturnValue(startedAt + 29_999);
    await show(computer);
    expect(computer.clears()).toBe(1);

    clock.mockReturnValue(startedAt + 30_000);
    await show(computer);
    expect(computer.clears()).toBe(2);
    await show(computer);
    expect(computer.clears()).toBe(2);
  });
});

describe("an iPhone a computer can start the Live Activity on", () => {
  it("hands the computer its start token and draws no card of its own", async () => {
    const computer = connection({ push: CAN_SEND, delivery: "starts" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { preferences } = await open(iphone.permission, computer);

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

    await open(iphone.permission, reached, undefined, book);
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

    await open(iphone.permission, computer);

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
    { what: "cannot send to it", delivery: "none" as const },
    { what: "predates the answer", delivery: undefined },
  ])("draws its own card for a computer that $what", async ({ delivery }) => {
    const preferences = createLiveStatusPreferencesStore(memoryStorage());
    // Turned on by the person, so it is followed whatever the computer can send.
    await preferences.set(hostId, { liveStatus: true });
    const computer = connection({
      push: delivery === "none" ? CANNOT_SEND : CAN_SEND,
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

    const { show } = await open(iphone.permission, computer);
    const failed = iphone.setLiveStatusHosts.mock.calls.length;
    expect(failed).toBeGreaterThan(0);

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

    const { show } = await open(iphone.permission, { ...computer, hosts: both });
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

    const { show } = await open(iphone.permission, computer);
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

    const { show } = await open(iphone.permission, computer);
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
    await preferences.set(hostId, { threadTitles: true });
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
    await preferences.set(hostId, { threadTitles: true });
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

    const { show } = await open(android.permission, { ...computer, rows: failedRun });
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

    const { show } = await open(iphone.permission, computer);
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

    const { show } = await open(iphone.permission, { ...computer, rows: finished });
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
    const later = await open(none.permission, { ...computer, rows: finished });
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

    const { show } = await open(android.permission, computer);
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
    const { show } = await open(android.permission, computer);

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

    const { show } = await open(android.permission, computer);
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

    const { show } = await open(iphone.permission, { ...opening, rows: [], keptListRead: false });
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
    const { show } = await open(iphone.permission, computer);
    await show({ ...computer, health: "unauthorized" });
    expect(hostsOf(iphone.writeWidgetSnapshot.mock.calls.at(-1))).toEqual([]);
  });
});

describe("a computer's answer about who starts the card", () => {
  it("is asked for again over the connection that replaced the one it came back on", async () => {
    const first = connection({ push: CAN_SEND, delivery: "starts", holds: true });
    const second = connection({ push: CAN_SEND, delivery: "updates" });
    const iphone = phone("ios", { startToken: "start-token-1" });

    const { show } = await open(iphone.permission, first);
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

    await open(android.permission, computer);

    expect(computer.registrations).toEqual([]);
    expect(android.updateLiveStatus).not.toHaveBeenCalled();
    expect(computer.clears()).toBe(1);
  });
});
