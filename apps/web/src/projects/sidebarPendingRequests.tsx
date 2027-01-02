import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  approvedInRow,
  approvedOnlyInThread,
  isFindOnlyPendingRequest,
  pendingRequestKey,
  type PendingRequestAnswerResult,
} from "../pendingRequests/pendingRequests";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowEntry,
} from "../pendingRequests/usePendingRequestRows";
import type { PendingRequestAnswerClients } from "../pendingRequests/pendingRequests";
import { askLine } from "../transcript/approvalAsk";

/**
 * What the sidebar needs to answer a waiting thread's approval on its row: the
 * window's pending-request read and the clients each thread view already
 * answers through. A window without a reader (a remote client) offers only Open.
 */
export interface SidebarPendingRequestSource {
  /**
   * The window's one pending-request read, which also counts the threads a
   * subagent or the agent itself holds waiting. It re-reads on Work, Code and
   * tool-approval signals and the shell's settings and workspace. The sidebar
   * lists from it rather than reading on its own: the host reads every request
   * source for each read, and two readers following the same signals made it
   * do that twice for every Code navigation change.
   */
  readonly shared: SharedPendingRequestRead;
  /**
   * Bumps on the Chat navigation topic, which the shared read does not follow
   * because a streaming Chat reply moves it on every delta.
   */
  readonly textRevision: number;
  readonly answerClients: PendingRequestAnswerClients;
  /** The clock the waits read, advanced once a minute by the shell. */
  readonly now: number;
}

/** What one Needs-you row can say and do about the request its thread waits on. */
export interface SidebarThreadAsk {
  /** Names the request, so a row's answers start over when a new one arrives. */
  readonly key: string;
  /** What the thread asks, for the row's last line. */
  readonly text: string;
  /**
   * Denies the thread's one approval through the same command the thread's
   * approval card sends; absent when the row may only open the thread.
   */
  readonly deny?: () => Promise<PendingRequestAnswerResult>;
  /** Allows it once; absent when `text` is not the whole ask, which only its thread then shows. */
  readonly allowOnce?: () => Promise<PendingRequestAnswerResult>;
}

export interface SidebarPendingRequests {
  /** The request a thread waits on, as the host last listed it; undefined before a read. */
  readonly forThread: (threadId: string) => SidebarThreadAsk | undefined;
  /**
   * Whether the window shows this thread now, so its own approval card is in
   * view. A page that covers the workspace, such as Board, leaves the panes
   * behind it open but shows none of them.
   */
  readonly shows: (threadId: string) => boolean;
  /**
   * A Needs-you row whose thread the window does not show lists it while it
   * waits, with when the thread last moved, and calls the returned function
   * when it stops. The window's shared read follows Work, Code and
   * tool-approval changes; the sidebar adds a read when Chat moved and some
   * listed row offers answers or a waiting row appeared or moved.
   */
  readonly listWaiting: (threadId: string, movedAt: string | undefined) => () => void;
}

/** Read by every Needs-you row in the list. */
export const SidebarPendingRequestsContext = createContext<SidebarPendingRequests | undefined>(
  undefined,
);

/** The longest ask the hover card says whole. `askLine` cuts a call only past this. */
const MAX_WHOLE_ASK_CHARACTERS = 120;

const EVERY_MODE: ReadonlyArray<ThreadRoute> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];

/**
 * Whether a row may answer this request in place. Only an approval the host
 * says is one tool call qualifies: entering or leaving Plan changes the
 * thread's level and hands over a plan only its card shows; a question, a
 * decision or a secret needs the thread's own card; a subagent's or the
 * agent's own approval is found, not answered, outside its thread; and a
 * Browser site ask carries a site the row has no room to show.
 */
function answerableInPlace(request: ThreadPendingRequest): boolean {
  return (
    request.kind === "approval" &&
    !approvedOnlyInThread(request) &&
    !isFindOnlyPendingRequest(request) &&
    !("browserOrigin" in request && request.browserOrigin !== undefined)
  );
}

/** One waiting row's thread and when it last moved, as the row listed it. */
function waitingKey(threadId: string, movedAt: string | undefined): string {
  return `${threadId}\n${movedAt ?? ""}`;
}

function waitingThreadId(key: string): string {
  return key.slice(0, key.indexOf("\n"));
}

/**
 * The window's pending-request read, matched to the sidebar's rows by thread.
 * Rows list from it only while some row waits. The sidebar adds a read only
 * for Chat navigation, which the shared read does not follow, and only while
 * some row offers answers or a waiting row appears or moves. The host
 * re-checks every answer; a row only offers what the host listed.
 */
