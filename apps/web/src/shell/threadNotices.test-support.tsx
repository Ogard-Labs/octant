import type { ReactNode } from "react";
import { ComposerNotices } from "../composer/composerNotices.test-support";
import { ThreadNoticeProvider, useThreadNotices, useThreadNoticeStore } from "./threadNotices";

/** One thread's pane in a window: its pill says what the parts in it say about the thread. */
export function ThreadPane(props: { readonly threadId: string; readonly children: ReactNode }) {
  const { slot } = useThreadNoticeStore();
  return (
    <ThreadNoticeProvider value={slot}>
      <Said threadId={props.threadId} />
      {props.children}
    </ThreadNoticeProvider>
  );
}

function Said({ threadId }: { readonly threadId: string }) {
  return <ComposerNotices notices={useThreadNotices(threadId)} />;
}
