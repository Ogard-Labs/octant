import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  MAX_SIDEBAR_BACKGROUND_BYTES,
  SIDEBAR_BACKGROUND_MEDIA_TYPES,
  SidebarBackgroundUploadResult,
  ThemeDensity,
  ThemeFontFamily,
  ThemeFontSize,
  ThemeFontWeight,
  ThemeHexColor,
  ThemeLineHeight,
  ThemeMode,
  ThemeSemanticOverrideEntry,
  ThemeSemanticOverrides,
  ThemeTimestampFormat,
  ThemeTranslucency,
  TypographyEditor,
  TypographyTerminal,
  TypographyUi,
  DEFAULT_THEME_SETTINGS,
  decodeSidebarBackground,
  decodeAppBackground,
  DEFAULT_APP_BACKGROUND,
  decodeSidebarBackgroundListResult,
  decodeSidebarBackgroundMetadata,
  decodeThemeSettings,
  decodeThemeSettingsUpdated,
  decodeUpdateSidebarBackground,
  decodeDeleteSidebarBackground,
  decodeUpdateThemeSettings,
} from "./theme";

const validSettings = {
  mode: "system",
  density: "comfortable",
  translucency: "translucent",
  fontSmoothing: "auto",
  timestampFormat: "24h",
  increasedContrast: false,
  reducedMotion: false,
  reducedTransparency: false,
  typography: {
    ui: { family: "Inter", size: 13 },
    editor: { family: "JetBrains Mono", size: 13, lineHeight: 1.5, ligatures: true },
    terminal: { family: "JetBrains Mono", size: 12, lineHeight: 1.4, ligatures: false },
  },
  semanticOverrides: [],
} as const;

