import type {
  BrowserProfilesCommand,
  BrowserProfilesResult,
} from "@octant/contracts/browser-profiles";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BrowserCookieImportDialog } from "./BrowserCookieImportDialog";
import { BrowserProfilesSection } from "./BrowserProfilesSection";
import { rememberCookieImport } from "./cookieImportMemory";

const projectId = "40000000-0000-4000-8000-000000000001" as never;
const listing: BrowserProfilesResult = {
  kind: "browser-profiles",
  profiles: [
    { profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 },
    { profile: { kind: "project", projectId }, label: "Research", sizeBytes: 3 * 1024 * 1024 },
  ],
};

describe("BrowserProfilesSection", () => {
  it("creates a named profile only after an explicit person action and leaves selection unchanged", async () => {
    const user = userEvent.setup();
    const profile = {
      kind: "account" as const,
      profileId: "40000000-0000-4000-8000-000000000002" as never,
    };
    let created = false;
    const manageProfiles = vi.fn(
      async (command: BrowserProfilesCommand): Promise<BrowserProfilesResult> => {
        if (command.kind === "create-account") {
          created = true;
          return { kind: "browser-account-profile-created", profile, label: command.label };
        }
        return created
          ? {
              kind: "browser-profiles",
              profiles: [{ profile, label: "Work account", sizeBytes: 0 }],
            }
          : listing;
      },
    );
    render(<BrowserProfilesSection client={{ manageProfiles }} />);
    await user.click(await screen.findByRole("button", { name: "New account profile…" }));
    expect(created).toBe(false);
    await user.type(screen.getByRole("textbox", { name: "Profile name" }), "Work account");
    await user.click(screen.getByRole("button", { name: "Create profile" }));
    expect(await screen.findByText("Work account · 0 B")).toBeVisible();
    expect(manageProfiles).toHaveBeenCalledWith({ kind: "create-account", label: "Work account" });
    expect(screen.getByText(/Choose it explicitly in a Browser profile control/)).toBeVisible();
  });

  it("lists each stored profile with its size", async () => {
    const manageProfiles = vi.fn(async () => listing);
    render(<BrowserProfilesSection client={{ manageProfiles }} />);

    expect(await screen.findByText("Personal · 0 B")).toBeInTheDocument();
    expect(screen.getByText("Research · 3.0 MB")).toBeInTheDocument();
    expect(manageProfiles).toHaveBeenCalledWith({ kind: "list" });
  });

  it("signs out of a profile only after the person confirms, then lists again", async () => {
    const user = userEvent.setup();
    const manageProfiles = vi.fn(async (command: { kind: string }) =>
      command.kind === "clear"
        ? ({
            kind: "browser-profile-cleared",
            profile: { kind: "project", projectId },
            scope: "all",
          } as BrowserProfilesResult)
        : listing,
    );
    render(<BrowserProfilesSection client={{ manageProfiles }} />);
    await screen.findByText("Research · 3.0 MB");

    await user.click(screen.getByRole("button", { name: "Sign out of Research" }));
    expect(manageProfiles).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() =>
      expect(manageProfiles).toHaveBeenCalledWith({
        kind: "clear",
        profile: { kind: "project", projectId },
        scope: "all",
      }),
    );
    expect(await screen.findByText(/Signed out/)).toBeInTheDocument();
    await waitFor(() => expect(manageProfiles).toHaveBeenCalledTimes(3));
  });

  it("says in words why profiles are unavailable instead of listing nothing", async () => {
    const manageProfiles = vi.fn(
      async () =>
        ({
          kind: "browser-profiles-refused",
          reason: "profile-unavailable",
          message: "Browser profiles are kept by the Octant app, which is not running.",
        }) as BrowserProfilesResult,
    );
    render(
      <BrowserProfilesSection client={{ manageProfiles }} focusedSetting="browser-profiles" />,
    );

    const reason = await screen.findByText(
      "Browser profiles are kept by the Octant app, which is not running.",
    );
    // A link to a profile lands on the list when it has none.
    await waitFor(() =>
      expect(reason.closest('[data-setting-id="browser-accounts"]')).toHaveFocus(),
    );
    expect(screen.queryByRole("button", { name: /Sign out of/ })).not.toBeInTheDocument();
  });

  it("reports a refused clear rather than claiming it signed out", async () => {
    const user = userEvent.setup();
    const manageProfiles = vi.fn(async (command: { kind: string }) =>
      command.kind === "clear"
        ? ({
            kind: "browser-profiles-refused",
            reason: "profile-unavailable",
            message: "The profile could not be cleared.",
          } as BrowserProfilesResult)
        : listing,
    );
    render(<BrowserProfilesSection client={{ manageProfiles }} />);
    await screen.findByText("Personal · 0 B");

    await user.click(screen.getByRole("button", { name: "Sign out of Personal" }));
    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("The profile could not be cleared.")).toBeInTheDocument();
    expect(screen.queryByText(/^Signed out/)).not.toBeInTheDocument();
  });

  it("clears only the cookies after a confirmation", async () => {
    const user = userEvent.setup();
    const manageProfiles = vi.fn(async (command: { kind: string }) =>
      command.kind === "clear"
        ? ({
            kind: "browser-profile-cleared",
            profile: { kind: "personal" },
            scope: "cookies",
          } as BrowserProfilesResult)
        : listing,
    );
    render(<BrowserProfilesSection client={{ manageProfiles }} />);
    await screen.findByText("Personal · 0 B");

    await user.click(screen.getByRole("button", { name: "Clear cookies in Personal" }));
    expect(manageProfiles).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole("button", { name: "Clear cookies" }));

    await waitFor(() =>
      expect(manageProfiles).toHaveBeenCalledWith({
        kind: "clear",
        profile: { kind: "personal" },
        scope: "cookies",
      }),
    );
    expect(await screen.findByText(/Cookies cleared/)).toBeInTheDocument();
  });

  describe("importing cookies", () => {
    const sources: BrowserProfilesResult = {
      kind: "browser-cookie-sources",
      sources: [
        {
          browser: "chrome",
          label: "Google Chrome",
          profiles: [
            { id: "Default", label: "Person 1" },
            { id: "Profile 2", label: "Work" },
          ],
        },
        {
          browser: "firefox",
          label: "Firefox",
          profiles: [{ id: "Profiles/a.default", label: "default" }],
        },
      ],
    };

    function answering(importResult: BrowserProfilesResult) {
      return vi.fn(async (command: { kind: string }) =>
        command.kind === "import-sources"
          ? sources
          : command.kind === "import-cookies"
            ? importResult
            : listing,
      );
    }

    it("reads nothing until the person has picked a browser and profile and pressed Import", async () => {
      const user = userEvent.setup();
      const manageProfiles = answering({
        kind: "browser-cookies-imported",
        profile: { kind: "personal" },
        browser: "chrome",
        sourceProfile: "Default",
        imported: 41,
        skipped: 3,
      });
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");

      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));

      expect(await screen.findByText(/macOS will ask you to allow access/)).toBeInTheDocument();
      await waitFor(() => expect(manageProfiles).toHaveBeenCalledWith({ kind: "import-sources" }));
      expect(manageProfiles).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: "import-cookies" }),
      );

      await user.click(screen.getByRole("button", { name: "Import cookies" }));

      await waitFor(() =>
        expect(manageProfiles).toHaveBeenCalledWith({
          kind: "import-cookies",
          profile: { kind: "personal" },
          browser: "chrome",
          sourceProfile: "Default",
        }),
      );
      expect(
        await screen.findByText(
          "Imported 41 cookies from Google Chrome into Personal (3 left behind).",
        ),
      ).toBeInTheDocument();
    });

    it("imports one website's cookies only when the person chooses that and names the site", async () => {
      const user = userEvent.setup();
      const manageProfiles = answering({
        kind: "browser-cookies-imported",
        profile: { kind: "personal" },
        browser: "chrome",
        sourceProfile: "Default",
        imported: 4,
        skipped: 0,
        siteOnly: true,
      });
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");
      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));
      await screen.findByText(/macOS will ask you to allow access/);

      await user.click(screen.getByRole("combobox", { name: "What to import" }));
      await user.click(await screen.findByRole("option", { name: "One website only" }));
      expect(screen.getByRole("button", { name: "Import cookies" })).toBeDisabled();
      await user.type(
        screen.getByRole("textbox", { name: "Website to import cookies for" }),
        "github.com",
      );
      await user.click(screen.getByRole("button", { name: "Import cookies" }));

      await waitFor(() =>
        expect(manageProfiles).toHaveBeenCalledWith({
          kind: "import-cookies",
          profile: { kind: "personal" },
          browser: "chrome",
          sourceProfile: "Default",
          site: "github.com",
        }),
      );
      expect(
        await screen.findByText(
          "Imported 4 cookies for that site from Google Chrome into Personal.",
        ),
      ).toBeInTheDocument();
    });

    it("says plainly that nothing was imported when macOS access is refused", async () => {
      const user = userEvent.setup();
      const manageProfiles = answering({
        kind: "browser-profiles-refused",
        reason: "keychain-refused",
        message:
          "macOS did not allow Octant to read the browser's cookie key, so nothing was imported.",
      });
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");

      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));
      await user.click(await screen.findByRole("button", { name: "Import cookies" }));

      expect(
        await screen.findByText(/did not allow Octant to read the browser's cookie key/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^Imported/)).not.toBeInTheDocument();
    });

    it("says so when no other browser is on the Mac and offers no Import", async () => {
      const user = userEvent.setup();
      const manageProfiles = vi.fn(async (command: { kind: string }) =>
        command.kind === "import-sources"
          ? ({ kind: "browser-cookie-sources", sources: [] } as BrowserProfilesResult)
          : listing,
      );
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");

      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));

      expect(
        await screen.findByText("No other browser with cookies was found on this Mac."),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import cookies" })).toBeDisabled();
    });

    it("lets the person cancel without anything being read", async () => {
      const user = userEvent.setup();
      const manageProfiles = answering({
        kind: "browser-profiles-refused",
        reason: "source-not-found",
        message: "nope",
      });
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");

      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));
      await user.click(await screen.findByRole("button", { name: "Cancel" }));

      expect(manageProfiles).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: "import-cookies" }),
      );
    });

    it("guides the person through Full Disk Access when Safari needs it, while letting other browsers import right away", async () => {
      const user = userEvent.setup();
      const openFullDiskAccessSettings = vi.fn(async () => undefined);
      const revealAppInFinder = vi.fn(async () => undefined);
      const safariAndChrome: BrowserProfilesResult = {
        kind: "browser-cookie-sources",
        sources: [
          {
            browser: "safari",
            label: "Safari",
            profiles: [{ id: "default", label: "Default" }],
            access: "full-disk-access-required",
          },
          {
            browser: "chrome",
            label: "Google Chrome",
            profiles: [{ id: "Default", label: "Person 1" }],
          },
        ],
      };
      const manageProfiles = vi.fn(async (command: { kind: string }) =>
        command.kind === "import-sources"
          ? safariAndChrome
          : {
              kind: "browser-cookies-imported" as const,
              profile: { kind: "personal" as const },
              browser: "chrome" as const,
              sourceProfile: "Default",
              imported: 5,
              skipped: 0,
            },
      );

      render(
        <BrowserCookieImportDialog
          client={{ manageProfiles }}
          hostBridge={{ openFullDiskAccessSettings, revealAppInFinder }}
          onClose={vi.fn()}
          profile={{ profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 }}
        />,
      );

      // A ready browser is pre-selected ahead of a browser that still needs Full Disk Access.
      expect(await screen.findByRole("button", { name: "Import cookies" })).toBeEnabled();

      await user.click(screen.getByRole("combobox", { name: "Browser to import from" }));
      await user.click(await screen.findByRole("option", { name: "Safari" }));

      expect(
        await screen.findByText(/Full Disk Access is a broad macOS permission/),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Show in Finder" }));
      expect(revealAppInFinder).toHaveBeenCalledOnce();
      await user.click(screen.getByRole("button", { name: "Open System Settings" }));
      expect(openFullDiskAccessSettings).toHaveBeenCalledOnce();
      expect(manageProfiles).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: "import-cookies" }),
      );
    });

    it("opens on the browser and profile the Octant profile last imported from, and on no other profile's", async () => {
      const user = userEvent.setup();
      const manageProfiles = answering({
        kind: "browser-cookies-imported",
        profile: { kind: "personal" },
        browser: "chrome",
        sourceProfile: "Profile 2",
        imported: 9,
        skipped: 0,
      });
      const imports = () =>
        manageProfiles.mock.calls
          .map(([command]) => command)
          .filter((command) => command.kind === "import-cookies");
      render(<BrowserProfilesSection client={{ manageProfiles }} />);
      await screen.findByText("Personal · 0 B");

      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));
      await user.click(await screen.findByRole("combobox", { name: "Profile to import from" }));
      await user.click(await screen.findByRole("option", { name: "Work" }));
      // One profile to import into: the dialog asks nothing about it.
      expect(screen.queryByRole("combobox", { name: "Octant profile to import into" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Import cookies" }));
      await screen.findByText("Imported 9 cookies from Google Chrome into Personal.");

      // The next import into Personal starts from Chrome's Work profile.
      await user.click(screen.getByRole("button", { name: "Import cookies into Personal" }));
      await screen.findByRole("combobox", { name: "Profile to import from" });
      await user.click(screen.getByRole("button", { name: "Import cookies" }));
      await waitFor(() => expect(imports()).toHaveLength(2));
      expect(imports()[1]).toEqual({
        kind: "import-cookies",
        profile: { kind: "personal" },
        browser: "chrome",
        sourceProfile: "Profile 2",
      });

      // Research imported nothing yet, so it starts from the first profile listed.
      await user.click(screen.getByRole("button", { name: "Import cookies into Research" }));
      await screen.findByRole("combobox", { name: "Profile to import from" });
      await user.click(screen.getByRole("button", { name: "Import cookies" }));
      await waitFor(() => expect(imports()).toHaveLength(3));
      expect(imports()[2]).toEqual({
        kind: "import-cookies",
        profile: { kind: "project", projectId },
        browser: "chrome",
        sourceProfile: "Default",
      });
    });

    it("asks which Octant profile takes the cookies where several are offered, and starts from that profile's last source", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      rememberCookieImport(
        { kind: "project", projectId },
        {
          browser: "chrome",
          browserLabel: "Google Chrome",
          sourceProfile: "Profile 2",
          sourceProfileLabel: "Work",
          whole: true,
        },
      );
      const manageProfiles = answering({
        kind: "browser-cookies-imported",
        profile: { kind: "project", projectId },
        browser: "chrome",
        sourceProfile: "Default",
        imported: 2,
        skipped: 0,
      });
      const personal = { profile: { kind: "personal" as const }, label: "Personal", sizeBytes: 0 };
      const research = {
        profile: { kind: "project" as const, projectId },
        label: "Research",
        sizeBytes: 0,
      };
      render(
        <BrowserCookieImportDialog
          client={{ manageProfiles }}
          onClose={onClose}
          profile={personal}
          profiles={[personal, research]}
        />,
      );

      expect(await screen.findByText("Import cookies into Personal")).toBeVisible();
      await user.click(
        await screen.findByRole("combobox", { name: "Octant profile to import into" }),
      );
      await user.click(await screen.findByRole("option", { name: "Into Research" }));
      expect(await screen.findByText("Import cookies into Research")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Import cookies" }));

      // Personal imported nothing yet; Research last took Chrome's Work profile.
      await waitFor(() =>
        expect(manageProfiles).toHaveBeenCalledWith({
          kind: "import-cookies",
          profile: { kind: "project", projectId },
          browser: "chrome",
          sourceProfile: "Profile 2",
        }),
      );
      expect(onClose).toHaveBeenCalledWith(
        "Imported 2 cookies from Google Chrome into Research.",
        true,
      );
    });

    it("pre-fills One website only when opened from an active Browser page", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const manageProfiles = vi.fn(async (command: { kind: string }) =>
        command.kind === "import-sources"
          ? {
              kind: "browser-cookie-sources" as const,
              sources: [
                {
                  browser: "safari" as const,
                  label: "Safari",
                  profiles: [{ id: "default", label: "Default" }],
                },
              ],
            }
          : {
              kind: "browser-cookies-imported" as const,
              profile: { kind: "personal" as const },
              browser: "safari" as const,
              sourceProfile: "default",
              imported: 6,
              skipped: 0,
              siteOnly: true,
            },
      );

      render(
        <BrowserCookieImportDialog
          client={{ manageProfiles }}
          initialSite="github.com"
          onClose={onClose}
          profile={{ profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 }}
        />,
      );

      const siteInput = await screen.findByRole("textbox", {
        name: "Website to import cookies for",
      });
      expect(siteInput).toHaveValue("github.com");
      await user.click(screen.getByRole("button", { name: "Import cookies" }));

      await waitFor(() =>
        expect(manageProfiles).toHaveBeenCalledWith({
          kind: "import-cookies",
          profile: { kind: "personal" },
          browser: "safari",
          sourceProfile: "default",
          site: "github.com",
        }),
      );
      expect(onClose).toHaveBeenCalledWith(
        "Imported 6 cookies for that site from Safari into Personal.",
        true,
      );
    });
  });
});
