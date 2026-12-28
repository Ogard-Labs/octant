import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import type { OctantCommand } from "../palette/commandModel";
import { ShellDialogHost, type ShellDialogHostProps } from "./ShellDialogHost";

// The wizard is fetched on demand, and importing its module is the launch cost
// this host exists to avoid once first run has been answered. Counting the
// import is the only way to observe that from here.
// Factories run once per module, while Vitest clears mock calls before each test.
const { imports, mountedOnboarding } = vi.hoisted(() => ({
  imports: { onboarding: 0, whatsNew: 0 },
  mountedOnboarding: vi.fn(),
}));
// The release dialogs load only once notes are due or asked for; like the
// wizard, counting the import is how this host's launch cost is observed.
vi.mock("../settings/WhatsNewAfterUpdate", async () => {
  imports.whatsNew += 1;
  return {
    WhatsNewAfterUpdate: (props: { readonly controller: { readonly notesOpen: boolean } }) =>
      props.controller.notesOpen ? <div role="dialog" aria-label="What's new" /> : null,
  };
});
vi.mock("../onboarding/FirstRunOnboarding", async () => {
  imports.onboarding += 1;
  const { useEffect } = await import("react");
  return {
    // Like the real surface, it draws nothing while it is not visible but keeps
    // whatever it holds; a mount is what would reset the step it was left on.
    FirstRunOnboarding: (props: { readonly controller: { readonly visible: boolean } }) => {
      useEffect(() => {
        mountedOnboarding();
      }, []);
      return props.controller.visible ? <div data-testid="first-run" /> : null;
    },
  };
});

const ZEN_TOGGLE: OctantCommand = {
  id: "workspace:zen-mode",
  title: "Toggle Zen desk",
  group: "Workspace",
  action: { kind: "run", run: () => undefined },
};

describe("ShellDialogHost", () => {
  it("opens the command palette from its chord while Zen is active", async () => {
    const user = userEvent.setup();
    render(
      <OctantCommandProvider commands={[ZEN_TOGGLE]}>
        <ShellDialogHost {...hostProps()} zenActive />
      </OctantCommandProvider>,
    );

    // Off a Mac, the palette's Mod is Control.
    await user.keyboard("{Control>}k{/Control}");
    expect(
      await screen.findByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).toBeInTheDocument();
  });

  it.each(["work", "code"] as const)(
    "tells a %s search that its archived threads could not be read",
    async (mode) => {
      render(
        <OctantCommandProvider commands={[]}>
          <ShellDialogHost
            {...hostProps()}
            mode={mode}
            searchOpen
            searchQuery="report"
            searchArchivedListing="unavailable"
          />
        </OctantCommandProvider>,
      );

      expect(
        await screen.findByText(
          "Archived threads are unavailable, so no Archived group can be shown.",
        ),
      ).toBeInTheDocument();
    },
  );

  it("leaves the first-run wizard unfetched once first run has been answered", async () => {
    render(
      <OctantCommandProvider commands={[]}>
        <ShellDialogHost {...hostProps()} />
      </OctantCommandProvider>,
    );

    // `waitFor` would pass on the first tick, before a deferred import had any
    // chance to evaluate; settling them is what makes the absence meaningful.
    await vi.dynamicImportSettled();
    expect(screen.queryByTestId("first-run")).not.toBeInTheDocument();
    expect(imports.onboarding).toBe(0);
  });

  it("fetches no release dialog on a launch with no notes due, and opens the notes once they are asked for", async () => {
    const host = (notesOpen: boolean) => {
      const props = hostProps();
      return (
        <OctantCommandProvider commands={[]}>
          <ShellDialogHost {...props} whatsNew={{ ...props.whatsNew, notesOpen }} />
        </OctantCommandProvider>
      );
    };
    const { rerender } = render(host(false));
    await vi.dynamicImportSettled();
    expect(imports.whatsNew).toBe(0);

    rerender(host(true));
    expect(await screen.findByRole("dialog", { name: "What's new" })).toBeInTheDocument();
  });

  it("keeps the first-run draft while Project create covers it, so it returns to the step it left", async () => {
    const host = (controller: { readonly visible: boolean; readonly pending: boolean }) => {
      const props = hostProps();
      return (
        <OctantCommandProvider commands={[]}>
          <ShellDialogHost
            {...props}
            firstRun={{ ...props.firstRun, controller: controller as never }}
          />
        </OctantCommandProvider>
      );
    };
    const { rerender } = render(host({ visible: true, pending: true }));
    expect(await screen.findByTestId("first-run")).toBeInTheDocument();

    // "Create a memory Project" on the readiness step opens Project create over it.
    rerender(host({ visible: false, pending: true }));
    expect(screen.queryByTestId("first-run")).not.toBeInTheDocument();
    rerender(host({ visible: true, pending: true }));

    expect(await screen.findByTestId("first-run")).toBeInTheDocument();
    expect(mountedOnboarding).toHaveBeenCalledOnce();
  });
});

