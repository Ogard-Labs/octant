// A computer signed in to a real Octant Connect service, and a paired device
// that reaches it there. What the listener serves is stood in for here;
// connectReach.smoke.test.ts runs the device's own TLS through to one.

import { createHash, randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import { openConnectTunnel, type ConnectRelayRoute } from "@octant/client-runtime/connect-tunnel";
import type { ConnectHostCommand, ConnectHostStatus, UserProfile } from "@octant/contracts";
import {
  CONNECT_CLOSE,
  CONNECT_ROUTES,
  decodeConnectOpenRequest,
} from "@octant/contracts/octant-connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RequestTransportFacts } from "../server";
import {
  ConnectHostService,
  avatarIsItsDeclaredImage,
  type ConnectHostServiceOptions,
  type ConnectPairedDevice,
} from "./connectHostService";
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

function computer(options: Partial<ConnectHostServiceOptions> = {}) {
  const identity = { hostId: randomUUID(), identityFingerprint: "c".repeat(64) };
  const keys = new Map<string, string>();
  const devices: ConnectPairedDevice[] = [];
  const served: Array<{ readonly stream: Duplex; readonly facts: RequestTransportFacts }> = [];
  const held = {
    state: SIGNED_OUT as ConnectHostState,
    profile: EMPTY as UserProfile,
    remoteAccess: "on" as ConnectHostStatus["remoteAccess"],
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
      computer: () => identity as never,
      displayName: () => "Studio",
      platform: "macos",
      devices: () => devices,
      remoteAccess: () => held.remoteAccess,
      serve: (stream, facts) => {
        served.push({ stream, facts });
        stream.pipe(stream);
        return true;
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
  return { identity, keys, devices, served, held, connect, make };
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

/** A listed, reachable computer with one ticked phone that is signed in to the same account. */
async function reachable() {
  const at = await service();
  const host = computer();
  const pairing = pairingKey();
  const deviceId = randomUUID();
  host.devices.push({ deviceId, label: "Phone", fingerprint: pairing.fingerprint, active: true });
  await signIn(host, at);
  await run(host, { kind: "reach", reachable: true });
  await run(host, { kind: "allow-device", deviceId, allowed: true });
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
    "turns nothing on, keeps its key in the broker, and signs out again",
    async () => {
      const at = await service();
      const host = computer();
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
        signedIn: { address, email: ME, name: "Studio", role: "desktop", contact: "idle" },
        listed: false,
        reachable: false,
        profile: { kind: "off" },
      });
      expect(done.signIn).toBeUndefined();
      const secret = [...host.keys.values()];
      expect(secret).toHaveLength(1);
      expect(JSON.stringify(host.held.state)).not.toContain(secret[0]);
      const account = await host.connect.account();
      expect(account).toMatchObject({ status: "ok", email: ME });
      expect(account.status === "ok" && account.entries.map(({ computer }) => computer)).toEqual([
        undefined,
      ]);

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
    "stops when Connect no longer knows the key, and picks its choices up after signing in again",
    async () => {
      const { at, host, deviceId } = await reachable();
      at.admin("sign-out", ME);
      await vi.waitFor(() => expect(host.connect.status().signedIn?.contact).toBe("ended"), 10_000);
      const again = await signIn(host, at);
      expect(again).toMatchObject({ listed: true, reachable: true });
      expect(again.devices).toEqual([{ deviceId, label: "Phone", allowed: true }]);
      await connected(host);
      // Another account is another matter: nothing carries over to it.
      expect(await signIn(host, at, OTHER)).toMatchObject({
        signedIn: { email: OTHER, contact: "idle" },
        listed: false,
        reachable: false,
        devices: [{ deviceId, allowed: false }],
      });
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
    "opens nothing for a device that was not ticked, cannot prove its key, or belongs to someone else",
    async () => {
      const { at, host, pairing, phone } = await reachable();
      const stranger = pairingKey();
      expect(await reach(phone, host, stranger)).toBeUndefined();
      // It names the ticked key and holds another.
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
      "the computer leaves the list",
      ({ host }) => run(host, { kind: "list-computer", listed: false }),
    ],
    [
      "the device is unticked",
      ({ host, deviceId }) => run(host, { kind: "allow-device", deviceId, allowed: false }),
    ],
    [
      "the device is revoked on the computer",
      ({ host }) => {
        const [device] = host.devices.splice(0);
        if (device !== undefined) host.devices.push({ ...device, active: false });
        host.connect.devicesChanged();
        expect(host.held.state.deviceIds).toEqual([]);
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
      const deviceId = randomUUID();
      host.devices.push({
        deviceId,
        label: "Phone",
        fingerprint: pairing.fingerprint,
        active: true,
      });
      await signIn(host, at);
      await run(host, { kind: "reach", reachable: true });
      await run(host, { kind: "allow-device", deviceId, allowed: true });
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
