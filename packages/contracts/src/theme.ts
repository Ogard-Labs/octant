import { Effect, Schema } from "effect";
import {
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ZenBuiltinBackgroundId } from "./backgroundCatalog";

const brandedString = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.Trimmed.pipe(Schema.check(Schema.isNonEmpty()), Schema.brand<B>(brand));
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));

export const ThemeMode = Schema.Literals(["system", "light", "dark"]);
export type ThemeMode = typeof ThemeMode.Type;

export const ThemeDepth = Schema.Literals(["flat", "subtle", "raised"]);
export type ThemeDepth = typeof ThemeDepth.Type;

export const ThemeDensity = Schema.Literals(["compact", "comfortable", "spacious"]);
export type ThemeDensity = typeof ThemeDensity.Type;

export const ThemeTranslucency = Schema.Literals(["translucent", "opaque"]);
export type ThemeTranslucency = typeof ThemeTranslucency.Type;

export const ThemeTimestampFormat = Schema.Literals(["12h", "24h"]);
export type ThemeTimestampFormat = typeof ThemeTimestampFormat.Type;

export const ThemeFontSmoothing = Schema.Literals(["auto", "on", "off"]);
export type ThemeFontSmoothing = typeof ThemeFontSmoothing.Type;

export const ThemePresetId = brandedString("ThemePresetId").check(Schema.isMaxLength(128));
export type ThemePresetId = typeof ThemePresetId.Type;

export const ThemeTokenRole = brandedString("ThemeTokenRole").check(Schema.isMaxLength(64));
export type ThemeTokenRole = typeof ThemeTokenRole.Type;

export const ThemeHexColor = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)),
  Schema.brand("ThemeHexColor"),
);
export type ThemeHexColor = typeof ThemeHexColor.Type;

export const ThemeFontFamily = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.makeFilter((value) => {
    const lower = value.toLowerCase();
    if (
      lower.includes("url(") ||
      lower.includes("@import") ||
      lower.includes("http:") ||
      lower.includes("https:") ||
      lower.includes("://") ||
      lower.includes("<") ||
      lower.includes(">") ||
      lower.includes(";") ||
      lower.includes("\\") ||
      lower.includes("\n") ||
      lower.includes("\r") ||
      lower.includes("\t")
    ) {
      return false;
    }
    return true;
  }),
);
export type ThemeFontFamily = typeof ThemeFontFamily.Type;

export const ThemeFontSize = Schema.Int.check(Schema.isBetween({ minimum: 8, maximum: 32 }));
export type ThemeFontSize = typeof ThemeFontSize.Type;

export const ThemeFontWeight = Schema.Int.check(Schema.isBetween({ minimum: 300, maximum: 700 }));
export type ThemeFontWeight = typeof ThemeFontWeight.Type;

export const ThemeLineHeight = Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 2.5 }));
export type ThemeLineHeight = typeof ThemeLineHeight.Type;

export const TypographyUi = Schema.Struct({
  family: ThemeFontFamily,
  size: ThemeFontSize,
  weight: ThemeFontWeight.pipe(Schema.withDecodingDefaultType(Effect.succeed(400))),
});
export type TypographyUi = typeof TypographyUi.Type;

export const TypographyEditor = Schema.Struct({
  family: ThemeFontFamily,
  size: ThemeFontSize,
  weight: ThemeFontWeight.pipe(Schema.withDecodingDefaultType(Effect.succeed(400))),
  lineHeight: ThemeLineHeight,
  ligatures: Schema.Boolean,
});
export type TypographyEditor = typeof TypographyEditor.Type;

export const TypographyTerminal = Schema.Struct({
  family: ThemeFontFamily,
  size: ThemeFontSize,
  weight: ThemeFontWeight.pipe(Schema.withDecodingDefaultType(Effect.succeed(400))),
  lineHeight: ThemeLineHeight,
  ligatures: Schema.Boolean,
});
export type TypographyTerminal = typeof TypographyTerminal.Type;

export const ThemeTypography = Schema.Struct({
  ui: TypographyUi,
  editor: TypographyEditor,
  terminal: TypographyTerminal,
});
export type ThemeTypography = typeof ThemeTypography.Type;

