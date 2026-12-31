import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_SETTINGS,
  decodeSidebarBackground,
  decodeThemeSettings,
  type SidebarBackground,
  type ThemeSettings,
} from "@octant/contracts/theme";
import {
  DEFAULT_CHARACTER_SET,
  cleanCharacterSet,
  enforceSidebarBackgroundAccessibility,
  resolveEffectiveSidebarBackground,
  resolveEffectiveThemeMode,
  resolveTypographyFallback,
  resolveVibrancyOverlayAdjustment,
  resolveAppBackground,
} from "./themePolicy";

const baseSettings: ThemeSettings = {
  ...DEFAULT_THEME_SETTINGS,
  mode: "system",
  density: "comfortable",
  translucency: "translucent",
  fontSmoothing: "auto",
  timestampFormat: "24h",
  typography: {
    ui: { family: "Inter", size: 13, weight: 400 },
    editor: { family: "JetBrains Mono", size: 13, weight: 400, lineHeight: 1.5, ligatures: true },
    terminal: {
      family: "JetBrains Mono",
      size: 12,
      weight: 400,
      lineHeight: 1.4,
      ligatures: false,
    },
  },
  semanticOverrides: [],
  increasedContrast: false,
  reducedMotion: false,
  reducedTransparency: false,
};

describe("theme policy", () => {
  it("resolves system mode from the system color preference", () => {
    expect(resolveEffectiveThemeMode(baseSettings, true)).toBe("dark");
    expect(resolveEffectiveThemeMode(baseSettings, false)).toBe("light");
  });

  it("resolves explicit modes regardless of system preference", () => {
    expect(resolveEffectiveThemeMode({ ...baseSettings, mode: "dark" }, false)).toBe("dark");
    expect(resolveEffectiveThemeMode({ ...baseSettings, mode: "light" }, true)).toBe("light");
  });

  it("keeps typography unchanged when every declared family is available", () => {
    const resolved = resolveTypographyFallback(baseSettings.typography, [
      "Inter",
      "JetBrains Mono",
    ]);
    expect(resolved).toEqual(baseSettings.typography);
  });

  it("falls back to a safe monospace stack when the editor font is missing", () => {
    const resolved = resolveTypographyFallback(baseSettings.typography, ["Inter"]);
    expect(resolved.editor.family).toMatch(/monospace/i);
    expect(resolved.terminal.family).toMatch(/monospace/i);
    expect(resolved.ui.family).toBe("Inter");
  });

  it("keeps a stack that ends in a generic keyword even when no named family is available", () => {
    const resolved = resolveTypographyFallback(
      {
        ...baseSettings.typography,
        ui: { ...baseSettings.typography.ui, family: "CustomFont, sans-serif" },
      },
      [],
    );
    expect(resolved.ui.family).toBe("CustomFont, sans-serif");
  });

  it("falls back to a safe ui stack when the ui font is missing and has no generic keyword", () => {
    const resolved = resolveTypographyFallback(
      {
        ...baseSettings.typography,
        ui: { ...baseSettings.typography.ui, family: "CustomFont" },
      },
      [],
    );
    expect(resolved.ui.family).toMatch(/system-ui|sans-serif/);
  });
});

interface MakeBgInput {
  readonly kind?: "preset" | "custom" | "none";
  readonly presetId?: string;
  readonly backgroundId?: string;
  readonly overlayColor?: string;
  readonly overlayOpacity?: number;
  readonly vibrancyMode?: "off" | "subtle" | "strong";
}

