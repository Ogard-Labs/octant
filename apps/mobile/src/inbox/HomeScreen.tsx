import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { Icon } from "../ui/Icon";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY, mobileHostHealthLabel, MOBILE_SCREEN_TITLES } from "../copy";
import { LARGE_TEXT, radii, space, typography, useTheme } from "../../design-system";
import { hostHealthTone } from "../hosts/hostHealthTone";
import { useLastContact } from "../hosts/useLastContact";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import type { CountedThreads } from "../navigation/routes";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { IncomingMoveCards } from "../surfaces/ThreadMoveRequestCards";
import { useMobileSession } from "../session/MobileSessionContext";
import { StartChoices } from "../connect/StartChoices";
import { CountTile } from "../ui/CountTile";
import { ListSection } from "../ui/NativeChrome";
import { WelcomeReturnLink } from "../demo/MobileEntryGate";
import { inboxEmptyState } from "./inboxEmptyState";
import { inboxStatusCounts, overviewThreads } from "./inboxWorkPresentation";
import { useOverviewThreads } from "./useOverviewThreads";
import { useNewThread } from "./NewThreadContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { useFollowThreadList } from "./useFollowThreadList";
import { useMinute } from "./useMinute";
import { ThreadListNotices } from "./ThreadListNotices";
import { ThreadGroup } from "./ThreadGroup";
import { runsOnSeveralComputers, threadRowInk } from "./threadRowPresentation";
import { PageScroll } from "../navigation/pageScroll";
import { livePlaceListState } from "../navigation/placeListState";
import { ADD_PROJECT_COPY } from "../projects/addProjectCopy";
import { AddProjectSheet } from "../projects/AddProjectSheet";
import { useProjectComputers } from "../projects/useProjectComputers";
import { ScreenBody } from "../navigation/ScreenBody";
import { SkeletonRows } from "../ui/SkeletonRows";
import { useTextScale } from "../ui/textSizes";
import { t, tShared } from "../language/translate";

export interface HomeScreenProps {
  readonly onOpenCounted: (view: CountedThreads) => void;
  readonly onOpenThreads: () => void;
  readonly onOpenTodos: () => void;
  readonly onOpenArtifacts: () => void;
  readonly onOpenAutomations: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenWorkspace: (hostId: string) => void;
  readonly onAddWorkspace: () => void;
  readonly onOpenCloneRepos?: ((hostId?: string) => void) | undefined;
  /** Opens the pairing screen with the QR scanner already open. */
  readonly onScanToPair: () => void;
  /** Opens the sign-in that brings every computer at once. */
  readonly onOpenConnect: () => void;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Rendered inside the iPad/tablet workbench stage (no full-width system bar). */
  readonly overview?: boolean;
  readonly embeddedInStage?: boolean | undefined;
  /** The threads list in sight beside this one already shows the threads waiting to move. */
  readonly movesBeside?: boolean | undefined;
}

/** Enough to show what needs the person without pushing Computers off the first screen. */
const OVERVIEW_THREAD_LIMIT = 5;