describe("theme contracts", () => {
  it.each(["system", "light", "dark"] as const)("decodes the %s theme mode", (mode) => {
    expect(Schema.decodeUnknownSync(ThemeMode, { onExcessProperty: "error" })(mode)).toBe(mode);
  });

  it.each(["comfortable", "compact", "spacious"] as const)("decodes the %s density", (density) => {
    expect(Schema.decodeUnknownSync(ThemeDensity, { onExcessProperty: "error" })(density)).toBe(
      density,
    );
  });

  it.each(["translucent", "opaque"] as const)("decodes the %s translucency", (value) => {
    expect(Schema.decodeUnknownSync(ThemeTranslucency, { onExcessProperty: "error" })(value)).toBe(
      value,
    );
  });

  it.each(["12h", "24h"] as const)("decodes the %s timestamp format", (value) => {
    expect(
      Schema.decodeUnknownSync(ThemeTimestampFormat, { onExcessProperty: "error" })(value),
    ).toBe(value);
  });

  it("decodes a full theme settings payload and rejects excess fields", () => {
    const settings = decodeThemeSettings(validSettings);
    expect(settings.mode).toBe("system");
    expect(settings.typography.editor.lineHeight).toBe(1.5);
    expect(() => decodeThemeSettings({ ...validSettings, secret: "token" })).toThrow();
    expect(() => decodeThemeSettings({ ...validSettings, apiKey: "x" })).toThrow();
  });

  it("accepts optional preset ids and defaults semantic overrides to empty", () => {
    const settings = decodeThemeSettings({
      ...validSettings,
      lightPresetId: "octant-light",
      darkPresetId: "octant-dark",
    });
    expect(settings.lightPresetId).toBe("octant-light");
    expect(settings.darkPresetId).toBe("octant-dark");
  });

  it("replays settings written with the retired density and translucency fields, and no longer writes them", () => {
    expect(decodeThemeSettings(validSettings).density).toBe("comfortable");
    const { density: _density, translucency: _translucency, ...current } = validSettings;
    expect(decodeThemeSettings(current)).not.toHaveProperty("density");
    expect(DEFAULT_THEME_SETTINGS).not.toHaveProperty("density");
    expect(DEFAULT_THEME_SETTINGS).not.toHaveProperty("translucency");
  });

  it("draws text at the system's fuller strokes by default, and keeps a stored choice", () => {
    expect(DEFAULT_THEME_SETTINGS.fontSmoothing).toBe("on");
    expect(decodeThemeSettings({ ...validSettings, fontSmoothing: "on" }).fontSmoothing).toBe("on");
  });

  it("keeps workspace depth optional for existing settings and only accepts supported levels", () => {
    expect(decodeThemeSettings(validSettings).depth).toBeUndefined();
    for (const depth of ["flat", "subtle", "raised"]) {
      expect(decodeThemeSettings({ ...validSettings, depth }).depth).toBe(depth);
    }
    expect(() => decodeThemeSettings({ ...validSettings, depth: "deep" })).toThrow();
  });

  it("rejects unknown theme mode and density", () => {
    expect(() => decodeThemeSettings({ ...validSettings, mode: "auto" })).toThrow();
    expect(() => decodeThemeSettings({ ...validSettings, density: "dense" })).toThrow();
  });

  it.each([
    "url(https://evil.example/font.woff)",
    "@import 'evil.css';",
    "https://evil.example/font",
    "EvilFont; background:red",
    "EvilFont</style>",
    "EvilFont\n",
    "",
    "   ",
  ])("rejects unsafe or empty font family %s", (family) => {
    expect(() =>
      decodeThemeSettings({
        ...validSettings,
        typography: { ...validSettings.typography, ui: { ...validSettings.typography.ui, family } },
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ThemeFontFamily, { onExcessProperty: "error" })(family),
    ).toThrow();
  });

  it("accepts a comma-separated quoted font stack", () => {
    expect(
      Schema.decodeUnknownSync(ThemeFontFamily, { onExcessProperty: "error" })(
        '"SF Pro Display", "Helvetica Neue", sans-serif',
      ),
    ).toBe('"SF Pro Display", "Helvetica Neue", sans-serif');
  });

  it.each([7, 33, 0, 12.5, -1])("rejects font size %s", (size) => {
    expect(() =>
      Schema.decodeUnknownSync(ThemeFontSize, { onExcessProperty: "error" })(size),
    ).toThrow();
  });

  it.each([8, 13, 32])("accepts font size %s", (size) => {
    expect(Schema.decodeUnknownSync(ThemeFontSize, { onExcessProperty: "error" })(size)).toBe(size);
  });

  it.each([300, 400, 700])("accepts font weight %s", (weight) => {
    expect(Schema.decodeUnknownSync(ThemeFontWeight, { onExcessProperty: "error" })(weight)).toBe(
      weight,
    );
  });

  it.each([299, 701, 400.5, Number.NaN])("rejects unsafe font weight %s", (weight) => {
    expect(() =>
      Schema.decodeUnknownSync(ThemeFontWeight, { onExcessProperty: "error" })(weight),
    ).toThrow();
  });

  it("defaults weight when decoding a legacy typography payload", () => {
    const settings = decodeThemeSettings(validSettings);
    expect(settings.typography).toMatchObject({
      ui: { weight: 400 },
      editor: { weight: 400 },
      terminal: { weight: 400 },
    });
  });

  it.each([0.9, 2.6, 0, 3])("rejects line height %s", (value) => {
    expect(() =>
      Schema.decodeUnknownSync(ThemeLineHeight, { onExcessProperty: "error" })(value),
    ).toThrow();
  });

  it.each([1, 1.4, 2.5])("accepts line height %s", (value) => {
    expect(Schema.decodeUnknownSync(ThemeLineHeight, { onExcessProperty: "error" })(value)).toBe(
      value,
    );
  });

  it.each(["#fff", "#GGGGGG", "white", "rgb(0,0,0)", "#0000003", "", "#0000000"])(
    "rejects invalid hex color %s",
    (color) => {
      expect(() =>
        Schema.decodeUnknownSync(ThemeHexColor, { onExcessProperty: "error" })(color),
      ).toThrow();
    },
  );

  it.each(["#000000", "#FFFFFF", "#1a1a1c", "#D8D8D4"])("accepts hex color %s", (color) => {
    expect(Schema.decodeUnknownSync(ThemeHexColor, { onExcessProperty: "error" })(color)).toBe(
      color,
    );
  });

  it("rejects semantic overrides with duplicate roles or invalid colors", () => {
    expect(() =>
      Schema.decodeUnknownSync(ThemeSemanticOverrides, { onExcessProperty: "error" })([
        { role: "accent", color: "#000000" },
        { role: "accent", color: "#ffffff" },
      ]),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ThemeSemanticOverrideEntry, { onExcessProperty: "error" })({
        role: "accent",
        color: "white",
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ThemeSemanticOverrideEntry, { onExcessProperty: "error" })({
        role: "",
        color: "#000000",
      }),
    ).toThrow();
  });

  it("rejects editor typography missing required fields", () => {
    expect(() =>
      Schema.decodeUnknownSync(TypographyEditor, { onExcessProperty: "error" })({
        family: "Inter",
        size: 13,
        lineHeight: 1.5,
      }),
    ).toThrow();
  });

  it("rejects terminal typography with excess fields", () => {
    expect(() =>
      Schema.decodeUnknownSync(TypographyTerminal, { onExcessProperty: "error" })({
        family: "Inter",
        size: 13,
        lineHeight: 1.5,
        ligatures: false,
        shell: "zsh",
      }),
    ).toThrow();
  });

  it("rejects ui typography with excess fields", () => {
    expect(() =>
      Schema.decodeUnknownSync(TypographyUi, { onExcessProperty: "error" })({
        family: "Inter",
        size: 13,
        lineHeight: 1.5,
      }),
    ).toThrow();
  });

  it("decodes theme settings updated event and update command", () => {
    const settings = decodeThemeSettings(validSettings);
    const event = { settings, version: 1, updatedAt: "2026-07-22T10:00:00.000Z" };
    expect(decodeThemeSettingsUpdated(event)).toEqual(event);
    expect(decodeUpdateThemeSettings({ kind: "update-theme-settings", settings })).toMatchObject({
      kind: "update-theme-settings",
    });
    expect(() =>
      decodeUpdateThemeSettings({ kind: "update-theme-settings", settings, secret: "x" }),
    ).toThrow();
  });
});

describe("sidebar background contracts", () => {
  it("exports bounded background constants", () => {
    expect(MAX_SIDEBAR_BACKGROUND_BYTES).toBe(8_388_608);
    expect([...SIDEBAR_BACKGROUND_MEDIA_TYPES]).toEqual(["image/png", "image/jpeg", "image/webp"]);
  });

  it("decodes a preset background with overlay and vibrancy", () => {
    const bg = decodeSidebarBackground({
      kind: "preset",
      presetId: "gradient-aurora",
      overlayColor: "#1a1a1c",
      overlayOpacity: 60,
      vibrancyMode: "off",
    });
    expect(bg.kind).toBe("preset");
    if (bg.kind === "preset") {
      expect(bg.presetId).toBe("gradient-aurora");
    }
    expect(bg.overlayOpacity).toBe(60);
  });

  it("decodes a custom background with a background id", () => {
    const bg = decodeSidebarBackground({
      kind: "custom",
      backgroundId: "00000000-0000-4000-8000-000000000b01",
      overlayColor: "#000000",
      overlayOpacity: 40,
      vibrancyMode: "subtle",
    });
    expect(bg.kind).toBe("custom");
    if (bg.kind === "custom") {
      expect(bg.backgroundId).toBe("00000000-0000-4000-8000-000000000b01");
    }
  });

  it("decodes a none background", () => {
    const bg = decodeSidebarBackground({
      kind: "none",
      overlayColor: "#1a1a1c",
      overlayOpacity: 100,
      vibrancyMode: "off",
    });
    expect(bg.kind).toBe("none");
    if (bg.kind === "preset") {
      expect(bg.presetId).toBeUndefined();
    }
    if (bg.kind === "custom") {
      expect(bg.backgroundId).toBeUndefined();
    }
  });

  it("rejects preset without presetId", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "preset",
        overlayColor: "#000000",
        overlayOpacity: 50,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects custom without backgroundId", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "custom",
        overlayColor: "#000000",
        overlayOpacity: 50,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects preset with backgroundId", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "preset",
        presetId: "gradient-aurora",
        backgroundId: "00000000-0000-4000-8000-000000000b01",
        overlayColor: "#000000",
        overlayOpacity: 50,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects none with presetId or backgroundId", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        presetId: "gradient-aurora",
        overlayColor: "#000000",
        overlayOpacity: 100,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects overlay opacity out of range", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "#000000",
        overlayOpacity: 101,
        vibrancyMode: "off",
      }),
    ).toThrow();
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "#000000",
        overlayOpacity: -1,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects invalid vibrancy mode", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "#000000",
        overlayOpacity: 100,
        vibrancyMode: "medium",
      }),
    ).toThrow();
  });

  it("rejects invalid overlay color", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "white",
        overlayOpacity: 100,
        vibrancyMode: "off",
      }),
    ).toThrow();
  });

  it("rejects excess fields and secrets", () => {
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "#000000",
        overlayOpacity: 100,
        vibrancyMode: "off",
        secret: "x",
      }),
    ).toThrow();
    expect(() =>
      decodeSidebarBackground({
        kind: "none",
        overlayColor: "#000000",
        overlayOpacity: 100,
        vibrancyMode: "off",
        apiKey: "x",
      }),
    ).toThrow();
  });

  it("default theme settings include a none sidebar background", () => {
    const settings = decodeThemeSettings(DEFAULT_THEME_SETTINGS);
    expect(settings.sidebarBackground.kind).toBe("none");
    expect(settings.sidebarBackground.overlayOpacity).toBe(100);
    expect(settings.sidebarBackground.vibrancyMode).toBe("subtle");
  });

  it("migrates pre-sidebar-background settings and theme settings events by defaulting the field", () => {
    const legacy = {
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
    };
    const settings = decodeThemeSettings(legacy);
    expect(settings.sidebarBackground.kind).toBe("none");
    expect(settings.sidebarBackground.overlayOpacity).toBe(100);
    expect(settings.sidebarBackground.vibrancyMode).toBe("subtle");

    const updated = decodeThemeSettingsUpdated({
      settings: legacy,
      version: 1,
      updatedAt: "2026-07-22T10:00:00.000Z",
    });
    expect(updated.settings.sidebarBackground).toEqual(DEFAULT_THEME_SETTINGS.sidebarBackground);
  });

  it("decodes background metadata, upload result, and list result", () => {
    const meta = decodeSidebarBackgroundMetadata({
      id: "00000000-0000-4000-8000-000000000b01",
      displayName: "My background",
      mediaType: "image/png",
      byteLength: 1024,
      width: 1920,
      height: 1080,
      uploadedAt: "2026-07-22T10:00:00.000Z",
    });
    expect(meta.mediaType).toBe("image/png");

    const upload = Schema.decodeUnknownSync(SidebarBackgroundUploadResult, {
      onExcessProperty: "error",
    })({
      backgroundId: "00000000-0000-4000-8000-000000000b01",
    });
    expect(upload.backgroundId).toBe("00000000-0000-4000-8000-000000000b01");

    const list = decodeSidebarBackgroundListResult({ backgrounds: [meta] });
    expect(list.backgrounds).toHaveLength(1);
  });

  it("decodes update and delete sidebar background commands", () => {
    const bg = decodeSidebarBackground({
      kind: "none",
      overlayColor: "#000000",
      overlayOpacity: 100,
      vibrancyMode: "off",
    });
    expect(
      decodeUpdateSidebarBackground({ kind: "update-sidebar-background", background: bg }),
    ).toMatchObject({ kind: "update-sidebar-background" });
    expect(
      decodeDeleteSidebarBackground({
        kind: "delete-sidebar-background",
        backgroundId: "00000000-0000-4000-8000-000000000b01",
      }),
    ).toMatchObject({ kind: "delete-sidebar-background" });
    expect(() =>
      decodeUpdateSidebarBackground({
        kind: "update-sidebar-background",
        background: bg,
        secret: "x",
      }),
    ).toThrow();
  });
});

