import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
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
import { runsOnSeveralComputers } from "./threadRowPresentation";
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
import type { MobilePullRequestRouteParams } from "../navigation/routes";
import { BottomSheet } from "../ui/BottomSheet";
import { useThreadViews } from "./useThreadViews";
import { ActivityBriefing, ActivityPullRow } from "./ActivityBriefing";
import { ActivityChoices } from "./ActivityChoices";
import { ProjectOverview } from "./ProjectOverview";
import { memberView, projectActivityId } from "./threadCollections";
import { useTextScale } from "../ui/textSizes";
import { t, tShared, withinSentence } from "../language/translate";

const marks = {
  asking: "state-needs-you",
  failed: "state-failed",
  working: "state-working",
  finished: "state-finished",
} as const;

const empty = {
  asking: MOBILE_COPY.countedNoneNeedsYou,
  failed: t("No failed threads."),
  working: MOBILE_COPY.countedNoneWorking,
  finished: MOBILE_COPY.countedNoneToReview,
};

export function ActivityScreen(props: {
  readonly viewId: string | undefined;
  readonly computer: string | undefined;
  readonly status: ActivityState | undefined;
  readonly onSelectComputer: (id: string | undefined) => void;
  readonly onSelectStatus: (status: ActivityState | undefined) => void;
  readonly onSelectView: (id: string | undefined) => void;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenThread: (row: MobileInboxRow, review?: DecisionReview) => void;
  readonly onOpenComputer?: (hostId: string) => void;
}) {
  const { colors } = useTheme();
  const { hosts, hostsLoaded, health } = useMobileSession();
  const { loading, refresh, refreshIfStale, hostLabel, briefing } = useMobileThreads();
  const { byHost, focus } = useThreadViews();
  const { preferences } = useAppearance();
  const omitted = preferences.hiddenActivity;
  const [customizing, setCustomizing] = useState(false);
  const [showFocus, setShowFocus] = useState(false);
  const [showPulls, togglePulls] = useState(false);
  const { viewId: collectionId, onSelectView: selectCollection } = props;
  const { current, rows, collection, choices, computers, project, offered, todoProjects } =
    useActivityRows(collectionId);
  const [expanded, setExpanded] = useState<boolean>();
  const { computer, onSelectComputer: selectComputer, onSelectStatus: selectStatus } = props;
  const status =
    props.status && (props.status === "asking" || !omitted?.includes(props.status))
      ? props.status
      : undefined;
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
  const fontScale = useTextScale();
  const room = width / fontScale;
  const tileStates = states.filter(
    (state) => state !== "failed" || activity.counts.failed > 0 || status === state,
  );
  const columns = Math.min(
    tileStates.length,
    room >= 428 ? 4 : room >= 312 && tileStates.length === 3 ? 3 : room >= 228 ? 2 : 1,
  );
  const decisions = activity.groups.find((g) => g.id === "asking")?.rows ?? [];
  const review = decisions.length > 0 && (status === undefined || status === "asking");
  const showComputers = expanded ?? current.size === 0;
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
    selectCollection(undefined);
  };
  const namesComputer = useMemo(
    () => runsOnSeveralComputers(activity.groups.flatMap((group) => group.rows)),
    [activity],
  );
  const selection = useThreadSelection(items);
  const focusLabel =
    focus.active === "urgent"
      ? t("Urgent only")
      : focus.active === "work"
        ? t("Work")
        : t("Personal");
  const delivery = focus.notifications?.delivery;
  const needsFocusHelp =
    !!focus.error ||
    delivery === "unconfirmed" ||
    (Array.isArray(delivery) && delivery.length > 0) ||
    (!!focus.collectionId && !focus.collection) ||
    focus.collection?.members.some((member) => !memberView(member, byHost));
  const projectOverview =
    overview && available && !status ? (
      <ProjectOverview
        {...links}
        groups={visible}
        details={hidden}
        pulls={pulls}
        projects={todoProjects.filter((p) => currentScope.has(p.hostId))}
        hidden={omitted}
        urgent={focus.active === "urgent"}
      />
    ) : undefined;
  return (
    <ScreenBody style={styles.fill} testID="mobile-activity">
      <ScreenHeader
        selection={selection}
        title={
          overview
            ? formatScreenshotSafeLabel(project?.name ?? collection?.name ?? t("Project"))
            : MOBILE_SCREEN_TITLES.activity
        }
        actions={[
          {
            icon: "options-outline",
            label: t("Customize overview"),
            testID: "mobile-activity-customize",
            onPress: () => setCustomizing(true),
          },
          {
            icon: "refresh-outline",
            label: t("Refresh overview"),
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
        namesComputer={namesComputer}
        onOpen={(row) => props.onOpenThread(row)}
        footer={
          <>
            {review ? projectOverview : null}
            {!overview && !omitted?.includes("pullRequests") && !status && pulls.length ? (
              <>
                <GroupHeading
                  label={t`Pull requests · ${pulls.length}`}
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
          </>
        }
        header={
          <>
            {choices.length || offered.length || collectionId ? (
              <View style={styles.scope}>
                <ChoicePill
                  look="filter"
                  title={t("Overview")}
                  neutral="all"
                  selected={collectionId ?? "all"}
                  testID="mobile-activity-collection"
                  options={[
                    { id: "all", label: t("All projects") },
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
                      ? [{ id: collectionId, label: t("View unavailable") }]
                      : []),
                  ]}
                  onSelect={(id) => {
                    selectCollection(id === "all" ? undefined : id);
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
                      ? t("Computer unavailable")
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
                text={t("Some project filters are unavailable. Only matching activity is shown.")}
                last
              />
            ) : null}
            {computers.length > 0 ? (
              <GroupHeading
                label={t`${selected ? hostLabel(selected.hostId) : t("Computers")} · ${current.size} of ${computers.length} connected`}
                testID="mobile-activity-computers"
                folded={!showComputers}
                onToggle={() => setExpanded(!showComputers)}
              />
            ) : null}
            {offline.length > 0 && !showComputers ? (
              <ListNote
                text={
                  offline.length === 1
                    ? t`${offline.length} computer offline`
                    : t`${offline.length} computers offline`
                }
                last
              />
            ) : null}
            {unavailable ? (
              <ListRow
                label={t("View unavailable")}
                detail={t("Refresh or choose another view.")}
                last
              />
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
                            ? t("need you")
                            : withinSentence(activityLabels[key]);
                        return String(counts[key]) + " " + label;
                      })
                      .join(" · ");
                  const detail = counts
                    ? summary ||
                      (activityStates.some((key) => counts[key])
                        ? t("Activity hidden")
                        : t("Up to date"))
                    : kind && kind !== "ready"
                      ? mobileHostHealthLabel(kind)
                      : loading
                        ? t("Checking…")
                        : t("Activity unavailable");
                  const chosen = computer === host.hostId;
                  return (
                    <ListRow
                      key={host.hostId}
                      label={hostLabel(host.hostId)}
                      icon="desktop-outline"
                      detail={tShared(detail)}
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
            {available ? (
              <View style={[styles.tiles, projectOverview && !review && styles.spaceBelow]}>
                {tileStates.map((state) => (
                  <View
                    key={state}
                    style={{
                      width: `${100 / columns}%`,
                      padding: space.xs,
                    }}
                  >
                    <CountTile
                      label={
                        overview && state === "working" ? t("Active agents") : activityLabels[state]
                      }
                      held={state === "asking"}
                      mark={marks[state]}
                      hue={threadRowInk(state, colors)}
                      count={activity.counts[state]}
                      selected={status === state}
                      compact={room < 520}
                      stacked={columns === 1 || (columns === 2 && room >= 360)}
                      onPress={() => selectStatus(status === state ? undefined : state)}
                      testID={"mobile-activity-" + state}
                    />
                  </View>
                ))}
              </View>
            ) : null}
            {!collectionId ? (
              <OutboxEntry place="activity" onOpenThread={props.onOpenThread} />
            ) : null}
            <View style={styles.controls}>
              {review ? (
                <ToolButton
                  testID="mobile-activity-review"
                  label={
                    decisions.length === 1
                      ? t("Review decision")
                      : t`Review ${decisions.length} decisions`
                  }
                  onPress={() => {
                    const first = decisions[0];
                    if (first) props.onOpenThread(first, startReview(decisions, collectionId));
                  }}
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
              {focus.ready && !needsFocusHelp ? (
                <ToolButton
                  quiet
                  label={
                    showFocus
                      ? t("Hide focus")
                      : focus.restricted
                        ? t`${focusLabel} focus`
                        : t("Focus")
                  }
                  accessibilityLabel={showFocus ? t("Hide focus") : t`${focusLabel} focus`}
                  testID="mobile-activity-focus"
                  onPress={() => setShowFocus(!showFocus)}
                />
              ) : null}
            </View>
            {showFocus || needsFocusHelp || focus.editing ? <FocusProfiles /> : null}

            {review ? null : projectOverview}
            {!hostsLoaded || (!focus.ready && !focus.error) || (loading && !available) ? (
              <SkeletonRows rows={3} />
            ) : items.length === 0 ? (
              <EmptyPlace
                text={
                  hosts.length === 0
                    ? MOBILE_COPY.inboxEmpty
                    : unavailable && !available
                      ? t("No activity available for this view.")
                      : !available
                        ? t("Connect to a computer to see its activity.")
                        : status
                          ? empty[status]
                          : activity.groups.length
                            ? t("Other activity is hidden. Customize overview to see more.")
                            : t("No active threads.")
                }
              />
            ) : null}
          </>
        }
      />
      <BottomSheet
        visible={customizing}
        title={t("Customize overview")}
        onClose={() => setCustomizing(false)}
      >
        <ScrollView>
          <ActivityChoices
            onHide={(section) => {
              if (status === section) selectStatus(undefined);
            }}
          />
          <ListRow label={t("Decisions always appear first")} last />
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
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: space.md,
    columnGap: space.sm,
  },
  spaceBelow: { marginBottom: space.md },
  content: { flexGrow: 1, paddingBottom: NEW_BUTTON_CLEARANCE },
  tiles: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: space.md - space.xs },
});
