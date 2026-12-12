// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { useCloudMachineWake, type MobileCloudMachineWakeState } from "./useCloudMachineWake";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "50000000-0000-4000-8000-000000000001";
const machineId = "50000000-0000-4000-8000-000000000003";
const observedAt = "2026-12-10T10:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

const suspendedMachine = {
  machineId,
  targetId: "hetzner",
  state: "suspended",
  stateObservedAt: observedAt,
} as ServerProjectCloudMachine;

function mountHook(props: Parameters<typeof useCloudMachineWake>[0]) {
  let latest: MobileCloudMachineWakeState | undefined;
  function Probe(inner: Parameters<typeof useCloudMachineWake>[0]) {
    latest = useCloudMachineWake(inner);
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  return {
    render: async (next: Parameters<typeof useCloudMachineWake>[0] = props) => {
      await act(async () => {
        root.render(createElement(Probe, next));
      });
      await act(async () => {
        await Promise.resolve();
      });
    },
    current: () => latest,
  };
}

describe("useCloudMachineWake", () => {
  it("wakes a suspended cloud-machine Server Project for the host's own person and calls onWoke", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const onWoke = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        expect(path).toBe("/api/cloud-machines");
        sent.push(JSON.parse(String(body)) as Record<string, unknown>);
        return Response.json({
          kind: "cloud-machines-updated",
          view: { targets: [], machines: [] },
        });
      },
    };

    const probe = mountHook({
      transport,
      projectId,
      cloudMachine: suspendedMachine,
      actsAsHostPerson: true,
      watchingOnly: false,
      onWoke,
    });
    await probe.render();

    expect(sent).toEqual([{ kind: "wake-cloud-machine-for-project", projectId }]);
    expect(onWoke).toHaveBeenCalledTimes(1);
    expect(probe.current()?.status).toEqual({ kind: "idle" });
  });

  it("never auto-wakes when watching read-only or not acting as the host's person", async () => {
    const authenticatedFetch = vi.fn(async () => Response.json({}));
    const transport: MobileRemoteTransport = { hostId: "host-1", authenticatedFetch };

    const readOnlyProbe = mountHook({
      transport,
      projectId,
      cloudMachine: suspendedMachine,
      actsAsHostPerson: true,
      watchingOnly: true,
    });
    await readOnlyProbe.render();
    expect(authenticatedFetch).not.toHaveBeenCalled();

    const guestProbe = mountHook({
      transport,
      projectId,
      cloudMachine: suspendedMachine,
      actsAsHostPerson: false,
      watchingOnly: false,
    });
    await guestProbe.render();
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("surfaces wake failure and lets the person retry explicitly", async () => {
    let calls = 0;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => {
        calls += 1;
        if (calls === 1) {
          return Response.json({
            kind: "cloud-machines-refused",
            reason: "provider-failed",
            message: "Provider timed out.",
          });
        }
        return Response.json({
          kind: "cloud-machines-updated",
          view: { targets: [], machines: [] },
        });
      },
    };

    const probe = mountHook({
      transport,
      projectId,
      cloudMachine: suspendedMachine,
      actsAsHostPerson: true,
      watchingOnly: false,
    });
    await probe.render();
    expect(probe.current()?.status).toEqual({ kind: "failed", message: "Provider timed out." });

    await act(async () => {
      probe.current()?.retry();
      await Promise.resolve();
    });
    expect(calls).toBe(2);
    expect(probe.current()?.status).toEqual({ kind: "idle" });
  });
});
