import { useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Text } from "../ui/Text";
import * as ImagePicker from "expo-image-picker";
import { ASCII_DEFAULT_CELL, ASCII_MIN_CELL } from "@octant/domain/ascii-print";
import {
  colorsForScheme,
  EFFECT_MAX,
  EFFECT_MIN,
  MOBILE_PRESET_SIGNATURE_GROUND,
  MOBILE_THEME_PRESETS,
  radii,
  space,
  typography,
  useTheme,
  withAlpha,
  type AccentStylePreference,
  type ColorSchemePreference,
  type GroundEffect,
  type GroundPattern,
  type GroundPicture,
  type MobileCustomTheme,
  type MobileThemePresetId,
  type SurfaceStylePreference,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ThemeSourceSection } from "./PairedTheme";
import { ThemeBuilderSheet } from "./ThemeBuilderSheet";
import { useAppearance } from "./AppearanceContext";
import { persistWallpaperFile } from "./wallpaperFile";

/** Soft cap for web data-URI wallpapers in localStorage. */
const MAX_DATA_URI_CHARS = 900_000;

const THEME_OPTIONS: ReadonlyArray<{
  readonly id: ColorSchemePreference;
  readonly label: string;
}> = [
  { id: "system", label: MOBILE_COPY.themeSystem },
  { id: "light", label: MOBILE_COPY.themeLight },
  { id: "dark", label: MOBILE_COPY.themeDark },
];

const SURFACE_OPTIONS: ReadonlyArray<{
  readonly id: SurfaceStylePreference;
  readonly label: string;
}> = [
  { id: "glass", label: MOBILE_COPY.surfaceGlass },
  { id: "flat", label: MOBILE_COPY.surfaceFlat },
];

const ACCENT_OPTIONS: ReadonlyArray<{
  readonly id: AccentStylePreference;
  readonly label: string;
}> = [
  { id: "colour", label: MOBILE_COPY.accentColour },
  { id: "mono", label: MOBILE_COPY.accentMono },
];

const PATTERN_OPTIONS: ReadonlyArray<{
  readonly id: GroundPattern;
  readonly label: string;
}> = [
  { id: "pattern-horizon", label: MOBILE_COPY.backgroundPatternHorizon },
  { id: "pattern-mesh", label: MOBILE_COPY.backgroundPatternMesh },
  { id: "pattern-topo", label: MOBILE_COPY.backgroundPatternTopo },
  { id: "pattern-waves", label: MOBILE_COPY.backgroundPatternWaves },
  { id: "pattern-grid", label: MOBILE_COPY.backgroundPatternGrid },
  { id: "pattern-dots", label: MOBILE_COPY.backgroundPatternDots },
  { id: "pattern-weave", label: MOBILE_COPY.backgroundPatternWeave },
];

const PICTURE_OPTIONS: ReadonlyArray<{
  readonly id: Exclude<GroundPicture, GroundPattern>;
  readonly label: string;
}> = [
  { id: "soft-glow", label: MOBILE_COPY.backgroundPictureSoftGlow },
  { id: "soft-graphite", label: MOBILE_COPY.backgroundPictureSoftGraphite },
  { id: "soft-sunset", label: MOBILE_COPY.backgroundPictureSoftSunset },
  { id: "atmosphere", label: MOBILE_COPY.backgroundPictureAtmosphere },
  { id: "custom", label: MOBILE_COPY.backgroundPictureCustom },
  { id: "plain", label: MOBILE_COPY.backgroundPicturePlain },
];

const EFFECT_OPTIONS: ReadonlyArray<{
  readonly id: GroundEffect["kind"];
  readonly label: string;
}> = [
  { id: "none", label: MOBILE_COPY.backgroundEffectNone },
  { id: "pixelate", label: MOBILE_COPY.backgroundEffectPixelate },
  { id: "dither", label: MOBILE_COPY.backgroundEffectDither },
  { id: "halftone", label: MOBILE_COPY.backgroundEffectHalftone },
  { id: "scanlines", label: MOBILE_COPY.backgroundEffectScanlines },
  { id: "ascii", label: MOBILE_COPY.backgroundEffectAscii },
];

async function readAsDataUri(uri: string): Promise<string> {
  if (uri.startsWith("data:")) return uri;
  const response = await fetch(uri);
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image."));
    };
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.readAsDataURL(blob);
  });
}

