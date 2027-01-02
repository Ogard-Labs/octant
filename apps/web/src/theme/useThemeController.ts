import {
  DEFAULT_THEME_SETTINGS,
  type AppBackgroundPrint,
  type ThemeSettings,
} from "@octant/contracts/theme";
import {
  createThemeClient,
  ThemeClientFailure,
  type ThemeClient,
} from "@octant/client-runtime/theme-client";
import {
  importThemeSettings,
  serializeOctantTheme,
  type MissingThemePhoto,
} from "@octant/theme/import";
import { currentAppBackground, landscapeOf, rememberingEarlier } from "@octant/domain/theme-policy";
import { exportThemeTokens, type ThemeExport, type ThemeExportFormat } from "@octant/theme/export";
import { overridesDroppedInAnyShownMode } from "@octant/theme/fallback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { reapplyChange, sameValue, SAVE_ATTEMPTS } from "../lib/reapplyChange";
import { sendWithNewField } from "../lib/sendWithNewField";
import { LATER_BACKGROUND } from "./laterBackground";

/**
 * What an import did: it applied the theme (naming any photo left out), or
 * refused it and says why, for the line under the field it came from.
 */
export type ThemeImportOutcome =
  | { readonly status: "imported"; readonly missing: ReadonlyArray<MissingThemePhoto> }
  | { readonly status: "refused"; readonly reason?: string };

/** One change the host has not saved yet. */
interface ThemeWrite {
  /**
   * The theme the change was made on, with the changes before it that were
   * still waiting, and which reading of the host's settings that came from.
   */
  readonly before: ThemeSettings;
  readonly reading: number;
  readonly next: ThemeSettings;
  /** A reset or an import is the whole theme, not one change to it. */
  readonly whole: boolean;
}

export type ThemeControllerStatus = "loading" | "ready" | "unavailable" | "conflict";

export interface ThemeController {
  readonly status: ThemeControllerStatus;
  readonly settings: ThemeSettings | undefined;
  readonly draft: ThemeSettings | undefined;
  /** The draft as it is by now, for work that can outlast the page it began on. */
  readonly latest: () => ThemeSettings | undefined;
  readonly version: number;
  readonly error: string | undefined;
  readonly hasDraftChanges: boolean;
  readonly updateDraft: (patch: Partial<ThemeSettings>) => void;
  readonly apply: () => Promise<boolean>;
  /** Save one change now, bypassing the draft the editor accumulates. */
  readonly applyPatch: (patch: Partial<ThemeSettings>) => Promise<boolean>;
  readonly cancel: () => void;
  readonly reset: () => void;
  /**
   * Applies a theme file. `photoIds` are the ids in this host's photo library:
   * a photo the file names that is not among them is left out instead of
   * pointing at an image that cannot load.
   */
  readonly importJson: (
    value: string,
    options?: { readonly photoIds?: ReadonlySet<string> },
  ) => ThemeImportOutcome;
  readonly exportJson: () => string | undefined;
  /**
   * The theme as design tokens for a project outside Octant, in the format the
   * project consumes. Undefined before the host has answered with a theme —
   * there is nothing to export until then.
   */
  readonly exportTokens: (format: ThemeExportFormat) => ThemeExport | undefined;
}

