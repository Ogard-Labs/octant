// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import { decodeHostUpdateManagementSnapshot } from "@octant/contracts/host-update";
import { ThemeProvider } from "../../design-system/theme";
import { createStableTransports } from "../session/stableTransports";
import { HostUpdatesPanel, type HostUpdatesPanelProps } from "./HostUpdatesPanel";
import { createHostUpdateRequestStore } from "./hostUpdateRequestStore";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    deleteItem: async (key: string) => {
      map.delete(key);
    },
  };
}

describe("createHostUpdateRequestStore", () => {
  it("persists, reads, and clears in-flight update request ids per host without storing secrets", async () => {
    const store = createHostUpdateRequestStore(memoryStorage());
    expect(await store.read("host-1")).toBeUndefined();
    await store.save({
      requestId: "11111111-1111-4111-8111-111111111111",
      hostId: "host-1",
      targetVersion: "0.3.0",
      startedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(await store.read("host-1")).toEqual({
      requestId: "11111111-1111-4111-8111-111111111111",
      hostId: "host-1",
      targetVersion: "0.3.0",
      startedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(await store.read("host-2")).toBeUndefined();
    await store.clear("host-1");
    expect(await store.read("host-1")).toBeUndefined();
  });

  it("ignores malformed persisted data safely", async () => {
    const storage = memoryStorage();
    await storage.setItem("octant.mobile.host-update-requests.v1", "{bad-json");
    const store = createHostUpdateRequestStore(storage);
    expect(await store.read("host-1")).toBeUndefined();
  });
});

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("paired computer updates on a phone", () => {
  const snapshot = decodeHostUpdateManagementSnapshot({
    capabilities: {
      managementApiVersion: 1,
      minManagementApiVersion: 1,
      wireVersion: "1",
      minWireVersion: "1",
      maxWireVersion: "1",
      hostKind: "headless",
      owner: "self-managed",
      origin: "installer-script",
      canCheck: true,
      canSelfUpdate: true,
      canChangePolicy: true,
      canRollback: true,
      canRestart: true,
      canSchedule: true,
      supportedChannels: ["stable"],
    },
    status: { hostKind: "headless", state: "idle", fromVersion: "0.2.0" },
    policy: {
      schemaVersion: 1,
      mode: "manual",
      ring: "stable",
      cadenceHours: 24,
      updatedAt: "2026-12-18T12:00:00.000Z",
    },
    history: [],
    runningVersion: "0.2.0",
    availableVersion: "0.3.0",
    quarantinedVersions: [],
    workInFlightCount: 0,
    pendingApprovalCount: 0,
  });

  function phone() {
    const container = document.createElement("div");
    const root = createRoot(container);
    onTestFinished(() => {
      act(() => root.unmount());
    });
    const requestStore = createHostUpdateRequestStore(memoryStorage());
    const client: HostUpdateClient = {
      inspect: vi.fn(async () => snapshot),
      capabilities: vi.fn(async () => snapshot.capabilities),
      update: vi.fn(),
      setPolicy: vi.fn(),
      clearQuarantine: vi.fn(),
      rollback: vi.fn(),
    };
    const show = async (
      hostId: string,
      clientOverride: HostUpdateClient | undefined,
      props: Partial<HostUpdatesPanelProps> = {},
    ) => {
      await act(async () =>
        root.render(
          createElement(
            ThemeProvider,
            null,
            createElement(HostUpdatesPanel, {
              hostId,
              hostLabel: "Linux",
              connectionState: "ready",
              ...(clientOverride === undefined ? {} : { clientOverride }),
              requestStore,
              ...props,
            }),
          ),
        ),
      );
    };
    return { client, container, show };
  }

  it.each([
    [{ managementApiVersion: 3, minManagementApiVersion: 2 }, /update this.*client/i],
    [{ wireVersion: "2", minWireVersion: "2", maxWireVersion: "2" }, /update this.*client/i],
    [{ maxWireVersion: "unknown" }, /protocol/i],
    [{ managementApiVersion: 0, minManagementApiVersion: 0 }, /octant update/],
  ] as const)("removes a previous computer's controls for %j", async (versions, guidance) => {
    const { client, container, show } = phone();
    await show("first", client);
    expect(container.textContent).toContain("Update to 0.3.0");
    await show("second", {
      ...client,
      inspect: async () => ({
        ...snapshot,
        capabilities: { ...snapshot.capabilities, ...versions },
      }),
    });
    expect(container.textContent).toMatch(guidance);
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(client.update).not.toHaveBeenCalled();
  });

  it("shows the host command for a missing endpoint without sending an update", async () => {
    const { client, container, show } = phone();
    vi.mocked(client.inspect).mockRejectedValueOnce(new HostUpdateClientError("Missing", 405));
    await show("older", client);
    expect(container.textContent).toContain("octant update");
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(client.update).not.toHaveBeenCalled();
  });

  it.each(["different computer", "read only"] as const)(
    "does not inspect or update after an authority refusal (%s)",
    async (reason) => {
      const { client, container, show } = phone();
      await show("paired", client, {
        transport: {
          hostId: reason === "different computer" ? "other" : "paired",
          authenticatedFetch: vi.fn(),
        },
        readStanding: async () => ({ actsAsHostPerson: true, accessLevel: "read-only" }),
      });
      expect(container.textContent).toMatch(/verify|Full access/);
      expect(client.inspect).not.toHaveBeenCalled();
      expect(client.update).not.toHaveBeenCalled();
    },
  );

  it.each([401, 503])(
    "allows a fresh access check after a %i standing response",
    async (status) => {
      const { client, container, show } = phone();
      const authenticatedFetch = vi.fn(async () => new Response(null, { status }));
      await show("paired", client, { transport: { hostId: "paired", authenticatedFetch } });
      expect(container.textContent).not.toContain("Full access");
      const retry = container.querySelector<HTMLElement>('[aria-label="Check for updates"]');
      expect(retry).not.toBeNull();
      await act(async () => retry?.click());
      expect(authenticatedFetch).toHaveBeenCalledTimes(2);
      expect(client.inspect).not.toHaveBeenCalled();
      expect(client.update).not.toHaveBeenCalled();
    },
  );

  it("withdraws the offer and policy controls if confirmation finds a missing endpoint", async () => {
    const { client, container, show } = phone();
    await show("paired", client);
    vi.mocked(client.inspect).mockRejectedValueOnce(new HostUpdateClientError("Unavailable", 405));
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Update to 0.3.0"]')?.click(),
    );
    expect(container.textContent).toContain("octant update");
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(client.update).not.toHaveBeenCalled();
    expect(client.setPolicy).not.toHaveBeenCalled();
  });

  it("ignores a late policy response after switching to a refused computer", async () => {
    const { client, container, show } = phone();
    const saving = Promise.withResolvers<typeof snapshot>();
    vi.mocked(client.setPolicy).mockReturnValueOnce(saving.promise);
    await show("first", client);
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Automatic updates Notify"]')?.click(),
    );
    expect(client.setPolicy).toHaveBeenCalledOnce();
    await show("second", {
      ...client,
      inspect: async () => {
        throw new HostUpdateClientError("Revoked", 403);
      },
    });
    await act(async () => saving.resolve(snapshot));
    expect(container.textContent).toContain("permission");
    expect(container.textContent).not.toContain("Update to");
    expect(client.update).not.toHaveBeenCalled();
  });

  it("never restores an offer from a saved request after the host refuses an update", async () => {
    const { client, container, show } = phone();
    const requestStore = createHostUpdateRequestStore(memoryStorage());
    await requestStore.save({
      hostId: "paired",
      requestId: "11111111-1111-4111-8111-111111111111",
      targetVersion: "0.3.0",
      startedAt: "2026-12-18T12:00:00.000Z",
    });
    vi.mocked(client.inspect).mockResolvedValueOnce({
      ...snapshot,
      status: { ...snapshot.status, state: "refused", message: "Update refused." },
    });
    vi.mocked(client.update).mockResolvedValue(snapshot.status);
    await show("paired", client, { requestStore });
    expect(container.textContent).toContain("Update refused.");
    expect(container.textContent).not.toContain("Update to");
    expect(client.update).not.toHaveBeenCalled();
  });

  it("inspects a renewed session without a hub tick and never confirms an earlier session's offer", async () => {
    const { container, show } = phone();
    const state = { kind: "ready", hostId: "paired", displayName: "Linux" } as const;
    let session = { hostId: "paired" };
    const requests: string[] = [];
    const connection = {
      session: () => session,
      renewIfSpent: async () => undefined,
      authenticatedFetch: async (input: { readonly body?: string | Uint8Array }) => {
        requests.push(String(input.body));
        return Response.json(snapshot);
      },
    };
    const [transport] = createStableTransports()([
      {
        registration: state,
        bridge: { connection: () => connection, getState: () => state },
        state,
      },
    ]);
    if (!transport) throw new Error("Expected a paired transport");
    const readStanding = vi.fn(async () => ({
      actsAsHostPerson: true,
      accessLevel: "full" as const,
    }));
    session = { hostId: "paired" };
    await show("paired", undefined, { transport, readStanding });
    const update = container.querySelector<HTMLElement>('[aria-label="Update to 0.3.0"]');
    expect(update).not.toBeNull();
    session = { hostId: "paired" };
    await act(async () => update?.click());
    expect(container.textContent).not.toContain("Update to 0.3.0");
    expect(requests).toEqual([JSON.stringify({ action: "inspect" })]);
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Check for updates"]')?.click(),
    );
    expect(readStanding).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Update to 0.3.0");
    expect(requests).toEqual(Array(2).fill(JSON.stringify({ action: "inspect" })));
  });

  it("does not start a phone update when management support changes after review", async () => {
    const { client, container, show } = phone();
    await show("paired", client);
    vi.mocked(client.inspect).mockResolvedValueOnce({
      ...snapshot,
      capabilities: {
        ...snapshot.capabilities,
        minManagementApiVersion: 2,
        managementApiVersion: 2,
      },
    });
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Update to 0.3.0"]')?.click(),
    );
    expect(container.textContent).toMatch(/update this.*client/i);
    expect(client.update).not.toHaveBeenCalled();
  });

  it("lets the person inspect a new offer without starting the rejected update", async () => {
    const { client, container, show } = phone();
    await show("paired", client);
    vi.mocked(client.inspect)
      .mockResolvedValueOnce({ ...snapshot, quarantinedVersions: ["0.3.0"] })
      .mockResolvedValueOnce({ ...snapshot, availableVersion: "0.4.0" });
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Update to 0.3.0"]')?.click(),
    );
    expect(container.textContent).toContain("The update offer changed");
    expect(container.textContent).not.toContain("Update to 0.3.0");
    const retry = container.querySelector<HTMLElement>('[aria-label="Check for updates"]');
    expect(retry).not.toBeNull();
    await act(async () => retry?.click());
    expect(container.textContent).toContain("Update to 0.4.0");
    expect(container.textContent).not.toContain("The update offer changed");
    expect(client.update).not.toHaveBeenCalled();
  });

  it("withdraws the cached offer after a refused check", async () => {
    const { client, container, show } = phone();
    vi.mocked(client.update).mockResolvedValueOnce({
      ...snapshot.status,
      state: "refused",
      message: "Pinned.",
    });
    await show("host", client);
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Check for updates"]')?.click(),
    );
    expect(container.textContent).toContain("Pinned.");
    expect(container.textContent).not.toContain("Update to 0.3.0");
    expect(client.update).toHaveBeenCalledTimes(1);
  });
});
