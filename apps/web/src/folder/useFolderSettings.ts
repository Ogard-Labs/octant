import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  AutoReviewer,
  ProviderInstanceId,
  ProviderModelId,
  FolderDefaultAccess,
  FolderSettings,
} from "@octant/contracts";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FolderSettingsChange {
  readonly defaultModel?:
    | { readonly providerInstanceId: ProviderInstanceId; readonly modelId: ProviderModelId }
    | undefined;
  readonly defaultAccess?: FolderDefaultAccess;
  /** Absent keeps the stored choice. */
  readonly defaultFullAccessSandbox?: boolean;
  /** Absent keeps the stored choice. */
  readonly defaultStrict?: boolean;
  /** Absent keeps the stored choice. */
  readonly autoReviewer?: AutoReviewer;
  /** Absent keeps the stored choice. */
  readonly restartContinuation?: boolean;
}

export interface FolderSettingsController {
  /**
   * Loading until the host first answers. Unsupported when there is no Work
   * client, the host predates Work settings, or the read failed; new threads
   * then fall back to the first available model, as they always did.
   */
  readonly status: "loading" | "ready" | "unsupported";
  /** Undefined until the host answers; a host that predates Work settings never does. */
  readonly settings: FolderSettings | undefined;
  readonly message: string | undefined;
  readonly busy: boolean;
  readonly update: (change: FolderSettingsChange) => Promise<boolean>;
}

/**
 * Work's defaults for new threads: read without listing threads where supported and
 * saved with the version they were read at, so a save made against an older
 * copy is refused by the host and the page reloads instead of overwriting.
 */
export function useFolderSettings(
  client: Pick<FolderThreadClient, "bootstrap" | "settings" | "execute"> | undefined,
  /**
   * Changes on a settings save, including from another window, or when
   * recovering a snapshot. Older hosts also bump it for thread activity.
   */
  changeRevision?: number,
): FolderSettingsController {
  const [settings, setSettings] = useState<FolderSettings>();
  const [status, setStatus] = useState<FolderSettingsController["status"]>(
    client === undefined ? "unsupported" : "loading",
  );
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Set before the first await, so a second change made before React
  // re-renders the disabled controls cannot send the same version twice.
  const saving = useRef(false);
  const generation = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const load = useCallback(async () => {
    const request = ++generation.current;
    const current = clientRef.current;
    if (current === undefined) {
      setStatus("unsupported");
      return;
    }
    try {
      const defaults = current.settings
        ? await current.settings()
        : (await current.bootstrap()).settings;
      if (request !== generation.current || current !== clientRef.current) return;
      // Preserve the same defaults object until the host advances its version.
      setSettings((latest) =>
        latest && defaults && latest.version >= defaults.version ? latest : defaults,
      );
      if (defaults === undefined) {
        setStatus("unsupported");
        setMessage("Settings for folder threads are unavailable on this computer.");
      } else {
        setStatus("ready");
      }
    } catch {
      if (request !== generation.current || current !== clientRef.current) return;
      setStatus("unsupported");
      setMessage("Settings for folder threads are unavailable on this computer.");
    }
  }, []);

  // A new client has not answered yet; a change revision on the same client
  // keeps the settings in hand while it re-reads them.
  useEffect(() => {
    setStatus(client === undefined ? "unsupported" : "loading");
    setSettings(undefined);
    setMessage(undefined);
  }, [client]);

  useEffect(() => {
    void load();
  }, [client, changeRevision, load]);

  const update = useCallback(
    async (change: FolderSettingsChange) => {
      const current = clientRef.current;
      const saved = settingsRef.current;
      if (current === undefined || saved === undefined || saving.current) return false;
      saving.current = true;
      const beforeSave = generation.current;
      setBusy(true);
      setMessage(undefined);
      const command = (held: FolderSettings): Parameters<FolderThreadClient["execute"]>[0] => {
        const model =
          "defaultModel" in change
            ? change.defaultModel
            : held.defaultProviderInstanceId === undefined || held.defaultModelId === undefined
              ? undefined
              : {
                  providerInstanceId: held.defaultProviderInstanceId,
                  modelId: held.defaultModelId,
                };
        return {
          kind: THREAD_COMMAND.folder.updateSettings,
          expectedVersion: held.version,
          ...(model === undefined
            ? {}
            : {
                defaultProviderInstanceId: model.providerInstanceId,
                defaultModelId: model.modelId,
              }),
          defaultAccess: change.defaultAccess ?? held.defaultAccess,
          ...(change.defaultStrict === undefined ? {} : { defaultStrict: change.defaultStrict }),
          ...(change.defaultFullAccessSandbox === undefined
            ? {}
            : { defaultFullAccessSandbox: change.defaultFullAccessSandbox }),
          ...(change.autoReviewer === undefined ? {} : { autoReviewer: change.autoReviewer }),
          ...(change.restartContinuation === undefined
            ? {}
            : { restartContinuation: change.restartContinuation }),
        };
      };
      try {
        const result = await current.execute(command(saved)).catch(async (error: unknown) => {
          // Another window saved first. This change goes onto what it saved.
          if (!savedElsewhere(error)) throw error;
          const newest = current.settings
            ? await current.settings()
            : (await current.bootstrap()).settings;
          if (newest === undefined) throw error;
          return await current.execute(command(newest));
        });
        if ("kind" in result && result.kind === "settings-updated") {
          if (current === clientRef.current) {
            // A newer cross-window read can already contain the next save.
            if (generation.current === beforeSave) generation.current += 1;
            setSettings((latest) =>
              latest && latest.version > result.settings.version ? latest : result.settings,
            );
          }
          return true;
        }
        setMessage(
          "message" in result ? result.message : "Settings for folder threads could not be saved.",
        );
        return false;
      } catch (error) {
        // Most often another window saved first; show what the host holds now.
        await load();
        setMessage(
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "Settings for folder threads could not be saved.",
        );
        return false;
      } finally {
        saving.current = false;
        setBusy(false);
      }
    },
    [load],
  );

  return { status, settings, message, busy, update };
}

/** The host answers 409 to a save made from settings older than the ones it holds. */
function savedElsewhere(error: unknown): boolean {
  return error instanceof Error && "status" in error && error.status === 409;
}
