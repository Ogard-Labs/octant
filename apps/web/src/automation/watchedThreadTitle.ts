import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { useTranscriptDisplayMask } from "../transcript/displayMask";

/**
 * Names a thread another one waits on by its title, as this window lists it on
 * this computer or on another of the person's. A thread it does not list has
 * no name here, and goes by its id.
 */
export function useWatchedThreadTitle(): (watched: {
  readonly targetThreadId: unknown;
  readonly targetMemberId?: unknown;
}) => string | undefined {
  const references = useThreadReferences();
  const mask = useTranscriptDisplayMask();
  return (watched) => {
    const threadId = String(watched.targetThreadId);
    const title =
      watched.targetMemberId === undefined
        ? references.find(threadId)?.thread.title
        : references.findElsewhere(threadId)?.title;
    return title === undefined ? undefined : (mask?.(title) ?? title);
  };
}
