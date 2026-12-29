import type { CodeProjectPullRequestDetailQuery } from "@octant/contracts";
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { SidebarNavigationDescriptorId } from "../shell/navigationModel";
import type { WindowPage } from "../shell/windowHistory";

export type ReaderPage =
  | Exclude<
      WindowPage,
      | "new-thread"
      | "decisions"
      | "plugins"
      // Settings stands over every page here and keeps the one it covers.
      | "settings"
    >
  | "navigator";

export type Placeholder = { readonly title: string; readonly message: string };

// A Project review opens in the workspace dock. Going to any page or back
// to a thread releases that selection along with the previous page.
export type Destination =
  | { readonly page: "workspace"; readonly review?: CodeProjectPullRequestDetailQuery }
  | { readonly page: "placeholder"; readonly placeholder: Placeholder }
  | { readonly page: ReaderPage };

const workspace: Destination = { page: "workspace" };

export interface WorkspaceSurfaceOverlays {
  readonly settingsOpen?: boolean;
  readonly usageOpen?: boolean;
  readonly zenActive?: boolean;
  readonly projectTabOpen?: boolean;
  readonly githubAvailable?: boolean;
}

export interface WorkspaceSurfacePresentation {
  /** Effective reader page after capability checks ("workspace" when none). */
  readonly page: Destination["page"];
  /** Stable page identity for boundary resets and drawer dismissal; unchanged by in-page updates. */
  readonly pageKey: Destination["page"];
  /** Whether an effective reader page is open in the primary workspace layer. */
  readonly pageOpen: boolean;
  /** Whether a reader page or Settings covers the workspace panes. */
  readonly readerOpen: boolean;
  /** Whether any reader page or overlay (Settings, Usage, Zen) covers workspace threads. */
  readonly threadsCovered: boolean;
  /** Whether workspace composers behind a covering page or overlay must ignore unfocused chords. */
  readonly composersCovered: boolean;
  /** History entry for the effective reader page itself (excludes workspace, navigator, placeholder). */
  readonly history: Exclude<ReaderPage, "navigator"> | undefined;
  /** Sidebar destination selected under Settings (including an active Project tab when uncovered). */
  readonly sidebar: SidebarNavigationDescriptorId | undefined;
  /** Sidebar destination highlighted in the UI (cleared while Settings stands in front). */
  readonly activeSidebarDestination: SidebarNavigationDescriptorId | undefined;
  /** Whether Home is highlighted on the rail/sidebar (including Review when Board is disabled). */
  readonly homeActive: boolean;
  /** Whether an account-menu page (Archive or Settings) is in front. */
  readonly accountPageOpen: boolean;
  /** Effective page under Settings for window history and Back return. */
  readonly workspacePage: WindowPage | undefined;
  /** Effective page for window history (Settings when open, else workspacePage). */
  readonly historyPage: WindowPage | undefined;
  /** Foreground surface identity for page-scoped transient notices. */
  readonly noticeSurface: string | undefined;
}

/**
 * Derive effective page identity, coverage, drawer/reset identity, sidebar
 * selection and window history once from the typed destination, capability
 * checks and overlays.
 */
export function readerPresentation(
  destination: Destination,
  boardAvailable: boolean,
  navigatorAvailable: boolean,
  overlays: WorkspaceSurfaceOverlays = {},
): WorkspaceSurfacePresentation {
  const settingsOpen = overlays.settingsOpen === true;
  const usageOpen = overlays.usageOpen === true;
  const zenActive = overlays.zenActive === true;
  const projectTabOpen = overlays.projectTabOpen === true;
  const githubAvailable = overlays.githubAvailable !== false;

  const requested = destination.page;
  const page: Destination["page"] =
    (requested === "thread-board" && !boardAvailable) ||
    (requested === "navigator" && !navigatorAvailable) ||
    (requested === "github-issues" && !githubAvailable)
      ? "workspace"
      : requested;

  const pageOpen = page !== "workspace";
  const readerOpen = pageOpen || settingsOpen;
  const threadsCovered = readerOpen || usageOpen || zenActive;
  const composersCovered = threadsCovered;

  const history: Exclude<ReaderPage, "navigator"> | undefined =
    page === "workspace" || page === "navigator" || page === "placeholder" ? undefined : page;

  // Review keeps its existing selection mapping: Board when Board is enabled,
  // Home when Board is disabled, while remaining its own history entry.
  const readerSidebar: SidebarNavigationDescriptorId | undefined =
    history === "review"
      ? boardAvailable
        ? "thread-board"
        : undefined
      : history === "home" || history === "archive"
        ? undefined
        : history;

  const sidebar: SidebarNavigationDescriptorId | undefined =
    !pageOpen && projectTabOpen ? "projects" : readerSidebar;

  const activeSidebarDestination = settingsOpen ? undefined : sidebar;
  const homeActive = !settingsOpen && (page === "home" || (page === "review" && !boardAvailable));
  const accountPageOpen = page === "archive" || settingsOpen;
  const workspacePage: WindowPage | undefined = history ?? sidebar;
  const historyPage: WindowPage | undefined = settingsOpen ? "settings" : workspacePage;
  const noticeSurface: string | undefined = zenActive
    ? "zen"
    : settingsOpen
      ? "settings"
      : usageOpen
        ? "usage"
        : pageOpen
          ? page
          : activeSidebarDestination;

  return {
    page,
    pageKey: page,
    pageOpen,
    readerOpen,
    threadsCovered,
    composersCovered,
    history,
    sidebar,
    activeSidebarDestination,
    homeActive,
    accountPageOpen,
    workspacePage,
    historyPage,
    noticeSurface,
  };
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
  currentState: () => { readonly homeOpen: boolean; readonly destination: Destination },
) {
  const leaveHomeAndSettings = () => {
    setHomeOpen(false);
    closeSettings();
  };
  const toggle = (page: Exclude<ReaderPage, "home">) => (update: SetStateAction<boolean>) => {
    const snapshot = currentState();
    // From Home the target is always closed. Ignore a close intended for a different page.
    const currentlyOpen = !snapshot.homeOpen && snapshot.destination.page === page;
    const opens = typeof update === "function" ? update(currentlyOpen) : update;
    if (opens) leaveHomeAndSettings();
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
      const snapshot = currentState();
      const currentValue =
        !snapshot.homeOpen && snapshot.destination.page === "placeholder"
          ? snapshot.destination.placeholder
          : undefined;
      if ((typeof update === "function" ? update(currentValue) : update) !== undefined)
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
      const snapshot = currentState();
      const currentValue =
        !snapshot.homeOpen && snapshot.destination.page === "workspace"
          ? snapshot.destination.review
          : undefined;
      if ((typeof update === "function" ? update(currentValue) : update) !== undefined)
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
  const latestState = useRef({ homeOpen, destination });
  latestState.current = { homeOpen, destination };
  const actions = useMemo(
    () =>
      readerActions(
        set,
        setHomeOpen,
        () => latestCloseSettings.current(),
        () => latestState.current,
      ),
    [setHomeOpen],
  );
  return { destination: homeOpen ? { page: "home" as const } : destination, actions };
}