// `mode` limits an override to the light or the dark theme. Without it the
// colour applies to both. An accent such as White can only be seen against one
// page, so it names a different colour for the other.
export const ThemeSemanticOverrideEntry = Schema.Struct({
  role: ThemeTokenRole,
  color: ThemeHexColor,
  mode: Schema.optional(Schema.Literals(["light", "dark"])),
});
export type ThemeSemanticOverrideEntry = typeof ThemeSemanticOverrideEntry.Type;

const UniqueThemeSemanticOverrides = Schema.Array(ThemeSemanticOverrideEntry).check(
  Schema.makeFilter((overrides) => {
    const seen = new Set<string>();
    for (const entry of overrides) {
      const key = `${entry.role}:${entry.mode ?? "both"}`;
      if (seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  }),
);
export const ThemeSemanticOverrides = UniqueThemeSemanticOverrides;
export type ThemeSemanticOverrides = typeof ThemeSemanticOverrides.Type;

export const SidebarBackgroundPresetId = brandedString("SidebarBackgroundPresetId").check(
  Schema.isMaxLength(64),
);
export type SidebarBackgroundPresetId = typeof SidebarBackgroundPresetId.Type;

export const SidebarBackgroundId = brandedUuid("SidebarBackgroundId");
export type SidebarBackgroundId = typeof SidebarBackgroundId.Type;

export const SidebarBackgroundKind = Schema.Literals(["preset", "custom", "none"]);
export type SidebarBackgroundKind = typeof SidebarBackgroundKind.Type;

export const SidebarOverlayOpacity = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 100 }),
);
export type SidebarOverlayOpacity = typeof SidebarOverlayOpacity.Type;

export const SidebarVibrancyMode = Schema.Literals(["off", "subtle", "strong"]);
export type SidebarVibrancyMode = typeof SidebarVibrancyMode.Type;

const PresetSidebarBackground = Schema.Struct({
  kind: Schema.Literal("preset"),
  presetId: SidebarBackgroundPresetId,
  overlayColor: ThemeHexColor,
  overlayOpacity: SidebarOverlayOpacity,
  vibrancyMode: SidebarVibrancyMode,
});

const CustomSidebarBackground = Schema.Struct({
  kind: Schema.Literal("custom"),
  backgroundId: SidebarBackgroundId,
  overlayColor: ThemeHexColor,
  overlayOpacity: SidebarOverlayOpacity,
  vibrancyMode: SidebarVibrancyMode,
});

const NoneSidebarBackground = Schema.Struct({
  kind: Schema.Literal("none"),
  overlayColor: ThemeHexColor,
  overlayOpacity: SidebarOverlayOpacity,
  vibrancyMode: SidebarVibrancyMode,
});

export const SidebarBackground = Schema.Union([
  PresetSidebarBackground,
  CustomSidebarBackground,
  NoneSidebarBackground,
]);
export type SidebarBackground = typeof SidebarBackground.Type;

export const DEFAULT_SIDEBAR_BACKGROUND: SidebarBackground = Schema.decodeSync(
  SidebarBackground,
  STRICT_DECODE_OPTIONS,
)({
  kind: "none",
  overlayColor: "#1a1a1c",
  overlayOpacity: 100,
  vibrancyMode: "subtle",
});

// The application ground: a first-party built-in image, a photo from the
// shared background image store, dithered pixels, a flowing colour field, or
// the plain page. A photo reuses the
// sidebar background id because both point at one image library on the host;
// the ground does not keep a second copy. The tuning fields travel with every
// kind, and `remembered` holds what each other kind was left with, so switching
// away and back keeps what a person dialled in; each is optional on the wire so
// old rows still decode.
export const AppBackgroundKind = Schema.Literals([
  "theme",
  "builtin",
  "photo",
  "characters",
  "pixels",
  "flowing",
  "none",
]);
export type AppBackgroundKind = typeof AppBackgroundKind.Type;

/** The first-party image catalog shared with Zen's Appearance panel. */
export const AppBackgroundPresetId = ZenBuiltinBackgroundId;
export type AppBackgroundPresetId = typeof AppBackgroundPresetId.Type;

