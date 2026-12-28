import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";
import {
  createMobileDesktopPaneClient,
  type DesktopPaneClient,
} from "@octant/client-runtime/desktop-pane-client";
import type { MobileRemoteTransport, RemoteThreadSurfaceReach } from "@octant/client-runtime";
import {
  decodeDesktopPaneRequest,
  type DesktopLease,
  type DesktopLeaseId,
  type DesktopLeaseMode,
  type DesktopPaneAnswer,
  type DesktopPaneRequest,
  type DesktopViewId,
  type LeasableDesktopProvider,
} from "@octant/contracts";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import { drawnScreenIn } from "./simulatorSurfacePresentation";
import { t, tShared } from "../language/translate";
import { useRemoteTarget, type ReportRemoteTarget } from "./useRemoteTarget";

export interface DesktopSurfacePanelProps {
  readonly onTarget?: ReportRemoteTarget;
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: DesktopLeaseMode;
  readonly reach: RemoteThreadSurfaceReach;
  readonly onTouchingScreen?: ((touching: boolean) => void) | undefined;
}

type OverviewAnswer = Extract<DesktopPaneAnswer, { readonly status: "overview" }>;

const OVERVIEW_POLL_MS = 3_000;
const FRAME_POLL_MS = 750;
const EXTEND_MINUTES = 30;
const DEFAULT_DESKTOP_WIDTH = 1280;
const DEFAULT_DESKTOP_HEIGHT = 800;

/**
 * Maps a stage tap into the desktop frame's own pixel coordinates using the
 * `resizeMode="contain"` drawn image rectangle. Taps landing on the empty
 * letterbox bars beside or above/below the image return `undefined`.
 */
