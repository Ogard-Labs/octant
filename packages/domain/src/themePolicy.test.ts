import { describe, expect, it } from "vitest";
import {
  AppBackgroundLandscape,
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  decodeSidebarBackground,
  decodeThemeSettings,
  type AppBackground,
  type SidebarBackground,
  type ThemeSettings,
} from "@octant/contracts/theme";
import {
  ZEN_BUILTIN_BACKGROUNDS,
  ZenBuiltinBackgroundId,
  type ZenDots,
  type ZenScene,
} from "@octant/contracts/zen";
import {
  currentAppBackground,
  earlierBackground,
  enforceSidebarBackgroundAccessibility,
  keepingLater,
  rememberingEarlier,
  resolveEffectiveSidebarBackground,
  resolveEffectiveThemeMode,
  resolveTypographyFallback,
  resolveVibrancyOverlayAdjustment,
  resolveAppBackground,
  resolveZenScene,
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
    scope: "everywhere",
    coversSidebar: true,
    backgroundUrl: null,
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

  const builtin = (presetId: ZenBuiltinBackgroundId): ThemeSettings => ({
    ...baseSettings,
    appBackground: { ...baseSettings.appBackground, kind: "builtin", presetId, motion: "wave" },
  });

  it("resolves a built-in picture to its two prints, with nothing in it that moves", () => {
    expect(resolveAppBackground(builtin("tide"))).toEqual({
      ...resolvedDefaults,
      kind: "builtin",
      backgroundId: "tide",
      backgroundUrl: "zen-backgrounds/tide.jpg",
      backgroundLightUrl: "zen-backgrounds/tide-light.jpg",
    });
  });

  it("draws Signal for a picture Octant no longer has", () => {
    const kept = new Set<string>(ZEN_BUILTIN_BACKGROUNDS.map(({ id }) => id));
    const retired = ZenBuiltinBackgroundId.literals.filter((id) => !kept.has(id));
    expect(retired).toContain("waving-dot-field-light-animated");
    for (const presetId of retired) {
      const settings = builtin(presetId);
      expect(currentAppBackground(settings.appBackground)).toEqual({
        ...settings.appBackground,
        presetId: "signal",
      });
      expect(resolveAppBackground(settings)).toMatchObject({
        backgroundId: "signal",
        backgroundUrl: "zen-backgrounds/signal.jpg",
      });
    }
  });

  it("draws the scene of a Zen space as the ground draws it, in its dots, and moves it unless it is held", () => {
    const scene = (name: ZenScene, dots: ZenDots = "medium", still = false) =>
      ({ kind: "scene", scene: name, dots, still }) as const;
    const look = { mono: false, reducedMotion: false };
    for (const kind of AppBackgroundLandscape.literals)
      expect(resolveZenScene(scene(kind), look)).toMatchObject({
        kind: "pixels",
        scene: kind,
        landscape: { kind, strength: 1, grey: false },
        effect: { kind: "dither", cell: 4, levels: 8 },
      });
    expect(resolveZenScene(scene("orbit", "coarse"), { ...look, mono: true })).toMatchObject({
      landscape: { kind: "orbit", grey: true },
      effect: { cell: 6 },
    });
    expect(resolveZenScene(scene("burst", "coarse"), look)).toMatchObject({
      kind: "pixels",
      scene: "burst",
      effect: { kind: "dither", cell: 5, levels: 4 },
    });
    expect(resolveZenScene(scene("flowing"), look).kind).toBe("flowing");
    for (const name of ["burst", "drift", "flowing"] as const) {
      expect(resolveZenScene(scene(name), look).backgroundAnimated).toBe(true);
      expect(resolveZenScene(scene(name, "medium", true), look).backgroundAnimated).toBe(false);
      expect(
        resolveZenScene(scene(name), { ...look, reducedMotion: true }).backgroundAnimated,
      ).toBe(false);
    }
  });

  it("draws a saved field of characters as the pixel ground, in the same place", () => {
    const saved = {
      ...baseSettings.appBackground,
      kind: "characters" as const,
      scope: "everywhere" as const,
      photoOpacity: 40,
      characterSet: "01",
      characterDensity: 80,
      effect: "ascii" as const,
      effectCell: 18,
    };
    expect(resolveAppBackground({ ...baseSettings, appBackground: saved })).toEqual({
      ...resolvedDefaults,
      kind: "pixels",
      scene: "ridges",
      landscape: { kind: "ridges", strength: 1, grey: false },
      backgroundId: null,
      backgroundAnimated: true,
      scope: "everywhere",
      coversSidebar: true,
      photoOpacity: 0.4,
      effect: { kind: "dither", cell: 4, levels: 8 },
    });
    // A field that was a texture and not a place still moves, unless Still held it.
    const drift = { ...saved, scene: "drift" as const };
    expect(resolveAppBackground({ ...baseSettings, appBackground: drift }).backgroundAnimated).toBe(
      true,
    );
    expect(
      resolveAppBackground({ ...baseSettings, appBackground: { ...drift, motion: "still" } })
        .backgroundAnimated,
    ).toBe(false);
  });

  it("brings back the pixel ground a person had before they chose characters", () => {
    const saved = {
      ...baseSettings.appBackground,
      kind: "characters" as const,
      scene: "picture" as const,
      remembered: {
        pixels: {
          backgroundId: photoId as never,
          print: { effect: "pixelate" as const, effectCell: 6, effectTones: 4 },
        },
      },
    };
    expect(currentAppBackground(saved)).toMatchObject({
      kind: "pixels",
      scene: "picture",
      backgroundId: photoId,
      effect: "pixelate",
      effectCell: 6,
      effectTones: 4,
    });
  });

  it("keeps characters that stood still standing still as pixels", () => {
    const saved = {
      ...baseSettings.appBackground,
      kind: "characters" as const,
      scene: "ridges" as const,
    };
    const ground = (characterSpeed: number) => ({
      ...baseSettings,
      appBackground: { ...saved, characterSpeed },
    });
    expect(resolveAppBackground(ground(0)).backgroundAnimated).toBe(false);
    expect(resolveAppBackground(ground(50)).backgroundAnimated).toBe(true);
  });

  it("dithers a picture that was printed in characters, with cells a dither can use", () => {
    const saved = {
      ...baseSettings.appBackground,
      kind: "photo" as const,
      backgroundId: photoId as never,
      effect: "ascii" as const,
      effectCell: 18,
      effectTones: 5,
    };
    expect(resolveAppBackground({ ...baseSettings, appBackground: saved })).toMatchObject({
      kind: "photo",
      backgroundId: photoId,
      effect: { kind: "dither", cell: 3, levels: 5 },
    });
    expect(currentAppBackground({ ...saved, effectCell: 4 })).toMatchObject({
      effect: "dither",
      effectCell: 4,
    });
  });

  it("leaves every other saved ground as it is", () => {
    const saved = {
      ...baseSettings.appBackground,
      kind: "photo" as const,
      backgroundId: photoId as never,
      effect: "pixelate" as const,
    };
    expect(currentAppBackground(saved)).toBe(saved);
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
    for (const landscape of AppBackgroundLandscape.literals) {
      expect(resolveAppBackground(pixels({ scene: landscape, motion: "wave" }))).toMatchObject({
        kind: "pixels",
        scene: landscape,
        landscape: { kind: landscape, strength: 1, grey: false },
        backgroundId: null,
        backgroundAnimated: true,
      });
      // It moves on a start screen, until a person or the system asks for a still one.
      expect(
        resolveAppBackground(pixels({ scene: landscape, motion: "still" })).backgroundAnimated,
      ).toBe(false);
      expect(resolveAppBackground(pixels({ scene: landscape }), true).backgroundAnimated).toBe(
        false,
      );
    }
    const quiet = pixels({ scene: "dunes", strength: 45 });
    expect(resolveAppBackground({ ...quiet, style: "mono" }).landscape).toEqual({
      kind: "dunes",
      strength: 0.45,
      grey: true,
    });
    // Always dots, in one of three sizes with a pixel of page between them. What was chosen for another ground is
    // kept in the saved row and takes the nearest size here.
    for (const [effectCell, cell] of [
      [2, 3],
      [3, 4],
      [4, 6],
      [5, 6],
      [14, 6],
    ] as const) {
      const printed = { effect: "pixelate", effectCell, effectTones: 4 };
      expect(resolveAppBackground(pixels({ scene: "fjord", ...printed })).effect).toEqual({
        kind: "dither",
        cell,
        levels: 8,
      });
      expect(resolveAppBackground(pixels({ scene: "burst", ...printed })).effect).toEqual({
        kind: "pixelate",
        cell: effectCell,
        levels: 4,
      });
    }
    expect(resolveAppBackground(pixels({ scene: "burst" })).landscape).toBeUndefined();
    expect(resolveAppBackground(pixels({ scene: "picture", backgroundId: photoId }))).toMatchObject(
      { scene: "picture", backgroundId: photoId },
    );
    expect(resolveAppBackground(pixels({ scene: "picture" }))).toMatchObject({
      scene: "drift",
      backgroundId: null,
    });
  });

  it("keeps a printed picture still, whatever motion was saved with it", () => {
    const printed: ThemeSettings = {
      ...baseSettings,
      appBackground: {
        ...baseSettings.appBackground,
        kind: "photo",
        backgroundId: photoId as never,
        effect: "dither",
        motion: "wave",
      },
    };
    expect(resolveAppBackground(printed)).toMatchObject({
      effect: { kind: "dither" },
      backgroundAnimated: false,
    });
    // A picture printed as the pixel ground is as still as any other.
    expect(
      resolveAppBackground({
        ...printed,
        appBackground: { ...printed.appBackground, kind: "pixels", scene: "picture" } as never,
      }),
    ).toMatchObject({ kind: "pixels", scene: "picture", backgroundAnimated: false });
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

describe("a background an older Octant reads", () => {
  const print = { effectCell: 5, effectTones: 8 };
  const pines: AppBackground = { ...DEFAULT_APP_BACKGROUND, scene: "pines" };
  const tide: AppBackground = { ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "tide" };
  const plain = { ...DEFAULT_APP_BACKGROUND, kind: "none" } as const;
  const replaced = (presetId: "tide" | "soft-glow"): AppBackground => ({
    ...plain,
    previous: { kind: "builtin", presetId },
  });
  const remembering = (presetId: "tide" | "soft-glow"): AppBackground => ({
    ...DEFAULT_APP_BACKGROUND,
    remembered: { builtin: { presetId, print }, flowing: { print } },
  });

  it("names none that came after it, for any background there is", () => {
    // What the last Octant without them knew. One added since needs a stand-in.
    const scenes = ["ridges", "dunes", "aurora", "fjord", "lighthouse", "undersea"];
    const pictures = [
      ...["soft-glow", "soft-graphite", "soft-sunset", "nordic-fjord-aurora", "lofoten-night"],
      ...["aurora-crimson-ridge", "rain-black-valley", "spruce-wall-dusk", "signal"],
      ...["weathered-ash-planks", "near-black-oak-planks", "warm-walnut-planks"],
    ];
    for (const scene of AppBackgroundLandscape.literals)
      expect(scenes).toContain(earlierBackground({ ...DEFAULT_APP_BACKGROUND, scene }).scene);
    for (const { id } of ZEN_BUILTIN_BACKGROUNDS) {
      const read = earlierBackground({ ...tide, kind: "builtin", presetId: id });
      expect(pictures).toContain(read.kind === "builtin" ? read.presetId : undefined);
    }
  });

  it("has names it knows wherever one is kept, and the rest as it was saved", () => {
    expect(earlierBackground(pines)).toEqual(DEFAULT_APP_BACKGROUND);
    expect(earlierBackground({ ...pines, kind: "none" })).toEqual({ ...plain, scene: "ridges" });
    expect(earlierBackground(tide)).toEqual({ ...tide, presetId: "soft-glow" });
    expect(earlierBackground(replaced("tide"))).toEqual(replaced("soft-glow"));
    expect(earlierBackground(remembering("tide"))).toEqual(remembering("soft-glow"));
    const dunes: AppBackground = { ...remembering("soft-glow"), scene: "dunes" };
    expect(earlierBackground(dunes)).toEqual(dunes);
  });

  it("can keep the one that is drawn and change only what is remembered", () => {
    expect(rememberingEarlier(pines)).toEqual(pines);
    expect(rememberingEarlier(tide)).toEqual(tide);
    expect(rememberingEarlier({ ...pines, kind: "none" })).toEqual({ ...plain, scene: "ridges" });
    expect(rememberingEarlier(replaced("tide"))).toEqual(replaced("soft-glow"));
    expect(rememberingEarlier(remembering("tide"))).toEqual(remembering("soft-glow"));
  });

  it("is saved with the later names where it comes back as it was given", () => {
    for (const saved of [pines, tide, replaced("tide"), remembering("tide")])
      expect(keepingLater(earlierBackground(saved), saved)).toEqual(saved);
    // Put aside there, each is still remembered as what it was.
    expect(keepingLater({ ...plain, scene: "ridges" }, pines)).toEqual({
      ...plain,
      scene: "pines",
    });
    expect(keepingLater(replaced("soft-glow"), tide)).toEqual(replaced("tide"));
    expect(keepingLater(remembering("soft-glow"), tide)).toEqual(remembering("tide"));
  });

  it("is saved as it is where the person chose it there", () => {
    const glow: AppBackground = { ...tide, kind: "builtin", presetId: "soft-glow" };
    const dunes: AppBackground = { ...pines, scene: "dunes" };
    expect(keepingLater(dunes, pines)).toEqual(dunes);
    expect(keepingLater(glow, remembering("tide"))).toEqual(glow);
    expect(keepingLater(glow, replaced("tide"))).toEqual(glow);
    expect(keepingLater(DEFAULT_APP_BACKGROUND, { ...pines, kind: "none" })).toEqual(
      DEFAULT_APP_BACKGROUND,
    );
  });
});
