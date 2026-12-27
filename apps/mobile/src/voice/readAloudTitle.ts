import { readMobileUntracedThreads, type MobileRemoteTransport } from "@octant/client-runtime";
import type { LiveStatusPreferencesStore } from "../notifications/liveStatusPreferences";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { READ_ALOUD_COPY } from "./readAloudCopy";

export interface ReadAloudThread {
  readonly hostId: string;
  readonly mode: string;
  readonly threadId: string;
  readonly title: string;
}

/**
 * What the lock screen calls a reading: the thread's name only where the person
 * lets this computer's names show there, and the computer says the thread is
 * not one that leaves no trace. Anything unknown keeps the generic name.
 */
export async function lockScreenTitle(input: {
  readonly thread: ReadAloudThread;
  readonly transport: MobileRemoteTransport | undefined;
  readonly preferences: Pick<LiveStatusPreferencesStore, "get">;
}): Promise<string> {
  const { thread, transport } = input;
  if (transport === undefined) return READ_ALOUD_COPY.lockScreenReply;
  const preference = await input.preferences.get(thread.hostId);
  if (!preference.threadTitles) return READ_ALOUD_COPY.lockScreenReply;
  const untraced = await readMobileUntracedThreads(transport);
  if (untraced.status !== "read" || untraced.threads.has(`${thread.mode}:${thread.threadId}`)) {
    return READ_ALOUD_COPY.lockScreenReply;
  }
  return formatScreenshotSafeLabel(thread.title) || READ_ALOUD_COPY.lockScreenReply;
}
