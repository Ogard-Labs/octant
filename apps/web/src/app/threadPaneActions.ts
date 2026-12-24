import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeWorkThreadId,
} from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import { markInteraction, markInteractionAfterPaint } from "../polling/interactionTrace";
import { threadDragSurface } from "../shell/threadDragSurface";
import type { useShellController } from "../shell/useShellController";

interface ThreadRow {
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string | undefined;
}

interface ThreadPaneInput {
  readonly controller: Pick<
    ReturnType<typeof useShellController>,
    "pinInPane" | "openChatThread" | "openCodeThread" | "openWorkThread"
  >;
  readonly rows: Readonly<Record<OctantMode, readonly ThreadRow[]>>;
  readonly wakeIfDue: Readonly<Record<OctantMode, (threadId: string) => void>>;
  readonly closeWorkspaceReaders: () => void;
}

/** Sidebar rows, Project overviews and menu actions all target the same pane.
 * Only selecting a listed thread acknowledges an expired snooze. Pinning it
 * must leave both the snooze and the current page alone. */
export function threadPaneActions({
  controller,
  rows,
  wakeIfDue,
  closeWorkspaceReaders,
}: ThreadPaneInput) {
  function visit(mode: OctantMode, threadId: string, pin: boolean) {
    const thread = rows[mode].find((candidate) => candidate.threadId === threadId);
    if (thread === undefined) return;
    const projectId =
      thread.projectId === undefined ? undefined : decodeProjectId(thread.projectId);
    const { title } = thread;
    if (pin) {
      void controller.pinInPane(
        threadDragSurface(mode, {
          rowId: threadId,
          threadId,
          title,
          ...(projectId === undefined ? {} : { projectId }),
        }),
        projectId,
      );
      return;
    }
    wakeIfDue[mode](threadId);
    closeWorkspaceReaders();
    markInteraction("renderer", "thread-open-requested");
    markInteractionAfterPaint("thread-open");
    switch (mode) {
      case "chat":
        void controller.openChatThread(decodeChatThreadId(threadId), title, projectId);
        break;
      case "code":
        void controller.openCodeThread(decodeCodeThreadId(threadId), title, undefined, projectId);
        break;
      case "work":
        void controller.openWorkThread(decodeWorkThreadId(threadId), title, undefined, projectId);
        break;
    }
  }
  return {
    pinChatThreadInPane: (id: string) => visit("chat", id, true),
    pinCodeThreadInPane: (id: string) => visit("code", id, true),
    pinWorkThreadInPane: (id: string) => visit("work", id, true),
    selectChatThread: (id: string) => visit("chat", id, false),
    selectCodeThread: (id: string) => visit("code", id, false),
    selectWorkThread: (id: string) => visit("work", id, false),
  };
}
