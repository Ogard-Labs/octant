import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { ASCII_DEFAULT_CELL, ASCII_MIN_CELL } from "@octant/domain/ascii-print";
import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  EFFECT_MAX,
  EFFECT_MIN,
  radii,
  space,
  typography,
  useTheme,
  withAlpha,
  type CustomAccentId,
  type CustomSurfaceToneId,
  type CustomTintStrength,
  type GroundEffect,
  type GroundPicture,
  type MobileCustomTheme,
  type SurfaceStylePreference,
  type ThemeScheme,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text, TextInput } from "../ui/Text";

type BuilderBackdrop = Exclude<GroundPicture, "custom">;

export interface ThemeBuilderSheetProps {
  readonly visible: boolean;
  readonly initial?: MobileCustomTheme | undefined;
  readonly defaultSurfaceStyle: SurfaceStylePreference;
  readonly defaultPicture: GroundPicture;
  readonly defaultEffect: GroundEffect;
  readonly onClose: () => void;
  readonly onSave: (theme: MobileCustomTheme) => void;
  readonly onDelete?: ((themeId: string) => void) | undefined;
}

const TINT_OPTIONS: ReadonlyArray<{ readonly id: CustomTintStrength; readonly label: string }> = [
  { id: "subtle", label: MOBILE_COPY.themeBuilderTintSubtle },
  { id: "balanced", label: MOBILE_COPY.themeBuilderTintBalanced },
  { id: "rich", label: MOBILE_COPY.themeBuilderTintRich },
];

const SURFACE_OPTIONS: ReadonlyArray<{
  readonly id: SurfaceStylePreference;
  readonly label: string;
}> = [
  { id: "glass", label: MOBILE_COPY.surfaceGlass },
  { id: "flat", label: MOBILE_COPY.surfaceFlat },
];

