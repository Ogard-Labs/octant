import { useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import * as ImagePicker from "expo-image-picker";
import { ASCII_DEFAULT_CELL, ASCII_MIN_CELL } from "@octant/domain/ascii-print";
import {
  colorsForScheme,
  EFFECT_MAX,
  EFFECT_MIN,
  MOBILE_THEME_PRESETS,
  radii,
  space,
  typography,
  useTheme,
  type AccentStylePreference,
  type ColorSchemePreference,
  type GroundEffect,
  type GroundPicture,
  type MobileThemePresetId,
  type SurfaceStylePreference,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ThemeSourceSection } from "./PairedTheme";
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

const PICTURE_OPTIONS: ReadonlyArray<{
  readonly id: GroundPicture;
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

/** Order puts Default and OLED true-black themes first, then Brass and tinted families. */
const FEATURED_PRESET_ORDER: ReadonlyArray<MobileThemePresetId> = [
  "system",
  "ink",
  "obsidian",
  "onyx",
  "octant",
  "harbor",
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
  readonly selected: MobileThemePresetId;
  readonly onSelect: (id: MobileThemePresetId) => void;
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

  return (
    <ScrollView
      accessibilityRole="radiogroup"
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="mobile-appearance-preset-row"
    >
      {ORDERED_MOBILE_PRESETS.map((preset) => {
        const id = preset.id as MobileThemePresetId;
        const selected = props.selected === id;
        const label = presetLabel(id, preset.displayName);
        const swatch = colorsForScheme(scheme, accentStyle, undefined, {
          presetId: id,
          increasedContrast,
        });
        return (
          <Pressable
            accessibilityLabel={`${label} theme, ${preset.description}`}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            key={id}
            onPress={() => props.onSelect(id)}
            style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
            testID={`mobile-appearance-preset-${id}`}
          >
            <View
              style={[
                styles.swatchFrame,
                { borderColor: selected ? colors.accent : "transparent" },
              ]}
            >
              <View style={[styles.preview, { borderColor: swatch.hairline }]}>
                <View
                  style={[
                    styles.previewSidebar,
                    { backgroundColor: swatch.sidebar, borderRightColor: swatch.hairline },
                  ]}
                >
                  <View
                    style={[styles.previewSidebarBar, { backgroundColor: swatch.textStrong }]}
                  />
                  <View
                    style={[
                      styles.previewSidebarBarShort,
                      { backgroundColor: swatch.textSecondary },
                    ]}
                  />
                </View>
                <View style={[styles.previewStage, { backgroundColor: swatch.canvas }]}>
                  <View
                    style={[
                      styles.previewCard,
                      {
                        backgroundColor: swatch.surfaceElevatedSolid,
                        borderColor: swatch.hairline,
                      },
                    ]}
                  >
                    <View style={[styles.previewLine, { backgroundColor: swatch.textPrimary }]} />
                  </View>
                  <View style={styles.previewFoot}>
                    <View style={[styles.previewAccentDot, { backgroundColor: swatch.accent }]} />
                    {selected ? (
                      <View
                        style={[styles.previewCheck, { backgroundColor: colors.accent }]}
                        testID={`mobile-appearance-preset-${id}-check`}
                      >
                        <Icon color={colors.accentForeground} name="checkmark" size={11} />
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </View>
            <Text numberOfLines={1} style={[styles.name, selected ? styles.nameSelected : null]}>
              {label}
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
  const writeTail = useRef(Promise.resolve());
  const inflightWrites = useRef(0);
  const picture = appearance.preferences.picture;
  const effect = appearance.preferences.effect;
  const custom = picture === "custom";
  const themePreference = appearance.preferences.colorSchemePreference;
  const surfaceStyle = appearance.preferences.surfaceStyle;
  const accentStyle = appearance.preferences.accentStyle;
  const themePresetId: MobileThemePresetId = appearance.preferences.themePresetId ?? "system";
  const activePreset = ORDERED_MOBILE_PRESETS.find((preset) => String(preset.id) === themePresetId);

  const surfaceFooter = increasedContrast
    ? MOBILE_COPY.surfaceIncreasedContrastHelp
    : reduceTransparency
      ? MOBILE_COPY.surfaceReduceTransparencyHelp
      : MOBILE_COPY.surfaceHelp;
  const presetFooter = increasedContrast
    ? MOBILE_COPY.themePresetIncreasedContrastHelp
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
              onSelect={(id) => void appearance.setThemePresetId(id)}
              selected={themePresetId}
            />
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
        <View style={styles.segmentRow}>
          <SegmentedControl
            onSelect={(kind) =>
              // A character needs room to read, so ASCII starts at a readable
              // cell rather than inheriting a 2 pt one, as on the desktop.
              void appearance.setEffect({
                ...effect,
                kind,
                cell:
                  kind === "ascii" && effect.cell < ASCII_MIN_CELL
                    ? ASCII_DEFAULT_CELL
                    : effect.cell,
              })
            }
            optionTestID={(id) => `mobile-appearance-effect-${id}`}
            options={EFFECT_OPTIONS}
            selected={effect.kind}
            testID="mobile-appearance-effect-row"
          />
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
    </View>
  );
}
