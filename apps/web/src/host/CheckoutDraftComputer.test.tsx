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
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  AddRepositoryToComputerContext,
  CheckoutDraftComputerContext,
  type OpenRepositoryBootstrap,
} from "../projects/addRepositoryToComputerContext";
import { DraftThreadWorkspace } from "../shell/DraftThreadWorkspace";
import { readyPairedBridge, HOST_ID } from "./pairedComputerTestBridge.test-support";
import { HostFederationStackContext } from "./useHostFederationLifecycle";

const studio = decodeHostId(HOST_ID);
const repo = { host: "github.com", owner: "Example", repository: "Notes" };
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
  connectedRepository: repo,
});
const other = decodeProjectSummary({
  ...local,
  name: "Notebook",
  id: "80000000-0000-4000-8000-000000000003",
  connectedRepository: { ...repo, repository: "notes" },
});
afterEach(cleanup);

async function openComputers(
  state: "local" | "offline" | "ready" | "restricted" | "failed",
  active = [other],
) {
  const user = userEvent.setup();
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({ registry, deviceKeyStore });
  const cache = createHostReadModelCache();
  const lifecycle = createHostFederationLifecycle({ registry, deviceKeyStore, transports, cache });
  const stack = { lifecycle, deviceKeyStore, registry, storage, transports, cache };
  const actions = { canReconnect: state === "offline", canRevoke: false, canRemove: false };
  const remote = { hostId: studio, displayName: "Studio", kind: "remote", actions } as const;
  vi.spyOn(lifecycle, "list").mockReturnValue([
    {
      hostId: LOCAL_HOST_ID,
      displayName: "Laptop",
      kind: "local",
      actions,
      state: "ready",
      health: "healthy",
    },
    ...(state === "local"
      ? []
      : state === "offline"
        ? [{ ...remote, state: "unavailable", health: "unavailable" } as const]
        : [{ ...remote, state: "ready", health: "healthy" } as const]),
  ]);
  vi.spyOn(lifecycle, "mutationDecision").mockReturnValue({
    allowed: true,
    queued: false,
    reason: "ready",
  });
  const reconnect = vi
    .spyOn(lifecycle, "reconnect")
    .mockResolvedValue({ ok: true, hostId: studio });
  const bridge = await readyPairedBridge([], {
    actsAsHostPerson: state !== "restricted",
    accessLevel: "full",
    handleProductRequest: ({ path }) =>
      path === "/api/projects/bootstrap" && state !== "failed"
        ? Response.json({
            active,
            archived: [],
            memory: [],
            availability: active.map((p) => ({
              projectId: p.id,
              status: "available",
              observedAt: p.createdAt,
            })),
          })
        : undefined,
  });
  vi.spyOn(transports, "get").mockReturnValue({
    hostId: studio,
    kind: "remote",
    displayName: "Studio",
    bridge,
    state: { kind: "ready", hostId: studio, displayName: "Studio" },
  });
  const select = vi.fn();
  const clone = vi.fn<OpenRepositoryBootstrap>();
  const pairing = {
    pairWithPairingCode: vi.fn(),
    listPairedComputers: vi.fn(),
    forgetPairedComputer: vi.fn(),
    settlePairedComputer: vi.fn(),
    requestPairedComputer: vi.fn(),
  };
  render(
    <HostFederationStackContext.Provider value={stack}>
      <CheckoutDraftComputerContext.Provider value={{ select, pairing }}>
        <AddRepositoryToComputerContext.Provider value={clone}>
          <DraftThreadWorkspace
            mode="code"
            projects={[local]}
            projectId={local.id}
            providerGroups={[]}
            onSelectProvider={vi.fn()}
            onCreateThread={vi.fn()}
            onCancel={vi.fn()}
            hosts={(
              [
                {
                  hostId: LOCAL_HOST_ID,
                  displayName: "Laptop",
                  health: "healthy",
                  capabilities: ["code"],
                },
                {
                  hostId: studio,
                  displayName: "Studio",
                  health: "healthy",
                  capabilities: ["code"],
                },
              ] as const
            ).slice(0, state === "local" ? 1 : 2)}
            selectedHostId={LOCAL_HOST_ID}
          />
        </AddRepositoryToComputerContext.Provider>
      </CheckoutDraftComputerContext.Provider>
    </HostFederationStackContext.Provider>,
  );
  if (state === "local") {
    // One computer is no choice, so the strip does not name it.
    await user.click(
      await screen.findByRole(
        "button",
        { name: "Add attachment or thread action" },
        { timeout: 5000 },
      ),
    );
  } else {
    await user.click(
      await screen.findByRole("button", { name: /Run on Laptop/ }, { timeout: 5000 }),
    );
  }
  return { user, select, clone, reconnect, bridge };
}