/** Where the ground shows: behind the start screens only, or behind everything. */
export const AppBackgroundScope = Schema.Literals(["welcome", "everywhere"]);
export type AppBackgroundScope = typeof AppBackgroundScope.Type;

export const AppBackgroundPercent = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 100 }),
);
export type AppBackgroundPercent = typeof AppBackgroundPercent.Type;

/**
 * How a picture ground is printed: as it is, in square cells (`pixelate`), or
 * in cells quantized through an ordered threshold (`dither`). `ascii`, one
 * character per cell, is retired: it still decodes and is dithered. Absent on
 * rows written before it existed; the resolver then reads the older
 * `photoDithered` switch, so a dithered photo stays dithered.
 */
export const AppBackgroundEffect = Schema.Literals(["none", "pixelate", "dither", "ascii"]);
export type AppBackgroundEffect = typeof AppBackgroundEffect.Type;

/**
 * Whether a drawn ground moves. `still` holds one frame; `wave` (and `pulse`,
 * which rows from the retired dot pattern carry) lets it drift. Absent, it
 * drifts. A printed picture never moves, whatever it was saved with.
 */
export const AppBackgroundMotion = Schema.Literals(["still", "pulse", "wave"]);
export type AppBackgroundMotion = typeof AppBackgroundMotion.Type;

/** A place drawn in dots, in colours of its own: a thread stands at its foot. */
export const AppBackgroundLandscape = Schema.Literals([
  "ridges",
  "dunes",
  "aurora",
  "fjord",
  "lighthouse",
  "undersea",
]);
export type AppBackgroundLandscape = typeof AppBackgroundLandscape.Type;

/**
 * What the pixel ground draws: one of the landscapes, or in the theme's own ink
 * Burst, a soft radial burst of rays toward a corner, Drift, diagonal streaks,
 * and Picture, a person's photo in two tones. Absent on a pixel ground saved
 * before scenes existed, which resolves to Drift, the nearest to the drifting
 * field those rows drew.
 */
export const AppBackgroundScene = Schema.Literals([
  ...AppBackgroundLandscape.literals,
  "burst",
  "drift",
  "picture",
]);
export type AppBackgroundScene = typeof AppBackgroundScene.Type;

/** CSS pixels per effect cell, and colour steps per channel for dither. */
export const AppBackgroundEffectCell = Schema.Int.check(
  Schema.isBetween({ minimum: 2, maximum: 16 }),
);
export const AppBackgroundEffectTones = Schema.Int.check(
  Schema.isBetween({ minimum: 2, maximum: 16 }),
);

/**
 * The characters the retired character field drew, one code point per cell. No
 * controls, format or bidi characters, separators, whitespace, combining marks
 * or emoji. Rows that hold a set still decode, and nothing draws it.
 */
export const AppBackgroundCharacterSet = Schema.String.check(
  Schema.isPattern(/^[^\p{C}\p{Z}\p{M}\s\p{Extended_Pictographic}]{1,64}$/u),
);
export type AppBackgroundCharacterSet = typeof AppBackgroundCharacterSet.Type;

/**
 * Which pattern the retired character field drew. It still decodes, and nothing
 * reads it.
 */
export const AppBackgroundCharacterPattern = Schema.Literals([
  "cycle",
  "blotches",
  "currents",
  "rings",
]);
export type AppBackgroundCharacterPattern = typeof AppBackgroundCharacterPattern.Type;

/** How a ground is printed and whether it moves: dials that several kinds read. */
const AppBackgroundPrint = Schema.Struct({
  effect: Schema.optional(AppBackgroundEffect),
  effectCell: AppBackgroundEffectCell.pipe(Schema.withDecodingDefaultType(Effect.succeed(3))),
  effectTones: AppBackgroundEffectTones.pipe(Schema.withDecodingDefaultType(Effect.succeed(8))),
  motion: Schema.optional(AppBackgroundMotion),
  /** How strongly a landscape is drawn. Absent, it is drawn whole. */
  strength: Schema.optional(AppBackgroundPercent),
});
export type AppBackgroundPrint = typeof AppBackgroundPrint.Type;

/**
 * The grounds a person has left, each with the picture it drew and its own
 * print. A row holds one print, so without these a print set on one ground
 * would follow to the next.
 */
