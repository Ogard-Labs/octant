import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createExpoSecureDeviceKeyStore,
  createInMemoryExpoSecureStringStorage,
} from "@octant/client-runtime";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
} from "../hosts/HostRegistry";
import type { MobileHostSessionHub } from "../session/MobileHostSessionHub";
import { createPhoneComputers, followConnectOnPhone } from "./phoneComputers";

const STUDIO = "11111111-1111-4111-8111-111111111111";
const FINGERPRINT = "a".repeat(64);
const ORIGIN = "https://100.101.102.103:8443";
const HOME = "https://192.168.1.20:8443";

type Standing = NonNullable<ConnectDeviceStatus["signedIn"]>["standing"];
const signedIn = (standing: Standing = { kind: "in" }): ConnectDeviceStatus => ({
  signedIn: {
    address: "https://connect.example.com",
    email: "me@example.com",
    entryId: "f".repeat(8) as never,
    ended: false,
    standing,
  },
});

function phone() {
  let status: ConnectDeviceStatus = signedIn();
  let refused: "revoked" | undefined;
  const asked: string[] = [];
  const now = { reachable: true, home: HOME, health: "ready", blocked: false };
  const retryNow = vi.fn();
  const devices = new Map<string, string>();
  const storage = createInMemoryExpoSecureStringStorage();
  const deviceKeyStore = createExpoSecureDeviceKeyStore({ storage });
  const listStorage = createInMemoryMobileHostRegistryStorage();
  const registry = createMobileHostRegistry(listStorage);
  const refreshHosts = vi.fn(async () => undefined);
  const connect: Pick<ConnectDevice, "status" | "computers" | "add"> = {
    status: async () => status,
    computers: async () => ({
      status: "ok",
      value: [
        {
          hostId: STUDIO,
          entryId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11" as never,
          identityFingerprint: FINGERPRINT,
          name: "Studio",
          platform: "macos",
          online: true,
          reachable: now.reachable,
        },
      ],
    }),
    add: async ({ devicePublicKey }) => {
      asked.push(devicePublicKey);
      const deviceId = devices.get(devicePublicKey) ?? `device-${String(asked.length)}`;
      devices.set(devicePublicKey, deviceId);
      return {
        status: "added",
        computer: {
          hostId: STUDIO as never,
          name: "Studio",
          origin: ORIGIN,
          routes: [now.home],
          pin: `sha256-${"A".repeat(43)}`,
          identityFingerprint: FINGERPRINT,
          deviceId: deviceId as never,
        },
      };
    },
  };
  const computers = createPhoneComputers({
    connect,
    storage,
    deviceKeyStore,
    registry,
    refreshHosts,
    removeHost: async (hostId) => await registry.remove(hostId),
    hub: {
      health: () => [{ origin: ORIGIN, kind: now.health }] as never,
      supervisorForOrigin: () =>
        ({ retryNow, status: () => ({ kind: now.blocked ? "blocked" : "connected" }) }) as never,
      slots: () =>
        refused === undefined
          ? []
          : ([
              {
                registration: { keyId: heldKey },
                state: { kind: "unauthorized", reason: "", reasonCode: refused },
              },
            ] as unknown as ReturnType<MobileHostSessionHub["slots"]>),
    },
  });
  let heldKey = "";
  return {
    asked,
    computers,
    deviceKeyStore,
    listStorage,
    now,
    refreshHosts,
    registry,
    retryNow,
    become: (next: ConnectDeviceStatus) => (status = next),
    refuse: async () => {
      heldKey = (await registry.get(STUDIO))?.keyId ?? "";
      refused = "revoked";
    },
  };
}

