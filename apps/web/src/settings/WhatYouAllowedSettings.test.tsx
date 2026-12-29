import { decodeShellSettings } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { WhatYouAllowedSettings } from "./WhatYouAllowedSettings";

type Props = ComponentProps<typeof WhatYouAllowedSettings>;

function show(props: Partial<Props> = {}) {
  const calls = {
    onOpenBrowser: vi.fn(),
    onOpenComputerUse: vi.fn(),
    onSettingsChange: vi.fn(),
  };
  render(
    <WhatYouAllowedSettings
      extensionClient={undefined}
      projectNames={new Map()}
      settings={defaultShellSettings()}
      {...calls}
      {...props}
    />,
  );
  return { ...calls, user: userEvent.setup() };
}

const row = (name: string) => screen.getByRole("group", { name: `${name} setting` });

describe("What you have allowed", () => {
  it("says nothing is remembered, and still leads to the pages that remember their own", async () => {
    const { onOpenBrowser, onOpenComputerUse, user } = show();
    expect(screen.getByRole("heading", { name: "What you have allowed" })).toBeVisible();
    expect(row("Apps and desktop files")).toHaveTextContent("None remembered.");
    expect(row("Browser files and automations")).toHaveTextContent(
      "No uploads or downloads are remembered",
    );
    await user.click(screen.getByRole("button", { name: "Open Computer use" }));
    await user.click(screen.getByRole("button", { name: "Open Browser" }));
    expect(onOpenComputerUse).toHaveBeenCalledOnce();
    expect(onOpenBrowser).toHaveBeenCalledOnce();
  });

  it("counts what the other pages remember", () => {
    const grantedBy = {
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    };
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      rememberedComputerUseApps: ["com.example.one", "com.example.two"].map((appId) => ({
        projectId: "30000000-0000-4000-8000-000000000001",
        appId,
        grantedBy,
        grantedAt: "2026-11-19T12:00:00.000Z",
      })),
      rememberedBrowserTransfers: [
        { direction: "download", origin: "https://docs.example", workspaceRoot: "/work/docs" },
      ],
    });
    show({ settings });
    expect(row("Apps and desktop files")).toHaveTextContent("2 apps remembered.");
    expect(row("Browser files and automations")).toHaveTextContent(
      "1 upload or download remembered",
    );
  });

  it("takes a remembered website back at once, since that only narrows what an agent may do", async () => {
    const { onSettingsChange, user } = show({
      settings: {
        ...defaultShellSettings(),
        rememberedBrowserOrigins: ["https://docs.example", "https://status.example"],
      },
    });
    const site = row("https://docs.example");
    // A remembered site is authority, so the list stands open.
    expect(site).toBeVisible();
    const forget = within(site).getByRole("button", { name: "Forget" });
    expect(forget).toHaveAttribute("data-variant", "secondary");
    await user.click(forget);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      rememberedBrowserOrigins: ["https://status.example"],
    });
  });

  it("opens the empty list for a link to remembered websites", () => {
    show({ focusedSetting: "browser-site-approvals" });
    const fold = document.querySelector('[data-setting-id="browser-site-approvals"]');
    expect(fold).toHaveAttribute("open");
    expect(screen.getByText(/A site is listed here when you choose/)).toBeVisible();
    expect(screen.queryByText("No remembered websites.")).toBeNull();
  });
});
