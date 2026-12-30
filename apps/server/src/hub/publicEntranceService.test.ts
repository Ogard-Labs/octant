import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HubMembershipChangedPayload } from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import { createHubStateStore, type HubStatePort } from "./hubStateStore";
import { PublicEntranceService } from "./publicEntranceService";
import type { TailscaleExec } from "./tailscaleCliDaemon";

const WINDOW = { kind: "local-window" } as const;
const services: PublicEntranceService[] = [];
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function setup(
  options: {
    readonly role?: "hub" | "member" | "none";
    readonly hostId?: string;
    readonly privateListenerPort?: number;
    readonly failFunnel?: boolean;
    readonly failFunnelOff?: () => boolean;
    /** A state another run of the service left, as after a restart. */
    readonly state?: HubStatePort;
    readonly paused?: boolean;
    /** The tailnet name the daemon reports; undefined while it cannot answer. */
    readonly daemonName?: () => string | undefined;
    readonly now?: () => number;
    /** What the host knows of its own Tailscale address and certificate. */
    readonly tailnet?: { readonly address?: string; readonly certificate?: boolean };
  } = {},
) {
  const folder = mkdtempSync(join(tmpdir(), "octant-public-entrance-"));
  folders.push(folder);
  const state: HubStatePort = options.state ?? createHubStateStore(folder);
  const calls: string[][] = [];
  const exec: TailscaleExec = async (_file, args) => {
    calls.push([...args]);
    if (args[0] === "status") {
      const name = options.daemonName?.();
      return name === undefined
        ? { exitCode: 1, stdout: "", stderr: "tailscaled is not running" }
        : { exitCode: 0, stdout: JSON.stringify({ Self: { DNSName: `${name}.` } }), stderr: "" };
    }
    if (args[0] === "funnel" && args[1] === "status") {
      return { exitCode: 0, stdout: "{}", stderr: "" };
    }
    if (args.at(-1) === "off" && options.failFunnelOff?.() === true) {
      return { exitCode: 1, stdout: "", stderr: "tailscaled is not running" };
    }
    return options.failFunnel === true
      ? { exitCode: 1, stdout: "", stderr: 'Funnel not available; "funnel" node attribute not set' }
      : { exitCode: 0, stdout: "", stderr: "" };
  };
  const recorded: HubMembershipChangedPayload[] = [];
  let paused = options.paused ?? false;
  let role = options.role ?? "hub";
  const hostId = options.hostId;
  const service = new PublicEntranceService({
    state,
    exec,
    platform: "linux",
    record: (change) => recorded.push(change),
    remoteAccessPaused: () => paused,
    privateListenerPort: () => options.privateListenerPort,
    role: () => role,
    ...(hostId ? { hostId: () => hostId } : {}),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.tailnet === undefined
      ? {}
      : {
          tailnet: async () => ({
            address: options.tailnet?.address,
            tls:
              options.tailnet?.certificate === true
                ? {
                    cert: PRIVATE_LISTENER_TEST_CERT,
                    key: PRIVATE_LISTENER_TEST_KEY,
                    name: "hub.tail1234.ts.net",
                  }
                : undefined,
          }),
        }),
  });
  services.push(service);
  return {
    service,
    state,
    calls,
    recorded,
    pause: async (value: boolean) => {
      paused = value;
      await service.reconcile();
    },
    setRole: async (value: "hub" | "member" | "none") => {
      role = value;
      await service.reconcile();
    },
  };
}

async function health(service: PublicEntranceService): Promise<number | "refused"> {
  const port = service.status().port;
  if (port === undefined) return "refused";
  try {
    return (await fetch(`http://127.0.0.1:${port}/healthz`)).status;
  } catch {
    return "refused";
  }
}

