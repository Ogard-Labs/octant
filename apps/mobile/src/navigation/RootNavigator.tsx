import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  createNavigationContainerRef,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  StackActions,
  type ParamListBase,
  useFocusEffect,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { Todo } from "@octant/contracts/todos";
import { ScreenCanvas, space, typography, useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { OutboxProvider } from "../outbox/OutboxContext";
import { CloneRepositoriesScreen } from "../hosts/CloneRepositoriesScreen";
import { HostsScreen } from "../hosts/HostsScreen";
import { CountedThreadsScreen } from "../inbox/CountedThreadsScreen";
import { HomeScreen } from "../inbox/HomeScreen";
import { InboxScreen } from "../inbox/InboxScreen";
import { MobileThreadsProvider, useMobileThreads } from "../inbox/MobileThreadsContext";
import { NewThreadProvider, useNewThread } from "../inbox/NewThreadContext";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { MobileThreadFilter } from "../inbox/threadFilters";
import { ThreadScreen } from "../inbox/ThreadScreen";
import { ThreadsScreen } from "../inbox/ThreadsScreen";
import type {
  MobileComputersDeepLinkTarget,
  MobileQuickActionTarget,
} from "../notifications/deepLinks";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { useLiveStatusSync } from "../notifications/useLiveStatusSync";
import { usePhoneNotificationRotation } from "../notifications/usePhoneNotificationRotation";
import { useMobileSession } from "../session/MobileSessionContext";
import { ShareProvider, useMobileShare } from "../share/ShareContext";
import { TodosScreen } from "../todos/TodosScreen";
import { UsageScreen } from "../usage/UsageScreen";
import { PullRequestDetailScreen } from "../pulls/PullRequestDetailScreen";
import { PullRequestsScreen } from "../pulls/PullRequestsScreen";
import { hasLiquidGlass } from "../ui/systemVersion";
import {
  mobileTodoDraftAfterHostChange,
  type MobileStartedThread,
  type MobileTodoQuickAddDraft,
} from "../todos/todosPresentation";
import { computersLinkOpening, deepLinkRefusal } from "./deepLinkNavigation";
import { KeyboardShortcutsProvider, useKeyboardShortcutDispatch } from "./keyboardShortcuts";
import { NativeKeyboardScope } from "../ui/NativeKeyboardScope";
import { createPlaceTabNavigator } from "./PlaceTabNavigator";
import { PlaceColumns } from "./PlaceColumns";
import { shippedMobilePlaces, type MobilePlaceId } from "./places";
import type { MobileStackParams } from "./routes";

export interface RootNavigatorProps {
  readonly pendingDeepLinkRow?: MobileInboxRow | undefined;
  /** A tapped notification that a move waits for this phone. */
  readonly pendingComputersLink?: MobileComputersDeepLinkTarget | undefined;
  /** A Home Screen quick action ("New chat" or "Inbox"), handled after unlock. */
  readonly pendingQuickAction?: MobileQuickActionTarget | undefined;
  readonly onDeepLinkConsumed?: (() => void) | undefined;
  /** Bumped when Android opens bare `octant://share`. */
  readonly pendingShareSignal?: number | undefined;
  readonly onShareSignalConsumed?: (() => void) | undefined;
}

const Places = createPlaceTabNavigator();
const Stack = createNativeStackNavigator<MobileStackParams>();

/** What several screens share and no one of them owns. */
interface Shell {
  readonly arrangement: MobileThreadArrangement;
  readonly setArrangement: (arrangement: MobileThreadArrangement) => void;
  readonly mode: MobileThreadFilter["mode"];
  readonly setMode: (mode: MobileThreadFilter["mode"]) => void;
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

function HomeRoute({ navigation }: ScreenProps<"homeRoot">) {
  const { setInboxHostFilter } = useMobileSession();
  const openPlace = (place: MobilePlaceId) => navigation.getParent()?.navigate(place);
  return (
    <HomeScreen
      onAddWorkspace={() => navigation.push("pair", { entryMode: "add" })}
      onOpenCloneRepos={(hostId) => navigation.push("cloneRepos", { hostId })}
      onOpenCounted={(view) => navigation.push("counted", { view })}
      onOpenSettings={() => navigation.push("settings", {})}
      onOpenThread={(row) => navigation.push("thread", { row })}
      onOpenThreads={() => {
        setInboxHostFilter("all");
        openPlace("threads");
      }}
      onOpenTodos={() => navigation.push("todos")}
      onOpenWorkspace={(hostId) => {
        setInboxHostFilter(hostId);
        openPlace("threads");
      }}
      onScanToPair={() => navigation.push("pair", { entryMode: "scan" })}
    />
  );
}

function ThreadsRoute({ navigation }: ScreenProps<"threadsRoot">) {
  const shell = useShell();
  return (
    <PlaceColumns
      list={(openThread) => (
        <ThreadsScreen
          arrangement={shell.arrangement}
          mode={shell.mode}
          onOpenThread={openThread}
          onSelectArrangement={shell.setArrangement}
          onSelectMode={shell.setMode}
        />
      )}
      navigation={navigation}
    />
  );
}

function InboxRoute({ navigation }: ScreenProps<"inboxRoot">) {
  return (
    <PlaceColumns
      list={(openThread) => <InboxScreen onOpenThread={(row) => openThread(row)} />}
      navigation={navigation}
    />
  );
}

function PullRequestsRoute({ navigation }: ScreenProps<"prsRoot">) {
  return (
    <PullRequestsScreen
      onOpen={(pullRequest) => navigation.push("pullRequest", pullRequest)}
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

function CountedRoute({ navigation, route }: ScreenProps<"counted">) {
  return (
    <CountedThreadsScreen
      onOpenThread={(row) => navigation.push("thread", { row })}
      view={route.params.view}
    />
  );
}

function ThreadRoute({ navigation, route }: ScreenProps<"thread">) {
  const { reading } = useMobileThreads();
  const { row } = route.params;
  useFocusEffect(
    useCallback(() => {
      reading(row);
      return () => reading(undefined);
    }, [reading, row]),
  );
  return (
    <ThreadScreen
      key={`${row.hostId}:${row.mode}:${row.threadId}`}
      focusTurnId={route.params.focusTurnId}
      onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
      onOpenThread={(row) => navigation.replace("thread", { row })}
      selected={route.params.row}
    />
  );
}

function SettingsRoute({ navigation, route }: ScreenProps<"settings">) {
  return (
    <HostsScreen
      entryMode="manage"
      newDevicesRefreshKey={route.params.linkOpened ?? 0}
      notice={route.params.notice}
      onOpenCloneRepos={() => navigation.push("cloneRepos", {})}
      onOpenUsage={() => navigation.push("usage")}
      onPaired={() => navigation.popToTop()}
    />
  );
}

function CloneRepositoriesRoute({ navigation, route }: ScreenProps<"cloneRepos">) {
  return (
    <CloneRepositoriesScreen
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
      onPaired={() => navigation.popToTop()}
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

// A root's list runs under the bar; a pushed screen ends above it. Android lays
// the place out above its bar, so there is nothing left to keep clear of.
const ROOT_EDGES: ReadonlyArray<Edge> = ["left", "right"];
const PUSHED_EDGES: ReadonlyArray<Edge> =
  Platform.OS === "android" ? ["left", "right"] : ["left", "right", "bottom"];

function PlaceStack(props: { readonly place: "home" | "threads" | "prs" | "inbox" }) {
  const appearance = useAppearance();
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      initialRouteName={`${props.place}Root`}
      screenLayout={({ children, route }) => (
        <ScreenCanvas
          customImageUri={appearance.preferences.customImageUri}
          effect={appearance.preferences.effect}
          picture={appearance.preferences.picture}
        >
          <SafeAreaView
            edges={[...(route.name === `${props.place}Root` ? ROOT_EDGES : PUSHED_EDGES)]}
            style={styles.fill}
          >
            {children}
          </SafeAreaView>
        </ScreenCanvas>
      )}
      screenOptions={({ route }) => ({
        headerTintColor: Platform.OS === "android" ? colors.textPrimary : colors.accent,
        // On Liquid Glass the bar has no fill: the system draws its items on glass
        // and fades what scrolls under them (the scroll edge effect), which the
        // page's colour hid. An unset colour is the theme's card, which the
        // system bar draws opaque, so the fill is cleared outright. A place's own
        // list keeps the fill: the system finds the list to fade only as the
        // screen's first view, and a filter row or a notice comes first there,
        // so without it the list ran sharp behind the place's name (Threads,
        // Inbox and Pull requests on iOS 27.2). Older systems and Android keep
        // the page's colour behind the bar.
        headerStyle: {
          backgroundColor:
            hasLiquidGlass() && route.name !== `${props.place}Root` ? "transparent" : colors.canvas,
        },
        ...(Platform.OS === "android" ? { headerTitleAlign: "left" as const } : {}),
        headerTitleStyle: { color: colors.textPrimary },
        headerLargeTitleStyle: { color: colors.textPrimary },
        headerBackButtonDisplayMode: "minimal",
        headerShadowVisible: false,
      })}
    >
      {props.place === "home" ? (
        <Stack.Screen component={HomeRoute} name="homeRoot" options={PLACE_OPTIONS} />
      ) : props.place === "threads" ? (
        <Stack.Screen component={ThreadsRoute} name="threadsRoot" options={PLACE_OPTIONS} />
      ) : props.place === "prs" ? (
        <Stack.Screen component={PullRequestsRoute} name="prsRoot" options={PLACE_OPTIONS} />
      ) : (
        <Stack.Screen component={InboxRoute} name="inboxRoot" options={PLACE_OPTIONS} />
      )}
      <Stack.Screen component={CountedRoute} name="counted" />
      <Stack.Screen component={PullRequestRoute} name="pullRequest" />
      <Stack.Screen component={ThreadRoute} name="thread" />
      <Stack.Screen component={SettingsRoute} name="settings" options={ROOT_OPTIONS} />
      <Stack.Screen component={PairRoute} name="pair" />
      <Stack.Screen component={TodosRoute} name="todos" />
      <Stack.Screen component={UsageRoute} name="usage" options={ROOT_OPTIONS} />
      <Stack.Screen component={CloneRepositoriesRoute} name="cloneRepos" />
    </Stack.Navigator>
  );
}

const ROOT_OPTIONS = { headerLargeTitleEnabled: Platform.OS === "ios" } as const;
// On Liquid Glass a place's name is in the bar (ScreenHeader). Older systems
// keep the large title.
const PLACE_OPTIONS = hasLiquidGlass() ? {} : ROOT_OPTIONS;
const HomeStack = () => <PlaceStack place="home" />;
const ThreadsStack = () => <PlaceStack place="threads" />;
const PullRequestsStack = () => <PlaceStack place="prs" />;
const InboxStack = () => <PlaceStack place="inbox" />;
const STACKS: Readonly<Partial<Record<MobilePlaceId, () => JSX.Element>>> = {
  home: HomeStack,
  threads: ThreadsStack,
  prs: PullRequestsStack,
  inbox: InboxStack,
};

const styles = StyleSheet.create({ fill: { flex: 1 } });

function LiveStatusSyncBridge() {
  const { environment, health, hosts, hostsLoaded, transportForHost } = useMobileSession();
  const { projectName, rows } = useMobileThreads();
  useLiveStatusSync({
    enabled: environment.kind === "live",
    hosts,
    hostsLoaded,
    health,
    rows,
    projectName,
    transportForHost,
    permission: mobileNotificationPort,
    preferences: mobileLiveStatusPreferences(),
  });
  return null;
}

function PlacesShell(props: { readonly onNavigatePlace: (place: MobilePlaceId) => void }) {
  const { openNewThread, accessReason } = useNewThread();
  const { hosts } = useMobileSession();
  const newDisabled = accessReason !== undefined || hosts.length === 0;
  return (
    <KeyboardShortcutsProvider
      onNewThread={() => {
        if (!newDisabled) openNewThread();
      }}
      onSearch={() => props.onNavigatePlace("threads")}
      onSelectPlace={props.onNavigatePlace}
    >
      <PlacesShellInner newDisabled={newDisabled} onNew={openNewThread} />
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

function LinkNotice(props: { readonly text: string; readonly onDismiss: () => void }) {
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
        <Text style={{ color: colors.accent, fontSize: typography.detail.fontSize }}>OK</Text>
      </Pressable>
    </View>
  );
}

function StagingNoticeBanner(props: { readonly isMock: boolean }) {
  const { stagingNotice, dismissStagingNotice } = useMobileShare();
  if (stagingNotice === undefined) return null;
  return (
    <SafeAreaView edges={props.isMock ? [] : ["top"]}>
      <LinkNotice onDismiss={dismissStagingNotice} text={stagingNotice} />
    </SafeAreaView>
  );
}

export function RootNavigator(props: RootNavigatorProps) {
  const { colors, scheme } = useTheme();
  const [navigation] = useState(() => createNavigationContainerRef<ParamListBase>());
  const [ready, setReady] = useState(false);
  const [linkNotice, setLinkNotice] = useState<string | undefined>();
  const linksOpened = useRef(0);
  const [arrangement, setArrangement] = useState<MobileThreadArrangement>("status");
  const [mode, setMode] = useState<MobileThreadFilter["mode"]>("all");
  // A Start pressed on To-dos, waiting for the new-thread sheet to take it.
  const [todoStart, setTodoStart] = useState<Todo | undefined>();
  const [quickActionNewChatKey, setQuickActionNewChatKey] = useState(0);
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
    transport,
    transportForHost,
    transports,
  } = useMobileSession();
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
  usePhoneNotificationRotation({
    enabled: environment.kind === "live",
    book: mobilePushRegistrationBook(),
    permission: mobileNotificationPort,
    transportForHost,
    transports,
  });

  const { pendingDeepLinkRow, pendingComputersLink, pendingQuickAction, onDeepLinkConsumed } =
    props;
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
    if (refusal === undefined) {
      // Under its own list, so Back leads there from wherever the link came.
      navigation.navigate("threads", {
        state: {
          routes: [
            { name: "threadsRoot" },
            { name: "thread", params: { row: pendingDeepLinkRow } },
          ],
        },
      });
    }
    onDeepLinkConsumed?.();
  }, [hosts, hostsError, hostsLoaded, navigation, onDeepLinkConsumed, pendingDeepLinkRow, ready]);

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
    navigation.navigate("home", {
      state: {
        routes: [
          { name: "homeRoot" },
          {
            name: "settings",
            params: { notice: opening.notice, linkOpened: linksOpened.current },
          },
        ],
      },
    });
    onDeepLinkConsumed?.();
  }, [hosts, hostsError, hostsLoaded, navigation, onDeepLinkConsumed, pendingComputersLink, ready]);

  useEffect(() => {
    if (pendingQuickAction === undefined || !ready) return;
    if (pendingQuickAction === "inbox") {
      navigation.navigate("inbox");
    } else if (pendingQuickAction === "new-chat") {
      setQuickActionNewChatKey((count) => count + 1);
    }
    onDeepLinkConsumed?.();
  }, [navigation, onDeepLinkConsumed, pendingQuickAction, ready]);

  const shell = useMemo<Shell>(
    () => ({
      arrangement,
      setArrangement,
      mode,
      setMode,
      todoDraft,
      changeTodoDraft,
      completeTodoDraft,
      recordTodoLink,
      startTodo: setTodoStart,
      unlinkedTodoStarts,
    }),
    [
      arrangement,
      changeTodoDraft,
      completeTodoDraft,
      mode,
      recordTodoLink,
      todoDraft,
      unlinkedTodoStarts,
    ],
  );
  const theme = useMemo(() => {
    const base = scheme === "dark" ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.canvas,
        // The bar is the page's own colour, so nothing shows through a title.
        card: colors.canvas,
        text: colors.textPrimary,
      },
    };
  }, [colors, scheme]);

  return (
    <View style={styles.fill} testID="octant-mobile-shell">
      {linkNotice === undefined ? null : (
        <SafeAreaView edges={environment.kind === "mock" ? [] : ["top"]}>
          <LinkNotice onDismiss={() => setLinkNotice(undefined)} text={linkNotice} />
        </SafeAreaView>
      )}
      <ShellContext.Provider value={shell}>
        <MobileThreadsProvider>
          <LiveStatusSyncBridge />
          <OutboxProvider>
            <ShareProvider
              onOpenThread={(row) => {
                if (navigation.isReady()) {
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
                onOpenThread={(row) => navigation.dispatch(StackActions.push("thread", { row }))}
                onTodoLinked={recordTodoLink}
                onTodoStartOpened={() => setTodoStart(undefined)}
                quickActionNewChatKey={quickActionNewChatKey}
                todoStart={todoStart}
              >
                <NavigationContainer onReady={() => setReady(true)} ref={navigation} theme={theme}>
                  <PlacesShell
                    onNavigatePlace={(place) => {
                      if (navigation.isReady()) navigation.navigate(place);
                    }}
                  />
                </NavigationContainer>
              </NewThreadProvider>
            </ShareProvider>
          </OutboxProvider>
        </MobileThreadsProvider>
      </ShellContext.Provider>
    </View>
  );
}