interface DialProps {
  readonly label: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly testID: string;
  /** The lowest value, when the effect needs more than the shared minimum. */
  readonly min?: number;
}

/** A whole-number dial on the desktop's 2..16 range, with 44pt steppers. */
function Dial(props: DialProps) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        dialRow: {
          minHeight: 46,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.hairline,
        },
        dialLabel: { color: colors.textPrimary, fontSize: typography.rowLabel.fontSize },
        dialControls: { flexDirection: "row", alignItems: "center", gap: space.sm },
        // The system stepper: a 32pt-tall control-fill capsule; the slop
        // keeps each half a 44pt target.
        dialButton: {
          width: 46,
          height: 32,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
        dialButtonPressed: { backgroundColor: colors.controlPressed },
        dialButtonDisabled: { opacity: 0.35 },
        dialButtonLabel: {
          color: colors.textPrimary,
          fontSize: typography.title.fontSize,
          fontWeight: "400",
        },
        dialValue: {
          minWidth: 32,
          textAlign: "center",
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
      }),
    [colors],
  );
  const lessDisabled = props.value <= (props.min ?? EFFECT_MIN);
  const moreDisabled = props.value >= EFFECT_MAX;
  return (
    <View style={styles.dialRow} testID={props.testID}>
      <Text style={styles.dialLabel}>{props.label}</Text>
      <View style={styles.dialControls}>
        <Pressable
          accessibilityLabel={`${MOBILE_COPY.backgroundDialLess} ${props.label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={lessDisabled}
          hitSlop={6}
          onPress={() => props.onChange(props.value - 1)}
          style={({ pressed }) => [
            styles.dialButton,
            lessDisabled ? styles.dialButtonDisabled : pressed ? styles.dialButtonPressed : null,
          ]}
          testID={`${props.testID}-less`}
        >
          <Text style={styles.dialButtonLabel}>−</Text>
        </Pressable>
        <Text
          accessibilityLabel={props.label}
          accessibilityRole="adjustable"
          accessibilityValue={{ min: props.min ?? EFFECT_MIN, max: EFFECT_MAX, now: props.value }}
          style={styles.dialValue}
          testID={`${props.testID}-value`}
        >
          {props.value}
        </Text>
        <Pressable
          accessibilityLabel={`${MOBILE_COPY.backgroundDialMore} ${props.label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={moreDisabled}
          hitSlop={6}
          onPress={() => props.onChange(props.value + 1)}
          style={({ pressed }) => [
            styles.dialButton,
            moreDisabled ? styles.dialButtonDisabled : pressed ? styles.dialButtonPressed : null,
          ]}
          testID={`${props.testID}-more`}
        >
          <Text style={styles.dialButtonLabel}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Order puts Default, Horizon & carbon/grey palettes, vivid color themes, then softer families. */
const FEATURED_PRESET_ORDER: ReadonlyArray<MobileThemePresetId> = [
  "system",
  "horizon",
  "carbon",
  "graphite",
  "titanium",
  "tungsten",
  "basalt",
  "monolith",
  "aurora",
  "cobalt",
  "crimson",
  "amber",
  "violet",
  "forest",
  "sakura",
  "cinder",
  "jade",
  "glacier",
  "turquoise",
  "marigold",
  "copper",
  "nordic",
  "matcha",
  "harbor",
  "ink",
  "obsidian",
  "onyx",
  "octant",
  "lagoon",
  "moss",
  "iris",
  "rose",
  "ember",
  "slate",
  "clay",
  "sand",
  "coral",
  "mint",
  "sky",
  "plum",
  "olive",
  "ash",
  "pride",
  "norway",
];

const ORDERED_MOBILE_PRESETS = [...MOBILE_THEME_PRESETS].sort((a, b) => {
  const ai = FEATURED_PRESET_ORDER.indexOf(a.id as MobileThemePresetId);
  const bi = FEATURED_PRESET_ORDER.indexOf(b.id as MobileThemePresetId);
  return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
});

function presetLabel(id: MobileThemePresetId, displayName: string): string {
  return id === "system" ? MOBILE_COPY.themePresetDefaultName : displayName;
}

function ThemePresetStrip(props: {
  readonly selectedPreset: MobileThemePresetId;
  readonly activeCustomThemeId?: string | undefined;
  readonly customThemes: ReadonlyArray<MobileCustomTheme>;
  readonly onSelectPreset: (id: MobileThemePresetId) => void;
  readonly onSelectCustom: (id: string) => void;
  readonly onCreateCustom: () => void;
}) {
  const { accentStyle, colors, increasedContrast, scheme } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        strip: {
          paddingHorizontal: space.md,
          paddingVertical: 12,
          gap: 10,
        },
        card: {
          width: 82,
          alignItems: "center",
          gap: 6,
          paddingVertical: 4,
        },
        pressed: { opacity: 0.72 },
        swatchFrame: {
          width: 78,
          height: 54,
          borderRadius: radii.sm,
          borderWidth: 2,
          padding: 2,
          overflow: "hidden",
        },
        createInner: {
          flex: 1,
          borderRadius: radii.xs,
          borderWidth: StyleSheet.hairlineWidth,
          borderStyle: "dashed",
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.control,
          alignItems: "center",
          justifyContent: "center",
        },
        preview: {
          flex: 1,
          flexDirection: "row",
          borderRadius: radii.xs,
          overflow: "hidden",
          borderWidth: StyleSheet.hairlineWidth,
        },
        previewSidebar: {
          width: "32%",
          borderRightWidth: StyleSheet.hairlineWidth,
          padding: 4,
          gap: 3,
          justifyContent: "flex-start",
        },
        previewSidebarBar: {
          height: 3,
          width: "80%",
          borderRadius: radii.pill,
        },
        previewSidebarBarShort: {
          height: 3,
          width: "55%",
          borderRadius: radii.pill,
          opacity: 0.55,
        },
        previewStage: {
          flex: 1,
          padding: 5,
          justifyContent: "space-between",
        },
        previewCard: {
          height: 16,
          borderRadius: radii.xs,
          borderWidth: StyleSheet.hairlineWidth,
          paddingHorizontal: 4,
          justifyContent: "center",
        },
        previewLine: {
          height: 3,
          width: "70%",
          borderRadius: radii.pill,
        },
        previewFoot: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        },
        previewAccentDot: {
          width: 9,
          height: 9,
          borderRadius: radii.pill,
        },
        previewCheck: {
          width: 16,
          height: 16,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
        },
        name: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          lineHeight: typography.caption.lineHeight,
          textAlign: "center",
        },
        nameSelected: {
          color: colors.textStrong,
          fontWeight: "600",
        },
      }),
    [colors],
  );

  const renderSwatchCard = (input: {
    readonly key: string;
    readonly testID: string;
    readonly checkTestID: string;
    readonly label: string;
    readonly accessibilityLabel: string;
    readonly selected: boolean;
    readonly swatch: ReturnType<typeof colorsForScheme>;
    readonly customBadge?: boolean;
    readonly onPress: () => void;
  }) => (
    <Pressable
      accessibilityLabel={input.accessibilityLabel}
      accessibilityRole="radio"
      accessibilityState={{ selected: input.selected }}
      key={input.key}
      onPress={input.onPress}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      testID={input.testID}
    >
      <View
        style={[
          styles.swatchFrame,
          { borderColor: input.selected ? colors.accent : "transparent" },
        ]}
      >
        <View style={[styles.preview, { borderColor: input.swatch.hairline }]}>
          <View
            style={[
              styles.previewSidebar,
              { backgroundColor: input.swatch.sidebar, borderRightColor: input.swatch.hairline },
            ]}
          >
            <View
              style={[styles.previewSidebarBar, { backgroundColor: input.swatch.textStrong }]}
            />
            <View
              style={[
                styles.previewSidebarBarShort,
                { backgroundColor: input.swatch.textSecondary },
              ]}
            />
          </View>
          <View style={[styles.previewStage, { backgroundColor: input.swatch.canvas }]}>
            <View
              style={[
                styles.previewCard,
                {
                  backgroundColor: input.swatch.surfaceElevatedSolid,
                  borderColor: input.swatch.hairline,
                },
              ]}
            >
              <View style={[styles.previewLine, { backgroundColor: input.swatch.textPrimary }]} />
            </View>
            <View style={styles.previewFoot}>
              <View style={[styles.previewAccentDot, { backgroundColor: input.swatch.accent }]} />
              {input.selected ? (
                <View
                  style={[styles.previewCheck, { backgroundColor: colors.accent }]}
                  testID={input.checkTestID}
                >
                  <Icon color={colors.accentForeground} name="checkmark" size={11} />
                </View>
              ) : input.customBadge ? (
                <Icon color={input.swatch.accent} name="sparkles-outline" size={11} />
              ) : null}
            </View>
          </View>
        </View>
      </View>
      <Text numberOfLines={1} style={[styles.name, input.selected ? styles.nameSelected : null]}>
        {input.label}
      </Text>
    </Pressable>
  );

  return (
    <ScrollView
      accessibilityRole="radiogroup"
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="mobile-appearance-preset-row"
    >
      <Pressable
        accessibilityLabel={MOBILE_COPY.themeBuilderCreateRow}
        accessibilityRole="button"
        onPress={props.onCreateCustom}
        style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
        testID="mobile-appearance-preset-create"
      >
        <View style={[styles.swatchFrame, { borderColor: "transparent" }]}>
          <View style={styles.createInner}>
            <Icon color={colors.accent} name="add" size={22} />
          </View>
        </View>
        <Text numberOfLines={1} style={styles.name}>
          {MOBILE_COPY.themeBuilderNewCard}
        </Text>
      </Pressable>

      {props.customThemes.map((customTheme) => {
        const selected = props.activeCustomThemeId === customTheme.id;
        const swatch = colorsForScheme(
          scheme,
          customTheme.accent === "mono" ? "mono" : "colour",
          undefined,
          { customTheme, increasedContrast },
        );
        return renderSwatchCard({
          key: `custom:${customTheme.id}`,
          testID: `mobile-appearance-custom-theme-${customTheme.id}`,
          checkTestID: `mobile-appearance-custom-theme-${customTheme.id}-check`,
          label: customTheme.name,
          accessibilityLabel: `${customTheme.name} custom theme`,
          selected,
          swatch,
          customBadge: true,
          onPress: () => props.onSelectCustom(customTheme.id),
        });
      })}

      {ORDERED_MOBILE_PRESETS.map((preset) => {
        const id = preset.id as MobileThemePresetId;
        const selected = props.activeCustomThemeId === undefined && props.selectedPreset === id;
        const label = presetLabel(id, preset.displayName);
        const swatch = colorsForScheme(scheme, accentStyle, undefined, {
          presetId: id,
          increasedContrast,
        });
        return renderSwatchCard({
          key: id,
          testID: `mobile-appearance-preset-${id}`,
          checkTestID: `mobile-appearance-preset-${id}-check`,
          label,
          accessibilityLabel: `${label} theme, ${preset.description}`,
          selected,
          swatch,
          onPress: () => props.onSelectPreset(id),
        });
      })}
    </ScrollView>
  );
}

