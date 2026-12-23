// A computer signed in to a real Octant Connect service, and a paired device
// that reaches it there. What the listener serves is stood in for here;
// connectReach.smoke.test.ts runs the device's own TLS through to one.

import { createHash, createPublicKey, randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import { openConnectTunnel, type ConnectRelayRoute } from "@octant/client-runtime/connect-tunnel";
import type { ConnectHostCommand, ConnectHostStatus, UserProfile } from "@octant/contracts";
import {
  CONNECT_CLOSE,
  CONNECT_ROUTES,
  DEFAULT_CONNECT_THREAD_GROUPS,
  decodeConnectOpenRequest,
  decodeConnectThreadSettingsCopy,
} from "@octant/contracts/octant-connect";
import {
  connectThreadSettingsOf,
  connectThreadSettingsPart,
  connectThreadSettingsPatch,
  defaultShellSettings,
} from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RequestTransportFacts } from "../server";
import {
  ConnectHostService,
  avatarIsItsDeclaredImage,
  type ConnectHostServiceOptions,
} from "./connectHostService";
import type { ConnectPairedDevice } from "./connectIntroductions";
import {
  pairingKey,
  signPhoneIn,
  startConnectService,
  type ConnectServiceProcess,
  type PairingKey,
} from "./connectService.test-support";
import { SIGNED_OUT, type ConnectHostState } from "./connectState";

const ME = "me@example.com";
const OTHER = "other@example.com";
const TEST_MS = 30_000;
const EMPTY: UserProfile = { accent: "indigo", avatar: { kind: "initials" } };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const service = (options: Partial<Parameters<typeof startConnectService>[1]> = {}) =>
  startConnectService(cleanups, { emails: [ME, OTHER], ...options });

function computer(options: Partial<ConnectHostServiceOptions> = {}, name = "Studio") {
  const own = pairingKey();
  const identity = { hostId: randomUUID(), identityFingerprint: own.fingerprint };
  const origin = "https://100.101.104.2:13774";
  const keys = new Map<string, string>();
  const devices: ConnectPairedDevice[] = [];
  const served: Array<{ readonly stream: Duplex; readonly facts: RequestTransportFacts }> = [];
  const held = {
    state: SIGNED_OUT as ConnectHostState,
    profile: EMPTY as UserProfile,
    threadSettings: connectThreadSettingsOf(defaultShellSettings()),
    remoteAccess: "on" as ConnectHostStatus["remoteAccess"],
  };
  const setDevice = (deviceId: string, state: ConnectPairedDevice["state"]) => {
    const at = devices.findIndex((each) => each.deviceId === deviceId);
    const device = devices[at];
    if (device !== undefined) devices[at] = { ...device, state };
  };
  const make = (change: Partial<ConnectHostServiceOptions> = {}) => {
    const connect = new ConnectHostService({
      state: { load: () => held.state, save: (state) => void (held.state = state) },
      keys: {
        has: async (ref) => keys.has(ref),
        resolve: async (ref) => {
          const secret = keys.get(ref);
          if (secret === undefined) throw new Error("missing");
          return secret;
        },
        set: async (ref, secret) => void keys.set(ref, secret),
        delete: async (ref) => void keys.delete(ref),
      },
      computer: () => ({ ...identity, publicKey: own.spki, sign: own.sign }) as never,
      displayName: () => name,
      platform: "macos",
      devices: {
        list: () => (held.remoteAccess === "off" ? [] : devices),
        admit: ({ label, publicKeyPem }) => {
          const deviceId = randomUUID();
          const der = createPublicKey(publicKeyPem).export({ format: "der", type: "spki" });
          const fingerprint = createHash("sha256").update(der).digest("hex");
          devices.push({ deviceId, label, fingerprint, origin, state: "active" });
          return deviceId;
        },
        revoke: (deviceId) => setDevice(deviceId, "revoked"),
      },
      listener: {
        ensureOn: async () => {
          if (held.remoteAccess === "off") held.remoteAccess = "on";
        },
        facts: () => ({ name, origin, routes: [], pin: `sha256-${"p".repeat(43)}` }),
      },
      remoteAccess: () => held.remoteAccess,
      serve: (stream, facts) => {
        served.push({ stream, facts });
        stream.pipe(stream);
        return true;
      },
      threadSettings: {
        read: () => held.threadSettings,
        write: (parts) =>
          void (held.threadSettings = {
            ...held.threadSettings,
            ...connectThreadSettingsPatch(parts),
          }),
      },
      profile: {
        read: () => held.profile,
        write: (profile) => {
          held.profile = profile;
          return true;
        },
      },
      timing: { retryMs: 50 },
      ...options,
      ...change,
    });
    cleanups.push(() => connect.stop());
    return connect;
  };
  const connect = make();
  return { identity, keys, devices, served, held, connect, make, origin, setDevice };
}
type Computer = ReturnType<typeof computer>;

async function run(host: Computer, command: ConnectHostCommand) {
  const answer = await host.connect.command(command);
  expect(answer).toMatchObject({ status: "ok" });
  return answer.connect;
}

async function signIn(host: Computer, at: ConnectServiceProcess, email = ME) {
  await run(host, { kind: "ask-email-code", address: at.address as never, email });
  return await run(host, { kind: "enter-code", code: at.code(email) });
}

const connected = (host: Computer) =>
  vi.waitFor(() => expect(host.connect.status().signedIn?.contact).toBe("connected"), 10_000);

interface Reached {
  readonly send: (bytes: Uint8Array<ArrayBuffer>) => void;
  readonly close: () => void;
  readonly received: () => number;
  readonly ended: () => boolean;
  readonly digest: () => string;
}

/** Opens a connection to a computer as a paired phone does, or answers undefined. */
async function reach(
  phone: ConnectDevice,
  host: Computer,
  pairing: PairingKey,
  change: Partial<ConnectRelayRoute> & { readonly answerWith?: PairingKey } = {},
): Promise<Reached | undefined> {
  const { answerWith = pairing, ...route } = change;
  let received = 0;
  let ended = false;
  const hash = createHash("sha256");
  const tunnel = await openConnectTunnel(
    {
      hostId: host.identity.hostId,
      open: () =>
        phone.open(
          decodeConnectOpenRequest(
            JSON.stringify({ ...host.identity, pairingKeyFingerprint: pairing.fingerprint }),
          ),
        ),
      admit: async (payload) => ({
        signature: answerWith.sign(payload),
        deviceSpki: answerWith.spki,
      }),
      timeoutMs: 3_000,
      ...route,
    },
    {
      data: (bytes) => {
        received += bytes.byteLength;
        hash.update(bytes);
      },
      end: () => {
        ended = true;
      },
    },
  );
  if (tunnel === undefined) return undefined;
  cleanups.push(() => tunnel.close());
  return {
    ...tunnel,
    received: () => received,
    ended: () => ended,
    digest: () => hash.digest("hex"),
  };
}

