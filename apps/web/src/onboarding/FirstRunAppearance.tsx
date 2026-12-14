import type { ThemeDensity, ThemeMode, TypographyUi } from "@octant/contracts/theme";
import { SettingRow, SettingsPageScope } from "../settings/primitives";
import { FontFamilyPicker } from "../theme/FontFamilyPicker";
import type { ThemeController } from "../theme/useThemeController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { Palette } from "../ui/icons";
import { FirstRunOption } from "./FirstRunOption";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import "./first-run-appearance.css";

export interface FirstRunAppearanceProps {
  readonly theme: Pick<ThemeController, "draft" | "applyPatch" | "error">;
  readonly onImport: () => void;
  readonly track: (write: Promise<boolean>) => void;
}

export function FirstRunAppearance({ theme, onImport, track }: FirstRunAppearanceProps) {
  const { draft, error, applyPatch } = theme;
  const typography = draft?.typography;
  function changeFont(patch: Partial<Pick<TypographyUi, "family" | "size">>) {
    if (typography === undefined) return;
    const ui = { ...typography.ui, ...patch };
    // The number field also commits on blur, including when it was only focused.
    if (ui.size === typography.ui.size && ui.family === typography.ui.family) return;
    track(applyPatch({ typography: { ...typography, ui } }));
  }

  return (
    <FirstRunOption
      className="first-run-appearance settings-card-section--open"
      icon={Palette}
      label="Personalize Octant"
    >
      {error === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {error}
        </OctantAlert>
      )}
      {draft === undefined ? (
        error === undefined ? (
          <p className="first-run__caveat" role="status">
            Loading appearance…
          </p>
        ) : null
      ) : (
        <SettingsPageScope.Provider value="app">
          <div className="setgroup">
            <SettingRow label="Theme" scope="app" settingId="appearance.scheme.mode">
              <OctantRadioGroup<ThemeMode>
                appearance="segmented"
                aria-label="Theme mode"
                onValueChange={(mode) => track(applyPatch({ mode }))}
                value={draft.mode}
              >
                <OctantRadioGroupItem appearance="segmented" value="system">
                  System
                </OctantRadioGroupItem>
                <OctantRadioGroupItem appearance="segmented" value="light">
                  Light
                </OctantRadioGroupItem>
                <OctantRadioGroupItem appearance="segmented" value="dark">
                  Dark
                </OctantRadioGroupItem>
              </OctantRadioGroup>
            </SettingRow>
            <SettingRow label="UI font" scope="app" settingId="appearance.typography.ui.family">
              <FontFamilyPicker
                label="UI font"
                onChange={(family) => changeFont({ family })}
                surface="ui"
                value={draft.typography.ui.family}
              />
            </SettingRow>
            <SettingRow label="Font size" scope="app" settingId="appearance.typography.ui.size">
              <OctantNumberStepper
                field
                label="Font size"
                max={32}
                min={8}
                onChange={(size) => changeFont({ size })}
                suffix="px"
                value={draft.typography.ui.size}
              />
            </SettingRow>
            <SettingRow label="Density" scope="app" settingId="appearance.density">
              <OctantRadioGroup<ThemeDensity>
                appearance="segmented"
                aria-label="Density"
                onValueChange={(density) => track(applyPatch({ density }))}
                value={draft.density ?? "comfortable"}
              >
                <OctantRadioGroupItem appearance="segmented" value="compact">
                  Compact
                </OctantRadioGroupItem>
                <OctantRadioGroupItem appearance="segmented" value="comfortable">
                  Comfortable
                </OctantRadioGroupItem>
                <OctantRadioGroupItem appearance="segmented" value="spacious">
                  Spacious
                </OctantRadioGroupItem>
              </OctantRadioGroup>
            </SettingRow>
            <div className="first-run-appearance__footer">
              <div
                className="first-run-appearance__preview"
                role="group"
                aria-label="Appearance preview"
              >
                <span>Preview</span>
                <p>Turn my notes into a checklist.</p>
              </div>
              <OctantButton type="button" variant="secondary" onClick={onImport}>
                Import appearance…
              </OctantButton>
            </div>
          </div>
        </SettingsPageScope.Provider>
      )}
    </FirstRunOption>
  );
}
