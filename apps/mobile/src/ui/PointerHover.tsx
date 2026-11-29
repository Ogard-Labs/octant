import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

export interface PointerHoverProps {
  readonly children: ReactNode;
  /** A round button takes the pointer's highlight; a list row a hover tint. */
  readonly effect?: "highlight" | "hover" | undefined;
  /** Corner radius of the shape the pointer draws over the view. */
  readonly radius?: number | undefined;
  readonly style?: StyleProp<ViewStyle>;
}

/** Where no pointer draws over the app (a phone, Android, a browser), the view alone. */
export function PointerHover(props: PointerHoverProps) {
  return <View style={props.style}>{props.children}</View>;
}
