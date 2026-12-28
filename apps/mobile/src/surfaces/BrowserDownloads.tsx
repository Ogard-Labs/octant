import type {
  MobileBrowserDownloadEntry,
  MobileMentionFileScope,
  MobileRemoteTransport,
} from "@octant/client-runtime";
import type { BrowserDownloadRefusalReason } from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, useTheme } from "../../design-system";
import { t, tShared } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { MOBILE_COPY } from "../copy";
import { ImagePreviewModal } from "../ui/ImagePreviewModal";
import { ToolButton } from "../ui/ToolButton";
import { canPreviewDownload, readDownloadPreview } from "./browserDownloadPreview";
import {
  handleFilePreviewRead,
  openCachedNativePreview,
  type ImagePreviewModalState,
} from "./presentFilePreview";
import { Text } from "../ui/Text";
import { MIN_TAP_TARGET } from "../ui/touchTarget";

const REFUSALS: Readonly<Record<BrowserDownloadRefusalReason, string>> = {
  "too-large": t("This file was larger than the download limit."),
  executable: t("Programs and installers are blocked."),
  denied: t("The download was denied."),
  cancelled: t("The download was canceled."),
  expired: t("The download request expired."),
  symlink: t("The destination was a symbolic link."),
  unavailable: t("The file was unavailable."),
  changed: t("The file changed before it could be saved."),
};

/**
 * Location stays available even when the saved file cannot be read.
 * Preview uses the same scoped file reads as the Files pane on an explicit tap.
 */
export function BrowserDownloads({
  downloads,
  scope,
  transport,
}: {
  readonly scope: MobileMentionFileScope | undefined;
  readonly transport: MobileRemoteTransport;
  readonly downloads: ReadonlyArray<MobileBrowserDownloadEntry>;
}) {
  const { colors } = useTheme();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<MobileBrowserDownloadEntry>();
  const [opening, setOpening] = useState<MobileBrowserDownloadEntry>();
  const [notice, setNotice] = useState<{ entry: MobileBrowserDownloadEntry; message: string }>();
  const [image, setImage] = useState<{
    entry: MobileBrowserDownloadEntry;
    value: ImagePreviewModalState;
  }>();
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    setImage(undefined);
    setOpening(undefined);
    setNotice(undefined);
    return () => {
      request.current?.abort();
      request.current = undefined;
    };
  }, [downloads, transport]);

  const preview = async (entry: MobileBrowserDownloadEntry) => {
    if (!scope || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const failed = (message: string) => {
      if (signal.aborted) return;
      setOpen(entry);
      setNotice({ entry, message });
    };
    setNotice(undefined);
    setOpening(entry);
    try {
      const result = await readDownloadPreview(transport, scope, entry, signal);
      if (!signal.aborted)
        await handleFilePreviewRead(result, {
          onImage: (value) => setImage({ entry, value }),
          onError: failed,
        });
    } catch {
      failed(MOBILE_COPY.filePreviewUnavailable);
    } finally {
      if (!signal.aborted) {
        setOpening(undefined);
        request.current = undefined;
      }
    }
  };
  if (!downloads.length) return null;
  const text = [mobileTypography.caption, { color: colors.textPrimary }];
  const note = [mobileTypography.caption, { color: colors.textSecondary }];
  const action = [mobileTypography.caption, { color: colors.accent }];
  return (
    <View style={styles.group} testID="mobile-browser-surface-downloads">
      <Text
        style={[note, { fontWeight: "600" }]}
      >{t`Downloads (${String(downloads.length)})`}</Text>
      {(all ? downloads : downloads.slice(0, 8)).map((entry, index) => {
        const style = [
          styles.item,
          { backgroundColor: colors.surface, borderColor: colors.hairline },
        ];
        if (entry.kind === "refused")
          return (
            <View key={index} style={style} testID={`mobile-browser-download-refused-${index}`}>
              <Text style={text}>{formatScreenshotSafeLabel(entry.name)}</Text>
              <Text style={note}>{REFUSALS[entry.reason]}</Text>
            </View>
          );
        const expanded = open === entry;
        const path = formatScreenshotSafeLabel(entry.path, 1024);
        const folder = entry.destination
          ? formatScreenshotSafeLabel(entry.destination.label)
          : undefined;
        const name = path.split("/").at(-1) ?? path;
        return (
          <View key={index} style={style}>
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => setOpen(expanded ? undefined : entry)}
                style={[styles.row, { flex: 1 }]}
                testID={`mobile-browser-download-${index}`}
              >
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} ellipsizeMode="middle" style={text}>
                    {name}
                  </Text>
                  <Text numberOfLines={1} style={note}>
                    {t`${String(Math.max(1, Math.round(entry.sizeBytes / 1024)))} KB · ${entry.mediaType}`}
                  </Text>
                </View>
                <Text style={action}>{expanded ? t("Hide") : t("Location")}</Text>
              </Pressable>
              {scope && canPreviewDownload(entry, scope) && (
                <ToolButton
                  label={t("Preview")}
                  accessibilityLabel={`${t("Preview")} · ${name}`}
                  testID={`mobile-browser-download-preview-${index}`}
                  busy={entry === opening}
                  disabled={opening !== undefined}
                  onPress={() => void preview(entry)}
                />
              )}
            </View>
            {expanded ? (
              <View style={styles.group} testID={`mobile-browser-download-path-${index}`}>
                <Text style={note}>
                  {folder === undefined
                    ? t("Saved in this thread’s workspace on the computer")
                    : t`Saved on the computer in ${folder}`}
                </Text>
                <Text selectable style={text}>
                  {path}
                </Text>
                {notice?.entry === entry && (
                  <Text style={note} accessibilityLiveRegion="polite">
                    {tShared(notice.message)}
                  </Text>
                )}
              </View>
            ) : null}
          </View>
        );
      })}
      {image && (
        <ImagePreviewModal
          visible
          uri={image.value.uri}
          title={image.value.title}
          onClose={() => setImage(undefined)}
          onOpenNativeViewer={() =>
            void openCachedNativePreview(image.value, (message) => {
              setImage(undefined);
              setOpen(image.entry);
              setNotice({ entry: image.entry, message });
            })
          }
        />
      )}
      {downloads.length > 8 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          onPress={() => setAll(!all)}
          style={styles.row}
          testID="mobile-browser-downloads-toggle"
        >
          <Text style={action}>{all ? t("Show fewer") : t("Show all downloads")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: mobileSpacing.xs },
  item: {
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: mobileSpacing.xs,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    gap: mobileSpacing.xs,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: MIN_TAP_TARGET,
    gap: mobileSpacing.sm,
  },
});
