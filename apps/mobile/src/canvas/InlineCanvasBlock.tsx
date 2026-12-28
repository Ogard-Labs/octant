import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import {
  fetchMobileCanvasDesignPageHtml,
  runMobileCanvasDesign,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCanvasBlockId,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasDesignBlock,
  type CanvasDesignFrame,
} from "@octant/contracts";
import type { CanvasFrameTheme } from "@octant/contracts/canvas";
import { radii, space, typography, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { ZoomPicture } from "./CanvasFullScreen";
import { INLINE_CANVAS_MAX_HEIGHT, INLINE_CANVAS_MIN_HEIGHT } from "./inlineCanvasPageUrl";
import { InlineCanvasPage } from "./InlineCanvasPage";
import { resolveInlineCanvasPageUrl } from "./inlineCanvasPageUrl";
import { t, tShared } from "../language/translate";

type StoppedVisual =
  | { readonly kind: "idle" }
  | { readonly kind: "unavailable"; readonly reason: string };

export type StoppedVisuals = Map<string, StoppedVisual>;

type VisualState =
  | StoppedVisual
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly src: string;
      readonly html?: string | undefined;
      readonly signal: AbortSignal;
    };

/**
 * Runs a Canvas design or inline HTML visual block (`octant_html`) via the
 * host's single-use `/api/canvas/design-run` ticket, synced to mobile's active
 * light/dark theme, inside a sandboxed WebView.
 */
