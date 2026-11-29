import { useMemo } from "react";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import type { KeyboardRoomProps } from "./KeyboardRoom";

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
    <KeyboardStickyView offset={offset} style={props.style} testID={props.testID}>
      {props.children}
    </KeyboardStickyView>
  );
}