export function useThemeController(options: {
  readonly client?: ThemeClient;
  readonly serverUrl: string;
  readonly windowCapability: string;
}): ThemeController {
  const client = useMemo(
    () =>
      options.client ??
      createThemeClient({
        baseUrl: options.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: options.windowCapability,
      }),
    [options.client, options.serverUrl, options.windowCapability],
  );
  const [status, setStatus] = useState<ThemeControllerStatus>("loading");
  const [settings, setSettings] = useState<ThemeSettings>();
  const [draft, setDraft] = useState<ThemeSettings>();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  const draftRef = useRef<ThemeSettings | undefined>(undefined);
  // What the host last answered with, which a refused draft goes back to.
  const savedRef = useRef<ThemeSettings | undefined>(undefined);
  // The theme the next change is made on, so what differs is that change. One on
  // its way to the host counts: going back on it is a change of its own.
  const draftFrom = useRef<Pick<ThemeWrite, "before" | "reading"> | undefined>(undefined);
  // The changes the draft shows and the host has not saved, oldest first. Saves
  // that wait are here, and so are those that failed.
  const unsaved = useRef<ReadonlyArray<ThemeWrite>>([]);
  // A write carries the version it expects, so two of them started from the
  // same render both claim it and the server rejects the second as a conflict.
  // Which one survives would then be whichever arrived first, not the one the
  // user chose last. Writes queue, and each reads the version as it goes out.
  const versionRef = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Counts the times this window read settings another one had saved, or had a
  // choice refused. A change made before that, queued or still a draft, is put
  // onto what is saved before it goes out.
  const readings = useRef(0);
  // Whether the error is about a choice that was put back. No later save holds that
  // choice, so its reason stays until the next change is made.
  const putBack = useRef(false);

  const accept = useCallback((saved: ThemeSettings, savedVersion: number) => {
    setSettings(saved);
    savedRef.current = saved;
    setVersion(savedVersion);
    versionRef.current = savedVersion;
  }, []);

  const showDraft = useCallback((next: ThemeSettings, from: ThemeSettings) => {
    draftRef.current = next;
    draftFrom.current = { before: from, reading: readings.current };
    setDraft(next);
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const bootstrap = await client.bootstrap();
      if (!mounted.current) return;
      accept(bootstrap.settings, bootstrap.version);
      unsaved.current = [];
      showDraft(bootstrap.settings, bootstrap.settings);
      setError(undefined);
      setStatus("ready");
    } catch (cause) {
      if (!mounted.current) return;
      setStatus("unavailable");
      setError(cause instanceof Error ? cause.message : "Appearance settings are unavailable.");
    }
  }, [accept, client, showDraft]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const latest = useCallback(() => draftRef.current, []);

  const updateDraft = useCallback((patch: Partial<ThemeSettings>) => {
    const current = draftRef.current;
    if (current === undefined) return;
    const next = { ...current, ...patch };
    draftRef.current = next;
    setDraft(next);
  }, []);

  const send = useCallback(
    async (write: ThemeWrite) => {
      let { next } = write;
      const putOnNewest = () => {
        const newest = savedRef.current;
        if (newest === undefined) return;
        const at = unsaved.current.indexOf(write);
        const changes = at < 0 ? [write] : unsaved.current.slice(0, at + 1);
        const moved = changes.reduce(reapplyThemeChange, newest);
        if (draftRef.current === next) showDraft(moved, moved);
        next = moved;
      };
      if (write.reading !== readings.current) putOnNewest();
      for (let attempt = 1; ; attempt += 1) {
        try {
          const result = await sendWithNewField(client, next, WITHOUT_NEWER_FIELDS, (settings) =>
            client.execute({
              kind: "update-theme-settings",
              settings,
              expectedVersion: versionRef.current as never,
            }),
          );
          versionRef.current = result.version;
          if (!mounted.current) return false;
          accept(result.settings, result.version);
          // The theme just saved held every change before this one as well.
          unsaved.current = unsaved.current.slice(unsaved.current.indexOf(write) + 1);
          // A later control may already be previewing another queued value. The
          // older response advances authoritative version/settings, but it must
          // not visually roll that newer choice back while its own write waits.
          if (draftRef.current === next) showDraft(result.settings, result.settings);
          setStatus("ready");
          if (!putBack.current) setError(undefined);
          return true;
        } catch (cause) {
          if (!mounted.current) return false;
          if (cause instanceof ThemeClientFailure && cause.category === "conflict") {
            // Another window saved first. This change goes onto what it saved.
            const newest = await client.bootstrap().catch(() => undefined);
            if (!mounted.current) return false;
            if (newest !== undefined) {
              readings.current += 1;
              accept(newest.settings, newest.version);
              putOnNewest();
              if (attempt < SAVE_ATTEMPTS) continue;
            }
            putBack.current = false;
            setStatus("conflict");
            setError(
              "This change is shown here but not saved, because another window changed these settings at the same time. Make it again to save it.",
            );
            return false;
          }
          // Refused without the field too, so the choice itself is at fault. A save
          // carries the whole theme: left in the draft, or in a change that waits
          // behind it, a refused choice would have every later one refused with it.
          const saved = savedRef.current;
          const invalid = cause instanceof ThemeClientFailure && cause.category === "invalid";
          const later =
            invalid &&
            mayBeLaterBackground(next.appBackground) &&
            !sameValue(next.appBackground, saved?.appBackground) &&
            !overridesDroppedInAnyShownMode(next);
          const refused =
            saved !== undefined &&
            (later || (invalid && WITHOUT_NEWER_FIELDS.some((without) => without(next) !== next)));
          if (refused) {
            readings.current += 1;
            if (draftRef.current === next) {
              unsaved.current = [];
              showDraft(saved, saved);
            } else {
              unsaved.current = unsaved.current.filter((waiting) => waiting !== write);
            }
          }
          putBack.current = refused;
          setStatus("unavailable");
          setError(
            later
              ? LATER_BACKGROUND
              : cause instanceof Error
                ? cause.message
                : "Appearance settings could not be applied.",
          );
          return false;
        }
      }
    },
    [accept, client, showDraft],
  );

  const applyExact = useCallback(
    async (next: ThemeSettings, whole = false) => {
      const from = draftFrom.current;
      if (from === undefined) return false;
      const write: ThemeWrite = { ...from, next, whole };
      unsaved.current = [...unsaved.current, write];
      draftFrom.current = { ...from, before: next };
      putBack.current = false;
      // Queued behind whatever is already in flight, so this write expects the
      // version that one produced rather than the version this render saw.
      const started = queue.current;
      const sent = started.catch(() => undefined).then(() => send(write));
      queue.current = sent;
      return await sent;
    },
    [send],
  );

  const apply = useCallback(async () => {
    if (draft === undefined) return false;
    return applyExact(draft);
  }, [applyExact, draft]);

  /**
   * Save one change immediately, without going through the draft.
   *
   * The editor's Apply button saves whatever the draft has accumulated, which
   * is right for a form the user is composing. A control that takes effect the
   * moment it is pressed cannot use that path: `updateDraft` schedules a state
   * update, so an `apply` in the same tick would save the draft as it stood
   * *before* the press. Passing the patch straight through keeps the saved
   * value the one the user just chose.
   */
  const applyPatch = useCallback(
    async (patch: Partial<ThemeSettings>) => {
      const current = draftRef.current;
      if (current === undefined) return false;
      const next = { ...current, ...patch };
      draftRef.current = next;
      setDraft(next);
      setError(undefined);
      setStatus("ready");
      return applyExact(next);
    },
    [applyExact],
  );

  const cancel = useCallback(() => {
    if (settings === undefined) return;
    unsaved.current = [];
    showDraft(settings, settings);
    setError(undefined);
    setStatus("ready");
  }, [settings, showDraft]);

  const reset = useCallback(() => {
    showDraft(DEFAULT_THEME_SETTINGS, DEFAULT_THEME_SETTINGS);
    setError(undefined);
    void applyExact(DEFAULT_THEME_SETTINGS, true);
  }, [applyExact, showDraft]);

  const importJson = useCallback(
    (value: string, options?: { readonly photoIds?: ReadonlySet<string> }): ThemeImportOutcome => {
      // A refusal is the field's to say, under the pasted text; the page's
      // notice slot is for the theme's own state.
      if (value.length > 256_000) {
        return {
          status: "refused",
          reason: "This theme is too large. Use a JSON file smaller than 256 KB.",
        };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        return { status: "refused", reason: "This is not valid JSON." };
      }
      try {
        const { settings: imported, missing } = importThemeSettings(parsed, options);
        showDraft(imported, imported);
        setError(undefined);
        void applyExact(imported, true);
        return { status: "imported", missing };
      } catch (cause) {
        return {
          status: "refused",
          reason: cause instanceof Error ? cause.message : "This theme could not be imported.",
        };
      }
    },
    [applyExact, showDraft],
  );

  const exportJson = useCallback(() => {
    const source = draft ?? settings;
    if (source === undefined) return undefined;
    // The ground as it is drawn, not a retired one it was saved as.
    return serializeOctantTheme({
      ...source,
      appBackground: currentAppBackground(source.appBackground),
    });
  }, [draft, settings]);
  // Exports the draft when there is one: what the user is looking at is what
  // they mean to hand to the project.
  const exportTokens = useCallback(
    (format: ThemeExportFormat) => {
      const source = draft ?? settings;
      if (source === undefined) return undefined;
      try {
        return exportThemeTokens(source, {
          format,
          includeTypography: true,
        });
      } catch {
        return undefined;
      }
    },
    [draft, settings],
  );
  const hasDraftChanges =
    settings !== undefined &&
    draft !== undefined &&
    JSON.stringify(settings) !== JSON.stringify(draft);
  return {
    status,
    settings,
    draft,
    latest,
    version,
    error,
    hasDraftChanges,
    updateDraft,
    apply,
    applyPatch,
    cancel,
    reset,
    importJson,
    exportJson,
    exportTokens,
  };
}

