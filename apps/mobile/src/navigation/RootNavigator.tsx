import { pullRequestRef } from "../inbox/keptPages";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../ui/Text";
import {
  createNavigationContainerRef,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  StackActions,
  TabActions,
  type NavigationContainerRef,
  type ParamListBase,
  useFocusEffect,
  useIsFocused,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { SafeAreaView, useSafeAreaInsets, type Edge } from "react-native-safe-area-context";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { PendingThreadLink } from "./mobileDeepLinkCaptureState";
import type { Todo } from "@octant/contracts/todos";
import {
  fonts,
  hasActiveGroundPicture,
  ScreenCanvas,
  space,
  typography,
  useTheme,
} from "../../design-system";
import { sheetGround } from "../../design-system/landscape";
import { useAppearance } from "../appearance/AppearanceContext";
import { MOBILE_COPY } from "../copy";
import { OutboxProvider } from "../outbox/OutboxContext";
import { useWelcomeChoice } from "../demo/MobileEntryGate";
import { CloneRepositoriesScreen } from "../hosts/CloneRepositoriesScreen";
import { HostsScreen } from "../hosts/HostsScreen";
import { inboxEmptyState } from "../inbox/inboxEmptyState";
import { ThreadFoldersContext, usePairedThreadFolders } from "../inbox/useThreadFolders";
import { ThreadViewsContext, usePairedThreadViews } from "../inbox/useThreadViews";
import { useFollowThreadList } from "../inbox/useFollowThreadList";
import { useSnoozeSeen } from "../inbox/useSnoozeSeen";
import { reviewStep } from "../inbox/computerActivity";
import { useActivityRows } from "../inbox/useActivityRows";
import { ThreadSheetProvider } from "../inbox/thread/ThreadSheetProvider";
import { ActivityScreen } from "../inbox/ActivityScreen";
import { NotificationSnooze } from "../inbox/NotificationSnooze";
import { ArchivedThreadsScreen } from "../inbox/ArchivedThreadsScreen";
import { CountedThreadsScreen } from "../inbox/CountedThreadsScreen";
import { HomeScreen } from "../inbox/HomeScreen";
import { InboxScreen } from "../inbox/InboxScreen";
import { MobileThreadsProvider, useMobileThreads } from "../inbox/MobileThreadsContext";
import { NewThreadProvider, useNewThread } from "../inbox/NewThreadContext";
import { NewThreadScreen } from "../inbox/NewThreadScreen";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { ThreadRoleFilter } from "../inbox/threadFilters";
import { ThreadScreen, type ThreadInspectorHost } from "../inbox/ThreadScreen";
import { ThreadsScreen } from "../inbox/ThreadsScreen";
import type {
  MobileComputersDeepLinkTarget,
  MobilePromptLinkTarget,
  MobileQuickActionTarget,
} from "../notifications/deepLinks";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { awaitReadingClaim } from "../voice/readAloudParking";
import { threadEntryFocus } from "../notifications/threadEntryFocus";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { useLiveStatusSync } from "../notifications/useLiveStatusSync";
import { useMobileSession } from "../session/MobileSessionContext";
import { ShareProvider, useMobileShare } from "../share/ShareContext";
import {
  AutomationEditorRoute,
  AutomationRoute,
  AutomationsRoute,
} from "../automations/automationRoutes";
import type { AutomationTarget } from "../automations/automationsPresentation";
import { ArtifactsScreen } from "../canvas/ArtifactsScreen";
import { TodosScreen } from "../todos/TodosScreen";
import { UsageScreen } from "../usage/UsageScreen";
import { mobileUsageWidget } from "../usage/mobileUsageWidget";
import { useUsageWidgetSync } from "../usage/useUsageWidgetSync";
import { PullRequestDetailScreen } from "../pulls/PullRequestDetailScreen";
import { IssueDetailScreen } from "../issues/IssueDetailScreen";
import type { MobileIssueRouteParams } from "../issues/issuePresentation";
import { ISSUES_COPY } from "../issues/issuesCopy";
import { issuesPlace, useIssuesPlace } from "../issues/issuesPlace";
import { ReviewSides } from "../issues/ReviewSides";
import { IssueStageProvider, useIssueStage } from "../issues/issueStage";
import { PullsAndIssuesScreen } from "../issues/PullsAndIssuesScreen";
import { hasLiquidGlass } from "../ui/systemVersion";
import {
  mobileTodoDraftAfterHostChange,
  type MobileStartedThread,
  type MobileTodoQuickAddDraft,
} from "../todos/todosPresentation";
import {
  BESIDE_MIN_WIDTH,
  controlsColumn,
  headRoom,
  inspectorColumnWidth,
  showsColumns,
  showsInspectorColumn,
  sidebarOverlaysStage,
  workbenchTopInset,
} from "./columns";
import { GoToAnything, GoToAnythingProvider, useOpenGoTo } from "./GoToAnything";
import { PhoneContinuationNotice } from "./PhoneContinuationNotice";
import {
  padFromPhone,
  padPagesOnScreen,
  phoneFromPad,
  visibleReview,
  phoneStackOnScreen,
  type CarriedPage,
  type PhoneStack,
} from "./layoutCrossing";
import { useSidebarWidth, type SidebarWidth } from "./SidebarWidth";
import { OpenBesideContext } from "../inbox/openBeside";
import { computersLinkOpening, deepLinkRefusal, threadRowForScreen } from "./deepLinkNavigation";
import { KeyboardShortcutsProvider, useKeyboardShortcutDispatch } from "./keyboardShortcuts";
import { NativeKeyboardScope } from "../ui/NativeKeyboardScope";
import { PadWorkbench } from "./PadWorkbench";
import { beginsBehindBar, FOOT_EDGES, pageEdges } from "./pageEdges";
import { PageSceneryProvider } from "./pageScenery";
import { ApartFromControls, StageSceneryProvider } from "./scene";
import { createPlaceTabNavigator } from "./PlaceTabNavigator";
import { PlaceColumns } from "./PlaceColumns";
import {
  MOBILE_PLACES,
  placeFor,
  screenHidesTabs,
  shippedMobilePlaces,
  type Destination,
  type MobilePlaceId,
} from "./places";
import { OnWorkbenchStage } from "./stageBar";
import { StageTopProvider, StageTopTone } from "./stageTop";
import {
  StageEmptyState,
  StageHeaderBar,
  StageSidebarToggle,
  type StageBarControls,
  type StagePageActions,
} from "./StageHeaderBar";
import type { OpenThread, MobilePullRequestRouteParams, MobileStackParams } from "./routes";
import { resumeAfterUnlock, rememberLocation, type UnlockLocation } from "./unlockLocation";
import { useStageOpening } from "./useStageOpening";
import { t, tShared } from "../language/translate";

export interface RootNavigatorProps {
  readonly unlockLocation?: RefObject<UnlockLocation | undefined> | undefined;
  readonly pendingDeepLinkRow?: PendingThreadLink | undefined;
  /** A tapped notification that a move waits for this phone. */
  readonly pendingComputersLink?: MobileComputersDeepLinkTarget | undefined;
  /** A Home Screen quick action ("New thread" or "Inbox"), handled after unlock. */
  readonly pendingQuickAction?: MobileQuickActionTarget | undefined;
  /** An `octant://{chat|work|code}/new?...` prompt link, pre-filling New thread after unlock. */
  readonly pendingPromptLink?: MobilePromptLinkTarget | undefined;
  readonly onDeepLinkConsumed?: (() => void) | undefined;
  /** Bumped when Android opens bare `octant://share`. */
  readonly pendingShareSignal?: number | undefined;
  readonly onShareSignalConsumed?: (() => void) | undefined;
  /**
   * Optional demo/mock banner rendered at the top of the wide stage column so
   * the docked sidebar, its divider hairline, and the trailing controls extend
   * unbroken all the way to the top edge (`y = 0`).
   */
  readonly stageBanner?: ReactNode | undefined;
}

type PadStageParams = MobileStackParams & { readonly stageRoot: undefined };

const Places = createPlaceTabNavigator();
const Stack = createNativeStackNavigator<MobileStackParams>();
const PadStage = createNativeStackNavigator<PadStageParams>();

/** Carries the optional demo/mock top pill into narrow PlaceStacks without
 *  pushing the tab's ScreenCanvas down below a separate top strip. */
const StageBannerContext = createContext<ReactNode | undefined>(undefined);

interface PadOpenThread {
  readonly row: MobileInboxRow;
  readonly focusTurnId?: string | undefined;
  readonly focusVisualId?: string | undefined;
  readonly focusDiff?: MobileStackParams["thread"]["focusDiff"];
  readonly focusMessage?: MobileStackParams["thread"]["focusMessage"];
  readonly focusDesign?: MobileStackParams["thread"]["focusDesign"];
  readonly focusNonce: number;
  /** The stage opened it, not the person; see `useStageOpening`. */
  readonly byItself?: boolean | undefined;
}

interface PadStageState {
  readonly activePlace: MobilePlaceId;
  readonly openThread: PadOpenThread | undefined;
  /** Nothing is open yet, and what to open first is still being read. */
  readonly opening: boolean;
  /** A second thread beside the open one, while the stage has room for both. */
  readonly besideThread: PadOpenThread | undefined;
  readonly besideBar: StageBarControls;
  readonly openPullRequest: MobilePullRequestRouteParams | undefined;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly onOpenThread: OpenThread;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly inspectorHost: ThreadInspectorHost | undefined;
  readonly stageBar: StageBarControls;
  readonly newDisabled: boolean;
  readonly onNewThread: () => void;
}

const PadStageContext = createContext<PadStageState | undefined>(undefined);

function threadKey(row: MobileInboxRow): string {
  return `${row.hostId}:${row.mode}:${row.threadId}`;
}

function pullRequestRouteKey(params: MobilePullRequestRouteParams): string {
  return `${params.hostId}:${pullRequestRef(params.target)}`;
}

function PadOpenThreadView(props: {
  readonly open: PadOpenThread;
  readonly inspectorHost: ThreadInspectorHost | undefined;
  readonly stageBar: StageBarControls;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenAutomation: (automation: AutomationTarget) => void;
  /**
   * The thread being read. The list knows one at a time, so a thread opened
   * beside it is not marked read while it stays open.
   */
  readonly marksRead?: boolean | undefined;
}) {
  const { reading, rows: listedRows } = useMobileThreads();
  const { row, focusTurnId, focusVisualId, focusNonce } = props.open;
  // Read only while on screen: a page pushed over the stage (Settings, a pull
  // request) leaves the thread mounted, and its new turns were marked read
  // with every refresh while the person could not see them.
  const onScreen = useIsFocused();
  const marksRead = props.marksRead !== false && onScreen;
  useEffect(() => {
    if (!marksRead) return;
    reading(row);
    return () => reading(undefined);
  }, [marksRead, reading, row]);
  useSnoozeSeen(props.open, onScreen);
  return (
    <ThreadScreen
      focusNonce={focusNonce}
      focusMessage={props.open.focusMessage}
      focusDiff={props.open.focusDiff}
      focusDesign={props.open.focusDesign}
      focusTurnId={focusTurnId}
      focusVisualId={focusVisualId}
      inspectorHost={props.inspectorHost}
      key={threadKey(row)}
      onOpenAutomation={props.onOpenAutomation}
      onOpenPullRequest={props.onOpenPullRequest}
      onOpenThread={props.onOpenThread}
      onScreen={onScreen}
      selected={threadRowForScreen(row, listedRows)}
      stageBar={props.stageBar}
    />
  );
}

/** What the stage shows at its root, as the back button of a page over it names it. */
function stageTitle(place: MobilePlaceId): string {
  return MOBILE_PLACES.find((entry) => entry.id === place)?.label ?? MOBILE_COPY.overviewTitle;
}

function StageRootRoute({ navigation }: NativeStackScreenProps<PadStageParams, "stageRoot">) {
  const stage = useContext(PadStageContext);
  const issueStage = useIssueStage();
  const { list } = useIssuesPlace();
  const issuesListed = list === "issues";
  const { colors } = useTheme();
  const { setInboxHostFilter } = useMobileSession();
  // A page pushed over the stage names it on its back button. Untitled, the
  // route's own name was spoken: "stageRoot, back".
  const activePlace = stage?.activePlace;
  useEffect(() => {
    if (activePlace !== undefined) navigation.setOptions({ title: stageTitle(activePlace) });
  }, [activePlace, navigation]);
  if (stage === undefined) return null;
  const topInset = stage.stageBar.topInset ?? 0;
  const floatingCorner = (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        // Where the bar of an open thread has it.
        top: headRoom(topInset, 44),
        left: space.md,
        zIndex: 10,
      }}
    >
      <StageSidebarToggle controls={stage.stageBar} />
    </View>
  );

  if (stage.activePlace === "prs") {
    const empty = (
      <View style={styles.fill}>
        <StageEmptyState
          body={issuesListed ? ISSUES_COPY.selectBody : MOBILE_COPY.selectPullRequestBody}
          icon={issuesListed ? "radio-button-on" : "git-pull-request-outline"}
          testID="mobile-place-columns-empty"
          title={issuesListed ? ISSUES_COPY.selectTitle : MOBILE_COPY.selectPullRequestTitle}
        />
        {floatingCorner}
      </View>
    );
    return (
      <ReviewSides
        list={list}
        issues={
          issueStage.openIssue === undefined ? (
            empty
          ) : (
            <IssueDetailScreen
              issue={issueStage.openIssue}
              key={issueStage.openKey}
              stageBar={stage.stageBar}
            />
          )
        }
        pulls={
          stage.openPullRequest === undefined ? (
            empty
          ) : (
            <PullRequestDetailScreen
              key={pullRequestRouteKey(stage.openPullRequest)}
              onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
              onOpenThread={(row) => stage.onOpenThread(row)}
              pullRequest={stage.openPullRequest}
              stageBar={stage.stageBar}
            />
          )
        }
      />
    );
  }

  if (stage.openThread !== undefined) {
    const main = (
      <PadOpenThreadView
        inspectorHost={stage.inspectorHost}
        onOpenAutomation={(automation) => navigation.push("automation", automation)}
        onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
        onOpenThread={(row) => stage.onOpenThread(row)}
        open={stage.openThread}
        stageBar={stage.stageBar}
      />
    );
    // One wrapper whether or not a thread sits beside, so opening or closing
    // it keeps the main thread mounted with its scroll, view and draft.
    return (
      <SafeAreaView edges={[...FOOT_EDGES]} style={styles.besideRow}>
        <View style={styles.fill}>
          <ApartFromControls apart={stage.besideThread !== undefined}>{main}</ApartFromControls>
        </View>
        {stage.besideThread === undefined ? null : (
          <>
            <View style={[styles.besideRule, { backgroundColor: colors.hairline }]} />
            <View style={styles.fill} testID="mobile-stage-beside">
              <PadOpenThreadView
                inspectorHost={undefined}
                key={threadKey(stage.besideThread.row)}
                marksRead={false}
                onOpenAutomation={(automation) => navigation.push("automation", automation)}
                onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
                onOpenThread={(row) => stage.onOpenThread(row)}
                open={stage.besideThread}
                stageBar={stage.besideBar}
              />
            </View>
          </>
        )}
      </SafeAreaView>
    );
  }

  // Moments only: the overview drawn and then replaced by a thread would flash.
  if (stage.opening) {
    return (
      <View style={styles.fill} testID="mobile-stage-opening">
        {floatingCorner}
      </View>
    );
  }

  // With no thread open the stage is Home's overview: what needs the person,
  // what works, what waits for review, and each computer. A "Select a thread"
  // card there repeated what the sidebar already says. It has the stage's own
  // bar, as an open thread does: a second "Octant" under a sidebar button
  // floating alone repeated the brand beside it.
  return (
    <View style={styles.fill} testID="mobile-stage-overview">
      <StageHeaderBar
        controls={stage.stageBar}
        subtitle={MOBILE_COPY.homeOverviewSubtitle}
        title={MOBILE_COPY.overviewTitle}
      />
      <HomeScreen
        embeddedInStage
        movesBeside={stage.stageBar.sidebarOpen && stage.activePlace === "threads"}
        onAddWorkspace={() => navigation.push("pair", { entryMode: "add" })}
        onOpenCloneRepos={(hostId) => navigation.push("cloneRepos", { hostId })}
        onOpenCounted={(view) => navigation.push("counted", { view })}
        onOpenSettings={() => navigation.push("settings", {})}
        onOpenThread={(row) => stage.onOpenThread(row)}
        onOpenThreads={() => {
          setInboxHostFilter("all");
          stage.onSelectPlace("threads");
        }}
        onOpenTodos={() => navigation.push("todos")}
        onOpenArtifacts={() => navigation.push("artifacts")}
        onOpenAutomations={() => navigation.push("automations")}
        onOpenWorkspace={(hostId) => {
          setInboxHostFilter(hostId);
          stage.onSelectPlace("threads");
        }}
        onScanToPair={() => navigation.push("pair", { entryMode: "scan" })}
        onOpenConnect={() => navigation.push("settingsTopic", { page: { kind: "connect" } })}
      />
    </View>
  );
}

