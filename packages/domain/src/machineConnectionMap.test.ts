import { describe, expect, it } from "vitest";
import {
  buildMachineConnectionMap,
  classifyMachineConnectionPath,
  formatDirectConnectionEdgeLabel,
  machinesInMapOrder,
  planSelectedMachinesLinks,
  type MachineConnectionMapInput,
  type MachineRoutesInput,
} from "./machineConnectionMap";

describe("classifyMachineConnectionPath", () => {
  it("classifies private LAN origins and addresses as lan", () => {
    expect(classifyMachineConnectionPath("https://192.168.1.20:8443")).toBe("lan");
    expect(classifyMachineConnectionPath("https://10.0.0.15:13774")).toBe("lan");
    expect(classifyMachineConnectionPath("https://172.16.0.4:8443")).toBe("lan");
    expect(classifyMachineConnectionPath("https://[fe80::1]:8443")).toBe("lan");
    expect(classifyMachineConnectionPath("192.168.1.20")).toBe("lan");
  });

  it("classifies Tailscale IPv4, IPv6, and ts.net origins as tailscale", () => {
    expect(classifyMachineConnectionPath("https://100.101.102.103:8443")).toBe("tailscale");
    expect(classifyMachineConnectionPath("https://studio.tailnet.ts.net:13774")).toBe("tailscale");
    expect(classifyMachineConnectionPath("https://[fd7a:115c:a1e0::7033:4105]:8443")).toBe(
      "tailscale",
    );
    expect(classifyMachineConnectionPath("mac.tailnet.ts.net")).toBe("tailscale");
  });

  it("classifies loopback, public, empty, and malformed inputs as unknown", () => {
    expect(classifyMachineConnectionPath("https://127.0.0.1:8443")).toBe("unknown");
    expect(classifyMachineConnectionPath("https://8.8.8.8:8443")).toBe("unknown");
    expect(classifyMachineConnectionPath("https://example.com")).toBe("unknown");
    expect(classifyMachineConnectionPath("not a url://bad")).toBe("unknown");
    expect(classifyMachineConnectionPath("")).toBe("unknown");
    expect(classifyMachineConnectionPath(undefined)).toBe("unknown");
  });
});

describe("buildMachineConnectionMap", () => {
  const baseInput: MachineConnectionMapInput = {
    local: {
      hostId: "local",
      displayName: "Laptop",
      listenerOrigin: "https://100.101.102.104:8443",
    },
    registry: [
      {
        hostId: "mini",
        displayName: "Mac mini",
        origin: "https://mac-mini.tailnet.ts.net:13774",
        state: "stale",
      },
      {
        hostId: "studio",
        displayName: "Studio",
        origin: "https://100.101.102.105:8443",
        state: "ready",
      },
      {
        hostId: "office",
        displayName: "Office Mac",
        origin: "https://192.168.1.40:8443",
        state: "ready",
      },
    ],
  };

  it("draws one line to each paired computer, with its path and whether it is connected", () => {
    const { edges } = buildMachineConnectionMap(baseInput);

    expect(
      edges.map(({ toId, path, label, statusLabel }) => [toId, path, label, statusLabel]),
    ).toEqual([
      ["mini", "tailscale", "Paired by you · Tailscale", "Not connected"],
      ["studio", "tailscale", "Paired by you · Tailscale", "Connected"],
      ["office", "lan", "Paired by you · LAN", "Connected"],
    ]);
    expect(formatDirectConnectionEdgeLabel("unknown")).toBe("Paired by you");
  });

  it("shows this computer once, also when the window lists it among its hosts", () => {
    const { nodes } = buildMachineConnectionMap({
      ...baseInput,
      registry: [...baseInput.registry, { hostId: "local", displayName: "Laptop", state: "ready" }],
    });

    expect(nodes.filter((node) => node.id === "local")).toMatchObject([{ kind: "this-computer" }]);
  });

  const wayTo = (
    routes: MachineRoutesInput | undefined,
    state: "ready" | "stale" = "ready",
    origin = "https://192.168.1.40:8443",
  ) => {
    const node = buildMachineConnectionMap({
      local: { hostId: "local", displayName: "Laptop" },
      registry: [{ hostId: "office", displayName: "Office Mac", origin, state, routes }],
    }).nodes.find(({ id }) => id === "office");
    return {
      label: node?.pathLabel,
      ways: node?.ways.map((way) => `${way.path} ${way.state}`),
    };
  };
  const LAN = "https://192.168.1.40:8443";
  const TAILNET = "https://100.101.102.105:8443";

  it("says which of a computer's paths is in use and which stand by", () => {
    expect(wayTo(undefined)).toEqual({ label: "LAN", ways: ["lan in-use"] });
    expect(
      wayTo({ origins: [LAN, TAILNET], activeOrigin: TAILNET, offlineOrigins: [LAN] }),
    ).toEqual({ label: "Tailscale", ways: ["lan offline", "tailscale in-use"] });
    expect(wayTo({ origins: [LAN, TAILNET], activeOrigin: LAN, connect: "standby" })).toEqual({
      label: "LAN",
      ways: ["lan in-use", "tailscale standby", "connect standby"],
    });
    // A second address on the same network is the same way there.
    expect(
      wayTo({ origins: [LAN, "https://10.0.0.4:8443"], activeOrigin: "https://10.0.0.4:8443" }),
    ).toEqual({ label: "LAN", ways: ["lan in-use"] });
  });

  it("names the relay that carries a connection, and no address as in use beside it", () => {
    expect(wayTo({ origins: [LAN, TAILNET], relay: "connect", connect: "standby" })).toEqual({
      label: "Octant Connect",
      ways: ["lan offline", "tailscale offline", "connect in-use"],
    });
    expect(wayTo({ origins: [LAN], relay: "entrance" })).toEqual({
      label: "Public entrance",
      ways: ["lan offline", "entrance in-use"],
    });
    expect(wayTo({ origins: [LAN], relay: "unnamed" }).label).toBe("Unknown network");
  });

  it("has nothing in use to a computer that is not connected", () => {
    const routes = { origins: [LAN, TAILNET], activeOrigin: LAN, relay: "connect" } as const;
    expect(wayTo({ ...routes, connect: "standby" }, "stale")).toEqual({
      label: "LAN",
      ways: ["lan offline", "tailscale offline", "connect standby"],
    });
  });

  it("puts computers on the same path beside each other, and those not connected last", () => {
    const { nodes } = buildMachineConnectionMap(baseInput);
    expect(
      machinesInMapOrder(nodes.filter(({ kind }) => kind === "remote")).map(
        ({ displayName }) => displayName,
      ),
    ).toEqual(["Office Mac", "Studio", "Mac mini"]);
  });
});

describe("planMachinePairLink and planSelectedMachinesLinks", () => {
  it("knows a pairing with this computer, and leaves a pair of other computers to them", () => {
    const { nodes } = buildMachineConnectionMap({
      local: { hostId: "local", displayName: "Mac mini" },
      registry: [
        { hostId: "studio", displayName: "Studio", state: "ready" },
        { hostId: "laptop", displayName: "Laptop", state: "ready" },
      ],
    });

    const plans = planSelectedMachinesLinks(nodes, ["local", "studio", "laptop", "studio"]);

    expect(plans.map((plan) => [plan.fromId, plan.toId, plan.kind])).toEqual([
      ["local", "studio", "already-paired"],
      ["local", "laptop", "already-paired"],
      ["studio", "laptop", "pair-on-other-computer"],
    ]);
    expect(plans[2]?.summary).toContain("on Studio or Laptop to link them");
  });
});
