import { useCallback, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { radii, space, typography, useTheme } from "../../design-system";
import { livePlaceListState, usePlaceList } from "../navigation/placeListState";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { SidebarHeader, useSidebarFoot } from "../navigation/SidebarHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { FilterChips } from "../ui/FilterChips";
import { GroupHeading } from "../ui/GroupHeading";
import {
  inboxFilterCounts,
  MOBILE_INBOX_FILTERS,
  offeredInboxFilters,
  rowsForInboxFilter,
} from "./inboxFilters";
import { EmptyPlace } from "../ui/EmptyPlace";
import { useThreadViews } from "./useThreadViews";
import { useMobileThreadActions, useMobileThreads } from "./MobileThreadsContext";
import { threadMatchesQuery } from "./agentsListPresentation";
import { useFollowThreadList } from "./useFollowThreadList";
import {
  buildRecentNotificationsSnapshot,
  fetchAllHostsRecentNotifications,
  formatNotificationAge,
  type RecentNotificationHostInput,
} from "./recentNotifications";
import { SearchPill } from "./SearchPill";
import { OutboxEntry } from "../outbox/OutboxEntry";
import { ThreadListNotices } from "./ThreadListNotices";
import { ThreadList } from "./ThreadList";
import { runsOnSeveralComputers } from "./threadRowPresentation";
import { useThreadSelection } from "./useThreadSelection";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { ScreenBody } from "../navigation/ScreenBody";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { SkeletonRows } from "../ui/SkeletonRows";
import { useMinute } from "./useMinute";
import { t, tShared } from "../language/translate";

/** What waits on the person, followed by recent notifications from every paired computer. */
export function InboxScreen(props: {
  readonly onOpenActivity?: (() => void) | undefined;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Rendered inside the iPad/tablet workbench sidebar (header and search live there). */
  readonly embeddedInSidebar?: boolean | undefined;
  /** Key of the thread currently open in the stage (`hostId:mode:threadId`). */
  readonly selectedKey?: string | undefined;
}) {
  const embedded = props.embeddedInSidebar === true;
  const { colors } = useTheme();
  const { environment, hosts, transports } = useMobileSession();
  const { loading, refreshIfStale } = useMobileThreads();
  const { rows, restricted, ready } = useThreadViews().focus;
  const { hostLabel, projectName } = useMobileThreadActions();
  useFollowThreadList();
  // The place keeps these, so folding or unfolding the phone keeps them too.
  const [{ search: query, filter }, keep] = usePlaceList(livePlaceListState.inbox);
  const [recentHostInputs, setRecentHostInputs] = useState<
    ReadonlyArray<RecentNotificationHostInput>
  >([]);
  const recentRequest = useRef(0);

  const refreshRecent = useCallback(async () => {
    if (environment.kind !== "live" || hosts.length === 0) {
      setRecentHostInputs([]);
      return;
    }
    const token = (recentRequest.current += 1);
    const results = await fetchAllHostsRecentNotifications({
      hosts,
      transports,
      platform: Platform.OS === "android" ? "android" : "ios",
    });
    if (recentRequest.current !== token) return;
    setRecentHostInputs(results);
  }, [environment.kind, hosts, transports]);

  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
      void refreshRecent();
    }, [refreshIfStale, refreshRecent]),
  );

  // A snooze that runs out brings its thread here with no word from the computer.
  const now = useMinute();
  const counts = useMemo(() => inboxFilterCounts(rows, now), [now, rows]);
  const offered = offeredInboxFilters(counts, filter);
  const listed = useMemo(() => rowsForInboxFilter(rows, filter, now), [filter, now, rows]);
  const namesComputer = useMemo(() => runsOnSeveralComputers(listed), [listed]);
  const shown = useMemo(
    () =>
      listed.filter((row) =>
        threadMatchesQuery(row, query, { projectName, computerLabel: hostLabel }),
      ),
    [hostLabel, listed, projectName, query],
  );

  const listItems = useMemo(
    () =>
      flattenThreadGroups(
        // A heading over nothing would follow the empty message.
        shown.length === 0
          ? []
          : [
              {
                id: "needs-attention",
                label: MOBILE_COPY.needsAttention,
                rows: shown,
                folded: false,
                foldable: false,
              },
            ],
        props.selectedKey,
      ),
    [props.selectedKey, shown],
  );

  const recent = useMemo(() => {
    const snapshot = buildRecentNotificationsSnapshot({
      hosts: recentHostInputs,
      knownRows: rows,
    });
    const wanted = query.trim().toLowerCase();
    if (!ready) return { rows: [], notices: [] };
    return {
      notices: restricted ? [] : snapshot.notices,
      rows: snapshot.rows.filter(
        (entry) =>
          (!restricted || entry.available) &&
          (entry.title.toLowerCase().includes(wanted) ||
            entry.kindLabel.toLowerCase().includes(wanted) ||
            entry.hostLabel.toLowerCase().includes(wanted)),
      ),
    };
  }, [query, recentHostInputs, rows, restricted, ready]);

  const multipleHosts = hosts.length > 1;
  const sidebarFoot = useSidebarFoot();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          paddingBottom: embedded ? sidebarFoot : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        searchPill: { paddingHorizontal: space.md },
        recentNotice: {
          paddingHorizontal: embedded ? SIDEBAR_ROW.edge : space.md,
          paddingVertical: space.xs,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        // In the sidebar a row stands in from the edge, as its thread rows do.
        recentPlace: embedded ? { paddingHorizontal: space.xs, paddingVertical: 1 } : {},
        recentRow: {
          paddingHorizontal: embedded ? SIDEBAR_ROW.gutter : space.md,
          paddingVertical: space.sm,
          borderRadius: embedded ? radii.sm : 0,
          gap: 1,
        },
        recentRowRuled: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        recentRowPressed: { backgroundColor: colors.controlHover },
        recentFirstLine: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
        recentTime: {
          marginTop: 1,
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        recentTitle: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          lineHeight: typography.rowLabel.lineHeight,
          fontWeight: typography.rowLabel.fontWeight,
        },
        recentMeta: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        recentTitleUnavailable: {
          color: colors.textTertiary,
          fontStyle: "italic",
        },
      }),
    [colors, embedded, sidebarFoot],
  );
  const empty =
    transports.length === 0
      ? MOBILE_COPY.inboxEmpty
      : (MOBILE_INBOX_FILTERS.find((option) => option.id === filter)?.empty ?? "");
  const showRecentSection =
    environment.kind === "live" && (recent.rows.length > 0 || recent.notices.length > 0);
  const selection = useThreadSelection(listItems);
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-inbox">
      {embedded ? (
        <SidebarHeader
          action={{
            label: MOBILE_COPY.selectThreads,
            icon: "checkmark-circle-outline",
            onPress: selection.start,
            testID: "mobile-sidebar-select",
          }}
          spoken={MOBILE_SCREEN_TITLES.inbox}
          testID="mobile-sidebar-title"
          title={MOBILE_SCREEN_TITLES.inbox}
        />
      ) : (
        <ScreenHeader
          selection={selection}
          actions={
            props.onOpenActivity
              ? [
                  {
                    label: MOBILE_COPY.overviewTitle,
                    icon: "pulse-outline",
                    onPress: props.onOpenActivity,
                    testID: "mobile-open-activity",
                  },
                ]
              : []
          }
          search={{
            placeholder: MOBILE_COPY.searchInbox,
            onChangeText: (search) => keep({ search }),
            text: query,
          }}
          place
          title={MOBILE_SCREEN_TITLES.inbox}
        />
      )}
      <ThreadList
        selection={selection}
        contentContainerStyle={styles.content}
        footer={
          <>
            {showRecentSection ? (
              <View testID="mobile-inbox-recent-notifications">
                <GroupHeading inset={embedded} label={t("Recent notifications")} />
                {recent.notices.map((notice) => (
                  <Text
                    key={`${notice.hostId}:${notice.kind}`}
                    style={styles.recentNotice}
                    testID={`mobile-recent-notice-${notice.hostId}`}
                  >
                    {tShared(notice.message)}
                  </Text>
                ))}
                {recent.rows.map((entry, index) => {
                  const ruled = !embedded && index < recent.rows.length - 1;
                  const metaLabel = multipleHosts
                    ? `${entry.kindLabel} · ${entry.hostLabel}`
                    : entry.kindLabel;
                  const age = formatNotificationAge(entry.recordedAt, now.getTime());
                  const spoken = `${entry.title}, ${metaLabel}, ${age}`;
                  const content = (
                    <>
                      <View style={styles.recentFirstLine}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.recentTitle,
                            entry.available ? null : styles.recentTitleUnavailable,
                          ]}
                        >
                          {entry.title}
                        </Text>
                        <Text style={styles.recentTime}>{age}</Text>
                      </View>
                      <Text numberOfLines={1} style={styles.recentMeta}>
                        {metaLabel}
                      </Text>
                    </>
                  );
                  if (!entry.available || entry.row === undefined) {
                    return (
                      <View key={entry.id} style={styles.recentPlace}>
                        <View
                          accessible
                          accessibilityLabel={spoken}
                          style={[styles.recentRow, ruled ? styles.recentRowRuled : null]}
                          testID={`mobile-recent-notification-unavailable-${entry.threadId}`}
                        >
                          {content}
                        </View>
                      </View>
                    );
                  }
                  const targetRow = entry.row;
                  return (
                    <View key={entry.id} style={styles.recentPlace}>
                      <Pressable
                        accessibilityLabel={spoken}
                        accessibilityRole="button"
                        {...(Platform.OS === "android"
                          ? { android_ripple: { color: colors.controlPressed } }
                          : {})}
                        onPress={() => props.onOpenThread(targetRow)}
                        style={({ pressed }) => [
                          styles.recentRow,
                          ruled ? styles.recentRowRuled : null,
                          pressed ? styles.recentRowPressed : null,
                        ]}
                        testID={`mobile-recent-notification-${entry.threadId}`}
                      >
                        {content}
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        }
        header={
          <>
            <ThreadListNotices inset={embedded} />
            <OutboxEntry inset={embedded} onOpenThread={props.onOpenThread} />
            {offered.length === 0 ? null : (
              <FilterChips
                inset={embedded}
                onSelect={(chosen) => keep({ filter: chosen })}
                options={MOBILE_INBOX_FILTERS.filter((option) => offered.includes(option.id)).map(
                  (option) => ({ id: option.id, label: option.label, count: counts[option.id] }),
                )}
                selected={filter}
                testID="mobile-inbox-filter"
              />
            )}
            {/* The sidebar's own search field already shows its words. */}
            {embedded ? null : (
              <View style={styles.searchPill}>
                <SearchPill
                  onClear={() => keep({ search: "" })}
                  search={query}
                  testID="mobile-inbox-active-query"
                />
              </View>
            )}
            {loading && rows.length === 0 ? <SkeletonRows inset={embedded} rows={3} /> : null}
            {shown.length === 0 && !(loading && rows.length === 0) ? (
              <EmptyPlace
                actions={
                  query.trim().length > 0
                    ? [
                        {
                          label: MOBILE_COPY.clearSearch,
                          onPress: () => keep({ search: "" }),
                          testID: "mobile-inbox-clear-search",
                        },
                      ]
                    : undefined
                }
                icon="file-tray-outline"
                text={query.trim().length > 0 ? MOBILE_COPY.searchNone : empty}
              />
            ) : null}
          </>
        }
        inset={embedded}
        items={listItems}
        namesComputer={namesComputer}
        onOpen={props.onOpenThread}
        kept={livePlaceListState.inbox}
        selectedKey={props.selectedKey}
      />
      <ThreadUndo />
    </ScreenBody>
  );
}