/** What several screens share and no one of them owns. */
interface Shell {
  readonly arrangement: MobileThreadArrangement;
  readonly setArrangement: (arrangement: MobileThreadArrangement) => void;
  readonly role: ThreadRoleFilter;
  readonly setRole: (role: ThreadRoleFilter) => void;
  readonly todoDraft: MobileTodoQuickAddDraft;
  readonly changeTodoDraft: (text: string) => void;
  readonly completeTodoDraft: (
    draftId: string,
    submittedText: string,
    hostId: string | undefined,
  ) => void;
  readonly recordTodoLink: (todoId: string, thread: MobileStartedThread, linked: boolean) => void;
  readonly startTodo: (todo: Todo) => void;
  readonly unlinkedTodoStarts: ReadonlyMap<string, MobileStartedThread>;
}

const ShellContext = createContext<Shell | undefined>(undefined);

function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (shell === undefined) throw new Error("Screens render inside the phone's shell.");
  return shell;
}

type ScreenProps<Name extends keyof MobileStackParams> = NativeStackScreenProps<
  MobileStackParams,
  Name
>;

/**
 * What the first place shows before this phone has a computer: the welcome
 * and the way to pair, which the thread list has no room for.
 */
function OverviewRoute({
  navigation,
  route,
}: ScreenProps<"threadsRoot"> | ScreenProps<"overview">) {
  const { setInboxHostFilter } = useMobileSession();
  const openPlace = (place: MobilePlaceId) => {
    if (place === "threads" && route.name === "overview") navigation.popToTop();
    else if (place === "settings" && !navigation.getParent()) navigation.push("settings", {});
    else navigation.getParent()?.navigate(place);
  };
  return (
    <HomeScreen
      overview={route.name === "overview"}
      onAddWorkspace={() => navigation.push("pair", { entryMode: "add" })}
      onOpenCloneRepos={(hostId) => navigation.push("cloneRepos", { hostId })}
      onOpenCounted={(view) => navigation.push("counted", { view })}
      onOpenSettings={() => openPlace("settings")}
      onOpenThread={(row) => navigation.push("thread", { row })}
      onOpenThreads={() => {
        setInboxHostFilter("all");
        openPlace("threads");
      }}
      onOpenTodos={() => navigation.push("todos")}
      onOpenArtifacts={() => navigation.push("artifacts")}
      onOpenAutomations={() => navigation.push("automations")}
      onOpenWorkspace={(hostId) => {
        setInboxHostFilter(hostId);
        openPlace("threads");
      }}
      onScanToPair={() => navigation.push("pair", { entryMode: "scan" })}
      onOpenConnect={() => navigation.push("settingsTopic", { page: { kind: "connect" } })}
    />
  );
}

function ThreadsRoute(props: ScreenProps<"threadsRoot">) {
  const { navigation } = props;
  const shell = useShell();
  const openGoTo = useOpenGoTo();
  const { hosts, hostsLoaded } = useMobileSession();
  if (inboxEmptyState({ hosts, hostsLoaded }) !== undefined) return <OverviewRoute {...props} />;
  return (
    <PlaceColumns
      list={(openThread) => (
        <ThreadsScreen
          arrangement={shell.arrangement}
          role={shell.role}
          onOpenActivity={(viewId) => navigation.push("activity", { viewId })}
          onOpenArchived={() => navigation.push("archived")}
          onOpenThread={openThread}
          onOpenTodos={() => navigation.push("todos")}
          onOpenArtifacts={() => navigation.push("artifacts")}
          onOpenAutomations={() => navigation.push("automations")}
          onQuickOpen={openGoTo}
          onSelectArrangement={shell.setArrangement}
          onSelectRole={shell.setRole}
          searchFocusNonce={props.route.params?.focusSearch}
        />
      )}
      navigation={navigation}
    />
  );
}

function useFocusRefreshKey(): number {
  const [focusKey, setFocusKey] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setFocusKey((count) => count + 1);
    }, []),
  );
  return focusKey;
}

/**
 * Where Octant Connect leads out of Settings: to the threads once the computers
 * are here, or to the camera for a person who pairs one with a code instead. The
 * workbench has no bar above its stage, so going to the top is all of the first.
 */
function connectWaysOut(
  navigation: Pick<
    ScreenProps<"settingsRoot" | "settings" | "settingsTopic" | "pair">["navigation"],
    "push" | "popToTop" | "getParent"
  >,
) {
  return {
    onConnected: () => {
      navigation.popToTop();
      navigation.getParent()?.navigate("threads");
    },
    onPairWithCode: () => navigation.push("pair", { entryMode: "scan" }),
  };
}

/** Settings as a place of its own in the phone's bar. */
function SettingsRootRoute({ navigation, route }: ScreenProps<"settingsRoot">) {
  const focusRefreshKey = useFocusRefreshKey();
  return (
    <HostsScreen
      entryMode="manage"
      focusRefreshKey={focusRefreshKey}
      newDevicesRefreshKey={route.params?.linkOpened ?? 0}
      notice={tShared(route.params?.notice)}
      onAddComputer={() => navigation.push("pair", { entryMode: "add" })}
      onOpenCloneRepos={() => navigation.push("cloneRepos", {})}
      onOpenPage={(page) => navigation.push("settingsTopic", { page })}
      onOpenUsage={() => navigation.push("usage")}
      onPaired={() => navigation.popToTop()}
      place
    />
  );
}

