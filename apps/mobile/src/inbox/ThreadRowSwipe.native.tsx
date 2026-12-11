import { useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { typography, useTheme } from "../../design-system";
import { useOptionalAppearance } from "../appearance/AppearanceContext";
import { hapticSelect } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import type { SwipeAction, ThreadRowSwipeProps } from "./ThreadRowSwipe";

const ACTION_WIDTH = 76;
// How far a row travels before letting go does its action outright: past the
// point where a swipe that only meant to look has stopped, which the finger
// reaches a little over half way across a phone. At 2.2 action widths, with
// the row trailing the finger, a drag from one edge of the screen to the
// other only just reached it (iPhone 18 Pro Simulator, iOS 27.2).
const FULL_SWIPE = ACTION_WIDTH * 1.7;
// The action's colour runs on behind the row as it is dragged further.
const STRETCH = 2_000;

/** Tells the row when a drag crosses the full-swipe line, in either direction. */
function FullSwipeWatch(props: {
  readonly translation: SharedValue<number>;
  readonly onCross: (past: boolean) => void;
}) {
  const { translation, onCross } = props;
  useAnimatedReaction(
    () => Math.abs(translation.value) >= FULL_SWIPE,
    (past, was) => {
      if (was !== null && past !== was) scheduleOnRN(onCross, past);
    },
  );
  return null;
}

/** Keeps swipe action buttons tucked outside the row over transparent picture grounds. */
function SwipeActionStrip(props: {
  readonly side: "leading" | "trailing";
  readonly totalWidth: number;
  readonly translation: SharedValue<number>;
  readonly overPicture: boolean;
  readonly children: ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    if (!props.overPicture) return {};
    const tx = props.translation.value;
    const shift =
      props.side === "leading"
        ? Math.min(0, tx - props.totalWidth)
        : Math.max(0, props.totalWidth + tx);
    return {
      opacity: Math.abs(tx) > 0.5 ? 1 : 0,
      transform: [{ translateX: shift }],
    };
  }, [props.overPicture, props.side, props.totalWidth]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.actions, animatedStyle]}
    >
      {props.children}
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
  const { colors } = useTheme();
  const appearance = useOptionalAppearance();
  const overPicture =
    props.surfaceColor === undefined &&
    appearance !== undefined &&
    appearance.preferences.picture !== "plain";
  const swipe = useRef<SwipeableMethods>(null);
  const past = useRef(false);
  if (props.leading.length === 0 && props.trailing.length === 0) return props.children;
  const crossed = (now: boolean) => {
    past.current = now;
    hapticSelect();
  };
  const actions = (offered: ReadonlyArray<SwipeAction>, side: "leading" | "trailing") =>
    offered.length === 0
      ? undefined
      : (_progress: SharedValue<number>, translation: SharedValue<number>) => (
          <SwipeActionStrip
            overPicture={overPicture}
            side={side}
            totalWidth={offered.length * ACTION_WIDTH}
            translation={translation}
          >
            <FullSwipeWatch onCross={crossed} translation={translation} />
            {offered.map((action, index) => (
              <Pressable
                key={action.id}
                onPress={() => {
                  swipe.current?.close();
                  action.onPress();
                }}
                style={[styles.action, { backgroundColor: action.fill }]}
              >
                {/* The outermost action is the one a full swipe does. */}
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
                <Icon color={action.ink ?? colors.statusForeground} name={action.icon} size={19} />
                <Text
                  maxFontSizeMultiplier={1.3}
                  numberOfLines={1}
                  style={[styles.label, { color: action.ink ?? colors.statusForeground }]}
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </SwipeActionStrip>
        );
  const left = actions(props.leading, "leading");
  const right = actions(props.trailing, "trailing");
  return (
    <Swipeable
      friction={1.6}
      leftThreshold={ACTION_WIDTH * 0.6}
      onSwipeableWillOpen={(direction) => {
        if (!past.current) {
          hapticSelect();
          return;
        }
        // Let go past the line: the swipe was the press.
        past.current = false;
        const [action] = direction === "right" ? props.leading : props.trailing;
        swipe.current?.close();
        action?.onPress();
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