describe("sidebar background accessibility policy", () => {
  const bgBaseSettings = {
    mode: "system",
    density: "comfortable",
    translucency: "translucent",
    fontSmoothing: "auto",
    timestampFormat: "24h",
    typography: {
      ui: { family: "Inter", size: 13 },
      editor: { family: "JetBrains Mono", size: 13, lineHeight: 1.5, ligatures: true },
      terminal: { family: "JetBrains Mono", size: 12, lineHeight: 1.4, ligatures: false },
    },
    semanticOverrides: [],
    increasedContrast: false,
    reducedMotion: false,
    reducedTransparency: false,
  } as const;

  function makeSettings(bg: MakeBgInput): ReturnType<typeof decodeThemeSettings> {
    const kind = bg.kind ?? "none";
    const input: Record<string, unknown> = {
      kind,
      overlayColor: bg.overlayColor ?? "#1a1a1c",
      overlayOpacity: bg.overlayOpacity ?? 60,
      vibrancyMode: bg.vibrancyMode ?? "off",
    };
    if (kind === "preset") input.presetId = bg.presetId ?? "gradient-aurora";
    if (kind === "custom")
      input.backgroundId = bg.backgroundId ?? "00000000-0000-4000-8000-000000000b01";
    const sidebarBackground: SidebarBackground = decodeSidebarBackground(input);
    return decodeThemeSettings({ ...bgBaseSettings, sidebarBackground });
  }

  it("reduced transparency disables background and vibrancy", () => {
    const enforced = enforceSidebarBackgroundAccessibility({
      ...makeSettings({ kind: "preset", presetId: "gradient-aurora", vibrancyMode: "strong" }),
      reducedTransparency: true,
    });
    expect(enforced.sidebarBackground.kind).toBe("none");
    expect(enforced.sidebarBackground.vibrancyMode).toBe("off");
    expect(enforced.sidebarBackground.overlayOpacity).toBe(100);
  });

  it("increased contrast clamps overlay opacity to at least 80", () => {
    const enforced = enforceSidebarBackgroundAccessibility({
      ...makeSettings({ kind: "preset", overlayOpacity: 40 }),
      increasedContrast: true,
    });
    expect(enforced.sidebarBackground.kind).toBe("preset");
    expect(enforced.sidebarBackground.overlayOpacity).toBe(80);
  });

  it("increased contrast leaves high opacity unchanged", () => {
    const enforced = enforceSidebarBackgroundAccessibility({
      ...makeSettings({ kind: "preset", overlayOpacity: 90 }),
      increasedContrast: true,
    });
    expect(enforced.sidebarBackground.overlayOpacity).toBe(90);
  });

  it("reduced motion is a no-op for static V1 presets", () => {
    const settings = makeSettings({ kind: "preset", presetId: "gradient-aurora" });
    const enforced = enforceSidebarBackgroundAccessibility({ ...settings, reducedMotion: true });
    expect(enforced.sidebarBackground).toEqual(settings.sidebarBackground);
  });

  it("no accessibility flags leaves settings unchanged", () => {
    const settings = makeSettings({ kind: "preset", overlayOpacity: 50, vibrancyMode: "subtle" });
    expect(enforceSidebarBackgroundAccessibility(settings).sidebarBackground).toEqual(
      settings.sidebarBackground,
    );
  });
});

describe("resolveVibrancyOverlayAdjustment", () => {
  it("off makes no adjustment", () => {
    expect(resolveVibrancyOverlayAdjustment("off", 60)).toBe(60);
  });

  it("subtle reduces opacity by 15", () => {
    expect(resolveVibrancyOverlayAdjustment("subtle", 60)).toBe(45);
  });

  it("strong reduces opacity by 30", () => {
    expect(resolveVibrancyOverlayAdjustment("strong", 60)).toBe(30);
  });

  it("clamps to zero", () => {
    expect(resolveVibrancyOverlayAdjustment("strong", 10)).toBe(0);
    expect(resolveVibrancyOverlayAdjustment("subtle", 5)).toBe(0);
  });
});