function InboxRoute({ navigation }: ScreenProps<"inboxRoot">) {
  return (
    <PlaceColumns
      list={(openThread) => (
        <InboxScreen
          onOpenActivity={() => navigation.push("activity")}
          onOpenThread={(row) => openThread(row)}
        />
      )}
      navigation={navigation}
    />
  );
}

function PullRequestsRoute({ navigation }: ScreenProps<"prsRoot">) {
  return (
    <PullsAndIssuesScreen
      onOpen={(pullRequest) => navigation.push("pullRequest", pullRequest)}
      onOpenIssue={(issue) => navigation.push("issue", issue)}
      onOpenThread={(row) => navigation.push("thread", { row })}
    />
  );
}

function PullRequestRoute({ navigation, route }: ScreenProps<"pullRequest">) {
  return (
    <PullRequestDetailScreen
      onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
      onOpenThread={(row) => navigation.push("thread", { row })}
      pullRequest={route.params}
    />
  );
}

function IssueRoute({ route }: ScreenProps<"issue">) {
  return <IssueDetailScreen issue={route.params} />;
}

function ArchivedRoute({ navigation }: ScreenProps<"archived">) {
  return <ArchivedThreadsScreen onOpenThread={(row) => navigation.push("thread", { row })} />;
}

function ActivityRoute({
  navigation,
  route,
}: ScreenProps<"activity"> | ScreenProps<"activityRoot"> | ScreenProps<"overview">) {
  return (
    <ActivityScreen
      key={route.params?.viewId}
      viewId={route.params?.viewId}
      computer={route.params?.computer}
      status={route.params?.status}
      onSelectView={(viewId) =>
        navigation.setParams({ viewId, computer: undefined, status: undefined })
      }
      onSelectComputer={(computer) => navigation.setParams({ computer })}
      onSelectStatus={(status) => navigation.setParams({ status })}
      onOpenComputer={(hostId) =>
        navigation.push("settingsTopic", { page: { kind: "computer", hostId } })
      }
      onOpenPullRequest={(params) => navigation.push("pullRequest", params)}
      onOpenThread={(row, review) => navigation.push("thread", { row, review })}
    />
  );
}

function CountedRoute({ navigation, route }: ScreenProps<"counted">) {
  return (
    <CountedThreadsScreen
      onOpenThread={(row) => navigation.push("thread", { row })}
      view={route.params.view}
    />
  );
}

function ThreadRoute({ navigation, route }: ScreenProps<"thread">) {
  useFollowThreadList();
  const { reading, rows: listedRows } = useMobileThreads();
  const { row, review } = route.params;
  const { rows, current } = useActivityRows(review?.collectionId);
  const step = review && reviewStep(review, rows, current, new Date());
  const onScreen = useIsFocused();
  useFocusEffect(
    useCallback(() => {
      reading(row);
      return () => reading(undefined);
    }, [reading, row]),
  );
  useSnoozeSeen(route.params, onScreen);
  return (
    <ThreadScreen
      key={`${row.hostId}:${row.mode}:${row.threadId}`}
      focusMessage={route.params.focusMessage}
      focusDiff={route.params.focusDiff}
      focusDesign={route.params.focusDesign}
      focusTurnId={route.params.focusTurnId}
      focusVisualId={route.params.focusVisualId}
      focusNonce={route.params.focusNonce}
      decisionReview={
        review && step
          ? {
              waiting: step.pending,
              requestId: review.items[review.position]?.requestId,
              reviewId: review.items[review.position]?.reviewId,
              label: t`${review.position + 1} of ${review.items.length} · ${step.state}`,
              action: step.next
                ? step.pending
                  ? t("Skip")
                  : t("Next")
                : step.pending
                  ? t("Leave for later")
                  : t("Back to Overview"),
              onPress: () => {
                if (step.next)
                  navigation.replace("thread", { row: step.next.row, review: step.next.queue });
                else navigation.goBack();
              },
            }
          : undefined
      }
      onOpenAutomation={(automation) => navigation.push("automation", automation)}
      onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
      onOpenSideChat={(next) => navigation.push("thread", { row: next })}
      onOpenThread={(next) => {
        // From a Side Chat, the thread it is about is the screen under it.
        const { routes, index } = navigation.getState();
        const under = routes[index - 1];
        if (
          row.sideChat !== undefined &&
          under?.name === "thread" &&
          threadKey((under.params as MobileStackParams["thread"]).row) === threadKey(next)
        )
          navigation.goBack();
        else navigation.replace("thread", { row: next });
      }}
      onScreen={onScreen}
      selected={threadRowForScreen(row, listedRows)}
    />
  );
}

function SettingsRoute({
  navigation,
  route,
}: ScreenProps<"settings"> | ScreenProps<"settingsTopic">) {
  const focusRefreshKey = useFocusRefreshKey();
  return (
    <HostsScreen
      entryMode="manage"
      focusRefreshKey={focusRefreshKey}
      newDevicesRefreshKey={route.params.linkOpened ?? 0}
      notice={tShared(route.params.notice)}
      onAddComputer={() => navigation.push("pair", { entryMode: "add" })}
      onOpenPage={(page) => navigation.push("settingsTopic", { page })}
      page={route.params.page}
      onOpenCloneRepos={() => navigation.push("cloneRepos", {})}
      onOpenUsage={() => navigation.push("usage")}
      onPaired={() => navigation.popToTop()}
      {...connectWaysOut(navigation)}
    />
  );
}

function CloneRepositoriesRoute({ navigation, route }: ScreenProps<"cloneRepos">) {
  const { startCheckoutThreadFromProject } = useNewThread();
  return (
    <CloneRepositoriesScreen
      onOpenProject={startCheckoutThreadFromProject}
      initialHostId={route.params.hostId}
      onDone={() => navigation.goBack()}
    />
  );
}

function UsageRoute() {
  return <UsageScreen />;
}

function PairRoute({ navigation, route }: ScreenProps<"pair">) {
  return (
    <HostsScreen
      entryMode={route.params.entryMode}
      newDevicesRefreshKey={0}
      onOpenPage={(page) => navigation.push("settingsTopic", { page })}
      onPaired={() => navigation.popToTop()}
    />
  );
}

/** On the workbench the page takes the stage and its bar; a phone's stack gives it Back. */
function NewThreadRoute({ navigation }: ScreenProps<"newThread">) {
  const stage = useContext(PadStageContext);
  return (
    <NewThreadScreen
      stageBar={stage?.stageBar}
      onOpenIssue={(issue) => navigation.push("issue", issue)}
    />
  );
}

function TodosRoute() {
  const shell = useShell();
  return (
    <TodosScreen
      draft={shell.todoDraft}
      onDraftChange={shell.changeTodoDraft}
      onDraftSubmitted={shell.completeTodoDraft}
      onLinked={shell.recordTodoLink}
      onStart={shell.startTodo}
      unlinked={shell.unlinkedTodoStarts}
    />
  );
}

// On Android a scroll view can extend under the native tabs, so its content
// needs its own end padding.
const PLACE_SIDES: ReadonlyArray<Edge> = ["left", "right"];

function PlaceStack(props: { readonly place: Destination }) {
  const appearance = useAppearance();
  const { colors, increasedContrast, sheet, topTone } = useTheme();
  const stageBanner = useContext(StageBannerContext);
  const focused = useIsFocused();
  const hasPicture = hasActiveGroundPicture({
    picture: appearance.preferences.picture,
    customImageUri: appearance.preferences.customImageUri,
    increasedContrast,
  });
  const ground = hasPicture ? null : sheetGround(sheet);
  return (
    <ScreenCanvas
      customImageUri={appearance.preferences.customImageUri}
      effect={appearance.preferences.effect}
      picture={appearance.preferences.picture}
    >
      {focused ? stageBanner : null}
      <View style={styles.fill}>
        <Stack.Navigator
          initialRouteName={`${props.place}Root`}
          screenLayout={({ children, options, route }) => (
            <SafeAreaView edges={pageEdges(route.name, PLACE_SIDES)} style={[styles.fill, ground]}>
              <PageSceneryProvider
                behindBar={beginsBehindBar(options)}
                tabs={!screenHidesTabs(route.name)}
              >
                {children}
              </PageSceneryProvider>
            </SafeAreaView>
          )}
          screenOptions={{
            headerTintColor: Platform.OS === "android" ? colors.textPrimary : colors.accent,
            contentStyle: { backgroundColor: hasPicture ? "transparent" : topTone },
            // On Liquid Glass the bar has no fill: the system draws its items on glass
            // and fades what scrolls under them (the scroll edge effect), which the
            // page's colour hid. An unset colour is the theme's card, which the
            // system bar draws opaque, so the fill is cleared outright. The system
            // fades only a list it finds as the screen's first view, which each
            // screen's `ScreenBody` keeps it. Older systems and Android keep the
            // page's colour behind the bar unless a background picture is active.
            headerStyle: {
              backgroundColor: hasLiquidGlass() || hasPicture ? "transparent" : topTone,
            },
            ...(Platform.OS === "android" ? { headerTitleAlign: "left" as const } : {}),
            headerTitleStyle: { color: colors.textStrong, ...BAR_TITLE_FAMILY },
            headerLargeTitleStyle: { color: colors.textStrong },
            headerBackButtonDisplayMode: "minimal",
            headerShadowVisible: false,
          }}
        >
          {props.place === "settings" ? (
            <Stack.Screen
              component={SettingsRootRoute}
              initialParams={{}}
              name="settingsRoot"
              options={PLACE_OPTIONS}
            />
          ) : props.place === "threads" ? (
            <Stack.Screen component={ThreadsRoute} name="threadsRoot" options={PLACE_OPTIONS} />
          ) : props.place === "prs" ? (
            <Stack.Screen component={PullRequestsRoute} name="prsRoot" options={PLACE_OPTIONS} />
          ) : props.place === "activity" ? (
            <Stack.Screen component={ActivityRoute} name="activityRoot" options={PLACE_OPTIONS} />
          ) : props.place === "todos" ? (
            <Stack.Screen component={TodosRoute} name="todosRoot" options={PLACE_OPTIONS} />
          ) : props.place === "artifacts" ? (
            <Stack.Screen
              component={ArtifactsScreen}
              name="artifactsRoot"
              options={PLACE_OPTIONS}
            />
          ) : props.place === "automations" ? (
            <Stack.Screen
              component={AutomationsRoute}
              name="automationsRoot"
              options={PLACE_OPTIONS}
            />
          ) : (
            <Stack.Screen component={InboxRoute} name="inboxRoot" options={PLACE_OPTIONS} />
          )}
          <Stack.Screen component={ArchivedRoute} name="archived" />
          {props.place === "activity" ? null : (
            <Stack.Screen component={ActivityRoute} name="activity" />
          )}
          <Stack.Screen component={CountedRoute} name="counted" />
          <Stack.Screen component={PullRequestRoute} name="pullRequest" />
          <Stack.Screen component={IssueRoute} name="issue" />
          <Stack.Screen component={ThreadRoute} name="thread" />
          {props.place === "settings" ? null : (
            <Stack.Screen component={SettingsRoute} name="settings" options={ROOT_OPTIONS} />
          )}
          <Stack.Screen component={SettingsRoute} name="settingsTopic" options={ROOT_OPTIONS} />
          <Stack.Screen component={PairRoute} name="pair" />
          {props.place === "todos" ? null : <Stack.Screen component={TodosRoute} name="todos" />}
          <Stack.Screen component={ActivityRoute} name="overview" />
          {props.place === "artifacts" ? null : (
            <Stack.Screen component={ArtifactsScreen} name="artifacts" />
          )}
          {props.place === "automations" ? null : (
            <Stack.Screen component={AutomationsRoute} name="automations" />
          )}
          <Stack.Screen component={AutomationRoute} name="automation" />
          <Stack.Screen component={AutomationEditorRoute} name="automationEditor" />
          <Stack.Screen component={NewThreadRoute} name="newThread" />
          <Stack.Screen component={UsageRoute} name="usage" options={ROOT_OPTIONS} />
          <Stack.Screen component={CloneRepositoriesRoute} name="cloneRepos" />
        </Stack.Navigator>
      </View>
    </ScreenCanvas>
  );
}

