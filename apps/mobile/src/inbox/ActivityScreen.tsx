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
import { ListNote, ListRow } from "../ui/NativeChrome";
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
import { useThreadSelection } from "./useThreadSelection";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { threadRowInk } from "./threadRowPresentation";
import { useFollowThreadList } from "./useFollowThreadList";
import { useMinute } from "./useMinute";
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
import { useThreadViews } from "./useThreadViews";
import { ActivityBriefing, ActivityPullRow } from "./ActivityBriefing";
import { ProjectOverview } from "./ProjectOverview";
import { memberView, projectActivityId } from "./threadCollections";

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
  readonly onOpenComputer?: (hostId: string) => void;
}) {
  const { colors } = useTheme();
  const { hosts, hostsLoaded, health } = useMobileSession();
  const { loading, refresh, refreshIfStale, hostLabel, briefing } = useMobileThreads();
  const { byHost, focus } = useThreadViews();
  const { preferences, setHiddenActivity } = useAppearance();
  const omitted = preferences.hiddenActivity;
  const [customizing, setCustomizing] = useState(false);
  const [showPulls, togglePulls] = useState(false);
  const { viewId: collectionId, onSelectView: selectCollection } = props;
  const { current, rows, collection, choices, computers, project, offered, todoProjects } =
    useActivityRows(collectionId);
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
  const now = useMinute();
  const activity = useMemo(
    () => computerActivity(rows, current, computer, now),
    [rows, current, computer, now],
  );
  const visible = useMemo(
    () => activity.groups.filter((g) => g.id === "asking" || !omitted?.includes(g.id)),
    [activity, omitted],
  );
  const pulls = useMemo(
    () => (omitted?.includes("pullRequests") ? [] : activityPullRequests(activity.groups, hidden)),
    [activity, hidden, omitted],
  );
  const states = activityStates.filter((s) => s === "asking" || !omitted?.includes(s));
  const items = useMemo(
    () =>
      flattenThreadGroups(status === undefined ? visible : visible.filter((g) => status === g.id)),
    [visible, status],
  );
  const width = useFrameSize((frame) => frame.width, true);
  const { fontScale } = useWindowDimensions();
  const columns = Math.min(
    states.length,
    width / fontScale >= 520 ? 4 : width / fontScale >= 276 ? 2 : 1,
  );
  const decisions = activity.groups.find((g) => g.id === "asking")?.rows ?? [];
  const showComputers = expanded ?? (columns === 4 || current.size === 0);
  const unavailable = collectionId !== undefined && !collection && !project;
  const overview = !!(project || collection);
  const scope = computers.filter((h) => computer === undefined || computer === h.hostId);
  const currentScope = new Set(scope.filter((h) => current.has(h.hostId)).map((h) => h.hostId));
  const offline = scope
    .filter((h) => health.some((s) => s.hostId === h.hostId && s.kind === "unavailable"))
    .map((h) => h.hostId);
  const links = {
    onOpenThread: props.onOpenThread,
    onOpenPullRequest: props.onOpenPullRequest,
    hostLabel: (id: string) =>
      hidden.get(id)?.includes("computer") ? undefined : formatScreenshotSafeLabel(hostLabel(id)),
  };
  const selected = computers.find((h) => h.hostId === computer);
  const available = computer === undefined ? current.size > 0 : current.has(computer);
  const clear = () => {
    selectComputer(undefined);
    selectStatus(undefined);
    selectCollection(undefined);
  };
  const selection = useThreadSelection(items);
  return (
    <ScreenBody style={styles.fill} testID="mobile-activity">
      <ScreenHeader
        selection={selection}
        title={
          overview
            ? formatScreenshotSafeLabel(project?.name ?? collection?.name ?? "Project")
            : MOBILE_SCREEN_TITLES.activity
        }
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
        selection={selection}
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
            {choices.length || offered.length || collectionId ? (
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
                      label: [
                        formatScreenshotSafeLabel(c.name),
                        c.members.length === 1 &&
                          c.members[0] &&
                          links.hostLabel(c.members[0].hostId),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    })),
                    ...offered.map((p) => ({
                      id: projectActivityId(p.hostId, p.projectId),
                      label: [formatScreenshotSafeLabel(p.name), links.hostLabel(p.hostId)]
                        .filter(Boolean)
                        .join(" · "),
                    })),
                    ...(collectionId && unavailable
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
                    label={MOBILE_COPY.clearFilters}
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
                action={
                  computer || status
                    ? { label: MOBILE_COPY.clearFilters, onPress: clear }
                    : undefined
                }
              />
            )}
            {collection?.members.some((member) => !memberView(member, byHost)) ? (
              <ListNote
                text="Some project filters are unavailable. Only matching activity is shown."
                last
              />
            ) : null}
            {!status && scope.length > 0 ? (
              <ActivityBriefing
                {...links}
                viewId={collectionId}
                groups={visible}
                briefing={briefing}
                pulls={pulls}
                current={currentScope}
                computerCount={scope.length}
                offline={offline}
                hidden={omitted}
                onOpenComputer={props.onOpenComputer}
              />
            ) : null}
            {available ? (
              <View style={[styles.tiles, overview && !status && { marginBottom: space.md }]}>
                {states.map((state) => (
                  <View
                    key={state}
                    style={{
                      width: `${100 / columns}%`,
                      padding: space.xs,
                    }}
                  >
                    <CountTile
                      label={
                        overview && state === "working" ? "Active agents" : activityLabels[state]
                      }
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
            {overview && available && !status ? (
              <ProjectOverview
                {...links}
                groups={visible}
                details={hidden}
                pulls={pulls}
                projects={todoProjects.filter((p) => currentScope.has(p.hostId))}
                hidden={omitted}
                urgent={focus.active === "urgent"}
              />
            ) : null}
            <FocusProfiles />
            {!overview && !omitted?.includes("pullRequests") && !status && pulls.length ? (
              <>
                <GroupHeading
                  label={`Pull requests · ${pulls.length}`}
                  folded={!showPulls}
                  onToggle={() => togglePulls(!showPulls)}
                  testID="mobile-activity-pulls"
                />
                {showPulls
                  ? pulls.map((entry, index) => (
                      <ActivityPullRow
                        {...links}
                        key={entry.key}
                        entry={entry}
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
                    states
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
                    ? summary ||
                      (activityStates.some((key) => counts[key]) ? "Activity hidden" : "Up to date")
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