it("offers pairing from the plus menu on the first computer and returns to the draft on cancel", async () => {
  const { user, select } = await openComputers("local");
  expect(screen.queryByRole("button", { name: /Run on Laptop/ })).toBeNull();
  await user.click(await screen.findByRole("menuitem", { name: /Pair another computer/ }));
  await screen.findByRole("textbox", { name: "Pairing code" }, { timeout: 5000 });
  await user.keyboard("{Escape}");
  expect(select).not.toHaveBeenCalled();
  expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
});
it("switches to a verified remote Project even when its display name differs", async () => {
  const { user, select, clone } = await openComputers("ready");
  await user.click(await screen.findByRole("menuitem", { name: /Studio.*Notebook/ }));
  expect(select).toHaveBeenCalledWith(studio, other.id);
  expect(clone).not.toHaveBeenCalled();
});
it("asks to clone on the chosen computer when a same-name Project points to another forge", async () => {
  const { user, select, clone } = await openComputers("ready", [
    decodeProjectSummary({
      ...other,
      name: local.name,
      connectedRepository: { ...repo, host: "git.example.com" },
    }),
  ]);
  await user.click(await screen.findByRole("menuitem", { name: /Studio.*Clone here/ }));
  expect(select).not.toHaveBeenCalled();
  const target = clone.mock.calls[0]?.[0];
  if (typeof target !== "object") throw Error("Missing clone choice");
  expect(target).toMatchObject({ projectId: local.id, destinationHostId: studio });
  target.onAdded?.(other.id);
  expect(select).toHaveBeenCalledWith(studio, other.id);
});
it("lets the person choose a folder when two active checkouts match", async () => {
  const second = decodeProjectSummary({
    ...other,
    id: "80000000-0000-4000-8000-000000000004",
    binding: { canonicalRoot: "/dev/other-notes" },
  });
  const { user, select, clone } = await openComputers("ready", [other, second]);
  const row = await screen.findByRole("menuitem", { name: /Studio.*other-notes/ });
  expect(screen.getByRole("menuitem", { name: /Studio.*repositories/ })).toBeVisible();
  expect(select).not.toHaveBeenCalled();
  await user.click(row);
  expect(select).toHaveBeenCalledWith(studio, second.id);
  expect(clone).not.toHaveBeenCalled();
});
it("reconnects without redirecting the draft", async () => {
  const { user, select, reconnect } = await openComputers("offline");
  await user.click(await screen.findByRole("menuitem", { name: /Studio.*Reconnect/ }));
  expect(reconnect).toHaveBeenCalledWith(studio);
  expect(select).not.toHaveBeenCalled();
});
it.each(["restricted", "failed"] as const)(
  "does not treat a %s Project read as a missing repository",
  async (state) => {
    await openComputers(state);
    await screen.findByRole("menuitem", {
      name: state === "restricted" ? /Studio.*access/i : /Studio.*Try again/i,
    });
    expect(screen.queryByText(/Clone here/)).toBeNull();
  },
);