describe("application background contracts", () => {
  const tuning = {
    patternEnabled: true,
    patternOpacity: 22,
    patternSpeed: 50,
    patternIntensity: 35,
    photoDithered: true,
    photoOpacity: 42,
    scope: "welcome",
    coversSidebar: false,
    effectCell: 3,
    effectTones: 8,
  };

  it("keeps the character field's set, density and speed, and decodes older rows without them", () => {
    expect(
      decodeAppBackground({
        kind: "characters",
        characterSet: "·•●",
        characterDensity: 70,
        characterSpeed: 30,
      }),
    ).toMatchObject({ characterSet: "·•●", characterDensity: 70, characterSpeed: 30 });
    expect(decodeAppBackground({ kind: "characters" })).toEqual({ kind: "characters", ...tuning });
    expect(() => decodeAppBackground({ kind: "characters", characterDensity: 101 })).toThrow();
    expect(() => decodeAppBackground({ kind: "characters", characterSpeed: -1 })).toThrow();
  });

  it("keeps the character field's chosen pattern and refuses one it does not draw", () => {
    for (const characterPattern of ["cycle", "blotches", "currents", "rings"]) {
      expect(decodeAppBackground({ kind: "characters", characterPattern })).toMatchObject({
        characterPattern,
      });
    }
    expect(() => decodeAppBackground({ kind: "characters", characterPattern: "spiral" })).toThrow();
  });

  it("refuses character sets that are emoji, controls, bidi overrides, spaces or too long", () => {
    const refused = ["😀", "a\u0007", "a\u202e", "a b", "", "a\u0301", "x".repeat(65)];
    for (const characterSet of refused) {
      expect(() => decodeAppBackground({ kind: "characters", characterSet })).toThrow();
    }
    expect(decodeAppBackground({ kind: "characters", characterSet: "x".repeat(64) })).toMatchObject(
      { characterSet: "x".repeat(64) },
    );
  });

  it("keeps a picture's effect and motion, and refuses cells or colours out of range", () => {
    expect(
      decodeAppBackground({
        kind: "theme",
        effect: "dither",
        effectCell: 6,
        effectTones: 3,
        motion: "pulse",
      }),
    ).toMatchObject({ effect: "dither", effectCell: 6, effectTones: 3, motion: "pulse" });
    expect(() => decodeAppBackground({ kind: "theme", effectCell: 1 })).toThrow();
    expect(() => decodeAppBackground({ kind: "theme", effectTones: 17 })).toThrow();
    expect(() => decodeAppBackground({ kind: "theme", motion: "spin" })).toThrow();
  });

  it("decodes the theme pattern, a built-in, a photo, and none, and rejects invalid sources", () => {
    expect(decodeAppBackground({ kind: "theme" })).toEqual({ kind: "theme", ...tuning });
    expect(decodeAppBackground({ kind: "none" })).toEqual({ kind: "none", ...tuning });
    expect(
      decodeAppBackground({
        kind: "builtin",
        presetId: "nordic-fjord-aurora",
      }),
    ).toEqual({
      kind: "builtin",
      presetId: "nordic-fjord-aurora",
      ...tuning,
    });
    expect(
      decodeAppBackground({
        kind: "photo",
        backgroundId: "00000000-0000-4000-8000-000000000b01",
        scope: "everywhere",
        coversSidebar: true,
        patternOpacity: 30,
      }),
    ).toEqual({
      kind: "photo",
      backgroundId: "00000000-0000-4000-8000-000000000b01",
      ...tuning,
      scope: "everywhere",
      coversSidebar: true,
      patternOpacity: 30,
    });
    expect(() => decodeAppBackground({ kind: "photo" })).toThrow();
    expect(() => decodeAppBackground({ kind: "builtin" })).toThrow();
    expect(() => decodeAppBackground({ kind: "builtin", presetId: "not-a-preset" })).toThrow();
    expect(() => decodeAppBackground({ kind: "theme", backgroundId: "x" })).toThrow();
    expect(decodeAppBackground({ kind: "flowing" })).toEqual({ kind: "flowing", ...tuning });
    expect(decodeAppBackground({ kind: "flowing", motion: "still" })).toMatchObject({
      kind: "flowing",
      motion: "still",
    });
    expect(() => decodeAppBackground({ kind: "pattern" })).toThrow();
    expect(() => decodeAppBackground({ kind: "theme", patternSpeed: 140 })).toThrow();
    expect(() => decodeAppBackground({ kind: "theme", scope: "sidebar" })).toThrow();
  });

  it("decodes a pixel ground with and without a scene, so a print saved before scenes still loads", () => {
    // A row saved before scenes existed carries none; the policy reads it as Drift.
    expect(decodeAppBackground({ kind: "pixels" })).toEqual({ kind: "pixels", ...tuning });
    expect(decodeAppBackground({ kind: "pixels", effect: "pixelate", motion: "wave" })).toEqual({
      kind: "pixels",
      ...tuning,
      effect: "pixelate",
      motion: "wave",
    });
    for (const scene of [
      "ridges",
      "dunes",
      "aurora",
      "fjord",
      "lighthouse",
      "undersea",
      "pines",
      "snowfall",
      "skyline",
      "clouds",
      "orbit",
      "signal",
      "burst",
      "drift",
      "picture",
    ] as const) {
      expect(decodeAppBackground({ kind: "pixels", scene })).toMatchObject({
        kind: "pixels",
        scene,
      });
    }
    // One saved before a strength could be chosen names none and is drawn whole.
    expect(decodeAppBackground({ kind: "pixels", strength: 60 })).toEqual({
      kind: "pixels",
      ...tuning,
      strength: 60,
    });
    expect(() => decodeAppBackground({ kind: "pixels", strength: 140 })).toThrow();
    expect(
      decodeAppBackground({
        kind: "pixels",
        scene: "picture",
        backgroundId: "00000000-0000-4000-8000-000000000b01",
      }),
    ).toMatchObject({ scene: "picture", backgroundId: "00000000-0000-4000-8000-000000000b01" });
    expect(() => decodeAppBackground({ kind: "pixels", scene: "waterfall" })).toThrow();
    expect(() => decodeAppBackground({ kind: "pixels", backgroundId: "x" })).toThrow();
  });

  it("keeps which ground a plain page replaced, and reads a plain page saved without one", () => {
    expect(decodeAppBackground({ kind: "none" })).toEqual({ kind: "none", ...tuning });
    for (const previous of [
      { kind: "photo", backgroundId: "00000000-0000-4000-8000-000000000b01" },
      { kind: "builtin", presetId: "nordic-fjord-aurora" },
      { kind: "characters" },
      { kind: "pixels" },
      { kind: "pixels", backgroundId: "00000000-0000-4000-8000-000000000b01" },
      { kind: "flowing" },
    ]) {
      const event = decodeThemeSettingsUpdated({
        settings: { ...validSettings, appBackground: { kind: "none", previous } },
        version: 3,
        updatedAt: "2026-09-06T10:00:00.000Z",
      });
      expect(event.settings.appBackground).toEqual({ kind: "none", previous, ...tuning });
    }
    for (const previous of [{ kind: "none" }, { kind: "theme" }, { kind: "photo" }]) {
      expect(() => decodeAppBackground({ kind: "none", previous })).toThrow();
    }
    // Only the plain page replaces a ground.
    expect(() =>
      decodeAppBackground({ kind: "flowing", previous: { kind: "characters" } }),
    ).toThrow();
  });

  it("keeps each ground a person has left with its own print, and reads a row saved without any", () => {
    const backgroundId = "00000000-0000-4000-8000-000000000b01";
    const print = { effect: "pixelate", effectCell: 6, effectTones: 5, motion: "wave" };
    const remembered = {
      builtin: { presetId: "nordic-fjord-aurora", print },
      photo: { backgroundId, print },
      pixels: { backgroundId, print },
      characters: { print },
      flowing: { print },
    };
    const event = decodeThemeSettingsUpdated({
      settings: { ...validSettings, appBackground: { kind: "flowing", remembered } },
      version: 3,
      updatedAt: "2026-09-06T10:00:00.000Z",
    });
    expect(event.settings.appBackground).toEqual({ kind: "flowing", remembered, ...tuning });
    // A photo from before the effects names none, and stays the dithered photo it was.
    expect(
      decodeAppBackground({ kind: "none", remembered: { photo: { backgroundId, print: {} } } }),
    ).toMatchObject({
      remembered: { photo: { backgroundId, print: { effectCell: 3, effectTones: 8 } } },
    });
    for (const wrong of [
      { photo: { print } },
      { builtin: { presetId: "not-a-preset", print } },
      { flowing: { print, backgroundId } },
      { theme: { print } },
    ]) {
      expect(() => decodeAppBackground({ kind: "flowing", remembered: wrong })).toThrow();
    }
  });

  it("replays settings written before the application background existed as the plain page", () => {
    expect(decodeThemeSettings(validSettings).appBackground).toEqual({ kind: "none", ...tuning });
    // A fresh install opens on the Ridges landscape behind the whole window.
    expect(DEFAULT_THEME_SETTINGS.appBackground).toEqual(DEFAULT_APP_BACKGROUND);
    expect(DEFAULT_APP_BACKGROUND).toMatchObject({
      kind: "pixels",
      scene: "ridges",
      scope: "everywhere",
    });
    // A landscape somebody saved without saying where stays behind the message box.
    expect(decodeAppBackground({ kind: "pixels", scene: "ridges" }).scope).toBe("welcome");
    const event = decodeThemeSettingsUpdated({
      settings: { ...validSettings, sidebarBackground: DEFAULT_THEME_SETTINGS.sidebarBackground },
      version: 3,
      updatedAt: "2026-09-06T10:00:00.000Z",
    });
    expect(event.settings.appBackground).toEqual({ kind: "none", ...tuning });
    const photo = decodeThemeSettings({
      ...validSettings,
      appBackground: { kind: "photo", backgroundId: "00000000-0000-4000-8000-000000000b01" },
    });
    expect(photo.appBackground.kind).toBe("photo");
  });
});
