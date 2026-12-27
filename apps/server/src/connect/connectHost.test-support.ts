// Computers signed in to a real Octant Connect service, as the smoke tests of
// this folder have them. What a listener serves is stood in for here.

import { createHash, createPublicKey, randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import { openConnectTunnel, type ConnectRelayRoute } from "@octant/client-runtime/connect-tunnel";
import type { ConnectHostCommand, ConnectHostStatus, UserProfile } from "@octant/contracts";
import { decodeConnectOpenRequest } from "@octant/contracts/octant-connect";
import type { DeviceAccessLevel } from "@octant/contracts/remote-access";
import {
  connectThreadSettingsOf,
  connectThreadSettingsPatch,
  defaultShellSettings,
} from "@octant/domain";
import { expect, vi } from "vitest";
import type { RequestTransportFacts } from "../server";
import { ConnectHostService, type ConnectHostServiceOptions } from "./connectHostService";
import type { ConnectPairedDevice } from "./connectIntroductions";
import {
  pairingKey,
  signPhoneIn,
  startConnectService,
  type ConnectServiceProcess,
  type PairingKey,
} from "./connectService.test-support";
import { SIGNED_OUT, type ConnectHostState } from "./connectState";

export const ME = "me@example.com";
export const OTHER = "other@example.com";
export const TEST_MS = 30_000;
export const EMPTY: UserProfile = { accent: "indigo", avatar: { kind: "initials" } };

export const cleanups: Array<() => Promise<void> | void> = [];
/** After each test, whatever became of it. */
export async function cleanUp(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

export const service = (options: Partial<Parameters<typeof startConnectService>[1]> = {}) =>
  startConnectService(cleanups, { emails: [ME, OTHER], ...options });

export function computer(options: Partial<ConnectHostServiceOptions> = {}, name = "Studio") {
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
export type Computer = ReturnType<typeof computer>;

export async function run(host: Computer, command: ConnectHostCommand) {
  const answer = await host.connect.command(command);
  expect(answer).toMatchObject({ status: "ok" });
  return answer.connect;
}

/** The code mailed since there were this many. */
export const mailedAfter = (at: ConnectServiceProcess, before: number) =>
  vi.waitFor(() => {
    const newest = at.mailed.at(-1);
    if (newest === undefined || at.mailed.length === before) throw new Error("No mail.");
    return newest;
  }, 10_000);

export type After = Pick<Extract<ConnectHostCommand, { readonly kind: "ask-email-code" }>, "then">;

/** With the code whoever runs the server prints, which proves the person. */
export async function signIn(
  host: Computer,
  at: ConnectServiceProcess,
  email = ME,
  after: After = {},
) {
  const before = at.mailed.length;
  const address = at.address as never;
  const asked = await run(host, { kind: "ask-email-code", address, email, ...after });
  const via = asked.signIn?.via;
  // Here by then, so whoever signs in next does not take it for their own.
  if (via?.kind === "email" && via.delivery === "mail") await mailedAfter(at, before);
  return await run(host, { kind: "enter-code", code: at.code(email) });
}

/** With what only the person's mail account gives, and whoever reads it. */
export async function signInByMail(host: Computer, at: ConnectServiceProcess, after: After = {}) {
  const before = at.mailed.length;
  const address = at.address as never;
  await run(host, { kind: "ask-email-code", address, email: ME, ...after });
  return await run(host, { kind: "enter-code", code: await mailedAfter(at, before) });
}

export const connected = (host: Computer) =>
  vi.waitFor(() => expect(host.connect.status().signedIn?.contact).toBe("connected"), 10_000);

export interface Reached {
  readonly send: (bytes: Uint8Array<ArrayBuffer>) => void;
  readonly close: () => void;
  readonly received: () => number;
  readonly ended: () => boolean;
  readonly digest: () => string;
}

/** Opens a connection to a computer as a paired phone does, or answers undefined. */
export async function reach(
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
export async function reachable() {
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

export const asking = (host: Computer) =>
  vi.waitFor(() => {
    const [first] = host.connect.status().asking;
    if (first === undefined) throw new Error("Nobody asks.");
    return first;
  }, 10_000);

/** The code a computer that asks shows its person. */
export const shownBy = (host: Computer) =>
  vi.waitFor(() => {
    const { standing } = host.connect.status();
    if (standing.kind !== "waiting" || standing.code === undefined) throw new Error("No code.");
    return standing.code;
  }, 10_000);

/** The code a phone that asks shows its person. */
export const phoneCode = (phone: ConnectDevice) =>
  vi.waitFor(async () => {
    await phone.follow();
    const standing = (await phone.status()).signedIn?.standing;
    if (standing?.kind !== "waiting" || standing.code === undefined) throw new Error("No code.");
    return standing.code;
  }, 10_000);

/** What each is called until it is accepted, whatever name it gave itself. */
export const MAC = { name: "Mac", computer: true };
export const PHONE = { name: "iPhone or iPad", computer: false };

/** Types on one computer what the new device shows, which is the only place the code is. */
export async function accept(by: Computer, code: string, whom: typeof MAC) {
  await asking(by);
  expect(JSON.stringify(by.connect.status())).not.toContain(code);
  const answer = await by.connect.command({ kind: "accept", code });
  expect(answer).toMatchObject({ status: "ok", accepted: whom });
}

export async function acceptComputer(by: Computer, host: Computer) {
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
export async function acceptPhone(host: Computer, phone: ConnectDevice) {
  await connected(host);
  await accept(host, await phoneCode(phone), PHONE);
  await phone.follow();
  expect((await phone.status()).signedIn?.standing.kind).toBe("in");
}