export function HomeScreen(props: HomeScreenProps) {
  const embedded = props.embeddedInStage === true;
  const { backgroundActive, colors } = useTheme();
  const { connect, hosts, hostsLoaded, health, transports, setInboxHostFilter } =
    useMobileSession();
  const { loading, refreshIfStale } = useMobileThreads();
  const { rows, selected, status, away, recovery } = useOverviewThreads(props);
  const { startCheckoutThreadFromProject } = useNewThread();
  const lastContact = useLastContact(selected?.hostId ?? "all");
  const openThreads =
    selected === undefined ? props.onOpenThreads : () => props.onOpenWorkspace(selected.hostId);
  useFollowThreadList();
  const emptyState = inboxEmptyState({ hosts, hostsLoaded });
  const pairing = emptyState !== undefined;
  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
    }, [refreshIfStale]),
  );
  const [addingProject, setAddingProject] = useState(false);
  const projectComputers = useProjectComputers();
  const now = useMinute();
  const counts = useMemo(() => inboxStatusCounts(rows, now), [now, rows]);
  // Where a thread row's state moves under its title, three tiles side by
  // side no longer hold their labels either.
  const stacked = useTextScale() >= LARGE_TEXT;
  const threads = useMemo(
    () => overviewThreads(rows, { besideSidebar: embedded, limit: OVERVIEW_THREAD_LIMIT, now }),
    [embedded, now, rows],
  );
  const hostToneColor = (kind: Parameters<typeof hostHealthTone>[0]): string => {
    const tone = hostHealthTone(kind);
    return tone === "negative"
      ? colors.danger
      : tone === "held"
        ? colors.warning
        : colors.textSecondary;
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          paddingBottom: embedded ? space.xxl : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        stageColumn: {
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
          gap: space.md,
        },
        computersSection: {
          marginTop: space.md,
        },
        scope: {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.md,
          gap: space.sm,
          marginBottom: space.sm,
        },
        recovery: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          columnGap: space.md,
        },
        tiles: {
          flexDirection: stacked ? "column" : "row",
          gap: stacked ? space.sm : 10,
          paddingHorizontal: space.md,
          marginTop: embedded ? 0 : space.sm,
        },
        firstRun: {
          gap: space.md,
          paddingHorizontal: space.md,
          marginTop: embedded ? space.xl : space.sm,
          width: "100%",
          maxWidth: 460 + space.md * 2,
          alignSelf: "center",
        },
        firstRunWords: { gap: space.xs },
        firstRunTitle: {
          color: colors.textStrong,
          fontSize: typography.heading.fontSize,
          fontWeight: "600",
          letterSpacing: -0.3,
        },
        firstRunBody: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 21,
        },
        computer: {
          minHeight: 60,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: space.md,
        },
        computerRule: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.edge,
        },
        pressed: { backgroundColor: colors.controlHover },
        computerIcon: {
          width: 36,
          height: 36,
          borderRadius: radii.sm,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.control,
        },
        computerBody: { flex: 1, gap: 2 },
        computerName: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        computerState: { flexDirection: "row", alignItems: "center", gap: 6 },
        computerDetail: {
          flex: 1,
          color: backgroundActive ? colors.textSecondary : colors.textTertiary,
          fontSize: typography.caption.fontSize,
        },
        dot: { width: 7, height: 7, borderRadius: radii.pill },
        add: {
          flex: 1,
          color: colors.accent,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        seeAll: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.md },
        seeAllPressed: { opacity: 0.6 },
        seeAllLabel: { color: colors.accent, fontSize: typography.detail.fontSize },
      }),
    [backgroundActive, colors, embedded, stacked],
  );

  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-inbox-home">
      {embedded ? null : (
        <ScreenHeader
          actions={[
            {
              label: t("Search threads"),
              icon: "search",
              onPress: openThreads,
              testID: "mobile-home-search",
            },
            {
              label: MOBILE_SCREEN_TITLES.artifacts,
              icon: "layers-outline",
              onPress: props.onOpenArtifacts,
              testID: "mobile-home-open-artifacts",
            },
            {
              label: MOBILE_SCREEN_TITLES.todos,
              icon: "checkbox-outline",
              onPress: props.onOpenTodos,
              testID: "mobile-home-open-todos",
            },
            {
              label: MOBILE_SCREEN_TITLES.automations,
              icon: "calendar-outline",
              onPress: props.onOpenAutomations,
              testID: "mobile-home-open-automations",
            },
            {
              label: t("Settings"),
              icon: "settings-outline",
              onPress: props.onOpenSettings,
              testID: "mobile-home-settings",
            },
          ]}
          place={props.overview !== true}
          title={props.overview ? MOBILE_COPY.overviewTitle : MOBILE_SCREEN_TITLES.home}
        />
      )}
      <PageScroll
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
      >
        <View style={embedded ? styles.stageColumn : undefined}>
          {/* Before the first computer there is no session to explain. */}
          {pairing ? null : <ThreadListNotices />}
          {props.movesBeside === true
            ? null
            : transports
                .filter((transport) => !selected || transport.hostId === selected.hostId)
                .map((transport) => (
                  <IncomingMoveCards key={transport.hostId} transport={transport} />
                ))}
          {pairing ? (
            <View style={styles.firstRun} testID="mobile-home-first-run">
              <View style={styles.firstRunWords}>
                <Text accessibilityRole="header" style={styles.firstRunTitle}>
                  {emptyState.title}
                </Text>
                {emptyState.body === undefined ? null : (
                  <Text style={styles.firstRunBody}>{emptyState.body}</Text>
                )}
              </View>
              <StartChoices
                onConnect={connect === undefined ? undefined : props.onOpenConnect}
                onPair={props.onScanToPair}
                testIDs={{ connect: "mobile-home-connect", pair: "mobile-home-scan-to-pair" }}
              />
              <WelcomeReturnLink testID="mobile-home-welcome-return" />
            </View>
          ) : (
            <View>
              {selected === undefined ? null : (
                <View
                  style={[
                    styles.scope,
                    recovery ? { flexDirection: "column", alignItems: "stretch", gap: 0 } : null,
                  ]}
                  testID="mobile-home-scope"
                >
                  <View style={recovery ? { gap: 2 } : styles.computerBody}>
                    <Text style={styles.computerName}>{selected.label}</Text>
                    {away ? (
                      <Text style={{ ...typography.detail, color: colors.textSecondary }}>
                        {[mobileHostHealthLabel(status ?? "idle"), lastContact].join(" · ")}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.recovery}>
                    {recovery ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={recovery.onPress}
                        style={[styles.seeAll, { paddingHorizontal: 0 }]}
                        testID="mobile-home-recover-computer"
                      >
                        <Text style={styles.seeAllLabel}>{recovery.label}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setInboxHostFilter("all")}
                      style={recovery ? [styles.seeAll, { paddingHorizontal: 0 }] : styles.seeAll}
                      testID="mobile-home-show-all"
                    >
                      <Text style={styles.seeAllLabel}>{t("Show all")}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {away && rows.length === 0 ? null : (
                <View style={styles.tiles} testID="mobile-home-count-tiles">
                  <CountTile
                    count={counts.needsAttention}
                    hue={threadRowInk("asking", colors)}
                    held
                    mark="state-needs-you"
                    label={MOBILE_COPY.needsAttention}
                    onPress={() => props.onOpenCounted("attention")}
                    stacked={stacked}
                    testID="mobile-tile-attention"
                  />
                  <CountTile
                    count={counts.working}
                    hue={threadRowInk("working", colors)}
                    mark="state-working"
                    label={MOBILE_COPY.working}
                    onPress={() => props.onOpenCounted("working")}
                    stacked={stacked}
                    testID="mobile-tile-working"
                  />
                  <CountTile
                    count={counts.toReview}
                    hue={threadRowInk("finished", colors)}
                    mark="state-finished"
                    label={MOBILE_COPY.toReview}
                    onPress={() => props.onOpenCounted("review")}
                    stacked={stacked}
                    testID="mobile-tile-review"
                  />
                </View>
              )}

              {threads.rows.length > 0 ? (
                <View testID="mobile-home-threads">
                  <ThreadGroup
                    label={embedded ? MOBILE_COPY.needsAttention : MOBILE_COPY.homeRecent}
                    namesComputer={runsOnSeveralComputers(threads.rows)}
                    onOpen={props.onOpenThread}
                    rows={threads.rows}
                  />
                  {threads.more ? (
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={embedded ? () => props.onOpenCounted("attention") : openThreads}
                      style={({ pressed }) => [
                        styles.seeAll,
                        pressed ? styles.seeAllPressed : null,
                      ]}
                      testID="mobile-home-see-all"
                    >
                      <Text style={styles.seeAllLabel}>{MOBILE_COPY.homeSeeAll}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {!away && loading && rows.length === 0 ? <SkeletonRows rows={3} /> : null}
              <View style={styles.computersSection}>
                <ListSection title={MOBILE_COPY.workspaces}>
                  {hosts.map((host) => {
                    const kind = health.find((entry) => entry.hostId === host.hostId);
                    const ready = kind?.kind === "ready";
                    const detail = mobileHostHealthLabel(kind?.kind ?? "idle");
                    return (
                      <Pressable
                        accessibilityLabel={`${host.label}, ${tShared(detail)}`}
                        accessibilityRole="button"
                        key={host.hostId}
                        onPress={() => props.onOpenWorkspace(host.hostId)}
                        style={({ pressed }) => [
                          styles.computer,
                          styles.computerRule,
                          pressed ? styles.pressed : null,
                        ]}
                        testID={`mobile-workspace-${host.hostId}`}
                      >
                        <View style={styles.computerIcon}>
                          <Icon color={colors.textSecondary} name="desktop-outline" size={18} />
                        </View>
                        <View style={styles.computerBody}>
                          <Text style={styles.computerName}>{host.label}</Text>
                          <View style={styles.computerState}>
                            <View
                              style={[
                                styles.dot,
                                {
                                  backgroundColor: ready
                                    ? colors.success
                                    : hostToneColor(kind?.kind ?? "idle"),
                                },
                              ]}
                            />
                            <Text numberOfLines={1} style={styles.computerDetail}>
                              {tShared(detail)}
                            </Text>
                          </View>
                        </View>
                        <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
                      </Pressable>
                    );
                  })}
                  {props.onOpenCloneRepos !== undefined && hosts.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => props.onOpenCloneRepos?.(selected?.hostId)}
                      style={({ pressed }) => [
                        styles.computer,
                        styles.computerRule,
                        pressed ? styles.pressed : null,
                      ]}
                      testID="mobile-home-clone-repos"
                    >
                      <View style={styles.computerIcon}>
                        <Icon color={colors.accent} name="git-branch-outline" size={18} />
                      </View>
                      <Text style={styles.add}>{MOBILE_COPY.cloneRepositories}</Text>
                      <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
                    </Pressable>
                  ) : null}
                  {projectComputers.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setAddingProject(true)}
                      style={({ pressed }) => [
                        styles.computer,
                        styles.computerRule,
                        pressed ? styles.pressed : null,
                      ]}
                      testID="mobile-home-add-project"
                    >
                      <View style={styles.computerIcon}>
                        <Icon color={colors.accent} name="folder-outline" size={18} />
                      </View>
                      <Text style={styles.add}>{ADD_PROJECT_COPY.addProject}</Text>
                      <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={props.onAddWorkspace}
                    style={({ pressed }) => [styles.computer, pressed ? styles.pressed : null]}
                    testID="mobile-workspace-add"
                  >
                    <View style={styles.computerIcon}>
                      <Icon color={colors.accent} name="add" size={20} />
                    </View>
                    <Text style={styles.add}>{MOBILE_COPY.addWorkspace}</Text>
                  </Pressable>
                </ListSection>
              </View>
            </View>
          )}
        </View>
      </PageScroll>
      <AddProjectSheet
        computers={projectComputers}
        startsOn={selected?.hostId}
        onClose={() => setAddingProject(false)}
        onOpen={({ hostId, projectId, mode }) => {
          if (mode === THREAD_ROUTE.checkout) {
            startCheckoutThreadFromProject({ hostId, projectId });
            return;
          }
          livePlaceListState.threads.keep({
            search: "",
            saved: undefined,
            collectionId: undefined,
            project: { hostId, projectId },
          });
          props.onOpenThreads();
        }}
        visible={addingProject}
      />
    </ScreenBody>
  );
}