const BACKDROP_OPTIONS: ReadonlyArray<{ readonly id: BuilderBackdrop; readonly label: string }> = [
  { id: "pattern-horizon", label: MOBILE_COPY.backgroundPatternHorizon },
  { id: "pattern-mesh", label: MOBILE_COPY.backgroundPatternMesh },
  { id: "pattern-topo", label: MOBILE_COPY.backgroundPatternTopo },
  { id: "pattern-waves", label: MOBILE_COPY.backgroundPatternWaves },
  { id: "pattern-grid", label: MOBILE_COPY.backgroundPatternGrid },
  { id: "pattern-dots", label: MOBILE_COPY.backgroundPatternDots },
  { id: "pattern-weave", label: MOBILE_COPY.backgroundPatternWeave },
  { id: "soft-glow", label: MOBILE_COPY.backgroundPictureSoftGlow },
  { id: "soft-sunset", label: MOBILE_COPY.backgroundPictureSoftSunset },
  { id: "soft-graphite", label: MOBILE_COPY.backgroundPictureSoftGraphite },
  { id: "atmosphere", label: MOBILE_COPY.backgroundPictureAtmosphere },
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

const PREVIEW_SCHEME_OPTIONS: ReadonlyArray<{ readonly id: ThemeScheme; readonly label: string }> =
  [
    { id: "dark", label: MOBILE_COPY.themeDark },
    { id: "light", label: MOBILE_COPY.themeLight },
  ];

const SURPRISE_RECIPES: ReadonlyArray<{
  readonly name: string;
  readonly surfaceTone: CustomSurfaceToneId;
  readonly accent: CustomAccentId;
  readonly tintStrength: CustomTintStrength;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly picture: BuilderBackdrop;
  readonly effect: GroundEffect;
}> = [
  {
    name: "Carbon Horizon",
    surfaceTone: "carbon",
    accent: "mono",
    tintStrength: "subtle",
    surfaceStyle: "glass",
    picture: "pattern-horizon",
    effect: { kind: "ascii", cell: 8, levels: 4 },
  },
  {
    name: "Midnight Aurora",
    surfaceTone: "teal",
    accent: "mint",
    tintStrength: "rich",
    surfaceStyle: "glass",
    picture: "pattern-mesh",
    effect: { kind: "none", cell: 4, levels: 4 },
  },
  {
    name: "Velvet Halftone",
    surfaceTone: "plum",
    accent: "pink",
    tintStrength: "rich",
    surfaceStyle: "glass",
    picture: "pattern-waves",
    effect: { kind: "halftone", cell: 6, levels: 4 },
  },
  {
    name: "Tungsten Grid",
    surfaceTone: "titanium",
    accent: "stone",
    tintStrength: "balanced",
    surfaceStyle: "flat",
    picture: "pattern-grid",
    effect: { kind: "scanlines", cell: 4, levels: 4 },
  },
  {
    name: "Blueprint Cobalt",
    surfaceTone: "midnight",
    accent: "sky",
    tintStrength: "balanced",
    surfaceStyle: "glass",
    picture: "pattern-grid",
    effect: { kind: "none", cell: 4, levels: 4 },
  },
  {
    name: "Forest Topo",
    surfaceTone: "pine",
    accent: "emerald",
    tintStrength: "rich",
    surfaceStyle: "flat",
    picture: "pattern-topo",
    effect: { kind: "none", cell: 4, levels: 4 },
  },
  {
    name: "Espresso Ember",
    surfaceTone: "espresso",
    accent: "marigold",
    tintStrength: "balanced",
    surfaceStyle: "glass",
    picture: "pattern-dots",
    effect: { kind: "dither", cell: 4, levels: 4 },
  },
  {
    name: "CRT Garnet",
    surfaceTone: "crimson",
    accent: "coral",
    tintStrength: "rich",
    surfaceStyle: "flat",
    picture: "pattern-mesh",
    effect: { kind: "scanlines", cell: 4, levels: 4 },
  },
  {
    name: "OLED Violet",
    surfaceTone: "oled",
    accent: "violet",
    tintStrength: "balanced",
    surfaceStyle: "glass",
    picture: "pattern-topo",
    effect: { kind: "dither", cell: 4, levels: 5 },
  },
  {
    name: "Matcha Weave",
    surfaceTone: "sage",
    accent: "lime",
    tintStrength: "balanced",
    surfaceStyle: "glass",
    picture: "pattern-weave",
    effect: { kind: "none", cell: 4, levels: 4 },
  },
];

function suggestedThemeName(
  surfaceTone: CustomSurfaceToneId,
  accent: CustomAccentId,
  picture: BuilderBackdrop,
): string {
  const toneLabel = CUSTOM_SURFACE_TONES.find((t) => t.id === surfaceTone)?.label ?? "Custom";
  const accentLabel = CUSTOM_ACCENT_OPTIONS.find((a) => a.id === accent)?.label ?? "Theme";
  if (toneLabel === accentLabel) {
    const backdropLabel = BACKDROP_OPTIONS.find((b) => b.id === picture)?.label ?? "Theme";
    return `${toneLabel} ${backdropLabel}`;
  }
  return `${toneLabel} ${accentLabel}`;
}

function makeDraft(props: ThemeBuilderSheetProps): MobileCustomTheme {
  if (props.initial !== undefined) return props.initial;
  const picture: BuilderBackdrop =
    props.defaultPicture === "custom"
      ? "pattern-mesh"
      : props.defaultPicture === "plain"
        ? "pattern-mesh"
        : props.defaultPicture;
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: "",
    surfaceTone: "midnight",
    accent: "sky",
    tintStrength: "rich",
    surfaceStyle: props.defaultSurfaceStyle,
    picture,
    effect: props.defaultEffect,
  };
}

