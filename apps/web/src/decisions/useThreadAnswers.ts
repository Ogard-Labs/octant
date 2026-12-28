import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import type { ThreadUtilityDockSubject } from "../shell/dockModuleContext";
import { folderlessThreadAnswers, sessionAnswers, type ThreadAnswer } from "./threadAnswers";

const REFRESH_MS = 10_000;
const NO_ANSWERS: ReadonlyArray<ThreadAnswer> = [];

export interface ThreadAnswerClients {
  readonly folderlessThreadClient?: Pick<FolderlessThreadClient, "thread"> | undefined;
  readonly nativeHarnessClient?: Pick<NativeHarnessClient, "session"> | undefined;
}

/**
 * What the person has answered in this thread, newest first, from the records
 * the host keeps with the thread. A read that fails leaves the last list: the
 * panel's open cards say when the host cannot be reached.
 */
export function useThreadAnswers(
  clients: ThreadAnswerClients,
  subject: Pick<ThreadUtilityDockSubject, "mode" | "threadId">,
): ReadonlyArray<ThreadAnswer> {
  const { folderlessThreadClient, nativeHarnessClient } = clients;
  const { mode, threadId } = subject;
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly answers: ReadonlyArray<ThreadAnswer>;
  }>();
  useEffect(() => {
    let current = true;
    let inFlight = false;
    const load = async () => {
      if (mode === THREAD_ROUTE.text && folderlessThreadClient !== undefined)
        return folderlessThreadAnswers(
          await folderlessThreadClient.thread(decodeThreadId(threadId)),
        );
      const session = await nativeHarnessClient?.session(threadId);
      return session === undefined || session === null ? NO_ANSWERS : sessionAnswers(session);
    };
    const tick = () => {
      if (inFlight) return;
      inFlight = true;
      load()
        .then(
          (answers) => {
            if (!current) return;
            setRead((previous) =>
              previous?.threadId === threadId && samePollingData(previous.answers, answers)
                ? previous
                : { threadId, answers },
            );
          },
          () => undefined,
        )
        .finally(() => {
          inFlight = false;
        });
    };
    tick();
    const stop = scheduleVisibleInterval(tick, REFRESH_MS);
    return () => {
      current = false;
      stop();
    };
  }, [folderlessThreadClient, mode, nativeHarnessClient, threadId]);
  return read?.threadId === threadId ? read.answers : NO_ANSWERS;
}
