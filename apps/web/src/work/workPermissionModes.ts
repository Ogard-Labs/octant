import {
  DEFAULT_FOLDER_THREAD_ACCESS,
  type PermissionMode,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  permissionModeOf,
  folderAccessOf,
  folderAccessOfMode,
} from "@octant/domain/guardrail-policy";

/**
 * The picker's word for a folder thread's level. A thread record that carries
 * no level (one a host sent before levels existed, or a summary that leaves
 * it out) is at Ask first, as the contract decodes it.
 */
export function workModeOf(access: FolderThreadAccess | undefined): PermissionMode {
  return permissionModeOf(folderAccessOf(access ?? DEFAULT_FOLDER_THREAD_ACCESS));
}

/** The Work level a thread's picker choice stores. */
export function folderThreadAccessOfMode(mode: PermissionMode): FolderThreadAccess {
  return folderAccessOfMode(mode);
}
