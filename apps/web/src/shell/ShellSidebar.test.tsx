import { decodeWindowId, type ShellSettings } from "@octant/contracts/shell";
import { defaultShellSettings, defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { ALL_ENVIRONMENTS } from "@octant/client-runtime/environment-selection";
import type { FederatedHostState } from "@octant/client-runtime";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { useState } from "react";
import { ShellSidebar } from "./ShellSidebar";
import {
  buildSidebarSearchResults,
  type SidebarSearchRow,
  type ThreadSearchContentHit,
  type ThreadSearchThread,
} from "./threadSearchViewModel";
import { useTranscriptSearch, type TranscriptSearchAnswer } from "./useTranscriptSearch";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");

/** The compose button in the sidebar's head. */
function bandButton(name: string): HTMLElement {
  const band = document.querySelector<HTMLElement>(".sidebar__head");
  if (band === null) throw new Error("the list's head is missing");
  return within(band).getByRole("button", { name });
}

describe("ShellSidebar", () => {
  it("names the app at the foot of the list", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const sidebar = (railBeside: boolean) => (
      <ShellSidebar
        applicationIdentity={{ flavor: "nightly", productName: "Octant Nightly" }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Project threads">Project threads</nav>}
        railBeside={railBeside}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />
    );
    const { rerender } = render(sidebar(true));
    const list = screen.getByRole("complementary", { name: "Octant sidebar" });
    const identity = within(list).getByLabelText("Octant Nightly");
    expect(identity).toHaveTextContent("Octant");
    expect(within(identity).getByText("Nightly")).toHaveAttribute("data-variant", "secondary");
    expect(identity.querySelector("button, a, [tabindex]")).toBeNull();
    const isLast = (element: HTMLElement) =>
      element.closest(".sidebar__application-identity")?.nextElementSibling === null &&
      list.querySelector(".sidebar__primary")?.lastElementChild ===
        element.closest(".sidebar__application-identity");
    // Outside the part that scrolls, so a long list never pushes it away.
    expect(isLast(identity)).toBe(true);
    expect(list.querySelector(".sidebar__content")).not.toContainElement(identity);

    const footer = identity.closest(".sidebar__application-identity") as HTMLElement;
    await user.click(within(footer).getByRole("button", { name: "Keyboard shortcuts" }));
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "keybindings" });
    await user.click(within(footer).getByRole("button", { name: "Open settings" }));
    expect(onOpenSettings).toHaveBeenLastCalledWith();

    // With no rail beside it the list ends with the person's own row, and the name still follows.
    rerender(sidebar(false));
    const account = screen.getByRole("button", { name: "Account menu, Set your name" });
    const named = screen.getByLabelText("Octant Nightly");
    expect(isLast(named)).toBe(true);
    expect(account.compareDocumentPosition(named)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows no data label beside the Nightly label when Nightly runs on its own data", () => {
    render(
      <ShellSidebar
        applicationIdentity={{
          flavor: "nightly",
          productName: "Octant Nightly",
          data: "test-data",
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );
    const identity = screen.getByLabelText("Octant Nightly");
    expect(within(identity).queryByText("Test data")).toBeNull();
    expect(within(identity).getByText("Nightly")).toBeTruthy();
  });

  it("restores the saved sidebar decoration after workspace coverage ends", () => {
    const props = {
      projectSection: <nav aria-label="Project threads">Project threads</nav>,
      onAddFolder: vi.fn(),
      onOpenNavigator: vi.fn(),
      onOpenSettings: vi.fn(),
      onSelectMode: vi.fn(),
      settings: defaultShellSettings(),
      workspace: defaultWindowWorkspace(windowId),
      backgroundFetcher: vi.fn(),
      resolvedSidebarBackground: {
        kind: "preset" as const,
        backgroundCss: "linear-gradient(red, blue)",
        backgroundId: null,
        overlayColor: "#1a1a1c",
        overlayOpacity: 50,
        vibrancyMode: "off" as const,
      },
    };
    const { container, rerender } = render(
      <ShellSidebar {...props} backgroundCoveredByWorkspace />,
    );
    expect(container.querySelector("[data-octant-sidebar-background]")).toBeNull();
    rerender(<ShellSidebar {...props} backgroundCoveredByWorkspace={false} />);
    expect(container.querySelector("[data-octant-sidebar-background]")).not.toBeNull();
  });

  it("renders the Projects collection as a dedicated sidebar pane", () => {
    const { container } = render(
      <ShellSidebar
        activeDestination="projects"
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Project threads">Project threads</nav>}
        projectsDirectory={<nav aria-label="Projects">All Projects</nav>}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    const projectsPane = screen.getByRole("region", { name: "Projects sidebar" });
    expect(sidebar).toHaveClass("sidebar--projects");
    expect(sidebar).toContainElement(projectsPane);
    expect(projectsPane).toContainElement(screen.getByRole("navigation", { name: "Projects" }));
    expect(container.querySelector(".sidebar__primary")).not.toContainElement(projectsPane);
    expect(screen.queryByRole("navigation", { name: "Project threads" })).toBeNull();
  });

  it("leaves the window's own controls to the window and starts with the list's head", () => {
    const { container } = render(
      <ShellSidebar
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSearch={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    // The window draws Hide sidebar, Back and Forward at one place in both
    // sidebar states, so a copy here would draw them twice.
    for (const name of ["Hide sidebar", "Show sidebar", "Back", "Forward"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(container.querySelector(".sidebar__primary")?.firstElementChild).toBe(
      container.querySelector(".sidebar__content"),
    );
    expect(container.querySelector(".window-drag-region")).toBeNull();
    // A release build has no second name to give, so nothing is kept for it.
    expect(container.querySelector(".sidebar__application-identity")).toBeNull();
    expect(container.querySelector(".sidebar__head")).toContainElement(
      screen.getByRole("button", { name: "Search" }),
    );
  });

  it("exposes Work destinations backed by exact actions, including the Board", async () => {
    const user = userEvent.setup();
    const actions = {
      "new-work-thread": vi.fn(),
      automations: vi.fn(),
      plugins: vi.fn(),
      "thread-board": vi.fn(),
    };
    render(
      <ShellSidebar
        automationsEnabled={false}
        workNavigation={{ actions }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "work" }}
      />,
    );

    // One way to start a thread from the list: the button in its head. A row
    // under it said the same thing with the same icon (maintainer, 2026-12-03).
    expect(screen.getAllByRole("button", { name: "New thread" })).toHaveLength(1);
    await user.click(bandButton("New thread"));
    await user.click(screen.getByRole("button", { name: "Board" }));
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Plugins" }));
    expect(actions["new-work-thread"]).toHaveBeenCalledOnce();
    expect(actions.plugins).toHaveBeenCalledOnce();
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Pull requests" })).not.toBeInTheDocument();
  });

  it("exposes Code destinations backed by exact actions", async () => {
    const user = userEvent.setup();
    const actions = {
      "new-code-thread": vi.fn(),
      automations: vi.fn(),
      plugins: vi.fn(),
      "thread-board": vi.fn(),
      "pull-requests": vi.fn(),
    };
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{ actions }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    await user.click(bandButton("New thread"));
    for (const label of ["Board", "Pull requests"]) {
      await user.click(screen.getByRole("button", { name: label }));
    }
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Plugins" }));
    expect(actions["new-code-thread"]).toHaveBeenCalledOnce();
    expect(actions.automations).not.toHaveBeenCalled();
    expect(actions.plugins).toHaveBeenCalledOnce();
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
    expect(actions["pull-requests"]).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Issues" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Automations" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Threads" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Linear" })).not.toBeInTheDocument();
  });

  it("omits Linear when the plugin is not effective even if an action is wired", () => {
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{ actions: { "linear-issues": vi.fn() } }}
        firstPartyPluginsEffective={new Map([["linear-integration", false]])}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Linear" })).not.toBeInTheDocument();
  });

  it("shows Linear in Code only when the plugin is effective and the action is wired", async () => {
    const user = userEvent.setup();
    const openLinear = vi.fn();
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{ actions: { "linear-issues": openLinear } }}
        firstPartyPluginsEffective={new Map([["linear-integration", true]])}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Linear" }));
    expect(openLinear).toHaveBeenCalledOnce();
  });

  it("shows Issues only when the contribution, action, and issues-read capability are all present", async () => {
    const user = userEvent.setup();
    const openIssues = vi.fn();
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{
          actions: {
            "new-code-thread": vi.fn(),
            "github-issues": openIssues,
            "pull-requests": vi.fn(),
            "thread-board": vi.fn(),
          },
        }}
        githubIssuesReadAvailable
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Issues" }));
    expect(openIssues).toHaveBeenCalledOnce();
  });

  it("hides Issues but keeps Pull requests when the GitHub plugin is not effective", () => {
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{
          actions: {
            "new-code-thread": vi.fn(),
            "github-issues": vi.fn(),
            "pull-requests": vi.fn(),
            "thread-board": vi.fn(),
          },
        }}
        firstPartyPluginsEffective={
          new Map([
            ["board", true],
            ["github-integration", false],
            ["appearance-pack", true],
            ["preview-viewers", true],
          ])
        }
        githubIssuesReadAvailable
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Issues" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pull requests" })).toBeInTheDocument();
  });

  it("hides Issues when issues-read is not available", () => {
    render(
      <ShellSidebar
        automationsEnabled={false}
        codeNavigation={{
          actions: {
            "new-code-thread": vi.fn(),
            "github-issues": vi.fn(),
            "pull-requests": vi.fn(),
            "thread-board": vi.fn(),
          },
        }}
        githubIssuesReadAvailable={false}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Issues" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pull requests" })).toBeInTheDocument();
  });

  it("keeps Automations hidden when the gate prop is off and reveals it when the gate flips", async () => {
    const user = userEvent.setup();
    const automations = vi.fn();
    const sidebar = (automationsEnabled?: boolean) => (
      <ShellSidebar
        {...(automationsEnabled === undefined ? {} : { automationsEnabled })}
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), automations } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />
    );

    // Explicit false overrides the production gate so the prop still controls
    // visibility even when AUTOMATION_CENTER_NAVIGATION_ENABLED is true.
    const gated = render(sidebar(false));
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    expect(screen.queryByRole("menuitem", { name: "Automations" })).not.toBeInTheDocument();
    gated.unmount();

    render(sidebar(true));
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Automations" }));
    expect(automations).toHaveBeenCalledOnce();
  });

  it("keeps Code threads under Projects rather than a dead Threads destination", () => {
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Nested project threads live here</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    // Mode navigation carries actions only; every thread row comes from the
    // Project section, so the sidebar cannot render a thread list twice.
    expect(screen.queryByRole("button", { name: "Threads" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
  });

  it.each(["chat", "work", "code"] as const)(
    "keeps %s navigation compact, truthful, and keyboard operable",
    async (mode) => {
      const user = userEvent.setup();
      const onAddFolder = vi.fn();
      const onOpenSearch = vi.fn();
      const onOpenSettings = vi.fn();
      const workspace = { ...defaultWindowWorkspace(windowId), activeMode: mode };
      // Chat and Work are one visible mode, so a Chat thread's sidebar reads Work.
      const modeLabel = mode === "code" ? "Code" : "Work";
      const { container } = render(
        <ShellSidebar
          {...(mode === "work"
            ? { workNavigation: { actions: { "new-work-thread": vi.fn() } } }
            : {})}
          {...(mode === "code"
            ? { codeNavigation: { actions: { "new-code-thread": vi.fn() } } }
            : {})}
          {...(mode === "chat" ? { chatNavigation: { actions: { "new-chat": vi.fn() } } } : {})}
          onAddFolder={onAddFolder}
          onOpenNavigator={vi.fn()}
          onOpenSearch={onOpenSearch}
          onOpenSettings={onOpenSettings}
          onSelectMode={vi.fn()}
          projectSection={<nav aria-label="Projects">Project navigation</nav>}
          settings={defaultShellSettings()}
          workspace={workspace}
        />,
      );

      const modes = screen.getByRole("group", { name: "Workspace mode" });
      expect(within(modes).getByRole("button", { name: modeLabel })).toHaveAttribute(
        "aria-current",
        "page",
      );
      const search = screen.getByRole("button", { name: "Search" });
      const projects = screen.getByRole("navigation", { name: "Projects" });
      // The foot of the sidebar names the person, and their settings are one
      // of the places their own row leads to.
      const profile = screen.getByRole("button", { name: "Account menu, Set your name" });

      // The head's first row finds and starts; the mode switch ends its second.
      expect(search.compareDocumentPosition(modes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(modes.compareDocumentPosition(projects)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(projects.compareDocumentPosition(profile)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(container.querySelector(".sidebar__utility--filled")).toBeNull();
      expect(search).toHaveClass("shell-icon-button");
      expect(search).not.toHaveTextContent("Search");
      expect(search).toHaveAttribute("data-navigation-id", "search");
      expect(screen.queryByRole("button", { name: "Add folder" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New Chat Project" })).not.toBeInTheDocument();

      await user.click(search);
      expect(onOpenSearch).toHaveBeenCalledOnce();
      await user.click(profile);
      await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
      expect(onOpenSettings).toHaveBeenCalledOnce();
    },
  );

  it("omits disabled modes instead of rendering unavailable controls", () => {
    render(
      <ShellSidebar
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{ ...defaultShellSettings(), chatEnabled: false, workEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("group", { name: "Workspace mode" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Workspace mode, Code" })).not.toBeInTheDocument();
    // With one mode there is nothing to switch, so the head draws no switch and
    // no label in its place.
    expect(screen.queryByText("Code")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Chat" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Work" })).not.toBeInTheDocument();
  });

  it("keeps New chat available while Chat is reconnecting or unauthorized", () => {
    const onNewChat = vi.fn();
    render(
      <ShellSidebar
        chatErrorMessage="Chat request is unauthorized."
        chatNavigation={{ actions: { "new-chat": onNewChat } }}
        chatStatus="disconnected"
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Projects</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "chat" }}
      />,
    );

    expect(bandButton("New chat")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Chat request is unauthorized.");
  });

  it("surfaces Chat setup failures and offers a direct Settings path", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <ShellSidebar
        chatErrorMessage="Configure a default Chat provider and model before creating a conversation."
        chatNavigation={{ actions: { "new-chat": vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "chat" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Configure a default Chat provider and model before creating a conversation.",
    );
    await user.click(screen.getByRole("button", { name: "Open Chat settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("puts Search and New chat on the head's first row and the list's view control on its second", () => {
    window.localStorage.clear();
    const newChat = vi.fn();
    const { container } = render(
      <ShellSidebar
        chatNavigation={{ actions: { "new-chat": newChat } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={
          <ProjectSidebarSection
            archivedProjects={[]}
            availabilityByProject={new Map()}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={vi.fn()}
            projects={[]}
            threads={[{ threadId: "thread-one", title: "Planning" }]}
          />
        }
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    const chrome = container.querySelector(".sidebar__head");
    const search = screen.getByRole("button", { name: "Search" });
    const create = bandButton("New chat");
    expect(chrome).toContainElement(search);
    expect(chrome).toContainElement(create);
    expect(search).toHaveClass("shell-icon-button");
    expect(search.querySelector("svg")).toHaveAttribute("width", "16");
    // The header's button is the list's one New chat control: no row repeats it.
    expect(screen.getAllByRole("button", { name: "New chat" })).toHaveLength(1);
    fireEvent.click(create);
    expect(newChat).toHaveBeenCalledOnce();
    // With no Project views to filter, the arrangement choice sits behind its
    // own glyph. The list hands it up into the head's second row, before the
    // mode switch, so the list itself starts with its rows.
    const listView = screen.getByRole("button", { name: "Thread list view" });
    expect(container.querySelector(".sidebar__head-scope-slot")).toContainElement(listView);
    expect(
      listView.compareDocumentPosition(screen.getByRole("group", { name: "Workspace mode" })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("offers no Projects/Activity switch before there is a Project or thread to arrange", () => {
    window.localStorage.clear();
    render(
      <ShellSidebar
        chatNavigation={{ actions: { "new-chat": vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={
          <ProjectSidebarSection
            archivedProjects={[]}
            availabilityByProject={new Map()}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={vi.fn()}
            projects={[]}
            threads={[]}
          />
        }
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    expect(screen.queryByRole("button", { name: "Thread list view" })).not.toBeInTheDocument();
  });

  it("moves Inbox and Board into count tiles, and brings the rows back when tiles are off", async () => {
    const user = userEvent.setup();
    const actions = { "new-code-thread": vi.fn(), inbox: vi.fn(), "thread-board": vi.fn() };
    const onOpenReview = vi.fn();
    const onOpenDone = vi.fn();
    const sidebar = (settings: ShellSettings) => (
      <ShellSidebar
        codeNavigation={{ actions }}
        countTiles={{ running: 2, toReview: 1, doneToday: 4, onOpenReview, onOpenDone }}
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={settings}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />
    );
    const { rerender } = render(sidebar(defaultShellSettings()));

    const tiles = screen.getByRole("group", { name: "Thread counts" });
    // A wide window whose rail is off keeps the tiles; rows are for narrow ones.
    expect(tiles).not.toHaveClass("sidebar-tiles--rows");
    expect(tiles.querySelector(".sidebar-tile__top")).not.toBeNull();
    for (const name of ["Inbox, 3", "Running, 2", "To review, 1", "Done today, 4"]) {
      expect(within(tiles).getByRole("button", { name })).toBeVisible();
    }
    expect(screen.getAllByRole("button", { name: /^Inbox/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Board" })).not.toBeInTheDocument();
    await user.click(within(tiles).getByRole("button", { name: "Inbox, 3" }));
    await user.click(within(tiles).getByRole("button", { name: "Running, 2" }));
    await user.click(within(tiles).getByRole("button", { name: "To review, 1" }));
    await user.click(within(tiles).getByRole("button", { name: "Done today, 4" }));
    expect(actions.inbox).toHaveBeenCalledOnce();
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
    expect(onOpenReview).toHaveBeenCalledOnce();
    expect(onOpenDone).toHaveBeenCalledOnce();

    rerender(sidebar({ ...defaultShellSettings(), sidebarCountTiles: false }));
    expect(screen.queryByRole("group", { name: "Thread counts" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inbox, 3 waiting" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Board" })).toBeVisible();
  });

  it.each([
    ["the phone drawer", 600],
    ["a window at the rail's breakpoint", 960],
  ])("shows the four destinations as rows with their counts in %s", async (_name, width) => {
    const user = userEvent.setup();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0) >= width,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const actions = { "new-code-thread": vi.fn(), inbox: vi.fn(), "thread-board": vi.fn() };
      render(
        <ShellSidebar
          codeNavigation={{ actions }}
          countTiles={{
            running: 2,
            toReview: 1,
            doneToday: 4,
            onOpenReview: vi.fn(),
            onOpenDone: vi.fn(),
          }}
          inboxCount={3}
          onAddFolder={vi.fn()}
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          onSelectMode={vi.fn()}
          projectSection={<nav aria-label="Projects">Project navigation</nav>}
          settings={defaultShellSettings()}
          workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
        />,
      );

      const group = screen.getByRole("group", { name: "Thread counts" });
      expect(group).toHaveClass("sidebar-tiles--rows");
      for (const [name, label, count] of [
        ["Inbox, 3", "Inbox", "3"],
        ["Running, 2", "Running", "2"],
        ["To review, 1", "To review", "1"],
        ["Done today, 4", "Done today", "4"],
      ] as const) {
        const row = within(group).getByRole("button", { name });
        expect(row).toHaveTextContent(`${label}${count}`);
        expect(row.querySelector(".sidebar-tile__top")).toBeNull();
      }
      await user.click(within(group).getByRole("button", { name: "Inbox, 3" }));
      expect(actions.inbox).toHaveBeenCalledOnce();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("always shows the thread search at the head, whatever the stored presentation says", () => {
    const sidebar = (settings: ShellSettings) => (
      <SearchingSidebar search={vi.fn(async () => NO_HITS)} settings={settings} />
    );
    const { rerender } = render(sidebar(defaultShellSettings()));
    // The field is the head's first control; no icon opens or closes it.
    expect(screen.getByRole("combobox", { name: "Search threads" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Search" })).not.toBeInTheDocument();
    // The setting that once chose between an icon and a field is stored still
    // and read no more.
    for (const sidebarSearchPresentation of ["icon", "field"] as const) {
      rerender(sidebar({ ...defaultShellSettings(), sidebarSearchPresentation }));
      expect(screen.getByRole("combobox", { name: "Search threads" })).toBeVisible();
    }
  });

  describe("thread search", () => {
    // The results load with the first search; loaded here, they draw before
    // the host's pause ends, as they do once a window has searched.
    beforeAll(async () => {
      await import("./SidebarSearchResultsList");
    });

    it("narrows by title at once and adds message matches after a pause", async () => {
      const user = userEvent.setup();
      const search = vi.fn(async () => ({ hits: [BUDGET_HIT], truncated: false }));
      render(<SearchingSidebar search={search} />);

      await user.type(screen.getByRole("combobox", { name: "Search threads" }), "plan");
      // The title match needs no answer from the host, and the list it stands
      // in for is kept but not shown.
      expect(await screen.findByRole("option", { name: /Release plan/ })).toBeVisible();
      expect(screen.getByText("Project navigation")).not.toBeVisible();
      expect(search).not.toHaveBeenCalled();

      const budget = await screen.findByRole("option", { name: /Budget review/ });
      expect(search).toHaveBeenCalledTimes(1);
      expect(within(budget).getByText("plan", { selector: "mark" })).toBeVisible();
      expect(budget).toHaveTextContent("Release");
      expect(screen.getByText("2 threads · 2 matches")).toBeVisible();
    });

    it("abandons a search the person typed past", async () => {
      const user = userEvent.setup();
      const signals: AbortSignal[] = [];
      const search = vi.fn(
        (_query: string, signal: AbortSignal) =>
          new Promise<TranscriptSearchAnswer>(() => {
            signals.push(signal);
          }),
      );
      render(<SearchingSidebar search={search} />);
      const field = screen.getByRole("combobox", { name: "Search threads" });

      await user.type(field, "pl");
      await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
      await user.type(field, "a");
      await waitFor(() => expect(search).toHaveBeenCalledTimes(2));

      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);
      expect(screen.getByText("Searching messages…")).toBeVisible();
    });

    it("tells the open thread from the row the keyboard is on", async () => {
      const user = userEvent.setup();
      render(
        <SearchingSidebar
          openThreadKey={`work:${BUDGET_HIT.threadId}`}
          search={vi.fn(async () => ({ hits: [BUDGET_HIT], truncated: false }))}
        />,
      );
      const field = screen.getByRole("combobox", { name: "Search threads" });
      await user.type(field, "plan");
      const budget = await screen.findByRole("option", { name: /Budget review/ });
      const release = screen.getByRole("option", { name: /Release plan/ });

      // Arrows move without opening, and the open thread keeps its own mark.
      await user.keyboard("{ArrowDown}");
      expect(release).toHaveAttribute("aria-selected", "true");
      expect(release).not.toHaveAttribute("data-open");
      expect(field).toHaveAttribute("aria-activedescendant", release.id);
      expect(budget).toHaveAttribute("data-open", "true");
      expect(budget).toHaveAttribute("aria-selected", "false");

      await user.keyboard("{End}");
      expect(budget).toHaveAttribute("aria-selected", "true");
      expect(field).toHaveAttribute("aria-activedescendant", budget.id);
    });

    it("opens the first result on Enter and the full search when nothing matched", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const onShowAll = vi.fn();
      render(
        <SearchingSidebar
          onOpen={onOpen}
          onShowAll={onShowAll}
          search={vi.fn(async () => NO_HITS)}
        />,
      );
      const field = screen.getByRole("combobox", { name: "Search threads" });

      await user.type(field, "plan{Enter}");
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Release plan" }));

      await user.clear(field);
      await user.type(field, "zebra{Enter}");
      expect(screen.queryByRole("option")).not.toBeInTheDocument();
      expect(onShowAll).toHaveBeenCalledWith("zebra");
      expect(await screen.findByText("No threads match")).toBeVisible();
    });

    it("clears on the first Escape and leaves the field on the second", async () => {
      const user = userEvent.setup();
      render(<SearchingSidebar search={vi.fn(async () => NO_HITS)} />);
      const field = screen.getByRole("combobox", { name: "Search threads" });

      await user.type(field, "plan");
      await user.keyboard("{Escape}");
      expect(field).toHaveValue("");
      expect(field).toHaveFocus();
      expect(screen.getByText("Project navigation")).toBeVisible();

      await user.keyboard("{Escape}");
      expect(field).not.toHaveFocus();
    });

    it("says so when message search is unavailable", async () => {
      const user = userEvent.setup();
      render(
        <SearchingSidebar
          search={vi.fn(async () => {
            throw new Error("Search is unavailable.");
          })}
        />,
      );

      await user.type(screen.getByRole("combobox", { name: "Search threads" }), "plan");

      expect(await screen.findByText("Message search is unavailable.")).toBeVisible();
      expect(screen.getByRole("option", { name: /Release plan/ })).toBeVisible();
    });

    it("takes the keyboard on each focus request, not on the first draw", () => {
      const sidebar = (focusRequest: number) => (
        <SearchingSidebar focusRequest={focusRequest} search={vi.fn(async () => NO_HITS)} />
      );
      const { rerender } = render(sidebar(3));
      const field = screen.getByRole("combobox", { name: "Search threads" });
      expect(field).not.toHaveFocus();

      rerender(sidebar(4));
      expect(field).toHaveFocus();
    });
  });

  it("offers the environments filter once at least two hosts are known", async () => {
    const user = userEvent.setup();
    const hostStates = [
      { hostId: "host-local", hostDisplayName: "This Mac", freshness: "ready", itemCount: 3 },
      { hostId: "host-devbox", hostDisplayName: "Devbox", freshness: "unavailable", itemCount: 0 },
    ] as unknown as ReadonlyArray<FederatedHostState>;
    const onSelectionChange = vi.fn();

    render(
      <ShellSidebar
        environments={{
          hostStates,
          selection: ALL_ENVIRONMENTS,
          localHostId: "host-local",
          onSelectionChange,
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    expect(screen.getByText("All environments")).toBeVisible();
    // The filter menu starts closed; open the toggle to see the host rows.
    await user.click(screen.getByRole("button", { name: "All environments" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: /Local/ })).toBeVisible();
    expect(screen.getByRole("menuitemcheckbox", { name: /Devbox/ })).toBeVisible();
    expect(screen.getByText("unreachable")).toBeVisible();
  });

  it("hides the environments filter when fewer than two hosts are known", () => {
    const hostStates = [
      { hostId: "host-local", hostDisplayName: "This Mac", freshness: "ready", itemCount: 3 },
    ] as unknown as ReadonlyArray<FederatedHostState>;

    render(
      <ShellSidebar
        environments={{
          hostStates,
          selection: ALL_ENVIRONMENTS,
          localHostId: "host-local",
          onSelectionChange: vi.fn(),
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    expect(screen.queryByText("All environments")).not.toBeInTheDocument();
  });

  it("routes sidebar Search to the App-level overlay", async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    render(
      <ShellSidebar
        chatNavigation={{ actions: { "new-chat": vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSearch={onOpenSearch}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(onOpenSearch).toHaveBeenCalledOnce();
  });

  it("honours the persisted customization: hidden Inbox gone, promoted Automations a row", async () => {
    const user = userEvent.setup();
    const automations = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), inbox: vi.fn(), automations },
        }}
        automationsEnabled
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: [],
            visibility: [
              { id: "inbox", visibility: "hidden" },
              { id: "automations", visibility: "shown" },
            ],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Inbox" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Automations" }));
    expect(automations).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Automations" })).not.toBeInTheDocument();
  });

  it("renders an available Image generator promoted from the account menu", async () => {
    const user = userEvent.setup();
    const imageLibrary = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), "image-library": imageLibrary },
        }}
        imageLibraryAvailable
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: [],
            visibility: [{ id: "image-library", visibility: "shown" }],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Image generator" }));
    expect(imageLibrary).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Image generator" })).not.toBeInTheDocument();
  });

  it("closes the destination rows with a More row that reveals the menu-only ones", async () => {
    const user = userEvent.setup();
    const plugins = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), automations: vi.fn(), plugins },
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    const more = screen.getByRole("button", { name: "More destinations" });
    const newTask = bandButton("New thread");
    // More is the last destination row: after the rows, before the Project tree.
    expect(newTask.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(more);
    await user.click(await screen.findByRole("menuitem", { name: "Plugins" }));
    expect(plugins).toHaveBeenCalledOnce();
  });

  it("lights no count tile while the full Board is open, and Inbox only on the Inbox", () => {
    const sidebar = (activeDestination: "thread-board" | "inbox") => (
      <ShellSidebar
        activeDestination={activeDestination}
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), inbox: vi.fn(), "thread-board": vi.fn() },
        }}
        countTiles={{ running: 2, toReview: 1, doneToday: 4 }}
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />
    );
    const { rerender } = render(sidebar("thread-board"));

    const tiles = screen.getByRole("group", { name: "Thread counts" });
    expect(within(tiles).getByRole("button", { name: "Running, 2" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(within(tiles).queryAllByRole("button", { current: "page" })).toHaveLength(0);

    rerender(sidebar("inbox"));
    expect(within(tiles).getByRole("button", { name: "Inbox, 3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("marks More and its menu item current while a destination it holds is open", async () => {
    const user = userEvent.setup();
    render(
      <ShellSidebar
        activeDestination="plugins"
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), automations: vi.fn(), plugins: vi.fn() },
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    const more = screen.getByRole("button", { name: "More destinations" });
    expect(more).toHaveAttribute("aria-current", "page");
    await user.click(more);
    expect(await screen.findByRole("menuitem", { name: "Plugins" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("menuitem", { name: "Automations" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("leaves a destination the rail already carries out of the More popup", async () => {
    const user = userEvent.setup();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), automations: vi.fn(), plugins: vi.fn() },
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: [],
            visibility: [{ id: "automations", visibility: "shown" }],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.getByRole("button", { name: "Automations" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    expect(await screen.findByRole("menuitem", { name: "Plugins" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Automations" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox")).not.toBeInTheDocument();
  });

  it("puts Customize sidebar behind the destination rows in the More popup", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), plugins: vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "More destinations" }));
    const customize = await screen.findByRole("menuitem", { name: "Customize sidebar" });
    const plugins = screen.getByRole("menuitem", { name: "Plugins" });
    expect(plugins.compareDocumentPosition(customize)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(customize);
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "appearance",
      setting: "sidebar-destinations",
    });
  });

  it("keeps the More row off and the destinations in the account menu when it is turned off", async () => {
    const user = userEvent.setup();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), plugins: vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "More destinations" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    expect(await screen.findByRole("menuitem", { name: "Plugins" })).toBeVisible();
  });

  it("omits the More row when nothing is left to reveal", () => {
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn() } }}
        automationsEnabled={false}
        agentsCenterEnabled={false}
        artifactLibraryAvailable={false}
        imageLibraryAvailable={false}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: [],
            visibility: [{ id: "plugins", visibility: "hidden" }],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "More destinations" })).not.toBeInTheDocument();
  });

  it("collapses to an icon rail that keeps the modes, counts, and Projects in reach", async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    const openProject = vi.fn();
    const actions = {
      "new-code-thread": vi.fn(),
      inbox: vi.fn(),
      "thread-board": vi.fn(),
      agents: vi.fn(),
    };
    render(
      <ShellSidebar
        codeNavigation={{ actions }}
        countTiles={{ running: 2, toReview: 0, doneToday: 1 }}
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={onSelectMode}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        rail={{
          projects: [{ id: "p1", name: "octant", active: true, onOpen: openProject }],
        }}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    const rail = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "Code" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(within(rail).getByRole("button", { name: "Work" }));
    expect(onSelectMode).toHaveBeenCalledWith("work");
    // The rail lists places: the Board stands for Running, To review and
    // Done today, which stay as tiles in the open sidebar.
    expect(within(rail).queryByRole("button", { name: /^Running/ })).toBeNull();
    expect(within(rail).queryByRole("button", { name: /^Done today/ })).toBeNull();
    await user.click(within(rail).getByRole("button", { name: "Board" }));
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
    expect(within(rail).getByRole("button", { name: "Inbox, 3" })).toHaveTextContent("3");
    await user.click(within(rail).getByRole("button", { name: "octant" }));
    expect(openProject).toHaveBeenCalledOnce();
    // Show sidebar, Back, Forward, Search and New thread stand in the window's
    // own row over the rail.
    for (const name of ["Show sidebar", "Back", "Search", "New thread"]) {
      expect(within(rail).queryByRole("button", { name })).toBeNull();
    }
    // How the list is arranged is the list's own choice, not a place to go.
    expect(within(rail).queryByRole("button", { name: "Activity feed" })).toBeNull();
    // The menu-only destinations have left the account menu, so the collapsed
    // rail still reaches them through More, named on keyboard focus too.
    const more = within(rail).getByRole("button", { name: "More destinations" });
    // A key that moves focus, not a click's or a sheet's return of it, earns the tooltip.
    fireEvent.keyDown(document.body, { key: "Tab" });
    more.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("More");
  });

  it("draws one account control beside the rail, its face, and returns focus there when the update card leaves", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), inbox: vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        railBeside
        settings={defaultShellSettings()}
        whatsNew={{
          content: { version: "1.2.0", headline: "Quieter rail" },
          onDismiss,
          onOpenNotes: vi.fn(),
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    const accounts = screen.getAllByRole("button", { name: /^Account menu/ });
    expect(accounts).toHaveLength(1);
    const rail = screen.getByRole("complementary", { name: "Destinations" });
    expect(within(rail).getByRole("button", { name: /^Account menu/ })).toBe(accounts[0]);
    expect(within(rail).queryByRole("button", { name: "Settings" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(accounts[0]).toHaveFocus();
  });

  it("stands the rail beside the open sidebar, with Projects and More, and leaves the sidebar its header, Project list, and threads", async () => {
    const user = userEvent.setup();
    const actions = {
      "new-code-thread": vi.fn(),
      inbox: vi.fn(),
      "thread-board": vi.fn(),
      "pull-requests": vi.fn(),
      projects: vi.fn(),
      agents: vi.fn(),
    };
    render(
      <ShellSidebar
        codeNavigation={{ actions }}
        countTiles={{ running: 2, toReview: 0, doneToday: 1 }}
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        railBeside
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    const rail = screen.getByRole("complementary", { name: "Destinations" });
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    await user.click(within(rail).getByRole("button", { name: "Pull requests" }));
    expect(actions["pull-requests"]).toHaveBeenCalledOnce();
    expect(within(rail).getByRole("button", { name: "Inbox, 3" })).toBeInTheDocument();
    // The rail does not repeat what the sidebar beside it already offers.
    expect(within(rail).queryByRole("button", { name: "Show sidebar" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Code" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Activity feed" })).toBeNull();
    // And the sidebar does not repeat the rail's places and counts.
    expect(within(sidebar).queryByRole("button", { name: "Pull requests" })).toBeNull();
    expect(within(sidebar).queryByRole("button", { name: /^Inbox/ })).toBeNull();
    expect(within(sidebar).getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
    // Projects and More are rail places now; the sidebar keeps the Project list.
    await user.click(within(rail).getByRole("button", { name: "Projects" }));
    expect(actions.projects).toHaveBeenCalledOnce();
    expect(within(sidebar).queryByRole("button", { name: "Projects" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "More destinations" })).toBeInTheDocument();
    expect(within(sidebar).queryByRole("button", { name: "More destinations" })).toBeNull();
  });

  it("lights Projects on the collapsed rail while the Projects page shows", () => {
    render(
      <ShellSidebar
        activeDestination="projects"
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), projects: vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        rail={{ projects: [] }}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    const rail = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    expect(within(rail).getByRole("button", { name: "Projects" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("draws a pinned Project in the rail beside the sidebar and in the collapsed rail, and leaves More as it was", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onUnpin = vi.fn();
    const railPins = {
      projects: [{ id: "p9", name: "Harbor", active: false, onOpen }],
      onUnpin,
    };
    const common = {
      codeNavigation: {
        actions: {
          "new-code-thread": vi.fn(),
          inbox: vi.fn(),
          "thread-board": vi.fn(),
          projects: vi.fn(),
          agents: vi.fn(),
          plugins: vi.fn(),
        },
      },
      onAddFolder: vi.fn(),
      onOpenNavigator: vi.fn(),
      onOpenSettings: vi.fn(),
      onSelectMode: vi.fn(),
      projectSection: <nav aria-label="Projects">Project navigation</nav>,
      railPins,
      settings: defaultShellSettings(),
      workspace: { ...defaultWindowWorkspace(windowId), activeMode: "code" as const },
    };
    const { unmount } = render(<ShellSidebar {...common} railBeside />);
    const beside = screen.getByRole("complementary", { name: "Destinations" });
    await user.click(within(beside).getByRole("button", { name: "Harbor" }));
    expect(onOpen).toHaveBeenCalledOnce();
    // Pinning adds no check items to More: it lists destinations only.
    await user.click(within(beside).getByRole("button", { name: "More destinations" }));
    expect(await screen.findByRole("menuitem", { name: "Plugins" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Customize sidebar" })).toBeVisible();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).not.toContain("Harbor");
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /rail/i })).toBeNull();
    await user.keyboard("{Escape}");
    unmount();

    render(<ShellSidebar {...common} rail={{ projects: [] }} />);
    const collapsed = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    expect(within(collapsed).getByRole("button", { name: "Harbor" })).toBeInTheDocument();
  });

  it("renders the rows in the customized order", () => {
    render(
      <ShellSidebar
        codeNavigation={{
          actions: {
            "new-code-thread": vi.fn(),
            "thread-board": vi.fn(),
            "pull-requests": vi.fn(),
          },
        }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectMode={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: ["pull-requests", "board"],
            visibility: [],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    const pullRequests = screen.getByRole("button", { name: "Pull requests" });
    const board = screen.getByRole("button", { name: "Board" });
    expect(pullRequests.compareDocumentPosition(board)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
  it("draws the What's new card above the profile row, and not on the collapsed icon rail", () => {
    const common = {
      onAddFolder: vi.fn(),
      onOpenNavigator: vi.fn(),
      onOpenSettings: vi.fn(),
      onSelectMode: vi.fn(),
      projectSection: null,
      settings: defaultShellSettings(),
      whatsNew: {
        content: { version: "0.2.0", headline: "Canvas comments" },
        onDismiss: vi.fn(),
        onOpenNotes: vi.fn(),
      },
      workspace: defaultWindowWorkspace(windowId),
    };
    const { unmount } = render(<ShellSidebar {...common} />);
    const card = screen.getByRole("region", { name: "What's new" });
    const profile = screen.getByRole("button", { name: /^Account menu/ });
    expect(card.compareDocumentPosition(profile)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    unmount();

    render(<ShellSidebar {...common} rail={{ projects: [] }} />);
    expect(screen.queryByRole("region", { name: "What's new" })).toBeNull();
  });
});

const RELEASE_PROJECT_ID = "00000000-0000-4000-8000-000000000911";
const NO_HITS: TranscriptSearchAnswer = { hits: [], truncated: false };
const LISTED: ReadonlyArray<ThreadSearchThread> = [
  {
    mode: "work",
    threadId: "00000000-0000-4000-8000-000000000912",
    title: "Release plan",
    projectId: RELEASE_PROJECT_ID,
    lifecycle: "active",
    updatedAt: "2026-12-03T10:00:00.000Z",
  },
];
const BUDGET_HIT: ThreadSearchContentHit = {
  mode: "work",
  threadId: "00000000-0000-4000-8000-000000000913",
  title: "Budget review",
  projectId: RELEASE_PROJECT_ID,
  lifecycle: "active",
  turnId: "00000000-0000-4000-8000-000000000914",
  field: "reply",
  snippet: "The plan leaves room for one more hire.",
  matchRanges: [{ start: 4, end: 8 }],
  updatedAt: "2026-12-02T10:00:00.000Z",
};

/**
 * The sidebar with its search wired as the shell wires it: titles among the
 * listed threads at once, the host's message search after a pause.
 */
function SearchingSidebar(props: {
  readonly search: (query: string, signal: AbortSignal) => Promise<TranscriptSearchAnswer>;
  readonly settings?: ShellSettings;
  readonly openThreadKey?: string;
  readonly focusRequest?: number;
  readonly onOpen?: (row: SidebarSearchRow) => void;
  readonly onShowAll?: (query: string) => void;
}) {
  const [query, setQuery] = useState("");
  const content = useTranscriptSearch({
    search: props.search,
    query,
    enabled: true,
    delayMs: 20,
    minLength: 2,
  });
  const results = buildSidebarSearchResults({
    query,
    threads: LISTED,
    projects: [{ id: RELEASE_PROJECT_ID, name: "Release" }],
    contentHits: content.hits,
    contentTruncated: content.truncated,
  });
  return (
    <ShellSidebar
      chatNavigation={{ actions: { "new-chat": vi.fn() } }}
      onAddFolder={vi.fn()}
      onOpenNavigator={vi.fn()}
      onOpenSettings={vi.fn()}
      onSelectMode={vi.fn()}
      projectSection={<nav aria-label="Projects">Project navigation</nav>}
      settings={props.settings ?? defaultShellSettings()}
      threadSearch={{
        query,
        onQueryChange: setQuery,
        results,
        contentStatus: content.status,
        ...(props.openThreadKey === undefined ? {} : { openThreadKey: props.openThreadKey }),
        onOpen: props.onOpen ?? vi.fn(),
        onShowAll: props.onShowAll ?? vi.fn(),
        ...(props.focusRequest === undefined ? {} : { focusRequest: props.focusRequest }),
      }}
      workspace={defaultWindowWorkspace(windowId)}
    />
  );
}
