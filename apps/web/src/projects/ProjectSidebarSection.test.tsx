import { decodeThreadId, decodeThreadWithFolderGrant, decodeUtcTimestamp } from "@octant/contracts";
import { INDEFINITE_SNOOZE_UNTIL } from "@octant/domain";
import type { ContextHealth } from "@octant/contracts/context";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  type SidebarRowLayouts,
  type SidebarRowProperties,
} from "@octant/contracts/shell";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sidebarProjects, sidebarThreads } from "../app/sidebarThreads";
import type { SharedProjectViews } from "../checkout/codeProjectViewModel";
import { sidebarThreadsWithWorkers } from "../checkout/coordinatorWorkerListing";
import { buildFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import { HostNetworkNameContext } from "../platform";
import { writeShowsArchivedThreads } from "../shell/activityViewModel";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { readSidebarThreadOrder } from "../shell/sidebarThreadOrder";
import {
  SidebarThreadDragContext,
  useWorkspaceSurfaceDrag,
  type SidebarThreadDragRow,
  type SidebarThreadDragTargets,
} from "../shell/useWorkspaceTabDrag";
import { runSidebarRowDrop, sidebarRowDropDestination } from "./sidebarRowDropRules";
import type { ThreadRowActions } from "./ThreadRowMenu";
import { ProjectHuesContext } from "./ProjectIcon";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { PROJECT_COLOR_HUES, projectMarkHues } from "./projectMarkHues";
import {
  ProjectSidebarSection,
  ProjectStatusMarks,
  type ProjectSidebarSectionProps,
} from "./ProjectSidebarSection";
import { ProjectThreadStatus } from "./ProjectThreadList";

const stylesheet = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");

// Activity is the default arrangement, so tests that read Projects choose it first.
function chooseProjectTree(modes: ReadonlyArray<string> = ["chat", "work", "code"]): void {
  for (const mode of modes) {
    window.localStorage.setItem(`octant.sidebar.activity-view.v1.${mode}`, "off");
  }
}

type Arrangement = "Activity" | "Projects";

// Pre-load the lazy filter menu chunk so CI transform contention cannot trip
// findByRole's 1s default timeout on the first menu open.
beforeAll(async () => {
  await import("./ProjectViewFilterMenuItems");
  await import("./SidebarRowCustomizer");
  await import("./ArchivedThreadsGroup");
});

// The arrangement is the first group of the list's filter menu; with no
// Project views to filter, the same group sits behind a lone glyph.
async function openArrangementMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: /^(Project view filters|Thread list view)/ }),
  );
  return screen.findByRole("group", { name: "Show threads as" }, { timeout: 5_000 });
}

async function chooseArrangement(
  user: ReturnType<typeof userEvent.setup>,
  name: Arrangement,
): Promise<void> {
  const group = await openArrangementMenu(user);
  await user.click(within(group).getByRole("menuitemradio", { name }));
}

async function expectArrangement(
  user: ReturnType<typeof userEvent.setup>,
  name: Arrangement,
  chosen: boolean,
): Promise<void> {
  const group = await openArrangementMenu(user);
  expect(within(group).getByRole("menuitemradio", { name })).toHaveAttribute(
    "aria-checked",
    chosen ? "true" : "false",
  );
  await user.keyboard("{Escape}");
}

const memoryProjectA = {
  id: "11111111-1111-4111-8111-111111111111" as ProjectId,
  name: "Test",
  pinned: false,
  type: "chat",
} as ProjectSummary;

const memoryProjectB = {
  id: "22222222-2222-4222-8222-222222222222" as ProjectId,
  name: "Research",
  pinned: false,
  type: "chat",
} as ProjectSummary;

/** The info card loads on the first approach to a row, so it can open a moment before its content. */
async function findThreadDetails(): Promise<HTMLElement> {
  const card = await screen.findByRole("group", { name: "Thread details" });
  await waitFor(() => expect(card).not.toBeEmptyDOMElement());
  return card;
}

describe("ProjectSidebarSection thread nesting", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  it("keeps hidden worker counts on a closed Project row while status marks are shown", async () => {
    const project = memoryProjectA;
    const user = userEvent.setup();
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      hiddenProjectWorkers: new Map([[String(project.id), { working: 2, attention: 1 }]]),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projects: [project],
      threads: [],
    };
    const { rerender } = render(<ProjectSidebarSection {...props} />);
    expect(screen.getByRole("img", { name: "Test: 1 needs you, 2 working" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Collapse Test" }));
    expect(screen.getByRole("img", { name: "Test: Needs you" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Test: Working (2 threads)" })).toBeVisible();
    rerender(
      <ProjectSidebarSection
        {...props}
        rowProperties={{
          ...DEFAULT_SIDEBAR_ROW_PROPERTIES,
          projects: { ...DEFAULT_SIDEBAR_ROW_PROPERTIES.projects, status: false },
        }}
      />,
    );
    expect(screen.queryByRole("img", { name: /Needs you|Working/i })).toBeNull();
  });

  it("shows a timestamped progress line on named coordinators and Project rows without duplicating or altering ordinary threads", () => {
    const project = memoryProjectA;
    const nowIso = new Date().toISOString();
    const projectProgress = {
      text: "Installer review is waiting on checks",
      updatedAt: decodeUtcTimestamp(nowIso),
      kind: "waiting" as const,
    };
    const namedCoordinatorProgress = {
      text: "Release build failed",
      updatedAt: decodeUtcTimestamp(nowIso),
      kind: "failed" as const,
    };
    const { rerender } = render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectCoordinatorProgress={new Map([[String(project.id), projectProgress]])}
        projects={[project]}
        threads={[
          {
            threadId: "coord-1",
            title: "Release coordinator",
            projectId: String(project.id),
            coordinator: true,
            coordinatorProgress: namedCoordinatorProgress,
            updatedAt: nowIso,
          },
          {
            threadId: "ordinary-1",
            title: "Ordinary bugfix",
            projectId: String(project.id),
            coordinatorProgress: namedCoordinatorProgress,
            updatedAt: nowIso,
          },
        ]}
      />,
    );

    // Project row shows its permanent conversation progress line when no Project conversation row is listed.
    expect(screen.getByText(/Installer review is waiting on checks/)).toBeVisible();
    // Named coordinator shows its own progress line once; ordinary thread ignores coordinatorProgress.
    expect(screen.getAllByText(/Release build failed/)).toHaveLength(1);

    // When a visible Project conversation entry is listed under the Project, the Project row does not repeat it.
    rerender(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectCoordinatorProgress={new Map([[String(project.id), projectProgress]])}
        projects={[project]}
        threads={[
          {
            threadId: "proj-conv-1",
            title: "Project conversation",
            projectId: String(project.id),
            coordinator: true,
            projectConversation: true,
            coordinatorProgress: projectProgress,
            updatedAt: nowIso,
          },
        ]}
      />,
    );
    expect(screen.getAllByText(/Installer review is waiting on checks/)).toHaveLength(1);
  });

  it("offers independent Project conversations and Named coordinators toggles and clears an empty filtered list", async () => {
    const user = userEvent.setup();
    const onProjectConversations = vi.fn();
    const onNamedCoordinators = vi.fn();
    const onWorkersInSidebar = vi.fn();
    const onReset = vi.fn();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showProjectConversations: false,
          onShowProjectConversationsChange: onProjectConversations,
          showNamedCoordinators: false,
          onShowNamedCoordinatorsChange: onNamedCoordinators,
          showWorkersInSidebar: false,
          onShowWorkersInSidebarChange: onWorkersInSidebar,
          onReset,
        }}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[]}
      />,
    );

    // Empty filtered state explains nothing was deleted and offers Clear filters.
    expect(screen.getByRole("status")).toHaveTextContent(
      /No threads match\. Nothing was deleted\./,
    );
    // Project headers and menus remain visible and usable under visibility-only filtering!
    expect(screen.getByText(memoryProjectA.name)).toBeVisible();
    expect(
      screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onReset).toHaveBeenCalledTimes(1);

    // Sidebar filter menu exposes independent toggles plus worker shortcut and Reset filters.
    await user.click(screen.getByRole("button", { name: "Thread list view" }));
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Project conversations" }),
    );
    expect(onProjectConversations).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("menuitemcheckbox", { name: "Named coordinators" }));
    expect(onNamedCoordinators).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("menuitemcheckbox", { name: "Show workers in sidebar" }));
    expect(onWorkersInSidebar).toHaveBeenCalledWith(true);
  });

  it("hides worker titles in sidebar progress lines when workers are hidden or display masking is active", () => {
    const nowIso = new Date().toISOString();
    const project = {
      ...memoryProjectA,
      type: "code",
      binding: { canonicalRoot: "/workspace/alpha" },
    } as ProjectSummary;
    const progress = {
      text: "Payroll migration: shell cat secret.env",
      genericText: "1 worker running",
      updatedAt: decodeUtcTimestamp(nowIso),
      kind: "working" as const,
    };

    const { rerender } = render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showWorkersInSidebar: false,
        }}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[project]}
        threads={[
          {
            threadId: "coord-priv",
            title: "Release coordinator",
            projectId: String(project.id),
            coordinator: true,
            coordinatorProgress: progress,
            updatedAt: nowIso,
          },
        ]}
      />,
    );
    expect(screen.getByText(/1 worker running/)).toBeVisible();
    expect(screen.queryByText(/Payroll migration/)).toBeNull();
    expect(screen.queryByText(/secret\.env/)).toBeNull();

    // Even with Show workers on, display/broadcast masking suppresses worker titles and tool arguments.
    rerender(
      <SettingsDisplayMaskContext.Provider value={{ enabled: true }}>
        <ProjectSidebarSection
          archivedProjects={[]}
          availabilityByProject={new Map()}
          coordinatorFilter={{
            active: false,
            onChange: vi.fn(),
            showWorkersInSidebar: true,
          }}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[project]}
          threads={[
            {
              threadId: "coord-priv",
              title: "Release coordinator",
              projectId: String(project.id),
              coordinator: true,
              coordinatorProgress: progress,
              updatedAt: nowIso,
            },
          ]}
        />
      </SettingsDisplayMaskContext.Provider>,
    );
    expect(screen.getByText(/1 worker running/)).toBeVisible();
    expect(screen.queryByText(/Payroll migration/)).toBeNull();
    expect(screen.queryByText(/secret\.env/)).toBeNull();

    // Global sidebar: true + per-Project override { sidebar: false, board: true } hides worker titles for that Project.
    const visibleProject = {
      ...memoryProjectB,
      type: "code",
      binding: { canonicalRoot: "/workspace/beta" },
    } as ProjectSummary;
    rerender(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showWorkersInSidebar: true,
          workerListingByProject: {
            [String(project.id)]: { sidebar: false, board: true },
          } as never,
        }}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[project, visibleProject]}
        threads={[
          {
            threadId: "coord-priv",
            title: "Release coordinator",
            projectId: String(project.id),
            coordinator: true,
            coordinatorProgress: progress,
            updatedAt: nowIso,
          },
          {
            threadId: "coord-visible",
            title: "Docs coordinator",
            projectId: String(visibleProject.id),
            coordinator: true,
            coordinatorProgress: {
              text: "Docs worker is running",
              genericText: "1 worker running",
              updatedAt: decodeUtcTimestamp(nowIso),
              kind: "working",
            },
            updatedAt: nowIso,
          },
        ]}
      />,
    );
    expect(screen.getByText(/Docs worker is running/)).toBeVisible();
    expect(screen.getByText(/1 worker running/)).toBeVisible();
    expect(screen.queryByText(/Payroll migration/)).toBeNull();
    expect(screen.queryByText(/secret\.env/)).toBeNull();
  });

  it("keeps one empty Projects affordance and hides an empty Archive", () => {
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onAddProject={vi.fn()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add Project" })).toBeVisible();
    // The heading is not left hanging over nothing: one quiet line says so,
    // and offers the one thing to do.
    expect(screen.getByText(/No Projects yet\./)).toBeVisible();
    expect(screen.getByRole("button", { name: "Add a Project" })).toBeVisible();
    expect(screen.queryByText("No Projects in this mode.")).toBeNull();
    expect(screen.queryByText("Archive")).toBeNull();
  });

  it("lists Projects together but reorders only against a Project of the same kind", async () => {
    const user = userEvent.setup();
    const onReorder = vi.fn();
    const code = {
      ...memoryProjectA,
      id: "33333333-3333-4333-8333-333333333333" as ProjectId,
      type: "code",
      name: "Desktop",
      binding: { canonicalRoot: "/desktop" },
    } as ProjectSummary;
    render(
      <ProjectSidebarSection
        activityMode="all"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={onReorder}
        onRestore={vi.fn()}
        projects={[memoryProjectA, code, memoryProjectB]}
      />,
    );

    expect(screen.getByRole("button", { name: "Project actions for Desktop" })).toBeVisible();
    screen.getByRole("button", { name: "Project actions for Test" }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(onReorder).toHaveBeenCalledWith(memoryProjectA.id, false, undefined, memoryProjectB.id);
  });

  it("does not say No Projects yet when a saved view hides every Project in the mode", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.folder.project-views.v1",
      JSON.stringify({
        activeViewId: "view-empty",
        views: [
          {
            id: "view-empty",
            name: "Empty",
            projectIds: ["00000000-0000-4000-8000-000000000000"],
            filters: { grouping: "none" },
          },
        ],
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onAddProject={vi.fn()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewsMode="work"
        projects={[memoryProjectA]}
      />,
    );

    expect(screen.queryByText(/No Projects yet\./)).toBeNull();
    expect(screen.queryByText(/Your Projects are in Code\./)).toBeNull();
    expect(screen.queryByRole("button", { name: "Switch to Code" })).toBeNull();
  });

  it("keeps the empty Projects line when no mode has Projects", () => {
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onAddProject={vi.fn()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[]}
      />,
    );

    expect(screen.getByText(/No Projects yet\./)).toBeVisible();
    expect(screen.queryByText(/Your Projects are in Code\./)).toBeNull();
  });

  it("offers only the organization menu when an empty section has no add action", () => {
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[]}
      />,
    );

    const projects = screen.getByRole("region", { name: "Projects" });
    expect(within(projects).getByRole("button")).toHaveAccessibleName("Project organization");
  });

  it("nests threads under their Project and keeps Unfiled for threads with none", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    const onNewThreadInProject = vi.fn();
    const onProjectOpen = vi.fn();

    render(
      <ProjectSidebarSection
        activeThreadId="thread-unfiled"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onNewThreadInProject={onNewThreadInProject}
        onProjectOpen={onProjectOpen}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[memoryProjectA, memoryProjectB]}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-a",
            title: "Planning",
            unread: true,
          },
          {
            projectId: String(memoryProjectB.id),
            threadId: "thread-b",
            title: "Notes",
          },
          {
            threadId: "thread-unfiled",
            title: "Loose chat",
          },
        ]}
      />,
    );

    const projects = screen.getByRole("navigation", { name: "Projects" });
    expect(within(projects).getByRole("button", { name: /Planning/i })).toBeVisible();
    expect(within(projects).getByRole("button", { name: /Notes/i })).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse No Project" })).toBeVisible();
    expect(screen.getByRole("button", { name: /Loose chat/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("navigation", { name: "Recent chats" })).not.toBeInTheDocument();

    const disclosure = screen.getByRole("button", { name: "Collapse Test" });
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await user.click(disclosure);
    expect(screen.queryByRole("button", { name: /Planning/i })).not.toBeInTheDocument();
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await user.click(disclosure);
    expect(screen.getByRole("button", { name: /Planning/i })).toBeVisible();

    screen.getByRole("button", { name: "Project organization" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitemradio", { name: /Manual order/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("menuitemradio", { name: /Alphabetical/i }));
    expect(
      screen
        .getAllByRole("button", { name: /^(Collapse|Expand) (Test|Research)$/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Collapse Research", "Collapse Test"]);

    const projectActions = screen.getByRole("button", {
      name: "Project actions for Test",
    });
    projectActions.focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Open Project" }));
    expect(onProjectOpen).toHaveBeenCalledWith(memoryProjectA);

    const newThread = screen.getByRole("button", { name: "New thread in Test" });
    expect(newThread).toHaveAttribute("title", "New thread");
    expect(newThread).toHaveClass("project-row__new-thread");
    expect(newThread.closest(".project-row")).not.toBeNull();
    expect(newThread.closest(".project-threads")).toBeNull();
    expect(newThread).not.toHaveTextContent("New thread in Test");
    await user.click(newThread);
    expect(onNewThreadInProject).toHaveBeenCalledExactlyOnceWith(memoryProjectA.id);
    newThread.focus();
    await user.keyboard("{Enter}");
    expect(onNewThreadInProject).toHaveBeenCalledTimes(2);
    expect(onNewThreadInProject).toHaveBeenLastCalledWith(memoryProjectA.id);
    await user.click(screen.getByRole("button", { name: /Planning/i }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-a");
  });

  it("lists threads without a Project under No Project after the Project rows", () => {
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[
          { projectId: String(memoryProjectA.id), threadId: "thread-a", title: "Planning" },
          { threadId: "thread-loose", title: "Loose thread", unread: true },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Collapse No Project" })).toBeVisible();
    const unfiled = screen.getByRole("region", { name: "No Project" });
    expect(within(unfiled).getByRole("button", { name: /Loose thread/ })).toBeVisible();
    expect(within(unfiled).getByTitle("Finished")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Projects" })).getByRole("button", {
        name: /Planning/,
      }),
    ).toBeVisible();
  });

  it("reads and filters a separate folder Project View set", async () => {
    window.localStorage.setItem(
      "octant.thread.folder.project-views.v1",
      JSON.stringify({
        activeViewId: "view-writing",
        views: [
          {
            id: "view-writing",
            name: "Writing",
            projectIds: [String(memoryProjectB.id)],
            icon: "folder",
            color: "neutral",
          },
        ],
      }),
    );
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewsMode="work"
        projects={[memoryProjectA, memoryProjectB]}
      />,
    );

    expect(screen.getByRole("button", { name: "Project view, Writing" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse Research" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Collapse Test" })).not.toBeInTheDocument();
  });

  it("tells the search which Projects the saved view shows, and nothing to narrow under All Projects", () => {
    window.localStorage.setItem(
      "octant.thread.folder.project-views.v1",
      JSON.stringify({
        activeViewId: "view-writing",
        views: [
          {
            id: "view-writing",
            name: "Writing",
            projectIds: [String(memoryProjectB.id)],
            icon: "folder",
            color: "neutral",
          },
        ],
      }),
    );
    const onSearchScopeChange = vi.fn();
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSearchScopeChange,
      projectViewsEnabled: true,
      projectViewsMode: "work",
      projects: [memoryProjectA, memoryProjectB],
    } as const;
    const { rerender, unmount } = render(<ProjectSidebarSection {...props} />);
    expect(onSearchScopeChange).toHaveBeenLastCalledWith([String(memoryProjectB.id)]);

    // The same Projects again ask for no new search.
    rerender(<ProjectSidebarSection {...props} projects={[...props.projects]} />);
    expect(onSearchScopeChange).toHaveBeenCalledTimes(1);
    unmount();

    window.localStorage.setItem(
      "octant.thread.folder.project-views.v1",
      JSON.stringify({ activeViewId: "all", views: [] }),
    );
    render(<ProjectSidebarSection {...props} />);
    expect(onSearchScopeChange).toHaveBeenLastCalledWith(undefined);
  });

  it("expands and focuses the requested Project thread list", async () => {
    const user = userEvent.setup();
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projects: [memoryProjectA],
      threads: [
        {
          projectId: String(memoryProjectA.id),
          threadId: "thread-a",
          title: "Planning",
        },
      ],
    };
    const { rerender } = render(<ProjectSidebarSection {...props} />);

    await user.click(screen.getByRole("button", { name: "Collapse Test" }));
    expect(screen.queryByRole("button", { name: "Planning" })).not.toBeInTheDocument();

    rerender(
      <ProjectSidebarSection
        {...props}
        expandProjectThreadsRequest={{
          projectId: memoryProjectA.id,
          sequence: 1,
        }}
      />,
    );

    const threads = await screen.findByRole("region", {
      name: "Threads in Test",
    });
    expect(within(threads).getByRole("button", { name: "Planning" })).toBeVisible();
    await waitFor(() => expect(threads).toHaveFocus());
  });

  it("shows the complete thread hierarchy without segmented filters", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[]}
        threadGroups={{
          recents: [
            {
              navigationId: "local:code:00000000-0000-4000-8000-000000000901",
              threadId: "00000000-0000-4000-8000-000000000901",
              title: "Duplicate title",
              meta: "GPT-5",
            },
          ],
          all: [
            {
              navigationId: "local:code:00000000-0000-4000-8000-000000000901",
              threadId: "00000000-0000-4000-8000-000000000901",
              title: "Duplicate title",
              meta: "GPT-5",
            },
            {
              navigationId: "host-b:code:00000000-0000-4000-8000-000000000901",
              threadId: "00000000-0000-4000-8000-000000000901",
              title: "Duplicate title",
              meta: "Claude",
            },
          ],
          unfiled: [
            {
              navigationId: "host-b:code:00000000-0000-4000-8000-000000000901",
              threadId: "00000000-0000-4000-8000-000000000901",
              title: "Duplicate title",
              meta: "Claude",
            },
          ],
        }}
      />,
    );

    expect(screen.queryByRole("tab", { name: "Recents" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Collapse No Project" })).not.toBeInTheDocument();
    const duplicateTitles = screen.getAllByRole("button", {
      name: /Duplicate title/,
    });
    expect(duplicateTitles).toHaveLength(2);
    await user.click(duplicateTitles[1]!);
    expect(onSelectThread).toHaveBeenCalledWith("host-b:code:00000000-0000-4000-8000-000000000901");
    expect(screen.getByRole("button", { name: "Collapse No Project" })).toBeVisible();
  });

  it("nests a checkout Project's threads under the checkout each one runs in", () => {
    const projectId = String(memoryProjectA.id);
    const primary = { checkoutKind: "existing-worktree", label: "main" } as const;
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projects: [memoryProjectA],
    };
    const { rerender } = render(
      <ProjectSidebarSection
        {...props}
        threads={[
          { projectId, threadId: "thread-1", title: "Fix the parser", checkoutChip: primary },
          { projectId, threadId: "thread-2", title: "Tidy imports", checkoutChip: primary },
        ]}
      />,
    );

    // One checkout is the common case, so the level stays out of the way.
    expect(screen.queryByRole("group", { name: /^(Primary checkout|Worktree)/ })).toBeNull();

    rerender(
      <ProjectSidebarSection
        {...props}
        threads={[
          { projectId, threadId: "thread-1", title: "Fix the parser", checkoutChip: primary },
          {
            projectId,
            threadId: "thread-3",
            title: "Try the new lexer",
            checkoutChip: { checkoutKind: "managed-worktree", label: "octant/lexer" },
          },
        ]}
      />,
    );

    const primaryGroup = screen.getByRole("group", { name: "Primary checkout, main" });
    const worktreeGroup = screen.getByRole("group", { name: "Worktree, octant/lexer" });
    expect(within(primaryGroup).getByRole("button", { name: /Fix the parser/ })).toBeVisible();
    expect(within(worktreeGroup).getByRole("button", { name: /Try the new lexer/ })).toBeVisible();
    // The heading names the branch once, so the rows under it do not repeat it.
    expect(within(worktreeGroup).getAllByText("octant/lexer")).toHaveLength(1);
    // The heading is not a control: nothing about a checkout opens from here.
    expect(within(primaryGroup).getAllByRole("button")).toHaveLength(1);
  });

  it("keeps an unavailable thread list actionable without hiding Projects", async () => {
    const user = userEvent.setup();
    const onRetryThreads = vi.fn();
    const onRetryOther = vi.fn();
    const onRetryLoading = vi.fn();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[memoryProjectA]}
        threadsPending
        threadNotices={
          <ProjectThreadStatus
            sources={[
              {
                status: "unavailable",
                errorMessage: "The host refused the list.",
                onRetry: onRetryThreads,
              },
              {
                status: "unavailable",
                errorMessage: "The host refused the list.",
                onRetry: onRetryOther,
              },
              { status: "loading", onRetry: onRetryLoading },
            ]}
          />
        }
      />,
    );

    expect(screen.getByRole("button", { name: "Collapse Test" })).toBeVisible();
    expect(screen.getByRole("status", { name: "Thread list status" })).toHaveTextContent(
      /^The host refused the list\.\s*Retry threads$/,
    );
    await user.click(screen.getByRole("button", { name: "Retry threads" }));
    expect(onRetryThreads).toHaveBeenCalledOnce();
    expect(onRetryOther).toHaveBeenCalledOnce();
    expect(onRetryLoading).not.toHaveBeenCalled();
  });
});

