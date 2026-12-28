import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  createMobilePairedBrowserControlClient,
  handBackMobileBrowserSurface,
  inspectMobileBrowserPage,
  loadMobileBrowserCaptures,
  loadMobileBrowserDownloads,
  loadMobileBrowserSurface,
  MobileInboxFailure,
  readMobileBrowserCaptureMedia,
  sendMobileBrowserRecordingAction,
  takeOverMobileBrowserSurface,
  tapMobileBrowserSurface,
  type MobileBrowserDownloadEntry,
  type MobileBrowserSurfaceView,
  type MobileInboxMode,
  type MobileRemoteTransport,
  type RemoteThreadSurfaceReach,
} from "@octant/client-runtime";
import type { BrowserCapture } from "@octant/contracts";
import {
  type PairedBrowserEndReason,
  MAX_PAIRED_BROWSER_TEXT_LENGTH,
  type PairedBrowserInput,
  type PairedBrowserStreamEvent,
  type PairedBrowserWithheldReason,
} from "@octant/contracts/paired-browser-control";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { browserSurfaceReachNote, browserSurfaceStatusNote } from "./threadSurfacePresentation";
import { BrowserSavedLoginSheet } from "./BrowserSavedLoginSheet";
import { BrowserRecordingPlayer } from "./BrowserRecordingPlayer";
import { t, tShared } from "../language/translate";

export interface BrowserSurfacePanelProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: MobileInboxMode;
  readonly reach: RemoteThreadSurfaceReach;
  /** Person-paired devices can hold a live Browser page via touch and keyboard input. */
  readonly actsAsHostPerson?: boolean;
  /**
   * Draw only the page picture, small, over the conversation; a tap expands it
   * rather than clicking in the page, which a thumbnail is too small to aim at.
   */
  readonly compact?: { readonly onExpand: () => void };
}

interface PairedLiveFrame {
  readonly frameId: number;
  readonly src: string;
}

const WITHHELD_COPY: Readonly<Record<PairedBrowserWithheldReason, string>> = {
  "private-custody": t("Frames are paused while a login fill or private script is active."),
  "native-prompt": t("Frames are paused while a prompt is open on the computer."),
  "outside-document": t("This tab moved outside the held page. Finish this on the computer."),
};

/**
 * What the computer's browser is showing for this thread, on the phone.
 *
 * The picture is the host's: this panel draws the screenshot the host captured
 * and sends taps back as normalized points, so the host maps them onto its own
 * viewport rather than trusting anything this device measured. It never renders
 * the page itself, so nothing the page contains ever runs here.
 */
/** What the panel says once this phone no longer holds the page. */
export function pairedControlEndedMessage(reason: PairedBrowserEndReason): string {
  if (reason === "handed-back") return t("Handed back to the agent.");
  if (reason === "taken-over") return t("Another of your devices took over the page.");
  // The host sends one reason whether the prompt was answered or its turn stopped.
  if (reason === "agent-sign-in")
    return t("The sign-in request ended, so this phone no longer holds the page.");
  return t("Remote control ended. Finish this on the computer or take over again.");
}

