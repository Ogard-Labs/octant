import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { SidebarProfile } from "./SidebarProfile";

const profile = defaultShellSettings().userProfile;

describe("SidebarProfile", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("says a name is not set yet and still opens the place it is set", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const { container } = render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        profile={profile}
      />,
    );

    const row = screen.getByRole("button", { name: "Account menu, Set your name" });
    expect(row).toHaveClass("rail-account");
    expect(container.querySelector(".sidebar-foot")).toContainElement(row);

    await user.click(row);
    await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onOpenSettings.mock.calls[0]?.[0]).toBeUndefined();
  });

  it("leads the menu with Settings and names its key only where the host has one", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />,
    );
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    const first = (await screen.findAllByRole("menuitem"))[0];
    expect(first).toHaveTextContent(/^Settings$/);
    // Nothing here is about an account, so without a name the menu says whose it is.
    expect(screen.getByText("Octant")).toBeVisible();
    expect(screen.queryByText("Account")).toBeNull();

    rerender(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={profile}
        settingsShortcut="⌘,"
      />,
    );
    // The key cap is a hint; the row keeps its plain name.
    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveTextContent("Settings⌘,");
  });

  it("draws the rail's round face under a sidebar and names the person in its menu", async () => {
    const user = userEvent.setup();
    render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik" }}
      />,
    );

    // One form at every width: the face alone, as on the rail.
    const face = screen.getByRole("button", { name: "Account menu, Henrik" });
    expect(face).toHaveClass("rail-account");
    expect(face).not.toHaveTextContent("Henrik");
    await user.click(face);
    expect(await screen.findByRole("group", { name: "Henrik" })).toBeVisible();
  });

  it("hides the person's name on the account row when hiding identities is on", () => {
    writeHideAccountIdentities(true);
    const { container } = render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik Studio" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Account menu, hidden name" })).toBeVisible();
    expect(screen.queryByText("Henrik Studio")).toBeNull();
    expect(screen.queryByText("HS")).toBeNull();
    expect(container.innerHTML).not.toContain("Henrik");
    expect(container.innerHTML).not.toContain("HS");
  });

  it("hides the name on a mounted account row when the setting turns on", async () => {
    render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik Studio" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Account menu, Henrik Studio" })).toBeVisible();
    writeHideAccountIdentities(true);
    expect(await screen.findByRole("button", { name: "Account menu, hidden name" })).toBeVisible();
    expect(screen.queryByText("Henrik Studio")).toBeNull();
  });

  it("lets the hidden name be revealed from the account menu under a sidebar", async () => {
    const user = userEvent.setup();
    writeHideAccountIdentities(true);
    render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik Studio" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Account menu, hidden name" }));
    const reveal = await screen.findByRole("button", { name: "Reveal name" });
    expect(reveal).toBeVisible();
    expect(screen.queryByText("Henrik Studio")).toBeNull();
    await user.click(reveal);
    expect(screen.getByText("Henrik Studio")).toBeVisible();
  });

  it("aligns the account menu with the leading edge of its row", async () => {
    const user = userEvent.setup();
    render(<SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />);

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveAttribute("data-side", "top");
    expect(menu).toHaveAttribute("data-align", "start");
  });

  it("shows the name the person gave and leads to the settings that are theirs", async () => {
    const user = userEvent.setup();
    const onOpenNavigator = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenZen = vi.fn();
    render(
      <SidebarProfile
        navigatorAvailable
        onOpenNavigator={onOpenNavigator}
        onOpenSettings={onOpenSettings}
        onOpenZen={onOpenZen}
        profile={{ ...profile, displayName: "Henrik" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Account menu, Henrik" }));
    await user.click(await screen.findByRole("menuitem", { name: "Usage" }));
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "usage" });

    await user.click(screen.getByRole("button", { name: "Account menu, Henrik" }));
    await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));
    expect(onOpenNavigator).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Account menu, Henrik" }));
    await user.click(await screen.findByRole("menuitem", { name: "Zen desk" }));
    expect(onOpenZen).toHaveBeenCalledOnce();
  });

  it("opens the global Archive destination from the Octant group", async () => {
    const user = userEvent.setup();
    const onOpenArchive = vi.fn();
    render(
      <SidebarProfile
        onOpenArchive={onOpenArchive}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Account menu, Henrik" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(onOpenArchive).toHaveBeenCalledOnce();
  });

  it("groups secondary workspace destinations in the app menu", async () => {
    const user = userEvent.setup();
    const agents = vi.fn();
    const automations = vi.fn();
    const artifacts = vi.fn();
    const plugins = vi.fn();
    render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        profile={{ ...profile, displayName: "Henrik" }}
        secondaryActions={[
          { id: "agents", label: "Agents", onSelect: agents },
          { id: "automations", label: "Automations", onSelect: automations },
          { id: "artifact-library", label: "Artifacts", onSelect: artifacts },
          { id: "plugins", label: "Plugins", onSelect: plugins },
        ]}
      />,
    );

    expect(screen.queryByRole("menuitem", { name: "Agents" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Account menu, Henrik" }));
    expect(await screen.findByRole("group", { name: "Workspace" })).toBeVisible();
    for (const label of ["Agents", "Automations", "Artifacts", "Plugins"]) {
      expect(screen.getByRole("menuitem", { name: label })).toBeVisible();
    }
    await user.click(screen.getByRole("menuitem", { name: "Agents" }));
    expect(agents).toHaveBeenCalledOnce();
  });

  it("omits Navigator in a window that has none", async () => {
    const user = userEvent.setup();
    render(<SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />);

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Navigator" })).not.toBeInTheDocument();
  });

  it("offers no Zen row on a window that cannot enter Zen", async () => {
    const user = userEvent.setup();
    render(<SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />);

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Zen desk" })).not.toBeInTheDocument();
  });

  it("opens the sidebar destination editor from the account menu", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <SidebarProfile
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        profile={profile}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Customize sidebar" }));
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "appearance",
      setting: "sidebar-destinations",
    });
  });

  it("closes on Escape and returns focus to the row it opened from", async () => {
    const user = userEvent.setup();
    render(<SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />);

    const row = screen.getByRole("button", { name: "Account menu, Set your name" });
    row.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menuitem", { name: "Settings" });
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus());

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menuitem", { name: "Settings" })).not.toBeInTheDocument();
    expect(row).toHaveFocus();
  });
});