describe("ProjectSidebarSection pinned ordering", () => {
  const pinnedBeta = {
    id: "33333333-3333-4333-8333-333333333333" as ProjectId,
    name: "Beta",
    pinned: true,
    type: "chat",
  } as ProjectSummary;
  const pinnedAlpha = {
    id: "44444444-4444-4444-8444-444444444444" as ProjectId,
    name: "Alpha",
    pinned: true,
    type: "chat",
  } as ProjectSummary;

  it("moves focus into a Project's menu, opened with Enter, once its items load", async () => {
    const user = userEvent.setup();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[pinnedAlpha]}
      />,
    );
    screen.getByRole("button", { name: "Project actions for Alpha" }).focus();
    await user.keyboard("{Enter}");
    const first = await screen.findByRole("menuitem", { name: "Open Project" });
    await waitFor(() => expect(first).toHaveFocus());
  });

  it("disables manual moves for pinned Projects while a sort is active", async () => {
    const user = userEvent.setup();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[pinnedBeta, pinnedAlpha, memoryProjectA]}
      />,
    );

    screen.getByRole("button", { name: "Project organization" }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitemradio", { name: /Alphabetical/i }));

    const pinnedNav = screen.getByRole("navigation", { name: "Projects" });
    const pinnedActions = within(pinnedNav).getByRole("button", {
      name: "Project actions for Alpha",
    });
    pinnedActions.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Move down" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    screen.getByRole("button", { name: "Project organization" }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitemradio", { name: /Manual order/i }));
    const manualActions = screen.getByRole("button", {
      name: "Project actions for Alpha",
    });
    manualActions.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: "Move up" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

describe("ProjectSidebarSection rail pins", () => {
  it("pins and unpins a Project to the icon rail from its row menu", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      projects: [memoryProjectA],
    };
    const { rerender } = render(
      <ProjectSidebarSection {...props} railPins={{ pinnedIds: new Set(), onChange }} />,
    );
    screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Pin to rail" }));
    expect(onChange).toHaveBeenCalledWith(memoryProjectA.id, true);

    rerender(
      <ProjectSidebarSection
        {...props}
        railPins={{ pinnedIds: new Set([String(memoryProjectA.id)]), onChange }}
      />,
    );
    screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Unpin from rail" }));
    expect(onChange).toHaveBeenLastCalledWith(memoryProjectA.id, false);
  });
});

describe("ProjectSidebarSection full rail", () => {
  it("disables Pin to rail with its reason when the rail already holds six, and still unpins", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const six = new Set(["1", "2", "3", "4", "5", "6"]);
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      projects: [memoryProjectA],
    };
    const { rerender } = render(
      <ProjectSidebarSection {...props} railPins={{ pinnedIds: six, onChange }} />,
    );
    screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }).focus();
    await user.keyboard("{ArrowDown}");
    const pin = await screen.findByRole("menuitem", { name: "Pin to rail" });
    expect(pin).toHaveAttribute("aria-disabled", "true");
    expect(pin).toHaveAttribute("aria-description", "The rail holds 6 Projects");
    expect(pin).toHaveAttribute("title", "The rail holds 6 Projects");
    await user.keyboard("{Escape}");

    rerender(
      <ProjectSidebarSection
        {...props}
        railPins={{ pinnedIds: new Set([...six, String(memoryProjectA.id)]), onChange }}
      />,
    );
    screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }).focus();
    await user.keyboard("{ArrowDown}");
    const unpin = await screen.findByRole("menuitem", { name: "Unpin from rail" });
    expect(unpin).not.toHaveAttribute("aria-disabled", "true");
  });
});

describe("ProjectSidebarSection archive", () => {
  it("archives a Project from its row menu", async () => {
    const user = userEvent.setup();
    const onArchive = vi.fn();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={onArchive}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[memoryProjectA]}
      />,
    );

    screen.getByRole("button", { name: `Project actions for ${memoryProjectA.name}` }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Archive Project" }));
    expect(onArchive).toHaveBeenCalledWith(memoryProjectA.id);
  });

  it("offers Restore Project for archived rows in an Archived Project View", async () => {
    const user = userEvent.setup();
    const onArchive = vi.fn();
    const onRestore = vi.fn();
    const archivedProject = { ...memoryProjectA, lifecycle: "archived" as const };
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { lifecycle: "archived" } }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[archivedProject]}
        availabilityByProject={new Map()}
        onArchive={onArchive}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={onRestore}
        projectViewsEnabled
        projects={[]}
      />,
    );

    const actions = screen.getByRole("button", {
      name: `Project actions for ${archivedProject.name}`,
    });
    actions.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.queryByRole("menuitem", { name: "Archive Project" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Restore Project" }));
    expect(onRestore).toHaveBeenCalledWith(archivedProject.id);
    expect(onArchive).not.toHaveBeenCalled();
  });

  it("leaves threads in no Project out of the Archived view and says when it has nothing", async () => {
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { lifecycle: "archived" } }),
    );
    const user = userEvent.setup();
    const onOpenArchive = vi.fn();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onOpenArchive={onOpenArchive}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[memoryProjectA]}
        threads={[
          { threadId: "loose", title: "Loose thread", updatedAt: "2026-08-23T10:00:00.000Z" },
        ]}
      />,
    );

    expect(screen.queryByText("Loose thread")).not.toBeInTheDocument();
    expect(screen.getByText("Archived Projects")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("No archived Projects");
    await user.click(screen.getByRole("button", { name: "Open Archive" }));
    expect(onOpenArchive).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Show active Projects" }));
    expect(screen.getByText("Loose thread")).toBeVisible();
    expect(screen.queryByText("Archived Projects")).not.toBeInTheDocument();
  });
});

describe("ProjectSidebarSection archived threads", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const archived = (id: string, title: string, updatedAt: string) =>
    ({ id, projectId: codeProjectA.id, title, updatedAt }) as never;
  const older = archived("old-1", "Retired importer", "2026-08-01T10:00:00.000Z");
  const newer = archived("old-2", "First draft of search", "2026-08-02T10:00:00.000Z");
  const listed = (threadId: string, title: string) => ({
    mode: "code" as const,
    projectId: String(codeProjectA.id),
    threadId,
    title,
    updatedAt: "2026-08-14T12:00:00.000Z",
  });

  function Sidebar(props: Partial<ProjectSidebarSectionProps>) {
    return (
      <ProjectSidebarSection
        activityMode="all"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[listed("plan", "Planning")]}
        {...props}
      />
    );
  }

  it("shows them last when asked, newest first, to open or restore, and keeps the choice", async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => ({ threads: [newer, older] }));
    const source = {
      checkoutThreadClient: { archivedThreads: read },
      onOpenThread: vi.fn(),
      onRestoreThread: vi.fn(),
    };
    const onOpenArchive = vi.fn();
    const sidebar = <Sidebar archivedThreads={source} onOpenArchive={onOpenArchive} />;
    const { unmount } = render(sidebar);
    expect(screen.queryByRole("region", { name: "Archived" })).toBeNull();
    // Nothing is read from the archive until the person asks for it.
    expect(read).not.toHaveBeenCalled();

    await openArrangementMenu(user);
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Show archived threads" }));
    await user.keyboard("{Escape}");
    const region = within(await screen.findByRole("region", { name: "Archived" }));
    expect(region.getByRole("button", { name: "Archived 2" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const row = await region.findByRole("button", { name: /^First draft of search/ });
    expect(row.querySelectorAll("[data-line]")).toHaveLength(1);
    expect(row.compareDocumentPosition(region.getByRole("button", { name: /^Retired/ }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // The list's own filter count stays as it was: nothing is hidden by this.
    expect(screen.getByRole("button", { name: "Project view filters" })).toBeVisible();

    await user.click(row);
    expect(source.onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "code", threadId: "old-2" }),
    );
    const restore = region.getAllByRole("button", { name: "Restore thread" });
    expect(restore).toHaveLength(2);
    expect(region.queryByRole("button", { name: "Settle thread" })).toBeNull();
    fireEvent.click(restore[1] as HTMLElement);
    expect(source.onRestoreThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "old-1", title: "Retired importer" }),
    );
    await user.click(region.getByRole("button", { name: "Open Archive" }));
    expect(onOpenArchive).toHaveBeenCalledOnce();

    unmount();
    render(sidebar);
    expect(await screen.findByRole("region", { name: "Archived" })).toBeVisible();
  });

  it("follows the list: a restored thread leaves at once and a thread just archived joins", async () => {
    writeShowsArchivedThreads(true);
    let threads = [newer];
    const read = vi.fn(async () => ({ threads }));
    const source = {
      checkoutThreadClient: { archivedThreads: read },
      onOpenThread: vi.fn(),
      onRestoreThread: vi.fn(),
    };
    const { rerender } = render(<Sidebar archivedThreads={source} />);
    const region = within(await screen.findByRole("region", { name: "Archived" }));
    expect(await region.findByText("First draft of search")).toBeVisible();

    threads = [older];
    rerender(
      <Sidebar archivedThreads={source} threads={[listed("old-2", "First draft of search")]} />,
    );
    expect(region.queryByText("First draft of search")).toBeNull();
    expect(await region.findByText("Retired importer")).toBeVisible();
  });

  it("says when nothing is archived, and when the archive could not be read", async () => {
    writeShowsArchivedThreads(true);
    const source = (
      archivedThreads: () => Promise<{ readonly threads: ReadonlyArray<never> }>,
    ) => ({
      checkoutThreadClient: { archivedThreads },
      onOpenThread: vi.fn(),
      onRestoreThread: vi.fn(),
    });
    const { unmount } = render(<Sidebar archivedThreads={source(async () => ({ threads: [] }))} />);
    expect(await screen.findByText("Nothing archived.")).toBeVisible();
    unmount();
    render(
      <Sidebar
        archivedThreads={source(async () => {
          throw new Error("offline");
        })}
      />,
    );
    expect(await screen.findByText("Some archived threads are unavailable for now.")).toBeVisible();
  });
});

