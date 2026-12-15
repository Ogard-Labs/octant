import { useMemo } from "react";
import {
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { KeyboardRoomProps } from "./KeyboardRoom";

/** Size changing content once per keyboard transition. Sticky views still follow each frame. */
export function useKeyboardHeight(): number {
  return useKeyboardState((state) => state.height);
}

/**
 * What stands at the foot of the screen rides on top of the keyboard, moved
 * rather than laid out again: padding the whole screen on every frame of the
 * keyboard's travel relaid the transcript each frame, and an interactive drag
 * is a frame for every point the finger moves.
 */
export function KeyboardRoom(props: KeyboardRoomProps) {
  const leaves = props.leaves ?? 0;
  const offset = useMemo(() => ({ closed: 0, opened: leaves }), [leaves]);
  return (
    <KeyboardStickyView
      enabled={props.enabled ?? true}
      offset={offset}
      style={props.style}
      testID={props.testID}
    >
      {props.children}
    </KeyboardStickyView>
  );
}

/**
 * A page laid out again in the room the keyboard leaves, so what it centres
 * stays centred above the keys. Only for a page with little on it: a
 * transcript rides on the keyboard instead (`KeyboardRoom`).
 */
export function KeyboardPage(props: KeyboardRoomProps) {
  const leaves = props.leaves ?? 0;
  const { height, progress } = useReanimatedKeyboardAnimation();
  // The keyboard's height is negative while it is up.
  const room = useAnimatedStyle(
    () => ({ paddingBottom: Math.max(0, -height.value - leaves * progress.value) }),
    [leaves],
  );
  return (
    <Animated.View style={[props.style, room]} testID={props.testID}>
      {props.children}
    </Animated.View>
  );
}
