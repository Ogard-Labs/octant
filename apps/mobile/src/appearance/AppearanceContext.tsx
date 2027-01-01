import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Appearance, Platform } from "react-native";
import {
  ThemeProvider,
  type AccentStylePreference,
  type ColorSchemePreference,
  type GroundEffect,
  type GroundPicture,
  type MobileCustomTheme,
  type MobileThemePresetId,
  type SurfaceStylePreference,
} from "../../design-system";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { ThemeEditorSlot, type ThemeEditor } from "./themeEditor";
import { allowVibration } from "../ui/haptics";
import { TextSizesContext, type TextSizes } from "../ui/textSizes";
import { removeManagedWallpaperFile, wallpaperFileExists } from "./wallpaperFile";
import {
  createAppearanceStore,
  DEFAULT_APPEARANCE,
  type AppearancePreferences,
  type NavigationPreferences,
  type AppearanceStore,
  type ThreadDensity,
  type ActivitySection,
  type GeneralPreferences,
} from "./AppearanceStore";

export interface AppearanceContextValue {
  readonly setNavigation: (navigation: NavigationPreferences) => void;
  readonly preferences: AppearancePreferences;
  readonly ready: boolean;
  readonly setCustomBackground: (dataUri: string) => Promise<void>;
  readonly clearCustomBackground: () => Promise<void>;
  /** `"custom"` shows the photo already kept on this device. */
  readonly setPicture: (picture: GroundPicture) => Promise<void>;
  readonly setEffect: (effect: GroundEffect) => Promise<void>;
  readonly setColorSchemePreference: (preference: ColorSchemePreference) => Promise<void>;
  readonly setSurfaceStyle: (style: SurfaceStylePreference) => Promise<void>;
  readonly setThreadArrangement: (arrangement: MobileThreadArrangement) => void;
  readonly setHiddenActivity: (sections: ReadonlyArray<ActivitySection>) => void;
  readonly setThreadDensity: (density: ThreadDensity) => void;
  readonly setGeneral: (choice: GeneralPreferences) => void;
  readonly setThemeSource: (source: string | undefined) => Promise<void>;
  readonly setThemePresetId: (presetId: MobileThemePresetId) => Promise<void>;
  readonly saveCustomTheme: (theme: MobileCustomTheme) => Promise<void>;
  readonly selectCustomTheme: (themeId: string) => Promise<void>;
  readonly deleteCustomTheme: (themeId: string) => Promise<void>;
  readonly setAccentStyle: (style: AccentStylePreference) => Promise<void>;
}

const AppearanceContext = createContext<AppearanceContextValue | undefined>(undefined);

