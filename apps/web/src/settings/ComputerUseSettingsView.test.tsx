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
    expect(await screen.findByText("CuaDriver 0.24.0")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Set up permissions" }));
    await waitFor(() => expect(requestComputerUsePermissions).toHaveBeenCalledOnce());
    expect(await screen.findAllByText("Allowed")).toHaveLength(2);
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
    expect(await screen.findAllByText("Couldn’t check")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Test Computer use" })).toBeDisabled();
  });

  it("keeps the page available with an honest explanation outside the desktop app", async () => {
    render(
      <ComputerUseSettingsView
        settings={{ enabled: true, automaticUpdates: true }}
        onSettingsChange={() => {}}
        bridge={{}}
      />,
    );
    expect(await screen.findByText(/requires the Octant desktop app/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Set up permissions" })).toBeDisabled();
  });
});

// Each host is seen from a window on the other platform, so copy that read the
// window's platform instead of the host's would name the wrong computer.
const HOSTS = [
  { hostPlatform: "linux", window: "MacIntel", computer: "this computer", elsewhere: /this Mac/ },
  {
    hostPlatform: "darwin",
    window: "Linux x86_64",
    computer: "this Mac",
    elsewhere: /this computer/,
  },
] as const;

describe.each(HOSTS)("Computer use Settings on a $hostPlatform host", (host) => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "platform", { value: host.window, configurable: true });
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  it("names the host's computer whose applications a task may ask for, and keeps the macOS permission copy", async () => {
    render(
      <HostPlatformContext.Provider value={host.hostPlatform}>
        <ComputerUseSettingsView
          settings={{ enabled: true, automaticUpdates: true }}
          onSettingsChange={() => {}}
          bridge={{}}
        />
      </HostPlatformContext.Provider>,
    );

    expect(
      screen.getByText(
        `While on, agents on a supported provider can use apps on ${host.computer}. Below Full access, each app asks you first.`,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(`Allow threads to request access to applications on ${host.computer}.`),
    ).toBeVisible();
    // Computer use runs only on macOS, so its permission section keeps naming macOS.
    expect(screen.getByText("macOS permissions")).toBeVisible();
    expect(await screen.findByText(/requires the Octant desktop app/)).toBeVisible();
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
  expect(await screen.findByText("Verified working")).toBeVisible();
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

  expect(screen.getByText("2 Projects remembered")).toBeVisible();
  const forgetButtons = screen.getAllByRole("button", { name: "Forget" });
  expect(forgetButtons).toHaveLength(2);
  fireEvent.click(forgetButtons[0]!);
  await waitFor(() =>
    expect(onSettingsChange).toHaveBeenCalledWith({ rememberedDesktopFileTransfers: [beta] }),
  );
});