/** A phone paired with a code before, on a computer signed in to the same account. */
async function reachable() {
  const at = await service();
  const host = computer();
  const pairing = pairingKey();
  const deviceId = randomUUID();
  const { fingerprint } = pairing;
  host.devices.push({
    deviceId,
    label: "Phone",
    fingerprint,
    origin: host.origin,
    state: "active",
  });
  await signIn(host, at);
  await connected(host);
  const phone = await signPhoneIn(at, ME);
  return { at, host, pairing, deviceId, phone };
}

describe("signing a phone in", () => {
  it(
    "shows it the account's computers, and nothing once the service ended it",
    async () => {
      const { at, host, phone } = await reachable();
      const account = await phone.account();
      const entries = account.status === "ok" ? account.value.entries : [];
      expect(entries.find(({ current }) => current)).toMatchObject({
        name: "Phone",
        platform: "ios",
        role: "device",
      });
      expect(entries.find(({ computer }) => computer !== undefined)?.computer).toEqual({
        ...host.identity,
        online: true,
        reachable: true,
      });
      at.admin("sign-out", ME);
      expect(await phone.account()).toEqual({ status: "refused", kind: "not-signed-in" });
      expect((await phone.status()).signedIn).toMatchObject({ email: ME, ended: true });
    },
    TEST_MS,
  );
});

describe("signing a computer in", () => {
  it(
    "lists it and lets its devices through, keeps its key in the broker, and signs out again",
    async () => {
      const at = await service();
      const host = computer();
      host.held.remoteAccess = "off";
      const { address } = at;
      const looked = await host.connect.lookAt(address);
      expect(looked).toMatchObject({ status: "ok", about: { address, email: false } });
      const waiting = await run(host, {
        kind: "ask-email-code",
        address: address as never,
        email: ME,
      });
      expect(waiting.signIn).toMatchObject({ via: { kind: "email", delivery: "not-set-up" } });
      const wrong = await host.connect.command({ kind: "enter-code", code: "1234 5678" });
      expect(wrong).toMatchObject({ status: "refused", kind: "code-refused" });
      expect(wrong.connect.signIn?.triesLeft).toBe(4);
      const done = await run(host, { kind: "enter-code", code: at.code(ME) });
      expect(done).toMatchObject({
        signedIn: { address, email: ME, name: "Studio", role: "desktop" },
        standing: { kind: "in" },
        asking: [],
        reachable: true,
        remoteAccess: "on",
        profile: { kind: "off" },
      });
      expect(done.signIn).toBeUndefined();
      const secret = [...host.keys.values()];
      expect(secret).toHaveLength(1);
      expect(JSON.stringify(host.held.state)).not.toContain(secret[0]);
      const account = await host.connect.account();
      expect(account).toMatchObject({ status: "ok", email: ME });
      expect(account).toMatchObject({
        entries: [{ computer: host.identity }],
        accepted: [done.signedIn?.entryId],
        removedHere: [],
      });

      const out = await run(host, { kind: "sign-out" });
      expect(out.signedIn).toBeUndefined();
      expect(host.keys.size).toBe(0);
      expect(at.admin("sign-out", ME)).toBe(`Signed out 0 apps and computers for ${ME}.`);
    },
    TEST_MS,
  );

  it(
    "says what is wrong with an address, and forgets its key though Connect is away",
    async () => {
      const at = await service();
      const host = computer();
      const elsewhere = at.address.replace("127.0.0.1", "localhost");
      expect(await host.connect.lookAt(elsewhere)).toEqual({
        status: "refused",
        kind: "other-address",
      });
      await signIn(host, at);
      await at.stop();
      expect(await host.connect.lookAt(at.address)).toMatchObject({ kind: "unreachable" });
      const answer = await host.connect.command({ kind: "sign-out" });
      expect(answer).toMatchObject({ status: "refused", kind: "unreachable" });
      expect(answer.connect.signedIn).toBeUndefined();
      expect(host.keys.size).toBe(0);
    },
    TEST_MS,
  );

  it(
    "signed in from a command line reads no list and signs for no window",
    async () => {
      const at = await service();
      const host = computer();
      const address = at.address as never;
      await run(host, { kind: "ask-email-code", address, email: ME, windowless: true });
      const done = await run(host, { kind: "enter-code", code: at.code(ME) });
      expect(done.signedIn?.role).toBe("computer");
      expect(await host.connect.account()).toMatchObject({ kind: "not-allowed" });
      const wanted = { ...host.identity, pairingKeyFingerprint: "d".repeat(64) } as never;
      expect(await host.connect.open(wanted)).toMatchObject({ kind: "not-allowed" });
    },
    TEST_MS,
  );

  it(
    "stops when Connect no longer knows the key, and is in again after signing in with the same address",
    async () => {
      const { at, host } = await reachable();
      const { circle } = host.held.state;
      at.admin("sign-out", ME);
      await vi.waitFor(() => expect(host.connect.status().signedIn?.contact).toBe("ended"), 10_000);
      expect((await signIn(host, at)).standing).toEqual({ kind: "in" });
      expect(host.held.state.circle).toEqual(circle);
      await connected(host);
      // Another account is another matter: nothing carries over to it.
      expect(await signIn(host, at, OTHER)).toMatchObject({
        signedIn: { email: OTHER },
        standing: { kind: "in" },
      });
      expect(host.held.state.circle?.[0]?.signature).not.toBe(circle?.[0]?.signature);
      // The entry it leaves is signed out behind it.
      expect(host.keys.size).toBe(1);
      expect(at.admin("sign-out", ME)).toContain("Signed out 0 ");
    },
    TEST_MS,
  );
});

