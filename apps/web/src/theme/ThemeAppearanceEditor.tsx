import {
  CUSTOM_THEME_PRESET_ID,
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  DEFAULT_PRESET_CONTRAST,
  decodeThemeHexColor,
  decodeThemePresetId,
  type ThemeCustomContrast,
  type ThemeCustomSeeds,
  type ThemeDensity,
  type ThemeDepth,
  type ThemeSettings,
  type ThemeStyle,
} from "@octant/contracts/theme";
import { customThemeTokens } from "@octant/theme/custom-preset";
import { THEME_PRESETS, contrastRatio, resolveEffectiveTokens } from "@octant/theme";
import {
  plainAppBackground,
  previousAppBackground,
  requiredPhotoId,
  type BackgroundImageLibrary,
} from "../settings/AppBackgroundSettings";
import type { ThemeController } from "./useThemeController";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingRow, SettingsFold, SettingsSection } from "../settings/primitives";
import { AppearancePreview } from "./AppearancePreview";
import { SliderField } from "../settings/SliderField";
import { FontFamilyPicker } from "./FontFamilyPicker";
import "../settings/settings-json-block.css";
import {
  ACCENT_SWATCHES,
  type AccentSwatchId,
  currentAccentSwatch,
  overridesForAccent,
  swatchDotColor,
} from "./accentSwatches";
import {
  FIRST_PARTY_PLUGINS_EFFECTIVE,
  isAppearancePresetAvailable,
  type FirstPartyPluginComponentId,
} from "../shell/contributionRegistry";
import { usePluginThemes } from "./pluginThemes";

/**
 * Mono writes no colour, so its dot shows the look itself: the ink and the
 * page split on the diagonal. Drawn in the ink alone it matched White's dot on
 * a dark page exactly (maintainer request, 2026-11-29).
 */
const MONO_SWATCH_DOT =
  "linear-gradient(135deg, var(--octant-text-primary) 50%, var(--octant-app-background) 50%)";

const FEATURED_ACCENTS: ReadonlyArray<AccentSwatchId> = [
  "theme",
  "teal",
  "amber",
  "clay",
  "purple",
  "mono",
];

