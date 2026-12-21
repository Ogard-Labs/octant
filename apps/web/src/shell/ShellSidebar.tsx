import type { BotActivity } from "../bots/botStatus";
import type { EnvironmentSelection } from "@octant/client-runtime/environment-selection";
import type { FederatedHostState } from "@octant/client-runtime";
import { EnvironmentFilter } from "./EnvironmentFilter";
import type { SettingsDeepLink } from "@octant/contracts";
import type { ShellSettings, WindowWorkspace } from "@octant/contracts/shell";
import { enabledModes } from "@octant/domain/mode-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ResolvedSidebarBackground } from "@octant/theme/backgrounds";
import { NewThreadButton } from "./NewThreadButton";
import { House, Search, X } from "../ui/icons";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { AUTOMATION_CENTER_NAVIGATION_ENABLED } from "../automation/automationCenterGate";
import { AGENTS_CENTER_NAVIGATION_ENABLED } from "../agents/agentsCenterGate";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import {
  resolveSidebarContributions,
  type FirstPartyPluginComponentId,
} from "./contributionRegistry";
import { useFirstPartyPluginsEffective } from "./firstPartyPluginsEffective";
import { IconButton } from "./IconButton";
import { ModeSwitcher } from "./ModeSwitcher";
import { visibleModes, type VisibleMode } from "./workKind";
import { SidebarBackgroundLayer, type BackgroundFetcher } from "./SidebarBackgroundLayer";
import {
  SidebarSearchField,
  useSidebarSearchCursor,
  type SidebarThreadSearchModel,
} from "./SidebarThreadSearch";
import { SidebarRail, type SidebarRailProject } from "./SidebarRail";
import { useListPeek } from "./useListPeek";
import { SidebarMore } from "./SidebarMore";
import { RailAccount, SidebarProfile } from "./SidebarProfile";
import { SidebarWhatsNew, type SidebarWhatsNewProps } from "./SidebarWhatsNew";
import { SidebarNavigation, type SidebarNavigationProps } from "./SidebarNavigation";
import { SidebarScopeSlotContext } from "./sidebarScopeSlot";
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
  /** A page of the account menu (Archive) is open: the face marks it. */
  readonly accountCurrent?: boolean;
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
  /** Absent on a window that cannot enter Zen, which keeps the row off the menu. */
  readonly onOpenZen?: () => void;
  readonly onRetryChat?: () => void;
  readonly settings: ShellSettings;
  readonly workspace: WindowWorkspace;
  /**
   * Chooses Work or Code from the switch that heads the sidebar, above search.
   * Absent, or with one choice to offer, the head draws no switch.
   */
  readonly onSelectMode?: (mode: VisibleMode) => void;
  readonly onNewCoordinator?: () => void;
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
   * The search at the list's head, whose results stand in for the list while
   * it holds text. The app always passes one; absent draws no search.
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
  const searchShortcut = useActionShortcut("thread-search");
  const hostFirstPartyPluginsEffective = useFirstPartyPluginsEffective();
  const search = props.threadSearch;
  const searching = search !== undefined && search.query.trim() !== "";
  const searchCursor = useSidebarSearchCursor(search?.query ?? "");
  // Search stays tucked behind its header icon at rest so the sidebar head
  // stays compact, and expands inline on click, shortcut (`focusRequest`), or
  // while it holds a query; leaving or pressing Escape on an empty field
  // collapses it back into the head.
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [searchInUse, setSearchInUse] = useState(false);
  const [localFocusRequest, setLocalFocusRequest] = useState(0);
  const consumedFocusRequest = useRef(0);
  const handledFocusRequest = useRef(search?.focusRequest);
  // Hidden, the sidebar is the rail alone, and resting on Home shows the list
  // floating beside it.
  const peek = useListPeek(props.rail !== undefined && props.home !== undefined);
  useEffect(() => {
    if (search === undefined || search.focusRequest === handledFocusRequest.current) return;
    handledFocusRequest.current = search.focusRequest;
    setSearchExpanded(true);
    setSearchInUse(true);
    if (props.rail === undefined || peek.open) {
      setLocalFocusRequest((current) => current + 1);
    }
  }, [search?.focusRequest, search, props.rail, peek.open]);
  const searchVisible =
    search !== undefined && (searchExpanded || searchInUse || search.query !== "");
  const searchToggle = useRef<HTMLButtonElement>(null);
  const searchAction = searchVisible ? "Close search" : "Search threads";
  const handleSearchOpenChange = (open: boolean) => {
    setSearchInUse(open);
    if (!open && (search?.query ?? "") === "") {
      setSearchExpanded(false);
    }
  };
  // The results take the list's place and its scroll: the list is kept where
  // the person left it, and the results start at their top.
  const contentRef = useRef<HTMLDivElement>(null);
  const [scopeSlot, setScopeSlot] = useState<HTMLDivElement | null>(null);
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
  const modes = enabledModes(props.settings);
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
  // 2026-12-03). Inbox and Board are rows, or rail places, with a neutral
  // count; the stored switch for the tiles that once stood above the list is
  // not read (maintainer decision, 2026-12-07).
  const newThreadId = destinationLayout.rows.find((id) => NEW_THREAD_DESTINATIONS.has(id));
  const newThread = newThreadId === undefined ? undefined : navigationActions[newThreadId];
  const newThreadLabel =
    newThreadId === undefined ? undefined : sidebarNavigationDescriptor(newThreadId).label;
  const switchChoiceCount = visibleModes(modes).length;
  const destinationRows = destinationLayout.rows.filter((id) => !NEW_THREAD_DESTINATIONS.has(id));
  const secondaryActions = destinationLayout.menu.flatMap((descriptor) => {
    const action = navigationActions[descriptor.id];
    return action === undefined ? [] : [{ ...descriptor, onSelect: action }];
  });
  const moreActions = destinationLayout.more.flatMap((descriptor) => {
    const action = navigationActions[descriptor.id];
    return action === undefined ? [] : [{ ...descriptor, onSelect: action }];
  });
  // The rail lists places only: the Board is the one place Running, To review
  // and Done today live.
  const railDestinations = destinationRows.flatMap((id) => {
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
    current: props.accountCurrent === true,
    navigatorAvailable: props.navigatorAvailable === true,
    ...(props.onOpenArchive === undefined ? {} : { onOpenArchive: props.onOpenArchive }),
    onOpenNavigator: props.onOpenNavigator,
    onOpenSettings: props.onOpenSettings,
    ...(props.onOpenZen === undefined ? {} : { onOpenZen: props.onOpenZen }),
    profile: props.settings?.userProfile ?? defaultShellSettings().userProfile,
    ...(props.settingsShortcut === undefined ? {} : { settingsShortcut: props.settingsShortcut }),
    secondaryActions,
    customizeInMore: moreActions.length > 0,
  };
  const railAccount = (
    <RailAccount {...accountProps} usagePresentation={props.settings.sidebarUsagePresentation} />
  );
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
      {...railNavigator}
      destinations={railDestinations}
      {...(props.home === undefined
        ? {}
        : {
            home:
              props.rail === undefined
                ? props.home
                : {
                    ...props.home,
                    peek: {
                      onPointerEnter: peek.onPointerEnter,
                      onPointerLeave: peek.onPointerLeave,
                    },
                  },
          })}
      {...(projectsShown && navigationActions.projects !== undefined
        ? {
            onOpenProjects: navigationActions.projects,
            projectsActive: props.activeDestination === "projects",
          }
        : {})}
      {...(railMore === undefined ? {} : { more: railMore })}
      onOpenSettings={() => props.onOpenSettings()}
      account={railAccount}
      placement={props.rail === undefined ? "beside" : "collapsed"}
      projects={props.rail?.projects ?? []}
      {...railPinProps}
    />
  );
  // Peeking, the list stands beside the rail as it does beside an open one:
  // the rail keeps Home, the places, More and the person's face.
  const besideRail = props.railBeside === true || peek.open ? rail : null;
  // Beside the rail the sidebar would repeat what the rail already shows:
  // the places, Projects, and More all live in the rail, and the sidebar keeps
  // the threads and the Project list (which rides on the Projects entry).
  const sidebarRows =
    besideRail === null ? destinationRows : destinationRows.filter((id) => id === "projects");
  // The list's own header names the threads, so it stands over them: in the
  // head beside a rail, and under the destination rows when the rail is
  // folded into the sidebar (at 900 it sat over Inbox, To-dos and the rest).
  // While a search shows its results the rows are hidden, and so is the
  // header: search reads every thread whatever the view, so a view's name and
  // its filters over the results said something the results did not do. Its
  // slot stays mounted, so the list keeps its tools for when search ends.
  const scopeOverRows = besideRail === null && !searching;
  const scopeRow = (
    <div className="sidebar__head-row sidebar__head-scope" hidden={searching}>
      <div className="sidebar__head-scope-slot" data-octant-sidebar-scope ref={setScopeSlot} />
    </div>
  );
  const list = (
    <SidebarScopeSlotContext.Provider value={scopeSlot}>
      <aside
        aria-label="Octant sidebar"
        className={`sidebar${props.projectsDirectory === undefined ? "" : " sidebar--projects"}`}
        data-octant-sidebar
        {...(peek.open
          ? {
              "data-octant-sidebar-peek": "true",
              onClickCapture: (event: MouseEvent<HTMLElement>) => {
                // Choosing a thread, or starting one, is what the peek was for.
                if (
                  event.target instanceof Element &&
                  event.target.closest("[data-thread-id], .sidebar__new-thread") !== null
                )
                  peek.close();
              },
              onPointerEnter: peek.onPointerEnter,
              onPointerLeave: peek.onPointerLeave,
              ref: peek.listRef,
            }
          : {})}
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
            {(() => {
              const showModeRow = props.onSelectMode !== undefined && switchChoiceCount >= 2;
              const create =
                newThread === undefined || newThreadLabel === undefined ? null : (
                  <NewThreadButton
                    label={newThreadLabel}
                    navigationId={newThreadId}
                    onNewCoordinator={codeReady ? props.onNewCoordinator : undefined}
                    onNewThread={newThread}
                    presentation="toolbar"
                  />
                );
              const primaryActions = (
                <span className="sidebar__primary-actions">
                  {search === undefined || search.query !== "" ? null : (
                    <OctantTooltip
                      label={searchAction}
                      shortcut={searchVisible ? undefined : searchShortcut}
                    >
                      <OctantIconButton
                        aria-expanded={searchVisible}
                        ref={searchToggle}
                        label={searchAction}
                        className="sidebar__search-toggle"
                        onClick={() => {
                          if (searchVisible) {
                            searchToggle.current?.focus();
                            setSearchExpanded(false);
                            setSearchInUse(false);
                          } else {
                            setSearchExpanded(true);
                            setSearchInUse(true);
                            setLocalFocusRequest((current) => current + 1);
                          }
                        }}
                        onMouseDown={(event) => {
                          if (searchVisible) event.preventDefault();
                        }}
                        onPointerDown={(event) => {
                          if (searchVisible) event.preventDefault();
                        }}
                        title=""
                      >
                        {searchVisible ? (
                          <X aria-hidden="true" size={16} />
                        ) : (
                          <Search aria-hidden="true" size={16} />
                        )}
                        {/* Home joins the head when no rail stands beside it, and the
                            word would push the head onto a second row there. */}
                        {searchVisible ||
                        (props.home !== undefined && besideRail === null) ? null : (
                          <span>Search</span>
                        )}
                      </OctantIconButton>
                    </OctantTooltip>
                  )}
                  {props.home === undefined || besideRail !== null ? null : (
                    <IconButton
                      aria-current={props.home.active ? "page" : undefined}
                      data-navigation-id="home"
                      icon={House}
                      label="Home"
                      onClick={props.home.onOpen}
                    />
                  )}
                  {create}
                </span>
              );
              return (
                <div className="sidebar__head">
                  {showModeRow ? (
                    <div className="sidebar__head-mode">
                      <ModeSwitcher
                        activeMode={activeMode}
                        modes={modes}
                        onSelectMode={(mode) => {
                          if (mode !== "chat") props.onSelectMode?.(mode);
                        }}
                        presentation={props.settings.modeSwitcherPresentation}
                      />
                      {primaryActions}
                    </div>
                  ) : create !== null ||
                    search?.query === "" ||
                    (props.home !== undefined && besideRail === null) ? (
                    <div className="sidebar__head-mode">{primaryActions}</div>
                  ) : null}
                  {searchVisible && search !== undefined ? (
                    <div className="sidebar__head-row" data-search-open="true">
                      <SidebarSearchField
                        autoFocus={localFocusRequest > consumedFocusRequest.current}
                        cursor={searchCursor}
                        focusTick={localFocusRequest}
                        onAutoFocusConsumed={() => {
                          consumedFocusRequest.current = localFocusRequest;
                        }}
                        onOpenChange={handleSearchOpenChange}
                        onDismiss={() => searchToggle.current?.focus()}
                        search={search}
                      />
                    </div>
                  ) : null}
                  {scopeOverRows ? null : scopeRow}
                </div>
              );
            })()}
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
                {...(scopeOverRows ? { scope: scopeRow } : {})}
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
        </div>
        {props.projectsDirectory === undefined ? null : (
          <section aria-label="Projects sidebar" className="sidebar__projects-pane">
            {props.projectsDirectory}
          </section>
        )}
      </aside>
    </SidebarScopeSlotContext.Provider>
  );
  // One shape in both states, so the rail is the same element whether the list
  // beside it peeks or not, and the pointer resting on Home stays on it.
  return (
    <>
      {props.rail === undefined ? besideRail : rail}
      {props.rail === undefined || peek.open ? list : null}
    </>
  );
}
