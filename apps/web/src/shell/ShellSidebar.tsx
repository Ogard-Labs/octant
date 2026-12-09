import type { BotActivity } from "../bots/botStatus";
import type { EnvironmentSelection } from "@octant/client-runtime/environment-selection";
import type { FederatedHostState } from "@octant/client-runtime";
import { EnvironmentFilter } from "./EnvironmentFilter";
import { enabledModes } from "@octant/domain/mode-policy";
import type { SettingsDeepLink } from "@octant/contracts";
import type { ShellSettings, WindowWorkspace } from "@octant/contracts/shell";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ResolvedSidebarBackground } from "@octant/theme/backgrounds";
import { CircleHelp, House, Search, Settings, SquarePen } from "../ui/icons";
import { lazy, Suspense, useLayoutEffect, useRef, type ReactNode } from "react";
import { AUTOMATION_CENTER_NAVIGATION_ENABLED } from "../automation/automationCenterGate";
import { AGENTS_CENTER_NAVIGATION_ENABLED } from "../agents/agentsCenterGate";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import {
  resolveSidebarContributions,
  type FirstPartyPluginComponentId,
} from "./contributionRegistry";
import { useFirstPartyPluginsEffective } from "./firstPartyPluginsEffective";
import { IconButton } from "./IconButton";
import { ApplicationIdentity } from "./ApplicationIdentity";
import type { OctantHostBridge } from "./hostBridge";
import { ModeSwitcher } from "./ModeSwitcher";
import { visibleModes } from "./workKind";
import { SidebarBackgroundLayer, type BackgroundFetcher } from "./SidebarBackgroundLayer";
import { SidebarCountTiles, type SidebarTile } from "./SidebarCountTiles";
import {
  SidebarSearchField,
  useSidebarSearchCursor,
  type SidebarThreadSearchModel,
} from "./SidebarThreadSearch";
import { SidebarRail, type SidebarRailProject } from "./SidebarRail";
import type { VisibleMode } from "./workKind";
import { SidebarMore } from "./SidebarMore";
import { RailUsage } from "../usage/RailUsage";
import { RailAccount, SidebarProfile } from "./SidebarProfile";
import { SidebarWhatsNew, type SidebarWhatsNewProps } from "./SidebarWhatsNew";
import { SidebarNavigation, type SidebarNavigationProps } from "./SidebarNavigation";
import {
  layoutSidebarDestinations,
  sidebarNavigationDescriptor,
  type SidebarNavigationDescriptorId,
  type SidebarNavigationInput,
} from "./navigationModel";

// The results and their styles load with the first search, not with the
// window, which keeps the window's first load within its budget.
const SidebarSearchResultsList = lazy(() =>
  import("./SidebarSearchResultsList").then((module) => ({
    default: module.SidebarSearchResultsList,
  })),
);

