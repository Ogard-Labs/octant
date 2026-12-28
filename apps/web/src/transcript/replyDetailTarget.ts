import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ReplyDetailThread } from "@octant/domain/reply-detail-policy";

/**
 * The thread the Reply detail shortcut and the palette's thread commands act
 * on: the active pane's thread of the active mode, and only while it is on
 * screen. Settings, Usage, Review, Zen, and the other pages that cover the
 * workspace keep its active thread ids, so without `covered` the chord would
 * change a thread the person cannot see.
 */
export function replyDetailThreadInFront(input: {
  readonly activeMode: ThreadRoute;
  readonly folderlessThreadId: string | undefined;
  readonly folderThreadId: string | undefined;
  readonly checkoutThreadId: string | undefined;
  readonly covered: boolean;
}): ReplyDetailThread | undefined {
  if (input.covered) return undefined;
  const threadId =
    input.activeMode === THREAD_ROUTE.text
      ? input.folderlessThreadId
      : input.activeMode === THREAD_ROUTE.folder
        ? input.folderThreadId
        : input.checkoutThreadId;
  return threadId === undefined ? undefined : { mode: input.activeMode, threadId };
}
