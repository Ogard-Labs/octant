import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { Journal } from "../persistence/journal";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  createPushNotificationTokenStore,
  PUSH_REGISTRATIONS_FILE,
  pushDestinationStands,
  pushRegistrationClearReasonFor,
} from "./pushNotificationTokenStore";

const hostId = "11111111-1111-4111-8111-111111111111";
const phone = "22222222-2222-4222-8222-222222222222";
const tablet = "33333333-3333-4333-8333-333333333333";
const hostActorId = "00000000-0000-4000-8000-000000000002";
const now = "2026-10-26T12:00:00.000Z";
const allKinds = {
  approvalNeeded: true,
  waiting: true,
  failure: true,
  completion: true,
  threadTitles: false,
};
const directories: string[] = [];
const connections: SqliteConnection[] = [];

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function host(dataDirectory = mkdtempSync(join(tmpdir(), "octant-push-registrations-"))) {
  directories.push(dataDirectory);
  const connection = openSqlite(join(dataDirectory, "store.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  let counter = 0;
  const open = () =>
    createPushNotificationTokenStore({
      dataDirectory,
      journal,
      hostActorId,
      uuid: () => `44444444-4444-4444-8444-${String(++counter).padStart(12, "0")}`,
    });
  const journaled = () =>
    connection
      .prepare(
        "SELECT event_name, payload_json, actor_json FROM event_journal WHERE aggregate_type = 'remote-push-registration' ORDER BY global_sequence",
      )
      .all() as ReadonlyArray<{
      readonly event_name: string;
      readonly payload_json: string;
      readonly actor_json: string | null;
    }>;
  return { dataDirectory, connection, journal, open, journaled };
}

describe("push registrations on the host", () => {
  it("keeps a v2 registration across a restart in an owner-only file the journal never holds the token of", () => {
    const first = host();
    const store = first.open();
    expect(
      store.register({
        hostId,
        deviceId: phone,
        platform: "ios",
        token: "apns-secret-1",
        preferences: allKinds,
        now,
      }),
    ).toEqual({ result: "registered" });

    const restarted = first.open();
    expect(restarted.get({ hostId, deviceId: phone })).toEqual({
      version: 2,
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "apns-secret-1",
      preferences: allKinds,
      collapseKey: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      updatedAt: now,
    });
    const file = join(first.dataDirectory, PUSH_REGISTRATIONS_FILE);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(first.dataDirectory, "remote")).mode & 0o777).toBe(0o700);

    const events = first.journaled();
    expect(events.map((event) => event.event_name)).toEqual([
      "remote.push-registration-recorded@1",
    ]);
    expect(JSON.parse(events[0]?.payload_json ?? "{}")).toEqual({
      hostId,
      deviceId: phone,
      platform: "ios",
      change: "added",
      recordedAt: now,
    });
    expect(JSON.stringify(events)).not.toContain("apns-secret-1");
  });

  it("keeps the phone's key for sealed words across a restart, and follows a change of it", () => {
    const first = host();
    const store = first.open();
    const textKey = "k".repeat(43);
    const register = (key?: string) =>
      store.register({
        hostId,
        deviceId: phone,
        platform: "ios",
        token: "apns-secret-1",
        preferences: allKinds,
        ...(key === undefined ? {} : { textKey: key }),
        now,
      }).result;
    const held = () => first.open().get({ hostId, deviceId: phone })?.textKey;
    expect(register()).toBe("registered");
    expect(held()).toBeUndefined();
    expect(register(textKey)).toBe("registered");
    expect(register(textKey)).toBe("already-registered");
    expect(held()).toBe(textKey);
    // An app that sends none cannot open what is sealed to the old key.
    expect(register()).toBe("registered");
    expect(held()).toBeUndefined();
  });

  it("clears legacy v1 registrations carrying notificationPublicKey on upgrade as destination-gone", () => {
    const first = host();
    mkdirSync(join(first.dataDirectory, "remote"), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(first.dataDirectory, PUSH_REGISTRATIONS_FILE),
      JSON.stringify({
        version: 1,
        registrations: [
          {
            hostId,
            deviceId: phone,
            platform: "ios",
            token: "v1.k1.legacy-capability",
            notificationPublicKey: "MJaD3ARvNKlDGKOdP1uw2ORQnq9V7CJeVRT9Xg09h3E",
            preferences: allKinds,
            collapseKey: "A".repeat(43),
            updatedAt: now,
          },
        ],
      }),
      { mode: 0o600 },
    );

    const upgraded = first.open();
    expect(upgraded.listDestinations()).toEqual([]);
    expect(existsSync(join(first.dataDirectory, PUSH_REGISTRATIONS_FILE))).toBe(false);
    const events = first.journaled();
    expect(events.map((event) => event.event_name)).toEqual(["remote.push-registration-cleared@1"]);
    expect(JSON.parse(events[0]?.payload_json ?? "{}")).toMatchObject({
      hostId,
      deviceId: phone,
      reason: "destination-gone",
    });
  });

  it("tracks preference changes including threadTitles and newDevices without exposing tokens", () => {
    const { open, journaled } = host();
    const store = open();
    const base = { hostId, deviceId: phone, platform: "ios" as const, token: "phone-token", now };
    expect(store.register({ ...base, preferences: allKinds })).toEqual({ result: "registered" });
    const collapseKey = store.get({ hostId, deviceId: phone })?.collapseKey;
    expect(store.register({ ...base, preferences: { ...allKinds, threadTitles: true } })).toEqual({
      result: "registered",
    });
    expect(
      store.register({
        ...base,
        preferences: { ...allKinds, threadTitles: true, newDevices: false },
      }),
    ).toEqual({ result: "registered" });
    expect(
      store.register({
        ...base,
        preferences: { ...allKinds, threadTitles: true, newDevices: false },
      }),
    ).toEqual({ result: "already-registered" });

    const restarted = open().get({ hostId, deviceId: phone });
    expect(restarted?.preferences).toEqual({ ...allKinds, threadTitles: true, newDevices: false });
    expect(restarted?.collapseKey).toBe(collapseKey);

    const events = journaled();
    expect(
      events.map((event) => (JSON.parse(event.payload_json) as Record<string, unknown>).change),
    ).toEqual(["added", "changed", "changed"]);
    const journal = JSON.stringify(events);
    for (const secret of [collapseKey ?? "missing", "phone-token"]) {
      expect(journal).not.toContain(secret);
    }
  });

  it("narrows a remote folder another remote file left open before it writes a token there", () => {
    const { dataDirectory, open } = host();
    mkdirSync(join(dataDirectory, "remote"), { mode: 0o755 });
    chmodSync(join(dataDirectory, "remote"), 0o755);
    open().register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      preferences: allKinds,
      now,
    });
    expect(statSync(join(dataDirectory, "remote")).mode & 0o777).toBe(0o700);
  });

  it("writes the token only into its own owner-only file when a crashed write left a link in the staging place", () => {
    const { dataDirectory, open } = host();
    mkdirSync(join(dataDirectory, "remote"), { mode: 0o700 });
    const elsewhere = join(dataDirectory, "elsewhere.json");
    writeFileSync(elsewhere, "");
    chmodSync(elsewhere, 0o644); // The process umask may otherwise make both files owner-only.
    const file = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
    symlinkSync(elsewhere, `${file}.${process.pid}.tmp`);

    open().register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      preferences: allKinds,
      now,
    });

    expect(readFileSync(elsewhere, "utf8")).toBe("");
    expect(statSync(elsewhere).mode & 0o777).toBe(0o644);
    expect(lstatSync(file).isFile()).toBe(true);
    expect(lstatSync(file).mode & 0o777).toBe(0o600);
    expect(open().get({ hostId, deviceId: phone })?.token).toBe("phone-token");
  });

  it("journals an add, a change, and a clear once each, and a repeat of any of them not at all", () => {
    const { open, journaled, dataDirectory } = host();
    const store = open();
    const base = { hostId, deviceId: phone, platform: "ios" as const, preferences: allKinds, now };
    expect(store.register({ ...base, token: "token-a" })).toEqual({ result: "registered" });
    expect(store.register({ ...base, token: "token-a" })).toEqual({
      result: "already-registered",
    });
    expect(store.register({ ...base, token: "token-b" })).toEqual({ result: "registered" });
    expect(store.clear({ hostId, deviceId: phone, reason: "device-cleared", now })).toEqual({
      result: "cleared",
    });
    expect(store.clear({ hostId, deviceId: phone, reason: "device-cleared", now })).toEqual({
      result: "already-cleared",
    });

    const events = journaled();
    expect(
      events.map((event) => {
        const payload = JSON.parse(event.payload_json) as Record<string, unknown>;
        return payload.change ?? payload.reason;
      }),
    ).toEqual(["added", "changed", "device-cleared"]);
    expect(events.map((event) => JSON.parse(event.actor_json ?? "{}"))).toEqual(
      events.map(() => ({ kind: "remote-device", actorId: phone, deviceId: phone })),
    );
    expect(JSON.stringify(events)).not.toMatch(/token-[ab]/);
    expect(existsSync(join(dataDirectory, PUSH_REGISTRATIONS_FILE))).toBe(false);
    expect(open().get({ hostId, deviceId: phone })).toBeUndefined();
  });

  it("journals an owner's stop from the desktop as the host's act, not as the device clearing itself", () => {
    const { open, journaled } = host();
    const store = open();
    store.register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      preferences: allKinds,
      now,
    });
    expect(store.clear({ hostId, deviceId: phone, reason: "owner-stopped", now })).toEqual({
      result: "cleared",
    });
    const cleared = journaled().at(-1);
    expect(JSON.parse(cleared?.payload_json ?? "{}")).toMatchObject({ reason: "owner-stopped" });
    expect(JSON.parse(cleared?.actor_json ?? "{}")).toEqual({
      kind: "system",
      actorId: hostActorId,
    });
  });

  it("isolates tokens across devices on the same host and clears devices without standing", () => {
    const { open, journaled } = host();
    const store = open();
    store.register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      preferences: allKinds,
      now,
    });
    store.register({
      hostId,
      deviceId: tablet,
      platform: "android",
      token: "tablet-token",
      preferences: allKinds,
      now,
    });

    expect(
      store.clearWithoutStanding({
        hasStanding: (_registeredHostId, deviceId) => deviceId === tablet,
        now,
      }),
    ).toBe(1);
    expect(store.listDeviceIdsForHost(hostId)).toEqual([tablet]);
    expect(store.get({ hostId, deviceId: tablet })?.token).toBe("tablet-token");
    const cleared = journaled().at(-1);
    expect(JSON.parse(cleared?.payload_json ?? "{}")).toMatchObject({
      deviceId: phone,
      reason: "device-without-standing",
    });
    expect(JSON.parse(cleared?.actor_json ?? "{}")).toEqual({
      kind: "system",
      actorId: hostActorId,
    });
  });

  it("keeps no token the journal refused to record and starts empty from an unreadable file", () => {
    const { dataDirectory, journal, connection } = host();
    const store = createPushNotificationTokenStore({
      dataDirectory,
      journal: {
        aggregateVersions: (type) => journal.aggregateVersions(type),
        append: (_input, options) => {
          options?.beforeEvents?.(connection);
          expect(existsSync(join(dataDirectory, PUSH_REGISTRATIONS_FILE))).toBe(true);
          throw new Error("journal unavailable");
        },
      },
      hostActorId,
      uuid: () => "44444444-4444-4444-8444-000000000001",
    });
    expect(() =>
      store.register({
        hostId,
        deviceId: phone,
        platform: "ios",
        token: "refused-token",
        preferences: allKinds,
        now,
      }),
    ).toThrow();
    expect(store.get({ hostId, deviceId: phone })).toBeUndefined();
    expect(existsSync(join(dataDirectory, PUSH_REGISTRATIONS_FILE))).toBe(false);

    const second = host();
    second.open().register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      preferences: allKinds,
      now,
    });
    const file = join(second.dataDirectory, PUSH_REGISTRATIONS_FILE);
    writeFileSync(file, readFileSync(file, "utf8").replace('"ios"', '"windows"'));
    expect(second.open().listDestinations()).toEqual([]);
  });

  it("keeps a registration through a key rotation or listener stop, and clears it on every other credential change", () => {
    expect(pushRegistrationClearReasonFor("credential-rotated")).toBeUndefined();
    expect(pushRegistrationClearReasonFor("credentials-rotated-all")).toBeUndefined();
    expect(pushRegistrationClearReasonFor("listener-disabled")).toBeUndefined();
    expect(pushRegistrationClearReasonFor("signed-out")).toBe("signed-out");
    expect(pushRegistrationClearReasonFor("self-revoked")).toBe("self-revoked");
    expect(pushRegistrationClearReasonFor("pairing-abandoned")).toBe("pairing-abandoned");
    expect(pushRegistrationClearReasonFor("credential-expired")).toBe("credential-expired");
    expect(pushRegistrationClearReasonFor("local-device-revoked")).toBe("device-revoked");
    expect(pushRegistrationClearReasonFor("host-key-recovered")).toBe("device-revoked");
    expect(pushRegistrationClearReasonFor("a-reason-added-later")).toBe("device-revoked");
  });

  it("lets a notification go only to a device whose record under that host is active and unexpired", () => {
    const device = {
      host_id: hostId,
      device_id: phone,
      state: "active",
      expires_at: "2026-11-26T12:00:00.000Z",
    };
    const asked = { hostId, deviceId: phone, now };
    expect(pushDestinationStands([device], asked)).toBe(true);
    expect(pushDestinationStands([{ ...device, state: "revoked" }], asked)).toBe(false);
    expect(pushDestinationStands([{ ...device, state: "expired" }], asked)).toBe(false);
    expect(pushDestinationStands([{ ...device, expires_at: now }], asked)).toBe(false);
    expect(pushDestinationStands([{ ...device, host_id: "local" }], asked)).toBe(false);
    expect(pushDestinationStands([], asked)).toBe(false);
  });
});

