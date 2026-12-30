import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { NativeHarnessSessionView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import {
  createThreadMessageQueueClient,
  type ThreadMessageQueueClient,
} from "../messageQueue/threadMessageQueueClient";
import { THREAD_ACTIVITY_RECOVERY_MS, useRequestChanges } from "../polling/ThreadActivityRevisions";
import { threadLeadQuestion, ThreadHarnessAnsweredQuestions } from "./ThreadHarnessQuestion";
import { leadApproval, ThreadHarnessRecovery } from "./ThreadHarnessRecovery";
import { ThreadHarnessSteering } from "./ThreadHarnessSteering";
import { useThreadHarnessSession } from "./useThreadHarnessSession";

export interface ThreadHarnessSessionProps {
  readonly client: Pick<
    NativeHarnessClient,
    "session" | "decideApproval" | "command" | "answerQuestion" | "steer" | "takeSteering"
  >;
  readonly threadId: string;
  /** The thread list says this thread waits on the person. */
  readonly waiting?: boolean;
  /** The thread list says a turn is running. */
  readonly running?: boolean;
  readonly refreshIntervalMs?: number;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly queueClient?: ThreadMessageQueueClient;
  readonly children: ReactNode;
}

export interface ThreadHarnessRead {
  readonly client: ThreadHarnessSessionProps["client"];
  readonly threadId: string;
  readonly running: boolean;
  readonly view: NativeHarnessSessionView | null | undefined;
  readonly reload: () => Promise<unknown>;
  readonly queue: ThreadMessageQueueClient | undefined;
  readonly onRetryPending: (pending: boolean) => void;
  /** Says a part that shows the session is on screen; the returned function says it left. */
  readonly show: () => () => void;
  /** Who goes on with a turn a restart cut off, when it is not this thread. */
  readonly restartOwner: ThreadRestartOwner | undefined;
  readonly setRestartOwner: (owner: ThreadRestartOwner | undefined) => void;
}

/**
 * A workflow run that owns the turn a restart cut off: the person goes on from
 * the run, so the thread offers no Resume of its own. `pending` while the host
 * is still being asked, when a quick Resume could take the turn from its run.
 */
export type ThreadRestartOwner =
  | { readonly status: "pending" }
  | { readonly status: "owned"; readonly onOpenRun: () => void };

const ThreadHarnessReadContext = createContext<ThreadHarnessRead | undefined>(undefined);

/**
 * One read of a harness thread's session for its whole pane: the lead's asks
 * stand in the stack above the composer and its notes stay inside it, and
 * both read the same session. It reads only while one of them is on screen,
 * so a thread still loading, or one a move holds, asks the host nothing. A
 * thread whose lead is not the harness reads one `null` and shows nothing.
 */
export function ThreadHarnessSession(props: ThreadHarnessSessionProps) {
  const { client, threadId } = props;
  const waiting = props.waiting === true;
  const running = props.running === true;
  const queue = useMemo(
    () =>
      props.queueClient ??
      (props.serverUrl === undefined || props.windowCapability === undefined
        ? undefined
        : createThreadMessageQueueClient({
            serverUrl: props.serverUrl,
            windowCapability: props.windowCapability,
          })),
    [props.queueClient, props.serverUrl, props.windowCapability],
  );
  const [retryPending, setRetryPending] = useState(false);
  const [restartOwner, setRestartOwner] = useState<ThreadRestartOwner>();
  const [shown, setShown] = useState(0);
  const show = useCallback(() => {
    setShown((count) => count + 1);
    return () => setShown((count) => count - 1);
  }, []);
  const changes = useRequestChanges();
  const { view, reload } = useThreadHarnessSession({
    client,
    threadId,
    shown: shown > 0,
    // A turn starting, ending, or parking on the person reads at once, so a
    // card or the notes the lead never reached show without waiting a tick.
    // On the Zen desk other changes say when, and the slow read stays.
    readAgainOn: `${running}:${waiting}:${changes ?? ""}`,
    refreshEvery: (current) =>
      changes !== undefined
        ? THREAD_ACTIVITY_RECOVERY_MS
        : refreshInterval(current, {
            waiting,
            running,
            followsUpNotes: queue !== undefined,
            retryPending,
            ...(props.refreshIntervalMs === undefined ? {} : { every: props.refreshIntervalMs }),
          }),
  });
  const read = useMemo<ThreadHarnessRead>(
    () => ({
      client,
      threadId,
      running,
      view,
      reload,
      queue,
      onRetryPending: setRetryPending,
      show,
      restartOwner,
      setRestartOwner,
    }),
    [client, threadId, running, view, reload, queue, show, restartOwner],
  );
  return <ThreadHarnessReadContext value={read}>{props.children}</ThreadHarnessReadContext>;
}

/**
 * The pane's session read, counted as shown while the calling part is
 * mounted; undefined outside a pane that holds one.
 */
export function useShownThreadHarnessRead(): ThreadHarnessRead | undefined {
  const read = useContext(ThreadHarnessReadContext);
  const show = read?.show;
  useEffect(() => show?.(), [show]);
  return read;
}

/**
 * What the lead's own approval or question above the composer asks, read
 * without counting as shown, so the thread can say what its turn waits on.
 */
export function useThreadHarnessAsk(): AskPresentationState | undefined {
  const view = useContext(ThreadHarnessReadContext)?.view;
  return leadApproval(view) !== undefined
    ? "approval"
    : threadLeadQuestion(view) !== undefined
      ? "user-input"
      : undefined;
}

/**
 * Tells the pane's session who owns the turn a restart cut off, so its notice
 * and its lost approval offer that way on instead of Resume. `key` changes
 * with the owner, as its action is made anew at each render.
 */
export function useThreadRestartOwner(owner: ThreadRestartOwner | undefined, key: string): void {
  const set = useContext(ThreadHarnessReadContext)?.setRestartOwner;
  useLayoutEffect(() => {
    if (set === undefined || owner === undefined) return undefined;
    set(owner);
    return () => set(undefined);
  }, [set, key]);
}

/**
 * What a harness thread keeps inside its composer, none of which asks: the
 * pill's message after a restart interrupted a turn, the questionnaires
 * already answered, and notes for the running lead, which the person writes.
 */
export function ThreadHarnessNotes() {
  const read = useShownThreadHarnessRead();
  if (read === undefined) return null;
  return (
    <>
      <ThreadHarnessRecovery
        client={read.client}
        ownedElsewhere={read.restartOwner !== undefined}
        reload={read.reload}
        threadId={read.threadId}
        view={read.view}
      />
      <ThreadHarnessAnsweredQuestions view={read.view} />
      <ThreadHarnessSteering
        key={read.threadId}
        client={read.client}
        onRetryPending={read.onRetryPending}
        queue={read.queue}
        reload={read.reload}
        running={read.running}
        threadId={read.threadId}
        view={read.view}
      />
    </>
  );
}

/**
 * How soon to read again. A thread waiting on the person, or showing them a
 * card, refreshes quickly so a decision from another surface clears it here. A
 * running turn refreshes a little slower for its notes, and so does a session
 * whose unreached notes still have to be handed to the next message. A thread
 * whose lead is not the harness is read once, unless the thread list says it
 * waits on the person: that hint alone keeps the quick refresh going.
 */
function refreshInterval(
  view: NativeHarnessSessionView | null | undefined,
  input: {
    readonly waiting: boolean;
    readonly running: boolean;
    readonly followsUpNotes: boolean;
    readonly retryPending: boolean;
    readonly every?: number;
  },
): number | undefined {
  if (
    input.waiting ||
    view?.session.status === "recovery-required" ||
    leadApproval(view) !== undefined ||
    threadLeadQuestion(view) !== undefined
  ) {
    return input.every ?? 1_500;
  }
  if (view === null) return undefined;
  // The thread list leaves out a turn parked on an approval or a question, but
  // the session is still running then; keep reading while it says so, or a turn
  // that settles between list refreshes would leave the note input showing.
  const live = input.running || view?.session.status === "running";
  // A separate session control can resume a held turn without changing the
  // thread-list props. Keep observing until its unreached notes are claimed.
  const notesToHandOn =
    input.retryPending ||
    (input.followsUpNotes && view?.steering?.some((note) => note.status === "queued") === true);
  return live || notesToHandOn ? (input.every ?? 2_000) : undefined;
}
