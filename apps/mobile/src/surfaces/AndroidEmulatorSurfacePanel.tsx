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
import {
  AndroidToolchainClientFailure,
  createMobileAndroidToolchainClient,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeAndroidDiscoveryRequest,
  decodeAndroidEmulatorId,
  decodeAndroidEmulatorRequest,
  LOCAL_TOOL_HOST_ID,
  type ThreadWithCheckout,
  type DeviceAccessLevel,
} from "@octant/contracts";
import type {
  AndroidEmulatorRecord,
  AndroidEmulatorRequest,
  AndroidRuntimeSnapshot,
} from "@octant/contracts/android-toolchain";
import {
  androidInputGrantIsLive,
  decidesCodeEffectsByApproval,
  isAndroidEmulatorInputKind,
} from "@octant/domain";
import { radii, useTheme } from "../../design-system";
import { samePolledValue } from "../runtime/usePolledResource";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text, TextInput } from "../ui/Text";
import {
  jpegDataUrl,
  jpegSize,
  MAX_SIMULATOR_TEXT_LENGTH,
  screenFacing,
  simulatorGestureFrom,
  simulatorInputAccess,
  type SimulatorGesture,
  type TouchSample,
} from "./simulatorSurfacePresentation";
import { t, tShared } from "../language/translate";
import { useRemoteTarget, type ReportRemoteTarget } from "./useRemoteTarget";

export interface AndroidEmulatorSurfacePanelProps {
  readonly onTarget?: ReportRemoteTarget;
  readonly transport: MobileRemoteTransport;
  readonly thread: Pick<
    ThreadWithCheckout,
    "id" | "checkoutId" | "projectId" | "providerInstanceId" | "executionPolicy"
  >;
  readonly actsAsHostPerson: boolean;
  readonly accessLevel?: DeviceAccessLevel;
  readonly requestApproval?: (request: AndroidEmulatorRequest) => Promise<string | undefined>;
  readonly onTouchingScreen?: (touching: boolean) => void;
}

type Setup =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "ready"; readonly emulators: ReadonlyArray<AndroidEmulatorRecord> };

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
      readonly frame?: { readonly src: string; readonly size?: Size };
    }
  | { readonly status: "ended"; readonly message: string };

const SNAPSHOT_POLL_MS = 5_000;
const FIRST_PICTURE_MS = 5_000;
const ANDROID_ACTION_TIMEOUT_MS = 30_000;
const MOBILE_USER_ACTOR = {
  kind: "local-user" as const,
  actorId: "00000000-0000-4000-8000-000000000000",
};

/**
 * Attaches an approval ID to the exact `AndroidEmulatorRequest` whose digest
 * the host hashed into its approval challenge, preserving `actionId` and
 * `correlationId` unchanged.
 */
export function withAndroidRequestApproval(
  request: AndroidEmulatorRequest,
  approvalId: string,
): AndroidEmulatorRequest {
  return decodeAndroidEmulatorRequest({
    ...request,
    approval: { kind: "approved", approvalId },
  });
}

/**
 * Maps a resolved touch gesture into the exact Android emulator contract
 * payload (`point` + `toPoint` for swipes, `point` for taps).
 */
export function androidActionPayloadFromGesture(gesture: SimulatorGesture):
  | { readonly kind: "tap"; readonly point: { readonly x: number; readonly y: number } }
  | {
      readonly kind: "swipe";
      readonly point: { readonly x: number; readonly y: number };
      readonly toPoint: { readonly x: number; readonly y: number };
      readonly durationMs: number;
    } {
  if (gesture.kind === "tap") {
    return { kind: "tap", point: gesture.point };
  }
  return {
    kind: "swipe",
    point: gesture.from,
    toPoint: gesture.to,
    durationMs: gesture.durationMs,
  };
}

/**
 * A checkout thread's Android emulator on the phone: discovers booted emulators,
 * streams the live screen on `colors.instrumentWell`, and sends taps, swipes,
 * typing, Rotate, Home, and Back under the thread's access posture.
 */
