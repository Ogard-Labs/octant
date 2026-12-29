// @vitest-environment jsdom
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import type { HostUpdateManagementSnapshot } from "@octant/contracts/host-update";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { HostUpdateManagementPanel } from "./HostUpdateManagementPanel";
import { makeSnapshot } from "./hostUpdateManagement.test-support";

afterEach(cleanup);

function makeClient(snapshot: HostUpdateManagementSnapshot): HostUpdateClient {
  return {
    inspect: vi.fn(async () => snapshot),
    capabilities: vi.fn(async () => snapshot.capabilities),
    update: vi.fn(async (req) => ({
      hostKind: "headless" as const,
      state: req.action === "prepare" ? ("update-available" as const) : ("running" as const),
      fromVersion: "0.2.0",
      toVersion: "0.3.0",
    })),
    setPolicy: vi.fn(async (patch) => ({
      ...snapshot,
      policy: {
        ...snapshot.policy,
        ...(patch.mode === undefined ? {} : { mode: patch.mode }),
        ...(patch.ring === undefined ? {} : { ring: patch.ring }),
      },
    })),
    clearQuarantine: vi.fn(async () => ({ ...snapshot, quarantinedVersions: [] })),
    rollback: vi.fn(async () => ({
      hostKind: "headless" as const,
      state: "running" as const,
      fromVersion: "0.2.0",
      toVersion: "0.1.0",
    })),
  };
}

