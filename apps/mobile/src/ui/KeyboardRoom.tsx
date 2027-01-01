import type { ReactNode } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";

export interface KeyboardRoomProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /** What the view already leaves at the foot of the screen, which the keyboard covers. */
  readonly leaves?: number;
  /** Its size, which a keyboard does not change: a page gives it room inside. */
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** False leaves the view anchored even while another control raises the keyboard. */
  readonly enabled?: boolean;
  readonly testID?: string;
}

/** The browser already gives the page its usable height. */
export function useKeyboardHeight(): number {
  return 0;
}

/**
 * The foot of a screen (its composer and what stands over it), kept above the
 * keyboard. A browser makes room for its keyboard itself.
 */
export function KeyboardRoom(props: KeyboardRoomProps) {
  return (
    <View onLayout={props.onLayout} style={props.style} testID={props.testID}>
      {props.children}
    </View>
  );
}

/**
 * A page laid out in the room the keyboard leaves, so what it centres stays
 * centred above the keys. A browser makes room for its keyboard itself.
 */
export function KeyboardPage(props: KeyboardRoomProps) {
  return (
    <View onLayout={props.onLayout} style={props.style} testID={props.testID}>
      {props.children}
    </View>
  );
}
