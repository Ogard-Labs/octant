import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  PendingRequest,
  ProjectId,
  WindowId,
  ThreadWithFolderGrant,
  ThreadId,
  FolderTurnState,
} from "@octant/contracts";
import type { DecisionHistoryRead } from "./decisionHistory";
import { parseTurnDecision, turnDecisionIsOpen, type TurnDecision } from "@octant/domain";

/**
 * The decision a folder thread's latest turn closed with, as a pending request
 * whose answer is the thread's next turn. The reply is the turn's normalized
 * `response`, the text its transcript shows. Only the latest turn speaks, and
 * only once it completed: a turn that started since, or one that was
 * interrupted or failed (a turn that died with the process is settled
 * interrupted on restart), closes the decision. The answer carries the
 * authority the composer would send now; the host checks it again when the
 * turn starts.
 */
export function folderTurnDecision(
  thread: ThreadWithFolderGrant,
  turns: ReadonlyArray<FolderTurnState>,
):
  | Extract<
      PendingRequest,
      { readonly mode: typeof THREAD_ROUTE.folder; readonly kind: "decision" }
    >
  | undefined {
  const latest = turns.at(-1);
  if (
    latest === undefined ||
    !turnDecisionIsOpen({
      latestTurnCompleted: latest.status === "completed",
      archived: thread.lifecycle !== "active",
      completed: folderThreadIsDone(thread),
      snoozed: thread.snooze !== undefined,
    })
  ) {
    return undefined;
  }
  const decision = parseTurnDecision(latest.response ?? "");
  if (decision === undefined) return undefined;
  return workDecisionRow(thread, latest, decision);
}

// A Done mark can leave the thread on the sidebar without putting it away.
function folderThreadIsDone(thread: ThreadWithFolderGrant): boolean {
  return (
    thread.completedAt !== undefined ||
    thread.markedDoneAt !== undefined ||
    thread.completionConfirmed === true
  );
}

function workDecisionRow(
  thread: ThreadWithFolderGrant,
  latest: FolderTurnState,
  decision: TurnDecision,
): Extract<PendingRequest, { mode: typeof THREAD_ROUTE.folder; kind: "decision" }> {
  return {
    mode: THREAD_ROUTE.folder,
    kind: "decision",
    projectId: thread.projectId,
    threadId: thread.id,
    threadTitle: thread.title,
    requestedAt: latest.updatedAt,
    text: decision.ask,
    ...(decision.why === undefined ? {} : { why: decision.why }),
    ...(decision.urgent === true ? { urgent: true } : {}),
    options: decision.options,
    // The model that wrote the ask, not the thread's current one: the thread
    // may have moved to another model since.
    askedBy: {
      providerInstanceId: latest.authority.providerInstanceId,
      modelId: latest.authority.modelId,
    },
    answer: {
      threadId: thread.id,
      turnId: latest.turnId,
      authority: {
        ...latest.authority,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        ...(thread.workingFolderId === undefined
          ? {}
          : { workingFolderId: thread.workingFolderId }),
        ...(thread.bindingRevisionId === undefined
          ? {}
          : { bindingRevisionId: thread.bindingRevisionId }),
        ...(thread.workingDirectory === undefined
          ? {}
          : { workingDirectory: thread.workingDirectory }),
      },
    },
  };
}

/** Replay one thread using the same answer and replacement rules as Decisions. */
export function folderTurnDecisionHistory(
  thread: ThreadWithFolderGrant,
  turns: ReadonlyArray<FolderTurnState>,
  history: DecisionHistoryRead,
) {
  return history.history.collect(
    { ...thread, mode: THREAD_ROUTE.folder },
    turns.map((turn) => ({
      id: turn.turnId,
      requestedAt: turn.updatedAt,
      completed: turn.status === "completed",
      turn,
      read: () => ({ prompt: turn.prompt, reply: turn.response ?? "" }),
    })),
    history,
    ({ turn }, decision) => workDecisionRow(thread, turn, decision),
  );
}

export interface FolderTurnDecisionSources {
  readonly projects: (windowId: WindowId) => Promise<{
    readonly active: ReadonlyArray<{ readonly id: ProjectId; readonly type: string }>;
  }>;
  /** The window's folder thread list: a thread it cannot open is never offered. */
  readonly threads: (
    windowId: WindowId,
  ) => Promise<{ readonly threads: ReadonlyArray<ThreadWithFolderGrant> }>;
  readonly turns: (threadId: ThreadId) => ReadonlyArray<FolderTurnState>;
}

/**
 * Every open Work decision this window could answer: the same folder Project
 * access and thread list the Work send command checks. The caller orders and
 * bounds the result.
 */
export async function listFolderTurnDecisions(
  sources: FolderTurnDecisionSources,
  windowId: WindowId,
  history?: DecisionHistoryRead,
): Promise<ReadonlyArray<PendingRequest>> {
  const [projects, { threads }] = await Promise.all([
    sources.projects(windowId),
    sources.threads(windowId),
  ]);
  const folderProjects = new Set(
    projects.active
      .filter((project) => project.type === THREAD_ROUTE.folder)
      .map((project) => String(project.id)),
  );
  const pending: PendingRequest[] = [];
  for (const thread of threads) {
    if (!folderProjects.has(String(thread.projectId))) continue;
    if (history?.threadId !== undefined && history.threadId !== String(thread.id)) continue;
    if (thread.lifecycle !== "active" || folderThreadIsDone(thread) || thread.snooze !== undefined)
      continue;
    const turns = sources.turns(thread.id);
    if (history !== undefined) {
      const rows = folderTurnDecisionHistory(thread, turns, history);
      for (const row of rows) pending.push(row);
      continue;
    }
    const decision = folderTurnDecision(thread, turns);
    if (decision !== undefined) pending.push(decision);
  }
  return pending;
}
