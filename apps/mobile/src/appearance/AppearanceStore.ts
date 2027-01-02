import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { ExpoSecureStringStorage } from "@octant/client-runtime";
import type { TurnSendPreference } from "@octant/client-runtime/thread-queue-rules";
import { PHONE_LIMIT, shippedMobilePlaces, type Destination } from "../navigation/places";
import { SIDEBAR_MAX, SIDEBAR_MIN } from "../navigation/columns";
import {
  clampEffect,
  DEFAULT_EFFECT,
  GROUND_LANDSCAPES,
  GROUND_PATTERNS,
  type GroundEffect,
  type GroundPicture,
} from "../../design-system/groundPrint";
import {
  isCustomAccentId,
  isCustomSurfaceToneId,
  isCustomTintStrength,
  isMobileThemePresetId,
  MOBILE_PRESET_SIGNATURE_GROUND,
} from "../../design-system/tokens";
import { MOBILE_COPY } from "../copy";
import type {
  AccentStylePreference,
  ColorSchemePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "../../design-system";

const PREFS_KEY = "appearance.preferences.v1";
const IMAGE_KEY = "appearance.backgroundImage.v1";
export const MAX_CUSTOM_THEMES = 24;

export type ThreadDensity = "compact" | "comfortable" | "spacious";

export const activitySections = [
  "failed",
  "working",
  "finished",
  "recent",
  "pullRequests",
] as const;
export type ActivitySection = (typeof activitySections)[number];
export interface NavigationPreferences {
  readonly phone?: ReadonlyArray<Destination>;
  readonly rail?: ReadonlyArray<Destination>;
  readonly sidebarWidth?: number;
}

function parseNavigation(value: unknown): NavigationPreferences | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const places = shippedMobilePlaces();
  const read = (ids: unknown) =>
    Array.isArray(ids)
      ? [...new Set<unknown>(ids)].flatMap((id) =>
          places.filter((place) => place.id === id).map((place) => place.id),
        )
      : [];
  const phone = read(record.phone).slice(0, PHONE_LIMIT);
  const rail = read(record.rail);
  const width = record.sidebarWidth;
  return {
    ...(phone.length > 0 ? { phone } : {}),
    ...(rail.length > 0 ? { rail } : {}),
    ...(typeof width === "number" && Number.isFinite(width)
      ? { sidebarWidth: Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width))) }
      : {}),
  };
}

/** The parts of the look that a theme can bring with it and take away again. */
export interface AppearanceLook {
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly accentStyle: AccentStylePreference;
}

export const READING_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export type ReadingSpeed = (typeof READING_SPEEDS)[number];

/** Shares of the usual size, from smallest to largest. Code and the terminal go further. */
export const INTERFACE_TEXT_SIZES = [0.85, 0.9, 1, 1.1, 1.2, 1.35, 1.5] as const;
export const CODE_TEXT_SIZES = [0.75, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2] as const;

/** How the app behaves on this device; each is absent until the person changes it. */
export interface GeneralPreferences {
  /** The screen stays on while a thread the person has open is working. */
  readonly keepScreenOn?: boolean;
  readonly vibrationOff?: boolean;
  /** How fast a reply is read aloud; absent is the voice's own pace. */
  readonly readingSpeed?: ReadingSpeed;
  /** What Send does while a turn runs; absent steers, as on the computer. */
  readonly whileTurnRuns?: TurnSendPreference;
  /** Each over the system's own text size; absent is the usual size. */
  readonly interfaceTextSize?: number;
  readonly codeTextSize?: number;
  readonly terminalTextSize?: number;
}

export interface AppearancePreferences extends GeneralPreferences {
  readonly navigation?: NavigationPreferences;
  readonly hiddenActivity?: ReadonlyArray<ActivitySection>;
  readonly threadArrangement: MobileThreadArrangement;
  readonly threadDensity: ThreadDensity;
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  /**
   * Data URI or file URI of the person's own photo. It is kept while another
   * background or a theme is showing, and goes only when they remove it or
   * choose another photo.
   */
  readonly customImageUri?: string;
  /** User theme: light, dark, or follow OS. */
  readonly colorSchemePreference: ColorSchemePreference;
  /** Frosted glass vs solid flat panels. */
  readonly surfaceStyle: SurfaceStylePreference;
  readonly themeSource?: string;
  /** Local built-in palette preset on this device (`"system"` omitted for default). */
  readonly themePresetId?: MobileThemePresetId;
  /** User-created custom themes saved locally on this device. */
  readonly customThemes?: ReadonlyArray<MobileCustomTheme>;
  /** Active user-created custom theme ID when a custom theme is selected. */
  readonly activeCustomThemeId?: string;
  readonly accentStyle: AccentStylePreference;
  /**
   * The person's own look, set aside while a theme that brings its own is on.
   * Leaving that theme puts it back.
   */
  readonly ownLook?: AppearanceLook;
}

