import type { MobileInboxRow } from "@octant/client-runtime";
import {
  NavigationContainer,
  NavigationIndependentTree,
  useIsFocused,
  useTheme as useNavigationTheme,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import type { AutomationTarget } from "../automations/automationsPresentation";
import { MOBILE_COPY } from "../copy";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { ThreadScreen, type ThreadInspectorHost } from "../inbox/ThreadScreen";
import { useSnoozeSeen } from "../inbox/useSnoozeSeen";
import { hasLiquidGlass } from "../ui/systemVersion";
import { columnsChange, showsColumns, showsInspectorColumn } from "./columns";
import { FOOT_EDGES } from "./pageEdges";
import { PlaceSplitHost } from "./PlaceSplitHost";
import { StageEmptyState } from "./StageHeaderBar";
import type { OpenThread, MobilePullRequestRouteParams, MobileStackParams } from "./routes";

type Open = {
  readonly row: MobileInboxRow;
  readonly focusTurnId?: string | undefined;
  readonly focusVisualId?: string | undefined;
  readonly focusNonce: number;
};

// Each column is a stack of its own, so the list and the thread each keep the
// system bar their screens fill (`ScreenHeader` writes to its own stack's bar).
// A screen holds one navigator, so each column's stack is its own tree: two
// side by side under the place's screen threw "Another navigator is already
// registered for this container" as the place opened on the iPad Simulator.
const ListColumn = createNativeStackNavigator<{ readonly list: undefined }>();
const ThreadColumn = createNativeStackNavigator<{ readonly open: undefined }>();

// A column's bar is the place's own (`RootNavigator`): on Liquid Glass it has no
// fill, so the system fades the list or transcript scrolling under it. Unset,
// it is the theme's card, which the system draws opaque.
const COLUMN_OPTIONS = {
  headerShadowVisible: false,
  ...(hasLiquidGlass() ? { headerStyle: { backgroundColor: "transparent" } } : {}),
} as const;

// The thread column ends above the place bar, as a pushed thread does.
const THREAD_EDGES: ReadonlyArray<Edge> = ["right", ...FOOT_EDGES];

function rowKey(row: MobileInboxRow): string {
  return `${row.hostId}:${row.mode}:${row.threadId}`;
}

/**
 * A list place (Threads, Inbox) as one column on a phone, and as the list
 * beside the open thread where the window is wide enough (`COLUMNS_MIN_WIDTH`),
 * with an inspector column for thread panes where that fits (`PlaceSplitHost`).
 * Crossing width thresholds (folding/unfolding or
 * resizing on iPad) keeps the person's open thread and focused search hit.
 * The list is a new screen on each side of the crossing, so what the person
 * set on it lives in the place's store (`placeListState`).
 */
export function PlaceColumns(props: {
  readonly navigation: NativeStackNavigationProp<MobileStackParams, "threadsRoot" | "inboxRoot">;
  readonly list: (openThread: OpenThread) => ReactNode;
}) {
  const { navigation } = props;
  const placeFocused = useIsFocused();
  const { width } = useWindowDimensions();
  const columns = showsColumns(width);
  const inspectorFits = showsInspectorColumn(width);
  const [open, setOpen] = useState<Open>();
  const openNonce = useRef(0);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorNode, setInspectorNode] = useState<ReactNode>(null);
  // Read when the width is crossed; opening a thread is not a crossing.
  const openNow = useRef(open);
  openNow.current = open;

  const selectThread = useCallback<OpenThread>((row, focusTurnId, focusVisualId) => {
    openNonce.current += 1;
    setOpen({ row, focusTurnId, focusVisualId, focusNonce: openNonce.current });
  }, []);

  useEffect(() => {
    const pushed = navigation
      .getState()
      .routes.slice(1)
      .map((route) => {
        if (route.name !== "thread") return { name: route.name };
        const params = route.params as MobileStackParams["thread"];
        return {
          name: route.name,
          row: params.row,
          ...(params.focusTurnId === undefined ? {} : { focusTurnId: params.focusTurnId }),
          ...(params.focusVisualId === undefined ? {} : { focusVisualId: params.focusVisualId }),
        };
      });
    const change = columnsChange({
      columns,
      openInColumn: openNow.current?.row,
      openFocusTurnId: openNow.current?.focusTurnId,
      openFocusVisualId: openNow.current?.focusVisualId,
      pushed,
    });
    if (change.kind === "push-thread") {
      setOpen(undefined);
      setInspectorOpen(false);
      setInspectorNode(null);
      const params = {
        row: change.row,
        focusTurnId: change.focusTurnId,
        focusVisualId: change.focusVisualId,
      };
      if (change.keptOnTop === 0) {
        navigation.push("thread", params);
      } else {
        // Under what the person opened from the thread, which stays on screen.
        const state = navigation.getState();
        const [list, ...above] = state.routes;
        const thread = {
          key: `thread-${rowKey(change.row)}-${Date.now()}`,
          name: "thread" as const,
          params,
        };
        navigation.reset({
          ...state,
          index: above.length + 1,
          routes: [...(list === undefined ? [] : [list]), thread, ...above],
        });
      }
    } else if (change.kind === "take-thread") {
      openNonce.current += 1;
      setOpen({
        row: change.row,
        focusTurnId: change.focusTurnId,
        focusVisualId: change.focusVisualId,
        focusNonce: openNonce.current,
      });
      if (change.keptOnTop === 0) {
        navigation.popToTop();
      } else {
        // Out from under what the person opened from it, which stays on screen.
        const state = navigation.getState();
        const [list, , ...above] = state.routes;
        navigation.reset({
          ...state,
          index: above.length,
          routes: [...(list === undefined ? [] : [list]), ...above],
        });
      }
    }
  }, [columns, navigation]);

  // The columns bring their own bars; the place's bar would sit over both.
  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: !columns });
  }, [columns, navigation]);

  const inspectorHost = useMemo<ThreadInspectorHost | undefined>(
    () =>
      !inspectorFits
        ? undefined
        : {
            open: inspectorOpen,
            setOpen: setInspectorOpen,
            setContent: setInspectorNode,
          },
    [inspectorFits, inspectorOpen],
  );

  if (!columns) {
    return props.list((row, focusTurnId, focusVisualId) =>
      navigation.push("thread", { row, focusTurnId, focusVisualId }),
    );
  }

  const listColumn = (
    <ColumnTree>
      <ListColumn.Navigator screenOptions={COLUMN_OPTIONS}>
        <ListColumn.Screen name="list">{() => props.list(selectThread)}</ListColumn.Screen>
      </ListColumn.Navigator>
    </ColumnTree>
  );

  // Keyed by thread identity alone (never focusTurnId or focusNonce) so
  // tapping a second search hit in the open thread preserves its draft and
  // staged attachments.
  const threadColumn = (
    <ColumnTree key={open === undefined ? "none" : rowKey(open.row)}>
      <ThreadColumn.Navigator
        screenOptions={{ ...COLUMN_OPTIONS, headerBackButtonDisplayMode: "minimal" }}
      >
        <ThreadColumn.Screen name="open" options={open === undefined ? { title: "" } : {}}>
          {() =>
            open === undefined ? (
              <NothingOpen />
            ) : (
              <SafeAreaView edges={[...THREAD_EDGES]} style={styles.fill}>
                <OpenThreadColumn
                  inspectorHost={inspectorHost}
                  onOpenAutomation={(automation) => navigation.push("automation", automation)}
                  onOpenPullRequest={(pullRequest) => navigation.push("pullRequest", pullRequest)}
                  onOpenThread={(row) => selectThread(row)}
                  open={open}
                  placeFocused={placeFocused}
                />
              </SafeAreaView>
            )
          }
        </ThreadColumn.Screen>
      </ThreadColumn.Navigator>
    </ColumnTree>
  );

  const showInspector =
    inspectorFits && inspectorOpen && open !== undefined && inspectorNode !== null;

  return (
    <PlaceSplitHost
      inspector={showInspector ? inspectorNode : <View style={styles.fill} />}
      list={listColumn}
      showInspector={showInspector}
      thread={threadColumn}
      width={width}
    />
  );
}