const RememberedAppBackgrounds = Schema.Struct({
  builtin: Schema.optional(
    Schema.Struct({ presetId: AppBackgroundPresetId, print: AppBackgroundPrint }),
  ),
  photo: Schema.optional(
    Schema.Struct({ backgroundId: SidebarBackgroundId, print: AppBackgroundPrint }),
  ),
  pixels: Schema.optional(
    Schema.Struct({
      backgroundId: Schema.optional(SidebarBackgroundId),
      print: AppBackgroundPrint,
    }),
  ),
  characters: Schema.optional(Schema.Struct({ print: AppBackgroundPrint })),
  flowing: Schema.optional(Schema.Struct({ print: AppBackgroundPrint })),
});
export type RememberedAppBackgrounds = typeof RememberedAppBackgrounds.Type;

const AppBackgroundTuning = {
  // Retired with the drawn dot pattern: rows written while it existed carry
  // these, so they still decode, and nothing reads them.
  patternEnabled: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(true))),
  patternOpacity: AppBackgroundPercent.pipe(Schema.withDecodingDefaultType(Effect.succeed(22))),
  patternSpeed: AppBackgroundPercent.pipe(Schema.withDecodingDefaultType(Effect.succeed(50))),
  patternIntensity: AppBackgroundPercent.pipe(Schema.withDecodingDefaultType(Effect.succeed(35))),
  /** Whether a photo keeps the ordered-dither print treatment. */
  photoDithered: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(true))),
  /** How much of a photo shows through the page. */
  photoOpacity: AppBackgroundPercent.pipe(Schema.withDecodingDefaultType(Effect.succeed(42))),
  scope: AppBackgroundScope.pipe(
    Schema.withDecodingDefaultType(Effect.succeed("welcome" as const)),
  ),
  /** Whether an everywhere ground also runs under the sidebar. */
  coversSidebar: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  /** The print of the ground in use; on a plain page, of the one it replaced. */
  ...AppBackgroundPrint.fields,
  /** Absent until a person goes from one ground to another. It draws nothing and holds no photo in the library. */
  remembered: Schema.optional(RememberedAppBackgrounds),
  /** What the pixel ground draws; read by no other kind. */
  scene: Schema.optional(AppBackgroundScene),
  // Retired with the character field: rows that chose it carry these, so they
  // still decode, and nothing reads them.
  characterSet: Schema.optional(AppBackgroundCharacterSet),
  characterDensity: Schema.optional(AppBackgroundPercent),
  characterSpeed: Schema.optional(AppBackgroundPercent),
  characterPattern: Schema.optional(AppBackgroundCharacterPattern),
};

/** Retired: the drawn dot pattern. It decodes and resolves to the plain page. */
const ThemeAppBackground = Schema.Struct({
  kind: Schema.Literal("theme"),
  ...AppBackgroundTuning,
});

const PhotoAppBackground = Schema.Struct({
  kind: Schema.Literal("photo"),
  backgroundId: SidebarBackgroundId,
  ...AppBackgroundTuning,
});

const BuiltinAppBackground = Schema.Struct({
  kind: Schema.Literal("builtin"),
  presetId: AppBackgroundPresetId,
  ...AppBackgroundTuning,
});

/**
 * Retired: a field of pulsing characters. It decodes and is drawn as the pixel
 * ground (`currentAppBackground` in the theme policy).
 */
const CharactersAppBackground = Schema.Struct({
  kind: Schema.Literal("characters"),
  ...AppBackgroundTuning,
});

/**
 * The pixel ground: square cells at a few ordered-dither levels. A landscape has
 * colours of its own; Burst, Drift and a person's photo are drawn in the theme's
 * ink with one glow. The effect cell and tones size it.
 */
const PixelsAppBackground = Schema.Struct({
  kind: Schema.Literal("pixels"),
  /** The photo the Picture scene prints, from the shared image library. */
  backgroundId: Schema.optional(SidebarBackgroundId),
  ...AppBackgroundTuning,
});

/**
 * A field of large, soft colour that drifts like ink in water. Its stops are
 * taken from the theme's accent and it carries no picture. Motion Still holds
 * one frame; absent or Wave lets it keep moving.
 */