export function InlineCanvasBlock(props: {
  readonly transport: MobileRemoteTransport;
  readonly origin: string | undefined;
  readonly canvasId: string;
  readonly versionId: string;
  readonly block: CanvasDesignBlock;
  /** A frame selected for a full-screen preview in the artifact reader. */
  readonly fullScreenFrame?: CanvasDesignFrame;
  /** When true, loads automatically without an extra tap (e.g. inline thread visuals). */
  readonly autoLoad?: boolean;
  /** Chromeless layout for inline visuals inside transcripts. */
  readonly chromeless?: boolean;
  readonly stoppedVisuals?: RefObject<StoppedVisuals>;
  readonly testID?: string;
}) {
  const { colors, scheme } = useTheme();
  const [state, setState] = useState<VisualState>({ kind: "idle" });
  const { transport, origin, canvasId, versionId, block, autoLoad, chromeless } = props;
  const localStops = useRef<StoppedVisuals>(new Map());
  const stops = props.stoppedVisuals ?? localStops;
  const frameId = props.fullScreenFrame?.frameId;
  const visualKey = JSON.stringify([
    transport.hostId,
    canvasId,
    versionId,
    block.blockId,
    ...(frameId === undefined ? [] : [frameId]),
  ]);
  const loadAbortRef = useRef<AbortController | undefined>(undefined);

  const frameTheme = useMemo<CanvasFrameTheme | undefined>(
    () =>
      block.theme === "workspace"
        ? {
            scheme,
            tokens: [
              ["--oct-bg", colors.surface],
              ["--oct-fg", colors.textPrimary],
              ["--oct-muted", colors.textSecondary],
              ["--oct-accent", colors.accent],
              ["--oct-border", colors.hairlineStrong],
            ],
          }
        : undefined,
    [
      block.theme,
      scheme,
      colors.surface,
      colors.textPrimary,
      colors.textSecondary,
      colors.accent,
      colors.hairlineStrong,
    ],
  );
  // Read the latest theme on Run. Changing colors must not consume another ticket.
  const latestTheme = useRef(frameTheme);
  latestTheme.current = frameTheme;
  const stop = useCallback(
    (reason?: string) => {
      loadAbortRef.current?.abort();
      const next: StoppedVisual =
        reason === undefined ? { kind: "idle" } : { kind: "unavailable", reason };
      stops.current.set(visualKey, next);
      setState(next);
    },
    [stops, visualKey],
  );

  const load = useCallback(async () => {
    loadAbortRef.current?.abort();
    stops.current.delete(visualKey);
    if (origin === undefined) {
      stop(t("Connect to this computer to view this visual."));
      return;
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setState({ kind: "loading" });
    try {
      const outcome = await runMobileCanvasDesign(
        transport,
        {
          canvasId: decodeCanvasId(canvasId),
          versionId: decodeCanvasVersionId(versionId),
          blockId: decodeCanvasBlockId(String(block.blockId)),
          ...(frameId === undefined ? {} : { frameId }),
          ...(latestTheme.current === undefined ? {} : { frameTheme: latestTheme.current }),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (outcome.kind === "ready") {
        const src = resolveInlineCanvasPageUrl(origin, outcome.page);
        if (src === undefined) {
          stop(t("The host returned an unexpected visual path."));
          return;
        }
        if (Platform.OS !== "web") {
          const fetched = await fetchMobileCanvasDesignPageHtml(
            transport,
            outcome.page,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          if (fetched.kind !== "ready") {
            stop(fetched.reason);
            return;
          }
          setState({ kind: "ready", src, html: fetched.html, signal: controller.signal });
          return;
        }
        setState({ kind: "ready", src, signal: controller.signal });
        return;
      }
      stop(
        outcome.kind === "unauthorized"
          ? t("This session cannot run interactive visuals on this computer.")
          : outcome.reason,
      );
    } catch {
      if (!controller.signal.aborted) stop(t("Could not load this visual from the computer."));
    }
  }, [block.blockId, canvasId, frameId, origin, stop, stops, transport, versionId, visualKey]);

  const loadOnOpen = autoLoad === true ? load : undefined;
  useEffect(() => {
    const stopped = stops.current.get(visualKey);
    if (stopped !== undefined) setState(stopped);
    else if (loadOnOpen !== undefined) void loadOnOpen();
    else setState({ kind: "idle" });
    return () => loadAbortRef.current?.abort();
  }, [loadOnOpen, stops, visualKey]);

  const canStop = state.kind === "ready" || (chromeless === true && state.kind === "loading");
  const runLabel = chromeless
    ? state.kind === "unavailable"
      ? t("Run again")
      : t("Run")
    : block.runsScript === true
      ? t("Run preview")
      : t("Preview");
  const label = canStop ? t("Stop") : runLabel;
  const controls = (
    <View style={[styles.bar, chromeless && styles.footer]}>
      {chromeless ? (
        state.kind === "ready" ? (
          <Text style={[styles.note, { color: colors.textSecondary }]}>{t("Running")}</Text>
        ) : null
      ) : (
        <Text numberOfLines={1} style={[styles.title, { color: colors.textSecondary }]}>
          {props.fullScreenFrame === undefined ? block.title : t("Full screen")}
        </Text>
      )}
      <Pressable
        accessibilityLabel={`${label} ${block.title}`}
        accessibilityRole="button"
        disabled={!canStop && state.kind === "loading"}
        hitSlop={6}
        onPress={() => (canStop ? stop() : void load())}
        style={[
          styles.pill,
          chromeless ? styles.inlineButton : { backgroundColor: colors.control },
        ]}
        testID={`mobile-canvas-visual-${canStop ? "stop" : "run"}-${String(block.blockId)}`}
      >
        <Icon
          color={canStop ? colors.textSecondary : colors.accent}
          name={canStop ? "stop" : "play-outline"}
          size={12}
        />
        <Text style={[styles.pillLabel, { color: canStop ? colors.textPrimary : colors.accent }]}>
          {label}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <View
      style={chromeless ? styles.chromeless : styles.wrap}
      testID={props.testID ?? `mobile-canvas-visual-${String(block.blockId)}`}
    >
      {chromeless ? null : controls}
      {state.kind === "loading" ? (
        <ActivityIndicator color={colors.accent} size="small" />
      ) : state.kind === "ready" ? (
        props.fullScreenFrame !== undefined ? (
          <FramePreview
            frame={props.fullScreenFrame}
            block={block}
            page={state}
            onClose={stop}
            frameTheme={frameTheme}
          />
        ) : (
          <InlineCanvasPage
            html={state.html}
            frameTheme={frameTheme}
            onStop={(reason) => {
              if (!state.signal.aborted) stop(reason);
            }}
            src={state.src}
            testID={`mobile-canvas-visual-frame-${String(block.blockId)}`}
            title={block.title}
          />
        )
      ) : state.kind === "unavailable" ? (
        <Text style={[styles.note, { color: colors.textSecondary }]}>{tShared(state.reason)}</Text>
      ) : null}
      {chromeless ? controls : null}
    </View>
  );
}

/** Keep the same sandbox mounted while zooming. A ticket can be redeemed only once. */
function FramePreview({
  frame,
  block,
  page,
  onClose,
  frameTheme,
}: {
  readonly frame: CanvasDesignFrame;
  readonly block: CanvasDesignBlock;
  readonly page: Extract<VisualState, { kind: "ready" }>;
  readonly onClose: (reason?: string) => void;
  readonly frameTheme: CanvasFrameTheme | undefined;
}) {
  const viewport = useWindowDimensions();
  const width = Math.max(1, frame.customSize?.width ?? viewport.width);
  const height = Math.min(
    INLINE_CANVAS_MAX_HEIGHT,
    Math.max(INLINE_CANVAS_MIN_HEIGHT, frame.customSize?.height ?? viewport.height - 120),
  );
  return (
    <ZoomPicture
      title={frame.title}
      blockId={JSON.stringify([block.blockId, frame.frameId])}
      width={width}
      height={height}
      interactive
      onClose={() => onClose()}
      draw={(scaledWidth) => (
        <View
          style={{
            width,
            height,
            transformOrigin: "top left",
            transform: [{ scale: scaledWidth / width }],
          }}
        >
          <InlineCanvasPage
            html={page.html}
            src={page.src}
            title={frame.title}
            frameTheme={frameTheme}
            initialHeight={height}
            testID={`mobile-canvas-visual-frame-${String(block.blockId)}`}
            onStop={(reason) => {
              if (!page.signal.aborted) onClose(reason);
            }}
          />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: space.md,
    gap: space.xs,
  },
  chromeless: {
    gap: space.xs,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  footer: {
    justifyContent: "flex-end",
  },
  inlineButton: {
    minHeight: 44,
  },
  title: {
    flex: 1,
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
  pill: {
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radii.sm,
  },
  pillLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  note: {
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
  },
});
