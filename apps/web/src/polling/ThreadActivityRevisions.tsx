import { createContext, useContext, useRef, type ReactNode } from "react";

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

const RequestChangesContext = createContext<number | undefined>(undefined);

/**
 * Stands round a thread on the Zen desk, where several are live at once. What
 * the thread waits with is read again when a notice comes or when `reading`,
 * the window's own list of what waits, is another one: never on a timer.
 */
export function RequestsFollowChanges(props: {
  readonly reading: unknown;
  readonly children: ReactNode;
}) {
  const notices = useThreadActivityRevision("toolApprovals") ?? 0;
  const last = useRef({ reading: props.reading, count: 0 });
  if (last.current.reading !== props.reading) {
    last.current = { reading: props.reading, count: last.current.count + 1 };
  }
  const changes = notices + last.current.count;
  return (
    <RequestChangesContext.Provider value={changes}>
      <ToolApprovalsRevisionContext.Provider value={changes}>
        {props.children}
      </ToolApprovalsRevisionContext.Provider>
    </RequestChangesContext.Provider>
  );
}

/** Counts the changes that say when to read again; undefined where a timer does too, as in a pane. */
export function useRequestChanges(): number | undefined {
  return useContext(RequestChangesContext);
}

/** How soon a thread reads again what it waits with; undefined where changes alone say when. */
export function useRequestRereadMs(intervalMs: number): number | undefined {
  return useRequestChanges() === undefined ? intervalMs : undefined;
}
