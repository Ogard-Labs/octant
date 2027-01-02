import { useMemo } from "react";
import { Image, PixelRatio, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  isGroundPattern,
  landscapeOf,
  pictureSource,
  radii,
  withAlpha,
  type GroundPattern,
  type GroundPicture,
  type ThemeColors,
  type ThemeScheme,
} from "../../design-system";
import { landscapeSample, type LandscapeLook } from "../../design-system/landscape";
import { Icon } from "../ui/Icon";

/** A background as a small picture of itself, in a theme's colours. It fills its parent. */
export function BackgroundSwatch(props: {
  readonly picture: GroundPicture;
  readonly colors: ThemeColors;
  readonly scheme: ThemeScheme;
  /** Whether a landscape is in greys. */
  readonly mono?: boolean;
  readonly photoUri?: string | undefined;
  /** How wide the tile is that it fills. */
  readonly width: number;
}) {
  const { colors, mono = false, picture, scheme, width } = props;
  const kind = landscapeOf(picture);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }]}>
      {picture === "custom" ? (
        <Photo colors={colors} uri={props.photoUri} />
      ) : kind !== undefined ? (
        <Landscape
          dark={scheme === "dark"}
          grey={mono}
          kind={kind}
          page={colors.canvas}
          width={Math.max(SAMPLE.width, Math.ceil((width - FRAME) / 4) * 4)}
        />
      ) : isGroundPattern(picture) ? (
        <PatternGlyph colors={colors} pattern={picture} />
      ) : (
        <Picture picture={picture} scheme={scheme} />
      )}
    </View>
  );
}

/** A tile's picture at the usual text size. A narrower one shows its middle. */
const SAMPLE = { width: 84, height: 48 } as const;
/** How much narrower the picture is than its tile (`LookTile`'s frame). */
const FRAME = 8;

/**
 * Larger text makes wider tiles, and a landscape is drawn as wide as its tile:
 * one stretched to fill it lost its top and its foot.
 */
function Landscape({
  dark,
  grey,
  kind,
  page,
  width,
}: Omit<LandscapeLook, "cell"> & { readonly width: number }) {
  const { uri } = useMemo(
    () => landscapeSample({ dark, grey, kind, page }, { ...SAMPLE, width }, PixelRatio.get()),
    [dark, grey, kind, page, width],
  );
  return (
    <Image
      accessibilityIgnoresInvertColors
      fadeDuration={0}
      resizeMode="cover"
      source={{ uri }}
      style={styles.image}
    />
  );
}

function Picture(props: { readonly picture: GroundPicture; readonly scheme: ThemeScheme }) {
  const source = pictureSource(props.picture, props.scheme);
  if (source === undefined) return null;
  return (
    <Image
      accessibilityIgnoresInvertColors
      resizeMode="cover"
      source={source}
      style={styles.image}
    />
  );
}

function Photo(props: { readonly uri: string | undefined; readonly colors: ThemeColors }) {
  if (props.uri !== undefined) {
    return (
      <Image
        accessibilityIgnoresInvertColors
        resizeMode="cover"
        source={{ uri: props.uri }}
        style={styles.image}
      />
    );
  }
  return (
    <View style={[styles.fill, styles.centre, { backgroundColor: props.colors.control }]}>
      <Icon color={props.colors.textSecondary} name="image-outline" size={20} />
    </View>
  );
}

/** A pattern's shape, drawn with a few views: a shader for each tile would be a dozen. */
function PatternGlyph(props: { readonly pattern: GroundPattern; readonly colors: ThemeColors }) {
  const { colors, pattern } = props;
  const accent = (alpha: number) => withAlpha(colors.accent, alpha);
  const line = withAlpha(colors.textStrong, 0.22);
  if (pattern === "pattern-horizon") {
    return (
      <View style={styles.fill}>
        <LinearGradient
          colors={[accent(0.75), accent(0.12)]}
          end={{ x: 0.85, y: 0.8 }}
          start={{ x: 0.2, y: 0.1 }}
          style={styles.planet}
        />
        <View style={[styles.orbit, { borderColor: accent(0.7) }]} />
        <View style={[styles.star, { left: 14, top: 9, backgroundColor: accent(0.9) }]} />
        <View style={[styles.star, { right: 12, top: 7, backgroundColor: accent(0.6) }]} />
      </View>
    );
  }
  if (pattern === "pattern-topo") {
    return (
      <View style={[styles.fill, styles.centre]}>
        <View style={[styles.ring, { width: 60, height: 42, borderColor: accent(0.4) }]} />
        <View style={[styles.ring, { width: 40, height: 26, borderColor: accent(0.65) }]} />
        <View style={[styles.ring, { width: 20, height: 12, borderColor: accent(0.9) }]} />
      </View>
    );
  }
  if (pattern === "pattern-grid") {
    return (
      <View style={styles.fill}>
        {[1, 2, 3, 4, 5].map((step) => (
          <View
            key={`v${step}`}
            style={[styles.gridV, { left: step * 15, backgroundColor: line }]}
          />
        ))}
        {[1, 2, 3].map((step) => (
          <View
            key={`h${step}`}
            style={[styles.gridH, { top: step * 13, backgroundColor: line }]}
          />
        ))}
        <View style={[styles.star, { left: 29, top: 25, backgroundColor: colors.accent }]} />
        <View style={[styles.star, { left: 59, top: 12, backgroundColor: colors.accent }]} />
      </View>
    );
  }
  if (pattern === "pattern-dots") {
    return (
      <View style={[styles.fill, styles.dots]}>
        {Array.from({ length: 24 }, (_, index) => (
          <View key={index} style={[styles.dot, { backgroundColor: accent(0.65) }]} />
        ))}
      </View>
    );
  }
  const wash =
    pattern === "pattern-mesh"
      ? ([accent(0.6), colors.canvas, accent(0.32)] as const)
      : pattern === "pattern-waves"
        ? ([accent(0.45), colors.canvas, accent(0.55), colors.canvas] as const)
        : ([accent(0.3), line, accent(0.24), line] as const);
  return (
    <LinearGradient
      colors={wash}
      end={{ x: 1, y: 0.9 }}
      start={{ x: 0, y: 0.1 }}
      style={styles.fill}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  centre: { alignItems: "center", justifyContent: "center" },
  image: { width: "100%", height: "100%" },
  planet: {
    position: "absolute",
    left: "26%",
    top: 14,
    width: 32,
    height: 32,
    borderRadius: radii.pill,
  },
  orbit: {
    position: "absolute",
    left: "8%",
    top: 24,
    width: "78%",
    height: 13,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    transform: [{ rotate: "-16deg" }],
  },
  star: { position: "absolute", width: 3, height: 3, borderRadius: radii.pill },
  ring: { position: "absolute", borderRadius: radii.pill, borderWidth: 1.5 },
  gridV: { position: "absolute", top: 0, bottom: 0, width: 1 },
  gridH: { position: "absolute", left: 0, right: 0, height: 1 },
  dots: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignContent: "center",
    justifyContent: "center",
    gap: 7,
    padding: 5,
  },
  dot: { width: 4, height: 4, borderRadius: radii.pill },
});
