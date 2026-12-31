import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  AppleToolchainClientFailure,
  createMobileAppleToolchainClient,
  listMobileThreadDirectory,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeAppleActionRequest,
  LOCAL_TOOL_HOST_ID,
  type ThreadWithCheckout,
  type DeviceAccessLevel,
} from "@octant/contracts";
import type {
  AppleActionRequest,
  AppleRuntimeSnapshot,
  AppleSimulatorRecord,
} from "@octant/contracts/apple-toolchain";
import { APPLE_INPUT_GRANT_MS, appleInputGrantIsLive } from "@octant/domain";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { samePolledValue } from "../runtime/usePolledResource";
import {
  HOLD_AFTER_MS,
  MAX_SIMULATOR_TEXT_LENGTH,
  SIMULATOR_INPUT_NOTE,
  appleProjectAtRoot,
  jpegDataUrl,
  jpegSize,
  drawnScreenIn,
  hasMoved,
  pictureIsTurned,
  screenFacing,
  shownSimulatorId,
  simulatorActionRequest,
  simulatorDiscoveryRequest,
  simulatorGestureFrom,
  simulatorInputAccess,
  type SimulatorInputIntent,
  type SimulatorThreadScope,
  type TouchSample,
} from "./simulatorSurfacePresentation";
import { t, tShared } from "../language/translate";
import { useRemoteTarget, type ReportRemoteTarget } from "./useRemoteTarget";

export interface SimulatorSurfacePanelProps {
  readonly onTarget?: ReportRemoteTarget;
  readonly transport: MobileRemoteTransport;
  readonly thread: Pick<
    ThreadWithCheckout,
    "id" | "checkoutId" | "projectId" | "providerInstanceId" | "executionPolicy"
  >;
  /** Whether the host said this session acts as its own person. */
  readonly actsAsHostPerson: boolean;
  readonly accessLevel?: DeviceAccessLevel;
  /**
   * Asks the person to approve Allow input, and answers the approval's id, or
   * nothing when it was declined. Without it, an approval-gated thread with no
   * live grant sends no input from this phone.
   */
  readonly requestApproval?: (request: AppleActionRequest) => Promise<string | undefined>;
  /**
   * Called while a finger is on the screen, so the list around the view can
   * stop scrolling and leave a swipe to the device.
   */
  readonly onTouchingScreen?: (touching: boolean) => void;
}

type Setup =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "ready"; readonly simulators: ReadonlyArray<AppleSimulatorRecord> };

interface Size {
  readonly width: number;
  readonly height: number;
}

type LiveView =
  | { readonly status: "off" }
  | { readonly status: "connecting" }
  | {
      readonly status: "live";
      readonly screen: Size;
      /** Which way the Simulator sat when the view began, as the host said. */
      readonly orientation?: "portrait" | "landscape";
      readonly frame?: { readonly src: string; readonly size?: Size };
    }
  | { readonly status: "ended"; readonly message: string };

/** The host learns of a new grant or Simulator on its own cadence; this keeps up while open. */
const SNAPSHOT_POLL_MS = 5_000;
/**
 * Every view opens with a picture of the screen as it is. One that has shown
 * none by now will not, since a still screen sends nothing more.
 */
const FIRST_PICTURE_MS = 5_000;
/** How long the host gets to read the screen a fold lit before the view is asked for again. */
const NEW_SCREEN_MS = 300;

/**
 * A checkout thread's Simulator on the phone: the booted Simulators to choose
 * from, the chosen one's screen as the host streams it, and taps, swipes,
 * typing, and Home sent back to it.
 *
 * The picture is the host's. A touch is turned into a point in the device's
 * own pixels and the host places it; whether input is allowed at all is the
 * host's decision on every request, which this view only mirrors so it never
 * sends what would be refused.
 */
