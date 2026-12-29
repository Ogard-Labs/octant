import { decodeMentionableThreadId } from "@octant/contracts";
import { useMemo } from "react";
import type { FolderlessWorkspacePageThread } from "../folderless/FolderlessWorkspace";
import { NavigatorPanel } from "../navigator/NavigatorPanel";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";

type Props = Pick<ThreadUtilityDockContentProps, "navigator" | "subject">;

/**
 * Navigator hosted as a thread dock tab. Binds the dock's active thread as
 * `pageThread` so Navigator automatically receives this thread's context, and
 * shares the same dock-tab seam future bots will plug into.
 */
export default function NavigatorModule(props: Props) {
  const { navigator, subject } = props;
  const pageThread = useMemo<FolderlessWorkspacePageThread | undefined>(() => {
    try {
      return {
        threadId: decodeMentionableThreadId(subject.threadId),
        title: subject.threadTitle ?? "This thread",
      };
    } catch {
      return undefined;
    }
  }, [subject.threadId, subject.threadTitle]);

  if (navigator === undefined) return null;

  return (
    <NavigatorPanel
      controller={navigator.controller}
      {...(navigator.conversation === undefined ? {} : { conversation: navigator.conversation })}
      {...(navigator.onActivity === undefined ? {} : { onActivity: navigator.onActivity })}
      {...(navigator.onChooseModel === undefined ? {} : { onChooseModel: navigator.onChooseModel })}
      onOpenSettings={navigator.onOpenSettings}
      {...(pageThread === undefined ? {} : { pageThread })}
      variant="dock"
    />
  );
}
