import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  colorsForScheme,
  MOBILE_PRESET_SIGNATURE_GROUND,
  space,
  typography,
  useTheme,
  type MobileCustomTheme,
  type MobileThemePresetId,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { MAX_CUSTOM_THEMES, type AppearancePreferences } from "./AppearanceStore";
import { customThemeColors } from "./customThemeDraft";
import { listedTheme, themeGroups } from "./lookOptions";
import { THEME_TILE_LEAST, ThemeTile } from "./ThemeTile";
import { TileGrid } from "./TileGrid";

/** Whether what shows is still the look the theme in use brought with it. */
function showsThemeAsSaved(
  prefs: AppearancePreferences,
  theme: MobileCustomTheme | undefined,
): boolean {
  const brought = theme ?? MOBILE_PRESET_SIGNATURE_GROUND[prefs.themePresetId ?? "system"];
  if (brought === undefined) return true;
  const { picture, effect } = brought;
  return (
    prefs.picture === picture &&
    prefs.effect.kind === effect.kind &&
    prefs.effect.cell === effect.cell &&
    prefs.effect.levels === effect.levels &&
    (theme === undefined || prefs.surfaceStyle === theme.surfaceStyle)
  );
}

/** The themes, the person's own first, then a few of each kind and all on request. */
export function ThemeSection(props: {
  readonly preferences: AppearancePreferences;
  readonly onSelectPreset: (id: MobileThemePresetId) => void;
  readonly onSelectCustom: (id: string) => void;
  readonly onCreate: () => void;
  readonly onEdit: (theme: MobileCustomTheme) => void;
}) {
  const { preferences } = props;
  const { accentStyle, backgroundActive, colors, increasedContrast, scheme } = useTheme();
  const [all, setAll] = useState(false);
  const made = preferences.customThemes ?? [];
  const active = made.find((theme) => theme.id === preferences.activeCustomThemeId);
  const presetId = preferences.themePresetId ?? "system";
  const selectedPreset = active === undefined ? presetId : undefined;
  const full = made.length >= MAX_CUSTOM_THEMES;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        groups: {
          padding: 12,
          gap: 12,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        group: { gap: space.sm },
        title: {
          color: backgroundActive ? colors.textSecondary : colors.textTertiary,
          fontSize: typography.caption.fontSize,
          lineHeight: typography.caption.lineHeight,
          fontWeight: "500",
        },
      }),
    [backgroundActive, colors],
  );
  const group = (
    id: string,
    title: string,
    tiles: (width: number) => ReadonlyArray<React.ReactNode>,
  ) => (
    <View key={id} style={styles.group}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <TileGrid
        accessibilityLabel={title}
        least={THEME_TILE_LEAST}
        testID={`mobile-appearance-theme-group-${id}`}
      >
        {tiles}
      </TileGrid>
    </View>
  );

  const name = active?.name ?? listedTheme(presetId)?.label ?? "";
  const about = increasedContrast
    ? MOBILE_COPY.themePresetIncreasedContrastHelp
    : !showsThemeAsSaved(preferences, active)
      ? MOBILE_COPY.themeChangedHelp(name)
      : active !== undefined
        ? MOBILE_COPY.themeOwnHelp(name)
        : listedTheme(presetId)?.description;

  return (
    <ListSection
      action={{
        label: all ? MOBILE_COPY.themeShowFewer : MOBILE_COPY.themeSeeAll,
        onPress: () => setAll((current) => !current),
        testID: "mobile-appearance-themes-all",
      }}
      footer={about}
      title={MOBILE_COPY.themePresetSectionTitle}
    >
      <View style={styles.groups} testID="mobile-appearance-preset-row">
        {made.length === 0
          ? null
          : group("yours", MOBILE_COPY.themeGroupYours, (width) =>
              made.map((theme) => (
                <ThemeTile
                  accessibilityLabel={MOBILE_COPY.themeOwnLabel(theme.name)}
                  background={increasedContrast ? "plain" : theme.picture}
                  key={theme.id}
                  label={theme.name}
                  onPress={() => props.onSelectCustom(theme.id)}
                  scheme={scheme}
                  selected={theme.id === active?.id}
                  swatch={customThemeColors(theme, scheme, increasedContrast)}
                  testID={`mobile-appearance-custom-theme-${theme.id}`}
                  width={width}
                />
              )),
            )}
        {themeGroups(all, selectedPreset).map(({ id: groupId, title, themes }) =>
          group(groupId, title, (width) =>
            themes.map((theme) => (
              <ThemeTile
                accessibilityLabel={MOBILE_COPY.themePresetLabel(theme.label, theme.description)}
                background={
                  increasedContrast
                    ? "plain"
                    : (MOBILE_PRESET_SIGNATURE_GROUND[theme.id]?.picture ?? "plain")
                }
                key={theme.id}
                label={theme.label}
                onPress={() => props.onSelectPreset(theme.id)}
                scheme={scheme}
                selected={theme.id === selectedPreset}
                swatch={colorsForScheme(scheme, accentStyle, undefined, {
                  presetId: theme.id,
                  increasedContrast,
                })}
                testID={`mobile-appearance-preset-${theme.id}`}
                width={width}
              />
            )),
          ),
        )}
      </View>
      {active === undefined ? null : (
        <ListRow
          accessory="chevron"
          label={MOBILE_COPY.themeBuilderEditRow(active.name)}
          onPress={() => props.onEdit(active)}
          testID="mobile-appearance-edit-theme"
        />
      )}
      <ListRow
        accessory="chevron"
        {...(full ? { detail: MOBILE_COPY.themeLimitReached(MAX_CUSTOM_THEMES) } : {})}
        disabled={full}
        label={MOBILE_COPY.themeBuilderCreateRow}
        last
        onPress={props.onCreate}
        testID="mobile-appearance-create-theme"
      />
    </ListSection>
  );
}
