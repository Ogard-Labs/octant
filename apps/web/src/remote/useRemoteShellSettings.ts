import {
  decodeHostAnswer,
  SHELL_SETTINGS_PATH,
  ShellSettingsReading,
  type ShellSettings,
} from "@octant/contracts";
import { useCallback, useEffect, useState } from "react";

export interface RemoteShellSettingsPort {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

export interface RemoteShellSettingsState {
  readonly settings: ShellSettings | undefined;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly update: (patch: Partial<ShellSettings>) => Promise<boolean>;
}

/**
 * Reads and updates the host's shell settings over a Full person-paired
 * session (`GET` / `POST /api/shell/settings`). The host refuses every other
 * device session on this route.
 */
export function useRemoteShellSettings(
  port: RemoteShellSettingsPort | undefined,
): RemoteShellSettingsState {
  const [settings, setSettings] = useState<ShellSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (port === undefined) {
      setSettings(undefined);
      setError(undefined);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), {
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const reading = decodeHostAnswer(ShellSettingsReading)(await response.json());
        if (!controller.signal.aborted) {
          setSettings(reading.settings);
          setError(undefined);
        }
      } catch {
        // Older or unavailable shell settings stay unset without crashing the surface.
      }
    })();
    return () => controller.abort();
  }, [port]);

  const update = useCallback(
    async (patch: Partial<ShellSettings>): Promise<boolean> => {
      if (port === undefined) return false;
      setBusy(true);
      setError(undefined);
      try {
        const url = new URL(SHELL_SETTINGS_PATH, port.baseUrl);
        const current = await port.fetch(url, {
          method: "GET",
          headers: { accept: "application/json" },
        });
        if (!current.ok) {
          setError("Could not read settings from that computer.");
          return false;
        }
        const reading = decodeHostAnswer(ShellSettingsReading)(await current.json());
        const replaced = await port.fetch(url, {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            expectedVersion: reading.version,
            settings: { ...reading.settings, ...patch },
          }),
        });
        if (!replaced.ok) {
          setError("That computer did not save the setting.");
          return false;
        }
        const body: unknown = await replaced.json();
        const saved = decodeHostAnswer(ShellSettingsReading)({
          settings: (body as { readonly settings?: unknown }).settings,
          version: (body as { readonly version?: unknown }).version,
        });
        setSettings(saved.settings);
        return true;
      } catch {
        setError("That computer could not be reached to save the setting.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [port],
  );

  return { settings, busy, error, update };
}
