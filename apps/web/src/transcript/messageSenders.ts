import { messageSenderTitle, type SenderPlace } from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import { createContext, useContext } from "react";
import {
  useThreadReferences,
  type ThreadReferences,
} from "../threadReferences/useThreadReferences";
import { useTranscriptDisplayMask } from "./displayMask";

/** The thread a transcript shows, so a sender from the same Project does not repeat its name. */
export const ReadingThreadContext = createContext<string | undefined>(undefined);

/** The sending thread as this window lists it now, and the Project the reader is in. */
export function senderPlace(
  references: ThreadReferences,
  threadId: string | undefined,
  readingThreadId: string | undefined,
): SenderPlace {
  const reference = threadId === undefined ? undefined : references.find(threadId);
  return {
    projectId:
      readingThreadId === undefined
        ? undefined
        : references.find(readingThreadId)?.thread.projectId,
    thread:
      reference === undefined
        ? undefined
        : {
            title: reference.thread.title,
            projectId: reference.thread.projectId,
            projectName: reference.projectName,
          },
  };
}

/**
 * Names a message's sender as this window knows it now: a renamed thread by
 * its new title, one the window cannot open without any.
 */
export function useMessageSenderTitle(): (sender: MessageSender) => string {
  const references = useThreadReferences();
  const reading = useContext(ReadingThreadContext);
  const mask = useTranscriptDisplayMask();
  return (sender) => {
    const title = messageSenderTitle(sender, senderPlace(references, sender.threadId, reading));
    return mask?.(title) ?? title;
  };
}
