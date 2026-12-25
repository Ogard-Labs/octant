import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRemoteSessionBridge,
  type RemoteDeviceKeyStore,
  type RemoteSessionBridge,
  type RemoteSessionBridgeState,
} from "@octant/client-runtime";
import { createMobileHostSessionHub } from "./MobileHostSessionHub";
import type { MobileHostRegistration } from "../hosts/HostRegistry";

vi.mock("@octant/client-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@octant/client-runtime")>();
  return {
    ...actual,
    createRemoteSessionBridge: vi.fn((options: { deviceKeyStore: RemoteDeviceKeyStore }) => {
      let state: RemoteSessionBridgeState = { kind: "idle" };
      const listeners = new Set<(next: RemoteSessionBridgeState) => void>();
      const bridge = {
        getState: () => state,
        subscribe: (listener: (next: RemoteSessionBridgeState) => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        connect: vi.fn(),
        resume: vi.fn((origin: string) => {
          state = {
            kind: "ready",
            hostId: origin.includes("studio") ? "host-studio" : "host-b",
            displayName: origin.includes("studio") ? "Studio" : "Laptop",
          };
          for (const listener of listeners) listener(state);
        }),
        forgetDeviceKey: vi.fn(async () => undefined),
        stageDeviceKeyRotation: vi.fn(async () => {
          throw new Error("Device key rotation is not part of this test double.");
        }),
        reconnect: vi.fn(),
        disconnect: vi.fn(() => {
          state = { kind: "idle" };
        }),
        connection: vi.fn(() => undefined),
      } satisfies RemoteSessionBridge;
      void options;
      return bridge;
    }),
  };
});

const studio: MobileHostRegistration = {
  hostId: "host-studio",
  origin: "https://studio.example",
  label: "Studio",
  keyId: "key-a",
  credentialGeneration: 1,
  hostKeyFingerprint: "fp-a",
};

const laptop: MobileHostRegistration = {
  hostId: "host-laptop",
  origin: "https://laptop.example",
  label: "Laptop",
  keyId: "key-b",
  credentialGeneration: 1,
  hostKeyFingerprint: "fp-b",
};