export function desktopPointFromStageTap(
  tap: { readonly x: number; readonly y: number },
  stage: { readonly width: number; readonly height: number },
  frame: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | undefined {
  const drawn = drawnScreenIn(stage, frame);
  if (drawn.width <= 0 || drawn.height <= 0) return undefined;
  if (
    tap.x < drawn.left ||
    tap.x > drawn.left + drawn.width ||
    tap.y < drawn.top ||
    tap.y > drawn.top + drawn.height
  ) {
    return undefined;
  }
  const x = Math.max(
    0,
    Math.min(frame.width, Math.round(((tap.x - drawn.left) / drawn.width) * frame.width)),
  );
  const y = Math.max(
    0,
    Math.min(frame.height, Math.round(((tap.y - drawn.top) / drawn.height) * frame.height)),
  );
  return { x, y };
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatRemainingTtl(expiresAt: string): string {
  const ms = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(ms) || ms <= 0) return t("Expiring");
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return t`${String(minutes)}m left`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? t`${String(hours)}h left` : t`${String(hours)}h ${String(rem)}m left`;
}

function leaseLabel(
  lease: DesktopLease,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): string {
  const provider =
    providers.find((entry) => String(entry.providerId) === String(lease.providerId))?.displayName ??
    String(lease.providerId);
  const where =
    lease.machine?.displayName ??
    (lease.placementId === undefined ? undefined : String(lease.placementId));
  return where === undefined ? provider : `${provider} · ${where}`;
}

function leaseStateLabel(state: DesktopLease["state"]): string {
  switch (state) {
    case "requested":
    case "provisioning":
      return t("Starting…");
    case "ready":
      return t("Ready");
    case "releasing":
      return t("Ending…");
    case "released":
      return t("Ended");
    case "release-failed":
      return t("Release failed");
    case "refused":
      return t("Refused");
    case "failed":
      return t("Failed");
  }
}

function refusalCopy(reason: string): string {
  switch (reason) {
    case "no-provider-configured":
      return t("Configure a desktop provider in Project settings on your computer first.");
    case "provider-disabled":
      return t("This desktop provider is disabled on the host.");
    case "provider-unavailable":
      return t("The desktop provider is not available right now.");
    case "needs-setup":
      return t("Finish setting up this desktop provider on the host.");
    case "not-permitted":
      return t("This session cannot operate this thread's desktop.");
    case "spend-cap-unset":
      return t("Set a monthly desktop spend cap on the host before starting a billed desktop.");
    case "spend-cap-reached":
      return t("The monthly desktop spend cap has been reached.");
    case "session-readable":
      return t("This desktop's screen cannot be viewed safely over its current route.");
    case "view-limit":
      return t("Too many desktop views are already open for this lease.");
    case "view-ended":
      return t("The desktop view closed. Reopen it to keep watching.");
    default:
      return t("The host refused this desktop request.");
  }
}

async function blobToDataUri(blob: Blob): Promise<string | undefined> {
  const mime = blob.type.length > 0 ? blob.type : "image/png";
  if (typeof FileReader !== "undefined") {
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(typeof reader.result === "string" ? reader.result : undefined);
      };
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Full-screen Disposable Desktop pane on the phone: shows the thread's desktop
 * leases, live frames over `colors.instrumentWell`, TTL and lifecycle actions
 * (Start, Extend, Release, Retry release), and tap/text/key input when allowed.
 *
 * Clears frames and closes the open view when the app leaves the foreground so
 * no screenshot remains in the app switcher.
 */
export function DesktopSurfacePanel(props: DesktopSurfacePanelProps) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { transport, threadId, mode, reach, onTouchingScreen } = props;
  const interactive = reach === "interactive";
  const client: DesktopPaneClient = useMemo(
    () => createMobileDesktopPaneClient(transport),
    [transport],
  );
  const [overview, setOverview] = useState<OverviewAnswer>();
  const [chosenLeaseId, setChosenLeaseId] = useState<string>();
  const [view, setView] = useState<{
    readonly leaseId: DesktopLeaseId;
    readonly viewId: DesktopViewId;
  }>();
  const [frameUri, setFrameUri] = useState<string>();
  const [frameSize, setFrameSize] = useState<{ readonly width: number; readonly height: number }>({
    width: DEFAULT_DESKTOP_WIDTH,
    height: DEFAULT_DESKTOP_HEIGHT,
  });
  const [stageSize, setStageSize] = useState<{ readonly width: number; readonly height: number }>({
    width: 0,
    height: 0,
  });
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [typedText, setTypedText] = useState("");
  const mountedRef = useRef(true);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      const active = next === "active";
      setAppActive(active);
      if (!active) setFrameUri(undefined);
    });
    return () => subscription.remove();
  }, []);

  const ask = useCallback(
    (request: DesktopPaneRequest) =>
      client.request(
        decodeDesktopPaneRequest(
          mode === THREAD_ROUTE.folder && "threadId" in request
            ? { ...request, mode: THREAD_ROUTE.folder }
            : request,
        ),
      ),
    [client, mode],
  );

  const closeCurrentView = useCallback(
    (closing: { readonly leaseId: DesktopLeaseId; readonly viewId: DesktopViewId } | undefined) => {
      if (closing === undefined) return;
      void ask({
        kind: "close-view",
        threadId,
        leaseId: closing.leaseId,
        viewId: closing.viewId,
      }).catch(() => undefined);
    },
    [ask, threadId],
  );

  useEffect(() => () => closeCurrentView(viewRef.current), [closeCurrentView]);

  const refresh = useCallback(async () => {
    try {
      const answer = await ask({ kind: "overview", threadId });
      if (!mountedRef.current) return;
      if (answer.status === "overview") {
        setOverview(answer);
        setNotice(undefined);
      } else if (answer.status === "refused") {
        setOverview(undefined);
        setNotice(refusalCopy(answer.reason));
      }
    } catch {
      if (mountedRef.current) setNotice(t("This computer could not be reached."));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [ask, threadId]);

  useEffect(() => {
    setLoading(true);
    setOverview(undefined);
    setChosenLeaseId(undefined);
    setFrameUri(undefined);
    closeCurrentView(viewRef.current);
    setView(undefined);
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, OVERVIEW_POLL_MS);
    return () => clearInterval(timer);
  }, [closeCurrentView, refresh]);

  const selectedLease = useMemo(() => {
    const leases = overview?.leases ?? [];
    if (leases.length === 0) return undefined;
    if (chosenLeaseId !== undefined) {
      const matched = leases.find((lease) => String(lease.leaseId) === chosenLeaseId);
      if (matched !== undefined) return matched;
    }
    return leases.find((lease) => lease.state === "ready") ?? leases[0];
  }, [chosenLeaseId, overview?.leases]);

  // Open a view automatically whenever the selected lease is ready and the app is active.
  useEffect(() => {
    if (!appActive || selectedLease === undefined || selectedLease.state !== "ready") {
      if (viewRef.current !== undefined) {
        closeCurrentView(viewRef.current);
        setView(undefined);
        setFrameUri(undefined);
      }
      return;
    }
    if (
      viewRef.current !== undefined &&
      String(viewRef.current.leaseId) === String(selectedLease.leaseId)
    ) {
      return;
    }
    if (viewRef.current !== undefined) {
      closeCurrentView(viewRef.current);
      setView(undefined);
      setFrameUri(undefined);
    }
    let active = true;
    const leaseId = selectedLease.leaseId;
    void ask({ kind: "open-view", threadId, leaseId })
      .then((answer) => {
        if (!active || !mountedRef.current) {
          if (answer.status === "viewing") {
            closeCurrentView({ leaseId, viewId: answer.viewId });
          }
          return;
        }
        if (answer.status === "viewing") {
          setView({ leaseId, viewId: answer.viewId });
          setNotice(undefined);
        } else if (answer.status === "refused") {
          setNotice(refusalCopy(answer.reason));
        }
      })
      .catch(() => {
        if (active && mountedRef.current) setNotice(t("Could not open the desktop view."));
      });
    return () => {
      active = false;
    };
  }, [appActive, ask, closeCurrentView, selectedLease, threadId]);

  // Poll live frames while a view is open and the app is active.
  useEffect(() => {
    if (!appActive || view === undefined) return;
    let active = true;
    let inFlight = false;
    const loadFrame = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const answer = await client.frame({
          threadId,
          leaseId: view.leaseId,
          viewId: view.viewId,
          ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
        });
        if (!active || !mountedRef.current) return;
        if (answer.status === "frame") {
          const uri = await blobToDataUri(answer.image);
          if (active && mountedRef.current && uri !== undefined) {
            setFrameUri(uri);
          }
        } else if (answer.status === "refused") {
          setFrameUri(undefined);
          setNotice(refusalCopy(answer.reason));
          if (answer.reason === "view-ended") {
            setView(undefined);
          }
        }
      } catch {
        if (active && mountedRef.current) setFrameUri(undefined);
      } finally {
        inFlight = false;
      }
    };
    void loadFrame();
    const timer = setInterval(() => void loadFrame(), FRAME_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [appActive, client, mode, threadId, view]);

  const runAction = async (label: string, request: DesktopPaneRequest) => {
    if (busyAction !== undefined) return;
    setBusyAction(label);
    setNotice(undefined);
    try {
      const answer = await ask(request);
      if (!mountedRef.current) return;
      if (answer.status === "refused") {
        setNotice(refusalCopy(answer.reason));
      } else if (answer.status === "acquired") {
        setChosenLeaseId(String(answer.lease.leaseId));
      }
    } catch {
      if (mountedRef.current) setNotice(t("This computer could not be reached."));
    } finally {
      if (mountedRef.current) setBusyAction(undefined);
      void refresh();
    }
  };

  const startDesktop = () => {
    const start = overview?.start;
    if (start === undefined || start.status !== "available") return;
    const executeStart = () =>
      void runAction("start", {
        kind: "acquire",
        threadId,
        ...(start.asks === undefined
          ? {}
          : {
              confirmedProvider: start.provider.providerId,
              ...(start.placementId === undefined ? {} : { confirmedPlacement: start.placementId }),
              ...(start.machine === undefined ? {} : { confirmedMachine: start.machine.machineId }),
              ...(start.spend === undefined
                ? {}
                : { confirmedEstimateUsdCents: start.spend.estimateUsdCents }),
            }),
      });
    if (start.asks === "billed" || start.asks === "off-machine") {
      const estimate =
        start.spend === undefined
          ? ""
          : t` Estimated up to ${formatUsdCents(start.spend.estimateUsdCents)}.`;
      const where = start.machine?.displayName ?? start.provider.displayName;
      Alert.alert(
        start.asks === "billed" ? t("Start billed desktop?") : t("Start remote desktop?"),
        t`Start a disposable desktop on ${where}?${estimate}`,
        [
          { text: t("Cancel"), style: "cancel" },
          { text: t("Start desktop"), onPress: executeStart },
        ],
      );
      return;
    }
    executeStart();
  };

  const confirmRelease = (lease: DesktopLease) => {
    Alert.alert(
      t("Release desktop?"),
      t("This ends the disposable desktop and discards anything not saved back to the thread."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Release"),
          style: "destructive",
          onPress: () =>
            void runAction("release", { kind: "release", threadId, leaseId: lease.leaseId }),
        },
      ],
    );
  };

  const canControl =
    appActive &&
    interactive &&
    frameUri !== undefined &&
    view !== undefined &&
    selectedLease?.state === "ready" &&
    selectedLease.leaseId === view.leaseId;
  const currentTarget = useRemoteTarget({
    surface: "desktop",
    report: props.onTarget,
    name: selectedLease ? leaseLabel(selectedLease, overview?.providers ?? []) : undefined,
    connected: canControl,
    control: canControl,
    scope: JSON.stringify([
      threadId,
      view?.leaseId,
      view?.viewId,
      stageSize.width,
      stageSize.height,
      frameSize.width,
      frameSize.height,
    ]),
  });
  useEffect(() => () => onTouchingScreen?.(false), [currentTarget, onTouchingScreen]);
  useEffect(() => setTypedText(""), [selectedLease?.leaseId]);

  const handleStageTap = async (event: GestureResponderEvent) => {
    if (!currentTarget() || view === undefined || stageSize.width <= 0 || stageSize.height <= 0)
      return;
    const { locationX, locationY } = event.nativeEvent;
    const point = desktopPointFromStageTap({ x: locationX, y: locationY }, stageSize, frameSize);
    if (point === undefined) return;
    const { x, y } = point;
    try {
      await ask({
        kind: "input",
        threadId,
        leaseId: view.leaseId,
        viewId: view.viewId,
        event: { kind: "pointer", action: "down", button: "left", x, y },
      });
      await ask({
        kind: "input",
        threadId,
        leaseId: view.leaseId,
        viewId: view.viewId,
        event: { kind: "pointer", action: "up", button: "left", x, y },
      });
    } catch {
      if (mountedRef.current) setNotice(t("Could not send tap to desktop."));
    }
  };

  const sendTypedText = async () => {
    const trimmed = typedText;
    if (!currentTarget() || view === undefined || trimmed.length === 0) return;
    setTypedText("");
    try {
      await ask({
        kind: "input",
        threadId,
        leaseId: view.leaseId,
        viewId: view.viewId,
        event: { kind: "text", text: trimmed },
      });
    } catch {
      if (mountedRef.current) setNotice(t("Could not send text to desktop."));
    }
  };

  const sendKey = async (key: string) => {
    if (!currentTarget() || view === undefined) return;
    try {
      await ask({
        kind: "input",
        threadId,
        leaseId: view.leaseId,
        viewId: view.viewId,
        event: { kind: "key", action: "down", key },
      });
      await ask({
        kind: "input",
        threadId,
        leaseId: view.leaseId,
        viewId: view.viewId,
        event: { kind: "key", action: "up", key },
      });
    } catch {
      if (mountedRef.current) setNotice(t("Could not send key to desktop."));
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: {
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
          gap: mobileSpacing.sm,
        },
        header: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: mobileSpacing.sm,
        },
        headerMeta: { flex: 1, gap: 2 },
        title: {
          ...mobileTypography.detail,
          fontWeight: "600",
          color: colors.textPrimary,
        },
        subtitle: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        leaseRail: { flexGrow: 0 },
        leaseRailContent: { gap: mobileSpacing.xs },
        leaseChip: {
          minHeight: 32,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.control,
          justifyContent: "center",
        },
        leaseChipActive: {
          backgroundColor: colors.selection,
          borderColor: colors.accent,
        },
        leaseChipLabel: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        stage: {
          width: "100%",
          minHeight: 220,
          maxHeight: Math.max(260, Math.round(windowHeight * 0.52)),
          aspectRatio: frameSize.width / Math.max(1, frameSize.height),
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.instrumentWell,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
        },
        frame: { width: "100%", height: "100%" },
        emptyStage: {
          padding: mobileSpacing.lg,
          alignItems: "center",
          gap: mobileSpacing.sm,
        },
        emptyText: {
          ...mobileTypography.detail,
          color: colors.textSecondary,
          textAlign: "center",
        },
        actionsRow: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: mobileSpacing.xs,
        },
        actionButton: {
          minHeight: 36,
          paddingHorizontal: mobileSpacing.md,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          alignItems: "center",
          justifyContent: "center",
        },
        primaryButton: {
          backgroundColor: colors.proceedFill,
          borderColor: colors.proceedFill,
        },
        actionLabel: {
          ...mobileTypography.caption,
          fontWeight: "600",
          color: colors.textPrimary,
        },
        primaryLabel: {
          color: colors.proceedLabel,
        },
        dangerLabel: {
          color: colors.danger,
        },
        inputRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.xs,
        },
        textInput: {
          flex: 1,
          minHeight: 38,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.instrumentWell,
          color: colors.textPrimary,
          ...mobileTypography.detail,
        },
        notice: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
      }),
    [colors, frameSize.height, frameSize.width, windowHeight],
  );

  const leases = overview?.leases ?? [];
  const providers = overview?.providers ?? [];
  const canStart = interactive && overview?.start.status === "available";
  const isReady = selectedLease?.state === "ready";

  return (
    <View style={styles.panel} testID="mobile-desktop-surface">
      <View style={styles.header}>
        <View style={styles.headerMeta}>
          <Text style={styles.title}>
            {selectedLease === undefined
              ? t("Disposable desktop")
              : leaseLabel(selectedLease, providers)}
          </Text>
          <Text style={styles.subtitle}>
            {selectedLease === undefined
              ? overview?.start.status === "refused"
                ? refusalCopy(overview.start.reason)
                : t("No desktop running for this thread.")
              : `${leaseStateLabel(selectedLease.state)}${
                  selectedLease.state === "ready"
                    ? ` · ${formatRemainingTtl(selectedLease.expiresAt)}`
                    : ""
                }${!interactive ? t(" · Watching only") : ""}`}
          </Text>
        </View>
        {loading || busyAction !== undefined ? (
          <ActivityIndicator color={colors.accent} size="small" />
        ) : null}
      </View>

      {leases.length > 1 ? (
        <ScrollView
          contentContainerStyle={styles.leaseRailContent}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.leaseRail}
        >
          {leases.map((lease, index) => {
            const active = String(lease.leaseId) === String(selectedLease?.leaseId);
            return (
              <Pressable
                accessibilityRole="button"
                key={String(lease.leaseId)}
                onPress={() => setChosenLeaseId(String(lease.leaseId))}
                style={[styles.leaseChip, active ? styles.leaseChipActive : null]}
                testID={`mobile-desktop-lease-${String(index)}`}
              >
                <Text style={styles.leaseChipLabel}>
                  {t`Desktop ${String(index + 1)} · ${leaseStateLabel(lease.state)}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <View
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setStageSize({ width, height });
        }}
        onTouchEnd={() => onTouchingScreen?.(false)}
        onTouchStart={() => onTouchingScreen?.(true)}
        style={styles.stage}
        testID="mobile-desktop-stage"
      >
        {frameUri !== undefined && isReady ? (
          <Pressable
            accessibilityLabel={t("Disposable desktop screen")}
            onPress={(event) => void handleStageTap(event)}
            style={styles.frame}
            testID="mobile-desktop-frame-press"
          >
            <Image
              onLoad={(event) => {
                const source = event.nativeEvent?.source;
                if (
                  source !== undefined &&
                  typeof source.width === "number" &&
                  source.width > 0 &&
                  typeof source.height === "number" &&
                  source.height > 0
                ) {
                  setFrameSize({ width: source.width, height: source.height });
                }
              }}
              resizeMode="contain"
              source={{ uri: frameUri }}
              style={styles.frame}
            />
          </Pressable>
        ) : (
          <View style={styles.emptyStage}>
            <Icon color={colors.textTertiary} name="desktop-outline" size={28} />
            <Text style={styles.emptyText}>
              {loading
                ? t("Checking disposable desktops…")
                : selectedLease === undefined
                  ? canStart
                    ? t("Start a disposable desktop to watch and interact here.")
                    : overview?.start.status === "refused"
                      ? refusalCopy(overview.start.reason)
                      : t("No disposable desktop is active for this thread.")
                  : selectedLease.state === "ready"
                    ? t("Waiting for the first desktop frame…")
                    : t`Desktop is ${leaseStateLabel(selectedLease.state).toLowerCase()}.`}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.actionsRow}>
        {canStart ? (
          <Pressable
            accessibilityRole="button"
            disabled={busyAction !== undefined}
            onPress={startDesktop}
            style={[styles.actionButton, styles.primaryButton]}
            testID="mobile-desktop-start"
          >
            <Text style={[styles.actionLabel, styles.primaryLabel]}>{t("Start desktop")}</Text>
          </Pressable>
        ) : null}
        {interactive && isReady && selectedLease !== undefined ? (
          <>
            <Pressable
              accessibilityRole="button"
              disabled={busyAction !== undefined}
              onPress={() =>
                void runAction("extend", {
                  kind: "extend",
                  threadId,
                  leaseId: selectedLease.leaseId,
                  byMinutes: EXTEND_MINUTES,
                })
              }
              style={styles.actionButton}
              testID="mobile-desktop-extend"
            >
              <Text style={styles.actionLabel}>{t("Extend +30m")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busyAction !== undefined}
              onPress={() => confirmRelease(selectedLease)}
              style={styles.actionButton}
              testID="mobile-desktop-release"
            >
              <Text style={[styles.actionLabel, styles.dangerLabel]}>{t("Release")}</Text>
            </Pressable>
          </>
        ) : null}
        {interactive && selectedLease?.state === "release-failed" ? (
          <Pressable
            accessibilityRole="button"
            disabled={busyAction !== undefined}
            onPress={() =>
              void runAction("retry-release", {
                kind: "retry-release",
                threadId,
                leaseId: selectedLease.leaseId,
              })
            }
            style={styles.actionButton}
            testID="mobile-desktop-retry-release"
          >
            <Text style={[styles.actionLabel, styles.dangerLabel]}>{t("Retry release")}</Text>
          </Pressable>
        ) : null}
      </View>

      {canControl ? (
        <>
          <View style={styles.inputRow}>
            <TextInput
              accessibilityLabel={t("Type into disposable desktop")}
              onChangeText={setTypedText}
              onSubmitEditing={() => void sendTypedText()}
              placeholder={t("Type text into desktop…")}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="send"
              style={styles.textInput}
              testID="mobile-desktop-text-input"
              value={typedText}
            />
            <Pressable
              accessibilityRole="button"
              disabled={typedText.length === 0}
              onPress={() => void sendTypedText()}
              style={styles.actionButton}
              testID="mobile-desktop-text-send"
            >
              <Text style={styles.actionLabel}>{t("Send")}</Text>
            </Pressable>
          </View>
          <View style={styles.actionsRow}>
            {(
              [
                ["Enter", t("Enter")],
                ["Escape", t("Escape")],
                ["Backspace", t("Backspace")],
                ["Tab", t("Tab")],
              ] as const
            ).map(([keyName, label]) => (
              <Pressable
                accessibilityRole="button"
                key={keyName}
                onPress={() => void sendKey(keyName)}
                style={styles.actionButton}
                testID={`mobile-desktop-key-${keyName.toLowerCase()}`}
              >
                <Text style={styles.actionLabel}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {notice === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.notice} testID="mobile-desktop-notice">
          {tShared(notice)}
        </Text>
      )}
    </View>
  );
}
