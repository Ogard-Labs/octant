import { createInMemoryDeviceKeyStore } from "@octant/client-runtime";
import type { ClientHostRegistration } from "@octant/client-runtime/host-federation-registry";
import { describe, expect, it, vi } from "vitest";
import { connectComputersInWindow } from "./connectComputersInWindow";
import type { ConnectHostStore } from "./useConnectHost";

const STUDIO = "11111111-1111-4111-8111-111111111111";
const ENTRY = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const FINGERPRINT = "a".repeat(64);

describe("the person's computers in a window", () => {
  it("tries one that Connect only introduces where it says it is, once it cannot get to it", async () => {
    let state = "ready";
    let host: ClientHostRegistration | undefined;
    const asked = vi.fn(async () => ({
      status: "added",
      computer: {
        hostId: STUDIO,
        name: "Studio",
        origin: "https://100.101.102.103:8443",
        routes: ["https://192.168.1.20:8443"],
        pin: `sha256-${"A".repeat(43)}`,
        identityFingerprint: FINGERPRINT,
        deviceId: "33333333-3333-4333-8333-333333333333",
      },
    }));
    const reconnect = vi.fn(async () => undefined);
    const values = new Map<string, string>();
    const computers = connectComputersInWindow({
      bridge: { addComputerThroughConnect: asked },
      connect: {
        refresh: async () => ({ signedIn: { role: "desktop" }, standing: { kind: "in" } }),
        current: () => ({
          readAccount: async () => ({
            accepted: [{ entryId: ENTRY }],
            entries: [
              {
                entryId: ENTRY,
                name: "Studio",
                platform: "macos",
                current: false,
                computer: {
                  hostId: STUDIO,
                  identityFingerprint: FINGERPRINT,
                  online: true,
                  reachable: false,
                },
              },
            ],
          }),
        }),
      } as unknown as ConnectHostStore,
      stack: {
        deviceKeyStore: createInMemoryDeviceKeyStore(),
        lifecycle: { sync: async () => undefined, get: () => ({ state }), reconnect },
        registry: {
          get: async () => host,
          upsertRemote: async (next: ClientHostRegistration) => void (host = next),
        },
        storage: {
          getItem: async (key: string) => values.get(key) ?? null,
          setItem: async (key: string, value: string) => void values.set(key, value),
          deleteItem: async (key: string) => void values.delete(key),
        },
      } as never,
    });
    await computers.sync();
    expect(computers.current()).toMatchObject([{ here: "on" }]);
    await computers.sync();
    expect(asked).toHaveBeenCalledTimes(1);
    const before = host;
    state = "connecting";
    await computers.sync();
    expect(reconnect).not.toHaveBeenCalled();
    state = "unavailable";
    await computers.sync();
    expect(reconnect).toHaveBeenCalledWith(STUDIO);
    expect(host).toBe(before);
  });
});
