import type { ChatClient } from "@octant/client-runtime/chat-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { decodeChatThreadId } from "@octant/contracts/chat";
import { useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import type { ThreadUtilityDockSubject } from "../shell/dockModuleContext";
import { chatAnswers, sessionAnswers, type ThreadAnswer } from "./threadAnswers";

const REFRESH_MS = 10_000;
const NO_ANSWERS: ReadonlyArray<ThreadAnswer> = [];

export interface ThreadAnswerClients {
  readonly chatClient?: Pick<ChatClient, "thread"> | undefined;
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
  const { chatClient, nativeHarnessClient } = clients;
  const { mode, threadId } = subject;
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly answers: ReadonlyArray<ThreadAnswer>;
  }>();
  useEffect(() => {
    let current = true;
    let inFlight = false;
    const load = async () => {
      if (mode === "chat" && chatClient !== undefined)
        return chatAnswers(await chatClient.thread(decodeChatThreadId(threadId)));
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
  }, [chatClient, mode, nativeHarnessClient, threadId]);
  return read?.threadId === threadId ? read.answers : NO_ANSWERS;
}
