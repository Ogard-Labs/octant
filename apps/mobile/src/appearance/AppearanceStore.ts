import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { ExpoSecureStringStorage } from "@octant/client-runtime";
import { PHONE_LIMIT, shippedMobilePlaces, type Destination } from "../navigation/places";
import { SIDEBAR_MAX, SIDEBAR_MIN } from "../navigation/columns";
import {
  clampEffect,
  DEFAULT_EFFECT,
  GROUND_PATTERNS,
  type GroundEffect,
  type GroundPicture,
} from "../../design-system/groundPrint";
import {
  isCustomAccentId,
  isCustomSurfaceToneId,
  isCustomTintStrength,
  isMobileThemePresetId,
} from "../../design-system/tokens";
import type {
  AccentStylePreference,
  ColorSchemePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SignatureGroundLook,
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

export interface AppearancePreferences {
  readonly navigation?: NavigationPreferences;
  readonly hiddenActivity?: ReadonlyArray<ActivitySection>;
  readonly threadArrangement: MobileThreadArrangement;
  readonly threadDensity: ThreadDensity;
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  /** Data URI or file URI for custom wallpaper. */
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
}

/** A fresh install starts on Soft glow with the effect off, like the desktop. */
export const DEFAULT_APPEARANCE: AppearancePreferences = {
  // The system look: a picture is drawn only once the person chooses one.
  picture: "plain",
  threadArrangement: "status",
  threadDensity: "comfortable",
  effect: DEFAULT_EFFECT,
  colorSchemePreference: "system",
  surfaceStyle: "glass",
  accentStyle: "colour",
};

const PICTURES: ReadonlyArray<GroundPicture> = [
  "soft-glow",
  "soft-graphite",
  "soft-sunset",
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

export function parseAppearancePreferences(raw: string | null): AppearancePreferences {
  if (raw === null || raw.length === 0) return DEFAULT_APPEARANCE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_APPEARANCE;
    const record = parsed as Record<string, unknown>;
    // A device that stored the retired Activity arrangement opens the list,
    // and the next save writes the list in its place.
    const threadArrangement: MobileThreadArrangement =
      record.threadArrangement === "projects" ? "projects" : "status";
    const threadDensity: ThreadDensity =
      record.threadDensity === "compact" || record.threadDensity === "spacious"
        ? record.threadDensity
        : DEFAULT_APPEARANCE.threadDensity;
    const hidden = record.hiddenActivity;
    const hiddenActivity = Array.isArray(hidden)
      ? activitySections.filter((key) => hidden.includes(key))
      : [];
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
    const picture = parsePicture(record);
    if (picture === "custom" && typeof record.customImageUri === "string") {
      return { ...base, picture, customImageUri: record.customImageUri };
    }
    return { ...base, picture: picture === "custom" ? "plain" : picture };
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
  readonly load: () => Promise<AppearancePreferences>;
  readonly save: (prefs: AppearancePreferences) => Promise<void>;
  readonly saveCustomImage: (dataUri: string) => Promise<AppearancePreferences>;
  readonly clearCustomImage: () => Promise<AppearancePreferences>;
  readonly setColorSchemePreference: (
    preference: ColorSchemePreference,
  ) => Promise<AppearancePreferences>;
  readonly setSurfaceStyle: (style: SurfaceStylePreference) => Promise<AppearancePreferences>;
  readonly setThemeSource: (source: string | undefined) => Promise<AppearancePreferences>;
  readonly setThemePresetId: (
    presetId: MobileThemePresetId,
    signatureGround?: SignatureGroundLook,
  ) => Promise<AppearancePreferences>;
  readonly saveCustomTheme: (theme: MobileCustomTheme) => Promise<AppearancePreferences>;
  readonly selectCustomTheme: (themeId: string) => Promise<AppearancePreferences>;
  readonly deleteCustomTheme: (themeId: string) => Promise<AppearancePreferences>;
  readonly setAccentStyle: (style: AccentStylePreference) => Promise<AppearancePreferences>;
  readonly setPicture: (
    picture: Exclude<GroundPicture, "custom">,
  ) => Promise<AppearancePreferences>;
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
    const meta: Record<string, unknown> = {
      navigation: prefs.navigation,
      threadArrangement: prefs.threadArrangement,
      threadDensity: prefs.threadDensity,
      hiddenActivity: prefs.hiddenActivity,
      picture: prefs.picture,
      effect: prefs.effect,
      colorSchemePreference: prefs.colorSchemePreference,
      surfaceStyle: prefs.surfaceStyle,
      themeSource: prefs.themeSource,
      themePresetId: prefs.themePresetId,
      customThemes: prefs.customThemes,
      activeCustomThemeId: prefs.activeCustomThemeId,
      accentStyle: prefs.accentStyle,
    };
    if (prefs.picture === "custom") {
      meta.customImageUri = "stored";
    }
    await storage.setItem(PREFS_KEY, JSON.stringify(meta));
  };

  const load = async (): Promise<AppearancePreferences> => {
    const prefs = parseAppearancePreferences(await storage.getItem(PREFS_KEY));
    if (prefs.picture !== "custom") {
      return prefs;
    }
    const { customImageUri: _stored, ...rest } = prefs;
    const image = await storage.getItem(IMAGE_KEY);
    if (image === null || image.length === 0 || !(await keepsWallpaper(image, options))) {
      return { ...rest, picture: "plain" };
    }
    return { ...rest, customImageUri: image };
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
    if (prefs.picture === "custom" && prefs.customImageUri !== undefined) {
      await storage.setItem(IMAGE_KEY, prefs.customImageUri);
      await writeMeta(prefs);
      await removeReplacedFile(previous, prefs.customImageUri);
      return;
    }
    await storage.deleteItem(IMAGE_KEY);
    await writeMeta({ ...prefs, picture: prefs.picture === "custom" ? "plain" : prefs.picture });
    await removeReplacedFile(previous, undefined);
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
      update((current) => ({ ...current, picture: "custom", customImageUri: dataUri })),
    clearCustomImage: () =>
      update(({ customImageUri: _removed, ...current }) => ({ ...current, picture: "plain" })),
    setColorSchemePreference: (preference) =>
      update((current) => ({ ...current, colorSchemePreference: preference })),
    setSurfaceStyle: (style) => update((current) => ({ ...current, surfaceStyle: style })),
    setThreadArrangement: (threadArrangement) =>
      update((current) => ({ ...current, threadArrangement })),
    setHiddenActivity: (hiddenActivity) => update((current) => ({ ...current, hiddenActivity })),
    setThreadDensity: (threadDensity) => update((current) => ({ ...current, threadDensity })),
    setThemeSource: (source) =>
      update(({ themeSource: _old, ...current }) =>
        source === undefined ? current : { ...current, themeSource: source },
      ),
    setThemePresetId: (presetId, signatureGround) =>
      update(({ themePresetId: _old, activeCustomThemeId: _custom, ...current }) => {
        const nextBase = presetId === "system" ? current : { ...current, themePresetId: presetId };
        if (signatureGround === undefined) return nextBase;
        const { customImageUri: _img, ...rest } = nextBase;
        return {
          ...rest,
          picture: signatureGround.picture,
          effect: clampEffect(signatureGround.effect),
        };
      }),
    saveCustomTheme: (theme) =>
      update((current) => {
        const clean = sanitizeCustomTheme(theme);
        if (clean === undefined) return current;
        const existing = current.customThemes ?? [];
        const without = existing.filter((entry) => entry.id !== clean.id);
        const nextList = [clean, ...without].slice(0, MAX_CUSTOM_THEMES);
        const {
          themeSource: _source,
          customImageUri: _img,
          activeCustomThemeId: _oldActive,
          ...rest
        } = current;
        return {
          ...rest,
          customThemes: nextList,
          activeCustomThemeId: clean.id,
          surfaceStyle: clean.surfaceStyle,
          accentStyle: clean.accent === "mono" ? "mono" : "colour",
          picture: clean.picture,
          effect: clean.effect,
        };
      }),
    selectCustomTheme: (themeId) =>
      update((current) => {
        const found = (current.customThemes ?? []).find((entry) => entry.id === themeId);
        if (found === undefined) return current;
        const { themeSource: _source, customImageUri: _img, ...rest } = current;
        return {
          ...rest,
          activeCustomThemeId: found.id,
          surfaceStyle: found.surfaceStyle,
          accentStyle: found.accent === "mono" ? "mono" : "colour",
          picture: found.picture,
          effect: found.effect,
        };
      }),
    deleteCustomTheme: (themeId) =>
      update((current) => {
        const nextList = (current.customThemes ?? []).filter((entry) => entry.id !== themeId);
        const { customThemes: _oldList, activeCustomThemeId: activeId, ...rest } = current;
        return {
          ...rest,
          ...(nextList.length > 0 ? { customThemes: nextList } : {}),
          ...(activeId !== undefined && activeId !== themeId
            ? { activeCustomThemeId: activeId }
            : {}),
        };
      }),
    setAccentStyle: (style) => update((current) => ({ ...current, accentStyle: style })),
    setPicture: (picture) =>
      update(({ customImageUri: _removed, ...current }) => ({ ...current, picture })),
    setEffect: (effect) => update((current) => ({ ...current, effect: clampEffect(effect) })),
  };
}
