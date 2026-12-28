import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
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
import { exportThemeTokens, type ThemeExport, type ThemeExportFormat } from "@octant/theme/export";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendWithNewField } from "../lib/sendWithNewField";

/**
 * What an import did: it applied the theme (naming any photo left out), or
 * refused it and says why, for the line under the field it came from.
 */
export type ThemeImportOutcome =
  | { readonly status: "imported"; readonly missing: ReadonlyArray<MissingThemePhoto> }
  | { readonly status: "refused"; readonly reason?: string };

export type ThemeControllerStatus = "loading" | "ready" | "unavailable" | "conflict";

export interface ThemeController {
  readonly status: ThemeControllerStatus;
  readonly settings: ThemeSettings | undefined;
  readonly draft: ThemeSettings | undefined;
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
  // A write carries the version it expects, so two of them started from the
  // same render both claim it and the server rejects the second as a conflict.
  // Which one survives would then be whichever arrived first, not the one the
  // user chose last. Writes queue, and each reads the version as it goes out.
  const versionRef = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // A conflict means another window wrote these settings and the host reloaded
  // them. Anything already queued was composed from what this window held
  // before that, so sending it at the reloaded version would put the other
  // window's values back. Queued writes check this and stand down instead.
  const conflicts = useRef(0);

  // A reload that follows a refused write keeps the refusal's message: clearing
  // it put the draft back to the saved value with nothing said, so a choice
  // that did not stick looked like a control that did nothing.
  const load = useCallback(
    async (keepError = false) => {
      setStatus("loading");
      try {
        const bootstrap = await client.bootstrap();
        if (!mounted.current) return;
        setSettings(bootstrap.settings);
        savedRef.current = bootstrap.settings;
        setDraft(bootstrap.settings);
        draftRef.current = bootstrap.settings;
        setVersion(bootstrap.version);
        versionRef.current = bootstrap.version;
        if (!keepError) setError(undefined);
        setStatus("ready");
      } catch (cause) {
        if (!mounted.current) return;
        setStatus("unavailable");
        setError(cause instanceof Error ? cause.message : "Appearance settings are unavailable.");
      }
    },
    [client],
  );

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const updateDraft = useCallback((patch: Partial<ThemeSettings>) => {
    const current = draftRef.current;
    if (current === undefined) return;
    const next = { ...current, ...patch };
    draftRef.current = next;
    setDraft(next);
  }, []);

  const send = useCallback(
    async (next: ThemeSettings) => {
      try {
        const result = await sendWithNewField(client, next, withoutRemembered, (settings) =>
          client.execute({
            kind: "update-theme-settings",
            settings,
            expectedVersion: versionRef.current as never,
          }),
        );
        versionRef.current = result.version;
        if (!mounted.current) return false;
        setSettings(result.settings);
        savedRef.current = result.settings;
        // A later control may already be previewing another queued value. The
        // older response advances authoritative version/settings, but it must
        // not visually roll that newer choice back while its own write waits.
        if (draftRef.current === next) {
          draftRef.current = result.settings;
          setDraft(result.settings);
        }
        setVersion(result.version);
        setStatus("ready");
        setError(undefined);
        return true;
      } catch (cause) {
        if (!mounted.current) return false;
        if (cause instanceof ThemeClientFailure && cause.category === "conflict") {
          conflicts.current += 1;
          setStatus("conflict");
          setError(cause.message);
          void load(true);
        } else {
          // Refused without the field too, so the choice itself is at fault. A save
          // carries the whole theme: left in the draft, a refused choice would have
          // every later one refused with it.
          if (
            cause instanceof ThemeClientFailure &&
            cause.category === "invalid" &&
            withoutRemembered(next) !== next &&
            draftRef.current === next
          ) {
            draftRef.current = savedRef.current;
            setDraft(savedRef.current);
          }
          setStatus("unavailable");
          setError(
            cause instanceof Error ? cause.message : "Appearance settings could not be applied.",
          );
        }
        return false;
      }
    },
    [client, load],
  );

  const applyExact = useCallback(
    async (next: ThemeSettings) => {
      if (draftRef.current === undefined) return false;
      // Queued behind whatever is already in flight, so this write expects the
      // version that one produced rather than the version this render saw.
      const startedAt = conflicts.current;
      const started = queue.current;
      const write = started
        .catch(() => undefined)
        .then(async () => (conflicts.current === startedAt ? await send(next) : false));
      queue.current = write;
      return await write;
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
    draftRef.current = settings;
    setDraft(settings);
    setError(undefined);
    setStatus("ready");
  }, [settings]);

  const reset = useCallback(() => {
    draftRef.current = DEFAULT_THEME_SETTINGS;
    setDraft(DEFAULT_THEME_SETTINGS);
    setError(undefined);
    void applyExact(DEFAULT_THEME_SETTINGS);
  }, [applyExact]);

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
        draftRef.current = imported;
        setDraft(imported);
        setError(undefined);
        void applyExact(imported);
        return { status: "imported", missing };
      } catch (cause) {
        return {
          status: "refused",
          reason: cause instanceof Error ? cause.message : "This theme could not be imported.",
        };
      }
    },
    [applyExact],
  );

  const exportJson = useCallback(
    () => (settings === undefined ? undefined : serializeOctantTheme(draft ?? settings)),
    [draft, settings],
  );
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
