import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useReduceMotion } from "../ui/useReduceMotion";
import { inspectorColumnWidth, listColumnWidth } from "./columns";

export interface PlaceSplitHostProps {
  readonly width: number;
  readonly list: ReactNode;
  readonly thread: ReactNode;
  readonly inspector: ReactNode;
  readonly showInspector: boolean;
  /** Hides the sidebar column so the reading stage spans the full width. */
  readonly sidebarHidden?: boolean | undefined;
  /**
   * The window leaves the stage too little room beside the sidebar, so the
   * sidebar slides over the stage instead, with a dimmed stage that closes it.
   */
  readonly sidebarOverlays?: boolean | undefined;
  /** Closes an overlaid sidebar from the dimmed stage. */
  readonly onDismissSidebar?: (() => void) | undefined;
}

const SLIDE_MS = 260;

/**
 * The list, the open thread and, where it fits, the inspector, drawn side by
 * side on every platform, with no rule between them: the sidebar and the
 * inspector stand apart by their tone. UIKit's split view through the
 * experimental native split in `react-native-screens` was tried on iOS 26 and
 * later: unbuilt, its native side threw as an iPad opened Threads or Inbox and
 * took the app down, and built, its columns came up empty (iPad mini
 * Simulator, iOS 27.2, 2026-11-29).
 *
 * The sidebar slides in and out rather than jumping, and leaves once the
 * slide ends (its list keeps its scroll in the place's store); Reduce Motion
 * makes the slide a jump.
 */
export function PlaceSplitHost(props: PlaceSplitHostProps) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const listWidth = listColumnWidth(props.width);
  const inspectorWidth = inspectorColumnWidth(props.width);
  const hidden = props.sidebarHidden === true;
  const overlays = props.sidebarOverlays === true;
  const shown = useRef(new Animated.Value(hidden ? 0 : 1)).current;
  // Gone once the slide out ends.
  const [settledHidden, setSettledHidden] = useState(hidden);

  useEffect(() => {
    if (!hidden) setSettledHidden(false);
    const target = hidden ? 0 : 1;
    if (reduceMotion) {
      shown.setValue(target);
      if (hidden) setSettledHidden(true);
      return;
    }
    const slide = Animated.timing(shown, {
      toValue: target,
      duration: SLIDE_MS,
      easing: Easing.out(Easing.cubic),
      // Beside the stage the column's width moves, which the native driver
      // cannot animate; over it only the sidebar moves.
      useNativeDriver: false,
    });
    slide.start(({ finished }) => {
      if (finished && hidden) setSettledHidden(true);
    });
    return () => slide.stop();
  }, [hidden, reduceMotion, shown]);

  const sidebar = (
    <View
      pointerEvents={hidden ? "none" : "auto"}
      style={{ width: listWidth, flex: 1, backgroundColor: colors.sidebar }}
    >
      {props.list}
    </View>
  );

  return (
    <View style={[styles.row, { backgroundColor: colors.canvas }]} testID="mobile-place-columns">
      {overlays ? null : (
        <Animated.View
          style={{
            width: shown.interpolate({ inputRange: [0, 1], outputRange: [0, listWidth] }),
            overflow: "hidden",
            backgroundColor: colors.sidebar,
          }}
        >
          {settledHidden ? null : sidebar}
        </Animated.View>
      )}
      <View
        // Behind an open overlaid sidebar the stage is out of reach to a
        // screen reader too, as it is to a finger under the dimmed layer.
        accessibilityElementsHidden={overlays && !hidden}
        importantForAccessibility={overlays && !hidden ? "no-hide-descendants" : "auto"}
        style={[styles.fill, { backgroundColor: colors.canvas }]}
      >
        {props.thread}
      </View>
      {props.showInspector ? (
        <View
          style={{ width: inspectorWidth, backgroundColor: colors.sidebar }}
          testID="mobile-thread-inspector-column"
        >
          {props.inspector}
        </View>
      ) : null}
      {overlays && !settledHidden ? (
        <>
          <Animated.View
            pointerEvents={hidden ? "none" : "auto"}
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: withAlpha(colors.shadow, 0.28),
                opacity: shown,
              },
            ]}
          >
            <Pressable
              accessibilityLabel={MOBILE_COPY.toggleSidebarHide}
              accessibilityRole="button"
              onPress={props.onDismissSidebar}
              style={styles.fill}
              testID="mobile-sidebar-scrim"
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.overlay,
              {
                width: listWidth,
                backgroundColor: colors.sidebar,
                shadowColor: colors.shadow,
                transform: [
                  {
                    translateX: shown.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-listWidth, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            {sidebar}
          </Animated.View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  overlay: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 6, height: 0 },
    elevation: 12,
  },
});
