import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useFrameSize } from "@react-navigation/elements";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { space, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES, mobileHostHealthLabel } from "../copy";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { CountTile } from "../ui/CountTile";
import { EmptyPlace } from "../ui/EmptyPlace";
import { GroupHeading } from "../ui/GroupHeading";
import { ListRow } from "../ui/NativeChrome";
import { SkeletonRows } from "../ui/SkeletonRows";
import {
  activityLabels,
  activityPullRequests,
  activityStates,
  computerActivity,
  type ActivityState,
  startReview,
  type DecisionReview,
} from "./computerActivity";
import { useMobileThreads } from "./MobileThreadsContext";
import { ThreadList } from "./ThreadList";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { threadRowInk } from "./threadRowPresentation";
import { useFollowThreadList } from "./useFollowThreadList";
import { ChoicePill } from "../ui/ChoicePill";
import { ToolButton } from "../ui/ToolButton";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useActivityRows } from "./useActivityRows";
import { FocusProfiles } from "./FocusProfiles";
import { OutboxEntry } from "../outbox/OutboxEntry";
import { useAppearance } from "../appearance/AppearanceContext";
import { activitySections } from "../appearance/AppearanceStore";
import type { MobilePullRequestRouteParams } from "../navigation/routes";
import { BottomSheet } from "../ui/BottomSheet";
import { threadPullRequestStatus } from "./threadRowState";
import { useThreadViews } from "./useThreadViews";

const icons = {
  asking: "file-tray",
  failed: "alert-circle-outline",
  working: "play-circle",
  finished: "checkmark-circle",
} as const;

const empty = {
  asking: MOBILE_COPY.countedNoneNeedsYou,
  failed: "No failed threads.",
  working: MOBILE_COPY.countedNoneWorking,
  finished: MOBILE_COPY.countedNoneToReview,
};

