import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  type CheckoutConversationPage,
  type PublishedSnapshotRunRequest,
  type ThreadPublishedSnapshot,
  type WindowId,
  type FolderTurnState,
} from "@octant/contracts";

const CHECKOUT_CONVERSATION_PAGE = 50;

export interface PublishedSnapshotSourceDependencies {
  /** Every turn of a folder thread, under the window's read check. */
  readonly folderTurns: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<ReadonlyArray<FolderTurnState>>;
  /** One forward page of a checkout thread's conversation, under the window's read check. */
  readonly checkoutConversation?: (
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => CheckoutConversationPage | Promise<CheckoutConversationPage>;
}

/**
 * Finds the snapshot a thread's tool call journaled with the page it
 * published. Each read goes through the thread's own read authority, so a
 * window that cannot open the thread finds nothing.
 */
export function makePublishedSnapshotSource(dependencies: PublishedSnapshotSourceDependencies) {
  return async (
    windowId: WindowId,
    request: PublishedSnapshotRunRequest,
  ): Promise<ThreadPublishedSnapshot | undefined> => {
    if (request.mode === THREAD_ROUTE.folder) {
      const turns = await dependencies.folderTurns(windowId, decodeThreadId(request.threadId));
      for (const turn of turns) {
        const step = turn.toolSteps?.find(
          (candidate) => candidate.toolCallId === request.toolCallId,
        );
        if (step !== undefined) return step.published?.snapshot;
      }
      return undefined;
    }
    const read = dependencies.checkoutConversation;
    if (read === undefined) return undefined;
    const threadId = decodeThreadId(request.threadId);
    let cursor = 0;
    for (;;) {
      const page = await read(windowId, threadId, cursor, CHECKOUT_CONVERSATION_PAGE);
      for (const turn of page.turns) {
        const step = turn.steps?.find(
          (candidate) => candidate.kind === "tool" && candidate.toolCallId === request.toolCallId,
        );
        if (step?.kind === "tool") return step.published?.snapshot;
      }
      if (!page.hasMore || page.nextCursor <= cursor) return undefined;
      cursor = page.nextCursor;
    }
  };
}
