import { useCallback, useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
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
  activityStates,
  computerActivity,
  type ActivityState,
} from "./computerActivity";
import { useMobileThreads } from "./MobileThreadsContext";
import { ThreadList } from "./ThreadList";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { threadRowInk } from "./threadRowPresentation";
import { useFollowThreadList } from "./useFollowThreadList";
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

export function ActivityScreen(props: { readonly onOpenThread: (row: MobileInboxRow) => void }) {
  const { colors } = useTheme();
  const { hosts, hostsLoaded, transports, health } = useMobileSession();
  const { rows, currentLists, loading, refresh, refreshIfStale, hostLabel } = useMobileThreads();
  const { byHost } = useThreadViews();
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
  const current = useMemo(
    () =>
      new Set(
        transports
          .filter(
            (t) =>
              currentLists.has(t) &&
              health.some((h) => h.hostId === t.hostId && h.kind === "ready"),
          )
          .map((t) => t.hostId),
      ),
    [transports, currentLists, health],
  );
  const activity = useMemo(
    () => computerActivity(rows, current, computer, new Date()),
    [rows, current, computer],
  );
  const items = useMemo(
    () =>
      flattenThreadGroups(activity.groups.filter((g) => status === undefined || status === g.id)),
    [activity, status],
  );
  const width = useFrameSize((frame) => frame.width, true);
  const { fontScale } = useWindowDimensions();
  const columns = width / fontScale >= 520 ? 4 : width / fontScale >= 276 ? 2 : 1;
  const selected = hosts.find((h) => h.hostId === computer);
  const available = computer === undefined ? current.size > 0 : current.has(computer);
  const clear = () => {
    selectComputer(undefined);
    selectStatus(undefined);
  };
  return (
    <ScreenBody style={styles.fill} testID="mobile-activity">
      <ScreenHeader
        title={MOBILE_SCREEN_TITLES.activity}
        actions={[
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
        onOpen={props.onOpenThread}
        header={
          <>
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
            {available ? (
              <View style={styles.tiles}>
                {activityStates.map((state) => (
                  <View
                    key={state}
                    style={{
                      width: columns === 4 ? "25%" : columns === 2 ? "50%" : "100%",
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
            {hosts.length > 0 ? (
              <GroupHeading label={`Computers · ${current.size} of ${hosts.length} connected`} />
            ) : null}
            {hosts.map((host, index) => {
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
                  last={index === hosts.length - 1}
                  testID={"mobile-activity-host-" + host.hostId}
                />
              );
            })}
            {!hostsLoaded || (loading && !available) ? (
              <SkeletonRows rows={3} />
            ) : items.length === 0 ? (
              <EmptyPlace
                icon="pulse-outline"
                text={
                  hosts.length === 0
                    ? MOBILE_COPY.inboxEmpty
                    : !available
                      ? "Connect to a computer to see its activity."
                      : status
                        ? empty[status]
                        : "No active threads."
                }
              />
            ) : null}
          </>
        }
      />
      <ThreadUndo />
    </ScreenBody>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: NEW_BUTTON_CLEARANCE },
  tiles: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: space.md - space.xs },
});