export function AppearanceProvider(props: {
  readonly children: ReactNode;
  readonly store?: AppearanceStore;
}) {
  const store = useMemo(
    () =>
      props.store ??
      createAppearanceStore(createExpoSecureStringStorage({ persistWeb: true }), {
        fileExists: wallpaperFileExists,
        removeFile: removeManagedWallpaperFile,
      }),
    [props.store],
  );
  const [preferences, setPreferences] = useState<AppearancePreferences>(DEFAULT_APPEARANCE);
  const [ready, setReady] = useState(false);
  const themeEditor = useRef<ThemeEditor | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    // A failed read of secure storage must not leave the app waiting on
    // `ready` forever; it falls back to the defaults already in state.
    void store
      .load()
      .then(
        (prefs) => {
          if (!cancelled) setPreferences(prefs);
        },
        () => undefined,
      )
      .then(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store]);

  useEffect(() => allowVibration(preferences.vibrationOff !== true), [preferences.vibrationOff]);

  // The system draws the bars, menus, sheets and alerts, so it has to know when
  // the person chose a scheme other than the phone's.
  useEffect(() => {
    if (!ready || Platform.OS === "web") return;
    const choice = preferences.colorSchemePreference;
    Appearance.setColorScheme(choice === "system" ? "auto" : choice);
  }, [preferences.colorSchemePreference, ready]);

  const setCustomBackground = useCallback(
    async (dataUri: string) => {
      const next = await store.saveCustomImage(dataUri);
      setPreferences(next);
    },
    [store],
  );

  const clearCustomBackground = useCallback(async () => {
    const next = await store.clearCustomImage();
    setPreferences(next);
  }, [store]);

  const setPicture = useCallback(
    async (picture: GroundPicture) => {
      const next = await store.setPicture(picture);
      setPreferences(next);
    },
    [store],
  );

  const setEffect = useCallback(
    async (effect: GroundEffect) => {
      const next = await store.setEffect(effect);
      setPreferences(next);
    },
    [store],
  );

  const setColorSchemePreference = useCallback(
    async (preference: ColorSchemePreference) => {
      const next = await store.setColorSchemePreference(preference);
      setPreferences(next);
    },
    [store],
  );

  const setSurfaceStyle = useCallback(
    async (style: SurfaceStylePreference) => {
      const next = await store.setSurfaceStyle(style);
      setPreferences(next);
    },
    [store],
  );

  const setThreadArrangement = useCallback(
    (threadArrangement: MobileThreadArrangement) => {
      setPreferences((current) => ({ ...current, threadArrangement }));
      void store.setThreadArrangement(threadArrangement).catch(() => {
        // A storage failure still leaves the current session in the chosen view.
      });
    },
    [store],
  );

  const setNavigation = useCallback(
    (navigation: NavigationPreferences) => {
      setPreferences((current) => ({ ...current, navigation }));
      void store.setNavigation(navigation).catch(() => {
        // A failed write leaves the layout in effect for this session.
      });
    },
    [store],
  );

  const setHiddenActivity = useCallback(
    (hiddenActivity: ReadonlyArray<ActivitySection>) => {
      setPreferences((current) => ({ ...current, hiddenActivity }));
      void store.setHiddenActivity(hiddenActivity).catch(() => {
        // The selection still applies for this session.
      });
    },
    [store],
  );

  const setThreadDensity = useCallback(
    (threadDensity: ThreadDensity) => {
      setPreferences((current) => ({ ...current, threadDensity }));
      void store.setThreadDensity(threadDensity).catch(() => {
        // Keep this session's spacing even when the device can't save it.
      });
    },
    [store],
  );
  const setGeneral = useCallback(
    (choice: GeneralPreferences) => {
      setPreferences((current) => ({ ...current, ...choice }));
      void store.setGeneral(choice).catch(() => {
        // The choice holds for this session even when the device can't save it.
      });
    },
    [store],
  );

  const setThemeSource = useCallback(
    async (source: string | undefined) => {
      setPreferences(await store.setThemeSource(source));
    },
    [store],
  );

  const setThemePresetId = useCallback(
    async (presetId: MobileThemePresetId) => {
      setPreferences(await store.setThemePresetId(presetId));
    },
    [store],
  );

  const saveCustomTheme = useCallback(
    async (theme: MobileCustomTheme) => {
      setPreferences(await store.saveCustomTheme(theme));
    },
    [store],
  );

  const selectCustomTheme = useCallback(
    async (themeId: string) => {
      setPreferences(await store.selectCustomTheme(themeId));
    },
    [store],
  );

  const deleteCustomTheme = useCallback(
    async (themeId: string) => {
      setPreferences(await store.deleteCustomTheme(themeId));
    },
    [store],
  );

  const setAccentStyle = useCallback(
    async (style: AccentStylePreference) => {
      const next = await store.setAccentStyle(style);
      setPreferences(next);
    },
    [store],
  );

  const activeCustomTheme = useMemo(
    () =>
      preferences.activeCustomThemeId === undefined
        ? undefined
        : (preferences.customThemes ?? []).find(
            (entry) => entry.id === preferences.activeCustomThemeId,
          ),
    [preferences.activeCustomThemeId, preferences.customThemes],
  );

  const value = useMemo(
    () => ({
      preferences,
      ready,
      setCustomBackground,
      clearCustomBackground,
      setPicture,
      setEffect,
      setColorSchemePreference,
      setSurfaceStyle,
      setThreadArrangement,
      setNavigation,
      setThreadDensity,
      setGeneral,
      setHiddenActivity,
      setThemeSource,
      setThemePresetId,
      saveCustomTheme,
      selectCustomTheme,
      deleteCustomTheme,
      setAccentStyle,
    }),
    [
      preferences,
      ready,
      setCustomBackground,
      clearCustomBackground,
      setPicture,
      setEffect,
      setColorSchemePreference,
      setSurfaceStyle,
      setThreadArrangement,
      setNavigation,
      setThreadDensity,
      setGeneral,
      setHiddenActivity,
      setThemeSource,
      setThemePresetId,
      saveCustomTheme,
      selectCustomTheme,
      deleteCustomTheme,
      setAccentStyle,
    ],
  );

  const { interfaceTextSize = 1, codeTextSize = 1, terminalTextSize = 1 } = preferences;
  const textSizes = useMemo<TextSizes>(
    () => ({ interface: interfaceTextSize, code: codeTextSize, terminal: terminalTextSize }),
    [codeTextSize, interfaceTextSize, terminalTextSize],
  );

  return (
    <AppearanceContext.Provider value={value}>
      <ThemeEditorSlot.Provider value={themeEditor}>
        <ThemeProvider
          accentStyle={preferences.accentStyle}
          backgroundDots={preferences.effect.cell}
          // The default is a landscape, which someone who chose another look never sees.
          backgroundPicture={ready ? preferences.picture : "plain"}
          customBackgroundUri={preferences.customImageUri}
          customTheme={activeCustomTheme}
          preference={preferences.colorSchemePreference}
          surfaceStyle={preferences.surfaceStyle}
          themePresetId={preferences.themePresetId ?? "system"}
        >
          <TextSizesContext.Provider value={textSizes}>{props.children}</TextSizesContext.Provider>
        </ThemeProvider>
      </ThemeEditorSlot.Provider>
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext);
  if (value === undefined) {
    throw new Error("useAppearance requires AppearanceProvider.");
  }
  return value;
}

export function useOptionalAppearance(): AppearanceContextValue | undefined {
  return useContext(AppearanceContext);
}
