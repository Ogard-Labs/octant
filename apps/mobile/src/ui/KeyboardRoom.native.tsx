import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { KeyboardRoomProps } from "./KeyboardRoom";

/** Size changing content once per keyboard transition. Sticky views still follow each frame. */
export function useKeyboardHeight(): number {
  return useKeyboardState((state) => state.height);
}

// Match the transcript's inset on each native frame, including a cancelled
// interactive dismissal. A short keyboard must never push the dock below rest.
function keyboardLift(height: number, progress: number, leaves: number) {
  "worklet";
  return Math.max(0, -height - leaves * progress);
}

/**
 * What stands at the foot of the screen rides on top of the keyboard, moved
 * rather than laid out again: padding the whole screen on every frame of the
 * keyboard's travel relaid the transcript each frame, and an interactive drag
 * is a frame for every point the finger moves.
 */
export function KeyboardRoom(props: KeyboardRoomProps) {
  const leaves = props.leaves ?? 0;
  const enabled = props.enabled ?? true;
  const { height, progress } = useReanimatedKeyboardAnimation();
  const dock = useAnimatedStyle(
    () => ({
      transform: [
        { translateY: enabled ? -keyboardLift(height.value, progress.value, leaves) : 0 },
      ],
    }),
    [enabled, leaves],
  );
  return (
    <Animated.View onLayout={props.onLayout} style={[props.style, dock]} testID={props.testID}>
      {props.children}
    </Animated.View>
  );
}

/**
 * A page laid out again in the room the keyboard leaves, so what it centres
 * stays centred above the keys. Only for a page with little on it: a
 * transcript rides on the keyboard instead (`KeyboardRoom`).
 */
export function KeyboardPage(props: KeyboardRoomProps) {
  const leaves = props.leaves ?? 0;
  const enabled = props.enabled ?? true;
  const { height, progress } = useReanimatedKeyboardAnimation();
  const room = useAnimatedStyle(
    () => ({ paddingBottom: enabled ? keyboardLift(height.value, progress.value, leaves) : 0 }),
    [enabled, leaves],
  );
  return (
    <Animated.View onLayout={props.onLayout} style={[props.style, room]} testID={props.testID}>
      {props.children}
    </Animated.View>
  );
}
