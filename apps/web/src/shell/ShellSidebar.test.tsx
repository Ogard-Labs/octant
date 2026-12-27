import { decodeWindowId, type ShellSettings } from "@octant/contracts/shell";
import { defaultShellSettings, defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { ALL_ENVIRONMENTS } from "@octant/client-runtime/environment-selection";
import type { FederatedHostState } from "@octant/client-runtime";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { useState, type ReactNode } from "react";
import { ShellSidebar } from "./ShellSidebar";
import {
  buildSidebarSearchResults,
  type SidebarSearchRow,
  type ThreadSearchContentHit,
  type ThreadSearchThread,
} from "./threadSearchViewModel";
import { useSidebarSearchListing } from "./SidebarThreadSearch";
import type { TranscriptSearchAnswer } from "./useTranscriptSearch";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");

/** The compose button in the sidebar's head. */
function bandButton(name: string): HTMLElement {
  const band = document.querySelector<HTMLElement>(".sidebar__head");
  if (band === null) throw new Error("the list's head is missing");
  return within(band).getByRole("button", { name });
}

describe("ShellSidebar", () => {
  it("ends the list with its own content, and with no rail beside it still reaches Settings through the account menu", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const sidebar = (railBeside: boolean) => (
      <ShellSidebar
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={onOpenSettings}
        projectSection={<nav aria-label="Project threads">Project threads</nav>}
        railBeside={railBeside}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />
    );
    const { container, rerender } = render(sidebar(true));
    const list = screen.getByRole("complementary", { name: "Octant sidebar" });
    expect(container.querySelector(".sidebar__application-identity")).toBeNull();
    expect(container.querySelector(".sidebar__primary")?.lastElementChild).toBe(
      container.querySelector(".sidebar__content"),
    );
    for (const name of ["Keyboard shortcuts", "Open settings"]) {
      expect(within(list).queryByRole("button", { name })).toBeNull();
    }
    // With no rail beside it the list ends with the person's own row, which
    // opens the account menu that holds Settings, where Keyboard shortcuts is
    // a page of its own.
    rerender(sidebar(false));
    expect(container.querySelector(".sidebar__application-identity")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith();
  });

  it("restores the saved sidebar decoration after workspace coverage ends", () => {
    const props = {
      projectSection: <nav aria-label="Project threads">Project threads</nav>,
      onAddFolder: vi.fn(),
      onOpenNavigator: vi.fn(),
      onOpenSettings: vi.fn(),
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
        onOpenSettings={vi.fn()}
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
    expect(container.querySelector(".sidebar__content")).toContainElement(
      container.querySelector<HTMLElement>(".sidebar__head"),
    );
  });

  it("keeps the shared Board and New thread available from an older conversation", async () => {
    const user = userEvent.setup();
    const actions = { "new-chat": vi.fn(), "thread-board": vi.fn() };
    render(
      <ShellSidebar
        chatNavigation={{ actions }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "chat" }}
      />,
    );
    await user.click(bandButton("New thread"));
    expect(screen.queryByRole("button", { name: "Board" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Board" }));
    expect(actions["new-chat"]).toHaveBeenCalledOnce();
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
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
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "work" }}
      />,
    );

    // One way to start a thread from the list: the button in its head. A row
    // under it said the same thing with the same icon (maintainer, 2026-12-03).
    expect(screen.getAllByRole("button", { name: "New thread" })).toHaveLength(1);
    await user.click(bandButton("New thread"));
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Board" }));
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
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={{ ...defaultShellSettings(), sidebarMoreEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    await user.click(bandButton("New thread"));
    await user.click(screen.getByRole("button", { name: "Pull requests" }));
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Board" }));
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
      const onOpenSettings = vi.fn();
      const workspace = { ...defaultWindowWorkspace(windowId), activeMode: mode };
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
          onOpenSettings={onOpenSettings}
          projectSection={<nav aria-label="Projects">Project navigation</nav>}
          settings={defaultShellSettings()}
          workspace={workspace}
        />,
      );

      expect(screen.getAllByRole("button", { name: "New thread" })).toHaveLength(1);
      expect(screen.queryByRole("group", { name: "Workspace mode" })).toBeNull();
      const head = container.querySelector<HTMLElement>(".sidebar__head");
      const projects = screen.getByRole("navigation", { name: "Projects" });
      // The foot of the sidebar names the person, and their settings are one
      // of the places their own row leads to.
      const profile = screen.getByRole("button", { name: "Account menu, Set your name" });

      expect(head?.compareDocumentPosition(projects)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(projects.compareDocumentPosition(profile)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(container.querySelector(".sidebar__utility--filled")).toBeNull();
      expect(screen.queryByRole("button", { name: "Add Project" })).not.toBeInTheDocument();

      await user.click(profile);
      await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
      expect(onOpenSettings).toHaveBeenCalledOnce();
    },
  );

  it("starts ordinary threads and coordinators separately when only Code is enabled", async () => {
    const user = userEvent.setup();
    const onNewCoordinator = vi.fn();
    const newThread = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": newThread } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        onNewCoordinator={onNewCoordinator}
        threadSearch={{
          query: "",
          onQueryChange: vi.fn(),
          contentStatus: "idle",
          onOpen: vi.fn(),
          onShowAll: vi.fn(),
        }}
        projectSection={null}
        settings={{ ...defaultShellSettings(), chatEnabled: false, workEnabled: false }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    expect(screen.queryByRole("group", { name: "Workspace mode" })).toBeNull();
    const search = screen.getByRole("button", { name: "Search threads" });
    expect(search).toHaveTextContent("Search");
    expect(search.parentElement).toContainElement(bandButton("New thread"));
    expect(search.parentElement).toContainElement(bandButton("New coordinator"));
    await user.click(bandButton("New thread"));
    expect(newThread).toHaveBeenCalledOnce();
    expect(onNewCoordinator).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "New thread options" })).toBeNull();
    await user.click(bandButton("New coordinator"));
    expect(onNewCoordinator).toHaveBeenCalledOnce();
    expect(newThread).toHaveBeenCalledOnce();
  });

  it("draws Search as its icon where Home joins the head, so the head stays one row", () => {
    const head = (railBeside: boolean) =>
      render(
        <ShellSidebar
          codeNavigation={{ actions: { "new-code-thread": vi.fn() } }}
          home={{ active: false, onOpen: vi.fn() }}
          onAddFolder={vi.fn()}
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          projectSection={null}
          railBeside={railBeside}
          settings={defaultShellSettings()}
          threadSearch={{
            query: "",
            onQueryChange: vi.fn(),
            contentStatus: "idle",
            onOpen: vi.fn(),
            onShowAll: vi.fn(),
          }}
          workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
        />,
      );
    const folded = head(false);
    const search = screen.getByRole("button", { name: "Search threads" });
    expect(search.parentElement).toContainElement(screen.getByRole("button", { name: "Home" }));
    expect(search).not.toHaveTextContent("Search");
    folded.unmount();

    head(true);
    expect(screen.getByRole("button", { name: "Search threads" })).toHaveTextContent("Search");
  });

  it("omits disabled modes instead of rendering unavailable controls", () => {
    render(
      <ShellSidebar
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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

  it("keeps New thread available while Chat is reconnecting or unauthorized", () => {
    const onNewChat = vi.fn();
    render(
      <ShellSidebar
        chatErrorMessage="Chat request is unauthorized."
        chatNavigation={{ actions: { "new-chat": onNewChat } }}
        chatStatus="disconnected"
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={<nav aria-label="Projects">Projects</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "chat" }}
      />,
    );

    expect(bandButton("New thread")).toBeVisible();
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
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "chat" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Configure a default Chat provider and model before creating a conversation.",
    );
    await user.click(screen.getByRole("button", { name: "Open Threads settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "code",
      setting: "chat-default-model",
    });
  });

  it("keeps Search and New thread together above the shared list controls", () => {
    window.localStorage.clear();
    const newChat = vi.fn();
    const { container } = render(
      <ShellSidebar
        chatNavigation={{ actions: { "new-chat": newChat } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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
        threadSearch={{
          query: "",
          onQueryChange: vi.fn(),
          contentStatus: "idle",
          onOpen: vi.fn(),
          onShowAll: vi.fn(),
        }}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    const chrome = container.querySelector(".sidebar__head");
    const searchToggle = screen.getByRole("button", { name: "Search threads" });
    const create = bandButton("New thread");
    expect(chrome).toContainElement(searchToggle);
    expect(chrome).toContainElement(create);
    expect(searchToggle).toHaveTextContent("Search");
    expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
    // Clicking the Search toggle expands the inline search row directly under the actions.
    fireEvent.click(searchToggle);
    const search = screen.getByRole("combobox", { name: "Search threads" });
    expect(chrome).toContainElement(search);
    expect(container.querySelector(".sidebar-search__icon")).toHaveAttribute("width", "16");
    // The header's button is the list's one New thread control: no row repeats it.
    expect(screen.getAllByRole("button", { name: "New thread" })).toHaveLength(1);
    fireEvent.click(create);
    expect(newChat).toHaveBeenCalledOnce();
    // With no Project views to filter, the arrangement choice sits behind its
    // own glyph. The list hands it up into the head's scope row, so the list
    // itself starts with its rows.
    const listView = screen.getByRole("button", { name: "Thread list view" });
    expect(container.querySelector(".sidebar__head-scope-slot")).toContainElement(listView);
    const [first, second] = [...container.querySelectorAll<HTMLElement>(".sidebar__head-row")];
    expect(container.querySelectorAll(".sidebar__head-row")).toHaveLength(2);
    expect(first).toContainElement(search);
    expect(second).toContainElement(listView);
    const actions = container.querySelector(".sidebar__head-mode");
    expect(actions).toContainElement(screen.getByRole("button", { name: "Close search" }));
    expect(actions).toContainElement(create);
    expect(chrome?.firstElementChild).toBe(actions);
    expect(screen.queryByRole("group", { name: "Workspace mode" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
  });

  it("offers no Projects/Activity switch before there is a Project or thread to arrange", () => {
    window.localStorage.clear();
    render(
      <ShellSidebar
        chatNavigation={{ actions: { "new-chat": vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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

  it("draws no tiles over the list, whatever an older store says, and keeps Inbox as a row", () => {
    // The default settings still carry the stored switch the tiles once read
    // (on), so this is the store of an install that had them.
    const actions = { "new-code-thread": vi.fn(), inbox: vi.fn(), "thread-board": vi.fn() };
    const { container } = render(
      <ShellSidebar
        codeNavigation={{ actions }}
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={<nav aria-label="Projects">Project navigation</nav>}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("group", { name: "Thread counts" })).toBeNull();
    expect(container.querySelector("[data-tile]")).toBeNull();
    const inbox = screen.getByRole("button", { name: "Inbox, 3 waiting" });
    expect(inbox).toBeVisible();
    expect(inbox.querySelector(".count")).toHaveTextContent("3");
    expect(screen.queryByRole("button", { name: "Board" })).toBeNull();
  });

  it("tucks thread search behind its header toggle at rest and expands inline on demand", async () => {
    const user = userEvent.setup();
    const sidebar = (settings: ShellSettings) => (
      <SearchingSidebar search={vi.fn(async () => NO_HITS)} settings={settings} />
    );
    const { rerender } = render(sidebar(defaultShellSettings()));
    const toggle = screen.getByRole("button", { name: "Search threads" });
    expect(toggle).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
    // The legacy presentation setting stays stored and unread.
    for (const sidebarSearchPresentation of ["icon", "field"] as const) {
      rerender(sidebar({ ...defaultShellSettings(), sidebarSearchPresentation }));
      expect(screen.getByRole("button", { name: "Search threads" })).toBeVisible();
    }
    await user.click(toggle);
    const field = screen.getByRole("combobox", { name: "Search threads" });
    expect(field).toBeVisible();
    expect(field).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Search threads" })).toBeNull();
  });

  describe("thread search", () => {
    // The results load with the first search; loaded here, they draw before
    // the host's pause ends, as they do once a window has searched.
    beforeAll(async () => {
      await import("./SidebarSearchResultsList");
    });

    async function openSearchField(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole("button", { name: "Search threads" }));
      return screen.getByRole("combobox", { name: "Search threads" });
    }

    it("applies the coordinator filter to message hits using the full row identity", async () => {
      const search = vi.fn(async () => ({
        hits: [BUDGET_HIT, { ...BUDGET_HIT, mode: "code" as const, title: "Build lead" }],
        truncated: false,
      }));
      render(
        <SearchingSidebar
          listedKeys={new Map([[`code:${BUDGET_HIT.threadId}`, true]])}
          search={search}
          threads={[]}
        />,
      );
      const field = await openSearchField(userEvent.setup());
      fireEvent.change(field, { target: { value: "plan" } });
      expect(await screen.findByRole("option", { name: /Build lead/ })).toBeVisible();
      expect(screen.queryByRole("option", { name: /Budget review/ })).toBeNull();
    });

    it("narrows by title at once and adds message matches after a pause", async () => {
      const search = vi.fn(async () => ({ hits: [BUDGET_HIT], truncated: false }));
      render(<SearchingSidebar search={search} />);
      const field = await openSearchField(userEvent.setup());

      // The pause runs on a held clock until the title match is checked. On a
      // loaded CI runner the real 20ms pause ended while the check was still
      // waiting for the row, and the host had been asked by the time it ran.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        fireEvent.change(field, { target: { value: "plan" } });
        // The results list is lazy; it mounts once its loaded module resolves.
        await act(async () => {});
        // The title match needs no answer from the host, and the list it
        // stands in for is kept but not shown.
        const release = screen.getByRole("option", { name: /Release plan/ });
        expect(within(release).getByText("plan", { selector: "mark" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "Search threads" })).toBeNull();
        expect(screen.getByText("Project navigation")).not.toBeVisible();
        expect(search).not.toHaveBeenCalled();
        await act(async () => {
          vi.advanceTimersByTime(20);
        });
      } finally {
        vi.useRealTimers();
      }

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
      const field = await openSearchField(user);

      fireEvent.change(field, { target: { value: "pl" } });
      const title = await screen.findByRole("option", { name: /Release plan/ });
      await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
      expect(screen.getByText("Searching messages…")).toBeVisible();
      await user.type(field, "x");
      expect(signals[0]?.aborted).toBe(true);
      await waitFor(() => expect(search).toHaveBeenCalledTimes(2));

      expect(signals[1]?.aborted).toBe(false);
      expect(title).toBeVisible();
      expect(screen.getByText("Updating matches…")).toBeVisible();
    });

    it("keeps the previous rows still and inert until the latest answer, and forgets them on a scope change", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const onShowAll = vi.fn();
      const pending = Promise.withResolvers<TranscriptSearchAnswer>();
      const latest = Promise.withResolvers<TranscriptSearchAnswer>();
      const search = vi.fn(async (query: string) => {
        if (query === "plan") return { hits: [BUDGET_HIT], truncated: true };
        return query === "plans" ? pending.promise : latest.promise;
      });
      const { rerender } = render(
        <SearchingSidebar search={search} onOpen={onOpen} onShowAll={onShowAll} />,
      );
      const field = await openSearchField(user);
      fireEvent.change(field, { target: { value: "plan" } });
      const hit = await screen.findByRole("option", { name: /Budget review/ });
      const more = screen.getByRole("option", { name: /More matches/ });
      const title = screen.getByRole("option", { name: /Release plan/ });
      await user.keyboard("{End}");
      fireEvent.change(field, { target: { value: "plans" } });
      const list = screen.getByRole("listbox");
      expect(list).toHaveAttribute("aria-busy", "true");
      expect(list).toHaveAttribute("inert");
      expect(hit).toBeVisible();
      expect(within(title).getByText("plan", { selector: "mark" })).toBeVisible();
      expect(more).toBeVisible();
      expect(screen.getByText("Updating matches…")).toBeVisible();
      expect(screen.queryByText("2 threads · 2+ matches")).toBeNull();
      await user.keyboard("{ArrowDown}{Enter}");
      expect(field).not.toHaveAttribute("aria-activedescendant");
      fireEvent.click(hit);
      fireEvent.click(more);
      expect(onOpen).not.toHaveBeenCalled();
      expect(onShowAll).not.toHaveBeenCalled();
      await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
      fireEvent.change(field, { target: { value: "planning" } });
      await act(async () => pending.resolve(NO_HITS));
      expect(hit).toBeVisible();
      await act(async () => latest.resolve({ hits: [BUDGET_HIT], truncated: false }));
      await waitFor(() => expect(list).not.toHaveAttribute("inert"));
      expect(title).not.toBeInTheDocument();
      await user.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Budget review" }));
      fireEvent.change(field, { target: { value: "plannings" } });
      expect(hit).toBeVisible();
      rerender(<SearchingSidebar search={async () => NO_HITS} />);
      expect(hit).not.toBeInTheDocument();
      expect(screen.queryByRole("option")).toBeNull();
    });

    it("keeps the keyboard match in view when a refresh grows the rows above it", async () => {
      const search = vi.fn(async () => ({ hits: [BUDGET_HIT], truncated: false }));
      const sidebar = (threads: ReadonlyArray<ThreadSearchThread>) => (
        <SearchingSidebar search={search} threads={threads} />
      );
      const user = userEvent.setup();
      const { rerender } = render(sidebar(LISTED));
      const field = await openSearchField(user);
      fireEvent.change(field, { target: { value: "plan" } });
      const budget = await screen.findByRole("option", { name: /Budget review/ });
      budget.scrollIntoView = vi.fn();
      await user.keyboard("{End}");
      expect(budget.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      vi.mocked(budget.scrollIntoView).mockClear();
      rerender(
        sidebar([
          {
            mode: "work",
            threadId: "another",
            title: "Plan the next release",
            lifecycle: "active",
          },
          ...LISTED,
        ]),
      );
      expect(field).toHaveFocus();
      expect(field).toHaveAttribute("aria-activedescendant", budget.id);
      expect(budget.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    });

    it("tells the open thread from the row the keyboard is on", async () => {
      const user = userEvent.setup();
      render(
        <SearchingSidebar
          openThreadKey={`work:${BUDGET_HIT.threadId}`}
          search={vi.fn(async () => ({ hits: [BUDGET_HIT], truncated: false }))}
        />,
      );
      const field = await openSearchField(user);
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
      const field = await openSearchField(user);

      await user.type(field, "plan");
      await screen.findByText("1 thread · 1 match");
      await user.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Release plan" }));

      await user.clear(field);
      await user.type(field, "zebra{Enter}");
      expect(screen.queryByRole("option")).not.toBeInTheDocument();
      expect(onShowAll).toHaveBeenCalledWith("zebra");
      expect(await screen.findByText("No threads match")).toBeVisible();
    });

    it("expands on toggle, stays open while holding text, and collapses when cleared and dismissed", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <SearchingSidebar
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
          search={vi.fn(async () => NO_HITS)}
        />,
      );
      // The list's own control stands over the threads. While results show it
      // is hidden with the list, since search reads every thread whatever the
      // view, and it is back once the search ends.
      const view = () => screen.getByRole("button", { name: "Thread list view" });
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(view()).toBeVisible();

      const field = await openSearchField(user);
      const row = container.querySelector('.sidebar__head-row[data-search-open="true"]');
      expect(row).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();

      await user.type(field, "plan");
      expect(screen.queryByRole("button", { name: "Thread list view" })).toBeNull();
      expect(screen.getByRole("button", { name: "Clear search" })).toBeVisible();

      // Cleared, the field keeps the keyboard and stays open; pressing Escape
      // on the empty field collapses it back into the header toggle.
      await user.click(screen.getByRole("button", { name: "Clear search" }));
      expect(field).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(view()).toBeVisible();
    });

    it("lets Tab pass the collapsed search toggle cleanly to New thread and the list's view control", async () => {
      const user = userEvent.setup();
      render(
        <SearchingSidebar projectSection={headSection()} search={vi.fn(async () => NO_HITS)} />,
      );
      const toggle = screen.getByRole("button", { name: "Search threads" });
      const view = screen.getByRole("button", { name: "Thread list view" });

      toggle.focus();
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(view).toBeVisible();
      await user.tab();
      expect(bandButton("New thread")).toHaveFocus();
      await user.tab();
      expect(view).toHaveFocus();
    });

    it("opens the head's field on toggle click or the thread-search key", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <SearchingSidebar projectSection={headSection()} search={vi.fn(async () => NO_HITS)} />,
      );

      const field = await openSearchField(user);
      expect(field).toHaveValue("");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();

      rerender(
        <SearchingSidebar
          focusRequest={1}
          projectSection={headSection()}
          search={vi.fn(async () => NO_HITS)}
        />,
      );
      const reopened = screen.getByRole("combobox", { name: "Search threads" });
      expect(reopened).toHaveFocus();
    });

    it("gives the row back when the open field is taken away while it has the keyboard", async () => {
      const user = userEvent.setup();
      const sidebar = (searchShown: boolean) => (
        <SearchingSidebar
          projectSection={headSection()}
          search={vi.fn(async () => NO_HITS)}
          searchShown={searchShown}
        />
      );
      const { rerender } = render(sidebar(true));
      await openSearchField(user);
      expect(screen.getByRole("combobox", { name: "Search threads" })).toBeVisible();

      // Removed while focused, the field fires no blur.
      rerender(sidebar(false));
      rerender(sidebar(true));
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Thread list view" })).toBeVisible();
    });

    it("clears on the first Escape and collapses the field on the second", async () => {
      const user = userEvent.setup();
      render(<SearchingSidebar search={vi.fn(async () => NO_HITS)} />);
      const field = await openSearchField(user);

      await user.type(field, "plan");
      await user.keyboard("{Escape}");
      expect(field).toHaveValue("");
      expect(field).toHaveFocus();
      expect(screen.getByText("Project navigation")).toBeVisible();

      await user.keyboard("{Escape}");
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Search threads" })).toHaveFocus();
    });

    it("collapses an empty focused search field when its header toggle is clicked again", async () => {
      const user = userEvent.setup();
      render(<SearchingSidebar search={vi.fn(async () => NO_HITS)} />);
      const toggle = screen.getByRole("button", { name: "Search threads" });
      await user.click(toggle);
      const field = screen.getByRole("combobox", { name: "Search threads" });
      expect(field).toHaveFocus();

      await user.click(screen.getByRole("button", { name: "Close search" }));
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();
      expect(toggle).toHaveFocus();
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

      const field = await openSearchField(user);
      await user.type(field, "plan");

      expect(await screen.findByText("Message search is unavailable.")).toBeVisible();
      expect(screen.getByRole("option", { name: /Release plan/ })).toBeVisible();
    });

    it("takes the keyboard on each focus request, not on the first draw", () => {
      const sidebar = (focusRequest: number) => (
        <SearchingSidebar focusRequest={focusRequest} search={vi.fn(async () => NO_HITS)} />
      );
      const { rerender } = render(sidebar(3));
      expect(screen.queryByRole("combobox", { name: "Search threads" })).not.toBeInTheDocument();

      rerender(sidebar(4));
      expect(screen.getByRole("combobox", { name: "Search threads" })).toHaveFocus();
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
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    expect(screen.getByText("All computers")).toBeVisible();
    // The filter menu starts closed; open the toggle to see the host rows.
    await user.click(screen.getByRole("button", { name: "All computers" }));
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
        projectSection={null}
        settings={defaultShellSettings()}
        workspace={defaultWindowWorkspace(windowId)}
      />,
    );

    expect(screen.queryByText("All computers")).not.toBeInTheDocument();
  });

  it("honours the persisted customization: hidden Board gone, Inbox kept though stored hidden, promoted Automations a row", async () => {
    const user = userEvent.setup();
    const automations = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: {
            "new-code-thread": vi.fn(),
            inbox: vi.fn(),
            "thread-board": vi.fn(),
            automations,
          },
        }}
        automationsEnabled
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: [],
            visibility: [
              { id: "inbox", visibility: "hidden" },
              { id: "board", visibility: "hidden" },
              { id: "automations", visibility: "shown" },
            ],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Board" })).not.toBeInTheDocument();
    // Inbox is never hidden: its count is how the person learns an agent waits.
    expect(screen.getByRole("button", { name: "Inbox" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Automations" }));
    expect(automations).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Automations" })).not.toBeInTheDocument();
  });

  it("draws no Image generator row for an arrangement that promoted it", async () => {
    const user = userEvent.setup();
    render(
      <ShellSidebar
        codeNavigation={{
          actions: { "new-code-thread": vi.fn(), "image-library": vi.fn() },
        }}
        imageLibraryAvailable
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: ["image-library"],
            visibility: [{ id: "image-library", visibility: "shown" }],
          },
        }}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Image generator" })).not.toBeInTheDocument();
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
    // The account menu does not offer it a second time.
    await user.click(screen.getByRole("button", { name: /^Account menu/ }));
    expect(await screen.findByRole("menuitem", { name: "Settings" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Customize sidebar" })).toBeNull();
  });

  it("keeps the More row off and the destinations in the account menu when it is turned off", async () => {
    const user = userEvent.setup();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), plugins: vi.fn() } }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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

  it("collapses to an icon rail that keeps the places, counts, and Projects in reach, and has no mode switch", async () => {
    const user = userEvent.setup();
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
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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
    expect(within(rail).queryByRole("group", { name: "Workspace mode" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Code" })).toBeNull();
    // More still reaches the shared Board with the sidebar collapsed.
    expect(within(rail).queryByRole("button", { name: /^Running/ })).toBeNull();
    expect(within(rail).queryByRole("button", { name: /^Done today/ })).toBeNull();
    await user.click(within(rail).getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Board" }));
    expect(actions["thread-board"]).toHaveBeenCalledOnce();
    const inbox = within(rail).getByRole("button", { name: "Inbox, 3 waiting" });
    expect(inbox).toHaveTextContent("3");
    // The count is neutral: no destination hue reaches the badge.
    expect(inbox).not.toHaveAttribute("data-tile");
    expect(inbox.querySelector(".sidebar-rail__badge")).toHaveTextContent("3");
    await user.click(within(rail).getByRole("button", { name: "octant" }));
    expect(openProject).toHaveBeenCalledOnce();
    // Show sidebar, Back, Forward, Search and New thread stand in the window's
    // own row over the rail.
    for (const name of ["Show sidebar", "Back", "Search", "New thread"]) {
      expect(within(rail).queryByRole("button", { name })).toBeNull();
    }
    // How the list is arranged is the list's own choice, not a place to go.
    for (const name of ["List", "Project tree"]) {
      expect(within(rail).queryByRole("button", { name })).toBeNull();
    }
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
        inboxCount={3}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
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
    expect(within(rail).getByRole("button", { name: "Inbox, 3 waiting" })).toBeInTheDocument();
    // The rail does not repeat what the sidebar beside it already offers.
    expect(within(rail).queryByRole("button", { name: "Show sidebar" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Code" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Project tree" })).toBeNull();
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

  it("keeps the rail's places where they are whichever kind of thread is in front", () => {
    const actions = {
      inbox: vi.fn(),
      "thread-board": vi.fn(),
      "pull-requests": vi.fn(),
      "github-issues": vi.fn(),
      "linear-issues": vi.fn(),
      projects: vi.fn(),
      agents: vi.fn(),
      automations: vi.fn(),
      "artifact-library": vi.fn(),
    };
    const settings = {
      ...defaultShellSettings(),
      sidebarDestinations: {
        order: [],
        visibility: [
          { id: "agents" as const, visibility: "shown" as const },
          { id: "automations" as const, visibility: "shown" as const },
          { id: "artifact-library" as const, visibility: "shown" as const },
        ],
      },
    };
    const railIn = (mode: "chat" | "work" | "code") => {
      const { unmount } = render(
        <ShellSidebar
          {...(mode === "chat" ? { chatNavigation: { actions } } : {})}
          {...(mode === "work" ? { workNavigation: { actions } } : {})}
          {...(mode === "code" ? { codeNavigation: { actions } } : {})}
          githubIssuesReadAvailable
          onAddFolder={vi.fn()}
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          projectSection={null}
          railBeside
          settings={settings}
          workspace={{ ...defaultWindowWorkspace(windowId), activeMode: mode }}
        />,
      );
      const places = within(screen.getByRole("complementary", { name: "Destinations" }))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
      unmount();
      return places;
    };
    const onCode = railIn("code");
    expect(onCode).toEqual(
      expect.arrayContaining([
        "Pull requests",
        "Issues",
        "Linear",
        "Agents",
        "Automations",
        "Artifacts",
      ]),
    );
    expect(railIn("chat")).toEqual(onCode);
    expect(railIn("work")).toEqual(onCode);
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
        projectSection={null}
        settings={{
          ...defaultShellSettings(),
          sidebarDestinations: {
            order: ["pull-requests", "board"],
            visibility: [{ id: "board", visibility: "shown" }],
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
      projectSection: null,
      settings: defaultShellSettings(),
      whatsNew: {
        content: { version: "0.2.0", headline: "Artifact comments" },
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

  it("shows the hidden list beside the rail while the mouse rests on Home, and puts it away once a thread is chosen or the pointer leaves", async () => {
    const user = userEvent.setup();
    const openHome = vi.fn();
    render(
      <ShellSidebar
        codeNavigation={{ actions: { "new-code-thread": vi.fn(), projects: vi.fn() } }}
        home={{ onOpen: openHome, active: true }}
        onAddFolder={vi.fn()}
        onOpenNavigator={vi.fn()}
        onOpenSettings={vi.fn()}
        projectSection={
          <nav aria-label="Projects">
            <button data-thread-id="thread-1" type="button">
              Fix the build
            </button>
          </nav>
        }
        rail={{ projects: [] }}
        settings={defaultShellSettings()}
        workspace={{ ...defaultWindowWorkspace(windowId), activeMode: "code" }}
      />,
    );
    const list = () => screen.queryByRole("complementary", { name: "Octant sidebar" });
    const rail = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    const home = within(rail).getByRole("button", { name: "Home" });
    expect(list()).toBeNull();

    await user.hover(home);
    const peeked = await screen.findByRole("complementary", { name: "Octant sidebar" });
    expect(peeked).toHaveAttribute("data-octant-sidebar-peek", "true");
    // The rail keeps Home and the places, so the list beside it holds the
    // threads and its head, as it does beside an open sidebar's rail.
    expect(within(peeked).queryByRole("button", { name: "Home" })).toBeNull();
    expect(within(peeked).getByRole("button", { name: /^New/ })).toBeVisible();
    // The rail is the same element throughout, so the pointer stays on Home.
    expect(screen.getByRole("complementary", { name: "Octant sidebar, collapsed" })).toBe(rail);

    await user.click(within(peeked).getByRole("button", { name: "Fix the build" }));
    expect(list()).toBeNull();
    expect(openHome).not.toHaveBeenCalled();

    await user.hover(home);
    const again = await screen.findByRole("complementary", { name: "Octant sidebar" });
    // Escape with focus in the list puts it away and gives focus back to Home,
    // so it is not dropped to the page with the list.
    within(again).getByRole("button", { name: "Fix the build" }).focus();
    await user.keyboard("{Escape}");
    expect(list()).toBeNull();
    expect(home).toHaveFocus();

    // The pointer still rests on Home, and Escape is not undone by it: the list
    // shows again only once the pointer comes back.
    await user.unhover(home);
    await user.hover(home);
    await screen.findByRole("complementary", { name: "Octant sidebar" });
    await user.unhover(home);
    await waitFor(() => expect(list()).toBeNull());
  });

  it("does not steal focus when hovering Home peeks a retained search query", async () => {
    const user = userEvent.setup();
    const results = buildSidebarSearchResults({
      query: "plan",
      threads: LISTED,
      projects: [{ id: RELEASE_PROJECT_ID, name: "Release" }],
      contentHits: [],
      contentTruncated: false,
    });
    render(
      <>
        <ShellSidebar
          chatNavigation={{ actions: { "new-chat": vi.fn() } }}
          home={{ active: false, onOpen: vi.fn() }}
          onAddFolder={vi.fn()}
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          projectSection={<nav aria-label="Projects">Project navigation</nav>}
          rail={{ projects: [] }}
          settings={defaultShellSettings()}
          threadSearch={{
            query: "plan",
            onQueryChange: vi.fn(),
            results,
            contentStatus: "idle",
            onOpen: vi.fn(),
            onShowAll: vi.fn(),
          }}
          workspace={defaultWindowWorkspace(windowId)}
        />
        <textarea aria-label="Composer" />
      </>,
    );

    const composer = screen.getByRole("textbox", { name: "Composer" });
    composer.focus();
    expect(composer).toHaveFocus();

    const home = screen.getByRole("button", { name: "Home" });
    await user.hover(home);
    const peeked = await screen.findByRole("complementary", { name: "Octant sidebar" });
    expect(within(peeked).getByRole("combobox", { name: "Search threads" })).toHaveValue("plan");
    expect(composer).toHaveFocus();

    await user.unhover(home);
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull(),
    );
    expect(composer).toHaveFocus();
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

/** A list that hands its view control up into the head beside the search. */
function headSection(): ReactNode {
  return (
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
  );
}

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
  readonly projectSection?: ReactNode;
  /** False draws the sidebar without its search, as if it were taken away. */
  readonly searchShown?: boolean;
  readonly threads?: ReadonlyArray<ThreadSearchThread>;
  readonly listedKeys?: ReadonlyMap<string, unknown>;
}) {
  const [query, setQuery] = useState("");
  const listing = useSidebarSearchListing({
    search: props.search,
    query,
    onQueryChange: setQuery,
    threads: props.threads ?? LISTED,
    ...(props.listedKeys === undefined ? {} : { listedKeys: props.listedKeys }),
    projects: [{ id: RELEASE_PROJECT_ID, name: "Release" }],
    delayMs: 20,
  });
  return (
    <ShellSidebar
      chatNavigation={{ actions: { "new-chat": vi.fn() } }}
      onAddFolder={vi.fn()}
      onOpenNavigator={vi.fn()}
      onOpenSettings={vi.fn()}
      projectSection={props.projectSection ?? <nav aria-label="Projects">Project navigation</nav>}
      settings={props.settings ?? defaultShellSettings()}
      {...(props.searchShown === false
        ? {}
        : {
            threadSearch: {
              ...listing,
              ...(props.openThreadKey === undefined ? {} : { openThreadKey: props.openThreadKey }),
              onOpen: props.onOpen ?? vi.fn(),
              onShowAll: props.onShowAll ?? vi.fn(),
              ...(props.focusRequest === undefined ? {} : { focusRequest: props.focusRequest }),
            },
          })}
      workspace={defaultWindowWorkspace(windowId)}
    />
  );
}
