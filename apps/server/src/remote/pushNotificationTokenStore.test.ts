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
import { afterEach, describe, expect, it } from "vitest";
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