function MiniDial(props: {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly onChange: (value: number) => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const min = props.min ?? EFFECT_MIN;
  const lessDisabled = props.value <= min;
  const moreDisabled = props.value >= EFFECT_MAX;
  return (
    <View
      style={[
        dialStyles.row,
        { borderColor: colors.hairline, backgroundColor: colors.surfaceSolid },
      ]}
      testID={props.testID}
    >
      <Text style={[dialStyles.label, { color: colors.textPrimary }]}>{props.label}</Text>
      <View style={dialStyles.controls}>
        <Pressable
          accessibilityLabel={`${MOBILE_COPY.backgroundDialLess} ${props.label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={lessDisabled}
          hitSlop={6}
          onPress={() => props.onChange(Math.max(min, props.value - 1))}
          style={({ pressed }) => [
            dialStyles.btn,
            {
              borderColor: colors.hairline,
              backgroundColor: pressed ? colors.controlPressed : colors.control,
              opacity: lessDisabled ? 0.35 : 1,
            },
          ]}
          testID={`${props.testID}-less`}
        >
          <Text style={[dialStyles.btnText, { color: colors.textPrimary }]}>−</Text>
        </Pressable>
        <Text
          style={[dialStyles.value, { color: colors.textStrong }]}
          testID={`${props.testID}-value`}
        >
          {props.value}
        </Text>
        <Pressable
          accessibilityLabel={`${MOBILE_COPY.backgroundDialMore} ${props.label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={moreDisabled}
          hitSlop={6}
          onPress={() => props.onChange(Math.min(EFFECT_MAX, props.value + 1))}
          style={({ pressed }) => [
            dialStyles.btn,
            {
              borderColor: colors.hairline,
              backgroundColor: pressed ? colors.controlPressed : colors.control,
              opacity: moreDisabled ? 0.35 : 1,
            },
          ]}
          testID={`${props.testID}-more`}
        >
          <Text style={[dialStyles.btnText, { color: colors.textPrimary }]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const dialStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: {
    fontSize: typography.detail.fontSize,
    fontWeight: "500",
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  btn: {
    width: 38,
    height: 30,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: {
    fontSize: typography.title.fontSize,
    fontWeight: "400",
  },
  value: {
    minWidth: 26,
    textAlign: "center",
    fontSize: typography.detail.fontSize,
    fontWeight: "600",
  },
});

/** Interactive Theme Studio modal for crafting, previewing, and saving custom themes. */
export function ThemeBuilderSheet(props: ThemeBuilderSheetProps) {
  const { colors, increasedContrast, scheme } = useTheme();
  const [draft, setDraft] = useState<MobileCustomTheme>(() => makeDraft(props));
  const [previewScheme, setPreviewScheme] = useState<ThemeScheme>(scheme);
  const [surpriseIndex, setSurpriseIndex] = useState(0);

  useEffect(() => {
    if (!props.visible) return;
    setDraft(makeDraft(props));
    setPreviewScheme(scheme);
  }, [
    props.visible,
    props.initial,
    props.defaultSurfaceStyle,
    props.defaultPicture,
    props.defaultEffect,
    scheme,
  ]);

  const previewColors = useMemo(
    () =>
      colorsForScheme(previewScheme, draft.accent === "mono" ? "mono" : "colour", undefined, {
        customTheme: draft,
        increasedContrast,
        surfaceStyle: draft.surfaceStyle,
      }),
    [draft, increasedContrast, previewScheme],
  );

  const backdropLabel =
    BACKDROP_OPTIONS.find((option) => option.id === draft.picture)?.label ??
    MOBILE_COPY.backgroundPicturePlain;
  const effectLabel =
    EFFECT_OPTIONS.find((option) => option.id === draft.effect.kind)?.label ??
    MOBILE_COPY.backgroundEffectNone;
  const activeAccentLabel =
    CUSTOM_ACCENT_OPTIONS.find((option) => option.id === draft.accent)?.label ?? "";

  const styles = useMemo(
    () =>
      StyleSheet.create({
        scroll: { flex: 1 },
        content: {
          paddingHorizontal: space.md,
          paddingBottom: space.xl,
          gap: space.md,
        },
        previewFrame: {
          height: 150,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: previewColors.hairlineStrong,
          overflow: "hidden",
          backgroundColor: previewColors.canvas,
        },
        previewBody: {
          flex: 1,
          flexDirection: "row",
        },
        previewSidebar: {
          width: "32%",
          backgroundColor:
            draft.picture === "plain" ? previewColors.sidebar : previewColors.sidebarVeil,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: previewColors.hairline,
          padding: 10,
          justifyContent: "space-between",
        },
        previewBrand: {
          color: previewColors.textStrong,
          fontSize: typography.detail.fontSize,
          fontWeight: "700",
        },
        previewRows: {
          gap: 6,
        },
        previewRow: {
          height: 8,
          borderRadius: radii.pill,
          backgroundColor: withAlpha(previewColors.textPrimary, 0.25),
        },
        previewRowActive: {
          height: 10,
          borderRadius: radii.xs,
          backgroundColor: withAlpha(previewColors.accent, 0.28),
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: withAlpha(previewColors.accent, 0.5),
        },
        previewStage: {
          flex: 1,
          backgroundColor:
            draft.picture === "plain" ? previewColors.canvas : previewColors.stageVeil,
          padding: 10,
          justifyContent: "space-between",
        },
        previewHeaderRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        },
        previewTitle: {
          color: previewColors.textStrong,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          flex: 1,
        },
        previewBadge: {
          paddingHorizontal: 7,
          paddingVertical: 2,
          borderRadius: radii.pill,
          backgroundColor: previewColors.accent,
        },
        previewBadgeText: {
          color: previewColors.accentForeground,
          fontSize: typography.micro.fontSize,
          fontWeight: "700",
        },
        previewCard: {
          padding: 8,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: previewColors.hairline,
          backgroundColor:
            draft.surfaceStyle === "flat"
              ? previewColors.surfaceElevatedSolid
              : previewColors.surface,
          gap: 4,
        },
        previewCardText: {
          color: previewColors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        previewCardMeta: {
          color: previewColors.textSecondary,
          fontSize: typography.micro.fontSize,
        },
        previewFootRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
        },
        previewControlsRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
        },
        previewModeWrap: {
          flex: 1,
        },
        shuffleBtn: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 12,
          minHeight: 36,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.control,
        },
        shuffleText: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
        },
        section: {
          gap: space.sm,
        },
        sectionHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        },
        sectionLabel: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
          textTransform: "uppercase",
          letterSpacing: 0.6,
        },
        sectionValue: {
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
        },
        nameInput: {
          minHeight: 44,
          paddingHorizontal: space.md,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surfaceSolid,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        toneGrid: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
        },
        toneChip: {
          alignItems: "center",
          gap: 5,
          width: 68,
          paddingVertical: 6,
          paddingHorizontal: 4,
          borderRadius: radii.sm,
          borderWidth: 1.5,
        },
        previewPatternRingOuter: {
          position: "absolute",
          right: -24,
          top: -28,
          width: 164,
          height: 164,
          borderRadius: radii.pill,
          borderWidth: 2,
          borderColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.32 : 0.24),
        },
        previewPatternRingInner: {
          position: "absolute",
          right: 12,
          top: 8,
          width: 92,
          height: 92,
          borderRadius: radii.pill,
          borderWidth: 1.5,
          borderColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.48 : 0.34),
        },
        previewGridLineV: {
          position: "absolute",
          top: 0,
          bottom: 0,
          width: 1,
          backgroundColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.24 : 0.18),
        },
        previewGridLineH: {
          position: "absolute",
          left: 0,
          right: 0,
          height: 1,
          backgroundColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.24 : 0.18),
        },
        previewHorizonArc: {
          position: "absolute",
          left: -40,
          right: -40,
          bottom: -116,
          height: 168,
          borderRadius: radii.pill,
          borderWidth: 2,
          borderColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.62 : 0.45),
        },
        previewHorizonOrbit: {
          position: "absolute",
          left: -58,
          right: -58,
          bottom: -98,
          height: 168,
          borderRadius: radii.pill,
          borderWidth: 1,
          borderColor: withAlpha(previewColors.accent, previewScheme === "dark" ? 0.26 : 0.2),
        },
        toneSwatch: {
          width: 30,
          height: 30,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          alignItems: "center",
          justifyContent: "center",
        },
        toneLabel: {
          fontSize: typography.micro.fontSize,
          textAlign: "center",
        },
        accentWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 10,
        },
        accentDotRing: {
          width: 36,
          height: 36,
          borderRadius: radii.pill,
          borderWidth: 2,
          padding: 3,
          alignItems: "center",
          justifyContent: "center",
        },
        accentDot: {
          width: 26,
          height: 26,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
        },
        chipWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.sm,
        },
        pillChip: {
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
        },
        pillChipText: {
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        dials: {
          gap: space.sm,
        },
        actions: {
          gap: space.sm,
          paddingTop: space.xs,
        },
        saveBtn: {
          minHeight: 48,
          borderRadius: radii.md,
          backgroundColor: colors.accent,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: space.sm,
        },
        saveText: {
          color: colors.accentForeground,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
        },
        deleteBtn: {
          minHeight: 44,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: withAlpha(colors.danger, 0.4),
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: space.sm,
        },
        deleteText: {
          color: colors.danger,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
        pressed: { opacity: 0.72 },
      }),
    [colors, draft.picture, draft.surfaceStyle, previewColors],
  );

  const handleSurprise = () => {
    const recipe = SURPRISE_RECIPES[surpriseIndex % SURPRISE_RECIPES.length];
    if (recipe === undefined) return;
    setSurpriseIndex((index) => index + 1);
    setDraft((current) => ({
      ...current,
      name: recipe.name,
      surfaceTone: recipe.surfaceTone,
      accent: recipe.accent,
      tintStrength: recipe.tintStrength,
      surfaceStyle: recipe.surfaceStyle,
      picture: recipe.picture,
      effect: recipe.effect,
    }));
  };

  const handleSave = () => {
    const trimmed = draft.name.trim();
    const finalName =
      trimmed.length > 0
        ? trimmed
        : suggestedThemeName(draft.surfaceTone, draft.accent, draft.picture);
    props.onSave({ ...draft, name: finalName });
  };

  const previewTitle =
    draft.name.trim().length > 0
      ? draft.name.trim()
      : suggestedThemeName(draft.surfaceTone, draft.accent, draft.picture);

  const previewMeta = [
    draft.surfaceStyle === "glass" ? MOBILE_COPY.surfaceGlass : MOBILE_COPY.surfaceFlat,
    backdropLabel,
    draft.effect.kind === "none" ? undefined : effectLabel,
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-theme-builder-sheet"
      title={
        props.initial === undefined
          ? MOBILE_COPY.themeBuilderSheetCreateTitle
          : MOBILE_COPY.themeBuilderSheetEditTitle
      }
      visible={props.visible}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <View style={styles.previewFrame} testID="mobile-theme-builder-preview">
          {draft.picture !== "plain" ? (
            <LinearGradient
              colors={
                draft.picture === "pattern-waves"
                  ? [
                      withAlpha(previewColors.accent, previewScheme === "dark" ? 0.56 : 0.32),
                      previewColors.canvas,
                      withAlpha(previewColors.accent, previewScheme === "dark" ? 0.46 : 0.26),
                      previewColors.canvas,
                    ]
                  : [
                      withAlpha(previewColors.accent, previewScheme === "dark" ? 0.52 : 0.28),
                      previewColors.canvas,
                      withAlpha(previewColors.accent, previewScheme === "dark" ? 0.34 : 0.18),
                    ]
              }
              end={{ x: 0.92, y: 0.92 }}
              start={{ x: 0.08, y: 0.08 }}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          {draft.picture === "pattern-horizon" ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={styles.previewHorizonArc} />
              <View style={styles.previewHorizonOrbit} />
            </View>
          ) : null}
          {draft.picture === "pattern-topo" ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={styles.previewPatternRingOuter} />
              <View style={styles.previewPatternRingInner} />
            </View>
          ) : null}
          {draft.picture === "pattern-grid" ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={[styles.previewGridLineV, { left: "25%" }]} />
              <View style={[styles.previewGridLineV, { left: "50%" }]} />
              <View style={[styles.previewGridLineV, { left: "75%" }]} />
              <View style={[styles.previewGridLineH, { top: "33%" }]} />
              <View style={[styles.previewGridLineH, { top: "66%" }]} />
            </View>
          ) : null}
          <View style={styles.previewBody}>
            <View style={styles.previewSidebar}>
              <Text numberOfLines={1} style={styles.previewBrand}>
                Octant
              </Text>
              <View style={styles.previewRows}>
                <View style={styles.previewRowActive} />
                <View style={styles.previewRow} />
                <View style={styles.previewRow} />
              </View>
            </View>
            <View style={styles.previewStage}>
              <View style={styles.previewHeaderRow}>
                <Text numberOfLines={1} style={styles.previewTitle}>
                  {previewTitle}
                </Text>
                <View style={styles.previewBadge}>
                  <Text style={styles.previewBadgeText}>AA ✓</Text>
                </View>
              </View>
              <View style={styles.previewCard}>
                <Text numberOfLines={1} style={styles.previewCardText}>
                  {previewMeta}
                </Text>
                <Text numberOfLines={1} style={styles.previewCardMeta}>
                  {previewScheme === "dark" ? MOBILE_COPY.themeDark : MOBILE_COPY.themeLight} ·{" "}
                  {activeAccentLabel}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.previewControlsRow}>
          <View style={styles.previewModeWrap}>
            <SegmentedControl
              onSelect={setPreviewScheme}
              optionTestID={(id) => `mobile-theme-builder-preview-${id}`}
              options={PREVIEW_SCHEME_OPTIONS}
              selected={previewScheme}
              testID="mobile-theme-builder-preview-mode"
            />
          </View>
          <Pressable
            accessibilityLabel={MOBILE_COPY.themeBuilderShuffle}
            accessibilityRole="button"
            onPress={handleSurprise}
            style={({ pressed }) => [styles.shuffleBtn, pressed ? styles.pressed : null]}
            testID="mobile-theme-builder-shuffle"
          >
            <Icon color={colors.accent} name="shuffle-outline" size={16} />
            <Text style={styles.shuffleText}>{MOBILE_COPY.themeBuilderShuffle}</Text>
          </Pressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderNameLabel}</Text>
          <TextInput
            accessibilityLabel={MOBILE_COPY.themeBuilderNameLabel}
            maxLength={32}
            onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
            placeholder={MOBILE_COPY.themeBuilderNamePlaceholder}
            placeholderTextColor={colors.textTertiary}
            returnKeyType="done"
            style={styles.nameInput}
            testID="mobile-theme-builder-name"
            value={draft.name}
          />
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderSurfaceLabel}</Text>
            <Text style={styles.sectionValue}>
              {CUSTOM_SURFACE_TONES.find((t) => t.id === draft.surfaceTone)?.label}
            </Text>
          </View>
          <View style={styles.toneGrid} testID="mobile-theme-builder-surface-tones">
            {CUSTOM_SURFACE_TONES.map((tone) => {
              const selected = draft.surfaceTone === tone.id;
              const fill = previewScheme === "dark" ? tone.swatchDark : tone.swatchLight;
              return (
                <Pressable
                  accessibilityLabel={`${tone.label} base color`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={tone.id}
                  onPress={() => setDraft((current) => ({ ...current, surfaceTone: tone.id }))}
                  style={({ pressed }) => [
                    styles.toneChip,
                    {
                      borderColor: selected ? colors.accent : colors.hairline,
                      backgroundColor: selected
                        ? withAlpha(colors.accent, 0.12)
                        : colors.surfaceSolid,
                    },
                    pressed ? styles.pressed : null,
                  ]}
                  testID={`mobile-theme-builder-tone-${tone.id}`}
                >
                  <View
                    style={[
                      styles.toneSwatch,
                      { backgroundColor: fill, borderColor: colors.hairlineStrong },
                    ]}
                  >
                    {selected ? (
                      <Icon
                        color={previewScheme === "dark" ? colors.textStrong : colors.ink}
                        name="checkmark"
                        size={14}
                      />
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.toneLabel,
                      {
                        color: selected ? colors.textStrong : colors.textSecondary,
                        fontWeight: selected ? "600" : "400",
                      },
                    ]}
                  >
                    {tone.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderAccentLabel}</Text>
            <Text style={styles.sectionValue}>{activeAccentLabel}</Text>
          </View>
          <View style={styles.accentWrap} testID="mobile-theme-builder-accents">
            {CUSTOM_ACCENT_OPTIONS.map((option) => {
              const selected = draft.accent === option.id;
              const dotColor = previewScheme === "dark" ? option.dotDark : option.dotLight;
              return (
                <Pressable
                  accessibilityLabel={`${option.label} accent color`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={option.id}
                  onPress={() => setDraft((current) => ({ ...current, accent: option.id }))}
                  style={({ pressed }) => [
                    styles.accentDotRing,
                    { borderColor: selected ? colors.textStrong : "transparent" },
                    pressed ? styles.pressed : null,
                  ]}
                  testID={`mobile-theme-builder-accent-${option.id}`}
                >
                  <View style={[styles.accentDot, { backgroundColor: dotColor }]}>
                    {selected ? (
                      <Icon color={previewColors.accentForeground} name="checkmark" size={14} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderTintLabel}</Text>
          <SegmentedControl
            onSelect={(tintStrength) => setDraft((current) => ({ ...current, tintStrength }))}
            optionTestID={(id) => `mobile-theme-builder-tint-${id}`}
            options={TINT_OPTIONS}
            selected={draft.tintStrength}
            testID="mobile-theme-builder-tint-row"
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{MOBILE_COPY.surfaceSectionTitle}</Text>
          <SegmentedControl
            onSelect={(surfaceStyle) => setDraft((current) => ({ ...current, surfaceStyle }))}
            optionTestID={(id) => `mobile-theme-builder-surface-${id}`}
            options={SURFACE_OPTIONS}
            selected={draft.surfaceStyle}
            testID="mobile-theme-builder-surface-row"
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderPatternLabel}</Text>
          <View style={styles.chipWrap} testID="mobile-theme-builder-patterns">
            {BACKDROP_OPTIONS.map((option) => {
              const selected = draft.picture === option.id;
              return (
                <Pressable
                  accessibilityLabel={option.label}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={option.id}
                  onPress={() => setDraft((current) => ({ ...current, picture: option.id }))}
                  style={({ pressed }) => [
                    styles.pillChip,
                    {
                      borderColor: selected ? colors.accent : colors.hairline,
                      backgroundColor: selected ? colors.accent : colors.control,
                    },
                    pressed ? styles.pressed : null,
                  ]}
                  testID={`mobile-theme-builder-pattern-${option.id}`}
                >
                  <Text
                    style={[
                      styles.pillChipText,
                      { color: selected ? colors.accentForeground : colors.textPrimary },
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{MOBILE_COPY.themeBuilderEffectLabel}</Text>
          <View style={styles.chipWrap} testID="mobile-theme-builder-effects">
            {EFFECT_OPTIONS.map((option) => {
              const selected = draft.effect.kind === option.id;
              return (
                <Pressable
                  accessibilityLabel={option.label}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={option.id}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      effect: {
                        ...current.effect,
                        kind: option.id,
                        cell:
                          option.id === "ascii" && current.effect.cell < ASCII_MIN_CELL
                            ? ASCII_DEFAULT_CELL
                            : current.effect.cell,
                      },
                    }))
                  }
                  style={({ pressed }) => [
                    styles.pillChip,
                    {
                      borderColor: selected ? colors.accent : colors.hairline,
                      backgroundColor: selected ? colors.accent : colors.control,
                    },
                    pressed ? styles.pressed : null,
                  ]}
                  testID={`mobile-theme-builder-effect-${option.id}`}
                >
                  <Text
                    style={[
                      styles.pillChipText,
                      { color: selected ? colors.accentForeground : colors.textPrimary },
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {draft.effect.kind !== "none" ? (
            <View style={styles.dials}>
              <MiniDial
                label={MOBILE_COPY.backgroundPixelSize}
                {...(draft.effect.kind === "ascii" ? { min: ASCII_MIN_CELL } : {})}
                onChange={(cell) =>
                  setDraft((current) => ({ ...current, effect: { ...current.effect, cell } }))
                }
                testID="mobile-theme-builder-dial-cell"
                value={draft.effect.cell}
              />
              {draft.effect.kind === "dither" ? (
                <MiniDial
                  label={MOBILE_COPY.backgroundColours}
                  onChange={(levels) =>
                    setDraft((current) => ({
                      ...current,
                      effect: { ...current.effect, levels },
                    }))
                  }
                  testID="mobile-theme-builder-dial-levels"
                  value={draft.effect.levels}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityLabel={MOBILE_COPY.themeBuilderSave}
            accessibilityRole="button"
            onPress={handleSave}
            style={({ pressed }) => [styles.saveBtn, pressed ? styles.pressed : null]}
            testID="mobile-theme-builder-save"
          >
            <Icon color={colors.accentForeground} name="checkmark" size={18} />
            <Text style={styles.saveText}>{MOBILE_COPY.themeBuilderSave}</Text>
          </Pressable>
          {props.initial !== undefined && props.onDelete !== undefined ? (
            <Pressable
              accessibilityLabel={MOBILE_COPY.themeBuilderDelete}
              accessibilityRole="button"
              onPress={() => {
                if (props.initial !== undefined) props.onDelete?.(props.initial.id);
              }}
              style={({ pressed }) => [styles.deleteBtn, pressed ? styles.pressed : null]}
              testID="mobile-theme-builder-delete"
            >
              <Icon color={colors.danger} name="trash-outline" size={16} />
              <Text style={styles.deleteText}>{MOBILE_COPY.themeBuilderDelete}</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
