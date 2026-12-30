import type { ActiveWorkRow } from "@octant/contracts/active-work";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { threadBoardGroup } from "@octant/domain/thread-board-policy";
import { askLine } from "../transcript/approvalAsk";
import type { ActiveWorkHost, ActiveWorkReading } from "./useActiveWork";

export interface ListedActiveWork {
  readonly host: ActiveWorkHost;
  readonly row: ActiveWorkRow;
  /** When the row's work last moved: see {@link ageAt}. */
  readonly at: string;
  /** How many agents the row stands for, when the reader is told no more of them than their thread. */
  readonly agents?: number;
}

/** What the Inbox knows of the threads that wait for the person, for the lists of active work. */
export interface ActiveWorkWaiting {
  /** The threads the Inbox lists as waiting that their own row does not say wait. */
  readonly waiting?: ReadonlyArray<{
    readonly source: ThreadRoute;
    readonly threadId: string;
    readonly asks?: string | undefined;
  }>;
  /** The requests the Inbox lists, whose words say what a waiting row asks. */
  readonly requests?: ReadonlyArray<ThreadPendingRequest>;
}

/**
 * The rows every list of active work draws, so that Navigator, its card and the
 * Agents page never file one thread in two groups. A finished thread whose reply
 * asked something is listed by the Inbox and stands under Needs you here too.
 */
export function listActiveWork(
  hosts: ReadonlyArray<ActiveWorkHost>,
  readings: ReadonlyMap<string, ActiveWorkReading>,
  listedAt: ReadonlyMap<string, string>,
  inbox: ActiveWorkWaiting = {},
): ReadonlyArray<ListedActiveWork> {
  return hosts.flatMap((host) => {
    const reading = readings.get(host.hostId);
    if (reading?.status !== "answered") return [];
    return joinUnnamedAgents(
      reading.work.rows.map((row) => ({
        host,
        row:
          threadBoardGroup(row.board) === "finished" && inboxAsk(inbox, host, row) !== undefined
            ? { ...row, board: { status: "waiting", reason: "decision-pending" } as const }
            : row,
        at: ageAt(row, listedAt),
      })),
    );
  });
}

/**
 * A thread the window lists ages by its own last move, as its sidebar row
 * does: the host's time also moves when it only looks at the checkout. A run
 * keeps its own time.
 */
function ageAt(row: ActiveWorkRow, listedAt: ReadonlyMap<string, string>): string {
  const listed =
    row.kind === "thread" || row.kind === "coordinator" ? listedAt.get(row.threadId) : undefined;
  return listed ?? row.updatedAt;
}

/** What a waiting thread asks, in its own words, where this window has read them. */
export function activeWorkAsk(
  inbox: ActiveWorkWaiting,
  host: ActiveWorkHost,
  row: ActiveWorkRow,
): string | undefined {
  if (!isOwnThread(host, row)) return undefined;
  const request = inbox.requests?.find(
    (candidate) => candidate.mode === row.mode && String(candidate.threadId) === row.threadId,
  );
  return request === undefined ? inboxAsk(inbox, host, row)?.asks : askLine(request);
}

function inboxAsk(inbox: ActiveWorkWaiting, host: ActiveWorkHost, row: ActiveWorkRow) {
  return isOwnThread(host, row)
    ? inbox.waiting?.find(
        (thread) => thread.source === row.mode && String(thread.threadId) === row.threadId,
      )
    : undefined;
}

function isOwnThread(host: ActiveWorkHost, row: ActiveWorkRow): boolean {
  return host.hostId === String(LOCAL_HOST_ID) && row.runId === undefined;
}

/**
 * The host names what an agent was asked to do only to a window that shows its
 * thread. Without that name the agents of one thread in one state are the same
 * row again and again, so they are one row that counts them.
 */
function joinUnnamedAgents(
  listed: ReadonlyArray<ListedActiveWork>,
): ReadonlyArray<ListedActiveWork> {
  const joined = new Map<string, ListedActiveWork>();
  for (const entry of listed) {
    const { row } = entry;
    const unnamed = row.kind === "subagent" && row.title === undefined;
    const key = unnamed
      ? `${row.mode}:${row.threadId}:${row.board.reason}`
      : `${row.mode}:${row.threadId}:${row.runId ?? ""}`;
    const held = unnamed ? joined.get(key) : undefined;
    const newest = held !== undefined && held.at > entry.at ? held : entry;
    joined.set(key, unnamed ? { ...newest, agents: (held?.agents ?? 0) + 1 } : entry);
  }
  return [...joined.values()];
}

/** What a row is called. An agent with no name of its own is named by its thread. */
export function activeWorkTitle({ row, agents = 1 }: Pick<ListedActiveWork, "row" | "agents">) {
  if (row.title !== undefined) return row.title;
  if (row.kind !== "subagent") return "Thread";
  const who = agents === 1 ? "An agent" : `${String(agents)} agents`;
  return row.parentTitle === undefined ? who : `${who} for ${row.parentTitle}`;
}
