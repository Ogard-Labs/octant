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
  CONNECT_HOST_ROUTES,
  CONNECT_ROUTES,
  DEFAULT_CONNECT_THREAD_GROUPS,
  decodeConnectOpenRequest,
  decodeConnectThreadSettingsCopy,
} from "@octant/contracts/octant-connect";
import { CONNECT_CIRCLE_ROUTES } from "@octant/contracts/octant-connect-circle";
import type { DeviceAccessLevel } from "@octant/contracts/remote-access";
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
import { TestAuthenticator } from "../../../connect/src/connect.test-support.ts";
import { runConnectCliCommand } from "../../../../packages/cli/src/connectCommand.ts";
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
  const levels = new Map<string, DeviceAccessLevel>();
  const announced: string[] = [];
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
        accessLevel: (deviceId) => levels.get(deviceId) ?? "full",
        admit: ({ accessLevel, label, publicKeyPem }) => {
          const deviceId = randomUUID();
          levels.set(deviceId, accessLevel);
          const der = createPublicKey(publicKeyPem).export({ format: "der", type: "spki" });
          const fingerprint = createHash("sha256").update(der).digest("hex");
          devices.push({ deviceId, label, fingerprint, origin, state: "active" });
          return deviceId;
        },
        announce: (deviceId) => announced.push(deviceId),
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
  return {
    ...{ identity, keys, devices, levels, announced, served, held, connect, make, origin },
    setDevice,
  };
}
type Computer = ReturnType<typeof computer>;

async function run(host: Computer, command: ConnectHostCommand) {
  const answer = await host.connect.command(command);
  expect(answer).toMatchObject({ status: "ok" });
  return answer.connect;
}

/** The code mailed since there were this many. */
const mailedAfter = (at: ConnectServiceProcess, before: number) =>
  vi.waitFor(() => {
    const newest = at.mailed.at(-1);
    if (newest === undefined || at.mailed.length === before) throw new Error("No mail.");
    return newest;
  }, 10_000);

type After = Pick<Extract<ConnectHostCommand, { readonly kind: "ask-email-code" }>, "then">;

/** With the code whoever runs the server prints, which proves the person. */
async function signIn(host: Computer, at: ConnectServiceProcess, email = ME, after: After = {}) {
  const before = at.mailed.length;
  const address = at.address as never;
  const asked = await run(host, { kind: "ask-email-code", address, email, ...after });
  const via = asked.signIn?.via;
  // Here by then, so whoever signs in next does not take it for their own.
  if (via?.kind === "email" && via.delivery === "mail") await mailedAfter(at, before);
  return await run(host, { kind: "enter-code", code: at.code(email) });
}