export function AndroidEmulatorSurfacePanel(props: AndroidEmulatorSurfacePanelProps) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { transport, thread, requestApproval, onTouchingScreen } = props;
  const client = useMemo(() => createMobileAndroidToolchainClient(transport), [transport]);
  const authority = useMemo(
    () => ({
      hostId: LOCAL_TOOL_HOST_ID,
      mode: THREAD_ROUTE.checkout,
      projectId: thread.projectId,
      providerInstanceId: thread.providerInstanceId,
      extension: { kind: "core" as const },
    }),
    [thread.projectId, thread.providerInstanceId],
  );

  const [setup, setSetup] = useState<Setup>({ status: "loading" });
  const [snapshot, setSnapshot] = useState<AndroidRuntimeSnapshot | undefined>();
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [live, setLive] = useState<LiveView>({ status: "off" });
  const [appHidden, setAppHidden] = useState(() => AppState.currentState !== "active");
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [frameBox, setFrameBox] = useState<Size>({ width: 0, height: 0 });
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [rotatedLandscape, setRotatedLandscape] = useState(false);
  const [grantClockTick, setGrantClockTick] = useState(0);
  const touchStart = useRef<TouchSample | undefined>(undefined);
  const lastTouch = useRef<TouchSample | undefined>(undefined);
  const snapshotGenRef = useRef(0);
  const snapshotAbortRef = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppHidden(state !== "active");
    });
    return () => subscription.remove();
  }, []);

  // Sequenced & abortable snapshot read so an older background poll can never
  // overwrite a newer post-approval snapshot.
  const readSnapshot = useCallback(
    async (outerSignal?: AbortSignal) => {
      snapshotAbortRef.current?.abort();
      const mine = ++snapshotGenRef.current;
      const controller = new AbortController();
      snapshotAbortRef.current = controller;
      const onOuterAbort = () => controller.abort();
      if (outerSignal !== undefined) {
        if (outerSignal.aborted) {
          controller.abort();
          return undefined;
        }
        outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
      try {
        const next = await client.snapshot(
          {
            kind: "android-snapshot-request",
            authority,
            threadId: thread.id,
            checkoutId: thread.checkoutId,
          },
          controller.signal,
        );
        if (controller.signal.aborted || snapshotGenRef.current !== mine) return undefined;
        setSnapshot((previous) => (samePolledValue(previous, next) ? previous : next));
        return next;
      } finally {
        outerSignal?.removeEventListener("abort", onOuterAbort);
        if (snapshotAbortRef.current === controller) {
          snapshotAbortRef.current = undefined;
        }
      }
    },
    [authority, client, thread.checkoutId, thread.id],
  );

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const discoveryRequest = decodeAndroidDiscoveryRequest({
          actionId: globalThis.crypto.randomUUID(),
          correlationId: globalThis.crypto.randomUUID(),
          authority,
          threadId: thread.id,
          checkoutId: thread.checkoutId,
        });
        const [discovery] = await Promise.all([
          client.discover(discoveryRequest, signal),
          readSnapshot(signal),
        ]);
        if (signal?.aborted) return;
        setSetup({ status: "ready", emulators: discovery.emulators });
      } catch (cause) {
        if (signal?.aborted) return;
        setSetup({
          status: "failed",
          message:
            cause instanceof AndroidToolchainClientFailure
              ? cause.message
              : t("Android emulators could not be reached on this computer."),
        });
      }
    },
    [authority, client, readSnapshot, thread.checkoutId, thread.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => {
      controller.abort();
      snapshotAbortRef.current?.abort();
    };
  }, [refresh]);

  // Guarded non-overlapping snapshot polling with cancellation on unmount/hide.
  useEffect(() => {
    if (appHidden || setup.status !== "ready") return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (disposed) return;
      try {
        await readSnapshot();
      } catch {
        // Keep last snapshot; next scheduled poll retries.
      }
      if (!disposed) {
        timer = setTimeout(() => void poll(), SNAPSHOT_POLL_MS);
      }
    };
    timer = setTimeout(() => void poll(), SNAPSHOT_POLL_MS);
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      snapshotAbortRef.current?.abort();
    };
  }, [appHidden, readSnapshot, setup.status]);

  const booted = useMemo(
    () =>
      setup.status === "ready"
        ? setup.emulators.filter((emulator) => emulator.state === "booted")
        : [],
    [setup],
  );
  const shownId = useMemo(() => {
    if (selectedId !== undefined && booted.some((e) => String(e.emulatorId) === selectedId)) {
      return selectedId;
    }
    return booted[0] === undefined ? undefined : String(booted[0].emulatorId);
  }, [booted, selectedId]);

  useEffect(() => {
    if (appHidden || shownId === undefined) {
      setLive({ status: "off" });
      return;
    }
    const controller = new AbortController();
    let timedOut = false;
    setLive({ status: "connecting" });
    let firstFrameTimer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const watch = await client.watchScreen(
        {
          kind: "android-screen-stream-request",
          authority,
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          emulatorId: decodeAndroidEmulatorId(shownId),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (watch.status !== "watching") {
        setLive({ status: "ended", message: watch.message });
        return;
      }
      setLive({ status: "live", screen: watch.screen });
      firstFrameTimer = setTimeout(() => {
        if (!controller.signal.aborted) {
          timedOut = true;
          controller.abort();
          setLive({ status: "ended", message: t("No frame arrived from the emulator yet.") });
        }
      }, FIRST_PICTURE_MS);
      try {
        for await (const bytes of watch.frames) {
          if (controller.signal.aborted) break;
          if (firstFrameTimer !== undefined) {
            clearTimeout(firstFrameTimer);
            firstFrameTimer = undefined;
          }
          const size = jpegSize(bytes);
          setLive((current) =>
            current.status === "live"
              ? {
                  ...current,
                  frame: {
                    src: jpegDataUrl(bytes),
                    ...(size === undefined ? {} : { size }),
                  },
                }
              : current,
          );
        }
        if (!controller.signal.aborted && !timedOut) {
          setLive({ status: "ended", message: t("The emulator screen stream closed.") });
        }
      } catch {
        if (!controller.signal.aborted && !timedOut) {
          setLive({ status: "ended", message: t("The emulator screen stream stopped.") });
        }
      }
    })();
    return () => {
      if (firstFrameTimer !== undefined) clearTimeout(firstFrameTimer);
      controller.abort();
    };
  }, [appHidden, authority, client, shownId, streamAttempt, thread.checkoutId, thread.id]);

  // Re-evaluate grant expiry right when the active grant expires even if
  // later snapshot polls fail and keep the same snapshot object identity.
  const activeGrantExpiryMs = useMemo(() => {
    if (shownId === undefined) return undefined;
    const now = Date.now();
    let latest: number | undefined;
    for (const grant of snapshot?.inputGrants ?? []) {
      if (String(grant.emulatorId) !== shownId) continue;
      const ms = Date.parse(grant.expiresAt);
      if (Number.isFinite(ms) && ms > now && (latest === undefined || ms > latest)) {
        latest = ms;
      }
    }
    return latest;
  }, [grantClockTick, shownId, snapshot]);

  useEffect(() => {
    if (activeGrantExpiryMs === undefined) return;
    const delay = Math.max(0, activeGrantExpiryMs - Date.now()) + 25;
    const timer = setTimeout(() => setGrantClockTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [activeGrantExpiryMs]);

  const inputGrantLive =
    shownId === undefined ? false : androidInputGrantIsLive(snapshot, shownId, Date.now());

  const access = simulatorInputAccess({
    executionPolicy: thread.executionPolicy,
    actsAsHostPerson: props.actsAsHostPerson,
    ...(props.accessLevel === undefined ? {} : { accessLevel: props.accessLevel }),
    grantLive: inputGrantLive,
    canAskApproval: requestApproval !== undefined,
    actsWithoutAsking: snapshot?.capabilities?.actsWithoutAsking === true,
  });

  const screen = live.status === "live" ? screenFacing(live.screen, live.frame?.size) : undefined;
  const currentTarget = useRemoteTarget({
    surface: "android",
    report: props.onTarget,
    name: booted.find((device) => String(device.emulatorId) === shownId)?.name,
    connected: !appHidden && live.status === "live" && access.kind !== "closed",
    control: access.kind === "open",
    scope: JSON.stringify([
      thread.id,
      thread.checkoutId,
      shownId,
      streamAttempt,
      rotatedLandscape,
      screen?.width,
      screen?.height,
      frameBox.width,
      frameBox.height,
    ]),
  });
  useEffect(() => {
    touchStart.current = undefined;
    lastTouch.current = undefined;
    return () => onTouchingScreen?.(false);
  }, [currentTarget, onTouchingScreen]);
  useEffect(() => {
    setTyped("");
    setRotatedLandscape(false);
  }, [shownId]);

  const buildRequest = (payload: Record<string, unknown>): AndroidEmulatorRequest =>
    decodeAndroidEmulatorRequest({
      actionId: globalThis.crypto.randomUUID(),
      correlationId: globalThis.crypto.randomUUID(),
      authority,
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      emulatorId: shownId,
      timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      requestedBy: MOBILE_USER_ACTOR,
      approval: { kind: "not-required" },
      ...payload,
    });

  const runAction = async (
    payload: Record<string, unknown> & { readonly kind: AndroidEmulatorRequest["kind"] },
  ) => {
    if (shownId === undefined || sending || access.kind === "closed" || !currentTarget()) return;
    setSending(true);
    setNotice(undefined);
    try {
      const needsApproval =
        decidesCodeEffectsByApproval(thread.executionPolicy) &&
        snapshot?.capabilities?.actsWithoutAsking !== true;
      const isInputAction = isAndroidEmulatorInputKind(payload.kind);

      if (isInputAction) {
        const grantLiveNow = androidInputGrantIsLive(snapshot, shownId, Date.now());
        if (needsApproval && !grantLiveNow) {
          if (requestApproval === undefined) {
            setNotice(t("Approve emulator input on the computer first."));
            return;
          }
          const openReq = buildRequest({ kind: "open-input" });
          const approvalId = await requestApproval(openReq);
          if (approvalId === undefined || !currentTarget()) return;
          const opened = await client.execute(withAndroidRequestApproval(openReq, approvalId));
          if (opened.outcome !== "succeeded") {
            setNotice(
              opened.diagnostics[0]?.message ?? t("The computer did not allow emulator input."),
            );
            return;
          }
          // Read the authoritative input grant expiry from the host snapshot.
          await readSnapshot().catch(() => undefined);
        }
        if (!currentTarget()) return;
        const evidence = await client.execute(buildRequest(payload));
        if (evidence.outcome !== "succeeded") {
          setNotice(
            evidence.diagnostics[0]?.message ?? t("The emulator did not accept that action."),
          );
        }
        return;
      }

      // Non-input side effects (such as `rotate`) are outside the input grant
      // and require an approval bound directly to that exact action below Full.
      let actionReq = buildRequest(payload);
      if (needsApproval) {
        if (requestApproval === undefined) {
          setNotice(t("Approve this emulator action on the computer first."));
          return;
        }
        const approvalId = await requestApproval(actionReq);
        if (approvalId === undefined) return;
        actionReq = withAndroidRequestApproval(actionReq, approvalId);
      }
      if (!currentTarget()) return;
      const evidence = await client.execute(actionReq);
      if (evidence.outcome !== "succeeded") {
        setNotice(
          evidence.diagnostics[0]?.message ?? t("The emulator did not accept that action."),
        );
      } else if (payload.kind === "rotate") {
        setRotatedLandscape((prev) => !prev);
      }
    } catch (cause) {
      setNotice(
        cause instanceof AndroidToolchainClientFailure
          ? cause.message
          : t("Could not send that action to the emulator."),
      );
    } finally {
      setSending(false);
    }
  };

  const handleTouch = (event: GestureResponderEvent, phase: "start" | "move" | "end") => {
    if (screen === undefined || access.kind === "closed") return;
    const sample: TouchSample = {
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
      atMs: Date.now(),
    };
    if (phase === "start") {
      touchStart.current = sample;
      lastTouch.current = sample;
      onTouchingScreen?.(true);
      return;
    }
    if (phase === "move") {
      lastTouch.current = sample;
      return;
    }
    onTouchingScreen?.(false);
    const start = touchStart.current;
    const end = lastTouch.current ?? sample;
    touchStart.current = undefined;
    lastTouch.current = undefined;
    if (start === undefined) return;
    const gesture = simulatorGestureFrom(start, end, frameBox, screen);
    if (gesture === undefined) return;
    void runAction(androidActionPayloadFromGesture(gesture));
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { gap: mobileSpacing.sm, padding: mobileSpacing.md },
        picker: { flexDirection: "row", flexWrap: "wrap", gap: mobileSpacing.xs },
        pill: {
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.control,
        },
        pillActive: {
          borderColor: colors.accent,
          backgroundColor: colors.selection,
        },
        pillLabel: { ...mobileTypography.caption, color: colors.textPrimary, fontWeight: "500" },
        stage: {
          width: "100%",
          height: Math.max(280, Math.min(520, Math.round(windowHeight * 0.52))),
          borderRadius: radii.md,
          overflow: "hidden",
          backgroundColor: colors.instrumentWell,
          alignItems: "center",
          justifyContent: "center",
        },
        image: { width: "100%", height: "100%" },
        controls: { flexDirection: "row", flexWrap: "wrap", gap: mobileSpacing.xs },
        button: {
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
        },
        buttonLabel: { ...mobileTypography.caption, color: colors.textPrimary, fontWeight: "500" },
        typeRow: { flexDirection: "row", gap: mobileSpacing.xs, alignItems: "center" },
        input: {
          flex: 1,
          minHeight: 38,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
        },
        note: { ...mobileTypography.caption, color: colors.textSecondary },
      }),
    [colors, windowHeight],
  );

  if (setup.status === "loading") {
    return (
      <View style={styles.wrap} testID="mobile-android-loading">
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.note}>{t("Checking Android emulators…")}</Text>
      </View>
    );
  }
  if (setup.status === "failed") {
    return (
      <View style={styles.wrap} testID="mobile-android-failed">
        <Text style={styles.note}>{tShared(setup.message)}</Text>
      </View>
    );
  }
  if (booted.length === 0) {
    return (
      <View style={styles.wrap} testID="mobile-android-empty">
        <Text style={styles.note}>{t("No Android emulator is running on this computer.")}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void refresh()}
          style={styles.button}
          testID="mobile-android-refresh"
        >
          <Text style={styles.buttonLabel}>{t("Check again")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.wrap} testID="mobile-android-surface">
      {booted.length > 1 ? (
        <View style={styles.picker}>
          {booted.map((emulator) => {
            const id = String(emulator.emulatorId);
            const active = id === shownId;
            return (
              <Pressable
                accessibilityRole="button"
                key={id}
                onPress={() => setSelectedId(id)}
                style={[styles.pill, active ? styles.pillActive : null]}
              >
                <Text style={styles.pillLabel}>{emulator.name}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setFrameBox({ width, height });
        }}
        onResponderGrant={(event) => handleTouch(event, "start")}
        onResponderMove={(event) => handleTouch(event, "move")}
        onResponderRelease={(event) => handleTouch(event, "end")}
        onResponderTerminate={() => {
          touchStart.current = undefined;
          lastTouch.current = undefined;
          onTouchingScreen?.(false);
        }}
        onStartShouldSetResponder={() => access.kind !== "closed" && live.status === "live"}
        style={styles.stage}
        testID="mobile-android-stage"
      >
        {live.status === "live" && live.frame !== undefined ? (
          <Image resizeMode="contain" source={{ uri: live.frame.src }} style={styles.image} />
        ) : live.status === "connecting" || live.status === "live" ? (
          <ActivityIndicator color={colors.accent} />
        ) : live.status === "ended" ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setStreamAttempt((count) => count + 1)}
            style={styles.button}
          >
            <Text style={styles.buttonLabel}>{t("Reconnect screen")}</Text>
          </Pressable>
        ) : null}
      </View>
      {access.kind === "closed" ? (
        <Text style={styles.note}>{tShared(access.reason)}</Text>
      ) : live.status !== "live" ? null : (
        <>
          <View style={styles.controls}>
            <Pressable
              accessibilityRole="button"
              disabled={sending}
              onPress={() => void runAction({ kind: "key-press", key: "back" })}
              style={styles.button}
              testID="mobile-android-key-back"
            >
              <Text style={styles.buttonLabel}>{t("Back")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={sending}
              onPress={() => void runAction({ kind: "key-press", key: "home" })}
              style={styles.button}
              testID="mobile-android-key-home"
            >
              <Text style={styles.buttonLabel}>{t("Home")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={sending}
              onPress={() =>
                void runAction({
                  kind: "rotate",
                  orientation: rotatedLandscape ? "portrait" : "landscape",
                })
              }
              style={styles.button}
              testID="mobile-android-rotate"
            >
              <Text style={styles.buttonLabel}>{t("Rotate")}</Text>
            </Pressable>
          </View>
          <View style={styles.typeRow}>
            <TextInput
              accessibilityLabel={t("Type into Android emulator")}
              editable={!sending}
              maxLength={MAX_SIMULATOR_TEXT_LENGTH}
              onChangeText={setTyped}
              placeholder={t("Type text to send…")}
              placeholderTextColor={colors.textTertiary}
              style={styles.input}
              value={typed}
            />
            <Pressable
              accessibilityRole="button"
              disabled={sending || typed.length === 0}
              onPress={() => {
                const value = typed;
                setTyped("");
                void runAction({ kind: "type-text", text: value });
              }}
              style={styles.button}
              testID="mobile-android-send-text"
            >
              <Text style={styles.buttonLabel}>{t("Send")}</Text>
            </Pressable>
          </View>
          {notice === undefined ? null : <Text style={styles.note}>{tShared(notice)}</Text>}
        </>
      )}
    </View>
  );
}