function hostProps(): ShellDialogHostProps {
  return {
    announcement: "",
    announcementSequence: 0,
    createOpen: false,
    firstRunStatus: undefined,
    tourBlocked: false,
    whatsNew: {
      announcements: undefined,
      card: undefined,
      document: undefined,
      notesOpen: false,
      restoreFocus: { current: null },
      closeNotes: vi.fn(),
      dismiss: vi.fn(),
      openNotes: vi.fn(),
    },
    folderBrowseClient: { browse: vi.fn(), select: vi.fn() } as never,
    firstRun: {
      controller: {
        visible: false,
        pending: false,
        status: "complete",
        currentStep: "providers",
        canContinue: false,
        busy: false,
        finish: vi.fn(),
        goBack: vi.fn(),
        goTo: vi.fn(),
      },
      onOpenProviderSettings: vi.fn(),
      onRescan: vi.fn(),
      onSelectModel: vi.fn(),
      folderThreadsEnabled: true,
      workModelGroups: [],
      codeModelGroups: [],
      projects: [],
      onCreateProject: vi.fn(),
      onStartThread: vi.fn(),
      readiness: { overall: "ready" } as never,
      scanning: false,
    } as never,
    hostId: "local",
    mode: "chat",
    onCloseCreate: vi.fn(),
    onCloseSearch: vi.fn(),
    onCreateProject: vi.fn(),
    onCreatedProject: vi.fn(),
    onOpenCodeSearchFile: vi.fn(),
    onOpenSearchHit: vi.fn(),
    onSearchQueryChange: vi.fn(),
    projectAnnouncement: "",
    projectAnnouncementSequence: 0,
    searchArchivedListing: "ready",
    searchListing: "ready",
    searchOpen: false,
    searchQuery: "",
    searchProjects: [],
    searchThreads: [],
    zenActive: false,
  } as ShellDialogHostProps;
}

it("resumes saved Computer use setup in Settings after onboarding was answered, only once per launch", () => {
  const props = hostProps();
  const onOpenSettings = vi.fn();
  const capabilities = {
    helpers: {
      current: vi.fn(async () => {
        throw new Error("unused");
      }),
    },
    memory: {
      read: vi.fn(async () => {
        throw new Error("unused");
      }),
    },
    computerUse: { enabled: true, automaticUpdates: false, setupPending: true },
    onOpenSettings,
  };
  const shell = (loaded: boolean, desktop = true) => (
    <OctantCommandProvider commands={[]}>
      <ShellDialogHost
        {...props}
        firstRun={{
          ...props.firstRun,
          ...(loaded
            ? {
                capabilities: {
                  ...capabilities,
                  bridge: desktop ? { testComputerUse: vi.fn() } : {},
                },
              }
            : {}),
        }}
      />
    </OctantCommandProvider>
  );
  const { rerender, unmount } = render(shell(false));
  expect(onOpenSettings).not.toHaveBeenCalled();
  rerender(shell(true));
  expect(onOpenSettings).toHaveBeenCalledExactlyOnceWith({
    section: "computer-use",
    setting: "computer-use-setup",
  });
  rerender(shell(true));
  expect(onOpenSettings).toHaveBeenCalledOnce();
  expect(screen.queryByTestId("first-run")).not.toBeInTheDocument();
  unmount();
  onOpenSettings.mockClear();
  render(shell(true, false));
  expect(onOpenSettings).not.toHaveBeenCalled();
});
