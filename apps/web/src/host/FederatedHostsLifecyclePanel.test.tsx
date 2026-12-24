import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_HOST_ID, decodeHostId } from "@octant/contracts/host";
import type {
  FederatedHostLifecycleSnapshot,
  HostFederationLifecycle,
} from "@octant/client-runtime/host-federation-lifecycle";
import { ListenerUnreachable } from "@octant/client-runtime/remote-listener-trust";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import {
  FederatedHostsLifecyclePanel,
  FederatedHostsLifecycleStrip,
} from "./FederatedHostsLifecyclePanel";

const LOCAL: FederatedHostLifecycleSnapshot = {
  hostId: LOCAL_HOST_ID,
  kind: "local",
  displayName: "This Mac",
  state: "ready",
  health: "healthy",
  actions: { canReconnect: false, canRevoke: false, canRemove: false },
};

const LAPTOP: FederatedHostLifecycleSnapshot = {
  hostId: decodeHostId("11111111-1111-4111-8111-111111111111"),
  kind: "remote",
  displayName: "Laptop",
  origin: "https://laptop.tailnet:8443",
  state: "unauthorized",
  health: "unauthorized",
  reasonCode: "expired",
  expiry: { expired: true },
  actions: { canReconnect: false, canRevoke: false, canRemove: true },
};

const OFFICE: FederatedHostLifecycleSnapshot = {
  hostId: decodeHostId("22222222-2222-4222-8222-222222222222"),
  kind: "remote",
  displayName: "Office",
  origin: "https://office.tailnet:8443",
  state: "stale",
  health: "stale",
  actions: { canReconnect: true, canRevoke: false, canRemove: true },
  replayCursor: "cursor-42",
};