export function BrowserSurfacePanel(props: BrowserSurfacePanelProps) {
  const { colors } = useTheme();
  const [view, setView] = useState<MobileBrowserSurfaceView | undefined>();
  const [busy, setBusy] = useState(false);
  // A take-over waits for the agent's running step before the page is held.
  const [takingOver, setTakingOver] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [frame, setFrame] = useState<{ readonly width: number; readonly height: number }>();
  const [pairedLease, setPairedLease] = useState<MobileBrowserSurfaceView["pairedLease"]>();
  const [liveFrame, setLiveFrame] = useState<PairedLiveFrame | undefined>();
  const [withheld, setWithheld] = useState<PairedBrowserWithheldReason | undefined>();
  // The headless page's live picture while the panel is open and no hold is;
  // watching holds nothing, so the agent keeps acting on the page.
  const [watchedFrame, setWatchedFrame] = useState<string | undefined>();
  const [watchAttempt, setWatchAttempt] = useState(0);
  const [appHidden, setAppHidden] = useState(() => AppState.currentState !== "active");
  const [typedText, setTypedText] = useState("");
  const [savedLoginOpen, setSavedLoginOpen] = useState(false);
  const [captures, setCaptures] = useState<ReadonlyArray<BrowserCapture>>([]);
  const [downloads, setDownloads] = useState<ReadonlyArray<MobileBrowserDownloadEntry>>([]);
  const [activeMedia, setActiveMedia] = useState<{
    readonly captureId: string;
    readonly mediaType: string;
    readonly dataUrl: string;
    readonly label: string;
  }>();
  const [mediaLoadingId, setMediaLoadingId] = useState<string>();
  const sequence = useRef(0);
  const pairedControl = useMemo(
    () => createMobilePairedBrowserControlClient(props.transport),
    [props.transport],
  );

  // Blank any live frame immediately when the app leaves the foreground so the
  // OS app switcher never caches a screenshot of a signed-in page.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const hidden = nextState !== "active";
      setAppHidden(hidden);
      if (hidden) {
        setLiveFrame(undefined);
        setWatchedFrame(undefined);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      setView(
        await loadMobileBrowserSurface({
          transport: props.transport,
          threadId: props.threadId,
          mode: props.mode,
        }),
      );
      if (props.compact === undefined) {
        void Promise.all([
          loadMobileBrowserCaptures(props.transport, props.threadId),
          loadMobileBrowserDownloads(props.transport, props.threadId),
        ]).then(([nextCaptures, nextDownloads]) => {
          setCaptures(nextCaptures);
          setDownloads(nextDownloads);
        });
      }
    } catch (cause) {
      setView(undefined);
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : t("Could not read the computer's browser."),
      );
    } finally {
      setBusy(false);
    }
  }, [props.compact, props.mode, props.threadId, props.transport]);

  const toggleRecording = async () => {
    const handle = view?.action;
    if (handle === undefined || busy) return;
    const isRecording = view?.recording !== undefined && view.recording.ended === undefined;
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await sendMobileBrowserRecordingAction({
        transport: props.transport,
        handle,
        kind: isRecording ? "record-stop" : "record-start",
      });
      setView(next);
      if (isRecording) {
        const nextCaptures = await loadMobileBrowserCaptures(props.transport, props.threadId);
        setCaptures(nextCaptures);
      }
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : t("Could not change Browser recording state."),
      );
    } finally {
      setBusy(false);
    }
  };

  const switchPage = async (contextId: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await inspectMobileBrowserPage({
        transport: props.transport,
        threadId: props.threadId,
        contextId,
        ...(view?.action?.authority === undefined ? {} : { authority: view.action.authority }),
      });
      setView(next);
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure ? cause.message : t("Could not switch Browser page."),
      );
    } finally {
      setBusy(false);
    }
  };

  const openCapture = async (capture: BrowserCapture) => {
    const id = String(capture.captureId);
    if (activeMedia?.captureId === id) {
      setActiveMedia(undefined);
      return;
    }
    setMediaLoadingId(id);
    try {
      const loaded = await readMobileBrowserCaptureMedia(props.transport, {
        threadId: props.threadId,
        captureId: id,
      });
      if (loaded !== undefined) {
        setActiveMedia({
          captureId: id,
          mediaType: capture.mime,
          dataUrl: loaded.dataUrl,
          label: capture.title ?? capture.url ?? id,
        });
      }
    } finally {
      setMediaLoadingId(undefined);
    }
  };

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (pairedLease === undefined || appHidden) return;
    const abort = new AbortController();
    const onEvent = (event: PairedBrowserStreamEvent) => {
      if (event.kind === "frame") {
        if (AppState.currentState !== "active") return;
        setWithheld(undefined);
        setLiveFrame({
          frameId: event.frameId,
          src: `data:image/jpeg;base64,${event.jpegBase64}`,
        });
        return;
      }
      if (event.kind === "withheld") {
        setLiveFrame(undefined);
        setWithheld(event.reason);
        return;
      }
      if (event.kind === "file-chooser") {
        setMessage(t("A file chooser opened on the page. Finish this on the computer."));
        return;
      }
      if (event.kind === "reclaimed-locally") {
        setLiveFrame(undefined);
        setPairedLease(undefined);
        setMessage(t("Reclaimed on the computer."));
        return;
      }
      setLiveFrame(undefined);
      setPairedLease(undefined);
      setMessage(pairedControlEndedMessage(event.reason));
    };
    void pairedControl
      .stream({ leaseId: pairedLease.leaseId, onEvent, signal: abort.signal })
      .catch(() => {
        if (abort.signal.aborted) return;
        setLiveFrame(undefined);
        setPairedLease(undefined);
        setMessage(t("Live view disconnected. Take over again or refresh."));
      });
    return () => {
      abort.abort();
    };
  }, [appHidden, pairedControl, pairedLease]);

  const watching =
    props.compact === undefined &&
    props.actsAsHostPerson === true &&
    props.mode !== THREAD_ROUTE.text &&
    view?.presentation === "headless" &&
    view.status === "showing" &&
    pairedLease === undefined &&
    !appHidden;
  useEffect(() => {
    setWatchedFrame(undefined);
    if (!watching) return;
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    void pairedControl
      .watch({
        threadId: props.threadId,
        signal: abort.signal,
        onEvent: (event) => {
          if (event.kind === "frame" && AppState.currentState === "active") {
            setWatchedFrame(`data:image/jpeg;base64,${event.jpegBase64}`);
          } else {
            setWatchedFrame(undefined);
          }
        },
      })
      .catch(() => undefined)
      .then(() => {
        if (abort.signal.aborted) return;
        // Refused or dropped: the polled still stands in, and the watch is
        // tried again shortly.
        setWatchedFrame(undefined);
        retry = setTimeout(() => setWatchAttempt((value) => value + 1), 5_000);
      });
    return () => {
      abort.abort();
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [pairedControl, props.threadId, watchAttempt, watching]);

  const sendPairedEvents = useCallback(
    async (events: ReadonlyArray<PairedBrowserInput>) => {
      if (pairedLease === undefined || events.length === 0) return;
      sequence.current += 1;
      const result = await pairedControl.sendInput(pairedLease.leaseId, sequence.current, events);
      if (result.status === "refused") {
        if (result.reason === "stale-frame") {
          setMessage(t("The page changed before that tap landed."));
        } else if (result.reason === "lease-ended" || result.reason === "authority-ended") {
          setLiveFrame(undefined);
          setPairedLease(undefined);
          setMessage(t("Remote control ended. Finish this on the computer or take over again."));
        } else if (result.reason === "rate-limited") {
          setMessage(t("Slow down — input rate limit reached."));
        }
      }
    },
    [pairedControl, pairedLease],
  );

  const takeOver = useCallback(async () => {
    if (props.actsAsHostPerson !== true) return;
    setBusy(true);
    setTakingOver(true);
    setMessage(undefined);
    try {
      const next = await takeOverMobileBrowserSurface({
        transport: props.transport,
        threadId: props.threadId,
        ...(view?.action?.authority === undefined ? {} : { authority: view.action.authority }),
      });
      setView(next);
      if (next.pairedLease !== undefined) {
        sequence.current = 0;
        setWithheld(undefined);
        setPairedLease(next.pairedLease);
      }
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : t("Could not hold the Browser page from this device."),
      );
    } finally {
      setBusy(false);
      setTakingOver(false);
    }
  }, [props.actsAsHostPerson, props.threadId, props.transport, view?.action?.authority]);

  const handBack = useCallback(async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await handBackMobileBrowserSurface({
        transport: props.transport,
        threadId: props.threadId,
        ...(pairedLease === undefined ? {} : { leaseId: pairedLease.leaseId }),
        ...(view?.action?.authority === undefined ? {} : { authority: view.action.authority }),
      });
      setLiveFrame(undefined);
      setWithheld(undefined);
      setPairedLease(undefined);
      setView(next);
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure ? cause.message : t("Could not hand the page back."),
      );
    } finally {
      setBusy(false);
    }
  }, [pairedLease, props.threadId, props.transport, view?.action?.authority]);

  const tap = useCallback(
    async (x: number, y: number, kind: "tap" | "long-press" = "tap") => {
      if (frame === undefined || frame.width <= 0 || frame.height <= 0) return;
      const point = {
        x: Math.min(1, Math.max(0, x / frame.width)),
        y: Math.min(1, Math.max(0, y / frame.height)),
      };
      if (pairedLease !== undefined) {
        if (liveFrame === undefined) return;
        await sendPairedEvents([{ kind, frameId: liveFrame.frameId, x: point.x, y: point.y }]);
        return;
      }
      const handle = view?.action;
      if (handle === undefined || props.reach !== "interactive") return;
      setBusy(true);
      setMessage(undefined);
      try {
        setView(
          await tapMobileBrowserSurface({
            transport: props.transport,
            threadId: props.threadId,
            handle,
            // Normalized against the picture actually drawn, so the host places
            // the tap in its own viewport instead of in phone pixels.
            point,
          }),
        );
      } catch (cause) {
        setMessage(
          cause instanceof MobileInboxFailure ? cause.message : t("The computer refused this tap."),
        );
      } finally {
        setBusy(false);
      }
    },
    [
      frame,
      liveFrame,
      pairedLease,
      props.reach,
      props.threadId,
      props.transport,
      sendPairedEvents,
      view?.action,
    ],
  );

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
        textRow: { flexDirection: "row", gap: mobileSpacing.xs, alignItems: "center" },
        textInput: {
          ...mobileTypography.caption,
          flex: 1,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: radii.sm,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          color: colors.textPrimary,
          backgroundColor: colors.surface,
        },
        stage: {
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.border,
          overflow: "hidden",
          backgroundColor: colors.instrumentWell,
          minHeight: 180,
          justifyContent: "center",
        },
        image: { width: "100%", aspectRatio: 0.75 },
        compactImage: { width: "100%", aspectRatio: 0.75 },
        compactNote: {
          ...mobileTypography.caption,
          color: colors.textTertiary,
          padding: mobileSpacing.sm,
        },
        empty: {
          ...mobileTypography.caption,
          color: colors.textTertiary,
          padding: mobileSpacing.md,
        },
        refresh: {
          ...mobileTypography.caption,
          color: colors.accent,
          paddingTop: mobileSpacing.xs,
        },
      }),
    [colors],
  );

  const status = view?.status ?? "waiting";
  const unavailable = status === "unavailable";
  // Login permission belongs to a Work or Code task's page in the desktop's
  // own Browser: the host has no brokered fill on a headless page.
  const savedLoginMode =
    props.mode === THREAD_ROUTE.text || view?.presentation === "headless" ? undefined : props.mode;
  const canHold =
    props.actsAsHostPerson === true &&
    props.compact === undefined &&
    view !== undefined &&
    (status === "showing" || status === "waiting");

  if (props.compact !== undefined) {
    const onExpand = props.compact.onExpand;
    return (
      <Pressable
        accessibilityLabel={t("Show the computer's browser full size")}
        accessibilityRole="button"
        onPress={onExpand}
        testID="mobile-browser-surface-compact"
      >
        {view?.screenshotDataUrl === undefined || appHidden ? (
          <Text numberOfLines={3} style={styles.compactNote}>
            {browserSurfaceStatusNote({
              status,
              stale: view?.stale ?? true,
              ...(view?.url === undefined ? {} : { url: view.url }),
            })}
          </Text>
        ) : (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: view.screenshotDataUrl }}
            style={styles.compactImage}
          />
        )}
      </Pressable>
    );
  }

  const displayedImage =
    pairedLease !== undefined
      ? appHidden || withheld !== undefined
        ? undefined
        : liveFrame?.src
      : appHidden
        ? undefined
        : (watchedFrame ?? view?.screenshotDataUrl);

  return (
    <View style={styles.panel} testID="mobile-browser-surface">
      <Text style={styles.note}>
        {pairedLease !== undefined
          ? t("You hold this page from this device. Touch and keyboard input stay on the computer.")
          : browserSurfaceReachNote(props.reach)}
      </Text>
      {canHold ? (
        <View style={styles.actionsRow}>
          {pairedLease === undefined ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void takeOver()}
              testID="mobile-browser-surface-take-over"
            >
              <Text style={styles.actionButton}>
                {view?.waitingForPerson === "sign-in" ? t("Sign in here") : t("Take over")}
              </Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handBack()}
                testID="mobile-browser-surface-hand-back"
              >
                <Text style={styles.actionButton}>{t("Hand back")}</Text>
              </Pressable>
              {savedLoginMode === undefined ? null : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => setSavedLoginOpen(true)}
                  testID="mobile-browser-surface-saved-login"
                >
                  <Text style={styles.actionButton}>{t("Sign in with a saved login")}</Text>
                </Pressable>
              )}
            </>
          )}
          {view?.action !== undefined ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void toggleRecording()}
              testID="mobile-browser-surface-record"
            >
              <Text style={styles.actionButton}>
                {view.recording !== undefined && view.recording.ended === undefined
                  ? t("Stop recording")
                  : t("Record")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {view?.recording !== undefined ? (
        <Text style={styles.status} testID="mobile-browser-surface-recording-status">
          {view.recording.ended === undefined
            ? view.recording.by === "person"
              ? t`Recording (you)…`
              : t`Recording (agent)…`
            : t`Recording ended (${view.recording.ended.reason})`}
        </Text>
      ) : null}
      {view?.pages !== undefined && view.pages.length > 1 ? (
        <ScrollView
          contentContainerStyle={{ gap: mobileSpacing.xs }}
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="mobile-browser-surface-pages"
        >
          {view.pages.map((page, index) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: page.active }}
              disabled={busy || page.active}
              key={page.contextId}
              onPress={() => void switchPage(page.contextId)}
              style={{
                paddingHorizontal: mobileSpacing.sm,
                paddingVertical: mobileSpacing.xs,
                borderRadius: radii.pill,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: page.active ? colors.accent : colors.hairlineStrong,
                backgroundColor: page.active ? colors.selection : colors.control,
              }}
              testID={`mobile-browser-surface-page-${page.contextId}`}
            >
              <Text
                numberOfLines={1}
                style={[
                  mobileTypography.caption,
                  { color: page.active ? colors.accent : colors.textPrimary, maxWidth: 160 },
                ]}
              >
                {page.title ?? page.url ?? t`Page ${String(index + 1)}`}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {pairedLease === undefined || savedLoginMode === undefined ? null : (
        <BrowserSavedLoginSheet
          onClose={() => setSavedLoginOpen(false)}
          page={{
            contextId: String(pairedLease.target.contextId),
            threadId: String(pairedLease.target.threadId),
            mode: savedLoginMode,
          }}
          transport={props.transport}
          visible={savedLoginOpen}
        />
      )}
      <View
        onLayout={(event) => setFrame(event.nativeEvent.layout)}
        style={styles.stage}
        testID="mobile-browser-surface-stage"
      >
        {pairedLease !== undefined && appHidden ? (
          <Text style={styles.empty}>{t("Live frame hidden while app is inactive.")}</Text>
        ) : pairedLease !== undefined && withheld !== undefined ? (
          <Text style={styles.empty}>{WITHHELD_COPY[withheld]}</Text>
        ) : displayedImage === undefined ? (
          <Text style={unavailable ? styles.status : styles.empty}>
            {pairedLease !== undefined
              ? t("Waiting for live frame from the computer...")
              : browserSurfaceStatusNote({
                  status,
                  stale: view?.stale ?? true,
                  ...(view?.url === undefined ? {} : { url: view.url }),
                })}
          </Text>
        ) : (
          <Pressable
            accessibilityLabel={t("Tap in the page the computer is showing")}
            accessibilityRole="imagebutton"
            disabled={pairedLease === undefined && (props.reach !== "interactive" || busy)}
            onLongPress={(event) => {
              if (pairedLease !== undefined) {
                void tap(event.nativeEvent.locationX, event.nativeEvent.locationY, "long-press");
              }
            }}
            onPress={(event) => void tap(event.nativeEvent.locationX, event.nativeEvent.locationY)}
            testID="mobile-browser-surface-page"
          >
            <Image
              accessibilityIgnoresInvertColors
              resizeMode="contain"
              source={{ uri: displayedImage }}
              style={styles.image}
            />
          </Pressable>
        )}
      </View>
      {pairedLease !== undefined ? (
        <>
          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              disabled={liveFrame === undefined}
              onPress={() => {
                if (liveFrame !== undefined) {
                  void sendPairedEvents([
                    {
                      kind: "scroll",
                      frameId: liveFrame.frameId,
                      x: 0.5,
                      y: 0.5,
                      deltaX: 0,
                      deltaY: -240,
                    },
                  ]);
                }
              }}
              testID="mobile-browser-surface-scroll-up"
            >
              <Text style={styles.actionButton}>{t("Scroll up")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={liveFrame === undefined}
              onPress={() => {
                if (liveFrame !== undefined) {
                  void sendPairedEvents([
                    {
                      kind: "scroll",
                      frameId: liveFrame.frameId,
                      x: 0.5,
                      y: 0.5,
                      deltaX: 0,
                      deltaY: 240,
                    },
                  ]);
                }
              }}
              testID="mobile-browser-surface-scroll-down"
            >
              <Text style={styles.actionButton}>{t("Scroll down")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                void sendPairedEvents([
                  { kind: "key", phase: "down", key: "Enter", code: "Enter" },
                  { kind: "key", phase: "up", key: "Enter", code: "Enter" },
                ])
              }
              testID="mobile-browser-surface-key-enter"
            >
              <Text style={styles.actionButton}>{t("Enter")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                void sendPairedEvents([
                  { kind: "key", phase: "down", key: "Backspace", code: "Backspace" },
                  { kind: "key", phase: "up", key: "Backspace", code: "Backspace" },
                ])
              }
              testID="mobile-browser-surface-key-backspace"
            >
              <Text style={styles.actionButton}>{t("Backspace")}</Text>
            </Pressable>
          </View>
          <View style={styles.textRow}>
            <TextInput
              accessibilityLabel={t("Type into the held page")}
              onChangeText={setTypedText}
              placeholder={t("Type or paste into the page")}
              style={styles.textInput}
              testID="mobile-browser-surface-text-input"
              value={typedText}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const payload = typedText.slice(0, MAX_PAIRED_BROWSER_TEXT_LENGTH);
                if (payload.length === 0) return;
                setTypedText("");
                void sendPairedEvents([{ kind: "text", text: payload }]);
              }}
              testID="mobile-browser-surface-text-send"
            >
              <Text style={styles.actionButton}>{t("Send")}</Text>
            </Pressable>
          </View>
        </>
      ) : null}
      {view?.screenshotDataUrl === undefined ? null : (
        <Text style={styles.status}>
          {browserSurfaceStatusNote({
            status,
            stale: view.stale,
            ...(view.url === undefined ? {} : { url: view.url }),
          })}
        </Text>
      )}
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
      {takingOver ? (
        <Text style={styles.status} testID="mobile-browser-surface-taking-over">
          {t("Taking over after the agent's current step")}
        </Text>
      ) : null}
      {message === undefined ? null : <Text style={styles.message}>{tShared(message)}</Text>}
      {captures.length > 0 ? (
        <View style={{ gap: mobileSpacing.xs }} testID="mobile-browser-surface-captures">
          <Text
            style={[mobileTypography.caption, { color: colors.textSecondary, fontWeight: "600" }]}
          >{t`Captures & recordings (${String(captures.length)})`}</Text>
          {captures.slice(0, 6).map((capture) => {
            const id = String(capture.captureId);
            const isVideo = capture.recording !== undefined;
            const expanded = activeMedia?.captureId === id;
            return (
              <View key={id} style={{ gap: mobileSpacing.xs }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void openCapture(capture)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: mobileSpacing.sm,
                    paddingVertical: mobileSpacing.xs,
                    borderRadius: radii.sm,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.hairlineStrong,
                    backgroundColor: colors.surface,
                  }}
                  testID={`mobile-browser-capture-${id}`}
                >
                  <Text
                    numberOfLines={1}
                    style={[mobileTypography.caption, { color: colors.textPrimary, flex: 1 }]}
                  >
                    {isVideo
                      ? t`Recording · ${capture.title ?? capture.url ?? id}`
                      : t`Capture · ${capture.title ?? capture.url ?? id}`}
                  </Text>
                  <Text style={[mobileTypography.caption, { color: colors.accent }]}>
                    {mediaLoadingId === id
                      ? t("Loading…")
                      : expanded
                        ? t("Hide")
                        : isVideo
                          ? t("Play")
                          : t("View")}
                  </Text>
                </Pressable>
                {expanded && activeMedia !== undefined ? (
                  activeMedia.mediaType.startsWith("video/") ? (
                    <BrowserRecordingPlayer
                      dataUrl={activeMedia.dataUrl}
                      label={activeMedia.label}
                      testID={`mobile-browser-capture-video-${id}`}
                    />
                  ) : (
                    <Image
                      accessibilityIgnoresInvertColors
                      resizeMode="contain"
                      source={{ uri: activeMedia.dataUrl }}
                      style={styles.image}
                    />
                  )
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {downloads.length > 0 ? (
        <View style={{ gap: mobileSpacing.xs }} testID="mobile-browser-surface-downloads">
          <Text
            style={[mobileTypography.caption, { color: colors.textSecondary, fontWeight: "600" }]}
          >{t`Downloads (${String(downloads.length)})`}</Text>
          {downloads.slice(0, 8).map((entry, index) => (
            <View
              key={`${entry.origin}-${String(index)}`}
              style={{
                paddingHorizontal: mobileSpacing.sm,
                paddingVertical: mobileSpacing.xs,
                borderRadius: radii.sm,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.hairline,
                backgroundColor: colors.surface,
              }}
            >
              <Text
                numberOfLines={1}
                style={[mobileTypography.caption, { color: colors.textPrimary }]}
              >
                {entry.kind === "saved" ? entry.path : entry.name}
              </Text>
              <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {entry.kind === "saved"
                  ? t`${String(Math.max(1, Math.round(entry.sizeBytes / 1024)))} KB · ${entry.mediaType}`
                  : t`Blocked (${entry.reason})`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <Pressable onPress={() => void refresh()} testID="mobile-browser-surface-refresh">
        <Text style={styles.refresh}>{t("Refresh")}</Text>
      </Pressable>
    </View>
  );
}
