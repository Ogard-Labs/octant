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
import { MOBILE_COPY } from "../../copy";
import { Icon } from "../../ui/Icon";
import { IconButton } from "../../ui/IconButton";
import { ImagePreviewModal } from "../../ui/ImagePreviewModal";
import { Text } from "../../ui/Text";
import type { PendingAttachment } from "./pendingAttachments";

const TARGET = Platform.OS === "android" ? 48 : 44;

/**
 * The files waiting to go with the next message. A picture still on this phone
 * shows itself and opens larger; any other file shows its kind and its name.
 */
export function ComposerAttachments(props: {
  readonly attachments: ReadonlyArray<PendingAttachment>;
  readonly uploading: boolean;
  readonly onRemove: (id: string) => void;
}) {
  const { colors } = useTheme();
  const [opened, setOpened] = useState<PendingAttachment | undefined>(undefined);
  if (props.attachments.length === 0 && !props.uploading) return null;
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
  });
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
            <View key={attachment.id} style={styles.chip}>
              <Icon
                color={colors.textSecondary}
                name={
                  attachment.mediaType?.startsWith("image/") === true
                    ? "image-outline"
                    : "document-outline"
                }
                size={16}
              />
              <Text numberOfLines={1} style={styles.name}>
                {attachment.displayName}
              </Text>
              {remove}
            </View>
          ) : (
            <View key={attachment.id} style={styles.item}>
              <Pressable
                accessibilityLabel={MOBILE_COPY.attachmentPreview(attachment.displayName)}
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
              </Pressable>
              {remove}
            </View>
          );
        })}
        {props.uploading ? (
          <View style={[styles.chip, { paddingRight: 12 }]} testID="mobile-thread-uploading">
            <ActivityIndicator color={colors.textSecondary} size="small" />
            <Text style={styles.name}>{MOBILE_COPY.attachUploading}</Text>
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
