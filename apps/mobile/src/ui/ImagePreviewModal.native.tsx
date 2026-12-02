import { useEffect, useMemo } from "react";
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
import { useReduceMotion } from "./useReduceMotion";

/**
 * Full-screen native image preview with pinch-to-zoom, pan while zoomed, and
 * double-tap zoom, plus an optional Quick Look / Open with… action.
 */
export function ImagePreviewModal(props: ImagePreviewModalProps) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const imageWidth = Math.max(200, width - space.lg);
  const imageHeight = Math.max(200, height - 140);

  useEffect(() => {
    if (!props.visible) {
      scale.value = 1;
      savedScale.value = 1;
      translateX.value = 0;
      translateY.value = 0;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
    }
  }, [
    props.visible,
    props.uri,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
  ]);

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      const nextScale = Math.max(1, Math.min(4, savedScale.value * event.scale));
      scale.value = nextScale;
      if (nextScale <= 1.01) {
        translateX.value = 0;
        translateY.value = 0;
      }
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1.01) {
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        translateX.value = 0;
        translateY.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((event) => {
      if (scale.value <= 1.01) return;
      const maxX = ((scale.value - 1) * imageWidth) / 2;
      const maxY = ((scale.value - 1) * imageHeight) / 2;
      translateX.value = Math.max(
        -maxX,
        Math.min(maxX, savedTranslateX.value + event.translationX),
      );
      translateY.value = Math.max(
        -maxY,
        Math.min(maxY, savedTranslateY.value + event.translationY),
      );
    })
    .onEnd(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      const next = scale.value > 1.2 ? 1 : 2.5;
      scale.value = reduceMotion ? next : withSpring(next);
      savedScale.value = next;
      if (next === 1) {
        translateX.value = reduceMotion ? 0 : withSpring(0);
        translateY.value = reduceMotion ? 0 : withSpring(0);
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      }
    });

  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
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
      animationType={reduceMotion ? "none" : "fade"}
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