export function ThemeAppearanceEditor(props: {
  /**
   * Which page's half of the theme this draws. Appearance takes the look
   * (colour scheme, accessibility, import and export) and Text the typography;
   * one page held both, and forty settings, until they were split.
   */
  readonly part: "look" | "text";
  readonly controller: ThemeController;
  readonly effectivePlugins?: ReadonlyMap<FirstPartyPluginComponentId, boolean>;
  /** The control a Settings deep link or search result landed on. */
  readonly focusedSetting?: string;
  /**
   * Sections the page places among the theme's own: the window's glass after
   * the colour scheme on Appearance, reading after typography on Text.
   */
  readonly afterScheme?: ReactNode;
  readonly afterTypography?: ReactNode;
  /** The host's photo library; an imported theme's photo that is not in it is left out. */
  readonly photoLibrary?: BackgroundImageLibrary | undefined;
  /** Opens Text, which holds the fonts; Appearance says where they are. */
  readonly onOpenText?: () => void;
}) {
  const focusedSetting = props.focusedSetting;
  const theme = props.controller;
  const draft = theme.draft;
  const systemPrefersDark = useMediaQueryMatches("(prefers-color-scheme: dark)");
  // The chips show the fill the page will really use in the current mode.
  const shownMode: "light" | "dark" =
    draft?.mode === "dark" || (draft?.mode !== "light" && systemPrefersDark) ? "dark" : "light";
  // Stored "default" and the retired "vivid" both draw the colour look.
  const shownStyle: ThemeStyle = draft?.style === "mono" ? "mono" : "default";
  const pluginThemes = usePluginThemes();
  const availablePresets = [
    ...THEME_PRESETS.filter((preset) =>
      isAppearancePresetAvailable(
        preset.id,
        props.effectivePlugins ?? FIRST_PARTY_PLUGINS_EFFECTIVE,
      ),
    ),
    ...pluginThemes,
  ];
  const presetOptions = (mode: "light" | "dark") => [
    ...availablePresets
      .filter((preset) => preset.supportedModes.includes(mode))
      .map((preset) => ({ id: String(preset.id), label: preset.displayName })),
    { id: CUSTOM_THEME_PRESET_ID, label: "Custom" },
  ];
  // A stored preset that is no longer offered (its plugin was switched off or
  // removed) draws the default theme, so the picker shows the default too.
  // The stored choice is kept and returns with the plugin.
  const shownPreset = (mode: "light" | "dark", stored: string | undefined) =>
    stored !== undefined && presetOptions(mode).some((option) => option.id === stored)
      ? stored
      : "system";
  const look = props.part === "look";
  const [allAccents, setAllAccents] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const paletteId = useId();
  const shownGround = draft?.appBackground.kind;
  const backdropPlain = shownGround === "none" || shownGround === "theme";
  // Bringing a photo back reads the library first, so the answer lands only
  // while the page is still plain, no newer press has replaced it and the row
  // is still on screen: Background can be changed on another page meanwhile.
  const latestBackdropPress = useRef(0);
  const stillPlain = useRef(backdropPlain);
  useEffect(() => {
    stillPlain.current = backdropPlain;
  }, [backdropPlain]);
  useEffect(
    () => () => {
      latestBackdropPress.current += 1;
    },
    [],
  );
  if (draft === undefined) {
    // The page's own sections do not wait on the theme: glass and reading are
    // shell settings, and they stayed reachable while the theme loaded before
    // they were placed between its sections.
    return (
      <>
        <p className="settings-view__empty" role="status">
          {look ? "Loading Appearance settings…" : "Loading Text settings…"}
        </p>
        {look ? props.afterScheme : props.afterTypography}
      </>
    );
  }
  const shownAccent = currentAccentSwatch(draft);
  const visibleAccents = ACCENT_SWATCHES.filter(
    (swatch) => allAccents || swatch.id === shownAccent || FEATURED_ACCENTS.includes(swatch.id),
  );
  const shownAccentLabel =
    ACCENT_SWATCHES.find((candidate) => candidate.id === shownAccent)?.label ?? "Custom";
  const themeAccent = resolveEffectiveTokens(
    {
      ...draft,
      mode: shownMode,
      style: "default",
      semanticOverrides: overridesForAccent(draft.semanticOverrides, "theme"),
    },
    systemPrefersDark,
    pluginThemes,
  ).tokens.accent;
  const chooseAccent = (id: AccentSwatchId) => {
    void theme.applyPatch({
      ...(id === "mono"
        ? { style: "mono" as const }
        : draft.style === "mono"
          ? { style: "default" as const }
          : {}),
      semanticOverrides: overridesForAccent(draft.semanticOverrides, id),
    });
  };
  const shownDepth = draft.depth ?? "subtle";
  const shownDensity: ThemeDensity = draft.density ?? "comfortable";
  const shownContrast = draft.presetContrast ?? DEFAULT_PRESET_CONTRAST;
  const activePresetId = shownMode === "light" ? draft.lightPresetId : draft.darkPresetId;
  const chooseBackdrop = async (selected: "backdrop" | "plain" | undefined) => {
    latestBackdropPress.current += 1;
    const press = latestBackdropPress.current;
    if (selected === "plain" && !backdropPlain) {
      void theme.applyPatch({ appBackground: plainAppBackground(draft.appBackground) });
      return;
    }
    if (selected !== "backdrop" || !backdropPlain) return;
    const previous = previousAppBackground(draft.appBackground);
    const photoId = previous === undefined ? undefined : requiredPhotoId(previous);
    // A library that cannot be read keeps the photo, as an import does.
    const photoGone =
      photoId !== undefined &&
      props.photoLibrary !== undefined &&
      (await props.photoLibrary.list().then(
        (photos) => !photos.some((photo) => String(photo.id) === photoId),
        () => false,
      ));
    if (press !== latestBackdropPress.current || !stillPlain.current) return;
    void theme.applyPatch({
      appBackground:
        previous === undefined || photoGone
          ? {
              ...DEFAULT_APP_BACKGROUND,
              scope: draft.appBackground.scope,
              coversSidebar: draft.appBackground.coversSidebar,
            }
          : previous,
    });
  };
  const smoothText = draft.fontSmoothing !== "off";
  const setTypography = (surface: "ui" | "editor" | "terminal", patch: Record<string, unknown>) => {
    void theme.applyPatch({
      typography: {
        ...draft.typography,
        [surface]: { ...draft.typography[surface], ...patch },
      } as ThemeSettings["typography"],
    });
  };
  return (
    <div
      className="settings-theme-editor"
      aria-label={look ? "Appearance preview controls" : "Text preview controls"}
    >
      <div className="settings-feedback-slot" aria-live="polite">
        {theme.error !== undefined ? (
          <OctantAlert className="settings-view__error" tone="danger">
            {theme.error}
          </OctantAlert>
        ) : null}
      </div>
      {look ? (
        <>
          <AppearancePreview key={shownMode} mode={shownMode} draft={draft} />
          <SettingsSection
            className="settings-theme-editor__scheme-section"
            id="settings-color-scheme"
            title="Color scheme"
          >
            <div className="setgroup">
              <SettingRow
                description="Follow the system or choose a fixed appearance."
                focused={focusedSetting === "appearance.scheme.mode"}
                label="Theme"
                scope="app"
                settingId="appearance.scheme.mode"
              >
                <OctantRadioGroup
                  aria-label="Theme mode"
                  appearance="segmented"
                  className="settings-scheme"
                  onValueChange={(next) => {
                    if (next === "system" || next === "light" || next === "dark") {
                      void theme.applyPatch({ mode: next });
                    }
                  }}
                  value={draft.mode}
                >
                  {(
                    [
                      { value: "system", label: "System" },
                      { value: "light", label: "Light" },
                      { value: "dark", label: "Dark" },
                    ] as const
                  ).map((option) => (
                    <OctantRadioGroupItem
                      appearance="segmented"
                      key={option.value}
                      value={option.value}
                    >
                      {option.label}
                    </OctantRadioGroupItem>
                  ))}
                </OctantRadioGroup>
              </SettingRow>
              <SettingRow
                description={`${shownAccentLabel} · Highlights active controls and selections.`}
                focused={focusedSetting === "appearance.scheme.accent"}
                label="Accent"
                scope="app"
                settingId="appearance.scheme.accent"
              >
                <div className="settings-accent-wrap">
                  <OctantRadioGroup
                    aria-label="Accent color"
                    className="settings-accent"
                    id={paletteId}
                    onValueChange={(next) => {
                      const swatch = ACCENT_SWATCHES.find((candidate) => candidate.id === next);
                      if (swatch !== undefined) chooseAccent(swatch.id);
                    }}
                    value={shownAccent}
                  >
                    {visibleAccents.map((swatch) => (
                      <OctantRadioGroupItem
                        aria-label={swatch.label}
                        className="settings-accent__swatch hover:no-underline"
                        key={swatch.id}
                        style={
                          {
                            "--settings-accent-swatch":
                              swatch.id === "theme"
                                ? themeAccent
                                : (swatchDotColor(swatch, shownMode) ?? MONO_SWATCH_DOT),
                          } as CSSProperties
                        }
                        title={swatch.label}
                        value={swatch.id}
                        variant="link"
                      >
                        <span aria-hidden="true" className="settings-accent__dot" />
                      </OctantRadioGroupItem>
                    ))}
                  </OctantRadioGroup>
                  <div className="settings-accent__meta">
                    <OctantButton
                      aria-controls={paletteId}
                      aria-expanded={allAccents}
                      aria-label={
                        allAccents ? "Show fewer accent colors" : "Show more accent colors"
                      }
                      onClick={() => setAllAccents((expanded) => !expanded)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {allAccents ? "Fewer" : "More"}
                    </OctantButton>
                    {shownAccent === "theme" ? null : (
                      <OctantButton
                        aria-label="Restore theme accent"
                        onClick={() => chooseAccent("theme")}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Reset
                      </OctantButton>
                    )}
                  </div>
                </div>
              </SettingRow>
              <SettingRow
                label="Light preset"
                scope="app"
                settingId="appearance.scheme.light-preset"
                focused={focusedSetting === "appearance.scheme.light-preset"}
              >
                <span className="settings-preset-choice">
                  <PresetSwatch mode="light" presetId={shownPreset("light", draft.lightPresetId)} />
                  <OctantSelectField
                    aria-label="Light preset"
                    className="settings-view__select"
                    onValueChange={(value) =>
                      void theme.applyPatch({
                        lightPresetId: decodeThemePresetId(value),
                        ...(value === CUSTOM_THEME_PRESET_ID && draft.customThemeLight === undefined
                          ? { customThemeLight: DEFAULT_CUSTOM_SEEDS.light }
                          : {}),
                      })
                    }
                    options={presetOptions("light")}
                    value={shownPreset("light", draft.lightPresetId)}
                  />
                </span>
              </SettingRow>
              <SettingRow
                label="Dark preset"
                scope="app"
                settingId="appearance.scheme.dark-preset"
                focused={focusedSetting === "appearance.scheme.dark-preset"}
              >
                <span className="settings-preset-choice">
                  <PresetSwatch mode="dark" presetId={shownPreset("dark", draft.darkPresetId)} />
                  <OctantSelectField
                    aria-label="Dark preset"
                    className="settings-view__select"
                    onValueChange={(value) =>
                      void theme.applyPatch({
                        darkPresetId: decodeThemePresetId(value),
                        ...(value === CUSTOM_THEME_PRESET_ID && draft.customThemeDark === undefined
                          ? { customThemeDark: DEFAULT_CUSTOM_SEEDS.dark }
                          : {}),
                      })
                    }
                    options={presetOptions("dark")}
                    value={shownPreset("dark", draft.darkPresetId)}
                  />
                </span>
              </SettingRow>
              {draft.lightPresetId === CUSTOM_THEME_PRESET_ID ? (
                <CustomSeedsEditor
                  focusedSetting={focusedSetting}
                  mode="light"
                  onChange={(seeds) => void theme.applyPatch({ customThemeLight: seeds })}
                  seeds={draft.customThemeLight}
                />
              ) : null}
              {draft.darkPresetId === CUSTOM_THEME_PRESET_ID ? (
                <CustomSeedsEditor
                  focusedSetting={focusedSetting}
                  mode="dark"
                  onChange={(seeds) => void theme.applyPatch({ customThemeDark: seeds })}
                  seeds={draft.customThemeDark}
                />
              ) : null}
              {activePresetId === CUSTOM_THEME_PRESET_ID ? null : (
                <SettingRow
                  atDefault={shownContrast === DEFAULT_PRESET_CONTRAST}
                  defaultValue="50"
                  description={
                    // "built-in" stays whole: the sentence broke it at its
                    // hyphen, leaving "in presets." alone on the next line.
                    <>
                      Softens or sharpens borders, controls, and quiet text on{" "}
                      <span className="whitespace-nowrap">built-in</span> presets.
                    </>
                  }
                  more={
                    draft.increasedContrast
                      ? "Unavailable while Increased contrast is on."
                      : "50 keeps the preset's own tokens; text stays above WCAG contrast floors."
                  }
                  focused={focusedSetting === "appearance.scheme.contrast"}
                  label="Contrast"
                  scope="app"
                  settingId="appearance.scheme.contrast"
                >
                  <SliderField
                    aria-label="Preset contrast"
                    disabled={draft.increasedContrast}
                    max={100}
                    min={0}
                    onChange={(event) => {
                      const next = Number(event.currentTarget.value);
                      if (Number.isFinite(next)) void theme.applyPatch({ presetContrast: next });
                    }}
                    step={5}
                    value={shownContrast}
                  />
                </SettingRow>
              )}
              <SettingRow
                atDefault={shownDensity === "comfortable"}
                defaultValue="Comfortable"
                description="Controls spacing across navigation, Settings rows, and the prompt."
                focused={focusedSetting === "appearance.density"}
                label="Density"
                scope="app"
                settingId="appearance.density"
              >
                <OctantToggleGroup<ThemeDensity>
                  aria-label="Density"
                  onValueChange={(value) => {
                    const selected = value[0];
                    if (selected === undefined || selected === shownDensity) return;
                    void theme.applyPatch({ density: selected });
                  }}
                  value={[shownDensity]}
                >
                  <OctantToggleGroupItem value="compact">Compact</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="comfortable">Comfortable</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="spacious">Spacious</OctantToggleGroupItem>
                </OctantToggleGroup>
              </SettingRow>
              <SettingRow
                atDefault={shownDepth === "subtle"}
                defaultValue="Subtle"
                description="Adjust highlights and shadows on the workspace, cards and selected rows unless increased contrast is on."
                focused={focusedSetting === "appearance.depth"}
                label="Depth"
                scope="app"
                settingId="appearance.depth"
              >
                <OctantToggleGroup<ThemeDepth>
                  aria-label="Depth"
                  onValueChange={([depth]) => {
                    if (depth !== undefined && depth !== shownDepth)
                      void theme.applyPatch({ depth });
                  }}
                  value={[shownDepth]}
                >
                  <OctantToggleGroupItem value="flat">Flat</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="subtle">Subtle</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="raised">Raised</OctantToggleGroupItem>
                </OctantToggleGroup>
              </SettingRow>
              <SettingRow
                description="Mono softens accents while preserving status and diff colors."
                focused={focusedSetting === "appearance.scheme.style"}
                label="Style"
                scope="app"
                settingId="appearance.scheme.style"
              >
                <OctantToggleGroup<ThemeStyle>
                  aria-label="Style"
                  onValueChange={(value) => {
                    const selected = value[0];
                    if (selected === undefined || selected === shownStyle) return;
                    void theme.applyPatch({ style: selected });
                  }}
                  value={[shownStyle]}
                >
                  <OctantToggleGroupItem value="default">Color</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="mono">Mono</OctantToggleGroupItem>
                </OctantToggleGroup>
              </SettingRow>
              <SettingRow
                description="Show the atmospheric welcome backdrop, or switch to a plain canvas."
                focused={focusedSetting === "appearance.scheme.backdrop"}
                label="Start-screen backdrop"
                scope="app"
                settingId="appearance.scheme.backdrop"
              >
                <OctantToggleGroup<"backdrop" | "plain">
                  aria-label="Start-screen backdrop"
                  onValueChange={(value) => void chooseBackdrop(value[0])}
                  value={[backdropPlain ? "plain" : "backdrop"]}
                >
                  <OctantToggleGroupItem value="backdrop">Backdrop</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="plain">Plain</OctantToggleGroupItem>
                </OctantToggleGroup>
              </SettingRow>
              {/* The fonts live on Text alone; a pointer row here, not a
                  section of one sentence in a box of its own. */}
              {props.onOpenText === undefined ? null : (
                <SettingRow
                  description="Faces and sizes for the interface, code and terminals."
                  focused={focusedSetting === "appearance.fonts"}
                  label="Fonts and sizes"
                  scope="app"
                  settingId="appearance.fonts"
                >
                  <OctantButton
                    onClick={props.onOpenText}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Open Text
                  </OctantButton>
                </SettingRow>
              )}
              {/* The theme's own last row, not a page action: in the header it
                  sat beside the title as if it reset the whole page. It discards
                  a person's choices, so a changed theme asks first. */}
              <SettingRow
                description="Puts the color scheme, background and fonts back to how Octant starts."
                focused={focusedSetting === "reset-appearance"}
                label="Reset theme"
                scope="app"
                settingId="reset-appearance"
              >
                <OctantButton
                  onClick={() => {
                    if (JSON.stringify(draft) === JSON.stringify(DEFAULT_THEME_SETTINGS)) {
                      theme.reset();
                    } else {
                      setConfirmingReset(true);
                    }
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Reset theme
                </OctantButton>
              </SettingRow>
            </div>
          </SettingsSection>
          <OctantDialogPresence>
            {confirmingReset ? (
              <OctantConfirmDialog
                confirmLabel="Reset theme"
                destructive
                onCancel={() => setConfirmingReset(false)}
                onConfirm={() => {
                  setConfirmingReset(false);
                  theme.reset();
                }}
                title="Reset theme?"
              >
                Your color scheme, accent, presets, background and fonts go back to how Octant
                starts. The choices you made are not kept.
              </OctantConfirmDialog>
            ) : null}
          </OctantDialogPresence>
          {props.afterScheme}
          <SettingsSection
            className="settings-theme-editor__accessibility"
            id="settings-accessibility"
            title="Accessibility"
          >
            <div className="setgroup">
              <SettingRow
                label="Increased contrast"
                scope="app"
                settingId="appearance.accessibility.increased-contrast"
                focused={focusedSetting === "appearance.accessibility.increased-contrast"}
              >
                <OctantSwitch
                  checked={draft.increasedContrast}
                  label="Increased contrast"
                  onCheckedChange={(value) => void theme.applyPatch({ increasedContrast: value })}
                />
              </SettingRow>
              <SettingRow
                label="Reduced motion"
                scope="app"
                settingId="appearance.accessibility.reduced-motion"
                focused={focusedSetting === "appearance.accessibility.reduced-motion"}
              >
                <OctantSwitch
                  checked={draft.reducedMotion}
                  label="Reduced motion"
                  onCheckedChange={(value) => void theme.applyPatch({ reducedMotion: value })}
                />
              </SettingRow>
              <SettingRow
                label="Reduced transparency"
                scope="app"
                settingId="appearance.accessibility.reduced-transparency"
                focused={focusedSetting === "appearance.accessibility.reduced-transparency"}
              >
                <OctantSwitch
                  checked={draft.reducedTransparency}
                  label="Reduced transparency"
                  onCheckedChange={(value) => void theme.applyPatch({ reducedTransparency: value })}
                />
              </SettingRow>
            </div>
          </SettingsSection>
          {/* The Settings fold, a row of its group like its neighbours; what
            it is for is the section's line, not a second line on its row. */}
          <SettingsSection
            description="Copy this theme as text, or paste one to use it here."
            title="Import or export theme"
          >
            <div className="setgroup">
              <SettingsFold
                defaultOpen={focusedSetting === "appearance.theme-import-export"}
                title="Theme file"
              >
                <ThemeTransfer
                  controller={theme}
                  focused={focusedSetting === "appearance.theme-import-export"}
                  photoLibrary={props.photoLibrary}
                />
              </SettingsFold>
            </div>
          </SettingsSection>
        </>
      ) : (
        <>
          {/* The interface font and its size are among the most-changed settings
          in the app, so they are not worth a click to reach. */}
          <SettingsSection
            className="settings-theme-editor__disclosure"
            id="settings-typography"
            title="Typography"
          >
            <div className="setgroup settings-theme-editor__disclosure-body">
              <TypographyControl
                label="Interface typography"
                familyLabel="Interface font"
                surface="ui"
                focusedSetting={focusedSetting}
                value={draft.typography.ui}
                onChange={(patch) => setTypography("ui", patch)}
                hideLegend
              />
              {runsOnMac() ? (
                <SettingRow
                  description="Smooth, even edges on text."
                  more="Off draws the system's fuller, grainier strokes."
                  focused={focusedSetting === "appearance.typography.smoothing"}
                  label="Smooth text"
                  scope="app"
                  settingId="appearance.typography.smoothing"
                >
                  <OctantSwitch
                    checked={smoothText}
                    label="Smooth text"
                    onCheckedChange={(value) =>
                      void theme.applyPatch({ fontSmoothing: value ? "on" : "off" })
                    }
                  />
                </SettingRow>
              ) : null}
              {/* Code and Terminal typography open their rows in place, as the
                  Custom font stack fold inside them does, so they are the
                  same fold: one look for one control in one group. */}
              <SettingsFold
                title="Code typography"
                defaultOpen={focusedSetting?.startsWith("appearance.typography.editor.") === true}
                state="Font, size, and spacing inside code editors."
              >
                <TypographyControl
                  label="Code typography"
                  familyLabel="Code font"
                  surface="editor"
                  focusedSetting={focusedSetting}
                  value={draft.typography.editor}
                  onChange={(patch) => setTypography("editor", patch)}
                  extended
                  hideLegend
                />
              </SettingsFold>
              <SettingsFold
                title="Terminal typography"
                defaultOpen={focusedSetting?.startsWith("appearance.typography.terminal.") === true}
                state="Font, size, and spacing inside terminals."
              >
                <TypographyControl
                  label="Terminal typography"
                  familyLabel="Terminal font family"
                  surface="terminal"
                  focusedSetting={focusedSetting}
                  value={draft.typography.terminal}
                  onChange={(patch) => setTypography("terminal", patch)}
                  extended
                  hideLegend
                />
              </SettingsFold>
            </div>
          </SettingsSection>
          {props.afterTypography}
        </>
      )}
    </div>
  );
}

/** Smoothing is a macOS rendering choice; the switch is hidden on any other system. */
function runsOnMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
}

const DEFAULT_CUSTOM_SEEDS: Readonly<Record<"light" | "dark", ThemeCustomSeeds>> = {
  light: {
    ground: decodeThemeHexColor("#f8f8f7"),
    ink: decodeThemeHexColor("#0d0d0f"),
    accent: decodeThemeHexColor("#0169cc"),
    contrast: "standard",
  },
  dark: {
    ground: decodeThemeHexColor("#121214"),
    ink: decodeThemeHexColor("#f5f5f7"),
    // Custom uses the accent seed for both `accent` and `accent-text`, so the
    // default dark Cobalt seed uses the >= 4.5:1 readable dark accent-text blue.
    accent: decodeThemeHexColor("#58a6ff"),
    contrast: "standard",
  },
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * The seeds of the Custom preset for one mode: Ground, Ink, Accent and a
 * Contrast step. Seeds that cannot keep a text role readable are refused with
 * the failing role named, and the saved seeds stay where they were.
 */
function CustomSeedsEditor(props: {
  readonly mode: "light" | "dark";
  readonly seeds: ThemeCustomSeeds | undefined;
  readonly onChange: (seeds: ThemeCustomSeeds) => void;
  readonly focusedSetting?: string | undefined;
}) {
  const seeds = props.seeds ?? DEFAULT_CUSTOM_SEEDS[props.mode];
  const [refusal, setRefusal] = useState<ReactNode>();
  const modeLabel = props.mode === "light" ? "Light" : "Dark";
  const commit = (next: ThemeCustomSeeds) => {
    const result = customThemeTokens(next, props.mode);
    if (result.status === "refused") {
      const sample = result.sample;
      setRefusal(
        <>
          {result.role} would not stay readable.
          {sample === undefined ? null : (
            <span className="settings-color-seed__sample">
              <span
                aria-hidden="true"
                style={{ color: sample.foreground, background: sample.background }}
              >
                Aa
              </span>
              {contrastRatio(sample.foreground, sample.background).toFixed(2)}:1
            </span>
          )}{" "}
          Kept the previous colors.
        </>,
      );
      return;
    }
    setRefusal(undefined);
    props.onChange(next);
  };
  const defaults = DEFAULT_CUSTOM_SEEDS[props.mode];
  const colour = (field: "ground" | "ink" | "accent", label: string) => {
    const value = String(seeds[field]);
    const isDefault = value.toLowerCase() === String(defaults[field]).toLowerCase();
    return (
      <SettingRow
        focused={props.focusedSetting === `appearance.custom.${props.mode}.${field}`}
        label={`${modeLabel} ${label}`}
        scope="app"
        settingId={`appearance.custom.${props.mode}.${field}`}
      >
        <div className="settings-color-seed">
          <span
            aria-hidden="true"
            className="settings-color-seed__swatch"
            style={{ "--settings-seed-swatch": value } as CSSProperties}
          />
          <OctantInput
            aria-label={`${modeLabel} ${label} color`}
            className="settings-color-seed__input"
            defaultValue={value}
            key={value}
            maxLength={7}
            onBlur={(event) => {
              const next = event.currentTarget.value.trim();
              event.currentTarget.value = value;
              if (!HEX_COLOR.test(next)) {
                setRefusal(`${label} needs a six-digit color such as #1b1d23.`);
                return;
              }
              if (next !== value) commit({ ...seeds, [field]: decodeThemeHexColor(next) });
            }}
            spellCheck={false}
          />
          {isDefault ? null : (
            <OctantButton
              onClick={() => commit({ ...seeds, [field]: defaults[field] })}
              size="sm"
              type="button"
              variant="ghost"
            >
              Reset
            </OctantButton>
          )}
        </div>
      </SettingRow>
    );
  };
  return (
    <>
      {colour("ground", "ground")}
      {colour("ink", "ink")}
      {colour("accent", "accent")}
      <SettingRow
        description="Soft, Standard or Firm moves every derived wash and edge one step each way."
        focused={props.focusedSetting === `appearance.custom.${props.mode}.contrast`}
        label={`${modeLabel} contrast`}
        scope="app"
        settingId={`appearance.custom.${props.mode}.contrast`}
      >
        <OctantToggleGroup<ThemeCustomContrast>
          aria-label={`${modeLabel} contrast`}
          onValueChange={(value) => {
            const selected = value[0];
            if (selected === undefined || selected === seeds.contrast) return;
            commit({ ...seeds, contrast: selected });
          }}
          value={[seeds.contrast]}
        >
          <OctantToggleGroupItem value="soft">Soft</OctantToggleGroupItem>
          <OctantToggleGroupItem value="standard">Standard</OctantToggleGroupItem>
          <OctantToggleGroupItem value="firm">Firm</OctantToggleGroupItem>
        </OctantToggleGroup>
      </SettingRow>
      {refusal === undefined ? null : (
        <OctantAlert className="settings-view__error" tone="danger">
          {refusal}
        </OctantAlert>
      )}
    </>
  );
}

function TypographyControl(props: {
  readonly label: string;
  readonly familyLabel: string;
  readonly surface: "ui" | "editor" | "terminal";
  readonly value: {
    readonly family: string;
    readonly size: number;
    readonly weight: number;
    readonly lineHeight?: number;
    readonly ligatures?: boolean;
  };
  readonly onChange: (patch: Record<string, unknown>) => void;
  readonly extended?: boolean;
  readonly hideLegend?: boolean;
  readonly focusedSetting?: string | undefined;
}) {
  const rowId = (field: string) => `appearance.typography.${props.surface}.${field}`;
  return (
    <fieldset className="settings-view__theme-group">
      <legend className={props.hideLegend ? "sr-only" : undefined}>{props.label}</legend>
      <SettingRow
        label={props.familyLabel}
        scope="app"
        settingId={rowId("family")}
        focused={props.focusedSetting === rowId("family")}
      >
        <FontFamilyPicker
          label={props.familyLabel}
          onChange={(family) => props.onChange({ family })}
          surface={props.surface}
          value={props.value.family}
        />
      </SettingRow>
      <SettingsFold className="settings-font-picker__custom" title="Custom font stack">
        <OctantInput
          aria-label={`${props.familyLabel} custom stack`}
          onChange={(event) => props.onChange({ family: event.currentTarget.value })}
          value={props.value.family}
        />
      </SettingsFold>
      <SettingRow
        label="Font size"
        scope="app"
        settingId={rowId("size")}
        focused={props.focusedSetting === rowId("size")}
      >
        <OctantNumberStepper
          field
          label={`${props.label} font size`}
          max={32}
          min={8}
          onChange={(size) => props.onChange({ size })}
          suffix="px"
          value={props.value.size}
        />
      </SettingRow>
      {props.extended ? (
        <>
          <SettingRow
            label="Line height"
            scope="app"
            settingId={rowId("line-height")}
            focused={props.focusedSetting === rowId("line-height")}
          >
            <OctantNumberStepper
              field
              label={`${props.label} line height`}
              max={2.5}
              min={1}
              onChange={(lineHeight) => props.onChange({ lineHeight })}
              step={0.1}
              value={props.value.lineHeight ?? 1.4}
            />
          </SettingRow>
          <SettingRow
            label={`${props.label} ligatures`}
            scope="app"
            settingId={rowId("ligatures")}
            focused={props.focusedSetting === rowId("ligatures")}
          >
            <OctantSwitch
              checked={props.value.ligatures ?? false}
              label={`${props.label} ligatures`}
              onCheckedChange={(value) => props.onChange({ ligatures: value })}
            />
          </SettingRow>
        </>
      ) : null}
    </fieldset>
  );
}

const MISSING_PHOTO_NOTES = {
  "background-photo": "The theme's photo is not on this computer, so the background is plain.",
  "sidebar-photo":
    "The theme's sidebar photo is not on this computer, so the sidebar keeps its own look.",
} as const;

function ThemeTransfer(props: {
  readonly controller: ThemeController;
  readonly focused: boolean;
  readonly photoLibrary: BackgroundImageLibrary | undefined;
}) {
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  // Why the last import was refused, under the field it came from: the page's
  // own notice slot is a screen above, where a refusal went unseen.
  const [refusal, setRefusal] = useState<string>();
  const refusalId = useId();
  // Each import reads the photo library first; only the newest click may
  // apply, or a slow first read would let an older theme overwrite a newer one.
  const latestImport = useRef(0);
  const [dropped, setDropped] = useState<ReadonlyArray<string>>([]);
  const pluginThemes = usePluginThemes();
  return (
    <div className="settings-json-block">
      {dropped.length === 0 ? null : (
        <OctantAlert className="settings-view__error" tone="danger">
          {`The export left out ${String(dropped.length)} override this theme does not accept: ${[...new Set(dropped)].join(", ")}.`}
        </OctantAlert>
      )}
      <SettingRow
        focused={props.focused}
        label="Theme JSON"
        scope="app"
        settingId="appearance.theme-import-export"
      >
        <OctantTextarea
          aria-describedby={refusal === undefined ? undefined : refusalId}
          aria-invalid={refusal === undefined ? undefined : true}
          aria-label="Theme JSON"
          className="textarea settings-view__textarea"
          onChange={(event) => {
            setValue(event.currentTarget.value);
            setRefusal(undefined);
          }}
          value={value}
        />
        {refusal === undefined ? null : (
          <OctantFieldError id={refusalId}>{refusal}</OctantFieldError>
        )}
      </SettingRow>
      {/* Four answers in two pairs: a width that cannot hold all four breaks
        them two and two, never three and one. Under the row "Theme JSON" the
        theme's two answers leave the word out of what is drawn and keep it in
        their names, so the four fit one line on a wide window. */}
      <div className="settings-view__actions">
        <span className="settings-json-block__pair">
          <OctantButton
            aria-label="Export theme JSON"
            onClick={() => {
              const exported = props.controller.exportJson();
              if (exported !== undefined) setValue(exported);
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Export theme
          </OctantButton>
          {/* Design tokens, for a project outside Octant to consume. Both
            readings of the theme are written, and an override the theme refused
            is reported rather than exported as if it had been kept. */}
          <OctantButton
            onClick={() => {
              const exported = props.controller.exportTokens("css", pluginThemes);
              if (exported === undefined) return;
              setValue(exported.content);
              setDropped(exported.droppedOverrides.map((entry) => entry.role));
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Export design tokens (CSS)
          </OctantButton>
        </span>
        <span className="settings-json-block__pair">
          <OctantButton
            onClick={() => {
              const exported = props.controller.exportTokens("json", pluginThemes);
              if (exported === undefined) return;
              setValue(exported.content);
              setDropped(exported.droppedOverrides.map((entry) => entry.role));
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Export design tokens (JSON)
          </OctantButton>
          <OctantButton
            aria-label="Import theme JSON"
            onClick={() => {
              setNote("");
              setRefusal(undefined);
              latestImport.current += 1;
              const thisImport = latestImport.current;
              const text = value;
              // The library listing the Background settings already read. When it
              // cannot be read the theme is imported as it is.
              const listed = props.photoLibrary?.list().then(
                (photos) => new Set(photos.map((photo) => String(photo.id))),
                () => undefined,
              );
              void Promise.resolve(listed).then((photoIds) => {
                if (thisImport !== latestImport.current) return;
                const outcome = props.controller.importJson(
                  text,
                  photoIds === undefined ? undefined : { photoIds },
                );
                if (outcome.status === "refused") {
                  setRefusal(outcome.reason ?? "This theme could not be imported.");
                  return;
                }
                if (outcome.missing.length > 0) {
                  setNote(outcome.missing.map((missing) => MISSING_PHOTO_NOTES[missing]).join(" "));
                }
              });
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Import theme
          </OctantButton>
        </span>
      </div>
      {/* The status is there from the first paint, so a note an import fills
        in is announced; empty, it takes no room, and the group ends at its
        usual inset under the buttons rather than two blank lines lower. */}
      <p
        aria-live="polite"
        className={
          note === "" ? "sr-only" : "settings-view__preview-note settings-theme-editor__import-note"
        }
        role="status"
      >
        {note}
      </p>
    </div>
  );
}

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { useMediaQueryMatches } from "./useMediaQueryMatches";

/**
 * A small window drawn from a preset's own tokens (the band, the sidebar, the
 * page, one card and the accent), so a theme choice can be seen before the
 * sheet closes. System and Custom have no fixed palette of their own: they are
 * drawn from the theme the window is wearing now.
 */
function PresetSwatch(props: { readonly mode: "light" | "dark"; readonly presetId: string }) {
  const tokens = THEME_PRESETS.find((preset) => String(preset.id) === props.presetId)?.tokens[
    props.mode
  ];
  const pick = (role: string, live: string) => tokens?.[role] ?? `var(${live})`;
  const style: Record<string, string> = {
    "--swatch-band": pick("chrome", "--octant-chrome"),
    "--swatch-sidebar": pick("sidebar", "--octant-sidebar"),
    "--swatch-page": pick("workspace", "--octant-workspace"),
    "--swatch-card": pick("control", "--octant-control"),
    "--swatch-accent": pick("accent", "--oct-accent"),
    "--swatch-edge": pick("border", "--oct-border"),
  };
  return (
    <span aria-hidden="true" className="settings-preset-swatch" style={style}>
      <span className="settings-preset-swatch__band" />
      <span className="settings-preset-swatch__sidebar" />
      <span className="settings-preset-swatch__card" />
      <span className="settings-preset-swatch__accent" />
    </span>
  );
}
