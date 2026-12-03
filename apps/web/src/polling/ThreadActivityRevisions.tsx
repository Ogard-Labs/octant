import { createContext, useContext, type ReactNode } from "react";

export interface ThreadActivityRevisions {
  readonly browserCaptures: number;
  readonly toolApprovals: number;
  readonly threadFollowUps: number;
  readonly threadMessageQueue: number;
}

export const ThreadActivityRevisionsContext = createContext<ThreadActivityRevisions | undefined>(
  undefined,
);

const BrowserCapturesRevisionContext = createContext<number | undefined>(undefined);
const ToolApprovalsRevisionContext = createContext<number | undefined>(undefined);
const ThreadFollowUpsRevisionContext = createContext<number | undefined>(undefined);
const ThreadMessageQueueRevisionContext = createContext<number | undefined>(undefined);

const TOPIC_CONTEXTS = {
  browserCaptures: BrowserCapturesRevisionContext,
  toolApprovals: ToolApprovalsRevisionContext,
  threadFollowUps: ThreadFollowUpsRevisionContext,
  threadMessageQueue: ThreadMessageQueueRevisionContext,
} as const;

/**
 * Provides each activity revision topic on its own primitive context so a
 * revision bump for one topic (e.g. a new Browser capture) does not re-render
 * subscribers watching unrelated topics (approvals, follow-ups, message queues).
 */
export function ThreadActivityRevisionsProvider(props: {
  readonly value: ThreadActivityRevisions | undefined;
  readonly children: ReactNode;
}) {
  return (
    <BrowserCapturesRevisionContext.Provider value={props.value?.browserCaptures}>
      <ToolApprovalsRevisionContext.Provider value={props.value?.toolApprovals}>
        <ThreadFollowUpsRevisionContext.Provider value={props.value?.threadFollowUps}>
          <ThreadMessageQueueRevisionContext.Provider value={props.value?.threadMessageQueue}>
            {props.children}
          </ThreadMessageQueueRevisionContext.Provider>
        </ThreadFollowUpsRevisionContext.Provider>
      </ToolApprovalsRevisionContext.Provider>
    </BrowserCapturesRevisionContext.Provider>
  );
}

export function useThreadActivityRevision(topic: keyof ThreadActivityRevisions) {
  const topicRevision = useContext(TOPIC_CONTEXTS[topic]);
  const legacy = useContext(ThreadActivityRevisionsContext);
  return topicRevision ?? legacy?.[topic];
}

export const THREAD_ACTIVITY_RECOVERY_MS = 30_000;