function PatternPreviewGlyph(props: { readonly pattern: GroundPattern }) {
  const { colors } = useTheme();
  const accent = colors.accent;
  const line = withAlpha(colors.textStrong, 0.22);
  if (props.pattern === "pattern-horizon") {
    return (
      <View style={[StyleSheet.absoluteFill, patternGlyphStyles.horizonWrap]}>
        <View style={[patternGlyphStyles.horizonArc, { borderColor: withAlpha(accent, 0.85) }]} />
        <View style={[patternGlyphStyles.horizonOrbit, { borderColor: withAlpha(accent, 0.36) }]} />
        <View style={[patternGlyphStyles.horizonStarA, { backgroundColor: accent }]} />
        <View
          style={[
            patternGlyphStyles.horizonStarB,
            { backgroundColor: withAlpha(colors.textStrong, 0.55) },
          ]}
        />
      </View>
    );
  }
  if (props.pattern === "pattern-mesh") {
    return (
      <LinearGradient
        colors={[withAlpha(accent, 0.58), colors.canvas, withAlpha(accent, 0.3)]}
        end={{ x: 0.9, y: 0.9 }}
        start={{ x: 0.1, y: 0.1 }}
        style={StyleSheet.absoluteFill}
      />
    );
  }
  if (props.pattern === "pattern-topo") {
    return (
      <View style={[StyleSheet.absoluteFill, patternGlyphStyles.center]}>
        <View style={[patternGlyphStyles.ringOuter, { borderColor: withAlpha(accent, 0.55) }]} />
        <View style={[patternGlyphStyles.ringInner, { borderColor: withAlpha(accent, 0.85) }]} />
      </View>
    );
  }
  if (props.pattern === "pattern-waves") {
    return (
      <LinearGradient
        colors={[withAlpha(accent, 0.42), colors.canvas, withAlpha(accent, 0.55), colors.canvas]}
        end={{ x: 1, y: 0.85 }}
        start={{ x: 0, y: 0.15 }}
        style={StyleSheet.absoluteFill}
      />
    );
  }
  if (props.pattern === "pattern-grid") {
    return (
      <View style={[StyleSheet.absoluteFill, patternGlyphStyles.gridWrap]}>
        <View style={[patternGlyphStyles.gridV, { backgroundColor: line }]} />
        <View style={[patternGlyphStyles.gridH, { backgroundColor: line }]} />
        <View style={[patternGlyphStyles.gridDot, { backgroundColor: accent }]} />
      </View>
    );
  }
  if (props.pattern === "pattern-dots") {
    return (
      <View style={[StyleSheet.absoluteFill, patternGlyphStyles.dotsWrap]}>
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <View
            key={index}
            style={[
              patternGlyphStyles.dot,
              { backgroundColor: index % 2 === 0 ? accent : withAlpha(colors.textStrong, 0.35) },
            ]}
          />
        ))}
      </View>
    );
  }
  return (
    <LinearGradient
      colors={[withAlpha(accent, 0.32), line, withAlpha(accent, 0.25)]}
      end={{ x: 0.85, y: 1 }}
      start={{ x: 0.15, y: 0 }}
      style={StyleSheet.absoluteFill}
    />
  );
}