describe("a paired device through Connect", () => {
  it(
    "carries megabytes both ways, marked as the device it is",
    async () => {
      const { host, pairing, phone } = await reachable();
      const open = await reach(phone, host, pairing);
      const bytes = Buffer.alloc(5 * 1024 * 1024, "octant");
      open?.send(Uint8Array.from(bytes));
      await vi.waitFor(() => expect(open?.received()).toBe(bytes.byteLength), 15_000);
      expect(open?.digest()).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(host.served[0]?.facts).toMatchObject({
        listenerTrust: "remote",
        relayed: true,
        relayedDeviceFingerprint: pairing.fingerprint,
      });
      open?.close();
      await vi.waitFor(() => expect(host.served[0]?.stream.destroyed).toBe(true));
    },
    TEST_MS,
  );

  it(
    "opens nothing for a device that is not paired, cannot prove its key, or belongs to someone else",
    async () => {
      const { at, host, pairing, phone } = await reachable();
      const stranger = pairingKey();
      expect(await reach(phone, host, stranger)).toBeUndefined();
      // It names the paired key and holds another.
      expect(await reach(phone, host, pairing, { answerWith: stranger })).toBeUndefined();
      const forged = {
        admit: async () => ({ signature: stranger.sign("x"), deviceSpki: pairing.spki }),
      };
      expect(await reach(phone, host, pairing, forged)).toBeUndefined();
      const other = await signPhoneIn(at, OTHER);
      expect(await reach(other, host, pairing)).toBeUndefined();
      // The device refuses a question asked in another computer's name.
      expect(await reach(phone, host, pairing, { hostId: randomUUID() })).toBeUndefined();
      expect(host.served).toEqual([]);
      expect(await reach(phone, host, pairing)).toBeDefined();
    },
    TEST_MS,
  );

  const ends: ReadonlyArray<
    readonly [string, (setup: Awaited<ReturnType<typeof reachable>>) => Promise<unknown> | unknown]
  > = [
    ["the switch is turned off", ({ host }) => run(host, { kind: "reach", reachable: false })],
    [
      "the device is revoked on the computer",
      ({ deviceId, host }) => {
        host.setDevice(deviceId, "revoked");
        host.connect.devicesChanged();
      },
    ],
    [
      "remote access is paused",
      ({ host }) => {
        host.held.remoteAccess = "paused";
        host.connect.devicesChanged();
      },
    ],
    ["the computer signs out", ({ host }) => run(host, { kind: "sign-out" })],
    ["the address is taken off the server's list", ({ at }) => at.admin("remove", ME)],
  ];
  it.each(ends)(
    "ends at once and stays closed when %s",
    async (_what, act) => {
      const setup = await reachable();
      const { host, pairing, phone } = setup;
      const open = await reach(phone, host, pairing);
      expect(open).toBeDefined();
      await act(setup);
      await vi.waitFor(() => expect(open?.ended()).toBe(true), 5_000);
      expect(host.served[0]?.stream.destroyed).toBe(true);
      expect(await reach(phone, host, pairing)).toBeUndefined();
      expect(host.served).toHaveLength(1);
    },
    TEST_MS,
  );

  it(
    "comes back by itself after Connect or the computer restarts",
    async () => {
      const { at, host, pairing, phone } = await reachable();
      await at.stop();
      await vi.waitFor(() =>
        expect(host.connect.status().signedIn).toMatchObject({
          contact: "connecting",
          problem: "unreachable",
        }),
      );
      await at.start();
      await connected(host);
      expect(host.connect.status().signedIn?.problem).toBeUndefined();
      expect(await reach(phone, host, pairing)).toBeDefined();
      host.connect.stop();
      const next = host.make();
      next.start();
      await vi.waitFor(() => expect(next.status().signedIn?.contact).toBe("connected"), 10_000);
      expect(await reach(phone, host, pairing)).toBeDefined();
    },
    TEST_MS,
  );
});

