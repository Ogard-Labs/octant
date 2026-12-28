import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectSummary } from "@octant/contracts/projects";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext, useEffect, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { ProjectIconContext, createProjectIconSource } from "./ProjectIcon";
import { decodeProjectAction } from "@octant/contracts/projects";
import { ProjectActionButtons } from "./ProjectActionButtons";
import { ProjectOverview } from "./ProjectOverview";
import {
  ProjectDecisionsWaitingContext,
  ProjectSettingRowSlotContext,
} from "./ProjectOverviewInspector";
import { ProjectsDirectory } from "./ProjectsDirectory";
import { ProjectThreadsProvider, type ProjectThreadsAccess } from "./ProjectThreadsSection";

/** The settings and the memory stand on tabs of their own. */
function openTab(name: "Settings" | "Memory" | "Memory & instructions") {
  fireEvent.click(screen.getByRole("tab", { name }));
}

describe("ProjectOverview", () => {
  it("shows every Project in one searchable collection and opens the chosen Project", async () => {
    const user = userEvent.setup();
    const onAddProject = vi.fn();
    const onNewThread = vi.fn();
    const onOpenProject = vi.fn();
    const codeProject = {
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
    const workProject = {
      ...codeProject,
      id: "20000000-0000-4000-8000-000000000002",
      name: "Field notes",
      type: "work",
      binding: { canonicalRoot: "/opaque/notes" },
    } as unknown as ProjectSummary;

    render(
      <>
        <ProjectsDirectory
          onAddProject={onAddProject}
          onOpenProject={onOpenProject}
          projects={[codeProject, workProject]}
          selectedProjectId={codeProject.id}
        />
        <ProjectOverview
          onArchive={vi.fn()}
          onNewThread={onNewThread}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={codeProject}
        />
      </>,
    );

    const directory = screen.getByRole("navigation", { name: "Projects" });
    await user.click(within(directory).getByRole("button", { name: "Add Project" }));
    expect(onAddProject).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
    expect(within(directory).getByRole("button", { name: /Octant/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(directory).getByRole("button", { name: /Field notes/ })).toBeVisible();

    expect(within(directory).queryByLabelText("Project modes")).toBeNull();
    await user.click(within(directory).getByRole("button", { name: /Field notes/ }));
    expect(onOpenProject).toHaveBeenCalledWith(workProject);

    await user.type(within(directory).getByRole("searchbox", { name: "Search Projects" }), "oct");
    expect(within(directory).getByRole("button", { name: /Octant/ })).toBeVisible();
    expect(
      within(directory).queryByRole("button", { name: /Field notes/ }),
    ).not.toBeInTheDocument();
  });

  it("hides the spend ceiling row while the switch is off, unless the Project has a ceiling set", async () => {
    const project = {
      id: "20000000-0000-4000-8000-000000000009",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    const page = (snapshot: object) => (
      <ProjectOverview
        onArchive={vi.fn()}
        onNewThread={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={project}
        spendCeilingClient={{ snapshot: vi.fn(async () => snapshot) } as never}
        spendCeilingShown={false}
      />
    );
    const { unmount } = render(page({}));
    await waitFor(() => expect(screen.queryByText("Spend ceiling")).toBeNull());
    unmount();

    // A ceiling set before the switch existed must stay reachable, or nothing
    // on the page could raise or clear it.
    render(page({ project: { version: 1 } }));
    openTab("Settings");
    expect(await screen.findByText("Spend ceiling")).toBeVisible();
  });

  it("offers a folder Project an off-by-default status file switch, but not the default folder", async () => {
    const user = userEvent.setup();
    const onWorkStatusFileChange = vi.fn(async () => true);
    const workProject = {
      id: "20000000-0000-4000-8000-000000000003",
      name: "Acme offer",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "work",
      binding: { canonicalRoot: "/opaque/acme" },
    } as unknown as ProjectSummary;
    const { rerender } = render(
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        onWorkStatusFileChange={onWorkStatusFileChange}
        project={workProject}
      />,
    );

    openTab("Settings");
    const toggle = screen.getByRole("switch", { name: "Keep a status file" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/Off: Octant writes nothing to the folder/);
    await user.click(toggle);
    expect(onWorkStatusFileChange).toHaveBeenCalledWith(workProject.id, true);

    rerender(
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        onWorkStatusFileChange={onWorkStatusFileChange}
        project={{ ...workProject, origin: "default-folder" } as ProjectSummary}
      />,
    );
    expect(screen.queryByRole("switch", { name: "Keep a status file" })).not.toBeInTheDocument();
  });

  it("offers a checkout Project an off-by-default switch to use its own toolchain, and no other Project", async () => {
    const user = userEvent.setup();
    const onOwnToolchainChange = vi.fn(async () => true);
    const codeProject = {
      id: "20000000-0000-4000-8000-000000000004",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    const { rerender } = render(
      <ProjectOverview
        onArchive={vi.fn()}
        onOwnToolchainChange={onOwnToolchainChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={codeProject}
      />,
    );

    openTab("Settings");
    const toggle = screen.getByRole("switch", { name: "Use the Project's own toolchain" });
    expect(toggle).not.toBeChecked();
    // It is off here, so the text says what on does, not that it is used now.
    expect(toggle).toHaveAccessibleDescription(
      /^Use the TypeScript this Project installs .*runs code from the repository.*With Full access it does not ask/,
    );
    expect(
      screen.getByText(/^Use the TypeScript this Project installs .*except with Full access\.$/),
    ).toBeVisible();
    await user.click(toggle);
    expect(onOwnToolchainChange).toHaveBeenCalledWith(codeProject.id, true);

    rerender(
      <ProjectOverview
        onArchive={vi.fn()}
        onOwnToolchainChange={onOwnToolchainChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={{ ...codeProject, ownToolchain: "enabled" } as ProjectSummary}
      />,
    );
    expect(screen.getByRole("switch", { name: "Use the Project's own toolchain" })).toBeChecked();

    rerender(
      <ProjectOverview
        onArchive={vi.fn()}
        onOwnToolchainChange={onOwnToolchainChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={{ ...codeProject, type: "work" } as unknown as ProjectSummary}
      />,
    );
    expect(
      screen.queryByRole("switch", { name: "Use the Project's own toolchain" }),
    ).not.toBeInTheDocument();
  });

  it("offers a checkout Project with no GitHub repository both issue switches", async () => {
    const user = userEvent.setup();
    const onCodeIssueUpdatesChange = vi.fn(async () => true);
    const codeProject = {
      id: "20000000-0000-4000-8000-000000000005",
      name: "Linear only",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
      agentsMayUpdateIssues: true,
    } as unknown as ProjectSummary;
    render(
      <ProjectOverview
        onArchive={vi.fn()}
        onCodeIssueUpdatesChange={onCodeIssueUpdatesChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={codeProject}
      />,
    );
    openTab("Settings");
    const keep = screen.getByRole("switch", { name: "Keep linked issues up to date" });
    expect(keep).not.toBeChecked();
    // The host posts the comment on Linear and on GitHub, so the line says it of both.
    expect(keep).toHaveAccessibleDescription(
      "Move linked Linear issues to In Progress, In Review and Done, and close linked GitHub issues when their pull request merges. Each then gets a comment with the pull request's link.",
    );
    expect(
      screen.getByRole("switch", { name: "Agents may create and update issues" }),
    ).toBeChecked();
    await user.click(keep);
    expect(onCodeIssueUpdatesChange).toHaveBeenCalledWith(codeProject.id, {
      keepLinkedIssuesCurrent: true,
    });
  });

  it.each([true, false])(
    "says all that agents may do with issues so that it holds with the switch set to %s",
    (agentsMayUpdateIssues) => {
      render(
        <ProjectOverview
          onArchive={vi.fn()}
          onCodeIssueUpdatesChange={vi.fn(async () => true)}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={
            {
              id: "20000000-0000-4000-8000-000000000005",
              name: "Linear only",
              lifecycle: "active",
              pinned: false,
              rank: "0/1",
              version: 1,
              createdAt: "2026-07-21T12:00:00.000Z",
              updatedAt: "2026-07-21T12:00:00.000Z",
              type: "code",
              binding: { canonicalRoot: "/opaque/repository" },
              codeAccessPersistence: "current-session",
              agentsMayUpdateIssues,
            } as unknown as ProjectSummary
          }
        />,
      );
      openTab("Settings");
      const toggle = screen.getByRole("switch", { name: "Agents may create and update issues" });
      if (agentsMayUpdateIssues) expect(toggle).toBeChecked();
      else expect(toggle).not.toBeChecked();
      // The switch covers new issues and ones that are not linked, so neither
      // text says linked issues only. The line names the two levels the switch
      // does not decide and that Strict still asks for a new issue; the spoken
      // text adds the other asks Strict keeps.
      expect(
        screen.getByText(
          "Let agents create, move, close and comment on GitHub and Linear issues without asking you. With Strict on they still ask before they create one. With Plan access they never do, and with Full access they never ask.",
        ),
      ).toBeVisible();
      expect(toggle).toHaveAccessibleDescription(
        "Let agents create, move, close and comment on GitHub and Linear issues without asking you, linked to their thread or not. With Strict on they still ask before they create an issue, before they change one that is not linked to their thread, and before any change once the thread has read outside content. With Full access they never ask, and with Plan access they change nothing.",
      );
    },
  );

  it("offers every Project a switch, on until the person turns it off, that lets agents write its memory without asking", async () => {
    const user = userEvent.setup();
    const onAgentMemoryWritesChange = vi.fn(async () => true);
    const memoryProject = {
      id: "20000000-0000-4000-8000-000000000004",
      name: "Reading list",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "chat",
    } as unknown as ProjectSummary;
    const overview = (project: ProjectSummary) => (
      <ProjectOverview
        onAgentMemoryWritesChange={onAgentMemoryWritesChange}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={project}
      />
    );
    const { rerender } = render(overview(memoryProject));

    openTab("Memory");
    const toggle = screen.getByRole("switch", {
      name: "Agents may write Project memory without asking",
    });
    // A text conversation has neither Plan nor Full access, so neither text names a level.
    const says = () => {
      expect(
        screen.getByRole("switch", { name: "Agents may write Project memory without asking" }),
      ).toHaveAccessibleDescription(
        "Let agents save to this Project's memory without asking you. Each entry says an agent wrote it.",
      );
      expect(
        screen.getByText("Let agents save to this Project's memory without asking you."),
      ).toBeVisible();
    };
    expect(toggle).toBeChecked();
    says();
    await user.click(toggle);
    expect(onAgentMemoryWritesChange).toHaveBeenCalledWith(memoryProject.id, false);

    // Off, the same words still hold: they say what on does.
    rerender(overview({ ...memoryProject, agentMemoryWrites: "disabled" } as ProjectSummary));
    expect(
      screen.getByRole("switch", { name: "Agents may write Project memory without asking" }),
    ).not.toBeChecked();
    says();
  });

  it.each(["work", "code"])(
    "says in a %s Project which access levels the memory switch does not decide",
    (type) => {
      render(
        <ProjectOverview
          onAgentMemoryWritesChange={vi.fn(async () => true)}
          onArchive={vi.fn()}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={
            {
              id: "20000000-0000-4000-8000-000000000004",
              name: "Shop",
              lifecycle: "active",
              pinned: false,
              rank: "0/1",
              version: 1,
              createdAt: "2026-07-21T12:00:00.000Z",
              updatedAt: "2026-07-21T12:00:00.000Z",
              type,
              binding: { canonicalRoot: "/opaque/shop" },
              codeAccessPersistence: "current-session",
            } as unknown as ProjectSummary
          }
        />,
      );
      openTab("Memory");
      expect(
        screen.getByText(
          "Let agents save to this Project's memory without asking you. With Plan access they never do, and with Full access they never ask.",
        ),
      ).toBeVisible();
      expect(
        screen.getByRole("switch", { name: "Agents may write Project memory without asking" }),
      ).toHaveAccessibleDescription(
        /^Let agents save to this Project's memory without asking you\..*With Full access they never ask, and with Plan access they never save\.$/,
      );
    },
  );

  it("lets the person restore video confirmation separately from image confirmation", async () => {
    const user = userEvent.setup();
    const onGenerationAskAgain = vi.fn(async () => true);
    const memoryProject = {
      id: "20000000-0000-4000-8000-000000000004",
      name: "Reading list",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "chat",
    } as unknown as ProjectSummary;
    const overview = (project: ProjectSummary) => (
      <ProjectOverview
        onArchive={vi.fn()}
        onGenerationAskAgain={onGenerationAskAgain}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={project}
      />
    );
    const { rerender } = render(overview(memoryProject));
    expect(screen.queryByRole("button", { name: "Ask again" })).not.toBeInTheDocument();

    const withImage = {
      ...memoryProject,
      imageGenerationChoice: {
        profileInstanceId: "20000000-0000-4000-8000-0000000000a1",
        modelId: "gpt-image-2",
      },
    } as ProjectSummary;
    rerender(
      overview({
        ...withImage,
        videoGenerationChoice: {
          profileInstanceId: "20000000-0000-4000-8000-0000000000a2",
          modelId: "gemini-omni-1.2-flash",
        },
      } as ProjectSummary),
    );
    expect(screen.getByText(/generate images with gpt-image-2 without asking/)).toBeInTheDocument();
    openTab("Settings");
    const video = screen.getByRole("region", { name: "Video generation" });
    expect(video).toHaveTextContent("gemini-omni-1.2-flash");
    expect(video).toHaveTextContent("A clip made from images still asks you first");
    await user.click(within(video).getByRole("button", { name: "Ask again" }));
    expect(onGenerationAskAgain).toHaveBeenCalledExactlyOnceWith(memoryProject.id, "video");

    rerender(overview(withImage));
    expect(screen.queryByRole("region", { name: "Video generation" })).not.toBeInTheDocument();
    const image = screen.getByRole("region", { name: "Image generation" });
    expect(image).toHaveTextContent("An image made from reference images still asks you first");
    await user.click(within(image).getByRole("button", { name: "Ask again" }));
    expect(onGenerationAskAgain).toHaveBeenLastCalledWith(memoryProject.id, "image");
  });

  it("remembers hidden developer actions for one writing Project without changing its grants", async () => {
    const user = userEvent.setup();
    const project = {
      id: "20000000-0000-4000-8000-000000000043",
      name: "Manuscript",
      lifecycle: "active",
      type: "code",
      binding: { canonicalRoot: "/writing" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    const onWorkDeveloperToolsChange = vi.fn();
    const onActionsChange = vi.fn();
    const overview = (
      <ProjectOverview
        onActionsChange={onActionsChange}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        onWorkDeveloperToolsChange={onWorkDeveloperToolsChange}
        project={project}
      />
    );
    const { unmount } = render(overview);
    openTab("Settings");
    const toggle = () => screen.getByRole("switch", { name: "Show developer tools" });
    expect(toggle()).toBeChecked();
    await user.click(toggle());
    unmount();
    render(overview);
    openTab("Settings");
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Manage Actions" })).toBeNull();
    await user.click(toggle());
    expect(screen.getByRole("button", { name: "Manage Actions" })).toBeVisible();
    expect(onWorkDeveloperToolsChange).not.toHaveBeenCalled();
    expect(onActionsChange).not.toHaveBeenCalled();
  });

  it("keeps a folder Project's actions hidden until its Developer tools switch is turned on", async () => {
    const user = userEvent.setup();
    const onWorkDeveloperToolsChange = vi.fn(async () => true);
    const workProject = {
      id: "20000000-0000-4000-8000-000000000003",
      name: "Acme offer",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "work",
      binding: { canonicalRoot: "/opaque/acme" },
    } as unknown as ProjectSummary;
    const overview = (project: ProjectSummary) => (
      <ProjectOverview
        onActionsChange={vi.fn(async () => true)}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        onWorkDeveloperToolsChange={onWorkDeveloperToolsChange}
        project={project}
      />
    );
    const { rerender } = render(overview(workProject));

    openTab("Settings");
    const toggle = screen.getByRole("switch", { name: "Show developer tools" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/only changes what you see/);
    expect(screen.queryByRole("button", { name: "Manage Actions" })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(onWorkDeveloperToolsChange).toHaveBeenCalledWith(workProject.id, true);

    rerender(
      overview({
        ...workProject,
        developerTools: {
          enabled: true,
          changedBy: { kind: "local-user", actorId: "local" },
          changedAt: "2026-10-31T12:00:00.000Z",
        },
      } as ProjectSummary),
    );
    expect(screen.getByRole("switch", { name: "Show developer tools" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Manage Actions" })).toBeVisible();
  });

  it("opens an archived Project and dismisses the collection pane", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const onOpenProject = vi.fn();
    const archivedProject = {
      id: "20000000-0000-4000-8000-000000000003",
      name: "Retired repo",
      lifecycle: "archived",
      pinned: false,
      rank: "0/2",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/retired" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;

    render(
      <ProjectsDirectory
        onDismiss={onDismiss}
        onOpenProject={onOpenProject}
        projects={[archivedProject]}
        selectedProjectId={archivedProject.id}
      />,
    );

    const directory = screen.getByRole("navigation", { name: "Projects" });
    await user.click(
      within(directory).getByRole("button", {
        name: /Retired repo, Project, Archived/,
      }),
    );
    expect(onOpenProject).toHaveBeenCalledWith(archivedProject);
    await user.click(within(directory).getByRole("button", { name: "Close Projects" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("keeps New thread as the one visible action and holds Relink and Archive in a menu", async () => {
    const user = userEvent.setup();
    const onArchive = vi.fn();
    const onNewThread = vi.fn();
    const project = {
      id: "20000000-0000-4000-8000-000000000010",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    render(
      <ProjectOverview
        onArchive={onArchive}
        onNewThread={onNewThread}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={project}
      />,
    );

    expect(screen.getByRole("button", { name: "New thread" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Relink folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive Project" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More Project actions" }));
    expect(await screen.findByRole("menuitem", { name: "Relink folder" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Archive Project" }));
    expect(onArchive).toHaveBeenCalledExactlyOnceWith(project.id);
  });

  describe("the Project's saved actions on its own page", () => {
    const codeProject = {
      id: "20000000-0000-4000-8000-000000000001",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;
    const dev = decodeProjectAction({
      id: crypto.randomUUID(),
      name: "Dev",
      command: "bun run dev",
      directory: ".",
    });
    const actions = (
      <ProjectActionButtons
        actions={[dev]}
        extraFolders={["/work/notes"]}
        mainFolder="/work/app"
        onRun={vi.fn()}
      />
    );

    it("keeps the Project actions reachable on the Project's page, with the Run in choice", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <>
          <ProjectOverview
            offersPaneActions
            onArchive={vi.fn()}
            onNewThread={vi.fn()}
            onRelink={vi.fn()}
            onRename={vi.fn()}
            project={codeProject}
          />
          {actions}
        </>,
      );

      const toolbar = document.querySelector(".project-overview__toolbar")!;
      const group = within(toolbar as HTMLElement).getByRole("group", {
        name: "Project actions",
      });
      expect(within(group).getByRole("button", { name: "Dev" })).toBeVisible();
      await user.click(within(group).getByRole("button", { name: "More Project actions" }));
      expect(await screen.findByRole("menuitemradio", { name: "notes" })).toBeVisible();
      await user.keyboard("{Escape}");

      // A Project page that is not the active surface draws none.
      rerender(
        <>
          <ProjectOverview
            onArchive={vi.fn()}
            onNewThread={vi.fn()}
            onRelink={vi.fn()}
            onRename={vi.fn()}
            project={codeProject}
          />
          {actions}
        </>,
      );
      expect(screen.queryByRole("group", { name: "Project actions" })).toBeNull();
    });
  });

  it("composes the Chat overview into a virtual memory Project", () => {
    render(
      <ProjectOverview
        memoryProjectOverview={<section aria-label="Project overview">Chat-only overview</section>}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000000",
            name: "Launch planning",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "chat",
          } as never
        }
      />,
    );

    expect(screen.getByRole("region", { name: "Project overview" })).toHaveTextContent(
      "Chat-only overview",
    );
    expect(screen.queryByText("CHAT PROJECT")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Virtual organization with approved memory/i),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More Project actions" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Memory" })).not.toBeInTheDocument();
  });

  it("exposes Project memory on the Overview for the Project it is showing", async () => {
    const projectId = "20000000-0000-4000-8000-000000000000";
    const projectClient = {
      memory: vi.fn(async () => ({
        projectId,
        active: [
          {
            id: "20000000-0000-4000-8000-000000000010",
            projectId,
            kind: "fact",
            content: "Keep this Project's memory on the Overview.",
            provenance: { kind: "user-authored" },
            author: { kind: "local-user", actorId: "20000000-0000-4000-8000-000000000011" },
            status: "active",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
          },
        ],
        history: [],
      })),
      executeMemory: vi.fn(),
    };

    render(
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: projectId,
            name: "Launch planning",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "chat",
          } as never
        }
        projectClient={projectClient as never}
      />,
    );

    openTab("Memory");
    const memory = await screen.findByRole("region", { name: "Project memory" });
    expect(memory).toBeVisible();
    // The tab says Memory once; the panel under it does not say it again.
    expect(within(memory).queryByRole("heading", { name: "Memory" })).not.toBeInTheDocument();
    expect(screen.getByText("Keep this Project's memory on the Overview.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Add memory" })).toBeVisible();
    expect(projectClient.memory).toHaveBeenCalledWith(projectId);
  });

  it("composes the authoritative Code overview into a checkout Project", () => {
    render(
      <ProjectOverview
        codeOverview={<section aria-label="Project threads">Authoritative sessions</section>}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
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
          } as never
        }
      />,
    );

    expect(screen.getByRole("region", { name: "Project threads" })).toHaveTextContent(
      "Authoritative sessions",
    );
  });

  it("offers the Code overview a place for a row of its own among the settings", async () => {
    function RowOfItsOwn() {
      const place = useContext(ProjectSettingRowSlotContext);
      return place === undefined || place === null
        ? null
        : createPortal(<p>Coordinator and workers</p>, place);
    }
    render(
      <ProjectOverview
        codeOverview={<RowOfItsOwn />}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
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
          } as never
        }
      />,
    );

    openTab("Settings");
    const group = await screen.findByRole("region", { name: "Agents and models" });
    expect(within(group).getByText("Coordinator and workers")).toBeVisible();
  });

  it("says over the threads that a proposal waits, and Review opens the settings that hold it", async () => {
    const Waiting = () => {
      const say = useContext(ProjectDecisionsWaitingContext);
      useEffect(() => say(2), [say]);
      return null;
    };
    render(
      <ProjectOverview
        codeOverview={<Waiting />}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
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
          } as never
        }
      />,
    );

    expect(await screen.findByText("2 coordinator proposals need your decision")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });

  it("gives a checkout Project its Review flows choice under Models, read-only where its neighbours are, and no other Project one", async () => {
    const user = userEvent.setup();
    // The page reads the choice from Code settings itself.
    const updateSettings = vi.fn(async () => true);
    const reviewFlowsSettings = {
      status: "ready",
      updateSettings,
      bootstrap: {
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
        },
      },
    } as never;
    const project = (overrides: object) =>
      ({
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
        ...overrides,
      }) as never;
    const page = (overrides: object, extra: object = {}) => (
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={project(overrides)}
        reviewFlowsSettings={reviewFlowsSettings}
        {...extra}
      />
    );
    const openModels = async () => {
      openTab("Settings");
      const models = screen.getByRole("button", { name: "Manage Models" });
      expect(models).toHaveAccessibleDescription(
        "Models and review flows this Project's coordinators and agents use",
      );
      await user.click(models);
      return screen.getByRole("combobox", { name: "Review flows for this Project" });
    };

    const live = render(page({}));
    const choice = await openModels();
    expect(choice).toBeEnabled();
    expect(choice).toHaveTextContent("Use Settings");
    live.unmount();

    const archived = render(page({ lifecycle: "archived" }));
    expect(await openModels()).toBeDisabled();
    archived.unmount();

    const stale = render(page({}, { connectionStale: true }));
    expect(await openModels()).toBeDisabled();
    stale.unmount();

    render(page({ type: "work", binding: { canonicalRoot: "/opaque/work-root" } }));
    expect(screen.queryByRole("button", { name: "Manage Models" })).not.toBeInTheDocument();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("shows a checkout Project's threads once: the sessions list owns the page", () => {
    render(
      <ProjectThreadsProvider
        value={{
          onSelectThread: vi.fn(),
          status: "ready",
          threads: [
            {
              projectId: "20000000-0000-4000-8000-000000000001",
              threadId: "thread-code",
              title: "Fix the flaky smoke",
              updatedAt: "2026-08-14T09:00:00.000Z",
            },
          ],
        }}
      >
        <ProjectOverview
          codeOverview={<section aria-label="Project threads">Authoritative sessions</section>}
          onArchive={vi.fn()}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={
            {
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
            } as never
          }
        />
      </ProjectThreadsProvider>,
    );

    expect(screen.getByRole("region", { name: "Project threads" })).toBeVisible();
    expect(
      screen.queryByRole("region", { name: /Threads and recent activity/ }),
    ).not.toBeInTheDocument();
  });

  it("composes the Work overview into a folder Project without Code affordances", () => {
    render(
      <ProjectOverview
        workOverview={<section aria-label="Project overview">Confined overview</section>}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000002",
            name: "Knowledge work",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "work",
            binding: { canonicalRoot: "/opaque/work-root" },
          } as never
        }
      />,
    );

    expect(screen.getByRole("region", { name: "Project overview" })).toHaveTextContent(
      "Confined overview",
    );
    expect(screen.queryByText(/Git|worktree|pull request/i)).not.toBeInTheDocument();
    // At Full access a thread may leave the folders, so the page never says it cannot.
    expect(
      screen.getByText(
        "Threads work in these folders. Each thread’s access setting decides whether it may go outside them.",
      ),
    ).toBeVisible();
  });

  it("offers ordinary authenticated-web relink for an available bound Project", async () => {
    const user = userEvent.setup();
    const onRelink = vi.fn(async () => true);
    const folderBrowseClient: FolderBrowseClient = {
      browse: vi.fn(async () => ({
        candidates: [
          {
            candidateId: "20000000-0000-4000-8000-000000000003" as never,
            displayName: "replacement",
            isGitRepository: false,
            isSelectable: true,
          },
        ],
        breadcrumbs: [{ label: "Home" }],
        hasMore: false,
        browsedAt: "2026-07-28T12:00:00.000Z" as never,
      })),
      select: vi.fn(async () => ({
        receiptId: "R".repeat(43),
        displayName: "replacement",
        selectedAt: "2026-07-28T12:00:01.000Z" as never,
      })),
    };
    const project = {
      id: "20000000-0000-4000-8000-000000000002",
      name: "Knowledge work",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "work",
      binding: { canonicalRoot: "/opaque/work-root" },
    } as unknown as ProjectSummary;

    render(
      <ProjectOverview
        availability={
          {
            projectId: project.id,
            status: "available",
            observedAt: "2026-07-28T12:00:00.000Z",
          } as never
        }
        folderBrowseClient={folderBrowseClient}
        hostId={LOCAL_HOST_ID}
        onArchive={vi.fn()}
        onRelink={onRelink}
        onRename={vi.fn()}
        project={project}
      />,
    );

    await user.click(screen.getByRole("button", { name: "More Project actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Relink folder" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await waitFor(() => expect(onRelink).toHaveBeenCalledWith(project.id, "R".repeat(43)));
  });

  it("announces an authoritative relink rejection and keeps the picker available for retry", async () => {
    const user = userEvent.setup();
    const folderBrowseClient: FolderBrowseClient = {
      browse: vi.fn(async () => ({
        candidates: [
          {
            candidateId: "20000000-0000-4000-8000-000000000004" as never,
            displayName: "replacement",
            isGitRepository: false,
            isSelectable: true,
          },
        ],
        breadcrumbs: [{ label: "Home" }],
        hasMore: false,
        browsedAt: "2026-07-28T12:00:00.000Z" as never,
      })),
      select: vi.fn(async () => ({
        receiptId: "R".repeat(43),
        displayName: "replacement",
        selectedAt: "2026-07-28T12:00:01.000Z" as never,
      })),
    };

    render(
      <ProjectOverview
        folderBrowseClient={folderBrowseClient}
        hostId={LOCAL_HOST_ID}
        onArchive={vi.fn()}
        onRelink={vi.fn(async () => false)}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000005",
            name: "Knowledge work",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "work",
            binding: { canonicalRoot: "/opaque/work-root" },
          } as never
        }
      />,
    );

    await user.click(screen.getByRole("button", { name: "More Project actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Relink folder" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not relink the Project folder. Check the Project status and try again.",
    );
    expect(screen.getByRole("dialog", { name: "Choose folder" })).toBeVisible();
  });

  it("shows the repository path from home and keeps the full path for hover and screen readers", () => {
    render(
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000009",
            name: "brev",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "code",
            binding: { canonicalRoot: "/Users/ada/Dev/Repos/brev" },
          } as never
        }
      />,
    );

    const binding = screen.getByRole("region", { name: "Project binding" });
    const path = within(binding).getByTitle("/Users/ada/Dev/Repos/brev");
    expect(path).toHaveTextContent("~/Dev/Repos/brev");
    expect(within(path).getByText("/Users/ada/Dev/Repos/brev")).toHaveClass("sr-only");
  });

  it("labels a stale remote snapshot read-only and hides root relink affordances", () => {
    render(
      <ProjectOverview
        allowRootRelink={false}
        connectionStale={true}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000005",
            name: "Knowledge work",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "work",
            binding: { canonicalRoot: "/opaque/work-root" },
          } as never
        }
      />,
    );

    // The notice carries its tone in the shared notice's mark, not in a colour
    // of its words, and stays a status: nothing in it is urgent.
    const notice = screen.getByText("This Project may be out of date").closest(".callout");
    expect(notice).toHaveAttribute("data-tone", "warning");
    expect(notice).toHaveAttribute("role", "status");
    expect(notice?.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("May be out of date · read-only")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /relink/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More Project actions" })).not.toBeInTheDocument();
  });

  it("offers no relink while the snapshot is stale, even where relinking is otherwise allowed", () => {
    render(
      <ProjectOverview
        connectionStale={true}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000006",
            name: "Knowledge work",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "work",
            binding: { canonicalRoot: "/opaque/work-root" },
          } as never
        }
      />,
    );

    // The page says mutations are disabled; a control that would change the
    // binding anyway must not be there to press.
    expect(screen.queryByRole("button", { name: /relink|new root/i })).not.toBeInTheDocument();
  });

  it("sets the highest access of a folder or checkout Project by its id, and offers a memory Project none", async () => {
    const user = userEvent.setup();
    const onAccessLimitChange = vi.fn(async () => true);
    const overview = (project: object) => (
      <ProjectOverview
        onAccessLimitChange={onAccessLimitChange}
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000007",
            name: "Billing",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            ...project,
          } as never
        }
      />
    );
    const { rerender } = render(
      overview({ type: "code", binding: { canonicalRoot: "/opaque/code-root" } }),
    );
    openTab("Settings");
    await user.click(screen.getByRole("button", { name: "Manage Highest access" }));
    await user.click(screen.getByRole("combobox", { name: "Highest access for this Project" }));
    await user.click(await screen.findByRole("option", { name: "Ask first" }));
    expect(onAccessLimitChange).toHaveBeenCalledExactlyOnceWith(
      "20000000-0000-4000-8000-000000000007",
      "ask-first",
    );

    rerender(overview({ type: "chat" }));
    expect(screen.queryByRole("button", { name: "Manage Highest access" })).toBeNull();
  });

  it("the switch shows on when never set and sends the off command, for folder and checkout Projects only", async () => {
    const user = userEvent.setup();
    const onCrossProjectThreadReadsChange = vi.fn(async () => true);
    const { rerender } = render(
      <ProjectOverview
        onArchive={vi.fn()}
        onCrossProjectThreadReadsChange={onCrossProjectThreadReadsChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000007",
            name: "Billing",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "code",
            binding: { canonicalRoot: "/opaque/code-root" },
          } as never
        }
      />,
    );

    openTab("Settings");
    const toggle = screen.getByRole("switch", {
      name: "Agents in other Projects may read and work with threads here",
    });
    // Never set and no provider rule: the switch shows on, and turning it
    // off sends the off command.
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(onCrossProjectThreadReadsChange).toHaveBeenCalledWith(
      "20000000-0000-4000-8000-000000000007",
      false,
    );

    rerender(
      <ProjectOverview
        onArchive={vi.fn()}
        onCrossProjectThreadReadsChange={onCrossProjectThreadReadsChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000008",
            name: "Chat only",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "chat",
          } as never
        }
      />,
    );
    expect(
      screen.queryByRole("switch", {
        name: "Agents in other Projects may read and work with threads here",
      }),
    ).not.toBeInTheDocument();

    // A Project with a provider rule shows the switch off until its person turns it on.
    rerender(
      <ProjectOverview
        onArchive={vi.fn()}
        onCrossProjectThreadReadsChange={onCrossProjectThreadReadsChange}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={
          {
            id: "20000000-0000-4000-8000-000000000009",
            name: "Ruled",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-07-21T12:00:00.000Z",
            updatedAt: "2026-07-21T12:00:00.000Z",
            type: "code",
            binding: { canonicalRoot: "/opaque/ruled-root" },
            providerPolicy: { mode: "whitelist", providerInstanceIds: [] },
          } as never
        }
      />,
    );
    openTab("Settings");
    expect(
      screen.getByRole("switch", {
        name: "Agents in other Projects may read and work with threads here",
      }),
    ).toHaveAttribute("aria-checked", "false");
  });
});

describe("ProjectOverview threads and recent activity", () => {
  const memoryProject = {
    id: "20000000-0000-4000-8000-000000000010",
    name: "Launch planning",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-08-10T12:00:00.000Z",
    updatedAt: "2026-08-10T12:00:00.000Z",
    type: "chat",
  } as unknown as ProjectSummary;

  function renderWithThreads(access: ProjectThreadsAccess) {
    return render(
      <ProjectThreadsProvider value={access}>
        <ProjectOverview
          onArchive={vi.fn()}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={memoryProject}
        />
      </ProjectThreadsProvider>,
    );
  }

  it("lists this Project's threads newest first and opens one through the shared handler", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    renderWithThreads({
      onSelectThread,
      status: "ready",
      threads: [
        {
          projectId: String(memoryProject.id),
          threadId: "thread-older",
          title: "Kickoff notes",
          updatedAt: "2026-08-10T09:00:00.000Z",
        },
        {
          followUp: true,
          projectId: String(memoryProject.id),
          threadId: "thread-newer",
          title: "Launch checklist",
          unread: true,
          updatedAt: "2026-08-14T09:00:00.000Z",
        },
        {
          projectId: "20000000-0000-4000-8000-000000000011",
          threadId: "thread-elsewhere",
          title: "Someone else's work",
          updatedAt: "2026-08-15T09:00:00.000Z",
        },
        { threadId: "thread-rootless", title: "Loose chat" },
      ],
    });

    const list = screen.getByRole("region", {
      name: "Threads and recent activity in Launch planning",
    });
    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.getAttribute("data-thread-id")),
    ).toEqual(["thread-newer", "thread-older"]);
    expect(screen.queryByRole("button", { name: /Someone else's work/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Loose chat/ })).not.toBeInTheDocument();
    // The strongest state is drawn as one mark named in its tooltip, and the
    // row's one name keeps all of them.
    expect(within(list).getByTitle("Needs you: permission")).toBeVisible();
    expect(
      within(list).getByRole("button", {
        name: /Launch checklist.*Needs you: permission, \d+ \w+, Unread, Follow-up/,
      }),
    ).toBeVisible();

    await user.click(within(list).getByRole("button", { name: /Launch checklist/ }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-newer");
  });

  it("says why threads are missing instead of rendering an empty list", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = renderWithThreads({
      onSelectThread: vi.fn(),
      status: "loading",
      threads: [],
    });

    expect(screen.getByRole("status")).toHaveTextContent("Loading threads…");
    expect(screen.queryByText("No threads in this Project yet.")).not.toBeInTheDocument();

    rerender(
      <ProjectThreadsProvider
        value={{
          errorMessage: "The host refused the thread list.",
          onRetry,
          onSelectThread: vi.fn(),
          status: "unavailable",
          threads: [],
        }}
      >
        <ProjectOverview
          onArchive={vi.fn()}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={memoryProject}
        />
      </ProjectThreadsProvider>,
    );

    expect(screen.getByRole("status", { name: "Thread list status" })).toHaveTextContent(
      "The host refused the thread list.",
    );
    expect(screen.queryByText("No threads in this Project yet.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry threads" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(
      <ProjectThreadsProvider value={{ onSelectThread: vi.fn(), status: "ready", threads: [] }}>
        <ProjectOverview
          onArchive={vi.fn()}
          onRelink={vi.fn()}
          onRename={vi.fn()}
          project={memoryProject}
        />
      </ProjectThreadsProvider>,
    );

    expect(screen.getByText("No threads in this Project yet.")).toBeVisible();
  });

  it("claims nothing about threads on a surface that never published them", () => {
    render(
      <ProjectOverview
        onArchive={vi.fn()}
        onRelink={vi.fn()}
        onRename={vi.fn()}
        project={memoryProject}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: "Threads and recent activity" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("No threads in this Project yet.")).not.toBeInTheDocument();
  });

  describe("icon choice", () => {
    const project = {
      id: "20000000-0000-4000-8000-0000000000a1",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      type: "code",
      binding: { canonicalRoot: "/opaque/repository" },
      codeAccessPersistence: "current-session",
    } as unknown as ProjectSummary;

    function iconHost(custom: boolean, foundAvailable: boolean) {
      URL.createObjectURL = vi.fn(() => "blob:icon");
      const fetcher = vi.fn(async (_input: URL | RequestInfo, init?: RequestInit) => {
        if (init?.method === "PUT" || init?.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(["x"]),
          headers: new Headers({
            "x-octant-project-icon-source": custom ? "custom" : "found",
            "x-octant-project-icon-found": foundAvailable ? "1" : "0",
          }),
        };
      }) as unknown as typeof fetch;
      return {
        fetcher,
        source: createProjectIconSource({
          serverUrl: "http://127.0.0.1:1/",
          windowCapability: "c",
          fetcher,
        }),
      };
    }

    function view(source: ReturnType<typeof createProjectIconSource>, desktop: boolean) {
      return render(
        <ProjectIconContext.Provider value={source}>
          <ProjectOverview
            {...(desktop
              ? {
                  hostBridge: {
                    selectProjectRoot: vi.fn(),
                  } as unknown as NonNullable<ComponentProps<typeof ProjectOverview>["hostBridge"]>,
                }
              : {})}
            onArchive={vi.fn()}
            onRelink={vi.fn()}
            onRename={vi.fn()}
            project={project}
          />
        </ProjectIconContext.Provider>,
      );
    }

    it("turns Change icon off in a browser and says where to choose one", async () => {
      const user = userEvent.setup();
      view(iconHost(false, true).source, false);

      await user.click(screen.getByRole("button", { name: "More Project actions" }));

      const item = await screen.findByRole("menuitem", { name: "Change icon…" });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAccessibleDescription("Choose an icon in the desktop app.");
    });

    it("copies a chosen picture to the host and says so", async () => {
      const user = userEvent.setup();
      const { fetcher, source } = iconHost(false, true);
      view(source, true);

      await user.upload(
        screen.getByLabelText("Choose an icon image"),
        new File(["x"], "mark.png", { type: "image/png" }),
      );

      expect(await screen.findByText("Icon changed.")).toBeVisible();
      expect(vi.mocked(fetcher).mock.calls.some(([, init]) => init?.method === "PUT")).toBe(true);
    });

    it("refuses a picture over 256 KB without asking the host", async () => {
      const user = userEvent.setup();
      const { fetcher, source } = iconHost(false, true);
      view(source, true);
      const big = new File([new Uint8Array(262_145)], "big.png", { type: "image/png" });

      await user.upload(screen.getByLabelText("Choose an icon image"), big);

      expect(await screen.findByRole("alert")).toHaveTextContent("larger than 256 KB");
      expect(vi.mocked(fetcher).mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    });

    it("offers the folder's own icon back when one is chosen and the folder has one", async () => {
      const user = userEvent.setup();
      const { fetcher, source } = iconHost(true, true);
      view(source, true);
      await waitFor(() => expect(source.details?.(String(project.id))?.custom).toBe(true));

      await user.click(screen.getByRole("button", { name: "More Project actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Use found icon" }));

      await waitFor(() =>
        expect(vi.mocked(fetcher).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(
          true,
        ),
      );
    });

    it("offers to remove a chosen icon when the folder has none", async () => {
      const user = userEvent.setup();
      const { source } = iconHost(true, false);
      view(source, true);
      await waitFor(() => expect(source.details?.(String(project.id))?.custom).toBe(true));

      await user.click(screen.getByRole("button", { name: "More Project actions" }));

      expect(await screen.findByRole("menuitem", { name: "Remove custom icon" })).toBeVisible();
      expect(screen.queryByRole("menuitem", { name: "Use found icon" })).not.toBeInTheDocument();
    });
  });
});
