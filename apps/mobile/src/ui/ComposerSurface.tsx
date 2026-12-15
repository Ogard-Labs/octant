import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { GlassSurface, radii } from "../../design-system";

export interface ComposerSurfaceProps {
  readonly children: ReactNode;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly radius?: number;
  readonly interactive?: boolean;
}

/** What the composer stands on, over the end of the transcript. */
export function ComposerSurface(props: ComposerSurfaceProps) {
  return (
    <GlassSurface
      contentStyle={props.contentStyle}
      material="thick"
      radius={props.radius ?? radii.composer}
    >
      {props.children}
    </GlassSurface>
  );
}