describe("HostUpdateManagementPanel", () => {
  it("says in one line that a computer has no updates set up, and draws no rows to set them", async () => {
    const base = makeSnapshot();
    const reason = "No installed Octant at /private/octant/current.";
    const client = makeClient(
      makeSnapshot({
        capabilities: {
          ...base.capabilities,
          owner: "none",
          canCheck: false,
          canSelfUpdate: false,
          canChangePolicy: false,
          canSchedule: false,
          skipReason: reason,
        },
      }),
    );
    const user = userEvent.setup();
    render(<HostUpdateManagementPanel client={client} hostId="here" />);

    expect(await screen.findByText("Updates are not set up on this computer.")).toBeVisible();
    expect(screen.queryByText(/managed by|idle|none/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check for updates" })).not.toBeInTheDocument();
    expect(screen.queryByText("Automatic updates")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The reason, with its path, is one press away.
    expect(screen.getByText(reason)).not.toBeVisible();
    await user.click(screen.getByLabelText(/^More about/));
    expect(screen.getByText(reason)).toBeVisible();
  });

  it("says a computer that can only look for versions does not install them, beside its button", async () => {
    const base = makeSnapshot();
    const client = makeClient(
      makeSnapshot({
        capabilities: { ...base.capabilities, owner: "none", canCheck: true, canSelfUpdate: false },
      }),
    );
    const view = render(<HostUpdateManagementPanel client={client} hostId="here" />);

    expect(
      await screen.findByText(
        "Check for new versions here, and install them on this computer yourself.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeEnabled();
    expect(screen.queryByText(/not set up/)).not.toBeInTheDocument();

    view.unmount();
    render(<HostUpdateManagementPanel client={client} hostLabel="Hawthorn" />);
    expect(await screen.findByText(/install them on that computer yourself\.$/)).toBeVisible();
  });

  it("masks host details across inspection, history and a refused update without changing requests", async () => {
    const base = makeSnapshot();
    const snapshot = makeSnapshot({
      availableVersion: "0.3.0",
      capabilities: { ...base.capabilities, skipReason: "Managed by Hawthorn." },
      rollbackCandidate: {
        version: "0.1.0",
        storeVersion: 1,
        compatible: false,
        reason: "Restore the backup on Willow.",
      },
      history: base.history.map((entry) => ({ ...entry, fromVersion: "person@example.test" })),
    });
    const client = makeClient(snapshot);
    const detail = "Hawthorn reported a failure on Willow at 192.0.2.77.";
    vi.mocked(client.update).mockResolvedValueOnce({
      state: "refused",
      hostKind: "headless",
      fromVersion: "0.2.0",
      message: detail,
    });
    const panel = (enabled: boolean) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        <HostUpdateManagementPanel client={client} hostId="private-host-id" hostLabel="Hawthorn" />
      </SettingsDisplayMaskContext.Provider>
    );
    const { container, rerender } = render(panel(true));
    const privateText = /private-host-id|Hawthorn|Willow|person@|192\.0\.2/;
    expect(container.innerHTML).not.toMatch(privateText);
    const apply = await screen.findByRole("button", { name: "Update to 0.3.0" });
    expect(
      screen.getByRole("group", { name: "Paired computer setting" }),
    ).toHaveAccessibleDescription(/Octant 0\.2\.0/);
    expect(container.innerHTML).not.toMatch(privateText);
    fireEvent.click(screen.getByText("Recent update history (1)"));
    expect(screen.getByRole("listitem")).toHaveTextContent("•••• → 0.2.0");
    fireEvent.click(apply);
    await screen.findByText("Could not start update.");
    expect(client.update).toHaveBeenCalledWith({
      action: "start",
      requestId: expect.any(String),
      expectedCurrentVersion: "0.2.0",
      targetVersion: "0.3.0",
      ring: "stable",
      drain: { kind: "wait", minutes: 10 },
    });
    expect(container.innerHTML).not.toMatch(privateText);
    rerender(panel(false));
    expect(screen.getByRole("group", { name: "Hawthorn setting" })).toBeVisible();
    expect(screen.getByText(detail)).toBeVisible();
    expect(screen.getByText("Managed by Hawthorn.")).toBeVisible();
    expect(screen.getByText("Restore the backup on Willow.")).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("person@example.test → 0.2.0");
    rerender(panel(true));
    expect(container.innerHTML).not.toMatch(privateText);
    expect(client.inspect).toHaveBeenCalledTimes(2);
    expect(client.update).toHaveBeenCalledOnce();
  });

  it("loads snapshot, saves policy changes, and triggers update and rollback", async () => {
    const user = userEvent.setup();
    const client = makeClient(makeSnapshot());
    render(<HostUpdateManagementPanel client={client} hostLabel="Ubuntu devbox" />);

    await waitFor(() => expect(screen.getByText(/Octant 0\.2\.0/)).toBeTruthy());
    await user.click(screen.getByRole("combobox", { name: "Automatic updates" }));
    await user.click(await screen.findByRole("option", { name: "Install when idle" }));
    await waitFor(() =>
      expect(client.setPolicy).toHaveBeenCalledWith({ mode: "install-when-idle" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Update to 0.3.0" })).toBeTruthy(),
    );
    const prepared = vi.mocked(client.update).mock.calls[0]?.[0];
    if (prepared?.action !== "prepare") throw new Error("Expected a prepared request");
    vi.mocked(client.inspect).mockResolvedValueOnce(
      makeSnapshot({
        status: {
          hostKind: "headless",
          state: "update-available",
          fromVersion: "0.2.0",
          toVersion: "0.3.0",
          requestId: prepared.requestId,
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Update to 0.3.0" }));
    await waitFor(() => expect(client.update).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "Switch back to 0.1.0" }));
    await waitFor(() => expect(client.rollback).toHaveBeenCalledTimes(1));
  });

  it("disables mutating controls for externally managed hosts and shows manual command for older hosts", async () => {
    const base = makeSnapshot();
    const extClient = makeClient(
      makeSnapshot({
        capabilities: {
          ...base.capabilities,
          owner: "package-manager",
          canSelfUpdate: false,
          canChangePolicy: false,
          canRollback: false,
          skipReason: "Managed by apt.",
        },
      }),
    );
    const view = render(<HostUpdateManagementPanel client={extClient} hostLabel="Apt box" />);
    await waitFor(() => expect(screen.getByText("Managed by apt.")).toBeTruthy());
    expect(
      screen.getByRole("combobox", { name: "Automatic updates" }).getAttribute("data-disabled") !==
        null ||
        (screen.getByRole("combobox", { name: "Automatic updates" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Switch back to 0.1.0" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    view.unmount();

    const oldClient = makeClient(base);
    vi.mocked(oldClient.inspect).mockRejectedValueOnce(new HostUpdateClientError("Not found", 404));
    render(<HostUpdateManagementPanel client={oldClient} hostLabel="Old box" />);
    await waitFor(() => expect(screen.getByText("octant update")).toBeTruthy());
  });

  it.each([
    [{ managementApiVersion: 3, minManagementApiVersion: 2 }, /update this.*client/i],
    [{ minWireVersion: "2", wireVersion: "2", maxWireVersion: "2" }, /update this.*client/i],
    [{ minWireVersion: "unknown" }, /protocol/i],
    [{ managementApiVersion: 0, minManagementApiVersion: 0 }, /octant update/i],
  ] as const)("discards the previous offer when a host reports %j", async (versions, guidance) => {
    const snapshot = makeSnapshot({ availableVersion: "0.3.0" });
    const first = makeClient(snapshot);
    const view = render(<HostUpdateManagementPanel client={first} hostLabel="First" />);
    await screen.findByRole("button", { name: "Update to 0.3.0" });
    const next = makeClient({
      ...snapshot,
      capabilities: { ...snapshot.capabilities, ...versions },
    });
    view.rerender(<HostUpdateManagementPanel client={next} hostLabel="Next" />);
    await waitFor(() => expect(view.container.textContent).toMatch(guidance));
    expect(
      screen.queryByRole("button", { name: /check for updates|update to|switch back/i }),
    ).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(next.update).not.toHaveBeenCalled();
  });

  it.each([
    [401, /Reconnect to the remote computer/],
    [403, /Full access.*pairing/],
  ] as const)("explains how to regain update access after HTTP %i", async (status, advice) => {
    const client = makeClient(makeSnapshot());
    vi.mocked(client.inspect).mockRejectedValueOnce(
      new HostUpdateClientError("Unavailable", status),
    );
    render(<HostUpdateManagementPanel client={client} hostLabel="Linux" />);
    await screen.findByText(advice);
    expect(client.update).not.toHaveBeenCalled();
  });

  it("does not confirm a cached downgrade as an update", async () => {
    const client = makeClient(makeSnapshot({ availableVersion: "0.1.0" }));
    render(<HostUpdateManagementPanel client={client} hostLabel="Linux" />);
    fireEvent.click(await screen.findByRole("button", { name: "Update to 0.1.0" }));
    await screen.findByText(/Only a newer release/);
    expect(client.update).not.toHaveBeenCalled();
  });

  it("refuses a cached offer if the selected release changed before confirmation", async () => {
    const client = makeClient(makeSnapshot({ availableVersion: "0.3.0" }));
    render(<HostUpdateManagementPanel client={client} hostLabel="Linux" />);
    const apply = await screen.findByRole("button", { name: "Update to 0.3.0" });
    vi.mocked(client.inspect).mockResolvedValueOnce(makeSnapshot({ availableVersion: "0.4.0" }));
    fireEvent.click(apply);
    await screen.findByText(/offer changed/);
    expect(client.update).not.toHaveBeenCalled();
  });

  it("withdraws a prepared offer when the follow-up inspection refuses access", async () => {
    const client = makeClient(makeSnapshot());
    render(<HostUpdateManagementPanel client={client} hostLabel="Linux" />);
    const check = await screen.findByRole("button", { name: "Check for updates" });
    const pending = Promise.withResolvers<HostUpdateManagementSnapshot>();
    vi.mocked(client.inspect).mockReturnValueOnce(pending.promise);
    fireEvent.click(check);
    await waitFor(() => expect(client.inspect).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: /Update to/ })).toBeNull();
    await act(async () => pending.reject(new HostUpdateClientError("Access revoked.", 403)));
    await screen.findByText(/Full access.*pairing/);
    expect(screen.queryByRole("button", { name: /check for updates|update to/i })).toBeNull();
    expect(client.update).toHaveBeenCalledOnce();
  });

  it("withdraws a cached offer when a check is refused", async () => {
    const client = makeClient(makeSnapshot({ availableVersion: "0.3.0" }));
    vi.mocked(client.update).mockResolvedValueOnce({
      hostKind: "headless",
      state: "refused",
      fromVersion: "0.2.0",
      message: "Update refused.",
    });
    render(<HostUpdateManagementPanel client={client} hostLabel="Linux" />);
    fireEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
    await screen.findByText("Update refused.");
    expect(screen.queryByRole("button", { name: "Update to 0.3.0" })).toBeNull();
    expect(client.update).toHaveBeenCalledTimes(1);
  });

  it("makes zero network calls when rendered with a read-only reason", () => {
    const client = makeClient(makeSnapshot());
    render(
      <HostUpdateManagementPanel
        client={client}
        hostLabel="Offline box"
        readOnlyReason="This computer is currently unavailable."
      />,
    );
    expect(client.inspect).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("polls preparing status with the same requestId until complete and stops on unmount", async () => {
    const client = makeClient(makeSnapshot());
    const calls: Array<{ readonly action: string; readonly requestId?: string }> = [];
    vi.mocked(client.update).mockImplementation(async (req) => {
      calls.push({
        action: req.action,
        ...("requestId" in req && req.requestId !== undefined
          ? { requestId: String(req.requestId) }
          : {}),
      });
      if (calls.length <= 2) {
        return { hostKind: "headless", state: "preparing", fromVersion: "0.2.0" };
      }
      return {
        hostKind: "headless",
        state: "update-available",
        fromVersion: "0.2.0",
        toVersion: "0.4.0",
      };
    });

    const view = render(
      <HostUpdateManagementPanel client={client} hostLabel="Poll box" pollIntervalMs={5} />,
    );
    await waitFor(() => expect(screen.getByText(/Octant 0\.2\.0/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Update to 0.4.0" })).toBeTruthy(),
    );
    expect(calls.map((c) => c.action)).toEqual(["prepare", "status", "status"]);
    expect(new Set(calls.map((c) => c.requestId)).size).toBe(1);
    view.unmount();

    const slowClient = makeClient(makeSnapshot());
    vi.mocked(slowClient.update).mockResolvedValue({
      hostKind: "headless",
      state: "preparing",
      fromVersion: "0.2.0",
    });
    const slowView = render(
      <HostUpdateManagementPanel client={slowClient} hostLabel="Slow box" pollIntervalMs={50} />,
    );
    await waitFor(() => expect(screen.getByText(/Octant 0\.2\.0/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(slowClient.update).toHaveBeenCalledTimes(1));
    slowView.unmount();
    await new Promise((r) => setTimeout(r, 120));
    expect(slowClient.update).toHaveBeenCalledTimes(1);
  });

  it("clears busy state and aborts polling when switching hosts without remounting", async () => {
    const clientA = makeClient(makeSnapshot({ runningVersion: "0.2.0" }));
    vi.mocked(clientA.update).mockResolvedValue({
      hostKind: "headless",
      state: "preparing",
      fromVersion: "0.2.0",
    });
    const clientB = makeClient(makeSnapshot({ runningVersion: "0.5.0" }));

    const view = render(
      <HostUpdateManagementPanel
        client={clientA}
        hostId="host-a"
        hostLabel="Host A"
        pollIntervalMs={50}
      />,
    );
    await waitFor(() => expect(screen.getByText(/Octant 0\.2\.0/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(clientA.update).toHaveBeenCalledTimes(1));

    view.rerender(
      <HostUpdateManagementPanel
        client={clientB}
        hostId="host-b"
        hostLabel="Host B"
        pollIntervalMs={50}
      />,
    );
    await waitFor(() => expect(screen.getByText(/Octant 0\.5\.0/)).toBeTruthy());
    expect(
      (screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    await new Promise((r) => setTimeout(r, 120));
    expect(clientA.update).toHaveBeenCalledTimes(1);
  });
});
