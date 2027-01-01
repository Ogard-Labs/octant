import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { SettingsLoading } from "./SettingsLoading";
import { setSettingsListPlace } from "./settingsListPlace";
import { ShellSettingsSurface } from "./ShellSettingsSurface";

describe("ShellSettingsSurface", () => {
  it("draws the outline of the page list where the list will stand", () => {
    const { container } = render(
      <>
        <div data-testid="place" ref={setSettingsListPlace} />
        <SettingsLoading />
      </>,
    );
    const place = screen.getByTestId("place");
    expect(place.querySelectorAll(".settings-loading__rail .skeleton").length).toBeGreaterThan(4);
    expect(container.querySelectorAll(".settings-loading__rail")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Opening Settings" })).toHaveAttribute(
      "data-list",
      "sidebar",
    );
  });

  it("shows Settings in outline while it loads and keeps the words for assistive technology", () => {
    const { container } = render(
      <ShellSettingsSurface
        agentRunSettingsClient={{} as never}
        automationNotificationClient={{} as never}
        folderlessThreadController={{} as never}
        checkoutThreadController={{} as never}
        diagnosticsExportClient={{} as never}
        discoveryController={{} as never}
        extensionClient={{} as never}
        githubClient={{} as never}
        hostControlClient={{} as never}
        nativeBoundsAvailable={false}
        onBack={vi.fn()}
        onDeepLinkApplied={vi.fn()}
        onResetLayout={vi.fn()}
        onResetNativeBounds={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={vi.fn()}
        readSettingsRefusal={() => undefined}
        providerController={{} as never}
        search=""
        settings={{ ...defaultShellSettings(), firstRunOnboarding: "completed" }}
        sidebarVibrancySupported={false}
        themeController={{ draft: undefined, settings: undefined } as never}
        usageClient={{} as never}
      />,
    );

    const status = screen.getByRole("status", { name: "Opening Settings" });
    expect(status).toHaveClass("settings-loading");
    // A page list and a page, drawn as bars that assistive technology skips.
    const columns = container.querySelector<HTMLElement>(".settings-loading__columns");
    expect(columns).toHaveAttribute("aria-hidden", "true");
    expect(columns?.querySelector(".settings-loading__rail")).not.toBeNull();
    expect(columns?.querySelector(".settings-loading__page")).not.toBeNull();
    expect(container.querySelectorAll(".settings-loading .skeleton").length).toBeGreaterThan(4);
    // The spinner and its two lines are gone; only the bars are drawn.
    expect(screen.queryByText("Loading the Octant settings surface.")).toBeNull();
  });
});