describe("the public entrance switch", () => {
  it("is off by default and opens nothing", async () => {
    const { service, calls } = setup();
    await service.reconcile();
    expect(service.status()).toMatchObject({ enabled: false, listening: false });
    expect(calls).toEqual([]);
  });

  it("opens on loopback when the person turns it on, and keeps its port", async () => {
    const { service, recorded, state } = setup();
    expect(await service.setEnabled(true, WINDOW)).toMatchObject({ status: "changed" });
    const port = service.status().port;
    expect(port).toBeGreaterThan(0);
    expect(service.status().address).toBe(`http://127.0.0.1:${port}`);
    expect(await health(service)).toBe(200);
    expect(state.load().publicEntrance).toMatchObject({ enabled: true, port });
    expect(recorded.map((entry) => entry.change)).toEqual(["public-entrance-switch-changed"]);
    await service.setEnabled(false, WINDOW);
    expect(await health(service)).toBe("refused");
    await service.setEnabled(true, WINDOW);
    expect(service.status().port).toBe(port);
  });

  it("binds a standalone entrance only after consent and never inherits another computer's choice", async () => {
    const hostId = "68000000-0000-4000-8000-000000000001";
    const { service, state } = setup({ role: "none", hostId });
    state.save({ relays: { deviceIds: [], unpublished: true } });
    expect(service.status()).toMatchObject({ role: "local", enabled: false, listening: false });
    expect(await service.setEnabled(true, WINDOW)).toMatchObject({ status: "changed" });
    expect(await health(service)).toBe(200);
    expect(state.load().publicEntrance?.localHostId).toBe(hostId);
    await service.close();
    const foreign = setup({ role: "none", hostId: "68000000-0000-4000-8000-000000000002", state });
    expect(await foreign.service.reconcile()).toBe(false);
    const restarted = setup({ role: "none", hostId, state });
    expect(await restarted.service.reconcile()).toBe(true);
    expect(await health(restarted.service)).toBe(200);
    await restarted.pause(true);
    expect(await health(restarted.service)).toBe("refused");
    await restarted.service.close();
    state.save({ publicEntrance: { enabled: true } });
    const previous = setup({ role: "none", hostId, state });
    expect(await previous.service.reconcile()).toBe(false);
  });

  it("refuses a standalone entrance without a verified host identity", async () => {
    const { service } = setup({ role: "none" });
    expect(await service.setEnabled(true, WINDOW)).toEqual({
      status: "refused",
      kind: "not-in-a-hub",
    });
  });

  it("closes when the hub role is turned off", async () => {
    const { service, setRole } = setup();
    await service.setEnabled(true, WINDOW);
    expect(await health(service)).toBe(200);
    await setRole("none");
    expect(service.status().listening).toBe(false);
  });
});

describe("the Funnel front", () => {
  it("Funnel is never started unless the person turned the switch on", async () => {
    const { service, calls, pause } = setup();
    await service.setEnabled(true, WINDOW);
    await service.reconcile();
    service.status();
    await pause(true);
    await pause(false);
    await service.setEnabled(false, WINDOW);
    await service.setEnabled(true, WINDOW);
    expect(calls).toEqual([]);

    expect(await service.setFunnel({ enabled: true }, WINDOW)).toMatchObject({
      status: "changed",
    });
    const port = service.status().port;
    expect(calls[0]).toEqual([
      "funnel",
      "--bg",
      "--yes",
      "--https=443",
      `http://127.0.0.1:${port}`,
    ]);
    expect(calls.every((args) => args[0] === "funnel")).toBe(true);
  });

  it("a standby that starts and stops standing in runs no Tailscale command, and serves only while it stands in", async () => {
    const { service, calls, setRole, state } = setup({ role: "member" });
    await service.setEnabled(true, WINDOW);
    expect(await service.setFunnel({ enabled: true }, WINDOW)).toMatchObject({
      status: "changed",
    });
    const before = calls.length;
    const port = service.status().port;
    const healthOf = async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).status;
    // Forwarding with nowhere to forward to answers 503; serving answers 200.
    expect(await healthOf()).toBe(503);
    await setRole("hub");
    expect(await healthOf()).toBe(200);
    await setRole("member");
    expect(await healthOf()).toBe(503);
    // The Funnel the person turned on stays on through both, and no command ran.
    expect(calls.length).toBe(before);
    expect(state.load().publicEntrance?.funnel).toEqual({ port: 443 });
  });

  it("refuses Funnel while the entrance is off", async () => {
    const { service, calls } = setup();
    expect(await service.setFunnel({ enabled: true }, WINDOW)).toEqual({
      status: "refused",
      kind: "entrance-off",
    });
    expect(calls).toEqual([]);
  });

  it("refuses 8443 when the private listener serves on it", async () => {
    const { service, calls } = setup({ privateListenerPort: 8443 });
    await service.setEnabled(true, WINDOW);
    expect(await service.setFunnel({ enabled: true, port: 8443 }, WINDOW)).toEqual({
      status: "refused",
      kind: "port-shadows-private-listener",
    });
    expect(calls).toEqual([]);
    expect(await service.setFunnel({ enabled: true, port: 10000 }, WINDOW)).toMatchObject({
      status: "changed",
    });
    expect(calls[0]?.[3]).toBe("--https=10000");
  });

  it("keeps Funnel off and says why when Tailscale refuses", async () => {
    const { service } = setup({ failFunnel: true });
    await service.setEnabled(true, WINDOW);
    expect(await service.setFunnel({ enabled: true }, WINDOW)).toEqual({
      status: "refused",
      kind: "funnel-not-allowed",
    });
    expect(service.status().funnel).toEqual({ enabled: false });
  });

  it("keeps the entrance on and says so when Tailscale refuses to turn Funnel off", async () => {
    let failOff = false;
    const { service } = setup({ failFunnelOff: () => failOff });
    await service.setEnabled(true, WINDOW);
    await service.setFunnel({ enabled: true }, WINDOW);
    failOff = true;
    expect(await service.setEnabled(false, WINDOW)).toEqual({
      status: "refused",
      kind: "funnel-off-failed",
    });
    expect(service.status()).toMatchObject({ enabled: true, funnel: { enabled: true } });
  });

  it("turns Funnel off with the same port it turned on", async () => {
    const { service, calls, recorded } = setup();
    await service.setEnabled(true, WINDOW);
    await service.setFunnel({ enabled: true, port: 10000 }, WINDOW);
    calls.length = 0;
    expect(await service.setFunnel({ enabled: false }, WINDOW)).toMatchObject({
      status: "changed",
    });
    expect(calls[0]).toEqual(["funnel", "--https=10000", "off"]);
    expect(recorded.filter((entry) => entry.change === "public-funnel-changed")).toHaveLength(2);
  });
});