export interface ShellSidebarProps {
  readonly applicationIdentity?: NonNullable<OctantHostBridge["applicationIdentity"]>;
  /** New thread's kept drafts, listed above the navigation until each is sent or discarded. */
  readonly drafts?: ReactNode;
  readonly backgroundCoveredByWorkspace?: boolean;
  readonly activeDestination?: SidebarNavigationProps["activeDestination"];
  /**
   * Overrides the Automation Center navigation gate.
   * Defaults to {@link AUTOMATION_CENTER_NAVIGATION_ENABLED}.
   */
  readonly automationsEnabled?: boolean;
  readonly agentsCenterEnabled?: boolean;
  /** Absent on a host that serves no library, which keeps the row off entirely. */
  readonly artifactLibraryAvailable?: boolean;
  readonly imageLibraryAvailable?: boolean;
  /**
   * The connected hosts this window gathers from, and which one is this
   * machine. Absent on a window with no federation, which hides the filter
   * rather than offering a menu with one row in it.
   */
  readonly environments?: {
    readonly hostStates: ReadonlyArray<FederatedHostState>;
    readonly selection: EnvironmentSelection;
    readonly localHostId?: string;
    readonly onSelectionChange: (next: EnvironmentSelection) => void;
  };
  readonly chatErrorMessage?: string;
  /**
   * Mode navigation is actions only. Thread rows for every mode are rendered by
   * `projectSection`, which groups them under their Project; a second list here
   * would show the same threads twice.
   */
  readonly chatNavigation?: Pick<SidebarNavigationProps, "actions">;
  readonly chatStatus?: "loading" | "disconnected" | "conflict-reload";
  readonly codeNavigation?: {
    readonly actions: SidebarNavigationProps["actions"];
  };
  readonly workNavigation?: {
    readonly actions: SidebarNavigationProps["actions"];
  };
  readonly onAddFolder: () => void;
  readonly onOpenArchive?: () => void;
  readonly onOpenNavigator: () => void;
  /** False in a window that has no Navigator, so the profile menu does not offer one. */
  readonly navigatorAvailable?: boolean;
  /** Navigator's rail icon: whether its panel is open, what it is doing, and the toggle. */
  readonly navigatorRail?: {
    readonly open: boolean;
    readonly activity: BotActivity;
    readonly onToggle: () => void;
  };
  readonly onOpenSettings: (deepLink?: SettingsDeepLink) => void;
  /** Opens the App-level thread Search overlay. */
  readonly onOpenSearch?: () => void;
  /** Absent on a window that cannot enter Zen, which keeps the row off the menu. */
  readonly onOpenZen?: () => void;
  readonly onRetryChat?: () => void;
  /** Chat and Work show as one Work mode; App resolves which kind it opens. */
  readonly onSelectMode: (mode: VisibleMode) => void;
  readonly settings: ShellSettings;
  readonly workspace: WindowWorkspace;
  readonly projectSection: ReactNode;
  /** The all-Projects collection shown as a second left sidebar. */
  readonly projectsDirectory?: ReactNode;
  readonly resolvedSidebarBackground?: ResolvedSidebarBackground | undefined;
  readonly backgroundFetcher?: BackgroundFetcher | undefined;
  /** Overrides bundled plugin activation so a disabled GitHub package can hide its rows. */
  readonly firstPartyPluginsEffective?: ReadonlyMap<FirstPartyPluginComponentId, boolean>;
  /** Snapshot `issues-read` availability. Absent or false hides the Issues row. */
  readonly githubIssuesReadAvailable?: boolean;
  /** Threads waiting on the user right now; mirrors the dock badge count. */
  readonly inboxCount?: number;
  /** Open to-dos not yet started, for the To-dos row's badge. */
  readonly todosCount?: number;
  /**
   * The current mode's counts for the Running, To review, and Done today
   * tiles, with where each one goes. Absent leaves those tiles out.
   */
  readonly countTiles?: {
    readonly running: number;
    readonly toReview: number;
    readonly doneToday: number;
    readonly onOpenRunning?: () => void;
    readonly onOpenReview?: () => void;
    readonly onOpenDone?: () => void;
  };
  /**
   * The search at the list's head, whose results stand in for the list while
   * it holds text. Absent keeps a Search icon that opens the full search.
   */
  readonly threadSearch?: SidebarThreadSearchModel;
  /**
   * The way back to the mode's start screen. It leads the places in either
   * rail and the sidebar's own actions, because the start screen has no row
   * of its own and leaving it used to strand the person.
   */
  readonly home?: { readonly onOpen: () => void; readonly active: boolean };
  /** Absent leaves the card out; the collapsed rail never draws it either way. */
  readonly whatsNew?: SidebarWhatsNewProps;
  /**
   * Projects pinned to the icon rail, resolved against the Projects that
   * exist, and the way to unpin one from its tile. Either rail placement
   * draws them.
   */
  readonly railPins?: {
    readonly projects: ReadonlyArray<SidebarRailProject>;
    readonly onUnpin: (projectId: string) => void;
  };
  /**
   * Whether the rail stands beside the open sidebar. It then carries the
   * destinations and counts, and the sidebar keeps its head, the threads and
   * the Projects.
   */
  readonly railBeside?: boolean;
  /**
   * Present while the sidebar is hidden and the rail stays: the rail is then
   * all that is drawn, from the same destinations and counts, with these
   * Projects after it.
   */
  readonly rail?: {
    readonly projects: ReadonlyArray<SidebarRailProject>;
  };
  /** The host's own key for Settings; absent where no key opens it. */
  readonly settingsShortcut?: string;
}

const NEW_THREAD_DESTINATIONS = new Set(["new-chat", "new-code-thread", "new-work-thread"]);

