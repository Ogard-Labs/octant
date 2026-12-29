import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useContext } from "react";
import { buildNavigatorSavedTarget } from "../navigator/NavigatorFollowing";
import { useNavigatorSavedFollowingContext } from "../navigator/useNavigatorSavedFollowing";
import { snoozeRow, threadRowRestState } from "../projects/threadRowRest";
import { useSnoozeDialog } from "../projects/ThreadSnooze";
import { ThreadRestMenuContext } from "../shell/draftHeaderTools";
import type { OctantMenuAction, OctantMenuItem } from "../ui/base/OctantMenu";
import {
  Archive,
  BellRing,
  Bookmark,
  Clock,
  CircleCheck,
  Pin,
  PinOff,
  RotateCcw,
  type IconComponent,
} from "../ui/icons";

interface RestMenuItem extends OctantMenuItem {
  readonly run: () => void;
}

/**
 * The row's Pin, Settle, Snooze and Archive for the thread's own **…** menu,
 * through the same handlers and in the same words, so someone who has just
 * read a thread puts it away from where they are. Empty for a thread with no
 * row in this window, such as a side chat.
 */
export function useThreadRestMenu(
  mode: ThreadRoute,
  threadId: string,
): {
  readonly items: ReadonlyArray<OctantMenuItem>;
  /** Archive, last and alone. */
  readonly archive: ReadonlyArray<OctantMenuAction>;
  /** Runs the item with this value; false when it is another item's. */
  readonly run: (value: string) => boolean;
} {
  const rest = useContext(ThreadRestMenuContext);
  const savedFollowing = useNavigatorSavedFollowingContext();
  const openSnooze = useSnoozeDialog();
  const row = rest?.row(mode, threadId);
  if (rest === undefined || row === undefined) return NO_REST_MENU;
  const actions = rest.actions[mode];
  const { pinned, closed, reopenLabel, snoozed } = threadRowRestState(row);
  const items: RestMenuItem[] = [];
  const add = (Icon: IconComponent, label: string, run: (() => void) | undefined) => {
    if (run === undefined) return;
    items.push({
      icon: <Icon aria-hidden="true" size={16} />,
      label,
      value: `rest:${label}`,
      run,
    });
  };
  const {
    onPinThread,
    onReopenThread,
    onCompleteThread,
    onWakeThread,
    onSnoozeThread,
    onArchiveThread,
  } = actions;
  add(
    pinned ? PinOff : Pin,
    pinned ? "Unpin from sidebar" : "Pin to sidebar",
    onPinThread && (() => onPinThread(threadId, !pinned)),
  );
  if (savedFollowing?.supported === true) {
    const navigatorTarget = buildNavigatorSavedTarget({
      mode,
      threadId,
      projectId: row.projectId,
      projectConversation: row.projectConversation,
    });
    if (navigatorTarget !== undefined) {
      const followed = savedFollowing.isSaved(navigatorTarget);
      add(
        Bookmark,
        followed ? "Unfollow in Navigator" : "Follow in Navigator",
        () => void savedFollowing.toggle(navigatorTarget),
      );
    }
  }
  if (closed) add(RotateCcw, reopenLabel, onReopenThread && (() => onReopenThread(threadId)));
  else add(CircleCheck, "Settle", onCompleteThread && (() => onCompleteThread(threadId)));
  if (snoozed) add(BellRing, "Wake", onWakeThread && (() => onWakeThread(threadId)));
  else {
    add(
      Clock,
      "Snooze…",
      onSnoozeThread &&
        openSnooze &&
        (() =>
          openSnooze({
            title: row.title,
            choosePreset: true,
            checkChoices: actions.checkChoicesFor?.(threadId),
            onSnooze: (until) => snoozeRow({ ...row, threadId }, actions, until),
          })),
    );
  }
  return {
    items,
    archive:
      onArchiveThread === undefined
        ? []
        : [
            {
              icon: <Archive aria-hidden="true" size={16} />,
              label: "Archive",
              onSelect: () => onArchiveThread(threadId),
            },
          ],
    run: (value) => {
      const item = items.find((candidate) => candidate.value === value);
      item?.run();
      return item !== undefined;
    },
  };
}

const NO_REST_MENU = { items: [], archive: [], run: () => false };

/** The menu's own items after the row's, with a line between the two kinds. */
export function afterRestItems(
  rest: ReadonlyArray<OctantMenuItem>,
  own: ReadonlyArray<OctantMenuItem>,
): ReadonlyArray<OctantMenuItem> {
  if (rest.length === 0) return own;
  return [
    ...rest,
    ...own.map((item, index) => (index === 0 ? { ...item, startsGroup: true } : item)),
  ];
}