/** The theme as a host from before the grounds a person has left were kept reads it. */
function withoutRemembered(settings: ThemeSettings): ThemeSettings {
  if (settings.appBackground.remembered === undefined) return settings;
  const { remembered: _remembered, ...appBackground } = settings.appBackground;
  return { ...settings, appBackground };
}

/** The theme as a host from before a landscape's strength was a choice reads it. */
function withoutStrength(settings: ThemeSettings): ThemeSettings {
  const { remembered, strength, ...appBackground } = settings.appBackground;
  const grounds = Object.entries(remembered ?? {}) as ReadonlyArray<
    [string, { readonly print: AppBackgroundPrint }]
  >;
  if (strength === undefined && grounds.every(([, ground]) => ground.print.strength === undefined))
    return settings;
  const kept = Object.fromEntries(
    grounds.map(([kind, ground]) => {
      const { strength: _strength, ...print } = ground.print;
      return [kind, { ...ground, print }];
    }),
  );
  return {
    ...settings,
    appBackground: {
      ...appBackground,
      ...(remembered === undefined ? {} : { remembered: kept as typeof remembered }),
    },
  };
}

/** The theme as a host from before the later backgrounds reads one that only remembers them. */
function withoutLaterMemories(settings: ThemeSettings): ThemeSettings {
  const appBackground = rememberingEarlier(settings.appBackground);
  return sameValue(appBackground, settings.appBackground)
    ? settings
    : { ...settings, appBackground };
}

/** What an older host may not know of a theme, newest first. */
const WITHOUT_NEWER_FIELDS = [withoutLaterMemories, withoutStrength, withoutRemembered];

/** Whether the theme's ground is a landscape or a picture, which an older host may not have. */
function mayBeLaterBackground(background: ThemeSettings["appBackground"]): boolean {
  return (
    background.kind === "builtin" ||
    (background.kind === "pixels" &&
      background.scene !== "ridges" &&
      landscapeOf(background.scene) !== undefined)
  );
}

/** The change on the newest theme. An accent and Mono are one choice kept in two fields. */
function reapplyThemeChange(newest: ThemeSettings, change: ThemeWrite): ThemeSettings {
  const { before, next } = change;
  if (change.whole) return next;
  const moved = { ...newest, ...reapplyChange(before, next, newest) };
  if (before.style === next.style && sameValue(before.semanticOverrides, next.semanticOverrides)) {
    return moved;
  }
  const { style: _style, ...rest } = moved;
  return {
    ...rest,
    ...(next.style === undefined ? {} : { style: next.style }),
    semanticOverrides: next.semanticOverrides,
  };
}
