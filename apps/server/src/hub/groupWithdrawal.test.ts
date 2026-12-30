import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GROUP_ENDED, decodeGroupEnded } from "@octant/contracts/access-activity";
import { HUB_MEMBERSHIP_CHANGED } from "@octant/contracts";
import { REMOTE_ACCESS_EVENT_NAMES } from "@octant/contracts/remote-access";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import {
  readDeviceApprovedByPerson,
  readDeviceRegistration,
  readDeviceRegistrations,
  readFullDirectDevices,
  withholdDevices,
} from "../persistence/remoteAccessProjection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { backupPathFor, createStoreBackup, restoreStoreBackup } from "../persistence/storeBackup";
import { noticesFor, readAccessActivity, readChangeNotices } from "../remote/accessActivity";
import { canonicalDeviceKeyFacts } from "../remote/deviceKeyFacts";
import { PairedDeviceAlerts } from "../remote/pairedDeviceAlerts";
import {
  createPushNotificationTokenStore,
  pushDestinationStands,
} from "../remote/pushNotificationTokenStore";
import { RemoteRequestProofService } from "../remoteRequestProofService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { endLeftoverGroup } from "./groupWithdrawal";
import { createHubStateStore, type HubState } from "./hubStateStore";

const now = Date.parse("2026-12-30T08:00:00.000Z");
const at = new Date(now).toISOString();
const hostId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const standbyId = "33333333-3333-4333-8333-333333333333";
const origin = "https://mac.example.test";
const key = generateKeyPairSync("ec", { namedCurve: "P-256" })
  .publicKey.export({ format: "pem", type: "spki" })
  .toString()
  .trim();
const keyFacts = canonicalDeviceKeyFacts(key)!;

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const entry = (memberId: string, name: string, role: string) => ({
  memberId,
  name,
  role,
  identityKeyFingerprint: "c".repeat(64),
  listenerPin: "a".repeat(64),
  privateNames: [],
  addresses: ["100.64.0.1"],
  owner: false,
});

const roster = (hub: string, standbyOrder: ReadonlyArray<string> = []) => ({
  roster: {
    sequence: 3,
    members: [
      entry(hostId, "This Mac", hub === hostId ? "hub" : "spoke"),
      entry(otherId, "Study", hub === otherId ? "hub" : "spoke"),
    ],
    standbyOrder,
    failoverAfterSeconds: 60,
  },
  signedBy: { kind: "hub", memberId: hub },
  signature: "C".repeat(86),
});

const link = (extra: object = {}) => ({
  selfMemberId: hostId,
  hubMemberId: otherId,
  hubName: "Study",
  hubOrigin: "https://study.example.test:13773",
  hubListenerPin: "a".repeat(64),
  hubIdentityPublicKey: "A".repeat(44),
  rosterSigningPublicKey: "B".repeat(44),
  grant: { items: ["roster", "introduce", "act", "public"], actProjects: [] },
  roster: roster(otherId),
  peerGrants: [],
  ...extra,
});

type Approval = "user-approved" | "connect-accepted" | "hub-introduced" | undefined;

