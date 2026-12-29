import { decodeProjectId } from "@octant/contracts/projects";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readerPresentation,
  useWorkspaceReaders,
  type Destination,
  type WorkspaceSurfaceOverlays,
} from "./useWorkspaceReaders";

const closeSettings = vi.fn();
afterEach(() => {
  cleanup();
  closeSettings.mockClear();
});

function useReaderWindow() {
  const [homeOpen, setHomeOpen] = useState(false);
  return useWorkspaceReaders(homeOpen, setHomeOpen, closeSettings);
}

it("opens each page exclusively and ignores late dismissals from another page", () => {
  const { result } = renderHook(useReaderWindow);
  const { actions } = result.current;
  act(() => actions.showHome());
  expect(result.current.destination.page).toBe("home");
  act(() => actions.setGithubIssuesOpen(false));
  expect(result.current.destination.page).toBe("home");
  act(() => actions.setThreadBoardOpen(true));
  expect(result.current.destination.page).toBe("thread-board");
  act(() => {
    actions.setInboxOpen(true);
    actions.setThreadBoardOpen(false);
    actions.setLinearIssuesOpen(false);
  });
  expect(result.current.destination.page).toBe("inbox");
  act(() => actions.setArchiveOpen(true));
  act(() => actions.setArtifactLibraryOpen(true));
  act(() => actions.setImageLibraryOpen(true));
  expect(result.current.destination.page).toBe("image-library");
  act(() => actions.setImageLibraryOpen(false));
  expect(result.current.destination.page).toBe("workspace");
  expect(result.current.actions).toBe(actions);
});

it("forgets a dock review on page navigation and keeps newer destinations on late clear", () => {
  const { result } = renderHook(useReaderWindow);
  const { actions } = result.current;
  const review = {
    projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 4,
  };
  act(() => {
    actions.setCodePullRequestsOpen(true);
    actions.setSelectedProjectPullRequest(review);
  });
  expect(result.current.destination).toEqual({ page: "workspace", review });
  act(() => {
    actions.setProjectsListOpen(true);
    actions.setSelectedProjectPullRequest(undefined);
    actions.setCodePullRequestsOpen(false);
  });
  expect(result.current.destination).toEqual({ page: "projects" });
  act(() => actions.closeWorkspaceReaders());
  expect(result.current.destination).toEqual({ page: "workspace" });
});

it("leaves Settings for every destination, and stays there when a page closes behind it", () => {
  const { result } = renderHook(useReaderWindow);
  const { actions } = result.current;
  for (const go of [
    () => actions.showHome(),
    () => actions.setInboxOpen(true),
    () => actions.setInboxOpen(true),
    () => actions.setRailPlaceholder({ title: "Plugin page", message: "Not ready" }),
    () => actions.closeWorkspaceReaders(),
  ]) {
    closeSettings.mockClear();
    act(go);
    expect(closeSettings).toHaveBeenCalled();
  }
  act(() => actions.setInboxOpen(true));
  closeSettings.mockClear();
  act(() => {
    actions.setInboxOpen(false);
    actions.setGithubIssuesOpen(false);
    actions.setRailPlaceholder(undefined);
  });
  expect(result.current.destination.page).toBe("workspace");
  expect(closeSettings).not.toHaveBeenCalled();

  // Functional close on an open page behind Settings must not close Settings either.
  act(() => actions.setInboxOpen(true));
  closeSettings.mockClear();
  act(() => {
    actions.setInboxOpen((open) => !open);
  });
  expect(result.current.destination.page).toBe("workspace");
  expect(closeSettings).not.toHaveBeenCalled();
});