export function ActivityScreen(props: {
  readonly viewId: string | undefined;
  readonly onSelectView: (id: string | undefined) => void;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenThread: (row: MobileInboxRow, review?: DecisionReview) => void;
}) {
  const { colors } = useTheme();
  const { hosts, hostsLoaded, health } = useMobileSession();
  const { loading, refresh, refreshIfStale, hostLabel } = useMobileThreads();
  const { byHost, focus } = useThreadViews();
  const { preferences, setHiddenActivity } = useAppearance();
  const omitted = preferences.hiddenActivity;
  const [customizing, setCustomizing] = useState(false);
  const [showPulls, togglePulls] = useState(false);
  const { viewId: collectionId, onSelectView: selectCollection } = props;
  const { current, rows, collection, choices, computers } = useActivityRows(collectionId);
  const [expanded, setExpanded] = useState<boolean>();
  const [computer, selectComputer] = useState<string>();
  const [status, selectStatus] = useState<ActivityState>();
  useFollowThreadList();
  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
    }, [refreshIfStale]),
  );
  const hidden = useMemo(
    () => new Map([...byHost].map(([id, views]) => [id, views.hidden.activity])),
    [byHost],
  );
  const activity = useMemo(
    () => computerActivity(rows, current, computer, new Date()),
    [rows, current, computer],
  );
  const pulls = useMemo(() => activityPullRequests(activity.groups, hidden), [activity, hidden]);
  const states = activityStates.filter((s) => s === "asking" || !omitted?.includes(s));
  const items = useMemo(
    () =>
      flattenThreadGroups(
        activity.groups.filter((g) =>
          status === undefined ? g.id === "asking" || !omitted?.includes(g.id) : status === g.id,
        ),
      ),
    [activity, status, omitted],
  );
  const width = useFrameSize((frame) => frame.width, true);
  const { fontScale } = useWindowDimensions();
  const columns = Math.min(
    states.length,
    width / fontScale >= 520 ? 4 : width / fontScale >= 276 ? 2 : 1,
  );
  const decisions = activity.groups.find((g) => g.id === "asking")?.rows ?? [];
  const showComputers = expanded ?? (columns === 4 || current.size === 0);
  const unavailable = collectionId !== undefined && !collection;
  const selected = computers.find((h) => h.hostId === computer);
  const available = computer === undefined ? current.size > 0 : current.has(computer);
  const clear = () => {
    selectComputer(undefined);
    selectStatus(undefined);
    selectCollection(undefined);
  };
  return (
    <ScreenBody style={styles.fill} testID="mobile-activity">
      <ScreenHeader
        title={MOBILE_SCREEN_TITLES.activity}
        actions={[
          {
            icon: "options-outline",
            label: "Customize activity",
            testID: "mobile-activity-customize",
            onPress: () => setCustomizing(true),
          },
          {
            icon: "refresh-outline",
            label: "Refresh activity",
            disabled: loading,
            onPress: () => void refresh(),
            testID: "mobile-refresh-activity",
          },
        ]}
      />
      <ThreadList
        contentContainerStyle={styles.content}
        hiddenDetails={hidden}
        items={items}
        onOpen={(row) => props.onOpenThread(row)}
        header={
          <>
            {decisions.length > 0 && (status === undefined || status === "asking") ? (
              <View style={styles.review}>
                <ToolButton
                  primary
                  testID="mobile-activity-review"
                  label={
                    decisions.length === 1
                      ? "Review decision"
                      : `Review ${decisions.length} decisions`
                  }
                  onPress={() => {
                    const first = decisions[0];
                    if (first) props.onOpenThread(first, startReview(decisions, collectionId));
                  }}
                />
              </View>
            ) : null}
            {!collectionId ? (
              <OutboxEntry place="activity" onOpenThread={props.onOpenThread} />
            ) : null}
            {choices.length || collectionId ? (
              <View style={styles.scope}>
                <ChoicePill
                  title="Activity view"
                  neutral="all"
                  selected={collectionId ?? "all"}
                  testID="mobile-activity-collection"
                  options={[
                    { id: "all", label: "All projects" },
                    ...choices.map((c) => ({
                      id: c.id,
                      label:
                        formatScreenshotSafeLabel(c.name) +
                        (c.members.length === 1 && c.members[0]
                          ? " · " + hostLabel(c.members[0].hostId)
                          : ""),
                    })),
                    ...(collectionId && !collection
                      ? [{ id: collectionId, label: "View unavailable" }]
                      : []),
                  ]}
                  onSelect={(id) => {
                    selectCollection(id === "all" ? undefined : id);
                    selectComputer(undefined);
                  }}
                />
                {computer || status || collectionId ? (
                  <ToolButton
                    testID="mobile-activity-clear"
                    label="Clear filters"
                    onPress={clear}
                  />
                ) : null}
              </View>
            ) : (
              <GroupHeading
                label={
                  selected
                    ? hostLabel(selected.hostId)
                    : computer
                      ? "Computer unavailable"
                      : MOBILE_COPY.allHosts
                }
                action={computer || status ? { label: "Clear filters", onPress: clear } : undefined}
              />
            )}
            {available ? (
              <View style={styles.tiles}>
                {states.map((state) => (
                  <View
                    key={state}
                    style={{
                      width: `${100 / columns}%`,
                      padding: space.xs,
                    }}
                  >
                    <CountTile
                      label={activityLabels[state]}
                      icon={icons[state]}
                      hue={threadRowInk(state, colors)}
                      count={activity.counts[state]}
                      selected={status === state}
                      stacked={columns === 1 || (columns === 2 && width / fontScale >= 360)}
                      onPress={() => selectStatus(status === state ? undefined : state)}
                      testID={"mobile-activity-" + state}
                    />
                  </View>
                ))}
              </View>
            ) : null}
            <FocusProfiles />
            {!omitted?.includes("pullRequests") && !status && pulls.length ? (
              <>
                <GroupHeading
                  label={`Pull requests · ${pulls.length}`}
                  folded={!showPulls}
                  onToggle={() => togglePulls(!showPulls)}
                  testID="mobile-activity-pulls"
                />
                {showPulls
                  ? pulls.map(({ key, row, pull, target }, index) => (
                      <ListRow
                        key={key}
                        label={formatScreenshotSafeLabel(row.title)}
                        detail={[
                          threadPullRequestStatus(pull),
                          hidden.get(row.hostId)?.includes("computer")
                            ? undefined
                            : hostLabel(row.hostId),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        onPress={() =>
                          target
                            ? props.onOpenPullRequest({ hostId: row.hostId, target })
                            : props.onOpenThread(row)
                        }
                        last={index === pulls.length - 1}
                      />
                    ))
                  : null}
              </>
            ) : null}
            {computers.length > 0 ? (
              <GroupHeading
                label={`${selected ? hostLabel(selected.hostId) : "Computers"} · ${current.size} of ${computers.length} connected`}
                testID="mobile-activity-computers"
                folded={!showComputers}
                onToggle={() => setExpanded(!showComputers)}
              />
            ) : null}
            {unavailable ? (
              <ListRow label="View unavailable" detail="Refresh or choose another view." last />
            ) : null}
            {showComputers
              ? computers.map((host, index) => {
                  const counts = activity.byHost.get(host.hostId);
                  const kind = health.find((h) => h.hostId === host.hostId)?.kind;
                  const summary =
                    counts &&
                    activityStates
                      .filter((key) => counts[key])
                      .map((key) => {
                        const label =
                          key === "asking" && counts[key] > 1
                            ? "need you"
                            : activityLabels[key].toLowerCase();
                        return String(counts[key]) + " " + label;
                      })
                      .join(" · ");
                  const detail = counts
                    ? summary || "Up to date"
                    : kind && kind !== "ready"
                      ? mobileHostHealthLabel(kind)
                      : loading
                        ? "Checking…"
                        : "Activity unavailable";
                  const chosen = computer === host.hostId;
                  return (
                    <ListRow
                      key={host.hostId}
                      label={hostLabel(host.hostId)}
                      icon="desktop-outline"
                      detail={detail}
                      accessory={chosen ? "check" : "none"}
                      labelTone={chosen ? colors.accent : undefined}
                      onPress={
                        counts || chosen
                          ? () => selectComputer(chosen ? undefined : host.hostId)
                          : undefined
                      }
                      last={index === computers.length - 1}
                      testID={"mobile-activity-host-" + host.hostId}
                    />
                  );
                })
              : null}
            {!hostsLoaded || (!focus.ready && !focus.error) || (loading && !available) ? (
              <SkeletonRows rows={3} />
            ) : items.length === 0 ? (
              <EmptyPlace
                icon="pulse-outline"
                text={
                  hosts.length === 0
                    ? MOBILE_COPY.inboxEmpty
                    : unavailable && !available
                      ? "No activity available for this view."
                      : !available
                        ? "Connect to a computer to see its activity."
                        : status
                          ? empty[status]
                          : activity.groups.length
                            ? "Other activity is hidden. Customize activity to see more."
                            : "No active threads."
                }
              />
            ) : null}
          </>
        }
      />
      <BottomSheet
        visible={customizing}
        title="Customize activity"
        onClose={() => setCustomizing(false)}
      >
        <ScrollView>
          {activitySections.map((section) => {
            const label = section === "pullRequests" ? "Pull requests" : activityLabels[section];
            const shown = !omitted?.includes(section);
            return (
              <ListRow
                key={section}
                label={label}
                testID={"mobile-activity-show-" + section}
                accessibilityLabel={label + (shown ? ", shown" : ", hidden")}
                accessory={shown ? "check" : "none"}
                onPress={() => {
                  if (status === section) selectStatus(undefined);
                  setHiddenActivity(
                    shown
                      ? [...(omitted ?? []), section]
                      : (omitted ?? []).filter((key) => key !== section),
                  );
                }}
              />
            );
          })}
          <ListRow label="Decisions always appear first" last />
        </ScrollView>
      </BottomSheet>
      <ThreadUndo />
    </ScreenBody>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scope: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space.sm,
    flexWrap: "wrap",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  review: { paddingHorizontal: space.md, paddingVertical: space.sm },
  content: { flexGrow: 1, paddingBottom: NEW_BUTTON_CLEARANCE },
  tiles: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: space.md - space.xs },
});
