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
 * Actions permitted on a permanent Project conversation row: pinning/unpinning
 * in Activity (independently of the icon rail), opening beside, read state,
 * and sharing/export. A permanent Project conversation cannot be archived,
 * settled, snoozed, renamed, moved, or stripped of its coordinator role.
 */
function projectConversationRowActions(actions: ThreadRowActions): ThreadRowActions {
  return {
    ...(actions.onPinThread === undefined ? {} : { onPinThread: actions.onPinThread }),
    ...(actions.onPinInPane === undefined ? {} : { onPinInPane: actions.onPinInPane }),
    ...(actions.onMarkThreadRead === undefined
      ? {}
      : { onMarkThreadRead: actions.onMarkThreadRead }),
    ...(actions.onMarkThreadUnread === undefined
      ? {}
      : { onMarkThreadUnread: actions.onMarkThreadUnread }),
    ...(actions.onShareThread === undefined ? {} : { onShareThread: actions.onShareThread }),
    ...(actions.onExportThread === undefined ? {} : { onExportThread: actions.onExportThread }),
    ...(actions.onHandOffThread === undefined ? {} : { onHandOffThread: actions.onHandOffThread }),
  };
}

/**
 * Resolve before drawing the row, including its inline actions, hover card and
 * selection menu. Only the group picker and the rename field belong to the
 * list. A Tools off conversation or read-only Project conversation shortcut
 * opens without ordinary row commands.
 */
export function mergeThreadRowActions(
  thread: ThreadNavigationItem,
  list: ThreadListActions,
): ThreadRowActions {
  if (thread.toolsOff === true || thread.projectConversationShortcut === true) return NONE;
  const { mode, threadId } = thread;
  const rawActions =
    list.byMode === undefined ? list : mode === undefined ? NONE : list.byMode[mode];
  if (thread.projectConversation === true) {
    return projectConversationRowActions(rawActions);
  }
  const rename =
    list.byMode !== undefined && mode === THREAD_ROUTE.checkout
      ? list.onStartRenameThread
      : undefined;
  const { groups } = list;
  if ((groups === undefined || mode === undefined) && rename === undefined) return rawActions;
  return {
    ...rawActions,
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
