import type { PermissionMode } from "@octant/contracts/providers";
import type { FolderDefaultAccess } from "@octant/contracts";
import {
  threadAccessOf,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";

export interface FirstRunModeWriters {
  /** Saves Code's default for new threads; false when Code settings are not loaded or the save failed. */
  readonly saveCode: (access: ReturnType<typeof threadAccessOf>) => Promise<boolean>;
  /** Saves Work's default; absent when Work is off or its settings are unreadable. */
  readonly saveWork?: ((access: FolderDefaultAccess) => Promise<boolean>) | undefined;
}

/**
 * Records the first-run answer as the default for new checkout threads and new
 * folder threads, Plan included.
 * The answer counts as recorded only when every default that exists took it.
 */
export async function recordFirstRunMode(
  mode: PermissionMode,
  writers: FirstRunModeWriters,
): Promise<boolean> {
  const codeSaved = await writers.saveCode(threadAccessOf(mode));
  if (writers.saveWork === undefined) return codeSaved;
  const workSaved = await writers.saveWork(folderThreadAccessOfPermissionMode(mode));
  return codeSaved && workSaved;
}