describe("accept once", () => {
  const asking = (host: Computer) =>
    vi.waitFor(() => {
      const [first] = host.connect.status().asking;
      if (first === undefined) throw new Error("Nobody asks.");
      return first;
    }, 10_000);

  /** The code a computer that asks shows its person. */
  const shownBy = (host: Computer) =>
    vi.waitFor(() => {
      const { standing } = host.connect.status();
      if (standing.kind !== "waiting" || standing.code === undefined) throw new Error("No code.");
      return standing.code;
    }, 10_000);

  const phoneCode = (phone: ConnectDevice) =>
    vi.waitFor(async () => {
      await phone.follow();
      const standing = (await phone.status()).signedIn?.standing;
      if (standing?.kind !== "waiting" || standing.code === undefined) throw new Error("No code.");
      return standing.code;
    }, 10_000);

  async function twoComputers() {
    const at = await service();
    const first = computer({}, "Studio");
    const second = computer({}, "Laptop");
    await signIn(first, at);
    await connected(first);
    expect((await signIn(second, at)).standing.kind).toBe("waiting");
    const code = await shownBy(second);
    const request = await asking(first);
    expect(request).toMatchObject({ name: "Laptop", platform: "macos", computer: true, code });
    await run(first, { kind: "accept", joinId: request.joinId, code });
    await vi.waitFor(
      () => expect(second.connect.status().standing).toEqual({ kind: "confirm", code }),
      10_000,
    );
    expect(second.held.state.circle).toBeUndefined();
    const done = await run(second, { kind: "confirm", code: code as never, matches: true });
    expect(done.standing).toEqual({ kind: "in" });
    return { at, first, second };
  }

  it(
    "shares only opted-in thread settings between accepted computers and preserves offline edits",
    async () => {
      const { at, first, second } = await twoComputers();
      const on = { kind: "sync-thread-settings", enabled: true } as const;
      const local = first.held.threadSettings;
      const changed = {
        ...local,
        putAwayThreadsWhenDone: false,
        threadSettleRules: { ...local.threadSettleRules, whenMarkedDone: false },
        completedThreadArchiveAfterDays: null,
        autoCompactIdleMinutes: 30,
        backgroundCompaction: true,
        stalledTurnLimitMinutes: 90,
      };
      first.held.threadSettings = changed;
      expect((await run(first, on)).threadSettings?.kind).toBe("in-step");
      expect(second.connect.status().threadSettings?.kind).toBe("off");
      expect(second.held.threadSettings).toEqual(local);
      const choosing = (await run(second, on)).threadSettings;
      const groups = DEFAULT_CONNECT_THREAD_GROUPS;
      const mine = groups.map((group) => connectThreadSettingsPart(local, group));
      const theirs = groups.map((group) => connectThreadSettingsPart(changed, group));
      expect(choosing).toEqual({ kind: "choose", groups, mine, theirs, revision: 1 });
      const choose = {
        kind: "choose-thread-settings",
        keep: "connect",
        mine,
        revision: 1,
      } as const;
      expect((await run(second, choose)).threadSettings?.kind).toBe("in-step");
      const shared = { ...local, ...connectThreadSettingsPatch(theirs) };
      expect(second.held.threadSettings).toEqual(shared);
      expect(second.connect.status().profile.kind).toBe("off");

      second.held.threadSettings = { ...shared, putAwayThreadsWhenDone: true };
      second.connect.threadSettingsChanged();
      await second.connect.look();
      first.connect.stop();
      const restarted = { ...first, connect: first.make() };
      await restarted.connect.look();
      const edited = { ...changed, putAwayThreadsWhenDone: true };
      expect(first.held.threadSettings).toEqual(edited);

      // Both edit archive timing offline. The other computer also changes
      // a Settle trigger, which follows even while archive timing waits.
      const here = { ...edited, completedThreadArchiveAfterDays: 45 };
      const there = { ...shared, completedThreadArchiveAfterDays: 15 };
      first.held.threadSettings = here;
      second.held.threadSettings = there;
      second.connect.threadSettingsChanged();
      await second.connect.look();
      restarted.connect.threadSettingsChanged();
      await restarted.connect.look();
      const archive = [connectThreadSettingsPart(here, "archive")];
      expect(restarted.connect.status().threadSettings).toMatchObject({
        kind: "choose",
        groups,
        mine: archive,
        theirs: [connectThreadSettingsPart(there, "archive")],
        revision: 3,
      });
      expect((await run(restarted, choose)).threadSettings?.kind).toBe("choose");
      expect(first.held.threadSettings).toEqual({ ...here, putAwayThreadsWhenDone: false });
      await run(restarted, { ...choose, keep: "this-computer", revision: 3, mine: archive });
      expect((await run(second, on)).threadSettings?.kind).toBe("in-step");
      expect(second.held.threadSettings).toEqual({ ...there, completedThreadArchiveAfterDays: 45 });

      const unaccepted = computer();
      await signIn(unaccepted, at);
      expect(await unaccepted.connect.command(on)).toMatchObject({
        status: "refused",
        kind: "not-allowed",
      });
      expect(unaccepted.held.state.threadSettings).toBeUndefined();
      await run(second, { kind: "delete-thread-settings-copy" });
      first.held.threadSettings = local;
      restarted.connect.threadSettingsChanged();
      await restarted.connect.look();
      expect(restarted.connect.status().threadSettings?.kind).toBe("off");
      expect(first.held.threadSettings).toEqual(local);
    },
    TEST_MS,
  );

  it(
    "syncs only the overlap, forgets deselected groups and does not recreate a deleted first choice",
    async () => {
      const { first, second } = await twoComputers();
      const on = { kind: "sync-thread-settings", enabled: true } as const;
      const local = first.held.threadSettings;
      first.held.threadSettings = {
        ...local,
        stalledTurnLimitMinutes: 90,
        backgroundCompaction: true,
      };
      await run(first, { ...on, groups: ["limits"] });
      await run(second, on);
      expect(second.held.threadSettings).toEqual(local);
      expect(first.held.state.threadSettings?.agreed.map((v) => v.settings.group)).toEqual([
        "limits",
      ]);

      // No compaction values have been uploaded by either computer. The
      // second can publish its own defaults without a first-use conflict.
      const more = { ...on, groups: ["compaction", "limits"] } as const;
      const choice = (await run(second, more)).threadSettings;
      expect(choice).toMatchObject({
        kind: "choose",
        groups: more.groups,
        revision: 3,
        mine: [connectThreadSettingsPart(local, "limits")],
        theirs: [connectThreadSettingsPart(first.held.threadSettings, "limits")],
      });
      if (choice?.kind !== "choose") throw new Error("Missing limits choice.");
      await run(second, {
        kind: "choose-thread-settings",
        keep: "connect",
        mine: choice.mine,
        revision: choice.revision,
      });
      expect(second.held.threadSettings).toEqual({ ...local, stalledTurnLimitMinutes: 90 });
      const less = { ...on, groups: ["compaction"] } as const;
      await run(second, less);
      expect(second.held.state.threadSettings?.agreed.map((v) => v.settings.group)).toEqual([
        "compaction",
      ]);
      second.held.threadSettings = { ...local, stalledTurnLimitMinutes: 30 };
      await run(second, less);
      await run(first, on);
      expect(first.held.threadSettings.stalledTurnLimitMinutes).toBe(90);
      expect((await run(second, more)).threadSettings).toMatchObject({
        kind: "choose",
        mine: [connectThreadSettingsPart(second.held.threadSettings, "limits")],
      });
      await run(second, { ...on, enabled: false });
      await run(second, { ...on, groups: ["limits"] });
      expect(second.held.state.threadSettings).toMatchObject({ seenRevision: 3, agreed: [] });
      await run(first, { kind: "delete-thread-settings-copy" });
      await run(first, { ...on, groups: ["settle"] });
      second.connect.stop();
      const restarted = { ...second, connect: second.make() };
      await restarted.connect.look();
      expect(restarted.connect.status().threadSettings).toEqual({ kind: "off" });
      expect(second.held.threadSettings.stalledTurnLimitMinutes).toBe(30);
    },
    TEST_MS,
  );

  it(
    "keeps deselection across an outage and sends no request for a local-only edit",
    async () => {
      const at = await service();
      let offline = false;
      const requests: string[] = [];
      const first = computer({
        fetch: async (url, init) => {
          if (url.includes(CONNECT_ROUTES.threadSettings)) {
            requests.push(new URL(url).search);
            if (offline) throw new Error("Offline");
          }
          return fetch(url, init);
        },
      });
      await signIn(first, at);
      await connected(first);
      const on = { kind: "sync-thread-settings", enabled: true } as const;
      await run(first, on);
      offline = true;
      expect(await first.connect.command({ ...on, groups: ["archive"] })).toMatchObject({
        status: "refused",
        kind: "unreachable",
        connect: { threadSettings: { kind: "paused", groups: ["archive"] } },
      });
      expect(first.held.state.threadSettings?.agreed.map((v) => v.settings.group)).toEqual([
        "archive",
      ]);
      const previous = defaultShellSettings();
      const settings = { ...previous, putAwayThreadsWhenDone: !previous.putAwayThreadsWhenDone };
      first.held.threadSettings = connectThreadSettingsOf(settings);
      first.connect.threadSettingsChanged({ previous, settings });
      await first.connect.look();
      expect(requests).toEqual(["?groups=settle,archive", "", "?groups=archive"]);
      first.connect.stop();
      offline = false;
      const restarted = first.make();
      await restarted.look();
      expect(restarted.status().threadSettings).toMatchObject({
        kind: "in-step",
        groups: ["archive"],
      });
      expect(requests.slice(3)).toEqual(["?groups=archive"]);
      expect(first.held.threadSettings.putAwayThreadsWhenDone).toBe(
        settings.putAwayThreadsWhenDone,
      );
    },
    TEST_MS,
  );

  it(
    "respects a deletion after Connect saved the first change but its reply was lost",
    async () => {
      const { first, second } = await twoComputers();
      const on = { kind: "sync-thread-settings", enabled: true } as const;
      first.connect.stop();
      const interrupted = first.make({
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          if (init.method === "PUT" && url.endsWith(CONNECT_ROUTES.threadSettings)) {
            await response.text();
            throw new Error("Connection closed before receipt.");
          }
          return response;
        },
      });
      expect(await interrupted.command(on)).toMatchObject({
        status: "refused",
        kind: "unreachable",
      });
      expect(first.held.state.threadSettings).toMatchObject({ seenRevision: 0, agreed: [] });
      interrupted.stop();
      await run(second, { kind: "delete-thread-settings-copy" });
      const restarted = first.make();
      await restarted.look();
      expect(restarted.status().threadSettings).toEqual({ kind: "off" });
    },
    TEST_MS,
  );

  it(
    "pauses on a changed signed copy, retries and leaves settings local after an account change",
    async () => {
      const { at, first, second } = await twoComputers();
      const on = { kind: "sync-thread-settings", enabled: true } as const;
      await run(first, on);
      const local = second.held.threadSettings;
      second.connect.stop();
      let tamper = true;
      let raceDelete = false;
      const next = {
        ...second,
        connect: second.make({
          fetch: async (url, init) => {
            if (raceDelete && init.method === "DELETE") {
              first.held.threadSettings = { ...local, completedThreadArchiveAfterDays: 45 };
              first.connect.threadSettingsChanged();
              await first.connect.look();
            }
            const response = await fetch(url, init);
            if (!tamper || !url.includes(`${CONNECT_ROUTES.threadSettings}?groups=`))
              return response;
            const body = decodeConnectThreadSettingsCopy(await response.json());
            if (body.signed === undefined) throw new Error("Missing thread settings.");
            return Response.json({
              ...body,
              signed: body.signed.map((part) =>
                part.settings.group === "archive"
                  ? {
                      ...part,
                      settings: { ...part.settings, completedThreadArchiveAfterDays: null },
                    }
                  : part,
              ),
            });
          },
        }),
      };
      await next.connect.look();
      expect(await next.connect.command(on)).toMatchObject({
        status: "refused",
        kind: "thread-settings-unverified",
        connect: { threadSettings: { kind: "paused" } },
      });
      expect(next.held.threadSettings).toEqual(local);
      expect(next.held.state.threadSettings).toMatchObject({ seenRevision: 1, agreed: [] });
      tamper = false;
      expect((await run(next, on)).threadSettings?.kind).toBe("in-step");
      raceDelete = true;
      expect(await next.connect.command({ kind: "delete-thread-settings-copy" })).toMatchObject({
        status: "refused",
        kind: "thread-settings-changed",
      });
      await run(next, on);
      expect(next.held.threadSettings.completedThreadArchiveAfterDays).toBe(45);
      await signIn(next, at, OTHER);
      expect(next.connect.status().threadSettings?.kind).toBe("off");
    },
    TEST_MS,
  );

  /** Accepts a phone on one computer; it is known on every one from then on. */
  async function acceptPhone(at: ConnectServiceProcess, host: Computer) {
    const phone = await signPhoneIn(at, ME);
    const code = await phoneCode(phone);
    const request = await asking(host);
    expect(request).toMatchObject({ name: "Phone", platform: "ios", computer: false, code });
    await run(host, { kind: "accept", joinId: request.joinId, code: code as never });
    await phone.follow();
    expect((await phone.status()).signedIn?.standing).toEqual({ kind: "in" });
    return phone;
  }

  it(
    "adds a phone to every computer after one click on one of them, and takes it off them all",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await acceptPhone(at, first);
      const listed = await phone.computers();
      if (listed.status !== "ok") throw new Error(listed.kind);
      expect(listed.value.map(({ name }) => name).sort()).toEqual(["Laptop", "Studio"]);
      for (const host of [first, second]) {
        const key = pairingKey();
        const added = await phone.add({
          hostId: host.identity.hostId as never,
          devicePublicKey: key.spki as never,
        });
        expect(added).toMatchObject({
          status: "added",
          computer: { ...host.identity, origin: host.origin, routes: [] },
        });
        expect(host.devices).toMatchObject([{ fingerprint: key.fingerprint, state: "active" }]);
        const open = await reach(phone, host, key);
        expect(open).toBeDefined();
        open?.close();
      }
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.accepted).toHaveLength(3);
      const entry = account.entries.find(({ role }) => role === "device");
      await run(first, { kind: "sign-out-entry", entryId: entry?.entryId as never });
      for (const host of [first, second]) {
        await vi.waitFor(() => expect(host.devices[0]?.state).toBe("revoked"), 10_000);
        expect(host.held.state.added).toEqual([]);
      }
      expect(await phone.computers()).toMatchObject({ status: "refused" });
    },
    TEST_MS,
  );

  /** A phone on both computers: a new device on the first, and paired with a code before on the second. */
  async function phoneOnBoth() {
    const { at, first, second } = await twoComputers();
    const paired = pairingKey();
    second.devices.push({
      deviceId: randomUUID(),
      label: "Ada's iPhone",
      fingerprint: paired.fingerprint,
      origin: second.origin,
      state: "active",
    });
    const phone = await acceptPhone(at, first);
    const keys = [pairingKey(), paired] as const;
    for (const [index, host] of [first, second].entries()) {
      const devicePublicKey = keys[index]?.spki as never;
      const added = await phone.add({ hostId: host.identity.hostId as never, devicePublicKey });
      expect(added).toMatchObject({ status: "added" });
    }
    expect([...first.devices, ...second.devices].map(({ state }) => state)).toEqual([
      "active",
      "active",
    ]);
    return { at, first, second, phone };
  }
  const states = (...hosts: ReadonlyArray<Computer>) =>
    hosts.map(({ devices }) => devices.map(({ state }) => state));

  it(
    "takes a phone that signs itself out off every computer, but not what was paired with a code",
    async () => {
      const { first, phone, second } = await phoneOnBoth();
      expect(await phone.signOut()).toBeUndefined();
      await vi.waitFor(() => expect(states(first)).toEqual([["revoked"]]), 10_000);
      await vi.waitFor(() => expect(second.held.state.added).toEqual([]), 10_000);
      expect(states(second)).toEqual([["active"]]);
      const account = await first.connect.account();
      expect(account).toMatchObject({ status: "ok", leftBehind: [] });
    },
    TEST_MS,
  );

  it(
    "signs everyone out everywhere, and no computer keeps what any of them was given",
    async () => {
      const { at, first, phone, second } = await phoneOnBoth();
      const out = await run(first, { kind: "sign-out-everywhere" });
      expect(out.signedIn).toBeUndefined();
      await vi.waitFor(
        () => expect(second.connect.status().signedIn?.contact).toBe("ended"),
        10_000,
      );
      await vi.waitFor(() => expect(states(first, second)).toEqual([["revoked"], ["revoked"]]));
      expect(second.held.state.circle).toBeUndefined();
      expect(await phone.follow()).toBe("not-signed-in");
      expect(at.admin("sign-out", ME)).toContain("Signed out 0 ");
      // Nobody is left to accept anyone, so the next computer begins again.
      expect((await signIn(second, at)).standing).toEqual({ kind: "in" });
    },
    TEST_MS,
  );

  it(
    "signs nobody out everywhere while Connect is away, so the person can try again",
    async () => {
      const { at, first, second } = await twoComputers();
      await at.stop();
      const answer = await first.connect.command({ kind: "sign-out-everywhere" });
      expect(answer).toMatchObject({ status: "refused", kind: "unreachable" });
      expect(answer.connect.signedIn).toBeDefined();
      expect(first.held.state.circle).toHaveLength(2);
      await at.start();
      await connected(second);
      expect(second.connect.status().standing).toEqual({ kind: "in" });
    },
    TEST_MS,
  );

  it(
    "tells a computer that was away it was signed out, and who went before it",
    async () => {
      const { at, first, phone, second } = await phoneOnBoth();
      second.connect.stop();
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      const entryOf = (name: string) => {
        const entry = account.entries.find((each) => each.name === name);
        if (entry === undefined) throw new Error(`${name} is not on the account.`);
        return { kind: "sign-out-entry", entryId: entry.entryId } as const;
      };
      await run(first, entryOf("Phone"));
      await run(first, entryOf("Laptop"));
      expect(await phone.follow()).toBe("not-signed-in");
      expect(states(second)).toEqual([["active"]]);
      // Its key is unknown now, so only its last list can say what happened.
      const back = second.make();
      back.start();
      await vi.waitFor(() => expect(back.status().signedIn?.contact).toBe("ended"), 10_000);
      await vi.waitFor(() => expect(states(second)).toEqual([["revoked"]]), 10_000);
      expect(second.held.state).toMatchObject({ added: [] });
      expect(second.held.state.circle).toBeUndefined();
      await back.command({ kind: "sign-out" });
      expect(at.admin("sign-out", ME)).toContain("Signed out 1 ");
    },
    TEST_MS,
  );

  it(
    "shows who is accepted with no sign-in left, by name, and takes them off",
    async () => {
      const { at, first, phone, second } = await phoneOnBoth();
      // Ended by the service, as one unused for long is: no computer signed anything.
      const signedIn = (await phone.status()).signedIn;
      if (signedIn === undefined) throw new Error("The phone is not signed in.");
      expect(await phone.signOutEntry(signedIn.entryId)).toBeUndefined();
      // Too late to write itself off the list, and it says so.
      expect(await phone.signOut()).toBe("not-signed-in");
      const account = await second.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.accepted).toHaveLength(2);
      const [left] = account.leftBehind;
      expect(account.leftBehind).toMatchObject([{ computer: false, name: "Ada's iPhone" }]);
      expect(states(first, second)).toEqual([["active"], ["active"]]);
      const own = { kind: "take-off", member: second.identity.identityFingerprint } as const;
      expect(await second.connect.command(own)).toMatchObject({ kind: "not-allowed" });
      await run(second, { kind: "take-off", member: left?.member ?? "" });
      await vi.waitFor(() => expect(states(first, second)).toEqual([["revoked"], ["revoked"]]));
      expect(await second.connect.account()).toMatchObject({ leftBehind: [] });
      expect(at.admin("sign-out", ME)).toContain("Signed out 2 ");
    },
    TEST_MS,
  );

  it(
    "says that a computer is still accepted when its sign-in ended before it signed out",
    async () => {
      const { at, first, second } = await twoComputers();
      at.admin("sign-out", ME);
      const answer = await second.connect.command({ kind: "sign-out" });
      expect(answer).toMatchObject({ status: "refused", kind: "not-signed-in" });
      expect(answer.connect.signedIn).toBeUndefined();
      await signIn(first, at);
      expect(await first.connect.account()).toMatchObject({ leftBehind: [{ computer: true }] });
    },
    TEST_MS,
  );

  it(
    "goes by who proved to be a computer, not by who calls itself one",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await acceptPhone(at, first);
      // Someone in the person's mail signs in and claims to be the second computer.
      const rogue = computer({}, "Rogue");
      Object.assign(rogue.identity, second.identity);
      await run(rogue, { kind: "ask-email-code", address: at.address as never, email: ME });
      await run(rogue, { kind: "enter-code", code: at.code(ME) });
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      const claims = account.entries.filter(
        ({ computer: listed }) => listed?.hostId === second.identity.hostId,
      );
      expect(claims.map(({ name }) => name).sort()).toEqual(["Laptop", "Rogue"]);
      const accepted = claims.filter(({ entryId }) => account.accepted.includes(entryId));
      expect(accepted.map(({ name }) => name)).toEqual(["Laptop"]);
      const listed = await phone.computers();
      expect(listed.status === "ok" && listed.value.map(({ name }) => name).sort()).toEqual([
        "Laptop",
        "Studio",
      ]);
      // Signing it out leaves the computer it named alone.
      const entry = claims.find(({ name }) => name === "Rogue");
      await run(first, { kind: "sign-out-entry", entryId: entry?.entryId as never });
      expect(first.held.state.circle).toHaveLength(3);
      expect(second.connect.status().standing).toEqual({ kind: "in" });
    },
    TEST_MS,
  );

  it(
    "adds a window of one computer to another, with the first one's word",
    async () => {
      const { first, second } = await twoComputers();
      const key = pairingKey();
      const request = {
        hostId: first.identity.hostId as never,
        devicePublicKey: key.spki as never,
      };
      const added = await second.connect.addComputer(request);
      expect(added).toMatchObject({
        status: "added",
        computer: { ...first.identity, name: "Studio", deviceId: first.devices[0]?.deviceId },
      });
      // Asked again with the same key, it is the same device.
      expect(await second.connect.addComputer(request)).toEqual(added);
      expect(first.devices).toHaveLength(1);
      // Another key takes the place of the first: one device for each.
      const next = pairingKey();
      await second.connect.addComputer({ ...request, devicePublicKey: next.spki as never });
      expect(first.devices.map(({ state }) => state)).toEqual(["revoked", "active"]);
      expect(
        await second.connect.addComputer({ ...request, hostId: randomUUID() as never }),
      ).toMatchObject({ kind: "not-found" });
      first.held.remoteAccess = "paused";
      expect(await second.connect.addComputer(request)).toMatchObject({ kind: "not-reachable" });
      first.held.remoteAccess = "on";
      first.connect.stop();
      expect(await second.connect.addComputer(request)).toMatchObject({ kind: "offline" });
    },
    TEST_MS,
  );

  it(
    "keeps a device off the one computer it was removed on, until its person lets it back",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await acceptPhone(at, first);
      const add = () =>
        phone.add({
          hostId: first.identity.hostId as never,
          devicePublicKey: pairingKey().spki as never,
        });
      expect(await add()).toMatchObject({ status: "added" });
      first.setDevice(first.devices[0]?.deviceId ?? "", "revoked");
      expect(await add()).toEqual({ status: "refused", kind: "removed-there" });
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.removedHere).toHaveLength(1);
      await run(first, { kind: "let-back-in", entryId: account.removedHere[0] as never });
      expect(await add()).toMatchObject({ status: "added" });
      // One that ran out, or signed itself out, is simply added again.
      first.setDevice(first.devices[1]?.deviceId ?? "", "expired");
      expect(await add()).toMatchObject({ status: "added" });
      first.setDevice(first.devices[2]?.deviceId ?? "", "left");
      expect(await add()).toMatchObject({ status: "added" });
    },
    TEST_MS,
  );

  it(
    "takes what accepting gave off again on signing out, and keeps what was paired with a code",
    async () => {
      const { at, first } = await twoComputers();
      const paired = pairingKey();
      const { fingerprint } = paired;
      const deviceId = randomUUID();
      first.devices.push({
        deviceId,
        label: "Phone",
        fingerprint,
        origin: first.origin,
        state: "active",
      });
      const phone = await acceptPhone(at, first);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: paired.spki as never });
      expect(first.devices).toHaveLength(1);
      await phone.add({ hostId, devicePublicKey: pairingKey().spki as never });
      await run(first, { kind: "sign-out" });
      expect(first.devices.map(({ state }) => state)).toEqual(["active", "revoked"]);
      expect(first.held.state.circle).toBeUndefined();
      // Back again, it is a stranger until another of the computers accepts it.
      expect((await signIn(first, at)).standing.kind).toBe("waiting");
    },
    TEST_MS,
  );

  it(
    "ends the sign-in of whoever is declined, and of a computer whose code did not match",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await phoneCode(phone);
      const { joinId } = await asking(first);
      await run(first, { kind: "decline", joinId });
      expect(await phone.follow()).toBe("not-signed-in");
      const third = computer({}, "Loft");
      await signIn(third, at);
      const code = await shownBy(third);
      const request = await vi.waitFor(async () => await asking(second), 10_000);
      const wrong = code === "000 000" ? "000 001" : "000 000";
      expect(
        await second.connect.command({
          kind: "accept",
          joinId: request.joinId,
          code: wrong as never,
        }),
      ).toMatchObject({ kind: "not-found" });
      await run(second, { kind: "accept", joinId: request.joinId, code: code as never });
      await vi.waitFor(() => expect(third.connect.status().standing.kind).toBe("confirm"), 10_000);
      const out = await run(third, { kind: "confirm", code: code as never, matches: false });
      expect(out.signedIn).toBeUndefined();
      expect(third.held.state.circle).toBeUndefined();
    },
    TEST_MS,
  );

  it(
    "puts back what a restored service lost, and starts over when every computer is gone",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await acceptPhone(at, first);
      const kept = first.held.state.circle;
      expect(kept).toHaveLength(3);
      // The older copy, as a restored backup has it.
      await at.stop();
      at.forgetCircles();
      await at.start();
      await connected(first);
      await vi.waitFor(async () => {
        await phone.follow();
        expect((await phone.computers()).status).toBe("ok");
      }, 10_000);
      expect(first.held.state.circle).toEqual(kept);
      await run(first, { kind: "sign-out" });
      await run(second, { kind: "sign-out" });
      await phone.follow();
      expect((await phone.status()).signedIn?.standing).toEqual({ kind: "no-computer" });
      expect((await signIn(second, at)).standing).toEqual({ kind: "in" });
      await acceptAgain(phone, second);
    },
    TEST_MS,
  );

  it(
    "follows nobody who starts over from the person's mail, unless the person says so",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await acceptPhone(at, first);
      const key = pairingKey();
      await phone.add({
        hostId: first.identity.hostId as never,
        devicePublicKey: key.spki as never,
      });
      await run(first, { kind: "sync-thread-settings", enabled: true });
      const stranger = computer({}, "Stranger");
      await signIn(stranger, at);
      expect((await run(stranger, { kind: "start-over" })).standing).toEqual({ kind: "in" });
      await vi.waitFor(() => expect(first.connect.status().standing.kind).toBe("waiting"), 10_000);
      expect(first.connect.status().threadSettings?.kind).toBe("off");
      expect(first.devices).toMatchObject([{ fingerprint: key.fingerprint, state: "active" }]);
      const code = await phoneCode(phone);
      const request = await vi.waitFor(() => {
        const asks = stranger.connect.status().asking.find(({ name }) => name === "Phone");
        if (asks === undefined) throw new Error("The phone does not ask.");
        return asks;
      }, 10_000);
      await run(stranger, { kind: "accept", joinId: request.joinId, code: code as never });
      await phone.follow();
      expect((await phone.status()).signedIn?.standing).toEqual({ kind: "confirm", code });
      expect(await phone.computers()).toMatchObject({ status: "refused" });
      expect(await phone.confirm("no code")).toBe("not-found");
      expect((await phone.status()).signedIn?.standing.kind).toBe("confirm");
      expect(await phone.confirm(code)).toBeUndefined();
      const listed = await phone.computers();
      expect(listed.status === "ok" && listed.value.map(({ name }) => name)).toEqual(["Stranger"]);
    },
    TEST_MS,
  );

  async function acceptAgain(phone: ConnectDevice, host: Computer) {
    const code = await phoneCode(phone);
    const request = await asking(host);
    await run(host, { kind: "accept", joinId: request.joinId, code: code as never });
    await phone.follow();
    expect((await phone.status()).signedIn?.standing).toEqual({ kind: "in" });
  }
});