describe("live status registrations on the host", () => {
  const channel = {
    id: "Y2hhbm5lbC1vbmU=",
    environment: "production",
    bundleId: "app.octant.mobile",
  } as const;
  const second = { ...channel, id: "Y2hhbm5lbC10d28=" };
  const startedAt = "2026-10-26T11:30:00.000Z";

  function registered() {
    const opened = host();
    const store = opened.open();
    store.registerLiveStatus({
      hostId,
      deviceId: phone,
      platform: "ios",
      pushToStartToken: "start-token",
      threadTitles: true,
      now,
    });
    return { ...opened, store };
  }

  it("keeps the host's own notes through a new registration from the same phone and across a restart", () => {
    const { store, open, dataDirectory, journaled } = registered();
    expect(store.noteLiveStatus({ hostId, deviceId: tablet, startsByPush: true })).toBeUndefined();

    const noted = store.noteLiveStatus({
      hostId,
      deviceId: phone,
      startsByPush: true,
      broadcastChannel: channel,
      remoteActivityStartedAt: startedAt,
    });
    expect(noted).toEqual({
      version: 1,
      hostId,
      deviceId: phone,
      platform: "ios",
      pushToStartToken: "start-token",
      threadTitles: true,
      startsByPush: true,
      broadcastChannel: channel,
      remoteActivityStartedAt: startedAt,
      updatedAt: now,
    });
    // Saying the same again changes nothing, so it writes nothing.
    expect(store.noteLiveStatus({ hostId, deviceId: phone, startsByPush: true })).toBe(noted);
    expect(
      store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: { ...channel } }),
    ).toBe(noted);

    // The same phone's words again are no change. New words replace the
    // phone's fields and leave the host's.
    const again = { hostId, deviceId: phone, platform: "ios", threadTitles: true, now } as const;
    expect(store.registerLiveStatus({ ...again, pushToStartToken: "start-token" })).toEqual({
      result: "already-registered",
    });
    expect(
      store.registerLiveStatus({
        ...again,
        activityToken: "activity-token",
        pushToStartToken: "rotated-start-token",
      }),
    ).toEqual({ result: "registered" });
    expect(store.getLiveStatus({ hostId, deviceId: phone })).toMatchObject({
      activityToken: "activity-token",
      pushToStartToken: "rotated-start-token",
      startsByPush: true,
      broadcastChannel: channel,
      remoteActivityStartedAt: startedAt,
    });
    // A token the phone stops reporting is dropped, not remembered.
    store.registerLiveStatus({ ...again, pushToStartToken: "rotated-start-token" });
    expect(store.getLiveStatus({ hostId, deviceId: phone })?.activityToken).toBeUndefined();
    expect(store.listRetiredLiveStatusChannels()).toEqual([]);

    const reopened = open();
    expect(reopened.getLiveStatus({ hostId, deviceId: phone })).toMatchObject({
      pushToStartToken: "rotated-start-token",
      startsByPush: true,
      broadcastChannel: channel,
      remoteActivityStartedAt: startedAt,
    });
    // The channel is a send right: it lives in the owner-only file and never
    // in the journal.
    const file = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).toContain(channel.id);
    expect(JSON.stringify(journaled())).not.toContain(channel.id);
  });

  it("drops a refused token and ends its own note of a started activity", () => {
    const { store } = registered();
    store.registerLiveStatus({
      hostId,
      deviceId: phone,
      platform: "ios",
      activityToken: "activity-token",
      pushToStartToken: "start-token",
      threadTitles: true,
      now,
    });
    store.noteLiveStatus({ hostId, deviceId: phone, remoteActivityStartedAt: startedAt });
    expect(
      store.noteLiveStatus({ hostId, deviceId: phone, dropActivityToken: true }),
    ).toMatchObject({ pushToStartToken: "start-token", remoteActivityStartedAt: startedAt });
    expect(store.getLiveStatus({ hostId, deviceId: phone })?.activityToken).toBeUndefined();
    const ended = store.noteLiveStatus({
      hostId,
      deviceId: phone,
      remoteActivityStartedAt: null,
      dropPushToStartToken: true,
    });
    expect(ended?.remoteActivityStartedAt).toBeUndefined();
    expect(ended?.pushToStartToken).toBeUndefined();
    expect(ended?.threadTitles).toBe(true);
  });

  it("retires the channel on every path that lets it go, until the host says it is deleted", () => {
    const paths: ReadonlyArray<
      readonly [string, (store: ReturnType<ReturnType<typeof host>["open"]>) => void]
    > = [
      [
        "the phone clears live status",
        (store) => store.clearLiveStatus({ hostId, deviceId: phone }),
      ],
      [
        "the device is cleared with no alert registration",
        (store) => store.clear({ hostId, deviceId: phone, reason: "signed-out", now }),
      ],
      [
        "the device is cleared with an alert registration",
        (store) => {
          store.register({
            hostId,
            deviceId: phone,
            platform: "ios",
            token: "alert-token",
            preferences: allKinds,
            now,
          });
          store.clear({ hostId, deviceId: phone, reason: "device-revoked", now });
        },
      ],
      [
        "the device loses its standing",
        (store) => store.clearWithoutStanding({ hasStanding: () => false, now }),
      ],
      [
        "the host forgets the channel",
        (store) => store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: null }),
      ],
      [
        "the host replaces the channel",
        (store) => store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: second }),
      ],
      [
        "the phone registers as another platform",
        (store) =>
          store.registerLiveStatus({
            hostId,
            deviceId: phone,
            platform: "android",
            channelId: "octant-live-status",
            now,
          }),
      ],
    ];
    for (const [path, act] of paths) {
      const { store, open } = registered();
      store.noteLiveStatus({
        hostId,
        deviceId: phone,
        startsByPush: true,
        broadcastChannel: channel,
        remoteActivityStartedAt: startedAt,
      });
      const told = vi.fn();
      store.onLiveStatusChannelRetired(told);
      act(store);
      // It is kept with what ending its card takes: the computer the card was
      // started under, and when.
      const retired = [{ channel, hostId, cardStartedAt: startedAt }];
      expect(store.listRetiredLiveStatusChannels(), path).toEqual(retired);
      expect(told, path).toHaveBeenCalledOnce();
      expect(store.getLiveStatus({ hostId, deviceId: phone })?.broadcastChannel, path).not.toEqual(
        channel,
      );
      // It is still owed its end and its deletion after a restart.
      const reopened = open();
      expect(reopened.listRetiredLiveStatusChannels(), path).toEqual(retired);
      reopened.forgetRetiredLiveStatusChannel({ ...channel });
      expect(reopened.listRetiredLiveStatusChannels(), path).toEqual([]);
      expect(open().listRetiredLiveStatusChannels(), path).toEqual([]);
      expect(told, path).toHaveBeenCalledOnce();
    }
  });

  it("retires a channel that had no card without a start time, and tells a listener only of a new one", () => {
    const { store } = registered();
    const told = vi.fn();
    const stop = store.onLiveStatusChannelRetired(told);
    const broken = vi.fn(() => {
      throw new Error("a listener that fails");
    });
    store.onLiveStatusChannelRetired(broken);

    // Nothing is retired by a note that keeps the channel, or by a write of another kind.
    store.noteLiveStatus({
      hostId,
      deviceId: phone,
      startsByPush: true,
      broadcastChannel: channel,
    });
    store.noteLiveStatus({ hostId, deviceId: phone, remoteActivityStartedAt: startedAt });
    store.noteLiveStatus({ hostId, deviceId: phone, remoteActivityStartedAt: null });
    store.register({
      hostId,
      deviceId: tablet,
      platform: "ios",
      token: "alert-token",
      preferences: allKinds,
      now,
    });
    expect(told).not.toHaveBeenCalled();

    // A failing listener neither undoes the write nor keeps the next from hearing.
    store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: second });
    expect(store.listRetiredLiveStatusChannels()).toEqual([{ channel, hostId }]);
    expect(broken).toHaveBeenCalledOnce();
    expect(told).toHaveBeenCalledOnce();

    // Forgetting one is no retirement, and an unsubscribed listener hears nothing more.
    store.forgetRetiredLiveStatusChannel(channel);
    stop();
    store.clearLiveStatus({ hostId, deviceId: phone });
    expect(store.listRetiredLiveStatusChannels()).toEqual([{ channel: second, hostId }]);
    expect(told).toHaveBeenCalledOnce();
    expect(broken).toHaveBeenCalledTimes(2);
  });

  it("retires a channel no registration holds, and adds a card's start to one retired without it", () => {
    const { store, open } = registered();
    const told = vi.fn();
    store.onLiveStatusChannelRetired(told);

    // A channel made as its registration went: nothing else would write it down.
    store.retireLiveStatusChannel({ channel, hostId });
    expect(store.listRetiredLiveStatusChannels()).toEqual([{ channel, hostId }]);
    expect(told).toHaveBeenCalledOnce();
    // Naming it again without a card changes nothing.
    store.retireLiveStatusChannel({ channel: { ...channel }, hostId });
    expect(store.listRetiredLiveStatusChannels()).toEqual([{ channel, hostId }]);

    // A card that started on it as it went is added, and is no new retirement.
    store.retireLiveStatusChannel({ channel, hostId, cardStartedAt: startedAt });
    const carded = [{ channel, hostId, cardStartedAt: startedAt }];
    expect(store.listRetiredLiveStatusChannels()).toEqual(carded);
    expect(open().listRetiredLiveStatusChannels()).toEqual(carded);
    expect(told).toHaveBeenCalledOnce();
    // What is on record of a card stands.
    store.retireLiveStatusChannel({ channel, hostId, cardStartedAt: now });
    expect(store.listRetiredLiveStatusChannels()).toEqual(carded);

    // A channel a registration holds is that registration's to let go.
    store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: second });
    store.retireLiveStatusChannel({ channel: second, hostId, cardStartedAt: startedAt });
    expect(store.listRetiredLiveStatusChannels()).toEqual(carded);
    expect(store.getLiveStatus({ hostId, deviceId: phone })?.broadcastChannel).toEqual(second);
    expect(told).toHaveBeenCalledOnce();

    // One retired with its card straight away is kept whole.
    const third = { ...channel, id: "Y2hhbm5lbC10aHJlZQ==" };
    store.retireLiveStatusChannel({ channel: third, hostId, cardStartedAt: now });
    expect(store.listRetiredLiveStatusChannels()).toEqual([
      ...carded,
      { channel: third, hostId, cardStartedAt: now },
    ]);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("removes the file once no registration and no retired channel is left in it", () => {
    const { store, dataDirectory } = registered();
    const file = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
    store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: channel });
    store.clearLiveStatus({ hostId, deviceId: phone });
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(channel.id);
    store.forgetRetiredLiveStatusChannel(second);
    expect(store.listRetiredLiveStatusChannels()).toEqual([{ channel, hostId }]);
    store.forgetRetiredLiveStatusChannel(channel);
    expect(existsSync(file)).toBe(false);
  });

  it("keeps the newest retired channels when more are owed a deletion than it holds", () => {
    const { store, open, dataDirectory } = registered();
    const named = (id: string) => ({ ...channel, id });
    store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: named("channel-a") });
    store.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: named("channel-b") });
    // A file already holding as many retired channels as the store keeps, as a
    // long run of retirements leaves it.
    const file = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
    const saved = JSON.parse(readFileSync(file, "utf8")) as {
      retiredLiveStatusChannels: Array<{ readonly channel: { readonly id: string } }>;
    };
    const [first] = saved.retiredLiveStatusChannels;
    saved.retiredLiveStatusChannels = Array.from({ length: 256 }, (_, index) => ({
      ...first!,
      channel: { ...first!.channel, id: `channel-${index}` },
    }));
    writeFileSync(file, JSON.stringify(saved));
    const reopened = open();
    expect(reopened.listRetiredLiveStatusChannels()).toHaveLength(256);

    reopened.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: named("channel-c") });
    reopened.noteLiveStatus({ hostId, deviceId: phone, broadcastChannel: named("channel-d") });
    const retired = reopened.listRetiredLiveStatusChannels();
    expect(retired).toHaveLength(256);
    expect(retired.at(0)?.channel.id).toBe("channel-2");
    expect(retired.slice(-2).map((entry) => entry.channel.id)).toEqual(["channel-b", "channel-c"]);
    expect(reopened.getLiveStatus({ hostId, deviceId: phone })?.broadcastChannel?.id).toBe(
      "channel-d",
    );
  });

  it("starts empty from a file that names a field it does not know", () => {
    const { store, open, dataDirectory } = registered();
    store.noteLiveStatus({ hostId, deviceId: phone, startsByPush: true });
    expect(open().listLiveStatusDestinations()).toHaveLength(1);
    const file = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
    writeFileSync(file, readFileSync(file, "utf8").replace('"startsByPush"', '"startsAnyway"'));
    expect(open().listLiveStatusDestinations()).toEqual([]);
  });
});
