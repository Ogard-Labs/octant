import type { SenderPlace } from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import { createContext, forwardRef, useContext } from "react";
import { TranscriptList } from "./TranscriptList";
import type { TranscriptListProps, TranscriptListRef } from "./transcriptListShape";

/** The thread at the other end of a message: its id, and whose word that id is. */
export type MessageThread = Pick<MessageSender, "kind" | "threadId">;

/** The threads this phone lists, on the computer the transcript is from and on the person's others. */
export interface SenderThreads {
  /** The thread as it is listed now, with the Project the reader is in; no thread once it is gone. */
  readonly place: (thread: MessageThread) => SenderPlace;
  /** The thread being read, which its own messages offer no way to open. */
  readonly reading?: string | undefined;
  /** Opens a listed thread; absent where nothing can be opened from this page. */
  readonly open?: ((thread: MessageThread) => void) | undefined;
}

/** Outside a thread's page nothing is listed, so a sender goes by its kind alone. */
export const SenderThreadsContext = createContext<SenderThreads>({ place: () => ({}) });

export const useSenderThreads = () => useContext(SenderThreadsContext);

/**
 * The transcript's list with the threads its sender lines name. They come as a
 * context, so a refresh of the thread list redraws those lines and no other row.
 */
export const ThreadTranscriptList = forwardRef<
  TranscriptListRef,
  TranscriptListProps & { readonly senderThreads: SenderThreads }
>(function ThreadTranscriptList({ senderThreads, ...props }, ref) {
  return (
    <SenderThreadsContext.Provider value={senderThreads}>
      <TranscriptList ref={ref} {...props} />
    </SenderThreadsContext.Provider>
  );
});