/**
 * Opens pages in the Settings place itself. Asked to navigate to "settings",
 * another place takes the name for its own copy of that screen and drops what
 * was to open inside it.
 */
function openInSettings(
  navigation: { readonly dispatch: (action: ReturnType<typeof TabActions.jumpTo>) => void },
  routes: ReadonlyArray<{ readonly name: string; readonly params?: object }>,
): void {
  navigation.dispatch(TabActions.jumpTo("settings", { state: { routes: [...routes] } }));
}

// A system bar's title is drawn by the system, so on Android it is told the
// app's typeface as the app's own text is.
const BAR_TITLE_FAMILY = Platform.OS === "android" ? { fontFamily: fonts.androidSans } : {};
const ROOT_OPTIONS = {
  headerLargeTitleEnabled: Platform.OS === "ios",
  // Left to itself, iOS 27 draws a folded large title on a grey band with a line under it.
  scrollEdgeEffects: { top: "soft" },
} as const;
// On Liquid Glass a place's name is in the bar (ScreenHeader). Older systems
// keep the large title.
const PLACE_OPTIONS = hasLiquidGlass() ? {} : ROOT_OPTIONS;
const SettingsStack = () => <PlaceStack place="settings" />;
const ThreadsStack = () => <PlaceStack place="threads" />;
const PullRequestsStack = () => <PlaceStack place="prs" />;
const InboxStack = () => <PlaceStack place="inbox" />;
const ActivityStack = () => <PlaceStack place="activity" />;
const TodosStack = () => <PlaceStack place="todos" />;
const ArtifactsStack = () => <PlaceStack place="artifacts" />;
const AutomationsStack = () => <PlaceStack place="automations" />;
const STACKS: Readonly<Partial<Record<MobilePlaceId, () => JSX.Element>>> = {
  activity: ActivityStack,
  todos: TodosStack,
  artifacts: ArtifactsStack,
  automations: AutomationsStack,
  threads: ThreadsStack,
  settings: SettingsStack,
  prs: PullRequestsStack,
  inbox: InboxStack,
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  besideRow: { flex: 1, flexDirection: "row" },
  besideRule: { width: StyleSheet.hairlineWidth },
});

function SyncedThreadsProvider({ children }: { readonly children: ReactNode }) {
  return (
    <MobileThreadsProvider>
      <LiveStatusSyncBridge>{children}</LiveStatusSyncBridge>
    </MobileThreadsProvider>
  );
}

function LiveStatusSyncBridge({ children }: { readonly children: ReactNode }) {
  const views = usePairedThreadViews();
  const folders = usePairedThreadFolders();
  const { arrangement } = useShell();
  const { environment, health, hosts, hostsLoaded, registry, transportForHost } =
    useMobileSession();
  const { currentLists, keptListRead, projectName, rows } = useMobileThreads();
  useLiveStatusSync({
    currentLists,
    keptListRead,
    viewsByHost: views.byHost,
    collections: views.collections,
    // Widgets have the list's order for Folders: urgent threads first.
    arrangement: arrangement === "projects" ? "projects" : "status",
    enabled: environment.kind === "live",
    hosts,
    hostsLoaded,
    health,
    rows,
    widgetFocus: views.focus,
    projectName,
    transportForHost,
    permission: mobileNotificationPort,
    preferences: mobileLiveStatusPreferences(),
    registrations: mobilePushRegistrationBook(),
    registry,
  });
  return (
    <ThreadViewsContext.Provider value={views}>
      <ThreadFoldersContext.Provider value={folders}>{children}</ThreadFoldersContext.Provider>
    </ThreadViewsContext.Provider>
  );
}

function UsageWidgetSyncBridge() {
  const { environment, health, hosts, hostsLoaded, transportForHost } = useMobileSession();
  useUsageWidgetSync({
    enabled: environment.kind === "live",
    hosts,
    hostsLoaded,
    health,
    transportForHost,
    publisher: mobileUsageWidget(),
  });
  return null;
}

// PadControls already reserves the right safe area outside the stage.
// Applying it again here leaves a second cutout-width gap in landscape.
const STAGE_SIDES: ReadonlyArray<Edge> = [];

function PadStageStack() {
  const appearance = useAppearance();
  const { colors, increasedContrast, sheet, topTone } = useTheme();
  const hasPicture = hasActiveGroundPicture({
    picture: appearance.preferences.picture,
    customImageUri: appearance.preferences.customImageUri,
    increasedContrast,
  });
  const ground = hasPicture ? null : sheetGround(sheet);
  return (
    <PadStage.Navigator
      initialRouteName="stageRoot"
      screenLayout={({ children, options, route }) => (
        <SafeAreaView edges={pageEdges(route.name, STAGE_SIDES)} style={[styles.fill, ground]}>
          <PageSceneryProvider behindBar={beginsBehindBar(options)} tabs={false}>
            {children}
          </PageSceneryProvider>
        </SafeAreaView>
      )}
      screenOptions={{
        headerTintColor: Platform.OS === "android" ? colors.textPrimary : colors.accent,
        contentStyle: { backgroundColor: hasPicture ? "transparent" : topTone },
        // PlaceSplitHost paints one unbroken stageVeil across the entire stage
        // column including behind the native navigation bar, so the header
        // stays clear when a picture is active with zero top-edge seam.
        headerStyle: {
          backgroundColor: hasLiquidGlass() || hasPicture ? "transparent" : topTone,
        },
        ...(Platform.OS === "android" ? { headerTitleAlign: "left" as const } : {}),
        headerTitleStyle: { color: colors.textStrong, ...BAR_TITLE_FAMILY },
        headerLargeTitleStyle: { color: colors.textStrong },
        headerBackButtonDisplayMode: "minimal",
        headerShadowVisible: false,
      }}
    >
      <PadStage.Screen
        component={StageRootRoute}
        name="stageRoot"
        options={{ headerShown: false }}
      />
      <PadStage.Screen component={ArchivedRoute} name="archived" />
      <PadStage.Screen component={ActivityRoute} name="activity" />
      <PadStage.Screen component={CountedRoute} name="counted" />
      <PadStage.Screen component={PullRequestRoute} name="pullRequest" />
      <PadStage.Screen component={IssueRoute} name="issue" />
      <PadStage.Screen component={ThreadRoute} name="thread" />
      <PadStage.Screen component={SettingsRoute} name="settings" />
      <PadStage.Screen component={SettingsRoute} name="settingsTopic" />
      <PadStage.Screen component={PairRoute} name="pair" />
      <PadStage.Screen component={TodosRoute} name="todos" />
      <PadStage.Screen component={ActivityRoute} name="overview" />
      <PadStage.Screen component={ArtifactsScreen} name="artifacts" />
      <PadStage.Screen component={AutomationsRoute} name="automations" />
      <PadStage.Screen component={AutomationRoute} name="automation" />
      <PadStage.Screen component={AutomationEditorRoute} name="automationEditor" />
      <PadStage.Screen
        component={NewThreadRoute}
        name="newThread"
        options={{ headerShown: false }}
      />
      <PadStage.Screen component={UsageRoute} name="usage" />
      <PadStage.Screen component={CloneRepositoriesRoute} name="cloneRepos" />
    </PadStage.Navigator>
  );
}

