import { useFocusEffect } from "@react-navigation/native";
import { recordMobileRecentRepository } from "@octant/client-runtime/mobile-issues-client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { space, useTheme, withAlpha } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { SIDEBAR_SEARCH_CLEARANCE } from "../navigation/columns";
import { PageScroll } from "../navigation/pageScroll";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { hasFullForgeAccess, hostHealthIsStale } from "../pulls/pullRequestPresentation";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { ChipStrip } from "../ui/ChipStrip";
import { ChoicePill } from "../ui/ChoicePill";
import { EmptyPlace } from "../ui/EmptyPlace";
import { Icon } from "../ui/Icon";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { PILL_CHEVRON, PILL_HEIGHT, PILL_TEXT } from "../ui/pillText";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { SkeletonRows } from "../ui/SkeletonRows";
import { Text } from "../ui/Text";
import { CreateIssueSheet } from "./CreateIssueSheet";
import type { IssueListNotice, IssueRepository } from "./issueList";
import type { MobileIssueRouteParams } from "./issuePresentation";
import { IssueRow } from "./IssueRow";
import { issuesPlace, useIssuesPlace } from "./issuesPlace";
import { ISSUES_COPY } from "./issuesCopy";
import { RepositorySheet } from "./RepositoryChoice";
import { useIssueList } from "./useIssueList";

const TRACKERS = [
  { id: "github", label: ISSUES_COPY.github },
  { id: "linear", label: ISSUES_COPY.linear },
] as const;
const STATES = [
  { id: "open", label: ISSUES_COPY.open },
  { id: "closed", label: ISSUES_COPY.closed },
  { id: "all", label: ISSUES_COPY.all },
] as const;
const ALL_TEAMS = "all";
/** The computer's own account, whose reference is absent. */
const OWN_WORKSPACE = "own";

/**
 * The issues of one computer's repositories or Linear workspaces, read with
 * the accounts signed in there. It stands in the Pull requests place, whose
 * switch is drawn above the list.
 */
