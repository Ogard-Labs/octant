import type { ProjectSummary } from "@octant/contracts/projects";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectIconContext, createProjectIconSource } from "./ProjectIcon";
import { ProjectsDirectory } from "./ProjectsDirectory";

describe("ProjectsDirectory", () => {
  it("offers to clear the filters when no Project matches the search", async () => {
    const user = userEvent.setup();
    const project = {
      id: "20000000-0000-4000-8000-000000000001",
      name: "Octant",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;

    render(<ProjectsDirectory onOpenProject={vi.fn()} projects={[project]} />);
    const directory = screen.getByRole("navigation", { name: "Projects" });

    await user.type(
      within(directory).getByRole("searchbox", { name: "Search Projects" }),
      "missing",
    );
    const noMatch = within(directory).getByRole("status");
    expect(noMatch).toHaveTextContent("No Projects match.");
    // Where the rows would be, under the search, not centred in the page's box.
    expect(noMatch.parentElement).toHaveClass("projects-directory__no-match");
    await user.click(within(directory).getByRole("button", { name: "Clear search" }));
    expect(within(directory).getByRole("button", { name: /Octant, Project/ })).toBeVisible();
  });

  it("shows where each Project lives and what goes on in it, naming only a state that needs the person", () => {
    const project = {
      id: "20000000-0000-4000-8000-000000000003",
      name: "Harbor",
      lifecycle: "active",
      pinned: false,
      rank: "0/2",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/harbor" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    const moved = {
      ...project,
      id: "20000000-0000-4000-8000-000000000004",
      name: "Moved",
      binding: { canonicalRoot: "/Volumes/Data/Builds/run-1/qa/moved" },
    } as unknown as ProjectSummary;
    render(
      <ProjectsDirectory
        availabilityByProject={
          new Map([[moved.id, { status: "unavailable", reason: "Folder moved" } as never]])
        }
        onOpenProject={vi.fn()}
        projects={[project, moved]}
        workByProject={new Map([[String(project.id), { threads: 3, working: 1, needsYou: 0 }]])}
      />,
    );
    expect(screen.getByRole("button", { name: /^Harbor, Project/ })).toHaveAccessibleDescription(
      "/opaque/harbor 1 working 3 threads",
    );
    expect(screen.queryByText("Available")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Moved, Project, Relink required" }),
    ).toHaveAccessibleDescription("/Volumes/Data/Builds/run-1/qa/moved Relink required 0 threads");
    // Only the middle of a long folder may be cut; the whole path is in its tooltip.
    const folder = screen.getByTitle("/Volumes/Data/Builds/run-1/qa/moved");
    expect(folder).toBeVisible();
    expect(folder.querySelector(".kept-end__tail")).toHaveAttribute("data-text", "/qa/moved");
  });

  it("says what a Project is and offers to add one when there is none", () => {
    render(<ProjectsDirectory onAddProject={vi.fn()} onOpenProject={vi.fn()} projects={[]} />);

    expect(screen.getByText("No Projects yet")).toBeVisible();
    expect(
      screen.getByText(
        "A Project keeps a folder, its threads and what agents should remember about it together.",
      ),
    ).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Add Project" })).not.toHaveLength(0);
  });

  it("draws no Back, since the rail opens it", () => {
    render(<ProjectsDirectory onOpenProject={vi.fn()} projects={[]} />);

    expect(screen.queryByRole("button", { name: /^Back/ })).toBeNull();
  });
});

describe("ProjectsDirectory rail pins", () => {
  const project = (id: string, name: string, lifecycle = "active") =>
    ({
      id,
      name,
      lifecycle,
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: `/opaque/${name}` },
      codeAccessPersistence: "current-session",
    }) as unknown as ProjectSummary;
  const harbor = project("20000000-0000-4000-8000-000000000005", "Harbor");
  const closed = project("20000000-0000-4000-8000-000000000006", "Closed", "archived");
  const pinnableIds = new Set([String(harbor.id)]);

  it("pins and unpins a Project from its row menu without opening it", async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();
    const onChange = vi.fn();
    const page = (pinnedIds: ReadonlySet<string>) => (
      <ProjectsDirectory
        onOpenProject={onOpenProject}
        projects={[harbor, closed]}
        railPins={{ pinnedIds, pinnableIds, onChange }}
      />
    );
    const { rerender } = render(page(new Set()));
    // The rail draws no archived Project, so its menu offers no pin.
    await user.click(screen.getByRole("button", { name: "Actions for Closed" }));
    expect(await screen.findByRole("menuitem", { name: "Open Project" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Pin to rail" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Actions for Harbor" }));
    await user.click(await screen.findByRole("menuitem", { name: "Pin to rail" }));
    expect(onChange).toHaveBeenLastCalledWith(harbor.id, true);

    rerender(page(pinnableIds));
    await user.click(screen.getByRole("button", { name: "Actions for Harbor" }));
    await user.click(await screen.findByRole("menuitem", { name: "Unpin from rail" }));
    expect(onChange).toHaveBeenLastCalledWith(harbor.id, false);
    expect(onOpenProject).not.toHaveBeenCalled();
  });

  it("holds the pin back with its reason when the rail is full", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ProjectsDirectory
        onOpenProject={vi.fn()}
        projects={[harbor]}
        railPins={{ pinnedIds: new Set(["1", "2", "3", "4", "5", "6"]), pinnableIds, onChange }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Actions for Harbor" }));
    const pin = await screen.findByRole("menuitem", { name: "Pin to rail" });
    expect(pin).toHaveAttribute("aria-disabled", "true");
    expect(pin).toHaveAccessibleDescription("The rail holds 6 Projects");
    await user.click(pin);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("offers no pin in a window that draws no rail", async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();
    render(<ProjectsDirectory onOpenProject={onOpenProject} projects={[harbor]} />);
    await user.click(screen.getByRole("button", { name: "Actions for Harbor" }));
    const open = await screen.findByRole("menuitem", { name: "Open Project" });
    expect(screen.queryByRole("menuitem", { name: "Pin to rail" })).toBeNull();
    await user.click(open);
    expect(onOpenProject).toHaveBeenCalledWith(harbor);
  });
});

