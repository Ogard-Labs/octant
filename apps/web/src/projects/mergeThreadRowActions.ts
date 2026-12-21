import type { OctantMode } from "@octant/contracts/modes";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadRowActions } from "./ThreadRowMenu";

/** A Project page can supply one set of commands. The sidebar supplies one per kind. */
export interface ThreadListActions extends ThreadRowActions {
  readonly folderMode?: OctantMode;
  readonly byMode?: Readonly<Record<OctantMode, ThreadRowActions>>;
}

const NONE: ThreadRowActions = {};

/** Work folders also hold Chat. Code has its own folder catalog. */
export function threadCanUseFolders(
  thread: Pick<ChatThreadNavigationItem, "mode" | "toolsOff">,
  folderMode: OctantMode | undefined,
): boolean {
  return (
    thread.toolsOff !== true &&
    (folderMode === undefined ||
      thread.mode === folderMode ||
      (folderMode === "work" && thread.mode === "chat"))
  );
}

/**
 * Resolve before drawing the row, including its inline actions, hover card and
 * selection menu. Only the folder picker and the rename field belong to the
 * list. A Tools off conversation opens without ordinary row commands.
 */
export function mergeThreadRowActions(
  thread: ChatThreadNavigationItem,
  list: ThreadListActions,
): ThreadRowActions {
  if (thread.toolsOff === true) return NONE;
  if (list.byMode === undefined) return list;
  if (thread.mode === undefined) return NONE;
  const actions = list.byMode[thread.mode];
  const rename = thread.mode === "code" ? list.onStartRenameThread : undefined;
  const folderMove = threadCanUseFolders(thread, list.folderMode) ? list.folderMove : undefined;
  if (folderMove === undefined && rename === undefined) return actions;
  return {
    ...actions,
    ...(folderMove === undefined ? {} : { folderMove }),
    ...(rename === undefined ? {} : { onStartRenameThread: rename }),
  };
}

export type SelectSidebarThread = (threadId: string, mode?: OctantMode) => void;

export function selectThreadFromRow(
  thread: ChatThreadNavigationItem,
  select: SelectSidebarThread,
): void {
  if (thread.mode === undefined) select(thread.navigationId ?? thread.threadId);
  else select(thread.threadId, thread.mode);
}