export function ShellSidebar(props: ShellSidebarProps) {
  const newThreadShortcut = useActionShortcut("new-thread");
  const threadSearchShortcut = useActionShortcut("thread-search");
  const hostFirstPartyPluginsEffective = useFirstPartyPluginsEffective();
  const modes = enabledModes(props.settings);
  // The search field is always shown at the list's head. The stored
  // `sidebarSearchPresentation` chose between an icon and a field; it has
  // nothing left to choose and is no longer read.
  const search = props.threadSearch;
  const searching = search !== undefined && search.query.trim() !== "";
  const searchCursor = useSidebarSearchCursor(search?.query ?? "");
  // The results take the list's place and its scroll: the list is kept where
  // the person left it, and the results start at their top.
  const contentRef = useRef<HTMLDivElement>(null);
  const browseScrollTop = useRef(0);
  const wasSearching = useRef(searching);
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null || searching === wasSearching.current) return;
    wasSearching.current = searching;
    if (searching) {
      browseScrollTop.current = content.scrollTop;
      content.scrollTop = 0;
    } else {
      content.scrollTop = browseScrollTop.current;
    }
  }, [searching]);
  const activeMode = props.workspace.activeMode;
  const chatReady = activeMode === "chat" && props.chatNavigation !== undefined;
  const codeReady = activeMode === "code" && props.codeNavigation !== undefined;
  const workReady = activeMode === "work" && props.workNavigation !== undefined;
  const codeActions = codeReady ? props.codeNavigation.actions : {};
  const workActions = workReady ? props.workNavigation.actions : {};
  const sidebarContributions = resolveSidebarContributions(
    activeMode,
    props.firstPartyPluginsEffective ?? hostFirstPartyPluginsEffective,
  );
  const chatStatusMessage =
    activeMode !== "chat"
      ? undefined
      : (props.chatErrorMessage ??
        (props.chatStatus === "loading"
          ? "Connecting to Chat…"
          : props.chatStatus === "conflict-reload"
            ? "Reloading Chat…"
            : props.chatStatus === "disconnected"
              ? "Chat is disconnected."
              : undefined));
  const navigationActions = {
    ...(chatReady ? props.chatNavigation.actions : {}),
    ...codeActions,
    ...workActions,
  };
  const navigationInput: SidebarNavigationInput = {
    activeMode,
    inbox: navigationActions.inbox === undefined ? "unavailable" : "available",
    todos: navigationActions.todos === undefined ? "unavailable" : "available",
    artifactLibrary: props.artifactLibraryAvailable === false ? "unavailable" : "available",
    imageLibrary: props.imageLibraryAvailable === true ? "available" : "unavailable",
    automationsEnabled: props.automationsEnabled ?? AUTOMATION_CENTER_NAVIGATION_ENABLED,
    agentsCenterEnabled: props.agentsCenterEnabled ?? AGENTS_CENTER_NAVIGATION_ENABLED,
    createThread:
      chatReady ||
      codeActions["new-code-thread"] !== undefined ||
      workActions["new-work-thread"] !== undefined
        ? "available"
        : "unavailable",
    plugins: "available",
    projects: "available",
    pullRequests:
      codeActions["pull-requests"] === undefined || !sidebarContributions.has("pull-requests")
        ? "unavailable"
        : "available",
    githubIssues:
      codeActions["github-issues"] === undefined ||
      !sidebarContributions.has("github-issues") ||
      props.githubIssuesReadAvailable !== true
        ? "unavailable"
        : "available",
    linearIssues:
      codeActions["linear-issues"] === undefined || !sidebarContributions.has("linear-issues")
        ? "unavailable"
        : "available",
    threadBoard:
      (codeActions["thread-board"] !== undefined || workActions["thread-board"] !== undefined) &&
      sidebarContributions.has("thread-board")
        ? "available"
        : "unavailable",
  };
  const navigationCounts: Partial<Record<SidebarNavigationDescriptorId, number>> | undefined =
    (props.inboxCount ?? 0) === 0 && (props.todosCount ?? 0) === 0
      ? undefined
      : {
          ...(props.inboxCount === undefined || props.inboxCount === 0
            ? {}
            : { inbox: props.inboxCount }),
          ...(props.todosCount === undefined || props.todosCount === 0
            ? {}
            : { todos: props.todosCount }),
        };
  const destinationLayout = layoutSidebarDestinations({
    activeMode,
    customization: props.settings.sidebarDestinations,
    input: navigationInput,
    moreEnabled: props.settings.sidebarMoreEnabled,
  });
  // New thread is the button in the sidebar's head and nowhere else in the
  // list: a row under it said the same thing with the same icon (maintainer,
  // 2026-12-03). With the tiles on, Inbox and Board each have a tile that goes
  // where their row went.
  const newThreadId = destinationLayout.rows.find((id) => NEW_THREAD_DESTINATIONS.has(id));
  const newThread = newThreadId === undefined ? undefined : navigationActions[newThreadId];
  const newThreadLabel =
    newThreadId === undefined ? undefined : sidebarNavigationDescriptor(newThreadId).label;
  const tilesShown = props.settings.sidebarCountTiles && props.countTiles !== undefined;
  const destinationRows = destinationLayout.rows.filter(
    (id) =>
      !NEW_THREAD_DESTINATIONS.has(id) &&
      !(tilesShown && (id === "inbox" || id === "thread-board")),
  );
  const boardAction = navigationActions["thread-board"];
  const tiles: ReadonlyArray<SidebarTile> =
    !tilesShown || props.countTiles === undefined
      ? []
      : [
          {
            id: "inbox",
            count: props.inboxCount ?? 0,
            ...(navigationActions.inbox === undefined ? {} : { onSelect: navigationActions.inbox }),
            active: props.activeDestination === "inbox",
          },
          {
            id: "running",
            count: props.countTiles.running,
            ...((props.countTiles.onOpenRunning ?? boardAction) === undefined
              ? {}
              : { onSelect: props.countTiles.onOpenRunning ?? boardAction }),
            // Never active: the tile opens the whole Board, which shows every
            // status column. Lit on the Board, it claimed a Running filter
            // that was not applied.
          },
          {
            id: "review",
            count: props.countTiles.toReview,
            ...(props.countTiles.onOpenReview === undefined
              ? {}
              : { onSelect: props.countTiles.onOpenReview }),
          },
          {
            id: "done",
            count: props.countTiles.doneToday,
            ...(props.countTiles.onOpenDone === undefined
              ? {}
              : { onSelect: props.countTiles.onOpenDone }),
          },
        ];
  const secondaryActions = destinationLayout.menu.flatMap((descriptor) => {
    const action = navigationActions[descriptor.id];
    return action === undefined ? [] : [{ ...descriptor, onSelect: action }];
  });
  const moreActions = destinationLayout.more.flatMap((descriptor) => {
    const action = navigationActions[descriptor.id];
    return action === undefined ? [] : [{ ...descriptor, onSelect: action }];
  });
  // The rail lists places only. Running, To review and Done today are views of
  // the Board, and three look-alike count icons made the rail the busiest
  // column in the window, so the rail keeps the Inbox tile and draws the Board
  // as the one place those statuses live. The open sidebar keeps all four.
  const railTiles = tiles.filter((tile) => tile.id === "inbox");
  const railRows = destinationLayout.rows.filter(
    (id) => !NEW_THREAD_DESTINATIONS.has(id) && !(tilesShown && id === "inbox"),
  );
  const railDestinations = railRows.flatMap((id) => {
    const action = navigationActions[id];
    return id === "projects" || action === undefined
      ? []
      : [
          {
            id,
            label: sidebarNavigationDescriptor(id).label,
            onSelect: action,
            active: props.activeDestination === id,
            ...(navigationCounts?.[id] === undefined ? {} : { count: navigationCounts[id] }),
          },
        ];
  });
  const customizeSidebar = () =>
    props.onOpenSettings({ section: "appearance", setting: "sidebar-destinations" });
  // Projects is a rail place like the others when the person keeps it shown;
  // its own action stays out of the destination list so it sits under the
  // rule after them, with More.
  const projectsShown =
    destinationRows.includes("projects") && navigationActions.projects !== undefined;
  // The More menu is the only way to the menu-only destinations once they have
  // left the account menu, so either rail carries it.
  const railMore =
    moreActions.length === 0 ? undefined : (
      <SidebarMore
        {...(props.activeDestination === undefined
          ? {}
          : { activeDestination: props.activeDestination })}
        items={moreActions}
        onCustomizeSidebar={customizeSidebar}
        presentation="rail"
      />
    );
  const railPinProps =
    props.railPins === undefined
      ? {}
      : { pinnedProjects: props.railPins.projects, onUnpinProject: props.railPins.onUnpin };
  const accountProps = {
    navigatorAvailable: props.navigatorAvailable === true,
    ...(props.onOpenArchive === undefined ? {} : { onOpenArchive: props.onOpenArchive }),
    onOpenNavigator: props.onOpenNavigator,
    onOpenSettings: props.onOpenSettings,
    ...(props.onOpenZen === undefined ? {} : { onOpenZen: props.onOpenZen }),
    profile: props.settings?.userProfile ?? defaultShellSettings().userProfile,
    ...(props.settingsShortcut === undefined ? {} : { settingsShortcut: props.settingsShortcut }),
    secondaryActions,
  };
  const railAccount = <RailAccount {...accountProps} />;
  // Above the face, the way the foot reads: what is left, then who it is.
  const railUsage = <RailUsage onOpenUsage={() => props.onOpenSettings({ section: "usage" })} />;
  const railNavigator =
    props.navigatorAvailable === true && props.navigatorRail !== undefined
      ? {
          navigator: {
            onToggle: props.navigatorRail.onToggle,
            open: props.navigatorRail.open,
            activity: props.navigatorRail.activity,
          },
        }
      : {};
  // One rail, whichever way the sidebar is: only what follows More differs.
  const rail = (
    <SidebarRail
      activeMode={activeMode}
      {...railNavigator}
      destinations={railDestinations}
      {...(props.home === undefined ? {} : { home: props.home })}
      modes={modes}
      {...(projectsShown && navigationActions.projects !== undefined
        ? {
            onOpenProjects: navigationActions.projects,
            projectsActive: props.activeDestination === "projects",
          }
        : {})}
      {...(railMore === undefined ? {} : { more: railMore })}
      onOpenSettings={() => props.onOpenSettings()}
      account={railAccount}
      usage={railUsage}
      onSelectMode={props.onSelectMode}
      placement={props.rail === undefined ? "beside" : "collapsed"}
      projects={props.rail?.projects ?? []}
      {...railPinProps}
      tiles={railTiles}
    />
  );
  if (props.rail !== undefined) return rail;
  const besideRail = props.railBeside === true ? rail : null;
  // Beside the rail the sidebar would repeat what the rail already shows:
  // the places, Projects, and More all live in the rail, and the sidebar keeps
  // the threads and the Project list (which rides on the Projects entry).
  const sidebarTiles = besideRail === null ? tiles : [];
  const sidebarRows =
    besideRail === null ? destinationRows : destinationRows.filter((id) => id === "projects");
  return (
    <>
      {besideRail}
      <aside
        aria-label="Octant sidebar"
        className={`sidebar${props.projectsDirectory === undefined ? "" : " sidebar--projects"}`}
        data-octant-sidebar
      >
        {props.backgroundCoveredByWorkspace !== true &&
        props.resolvedSidebarBackground !== undefined &&
        props.backgroundFetcher !== undefined ? (
          <SidebarBackgroundLayer
            resolved={props.resolvedSidebarBackground}
            fetcher={props.backgroundFetcher}
          />
        ) : null}
        <div className="sidebar__primary">
          <div className="sidebar__content" data-octant-sidebar-content ref={contentRef}>
            {props.environments === undefined || props.environments.hostStates.length < 2 ? null : (
              <EnvironmentFilter
                hostStates={props.environments.hostStates}
                {...(props.environments.localHostId === undefined
                  ? {}
                  : { localHostId: props.environments.localHostId })}
                onSelectionChange={props.environments.onSelectionChange}
                selection={props.environments.selection}
              />
            )}
            {/* The list's head is two rows. The first finds and starts: the
                thread search, always shown, then New thread. The second says
                what the list shows: the Project scope and the view control,
                which the list hands up into the slot, and the mode switch at
                the row's end. Home is on the rail; a sidebar with no rail
                beside it keeps Home here, because the start screen has no
                row of its own. */}
            <div className="sidebar__head">
              <div className="sidebar__head-row">
                {search === undefined ? (
                  <OctantTooltip label="Search" shortcut={threadSearchShortcut}>
                    <IconButton
                      data-navigation-id="search"
                      icon={Search}
                      iconSize={20}
                      label="Search"
                      onClick={props.onOpenSearch}
                      title=""
                    />
                  </OctantTooltip>
                ) : (
                  <SidebarSearchField cursor={searchCursor} search={search} />
                )}
                <span className="sidebar__primary-actions">
                  {props.home === undefined || besideRail !== null ? null : (
                    <IconButton
                      aria-current={props.home.active ? "page" : undefined}
                      data-navigation-id="home"
                      icon={House}
                      iconSize={20}
                      label="Home"
                      onClick={props.home.onOpen}
                    />
                  )}
                  {newThread === undefined || newThreadLabel === undefined ? null : (
                    <OctantTooltip label={newThreadLabel} shortcut={newThreadShortcut}>
                      <IconButton
                        className="sidebar__new-thread"
                        data-navigation-id={newThreadId}
                        icon={SquarePen}
                        iconSize={20}
                        label={newThreadLabel}
                        onClick={() => newThread()}
                        // The tooltip names the button; a native title would say it twice.
                        title=""
                      />
                    </OctantTooltip>
                  )}
                </span>
              </div>
              <div className="sidebar__head-row sidebar__head-scope">
                <div className="sidebar__head-scope-slot" data-octant-sidebar-scope />
                {visibleModes(modes).length > 1 ? (
                  <ModeSwitcher
                    activeMode={props.workspace.activeMode}
                    modes={modes}
                    onSelectMode={(mode) => {
                      if (mode !== "chat") props.onSelectMode(mode);
                    }}
                    presentation={props.settings.modeSwitcherPresentation}
                  />
                ) : null}
              </div>
            </div>
            {searching && search?.results !== undefined ? (
              <Suspense fallback={null}>
                <SidebarSearchResultsList
                  cursor={searchCursor}
                  results={search.results}
                  search={search}
                />
              </Suspense>
            ) : null}
            {/* Kept while the results show, so each Project's fold, the
                scroll, and the view the list reports to the search stay. */}
            <div className="sidebar__browse" hidden={searching}>
              {sidebarTiles.length === 0 ? null : <SidebarCountTiles tiles={sidebarTiles} />}
              {props.drafts}
              <SidebarNavigation
                {...(props.activeDestination === undefined
                  ? {}
                  : { activeDestination: props.activeDestination })}
                actions={navigationActions}
                {...(navigationCounts === undefined ? {} : { counts: navigationCounts })}
                input={navigationInput}
                {...(moreActions.length === 0 || besideRail !== null
                  ? {}
                  : {
                      more: (
                        <SidebarMore
                          {...(props.activeDestination === undefined
                            ? {}
                            : { activeDestination: props.activeDestination })}
                          items={moreActions}
                          onCustomizeSidebar={customizeSidebar}
                        />
                      ),
                    })}
                projectSection={
                  props.projectsDirectory === undefined ? props.projectSection : undefined
                }
                projectsRowInRail={besideRail !== null}
                rows={sidebarRows}
              />
            </div>
            {chatStatusMessage === undefined ? null : (
              <div
                className="project-nav__status sidebar__chat-status"
                role={
                  props.chatErrorMessage !== undefined || props.chatStatus === "disconnected"
                    ? "alert"
                    : "status"
                }
              >
                <span>{chatStatusMessage}</span>
                {props.chatStatus === "disconnected" ? (
                  <OctantButton onClick={props.onRetryChat} type="button" variant="ghost">
                    Retry Chat
                  </OctantButton>
                ) : null}
                {props.chatErrorMessage === undefined ? null : (
                  <OctantButton
                    onClick={() => props.onOpenSettings({ section: "chat-work" })}
                    type="button"
                    variant="ghost"
                  >
                    Open Chat settings
                  </OctantButton>
                )}
              </div>
            )}
            {props.whatsNew === undefined ? null : <SidebarWhatsNew {...props.whatsNew} />}
            {/* Beside the rail the person's face is the rail's foot; a second
                one here said the same thing twice. */}
            {besideRail === null ? <SidebarProfile {...accountProps} /> : null}
          </div>
          {/* The list's last row, and outside the part that scrolls: which app
              this is never moves, and heads nothing. Quiet utility actions sit
              at the trailing edge so the footer aligns with the rail's bottom row. */}
          {props.applicationIdentity === undefined ? null : (
            <div className="sidebar__application-identity">
              <ApplicationIdentity productName={props.applicationIdentity.productName} />
              <div className="sidebar__footer-actions">
                <OctantTooltip label="Keyboard shortcuts">
                  <IconButton
                    className="sidebar__footer-button"
                    icon={CircleHelp}
                    label="Keyboard shortcuts"
                    onClick={() => props.onOpenSettings({ section: "keybindings" })}
                    title=""
                  />
                </OctantTooltip>
                <OctantTooltip
                  label="Open settings"
                  {...(props.settingsShortcut === undefined
                    ? {}
                    : { shortcut: props.settingsShortcut })}
                >
                  <IconButton
                    className="sidebar__footer-button"
                    icon={Settings}
                    label="Open settings"
                    onClick={() => props.onOpenSettings()}
                    title=""
                  />
                </OctantTooltip>
              </div>
            </div>
          )}
        </div>
        {props.projectsDirectory === undefined ? null : (
          <section aria-label="Projects sidebar" className="sidebar__projects-pane">
            {props.projectsDirectory}
          </section>
        )}
      </aside>
    </>
  );
}
