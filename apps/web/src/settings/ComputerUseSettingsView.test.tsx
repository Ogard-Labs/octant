import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { ComputerUseSettingsView } from "./ComputerUseSettingsView";

const status = {
  supported: true,
  enabled: true,
  automaticUpdates: true,
  permissions: { accessibility: false, screenRecording: false },
  driver: "stopped",
  version: "0.24.0",
  activeSessions: 0,
  update: "current",
};

describe("Computer use Settings", () => {
  it("shows permission setup and persists the automatic-update choice", async () => {
    const requestComputerUsePermissions = vi.fn(async () => ({
      ...status,
      permissions: { accessibility: true, screenRecording: true },
    }));
    const onSettingsChange = vi.fn();
    render(
      <ComputerUseSettingsView
        settings={{ enabled: true, automaticUpdates: true }}
        onSettingsChange={onSettingsChange}
        bridge={{ getComputerUseStatus: async () => status, requestComputerUsePermissions }}
      />,
    );
    expect(await screen.findByText("CuaDriver 0.24.0")).toBeInTheDocument();
    // The steps stand open while something is left to do, and count down.
    expect(screen.getByRole("heading", { name: "Set up" })).toBeVisible();
    expect(screen.getByText("Needs 3 steps")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Set up Computer use" }));
    await waitFor(() => expect(requestComputerUsePermissions).toHaveBeenCalledOnce());
    expect(await screen.findAllByText("Allowed")).toHaveLength(2);
    expect(screen.getByText("Needs 1 step")).toBeVisible();
    fireEvent.click(screen.getByText("Tool updates"));
    fireEvent.click(screen.getByRole("switch", { name: "Automatically update Computer use" }));
    // The recorded choice is what keeps updates off after the default turned on.
    expect(onSettingsChange).toHaveBeenCalledWith({
      computerUse: { enabled: true, automaticUpdates: false, automaticUpdatesChosen: true },
    });
  });

  it("distinguishes an unreadable permission check from a macOS denial", async () => {
    render(
      <ComputerUseSettingsView
        settings={{ enabled: true, automaticUpdates: true }}
        onSettingsChange={() => {}}
        bridge={{ getComputerUseStatus: async () => ({ ...status, permissionsUnavailable: true }) }}
      />,
    );
    // Once for the page and once for each permission macOS did not answer for.
    expect(await screen.findAllByText("Couldn’t check")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Test Computer use" })).toBeDisabled();
  });

  it.each([
    [
      "a browser on the Mac itself",
      "darwin",
      "Lets agents use apps on this Mac once you set it up in the Octant desktop app.",
    ],
    [
      "a paired device, which is not told the platform",
      undefined,
      "Lets agents use apps on a Mac once you set it up in the Octant desktop app there.",
    ],
  ] as const)(
    "shows the saved choice and lets it be changed from %s",
    (_window, hostPlatform, sentence) => {
      const onSettingsChange = vi.fn();
      const settings = { enabled: true, automaticUpdates: true };
      const page = (enabled: boolean) => (
        <HostPlatformContext.Provider value={hostPlatform}>
          <ComputerUseSettingsView
            settings={{ ...settings, enabled }}
            onSettingsChange={onSettingsChange}
            bridge={{}}
          />
        </HostPlatformContext.Provider>
      );
      const { rerender } = render(page(true));
      const enable = screen.getByRole("switch", { name: "Enable Computer use" });
      expect(enable).toBeChecked();
      expect(enable).not.toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(sentence)).toBeVisible();
      expect(enable).toHaveAccessibleDescription(expect.stringContaining(sentence));
      fireEvent.click(enable);
      expect(onSettingsChange).toHaveBeenCalledWith({
        computerUse: { ...settings, enabled: false },
      });
      rerender(page(false));
      expect(enable).not.toBeChecked();
      expect(enable).not.toHaveAttribute("aria-disabled", "true");
      // The rest waits behind the row's details mark.
      fireEvent.click(screen.getByLabelText("More about Computer use"));
      expect(screen.getByText(/^Under Strict, each app asks you first\./)).toHaveTextContent(
        "Runs only in the Octant desktop app on an Apple Silicon Mac.",
      );
      // It cannot ask how Computer use is doing there, so it says nothing of it
      // and offers no step it could not take.
      const row = screen.getByRole("group", { name: "Computer use setting" });
      expect(row.querySelector('[role="status"]')).toBeNull();
      expect(screen.queryByRole("heading", { name: "Set up" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Set up Computer use" })).not.toBeInTheDocument();
      expect(screen.queryByText("Installed driver")).not.toBeInTheDocument();
    },
  );

  it.each([
    ["the host is a Linux computer", "linux", {}],
    ["the host is a Windows computer", "win32", {}],
    [
      "its own app answers that it is not supported",
      "darwin",
      { getComputerUseStatus: async () => ({ ...status, supported: false }) },
    ],
  ] as const)("is off and held back when %s", async (_why, hostPlatform, bridge) => {
    const onSettingsChange = vi.fn();
    render(
      <HostPlatformContext.Provider value={hostPlatform}>
        <ComputerUseSettingsView
          settings={{ enabled: true, automaticUpdates: true }}
          onSettingsChange={onSettingsChange}
          bridge={bridge}
        />
      </HostPlatformContext.Provider>,
    );
    expect(
      await screen.findByText("Runs only in the Octant desktop app on an Apple Silicon Mac."),
    ).toBeVisible();
    expect(screen.getByText("Not on this computer")).toBeVisible();
    // Off and held back where it cannot run, with the stored choice untouched.
    const enable = screen.getByRole("switch", { name: "Enable Computer use" });
    expect(enable).not.toBeChecked();
    expect(enable).toHaveAttribute("aria-disabled", "true");
    expect(enable).toHaveAccessibleDescription(
      expect.stringContaining("Runs only in the Octant desktop app on an Apple Silicon Mac."),
    );
    fireEvent.click(enable);
    expect(onSettingsChange).not.toHaveBeenCalled();
    // Nothing here can be set up, so no step, driver or permission row is drawn.
    expect(screen.queryByRole("heading", { name: "Set up" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set up Computer use" })).not.toBeInTheDocument();
    expect(screen.queryByText("Installed driver")).not.toBeInTheDocument();
  });

  it.each([
    ["computer-use-remembered-apps", "Remembered applications"],
    ["computer-use-remembered-desktop-files", "Remembered desktop files"],
  ])("opens the fold a link to %s names while it holds nothing", async (setting, title) => {
    render(
      <ComputerUseSettingsView
        settings={{ enabled: true, automaticUpdates: true }}
        onSettingsChange={() => {}}
        bridge={{}}
        focusedSetting={setting}
      />,
    );
    const fold = (await screen.findByText(title)).closest("details");
    expect(fold).toHaveAttribute("data-setting-id", setting);
    expect(fold).toHaveAttribute("open");
  });

  it.each(["failed", "unavailable"] as const)(
    "counts no steps while its driver is %s, and says why",
    async (driver) => {
      render(
        <ComputerUseSettingsView
          settings={{ enabled: true, automaticUpdates: true }}
          onSettingsChange={() => {}}
          bridge={{
            getComputerUseStatus: async () => ({
              ...status,
              driver,
              message: "The bundled driver could not start.",
            }),
          }}
        />,
      );
      expect(await screen.findByText("Driver not working")).toBeVisible();
      expect(screen.getByText("The bundled driver could not start.")).toBeVisible();
      expect(screen.queryByText(/Needs \d steps?/)).not.toBeInTheDocument();
    },
  );

  it("folds the steps away once Computer use works, and says so in one word", async () => {
    render(
      <ComputerUseSettingsView
        settings={{ enabled: true, automaticUpdates: true }}
        onSettingsChange={() => {}}
        bridge={{
          getComputerUseStatus: async () => ({
            ...status,
            driver: "ready",
            permissions: { accessibility: true, screenRecording: true },
            verification: "passed",
          }),
        }}
      />,
    );
    expect(await screen.findByText("Ready")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Set up" })).not.toBeInTheDocument();
    expect(screen.getByText("Permissions and test").closest("details")).not.toHaveAttribute("open");
  });
});

// Each host is seen from a window whose own platform says otherwise, so copy
// that read the window's platform instead of the host's would name the wrong
// computer. One that has not said which it is takes the neutral name.
const HOSTS = [
  {
    host: "a host that has not said",
    platform: undefined,
    window: "MacIntel",
    computer: "this computer",
  },
  { host: "a Mac", platform: "darwin", window: "Linux x86_64", computer: "this Mac" },
] as const;

describe.each(HOSTS)("Computer use Settings on $host", (host) => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "platform", { value: host.window, configurable: true });
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  it("names the host's computer whose applications a task may ask for, and keeps the macOS permission copy", async () => {
    render(
      <HostPlatformContext.Provider value={host.platform}>
        <ComputerUseSettingsView
          settings={{ enabled: true, automaticUpdates: true }}
          onSettingsChange={() => {}}
          bridge={{ getComputerUseStatus: async () => status }}
        />
      </HostPlatformContext.Provider>,
    );

    expect(
      screen.getByText(
        `Lets agents on a supported provider use apps on ${host.computer}. Under Strict, each app asks you first.`,
      ),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: `On ${host.computer}` })).toBeVisible();
    // Computer use runs only on macOS, so its set-up keeps naming macOS.
    expect(await screen.findByText(/macOS asks for each permission/)).toBeVisible();
  });
});

it("opens each privacy pane explicitly and requires a successful test before claiming readiness", async () => {
  let current = {
    ...status,
    driver: "ready",
    permissions: { accessibility: true, screenRecording: true },
    verification: "not-tested",
  };
  const openComputerUsePermissionSettings = vi.fn(async () => {});
  const testComputerUse = vi.fn(async () => {
    current = { ...current, verification: "passed" };
    return current;
  });
  render(
    <ComputerUseSettingsView
      settings={{ enabled: true, automaticUpdates: false }}
      onSettingsChange={() => {}}
      bridge={{
        getComputerUseStatus: async () => current,
        openComputerUsePermissionSettings,
        testComputerUse,
      }}
    />,
  );
  expect(await screen.findByText("Not tested")).toBeVisible();
  expect(screen.queryByText("Verified working")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Accessibility settings" }));
  await waitFor(() =>
    expect(openComputerUsePermissionSettings).toHaveBeenCalledWith("accessibility"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Screen Recording settings" }));
  await waitFor(() =>
    expect(openComputerUsePermissionSettings).toHaveBeenCalledWith("screenRecording"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Test Computer use" }));
  // Working, the steps fold away under the page's one word.
  expect(await screen.findByText("Ready")).toBeVisible();
  expect(screen.getByText("Verified working")).toBeInTheDocument();
  expect(testComputerUse).toHaveBeenCalledOnce();
  current = {
    ...current,
    verification: "not-tested",
    permissions: { accessibility: false, screenRecording: true },
  };
  fireEvent.focus(window);
  expect(await screen.findByText("Not tested")).toBeVisible();
  expect(screen.getByRole("button", { name: "Test Computer use" })).toBeDisabled();
});

it("lists remembered Project applications and forgets one through settings", async () => {
  const onSettingsChange = vi.fn();
  const projectA = "30000000-0000-4000-8000-000000000001" as never;
  const projectB = "30000000-0000-4000-8000-000000000002" as never;
  const preview = {
    projectId: projectA,
    appId: "com.apple.Preview",
    grantedBy: {
      kind: "local-user" as const,
      actorId: "00000000-0000-4000-8000-000000000002" as never,
    },
    grantedAt: "2026-11-19T12:00:00.000Z" as never,
  };
  const safari = {
    projectId: projectB,
    appId: "com.apple.Safari",
    grantedBy: {
      kind: "local-user" as const,
      actorId: "00000000-0000-4000-8000-000000000002" as never,
    },
    grantedAt: "2026-11-19T12:01:00.000Z" as never,
  };
  render(
    <ComputerUseSettingsView
      settings={{ enabled: true, automaticUpdates: false }}
      rememberedApps={[preview, safari]}
      projectNames={
        new Map([
          [String(projectA), "Alpha"],
          [String(projectB), "Beta"],
        ])
      }
      onSettingsChange={onSettingsChange}
      bridge={{}}
    />,
  );

  expect(screen.getByText("com.apple.Preview · Alpha")).toBeVisible();
  expect(screen.getByText("com.apple.Safari · Beta")).toBeVisible();
  const forgetButtons = screen.getAllByRole("button", { name: "Forget" });
  expect(forgetButtons).toHaveLength(2);
  fireEvent.click(forgetButtons[0]!);
  await waitFor(() =>
    expect(onSettingsChange).toHaveBeenCalledWith({
      rememberedComputerUseApps: [safari],
    }),
  );
});

it("lists Projects remembered for desktop files and forgets one through settings", async () => {
  const onSettingsChange = vi.fn();
  const projectA = "30000000-0000-4000-8000-000000000001" as never;
  const projectB = "30000000-0000-4000-8000-000000000002" as never;
  const grantedBy = {
    kind: "local-user" as const,
    actorId: "00000000-0000-4000-8000-000000000002" as never,
  };
  const alpha = { projectId: projectA, grantedBy, grantedAt: "2026-11-19T12:00:00.000Z" as never };
  const beta = { projectId: projectB, grantedBy, grantedAt: "2026-11-19T12:01:00.000Z" as never };
  render(
    <ComputerUseSettingsView
      settings={{ enabled: true, automaticUpdates: false }}
      rememberedDesktopFiles={[alpha, beta]}
      projectNames={
        new Map([
          [String(projectA), "Alpha"],
          [String(projectB), "Beta"],
        ])
      }
      onSettingsChange={onSettingsChange}
      bridge={{}}
    />,
  );

  expect(screen.getByText("2 Projects")).toBeVisible();
  const forgetButtons = screen.getAllByRole("button", { name: "Forget" });
  expect(forgetButtons).toHaveLength(2);
  fireEvent.click(forgetButtons[0]!);
  await waitFor(() =>
    expect(onSettingsChange).toHaveBeenCalledWith({ rememberedDesktopFileTransfers: [beta] }),
  );
});
