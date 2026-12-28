import type { ForgeAccount } from "@octant/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { useFocusEffect } from "@react-navigation/native";
import {
  listMobilePullRequests,
  readMobileForgeAccounts,
  type MobileInboxRow,
} from "@octant/client-runtime";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { radii, space, typography, useTheme } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { runsOnSeveralComputers } from "../inbox/threadRowPresentation";
import { SIDEBAR_FOOT_CLEARANCE } from "../navigation/columns";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import type { MobilePullRequestRouteParams, PullRequestDetailTab } from "../navigation/routes";
import { ScreenHeader, type PlaceTitleMenu } from "../navigation/ScreenHeader";
import { SidebarHeader } from "../navigation/SidebarHeader";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { EmptyPlace } from "../ui/EmptyPlace";
import { Icon } from "../ui/Icon";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { FilterWord } from "../ui/FilterWord";
import { FILTER_WORD } from "../ui/filterLine";
import { PullRequestGroup } from "./PullRequestGroup";
import {
  filterAndSortMobilePullRequests,
  groupMobilePullRequests,
  hasFullForgeAccess,
  listPullRequestProjects,
  mobilePullRequestTarget,
  reconcileHostPullRequestLists,
  type HostPullRequestSnapshot,
  type MobilePullRequest,
} from "./pullRequestPresentation";
import {
  createSavedPullRequestView,
  DEFAULT_PULL_REQUEST_VIEW_FILTER,
  deleteSavedPullRequestView,
  extractPullRequestViewFilter,
  isDefaultPullRequestViewFilter,
  loadSavedPullRequestViews,
  persistSavedPullRequestViews,
  updateSavedPullRequestView,
  type PullRequestGroupBy,
  type PullRequestReviewFilter,
  type PullRequestSort,
  type PullRequestStateFilter,
  type PullRequestViewFilter,
  type SavedPullRequestView,
} from "./savedPullRequestViews";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { SkeletonRows } from "../ui/SkeletonRows";
import { t } from "../language/translate";

const GROUP_OPTIONS: ReadonlyArray<{ readonly id: PullRequestGroupBy; readonly label: string }> = [
  { id: "status", label: MOBILE_COPY.pullRequestsGroupStatus },
  { id: "repository", label: MOBILE_COPY.pullRequestsGroupRepository },
];

const STATE_OPTIONS: ReadonlyArray<{
  readonly id: PullRequestStateFilter;
  readonly label: string;
}> = [
  { id: "any", label: MOBILE_COPY.pullRequestsStateAny },
  { id: "open", label: MOBILE_COPY.pullRequestOpen },
  { id: "draft", label: MOBILE_COPY.pullRequestDraft },
  { id: "needs-you", label: MOBILE_COPY.pullRequestsNeedYou },
  { id: "ready", label: MOBILE_COPY.pullRequestsReady },
  { id: "done", label: MOBILE_COPY.pullRequestsDone },
];

const SORT_OPTIONS: ReadonlyArray<{ readonly id: PullRequestSort; readonly label: string }> = [
  { id: "updated", label: MOBILE_COPY.pullRequestsSortUpdated },
  { id: "stalest", label: MOBILE_COPY.pullRequestsSortStalest },
  { id: "newest", label: MOBILE_COPY.pullRequestsSortNewest },
  { id: "oldest", label: MOBILE_COPY.pullRequestsSortOldest },
  { id: "repository", label: MOBILE_COPY.pullRequestsSortRepository },
];

/**
 * Open pull requests from every paired computer, grouped by status or
 * repository, with search, filters, sort, computer/Project scope, phone-local
 * saved views, native swipe actions, and stale host retention.
 */