/** One computer whose files outlive a restart, with a switch that stops it at a chosen write. */
function computer(existing?: string) {
  const dataDirectory = existing ?? mkdtempSync(join(tmpdir(), "octant-group-withdrawal-"));
  if (existing === undefined) directories.push(dataDirectory);
  const connection = openSqlite(join(dataDirectory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => at);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => at,
  });
  const store = createHubStateStore(dataDirectory);
  const append = (
    aggregateType: string,
    aggregateId: string,
    events: ReadonlyArray<{ readonly name: string; readonly payload: unknown }>,
  ) => {
    const head = connection
      .prepare(
        "SELECT aggregate_version AS version FROM aggregate_heads WHERE stream = ? AND aggregate_id = ?",
      )
      .get(aggregateType, aggregateId) as { readonly version: number } | undefined;
    journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion: head?.version ?? 0,
      events: events.map((event) => ({
        eventId: randomUUID(),
        eventName: event.name,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: at,
        payload: event.payload,
      })),
    });
  };
  const pushTokens = () =>
    createPushNotificationTokenStore({
      dataDirectory,
      journal,
      uuid: randomUUID,
      hostActorId: OCTANT_LOCAL_ACTOR_ID,
      clock: () => at,
    });
  const alerts = () =>
    new PairedDeviceAlerts({
      state: store,
      journal,
      connection,
      hostId: () => hostId,
      localActorId: OCTANT_LOCAL_ACTOR_ID,
      uuid: randomUUID,
      now: () => now,
    });

  return {
    connection,
    dataDirectory,
    store,
    pushTokens,
    alerts,
    /** A device with an open session and a phone's push registration. */
    device(label: string, approval: Approval): string {
      const deviceId = randomUUID();
      append("remote-device", deviceId, [
        {
          name: REMOTE_ACCESS_EVENT_NAMES.deviceRegistered,
          payload: {
            device: {
              hostId,
              deviceId,
              deviceKeyFingerprint: keyFacts.fingerprint,
              devicePublicKey: keyFacts.canonicalPem,
              deviceLabel: label,
              origin,
              protocolFloor: 1,
              credentialGeneration: 1,
              createdAt: at,
              expiresAt: "2027-01-29T08:00:00.000Z",
              lastSeenAt: at,
              state: "active",
            },
          },
        },
        ...(approval === undefined
          ? []
          : [
              {
                name: REMOTE_ACCESS_EVENT_NAMES.securityAuditRecorded,
                payload: {
                  record: {
                    eventKind: "device-approved",
                    hostId,
                    deviceId,
                    protocolVersion: 1,
                    credentialGeneration: 1,
                    sourceClass: "tailscale",
                    resultCategory: "approved",
                    reasonCode: approval,
                    correlationId: randomUUID(),
                    occurredAt: at,
                  },
                },
              },
            ]),
      ]);
      connection
        .prepare(
          `INSERT INTO remote_session_store (
             session_id_digest, host_id, device_id, credential_generation, origin,
             protocol_version, capability_digest, issued_at, last_seen_at,
             idle_expires_at, absolute_expires_at, csrf_digest, state
           ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
        )
        .run(
          createHash("sha256").update(deviceId).digest("hex"),
          hostId,
          deviceId,
          origin,
          "c".repeat(64),
          now,
          now,
          now + 3_600_000,
          now + 86_400_000,
          "d".repeat(64),
        );
      pushTokens().register({
        hostId,
        deviceId,
        platform: "ios",
        token: `token-${deviceId}`,
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: true,
          threadTitles: false,
        },
        now: at,
      });
      return deviceId;
    },
    membership(change: string, actingPrincipal: object = { kind: "local-window" }) {
      append("hub-membership", hostId, [
        { name: HUB_MEMBERSHIP_CHANGED, payload: { change, actingPrincipal, memberId: otherId } },
      ]);
    },
    holds(state: object) {
      mkdirSync(join(dataDirectory, "hub"), { recursive: true });
      writeFileSync(join(dataDirectory, "hub", "hub-state.json"), JSON.stringify(state));
      // What a test means to hold must read back, or it would prove nothing.
      if (Object.keys(store.load()).length !== Object.keys(state).length)
        throw new Error("The state this test holds does not decode.");
    },
    /** Starts the computer's withdrawal; `stopAt` ends the process just before that write. */
    start(stopAt = Number.POSITIVE_INFINITY) {
      let writes = 0;
      const write = <A>(run: () => A): A => {
        writes += 1;
        if (writes >= stopAt) throw new Error("The computer stopped.");
        return run();
      };
      const stoppable = new Proxy(journal, {
        get: (target, property) =>
          property === "append"
            ? (...args: Parameters<Journal["append"]>) => write(() => target.append(...args))
            : Reflect.get(target, property, target),
      });
      const tokens = pushTokens();
      const deviceAlerts = alerts();
      const result = endLeftoverGroup({
        state: { ...store, save: (next) => write(() => store.save(next)) },
        connection,
        journal: stoppable,
        dataDirectory,
        pushTokens: { clear: (input) => write(() => tokens.clear(input)) },
        dropAlert: (deviceId) => write(() => void deviceAlerts.dropDevice(deviceId)),
        hostId: () => hostId,
        actorId: OCTANT_LOCAL_ACTOR_ID,
        uuid: randomUUID,
        now: () => now,
        warn: () => undefined,
      });
      return { ...result, writes };
    },
    state: () => store.load(),
    active: () =>
      readDeviceRegistrations(connection)
        .filter((row) => row.state === "active")
        .map((row) => row.device_label)
        .sort(),
    openSessions: () =>
      (
        connection
          .prepare(
            `SELECT d.device_label AS label FROM remote_session_store s
             JOIN remote_device_projection d ON d.device_id = s.device_id
             WHERE s.state = 'active' ORDER BY label`,
          )
          .all() as ReadonlyArray<{ readonly label: string }>
      ).map((row) => row.label),
    pushed: () =>
      pushTokens()
        .listDestinations()
        .map((row) => readDeviceRegistration(connection, row.deviceId)?.deviceLabel)
        .sort(),
    endings: () =>
      (
        connection
          .prepare("SELECT payload_json AS json FROM event_journal WHERE event_name = ?")
          .all(GROUP_ENDED) as ReadonlyArray<{ readonly json: string }>
      ).map((row) => decodeGroupEnded(JSON.parse(row.json))),
    journalLength: () =>
      (connection.prepare("SELECT COUNT(*) AS n FROM event_journal").get() as { n: number }).n,
    notices: (viewer?: string) => noticesFor(readChangeNotices(connection), viewer),
    files: () =>
      Object.fromEntries(
        readdirSync(dataDirectory, { recursive: true, withFileTypes: true })
          .filter((file) => file.isFile() && !file.name.startsWith("store.sqlite3"))
          .map((file) => {
            const path = join(file.parentPath, file.name);
            return [path, `${statSync(path).mtimeMs}|${readFileSync(path, "utf8")}`];
          }),
      ),
  };
}

type Computer = ReturnType<typeof computer>;

const own = {
  directSignInSent: { asks: [] },
  webhooks: {
    endpoints: [
      {
        endpointId: "k".repeat(22),
        scheme: "github",
        secret: "a-secret",
        label: "Builds",
        createdAt: 1,
      },
    ],
    deliveries: [],
    claimed: [],
    log: [],
  },
};

/** The person's own devices, which no group had a part in. */
function ownDevices(host: Computer) {
  host.device("My phone", "user-approved");
  host.device("Through Connect", "connect-accepted");
}

const cases: Readonly<Record<string, (host: Computer) => void>> = {
  "a hub with members": (host) => {
    ownDevices(host);
    const joined = host.device("Study", "user-approved");
    const window = host.device("Study window", "hub-introduced");
    host.membership("hub-role-enabled");
    host.membership("member-added", { kind: "remote-device", deviceId: joined });
    mkdirSync(join(host.dataDirectory, "hub"), { recursive: true });
    writeFileSync(join(host.dataDirectory, "hub", "roster-signing-key.pem"), "key");
    host.holds({
      ...own,
      hub: {
        enabled: true,
        roster: roster(hostId),
        members: [
          {
            memberId: otherId,
            identityPublicKey: "A".repeat(44),
            deviceId: joined,
            windowDeviceId: window,
          },
        ],
        joinTickets: [{ ticketId: randomUUID(), owner: false }],
        wake: { enabled: true, spokes: [] },
        directPush: { enabled: true, environment: "development" },
      },
      visitorHub: { enabled: true, grants: [] },
      relayHub: { enabled: true, hosts: [{ memberId: otherId, fingerprints: ["e".repeat(64)] }] },
      publicEntrance: { enabled: true, port: 4_400, funnel: { port: 443 } },
    });
  },
  "a member": (host) => {
    ownDevices(host);
    const guest = host.device("Guest phone", "hub-introduced");
    const pending = host.device("Dropped guest", "hub-introduced");
    host.membership("joined-hub");
    host.holds({
      ...own,
      link: link({ guestDevices: [{ memberId: standbyId, deviceId: guest }] }),
      pendingDeviceRevocations: [pending],
      relays: { deviceIds: ["phone"] },
      visitors: { links: [] },
    });
  },
  "a standby": (host) => {
    ownDevices(host);
    host.device("Guest phone", "hub-introduced");
    host.membership("joined-hub");
    host.holds({
      link: link({
        roster: roster(otherId, [hostId]),
        wakeCopy: [],
        wakeCopyEnabled: true,
        pushCopy: { enabled: true },
      }),
      publicEntrance: { enabled: true, serveWhileStandingIn: true },
    });
  },
  "a standby standing in": (host) => {
    ownDevices(host);
    const added = host.device("Added while standing in", "user-approved");
    host.membership("joined-hub");
    host.membership("stand-in-started");
    host.membership("member-added", { kind: "remote-device", deviceId: added });
    host.holds({
      link: link({
        roster: roster(otherId, [hostId]),
        standIn: {
          startedAt: now,
          baseSequence: 3,
          added: [
            {
              member: entry(standbyId, "Loft", "spoke"),
              identityPublicKey: "A".repeat(44),
              listenerOrigin: "https://100.64.0.9:13773",
              deviceId: added,
            },
          ],
          removed: [],
          joinTickets: [],
          handingBack: true,
        },
      }),
    });
  },
  "a hub whose state file is gone": (host) => {
    ownDevices(host);
    const joined = host.device("Study", "user-approved");
    host.device("Study window", "hub-introduced");
    host.device("No record", undefined);
    host.membership("member-added", { kind: "remote-device", deviceId: joined });
  },
};

function expectOnlyOwnAccess(host: Computer) {
  expect(host.active()).toEqual(["My phone", "Through Connect"]);
  expect(host.openSessions()).toEqual(["My phone", "Through Connect"]);
  expect(host.pushed()).toEqual(["My phone", "Through Connect"]);
  const state = host.state();
  expect(state.link).toBeUndefined();
  expect(state.hub?.enabled ?? false).toBe(false);
  expect(state.hub?.members ?? []).toEqual([]);
  expect(state.pendingDeviceRevocations).toBeUndefined();
  expect(state.visitorHub ?? state.relayHub ?? state.relays ?? state.visitors).toBeUndefined();
  expect(state.publicEntrance?.enabled ?? false).toBe(false);
  expect(existsSync(join(host.dataDirectory, "hub", "roster-signing-key.pem"))).toBe(false);
}

describe("ending a leftover group at start", () => {
  for (const [role, arrange] of Object.entries(cases)) {
    it(`withdraws every device the group let in on ${role}, and nothing of the person's own`, () => {
      const host = computer();
      arrange(host);
      const groupDevices = host
        .active()
        .filter((label) => label !== "My phone" && label !== "Through Connect");

      const result = host.start();

      expect(result.status).toBe("ended");
      expectOnlyOwnAccess(host);
      expect(host.endings()).toHaveLength(1);
      expect(
        host
          .endings()[0]
          ?.devices.map((device) => device.label)
          .sort(),
      ).toEqual(groupDevices);
    });

    it(`does nothing at the second start of ${role}`, () => {
      const host = computer();
      arrange(host);
      host.start();
      const files = host.files();
      const length = host.journalLength();

      const again = host.start();

      expect(again.status).toBe("none");
      expect(again.refuses(randomUUID())).toBe(false);
      expect(host.files()).toEqual(files);
      expect(host.journalLength()).toBe(length);
    });

    it(`refuses the group's devices and finishes later when ${role} stops at any write`, () => {
      const probe = computer();
      arrange(probe);
      const writes = probe.start().writes;
      expect(writes).toBeGreaterThan(1);
      for (let stopAt = 1; stopAt <= writes; stopAt += 1) {
        const host = computer();
        arrange(host);
        const before = readDeviceRegistrations(host.connection);

        const stopped = host.start(stopAt);

        expect(stopped.status).toBe("failed");
        for (const row of before) {
          const persons = row.device_label === "My phone" || row.device_label === "Through Connect";
          expect(stopped.refuses(row.device_id)).toBe(!persons);
        }

        host.start();
        expectOnlyOwnAccess(host);
        // The person is told once, with every device in one or two parts, never twice.
        const named = host
          .endings()
          .flatMap((ended) => ended.devices.map((device) => device.label));
        expect(new Set(named).size).toBe(named.length);
        expect(named).toHaveLength(before.length - 2);
        expect(host.start().status).toBe("none");
      }
    });
  }

  it("keeps the person's own push choice, webhook addresses and direct links", () => {
    const host = computer();
    cases["a hub with members"]?.(host);
    host.start();
    const state = host.state();
    expect(state.hub).toEqual({
      enabled: false,
      members: [],
      joinTickets: [],
      directPush: { enabled: true, environment: "development" },
    });
    expect(state.webhooks?.endpoints.map((endpoint) => endpoint.label)).toEqual(["Builds"]);
    expect(state.directSignInSent).toEqual({ asks: [] });
    // The front is left named so the entrance can turn it off.
    expect(state.publicEntrance).toEqual({ enabled: false, port: 4_400, funnel: { port: 443 } });
  });

  it("leaves only the direct pairing of a device that was both introduced and paired", () => {
    const host = computer();
    const introduced = host.device("Tablet", "hub-introduced");
    const paired = host.device("Tablet", "user-approved");
    host.holds({ link: link({ guestDevices: [{ memberId: standbyId, deviceId: introduced }] }) });

    host.start();

    expect(readDeviceRegistration(host.connection, introduced)?.state).toBe("revoked");
    expect(readDeviceRegistration(host.connection, paired)?.state).toBe("active");
    expect(host.pushTokens().get({ hostId, deviceId: paired })).toBeDefined();
    expect(host.pushTokens().get({ hostId, deviceId: introduced })).toBeUndefined();
  });

  it("withdraws a device nobody is recorded as having let in, only where there was a group", () => {
    const grouped = computer();
    grouped.device("Unknown", undefined);
    grouped.holds({ link: link() });
    grouped.start();
    expect(grouped.active()).toEqual([]);

    const alone = computer();
    alone.device("Unknown", undefined);
    expect(alone.start().status).toBe("none");
    expect(alone.active()).toEqual(["Unknown"]);
  });

  it("withdraws a device nobody is recorded as having let in after the state was emptied", () => {
    const host = computer();
    ownDevices(host);
    host.device("No record", undefined);
    host.membership("joined-hub");
    host.membership("left-hub");
    host.holds({});

    expect(host.start().status).toBe("ended");

    expectOnlyOwnAccess(host);
    expect(host.endings().flatMap((ended) => ended.devices.map((d) => d.label))).toEqual([
      "No record",
    ]);
    const length = host.journalLength();
    expect(host.start().status).toBe("none");
    expect(host.journalLength()).toBe(length);
  });

  it("withdraws the group's devices again when a backup from before is restored", () => {
    const host = computer();
    cases["a member"]?.(host);
    host.device("No record", undefined);
    const databasePath = join(host.dataDirectory, "store.sqlite3");
    const backupPath = backupPathFor(databasePath, "before");
    createStoreBackup({
      dataDirectory: host.dataDirectory,
      connection: host.connection,
      backupPath,
    });
    expect(host.start().status).toBe("ended");
    expectOnlyOwnAccess(host);
    host.connection.close();

    restoreStoreBackup({ dataDirectory: host.dataDirectory, databasePath, backupPath });
    const restored = computer(host.dataDirectory);
    expect(restored.active()).toEqual([
      "Dropped guest",
      "Guest phone",
      "My phone",
      "No record",
      "Through Connect",
    ]);

    expect(restored.start().status).toBe("ended");
    expect(restored.active()).toEqual(["My phone", "Through Connect"]);
    expect(restored.openSessions()).toEqual(["My phone", "Through Connect"]);
    expect(restored.pushed()).toEqual(["My phone", "Through Connect"]);
    expect(restored.start().status).toBe("none");
  });

  const unreadable: Readonly<Record<string, (path: string) => () => void>> = {
    "is cut short": (path) => {
      const whole = readFileSync(path, "utf8");
      writeFileSync(path, whole.slice(0, whole.length / 2));
      return () => writeFileSync(path, whole);
    },
    "holds a shape this version does not know": (path) => {
      const whole = readFileSync(path, "utf8");
      writeFileSync(path, JSON.stringify({ ...JSON.parse(whole), fromLater: true }));
      return () => writeFileSync(path, whole);
    },
    // The superuser may open any file, so there the case would prove nothing.
    ...(process.getuid?.() === 0
      ? {}
      : {
          "may not be opened": (path: string) => {
            chmodSync(path, 0o000);
            return () => chmodSync(path, 0o600);
          },
        }),
  };
  for (const [what, breakFile] of Object.entries(unreadable)) {
    it(`refuses the group's devices and keeps the state file when it ${what}`, () => {
      const host = computer();
      cases["a member"]?.(host);
      host.device("No record", undefined);
      const path = join(host.dataDirectory, "hub", "hub-state.json");
      const repair = breakFile(path);
      const written = statSync(path).mtimeMs;
      const rows = readDeviceRegistrations(host.connection);
      const length = host.journalLength();

      const failed = host.start();

      expect(failed).toMatchObject({ status: "failed", writes: 0 });
      for (const row of rows)
        expect(failed.refuses(row.device_id)).toBe(
          row.device_label !== "My phone" && row.device_label !== "Through Connect",
        );
      expect(host.journalLength()).toBe(length);
      // What this run saves meanwhile is read back, and never reaches the file.
      host.store.save({ ...host.store.load(), relays: { deviceIds: ["phone"] } });
      expect(host.store.load().relays).toEqual({ deviceIds: ["phone"] });
      expect(statSync(path).mtimeMs).toBe(written);
      host.connection.close();

      repair();
      const next = computer(host.dataDirectory);
      expect(next.start().status).toBe("ended");
      expectOnlyOwnAccess(next);
      expect(next.state().webhooks?.endpoints.map((endpoint) => endpoint.label)).toEqual([
        "Builds",
      ]);
    });

    it(`leaves a computer that never was in a group alone when its file ${what}`, () => {
      const host = computer();
      ownDevices(host);
      host.device("No record", undefined);
      host.holds(own);
      const path = join(host.dataDirectory, "hub", "hub-state.json");
      breakFile(path);

      const result = host.start();

      expect(result).toMatchObject({ status: "none", writes: 0 });
      for (const row of readDeviceRegistrations(host.connection))
        expect(result.refuses(row.device_id)).toBe(false);
      expect(host.store.load()).toEqual({});
      host.store.save({ relays: { deviceIds: ["phone"] } });
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ relays: { deviceIds: ["phone"] } });
    });
  }

  it("takes back the alert of a device it withdraws and keeps the others", () => {
    const host = computer();
    const guest = host.device("Guest phone", "hub-introduced");
    const phone = host.device("My phone", "user-approved");
    host.holds({ link: link() });
    for (const [deviceId, name] of [
      [guest, "Guest phone"],
      [phone, "My phone"],
    ] as const)
      host.alerts().raise({ deviceId, name, deviceKeyFingerprint: "d".repeat(64) });

    host.start();

    expect(host.state().pairedDeviceAlerts?.map((alert) => alert.name)).toEqual(["My phone"]);
  });

  const neverGrouped: Readonly<Record<string, HubState | undefined>> = {
    "no stored state": undefined,
    "its own settings": own as unknown as HubState,
    "only the person's push choice in the hub's block": {
      hub: {
        enabled: false,
        members: [],
        joinTickets: [],
        directPush: { enabled: true, environment: "production" },
      },
    },
    "its own public entrance": {
      publicEntrance: { enabled: true, localHostId: hostId, port: 4_400, funnel: { port: 443 } },
      visitorHub: { enabled: true, grants: [] },
      relayHub: { enabled: true, hosts: [] },
      relays: { deviceIds: ["phone"] },
    },
  };
  for (const [what, state] of Object.entries(neverGrouped)) {
    it(`leaves a computer that never was in a group untouched, with ${what}`, () => {
      const host = computer();
      ownDevices(host);
      if (state !== undefined) host.holds(state);
      const files = host.files();
      const length = host.journalLength();

      const result = host.start();

      expect(result).toMatchObject({ status: "none", writes: 0 });
      expect(result.refuses(randomUUID())).toBe(false);
      expect(host.files()).toEqual(files);
      expect(host.journalLength()).toBe(length);
      expect(host.active()).toEqual(["My phone", "Through Connect"]);
    });
  }

  it("clears what an earlier group's entrance left on a computer that had already left it", () => {
    const host = computer();
    host.membership("joined-hub");
    host.holds({
      relays: { deviceIds: ["phone"] },
      visitorHub: { enabled: true, grants: [] },
      publicEntrance: { enabled: true },
    });

    host.start();

    expect(host.state()).toEqual({ publicEntrance: { enabled: false } });
    expect(host.endings()).toEqual([]);
  });

  it("turns away every device when it cannot even tell which the group let in", () => {
    const host = computer();
    const result = endLeftoverGroup({
      state: host.store,
      connection: {
        prepare: () => {
          throw new Error("The store cannot be read.");
        },
      } as never,
      journal: {} as never,
      dataDirectory: host.dataDirectory,
      pushTokens: undefined,
      dropAlert: () => undefined,
      hostId: () => hostId,
      actorId: OCTANT_LOCAL_ACTOR_ID,
      uuid: randomUUID,
      now: () => now,
      warn: () => undefined,
    });
    expect(result.status).toBe("failed");
    expect(result.refuses(randomUUID())).toBe(true);
  });

  it("refuses a sign-in and an open session of a device it could not withdraw", () => {
    const host = computer();
    const guest = host.device("Guest phone", "hub-introduced");
    const phone = host.device("My phone", "user-approved");
    host.holds({ link: link() });
    const { refuses } = host.start(1);
    const proofs = new RemoteRequestProofService(host.connection, {
      now: () => now,
      refusesDevice: refuses,
    });
    const ask = (deviceId: string) =>
      proofs.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
    const standing = (deviceId: string) =>
      proofs.deviceStanding({ hostId, deviceId, credentialGeneration: 1, origin });

    expect(() => ask(guest)).toThrow();
    expect(standing(guest)).toBe("revoked");
    expect(ask(phone)).toBeDefined();
    expect(standing(phone)).toBe("current");
  });

  it("gives a device it could not withdraw no standing outside the gateway either", () => {
    const host = computer();
    const joined = host.device("Joined phone", "user-approved");
    const phone = host.device("My phone", "user-approved");
    host.membership("hub-role-enabled");
    host.membership("member-added", { kind: "remote-device", deviceId: joined });
    const { status, refuses } = host.start(1);
    expect(status).toBe("failed");

    withholdDevices(host.connection, refuses);

    const pushed = (deviceId: string) =>
      pushDestinationStands(readDeviceRegistrations(host.connection), {
        hostId,
        deviceId,
        now: at,
      });
    expect([pushed(joined), pushed(phone)]).toEqual([false, true]);
    expect(readFullDirectDevices(host.connection).map((row) => row.device_label)).toEqual([
      "My phone",
    ]);
    expect(readDeviceRegistration(host.connection, joined)?.state).toBe("revoked");
    expect(readDeviceApprovedByPerson(host.connection, joined)).toBe(false);
    expect(readDeviceApprovedByPerson(host.connection, phone)).toBe(true);
    // The journal still has it, so the next start withdraws it for good.
    host.connection.close();
    const next = computer(host.dataDirectory);
    expect(next.start().status).toBe("ended");
    expect(next.active()).toEqual(["My phone"]);
  });
});

describe("telling the person their group ended", () => {
  it("names the withdrawn devices in a window on this computer, and to no paired device", () => {
    const host = computer();
    cases["a hub with members"]?.(host);
    host.start();

    expect(host.notices().map((record) => record.notice)).toEqual([
      {
        kind: "group-ended",
        noticeId: expect.any(String),
        at,
        devices: expect.arrayContaining(["Study", "Study window"]),
        deviceCount: 2,
        entranceClosed: true,
      },
    ]);
    expect(host.notices(randomUUID())).toEqual([]);
  });

  it("shows each withdrawn device in access activity as removed by this computer", () => {
    const host = computer();
    cases["a member"]?.(host);
    host.start();
    const removed = readAccessActivity(host.connection).filter((row) => row.kind === "removed");
    expect(removed).toHaveLength(2);
    for (const row of removed)
      expect(row).toMatchObject({ reason: "revoked", actor: { kind: "host" } });
  });
});
