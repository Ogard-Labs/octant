import { Image } from "react-native";
import mark from "../../assets/octant-mark.png";

/** Octant's mark in one ink: `#aperture` in apps/web/public/icons.svg, as a white picture to tint. */
export function OctantMark(props: { readonly size: number; readonly color: string }) {
  return (
    <Image
      accessibilityElementsHidden
      accessible={false}
      resizeMode="contain"
      source={mark}
      style={{ width: props.size, height: props.size }}
      tintColor={props.color}
    />
  );
}