describe("ProjectSidebarSection threads filed in no Project", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  it("groups each thread once and lets No Project collapse", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const props = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projects: [memoryProjectA],
      threads: [
        { projectId: String(memoryProjectA.id), threadId: "filed", title: "Project thread" },
        { threadId: "loose", title: "Loose thread" },
      ],
    };
    const { rerender } = render(<ProjectSidebarSection {...props} />);
    expect(screen.getAllByRole("button", { name: /Project thread/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Loose thread/ })).toHaveLength(1);
    const group = screen.getByRole("region", { name: "No Project" });
    expect(within(group).queryByRole("button", { name: /Project thread/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Collapse No Project" }));
    expect(screen.queryByRole("button", { name: /Loose thread/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Expand No Project" }));
    expect(screen.getByRole("button", { name: /Loose thread/ })).toBeVisible();
    rerender(
      <ProjectSidebarSection
        {...props}
        threads={props.threads.filter((thread) => thread.projectId !== undefined)}
      />,
    );
    expect(screen.queryByRole("region", { name: "No Project" })).toBeNull();
  });

  it("keeps the status rollup when No Project is collapsed", async () => {
    const user = userEvent.setup();
    render(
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
        threads={[{ threadId: "loose", title: "Loose thread", activity: "working" }]}
      />,
    );
    expect(screen.queryByRole("img", { name: "No Project: Working" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Collapse No Project" }));
    expect(screen.getByRole("img", { name: "No Project: Working" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Loose thread/ })).toBeNull();
  });

  it("keeps a Chat started without a Project under Recents in the All Projects view", () => {
    window.localStorage.clear();
    chooseProjectTree();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="work"
        projects={[memoryProjectA]}
        threads={[
          { projectId: String(memoryProjectA.id), threadId: "thread-a", title: "Planning" },
          { threadId: "thread-loose", title: "Quick question" },
        ]}
        unfiledLabel="Recents"
      />,
    );

    const recents = screen.getByRole("region", { name: "Recents" });
    expect(within(recents).getByRole("button", { name: /Quick question/ })).toBeVisible();
    window.localStorage.clear();
    chooseProjectTree();
  });
});

describe("ProjectSidebarSection activity view", () => {
  it("offers a Status row to the workspace as a drag, and does not open it on the click that ends one", async () => {
    window.localStorage.clear();
    const onSelectThread = vi.fn();
    let suppressNextClick = false;
    const drag: SidebarThreadDragTargets = {
      beginThreadDrag: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      consumeThreadClickSuppression: vi.fn(() => suppressNextClick),
      draggingRow: null,
      offerFiles: vi.fn(),
    };

    try {
      render(
        <SidebarThreadDragContext.Provider value={drag}>
          <ProjectSidebarSection
            archivedProjects={[]}
            availabilityByProject={new Map()}
            now={new Date("2026-08-14T15:00:00.000Z")}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={onSelectThread}
            projects={[memoryProjectA]}
            threads={[
              {
                projectId: String(memoryProjectA.id),
                threadId: "thread-idle-a",
                title: "Estimate app rebrand effort",
                updatedAt: "2026-08-13T18:00:00.000Z",
              },
            ]}
          />
        </SidebarThreadDragContext.Provider>,
      );
      // The list is the arrangement the sidebar opens on.
      await expectArrangement(userEvent.setup(), "Activity", true);
      const row = screen.getByRole("button", { name: /Estimate app rebrand effort/ });

      fireEvent.pointerDown(row, { button: 0, pointerId: 1 });
      expect(drag.beginThreadDrag).toHaveBeenCalledWith(expect.anything(), {
        rowId: "thread-idle-a",
        threadId: "thread-idle-a",
        title: "Estimate app rebrand effort",
        projectId: String(memoryProjectA.id),
      });
      fireEvent.pointerMove(row, { pointerId: 1 });
      fireEvent.pointerUp(row, { pointerId: 1 });
      expect(drag.onPointerMove).toHaveBeenCalledTimes(1);
      expect(drag.onPointerUp).toHaveBeenCalledTimes(1);

      // The click a completed drag ends with belongs to the drop.
      suppressNextClick = true;
      fireEvent.click(row);
      expect(onSelectThread).not.toHaveBeenCalled();

      suppressNextClick = false;
      fireEvent.click(row);
      expect(onSelectThread).toHaveBeenCalledWith("thread-idle-a");
    } finally {
      window.localStorage.clear();
    }
  });

  function sidebarDrag(
    overrides: Partial<SidebarThreadDragTargets> = {},
  ): SidebarThreadDragTargets {
    return {
      beginThreadDrag: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      consumeThreadClickSuppression: vi.fn(() => false),
      draggingRow: null,
      offerFiles: vi.fn(),
      ...overrides,
    };
  }

  function renderCodeStatus(
    drag: SidebarThreadDragTargets,
    threads: ReadonlyArray<ThreadNavigationItem>,
    onSelectThread = vi.fn(),
    statusHeadings = false,
  ) {
    return render(
      <SidebarThreadDragContext.Provider value={drag}>
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date("2026-08-14T15:00:00.000Z")}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={onSelectThread}
          projects={[memoryProjectA]}
          statusHeadings={statusHeadings}
          threadActions={{ onPinThread: vi.fn(), onCompleteThread: vi.fn() }}
          threads={threads}
        />
      </SidebarThreadDragContext.Provider>,
    );
  }

  it("reveals all snoozed threads from the list without opening one", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const select = vi.fn();
    renderCodeStatus(
      sidebarDrag(),
      [
        { threadId: "a", title: "Tomorrow", shelf: "snoozed", wakeLabel: "1d" },
        { threadId: "b", title: "Later", shelf: "snoozed", wakeLabel: "3d" },
      ],
      select,
    );
    expect(screen.queryByText("No threads yet")).toBeNull();
    expect(screen.getByText("All threads are snoozed")).toBeVisible();
    const show = screen.getByRole("button", { name: "Show 2 snoozed threads" });
    show.focus();
    await user.keyboard("{Enter}");
    const heading = screen.getByRole("button", { name: "Snoozed 2" });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /Tomorrow/ })).toHaveFocus();
    await user.keyboard("{End}{Home}");
    expect(heading).toHaveFocus();
    expect(select).not.toHaveBeenCalled();
  });

  it("leaves a mixed set of resting threads on their shelves without a first-run prompt", () => {
    window.localStorage.clear();
    renderCodeStatus(sidebarDrag(), [
      { threadId: "a", title: "Tomorrow", shelf: "snoozed", wakeLabel: "1d" },
      { threadId: "b", title: "Finished", shelf: "completed" },
    ]);
    expect(screen.getByText("Snoozed")).toBeVisible();
    expect(screen.getByText("Settled")).toBeVisible();
    expect(screen.queryByText("No threads yet")).toBeNull();
    expect(screen.queryByText("All threads are snoozed")).toBeNull();
  });

  it("starts the drag of a row under Pinned as leaving Pinned, with status headings or without, and offers a Pinned slot when nothing is pinned", () => {
    window.localStorage.clear();
    const drag = sidebarDrag();
    const pinnedAndLoose: ReadonlyArray<ThreadNavigationItem> = [
      {
        projectId: String(memoryProjectA.id),
        threadId: "thread-pinned",
        title: "Pinned plan",
        pinned: true,
        updatedAt: "2026-08-14T14:00:00.000Z",
      },
      {
        projectId: String(memoryProjectA.id),
        threadId: "thread-loose",
        title: "Loose ends",
        updatedAt: "2026-08-14T13:00:00.000Z",
      },
    ];
    try {
      // With headings on, the Pinned group is a drop region of its own, and a
      // row in it starts its drag as one that leaves Pinned.
      const headed = renderCodeStatus(drag, pinnedAndLoose, vi.fn(), true);
      fireEvent.pointerDown(screen.getByRole("button", { name: /Pinned plan/ }), {
        button: 0,
        pointerId: 1,
      });
      expect(drag.beginThreadDrag).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ pinned: true, fromPinned: true }),
      );
      expect(
        headed.container.querySelector('[data-sidebar-row-drop="pinned"]'),
      ).toHaveAccessibleName("Pinned");
      headed.unmount();

      // Without status headings Pinned is a group of its own all the same, so
      // the row under it leaves Pinned just as it does with them, and a row
      // after the pins starts any row's drag.
      const { container, rerender } = renderCodeStatus(drag, pinnedAndLoose);
      fireEvent.pointerDown(screen.getByRole("button", { name: /Pinned plan/ }), {
        button: 0,
        pointerId: 1,
      });
      expect(drag.beginThreadDrag).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ pinned: true, fromPinned: true }),
      );
      expect(
        container.querySelector('section[data-sidebar-row-drop="pinned"]'),
      ).toHaveAccessibleName("Pinned");
      fireEvent.pointerDown(screen.getByRole("button", { name: /Loose ends/ }), {
        button: 0,
        pointerId: 1,
      });
      expect(drag.beginThreadDrag).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.not.objectContaining({ fromPinned: true }),
      );
      expect(container.querySelector('nav[data-sidebar-row-drop="list"]')).not.toBeNull();

      // With no pinned thread, dragging a row offers a Pinned slot to drop on.
      const dragging = sidebarDrag({
        draggingRow: { rowId: "thread-loose", threadId: "thread-loose", title: "Loose ends" },
      });
      rerender(
        <SidebarThreadDragContext.Provider value={dragging}>
          <ProjectSidebarSection
            activityMode="code"
            archivedProjects={[]}
            availabilityByProject={new Map()}
            now={new Date("2026-08-14T15:00:00.000Z")}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={vi.fn()}
            projects={[memoryProjectA]}
            threadActions={{ onPinThread: vi.fn(), onCompleteThread: vi.fn() }}
            threads={[
              {
                projectId: String(memoryProjectA.id),
                threadId: "thread-loose",
                title: "Loose ends",
                updatedAt: "2026-08-14T13:00:00.000Z",
              },
            ]}
          />
        </SidebarThreadDragContext.Provider>,
      );
      expect(
        container.querySelector('.sidebar-row-drop-slot[data-sidebar-row-drop="pinned"]'),
      ).not.toBeNull();
    } finally {
      window.localStorage.clear();
    }
  });

  it("offers a Settled slot while a row is dragged, and starts a settled row's drag from its shelf", () => {
    window.localStorage.clear();
    const drag = sidebarDrag({
      draggingRow: { rowId: "thread-open", threadId: "thread-open", title: "Open work" },
    });
    try {
      const { container } = renderCodeStatus(drag, [
        {
          projectId: String(memoryProjectA.id),
          threadId: "thread-open",
          title: "Open work",
          updatedAt: "2026-08-14T13:00:00.000Z",
        },
      ]);
      // Nothing has settled yet, so the dragged row gets a Settled slot.
      expect(
        container.querySelector('.sidebar-row-drop-slot[data-sidebar-row-drop="completed"]'),
      ).toHaveTextContent("Settled");
    } finally {
      window.localStorage.clear();
    }
    cleanup();
    const settledDrag = sidebarDrag();
    try {
      const { container } = renderCodeStatus(settledDrag, [
        {
          projectId: String(memoryProjectA.id),
          threadId: "thread-done",
          title: "Finished work",
          completedAt: "2026-08-14T14:00:00.000Z",
          shelf: "completed",
          updatedAt: "2026-08-14T14:00:00.000Z",
        },
      ]);
      const shelf = container.querySelector('[data-sidebar-row-drop="completed"]');
      expect(shelf).toHaveAttribute("data-shelf", "completed");
      fireEvent.click(within(shelf as HTMLElement).getByText("Settled"));
      fireEvent.pointerDown(screen.getByRole("button", { name: /Finished work/ }), {
        button: 0,
        pointerId: 1,
      });
      expect(settledDrag.beginThreadDrag).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ shelf: "completed" }),
      );
    } finally {
      window.localStorage.clear();
    }
  });

  function DropHarness(props: {
    readonly handlers: Pick<
      ThreadRowActions,
      "onPinThread" | "onCompleteThread" | "onReopenThread" | "onWakeThread"
    >;
    readonly onSelectThread?: (threadId: string) => void;
    readonly threads: ReadonlyArray<ThreadNavigationItem>;
    readonly statusHeadings?: boolean;
  }) {
    const rows = useRef(new Map<string, SidebarThreadDragRow>());
    const drag = useWorkspaceSurfaceDrag({
      resolveSidebarDrop: (point, source) => {
        const row = rows.current.get(source.dragKey);
        return row === undefined ? null : sidebarRowDropDestination({ point, row });
      },
      onDrop: (source, destination) => {
        const row = rows.current.get(source.dragKey);
        if (row !== undefined && destination.kind === "sidebar") {
          runSidebarRowDrop(destination.action, row, props.handlers);
        }
      },
    });
    const targets: SidebarThreadDragTargets = {
      beginThreadDrag: (event, row) => {
        rows.current.set(`thread:${row.rowId}`, row);
        drag.onPointerDown(event, {
          dragKey: `thread:${row.rowId}`,
          surface: {} as never,
          title: row.title,
        });
      },
      onPointerMove: drag.onPointerMove,
      onPointerUp: drag.onPointerUp,
      onPointerCancel: drag.onPointerCancel,
      consumeThreadClickSuppression: (rowId) => drag.consumeSuppressedClick(`thread:${rowId}`),
      draggingRow:
        drag.active === null ? null : (rows.current.get(drag.active.source.dragKey) ?? null),
      offerFiles: vi.fn(),
    };
    return (
      <SidebarThreadDragContext.Provider value={targets}>
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date("2026-08-14T15:00:00.000Z")}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={props.onSelectThread ?? vi.fn()}
          projects={[memoryProjectA]}
          statusHeadings={props.statusHeadings === true}
          threadActions={{ ...props.handlers }}
          threads={props.threads}
        />
      </SidebarThreadDragContext.Provider>
    );
  }

  // jsdom lays nothing out, so each drop zone is given a box: Pinned at the
  // top, Settled at the foot, the list around both.
  function layOutDropZones() {
    return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const zone = this.dataset.sidebarRowDrop;
      const box = (top: number, height: number) => new DOMRect(0, top, 280, height);
      if (zone === "pinned") return box(0, 100);
      if (zone === "completed") return box(700, 100);
      if (zone === "list") return box(0, 800);
      return box(0, 0);
    });
  }

  function dragRowTo(row: HTMLElement, y: number) {
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 20, clientY: 300 });
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 20, clientY: y });
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 20, clientY: y });
  }

  it("pins a thread with a checkout dropped on Pinned and unpins one dragged out from under the Pinned heading, with status headings or without", () => {
    window.localStorage.clear();
    const layout = layOutDropZones();
    const handlers = {
      onPinThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onReopenThread: vi.fn(),
      onWakeThread: vi.fn(),
    };
    try {
      const { rerender } = render(
        <DropHarness
          handlers={handlers}
          statusHeadings
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-pinned",
              title: "Pinned plan",
              pinned: true,
              updatedAt: "2026-08-14T14:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-loose",
              title: "Loose ends",
              updatedAt: "2026-08-14T13:00:00.000Z",
            },
          ]}
        />,
      );
      dragRowTo(screen.getByRole("button", { name: /Loose ends/ }), 50);
      expect(handlers.onPinThread).toHaveBeenLastCalledWith("thread-loose", true);
      dragRowTo(screen.getByRole("button", { name: /Pinned plan/ }), 400);
      expect(handlers.onPinThread).toHaveBeenLastCalledWith("thread-pinned", false);

      // Without status headings Pinned is a group all the same: a row
      // dragged out from under it and dropped on the list is unpinned.
      handlers.onPinThread.mockClear();
      rerender(
        <DropHarness
          handlers={handlers}
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-pinned",
              title: "Pinned plan",
              pinned: true,
              updatedAt: "2026-08-14T14:00:00.000Z",
            },
          ]}
        />,
      );
      dragRowTo(screen.getByRole("button", { name: /Pinned plan/ }), 400);
      expect(handlers.onPinThread).toHaveBeenLastCalledWith("thread-pinned", false);
    } finally {
      layout.mockRestore();
      window.localStorage.clear();
    }
  });

  it("takes a row dropped on a folded heading, and leaves it folded", () => {
    window.localStorage.clear();
    const layout = layOutDropZones();
    const handlers = {
      onPinThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onReopenThread: vi.fn(),
      onWakeThread: vi.fn(),
    };
    try {
      render(
        <DropHarness
          handlers={handlers}
          statusHeadings
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-pinned",
              title: "Pinned plan",
              pinned: true,
              updatedAt: "2026-08-14T14:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-loose",
              title: "Loose ends",
              updatedAt: "2026-08-14T13:00:00.000Z",
            },
          ]}
        />,
      );
      const pinned = screen.getByRole("button", { name: "Pinned 1" });
      fireEvent.click(pinned);
      expect(screen.queryByRole("button", { name: /Pinned plan/ })).toBeNull();
      dragRowTo(screen.getByRole("button", { name: /Loose ends/ }), 50);
      expect(handlers.onPinThread).toHaveBeenLastCalledWith("thread-loose", true);
      expect(pinned).toHaveAttribute("aria-expanded", "false");
    } finally {
      layout.mockRestore();
      window.localStorage.clear();
    }
  });

  it("settles a thread dropped on the Settled shelf and un-settles one dragged out", () => {
    window.localStorage.clear();
    const layout = layOutDropZones();
    const handlers = {
      onPinThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onReopenThread: vi.fn(),
      onWakeThread: vi.fn(),
    };
    try {
      render(
        <DropHarness
          handlers={handlers}
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-open",
              title: "Open work",
              updatedAt: "2026-08-14T13:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-done",
              title: "Finished work",
              completedAt: "2026-08-14T14:00:00.000Z",
              shelf: "completed",
              updatedAt: "2026-08-14T14:00:00.000Z",
            },
          ]}
        />,
      );
      dragRowTo(screen.getByRole("button", { name: /Open work/ }), 750);
      expect(handlers.onCompleteThread).toHaveBeenCalledWith("thread-open");
      const shelf = document.querySelector('[data-shelf="completed"]') as HTMLElement;
      fireEvent.click(within(shelf).getByText("Settled"));
      dragRowTo(screen.getByRole("button", { name: /Finished work/ }), 400);
      expect(handlers.onReopenThread).toHaveBeenCalledWith("thread-done");
    } finally {
      layout.mockRestore();
      window.localStorage.clear();
    }
  });

  it("opens a thread row on the next click after an Escape- or pointer-cancelled drag while suppressing the cancelled press's own release click", () => {
    window.localStorage.clear();
    const layout = layOutDropZones();
    const onSelectThread = vi.fn();
    const handlers = {
      onPinThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onReopenThread: vi.fn(),
      onWakeThread: vi.fn(),
    };
    try {
      render(
        <DropHarness
          handlers={handlers}
          onSelectThread={onSelectThread}
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-open",
              title: "Open work",
              updatedAt: "2026-08-14T13:00:00.000Z",
            },
          ]}
        />,
      );
      const row = screen.getByRole("button", { name: /Open work/ });

      // 1. Escape while holding the button, then releasing on the same row:
      // the cancelled press's own release click is swallowed, and the next
      // fresh click opens the thread.
      fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 20, clientY: 300 });
      fireEvent.pointerMove(row, { pointerId: 1, clientX: 20, clientY: 50 });
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.pointerUp(row, { pointerId: 1, clientX: 20, clientY: 300 });
      fireEvent.click(row);
      expect(onSelectThread).not.toHaveBeenCalled();

      fireEvent.pointerDown(row, { button: 0, pointerId: 2, clientX: 20, clientY: 300 });
      fireEvent.pointerUp(row, { pointerId: 2, clientX: 20, clientY: 300 });
      fireEvent.click(row);
      expect(onSelectThread).toHaveBeenCalledTimes(1);
      expect(onSelectThread).toHaveBeenLastCalledWith("thread-open");

      // 2. Escape while holding the button, then releasing away from the row
      // (no click emitted), followed by a fresh click on the row: opens it.
      fireEvent.pointerDown(row, { button: 0, pointerId: 3, clientX: 20, clientY: 300 });
      fireEvent.pointerMove(row, { pointerId: 3, clientX: 20, clientY: 50 });
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.pointerUp(window, { pointerId: 3, clientX: 20, clientY: 50 });

      fireEvent.pointerDown(row, { button: 0, pointerId: 4, clientX: 20, clientY: 300 });
      fireEvent.pointerUp(row, { pointerId: 4, clientX: 20, clientY: 300 });
      fireEvent.click(row);
      expect(onSelectThread).toHaveBeenCalledTimes(2);

      // 3. Pointer cancel followed by a plain click opens the thread.
      fireEvent.pointerDown(row, { button: 0, pointerId: 5, clientX: 20, clientY: 300 });
      fireEvent.pointerMove(row, { pointerId: 5, clientX: 20, clientY: 50 });
      fireEvent.pointerCancel(row, { pointerId: 5 });
      fireEvent.click(row);
      expect(onSelectThread).toHaveBeenCalledTimes(3);

      // 4. A completed drag still swallows its trailing click.
      dragRowTo(row, 50);
      fireEvent.click(row);
      expect(onSelectThread).toHaveBeenCalledTimes(3);
    } finally {
      layout.mockRestore();
      window.localStorage.clear();
    }
  });

  it.each(["status", "off", "on"])(
    "routes the mixed list by row and protects Tools off threads in arrangement %s",
    (arrangement) => {
      window.localStorage.clear();
      window.localStorage.setItem("octant.sidebar.activity-view.v1.all", arrangement);
      const drag = sidebarDrag();
      const select = vi.fn();
      const pin = vi.fn();
      const file = new File(["notes"], "notes.md", { type: "text/markdown" });
      const dataTransfer = { types: ["Files"], files: [file], dropEffect: "none" };
      render(
        <SidebarThreadDragContext.Provider value={drag}>
          <ProjectSidebarSection
            activityMode="all"
            archivedProjects={[]}
            availabilityByProject={new Map()}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={select}
            projects={[]}
            threadActions={{
              byMode: { chat: { onPinThread: pin }, code: {}, work: { onPinThread: pin } },
            }}
            threads={[
              { mode: "chat", threadId: "read", title: "Read only", toolsOff: true },
              { mode: "work", threadId: "work", title: "Work notes" },
              { mode: "code", threadId: "code", title: "Code notes" },
            ]}
            unfiledLabel="No Project"
          />
        </SidebarThreadDragContext.Provider>,
      );
      const read = screen.getByRole("button", { name: /Read only/ });
      fireEvent.pointerDown(read, { button: 0, pointerId: 1 });
      fireEvent.dragOver(read, { dataTransfer });
      fireEvent.drop(read, { dataTransfer });
      expect(read).not.toHaveAttribute("data-file-drop-over");
      expect(drag.beginThreadDrag).not.toHaveBeenCalled();
      expect(drag.offerFiles).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      fireEvent.click(read);
      expect(select).toHaveBeenCalledWith("read", "chat");
      fireEvent.click(screen.getByRole("button", { name: /Code notes/ }));
      expect(select).toHaveBeenCalledWith("code", "code");
      // Only Work offers the pin here. The Tools off conversation has no row menu.
      fireEvent.click(screen.getByRole("button", { name: "Pin thread" }));
      expect(pin).toHaveBeenCalledExactlyOnceWith("work", true);
      const work = screen.getByRole("button", { name: /Work notes/ });
      fireEvent.pointerDown(work, { button: 0, pointerId: 2 });
      expect(drag.beginThreadDrag).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ threadId: "work", mode: "work" }),
      );
      fireEvent.drop(work, { dataTransfer });
      expect(select).toHaveBeenCalledWith("work", "work");
      expect(drag.offerFiles).toHaveBeenCalledWith("work", [file], "work");
      window.localStorage.clear();
    },
  );

  it("opens the thread and attaches files dropped on its row", () => {
    window.localStorage.clear();
    const drag = sidebarDrag();
    const onSelectThread = vi.fn();
    try {
      renderCodeStatus(
        drag,
        [
          {
            mode: "code",
            projectId: String(memoryProjectA.id),
            threadId: "thread-a",
            title: "Release notes",
            updatedAt: "2026-08-14T13:00:00.000Z",
          },
        ],
        onSelectThread,
      );
      const row = screen.getByRole("button", { name: /Release notes/ });
      const file = new File(["notes"], "notes.md", { type: "text/markdown" });
      const dataTransfer = { types: ["Files"], files: [file], dropEffect: "none" };
      fireEvent.dragOver(row, { dataTransfer });
      expect(row).toHaveAttribute("data-file-drop-over", "true");
      fireEvent.drop(row, { dataTransfer });

      expect(onSelectThread).toHaveBeenCalledWith("thread-a", "code");
      expect(drag.offerFiles).toHaveBeenCalledWith("thread-a", [file], "code");
      expect(row).not.toHaveAttribute("data-file-drop-over");

      // A drag that carries no files, such as text, passes over the row.
      fireEvent.drop(row, { dataTransfer: { types: ["text/plain"], files: [] } });
      expect(drag.offerFiles).toHaveBeenCalledTimes(1);
    } finally {
      window.localStorage.clear();
    }
  });

  it("opens on the list as one run of rows, with the running threads at the foot, when nothing is stored", async () => {
    window.localStorage.clear();

    try {
      render(
        <ProjectSidebarSection
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date("2026-08-14T15:00:00.000Z")}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[memoryProjectA]}
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-working",
              title: "Update AuroraDocs logos",
              activity: "working",
              updatedAt: "2026-08-14T12:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-idle-a",
              title: "Estimate app rebrand effort",
              updatedAt: "2026-08-13T18:00:00.000Z",
            },
            {
              threadId: "thread-idle-b",
              title: "Draft release notes",
              updatedAt: "2026-08-12T10:00:00.000Z",
            },
          ]}
        />,
      );

      await expectArrangement(userEvent.setup(), "Activity", true);
      await expectArrangement(userEvent.setup(), "Projects", false);
      expect(screen.queryByRole("button", { name: "Collapse Test" })).not.toBeInTheDocument();

      const working = screen.getByRole("region", { name: /^Working/ });
      expect(working).toHaveTextContent("1");
      expect(
        within(working).getByRole("button", { name: /Update AuroraDocs logos/ }),
      ).toBeVisible();
      const list = screen.getByRole("region", { name: "Threads" });
      expect(within(list).queryByRole("heading")).not.toBeInTheDocument();
      expect(
        within(list).getByRole("button", { name: /Estimate app rebrand effort/ }),
      ).toBeVisible();
      expect(within(list).getByRole("button", { name: /Draft release notes/ })).toBeVisible();
      expect(within(list).queryByRole("button", { name: /Update AuroraDocs logos/ })).toBeNull();
    } finally {
      window.localStorage.clear();
    }
  });

  it("draws no heading over the list with headings off while nothing is pinned, and once a thread is heads only the pins, with their count, and leaves the rest unheaded", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const section = (pinned: boolean) => (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        statusHeadings={false}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-a",
            title: "Estimate app rebrand effort",
            updatedAt: "2026-08-13T18:00:00.000Z",
            ...(pinned ? { pinned: true } : {}),
          },
          {
            threadId: "thread-b",
            title: "Draft release notes",
            updatedAt: "2026-08-12T10:00:00.000Z",
          },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-c",
            title: "Approve the migration",
            activity: "attention",
            awaitingKind: "approval",
            updatedAt: "2026-08-11T09:00:00.000Z",
          },
        ]}
      />
    );

    try {
      const { rerender } = render(section(false));
      // Nothing is pinned, so the rows are one run with nothing over them: no
      // heading, and no caption over the rows that have no state.
      expect(screen.queryByRole("heading", { name: /^(Pinned|Threads)/ })).not.toBeInTheDocument();
      expect(screen.queryByText("Earlier")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Draft release notes/ })).toBeVisible();

      rerender(section(true));
      // A pin heads the list. The rows under it take no second "Threads"
      // heading, since the toolbar already says it; the run keeps that name
      // for a screen reader without drawing it.
      expect(screen.getByRole("heading", { name: /^Pinned 1/ })).toBeVisible();
      expect(screen.queryByRole("heading", { name: /^Threads/ })).not.toBeInTheDocument();
      const pins = screen.getByRole("region", { name: "Pinned" });
      expect(
        within(pins).getByRole("button", { name: /Estimate app rebrand effort/ }),
      ).toBeVisible();
      expect(within(pins).queryByRole("button", { name: /Draft release notes/ })).toBeNull();
      // What waits on the person leads the rows after the pins.
      const rest = screen.getByRole("region", { name: "Threads" });
      const order = [...rest.querySelectorAll("[data-thread-id]")].map((row) =>
        row.getAttribute("data-thread-id"),
      );
      expect(order).toEqual(["thread-c", "thread-b"]);
      // With no heading to end the pins, the rows after them stand one step
      // further off than the list's groups do.
      document.head.insertAdjacentHTML("beforeend", `<style data-pins-gap>${stylesheet}</style>`);
      expect(getComputedStyle(rest).marginTop).toBe("var(--oct-space-1)");
      expect(getComputedStyle(pins).marginTop).not.toBe("var(--oct-space-1)");
    } finally {
      document.head.querySelector("style[data-pins-gap]")?.remove();
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
  });

  it("folds Pinned from its heading in the list without status headings, and keeps it folded when the list mounts again", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    window.sessionStorage.clear();
    const pinnedSidebar = () => (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-pinned",
            title: "Pinned plan",
            pinned: true,
            updatedAt: "2026-08-13T18:00:00.000Z",
          },
          {
            threadId: "thread-loose",
            title: "Loose ends",
            updatedAt: "2026-08-12T10:00:00.000Z",
          },
        ]}
      />
    );

    try {
      const { unmount } = render(pinnedSidebar());
      const pinned = screen.getByRole("button", { name: /^Pinned 1/ });
      expect(pinned).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: /Pinned plan/ })).toBeVisible();

      await user.click(pinned);
      expect(pinned).toHaveAttribute("aria-expanded", "false");
      // Folded, the heading still says how many threads it holds.
      expect(pinned).toHaveTextContent("1");
      expect(screen.queryByRole("button", { name: /Pinned plan/ })).not.toBeInTheDocument();
      // Folding Pinned leaves the rows under it where they were, and they
      // have no fold of their own.
      expect(screen.queryByRole("button", { name: /^Threads/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Loose ends/ })).toBeVisible();

      unmount();
      render(pinnedSidebar());
      const remembered = screen.getByRole("button", { name: /^Pinned 1/ });
      expect(remembered).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /Pinned plan/ })).not.toBeInTheDocument();

      await user.click(remembered);
      expect(remembered).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: /Pinned plan/ })).toBeVisible();
    } finally {
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
  });

  it("says Needs you and Finished on the rows of a list without headings and keeps permission requests distinct in their name", () => {
    window.localStorage.clear();
    try {
      render(
        <ProjectSidebarSection
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projectViewsEnabled
          projects={[memoryProjectA]}
          statusHeadings={false}
          threads={[
            {
              threadId: "ask",
              title: "Pick one",
              updatedAt: "2026-08-14T14:00:00.000Z",
              activity: "attention",
              awaitingKind: "user-input",
            },
            {
              threadId: "permit",
              title: "Approve access",
              activity: "attention",
              awaitingKind: "approval",
            },
            {
              threadId: "done",
              title: "Check work",
              unread: true,
              updatedAt: "2026-08-14T14:00:00.000Z",
            },
          ]}
        />,
      );
      // The quiet head names the view, as the menu that changes it does.
      expect(screen.getByText("Activity")).toBeVisible();
      expect(
        within(screen.getByRole("button", { name: /Pick one.*Needs you: input/ })).getByText(
          "Needs you",
        ),
      ).toBeVisible();
      expect(
        within(
          screen.getByRole("button", { name: /Approve access.*Needs you: permission/ }),
        ).getByText("Needs you"),
      ).toBeVisible();
      // Finished, never Settled: nobody has put the thread aside.
      expect(screen.getByRole("button", { name: /Check work/ })).toHaveTextContent("Finished");
      // The time stands beside the word it belongs to, once.
      for (const name of [/Pick one/, /Check work/]) {
        const row = screen.getByRole("button", { name });
        expect(
          row.querySelector(
            ".sidebar-navigation__thread-state .sidebar-navigation__thread-state-time",
          ),
        ).not.toBeNull();
        expect(row.querySelector(".sidebar-navigation__thread-age")).toBeNull();
      }
    } finally {
      window.localStorage.clear();
    }
  });

  it("leaves the word Finished to the Finished heading on the rows under it, and still says it in the row's name", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const section = (statusHeadings: boolean) => (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        statusHeadings={statusHeadings}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "done",
            title: "Check work",
            unread: true,
            updatedAt: "2026-08-14T14:00:00.000Z",
          },
          {
            threadId: "idle",
            title: "Draft release notes",
            updatedAt: "2026-08-12T10:00:00.000Z",
          },
        ]}
      />
    );

    try {
      const { rerender } = render(section(true));
      const finished = screen.getByRole("region", { name: "Finished" });
      expect(within(finished).getByRole("heading", { name: /^Finished 1/ })).toBeVisible();
      const row = within(finished).getByRole("button", { name: /Check work/ });
      // The heading says the word once for every row under it; the row keeps its age.
      expect(row.querySelector(".sidebar-navigation__thread-state-word")).toBeNull();
      expect(row).not.toHaveTextContent("Finished");
      expect(row.querySelector(".sidebar-navigation__thread-age")).not.toBeNull();
      expect(row).toHaveAccessibleName(expect.stringContaining("Finished"));

      // With no heading to say it, the row says it itself.
      rerender(section(false));
      expect(screen.queryByRole("heading", { name: /^Finished/ })).not.toBeInTheDocument();
      const flat = screen.getByRole("button", { name: /Check work/ });
      expect(flat.querySelector(".sidebar-navigation__thread-state-word")).toHaveTextContent(
        "Finished",
      );
      expect(flat).toHaveAccessibleName(expect.stringContaining("Finished"));
    } finally {
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
  });

  it.each([
    ["approval", "Permission"],
    ["user-input", "Input"],
  ] as const)(
    "says what is asked on a row under the Needs you heading: %s",
    (awaitingKind, word) => {
      window.localStorage.clear();
      try {
        render(
          <ProjectSidebarSection
            archivedProjects={[]}
            availabilityByProject={new Map()}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onProjectOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            onSelectThread={vi.fn()}
            projects={[memoryProjectA]}
            statusHeadings
            threads={[
              {
                projectId: String(memoryProjectA.id),
                threadId: "ask",
                title: "Pick one",
                activity: "attention",
                awaitingKind,
                updatedAt: "2026-08-14T14:00:00.000Z",
              },
            ]}
          />,
        );
        const group = screen.getByRole("region", { name: "Needs you" });
        const row = within(group).getByRole("button", { name: /Pick one.*Needs you/ });
        expect(row.querySelector(".sidebar-navigation__thread-state-word")).toHaveTextContent(
          new RegExp(`^${word}$`),
        );
      } finally {
        window.localStorage.clear();
      }
    },
  );

  it("keeps a counted Working group reachable from the flat list by keyboard", () => {
    window.localStorage.clear();
    const threads = [
      {
        projectId: String(memoryProjectA.id),
        threadId: "thread-working",
        title: "Update AuroraDocs logos",
        activity: "working" as const,
        updatedAt: "2026-08-14T14:00:00.000Z",
      },
      {
        threadId: "thread-watching",
        title: "Check the pull request",
        waitingSince: "2026-08-14T09:00:00.000Z",
      },
      {
        threadId: "thread-idle-new",
        title: "Draft release notes",
        updatedAt: "2026-08-14T13:00:00.000Z",
      },
      {
        projectId: String(memoryProjectA.id),
        threadId: "thread-waits",
        title: "Approve the migration",
        activity: "attention" as const,
        awaitingKind: "approval" as const,
        updatedAt: "2026-08-12T10:00:00.000Z",
      },
      {
        threadId: "thread-idle-old",
        title: "Estimate app rebrand effort",
        updatedAt: "2026-08-11T18:00:00.000Z",
      },
    ];
    const section = (statusHeadings: boolean, rowLayouts?: SidebarRowLayouts) => (
      <ProjectSidebarSection
        activeThreadId="thread-waits"
        {...(rowLayouts === undefined ? {} : { rowLayouts })}
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        statusHeadings={statusHeadings}
        threads={threads}
      />
    );

    try {
      const { container, rerender } = render(section(false));
      for (const heading of ["Needs you", "Earlier"]) {
        expect(screen.queryByRole("heading", { name: new RegExp(`^${heading}`) })).toBeNull();
      }
      const order = [...container.querySelectorAll("[data-thread-id]")].map((row) =>
        row.getAttribute("data-thread-id"),
      );
      expect(order).toEqual([
        "thread-waits",
        "thread-idle-new",
        "thread-idle-old",
        "thread-working",
        "thread-watching",
      ]);
      const titleLines = (name: RegExp) =>
        screen
          .getByRole("button", { name })
          .querySelector(".sidebar-navigation__thread-title")
          ?.getAttribute("data-title-lines");
      // The open thread keeps one title line, so selecting it moves nothing.
      expect(titleLines(/Approve the migration/)).toBe("one-line");
      expect(titleLines(/Draft release notes/)).toBe("one-line");
      const lastIdle = screen.getByRole("button", { name: /Estimate app rebrand effort/ });
      const shelf = screen.getByRole("button", { name: /^Working 2/ });
      const active = screen.getByRole("button", { name: /Update AuroraDocs logos/ });
      expect(active.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(
        /^Working$/,
      );
      expect(active).toHaveAccessibleName(/Working/);
      expect(screen.getByRole("button", { name: /Check the pull request/ })).toHaveTextContent(
        "Waiting",
      );
      lastIdle.focus();
      fireEvent.keyDown(lastIdle, { key: "ArrowDown" });
      expect(shelf).toHaveFocus();
      fireEvent.keyDown(shelf, { key: "ArrowDown" });
      expect(active).toHaveFocus();
      fireEvent.keyDown(active, { key: "ArrowUp" });
      expect(shelf).toHaveFocus();
      // Status as one run starts at its first row, whichever Project it is in.
      fireEvent.keyDown(shelf, { key: "Home" });
      expect(screen.getByRole("button", { name: /Approve the migration/ })).toHaveFocus();

      rerender(section(true, DEFAULT_SIDEBAR_ROW_LAYOUTS));
      expect(titleLines(/Approve the migration/)).toBe("one-line");
      expect(screen.getByRole("heading", { name: /^Needs you/ })).toBeVisible();
      // Working stays at the foot under the headings too.
      expect(screen.getByRole("heading", { name: "Earlier 3" })).toBeVisible();
      expect(container.querySelector(".sidebar-live-dock")).toContainElement(
        screen.getByRole("heading", { name: "Working 1" }),
      );
    } finally {
      window.localStorage.clear();
    }
  });

  it("folds a Status group from its heading and keeps it folded when the list mounts again", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    window.sessionStorage.clear();
    const statusSidebar = () => (
      <ProjectSidebarSection
        activeThreadId="thread-idle-open"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        statusHeadings
        threads={[
          // A second state in the list, so its states carry their headings.
          {
            threadId: "thread-waits",
            title: "Approve the migration",
            activity: "attention",
            updatedAt: "2026-08-14T11:00:00.000Z",
          },
          {
            threadId: "thread-working",
            title: "Update AuroraDocs logos",
            activity: "working",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
          {
            threadId: "thread-idle",
            title: "Draft release notes",
            updatedAt: "2026-08-12T10:00:00.000Z",
          },
          {
            threadId: "thread-idle-open",
            title: "Estimate app rebrand effort",
            updatedAt: "2026-08-13T18:00:00.000Z",
          },
        ]}
      />
    );

    try {
      const { unmount } = render(statusSidebar());
      const earlier = screen.getByRole("button", { name: /^Earlier/ });
      expect(earlier).toHaveAttribute("aria-expanded", "true");

      await user.click(earlier);
      expect(earlier).toHaveAttribute("aria-expanded", "false");
      // Folded, the heading still says how many threads it holds.
      expect(earlier).toHaveTextContent("2");
      expect(screen.queryByRole("button", { name: /Draft release notes/ })).not.toBeInTheDocument();
      // The thread the workspace is showing never hides behind the fold.
      expect(screen.getByRole("button", { name: /Estimate app rebrand effort/ })).toBeVisible();
      // Folding one group leaves the others open.
      expect(screen.getByRole("button", { name: /^Working/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: /Update AuroraDocs logos/ })).toBeVisible();

      unmount();
      render(statusSidebar());
      const remembered = screen.getByRole("button", { name: /^Earlier/ });
      expect(remembered).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /Draft release notes/ })).not.toBeInTheDocument();

      await user.click(remembered);
      expect(remembered).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: /Draft release notes/ })).toBeVisible();
    } finally {
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
  });

  it("switches between the Project tree and a list that keeps Project attribution and attention glyphs", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    const now = "2026-08-14T15:00:00.000Z";
    window.localStorage.clear();
    chooseProjectTree();

    try {
      render(
        <ProjectSidebarSection
          archivedProjects={[{ ...memoryProjectB, lifecycle: "archived" }]}
          availabilityByProject={new Map()}
          now={new Date(now)}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={onSelectThread}
          projects={[memoryProjectA]}
          statusHeadings={false}
          threads={[
            {
              threadId: "settled-archived",
              projectId: String(memoryProjectB.id),
              title: "Filed under the old project",
              shelf: "completed",
              completedAt: "2026-08-11T12:00:00.000Z",
            },
            {
              followUp: true,
              projectId: String(memoryProjectA.id),
              threadId: "thread-priority",
              title: "Review sidebar activity features",
              updatedAt: "2026-08-12T10:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-today",
              title: "Update AuroraDocs logos",
              followUp: true,
              woke: true,
              unread: true,
              updatedAt: "2026-08-14T12:00:00.000Z",
            },
            {
              threadId: "thread-yesterday",
              title: "Estimate app rebrand effort",
              updatedAt: "2026-08-13T18:00:00.000Z",
            },
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-running",
              title: "Draft the release notes",
              activity: "working",
              updatedAt: "2026-08-14T12:30:00.000Z",
            },
          ]}
        />,
      );

      // The old three-button switch is gone from the toolbar; the choice lives in the filter menu.
      expect(screen.queryByRole("group", { name: "Thread list" })).toBeNull();
      await expectArrangement(userEvent.setup(), "Projects", true);
      await expectArrangement(userEvent.setup(), "Activity", false);
      expect(screen.getByRole("button", { name: "Collapse Test" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Threads" })).not.toBeInTheDocument();

      await chooseArrangement(user, "Activity");

      await expectArrangement(userEvent.setup(), "Activity", true);
      expect(window.localStorage.getItem("octant.sidebar.activity-view.v1.chat")).toBe("status");
      expect(screen.queryByRole("button", { name: "Collapse Test" })).not.toBeInTheDocument();
      // Nothing is pinned, so the list is one run of rows with no heading
      // over it, and no day stands between a row and the next.
      const list = screen.getByRole("region", { name: "Threads" });
      expect(within(list).queryByRole("heading")).not.toBeInTheDocument();
      for (const day of ["Priority", "Today", "Yesterday", "Earlier"]) {
        expect(screen.queryByRole("heading", { name: day })).not.toBeInTheDocument();
      }

      // The rows that wait on the person lead, newest first; the rest follow.
      const order = [...list.querySelectorAll("[data-thread-id]")].map((row) =>
        row.getAttribute("data-thread-id"),
      );
      expect(order).toEqual(["thread-today", "thread-priority", "thread-yesterday"]);
      expect(within(list).getAllByText("Test")).toHaveLength(2);
      for (const title of ["Review sidebar activity features", "Draft the release notes"]) {
        const card = screen.getByRole("button", { name: new RegExp(`^${title},`) });
        expect(card?.querySelector('[data-line="top"]')).toHaveTextContent("Test");
        expect(card?.querySelector('[data-line="middle"]')).toHaveTextContent(title);
      }
      await user.click(screen.getByText("Settled"));
      const settled = screen.getByRole("button", { name: /Filed under the old project/ });
      // Put away, a thread is one line, and its Project's name is in the row's own.
      expect(settled.querySelectorAll("[data-line]")).toHaveLength(1);
      expect(settled.querySelector(".project-mark")).toHaveTextContent("RE");
      expect(settled).toHaveAccessibleName(expect.stringContaining(memoryProjectB.name));
      // The strongest state is said in words at the end of the row's top line,
      // and the row's one accessible name carries them all.
      expect(
        within(list).getByRole("button", {
          name: /^Update AuroraDocs logos, Test, This computer, Needs you: permission, \d+ \w+, Snooze ended, Unread, Follow-up$/,
        }),
      ).toBeVisible();
      expect(within(list).getAllByTitle(/^Needs you: permission/)).toHaveLength(2);
      // A running thread is listed once, under Working at the foot of the list.
      const foot = screen.getByRole("group", { name: "Working, Settled" });
      expect(
        within(within(foot).getByRole("region", { name: "Working" })).getByRole("button", {
          name: /Draft the release notes/,
        }),
      ).toBeVisible();
      expect(screen.getAllByRole("button", { name: /Draft the release notes/ })).toHaveLength(1);
      // The list scrolls beside the foot, not under it.
      expect(list.closest(".project-nav__list")).not.toBeNull();
      expect(foot.closest(".project-nav__list")).toBeNull();
      expect(screen.getByRole("button", { name: /Estimate app rebrand effort/ })).toHaveTextContent(
        "No Project",
      );

      await user.click(screen.getByRole("button", { name: /Update AuroraDocs logos/ }));
      expect(onSelectThread).toHaveBeenCalledWith("thread-today");

      await chooseArrangement(user, "Projects");
      expect(window.localStorage.getItem("octant.sidebar.activity-view.v1.chat")).toBe("off");
      expect(screen.getByRole("button", { name: "Collapse Test" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Threads" })).not.toBeInTheDocument();
    } finally {
      window.localStorage.clear();
    }
  });

  it("restores an independent arrangement when the mode changes", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();

    try {
      const { rerender } = render(
        <ProjectSidebarSection
          activityMode="chat"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date("2026-08-14T15:00:00.000Z")}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[memoryProjectA]}
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-today",
              title: "Update AuroraDocs logos",
              updatedAt: "2026-08-14T12:00:00.000Z",
            },
          ]}
        />,
      );

      await chooseArrangement(user, "Activity");
      expect(screen.getByRole("region", { name: "Threads" })).toBeVisible();
      expect(window.localStorage.getItem("octant.sidebar.activity-view.v1.chat")).toBe("status");
      expect(window.localStorage.getItem("octant.sidebar.activity-view.v1.code")).toBe("off");

      rerender(
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date("2026-08-14T15:00:00.000Z")}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[memoryProjectA]}
          unfiledLabel="Recents"
          threads={[
            {
              projectId: String(memoryProjectA.id),
              threadId: "thread-today",
              title: "Update AuroraDocs logos",
              updatedAt: "2026-08-14T12:00:00.000Z",
            },
          ]}
        />,
      );

      await expectArrangement(userEvent.setup(), "Activity", false);
      expect(screen.queryByRole("region", { name: "Threads" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Collapse Test" })).toBeVisible();
    } finally {
      window.localStorage.clear();
    }
  });

  function oneThreadSidebar() {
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
        projects={[memoryProjectA]}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-today",
            title: "Update AuroraDocs logos",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />
    );
  }

  it("offers Activity and Projects, and nothing else, where the computer keeps no groups", async () => {
    window.localStorage.clear();
    try {
      render(oneThreadSidebar());
      const group = await openArrangementMenu(userEvent.setup());
      const choices = within(group).getAllByRole("menuitemradio");
      expect(choices).toHaveLength(2);
      expect(choices[0]).toHaveAccessibleName("Activity");
      expect(choices[1]).toHaveAccessibleName("Projects");
    } finally {
      window.localStorage.clear();
    }
  });

  it("opens on the list in a window whose stored choice was the feed that grouped rows by day", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("octant.sidebar.activity-view.v1.chat", "on");
    try {
      render(oneThreadSidebar());
      await expectArrangement(userEvent.setup(), "Activity", true);
      expect(screen.getByRole("region", { name: "Threads" })).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Today" })).not.toBeInTheDocument();
    } finally {
      window.localStorage.clear();
    }
  });
});

