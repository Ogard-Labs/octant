import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  isGroundLandscape,
  radii,
  space,
  typography,
  useTheme,
  type CustomTintStrength,
  type MobileCustomTheme,
  type ThemeScheme,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";
import { askFirst } from "../ui/askFirst";
import { BottomSheet } from "../ui/BottomSheet";
import { fieldPaint } from "../ui/fieldPaint";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text, TextInput } from "../ui/Text";
import { BackgroundTiles } from "./BackgroundTiles";
import {
  customThemeGrounds,
  sameTheme,
  suggestedThemeName,
  surpriseTheme,
} from "./customThemeDraft";
import { DotControls } from "./DotControls";
import { EffectControls } from "./EffectControls";
import { SURFACE_OPTIONS } from "./lookOptions";
import { ThemePreview } from "./ThemePreview";
import { TileGrid } from "./TileGrid";

export interface ThemeBuilderSheetProps {
  readonly visible: boolean;
  /**
   * What the editor opens on. Only its first value counts: give the sheet a
   * new `key` each time it opens, and nothing outside it, such as the phone
   * turning dark at sunset, can take away what the person has chosen.
   */
  readonly start: MobileCustomTheme;
  /** What had been changed when the page was last drawn, in another layout. */
  readonly draft?: MobileCustomTheme | undefined;
  readonly onChange?: ((draft: MobileCustomTheme) => void) | undefined;
  /** Set for a theme already saved, which can be deleted. */
  readonly onDelete?: ((themeId: string) => void) | undefined;
  readonly onClose: () => void;
  readonly onSave: (theme: MobileCustomTheme) => void;
}

const TINT_OPTIONS: ReadonlyArray<{ readonly id: CustomTintStrength; readonly label: string }> = [
  { id: "subtle", label: MOBILE_COPY.themeBuilderTintSubtle },
  { id: "balanced", label: MOBILE_COPY.themeBuilderTintBalanced },
  { id: "rich", label: MOBILE_COPY.themeBuilderTintRich },
];

const PREVIEW_SCHEME_OPTIONS: ReadonlyArray<{ readonly id: ThemeScheme; readonly label: string }> =
  [
    { id: "light", label: MOBILE_COPY.themeLight },
    { id: "dark", label: MOBILE_COPY.themeDark },
  ];

/** Below this height the preview would leave the choices no room, so it scrolls with them. */
const PINNED_PREVIEW_MIN_HEIGHT = 620;
const NAME_MAX = 32;