const FlowingAppBackground = Schema.Struct({
  kind: Schema.Literal("flowing"),
  ...AppBackgroundTuning,
});

/**
 * Which ground the plain page replaced: its kind and the picture it named. The
 * plain page carries the tuning itself, so the two together are that ground.
 */
const PreviousAppBackground = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("builtin"), presetId: AppBackgroundPresetId }),
  Schema.Struct({ kind: Schema.Literal("photo"), backgroundId: SidebarBackgroundId }),
  Schema.Struct({ kind: Schema.Literal("characters") }),
  Schema.Struct({
    kind: Schema.Literal("pixels"),
    backgroundId: Schema.optional(SidebarBackgroundId),
  }),
  Schema.Struct({ kind: Schema.Literal("flowing") }),
]);

const NoneAppBackground = Schema.Struct({
  kind: Schema.Literal("none"),
  /**
   * What Appearance's Backdrop brings back. Absent on a plain page that
   * replaced nothing and on every row written before it was kept, which then
   * bring back the default. It draws nothing and holds no photo in the library.
   */
  previous: Schema.optional(PreviousAppBackground),
  ...AppBackgroundTuning,
});

export const AppBackground = Schema.Union([
  ThemeAppBackground,
  BuiltinAppBackground,
  PhotoAppBackground,
  CharactersAppBackground,
  PixelsAppBackground,
  FlowingAppBackground,
  NoneAppBackground,
]);
export type AppBackground = typeof AppBackground.Type;

// The retired pattern kind still decodes so older rows load. A new install
// opens on the Ridges landscape: it stands under New thread's words and along
// the foot of a thread, and None takes it away in one click. Rows saved since
// the ground existed carry their own choice, "none" included, so this reaches
// fresh installs and Reset only.
export const DEFAULT_APP_BACKGROUND: AppBackground = Schema.decodeSync(
  AppBackground,
  STRICT_DECODE_OPTIONS,
)({
  kind: "pixels",
  scene: "ridges",
});

// What a row written before the ground existed replays as. Those people saw
// a plain page, and a replay must not repaint what they already had.
const PLAIN_APP_BACKGROUND: AppBackground = Schema.decodeSync(
  AppBackground,
  STRICT_DECODE_OPTIONS,
)({ kind: "none" });

/**
 * How much colour the chrome carries; the palette itself stays the preset's.
 * "default" and "vivid" both draw the colour look (vivid is the retired name
 * for what is now the default, kept so stored rows decode); "mono" is the grey
 * look the app had before colour became the default.
 */
export const ThemeStyle = Schema.Literals(["default", "vivid", "mono"]);
export type ThemeStyle = typeof ThemeStyle.Type;

/** How firmly the derived washes and edges draw: one step each way from standard. */
export const ThemeCustomContrast = Schema.Literals(["soft", "standard", "firm"]);
export type ThemeCustomContrast = typeof ThemeCustomContrast.Type;

/**
 * The seeds a Custom preset is built from for one mode: the ground (the page
 * colour), the ink (the text colour), an accent, and a contrast step. Every
 * other role is derived from them.
 */
export const ThemeCustomSeeds = Schema.Struct({
  ground: ThemeHexColor,
  ink: ThemeHexColor,
  accent: ThemeHexColor,
  contrast: ThemeCustomContrast,
});
export type ThemeCustomSeeds = typeof ThemeCustomSeeds.Type;

/** The id the preset pickers use for the preset built from the seeds. */
export const CUSTOM_THEME_PRESET_ID = "custom";

/** Neutral baseline for the continuous built-in preset contrast slider (0–100). */
export const DEFAULT_PRESET_CONTRAST = 50;

export const ThemePresetContrast = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
export type ThemePresetContrast = typeof ThemePresetContrast.Type;