/** A fresh install has the landscape the desktop starts with, and no effect. */
export const DEFAULT_APPEARANCE: AppearancePreferences = {
  picture: "landscape-ridges",
  threadArrangement: "status",
  threadDensity: "comfortable",
  effect: DEFAULT_EFFECT,
  colorSchemePreference: "system",
  surfaceStyle: "glass",
  accentStyle: "colour",
};

const PICTURES: ReadonlyArray<GroundPicture> = [
  ...GROUND_LANDSCAPES,
  "soft-glow",
  "soft-graphite",
  "soft-sunset",
  "signal",
  "atmosphere",
  ...GROUND_PATTERNS,
  "custom",
  "plain",
];

function parseColorSchemePreference(value: unknown): ColorSchemePreference {
  if (value === "light" || value === "dark" || value === "system") return value;
  return "system";
}

function parseSurfaceStyle(value: unknown): SurfaceStylePreference {
  if (value === "flat" || value === "glass") return value;
  return "glass";
}

function parseAccentStyle(value: unknown): AccentStylePreference {
  if (value === "mono" || value === "colour") return value;
  return "colour";
}

function isPicture(value: unknown): value is GroundPicture {
  return PICTURES.some((picture) => picture === value);
}

/**
 * Preferences written before pictures existed carried a `backgroundMode`; it
 * replays as the ground it showed then, so nobody's phone changes on update.
 */
function parsePicture(parsed: Record<string, unknown>): GroundPicture {
  if (isPicture(parsed.picture)) return parsed.picture;
  if (parsed.backgroundMode === "atmosphere") return "atmosphere";
  if (parsed.backgroundMode === "custom") return "custom";
  return "plain";
}

/**
 * The plain page was once what every phone started on, and it was written down
 * with whatever else a person set. So one written before there were landscapes
 * is no choice, and the phone starts on today's. One written since is theirs.
 */
function parseOwnPicture(parsed: Record<string, unknown>, knowsLandscapes: boolean): GroundPicture {
  const picture = parsePicture(parsed);
  return picture === "plain" && !knowsLandscapes ? DEFAULT_APPEARANCE.picture : picture;
}

function parseEffect(value: unknown): GroundEffect {
  if (typeof value !== "object" || value === null) return DEFAULT_EFFECT;
  const record = value as Record<string, unknown>;
  const kind =
    record.kind === "pixelate" ||
    record.kind === "dither" ||
    record.kind === "halftone" ||
    record.kind === "scanlines" ||
    record.kind === "ascii" ||
    record.kind === "none"
      ? record.kind
      : "none";
  return clampEffect({
    kind,
    cell: typeof record.cell === "number" ? record.cell : DEFAULT_EFFECT.cell,
    levels: typeof record.levels === "number" ? record.levels : DEFAULT_EFFECT.levels,
  });
}

function sanitizeCustomTheme(value: unknown): MobileCustomTheme | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || record.id.trim().length === 0) return undefined;
  if (typeof record.name !== "string" || record.name.trim().length === 0) return undefined;
  if (!isCustomSurfaceToneId(record.surfaceTone)) return undefined;
  if (!isCustomAccentId(record.accent)) return undefined;
  const tintStrength = isCustomTintStrength(record.tintStrength) ? record.tintStrength : "balanced";
  const surfaceStyle = parseSurfaceStyle(record.surfaceStyle);
  const rawPicture = parsePicture(record);
  const picture: Exclude<GroundPicture, "custom"> = rawPicture === "custom" ? "plain" : rawPicture;
  return {
    id: record.id.trim().slice(0, 64),
    name: record.name.trim().slice(0, 32),
    surfaceTone: record.surfaceTone,
    accent: record.accent,
    tintStrength,
    surfaceStyle,
    picture,
    effect: parseEffect(record.effect),
  };
}