const patternGlyphStyles = StyleSheet.create({
  horizonWrap: { overflow: "hidden" },
  horizonArc: {
    position: "absolute",
    left: -12,
    right: -12,
    bottom: -44,
    height: 64,
    borderRadius: radii.pill,
    borderWidth: 2,
  },
  horizonOrbit: {
    position: "absolute",
    left: -18,
    right: -18,
    bottom: -36,
    height: 64,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  horizonStarA: {
    position: "absolute",
    left: 16,
    top: 10,
    width: 3,
    height: 3,
    borderRadius: radii.pill,
  },
  horizonStarB: {
    position: "absolute",
    right: 22,
    top: 8,
    width: 2.5,
    height: 2.5,
    borderRadius: radii.pill,
  },
  center: { alignItems: "center", justifyContent: "center" },
  ringOuter: {
    position: "absolute",
    width: 44,
    height: 30,
    borderRadius: radii.pill,
    borderWidth: 1.5,
  },
  ringInner: {
    width: 22,
    height: 14,
    borderRadius: radii.pill,
    borderWidth: 1.5,
  },
  gridWrap: { alignItems: "center", justifyContent: "center" },
  gridV: { position: "absolute", width: 1, top: 0, bottom: 0 },
  gridH: { position: "absolute", height: 1, left: 0, right: 0 },
  gridDot: { width: 5, height: 5, borderRadius: radii.pill },
  dotsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 8,
  },
  dot: { width: 5, height: 5, borderRadius: radii.pill },
});

