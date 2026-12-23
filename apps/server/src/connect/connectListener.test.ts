import type { PrivateListenerAddress } from "@octant/domain";
import { describe, expect, it } from "vitest";
import type { SelfMadePrivateListenerConfig } from "../remote/privateListenerLifecycleController";
import { connectListener } from "./connectListener";

const LAN: PrivateListenerAddress = { address: "192.168.1.20", addressClass: "lan-private" };
const TAILSCALE: PrivateListenerAddress = { address: "100.64.0.7", addressClass: "tailscale" };
const TAILSCALE_6: PrivateListenerAddress = { address: "fd7a::7", addressClass: "tailscale" };

function computer(options: {
  readonly addresses?: ReadonlyArray<PrivateListenerAddress>;
  readonly saved?: SelfMadePrivateListenerConfig;
  readonly state?: "ready" | "disabled";
  readonly takenPorts?: number;
  readonly status?: object;
}) {
  const tried: SelfMadePrivateListenerConfig[] = [];
  const resumed: unknown[] = [];
  let saved: unknown = options.saved;
  const listener = connectListener({
    controller: {
      status: () => ({ state: options.state ?? "disabled", ...options.status }) as never,
      enable: async (config) => {
        tried.push(config as SelfMadePrivateListenerConfig);
        if (tried.length <= (options.takenPorts ?? 0)) throw new Error("EADDRINUSE");
        return undefined as never;
      },
      resume: async (config) => {
        resumed.push(config);
        throw new Error("The address is not on this computer now.");
      },
    },
    setting: {
      load: () => saved as never,
      save: (config) => {
        saved = config;
      },
    },
    name: () => "Studio Mac",
    addresses: () => options.addresses ?? [LAN, TAILSCALE_6, TAILSCALE],
  });
  return { listener, tried, resumed, saved: () => saved };
}

describe("remote access for a computer that signs in to Octant Connect", () => {
  it("comes on at the address that stays the same, with a certificate of its own, and is kept", async () => {
    const { listener, saved, tried } = computer({});
    await listener.ensureOn();
    expect(tried).toHaveLength(1);
    expect(tried[0]).toMatchObject({ hostname: "100.64.0.7", tls: "self-made" });
    expect(saved()).toEqual(tried[0]);
  });

  it("goes on to the next port when another app has the first", async () => {
    const { listener, saved, tried } = computer({ takenPorts: 2 });
    await listener.ensureOn();
    expect(new Set(tried.map(({ port }) => port)).size).toBe(3);
    expect(saved()).toEqual(tried[2]);
  });

  it("changes nothing the person set up: not one that is on, nor one that cannot come on now", async () => {
    const on = computer({ state: "ready" });
    await on.listener.ensureOn();
    expect(on.tried).toEqual([]);

    const mine = {
      hostname: "10.0.0.4",
      port: 9443,
      origin: "https://10.0.0.4:9443",
      tls: "self-made",
    } as SelfMadePrivateListenerConfig;
    const away = computer({ saved: mine });
    await away.listener.ensureOn();
    expect(away.resumed).toEqual([mine]);
    expect(away.tried).toEqual([]);
    expect(away.saved()).toEqual(mine);
  });

  it("refuses no sign-in on a computer with no private address", async () => {
    const { listener, saved, tried } = computer({ addresses: [] });
    await listener.ensureOn();
    expect(tried).toEqual([]);
    expect(saved()).toBeUndefined();
  });

  it("tells a device the addresses that are served, and nothing while it is off", () => {
    const status = {
      origin: "https://100.64.0.7:8443",
      tlsPin: `sha256-${"A".repeat(43)}`,
      addresses: [
        { primary: true, serving: "served", origin: "https://100.64.0.7:8443" },
        { primary: false, serving: "served", origin: "https://192.168.1.20:8443" },
        { primary: false, serving: "not-served", origin: "https://10.0.0.4:8443" },
      ],
    };
    expect(computer({ state: "ready", status }).listener.facts()).toEqual({
      name: "Studio Mac",
      origin: "https://100.64.0.7:8443",
      routes: ["https://192.168.1.20:8443"],
      pin: status.tlsPin,
    });
    expect(computer({ status }).listener.facts()).toBeUndefined();
  });
});
