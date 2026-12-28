import type { MobileInboxRow } from "@octant/client-runtime";
import {
  NavigationContainer,
  NavigationIndependentTree,
  useTheme as useNavigationTheme,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import type { TextInputRef } from "../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hasActiveGroundPicture, ScreenCanvas, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useAppearance } from "../appearance/AppearanceContext";
import { InboxScreen } from "../inbox/InboxScreen";
import { useInboxCount } from "../inbox/useInboxCount";
import { SidebarChecks, useThreadChecks } from "../inbox/useThreadSelection";
import { ThreadChangeResult } from "../inbox/ThreadUndo";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { ThreadRoleFilter } from "../inbox/threadFilters";
import { ThreadsScreen } from "../inbox/ThreadsScreen";
import { PullsAndIssuesScreen } from "../issues/PullsAndIssuesScreen";
import { useIssueStage } from "../issues/issueStage";
import { useIssuesPlace } from "../issues/issuesPlace";
import { ISSUES_COPY } from "../issues/issuesCopy";
import { useMobileSession } from "../session/MobileSessionContext";
import type { MoreMenuSection } from "../ui/MoreMenu";
import type { SidebarWidth } from "./SidebarWidth";
import { SidebarBar, type SidebarBarState } from "./SidebarHeader";
import { workbenchTopInset } from "./columns";
import { PadControls } from "./PadControls";
import { livePlaceListState, usePlaceList } from "./placeListState";
import { hiddenPlaces, type Destination, type MobilePlaceId } from "./places";
import { PlaceSplitHost } from "./PlaceSplitHost";
import type { OpenThread, MobilePullRequestRouteParams } from "./routes";
import type { ScreenHeaderAction } from "./ScreenHeader";
import type { StagePageActions } from "./StageHeaderBar";
import { t } from "../language/translate";

const SidebarStack = createNativeStackNavigator<{ readonly list: undefined }>();

export interface PadWorkbenchProps {
  readonly width: number;
  readonly activePlace: MobilePlaceId;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly page: string | undefined;
  readonly conversationOnly: boolean;
  readonly onConversationOnly: (() => void) | undefined;
  readonly sidebarOpen: boolean;
  readonly arrangement: MobileThreadArrangement;
  readonly onSelectArrangement: (arrangement: MobileThreadArrangement) => void;
  readonly role: ThreadRoleFilter;
  readonly onSelectRole: (role: ThreadRoleFilter) => void;
  readonly selectedThreadKey: string | undefined;
  readonly selectedPullRequestKey: string | undefined;
  readonly onOpenThread: OpenThread;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenActivity: (viewId?: string) => void;
  readonly onOpenTodos: () => void;
  readonly onOpenArtifacts: () => void;
  readonly onOpenAutomations: () => void;
  /** Opens the computers' archived threads on the stage, from the foot of the threads list. */
  readonly onOpenArchived: () => void;
  readonly onQuickOpen: (initial?: string) => void;
  readonly onNewThread: () => void;
  readonly newDisabled: boolean;
  /** The open page's actions, which More lists first. */
  readonly pageActions: StagePageActions | undefined;
  readonly searchFocusNonce: number;
  readonly stage: ReactNode;
  readonly inspector: ReactNode;
  readonly showInspector: boolean;
  readonly sidebar: SidebarWidth;
  readonly onDismissSidebar: () => void;
}

/**
 * Full-height collapsible workbench layout for iPad, Android tablets, and
 * unfolded screens (`width >= COLUMNS_MIN_WIDTH`): a tonal sidebar holding
 * the list under its one line (`SidebarHeader`: Octant's mark, the list's name
 * and its search); the reading stage; an optional inspector column; and
 * the trailing controls column (`PadControls`) with New, More, the places
 * and Settings.
 */
export function PadWorkbench(props: PadWorkbenchProps) {
  const { colors, increasedContrast } = useTheme();
  const appearance = useAppearance();
  const rail = appearance.preferences.navigation?.rail;
  const baseNavigationTheme = useNavigationTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { environment, hosts, hostsLoaded, health } = useMobileSession();
  const [threadsState, keepThreads] = usePlaceList(livePlaceListState.threads);
  const [inboxState, keepInbox] = usePlaceList(livePlaceListState.inbox);
  const [pullQuery, setPullQuery] = useState("");
  const [issueQuery, setIssueQuery] = useState("");
  const issueStage = useIssueStage();
  const issuesListed = useIssuesPlace().list === "issues";
  const prQuery = issuesListed ? issueQuery : pullQuery;
  const setPrQuery = issuesListed ? setIssueQuery : setPullQuery;
  // The field takes focus each time it is asked for, open already or not.
  const [search, setSearch] = useState({ open: false, asked: 0 });
  const searchInputRef = useRef<TextInputRef>(null);
  const closeSearch = useCallback(() => setSearch((now) => ({ ...now, open: false })), []);
  const openSearch = useCallback(
    () => setSearch((now) => ({ open: true, asked: now.asked + 1 })),
    [],
  );
  // Another list starts with its search closed, unless it kept words. First,
  // so the shortcut that changes the list still opens its search.
  useEffect(closeSearch, [closeSearch, props.activePlace, issuesListed]);
  useEffect(() => {
    if (props.searchFocusNonce !== 0) openSearch();
  }, [openSearch, props.searchFocusNonce]);
  useEffect(() => {
    if (search.asked === 0) return;
    // The sidebar can be sliding in, and the field is drawn with this change.
    const timer = setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [search.asked]);

  const inboxCount = useInboxCount();
  const sidebarListKind: "threads" | "inbox" | "prs" =
    props.activePlace === "inbox" ? "inbox" : props.activePlace === "prs" ? "prs" : "threads";

  const checks = useThreadChecks();
  const [checked, setChecked] = checks;
  const selecting = checked !== undefined;
  // The independent list navigator stays focused even behind a closed sidebar.
  useEffect(() => {
    setChecked(undefined);
  }, [props.activePlace, props.page, props.sidebarOpen, setChecked]);

  const activeQuery =
    sidebarListKind === "inbox"
      ? inboxState.search
      : sidebarListKind === "prs"
        ? prQuery
        : threadsState.search;
  const searchPlaceholder =
    sidebarListKind === "inbox"
      ? MOBILE_COPY.searchInbox
      : sidebarListKind === "prs"
        ? issuesListed
          ? ISSUES_COPY.search
          : MOBILE_COPY.searchPullRequests
        : MOBILE_COPY.searchThreads;
  const setActiveQuery = (next: string) => {
    if (sidebarListKind === "inbox") {
      keepInbox({ search: next });
    } else if (sidebarListKind === "prs") {
      setPrQuery(next);
    } else {
      keepThreads({ search: next });
    }
  };

  // Paired computers reconnecting or needing attention, or none paired yet,
  // as a dot on Settings, where the computers are: a row of its own at the
  // head of the sidebar pushed the list down whenever a computer slept.
  const settingsNotice = useMemo(() => {
    if (environment.kind === "mock") return undefined;
    if (hostsLoaded && hosts.length === 0) {
      return {
        label: MOBILE_COPY.sidebarConnectComputer,
        tone: colors.textSecondary,
      };
    }
    const connecting = health.filter((entry) => entry.kind === "connecting").length;
    if (connecting > 0) {
      return {
        label:
          connecting === 1
            ? MOBILE_COPY.sidebarReconnectingOne
            : MOBILE_COPY.sidebarReconnectingMany(connecting),
        tone: colors.textSecondary,
      };
    }
    const attention = health.filter(
      (entry) =>
        entry.kind === "stale" ||
        entry.kind === "unavailable" ||
        entry.kind === "unauthorized" ||
        entry.kind === "incompatible",
    );
    if (attention.length > 0) {
      // Amber only while a computer waits on the person: one that refused this
      // phone must be paired again, and one too old or too new for it must be
      // updated. One out of reach is a failure; a stale one reconnects itself.
      const held = attention.some(
        (entry) => entry.kind === "unauthorized" || entry.kind === "incompatible",
      );
      const unreachable = attention.some((entry) => entry.kind === "unavailable");
      return {
        label:
          attention.length === 1
            ? MOBILE_COPY.sidebarComputersAttentionOne
            : MOBILE_COPY.sidebarComputersAttentionMany(attention.length),
        tone: held ? colors.warning : unreachable ? colors.danger : colors.textSecondary,
      };
    }
    return undefined;
  }, [
    colors.danger,
    colors.textSecondary,
    colors.warning,
    environment.kind,
    health,
    hosts.length,
    hostsLoaded,
  ]);

  // The page's actions first, then the destinations kept off the rail. What
  // narrows and arranges the sidebar's list opens from the list's own name.
  const { pageActions, onQuickOpen } = props;
  // What the list opens takes the stage, which the search's keyboard would cover.
  const leaveSearch = useCallback(() => searchInputRef.current?.blur(), []);
  const { onOpenThread } = props;
  const openThread = useCallback(
    (row: MobileInboxRow, focusTurnId?: string, focusVisualId?: string) => {
      leaveSearch();
      onOpenThread(row, focusTurnId, focusVisualId);
    },
    [leaveSearch, onOpenThread],
  );
  const pageKey = (label: string, testID: string | undefined) => testID ?? label;
  // The page's latest handler, not the one drawn with the menu.
  const pressLatest = (action: ScreenHeaderAction) => () =>
    pageActions
      ?.read()
      .find((entry) => pageKey(entry.label, entry.testID) === pageKey(action.label, action.testID))
      ?.onPress();
  const prominent = pageActions?.read().find((action) => action.prominent === true);
  const prominentAction =
    prominent === undefined ? undefined : { ...prominent, onPress: pressLatest(prominent) };
  const select = (id: Destination) => {
    if (id === "settings") props.onOpenSettings();
    else if (id === "activity") props.onOpenActivity();
    else if (id === "todos") props.onOpenTodos();
    else if (id === "artifacts") props.onOpenArtifacts();
    else if (id === "automations") props.onOpenAutomations();
    else {
      props.onSelectPlace(id);
      return;
    }
    if (props.sidebar.overlays) props.onDismissSidebar();
  };
  const selected =
    props.page === "settings" ||
    props.page === "activity" ||
    props.page === "todos" ||
    props.page === "artifacts" ||
    props.page === "automations"
      ? props.page
      : props.activePlace;
  const moreSections = (): ReadonlyArray<MoreMenuSection> => {
    const page = (pageActions?.read() ?? []).filter((action) => action.prominent !== true);
    return [
      {
        id: "page",
        items: page.map((action) => ({
          id: pageKey(action.label, action.testID),
          label: action.label,
          icon: action.icon,
          disabled: action.disabled === true,
          onPress: pressLatest(action),
        })),
      },
      {
        id: "app",
        items: [
          {
            id: "go-to",
            label: MOBILE_COPY.goToAnything,
            icon: "search" as const,
            onPress: () => onQuickOpen(activeQuery),
          },
          ...(props.onConversationOnly
            ? [
                {
                  id: "conversation",
                  label: t("Conversation only"),
                  icon: "expand-outline" as const,
                  onPress: props.onConversationOnly,
                },
              ]
            : []),
          ...hiddenPlaces(rail).map((place) => ({
            id: place.id,
            label: place.label,
            icon: place.icon,
            checked: selected === place.id,
            onPress: () => select(place.id),
          })),
        ],
      },
    ];
  };

  const hasPicture = hasActiveGroundPicture({
    picture: appearance.preferences.picture,
    customImageUri: appearance.preferences.customImageUri,
    increasedContrast,
  });
  // Docked over a picture the sidebar lets the unified workbench ground flow
  // seamlessly through PlaceSplitHost's calibrated veil; overlaid drawers stay
  // opaque so stage text cannot bleed behind them.
  const translucentSidebar = hasPicture && !props.sidebar.overlays;
  // The sidebar and trailing controls always start at y = 0 behind the status
  // bar (any demo/mock banner sits inside the stage column), so they always
  // clear the top safe area directly.
  const topInset = workbenchTopInset({
    insetsTop: insets.top,
    height,
    isMock: false,
    isIos: Platform.OS === "ios",
  });
  const sidebarTheme = useMemo(
    () => ({
      ...baseNavigationTheme,
      colors: {
        ...baseNavigationTheme.colors,
        background: translucentSidebar ? "transparent" : colors.sidebar,
        card: translucentSidebar ? "transparent" : colors.sidebar,
      },
    }),
    [baseNavigationTheme, colors.sidebar, translucentSidebar],
  );

  const sidebarWidth = props.sidebar.width;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        workbench: {
          flex: 1,
          flexDirection: "row",
          backgroundColor: hasPicture ? "transparent" : colors.canvas,
        },
        splitHost: { flex: 1 },
        sidebar: {
          flex: 1,
          backgroundColor: translucentSidebar ? "transparent" : colors.sidebar,
          paddingTop: topInset + 4,
          paddingLeft: insets.left,
        },
        listWrap: {
          flex: 1,
          backgroundColor: "transparent",
        },
      }),
    [colors, hasPicture, insets.left, topInset, translucentSidebar],
  );

  const sidebarBar: SidebarBarState = {
    onHome: () => props.onSelectPlace("home"),
    sidebar: props.sidebar,
    hidden: selecting,
    search: {
      open: search.open || activeQuery !== "",
      text: activeQuery,
      placeholder: searchPlaceholder,
      field: searchInputRef,
      onOpen: openSearch,
      onClose: () => {
        closeSearch();
        setActiveQuery("");
      },
      onChange: setActiveQuery,
    },
  };

  const sidebarList = (
    <NavigationIndependentTree>
      <NavigationContainer theme={sidebarTheme}>
        <SidebarStack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: {
              backgroundColor: translucentSidebar ? "transparent" : colors.sidebar,
            },
          }}
        >
          <SidebarStack.Screen name="list">
            {() =>
              sidebarListKind === "inbox" ? (
                <InboxScreen
                  embeddedInSidebar
                  onOpenThread={openThread}
                  selectedKey={props.selectedThreadKey}
                />
              ) : sidebarListKind === "prs" ? (
                <PullsAndIssuesScreen
                  embeddedInSidebar
                  externalQuery={prQuery}
                  onExternalQueryChange={setPrQuery}
                  onOpen={props.onOpenPullRequest}
                  onOpenIssue={issueStage.open}
                  onSwitchList={() => props.onSelectPlace("prs")}
                  onOpenThread={openThread}
                  selectedIssueKey={issueStage.openKey}
                  selectedKey={props.selectedPullRequestKey}
                />
              ) : (
                <ThreadsScreen
                  arrangement={props.arrangement}
                  embeddedInSidebar
                  onOpenOverview={() => {
                    leaveSearch();
                    props.onSelectPlace("home");
                  }}
                  onOpenActivity={(viewId) => {
                    leaveSearch();
                    props.onOpenActivity(viewId);
                  }}
                  role={props.role}
                  onOpenArchived={() => {
                    leaveSearch();
                    props.onOpenArchived();
                  }}
                  onOpenThread={openThread}
                  onQuickOpen={onQuickOpen}
                  onSelectArrangement={props.onSelectArrangement}
                  onSelectRole={props.onSelectRole}
                  selectedKey={props.selectedThreadKey}
                />
              )
            }
          </SidebarStack.Screen>
        </SidebarStack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );

  const sidebar = (
    <View style={styles.sidebar} testID="mobile-pad-sidebar">
      <View style={styles.listWrap}>
        <SidebarBar.Provider value={sidebarBar}>
          <SidebarChecks.Provider value={checks}>{sidebarList}</SidebarChecks.Provider>
        </SidebarBar.Provider>
      </View>
    </View>
  );

  return (
    <ScreenCanvas
      customImageUri={appearance.preferences.customImageUri}
      effect={appearance.preferences.effect}
      picture={appearance.preferences.picture}
      veil="none"
    >
      <View
        style={[
          styles.workbench,
          props.conversationOnly ? { paddingLeft: insets.left, paddingRight: insets.right } : null,
        ]}
      >
        <View style={styles.splitHost}>
          <PlaceSplitHost
            backgroundVisible={hasPicture}
            inspector={props.inspector}
            list={sidebar}
            onDismissSidebar={props.onDismissSidebar}
            showInspector={props.showInspector}
            sidebarHidden={!props.sidebarOpen}
            sidebarWidth={sidebarWidth + insets.left}
            sidebarOverlays={props.sidebar.overlays}
            // Conversation only pads the whole workbench instead.
            stageInsetLeft={props.conversationOnly ? 0 : insets.left}
            thread={props.stage}
            width={props.width}
          />
          <ThreadChangeResult />
        </View>
        {props.conversationOnly ? null : (
          <PadControls
            activePlace={selected}
            backgroundVisible={hasPicture}
            inboxCount={inboxCount}
            insets={insets}
            moreSections={moreSections()}
            newDisabled={props.newDisabled}
            onNewThread={props.onNewThread}
            onSelectPlace={select}
            prominentAction={prominentAction}
            settingsNotice={settingsNotice}
            rail={rail}
            topInset={topInset}
          />
        )}
      </View>
    </ScreenCanvas>
  );
}
