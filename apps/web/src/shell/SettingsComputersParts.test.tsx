import { defaultShellSettings } from "@octant/domain/shell-policy";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SettingsView, type SettingsViewProps } from "./SettingsView";

// The page's code never arrives, as for a moment on a slow disk or a far computer.
vi.mock("./ComputersSettingsPage", () => new Promise(() => undefined));

it.each([
  { where: "this computer", props: {}, parts: ["Devices", "Connections", "Sync & activity"] },
  {
    where: "a window Octant manages",
    props: { hostBridge: { managedInOctant: true } },
    parts: ["Devices", "Sync"],
  },
  {
    where: "a managed window with public links",
    props: {
      hostBridge: { managedInOctant: true },
      canvasClient: { publicLinkSettings: vi.fn() },
    },
    parts: ["Devices", "Connections", "Sync"],
  },
])(
  "names the parts of Computers & devices on $where before its page is there",
  ({ parts, props }) => {
    render(
      <SettingsView
        nativeBoundsAvailable
        onResetLayout={vi.fn()}
        onResetNativeBounds={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={vi.fn()}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        {...(props as unknown as Partial<SettingsViewProps>)}
      />,
    );
    const list = within(screen.getByRole("navigation", { name: "Settings sections" }));
    fireEvent.click(list.getByRole("button", { name: "Computers & devices" }));
    expect(screen.getByText("Loading Computers & devices…")).toBeVisible();
    expect(
      within(list.getByRole("list", { name: "Computers & devices" }))
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual(parts);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Devices");
  },
);