const codeProjectA = {
  id: "55555555-5555-4555-8555-555555555555" as ProjectId,
  name: "octant",
  pinned: false,
  type: "code",
} as ProjectSummary;

const codeProjectB = {
  id: "66666666-6666-4666-8666-666666666666" as ProjectId,
  name: "auroradocs",
  pinned: false,
  type: "code",
} as ProjectSummary;

describe("ProjectSidebarSection code project views", () => {
  it("names the folder of each Project that shares its name with another", () => {
    window.localStorage.clear();
    chooseProjectTree();
    const brev = (id: string, canonicalRoot: string, pinned = false) =>
      ({
        id: id as ProjectId,
        name: "brev",
        pinned,
        type: "code",
        binding: { canonicalRoot },
      }) as ProjectSummary;
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[
          // Pinned, so the two sit in different sections.
          brev("77777777-7777-4777-8777-777777777777", "/Users/example/Dev/Repos/brev", true),
          brev("88888888-8888-4888-8888-888888888888", "/Users/example/Projects/brev"),
          codeProjectB,
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /^(Expand|Collapse) brev in Repos$/ })).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^(Expand|Collapse) brev in Projects$/ }),
    ).toBeVisible();
    // A name nothing else shares stays bare.
    expect(screen.getByRole("button", { name: /^(Expand|Collapse) auroradocs$/ })).toBeVisible();
  });

  it("does not expose Code project views in Chat", () => {
    window.localStorage.clear();
    chooseProjectTree();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[memoryProjectA]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New project view" })).not.toBeInTheDocument();
  });

  it("opens a phone view, keeps selection local, and sends edits to the owning computer", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const id = "7b15e44c-8111-4311-8811-111111111111";
    const phone = {
      id,
      name: "Focus",
      projectIds: [String(codeProjectA.id)],
      mode: "code" as const,
    };
    const other = { name: "Coordinators", mode: "coordinators" as const, projectIds: [] };
    const hidden = { projects: ["age" as const], activity: [] };
    const save = vi.fn(async () => true);
    const section = (name: string) => (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewSwitcherPresentation="inline"
        projects={[codeProjectA, codeProjectB]}
        sharedViews={{ views: { filters: [{ ...phone, name }, other], hidden }, save }}
      />
    );
    const { rerender } = render(section("Focus"));
    await user.click(screen.getByRole("button", { name: "Focus" }));
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();
    rerender(section("Today"));
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Today" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit view" }));
    await user.click(await screen.findByRole("checkbox", { name: "auroradocs" }));
    await user.click(screen.getByRole("button", { name: "Save project view" }));
    expect(save).toHaveBeenCalledWith({
      hidden,
      filters: [{ ...phone, name: "Today", projectIds: [codeProjectA.id, codeProjectB.id] }, other],
    });
  });

  it("locks the submitted choices and keeps the whole draft for retry when sharing fails", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const first = Promise.withResolvers<boolean>();
    const save = vi.fn(async () => true).mockReturnValueOnce(first.promise);
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        sharedViews={{ views: undefined, save }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Project view filters" }));
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New view" }));
    const name = await screen.findByLabelText("Project view name");
    await user.type(name, "Releases");
    const share = screen.getByRole("checkbox", { name: "Share with paired devices" });
    expect(share).not.toBeChecked();
    await user.click(share);
    expect(share).toHaveAccessibleDescription("Name and projects only.");
    const create = screen.getByRole("button", { name: "Create project view" });
    expect(create).toBeDisabled();
    expect(screen.getByRole("group", { name: "Projects" })).toHaveAccessibleDescription(
      "Select a project.",
    );
    const project = screen.getByRole("checkbox", { name: "octant" });
    await user.click(project);
    const palette = screen.getByRole("button", { name: "Icon and color" });
    await user.click(palette);
    await user.click(screen.getByRole("radio", { name: "Rocket" }));
    await user.click(screen.getByRole("radio", { name: "Purple" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(palette).toHaveFocus());
    expect(palette).toHaveAccessibleDescription("Rocket, Purple");
    await user.click(create);
    expect(name).toBeDisabled();
    expect(share).toBeDisabled();
    expect(project).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "auroradocs" })).toBeDisabled();
    expect(palette).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(create).toBeDisabled();
    expect(save).toHaveBeenCalledWith({
      hidden: { projects: [], activity: [] },
      filters: [
        {
          id: expect.stringMatching(/^[a-f0-9-]{36}$/),
          name: "Releases",
          mode: "code",
          projectIds: [codeProjectA.id],
        },
      ],
    });
    await act(async () => first.resolve(false));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save");
    expect(create).toHaveFocus();
    expect(name).toHaveValue("Releases");
    expect(share).toBeChecked();
    expect(project).toBeChecked();
    await user.click(palette);
    expect(screen.getByRole("radio", { name: "Rocket", checked: true })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Purple", checked: true })).toBeEnabled();
    await user.keyboard("{Escape}");
    expect(window.localStorage.getItem("octant.thread.checkout.project-views.v1")).toBeNull();
    await user.type(name, " today");
    await user.click(create);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: [
          expect.objectContaining({ name: "Releases today", projectIds: [codeProjectA.id] }),
        ],
      }),
    );
    expect(
      JSON.parse(window.localStorage.getItem("octant.thread.checkout.project-views.v1") ?? "{}"),
    ).toMatchObject({
      views: [{ icon: "rocket", color: "purple" }],
    });
  });

  function sharedViewSection(
    name: string | undefined,
    save: SharedProjectViews["save"],
    presentation: "inline" | "dropdown" = "inline",
  ) {
    const hidden = { projects: [], activity: [] };
    const filters =
      name === undefined
        ? []
        : [
            {
              id: "7b15e44c-8111-4311-8811-111111111111",
              name,
              mode: "code" as const,
              projectIds: [String(codeProjectA.id)],
            },
          ];
    return (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewSwitcherPresentation={presentation}
        projects={[codeProjectA]}
        sharedViews={{ views: { filters, hidden }, save }}
      />
    );
  }

  it.each(["Delete shared view", "Cancel"])(
    "keeps focus in the confirmation when another device changes a view with %s focused",
    async (focused) => {
      const user = userEvent.setup();
      window.localStorage.clear();
      chooseProjectTree();
      const save = vi.fn(async () => true);
      const { rerender } = render(sharedViewSection("Focus", save));
      fireEvent.contextMenu(screen.getByRole("button", { name: "Focus" }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete view" }));
      const cancel = await screen.findByRole("button", { name: "Cancel" });
      await waitFor(() => expect(cancel).toHaveFocus());
      const remove = screen.getByRole("button", { name: "Delete shared view" });
      if (focused === "Delete shared view") await user.tab();
      expect(screen.getByRole("button", { name: focused })).toHaveFocus();

      rerender(sharedViewSection("Changed on phone", save));

      expect(screen.getByRole("alert")).toHaveTextContent("Another device");
      expect(remove).toBeDisabled();
      expect(cancel).toHaveFocus();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(cancel).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Changed on phone" })).toHaveFocus();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("returns to the view selector in time for Tab while the confirmation is closing", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const save = vi.fn(async () => true);
    render(sharedViewSection("Focus", save, "dropdown"));
    const selector = screen.getByRole("button", { name: /^Project view,/ });
    const filters = screen.getByRole("button", { name: "Project view filters" });
    await user.click(selector);
    await user.click(await screen.findByRole("menuitemradio", { name: "Focus" }));
    await waitFor(() => expect(selector).toHaveAccessibleName("Project view, Focus"));

    selector.focus();
    await user.keyboard("{ArrowUp}");
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Delete view" })).toHaveFocus(),
    );
    const menu = screen.getByRole("menu");
    const menuExit = Promise.withResolvers<void>();
    Object.defineProperty(menu, "getAnimations", { value: () => [{ finished: menuExit.promise }] });
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Delete shared view?" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    await act(async () => menuExit.resolve());
    await waitFor(() => expect(menu).not.toBeInTheDocument());

    const exit = Promise.withResolvers<void>();
    Object.defineProperty(dialog, "getAnimations", { value: () => [{ finished: exit.promise }] });
    await user.keyboard("{Escape}");
    expect(dialog).toHaveAttribute("inert");
    expect(selector).toHaveFocus();
    await user.tab();
    expect(filters).toHaveFocus();
    await act(async () => exit.resolve());
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(filters).toHaveFocus();
    expect(save).not.toHaveBeenCalled();
  });

  it("returns to filters on Escape when another device removes the last view", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const save = vi.fn(async () => true);
    const { rerender } = render(sharedViewSection("Focus", save));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Focus" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete view" }));
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    rerender(sharedViewSection(undefined, save));
    expect(screen.getByRole("button", { name: "Delete shared view" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(cancel).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Project view filters" })).toHaveFocus();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps a refused deletion open for retry and starts confirmation on Cancel", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const first = Promise.withResolvers<boolean>();
    const save = vi.fn(async () => true).mockReturnValueOnce(first.promise);
    render(sharedViewSection("Focus", save));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Focus" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete view" }));
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    const remove = screen.getByRole("button", { name: "Delete shared view" });
    await user.click(remove);
    expect(cancel).toBeDisabled();
    expect(remove).toBeDisabled();
    await user.keyboard("{Escape}");
    await act(async () => first.reject(new Error("offline")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t delete");
    expect(cancel).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Delete shared view?" })).toHaveAccessibleDescription(
      "“Focus” will be removed from this computer and its paired devices. Your projects and threads stay in place.",
    );
    expect(save).toHaveBeenCalledExactlyOnceWith({
      filters: [],
      hidden: { projects: [], activity: [] },
    });
    await user.click(remove);
    expect(save).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(cancel).not.toBeInTheDocument());
  });

  it("creates a named Code view that shows only the selected Projects", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    expect(screen.getByRole("button", { name: "Collapse octant" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse auroradocs" })).toBeVisible();
    // With no saved custom views yet, the clunky All Projects dropdown stays
    // hidden and New view lives inside the quiet Projects header's filter menu.
    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Project view filters" }));
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New view" }));
    const name = await screen.findByLabelText("Project view name");
    await user.type(name, "Main");
    await user.tab();
    expect(screen.getByRole("checkbox", { name: "octant" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.queryByRole("radio", { name: "Rocket" })).not.toBeInTheDocument();
    await user.tab({ shift: true });
    expect(name).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Icon and color" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Folder" })).toHaveFocus());
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Code" })).toBeChecked();
    await user.tab();
    expect(screen.getByRole("radio", { name: "Neutral" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Red" })).toBeChecked();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Create project view" }));

    expect(screen.getByRole("button", { name: "Project view, Main" })).toBeVisible();
    expect(
      JSON.parse(window.localStorage.getItem("octant.thread.checkout.project-views.v1") ?? "{}"),
    ).toMatchObject({ views: [{ name: "Main", icon: "code", color: "red" }] });
    expect(screen.getByRole("button", { name: "Collapse octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();
    // Nothing about the view is pinned under the rail: the count and the two
    // edits are answers to a right-click, not a permanent row.
    expect(screen.queryByText(/Projects 1/)).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Edit view" })).not.toBeInTheDocument();
  });

  it("keeps activity rows inside the selected Project View", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [codeProjectA.id],
            filters: { activity: "all" },
          },
        ],
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-23T12:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-octant",
            title: "Octant task",
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
          {
            projectId: String(codeProjectB.id),
            threadId: "thread-aurora",
            title: "Aurora task",
            updatedAt: "2026-08-23T11:00:00.000Z",
          },
        ]}
      />,
    );

    await chooseArrangement(user, "Activity");
    expect(screen.getByRole("button", { name: /Octant task/i })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Aurora task/i })).not.toBeInTheDocument();
  });

  it("tells a right-clicked view how many Projects it holds, and offers its two edits", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "all",
        views: [{ id: "view-main", name: "Main", projectIds: [codeProjectA.id] }],
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewSwitcherPresentation="inline"
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    const group = screen.getByRole("group", { name: "Project views" });
    fireEvent.contextMenu(within(group).getByRole("button", { name: "Main" }));

    // The menu answers for the view that was right-clicked, not for the one
    // currently showing: All Projects is active and holds both.
    expect(await screen.findByText("Main · Projects 1")).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Edit view" }));
    expect(await screen.findByLabelText("Project view name")).toHaveValue("Main");
  });

  it("keeps All Projects free of edits it cannot take", async () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "all",
        views: [{ id: "view-main", name: "Main", projectIds: [codeProjectA.id] }],
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewSwitcherPresentation="inline"
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    const group = screen.getByRole("group", { name: "Project views" });
    fireEvent.contextMenu(within(group).getByRole("button", { name: "All Projects" }));

    expect(await screen.findByText("All Projects · Projects 2")).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Edit view" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete view" })).not.toBeInTheDocument();
  });

  it("collapses and expands all Projects from the quiet Projects header when no custom views exist", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const onAddProject = vi.fn();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onAddProject={onAddProject}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          { projectId: String(codeProjectA.id), threadId: "t-a", title: "Octant task" },
          { projectId: String(codeProjectB.id), threadId: "t-b", title: "Aurora task" },
        ]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Octant task/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Aurora task/ })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByRole("button", { name: /Octant task/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Aurora task/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getByRole("button", { name: /Octant task/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Aurora task/ })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Add Project" }));
    expect(onAddProject).toHaveBeenCalledOnce();
  });

  it("offers saved views as a row of icon buttons, and a dropdown when configured", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "all",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [codeProjectA.id],
            icon: "rocket",
            color: "purple",
          },
          {
            id: "view-docs",
            name: "Docs",
            projectIds: [codeProjectB.id],
            icon: "rocket",
            color: "purple",
          },
        ],
      }),
    );
    const sharedProps = {
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      projectViewsEnabled: true,
      projects: [codeProjectA, codeProjectB],
    } as const;

    const { rerender } = render(
      <ProjectSidebarSection {...sharedProps} projectViewSwitcherPresentation="inline" />,
    );

    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();
    const group = screen.getByRole("group", { name: "Project views" });
    expect(within(group).getByRole("button", { name: "All Projects" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const mainButton = within(group).getByRole("button", { name: "Main" });
    expect(mainButton.textContent).toBe("");
    await user.hover(mainButton);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Main");
    await user.unhover(mainButton);
    mainButton.focus();
    await user.tab();
    expect(within(group).getByRole("button", { name: "Docs" })).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Docs"));
    // A new view is made from the list's own menu, not from a button of the row.
    expect(within(group).queryByRole("button", { name: /new/i })).toBeNull();

    await user.click(mainButton);
    expect(mainButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Collapse octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();

    rerender(<ProjectSidebarSection {...sharedProps} projectViewSwitcherPresentation="dropdown" />);
    expect(screen.queryByRole("group", { name: "Project views" })).not.toBeInTheDocument();
    const dropdown = screen.getByRole("button", { name: /^Project view,/ });
    expect(dropdown.textContent).toBe("");
    expect(dropdown).toHaveAccessibleName("Project view, Main");
    await user.hover(dropdown);
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Main"));
    expect(screen.queryByRole("button", { name: "New project view" })).not.toBeInTheDocument();
    await user.click(dropdown);
    expect(await screen.findByRole("menuitem", { name: "New view" })).toBeVisible();
  });

  it("initializes project views when Code becomes enabled after Chat", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const { rerender } = render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();

    rerender(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Project view,/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New project view" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Project view filters" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Project view filters" }));
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New view" }));
    expect(await screen.findByRole("dialog", { name: "New project view" })).toBeVisible();
  });

  it("opens an accessible Project View filter menu with only truthful computers", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-a",
            title: "Planning",
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Project view filters" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    // Each filter says what it is set to, so the menu is read without opening any.
    expect(await screen.findByRole("menuitem", { name: "Status Any" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Last active Any time" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Sort by Recency" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Group by Project" })).toBeVisible();
    // The items load when the menu first opens; keyboard focus still lands in it.
    await waitFor(() => expect(document.activeElement?.closest("[role='menu']")).not.toBeNull());
    // One computer leaves nothing to choose between.
    expect(screen.queryByRole("menuitem", { name: /^Computer/ })).toBeNull();
  });

  it("switches the views between a dropdown and buttons from the filter menu", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    const onPresentationChange = vi.fn();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onProjectViewSwitcherPresentationChange={onPresentationChange}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewSwitcherPresentation="dropdown"
        projectViewsEnabled
        projects={[codeProjectA]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Project view filters" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    expect(await screen.findByRole("menuitemradio", { name: "Dropdown" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // The submenu is still animating in under jsdom, so the pointer is refused;
    // a plain click reaches the same handler.
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Buttons" }));
    expect(onPresentationChange).toHaveBeenCalledWith("inline");
  });

  it("lists a connected host when the window actually reported one", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewEnvironmentOptions={[
          { id: "local", name: "Local" },
          { id: "devbox", name: "Devbox" },
        ]}
        projectViewsEnabled
        projects={[codeProjectA]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Project view filters" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Computer All" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "All computers" })).toBeVisible();
    expect(screen.getByRole("menuitemcheckbox", { name: "Local" })).toBeVisible();
    expect(screen.getByRole("menuitemcheckbox", { name: "Devbox" })).toBeVisible();
  });

  it("explains and preserves results for a reversed custom activity range", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({
        filters: {
          lifecycle: "active",
          environmentIds: [],
          showEmptyProjects: true,
          grouping: "project",
          sorting: "recency",
          activity: "custom",
          activityRange: { from: "2026-08-23", to: "2026-08-22" },
        },
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-a",
            title: "Planning",
            updatedAt: "2026-08-22T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /Planning/i })).toBeVisible();
    const trigger = screen.getByRole("button", { name: /Project view filters/i });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "Last active Custom range" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Custom range" }));
    expect(await screen.findByRole("dialog", { name: "Custom activity range" })).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Start date must be on or before end date.",
    );
    expect(screen.getByLabelText("Activity from")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Activity to")).toHaveAttribute("aria-invalid", "true");
  });

  it("persists All Projects filters without mutating saved views", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "all",
        views: [{ id: "view-main", name: "Main", projectIds: [codeProjectA.id] }],
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Project view filters" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const status = await screen.findByRole("menuitem", { name: "Status Any" });
    await waitFor(() => expect(status).toHaveFocus());
    screen.getByRole("menuitem", { name: "Group by Project" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "Project" })).toHaveFocus(),
    );
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown} ");

    expect(
      JSON.parse(
        window.localStorage.getItem("octant.thread.checkout.project-view-preferences.v1") ?? "{}",
      ),
    ).toMatchObject({ filters: { grouping: "none" } });
    expect(
      JSON.parse(window.localStorage.getItem("octant.thread.checkout.project-views.v1") ?? "{}")
        .views[0].filters,
    ).toBeUndefined();
  });

  it("offers Group by only over Projects", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-a",
            title: "Plan the release",
            updatedAt: "2026-08-13T18:00:00.000Z",
          },
        ]}
      />,
    );
    // Activity lists threads, not Projects, so nothing there is about Projects.
    await openArrangementMenu(user);
    expect(screen.getByRole("menuitem", { name: /^Sort by/ })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /^Group by/ })).toBeNull();
    await user.keyboard("{Escape}");

    await chooseArrangement(user, "Projects");
    await openArrangementMenu(user);
    expect(screen.getByRole("menuitem", { name: "Group by Project" })).toBeVisible();
  });

  it("restores a saved view's complete filter state when switching views", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [codeProjectA.id, codeProjectB.id],
            filters: { grouping: "status", lifecycle: "all" },
          },
          {
            id: "view-writing",
            name: "Writing",
            projectIds: [codeProjectB.id],
            filters: { grouping: "none", lifecycle: "active" },
          },
        ],
      }),
    );
    const archived = { ...codeProjectA, lifecycle: "archived" as const };

    render(
      <ProjectSidebarSection
        archivedProjects={[archived]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectB]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Active" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Archived" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Project view,/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Writing" }));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Archived" })).not.toBeInTheDocument();
  });

  it("keeps folder Project View filters independent of Code", async () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.folder.project-view-preferences.v1",
      JSON.stringify({ filters: { grouping: "none" } }),
    );
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { grouping: "status", lifecycle: "all" } }),
    );

    const { rerender } = render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewsMode="work"
        projects={[codeProjectA]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    rerender(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projectViewsEnabled
        projectViewsMode="code"
        projects={[codeProjectA]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Active" })).toBeVisible();
  });

  it("hides Projects with no matching threads only when empty Projects are off", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({
        filters: {
          activity: "today",
          showEmptyProjects: false,
        },
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-23T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-today",
            title: "Today",
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
          {
            projectId: String(codeProjectB.id),
            threadId: "thread-old",
            title: "Old",
            updatedAt: "2026-08-01T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /Today/i })).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Old/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();
  });

  it("counts a Project that holds only its Project conversation as empty", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { showEmptyProjects: false } }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-a",
            title: "Ordinary",
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
          {
            projectId: String(codeProjectB.id),
            threadId: "conversation-b",
            title: "auroradocs",
            coordinator: true,
            projectConversation: true,
            projectConversationUsed: false,
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Collapse octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Collapse auroradocs" })).not.toBeInTheDocument();
  });

  it("keeps the list's controls when hiding empty Projects leaves no Projects heading", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { activity: "today", showEmptyProjects: false } }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-23T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        // The one Project with a matching thread is pinned, so the Projects
        // heading has nothing to show and hides.
        projects={[{ ...codeProjectA, pinned: true } as ProjectSummary, codeProjectB]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-today",
            title: "Today",
            updatedAt: "2026-08-23T10:00:00.000Z",
          },
          {
            projectId: String(codeProjectB.id),
            threadId: "thread-old",
            title: "Old",
            updatedAt: "2026-08-01T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(screen.queryByRole("region", { name: "Projects" })).not.toBeInTheDocument();
    // The filter that hid them is still there to undo it.
    expect(screen.getByRole("button", { name: /^Project view filters/ })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Thread list" })).toBeNull();
  });

  it("tells a first run where its threads will appear and how to start one", () => {
    window.localStorage.clear();
    render(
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
      />,
    );

    expect(screen.getByText("No threads yet")).toBeVisible();
    expect(
      screen.getByText("Start one from the composer. Your threads gather here."),
    ).toBeVisible();
    expect(screen.queryByText("No threads in this mode.")).not.toBeInTheDocument();
  });

  it("explains an activity window that matched no threads instead of a blank sidebar", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { activity: "today" } }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-23T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-old",
            title: "Old",
            updatedAt: "2026-08-01T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(
      screen.getByText("No threads match. Nothing was deleted. Clear the filters."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Old/i })).not.toBeInTheDocument();
  });

  it("keeps archived project rows when an activity window matches no threads", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({ filters: { lifecycle: "archived", activity: "today" } }),
    );
    const archived = { ...codeProjectA, lifecycle: "archived" as const };

    render(
      <ProjectSidebarSection
        archivedProjects={[archived]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-23T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[]}
        threads={[
          {
            projectId: String(archived.id),
            threadId: "thread-old",
            title: "Old",
            updatedAt: "2026-08-01T10:00:00.000Z",
          },
        ]}
      />,
    );

    expect(screen.queryByText(/No threads match the current filters/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Project actions for ${archived.name}` }),
    ).toBeVisible();
  });
});

describe("ProjectSidebarSection Code and Work recents", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  it("puts a discrete add control on the Projects header and lists unfiled threads under Recents", async () => {
    const user = userEvent.setup();
    const onAddProject = vi.fn();
    const onSelectThread = vi.fn();

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onAddProject={onAddProject}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjectA]}
        unfiledLabel="Recents"
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-bound",
            title: "Bound work",
          },
          {
            threadId: "thread-rootless",
            title: "hei",
          },
        ]}
      />,
    );

    const add = screen.getByRole("button", { name: "Add Project" });
    expect(add).toHaveClass("project-section__add");
    expect(add).not.toHaveTextContent("Add Project");
    expect(add.compareDocumentPosition(screen.getByRole("heading", { name: "Projects" }))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(screen.getByRole("button", { name: "Collapse Recents" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Collapse No Project" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /hei/i })).toBeVisible();
    await user.click(add);
    expect(onAddProject).toHaveBeenCalledOnce();
  });
});

describe("ProjectSidebarSection search", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  const now = new Date("2026-08-14T15:00:00.000Z");
  const sharedProps = {
    archivedProjects: [],
    availabilityByProject: new Map(),
    now,
    onArchive: vi.fn(),
    onMove: vi.fn(),
    onProjectOpen: vi.fn(),
    onReorder: vi.fn(),
    onRestore: vi.fn(),
    onSelectThread: vi.fn(),
    projects: [memoryProjectA, memoryProjectB],
    threads: [
      {
        projectId: String(memoryProjectA.id),
        threadId: "thread-planning",
        title: "Planning",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
      {
        projectId: String(memoryProjectB.id),
        threadId: "thread-notes",
        title: "Notes",
        updatedAt: "2026-08-13T18:00:00.000Z",
      },
      {
        threadId: "thread-unfiled",
        title: "Loose chat",
        updatedAt: "2026-08-12T09:00:00.000Z",
      },
    ],
  } as const;

  it("explains that an environment-only filter hid every thread rather than implying deletion", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({
        filters: {
          lifecycle: "active",
          environmentIds: ["devbox"],
          showEmptyProjects: true,
          grouping: "project",
          sorting: "recency",
          activity: "all",
        },
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={now}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewEnvironmentOptions={[
          { id: "local", name: "Local" },
          { id: "devbox", name: "Devbox" },
        ]}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-planning",
            title: "Planning",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />,
    );

    const empty = screen.getByRole("status");
    expect(empty).toHaveTextContent(/nothing was deleted/i);
    expect(empty).toHaveTextContent(/clear the filters/i);
    expect(screen.queryByRole("button", { name: /Planning/i })).not.toBeInTheDocument();
  });

  it("explains that a status-only filter hid every thread rather than implying deletion", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({
        filters: {
          lifecycle: "active",
          environmentIds: [],
          showEmptyProjects: true,
          grouping: "project",
          sorting: "recency",
          activity: "all",
          statuses: ["woke"],
        },
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={now}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-planning",
            title: "Planning",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />,
    );

    const empty = screen.getByRole("status");
    expect(empty).toHaveTextContent(/nothing was deleted/i);
    expect(empty).toHaveTextContent(/clear the filters/i);
    expect(screen.queryByRole("button", { name: /Planning/i })).not.toBeInTheDocument();
  });

  it("counts a status filter among the active filters on the view trigger", () => {
    window.localStorage.clear();
    chooseProjectTree();
    window.localStorage.setItem(
      "octant.thread.checkout.project-view-preferences.v1",
      JSON.stringify({
        filters: {
          lifecycle: "active",
          environmentIds: [],
          showEmptyProjects: true,
          grouping: "project",
          sorting: "recency",
          activity: "all",
          statuses: ["attention"],
        },
      }),
    );

    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={now}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-planning",
            title: "Planning",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Project view filters, 1 active" }),
    ).toBeInTheDocument();
  });

  it("keeps the view choice out of the filter count and lets Reset filters clear only the filters", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={now}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[codeProjectA]}
        threads={[
          {
            projectId: String(codeProjectA.id),
            threadId: "thread-planning",
            title: "Planning",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />,
    );

    // Choosing another view of the list is not a filter, so no count appears.
    await chooseArrangement(user, "Projects");
    expect(screen.getByRole("button", { name: "Project view filters" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Thread list" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Project view filters" }));
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Show empty Projects" }));
    await user.keyboard("{Escape}{Escape}");
    expect(screen.getByRole("button", { name: "Project view filters, 1 active" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Project view filters, 1 active" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    expect(screen.getByRole("button", { name: "Project view filters" })).toBeVisible();
    await expectArrangement(user, "Projects", true);
  });
});

describe("ProjectSidebarSection context health", () => {
  const sidebar = (
    contextHealthByProject: Map<ProjectId, ContextHealth>,
    onOpenContextHealth = vi.fn(),
  ) => (
    <ProjectSidebarSection
      archivedProjects={[]}
      availabilityByProject={new Map()}
      contextHealthByProject={contextHealthByProject}
      onArchive={vi.fn()}
      onMove={vi.fn()}
      onOpenContextHealth={onOpenContextHealth}
      onProjectOpen={vi.fn()}
      onReorder={vi.fn()}
      onRestore={vi.fn()}
      projects={[memoryProjectA, memoryProjectB]}
    />
  );

  it("makes non-focused warnings keyboard actionable and non-color-only", async () => {
    const user = userEvent.setup();
    const onOpenContextHealth = vi.fn();
    render(sidebar(new Map([[memoryProjectA.id, "rate-limited"]]), onOpenContextHealth));

    const warning = screen.getByRole("button", { name: /Test.*Rate limited/ });
    expect(warning).toHaveTextContent("Rate limited");
    warning.focus();
    await user.keyboard("{Enter}");
    expect(onOpenContextHealth).toHaveBeenCalledOnce();
    expect(onOpenContextHealth.mock.calls[0]?.[0]).toBe(memoryProjectA.id);
  });

  it("marks only the Projects whose context is degraded", () => {
    render(
      sidebar(
        new Map([
          [memoryProjectA.id, "blocked"],
          [memoryProjectB.id, "healthy"],
        ]),
      ),
    );

    expect(screen.getByRole("button", { name: /Test: Blocked/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Research:/ })).not.toBeInTheDocument();
  });

  it("says nothing about a Project whose context has never been measured", () => {
    render(sidebar(new Map()));

    expect(screen.queryByText(/Open context inspector/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse Test" })).toBeVisible();
  });
});

describe("snoozed and completed shelves", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  it("files snoozed and put-away threads in collapsed shelves below the Projects", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[memoryProjectA]}
        threads={[
          { projectId: String(memoryProjectA.id), threadId: "thread-a", title: "Planning" },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-b",
            title: "Parked until Monday",
            shelf: "snoozed",
            snooze: { until: "2026-09-14T09:00:00.000Z", at: "2026-09-07T10:00:00.000Z" },
            wakeLabel: "7d",
          },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-c",
            title: "Shipped the fix",
            shelf: "completed",
            completedAt: "2026-09-06T10:00:00.000Z",
          },
        ]}
      />,
    );

    const projects = screen.getByRole("region", { name: "Projects" });
    expect(within(projects).getByRole("button", { name: /Planning/ })).toBeVisible();
    expect(within(projects).queryByRole("button", { name: /Parked until Monday/ })).toBeNull();
    expect(within(projects).queryByRole("button", { name: /Shipped the fix/ })).toBeNull();

    expect(screen.queryByText("Completed")).toBeNull();
    const snoozed = screen.getByRole("region", { name: "Snoozed" });
    const settled = screen.getByRole("region", { name: "Settled" });
    expect(snoozed).toHaveAttribute("data-shelf", "snoozed");
    expect(settled).toHaveAttribute("data-shelf", "completed");
    // Put-away work starts folded, with its count.
    expect(within(snoozed).getByRole("button", { name: "Snoozed 1" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    const heading = within(settled).getByRole("button", { name: "Settled 1" });
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(within(settled).queryByRole("button", { name: /Shipped the fix/ })).toBeNull();

    await user.click(heading);
    await user.click(within(settled).getByRole("button", { name: /Shipped the fix/ }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-c");
  });

  it.each(["status", "off"])(
    "gives each thread at rest one line in arrangement %s, whatever the rows above it draw",
    async (arrangement) => {
      const user = userEvent.setup();
      window.localStorage.setItem("octant.sidebar.activity-view.v1.chat", arrangement);
      const projectId = String(memoryProjectA.id);
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
      const pullRequests = {
        items: [
          { identity: { number: 12 }, title: "Fix", state: "merged", draft: false },
          { identity: { number: 9 }, title: "First try", state: "closed", draft: false },
        ],
        hiddenCount: 0,
      } as never;
      const taller = {
        lines: {
          top: [{ kind: "field", field: "title", display: "two-lines" }],
          middle: [
            { kind: "field", field: "project-name" },
            { kind: "field", field: "pull-request", display: "icon-and-number" },
            { kind: "field", field: "linked-issues" },
          ],
          bottom: [
            { kind: "field", field: "environment", display: "icon-and-name" },
            { kind: "field", field: "time-and-status", display: "compact" },
            { kind: "field", field: "provider" },
          ],
        },
        rowHeight: "uniform",
      } as const;
      const sidebar = (rowLayouts?: SidebarRowLayouts) => (
        <ProjectSidebarSection
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[memoryProjectA]}
          {...(rowLayouts === undefined ? {} : { rowLayouts })}
          threads={[
            {
              projectId,
              threadId: "thread-b",
              title: "Parked for good",
              shelf: "snoozed",
              snooze: { until: INDEFINITE_SNOOZE_UNTIL, at: twoHoursAgo },
              wakeLabel: "∞",
            },
            {
              projectId,
              threadId: "thread-c",
              title: "Shipped the fix",
              shelf: "completed",
              completedAt: twoHoursAgo,
              updatedAt: twoHoursAgo,
              provider: { driverKind: "codex", displayName: "Codex" } as never,
              pullRequests,
              touchedIssues: {
                items: [{ forge: "linear", identifier: "ABC-7", observedAt: twoHoursAgo }],
                hiddenCount: 0,
              } as never,
            },
          ]}
        />
      );
      const { rerender } = render(sidebar());
      await user.click(screen.getByRole("button", { name: "Snoozed 1" }));
      await user.click(screen.getByRole("button", { name: "Settled 1" }));

      for (const rowLayouts of [undefined, { activity: taller, projects: taller }]) {
        if (rowLayouts !== undefined) rerender(sidebar(rowLayouts));
        const parked = screen.getByRole("button", { name: /^Parked for good, Test, Snoozed/ });
        const shipped = screen.getByRole("button", {
          name: /^Shipped the fix, Test, pull request #12 merged and 1 more pull request, issue ABC-7/,
        });
        // The name says all its linked work, the line only the pull request.
        expect(shipped.querySelector(".sidebar-navigation__thread-count")).toBeNull();
        for (const row of [parked, shipped]) {
          expect(row.querySelectorAll("[data-line]")).toHaveLength(1);
          expect(row.querySelector(".project-mark")).toHaveTextContent("TE");
          expect(within(row).queryByText("Test")).toBeNull();
          expect(row.querySelector(".sidebar-navigation__thread-provider")).toBeNull();
        }
        expect(parked).toHaveTextContent(/^TEParked for good∞$/);
        expect(shipped).toHaveTextContent(/^TEShipped the fix\+12h$/);
      }
    },
  );

  it("shows a thread snoozed until the reset in Snoozed, not as Limited", async () => {
    const user = userEvent.setup();
    const resetsAt = "2099-01-02T09:00:00.000Z" as never;
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-a",
            title: "Stopped on a limit",
            limited: { resetsAt },
          },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-b",
            title: "Parked until the reset",
            limited: { resetsAt },
            shelf: "snoozed",
            snooze: { until: resetsAt, at: "2026-09-07T10:00:00.000Z" },
            wakeLabel: "7d",
          },
        ]}
      />,
    );

    const projects = screen.getByRole("region", { name: "Projects" });
    expect(
      within(projects).getByRole("button", { name: /Stopped on a limit.*Limited/ }),
    ).toBeVisible();
    const snoozed = screen.getByRole("region", { name: "Snoozed" });
    await user.click(within(snoozed).getByRole("button", { name: "Snoozed 1" }));
    const parked = within(snoozed).getByRole("button", { name: /Parked until the reset/ });
    expect(parked).not.toHaveAccessibleName(/Limited/);
    expect(parked).toHaveAccessibleName(/Wakes /);
    expect(within(parked).queryByText(/Limited/)).toBeNull();
  });

  it("opens the Settled shelf, or the list, when a sidebar tile asks for it", async () => {
    // The shelf scrolls itself into view a frame after it opens, and this
    // test now waits long enough for that frame; jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
    window.localStorage.clear();
    chooseProjectTree();
    const section = (listRequest?: { view: "working" | "completed"; sequence: number }) => (
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        {...(listRequest === undefined ? {} : { listRequest })}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[
          { projectId: String(memoryProjectA.id), threadId: "thread-a", title: "Planning" },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-c",
            title: "Shipped the fix",
            shelf: "completed",
            completedAt: "2026-09-06T10:00:00.000Z",
          },
        ]}
      />
    );
    const { rerender } = render(section());
    const settled = () => screen.getByRole("button", { name: "Settled 1" });
    expect(settled()).toHaveAttribute("aria-expanded", "false");

    rerender(section({ view: "completed", sequence: 1 }));
    expect(settled()).toHaveAttribute("aria-expanded", "true");
    await expectArrangement(userEvent.setup(), "Activity", false);

    // Working stands in the list and nowhere in the tree.
    rerender(section({ view: "working", sequence: 2 }));
    await expectArrangement(userEvent.setup(), "Activity", true);
    window.localStorage.clear();
    chooseProjectTree();
  });

  it("shows the thread on screen under its folded shelf, alone, so the row never hides its own selection", () => {
    render(
      <ProjectSidebarSection
        activeThreadId="thread-c"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={[
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-c",
            title: "Shipped the fix",
            shelf: "completed",
            completedAt: "2026-09-06T10:00:00.000Z",
          },
          {
            projectId: String(memoryProjectA.id),
            threadId: "thread-d",
            title: "Wrote the notes",
            shelf: "completed",
            completedAt: "2026-09-05T10:00:00.000Z",
          },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Settled 2" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("button", { name: /Wrote the notes/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Shipped the fix/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("ProjectSidebarSection row property visibility", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  const checkoutThread = {
    checkoutChip: { checkoutKind: "managed-worktree", label: "feature/sidebar" },
    projectId: String(codeProjectA.id),
    pullRequests: {
      items: [
        {
          identity: {
            projectId: codeProjectA.id,
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
          },
          title: "Sidebar pull request 12",
          state: "open",
          checks: "passing",
          review: "approved",
          mergeability: "mergeable",
          freshness: "fresh",
          readyToMerge: true,
        },
      ],
      hiddenCount: 0,
    },
    threadId: "thread-a",
    title: "Planning",
    updatedAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
  } as const;

  function sidebarProps(
    rowProperties?: SidebarRowProperties,
    onRowPropertiesChange?: (next: SidebarRowProperties) => void,
  ) {
    return {
      activeThreadId: "thread-a",
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projectViewsEnabled: true,
      projects: [codeProjectA],
      threads: [checkoutThread],
      ...(rowProperties === undefined ? {} : { rowProperties }),
      ...(onRowPropertiesChange === undefined ? {} : { onRowPropertiesChange }),
    };
  }

  /**
   * The host settings own the record; the harness stands in for that host so
   * the submenu's own update path can be observed.
   */
  function ControlledSidebar() {
    const [rowLayouts, setRowLayouts] = useState<SidebarRowLayouts>(DEFAULT_SIDEBAR_ROW_LAYOUTS);
    return (
      <ProjectSidebarSection
        {...sidebarProps()}
        onRowLayoutsChange={setRowLayouts}
        rowLayouts={rowLayouts}
      />
    );
  }

  async function openRowCustomizer(user: ReturnType<typeof userEvent.setup>) {
    const trigger = screen.getByRole("button", { name: /Project view filters/ });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("menuitem", { name: "View options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Customize thread rows…" }));
    await screen.findByRole("heading", { name: "Thread rows" });
  }

  it("names an available fork parent in a list row's thread details", async () => {
    const user = userEvent.setup();
    render(
      <ProjectSidebarSection
        {...sidebarProps()}
        threads={[
          checkoutThread,
          {
            ...checkoutThread,
            threadId: "branch",
            title: "Alternate plan",
            lineageParentThreadId: checkoutThread.threadId,
          },
        ]}
      />,
    );
    await chooseArrangement(user, "Activity");
    await user.hover(screen.getByRole("button", { name: /Alternate plan/ }));
    const details = await findThreadDetails();
    expect(details).toHaveTextContent("Forked from Planning");
    expect(details).not.toHaveTextContent("no longer available");
  });

  it("shows thread details and opens a colored list pull request without selecting the thread", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    const props = sidebarProps({
      ...DEFAULT_SIDEBAR_ROW_PROPERTIES,
      activity: { project: true, branch: true, pullRequest: true, lastUpdated: true, status: true },
    });
    render(<ProjectSidebarSection {...props} threadActions={{ onOpenPullRequest }} />);
    await chooseArrangement(user, "Activity");
    const row = screen.getByRole("button", { name: /Planning/ });
    expect(within(row).getByText("feature/sidebar")).toBeVisible();
    // The row names the request whether or not it can also open it. It used to
    // leave the number to a separate control that never rendered once the row
    // had a menu, so a list with GitHub authority showed no pull requests.
    expect(within(row).getByText("#12")).toBeVisible();
    await user.hover(row);
    const details = await findThreadDetails();
    expect(details).toHaveTextContent("Planning");
    expect(details).toHaveTextContent("feature/sidebar");
    await user.unhover(row);
    await user.pointer({ target: row, keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Open pull request #12" }));
    expect(onOpenPullRequest).toHaveBeenCalledWith(checkoutThread.pullRequests.items[0].identity);
    expect(props.onSelectThread).not.toHaveBeenCalled();
  });

  it("keeps the open thread in view when the group that holds it is folded", async () => {
    const user = userEvent.setup();
    window.sessionStorage.clear();
    const props = sidebarProps();
    try {
      render(
        <ProjectSidebarSection
          {...props}
          activeThreadId="thread-old-open"
          threads={[
            checkoutThread,
            { ...checkoutThread, threadId: "thread-old", title: "Old spike", pinned: true },
            { ...checkoutThread, threadId: "thread-old-open", title: "Old but open", pinned: true },
          ]}
        />,
      );
      await chooseArrangement(user, "Activity");

      const fold = screen.getByRole("button", { name: /^Pinned 2/ });
      expect(fold).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: /Old spike/ })).toBeVisible();

      await user.click(fold);
      expect(fold).toHaveAttribute("aria-expanded", "false");
      expect(fold).toHaveTextContent("2");
      expect(screen.getByRole("button", { name: /Planning/ })).toBeVisible();
      expect(screen.queryByRole("button", { name: /Old spike/ })).not.toBeInTheDocument();
      // The thread the workspace is showing never hides behind the fold.
      expect(screen.getByRole("button", { name: /Old but open/ })).toBeVisible();
    } finally {
      window.sessionStorage.clear();
    }
  });

  it("offers the same pin and archive row actions as Project rows", async () => {
    const user = userEvent.setup();
    const onPinThread = vi.fn();
    const onArchiveThread = vi.fn();
    const props = sidebarProps();
    render(<ProjectSidebarSection {...props} threadActions={{ onPinThread, onArchiveThread }} />);
    await chooseArrangement(user, "Activity");
    const pin = screen.getByRole("button", { name: "Pin thread" });
    await user.click(pin);
    expect(onPinThread).toHaveBeenCalledWith(checkoutThread.threadId, true);
    expect(props.onSelectThread).not.toHaveBeenCalled();
    const overflow = screen.getByRole("button", { name: "Thread actions" });
    await user.click(overflow);
    await user.click(await screen.findByRole("menuitem", { name: "Archive thread" }));
    expect(onArchiveThread).toHaveBeenCalledWith(checkoutThread.threadId);
  });

  it("leads with the Project in the list, over the title, this computer and linked work, while keeping the Project tree compact", async () => {
    const user = userEvent.setup();
    render(
      <HostNetworkNameContext.Provider value="Studio">
        <ProjectSidebarSection
          {...sidebarProps()}
          threads={[{ ...checkoutThread, runningSubagentCount: 2 }]}
        />
      </HostNetworkNameContext.Provider>,
    );

    const treeRow = screen.getByRole("button", { name: /Planning/ });
    expect(within(treeRow).getByText("#12")).toBeVisible();
    expect(within(treeRow).getByText("feature/sidebar")).toBeVisible();
    expect(within(treeRow).getByText("2h")).toBeVisible();

    expect(treeRow.querySelector('[data-line="top"]')).toHaveTextContent("Planning");
    expect(treeRow.querySelector('[data-line="bottom"]')).toBeNull();
    await chooseArrangement(user, "Activity");
    const row = screen.getByRole("button", { name: /Planning/ });
    expect(row.querySelector('[data-line="top"]')).toHaveTextContent(/octant.*2h$/);
    expect(row.querySelector('[data-line="middle"]')).toHaveTextContent(/^Planning$/);
    expect(row.querySelector('[data-line="bottom"]')).toHaveTextContent(/^Studio.*2.*#12/);
    expect(treeRow).not.toHaveTextContent("Studio");
    expect(within(row).getByText("#12").closest("[data-forge-state]")).toHaveAttribute(
      "data-forge-state",
      "open",
    );
    expect(within(row).queryByText("feature/sidebar")).toBeNull();
  });

  it("edits only the active view's row layout from the sidebar customizer dialog", async () => {
    const user = userEvent.setup();
    render(<ControlledSidebar />);

    await openRowCustomizer(user);
    await user.click(screen.getByRole("button", { name: "Your threads" }));
    expect(screen.getByRole("region", { name: "Row preview" })).toHaveTextContent("Planning");
    await user.click(screen.getByRole("button", { name: "Hide Pull request" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Planning/ })).queryByText("#12"),
      ).toBeNull(),
    );
    expect(
      within(screen.getByRole("button", { name: /Planning/ })).getByText("feature/sidebar"),
    ).toBeVisible();

    // Changing the tree leaves the list’s own row as it was.
    await chooseArrangement(user, "Activity");
    const activityCard = screen.getByRole("button", { name: /Planning/ });
    expect(activityCard).toHaveAccessibleName(/This computer/);
    expect(within(activityCard).getByText("octant").closest("[data-line]")).toHaveAttribute(
      "data-line",
      "top",
    );
    expect(within(screen.getByRole("button", { name: /Planning/ })).getByText("#12")).toBeVisible();

    await openRowCustomizer(user);
    await user.click(screen.getByRole("button", { name: "Hide Project name" }));
    expect(screen.getByRole("button", { name: "Show Branch" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => {
      const feedRow = screen.getByRole("button", { name: /Planning/ });
      expect(within(feedRow).getByText("#12")).toBeVisible();
      expect(within(feedRow).queryByText("octant")).toBeNull();
      expect(within(feedRow).queryByText("feature/sidebar")).toBeNull();
    });

    // Back in the tree the pull request is still hidden: one view's choice
    // never rewrites the other's.
    await chooseArrangement(user, "Projects");
    expect(within(screen.getByRole("button", { name: /Planning/ })).queryByText("#12")).toBeNull();
    expect(
      within(screen.getByRole("button", { name: /Planning/ })).getByText("feature/sidebar"),
    ).toBeVisible();
  });

  it("resets a customized view back to its default row layout", async () => {
    const user = userEvent.setup();
    render(<ControlledSidebar />);

    await openRowCustomizer(user);
    await user.click(screen.getByRole("button", { name: "Hide Pull request" }));
    await user.click(screen.getByRole("button", { name: "Hide Branch" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Planning/ })).queryByText("#12"),
      ).toBeNull(),
    );
    expect(
      within(screen.getByRole("button", { name: /Planning/ })).queryByText("feature/sidebar"),
    ).toBeNull();

    await openRowCustomizer(user);
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Planning/ })).getByText("#12"),
      ).toBeVisible(),
    );
    expect(
      within(screen.getByRole("button", { name: /Planning/ })).getByText("feature/sidebar"),
    ).toBeVisible();
  });
});

describe("ProjectSidebarSection folded Project status", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  function renderProject(
    threads: ReadonlyArray<Omit<ThreadNavigationItem, "projectId">>,
    rowProperties?: SidebarRowProperties,
  ) {
    return render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threads={threads.map((thread) => ({
          ...thread,
          projectId: String(memoryProjectA.id),
        }))}
        {...(rowProperties === undefined ? {} : { rowProperties })}
      />,
    );
  }

  async function fold(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Collapse Test" }));
    await screen.findByRole("button", { name: "Expand Test" });
  }

  it("tells a folded Project what the threads it is hiding are doing", async () => {
    const user = userEvent.setup();
    renderProject([
      { threadId: "thread-a", title: "Planning", activity: "working" },
      { threadId: "thread-b", title: "Notes", unread: true },
    ]);

    expect(screen.queryByRole("img", { name: /^Test:/ })).toBeNull();
    await fold(user);

    expect(screen.getByRole("img", { name: "Test: Working" })).toBeVisible();
  });

  it("counts the threads that reached the status it reports, and no others", async () => {
    const user = userEvent.setup();
    renderProject([
      { threadId: "thread-a", title: "Planning", activity: "working" },
      { threadId: "thread-b", title: "Notes", activity: "working", unread: true },
      { threadId: "thread-c", title: "Draft", unread: true },
    ]);
    await fold(user);

    expect(screen.getByRole("img", { name: "Test: Working (2 threads)" })).toBeVisible();
  });

  it("says nothing about a folded Project whose threads are all quiet", async () => {
    const user = userEvent.setup();
    renderProject([
      { threadId: "thread-a", title: "Planning" },
      { threadId: "thread-b", title: "Notes" },
    ]);
    await fold(user);

    expect(screen.queryByRole("img", { name: /^Test:/ })).toBeNull();
  });

  it("drops the roll-up once the Project opens and its rows carry their own marks", async () => {
    const user = userEvent.setup();
    renderProject([{ threadId: "thread-a", title: "Planning", activity: "attention" }]);
    await fold(user);
    expect(screen.getByRole("img", { name: "Test: Needs you" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Expand Test" }));
    await screen.findByRole("button", { name: "Collapse Test" });

    expect(screen.queryByRole("img", { name: /^Test:/ })).toBeNull();
    expect(screen.getByTitle("Needs you: permission")).toBeVisible();
  });

  it("stays quiet about a folded Project for a reader who turned status marks off", async () => {
    const user = userEvent.setup();
    renderProject([{ threadId: "thread-a", title: "Planning", activity: "working" }], {
      ...DEFAULT_SIDEBAR_ROW_PROPERTIES,
      projects: { ...DEFAULT_SIDEBAR_ROW_PROPERTIES.projects, status: false },
    });
    await fold(user);

    expect(screen.queryByRole("img", { name: /^Test:/ })).toBeNull();
  });
});

describe("ProjectSidebarSection colour", () => {
  function renderWithColour(project: ProjectSummary, onColorChange = vi.fn()) {
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onColorChange={onColorChange}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        projects={[project]}
      />,
    );
    return onColorChange;
  }

  it("shows each Project's mark, in the colour picked or the one assigned", () => {
    const projects = [{ ...memoryProjectA, color: "teal" as const }, memoryProjectB];
    const hues = projectMarkHues(projects);
    render(
      <ProjectHuesContext.Provider value={hues}>
        <ProjectSidebarSection
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          projects={projects}
        />
      </ProjectHuesContext.Provider>,
    );

    const mark = (name: RegExp) =>
      screen.getByRole("button", { name }).querySelector<HTMLElement>(".project-mark");
    expect(mark(/Collapse Test/)).toHaveTextContent("TE");
    expect(mark(/Collapse Test/)?.style.getPropertyValue("--project-mark-hue")).toBe(
      String(PROJECT_COLOR_HUES.teal),
    );
    expect(mark(/Collapse Research/)).toHaveTextContent("RE");
    expect(mark(/Collapse Research/)?.style.getPropertyValue("--project-mark-hue")).toBe(
      String(hues.get(String(memoryProjectB.id))),
    );
  });

  it("picks a colour and clears it from the row menu", async () => {
    const user = userEvent.setup();
    const onColorChange = renderWithColour({ ...memoryProjectA, color: "red" });

    async function chooseColour(name: string) {
      screen.getByRole("button", { name: "Project actions for Test" }).focus();
      await user.keyboard("{ArrowDown}");
      (await screen.findByRole("menuitem", { name: "Color" })).focus();
      await user.keyboard("{ArrowRight}");
      const choice = await screen.findByRole("menuitemradio", { name });
      choice.focus();
      return choice;
    }

    expect(await chooseColour("Red")).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Escape}{Escape}");
    await chooseColour("Green");
    await user.keyboard(" ");
    expect(onColorChange).toHaveBeenCalledWith(memoryProjectA.id, "green");

    await chooseColour("Automatic");
    await user.keyboard(" ");
    expect(onColorChange).toHaveBeenLastCalledWith(memoryProjectA.id, null);
  });

  it("offers no colour change on an archived Project", async () => {
    const user = userEvent.setup();
    renderWithColour({ ...memoryProjectA, lifecycle: "archived" });

    screen.getByRole("button", { name: "Project actions for Test" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: "Restore Project" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Color" })).not.toBeInTheDocument();
  });
});

describe("ProjectSidebarSection scratch Projects", () => {
  const defaultWorkProject = {
    id: "33333333-3333-4333-8333-333333333331" as ProjectId,
    name: "Work",
    type: "work",
    origin: "default-folder",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    binding: { canonicalRoot: "/Users/ada/Octant/Work" },
    bindingRevisionId: "33333333-3333-4333-8333-333333333391",
  } as ProjectSummary;

  const scratchProjectA = {
    id: "33333333-3333-4333-8333-333333333332" as ProjectId,
    name: "Draft Q4 budget",
    type: "work",
    origin: "scratch",
    lifecycle: "active",
    pinned: false,
    rank: "0/2",
    version: 1,
    createdAt: "2026-08-02T00:00:00.000Z",
    updatedAt: "2026-08-02T00:00:00.000Z",
    binding: { canonicalRoot: "/Users/ada/Octant/Work/2026-08-02-draft-q4-budget" },
    bindingRevisionId: "33333333-3333-4333-8333-333333333392",
  } as ProjectSummary;

  const scratchProjectB = {
    id: "33333333-3333-4333-8333-333333333333" as ProjectId,
    name: "Review vendor quotes",
    type: "work",
    origin: "scratch",
    lifecycle: "active",
    pinned: false,
    rank: "0/3",
    version: 1,
    createdAt: "2026-08-03T00:00:00.000Z",
    updatedAt: "2026-08-03T00:00:00.000Z",
    binding: { canonicalRoot: "/Users/ada/Octant/Work/2026-08-03-review-vendor-quotes" },
    bindingRevisionId: "33333333-3333-4333-8333-333333333393",
  } as ProjectSummary;

  it("groups scratch-Project threads under the single No Project row while keeping default-folder Projects intact", () => {
    chooseProjectTree();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projects={[defaultWorkProject, scratchProjectA, scratchProjectB]}
        threads={[
          {
            threadId: "thread-default",
            title: "Existing default-folder thread",
            projectId: String(defaultWorkProject.id),
            updatedAt: "2026-08-14T10:00:00.000Z",
          },
          {
            threadId: "thread-scratch-a",
            title: "Draft Q4 budget",
            projectId: String(scratchProjectA.id),
            updatedAt: "2026-08-14T11:00:00.000Z",
          },
          {
            threadId: "thread-scratch-b",
            title: "Review vendor quotes",
            projectId: String(scratchProjectB.id),
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
        ]}
      />,
    );

    // Existing default-folder folder Project stays visible as its own row.
    expect(screen.getByRole("button", { name: /Collapse Work/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Existing default-folder thread/ })).toBeVisible();
    // Scratch Projects never appear as Project rows; their threads join the one No Project group.
    expect(screen.queryByRole("button", { name: /Collapse Draft Q4 budget/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Collapse Review vendor quotes/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Collapse No Project/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Draft Q4 budget/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Review vendor quotes/ })).toBeVisible();
  });

  it("offers Turn into Project in the row menu only for scratch-Project threads", async () => {
    const user = userEvent.setup();
    const onTurnIntoProject = vi.fn();
    chooseProjectTree();
    render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[defaultWorkProject, scratchProjectA]}
        threadActions={{
          onArchiveThread: vi.fn(),
          canTurnIntoProject: (_threadId, projectId) => projectId === String(scratchProjectA.id),
          onTurnIntoProject,
        }}
        threads={[
          {
            threadId: "thread-default",
            title: "Existing default-folder thread",
            projectId: String(defaultWorkProject.id),
            updatedAt: "2026-08-14T10:00:00.000Z",
          },
          {
            threadId: "thread-scratch-a",
            title: "Draft Q4 budget",
            projectId: String(scratchProjectA.id),
            updatedAt: "2026-08-14T11:00:00.000Z",
          },
        ]}
      />,
    );

    const defaultRow = screen
      .getByRole("button", { name: /^Existing default-folder thread/ })
      .closest(".sidebar-navigation__thread-row");
    if (!(defaultRow instanceof HTMLElement)) throw new Error("Expected default thread list item");
    await user.click(within(defaultRow).getByRole("button", { name: "Thread actions" }));
    expect(screen.queryByRole("menuitem", { name: "Turn into Project…" })).toBeNull();
    await user.keyboard("{Escape}");

    const scratchRow = screen
      .getByRole("button", { name: /^Draft Q4 budget/ })
      .closest(".sidebar-navigation__thread-row");
    if (!(scratchRow instanceof HTMLElement)) throw new Error("Expected scratch thread list item");
    await user.click(within(scratchRow).getByRole("button", { name: "Thread actions" }));
    const promoteItem = await screen.findByRole("menuitem", { name: "Turn into Project…" });
    expect(promoteItem).toBeVisible();
    await user.click(promoteItem);
    expect(onTurnIntoProject).toHaveBeenCalledWith(
      "thread-scratch-a",
      "Draft Q4 budget",
      String(scratchProjectA.id),
    );
  });
});

describe("ProjectSidebarSection selecting several threads", () => {
  beforeEach(() => {
    window.localStorage.clear();
    chooseProjectTree();
  });

  const threads: ReadonlyArray<ThreadNavigationItem> = [
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
  ].map((title, index) => ({
    projectId: String(memoryProjectA.id),
    threadId: `thread-${title.toLowerCase()}`,
    title,
    updatedAt: `2026-08-14T1${String(5 - index)}:00:00.000Z`,
  }));

  function renderList(actions: ThreadRowActions = {}) {
    return render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T20:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        threadActions={actions}
        threads={threads}
      />,
    );
  }

  const rows = () => [...document.querySelectorAll<HTMLElement>("button[data-thread-id]")];

  it.each(["status", "off"])(
    "selects rows with the same id in different kinds independently in arrangement %s",
    async (arrangement) => {
      window.localStorage.setItem("octant.sidebar.activity-view.v1.all", arrangement);
      const settleCode = vi.fn();
      const settleWork = vi.fn();
      const rename = vi.fn();
      render(
        <ProjectSidebarSection
          activeThreadId="work:shared"
          openThreadIds={["work:shared"]}
          onRenameThread={rename}
          activityMode="all"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[]}
          threadActions={{
            byMode: {
              chat: {},
              code: { onCompleteThread: settleCode },
              work: { onCompleteThread: settleWork },
            },
          }}
          threads={[
            { mode: "code", threadId: "shared", title: "Code notes" },
            { mode: "work", threadId: "shared", title: "Work notes" },
          ]}
          unfiledLabel="No Project"
        />,
      );
      const [first, second] = rows();
      if (!first || !second) throw new Error("Expected both threads in the sidebar.");
      const active = rows().filter((row) => row.getAttribute("aria-current") === "page");
      expect(active.map((row) => row.dataset.threadMode)).toEqual(["work"]);
      act(() => first.focus());
      fireEvent.click(first, { metaKey: true });
      expect(first).toHaveAttribute("data-selected", "true");
      expect(second).not.toHaveAttribute("data-selected");
      fireEvent.keyDown(first, { key: "ArrowDown", shiftKey: true });
      expect(document.activeElement).toBe(second);
      expect(second).toHaveAttribute("data-selected", "true");

      fireEvent.contextMenu(second);
      const menu = await screen.findByRole("menu", { name: "Actions for 2 selected threads" });
      expect(within(menu).queryByRole("menuitem", { name: /Move to group/ })).toBeNull();
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Settle" }));
      expect(settleCode).toHaveBeenCalledExactlyOnceWith("shared");
      expect(settleWork).toHaveBeenCalledExactlyOnceWith("shared");

      const code = rows().find((row) => row.dataset.threadMode === "code");
      if (code === undefined) throw new Error("Expected the Code row.");
      fireEvent.contextMenu(code);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
      const field = screen.getByRole("textbox", { name: "Rename thread" });
      expect(field).toHaveValue("Code notes");
      expect(screen.getByText("Work notes")).toBeVisible();
      fireEvent.change(field, { target: { value: "Release notes" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(rename).toHaveBeenCalledExactlyOnceWith("shared", "Release notes");
    },
  );

  it("selects the run of rows from the focused one to the one Shift-clicked and announces each as selected", () => {
    renderList({ onCompleteThread: vi.fn() });
    const drawn = rows();
    expect(drawn).toHaveLength(6);
    act(() => drawn[0]?.focus());
    fireEvent.click(drawn[4] as HTMLElement, { shiftKey: true });
    const selected = rows().filter((row) => row.dataset.selected === "true");
    expect(selected.map((row) => row.dataset.threadId)).toEqual(
      drawn.slice(0, 5).map((row) => row.dataset.threadId),
    );
    for (const row of selected) expect(row.getAttribute("aria-label")).toMatch(/^Selected, /);
    expect(rows()[5]?.dataset.selected).toBeUndefined();
  });

  it("sends each selected thread its own command from one menu on the selection", async () => {
    const onCompleteThread = vi.fn();
    renderList({ onCompleteThread, onReopenThread: vi.fn() });
    const drawn = rows();
    fireEvent.click(drawn[0] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[2] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[3] as HTMLElement, { ctrlKey: true });
    fireEvent.contextMenu(drawn[2] as HTMLElement);
    expect(
      await screen.findByRole("menu", { name: "Actions for 3 selected threads" }),
    ).toBeVisible();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settle" }));
    expect(onCompleteThread.mock.calls.map(([id]) => id)).toEqual([
      "thread-one",
      "thread-three",
      "thread-four",
    ]);
    expect(rows().some((row) => row.dataset.selected === "true")).toBe(false);
  });

  it("snoozes the selected threads indefinitely with a single choice", async () => {
    const onSnoozeThread = vi.fn();
    renderList({ onSnoozeThread });
    const drawn = rows();
    fireEvent.click(drawn[0] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[1] as HTMLElement, { metaKey: true });
    fireEvent.contextMenu(drawn[1] as HTMLElement);
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Indefinitely/ }));
    expect(onSnoozeThread.mock.calls).toEqual([
      ["thread-one", INDEFINITE_SNOOZE_UNTIL],
      ["thread-two", INDEFINITE_SNOOZE_UNTIL],
    ]);
    expect(rows().some((row) => row.dataset.selected === "true")).toBe(false);
  });

  it("lays out the selection's menu as a single row's: placement, then state, then Archive apart", async () => {
    renderList({
      onArchiveThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onMarkThreadUnread: vi.fn(),
      onPinThread: vi.fn(),
      onSnoozeThread: vi.fn(),
    });
    const drawn = rows();
    fireEvent.click(drawn[0] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[1] as HTMLElement, { metaKey: true });
    fireEvent.contextMenu(drawn[1] as HTMLElement);
    const menu = await screen.findByRole("menu", { name: "Actions for 2 selected threads" });
    const order = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="separator"]')]
      .map((element) =>
        element.getAttribute("role") === "separator"
          ? "|"
          : (element.getAttribute("aria-label") ?? element.textContent ?? "").trim(),
      )
      .filter((label) => label !== "");
    expect(order).toEqual([
      "Pin to sidebar",
      "|",
      "Mark as unread",
      "Settle",
      "Snooze",
      "|",
      "Archive",
    ]);
    // An archived thread comes back, so nothing here is marked as final.
    expect(menu.querySelector("[data-destructive]")).toBeNull();
  });

  it("clears the selection on a plain click, which still opens that row, and on Escape", () => {
    const onSelectThread = vi.fn();
    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T20:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[memoryProjectA]}
        threadActions={{ onCompleteThread: vi.fn() }}
        threads={threads}
      />,
    );
    const drawn = rows();
    fireEvent.click(drawn[1] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[2] as HTMLElement, { metaKey: true });
    expect(onSelectThread).not.toHaveBeenCalled();
    fireEvent.click(drawn[3] as HTMLElement);
    expect(onSelectThread).toHaveBeenCalledWith("thread-four");
    expect(rows().some((row) => row.dataset.selected === "true")).toBe(false);
    fireEvent.click(drawn[1] as HTMLElement, { metaKey: true });
    expect(rows()[1]?.dataset.selected).toBe("true");
    fireEvent.keyDown(rows()[1] as HTMLElement, { key: "Escape" });
    expect(rows().some((row) => row.dataset.selected === "true")).toBe(false);
  });

  it("extends the selection one row at a time with Shift and the arrow keys", () => {
    renderList({ onCompleteThread: vi.fn() });
    const drawn = rows();
    act(() => drawn[1]?.focus());
    fireEvent.keyDown(drawn[1] as HTMLElement, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(rows()[2] as HTMLElement, { key: "ArrowDown", shiftKey: true });
    expect(
      rows()
        .filter((row) => row.dataset.selected === "true")
        .map((row) => row.dataset.threadId),
    ).toEqual(drawn.slice(1, 4).map((row) => row.dataset.threadId));
    expect(document.activeElement).toBe(rows()[3]);
  });

  it("offers no Move to folder on the selection while thread folders are off", async () => {
    renderList({ onCompleteThread: vi.fn(), onArchiveThread: vi.fn() });
    const drawn = rows();
    fireEvent.click(drawn[0] as HTMLElement, { metaKey: true });
    fireEvent.click(drawn[1] as HTMLElement, { metaKey: true });
    fireEvent.contextMenu(drawn[1] as HTMLElement);
    await screen.findByRole("menuitem", { name: "Settle" });
    expect(screen.getByRole("menuitem", { name: "Archive" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /Move to folder/ })).toBeNull();
  });
});

describe("ProjectSidebarSection long Status list", () => {
  const VIEWPORT = 160;
  const ROW = 32;

  function manyThreads(count: number): ReadonlyArray<ThreadNavigationItem> {
    const newest = Date.parse("2026-08-14T14:00:00.000Z");
    return Array.from({ length: count }, (_, index) => ({
      projectId: String(memoryProjectA.id),
      threadId: `thread-${String(index)}`,
      title: `Thread ${String(index)}`,
      updatedAt: new Date(newest - index * 60_000).toISOString(),
    }));
  }

  // The sidebar's scroller is 160px tall and each drawn row 32px; jsdom lays
  // nothing out, so the sizes are given.
  function renderInViewport(threads: ReadonlyArray<ThreadNavigationItem>, statusHeadings = true) {
    window.localStorage.clear();
    const viewport = document.createElement("div");
    viewport.style.overflowY = "auto";
    Object.defineProperties(viewport, {
      clientHeight: { value: VIEWPORT },
      clientWidth: { value: 320 },
    });
    let scrollTop = 0;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    // Marked as the shell marks its sidebar, so the next and numbered thread
    // jumps read these rows.
    viewport.setAttribute("data-octant-sidebar-content", "");
    document.body.append(viewport);
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-index") ? ROW : 0;
      });
    const view = render(
      <ProjectSidebarSection
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date("2026-08-14T15:00:00.000Z")}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[memoryProjectA]}
        statusHeadings={statusHeadings}
        threads={threads}
      />,
      { container: viewport },
    );
    const scrollTo = (top: number) => {
      act(() => {
        scrollTop = top;
        viewport.dispatchEvent(new Event("scroll"));
      });
    };
    const drawnRows = () => [...viewport.querySelectorAll<HTMLElement>("button[data-thread-id]")];
    const done = () => {
      view.unmount();
      offsetHeight.mockRestore();
      viewport.remove();
      window.localStorage.clear();
    };
    return { drawnRows, scrollTo, done };
  }

  it("a list of 6,000 threads mounts no more rows than fit plus the overscan", () => {
    const threads = manyThreads(6_000);
    const list = renderInViewport(threads);
    try {
      const rows = list.drawnRows();
      // What fits, six rows either side, and the list's first and last row.
      const fit = Math.ceil(VIEWPORT / ROW) + 1;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(fit + 2 * 6 + 2);
      expect(rows[0]?.dataset.threadId).toBe("thread-0");
      // A screen reader still hears each row's place in the whole list.
      const items = rows.map((row) => row.closest("[role='listitem']"));
      expect(items[0]).toHaveAttribute("aria-setsize", "6000");
      expect(items[0]).toHaveAttribute("aria-posinset", "1");
      expect(items.at(-1)).toHaveAttribute("aria-posinset", "6000");
    } finally {
      list.done();
    }
  });

  it("arrow keys move through every thread in order across the window edge", () => {
    const threads = manyThreads(120);
    // The arrow keys walk the list while a running thread holds the foot.
    const list = renderInViewport(
      [
        ...threads,
        {
          projectId: String(memoryProjectA.id),
          threadId: "thread-running",
          title: "Running",
          activity: "working",
          updatedAt: "2026-08-14T14:30:00.000Z",
        },
      ],
      false,
    );
    try {
      expect(list.drawnRows().length).toBeLessThan(threads.length);
      const first = list.drawnRows()[0];
      if (first === undefined) throw new Error("no row drawn");
      act(() => first.focus());
      const visited = [first.dataset.threadId];
      for (let step = 1; step < threads.length; step += 1) {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement)) throw new Error("focus left the list");
        fireEvent.keyDown(focused, { key: "ArrowDown" });
        visited.push(
          document.activeElement instanceof HTMLElement
            ? document.activeElement.dataset.threadId
            : undefined,
        );
      }
      expect(visited).toEqual(threads.map((thread) => thread.threadId));
      // And back up again, one row at a time.
      for (let step = threads.length - 1; step > 0; step -= 1) {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement)) throw new Error("focus left the list");
        fireEvent.keyDown(focused, { key: "ArrowUp" });
        expect(document.activeElement).toHaveAttribute(
          "data-thread-id",
          threads[step - 1]?.threadId,
        );
      }
      expect(list.drawnRows().length).toBeLessThan(threads.length);
    } finally {
      list.done();
    }
  });

  it("a focused thread scrolled out of view keeps focus when it scrolls back", () => {
    const threads = manyThreads(400);
    const list = renderInViewport(threads);
    try {
      // Below the first nine rows, which stay mounted for Mod+1 to Mod+9.
      list.scrollTo(15 * (ROW + 2));
      const row = list.drawnRows().find((candidate) => candidate.dataset.threadId === "thread-15");
      if (row === undefined) throw new Error("thread-15 is not drawn");
      act(() => row.focus());
      list.scrollTo(200 * (ROW + 2));
      // The window has moved on: the rows around the focused one are gone.
      const drawnIds = list.drawnRows().map((drawn) => drawn.dataset.threadId);
      expect(drawnIds).not.toContain("thread-18");
      expect(drawnIds.length).toBeLessThan(40);
      expect(document.activeElement).toBe(row);
      list.scrollTo(15 * (ROW + 2));
      expect(row.isConnected).toBe(true);
      expect(document.activeElement).toBe(row);
    } finally {
      list.done();
    }
  });

  it("Mod+1 to Mod+9 still find the list's first nine threads after it is scrolled", () => {
    const threads = manyThreads(400).map((thread) => ({ ...thread, mode: "chat" as const }));
    const list = renderInViewport(threads);
    try {
      list.scrollTo(200 * (ROW + 2));
      expect(list.drawnRows().length).toBeLessThan(40);
      expect(readSidebarThreadOrder().slice(0, 9)).toEqual(
        threads.slice(0, 9).map(({ mode, threadId }) => ({ mode, threadId })),
      );
    } finally {
      list.done();
    }
  });
});

describe("Project conversations, Across Projects, Activity flow, and sidebar filter integration", () => {
  const codeProjAlpha = {
    id: "aaaaaaaa-1111-4111-8111-111111111111" as ProjectId,
    name: "Alpha",
    pinned: false,
    type: "code",
    lifecycle: "active",
  } as ProjectSummary;

  const workProjBeta = {
    id: "bbbbbbbb-2222-4222-8222-222222222222" as ProjectId,
    name: "Beta",
    pinned: false,
    type: "work",
    lifecycle: "active",
  } as ProjectSummary;

  const chatProjNotes = {
    id: "cccccccc-3333-4333-8333-333333333333" as ProjectId,
    name: "Notes",
    pinned: false,
    type: "chat",
    lifecycle: "active",
  } as ProjectSummary;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("places a read-only Project conversation shortcut first inside every eligible expanded Code and Work Project including empty ones without creating or running a thread", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const onOpenProjectConversation = vi.fn();
    const onProjectOpen = vi.fn();
    const onSelectThread = vi.fn();
    const onMain = { checkoutKind: "existing-worktree", label: "main" } as const;
    const onFeature = { checkoutKind: "managed-worktree", label: "feature/ui" } as const;

    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onOpenProjectConversation={onOpenProjectConversation}
        onProjectOpen={onProjectOpen}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjAlpha, workProjBeta, chatProjNotes]}
        threads={[
          {
            threadId: "coord-alpha",
            title: "Alpha coordinator",
            projectId: String(codeProjAlpha.id),
            coordinator: true,
            mode: "code",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
          {
            threadId: "thread-main",
            title: "Main task",
            projectId: String(codeProjAlpha.id),
            checkoutChip: onMain,
            mode: "code",
            updatedAt: "2026-08-14T11:00:00.000Z",
          },
          {
            threadId: "thread-feature",
            title: "Feature task",
            projectId: String(codeProjAlpha.id),
            checkoutChip: onFeature,
            mode: "code",
            updatedAt: "2026-08-14T10:00:00.000Z",
          },
          {
            threadId: "standalone-1",
            title: "Loose note",
            mode: "chat",
            updatedAt: "2026-08-14T09:00:00.000Z",
          },
        ]}
      />,
    );

    // Hard line: rendering never creates, mutates, or opens a thread.
    expect(onOpenProjectConversation).not.toHaveBeenCalled();
    expect(onProjectOpen).not.toHaveBeenCalled();
    expect(onSelectThread).not.toHaveBeenCalled();

    // No extra visible "Coordinators" sub-heading inside Projects.
    expect(screen.queryByText("Coordinators")).toBeNull();
    // Across Projects is completely hidden when empty.
    expect(screen.queryByText("Across Projects")).toBeNull();
    // No Project section is preserved for standalone threads.
    expect(screen.getByRole("region", { name: "No Project" })).toBeVisible();

    // Alpha (Code) has Project conversation shortcut FIRST, then named coordinator, then ordinary threads in checkout groups.
    const alphaRegion = screen.getByRole("region", { name: "Threads in Alpha" });
    const alphaRows = within(alphaRegion)
      .getAllByRole("button")
      .filter(
        (button) =>
          button.hasAttribute("data-project-conversation-shortcut") ||
          button.hasAttribute("data-thread-id"),
      );
    expect(alphaRows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Project conversation"),
      expect.stringContaining("Alpha coordinator"),
      expect.stringContaining("Main task"),
      expect.stringContaining("Feature task"),
    ]);
    // Ordinary thread count on Alpha is 3 (1 coordinator + 2 ordinary) — shortcut never inflates it!
    const alphaHeader = screen.getByRole("button", { name: /Collapse Alpha/ });
    expect(alphaHeader).toHaveTextContent("3");

    // Empty Work Project Beta STILL shows its Project conversation shortcut, with ordinary count 0.
    const betaRegion = screen.getByRole("region", { name: "Threads in Beta" });
    const betaShortcut = within(betaRegion).getByRole("button", {
      name: /Project conversation/,
    });
    expect(betaShortcut).toHaveAttribute(
      "data-project-conversation-shortcut",
      String(workProjBeta.id),
    );
    expect(screen.getByRole("button", { name: /Collapse Beta/ })).not.toHaveTextContent("1");

    // Chat Project Notes never receives a Project conversation shortcut.
    expect(screen.queryByRole("region", { name: "Threads in Notes" })).toBeNull();

    // Clicking the Work Project conversation shortcut opens the permanent conversation explicitly.
    await user.click(betaShortcut);
    expect(onOpenProjectConversation).toHaveBeenCalledTimes(1);
    expect(onOpenProjectConversation).toHaveBeenCalledWith(workProjBeta);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("shows multi-Project named coordinators once under Across Projects, preserves selection on scope changes, folds cross-Project workers with destination, and avoids duplicate collapsed totals", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const onSelectThread = vi.fn();

    const makeThreads = (multiScope: boolean): ReadonlyArray<ThreadNavigationItem> => [
      {
        threadId: "coord-release",
        title: "Release coordinator",
        projectId: String(codeProjAlpha.id),
        coordinator: true,
        coordinatorScopeProjectIds: multiScope
          ? [String(codeProjAlpha.id), String(workProjBeta.id), "revoked-project-id"]
          : [String(codeProjAlpha.id)],
        coordinatorScopeFolders: ["docs", "web"],
        hiddenWorkers: { working: 1, attention: 1 },
        mode: "code",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
      {
        threadId: "worker-beta",
        title: "Sync Beta site",
        projectId: String(workProjBeta.id),
        coordinatorThreadId: "coord-release",
        coordinatorTitle: "Release coordinator",
        activity: "working",
        mode: "code",
        updatedAt: "2026-08-14T11:30:00.000Z",
      },
      {
        threadId: "alpha-perm-conv",
        title: "Alpha",
        projectId: String(codeProjAlpha.id),
        coordinator: true,
        projectConversation: true,
        projectConversationUsed: true,
        hiddenWorkers: { working: 1, attention: 0 },
        mode: "code",
        updatedAt: "2026-08-14T11:00:00.000Z",
      },
      {
        threadId: "alpha-ordinary-working",
        title: "Fix compiler warning",
        projectId: String(codeProjAlpha.id),
        activity: "working",
        mode: "code",
        updatedAt: "2026-08-14T10:00:00.000Z",
      },
    ];

    const { rerender } = render(
      <ProjectSidebarSection
        activeThreadId="code:coord-release"
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenProjectWorkers={new Map([[String(codeProjAlpha.id), { working: 1, attention: 0 }]])}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjAlpha, workProjBeta]}
        threads={makeThreads(false)}
      />,
    );

    // Single-Project coordinator with multiple folders stays inside Alpha; Across Projects is hidden.
    expect(screen.queryByText("Across Projects")).toBeNull();
    const alphaRegion = screen.getByRole("region", { name: "Threads in Alpha" });
    expect(
      within(alphaRegion).getByRole("button", { name: /^Release coordinator/ }),
    ).toHaveAttribute("aria-current", "page");
    // Cross-Project worker is folded under its visible owner inside Alpha with Beta destination shown once!
    const foldedWorker = within(alphaRegion).getByRole("button", { name: /^Sync Beta site/ });
    expect(foldedWorker).toHaveAccessibleName(/Beta/);
    expect(screen.getAllByRole("button", { name: /^Sync Beta site/ })).toHaveLength(1);

    // Expanding scope to span Alpha + Beta moves the coordinator into Across Projects while preserving selection.
    rerender(
      <ProjectSidebarSection
        activeThreadId="code:coord-release"
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenProjectWorkers={new Map([[String(codeProjAlpha.id), { working: 1, attention: 0 }]])}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjAlpha, workProjBeta]}
        threads={makeThreads(true)}
      />,
    );

    expect(screen.getByText("Across Projects")).toBeVisible();
    const acrossGroup = screen.getByRole("group", { name: "Across Projects" });
    const acrossCoord = within(acrossGroup).getByRole("button", { name: /^Release coordinator/ });
    expect(acrossCoord).toHaveAttribute("aria-current", "page");
    // Compact scope names Alpha and Beta (+2 folders) and never leaks revoked-project-id.
    expect(acrossCoord).toHaveAccessibleName(/Alpha, Beta/);
    expect(acrossCoord.textContent).not.toContain("revoked-project-id");
    // Coordinator appears once in Across Projects and not again inside Alpha.
    expect(screen.getAllByRole("button", { name: /^Release coordinator/ })).toHaveLength(1);
    // Worker is folded under its Across Projects owner with Beta destination, and count does not double-count listed worker.
    expect(
      within(acrossGroup).getByRole("button", { name: /^Sync Beta site/ }),
    ).toHaveAccessibleName(/Beta/);
    expect(
      within(acrossGroup).getByRole("img", { name: "Release coordinator: 1 needs you, 1 working" }),
    ).toBeVisible();

    // Collapsing Alpha rolls up its 1 working ordinary thread + 1 hidden worker of its permanent conversation into ONE "Working (2 threads)" mark (no duplicate totals!).
    await user.click(screen.getByRole("button", { name: /Collapse Alpha/ }));
    expect(screen.getByRole("img", { name: "Alpha: Working (2 threads)" })).toBeVisible();
    expect(screen.getAllByRole("img", { name: /Alpha: Working/ })).toHaveLength(1);
  });

  it("shows used Project conversations by activity with independent pinning, keeps untouched Projects out, keeps Needs you reachable for hidden workers, and separates Working agents", async () => {
    const user = userEvent.setup();
    const onPinThread = vi.fn();
    const onSelectThread = vi.fn();

    const makeThreads = (pinnedConversation: boolean): ReadonlyArray<ThreadNavigationItem> => [
      {
        threadId: "untouched-beta-conv",
        title: "Beta",
        projectId: String(workProjBeta.id),
        coordinator: true,
        projectConversation: true,
        projectConversationUsed: false,
        mode: "work",
        updatedAt: "2026-08-14T08:00:00.000Z",
      },
      {
        threadId: "used-alpha-conv",
        title: "Alpha",
        projectId: String(codeProjAlpha.id),
        coordinator: true,
        projectConversation: true,
        projectConversationUsed: true,
        pinned: pinnedConversation,
        mode: "code",
        updatedAt: "2026-08-14T11:00:00.000Z",
      },
      {
        threadId: "named-coord",
        title: "Ship 2.0",
        projectId: String(codeProjAlpha.id),
        coordinator: true,
        coordinatorScopeProjectIds: [String(codeProjAlpha.id), String(workProjBeta.id)],
        workerCounts: { working: 1, attention: 1 },
        hiddenWorkers: { working: 1, attention: 1 },
        mode: "code",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
      {
        threadId: "ordinary-subagents",
        title: "Profile startup",
        projectId: String(codeProjAlpha.id),
        runningSubagentCount: 2,
        unread: true,
        mode: "code",
        updatedAt: "2026-08-14T10:30:00.000Z",
      },
    ];

    const hiddenAskWorker: ThreadNavigationItem = {
      threadId: "hidden-worker-ask",
      title: "Approve DB migration",
      projectId: String(workProjBeta.id),
      activity: "attention",
      awaitingKind: "approval",
      coordinatorThreadId: "named-coord",
      coordinatorTitle: "Ship 2.0",
      mode: "code",
      updatedAt: "2026-08-14T11:45:00.000Z",
    };

    const { rerender } = render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenAttentionWorkers={[hiddenAskWorker]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjAlpha, workProjBeta]}
        statusHeadings
        threadActions={{ onPinThread }}
        threads={makeThreads(false)}
      />,
    );

    // Activity is the default arrangement.
    // Untouched Beta Project conversation never populates Activity.
    const convButtons = screen.getAllByRole("button", { name: /Project conversation/ });
    expect(convButtons).toHaveLength(1);
    expect(convButtons[0]).toHaveAccessibleName(/Alpha/);

    // Named coordinator sits in Pinned with compact scope and worker count summary (no duplicate inline approval button).
    const pinnedGroup = screen.getByRole("region", { name: /Pinned/ });
    const coordRow = within(pinnedGroup).getByRole("button", { name: /Ship 2\.0/ });
    expect(coordRow).toHaveAccessibleName(/Alpha, Beta/);
    expect(
      within(pinnedGroup).getByRole("img", { name: "Ship 2.0: 1 needs you, 1 working" }),
    ).toBeVisible();
    expect(within(pinnedGroup).queryByRole("button", { name: "Allow once" })).toBeNull();

    // Hidden worker needing a decision is reachable once under Needs you with destination Project and coordinator context.
    const needsYouGroup = screen.getByRole("region", { name: /Needs you/ });
    const askRow = within(needsYouGroup).getByRole("button", { name: /Approve DB migration/ });
    expect(askRow).toHaveAccessibleName(/Beta/);
    expect(askRow).toHaveAccessibleName(/Coordinator: Ship 2\.0/);
    expect(screen.getAllByRole("button", { name: /Approve DB migration/ })).toHaveLength(1);

    // Ordinary thread with Working agents (runningSubagentCount) stays in Finished independently of worker listing.
    const finishedGroup = screen.getByRole("region", { name: /Finished/ });
    expect(
      within(finishedGroup).getByRole("button", { name: /Profile startup.*2 working agents/i }),
    ).toBeVisible();

    // Used Project conversation is in Earlier when unpinned, and moves to Pinned when pinned in Activity.
    const earlierGroup = screen.getByRole("region", { name: /Earlier/ });
    expect(
      within(earlierGroup).getByRole("button", { name: /Project conversation, Alpha/ }),
    ).toBeVisible();

    rerender(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenAttentionWorkers={[]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={onSelectThread}
        projects={[codeProjAlpha, workProjBeta]}
        statusHeadings
        threadActions={{ onPinThread }}
        threads={makeThreads(true)}
      />,
    );

    const pinnedAfter = screen.getByRole("region", { name: /Pinned/ });
    expect(
      within(pinnedAfter).getByRole("button", { name: /Project conversation, Alpha/ }),
    ).toBeVisible();
    // Resolving the hidden worker's decision clears it from Needs you.
    expect(screen.queryByRole("region", { name: /Needs you/ })).toBeNull();
    // Clicking the conversation row opens the same thread.
    await user.click(
      within(pinnedAfter).getByRole("button", { name: /Project conversation, Alpha/ }),
    );
    expect(onSelectThread).toHaveBeenCalledWith("used-alpha-conv", "code");
  });

  it("says the list is empty, or all snoozed, when the only other threads are untouched Project conversations", () => {
    window.localStorage.clear();
    const untouched: ThreadNavigationItem = {
      threadId: "untouched-alpha-conv",
      title: "Alpha",
      projectId: String(codeProjAlpha.id),
      coordinator: true,
      projectConversation: true,
      projectConversationUsed: false,
      mode: "code",
      updatedAt: "2026-08-14T08:00:00.000Z",
    };
    const renderActivity = (threads: ReadonlyArray<ThreadNavigationItem>) =>
      render(
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[codeProjAlpha]}
          threads={threads}
        />,
      );

    const first = renderActivity([untouched]);
    expect(screen.getByText("No threads yet")).toBeVisible();
    first.unmount();

    renderActivity([
      untouched,
      {
        threadId: "later",
        title: "Later",
        projectId: String(codeProjAlpha.id),
        shelf: "snoozed",
        wakeLabel: "1d",
        mode: "code",
      },
    ]);
    expect(screen.getByText("All threads are snoozed")).toBeVisible();
  });

  it("handles visible -> hidden -> restored filter transitions across Projects and Activity, preserves Activity pins, and explains conflicting Only coordinators filters", async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    const pinnedConv: ThreadNavigationItem = {
      threadId: "used-alpha-conv",
      title: "Alpha",
      projectId: String(codeProjAlpha.id),
      coordinator: true,
      projectConversation: true,
      projectConversationUsed: true,
      pinned: true,
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };

    const renderWithVisibility = (
      arrangement: "projects" | "status",
      showProjectConversations: boolean,
      showNamedCoordinators: boolean,
      onlyCoordinators: boolean,
      threads: ReadonlyArray<ThreadNavigationItem>,
    ) => {
      if (arrangement === "projects") chooseProjectTree(["code"]);
      else window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "on");
      return (
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          coordinatorFilter={{
            active: onlyCoordinators,
            onChange: vi.fn(),
            showProjectConversations,
            onShowProjectConversationsChange: vi.fn(),
            showNamedCoordinators,
            onShowNamedCoordinatorsChange: vi.fn(),
            onReset,
          }}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[codeProjAlpha]}
          statusHeadings
          threads={threads}
        />
      );
    };

    // Visible -> Hidden -> Restored in Projects (shortcut hides and restores cleanly).
    const first = render(renderWithVisibility("projects", true, true, false, []));
    expect(screen.getByRole("button", { name: /Project conversation/ })).toBeVisible();

    first.rerender(renderWithVisibility("projects", false, true, false, []));
    expect(screen.queryByRole("button", { name: /Project conversation/ })).toBeNull();

    first.rerender(renderWithVisibility("projects", true, true, false, []));
    expect(screen.getByRole("button", { name: /Project conversation/ })).toBeVisible();
    first.unmount();

    // Conflict state: Only coordinators on while both parent toggles off explains conflict + Clear filters.
    const activity = render(renderWithVisibility("status", false, false, true, []));
    expect(screen.getByRole("status")).toHaveTextContent(
      /Only coordinators is on while Project conversations and Named coordinators are hidden/i,
    );
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onReset).toHaveBeenCalledTimes(1);

    // Saved Activity pin on a Project conversation survives being filtered out and restored.
    activity.rerender(renderWithVisibility("status", false, true, false, []));
    expect(screen.queryByRole("button", { name: /Project conversation/ })).toBeNull();
    activity.rerender(renderWithVisibility("status", true, true, false, [pinnedConv]));
    const pinnedGroup = screen.getByRole("region", { name: /Pinned/ });
    expect(
      within(pinnedGroup).getByRole("button", { name: /Project conversation, Alpha/ }),
    ).toBeVisible();
  });

  it("supports keyboard traversal across Across Projects, Project headers, Project conversation shortcuts, and threads, and activates shortcuts with Enter", async () => {
    chooseProjectTree(["code"]);
    const user = userEvent.setup();
    const onOpenProjectConversation = vi.fn();

    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onOpenProjectConversation={onOpenProjectConversation}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha, workProjBeta]}
        threads={[
          {
            threadId: "coord-multi",
            title: "Cross-repo plan",
            projectId: String(codeProjAlpha.id),
            coordinator: true,
            coordinatorScopeProjectIds: [String(codeProjAlpha.id), String(workProjBeta.id)],
            mode: "code",
            updatedAt: "2026-08-14T12:00:00.000Z",
          },
          {
            threadId: "ordinary-alpha",
            title: "Fix lint",
            projectId: String(codeProjAlpha.id),
            mode: "code",
            updatedAt: "2026-08-14T11:00:00.000Z",
          },
        ]}
      />,
    );

    const acrossHeader = screen.getByRole("button", { name: /^Across Projects/ });
    acrossHeader.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("data-thread-id", "coord-multi");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAccessibleName(/Collapse Alpha/);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute(
      "data-project-conversation-shortcut",
      String(codeProjAlpha.id),
    );
    await user.keyboard("{Enter}");
    expect(onOpenProjectConversation).toHaveBeenCalledWith(codeProjAlpha);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("data-thread-id", "ordinary-alpha");
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(acrossHeader);
  });

  it("enforces flat neutral selected rows without left accent stripes and separate focus-visible outlines across light and dark themes", () => {
    const shellCss = readFileSync(resolve(import.meta.dirname, "../styles/shell.css"), "utf8");
    const octantCss = readFileSync(resolve(import.meta.dirname, "../styles/octant.css"), "utf8");
    const bridgeCss = readFileSync(
      resolve(import.meta.dirname, "../styles/octant-bridge.css"),
      "utf8",
    );

    // Selected sidebar thread row uses flat neutral wash with no left accent stripe or callout border.
    const selectedRuleMatch = shellCss.match(
      /\.sidebar-navigation__thread\[aria-current="page"\]\s*\{([^}]+)\}/,
    );
    expect(selectedRuleMatch?.[1]).toContain("background: var(--oct-wash-selected);");
    expect(selectedRuleMatch?.[1]).not.toMatch(/border-left|border-inline-start|oct-accent/);

    // Keyboard focus uses a separate visible outline token independent of selection fill.
    expect(octantCss).toContain("outline: 2px solid var(--oct-focus-edge);");
    // Role marks remain visible even when thread provider icons are hidden.
    expect(octantCss).toMatch(
      /\.shell\[data-thread-provider-icons="false"\]\s+\.sidebar-navigation__thread-provider:not\(\[data-role-mark="true"\]\)/,
    );
    // Neutral selection wash and focus edge tokens derive from foreground/ink tokens for light & dark themes.
    expect(bridgeCss).toContain("--oct-wash-selected:");
    expect(bridgeCss).toContain("--oct-focus-edge:");
  });

  it("says one pending decision once when a folded heading holds both the owner and its hidden worker's own row", () => {
    render(
      <ProjectStatusMarks
        projectName="Alpha"
        threads={[
          {
            threadId: "named-coord",
            title: "Ship 2.0",
            projectId: String(codeProjAlpha.id),
            coordinator: true,
            hiddenWorkers: { working: 0, attention: 1 },
            mode: "code",
          },
          {
            threadId: "hidden-worker-ask",
            title: "Approve DB migration",
            projectId: String(codeProjAlpha.id),
            activity: "attention",
            awaitingKind: "approval",
            coordinatorThreadId: "named-coord",
            hiddenWorkerOwnerProjectId: null,
            mode: "code",
          },
        ]}
      />,
    );
    const marks = screen.getAllByRole("img");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveAccessibleName("Alpha: Needs you");
  });

  it("does not double-count a resurfaced attention worker when Project conversations are hidden and Show workers is off", async () => {
    chooseProjectTree(["code"]);
    const user = userEvent.setup();
    const awaitingWorker: ThreadNavigationItem = {
      threadId: "worker-approval-1",
      title: "Approve schema push",
      projectId: String(codeProjAlpha.id),
      activity: "attention",
      awaitingKind: "approval",
      coordinatorThreadId: "alpha-perm-conv",
      coordinatorTitle: "Project conversation",
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };

    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showProjectConversations: false,
          showNamedCoordinators: true,
        }}
        hiddenAttentionWorkers={[awaitingWorker]}
        hiddenProjectWorkers={new Map([[String(codeProjAlpha.id), { working: 1, attention: 1 }]])}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha]}
        threads={[]}
      />,
    );

    // Resurfaced attention worker is visible under Alpha; the Project row only
    // reports the 1 still-hidden working worker (no duplicate needs-you badge).
    const alphaRegion = screen.getByRole("region", { name: "Threads in Alpha" });
    expect(within(alphaRegion).getByRole("button", { name: /Approve schema push/ })).toBeVisible();
    expect(screen.getByRole("img", { name: "Alpha: 1 working" })).toBeVisible();
    expect(screen.queryByRole("img", { name: /1 needs you/ })).toBeNull();

    // Collapsing Alpha counts 1 Needs you (NOT 2!) plus 1 Working.
    await user.click(screen.getByRole("button", { name: /Collapse Alpha/ }));
    expect(screen.getByRole("img", { name: "Alpha: Needs you" })).toBeVisible();
    expect(screen.queryByRole("img", { name: /Needs you \(2 threads\)/ })).toBeNull();
    expect(screen.getByRole("img", { name: "Alpha: Working" })).toBeVisible();
  });

  it("keeps an Alpha/Beta coordinator and its pending Beta worker visible inside a Beta-only saved view", () => {
    chooseProjectTree(["code"]);
    window.localStorage.setItem(
      "octant.thread.checkout.project-views.v1",
      JSON.stringify({
        activeViewId: "view-beta",
        views: [
          {
            id: "view-beta",
            name: "Beta only",
            projectIds: [String(workProjBeta.id)],
            icon: "folder",
            color: "neutral",
          },
        ],
      }),
    );

    const coordinator: ThreadNavigationItem = {
      threadId: "coord-alpha-beta",
      title: "Cross-project release",
      projectId: String(codeProjAlpha.id),
      coordinator: true,
      coordinatorScopeProjectIds: [String(codeProjAlpha.id), String(workProjBeta.id)],
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };
    const pendingBetaWorker: ThreadNavigationItem = {
      threadId: "worker-beta-pending",
      title: "Approve Beta deploy",
      projectId: String(workProjBeta.id),
      coordinatorThreadId: "coord-alpha-beta",
      coordinatorTitle: "Cross-project release",
      activity: "attention",
      awaitingKind: "approval",
      mode: "code",
      updatedAt: "2026-08-14T11:30:00.000Z",
    };

    const view = render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="code"
        projects={[codeProjAlpha, workProjBeta]}
        threads={[coordinator, pendingBetaWorker]}
      />,
    );

    // Projects view: Alpha is filtered out by the Beta-only view, while the
    // multi-Project coordinator stays legible in Across Projects with Alpha, Beta
    // scope and its pending Beta worker stays visible with Beta destination.
    expect(screen.queryByRole("button", { name: /Collapse Alpha/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Collapse Beta/ })).toBeVisible();
    const acrossGroup = screen.getByRole("group", { name: "Across Projects" });
    const coordRow = within(acrossGroup).getByRole("button", { name: /^Cross-project release/ });
    expect(coordRow).toHaveAccessibleName(/Alpha, Beta/);
    const workerRow = within(acrossGroup).getByRole("button", { name: /^Approve Beta deploy/ });
    expect(workerRow).toHaveAccessibleName(/Beta/);

    // When Named coordinators are hidden and Show workers is off, the pending
    // Beta worker resurfaces directly under Beta rather than disappearing.
    view.rerender(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showProjectConversations: true,
          showNamedCoordinators: false,
        }}
        hiddenAttentionWorkers={[pendingBetaWorker]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="code"
        projects={[codeProjAlpha, workProjBeta]}
        threads={[]}
      />,
    );
    const betaRegion = screen.getByRole("region", { name: "Threads in Beta" });
    expect(within(betaRegion).getByRole("button", { name: /^Approve Beta deploy/ })).toBeVisible();
    view.unmount();

    // Activity view inside the same Beta-only saved view keeps both the coordinator's
    // authorized Alpha, Beta scope and the pending Beta worker under Needs you.
    window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "status");
    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenAttentionWorkers={[pendingBetaWorker]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="code"
        projects={[codeProjAlpha, workProjBeta]}
        statusHeadings
        threads={[coordinator]}
      />,
    );
    const pinnedGroup = screen.getByRole("region", { name: /Pinned/ });
    expect(
      within(pinnedGroup).getByRole("button", { name: /Cross-project release.*Alpha, Beta/ }),
    ).toBeVisible();
    const needsYouGroup = screen.getByRole("region", { name: /Needs you/ });
    expect(
      within(needsYouGroup).getByRole("button", { name: /Approve Beta deploy.*Beta/ }),
    ).toBeVisible();
  });

  it("fails closed on empty authorized catalogs without leaking unauthorized scope labels or Project-bound worker titles into No Project", () => {
    chooseProjectTree(["code"]);
    const multiCoord: ThreadNavigationItem = {
      threadId: "coord-unauthorized",
      title: "Release",
      coordinator: true,
      coordinatorScopeProjectIds: ["secret-proj-1", "secret-proj-2"],
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };
    const unknownProjectAttentionWorker: ThreadNavigationItem = {
      threadId: "worker-secret-proj",
      title: "Confidential payroll migration",
      projectId: "secret-proj-1",
      coordinatorThreadId: "coord-unauthorized",
      coordinatorTitle: "Release",
      activity: "attention",
      awaitingKind: "approval",
      mode: "code",
      updatedAt: "2026-08-14T11:30:00.000Z",
    };
    const standaloneThread: ThreadNavigationItem = {
      threadId: "standalone-chat",
      title: "Personal scratchpad",
      mode: "chat",
      updatedAt: "2026-08-14T11:00:00.000Z",
    };

    const first = render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenAttentionWorkers={[unknownProjectAttentionWorker]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[]}
        threads={[multiCoord, standaloneThread]}
      />,
    );

    // Multi-Project coordinator must NOT enter Across Projects or render "2 Projects".
    expect(screen.queryByText("Across Projects")).toBeNull();
    expect(screen.queryByText(/2 Projects/)).toBeNull();
    const releaseRow = screen.getByRole("button", { name: /^Release/ });
    expect(releaseRow.textContent).not.toContain("2 Projects");
    // Inaccessible Project-bound attention worker must NOT leak into No Project.
    expect(screen.queryByText(/Confidential payroll migration/)).toBeNull();
    // Legitimate standalone unbound thread still appears under No Project.
    const noProject = screen.getByRole("region", { name: "No Project" });
    expect(within(noProject).getByRole("button", { name: /^Personal scratchpad/ })).toBeVisible();
    first.unmount();

    // Activity view also fails closed when authorized catalog is empty.
    window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "status");
    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        hiddenAttentionWorkers={[unknownProjectAttentionWorker]}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[]}
        statusHeadings
        threads={[multiCoord, standaloneThread]}
      />,
    );
    expect(screen.queryByText(/2 Projects/)).toBeNull();
    expect(screen.queryByText(/Confidential payroll migration/)).toBeNull();
    expect(screen.getByRole("button", { name: /Personal scratchpad.*No Project/ })).toBeVisible();
  });

  it("preserves keyboard focus when a focused coordinator relocates into and back out of Across Projects", () => {
    chooseProjectTree(["code"]);
    const makeCoordinator = (multiScope: boolean): ReadonlyArray<ThreadNavigationItem> => [
      {
        threadId: "coord-focus",
        title: "Release coordinator",
        projectId: String(codeProjAlpha.id),
        coordinator: true,
        coordinatorScopeProjectIds: multiScope
          ? [String(codeProjAlpha.id), String(workProjBeta.id)]
          : [String(codeProjAlpha.id)],
        mode: "code",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
    ];

    const { rerender } = render(
      <ProjectSidebarSection
        activeThreadId="code:coord-focus"
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha, workProjBeta]}
        threads={makeCoordinator(false)}
      />,
    );

    const alphaRegion = screen.getByRole("region", { name: "Threads in Alpha" });
    const initialRow = alphaRegion.querySelector<HTMLButtonElement>(
      'button[data-thread-id="coord-focus"]',
    );
    expect(initialRow).not.toBeNull();
    initialRow!.focus();
    expect(document.activeElement).toBe(initialRow);

    // Expanding scope relocates the coordinator into Across Projects without dropping focus to body.
    rerender(
      <ProjectSidebarSection
        activeThreadId="code:coord-focus"
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha, workProjBeta]}
        threads={makeCoordinator(true)}
      />,
    );

    const acrossGroup = screen.getByRole("group", { name: "Across Projects" });
    const relocatedToAcross = acrossGroup.querySelector<HTMLButtonElement>(
      'button[data-thread-id="coord-focus"]',
    );
    expect(relocatedToAcross).not.toBeNull();
    expect(relocatedToAcross).toHaveAttribute("aria-current", "page");
    expect(document.activeElement).toBe(relocatedToAcross);
    expect(document.activeElement).not.toBe(document.body);

    // Shrinking scope relocates the coordinator back into Alpha while preserving focus.
    rerender(
      <ProjectSidebarSection
        activeThreadId="code:coord-focus"
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha, workProjBeta]}
        threads={makeCoordinator(false)}
      />,
    );

    const returnedAlpha = screen.getByRole("region", { name: "Threads in Alpha" });
    const relocatedBack = returnedAlpha.querySelector<HTMLButtonElement>(
      'button[data-thread-id="coord-focus"]',
    );
    expect(relocatedBack).not.toBeNull();
    expect(relocatedBack).toHaveAttribute("aria-current", "page");
    expect(document.activeElement).toBe(relocatedBack);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("ignores pointer dragging on synthetic unbound Project conversation shortcuts while keeping real threads draggable", () => {
    chooseProjectTree(["code"]);
    const drag: SidebarThreadDragTargets = {
      beginThreadDrag: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      consumeThreadClickSuppression: vi.fn(() => false),
      draggingRow: null,
      offerFiles: vi.fn(),
    };
    const file = new File(["notes"], "notes.md", { type: "text/markdown" });
    const dataTransfer = { types: ["Files"], files: [file], dropEffect: "none" };

    render(
      <SidebarThreadDragContext.Provider value={drag}>
        <ProjectSidebarSection
          activityMode="code"
          archivedProjects={[]}
          availabilityByProject={new Map()}
          onArchive={vi.fn()}
          onMove={vi.fn()}
          onOpenProjectConversation={vi.fn()}
          onProjectOpen={vi.fn()}
          onReorder={vi.fn()}
          onRestore={vi.fn()}
          onSelectThread={vi.fn()}
          projects={[codeProjAlpha]}
          threads={[
            {
              threadId: "ordinary-alpha",
              title: "Fix sidebar drag",
              projectId: String(codeProjAlpha.id),
              mode: "code",
              updatedAt: "2026-08-14T11:00:00.000Z",
            },
          ]}
        />
      </SidebarThreadDragContext.Provider>,
    );

    const shortcut = screen.getByRole("button", { name: /Project conversation/ });
    expect(shortcut).toHaveAttribute(
      "data-project-conversation-shortcut",
      String(codeProjAlpha.id),
    );
    fireEvent.pointerDown(shortcut, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(shortcut, { pointerId: 1, clientX: 40, clientY: 40 });
    fireEvent.pointerUp(shortcut, { pointerId: 1 });
    fireEvent.dragOver(shortcut, { dataTransfer });
    fireEvent.drop(shortcut, { dataTransfer });
    expect(drag.beginThreadDrag).not.toHaveBeenCalled();
    expect(drag.onPointerMove).not.toHaveBeenCalled();
    expect(drag.onPointerUp).not.toHaveBeenCalled();
    expect(drag.offerFiles).not.toHaveBeenCalled();

    // Real thread row in the same Project still starts a pointer drag.
    const realRow = screen.getByRole("button", { name: /Fix sidebar drag/ });
    fireEvent.pointerDown(realRow, { button: 0, pointerId: 2 });
    expect(drag.beginThreadDrag).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ threadId: "ordinary-alpha", mode: "code" }),
    );
  });

  it("keeps listed and pending-approval scratch workers in No Project through the real sidebarProjects + sidebarThreads pipeline while still excluding unauthorized Project-bound workers", () => {
    chooseProjectTree(["all", "code"]);
    const scratchProject = {
      ...codeProjAlpha,
      id: "00000000-0000-4000-8000-0000000000f9" as ProjectId,
      name: "scratch-experiment",
      origin: "scratch",
    } as ProjectSummary;
    const allProjects: ReadonlyArray<ProjectSummary> = [codeProjAlpha, scratchProject];
    const projects = sidebarProjects(allProjects, ["chat", "work", "code"]);
    // Scratch Projects stay hidden from the visible Project tree while their IDs are preserved.
    expect(projects.active.map((project) => project.id)).toEqual([codeProjAlpha.id]);
    expect(projects.authorizedScratchProjectIds).toEqual(new Set([String(scratchProject.id)]));

    const listedScratchWorker: ThreadNavigationItem = {
      threadId: "scratch-worker-listed",
      title: "Scratch prototype pass",
      projectId: String(scratchProject.id),
      coordinatorThreadId: "scratch-coord",
      coordinatorTitle: "Scratch coordinator",
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };
    const pendingScratchWorker: ThreadNavigationItem = {
      threadId: "scratch-worker-pending",
      title: "Approve scratch command",
      projectId: String(scratchProject.id),
      coordinatorThreadId: "scratch-coord",
      coordinatorTitle: "Scratch coordinator",
      activity: "attention",
      awaitingKind: "approval",
      mode: "code",
      updatedAt: "2026-08-14T11:45:00.000Z",
    };
    const unknownListedWorker: ThreadNavigationItem = {
      threadId: "unauthorized-worker-listed",
      title: "Secret listed worker",
      projectId: "00000000-0000-4000-8000-000000000999",
      coordinatorThreadId: "unauthorized-coord",
      mode: "code",
      updatedAt: "2026-08-14T11:30:00.000Z",
    };
    const unknownPendingWorker: ThreadNavigationItem = {
      threadId: "unauthorized-worker-pending",
      title: "Secret approval worker",
      projectId: "00000000-0000-4000-8000-000000000999",
      coordinatorThreadId: "unauthorized-coord",
      activity: "attention",
      awaitingKind: "approval",
      mode: "code",
      updatedAt: "2026-08-14T11:20:00.000Z",
    };

    const rows = sidebarThreads({
      readyModes: ["chat", "work", "code"],
      allProjects,
      coordinators: false,
      coordinatorVisibility: { projectConversations: true, namedCoordinators: false },
      server: { projects: [], folderProjects: [], allProjects: [], catalog: "ready" },
      navigation: {
        markedFolderlessThreadNavigation: [],
        folderProjectThreads: [],
        folderSidebarThreads: [],
        checkoutSidebarThreads: [listedScratchWorker, unknownListedWorker],
        hiddenAttentionWorkers: [pendingScratchWorker, unknownPendingWorker],
        withProviderMark: (row) => row,
      },
    });

    const first = render(
      <ProjectSidebarSection
        activityMode="all"
        archivedProjects={projects.archived}
        authorizedScratchProjectIds={projects.authorizedScratchProjectIds}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showProjectConversations: true,
          showNamedCoordinators: false,
        }}
        hiddenAttentionWorkers={rows.hiddenAttentionWorkers}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="all"
        projects={projects.active}
        threads={rows.local}
        unfiledLabel="No Project"
      />,
    );

    // Scratch Project never renders as a Project folder row.
    expect(screen.queryByRole("button", { name: /Collapse scratch-experiment/ })).toBeNull();
    // Both listed and pending-approval scratch workers appear under No Project.
    const noProject = screen.getByRole("region", { name: "No Project" });
    expect(
      within(noProject).getByRole("button", { name: /^Scratch prototype pass/ }),
    ).toBeVisible();
    expect(
      within(noProject).getByRole("button", { name: /^Approve scratch command/ }),
    ).toBeVisible();
    // Unknown unauthorized Project-bound workers stay strictly excluded.
    expect(screen.queryByText(/Secret listed worker/)).toBeNull();
    expect(screen.queryByText(/Secret approval worker/)).toBeNull();
    first.unmount();

    // Activity view preserves both scratch workers under No Project while excluding unauthorized workers.
    window.localStorage.setItem("octant.sidebar.activity-view.v1.all", "status");
    render(
      <ProjectSidebarSection
        activityMode="all"
        archivedProjects={projects.archived}
        authorizedScratchProjectIds={projects.authorizedScratchProjectIds}
        availabilityByProject={new Map()}
        coordinatorFilter={{
          active: false,
          onChange: vi.fn(),
          showProjectConversations: true,
          showNamedCoordinators: false,
        }}
        hiddenAttentionWorkers={rows.hiddenAttentionWorkers}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projectViewsEnabled
        projectViewsMode="all"
        projects={projects.active}
        statusHeadings
        threads={rows.local}
        unfiledLabel="No Project"
      />,
    );
    const needsYou = screen.getByRole("region", { name: /Needs you/ });
    expect(
      within(needsYou).getByRole("button", { name: /Approve scratch command.*No Project/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Scratch prototype pass.*No Project/ }),
    ).toBeVisible();
    expect(screen.queryByText(/Secret listed worker/)).toBeNull();
    expect(screen.queryByText(/Secret approval worker/)).toBeNull();
  });

  it("hides a Work worker owned by a Code coordinator through buildFolderThreadNavigation -> sidebarThreadsWithWorkers -> ProjectSidebarSection when Work worker listing is off", () => {
    chooseProjectTree(["all", "code", "work"]);
    const codeCoordId = decodeThreadId("00000000-0000-4000-8000-000000000511");
    const workWorkerId = decodeThreadId("00000000-0000-4000-8000-000000000512");
    const workWorker = decodeThreadWithFolderGrant({
      id: workWorkerId,
      projectId: workProjBeta.id,
      title: "Draft Beta launch notes",
      lifecycle: "active",
      providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
      modelId: "model-one",
      coordinatorThreadId: codeCoordId,
      coordinatorMode: "code",
      version: 1,
      createdAt: "2026-08-14T11:00:00.000Z",
      updatedAt: "2026-08-14T11:30:00.000Z",
    });

    const folderNav = buildFolderThreadNavigation(
      [workWorker],
      [{ threadId: workWorkerId, executing: true }],
    );
    expect(folderNav[0]).toMatchObject({
      threadId: String(workWorkerId),
      coordinatorThreadId: String(codeCoordId),
      coordinatorMode: "code",
      activity: "working",
    });

    const codeCoordinator: ThreadNavigationItem = {
      threadId: String(codeCoordId),
      title: "Alpha release lead",
      projectId: String(codeProjAlpha.id),
      coordinator: true,
      mode: "code",
      updatedAt: "2026-08-14T12:00:00.000Z",
    };
    const combined = sidebarThreadsWithWorkers(
      [codeCoordinator, ...folderNav.map((row) => ({ ...row, mode: "work" as const }))],
      { coordinatorWorkerListing: { sidebar: false, board: false } },
    );

    expect(combined.threads.map((row) => `${row.mode}:${row.threadId}`)).toEqual([
      `code:${String(codeCoordId)}`,
    ]);
    expect(combined.threads[0]?.hiddenWorkers).toEqual({ working: 1, attention: 0 });

    render(
      <ProjectSidebarSection
        activityMode="all"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[codeProjAlpha, workProjBeta]}
        threads={combined.threads}
      />,
    );

    expect(screen.queryByRole("button", { name: /Draft Beta launch notes/ })).toBeNull();
    const alphaRegion = screen.getByRole("region", { name: "Threads in Alpha" });
    expect(within(alphaRegion).getByRole("button", { name: /^Alpha release lead/ })).toBeVisible();
    expect(
      within(alphaRegion).getByRole("img", { name: "Alpha release lead: 1 working" }),
    ).toBeVisible();
  });
});

describe("activity row memoization", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const makeStableProps = () => ({
    archivedProjects: [] as ReadonlyArray<ProjectSummary>,
    availabilityByProject: new Map(),
    onArchive: vi.fn(),
    onMove: vi.fn(),
    onProjectOpen: vi.fn(),
    onReorder: vi.fn(),
    onRestore: vi.fn(),
    onSelectThread: vi.fn(),
    projects: [memoryProjectA] as ReadonlyArray<ProjectSummary>,
  });

  it("updates a memoized activity row when only its fork parent is renamed", async () => {
    const user = userEvent.setup();
    const stable = makeStableProps();
    const threadActions = { byMode: { chat: {}, work: {}, code: { onCompleteThread: vi.fn() } } };
    const threads = (parentTitle: string): ReadonlyArray<ThreadNavigationItem> => [
      {
        mode: "code",
        projectId: String(memoryProjectA.id),
        threadId: "parent-thread",
        title: parentTitle,
        updatedAt: "2026-08-14T11:00:00.000Z",
      },
      {
        mode: "code",
        projectId: String(memoryProjectA.id),
        threadId: "child-thread",
        title: "Follow-up branch",
        lineageParentThreadId: "parent-thread",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
    ];

    const view = render(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        threadActions={threadActions}
        threads={threads("Original parent")}
      />,
    );

    view.rerender(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        threadActions={threadActions}
        threads={threads("Renamed parent")}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Follow-up branch/ }));
    expect(await screen.findByText("Forked from Renamed parent")).toBeVisible();
  });

  it("updates a memoized activity row when only its action callback changes", async () => {
    const user = userEvent.setup();
    const stable = makeStableProps();
    const firstComplete = vi.fn();
    const secondComplete = vi.fn();
    const threads: ReadonlyArray<ThreadNavigationItem> = [
      {
        mode: "code",
        projectId: String(memoryProjectA.id),
        threadId: "child-thread",
        title: "Follow-up branch",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
    ];

    const view = render(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        threadActions={{
          byMode: { chat: {}, work: {}, code: { onCompleteThread: firstComplete } },
        }}
        threads={threads}
      />,
    );

    const childRow = screen
      .getByRole("button", { name: /Follow-up branch/ })
      .closest(".activity-nav__row");
    expect(childRow).not.toBeNull();
    await user.click(
      within(childRow as HTMLElement).getByRole("button", { name: "Settle thread" }),
    );
    expect(firstComplete).toHaveBeenCalledWith("child-thread");

    view.rerender(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        threadActions={{
          byMode: { chat: {}, work: {}, code: { onCompleteThread: secondComplete } },
        }}
        threads={threads}
      />,
    );

    const updatedChildRow = screen
      .getByRole("button", { name: /Follow-up branch/ })
      .closest(".activity-nav__row");
    expect(updatedChildRow).not.toBeNull();
    await user.click(
      within(updatedChildRow as HTMLElement).getByRole("button", { name: "Settle thread" }),
    );
    expect(secondComplete).toHaveBeenCalledWith("child-thread");
    expect(firstComplete).toHaveBeenCalledTimes(1);
  });

  it("updates a memoized activity row when a stable canTurnIntoProject predicate flips", async () => {
    const user = userEvent.setup();
    const stable = makeStableProps();
    const scratchProject = {
      ...memoryProjectA,
      id: "33333333-3333-4333-8333-333333333344" as ProjectId,
      name: "Quick scratch folder",
      type: "work",
      origin: "scratch",
    } as ProjectSummary;
    let promotable = false;
    const onTurnIntoProject = vi.fn();
    const canTurnIntoProject = vi.fn(
      (_threadId: string, projectId: string | undefined) =>
        promotable && projectId === String(scratchProject.id),
    );
    const threadActions = {
      byMode: {
        chat: {},
        work: {},
        code: {
          onCompleteThread: vi.fn(),
          onTurnIntoProject,
          canTurnIntoProject,
        },
      },
    };
    const threads: ReadonlyArray<ThreadNavigationItem> = [
      {
        mode: "code",
        projectId: String(scratchProject.id),
        threadId: "scratch-thread",
        title: "Quick scratch note",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
    ];

    const view = render(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        projects={[scratchProject]}
        threadActions={threadActions}
        threads={threads}
      />,
    );

    const rowBefore = screen
      .getByRole("button", { name: /Quick scratch note/ })
      .closest(".activity-nav__row");
    expect(rowBefore).not.toBeNull();
    await user.click(
      within(rowBefore as HTMLElement).getByRole("button", { name: "Thread actions" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Settle thread" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Turn into Project…" })).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    promotable = true;
    view.rerender(
      <ProjectSidebarSection
        activityMode="all"
        {...stable}
        projects={[scratchProject]}
        threadActions={threadActions}
        threads={threads}
      />,
    );

    const rowAfter = screen
      .getByRole("button", { name: /Quick scratch note/ })
      .closest(".activity-nav__row");
    expect(rowAfter).not.toBeNull();
    await user.click(
      within(rowAfter as HTMLElement).getByRole("button", { name: "Thread actions" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Turn into Project…" })).toBeVisible();
  });
});
