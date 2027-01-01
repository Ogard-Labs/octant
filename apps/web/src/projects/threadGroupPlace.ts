import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { GroupThread } from "./threadGroupStore";

/** The thread as a group holds it; a Tools off conversation is in none. */
export function groupThread(
  thread: Pick<ThreadNavigationItem, "mode" | "threadId" | "toolsOff">,
): GroupThread | undefined {
  const { mode, threadId, toolsOff } = thread;
  return mode === undefined || toolsOff === true ? undefined : { mode, threadId };
}
