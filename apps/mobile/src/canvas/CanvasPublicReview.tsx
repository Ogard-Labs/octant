import { useState } from "react";
import { Image, ScrollView, StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { CanvasExportApprovalCard, CanvasVersion } from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { t, tShared } from "../language/translate";
import { importDropLines } from "../surfaces/projectToolsPresentation";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { CanvasFullScreen } from "./CanvasFullScreen";
import { importReport } from "./canvasImportReport";

export function isCurrentPublication(card: CanvasExportApprovalCard, version: CanvasVersion) {
  return (
    card.targetId === "public-link" &&
    card.format === "share-document" &&
    card.canvasId === version.canvasId &&
    card.versionId === version.versionId &&
    card.sequence === version.sequence
  );
}

export function CanvasPublicReview({
  card,
  serviceUrl,
  hasPassword,
  transport,
}: {
  readonly card: CanvasExportApprovalCard;
  readonly serviceUrl: string;
  readonly hasPassword: boolean;
  readonly transport: MobileRemoteTransport;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const updates = card.destinationLinkTerms?.updatesLink;
  const protectedLink = hasPassword || card.destinationLinkTerms?.hasPassword === true;
  const imported = importReport(transport, card.canvasId);
  const images = card.images ?? [];
  return (
    <View testID="mobile-canvas-public-review" style={styles.group}>
      <Text
        style={[styles.title, { color: colors.textStrong }]}
      >{t`${card.title} · Version ${card.sequence}`}</Text>
      <Text selectable style={[styles.line, { color: colors.textPrimary }]}>
        {updates === undefined
          ? t`Publish to ${serviceUrl}`
          : t`Replace the document at ${updates}`}
      </Text>
      <Text style={[styles.line, { color: colors.textPrimary }]}>
        {protectedLink
          ? t("Anyone with the link and password can view this version.")
          : t("Anyone with the link can view this version.")}
      </Text>
      {card.destinationNote ? (
        <Text style={[styles.line, { color: colors.textSecondary }]}>
          {tShared(card.destinationNote)}
        </Text>
      ) : null}
      {imported === undefined ? null : (
        <View style={styles.group}>
          <Text style={[styles.title, { color: colors.textStrong }]}>{t("Removed on import")}</Text>
          {(imported.removed.length === 0
            ? [t("Nothing removed")]
            : importDropLines(imported.removed)
          ).map((line) => (
            <Text key={line} style={[styles.line, { color: colors.textSecondary }]}>
              {line}
            </Text>
          ))}
        </View>
      )}
      {card.payload !== undefined || images.length > 0 ? (
        <View style={styles.details}>
          <ToolButton
            label={t("Review shared content")}
            onPress={() => setOpen(true)}
            testID="mobile-canvas-review-content"
          />
        </View>
      ) : null}
      {open ? (
        <CanvasFullScreen
          title={t`Version ${card.sequence} · Public link`}
          onClose={() => setOpen(false)}
        >
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={[styles.title, { color: colors.textStrong }]}>
              {t("What will be sent")}
            </Text>
            {images.map((image) => (
              <View key={image.imageRef} style={styles.group}>
                <Image
                  source={{ uri: `data:${image.mediaType};base64,${image.data}` }}
                  style={styles.image}
                  resizeMode="contain"
                  accessibilityLabel={image.imageRef}
                />
                <Text
                  selectable
                  style={[styles.meta, { color: colors.textSecondary }]}
                >{`${image.imageRef} · ${image.mediaType} · ${image.byteLength} B · SHA-256 ${image.sha256}`}</Text>
              </View>
            ))}
            {card.payload === undefined ? null : (
              <Text selectable style={[styles.meta, { color: colors.textPrimary }]}>
                {card.payload}
              </Text>
            )}
          </ScrollView>
        </CanvasFullScreen>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  group: { gap: space.xs },
  title: { ...typography.rowLabel, fontWeight: "600" },
  line: { ...typography.detail },
  meta: { ...typography.caption },
  details: { alignItems: "flex-start" },
  content: { padding: space.md, gap: space.md },
  image: { width: "100%", height: 232 },
});
