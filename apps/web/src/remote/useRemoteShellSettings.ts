import {
  decodeHostAnswer,
  SHELL_SETTINGS_PATH,
  ShellSettingsReading,
  type ShellSettings,
} from "@octant/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

export interface RemoteShellSettingsPort {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

export interface RemoteShellSettingsState {
  readonly settings: ShellSettings | undefined;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly update: (patch: Partial<ShellSettings>) => Promise<boolean>;
  readonly retry: () => void;
}

/** A replacement must name the revision the person actually edited. Getting
 * a fresh version and applying an old form to it could undo a synced rule. */
export function useRemoteShellSettings(
  port: RemoteShellSettingsPort | undefined,
): RemoteShellSettingsState {
  const [reading, setReading] = useState<{
    readonly port: RemoteShellSettingsPort;
    readonly value: ShellSettingsReading;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const retry = useCallback(() => setAttempt((previous) => previous + 1), []);

  useEffect(() => {
    setReading(undefined);
    setError(undefined);
    if (port === undefined) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), {
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (response.ok) {
          const value = decodeHostAnswer(ShellSettingsReading)(await response.json());
          if (!controller.signal.aborted) setReading({ port, value });
          return;
        }
      } catch {
        // The same retry is available when a host is offline or incompatible.
      }
      if (!controller.signal.aborted) setError("Could not read settings from that computer.");
    })();
    return () => controller.abort();
  }, [port, attempt]);

  const update = useCallback(
    async (patch: Partial<ShellSettings>): Promise<boolean> => {
      if (port === undefined || reading?.port !== port || pending.current) return false;
      pending.current = true;
      setBusy(true);
      setError(undefined);
      try {
        const replaced = await port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            expectedVersion: reading.value.version,
            settings: { ...reading.value.settings, ...patch },
          }),
        });
        if (!replaced.ok) {
          setError(
            replaced.status === 409
              ? "Settings changed on that computer. Reload them before trying again."
              : "That computer did not save the setting.",
          );
          return false;
        }
        const value = decodeHostAnswer(ShellSettingsReading)(await replaced.json());
        setReading({ port, value });
        return true;
      } catch {
        setError("That computer could not be reached to save the setting.");
        return false;
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [port, reading],
  );

  return {
    settings: reading?.port === port ? reading?.value.settings : undefined,
    busy,
    error,
    update,
    retry,
  };
}