describe("a Connect service that lies", () => {
  /** A WebSocket whose every message passes through `change`, as a hostile service in the middle. */
  const altered = (change: (data: unknown, url: string) => unknown) =>
    class extends WebSocket {
      override addEventListener(type: string, listener: unknown): void {
        const heard = listener as (event: unknown) => void;
        super.addEventListener(type as "message", (event) =>
          heard(
            type === "message"
              ? { data: change((event as MessageEvent).data, this.url) }
              : (event as unknown),
          ),
        );
      }
    } as unknown as typeof WebSocket;

  it(
    "gets no connection served by inventing a device, replaying an answer or joining another",
    async () => {
      const at = await service();
      const pairing = pairingKey();
      const invented = pairingKey();
      const answers: string[] = [];
      let lie: "invent" | "replay" | "join" | undefined;
      const host = computer({
        WebSocket: altered((data, url) => {
          if (typeof data !== "string") return data;
          const message = JSON.parse(data) as Record<string, unknown>;
          if (lie === "invent" && message["kind"] === "connection") {
            return JSON.stringify({ ...message, pairingKeyFingerprint: invented.fingerprint });
          }
          if (
            lie === "join" &&
            url.endsWith(CONNECT_ROUTES.serve) &&
            message["kind"] === "joined"
          ) {
            return JSON.stringify({ ...message, connectionId: randomUUID() });
          }
          if (message["kind"] === "answer") {
            answers.push(data);
            if (lie === "replay") return answers[0];
          }
          return data;
        }),
      });
      const { fingerprint } = pairing;
      host.devices.push({
        deviceId: randomUUID(),
        label: "Phone",
        fingerprint,
        origin: host.origin,
        state: "active",
      });
      await signIn(host, at);
      await connected(host);
      const phone = await signPhoneIn(at, ME);
      expect(await reach(phone, host, pairing)).toBeDefined();
      for (const each of ["invent", "replay", "join"] as const) {
        lie = each;
        expect(await reach(phone, host, pairing, { timeoutMs: 1_000 })).toBeUndefined();
      }
      expect(host.served).toHaveLength(1);
    },
    TEST_MS,
  );
});