describe("MobileHostSessionHub", () => {
  beforeEach(() => {
    vi.mocked(createRemoteSessionBridge).mockClear();
  });

  it("resumes each registered host and reports health independently", () => {
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio, laptop]);
    expect(hub.slots()).toHaveLength(2);
    expect(
      hub
        .health()
        .map((entry) => entry.label)
        .sort(),
    ).toEqual(["Laptop", "Studio"]);
    expect(hub.health().every((entry) => entry.kind === "ready")).toBe(true);
  });

  it("reports a lost connection until the same computer answers again without a new sign-in", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
      fetch,
    });
    hub.syncRegistrations([studio, laptop]);
    const request = vi.mocked(createRemoteSessionBridge).mock.calls[0]?.[0]?.fetch;
    if (!request) throw new Error("Missing host transport");
    const url = studio.origin + "/api/thread-list";
    const changed = vi.fn();
    hub.subscribe(changed);
    const delayed = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(delayed.promise).mockRejectedValueOnce(new TypeError("Offline"));
    const earlier = request(url);
    await expect(request(url)).rejects.toThrow("Offline");
    delayed.resolve(Response.json({}));
    await earlier;
    expect(hub.health().map((host) => host.kind)).toEqual(["unavailable", "ready"]);
    expect(changed).toHaveBeenCalledOnce();

    fetch.mockResolvedValueOnce(Response.json({}));
    await request(url);
    expect(hub.health().map((host) => host.kind)).toEqual(["ready", "ready"]);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(hub.bridgeForOrigin(studio.origin)?.resume).toHaveBeenCalledOnce();
  });

  it("reconnects once when a restarted computer refuses the current session and waits for a confirmed read", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
      fetch,
    });
    hub.syncRegistrations([studio, laptop]);
    const request = vi.mocked(createRemoteSessionBridge).mock.calls[0]?.[0]?.fetch;
    const supervisor = hub.supervisorForOrigin(studio.origin);
    if (!request || !supervisor) throw new Error("Missing host connection");
    const reconnect = vi.spyOn(supervisor, "retryNow");
    const url = studio.origin + "/api/pending-requests";
    fetch.mockRejectedValueOnce(new Error("Offline"));
    await expect(request(url)).rejects.toThrow("Offline");
    const late = Promise.withResolvers<Response>();
    fetch
      .mockReturnValueOnce(late.promise)
      .mockImplementation(async () => new Response(null, { status: 401 }));
    const oldRead = request(url);
    expect((await request(url)).status).toBe(401);
    expect(reconnect).toHaveBeenCalledOnce();
    late.resolve(new Response(null, { status: 401 }));
    await oldRead;
    await request(studio.origin + "/api/thread-list");
    expect(reconnect).toHaveBeenCalledOnce();
    expect(hub.health().map((host) => host.kind)).toEqual(["unavailable", "ready"]);

    fetch.mockResolvedValueOnce(Response.json({}));
    await request(url);
    expect(hub.health()[0]?.kind).toBe("ready");
    await request(url);
    expect(reconnect).toHaveBeenCalledTimes(2);
    expect(hub.bridgeForOrigin(laptop.origin)?.resume).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("does not replay commands or restart a sign-in when the host refuses them", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 401 }));
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
      fetch,
    });
    hub.syncRegistrations([studio]);
    const request = vi.mocked(createRemoteSessionBridge).mock.calls[0]?.[0]?.fetch;
    if (!request) throw new Error("Missing host transport");
    for (const path of ["/api/chat/commands", "/api/remote/auth/session"]) {
      expect((await request(studio.origin + path, { method: "POST" })).status).toBe(401);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(hub.bridgeForOrigin(studio.origin)?.resume).toHaveBeenCalledOnce();
  });

  it("keeps a ready connection through cancelled reads, HTTP refusals and an old pairing's failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
      fetch,
    });
    hub.syncRegistrations([studio]);
    const request = vi.mocked(createRemoteSessionBridge).mock.calls[0]?.[0]?.fetch;
    if (!request) throw new Error("Missing host transport");
    const url = studio.origin + "/api/thread-list";
    const controller = new AbortController();
    fetch
      .mockRejectedValueOnce(new Error("Cancelled"))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const cancelled = request(url, { signal: controller.signal });
    controller.abort();
    await expect(cancelled).rejects.toThrow("Cancelled");
    expect(hub.health()[0]?.kind).toBe("ready");
    expect((await request(url)).status).toBe(403);
    expect(hub.health()[0]?.kind).toBe("ready");

    const delayed = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(delayed.promise);
    const earlier = request(url);
    hub.syncRegistrations([{ ...studio, credentialGeneration: 2 }]);
    const changed = vi.fn();
    hub.subscribe(changed);
    delayed.reject(new Error("Offline"));
    await expect(earlier).rejects.toThrow("Offline");
    expect(hub.health()[0]?.kind).toBe("ready");
    expect(changed).not.toHaveBeenCalled();
  });

  it("ignores late syncs after teardown until the provider restarts its effects", () => {
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio]);
    hub.disconnectAll();
    hub.syncRegistrations([studio, laptop]);
    expect(hub.slots()).toEqual([]);
    expect(createRemoteSessionBridge).toHaveBeenCalledOnce();

    hub.openSession();
    hub.syncRegistrations([laptop]);
    expect(hub.health().map((host) => host.label)).toEqual(["Laptop"]);
    expect(createRemoteSessionBridge).toHaveBeenCalledTimes(2);
    hub.disconnectAll();
  });

  it("disconnects only the removed host when the registry shrinks", () => {
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio, laptop]);
    const laptopBridge = hub.bridgeForOrigin(laptop.origin)!;
    hub.syncRegistrations([studio]);
    expect(hub.slots()).toHaveLength(1);
    expect(hub.slots()[0]?.registration.hostId).toBe("host-studio");
    expect(laptopBridge.disconnect).toHaveBeenCalled();
    expect(hub.bridgeForOrigin(studio.origin)?.disconnect).not.toHaveBeenCalled();
  });

  it("recreates a host bridge when its credential generation advances", () => {
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio]);
    const originalBridge = hub.bridgeForOrigin(studio.origin);

    hub.syncRegistrations([
      {
        ...studio,
        credentialGeneration: 2,
        keyId: "key-a-rotated",
        hostKeyFingerprint: "fp-a-rotated",
      },
    ]);

    const refreshedBridge = hub.bridgeForOrigin(studio.origin);
    expect(refreshedBridge).toBeDefined();
    expect(refreshedBridge).not.toBe(originalBridge);
    expect(originalBridge?.disconnect).toHaveBeenCalledOnce();
    expect(refreshedBridge?.resume).toHaveBeenCalledWith(studio.origin);
    expect(hub.slots()[0]?.registration.credentialGeneration).toBe(2);
    expect(vi.mocked(createRemoteSessionBridge)).toHaveBeenCalledTimes(2);
  });

  it.each([{ keyId: "new-key" }, { hostId: "replacement" }, { hostKeyFingerprint: "replacement" }])(
    "disconnects a changed pairing at the same origin and generation (%o)",
    (change) => {
      const hub = createMobileHostSessionHub({
        deviceKeyStore: {} as RemoteDeviceKeyStore,
        webBuildVersion: "Octant-mobile/0.1.0",
      });
      hub.syncRegistrations([studio]);
      const original = hub.bridgeForOrigin(studio.origin);
      hub.syncRegistrations([{ ...studio, ...change }]);
      expect(original?.disconnect).toHaveBeenCalledOnce();
      expect(hub.bridgeForOrigin(studio.origin)).not.toBe(original);
    },
  );

  it("says which computer's session ended, by a changed pairing, a removal or the app's lock", () => {
    const onSessionEnded = vi.fn();
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      onSessionEnded,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio, laptop]);
    hub.syncRegistrations([{ ...studio, label: "Studio renamed" }, laptop]);
    expect(onSessionEnded).not.toHaveBeenCalled();

    const rePaired = { ...studio, keyId: "new-key" };
    hub.syncRegistrations([rePaired, laptop]);
    expect(onSessionEnded.mock.calls).toEqual([[studio.origin]]);
    hub.syncRegistrations([rePaired]);
    expect(onSessionEnded.mock.calls).toEqual([[studio.origin], [laptop.origin]]);
    hub.disconnectAll();
    expect(onSessionEnded.mock.calls.at(-1)).toEqual([studio.origin]);
  });

  it("reuses a host bridge when only the label changes", () => {
    const hub = createMobileHostSessionHub({
      deviceKeyStore: {} as RemoteDeviceKeyStore,
      webBuildVersion: "Octant-mobile/0.1.0",
    });
    hub.syncRegistrations([studio]);
    const originalBridge = hub.bridgeForOrigin(studio.origin);

    hub.syncRegistrations([{ ...studio, label: "Studio renamed" }]);

    expect(hub.bridgeForOrigin(studio.origin)).toBe(originalBridge);
    expect(originalBridge?.disconnect).not.toHaveBeenCalled();
    expect(vi.mocked(createRemoteSessionBridge)).toHaveBeenCalledOnce();
  });
});
