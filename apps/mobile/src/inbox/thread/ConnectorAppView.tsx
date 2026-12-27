import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../../design-system";
import { formatScreenshotSafeLabel } from "../../security/screenshotSafeLabel";
import { Icon } from "../../ui/Icon";
import { Text } from "../../ui/Text";
import { ConnectorAppSlot, useAppExpansion } from "./ConnectorAppStage";
import type {
  ConnectorAppLoadFailure,
  ConnectorAppToolCall,
  ConnectorAppSurface,
} from "@octant/client-runtime/connector-app-calls";
import {
  askForConnectorApp,
  askForConnectorAppCall,
  askForConnectorAppRequest,
  connectorAppLeftOutNote,
  connectorAppOpening,
  loadConnectorAppSource,
  type ConnectorAppSource,
  type ConnectorAppTurn,
  type KeptConnectorApp,
} from "./connectorApp";
import { t, tShared } from "../../language/translate";

type AppState =
  | { readonly kind: "asking" }
  | { readonly kind: "retrying" }
  | ConnectorAppLoadFailure
  /** Waiting for Run: in Strict, after Stop, or after the page was stopped. */
  | { readonly kind: "waiting"; readonly app: KeptConnectorApp; readonly note?: string }
  | { readonly kind: "starting"; readonly app: KeptConnectorApp }
  | { readonly kind: "running"; readonly app: KeptConnectorApp; readonly page: ConnectorAppSource };

/**
 * The interactive app a connector's tool named, drawn under the turn's calls.
 * The paired transport delivers a ticketed page to a sandbox inside the
 * phone's WebView. Older hosts may offer a direct page instead.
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
  const loading = useRef<AbortController | undefined>(undefined);
  // The turn is rebuilt on every render; the app is asked for once per call.
  const turn = useRef(props.turn);
  turn.current = props.turn;
  const schemeNow = useRef(scheme);
  schemeNow.current = scheme;
  const { toolCallId } = props;

  const start = useCallback(
    async (app: KeptConnectorApp, source: "open" | "run" = "run") => {
      setState({ kind: "starting", app });
      loading.current?.abort();
      const controller = new AbortController();
      loading.current = controller;
      const owner = turn.current;
      const outcome = await askForConnectorApp(
        owner,
        toolCallId,
        true,
        schemeNow.current,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (outcome.kind !== "ready") {
        setState(outcome);
        return;
      }
      // Strict can change between the row read and the ticket.
      if (source === "open" && outcome.strict) {
        setState({ kind: "waiting", app: outcome });
        return;
      }
      const page = await loadConnectorAppSource(owner, outcome, controller.signal);
      if (controller.signal.aborted) return;
      if (page === undefined) {
        setState({
          kind: "waiting",
          app: outcome,
          note: t("The phone could not load the app's page."),
        });
      } else if (page.kind === "paired" || page.kind === "direct") {
        setState({ kind: "running", app: outcome, page });
      } else {
        setState(page);
      }
    },
    [toolCallId],
  );

  // Retry asks for the saved call and the current Strict setting again.
  const open = useCallback(
    async (retry = false) => {
      loading.current?.abort();
      const controller = new AbortController();
      loading.current = controller;
      setState((current) =>
        current.kind === "asking" ? current : { kind: retry ? "retrying" : "asking" },
      );
      const outcome = await askForConnectorApp(
        turn.current,
        toolCallId,
        false,
        schemeNow.current,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (outcome.kind !== "ready") {
        setState(outcome);
      } else if (connectorAppOpening(outcome) === "wait") {
        setState({ kind: "waiting", app: outcome });
      } else {
        void start(outcome, "open");
      }
    },
    [start, toolCallId],
  );

  useEffect(() => {
    void open();
    return () => loading.current?.abort();
  }, [open, props.turn.mode, props.turn.threadId, props.turn.turnId, props.turn.transport.hostId]);

  const stop = useCallback((note?: string) => {
    loading.current?.abort();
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
            source: state.page,
            stop,
            title: t`App from ${formatScreenshotSafeLabel(state.app.serverName)}`,
          },
    [ask, askHost, state, stop],
  );

  if (state.kind === "asking") return null;
  if (state.kind === "unavailable" || state.kind === "disconnected" || state.kind === "retrying") {
    return (
      <View style={styles.bar}>
        <Text
          accessibilityLiveRegion="polite"
          style={styles.label}
          testID={`${props.testID}-unavailable`}
        >
          {state.kind === "retrying" ? t("Opening app…") : state.reason}
        </Text>
        {state.kind === "disconnected" ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => void open(true)}
            style={styles.action}
            testID={`${props.testID}-retry`}
          >
            <Text style={styles.actionText}>{t("Retry")}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const { app } = state;
  const leftOut = connectorAppLeftOutNote(app.leftOut);
  const name = t`App from ${formatScreenshotSafeLabel(app.serverName)}`;
  const running = state.kind === "running";
  const canStop = running || state.kind === "starting";
  return (
    <View accessibilityLabel={name} style={styles.stack} testID={props.testID}>
      <View style={styles.bar}>
        <Text numberOfLines={1} style={styles.label}>
          {t`${name} · outside content`}
        </Text>
        {running && expansion !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Full screen")}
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
          hitSlop={6}
          onPress={() => (canStop ? stop() : void start(app))}
          style={styles.action}
          testID={`${props.testID}-${canStop ? "stop" : "run"}`}
        >
          <Icon color={colors.accent} name={canStop ? "stop" : "play-outline"} size={12} />
          <Text style={styles.actionText}>{canStop ? t("Stop") : t("Run")}</Text>
        </Pressable>
      </View>
      {app.strict && !canStop ? (
        <Text style={styles.note}>
          {t("Strict is on, so the app waits for Run and has no network.")}
        </Text>
      ) : null}
      {leftOut === undefined ? null : <Text style={styles.note}>{leftOut}</Text>}
      {state.kind === "waiting" && state.note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {tShared(state.note)}
        </Text>
      ) : null}
      {page === undefined ? null : <ConnectorAppSlot id={props.testID} page={page} />}
    </View>
  );
}