export const ThemeSettings = Schema.Struct({
  mode: ThemeMode,
  lightPresetId: Schema.optional(ThemePresetId),
  darkPresetId: Schema.optional(ThemePresetId),
  /**
   * How much room rows and gutters take. Absent reads as comfortable. Optional
   * so rows written before the control existed still decode.
   */
  density: Schema.optional(ThemeDensity),
  /** Absent means flat, so a theme saved before the choice existed stays as it is. */
  depth: Schema.optional(ThemeDepth),
  /**
   * Seeds for the Custom preset, per mode. Optional so older rows decode; the
   * Custom preset resolves only for a mode that has them.
   */
  customThemeLight: Schema.optional(ThemeCustomSeeds),
  customThemeDark: Schema.optional(ThemeCustomSeeds),
  /**
   * Continuous contrast tuning (0–100, default 50) for built-in theme presets.
   * Values below 50 soften hairlines and control separation; values above 50
   * sharpen borders, controls, and muted text while preserving WCAG floors.
   * Ignored when Increased contrast is on or a Custom preset is active.
   */
  presetContrast: Schema.optional(ThemePresetContrast),
  /**
   * Grayscale text smoothing on a Mac: "auto" and "on" smooth; "off" leaves
   * the system default, which draws fuller, grainier strokes. The weights are
   * the same either way. Absent reads as "on", the default since 2026-11-16;
   * a stored "off" stays off. Optional so old rows decode.
   */
  fontSmoothing: Schema.optional(ThemeFontSmoothing),
  // Retired: nothing ever read these two. They stay optional so journal
  // events and projection rows written while they existed still replay, and
  // new settings no longer carry them.
  translucency: Schema.optional(ThemeTranslucency),
  timestampFormat: Schema.optional(ThemeTimestampFormat),
  typography: ThemeTypography,
  semanticOverrides: ThemeSemanticOverrides,
  // Optional on the wire so journal events and projection rows written before
  // sidebar backgrounds existed still replay cleanly.
  sidebarBackground: SidebarBackground.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_SIDEBAR_BACKGROUND)),
  ),
  // Optional on the wire so journal events and projection rows written before
  // the application background existed still replay; they decode to the plain
  // page they showed, not to today's default picture.
  appBackground: AppBackground.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(PLAIN_APP_BACKGROUND)),
  ),
  /**
   * How much of the theme's sidebar colour lies over the glass behind the
   * sidebar and the card gutters, in percent. Absent means the glass level's
   * own default (Subtle or Strong); set, it replaces both. Optional so rows
   * written before the slider existed still decode.
   */
  glassTint: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 90 }))),
  /**
   * Absent, "default" and "vivid" draw the colour look: an accent, status
   * hues, board marks, and Project accents. "mono" keeps
   * the chrome grey. Optional so rows written before the choice existed still
   * decode, as the colour look.
   */
  style: Schema.optional(ThemeStyle),
  increasedContrast: Schema.Boolean,
  reducedMotion: Schema.Boolean,
  reducedTransparency: Schema.Boolean,
});
export type ThemeSettings = typeof ThemeSettings.Type;

/**
 * The coat each glass level lays over the window until a person sets a Tint, by
 * theme mode: one coat of the workspace colour, in percent. Raised from 84/70
 * (light) and 66/50 (dark) because the text of apps behind the window read
 * through the thinner coat (maintainer request, 2026-11-15); a stored Tint is
 * kept as the person set it.
 */
export const GLASS_TINT_DEFAULTS = {
  light: { subtle: 88, strong: 76 },
  dark: { subtle: 74, strong: 58 },
} as const;

/**
 * The thinnest coat painted, by theme mode, whatever Tint is saved. At the
 * former 62% dark coat the window's grey matched a dark desktop and the glass
 * read as a solid fill, so the floor now counts on the native material's own
 * tint under the coat instead of a bare white or black desktop. The saved value
 * is untouched; only the paint is clamped.
 */
export const GLASS_TINT_FLOOR = { light: 45, dark: 45 } as const;

/**
 * The coat a light window paints for the thinnest Tint; thicker ones spread
 * evenly from it up to 90%, so the slider moves the window over its whole
 * range. Dark paints the Tint as it is. At 45% a light page over a dark desktop
 * was grey and a search field's hint read 3.1:1 on it.
 */
export const LIGHT_GLASS_COAT_FLOOR = GLASS_TINT_DEFAULTS.light.strong;

/**
 * Where the Opacity slider stands until a person moves it: the Tint that paints
 * the ground each level paints by itself.
 */
