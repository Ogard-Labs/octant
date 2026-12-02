import "../styles/board.css";
import "../activeWork/active-work.css";
import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { ActiveWorkClient } from "@octant/client-runtime/active-work-client";
import type { NavigatorFollowedThread } from "@octant/contracts";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import { useCallback, useEffect, useState } from "react";
import { useThreadActivityRevision } from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { ThreadBoardStatusMark } from "../threadBoard/ThreadBoardCardParts";
import { threadBoardStatusLabel } from "../threadBoard/threadBoardGrouping";
import { OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { Activity } from "../ui/icons";

/**
 * A finished thread is noticed within this long while Navigator is on screen.
 * The window's change feed does not reach every Navigator front, so the list
 * reads on this beat as Navigator's cards do when idle.
 */
const FOLLOWING_POLL_MS = 5_000;

export type NavigatorFollowingClient = Pick<
  NavigatorAssistantClient,
  "listFollowed" | "clearFollowed"
>;

/** What a window lends Navigator's panel so it can follow the threads its cards started. */
export interface NavigatorFollowingClients {
  readonly client: NavigatorFollowingClient;
  /** This computer's active work, the reading the Agents page and its digest show. */
  readonly activeWork: ActiveWorkClient;
  /** Opens a thread the way one Navigator asked to show opens. */
  readonly openThread: (thread: {
    readonly mode: "work" | "code";
    readonly threadId: string;
  }) => void;
}

/** How a followed thread is doing, by the window's own reading; `unknown` until it has one. */
type FollowedState = "running" | "waiting" | "finished" | "unknown";

/**
 * The threads Navigator started or messaged through a card the person
 * confirmed in this window, with how each is doing, and one press to ask
 * Navigator for the report once any has stopped. The report is the person's
 * own turn in Navigator's conversation, sent by their press with fixed words;
 * nothing here acts on a thread, and Navigator takes no turn of its own.
 */
export function NavigatorFollowing(props: {
  readonly following: NavigatorFollowingClients | undefined;
  /** Navigator is replying; a report asked now would wait behind that reply. */
  readonly turnActive: boolean;
  readonly className: string;
  /** Sends the words into Navigator's conversation as the person's turn; false when not taken. */
  readonly onReport: (prompt: string) => Promise<boolean>;
}) {
  const { following } = props;
  const [threads, setThreads] = useState<ReadonlyArray<NavigatorFollowedThread>>([]);
  const [states, setStates] = useState<Readonly<Record<string, FollowedState>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const revision = useThreadActivityRevision("toolApprovals");

  // A list read through another host's client is not this one's. The lent
  // object itself is rebuilt whenever the window's other clients change, which
  // only reads again.
  const client = following?.client;
  useEffect(() => {
    setThreads([]);
    setStates({});
  }, [client]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (following === undefined) return;
      let listed: ReadonlyArray<NavigatorFollowedThread>;
      try {
        listed = await following.client.listFollowed(signal);
      } catch {
        // The last list stays; the next beat asks again.
        return;
      }
      if (signal.aborted) return;
      setThreads((current) => (samePollingData(current, listed) ? current : listed));
      if (listed.length === 0) return;
      const answer = await following.activeWork.read(signal);
      if (signal.aborted) return;
      const next = followedStates(listed, answer.status === "answered" ? answer.work : undefined);
      setStates((current) => (samePollingData(current, next) ? current : next));
    },
    [following],
  );
  useVisibleRefresh(refresh, revision, FOLLOWING_POLL_MS);

  if (following === undefined || threads.length === 0) return null;

  const stopped = threads.some((thread) => {
    const state = states[followedKey(thread)];
    return state === "waiting" || state === "finished";
  });

  async function report() {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const titles = threads.map((thread) => `"${thread.title}"`).join(", ");
      const sent = await props.onReport(
        `Report on the threads you started or messaged: ${titles}.`,
      );
      if (!sent) setMessage("Navigator did not take the request. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (following === undefined || busy) return;
    setMessage(undefined);
    try {
      const left = await following.client.clearFollowed();
      setThreads(left);
    } catch {
      setMessage("The list could not be cleared. Try again.");
    }
  }

  // One of the cards above the composer: the rows are what the person reads
  // before the two answers, and Report back is the one that proceeds.
  return (
    <OctantApprovalCard
      actions={
        <>
          <OctantButton
            disabled={busy}
            onClick={() => void clear()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Clear
          </OctantButton>
          <OctantButton
            disabled={busy || !stopped || props.turnActive}
            onClick={() => void report()}
            size="sm"
            type="button"
          >
            Report back
          </OctantButton>
        </>
      }
      className={props.className}
      context={
        <ul className="active-work__rows">
          {threads.map((thread) => {
            const state = states[followedKey(thread)] ?? "unknown";
            return (
              <li key={followedKey(thread)}>
                <OctantButton
                  className="active-work__row"
                  onClick={() =>
                    following.openThread({ mode: thread.mode, threadId: thread.threadId })
                  }
                  type="button"
                  variant="bare"
                >
                  <ThreadBoardStatusMark executing={state === "running"} status={markOf(state)} />
                  <span className="active-work__title">{thread.title}</span>
                  <span className="active-work__reason oct-meta">{STATE_LABEL[state]}</span>
                </OctantButton>
              </li>
            );
          })}
        </ul>
      }
      detail="Threads Navigator started or messaged for you"
      error={message}
      icon={Activity}
      label="Following"
      summary="Following"
    />
  );
}

// The Board's own words where the Board has one, so this list and the digest
// beside it never name one state two ways. A thread no longer running is
// Finished: the Board's Ready and Done both say the turn has ended.
const STATE_LABEL: Readonly<Record<FollowedState, string>> = {
  running: threadBoardStatusLabel("in-progress"),
  waiting: threadBoardStatusLabel("waiting"),
  finished: "Finished",
  unknown: "Checking…",
};

function markOf(state: FollowedState): string {
  switch (state) {
    case "running":
      return "in-progress";
    case "waiting":
      return "waiting";
    case "finished":
    case "unknown":
      return "ready";
  }
}

function followedKey(thread: Pick<NavigatorFollowedThread, "mode" | "threadId">): string {
  return `${thread.mode}:${String(thread.threadId)}`;
}

/**
 * Each followed thread's state from this computer's active work. Active work
 * lists every thread that is not Done, so a thread a whole list leaves out has
 * finished. Without an answer nothing is claimed, and a list the host cut short
 * (it caps the rows it returns) proves nothing about a thread it leaves out.
 */
function followedStates(
  threads: ReadonlyArray<NavigatorFollowedThread>,
  work: { readonly rows: ReadonlyArray<ActiveWorkRow>; readonly truncated: boolean } | undefined,
): Readonly<Record<string, FollowedState>> {
  return Object.fromEntries(
    threads.map((thread): readonly [string, FollowedState] => {
      if (work === undefined) return [followedKey(thread), "unknown"];
      const rows = work.rows;
      // A subagent's row names the thread it works for; only the thread's own row says how it is.
      const row = rows.find(
        (candidate) =>
          candidate.runId === undefined &&
          candidate.mode === thread.mode &&
          String(candidate.threadId) === String(thread.threadId),
      );
      if (row === undefined && work.truncated) return [followedKey(thread), "unknown"];
      const state: FollowedState =
        row?.board.status === "in-progress"
          ? "running"
          : row?.board.status === "waiting"
            ? "waiting"
            : "finished";
      return [followedKey(thread), state];
    }),
  );
}
