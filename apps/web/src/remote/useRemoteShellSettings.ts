import {
  decodeHostAnswer,
  SHELL_SETTINGS_PATH,
  ShellSettingsReading,
  type ShellSettings,
} from "@octant/contracts";
import { useEffect, useMemo, useSyncExternalStore } from "react";

export interface RemoteShellSettingsPort {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

/** What a page shows of that computer's settings. */
interface ShownSettings {
  /** With the changes on their way; undefined until they have been read. */
  readonly settings: ShellSettings | undefined;
  /** Nothing has come back yet, neither the settings nor that they can't be read. */
  readonly opening: boolean;
  /** A change is on its way. */
  readonly busy: boolean;
  readonly error: string | undefined;
}

export interface RemoteShellSettingsState extends ShownSettings {
  /** Answers whether that computer took the change. */
  readonly update: (patch: Partial<ShellSettings>) => Promise<boolean>;
  /** Reads them again. What was read before stays until the answer is there. */
  readonly retry: () => void;
}

const NOTHING_READ: ShownSettings = {
  settings: undefined,
  opening: true,
  busy: false,
  error: undefined,
};

/**
 * One paired computer's settings. A change shows at once and goes out when the
 * one before it is answered, so a person who goes from one field to the next
 * loses neither. A replacement must name the revision the person actually
 * edited: getting a fresh version and applying an old form to it could undo a
 * synced rule. So a refused change takes those that waited behind it with it,
 * and the page shows what the computer holds.
 */
function createRemoteShellSettings(port: RemoteShellSettingsPort) {
  const listeners = new Set<() => void>();
  let shown = NOTHING_READ;
  let held: ShellSettingsReading | undefined;
  let asked: ReadonlyArray<Partial<ShellSettings>> = [];
  let last: Promise<unknown> = Promise.resolve();
  let reading: AbortController | undefined;

  const show = (facts: Pick<ShownSettings, "opening" | "error">) => {
    shown = {
      settings:
        held === undefined
          ? undefined
          : asked.reduce<ShellSettings>(
              (settings, patch) => ({ ...settings, ...patch }),
              held.settings,
            ),
      busy: asked.length > 0,
      ...facts,
    };
    for (const listener of listeners) listener();
  };
  const request = (init: RequestInit) =>
    port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), init);

  const read = () => {
    reading?.abort();
    const controller = new AbortController();
    reading = controller;
    show({ opening: shown.opening, error: undefined });
    void (async () => {
      let error: string | undefined = "Could not read settings from that computer.";
      try {
        const response = await request({
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (response.ok) {
          const value = decodeHostAnswer(ShellSettingsReading)(await response.json());
          if (controller.signal.aborted) return;
          held = value;
          error = undefined;
        }
      } catch {
        // The same retry is available when a host is offline or incompatible.
      }
      if (!controller.signal.aborted) show({ opening: false, error });
    })();
  };

  /** What the computer holds after the change, or why it does not hold it. */
  const replace = async (
    from: ShellSettingsReading,
    patch: Partial<ShellSettings>,
  ): Promise<ShellSettingsReading | string> => {
    try {
      const response = await request({
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: from.version,
          settings: { ...from.settings, ...patch },
        }),
      });
      if (response.ok) return decodeHostAnswer(ShellSettingsReading)(await response.json());
      return response.status === 409
        ? "Settings changed on that computer. Reload them before trying again."
        : "That computer did not save the setting.";
    } catch {
      return "That computer could not be reached to save the setting.";
    }
  };

  const update = (patch: Partial<ShellSettings>): Promise<boolean> => {
    if (held === undefined) return Promise.resolve(false);
    // An answer read before this change may not take the place of what it leaves.
    reading?.abort();
    asked = [...asked, patch];
    show({ opening: false, error: undefined });
    const taken = last.then(async () => {
      if (held === undefined || !asked.includes(patch)) return false;
      const answer = await replace(held, patch);
      if (typeof answer === "string") {
        asked = [];
        show({ opening: false, error: answer });
        return false;
      }
      held = answer;
      asked = asked.slice(1);
      show({ opening: false, error: undefined });
      return true;
    });
    last = taken;
    return taken;
  };

  return {
    shown: () => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    read,
    stopReading: () => reading?.abort(),
    update,
  };
}

/** The settings of the computer behind `port`; nothing is read while there is none. */
export function useRemoteShellSettings(
  port: RemoteShellSettingsPort | undefined,
): RemoteShellSettingsState {
  const computer = useMemo(
    () => (port === undefined ? undefined : createRemoteShellSettings(port)),
    [port],
  );
  useEffect(() => {
    computer?.read();
    return () => computer?.stopReading();
  }, [computer]);
  const shown = useSyncExternalStore(
    computer?.subscribe ?? subscribeToNothing,
    computer?.shown ?? nothingRead,
  );
  return useMemo(
    () => ({
      ...shown,
      update: computer?.update ?? refuse,
      retry: computer?.read ?? ignore,
    }),
    [computer, shown],
  );
}

const nothingRead = () => NOTHING_READ;
const subscribeToNothing = () => () => undefined;
const refuse = async () => false;
const ignore = () => undefined;
