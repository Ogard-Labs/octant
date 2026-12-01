import { useMemo } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Text } from "./Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { IconButton } from "./IconButton";

export interface ImagePreviewModalProps {
  readonly visible: boolean;
  readonly uri: string | undefined;
  readonly title: string;
  readonly onClose: () => void;
  /** Optional handoff to native Quick Look (iOS) or system viewer (Android). */
  readonly onOpenNativeViewer?: (() => void) | undefined;
}

/**
 * Full-screen image preview fallback for web and test environments; iOS and
 * Android load `ImagePreviewModal.native.tsx` with pinch-to-zoom and
 * double-tap zoom.
 */
export function ImagePreviewModal(props: ImagePreviewModalProps) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { flex: 1, backgroundColor: colors.canvas },
        header: {
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
        },
        title: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          fontWeight: "600",
        },
        viewerButton: {
          paddingHorizontal: space.sm,
          paddingVertical: 6,
        },
        viewerLabel: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        stage: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        },
        image: {
          width: Math.max(200, width - space.lg),
          height: Math.max(200, height - 140),
        },
      }),
    [colors, height, width],
  );

  if (!props.visible || props.uri === undefined) return null;

  return (
    <Modal
      animationType="fade"
      onRequestClose={props.onClose}
      presentationStyle="fullScreen"
      visible={props.visible}
    >
      <SafeAreaView style={styles.root} testID="mobile-image-preview-modal">
        <View style={styles.header}>
          <IconButton
            accessibilityLabel={MOBILE_COPY.filePreviewImageClose}
            iconSize={18}
            name="close"
            onPress={props.onClose}
            size={36}
            testID="mobile-image-preview-close"
          />
          <Text numberOfLines={1} style={styles.title}>
            {props.title}
          </Text>
          {props.onOpenNativeViewer !== undefined && Platform.OS !== "web" ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onOpenNativeViewer}
              style={styles.viewerButton}
              testID="mobile-image-preview-native"
            >
              <Text style={styles.viewerLabel}>
                {Platform.OS === "ios"
                  ? MOBILE_COPY.filePreviewQuickLook
                  : MOBILE_COPY.filePreviewOpenWith}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.stage}>
          <Image
            accessibilityLabel={props.title}
            resizeMode="contain"
            source={{ uri: props.uri }}
            style={styles.image}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}
