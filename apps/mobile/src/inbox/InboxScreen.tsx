import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { space, typography, useTheme } from "../../design-system";
import { livePlaceListState, usePlaceList } from "../navigation/placeListState";
import { SIDEBAR_SEARCH_CLEARANCE } from "../navigation/columns";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { FilterChips } from "../ui/FilterChips";
import { GroupHeading } from "../ui/GroupHeading";
import { inboxFilterCounts, MOBILE_INBOX_FILTERS, rowsForInboxFilter } from "./inboxFilters";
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
import { useThreadSelection } from "./useThreadSelection";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { ScreenBody } from "../navigation/ScreenBody";
import { SkeletonRows } from "../ui/SkeletonRows";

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
    const results = await fetchAllHostsRecentNotifications({ hosts, transports });
    if (recentRequest.current !== token) return;
    setRecentHostInputs(results);
  }, [environment.kind, hosts, transports]);

  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
      void refreshRecent();
    }, [refreshIfStale, refreshRecent]),
  );

  const counts = useMemo(() => inboxFilterCounts(rows), [rows]);
  const shown = useMemo(() => {
    return rowsForInboxFilter(rows, filter).filter((row) =>
      threadMatchesQuery(row, query, { projectName, computerLabel: hostLabel }),
    );
  }, [filter, hostLabel, projectName, query, rows]);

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
  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          paddingBottom: embedded ? SIDEBAR_SEARCH_CLEARANCE : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        searchPill: { paddingHorizontal: space.md },
        recentNotice: {
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
        },
        recentRow: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
          gap: 2,
        },
        recentRowLast: {
          borderBottomWidth: 0,
        },
        recentRowMeta: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
        },
        recentKind: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        recentTime: {
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
        },
        recentTitle: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        recentTitleUnavailable: {
          color: colors.textTertiary,
          fontStyle: "italic",
        },
      }),
    [colors, embedded],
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
      {embedded ? null : (
        <ScreenHeader
          selection={selection}
          actions={
            props.onOpenActivity
              ? [
                  {
                    label: "Activity across computers",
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
                <GroupHeading label="Recent notifications" />
                {recent.notices.map((notice) => (
                  <Text
                    key={`${notice.hostId}:${notice.kind}`}
                    style={styles.recentNotice}
                    testID={`mobile-recent-notice-${notice.hostId}`}
                  >
                    {notice.message}
                  </Text>
                ))}
                {recent.rows.map((entry, index) => {
                  const last = index === recent.rows.length - 1;
                  const metaLabel = multipleHosts
                    ? `${entry.kindLabel} · ${entry.hostLabel}`
                    : entry.kindLabel;
                  const age = formatNotificationAge(entry.recordedAt);
                  const content = (
                    <>
                      <View style={styles.recentRowMeta}>
                        <Text numberOfLines={1} style={styles.recentKind}>
                          {metaLabel}
                        </Text>
                        <Text style={styles.recentTime}>{age}</Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.recentTitle,
                          entry.available ? null : styles.recentTitleUnavailable,
                        ]}
                      >
                        {entry.title}
                      </Text>
                    </>
                  );
                  if (!entry.available || entry.row === undefined) {
                    return (
                      <View
                        accessible
                        accessibilityLabel={`${metaLabel}, ${entry.title}, ${age}`}
                        key={entry.id}
                        style={[styles.recentRow, last ? styles.recentRowLast : null]}
                        testID={`mobile-recent-notification-unavailable-${entry.threadId}`}
                      >
                        {content}
                      </View>
                    );
                  }
                  const targetRow = entry.row;
                  return (
                    <Pressable
                      accessibilityLabel={`${metaLabel}, ${entry.title}, ${age}`}
                      accessibilityRole="button"
                      key={entry.id}
                      onPress={() => props.onOpenThread(targetRow)}
                      style={[styles.recentRow, last ? styles.recentRowLast : null]}
                      testID={`mobile-recent-notification-${entry.threadId}`}
                    >
                      {content}
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </>
        }
        header={
          <>
            <ThreadListNotices />
            <OutboxEntry onOpenThread={props.onOpenThread} />
            <FilterChips
              onSelect={(chosen) => keep({ filter: chosen })}
              options={MOBILE_INBOX_FILTERS.map((option) => ({
                id: option.id,
                label: option.label,
                count: counts[option.id],
              }))}
              selected={filter}
              testID="mobile-inbox-filter"
            />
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
            {loading && rows.length === 0 ? <SkeletonRows rows={3} /> : null}
            {shown.length === 0 && !(loading && rows.length === 0) ? (
              <EmptyPlace
                icon="file-tray-outline"
                text={query.trim().length > 0 ? MOBILE_COPY.searchNone : empty}
              />
            ) : null}
          </>
        }
        inset={embedded}
        items={listItems}
        onOpen={props.onOpenThread}
        kept={livePlaceListState.inbox}
        selectedKey={props.selectedKey}
      />
      <ThreadUndo />
    </ScreenBody>
  );
}
