import type { ComponentProps, ReactNode } from "react";
import { ComposerNotices } from "../composer/composerNotices.test-support";
import { ThreadHarnessAsks } from "./ThreadHarnessAsks";
import { ThreadHarnessNotes, ThreadHarnessSession } from "./ThreadHarnessCards";

/**
 * A harness thread's pane as tests see it: the one session read, with the
 * asks the stack above the composer draws and the notes the composer keeps.
 */
export function ThreadHarnessCards(
  props: Omit<ComponentProps<typeof ThreadHarnessSession>, "children"> & {
    /** What else the pane draws beside them. */
    readonly children?: ReactNode;
  },
) {
  return (
    <ThreadHarnessSession {...props}>
      {props.children}
      <ThreadHarnessAsks />
      <ComposerNotices>
        <ThreadHarnessNotes />
      </ComposerNotices>
    </ThreadHarnessSession>
  );
}
