import {
  OCTANT_UPDATE_CHECK_DISCLOSURE,
  OCTANT_UPDATE_CHECK_INFERENCE,
} from "@octant/contracts/app-updates";
import { decodeHostId, type UtcTimestamp } from "@octant/contracts";
import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppUpdateSettings } from "./AppUpdateSettings";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { resetWhatsNewAcknowledgement } from "./whatsNewAcknowledgement";
import type { AppUpdateChannel } from "@octant/contracts/shell";
import type { AppUpdateState, OctantHostBridge } from "../shell/hostBridge";

const ready: AppUpdateState = {
  status: "ready",
  currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
  automaticChecks: true,
  ring: "stable",
};

function offeredRelease(notes: string): NonNullable<AppUpdateState["available"]> {
  return {
    product: "octant",
    version: "0.2.0" as AppUpdateState["currentVersion"],
    platform: "darwin",
    arch: "arm64",
    ring: "stable",
    url: "https://updates.example.test/Octant.zip",
    sha256: "a".repeat(64),
    releasedAt: "2026-08-19T09:00:00.000Z" as UtcTimestamp,
    notes,
  };
}

function bridge(overrides: Partial<OctantHostBridge> = {}): OctantHostBridge {
  return {
    checkForAppUpdate: vi.fn(async () => ready),
    downloadAppUpdate: vi.fn(async () => ready),
    installAppUpdate: vi.fn(async () => ({ kind: "installing" }) as const),
    setAutomaticAppUpdateChecks: vi.fn(async () => ready),
    setAppUpdateRing: vi.fn(async () => ready),
    readBundledWhatsNew: vi.fn(async () => ({
      kind: "notes" as const,
      version: "0.1.0",
      text: "The dock keeps pins.",
      showAfterApply: false,
    })),
    acknowledgeWhatsNew: vi.fn(async () => undefined),
    // The host pushes state; without an emission the surface is correctly idle.
    subscribeAppUpdateState: vi.fn((listener: (state: AppUpdateState) => void) => {
      listener(ready);
      return () => undefined;
    }),
    clearProviderCredential: vi.fn(),
    listProviderApiKeys: vi.fn(),
    addProviderApiKey: vi.fn(),
    renameProviderApiKey: vi.fn(),
    replaceProviderApiKey: vi.fn(),
    removeProviderApiKey: vi.fn(),
    setActiveProviderApiKey: vi.fn(),
    moveProviderApiKey: vi.fn(),
    close: vi.fn(),
    maximizeOrRestore: vi.fn(),
    minimize: vi.fn(),
    ...overrides,
  } as unknown as OctantHostBridge;
}

function view(
  overrides: Partial<OctantHostBridge> = {},
  automaticChecks = true,
  updateChannel?: AppUpdateChannel,
) {
  const onAutomaticChecksChange = vi.fn();
  const onUpdateChannelChange = vi.fn();
  const host = bridge(overrides);
  render(
    <AppUpdateSettings
      automaticChecks={automaticChecks}
      hostBridge={host}
      onAutomaticChecksChange={onAutomaticChecksChange}
      onUpdateChannelChange={onUpdateChannelChange}
      updateChannel={updateChannel}
    />,
  );
  return { host, onAutomaticChecksChange, onUpdateChannelChange };
}