describe("a front on another machine", () => {
  it("takes only Tailscale addresses as fronts", async () => {
    const { service, state } = setup({ tailnet: { address: "100.90.1.2", certificate: true } });
    for (const address of ["192.168.1.20", "0.0.0.0", "203.0.113.9", "vps.tail1234.ts.net"]) {
      expect(await service.setFronts([address], WINDOW)).toEqual({
        status: "refused",
        kind: "not-a-tailscale-address",
      });
    }
    expect(state.load().publicEntrance?.fronts).toBeUndefined();
    expect(await service.setFronts(["100.101.102.103"], WINDOW)).toEqual({
      status: "changed",
      fronts: ["100.101.102.103"],
    });
    expect(service.status().fronts).toEqual(["100.101.102.103"]);
  });

  it("never binds a LAN or public address, and never falls back to loopback, when fronts are listed", async () => {
    for (const tailnet of [
      { address: "192.168.1.20", certificate: true },
      { address: "0.0.0.0", certificate: true },
      { certificate: true },
      { address: "100.90.1.2", certificate: false },
    ]) {
      const { service } = setup({ tailnet });
      await service.setFronts(["100.101.102.103"], WINDOW);
      expect(await service.setEnabled(true, WINDOW)).toEqual({
        status: "refused",
        kind: "listener-failed",
      });
      expect(service.status().listening).toBe(false);
      expect(await health(service)).toBe("refused");
    }
  });

  it("refuses a front list of IPv6 addresses only while the hub binds its IPv4 one", async () => {
    const { service } = setup({ tailnet: { address: "100.90.1.2", certificate: true } });
    await service.setEnabled(true, WINDOW);
    expect(await service.setFronts(["fd7a:115c:a1e0::1"], WINDOW)).toEqual({
      status: "refused",
      kind: "no-front-in-address-family",
    });
    expect(service.status().fronts).toEqual([]);
    expect(await health(service)).toBe(200);
  });

  it("a front list the host cannot bind for is refused, and the loopback entrance keeps serving", async () => {
    const { service } = setup({ tailnet: { address: "192.168.1.20", certificate: true } });
    await service.setEnabled(true, WINDOW);
    expect(await health(service)).toBe(200);
    expect(await service.setFronts(["100.101.102.103"], WINDOW)).toEqual({
      status: "refused",
      kind: "no-tailnet-address",
    });
    // Refused, so the list stays empty and the loopback entrance keeps serving.
    expect(service.status().fronts).toEqual([]);
    expect(await health(service)).toBe(200);
    expect(await service.setFronts([], WINDOW)).toEqual({ status: "changed", fronts: [] });
    expect(await health(service)).toBe(200);
  });

  it("refuses Funnel while fronts are listed, and fronts while Funnel is on", async () => {
    const { service } = setup({ tailnet: { address: "100.90.1.2", certificate: true } });
    await service.setEnabled(true, WINDOW);
    expect(await service.setFunnel({ enabled: true }, WINDOW)).toMatchObject({
      status: "changed",
    });
    expect(await service.setFronts(["100.101.102.103"], WINDOW)).toEqual({
      status: "refused",
      kind: "funnel-on",
    });
    await service.setFunnel({ enabled: false }, WINDOW);
    await service.setEnabled(false, WINDOW);
    await service.setFronts(["100.101.102.103"], WINDOW);
    expect(await service.setFunnel({ enabled: true }, WINDOW)).toEqual({
      status: "refused",
      kind: "fronts-listed",
    });
  });
});