describe("resolveEffectiveSidebarBackground", () => {
  const bgBaseSettings = {
    mode: "system",
    density: "comfortable",
    translucency: "translucent",
    fontSmoothing: "auto",
    timestampFormat: "24h",
    typography: {
      ui: { family: "Inter", size: 13 },
      editor: { family: "JetBrains Mono", size: 13, lineHeight: 1.5, ligatures: true },
      terminal: { family: "JetBrains Mono", size: 12, lineHeight: 1.4, ligatures: false },
    },
    semanticOverrides: [],
    increasedContrast: false,
    reducedMotion: false,
    reducedTransparency: false,
  } as const;

  function makeSettings(bg: MakeBgInput): ReturnType<typeof decodeThemeSettings> {
    const kind = bg.kind ?? "none";
    const input: Record<string, unknown> = {
      kind,
      overlayColor: bg.overlayColor ?? "#1a1a1c",
      overlayOpacity: bg.overlayOpacity ?? 60,
      vibrancyMode: bg.vibrancyMode ?? "off",
    };
    if (kind === "preset") input.presetId = bg.presetId ?? "gradient-aurora";
    if (kind === "custom")
      input.backgroundId = bg.backgroundId ?? "00000000-0000-4000-8000-000000000b01";
    const sidebarBackground: SidebarBackground = decodeSidebarBackground(input);
    return decodeThemeSettings({ ...bgBaseSettings, sidebarBackground });
  }

  it("applies vibrancy overlay adjustment after accessibility", () => {
    const settings = makeSettings({
      kind: "preset",
      presetId: "gradient-aurora",
      overlayOpacity: 60,
      vibrancyMode: "strong",
    });
    const resolved = resolveEffectiveSidebarBackground(settings, true);
    expect(resolved.overlayOpacity).toBe(30);
    expect(resolved.backgroundCss).toBeTruthy();
  });

  it("increased contrast floor wins over vibrancy reduction", () => {
    const settings = {
      ...makeSettings({ kind: "preset", overlayOpacity: 85, vibrancyMode: "strong" }),
      increasedContrast: true,
    };
    const resolved = resolveEffectiveSidebarBackground(settings, true);
    // 85 (already >= 80), then strong reduces by 30 -> 55, then re-clamped to >= 80 -> 80.
    // The increased-contrast floor always wins over vibrancy reduction.
    expect(resolved.overlayOpacity).toBe(80);
  });
});