function PadShell(props: {
  readonly width: number;
  readonly activePlace: MobilePlaceId;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly openThread: PadOpenThread | undefined;
  readonly besideThread: PadOpenThread | undefined;
  readonly onOpenBeside: (row: MobileInboxRow) => void;
  readonly onCloseBeside: () => void;
  readonly openPullRequest: MobilePullRequestRouteParams | undefined;
  readonly onOpenThread: OpenThread;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenTodos: () => void;
  readonly onOpenArtifacts: () => void;
  readonly onOpenAutomations: () => void;
  readonly onOpenActivity: (viewId?: string) => void;
  readonly onOpenArchived: () => void;
  readonly page: string | undefined;
  /** Nothing has been opened on the stage yet; see `useStageOpening`. */
  readonly opening: boolean;
  /** Something the person followed here is about to open. */
  readonly expecting: boolean;
  readonly onOpenFirst: (row: MobileInboxRow | undefined) => void;
  readonly stageBanner?: ReactNode | undefined;
}) {
  const shell = useShell();
  const { onOpenFirst } = props;
  useStageOpening({
    open:
      props.opening &&
      !props.expecting &&
      props.openThread === undefined &&
      props.page === undefined &&
      props.activePlace !== "prs",
    onThread: onOpenFirst,
    onOverview: () => onOpenFirst(undefined),
  });
  const openIssueKey = useIssueStage().openKey;
  const issuesListed = useIssuesPlace().list === "issues";
  const { openNewThread: openNewThreadPage, accessReason } = useNewThread();
  const { hosts } = useMobileSession();
  const insets = useSafeAreaInsets();
  const { fontScale, height } = useWindowDimensions();
  const newDisabled = accessReason !== undefined || hosts.length === 0;
  // Over the stage the sidebar starts closed: open, it covered the overview
  // the app opens on with a drawer nobody had asked for.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !sidebarOverlaysStage(props.width, controlsColumn(insets).width + insets.left),
  );
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);
  const inspectorFits = showsInspectorColumn(props.width);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorNode, setInspectorNode] = useState<ReactNode>(null);
  const [pageActions, setPageActions] = useState<StagePageActions | undefined>();
  const openGoTo = useOpenGoTo();
  const [soloThread, setSoloThread] = useState<string>();
  const mainKey = props.openThread === undefined ? undefined : threadKey(props.openThread.row);
  const conversation =
    props.page === undefined && props.activePlace !== "prs" ? mainKey : undefined;
  const conversationOnly = soloThread !== undefined && conversation === soloThread;
  useEffect(() => {
    if (soloThread !== conversation) setSoloThread(undefined);
  }, [conversation, soloThread]);

  const inspectorHost = useMemo<ThreadInspectorHost | undefined>(
    () =>
      !inspectorFits
        ? undefined
        : {
            open: inspectorOpen,
            setOpen: (open) => {
              if (open) setSoloThread(undefined);
              setInspectorOpen(open);
            },
            setContent: setInspectorNode,
          },
    [inspectorFits, inspectorOpen],
  );

  const showInspector =
    inspectorFits && inspectorOpen && props.openThread !== undefined && inspectorNode !== null;
  const inspectorWidth = showInspector ? inspectorColumnWidth(props.width) : 0;
  const controlsWidth = controlsColumn(insets, showInspector).width;
  // Too little room beside the sidebar (a narrow iPad window, a small
  // foldable's inner screen, the inspector open on an iPad upright): the
  // sidebar slides over the stage. Reserve insets.left explicitly so rotating
  // a foldable with its cutout on the left never crushes the sidebar column.
  const sidebar = useSidebarWidth(props.width, controlsWidth + inspectorWidth + insets.left);
  const sidebarOverlays = sidebar.overlays;
  const wasOverlaying = useRef(sidebarOverlays);
  // What the person had beside the stage, which comes back with the room:
  // turned upright and back, an iPad mini kept its sidebar hidden.
  const openBesideStage = useRef(true);
  const sidebarOpenNow = useRef(sidebarOpen);
  sidebarOpenNow.current = sidebarOpen;
  useEffect(() => {
    if (sidebarOverlays === wasOverlaying.current) return;
    wasOverlaying.current = sidebarOverlays;
    if (sidebarOverlays) {
      openBesideStage.current = sidebarOpenNow.current;
      setSidebarOpen(false);
    } else {
      setSidebarOpen(openBesideStage.current);
    }
  }, [sidebarOverlays]);
  const besideFits =
    !conversationOnly &&
    props.width -
      insets.left -
      (sidebarOpen && !sidebarOverlays ? sidebar.width : 0) -
      controlsWidth -
      inspectorWidth >=
      BESIDE_MIN_WIDTH;
  const { onOpenThread, onOpenPullRequest, onSelectPlace } = props;
  // A place chooses what the sidebar lists, so a hidden sidebar comes back
  // with its list: pressed while it was closed, Inbox changed nothing the
  // person could see. Home is the stage itself, which an overlaid sidebar
  // would cover.
  const selectPlace = useCallback(
    (place: MobilePlaceId) => {
      setSoloThread(undefined);
      if (place !== "home") setSidebarOpen(true);
      else if (sidebarOverlays) setSidebarOpen(false);
      onSelectPlace(place);
    },
    [onSelectPlace, sidebarOverlays],
  );
  const openActivity = useCallback(
    (viewId?: string) => {
      if (sidebarOverlays) setSidebarOpen(false);
      props.onOpenActivity(viewId);
    },
    [props.onOpenActivity, sidebarOverlays],
  );
  // New thread takes the stage, which an overlaid sidebar would cover.
  const openNewThread = useCallback(() => {
    if (sidebarOverlays) setSidebarOpen(false);
    openNewThreadPage();
  }, [openNewThreadPage, sidebarOverlays]);
  // An overlaid sidebar steps aside once a thread or pull request opens,
  // whatever opened it: the sidebar, New, a shared item or a link.
  const opened =
    props.page ??
    (props.activePlace === "prs"
      ? issuesListed
        ? openIssueKey === undefined
          ? undefined
          : `issue:${openIssueKey}`
        : props.openPullRequest === undefined
          ? undefined
          : `pull:${pullRequestRouteKey(props.openPullRequest)}`
      : props.openThread !== undefined
        ? `thread:${props.openThread.focusNonce}`
        : undefined);
  const lastOpened = useRef(opened);
  useEffect(() => {
    if (opened === lastOpened.current) return;
    lastOpened.current = opened;
    if (opened === undefined) return;
    // One the stage opened by itself leaves a sidebar the person is reading.
    const byItself = opened.startsWith("thread:") && props.openThread?.byItself === true;
    if (sidebarOverlays && !byItself) setSidebarOpen(false);
  }, [opened, props.openThread, sidebarOverlays]);

  const labelled = props.stageBanner !== undefined;
  const topInset = workbenchTopInset({
    insetsTop: insets.top,
    height,
    isIos: Platform.OS === "ios",
    labelTextScale: labelled ? fontScale : undefined,
  });
  const stageBar = useMemo<StageBarControls>(
    () => ({
      sidebarOpen: sidebarOpen && !conversationOnly,
      onExitConversation: conversationOnly ? () => setSoloThread(undefined) : undefined,
      onToggleSidebar: () => {
        setSoloThread(undefined);
        setSidebarOpen((open) => conversationOnly || !open);
      },
      // Under the demo's label the stage itself starts at the line.
      topInset: labelled ? 0 : topInset,
      inspectorInset: topInset,
      showPageActions: setPageActions,
    }),
    [conversationOnly, labelled, sidebarOpen, topInset],
  );
  const besideBar = useMemo<StageBarControls>(
    () => ({ ...stageBar, onCloseBeside: props.onCloseBeside }),
    [props.onCloseBeside, stageBar],
  );
  const besideThread = besideFits ? props.besideThread : undefined;
  const { onOpenBeside } = props;
  const openBeside = useMemo(
    () => (besideFits && mainKey !== undefined ? { open: onOpenBeside, mainKey } : undefined),
    [besideFits, mainKey, onOpenBeside],
  );
  const stageState = useMemo<PadStageState>(
    () => ({
      activePlace: props.activePlace,
      openThread: props.openThread,
      opening: props.opening,
      besideThread,
      besideBar,
      openPullRequest: props.openPullRequest,
      onSelectPlace: selectPlace,
      onOpenThread,
      onOpenPullRequest,
      inspectorHost,
      stageBar,
      newDisabled,
      onNewThread: openNewThread,
    }),
    [
      besideBar,
      besideThread,
      inspectorHost,
      newDisabled,
      onOpenPullRequest,
      onOpenThread,
      openNewThread,
      props.activePlace,
      props.openPullRequest,
      props.openThread,
      props.opening,
      selectPlace,
      stageBar,
    ],
  );

  return (
    <KeyboardShortcutsProvider
      onNewThread={() => {
        if (!newDisabled) openNewThread();
      }}
      onQuickOpen={openGoTo}
      onSearch={() => {
        setSoloThread(undefined);
        setSidebarOpen(true);
        if (props.activePlace === "home") selectPlace("threads");
        setSearchFocusNonce((count) => count + 1);
      }}
      onSelectPlace={selectPlace}
    >
      <OpenBesideContext.Provider value={openBeside}>
        <PadShellInner
          activePlace={props.activePlace}
          arrangement={shell.arrangement}
          inspector={showInspector ? inspectorNode : <View style={styles.fill} />}
          role={shell.role}
          newDisabled={newDisabled}
          onDismissSidebar={() => setSidebarOpen(false)}
          onNewThread={openNewThread}
          onOpenPullRequest={onOpenPullRequest}
          onOpenSettings={props.onOpenSettings}
          onOpenThread={onOpenThread}
          onOpenTodos={props.onOpenTodos}
          onOpenArtifacts={props.onOpenArtifacts}
          onOpenAutomations={props.onOpenAutomations}
          onOpenActivity={openActivity}
          onOpenArchived={props.onOpenArchived}
          onQuickOpen={openGoTo}
          onSelectArrangement={shell.setArrangement}
          onSelectRole={shell.setRole}
          onSelectPlace={selectPlace}
          pageActions={pageActions}
          searchFocusNonce={searchFocusNonce}
          selectedPullRequestKey={
            props.openPullRequest === undefined
              ? undefined
              : pullRequestRouteKey(props.openPullRequest)
          }
          selectedThreadKey={
            props.openThread === undefined ? undefined : threadKey(props.openThread.row)
          }
          page={props.page}
          conversationOnly={conversationOnly}
          controlsBeside={showInspector || conversationOnly ? 0 : controlsWidth}
          onConversationOnly={
            conversation === undefined ? undefined : () => setSoloThread(conversation)
          }
          showInspector={showInspector && !conversationOnly}
          sidebarOpen={stageBar.sidebarOpen}
          sidebar={sidebar}
          stageBanner={props.stageBanner}
          stageState={stageState}
          topInset={topInset}
          width={props.width}
        />
      </OpenBesideContext.Provider>
      <GoToAnything
        onClearRole={() => shell.setRole("all")}
        onNewThread={newDisabled ? undefined : openNewThread}
        onOpenActivity={openActivity}
        onOpenSettings={props.onOpenSettings}
        onOpenPullRequest={onOpenPullRequest}
        onOpenThread={onOpenThread}
        onOpenTodos={props.onOpenTodos}
        onOpenArtifacts={props.onOpenArtifacts}
        onOpenAutomations={props.onOpenAutomations}
        onSelectPlace={selectPlace}
        sidebar={{ open: stageBar.sidebarOpen, toggle: stageBar.onToggleSidebar }}
      />
    </KeyboardShortcutsProvider>
  );
}

function PadShellInner(props: {
  readonly width: number;
  readonly topInset: number;
  readonly activePlace: MobilePlaceId;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly page: string | undefined;
  readonly conversationOnly: boolean;
  readonly onConversationOnly: (() => void) | undefined;
  /** What the controls take right beside the stage. */
  readonly controlsBeside: number;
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
  readonly onOpenTodos: () => void;
  readonly onOpenArtifacts: () => void;
  readonly onOpenAutomations: () => void;
  readonly onOpenActivity: (viewId?: string) => void;
  readonly onOpenArchived: () => void;
  readonly onQuickOpen: (initial?: string) => void;
  readonly onNewThread: () => void;
  readonly newDisabled: boolean;
  readonly pageActions: StagePageActions | undefined;
  readonly sidebar: SidebarWidth;
  readonly onDismissSidebar: () => void;
  readonly searchFocusNonce: number;
  readonly inspector: ReactNode;
  readonly showInspector: boolean;
  readonly stageBanner?: ReactNode | undefined;
  readonly stageState: PadStageState;
}) {
  const dispatchShortcut = useKeyboardShortcutDispatch();
  return (
    <NativeKeyboardScope onShortcut={dispatchShortcut} shortcutsEnabled style={styles.fill}>
      <OnWorkbenchStage.Provider value>
        <PadStageContext.Provider value={props.stageState}>
          <StageTopProvider>
            <StageSceneryProvider beside={props.controlsBeside}>
              <PadWorkbench
                activePlace={props.activePlace}
                arrangement={props.arrangement}
                inspector={props.inspector}
                role={props.role}
                newDisabled={props.newDisabled}
                onDismissSidebar={props.onDismissSidebar}
                onNewThread={props.onNewThread}
                onQuickOpen={props.onQuickOpen}
                onOpenPullRequest={props.onOpenPullRequest}
                onOpenSettings={props.onOpenSettings}
                onOpenThread={props.onOpenThread}
                onOpenTodos={props.onOpenTodos}
                onOpenArtifacts={props.onOpenArtifacts}
                onOpenAutomations={props.onOpenAutomations}
                onOpenActivity={props.onOpenActivity}
                onOpenArchived={props.onOpenArchived}
                onSelectArrangement={props.onSelectArrangement}
                onSelectRole={props.onSelectRole}
                onSelectPlace={props.onSelectPlace}
                pageActions={props.pageActions}
                searchFocusNonce={props.searchFocusNonce}
                selectedPullRequestKey={props.selectedPullRequestKey}
                selectedThreadKey={props.selectedThreadKey}
                page={props.page}
                conversationOnly={props.conversationOnly}
                onConversationOnly={props.onConversationOnly}
                showInspector={props.showInspector}
                sidebarOpen={props.sidebarOpen}
                sidebar={props.sidebar}
                stage={
                  <View style={styles.fill}>
                    <StageTopTone />
                    {props.stageBanner === undefined ? null : (
                      // The label hangs into the room over the head line's buttons.
                      <View style={{ height: props.topInset, zIndex: 1 }}>{props.stageBanner}</View>
                    )}
                    <View style={styles.fill}>
                      <PadStageStack />
                    </View>
                  </View>
                }
                topInset={props.topInset}
                width={props.width}
              />
            </StageSceneryProvider>
          </StageTopProvider>
        </PadStageContext.Provider>
      </OnWorkbenchStage.Provider>
    </NativeKeyboardScope>
  );
}

