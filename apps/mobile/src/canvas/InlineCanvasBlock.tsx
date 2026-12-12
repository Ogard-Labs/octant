import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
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
} from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { InlineCanvasPage } from "./InlineCanvasPage";
import { resolveInlineCanvasPageUrl } from "./inlineCanvasPageUrl";

type VisualState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly src: string; readonly html?: string | undefined }
  | { readonly kind: "unavailable"; readonly reason: string };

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
  /** When true, loads automatically without an extra tap (e.g. inline thread visuals). */
  readonly autoLoad?: boolean;
  /** Chromeless layout for inline visuals inside transcripts. */
  readonly chromeless?: boolean;
  readonly testID?: string;
}) {
  const { colors, scheme } = useTheme();
  const [state, setState] = useState<VisualState>({ kind: "idle" });
  const { transport, origin, canvasId, versionId, block, autoLoad } = props;
  const loadGenRef = useRef(0);
  const loadAbortRef = useRef<AbortController | undefined>(undefined);

  const load = useCallback(async () => {
    loadAbortRef.current?.abort();
    const gen = ++loadGenRef.current;
    if (origin === undefined) {
      setState({ kind: "unavailable", reason: "Connect to this computer to view this visual." });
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
          frameTheme: {
            scheme,
            tokens: [
              ["--oct-bg", colors.surface],
              ["--oct-fg", colors.textPrimary],
              ["--oct-muted", colors.textSecondary],
              ["--oct-accent", colors.accent],
              ["--oct-border", colors.hairlineStrong],
            ],
          },
        },
        controller.signal,
      );
      if (controller.signal.aborted || loadGenRef.current !== gen) return;
      if (outcome.kind === "ready") {
        const src = resolveInlineCanvasPageUrl(origin, outcome.page);
        if (src === undefined) {
          setState({ kind: "unavailable", reason: "The host returned an unexpected visual path." });
          return;
        }
        if (Platform.OS !== "web") {
          const fetched = await fetchMobileCanvasDesignPageHtml(
            transport,
            outcome.page,
            controller.signal,
          );
          if (controller.signal.aborted || loadGenRef.current !== gen) return;
          if (fetched.kind !== "ready") {
            setState({ kind: "unavailable", reason: fetched.reason });
            return;
          }
          setState({ kind: "ready", src, html: fetched.html });
          return;
        }
        setState({ kind: "ready", src });
        return;
      }
      setState({
        kind: "unavailable",
        reason:
          outcome.kind === "unauthorized"
            ? "This session cannot run interactive visuals on this computer."
            : outcome.reason,
      });
    } catch {
      if (controller.signal.aborted || loadGenRef.current !== gen) return;
      setState({ kind: "unavailable", reason: "Could not load this visual from the computer." });
    }
  }, [
    block.blockId,
    canvasId,
    colors.accent,
    colors.hairlineStrong,
    colors.surface,
    colors.textPrimary,
    colors.textSecondary,
    origin,
    scheme,
    transport,
    versionId,
  ]);

  useEffect(() => {
    if (autoLoad === true) void load();
    return () => {
      loadGenRef.current += 1;
      loadAbortRef.current?.abort();
    };
  }, [autoLoad, load]);

  return (
    <View
      style={props.chromeless === true ? styles.chromeless : styles.wrap}
      testID={props.testID ?? `mobile-canvas-visual-${String(block.blockId)}`}
    >
      {props.chromeless === true ? null : (
        <View style={styles.bar}>
          <Text numberOfLines={1} style={[styles.title, { color: colors.textSecondary }]}>
            {block.title}
          </Text>
          {state.kind === "ready" ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setState({ kind: "idle" })}
              style={[styles.pill, { backgroundColor: colors.control }]}
              testID={`mobile-canvas-visual-stop-${String(block.blockId)}`}
            >
              <Icon color={colors.textSecondary} name="stop" size={12} />
              <Text style={[styles.pillLabel, { color: colors.textPrimary }]}>Stop</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={state.kind === "loading"}
              hitSlop={6}
              onPress={() => void load()}
              style={[styles.pill, { backgroundColor: colors.control }]}
              testID={`mobile-canvas-visual-run-${String(block.blockId)}`}
            >
              <Icon color={colors.accent} name="play-outline" size={12} />
              <Text style={[styles.pillLabel, { color: colors.accent }]}>
                {block.runsScript === true ? "Run preview" : "Preview"}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {state.kind === "loading" ? (
        <ActivityIndicator color={colors.accent} size="small" />
      ) : state.kind === "ready" ? (
        <InlineCanvasPage
          html={state.html}
          onStop={(reason) => setState({ kind: "unavailable", reason })}
          src={state.src}
          testID={`mobile-canvas-visual-frame-${String(block.blockId)}`}
          title={block.title}
        />
      ) : state.kind === "unavailable" ? (
        <Text style={[styles.note, { color: colors.textSecondary }]}>{state.reason}</Text>
      ) : null}
    </View>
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
