import { decodeProjectId } from "@octant/contracts/projects";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { readerPresentation, useWorkspaceReaders } from "./useWorkspaceReaders";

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
});

it("keeps coverage, history and the selected sidebar row in agreement", () => {
  expect(readerPresentation({ page: "review" }, true, true)).toEqual({
    page: "review",
    history: "review",
    sidebar: "thread-board",
  });
  expect(readerPresentation({ page: "review" }, false, true).sidebar).toBeUndefined();
  expect(readerPresentation({ page: "thread-board" }, false, true).page).toBe("workspace");
  expect(readerPresentation({ page: "navigator" }, true, false).page).toBe("workspace");
  expect(readerPresentation({ page: "automations" }, true, true).history).toBe("automations");
  expect(readerPresentation({ page: "home" }, false, false).history).toBe("home");
});
