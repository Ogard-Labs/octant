import { use, useCallback, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import {
  isGroundLandscape,
  space,
  typography,
  useTheme,
  type AccentStylePreference,
  type ColorSchemePreference,
  type MobileCustomTheme,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text } from "../ui/Text";
import { useAppearance } from "./AppearanceContext";
import { BackgroundTiles } from "./BackgroundTiles";
import { draftFromLook } from "./customThemeDraft";
import { DotControls } from "./DotControls";
import { EffectControls } from "./EffectControls";
import { SURFACE_OPTIONS } from "./lookOptions";
import { ThemeSourceSection } from "./PairedTheme";
import { ThemeBuilderSheet } from "./ThemeBuilderSheet";
import { ThemeEditorSlot, type ThemeEditor } from "./themeEditor";
import { TEXT_SIZE_COPY } from "./textSizeCopy";
import { ThemeSection } from "./ThemeSection";
import { persistWallpaperFile } from "./wallpaperFile";
import { t, tShared } from "../language/translate";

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

const ACCENT_OPTIONS: ReadonlyArray<{
  readonly id: AccentStylePreference;
  readonly label: string;
}> = [
  { id: "colour", label: MOBILE_COPY.accentColour },
  { id: "mono", label: MOBILE_COPY.accentMono },
];

async function readAsDataUri(uri: string): Promise<string> {
  if (uri.startsWith("data:")) return uri;
  const response = await fetch(uri);
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(t("Could not read image.")));
    };
    reader.onerror = () => reject(new Error(t("Could not read image.")));
    reader.readAsDataURL(blob);
  });
}

/**
 * `sample` is the demo, whose look is forgotten with it: a photo would stay
 * behind on the phone, and its computers have no palette to follow.
 */