describe("pausing remote access", () => {
  it("pausing remote access closes the public entrance", async () => {
    const { service, calls, pause } = setup();
    await service.setEnabled(true, WINDOW);
    await service.setFunnel({ enabled: true }, WINDOW);
    expect(await health(service)).toBe(200);
    const port = service.status().port;
    calls.length = 0;

    await pause(true);
    expect(service.status().listening).toBe(false);
    const answered = await fetch(`http://127.0.0.1:${port}/healthz`).then(
      () => true,
      () => false,
    );
    expect(answered).toBe(false);
    expect(calls[0]).toEqual(["funnel", "--https=443", "off"]);
    expect(service.status().funnel).toEqual({ enabled: false });

    // Resuming reopens the entrance but never turns Funnel back on by itself.
    calls.length = 0;
    await pause(false);
    expect(await health(service)).toBe(200);
    expect(calls).toEqual([]);
  });
});

describe("what the person did not ask for", () => {
  it("refuses to turn the entrance on while remote access is paused, and resuming leaves it off", async () => {
    const { service, pause } = setup({ paused: true });
    expect(await service.setEnabled(true, WINDOW)).toEqual({
      status: "refused",
      kind: "remote-access-paused",
    });
    await pause(false);
    expect(service.status()).toMatchObject({ enabled: false, listening: false });
  });

  it("turns Funnel off before resuming when the pause could not, and stays closed until it goes", async () => {
    let failOff = false;
    let now = 1_000_000;
    const { service, calls, pause } = setup({ failFunnelOff: () => failOff, now: () => now });
    await service.setEnabled(true, WINDOW);
    await service.setFunnel({ enabled: true }, WINDOW);
    failOff = true;
    await pause(true);
    expect(service.status().funnel).toEqual({ enabled: true, port: 443 });

    await pause(false);
    expect(service.status().listening).toBe(false);
    expect(await health(service)).toBe("refused");

    failOff = false;
    calls.length = 0;
    now += 60_000;
    await pause(false);
    expect(calls).toContainEqual(["funnel", "--https=443", "off"]);
    expect(service.status()).toMatchObject({ listening: true, funnel: { enabled: false } });
    expect(await health(service)).toBe(200);
  });

  it("turns Funnel off rather than leave it aimed at a port another program took", async () => {
    const first = setup();
    await first.service.setEnabled(true, WINDOW);
    await first.service.setFunnel({ enabled: true }, WINDOW);
    const saved = first.service.status().port;
    await first.service.close();
    const squatter = createServer((_request, response) => response.end("someone else"));
    await new Promise<void>((resolve) => squatter.listen(saved, "127.0.0.1", () => resolve()));
    try {
      const restarted = setup({ state: first.state });
      await restarted.service.reconcile();
      expect(restarted.calls).toContainEqual(["funnel", "--https=443", "off"]);
      expect(restarted.service.status()).toMatchObject({
        listening: true,
        funnel: { enabled: false },
      });
      expect(restarted.service.status().port).not.toBe(saved);
    } finally {
      await new Promise<void>((resolve) => squatter.close(() => resolve()));
    }
  });

  it("turns an owed Funnel off once when the same resume also finds its port taken", async () => {
    let failOff = false;
    let now = 1_000_000;
    const { service, calls, pause } = setup({ failFunnelOff: () => failOff, now: () => now });
    await service.setEnabled(true, WINDOW);
    await service.setFunnel({ enabled: true }, WINDOW);
    const saved = service.status().port;
    failOff = true;
    await pause(true);
    expect(service.status().funnel).toEqual({ enabled: true, port: 443 });
    const squatter = createServer((_request, response) => response.end("someone else"));
    await new Promise<void>((resolve) => squatter.listen(saved, "127.0.0.1", () => resolve()));
    try {
      failOff = false;
      calls.length = 0;
      now += 60_000;
      await pause(false);
      expect(calls.filter((args) => args.at(-1) === "off")).toEqual([
        ["funnel", "--https=443", "off"],
      ]);
      expect(service.status()).toMatchObject({ listening: true, funnel: { enabled: false } });
      expect(service.status().port).not.toBe(saved);
    } finally {
      await new Promise<void>((resolve) => squatter.close(() => resolve()));
    }
  });

  it("stays closed once the host stops, whatever a later look finds", async () => {
    const { service } = setup();
    await service.setEnabled(true, WINDOW);
    const port = service.status().port;
    await service.close();
    await service.reconcile();
    expect(service.status().listening).toBe(false);
    const answered = await fetch(`http://127.0.0.1:${port}/healthz`).then(
      () => true,
      () => false,
    );
    expect(answered).toBe(false);
  });
});

