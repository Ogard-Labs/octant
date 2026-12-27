import type { OctantMode } from "@octant/contracts/modes";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadGroupsController } from "./threadGroupStore";
import type { ThreadRowActions } from "./ThreadRowMenu";

/** A Project page can supply one set of commands. The sidebar supplies one per kind. */
export interface ThreadListActions extends ThreadRowActions {
  readonly byMode?: Readonly<Record<OctantMode, ThreadRowActions>>;
  /** The person's groups, for every row a group can hold. */
  readonly groups?: ThreadGroupsController | undefined;
}

const NONE: ThreadRowActions = {};

/**
 * Resolve before drawing the row, including its inline actions, hover card and
 * selection menu. Only the group picker and the rename field belong to the
 * list. A Tools off conversation opens without ordinary row commands.
 */
export function mergeThreadRowActions(
  thread: ChatThreadNavigationItem,
  list: ThreadListActions,
): ThreadRowActions {
  if (thread.toolsOff === true) return NONE;
  const { mode, threadId } = thread;
  const actions = list.byMode === undefined ? list : mode === undefined ? NONE : list.byMode[mode];
  const rename =
    list.byMode !== undefined && mode === "code" ? list.onStartRenameThread : undefined;
  const { groups } = list;
  if ((groups === undefined || mode === undefined) && rename === undefined) return actions;
  return {
    ...actions,
    ...(groups === undefined || mode === undefined
      ? {}
      : { grouping: { thread: { mode, threadId }, groups } }),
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