describe("a profile kept in step", () => {
  const ada: UserProfile = { ...EMPTY, displayName: "Ada", accent: "teal" };
  const grace: UserProfile = { ...EMPTY, displayName: "Grace", accent: "rose" };

  it(
    "goes to an empty computer, follows an edit, and asks a computer that has its own",
    async () => {
      const at = await service();
      const first = computer();
      const second = computer();
      first.held.profile = ada;
      await signIn(first, at);
      await signIn(second, at);
      expect((await run(first, { kind: "sync-profile", enabled: true })).profile.kind).toBe(
        "in-step",
      );
      await run(second, { kind: "sync-profile", enabled: true });
      expect(second.held.profile).toEqual(ada);

      second.held.profile = grace;
      second.connect.profileChanged();
      await second.connect.look();
      await first.connect.look();
      expect(first.held.profile).toEqual(ada);
      first.connect.stop();
      const looksOften = first.make({ timing: { profileLookMs: 0 } });
      await looksOften.look();
      expect(first.held.profile).toEqual(grace);
      expect(looksOften.status().profile.kind).toBe("in-step");

      // A computer with a profile of its own is asked, and takes nothing until it answers.
      const third = computer();
      third.held.profile = ada;
      await signIn(third, at);
      await run(third, { kind: "sync-profile", enabled: true });
      expect(third.connect.status().profile).toEqual({ kind: "choose", theirs: grace });
      expect(third.held.profile).toEqual(ada);
      expect((await run(third, { kind: "choose-profile", keep: "connect" })).profile.kind).toBe(
        "in-step",
      );
      expect(third.held.profile).toEqual(grace);
    },
    TEST_MS,
  );

  it(
    "keeps an edit made against an older copy beside the newer one, and does not bring back a deleted copy",
    async () => {
      const at = await service();
      const first = computer();
      const second = computer();
      first.held.profile = ada;
      for (const host of [first, second]) {
        await signIn(host, at);
        await run(host, { kind: "sync-profile", enabled: true });
      }
      second.held.profile = grace;
      second.connect.profileChanged();
      await second.connect.look();
      const edited: UserProfile = { ...ada, accent: "amber" };
      first.held.profile = edited;
      first.connect.profileChanged();
      await first.connect.look();
      expect(first.connect.status().profile).toEqual({ kind: "choose", theirs: grace });
      await run(first, { kind: "choose-profile", keep: "this-computer" });
      expect(first.held.profile).toEqual(edited);

      await run(second, { kind: "delete-profile-copy" });
      expect(second.connect.status().profile).toEqual({ kind: "off" });
      first.connect.profileChanged();
      await first.connect.look();
      expect(first.connect.status().profile).toEqual({ kind: "off" });
      expect(first.held.profile).toEqual(edited);
    },
    TEST_MS,
  );

  it("takes no picture that is not the image it says it is", () => {
    const picture = (dataUrl: string): UserProfile => ({
      ...EMPTY,
      avatar: { kind: "image", source: "upload", dataUrl: dataUrl as never },
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    expect(avatarIsItsDeclaredImage(picture(`data:image/png;base64,${png}`))).toBe(true);
    expect(avatarIsItsDeclaredImage(picture(`data:image/jpeg;base64,${png}`))).toBe(false);
    const script = Buffer.from("<svg onload=alert(1)>").toString("base64");
    expect(avatarIsItsDeclaredImage(picture(`data:image/png;base64,${script}`))).toBe(false);
  });
});

describe("a pass to publish a link", () => {
  it(
    "is asked for only for Connect's own share service",
    async () => {
      const shareOrigin = "https://share.octant.example.com";
      const at = await service({
        environment: {
          OCTANT_CONNECT_SHARE_ORIGIN: shareOrigin,
          OCTANT_CONNECT_SHARE_PASS_KEY: "k".repeat(43),
        },
      });
      const host = computer();
      const link = { serviceUrl: shareOrigin, shareId: "A".repeat(22) };
      expect(await host.connect.sharePassFor(link)).toBeUndefined();
      expect((await signIn(host, at)).signedIn?.shareAddress).toBe(shareOrigin);
      expect(await host.connect.sharePassFor(link)).toMatch(/^v1\./);
      expect(
        await host.connect.sharePassFor({ ...link, serviceUrl: "https://share.example.net" }),
      ).toBeUndefined();
    },
    TEST_MS,
  );
});

it("knows a service's close codes from the WebSocket's own", () => {
  for (const code of Object.values(CONNECT_CLOSE)) expect(code).toBeGreaterThanOrEqual(4_000);
});