function PlacesShell({
  navigation,
}: {
  readonly navigation: NavigationContainerRef<ParamListBase>;
}) {
  const shell = useShell();
  const openGoTo = useOpenGoTo();
  const searchRequests = useRef(0);
  const selectRoot = (place: MobilePlaceId) =>
    navigation.navigate(place, { screen: `${place}Root`, pop: true });
  const { openNewThread, accessReason } = useNewThread();
  const { hosts } = useMobileSession();
  const newDisabled = accessReason !== undefined || hosts.length === 0;
  return (
    <KeyboardShortcutsProvider
      onNewThread={() => {
        if (!newDisabled) openNewThread();
      }}
      onQuickOpen={openGoTo}
      onSearch={() => {
        searchRequests.current += 1;
        navigation.navigate("threads", {
          screen: "threadsRoot",
          pop: true,
          params: { focusSearch: searchRequests.current },
        });
      }}
      onSelectPlace={(place) =>
        place === "home"
          ? navigation.navigate("threads", {
              screen: "activity",
              initial: false,
              params: { viewId: undefined },
            })
          : navigation.navigate(place)
      }
    >
      <PlacesShellInner newDisabled={newDisabled} onNew={openNewThread} />
      <GoToAnything
        onClearRole={() => shell.setRole("all")}
        onNewThread={newDisabled ? undefined : openNewThread}
        onOpenActivity={(viewId) =>
          navigation.navigate("threads", { screen: "activity", initial: false, params: { viewId } })
        }
        onOpenSettings={() => selectRoot("settings")}
        onOpenPullRequest={(params) =>
          navigation.navigate("prs", { screen: "pullRequest", initial: false, params })
        }
        onOpenThread={(row, focusTurnId, focusVisualId) =>
          navigation.navigate("threads", {
            screen: "thread",
            initial: false,
            params: { row, focusTurnId, focusVisualId, focusNonce: ++searchRequests.current },
          })
        }
        onOpenTodos={() => navigation.navigate("threads", { screen: "todos", initial: false })}
        onOpenArtifacts={() =>
          navigation.navigate("threads", { screen: "artifacts", initial: false })
        }
        onOpenAutomations={() =>
          navigation.navigate("threads", { screen: "automations", initial: false })
        }
        onSelectPlace={selectRoot}
      />
    </KeyboardShortcutsProvider>
  );
}

function PlacesShellInner(props: { readonly newDisabled: boolean; readonly onNew: () => void }) {
  const dispatchShortcut = useKeyboardShortcutDispatch();
  return (
    <NativeKeyboardScope onShortcut={dispatchShortcut} shortcutsEnabled style={styles.fill}>
      <Places.Navigator
        backBehavior="firstRoute"
        newDisabled={props.newDisabled}
        onNew={props.onNew}
      >
        {shippedMobilePlaces().map((place) => {
          const stack = STACKS[place.id];
          return stack === undefined ? null : (
            <Places.Screen component={stack} key={place.id} name={place.id} />
          );
        })}
      </Places.Navigator>
    </NativeKeyboardScope>
  );
}

function LinkNotice(props: {
  readonly text: string;
  readonly onDismiss: () => void;
  readonly dismissLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        backgroundColor: colors.surfaceElevated,
      }}
      testID="mobile-link-notice"
    >
      <Text style={{ flex: 1, color: colors.textPrimary, fontSize: typography.detail.fontSize }}>
        {props.text}
      </Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={10}
        onPress={props.onDismiss}
        testID="mobile-link-notice-dismiss"
      >
        <Text style={{ color: colors.accent, fontSize: typography.detail.fontSize }}>
          {props.dismissLabel ?? "OK"}
        </Text>
      </Pressable>
    </View>
  );
}

function StagingNoticeBanner(props: { readonly isMock: boolean }) {
  const { stagingNotice, dismissStagingNotice } = useMobileShare();
  if (stagingNotice === undefined) return null;
  return (
    <SafeAreaView edges={props.isMock ? [] : ["top"]}>
      <LinkNotice onDismiss={dismissStagingNotice} text={tShared(stagingNotice)} />
    </SafeAreaView>
  );
}

export function RootNavigator(props: RootNavigatorProps) {
  const { hosts, hostsLoaded, hostsError } = useMobileSession();
  const [saved] = useState(() => props.unlockLocation?.current);
  // Decide once the pairings are known, before a quick action can be consumed.
  if (saved && !hostsLoaded) return <ActivityIndicator style={styles.fill} />;
  const incoming =
    props.pendingDeepLinkRow ??
    props.pendingComputersLink ??
    props.pendingQuickAction ??
    props.pendingPromptLink ??
    props.pendingShareSignal;
  const resume = resumeAfterUnlock(saved, hosts, incoming !== undefined, hostsError !== undefined);
  return (
    <GoToAnythingProvider>
      <MobileNavigator {...props} initialStack={resume?.stack} resumeNotice={resume?.notice} />
    </GoToAnythingProvider>
  );
}