/** With what only the person's mail account gives, and whoever reads it. */
async function signInByMail(host: Computer, at: ConnectServiceProcess, after: After = {}) {
  const before = at.mailed.length;
  const address = at.address as never;
  await run(host, { kind: "ask-email-code", address, email: ME, ...after });
  return await run(host, { kind: "enter-code", code: await mailedAfter(at, before) });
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

/** The code a phone that asks shows its person. */
const phoneCode = (phone: ConnectDevice) =>
  vi.waitFor(async () => {
    await phone.follow();
    const standing = (await phone.status()).signedIn?.standing;
    if (standing?.kind !== "waiting" || standing.code === undefined) throw new Error("No code.");
    return standing.code;
  }, 10_000);

/** What each is called until it is accepted, whatever name it gave itself. */
const MAC = { name: "Mac", computer: true };
const PHONE = { name: "iPhone or iPad", computer: false };

/** Types on one computer what the new device shows, which is the only place the code is. */
async function accept(by: Computer, code: string, whom: typeof MAC) {
  await asking(by);
  expect(JSON.stringify(by.connect.status())).not.toContain(code);
  const answer = await by.connect.command({ kind: "accept", code });
  expect(answer).toMatchObject({ status: "ok", accepted: whom });
}

async function acceptComputer(by: Computer, host: Computer) {
  await connected(by);
  const code = await shownBy(host);
  await accept(by, code, MAC);
  await vi.waitFor(
    () => expect(host.connect.status().standing).toEqual({ kind: "confirm", code }),
    10_000,
  );
  const done = await run(host, { kind: "confirm", code, matches: true });
  expect(done.standing).toEqual({ kind: "in" });
}

/** Accepts a phone on one computer; it is known on every one from then on. */
async function acceptPhone(host: Computer, phone: ConnectDevice) {
  await connected(host);
  await accept(host, await phoneCode(phone), PHONE);
  await phone.follow();
  expect((await phone.status()).signedIn?.standing.kind).toBe("in");
}

describe("signing a phone in", () => {
  it(
    "shows it the account's computers, and nothing once the service ended it",
    async () => {
      const { at, host, phone } = await reachable();
      await acceptPhone(host, phone);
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
        // The first computer let itself in.
        accepted: [
          { entryId: done.signedIn?.entryId, at: expect.any(String), by: done.signedIn?.entryId },
        ],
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
    "takes it from the regular look that its sign-in has ended, when nothing said so before",
    async () => {
      const at = await service();
      let isAway = false;
      const host = computer({
        fetch: async (url, init) => {
          if (isAway) throw new Error("The network went away.");
          return await fetch(url, init);
        },
        // It hears neither that the contact ended nor why.
        WebSocket: class extends WebSocket {
          override addEventListener(type: string, listener: unknown): void {
            if (type === "close" || type === "error") return;
            super.addEventListener(type as "message", listener as (event: unknown) => void);
          }
        } as unknown as typeof WebSocket,
      });
      await signIn(host, at);
      await connected(host);
      isAway = true;
      const renamed = await host.connect.command({ kind: "rename", name: "Desk" as never });
      expect(renamed).toMatchObject({ status: "refused", kind: "unreachable" });
      isAway = false;
      at.admin("sign-out", ME);
      expect(host.connect.status().signedIn?.contact).toBe("connected");
      await expect(host.connect.look()).resolves.toBeUndefined();
      expect(host.connect.status().signedIn?.contact).toBe("ended");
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
      expect(host.connect.status().reachable).toBe(true);
      await connected(host);
      // What the person turned off since the first time stays off.
      await run(host, { kind: "reach", reachable: false });
      host.held.remoteAccess = "off";
      expect(await signIn(host, at)).toMatchObject({ reachable: false, remoteAccess: "off" });
      await connected(host);
      // Another account is another matter: nothing carries over to it.
      expect(await signIn(host, at, OTHER)).toMatchObject({
        signedIn: { email: OTHER },
        standing: { kind: "in" },
        reachable: true,
        remoteAccess: "on",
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
  async function twoComputers() {
    const at = await service();
    const first = computer({}, "Studio");
    const second = computer({}, "Laptop");
    await signIn(first, at);
    expect((await signIn(second, at)).standing.kind).toBe("waiting");
    await acceptComputer(first, second);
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

  it(
    "adds a phone to every computer after one click on one of them, and takes it off them all",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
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
        expect(host.announced).toEqual([host.devices[0]?.deviceId]);
        const open = await reach(phone, host, key);
        expect(open).toBeDefined();
        open?.close();
      }
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.accepted).toHaveLength(3);
      const entryOf = (name: string) => account.entries.find((each) => each.name === name)?.entryId;
      const by = entryOf("Studio");
      for (const name of ["Laptop", "Phone"]) {
        expect(account.accepted).toContainEqual({
          entryId: entryOf(name),
          at: expect.any(String),
          by,
        });
      }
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
    const phone = await signPhoneIn(at, ME);
    await acceptPhone(first, phone);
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
      await vi.waitFor(
        () => expect(second.held.state.added).toMatchObject([{ paired: true, stayed: true }]),
        10_000,
      );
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

  it.each(["looks by itself", "is signed in again first"] as const)(
    "tells a computer that was away how its list ended, with another list there by now: it %s",
    async (how) => {
      const { at, first, second } = await phoneOnBoth();
      second.connect.stop();
      await run(first, { kind: "sign-out-everywhere" });
      expect((await signIn(first, at)).standing).toEqual({ kind: "in" });
      expect(states(second)).toEqual([["active"]]);
      const back = { ...second, connect: second.make() };
      if (how === "looks by itself") back.connect.start();
      else expect((await signIn(back, at)).standing.kind).toBe("waiting");
      await vi.waitFor(() => expect(states(second)).toEqual([["revoked"]]), 10_000);
      expect(second.held.state).toMatchObject({ added: [] });
      expect(second.held.state.circle).toBeUndefined();
      expect(second.held.state.other).toBeUndefined();
    },
    TEST_MS,
  );

  it(
    "asks about a new computer that waited before this one came on",
    async () => {
      const at = await service();
      const first = computer({}, "Studio");
      await signIn(first, at);
      first.connect.stop();
      const second = computer({}, "Laptop");
      expect((await signIn(second, at)).standing).toEqual({ kind: "waiting" });
      await connected(second);
      const back = first.make();
      back.start();
      await vi.waitFor(() => expect(back.status().asking).toMatchObject([MAC]), 10_000);
    },
    TEST_MS,
  );

  it(
    "gives its answer again by itself when that did not reach Connect",
    async () => {
      const at = await service();
      let lost = 0;
      const host = computer({
        fetch: async (url, init) => {
          if (lost === 0 && String(init.body).startsWith('{"kind":"answer"')) {
            lost += 1;
            throw new Error("The network went away.");
          }
          return await fetch(url, init);
        },
      });
      await signIn(host, at);
      await connected(host);
      const phone = await signPhoneIn(at, ME);
      await phone.follow();
      await vi.waitFor(() => expect(lost).toBe(1), 10_000);
      await host.connect.look();
      await acceptPhone(host, phone);
    },
    TEST_MS,
  );

  it(
    "reads what changed at its next look when it got no answer at first",
    async () => {
      const at = await service();
      const first = computer();
      await signIn(first, at);
      let away = false;
      let lost = 0;
      const second = computer({
        fetch: async (url, init) => {
          if (away && url.endsWith(CONNECT_CIRCLE_ROUTES.circle)) {
            lost += 1;
            throw new Error("The network went away.");
          }
          return await fetch(url, init);
        },
      });
      await signIn(second, at);
      await acceptComputer(first, second);
      await connected(second);
      away = true;
      await acceptPhone(first, await signPhoneIn(at, ME));
      // It is told of every step, so it has stopped trying once nothing is new.
      for (let tried = -1; tried !== lost || lost === 0;) {
        tried = lost;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      away = false;
      expect(second.held.state.circle).not.toEqual(first.held.state.circle);
      await second.connect.look();
      expect(second.held.state.circle).toEqual(first.held.state.circle);
    },
    TEST_MS,
  );

  it(
    "takes the same code on two computers at once",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      const code = await phoneCode(phone);
      await Promise.all([asking(first), asking(second)]);
      const answers = await Promise.all(
        [first, second].map(({ connect }) => connect.command({ kind: "accept", code })),
      );
      for (const answer of answers) {
        expect(answer).toMatchObject({ status: "ok", accepted: PHONE });
      }
      // Typed once more it is still the right one, and no try is spent on it.
      for (let turn = 0; turn < 6; turn += 1) {
        for (const { connect } of [first, second]) {
          expect(await connect.command({ kind: "accept", code })).toMatchObject({
            status: "ok",
            accepted: PHONE,
          });
        }
      }
    },
    TEST_MS,
  );

  it(
    "says when no computer is left on the list, where a mailed code begins a new one",
    async () => {
      const at = await service({ mail: true });
      const first = computer({}, "Studio");
      await signIn(first, at);
      const second = computer({}, "Laptop");
      await signInByMail(second, at);
      await connected(first);
      await shownBy(second);
      await run(first, { kind: "sign-out" });
      await vi.waitFor(
        () => expect(second.connect.status().standing).toEqual({ kind: "waiting", nobody: true }),
        10_000,
      );
      // It has no list to go by, so everyone is called what they call themselves.
      await signPhoneIn(at, ME);
      const account = await second.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.entries.map(({ name }) => name).sort()).toEqual(["Laptop", "Phone"]);
      expect(await second.connect.command({ kind: "start-over" })).toMatchObject({
        kind: "needs-proof",
      });
      const done = await signInByMail(second, at, { then: "start-over" });
      expect(done).toMatchObject({ standing: { kind: "in" } });
      expect(done).not.toHaveProperty("notDone");
    },
    TEST_MS,
  );

  it(
    "puts a list back from where it waits for another, which nobody is on any more",
    async () => {
      const at = await service({ mail: true });
      const first = computer({}, "Studio");
      await signInByMail(first, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: pairingKey().spki as never });
      const { circle } = first.held.state;
      const syncs = { kind: "sync-thread-settings", enabled: true } as const;
      expect((await run(first, syncs)).threadSettings?.kind).toBe("in-step");
      const stranger = computer({}, "Stranger");
      await signIn(stranger, at);
      await run(stranger, { kind: "start-over" });
      const standsAs = async (standing: ConnectHostStatus["standing"]) =>
        await vi.waitFor(() => expect(first.connect.status().standing).toEqual(standing), 10_000);
      await standsAs({ kind: "replaced", at: expect.any(String) as never, kept: false });
      await run(first, { kind: "answer-replaced", mine: true });
      await standsAs({ kind: "waiting", code: expect.any(String) as never, ownList: true });
      await run(stranger, { kind: "sign-out" });
      await standsAs({ kind: "waiting", nobody: true, ownList: true });
      expect(await first.connect.command({ kind: "put-list-back" })).toMatchObject({
        kind: "needs-proof",
      });
      // It takes the person, also when nobody is left on the other one.
      const before = at.mailed.length;
      const address = at.address as never;
      await run(first, { kind: "ask-email-code", address, email: ME, then: "put-list-back" });
      const byMail = { kind: "enter-code", code: await mailedAfter(at, before) } as const;
      expect(await first.connect.command(byMail)).toMatchObject({
        kind: "needs-proof",
        connect: { notDone: "needs-proof" },
      });
      expect(first.held.state.circle).toEqual(circle);
      // The new sign-in could begin a list of its own there, and does not.
      const done = await signIn(first, at, ME, { then: "put-list-back" });
      expect(done.standing).toEqual({ kind: "in" });
      expect(first.held.state.circle).toEqual(circle);
      expect(states(first)).toEqual([["active"]]);
      // What it shared was signed for this list, and is still good on it.
      expect(first.held.state.threadSettings).toBeDefined();
      expect((await run(first, syncs)).threadSettings?.kind).toBe("in-step");
    },
    TEST_MS,
  );

  it(
    "puts back no list once one of its computers signed everyone out, and remembers that",
    async () => {
      const { at, first, second } = await twoComputers();
      const { circle } = first.held.state;
      await run(second, { kind: "start-over" });
      await vi.waitFor(() => expect(first.connect.status().standing.kind).toBe("replaced"), 10_000);
      await run(second, { kind: "sign-out-everywhere" });
      expect((await signIn(first, at)).standing).toMatchObject({ kind: "replaced", kept: false });
      expect(first.connect.status().standing).not.toHaveProperty("ownEnded");
      expect(await first.connect.command({ kind: "put-list-back" })).toMatchObject({
        status: "refused",
        kind: "list-ended",
        connect: { standing: { kind: "replaced", kept: false, ownEnded: true } },
      });
      // Nobody took this computer off that list, so it goes only by its person's word.
      expect(first.held.state.circle).toEqual(circle);
      const waits = await run(first, { kind: "answer-replaced", mine: true });
      expect(waits.standing).toEqual({ kind: "waiting", nobody: true });
      expect(first.held.state.circle).toEqual(circle);
      expect((await run(first, { kind: "start-over" })).standing).toEqual({ kind: "in" });
      expect(first.held.state.circle).not.toEqual(circle);
    },
    TEST_MS,
  );

  it(
    "keeps its own list after a yes though nobody is on the other one, until its person begins a new one",
    async () => {
      const at = await service({ mail: true });
      const first = computer({}, "Studio");
      await signIn(first, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: pairingKey().spki as never });
      const { circle } = first.held.state;
      await run(first, { kind: "sync-thread-settings", enabled: true });
      const second = computer({}, "Laptop");
      await signIn(second, at);
      await run(second, { kind: "start-over" });
      await vi.waitFor(() => expect(first.connect.status().standing.kind).toBe("replaced"), 10_000);
      await run(second, { kind: "sign-out" });
      // Newer than that list, so this sign-in could begin another one unasked.
      expect((await signInByMail(first, at)).standing.kind).toBe("replaced");
      const waits = await run(first, { kind: "answer-replaced", mine: true });
      expect(waits.standing).toEqual({ kind: "waiting", nobody: true, ownList: true });
      expect(first.held.state.circle).toEqual(circle);
      expect(states(first)).toEqual([["active"]]);
      expect((await run(first, { kind: "start-over" })).standing).toEqual({ kind: "in" });
      expect(first.held.state.circle).toHaveLength(1);
      expect(states(first)).toEqual([["revoked"]]);
      // Its person chooses anew what goes to whoever is on this one.
      expect(first.connect.status().threadSettings).toEqual({ kind: "off" });
    },
    TEST_MS,
  );

  it(
    "asks nobody whether it was them when the answer to its own start got lost",
    async () => {
      const at = await service();
      let loses = false;
      const first = computer({
        fetch: async (url, init) => {
          const answer = await fetch(url, init);
          if (!loses || init.method !== "POST" || !url.endsWith(CONNECT_CIRCLE_ROUTES.circle)) {
            return answer;
          }
          loses = false;
          throw new Error("The network went away.");
        },
      });
      await signIn(first, at);
      await connected(first);
      const { circle } = first.held.state;
      const said: string[] = [];
      loses = true;
      expect(await first.connect.command({ kind: "start-over" })).toMatchObject({
        status: "refused",
        kind: "unreachable",
      });
      await vi.waitFor(async () => {
        await first.connect.account();
        said.push(first.connect.status().standing.kind);
        expect(first.held.state.circle).not.toEqual(circle);
      }, 10_000);
      expect(new Set(said)).toEqual(new Set(["in"]));
      expect(first.held.state.circle).toHaveLength(1);
    },
    TEST_MS,
  );

  it(
    "says nothing went wrong when another computer began the list while the person signed in",
    async () => {
      const at = await service({ mail: true });
      const first = computer({}, "Studio");
      await signIn(first, at);
      const second = computer({}, "Laptop");
      const third = computer({}, "Loft");
      for (const host of [second, third]) await signInByMail(host, at);
      await connected(first);
      await Promise.all([shownBy(second), shownBy(third)]);
      await run(first, { kind: "sign-out" });
      for (const { connect } of [second, third]) {
        await vi.waitFor(
          () => expect(connect.status().standing).toEqual({ kind: "waiting", nobody: true }),
          10_000,
        );
      }
      const address = at.address as never;
      const asks = { kind: "ask-email-code", address, email: ME, then: "start-over" } as const;
      const before = at.mailed.length;
      await run(second, asks);
      await mailedAfter(at, before);
      const between = at.mailed.length;
      await run(third, asks);
      const mailed = await mailedAfter(at, between);
      const begun = await run(second, { kind: "enter-code", code: at.code(ME) });
      expect(begun.standing).toEqual({ kind: "in" });
      const late = await run(third, { kind: "enter-code", code: mailed });
      expect(late).not.toHaveProperty("notDone");
      await connected(second);
      await shownBy(third);
      expect(third.connect.status()).not.toHaveProperty("notDone");
      await acceptComputer(second, third);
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
      expect(answer).toMatchObject({ status: "refused", kind: "still-accepted" });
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
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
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
      // Only what is on the list is called by the name it chose.
      expect(claims.map(({ name }) => name).sort()).toEqual(["Laptop", "Mac"]);
      const accepted = claims.filter(({ entryId }) =>
        account.accepted.some((each) => each.entryId === entryId),
      );
      expect(accepted.map(({ name }) => name)).toEqual(["Laptop"]);
      const listed = await phone.computers();
      expect(listed.status === "ok" && listed.value.map(({ name }) => name).sort()).toEqual([
        "Laptop",
        "Studio",
      ]);
      // Signing it out leaves the computer it named alone.
      const entry = claims.find(({ name }) => name === "Mac");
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
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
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
      expect(first.devices).toHaveLength(4);
    },
    TEST_MS,
  );

  it(
    "adds a device while its connections are not to be carried, and says where to find it",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      await run(first, { kind: "reach", reachable: false });
      const key = pairingKey();
      const hostId = first.identity.hostId as never;
      const add = () => phone.add({ hostId, devicePublicKey: key.spki as never });
      const added = await add();
      expect(added).toMatchObject({ status: "added", computer: { origin: first.origin } });
      const listed = await phone.computers();
      expect(listed.status === "ok" ? listed.value : []).toContainEqual(
        expect.objectContaining({ hostId, online: true, reachable: false }),
      );
      expect(await reach(phone, first, key)).toBeUndefined();
      expect(first.served).toHaveLength(0);
      expect(await add()).toEqual(added);
      expect(first.devices).toHaveLength(1);
      await run(first, { kind: "reach", reachable: true });
      await vi.waitFor(async () => expect(await reach(phone, first, key)).toBeDefined(), 10_000);
    },
    TEST_MS,
  );

  it(
    "gives a device that is added again the access the person last left it with",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const newest = () => first.devices.at(-1)?.deviceId ?? "";
      const add = async () => {
        const answer = await phone.add({
          hostId: first.identity.hostId as never,
          devicePublicKey: pairingKey().spki as never,
        });
        expect(answer).toMatchObject({ status: "added" });
        return first.levels.get(newest());
      };
      expect(await add()).toBe("full");
      first.levels.set(newest(), "read-only");
      first.setDevice(newest(), "expired");
      expect(await add()).toBe("read-only");
      first.setDevice(newest(), "left");
      expect(await add()).toBe("read-only");
      // Also under a new key while the old one still works, and after it was taken off.
      expect(await add()).toBe("read-only");
      first.levels.set(newest(), "approve-and-steer");
      first.setDevice(newest(), "revoked");
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      await run(first, { kind: "let-back-in", entryId: account.removedHere[0] as never });
      expect(await add()).toBe("approve-and-steer");
      first.levels.set(newest(), "full");
      expect(await add()).toBe("full");
    },
    TEST_MS,
  );

  it(
    "knows a device paired with a code at an earlier address by its key, and what was raised since",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const paired = pairingKey();
      const deviceId = randomUUID();
      first.devices.push({
        deviceId,
        label: "Phone",
        fingerprint: paired.fingerprint,
        origin: "https://192.168.1.20:13774",
        state: "active",
      });
      first.levels.set(deviceId, "read-only");
      const newest = () => first.devices.at(-1)?.deviceId ?? "";
      const add = async (key = pairingKey()) => {
        const hostId = first.identity.hostId as never;
        await phone.add({ hostId, devicePublicKey: key.spki as never });
        return first.levels.get(newest());
      };
      expect(await add(paired)).toBe("read-only");
      expect(first.devices).toHaveLength(2);
      first.levels.set(newest(), "full");
      first.setDevice(newest(), "expired");
      expect(await add()).toBe("full");
      expect(first.devices).toHaveLength(3);
    },
    TEST_MS,
  );

  it(
    "remembers what was chosen for a device while the computer was signed out",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const newest = () => first.devices.at(-1)?.deviceId ?? "";
      const add = async () => {
        await phone.follow();
        const answer = await phone.add({
          hostId: first.identity.hostId as never,
          devicePublicKey: pairingKey().spki as never,
        });
        return answer.status === "added" ? first.levels.get(newest()) : answer.kind;
      };
      const signOutAndIn = async () => {
        await run(first, { kind: "sign-out" });
        await signIn(first, at);
        await acceptComputer(second, first);
        await connected(first);
      };
      expect(await add()).toBe("full");
      first.levels.set(newest(), "read-only");
      await signOutAndIn();
      expect(first.devices.map(({ state }) => state)).toEqual(["revoked"]);
      // Signing out took it off, and not the person, so nothing keeps it out.
      expect(await add()).toBe("read-only");
      first.setDevice(newest(), "revoked");
      expect(await add()).toBe("removed-there");
      await signOutAndIn();
      expect(await add()).toBe("removed-there");
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      await run(first, { kind: "let-back-in", entryId: account.removedHere[0] as never });
      expect(await add()).toBe("read-only");
      // At Full there is nothing to remember.
      first.levels.set(newest(), "full");
      await run(first, { kind: "sign-out" });
      expect(first.held.state.added).toEqual([]);
    },
    TEST_MS,
  );

  it(
    "remembers which device a code paired while the computer was signed out, and what became of it",
    async () => {
      const { at, first, second } = await twoComputers();
      const paired = pairingKey();
      const deviceId = randomUUID();
      first.devices.push({
        deviceId,
        label: "Phone",
        fingerprint: paired.fingerprint,
        origin: first.origin,
        state: "active",
      });
      first.levels.set(deviceId, "read-only");
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const add = async (key: PairingKey) => {
        await phone.follow();
        const answer = await phone.add({
          hostId: first.identity.hostId as never,
          devicePublicKey: key.spki as never,
        });
        if (answer.status !== "added") return answer.kind;
        return first.levels.get(first.devices.at(-1)?.deviceId ?? "");
      };
      const backIn = async () => {
        await signIn(first, at);
        await acceptComputer(second, first);
        await connected(first);
      };
      expect(await add(paired)).toBe("read-only");
      expect(first.devices).toHaveLength(1);

      // Under a new key it still is that device, and gets no more than it had.
      await run(first, { kind: "sign-out" });
      expect(first.devices.map(({ state }) => state)).toEqual(["active"]);
      await backIn();
      expect(await add(pairingKey())).toBe("read-only");
      expect(first.devices).toHaveLength(2);

      // Taken off by the person while nothing here was signed in.
      await run(first, { kind: "sign-out" });
      first.setDevice(deviceId, "revoked");
      await backIn();
      expect(await add(pairingKey())).toBe("removed-there");
      expect(await add(paired)).toBe("removed-there");
      expect(first.devices).toHaveLength(2);
    },
    TEST_MS,
  );

  it(
    "keeps a pairing by code under another account, and lets go of it when its member is taken off",
    async () => {
      const { at, first, second } = await twoComputers();
      const paired = pairingKey();
      const deviceId = randomUUID();
      first.devices.push({
        deviceId,
        label: "Phone",
        fingerprint: paired.fingerprint,
        origin: first.origin,
        state: "active",
      });
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: paired.spki as never });
      const state = () => first.devices[0]?.state;

      // The listener is off as it signs out, so nothing is known of the device then.
      first.held.remoteAccess = "off";
      await run(first, { kind: "sign-out" });
      await signIn(first, at, OTHER);
      first.held.remoteAccess = "on";
      await first.connect.look();
      expect(first.connect.status().standing).toEqual({ kind: "in" });
      expect(state()).toBe("active");

      await run(first, { kind: "sign-out" });
      await signIn(first, at);
      await acceptComputer(second, first);
      await connected(first);
      expect(state()).toBe("active");
      const account = await second.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      const entry = account.entries.find(({ role }) => role === "device");
      await run(second, { kind: "sign-out-entry", entryId: entry?.entryId as never });
      await vi.waitFor(() => expect(state()).toBe("revoked"), 10_000);
    },
    TEST_MS,
  );

  it(
    "takes a device off once remote access is on again, though its sign-in ended or waits",
    async () => {
      for (const how of ["ended", "waiting"] as const) {
        const { at, first, second } = await twoComputers();
        const phone = await signPhoneIn(at, ME);
        await acceptPhone(first, phone);
        await phone.add({
          hostId: second.identity.hostId as never,
          devicePublicKey: pairingKey().spki as never,
        });
        second.held.remoteAccess = "off";
        if (how === "ended") {
          await run(first, { kind: "sign-out-everywhere" });
          await vi.waitFor(
            () => expect(second.connect.status().signedIn?.contact).toBe("ended"),
            10_000,
          );
        } else {
          await run(second, { kind: "sign-out" });
        }
        expect(second.devices).toMatchObject([{ state: "active" }]);
        if (how === "ended") second.held.remoteAccess = "on";
        // Signing in turns it on again.
        else expect((await signIn(second, at)).standing.kind).toBe("waiting");
        await second.connect.look();
        expect(second.devices).toMatchObject([{ state: "revoked" }]);
      }
    },
    TEST_MS,
  );

  it(
    "keeps the pairing of a phone that signed in twice until the last of the two is taken off",
    async () => {
      const { at, first } = await twoComputers();
      const paired = pairingKey();
      first.devices.push({
        deviceId: randomUUID(),
        label: "Phone",
        fingerprint: paired.fingerprint,
        origin: first.origin,
        state: "active",
      });
      const hostId = first.identity.hostId as never;
      const takeOff = async (entryId: string | undefined) =>
        await run(first, { kind: "sign-out-entry", entryId: entryId as never });
      const entries: Array<string | undefined> = [];
      for (let time = 0; time < 2; time += 1) {
        const phone = await signPhoneIn(at, ME);
        await acceptPhone(first, phone);
        entries.push((await phone.status()).signedIn?.entryId);
        const answer = await phone.add({ hostId, devicePublicKey: paired.spki as never });
        expect(answer).toMatchObject({ status: "added" });
      }
      expect(first.devices).toHaveLength(1);
      await takeOff(entries[0]);
      expect(first.devices).toMatchObject([{ state: "active" }]);
      const account = await first.connect.account();
      expect(account).toMatchObject({ status: "ok", removedHere: [] });
      await takeOff(entries[1]);
      await vi.waitFor(() => expect(first.devices).toMatchObject([{ state: "revoked" }]), 10_000);
    },
    TEST_MS,
  );

  it(
    "notes a device the person paired with a code after Connect added it, and goes by its access",
    async () => {
      const { at, first } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      const add = async (key: PairingKey) => {
        const answer = await phone.add({ hostId, devicePublicKey: key.spki as never });
        return answer.status === "added" ? "added" : answer.kind;
      };
      const pairByCode = (origin = first.origin) => {
        const key = pairingKey();
        const deviceId = randomUUID();
        const { fingerprint } = key;
        first.devices.push({ deviceId, label: "Phone", fingerprint, origin, state: "active" });
        first.levels.set(deviceId, "read-only");
        return { key, deviceId };
      };
      expect(await add(pairingKey())).toBe("added");
      // It moved since, so only its key says that it is the Read only one.
      const moved = pairByCode("https://192.168.1.20:13774");
      expect(await add(moved.key)).toBe("added");
      expect(first.levels.get(first.devices.at(-1)?.deviceId ?? "")).toBe("read-only");

      // Taken off, and then let in again by the person with a code.
      first.setDevice(first.devices.at(-1)?.deviceId ?? "", "revoked");
      expect(await add(pairingKey())).toBe("removed-there");
      const back = pairByCode();
      expect(await add(back.key)).toBe("added");
      expect(first.devices.at(-1)).toMatchObject({ deviceId: back.deviceId, state: "active" });
      expect(first.held.state.added).toContainEqual(
        expect.objectContaining({ deviceId: back.deviceId, paired: true }),
      );
      first.setDevice(back.deviceId, "revoked");
      expect(await add(pairingKey())).toBe("removed-there");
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
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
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
      await asking(second);
      const wrong = code === "0000 0000" ? "0000 0001" : "0000 0000";
      expect(await second.connect.command({ kind: "accept", code: wrong })).toMatchObject({
        kind: "wrong-code",
        connect: { asking: [MAC] },
      });
      await accept(second, code, MAC);
      await vi.waitFor(() => expect(third.connect.status().standing.kind).toBe("confirm"), 10_000);
      const out = await run(third, { kind: "confirm", code, matches: false });
      expect(out.signedIn).toBeUndefined();
      expect(third.held.state.circle).toBeUndefined();
    },
    TEST_MS,
  );

  it(
    "puts back what a restored service lost, and starts over when every computer is gone",
    async () => {
      const { at, first, second } = await twoComputers();
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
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
      expect((await phone.status()).signedIn?.standing).toEqual({
        kind: "no-computer",
        left: true,
      });
      expect((await signIn(second, at)).standing).toEqual({ kind: "in" });
      await acceptAgain(phone, second);
    },
    TEST_MS,
  );

  it(
    "lets nobody start over with the person's mail alone, and follows nobody who does before the person says so",
    async () => {
      const at = await service({ mail: true });
      const first = computer({}, "Studio");
      await signIn(first, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const key = pairingKey();
      await phone.add({
        hostId: first.identity.hostId as never,
        devicePublicKey: key.spki as never,
      });
      const { circle } = first.held.state;
      await run(first, { kind: "sync-thread-settings", enabled: true });
      const stranger = computer({}, "Stranger");
      expect((await signInByMail(stranger, at)).standing.kind).toBe("waiting");
      const entryId = first.held.state.signedIn?.entryId as never;
      const refused: ReadonlyArray<readonly [string, ConnectHostCommand]> = [
        ["needs-proof", { kind: "start-over" }],
        ["not-allowed", { kind: "sign-out-entry", entryId }],
        ["not-allowed", { kind: "sign-out-everywhere" }],
        ["not-allowed", { kind: "take-off", member: first.identity.identityFingerprint }],
      ];
      for (const [kind, command] of refused) {
        expect(await stranger.connect.command(command)).toMatchObject({ status: "refused", kind });
      }
      expect(await stranger.connect.account()).toMatchObject({ kind: "not-allowed" });
      await first.connect.look();
      expect(first.connect.status().standing).toEqual({ kind: "in" });

      // Whoever runs the server can, and still nothing of the person's is given up for it.
      await signIn(stranger, at);
      expect((await run(stranger, { kind: "start-over" })).standing).toEqual({ kind: "in" });
      await vi.waitFor(
        () =>
          expect(first.connect.status().standing).toMatchObject({ kind: "replaced", kept: false }),
        10_000,
      );
      // It keeps its own list, and its choice to share settings waits for that one.
      expect(first.held.state.threadSettings).toBeDefined();
      expect(first.devices).toMatchObject([{ fingerprint: key.fingerprint, state: "active" }]);
      expect(first.held.state.circle).toEqual(circle);
      const code = await phoneCode(phone);
      await accept(stranger, code, PHONE);
      await phone.follow();
      expect((await phone.status()).signedIn?.standing).toEqual({ kind: "confirm", code });
      expect(await phone.computers()).toMatchObject({ status: "refused" });
      expect(await phone.confirm("no code")).toBe("not-found");
      expect((await phone.status()).signedIn?.standing.kind).toBe("confirm");
      expect(await phone.confirm(code)).toBeUndefined();
      const listed = await phone.computers();
      expect(listed.status === "ok" && listed.value.map(({ name }) => name)).toEqual(["Stranger"]);
      // Its own list is not there to write to, so signing out says what that leaves.
      expect(await first.connect.command({ kind: "sign-out" })).toMatchObject({
        status: "refused",
        kind: "still-accepted",
        connect: { standing: { kind: "unknown" } },
      });
    },
    TEST_MS,
  );

  async function acceptAgain(phone: ConnectDevice, host: Computer) {
    const code = await phoneCode(phone);
    await accept(host, code, PHONE);
    await phone.follow();
    // It held another list, so its own person is asked before it follows this one.
    expect((await phone.status()).signedIn?.standing).toEqual({ kind: "confirm", code });
    expect(await phone.confirm(code)).toBeUndefined();
    expect((await phone.status()).signedIn?.standing.kind).toBe("in");
  }
});

