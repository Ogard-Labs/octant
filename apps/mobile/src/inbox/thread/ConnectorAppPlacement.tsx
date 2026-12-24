import { useRef, type ComponentRef, type ReactNode } from "react";
import { View } from "react-native";

// The development browser has no native page to position.
export function useAppAnchor() {
  return useRef<ComponentRef<typeof View>>(null);
}

export function ConnectorAppPlacement(props: {
  readonly anchor: ReturnType<typeof useAppAnchor>;
  readonly viewport: ReturnType<typeof useAppAnchor>;
  readonly stage: ReturnType<typeof useAppAnchor>;
  readonly expanded: boolean;
  readonly children: ReactNode;
}) {
  return <View>{props.children}</View>;
}
