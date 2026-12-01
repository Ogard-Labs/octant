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
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { IconButton } from "./IconButton";
import type { ImagePreviewModalProps } from "./ImagePreviewModal";

/**
 * Full-screen native image preview with pinch-to-zoom and double-tap zoom,
 * plus an optional Quick Look / Open with… action.
 */
export function ImagePreviewModal(props: ImagePreviewModalProps) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      scale.value = Math.max(1, Math.min(4, savedScale.value * event.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      const next = scale.value > 1.2 ? 1 : 2.5;
      scale.value = withSpring(next);
      savedScale.value = next;
    });

  const gesture = Gesture.Simultaneous(pinch, doubleTap);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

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
      <GestureHandlerRootView style={styles.root}>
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
            <GestureDetector gesture={gesture}>
              <Animated.View style={animatedStyle}>
                <Image
                  accessibilityLabel={props.title}
                  resizeMode="contain"
                  source={{ uri: props.uri }}
                  style={styles.image}
                />
              </Animated.View>
            </GestureDetector>
          </View>
        </SafeAreaView>
      </GestureHandlerRootView>
    </Modal>
  );
}
