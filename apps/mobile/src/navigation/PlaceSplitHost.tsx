import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from "react-native";
import { useTheme, withAlpha } from "../../design-system";
import { sheetGround } from "../../design-system/landscape";
import { MOBILE_COPY } from "../copy";
import { useReduceMotion } from "../ui/useReduceMotion";
import { inspectorColumnWidth, listColumnWidth } from "./columns";

export interface PlaceSplitHostProps {
  readonly width: number;
  readonly sidebarWidth?: number;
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
  /**
   * The left cutout, which a docked sidebar stands over. The stage keeps clear
   * of it itself while no docked sidebar does.
   */
  readonly stageInsetLeft?: number | undefined;
  /** Closes an overlaid sidebar from the dimmed stage. */
  readonly onDismissSidebar?: (() => void) | undefined;
  /**
   * When true, an outer full-window ScreenCanvas sits behind the workbench so
   * docked sidebar, stage, and inspector paint calibrated translucent veils
   * over the continuous ground. Otherwise the stage is the workbench's own
   * ground and the sidebar and inspector are opaque. An overlaid sidebar is
   * always opaque, so stage content never bleeds through the drawer.
   */
  readonly backgroundVisible?: boolean | undefined;
}

const SLIDE_MS = 260;

/**
 * The list, the open thread and, where it fits, the inspector, drawn side by
 * side on every platform, separated by a crisp hairline and distinct tonal
 * ground. UIKit's split view through the experimental native split in
 * `react-native-screens` was tried on iOS 26 and later: unbuilt, its native
 * side threw as an iPad opened Threads or Inbox and took the app down, and
 * built, its columns came up empty (iPad mini Simulator, iOS 27.2, 2026-11-29).
 *
 * The sidebar stays mounted across hide/show and docked/overlay switches so
 * nested list state and search focus survive; when hidden after its slide it
 * is taken out of layout and accessibility. Overlay mode drives opacity and
 * translateX on the native driver, while docked mode animates column width.
 */
export function PlaceSplitHost(props: PlaceSplitHostProps) {
  const { colors, reduceTransparency, sidebarSheet } = useTheme();
  const reduceMotion = useReduceMotion();
  const listWidth = props.sidebarWidth ?? listColumnWidth(props.width);
  const inspectorWidth = inspectorColumnWidth(props.width);
  const hidden = props.sidebarHidden === true;
  const overlays = props.sidebarOverlays === true;
  const transparentGround = props.backgroundVisible === true;
  const sidebarFill = sheetGround(sidebarSheet);
  const dockedSidebarFill = transparentGround
    ? { backgroundColor: reduceTransparency ? colors.sidebarVeilDense : colors.sidebarVeil }
    : sidebarFill;
  // Over anything but a picture the stage is the workbench's own ground.
  const stageFill = transparentGround
    ? reduceTransparency
      ? colors.stageVeilDense
      : colors.stageVeil
    : "transparent";
  const stageInset = props.stageInsetLeft ?? 0;
  const dockedShown = useRef(new Animated.Value(hidden ? 0 : 1)).current;
  const overlayShown = useRef(new Animated.Value(hidden ? 0 : 1)).current;
  // Taken out of layout and accessibility once the slide out ends.
  const [settledHidden, setSettledHidden] = useState(hidden);

  useEffect(() => {
    if (!hidden) setSettledHidden(false);
    const target = hidden ? 0 : 1;
    if (reduceMotion) {
      dockedShown.setValue(target);
      overlayShown.setValue(target);
      if (hidden) setSettledHidden(true);
      return;
    }
    const active = overlays ? overlayShown : dockedShown;
    const inactive = overlays ? dockedShown : overlayShown;
    inactive.setValue(target);
    const slide = Animated.timing(active, {
      toValue: target,
      duration: SLIDE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: overlays && Platform.OS !== "web",
    });
    slide.start(({ finished }) => {
      if (finished && hidden) setSettledHidden(true);
    });
    return () => slide.stop();
  }, [dockedShown, hidden, overlayShown, overlays, reduceMotion]);

  return (
    <View style={styles.row} testID="mobile-place-columns">
      <Animated.View
        accessibilityElementsHidden={hidden}
        aria-hidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        pointerEvents={hidden ? "none" : "auto"}
        style={[
          overlays ? styles.overlayHost : styles.dockedHost,
          overlays
            ? { width: listWidth }
            : {
                width: dockedShown.interpolate({ inputRange: [0, 1], outputRange: [0, listWidth] }),
                backgroundColor: "transparent",
              },
          settledHidden ? styles.hidden : null,
        ]}
      >
        <Animated.View
          style={[
            styles.sidebarInner,
            overlays ? sidebarFill : dockedSidebarFill,
            {
              width: listWidth,
              borderRightWidth: StyleSheet.hairlineWidth,
              borderRightColor: colors.hairline,
            },
            overlays
              ? [
                  styles.overlaySheet,
                  {
                    shadowColor: colors.shadow,
                    transform: [
                      {
                        translateX: overlayShown.interpolate({
                          inputRange: [0, 1],
                          outputRange: [-listWidth, 0],
                        }),
                      },
                    ],
                  },
                ]
              : null,
          ]}
        >
          {props.list}
        </Animated.View>
      </Animated.View>
      <Animated.View
        // Behind an open overlaid sidebar the stage is out of reach to a
        // screen reader too, as it is to a finger under the dimmed layer.
        accessibilityElementsHidden={overlays && !hidden}
        importantForAccessibility={overlays && !hidden ? "no-hide-descendants" : "auto"}
        style={[
          styles.fill,
          {
            backgroundColor: stageFill,
            paddingLeft: overlays
              ? stageInset
              : dockedShown.interpolate({ inputRange: [0, 1], outputRange: [stageInset, 0] }),
          },
        ]}
      >
        {props.thread}
      </Animated.View>
      {props.showInspector ? (
        <View
          style={[
            dockedSidebarFill,
            {
              width: inspectorWidth,
              borderLeftWidth: StyleSheet.hairlineWidth,
              borderLeftColor: colors.hairline,
            },
          ]}
          testID="mobile-thread-inspector-column"
        >
          {props.inspector}
        </View>
      ) : null}
      {overlays && !settledHidden ? (
        <Animated.View
          pointerEvents={hidden ? "none" : "auto"}
          style={[
            StyleSheet.absoluteFill,
            styles.scrim,
            {
              backgroundColor: withAlpha(colors.shadow, 0.28),
              opacity: overlayShown,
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
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  hidden: { display: "none" },
  dockedHost: { overflow: "hidden" },
  overlayHost: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 3,
  },
  sidebarInner: { flex: 1 },
  overlaySheet: {
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 6, height: 0 },
    elevation: 12,
  },
  scrim: { zIndex: 2 },
});
