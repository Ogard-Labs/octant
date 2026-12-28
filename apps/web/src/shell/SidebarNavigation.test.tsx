import type { SidebarNavigationInput } from "./navigationModel";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SidebarNavigation } from "./SidebarNavigation";

const truthfulInput = {
  automationsEnabled: false,
  agentsCenterEnabled: false,
  artifactLibrary: "unavailable",
  createThread: "unavailable",
  inbox: "unavailable",
  plugins: "unavailable",
  projects: "available",
  pullRequests: "unavailable",
  githubIssues: "unavailable",
  linearIssues: "unavailable",
  threadBoard: "unavailable",
} as const satisfies SidebarNavigationInput;

describe("SidebarNavigation", () => {
  it("keeps More with static destinations above thread content", () => {
    render(
      <SidebarNavigation
        actions={{ projects: vi.fn(), inbox: vi.fn() }}
        input={truthfulInput}
        rows={["projects", "inbox"]}
        more={<button type="button">More destinations</button>}
        projectSection={<nav aria-label="Thread list">A thread</nav>}
      />,
    );
    const more = screen.getByRole("button", { name: "More destinations" });
    const inbox = screen.getByRole("button", { name: "Inbox" });
    const threads = screen.getByRole("navigation", { name: "Thread list" });
    expect(inbox.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(more.compareDocumentPosition(threads)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("opens Projects as a first-class destination alongside the Project thread tree", async () => {
    const user = userEvent.setup();
    const openProjects = vi.fn();

    render(
      <SidebarNavigation
        activeDestination="projects"
        actions={{ projects: openProjects }}
        input={truthfulInput}
        projectSection={<nav aria-label="Legacy Project tree">Legacy tree</nav>}
      />,
    );

    const projects = screen.getByRole("button", { name: "Projects" });
    expect(projects).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("navigation", { name: "Legacy Project tree" })).toBeVisible();

    await user.click(projects);
    expect(openProjects).toHaveBeenCalledOnce();
  });

  it("renders available destinations and invokes their exact handlers", async () => {
    const user = userEvent.setup();
    const actions = {
      "new-thread": vi.fn(),
      automations: vi.fn(),
      plugins: vi.fn(),
      "pull-requests": vi.fn(),
      "github-issues": vi.fn(),
      "thread-board": vi.fn(),
    };
    render(
      <SidebarNavigation
        actions={actions}
        input={{
          ...truthfulInput,
          automationsEnabled: true,
          artifactLibrary: "unavailable",
          createThread: "available",
          plugins: "available",
          pullRequests: "available",
          githubIssues: "available",
          threadBoard: "available",
        }}
        projectAction={<button type="button">New Project</button>}
        projectSection={<nav aria-label="Projects">Octant</nav>}
      />,
    );

    for (const label of ["New thread", "Issues", "Pull requests"]) {
      await user.click(screen.getByRole("button", { name: label }));
    }
    expect(actions["new-thread"]).toHaveBeenCalledOnce();
    expect(actions.automations).not.toHaveBeenCalled();
    expect(actions.plugins).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Board" })).toBeNull();
    expect(actions["github-issues"]).toHaveBeenCalledOnce();
    expect(actions["pull-requests"]).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "New thread" })).toHaveClass("sidebar-item");
    // Search is a mode-switcher icon and thread rows nest under Projects, so
    // neither is a navigation row here.
    expect(screen.queryByRole("button", { name: "Search" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Threads" })).not.toBeInTheDocument();
  });

  it("keeps secondary destinations out of primary navigation", () => {
    const openLibrary = vi.fn();
    render(
      <SidebarNavigation
        actions={{ "artifact-library": openLibrary, plugins: vi.fn() }}
        input={{ ...truthfulInput, artifactLibrary: "available", plugins: "available" }}
        projectSection={<nav aria-label="Projects">Octant</nav>}
      />,
    );

    expect(screen.queryByRole("button", { name: "Artifacts" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Plugins" })).not.toBeInTheDocument();
    expect(openLibrary).not.toHaveBeenCalled();
  });

  it("omits Artifacts when the library is unavailable even if a handler exists", () => {
    render(
      <SidebarNavigation
        actions={{ "artifact-library": vi.fn() }}
        input={{ ...truthfulInput, artifactLibrary: "unavailable" }}
        projectSection={<nav aria-label="Projects">Octant</nav>}
      />,
    );

    expect(screen.queryByRole("button", { name: "Artifacts" })).not.toBeInTheDocument();
  });

  it("does not forward the click event to the thread creation handler", async () => {
    const user = userEvent.setup();
    const createThread = vi.fn<(prompt?: string) => void>();
    render(
      <SidebarNavigation
        actions={{ "new-thread": createThread }}
        input={{ ...truthfulInput, createThread: "available" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "New thread" }));

    expect(createThread).toHaveBeenCalledOnce();
    expect(createThread).toHaveBeenCalledWith();
  });

  it("renders only primary model descriptors backed by real handlers and content", () => {
    const onPlugins = vi.fn();
    render(
      <SidebarNavigation
        actions={{ plugins: onPlugins }}
        input={{ ...truthfulInput, plugins: "available" }}
        projectAction={<button type="button">New Project</button>}
        projectSection={<nav aria-label="Projects">Octant</nav>}
      />,
    );

    const createProject = screen.getByRole("button", { name: "New Project" });
    const projects = screen.getByRole("navigation", { name: "Projects" });
    expect(createProject.compareDocumentPosition(projects)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole("button", { name: /new thread/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /thread board/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pull requests/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /automations/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /plugins/i })).not.toBeInTheDocument();
    expect(onPlugins).not.toHaveBeenCalled();
  });

  it.each(["disabled", "unavailable", "unauthorized"] as const)(
    "omits %s descriptors instead of rendering dead destinations",
    (availability) => {
      render(
        <SidebarNavigation
          actions={{ plugins: vi.fn() }}
          input={{ ...truthfulInput, plugins: availability, projects: availability }}
          projectAction={<button type="button">New Project</button>}
          projectSection={<nav aria-label="Projects">Octant</nav>}
        />,
      );

      expect(screen.queryByRole("button", { name: "Plugins" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New Project" })).not.toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Projects" })).not.toBeInTheDocument();
    },
  );

  it("fails closed when availability and a real action disagree", () => {
    render(
      <SidebarNavigation
        actions={{}}
        input={{ ...truthfulInput, plugins: "available" }}
        projectSection={<nav aria-label="Projects">Octant</nav>}
      />,
    );

    expect(screen.queryByRole("button", { name: "Plugins" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Projects" })).toBeVisible();
  });

  it("shows the Inbox row with its waiting count in every mode that wires it", async () => {
    const user = userEvent.setup();
    const openInbox = vi.fn();
    render(
      <SidebarNavigation
        actions={{ inbox: openInbox }}
        counts={{ inbox: 3 }}
        input={{ ...truthfulInput, inbox: "available" }}
      />,
    );
    const row = screen.getByRole("button", { name: "Inbox, 3 waiting" });
    // It ends with the number, as the other places' rows do.
    expect(row.querySelector(".count")).toHaveTextContent("3");
    await user.click(row);
    expect(openInbox).toHaveBeenCalledTimes(1);
  });

  it("keeps the Inbox row quiet when nothing is waiting", () => {
    render(
      <SidebarNavigation
        actions={{ inbox: vi.fn() }}
        input={{ ...truthfulInput, inbox: "available" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Inbox" })).toBeVisible();
  });

  it("styles New thread like the standard sidebar rows and nests threads under Projects", () => {
    render(
      <SidebarNavigation
        actions={{ "new-thread": vi.fn(), plugins: vi.fn() }}
        input={{
          automationsEnabled: false,
          agentsCenterEnabled: false,
          artifactLibrary: "unavailable",
          createThread: "available",
          inbox: "unavailable",
          plugins: "available",
          projects: "available",
          pullRequests: "unavailable",
          githubIssues: "unavailable",
          linearIssues: "unavailable",
          threadBoard: "unavailable",
        }}
        projectSection={<nav aria-label="Projects">Projects</nav>}
      />,
    );

    expect(screen.getByRole("button", { name: "New thread" })).toHaveClass("sidebar-item");
    expect(screen.queryByRole("button", { name: "Plugins" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /thread board/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Recent chats" })).not.toBeInTheDocument();
  });
});