describe("the person's computers on the phone", () => {
  it("adds one with every address it answers on, and takes it off once signed out", async () => {
    const { become, computers, deviceKeyStore, refreshHosts, registry } = phone();
    await computers.sync();
    expect(await registry.get(STUDIO)).toMatchObject({
      origin: ORIGIN,
      routes: [ORIGIN, HOME],
      label: "Studio",
      hostKeyFingerprint: FINGERPRINT,
    });
    expect(await deviceKeyStore.findByOrigin(ORIGIN)).toMatchObject({ deviceId: "device-1" });
    expect(refreshHosts).toHaveBeenCalled();
    // A sign-in that ended by itself changes nothing: the pairing still connects directly.
    const ended = signedIn().signedIn;
    become({ signedIn: { ...ended, ended: true } as NonNullable<typeof ended> });
    await computers.sync();
    expect(await registry.get(STUDIO)).toBeDefined();
    become({});
    await computers.sync();
    expect(await registry.get(STUDIO)).toBeUndefined();
  });

  it("asks again, with a new key, only when the computer refuses the one it has", async () => {
    const { asked, computers, refuse } = phone();
    await computers.sync();
    await computers.sync();
    expect(asked).toHaveLength(1);
    await refuse();
    await computers.sync();
    expect(new Set(asked).size).toBe(2);
  });

  it("learns a new address from a computer that Connect only introduces", async () => {
    const { asked, computers, now, registry, retryNow } = phone();
    now.reachable = false;
    await computers.sync();
    const before = await registry.get(STUDIO);
    now.home = "https://192.168.1.77:8443";
    await computers.sync();
    expect(asked).toHaveLength(1);
    // Its session is still good, and the way to it is gone.
    now.health = "unavailable";
    await computers.sync();
    expect(await registry.get(STUDIO)).toEqual({ ...before, routes: [ORIGIN, now.home] });
    expect(asked).toHaveLength(2);
    expect(new Set(asked).size).toBe(1);
    expect(retryNow).toHaveBeenCalledOnce();
    // One that is being tried is left to it.
    now.health = "connecting";
    await computers.sync();
    expect(retryNow).toHaveBeenCalledOnce();
  });

  it("remembers a new route without retrying a refused pairing after an offline manual attempt", async () => {
    const { computers, now, registry, retryNow } = phone();
    now.reachable = false;
    await computers.sync();
    now.health = "unavailable";
    now.blocked = true;
    now.home = "https://192.168.1.77:8443";
    await computers.sync();
    expect((await registry.get(STUDIO))?.routes).toEqual([ORIGIN, now.home]);
    expect(retryNow).not.toHaveBeenCalled();
  });

  it("adds nothing while the phone's own list cannot be read", async () => {
    const { asked, computers, listStorage } = phone();
    await listStorage.setItem("octant.mobile.host-registry.v1", "{");
    await expect(computers.sync()).rejects.toThrow();
    expect(asked).toEqual([]);
  });
});

describe("following Octant Connect while the app is open", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("looks often until it is accepted, then adds the computers at once, and rests while closed", async () => {
    let active = true;
    let status = signedIn({ kind: "waiting", code: "1234 5607" });
    const wake = new Set<() => void>();
    const follow = vi.fn(async () => undefined);
    const sync = vi.fn(async () => undefined);
    const stop = followConnectOnPhone({
      connect: { status: async () => status, follow, subscribe: () => () => undefined },
      computers: { sync },
      foreground: {
        isActive: () => active,
        subscribe: (listener) => {
          wake.add(listener);
          return () => void wake.delete(listener);
        },
      },
    });
    await vi.advanceTimersByTimeAsync(6_500);
    expect(follow).toHaveBeenCalledTimes(3);
    expect(sync).not.toHaveBeenCalled();
    active = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(follow).toHaveBeenCalledTimes(3);
    active = true;
    follow.mockImplementation(async () => void (status = signedIn()));
    for (const listener of wake) listener();
    await vi.advanceTimersByTimeAsync(10);
    expect(follow).toHaveBeenCalledTimes(4);
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync).toHaveBeenCalledTimes(2);
    status = {};
    for (const listener of wake) listener();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sync).toHaveBeenCalledTimes(3);
    // Stopped, it still looks now and then: half an hour later it may show a code again.
    status = signedIn({ kind: "stopped" });
    follow.mockReset();
    for (const listener of wake) listener();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(follow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(follow).toHaveBeenCalledTimes(2);
    stop();
    expect(wake.size).toBe(0);
  });
});