function parseCustomThemes(value: unknown): ReadonlyArray<MobileCustomTheme> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: MobileCustomTheme[] = [];
  for (const item of value) {
    const parsed = sanitizeCustomTheme(item);
    if (parsed === undefined || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    result.push(parsed);
    if (result.length >= MAX_CUSTOM_THEMES) break;
  }
  return result;
}

function parseLook(value: object, knowsLandscapes: boolean): AppearanceLook {
  const record = value as Record<string, unknown>;
  return {
    picture: parseOwnPicture(record, knowsLandscapes),
    effect: parseEffect(record.effect),
    surfaceStyle: parseSurfaceStyle(record.surfaceStyle),
    accentStyle: parseAccentStyle(record.accentStyle),
  };
}

/** The same preferences with no photo, wherever the photo was the background. */
function withoutPhoto(prefs: AppearancePreferences): AppearancePreferences {
  const { customImageUri: _gone, ownLook, ...rest } = prefs;
  const left = (picture: GroundPicture) =>
    picture === "custom" ? DEFAULT_APPEARANCE.picture : picture;
  return {
    ...rest,
    picture: left(prefs.picture),
    ...(ownLook === undefined ? {} : { ownLook: { ...ownLook, picture: left(ownLook.picture) } }),
  };
}

/** The parts of the look a theme the person made sets. */
function customThemeLook(theme: MobileCustomTheme): AppearanceLook {
  return {
    picture: theme.picture,
    effect: theme.effect,
    surfaceStyle: theme.surfaceStyle,
    accentStyle: theme.accent === "mono" ? "mono" : "colour",
  };
}

/** The parts of the look the theme in use sets; none for one that is only colours. */
function themeLook(prefs: AppearancePreferences): Partial<AppearanceLook> {
  const made = prefs.customThemes?.find((theme) => theme.id === prefs.activeCustomThemeId);
  if (made !== undefined) return customThemeLook(made);
  return MOBILE_PRESET_SIGNATURE_GROUND[prefs.themePresetId ?? "system"] ?? {};
}

/** The look the person chose themselves, under any theme that brings its own. */
function personalLook(prefs: AppearancePreferences): AppearanceLook {
  if (prefs.ownLook !== undefined) return prefs.ownLook;
  // Saved before the look was set aside: what the theme sets is the theme's,
  // and the rest is theirs.
  const theme = themeLook(prefs);
  return {
    picture: prefs.picture === theme.picture ? DEFAULT_APPEARANCE.picture : prefs.picture,
    effect: prefs.effect.kind === theme.effect?.kind ? DEFAULT_APPEARANCE.effect : prefs.effect,
    surfaceStyle:
      prefs.surfaceStyle === theme.surfaceStyle
        ? DEFAULT_APPEARANCE.surfaceStyle
        : prefs.surfaceStyle,
    accentStyle:
      prefs.accentStyle === theme.accentStyle ? DEFAULT_APPEARANCE.accentStyle : prefs.accentStyle,
  };
}

/** Shows a built-in theme: its colours, and its own background when it has one. */
function withPreset(
  prefs: AppearancePreferences,
  presetId: MobileThemePresetId,
): AppearancePreferences {
  const own = personalLook(prefs);
  const { themePresetId: _preset, activeCustomThemeId: _theme, ownLook: _own, ...rest } = prefs;
  const next = presetId === "system" ? rest : { ...rest, themePresetId: presetId };
  const signature = MOBILE_PRESET_SIGNATURE_GROUND[presetId];
  if (signature === undefined) return { ...next, ...own };
  return {
    ...next,
    ...own,
    picture: signature.picture,
    effect: clampEffect(signature.effect),
    ownLook: own,
  };
}

/** Shows a theme the person made, with everything it was saved with. */
function withCustomTheme(
  prefs: AppearancePreferences,
  theme: MobileCustomTheme,
): AppearancePreferences {
  const { themeSource: _source, ...rest } = prefs;
  return {
    ...rest,
    activeCustomThemeId: theme.id,
    ...customThemeLook(theme),
    ownLook: personalLook(prefs),
  };
}

/**
 * A part of the look the person set themselves. While a theme's look is on it
 * joins theirs too, so it stays when they leave the theme.
 */
function withOwnChoice(
  prefs: AppearancePreferences,
  choice: Partial<AppearanceLook>,
): AppearancePreferences {
  return {
    ...prefs,
    ...choice,
    ...(prefs.ownLook === undefined ? {} : { ownLook: { ...prefs.ownLook, ...choice } }),
  };
}