export function useSidebarPendingRequests(
  source: SidebarPendingRequestSource | undefined,
  waiting: ReadonlyArray<string>,
): SidebarPendingRequests["forThread"] {
  const reading = waiting.length > 0 && source !== undefined;
  const [following, setFollowing] = useState(false);
  const { rows, answer, refresh } = usePendingRequestRows(
    source === undefined
      ? undefined
      : {
          answerClients: source.answerClients,
          feedRevision: 0,
          modes: EVERY_MODE,
          now: source.now,
          pendingRequestClient: undefined,
          settings: undefined,
          shared: source.shared,
          workspace: undefined,
        },
  );
  const byThread = useMemo(() => {
    const grouped = new Map<string, PendingRequestRowEntry[]>();
    for (const entry of reading ? (rows ?? []) : []) {
      const key = String(entry.request.threadId);
      grouped.set(key, [...(grouped.get(key) ?? []), entry]);
    }
    return grouped;
  }, [reading, rows]);
  const forThread = useCallback(
    (threadId: string): SidebarThreadAsk | undefined => {
      const entries = byThread.get(threadId);
      const listed = entries?.filter((entry) => !entry.unlisted) ?? [];
      const shown = listed[0] ?? entries?.[0];
      if (shown === undefined) return undefined;
      // One listed approval and nothing else: with two waiting, an answer on
      // the row could not say which one it answers.
      const only = listed.length === 1 ? listed[0] : undefined;
      if (only === undefined || !answerableInPlace(only.request)) {
        return { key: pendingRequestKey(shown.request), text: askLine(shown.request) };
      }
      const { request } = only;
      return {
        key: pendingRequestKey(request),
        text: askLine(request),
        deny: () => answer(request, { kind: "deny" }),
        ...(approvedInRow(request, MAX_WHOLE_ASK_CHARACTERS)
          ? { allowOnce: () => answer(request, { kind: "approve" }) }
          : {}),
      };
    },
    [answer, byThread],
  );
  const answersSome = waiting.some((key) => forThread(waitingThreadId(key))?.deny !== undefined);
  useEffect(() => setFollowing(answersSome), [answersSome]);
  // Work, Code and tool-approval changes reach the shared read, so the sidebar
  // reads only for Chat, whose navigation the shared read leaves out: when
  // Chat moved since the sidebar last asked for a read, and either some row
  // offers answers or a waiting row appeared or moved (a Chat row's question
  // reaches no other read). A row carries no mode, so a Code row that moves
  // after Chat moved reads once more than it needs; it is bounded by Chat's own
  // movement. Rows are noted only once the first read has landed, since that
  // read covers every row listed before it. A sidebar that mounts after that
  // read landed (collapsing the sidebar unmounts it) cannot tell what Chat
  // did while it was gone, so it reads once when it first lists a row.
  const textRevision = source?.textRevision ?? 0;
  const loaded = source?.shared.read.status === "ready";
  const readAtFolderless = useRef<number | undefined>(loaded ? undefined : textRevision);
  const listed = useRef<ReadonlySet<string>>(new Set());
  const waitingList = waiting.join("\t");
  useEffect(() => {
    if (!loaded) return;
    const now = waitingList === "" ? [] : waitingList.split("\t");
    const before = listed.current;
    listed.current = new Set(now);
    const rowMoved = now.some((key) => !before.has(key));
    if (!(following || rowMoved) || readAtFolderless.current === textRevision) return;
    readAtFolderless.current = textRevision;
    refresh();
  }, [textRevision, following, loaded, waitingList, refresh]);
  return forThread;
}

/**
 * Provides the reader to the sidebar's rows. It sits outside the sidebar so a
 * new read re-renders the rows that ask, not the whole sidebar.
 */
export function SidebarPendingRequestsProvider(props: {
  readonly source: SidebarPendingRequestSource | undefined;
  /** The threads the window shows now; empty while a page covers the workspace. */
  readonly shownThreadIds: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  const [waiting, setWaiting] = useState<ReadonlyMap<string, number>>(new Map());
  const listWaiting = useCallback((threadId: string, movedAt: string | undefined) => {
    const key = waitingKey(threadId, movedAt);
    setWaiting((current) => new Map(current).set(key, (current.get(key) ?? 0) + 1));
    return () =>
      setWaiting((current) => {
        const next = new Map(current);
        const count = (next.get(key) ?? 1) - 1;
        if (count > 0) next.set(key, count);
        else next.delete(key);
        return next;
      });
  }, []);
  const waitingKeys = useMemo(() => [...waiting.keys()].toSorted(), [waiting]);
  const forThread = useSidebarPendingRequests(props.source, waitingKeys);
  const shown = useMemo(() => new Set(props.shownThreadIds), [props.shownThreadIds]);
  const shows = useCallback((threadId: string) => shown.has(threadId), [shown]);
  const value = useMemo(() => ({ forThread, listWaiting, shows }), [forThread, listWaiting, shows]);
  return (
    <SidebarPendingRequestsContext.Provider value={value}>
      {props.children}
    </SidebarPendingRequestsContext.Provider>
  );
}
