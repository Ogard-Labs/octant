import type { ShellSettings } from "@octant/contracts/shell";
import {
  GLASS_TINT_FLOOR,
  GLASS_TINT_RESTS,
  type SidebarBackground,
} from "@octant/contracts/theme";
import type { ReactNode } from "react";
import { GLASS_TINT_CEILING } from "../theme/ThemeSettingsProvider";
import type { ThemeController } from "../theme/useThemeController";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingRow } from "./primitives";
import { SliderField } from "./SliderField";

/** What of the window the desktop shows through. */
export type GlassArea = "off" | "sidebar" | "window";

/** What the glass is over: the desktop, or a picture behind the whole window. */
export type GlassOver = "desktop" | "scenery";

interface GlassChoice {
  readonly settings: Pick<ShellSettings, "sidebarMaterial" | "workspaceMaterial">;
  readonly sidebarBackground: SidebarBackground;
  /** This window cannot draw glass. The saved choice is kept for one that can. */
  readonly unavailable: boolean;
}

export function glassAreaOf(choice: GlassChoice): GlassArea {
  const { settings, sidebarBackground, unavailable } = choice;
  if (
    unavailable ||
    settings.sidebarMaterial !== "system" ||
    sidebarBackground.vibrancyMode === "off"
  ) {
    return "off";
  }
  return settings.workspaceMaterial === "system" ? "window" : "sidebar";
}

/**
 * Glass on Settings › Appearance: how much of the desktop shows through, from
 * nothing to the thinnest coat the text on it can stand, and whether through the
 * sidebar or the whole window. With scenery behind the whole window there is no
 * desktop to see, and the same slider says how much of the scenery the panels
 * beside the stage let through; that glass is drawn by the page, in a browser
 * too, and has no area to choose. The saved amount is the coat's own thickness,
 * so the slider counts it down; its first step is no glass at all.
 */
export function GlassSettings(
  props: GlassChoice & {
    readonly mode: "light" | "dark";
    readonly over?: GlassOver;
    /** Why the window is drawn solid now, when it is. */
    readonly offNote: string;
    readonly theme: ThemeController | undefined;
    readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
    /** The setting a link or a search result landed on. */
    readonly focusedSetting?: string | undefined;
  },
) {
  const {
    mode,
    offNote,
    over = "desktop",
    settings,
    sidebarBackground,
    theme,
    unavailable,
  } = props;
  const area = glassAreaOf(props);
  const floor = GLASS_TINT_FLOOR[mode];
  // Until a person moves the slider it stands where the mode's own coat does.
  const coat = Math.max(
    floor,
    theme?.draft?.glassTint ??
      GLASS_TINT_RESTS[mode][sidebarBackground.vibrancyMode === "strong" ? "strong" : "subtle"],
  );
  const most = GLASS_TINT_CEILING - floor + 1;
  const amount = area === "off" ? 0 : GLASS_TINT_CEILING - coat + 1;
  const showThrough = (on: boolean, whole: boolean) =>
    props.onSettingsChange({
      sidebarMaterial: on ? "system" : "opaque",
      workspaceMaterial: whole ? "system" : "opaque",
    });
  const whole = settings.workspaceMaterial === "system";
  const setAmount = (next: number) => {
    const on = next > 0;
    if (on !== (area !== "off")) showThrough(on, whole);
    void theme?.applyPatch({
      ...(on === (sidebarBackground.vibrancyMode !== "off")
        ? {}
        : {
            sidebarBackground: {
              ...sidebarBackground,
              vibrancyMode: on ? ("subtle" as const) : ("off" as const),
            },
          }),
      ...(on ? { glassTint: GLASS_TINT_CEILING - next + 1 } : {}),
    });
  };
  const words =
    over === "scenery"
      ? "How much of the background shows through the side panels."
      : `How much of your wallpaper shows through the ${area === "window" || (area === "off" && whole) ? "window" : "sidebar"}.`;
  // The stylesheet knows when a chosen glass is not drawn, and swaps the two. As
  // a line of its own the reason fell out of the row, under its control. Over
  // the scenery the page draws it, and knows.
  const description: ReactNode = unavailable ? (
    offNote
  ) : area === "off" || over === "scenery" ? (
    words
  ) : (
    <>
      <span className="settings-view__effective-words">{words}</span>
      <span className="settings-view__effective-note" data-visible-when-material="opaque">
        {offNote}
      </span>
    </>
  );
  return (
    <>
      <SettingRow
        description={description}
        focused={props.focusedSetting === "glass-tint"}
        label="Glass"
        scope="app"
        settingId="glass-tint"
      >
        <SliderField
          aria-label="Glass"
          className="settings-view__range"
          disabled={unavailable || theme?.draft === undefined}
          format={(value) => `${String(Math.round((100 * value) / most))}%`}
          max={most}
          min={0}
          onChange={(event) => setAmount(Number(event.currentTarget.value))}
          step={1}
          value={amount}
        />
      </SettingRow>
      {area === "off" || over === "scenery" ? null : (
        <SettingRow
          focused={props.focusedSetting === "sidebar-material"}
          label="Glass area"
          scope="app"
          settingId="sidebar-material"
        >
          <OctantToggleGroup<Exclude<GlassArea, "off">>
            aria-label="Glass area"
            onValueChange={([next]) => {
              if (next !== undefined && next !== area) showThrough(true, next === "window");
            }}
            value={[area]}
          >
            <OctantToggleGroupItem value="sidebar">Sidebar</OctantToggleGroupItem>
            <OctantToggleGroupItem value="window">Whole window</OctantToggleGroupItem>
          </OctantToggleGroup>
        </SettingRow>
      )}
    </>
  );
}
