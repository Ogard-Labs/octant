import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { OpenThread } from "../navigation/routes";
import { RESTRICTED_REMOTE_SESSION } from "@octant/client-runtime";
import { presentStaleHostSecurity } from "@octant/domain";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { space } from "../../design-system";
import { livePlaceListState, usePlaceList } from "../navigation/placeListState";
import { SIDEBAR_FOOT_CLEARANCE } from "../navigation/columns";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { SidebarHeader } from "../navigation/SidebarHeader";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useLastContact } from "../hosts/useLastContact";
import { useMobileSession } from "../session/MobileSessionContext";
import { IconButton } from "../ui/IconButton";
import {
  collectionActivityId,
  collectionRows,
  memberView,
  projectActivityId,
  type CollectionMember,
} from "./threadCollections";
import { ThreadViewsSheet } from "./ThreadViewsSheet";
import { ADD_PROJECT_COPY } from "../projects/addProjectCopy";
import { AddProjectSheet } from "../projects/AddProjectSheet";
import { useProjectComputers } from "../projects/useProjectComputers";
import { useThreadArrangementChoice, useThreadFolders } from "./useThreadFolders";
import { useThreadViews } from "./useThreadViews";
import { ChoicePill } from "../ui/ChoicePill";
import { FilterWord } from "../ui/FilterWord";
import { FILTER_WORD, filterLine } from "../ui/filterLine";
import type { MoreMenuSection } from "../ui/MoreMenu";
import type { MobileIconName } from "../ui/symbols";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { searchHitsBesideList, threadMatchesQuery } from "./agentsListPresentation";
import { EmptyPlace } from "../ui/EmptyPlace";
import { useMobileThreadActions, useMobileThreads } from "./MobileThreadsContext";
import { useFollowThreadList } from "./useFollowThreadList";
import { useNewThread } from "./NewThreadContext";
import { useMinute } from "./useMinute";
import { SearchProgress, useTranscriptSearch } from "./TranscriptSearch";
import { SearchPill } from "./SearchPill";
import { ThreadListNotices } from "./ThreadListNotices";
import { AwayRecap } from "./AwayRecap";
import { ThreadUndo } from "./ThreadUndo";
import { ThreadList } from "./ThreadList";
import { runsOnSeveralComputers } from "./threadRowPresentation";
import { useThreadSelection } from "./useThreadSelection";
import { filterThreads, type ThreadRoleFilter } from "./threadFilters";
import {
  arrangeMobileThreads,
  drawsGroupHeading,
  flattenThreadGroups,
  foldsGroup,
  shownArrangement,
  threadRowKey,
  type ThreadListItem,
  type MobileThreadArrangement,
} from "./threadArrangement";
import { ScreenBody } from "../navigation/ScreenBody";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { ProjectActionsSheet } from "../surfaces/ProjectActionsSheet";
import { IncomingMoveCards } from "../surfaces/ThreadMoveRequestCards";
import { SkeletonRows } from "../ui/SkeletonRows";
import { useRemoteSessionStanding } from "./useRemoteSessionStanding";
import { t, tShared } from "../language/translate";

const VIEWS_GLYPH = 20;
/** What the button's touch size adds on each side of its glyph. */
const VIEWS_GLYPH_ROOM = (FILTER_WORD.height - VIEWS_GLYPH) / 2;

/** More choices than this stand in a menu of their own, so the first menu fits the screen. */
const MENU_ROOM = 6;

const THREAD_ROLE_OPTIONS = [
  { id: "all", label: MOBILE_COPY.allThreads },
  { id: "coordinators", label: t("Coordinators") },
] as const;

