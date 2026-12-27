import type { ComponentType } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import type { StatusAreaProps } from "./StatusArea";

interface NativeStatusAreaProps {
  readonly onHeight: (event: { readonly nativeEvent: { readonly height: number } }) => void;
  readonly pointerEvents: "none";
  readonly style?: StyleProp<ViewStyle>;
}

let cachedNativeView: ComponentType<NativeStatusAreaProps> | null | undefined;

function nativeStatusArea(): ComponentType<NativeStatusAreaProps> | null {
  if (cachedNativeView !== undefined) return cachedNativeView;
  try {
    const expo = require("expo") as {
      requireNativeView?: <P>(moduleName: string, viewName?: string) => ComponentType<P>;
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    cachedNativeView =
      expo.requireOptionalNativeModule?.("OctantNativeUi") == null ||
      expo.requireNativeView === undefined
        ? null
        : expo.requireNativeView<NativeStatusAreaProps>("OctantNativeUi", "OctantStatusAreaView");
  } catch {
    cachedNativeView = null;
  }
  return cachedNativeView;
}

/**
 * Lies over its parent unseen and says how much of it the system's status
 * items cover. They grow and shrink with a Live Activity, so it tells again.
 */
export function StatusArea(props: StatusAreaProps) {
  const Native = nativeStatusArea();
  if (Native === null) return null;
  return (
    <Native
      onHeight={(event) => props.onHeight(event.nativeEvent.height)}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}
