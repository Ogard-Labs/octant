import type { FolderlessSettings } from "@octant/contracts/folderless-threads";
import type { PickerGroup } from "@octant/domain";
import { useEffect, useEffectEvent, useRef } from "react";
import { waitForReconnect } from "../lib/waitForReconnect";
import { autoConfigureFolderlessDefaults } from "./autoConfigureFolderlessDefaults";
import type { FolderlessThreadController } from "./useFolderlessThreadController";

/** The first wait after a write that got no answer. It doubles up to the longest. */
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 60_000;

/**
 * Saves a default model for a person who has not chosen one.
 *
 * The host is asked once per choice. A refusal stands until the choice, the
 * Chat settings or the host changes: a failed write changes the controller it
 * went through, so a guard that opens on failure posts again without end. Only
 * a write that got no answer is repeated, ever more slowly.
 */
export function useAutomaticFolderlessDefault(options: {
  /** Another object once the window talks to another host, or to a restarted one. */
  readonly host: object;
  readonly controller: Pick<FolderlessThreadController, "bootstrap" | "updateSettings">;
  readonly groups: ReadonlyArray<PickerGroup>;
}): void {
  const { controller, groups, host } = options;
  const read = controller.bootstrap?.settings;
  // The controller can drop its settings and read the same ones again, which
  // is no change. After a change of host it still holds the former host's,
  // which must not be written to this one.
  const held = useRef<{
    readonly host: object;
    readonly former?: FolderlessSettings | undefined;
    readonly settings?: FolderlessSettings;
  }>({ host });
  if (held.current.host !== host) held.current = { host, former: read };
  if (read !== undefined && read !== held.current.former) {
    held.current = { ...held.current, settings: read };
  }
  const { settings } = held.current;
  const command =
    settings === undefined ? undefined : autoConfigureFolderlessDefaults(settings, groups);
  const choice =
    command === undefined
      ? undefined
      : [command.expectedVersion, command.defaultProviderInstanceId, command.defaultModelId].join();

  const save = useEffectEvent(async (): Promise<"answered" | "unanswered"> => {
    if (command === undefined) return "answered";
    let refused = false;
    const saved = await controller.updateSettings(command, {
      onFailure: (category, status) => {
        refused = status !== undefined || category !== "unavailable";
      },
    });
    return saved || refused ? "answered" : "unanswered";
  });

  useEffect(() => {
    if (choice === undefined) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    void (async () => {
      let delayMs = FIRST_RETRY_MS;
      while (!signal.aborted && (await save()) === "unanswered") {
        await waitForReconnect(signal, delayMs);
        delayMs = Math.min(delayMs * 2, LONGEST_RETRY_MS);
      }
    })();
    return () => lifetime.abort();
  }, [choice, host]);
}
