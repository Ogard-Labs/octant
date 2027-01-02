import { StyleSheet, View } from "react-native";
import {
  radii,
  withAlpha,
  type GroundPicture,
  type ThemeColors,
  type ThemeScheme,
} from "../../design-system";
import { BackgroundSwatch } from "./BackgroundSwatch";
import { LookTile } from "./LookTile";

export const THEME_TILE_LEAST = 76;

/** A theme as a small app in its colours, over the background it brings. */
export function ThemeTile(props: {
  readonly width: number;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly swatch: ThemeColors;
  readonly scheme: ThemeScheme;
  readonly background: GroundPicture;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const { background, swatch } = props;
  const plain = background === "plain";
  return (
    <LookTile
      accessibilityLabel={props.accessibilityLabel}
      height={58}
      label={props.label}
      onPress={props.onPress}
      selected={props.selected}
      testID={props.testID}
      width={props.width}
    >
      <View style={styles.app}>
        {plain ? null : (
          <BackgroundSwatch
            colors={swatch}
            picture={background}
            scheme={props.scheme}
            width={props.width}
          />
        )}
        <View
          style={[
            styles.sidebar,
            {
              backgroundColor: plain ? swatch.sidebar : withAlpha(swatch.sidebar, 0.55),
              borderRightColor: swatch.hairline,
            },
          ]}
        >
          <View style={[styles.line, { width: "80%", backgroundColor: swatch.textStrong }]} />
          <View style={[styles.line, { width: "55%", backgroundColor: swatch.textTertiary }]} />
        </View>
        <View style={[styles.stage, plain ? { backgroundColor: swatch.canvas } : null]}>
          <View
            style={[
              styles.card,
              { backgroundColor: swatch.surfaceSolid, borderColor: swatch.hairline },
            ]}
          >
            <View style={[styles.line, { width: "70%", backgroundColor: swatch.textPrimary }]} />
          </View>
          <View style={[styles.accent, { backgroundColor: swatch.accent }]} />
        </View>
      </View>
    </LookTile>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, flexDirection: "row" },
  sidebar: {
    width: "32%",
    borderRightWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  stage: { flex: 1, padding: 5, justifyContent: "space-between" },
  card: {
    height: 17,
    borderRadius: radii.xs,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    justifyContent: "center",
  },
  line: { height: 3, borderRadius: radii.pill },
  accent: { width: 18, height: 7, borderRadius: radii.pill },
});
