import {
  messageSenderTitle,
  type SenderPlace,
  type SenderThread,
} from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import { createContext, useContext } from "react";
import {
  useThreadReferences,
  type ThreadReferences,
} from "../threadReferences/useThreadReferences";
import { useTranscriptDisplayMask } from "./displayMask";

/** The thread a transcript shows, so a sender from the same Project does not repeat its name. */
export const ReadingThreadContext = createContext<string | undefined>(undefined);

/** The thread at the other end of a message: its id, and whose word that id is. */
export type MessageThread = Pick<MessageSender, "kind" | "threadId">;

export interface ListedMessageThread {
  readonly thread: SenderThread;
  /** Opens it, on the computer that holds it; absent where this window cannot. */
  readonly open?: { readonly label: string; readonly run: () => void } | undefined;
}

/**
 * The thread as this window lists it now, on this computer or another of the
 * person's. An agent on another computer sends its thread's id as its own
 * word, so that id is looked up among the other computers' threads alone.
 */
export function listedMessageThread(
  references: ThreadReferences,
  { kind, threadId }: MessageThread,
): ListedMessageThread | undefined {
  if (threadId === undefined) return undefined;
  const here = kind === "computer" ? undefined : references.find(threadId);
  if (here !== undefined) {
    const { open } = references;
    return {
      thread: {
        title: here.thread.title,
        projectId: here.thread.projectId,
        projectName: here.projectName,
      },
      open: open === undefined ? undefined : { label: "Open thread", run: () => open(here) },
    };
  }
  const away = references.findElsewhere(threadId);
  return away === undefined
    ? undefined
    : {
        thread: { title: away.title },
        open:
          away.open === undefined
            ? undefined
            : { label: `Open on ${away.computer}`, run: away.open },
      };
}

/** What the thread is named against: the thread itself, and the Project the reader is in. */
export function senderPlace(
  references: ThreadReferences,
  thread: MessageThread,
  readingThreadId: string | undefined,
): SenderPlace {
  return {
    projectId:
      readingThreadId === undefined
        ? undefined
        : references.find(readingThreadId)?.thread.projectId,
    thread: listedMessageThread(references, thread)?.thread,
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
    const title = messageSenderTitle(sender, senderPlace(references, sender, reading));
    return mask?.(title) ?? title;
  };
}