export function SimulatorSurfacePanel(props: SimulatorSurfacePanelProps) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { transport, thread, requestApproval, onTouchingScreen } = props;
  const client = useMemo(() => createMobileAppleToolchainClient(transport), [transport]);
  const scope = useMemo<SimulatorThreadScope>(
    () => ({
      authority: {
        hostId: LOCAL_TOOL_HOST_ID,
        mode: THREAD_ROUTE.checkout,
        projectId: thread.projectId,
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" },
      },
      threadId: thread.id,
      checkoutId: thread.checkoutId,
    }),
    [thread.checkoutId, thread.id, thread.projectId, thread.providerInstanceId],
  );
  const [setup, setSetup] = useState<Setup>({ status: "loading" });
  const [setupAttempt, setSetupAttempt] = useState(0);
  const [runtime, setRuntime] = useState<AppleRuntimeSnapshot>();
  const [chosen, setChosen] = useState<string>();
  const [live, setLive] = useState<LiveView>({ status: "off" });
  const [viewAttempt, setViewAttempt] = useState(0);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [typedText, setTypedText] = useState("");
  // The host opens a grant when Allow input succeeds, and the snapshot that
  // reports it can lag behind; remembering it here skips only what the host
  // already admits.
  const rememberedGrants = useRef(new Map<string, number>());
  const [, setGrantEpoch] = useState(0);
  const inputFlight = useRef(Promise.resolve());
  const touchDown = useRef<TouchSample | undefined>(undefined);
  const holding = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // A live frame leaves the screen as soon as the app does, so the app
  // switcher never keeps a picture of the device, and the stream stops with it.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => subscription.remove();
  }, []);

  // A view closed while a finger was down must not leave the list around it frozen.
  useEffect(() => () => onTouchingScreen?.(false), [onTouchingScreen]);
  // Nor may a finger resting then become a hold on a Simulator no longer shown.
  useEffect(
    () => () => {
      if (holding.current !== undefined) clearTimeout(holding.current);
    },
    [],
  );

  useEffect(() => {
    const abort = new AbortController();
    const signal = abort.signal;
    setSetup({ status: "loading" });
    void (async () => {
      const listed = await listMobileThreadDirectory({
        transport,
        scope: {
          mode: THREAD_ROUTE.checkout,
          threadId: String(scope.threadId),
          checkoutId: String(scope.checkoutId),
        },
        signal,
      });
      if (signal.aborted) return;
      if (listed.status !== "ready") {
        setSetup({ status: "failed", message: listed.message });
        return;
      }
      const projectPath = appleProjectAtRoot(listed.files);
      if (projectPath === undefined) {
        setSetup({
          status: "failed",
          message: t("This thread's checkout has no Xcode project at its root."),
        });
        return;
      }
      try {
        // Discovery is what makes the host list its Simulators for the thread.
        const discovery = await client.discover(
          simulatorDiscoveryRequest({
            scope,
            projectPath,
            actionId: globalThis.crypto.randomUUID(),
            correlationId: globalThis.crypto.randomUUID(),
          }),
          signal,
        );
        const snapshot = await client.snapshot(snapshotRequest(scope), signal);
        if (signal.aborted) return;
        setRuntime(snapshot);
        setSetup({ status: "ready", simulators: discovery.simulators });
      } catch (cause) {
        if (signal.aborted) return;
        setSetup({ status: "failed", message: failureMessage(cause) });
      }
    })();
    return () => abort.abort();
  }, [client, scope, setupAttempt, transport]);

  const ready = setup.status === "ready";
  useEffect(() => {
    if (!ready || !appActive) return;
    const abort = new AbortController();
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void client
        .snapshot(snapshotRequest(scope), abort.signal)
        .then((next) => {
          if (!abort.signal.aborted) {
            setRuntime((previous) => (samePolledValue(previous, next) ? previous : next));
          }
        })
        // A poll that fails leaves the last good snapshot; the next one tries again.
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, SNAPSHOT_POLL_MS);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [appActive, client, ready, scope]);

  const simulators =
    runtime !== undefined && runtime.simulators.length > 0
      ? runtime.simulators
      : setup.status === "ready"
        ? setup.simulators
        : [];
  const booted = simulators.filter((simulator) => simulator.state === "booted");
  const shownId = shownSimulatorId({
    simulators: simulators.map((simulator) => ({
      simulatorId: String(simulator.simulatorId),
      state: simulator.state,
    })),
    ...(chosen === undefined ? {} : { chosen }),
    ...(runtime?.paneOpenRequest === undefined
      ? {}
      : { requested: String(runtime.paneOpenRequest.simulatorId) }),
  });
  const shown = simulators.find((simulator) => String(simulator.simulatorId) === shownId);

  useEffect(() => {
    if (!ready || shown === undefined || !appActive) {
      setLive({ status: "off" });
      return;
    }
    const abort = new AbortController();
    // Set when this view is left: its frames end then, and that is no ending to report.
    let left = false;
    setLive({ status: "connecting" });
    void (async () => {
      const watch = await client.watchScreen(
        {
          kind: "apple-screen-stream-request",
          ...scope,
          simulatorId: shown.simulatorId,
        },
        abort.signal,
      );
      if (left) return;
      if (watch.status === "failed") {
        // The host's own words: no desktop app on the Mac, a Simulator that is
        // not booted, or a refusal.
        setLive({ status: "ended", message: watch.message });
        return;
      }
      const started = watch.orientation === undefined ? {} : { orientation: watch.orientation };
      setLive({ status: "live", screen: watch.screen, ...started });
      let ending = t("The live view stopped.");
      const noPicture = setTimeout(() => {
        ending = t("The live view showed no picture.");
        abort.abort();
      }, FIRST_PICTURE_MS);
      // Skip identical consecutive JPEG frames and coalesce bursts faster than
      // one animation frame so base64 encoding and state updates never pile up.
      let lastBytes: Uint8Array | undefined;
      let pendingBytes: Uint8Array | undefined;
      let frameRaf: number | undefined;
      let lastCommittedAt = 0;
      let firstSize: Size | undefined;
      let otherScreen = false;
      const commitFrame = (jpeg: Uint8Array) => {
        lastBytes = jpeg;
        lastCommittedAt = Date.now();
        const size = jpegSize(jpeg);
        // The size the view opened with is the size a touch is measured by. A
        // Simulator that folds lights another screen, so its view is asked for
        // again once the host has had time to read the new one.
        if (otherScreen) return;
        if (firstSize !== undefined && size !== undefined && !sameScreen(firstSize, size)) {
          otherScreen = true;
          setLive({ status: "connecting" });
          setTimeout(() => {
            if (!left) setViewAttempt((value) => value + 1);
          }, NEW_SCREEN_MS);
          return;
        }
        firstSize ??= size;
        setLive({
          status: "live",
          screen: watch.screen,
          ...started,
          frame: { src: jpegDataUrl(jpeg), ...(size === undefined ? {} : { size }) },
        });
      };
      for await (const jpeg of watch.frames) {
        if (abort.signal.aborted) break;
        clearTimeout(noPicture);
        if (sameBytes(lastBytes, jpeg)) continue;
        const canDefer =
          typeof requestAnimationFrame === "function" &&
          lastCommittedAt > 0 &&
          Date.now() - lastCommittedAt < 16;
        if (!canDefer) {
          if (frameRaf !== undefined && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(frameRaf);
            frameRaf = undefined;
          }
          pendingBytes = undefined;
          commitFrame(jpeg);
        } else {
          pendingBytes = jpeg;
          if (frameRaf === undefined) {
            frameRaf = requestAnimationFrame(() => {
              frameRaf = undefined;
              const next = pendingBytes;
              pendingBytes = undefined;
              if (!abort.signal.aborted && next !== undefined && !sameBytes(lastBytes, next)) {
                commitFrame(next);
              }
            });
          }
        }
      }
      if (frameRaf !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRaf);
      }
      if (
        !abort.signal.aborted &&
        pendingBytes !== undefined &&
        !sameBytes(lastBytes, pendingBytes)
      ) {
        commitFrame(pendingBytes);
      }
      clearTimeout(noPicture);
      // The host or the connection stopped the frames. The view does not
      // reconnect on its own: the person decides, with Reconnect.
      if (!left && !otherScreen) setLive({ status: "ended", message: ending });
    })();
    return () => {
      left = true;
      abort.abort();
    };
  }, [appActive, client, ready, scope, shown?.simulatorId, viewAttempt]);

  const grantLive =
    shownId !== undefined &&
    (appleInputGrantIsLive(runtime, shownId, Date.now()) ||
      (rememberedGrants.current.get(shownId) ?? 0) > Date.now());
  const access = simulatorInputAccess({
    actsAsHostPerson: props.actsAsHostPerson,
    ...(props.accessLevel === undefined ? {} : { accessLevel: props.accessLevel }),
    executionPolicy: thread.executionPolicy,
    grantLive,
    canAskApproval: requestApproval !== undefined,
    actsWithoutAsking: runtime?.capabilities?.actsWithoutAsking === true,
  });

  const screen = live.status === "live" ? screenFacing(live.screen, live.frame?.size) : undefined;
  const orientation =
    runtime?.orientations?.find((entry) => String(entry.simulatorId) === shownId)?.orientation ??
    (live.status === "live" ? live.orientation : undefined);
  const currentTarget = useRemoteTarget({
    surface: "simulator",
    report: props.onTarget,
    name: shown?.name,
    connected: appActive && live.status === "live" && access.kind !== "closed",
    control: access.kind === "open",
    scope: JSON.stringify([
      thread.id,
      thread.checkoutId,
      shownId,
      viewAttempt,
      orientation,
      screen?.width,
      screen?.height,
      stage.width,
      stage.height,
    ]),
  });
  useEffect(() => {
    touchDown.current = undefined;
    if (holding.current !== undefined) clearTimeout(holding.current);
    onTouchingScreen?.(false);
  }, [currentTarget, onTouchingScreen]);
  useEffect(() => setTypedText(""), [shownId]);

  const send = useCallback(
    async (request: AppleActionRequest) => {
      // Inputs land in the order they were made.
      const previous = inputFlight.current;
      let release = () => {};
      inputFlight.current = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      if (!currentTarget()) {
        release();
        return false;
      }
      setBusy(true);
      setMessage(undefined);
      try {
        const evidence = await client.execute(request);
        if (evidence.outcome !== "succeeded") {
          setMessage(t("The Mac could not do that on the Simulator."));
          return false;
        }
        return true;
      } catch (cause) {
        setMessage(failureMessage(cause));
        return false;
      } finally {
        setBusy(false);
        release();
      }
    },
    [client, currentTarget],
  );

  const sendInput = (intent: Exclude<SimulatorInputIntent, { readonly kind: "open-input" }>) => {
    // Nothing is sent that the host would refuse; the person is told why instead.
    if (access.kind !== "open") {
      setMessage(access.reason);
      return;
    }
    if (shownId === undefined || !currentTarget()) return;
    void send(
      simulatorActionRequest({
        scope,
        simulatorId: shownId,
        intent,
        actionId: globalThis.crypto.randomUUID(),
        correlationId: globalThis.crypto.randomUUID(),
      }),
    );
  };

  const allowInput = useCallback(async () => {
    if (requestApproval === undefined || shownId === undefined) return;
    setMessage(undefined);
    const asked = simulatorActionRequest({
      scope,
      simulatorId: shownId,
      intent: { kind: "open-input" },
      actionId: globalThis.crypto.randomUUID(),
      correlationId: globalThis.crypto.randomUUID(),
    });
    let approvalId: string | undefined;
    try {
      approvalId = await requestApproval(asked);
    } catch {
      approvalId = undefined;
    }
    if (approvalId === undefined) {
      setMessage(t("Nothing ran, because it wasn't approved."));
      return;
    }
    // The approval is bound to the request's ids as well as its action, so
    // the request that runs is the one confirmed; one with new ids would be
    // refused.
    if (
      await send(decodeAppleActionRequest({ ...asked, approval: { kind: "approved", approvalId } }))
    ) {
      rememberedGrants.current.set(shownId, Date.now() + APPLE_INPUT_GRANT_MS);
      setGrantEpoch(Date.now());
    }
  }, [requestApproval, scope, send, shownId]);

  const touchAt = (event: GestureResponderEvent): TouchSample => ({
    x: event.nativeEvent.locationX,
    y: event.nativeEvent.locationY,
    atMs: Date.now(),
  });
  const touching = (value: boolean) => onTouchingScreen?.(value);
  const stopHolding = () => {
    if (holding.current !== undefined) clearTimeout(holding.current);
    holding.current = undefined;
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { gap: mobileSpacing.xs, paddingHorizontal: mobileSpacing.md },
        note: { ...mobileTypography.caption, color: colors.textSecondary },
        status: { ...mobileTypography.caption, color: colors.textTertiary },
        message: { ...mobileTypography.caption, color: colors.danger },
        actionsRow: { flexDirection: "row", gap: mobileSpacing.sm, alignItems: "center" },
        actionButton: {
          ...mobileTypography.caption,
          color: colors.accent,
          paddingVertical: mobileSpacing.xs,
        },
        simulatorRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingVertical: mobileSpacing.xs,
        },
        simulatorName: { ...mobileTypography.caption, color: colors.textPrimary },
        simulatorChosen: { ...mobileTypography.caption, color: colors.accent },
        stage: {
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.edge,
          overflow: "hidden",
          backgroundColor: colors.instrumentWell,
          height: Math.max(240, Math.round(windowHeight * 0.6)),
          justifyContent: "center",
        },
        picture: { width: "100%", height: "100%" },
        empty: {
          ...mobileTypography.caption,
          color: colors.textTertiary,
          padding: mobileSpacing.md,
          textAlign: "center",
        },
        textRow: { flexDirection: "row", gap: mobileSpacing.xs, alignItems: "center" },
        textInput: {
          ...mobileTypography.caption,
          flex: 1,
          borderWidth: 1,
          borderColor: colors.edge,
          borderRadius: radii.sm,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          color: colors.textPrimary,
          backgroundColor: colors.instrumentWell,
        },
      }),
    [colors, windowHeight],
  );

  if (setup.status === "loading") {
    return (
      <View style={styles.panel} testID="mobile-simulator-surface">
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.status}>{t("Finding this thread's Simulators…")}</Text>
      </View>
    );
  }
  if (setup.status === "failed") {
    return (
      <View style={styles.panel} testID="mobile-simulator-surface">
        <Text style={styles.status}>{tShared(setup.message)}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setSetupAttempt((value) => value + 1)}
          testID="mobile-simulator-surface-retry"
        >
          <Text style={styles.actionButton}>{t("Try again")}</Text>
        </Pressable>
      </View>
    );
  }

  const turned = screen !== undefined && pictureIsTurned(orientation, screen);
  const turnedPicture = turned
    ? drawnScreenIn(stage, { width: screen.height, height: screen.width })
    : undefined;

  return (
    <View style={styles.panel} testID="mobile-simulator-surface">
      <Text style={styles.note} testID="mobile-simulator-surface-note">
        {access.kind === "open" ? SIMULATOR_INPUT_NOTE : tShared(access.reason)}
      </Text>
      {access.kind === "ask" && shownId !== undefined && live.status === "live" ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void allowInput()}
          testID="mobile-simulator-surface-allow-input"
        >
          <Text style={styles.actionButton}>{t("Allow input")}</Text>
        </Pressable>
      ) : null}
      {booted.length === 0 ? (
        <Text style={styles.status}>{t("No Simulator is running for this thread.")}</Text>
      ) : (
        <View testID="mobile-simulator-surface-list">
          {booted.map((simulator) => {
            const id = String(simulator.simulatorId);
            const selected = id === shownId;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected }}
                key={id}
                onPress={() => setChosen(id)}
                style={styles.simulatorRow}
                testID={`mobile-simulator-surface-choose-${id}`}
              >
                <Text style={styles.simulatorName}>
                  {simulator.name} · {simulator.runtimeVersion}
                </Text>
                {selected ? <Text style={styles.simulatorChosen}>{t("Showing")}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      )}
      {booted.length > 1 && shownId === undefined ? (
        <Text style={styles.status}>{t("Choose a Simulator to watch.")}</Text>
      ) : null}
      {shown === undefined ? null : (
        <View
          onLayout={(event) => setStage(event.nativeEvent.layout)}
          onMoveShouldSetResponder={() => live.status === "live"}
          onResponderGrant={(event) => {
            const down = touchAt(event);
            touchDown.current = down;
            touching(true);
            stopHolding();
            if (runtime?.capabilities?.longPress !== true || access.kind !== "open") return;
            // Sent while the finger still rests, so the device answers a hold
            // when a person expects it to rather than after they let go.
            holding.current = setTimeout(() => {
              holding.current = undefined;
              touchDown.current = undefined;
              if (screen === undefined) return;
              const held = simulatorGestureFrom(down, down, stage, screen, turned);
              if (held?.kind === "tap") sendInput({ kind: "long-press", point: held.point });
            }, HOLD_AFTER_MS);
          }}
          onResponderMove={(event) => {
            const down = touchDown.current;
            if (down !== undefined && hasMoved(down, touchAt(event))) stopHolding();
          }}
          onResponderRelease={(event) => {
            touching(false);
            stopHolding();
            const down = touchDown.current;
            touchDown.current = undefined;
            if (access.kind !== "open") {
              setMessage(access.reason);
              return;
            }
            if (down === undefined || screen === undefined) return;
            const gesture = simulatorGestureFrom(down, touchAt(event), stage, screen, turned);
            if (gesture === undefined) return;
            sendInput(
              gesture.kind === "tap"
                ? { kind: "tap", point: gesture.point }
                : {
                    kind: "swipe",
                    from: gesture.from,
                    to: gesture.to,
                    durationMs: gesture.durationMs,
                  },
            );
          }}
          onResponderTerminate={() => {
            // Something else took the finger; half a gesture is not sent.
            stopHolding();
            touchDown.current = undefined;
            touching(false);
          }}
          // A swipe that drifts must stay on the device, not turn into a scroll.
          onResponderTerminationRequest={() => false}
          onStartShouldSetResponder={() => live.status === "live"}
          style={styles.stage}
          testID="mobile-simulator-surface-stage"
        >
          {!appActive ? (
            <Text style={styles.empty}>
              {t("The live view pauses while Octant is in the background.")}
            </Text>
          ) : live.status === "live" && live.frame !== undefined ? (
            // The picture takes no touches itself, so every touch is measured
            // against the stage the gesture math knows.
            <View pointerEvents="none" style={styles.picture}>
              <Image
                accessibilityIgnoresInvertColors
                accessibilityLabel={t`The screen of ${shown.name}`}
                resizeMode={turnedPicture === undefined ? "contain" : "stretch"}
                source={{ uri: live.frame.src }}
                style={
                  turnedPicture === undefined
                    ? styles.picture
                    : {
                        // The portrait frame, sized to the landscape box it
                        // fills once turned a quarter clockwise about its centre.
                        position: "absolute",
                        width: turnedPicture.height,
                        height: turnedPicture.width,
                        left: turnedPicture.left + (turnedPicture.width - turnedPicture.height) / 2,
                        top: turnedPicture.top + (turnedPicture.height - turnedPicture.width) / 2,
                        transform: [{ rotate: "90deg" }],
                      }
                }
                {...(turnedPicture === undefined
                  ? {}
                  : { testID: "mobile-simulator-surface-turned" })}
              />
            </View>
          ) : live.status === "ended" ? (
            <View>
              <Text style={styles.empty}>{tShared(live.message)}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setViewAttempt((value) => value + 1)}
                testID="mobile-simulator-surface-reconnect"
              >
                <Text style={[styles.actionButton, { textAlign: "center" }]}>{t("Reconnect")}</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={styles.empty}>{t("Connecting to the Simulator…")}</Text>
          )}
        </View>
      )}
      {shown === undefined || live.status !== "live" || access.kind !== "open" ? null : (
        <>
          <View style={styles.actionsRow}>
            <Pressable
              accessibilityLabel={t`Press Home on ${shown.name}`}
              accessibilityRole="button"
              onPress={() => sendInput({ kind: "key-press", key: "home" })}
              testID="mobile-simulator-surface-home"
            >
              <Text style={styles.actionButton}>{t("Home")}</Text>
            </Pressable>
          </View>
          <View style={styles.textRow}>
            <TextInput
              accessibilityLabel={t`Type into ${shown.name}`}
              onChangeText={setTypedText}
              placeholder={t("Type into the Simulator")}
              style={styles.textInput}
              testID="mobile-simulator-surface-text-input"
              value={typedText}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const text = typedText.slice(0, MAX_SIMULATOR_TEXT_LENGTH);
                if (text.trim().length === 0) return;
                setTypedText("");
                sendInput({ kind: "type-text", text });
              }}
              testID="mobile-simulator-surface-text-send"
            >
              <Text style={styles.actionButton}>{t("Type")}</Text>
            </Pressable>
          </View>
        </>
      )}
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
      {message === undefined ? null : (
        <Text style={styles.message} testID="mobile-simulator-surface-message">
          {tShared(message)}
        </Text>
      )}
    </View>
  );
}

/** Whether two pictures are of one screen, which may have turned between them. */
function sameScreen(first: Size, next: Size): boolean {
  return (
    (first.width === next.width && first.height === next.height) ||
    (first.width === next.height && first.height === next.width)
  );
}

function sameBytes(left: Uint8Array | undefined, right: Uint8Array): boolean {
  if (left === undefined || left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function snapshotRequest(scope: SimulatorThreadScope) {
  return { kind: "apple-snapshot-request" as const, ...scope };
}

function failureMessage(cause: unknown): string {
  if (cause instanceof AppleToolchainClientFailure) return cause.message;
  return t("The Mac did not answer.");
}
