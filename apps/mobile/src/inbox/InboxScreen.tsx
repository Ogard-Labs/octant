import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { space, typography, useTheme } from "../../design-system";
import { livePlaceListState, useKeptScroll, usePlaceList } from "../navigation/placeListState";
import { SIDEBAR_SEARCH_CLEARANCE } from "../navigation/columns";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { FilterChips } from "../ui/FilterChips";
import { inboxFilterCounts, MOBILE_INBOX_FILTERS, rowsForInboxFilter } from "./inboxFilters";
import { EmptyPlace } from "../ui/EmptyPlace";
import { useMobileThreads } from "./MobileThreadsContext";
import {
  buildRecentNotificationsSnapshot,
  fetchAllHostsRecentNotifications,
  formatNotificationAge,
  type RecentNotificationHostInput,
} from "./recentNotifications";
import { SearchPill } from "./SearchPill";
import { ThreadListNotices } from "./ThreadListNotices";
import { ThreadGroup } from "./ThreadGroup";
import { ScreenBody } from "../navigation/ScreenBody";

/** What waits on the person, followed by recent notifications from every paired computer. */
export function InboxScreen(props: {
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Rendered inside the iPad/tablet workbench sidebar (header and search live there). */
  readonly embeddedInSidebar?: boolean | undefined;
  /** Key of the thread currently open in the stage (`hostId:mode:threadId`). */
  readonly selectedKey?: string | undefined;
}) {
  const embedded = props.embeddedInSidebar === true;
  const { colors } = useTheme();
  const { environment, hosts, transports } = useMobileSession();
  const { rows, loading, refresh } = useMobileThreads();
  // The place keeps these, so folding or unfolding the phone keeps them too.
  const [{ search: query, filter }, keep] = usePlaceList(livePlaceListState.inbox);
  const keptScroll = useKeptScroll(livePlaceListState.inbox);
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
      void refresh();
      void refreshRecent();
    }, [refresh, refreshRecent]),
  );

  const counts = useMemo(() => inboxFilterCounts(rows), [rows]);
  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return rowsForInboxFilter(rows, filter).filter(
      (row) => wanted.length === 0 || row.title.toLowerCase().includes(wanted),
    );
  }, [filter, query, rows]);

  const recent = useMemo(() => {
    const snapshot = buildRecentNotificationsSnapshot({
      hosts: recentHostInputs,
      knownRows: rows,
    });
    const wanted = query.trim().toLowerCase();
    if (wanted.length === 0) return snapshot;
    return {
      notices: snapshot.notices,
      rows: snapshot.rows.filter(
        (entry) =>
          entry.title.toLowerCase().includes(wanted) ||
          entry.kindLabel.toLowerCase().includes(wanted) ||
          entry.hostLabel.toLowerCase().includes(wanted),
      ),
    };
  }, [query, recentHostInputs, rows]);

  const multipleHosts = hosts.length > 1;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          paddingBottom: embedded ? SIDEBAR_SEARCH_CLEARANCE : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        searchPill: { paddingHorizontal: space.md },
        recentHeading: {
          minHeight: 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: space.md,
          marginTop: space.md,
        },
        recentHeadingLabel: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
        },
        recentHeadingLine: {
          flex: 1,
          height: StyleSheet.hairlineWidth,
          backgroundColor: colors.hairline,
        },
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
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-inbox">
      {embedded ? null : (
        <ScreenHeader
          search={{
            placeholder: MOBILE_COPY.searchInbox,
            onChangeText: (search) => keep({ search }),
            text: query,
          }}
          place
          title={MOBILE_SCREEN_TITLES.inbox}
        />
      )}
      <ScrollView
        {...keptScroll}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
      >
        <ThreadListNotices />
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
        {loading && rows.length === 0 ? <ActivityIndicator color={colors.accent} /> : null}
        {shown.length > 0 ? (
          <ThreadGroup
            inset={embedded}
            label={MOBILE_COPY.needsAttention}
            onOpen={props.onOpenThread}
            rows={shown}
            selectedKey={props.selectedKey}
          />
        ) : loading && rows.length === 0 ? null : (
          <EmptyPlace
            icon="file-tray-outline"
            text={query.trim().length > 0 ? MOBILE_COPY.searchNone : empty}
          />
        )}
        {showRecentSection ? (
          <View testID="mobile-inbox-recent-notifications">
            <View accessibilityRole="header" accessible style={styles.recentHeading}>
              <Text style={styles.recentHeadingLabel}>Recent notifications</Text>
              <View style={styles.recentHeadingLine} />
            </View>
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
      </ScrollView>
    </ScreenBody>
  );
}
