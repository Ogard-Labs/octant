import {
  resolveSystemVoice,
  sortSystemVoices,
  type SavedSystemVoice,
  type SystemVoiceDescriptor,
  type SystemVoiceResolution,
} from "@octant/domain";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  readReadAloudPreferences,
  subscribeReadAloudPreferences,
  writeReadAloudPreferences,
} from "./readAloudPreferences";

export interface SystemVoiceCatalogSnapshot {
  readonly supported: boolean;
  readonly loaded: boolean;
  readonly descriptors: ReadonlyArray<SystemVoiceDescriptor>;
  readonly nativeByUri: ReadonlyMap<string, SpeechSynthesisVoice>;
}

/**
 * Reads the platform's currently available speech synthesis voices.
 * Handles environments without `speechSynthesis` and initial empty voice lists
 * while the browser populates them asynchronously.
 */
export function readSystemVoiceCatalog(): SystemVoiceCatalogSnapshot {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return { supported: false, loaded: true, descriptors: [], nativeByUri: new Map() };
  }
  const synth = window.speechSynthesis;
  if (typeof synth.getVoices !== "function") {
    return { supported: true, loaded: true, descriptors: [], nativeByUri: new Map() };
  }
  try {
    const raw = synth.getVoices();
    const descriptors: Array<SystemVoiceDescriptor> = [];
    const nativeByUri = new Map<string, SpeechSynthesisVoice>();
    for (const voice of raw) {
      if (typeof voice.voiceURI !== "string" || voice.voiceURI.length === 0) continue;
      if (nativeByUri.has(voice.voiceURI)) continue;
      nativeByUri.set(voice.voiceURI, voice);
      descriptors.push({
        voiceURI: voice.voiceURI,
        name: voice.name,
        lang: voice.lang,
        localService: voice.localService === true,
        default: voice.default === true,
      });
    }
    return {
      supported: true,
      loaded: descriptors.length > 0,
      descriptors,
      nativeByUri,
    };
  } catch {
    return { supported: true, loaded: true, descriptors: [], nativeByUri: new Map() };
  }
}

export interface SystemVoicesState {
  readonly supported: boolean;
  readonly loaded: boolean;
  readonly voices: ReadonlyArray<SystemVoiceDescriptor>;
  readonly saved: SavedSystemVoice | undefined;
  readonly resolution: SystemVoiceResolution;
  readonly selectVoice: (voice: SystemVoiceDescriptor | undefined) => void;
  readonly refresh: () => void;
}

/**
 * Lists and resolves this computer's speech synthesis voices. Subscribes to
 * `voiceschanged` so a voice list that starts empty populates without losing
 * the person's saved choice.
 */
export function useSystemVoices(preferredLocale?: string): SystemVoicesState {
  const prefs = useSyncExternalStore(
    subscribeReadAloudPreferences,
    readReadAloudPreferences,
    readReadAloudPreferences,
  );
  const [catalog, setCatalog] = useState<SystemVoiceCatalogSnapshot>(() =>
    readSystemVoiceCatalog(),
  );

  const refresh = useCallback(() => {
    const next = readSystemVoiceCatalog();
    setCatalog({ ...next, loaded: true });
  }, []);

  useEffect(() => {
    const current = readSystemVoiceCatalog();
    setCatalog(current);
    if (!current.supported || typeof window === "undefined") return undefined;
    const synth = window.speechSynthesis;
    const onVoicesChanged = () => {
      const next = readSystemVoiceCatalog();
      setCatalog({ ...next, loaded: true });
    };
    synth.addEventListener?.("voiceschanged", onVoicesChanged);
    // Some offline or headless engines never fire `voiceschanged` when the list
    // stays empty; settle loaded after a short tick so UI can reflect reality.
    const settleTimer = current.loaded
      ? undefined
      : window.setTimeout(() => {
          const next = readSystemVoiceCatalog();
          setCatalog({ ...next, loaded: true });
        }, 500);
    return () => {
      synth.removeEventListener?.("voiceschanged", onVoicesChanged);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, []);

  const locale =
    preferredLocale ?? (typeof navigator === "undefined" ? undefined : navigator.language);

  const voices = useMemo(
    () => sortSystemVoices(catalog.descriptors, locale),
    [catalog.descriptors, locale],
  );

  const resolution = useMemo(
    () => resolveSystemVoice(catalog.descriptors, prefs.systemVoice, locale),
    [catalog.descriptors, prefs.systemVoice, locale],
  );

  const selectVoice = useCallback((voice: SystemVoiceDescriptor | undefined) => {
    writeReadAloudPreferences({
      systemVoice:
        voice === undefined
          ? undefined
          : {
              voiceURI: voice.voiceURI,
              name: voice.name,
              lang: voice.lang,
              localService: voice.localService === true,
            },
    });
  }, []);

  return {
    supported: catalog.supported,
    loaded: catalog.loaded,
    voices,
    saved: prefs.systemVoice,
    resolution,
    selectVoice,
    refresh,
  };
}
