import {
  readMobileReplyDetail,
  saveMobileReplyDetail,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ThreadRoute, ReplyDetailLevel, ReplyDetailReading } from "@octant/contracts";
import {
  effectiveReplyDetail,
  threadReplyDetailOverride,
  withThreadReplyDetail,
} from "@octant/domain/reply-detail-policy";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

export interface ThreadReplyDetail {
  /** What the thread is drawn at: its own level on the host, else the host's default. */
  readonly level: ReplyDetailLevel;
  readonly own: ReplyDetailLevel | undefined;
  /** Absent until the host has answered. */
  readonly defaultLevel: ReplyDetailLevel | undefined;
  /**
   * Sets the thread's own level, or clears it so the thread follows the
   * default. The transcript changes at once; false says the host did not take
   * it, and the thread is back where the host has it.
   */
  readonly choose: (level: ReplyDetailLevel | undefined) => Promise<boolean>;
}

/**
 * The Reply detail level of one thread. It is read when the thread opens or
 * comes back into sight and whenever the app returns to the foreground, and
 * reads Low until the host answers or if it cannot, so a transcript never
 * waits on a preference.
 */
export function useThreadReplyDetail(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: ThreadRoute | undefined;
  readonly threadId: string | undefined;
  readonly onScreen: boolean;
}): ThreadReplyDetail {
  const [reading, setReading] = useState<ReplyDetailReading | undefined>(undefined);
  const { transport, mode, threadId, onScreen } = input;
  // A read that began before the latest choice must not draw over it.
  const latest = useRef(0);
  const read = useCallback(
    async (signal?: AbortSignal) => {
      if (transport === undefined) return;
      const turn = ++latest.current;
      const answer = await readMobileReplyDetail({
        transport,
        ...(signal === undefined ? {} : { signal }),
      });
      if (signal?.aborted !== true && turn === latest.current) setReading(answer);
    },
    [transport],
  );
  useEffect(() => {
    if (!onScreen) return;
    const controller = new AbortController();
    void read(controller.signal);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void read(controller.signal);
    });
    return () => {
      controller.abort();
      subscription.remove();
    };
  }, [read, mode, threadId, onScreen]);

  const choose = useCallback(
    async (level: ReplyDetailLevel | undefined) => {
      if (transport === undefined || mode === undefined || threadId === undefined) return false;
      const thread = { mode, threadId };
      const turn = ++latest.current;
      setReading((current) =>
        current === undefined
          ? current
          : { ...current, threads: withThreadReplyDetail(current.threads, thread, level) },
      );
      const saved = await saveMobileReplyDetail({ transport, change: { thread, level } });
      if (turn === latest.current) {
        if (saved === undefined) await read();
        else setReading(saved);
      }
      return saved !== undefined;
    },
    [transport, mode, threadId, read],
  );

  if (reading === undefined || mode === undefined || threadId === undefined) {
    return { level: "low", own: undefined, defaultLevel: undefined, choose };
  }
  const thread = { mode, threadId };
  return {
    level: effectiveReplyDetail(reading, thread),
    own: threadReplyDetailOverride(reading.threads, thread),
    defaultLevel: reading.defaultLevel,
    choose,
  };
}
