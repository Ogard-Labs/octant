import {
  listMobileThreadImageArtifacts,
  loadMobileThreadImageArtifactBytes,
  type MobileRemoteTransport,
  type MobileThreadImageArtifact,
} from "@octant/client-runtime";
import type { ImageJobThreadKind } from "@octant/contracts";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { ImagePreviewModal } from "../ui/ImagePreviewModal";
import { presentNativeFilePreview } from "../ui/octantNativeUi";
import { transcriptTarget } from "../ui/transcriptLayout";
import { imageDataUriFromBytes, writeFilePreviewCache } from "./filePreviewCache";
import { t, tShared } from "../language/translate";

export interface ThreadImageArtifactsProps {
  readonly threadKind: ImageJobThreadKind;
  readonly threadId: string;
  readonly transport: MobileRemoteTransport | undefined;
  /** Changes as the thread moves, so an image a reply makes is listed when it is done. */
  readonly refreshKey?: string | undefined;
}

/**
 * Lists completed generated images on a thread and opens any tapped image in
 * the native full-screen image preview modal (with Quick Look / system viewer
 * handoff). Uses only the existing forwarded image job & artifact routes.
 */
export function ThreadImageArtifacts(props: ThreadImageArtifactsProps) {
  const { colors } = useTheme();
  const [artifacts, setArtifacts] = useState<ReadonlyArray<MobileThreadImageArtifact>>([]);
  const [loadingId, setLoadingId] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [opened, setOpened] = useState<
    | {
        readonly title: string;
        readonly uri: string;
        readonly mediaType: string;
        readonly bytes: Uint8Array;
      }
    | undefined
  >();

  useEffect(() => {
    if (props.transport === undefined) {
      setArtifacts([]);
      return;
    }
    const controller = new AbortController();
    void listMobileThreadImageArtifacts({
      transport: props.transport,
      threadKind: props.threadKind,
      scopeId: props.threadId,
      signal: controller.signal,
    }).then((items) => {
      // A read that failed answers with nothing, so nothing never clears the list.
      if (!controller.signal.aborted && items.length > 0) setArtifacts(items);
    });
    return () => controller.abort();
  }, [props.refreshKey, props.threadId, props.threadKind, props.transport]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { gap: space.xs },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          minHeight: transcriptTarget,
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
          borderRadius: radii.md,
          backgroundColor: colors.control,
        },
        label: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
        },
        error: { color: colors.danger, fontSize: typography.caption.fontSize },
      }),
    [colors],
  );

  if (artifacts.length === 0) return null;

  const openArtifact = async (artifact: MobileThreadImageArtifact) => {
    if (props.transport === undefined || loadingId !== undefined) return;
    setLoadingId(artifact.attachmentId);
    setError(undefined);
    const loaded = await loadMobileThreadImageArtifactBytes({
      transport: props.transport,
      jobId: artifact.jobId,
      attachmentId: artifact.attachmentId,
    });
    setLoadingId(undefined);
    if (loaded.status !== "ready") {
      setError(loaded.message);
      return;
    }
    const ext = loaded.mediaType.split("/")[1] ?? "png";
    setOpened({
      title: `${formatScreenshotSafeLabel(artifact.label, 48) || "image"}.${ext}`,
      uri: imageDataUriFromBytes(loaded.bytes, loaded.mediaType),
      mediaType: loaded.mediaType,
      bytes: loaded.bytes,
    });
  };

  const openInSystemViewer = async () => {
    if (opened === undefined) return;
    const cached = writeFilePreviewCache({ fileName: opened.title, bytes: opened.bytes });
    const outcome = await presentNativeFilePreview({
      fileUri: cached.uri,
      title: opened.title,
      mimeType: opened.mediaType,
    });
    if (Platform.OS === "ios") cached.cleanup();
    if (outcome === "unsupported") setError(MOBILE_COPY.filePreviewUnsupported);
    else if (outcome !== "presented") setError(MOBILE_COPY.filePreviewUnavailable);
  };

  return (
    <View style={styles.wrap} testID="mobile-thread-image-artifacts">
      {artifacts.map((artifact) => {
        const label = formatScreenshotSafeLabel(artifact.label, 64) || t("Generated image");
        const busy = loadingId === artifact.attachmentId;
        return (
          <Pressable
            accessibilityLabel={t`Preview image: ${label}`}
            accessibilityRole="button"
            disabled={busy}
            key={`${artifact.jobId}:${artifact.attachmentId}`}
            onPress={() => void openArtifact(artifact)}
            style={styles.row}
            testID={`mobile-thread-image-${artifact.attachmentId}`}
          >
            <Icon color={colors.accent} name="image-outline" size={18} />
            <Text numberOfLines={1} style={styles.label}>
              {label}
            </Text>
            {busy ? (
              <ActivityIndicator color={colors.accent} size="small" />
            ) : (
              <Icon color={colors.textTertiary} name="chevron-forward" size={15} />
            )}
          </Pressable>
        );
      })}
      {error !== undefined ? <Text style={styles.error}>{tShared(error)}</Text> : null}
      <ImagePreviewModal
        onClose={() => setOpened(undefined)}
        onOpenNativeViewer={() => void openInSystemViewer()}
        title={opened?.title ?? ""}
        uri={opened?.uri}
        visible={opened !== undefined}
      />
    </View>
  );
}
