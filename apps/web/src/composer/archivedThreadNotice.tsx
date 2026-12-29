import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createContext, useContext, useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerNoticeItem } from "./ComposerNotice";

/** An archived thread as its Restore names it. */
export interface ArchivedThreadToRestore {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly title: string;
  /** A Work task marked Done, which Restore un-marks and its Undo marks again. */
  readonly workDone?: boolean;
}

/**
 * Restore, with Undo, for a thread view in this window's panes: true once the
 * host accepted it, a refusal reading where thread notices appear. It sends to
 * this window's own host, so a view of another computer's thread, which has
 * its own host, does not offer it.
 */
export const ArchivedThreadRestoreContext = createContext<
  ((thread: ArchivedThreadToRestore) => Promise<boolean>) | undefined
>(undefined);

/** Restore for the view's notice, and whether one is on its way. */
export function useArchivedThreadRestore(): {
  readonly busy: boolean;
  readonly restore: ((thread: ArchivedThreadToRestore) => void) | undefined;
} {
  const send = useContext(ArchivedThreadRestoreContext);
  const [busy, setBusy] = useState(false);
  const restore = useMemo(
    () =>
      send === undefined
        ? undefined
        : (thread: ArchivedThreadToRestore) => {
            setBusy(true);
            void send(thread)
              .catch(() => false)
              .finally(() => setBusy(false));
          },
    [send],
  );
  return { busy, restore };
}

/**
 * Why Send waits on an archived thread. A composer reads it as the prompt's
 * description for assistive technology; the notice below is what is drawn.
 */
export const ARCHIVED_THREAD_SEND_REASON = "Restore this thread to send a message.";

/**
 * "This thread is archived." with Restore, at an archived thread's composer in
 * every mode. The thread opens to be read; it takes no turn until it is
 * restored, and Restore is the one way back from here. It asks nothing, so it
 * is a composer notice, not a card in the stack that asks.
 */
export function archivedThreadNotice(input: {
  readonly archived: boolean;
  readonly busy?: boolean;
  readonly onRestore: (() => void) | undefined;
}): ComposerNoticeItem | undefined {
  if (!input.archived) return undefined;
  return {
    key: "archived",
    tone: "neutral",
    holdsSend: true,
    text: "This thread is archived.",
    ...(input.onRestore === undefined
      ? {}
      : {
          action: (
            <OctantButton
              disabled={input.busy === true}
              onClick={input.onRestore}
              size="sm"
              type="button"
              variant="secondary"
            >
              Restore
            </OctantButton>
          ),
        }),
  };
}