function PatternStrip(props: {
  readonly selected: GroundPicture;
  readonly onSelect: (pattern: GroundPattern) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        strip: {
          paddingHorizontal: space.md,
          paddingVertical: 12,
          gap: 10,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        tile: {
          width: 88,
          alignItems: "center",
          gap: 5,
        },
        frame: {
          width: 84,
          height: 46,
          borderRadius: radii.sm,
          borderWidth: 2,
          padding: 2,
        },
        inner: {
          flex: 1,
          borderRadius: radii.xs,
          overflow: "hidden",
          backgroundColor: colors.canvas,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          alignItems: "flex-end",
          justifyContent: "flex-end",
          padding: 4,
        },
        check: {
          width: 16,
          height: 16,
          borderRadius: radii.pill,
          backgroundColor: colors.accent,
          alignItems: "center",
          justifyContent: "center",
        },
        label: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          textAlign: "center",
        },
        labelSelected: {
          color: colors.textStrong,
          fontWeight: "600",
        },
        pressed: { opacity: 0.72 },
      }),
    [colors],
  );
  return (
    <ScrollView
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="mobile-appearance-pattern-row"
    >
      {PATTERN_OPTIONS.map((option) => {
        const selected = props.selected === option.id;
        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            key={option.id}
            onPress={() => props.onSelect(option.id)}
            style={({ pressed }) => [styles.tile, pressed ? styles.pressed : null]}
            testID={`mobile-appearance-picture-${option.id}`}
          >
            <View style={[styles.frame, { borderColor: selected ? colors.accent : "transparent" }]}>
              <View style={styles.inner}>
                <PatternPreviewGlyph pattern={option.id} />
                {selected ? (
                  <View style={styles.check}>
                    <Icon color={colors.accentForeground} name="checkmark" size={11} />
                  </View>
                ) : null}
              </View>
            </View>
            <Text numberOfLines={1} style={[styles.label, selected ? styles.labelSelected : null]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function AppearanceBackgroundPanel() {
  const appearance = useAppearance();
  const { colors, increasedContrast, reduceTransparency } = useTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingTheme, setEditingTheme] = useState<MobileCustomTheme | undefined>();
  const writeTail = useRef(Promise.resolve());
  const inflightWrites = useRef(0);
  const picture = appearance.preferences.picture;
  const effect = appearance.preferences.effect;
  const custom = picture === "custom";
  const themePreference = appearance.preferences.colorSchemePreference;
  const surfaceStyle = appearance.preferences.surfaceStyle;
  const accentStyle = appearance.preferences.accentStyle;
  const themePresetId: MobileThemePresetId = appearance.preferences.themePresetId ?? "system";
  const customThemes = appearance.preferences.customThemes ?? [];
  const activeCustomThemeId = appearance.preferences.activeCustomThemeId;
  const activeCustomTheme =
    activeCustomThemeId === undefined
      ? undefined
      : customThemes.find((entry) => entry.id === activeCustomThemeId);
  const activePreset = ORDERED_MOBILE_PRESETS.find((preset) => String(preset.id) === themePresetId);

  const surfaceFooter = increasedContrast
    ? MOBILE_COPY.surfaceIncreasedContrastHelp
    : reduceTransparency
      ? MOBILE_COPY.surfaceReduceTransparencyHelp
      : MOBILE_COPY.surfaceHelp;
  const presetFooter = increasedContrast
    ? MOBILE_COPY.themePresetIncreasedContrastHelp
    : activeCustomTheme !== undefined
      ? `${activeCustomTheme.name} — custom theme.`
      : activePreset?.description;
  const accentFooter = increasedContrast
    ? MOBILE_COPY.accentIncreasedContrastHelp
    : MOBILE_COPY.accentHelp;
  const backgroundFooter = increasedContrast
    ? MOBILE_COPY.backgroundIncreasedContrastHelp
    : MOBILE_COPY.backgroundHelp;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { marginTop: space.xs },
        segmentRow: { padding: 10 },
        effectWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.sm,
          padding: 12,
        },
        effectChip: {
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
        },
        effectChipText: {
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        pressed: { opacity: 0.72 },
        message: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          paddingHorizontal: space.xl,
          marginTop: -space.sm,
          marginBottom: space.md,
        },
      }),
    [colors],
  );

  const openCreateTheme = () => {
    setEditingTheme(undefined);
    setBuilderOpen(true);
  };

  const openEditTheme = (theme: MobileCustomTheme) => {
    setEditingTheme(theme);
    setBuilderOpen(true);
  };

  const runBackgroundAction = (action: () => Promise<void>, successMessage: string) => {
    inflightWrites.current += 1;
    setBusy(true);
    setMessage(undefined);
    const run = writeTail.current.then(action, action).then(
      () => {
        setMessage(successMessage);
      },
      (cause: unknown) => {
        setMessage(cause instanceof Error ? cause.message : MOBILE_COPY.backgroundImageFailed);
      },
    );
    writeTail.current = run.then(
      () => undefined,
      () => undefined,
    );
    void run.finally(() => {
      inflightWrites.current -= 1;
      if (inflightWrites.current === 0) {
        setBusy(false);
      }
    });
  };

  const pickImage = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setMessage(MOBILE_COPY.backgroundPermissionDenied);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.55,
        allowsEditing: true,
        aspect: [9, 16],
      });
      if (result.canceled || result.assets[0] === undefined) return;
      const asset = result.assets[0];
      // Native: keep a copy in the documents folder, because the picker's cache
      // file can be purged. Web: data URI for reload survival.
      const stored =
        Platform.OS === "web" ? await readAsDataUri(asset.uri) : persistWallpaperFile(asset.uri);
      if (Platform.OS === "web" && stored.length > MAX_DATA_URI_CHARS) {
        setMessage(MOBILE_COPY.backgroundImageTooLarge);
        return;
      }
      await appearance.setCustomBackground(stored);
      setMessage(MOBILE_COPY.backgroundImageSet);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : MOBILE_COPY.backgroundImageFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.panel} testID="mobile-appearance-panel">
      <ListSection footer={MOBILE_COPY.themeSystemHelp} title={MOBILE_COPY.appearanceTitle}>
        <View style={styles.segmentRow}>
          <SegmentedControl
            onSelect={(id) => void appearance.setColorSchemePreference(id)}
            optionTestID={(id) => `mobile-appearance-theme-${id}`}
            options={THEME_OPTIONS}
            selected={themePreference}
            testID="mobile-appearance-theme-row"
          />
        </View>
      </ListSection>

      <ListSection footer={surfaceFooter} title={MOBILE_COPY.surfaceSectionTitle}>
        <View style={styles.segmentRow}>
          <SegmentedControl
            onSelect={(id) => void appearance.setSurfaceStyle(id)}
            optionTestID={(id) => `mobile-appearance-surface-${id}`}
            options={SURFACE_OPTIONS}
            selected={reduceTransparency || increasedContrast ? "flat" : surfaceStyle}
            testID="mobile-appearance-surface-row"
          />
        </View>
      </ListSection>

      <ThemeSourceSection />
      {appearance.preferences.themeSource === undefined ? (
        <>
          <ListSection footer={presetFooter} title={MOBILE_COPY.themePresetSectionTitle}>
            <ThemePresetStrip
              activeCustomThemeId={activeCustomThemeId}
              customThemes={customThemes}
              onCreateCustom={openCreateTheme}
              onSelectCustom={(id) => void appearance.selectCustomTheme(id)}
              onSelectPreset={(id) => {
                const signature = MOBILE_PRESET_SIGNATURE_GROUND[id];
                void (signature === undefined
                  ? appearance.setThemePresetId(id)
                  : appearance.setThemePresetId(id, signature));
              }}
              selectedPreset={themePresetId}
            />
            <ListRow
              accessory="chevron"
              icon="color-palette-outline"
              label={MOBILE_COPY.themeBuilderCreateRow}
              last={activeCustomTheme === undefined}
              onPress={openCreateTheme}
              testID="mobile-appearance-create-theme"
            />
            {activeCustomTheme !== undefined ? (
              <ListRow
                accessory="chevron"
                icon="create-outline"
                label={MOBILE_COPY.themeBuilderEditRow(activeCustomTheme.name)}
                last
                onPress={() => openEditTheme(activeCustomTheme)}
                testID="mobile-appearance-edit-theme"
              />
            ) : null}
          </ListSection>
          <ListSection footer={accentFooter} title={MOBILE_COPY.accentSectionTitle}>
            <View style={styles.segmentRow}>
              <SegmentedControl
                onSelect={(id) => void appearance.setAccentStyle(id)}
                optionTestID={(id) => `mobile-appearance-accent-${id}`}
                options={ACCENT_OPTIONS}
                selected={increasedContrast ? "mono" : accentStyle}
                testID="mobile-appearance-accent-row"
              />
            </View>
          </ListSection>
        </>
      ) : null}

      <ListSection
        footer={backgroundFooter}
        testID="mobile-appearance-picture-row"
        title={MOBILE_COPY.backgroundSectionTitle}
      >
        <PatternStrip
          onSelect={(pattern) => {
            const label =
              PATTERN_OPTIONS.find((entry) => entry.id === pattern)?.label ??
              MOBILE_COPY.backgroundPatternsTitle;
            runBackgroundAction(() => appearance.setPicture(pattern), label);
          }}
          selected={picture}
        />
        {PICTURE_OPTIONS.map((option, index) => (
          <ListRow
            accessory={picture === option.id ? "check" : "none"}
            key={option.id}
            label={option.label}
            last={index === PICTURE_OPTIONS.length - 1 && !custom}
            onPress={() => {
              const id = option.id;
              if (id === "custom") {
                void pickImage();
              } else {
                runBackgroundAction(() => appearance.setPicture(id), option.label);
              }
            }}
            testID={`mobile-appearance-picture-${option.id}`}
          />
        ))}
        {custom ? (
          <>
            <ListRow
              accessory="none"
              label={busy ? MOBILE_COPY.attachPending : MOBILE_COPY.backgroundPickImage}
              labelTone={colors.accent}
              onPress={busy ? undefined : () => void pickImage()}
              testID="mobile-appearance-pick-image"
            />
            <ListRow
              accessory="none"
              label={MOBILE_COPY.backgroundClearImage}
              labelTone={colors.danger}
              last
              onPress={
                busy
                  ? undefined
                  : () =>
                      runBackgroundAction(
                        appearance.clearCustomBackground,
                        MOBILE_COPY.backgroundImageCleared,
                      )
              }
              testID="mobile-appearance-clear-image"
            />
          </>
        ) : null}
      </ListSection>

      <ListSection
        footer={MOBILE_COPY.backgroundEffectHelp}
        title={MOBILE_COPY.backgroundEffectTitle}
      >
        <View
          accessibilityRole="radiogroup"
          style={styles.effectWrap}
          testID="mobile-appearance-effect-row"
        >
          {EFFECT_OPTIONS.map((option) => {
            const selected = effect.kind === option.id;
            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                key={option.id}
                onPress={() =>
                  void appearance.setEffect({
                    ...effect,
                    kind: option.id,
                    cell:
                      option.id === "ascii" && effect.cell < ASCII_MIN_CELL
                        ? ASCII_DEFAULT_CELL
                        : effect.cell,
                  })
                }
                style={({ pressed }) => [
                  styles.effectChip,
                  {
                    borderColor: selected ? colors.accent : colors.hairline,
                    backgroundColor: selected ? colors.accent : colors.control,
                  },
                  pressed ? styles.pressed : null,
                ]}
                testID={`mobile-appearance-effect-${option.id}`}
              >
                <Text
                  style={[
                    styles.effectChipText,
                    { color: selected ? colors.accentForeground : colors.textPrimary },
                  ]}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {effect.kind !== "none" ? (
          <>
            <Dial
              label={MOBILE_COPY.backgroundPixelSize}
              {...(effect.kind === "ascii" ? { min: ASCII_MIN_CELL } : {})}
              onChange={(cell) => void appearance.setEffect({ ...effect, cell })}
              testID="mobile-appearance-dial-cell"
              value={effect.cell}
            />
            {effect.kind === "dither" ? (
              <Dial
                label={MOBILE_COPY.backgroundColours}
                onChange={(levels) => void appearance.setEffect({ ...effect, levels })}
                testID="mobile-appearance-dial-levels"
                value={effect.levels}
              />
            ) : null}
          </>
        ) : null}
      </ListSection>

      {message !== undefined ? (
        <Text style={styles.message} testID="mobile-appearance-message">
          {message}
        </Text>
      ) : null}

      <ThemeBuilderSheet
        defaultEffect={effect}
        defaultPicture={picture}
        defaultSurfaceStyle={surfaceStyle}
        initial={editingTheme}
        onClose={() => setBuilderOpen(false)}
        onDelete={
          editingTheme === undefined
            ? undefined
            : (themeId) => {
                setBuilderOpen(false);
                runBackgroundAction(
                  () => appearance.deleteCustomTheme(themeId),
                  MOBILE_COPY.themeBuilderDeletedMessage,
                );
              }
        }
        onSave={(saved) => {
          setBuilderOpen(false);
          runBackgroundAction(
            () => appearance.saveCustomTheme(saved),
            MOBILE_COPY.themeBuilderSavedMessage(saved.name),
          );
        }}
        visible={builderOpen}
      />
    </View>
  );
}
