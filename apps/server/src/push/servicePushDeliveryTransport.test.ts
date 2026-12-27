// Verifies what a computer with no push key of its own gives a notification
// service: an alert only its phone can read, a card that names neither a
// thread nor the computer, and nothing at all unless somebody here chose it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { decodeStableHostId, decodeUtcTimestamp, type UtcTimestamp } from "@octant/contracts";
import type { PhoneNotificationRefusalCode } from "@octant/contracts/phone-notification-service";
import {
  buildPushAlert,
  LIVE_STATUS_LIMITS,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";
import {
  LiveStatusDeliveryService,
  type LiveStatusHostSnapshot,
} from "../remote/liveStatusDeliveryService";
import { createPushNotificationTokenStore } from "../remote/pushNotificationTokenStore";
import { createDirectPushDeliveryTransport } from "./directPushDeliveryTransport";
import { notificationServiceStandIn } from "./phoneNotificationService.test-support";
import { PhoneNotificationServiceClient } from "./phoneNotificationServiceClient";
import { PushSenderService, PUSH_SENDER_SETTING_FILE } from "./pushSenderService";
import { createRoutedPushDeliveryTransport } from "./routedPushDeliveryTransport";
import { openSealedPushText, phoneTextKeys } from "./sealedPushText.test-support";
import { createServicePushDeliveryTransport } from "./servicePushDeliveryTransport";

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const deviceId = "22222222-2222-4222-8222-222222222222";
const device = { hostId: String(hostId), deviceId };
const window = { kind: "local-window" } as const;
const startMs = Date.parse("2026-12-27T08:00:00.000Z");
const connect = "https://connect.example";
const other = "https://other.example";
const token = "ab".repeat(32);
const preferences = {
  approvalNeeded: true,
  waiting: true,
  completion: true,
  failure: true,
  threadTitles: true,
};

/**
 * One computer as the server wires it, with Apple and Google replaced by a
 * sender that writes down what it is asked, and services at two addresses.
 */
function setup(
  options: {
    readonly builtIn?: boolean;
    readonly setting?: unknown;
    /** False where this computer holds no push key of its own. */
    readonly ownKey?: boolean;
  } = {},
) {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-service-push-"));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  const settingFile = join(dataDirectory, PUSH_SENDER_SETTING_FILE);
  if (options.setting !== undefined) {
    mkdirSync(dirname(settingFile), { recursive: true });
    writeFileSync(settingFile, JSON.stringify(options.setting), { mode: 0o600 });
  }
  const services = [
    notificationServiceStandIn(connect),
    notificationServiceStandIn(other),
  ] as const;
  const world = {
    nowMs: startMs,
    snapshot: {
      counts: { needsYou: 0, failed: 0, working: 0, done: 0 },
      rows: [],
    } as LiveStatusHostSnapshot,
  };
  const client = new PhoneNotificationServiceClient({
    fetch: (url, init) =>
      (services.find((entry) => url.startsWith(`${entry.address}/`)) ?? services[0]).fetch(
        url,
        init,
      ),
    now: () => world.nowMs,
  });
  const credentials = new Map<string, string>();
  const open = () =>
    new PushSenderService({
      dataDirectory,
      credentials: {
        has: async (ref: string) => credentials.has(ref),
        set: async (ref: string, value: string) => void credentials.set(ref, value),
        resolve: async (ref: string) => credentials.get(ref) ?? "",
        delete: async (ref: string) => void credentials.delete(ref),
      } as never,
      ...(options.builtIn === false ? {} : { builtInService: connect }),
      servicePlatforms: (address) => client.platforms(address),
    });
  const pushSender = open();
  const store = createPushNotificationTokenStore({
    dataDirectory,
    journal: {
      append: (_entry, hooks) => {
        hooks?.beforeEvents?.({} as never);
        return { globalSequences: [1], aggregateVersion: 1 } as never;
      },
      aggregateVersions: () => [],
    },
    uuid: () => "00000000-0000-4000-8000-000000000001",
    hostActorId: "host-actor",
  });
  const apple: string[] = [];
  const channel = { id: "own-channel", environment: "production", bundleId: "app.octant.mobile" };
  const eventOf = (message: CheckedPushMessageV2) =>
    message.type === "live-status" ? message.liveStatus.event : "alert";
  const transport = createRoutedPushDeliveryTransport({
    pushSender,
    ownKey: createDirectPushDeliveryTransport({
      pushSender: {
        enabled: () => pushSender.enabled(),
        hasAnyCredentialSync: () => options.ownKey !== false,
        hasCredentialSync: () => options.ownKey !== false,
      },
      sender: {
        sendDetailed: async ({ message }) => {
          apple.push(`send ${eventOf(message)}`);
          return { outcome: "accepted" };
        },
        liveActivityChannels: {
          create: async () => {
            apple.push("create");
            return { outcome: "created", channel: channel as never };
          },
          start: async () => {
            apple.push("start");
            return { outcome: "accepted" };
          },
          broadcast: async ({ message }) => {
            apple.push(`broadcast ${eventOf(message)}`);
            return { outcome: "accepted" };
          },
          remove: async () => {
            apple.push("remove");
            return "removed";
          },
        },
      },
    }),
    service: createServicePushDeliveryTransport({
      pushSender,
      client,
      textKey: ({ token: destination, ...from }) => {
        const registration = store.get(from);
        return registration?.token === destination ? registration.textKey : undefined;
      },
    }),
  });
  const register = (extra: { readonly token?: string; readonly textKey?: string } = {}) =>
    store.register({
      ...device,
      platform: "ios",
      token: extra.token ?? token,
      preferences,
      ...(extra.textKey === undefined ? {} : { textKey: extra.textKey }),
      now: new Date(world.nowMs).toISOString(),
    });
  const alert = buildPushAlert({
    source: "thread",
    kind: "completion",
    threadId: "33333333-3333-4333-8333-333333333333",
    mode: "code",
    computerLabel: "Studio Mac",
    threadTitle: "Untangle the ferry timetable",
    projectName: "Harbour",
    threadTitles: true,
    hostId,
    collapseId: "A".repeat(22),
    sequence: 1,
    occurredAt: decodeUtcTimestamp("2026-12-27T08:00:00.000Z"),
    heldSecrets: { status: "ready", values: [] },
  });
  const sendAlert = (to = token) =>
    transport.send({ destination: { deviceId, platform: "ios", token: to }, message: alert });
  return {
    pushSender,
    /** The same data directory read again, as a restarted computer reads it. */
    reopen: open,
    stored: () => JSON.parse(readFileSync(settingFile, "utf8")) as unknown,
    service: services[0],
    otherService: services[1],
    world,
    client,
    store,
    transport,
    apple,
    register,
    alert,
    sendAlert,
  };
}

const failed = (category: string, retryable = true) => ({ kind: "failed", retryable, category });

describe("how a computer sends to its phones", () => {
  it("uses the service Octant comes with until somebody here says otherwise, and asks nobody on its own", async () => {
    const { pushSender, service, transport } = setup();
    expect(await pushSender.status()).toMatchObject({
      enabled: true,
      route: "service",
      service: connect,
      builtInService: connect,
    });
    expect(transport.providerDelivery()).toBe("available");
    expect(service.requests).toEqual([]);

    expect(await pushSender.pushStatusForPhone(false)).toEqual({
      status: "available",
      platforms: { ios: true, android: true },
      service: connect,
    });
    expect(service.requests).toEqual([{ kind: "about" }]);
  });

  it("sends through nothing where Octant comes with no service", async () => {
    const { pushSender, transport } = setup({ builtIn: false });
    expect(await pushSender.status()).toEqual({
      enabled: false,
      route: "own-key",
      environment: "production",
      ios: "not-stored",
      android: "not-stored",
    });
    expect(transport.providerDelivery()).toBe("unavailable");
    expect(await pushSender.setRoute({ route: "service" }, window)).toEqual({
      status: "refused",
      kind: "no-service",
    });
    expect((await pushSender.status()).route).toBe("own-key");
  });

  it("goes on with its own keys on a computer set up before there was a choice", async () => {
    const { pushSender, stored } = setup({
      setting: { enabled: true, environment: "development" },
    });
    expect(await pushSender.status()).toMatchObject({
      enabled: true,
      route: "own-key",
      environment: "development",
    });
    expect(pushSender.allowsForwarding()).toBe(true);
    // A switch that was off stays off: the service does not turn it on.
    const off = setup({ setting: { enabled: false, environment: "production" } });
    expect(await off.pushSender.pushStatusForPhone(false)).toEqual({
      status: "unavailable",
      reason: "off",
    });
    expect(await pushSender.setRoute({ route: "service" }, window)).toEqual({ status: "changed" });
    expect(stored()).toEqual({ enabled: true, environment: "development", route: "service" });
  });

  it("keeps an address only once a notification service answers there, and through a restart", async () => {
    const { pushSender, reopen, otherService, service, stored, transport } = setup({
      builtIn: false,
    });
    const choose = () => pushSender.setRoute({ route: "service", address: other }, window);
    otherService.world.down = true;
    expect(await choose()).toEqual({ status: "refused", kind: "service-unreachable" });
    otherService.world.down = false;
    otherService.world.stranger = true;
    expect(await choose()).toEqual({ status: "refused", kind: "service-unreachable" });
    otherService.world.stranger = false;
    expect(await choose()).toEqual({ status: "changed" });
    // The choice alone turns nothing on.
    expect(transport.providerDelivery()).toBe("unavailable");
    pushSender.setEnabled(true, window);
    expect(stored()).toEqual({
      enabled: true,
      environment: "production",
      route: "service",
      service: other,
    });
    expect(await reopen().status()).toMatchObject({ enabled: true, service: other });
    expect(await pushSender.setRoute({ route: "own-key" }, window)).toEqual({ status: "changed" });
    expect(stored()).toEqual({ enabled: true, environment: "production", route: "own-key" });
    expect(service.requests).toEqual([]);
  });

  it("tells a phone the truth when its service does not answer or cannot reach it", async () => {
    const { pushSender, service, world } = setup();
    service.world.down = true;
    expect(await pushSender.pushStatusForPhone(false)).toEqual({
      status: "unavailable",
      reason: "service-unreachable",
    });
    service.world.down = false;
    service.world.platforms = { ios: false, android: false };
    expect(await pushSender.pushStatusForPhone(false)).toEqual({
      status: "unavailable",
      reason: "no-credentials",
    });
    // The operator added the Apple key. The answer is asked for again in time.
    service.world.platforms = { ios: true, android: false };
    world.nowMs += 11 * 60_000;
    expect(await pushSender.pushStatusForPhone(false)).toMatchObject({
      platforms: { ios: true, android: false },
    });
  });

  it("sends another computer's notifications with its own keys or not at all", async () => {
    const { pushSender } = setup();
    expect(pushSender.enabled()).toBe(true);
    expect(pushSender.allowsForwarding()).toBe(false);
    expect(await pushSender.statusForOtherComputer()).toEqual({
      status: "unavailable",
      reason: "off",
    });
  });
});

describe("an alert through a notification service", () => {
  it("carries its words sealed to the phone, and nothing a service could read", async () => {
    const { register, sendAlert, service } = setup();
    const phone = phoneTextKeys();
    register({ textKey: phone.textKey });
    expect(await sendAlert()).toEqual({ kind: "delivered" });

    const [request] = service.requests;
    if (request?.kind !== "alert" || request.body.sealed === undefined) {
      throw new Error("the alert was not sealed");
    }
    expect(request.body).toMatchObject({ platform: "ios", token, collapseId: "A".repeat(22) });
    expect(
      openSealedPushText({ sealed: request.body.sealed, recipient: phone.privateKey, ...device }),
    ).toEqual({
      v: 2,
      kind: "completion",
      hostId: String(hostId),
      threadId: "33333333-3333-4333-8333-333333333333",
      mode: "code",
      title: expect.stringContaining("Untangle the ferry timetable"),
      body: expect.stringContaining("Studio Mac"),
    });
    const everythingSent = service.sent.join("\n");
    for (const word of ["ferry", "Harbour", "Studio", "completion", String(hostId), deviceId]) {
      expect(everythingSent).not.toContain(word);
    }
  });

  it("says nothing at all to a phone whose app gave no key for its words", async () => {
    const { register, sendAlert, service, store } = setup();
    register();
    expect(await sendAlert()).toEqual({ kind: "delivered" });
    const phone = phoneTextKeys();
    register({ textKey: phone.textKey });
    // A key given with one token is not used for another phone's.
    expect(await sendAlert("cd".repeat(32))).toEqual({ kind: "delivered" });
    // An older app on the same phone takes the key away again.
    register();
    expect(store.get(device)?.textKey).toBeUndefined();
    expect(await sendAlert()).toEqual({ kind: "delivered" });
    expect(service.requests).toHaveLength(3);
    for (const request of service.requests) {
      expect(request.kind === "alert" && request.body.sealed).toBeUndefined();
    }
    expect(service.sent.join("\n")).not.toContain("ferry");
  });

  it("names what went wrong, and never falls back to the computer's own keys", async () => {
    const { apple, register, sendAlert, service } = setup();
    register();
    const outcomes: ReadonlyArray<readonly [PhoneNotificationRefusalCode, unknown]> = [
      ["destination-gone", { kind: "destination-gone" }],
      ["too-many", failed("service-busy")],
      ["wrong-app", failed("service-wrong-app", false)],
      ["not-offered", failed("service-not-offered", false)],
      ["platform-throttled", failed("platform-throttled")],
      ["platform-unreachable", failed("platform-unreachable")],
      ["malformed", failed("service-failed")],
      ["failed", failed("service-failed")],
    ];
    for (const [code, result] of outcomes) {
      service.world.refuse = code;
      expect(await sendAlert(), code).toEqual(result);
    }
    service.world.down = true;
    expect(await sendAlert()).toEqual(failed("service-unreachable"));
    service.world.down = false;
    service.world.stranger = true;
    expect(await sendAlert()).toEqual(failed("service-unreachable"));
    expect(apple).toEqual([]);
  });

  it("sends nothing with phone notifications off or a request already answered", async () => {
    const { alert, pushSender, register, sendAlert, service, transport } = setup();
    register();
    expect(
      await transport.send({
        destination: { deviceId, platform: "ios", token },
        message: alert,
        pendingRequest: true,
        current: () => false,
      }),
    ).toEqual(failed("provider-unavailable", false));
    pushSender.setEnabled(false, window);
    expect(await sendAlert()).toEqual(failed("provider-unavailable", false));
    expect(service.requests).toEqual([]);
  });
});

describe("a card through a notification service", () => {
  const working: LiveStatusHostSnapshot = {
    counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
    rows: [
      {
        threadId: "33333333-3333-4333-8333-333333333333",
        mode: "code",
        status: "working",
        title: "Untangle the ferry timetable",
        projectName: "Harbour",
        updatedAt: "2026-12-27T08:00:00.000Z" as UtcTimestamp,
      },
    ],
  };
  const waiting: LiveStatusHostSnapshot = {
    counts: { needsYou: 1, failed: 0, working: 0, done: 0 },
    rows: [{ ...working.rows[0]!, status: "needs-input" }],
  };
  const resting: LiveStatusHostSnapshot = {
    counts: { needsYou: 0, failed: 0, working: 0, done: 0 },
    rows: [],
  };

  function withCard(
    options: {
      readonly threadTitles?: boolean;
      readonly ownKey?: boolean;
      /** False where the phone's person has not turned notifications on. */
      readonly turnedOn?: boolean;
    } = {},
  ) {
    const computer = setup(options.ownKey === undefined ? {} : { ownKey: options.ownKey });
    const { world, store, transport } = computer;
    if (options.turnedOn !== false) {
      store.register({
        ...device,
        platform: "ios",
        token,
        preferences: { ...preferences, threadTitles: options.threadTitles === true },
        now: new Date(world.nowMs).toISOString(),
      });
    }
    const live = new LiveStatusDeliveryService({
      registrations: store,
      transport,
      hasStanding: () => true,
      readSnapshot: () => world.snapshot,
      computerLabel: () => "Studio Mac",
      readHeldSecrets: async () => ({ status: "ready", values: [] }),
      now: () => world.nowMs,
    });
    onTestFinished(() => live.stop());
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) await live.flush();
    };
    const change = async (snapshot: LiveStatusHostSnapshot, afterMs = 0) => {
      world.nowMs += afterMs;
      world.snapshot = snapshot;
      live.refreshAll();
      await settle();
    };
    const enter = async () => {
      store.registerLiveStatus({
        ...device,
        platform: "ios",
        pushToStartToken: "ef".repeat(32),
        ...(options.threadTitles === undefined ? {} : { threadTitles: options.threadTitles }),
        now: new Date(world.nowMs).toISOString(),
      });
      const starts = await live.prepareStartByPush(device);
      await settle();
      return starts;
    };
    /** The cards and their updates, in the order the service got them. */
    const cardsAt = (service: typeof computer.service) =>
      service.requests.flatMap((request) =>
        request.kind === "card" || request.kind === "card-update"
          ? [`${request.body.liveStatus.event} ${request.body.card}`]
          : [],
      );
    return { ...computer, live, settle, change, enter, cardsAt };
  }

  it("starts, moves and ends on one secret, and says neither a name nor the computer's", async () => {
    const { apple, change, cardsAt, enter, service } = withCard();
    expect(await enter()).toBe(true);
    await change(working);
    await change(waiting, 60_000);
    await change(resting, 60_000);
    await change(resting, LIVE_STATUS_LIMITS.idleEndAfterMs);
    const [card] = service.cards;
    expect(cardsAt(service)).toEqual([
      `start ${card}`,
      `update ${card}`,
      `update ${card}`,
      `end ${card}`,
    ]);
    const everythingSent = service.sent.join("\n");
    for (const word of ["ferry", "Harbour", "Studio", deviceId]) {
      expect(everythingSent).not.toContain(word);
    }
    expect(everythingSent).toContain("Your computer");
    // The next work gets a card of its own.
    await change(working, 60_000);
    expect(service.cards.size).toBe(2);
    expect(apple).toEqual([]);
  });

  it("says nothing of a phone whose person has not turned notifications on", async () => {
    const { apple, change, enter, live, pushSender, service, settle, store, world } = withCard({
      turnedOn: false,
    });
    expect(await enter()).toBe(false);
    await change(working);
    await change(waiting, 60_000);
    // Nor of a card the phone drew itself.
    store.registerLiveStatus({
      ...device,
      platform: "ios",
      activityToken: "0a".repeat(32),
      now: new Date(world.nowMs).toISOString(),
    });
    await change(working, 60_000);
    live.endDeviceBestEffort(device);
    await settle();
    expect(await pushSender.pushStatusForPhone(false, deviceId)).toMatchObject({
      service: connect,
    });
    // All the service heard is the question of what it can send.
    expect(service.requests).toEqual([{ kind: "about" }]);
    expect(apple).toEqual([]);
  });

  it("names threads and the computer where the person turned names on for the phone", async () => {
    const { change, enter, service } = withCard({ threadTitles: true });
    await enter();
    await change(working);
    const started = service.requests.find((request) => request.kind === "card");
    expect(started?.kind === "card" && started.body.liveStatus).toMatchObject({
      computerName: "Studio Mac",
      rows: [{ title: "Untangle the ferry timetable", projectName: "Harbour" }],
    });
  });

  it("says it starts the card only where the service answers and can send to iPhones", async () => {
    const quiet = withCard();
    quiet.service.world.down = true;
    expect(await quiet.enter()).toBe(false);
    const androidOnly = withCard();
    androidOnly.service.world.platforms = { ios: false, android: true };
    expect(await androidOnly.enter()).toBe(false);
  });

  it("treats a start nobody answered as a card that may be there", async () => {
    const { change, cardsAt, enter, service, store } = withCard();
    await enter();
    service.world.down = true;
    await change(working);
    expect(store.getLiveStatus(device)?.remoteActivityStartedAt).toBeUndefined();
    const [lost] = store.listRetiredLiveStatusChannels();
    expect(lost).toMatchObject({
      channel: { service: connect },
      cardStartedAt: expect.any(String),
    });
    service.world.down = false;
    await change(working, LIVE_STATUS_LIMITS.startMinIntervalMs);
    const [next] = service.cards;
    expect(next).not.toBe(lost?.channel.id);
    expect(cardsAt(service)).toContain(`start ${next}`);
  });

  it("starts a new card when the service no longer has the one it was updating", async () => {
    const { change, cardsAt, enter, service } = withCard();
    await enter();
    await change(working);
    const [first] = service.cards;
    service.cards.clear();
    await change(waiting, 60_000);
    await change(waiting, LIVE_STATUS_LIMITS.startMinIntervalMs);
    const [second] = service.cards;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect(cardsAt(service).at(-1)).toBe(`start ${second}`);
  });

  it("ends a card where it was started when the person changes how the computer sends", async () => {
    const { apple, change, cardsAt, enter, otherService, pushSender, service } = withCard();
    await enter();
    await change(working);
    const [card] = service.cards;

    await pushSender.setRoute({ route: "own-key" }, window);
    await change(waiting, 60_000);
    await change(waiting, LIVE_STATUS_LIMITS.startMinIntervalMs);
    expect(cardsAt(service)).toEqual([`start ${card}`, `end ${card}`]);
    expect(service.sent.join("\n")).not.toContain("Studio");
    expect(apple).toEqual(["create", "start"]);

    await pushSender.setRoute({ route: "service", address: other }, window);
    await change(working, 60_000);
    await change(working, LIVE_STATUS_LIMITS.startMinIntervalMs);
    expect(apple).toContain("broadcast end");
    expect(cardsAt(otherService)).toEqual([`start ${[...otherService.cards][0]}`]);
    expect(cardsAt(service)).toHaveLength(2);
  });

  it("ends a card where it was started when the way chosen instead reaches no iPhone", async () => {
    const noKey = withCard({ ownKey: false });
    await noKey.enter();
    await noKey.change(working);
    const [first] = noKey.service.cards;
    await noKey.pushSender.setRoute({ route: "own-key" }, window);
    await noKey.change(waiting, 60_000);
    expect(noKey.cardsAt(noKey.service)).toEqual([`start ${first}`, `end ${first}`]);

    const androidOnly = withCard();
    await androidOnly.enter();
    await androidOnly.change(working);
    const [second] = androidOnly.service.cards;
    androidOnly.otherService.world.platforms = { ios: false, android: true };
    await androidOnly.pushSender.setRoute({ route: "service", address: other }, window);
    await androidOnly.change(waiting, 60_000);
    expect(androidOnly.cardsAt(androidOnly.service)).toEqual([`start ${second}`, `end ${second}`]);
    expect(androidOnly.cardsAt(androidOnly.otherService)).toEqual([]);
  });

  it("takes its card back when phone notifications are turned off", async () => {
    const { change, cardsAt, enter, pushSender, service } = withCard();
    await enter();
    await change(working);
    const [card] = service.cards;
    pushSender.setEnabled(false, window);
    await change(working, 1_000);
    expect(cardsAt(service)).toEqual([`start ${card}`, `end ${card}`]);
    expect(service.sent.join("\n")).not.toContain("Studio");
  });

  it("follows a card the phone started itself, and leaves its names out too", async () => {
    const { change, live, service, settle, store, world } = withCard();
    store.registerLiveStatus({
      ...device,
      platform: "ios",
      activityToken: "0a".repeat(32),
      now: new Date(world.nowMs).toISOString(),
    });
    await change(working);
    live.endDeviceBestEffort(device);
    await settle();
    expect(
      service.requests.map((request) =>
        request.kind === "live-status" ? request.body.liveStatus.event : request.kind,
      ),
    ).toEqual(["update", "end"]);
    expect(service.sent.join("\n")).not.toContain("Studio");
  });
});

describe("the notification service's address", () => {
  it("is asked with no redirect followed, no account named and no more read than an answer needs", async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) => new Response("x".repeat(10_000)),
    );
    const client = new PhoneNotificationServiceClient({ fetch, now: () => startMs });
    expect(await client.platforms(connect)).toBeUndefined();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${connect}/notifications/v1/about`);
    expect(init).toMatchObject({ method: "GET", redirect: "error" });
    expect(init.headers).toEqual({ accept: "application/json" });
  });
});
