import type { ComponentType, ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { NativeKeyboardScopeProps } from "./NativeKeyboardScope";
import { isMobileKeyboardShortcutId } from "./octantNativeUi";

interface NativeKeyboardViewProps {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly shortcutsEnabled?: boolean;
  readonly returnToSend?: boolean;
  readonly onShortcut?: (event: { readonly nativeEvent: { readonly id?: string } }) => void;
}

let cachedNativeView: ComponentType<NativeKeyboardViewProps> | null | undefined;

function getNativeKeyboardView(): ComponentType<NativeKeyboardViewProps> | null {
  if (cachedNativeView !== undefined) return cachedNativeView;
  try {
    const expo = require("expo") as {
      requireNativeView?: <P>(moduleName: string) => ComponentType<P>;
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    if (expo.requireOptionalNativeModule?.("OctantNativeUi") == null) {
      cachedNativeView = null;
      return null;
    }
    cachedNativeView = expo.requireNativeView
      ? expo.requireNativeView<NativeKeyboardViewProps>("OctantNativeUi")
      : null;
  } catch {
    cachedNativeView = null;
  }
  return cachedNativeView;
}

/**
 * Native responder wrapper that exposes hardware keyboard shortcuts to the
 * system shortcut overlay (iPadOS Command-hold HUD) and intercepts plain
 * Return-to-send from hardware keyboards without blocking Shift+Return.
 */
export function NativeKeyboardScope(props: NativeKeyboardScopeProps) {
  const NativeView = getNativeKeyboardView();
  if (NativeView === null) {
    return <View style={props.style}>{props.children}</View>;
  }
  return (
    <NativeView
      onShortcut={(event) => {
        const id = event.nativeEvent.id;
        if (isMobileKeyboardShortcutId(id)) props.onShortcut?.(id);
      }}
      returnToSend={props.returnToSend === true}
      shortcutsEnabled={props.shortcutsEnabled === true}
      style={props.style}
    >
      {props.children}
    </NativeView>
  );
}
