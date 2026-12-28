import { threadDraftScope } from "@octant/client-runtime/typed-composer-text";
import type { ComponentProps } from "react";
import { ReadingThreadContext } from "./messageSenders";
import { ResultQuoteScope } from "./ResultQuoteScope";
import { ThreadReplyDetailScope } from "./ThreadReplyDetail";

export function ThreadTranscriptScope(props: ComponentProps<typeof ThreadReplyDetailScope>) {
  const { mode, threadId } = props.thread;
  return (
    <ThreadReplyDetailScope thread={props.thread}>
      <ReadingThreadContext value={String(threadId)}>
        <ResultQuoteScope threadId={threadDraftScope(mode, String(threadId))}>
          {props.children}
        </ResultQuoteScope>
      </ReadingThreadContext>
    </ThreadReplyDetailScope>
  );
}