/** Where a person makes a theme of their own, with the result in sight all the way. */
export function ThemeBuilderSheet(props: ThemeBuilderSheetProps) {
  const { colors, increasedContrast, reduceTransparency, scheme } = useTheme("sheet");
  const { height } = useWindowDimensions();
  const [start] = useState(props.start);
  const [draft, setDraft] = useState(props.draft ?? props.start);
  const [previewScheme, setPreviewScheme] = useState<ThemeScheme>(scheme);
  const [previewWide, setPreviewWide] = useState(false);
  const { onChange } = props;
  useEffect(() => onChange?.(draft), [draft, onChange]);
  const change = (part: Partial<MobileCustomTheme>) =>
    setDraft((current) => ({ ...current, ...part }));
  // All but its name, which is typed a letter at a time and colours nothing.
  const { accent, effect, id, picture, surfaceStyle, surfaceTone, tintStrength } = draft;
  const grounds = useMemo(
    () =>
      customThemeGrounds(
        { accent, effect, id, name: "", picture, surfaceStyle, surfaceTone, tintStrength },
        previewScheme,
        { increasedContrast, reduceTransparency },
      ),
    [
      accent,
      effect,
      id,
      increasedContrast,
      picture,
      previewScheme,
      reduceTransparency,
      surfaceStyle,
      surfaceTone,
      tintStrength,
    ],
  );
  const preview = grounds.colors;
  const pinned = height >= PINNED_PREVIEW_MIN_HEIGHT;
  const name = draft.name.trim() || suggestedThemeName(draft);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: { flex: 1 },
        top: { paddingHorizontal: space.md, paddingBottom: space.md, gap: 12 },
        controls: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
        previewSize: {
          minHeight: 44,
          flexDirection: "row",
          gap: space.xs,
          paddingHorizontal: space.sm,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.sm,
          backgroundColor: colors.control,
        },
        mode: { flexGrow: 1, flexBasis: 116 },
        surprise: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: space.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        surpriseText: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        scroll: { flex: 1 },
        content: { paddingTop: space.sm, paddingBottom: space.lg },
        name: {
          ...fieldPaint(colors),
          minHeight: 44,
          marginHorizontal: space.md,
          paddingHorizontal: space.sm,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        inset: { padding: 12 },
        segment: { padding: 10 },
        tone: {
          minHeight: 64,
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          paddingVertical: space.sm,
          paddingHorizontal: 4,
          borderRadius: radii.sm,
          borderWidth: 1.5,
        },
        toneDot: {
          flexDirection: "row",
          overflow: "hidden",
          width: 30,
          height: 30,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          alignItems: "center",
          justifyContent: "center",
        },
        half: { height: "100%", flex: 1 },
        selectedTone: {
          position: "absolute",
          width: 18,
          height: 18,
          borderRadius: radii.pill,
          backgroundColor: colors.accent,
          alignItems: "center",
          justifyContent: "center",
        },
        toneLabel: {
          fontSize: typography.meta.fontSize,
          lineHeight: typography.meta.lineHeight,
          textAlign: "center",
        },
        accents: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
        accentRing: {
          width: 44,
          height: 44,
          borderRadius: radii.pill,
          borderWidth: 2,
          alignItems: "center",
          justifyContent: "center",
        },
        accentDot: {
          width: 32,
          height: 32,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
        },
        foot: {
          paddingHorizontal: space.md,
          paddingTop: 12,
          // The sheet itself ends above the home indicator.
          paddingBottom: 12,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.edge,
        },
        save: {
          minHeight: 50,
          paddingVertical: space.sm,
          borderRadius: radii.md,
          backgroundColor: colors.proceedFill,
          alignItems: "center",
          justifyContent: "center",
        },
        saveText: {
          color: colors.proceedLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
        },
        pressed: { opacity: 0.72 },
      }),
    [colors],
  );

  const top = (
    <View style={styles.top}>
      <ThemePreview
        effect={draft.effect}
        grounds={grounds}
        picture={increasedContrast ? "plain" : draft.picture}
        reduceTransparency={reduceTransparency}
        scheme={previewScheme}
        testID="mobile-theme-builder-preview"
        title={name}
        wide={previewWide}
      />
      <View style={styles.controls}>
        <View style={styles.mode}>
          <SegmentedControl
            onSelect={setPreviewScheme}
            optionTestID={(id) => `mobile-theme-builder-preview-${id}`}
            options={PREVIEW_SCHEME_OPTIONS}
            selected={previewScheme}
            testID="mobile-theme-builder-preview-mode"
          />
        </View>
        <Pressable
          accessibilityLabel={previewWide ? t("Show phone preview") : t("Show wide preview")}
          accessibilityRole="button"
          onPress={() => setPreviewWide((wide) => !wide)}
          style={({ pressed }) => [styles.previewSize, pressed ? styles.pressed : null]}
          testID="mobile-theme-builder-preview-size"
        >
          <Icon
            color={colors.textPrimary}
            name={previewWide ? "phone-portrait-outline" : "desktop-outline"}
            size={16}
          />
          <Text maxFontSizeMultiplier={1.4} style={styles.surpriseText}>
            {previewWide ? t("Phone") : t("Wide")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityHint={MOBILE_COPY.themeBuilderShuffleHint}
          accessibilityLabel={MOBILE_COPY.themeBuilderShuffle}
          accessibilityRole="button"
          onPress={() => setDraft((current) => surpriseTheme(current))}
          style={({ pressed }) => [styles.surprise, pressed ? styles.pressed : null]}
          testID="mobile-theme-builder-shuffle"
        >
          <Icon color={colors.accent} name="shuffle-outline" size={16} />
          <Text maxFontSizeMultiplier={1.4} style={styles.surpriseText}>
            {MOBILE_COPY.themeBuilderShuffle}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const { onDelete } = props;
  const askToDelete = () =>
    askFirst({
      title: MOBILE_COPY.themeDeleteAsk(start.name),
      body: MOBILE_COPY.themeDeleteAskBody,
      cancel: MOBILE_COPY.themeDeleteCancel,
      confirm: MOBILE_COPY.themeBuilderDelete,
      onConfirm: () => onDelete?.(start.id),
    });

  return (
    <BottomSheet
      onClose={props.onClose}
      {...(sameTheme(draft, start)
        ? {}
        : {
            onCloseRequest: (close: () => void, stay: () => void) =>
              askFirst({
                title: MOBILE_COPY.themeDiscardAsk,
                cancel: MOBILE_COPY.themeDiscardCancel,
                confirm: MOBILE_COPY.themeDiscardConfirm,
                onConfirm: close,
                onCancel: stay,
              }),
          })}
      size="full"
      testID="mobile-theme-builder-sheet"
      title={
        onDelete === undefined
          ? MOBILE_COPY.themeBuilderSheetCreateTitle
          : MOBILE_COPY.themeBuilderSheetEditTitle
      }
      visible={props.visible}
    >
      <View style={styles.page}>
        {pinned ? top : null}
        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          style={styles.scroll}
        >
          {pinned ? null : top}
          <ListSection title={MOBILE_COPY.themeBuilderNameLabel}>
            <TextInput
              accessibilityLabel={MOBILE_COPY.themeBuilderNameLabel}
              maxLength={NAME_MAX}
              onChangeText={(text) => change({ name: text })}
              placeholder={suggestedThemeName(draft)}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="done"
              style={styles.name}
              testID="mobile-theme-builder-name"
              value={draft.name}
            />
          </ListSection>

          <ListSection title={MOBILE_COPY.themeBuilderSurfaceLabel}>
            <View style={styles.inset}>
              <TileGrid
                accessibilityLabel={MOBILE_COPY.themeBuilderSurfaceLabel}
                least={70}
                testID="mobile-theme-builder-surface-tones"
              >
                {(width) =>
                  CUSTOM_SURFACE_TONES.map((tone) => {
                    const selected = draft.surfaceTone === tone.id;
                    return (
                      <Pressable
                        accessibilityLabel={tone.label}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        key={tone.id}
                        onPress={() => change({ surfaceTone: tone.id })}
                        style={({ pressed }) => [
                          styles.tone,
                          {
                            width,
                            backgroundColor: colors.control,
                            borderColor: selected ? colors.accent : colors.edge,
                          },
                          pressed ? styles.pressed : null,
                        ]}
                        testID={`mobile-theme-builder-tone-${tone.id}`}
                      >
                        <View style={styles.toneDot}>
                          <View style={[styles.half, { backgroundColor: tone.swatchLight }]} />
                          <View style={[styles.half, { backgroundColor: tone.swatchDark }]} />
                          {selected ? (
                            <View style={styles.selectedTone}>
                              <Icon color={colors.accentForeground} name="checkmark" size={13} />
                            </View>
                          ) : null}
                        </View>
                        <Text
                          numberOfLines={2}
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
                  })
                }
              </TileGrid>
            </View>
          </ListSection>

          <ListSection title={MOBILE_COPY.themeBuilderTintLabel}>
            <View style={styles.segment}>
              <SegmentedControl
                onSelect={(tintStrength) => change({ tintStrength })}
                optionTestID={(id) => `mobile-theme-builder-tint-${id}`}
                options={TINT_OPTIONS}
                selected={draft.tintStrength}
                testID="mobile-theme-builder-tint-row"
              />
            </View>
          </ListSection>

          <ListSection
            footer={CUSTOM_ACCENT_OPTIONS.find((option) => option.id === draft.accent)?.label}
            title={MOBILE_COPY.themeBuilderAccentLabel}
          >
            <View style={styles.inset}>
              <View
                accessibilityLabel={MOBILE_COPY.themeBuilderAccentLabel}
                accessibilityRole="radiogroup"
                style={styles.accents}
                testID="mobile-theme-builder-accents"
              >
                {CUSTOM_ACCENT_OPTIONS.map((option) => {
                  const selected = draft.accent === option.id;
                  return (
                    <Pressable
                      accessibilityLabel={option.label}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      key={option.id}
                      onPress={() => change({ accent: option.id })}
                      style={({ pressed }) => [
                        styles.accentRing,
                        { borderColor: selected ? colors.textStrong : "transparent" },
                        pressed ? styles.pressed : null,
                      ]}
                      testID={`mobile-theme-builder-accent-${option.id}`}
                    >
                      <View
                        style={[
                          styles.accentDot,
                          {
                            backgroundColor:
                              previewScheme === "dark" ? option.dotDark : option.dotLight,
                          },
                        ]}
                      >
                        {selected ? (
                          <Icon color={preview.accentForeground} name="checkmark" size={15} />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </ListSection>

          <ListSection title={MOBILE_COPY.backgroundSectionTitle}>
            <View style={styles.inset}>
              <BackgroundTiles
                colors={preview}
                mono={draft.accent === "mono"}
                onSelect={(picture) => {
                  if (picture !== "custom") change({ picture });
                }}
                scheme={previewScheme}
                selected={draft.picture}
                testID="mobile-theme-builder-patterns"
                testIDPrefix="mobile-theme-builder-pattern-"
              />
            </View>
          </ListSection>

          {isGroundLandscape(draft.picture) ? (
            <ListSection title={MOBILE_COPY.backgroundDotsTitle}>
              <DotControls
                effect={draft.effect}
                onChange={(effect) => change({ effect })}
                testIDPrefix="mobile-theme-builder"
              />
            </ListSection>
          ) : draft.picture !== "plain" ? (
            <ListSection title={MOBILE_COPY.backgroundEffectTitle}>
              <EffectControls
                effect={draft.effect}
                onChange={(effect) => change({ effect })}
                testIDPrefix="mobile-theme-builder"
              />
            </ListSection>
          ) : null}

          <ListSection title={MOBILE_COPY.surfaceSectionTitle}>
            <View style={styles.segment}>
              <SegmentedControl
                onSelect={(surfaceStyle) => change({ surfaceStyle })}
                optionTestID={(id) => `mobile-theme-builder-surface-${id}`}
                options={SURFACE_OPTIONS}
                selected={draft.surfaceStyle}
                testID="mobile-theme-builder-surface-row"
              />
            </View>
          </ListSection>

          {onDelete === undefined ? null : (
            <ListSection>
              <ListRow
                accessory="none"
                label={MOBILE_COPY.themeBuilderDelete}
                labelTone={colors.danger}
                last
                onPress={askToDelete}
                testID="mobile-theme-builder-delete"
              />
            </ListSection>
          )}
        </ScrollView>
        <View style={styles.foot}>
          <Pressable
            accessibilityRole="button"
            onPress={() => props.onSave({ ...draft, name })}
            style={({ pressed }) => [styles.save, pressed ? styles.pressed : null]}
            testID="mobile-theme-builder-save"
          >
            <Text style={styles.saveText}>{MOBILE_COPY.themeBuilderSave}</Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
