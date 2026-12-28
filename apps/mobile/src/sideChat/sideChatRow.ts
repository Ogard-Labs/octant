import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { SideChatSidecar } from "@octant/contracts";

/** The thread a Side Chat asks about, as its own screen names it and leads back to it. */
export type SideChatSource = NonNullable<MobileInboxRow["sideChat"]>;

/**
 * The Side Chat as a thread this phone opens. The computer keeps it out of
 * every list, so the row says itself what the conversation is about.
 */
export function sideChatRow(source: MobileInboxRow, sidecar: SideChatSidecar): MobileInboxRow {
  return {
    hostId: source.hostId,
    mode: THREAD_ROUTE.text,
    threadId: String(sidecar.sidecarThreadId),
    title: sidecar.title,
    status: "active",
    freshness: sidecar.createdAt,
    sideChat: {
      mode: source.mode,
      threadId: source.threadId,
      title: source.title,
      ...(source.projectId === undefined ? {} : { projectId: source.projectId }),
    },
  };
}

/** The source thread, to open it again from its Side Chat. */
export function sideChatSourceRow(row: MobileInboxRow): MobileInboxRow | undefined {
  const { sideChat } = row;
  return sideChat === undefined
    ? undefined
    : { hostId: row.hostId, status: "active", freshness: row.freshness, ...sideChat };
}