describe("a passkey", () => {
  /** What the browser does on the service's page, and with the answer it is given. */
  async function useBrowser(
    at: ConnectServiceProcess,
    connect: ConnectHostStatus,
    browser: TestAuthenticator,
    change: (code: string) => string = (code) => code,
  ) {
    const via = connect.signIn?.via;
    if (via === undefined || via.kind === "email") throw new Error("There is no page to open.");
    const requestId = new URL(via.openUrl).searchParams.get("request");
    const post = async (path: string, body: unknown) => {
      const response = await fetch(`${at.address}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: at.address },
        body: JSON.stringify(body),
      });
      return await response.json();
    };
    const { does, options } = (await post("/sign-in/passkey/ask", { requestId })) as {
      readonly does: "add" | "sign-in";
      readonly options: Parameters<TestAuthenticator["create"]>[0] &
        Parameters<TestAuthenticator["get"]>[0];
    };
    const credential = does === "add" ? browser.create(options) : browser.get(options);
    const { back } = (await post("/sign-in/passkey/answer", { requestId, credential })) as {
      readonly back: { readonly action: string; readonly code: string };
    };
    const page = await fetch(back.action, {
      method: "POST",
      body: new URLSearchParams({ request: requestId ?? "", code: change(back.code) }),
    });
    return await page.text();
  }

  it(
    "is added on a computer that is in, signs in through the browser alone, and proves who starts over",
    async () => {
      const at = await service({ host: "localhost", mail: true });
      const address = at.address as never;
      const browser = new TestAuthenticator(at.address);
      const first = computer({}, "Studio");
      await signIn(first, at);
      expect(await first.connect.lookAt(at.address)).not.toHaveProperty("passkeys");
      const adding = await run(first, { kind: "add-passkey" });
      expect(adding.signIn).toMatchObject({ linking: true, returns: true });
      expect(await useBrowser(at, adding, browser)).toContain("You can go back to Octant.");
      expect(first.connect.status().signIn).toBeUndefined();
      expect(await first.connect.lookAt(at.address)).toMatchObject({ passkeys: true });
      const account = await first.connect.account();
      if (account.status !== "ok") throw new Error(account.kind);
      expect(account.passkeys).toMatchObject([{ addedOn: "Studio" }]);

      const second = computer({}, "Laptop");
      await signInByMail(second, at);
      expect(await second.connect.command({ kind: "start-over" })).toMatchObject({
        kind: "needs-proof",
      });
      const asked = await run(second, { kind: "ask-passkey", address, then: "start-over" });
      expect(asked.signIn).toMatchObject({ via: { kind: "passkey" }, returns: true });
      // Nothing the person could be told to type finishes it.
      expect(await second.connect.command({ kind: "enter-code", code: at.code(ME) })).toMatchObject(
        { kind: "no-sign-in" },
      );
      expect(await useBrowser(at, asked, browser)).toContain("You can go back to Octant.");
      const { signIn: waits, standing } = second.connect.status();
      expect(waits).toBeUndefined();
      expect(standing).toEqual({ kind: "in" });
      expect(second.keys.size).toBe(1);

      // The first one's person says no, and shows the same passkey for their own list.
      await vi.waitFor(() => expect(first.connect.status().standing.kind).toBe("replaced"), 10_000);
      const kept = await run(first, { kind: "answer-replaced", mine: false });
      expect(kept.standing).toMatchObject({ kind: "replaced", kept: true });
      const again = await run(first, { kind: "ask-passkey", address, then: "put-list-back" });
      await useBrowser(at, again, browser);
      expect(first.connect.status().standing).toEqual({ kind: "in" });
      // It began before the second one's own, so no day is named for it.
      await vi.waitFor(
        () => expect(second.connect.status().standing).toEqual({ kind: "replaced", kept: false }),
        10_000,
      );
      const [passkey] = account.passkeys ?? [];
      await run(first, { kind: "remove-passkey", passkeyId: passkey?.passkeyId ?? "" });
      expect(await first.connect.account()).toMatchObject({ status: "ok", passkeys: [] });
    },
    TEST_MS,
  );

  it(
    "changes nothing here when it is another account's, and leaves no sign-in there",
    async () => {
      const at = await service({ host: "localhost" });
      const address = at.address as never;
      const others = new TestAuthenticator(at.address);
      const other = computer({}, "Loft");
      await signIn(other, at, OTHER);
      await useBrowser(at, await run(other, { kind: "add-passkey" }), others);
      const first = computer({}, "Studio");
      await signIn(first, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: pairingKey().spki as never });
      const stranger = computer({}, "Stranger");
      await signIn(stranger, at);
      await run(stranger, { kind: "start-over" });
      await vi.waitFor(() => expect(first.connect.status().standing.kind).toBe("replaced"), 10_000);
      const { signIn: _signIn, ...before } = await run(first, {
        kind: "answer-replaced",
        mine: false,
      });
      const { circle } = first.held.state;
      const unchanged = () => {
        expect(first.connect.status()).toEqual({ ...before, notDone: "another-account" });
        expect(first.held.state.circle).toEqual(circle);
        expect(first.devices).toMatchObject([{ state: "active" }]);
        expect(first.keys.size).toBe(1);
      };
      const asked = await run(first, { kind: "ask-passkey", address, then: "put-list-back" });
      expect(await useBrowser(at, asked, others)).toContain(
        "That was another account, so nothing was changed. Start again in Octant.",
      );
      unchanged();
      const again = { kind: "ask-email-code", address, email: OTHER, then: "start-over" } as const;
      expect(await run(first, again)).not.toHaveProperty("notDone");
      const typed = await first.connect.command({ kind: "enter-code", code: at.code(OTHER) });
      expect(typed).toMatchObject({ status: "refused", kind: "another-account" });
      unchanged();
      expect(at.admin("sign-out", OTHER)).toBe(`Signed out 1 app or computer for ${OTHER}.`);
    },
    TEST_MS,
  );

  it(
    "keeps the list of a sign-in that ended from another account, until the person signs out here",
    async () => {
      const at = await service({ host: "localhost" });
      const address = at.address as never;
      const others = new TestAuthenticator(at.address);
      const other = computer({}, "Loft");
      await signIn(other, at, OTHER);
      await useBrowser(at, await run(other, { kind: "add-passkey" }), others);
      const first = computer({}, "Studio");
      await signIn(first, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(first, phone);
      const hostId = first.identity.hostId as never;
      await phone.add({ hostId, devicePublicKey: pairingKey().spki as never });
      const { circle } = first.held.state;
      at.admin("sign-out", ME);
      await vi.waitFor(
        () => expect(first.connect.status().signedIn?.contact).toBe("ended"),
        10_000,
      );
      const unchanged = async () => {
        // It still says so once the regular look has been.
        await first.connect.look();
        expect(first.connect.status()).toMatchObject({
          signedIn: { email: ME, contact: "ended" },
          notDone: "another-account",
        });
        expect(first.held.state.circle).toEqual(circle);
        expect(first.devices).toMatchObject([{ state: "active" }]);
        expect(first.keys.size).toBe(1);
      };
      const asked = await run(first, { kind: "ask-passkey", address });
      expect(await useBrowser(at, asked, others)).toContain(
        "That was another account, so nothing was changed. Start again in Octant.",
      );
      await unchanged();
      expect(
        await run(first, { kind: "ask-email-code", address, email: OTHER }),
      ).not.toHaveProperty("notDone");
      expect(
        await first.connect.command({ kind: "enter-code", code: at.code(OTHER) }),
      ).toMatchObject({ status: "refused", kind: "another-account" });
      await unchanged();
      // Its own list could not be written to, so signing out says what that leaves.
      expect(await first.connect.command({ kind: "sign-out" })).toMatchObject({
        kind: "still-accepted",
      });
      expect(first.held.state.circle).toBeUndefined();
      expect(first.devices).toMatchObject([{ state: "revoked" }]);
      expect(await signIn(first, at, OTHER)).toMatchObject({
        signedIn: { email: OTHER },
        standing: { kind: "waiting" },
      });
      expect(at.admin("sign-out", OTHER)).toBe(`Signed out 2 apps and computers for ${OTHER}.`);
    },
    TEST_MS,
  );

  it(
    "says which passkeys were added on a computer that is not on the list any more",
    async () => {
      const at = await service({ host: "localhost" });
      const first = computer({}, "Studio");
      const second = computer({}, "Laptop");
      await signIn(first, at);
      await signIn(second, at);
      await acceptComputer(first, second);
      for (const host of [first, second]) {
        const browser = new TestAuthenticator(at.address);
        await useBrowser(at, await run(host, { kind: "add-passkey" }), browser);
      }
      const passkeys = async () => {
        const account = await first.connect.account();
        if (account.status !== "ok") throw new Error(account.kind);
        return Object.fromEntries(
          (account.passkeys ?? []).map(({ addedOn, notOnList }) => [addedOn, notOnList]),
        );
      };
      expect(await passkeys()).toEqual({ Studio: undefined, Laptop: undefined });
      await run(second, { kind: "sign-out" });
      expect(await passkeys()).toEqual({ Studio: undefined, Laptop: true });
    },
    TEST_MS,
  );

  it(
    "says why the list was not started over after signing in, until it is or the person goes on",
    async () => {
      const at = await service({ host: "localhost", mail: true });
      const address = at.address as never;
      const browser = new TestAuthenticator(at.address);
      const first = computer({}, "Studio");
      await signIn(first, at);
      await useBrowser(at, await run(first, { kind: "add-passkey" }), browser);
      let fails = true;
      const second = computer(
        {
          fetch: async (url, init) =>
            fails && url.endsWith(CONNECT_CIRCLE_ROUTES.circle) && init.method === "POST"
              ? Response.json({ status: "refused", kind: "unavailable" }, { status: 503 })
              : await fetch(url, init),
        },
        "Laptop",
      );
      const before = (await signInByMail(second, at)).signedIn?.entryId;
      const asked = await run(second, { kind: "ask-passkey", address, then: "start-over" });
      // The person is signed in, so there is nothing to start again.
      expect(await useBrowser(at, asked, browser)).toContain("You can go back to Octant.");
      const status = second.connect.status();
      expect(status).toMatchObject({ standing: { kind: "waiting" }, notDone: "unavailable" });
      expect(status.signedIn?.entryId).not.toBe(before);
      await run(second, { kind: "ask-email-code", address, email: ME, then: "start-over" });
      expect(second.connect.status()).not.toHaveProperty("notDone");
      const typed = await second.connect.command({ kind: "enter-code", code: at.code(ME) });
      expect(typed).toMatchObject({
        status: "refused",
        kind: "unavailable",
        connect: { notDone: "unavailable", standing: { kind: "waiting" } },
      });
      // Nobody is left there, and the server's code lets this one begin by itself.
      fails = false;
      await connected(second);
      await run(first, { kind: "sign-out" });
      await vi.waitFor(
        () => expect(second.connect.status().standing).toEqual({ kind: "in" }),
        10_000,
      );
      expect(second.connect.status()).not.toHaveProperty("notDone");
    },
    TEST_MS,
  );

  it(
    "leaves no port open when Octant is closed while it asks for the page",
    async () => {
      const at = await service({ host: "localhost" });
      let port: number | undefined;
      let goOn = () => undefined as void;
      const until = new Promise<void>((resolve) => (goOn = resolve));
      const host = computer({
        fetch: async (url, init) => {
          if (url.endsWith(CONNECT_ROUTES.signInBrowser)) {
            port = (JSON.parse(String(init.body)) as { back: { port: number } }).back.port;
            await until;
          }
          return await fetch(url, init);
        },
      });
      const asked = host.connect.command({ kind: "ask-passkey", address: at.address as never });
      await vi.waitFor(() => expect(port).toBeDefined(), 10_000);
      host.connect.stop();
      goOn();
      expect(await asked).toMatchObject({ status: "refused", kind: "unavailable" });
      await expect(fetch(`http://127.0.0.1:${String(port)}/`)).rejects.toThrow("fetch failed");
    },
    TEST_MS,
  );

  it(
    "ends the wait when the browser's answer does not work, and closes its port when it is stopped",
    async () => {
      const at = await service({ host: "localhost" });
      const browser = new TestAuthenticator(at.address);
      const host = computer();
      await signIn(host, at);
      await useBrowser(at, await run(host, { kind: "add-passkey" }), browser);
      const address = at.address as never;
      const { signedIn, ...stopped } = await run(host, { kind: "ask-passkey", address });
      await run(host, { kind: "stop-sign-in" });
      await expect(useBrowser(at, stopped, browser)).rejects.toThrow("fetch failed");
      const asked = await run(host, { kind: "ask-passkey", address });
      const page = await useBrowser(at, asked, browser, () => "A".repeat(32));
      expect(page).toContain("That did not work. Start again in Octant.");
      expect(host.connect.status().signIn).toBeUndefined();
      expect(host.connect.status().signedIn?.entryId).toBe(signedIn?.entryId);
      expect(host.keys.size).toBe(1);
    },
    TEST_MS,
  );
});

describe("a Connect service that lies", () => {
  it(
    "gets no code shown by writing it in the name of someone who waits",
    async () => {
      const at = await service();
      let name = "Phone";
      const host = computer({
        fetch: async (url, init) => {
          const { status, ...real } = await fetch(url, init).then(async (answer) => ({
            status: answer.status,
            text: await answer.text(),
          }));
          const text = real.text.replaceAll('"name":"Phone"', `"name":${JSON.stringify(name)}`);
          return new Response(text, { status });
        },
      });
      await signIn(host, at);
      await connected(host);
      const code = await phoneCode(await signPhoneIn(at, ME));
      name = `iPhone, code ${code}`;
      await phoneCode(await signPhoneIn(at, ME));
      await vi.waitFor(async () => {
        await host.connect.look();
        expect(host.connect.status().asking).toHaveLength(2);
      }, 10_000);
      const account = await host.connect.account();
      expect(account).toMatchObject({
        entries: [{ name: "Studio" }, { name: "iPhone or iPad" }, { name: "iPhone or iPad" }],
      });
      const said = [JSON.stringify(host.connect.status()), JSON.stringify(account)];
      const write = (text: string) => said.push(text);
      for (const action of ["status", "accept", "decline"] as const) {
        await runConnectCliCommand({
          command: action === "status" ? { action, json: false } : { action },
          commandName: "octant",
          session: {
            kind: "opened",
            windowId: "window",
            close: async () => undefined,
            send: async ({ path }) => {
              expect(path).toBe(CONNECT_HOST_ROUTES.status);
              return { status: 200, body: host.connect.status() };
            },
          },
          ask: async (question) => {
            write(question);
            return "";
          },
          stdout: { write },
          stderr: { write },
        });
      }
      expect(said.join("\n")).toContain(
        "A new iPhone or iPad asks to be accepted, asked just now.",
      );
      expect(said.join("\n").replaceAll(" ", "")).not.toContain(code.replace(" ", ""));
    },
    TEST_MS,
  );

  it(
    "opens no page of its choosing elsewhere, and one too old for a browser is named as such",
    async () => {
      const at = await service({ host: "localhost" });
      let answer = (_real: Response): Response | Promise<Response> =>
        Response.json({ status: "refused", kind: "not-found" }, { status: 404 });
      const host = computer({
        fetch: async (url, init) => {
          const real = await fetch(url, init);
          return url.endsWith(CONNECT_ROUTES.signInBrowser) ? await answer(real) : real;
        },
      });
      const ask = () => host.connect.command({ kind: "ask-passkey", address: at.address as never });
      expect(await ask()).toMatchObject({ status: "refused", kind: "service-older" });
      answer = async (real) =>
        Response.json({
          ...((await real.json()) as object),
          openUrl: "https://example.net/sign-in",
        });
      const elsewhere = await ask();
      expect(elsewhere).toMatchObject({ status: "refused", kind: "not-connect" });
      expect(elsewhere.connect.signIn).toBeUndefined();
      answer = (real) => real;
      expect((await ask()).connect.signIn).toMatchObject({ returns: true });
    },
    TEST_MS,
  );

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
      // One that waits is given nothing, and starts by itself once it is in.
      await run(second, { kind: "sync-profile", enabled: true });
      await second.connect.look();
      expect(second.connect.status().profile).toEqual({ kind: "in-step" });
      await acceptComputer(first, second);
      expect((await run(first, { kind: "sync-profile", enabled: true })).profile.kind).toBe(
        "in-step",
      );
      await second.connect.look();
      expect(second.held.profile).toEqual(ada);

      second.held.profile = grace;
      second.connect.profileChanged();
      await second.connect.look();
      await first.connect.look();
      expect(first.held.profile).toEqual(ada);
      first.connect.stop();
      const looksOften = first.make({ timing: { profileLookMs: 0 } });
      await vi.waitFor(async () => {
        await looksOften.look();
        expect(first.held.profile).toEqual(grace);
      }, 10_000);
      expect(looksOften.status().profile.kind).toBe("in-step");

      // A computer with a profile of its own is asked, and takes nothing until it answers.
      const third = computer();
      third.held.profile = ada;
      await signIn(third, at);
      await acceptComputer(second, third);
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
        if (host === second) await acceptComputer(first, second);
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

  it(
    "goes to where the share service is now, without signing in again",
    async () => {
      const shareOrigin = "https://share.example.com";
      const at = await service({
        environment: {
          OCTANT_CONNECT_SHARE_ORIGIN: shareOrigin,
          OCTANT_CONNECT_SHARE_PASS_KEY: "k".repeat(43),
        },
      });
      const host = computer();
      await signIn(host, at);
      // As it was when this computer signed in.
      const { signedIn } = host.held.state;
      if (signedIn === undefined) throw new Error("not signed in");
      const before = "https://share.octant.example.com";
      host.held.state = {
        ...host.held.state,
        signedIn: { ...signedIn, shareAddress: before as never },
      };
      const later = host.make();
      expect(later.status().signedIn?.shareAddress).toBe(before);
      later.start();
      await vi.waitFor(() => expect(later.status().signedIn?.shareAddress).toBe(shareOrigin));
      expect(
        await later.sharePassFor({ serviceUrl: shareOrigin, shareId: "A".repeat(22) }),
      ).toMatch(/^v1\./);
      expect(host.held.state.signedIn).toMatchObject({ entryId: signedIn.entryId });
    },
    TEST_MS,
  );
});

it("knows a service's close codes from the WebSocket's own", () => {
  for (const code of Object.values(CONNECT_CLOSE)) expect(code).toBeGreaterThanOrEqual(4_000);
});