describe("ProjectsDirectory icons", () => {
  const withIcon = {
    id: "20000000-0000-4000-8000-000000000002",
    name: "Harbor",
    lifecycle: "active",
    pinned: false,
    rank: "0/2",
    version: 1,
    createdAt: "2026-07-21T12:00:00.000Z",
    updatedAt: "2026-07-21T12:00:00.000Z",
    type: "code",
    binding: { canonicalRoot: "/opaque/harbor" },
    codeAccessPersistence: "current-session",
  } as unknown as ProjectSummary;
  const without = {
    ...withIcon,
    id: "20000000-0000-4000-8000-000000000003",
    name: "Plain",
  } as unknown as ProjectSummary;

  it("shows a Project's own icon when the host has one and Octant's mark when it does not", async () => {
    URL.createObjectURL = vi.fn(() => "blob:harbor-icon");
    const fetcher = vi.fn(async (input: URL | RequestInfo) => {
      const hasIcon = String(input).includes(String(withIcon.id));
      return {
        ok: hasIcon,
        blob: async () => new Blob(["<svg/>"], { type: "image/svg+xml" }),
      };
    }) as unknown as typeof fetch;
    const source = createProjectIconSource({
      serverUrl: "http://127.0.0.1:1/",
      windowCapability: "capability",
      fetcher,
    });

    const { container } = render(
      <ProjectIconContext.Provider value={source}>
        <ProjectsDirectory onOpenProject={vi.fn()} projects={[withIcon, without]} />
      </ProjectIconContext.Provider>,
    );

    await waitFor(() => expect(container.querySelectorAll("img.project-icon")).toHaveLength(1));
    expect(container.querySelector("img.project-icon")).toHaveAttribute("src", "blob:harbor-icon");
    expect(container.querySelectorAll(".project-mark")).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
