import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, View } from "react-native";
import {
  loadMobileThreadImageArtifactBytes,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import { space, typography, useTheme } from "../../design-system";
import { spokenLocale, t, tShared } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ZoomImage } from "./CanvasFullScreen";
import { ListRow } from "../ui/NativeChrome";
import { supportsNativeFilePreview } from "../ui/octantNativeUi";
import { Text } from "../ui/Text";
import type { LibraryMedia } from "./artifactResults";
import { ArtifactScroll } from "./ArtifactScroll";
import { LibraryVideo } from "./LibraryVideo";

interface MediaProps {
  readonly transport: MobileRemoteTransport;
  readonly media: LibraryMedia;
  readonly canExport: boolean;
  readonly visible: boolean;
  readonly computerLabel: string | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function LibraryMediaView(props: MediaProps) {
  const { media } = props;
  const key = JSON.stringify([
    media.kind,
    media.item.jobId,
    media.kind === "image" ? media.item.attachmentId : undefined,
    media.kind === "image" ? media.item.mime : undefined,
    media.item.threadKind,
    media.item.scopeId,
    media.item.size,
  ]);
  return <MediaDetail key={key} {...props} />;
}

function MediaDetail({ transport, media, canExport, computerLabel, onBack, visible }: MediaProps) {
  const { colors } = useTheme();
  const [sourceHost] = useState(transport.hostId);
  // The embedded library stays mounted when another tab opens. Release the
  // player, bytes and any picker in flight until the reader returns.
  if (!visible) return null;
  const created = new Date(media.item.createdAt).toLocaleString(spokenLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const title = formatScreenshotSafeLabel(
    media.item.prompt ?? [media.kind === "image" ? t("Image") : t("Video"), created].join(" · "),
  );
  const source = [
    computerLabel,
    media.item.projectName,
    media.kind === "video"
      ? t`${media.item.durationSeconds} s · ${media.item.resolution}`
      : media.item.mime,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={{ flex: 1 }}>
      {onBack && (
        <ListRow
          icon="chevron-back"
          label={t("Back to artifacts")}
          onPress={onBack}
          accessory="none"
          last
        />
      )}
      {transport.hostId !== sourceHost ? (
        <Text style={{ padding: space.md, color: colors.textSecondary }}>
          {t("The computer changed. Choose this item again in Artifacts.")}
        </Text>
      ) : (
        <ArtifactScroll
          testID="mobile-library-media-detail"
          contentContainerStyle={{ padding: space.md, gap: space.md }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...typography.rowLabel, fontWeight: "600", color: colors.textPrimary }}
          >
            {title}
          </Text>
          <Text style={{ ...typography.detail, color: colors.textSecondary }}>
            {formatScreenshotSafeLabel(source)}
          </Text>
          {media.kind === "video" ? (
            <LibraryVideo
              key={String(canExport)}
              canExport={canExport}
              transport={transport}
              item={media.item}
            />
          ) : media.item.threadKind === "image-library" ? (
            <Text
              style={{ color: colors.textSecondary }}
            >{t`Image unavailable. On your computer, open Artifacts → ${t("Images")} → ${title}.`}</Text>
          ) : (
            <LibraryImage
              key={String(canExport)}
              canExport={canExport}
              transport={transport}
              item={media.item}
              title={title}
            />
          )}
        </ArtifactScroll>
      )}
    </View>
  );
}

type ImageResult = { readonly transport: MobileRemoteTransport } & (
  | { readonly error: string }
  | { readonly signal: AbortSignal; readonly bytes: Uint8Array; readonly uri: string }
);

function LibraryImage({
  transport,
  item,
  canExport,
  title,
}: Pick<MediaProps, "canExport" | "transport"> & {
  readonly item: ArtifactLibraryImageEntry;
  readonly title: string;
}) {
  const { colors } = useTheme();
  const [image, setImage] = useState<ImageResult>();
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortSignal | undefined>(undefined);
  const { jobId, attachmentId, mime, size } = item;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setImage(undefined);
    setOpen(false);
    setNotice(undefined);
    setBusy(false);
    void (async () => {
      try {
        const result = await loadMobileThreadImageArtifactBytes({
          transport,
          jobId,
          attachmentId,
          signal,
        });
        if (signal.aborted) return;
        if (result.status !== "ready") {
          setImage({ transport, error: tShared(result.message) });
          return;
        }
        if (result.mediaType !== mime || result.bytes.byteLength !== size) {
          setImage({ transport, error: t("The image changed. Open it again from Artifacts.") });
          return;
        }
        const { imageDataUriFromBytes } = await import("../surfaces/filePreviewCache");
        if (!signal.aborted)
          setImage({
            transport,
            signal,
            bytes: result.bytes,
            uri: imageDataUriFromBytes(result.bytes, mime),
          });
      } catch {
        if (!signal.aborted) setImage({ transport, error: t("Could not open this image.") });
      }
    })();
    return () => controller.abort();
  }, [transport, jobId, attachmentId, mime, size, attempt]);

  if (image?.transport !== transport) return <ActivityIndicator color={colors.accent} />;
  if ("error" in image)
    return (
      <View>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
          {image.error}
        </Text>
        <ListRow
          last
          label={t("Try again")}
          onPress={() => setAttempt((current) => current + 1)}
          accessory="none"
        />
      </View>
    );

  const { signal, bytes, uri } = image;
  const ios = Platform.OS === "ios";
  const canSend = canExport && (ios || Platform.OS === "android");
  const perform = async (action: "open" | "export") => {
    if (!canSend || signal.aborted || pending.current === signal) return;
    pending.current = signal;
    setBusy(true);
    setNotice(undefined);
    try {
      const { exportLibraryImage, imageFileNames } = await import("./libraryImageExport");
      if (signal.aborted) return;
      if (action === "open") {
        const { openCachedNativePreview } = await import("../surfaces/presentFilePreview");
        if (!signal.aborted)
          await openCachedNativePreview(
            { title: imageFileNames[mime], mediaType: mime, bytes },
            (message) => {
              if (!signal.aborted) {
                setOpen(false);
                setNotice(message);
              }
            },
          );
      } else {
        const result = await exportLibraryImage(bytes, mime, signal);
        if (result === "saved" && !signal.aborted) setNotice(t("Image saved."));
      }
    } catch {
      if (!signal.aborted)
        setNotice(
          action === "open"
            ? t("Could not open this image.")
            : ios
              ? t("Could not share this image.")
              : t("Could not save this image."),
        );
    } finally {
      if (pending.current === signal) pending.current = undefined;
      if (!signal.aborted) setBusy(false);
    }
  };
  return (
    <View style={{ gap: space.sm }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("Open image")}
        onPress={() => setOpen(true)}
      >
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={{ width: "100%", height: 260, backgroundColor: colors.surfaceSolid }}
          accessibilityLabel={title}
          onError={() => {
            if (!signal.aborted) setImage({ transport, error: t("Could not open this image.") });
          }}
        />
        <Text
          style={{
            ...typography.caption,
            fontWeight: "600",
            textAlign: "center",
            paddingVertical: space.sm,
            color: colors.accent,
          }}
        >
          {t("Full screen")}
        </Text>
      </Pressable>
      {canSend ? (
        <ListRow
          last
          accessory="none"
          disabled={busy}
          icon={ios ? "share-outline" : "download-outline"}
          label={ios ? t("Save or share image") : t("Save image")}
          onPress={() => void perform("export")}
        />
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>
          {notice}
        </Text>
      ) : null}
      {open ? (
        <ZoomImage
          blockId={item.attachmentId}
          title={title}
          uri={uri}
          onClose={() => setOpen(false)}
          onOpenNativeViewer={
            canSend && supportsNativeFilePreview() ? () => void perform("open") : undefined
          }
        />
      ) : null}
    </View>
  );
}
