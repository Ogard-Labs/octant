import { decodeUtcTimestamp } from "@octant/contracts";
import { readyPairedBridge, HOST_ID } from "./pairedComputerTestBridge.test-support";
import { createHostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import {
  createClientHostRegistry,
  createInMemoryClientHostRegistryStorage,
} from "@octant/client-runtime/host-federation-registry";
import { createHostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { LOCAL_HOST_ID, decodeHostId } from "@octant/contracts/host";
import { decodeProjectSummary } from "@octant/contracts/projects";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { ThreadPlacementSettings } from "./ThreadPlacementSettings";
import { PLACEMENT_INTERVAL_MS, PLACEMENT_KEY, readPlacementPreferences } from "./threadPlacement";
import {
  ThreadPlacementContext,
  usePlacementPreferences,
  useThreadPlacement,
} from "./useThreadPlacement";

const studio = decodeHostId(HOST_ID);
const local = decodeProjectSummary({
  id: "80000000-0000-4000-8000-000000000001",
  type: "code",
  name: "Notes",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 3,
  createdAt: "2026-10-27T10:00:00.000Z",
  updatedAt: "2026-10-27T10:00:00.000Z",
  binding: { canonicalRoot: "/repositories/notes" },
  bindingRevisionId: "80000000-0000-4000-8000-000000000002",
  codeAccessPersistence: "current-session",
});
const other = decodeProjectSummary({
  ...local,
  name: "Notes elsewhere",
  id: "80000000-0000-4000-8000-000000000003",
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.removeItem(PLACEMENT_KEY);
  localStorage.removeItem("octant.create.availability.v1");
});

it("learns availability locally from visible connection checks without making startup requests", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const pass = () => act(() => vi.advanceTimersByTimeAsync(PLACEMENT_INTERVAL_MS));
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({ registry, deviceKeyStore });
  const cache = createHostReadModelCache();
  const lifecycle = createHostFederationLifecycle({ registry, deviceKeyStore, transports, cache });
  const stack = { lifecycle, deviceKeyStore, registry, storage, transports, cache };
  const actions = { canReconnect: false, canRevoke: false, canRemove: false };
  const laptop = {
    hostId: LOCAL_HOST_ID,
    displayName: "Laptop",
    kind: "local",
    actions,
  } as const;
  const remote = {
    hostId: studio,
    displayName: "Studio",
    kind: "remote",
    actions,
  } as const;
  const list = vi.spyOn(lifecycle, "list").mockReturnValue([
    { ...laptop, health: "healthy", state: "ready" },
    { ...remote, health: "healthy", state: "ready" },
  ]);
  localStorage.setItem(
    PLACEMENT_KEY,
    JSON.stringify({
      enabled: true,
      computers: {},
      links: [{ hostId: studio, projectId: local.id, linkedProjectId: other.id }],
    }),
  );
  const resources = { read: vi.fn(async () => ({ status: "unavailable" as const })) };
  const transport = vi.spyOn(transports, "get");
  let projectHosts: ReadonlySet<string> | undefined;
  function Settings({ open = true }: { readonly open?: boolean }) {
    const preferences = usePlacementPreferences();
    projectHosts = preferences.projectHosts;
    const placement = useThreadPlacement(stack, resources, [local], [], preferences);
    if (!open) return null;
    return (
      <ThreadPlacementContext.Provider value={placement}>
        <ThreadPlacementSettings />
      </ThreadPlacementContext.Provider>
    );
  }
  const view = render(<Settings open={false} />);
  expect(projectHosts).toEqual(new Set([studio]));
  view.rerender(<Settings />);
  expect(projectHosts).toBeUndefined();
  view.rerender(<Settings open={false} />);
  expect(projectHosts).toEqual(new Set([studio]));
  view.rerender(<Settings />);
  expect(resources.read).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(screen.getByText(/this device can usually reach/)).toBeInTheDocument();
  expect(screen.queryByText(/100% recent availability/)).not.toBeInTheDocument();
  await pass();
  expect(resources.read).toHaveBeenCalledOnce();
  expect(screen.getAllByText(/100% recent availability/)).toHaveLength(2);
  list.mockReturnValue([
    { ...laptop, health: "unavailable", state: "unavailable" },
    { ...remote, health: "connecting", state: "connecting" },
  ]);
  await pass();
  expect(screen.getByText(/90% recent availability/)).toHaveTextContent(
    "Skipped while unavailable",
  );
  expect(screen.getByText(/100% recent availability/)).toBeInTheDocument();
  visibility.mockReturnValue("hidden");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await pass();
  view.unmount();
  render(<Settings />);
  expect(screen.getByText(/90% recent availability/)).toBeInTheDocument();
  expect(resources.read).toHaveBeenCalledOnce();
});

it("reads load only after linking Projects and stops using a computer when its session changes", async () => {
  const user = userEvent.setup();
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({ registry, deviceKeyStore });
  const cache = createHostReadModelCache();
  const lifecycle = createHostFederationLifecycle({ registry, deviceKeyStore, transports, cache });
  const stack = { lifecycle, deviceKeyStore, registry, storage, transports, cache };
  const actions = { canReconnect: false, canRevoke: false, canRemove: false };
  vi.spyOn(lifecycle, "list").mockReturnValue([
    {
      hostId: LOCAL_HOST_ID,
      displayName: "Laptop",
      kind: "local",
      health: "healthy",
      state: "ready",
      actions,
    },
    {
      hostId: studio,
      displayName: "Studio",
      kind: "remote",
      health: "healthy",
      state: "ready",
      actions,
    },
  ]);
  vi.spyOn(lifecycle, "mutationDecision").mockReturnValue({
    allowed: true,
    queued: false,
    reason: "ready",
  });
  const snapshot = {
    sampledAt: decodeUtcTimestamp(new Date().toISOString()),
    cores: 8,
    cpuPercent: 80,
    memory: { totalBytes: 16 * 2 ** 30, usedBytes: 10 * 2 ** 30 },
  };
  const localResources = { read: vi.fn(async () => ({ status: "ready" as const, snapshot })) };
  const sent: URL[] = [];
  const bridge = await readyPairedBridge(sent, {
    actsAsHostPerson: true,
    accessLevel: "full",
    handleProductRequest: ({ path }) =>
      path === "/api/host/resources" ? Response.json({ ...snapshot, cpuPercent: 5 }) : undefined,
  });
  const connection = bridge.connection();
  if (!connection) throw new Error("Missing paired session.");
  vi.spyOn(transports, "get").mockImplementation((id) =>
    String(id) === String(studio)
      ? {
          hostId: studio,
          kind: "remote",
          displayName: "Studio",
          bridge,
          state: { kind: "ready", hostId: studio, displayName: "Studio" },
        }
      : undefined,
  );
  vi.spyOn(transports, "remoteTransportFor").mockReturnValue({
    hostId: studio,
    authenticatedFetch: connection.authenticatedFetch,
  });
  let choose: ReturnType<typeof useThreadPlacement>["choose"] | undefined;
  function Settings() {
    const placement = useThreadPlacement(
      stack,
      localResources,
      [local],
      [{ hostId: studio, hostName: "Studio", bridge, project: other }],
      usePlacementPreferences(),
    );
    choose = placement.choose;
    return (
      <ThreadPlacementContext.Provider value={placement}>
        <ThreadPlacementSettings />
      </ThreadPlacementContext.Provider>
    );
  }
  render(<Settings />);
  const toggle = screen.getByRole("switch", { name: "Choose automatically" });
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  expect(localResources.read).not.toHaveBeenCalled();
  await chooseSelectFieldOption(
    user,
    screen.getByRole("combobox", { name: "Linked Project on Studio" }),
    "Notes elsewhere",
  );
  expect(readPlacementPreferences().links).toEqual([
    { hostId: studio, projectId: local.id, linkedProjectId: other.id },
  ]);
  if (local.type !== "code") throw new Error("Expected a Code Project.");
  await waitFor(() => expect(choose?.(local)?.target?.projectId).toBe(other.id));
  expect(sent.some((url) => url.pathname === "/api/host/resources")).toBe(true);
  bridge.disconnect();
  expect(choose?.(local)?.target?.projectId).toBe(local.id);
  expect(choose?.(local, undefined, false)?.target).toBeUndefined();
  expect(choose?.(local, studio)?.target).toBeUndefined();
  await user.click(toggle);
  expect(choose?.(local)).toBeUndefined();
});
