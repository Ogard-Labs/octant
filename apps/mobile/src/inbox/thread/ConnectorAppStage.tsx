import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BackHandler, Platform, Pressable, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../../design-system";
import { Text } from "../../ui/Text";
import { ConnectorAppPage, type ConnectorAppPageProps } from "./ConnectorAppPage";
import { ConnectorAppPlacement, useAppAnchor } from "./ConnectorAppPlacement";
import { t } from "../../language/translate";

type Anchor = ReturnType<typeof useAppAnchor>;
type Page = Omit<ConnectorAppPageProps, "displayMode" | "fullScreen">;
type App = { readonly anchor: Anchor; readonly page: Page; readonly id: string };

interface Stage {
  readonly mount: (app: App) => () => void;
  readonly viewport: Anchor;
  readonly display: (id: string, expand: boolean) => boolean;
  readonly blocked: boolean;
}

const AppContext = createContext<Stage | undefined>(undefined);

/** The boundary a running app may occupy while inline. */
export function ConnectorAppViewport({ top }: { readonly top: number }) {
  const context = useContext(AppContext);
  return (
    <View
      ref={context?.viewport}
      collapsable={false}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { top }]}
    />
  );
}

/** A live page belongs to the screen for exactly as long as its row is open. */
export function ConnectorAppSlot({ id, page }: { readonly id: string; readonly page: Page }) {
  const anchor = useAppAnchor();
  const app = useMemo(() => ({ id, anchor, page }), [id, anchor, page]);
  const mount = useContext(AppContext)?.mount;
  useLayoutEffect(() => mount?.(app), [app, mount]);
  return mount === undefined ? (
    <ConnectorAppPage {...app.page} fullScreen={false} displayMode={() => "inline"} />
  ) : (
    <View collapsable={false} ref={app.anchor} style={{ height: 360 }} />
  );
}

export function useAppExpansion(id: string) {
  const stage = useContext(AppContext);
  return stage === undefined
    ? undefined
    : {
        blocked: stage.blocked,
        expand: () => stage.display(id, true),
      };
}

function RunningApp(props: {
  readonly app: App;
  readonly display: Stage["display"];
  readonly viewport: Anchor;
  readonly expanded: boolean;
  readonly stage: Anchor;
  readonly top: number;
  readonly bottom: number;
}) {
  const { colors } = useTheme();
  const { app, expanded, stage } = props;
  const { display, viewport } = props;
  const displayMode = useCallback<ConnectorAppPageProps["displayMode"]>(
    (mode) => (display(app.id, mode === "fullscreen") ? "fullscreen" : "inline"),
    [app.id, display],
  );
  return (
    <ConnectorAppPlacement
      anchor={app.anchor}
      viewport={viewport}
      stage={stage}
      expanded={expanded}
    >
      <View
        style={[
          styles.page,
          expanded && {
            backgroundColor: colors.surface,
            paddingTop: props.top,
            paddingBottom: props.bottom,
          },
        ]}
      >
        {expanded ? (
          <View style={styles.bar}>
            <Text numberOfLines={1} style={[styles.title, { color: colors.textSecondary }]}>
              {app.page.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => displayMode("inline")}
              style={styles.action}
              testID="mobile-app-exit-fullscreen"
            >
              <Text style={{ color: colors.accent }}>{t("Exit full screen")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => app.page.stop(t("The app was stopped."))}
              style={styles.action}
              testID="mobile-app-stop"
            >
              <Text style={{ color: colors.accent }}>{t("Stop")}</Text>
            </Pressable>
          </View>
        ) : null}
        <ConnectorAppPage {...app.page} fullScreen={expanded} displayMode={displayMode} />
      </View>
    </ConnectorAppPlacement>
  );
}

/** One full-screen page at most. A host ask or leaving the thread always wins. */
export function ConnectorAppStage(props: {
  readonly children: ReactNode;
  readonly blocked: boolean;
  readonly top: number;
  readonly bottom: number;
}) {
  const stage = useAppAnchor();
  const viewport = useAppAnchor();
  const [apps, setApps] = useState<readonly App[]>([]);
  const { blocked } = props;
  const [expanded, setExpanded] = useState<string>();
  const active = useRef<string | undefined>(undefined);
  const held = useRef(blocked);
  held.current = blocked;
  const display = useCallback((id: string, expand: boolean) => {
    if (active.current !== undefined && active.current !== id) return false;
    active.current = expand && !held.current ? id : undefined;
    setExpanded(active.current);
    return active.current !== undefined;
  }, []);
  useLayoutEffect(() => {
    if (blocked && expanded !== undefined) display(expanded, false);
  }, [blocked, display, expanded]);
  useEffect(() => {
    if (expanded === undefined || Platform.OS !== "android") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      display(expanded, false);
      return true;
    });
    return () => back.remove();
  }, [display, expanded]);
  const mount = useCallback(
    (app: App) => {
      setApps((current) => [...current, app]);
      return () => {
        if (active.current === app.id) display(app.id, false);
        setApps((current) => current.filter((item) => item !== app));
      };
    },
    [display],
  );
  const value = useMemo(
    () => ({ mount, viewport, display, blocked }),
    [mount, viewport, display, blocked],
  );
  return (
    <AppContext.Provider value={value}>
      <View ref={stage} collapsable={false} style={styles.root}>
        {/* The cached page has one child, and the live one a second slot for
            the inspector. A stable parent keeps the list and draft mounted. */}
        <Fragment key="thread">{props.children}</Fragment>
        {apps.map((app) => (
          <RunningApp
            key={app.id}
            app={app}
            display={display}
            viewport={viewport}
            expanded={!blocked && expanded === app.id}
            stage={stage}
            top={props.top}
            bottom={props.bottom}
          />
        ))}
      </View>
    </AppContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" },
  page: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md },
  title: { flex: 1, fontSize: typography.caption.fontSize },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.xs },
});