function MobileNavigator(
  props: RootNavigatorProps & {
    readonly initialStack: PhoneStack | undefined;
    readonly resumeNotice: string | undefined;
  },
) {
  const openProjects = useOpenGoTo("projects");
  const { backgroundActive, colors, scheme, topTone } = useTheme();
  const { width } = useWindowDimensions();
  const wide = showsColumns(width);
  const [navigation] = useState(() => createNavigationContainerRef<ParamListBase>());
  // Which layout's container has finished mounting: the containers are keyed by
  // layout, and a reset kept in a parent effect ran after the remounted
  // container's own ready call, which left every link waiting for good.
  const [readyLayout, setReadyLayout] = useState<"pad" | "phone" | undefined>();
  const ready = readyLayout === (wide ? "pad" : "phone");
  const [initial] = useState(() => {
    const stack = props.initialStack;
    if (!stack) return undefined;
    if (wide) return { pad: padFromPhone(stack) };
    return {
      phone: {
        place: placeFor(stack.place),
        routes: [{ name: `${stack.place}Root`, params: stack.rootParams }, ...stack.pages],
      },
    };
  });
  const [padPlace, setPadPlace] = useState<MobilePlaceId>(initial?.pad?.place ?? "threads");
  const [padThread, setPadThread] = useState<PadOpenThread | undefined>(
    () => initial?.pad?.thread && { ...initial.pad.thread, focusNonce: 0 },
  );
  const [padPullRequest, setPadPullRequest] = useState<MobilePullRequestRouteParams | undefined>(
    initial?.pad?.pullRequest,
  );
  const [padIssue, setPadIssue] = useState<MobileIssueRouteParams | undefined>(initial?.pad?.issue);
  useLayoutEffect(() => {
    if (initial?.pad?.issue !== undefined) issuesPlace.show("issues");
    if (initial?.pad?.pullRequest !== undefined) issuesPlace.show("pulls");
  }, [initial]);
  const [padPage, setPadPage] = useState<string>();
  // After an unlock the stage is what it was, an overview the person chose included.
  const [padOpening, setPadOpening] = useState(
    initial?.pad === undefined && props.resumeNotice === undefined,
  );
  // Kept across a fold, until a thread is opened on either side of it.
  const overviewChosen = useRef(
    props.initialStack?.place === "threads" && props.initialStack.pages.length === 0,
  );
  const phoneTabs = useAppearance().preferences.navigation?.phone;
  const [padBeside, setPadBeside] = useState<PadOpenThread | undefined>();
  const padThreadNonce = useRef(0);
  const popStageToRoot = useCallback(() => {
    if (navigation.isReady() && navigation.canGoBack()) {
      navigation.dispatch(StackActions.popToTop());
    }
  }, [navigation]);
  const selectPadPlace = useCallback(
    (place: MobilePlaceId) => {
      popStageToRoot();
      if (place === "home") {
        // On the workbench Home is the stage with no thread open.
        overviewChosen.current = true;
        setPadOpening(false);
        setPadThread(undefined);
        setPadBeside(undefined);
        setPadPlace("threads");
        return;
      }
      setPadPlace(place);
    },
    [popStageToRoot],
  );
  const openPadThread = useCallback(
    (
      row: MobileInboxRow,
      focusTurnId?: string,
      focusVisualId?: string,
      focusDiff?: MobileStackParams["thread"]["focusDiff"],
      focusMessage?: MobileStackParams["thread"]["focusMessage"],
      focusDesign?: MobileStackParams["thread"]["focusDesign"],
    ) => {
      padThreadNonce.current += 1;
      overviewChosen.current = false;
      setPadOpening(false);
      // The thread beside, opened again, moves over to be the main one.
      setPadBeside((beside) =>
        beside !== undefined && threadKey(beside.row) === threadKey(row) ? undefined : beside,
      );
      setPadThread({
        row,
        focusTurnId,
        focusVisualId,
        focusDiff,
        focusMessage,
        focusDesign,
        focusNonce: padThreadNonce.current,
      });
      setPadPlace((current) => (current === "inbox" ? "inbox" : "threads"));
      popStageToRoot();
    },
    [popStageToRoot],
  );
  // Under a page the person has opened meanwhile, so it pops nothing, and
  // never in place of a thread they chose.
  const openPadFirst = useCallback((row: MobileInboxRow | undefined) => {
    setPadOpening(false);
    if (row === undefined) return;
    padThreadNonce.current += 1;
    const focusNonce = padThreadNonce.current;
    setPadThread((open) => open ?? { row, focusNonce, byItself: true });
  }, []);
  const openPadBeside = useCallback(
    (row: MobileInboxRow) => {
      if (padThread !== undefined && threadKey(padThread.row) === threadKey(row)) return;
      padThreadNonce.current += 1;
      setPadBeside({ row, focusNonce: padThreadNonce.current });
      popStageToRoot();
    },
    [padThread, popStageToRoot],
  );
  const closePadBeside = useCallback(() => setPadBeside(undefined), []);
  const openPadPullRequest = useCallback(
    (pullRequest: MobilePullRequestRouteParams) => {
      issuesPlace.show("pulls");
      setPadPullRequest(pullRequest);
      setPadPlace("prs");
      popStageToRoot();
    },
    [popStageToRoot],
  );
  const openPadIssue = useCallback(
    (issue: MobileIssueRouteParams) => {
      issuesPlace.show("issues");
      setPadIssue(issue);
      setPadPlace("prs");
      popStageToRoot();
    },
    [popStageToRoot],
  );
  const openPadSubpage = useCallback(
    (
      name:
        | "settings"
        | "settingsTopic"
        | "todos"
        | "artifacts"
        | "automations"
        | "activity"
        | "archived"
        | "pair"
        | "newThread"
        | "usage",
      params?: Record<string, unknown>,
    ) => {
      if (!navigation.isReady()) return;
      if (navigation.canGoBack()) navigation.dispatch(StackActions.popToTop());
      navigation.dispatch(StackActions.push(name, params));
    },
    [navigation],
  );
  // Folding or opening a foldable, or resizing an iPad window across 640pt,
  // swaps the phone's navigation for the workbench's or back. Each side's open
  // pages are read as they change, since a side's container is gone by the time
  // the window has crossed, and the other side opens on them once it is ready.
  const previousWide = useRef(wide);
  const phoneStack = useRef<PhoneStack | undefined>(undefined);
  const padPages = useRef<ReadonlyArray<CarriedPage>>([]);
  const pendingPhone = useRef<ReturnType<typeof phoneFromPad> | undefined>(initial?.phone);
  const pendingPadPages = useRef<ReadonlyArray<CarriedPage>>(initial?.pad?.pages ?? []);
  const phoneLayout = useCallback(
    () =>
      phoneFromPad(
        {
          place: padPlace === "inbox" ? "inbox" : padPlace === "prs" ? "prs" : "threads",
          thread: padThread,
          ...visibleReview(issuesPlace.read().list, padPullRequest, padIssue),
          pages: padPages.current,
        },
        phoneTabs,
      ),
    [padIssue, padPlace, padPullRequest, padThread, phoneTabs],
  );
  useEffect(() => {
    if (previousWide.current === wide) return;
    const wasWide = previousWide.current;
    previousWide.current = wide;
    if (wasWide && !wide) {
      const phone = phoneLayout();
      padPages.current = [];
      setPadPage(undefined);
      if (phone.routes.length > 1 || phone.place !== "threads") pendingPhone.current = phone;
    }
    const carried = phoneStack.current;
    if (!wasWide && wide && carried !== undefined) {
      phoneStack.current = undefined;
      const pad = padFromPhone(carried);
      if (pad.thread !== undefined) {
        const carriedRow = pad.thread.row;
        padThreadNonce.current += 1;
        setPadBeside((beside) =>
          beside !== undefined && threadKey(beside.row) === threadKey(carriedRow)
            ? undefined
            : beside,
        );
        setPadThread({
          row: carriedRow,
          focusTurnId: pad.thread.focusTurnId,
          focusVisualId: pad.thread.focusVisualId,
          focusDesign: pad.thread.focusDesign,
          focusDiff: pad.thread.focusDiff,
          focusMessage: pad.thread.focusMessage,
          focusNonce: padThreadNonce.current,
        });
      } else {
        setPadThread(undefined);
        setPadBeside(undefined);
        setPadOpening(!overviewChosen.current);
      }
      if (pad.pullRequest !== undefined) issuesPlace.show("pulls");
      if (pad.issue !== undefined) issuesPlace.show("issues");
      if (pad.place === "prs") {
        if (issuesPlace.read().list === "pulls") setPadPullRequest(pad.pullRequest);
        else setPadIssue(pad.issue);
      }
      setPadPlace(pad.place);
      pendingPadPages.current = pad.pages;
    }
  }, [phoneLayout, wide]);
  useEffect(() => {
    if (!ready) return;
    if (!wide && pendingPhone.current !== undefined) {
      const { place, routes } = pendingPhone.current;
      pendingPhone.current = undefined;
      // A stack may also have a page named Activity, To-dos or Settings.
      // Address the tab router so a folded page opens with its tab selected.
      navigation.dispatch(TabActions.jumpTo(place, { state: { routes: [...routes] } }));
    }
    if (wide && pendingPadPages.current.length > 0) {
      const pages = pendingPadPages.current;
      pendingPadPages.current = [];
      for (const page of pages) navigation.dispatch(StackActions.push(page.name, page.params));
    }
  }, [navigation, ready, wide]);
  const openNewThreadPage = useCallback(() => {
    if (!navigation.isReady()) return;
    // New pressed on the page itself: the page and its draft are already there.
    if (navigation.getCurrentRoute()?.name === "newThread") return;
    if (wide) openPadSubpage("newThread");
    else navigation.dispatch(StackActions.push("newThread"));
  }, [navigation, openPadSubpage, wide]);
  const [snoozeTarget, setSnoozeTarget] = useState<MobileInboxRow>();
  const [linkNotice, setLinkNotice] = useState(props.resumeNotice);
  const linksOpened = useRef(0);
  const {
    preferences: { threadArrangement: arrangement },
    setThreadArrangement: setArrangement,
  } = useAppearance();
  const [role, setRole] = useState<ThreadRoleFilter>("all");
  // A Start pressed on To-dos, waiting for the New thread page to take it.
  const [todoStart, setTodoStart] = useState<Todo | undefined>();
  const [quickActionNewThreadKey, setQuickActionNewThreadKey] = useState(0);
  const [promptLinkStart, setPromptLinkStart] = useState<MobilePromptLinkTarget | undefined>();
  const [todoDraft, setTodoDraft] = useState<MobileTodoQuickAddDraft>(() => ({
    id: globalThis.crypto.randomUUID(),
    text: "",
  }));
  // Threads a Start made that the list did not take, by to-do id. They stay on
  // the phone until the person links them again; the threads are unaffected.
  const [unlinkedTodoStarts, setUnlinkedTodoStarts] = useState<
    ReadonlyMap<string, MobileStartedThread>
  >(new Map());
  const recordTodoLink = useCallback(
    (todoId: string, thread: MobileStartedThread, linked: boolean) =>
      setUnlinkedTodoStarts((current) => {
        const next = new Map(current);
        if (linked) next.delete(todoId);
        else next.set(todoId, thread);
        return next;
      }),
    [],
  );
  const {
    environment,
    inboxHostFilter,
    hosts,
    hostsLoaded,
    hostsError,
    health,
    transport,
    transports,
    connect,
  } = useMobileSession();
  // The vault unmounts the navigator and disconnects even on a short app switch.
  // Read the last committed layout before the navigation container is removed.
  const rememberOnLock = useEffectEvent(() => {
    if (!props.unlockLocation) return;
    let stack = phoneStack.current;
    if (wide) {
      const { place, routes } = phoneLayout();
      stack = { place, rootParams: routes[0]?.params, pages: routes.slice(1) };
    }
    props.unlockLocation.current = rememberLocation(stack, hosts, overviewChosen.current);
  });
  useLayoutEffect(() => () => rememberOnLock(), []);
  useEffect(awaitReadingClaim, []);
  const previousTodoHostId = useRef(transport?.hostId);
  const previousTodoHostIdValue = previousTodoHostId.current;
  const todoHostId =
    inboxHostFilter === "all"
      ? (transport?.hostId ??
        (previousTodoHostIdValue !== undefined &&
        hosts.some((host) => String(host.hostId) === previousTodoHostIdValue)
          ? previousTodoHostIdValue
          : undefined))
      : inboxHostFilter;
  const currentTodoHostId = useRef(todoHostId);
  currentTodoHostId.current = todoHostId;
  useEffect(() => {
    if (previousTodoHostId.current !== todoHostId) {
      previousTodoHostId.current = todoHostId;
      setTodoDraft((draft) =>
        mobileTodoDraftAfterHostChange(draft, globalThis.crypto.randomUUID()),
      );
    }
  }, [todoHostId]);
  const changeTodoDraft = useCallback((text: string) => {
    setTodoDraft((draft) =>
      draft.text === text ? draft : { id: globalThis.crypto.randomUUID(), text },
    );
  }, []);
  const completeTodoDraft = useCallback(
    (draftId: string, submittedText: string, hostId: string | undefined) => {
      setTodoDraft((draft) => {
        if (currentTodoHostId.current !== hostId || draft.id !== draftId) {
          return draft;
        }
        return {
          id: globalThis.crypto.randomUUID(),
          text: draft.text === submittedText ? "" : draft.text,
        };
      });
    },
    [],
  );
  const {
    pendingDeepLinkRow,
    pendingComputersLink,
    pendingQuickAction,
    pendingPromptLink,
    onDeepLinkConsumed,
  } = props;
  useEffect(() => {
    // On a cold open the paired list is still being read; deciding now would
    // call every computer unpaired.
    if (pendingDeepLinkRow === undefined || !hostsLoaded || !ready) return;
    const refusal = deepLinkRefusal(
      pendingDeepLinkRow,
      hosts.map((host) => host.hostId),
      hostsError !== undefined,
    );
    // A refused link leaves the person where they were, with the reason.
    setLinkNotice(refusal);
    if (refusal) setPadOpening(false);
    setSnoozeTarget(undefined);
    if (refusal === undefined) {
      const { entryFocus, ...row } = pendingDeepLinkRow;
      if (entryFocus !== undefined && entryFocus !== "snooze")
        threadEntryFocus.note(row, entryFocus);
      if (entryFocus === "snooze") {
        // Opening the picker must not mark the conversation as read, so the
        // stage behind it opens on nothing either.
        setPadOpening(false);
        setSnoozeTarget(row);
      } else if (wide) {
        openPadThread(row);
      } else {
        // Under its own list, so Back leads there from wherever the link came.
        navigation.navigate("threads", {
          state: {
            routes: [{ name: "threadsRoot" }, { name: "thread", params: { row } }],
          },
        });
      }
    }
    onDeepLinkConsumed?.();
  }, [
    hosts,
    hostsError,
    hostsLoaded,
    navigation,
    onDeepLinkConsumed,
    openPadThread,
    pendingDeepLinkRow,
    ready,
    wide,
  ]);

  useEffect(() => {
    // As for a thread link, the paired list must be read before a computer
    // can be called unpaired.
    if (pendingComputersLink === undefined || !hostsLoaded || !ready) return;
    const opening = computersLinkOpening(
      pendingComputersLink,
      hosts.map((host) => host.hostId),
      hostsError !== undefined,
    );
    linksOpened.current += 1;
    if (wide) {
      openPadSubpage("settings", { notice: opening.notice, linkOpened: linksOpened.current });
    } else {
      // Over the thread list, so Back leads there. The page is named in full:
      // "settings" alone is also a place, which would drop the notice.
      navigation.navigate("threads", {
        screen: "settings",
        params: { notice: opening.notice, linkOpened: linksOpened.current },
        initial: false,
      });
    }
    onDeepLinkConsumed?.();
  }, [
    hosts,
    hostsError,
    hostsLoaded,
    navigation,
    onDeepLinkConsumed,
    openPadSubpage,
    pendingComputersLink,
    ready,
    wide,
  ]);

  // Opens where the person was headed before every screen closed: the way in
  // they chose on the first screen, before the app was unlocked, or a sign-in
  // the app locked over while they read the code in their mail or went to
  // accept the phone on a computer.
  const takeWelcomeChoice = useWelcomeChoice();
  const wayInOpened = useRef(false);
  // A return after the lock may already show it.
  const onWayIn =
    props.initialStack?.pages.some(
      ({ params }) => (params as MobileStackParams["settings"])?.page?.kind === "connect",
    ) === true;
  const linked =
    pendingDeepLinkRow !== undefined ||
    pendingComputersLink !== undefined ||
    pendingQuickAction !== undefined ||
    pendingPromptLink !== undefined;
  useEffect(() => {
    if (!ready || !hostsLoaded || wayInOpened.current) return;
    wayInOpened.current = true;
    const open = (name: "settingsTopic" | "pair", params: Record<string, unknown>) => {
      if (!navigation.isReady()) return;
      if (wide) openPadSubpage(name, params);
      else navigation.dispatch(StackActions.push(name, params));
    };
    const chosen = takeWelcomeChoice();
    if (linked) return;
    if (chosen === "pair") {
      open("pair", { entryMode: "scan" });
      return;
    }
    if (connect === undefined || onWayIn) return;
    if (chosen === "connect") {
      open("settingsTopic", { page: { kind: "connect" } });
      return;
    }
    void connect
      .status()
      .then(({ signIn, signedIn }) => {
        // Signed in and not in yet, whatever it waits for: a phone with no
        // computer has nothing else to show, and that page says what is left.
        const standing = signedIn?.standing.kind;
        const unfinished =
          hosts.length === 0 &&
          signedIn !== undefined &&
          (signedIn.ended || (standing !== "in" && standing !== "service-older"));
        if (signIn !== undefined || unfinished) {
          open("settingsTopic", { page: { kind: "connect" } });
        }
      })
      .catch(() => undefined);
  }, [
    connect,
    hosts,
    hostsLoaded,
    linked,
    navigation,
    onWayIn,
    openPadSubpage,
    ready,
    takeWelcomeChoice,
    wide,
  ]);

  useEffect(() => {
    if (pendingQuickAction === undefined || !ready) return;
    setSnoozeTarget(undefined);
    if (pendingQuickAction === "inbox") {
      if (wide) selectPadPlace("inbox");
      else navigation.navigate("inbox");
    } else if (pendingQuickAction === "threads") {
      // The background of the activity widget: the list its rows come from.
      if (wide) selectPadPlace("threads");
      else navigation.navigate("threads", { screen: "threadsRoot" });
    } else if (pendingQuickAction === "notifications") {
      // The activity widget with names hidden: where they are turned on.
      const params = { page: { kind: "notifications" as const } };
      if (wide) openPadSubpage("settingsTopic", params);
      else
        openInSettings(navigation, [{ name: "settingsRoot" }, { name: "settingsTopic", params }]);
    } else if (typeof pendingQuickAction === "object") {
      if (wide) openPadSubpage("activity", pendingQuickAction);
      else
        navigation.navigate("threads", {
          screen: "activity",
          params: pendingQuickAction,
          initial: false,
        });
    } else if (pendingQuickAction === "projects") {
      openProjects();
    } else if (pendingQuickAction === "activity") {
      if (wide) openPadSubpage("activity");
      else navigation.navigate("threads", { screen: "activity", initial: false });
    } else if (pendingQuickAction === "new-thread") {
      setQuickActionNewThreadKey((count) => count + 1);
    } else if (pendingQuickAction === "usage") {
      // The usage widget's tap: Settings' Usage page, as Settings opens it.
      if (wide) openPadSubpage("usage");
      else openInSettings(navigation, [{ name: "settingsRoot" }, { name: "usage" }]);
    }
    onDeepLinkConsumed?.();
  }, [
    navigation,
    onDeepLinkConsumed,
    openPadSubpage,
    openProjects,
    pendingQuickAction,
    ready,
    selectPadPlace,
    wide,
  ]);

  useEffect(() => {
    if (pendingPromptLink === undefined || !ready) return;
    setPromptLinkStart(pendingPromptLink);
    onDeepLinkConsumed?.();
  }, [onDeepLinkConsumed, pendingPromptLink, ready]);

  const shell = useMemo<Shell>(
    () => ({
      arrangement,
      setArrangement,
      role,
      setRole,
      todoDraft,
      changeTodoDraft,
      completeTodoDraft,
      recordTodoLink,
      startTodo: setTodoStart,
      unlinkedTodoStarts,
    }),
    [
      arrangement,
      setArrangement,
      changeTodoDraft,
      completeTodoDraft,
      role,
      recordTodoLink,
      todoDraft,
      unlinkedTodoStarts,
    ],
  );
  const theme = useMemo(() => {
    const base = scheme === "dark" ? DarkTheme : DefaultTheme;
    // With an active background picture, one outer ScreenCanvas sits behind
    // PadWorkbench (wide) or PlaceStack (narrow); keep the native stack
    // container clear so the unbroken background shines from y = 0 through the
    // header and content without a slab or top seam.
    const transparentGround = backgroundActive;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: transparentGround ? "transparent" : topTone,
        // The bar is the page's own colour, so nothing shows through a title.
        card: transparentGround ? "transparent" : topTone,
        text: colors.textPrimary,
      },
    };
  }, [backgroundActive, colors, scheme, topTone]);

  return (
    <View style={styles.fill} testID="octant-mobile-shell">
      {linkNotice === undefined ? null : (
        <SafeAreaView edges={environment.kind === "mock" ? [] : ["top"]}>
          <LinkNotice onDismiss={() => setLinkNotice(undefined)} text={tShared(linkNotice)} />
        </SafeAreaView>
      )}
      {ready &&
        hostsLoaded &&
        !hostsError &&
        environment.kind === "live" &&
        transports.map((connection) => {
          const computer = hosts.find((host) => host.hostId === connection.hostId);
          if (
            !computer ||
            !health.some((item) => item.hostId === connection.hostId && item.kind === "ready")
          )
            return null;
          return (
            <PhoneContinuationNotice
              key={connection.hostId}
              transport={connection}
              computer={computer.label}
              hostKeyFingerprint={computer.hostKeyFingerprint}
              onUnavailable={() =>
                setLinkNotice(
                  t("This location is no longer available. Try again from your computer."),
                )
              }
              onOpen={(params) => {
                if (wide)
                  openPadThread(
                    params.row,
                    params.focusTurnId,
                    params.focusVisualId,
                    params.focusDiff,
                    params.focusMessage,
                    params.focusDesign,
                  );
                else if (navigation.isReady())
                  navigation.navigate("threads", {
                    state: { routes: [{ name: "threadsRoot" }, { name: "thread", params }] },
                  });
              }}
            />
          );
        })}
      <ShellContext.Provider value={shell}>
        <SyncedThreadsProvider>
          <UsageWidgetSyncBridge />
          {snoozeTarget === undefined ? null : (
            <NotificationSnooze
              key={threadKey(snoozeTarget)}
              target={snoozeTarget}
              checking={
                <SafeAreaView edges={environment.kind === "mock" ? [] : ["top"]}>
                  <LinkNotice
                    text={t("Checking thread…")}
                    dismissLabel={t("Cancel")}
                    onDismiss={() => setSnoozeTarget(undefined)}
                  />
                </SafeAreaView>
              }
              onClose={(notice) => {
                setSnoozeTarget(undefined);
                setLinkNotice(notice);
              }}
            />
          )}
          <OutboxProvider>
            <ShareProvider
              onOpenThread={(row) => {
                if (wide) {
                  openPadThread(row);
                } else if (navigation.isReady()) {
                  navigation.navigate("threads", {
                    state: {
                      routes: [{ name: "threadsRoot" }, { name: "thread", params: { row } }],
                    },
                  });
                }
              }}
              onShareSignalConsumed={props.onShareSignalConsumed}
              pendingShareSignal={props.pendingShareSignal}
            >
              <StagingNoticeBanner isMock={environment.kind === "mock"} />
              <NewThreadProvider
                onOpenPage={openNewThreadPage}
                onOpenThread={(row) => {
                  if (wide) {
                    openPadThread(row);
                    return;
                  }
                  // The thread takes the page's place, so Back leads to the
                  // list the page was opened from and not to an empty draft.
                  navigation.dispatch(
                    navigation.getCurrentRoute()?.name === "newThread"
                      ? StackActions.replace("thread", { row })
                      : StackActions.push("thread", { row }),
                  );
                }}
                onTodoLinked={recordTodoLink}
                onTodoStartOpened={() => setTodoStart(undefined)}
                onPromptLinkOpened={() => setPromptLinkStart(undefined)}
                promptLinkStart={promptLinkStart}
                quickActionNewThreadKey={quickActionNewThreadKey}
                todoStart={todoStart}
              >
                <ThreadSheetProvider wide={wide}>
                  <NavigationContainer
                    key={wide ? "pad" : "phone"}
                    onReady={() => setReadyLayout(wide ? "pad" : "phone")}
                    onStateChange={(state) => {
                      // The first page owns the rail selection, even in a nested review or Settings page.
                      if (wide) {
                        padPages.current = padPagesOnScreen(state);
                        setPadPage(padPages.current[0]?.name);
                        return;
                      }
                      phoneStack.current = phoneStackOnScreen(state);
                      if (phoneStack.current?.pages.some((page) => page.name === "thread"))
                        overviewChosen.current = false;
                    }}
                    ref={navigation}
                    theme={theme}
                  >
                    {wide ? (
                      <IssueStageProvider onOpen={openPadIssue} openIssue={padIssue}>
                        <PadShell
                          activePlace={padPlace}
                          besideThread={padBeside}
                          onCloseBeside={closePadBeside}
                          onOpenBeside={openPadBeside}
                          onOpenPullRequest={openPadPullRequest}
                          onOpenSettings={() => openPadSubpage("settings", {})}
                          onOpenThread={openPadThread}
                          onOpenTodos={() => openPadSubpage("todos")}
                          onOpenArtifacts={() => openPadSubpage("artifacts")}
                          onOpenAutomations={() => openPadSubpage("automations")}
                          onOpenActivity={(viewId) => openPadSubpage("activity", { viewId })}
                          onOpenArchived={() => openPadSubpage("archived")}
                          onSelectPlace={selectPadPlace}
                          openPullRequest={padPullRequest}
                          openThread={padThread}
                          opening={padOpening}
                          expecting={
                            // The demo takes no shares, so there one stays pending.
                            linked ||
                            (environment.kind === "live" && props.pendingShareSignal !== undefined)
                          }
                          onOpenFirst={openPadFirst}
                          page={padPage}
                          stageBanner={props.stageBanner}
                          width={width}
                        />
                      </IssueStageProvider>
                    ) : (
                      <StageBannerContext.Provider value={props.stageBanner}>
                        <PlacesShell navigation={navigation} />
                      </StageBannerContext.Provider>
                    )}
                  </NavigationContainer>
                </ThreadSheetProvider>
              </NewThreadProvider>
            </ShareProvider>
          </OutboxProvider>
        </SyncedThreadsProvider>
      </ShellContext.Provider>
    </View>
  );
}
