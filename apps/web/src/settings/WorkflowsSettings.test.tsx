import { defaultShellSettings } from "@octant/domain";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { WorkflowsSwitchRow } from "./WorkflowsSettings";

describe("the Workflows switch in Settings", () => {
  it("is off by default", () => {
    render(
      <WorkflowsSwitchRow
        focused={false}
        onSettingsChange={vi.fn()}
        settings={defaultShellSettings()}
      />,
    );
    expect(screen.getByRole("switch", { name: "Workflows" })).not.toBeChecked();
  });

  it("writes the switch and nothing else when turned on", async () => {
    const onSettingsChange = vi.fn();
    render(
      <WorkflowsSwitchRow
        focused={false}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    await userEvent.setup().click(screen.getByRole("switch", { name: "Workflows" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ workflowsEnabled: true });
  });

  it("shows the saved choice and lets it be changed where the computer has not said what it is", async () => {
    const onSettingsChange = vi.fn();
    render(
      <HostPlatformContext.Provider value={undefined}>
        <WorkflowsSwitchRow
          focused={false}
          onSettingsChange={onSettingsChange}
          settings={{ ...defaultShellSettings(), workflowsEnabled: true }}
        />
      </HostPlatformContext.Provider>,
    );
    const workflows = screen.getByRole("switch", { name: "Workflows" });
    expect(workflows).toBeChecked();
    await userEvent.setup().click(workflows);
    expect(onSettingsChange).toHaveBeenCalledWith({ workflowsEnabled: false });
  });

  it("is disabled on Windows and says it is not supported yet", () => {
    render(
      <HostPlatformContext.Provider value="win32">
        <WorkflowsSwitchRow
          focused={false}
          onSettingsChange={vi.fn()}
          settings={{ ...defaultShellSettings(), workflowsEnabled: true }}
        />
      </HostPlatformContext.Provider>,
    );
    const workflows = screen.getByRole("switch", { name: "Workflows" });
    expect(workflows).toHaveAttribute("aria-disabled", "true");
    expect(workflows).not.toBeChecked();
    expect(screen.getByText(/Not supported on Windows yet/)).toBeInTheDocument();
  });
});
