import type { ComponentType, ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { PointerHoverProps } from "./PointerHover";

interface NativePointerViewProps {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly pointerEffect: string;
  readonly pointerRadius: number;
}

let cachedNativeView: ComponentType<NativePointerViewProps> | null | undefined;

function nativePointerView(): ComponentType<NativePointerViewProps> | null {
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
        : expo.requireNativeView<NativePointerViewProps>("OctantNativeUi", "OctantPointerView");
  } catch {
    cachedNativeView = null;
  }
  return cachedNativeView;
}

/**
 * The iPad pointer's effect over a React Native control or row, as UIKit gives
 * its own: the pointer passed over plain views without any sign of them.
 */
export function PointerHover(props: PointerHoverProps) {
  const Native = nativePointerView();
  if (Native === null) return <View style={props.style}>{props.children}</View>;
  return (
    <Native
      pointerEffect={props.effect ?? "hover"}
      pointerRadius={props.radius ?? 12}
      style={props.style}
    >
      {props.children}
    </Native>
  );
}
