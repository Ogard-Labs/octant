import { useCallback, useEffect, type ComponentRef, type ReactNode } from "react";
import { StyleSheet, type View } from "react-native";
import Animated, {
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { connectorAppFrame } from "./connectorApp";

export function useAppAnchor() {
  return useAnimatedRef<ComponentRef<typeof View>>();
}

/**
 * A single-use WebView cannot move between the scroll view and a native Modal
 * without loading again. Keep it mounted on the screen, clipping it to its
 * slot in the transcript as the keyboard, conversation and phone move. Only
 * open apps track a slot. No scroll events cross to the JS thread.
 */
export function ConnectorAppPlacement(props: {
  readonly anchor: ReturnType<typeof useAppAnchor>;
  readonly viewport: ReturnType<typeof useAppAnchor>;
  readonly stage: ReturnType<typeof useAppAnchor>;
  readonly expanded: boolean;
  readonly children: ReactNode;
}) {
  const { anchor, viewport, stage, expanded } = props;
  const left = useSharedValue(0);
  const top = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const pageLeft = useSharedValue(0);
  const pageTop = useSharedValue(0);
  const pageWidth = useSharedValue(0);
  const pageHeight = useSharedValue(0);
  const track = useFrameCallback(
    useCallback(() => {
      "worklet";
      const frame = measure(stage);
      const slot = measure(anchor);
      const clip = measure(viewport);
      if (!frame || !slot || !clip) {
        height.value = 0;
        return;
      }
      const bounds = connectorAppFrame(frame, clip, slot);
      top.value = bounds.top;
      left.value = bounds.left;
      width.value = bounds.width;
      height.value = bounds.height;
      pageTop.value = bounds.pageTop;
      pageLeft.value = bounds.pageLeft;
      pageWidth.value = bounds.pageWidth;
      pageHeight.value = bounds.pageHeight;
    }, [
      anchor,
      viewport,
      stage,
      left,
      top,
      width,
      height,
      pageTop,
      pageLeft,
      pageWidth,
      pageHeight,
    ]),
  );
  useEffect(() => {
    track.setActive(!expanded);
  }, [expanded, track]);
  const bounds = useAnimatedStyle(() => ({
    left: expanded ? 0 : left.value,
    top: expanded ? 0 : top.value,
    width: expanded ? ("100%" as const) : width.value,
    height: expanded ? ("100%" as const) : height.value,
    zIndex: expanded ? 1 : 0,
  }));
  const page = useAnimatedStyle(() => ({
    top: expanded ? 0 : pageTop.value,
    left: expanded ? 0 : pageLeft.value,
    width: expanded ? ("100%" as const) : pageWidth.value,
    height: expanded ? ("100%" as const) : pageHeight.value,
  }));
  return (
    <Animated.View accessibilityViewIsModal={expanded} style={[styles.clip, bounds]}>
      <Animated.View style={page}>{props.children}</Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { position: "absolute", overflow: "hidden" },
});