/** A column's own navigation tree, drawn in the app's navigation theme. */
function ColumnTree(props: { readonly children: ReactNode }) {
  const theme = useNavigationTheme();
  return (
    <NavigationIndependentTree>
      <NavigationContainer theme={theme}>{props.children}</NavigationContainer>
    </NavigationIndependentTree>
  );
}

function OpenThreadColumn(props: {
  readonly open: Open;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onOpenPullRequest: (pullRequest: MobilePullRequestRouteParams) => void;
  readonly onOpenAutomation: (automation: AutomationTarget) => void;
  /** Whether the place is on screen; the column's own tree is always focused. */
  readonly placeFocused: boolean;
  readonly inspectorHost?: ThreadInspectorHost | undefined;
}) {
  const { reading } = useMobileThreads();
  const { row, focusTurnId, focusVisualId, focusNonce } = props.open;
  const { placeFocused } = props;
  // Read while it is on screen, as a pushed thread is.
  useEffect(() => {
    if (!placeFocused) return;
    reading(row);
    return () => reading(undefined);
  }, [placeFocused, reading, row]);
  useSnoozeSeen(props.open, placeFocused);
  return (
    <ThreadScreen
      focusNonce={focusNonce}
      focusTurnId={focusTurnId}
      focusVisualId={focusVisualId}
      inspectorHost={props.inspectorHost}
      key={rowKey(row)}
      onOpenAutomation={props.onOpenAutomation}
      onOpenPullRequest={props.onOpenPullRequest}
      onOpenThread={props.onOpenThread}
      onScreen={placeFocused}
      selected={row}
    />
  );
}

function NothingOpen() {
  return (
    <StageEmptyState
      body={MOBILE_COPY.selectThreadBody}
      icon="browsers-outline"
      testID="mobile-place-columns-empty"
      title={MOBILE_COPY.selectThreadTitle}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