function createLifecycle(
  initial: ReadonlyArray<FederatedHostLifecycleSnapshot>,
): HostFederationLifecycle & {
  readonly setSnapshots: (next: ReadonlyArray<FederatedHostLifecycleSnapshot>) => void;
} {
  let snapshots = [...initial];
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    setSnapshots(next) {
      snapshots = [...next];
      emit();
    },
    sync: vi.fn(async () => undefined),
    observeTransportChange: vi.fn(),
    list: () => snapshots,
    get: (hostId) => snapshots.find((entry) => entry.hostId === hostId),
    reconnect: vi.fn(async (hostId) => ({
      ok: true,
      hostId: hostId as typeof OFFICE.hostId,
      replayCursor: "cursor-42",
    })),
    revoke: vi.fn(async (hostId) => ({
      ok: true,
      hostId: hostId as typeof LAPTOP.hostId,
      localCredentialRemoved: true,
    })),
    removeLocal: vi.fn(async (hostId) => ({
      ok: true,
      hostId: hostId as typeof LAPTOP.hostId,
      localCredentialRemoved: true,
    })),
    mutationDecision: vi.fn(() => ({
      allowed: false,
      queued: false as const,
      reason: "Host is not ready.",
    })),
    toHostIdentities: () => [],
    toFederatedHostStates: () => [],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

describe("FederatedHostsLifecyclePanel", () => {
  it("renders per-host states with expiry guidance and isolated actions", async () => {
    const lifecycle = createLifecycle([LOCAL, LAPTOP, OFFICE]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);

    expect(
      await screen.findByRole("heading", { name: "Your computers and devices" }),
    ).toBeInTheDocument();
    expect(screen.getByText("This Mac")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.queryByText(/\blocal\b/)).toBeNull();
    expect(screen.getByText(/device credential expired/i)).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/laptop\.tailnet:8443/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => {
      expect(lifecycle.reconnect).toHaveBeenCalledWith(OFFICE.hostId);
    });
    expect(await screen.findByText("Reconnected Office.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("cursor-42");

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(lifecycle.removeLocal).toHaveBeenCalledWith(LAPTOP.hostId);
    });
    expect(await screen.findByText("Removed Laptop from this browser.")).toBeInTheDocument();
  });

  it("says what each computer is to this browser first, and never this computer's name twice", () => {
    const lifecycle = createLifecycle([{ ...LOCAL, displayName: "This computer" }, LAPTOP]);
    const { unmount } = render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);
    expect(screen.getByText("This computer").closest("li")).toHaveTextContent(
      /^This computerConnected/,
    );
    expect(screen.getByText(LAPTOP.displayName).closest("li")).toHaveTextContent(
      `${LAPTOP.displayName}Paired · ${String(LAPTOP.origin)}`,
    );
    unmount();
    render(<FederatedHostsLifecyclePanel lifecycle={createLifecycle([LOCAL])} />);
    expect(screen.getByText("This Mac").closest("li")).toHaveTextContent(
      "This MacThis computerConnected",
    );
  });

  it("shows revoke only when the snapshot allows it", async () => {
    const readyRemote: FederatedHostLifecycleSnapshot = {
      ...OFFICE,
      state: "ready",
      health: "healthy",
      actions: { canReconnect: false, canRevoke: true, canRemove: true },
    };
    const lifecycle = createLifecycle([LOCAL, readyRemote]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);
    const revoke = await screen.findByRole("button", { name: "Revoke…" });
    expect(revoke).toHaveAttribute("data-variant", "destructive");
    fireEvent.click(revoke);
    const dialog = screen.getByRole("dialog", { name: "Revoke access to Office?" });
    expect(dialog).toHaveTextContent(
      "This device loses access to Office immediately and must pair again to return.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(lifecycle.revoke).not.toHaveBeenCalled();

    fireEvent.click(revoke);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke access" }),
    );
    await waitFor(() => {
      expect(lifecycle.revoke).toHaveBeenCalledExactlyOnceWith(readyRemote.hostId);
    });
    expect(await screen.findByText("Revoked this device's access to Office.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(String(readyRemote.hostId));
  });

  it("keeps naming a computer in the result after its row is gone, and hides the name with the rest", async () => {
    const lifecycle = createLifecycle([
      LOCAL,
      { ...OFFICE, actions: { canReconnect: false, canRevoke: false, canRemove: true } },
    ]);
    const { rerender } = render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Remove computer" }),
    );
    expect(await screen.findByText("Removed Office from this browser.")).toBeInTheDocument();
    act(() => lifecycle.setSnapshots([LOCAL]));
    expect(screen.getByText("Removed Office from this browser.")).toBeInTheDocument();
    rerender(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <FederatedHostsLifecyclePanel lifecycle={lifecycle} />
      </SettingsDisplayMaskContext>,
    );
    expect(document.body.textContent).not.toMatch(/office/i);
    expect(document.body.textContent).not.toContain(String(OFFICE.hostId));
  });

  it("asks before Rotate key ends the key in use, in the words Settings uses for it", async () => {
    const lifecycle = {
      ...createLifecycle([
        {
          ...OFFICE,
          state: "ready",
          health: "healthy",
          actions: { ...OFFICE.actions, canRotateKey: true },
        },
      ]),
      rotateKey: vi.fn(async (hostId: string) => ({
        ok: true as const,
        hostId: hostId as typeof OFFICE.hostId,
      })),
    };
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);

    fireEvent.click(screen.getByRole("button", { name: "Rotate key…" }));
    const confirm = screen.getByRole("dialog", { name: "Rotate key for Office?" });
    expect(confirm).toHaveTextContent("stops working immediately and cannot be restored");
    expect(lifecycle.rotateKey).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "Rotate key" }));
    await waitFor(() => expect(lifecycle.rotateKey).toHaveBeenCalledWith(OFFICE.hostId));
  });

  it("asks before Remove deletes a key that still works, and clears a dead entry at once", async () => {
    const lifecycle = createLifecycle([LOCAL, LAPTOP, OFFICE]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);
    // The ellipsis says which of the two asks.
    const office = await screen.findByRole("button", { name: "Remove…" });
    const laptop = screen.getByRole("button", { name: "Remove" });

    fireEvent.click(office);
    const dialog = screen.getByRole("dialog", { name: "Remove Office?" });
    expect(dialog).toHaveTextContent(
      "This device forgets its key for Office and must pair again to return.",
    );
    expect(lifecycle.removeLocal).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove computer" }));
    await waitFor(() => {
      expect(lifecycle.removeLocal).toHaveBeenCalledExactlyOnceWith(OFFICE.hostId);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    fireEvent.click(laptop);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(lifecycle.removeLocal).toHaveBeenLastCalledWith(LAPTOP.hostId);
    });
  });

  it("asks about a masked computer by its row's label and still acts on that computer", async () => {
    const lifecycle = createLifecycle([
      LOCAL,
      { ...OFFICE, actions: { canReconnect: true, canRevoke: true, canRemove: true } },
    ]);
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <FederatedHostsLifecyclePanel lifecycle={lifecycle} />
      </SettingsDisplayMaskContext>,
    );
    expect(await screen.findByText("Computer 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Revoke…" }));
    const revoke = screen.getByRole("dialog", { name: "Revoke access to Computer 2?" });
    expect(document.body.textContent).not.toMatch(/office/i);
    fireEvent.click(within(revoke).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    const remove = screen.getByRole("dialog", { name: "Remove Computer 2?" });
    expect(document.body.textContent).not.toMatch(/office/i);
    fireEvent.click(within(remove).getByRole("button", { name: "Remove computer" }));
    await waitFor(() => {
      expect(lifecycle.removeLocal).toHaveBeenCalledExactlyOnceWith(OFFICE.hostId);
    });
  });

  it("offers reconnect guidance when a session ended but the device key remains", async () => {
    const recoverable: FederatedHostLifecycleSnapshot = {
      ...OFFICE,
      state: "unauthorized",
      health: "unauthorized",
      actions: { canReconnect: true, canRevoke: false, canRemove: true },
    };
    const lifecycle = createLifecycle([LOCAL, recoverable]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);
    expect(
      await screen.findByText(/Reconnect renews from this browser's device key/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  });

  it("a failed connection names the stage that stopped it, shows next steps and copies the report", async () => {
    const unreachable: FederatedHostLifecycleSnapshot = {
      ...OFFICE,
      state: "unavailable",
      health: "unavailable",
      reason: "Remote host is unavailable.",
      reasonCode: "offline",
      failedConnection: {
        error: new ListenerUnreachable("reach"),
        origin: "https://office.tailnet:8443",
      },
      actions: { canReconnect: true, canRevoke: false, canRemove: true },
    };
    const writeText = vi.fn(async (_value: string) => undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      render(<FederatedHostsLifecyclePanel lifecycle={createLifecycle([LOCAL, unreachable])} />);
      expect(await screen.findByText("Stopped at: Reaching the computer")).toBeVisible();
      expect(screen.getByText(/Octant is running on it/)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Copy connection report" }));
      expect(await screen.findByText("Report copied.")).toBeVisible();
      const report = writeText.mock.calls[0]?.[0] ?? "";
      expect(report).toContain("reach: failed (no-answer)");
      expect(report).not.toContain("office.tailnet");
    } finally {
      if (clipboard === undefined) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", clipboard);
    }
  });

  it("says which computers this window reaches through the hub and which it paired itself", async () => {
    const member: FederatedHostLifecycleSnapshot = {
      ...OFFICE,
      displayName: "Studio",
      through: "hub",
      state: "ready",
      health: "healthy",
    };
    const lifecycle = createLifecycle([LOCAL, member, LAPTOP]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);

    const studio = (await screen.findByText("Studio")).closest("[data-host-id]");
    const laptop = screen.getByText("Laptop").closest("[data-host-id]");
    expect(studio).toHaveTextContent("Through the hub");
    expect(laptop).not.toHaveTextContent("Through the hub");
  });

  it("labels the hub among the computers this window reaches through the hub", async () => {
    const member: FederatedHostLifecycleSnapshot = {
      ...OFFICE,
      displayName: "Studio",
      through: "hub",
      state: "ready",
      health: "healthy",
    };
    const hub: FederatedHostLifecycleSnapshot = {
      ...LAPTOP,
      hostId: decodeHostId("33333333-3333-4333-8333-333333333333"),
      displayName: "Mac mini",
      origin: "https://mac-mini.tailnet:8443",
      through: "hub",
      role: "hub",
    };
    const lifecycle = createLifecycle([LOCAL, member, hub]);
    render(<FederatedHostsLifecyclePanel lifecycle={lifecycle} />);

    const macMini = (await screen.findByText("Mac mini")).closest("[data-host-id]");
    const studio = screen.getByText("Studio").closest("[data-host-id]");
    expect(macMini).toHaveTextContent("mac-mini.tailnet:8443 · hub · Through the hub");
    expect(studio).not.toHaveTextContent("· hub ·");
  });
});

describe("FederatedHostsLifecycleStrip", () => {
  it("renders attention only for non-ready remote hosts", () => {
    const lifecycle = createLifecycle([LOCAL, LAPTOP, OFFICE]);
    render(<FederatedHostsLifecycleStrip lifecycle={lifecycle} />);
    expect(screen.getByLabelText("Connected computer attention")).toHaveTextContent(
      /Laptop: Not allowed · credential expired/,
    );
    expect(screen.getByLabelText("Connected computer attention")).not.toHaveTextContent(
      "(expired)",
    );
    expect(screen.getByLabelText("Connected computer attention")).toHaveTextContent(
      /Office: Out of date/,
    );
    expect(screen.getByLabelText("Connected computer attention")).not.toHaveTextContent("This Mac");
  });

  it("hides when every remote host is ready", () => {
    const lifecycle = createLifecycle([
      LOCAL,
      {
        ...OFFICE,
        state: "ready",
        health: "healthy",
        actions: { ...OFFICE.actions, canReconnect: false },
      },
    ]);
    const { container } = render(<FederatedHostsLifecycleStrip lifecycle={lifecycle} />);
    expect(container).toBeEmptyDOMElement();
  });
});
