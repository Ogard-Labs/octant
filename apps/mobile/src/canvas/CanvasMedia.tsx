import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import {
  loadMobileCanvasImage,
  readMobileCanvasVideo,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  canvasImageBlockDrawsPicture,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasImageBlock,
  type CanvasVideoBlock,
} from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { t } from "../language/translate";
import { ZoomImage } from "./CanvasFullScreen";
import { ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { canPlayCanvasVideo, CanvasVideoPlayer } from "./CanvasVideoPlayer";

interface Source {
  readonly canvasId: string;
  readonly versionId: string;
  readonly transport: MobileRemoteTransport;
  readonly artifactTitle: string;
}

type Picture =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "loaded"; readonly uri: string };

/** Read the recorded image only. A source citation has no bitmap, never dereference it. */
export function CanvasImage({
  canvasId,
  versionId,
  transport,
  artifactTitle,
  block,
}: Source & { readonly block: CanvasImageBlock }) {
  const { colors } = useTheme();
  const [picture, setPicture] = useState<Picture>({ kind: "loading" });
  const [aspect, setAspect] = useState(1.6);
  const [full, setFull] = useState(false);
  const [attempt, retry] = useState(0);
  const stored = canvasImageBlockDrawsPicture(block);
  const title = block.title ?? t("Image");
  useEffect(() => {
    if (!stored) return;
    const controller = new AbortController();
    setPicture({ kind: "loading" });
    void loadMobileCanvasImage(
      transport,
      {
        canvasId: decodeCanvasId(canvasId),
        versionId: decodeCanvasVersionId(versionId),
        blockId: block.blockId,
      },
      controller.signal,
    )
      .then((uri) => {
        if (!controller.signal.aborted)
          setPicture(uri === undefined ? { kind: "unavailable" } : { kind: "loaded", uri });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPicture({ kind: "unavailable" });
      });
    return () => controller.abort();
  }, [canvasId, versionId, transport, block.blockId, stored, attempt]);
  return (
    <ListSection title={title}>
      <View style={styles.body}>
        {!stored ? (
          <Text style={[styles.note, { color: colors.textSecondary }]}>
            {t("This image is a source reference. Only the description is available.")}
          </Text>
        ) : picture.kind === "loading" ? (
          <ActivityIndicator color={colors.accent} />
        ) : picture.kind === "loaded" ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Full screen · ${block.alt}`}
              style={styles.frame}
              onPress={() => setFull(true)}
              testID={`mobile-canvas-image-${block.blockId}`}
            >
              <Image
                resizeMode="contain"
                source={{ uri: picture.uri }}
                style={[styles.image, { aspectRatio: aspect }]}
                onLoad={({ nativeEvent: { source } }) => {
                  if (source?.width > 0 && source.height > 0)
                    setAspect(source.width / source.height);
                }}
                onError={() => {
                  setFull(false);
                  setPicture({ kind: "unavailable" });
                }}
              />
              <Text style={[styles.action, { color: colors.accent }]}>{t("Full screen")}</Text>
            </Pressable>
            {full ? (
              <ZoomImage
                blockId={block.blockId}
                title={block.title ?? block.alt}
                uri={picture.uri}
                onClose={() => setFull(false)}
              />
            ) : null}
          </>
        ) : (
          <>
            <Text
              style={[styles.note, { color: colors.textSecondary }]}
            >{t`Image unavailable. On your computer, open Artifacts → ${artifactTitle} → ${block.title ?? block.alt}.`}</Text>
            <ToolButton label={t("Try again")} onPress={() => retry(attempt + 1)} />
          </>
        )}
        <Description block={block} />
      </View>
    </ListSection>
  );
}

/** Playback is requested by the reader and only by the recorded block's identity. */
export function CanvasVideo({
  canvasId,
  versionId,
  transport,
  block,
}: Source & { readonly block: CanvasVideoBlock }) {
  const [open, setOpen] = useState(false);
  const read = useCallback(
    (signal: AbortSignal, write: (bytes: Uint8Array) => void) =>
      readMobileCanvasVideo(
        transport,
        {
          canvasId: decodeCanvasId(canvasId),
          versionId: decodeCanvasVersionId(versionId),
          blockId: block.blockId,
        },
        signal,
        write,
      ),
    [canvasId, versionId, transport, block.blockId],
  );
  return (
    <ListSection
      title={t("Video")}
      {...(canPlayCanvasVideo
        ? {
            action: {
              label: open ? t("Close video") : t("Watch video"),
              onPress: () => setOpen(!open),
              testID: `mobile-canvas-video-${block.blockId}`,
            },
          }
        : {})}
    >
      {open || !canPlayCanvasVideo ? <CanvasVideoPlayer read={read} /> : null}
      <View style={styles.body}>
        <Description block={block} />
      </View>
    </ListSection>
  );
}

function Description({ block }: { readonly block: CanvasImageBlock | CanvasVideoBlock }) {
  const { colors } = useTheme();
  return (
    <>
      <Text selectable style={[styles.note, { color: colors.textPrimary }]}>
        {block.alt}
      </Text>
      {block.caption && block.caption !== block.alt ? (
        <Text selectable style={[styles.note, { color: colors.textSecondary }]}>
          {block.caption}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.md, gap: space.sm, alignItems: "flex-start" },
  frame: { width: "100%", alignItems: "center", minHeight: 44 },
  image: { width: "100%", maxHeight: 420 },
  action: { ...typography.caption, fontWeight: "600", paddingTop: space.xs },
  note: { ...typography.detail },
});
