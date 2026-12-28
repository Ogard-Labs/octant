import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadGroupsController } from "./threadGroupStore";
import type { ThreadRowActions } from "./ThreadRowMenu";

/** A Project page can supply one set of commands. The sidebar supplies one per kind. */
export interface ThreadListActions extends ThreadRowActions {
  readonly byMode?: Readonly<Record<ThreadRoute, ThreadRowActions>>;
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
  thread: ThreadNavigationItem,
  list: ThreadListActions,
): ThreadRowActions {
  if (thread.toolsOff === true) return NONE;
  const { mode, threadId } = thread;
  const actions = list.byMode === undefined ? list : mode === undefined ? NONE : list.byMode[mode];
  const rename =
    list.byMode !== undefined && mode === THREAD_ROUTE.checkout
      ? list.onStartRenameThread
      : undefined;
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

export type SelectSidebarThread = (threadId: string, mode?: ThreadRoute) => void;

export function selectThreadFromRow(
  thread: ThreadNavigationItem,
  select: SelectSidebarThread,
): void {
  if (thread.mode === undefined) select(thread.navigationId ?? thread.threadId);
  else select(thread.threadId, thread.mode);
}