describe("AppUpdateSettings", () => {
  beforeEach(resetWhatsNewAcknowledgement);

  it("directs a worktree preview to the bundled UI for updates instead of offering fleet actions", () => {
    const host = bridge({ worktreeFrontendReady: vi.fn() });
    render(
      <AppUpdateSettings
        automaticChecks
        hostBridge={host}
        fleetUpdate={{ localDisplayName: "Nightly" }}
        onAutomaticChecksChange={vi.fn()}
        onUpdateChannelChange={vi.fn()}
      />,
    );
    expect(screen.getByText(/Restore Bundled UI/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /update/i })).toBeNull();
    expect(host.subscribeAppUpdateState).not.toHaveBeenCalled();
  });

  it("selects the original paired host and keeps its accessible label on a read-only row", async () => {
    const user = userEvent.setup();
    const hostId = decodeHostId("azalea-private-id");
    const get = vi.fn().mockReturnValue({ bridge: { connection: () => undefined } });
    const remoteTransportFor = vi.fn();
    const settings = (
      <AppUpdateSettings
        automaticChecks={false}
        onAutomaticChecksChange={vi.fn()}
        onUpdateChannelChange={vi.fn()}
        fleetUpdate={{
          localDisplayName: "Local",
          hostFederationTransports: { get, remoteTransportFor },
          hostFederationLifecycle: {
            list: () => [
              {
                hostId,
                displayName: "Azalea",
                kind: "remote",
                state: "unavailable",
                health: "unavailable",
                actions: { canReconnect: true, canRevoke: false, canRemove: true },
              },
            ],
          },
        }}
      />
    );
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        {settings}
      </SettingsDisplayMaskContext.Provider>
    );
    const { rerender } = render(view(true));
    await user.click(screen.getByText("Paired computers (1)"));
    await user.click(screen.getByRole("combobox", { name: "Paired computer for updates" }));
    await user.click(await screen.findByRole("option", { name: "Computer 1 (unavailable)" }));
    expect(get).toHaveBeenCalledWith(hostId);
    const row = screen.getByRole("group", { name: "Computer 1 setting" });
    expect(within(row).getByRole("button", { name: "Check for updates" })).toBeDisabled();
    expect(document.body.innerHTML).not.toMatch(/azalea/i);
    rerender(view(false));
    expect(row).toHaveAccessibleName("Azalea setting");
    rerender(view(true));
    expect(document.body.innerHTML).not.toMatch(/azalea/i);
    expect(remoteTransportFor).not.toHaveBeenCalled();
  });

  it("masks a paired desktop's update error without repeating the check", async () => {
    const message = "Cedar could not reach updates.example.test";
    const checkForAppUpdate = vi.fn().mockRejectedValue(new Error(message));
    const client = bridge({ checkForAppUpdate });
    const settings = (enabled: boolean) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        <AppUpdateSettings pairedClient={client} />
      </SettingsDisplayMaskContext.Provider>
    );
    const { rerender } = render(settings(true));
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent(/Cedar|example\.test/);
    rerender(settings(false));
    expect(alert).toHaveTextContent(message);
    expect(checkForAppUpdate).toHaveBeenCalledOnce();
  });

  it("keeps the selected computer's number through reordering and fleet review", async () => {
    const user = userEvent.setup();
    const first = {
      hostId: decodeHostId("70000000-0000-4000-8000-000000000011"),
      kind: "remote",
      displayName: "Orchid",
      state: "incompatible",
      health: "incompatible",
      reason: "Orchid at 192.0.2.13 needs attention.",
      actions: { canReconnect: true, canRevoke: false, canRemove: true },
    } as const;
    const second = {
      ...first,
      hostId: decodeHostId("70000000-0000-4000-8000-000000000012"),
      displayName: "Juniper",
      reason: "Juniper is unreachable for operator@example.test.",
    };
    const settings = (enabled: boolean, reversed = false) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        <AppUpdateSettings
          automaticChecks={false}
          onAutomaticChecksChange={vi.fn()}
          onUpdateChannelChange={vi.fn()}
          fleetUpdate={{
            localDisplayName: "Cedar",
            hostFederationLifecycle: { list: () => (reversed ? [second, first] : [first, second]) },
          }}
        />
      </SettingsDisplayMaskContext.Provider>
    );
    const { rerender } = render(settings(true));
    await user.click(screen.getByText("Paired computers (2)"));
    const picker = screen.getByRole("combobox", { name: "Paired computer for updates" });
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Computer 1 (incompatible)" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/Orchid|Juniper/);
    await user.click(screen.getByRole("option", { name: "Computer 2 (incompatible)" }));
    rerender(settings(true, true));
    expect(picker).toHaveTextContent("Computer 2 (incompatible)");
    expect(document.body.innerHTML).not.toContain(second.hostId);
    await user.click(screen.getByRole("button", { name: "Update all computers…" }));
    const computers = await screen.findByRole("list", { name: "Connected computers" });
    const rows = within(computers).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Computer 2");
    expect(rows[1]).toHaveTextContent("Computer 1");
    expect(document.body.innerHTML).not.toMatch(/Orchid|Juniper|Cedar|192\.0\.2|operator@/);
    rerender(settings(false, true));
    expect(picker).toHaveTextContent("Juniper (incompatible)");
    expect(rows[0]).toHaveTextContent(second.reason);
    expect(rows[1]).toHaveTextContent(first.reason);
    expect(screen.getAllByText(second.reason)).toHaveLength(2);
  });

  it("shows the refused connection’s guidance without an authenticated update client", async () => {
    const user = userEvent.setup();
    const reason = "Update this Octant client first.";
    render(
      <AppUpdateSettings
        automaticChecks={false}
        onAutomaticChecksChange={vi.fn()}
        onUpdateChannelChange={vi.fn()}
        fleetUpdate={{
          localDisplayName: "Browser",
          hostFederationLifecycle: {
            list: () => [
              {
                hostId: decodeHostId("70000000-0000-4000-8000-000000000011"),
                kind: "remote",
                displayName: "Linux",
                state: "incompatible",
                health: "incompatible",
                reason,
                actions: { canReconnect: true, canRevoke: false, canRemove: true },
              },
            ],
          },
        }}
      />,
    );
    await user.click(screen.getByText("Paired computers (1)"));
    await user.click(screen.getByRole("combobox", { name: "Paired computer for updates" }));
    await user.click(await screen.findByRole("option", { name: "Linux (incompatible)" }));
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check for updates" })).toBeNull();
  });

  it("updates the paired desktop itself with every computer offline", async () => {
    const client = bridge();
    render(<AppUpdateSettings pairedClient={client} />);
    expect(screen.getByText(/Octant 0\.1\.0/)).toBeVisible();
    expect(screen.queryByText("Nightly")).toBeNull();
    expect(screen.queryByText(/Update all computers/)).toBeNull();
    const automatic = screen.getByRole("switch", { name: "Check for updates automatically" });
    expect(automatic).toBeChecked();
    fireEvent.click(automatic);
    expect(client.setAutomaticAppUpdateChecks).toHaveBeenCalledWith(false);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Check for updates" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(client.checkForAppUpdate).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Relaunch to update" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Relaunch to update" }));
    await waitFor(() => expect(client.installAppUpdate).toHaveBeenCalledTimes(1));
  });

  it("keeps Nightly update preferences local and shows Nightly no ring switch", () => {
    const local: AppUpdateState = {
      ...ready,
      automaticChecks: false,
      ring: "preview",
      allowedRings: ["preview"],
    };
    const f = view({
      appUpdatePreferenceScope: "local",
      subscribeAppUpdateState: (listener) => {
        listener(local);
        return () => {};
      },
    });
    expect(
      screen
        .getByRole("switch", { name: "Check for updates automatically" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.queryByRole("group", { name: "Update channel" })).toBeNull();
    for (const name of ["What's new", "Check for updates"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.getByText("What a check sends")).toBeTruthy();
    expect(screen.getByText(/· A new build every night$/)).toBeTruthy();
    expect(screen.queryByText("Install Octant Nightly")).toBeNull();
    for (const name of ["Stable", "Preview", "Nightly"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(f.host.setAppUpdateRing).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Check for updates automatically" }));
    expect(f.host.setAutomaticAppUpdateChecks).toHaveBeenCalledWith(true);
    expect(f.onAutomaticChecksChange).not.toHaveBeenCalled();
  });

  it("lets Octant choose Stable, Preview or Nightly and never follows the preview ring", () => {
    const octant: AppUpdateState = {
      ...ready,
      ring: "stable",
      allowedRings: ["stable", "candidate"],
    };
    const f = view({
      subscribeAppUpdateState: (listener) => {
        listener(octant);
        return () => {};
      },
    });
    const rings = screen.getByRole("group", { name: "Update channel" });
    expect(within(rings).getByRole("button", { name: "Stable" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      within(rings)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Stable", "Preview", "Nightly"]);
    fireEvent.click(within(rings).getByRole("button", { name: "Preview" }));
    expect(f.onUpdateChannelChange).toHaveBeenCalledWith("preview", "candidate");
    expect(f.host.setAppUpdateRing).toHaveBeenCalledWith("candidate");
    fireEvent.click(within(rings).getByRole("button", { name: "Nightly" }));
    expect(f.onUpdateChannelChange).toHaveBeenLastCalledWith("nightly", "candidate");
    expect(f.host.setAppUpdateRing).toHaveBeenLastCalledWith("candidate");
    expect(f.host.setAppUpdateRing).not.toHaveBeenCalledWith("preview");
  });

  it("offers no ring switch until the host has said which rings this app follows", () => {
    const f = view({ subscribeAppUpdateState: () => () => {} });
    expect(screen.queryByRole("group", { name: "Update channel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nightly" })).toBeNull();
    expect(f.host.setAppUpdateRing).not.toHaveBeenCalled();
  });

  it("says what an update check sends, beside the switch that turns it off", () => {
    // The person deciding whether to leave checks on is the person who should
    // be able to read what those checks disclose.
    view();

    for (const item of OCTANT_UPDATE_CHECK_DISCLOSURE) {
      expect(screen.getByText(item)).toBeTruthy();
    }
    expect(screen.getByText(/no account, no Project, no thread, no usage/)).toBeTruthy();
  });

  it("says what the update service can work out, not only what is sent", () => {
    // A field list alone reads as reassurance; the inference is the part
    // somebody weighing the switch actually needs.
    view();

    for (const item of OCTANT_UPDATE_CHECK_INFERENCE) {
      expect(screen.getByText(item)).toBeTruthy();
    }
  });

  it("keeps a manual check available when automatic checking is off", () => {
    // Off means Octant stops asking on its own, not that the person loses the
    // ability to ask.
    view({}, false);

    expect(screen.getByRole("button", { name: "Check for updates" })).toBeTruthy();
    expect(
      screen
        .getByRole("switch", { name: "Check for updates automatically" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("turns automatic checking off in the host as well as the settings", async () => {
    // Off has to mean no request leaves the machine, so the host is told too
    // rather than the preference only being remembered.
    const { host, onAutomaticChecksChange } = view();

    fireEvent.click(screen.getByRole("switch", { name: "Check for updates automatically" }));

    expect(onAutomaticChecksChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(host.setAutomaticAppUpdateChecks).toHaveBeenCalledWith(false));
  });

  it("offers to relaunch once an update is staged, and never applies one on its own", async () => {
    const { host } = view();

    const relaunch = await screen.findByRole("button", { name: "Relaunch to update" });
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "neutral");
    expect(host.installAppUpdate).not.toHaveBeenCalled();

    fireEvent.click(relaunch);

    await waitFor(() => expect(host.installAppUpdate).toHaveBeenCalledOnce());
  });

  it("says how many agents are working rather than relaunching under live work", async () => {
    const { host } = view({
      installAppUpdate: vi.fn(async () => ({
        kind: "wait",
        activeAgentCount: 2,
        activityUnconfirmed: false,
      })),
    } as Partial<OctantHostBridge>);

    fireEvent.click(await screen.findByRole("button", { name: "Relaunch to update" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-tone", "warning");
    expect(alert).toHaveTextContent(
      "Octant will not relaunch while 2 agents are still working. Let the work finish or checkpoint it, then relaunch.",
    );
    expect(host.installAppUpdate).toHaveBeenCalledOnce();
  });

  it("says when Octant could not check what is running instead of blaming a waiting thread", async () => {
    const { host } = view({
      installAppUpdate: vi.fn(async () => ({
        kind: "wait",
        activeAgentCount: 0,
        activityUnconfirmed: true,
      })),
    } as Partial<OctantHostBridge>);

    fireEvent.click(await screen.findByRole("button", { name: "Relaunch to update" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-tone", "warning");
    expect(alert).toHaveTextContent(
      "Octant could not check what is running, so it did not relaunch. Try again in a moment.",
    );
    expect(alert).not.toHaveTextContent(/thread is waiting on you/i);
    expect(host.installAppUpdate).toHaveBeenCalledOnce();
  });

  it("shows what the host refused rather than leaving the button spinning", async () => {
    // A misconfigured endpoint is refused by the host, and the person who has
    // to fix it needs to read why.
    view({
      checkForAppUpdate: vi.fn(async () => {
        throw new Error("OCTANT_UPDATE_FEED_URL must be an https URL");
      }),
    } as Partial<OctantHostBridge>);

    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-tone", "danger");
    expect(alert).toHaveTextContent(/must be an https URL/);
    expect(screen.getByRole("button", { name: "Check for updates" }).hasAttribute("disabled")).toBe(
      false,
    );
  });

  it("says plainly that a non-desktop client does not update itself", () => {
    const readBundledWhatsNew = vi.fn();
    render(
      <AppUpdateSettings
        automaticChecks
        hostBridge={{ close: vi.fn(), readBundledWhatsNew } as unknown as OctantHostBridge}
        onAutomaticChecksChange={vi.fn()}
        onUpdateChannelChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/not the desktop app, so it does not update itself/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "What's new" })).toBeNull();
    expect(readBundledWhatsNew).not.toHaveBeenCalled();
  });

  it("opens bundled notes from What's new without checking the feed", async () => {
    const { host } = view();

    fireEvent.click(screen.getByRole("button", { name: "What's new" }));

    // The notes' first line is the release's name, under the title with the version.
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "What's new" })).toHaveAccessibleDescription(
        "Octant 0.1.0 · The dock keeps pins.",
      ),
    );
    expect(host.readBundledWhatsNew).toHaveBeenCalledOnce();
    expect(host.checkForAppUpdate).not.toHaveBeenCalled();
    await waitFor(() => expect(host.acknowledgeWhatsNew).toHaveBeenCalledOnce());
  });

  it("reflows bundled notes wrapped at a fixed column into whole paragraphs", async () => {
    view({
      readBundledWhatsNew: vi.fn(async () => ({
        kind: "notes" as const,
        version: "0.1.0",
        text: "Signed updates\n\nUpdates are signed,\nand verified.\n\n- First change,\n  wrapped too\n- Second change",
        showAfterApply: false as const,
      })),
    });

    fireEvent.click(screen.getByRole("button", { name: "What's new" }));

    expect(await screen.findByText("Updates are signed, and verified.")).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: "What's new" });
    expect(dialog).toHaveAccessibleDescription("Octant 0.1.0 · Signed updates");
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["First change, wrapped too", "Second change"]);
  });

  it("shows an empty state when the bundled document is missing", async () => {
    view({
      readBundledWhatsNew: vi.fn(async () => ({
        kind: "empty" as const,
        version: "0.1.0",
        showAfterApply: false as const,
      })),
    });

    fireEvent.click(screen.getByRole("button", { name: "What's new" }));

    expect(await screen.findByText("There are no notes for this build.")).toBeTruthy();
  });

  it("renders signed notes when an update is offered", () => {
    view({
      subscribeAppUpdateState: vi.fn((listener: (state: AppUpdateState) => void) => {
        listener({
          status: "available",
          currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
          automaticChecks: true,
          ring: "stable",
          available: offeredRelease("The dock keeps pins."),
        });
        return () => undefined;
      }),
    });

    expect(screen.getByRole("note")).toHaveTextContent("The dock keeps pins.");
  });

  it("shows a portable-image refusal in the Updates group", () => {
    view({
      subscribeAppUpdateState: vi.fn((listener: (state: AppUpdateState) => void) => {
        listener({
          status: "refused",
          currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
          automaticChecks: true,
          ring: "stable",
          refusal: "unsupported-install",
          message:
            "This install cannot replace itself. Octant updates a portable image in place; a package or archive has to be replaced by hand.",
        });
        return () => undefined;
      }),
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/cannot replace itself/);
  });

  it("does not display notes from a feed that was refused", () => {
    view({
      subscribeAppUpdateState: vi.fn((listener: (state: AppUpdateState) => void) => {
        listener({
          status: "refused",
          currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
          automaticChecks: true,
          ring: "stable",
          refusal: "untrusted-signature",
          available: offeredRelease("Install this."),
        });
        return () => undefined;
      }),
    });

    expect(screen.queryByText("Install this.")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("does not show a remote summary while automatic checking is off and no check has run", () => {
    view(
      {
        subscribeAppUpdateState: vi.fn((listener: (state: AppUpdateState) => void) => {
          listener({
            status: "idle",
            currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
            automaticChecks: false,
            ring: "stable",
          });
          return () => undefined;
        }),
      },
      false,
    );

    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getByRole("button", { name: "What's new" })).toBeTruthy();
  });

  describe("the Octant Nightly row", () => {
    const onRing = (ring: AppUpdateState["ring"]) => ({
      subscribeAppUpdateState: (listener: (state: AppUpdateState) => void) => {
        listener({ ...ready, status: "idle", ring, allowedRings: ["stable", "candidate"] });
        return () => {};
      },
    });

    it("offers to install Nightly while Octant follows Preview, and only on a click", async () => {
      const installNightly = vi.fn(async () => ({ status: "installed" as const }));
      const readNightlyInstall = vi.fn(async () => ({ status: "not-installed" as const }));
      view({ ...onRing("candidate"), readNightlyInstall, installNightly }, true, "nightly");

      const install = await screen.findByRole("button", { name: "Install Octant Nightly" });
      expect(installNightly).not.toHaveBeenCalled();
      fireEvent.click(install);
      expect(await screen.findByRole("button", { name: "Open Octant Nightly" })).toBeTruthy();
      expect(installNightly).toHaveBeenCalledWith();
    });

    it("shows Nightly on the candidate ring, with the row, and downloads nothing until Install", async () => {
      const installNightly = vi.fn(async () => ({ status: "installed" as const }));
      const f = view(
        {
          ...onRing("candidate"),
          readNightlyInstall: vi.fn(async () => ({ status: "not-installed" as const })),
          installNightly,
        },
        true,
        "nightly",
      );
      const rings = screen.getByRole("group", { name: "Update channel" });
      expect(within(rings).getByRole("button", { name: "Nightly" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(await screen.findByRole("button", { name: "Install Octant Nightly" })).toBeTruthy();
      expect(installNightly).not.toHaveBeenCalled();
      expect(f.host.setAppUpdateRing).not.toHaveBeenCalled();
    });

    it("derives Preview from the candidate ring when no channel was stored", async () => {
      view({
        ...onRing("candidate"),
        readNightlyInstall: vi.fn(async () => ({ status: "not-installed" as const })),
      });
      const rings = screen.getByRole("group", { name: "Update channel" });
      expect(within(rings).getByRole("button", { name: "Preview" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.queryByRole("button", { name: "Install Octant Nightly" })).toBeNull();
    });

    it("hides the row on Preview and again on Stable when Nightly is not installed", async () => {
      const readNightlyInstall = vi.fn(async () => ({ status: "not-installed" as const }));
      view({ ...onRing("candidate"), readNightlyInstall }, true, "preview");
      await waitFor(() => expect(readNightlyInstall).toHaveBeenCalled());
      expect(screen.queryByText("Octant Nightly")).toBeNull();
    });

    it("shows the row for a Nightly choice and follows candidate when the next click is Stable", async () => {
      const f = view(
        {
          ...onRing("candidate"),
          readNightlyInstall: vi.fn(async () => ({ status: "not-installed" as const })),
        },
        true,
        "nightly",
      );
      fireEvent.click(
        within(screen.getByRole("group", { name: "Update channel" })).getByRole("button", {
          name: "Stable",
        }),
      );
      expect(f.onUpdateChannelChange).toHaveBeenCalledWith("stable", "stable");
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Install Octant Nightly" })).toBeNull(),
      );
    });

    it("names the check that refused an install", async () => {
      view(
        {
          ...onRing("candidate"),
          readNightlyInstall: vi.fn(async () => ({ status: "not-installed" as const })),
          installNightly: vi.fn(async () => ({
            status: "not-installed" as const,
            refusal: "code-signature" as const,
            message: "The downloaded app is not Octant Nightly signed by Octant's own developer.",
          })),
        },
        true,
        "nightly",
      );

      fireEvent.click(await screen.findByRole("button", { name: "Install Octant Nightly" }));
      expect(
        await screen.findByText(/not Octant Nightly signed by Octant's own developer/),
      ).toBeTruthy();
    });

    it("hides the row on Stable when Nightly is not installed", async () => {
      const readNightlyInstall = vi.fn(async () => ({ status: "unavailable" as const }));
      view({ ...onRing("stable"), readNightlyInstall });

      await waitFor(() => expect(readNightlyInstall).toHaveBeenCalled());
      expect(screen.queryByText("Octant Nightly")).toBeNull();
      expect(screen.queryByRole("button", { name: "Install Octant Nightly" })).toBeNull();
    });

    it("keeps open and remove on Stable while Nightly is installed", async () => {
      const removeNightly = vi.fn(async () => ({ status: "unavailable" as const }));
      const openNightly = vi.fn(async () => ({ status: "installed" as const }));
      view({
        ...onRing("stable"),
        readNightlyInstall: vi.fn(async () => ({ status: "installed" as const })),
        openNightly,
        removeNightly,
      });

      fireEvent.click(await screen.findByRole("button", { name: "Open Octant Nightly" }));
      await waitFor(() => expect(openNightly).toHaveBeenCalled());
      expect(screen.queryByRole("button", { name: "Install Octant Nightly" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Remove Octant Nightly" }));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Open Octant Nightly" })).toBeNull(),
      );
    });

    it("never shows the row in Nightly, even if asked", async () => {
      const readNightlyInstall = vi.fn(async () => ({ status: "installed" as const }));
      view({
        appUpdatePreferenceScope: "local",
        subscribeAppUpdateState: (listener) => {
          listener({ ...ready, ring: "preview", allowedRings: ["preview"] });
          return () => {};
        },
        readNightlyInstall,
      });

      await screen.findByRole("switch", { name: "Check for updates automatically" });
      expect(readNightlyInstall).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Open Octant Nightly" })).toBeNull();
    });

    it("settles a row that opened while main was still installing", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const readNightlyInstall = vi
          .fn<() => Promise<{ readonly status: "installing" | "installed" }>>()
          .mockResolvedValueOnce({ status: "installing" })
          .mockResolvedValue({ status: "installed" });
        view({ ...onRing("candidate"), readNightlyInstall });

        const installing = await screen.findByRole("button", { name: "Installing…" });
        expect(installing).toBeDisabled();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(await screen.findByRole("button", { name: "Open Octant Nightly" })).toBeTruthy();
        expect(readNightlyInstall).toHaveBeenCalledTimes(2);
        // Settled: no further reads.
        await vi.advanceTimersByTimeAsync(10_000);
        expect(readNightlyInstall).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Nightly's data", () => {
    /** The fold that holds the rows; closed it says which data Nightly runs on. */
    const openFold = async (running: string) => {
      const title = await screen.findByText("Nightly's data");
      expect(title.closest("summary")).toHaveTextContent(running);
      fireEvent.click(title);
    };
    const nightlyIdentity = (data: "octant" | "test-data") => ({
      applicationIdentity: {
        flavor: "nightly" as const,
        productName: "Octant Nightly" as const,
        data,
      },
    });

    it("chooses Octant's data for the next launch and offers to relaunch", async () => {
      const chooseNightlyData = vi.fn(async () => ({
        running: "test-data" as const,
        chosen: "octant" as const,
        testDataPresent: true,
      }));
      const relaunchNightly = vi.fn(async () => ({ kind: "relaunching" as const }));
      view({
        appUpdatePreferenceScope: "local",
        ...nightlyIdentity("test-data"),
        readNightlyData: async () => ({
          running: "test-data",
          chosen: "test-data",
          testDataPresent: true,
        }),
        chooseNightlyData,
        relaunchNightly,
      });

      await openFold("Nightly's own data");
      const group = await screen.findByRole("group", { name: "Data in use" });
      expect(screen.queryByRole("button", { name: "Relaunch Octant Nightly" })).toBeNull();
      fireEvent.click(within(group).getByRole("button", { name: "Octant's data" }));
      expect(chooseNightlyData).toHaveBeenCalledWith("octant");
      expect(
        await screen.findByText("Octant Nightly uses Octant's data after it relaunches."),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Relaunch Octant Nightly" }));
      expect(relaunchNightly).toHaveBeenCalledOnce();
    });

    it("moves Nightly's own data to the Trash only while Nightly is not running on it", async () => {
      const removeNightlyTestData = vi.fn(async () => ({
        running: "octant" as const,
        chosen: "octant" as const,
        testDataPresent: false,
        removal: "removed" as const,
      }));
      view({
        appUpdatePreferenceScope: "local",
        ...nightlyIdentity("octant"),
        readNightlyData: async () => ({
          running: "octant",
          chosen: "octant",
          testDataPresent: true,
        }),
        chooseNightlyData: vi.fn(),
        removeNightlyTestData,
      });
      await openFold("Octant's data");
      fireEvent.click(await screen.findByRole("button", { name: "Move to Trash" }));
      expect(removeNightlyTestData).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Move to Trash" })).toBeNull(),
      );
    });

    it("keeps removal off while Nightly runs on its own data, and never offers to install Nightly from it", async () => {
      const readNightlyInstall = vi.fn();
      view({
        ...nightlyIdentity("test-data"),
        readNightlyInstall,
        readNightlyData: async () => ({
          running: "test-data",
          chosen: "test-data",
          testDataPresent: true,
        }),
        chooseNightlyData: vi.fn(),
        removeNightlyTestData: vi.fn(),
      });
      await openFold("Nightly's own data");
      expect(await screen.findByRole("button", { name: "Move to Trash" })).toBeDisabled();
      expect(readNightlyInstall).not.toHaveBeenCalled();
      expect(screen.queryByRole("group", { name: "Release ring" })).toBeNull();
    });

    it("opens by itself while a change waits for the relaunch", async () => {
      view({
        ...nightlyIdentity("test-data"),
        readNightlyData: async () => ({
          running: "test-data",
          chosen: "octant",
          testDataPresent: true,
        }),
        chooseNightlyData: vi.fn(),
      });
      const title = await screen.findByText("Nightly's data");
      expect(title.closest("details")).toHaveAttribute("open");
    });

    it("shows none of it in Octant", async () => {
      view();
      await screen.findByRole("switch", { name: "Check for updates automatically" });
      expect(screen.queryByText("Nightly's data")).toBeNull();
    });
  });

  it("opens the fleet update confirmation from Settings when fleet sources are provided", async () => {
    render(
      <AppUpdateSettings
        automaticChecks
        fleetUpdate={{ localDisplayName: "This Mac" }}
        hostBridge={bridge()}
        onAutomaticChecksChange={vi.fn()}
        onUpdateChannelChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Update all computers…" }));

    expect(await screen.findByRole("heading", { name: "Update all computers" })).toBeTruthy();
    expect(await screen.findByText("This app, restarts last")).toBeTruthy();
  });

  it("renders inline update notices as quiet rows inside the Settings group instead of floating cards", () => {
    const downloading: AppUpdateState = {
      ...ready,
      status: "downloading",
    };
    view({
      subscribeAppUpdateState: (listener) => {
        listener(downloading);
        return () => {};
      },
    });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/Downloading\./);
    expect(status.classList.contains("callout--row")).toBe(true);
  });
});
