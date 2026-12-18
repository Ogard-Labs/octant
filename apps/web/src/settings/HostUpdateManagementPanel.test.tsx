// @vitest-environment jsdom
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import type { HostUpdateManagementSnapshot } from "@octant/contracts/host-update";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostUpdateManagementPanel } from "./HostUpdateManagementPanel";

const NOW = "2026-12-18T12:00:00.000Z";
afterEach(cleanup);

function makeSnapshot(
  overrides: Partial<HostUpdateManagementSnapshot> = {},
): HostUpdateManagementSnapshot {
  return {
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
      supportedChannels: ["stable", "candidate", "preview"],
    },
    status: { hostKind: "headless", state: "idle", fromVersion: "0.2.0" },
    policy: {
      schemaVersion: 1,
      mode: "manual",
      ring: "stable",
      cadenceHours: 24,
      updatedAt: NOW as never,
    },
    history: [
      {
        requestId: "11111111-1111-4111-8111-111111111111" as never,
        actorKind: "local-user",
        fromVersion: "0.1.0",
        toVersion: "0.2.0",
        ring: "stable",
        outcome: "succeeded",
        step: "health-check",
        recordedAt: NOW as never,
      },
    ],
    runningVersion: "0.2.0",
    quarantinedVersions: [],
    rollbackCandidate: { version: "0.1.0", storeVersion: 2, compatible: true },
    workInFlightCount: 0,
    pendingApprovalCount: 0,
    ...overrides,
  };
}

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
});