export function PullRequestsScreen(props: {
  readonly onOpen: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenThread?: (row: MobileInboxRow) => void;
  /** Rendered inside the iPad/tablet workbench sidebar (header and search live there). */
  readonly embeddedInSidebar?: boolean | undefined;
  /** Key of the pull request currently open in the stage (`pullRequestKey`). */
  readonly selectedKey?: string | undefined;
  /** Search query owned by the workbench sidebar inline field. */
  readonly externalQuery?: string | undefined;
  readonly onExternalQueryChange?: ((query: string) => void) | undefined;
  /** What the list's name opens, where this place also lists issues. */
  readonly titleMenu?: PlaceTitleMenu | undefined;
}) {
  const embedded = props.embeddedInSidebar === true;
  const { colors } = useTheme();
  const { transports, hosts, health } = useMobileSession();
  const { rows: threadRows, keptPages, lastStanding } = useMobileThreads();
  // The saved list is read after the app starts; the lists are reconciled again once it is.
  const [savedListRead, setSavedListRead] = useState(0);
  useEffect(() => {
    let gone = false;
    void keptPages?.whenLoaded().then(() => {
      if (!gone) setSavedListRead((count) => count + 1);
    });
    return () => {
      gone = true;
    };
  }, [keptPages]);
  const savedRows = useCallback(
    (hostId: string) => keptPages?.pullRequestRows(hostId) ?? [],
    [keptPages, savedListRead],
  );
  const [snapshots, setSnapshots] = useState<ReadonlyMap<string, HostPullRequestSnapshot>>(
    () => new Map(),
  );
  const [viewerLogins, setViewerLogins] = useState<
    ReadonlyMap<string, ReadonlyArray<ForgeAccount>>
  >(() => new Map());
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<PullRequestViewFilter>(DEFAULT_PULL_REQUEST_VIEW_FILTER);
  const [savedViews, setSavedViews] = useState<ReadonlyArray<SavedPullRequestView>>(() =>
    loadSavedPullRequestViews(),
  );
  const [activeViewId, setActiveViewId] = useState<string | undefined>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [outOfReachOpen, setOutOfReachOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  // Only the newest read lands, so a slow cached read cannot undo a refresh.
  const reads = useRef(0);
  const hostIds = useMemo(
    () =>
      hosts.length > 0
        ? hosts.map((host) => String(host.hostId))
        : transports.map((transport) => transport.hostId),
    [hosts, transports],
  );

  // Read latest health inside `load` via a ref so health updates reconcile
  // staleness in the dedicated effect below without re-fetching every PR list.
  const healthRef = useRef(health);
  healthRef.current = health;
  const load = useCallback(
    async (refresh: boolean, onlyHostId?: string) => {
      const read = (reads.current += 1);
      if (refresh) setRefreshing(true);
      else setLoading(true);
      const targets =
        onlyHostId === undefined
          ? transports
          : transports.filter((transport) => transport.hostId === onlyHostId);
      const [incoming, logins] = await Promise.all([
        Promise.all(
          targets.map((transport) =>
            listMobilePullRequests(transport, { refresh, forges: ["gitlab"] }),
          ),
        ),
        Promise.all(
          targets.map(async (transport) => {
            const eligible = hasFullForgeAccess(lastStanding(transport.hostId));
            return [
              transport.hostId,
              eligible ? await readMobileForgeAccounts(transport) : [],
            ] as const;
          }),
        ),
      ]);
      if (read !== reads.current) return;
      setSnapshots((previous) =>
        reconcileHostPullRequestLists({
          previous,
          incoming:
            onlyHostId === undefined
              ? incoming
              : [
                  ...incoming,
                  ...[...previous.values()]
                    .filter((entry) => entry.hostId !== onlyHostId)
                    .map((entry) => ({
                      status: "ready" as const,
                      hostId: entry.hostId,
                      projects: entry.projects,
                      rows: entry.rows,
                      freshness: {
                        status: entry.stale ? ("stale" as const) : ("fresh" as const),
                      },
                      truncated: entry.truncated,
                    })),
                ],
          hostIds,
          health: healthRef.current,
          savedRows,
        }),
      );
      setViewerLogins((previous) => {
        const next = new Map(onlyHostId === undefined ? undefined : previous);
        for (const [hostId, hostLogins] of logins) {
          if (hostLogins.length > 0) next.set(hostId, hostLogins);
          else next.delete(hostId);
        }
        return next;
      });
      setLoading(false);
      setRefreshing(false);
    },
    [hostIds, lastStanding, savedRows, transports],
  );

  // Re-apply host health staleness whenever health changes without discarding rows.
  useEffect(() => {
    setSnapshots((previous) => {
      if (previous.size === 0) return previous;
      return reconcileHostPullRequestLists({
        previous,
        incoming: [...previous.values()]
          .filter((entry) => entry.rows.length > 0 || entry.state === "empty")
          .map((entry) => ({
            status: "ready" as const,
            hostId: entry.hostId,
            projects: entry.projects,
            rows: entry.rows,
            freshness: {
              status:
                entry.state === "rate-limited" || entry.stale
                  ? ("stale" as const)
                  : entry.state === "empty"
                    ? ("empty" as const)
                    : ("fresh" as const),
              ...(entry.state === "rate-limited" ? { staleReason: "rate-limited" as const } : {}),
            },
            truncated: entry.truncated,
          })),
        hostIds,
        health,
        savedRows,
      });
    });
  }, [health, hostIds, savedRows]);

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  const label = useCallback(
    (hostId: string) =>
      hosts.find((host) => String(host.hostId) === hostId)?.label ?? hostId.slice(0, 8),
    [hosts],
  );
  const severalHosts = hostIds.length > 1;

  const updateFilter = useCallback(
    (patch: Partial<PullRequestViewFilter>) => {
      if (patch.query !== undefined) props.onExternalQueryChange?.(patch.query);
      setFilter((current) => {
        const nextHostId = patch.hostId ?? current.hostId;
        const nextProject =
          patch.project !== undefined
            ? patch.project
            : current.project !== "all" &&
                nextHostId !== "all" &&
                current.project.hostId !== nextHostId
              ? "all"
              : current.project;
        return { ...current, ...patch, hostId: nextHostId, project: nextProject };
      });
    },
    [props.onExternalQueryChange],
  );

  useEffect(() => {
    const externalQuery = props.externalQuery;
    if (externalQuery === undefined) return;
    setFilter((current) =>
      current.query === externalQuery ? current : { ...current, query: externalQuery },
    );
  }, [props.externalQuery]);

  const hasReviewRequestsPayload = useMemo(() => {
    if (viewerLogins.size === 0) return filter.reviewFilter === "needs-my-review";
    for (const snapshot of snapshots.values()) {
      if (snapshot.rows.some((row) => row.reviewRequestedFrom !== undefined)) return true;
    }
    return filter.reviewFilter === "needs-my-review";
  }, [filter.reviewFilter, snapshots, viewerLogins]);

  const reviewOptions = useMemo<
    ReadonlyArray<{ readonly id: PullRequestReviewFilter; readonly label: string }>
  >(
    () => [
      { id: "any", label: MOBILE_COPY.pullRequestsReviewAny },
      ...(hasReviewRequestsPayload
        ? [{ id: "needs-my-review" as const, label: MOBILE_COPY.pullRequestsReviewMine }]
        : []),
      { id: "pending", label: MOBILE_COPY.pullRequestReviewPending },
      { id: "changes-requested", label: MOBILE_COPY.pullRequestReviewChanges },
      { id: "approved", label: MOBILE_COPY.pullRequestReviewApproved },
    ],
    [hasReviewRequestsPayload],
  );

  const projectOptions = useMemo(
    () => listPullRequestProjects(snapshots, filter.hostId),
    [filter.hostId, snapshots],
  );
  const selectedProjectId =
    filter.project === "all" ? "all" : `${filter.project.hostId}:${filter.project.projectId}`;

  const pullRequests = useMemo(
    () => filterAndSortMobilePullRequests({ snapshots, filter, viewerLogins }),
    [filter, snapshots, viewerLogins],
  );
  // A computer's name says something only where the list covers more than one.
  const namesComputer = useMemo(() => runsOnSeveralComputers(pullRequests), [pullRequests]);
  const groups = useMemo(
    () => groupMobilePullRequests(pullRequests, filter.groupBy),
    [filter.groupBy, pullRequests],
  );

  // Each computer out of reach once took a paragraph of its own, then all of
  // them a card, over a list they rarely change. They are a sign at the end of
  // the filters, which opens to each computer's notice.
  const { notices, outOfReach } = useMemo(() => {
    const items: Array<{
      readonly key: string;
      readonly text: string;
      readonly tone: "muted" | "caution" | "failed";
    }> = [];
    const unreached: Array<{ readonly key: string; readonly text: string }> = [];
    if (refreshing && snapshots.size > 0) {
      items.push({ key: "refreshing", text: MOBILE_COPY.pullRequestsRefreshing, tone: "muted" });
    }
    for (const snapshot of snapshots.values()) {
      if (filter.hostId !== "all" && snapshot.hostId !== filter.hostId) continue;
      const prefix = severalHosts ? `${label(snapshot.hostId)}: ` : "";
      if (snapshot.notice !== undefined && snapshot.outOfReach) {
        unreached.push({ key: snapshot.hostId, text: `${prefix}${snapshot.notice}` });
      } else if (snapshot.notice !== undefined) {
        items.push({
          key: `${snapshot.hostId}:${snapshot.state}`,
          text: `${prefix}${snapshot.notice}`,
          tone:
            // Unavailable is a read that failed, as an error is; a rate limit
            // and a stale read clear by themselves and ask nothing.
            snapshot.state === "error" || snapshot.state === "unavailable"
              ? "failed"
              : snapshot.state === "rate-limited" || snapshot.state === "stale"
                ? "caution"
                : "muted",
        });
      }
      if (snapshot.truncated) {
        items.push({
          key: `${snapshot.hostId}:more`,
          text: `${prefix}${MOBILE_COPY.pullRequestsTruncated}`,
          tone: "muted",
        });
      }
    }
    return { notices: items, outOfReach: unreached };
  }, [filter.hostId, label, refreshing, severalHosts, snapshots]);

  const openPullRequest = useCallback(
    (pullRequest: MobilePullRequest, initialTab?: PullRequestDetailTab) => {
      const siblingRows = snapshots.get(pullRequest.hostId)?.rows;
      props.onOpen({
        hostId: pullRequest.hostId,
        target: mobilePullRequestTarget(pullRequest.row),
        ...(pullRequest.forgeHost === undefined ? {} : { forgeHost: pullRequest.forgeHost }),
        row: pullRequest.row,
        hostStale: pullRequest.stale === true,
        ...(initialTab === undefined ? {} : { initialTab }),
        ...(siblingRows === undefined ? {} : { siblingRows }),
      });
    },
    [props, snapshots],
  );

  const linkedThreadFor = useCallback(
    (pullRequest: MobilePullRequest): MobileInboxRow | undefined => {
      for (const linked of pullRequest.row.linkedThreads) {
        const found = threadRows.find(
          (entry) =>
            entry.hostId === pullRequest.hostId &&
            entry.mode === "code" &&
            entry.threadId === String(linked.threadId),
        );
        if (found !== undefined) return found;
      }
      return undefined;
    },
    [threadRows],
  );

  const activeView = savedViews.find((entry) => entry.id === activeViewId);
  const saveNewView = () => {
    const trimmed = newViewName.trim();
    if (trimmed.length === 0) return;
    const id = globalThis.crypto.randomUUID();
    const next = createSavedPullRequestView(savedViews, { id, name: trimmed, filter });
    setSavedViews(next);
    persistSavedPullRequestViews(next);
    setActiveViewId(id);
    setNewViewName("");
    setViewsOpen(false);
  };
  const updateCurrentView = () => {
    if (activeViewId === undefined) return;
    const next = updateSavedPullRequestView(savedViews, activeViewId, { filter });
    setSavedViews(next);
    persistSavedPullRequestViews(next);
    setViewsOpen(false);
  };
  const removeSavedView = (id: string) => {
    const next = deleteSavedPullRequestView(savedViews, id);
    setSavedViews(next);
    persistSavedPullRequestViews(next);
    if (activeViewId === id) setActiveViewId(undefined);
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        // A card stands on the page's margin, which is narrower than the sidebar's.
        notices: { marginHorizontal: embedded ? SIDEBAR_ROW.edge - space.md : 0 },
        content: {
          paddingBottom: embedded ? SIDEBAR_FOOT_CLEARANCE : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        filterRow: {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: embedded ? SIDEBAR_ROW.edge - space.sm : space.sm,
        },
        filterIcon: {
          width: FILTER_WORD.height,
          minHeight: FILTER_WORD.height,
          alignItems: "center",
          justifyContent: "center",
        },
        filters: {
          flex: 1,
          flexDirection: "row",
          minHeight: FILTER_WORD.height,
          alignItems: "center",
          gap: FILTER_WORD.gap,
        },
        summary: { flex: 1, ...FILTER_WORD.text, color: colors.textPrimary },
        filterName: { flexShrink: 1, ...FILTER_WORD.text },
        filterChoices: {
          paddingHorizontal: embedded ? SIDEBAR_ROW.edge - space.sm : space.sm,
          paddingBottom: space.sm,
        },
        // A computer out of reach is a failure, not a wait on the person: it
        // takes the negative ink, as its row does on Home, never amber.
        warning: {
          minHeight: FILTER_WORD.height,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingLeft: space.sm,
          paddingRight: space.sm,
        },
        warningPressed: { opacity: 0.6 },
        warningCount: { ...FILTER_WORD.text, color: colors.danger },
        sheetContent: { paddingBottom: space.lg, gap: space.sm },
        saveBox: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
        },
        input: {
          flex: 1,
          minHeight: 38,
          paddingHorizontal: space.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surfaceElevatedSolid,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        saveAction: {
          paddingHorizontal: space.md,
          paddingVertical: 9,
          borderRadius: radii.sm,
          backgroundColor: colors.send,
        },
        saveActionDisabled: { opacity: 0.45 },
        saveActionText: {
          color: colors.sendLabel,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
      }),
    [colors, embedded],
  );

  const firstRead = loading && snapshots.size === 0;
  const filtered = !isDefaultPullRequestViewFilter(filter);
  // With nothing listed the notices are the answer, so they stand open.
  const nothingListed = !firstRead && groups.length === 0;
  const unreached = outOfReachOpen || nothingListed ? outOfReach : [];
  const activeValues = [
    filter.query.trim() ? `“${filter.query.trim()}”` : undefined,
    filter.stateFilter !== "any"
      ? STATE_OPTIONS.find((o) => o.id === filter.stateFilter)?.label
      : undefined,
    filter.reviewFilter !== "any"
      ? reviewOptions.find((o) => o.id === filter.reviewFilter)?.label
      : undefined,
    filter.hostId !== "all" ? label(filter.hostId) : undefined,
    filter.project !== "all"
      ? formatScreenshotSafeLabel(
          projectOptions.find((o) => `${o.hostId}:${o.projectId}` === selectedProjectId)?.name ??
            t("Unavailable project"),
        )
      : undefined,
    filter.groupBy !== "status"
      ? GROUP_OPTIONS.find((o) => o.id === filter.groupBy)?.label
      : undefined,
    filter.sort !== "updated" ? SORT_OPTIONS.find((o) => o.id === filter.sort)?.label : undefined,
  ].filter((value) => value !== undefined);
  const filterLabel =
    activeValues.length === 0 ? t("Filters") : t`Filters · ${activeValues.length}`;
  const summary =
    activeValues.length > 0
      ? activeValues.join(" · ")
      : (activeView?.name ?? MOBILE_COPY.pullRequestsStateAny);
  const resetFilters = () => {
    updateFilter(DEFAULT_PULL_REQUEST_VIEW_FILTER);
    setActiveViewId(undefined);
    setFiltersOpen(false);
  };
  const viewsButtonLabel = activeView?.name ?? MOBILE_COPY.pullRequestsViews;

  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-pull-requests">
      {embedded ? (
        <SidebarHeader
          spoken={MOBILE_SCREEN_TITLES.pullRequests}
          testID="mobile-sidebar-title"
          title={MOBILE_SCREEN_TITLES.pullRequests}
          {...props.titleMenu}
        />
      ) : (
        <ScreenHeader
          place
          search={{
            placeholder: MOBILE_COPY.searchPullRequests,
            onChangeText: (query) => updateFilter({ query }),
          }}
          title={MOBILE_SCREEN_TITLES.pullRequests}
          titleMenu={props.titleMenu}
        />
      )}
      <PageScroll
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            onRefresh={() => void load(true)}
            refreshing={refreshing}
            tintColor={colors.accent}
          />
        }
      >
        <View style={styles.filterRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${MOBILE_COPY.pullRequestsViews}, ${viewsButtonLabel}`}
            onPress={() => setViewsOpen(true)}
            style={styles.filterIcon}
            testID="mobile-prs-views"
          >
            <Icon
              color={activeView === undefined ? colors.textSecondary : colors.accent}
              name="bookmark-outline"
              size={19}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${filterLabel}, ${summary}`}
            accessibilityState={{ expanded: filtersOpen }}
            onPress={() => setFiltersOpen((open) => !open)}
            style={styles.filters}
            testID="mobile-prs-filters"
          >
            <Text style={styles.summary} numberOfLines={1} testID="mobile-prs-filter-value">
              {summary}
            </Text>
            <Text
              style={[
                styles.filterName,
                { color: filtered ? colors.accent : colors.textSecondary },
              ]}
            >
              {filterLabel}
            </Text>
            <Icon
              name={filtersOpen ? "chevron-up" : "chevron-down"}
              color={colors.textSecondary}
              size={FILTER_WORD.chevron}
            />
          </Pressable>
          {filtered ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Reset filters and search")}
              onPress={resetFilters}
              style={styles.filterIcon}
              testID="mobile-prs-filter-reset"
            >
              <Icon color={colors.textSecondary} name="close-circle-outline" size={19} />
            </Pressable>
          ) : null}
          {outOfReach.length === 0 || nothingListed ? undefined : (
            <Pressable
              accessibilityLabel={MOBILE_COPY.pullRequestsOutOfReach(outOfReach.length)}
              accessibilityRole="button"
              accessibilityState={{ expanded: outOfReachOpen }}
              onPress={() => setOutOfReachOpen((open) => !open)}
              style={({ pressed }) => [styles.warning, pressed ? styles.warningPressed : null]}
              testID="mobile-pr-out-of-reach"
            >
              <Icon color={colors.danger} name="warning-outline" size={16} />
              <Text style={styles.warningCount}>{outOfReach.length}</Text>
            </Pressable>
          )}
        </View>
        {filtersOpen ? (
          <View style={styles.filterChoices} testID="mobile-prs-filter-choices">
            <ChoicePill
              look="setting"
              onSelect={(groupBy) => updateFilter({ groupBy })}
              options={GROUP_OPTIONS}
              selected={filter.groupBy}
              testID="mobile-prs-group-by"
              title={MOBILE_COPY.pullRequestsGroupBy}
            />
            <ChoicePill
              look="setting"
              neutral="any"
              onSelect={(stateFilter) => updateFilter({ stateFilter })}
              options={STATE_OPTIONS}
              selected={filter.stateFilter}
              testID="mobile-prs-filter-state"
              title={MOBILE_COPY.pullRequestsStateFilter}
            />
            <ChoicePill
              look="setting"
              neutral="any"
              onSelect={(reviewFilter) => updateFilter({ reviewFilter })}
              options={reviewOptions}
              selected={filter.reviewFilter}
              testID="mobile-prs-filter-review"
              title={MOBILE_COPY.pullRequestsReviewFilter}
            />
            <ChoicePill
              look="setting"
              neutral="updated"
              onSelect={(sort) => updateFilter({ sort })}
              options={SORT_OPTIONS}
              selected={filter.sort}
              testID="mobile-prs-sort"
              title={MOBILE_COPY.pullRequestsSort}
            />
            {severalHosts || filter.hostId !== "all" ? (
              <ChoicePill
                look="setting"
                neutral="all"
                onSelect={(hostId) => updateFilter({ hostId })}
                options={[
                  { id: "all", label: MOBILE_COPY.allHosts },
                  ...hosts.map((host) => ({ id: String(host.hostId), label: host.label })),
                ]}
                selected={filter.hostId}
                testID="mobile-prs-filter-host"
                title={MOBILE_COPY.workspaces}
              />
            ) : null}
            {projectOptions.length > 0 || filter.project !== "all" ? (
              <ChoicePill
                look="setting"
                neutral="all"
                onSelect={(id) => {
                  const chosen = projectOptions.find(
                    (entry) => `${entry.hostId}:${entry.projectId}` === id,
                  );
                  updateFilter({
                    project:
                      chosen === undefined
                        ? "all"
                        : { hostId: chosen.hostId, projectId: chosen.projectId },
                  });
                }}
                options={[
                  { id: "all", label: MOBILE_COPY.allProjects },
                  ...projectOptions.map((entry) => ({
                    id: `${entry.hostId}:${entry.projectId}`,
                    label: formatScreenshotSafeLabel(entry.name),
                  })),
                ]}
                selected={selectedProjectId}
                testID="mobile-prs-filter-project"
                title={MOBILE_COPY.projects}
              />
            ) : null}
            {/* The sidebar's own search field already shows its words. */}
            {!embedded && filter.query.trim().length > 0 ? (
              <FilterWord
                label={`“${filter.query.trim()}” ×`}
                on
                onPress={() => updateFilter({ query: "" })}
                spoken={t`Clear search ${filter.query.trim()}`}
                testID="mobile-prs-active-query"
              />
            ) : null}
          </View>
        ) : null}

        {notices.length === 0 && unreached.length === 0 ? null : (
          <View style={styles.notices}>
            <ListSection testID="mobile-pr-notices">
              {unreached.map((notice, index) => (
                <ListNote
                  key={notice.key}
                  last={notices.length === 0 && index === unreached.length - 1}
                  text={notice.text}
                  tone={colors.textSecondary}
                />
              ))}
              {notices.map((notice, index) => (
                <ListNote
                  key={notice.key}
                  last={index === notices.length - 1}
                  text={notice.text}
                  {...(notice.tone === "caution" ? { icon: "warning-outline" as const } : {})}
                  tone={
                    notice.tone === "failed"
                      ? colors.danger
                      : notice.tone === "caution"
                        ? colors.textPrimary
                        : colors.textSecondary
                  }
                />
              ))}
            </ListSection>
          </View>
        )}
        {firstRead ? <SkeletonRows plain /> : null}
        {groups.map((group) => (
          <PullRequestGroup
            hasOpenableThread={
              props.onOpenThread === undefined
                ? undefined
                : (pullRequest) => linkedThreadFor(pullRequest) !== undefined
            }
            hideRepository={filter.groupBy === "repository"}
            hostLabel={namesComputer ? label : undefined}
            inset={embedded}
            key={group.id}
            label={group.label}
            onOpen={(pullRequest) => openPullRequest(pullRequest)}
            onSwipeChanges={(pullRequest) => openPullRequest(pullRequest, "changes")}
            onSwipeRefresh={(pullRequest) => void load(true, pullRequest.hostId)}
            onSwipeReview={(pullRequest) => openPullRequest(pullRequest, "conversation")}
            onSwipeThread={
              props.onOpenThread === undefined
                ? undefined
                : (pullRequest) => {
                    const found = linkedThreadFor(pullRequest);
                    if (found !== undefined) props.onOpenThread?.(found);
                  }
            }
            pullRequests={group.pullRequests}
            selectedKey={props.selectedKey}
            testID={`mobile-pr-group-${group.id}`}
          />
        ))}
        {firstRead || groups.length > 0 ? null : (
          <EmptyPlace
            icon="git-pull-request-outline"
            text={
              transports.length === 0
                ? MOBILE_COPY.pullRequestsNoHosts
                : filtered
                  ? MOBILE_COPY.pullRequestsSearchNone
                  : MOBILE_COPY.pullRequestsNone
            }
          />
        )}
      </PageScroll>

      <BottomSheet
        contentStyle={styles.sheetContent}
        onClose={() => setViewsOpen(false)}
        size="fitted"
        testID="mobile-prs-views-sheet"
        title={MOBILE_COPY.pullRequestsViews}
        visible={viewsOpen}
      >
        <ListSection footer={MOBILE_COPY.pullRequestsViewsSavedOnPhone}>
          <ListRow
            accessory={activeViewId === undefined && !filtered ? "check" : "none"}
            label={MOBILE_COPY.pullRequestsViewsDefault}
            last={savedViews.length === 0}
            onPress={() => {
              resetFilters();
              setViewsOpen(false);
            }}
            testID="mobile-prs-view-reset"
          />
          {savedViews.map((view, index) => (
            <ListRow
              accessory={activeViewId === view.id ? "check" : "none"}
              key={view.id}
              label={formatScreenshotSafeLabel(view.name)}
              last={index === savedViews.length - 1}
              onPress={() => {
                const nextFilter = extractPullRequestViewFilter(view);
                props.onExternalQueryChange?.(nextFilter.query);
                setFiltersOpen(false);
                setFilter(nextFilter);
                setActiveViewId(view.id);
                setViewsOpen(false);
              }}
              testID={`mobile-prs-saved-view-${index}`}
            />
          ))}
        </ListSection>

        {activeView !== undefined ? (
          <ListSection>
            <ListRow
              accessory="none"
              label={MOBILE_COPY.pullRequestsViewsUpdateAction}
              labelTone={colors.accent}
              onPress={updateCurrentView}
              testID="mobile-prs-view-update"
            />
            <ListRow
              accessory="none"
              label={MOBILE_COPY.pullRequestsViewsDeleteAction}
              labelTone={colors.danger}
              last
              onPress={() => removeSavedView(activeView.id)}
              testID="mobile-prs-view-delete"
            />
          </ListSection>
        ) : null}

        <ListSection title={MOBILE_COPY.pullRequestsViewsSaveTitle}>
          <View style={styles.saveBox}>
            <TextInput
              accessibilityLabel={MOBILE_COPY.pullRequestsViewsNamePlaceholder}
              onChangeText={setNewViewName}
              placeholder={MOBILE_COPY.pullRequestsViewsNamePlaceholder}
              placeholderTextColor={colors.textTertiary}
              style={styles.input}
              testID="mobile-prs-view-name-input"
              value={newViewName}
            />
            <Pressable
              accessibilityRole="button"
              disabled={newViewName.trim().length === 0}
              onPress={saveNewView}
              style={[
                styles.saveAction,
                newViewName.trim().length === 0 ? styles.saveActionDisabled : null,
              ]}
              testID="mobile-prs-view-save"
            >
              <Text style={styles.saveActionText}>{MOBILE_COPY.pullRequestsViewsSaveAction}</Text>
            </Pressable>
          </View>
        </ListSection>
      </BottomSheet>
    </ScreenBody>
  );
}
