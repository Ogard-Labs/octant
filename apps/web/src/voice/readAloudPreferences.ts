import type { ReadAloudMode, SavedSystemVoice } from "@octant/domain";

const MIN_SPEED = 0.75;
const MAX_SPEED = 2;
const DEFAULT_SPEED = 1;

function clampSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPEED;
  if (value <= MIN_SPEED) return MIN_SPEED;
  if (value >= MAX_SPEED) return MAX_SPEED;
  return Math.round(value * 100) / 100;
}

/**
 * Local read-aloud preferences on this computer (speed, full vs short mode,
 * and chosen system voice). Stored in this app's browser storage rather than
 * journaled host settings because system voice URIs are specific to this
 * computer and browser profile, just like microphone device IDs.
 */
const KEY = "octant.voice-read-aloud.v1";
const CHANGED = "octant-voice-read-aloud-prefs";

export interface ReadAloudPreferences {
  readonly speed: number;
  readonly mode: ReadAloudMode;
  readonly systemVoice: SavedSystemVoice | undefined;
}

const DEFAULT_PREFERENCES: ReadAloudPreferences = {
  speed: DEFAULT_SPEED,
  mode: "full",
  systemVoice: undefined,
};

let cachedRaw: string | null | undefined;
let cachedValue: ReadAloudPreferences = DEFAULT_PREFERENCES;

export function readReadAloudPreferences(): ReadAloudPreferences {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cachedRaw) return cachedValue;
    cachedRaw = raw;
    cachedValue = parsePreferences(raw);
    return cachedValue;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writeReadAloudPreferences(patch: Partial<ReadAloudPreferences>): boolean {
  const current = readReadAloudPreferences();
  const next: ReadAloudPreferences = {
    speed: patch.speed === undefined ? current.speed : clampSpeed(patch.speed),
    mode: patch.mode === undefined ? current.mode : patch.mode === "brief" ? "brief" : "full",
    systemVoice: "systemVoice" in patch ? patch.systemVoice : current.systemVoice,
  };
  try {
    const serialized = JSON.stringify({
      speed: next.speed,
      mode: next.mode,
      ...(next.systemVoice === undefined ? {} : { systemVoice: next.systemVoice }),
    });
    localStorage.setItem(KEY, serialized);
    cachedRaw = serialized;
    cachedValue = next;
    window.dispatchEvent(new Event(CHANGED));
    return true;
  } catch {
    return false;
  }
}

export function subscribeReadAloudPreferences(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", onStorage);
  };
}

function parsePreferences(raw: string | null): ReadAloudPreferences {
  if (raw === null || raw.length === 0) return DEFAULT_PREFERENCES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_PREFERENCES;
    const record = parsed as Record<string, unknown>;
    const speed = typeof record.speed === "number" ? clampSpeed(record.speed) : DEFAULT_SPEED;
    const mode: ReadAloudMode = record.mode === "brief" ? "brief" : "full";
    const systemVoice = parseSavedSystemVoice(record.systemVoice);
    return { speed, mode, systemVoice };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function parseSavedSystemVoice(value: unknown): SavedSystemVoice | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.voiceURI !== "string" ||
    record.voiceURI.length === 0 ||
    typeof record.name !== "string" ||
    record.name.length === 0 ||
    typeof record.lang !== "string"
  ) {
    return undefined;
  }
  return {
    voiceURI: record.voiceURI,
    name: record.name,
    lang: record.lang,
    localService: record.localService === true,
  };
}
