import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ThemeController } from "../theme/useThemeController";
import { GlassSettings, glassAreaOf } from "./GlassSettings";

const OFF_NOTE = "Glass is off because this system draws windows solid.";

type Materials = Pick<
  ReturnType<typeof defaultShellSettings>,
  "sidebarMaterial" | "workspaceMaterial"
>;

const GLASS_SIDEBAR: Materials = { sidebarMaterial: "system", workspaceMaterial: "opaque" };
const GLASS_WINDOW: Materials = { sidebarMaterial: "system", workspaceMaterial: "system" };
const NO_GLASS: Materials = { sidebarMaterial: "opaque", workspaceMaterial: "opaque" };

function open(
  options: {
    readonly materials?: Materials;
    readonly draft?: Partial<ThemeSettings>;
    readonly vibrancyMode?: "off" | "subtle" | "strong";
  } & Partial<Pick<ComponentProps<typeof GlassSettings>, "mode" | "over" | "unavailable">> = {},
) {
  const sidebarBackground = {
    ...DEFAULT_THEME_SETTINGS.sidebarBackground,
    vibrancyMode: options.vibrancyMode ?? ("subtle" as const),
  };
  const applyPatch = vi.fn(async () => true);
  const onSettingsChange = vi.fn();
  const draft = { ...DEFAULT_THEME_SETTINGS, ...options.draft, sidebarBackground };
  render(
    <GlassSettings
      mode={options.mode ?? "dark"}
      offNote={OFF_NOTE}
      onSettingsChange={onSettingsChange}
      over={options.over ?? "desktop"}
      settings={options.materials ?? GLASS_SIDEBAR}
      sidebarBackground={sidebarBackground}
      theme={{ draft, applyPatch } as unknown as ThemeController}
      unavailable={options.unavailable ?? false}
    />,
  );
  return { applyPatch, onSettingsChange, sidebarBackground };
}

const slider = () => screen.getByRole("slider", { name: "Glass" });
const slideTo = (value: number) => fireEvent.change(slider(), { target: { value: String(value) } });

describe("GlassSettings", () => {
  it.each([
    ["dark", 17, "37%"],
    ["light", 26, "57%"],
  ] as const)(
    "starts %s where the window already stands, until a person moves it",
    (mode, at, said) => {
      open({ mode });
      expect(slider()).toHaveValue(String(at));
      expect(slider()).toHaveAttribute("aria-valuetext", said);
    },
  );

  it("shows more of the wallpaper the further it is moved, ending at the thinnest coat text can stand", () => {
    const { applyPatch, onSettingsChange } = open({ draft: { glassTint: 60 as never } });
    expect(slider()).toHaveValue("31");
    slideTo(1);
    expect(applyPatch).toHaveBeenLastCalledWith({ glassTint: 90 });
    slideTo(46);
    expect(applyPatch).toHaveBeenLastCalledWith({ glassTint: 45 });
    // The window was glass already, so nothing else changes.
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("turns the glass off at its first step, keeping the amount and the area for when it is back", () => {
    const { applyPatch, onSettingsChange, sidebarBackground } = open({ materials: GLASS_WINDOW });
    slideTo(0);
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      sidebarMaterial: "opaque",
      workspaceMaterial: "system",
    });
    expect(applyPatch).toHaveBeenLastCalledWith({
      sidebarBackground: { ...sidebarBackground, vibrancyMode: "off" },
    });
  });

  it("turns the glass on again from nothing, where the shell and the theme both had it off", () => {
    const { applyPatch, onSettingsChange, sidebarBackground } = open({
      materials: NO_GLASS,
      vibrancyMode: "off",
    });
    expect(slider()).toHaveValue("0");
    expect(slider()).toHaveAttribute("aria-valuetext", "0%");
    expect(screen.queryByRole("group", { name: "Glass area" })).toBeNull();
    slideTo(20);
    expect(onSettingsChange).toHaveBeenLastCalledWith(GLASS_SIDEBAR);
    expect(applyPatch).toHaveBeenLastCalledWith({
      sidebarBackground: { ...sidebarBackground, vibrancyMode: "subtle" },
      glassTint: 71,
    });
  });

  it("puts the glass in the sidebar or the whole window, and says which", async () => {
    const user = userEvent.setup();
    const { applyPatch, onSettingsChange } = open();
    expect(screen.getByText(/shows through the sidebar\.$/)).toBeVisible();
    const area = within(screen.getByRole("group", { name: "Glass area" }));
    expect(area.getByRole("button", { name: "Sidebar" })).toHaveAttribute("aria-pressed", "true");
    await user.click(area.getByRole("button", { name: "Whole window" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith(GLASS_WINDOW);
    expect(applyPatch).not.toHaveBeenCalled();
  });

  it("says why there is none in a window that cannot draw it, and leaves the saved choice alone", () => {
    const { applyPatch, onSettingsChange } = open({ materials: GLASS_WINDOW, unavailable: true });
    expect(slider()).toBeDisabled();
    expect(slider()).toHaveValue("0");
    expect(screen.getByText(OFF_NOTE)).toBeVisible();
    expect(screen.queryByRole("group", { name: "Glass area" })).toBeNull();
    expect(applyPatch).not.toHaveBeenCalled();
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("says how much of the scenery the side panels let through where it lies behind them, with no area to choose", () => {
    const { applyPatch } = open({ over: "scenery", materials: GLASS_WINDOW });
    expect(
      screen.getByText("How much of the background shows through the side panels."),
    ).toBeVisible();
    expect(screen.queryByRole("group", { name: "Glass area" })).toBeNull();
    // The page draws this glass itself, so no window is drawn solid instead.
    expect(screen.queryByText(OFF_NOTE)).toBeNull();
    slideTo(46);
    expect(applyPatch).toHaveBeenLastCalledWith({ glassTint: 45 });
  });

  it("holds the reason ready in the row for a window that is drawn solid for now", () => {
    open();
    const note = screen.getByText(OFF_NOTE);
    // The stylesheet swaps the two sentences, so the row keeps its two columns.
    expect(note).toHaveClass("settings-view__effective-note");
    expect(note).toHaveAttribute("data-visible-when-material", "opaque");
    expect(note.closest(".setrow-hint")).not.toBeNull();
  });
});

describe("glassAreaOf", () => {
  const sidebarBackground = DEFAULT_THEME_SETTINGS.sidebarBackground;
  it.each([
    ["the sidebar", GLASS_SIDEBAR, "subtle", false, "sidebar"],
    ["the whole window", GLASS_WINDOW, "strong", false, "window"],
    ["nothing when the shell is solid", NO_GLASS, "subtle", false, "off"],
    ["nothing when the theme has it off", GLASS_WINDOW, "off", false, "off"],
    ["nothing in a window that cannot draw it", GLASS_WINDOW, "subtle", true, "off"],
  ] as const)("is %s", (_, settings, vibrancyMode, unavailable, area) => {
    expect(
      glassAreaOf({
        settings,
        sidebarBackground: { ...sidebarBackground, vibrancyMode },
        unavailable,
      }),
    ).toBe(area);
  });
});