export function AppearanceBackgroundPanel(props: {
  readonly sample?: boolean;
  readonly onOpenText?: (() => void) | undefined;
}) {
  const appearance = useAppearance();
  const { preferences } = appearance;
  const { accentStyle, colors, increasedContrast, reduceTransparency, scheme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const ownEditor = useRef<ThemeEditor | undefined>(undefined);
  const editor = use(ThemeEditorSlot) ?? ownEditor;
  const [editing, setEditing] = useState(() => editor.current);
  const [editorOpen, setEditorOpen] = useState(editing !== undefined);
  const writeTail = useRef(Promise.resolve());
  const inflightWrites = useRef(0);
  const { effect, picture, customImageUri } = preferences;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { marginTop: space.xs },
        segmentRow: { padding: 10 },
        tiles: {
          padding: 12,
          borderBottomWidth: customImageUri === undefined ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: colors.edge,
        },
        message: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          paddingHorizontal: space.xl,
          marginTop: -space.sm,
          marginBottom: space.md,
        },
      }),
    [colors, customImageUri],
  );

  const openEditor = (saved: MobileCustomTheme | undefined) => {
    const key = `custom-${Date.now().toString(36)}`;
    const start = saved ?? draftFromLook({ id: key, preferences, colors, scheme });
    editor.current = { key, start, draft: start, saved: saved !== undefined };
    setEditing(editor.current);
    setEditorOpen(true);
  };
  const closeEditor = () => {
    editor.current = undefined;
    setEditorOpen(false);
  };
  const keepDraft = useCallback(
    (draft: MobileCustomTheme) => {
      if (editor.current !== undefined) editor.current = { ...editor.current, draft };
    },
    [editor],
  );

  // Writes queue, so the last tap is the one that stays, and a failed one says so.
  const run = (action: () => Promise<void>, done?: string) => {
    inflightWrites.current += 1;
    setBusy(true);
    setMessage(undefined);
    writeTail.current = writeTail.current
      .then(action)
      .then(
        () => {
          if (done !== undefined) setMessage(done);
        },
        (cause: unknown) => {
          setMessage(cause instanceof Error ? cause.message : MOBILE_COPY.appearanceSaveFailed);
        },
      )
      .then(() => {
        inflightWrites.current -= 1;
        if (inflightWrites.current === 0) setBusy(false);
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
      <ListSection
        footer={MOBILE_COPY.themeSystemHelp}
        title={MOBILE_COPY.appearanceModeSectionTitle}
      >
        <View style={styles.segmentRow}>
          <SegmentedControl
            onSelect={(id) => run(() => appearance.setColorSchemePreference(id))}
            optionTestID={(id) => `mobile-appearance-theme-${id}`}
            options={THEME_OPTIONS}
            selected={preferences.colorSchemePreference}
            testID="mobile-appearance-theme-row"
          />
        </View>
      </ListSection>

      {props.onOpenText ? (
        <ListSection>
          <ListRow
            label={TEXT_SIZE_COPY.title}
            value={TEXT_SIZE_COPY.value(preferences.interfaceTextSize ?? 1)}
            accessory="chevron"
            onPress={props.onOpenText}
            last
            testID="mobile-appearance-text-size"
          />
        </ListSection>
      ) : null}

      {preferences.themeSource === undefined ? (
        <ThemeSection
          onCreate={() => openEditor(undefined)}
          onEdit={openEditor}
          onSelectCustom={(id) => run(() => appearance.selectCustomTheme(id))}
          onSelectPreset={(id) => run(() => appearance.setThemePresetId(id))}
          preferences={preferences}
        />
      ) : null}

      {props.sample === true ? null : <ThemeSourceSection />}

      {preferences.themeSource === undefined ? (
        <ListSection
          footer={
            increasedContrast ? MOBILE_COPY.accentIncreasedContrastHelp : MOBILE_COPY.accentHelp
          }
          title={MOBILE_COPY.accentSectionTitle}
        >
          <View style={styles.segmentRow}>
            <SegmentedControl
              onSelect={(id) => run(() => appearance.setAccentStyle(id))}
              optionTestID={(id) => `mobile-appearance-accent-${id}`}
              options={ACCENT_OPTIONS}
              selected={increasedContrast ? "mono" : preferences.accentStyle}
              testID="mobile-appearance-accent-row"
            />
          </View>
        </ListSection>
      ) : null}

      <ListSection
        footer={
          increasedContrast
            ? MOBILE_COPY.backgroundIncreasedContrastHelp
            : MOBILE_COPY.backgroundHelp
        }
        testID="mobile-appearance-picture-row"
        title={MOBILE_COPY.backgroundSectionTitle}
      >
        <View style={styles.tiles}>
          <BackgroundTiles
            colors={colors}
            mono={accentStyle === "mono"}
            onSelect={(id) => {
              if (id === "custom" && customImageUri === undefined) void pickImage();
              else run(() => appearance.setPicture(id));
            }}
            {...(props.sample === true ? {} : { photo: { uri: customImageUri } })}
            scheme={scheme}
            selected={picture}
            testIDPrefix="mobile-appearance-picture-"
          />
        </View>
        {customImageUri === undefined ? null : (
          <>
            <ListRow
              accessory="none"
              disabled={busy}
              label={MOBILE_COPY.backgroundPickImage}
              labelTone={colors.accent}
              onPress={() => void pickImage()}
              testID="mobile-appearance-pick-image"
            />
            <ListRow
              accessory="none"
              disabled={busy}
              label={MOBILE_COPY.backgroundClearImage}
              labelTone={colors.danger}
              last
              onPress={() =>
                run(appearance.clearCustomBackground, MOBILE_COPY.backgroundImageCleared)
              }
              testID="mobile-appearance-clear-image"
            />
          </>
        )}
      </ListSection>

      {message !== undefined ? (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.message}
          testID="mobile-appearance-message"
        >
          {tShared(message)}
        </Text>
      ) : null}

      {isGroundLandscape(picture) ? (
        <ListSection title={MOBILE_COPY.backgroundDotsTitle}>
          <DotControls
            effect={effect}
            onChange={(next) => run(() => appearance.setEffect(next))}
            testIDPrefix="mobile-appearance"
          />
        </ListSection>
      ) : picture !== "plain" ? (
        <ListSection
          footer={MOBILE_COPY.backgroundEffectHelp}
          title={MOBILE_COPY.backgroundEffectTitle}
        >
          <EffectControls
            effect={effect}
            onChange={(next) => run(() => appearance.setEffect(next))}
            testIDPrefix="mobile-appearance"
          />
        </ListSection>
      ) : null}

      <ListSection
        footer={
          increasedContrast
            ? MOBILE_COPY.surfaceIncreasedContrastHelp
            : reduceTransparency
              ? MOBILE_COPY.surfaceReduceTransparencyHelp
              : MOBILE_COPY.surfaceHelp
        }
        title={MOBILE_COPY.surfaceSectionTitle}
      >
        <View style={styles.segmentRow}>
          <SegmentedControl
            onSelect={(id) => run(() => appearance.setSurfaceStyle(id))}
            optionTestID={(id) => `mobile-appearance-surface-${id}`}
            options={SURFACE_OPTIONS}
            selected={reduceTransparency || increasedContrast ? "flat" : preferences.surfaceStyle}
            testID="mobile-appearance-surface-row"
          />
        </View>
      </ListSection>

      {editing === undefined ? null : (
        <ThemeBuilderSheet
          draft={editing.draft}
          key={editing.key}
          onChange={keepDraft}
          onClose={closeEditor}
          {...(editing.saved
            ? {
                onDelete: (themeId: string) => {
                  closeEditor();
                  run(() => appearance.deleteCustomTheme(themeId));
                },
              }
            : {})}
          onSave={(theme) => {
            closeEditor();
            run(() => appearance.saveCustomTheme(theme));
          }}
          start={editing.start}
          visible={editorOpen}
        />
      )}
    </View>
  );
}
