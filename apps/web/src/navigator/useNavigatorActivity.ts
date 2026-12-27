import { useCallback, useEffect, useRef, useState } from "react";
import type { NavigatorConversationActivity } from "./NavigatorPanel";

export interface NavigatorActivity {
  readonly replying: boolean;
  readonly failed: boolean;
  /** A reply ended while Navigator was closed, and it has not been opened since. */
  readonly unread: boolean;
  /** What Navigator's conversation reports; `undefined` when it stops being followed. */
  readonly note: (activity: NavigatorConversationActivity | undefined) => void;
  readonly noteQuickChat: (activity: NavigatorConversationActivity | undefined) => void;
  /**
   * What a second view of the same conversation reports (Navigator as a side
   * panel tab): only whether it is on screen, `undefined` when it leaves.
   */
  readonly noteSecondView: (activity: NavigatorConversationActivity | undefined) => void;
}

/**
 * What Navigator's face on the rail says besides its asks: a reply on its way,
 * a reply that failed, and one that arrived while Navigator was closed.
 *
 * Only a reply this window saw end counts as arrived. A conversation that
 * stops being followed mid-reply, as the popover's does when it closes, says
 * nothing about whether the reply came.
 */
export function useNavigatorActivity(open: boolean): NavigatorActivity {
  const [reported, setReported] = useState<NavigatorConversationActivity>({
    replying: false,
    failed: false,
  });
  const [unread, setUnread] = useState(false);
  const openNow = useRef(open);
  openNow.current = open;
  const wasReplying = useRef(false);
  useEffect(() => {
    if (open) setUnread(false);
  }, [open]);
  // The side panel's tab follows the same conversation as Navigator's own
  // view. Fed into `note`, its reports were taken for the conversation's: a
  // reply read in the tab was marked new, and closing the tab mid-reply
  // cleared "replying" on the rail. It says only that the reply is on screen.
  const secondViewShown = useRef(false);
  const noteSecondView = useCallback((activity: NavigatorConversationActivity | undefined) => {
    secondViewShown.current = activity !== undefined;
  }, []);
  const report = useCallback((activity: NavigatorConversationActivity | undefined) => {
    if (
      activity !== undefined &&
      wasReplying.current &&
      !activity.replying &&
      !openNow.current &&
      !secondViewShown.current
    ) {
      setUnread(true);
    }
    const next = activity ?? { replying: false, failed: false };
    wasReplying.current = next.replying;
    setReported(next);
  }, []);
  // Once the workspace follows this same conversation, its stream takes
  // precedence so two views never count the same reply twice.
  const workspace = useRef<NavigatorConversationActivity | undefined>(undefined);
  const quickChat = useRef<NavigatorConversationActivity | undefined>(undefined);
  const note = useCallback(
    (activity: NavigatorConversationActivity | undefined) => {
      workspace.current = activity;
      report(activity ?? quickChat.current);
    },
    [report],
  );
  const noteQuickChat = useCallback(
    (activity: NavigatorConversationActivity | undefined) => {
      quickChat.current = activity;
      if (workspace.current === undefined) report(activity);
    },
    [report],
  );
  return {
    replying: reported.replying,
    failed: reported.failed,
    unread,
    note,
    noteQuickChat,
    noteSecondView,
  };
}