describe("readerPresentation table across all destinations, capabilities and overlays", () => {
  const reviewQuery = {
    projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  };

  interface Case {
    readonly name: string;
    readonly destination: Destination;
    readonly boardAvailable: boolean;
    readonly navigatorAvailable: boolean;
    readonly overlays?: WorkspaceSurfaceOverlays;
    readonly expected: {
      readonly page: Destination["page"];
      readonly pageOpen: boolean;
      readonly readerOpen: boolean;
      readonly threadsCovered: boolean;
      readonly composersCovered: boolean;
      readonly history: string | undefined;
      readonly sidebar: string | undefined;
      readonly activeSidebarDestination: string | undefined;
      readonly homeActive: boolean;
      readonly accountPageOpen: boolean;
      readonly workspacePage: string | undefined;
      readonly historyPage: string | undefined;
    };
  }

  const cases: ReadonlyArray<Case> = [
    {
      name: "uncovered workspace",
      destination: { page: "workspace" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: false,
        composersCovered: false,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "workspace with Project tab open selects Projects without covering panes",
      destination: { page: "workspace" },
      boardAvailable: true,
      navigatorAvailable: true,
      overlays: { projectTabOpen: true },
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: false,
        composersCovered: false,
        history: undefined,
        sidebar: "projects",
        activeSidebarDestination: "projects",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "projects",
        historyPage: "projects",
      },
    },
    {
      name: "Home covers panes, selects Home and records Home in history",
      destination: { page: "home" },
      boardAvailable: false,
      navigatorAvailable: false,
      expected: {
        page: "home",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "home",
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: true,
        accountPageOpen: false,
        workspacePage: "home",
        historyPage: "home",
      },
    },
    {
      name: "Review with Board enabled selects Board and preserves distinct Review history",
      destination: { page: "review" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "review",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "review",
        sidebar: "thread-board",
        activeSidebarDestination: "thread-board",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "review",
        historyPage: "review",
      },
    },
    {
      name: "Review with Board disabled selects Home and preserves distinct Review history",
      destination: { page: "review" },
      boardAvailable: false,
      navigatorAvailable: true,
      expected: {
        page: "review",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "review",
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: true,
        accountPageOpen: false,
        workspacePage: "review",
        historyPage: "review",
      },
    },
    {
      name: "Board when enabled covers panes and selects Board",
      destination: { page: "thread-board" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "thread-board",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "thread-board",
        sidebar: "thread-board",
        activeSidebarDestination: "thread-board",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "thread-board",
        historyPage: "thread-board",
      },
    },
    {
      name: "disabled Board cannot leave the workspace covered",
      destination: { page: "thread-board" },
      boardAvailable: false,
      navigatorAvailable: true,
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: false,
        composersCovered: false,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "Navigator when available covers panes without adding a history step",
      destination: { page: "navigator" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "navigator",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "disabled Navigator cannot leave the workspace covered",
      destination: { page: "navigator" },
      boardAvailable: true,
      navigatorAvailable: false,
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: false,
        composersCovered: false,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "disabled GitHub integration cannot leave the workspace covered",
      destination: { page: "github-issues" },
      boardAvailable: true,
      navigatorAvailable: true,
      overlays: { githubAvailable: false },
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: false,
        composersCovered: false,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "Archive covers panes, marks account page open and records Archive history",
      destination: { page: "archive" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "archive",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "archive",
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: true,
        workspacePage: "archive",
        historyPage: "archive",
      },
    },
    {
      name: "Artifact library covers panes and selects its sidebar destination",
      destination: { page: "artifact-library" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "artifact-library",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "artifact-library",
        sidebar: "artifact-library",
        activeSidebarDestination: "artifact-library",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "artifact-library",
        historyPage: "artifact-library",
      },
    },
    {
      name: "Image library covers panes and selects its sidebar destination",
      destination: { page: "image-library" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "image-library",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "image-library",
        sidebar: "image-library",
        activeSidebarDestination: "image-library",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "image-library",
        historyPage: "image-library",
      },
    },
    {
      name: "Placeholder covers panes without selecting a sidebar destination or history step",
      destination: {
        page: "placeholder",
        placeholder: { title: "Plugin", message: "Unavailable" },
      },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "placeholder",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "Automations covers panes and records Automations in history",
      destination: { page: "automations" },
      boardAvailable: true,
      navigatorAvailable: true,
      expected: {
        page: "automations",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "automations",
        sidebar: "automations",
        activeSidebarDestination: "automations",
        homeActive: false,
        accountPageOpen: false,
        workspacePage: "automations",
        historyPage: "automations",
      },
    },
    {
      name: "Settings over Home keeps workspacePage as Home while reporting Settings in front",
      destination: { page: "home" },
      boardAvailable: true,
      navigatorAvailable: true,
      overlays: { settingsOpen: true },
      expected: {
        page: "home",
        pageOpen: true,
        readerOpen: true,
        threadsCovered: true,
        composersCovered: true,
        history: "home",
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: true,
        workspacePage: "home",
        historyPage: "settings",
      },
    },
    {
      name: "Usage overlay covers threads and composers while leaving reader page uncovered",
      destination: { page: "workspace" },
      boardAvailable: true,
      navigatorAvailable: true,
      overlays: { usageOpen: true },
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: true,
        composersCovered: true,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
    {
      name: "Zen overlay covers threads and composers while leaving reader page uncovered",
      destination: { page: "workspace" },
      boardAvailable: true,
      navigatorAvailable: true,
      overlays: { zenActive: true },
      expected: {
        page: "workspace",
        pageOpen: false,
        readerOpen: false,
        threadsCovered: true,
        composersCovered: true,
        history: undefined,
        sidebar: undefined,
        activeSidebarDestination: undefined,
        homeActive: false,
        accountPageOpen: false,
        workspacePage: undefined,
        historyPage: undefined,
      },
    },
  ];

  it.each(cases)(
    "$name",
    ({ destination, boardAvailable, navigatorAvailable, overlays, expected }) => {
      const result = readerPresentation(destination, boardAvailable, navigatorAvailable, overlays);
      expect(result).toMatchObject(expected);
    },
  );

  it("keeps pageKey stable for updates on the same page and changes it on page switches", () => {
    const bareWorkspace = readerPresentation({ page: "workspace" }, true, true);
    const workspaceWithReview = readerPresentation(
      { page: "workspace", review: reviewQuery },
      true,
      true,
    );
    expect(workspaceWithReview.pageKey).toBe(bareWorkspace.pageKey);

    const placeholderA = readerPresentation(
      { page: "placeholder", placeholder: { title: "Plugin", message: "Loading" } },
      true,
      true,
    );
    const placeholderUpdated = readerPresentation(
      { page: "placeholder", placeholder: { title: "Plugin", message: "Ready" } },
      true,
      true,
    );
    expect(placeholderUpdated.pageKey).toBe(placeholderA.pageKey);

    const inbox = readerPresentation({ page: "inbox" }, true, true);
    const projects = readerPresentation({ page: "projects" }, true, true);
    expect(inbox.pageKey).not.toBe(projects.pageKey);
    expect(inbox.pageKey).not.toBe(bareWorkspace.pageKey);
  });
});