describe("application background policy", () => {
  const resolvedDefaults = {
    photoOpacity: 0.42,
    scope: "welcome",
    coversSidebar: false,
    backgroundUrl: null,
    backgroundStillUrl: null,
    backgroundLightUrl: null,
    backgroundAnimated: false,
    effect: { kind: "none", cell: 3, levels: 8 },
  };
  const photoId = "00000000-0000-4000-8000-000000000b01";

  it("draws nothing for a ground saved as the retired dot pattern, whatever its motion", () => {
    for (const motion of [undefined, "still", "pulse", "wave"] as const) {
      expect(
        resolveAppBackground({
          ...baseSettings,
          appBackground: {
            ...baseSettings.appBackground,
            kind: "theme",
            ...(motion === undefined ? {} : { motion }),
          },
        }),
      ).toEqual({ ...resolvedDefaults, kind: "none", backgroundId: null });
    }
  });

  it("keeps a photo under reduced motion and hands its image id and strength to the renderer", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      reducedMotion: true,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "photo",
        backgroundId: photoId as never,
        photoOpacity: 70,
      },
    };
    expect(resolveAppBackground(settings)).toEqual({
      ...resolvedDefaults,
      kind: "photo",
      backgroundId: photoId,
      photoOpacity: 0.7,
      // A photo saved before the effect choice keeps its original print.
      effect: { kind: "dither", cell: 2, levels: 4 },
    });
  });

  it("resolves a built-in workspace background to its still or animated asset", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "builtin",
        presetId: "perspective-dot-plane-animated",
      },
    };
    expect(resolveAppBackground(settings)).toEqual({
      ...resolvedDefaults,
      kind: "builtin",
      backgroundId: "perspective-dot-plane-animated",
      backgroundUrl: "zen-backgrounds/perspective-dot-plane-dark.webp",
      backgroundStillUrl: "zen-backgrounds/perspective-dot-plane.jpg",
      backgroundAnimated: true,
    });
    expect(resolveAppBackground({ ...settings, reducedMotion: true })).toMatchObject({
      backgroundUrl: "zen-backgrounds/perspective-dot-plane.jpg",
      backgroundStillUrl: "zen-backgrounds/perspective-dot-plane.jpg",
      backgroundAnimated: false,
    });
  });

  it("pulses the character field, holds it still under reduced motion, and drops it for increased contrast", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, kind: "characters", effect: "dither" },
    };
    expect(resolveAppBackground(settings)).toEqual({
      ...resolvedDefaults,
      kind: "characters",
      characters: { characterSet: DEFAULT_CHARACTER_SET, density: 50, speed: 50, pattern: "cycle" },
      backgroundId: null,
      backgroundAnimated: true,
    });
    expect(resolveAppBackground(settings, true)).toMatchObject({
      kind: "characters",
      backgroundAnimated: false,
    });
    expect(resolveAppBackground({ ...settings, increasedContrast: true }).kind).toBe("none");
  });

  it("cleans typed characters and refuses what the field cannot draw", () => {
    expect(cleanCharacterSet(" 0 1 1 0 ")).toEqual({ status: "ok", characterSet: "01" });
    expect(cleanCharacterSet("·•●")).toEqual({ status: "ok", characterSet: "·•●" });
    expect(cleanCharacterSet("  ")).toEqual({ status: "refused", reason: "empty" });
    expect(cleanCharacterSet("a😀")).toEqual({ status: "refused", reason: "unsupported" });
    expect(cleanCharacterSet("a\u202e")).toEqual({ status: "refused", reason: "unsupported" });
    expect(cleanCharacterSet("a\u0007")).toEqual({ status: "refused", reason: "unsupported" });
    const many = Array.from({ length: 65 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join("");
    expect(cleanCharacterSet(many)).toEqual({ status: "refused", reason: "too-long" });
  });

  it("gives the character field the default set, density and speed, and carries a person's own", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, kind: "characters" },
    };
    expect(resolveAppBackground(settings).characters).toEqual({
      characterSet: DEFAULT_CHARACTER_SET,
      density: 50,
      speed: 50,
      pattern: "cycle",
    });
    const own = resolveAppBackground({
      ...settings,
      appBackground: {
        ...settings.appBackground,
        characterSet: "01",
        characterDensity: 80,
        characterSpeed: 0,
        characterPattern: "rings",
      },
    });
    expect(own.characters).toEqual({
      characterSet: "01",
      density: 80,
      speed: 0,
      pattern: "rings",
    });
    expect(own.backgroundAnimated).toBe(false);
  });

  it("moves the dithered pixel field unless a person chose Still or reduced motion holds it", () => {
    const { scene: _scene, ...withoutScene } = baseSettings.appBackground;
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...withoutScene,
        kind: "pixels",
        effectCell: 4,
        effectTones: 5,
      },
    };
    expect(resolveAppBackground(settings)).toEqual({
      ...resolvedDefaults,
      kind: "pixels",
      backgroundId: null,
      backgroundAnimated: true,
      // The field is always printed: dither unless a person picked plain pixels.
      effect: { kind: "dither", cell: 4, levels: 5 },
      // A row saved before scenes existed draws Drift.
      scene: "drift",
    });
    const still = {
      ...settings,
      appBackground: { ...settings.appBackground, motion: "still" as const },
    };
    expect(resolveAppBackground(still).backgroundAnimated).toBe(false);
    expect(resolveAppBackground(settings, true).backgroundAnimated).toBe(false);
    const pixelate = {
      ...settings,
      appBackground: { ...settings.appBackground, effect: "pixelate" as const },
    };
    expect(resolveAppBackground(pixelate).effect.kind).toBe("pixelate");
    expect(resolveAppBackground({ ...settings, increasedContrast: true }).kind).toBe("none");
  });

  it("draws the scene a pixel ground chose, and falls back to Drift for a picture it has no photo for", () => {
    const pixels = (extra: Record<string, unknown>): ThemeSettings => ({
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, kind: "pixels", ...extra } as never,
    });
    expect(resolveAppBackground(pixels({ scene: "ridges" }))).toMatchObject({
      kind: "pixels",
      scene: "ridges",
      backgroundId: null,
    });
    expect(resolveAppBackground(pixels({ scene: "picture", backgroundId: photoId }))).toMatchObject(
      { scene: "picture", backgroundId: photoId },
    );
    expect(resolveAppBackground(pixels({ scene: "picture" }))).toMatchObject({
      scene: "drift",
      backgroundId: null,
    });
    expect(
      resolveAppBackground({
        ...baseSettings,
        appBackground: { ...baseSettings.appBackground, kind: "characters" },
      }).scene,
    ).toBeUndefined();
  });

  it("waves a printed picture only when a person chose Wave, and never under reduced motion", () => {
    const printed: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "photo",
        backgroundId: photoId as never,
        effect: "dither",
      },
    };
    // A print saved before motion existed stays still.
    expect(resolveAppBackground(printed).backgroundAnimated).toBe(false);
    const waving = {
      ...printed,
      appBackground: { ...printed.appBackground, motion: "wave" as const },
    };
    expect(resolveAppBackground(waving).backgroundAnimated).toBe(true);
    expect(resolveAppBackground(waving, true).backgroundAnimated).toBe(false);
    // A picture shown as it is has no cells to move.
    const plain = {
      ...waving,
      appBackground: { ...waving.appBackground, effect: "none" as const },
    };
    expect(resolveAppBackground(plain).backgroundAnimated).toBe(false);
    // Characters stay still, and are never printed smaller than a glyph can read.
    const ascii = {
      ...waving,
      appBackground: { ...waving.appBackground, effect: "ascii" as const, effectCell: 3 },
    };
    expect(resolveAppBackground(ascii).backgroundAnimated).toBe(false);
    expect(resolveAppBackground(ascii).effect).toEqual({ kind: "ascii", cell: 14, levels: 8 });
    // The pixel field has no characters, so it keeps the size its cells were given.
    expect(
      resolveAppBackground({ ...ascii, appBackground: { ...ascii.appBackground, kind: "pixels" } })
        .effect,
    ).toEqual({ kind: "dither", cell: 3, levels: 8 });
  });

  it("holds the character field still when a person chose Still", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, kind: "characters", motion: "still" },
    };
    expect(resolveAppBackground(settings).backgroundAnimated).toBe(false);
  });

  it("lets the flowing field drift unless a person chose Still, reduced motion holds it, or increased contrast turns it off", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, kind: "flowing", effect: "dither" },
    };
    expect(resolveAppBackground(settings)).toEqual({
      ...resolvedDefaults,
      kind: "flowing",
      backgroundId: null,
      backgroundAnimated: true,
    });
    const still = {
      ...settings,
      appBackground: { ...settings.appBackground, motion: "still" as const },
    };
    expect(resolveAppBackground(still).backgroundAnimated).toBe(false);
    expect(resolveAppBackground(settings, true).backgroundAnimated).toBe(false);
    expect(resolveAppBackground({ ...settings, reducedMotion: true }).backgroundAnimated).toBe(
      false,
    );
    expect(resolveAppBackground({ ...settings, increasedContrast: true }).kind).toBe("none");
  });

  it.each(["soft-glow", "signal"] as const)(
    "hands %s its light-theme picture beside the dark one",
    (presetId) => {
      const settings: ThemeSettings = {
        ...baseSettings,
        appBackground: { ...baseSettings.appBackground, kind: "builtin", presetId },
      };
      expect(resolveAppBackground(settings)).toMatchObject({
        kind: "builtin",
        backgroundUrl: `zen-backgrounds/${presetId}.jpg`,
        backgroundLightUrl: `zen-backgrounds/${presetId}-light.jpg`,
      });
    },
  );

  it("shows a photo plain when it was saved without the print", () => {
    const settings: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "photo",
        backgroundId: photoId as never,
        photoDithered: false,
      },
    };
    expect(resolveAppBackground(settings).effect.kind).toBe("none");
  });

  it("prints a picture through the chosen effect", () => {
    const walnut: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "builtin",
        presetId: "warm-walnut-planks",
        effect: "pixelate",
        effectCell: 6,
      },
    };
    expect(resolveAppBackground(walnut).effect).toEqual({ kind: "pixelate", cell: 6, levels: 8 });
    const dithered = resolveAppBackground({
      ...walnut,
      appBackground: { ...walnut.appBackground, effect: "dither", effectTones: 4 },
    });
    expect(dithered.effect).toEqual({ kind: "dither", cell: 6, levels: 4 });
  });

  it("runs under the sidebar whenever the ground is behind everything, and not otherwise", () => {
    const everywhere = resolveAppBackground({
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, scope: "everywhere", coversSidebar: true },
    });
    expect(everywhere.scope).toBe("everywhere");
    expect(everywhere.coversSidebar).toBe(true);
    const welcomeOnly = resolveAppBackground({
      ...baseSettings,
      appBackground: { ...baseSettings.appBackground, scope: "welcome", coversSidebar: true },
    });
    expect(welcomeOnly.coversSidebar).toBe(false);
  });

  it("turns the ground off under increased contrast and when a person chose none", () => {
    const walnut: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "builtin",
        presetId: "warm-walnut-planks",
      },
    };
    expect(resolveAppBackground({ ...walnut, increasedContrast: true })).toEqual({
      ...resolvedDefaults,
      kind: "none",
      backgroundId: null,
    });
    expect(
      resolveAppBackground({
        ...baseSettings,
        appBackground: { ...baseSettings.appBackground, kind: "none" },
      }).kind,
    ).toBe("none");
  });
});
