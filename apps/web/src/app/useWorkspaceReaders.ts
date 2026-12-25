import type { CodeProjectPullRequestDetailQuery } from "@octant/contracts";
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { SidebarNavigationDescriptorId } from "../shell/navigationModel";
import type { WindowPage } from "../shell/windowHistory";

type ReaderPage =
  | Exclude<
      WindowPage,
      | "new-chat"
      | "new-work-thread"
      | "new-code-thread"
      | "decisions"
      | "plugins"
      // Settings stands over every page here and keeps the one it covers.
      | "settings"
    >
  | "navigator";
type Placeholder = { readonly title: string; readonly message: string };

// A Project review opens in the workspace dock. Going to any page or back
// to a thread releases that selection along with the previous page.
type Destination =
  | { readonly page: "workspace"; readonly review?: CodeProjectPullRequestDetailQuery }
  | { readonly page: "placeholder"; readonly placeholder: Placeholder }
  | { readonly page: ReaderPage };
const workspace: Destination = { page: "workspace" };

/** Derive pane coverage, drawer identity, sidebar selection and history together. */
export function readerPresentation(
  destination: Destination,
  boardAvailable: boolean,
  navigatorAvailable: boolean,
) {
  const requested = destination.page;
  const page =
    (requested === "thread-board" && !boardAvailable) ||
    (requested === "navigator" && !navigatorAvailable)
      ? "workspace"
      : requested;
  const history: Exclude<ReaderPage, "navigator"> | undefined =
    page === "workspace" || page === "navigator" || page === "placeholder" ? undefined : page;
  const sidebar: SidebarNavigationDescriptorId | undefined =
    history === "review"
      ? boardAvailable
        ? "thread-board"
        : undefined
      : history === "home" || history === "archive"
        ? undefined
        : history;
  return { page, history, sidebar };
}

/**
 * The reader surfaces take stable open/close callbacks. Scope every close to
 * its own page so a late capability check cannot dismiss a newer destination.
 * Going anywhere leaves Settings, which would otherwise cover the destination;
 * a page closing behind Settings does not.
 */
function readerActions(
  set: Dispatch<SetStateAction<Destination>>,
  setHomeOpen: Dispatch<SetStateAction<boolean>>,
  closeSettings: () => void,
) {
  const leaveHomeAndSettings = () => {
    setHomeOpen(false);
    closeSettings();
  };
  const toggle = (page: Exclude<ReaderPage, "home">) => (update: SetStateAction<boolean>) => {
    // From Home the target is always closed. Ignore a close intended for a different page.
    if (typeof update === "function" ? update(false) : update) leaveHomeAndSettings();
    set((current) => {
      const open = current.page === page;
      const next = typeof update === "function" ? update(open) : update;
      if (open === next) return current;
      return next ? { page } : workspace;
    });
  };
  return {
    showHome() {
      set(workspace);
      setHomeOpen(true);
      closeSettings();
    },
    closeWorkspaceReaders() {
      leaveHomeAndSettings();
      set(workspace);
    },
    setProjectsListOpen: toggle("projects"),
    setThreadBoardOpen: toggle("thread-board"),
    setCodePullRequestsOpen: toggle("pull-requests"),
    setInboxOpen: toggle("inbox"),
    setTodosOpen: toggle("todos"),
    setReviewOpen: toggle("review"),
    setGithubIssuesOpen: toggle("github-issues"),
    setLinearIssuesOpen: toggle("linear-issues"),
    setArchiveOpen: toggle("archive"),
    setAutomationCenterOpen: toggle("automations"),
    setAgentsCenterOpen: toggle("agents"),
    setArtifactLibraryOpen: toggle("artifact-library"),
    setImageLibraryOpen: toggle("image-library"),
    setNavigatorOpen: toggle("navigator"),
    setRailPlaceholder(update: SetStateAction<Placeholder | undefined>) {
      if ((typeof update === "function" ? update(undefined) : update) !== undefined)
        leaveHomeAndSettings();
      set((current) => {
        const value = current.page === "placeholder" ? current.placeholder : undefined;
        const next = typeof update === "function" ? update(value) : update;
        if (next === value) return current;
        return next === undefined ? workspace : { page: "placeholder", placeholder: next };
      });
    },
    setSelectedProjectPullRequest(
      update: SetStateAction<CodeProjectPullRequestDetailQuery | undefined>,
    ) {
      if ((typeof update === "function" ? update(undefined) : update) !== undefined)
        leaveHomeAndSettings();
      set((current) => {
        const value = current.page === "workspace" ? current.review : undefined;
        const next = typeof update === "function" ? update(value) : update;
        if (next === value) return current;
        return next === undefined ? workspace : { page: "workspace", review: next };
      });
    },
  };
}

// Home owns the launch and keyboard-focus return path in the window.
// Opening another destination always leaves it, including direct plugin actions.
export function useWorkspaceReaders(
  homeOpen: boolean,
  setHomeOpen: Dispatch<SetStateAction<boolean>>,
  closeSettings: () => void,
) {
  const [destination, set] = useState<Destination>(workspace);
  const latestCloseSettings = useRef(closeSettings);
  latestCloseSettings.current = closeSettings;
  const actions = useMemo(
    () => readerActions(set, setHomeOpen, () => latestCloseSettings.current()),
    [setHomeOpen],
  );
  return { destination: homeOpen ? { page: "home" as const } : destination, actions };
}
