import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../../design-system";
import { formatScreenshotSafeLabel } from "../../security/screenshotSafeLabel";
import { Icon } from "../../ui/Icon";
import { Text } from "../../ui/Text";
import { ConnectorAppSlot, useAppExpansion } from "./ConnectorAppStage";
import type {
  ConnectorAppToolCall,
  ConnectorAppSurface,
} from "@octant/client-runtime/connector-app-calls";
import {
  askForConnectorApp,
  askForConnectorAppCall,
  askForConnectorAppRequest,
  connectorAppLeftOutNote,
  connectorAppOpening,
  connectorAppPageUrl,
  type ConnectorAppTurn,
  type KeptConnectorApp,
} from "./connectorApp";

type AppState =
  | { readonly kind: "asking" }
  | { readonly kind: "unavailable"; readonly reason: string }
  /** Waiting for Run: in Strict, after Stop, or after the page was stopped. */
  | { readonly kind: "waiting"; readonly app: KeptConnectorApp; readonly note?: string }
  | { readonly kind: "starting"; readonly app: KeptConnectorApp }
  | { readonly kind: "running"; readonly app: KeptConnectorApp; readonly page: string };

/**
 * The interactive app a connector's tool named, drawn under the turn's calls.
 * The host serves the page under its own policy with the app adapter already
 * in it, so the page is its own parent and the phone passes it no messages.
 * It runs on open unless Strict holds it for Run. Stop is a native control
 * outside the WebView, which the page cannot reach or draw over.
 */
export function ConnectorAppView(props: {
  readonly turn: ConnectorAppTurn;
  readonly toolCallId: string;
  readonly testID: string;
}) {
  const { colors, scheme } = useTheme();
  const [state, setState] = useState<AppState>({ kind: "asking" });
  // Only the newest request may set the state: a Stop or a second Run makes
  // an answer still in flight stale.
  const generation = useRef(0);
  // The turn is rebuilt on every render; the app is asked for once per call.
  const turn = useRef(props.turn);
  turn.current = props.turn;
  const schemeNow = useRef(scheme);
  schemeNow.current = scheme;
  const { toolCallId } = props;

  const start = useCallback(
    async (app: KeptConnectorApp) => {
      generation.current += 1;
      const mine = generation.current;
      setState({ kind: "starting", app });
      const outcome = await askForConnectorApp(turn.current, toolCallId, true, schemeNow.current);
      if (mine !== generation.current) return;
      if (outcome.kind === "unavailable") {
        setState({ kind: "unavailable", reason: outcome.reason });
        return;
      }
      const page =
        outcome.page === undefined
          ? undefined
          : connectorAppPageUrl(turn.current.origin, outcome.page);
      setState(
        page === undefined
          ? { kind: "waiting", app: outcome, note: "The computer did not offer the app's page." }
          : { kind: "running", app: outcome, page },
      );
    },
    [toolCallId],
  );

  useEffect(() => {
    generation.current += 1;
    const mine = generation.current;
    void (async () => {
      const outcome = await askForConnectorApp(turn.current, toolCallId, false, schemeNow.current);
      if (mine !== generation.current) return;
      if (outcome.kind === "unavailable") {
        setState({ kind: "unavailable", reason: outcome.reason });
      } else if (connectorAppOpening(outcome) === "wait") {
        setState({ kind: "waiting", app: outcome });
      } else {
        void start(outcome);
      }
    })();
    return () => {
      generation.current += 1;
    };
  }, [start, toolCallId]);

  const stop = useCallback((note?: string) => {
    generation.current += 1;
    setState((current) =>
      current.kind === "running" || current.kind === "starting"
        ? { kind: "waiting", app: current.app, ...(note === undefined ? {} : { note }) }
        : current,
    );
  }, []);

  // Kept stable so the page's waiting calls outlive a re-render.
  const ask = useCallback(
    (call: ConnectorAppToolCall, signal: AbortSignal) =>
      askForConnectorAppCall(turn.current, toolCallId, call, signal),
    [toolCallId],
  );
  const askHost = useCallback<ConnectorAppSurface["host"]>(
    (request, signal) => askForConnectorAppRequest(turn.current, toolCallId, request, signal),
    [toolCallId],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        stack: { gap: space.xs },
        bar: { flexDirection: "row", alignItems: "center", gap: space.sm },
        label: { flex: 1, color: colors.textSecondary, fontSize: typography.caption.fontSize },
        note: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
        action: {
          minHeight: 32,
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
          paddingHorizontal: space.sm,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
        },
        actionText: { color: colors.accent, fontSize: typography.detail.fontSize },
      }),
    [colors],
  );

  const expansion = useAppExpansion(props.testID);
  const page = useMemo(
    () =>
      state.kind !== "running"
        ? undefined
        : {
            ask,
            askHost,
            frameOrigins: state.app.frameOrigins,
            permissions: state.app.permissions,
            src: state.page,
            stop,
            title: `App from ${formatScreenshotSafeLabel(state.app.serverName)}`,
          },
    [ask, askHost, state, stop],
  );

  if (state.kind === "asking") return null;
  if (state.kind === "unavailable") {
    return (
      <Text style={styles.note} testID={`${props.testID}-unavailable`}>
        {state.reason}
      </Text>
    );
  }
  const { app } = state;
  const leftOut = connectorAppLeftOutNote(app.leftOut);
  const name = `App from ${formatScreenshotSafeLabel(app.serverName)}`;
  const running = state.kind === "running";
  return (
    <View accessibilityLabel={name} style={styles.stack} testID={props.testID}>
      <View style={styles.bar}>
        <Text numberOfLines={1} style={styles.label}>
          {`${name} · outside content`}
        </Text>
        {running && expansion !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Full screen"
            accessibilityState={{ disabled: expansion.blocked }}
            disabled={expansion.blocked}
            onPress={expansion.expand}
            hitSlop={6}
            style={styles.action}
            testID={`${props.testID}-fullscreen`}
          >
            <Icon
              color={expansion.blocked ? colors.textSecondary : colors.accent}
              name="expand-outline"
              size={16}
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: state.kind === "starting" }}
          disabled={state.kind === "starting"}
          hitSlop={6}
          onPress={() => (running ? stop() : void start(app))}
          style={styles.action}
          testID={`${props.testID}-${running ? "stop" : "run"}`}
        >
          <Icon color={colors.accent} name={running ? "stop" : "play-outline"} size={12} />
          <Text style={styles.actionText}>{running ? "Stop" : "Run"}</Text>
        </Pressable>
      </View>
      {app.strict && !running ? (
        <Text style={styles.note}>Strict is on, so the app waits for Run and has no network.</Text>
      ) : null}
      {leftOut === undefined ? null : <Text style={styles.note}>{leftOut}</Text>}
      {state.kind === "waiting" && state.note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {state.note}
        </Text>
      ) : null}
      {page === undefined ? null : (
        <ConnectorAppSlot key={page.src} id={props.testID} page={page} />
      )}
    </View>
  );
}
