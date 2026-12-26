import { useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { hasActiveGroundPicture, typography, useTheme } from "../../design-system";
import { useOptionalAppearance } from "../appearance/AppearanceContext";
import { hapticSelect } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { useReduceMotion } from "../ui/useReduceMotion";
import type { SwipeAction, ThreadRowSwipeProps } from "./ThreadRowSwipe";

const ACTION_WIDTH = 76;
// How far a row travels before letting go does its action outright: past the
// point where a swipe that only meant to look has stopped, which the finger
// reaches a little over half way across a phone. At 2.2 action widths, with
// the row trailing the finger, a drag from one edge of the screen to the
// other only just reached it (iPhone 18 Pro Simulator, iOS 27.2).
const MIN_FULL_SWIPE = ACTION_WIDTH * 1.7;
// The action's colour runs on behind the row as it is dragged further.
const STRETCH = 2_000;

/** Keeps swipe action buttons tucked outside the row over transparent picture grounds. */
function SwipeActionStrip(props: {
  readonly side: "leading" | "trailing";
  readonly offered: ReadonlyArray<SwipeAction>;
  readonly translation: SharedValue<number>;
  readonly overPicture: boolean;
  readonly onCross: (past: boolean) => void;
  readonly onPress: (action: SwipeAction) => void;
}) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  // Both strips observe the same translation. Opening the two-button tray
  // travels farther than a single full swipe, but must never arm either side.
  const { translation, onCross, overPicture, side, offered } = props;
  const totalWidth = offered.length * ACTION_WIDTH;
  const threshold = Math.max(MIN_FULL_SWIPE, totalWidth + 28);
  useAnimatedReaction(
    () => (side === "leading" ? translation.value : -translation.value) >= threshold,
    (past, was) => {
      if (was !== null && past !== was) scheduleOnRN(onCross, past);
    },
  );
  const animatedStyle = useAnimatedStyle(() => {
    const tx = translation.value;
    // Both trays fill the row. Hide the opposite tray's extended background
    // as well as its buttons, or Settle paints over Pin and Snooze.
    const opacity = (side === "leading" ? tx : -tx) > 0.5 ? 1 : 0;
    if (!overPicture) return { opacity };
    const shift = side === "leading" ? Math.min(0, tx - totalWidth) : Math.max(0, totalWidth + tx);
    return {
      opacity,
      transform: [{ translateX: shift }],
    };
  }, [overPicture, side, totalWidth, translation]);

  // Only the outermost icon grows beyond the open tray. The tap targets,
  // labels and the gesture's measured width stay still.
  const outerIcon = useAnimatedStyle(() => {
    const distance = side === "leading" ? translation.value : -translation.value;
    const progress = Math.max(0, Math.min(1, (distance - totalWidth) / (threshold - totalWidth)));
    return { transform: [{ scale: reduced ? 1 : 1 + 0.16 * progress }] };
  });

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.actions, animatedStyle]}
    >
      {offered.map((action, index) => {
        const ink = action.ink ?? colors.statusForeground;
        return (
          <Pressable
            key={action.id}
            onPress={() => props.onPress(action)}
            style={[styles.action, { backgroundColor: action.fill }]}
          >
            {index === 0 && !overPicture ? (
              <View
                pointerEvents="none"
                style={[
                  styles.stretch,
                  side === "leading" ? styles.stretchLeading : styles.stretchTrailing,
                  { backgroundColor: action.fill },
                ]}
              />
            ) : null}
            <Animated.View style={index === 0 ? outerIcon : undefined}>
              <Icon color={ink} name={action.icon} size={19} />
            </Animated.View>
            <Text
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
              style={[styles.label, { color: ink }]}
            >
              {action.label}
            </Text>
          </Pressable>
        );
      })}
    </Animated.View>
  );
}

/**
 * A thread row that swipes to its everyday actions. A short swipe shows them
 * to tap; a swipe carried on past them does the outermost one when the finger
 * lifts, with a tap from the haptics as it crosses the line and the action's
 * colour running on behind the row. It was swipe, then tap, for every thread
 * settled (maintainer request, 2026-11-30); what a full swipe does is what the
 * button does, and settling keeps its Undo. A screen reader has the actions in
 * the row's own menu, so the swiped ones are not read out again.
 */
export function ThreadRowSwipe(props: ThreadRowSwipeProps) {
  const { colors, increasedContrast } = useTheme();
  const appearance = useOptionalAppearance();
  const overPicture =
    props.surfaceColor === undefined &&
    hasActiveGroundPicture({
      picture: appearance?.preferences.picture,
      customImageUri: appearance?.preferences.customImageUri,
      increasedContrast,
    });
  const swipe = useRef<SwipeableMethods>(null);
  const armed = useRef<{ readonly side: "leading" | "trailing"; readonly id: string } | undefined>(
    undefined,
  );
  if (props.leading.length === 0 && props.trailing.length === 0) return props.children;
  const disarm = () => {
    armed.current = undefined;
  };
  const actions = (offered: ReadonlyArray<SwipeAction>, side: "leading" | "trailing") =>
    offered.length === 0
      ? undefined
      : (_progress: SharedValue<number>, translation: SharedValue<number>) => (
          <SwipeActionStrip
            offered={offered}
            onCross={(past) => {
              const first = offered[0];
              // Closing after a full swipe crosses the line again without a finger.
              if (!first || (!past && armed.current?.side !== side)) return;
              armed.current = past ? { side, id: first.id } : undefined;
              hapticSelect();
            }}
            onPress={(action) => {
              swipe.current?.close();
              action.onPress();
            }}
            overPicture={overPicture}
            side={side}
            translation={translation}
          />
        );
  const left = actions(props.leading, "leading");
  const right = actions(props.trailing, "trailing");
  return (
    <Swipeable
      dragOffsetFromLeft={16}
      dragOffsetFromRight={-16}
      friction={1.6}
      leftThreshold={ACTION_WIDTH * 0.6}
      onSwipeableOpenStartDrag={disarm}
      onSwipeableWillClose={disarm}
      onSwipeableWillOpen={(direction) => {
        const side = direction === "right" ? "leading" : "trailing";
        const [action] = props[side];
        const reached = armed.current;
        disarm();
        if (reached?.side !== side || action?.id !== reached.id) {
          hapticSelect();
          return;
        }
        // Let go past the line: the swipe was the press.
        swipe.current?.close();
        action.onPress();
      }}
      overshootFriction={1}
      ref={swipe}
      rightThreshold={ACTION_WIDTH * 0.6}
      {...(left === undefined ? {} : { renderLeftActions: left })}
      {...(right === undefined ? {} : { renderRightActions: right })}
    >
      <View
        style={overPicture ? undefined : { backgroundColor: props.surfaceColor ?? colors.canvas }}
      >
        {props.children}
      </View>
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row" },
  action: { width: ACTION_WIDTH, alignItems: "center", justifyContent: "center", gap: 3 },
  stretch: { position: "absolute", top: 0, bottom: 0, width: STRETCH },
  // Behind the row, on the side the row has left.
  stretchLeading: { left: ACTION_WIDTH },
  stretchTrailing: { right: ACTION_WIDTH },
  label: { fontSize: typography.meta.fontSize, fontWeight: "600" },
});
