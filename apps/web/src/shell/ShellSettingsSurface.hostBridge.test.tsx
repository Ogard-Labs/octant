import { render, screen } from "@testing-library/react";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { describe, expect, it, vi } from "vitest";

vi.mock("./SettingsView", () => ({
  SettingsView: (props: {
    readonly hostBridge?: unknown;
    readonly githubIssuesReadAvailable?: boolean;
    readonly linearIssuesRead?: boolean;
  }) => (
    <div data-testid="settings-view">
      {props.hostBridge === undefined ? "Host bridge missing" : "Host bridge available"}
      {` github:${String(props.githubIssuesReadAvailable)} linear:${String(props.linearIssuesRead)}`}
    </div>
  ),
}));

import { ShellSettingsSurface } from "./ShellSettingsSurface";

describe("ShellSettingsSurface host integration", () => {
  it("forwards the desktop host bridge and the issue connections to Settings", async () => {
    render(
      <ShellSettingsSurface
        agentRunSettingsClient={{} as never}
        automationNotificationClient={{} as never}
        folderlessThreadController={{} as never}
        checkoutThreadController={{} as never}
        diagnosticsExportClient={{} as never}
        discoveryController={{} as never}
        extensionClient={{} as never}
        githubClient={{} as never}
        githubIssuesReadAvailable={false}
        linearIssuesRead={false}
        hostBridge={{ listOpenInApplications: vi.fn() } as never}
        hostControlClient={{} as never}
        nativeBoundsAvailable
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

    const view = await screen.findByTestId("settings-view");
    expect(view).toHaveTextContent("Host bridge available");
    // Without these the sidebar list cannot say what Issues and Linear wait for.
    expect(view).toHaveTextContent("github:false linear:false");
  });
});