export function parseAppearancePreferences(raw: string | null): AppearancePreferences {
  if (raw === null || raw.length === 0) return DEFAULT_APPEARANCE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_APPEARANCE;
    const record = parsed as Record<string, unknown>;
    // A device that stored the retired Activity arrangement opens the list,
    // and the next save writes the list in its place.
    const threadArrangement: MobileThreadArrangement =
      record.threadArrangement === "projects" || record.threadArrangement === "folders"
        ? record.threadArrangement
        : "status";
    const threadDensity: ThreadDensity =
      record.threadDensity === "compact" || record.threadDensity === "spacious"
        ? record.threadDensity
        : DEFAULT_APPEARANCE.threadDensity;
    const hidden = record.hiddenActivity;
    const hiddenActivity = Array.isArray(hidden)
      ? activitySections.filter((key) => hidden.includes(key))
      : [];
    const readingSpeed = READING_SPEEDS.find((speed) => speed === record.readingSpeed);
    const size = (steps: ReadonlyArray<number>, key: string) => {
      const kept = steps.find((step) => step === record[key]);
      return kept === undefined || kept === 1 ? {} : { [key]: kept };
    };
    const navigation = parseNavigation(record.navigation);
    const customThemes = parseCustomThemes(record.customThemes);
    const activeCustomThemeId =
      typeof record.activeCustomThemeId === "string" &&
      customThemes.some((theme) => theme.id === record.activeCustomThemeId)
        ? record.activeCustomThemeId
        : undefined;
    const base = {
      ...(navigation ? { navigation } : {}),
      ...(hiddenActivity.length ? { hiddenActivity } : {}),
      ...(record.keepScreenOn === true ? { keepScreenOn: true } : {}),
      ...(record.vibrationOff === true ? { vibrationOff: true } : {}),
      ...(readingSpeed === undefined || readingSpeed === 1 ? {} : { readingSpeed }),
      ...(record.whileTurnRuns === "queue" ? { whileTurnRuns: "queue" as const } : {}),
      ...size(INTERFACE_TEXT_SIZES, "interfaceTextSize"),
      ...size(CODE_TEXT_SIZES, "codeTextSize"),
      ...size(CODE_TEXT_SIZES, "terminalTextSize"),
      threadArrangement,
      threadDensity,
      effect: parseEffect(record.effect),
      colorSchemePreference: parseColorSchemePreference(record.colorSchemePreference),
      surfaceStyle: parseSurfaceStyle(record.surfaceStyle),
      ...(typeof record.themeSource === "string" && record.themeSource.length > 0
        ? { themeSource: record.themeSource }
        : {}),
      ...(isMobileThemePresetId(record.themePresetId) && record.themePresetId !== "system"
        ? { themePresetId: record.themePresetId }
        : {}),
      ...(customThemes.length > 0 ? { customThemes } : {}),
      ...(activeCustomThemeId !== undefined ? { activeCustomThemeId } : {}),
      accentStyle: parseAccentStyle(record.accentStyle),
    };
    const own = record.ownLook;
    const knowsLandscapes = record.knowsLandscapes === true;
    const prefs: AppearancePreferences = {
      ...base,
      // A theme the person made says itself what it stands on.
      picture: parseOwnPicture(record, knowsLandscapes || activeCustomThemeId !== undefined),
      ...(typeof record.customImageUri === "string"
        ? { customImageUri: record.customImageUri }
        : {}),
      ...(typeof own === "object" && own !== null
        ? { ownLook: parseLook(own, knowsLandscapes) }
        : {}),
    };
    return prefs.customImageUri === undefined ? withoutPhoto(prefs) : prefs;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export interface AppearanceStore {
  readonly setNavigation: (navigation: NavigationPreferences) => Promise<AppearancePreferences>;
  readonly setThreadArrangement: (
    arrangement: MobileThreadArrangement,
  ) => Promise<AppearancePreferences>;
  readonly setHiddenActivity: (
    sections: ReadonlyArray<ActivitySection>,
  ) => Promise<AppearancePreferences>;
  readonly setThreadDensity: (density: ThreadDensity) => Promise<AppearancePreferences>;
  readonly setGeneral: (choice: GeneralPreferences) => Promise<AppearancePreferences>;
  readonly load: () => Promise<AppearancePreferences>;
  readonly save: (prefs: AppearancePreferences) => Promise<void>;
  readonly saveCustomImage: (dataUri: string) => Promise<AppearancePreferences>;
  readonly clearCustomImage: () => Promise<AppearancePreferences>;
  readonly setColorSchemePreference: (
    preference: ColorSchemePreference,
  ) => Promise<AppearancePreferences>;
  readonly setSurfaceStyle: (style: SurfaceStylePreference) => Promise<AppearancePreferences>;
  readonly setThemeSource: (source: string | undefined) => Promise<AppearancePreferences>;
  readonly setThemePresetId: (presetId: MobileThemePresetId) => Promise<AppearancePreferences>;
  readonly saveCustomTheme: (theme: MobileCustomTheme) => Promise<AppearancePreferences>;
  readonly selectCustomTheme: (themeId: string) => Promise<AppearancePreferences>;
  readonly deleteCustomTheme: (themeId: string) => Promise<AppearancePreferences>;
  readonly setAccentStyle: (style: AccentStylePreference) => Promise<AppearancePreferences>;
  /** `"custom"` shows the photo already kept; without one nothing changes. */
  readonly setPicture: (picture: GroundPicture) => Promise<AppearancePreferences>;
  readonly setEffect: (effect: GroundEffect) => Promise<AppearancePreferences>;
}

export interface AppearanceStoreOptions {
  /** Whether a stored file wallpaper still exists on this device. */
  readonly fileExists?: (uri: string) => Promise<boolean>;
  /** Deletes a wallpaper file the app copied; must ignore files it does not own. */
  readonly removeFile?: (uri: string) => Promise<void>;
}

/**
 * A wallpaper stored as a file path can vanish when the system clears caches
 * or the app is restored onto a new phone. Data URIs live in the store itself
 * and always survive, so only file URIs are checked.
 */
export async function keepsWallpaper(
  uri: string,
  options: AppearanceStoreOptions,
): Promise<boolean> {
  if (!uri.startsWith("file:") || options.fileExists === undefined) return true;
  try {
    return await options.fileExists(uri);
  } catch {
    return false;
  }
}

/**
 * Local appearance preferences. Image payload lives in a separate storage key
 * so preference JSON stays small (SecureStore-friendly).
 */
export function createAppearanceStore(
  storage: ExpoSecureStringStorage,
  options: AppearanceStoreOptions = {},
): AppearanceStore {
  // Overlapping load-then-save writes can persist the earlier tap. Queue them
  // so the last requested mode is the one that remains.
  let writeTail: Promise<void> = Promise.resolve();
  const runExclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writeTail.then(work, work);
    writeTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const writeMeta = async (prefs: AppearancePreferences): Promise<void> => {
    const meta = {
      // A plain page written from here on is one the person chose.
      knowsLandscapes: true,
      navigation: prefs.navigation,
      threadArrangement: prefs.threadArrangement,
      threadDensity: prefs.threadDensity,
      hiddenActivity: prefs.hiddenActivity,
      keepScreenOn: prefs.keepScreenOn,
      vibrationOff: prefs.vibrationOff,
      readingSpeed: prefs.readingSpeed,
      whileTurnRuns: prefs.whileTurnRuns,
      interfaceTextSize: prefs.interfaceTextSize,
      codeTextSize: prefs.codeTextSize,
      terminalTextSize: prefs.terminalTextSize,
      picture: prefs.picture,
      effect: prefs.effect,
      colorSchemePreference: prefs.colorSchemePreference,
      surfaceStyle: prefs.surfaceStyle,
      themeSource: prefs.themeSource,
      themePresetId: prefs.themePresetId,
      customThemes: prefs.customThemes,
      activeCustomThemeId: prefs.activeCustomThemeId,
      accentStyle: prefs.accentStyle,
      ownLook: prefs.ownLook,
      customImageUri: prefs.customImageUri === undefined ? undefined : "stored",
    };
    await storage.setItem(PREFS_KEY, JSON.stringify(meta));
  };

  const load = async (): Promise<AppearancePreferences> => {
    const prefs = parseAppearancePreferences(await storage.getItem(PREFS_KEY));
    if (prefs.customImageUri === undefined) return prefs;
    const image = await storage.getItem(IMAGE_KEY);
    if (image === null || image.length === 0 || !(await keepsWallpaper(image, options))) {
      return withoutPhoto(prefs);
    }
    return { ...prefs, customImageUri: image };
  };

  // The replaced copy is deleted only after the new state is stored, so a
  // failed save never strands the preferences without their wallpaper. A
  // failed delete leaves an orphan file, which is better than a failed save.
  const removeReplacedFile = async (previous: string | null, kept: string | undefined) => {
    if (previous === null || previous === kept || options.removeFile === undefined) return;
    try {
      await options.removeFile(previous);
    } catch {
      // Best effort.
    }
  };

  const save = async (prefs: AppearancePreferences): Promise<void> => {
    const previous = await storage.getItem(IMAGE_KEY);
    const image = prefs.customImageUri;
    if (image === undefined) {
      await storage.deleteItem(IMAGE_KEY);
      await writeMeta(withoutPhoto(prefs));
    } else {
      if (image !== previous) await storage.setItem(IMAGE_KEY, image);
      await writeMeta(prefs);
    }
    await removeReplacedFile(previous, image);
  };

  const update = (change: (current: AppearancePreferences) => AppearancePreferences) =>
    runExclusive(async () => {
      const next = change(await load());
      await save(next);
      return next;
    });

  return {
    load,
    save,
    setNavigation: (navigation) => update((current) => ({ ...current, navigation })),
    saveCustomImage: (dataUri) =>
      update((current) =>
        withOwnChoice({ ...current, customImageUri: dataUri }, { picture: "custom" }),
      ),
    clearCustomImage: () => update(withoutPhoto),
    setColorSchemePreference: (preference) =>
      update((current) => ({ ...current, colorSchemePreference: preference })),
    setSurfaceStyle: (surfaceStyle) =>
      update((current) => withOwnChoice(current, { surfaceStyle })),
    setThreadArrangement: (threadArrangement) =>
      update((current) => ({ ...current, threadArrangement })),
    setHiddenActivity: (hiddenActivity) => update((current) => ({ ...current, hiddenActivity })),
    setThreadDensity: (threadDensity) => update((current) => ({ ...current, threadDensity })),
    setGeneral: (choice) => update((current) => ({ ...current, ...choice })),
    setThemeSource: (source) =>
      update(({ themeSource: _old, ...current }) =>
        source === undefined ? current : { ...current, themeSource: source },
      ),
    setThemePresetId: (presetId) => update((current) => withPreset(current, presetId)),
    saveCustomTheme: (theme) =>
      update((current) => {
        const clean = sanitizeCustomTheme(theme);
        if (clean === undefined) return current;
        const existing = current.customThemes ?? [];
        const edited = existing.some((entry) => entry.id === clean.id);
        // Making room by dropping the oldest would delete a theme nobody
        // asked to delete.
        if (!edited && existing.length >= MAX_CUSTOM_THEMES) {
          throw new Error(MOBILE_COPY.themeLimitReached(MAX_CUSTOM_THEMES));
        }
        const customThemes = edited
          ? existing.map((entry) => (entry.id === clean.id ? clean : entry))
          : [clean, ...existing];
        return withCustomTheme({ ...current, customThemes }, clean);
      }),
    selectCustomTheme: (themeId) =>
      update((current) => {
        const found = (current.customThemes ?? []).find((entry) => entry.id === themeId);
        return found === undefined ? current : withCustomTheme(current, found);
      }),
    deleteCustomTheme: (themeId) =>
      update((current) => {
        const { customThemes = [], ...rest } = current;
        const left = customThemes.filter((entry) => entry.id !== themeId);
        const next = left.length === 0 ? rest : { ...rest, customThemes: left };
        return current.activeCustomThemeId === themeId
          ? withPreset(next, current.themePresetId ?? "system")
          : next;
      }),
    setAccentStyle: (accentStyle) => update((current) => withOwnChoice(current, { accentStyle })),
    setPicture: (picture) =>
      update((current) =>
        picture === "custom" && current.customImageUri === undefined
          ? current
          : withOwnChoice(current, { picture }),
      ),
    setEffect: (effect) =>
      update((current) => {
        const next = clampEffect(effect);
        const own = current.ownLook?.effect.kind;
        // Resizing an effect the theme brought does not make the effect theirs.
        return own !== undefined && next.kind === current.effect.kind && next.kind !== own
          ? { ...current, effect: next }
          : withOwnChoice(current, { effect: next });
      }),
  };
}
