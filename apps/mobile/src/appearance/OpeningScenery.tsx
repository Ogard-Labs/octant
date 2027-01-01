import { StyleSheet, View } from "react-native";
import { filling } from "@octant/theme/landscape-frame";
import { useTheme } from "../../design-system";
import { lightIn } from "../../design-system/landscape";
import { startPicture, STEP, type StartWords } from "../navigation/sceneryPlan";
import { HIDDEN, LandscapePicture, LetsGo } from "./LandscapePicture";

/** Less room than this over the words is left open. */
const LEAST_ABOVE = 200;
/** The land's share of a picture over words, and how much of its foot thins out. */
const LAND_ABOVE = 0.62;
const ENDS = 96;

/**
 * The landscape over the first screen's words, from the top of the screen to
 * where they begin. There its dots thin out into the page, so no line parts
 * the two.
 */
export function SceneryAbove(props: { readonly width: number; readonly height: number }) {
  const { landscape } = useTheme();
  const { height, width } = props;
  if (landscape === undefined || width <= 0 || height < LEAST_ABOVE) return null;
  const tall = Math.floor(height / STEP) * STEP;
  return (
    <View {...HIDDEN} style={[styles.above, { height }]} testID="mobile-scenery-above">
      <LandscapePicture
        frame={{
          ...filling(tall, LAND_ABOVE),
          ...lightIn(landscape.kind, width),
          width,
          ends: ENDS,
        }}
      />
    </View>
  );
}

/** The landscape behind a whole screen that is no page yet, quiet where its words are. */
export function SceneryBehind(props: {
  readonly width: number;
  readonly height: number;
  readonly words: StartWords;
}) {
  const { landscape, topTone } = useTheme();
  const { height, width } = props;
  if (landscape === undefined || width <= 0) return null;
  return (
    <View {...HIDDEN} style={StyleSheet.absoluteFill} testID="mobile-scenery-behind">
      <LandscapePicture
        frame={{ ...startPicture(props), ...lightIn(landscape.kind, width), width }}
      />
      <LetsGo height={height} tone={topTone} />
    </View>
  );
}

const styles = StyleSheet.create({
  above: { position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" },
});