export const GLASS_TINT_RESTS = {
  light: { subtle: 65, strong: 45 },
  dark: GLASS_TINT_DEFAULTS.dark,
} as const;

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  mode: "system",
  fontSmoothing: "on",
  typography: {
    ui: {
      // The platform face (SF Pro on a Mac): it is what makes Octant read as
      // a native app. Geist stays bundled as a choice on Settings › Text.
      family: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      size: 14,
      weight: 400,
    },
    editor: {
      family:
        "'Geist Mono Variable', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
      size: 13,
      weight: 400,
      lineHeight: 1.5,
      ligatures: true,
    },
    terminal: {
      // Nerd Font families sit after the text faces so prompt glyphs (starship,
      // powerlevel10k, lsd) resolve per character on machines that have one
      // installed, without changing how ordinary text renders.
      family: "'Geist Mono Variable', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', monospace",
      size: 12,
      weight: 400,
      lineHeight: 1.4,
      ligatures: false,
    },
  },
  semanticOverrides: [],
  sidebarBackground: DEFAULT_SIDEBAR_BACKGROUND,
  appBackground: DEFAULT_APP_BACKGROUND,
  increasedContrast: false,
  reducedMotion: false,
  reducedTransparency: false,
};

export const ThemeSettingsUpdated = Schema.Struct({
  settings: ThemeSettings,
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type ThemeSettingsUpdated = typeof ThemeSettingsUpdated.Type;

export const UpdateThemeSettings = Schema.Struct({
  kind: Schema.Literal("update-theme-settings"),
  settings: ThemeSettings,
  expectedVersion: Schema.optional(AggregateVersion),
});
export type UpdateThemeSettings = typeof UpdateThemeSettings.Type;

export const ThemeBootstrap = Schema.Struct({
  settings: ThemeSettings,
  version: AggregateVersion,
});
export type ThemeBootstrap = typeof ThemeBootstrap.Type;

export const ThemeCommand = Schema.Union([UpdateThemeSettings]);
export type ThemeCommand = typeof ThemeCommand.Type;

export const ThemeCommandResult = Schema.Struct({
  kind: Schema.Literal("theme-settings-replaced"),
  settings: ThemeSettings,
  version: AggregateVersion,
});
export type ThemeCommandResult = typeof ThemeCommandResult.Type;

export const ThemeFailure = Schema.Union([
  Schema.Struct({
    category: Schema.Literal("invalid"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("conflict"),
    message: NonEmptyTrimmedString,
    expectedVersion: AggregateVersion,
    actualVersion: AggregateVersion,
  }),
  Schema.Struct({
    category: Schema.Literal("unavailable"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("recovery-required"),
    message: NonEmptyTrimmedString,
  }),
]);
export type ThemeFailure = typeof ThemeFailure.Type;

export const MAX_SIDEBAR_BACKGROUND_BYTES = 8_388_608;
export const SIDEBAR_BACKGROUND_MAX_WIDTH = 4096;
export const SIDEBAR_BACKGROUND_MAX_HEIGHT = 4096;
export const SIDEBAR_BACKGROUND_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export const SidebarBackgroundMetadata = Schema.Struct({
  id: SidebarBackgroundId,
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  mediaType: Schema.Literals(SIDEBAR_BACKGROUND_MEDIA_TYPES),
  byteLength: NonNegativeInt,
  width: PositiveInt,
  height: PositiveInt,
  uploadedAt: UtcTimestamp,
});
export type SidebarBackgroundMetadata = typeof SidebarBackgroundMetadata.Type;

export const SidebarBackgroundUploadResult = Schema.Struct({
  backgroundId: SidebarBackgroundId,
});
export type SidebarBackgroundUploadResult = typeof SidebarBackgroundUploadResult.Type;

export const SidebarBackgroundListResult = Schema.Struct({
  backgrounds: Schema.Array(SidebarBackgroundMetadata),
});
export type SidebarBackgroundListResult = typeof SidebarBackgroundListResult.Type;

export const UpdateSidebarBackground = Schema.Struct({
  kind: Schema.Literal("update-sidebar-background"),
  background: SidebarBackground,
  expectedVersion: Schema.optional(AggregateVersion),
});
export type UpdateSidebarBackground = typeof UpdateSidebarBackground.Type;

export const DeleteSidebarBackground = Schema.Struct({
  kind: Schema.Literal("delete-sidebar-background"),
  backgroundId: SidebarBackgroundId,
});
export type DeleteSidebarBackground = typeof DeleteSidebarBackground.Type;

export const decodeThemeMode = Schema.decodeUnknownSync(ThemeMode, STRICT_DECODE_OPTIONS);
export const decodeThemePresetId = Schema.decodeUnknownSync(ThemePresetId, STRICT_DECODE_OPTIONS);
export const decodeThemeTokenRole = Schema.decodeUnknownSync(ThemeTokenRole, STRICT_DECODE_OPTIONS);
export const decodeThemeHexColor = Schema.decodeUnknownSync(ThemeHexColor, STRICT_DECODE_OPTIONS);
export const decodeThemeFontFamily = Schema.decodeUnknownSync(
  ThemeFontFamily,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeFontSize = Schema.decodeUnknownSync(ThemeFontSize, STRICT_DECODE_OPTIONS);
export const decodeThemeFontWeight = Schema.decodeUnknownSync(
  ThemeFontWeight,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeLineHeight = Schema.decodeUnknownSync(
  ThemeLineHeight,
  STRICT_DECODE_OPTIONS,
);
export const decodeTypographyUi = Schema.decodeUnknownSync(TypographyUi, STRICT_DECODE_OPTIONS);
export const decodeTypographyEditor = Schema.decodeUnknownSync(
  TypographyEditor,
  STRICT_DECODE_OPTIONS,
);
export const decodeTypographyTerminal = Schema.decodeUnknownSync(
  TypographyTerminal,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeTypography = Schema.decodeUnknownSync(
  ThemeTypography,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeSemanticOverrideEntry = Schema.decodeUnknownSync(
  ThemeSemanticOverrideEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeSemanticOverrides = Schema.decodeUnknownSync(
  ThemeSemanticOverrides,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeSettings = Schema.decodeUnknownSync(ThemeSettings, STRICT_DECODE_OPTIONS);
export const decodeThemeSettingsUpdated = Schema.decodeUnknownSync(
  ThemeSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeUpdateThemeSettings = Schema.decodeUnknownSync(
  UpdateThemeSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeBootstrap = Schema.decodeUnknownSync(ThemeBootstrap, STRICT_DECODE_OPTIONS);
export const decodeThemeCommand = Schema.decodeUnknownSync(ThemeCommand, STRICT_DECODE_OPTIONS);
export const decodeThemeCommandResult = Schema.decodeUnknownSync(
  ThemeCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeThemeFailure = Schema.decodeUnknownSync(ThemeFailure, STRICT_DECODE_OPTIONS);
export const decodeSidebarBackgroundId = Schema.decodeUnknownSync(
  SidebarBackgroundId,
  STRICT_DECODE_OPTIONS,
);
export const decodeSidebarBackgroundPresetId = Schema.decodeUnknownSync(
  SidebarBackgroundPresetId,
  STRICT_DECODE_OPTIONS,
);
export const decodeSidebarBackground = Schema.decodeUnknownSync(
  SidebarBackground,
  STRICT_DECODE_OPTIONS,
);
export const decodeAppBackground = Schema.decodeUnknownSync(AppBackground, STRICT_DECODE_OPTIONS);
export const decodeSidebarBackgroundMetadata = Schema.decodeUnknownSync(
  SidebarBackgroundMetadata,
  STRICT_DECODE_OPTIONS,
);
export const decodeSidebarBackgroundUploadResult = Schema.decodeUnknownSync(
  SidebarBackgroundUploadResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeSidebarBackgroundListResult = Schema.decodeUnknownSync(
  SidebarBackgroundListResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeUpdateSidebarBackground = Schema.decodeUnknownSync(
  UpdateSidebarBackground,
  STRICT_DECODE_OPTIONS,
);
export const decodeDeleteSidebarBackground = Schema.decodeUnknownSync(
  DeleteSidebarBackground,
  STRICT_DECODE_OPTIONS,
);