/** Text, folder and checkout threads from every paired computer, in one list. */
export function ThreadsScreen(props: {
  readonly onOpenOverview?: (() => void) | undefined;
  readonly onOpenActivity?: ((viewId?: string) => void) | undefined;
  readonly onQuickOpen?: (initial?: string) => void;
  readonly searchFocusNonce?: number | undefined;
  readonly arrangement: MobileThreadArrangement;
  readonly onSelectArrangement: (arrangement: MobileThreadArrangement) => void;
  readonly role: ThreadRoleFilter;
  readonly onSelectRole: (role: ThreadRoleFilter) => void;
  /** Opens To-dos from the place's bar; absent where the list has no bar of its own. */
  readonly onOpenArtifacts?: (() => void) | undefined;
  readonly onOpenTodos?: (() => void) | undefined;
  readonly onOpenAutomations?: (() => void) | undefined;
  /** Opens a thread; a message search hit also names the turn to scroll to. */
  readonly onOpenThread: OpenThread;
  /** Opens the Archived page: on the phone's stack, or the iPad's stage from its sidebar. */
  readonly onOpenArchived?: (() => void) | undefined;
  /** Rendered inside the iPad/tablet workbench sidebar (header and search live there). */
  readonly embeddedInSidebar?: boolean | undefined;
  /** Key of the thread currently open in the stage (`hostId:mode:threadId`). */
  readonly selectedKey?: string | undefined;
}) {
  const embedded = props.embeddedInSidebar === true;
  const { environment, health, transports, hosts, inboxHostFilter, setInboxHostFilter } =
    useMobileSession();
  const {
    loading,
    refreshIfStale,
    projects,
    projectFor,
    projectName,
    isScratchProject,
    olderSettledByHost,
  } = useMobileThreads();
  const { loadOlderSettled, hostLabel } = useMobileThreadActions();
  useFollowThreadList();
  const [viewsOpen, setViewsOpen] = useState(false);
  const [addingProject, setAddingProject] = useState(false);
  const projectComputers = useProjectComputers();
  const { startCheckoutThreadFromProject } = useNewThread();
  const shared = useThreadViews();
  const threadFolders = useThreadFolders();
  const arrangementChoice = useThreadArrangementChoice(props.onSelectArrangement);
  const arrangement = shownArrangement(props.arrangement, threadFolders.on);
  const { rows, restricted, ready } = shared.focus;
  const [actionsOpen, setActionsOpen] = useState(false);
  // The place keeps these, so folding or unfolding the phone keeps them too.
  const [{ search: query, project, folded, saved, collectionId }, keep] = usePlaceList(
    livePlaceListState.threads,
  );
  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
    }, [refreshIfStale]),
  );

  // Home can also narrow Threads to one computer, and a Project leaves with
  // the computer that holds it.
  const heldProject =
    project === "all" ||
    (inboxHostFilter !== "all" && project.hostId !== inboxHostFilter) ||
    !hosts.some((host) => host.hostId === project.hostId)
      ? "all"
      : project;
  const active =
    saved?.hostId === inboxHostFilter
      ? shared.byHost
          .get(saved.hostId)
          ?.filters.find((f) => (saved.id ? f.id === saved.id : f.name === saved.name))
      : undefined;
  const collection = shared.collections.find((c) => c.id === collectionId);
  const savedUnavailable = saved?.hostId === inboxHostFilter && !active;
  const collectionMissing =
    collectionId !== undefined &&
    (!collection || collection.members.some((m) => !memberView(m, shared.byHost)));
  function applyCollection(id: string) {
    setInboxHostFilter("all");
    props.onSelectRole("all");
    keep({ collectionId: id, saved: undefined, project: "all", search: "" });
    setViewsOpen(false);
  }
  // The list's row details keep `activity`, the key the computers saved them under.
  const hiddenDetails = useMemo(
    () =>
      new Map(
        [...shared.byHost].map(([hostId, views]) => [
          hostId,
          views.hidden[arrangement === "projects" ? "projects" : "activity"],
        ]),
      ),
    [shared.byHost, arrangement],
  );
  const filteredRows = useMemo(() => {
    if (savedUnavailable) return [];
    const scoped =
      collectionId === undefined ? rows : collectionRows(rows, collection, shared.byHost);
    return filterThreads(scoped, {
      mode: props.role,
      hostId: inboxHostFilter,
      project: heldProject,
      saved: active === undefined ? undefined : { ...active, hostId: inboxHostFilter },
    });
  }, [
    active,
    heldProject,
    inboxHostFilter,
    props.role,
    rows,
    collection,
    collectionId,
    shared.byHost,
    savedUnavailable,
  ]);
  // From the whole list, so folding a group or typing in the search moves no name.
  const namesComputer = useMemo(() => runsOnSeveralComputers(filteredRows), [filteredRows]);
  const shown = useMemo(
    () =>
      filteredRows.filter((row) =>
        threadMatchesQuery(row, query, { projectName, computerLabel: hostLabel }),
      ),
    [filteredRows, query, projectName, hostLabel],
  );
  const searching = query.trim().length > 0;
  // Each computer reports a total for all its threads, never for a search or view.
  const fullHostRows =
    !searching &&
    !restricted &&
    collectionId === undefined &&
    saved === undefined &&
    heldProject === "all" &&
    props.role === "all";
  // Empty folders and zero counts belong only in the whole list.
  const whole = fullHostRows && inboxHostFilter === "all";
  // A snooze that runs out moves its thread with no word from the computer.
  const now = useMinute();
  const groups = useMemo(
    () =>
      arrangeMobileThreads({
        rows: shown,
        arrangement,
        projectName,
        isScratchProject,
        folders: threadFolders.current,
        whole,
        now,
      }),
    [isScratchProject, now, projectName, arrangement, shown, threadFolders, whole],
  );
  // A computer in the view may have its first matching row on a later page.
  const viewHosts = hosts
    .map((h) => h.hostId)
    .filter((id) => {
      if (!ready || savedUnavailable) return false;
      if (inboxHostFilter !== "all" && id !== inboxHostFilter) return false;
      if (heldProject !== "all" && id !== heldProject.hostId) return false;
      const includesHost = (member: CollectionMember) =>
        member.hostId === id && memberView(member, shared.byHost) !== undefined;
      if (collectionId && !collection?.members.some(includesHost)) return false;
      if (shared.focus.collectionId && !shared.focus.collection?.members.some(includesHost))
        return false;
      return true;
    });
  const olderSettled =
    shared.focus.active === "urgent"
      ? 0
      : viewHosts.reduce((count, id) => count + (olderSettledByHost.get(id) ?? 0), 0);
  const hasSettledGroup = groups.some((group) => group.id === "settled");
  const listItems = useMemo<ReadonlyArray<ThreadListItem>>(() => {
    const items = flattenThreadGroups(
      groups.map((group, index) => ({
        id: group.id,
        label: drawsGroupHeading({
          index,
          id: group.id,
          count: group.rows.length,
          arrangement,
        })
          ? formatScreenshotSafeLabel(group.label)
          : undefined,
        rows: group.rows,
        totalCount: group.rows.length + (group.id === "settled" && fullHostRows ? olderSettled : 0),
        folded: folded.has(group.id),
        foldable: foldsGroup(group),
        folder: group.folder,
      })),
      props.selectedKey,
      olderSettled,
    );
    // A view can have its first matching thread on a later page. An
    // existing folded shelf still owns its button until it is unfolded.
    if (olderSettled > 0 && !hasSettledGroup) {
      return [...items, { kind: "older-settled", key: "older-settled", count: olderSettled }];
    }
    return items;
  }, [folded, groups, hasSettledGroup, olderSettled, arrangement, props.selectedKey, fullHostRows]);
  const toggleGroup = useCallback(
    (groupId: string) => {
      const next = new Set(livePlaceListState.threads.read().folded);
      if (!next.delete(groupId)) next.add(groupId);
      keep({ folded: next });
    },
    [keep],
  );
  const selectedProject =
    heldProject === "all" ? undefined : projectFor(heldProject.hostId, heldProject.projectId);
  const overviewId = collection
    ? collectionActivityId(collection.id)
    : heldProject !== "all" && selectedProject
      ? projectActivityId(heldProject.hostId, heldProject.projectId)
      : active?.id && saved
        ? saved.hostId + ":" + active.id
        : undefined;
  const selectedProjectTransport =
    heldProject === "all"
      ? undefined
      : transports.find((entry) => entry.hostId === heldProject.hostId);
  const selectedProjectHealth =
    heldProject === "all"
      ? "idle"
      : (health.find((entry) => entry.hostId === heldProject.hostId)?.kind ?? "idle");
  const selectedProjectStale =
    !presentStaleHostSecurity(selectedProjectHealth).allowProductMutations;
  const selectedProjectStanding = useRemoteSessionStanding(
    selectedProjectTransport,
    environment.kind === "mock" && environment.offlineDemo,
  );
  const canRunSelectedProjectActions =
    selectedProject !== undefined &&
    selectedProjectTransport !== undefined &&
    selectedProject.actions !== undefined &&
    selectedProject.actions.length > 0 &&
    selectedProjectStanding !== RESTRICTED_REMOTE_SESSION &&
    selectedProjectStanding.actsAsHostPerson &&
    selectedProjectStanding.accessLevel !== "read-only" &&
    !selectedProjectStale;
  const searchHosts = new Set(
    viewHosts.filter((id) => !restricted || rows.some((row) => row.hostId === id)),
  );
  const search = useTranscriptSearch(ready ? query : "", searchHosts);
  const messageHits = search.hits;
  const threadHits = useMemo(() => {
    if (!ready) return [];
    if (
      !restricted &&
      saved === undefined &&
      collectionId === undefined &&
      heldProject === "all" &&
      props.role === "all"
    )
      return searchHitsBesideList(messageHits, shown);
    const allowed = new Set(filteredRows.map(threadRowKey));
    return searchHitsBesideList(
      messageHits.filter((hit) => allowed.has(`${hit.hostId}:${hit.mode}:${hit.threadId}`)),
      shown,
    );
  }, [
    saved,
    collectionId,
    filteredRows,
    messageHits,
    shown,
    restricted,
    ready,
    heldProject,
    props.role,
  ]);
  const offeredProjects = projects.filter(
    (entry) => inboxHostFilter === "all" || entry.hostId === inboxHostFilter,
  );
  const filtered = collectionId !== undefined || inboxHostFilter !== "all" || heldProject !== "all";
  // The sliders at the line's end offer arrangements too, so their word shows
  // only while one reorders the list, and the line fits its column.
  const showRolePill =
    props.role === "coordinators" || rows.some((row) => row.coordinator === true);
  const showArrangementPill = arrangement !== "status";
  // One computer leaves nothing to choose. A filter left on a computer that is
  // gone keeps its word, which is where it is cleared.
  const showComputerPill = hosts.length > 1 || inboxHostFilter !== "all";
  const computerOptions = [
    { id: "all", label: MOBILE_COPY.allHosts },
    ...hosts.map((host) => ({ id: host.hostId, label: host.label })),
  ];
  const chooseComputer = (hostId: string) => {
    if (saved?.hostId !== hostId) keep({ saved: undefined, collectionId: undefined });
    setInboxHostFilter(hostId);
    // A Project leaves the filter with the computer that holds it.
    const held = livePlaceListState.threads.read().project;
    if (held !== "all" && held.hostId !== hostId) keep({ project: "all" });
  };
  const projectOptions = [
    { id: "all", label: MOBILE_COPY.allProjects },
    ...(saved && saved.hostId === inboxHostFilter
      ? [
          {
            id: "saved",
            label: active ? formatScreenshotSafeLabel(active.name) : t("Filter unavailable"),
          },
        ]
      : []),
    ...shared.collections.map((c) => ({
      id: c.id,
      label: formatScreenshotSafeLabel(c.name),
    })),
    ...(collectionId && !collection
      ? [{ id: collectionId, label: t("Collection unavailable") }]
      : []),
    // A repository checked out on two computers is a Project on each.
    ...offeredProjects.map((entry) => ({
      id: `${entry.hostId}:${entry.projectId}`,
      label: offeredProjects.some(
        (other) => other.hostId !== entry.hostId && other.name === entry.name,
      )
        ? `${formatScreenshotSafeLabel(entry.name)} · ${formatScreenshotSafeLabel(hostLabel(entry.hostId))}`
        : formatScreenshotSafeLabel(entry.name),
    })),
  ];
  const chosenProject =
    collectionId ??
    (saved && saved.hostId === inboxHostFilter
      ? "saved"
      : heldProject === "all"
        ? "all"
        : `${heldProject.hostId}:${heldProject.projectId}`);
  const chooseProject = (id: string) => {
    if (id === "saved") return;
    if (shared.collections.some((c) => c.id === id)) {
      applyCollection(id);
      return;
    }
    if (id === collectionId) return;
    const chosen = offeredProjects.find((entry) => `${entry.hostId}:${entry.projectId}` === id);
    keep({
      saved: undefined,
      collectionId: undefined,
      project:
        chosen === undefined ? "all" : { hostId: chosen.hostId, projectId: chosen.projectId },
    });
  };

  const nothingShown =
    !(loading && rows.length === 0) &&
    !search.pending &&
    !search.unavailable.length &&
    listItems.every((item) => item.kind === "older-settled") &&
    threadHits.length === 0;
  const { onQuickOpen, onSelectRole } = props;
  // After the last result, or where there is none: above the rows it pushed
  // them down at the first letter.
  const searchEverywhere =
    searching && onQuickOpen !== undefined ? () => onQuickOpen(query) : undefined;
  const clearNarrowing = () => {
    keep({ search: "", project: "all", saved: undefined, collectionId: undefined });
    setInboxHostFilter("all");
    onSelectRole("all");
  };
  const waysBack = [
    filtered || props.role !== "all"
      ? {
          label: t("Show all"),
          onPress: clearNarrowing,
          testID: "mobile-threads-clear-filters",
        }
      : {
          label: MOBILE_COPY.clearSearch,
          onPress: () => keep({ search: "" }),
          testID: "mobile-threads-clear-search",
        },
    ...(searchEverywhere === undefined
      ? []
      : [
          {
            label: MOBILE_COPY.searchEverywhere,
            onPress: searchEverywhere,
            testID: "mobile-threads-search-everywhere",
          },
        ]),
  ];
  const narrowed = searching || filtered || props.role !== "all";

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          paddingBottom: embedded ? SIDEBAR_FOOT_CLEARANCE : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        filters: { flexDirection: "row", alignItems: "center" },
        filterRow: { flex: 1 },
        // Its glyph ends where the rows' ages do.
        views: { marginRight: space.md - VIEWS_GLYPH_ROOM },
        scope: { paddingHorizontal: SIDEBAR_ROW.edge },
      }),
    [embedded],
  );
  const selection = useThreadSelection(listItems);
  const overview =
    props.onOpenOverview === undefined
      ? []
      : [
          {
            id: "overview",
            label: MOBILE_COPY.overviewTitle,
            icon: "grid-outline" as const,
            onPress: props.onOpenOverview,
            testID: "mobile-threads-open-overview",
            folds: true,
          },
        ];
  const archived =
    props.onOpenArchived === undefined
      ? []
      : [
          {
            id: "archived",
            label: MOBILE_COPY.archivedThreads,
            icon: "archive-outline" as const,
            onPress: props.onOpenArchived,
            testID: "mobile-threads-open-archived",
            folds: true,
          },
        ];
  const openViews = () => {
    setViewsOpen(true);
    void shared.reload();
  };
  // The narrowest choice names the list: a Project stands on one computer.
  const title =
    [
      ...projectOptions.filter((option) => option.id !== "all" && option.id === chosenProject),
      ...computerOptions.filter((option) => option.id !== "all" && option.id === inboxHostFilter),
      ...THREAD_ROLE_OPTIONS.filter((option) => option.id !== "all" && option.id === props.role),
    ][0]?.label ?? MOBILE_COPY.allThreads;
  const hostScope = heldProject === "all" ? inboxHostFilter : heldProject.hostId;
  const contact = useLastContact(hostScope);
  const filterSummary = [
    ...(hostScope === "all" || hiddenDetails.get(hostScope)?.includes("computer")
      ? []
      : [formatScreenshotSafeLabel(hostLabel(hostScope)), contact]),
    ...(chosenProject === "all" ? [] : [title]),
    ...(props.role === "all"
      ? []
      : [THREAD_ROLE_OPTIONS.find((item) => item.id === props.role)?.label]),
  ]
    .filter(Boolean)
    .join(" · ");
  const choices = (
    id: string,
    name: string,
    icon: MobileIconName,
    options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
    selected: string,
    choose: (id: string) => void,
    folded: boolean,
  ): MoreMenuSection => ({
    id,
    title: name,
    icon,
    folded,
    items: options.map((option) => ({
      id: option.id,
      label: option.label,
      checked: option.id === selected,
      onPress: () => choose(option.id),
    })),
  });
  const titleSections: ReadonlyArray<MoreMenuSection> = [
    {
      id: "clear",
      items:
        filtered || props.role !== "all"
          ? [
              {
                id: "filters",
                label: MOBILE_COPY.clearFilters,
                icon: "close-circle",
                onPress: clearNarrowing,
              },
            ]
          : [],
    },
    ...(showComputerPill
      ? [
          choices(
            "computers",
            MOBILE_COPY.workspaces,
            "desktop-outline",
            computerOptions,
            inboxHostFilter,
            chooseComputer,
            computerOptions.length > MENU_ROOM,
          ),
        ]
      : []),
    choices(
      "projects",
      MOBILE_COPY.projects,
      "folder-outline",
      projectOptions,
      chosenProject,
      chooseProject,
      projectOptions.length > MENU_ROOM,
    ),
    ...(showRolePill
      ? [
          choices(
            "roles",
            t("Role"),
            "options-outline",
            THREAD_ROLE_OPTIONS,
            props.role,
            (id) => onSelectRole(id === "coordinators" ? "coordinators" : "all"),
            true,
          ),
        ]
      : []),
    choices(
      "arrangement",
      MOBILE_COPY.arrangement,
      "layers-outline",
      arrangementChoice.options,
      arrangement,
      (id) => {
        const chosen = arrangementChoice.options.find((entry) => entry.id === id);
        if (chosen !== undefined) arrangementChoice.select(chosen.id);
      },
      true,
    ),
    {
      id: "list",
      items: [
        ...(projectComputers.length === 0
          ? []
          : [
              {
                id: "add-project",
                label: ADD_PROJECT_COPY.addProject,
                icon: "add" as const,
                onPress: () => setAddingProject(true),
              },
            ]),
        {
          id: "views",
          label: t("Thread views and details"),
          icon: "options-outline",
          onPress: openViews,
        },
        {
          id: "select",
          label: MOBILE_COPY.selectThreads,
          icon: "checkmark-circle-outline",
          onPress: selection.start,
        },
        ...overview,
        ...archived,
      ],
    },
  ];
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-threads">
      {embedded ? (
        <SidebarHeader
          narrowed={filtered || props.role !== "all"}
          sections={titleSections}
          spoken={MOBILE_SCREEN_TITLES.threads}
          testID="mobile-sidebar-title"
          title={title}
        />
      ) : (
        <ScreenHeader
          selection={selection}
          actions={[
            ...(onQuickOpen === undefined
              ? []
              : [
                  {
                    label: MOBILE_COPY.goToAnything,
                    icon: "search" as const,
                    onPress: () => onQuickOpen(query),
                    testID: "mobile-threads-go-to",
                    folds: true,
                  },
                ]),
            ...(props.onOpenActivity
              ? [
                  {
                    label: t("Activity"),
                    icon: "pulse-outline" as const,
                    onPress: () => props.onOpenActivity?.(),
                    testID: "mobile-open-activity",
                    folds: true,
                  },
                ]
              : []),
            ...(props.onOpenArtifacts
              ? [
                  {
                    label: MOBILE_SCREEN_TITLES.artifacts,
                    icon: "layers-outline" as const,
                    onPress: props.onOpenArtifacts,
                    testID: "mobile-threads-open-artifacts",
                    folds: true,
                  },
                ]
              : []),
            ...(props.onOpenTodos
              ? [
                  {
                    label: MOBILE_SCREEN_TITLES.todos,
                    icon: "checkbox-outline" as const,
                    onPress: props.onOpenTodos,
                    testID: "mobile-threads-open-todos",
                    folds: true,
                  },
                ]
              : []),
            ...(props.onOpenAutomations
              ? [
                  {
                    label: MOBILE_SCREEN_TITLES.automations,
                    icon: "calendar-outline" as const,
                    onPress: props.onOpenAutomations,
                    testID: "mobile-threads-open-automations",
                    folds: true,
                  },
                ]
              : []),
            ...overview,
            ...archived,
          ]}
          search={{
            placeholder: MOBILE_COPY.searchThreads,
            onChangeText: (search) => keep({ search }),
            focusNonce: props.searchFocusNonce,
            text: query,
          }}
          place
          title={MOBILE_SCREEN_TITLES.threads}
        />
      )}
      <ThreadList
        selection={selection}
        hiddenDetails={hiddenDetails}
        contentContainerStyle={styles.content}
        shelves={searching ? undefined : livePlaceListState.shelves}
        header={
          <>
            <ThreadListNotices inset={embedded} />
            {transports.map((transport) => (
              <IncomingMoveCards key={transport.hostId} transport={transport} />
            ))}
            {restricted && (ready || shared.focus.error) ? (
              <ListRow
                label={
                  shared.focus.active === "urgent"
                    ? t("Urgent only")
                    : shared.focus.active === "work"
                      ? t("Work focus")
                      : t("Personal focus")
                }
                detail={
                  tShared(shared.focus.error) ??
                  (shared.focus.collection
                    ? formatScreenshotSafeLabel(shared.focus.collection.name)
                    : shared.focus.collectionId
                      ? t("Collection unavailable")
                      : undefined)
                }
                inset={embedded}
                onPress={() => props.onOpenActivity?.()}
                testID="mobile-threads-focus"
                last
              />
            ) : null}
            {/* In the sidebar the list's own name holds these. While a search
            stands in its place, what narrows the list is named here. */}
            {!embedded ? (
              <View style={styles.filters}>
                <ScrollView
                  contentContainerStyle={filterLine(false)}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterRow}
                >
                  {/* First, so a narrow list column shows what narrowed it. */}
                  <SearchPill
                    onClear={() => keep({ search: "" })}
                    search={query}
                    testID="mobile-threads-active-query"
                  />
                  {showComputerPill ? (
                    <ChoicePill
                      look="filter"
                      neutral="all"
                      onSelect={chooseComputer}
                      options={computerOptions}
                      selected={inboxHostFilter}
                      testID="mobile-threads-filter-host"
                      title={MOBILE_COPY.workspaces}
                    />
                  ) : null}
                  <ChoicePill
                    look="filter"
                    neutral="all"
                    onSelect={chooseProject}
                    options={projectOptions}
                    selected={chosenProject}
                    testID="mobile-threads-filter-project"
                    action={
                      projectComputers.length === 0
                        ? undefined
                        : {
                            label: ADD_PROJECT_COPY.addProject,
                            icon: "add",
                            onPress: () => setAddingProject(true),
                          }
                    }
                    title={MOBILE_COPY.projects}
                  />
                  {showRolePill ? (
                    <ChoicePill
                      look="filter"
                      neutral="all"
                      onSelect={props.onSelectRole}
                      options={THREAD_ROLE_OPTIONS}
                      selected={props.role}
                      testID="mobile-threads-role"
                      title={t("Role")}
                    />
                  ) : null}
                  {showArrangementPill ? (
                    <ChoicePill
                      look="filter"
                      onSelect={arrangementChoice.select}
                      options={arrangementChoice.options}
                      selected={arrangement}
                      testID="mobile-home-arrangement"
                      title={MOBILE_COPY.arrangement}
                    />
                  ) : null}
                </ScrollView>
                <IconButton
                  name="options-outline"
                  accessibilityLabel={t("Thread views and details")}
                  iconSize={VIEWS_GLYPH}
                  size={FILTER_WORD.height}
                  onPress={openViews}
                  style={styles.views}
                  testID="mobile-thread-views-open"
                  variant="ghost"
                />
              </View>
            ) : searching && (filtered || props.role !== "all") ? (
              <View style={styles.scope}>
                <FilterWord
                  label={`${title} ×`}
                  on
                  onPress={clearNarrowing}
                  spoken={`${MOBILE_COPY.clearFilters}, ${title}`}
                  testID="mobile-threads-search-scope"
                />
              </View>
            ) : null}
            {collectionMissing ? (
              <ListRow
                label={collection ? t("Some views are unavailable") : t("Collection unavailable")}
                detail={t("Choose another view or reconnect the computer.")}
                inset={embedded}
                onPress={() => setViewsOpen(true)}
                last
              />
            ) : null}
            {props.onOpenActivity && overviewId ? (
              <ListRow
                icon="pulse-outline"
                accessory="chevron"
                inset={embedded}
                label={collection || active ? t("View activity") : t("Project overview")}
                last
                onPress={() => props.onOpenActivity?.(overviewId)}
                testID="mobile-threads-project-overview"
              />
            ) : null}
            {arrangement === "folders" && threadFolders.current.folders.length === 0 ? (
              <ListNote
                icon="folder-outline"
                last
                testID="mobile-threads-first-folder"
                text={t("Hold a thread and choose Move to group to make your first group.")}
              />
            ) : null}
            <AwayRecap onOpenThread={props.onOpenThread} />
            {canRunSelectedProjectActions && selectedProject !== undefined ? (
              <ListSection
                testID="mobile-project-view-actions"
                title={MOBILE_COPY.projectActionsTitle}
              >
                <ListRow
                  accessory="chevron"
                  detail={(selectedProject.actions ?? []).map((action) => action.name).join(" · ")}
                  icon="play-outline"
                  label={MOBILE_COPY.projectActionsTitle}
                  last
                  onPress={() => setActionsOpen(true)}
                  testID="mobile-project-view-actions-open"
                />
              </ListSection>
            ) : null}
            {loading && rows.length === 0 ? <SkeletonRows inset={embedded} /> : null}
            <SearchProgress
              search={search}
              label={(id) =>
                !hosts.some((host) => host.hostId === id) ||
                hiddenDetails.get(id)?.includes("computer")
                  ? t("Computer")
                  : hostLabel(id)
              }
            />
            {nothingShown ? (
              <EmptyPlace
                actions={transports.length > 0 && narrowed ? waysBack : undefined}
                icon="chatbubbles-outline"
                text={
                  transports.length === 0
                    ? MOBILE_COPY.inboxEmpty
                    : narrowed || olderSettled > 0
                      ? [MOBILE_COPY.searchNone, filterSummary].filter(Boolean).join("\n")
                      : MOBILE_COPY.threadsNone
                }
              />
            ) : null}
            {threadHits.length > 0 ? (
              <ListSection testID="mobile-agents-message-hits" title={MOBILE_COPY.searchMessages}>
                {threadHits.map((hit, index) => (
                  <ListRow
                    detail={[
                      hiddenDetails.get(hit.hostId)?.includes("computer")
                        ? undefined
                        : formatScreenshotSafeLabel(hostLabel(hit.hostId)),
                      formatScreenshotSafeLabel(
                        hit.field === "tool"
                          ? `${MOBILE_COPY.searchToolOutput} · ${hit.snippet}`
                          : hit.field === "canvas"
                            ? `${MOBILE_COPY.searchCanvas} · ${hit.snippet}`
                            : hit.snippet,
                      ),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    icon={hit.field === "canvas" ? "layers-outline" : "chatbubble-outline"}
                    key={`${hit.hostId}:${hit.mode}:${hit.threadId}:${hit.canvasId ?? hit.turnId ?? "title"}`}
                    label={formatScreenshotSafeLabel(hit.title)}
                    last={index === threadHits.length - 1}
                    onPress={() =>
                      props.onOpenThread(
                        rows.find(
                          (row) =>
                            row.hostId === hit.hostId &&
                            row.mode === hit.mode &&
                            row.threadId === hit.threadId,
                        ) ?? {
                          hostId: hit.hostId,
                          mode: hit.mode,
                          threadId: hit.threadId,
                          title: hit.title,
                          status: "active",
                          freshness: "",
                        },
                        hit.turnId,
                        hit.canvasId,
                      )
                    }
                    testID={`mobile-agents-message-hit-${hit.mode}-${hit.threadId}`}
                  />
                ))}
              </ListSection>
            ) : null}
          </>
        }
        inset={embedded}
        items={listItems}
        namesComputer={namesComputer}
        onOpen={props.onOpenThread}
        footer={
          searchEverywhere === undefined || nothingShown ? undefined : (
            <ListRow
              icon="search"
              inset={embedded}
              label={MOBILE_COPY.searchEverywhere}
              last
              onPress={searchEverywhere}
              testID="mobile-threads-search-everywhere"
            />
          )
        }
        hideOlderCount={!fullHostRows}
        onShowOlderSettled={() => {
          if (!hasSettledGroup && folded.has("settled")) toggleGroup("settled");
          void loadOlderSettled(new Set(viewHosts));
        }}
        onToggleGroup={toggleGroup}
        kept={livePlaceListState.threads}
        selectedKey={props.selectedKey}
        testID="mobile-home-thread-list"
      />
      <ThreadViewsSheet
        activeCollection={collectionId}
        activeFilter={saved}
        visible={viewsOpen}
        shared={shared}
        arrangement={arrangement}
        onSelectArrangement={props.onSelectArrangement}
        project={heldProject}
        role={props.role}
        projects={projects}
        hostId={inboxHostFilter}
        onClose={() => setViewsOpen(false)}
        onApplyCollection={applyCollection}
        onApply={(hostId, filter) => {
          setInboxHostFilter(hostId);
          props.onSelectRole("all");
          keep({
            collectionId: undefined,
            saved: { hostId, name: filter.name, ...(filter.id ? { id: filter.id } : {}) },
            project: "all",
            search: "",
          });
          setViewsOpen(false);
        }}
      />
      <AddProjectSheet
        computers={projectComputers}
        onClose={() => setAddingProject(false)}
        onOpen={({ hostId, projectId: added }) => {
          if (inboxHostFilter !== "all") setInboxHostFilter(hostId);
          onSelectRole("all");
          keep({
            search: "",
            saved: undefined,
            collectionId: undefined,
            project: { hostId, projectId: added },
          });
          startCheckoutThreadFromProject({ hostId, projectId: added });
        }}
        startsOn={inboxHostFilter}
        visible={addingProject}
      />
      <ThreadUndo />
      {canRunSelectedProjectActions &&
      selectedProject !== undefined &&
      selectedProjectTransport !== undefined ? (
        <ProjectActionsSheet
          actsAsHostPerson={selectedProjectStanding.actsAsHostPerson}
          initialActions={selectedProject.actions}
          onClose={() => setActionsOpen(false)}
          projectId={selectedProject.projectId}
          projectName={selectedProject.name}
          stale={selectedProjectStale}
          transport={selectedProjectTransport}
          visible={actionsOpen}
          watchingOnly={false}
        />
      ) : null}
    </ScreenBody>
  );
}
