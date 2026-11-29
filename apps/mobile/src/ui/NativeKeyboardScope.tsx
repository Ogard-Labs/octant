import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { MobileKeyboardShortcutId } from "./octantNativeUi";

export interface NativeKeyboardScopeProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly shortcutsEnabled?: boolean;
  readonly returnToSend?: boolean;
  readonly onShortcut?: (id: MobileKeyboardShortcutId) => void;
}

/** Web stand-in; native builds render `OctantKeyboardView` for UIKeyCommand / hardware keys. */
export function NativeKeyboardScope(props: NativeKeyboardScopeProps) {
  return <View style={props.style}>{props.children}</View>;
}