export function IssuesScreen(props: {
  readonly onOpen: (issue: MobileIssueRouteParams) => void;
  readonly switcher: ReactNode;
  readonly embeddedInSidebar?: boolean | undefined;
  readonly selectedKey?: string | undefined;
  /** The sidebar's own search field, in place of the bar's. */
  readonly externalQuery?: string | undefined;
  readonly onExternalQueryChange?: ((query: string) => void) | undefined;
}) {
  const embedded = props.embeddedInSidebar === true;
  const { colors } = useTheme();
  const { hosts, transports, transportForHost, health } = useMobileSession();
  const { lastStanding } = useMobileThreads();
  const { choice, changes } = useIssuesPlace();
  const [ownQuery, setOwnQuery] = useState("");
  const query = props.externalQuery ?? ownQuery;
  const setQuery = props.onExternalQueryChange ?? setOwnQuery;
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [visits, setVisits] = useState(0);
  useFocusEffect(useCallback(() => setVisits((count) => count + 1), []));

  const hostIds = hosts.map((host) => String(host.hostId));
  const chosenHost =
    choice.hostId !== undefined && hostIds.includes(choice.hostId)
      ? choice.hostId
      : // The first computer this phone may read issues through, reachable ones first.
        (transports.find((transport) => hasFullForgeAccess(lastStanding(transport.hostId)))
          ?.hostId ??
        transports[0]?.hostId ??
        hostIds[0]);
  // A choice made for a computer that is gone does not follow to another.
  const elsewhere = choice.hostId !== undefined && choice.hostId !== chosenHost;
  const shown = useMemo(
    () =>
      elsewhere
        ? { ...choice, repository: undefined, accountRef: undefined, teamId: undefined }
        : choice,
    [choice, elsewhere],
  );
  const standing = chosenHost === undefined ? undefined : lastStanding(chosenHost);
  // Settled once a computer has said what this phone may do, so the list does
  // not move to another as one connects.
  const settled = standing !== undefined;
  useEffect(() => {
    if (chosenHost !== undefined && settled && choice.hostId !== chosenHost)
      issuesPlace.choose({ hostId: chosenHost });
  }, [choice.hostId, chosenHost, settled]);
  const transport = chosenHost === undefined ? undefined : transportForHost(chosenHost);
  const allowed = hasFullForgeAccess(standing);
  // Not yet answered is not a refusal.
  const refused = standing !== undefined && !allowed;
  const offline =
    transport === undefined || (chosenHost !== undefined && hostHealthIsStale(chosenHost, health));
  const list = useIssueList({
    transport,
    allowed,
    choice: shown,
    query,
    freshness: visits + changes,
  });
  const github = shown.tracker === "github";
  const chooseRepository = (repository: IssueRepository) => {
    issuesPlace.choose({ repository });
    setChoosing(false);
    // The computer lists its recent repositories first, here and in its own windows.
    if (transport !== undefined && repository.nodeId !== undefined)
      void recordMobileRecentRepository(transport, repository.nodeId);
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        content: {
          paddingBottom: embedded ? SIDEBAR_SEARCH_CLEARANCE : NEW_BUTTON_CLEARANCE,
          flexGrow: 1,
        },
        pills: {
          gap: space.sm,
          paddingHorizontal: embedded ? SIDEBAR_ROW.edge : space.md,
          paddingTop: space.xs,
          paddingBottom: space.sm,
        },
        pillRow: { flexGrow: 0, overflow: "visible" },
        pill: {
          minHeight: PILL_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 13,
          paddingVertical: 5,
        },
        pillLabel: {
          maxWidth: 200,
          color: colors.textSecondary,
          ...PILL_TEXT,
        },
        pillLabelOn: { color: colors.textPrimary },
        notices: { marginHorizontal: embedded ? SIDEBAR_ROW.edge - space.md : 0 },
      }),
    [colors, embedded],
  );

  const notices: IssueListNotice[] = [];
  if (!refused && offline && hosts.length > 0)
    notices.push({
      key: "offline",
      text: list.page === undefined ? ISSUES_COPY.offline : ISSUES_COPY.offlineKept,
      tone: "caution",
    });
  if (list.page !== undefined && list.unread !== undefined && !offline)
    notices.push({ key: "unread", text: list.unread.text, tone: "failed" });
  notices.push(...(list.page?.notices ?? []));

  const rows = list.page?.rows ?? [];
  const merged = github && shown.repository === undefined;
  const pillButton = (input: {
    readonly icon?: "add";
    /** Absent on a button that is its icon alone. */
    readonly label?: string;
    readonly spoken: string;
    readonly chevron?: boolean;
    readonly on?: boolean;
    readonly onPress: () => void;
    readonly testID: string;
  }) => (
    <Pressable
      accessibilityLabel={input.spoken}
      accessibilityRole="button"
      hitSlop={{ top: 5, bottom: 5, left: 1, right: 1 }}
      onPress={input.onPress}
      testID={input.testID}
    >
      <LiquidGlassSurface
        contentStyle={styles.pill}
        interactive
        radius={17}
        tintColor={input.on === true ? withAlpha(colors.accent, 0.14) : undefined}
      >
        {input.icon === undefined ? null : (
          <Icon color={colors.textSecondary} name={input.icon} size={18} />
        )}
        {input.label === undefined ? null : (
          <Text
            numberOfLines={1}
            style={[styles.pillLabel, input.on === true ? styles.pillLabelOn : null]}
          >
            {input.label}
          </Text>
        )}
        {input.chevron === true ? (
          <Icon color={colors.textSecondary} name="chevron-down" size={PILL_CHEVRON} />
        ) : null}
      </LiquidGlassSurface>
    </Pressable>
  );
  const repositoryLabel =
    shown.repository === undefined
      ? ISSUES_COPY.allRepositories
      : `${shown.repository.owner}/${shown.repository.name}`;

  return (
    <ScreenBody style={styles.fill} testID="mobile-issues">
      {embedded ? null : (
        <ScreenHeader
          place
          search={{ placeholder: ISSUES_COPY.search, onChangeText: setOwnQuery }}
          title={ISSUES_COPY.issues}
        />
      )}
      <PageScroll
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            onRefresh={list.refresh}
            refreshing={list.refreshing}
            tintColor={colors.accent}
          />
        }
      >
        {props.switcher}
        <ChipStrip contentContainerStyle={styles.pills} style={styles.pillRow}>
          {/* First, so it never waits past the edge of the strip. */}
          {allowed && !offline
            ? pillButton({
                icon: "add",
                spoken: ISSUES_COPY.create,
                onPress: () => setCreating(true),
                testID: "mobile-issues-create",
              })
            : null}
          <ChoicePill
            onSelect={(tracker) => issuesPlace.choose({ tracker })}
            options={TRACKERS}
            selected={shown.tracker}
            testID="mobile-issues-tracker"
            title={ISSUES_COPY.tracker}
          />
          {github
            ? pillButton({
                label: repositoryLabel,
                spoken: `${ISSUES_COPY.repository}, ${repositoryLabel}`,
                chevron: true,
                on: shown.repository !== undefined,
                onPress: () => setChoosing(true),
                testID: "mobile-issues-repository",
              })
            : null}
          {!github && list.workspaces.length > 1 ? (
            <ChoicePill
              onSelect={(id) =>
                issuesPlace.choose({ accountRef: id === OWN_WORKSPACE ? undefined : id })
              }
              options={list.workspaces.map((workspace) => ({
                id: workspace.accountRef ?? OWN_WORKSPACE,
                label: formatScreenshotSafeLabel(workspace.label),
              }))}
              selected={list.workspace?.accountRef ?? OWN_WORKSPACE}
              testID="mobile-issues-workspace"
              title={ISSUES_COPY.workspace}
            />
          ) : null}
          {!github && list.teams.length > 0 ? (
            <ChoicePill
              neutral={ALL_TEAMS}
              onSelect={(id) => issuesPlace.choose({ teamId: id === ALL_TEAMS ? undefined : id })}
              options={[
                { id: ALL_TEAMS, label: ISSUES_COPY.allTeams },
                ...list.teams.map((team) => ({
                  id: team.id,
                  label: formatScreenshotSafeLabel(team.label),
                })),
              ]}
              selected={shown.teamId ?? ALL_TEAMS}
              testID="mobile-issues-team"
              title={ISSUES_COPY.team}
            />
          ) : null}
          <ChoicePill
            onSelect={(state) => issuesPlace.choose({ state })}
            options={STATES}
            selected={shown.state}
            testID="mobile-issues-state"
            title={ISSUES_COPY.state}
          />
          {hosts.length > 1 && chosenHost !== undefined ? (
            <ChoicePill
              onSelect={(hostId) => issuesPlace.choose({ hostId })}
              options={hosts.map((host) => ({ id: String(host.hostId), label: host.label }))}
              selected={chosenHost}
              testID="mobile-issues-host"
              title={ISSUES_COPY.computer}
            />
          ) : null}
          {!embedded && query.trim() !== ""
            ? pillButton({
                label: `“${query.trim()}” ×`,
                spoken: ISSUES_COPY.clearSearch(query.trim()),
                on: true,
                onPress: () => setQuery(""),
                testID: "mobile-issues-active-query",
              })
            : null}
        </ChipStrip>

        {notices.length === 0 ? null : (
          <View style={styles.notices}>
            <ListSection testID="mobile-issues-notices">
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

        {rows.map((row, index) => (
          <IssueRow
            hidePlace={github && !merged}
            inset={embedded}
            key={row.key}
            last={index === rows.length - 1 && list.page?.cursor === undefined}
            onOpen={(opened) => {
              if (chosenHost !== undefined)
                props.onOpen({ hostId: chosenHost, issue: opened.issue });
            }}
            row={row}
            selected={props.selectedKey === row.key}
          />
        ))}
        {list.page?.cursor === undefined ? null : (
          <View style={styles.notices}>
            <ListSection footer={list.moreFailed}>
              <ListRow
                accessory="none"
                label={list.loadingMore ? ISSUES_COPY.loadingMore : ISSUES_COPY.loadMore}
                labelTone={colors.accent}
                last
                onPress={list.loadingMore || offline ? undefined : list.loadMore}
                testID="mobile-issues-more"
              />
            </ListSection>
          </View>
        )}

        {hosts.length === 0 && transports.length === 0 ? (
          <EmptyPlace icon="radio-button-on" text={ISSUES_COPY.noHosts} />
        ) : refused ? (
          <EmptyPlace icon="lock-closed-outline" text={ISSUES_COPY.needsFullAccess} />
        ) : rows.length > 0 || offline ? null : list.needsRepository ? (
          <EmptyPlace
            actions={[
              {
                label: ISSUES_COPY.chooseRepository,
                onPress: () => setChoosing(true),
                testID: "mobile-issues-choose-repository",
              },
            ]}
            icon="radio-button-on"
            text={ISSUES_COPY.needsRepository}
          />
        ) : list.loading || !allowed ? (
          <SkeletonRows inset={embedded} plain />
        ) : list.unread !== undefined && list.page === undefined ? (
          <EmptyPlace
            {...(list.unread.again
              ? {
                  actions: [
                    {
                      label: ISSUES_COPY.tryAgain,
                      onPress: list.refresh,
                      testID: "mobile-issues-try-again",
                    },
                  ],
                }
              : {})}
            icon="radio-button-on"
            text={list.unread.text}
          />
        ) : list.page !== undefined ? (
          <EmptyPlace icon="radio-button-on" text={ISSUES_COPY.none} />
        ) : null}
      </PageScroll>

      <RepositorySheet
        onAll={
          list.recents.length === 0
            ? undefined
            : () => {
                issuesPlace.choose({ repository: undefined });
                setChoosing(false);
              }
        }
        onChoose={chooseRepository}
        onClose={() => setChoosing(false)}
        recents={list.recents}
        selected={shown.repository}
        transport={offline ? undefined : transport}
        visible={choosing}
      />
      <CreateIssueSheet
        onClose={() => setCreating(false)}
        onCreated={props.onOpen}
        recents={list.recents}
        repository={shown.repository}
        teamId={shown.teamId}
        teams={list.teams}
        tracker={shown.tracker}
        transport={transport}
        visible={creating}
        workspace={list.workspace}
      />
    </ScreenBody>
  );
}
