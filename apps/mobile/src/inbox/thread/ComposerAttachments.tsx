import { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { radii, space, typography, useTheme } from "../../../design-system";
import { t } from "../../language/translate";
import { MOBILE_COPY } from "../../copy";
import { WAITING_FILES_COPY } from "../../outbox/waitingFilesCopy";
import { Icon } from "../../ui/Icon";
import { IconButton } from "../../ui/IconButton";
import { ImagePreviewModal } from "../../ui/ImagePreviewModal";
import { Text } from "../../ui/Text";
import type { PendingAttachment } from "./pendingAttachments";
import { MissingDraftFiles, type MissingDraftFilesProps } from "../MissingDraftFiles";

const TARGET = Platform.OS === "android" ? 48 : 44;

/**
 * The files waiting to go with the next message. A picture still on this phone
 * shows itself and opens larger; any other file shows its kind and its name.
 */
export function ComposerAttachments(props: {
  readonly attachments: ReadonlyArray<PendingAttachment>;
  readonly missing?: MissingDraftFilesProps;
  readonly uploading: boolean;
  /** The files are being sealed on this phone for a message that waits. */
  readonly saving?: boolean;
  /** The computer answers, so a file still on this phone is on its way. */
  readonly reached?: boolean;
  readonly onRemove: (id: string) => void;
}) {
  const { colors } = useTheme();
  const [opened, setOpened] = useState<PendingAttachment | undefined>(undefined);
  const { reached = true, saving = false } = props;
  if (props.attachments.length === 0 && !props.uploading && !saving && !props.missing?.names.length)
    return null;
  const styles = StyleSheet.create({
    scroll: { flexGrow: 0 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: TARGET,
      paddingHorizontal: space.md,
      marginBottom: space.xs,
    },
    item: { flexDirection: "row", alignItems: "center", gap: 6 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 32,
      maxWidth: 230,
      paddingLeft: 10,
      paddingRight: space.xs,
      borderRadius: radii.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSolid,
    },
    name: { ...typography.meta, color: colors.textPrimary, flexShrink: 1 },
    thumbnail: {
      width: 44,
      height: 44,
      borderRadius: radii.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSolid,
    },
    pressed: { opacity: 0.7 },
    badge: {
      position: "absolute",
      right: 2,
      bottom: 2,
      width: 20,
      height: 20,
      borderRadius: radii.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceSolid,
    },
  });
  const place = (file: PendingAttachment) =>
    file.onPhone === undefined ? (
      <Icon name="checkmark-circle-outline" size={15} color={colors.paletteGreen} />
    ) : file.onPhone === "refused" ? (
      <Icon color={colors.danger} name="alert-circle-outline" size={14} />
    ) : reached ? (
      <ActivityIndicator color={colors.textSecondary} size="small" />
    ) : (
      <Icon color={colors.textSecondary} name="time-outline" size={14} />
    );
  const spoken = (file: PendingAttachment) =>
    file.onPhone === undefined
      ? t`${file.displayName}, uploaded`
      : file.onPhone === "refused"
        ? WAITING_FILES_COPY.notTaken(file.displayName)
        : reached
          ? WAITING_FILES_COPY.goingUp(file.displayName)
          : WAITING_FILES_COPY.onPhone(file.displayName);
  return (
    <>
      <ScrollView
        contentContainerStyle={styles.row}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
        testID="mobile-thread-pending-attachments"
      >
        {props.missing === undefined ? null : <MissingDraftFiles {...props.missing} />}
        {props.attachments.map((attachment) => {
          const remove = (
            <IconButton
              accessibilityLabel={MOBILE_COPY.attachRemove(attachment.displayName)}
              iconSize={14}
              name="close"
              onPress={() => props.onRemove(attachment.id)}
              size={24}
              testID={`mobile-thread-pending-remove-${attachment.id}`}
              variant="ghost"
            />
          );
          return attachment.previewUri === undefined ? (
            <View
              key={attachment.id}
              style={[
                styles.chip,
                attachment.onPhone === "refused" && { borderColor: colors.danger },
              ]}
              testID={`mobile-thread-pending-file-${attachment.id}`}
            >
              <Icon
                color={colors.textSecondary}
                name={
                  attachment.mediaType?.startsWith("image/") === true
                    ? "image-outline"
                    : "document-outline"
                }
                size={16}
              />
              <Text accessibilityLabel={spoken(attachment)} numberOfLines={1} style={styles.name}>
                {attachment.displayName}
              </Text>
              {place(attachment)}
              {remove}
            </View>
          ) : (
            <View key={attachment.id} style={styles.item}>
              <Pressable
                accessibilityLabel={MOBILE_COPY.attachmentPreview(spoken(attachment))}
                accessibilityRole="button"
                hitSlop={{ top: (TARGET - 44) / 2, bottom: (TARGET - 44) / 2 }}
                onPress={() => setOpened(attachment)}
                style={({ pressed }) => (pressed ? styles.pressed : null)}
                testID={`mobile-thread-pending-picture-${attachment.id}`}
              >
                <Image
                  accessibilityIgnoresInvertColors
                  source={{ uri: attachment.previewUri }}
                  style={styles.thumbnail}
                />
                {attachment.onPhone === undefined ? null : (
                  <View style={styles.badge}>{place(attachment)}</View>
                )}
              </Pressable>
              {remove}
            </View>
          );
        })}
        {props.uploading || saving ? (
          <View style={[styles.chip, { paddingRight: 12 }]} testID="mobile-thread-uploading">
            <ActivityIndicator color={colors.textSecondary} size="small" />
            <Text style={styles.name}>
              {saving ? WAITING_FILES_COPY.keeping : MOBILE_COPY.attachUploading}
            </Text>
          </View>
        ) : null}
      </ScrollView>
      <ImagePreviewModal
        onClose={() => setOpened(undefined)}
        title={opened?.displayName ?? ""}
        uri={opened?.previewUri}
        visible={opened?.previewUri !== undefined}
      />
    </>
  );
}
