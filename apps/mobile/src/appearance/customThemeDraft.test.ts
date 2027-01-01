import { describe, expect, it, vi } from "vitest";

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/groundPrint")),
}));

import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  type MobileThemePresetId,
} from "../../design-system";
import { MOBILE_THEME_PRESETS } from "../../design-system/tokens";
import { DEFAULT_APPEARANCE, type AppearancePreferences } from "./AppearanceStore";
import { draftFromLook, harmonises, sameTheme, surpriseTheme } from "./customThemeDraft";
import { themeGroups } from "./lookOptions";

function draft(presetId: MobileThemePresetId, more: Partial<AppearancePreferences> = {}) {
  const preferences = { ...DEFAULT_APPEARANCE, ...more, themePresetId: presetId };
  return draftFromLook({
    id: "new",
    preferences,
    colors: colorsForScheme("dark", preferences.accentStyle, undefined, { presetId }),
    scheme: "dark",
  });
}

describe("a new theme", () => {
  it("starts from the colours and background the phone shows now", () => {
    expect(draft("iris").accent).toMatch(/violet|indigo/);
    expect(draft("carbon")).toMatchObject({ accent: "mono", picture: "landscape-ridges" });
    expect(draft("forest", { picture: "pattern-topo" })).toMatchObject({
      surfaceTone: expect.stringMatching(/pine|sage/),
      picture: "pattern-topo",
      name: "",
    });
  });

  it("starts from the made theme in use, and leaves a photo out", () => {
    const active = { ...draft("iris"), id: "mine", name: "Mine", surfaceTone: "ocean" } as const;
    const next = draft("carbon", {
      customThemes: [active],
      activeCustomThemeId: "mine",
      picture: "custom",
      customImageUri: "file:///a.jpg",
    });
    expect(next).toMatchObject({ id: "new", name: "", surfaceTone: "ocean", picture: "plain" });
  });
});

describe("Surprise me", () => {
  it("never repeats what is there, keeps the name, and picks colours that go together", () => {
    // A small generator with a fixed start, so a failure can be repeated.
    let seed = 7;
    const random = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    let current = { ...draft("cobalt"), name: "My own name" };
    const seen = new Set<string>();
    for (let turn = 0; turn < 300; turn += 1) {
      const next = surpriseTheme(current, random);
      expect(next.name).toBe("My own name");
      expect(next.surfaceStyle).toBe(current.surfaceStyle);
      expect(next.surfaceTone).not.toBe(current.surfaceTone);
      expect(next.accent).not.toBe(current.accent);
      expect(next.picture).not.toBe(current.picture);
      expect(sameTheme(next, current)).toBe(false);
      const tone = CUSTOM_SURFACE_TONES.find((option) => option.id === next.surfaceTone);
      const accent = CUSTOM_ACCENT_OPTIONS.find((option) => option.id === next.accent);
      expect(tone && accent && harmonises(tone, accent), `${tone?.id} ${accent?.id}`).toBe(true);
      seen.add(`${next.surfaceTone} ${next.accent} ${next.picture}`);
      current = next;
    }
    expect(seen.size).toBeGreaterThan(200);
  });
});

describe("the list of themes", () => {
  it("holds every built-in theme once when all are shown", () => {
    const ids = themeGroups(true, undefined).flatMap((group) => group.themes.map(({ id }) => id));
    expect([...ids].sort()).toEqual(MOBILE_THEME_PRESETS.map((preset) => String(preset.id)).sort());
  });
});