describe("the tailnet name Funnel serves", () => {
  /** A hub with its relay switch on and the entrance on, with Funnel when asked. */
  async function relayingHub(options: { readonly funnel: boolean }) {
    let name: string | undefined = "mac-mini.tail1234.ts.net";
    let clock = 0;
    const host = setup({ daemonName: () => name, now: () => clock });
    host.state.save({
      ...host.state.load(),
      hub: { enabled: true, members: [], joinTickets: [] },
      relayHub: { enabled: true, hosts: [] },
    });
    await host.service.setEnabled(true, WINDOW);
    if (options.funnel) await host.service.setFunnel({ enabled: true }, WINDOW);
    return {
      ...host,
      rename: (next: string | undefined) => {
        name = next;
        clock += 60_000;
      },
    };
  }

  it("is read from the Tailscale daemon while Funnel is on, and forgotten with Funnel", async () => {
    const { service } = await relayingHub({ funnel: true });
    await service.refreshFunnelName();
    expect(service.funnelName()).toBe("mac-mini.tail1234.ts.net");
    await service.setFunnel({ enabled: false }, WINDOW);
    expect(service.funnelName()).toBeUndefined();
  });

  it("follows a renamed machine and keeps the last name while the daemon cannot answer", async () => {
    const { service, rename } = await relayingHub({ funnel: true });
    await service.refreshFunnelName();
    rename(undefined);
    await service.refreshFunnelName();
    expect(service.funnelName()).toBe("mac-mini.tail1234.ts.net");
    rename("hub.tail1234.ts.net");
    await service.refreshFunnelName();
    expect(service.funnelName()).toBe("hub.tail1234.ts.net");
  });

  it("is not asked for while Funnel is off", async () => {
    const { service, calls } = await relayingHub({ funnel: false });
    await service.refreshFunnelName();
    expect(calls).toEqual([]);
    expect(service.funnelName()).toBeUndefined();
  });

  it("turns off the front an ended group left on, and opens again only when the person asks", async () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const { service, state, calls } = setup({ role: "none", hostId });
    state.save({
      publicEntrance: { enabled: false, port: 4_481, funnel: { port: 443 } },
      webhooks: { endpoints: [], deliveries: [], claimed: [], log: [], unpublished: true },
    });

    await service.reconcile();

    expect(calls.some((call) => call[0] === "funnel" && call.at(-1) === "off")).toBe(true);
    expect(state.load().publicEntrance).toEqual({ enabled: false, port: 4_481 });
    expect(service.status()).toMatchObject({ enabled: false, listening: false, role: "local" });

    expect(await service.setEnabled(true, WINDOW)).toEqual({ status: "changed", enabled: true });
    expect(state.load().publicEntrance?.localHostId).toBe(hostId);
  });
});
